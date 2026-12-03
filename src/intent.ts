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
  ['move', /\b(walk|move|run|sneak|creep|approach|step|head|go|come|visit|follow)\b/i],
  ['interact', /\b(talk|speak|ask|tell|greet|hello|hail|question|interrogate|chat|converse|address|inquire|threaten|apologize|offer|help|persuade|convince)\b/i],
  ['inspect', /\b(inspect|examine|investigate|study|look at|look|observe|search|read|check|listen|peer|scan)\b/i],
  ['take', /\b(take|pick up|collect|grab|retrieve|loot)\b/i],
  ['give', /\b(give|hand|return|offer)\b/i],
  ['use', /\b(use|operate|activate|repair|fix|turn|pull|push|open|unlock|insert)\b/i],
  ['attack', /\b(attack|stab|slash|strike|fight|swing)\b/i],
  ['defend', /\b(defend|block|shield|parry|dodge|evade|hide)\b/i],
  ['cast', /\b(cast|enchant|heal|mend|summon)\b/i],
  ['rest', /\b(rest|sleep|wait|camp|stay quiet|keep quiet|remain silent|stay silent|hold still)\b/i],
  ['travel', /\b(travel|journey|depart|leave|venture)\b/i],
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

type ActionMatch = { action: IntentAction; index: number; order: number }

const findActionMatches = (text: string): ActionMatch[] => {
  const matches: ActionMatch[] = []
  patterns.forEach(([action, pattern], order) => {
    const match = pattern.exec(text)
    if (match) matches.push({ action, index: match.index, order })
  })
  return matches.sort((a, b) => a.index - b.index || a.order - b.order)
}

const findEntityIn = (text: string, entities: IntentEntity[]): IntentEntity | null => {
  const normalizedText = ' ' + normalizeWords(text) + ' '
  return [...entities]
    .sort((a, b) => Math.max(b.name.length, ...(b.aliases ?? []).map(alias => alias.length)) - Math.max(a.name.length, ...(a.aliases ?? []).map(alias => alias.length)))
    .find(entity => [entity.name, ...(entity.aliases ?? [])].some(alias =>
      normalizedText.includes(' ' + normalizeWords(alias) + ' ')
    )) ?? null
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
  const actionMatches = findActionMatches(text)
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
