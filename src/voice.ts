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
 *   - Speaker identity is decided by reveal.ts's
 *     voiceStyleForLine (attribution at the line's opening,
 *     narrator by default), not by regexes scanning the whole
 *     line for a character's name.
 *   - No whole-line node retention, no cleanup timers, no
 *     startFraction guessing: a line holds only the syllables
 *     currently sounding.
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

let activeNarration: SpeechSynthesisUtterance | null = null
let narrationRequest = 0
let cachedNarratorVoice: SpeechSynthesisVoice | null | undefined

/** Resolve the system voice once, then reuse that exact voice for every
 * line. Sorting makes the fallback deterministic when voice order varies. */
function chooseNarratorVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  if (cachedNarratorVoice !== undefined) return cachedNarratorVoice ?? undefined
  const english = voices.filter(voice => /^en([_-]|$)/i.test(voice.lang))
  if (!english.length) return undefined
  const stable = [...english].sort((a, b) => a.voiceURI.localeCompare(b.voiceURI))
  const preferred = /\b(david|guy|mark|daniel|alex|james|aaron|thomas|fred|ryan|bruce|albert|eddy|rocko|oliver|liam|george|arthur|andrew)\b/i
  cachedNarratorVoice = stable.find(voice => preferred.test(voice.name))
    ?? stable.find(voice => voice.localService && /natural|enhanced/i.test(voice.name))
    ?? stable.find(voice => voice.localService)
    ?? stable[0]
  return cachedNarratorVoice
}

/** Pick a stable English voice, preferring a lower, natural-sounding
 * voice where the device exposes one. Never rely on a network voice. */
function chooseNarratorVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  const english = voices.filter(voice => /^en([_-]|$)/i.test(voice.lang))
  if (!english.length) return undefined
  const preferred = /\\b(david|guy|mark|daniel|alex|james|aaron|thomas|fred|ryan|bruce|albert|eddy|rocko|oliver|liam|george|arthur|andrew)\\b/i
  return english.find(voice => preferred.test(voice.name))
    ?? english.find(voice => /natural|enhanced/i.test(voice.name))
    ?? english.find(voice => voice.localService)
    ?? english[0]
}

/** Browser-native spoken narration. The conservative volume and pitch
 * avoid the harsh, strained delivery some system voices produce. */
export function speakNarrator(text: string): boolean {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return false
  const synthesis = window.speechSynthesis
  const request = ++narrationRequest
  synthesis.cancel()
  activeNarration = null
  const begin = () => {
    if (request !== narrationRequest || !enabled) return
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = chooseNarratorVoice(synthesis.getVoices())
    if (voice) utterance.voice = voice
    utterance.pitch = 0.9
    utterance.rate = 0.9
    utterance.volume = 0.42
    activeNarration = utterance
    const clear = () => { if (activeNarration === utterance) activeNarration = null }
    utterance.onend = clear
    utterance.onerror = clear
    synthesis.speak(utterance)
  }
  if (synthesis.getVoices().length) begin()
  else {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      synthesis.removeEventListener?.('voiceschanged', finish)
      begin()
    }
    synthesis.addEventListener?.('voiceschanged', finish, { once: true })
    window.setTimeout(finish, 500)
  }
  return true
}

export function stopNarrator(): void {
  narrationRequest++
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  activeNarration = null
}

export function setVoiceEnabled(value: boolean): void {
  enabled = value
  if (!value) {
    stopNarrator()
    for (const line of [...liveLines]) line.stop()
  }
}

/** The sound of one syllable: a vowel-formant blip, fired at the
 * audio clock's "now" — the reveal has already decided WHEN (the
 * moment its letters appeared); this only decides HOW it sounds.
 * Kept injectable so tests can record firings without WebAudio. */
export type SyllableSink = (syllable: string, style: VoiceStyle, index: number) => void

function synthSyllable(bus: { ctx: AudioContext; out: GainNode }, syllable: string, style: VoiceStyle, index: number, registerNode: (node: AudioNode) => void) {
  const ctx = bus.ctx
  const start = ctx.currentTime + 0.005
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
  /* Peak chosen so the bus (0.9) and the master gain reproduce the
   * loudness the old direct-to-destination path had. */
  gain.gain.linearRampToValueAtTime(0.0035 + style.color * 0.0018, start + 0.012)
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

  private fire(syllable: string, index: number) {
    if (this.sink) { this.sink(syllable, this.style, index); return }
    if (!enabled || typeof window === 'undefined') return
    const bus = voiceBus()
    if (!bus) return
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
