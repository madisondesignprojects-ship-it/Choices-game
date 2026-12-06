import { describe, expect, it } from 'vitest'
import {
  quoteSegments, REVEAL_MS_PER_CHAR, TextReveal, syllableEvents, syllablesFor, voiceStyleForLine, splitNarrationAndDialogue, voiceSegmentsForLine,
} from './reveal'
import { VoiceLine } from './voice'
import { narratorMouthOpenAt, paintNarratorFace } from './scene'

/* The reveal is the clock (Jacob's spec, relayed from the
 * two-voicing-models design): letters appear progressively, a
 * tap accelerates to 4× and never restarts a finished line, the
 * voice fires its syllables off the revealed characters — never
 * off its own schedule — and the narrator's mouth is driven by
 * the same state. These tests drive the reveal with a manual
 * clock: no sleeps, no timing guesses. (The suite they replace
 * asserted the correspondence by sleeping len*9+200ms and hoping;
 * its one hard assertion — the caret — was deleted upstream as
 * "timing-sensitive". Deterministic or nothing.) */

const every = (step: number, until: number): number[] => {
  const out: number[] = []
  for (let t = 0; t <= until; t += step) out.push(t)
  return out
}

describe('TextReveal — letter-by-letter progression', () => {
  it('reveals one character per step at normal speed, in order', () => {
    const seen: number[] = []
    const r = new TextReveal('abcde', { onChar: i => { seen.push(i) } })
    for (const t of every(REVEAL_MS_PER_CHAR, REVEAL_MS_PER_CHAR * 6)) r.tick(t)
    expect(seen).toEqual([0, 1, 2, 3, 4])
    expect(r.done).toBe(true)
    expect(r.revealed).toBe(5)
    expect(r.speaking).toBe(false)
  })

  it('holds at sentence and clause punctuation — the pauses live in the reveal', () => {
    const times: number[] = []
    let now = 0
    const r = new TextReveal('Go. Now, then', { onChar: i => { times[i] = now } })
    for (let t = 0; t <= 4000 && !r.done; t += 8) { now = t; r.tick(t) }
    expect(r.done).toBe(true)
    /* '.' is index 2; the next letter (index 3) must wait out the
     * sentence hold (190ms) beyond its normal step. */
    expect(times[3] - times[2]).toBeGreaterThanOrEqual(190)
    /* ',' is index 7; the clause hold (95ms) applies after it. */
    expect(times[8] - times[7]).toBeGreaterThanOrEqual(95)
  })

  it('tap accelerates to exactly 4× — and a tap after the end restarts NOTHING', () => {
    const text = 'x'.repeat(40)
    let doneCount = 0
    const r = new TextReveal(text, { onDone: () => { doneCount += 1 } })
    r.tick(0)
    r.tick(REVEAL_MS_PER_CHAR * 2) // 2 chars at 1×
    expect(r.revealed).toBe(2)
    r.accelerate()
    /* One quarter of a character interval at 4× = one character-step. */
    r.tick(REVEAL_MS_PER_CHAR * 2 + REVEAL_MS_PER_CHAR / 4)
    expect(r.revealed).toBe(3)
    r.tick(REVEAL_MS_PER_CHAR * 2 + REVEAL_MS_PER_CHAR / 4 + 100000)
    expect(r.done).toBe(true)
    expect(doneCount).toBe(1)
    /* The finished line: further taps and ticks change nothing —
     * no replay, no second onDone, the count stays pinned. */
    r.accelerate()
    r.tick(9999999)
    expect(r.revealed).toBe(40)
    expect(doneCount).toBe(1)
  })
})

describe('syllable correspondence — the voice fires off the letters', () => {
  it('syllableEvents keys every syllable to the index of its first letter', () => {
    const text = 'Mara, wait — listen!'
    const events = syllableEvents(text)
    expect(events.length).toBeGreaterThan(0)
    for (const e of events) {
      expect(/\w/.test(text[e.index])).toBe(true)
    }
    /* Indices strictly increase: the voice can only move forward
     * through the line, exactly as the letters do. */
    for (let i = 1; i < events.length; i++) expect(events[i].index).toBeGreaterThan(events[i - 1].index)
  })

  it('syllablesFor tiles a word without dropping or repeating letters', () => {
    for (const word of ['mara', 'bramble', 'quarry', 'rhythm', 'ae']) {
      expect(syllablesFor(word).join('')).toBe(word.toLowerCase().replace(/[^a-z]/g, ''))
    }
  })

  it('VoiceLine speaks each syllable exactly when its first letter is revealed — never before, never twice', () => {
    const text = 'The winch is jammed again'
    const fired: Array<{ index: number; syllable: string }> = []
    const line = new VoiceLine(text, 'narrator', (syllable, _style, atIndex) => {
      fired.push({ index: atIndex, syllable })
    })
    const expected = syllableEvents(text)
    /* Feed the reveal one letter at a time; after each letter, the
     * set of spoken syllables must be exactly those whose first
     * letter has been revealed — correspondence by construction. */
    for (let i = 0; i < text.length; i++) {
      line.feed(i)
      const shouldHave = expected.filter(e => e.index <= i)
      expect(fired.map(f => f.index)).toEqual(shouldHave.map(e => e.index))
    }
    expect(fired.map(f => f.syllable)).toEqual(expected.map(e => e.syllable))
    /* Feeding past the end, or re-feeding, speaks nothing more. */
    line.feedTo(text.length + 50)
    line.feed(0)
    expect(fired.length).toBe(expected.length)
    line.stop()
  })

  it('a stopped line stays silent', () => {
    const fired: string[] = []
    const line = new VoiceLine('hello there world', 'narrator', s => { fired.push(s) })
    line.feed(0)
    line.stop()
    line.feedTo(17)
    expect(fired.length).toBe(1)
  })
})

describe('who is speaking — attribution, not text-sniffing', () => {

  it('routes quoted NPC speech to character sounds and leaves prose for the narrator', () => {
    const text = '**Mara Venn:** “Thank you,” she says. The lantern trembles in her hand. “Please find him.”'
    const split = splitNarrationAndDialogue(text)
    expect(split.dialogue.map(part => part.text)).toEqual(['Thank you,', 'Please find him.'])
    expect(split.dialogue.map(part => part.style)).toEqual(['mara', 'mara'])
    expect(split.narration).toContain('The lantern trembles in her hand.')
    expect(split.narration).not.toContain('Thank you')
    expect(split.narration).not.toContain('Please find him')
    expect(split.narration).not.toContain('**Mara Venn**')
  })

  it('keeps unquoted description in the narrator channel; an unattributed inscription blips in the narrator synth style', () => {
    const prose = splitNarrationAndDialogue('The door opens. Rain spills across the stone.')
    expect(prose.dialogue).toEqual([])
    expect(prose.narration).toBe('The door opens. Rain spills across the stone.')
    /* The split is total since the mixing fix: EVERY quoted span is
     * a synth segment. An inscription has no character to attribute
     * to, so it takes the narrator's own synth style. (This test
     * once pinned the opposite — inscriptions stayed in a separate
     * spoken-narration channel. That was the gap Jacob reported —
     * quoted words and the character-voice system not mixing —
     * and the channel itself is gone now: the synth is the only
     * voice system there is.) */
    const inscription = splitNarrationAndDialogue('The tablet reads: “We did not build the lights.”')
    expect(inscription.dialogue.map(part => part.text)).toEqual(['We did not build the lights.'])
    expect(inscription.dialogue[0].style).toBe('narrator')
    expect(inscription.narration).toBe('The tablet reads:')
    expect(inscription.narration).not.toContain('We did not build the lights.')
  })

  it('every quoted span in real lines is a synth segment, in the speaker’s style, and none remains in the narration string', () => {
    /* Real lines from engine.ts whose quotes the old attribution
     * gate missed wholesale or in part. Styles resolve by name
     * before/after the quote, then by the speaker the line has
     * established, then by the opening-anchored fallback the
     * caller passes (here: voiceStyleForLine, as NarrationBox
     * computes it). */
    const cases: Array<{ text: string; styles: string[] }> = [
      {
        text: '“Thank you,” Mara says, and means it in a way that costs her. “East of the clearing, where the road straightens.” Her mouth does something complicated. “Just look. Please.”',
        styles: ['mara', 'mara', 'mara'],
      },
      {
        text: 'You unwrap the tablet and hold it out. Derren doesn\'t touch it. “Counting,” he says at last. “It\'s a census.” He looks up. “You could have lied.” He steps back. “Keep it.”',
        styles: ['derren', 'derren', 'derren', 'derren'],
      },
      {
        text: 'Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are.” She stops in front of you, breath short. “The milestone, east of here. Will you check it for me?”',
        styles: ['mara', 'mara'],
      },
      {
        text: 'Old Bramble goes very still. “Oh,” it says. “Oh, that face.” It creaks, softer. “They went up toward the quarry, friend.”',
        styles: ['bush', 'bush', 'bush'],
      },
    ]
    for (const { text, styles } of cases) {
      const split = splitNarrationAndDialogue(text, voiceStyleForLine(text))
      expect(split.dialogue.map(part => part.style)).toEqual(styles)
      for (const part of split.dialogue) expect(split.narration).not.toContain(part.text)
    }
    /* The bush's gossip: no name anywhere, so the caller-supplied
     * opening attribution ('The bush' → bush) carries the quote. */
    const gossip = splitNarrationAndDialogue(
      'The bush\'s branches creak. “Three people came through before the rain.”',
      voiceStyleForLine('The bush\'s branches creak. “Three people came through before the rain.”'),
    )
    expect(gossip.dialogue.map(part => part.style)).toEqual(['bush'])
    expect(gossip.narration).toBe('The bush\'s branches creak.')
  })

  it('recognizes a person speaking after a physical action, even without a bold label', () => {
    const split = splitNarrationAndDialogue('Derren plants his boots in the gravel. “You do not want trouble here.”')
    expect(split.dialogue.map(part => part.text)).toEqual(['You do not want trouble here.'])
    expect(split.dialogue[0].style).toBe('derren')
    expect(split.narration).toContain('Derren plants his boots in the gravel.')
  })

  it('the opening beat is Bramble; narration that merely MENTIONS Mara is the narrator', () => {
    expect(voiceStyleForLine('Oh, good. You’re awake.', 'clearing', false)).toBe('bush')
    expect(voiceStyleForLine('The trackers said Mara Venn passed at dawn, heading east.', 'clearing', false)).toBe('narrator')
    expect(voiceStyleForLine('You remember what Derren Holt said about the winch.', 'old-quarry', false)).toBe('narrator')
    expect(voiceStyleForLine('Mara Venn: "Take the road east."', 'clearing', false)).toBe('mara')
    expect(voiceStyleForLine('Derren Holt: "Mind the winch."', 'old-quarry', false)).toBe('derren')
    expect(voiceStyleForLine('Steel rings on stone.', 'old-quarry', true)).toBe('combat')
  })
})

describe('the whole line, segmented for the one voice system', () => {
  it('a mixed line: narration segments in the narrator style, quotes in the speaker’s, covering every character', () => {
    const text = 'Derren plants his boots in the gravel. “You do not want trouble here.”'
    const segments = voiceSegmentsForLine(text, voiceStyleForLine(text, 'old-quarry', false))
    expect(segments.map(s => [s.dialogue, s.style])).toEqual([[false, 'narrator'], [true, 'derren']])
    /* Coverage: segments plus the quote marks between them tile
     * the line exactly — no character is voiceless, none is
     * voiced twice. */
    const covered = segments.reduce((n, s) => n + (s.end - s.start), 0)
    expect(covered).toBe(text.length - 2) // the two quote marks belong to no segment
    expect(segments[0].start).toBe(0)
    /* The last segment ends where the closing quote mark begins:
     * the mark itself is the only character after it. */
    expect(segments[segments.length - 1].end).toBe(text.length - 1)
    for (let i = 1; i < segments.length; i++) expect(segments[i].start).toBeGreaterThanOrEqual(segments[i - 1].end)
  })

  it('a quote-free line is one segment in the line’s own style — Bramble’s opening beat stays Bramble', () => {
    expect(voiceSegmentsForLine('Oh, good. You’re awake.', voiceStyleForLine('Oh, good. You’re awake.', 'clearing', false)))
      .toEqual([{ start: 0, end: 23, text: 'Oh, good. You’re awake.', style: 'bush', dialogue: false }])
    expect(voiceSegmentsForLine('The door opens. Rain spills across the stone.', 'narrator')[0].style).toBe('narrator')
    expect(voiceSegmentsForLine('Steel rings on stone.', voiceStyleForLine('Steel rings on stone.', 'old-quarry', true))[0].style).toBe('combat')
  })

  it('a bold speaker label belongs to no segment, and the quote after it is the speaker’s', () => {
    const text = '**Mara Venn:** “Thank you,” she says. The lantern trembles in her hand. “Please find him.”'
    const segments = voiceSegmentsForLine(text, voiceStyleForLine(text))
    expect(segments.map(s => [s.dialogue, s.style])).toEqual([
      [true, 'mara'], [false, 'narrator'], [true, 'mara'],
    ])
    expect(segments.some(s => s.text.includes('**'))).toBe(false)
    /* The narration between the quotes keeps its words. */
    expect(segments[1].text).toContain('The lantern trembles in her hand.')
  })

  it('a pure quote line is a single dialogue segment', () => {
    const segments = voiceSegmentsForLine('“Just look. Please.”', 'narrator')
    expect(segments).toEqual([{ start: 1, end: 19, text: 'Just look. Please.', style: 'narrator', dialogue: true }])
  })
})

describe('the narrator face — mouth driven by the reveal state', () => {
  it('the mouth is shut and still when nothing is being spoken', () => {
    for (const t of [0, 137, 1000, 5432, 99999]) {
      expect(narratorMouthOpenAt(t, false)).toBe(0)
    }
  })

  it('the mouth articulates — varying, sometimes wide — while speaking', () => {
    const samples = every(37, 4000).map(t => narratorMouthOpenAt(t, true))
    expect(Math.max(...samples)).toBeGreaterThan(0.6)
    expect(new Set(samples.map(v => v.toFixed(2))).size).toBeGreaterThan(6)
    for (const v of samples) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1) }
  })

  it('the painted mouth is taller mid-speech than at rest', () => {
    const paint = (speaking: boolean, t: number): Array<[number, number, number, number]> => {
      const rects: Array<[number, number, number, number]> = []
      const ctx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
        fillRect: (x: number, y: number, w: number, h: number) => { rects.push([x, y, w, h]) },
        strokeRect: () => {}, beginPath: () => {}, ellipse: () => {}, fill: () => {}, stroke: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
      }
      paintNarratorFace(ctx as unknown as CanvasRenderingContext2D, t, speaking)
      return rects
    }
    /* The mouth cavity is the rect at (49, 92) w=22, present only
     * while the mouth is open; at rest there is no cavity at all,
     * just the lip line. (49, 92, 22) is the carving's (52, 83,
     * 16) mouth seen through the ×1.36 lens scene.tsx paints the
     * narrator through — the lens grew this round (1.28→1.36) so
     * the head keeps its presence in the shorter narration box. */
    const cavityAt = (speaking: boolean, t: number) =>
      paint(speaking, t).find(([x, y, w]) => x === 49 && y === 92 && w === 22)?.[3]
    expect(cavityAt(false, 1000)).toBeUndefined()
    /* Find a speaking moment with the mouth wide and compare. */
    let wide = 0
    for (let t = 0; t < 4000; t += 13) wide = Math.max(wide, cavityAt(true, t) ?? 0)
    expect(wide).toBeGreaterThanOrEqual(3)
  })
})

describe('quoteSegments — dialogue pops (Jacob: quoted text in bold)', () => {
  /* The narration box bolds whatever stands inside quotation
   * marks, so speech reads at a glance. The segmenter is the
   * whole rule: curly double quotes pair up, straight doubles
   * toggle, apostrophes are never quotes, and the marks belong
   * to the quoted segment. */
  const quotedText = (text: string) => quoteSegments(text).filter(s => s.quoted).map(s => s.text)

  it('marks a curly-quoted span, marks included, and leaves the narration plain', () => {
    const line = 'The bush’s branches creak. “Three people came through,” it says, unhelpfully.'
    expect(quotedText(line)).toEqual(['“Three people came through,”'])
    expect(quoteSegments(line).map(s => s.text).join('')).toBe(line) // segments tile the line, nothing lost
  })

  it('never treats an apostrophe as a quote — contractions stay narration', () => {
    expect(quotedText('It’s not that I don’t care. I’m a bush.')).toEqual([])
    expect(quotedText("Don't look at me like that.")).toEqual([])
  })

  it('toggles straight double quotes the same way', () => {
    expect(quotedText('She said "no" and kept walking.')).toEqual(['"no"'])
  })

  it('handles two speeches in one line', () => {
    expect(quotedText('“Go,” she said. “Now.”')).toEqual(['“Go,”', '“Now.”'])
  })

  it('an unterminated quote quotes the rest — a reveal prefix cut mid-speech stays bold', () => {
    const full = 'Derren says, “I did not go down after him.”'
    const prefix = full.slice(0, full.indexOf('go'))
    expect(quotedText(prefix)).toEqual(['“I did not '])
  })

  it('plain narration and empty lines segment to nothing quoted', () => {
    expect(quotedText('The quarry has come up twice now.')).toEqual([])
    expect(quoteSegments('')).toEqual([])
  })
})
