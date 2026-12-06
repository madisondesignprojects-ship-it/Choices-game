// @vitest-environment jsdom
/**
 * The narrator has ONE voice (Jacob: "It keeps giving different
 * voices. I need the same one, the whisper creepy one that it
 * usually plays").
 *
 * Two bugs, two rounds. Round one was timing: speechSynthesis
 * .getVoices() is empty until the browser loads its voice list
 * asynchronously, and the list grows in stages. The old selector
 * raced that load against a 500ms timeout and cached whatever
 * the moment produced — an empty list locked the cache to null
 * (the OS default voice) for the whole session, a partial list
 * locked a partial-list pick, and only a list that arrived in
 * time produced the preferred voice. The settled-list locking
 * fixed that, and the race tests below still pin it shut.
 *
 * Round two was the pick itself: the settled preference order
 * landed on Daniel, an en-GB voice, and Jacob's verdict was
 * "now it's like a British guy but I don't want that." The
 * whisper he usually heard under the old race was a different
 * outcome of it. So the pick is now: a voice literally named
 * "Whisper" first (the novelty voice macOS/iOS ship); British
 * voices excluded while any other English voice exists; and if
 * the only English voices are British, no explicit voice at all
 * rather than the British guy. These tests stage the arrivals
 * against a fake speechSynthesis and assert that every narrator
 * utterance — across a battery of real lines from the game —
 * carries the identical voice object and the identical fixed
 * delivery (pitch/rate/volume), no matter when the list showed
 * up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NARRATOR_PITCH, NARRATOR_RATE, NARRATOR_VOICE_SETTLE_MS, NARRATOR_VOICE_WAIT_CAP_MS,
  NARRATOR_VOLUME, VoiceLine, _setSpeechChannelForTests, pickNarratorVoice, speakNarrator,
  type SyllableSink,
} from './voice'
import { splitNarrationAndDialogue } from './reveal'

function fakeVoice(name: string, lang = 'en-GB', localService = true): SpeechSynthesisVoice {
  return {
    name, lang, localService, default: false,
    voiceURI: `test://voices/${name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
  } as SpeechSynthesisVoice
}

class FakeUtterance {
  voice: SpeechSynthesisVoice | null = null
  pitch = 1
  rate = 1
  volume = 1
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly text: string) {}
}

class FakeSynthesis {
  voices: SpeechSynthesisVoice[] = []
  spoken: FakeUtterance[] = []
  private listeners = new Set<() => void>()
  getVoices(): SpeechSynthesisVoice[] { return this.voices }
  speak(utterance: FakeUtterance): void { this.spoken.push(utterance) }
  cancel(): void { /* the fake has no playback to cancel */ }
  addEventListener(_type: string, listener: () => void): void { this.listeners.add(listener) }
  removeEventListener(_type: string, listener: () => void): void { this.listeners.delete(listener) }
  /** Replace the voice list and fire voiceschanged, the way the
   * browser does as its list loads in stages. */
  deliverVoices(voices: SpeechSynthesisVoice[]): void {
    this.voices = voices
    for (const listener of [...this.listeners]) listener()
  }
}

/* An Apple-flavoured full list. Daniel (en-GB) sits in it the
 * way he sits in every real Apple list — and must now NEVER be
 * the pick. With 'daniel' out of the preference order and en-GB
 * excluded, the settled pick from this list is Alex (en-US). */
const DANIEL = fakeVoice('Daniel', 'en-GB')
const ALEX = fakeVoice('Alex', 'en-US')
const WHISPER = fakeVoice('Whisper', 'en-US')
const GUY = fakeVoice('Microsoft Guy', 'en-US')
const FULL_LIST: SpeechSynthesisVoice[] = [
  fakeVoice('Samantha', 'en-US'),
  DANIEL,
  fakeVoice('Karen', 'en-AU'),
  fakeVoice('Moira', 'en-IE'),
  fakeVoice('Google US English', 'en-US', false),
  fakeVoice('Thomas', 'fr-FR'),
  ALEX,
]
/* A device whose only English voices are British. */
const ONLY_GB_LIST: SpeechSynthesisVoice[] = [
  DANIEL,
  fakeVoice('Kate', 'en-GB'),
  fakeVoice('Serena', 'en-GB'),
  fakeVoice('Thomas', 'fr-FR'),
]

let synthesis: FakeSynthesis

function installChannel(): void {
  _setSpeechChannelForTests({
    synthesis: synthesis as unknown as SpeechSynthesis,
    createUtterance: (text: string) => new FakeUtterance(text) as unknown as SpeechSynthesisUtterance,
  })
}

beforeEach(() => {
  synthesis = new FakeSynthesis()
  installChannel()
})

afterEach(() => {
  _setSpeechChannelForTests(null)
  vi.useRealTimers()
})

describe('pickNarratorVoice — the pick itself is a pure function of the list', () => {
  it('returns null for an empty or non-English list — no decision, never a default-voice decision', () => {
    expect(pickNarratorVoice([])).toBeNull()
    expect(pickNarratorVoice([fakeVoice('Thomas', 'fr-FR')])).toBeNull()
  })

  it('picks the same voice from the same list in any order, every time', () => {
    expect(pickNarratorVoice(FULL_LIST)).toBe(ALEX)
    expect(pickNarratorVoice([...FULL_LIST].reverse())).toBe(ALEX)
    expect(pickNarratorVoice([FULL_LIST[3], FULL_LIST[0], FULL_LIST[5], FULL_LIST[2], FULL_LIST[1], FULL_LIST[4], FULL_LIST[6]])).toBe(ALEX)
    expect(pickNarratorVoice(FULL_LIST)).toBe(pickNarratorVoice(FULL_LIST))
  })

  it('a voice literally named Whisper beats everything, Daniel and Guy included', () => {
    expect(pickNarratorVoice([DANIEL, GUY, WHISPER])).toBe(WHISPER)
    expect(pickNarratorVoice([WHISPER, ...FULL_LIST])).toBe(WHISPER)
    expect(pickNarratorVoice([...FULL_LIST, WHISPER].reverse())).toBe(WHISPER)
    /* The name match is exact but case-insensitive… */
    const lower = fakeVoice('whisper', 'en-US')
    expect(pickNarratorVoice([DANIEL, lower])).toBe(lower)
    /* …and merely containing the word does not claim the slot. */
    const whispery = fakeVoice('Whispery Pines', 'en-US')
    expect(pickNarratorVoice([DANIEL, whispery, GUY])).toBe(GUY)
  })

  it('Daniel is never the pick while any non-British English voice exists', () => {
    expect(pickNarratorVoice([DANIEL, GUY])).toBe(GUY)
    expect(pickNarratorVoice([GUY, DANIEL])).toBe(GUY)
    const samantha = fakeVoice('Samantha', 'en-US')
    expect(pickNarratorVoice([DANIEL, samantha])).toBe(samantha)
    expect(pickNarratorVoice(FULL_LIST)).not.toBe(DANIEL)
  })

  it('a list whose only English voices are British yields no voice at all', () => {
    expect(pickNarratorVoice(ONLY_GB_LIST)).toBeNull()
    expect(pickNarratorVoice([DANIEL])).toBeNull()
    expect(pickNarratorVoice([fakeVoice('Kate', 'en-GB')])).toBeNull()
  })

  it('falls back deterministically when no preferred name exists', () => {
    const enhanced = fakeVoice('Zoe (Enhanced)', 'en-US')
    expect(pickNarratorVoice([fakeVoice('Samantha', 'en-US', false), enhanced])).toBe(enhanced)
    const local = fakeVoice('Karen', 'en-AU')
    expect(pickNarratorVoice([fakeVoice('Samantha', 'en-US', false), local])).toBe(local)
    /* The fallbacks respect the British exclusion too. */
    const gbEnhanced = fakeVoice('Daniel (Enhanced)', 'en-GB')
    const remote = fakeVoice('Google US English', 'en-US', false)
    expect(pickNarratorVoice([gbEnhanced, remote])).toBe(remote)
  })
})

describe('speakNarrator — one voice, whatever the load timing', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('a list that arrives after the old 500ms poison point still yields the preferred voice', () => {
    /* The old code's exact failure: first line fires with an empty
     * list; 500ms pass; the cache locks to the OS default for the
     * whole session. */
    expect(speakNarrator('The clearing is quiet.')).toBe(true)
    vi.advanceTimersByTime(500)
    expect(synthesis.spoken).toHaveLength(0) // nothing spoken in a wrong voice while waiting
    vi.advanceTimersByTime(1000)
    expect(synthesis.spoken).toHaveLength(0)
    synthesis.deliverVoices(FULL_LIST)
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(1)
    expect(synthesis.spoken[0].voice).toBe(ALEX)
    /* And once locked, later lines speak at once, in the same voice. */
    speakNarrator('The track runs east.')
    expect(synthesis.spoken).toHaveLength(2)
    expect(synthesis.spoken[1].voice).toBe(ALEX)
  })

  it('a partial list never locks its pick — the settled full list wins', () => {
    synthesis.deliverVoices([DANIEL]) // stage one: only the British guy exists
    speakNarrator('The clearing is quiet.')
    vi.advanceTimersByTime(100) // before the settle window closes
    synthesis.deliverVoices(FULL_LIST) // stage two: the full list lands
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(1)
    expect(synthesis.spoken[0].voice).toBe(ALEX) // not anything the partial list offered
  })

  it('a list that never arrives costs one line the default voice — and locks nothing', () => {
    speakNarrator('The clearing is quiet.')
    vi.advanceTimersByTime(NARRATOR_VOICE_WAIT_CAP_MS)
    expect(synthesis.spoken).toHaveLength(1)
    expect(synthesis.spoken[0].voice).toBeNull() // this line fell back…
    synthesis.deliverVoices(FULL_LIST)
    speakNarrator('The track runs east.')
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(2)
    expect(synthesis.spoken[1].voice).toBe(ALEX) // …but the cache was never poisoned
  })

  it('a British-only list speaks with no explicit voice — and locks nothing against a later Whisper', () => {
    synthesis.deliverVoices(ONLY_GB_LIST)
    speakNarrator('The clearing is quiet.')
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(1)
    expect(synthesis.spoken[0].voice).toBeNull() // never the British guy, by Jacob's word
    /* The null locked nothing: when a list with Whisper arrives,
     * the next line claims it. */
    synthesis.deliverVoices([...ONLY_GB_LIST, WHISPER])
    speakNarrator('The track runs east.')
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(2)
    expect(synthesis.spoken[1].voice).toBe(WHISPER)
  })

  it('when the settled list names a Whisper, every line locks onto it', () => {
    synthesis.deliverVoices([DANIEL, GUY, WHISPER])
    speakNarrator('The clearing is quiet.')
    vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    expect(synthesis.spoken).toHaveLength(1)
    expect(synthesis.spoken[0].voice).toBe(WHISPER)
    speakNarrator('The track runs east.')
    expect(synthesis.spoken).toHaveLength(2)
    expect(synthesis.spoken[1].voice).toBe(WHISPER)
  })

  it('every real narrator line speaks with the identical voice and delivery', () => {
    synthesis.deliverVoices(FULL_LIST)
    /* Real lines from engine.ts / the talks-back round, run through
     * the same narration/dialogue split NarrationBox uses: plain
     * narration, narration naming Mara and Derren, a pending
     * question, a narrator aside, quoted NPC speech (prose still
     * narrated), an unattributed inscription (stays narration). */
    const lines = [
      'The winch is already turning. The heavy stone slab has shifted enough to leave a narrow opening.',
      'The lower passage is open. Do you descend?',
      'The trackers said Mara Venn passed at dawn, heading east.',
      'You remember what Derren Holt said about the winch.',
      "You settle against the shack's least-rotten wall and catch your breath. The cold creeps in, but the brief rest helps. The world, for once, waits — it does so love an audience.",
      "Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are. I've been watching the road both ways, which is a talent.” She stops in front of you, breath short. “I need something looked at that I can't look at myself — not because it's far. Because if his mark's there I'll fall apart, and if it isn't I will too, and I'd rather a witness with a spine.” She swallows. “The milestone, east of here. Tomas used to carve his initials where the road turned. Will you check it for me?”",
      'Derren plants his boots in the gravel. “You do not want trouble here.”',
      'The tablet reads: “We did not build the lights.”',
    ]
    let spokenLines = 0
    for (const line of lines) {
      const { narration } = splitNarrationAndDialogue(line)
      if (!narration) continue
      spokenLines++
      expect(speakNarrator(narration)).toBe(true)
      vi.advanceTimersByTime(NARRATOR_VOICE_SETTLE_MS)
    }
    expect(synthesis.spoken).toHaveLength(spokenLines)
    for (const utterance of synthesis.spoken) {
      expect(utterance.voice).toBe(ALEX)
      expect(utterance.pitch).toBe(NARRATOR_PITCH)
      expect(utterance.rate).toBe(NARRATOR_RATE)
      expect(utterance.volume).toBe(NARRATOR_VOLUME)
    }
  })
})

describe('character voices — distinct, and each one stable', () => {
  const EXPECTED: Record<string, { pitch: number; speed: number; color: number; name: string }> = {
    narrator: { pitch: 0.58, speed: 0.8, color: 0.16, name: 'narrator' },
    bush: { pitch: 1.28, speed: 1.12, color: 0.78, name: 'bush' },
    mara: { pitch: 1.12, speed: 0.98, color: 0.64, name: 'mara' },
    derren: { pitch: 0.82, speed: 0.88, color: 0.42, name: 'derren' },
  }

  function recordStyle(text: string, styleKey: string) {
    const seen: Array<{ pitch: number; speed: number; color: number; name: string }> = []
    const sink: SyllableSink = (_syllable, style) => { seen.push({ ...style }) }
    const line = new VoiceLine(text, styleKey, sink)
    line.feedTo(text.length)
    line.stop()
    return seen
  }

  it('every syllable of a character line carries that character’s exact style', () => {
    for (const [key, expected] of Object.entries(EXPECTED)) {
      const seen = recordStyle('Well? I have stood in this one spot for sixty years.', key)
      expect(seen.length).toBeGreaterThan(0)
      for (const style of seen) expect(style).toEqual(expected)
    }
  })

  it('the same character sounds identical across different lines', () => {
    const a = recordStyle('Careful. I do not know you, and I do not owe you anything.', 'mara')
    const b = recordStyle('The milestone, east of here. Will you check it for me?', 'mara')
    expect(a[0]).toEqual(b[0])
    expect(a[0]).toEqual(EXPECTED.mara)
  })

  it('the characters stay distinct from one another and from the narrator', () => {
    const styles = Object.keys(EXPECTED).map(key => recordStyle('The road is long.', key)[0])
    const signatures = styles.map(s => `${s.pitch}/${s.speed}/${s.color}`)
    expect(new Set(signatures).size).toBe(styles.length)
  })

  it('quoted speech keeps its speaker through the split — Mara’s words are Mara’s, Derren’s are Derren’s', () => {
    const mara = splitNarrationAndDialogue('Mara stops in front of you, breath short. “The milestone, east of here. Will you check it for me?”')
    expect(mara.dialogue.map(d => d.style)).toEqual(['mara'])
    const derren = splitNarrationAndDialogue('Derren plants his boots in the gravel. “You do not want trouble here.”')
    expect(derren.dialogue.map(d => d.style)).toEqual(['derren'])
  })
})
