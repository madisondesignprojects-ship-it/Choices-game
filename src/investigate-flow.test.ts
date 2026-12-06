import { describe, expect, it } from 'vitest'
import { createWorld, migrateWorldState, resolveScenario, type GameState } from './engine'

/** A world standing at the quarry winch, knowing enough to repair it:
 * the fastest route to the game's "Do you descend?" offer. */
const winchWorld = (): GameState => {
  const world = createWorld('Rowan', 'Wanderer')
  world.scene = 'quarry'
  world.player.location = 'The Old Quarry'
  world.player.x = -2.8
  world.player.z = -2.5
  world.flags.push('derren_helped')
  return world
}

const repairWinch = () => resolveScenario('repair the winch', winchWorld())

describe('pending confirmation: the engine answers its own yes/no offers', () => {
  it('stores a pending action when it asks "Do you descend?"', () => {
    const offer = repairWinch()
    expect(offer.accepted).toBe(true)
    expect(offer.prompt).toMatch(/Do you descend/)
    expect(offer.state.pendingAction?.command).toBe('descend')
  })

  it('executes the offered action when the player says yes', () => {
    const offer = repairWinch()
    const yes = resolveScenario('yes', offer.state)
    expect(yes.accepted).toBe(true)
    expect(yes.state.scene).toBe('lower-passage')
    expect(yes.state.flags).toContain('entered_lower_passage')
    expect(yes.state.pendingAction).toBeNull()
  })

  it('accepts other yes-family answers', () => {
    const offer = repairWinch()
    const yes = resolveScenario('sure', offer.state)
    expect(yes.accepted).toBe(true)
    expect(yes.state.scene).toBe('lower-passage')
  })

  it('cancels cleanly on no, and the offer does not linger', () => {
    const offer = repairWinch()
    const no = resolveScenario('no', offer.state)
    expect(no.accepted).toBe(true)
    expect(no.message).toMatch(/decide against descending/i)
    expect(no.state.scene).toBe('quarry')
    expect(no.state.pendingAction).toBeNull()
    const later = resolveScenario('yes', no.state)
    expect(later.state.scene).toBe('quarry')
  })

  it('clears the pending offer when the player does something else instead', () => {
    const offer = repairWinch()
    const other = resolveScenario('look around', offer.state)
    expect(other.accepted).toBe(true)
    expect(other.message).toMatch(/Broken pillars ring/)
    expect(other.state.scene).toBe('quarry')
    expect(other.state.pendingAction).toBeNull()
  })

  it('re-validates the offered action at execution time instead of rubber-stamping it', () => {
    const offer = repairWinch()
    /* The world changes after the offer: the slab is somehow shut again. */
    offer.state.flags = offer.state.flags.filter(flag => flag !== 'winch_repaired')
    const yes = resolveScenario('yes', offer.state)
    expect(yes.state.scene).toBe('quarry')
  })

  it('wires the stone door offer: yes enters the chamber', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.player.location = 'The Lower Passage'
    world.player.x = 0
    world.player.z = -10
    world.flags.push('stone_door_open')
    const offer = resolveScenario('examine the rune door', world)
    expect(offer.accepted).toBe(true)
    expect(offer.prompt).toMatch(/Do you enter the chamber/)
    const yes = resolveScenario('yes', offer.state)
    expect(yes.accepted).toBe(true)
    expect(yes.state.scene).toBe('deep-chamber')
  })

  it('wires the rest offer: yes investigates the sound', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const rested = resolveScenario('rest', world)
    expect(rested.accepted).toBe(true)
    expect(rested.prompt).toMatch(/Do you investigate/)
    expect(rested.state.pendingAction?.command).toBe('investigate the sound')
    const yes = resolveScenario('yes', rested.state)
    expect(yes.accepted).toBe(true)
    expect(yes.message).toMatch(/move toward the sound/)
  })

  it('treats a bare yes with no pending offer as an ordinary (unresolvable) input', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('yes', world)
    expect(result.accepted).toBe(false)
    expect(result.state.scene).toBe('clearing')
  })
})

describe('bare investigate: list, then pick', () => {
  it('lists the scene investigables in the requested format', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const list = resolveScenario('investigate', world)
    expect(list.accepted).toBe(true)
    expect(list.message).toMatch(/^Rowan looks at what there is to investigate\. There's /)
    expect(list.message).toContain('the drag marks')
    expect(list.message).toContain('the lantern glow')
    expect(list.message).toContain('the old road')
    expect(list.message).toContain('the trees')
    expect(list.message).toContain('the grass')
    expect(list.message).toMatch(/the grass, and the shack\. Which one do they pick\?/)
    expect(list.state.pendingInvestigate).toHaveLength(7)
  })

  it('investigates the thing the player names in full', () => {
    const list = resolveScenario('investigate', createWorld('Rowan', 'Wanderer'))
    const picked = resolveScenario('the drag marks', list.state)
    expect(picked.accepted).toBe(true)
    expect(picked.message).toMatch(/parallel grooves/)
    expect(picked.state.investigated).toContain('drag-marks')
    expect(picked.state.pendingInvestigate).toBeNull()
  })

  it('investigates the thing the player names by fragment or keyword', () => {
    const list = resolveScenario('investigate', createWorld('Rowan', 'Wanderer'))
    const picked = resolveScenario('lantern', list.state)
    expect(picked.accepted).toBe(true)
    expect(picked.message).toMatch(/study the lantern glow/)
    expect(picked.state.investigated).toContain('lantern-glow')
    const list2 = resolveScenario('investigate', createWorld('Rowan', 'Wanderer'))
    const byWord = resolveScenario('marks', list2.state)
    expect(byWord.accepted).toBe(true)
    expect(byWord.message).toMatch(/parallel grooves/)
  })

  it('runs a non-matching reply as the command it is, clearing the pick', () => {
    const list = resolveScenario('investigate', createWorld('Rowan', 'Wanderer'))
    const other = resolveScenario('rest', list.state)
    expect(other.accepted).toBe(true)
    expect(other.message).toMatch(/settle against/)
    expect(other.state.pendingInvestigate).toBeNull()
  })

  it('cancels the pick on no', () => {
    const list = resolveScenario('investigate', createWorld('Rowan', 'Wanderer'))
    const no = resolveScenario('no', list.state)
    expect(no.accepted).toBe(true)
    expect(no.message).toMatch(/let your eyes move on/)
    expect(no.state.pendingInvestigate).toBeNull()
  })
})

describe('investigate once', () => {
  it('answers a re-investigation with the already-investigated recall, not the original text', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const first = resolveScenario('examine the drag marks', world)
    expect(first.accepted).toBe(true)
    expect(first.message).toMatch(/You crouch by the drag marks/)
    expect(first.state.investigated).toContain('drag-marks')
    const second = resolveScenario('examine the drag marks', first.state)
    expect(second.accepted).toBe(true)
    expect(second.message).toMatch(/You've already investigated the drag marks\./)
    expect(second.message).not.toMatch(/You crouch by/)
    const third = resolveScenario('investigate the drag marks', first.state)
    expect(third.message).toMatch(/already investigated/)
  })

  it('drops investigated things from the bare list, and says so when none are left', () => {
    let state = createWorld('Rowan', 'Wanderer')
    state.player.x = -4.1
    state.player.z = -1.8
    for (const command of ['examine the drag marks', 'examine the lantern', 'examine the road', 'examine the trees', 'examine the grass', 'search the shack']) {
      const result = resolveScenario(command, state)
      expect(result.accepted).toBe(true)
      state = result.state
    }
    /* the milestone stands east, out of this spot's reach: walk to
     * it (position placement, this suite's style) and examine it too */
    state.player.x = 6.5
    state.player.z = -2
    const milestone = resolveScenario('examine the milestone', state)
    expect(milestone.accepted).toBe(true)
    state = milestone.state
    expect(state.investigated).toHaveLength(7)
    const list = resolveScenario('investigate', state)
    expect(list.accepted).toBe(true)
    expect(list.message).toMatch(/already investigated everything here/)
    expect(list.state.pendingInvestigate ?? null).toBeNull()
  })

  it('does not mark a thing investigated when the attempt is rejected as too far', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    const tooFar = resolveScenario('study the strange light', world)
    expect(tooFar.accepted).toBe(false)
    expect(tooFar.state.investigated ?? []).not.toContain('strange-light')
  })

  it('persists investigated and pending state through save/load migration', () => {
    const first = resolveScenario('examine the drag marks', createWorld('Rowan', 'Wanderer'))
    const saved = JSON.parse(JSON.stringify(first.state)) as GameState
    const loaded = migrateWorldState(saved)
    expect(loaded.investigated).toContain('drag-marks')
    const again = resolveScenario('examine the drag marks', loaded)
    expect(again.message).toMatch(/already investigated/)

    const offer = repairWinch()
    const savedOffer = JSON.parse(JSON.stringify(offer.state)) as GameState
    const loadedOffer = migrateWorldState(savedOffer)
    expect(loadedOffer.pendingAction?.command).toBe('descend')
    const yes = resolveScenario('yes', loadedOffer)
    expect(yes.state.scene).toBe('lower-passage')
  })

  it('derives investigated things from the flags of an older save', () => {
    const old = createWorld('Rowan', 'Wanderer') as unknown as Record<string, unknown>
    delete old.investigated
    delete old.pendingAction
    delete old.pendingInvestigate
    ;(old.flags as string[]).push('studied_quarry_light', 'found_blue_scarf')
    const migrated = migrateWorldState(old as Partial<GameState>)
    expect(migrated.investigated).toContain('strange-light')
    expect(migrated.investigated).toContain('blue-scarf')
    expect(migrateWorldState({}).investigated).toEqual([])
  })
})

describe('pending state never leaks into combat', () => {
  it('a normal command clears the offer, combat starts, and yes is not a confirmation mid-fight', () => {
    const offer = repairWinch()
    offer.state.player.x = 3.4
    offer.state.player.z = -1.0
    const entry = resolveScenario('attack the dog', offer.state)
    expect(entry.state.combat).not.toBeNull()
    expect(entry.state.pendingAction).toBeNull()
    const yes = resolveScenario('yes', entry.state)
    expect(yes.accepted).toBe(false)
    expect(yes.state.combat).not.toBeNull()
    expect(yes.state.scene).toBe('quarry')
  })
})
