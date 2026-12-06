/**
 * reveal.ts — THE text progression system. One module, one clock.
 *
 * Every spoken line in the game — the narrator's HAPPENING text and
 * character dialogue alike — is revealed through a TextReveal. The
 * reveal is the master clock for everything that used to run on its
 * own timer and drift apart:
 *
 *   - the letters appear letter-by-letter, driven by tick(now);
 *   - punctuation holds live HERE (a sentence end holds the reveal
 *     for a beat), so a voice that fires on revealed characters
 *     pauses exactly where the text pauses;
 *   - the voice (voice.ts) fires a syllable at the moment the
 *     reveal crosses that syllable's first letter — correspondence
 *     by construction, not by two pacing models hoping to agree;
 *   - the narrator stone face's mouth is driven by the same
 *     `speaking` state the reveal publishes.
 *
 * This replaces the arrangement ChatGPT shipped, in which the text
 * advanced on a setInterval at a flat 32ms/char while the voice
 * pre-scheduled the whole line's syllables on the WebAudio clock
 * from a different pacing model (per-syllable steps + punctuation
 * pauses the text never took), and a tap restarted the voice from
 * a character fraction that did not map onto its syllable pacing.
 * The two coincided on average and drifted on every real line.
 */

export const REVEAL_MS_PER_CHAR = 78
export const REVEAL_FAST_MULTIPLIER = 4
export const SENTENCE_HOLD_MS = 190
export const CLAUSE_HOLD_MS = 95

const SENTENCE_END = /[.!?]/
const CLAUSE_END = /[,;:]/

export type RevealHooks = {
  /** Fired once per newly revealed character, in order. */
  onChar?: (index: number, char: string) => void
  /** Fired exactly once, when the last character lands. */
  onDone?: () => void
}

export class TextReveal {
  readonly text: string
  revealed = 0
  done = false
  /** True while characters are still landing — the stone face's
   * mouth and the voice both key off this one state. */
  get speaking(): boolean { return !this.done }
  get fraction(): number { return this.text.length === 0 ? 1 : this.revealed / this.text.length }

  private speed = 1
  private carryMs = 0
  private holdMs = 0
  private last: number | null = null
  private hooks: RevealHooks

  constructor(text: string, hooks: RevealHooks = {}) {
    this.text = text
    this.hooks = hooks
    if (text.length === 0) this.done = true
  }

  /** Tap-to-accelerate: 4× from wherever the reveal stands. A tap
   * after the line has finished is a no-op — it must never restart
   * or replay anything (Jacob's spec, verbatim). */
  accelerate(): void {
    if (this.done) return
    this.speed = REVEAL_FAST_MULTIPLIER
  }

  get accelerated(): boolean { return this.speed > 1 }

  /** Advance the reveal to timestamp `now` (ms, any monotonic
   * clock). The first tick only primes the clock. */
  tick(now: number): void {
    if (this.done) return
    if (this.last === null) { this.last = now; return }
    let dt = (now - this.last) * this.speed
    this.last = now
    if (dt <= 0) return
    /* A punctuation hold is paid out of real elapsed time before
     * any new characters land — the text visibly pauses, and
     * because the voice fires on characters, it pauses too. */
    if (this.holdMs > 0) {
      const paid = Math.min(this.holdMs, dt)
      this.holdMs -= paid
      dt -= paid
      if (dt <= 0) return
    }
    this.carryMs += dt
    while (this.carryMs >= REVEAL_MS_PER_CHAR && this.revealed < this.text.length) {
      this.carryMs -= REVEAL_MS_PER_CHAR
      const index = this.revealed
      const char = this.text[index]
      this.revealed++
      this.hooks.onChar?.(index, char)
      if (SENTENCE_END.test(char)) { this.holdMs = SENTENCE_HOLD_MS; break }
      if (CLAUSE_END.test(char)) { this.holdMs = CLAUSE_HOLD_MS; break }
    }
    if (this.revealed >= this.text.length) {
      this.done = true
      this.hooks.onDone?.()
    }
  }
}

/** Split a word into pronounceable chunks — the same syllable
 * heuristic the voice synth has always used, moved here because
 * the chunk boundaries are a property of the TEXT, and the reveal
 * (not the synth) is what walks the text. */
export function syllablesFor(word: string): string[] {
  const letters = word.toLowerCase().replace(/[^a-z']/g, '')
  if (!letters) return []
  const chunks = letters.match(/[^aeiouy]*[aeiouy]+[^aeiouy]*/g) ?? [letters]
  return chunks.filter(Boolean).slice(0, 7)
}

export type SyllableEvent = { index: number; syllable: string }

/** Every syllable in a line, keyed to the character index of its
 * first letter. A voice line fires its events as the reveal
 * crosses them — the sound of a syllable can never precede or
 * outlive its letters. Pure and pinned by reveal.test.ts. */
export function syllableEvents(text: string): SyllableEvent[] {
  const events: SyllableEvent[] = []
  const wordPattern = /\S+/g
  let match: RegExpExecArray | null
  while ((match = wordPattern.exec(text)) !== null) {
    const word = match[0]
    const parts = syllablesFor(word)
    if (!parts.length) continue
    /* The chunks tile the word's letters in order, so chunk k
     * starts at the letter whose ordinal is the sum of the
     * previous chunks' lengths; translate that ordinal back to a
     * character index inside the raw word (skipping punctuation). */
    let lettersBefore = 0
    for (const part of parts) {
      let ordinal = -1
      let seen = 0
      for (let i = 0; i < word.length; i++) {
        if (/[a-zA-Z']/.test(word[i])) {
          if (seen === lettersBefore) { ordinal = i; break }
          seen++
        }
      }
      if (ordinal >= 0) events.push({ index: match.index + ordinal, syllable: part })
      lettersBefore += part.length
    }
  }
  return events
}

export type QuoteSegment = { text: string; quoted: boolean }

/** Split a line into quoted and unquoted segments — the dialogue
 * and the narration around it (Jacob: quoted text renders BOLD, so
 * the person reading isn't getting bored — speech must pop off the
 * narration instead of blending into the wall of text). The game's
 * dialogue is set in curly double quotes (“…”); straight double
 * quotes toggle the same way. Apostrophes — curly or straight —
 * are never quotes: the text is full of contractions, and a
 * segmenter that bolded from the apostrophe in "don't" onward
 * would be worse than none. The quote marks themselves belong to
 * the quoted segment, so a whole spoken span reads as one bold
 * breath. An unterminated opening quote quotes the rest of the
 * line — which is also exactly right for a reveal prefix cut
 * mid-sentence: the partial quote is bold for the part that has
 * landed. Pure and pinned by reveal.test.ts; the narration box
 * segments the REVEALED prefix, so styling rides the reveal clock
 * without touching its pacing. */
export function quoteSegments(text: string): QuoteSegment[] {
  const segments: QuoteSegment[] = []
  let quoted = false
  let current = ''
  /* flush takes the segment's state explicitly: at a closing
   * mark the state flips as part of the same step, and reading
   * the live flag after the flip would file the speech under
   * narration. */
  const flush = (state: boolean) => {
    if (current) { segments.push({ text: current, quoted: state }); current = '' }
  }
  for (const char of text) {
    if (char === '“') {
      if (!quoted) { flush(false); quoted = true }
      current += char
    } else if (char === '”') {
      current += char
      if (quoted) { flush(true); quoted = false }
    } else if (char === '"') {
      if (!quoted) { flush(false); quoted = true; current += char }
      else { current += char; flush(true); quoted = false }
    } else {
      current += char
    }
  }
  flush(quoted)
  return segments
}

/** Which voice speaks a line. Deterministic, and deliberately
 * conservative — this replaces ChatGPT's content regexes, which
 * scanned the WHOLE line and switched voices whenever a line
 * merely mentioned a character ("Mara is to be told…" spoke in
 * Mara's voice). A character's voice now requires the line to be
 * theirs from its opening; everything else is the narrator — the
 * stone face is the game's default speaker, and its voice is the
 * deep 'narrator' style. Combat narration keeps the combat style. */
export function voiceStyleForLine(text: string, scene = 'field', combat = false): string {
  if (combat) return 'combat'
  const opening = text.trimStart()
  if (/^old bramble\b/i.test(opening) || /^the bush\b/i.test(opening)) return 'bush'
  /* The game's opening beat is Bramble speaking, verbatim. */
  if (/^oh, good\./i.test(opening)) return 'bush'
  if (/^mara\b/i.test(opening)) return 'mara'
  if (/^derren\b/i.test(opening)) return 'derren'
  void scene // narration is the narrator's, wherever it happens
  return 'narrator'
}


export type DialogueVoiceSegment = { start: number; end: number; text: string; style: string }

const SPEAKER_NAME = /(Old Bramble|Mara(?: Venn)?|Derren(?: Holt)?)/i
const SPEECH_VERB = '(?:says?|asks?|replies?|answers?|whispers?|mutters?|calls?|shouts?)'

function styleForSpeakerName(name: string): string {
  if (/bramble/i.test(name)) return 'bush'
  if (/mara/i.test(name)) return 'mara'
  return 'derren'
}

type FoundQuote = DialogueVoiceSegment & { spanStart: number; spanEnd: number }

/**
 * Find every quoted span in a line and resolve the synth style
 * that speaks it. EVERY quoted span is dialogue — the split used
 * to route a quote to the synth only when it passed one of four
 * narrow attribution heuristics (a name within 110 chars before
 * it, a speech verb within 65, a pronoun tag after), and real
 * lines fail those constantly: a speaker named at a line's
 * opening is out of the window by the second quote, tags like
 * "She stops" or "Mara says" AFTER a quote matched nothing, and
 * later quotes in one speech lost the speaker the first quote had
 * established. The missed quotes were read aloud by the system
 * text-to-speech narrator instead — while quoteSegments bolded
 * them on screen as dialogue. Jacob: "the two aren't mixing
 * because it won't play or read the quoted words at all."
 *
 * The style for each quote resolves, in order:
 *   1. a speaker named in the text just before the quote (a bold
 *      label, or the name in the preceding narration);
 *   2. a speaker named in a speech tag just AFTER the quote
 *      ("…” Mara says");
 *   3. the line's established speaker — once a quote in the line
 *      resolves to a character by name, that character keeps the
 *      line's later quotes until another name resolves;
 *   4. the caller's fallback style (NarrationBox passes
 *      voiceStyleForLine's opening-anchored attribution for the
 *      whole line; 'narrator' by default) — so an unattributed
 *      quote (an inscription, a remembered line) blips in the
 *      narrator's own synth style rather than being dropped.
 */
function findDialogue(text: string, fallbackStyle: string): FoundQuote[] {
  const found: FoundQuote[] = []
  const quotePattern = /“([^”]+)”|"([^"\n]+)"/g
  let match: RegExpExecArray | null
  let establishedStyle: string | null = null
  while ((match = quotePattern.exec(text)) !== null) {
    const spoken = match[1] ?? match[2] ?? ''
    if (!spoken.trim()) continue
    const before = text.slice(Math.max(0, match.index - 150), match.index)
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 90)
    let style: string | null = null
    /* The nearest name before the quote wins: a label at the very
     * end of the preceding text first, else the LAST speaker name
     * in the window (an earlier mention of someone else must not
     * outvote the person the narration just put on stage). */
    let namedBefore = before.match(new RegExp(`\\*\\*${SPEAKER_NAME.source}:?\\*\\*\\s*$`, 'i'))
    if (!namedBefore) {
      const all = [...before.matchAll(new RegExp(SPEAKER_NAME.source, 'gi'))]
      namedBefore = all.length ? all[all.length - 1] : null
    }
    if (namedBefore) {
      style = styleForSpeakerName(namedBefore[1])
      establishedStyle = style
    } else {
      const namedAfter = after.match(new RegExp(`^\\s*${SPEAKER_NAME.source}\\b[^“”"]{0,24}?\\b${SPEECH_VERB}\\b`, 'i'))
      if (namedAfter) {
        style = styleForSpeakerName(namedAfter[1])
        establishedStyle = style
      }
    }
    if (!style) style = establishedStyle ?? fallbackStyle

    const start = match.index + 1
    found.push({
      start, end: start + spoken.length, text: spoken, style,
      spanStart: match.index, spanEnd: match.index + match[0].length,
    })
  }
  return found
}

/**
 * The narration/dialogue split of a line: the narration with the
 * quoted spans (and bold speaker labels) taken out, plus the
 * dialogue segments with their positions and styles. There is
 * exactly one voice system now — the synth — so this split no
 * longer routes text between two engines; NarrationBox voices a
 * line through voiceSegmentsForLine below, and this view of the
 * split remains for anything that needs the narration as a plain
 * string (and for the tests that pin the attribution rules).
 */
export function splitNarrationAndDialogue(text: string, fallbackStyle = 'narrator'): { narration: string; dialogue: DialogueVoiceSegment[] } {
  const found = findDialogue(text, fallbackStyle)
  const dialogue = found.map(({ start, end, text: spoken, style }) => ({ start, end, text: spoken, style }))

  let cursor = 0
  const narrationParts: string[] = []
  for (const quote of found) {
    narrationParts.push(text.slice(cursor, quote.spanStart))
    cursor = quote.spanEnd
  }
  narrationParts.push(text.slice(cursor))
  const narration = narrationParts.join(' ')
    .replace(/\*\*(?:Old Bramble|Mara(?: Venn)?|Derren(?: Holt)?):?\*\*\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return { narration, dialogue }
}

export type VoiceSegment = { start: number; end: number; text: string; style: string; dialogue: boolean }

const SPEAKER_LABEL = /\*\*(?:Old Bramble|Mara(?: Venn)?|Derren(?: Holt)?):?\*\*/gi

/**
 * The whole line as an ordered list of voice segments — the ONLY
 * routing the narration box uses. Jacob's directive: "I only want
 * character noises from now on. Even the narrator. Get rid of any
 * other voice model." So every character of a displayed line is
 * blipped by the synth, in exactly one style:
 *
 *   - quoted spans are dialogue segments, in the attributed
 *     speaker's style (findDialogue's resolution above);
 *   - everything else is a narration segment, in the NARRATOR's
 *     own synth style — the deep, slow stone voice (voice.ts's
 *     'narrator': pitch 0.58, speed 0.8, color 0.16);
 *   - bold speaker labels (**Mara Venn:**) belong to no segment,
 *     like the quote marks themselves: they are stage directions
 *     for the reader, not words anyone says;
 *   - a line with NO quoted spans is a single segment in the
 *     caller's fallback style — voiceStyleForLine's
 *     opening-anchored attribution — so a character speaking
 *     verbatim without quotes (Bramble's opening beat) keeps
 *     their own voice, and combat narration keeps the combat
 *     style, exactly as the whole-line synth always did.
 *
 * Segments carry their positions in the original text, so the
 * reveal feeds each one by the same character indices it reveals.
 */
export function voiceSegmentsForLine(text: string, fallbackStyle = 'narrator'): VoiceSegment[] {
  const found = findDialogue(text, fallbackStyle)
  if (!found.length) {
    return text.trim() ? [{ start: 0, end: text.length, text, style: fallbackStyle, dialogue: false }] : []
  }
  const blocks: Array<{ start: number; end: number; quote?: FoundQuote }> =
    found.map(quote => ({ start: quote.spanStart, end: quote.spanEnd, quote }))
  let label: RegExpExecArray | null
  SPEAKER_LABEL.lastIndex = 0
  while ((label = SPEAKER_LABEL.exec(text)) !== null) {
    blocks.push({ start: label.index, end: label.index + label[0].length })
  }
  blocks.sort((a, b) => a.start - b.start)
  const segments: VoiceSegment[] = []
  let cursor = 0
  const narrationSpan = (start: number, end: number) => {
    if (end <= start) return
    const slice = text.slice(start, end)
    if (!slice.trim()) return
    segments.push({ start, end, text: slice, style: 'narrator', dialogue: false })
  }
  for (const block of blocks) {
    if (block.start < cursor) continue
    narrationSpan(cursor, block.start)
    if (block.quote) {
      segments.push({ start: block.quote.start, end: block.quote.end, text: block.quote.text, style: block.quote.style, dialogue: true })
    }
    cursor = Math.max(cursor, block.end)
  }
  narrationSpan(cursor, text.length)
  return segments
}
