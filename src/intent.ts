export type IntentAction =
  | 'move' | 'interact' | 'inspect' | 'take' | 'give' | 'use'
  | 'attack' | 'defend' | 'cast' | 'rest' | 'travel' | 'unknown'

export type IntentTarget =
  | 'mara' | 'derren' | 'bramble' | 'quarry' | 'winch'
  | 'blue-scarf' | 'strange-light' | 'lower-passage' | 'rune-door'
  | 'altar' | 'inventory' | 'self' | 'unknown'

export type IntentEntity = { id: string; name: string; aliases?: string[] }

export type PlayerIntent = {
  raw: string
  entityId: string | null
  action: IntentAction
  target: IntentTarget
  method: string | null
  manner: string[]
  constraints: string[]
  confidence: number
  needsClarification: boolean
  secondaryAction: IntentAction | null
  secondaryTarget: IntentTarget
  secondaryEntityId: string | null
}

const patterns: Array<[IntentAction, RegExp]> = [
  ['move', /\b(walk|move|run|sneak|creep|approach|step|head|go|come|visit|follow|get closer|get me closer|get near|walk up|go over|head over|come over|make my way|move toward|flee|escape|retreat|withdraw|back away)\b/i],
  ['interact', /\b(talk|speak|ask|tell|greet|hello|hail|question|interrogate|chat|converse|address|inquire|threaten|apologize|offer|help|persuade|convince|say hello|introduce myself|start a conversation|have a conversation|speak with|chat with)\b/i],
  ['inspect', /\b(inspect|examine|investigate|study|look at|look|observe|search|read|check|listen|peer|scan|take a look|have a look|take a closer look|check out|find out|learn about)\b/i],
  ['rest', /\b(rest|sleep|wait|camp|stay quiet|keep quiet|remain silent|stay silent|hold still|catch my breath|take a break|do nothing)\b/i],
  ['take', /\b(take|pick up|collect|grab|retrieve|loot)\b/i],
  ['give', /\b(give|hand|return|offer)\b/i],
  ['use', /\b(use|operate|activate|repair|fix|turn|pull|push|open|unlock|insert)\b/i],
  ['attack', /\b(attack|stab|slash|strike|fight|swing)\b/i],
  ['defend', /\b(defend|block|shield|parry|dodge|evade|hide)\b/i],
  ['cast', /\b(cast|enchant|heal|mend|summon)\b/i],
  ['travel', /\b(travel|journey|depart|leave|venture|set off|head out)\b/i],
]

/**
 * Universal targets that exist in every situation. Everything else —
 * people, places, and objects — comes from the live world/entity registry
 * passed to interpretPlayerIntent, so adding a new NPC or place to the
 * world never requires editing this parser.
 */
const universalTargets: Array<[IntentTarget, RegExp]> = [
  ['inventory', /\b(inventory|pack|belongings|gear)\b/i],
  ['self', /\b(myself|my own|self)\b/i],
]

/** Maps a registry entity id onto the intent target vocabulary. */
const entityTargetById: Record<string, IntentTarget> = {
  'mara-venn': 'mara',
  'derren-holt': 'derren',
  'old-bramble': 'bramble',
  'quarry': 'quarry',
  'winch': 'winch',
  'blue-scarf': 'blue-scarf',
  'strange-light': 'strange-light',
  'lower-passage': 'lower-passage',
  'rune-door': 'rune-door',
  'altar': 'altar',
}

const manners = [
  'carefully', 'quietly', 'slowly', 'quickly', 'gently', 'forcefully',
  'cautiously', 'secretly', 'silently', 'angrily', 'politely', 'patiently',
]

const normalizeWords = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')

/** Damerau-Levenshtein distance (optimal string alignment): insertions,
 * deletions, substitutions, and one adjacent-letter transposition each
 * cost 1, so "derern" is distance 1 from "derren". */
export const editDistance = (a: string, b: string): number => {
  const rows = a.length + 1, cols = b.length + 1
  const d: number[][] = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)])
  for (let j = 0; j < cols; j++) d[0][j] = j
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[a.length][b.length]
}

/** How far a misspelled token may stray: distance 1 for tokens of
 * length 4-6, distance 2 for length 7+. Shorter tokens never fuzz. */
const fuzzyThreshold = (tokenLength: number): number => (tokenLength >= 7 ? 2 : 1)

/** Single-word verb vocabulary per action, in the same order as the
 * exact patterns above. Multiword phrases ("pick up", "stay quiet")
 * stay exact-only; fuzzy matching works one token at a time. */
const actionVerbs: Array<[IntentAction, string[]]> = [
  ['move', ['walk', 'move', 'run', 'sneak', 'creep', 'approach', 'step', 'head', 'go', 'come', 'visit', 'follow', 'flee', 'escape', 'retreat', 'withdraw']],
  ['interact', ['talk', 'speak', 'ask', 'tell', 'greet', 'hello', 'hail', 'question', 'interrogate', 'chat', 'converse', 'address', 'inquire', 'threaten', 'apologize', 'offer', 'help', 'persuade', 'convince']],
  ['inspect', ['inspect', 'examine', 'investigate', 'study', 'look', 'observe', 'search', 'read', 'check', 'listen', 'peer', 'scan']],
  ['take', ['take', 'collect', 'grab', 'retrieve', 'loot']],
  ['give', ['give', 'hand', 'return', 'offer']],
  ['use', ['use', 'operate', 'activate', 'repair', 'fix', 'turn', 'pull', 'push', 'open', 'unlock', 'insert']],
  ['attack', ['attack', 'stab', 'slash', 'strike', 'fight', 'swing']],
  ['defend', ['defend', 'block', 'shield', 'parry', 'dodge', 'evade', 'hide']],
  ['cast', ['cast', 'enchant', 'heal', 'mend', 'summon']],
  ['rest', ['rest', 'sleep', 'wait', 'camp']],
  ['travel', ['travel', 'journey', 'depart', 'leave', 'venture']],
]
const verbAction = new Map<string, { action: IntentAction; order: number }>()
actionVerbs.forEach(([action, verbs], order) => verbs.forEach(verb => {
  if (!verbAction.has(verb)) verbAction.set(verb, { action, order })
}))

/** Ordinary words that must never be "corrected" into a verb: function
 * words, scenery nouns, and words that sit one edit away from a verb
 * but mean something else ("stay" is one edit from "stab"; "what" is
 * one edit from "wait"). */
const contentWords = new Set([
  'stay', 'keep', 'remain', 'hold', 'pick', 'what', 'when', 'where', 'were', 'will', 'would', 'could', 'should',
  'have', 'has', 'had', 'been', 'being', 'are', 'was', 'you', 'your', 'yours', 'they', 'their', 'there', 'here',
  'then', 'than', 'that', 'this', 'with', 'into', 'onto', 'upon', 'about', 'above', 'below', 'under', 'over',
  'again', 'still', 'just', 'very', 'much', 'many', 'more', 'most', 'some', 'other', 'another', 'thing', 'things',
  'way', 'ways', 'want', 'wants', 'wanted', 'wanna', 'gonna', 'get', 'got', 'make', 'made', 'see', 'saw', 'one', 'two', 'all', 'any', 'not', 'but', 'and',
  'for', 'from', 'who', 'why', 'how', 'can', 'may', 'might', 'must', 'without', 'within', 'behind', 'toward',
  'towards', 'before', 'after', 'while', 'around', 'bush', 'shrub', 'road', 'track', 'mark', 'marks', 'drag',
  'door', 'light', 'glow', 'stone', 'rock', 'tree', 'trees', 'pine', 'pines', 'grass', 'lantern', 'shack',
  'house', 'water', 'food', 'night', 'quiet', 'rain', 'sky', 'ground', 'wall', 'walls', 'pit', 'pillar',
  'pillars', 'scarf', 'cloth', 'knife', 'dagger', 'sword', 'shield', 'spell', 'book', 'pack', 'gear', 'hand',
  'hands', 'eyes', 'arm', 'arms', 'keeper', 'guard', 'woman', 'person', 'brother', 'sister', 'stranger',
  'traveler', 'forest', 'river', 'morning', 'evening', 'village', 'town', 'path', 'trail', 'hill', 'hills',
  'mountain', 'valley', 'bridge', 'fire', 'wind', 'snow', 'moon', 'star', 'stars', 'cloud', 'clouds',
])

/** Fuzzy entity resolution, used only when no exact name or alias
 * matched: a token of length 5+ within threshold distance of exactly
 * one entity's name/alias word resolves to that entity. The length
 * floor keeps short words like "mark" from ever becoming "Mara", and
 * a tie between two entities resolves to nothing — never a guess. */
const fuzzyEntityIn = (text: string, entities: IntentEntity[]): IntentEntity | null => {
  const tokens = [...text.toLowerCase().matchAll(/[a-z]+/g)].map(match => match[0]).filter(token => token.length >= 5)
  if (!tokens.length) return null
  let best: { entity: IntentEntity; dist: number; tokenLength: number } | null = null
  let secondDist = Infinity
  for (const entity of entities) {
    const words = [entity.name, ...(entity.aliases ?? [])].flatMap(word => normalizeWords(word).split(' ')).filter(word => word.length >= 4)
    let entityBest = Infinity, entityTokenLength = 0
    for (const token of tokens) {
      for (const word of words) {
        const dist = editDistance(token, word)
        if (dist < entityBest) { entityBest = dist; entityTokenLength = token.length }
      }
    }
    if (entityBest === Infinity) continue
    if (!best || entityBest < best.dist) { secondDist = best?.dist ?? Infinity; best = { entity, dist: entityBest, tokenLength: entityTokenLength } }
    else if (entityBest < secondDist) { secondDist = entityBest }
  }
  if (best && best.dist <= fuzzyThreshold(best.tokenLength) && best.dist < secondDist) return best.entity
  return null
}

type ActionMatch = { action: IntentAction; index: number; order: number }

/** A nearby negation cancels an action candidate instead of turning it into an instruction. */
const isNegatedAction = (text: string, index: number): boolean => {
  const prefix = text.slice(Math.max(0, index - 48), index)
  return /\b(?:don't|dont|do not|doesn't|does not|didn't|did not|can't|cannot|won't|will not|wouldn't|would not|never|rather not|prefer not to|not to)\b(?:\s+\w+){0,3}\s+$/i.test(prefix)
}

const findActionMatches = (text: string, entities: IntentEntity[] = []): ActionMatch[] => {
  const matches: ActionMatch[] = []
  patterns.forEach(([action, pattern], order) => {
    const match = pattern.exec(text)
    if (match) matches.push({ action, index: match.index, order })
  })
  // Typo tolerance: a token with no exact match may still be one verb,
  // if it is close to exactly one verb in the vocabulary and that
  // action was not already matched exactly. Ambiguous tokens (equally
  // close to two verbs) and known non-verb words are left unmatched.
  const matchedActions = new Set(matches.map(match => match.action))
  const entityWords = new Set(entities.flatMap(entity => [entity.name, ...(entity.aliases ?? [])].flatMap(word => normalizeWords(word).split(' '))))
  for (const tokenMatch of text.toLowerCase().matchAll(/[a-z]+/g)) {
    const token = tokenMatch[0]
    if (token.length < 4 || verbAction.has(token) || entityWords.has(token) || contentWords.has(token)) continue
    let best: { action: IntentAction; order: number } | null = null
    let bestDist = Infinity, secondDist = Infinity
    for (const [verb, info] of verbAction) {
      const dist = editDistance(token, verb)
      if (dist < bestDist) { secondDist = bestDist; bestDist = dist; best = info }
      else if (dist < secondDist) { secondDist = dist }
    }
    const inflected = inflectedVerb(token)
    const chosen = inflected ?? best
    if (chosen && (inflected || (bestDist <= fuzzyThreshold(token.length) && bestDist < secondDist)) && !matchedActions.has(chosen.action)) {
      matches.push({ action: chosen.action, index: tokenMatch.index, order: chosen.order })
      matchedActions.add(chosen.action)
    }
  }
  return matches.filter(match => !isNegatedAction(text, match.index)).sort((a, b) => a.index - b.index || a.order - b.order)
}

/** Resolve common inflected verb forms locally before typo matching.
 * This catches speech-to-text and keyboard variants such as "walking",
 * "running", "talked", and "taking" without making every word fuzzy. */
const inflectedVerb = (token: string): { action: IntentAction; order: number } | null => {
  const direct = verbAction.get(token)
  if (direct) return direct
  const stems = new Set<string>()
  if (token.endsWith('ing') && token.length > 5) {
    const stem = token.slice(0, -3)
    stems.add(stem)
    stems.add(stem + 'e')
    if (stem.length > 1 && stem.charAt(stem.length - 1) === stem.charAt(stem.length - 2)) stems.add(stem.slice(0, -1))
  }
  if (token.endsWith('ed') && token.length > 4) {
    const stem = token.slice(0, -2)
    stems.add(stem)
    stems.add(stem + 'e')
    if (stem.length > 1 && stem.charAt(stem.length - 1) === stem.charAt(stem.length - 2)) stems.add(stem.slice(0, -1))
  }
  if (token.endsWith('es') && token.length > 4) stems.add(token.slice(0, -2))
  if (token.endsWith('s') && token.length > 3) stems.add(token.slice(0, -1))
  for (const stem of stems) {
    const match = verbAction.get(stem)
    if (match) return match
  }
  return null
}

const findEntityIn = (text: string, entities: IntentEntity[]): IntentEntity | null => {
  const normalizedText = ' ' + normalizeWords(text) + ' '
  const exactMatches = entities.flatMap(entity =>
    [entity.name, ...(entity.aliases ?? [])]
      .map(alias => normalizeWords(alias))
      .filter(alias => alias.length > 0)
      .map(alias => ({ entity, alias, index: normalizedText.indexOf(' ' + alias + ' ') }))
      .filter(match => match.index >= 0)
  ).sort((a, b) => a.index - b.index || b.alias.length - a.alias.length)
  return exactMatches[0]?.entity ?? fuzzyEntityIn(text, entities)
}

const targetFor = (entity: IntentEntity | null, text: string): IntentTarget => {
  if (entity) return entityTargetById[entity.id] ?? 'unknown'
  return universalTargets.find(([, pattern]) => pattern.test(text))?.[0] ?? 'unknown'
}

/**
 * Converts free-form player language into a constrained intent description.
 * Entity references come from the live world registry. This function
 * never changes world state or decides whether an action succeeds.
 *
 * Compound sentences joined by "and" keep two actions: the primary action
 * (the first one mentioned) and a secondary action, so "greet the bush and
 * ask where the road leads" records both the greeting and the question.
 */
export function interpretPlayerIntent(raw: string, entities: IntentEntity[] = []): PlayerIntent {
  const text = raw.trim()
  const normalizedText = ' ' + normalizeWords(text) + ' '
  const actionMatches = findActionMatches(text, entities)
  const action = actionMatches[0]?.action ?? 'unknown'
  // A secondary action only counts when it appears after an "and" that
  // follows the primary action, which is how players chain two attempts.
  const secondaryMatch = actionMatches.find(match =>
    match.action !== action && match.index > (actionMatches[0]?.index ?? -1) &&
    /\band\b/i.test(text.slice(actionMatches[0] ? actionMatches[0].index : 0, match.index))
  )
  const secondaryAction = secondaryMatch?.action ?? null
  const entity = findEntityIn(text, entities)
  const target = targetFor(entity, text)
  const secondaryText = secondaryMatch ? text.slice(secondaryMatch.index) : ''
  const secondaryEntity = secondaryMatch ? findEntityIn(secondaryText, entities) ?? entity : null
  const secondaryTarget: IntentTarget = secondaryMatch ? targetFor(secondaryEntity, secondaryText) : 'unknown'
  const entityId = entity?.id ?? null
  const manner = manners.filter(word => normalizedText.includes(' ' + word + ' '))
  const methodMatch = text.match(/\b(?:with|using|by)\s+([^,.!?]{2,48})/i)
  const constraints: string[] = []
  if (/\bwithout\s+(?:being seen|making noise|hurting)/i.test(text)) constraints.push('avoid-detection-or-harm')
  if (/\bif possible|if I can|if it is safe/i.test(text)) constraints.push('conditional')
  if (/\bnot\s+to\s+(?:hurt|harm|kill)/i.test(text)) constraints.push('avoid-harm')
  if (/\b(?:don't|dont|do not|doesn't|does not|didn't|did not|can't|cannot|won't|will not|wouldn't|would not|never|rather not|prefer not to|not to)\b.{0,48}\b(?:attack|fight|stab|slash|strike|swing)\b/i.test(text)) constraints.push('avoid-combat')
  const confidence = action === 'unknown' ? 0.15
    : target === 'unknown' && !entityId ? 0.58
    : 0.9
  return {
    raw: text,
    entityId,
    action,
    target,
    method: methodMatch?.[1]?.trim() ?? null,
    manner,
    constraints,
    confidence,
    needsClarification: action === 'unknown' || (!entityId && target === 'unknown' && ['move', 'inspect', 'take', 'give', 'use', 'attack'].includes(action)),
    secondaryAction,
    secondaryTarget,
    secondaryEntityId: secondaryEntity?.id ?? null,
  }
}
