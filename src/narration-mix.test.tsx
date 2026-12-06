// @vitest-environment jsdom
/**
 * The narration mix, end to end (Jacob: "when a character is
 * talking, and there's bold letters, it should be the voice
 * character noises thing… it seems like the two aren't mixing
 * because it won't play or read the quoted words at all").
 *
 * These tests mount the REAL NarrationBox with a fake speech
 * channel (recording every TTS utterance) and a fake AudioContext
 * (recording every oscillator start — one syllable blip is two
 * oscillators, voice + overtone, in voice.ts's synthSyllable).
 * No sinks are injected and no internals are stubbed: if a quoted
 * word were dropped by either path, or read by the wrong one,
 * these counts are where it would show.
 *
 * The diagnosis they pin: the old splitNarrationAndDialogue only
 * routed a quote to the synth when narrow attribution heuristics
 * passed, so most real quoted speech stayed in the TTS narration
 * (read by the narrator) while the bold rendering promised a
 * character. The split is now total — narration to the TTS, every
 * quote to the synth — and these tests hold it that way.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NarrationBox } from './App'
import { splitNarrationAndDialogue, syllableEvents, voiceStyleForLine } from './reveal'
import { _setSpeechChannelForTests } from './voice'

const oscStarts: number[] = []
const utterances: string[] = []

class FakeOscillator {
  type = 'triangle'
  frequency = { value: 0, setValueAtTime: (v: number) => { this.frequency.value = v }, exponentialRampToValueAtTime: () => {} }
  onended: (() => void) | null = null
  connect() { /* noop */ }
  disconnect() { /* noop */ }
  start() { oscStarts.push(this.frequency.value) }
  stop() { /* noop */ }
}
class FakeGain {
  gain = { value: 1, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, setTargetAtTime: () => {} }
  connect() { /* noop */ }
  disconnect() { /* noop */ }
}
class FakeFilter {
  type = 'lowpass'
  frequency = { value: 0, setValueAtTime: () => {} }
  Q = { value: 0 }
  connect() { /* noop */ }
  disconnect() { /* noop */ }
}
class FakeAudioContext {
  currentTime = 0
  state = 'running'
  sampleRate = 44100
  destination = {}
  createGain() { return new FakeGain() }
  createBiquadFilter() { return new FakeFilter() }
  createOscillator() { return new FakeOscillator() }
  createBuffer(_channels: number, length: number) { return { getChannelData: () => new Float32Array(length) } }
  createBufferSource() { return { buffer: null, connect: () => {}, start: () => {}, stop: () => {} } }
  resume() { return Promise.resolve() }
}

const VOICES = [
  { name: 'Whisper', lang: 'en-US', voiceURI: 'Whisper', localService: true, default: false },
  { name: 'Alex', lang: 'en-US', voiceURI: 'Alex', localService: true, default: false },
] as unknown as SpeechSynthesisVoice[]

beforeEach(() => {
  oscStarts.length = 0
  utterances.length = 0
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext
  ;(globalThis as Record<string, unknown>).OscillatorNode = FakeOscillator
  _setSpeechChannelForTests({
    synthesis: {
      getVoices: () => VOICES,
      addEventListener: () => {},
      removeEventListener: () => {},
      cancel: () => {},
      speak: (u: SpeechSynthesisUtterance) => { utterances.push(u.text) },
    } as unknown as SpeechSynthesis,
    createUtterance: (text: string) => ({ text, voice: null, pitch: 0, rate: 0, volume: 0, onend: null, onerror: null }) as unknown as SpeechSynthesisUtterance,
  })
})

afterEach(() => {
  _setSpeechChannelForTests(null)
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

/** Mount NarrationBox on `text`, tap-accelerate the reveal, and
 * poll until the condition holds (or the deadline passes and the
 * assertions below report what actually happened). */
async function mountAndReveal(text: string, scene: string, until: () => boolean, deadlineMs = 30000) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const accelerateRef = { current: () => {} }
  await act(async () => {
    root.render(<NarrationBox text={text} scene={scene} combat={false} situation="" accelerateRef={accelerateRef} />)
  })
  await act(async () => { accelerateRef.current() })
  /* Poll until the voice condition holds AND the reveal has
   * landed every character: the last syllable fires when its
   * first letter lands, so blips alone can complete a few
   * characters before the text does. */
  const readShown = () => host.querySelector('.deck-scene')?.textContent?.replace(/▍$/, '') ?? ''
  const deadline = Date.now() + deadlineMs
  while (!(until() && readShown() === text) && Date.now() < deadline) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  }
  const shown = readShown()
  await act(async () => { root.unmount() })
  host.remove()
  return shown
}

const blipsFor = (spokenTexts: string[]) => spokenTexts.reduce((n, t) => n + syllableEvents(t).length, 0) * 2

describe('the mix — narration to the TTS, every quote to the character synth', () => {
  it('a mixed Derren line: the TTS gets exactly the narration, the synth blips exactly the quote', async () => {
    const text = 'Derren plants his boots in the gravel. “You do not want trouble here.”'
    const expectedBlips = blipsFor(['You do not want trouble here.'])
    const shown = await mountAndReveal(text, 'old-quarry', () => oscStarts.length >= expectedBlips)
    expect(shown).toBe(text)
    expect(utterances).toEqual(['Derren plants his boots in the gravel.'])
    expect(oscStarts.length).toBe(expectedBlips)
  }, 40000)

  it('the Mara milestone line — the one whose quotes the old gate missed entirely — blips every quote and narrates none of them', async () => {
    const text = "Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are. I've been watching the road both ways, which is a talent.” She stops in front of you, breath short. “I need something looked at that I can't look at myself — not because it's far. Because if his mark's there I'll fall apart, and if it isn't I will too, and I'd rather a witness with a spine.” She swallows. “The milestone, east of here. Tomas used to carve his initials where the road turned. Will you check it for me?”"
    const { narration, dialogue } = splitNarrationAndDialogue(text, voiceStyleForLine(text))
    expect(dialogue.map(d => d.style)).toEqual(['mara', 'mara', 'mara'])
    const expectedBlips = blipsFor(dialogue.map(d => d.text))
    const shown = await mountAndReveal(text, 'field', () => oscStarts.length >= expectedBlips)
    expect(shown).toBe(text)
    /* The TTS received the narration and ONLY the narration:
     * not one quoted word in it, in any voice. */
    expect(utterances).toEqual([narration])
    for (const part of dialogue) expect(utterances[0]).not.toContain(part.text)
    /* And the synth fired once per syllable of every quote. */
    expect(oscStarts.length).toBe(expectedBlips)
  }, 60000)

  it('a pure narration line routes wholly to the TTS — no blips at all', async () => {
    const text = 'The door opens. Rain spills across the stone.'
    const shown = await mountAndReveal(text, 'field', () => utterances.length >= 1)
    expect(shown).toBe(text)
    expect(utterances).toEqual([text])
    expect(oscStarts.length).toBe(0)
  }, 40000)

  it('a pure quote line routes wholly to the synth — the TTS stays silent', async () => {
    const text = '“Just look. Please.”'
    const expectedBlips = blipsFor(['Just look. Please.'])
    const shown = await mountAndReveal(text, 'field', () => oscStarts.length >= expectedBlips)
    expect(shown).toBe(text)
    expect(utterances).toEqual([])
    expect(oscStarts.length).toBe(expectedBlips)
  }, 40000)
})
