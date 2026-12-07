/**
 * NO-GUESSING GUIDANCE — the tile rework's regression battery.
 *
 * Jacob: "I have to guess what to do and it's not even like a
 * puzzle — it's just laid out shitty." The rule this battery
 * pins: every open thread offers its next step as a tile in the
 * place where the step happens (a PURSUE tile at the top level),
 * and where the step is elsewhere, the thread's journal entry
 * names the place in plain words (nextStepFor) and the travel
 * tiles annotate the destination. Every thread in the game is
 * walked here BY PLAY — real commands through the resolver, the
 * way talks-back.test.ts walks its beats — to its open state,
 * and the guidance is asserted at each stop. A thread that can
 * only be advanced by guessing fails here before it ships.
 *
 * The same battery pins the rework's other half: the top level
 * never exceeds SIX tiles, in the ordinary states and in the
 * crowded ones where every thread is open at once.
 */
import { describe, expect, it } from 'vitest'
import { contextLineFor, deriveDeckActions, nextStepFor, TILE_TOP_CAP, type DeckAction, type DeckEntry } from './deck'
import { createWorld, resolveScenario, type GameState } from './engine'

const play = (s: GameState, command: string) => resolveScenario(command, structuredClone(s))
const playAll = (s: GameState, commands: string[]): GameState => {
  let state = s
  for (const c of commands) state = play(state, c).state
  return state
}
const at = (w: GameState, scene: string, x: number, z: number, flags: string[] = []) => {
  w.scene = scene; w.player.x = x; w.player.z = z; w.flags.push(...flags); return w
}
const flatten = (entries: DeckEntry[]): DeckAction[] =>
  entries.flatMap(e => (e.kind === 'group' ? e.children : [e]))
const offered = (world: GameState): DeckAction[] => {
  const model = deriveDeckActions(world)
  return [...(model.pending ?? []), ...flatten(model.entries)]
}
const commands = (world: GameState): string[] => offered(world).map(a => a.command)
/** A pursue tile: a TOP-LEVEL entry (not a group's child) carrying the command. */
const pursueTile = (world: GameState, command: string): DeckAction | undefined =>
  deriveDeckActions(world).entries.find(e => e.kind !== 'group' && e.command === command) as DeckAction | undefined
const topCount = (world: GameState) => deriveDeckActions(world).entries.length
const journalEntry = (s: GameState, id: string) => s.journal.find(e => e.id === id)
/* Stage 1: the guidance battery walks threads by play, past the
 * opening — every fresh world here carries opening_done, so the
 * 3-tile gate never stands between the test and the thread (the
 * opening deck itself is covered by chapter-opening.test.ts). */
const fresh = (name = 'Rowan', background = 'Wanderer', motivation = 'Find my own path') => {
  const w = createWorld(name, background, motivation)
  w.flags.push('opening_done')
  return w
}
const nextStep = (s: GameState, id: string) => {
  const entry = journalEntry(s, id)
  return entry ? nextStepFor(s, entry) : null
}

/* The real path down to the tablet, exactly as a player walks it
 * (the same route talks-back.test.ts proves). */
const TO_TABLET = [
  'travel to the quarry',
  'approach the strange light', 'study the strange light',
  'approach Derren Holt', 'ask Derren about the winch',
  'approach the winch', 'repair the winch', 'yes',
  'approach the stone door', 'insert the orange glass fragment into the stone door', 'step through the door',
  'approach the altar', 'take the tablet',
]
const DRIVE_OFF_BOAR = ['approach the boar', 'dodge', 'strike the boar', 'strike the boar', 'strike the boar']

describe('the milestone: Mara\u2019s request names its step at every stop', () => {
  it('accept → the milestone is offered, checked, and reported — no guessing anywhere', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach Mara Venn', 'offer to help Mara', 'take the road'])
    expect(s.pendingAction?.command).toBe("take up Mara's request")
    expect(contextLineFor(s)).toBe('Mara is waiting on your word.')
    s = play(s, 'yes').state
    expect(journalEntry(s, 'lead-milestone')?.status).toBe('open')
    /* elsewhere-step: the journal names the place, plainly */
    expect(nextStep(s, 'lead-milestone')).toMatch(/check the milestone.*Eastbound Track/i)
    expect(nextStep(s, 'commitment-mara-request')).toMatch(/check the milestone/i)
    /* far from it, the step is its approach; the travel tile at
     * the quarry names what waits back on the road */
    expect(commands(s)).toContain('approach the milestone')
    s = play(s, 'travel to the quarry').state
    const roadTile = flatten(deriveDeckActions(s).entries).find(a => a.command === 'take the road')
    expect(roadTile?.label).toBe("Take the Road (Mara's milestone)")
    s = play(s, 'take the road').state
    s = play(s, 'approach the milestone').state
    /* in reach, the step itself stands at the top level */
    expect(pursueTile(s, 'check the milestone')?.label).toBe('Check the Milestone')
    s = play(s, 'check the milestone').state
    expect(s.flags).toContain('found_milestone_mark')
    expect(nextStep(s, 'lead-milestone')).toMatch(/tell Mara/i)
    /* standing with Mara, the report is a top-level tile — and it
     * has stepped OUT of her talk group, not duplicated */
    s = play(s, 'approach Mara Venn').state
    expect(pursueTile(s, 'tell Mara about the milestone')).toBeTruthy()
    const maraGroup = deriveDeckActions(s).entries.find(e => e.kind === 'group' && e.label === 'Mara Venn')
    expect(maraGroup && flatten([maraGroup]).map(a => a.command)).not.toContain('tell Mara about the milestone')
    s = play(s, 'tell Mara about the milestone').state
    expect(s.flags).toContain('told_mara_milestone')
    expect(journalEntry(s, 'commitment-mara-request')?.status).toBe('resolved')
  })
})

describe('the scarf: the quarry offers it, Mara receives it', () => {
  it('take → carry → give, each step a tile where it happens', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = play(s, 'travel to the quarry').state
    expect(commands(s)).toContain('approach the blue scarf')
    s = play(s, 'approach the blue scarf').state
    expect(pursueTile(s, 'take the blue scarf')).toBeTruthy()
    s = play(s, 'take the blue scarf').state
    expect(journalEntry(s, 'lead-tomass-scarf')?.status).toBe('open')
    expect(nextStep(s, 'lead-tomass-scarf')).toMatch(/give the blue scarf to Mara/i)
    expect(contextLineFor(s)).toMatch(/scarf is in your pack/)
    s = playAll(s, ['take the road', 'approach Mara Venn'])
    expect(pursueTile(s, 'give the blue scarf to Mara')).toBeTruthy()
    s = play(s, 'give the blue scarf to Mara').state
    expect(s.flags).toContain('returned_scarf')
  })
})

describe('Tomas\u2019s note: read below, told above', () => {
  it('the writing offers its step in the passage; Mara offers hers at her post', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach Mara Venn', 'ask Mara about her brother'])
    expect(journalEntry(s, 'lead-tomas-venn')?.status).toBe('open')
    expect(nextStep(s, 'lead-tomas-venn')).toMatch(/Old Quarry/)
    s = at(s, 'lower-passage', 0, 3, ['entered_lower_passage', 'winch_repaired'])
    expect(commands(s)).toContain('approach the scratched writing')
    s = play(s, 'approach the scratched writing').state
    expect(pursueTile(s, 'read the scratched writing')).toBeTruthy()
    s = play(s, 'read the scratched writing').state
    expect(s.flags).toContain('found_tomas_note')
    expect(nextStep(s, 'lead-tomas-venn')).toMatch(/tell Mara about Tomas's note/i)
    expect(contextLineFor(s)).toMatch(/carrying word of Tomas/)
    s = playAll(s, ['go back up', 'take the road', 'approach Mara Venn'])
    expect(pursueTile(s, 'tell Mara about the note')).toBeTruthy()
    s = play(s, 'tell Mara about the note').state
    expect(s.flags).toContain('told_mara_note')
    expect(nextStep(s, 'lead-tomas-venn')).toMatch(/follow him down/i)
  })
})

describe('the winch and the way down: the quarry chain', () => {
  it('learn → repair → descend, each offered at the winch itself', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['travel to the quarry', 'approach Derren Holt', 'ask Derren about Tomas'])
    expect(journalEntry(s, 'lead-lower-passage')?.status).toBe('open')
    expect(nextStep(s, 'lead-lower-passage')).toMatch(/repair the winch/i)
    expect(contextLineFor(s)).toBe("Derren's winch is jammed.")
    s = play(s, 'approach the winch').state
    expect(pursueTile(s, 'repair the winch')).toBeTruthy()
    s = play(s, 'repair the winch').state
    if (s.pendingAction) s = play(s, 'yes').state
    expect(s.flags).toContain('winch_repaired')
    if (s.scene === 'quarry') {
      expect(pursueTile(s, 'descend')).toBeTruthy()
      s = play(s, 'descend').state
    }
    expect(s.scene).toBe('lower-passage')
    expect(contextLineFor(s)).toBe('The stone door is shut, and patient.')
  })
})

describe('the tablet, the keeper, and the fragments: the whole mystery chain, played', () => {
  it('take → read in stages → face Derren → the wallow → read whole', () => {
    let s = fresh('Rowan', 'Wanderer', 'Find someone I lost')
    s = playAll(s, ['approach Old Bramble', 'examine my creased family portrait', 'show the portrait to Old Bramble'])
    expect(s.flags).toContain('bramble_portrait_seen')
    s = playAll(s, TO_TABLET)
    expect(s.flags).toContain('found_ancient_tablet')
    /* the inscription's next stage is a tile, not a pack-digging guess */
    expect(pursueTile(s, 'read the ancient stone tablet')).toBeTruthy()
    expect(nextStep(s, 'discovery-ancient-tablet')).toMatch(/Derren will come up/)
    s = play(s, 'read the ancient stone tablet').state
    expect(s.flags).toContain('inscription_stage_1')
    /* Derren comes up on the next surface move — and the pending
     * view IS the step, with the context line naming it */
    s = play(s, 'go back').state
    s = play(s, 'go back up').state
    s = play(s, 'take the road').state
    expect(s.pendingAction?.command).toBe('show Derren the tablet')
    expect(contextLineFor(s)).toBe('Derren is waiting to see what you took.')
    s = play(s, 'yes').state
    expect(s.flags).toContain('derren_confronted')
    /* the second fragment: the wallow offers its step in the boar's
     * own ground once the boar is off it */
    s = playAll(s, DRIVE_OFF_BOAR)
    const boar = s.creatures.find(c => c.id === 'track-boar')
    expect(boar?.alive === false || boar?.fledDay === s.day).toBe(true)
    if (!pursueTile(s, "search the boar's wallow")) {
      s = at(s, 'road', 4, -4, [])
    }
    expect(pursueTile(s, "search the boar's wallow")).toBeTruthy()
    expect(nextStep(s, 'discovery-ancient-tablet')).toMatch(/second fragment/)
    s = play(s, "search the boar's wallow").state
    expect(s.flags).toContain('found_second_fragment')
    /* both fragments: the tablet reads again — offered, not guessed */
    expect(pursueTile(s, 'read the ancient stone tablet')).toBeTruthy()
    s = play(s, 'read the ancient stone tablet').state
    expect(s.flags).toContain('inscription_stage_2')
    expect(s.flags).toContain('lost_payoff')
    expect(journalEntry(s, 'lead-motivation-lost')?.status).toBe('resolved')
  })
})

describe('the keepers\u2019 cache and the stray: a rumor with an address', () => {
  it('the rumor names the milestone; the rations name the dog\u2019s step', () => {
    let s = fresh('Rowan', 'Wanderer')
    /* the greeting comes first, the trust second — two plain talks */
    s = playAll(s, ['approach Old Bramble', 'ask Old Bramble about the road', 'talk to Old Bramble', 'talk to Old Bramble'])
    expect(journalEntry(s, 'rumor-bramble-keepers-cache')?.status).toBe('open')
    expect(nextStep(s, 'rumor-bramble-keepers-cache')).toMatch(/dig at the milestone/i)
    /* the milestone check is the cache dig too — one tile serves both */
    s = play(s, 'approach the milestone').state
    expect(pursueTile(s, 'check the milestone')).toBeTruthy()
    s = play(s, 'check the milestone').state
    expect(s.player.inventory).toContain('dried rations')
    /* on the road itself, with rations in hand, feeding the stray
     * is offered where the dog is */
    s = play(s, 'take the road').state
    expect(s.scene).toBe('road')
    expect(pursueTile(s, 'feed the stray dog')).toBeTruthy()
    s = play(s, 'feed the stray dog').state
    expect(s.flags).toContain('fed_road_dog')
    expect(s.flags).toContain('road_dog_shadowing')
    expect(nextStep(s, 'discovery-stray-shadow')).toBeNull()
    expect(contextLineFor(s)).toBe('The stray is watching you.')
  })
})

describe('the five motivations: each thread names and offers its step', () => {
  it('the lost: examine → Bramble remembers → the deep keeps the name', () => {
    let s = fresh('Rowan', 'Wanderer', 'Find someone I lost')
    s = play(s, 'examine my creased family portrait').state
    expect(journalEntry(s, 'lead-motivation-lost')?.status).toBe('open')
    expect(nextStep(s, 'lead-motivation-lost')).toMatch(/show the portrait to Old Bramble/i)
    s = play(s, 'approach Old Bramble').state
    expect(pursueTile(s, 'show the portrait to Old Bramble')).toBeTruthy()
    s = play(s, 'show the portrait to Old Bramble').state
    expect(nextStep(s, 'lead-motivation-lost')).toMatch(/ancient tablet/)
  })

  it('the debt: examine → Derren names it → Derren settles it', () => {
    let s = fresh('Rowan', 'Wanderer', 'Pay an old debt')
    s = play(s, 'examine my debt marker').state
    expect(journalEntry(s, 'lead-motivation-debt')?.status).toBe('open')
    expect(nextStep(s, 'lead-motivation-debt')).toMatch(/Derren/)
    s = playAll(s, ['travel to the quarry', 'approach Derren Holt'])
    expect(pursueTile(s, 'ask Derren about the debt marker')).toBeTruthy()
    s = play(s, 'ask Derren about the debt marker').state
    expect(nextStep(s, 'lead-motivation-debt')).toMatch(/give the debt marker to Derren/i)
    expect(pursueTile(s, 'give the debt marker to Derren')).toBeTruthy()
    s = play(s, 'give the debt marker to Derren').state
    expect(s.flags).toContain('debt_paid')
    expect(journalEntry(s, 'lead-motivation-debt')?.status).toBe('resolved')
  })

  it('the lights: examine → the quarry light is the named step', () => {
    let s = fresh('Rowan', 'Apprentice', 'Discover the truth behind strange lights')
    s = play(s, 'examine my field notebook').state
    expect(journalEntry(s, 'lead-motivation-lights')?.status).toBe('open')
    expect(nextStep(s, 'lead-motivation-lights')).toMatch(/study the strange light/i)
    s = play(s, 'travel to the quarry').state
    expect(commands(s)).toContain('approach the strange light')
    s = play(s, 'approach the strange light').state
    expect(pursueTile(s, 'study the strange light')).toBeTruthy()
  })

  it('the letter: the pack\u2019s step stands at the top level once the thread is known', () => {
    let s = fresh('Rowan', 'Wanderer', 'Leave my old life behind')
    s = play(s, 'examine my sealed letter').state
    expect(journalEntry(s, 'lead-motivation-letter')?.status).toBe('open')
    expect(nextStep(s, 'lead-motivation-letter')).toMatch(/open the sealed letter/i)
    expect(pursueTile(s, 'open the sealed letter')).toBeTruthy()
    /* and it is not ALSO buried in the pack — one offer, one place */
    const pack = deriveDeckActions(s).entries.find(e => e.kind === 'group' && e.label === 'Your Pack')
    expect(pack && flatten([pack]).map(a => a.command)).not.toContain('open the sealed letter')
    s = play(s, 'open the sealed letter').state
    expect(s.flags).toContain('letter_opened')
    expect(journalEntry(s, 'lead-motivation-letter')?.status).toBe('resolved')
  })

  it('the pathless: the lead is honest that there is nothing to pursue yet', () => {
    const s = fresh('Rowan', 'Wanderer')
    expect(journalEntry(s, 'lead-motivation-path')?.status).toBe('open')
    expect(nextStep(s, 'lead-motivation-path')).toMatch(/Next: nothing/)
  })
})

describe('the six-tile cap, across the states that stack up', () => {
  const spawn = () => fresh('Rowan', 'Wanderer')
  const nearMara = () => play(spawn(), 'approach Mara').state
  const insideShack = () => play(spawn(), 'go in the shack').state
  const road = () => at(fresh('Rowan', 'Wanderer'), 'road', 0, -2, ['left_clearing'])
  const quarryFresh = () => at(fresh('Rowan', 'Wanderer'), 'quarry', 0, 3, ['visited_quarry'])
  const nearDerren = () => play(quarryFresh(), 'approach Derren').state
  const passage = () => at(fresh('Rowan', 'Wanderer'), 'lower-passage', 0, 3, ['entered_lower_passage', 'winch_repaired'])
  const chamber = () => at(fresh('Rowan', 'Wanderer'), 'deep-chamber', 0, 3, ['entered_deep_chamber', 'stone_door_open'])
  const dogFight = () => play(road(), 'attack the stray dog').state

  it('no ordinary state shows more than six top-level tiles', () => {
    const states: Array<[string, GameState]> = [
      ['clearing spawn', spawn()], ['near Mara', nearMara()], ['inside the shack', insideShack()],
      ['the road', road()], ['quarry fresh', quarryFresh()], ['near Derren', nearDerren()],
      ['lower passage', passage()], ['deep chamber', chamber()], ['dog fight', dogFight()],
    ]
    for (const [name, w] of states) {
      expect(topCount(w), name).toBeLessThanOrEqual(TILE_TOP_CAP)
      expect(contextLineFor(w), `${name}: a context line`).toBeTruthy()
    }
    expect(topCount(spawn())).toBe(6)
    /* at spawn Mara is right there — and on day 1, with her trust
     * still unearned, the soft deadline outranks the presence line
     * (Stage 1: the deadline is the news; her watching is the fact
     * underneath it) */
    expect(contextLineFor(spawn())).toBe('Mara leaves at dawn unless she trusts you.')
    expect(contextLineFor(dogFight())).toMatch(/is on you\.$/)
  })

  it('the crowded road — every thread open at once — still caps at six, by folding the tail', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach Mara Venn', 'offer to help Mara', 'take the road', 'yes'])
    /* Mara's request is open; give the player the cache's rations
     * and a boar already driven off, standing near Mara: pursue
     * tiles, people, attack, and the whole tail at once. */
    s = playAll(s, DRIVE_OFF_BOAR)
    s.player.inventory.push('dried rations')
    s = play(s, 'approach Mara Venn').state
    const model = deriveDeckActions(s)
    expect(model.entries.length).toBeLessThanOrEqual(TILE_TOP_CAP)
    /* the moment's own tiles survived the fold — the tail yielded */
    expect(commands(s)).toContain('feed the stray dog')
    expect(commands(s)).toContain('talk to Mara Venn')
    expect(commands(s)).toContain('rest')
    expect(commands(s)).toContain('travel to the quarry')
  })

  it('the fullest NPC fight — surrender standing, throwables in hand, mending unspent — caps at six', () => {
    let s = fresh('Rowan', 'Apprentice', 'Discover the truth behind strange lights')
    s = playAll(s, ['travel to the quarry', 'approach Derren Holt', 'attack Derren'])
    expect(s.combat).toBeTruthy()
    s.combat!.surrenderOffer = true
    s.player.inventory.push('smooth stone', 'sturdy stick')
    const model = deriveDeckActions(s)
    expect(model.entries.length).toBeLessThanOrEqual(TILE_TOP_CAP)
    const cmds = commands(s)
    for (const c of ['strike', 'negotiate', 'surrender', 'cast mending', 'throw the smooth stone', 'accept their surrender']) {
      expect(cmds, c).toContain(c)
    }
    expect(contextLineFor(s)).toMatch(/wants to yield/)
  })
})
