/**
 * voice.ts — the vocal synth, rebuilt as a STREAMING instrument.
 *
 * A VoiceLine makes no scheduling decisions of its own. It is fed
 * character indices by the text reveal (reveal.ts) as the letters
 * land, and it sounds a syllable at the exact moment the reveal
 * crosses that syllable's first letter. Letters, mouth and sound
 * therefore correspond by construction — the previous design
 * pre-scheduled the whole line on the WebAudio clock from its own
 * pacing model while the text advanced on a separate interval,
 * and the two drifted apart on every real line; a tap restarted
 * the voice from a character fraction that did not map onto its
 * syllable pacing, compounding the drift.
 *
 * The synth voice itself — the vowel-formant blip per syllable,
 * the per-character pitch/speed/colour styles — is unchanged from
 * what ChatGPT built; only its clock was replaced. What else
 * changed in the cleanup:
 *   - ONE AudioContext: voices route through audio.ts's shared
 *     voice bus under the master gain (they used to create a
 *     second context, connect straight to the destination, and
 *     carry a private copy of the master volume, so mute/volume
 *     reached them only via a settings patch in App.tsx).
 *   - Speaker identity is decided by reveal.ts's segmenter
 *     (voiceSegmentsForLine: narration in the narrator's style,
 *     each quoted span in its attributed speaker's style), not
 *     by regexes scanning the whole line for a character's name.
 *   - No whole-line node retention, no cleanup timers, no
 *     startFraction guessing: a line holds only the syllables
 *     currently sounding.
 *
 * THERE IS EXACTLY ONE VOICE SYSTEM IN THE GAME: this synth.
 * The browser's built-in text-to-speech narrator — the "voice
 * model" whose device voice list gave Jacob a different narrator
 * from session to session (the Whisper/Daniel saga: an async
 * voice-list load raced against a timeout, a preference order
 * whose settled pick was a British voice he never asked for) —
 * is REMOVED, at his direction: "I only want character noises
 * from now on. Even the narrator. Get rid of any other voice
 * model." Narration now blips in the narrator's own synth style
 * below (pitch 0.58, speed 0.8, color 0.16 — the deep, slow stone
 * voice), quoted speech blips in the speaker's style, and no
 * line in the game depends on a device voice list ever again.
 * The removal also ends a contention the mix suffered while both
 * systems lived: the speech path spoke the whole narration the
 * moment a line mounted and cancelled/re-spoke at every line
 * change, holding the device's audio session while the reveal
 * was still firing blips — at the synth's low gain — underneath
 * it. That overlap is the code-visible suspect for the quotes
 * Jacob heard "missing half the time"; whether his device ducked
 * the blips under the speech is for his ears to confirm.
 */
import { syllableEvents, type SyllableEvent } from './reveal'
import { voiceBus } from './audio'

type VoiceStyle = { pitch: number; speed: number; color: number; name: string }

const STYLES: Record<string, VoiceStyle> = {
  /* The narrator: a deep, slow stone voice — the sound of the
   * carved face in the narration box. */
  narrator: { pitch: 0.58, speed: 0.8, color: 0.16, name: 'narrator' },
  bush: { pitch: 1.28, speed: 1.12, color: 0.78, name: 'bush' },
  mara: { pitch: 1.12, speed: 0.98, color: 0.64, name: 'mara' },
  derren: { pitch: 0.82, speed: 0.88, color: 0.42, name: 'derren' },
  village: { pitch: 1.04, speed: 0.96, color: 0.58, name: 'village' },
  night: { pitch: 0.88, speed: 0.82, color: 0.34, name: 'night' },
  quarry: { pitch: 0.82, speed: 0.9, color: 0.28, name: 'quarry' },
  dungeon: { pitch: 0.76, speed: 0.78, color: 0.22, name: 'dungeon' },
  combat: { pitch: 1.12, speed: 1.2, color: 0.48, name: 'combat' },
  field: { pitch: 1, speed: 1, color: 0.52, name: 'field' },
}

let enabled = true
const liveLines = new Set<VoiceLine>()

/** Syllables that arrived while the shared context was suspended
 * (or not yet created). The reveal keeps walking the text on the
 * wall clock, so a line that starts before the first tap would
 * schedule every blip at the frozen audio clock — currentTime
 * stuck at 0 — and fire them as one burst on resume, the voice
 * lost even though the context woke. Queued syllables are
 * re-scheduled after resume instead: the last few, spaced like
 * speech, never a burst and never silently dropped. A line that
 * is stopped drops its own queued syllables with it. */
type PendingBlip = { syllable: string; style: VoiceStyle; index: number; line: VoiceLine }
const pendingBlips: PendingBlip[] = []
const PENDING_BLIP_CAP = 8
let flushListenerAttached = false

export function pendingBlipCount(): number { return pendingBlips.length }

/** Play the queued syllables now, spaced like speech. Only runs
 * while the context is actually running; otherwise the queue
 * waits for the resume that flushes it. */
export function flushPendingBlips(): void {
  if (!pendingBlips.length) return
  const bus = voiceBus()
  if (!bus || bus.ctx.state !== 'running') return
  const queued = pendingBlips.splice(0, pendingBlips.length)
  const now = bus.ctx.currentTime
  queued.forEach((item, i) => {
    synthSyllable(bus, item.syllable, item.style, item.index, () => {}, now + 0.01 + i * 0.07)
  })
}

function armFlushOnResume(bus: { ctx: AudioContext; out: GainNode }) {
  if (flushListenerAttached) return
  flushListenerAttached = true
  /* The real context always has this; the jsdom fakes in the
   * narration tests may not — then the flush still happens from
   * fire() whenever a syllable arrives while running. */
  if (typeof bus.ctx.addEventListener !== 'function') return
  bus.ctx.addEventListener('statechange', () => {
    if (bus.ctx.state === 'running') flushPendingBlips()
  })
}

export function setVoiceEnabled(value: boolean): void {
  enabled = value
  if (!value) {
    for (const line of [...liveLines]) line.stop()
  }
}

/** The sound of one syllable: a vowel-formant blip, fired at the
 * audio clock's "now" — the reveal has already decided WHEN (the
 * moment its letters appeared); this only decides HOW it sounds.
 * Kept injectable so tests can record firings without WebAudio. */
export type SyllableSink = (syllable: string, style: VoiceStyle, index: number) => void

function synthSyllable(bus: { ctx: AudioContext; out: GainNode }, syllable: string, style: VoiceStyle, index: number, registerNode: (node: AudioNode) => void, startAt?: number) {
  const ctx = bus.ctx
  const start = startAt ?? ctx.currentTime + 0.005
  const vowel = (syllable.match(/[aeiouy]/)?.[0] ?? 'a')
  const vowelOffsets: Record<string, number> = { a: 0, e: 4, i: 7, o: -3, u: -6, y: 5 }
  const base = 255 * style.pitch * Math.pow(2, ((vowelOffsets[vowel] + ((index % 3) - 1) * 1.7) / 12))
  const duration = Math.min(0.105, 0.052 + syllable.length * 0.009)
  const gain = ctx.createGain()
  const filter = ctx.createBiquadFilter()
  const osc = ctx.createOscillator()
  const overtone = ctx.createOscillator()
  const end = start + duration
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(1100 + style.color * 1300, start)
  filter.Q.value = 0.7
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(base, start)
  osc.frequency.exponentialRampToValueAtTime(Math.max(80, base * (0.91 + style.color * 0.12)), end)
  overtone.type = 'sine'
  overtone.frequency.setValueAtTime(base * (2.02 + style.color * 0.18), start)
  overtone.frequency.exponentialRampToValueAtTime(base * 1.6, end)
  gain.gain.setValueAtTime(0.0001, start)
  /* Peak chosen to be heard: the old 0.0035 (+ color) peaked at
   * about -50 dBFS at the destination (bus 0.9 × master 0.72) —
   * measured in Chromium 2026-12-06, the whole mix sat at -46
   * dBFS, inaudible on iPad speakers even with the context
   * running. 0.16 (+ color) lands blips around -19 dBFS at the
   * destination: clearly audible at normal volume, still well
   * under the music and SFX, and nowhere near clipping. */
  gain.gain.linearRampToValueAtTime(0.16 + style.color * 0.08, start + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, end)
  osc.connect(filter)
  overtone.connect(filter)
  filter.connect(gain)
  gain.connect(bus.out)
  osc.start(start); overtone.start(start)
  osc.stop(end + 0.01); overtone.stop(end + 0.01)
  registerNode(osc); registerNode(overtone); registerNode(filter); registerNode(gain)
}

/** One spoken line, fed by the reveal. Construct it with the line's
 * text and style; call feed(index) for each revealed character (or
 * feedTo(index) to catch up); call stop() when the line is
 * abandoned. Syllables fire in order, each exactly once, each at
 * the moment its first letter is revealed — never before, and
 * (because the reveal visits every index) never skipped. */
export class VoiceLine {
  private events: SyllableEvent[]
  private cursor = 0
  private nodes: AudioNode[] = []
  private stopped = false
  readonly style: VoiceStyle

  constructor(text: string, styleKey: string, private sink?: SyllableSink) {
    this.style = STYLES[styleKey] ?? STYLES.narrator
    this.events = syllableEvents(text)
    liveLines.add(this)
  }

  feed(index: number): void {
    if (this.stopped) return
    while (this.cursor < this.events.length && this.events[this.cursor].index <= index) {
      const event = this.events[this.cursor++]
      this.fire(event.syllable, event.index)
    }
  }

  feedTo(index: number): void { this.feed(index) }

  private enqueue(syllable: string, index: number) {
    pendingBlips.push({ syllable, style: this.style, index, line: this })
    while (pendingBlips.length > PENDING_BLIP_CAP) pendingBlips.shift()
  }

  private fire(syllable: string, index: number) {
    if (this.sink) { this.sink(syllable, this.style, index); return }
    if (!enabled || typeof window === 'undefined') return
    const bus = voiceBus()
    /* No bus yet, or the context still suspended: do NOT schedule
     * against a frozen clock. Queue the syllable; the resume
     * flushes it (statechange listener, armed below) instead of
     * dropping it — the line's voice survives the first tap. */
    if (!bus) { this.enqueue(syllable, index); return }
    armFlushOnResume(bus)
    if (bus.ctx.state !== 'running') { this.enqueue(syllable, index); return }
    if (pendingBlips.length) flushPendingBlips()
    synthSyllable(bus, syllable, this.style, index, node => {
      this.nodes.push(node)
      /* Nodes are short-lived blips; drop each from the live list
       * as its oscillator ends instead of retaining a whole line. */
      if (node instanceof OscillatorNode) {
        node.onended = () => { this.nodes = this.nodes.filter(n => n !== node) }
      }
    })
  }

  /** Silence this line now (the reveal moved on, or voices were
   * switched off). Disconnects only what is still sounding. */
  stop(): void {
    this.stopped = true
    liveLines.delete(this)
    for (let i = pendingBlips.length - 1; i >= 0; i--) {
      if (pendingBlips[i].line === this) pendingBlips.splice(i, 1)
    }
    for (const node of this.nodes) {
      try { node.disconnect() } catch { /* already disconnected */ }
    }
    this.nodes = []
  }
}

/** Start the voice for a line of text in the given style. Returns
 * the line to feed, or null when there is nothing to say. */
export function startVoiceLine(text: string, styleKey: string): VoiceLine | null {
  if (!text.trim()) return null
  return new VoiceLine(text, styleKey)
}
