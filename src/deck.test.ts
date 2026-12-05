import { describe, expect, it } from 'vitest'
import { createWorld, resolveScenario, type GameState } from './engine'
import { deriveDeckActions, deriveMap, type DeckAction, type DeckEntry } from './deck'

/**
 * Coverage battery for the command deck's action derivation.
 *
 * The deck's organizing principle: if the resolver would accept a
 * meaningful command in a state, a button should be able to produce
 * it — and no button may produce a command the resolver answers with
 * the generic don't-understand rejection. Every offered command is
 * resolved here against a FRESH copy of the state it was derived
 * from, and any generic rejection fails the suite: those are
 * derivation bugs (the button should not have been offered, or
 * should have been gated on distance/flags), not engine gaps.
 */

const GENERIC = [
  /I don't understand that/i,
  /couldn't work out a concrete action/i,
  /couldn't work out a combat action/i,
  /I understand that you want to .+ but I need a clearer target/i,
  /Describe what you are approaching/i,
]

const flatten = (entries: DeckEntry[]): DeckAction[] =>
  entries.flatMap(e => (e.kind === 'group' ? e.children : [e]))

const offered = (world: GameState): DeckAction[] => {
  const model = deriveDeckActions(world)
  return [...(model.pending ?? []), ...flatten(model.entries)]
}

const labels = (world: GameState): string[] => offered(world).map(a => a.label)
const commands = (world: GameState): string[] => offered(world).map(a => a.command)

const at = (w: GameState, scene: string, x: number, z: number, flags: string[] = []) => {
  w.scene = scene; w.player.x = x; w.player.z = z; w.flags.push(...flags); return w
}
const near = (world: GameState, command: string) => resolveScenario(command, structuredClone(world)).state

/* Representative states ------------------------------------------------ */

const spawn = () => createWorld('Rowan', 'Wanderer')
const nearMara = () => near(spawn(), 'approach Mara')
const nearBramble = () => near(spawn(), 'approach Old Bramble')
const insideShack = () => near(spawn(), 'go in the shack')
const road = () => at(createWorld('Rowan', 'Wanderer'), 'road', 0, -2, ['left_clearing'])
const quarryFresh = () => at(createWorld('Rowan', 'Wanderer'), 'quarry', 0, 3, ['visited_quarry'])
const nearDerren = () => near(quarryFresh(), 'approach Derren')
const quarryKnows = () => { const w = nearDerren(); return near(w, 'ask Derren about the winch') }
const quarryOpen = () => at(createWorld('Rowan', 'Wanderer'), 'quarry', 0, 3, ['visited_quarry', 'derren_winch_hint', 'winch_repaired'])
const passage = () => at(createWorld('Rowan', 'Wanderer'), 'lower-passage', 0, 3, ['entered_lower_passage', 'winch_repaired'])
const passageWithFragment = () => { const w = passage(); w.player.inventory.push('blue glass fragment'); return w }
const chamber = () => at(createWorld('Rowan', 'Wanderer'), 'deep-chamber', 0, 3, ['entered_deep_chamber', 'stone_door_open'])
const dogFight = () => near(road(), 'attack the stray dog')
const boarFight = () => near(road(), 'attack the boar')
const derrenFight = () => near(nearDerren(), 'attack Derren')
const rested = () => near(spawn(), 'rest')
const picking = () => near(spawn(), 'investigate')
const apprentice = () => createWorld('Rowan', 'Apprentice', 'Discover the truth behind strange lights')

const STATES: Array<[string, () => GameState]> = [
  ['clearing spawn', spawn],
  ['clearing near Mara', nearMara],
  ['clearing near Bramble', nearBramble],
  ['inside the shack', insideShack],
  ['the road', road],
  ['quarry, passage sealed, no winch knowledge', quarryFresh],
  ['quarry near Derren', nearDerren],
  ['quarry, winch known', quarryKnows],
  ['quarry, passage open', quarryOpen],
  ['lower passage', passage],
  ['lower passage with the fragment', passageWithFragment],
  ['deep chamber', chamber],
  ['combat vs the stray dog', dogFight],
  ['combat vs the boar', boarFight],
  ['combat vs Derren', derrenFight],
  ['resting, a sound in the dark (pending offer)', rested],
  ['the investigate picker (pending pick)', picking],
  ['apprentice at spawn', apprentice],
]

describe('deck derivation coverage', () => {
  for (const [name, make] of STATES) {
    it(`every button offered at ${name} resolves to something the world understands`, () => {
      const world = make()
      const actions = offered(world)
      expect(actions.length, 'the deck must offer something').toBeGreaterThan(0)
      for (const action of actions) {
        const result = resolveScenario(action.command, structuredClone(world))
        for (const pattern of GENERIC) {
          expect(result.message, `"${action.label}" (${action.command}) at ${name}`).not.toMatch(pattern)
        }
      }
    })
  }

  it('a present NPC yields talk — or an approach when out of earshot', () => {
    expect(commands(spawn())).toContain('approach Mara Venn')
    expect(commands(spawn())).toContain('approach Old Bramble')
    expect(commands(nearMara())).toContain('talk to Mara Venn')
    expect(commands(nearMara())).toContain('ask Mara about her brother')
    expect(commands(nearBramble())).toContain('talk to Old Bramble')
    expect(commands(quarryFresh())).toContain('approach Derren Holt')
    expect(commands(nearDerren())).toContain('talk to Derren Holt')
    expect(commands(nearDerren())).toContain('ask Derren about Tomas')
  })

  it('several people out of earshot collapse into ONE Approach button that picks who', () => {
    /* Jacob: "instead of like 2 'approach' buttons let's do one
     * then it lets you select who." At spawn, Mara and Bramble are
     * both out of earshot: the top level must carry a single
     * "Approach" group — never two approach buttons — whose
     * children are the people, dispatching the same commands. */
    const model = deriveDeckActions(spawn())
    const topApproaches = model.entries.filter(e => e.kind === 'approach')
    expect(topApproaches).toHaveLength(0)
    const group = model.entries.find(e => e.kind === 'group' && e.label === 'Approach')
    expect(group, 'one collapsed Approach group').not.toBeUndefined()
    const children = (group as Extract<DeckEntry, { kind: 'group' }>).children
    expect(children.map(c => c.label)).toEqual(['Mara Venn', 'Old Bramble'])
    expect(children.map(c => c.command)).toEqual(['approach Mara Venn', 'approach Old Bramble'])
    /* …and each pick still resolves, per the coverage rule */
    for (const child of children) {
      const result = resolveScenario(child.command, structuredClone(spawn()))
      for (const pattern of GENERIC) expect(result.message).not.toMatch(pattern)
    }
    /* A lone PERSON approach stays a direct button — no picker for
     * one who. (The quarry also offers object approaches — the
     * scarf, the strange light; those are things, not people, and
     * stay direct buttons by design, so this assertion is about
     * Derren's approach specifically.) */
    const quarryEntries = deriveDeckActions(quarryFresh()).entries
    expect(quarryEntries.some(e => e.kind === 'group' && e.label === 'Approach')).toBe(false)
    expect(quarryEntries.some(e => e.kind === 'approach' && (e as DeckAction).command === 'approach Derren Holt')).toBe(true)
    /* Once you're beside someone, there is nothing to collapse:
     * talk replaces approach at the top level. */
    const nearTop = deriveDeckActions(nearMara()).entries
    expect(nearTop.some(e => e.kind === 'group' && e.label === 'Approach')).toBe(false)
  })

  it('the scarf flows: take it at the quarry, give it to Mara', () => {
    const withScarf = near(quarryFresh(), 'approach the blue scarf')
    expect(commands(withScarf)).toContain('take the blue scarf')
    const carrying = near(withScarf, 'take the blue scarf')
    const backNearMara = structuredClone(carrying)
    backNearMara.scene = 'clearing'; backNearMara.player.x = 1.5; backNearMara.player.z = -5.5
    expect(commands(backNearMara)).toContain('give the blue scarf to Mara')
  })

  it('the winch is gated on knowledge and reach, and opens the way down', () => {
    expect(labels(quarryFresh()).join(' ')).not.toMatch(/winch/i)
    /* Knowledge but out of reach (far side of the quarry): approach. */
    const knowsFar = at(createWorld('Rowan', 'Wanderer'), 'quarry', 0, 3, ['visited_quarry', 'derren_winch_hint'])
    expect(commands(knowsFar)).toContain('approach the winch')
    const atWinch = near(knowsFar, 'approach the winch')
    expect(commands(atWinch)).toContain('repair the winch')
    /* Asking Derren leaves you standing beside him — already within
     * reach of the winch, so Repair is offered immediately. */
    expect(commands(quarryKnows())).toContain('repair the winch')
    expect(commands(quarryOpen())).toContain('descend')
  })

  it('the investigate button exists only while something is unexamined', () => {
    expect(commands(spawn())).toContain('investigate')
    const all = spawn()
    all.investigated = ['drag-marks', 'lantern-glow', 'old-road', 'trees', 'grass', 'shack']
    expect(commands(all)).not.toContain('investigate')
  })

  it('combat offers the core verb set — and no diplomacy to a beast', () => {
    const dog = commands(dogFight())
    for (const expected of ['strike', 'defend', 'dodge', 'observe', 'retreat', 'flee', 'shout', 'feint', 'throw the hunting knife', 'drink from the waterskin']) {
      expect(dog, `dog fight offers ${expected}`).toContain(expected)
    }
    expect(dog).not.toContain('negotiate')
    expect(dog).not.toContain('surrender')
    const npc = commands(derrenFight())
    expect(npc).toContain('negotiate')
    expect(npc).toContain('surrender')
  })

  it('a surrender offer leads the combat list with accept and refuse', () => {
    const world = derrenFight()
    world.combat!.surrenderOffer = true
    const offeredNow = offered(world)
    expect(offeredNow[0].command).toBe('accept their surrender')
    expect(offeredNow[1].command).toBe('refuse their surrender')
  })

  it('pending states take over the list', () => {
    const restModel = deriveDeckActions(rested())
    expect(restModel.pending?.map(a => a.command)).toEqual(['yes', 'stay quiet', 'no'])
    expect(restModel.entries).toEqual([])
    const pickModel = deriveDeckActions(picking())
    expect(pickModel.pending?.map(a => a.command)).toContain('the drag marks')
    expect(pickModel.pending?.[pickModel.pending.length - 1].command).toBe('no')
  })

  it('inside the shack, the deck is an indoor deck', () => {
    const cmds = commands(insideShack())
    expect(cmds).toContain('go out')
    expect(cmds).not.toContain('go in the shack')
    expect(cmds).not.toContain('take the road')
  })

  it('underground, the way back is always offered', () => {
    expect(commands(passage())).toContain('go back up')
    expect(commands(chamber())).toContain('go back')
    expect(commands(chamber())).toContain('approach the altar')
  })
})

describe('deck map derivation', () => {
  it('at spawn: the clearing is current, road and quarry known, the depths absent', () => {
    const nodes = deriveMap(spawn())
    expect(nodes.map(n => n.id)).toEqual(['clearing', 'road', 'quarry'])
    expect(nodes.find(n => n.id === 'clearing')?.state).toBe('current')
    expect(nodes.find(n => n.id === 'road')?.state).toBe('known')
    expect(nodes.find(n => n.id === 'road')?.command).toBe('take the road')
    expect(nodes.find(n => n.id === 'quarry')?.command).toBe('travel to the quarry')
  })

  it('routes follow the travel graph and its gates', () => {
    const onRoad = deriveMap(road())
    expect(onRoad.find(n => n.id === 'road')?.state).toBe('current')
    expect(onRoad.find(n => n.id === 'clearing')?.command).toBeNull() // no road home exists in the engine
    expect(onRoad.find(n => n.id === 'quarry')?.command).toBe('travel to the quarry')
    const sealed = deriveMap(quarryFresh())
    expect(sealed.map(n => n.id)).not.toContain('lower-passage')
    const open = deriveMap(quarryOpen())
    expect(open.find(n => n.id === 'lower-passage')?.command).toBe('descend')
    const below = deriveMap(passage())
    expect(below.find(n => n.id === 'deep-chamber')?.state).toBe('known')
    expect(below.find(n => n.id === 'deep-chamber')?.command).toBeNull() // door still shut
    expect(below.find(n => n.id === 'quarry')?.command).toBe('go back up')
  })

  it('every map route command resolves cleanly from its state', () => {
    for (const [, make] of STATES) {
      const world = make()
      for (const node of deriveMap(world)) {
        if (!node.command) continue
        const result = resolveScenario(node.command, structuredClone(world))
        for (const pattern of GENERIC) expect(result.message).not.toMatch(pattern)
        expect(result.accepted, `map route ${node.command}`).toBe(true)
      }
    }
  })
})
