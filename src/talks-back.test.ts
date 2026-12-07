/**
 * THE WORLD TALKS BACK — the fun redesign round, verified the way
 * Jacob insists on: by PLAYING. Every test below reaches its beat
 * through real commands resolved by the engine (the same strings
 * the deck's buttons dispatch), never by writing the beat's own
 * flags into state. Position placement follows this suite's
 * established style where a fight needs a starting square.
 *
 * Coverage, by the round's five items:
 *  1. Interruptions — Mara seeks you out (accept AND refuse),
 *     Derren comes up from the quarry (truth AND refusal), the
 *     stray dog begins shadowing (fed, and fought-and-fled).
 *  2. Memory — Mara, Derren, Bramble and the narrator-stone each
 *     remark on a deed the player actually did.
 *  3. Motivation threads — all five motivations: trace, lead,
 *     payoff.
 *  4. Mystery drip — the second fragment in the boar's wallow; the
 *     inscription reading in stages (door runes at stage 0 and 1,
 *     the tablet at stages 1 and 2, the honest scratched-out end).
 *  5. Fast consequences — refuse Mara and she goes herself (the
 *     cache is gone, her greeting is cold); refuse Derren and the
 *     winch is re-jammed by his hand; feed the stray and it stops
 *     lunging and starts following.
 */
import { describe, expect, it } from 'vitest'
import { deriveDeckActions, type DeckAction, type DeckEntry } from './deck'
import { advanceWorldTime, createWorld, migrateWorldState, resolveScenario, type GameState } from './engine'
import { collectActors } from './scene'

const play = (s: GameState, command: string) => resolveScenario(command, structuredClone(s))
const playAll = (s: GameState, commands: string[]): GameState => {
  let state = s
  for (const c of commands) state = play(state, c).state
  return state
}
const labels = (world: GameState): string[] => {
  const flatten = (entries: DeckEntry[]): DeckAction[] =>
    entries.flatMap(e => (e.kind === 'group' ? e.children : [e]))
  const model = deriveDeckActions(world)
  return [...(model.pending ?? []), ...flatten(model.entries)].map(a => a.label)
}
const journalEntry = (s: GameState, id: string) => s.journal.find(e => e.id === id)
const standing = (s: GameState, id: string) => s.factions.find(f => f.id === id)?.standing
/* Stage 1: these beats are played past the opening — every starting
 * world here carries opening_done, so the 3-tile gate never stands
 * between the test and the beat (the opening deck itself is covered
 * by chapter-opening.test.ts). The legacy-save test below keeps its
 * true pre-stage save and does not use this helper. */
const fresh = (name = 'Rowan', background = 'Wanderer', motivation = 'Find my own path') => {
  const w = createWorld(name, background, motivation)
  w.flags.push('opening_done')
  return w
}

/* The real path down to the tablet, exactly as a player walks it
 * (the same route descent.test.tsx proves). */
const TO_TABLET = [
  'travel to the quarry',
  'approach the strange light', 'study the strange light',
  'approach Derren Holt', 'ask Derren about the winch',
  'approach the winch', 'repair the winch', 'yes',
  'approach the stone door', 'insert the orange glass fragment into the stone door', 'step through the door',
  'approach the altar', 'take the tablet',
]
/* Drive the boar off its ground: it telegraphs, you dodge, and
 * three honest strikes convince it. Leaves it fled for the day. */
const DRIVE_OFF_BOAR = ['approach the boar', 'dodge', 'strike the boar', 'strike the boar', 'strike the boar']

describe('1a. Mara seeks you out', () => {
  it('arrives with her request once you have helped her — and accepting plays through to the milestone and back', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach Mara Venn', 'offer to help Mara'])
    expect(s.flags).toContain('mara_helped')
    /* She does not ask while you are standing in front of her —
     * she comes looking for you when you move on. */
    const arrival = play(s, 'take the road')
    s = arrival.state
    expect(arrival.message).toMatch(/coming up the track toward you/)
    expect(s.pendingAction?.command).toBe("take up Mara's request")
    expect(labels(s)).toContain("Yes — taking up Mara's request")

    const accepted = play(s, 'yes')
    s = accepted.state
    expect(s.flags).toContain('mara_request_accepted')
    expect(journalEntry(s, 'commitment-mara-request')?.status).toBe('open')
    expect(journalEntry(s, 'lead-milestone')?.status).toBe('open')

    s = playAll(s, ['approach the milestone', 'investigate the milestone'])
    expect(s.flags).toContain('found_milestone_mark')
    expect(s.player.inventory).toContain('dried rations')
    expect(journalEntry(s, 'discovery-keepers-cache')).toBeTruthy()

    const report = playAll(s, ['approach Mara Venn'])
    const told = play(report, 'tell Mara about the milestone')
    expect(told.message).toMatch(/carved his initials/)
    expect(told.state.flags).toContain('told_mara_milestone')
    expect(journalEntry(told.state, 'commitment-mara-request')?.status).toBe('resolved')
    expect(standing(told.state, 'roadfolk')).toBeGreaterThanOrEqual(2)
  })

  it('refuse her, and the next day she has gone herself: the cache is dug out and her greeting is cold', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach Mara Venn', 'offer to help Mara', 'go in the shack'])
    expect(s.pendingAction?.command).toBe("take up Mara's request")
    const refused = play(s, 'no')
    s = refused.state
    expect(refused.message).toMatch(/I'll go myself/)
    expect(s.flags).toContain('mara_refused_request')

    s = play(s, 'go out').state
    s = advanceWorldTime(s, 720) // the night passes; day 2
    expect(s.day).toBe(2)
    const back = play(s, 'look around')
    s = back.state
    expect(back.message).toMatch(/bandage around one hand/)
    expect(s.flags).toContain('mara_went_alone')

    s = playAll(s, ['approach the milestone'])
    const dug = play(s, 'investigate the milestone')
    expect(dug.message).toMatch(/already been at it/)
    expect(dug.state.player.inventory).not.toContain('dried rations')

    s = playAll(s, ['approach Mara Venn', 'talk to Mara Venn'])
    const cold = play(s, 'talk to Mara Venn')
    expect(cold.message).toMatch(/exactly as informative as your help/)
  })
})

describe('1c + 5. Derren comes up from the quarry', () => {
  it('truth: show him the tablet and he stands down — and the winch stays free', () => {
    let s = fresh('Rowan', 'Wanderer', 'Find someone I lost')
    s = playAll(s, TO_TABLET)
    expect(s.flags).toContain('found_ancient_tablet')
    s = playAll(s, ['go back', 'go back up'])
    const arrival = play(s, 'take the road')
    s = arrival.state
    expect(arrival.message).toMatch(/I went down/)
    expect(s.pendingAction?.command).toBe('show Derren the tablet')

    const shown = play(s, 'yes')
    s = shown.state
    expect(shown.message).toMatch(/It's a census/)
    expect(s.flags).toContain('derren_confronted_truth')
    expect(standing(s, 'quarry-keepers')).toBe(1)
    expect(s.flags).toContain('winch_repaired')
    expect(journalEntry(s, 'discovery-derren-truth')).toBeTruthy()
  })

  it('refusal: he marks you, and the winch is re-jammed by his hand when you return', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, TO_TABLET)
    s = playAll(s, ['go back', 'go back up', 'take the road'])
    expect(s.pendingAction?.command).toBe('show Derren the tablet')
    const refused = play(s, 'no')
    s = refused.state
    expect(refused.message).toMatch(/A keeper keeps/)
    expect(s.flags).toContain('derren_confronted_refused')
    expect(standing(s, 'quarry-keepers')).toBe(-1)
    expect(s.flags).not.toContain('winch_repaired')
    expect(s.flags).toContain('derren_rejammed')

    s = playAll(s, ['travel to the quarry', 'approach the winch'])
    const seen = play(s, 'examine the winch')
    expect(seen.message).toMatch(/Fresh tool marks/)
    const repaired = play(s, 'repair the winch')
    expect(repaired.message).toMatch(/placed to be found/)
    expect(repaired.state.flags).toContain('winch_repaired')
  })
})

describe('1b + 5. The stray dog begins shadowing', () => {
  it('feed it from the keepers\u2019 rations and it follows — and no longer lunges', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, ['approach the milestone', 'investigate the milestone'])
    expect(s.player.inventory).toContain('dried rations')
    s = play(s, 'take the road').state
    expect(labels(s)).toContain('Feed the Stray Dog')
    const fed = play(s, 'feed the stray dog')
    s = fed.state
    expect(fed.message).toMatch(/ancient treaty distance/)
    expect(s.flags).toContain('fed_road_dog')
    expect(s.player.inventory).not.toContain('dried rations')
    /* feeding it IS the history that starts the shadowing */
    expect(s.flags).toContain('road_dog_shadowing')
    expect(journalEntry(s, 'discovery-stray-shadow')).toBeTruthy()

    const approach = play(s, 'approach the stray dog')
    expect(approach.state.combat).toBeNull()
    expect(approach.message).toMatch(/backs up two paces and sits/)

    /* and it is THERE, at the edge of the next place you go */
    const quarry = play(s, 'travel to the quarry')
    expect(quarry.message).toMatch(/stray dog is already here|Forty paces off/)
    expect(collectActors(quarry.state).some(a => a.id === 'road-dog')).toBe(true)
  })

  it('fight it and leave it unfinished — it fled — and it starts following anyway', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = play(s, 'take the road').state
    s = play(s, 'approach the stray dog').state
    expect(s.combat?.opponents[0].id).toBe('road-dog')
    s = play(s, 'strike').state
    const fled = play(s, 'strike')
    s = fled.state
    expect(s.combat).toBeNull()
    expect(s.flags).toContain('road_dog_fled')
    expect(s.flags).toContain('road_dog_shadowing')
  })
})

describe('2. Memory — the world talks back about what you did', () => {
  it('killing the boar is remarked on by the narrator, by Mara, and by Old Bramble', () => {
    /* The honest kill, played: the boar telegraphs its charge, a
     * dodge leaves it blown, and a strike into the opening takes
     * four off it. Retreat, and it winds up again. Three cycles —
     * the player is never touched. */
    let s = fresh('Rowan', 'Wanderer')
    s = play(s, 'take the road').state
    s = playAll(s, [
      'approach the boar', 'dodge', 'strike the boar',
      'retreat', 'dodge', 'strike the boar',
      'retreat', 'dodge',
    ])
    /* the narrator remarks on the deed in the very breath of it */
    const kill = play(s, 'strike the boar')
    s = kill.state
    expect(s.flags).toContain('track_boar_dead')
    expect(s.player.health).toBe(10)
    expect(kill.message).toMatch(/track east feels wider without the boar/)

    s = playAll(s, ['approach Mara Venn', 'talk to Mara Venn'])
    const mara = play(s, 'talk to Mara Venn')
    expect(mara.message).toMatch(/killed that boar/)

    s = playAll(mara.state, ['approach Old Bramble', 'talk to Old Bramble'])
    const bramble = play(s, 'talk to Old Bramble')
    expect(bramble.message).toMatch(/The boar's gone/)
  })

  it('killing the quarry dog is remembered by Derren — across a day, in his own greeting', () => {
    const world = fresh('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = 3.4
    world.player.z = -4.3
    let s = play(world, 'attack the feral dog').state
    s = play(s, 'strike').state
    const fled = play(s, 'strike') // wounded past bearing, it bolts for the day
    s = fled.state
    expect(s.flags).toContain('quarry_dog_fled')
    s = advanceWorldTime(s, 1440) // it comes back, still hurt
    const kill = play(s, 'attack the feral dog') // and the opening strike finishes it
    s = kill.state
    expect(s.flags).toContain('quarry_dog_dead')

    s = playAll(s, ['approach Derren Holt', 'talk to Derren Holt'])
    const greeting = play(s, 'talk to Derren Holt')
    expect(greeting.message).toMatch(/You killed it/)
  })

  it('Tomas\u2019s note, carried back to Mara, lands as news — not as a topic she repeats', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, TO_TABLET.slice(0, 8)) // down into the lower passage
    expect(s.scene).toBe('lower-passage')
    s = playAll(s, ['approach the scratched writing', 'read the scratched writing'])
    expect(s.flags).toContain('found_tomas_note')
    s = playAll(s, ['go back up', 'take the road', 'approach Mara Venn'])
    expect(labels(s)).toContain("Tell Her About Tomas's Note")
    const told = play(s, 'tell Mara about the note')
    expect(told.message).toMatch(/leave notes instead of goodbyes/)
    expect(told.state.flags).toContain('told_mara_note')
    expect(journalEntry(told.state, 'lead-tomas-venn')?.status).toBe('confirmed')
  })
})

describe('3. Your motivation comes back', () => {
  it('the lost one: portrait, a bush that remembers the face, and a name below', () => {
    let s = fresh('Rowan', 'Wanderer', 'Find someone I lost')
    const examined = play(s, 'examine my creased family portrait')
    s = examined.state
    expect(journalEntry(s, 'lead-motivation-lost')?.status).toBe('open')
    s = playAll(s, ['approach Old Bramble'])
    expect(labels(s)).toContain('Show the Portrait')
    const shown = play(s, 'show the portrait to Old Bramble')
    s = shown.state
    expect(shown.message).toMatch(/I knew that face/)
    expect(journalEntry(s, 'discovery-portrait-known')).toBeTruthy()

    /* the payoff waits at the end of the whole road: both
     * fragments, the tablet, and a name scratched below */
    s = playAll(s, TO_TABLET)
    s = playAll(s, ['go back', 'go back up', 'take the road', 'yes']) // Derren, answered honestly
    s = playAll(s, DRIVE_OFF_BOAR)
    expect(s.flags).toContain('track_boar_fled')
    s = play(s, 'search the boar\u2019s wallow').state
    expect(s.player.inventory).toContain('veined orange fragment')
    const read = play(s, 'read the ancient stone tablet')
    expect(read.message).toMatch(/WENT DEEPER/)
    expect(journalEntry(read.state, 'lead-motivation-lost')?.status).toBe('resolved')
    expect(journalEntry(read.state, 'discovery-a-name-below')).toBeTruthy()
  })

  it('the debt: the marker is named by the keeper, and settled into his pocket', () => {
    let s = fresh('Rowan', 'Wanderer', 'Pay an old debt')
    s = play(s, 'examine my debt marker').state
    expect(journalEntry(s, 'lead-motivation-debt')?.status).toBe('open')
    s = playAll(s, ['travel to the quarry', 'approach Derren Holt'])
    expect(labels(s)).toContain('Ask About the Debt Marker')
    const named = play(s, 'ask Derren about the debt marker')
    s = named.state
    expect(named.message).toMatch(/Factor's marker/)
    expect(s.flags).toContain('derren_named_debt')
    expect(labels(s)).toContain('Give Him the Debt Marker')
    const paid = play(s, 'give the debt marker to Derren')
    expect(paid.message).toMatch(/Company's square with you/)
    expect(paid.state.player.inventory).not.toContain('debt marker')
    expect(journalEntry(paid.state, 'lead-motivation-debt')?.status).toBe('resolved')
    expect(standing(paid.state, 'quarry-keepers')).toBe(1)
  })

  it('the letter: carried unopened, until it isn\u2019t', () => {
    let s = fresh('Rowan', 'Wanderer', 'Leave my old life behind')
    s = play(s, 'examine my sealed letter').state
    expect(journalEntry(s, 'lead-motivation-letter')?.status).toBe('open')
    expect(labels(s)).toContain('Open the Sealed Letter')
    const opened = play(s, 'open the sealed letter')
    expect(opened.message).toMatch(/It was invoicing you/)
    expect(journalEntry(opened.state, 'lead-motivation-letter')?.status).toBe('resolved')
    expect(journalEntry(opened.state, 'discovery-letter-read')).toBeTruthy()
  })

  it('no path at all: the lead is written at creation, and the road resolves it for you', () => {
    let s = fresh('Rowan', 'Wanderer') // Find my own path
    expect(journalEntry(s, 'lead-motivation-path')?.status).toBe('open')
    s = playAll(s, ['travel to the quarry', 'approach the blue scarf', 'take the blue scarf', 'take the road', 'approach Mara Venn'])
    const given = play(s, 'give the blue scarf to Mara')
    expect(given.state.flags).toContain('returned_scarf')
    expect(given.message).toMatch(/A path is just a reason that grew/)
    expect(journalEntry(given.state, 'lead-motivation-path')?.status).toBe('resolved')
    expect(journalEntry(given.state, 'discovery-a-path')).toBeTruthy()
  })

  it('a legacy pathless save regains its lead through migration, at the status its flags earned', () => {
    const legacy = JSON.parse(JSON.stringify(createWorld('Rowan', 'Wanderer'))) as GameState
    legacy.journal = legacy.journal.filter(e => e.id !== 'lead-motivation-path')
    delete legacy.eventState
    const migrated = migrateWorldState(legacy)
    expect(journalEntry(migrated, 'lead-motivation-path')?.status).toBe('open')
    expect(migrated.eventState).toEqual({})
  })
})

describe('4. Mystery drip — knowledge as progression', () => {
  it('the door runes refuse at stage 0 and sharpen at stage 1', () => {
    let s = fresh('Rowan', 'Wanderer')
    s = playAll(s, [
      'travel to the quarry', 'approach Derren Holt', 'ask Derren about the winch',
      'approach the winch', 'repair the winch', 'yes', 'approach the stone door',
    ])
    expect(s.player.inventory).not.toContain('orange glass fragment')
    const stage0 = play(s, 'examine the stone door')
    expect(stage0.message).toMatch(/worn smooth as river stones/)

    let s2 = fresh('Rowan', 'Wanderer')
    s2 = playAll(s2, TO_TABLET.slice(0, 8))
    s2 = playAll(s2, ['approach the stone door'])
    const stage1 = play(s2, 'examine the stone door')
    expect(stage1.message).toMatch(/WEAR — and TEETH/)
  })

  it('the tablet reads in stages: first lines with one fragment, most of it with two, the last line honestly gone', () => {
    let s = fresh('Rowan', 'Wanderer', 'Discover the truth behind strange lights')
    s = play(s, 'examine my field notebook').state
    expect(journalEntry(s, 'lead-motivation-lights')?.status).toBe('open')
    s = playAll(s, TO_TABLET)
    expect(labels(s)).toContain('Read the Ancient Tablet')
    const stage1 = play(s, 'read the ancient stone tablet')
    s = stage1.state
    expect(stage1.message).toMatch(/the sky broke politely/)
    expect(stage1.message).toMatch(/waiting for more of its own glass/)
    expect(journalEntry(s, 'discovery-inscription-1')).toBeTruthy()
    expect(journalEntry(s, 'discovery-inscription-2')).toBeFalsy()

    s = playAll(s, ['go back', 'go back up', 'take the road', 'yes']) // Derren, answered honestly
    s = playAll(s, DRIVE_OFF_BOAR)
    expect(labels(s)).toContain("Search the Boar's Wallow")
    s = play(s, 'search the boar\u2019s wallow').state
    expect(s.flags).toContain('found_second_fragment')
    const stage2 = play(s, 'read the ancient stone tablet')
    expect(stage2.message).toMatch(/They count what walks/)
    expect(stage2.message).toMatch(/scratched it out/)
    expect(journalEntry(stage2.state, 'discovery-inscription-2')).toBeTruthy()
    /* and the seeker's own thread lands with the reading */
    expect(stage2.message).toMatch(/already started answering them/)
    expect(journalEntry(stage2.state, 'lead-motivation-lights')?.status).toBe('resolved')
    expect(journalEntry(stage2.state, 'discovery-notebook-last-page')).toBeTruthy()
  })

  it('the wallow keeps its secret while the boar stands in it', () => {
    const world = fresh('Rowan', 'Wanderer')
    world.scene = 'road'
    world.player.x = 5.5
    world.player.z = -4.5 // at the wallow's edge, in the boar's ground
    const guarded = play(world, 'search the boar\u2019s wallow')
    expect(guarded.message).toMatch(/not sharing while it breathes/)
    expect(guarded.state.flags).not.toContain('found_second_fragment')
    expect(guarded.state.player.inventory).not.toContain('veined orange fragment')
  })
})
