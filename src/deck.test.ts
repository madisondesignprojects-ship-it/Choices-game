import { describe, expect, it } from 'vitest'
import { createWorld, resolveScenario, INVESTIGABLES, type GameState } from './engine'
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
const groupChildren = (world: GameState, label: string): DeckAction[] => {
  const group = deriveDeckActions(world).entries.find(e => e.kind === 'group' && e.label === label)
  return group && group.kind === 'group' ? group.children : []
}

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
const passageWithFragment = () => { const w = passage(); w.player.inventory.push('orange glass fragment'); return w }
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

  it('one verb, one button: approaches AND attacks collapse to a picker', () => {
    /* Jacob, twice over: "instead of like 2 'approach' buttons
     * let's do one then it lets you select who" — and then "same
     * for attack as approach; one button, then attack options. The
     * list needs to be condensed." The rule is uniform now: same
     * verb, differing only by target → one group button whose
     * children are the targets, dispatching the same commands. */
    const model = deriveDeckActions(spawn())
    expect(model.entries.filter(e => e.kind === 'approach')).toHaveLength(0)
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
    /* Attacks pool the scene's creatures and people behind one
     * button too — at spawn, the two people; no bare attack buttons
     * survive at the top level. */
    const attacks = model.entries.find(e => e.kind === 'group' && e.label === 'Attack')
    expect(attacks, 'one collapsed Attack group').not.toBeUndefined()
    const attackChildren = (attacks as Extract<DeckEntry, { kind: 'group' }>).children
    expect(attackChildren.map(c => c.label)).toEqual(['Mara Venn', 'Old Bramble'])
    expect(attackChildren.map(c => c.command)).toEqual(['attack Mara Venn', 'attack Old Bramble'])
    expect(model.entries.some(e => e.kind !== 'group' && e.label.startsWith('Attack '))).toBe(false)
    /* The generalization Jacob ordered: the quarry's object
     * approaches (the scarf, the strange light) collapse WITH
     * Derren's into the same picker — scene things first (they sit
     * earlier in the list), then the person. The earlier
     * people-only carve-out is retired by his instruction. */
    const quarryEntries = deriveDeckActions(quarryFresh()).entries
    const quarryApproach = quarryEntries.find(e => e.kind === 'group' && e.label === 'Approach')
    expect(quarryApproach, 'one collapsed Approach group at the quarry').not.toBeUndefined()
    const quarryChildren = (quarryApproach as Extract<DeckEntry, { kind: 'group' }>).children
    expect(quarryChildren.map(c => c.label)).toEqual(['The Winch', 'The Blue Scarf', 'The Strange Light', 'Derren Holt'])
    expect(quarryChildren.map(c => c.command)).toEqual(['approach the winch', 'approach the blue scarf', 'approach the strange light', 'approach Derren Holt'])
    /* …and the quarry's attacks pool the dog and Derren, creatures
     * first */
    const quarryAttack = quarryEntries.find(e => e.kind === 'group' && e.label === 'Attack')
    expect(quarryAttack, 'one collapsed Attack group at the quarry').not.toBeUndefined()
    const quarryAttackChildren = (quarryAttack as Extract<DeckEntry, { kind: 'group' }>).children
    expect(quarryAttackChildren.map(c => c.label)).toEqual(['The Feral Dog', 'Derren Holt'])
    expect(quarryAttackChildren.map(c => c.command)).toEqual(['attack the feral dog', 'attack Derren Holt'])
    /* The road pools everything: both creatures, both people. */
    const roadAttack = deriveDeckActions(road()).entries.find(e => e.kind === 'group' && e.label === 'Attack')
    expect(roadAttack, 'one collapsed Attack group on the road').not.toBeUndefined()
    expect((roadAttack as Extract<DeckEntry, { kind: 'group' }>).children.map(c => c.label))
      .toEqual(['The Stray Dog', 'The Territorial Boar', 'Mara Venn', 'Old Bramble'])
    /* A lone approach stays a direct button — one tap, no picker:
     * beside Mara, only Bramble is left to approach… */
    const nearTop = deriveDeckActions(nearMara()).entries
    expect(nearTop.some(e => e.kind === 'group' && e.label === 'Approach')).toBe(false)
    expect(nearTop.some(e => e.kind === 'approach' && (e as DeckAction).command === 'approach Old Bramble')).toBe(true)
    /* …and in the chamber the altar AND the stone door are both out
     * of reach from the entrance, so the two approaches group like
     * everywhere else (change 11 gave the door its approach). */
    expect(groupChildren(chamber(), 'Approach').map(c => c.label)).toEqual(['The Altar', 'The Stone Door'])
  })

  it('combat throws collapse the same way — one Throw button, then pick what', () => {
    /* Several throwables in hand: the derivation used to stack a
     * Throw button per thing; now one Throw group carries them,
     * children labelled by the thing, dispatching the same
     * commands. */
    const world = dogFight()
    world.player.inventory.push('smooth stone', 'sturdy stick')
    const entries = deriveDeckActions(world).entries
    const group = entries.find(e => e.kind === 'group' && e.label === 'Throw')
    expect(group, 'one collapsed Throw group').not.toBeUndefined()
    const children = (group as Extract<DeckEntry, { kind: 'group' }>).children
    expect(children.map(c => c.command)).toEqual(['throw the smooth stone', 'throw the sturdy stick', 'throw the hunting knife'])
    expect(children.map(c => c.label)).toEqual(['The smooth stone', 'The sturdy stick', 'The hunting knife'])
    expect(entries.some(e => e.kind !== 'group' && e.label.startsWith('Throw '))).toBe(false)
    /* a lone throwable (the plain dog fight's knife) stays direct */
    const lone = deriveDeckActions(dogFight()).entries
    expect(lone.some(e => e.kind === 'group' && e.label === 'Throw')).toBe(false)
    expect(lone.some(e => e.kind !== 'group' && (e as DeckAction).command === 'throw the hunting knife')).toBe(true)
  })

  it('the scarf flows: take it at the quarry, give it to Mara', () => {
    const withScarf = near(quarryFresh(), 'approach the blue scarf')
    expect(commands(withScarf)).toContain('take the blue scarf')
    const carrying = near(withScarf, 'take the blue scarf')
    const backNearMara = structuredClone(carrying)
    backNearMara.scene = 'clearing'; backNearMara.player.x = 1.5; backNearMara.player.z = -5.5
    expect(commands(backNearMara)).toContain('give the blue scarf to Mara')
  })

  it('the winch: repair is gated on knowledge and reach; the approach is always offered out of reach', () => {
    /* No knowledge, out of reach: the APPROACH is offered (change
     * 11 — investigating the winch refuses from beyond its radius,
     * so the way to close the distance is always listed), but
     * Repair is not: that still waits for know-how. */
    expect(commands(quarryFresh())).toContain('approach the winch')
    expect(commands(quarryFresh())).not.toContain('repair the winch')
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

  /* The condensing (Jacob, over his annotated screenshot of a
   * clearing grid numbered to 12: "if we can help it, there
   * shouldn't be 12 actions to choose"). The ambient tail folds
   * into two shared boxes — EXPLORE (investigate / look / search
   * / climb) and PASS TIME (rest / wait, which also retires the
   * screenshot's two identical moon buttons) — and the top level
   * becomes a tight set of boxes. Nothing is removed: the
   * flattened command set still carries every ambient command,
   * and the coverage battery above resolves each one through the
   * extra layer. */
  it('the top level is a tight set of boxes — 8 at the clearing, 7 at the quarry', () => {
    const topLabels = (w: GameState) => deriveDeckActions(w).entries.map(e => e.label)
    expect(topLabels(spawn())).toEqual([
      'Enter the Shack', 'Attack', 'Approach', 'Gather',
      'Your Pack', 'Travel', 'Explore', 'Pass Time',
    ])
    expect(topLabels(quarryFresh())).toEqual([
      'Approach', 'Attack', 'Gather', 'Your Pack',
      'Take the Road', 'Explore', 'Pass Time',
    ])
  })

  it('the ambient acts live inside Explore and Pass Time — folded, not removed', () => {
    expect(groupChildren(spawn(), 'Explore').map(a => a.command))
      .toEqual(['investigate', 'look around', 'search', 'climb'])
    expect(groupChildren(spawn(), 'Pass Time').map(a => a.command))
      .toEqual(['rest', 'wait'])
    /* the flattened set — what the coverage battery executes —
       still carries every ambient command exactly once */
    const cmds = commands(spawn())
    for (const c of ['investigate', 'look around', 'search', 'climb', 'rest', 'wait']) {
      expect(cmds.filter(x => x === c).length, c).toBe(1)
    }
    /* indoors there is no climbing for a view, and the shack's
       whole top level is three boxes */
    expect(groupChildren(insideShack(), 'Explore').map(a => a.command))
      .toEqual(['investigate', 'look around', 'search'])
    expect(deriveDeckActions(insideShack()).entries.map(e => e.label))
      .toEqual(['Leave the Shack', 'Explore', 'Pass Time'])
    /* once everything here is investigated, Investigate leaves
       the Explore box — the box itself stays */
    const done = spawn()
    done.investigated = INVESTIGABLES.filter(i => i.scenes.includes('clearing')).map(i => i.id)
    expect(groupChildren(done, 'Explore').map(a => a.command))
      .toEqual(['look around', 'search', 'climb'])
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

/* Change 11 — Jacob hit a live dead-end: he picked "Investigate the
 * scratched writing" in the picker, got a too-far rejection ("about
 * 35 paces"), and had no approach to close the distance — worse, the
 * rejection's own suggested command ("approach the scratched
 * writing") drew the generic don't-understand answer, because the
 * writing was never a registered entity and the deck labelled its
 * approach "Approach the Footprints". His rule: approach is ALWAYS
 * offered for every investigable present in the scene that is out of
 * range, people and objects alike — no listed action may dead-end
 * on distance with no way to close it. */
describe('approach is always offered — no distance dead-ends', () => {
  it("Jacob's case: the picker offers the writing's approach beside the pick, and approach → read works", () => {
    const listed = resolveScenario('investigate', passage())
    expect(listed.state.pendingInvestigate).toContain('scratched-writing')
    const model = deriveDeckActions(listed.state)
    const approach = (model.pending ?? []).find(a => a.command === 'approach the scratched writing')
    expect(approach, 'the picker must list the approach beside the out-of-range pick').toBeTruthy()
    const closed = resolveScenario(approach!.command, listed.state)
    expect(closed.accepted).toBe(true)
    const relisted = resolveScenario('investigate', closed.state)
    const read = resolveScenario('the scratched writing', relisted.state)
    expect(read.accepted).toBe(true)
    expect(read.state.flags).toContain('found_tomas_note')
    /* And the normal deck names the same approach plainly (as a
     * child of the Approach group — never "footprints" again). */
    expect(groupChildren(passage(), 'Approach').map(c => c.label)).toContain('The Scratched Writing')
    expect(commands(passage())).toContain('approach the scratched writing')
    expect(commands(passage())).not.toContain('approach the footprints')
  })

  it('the altar pick in the deep chamber offers its approach beside it, and the door has one too', () => {
    const listed = resolveScenario('investigate', chamber())
    const model = deriveDeckActions(listed.state)
    expect((model.pending ?? []).map(a => a.command)).toContain('approach the altar')
    expect((model.pending ?? []).map(a => a.command)).toContain('approach the stone door')
    const closed = resolveScenario('approach the altar', listed.state)
    const relisted = resolveScenario('investigate', closed.state)
    expect(resolveScenario('the altar', relisted.state).accepted).toBe(true)
    /* The chamber's own deck also carries the door approach. */
    expect(commands(chamber())).toContain('approach the stone door')
    const atDoor = resolveScenario('approach the stone door', chamber())
    expect(atDoor.accepted).toBe(true)
    const relisted2 = resolveScenario('investigate', atDoor.state)
    expect(resolveScenario('the rune door', relisted2.state).accepted).toBe(true)
  })

  it('sweep: every investigable offered in every state either investigates from here or has an approach route that closes the distance', () => {
    for (const [name, make] of STATES) {
      const world = make()
      if (world.combat) continue
      const here = INVESTIGABLES.filter(e => e.scenes.includes(world.scene) && !(world.investigated ?? []).includes(e.id))
      for (const inv of here) {
        const listed = resolveScenario('investigate', structuredClone(world))
        if (!listed.state.pendingInvestigate?.includes(inv.id)) continue
        const picked = resolveScenario(inv.name, listed.state)
        if (picked.accepted) continue
        expect(picked.message, `${name} / ${inv.id}: a failed pick must fail on distance, not on understanding`).toMatch(/too far/)
        const pendingModel = deriveDeckActions(listed.state)
        const candidates = [...(pendingModel.pending ?? []), ...offered(world)].filter(a => a.kind === 'approach')
        const closes = candidates.some(a => {
          const stepped = resolveScenario(a.command, structuredClone(world))
          if (!stepped.accepted) return false
          const relisted = resolveScenario('investigate', stepped.state)
          return resolveScenario(inv.name, relisted.state).accepted
        })
        expect(closes, `${name} / ${inv.id}: no offered approach closes the distance`).toBe(true)
      }
    }
  })
})
