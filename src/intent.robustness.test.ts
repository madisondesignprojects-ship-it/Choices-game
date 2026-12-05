import { describe, expect, it } from 'vitest'
import { interpretPlayerIntent, type IntentEntity } from './intent'
import { createWorld, resolveScenario } from './engine'

const entities: IntentEntity[] = [
  { id: 'mara-venn', name: 'Mara Venn', aliases: ['Mara', 'traveler'] },
  { id: 'derren-holt', name: 'Derren Holt', aliases: ['Derren', 'quarry keeper'] },
  { id: 'old-bramble', name: 'Old Bramble', aliases: ['bush', 'sentient shrub'] },
  { id: 'quarry', name: 'the old quarry', aliases: ['quarry'] },
]

describe('robust natural-language command handling', () => {
  it.each([
    "I'd rather not fight the dog",
    "I don't want to attack the dog",
    'Do not strike the dog',
    'I would prefer not to stab the dog',
  ])('does not turn a negated combat intention into an attack: %s', (command) => {
    const intent = interpretPlayerIntent(command, entities)
    expect(intent.action).toBe('unknown')
    expect(intent.constraints).toContain('avoid-combat')
    expect(intent.secondaryAction).toBeNull()
  })

  it('keeps a positive alternative after a negated action', () => {
    const intent = interpretPlayerIntent("I don't want to fight, so I'll retreat", entities)
    expect(intent.action).toBe('move')
    expect(intent.constraints).toContain('avoid-combat')
  })

  it('understands speech-to-text filler and indirect movement requests', () => {
    const intent = interpretPlayerIntent('Uh, could you maybe get me closer to Mara?', entities)
    expect(intent.action).toBe('move')
    expect(intent.entityId).toBe('mara-venn')
    expect(intent.needsClarification).toBe(false)
  })

  it('recovers a transposed typo in an action verb and a misspelled name', () => {
    const intent = interpretPlayerIntent('I aproach Marra', entities)
    expect(intent.action).toBe('move')
    expect(intent.entityId).toBe('mara-venn')
  })

  it('keeps two actions and resolves the second target independently', () => {
    const intent = interpretPlayerIntent('I walk to Mara and ask Derren about the quarry', entities)
    expect(intent.action).toBe('move')
    expect(intent.entityId).toBe('mara-venn')
    expect(intent.secondaryAction).toBe('interact')
    expect(intent.secondaryEntityId).toBe('derren-holt')
    expect(intent.secondaryTarget).toBe('derren')
  })

  it('does not start combat when the player explicitly says they do not want to fight', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario("I don't want to fight", world)
    expect(result.accepted).toBe(false)
    expect(result.state.combat).toBeNull()
    expect(result.state.player.health).toBe(world.player.health)
  })
})
