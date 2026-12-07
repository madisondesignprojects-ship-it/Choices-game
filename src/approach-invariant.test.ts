/**
 * THE APPROACH INVARIANT + THE TYPED-ERA PURGE.
 *
 * Jacob's live bug (2026-12-06): "After telling Mara her brother
 * Tomas's note, and moving away, I couldn't any longer find any
 * way to approach her, and it even gave me the old 'type approach
 * Mara' prompt. That should be way gone. The approach button
 * shouldn't disappear either I feel."
 *
 * Two guarantees are pinned here:
 *
 * 1. APPROACH NEVER DISAPPEARS. For every NPC, after EVERY beat
 *    the game can play with them (reports, gifts, threats,
 *    apologies, confrontations, refusals), a player standing out
 *    of range in their scene is offered their Approach — and
 *    following it puts their Talk back on the table. The sweep
 *    below plays each beat for real and then walks away.
 *    (Modal states are the deck's own exceptions, by design: a
 *    pending question owns the box until answered, and inside the
 *    shack the way back to people is the Leave tile. Neither is a
 *    beat state, and neither is swept here.)
 *
 * 2. NO TYPED-ERA INSTRUCTIONS. Typing was retired; the game is
 *    buttons only. The refusal Jacob saw quoted a command at him —
 *    tooFarMessage ended: (try "approach Mara Venn") — and the
 *    default refusal prompt told him to "Describe one action".
 *    Every suggestion-style string of that family is rewritten to
 *    name the actual button, and this file scans the shipped
 *    sources plus a battery of real refusals so the family can
 *    never come back.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deriveDeckActions, type DeckAction, type DeckEntry } from './deck'
import { INTERACTION_RADIUS, advanceWorldTime, createWorld, resolveScenario, type GameState } from './engine'

const play = (s: GameState, command: string) => resolveScenario(command, structuredClone(s))
const playAll = (s: GameState, commands: string[]): GameState => {
  let state = s
  for (const c of commands) state = play(state, c).state
  return state
}
/* App-style play: the live game advances the world clock after
 * every accepted command (5 minutes, 45 for travel, 120 for rest),
 * which is what moves NPCs through their schedules while you play. */
const appPlay = (s: GameState, command: string) => {
  const result = resolveScenario(command, structuredClone(s))
  let state = result.state
  if (result.accepted) {
    const minutes = /rest|sleep|catch my breath/i.test(command) ? 120 : /leave|head|travel|walk|go to|follow|take the road/i.test(command) ? 45 : 5
    state = advanceWorldTime(result.state, minutes)
  }
  return { ...result, state }
}
const appPlayAll = (s: GameState, commands: string[]): GameState => {
  let state = s
  for (const c of commands) state = appPlay(state, c).state
  return state
}
/* Stage 1: the sweep pins the ORDINARY deck after every beat — the
 * 3-tile cold open is not a beat state, so every starting world
 * here carries opening_done (the opening deck itself is covered
 * by chapter-opening.test.ts). */
const fresh = (name = 'Rowan', background = 'Wanderer', motivation = 'Find my own path') => {
  const w = createWorld(name, background, motivation)
  w.flags.push('opening_done')
  return w
}
const offered = (world: GameState): DeckAction[] => {
  const flatten = (entries: DeckEntry[]): DeckAction[] =>
    entries.flatMap(e => (e.kind === 'group' ? e.children : [e]))
  const model = deriveDeckActions(world)
  return [...(model.pending ?? []), ...flatten(model.entries)]
}
const commands = (world: GameState): string[] => offered(world).map(a => a.command)
const npcOf = (s: GameState, id: string) => s.npcs.find(n => n.id === id)!
const distTo = (s: GameState, id: string) => {
  const npc = npcOf(s, id)
  return Math.hypot(s.player.x - npc.x, s.player.z - npc.z)
}

/* The typed-era family: a refusal may state a fact and name a
 * button; it may never quote a command to try, nor tell the
 * player to describe or type. */
const LEGACY = [
  /\(try\s*["“]/i,
  /\btry\s*["“][a-z]/i,
  /Describe (what|how|which|one)\b/i,
  /describe what you/i,
  /\btype\s*["“]/i,
  /Try one clear attempt/i,
  /enter the command/i,
]
const expectClean = (text: string) => {
  for (const pattern of LEGACY) expect(text).not.toMatch(pattern)
}

/* ------------------------------------------------------------------ */
/* Jacob's exact sequence                                              */
/* ------------------------------------------------------------------ */

const TO_THE_NOTE = [
  'travel to the quarry',
  'approach the strange light', 'study the strange light',
  'approach Derren Holt', 'ask Derren about the winch',
  'approach the winch', 'repair the winch', 'yes',
  'approach the scratched writing', 'read the scratched writing',
  'go back up', 'take the road', 'approach Mara Venn',
]

describe('Jacob\u2019s exact sequence: tell Mara the note, move away, come back', () => {
  const toldState = () => {
    let s = appPlayAll(createWorld('Rowan', 'Wanderer'), TO_THE_NOTE)
    expect(s.flags).toContain('found_tomas_note')
    const told = appPlay(s, 'tell Mara about the note')
    expect(told.state.flags).toContain('told_mara_note')
    return told.state
  }

  it.each([
    ['approach the milestone'],
    ['approach Old Bramble'],
    ['approach the shack'],
  ])('moving away via "%s" still leaves an Approach to Mara — and it works', (move) => {
    const away = appPlay(toldState(), move).state
    expect(distTo(away, 'mara-venn')).toBeGreaterThan(INTERACTION_RADIUS['mara-venn'])
    expect(commands(away)).toContain('approach Mara Venn')
    const back = appPlay(away, 'approach Mara Venn').state
    expect(distTo(back, 'mara-venn')).toBeLessThanOrEqual(INTERACTION_RADIUS['mara-venn'])
    expect(commands(back)).toContain('talk to Mara Venn')
  })

  it('leaving the scene entirely and returning still leaves an Approach to Mara', () => {
    let s = appPlay(toldState(), 'travel to the quarry').state
    expect(commands(s)).not.toContain('approach Mara Venn') // she is genuinely elsewhere
    s = appPlay(s, 'take the road').state
    /* Coming back with a foothold earns her interruption — she
     * seeks you out (the talks-back event). Answer her, and the
     * ordinary deck, Approach included, is what remains. */
    if (s.pendingAction) s = appPlay(s, 'yes').state
    expect(distTo(s, 'mara-venn')).toBeGreaterThan(INTERACTION_RADIUS['mara-venn'])
    expect(commands(s)).toContain('approach Mara Venn')
  })

  it('the too-far refusal she gives from range names the Approach button — and nothing typed', () => {
    const away = appPlay(toldState(), 'approach the milestone').state
    const refused = play(away, 'talk to Mara Venn')
    expect(refused.accepted).toBe(false)
    expect(refused.message).toMatch(/Mara Venn is too far away to hear you/)
    expect(refused.message).toMatch(/The Approach button will take you to Mara Venn/)
    expectClean(refused.message)
    expectClean(refused.prompt)
  })
})

/* ------------------------------------------------------------------ */
/* The beat sweep                                                      */
/* ------------------------------------------------------------------ */

type Beat = {
  name: string
  world?: () => GameState
  setup: string[]
  npcId: string
  npcName: string
  /** A real command that walks the player away from the NPC. */
  moveAway: string
  /** In-range expectation when the NPC will not simply talk
   * (Derren with his back turned offers only the apology). */
  inRangeCommand?: string
}

const MARA_BASE = ['approach Mara Venn']
const QUARRY_BASE = ['travel to the quarry', 'approach Derren Holt']
const BEATS: Beat[] = [
  /* Mara */
  { name: 'Mara: first meeting', setup: [...MARA_BASE, 'talk to Mara Venn'], npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone' },
  { name: 'Mara: offered help', setup: [...MARA_BASE, 'offer to help Mara'], npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone' },
  { name: 'Mara: brother lead', setup: [...MARA_BASE, 'ask Mara about her brother'], npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach Old Bramble' },
  {
    name: 'Mara: scarf returned', npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone',
    setup: [...MARA_BASE, 'offer to help Mara', 'travel to the quarry', 'approach the blue scarf', 'take the blue scarf', 'take the road', 'approach Mara Venn', 'give the blue scarf to Mara'],
  },
  {
    name: 'Mara: milestone reported', npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach Old Bramble',
    setup: [...MARA_BASE, 'offer to help Mara', 'take the road', 'yes', 'approach the milestone', 'investigate the milestone', 'approach Mara Venn', 'tell Mara about the milestone'],
  },
  {
    name: 'Mara: Tomas\u2019s note reported', npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone',
    setup: [...TO_THE_NOTE, 'tell Mara about the note'],
  },
  {
    name: 'Mara: lower-passage lead trusted', npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone',
    setup: [...MARA_BASE, 'offer to help Mara', 'travel to the quarry', 'approach the blue scarf', 'take the blue scarf', 'take the road', 'approach Mara Venn', 'give the blue scarf to Mara', 'talk to Mara Venn'],
  },
  { name: 'Mara: threatened', setup: [...MARA_BASE, 'threaten Mara'], npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone' },
  { name: 'Mara: apologized to', setup: [...MARA_BASE, 'threaten Mara', 'apologize to Mara'], npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach Old Bramble' },
  {
    name: 'Mara: request accepted', npcId: 'mara-venn', npcName: 'Mara Venn', moveAway: 'approach the milestone',
    setup: [...MARA_BASE, 'offer to help Mara', 'take the road', 'yes'],
  },
  /* Derren */
  { name: 'Derren: first meeting', setup: [...QUARRY_BASE, 'talk to Derren Holt'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf' },
  { name: 'Derren: Tomas clue', setup: [...QUARRY_BASE, 'ask Derren about Tomas'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf' },
  { name: 'Derren: lights explained', setup: [...QUARRY_BASE, 'ask Derren about the lights'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the strange light' },
  { name: 'Derren: winch hint', setup: [...QUARRY_BASE, 'ask Derren about the winch'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf' },
  { name: 'Derren: offered help', setup: [...QUARRY_BASE, 'offer to help Derren'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf' },
  {
    name: 'Derren: threatened (his back is turned)', setup: [...QUARRY_BASE, 'threaten Derren'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf',
    inRangeCommand: 'apologize to Derren',
  },
  {
    name: 'Derren: apologized to', setup: [...QUARRY_BASE, 'threaten Derren', 'apologize to Derren'], npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf',
  },
  {
    name: 'Derren: debt named', npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf',
    world: () => fresh('Rowan', 'Wanderer', 'Pay an old debt'),
    setup: ['examine my debt marker', 'travel to the quarry', 'approach Derren Holt', 'ask Derren about the debt marker'],
  },
  {
    name: 'Derren: debt paid', npcId: 'derren-holt', npcName: 'Derren Holt', moveAway: 'approach the blue scarf',
    world: () => fresh('Rowan', 'Wanderer', 'Pay an old debt'),
    setup: ['examine my debt marker', 'travel to the quarry', 'approach Derren Holt', 'ask Derren about the debt marker', 'give the debt marker to Derren'],
  },
  /* Bramble */
  { name: 'Bramble: first meeting', setup: ['approach Old Bramble', 'talk to Old Bramble'], npcId: 'old-bramble', npcName: 'Old Bramble', moveAway: 'approach the shack' },
  { name: 'Bramble: drag marks told', setup: ['approach Old Bramble', 'ask Old Bramble about the road'], npcId: 'old-bramble', npcName: 'Old Bramble', moveAway: 'approach the shack' },
  { name: 'Bramble: quarry gossip', setup: ['approach Old Bramble', 'ask Old Bramble about the quarry'], npcId: 'old-bramble', npcName: 'Old Bramble', moveAway: 'approach the milestone' },
  {
    name: 'Bramble: cache rumor trusted', npcId: 'old-bramble', npcName: 'Old Bramble', moveAway: 'approach the shack',
    setup: ['approach Old Bramble', 'ask Old Bramble about the road', 'talk to Old Bramble'],
  },
  {
    name: 'Bramble: portrait shown', npcId: 'old-bramble', npcName: 'Old Bramble', moveAway: 'approach the shack',
    world: () => fresh('Rowan', 'Wanderer', 'Find someone I lost'),
    setup: ['examine my creased family portrait', 'approach Old Bramble', 'show the portrait to Old Bramble'],
  },
]

describe('the beat sweep: after every beat, the way back to the person exists', () => {
  for (const beat of BEATS) {
    it(beat.name, () => {
      let s = playAll(beat.world?.() ?? fresh('Rowan', 'Wanderer'), beat.setup)
      expect(npcOf(s, beat.npcId).alive).not.toBe(false)
      const away = play(s, beat.moveAway)
      expect(away.accepted, `move-away "${beat.moveAway}" after ${beat.name}`).toBe(true)
      s = away.state
      expect(distTo(s, beat.npcId), `${beat.name}: the move-away must actually leave talk range`).toBeGreaterThan(INTERACTION_RADIUS[beat.npcId])
      expect(commands(s), `${beat.name}: Approach must be offered from range`).toContain(`approach ${beat.npcName}`)
      const back = play(s, `approach ${beat.npcName}`)
      expect(back.accepted).toBe(true)
      s = back.state
      expect(distTo(s, beat.npcId)).toBeLessThanOrEqual(INTERACTION_RADIUS[beat.npcId])
      expect(commands(s), `${beat.name}: talk (or its standing-gated form) must be offered in range`)
        .toContain(beat.inRangeCommand ?? `talk to ${beat.npcName}`)
    })
  }

  it('Mara, refused and gone alone: the next day she is still approachable, and colder', () => {
    let s = playAll(fresh('Rowan', 'Wanderer'), ['approach Mara Venn', 'offer to help Mara', 'go in the shack'])
    expect(s.pendingAction?.command).toBe("take up Mara's request")
    s = play(s, 'no').state
    expect(s.flags).toContain('mara_refused_request')
    s = play(s, 'go out').state
    s = advanceWorldTime(s, 720)
    const back = play(s, 'look around')
    s = back.state
    expect(s.flags).toContain('mara_went_alone')
    s = play(s, 'approach the milestone').state
    expect(distTo(s, 'mara-venn')).toBeGreaterThan(INTERACTION_RADIUS['mara-venn'])
    expect(commands(s)).toContain('approach Mara Venn')
    s = playAll(s, ['approach Mara Venn', 'talk to Mara Venn'])
    const cold = play(s, 'talk to Mara Venn')
    expect(cold.message).toMatch(/exactly as informative as your help/)
  })

  it('Derren, confronted and refused: at his quarry he is still approachable', () => {
    let s = playAll(fresh('Rowan', 'Wanderer'), [
      'travel to the quarry', 'approach the strange light', 'study the strange light',
      'approach Derren Holt', 'ask Derren about the winch', 'approach the winch', 'repair the winch', 'yes',
      'approach the stone door', 'insert the orange glass fragment into the stone door', 'step through the door',
      'approach the altar', 'take the tablet', 'go back', 'go back up', 'take the road',
    ])
    expect(s.pendingAction?.command).toBe('show Derren the tablet')
    s = play(s, 'no').state
    expect(s.flags).toContain('derren_confronted_refused')
    s = playAll(s, ['travel to the quarry', 'approach the blue scarf'])
    expect(distTo(s, 'derren-holt')).toBeGreaterThan(INTERACTION_RADIUS['derren-holt'])
    expect(commands(s)).toContain('approach Derren Holt')
  })

  it('Derren, confronted and answered honestly: still approachable', () => {
    let s = playAll(fresh('Rowan', 'Wanderer'), [
      'travel to the quarry', 'approach the strange light', 'study the strange light',
      'approach Derren Holt', 'ask Derren about the winch', 'approach the winch', 'repair the winch', 'yes',
      'approach the stone door', 'insert the orange glass fragment into the stone door', 'step through the door',
      'approach the altar', 'take the tablet', 'go back', 'go back up', 'take the road', 'yes',
    ])
    expect(s.flags).toContain('derren_confronted_truth')
    s = playAll(s, ['travel to the quarry', 'approach the blue scarf'])
    expect(commands(s)).toContain('approach Derren Holt')
  })
})

/* ------------------------------------------------------------------ */
/* The typed-era purge                                                 */
/* ------------------------------------------------------------------ */

describe('the typed-era purge: no user-facing string tells the player to type, try a quoted command, or describe', () => {
  it('the shipped sources carry none of the family', () => {
    for (const file of ['src/engine.ts', 'src/deck.ts', 'src/App.tsx']) {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      expectClean(source)
    }
  })

  it('real refusals speak button-era — a battery of them', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const refusals: Array<[string, GameState, RegExp]> = [
      ['talk to Mara Venn', world, /The Approach button will take you to Mara Venn/],
      ['talk to Derren Holt', world, /Travel to the quarry first/],
      ['attack Derren Holt', world, /Travel to the quarry first/],
      ['approach Derren Holt', world, /Travel to the quarry first/],
      ['approach the wardrobe', world, /The Approach buttons name everyone/],
      ['flibberty gibbet', world, /buttons below are the whole of what you can do/],
      ['I use', world, /buttons below name everything you can act on/],
    ]
    for (const [command, state, expected] of refusals) {
      const result = play(state, command)
      expect(result.accepted, `"${command}" should be refused`).toBe(false)
      expect(result.message).toMatch(expected)
      expectClean(result.message)
      expectClean(result.prompt)
    }
  })

  it('combat refusals name the Position box, not a command to type', () => {
    let s = play(createWorld('Rowan', 'Wanderer'), 'take the road').state
    s = play(s, 'approach the boar').state
    expect(s.combat).not.toBeNull()
    /* step back out of striking range (the boar winds up rather
     * than closing), then swing at air: the refusal must point at
     * the Position box, not quote a command to type */
    s = play(s, 'retreat').state
    expect(s.combat).not.toBeNull()
    const strike = play(s, 'strike the boar')
    expect(strike.accepted).toBe(false)
    expect(strike.message).toMatch(/Close the Distance is in the Position box/)
    expectClean(strike.message)
    const shield = play(s, 'block with my shield')
    expect(shield.accepted).toBe(false)
    expect(shield.message).toMatch(/Defend is in the Position box/)
    expectClean(shield.message)
  })

  it('the winch and the writing refuse with the Approach button named', () => {
    const quarry = play(createWorld('Rowan', 'Wanderer'), 'travel to the quarry').state
    const winch = play(quarry, 'repair the winch')
    expect(winch.accepted).toBe(false)
    expect(winch.message).toMatch(/The Approach button will take you to The old winch/)
    expectClean(winch.message)
    const passage = playAll(fresh('Rowan', 'Wanderer'), [
      'travel to the quarry', 'approach Derren Holt', 'ask Derren about the winch',
      'approach the winch', 'repair the winch', 'yes',
    ])
    /* stand at the passage entrance, far from the writing */
    const writing = play(passage, 'read the scratched writing')
    expect(writing.accepted).toBe(false)
    expect(writing.message).toMatch(/The Approach button will take you to The scratched writing/)
    expectClean(writing.message)
  })
})
