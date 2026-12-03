import { describe, expect, it } from 'vitest'
import { interpretPlayerIntent } from './intent'

describe('player intent interpreter', () => {
  it('extracts action, target, and manner from free-form language', () => {
    const intent = interpretPlayerIntent('I carefully sneak toward Mara without being seen')
    expect(intent.action).toBe('move')
    expect(intent.target).toBe('mara')
    expect(intent.manner).toContain('carefully')
    expect(intent.constraints).toContain('avoid-detection-or-harm')
    expect(intent.needsClarification).toBe(false)
  })

  it('extracts an explicit method without deciding whether it is possible', () => {
    const intent = interpretPlayerIntent('I open the winch using my hunting knife')
    expect(intent.action).toBe('use')
    expect(intent.target).toBe('winch')
    expect(intent.method).toBe('my hunting knife')
  })

  it('recognizes social actions and named characters', () => {
    expect(interpretPlayerIntent('I apologize to Derren').action).toBe('interact')
    expect(interpretPlayerIntent('I apologize to Derren').target).toBe('derren')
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
    const intent = interpretPlayerIntent('I approach the quarry, not to hurt anyone')
    expect(intent.action).toBe('move')
    expect(intent.target).toBe('quarry')
    expect(intent.constraints).toContain('avoid-harm')
  })
})
