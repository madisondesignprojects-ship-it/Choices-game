import { describe, expect, it } from 'vitest'
import { interpretPlayerIntent, type IntentEntity } from './intent'

const registry: IntentEntity[] = [
  { id: 'mara-venn', name: 'Mara Venn', aliases: ['Mara', 'traveler'] },
  { id: 'derren-holt', name: 'Derren Holt', aliases: ['Derren', 'quarry keeper'] },
  { id: 'old-bramble', name: 'Old Bramble', aliases: ['sentient shrub', 'bush'] },
  { id: 'quarry', name: 'the old quarry', aliases: ['quarry', 'stone pit'] },
  { id: 'winch', name: 'the winch', aliases: ['winch', 'gear', 'mechanism'] },
]

describe('player intent interpreter', () => {
  it('extracts action, target, and manner from free-form language', () => {
    const intent = interpretPlayerIntent('I carefully sneak toward Mara without being seen', registry)
    expect(intent.action).toBe('move')
    expect(intent.target).toBe('mara')
    expect(intent.manner).toContain('carefully')
    expect(intent.constraints).toContain('avoid-detection-or-harm')
    expect(intent.needsClarification).toBe(false)
  })

  it('extracts an explicit method without deciding whether it is possible', () => {
    const intent = interpretPlayerIntent('I open the winch using my hunting knife', registry)
    expect(intent.action).toBe('use')
    expect(intent.target).toBe('winch')
    expect(intent.method).toBe('my hunting knife')
  })

  it('recognizes social actions and named characters', () => {
    expect(interpretPlayerIntent('I apologize to Derren', registry).action).toBe('interact')
    expect(interpretPlayerIntent('I apologize to Derren', registry).target).toBe('derren')
  })

  it('asks for clarification when a consequential action has no target', () => {
    const intent = interpretPlayerIntent('I inspect')
    expect(intent.action).toBe('inspect')
    expect(intent.needsClarification).toBe(true)
  })

  it('does not invent an action from unrelated prose', () => {
    const intent = interpretPlayerIntent('The rain falls over the quiet road')
    expect(intent.action).toBe('unknown')
    expect(intent.confidence).toBe(0.15)
  })

  it('resolves names and aliases from a live entity registry', () => {
    const intent = interpretPlayerIntent('I cautiously approach the sentient shrub', [
      { id: 'old-bramble', name: 'Old Bramble', aliases: ['sentient shrub'] },
    ])
    expect(intent.action).toBe('move')
    expect(intent.entityId).toBe('old-bramble')
    expect(intent.target).toBe('bramble')
    expect(intent.needsClarification).toBe(false)
  })

  it('records non-harm constraints separately from the action', () => {
    const intent = interpretPlayerIntent('I approach the quarry, not to hurt anyone', registry)
    expect(intent.action).toBe('move')
    expect(intent.target).toBe('quarry')
    expect(intent.constraints).toContain('avoid-harm')
  })

  it('recognizes greetings and questions as interaction', () => {
    const greet = interpretPlayerIntent('I greet the bush politely and ask who it is', registry)
    expect(greet.action).toBe('interact')
    expect(greet.target).toBe('bramble')
    expect(greet.manner).toContain('politely')
    expect(interpretPlayerIntent('I question the bush', registry).action).toBe('interact')
    expect(interpretPlayerIntent('I question the bush', registry).target).toBe('bramble')
  })

  it('recognizes investigate and stay quiet phrasing the game itself uses', () => {
    expect(interpretPlayerIntent('I investigate the twig snap').action).toBe('inspect')
    expect(interpretPlayerIntent('I stay quiet').action).toBe('rest')
  })

  it('resolves a brand-new registry entity without any parser change', () => {
    const intent = interpretPlayerIntent('I talk to the innkeeper', [
      { id: 'bess-innkeeper', name: 'Bess', aliases: ['innkeeper'] },
    ])
    expect(intent.action).toBe('interact')
    expect(intent.entityId).toBe('bess-innkeeper')
    expect(intent.needsClarification).toBe(false)
  })

  it('keeps universal targets working with no registry at all', () => {
    const intent = interpretPlayerIntent('I check my gear')
    expect(intent.action).toBe('inspect')
    expect(intent.target).toBe('inventory')
  })

  it('keeps the second action of a compound move-and-ask sentence', () => {
    const intent = interpretPlayerIntent('I walk over to Mara and ask about her brother', registry)
    expect(intent.action).toBe('move')
    expect(intent.target).toBe('mara')
    expect(intent.secondaryAction).toBe('interact')
    expect(intent.secondaryTarget).toBe('mara')
    expect(intent.secondaryEntityId).toBe('mara-venn')
  })

  it('does not invent a secondary action when there is no conjunction', () => {
    const intent = interpretPlayerIntent('I walk toward Mara', registry)
    expect(intent.secondaryAction).toBeNull()
  })
})

describe('typo tolerance', () => {
  it('resolves a misspelled approach verb', () => {
    const intent = interpretPlayerIntent('I approch Old Bramble', registry)
    expect(intent.action).toBe('move')
    expect(intent.entityId).toBe('old-bramble')
    expect(intent.target).toBe('bramble')
  })

  it('resolves a transposed NPC name', () => {
    const intent = interpretPlayerIntent('I ask Derern about the road', registry)
    expect(intent.action).toBe('interact')
    expect(intent.entityId).toBe('derren-holt')
    expect(intent.target).toBe('derren')
  })

  it('resolves a misspelled investigate verb', () => {
    expect(interpretPlayerIntent('I invstigate the drag marks', registry).action).toBe('inspect')
  })

  it('resolves a transposed search verb and its target', () => {
    const intent = interpretPlayerIntent('I serach the shack', [
      { id: 'shack', name: 'the shack', aliases: ['shack'] },
    ])
    expect(intent.action).toBe('inspect')
    expect(intent.entityId).toBe('shack')
  })

  it('resolves a transposed entity name', () => {
    const intent = interpretPlayerIntent('I talk to Brambel', registry)
    expect(intent.action).toBe('interact')
    expect(intent.entityId).toBe('old-bramble')
  })

  it('does not resolve a gibberish verb', () => {
    const intent = interpretPlayerIntent('I xyzzy the bush', registry)
    expect(intent.action).toBe('unknown')
    expect(intent.confidence).toBe(0.15)
  })

  it('does not mistake the word marks for Mara', () => {
    const intent = interpretPlayerIntent('I examine the drag marks', registry)
    expect(intent.action).toBe('inspect')
    expect(intent.entityId).toBeNull()
  })

  it('understands ordinary conversational movement phrasing', () => {
    expect(interpretPlayerIntent('I want to get closer to Mara', registry).action).toBe('move')
    expect(interpretPlayerIntent('I walk up to the bush', registry).target).toBe('bramble')
    expect(interpretPlayerIntent('I make my way over to Derren', registry).target).toBe('derren')
  })

  it('understands conversational inspection and rest phrasing', () => {
    expect(interpretPlayerIntent('I take a closer look at the quarry', registry).action).toBe('inspect')
    expect(interpretPlayerIntent('I check out the winch', registry).target).toBe('winch')
    expect(interpretPlayerIntent('I need to catch my breath').action).toBe('rest')
    expect(interpretPlayerIntent('I take a break').action).toBe('rest')
  })

  it('recognizes common inflected verb forms', () => {
    expect(interpretPlayerIntent('I am walking toward Mara', registry).action).toBe('move')
    expect(interpretPlayerIntent('I am running toward the quarry', registry).action).toBe('move')
    expect(interpretPlayerIntent('I am talking to Derren', registry).action).toBe('interact')
    expect(interpretPlayerIntent('I am taking the blue scarf', registry).action).toBe('take')
  })
})
