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

/* ------------------------------------------------------------------
 * THE NARRATOR'S ONE VOICE.
 *
 * The narrator is spoken by the browser's speech synthesis, and the
 * voice it uses is chosen HERE, once, deterministically — because
 * the previous selector let load timing choose instead, and Jacob
 * heard the result: "It keeps giving different voices. I need the
 * same one, the whisper creepy one that it usually plays."
 *
 * The old mechanism, and why it wandered: speechSynthesis
 * .getVoices() is EMPTY until the browser finishes loading its
 * voice list asynchronously, and the list grows in stages (a
 * partial list first, the full list later). The old code raced
 * that load against a 500ms timeout and cached whatever the
 * moment produced:
 *   - timeout with the list still empty → the cache was written
 *     as null, "no voice", i.e. the OS DEFAULT voice — locked
 *     for the whole session;
 *   - a partial list at the first line → a pick made from the
 *     partial list (a compact variant, or a different name than
 *     the full list would have given) — also locked all session;
 *   - the full list ready in time → the preferred voice — locked.
 * Same device, same settings, different narrators, decided by a
 * coin flip at page load. The string of "stabilize/lock the
 * narrator voice" commits in this file's history all patched the
 * PICK; the race that fed it survived every one.
 *
 * The rule now: a voice is locked ONLY from a settled list. The
 * first narration line waits until the list has been non-empty
 * and quiet (no voiceschanged) for NARRATOR_VOICE_SETTLE_MS, with
 * a hard cap of NARRATOR_VOICE_WAIT_CAP_MS; if the cap passes
 * with the list still empty, that one line speaks with no
 * explicit voice and NOTHING is locked — the next line tries
 * again. Once locked, that exact voice object serves every
 * narrator line, at the fixed delivery below (pitch 0.9, rate
 * 0.9, volume 0.42 — low, slow and quiet).
 *
 * WHICH voice gets locked matters as much as the locking. The
 * first version of this fix kept the old preference order, whose
 * settled pick was Daniel — an en-GB voice. Jacob's verdict:
 * "now it's like a British guy but I don't want that." The
 * whisper-creepy voice he usually heard under the old race was
 * a different outcome of it, not the settled pick. So the pick
 * itself is corrected here:
 *   1. A voice literally named "Whisper" (the novelty voice
 *      macOS and iOS ship) outranks everything — that is almost
 *      certainly the whisper Jacob means.
 *   2. British voices are OUT: en-GB voices are excluded from
 *      narrator eligibility while any other English voice
 *      exists, and the British names ('daniel', 'george',
 *      'arthur') are gone from the preference order, so no
 *      fallback path can land on one either.
 *   3. If the ONLY English voices on the device are British,
 *      the pick is null — the line speaks with no explicit
 *      voice rather than forcing the British guy Jacob rejected.
 *      (Null still locks nothing, so if a better list arrives
 *      later, a later line claims it.)
 * ------------------------------------------------------------------ */

export const NARRATOR_PITCH = 0.9
export const NARRATOR_RATE = 0.9
export const NARRATOR_VOLUME = 0.42
export const NARRATOR_VOICE_SETTLE_MS = 250
export const NARRATOR_VOICE_WAIT_CAP_MS = 2500

const NARRATOR_VOICE_PREFERENCES = ['guy', 'david', 'alex', 'mark', 'james', 'aaron', 'thomas', 'ryan', 'andrew', 'liam', 'oliver', 'fred', 'bruce', 'albert', 'eddy', 'rocko']

/** The narrator voice pick, as a pure function of the voice list:
 * the same list always yields the same voice, in any order.
 * Sorting by voiceURI makes the fallback deterministic when the
 * browser reports its voices in varying order. Returns null when
 * the list holds no usable voice — no English voice at all, or
 * only British ones — where null means "no decision yet", never
 * a decision in favour of the default voice. */
export function pickNarratorVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  /* A voice literally named "Whisper" wins outright, ahead of
   * every other rule — exact name match, case-insensitive. */
  const whisper = voices.find(voice => voice.name.trim().toLowerCase() === 'whisper')
  if (whisper) return whisper
  const english = voices.filter(voice => /^en([_-]|$)/i.test(voice.lang))
  if (!english.length) return null
  /* British voices are not eligible while any other English
   * voice exists — and if they are all that exists, the answer
   * is no explicit voice at all, never the British guy. */
  const eligible = english.filter(voice => !/^en[-_]gb([_-]|$)/i.test(voice.lang))
  if (!eligible.length) return null
  const stable = [...eligible].sort((a, b) => a.voiceURI.localeCompare(b.voiceURI))
  return NARRATOR_VOICE_PREFERENCES
    .map(name => stable.find(voice => voice.name.toLowerCase().includes(name)))
    .find((voice): voice is SpeechSynthesisVoice => !!voice)
    ?? stable.find(voice => voice.localService && /natural|enhanced/i.test(voice.name))
    ?? stable.find(voice => voice.localService)
    ?? stable[0]
}

type SpeechChannel = {
  synthesis: SpeechSynthesis
  createUtterance: (text: string) => SpeechSynthesisUtterance
}

let speechChannelOverride: SpeechChannel | null = null

function speechChannel(): SpeechChannel | null {
  if (speechChannelOverride) return speechChannelOverride
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return null
  return { synthesis: window.speechSynthesis, createUtterance: text => new SpeechSynthesisUtterance(text) }
}

let lockedNarratorVoice: SpeechSynthesisVoice | null = null
let voiceWaiters: Array<(voice: SpeechSynthesisVoice | null) => void> = []
type VoiceWait = {
  synthesis: SpeechSynthesis
  settleTimer: ReturnType<typeof setTimeout> | null
  capTimer: ReturnType<typeof setTimeout> | null
  onVoicesChanged: () => void
}
let voiceWait: VoiceWait | null = null

function endVoiceWait(): void {
  if (!voiceWait) return
  const wait = voiceWait
  voiceWait = null
  if (wait.settleTimer !== null) clearTimeout(wait.settleTimer)
  if (wait.capTimer !== null) clearTimeout(wait.capTimer)
  wait.synthesis.removeEventListener?.('voiceschanged', wait.onVoicesChanged)
}

/** Resolve with the narrator's voice: immediately when one is
 * already locked; otherwise once the voice list has settled. The
 * callback fires exactly once. A null resolution means the list
 * never arrived inside the cap — the caller speaks this line
 * without an explicit voice and nothing is locked, so a later
 * line can still claim the real voice when the list shows up. */
function whenNarratorVoiceReady(synthesis: SpeechSynthesis, cb: (voice: SpeechSynthesisVoice | null) => void): void {
  if (lockedNarratorVoice) { cb(lockedNarratorVoice); return }
  voiceWaiters.push(cb)
  if (voiceWait) return
  const wait: VoiceWait = { synthesis, settleTimer: null, capTimer: null, onVoicesChanged: () => {} }
  voiceWait = wait
  const settle = (voice: SpeechSynthesisVoice | null) => {
    if (voice) lockedNarratorVoice = voice
    endVoiceWait()
    const waiters = voiceWaiters
    voiceWaiters = []
    for (const waiter of waiters) waiter(voice)
  }
  const armSettle = () => {
    if (!synthesis.getVoices().length) return
    if (wait.settleTimer !== null) clearTimeout(wait.settleTimer)
    wait.settleTimer = setTimeout(() => settle(pickNarratorVoice(synthesis.getVoices())), NARRATOR_VOICE_SETTLE_MS)
  }
  wait.onVoicesChanged = armSettle
  synthesis.addEventListener?.('voiceschanged', armSettle)
  armSettle()
  wait.capTimer = setTimeout(() => settle(pickNarratorVoice(synthesis.getVoices())), NARRATOR_VOICE_WAIT_CAP_MS)
}

/** Test seam, in the spirit of VoiceLine's injectable SyllableSink:
 * lets tests drive speakNarrator against a staged fake
 * speechSynthesis (empty list → partial → full) and observe every
 * utterance created. Installing or clearing a channel forgets any
 * locked voice and any pending wait, so no state leaks between
 * scenarios. */
export function _setSpeechChannelForTests(channel: SpeechChannel | null): void {
  speechChannelOverride = channel
  lockedNarratorVoice = null
  voiceWaiters = []
  endVoiceWait()
}

/** Browser-native spoken narration — always the narrator's one
 * locked voice (see the block comment above), at the fixed low,
 * slow, quiet delivery. The conservative volume and pitch avoid
 * the harsh, strained delivery some system voices produce. */
export function speakNarrator(text: string): boolean {
  if (!enabled) return false
  const channel = speechChannel()
  if (!channel) return false
  const { synthesis } = channel
  const request = ++narrationRequest
  synthesis.cancel()
  activeNarration = null
  const speak = (voice: SpeechSynthesisVoice | null) => {
    if (request !== narrationRequest || !enabled) return
    const utterance = channel.createUtterance(text)
    if (voice) utterance.voice = voice
    utterance.pitch = NARRATOR_PITCH
    utterance.rate = NARRATOR_RATE
    utterance.volume = NARRATOR_VOLUME
    activeNarration = utterance
    const clear = () => { if (activeNarration === utterance) activeNarration = null }
    utterance.onend = clear
    utterance.onerror = clear
    synthesis.speak(utterance)
  }
  if (lockedNarratorVoice) speak(lockedNarratorVoice)
  else whenNarratorVoiceReady(synthesis, speak)
  return true
}

export function stopNarrator(): void {
  narrationRequest++
  const channel = speechChannel()
  if (channel) channel.synthesis.cancel()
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
