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
}

const patterns: Array<[IntentAction, RegExp]> = [
  ['move', /\b(walk|move|run|sneak|creep|approach|step|head|go|follow)\b/i],
  ['interact', /\b(talk|speak|ask|tell|threaten|apologize|offer|help|persuade|convince)\b/i],
  ['inspect', /\b(inspect|examine|study|look at|observe|search|read)\b/i],
  ['take', /\b(take|pick up|collect|grab|retrieve|loot)\b/i],
  ['give', /\b(give|hand|return|offer)\b/i],
  ['use', /\b(use|operate|activate|repair|fix|turn|pull|push|open|unlock|insert)\b/i],
  ['attack', /\b(attack|stab|slash|strike|fight|swing)\b/i],
  ['defend', /\b(defend|block|shield|parry|dodge|evade)\b/i],
  ['cast', /\b(cast|enchant|heal|mend|summon)\b/i],
  ['rest', /\b(rest|sleep|wait|camp)\b/i],
  ['travel', /\b(travel|journey|depart|leave|venture)\b/i],
]

const targets: Array<[IntentTarget, RegExp]> = [
  ['mara', /\b(mara|traveler|traveller)\b/i],
  ['derren', /\b(derren|quarry keeper|keeper|guard)\b/i],
  ['bramble', /\b(bramble|bush|shrub)\b/i],
  ['quarry', /\b(quarry|stone pit)\b/i],
  ['winch', /\b(winch|gear|mechanism)\b/i],
  ['blue-scarf', /\b(scarf|blue cloth)\b/i],
  ['strange-light', /\b(light|glow|glimmer|orb|pillar)\b/i],
  ['lower-passage', /\b(lower passage|passage below|underground passage)\b/i],
  ['rune-door', /\b(rune door|stone door|sealed door|stone gate)\b/i],
  ['altar', /\b(altar|tablet|inscription)\b/i],
  ['inventory', /\b(inventory|pack|belongings)\b/i],
  ['self', /\b(myself|me|my own|self)\b/i],
]

const manners = [
  'carefully', 'quietly', 'slowly', 'quickly', 'gently', 'forcefully',
  'cautiously', 'secretly', 'silently', 'angrily', 'politely', 'patiently',
]

/**
 * Converts free-form player language into a constrained intent description.
 * This function never changes world state or decides whether an action succeeds.
 */
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\export function interpretPlayerIntent(raw: string): PlayerIntent {
  const text = raw.trim()
  const actionMatch = patterns.find(([, pattern]) => pattern.test(text))
  const targetMatches = targets.filter(([, pattern]) => pattern.test(text))
  const action = actionMatch?.[0] ?? 'unknown'
  const target = targetMatches[0]?.[0] ?? 'unknown'')

export function interpretPlayerIntent(raw: string, entities: IntentEntity[] = []): PlayerIntent {
  const text = raw.trim()
  const actionMatch = patterns.find(([, pattern]) => pattern.test(text))
  const dynamicEntity = [...entities]
    .sort((a, b) => Math.max(b.name.length, ...(b.aliases ?? []).map(alias => alias.length)) - Math.max(a.name.length, ...(a.aliases ?? []).map(alias => alias.length)))
    .find(entity => [entity.name, ...(entity.aliases ?? [])].some(alias =>
      new RegExp('\\\\b' + escapeRegExp(alias) + '\\\\b', 'i').test(text)
    ))
  const targetMatches = targets.filter(([, pattern]) => pattern.test(text))
  const action = actionMatch?.[0] ?? 'unknown'
  const target = targetMatches[0]?.[0] ?? 'unknown'
  const entityId = dynamicEntity?.id ?? null
  const manner = manners.filter(word => new RegExp(`\\b${word}\\b`, 'i').test(text))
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
  }
}
