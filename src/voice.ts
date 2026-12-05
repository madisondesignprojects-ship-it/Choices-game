type VoiceStyle = { pitch: number; speed: number; color: number; name: string }

const STYLES: Record<string, VoiceStyle> = {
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

let context: AudioContext | null = null
let enabled = true
let masterVolume = 0.62
let activeNodes: AudioNode[] = []
let timers: number[] = []
let playbackToken = 0

export function setVoiceEnabled(value: boolean) {
  enabled = value
  if (!value) stopVoice()
}

export function setVoiceVolume(value: number) {
  masterVolume = Math.max(0, Math.min(1, value))
}

export function stopVoice() {
  playbackToken++
  timers.forEach(window.clearTimeout)
  timers = []
  activeNodes.forEach(node => {
    try { node.disconnect() } catch { /* already disconnected */ }
  })
  activeNodes = []
}

function audioContext() {
  const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextClass) return null
  if (!context) context = new AudioContextClass()
  if (context.state === 'suspended') void context.resume()
  return context
}

function syllablesFor(word: string) {
  const letters = word.toLowerCase().replace(/[^a-z']/g, '')
  if (!letters) return []
  const chunks = letters.match(/[^aeiouy]*[aeiouy]+[^aeiouy]*/g) ?? [letters]
  return chunks.filter(Boolean).slice(0, 7)
}

function speakSyllable(ctx: AudioContext, syllable: string, start: number, style: VoiceStyle, index: number, token: number, speedMultiplier = 1) {
  if (token !== playbackToken) return
  const vowel = (syllable.match(/[aeiouy]/)?.[0] ?? 'a')
  const vowelOffsets: Record<string, number> = { a: 0, e: 4, i: 7, o: -3, u: -6, y: 5 }
  const base = 255 * style.pitch * Math.pow(2, ((vowelOffsets[vowel] + ((index % 3) - 1) * 1.7) / 12))
  const duration = Math.min(0.105, (0.052 + syllable.length * 0.009) / speedMultiplier)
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
  gain.gain.linearRampToValueAtTime((0.012 + style.color * 0.008) * masterVolume, start + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, end)
  osc.connect(filter)
  overtone.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start); overtone.start(start)
  osc.stop(end + 0.01); overtone.stop(end + 0.01)
  activeNodes.push(osc, overtone, filter, gain)
}

export function playVoice(text: string, scene = 'field', combat = false, speedMultiplier = 1, startFraction = 0) {
  if (!enabled || !text.trim() || typeof window === 'undefined') return
  const ctx = audioContext()
  if (!ctx) return
  stopVoice()
  const token = playbackToken
  const namedSpeaker = /old bramble|the bush's branches|the bush rustles|the bush watches/i.test(text) || /^oh, good\./i.test(text) ? 'bush' : /mara venn|\bmara\b/i.test(text) ? 'mara' : /derren holt|\bderren\b/i.test(text) ? 'derren' : null
  const sceneStyle = scene === 'lower-passage' || scene === 'deep-chamber' ? 'dungeon' : scene === 'clearing' || scene === 'road' ? 'field' : scene
  const styleKey = combat ? 'combat' : namedSpeaker ?? sceneStyle
  const style = STYLES[styleKey] ?? STYLES.field
  const words = [...text.matchAll(/\\S+/g)]
  const speed = Math.max(1, Math.min(4, speedMultiplier))
  const startAt = Math.max(0, Math.min(1, startFraction)) * text.length
  let cursor = ctx.currentTime + 0.045
  let syllableIndex = 0
  words.forEach((match, wordIndex) => {
    const originalWord = match[0]
    const wordStart = match.index ?? 0
    const wordEnd = wordStart + originalWord.length
    if (wordEnd <= startAt) return
    // If the player speeds up mid-word, voice only the unrevealed
    // remainder instead of dropping that whole word.
    const word = wordStart < startAt
      ? originalWord.slice(Math.max(0, Math.floor(startAt - wordStart)))
      : originalWord
    const parts = syllablesFor(word)
    if (!parts.length) {
      cursor += (/[.!?]/.test(word) ? 0.22 : 0.08) / speed
      return
    }
    parts.forEach(part => {
      speakSyllable(ctx, part, cursor, style, syllableIndex++, token, speed)
      cursor += (0.065 + Math.min(0.035, part.length * 0.006)) / (style.speed * speed)
    })
    if (/[.!?]$/.test(originalWord)) cursor += 0.18 / speed
    else if (/[,;:]$/.test(originalWord)) cursor += 0.1 / speed
    else if (wordIndex < words.length - 1) cursor += 0.025 / speed
  })
  // Keep the synth from retaining old nodes indefinitely after a long line.
  const cleanup = window.setTimeout(() => {
    if (token === playbackToken) activeNodes = []
  }, Math.max(250, (cursor - ctx.currentTime) * 1000 + 250))
  timers.push(cleanup)
}
