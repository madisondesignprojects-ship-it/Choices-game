// @vitest-environment jsdom
/**
 * The voice system, end to end — there is only one now.
 *
 * Jacob's directive: "I only want character noises from now on.
 * Even the narrator. Get rid of any other voice model." The
 * browser's built-in text-to-speech narrator is GONE (the first
 * test below scans the shipped source to keep it gone), and
 * every line is voiced by the WebAudio synth alone:
 *
 *   - narration blips in the narrator's own synth style;
 *   - quoted spans blip in the attributed speaker's style;
 *   - no character of a displayed line is voiceless, and none is
 *     voiced twice.
 *
 * These tests mount the REAL NarrationBox with a fake
 * AudioContext (recording every oscillator start — one syllable
 * blip is two oscillators, voice + overtone, in voice.ts's
 * synthSyllable), and drive segment feeds the way NarrationBox
 * does, with injected sinks recording (syllable, style) pairs.
 * If a word of any segment were dropped, or blipped in the wrong
 * style, these counts and sequences are where it would show.
 *
 * History they guard against: the mix used to run TWO systems —
 * the text-to-speech narrator read the narration while quotes
 * blipped — and each era found a way to lose words: the old
 * attribution gate left most quotes in the narration channel;
 * the speech path spoke the whole narration the moment a line
 * mounted, holding the device's audio session over the blips
 * still firing underneath it (Jacob: character noises on quotes
 * "missing half the time"). One system, fed by one clock, has
 * nowhere left for a word to fall.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NarrationBox } from './App'
import { syllableEvents, voiceSegmentsForLine, voiceStyleForLine } from './reveal'
import { VoiceLine } from './voice'

describe('the other voice model is gone', () => {
  it('no shipped source file touches the browser speech path or the removed narrator functions', () => {
    const srcDir = join(process.cwd(), 'src')
    const shipped: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) shipped.push(path)
      }
    }
    walk(srcDir)
    expect(shipped.length).toBeGreaterThan(10)
    const banned = /speechsynthesis|speechsynthesisutterance|speaknarrator|picknarratorvoice/i
    for (const file of shipped) {
      expect(banned.test(readFileSync(file, 'utf8')), file).toBe(false)
    }
  })
})

const oscStarts: number[] = []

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

beforeEach(() => {
  oscStarts.length = 0
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext
  ;(globalThis as Record<string, unknown>).OscillatorNode = FakeOscillator
})

afterEach(() => {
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

const expectedOscStarts = (text: string, scene = 'field') =>
  voiceSegmentsForLine(text, voiceStyleForLine(text, scene, false))
    .reduce((n, segment) => n + syllableEvents(segment.text).length, 0) * 2

/** Drive a line's segments exactly the way NarrationBox does —
 * one VoiceLine per segment, fed by character index as the
 * reveal crosses it — with sinks recording every syllable and
 * the style it sounded in, in firing order. */
function driveSegments(text: string, scene = 'field') {
  const fired: Array<{ syllable: string; style: string }> = []
  const lines = voiceSegmentsForLine(text, voiceStyleForLine(text, scene, false)).map(segment => ({
    ...segment,
    line: new VoiceLine(segment.text, segment.style, (syllable, style) => { fired.push({ syllable, style: style.name }) }),
  }))
  for (let index = 0; index < text.length; index++) {
    for (const segment of lines) {
      if (index >= segment.start && index < segment.end) segment.line.feed(index - segment.start)
    }
  }
  for (const segment of lines) segment.line.stop()
  return fired
}

const styleRuns = (fired: Array<{ style: string }>) => {
  const runs: Array<{ style: string; count: number }> = []
  for (const { style } of fired) {
    const last = runs[runs.length - 1]
    if (last && last.style === style) last.count++
    else runs.push({ style, count: 1 })
  }
  return runs
}

describe('one system — every segment blips, in its own style, in reveal order', () => {
  it('a mixed Derren line: narration blips as the narrator, the quote blips as Derren', () => {
    const text = 'Derren plants his boots in the gravel. “You do not want trouble here.”'
    const fired = driveSegments(text, 'old-quarry')
    expect(styleRuns(fired)).toEqual([
      { style: 'narrator', count: syllableEvents('Derren plants his boots in the gravel. ').length },
      { style: 'derren', count: syllableEvents('You do not want trouble here.').length },
    ])
    /* Every syllable of the line fired exactly once. */
    expect(fired.length).toBe(syllableEvents(text).length)
  })

  it('the Mara milestone line: narration and all three quotes alternate narrator / mara, nothing dropped', () => {
    const text = "Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are. I've been watching the road both ways, which is a talent.” She stops in front of you, breath short. “I need something looked at that I can't look at myself — not because it's far. Because if his mark's there I'll fall apart, and if it isn't I will too, and I'd rather a witness with a spine.” She swallows. “The milestone, east of here. Tomas used to carve his initials where the road turned. Will you check it for me?”"
    const segments = voiceSegmentsForLine(text, voiceStyleForLine(text))
    expect(segments.map(s => s.style)).toEqual(['narrator', 'mara', 'narrator', 'mara', 'narrator', 'mara'])
    const fired = driveSegments(text)
    expect(styleRuns(fired).map(r => r.style)).toEqual(['narrator', 'mara', 'narrator', 'mara', 'narrator', 'mara'])
    expect(fired.length).toBe(segments.reduce((n, s) => n + syllableEvents(s.text).length, 0))
  })

  it('a pure narration line blips wholly in the narrator style', () => {
    const text = 'The door opens. Rain spills across the stone.'
    const fired = driveSegments(text)
    expect(fired.length).toBeGreaterThan(0)
    expect(styleRuns(fired)).toEqual([{ style: 'narrator', count: fired.length }])
  })

  it('a pure quote line blips wholly in the speaker’s style', () => {
    const text = '**Mara Venn:** “Just look. Please.”'
    const fired = driveSegments(text)
    expect(fired.length).toBe(syllableEvents('Just look. Please.').length)
    expect(styleRuns(fired)).toEqual([{ style: 'mara', count: fired.length }])
  })

  it('an unattributed inscription blips in the narrator’s own synth style', () => {
    const text = 'The tablet reads: “We did not build the lights.”'
    const segments = voiceSegmentsForLine(text, voiceStyleForLine(text))
    expect(segments.map(s => [s.dialogue, s.style])).toEqual([[false, 'narrator'], [true, 'narrator']])
    const fired = driveSegments(text)
    expect(styleRuns(fired)).toEqual([{ style: 'narrator', count: fired.length }])
    expect(fired.length).toBe(syllableEvents(text).length)
  })
})

describe('the mounted narration box — the real synth path, no sinks', () => {
  it('a mixed Derren line blips every syllable of both channels through real oscillators', async () => {
    const text = 'Derren plants his boots in the gravel. “You do not want trouble here.”'
    const expected = expectedOscStarts(text, 'old-quarry')
    const shown = await mountAndReveal(text, 'old-quarry', () => oscStarts.length >= expected)
    expect(shown).toBe(text)
    expect(oscStarts.length).toBe(expected)
  }, 40000)

  it('the Mara milestone line blips every syllable — narration and quotes alike', async () => {
    const text = "Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are. I've been watching the road both ways, which is a talent.” She stops in front of you, breath short. “I need something looked at that I can't look at myself — not because it's far. Because if his mark's there I'll fall apart, and if it isn't I will too, and I'd rather a witness with a spine.” She swallows. “The milestone, east of here. Tomas used to carve his initials where the road turned. Will you check it for me?”"
    const expected = expectedOscStarts(text)
    const shown = await mountAndReveal(text, 'field', () => oscStarts.length >= expected, 60000)
    expect(shown).toBe(text)
    expect(oscStarts.length).toBe(expected)
  }, 70000)

  it('a pure narration line blips through the synth — the narrator has a synth voice now', async () => {
    const text = 'The door opens. Rain spills across the stone.'
    const expected = expectedOscStarts(text)
    const shown = await mountAndReveal(text, 'field', () => oscStarts.length >= expected)
    expect(shown).toBe(text)
    expect(oscStarts.length).toBe(expected)
    expect(oscStarts.length).toBeGreaterThan(0)
  }, 40000)

  it('a pure quote line blips every syllable', async () => {
    const text = '“Just look. Please.”'
    const expected = expectedOscStarts(text)
    const shown = await mountAndReveal(text, 'field', () => oscStarts.length >= expected)
    expect(shown).toBe(text)
    expect(oscStarts.length).toBe(expected)
  }, 40000)
})
