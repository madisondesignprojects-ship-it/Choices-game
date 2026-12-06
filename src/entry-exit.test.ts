import { describe, expect, it } from 'vitest'
import { createWorld, resolveScenario, type GameState } from './engine'

/**
 * Entry/exit movement phrasing family. Jacob's report: "I can't even
 * say 'go in the shack' without it not knowing what I mean." An
 * executed audit (2026-12-04) found the whole family broken — most
 * phrasings rejected as don't-understands, and several actively
 * misrouted ("head into the shack" and "walk into the shack"
 * teleported the player to the road via the /head|walk/ travel
 * catch-all; "leave" from underground teleported there too). These
 * tests pin the family per enterable, plus the semantics that must
 * NOT change: "go to the shack" is approach, bare "leave"/"head out"
 * in the open clearing are still the depart-to-road idioms.
 */
const base = () => createWorld('Rowan', 'Wanderer')
const at = (w: GameState, scene: string, x: number, z: number, flags: string[] = []) => {
  w.scene = scene
  w.player.x = x
  w.player.z = z
  w.flags.push(...flags)
  return w
}

const SHACK_ENTRIES = [
  'go in the shack', 'go into the shack', 'go inside', 'go inside the shack',
  'enter the shack', 'enter shack', 'head into the shack', 'step inside',
  'walk in', 'walk into the shack', 'get in the shack', 'go in', 'inside',
]
const SHACK_EXITS = [
  'go out', 'go outside', 'exit', 'exit the shack', 'leave', 'leave the shack',
  'head out', 'step out', 'go back outside', 'come out',
]
const PASSAGE_ENTRIES = [
  'descend', 'go down', 'climb down', 'head down', 'go below',
  'go in the passage', 'go into the passage', 'enter the passage', 'go inside', 'go in',
]
const PASSAGE_EXITS = [
  'go back', 'go back up', 'go up', 'climb up', 'leave', 'exit', 'go out', 'head back', 'ascend',
]
const CHAMBER_ENTRIES = [
  'enter the chamber', 'go in the chamber', 'go into the chamber',
  'step through the door', 'go through the door', 'walk through the door', 'go in',
]
const CHAMBER_EXITS = [
  'go back', 'go out', 'exit', 'exit the chamber', 'leave', 'leave the chamber',
  'head back', 'step out', 'go back to the passage',
]

describe('entry/exit movement phrasing', () => {
  describe('the shack (clearing)', () => {
    it.each(SHACK_ENTRIES)('"%s" steps inside from spawn', (phrase) => {
      const result = resolveScenario(phrase, base())
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('clearing')
      expect(result.state.flags).toContain('inside_shack')
      expect(result.state.player.x).toBeCloseTo(-4.1)
      expect(result.state.player.z).toBeCloseTo(-1.8)
      expect(result.message).toMatch(/bare floorboards/i)
    })

    it.each(SHACK_EXITS)('inside, "%s" steps back out', (phrase) => {
      const entered = resolveScenario('go in the shack', base())
      const result = resolveScenario(phrase, entered.state)
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('clearing')
      expect(result.state.flags).not.toContain('inside_shack')
      expect(result.message).toMatch(/step back out/i)
    })

    it('entering twice says you are already inside', () => {
      const entered = resolveScenario('enter the shack', base())
      const again = resolveScenario('go in the shack', entered.state)
      expect(again.accepted).toBe(true)
      expect(again.message).toMatch(/already inside/i)
    })

    it('"leave" while inside exits the shack — it does NOT leave for the road', () => {
      const entered = resolveScenario('go in the shack', base())
      const result = resolveScenario('leave', entered.state)
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('clearing')
      expect(result.state.flags).not.toContain('inside_shack')
    })

    it('exiting while not inside answers honestly', () => {
      const exitShack = resolveScenario('exit the shack', base())
      expect(exitShack.accepted).toBe(false)
      expect(exitShack.message).toMatch(/not inside the shack/i)
      const goOut = resolveScenario('go out', base())
      expect(goOut.accepted).toBe(false)
      expect(goOut.message).toMatch(/already outside/i)
    })

    it('"go to the shack" is still approach, not entry', () => {
      const result = resolveScenario('go to the shack', base())
      expect(result.accepted).toBe(true)
      expect(result.state.flags).not.toContain('inside_shack')
      expect(result.message).toMatch(/make your way to the shack/i)
    })

    it('bare "leave" and "head out" in the open clearing still depart for the road', () => {
      expect(resolveScenario('leave', base()).state.scene).toBe('road')
      expect(resolveScenario('head out', base()).state.scene).toBe('road')
    })

    it('the shack can be entered from the track — it stands in the same space', () => {
      const result = resolveScenario('go in the shack', at(base(), 'road', 0, -2))
      expect(result.accepted).toBe(true)
      expect(result.state.flags).toContain('inside_shack')
    })

    it('from the quarry, entering the shack is an honest not-here', () => {
      const result = resolveScenario('go in the shack', at(base(), 'quarry', 0, 3))
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/shack is not here/i)
    })

    it('a compound can approach and then enter', () => {
      const result = resolveScenario('go to the shack and go in', base())
      expect(result.accepted).toBe(true)
      expect(result.state.flags).toContain('inside_shack')
    })
  })

  describe('the lower passage (quarry)', () => {
    const openQuarry = () => at(base(), 'quarry', 0, 3, ['winch_repaired'])

    it.each(PASSAGE_ENTRIES)('"%s" descends when the winch has opened the way', (phrase) => {
      const result = resolveScenario(phrase, openQuarry())
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('lower-passage')
      expect(result.state.flags).toContain('entered_lower_passage')
    })

    it.each(['descend', 'go down', 'enter the passage', 'go in the passage'])(
      '"%s" while sealed rejects with the reason — the fallen slab', (phrase) => {
        const result = resolveScenario(phrase, at(base(), 'quarry', 0, 3))
        expect(result.accepted).toBe(false)
        expect(result.state.scene).toBe('quarry')
        expect(result.message).toMatch(/sealed/i)
        expect(result.message).toMatch(/slab/i)
      },
    )

    it('the sealed rejection names the winch once the player knows about it', () => {
      const result = resolveScenario('descend', at(base(), 'quarry', 0, 3, ['derren_winch_hint']))
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/winch/i)
    })

    it('from the clearing, entering the passage is a travel-first rejection', () => {
      const result = resolveScenario('enter the passage', base())
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/travel to the quarry first/i)
    })

    it.each(PASSAGE_EXITS)('from the passage, "%s" climbs back up to the quarry', (phrase) => {
      const result = resolveScenario(phrase, at(base(), 'lower-passage', 0, 3, ['stone_door_open']))
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('quarry')
      expect(result.state.player.location).toBe('The Old Quarry')
    })
  })

  describe('the deep chamber (lower passage)', () => {
    const openPassage = () => at(base(), 'lower-passage', 0, -8, ['stone_door_open'])

    it.each(CHAMBER_ENTRIES)('"%s" enters when the stone door is open', (phrase) => {
      const result = resolveScenario(phrase, openPassage())
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('deep-chamber')
      expect(result.state.flags).toContain('entered_deep_chamber')
    })

    it.each(['enter the chamber', 'go in the chamber'])(
      '"%s" while the door is sealed rejects, naming the door and its socket', (phrase) => {
        const result = resolveScenario(phrase, at(base(), 'lower-passage', 0, -8))
        expect(result.accepted).toBe(false)
        expect(result.state.scene).toBe('lower-passage')
        expect(result.message).toMatch(/sealed stone door/i)
        expect(result.message).toMatch(/socket/i)
      },
    )

    it('"go through the door" while sealed describes the door, as before', () => {
      const result = resolveScenario('go through the door', at(base(), 'lower-passage', 0, -8))
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('lower-passage')
      expect(result.message).toMatch(/worn runes/i)
    })

    it.each(CHAMBER_EXITS)('from the chamber, "%s" returns to the lower passage', (phrase) => {
      const result = resolveScenario(phrase, at(base(), 'deep-chamber', 0, 3, ['stone_door_open']))
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('lower-passage')
      expect(result.state.player.location).toBe('The Lower Passage')
    })

    it('a full descent and return works end to end in natural phrasing', () => {
      const down = resolveScenario('go down', at(base(), 'quarry', 0, 3, ['winch_repaired']))
      expect(down.state.scene).toBe('lower-passage')
      const inChamber = resolveScenario('go in the chamber', { ...down.state, flags: [...down.state.flags, 'stone_door_open'] })
      expect(inChamber.state.scene).toBe('deep-chamber')
      const backToPassage = resolveScenario('go back', inChamber.state)
      expect(backToPassage.state.scene).toBe('lower-passage')
      const backUp = resolveScenario('go back up', backToPassage.state)
      expect(backUp.state.scene).toBe('quarry')
    })
  })

  describe('negative controls', () => {
    it('"go in the tree" rejects honestly — a pine has no inside', () => {
      const result = resolveScenario('go in the tree', base())
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/no inside/i)
    })

    it('"go in the pit" rejects honestly — the pit is open ground', () => {
      const result = resolveScenario('go in the pit', at(base(), 'quarry', 0, 3, ['winch_repaired']))
      expect(result.accepted).toBe(false)
      expect(result.state.scene).toBe('quarry')
      expect(result.message).toMatch(/open ground/i)
    })

    it('"go into the quarry" still travels — the quarry is a place, not an interior', () => {
      const result = resolveScenario('go into the quarry', base())
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('quarry')
    })

    it('"climb down" in the clearing still climbs — only the quarry claims it as descent', () => {
      const result = resolveScenario('climb down', base())
      expect(result.accepted).toBe(true)
      expect(result.state.scene).toBe('clearing')
      expect(result.message).toMatch(/climb/i)
    })
  })
})
