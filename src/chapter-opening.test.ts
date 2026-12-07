/** Stage 1 (Wave 3): the chapter, the goal line, the 3-tile cold
 * open, the 18:30 pulse, and Mara's dawn deadline. Every assertion
 * here is about the new behaviour only — the rest of the suite
 * pins the world it lands in. */
import { describe, expect, it } from 'vitest'
import {
  advanceWorldTime, createWorld, goalLineFor, migrateWorldState,
  resolveScenario, type GameState,
} from './engine'
import { contextLineFor, deriveDeckActions, nextStepFor } from './deck'
import { chapterCardFor } from './chapter'

const play = (s: GameState, command: string) => resolveScenario(command, s)
const playAll = (s: GameState, commands: string[]) => commands.reduce((state, c) => play(state, c).state, s)
const labels = (s: GameState): string[] => {
  const out: string[] = []
  const walk = (entries: ReturnType<typeof deriveDeckActions>['entries']) => {
    for (const e of entries) {
      if (e.kind === 'group') walk(e.children)
      else out.push(e.label)
    }
  }
  walk(deriveDeckActions(s).entries)
  return out
}
const journalEntry = (s: GameState, id: string) => s.journal.find(e => e.id === id)

describe('Stage 1: the chapter', () => {
  it('a fresh world is chapter 1, and an old save migrates to chapter 1', () => {
    expect(createWorld('Rowan', 'Wanderer').chapter).toBe(1)
    expect(migrateWorldState({}).chapter).toBe(1)
    expect(migrateWorldState({ chapter: 3 }).chapter).toBe(3)
    const played = play(createWorld('Rowan', 'Wanderer', 'Find someone I lost'), 'take the road').state
    const migrated = migrateWorldState(JSON.parse(JSON.stringify(played)))
    expect(migrated.chapter).toBe(1)
    expect(migrated.player.motivation).toBe('Find someone I lost')
  })
})

describe('Stage 1: the goal line', () => {
  it('each motivation carries its own line, and an unknown one falls back to the pathless line', () => {
    expect(goalLineFor('Find someone I lost')).toBe('Find the one you lost')
    expect(goalLineFor('Pay an old debt')).toBe('Settle the old debt')
    expect(goalLineFor('Discover the truth behind strange lights')).toBe('Learn the truth of the lights')
    expect(goalLineFor('Leave my old life behind')).toBe('Leave your old life behind')
    expect(goalLineFor('Find my own path')).toBe('Find your own path')
    expect(goalLineFor('something else entirely')).toBe('Find your own path')
    expect(goalLineFor('')).toBe('Find your own path')
  })
})

describe('Stage 1: the 3-tile cold open', () => {
  it('a fresh game offers exactly three verbs — talk, look, walk', () => {
    const deck = deriveDeckActions(createWorld('Rowan', 'Wanderer'))
    expect(deck.entries).toHaveLength(3)
    expect(deck.entries.map(e => e.label)).toEqual(['Talk to Bramble', 'Look at the Road', 'Walk to the Road'])
    const walk = deck.entries[2]
    expect(walk.kind).toBe('walk')
    if (walk.kind !== 'group') {
      expect(walk.walkTo).toEqual({ x: 10.5, z: -2 })
      expect(walk.command).toBe('take the road')
      expect(walk.meta).toBe('MOVE · TAP TO WALK')
      expect(walk.color).toBe('move')
    }
  })

  it('each opening verb resolves, and the third opens the ordinary deck', () => {
    let s = createWorld('Rowan', 'Wanderer')
    const talked = play(s, 'approach old bramble and talk to old bramble')
    expect(talked.accepted).toBe(true)
    expect(talked.state.flags).toContain('opening_talked_bramble')
    expect(talked.state.flags).not.toContain('opening_done')
    expect(deriveDeckActions(talked.state).entries).toHaveLength(3)
    s = talked.state
    const looked = play(s, 'look at the road')
    expect(looked.accepted).toBe(true)
    expect(looked.state.flags).toContain('opening_looked_road')
    expect(looked.state.flags).not.toContain('opening_done')
    s = looked.state
    const walked = play(s, 'take the road')
    expect(walked.accepted).toBe(true)
    expect(walked.state.flags).toContain('opening_walked_road')
    expect(walked.state.flags).toContain('opening_done')
    expect(walked.state.scene).toBe('road')
    const deck = deriveDeckActions(walked.state)
    expect(deck.entries).toHaveLength(6)
    expect(labels(walked.state)).toContain('Enter the Shack')
  })

  it('leaving the clearing any other way opens the deck too — the beat can never trap the player', () => {
    const left = play(createWorld('Rowan', 'Wanderer'), 'travel to the quarry')
    expect(left.accepted).toBe(true)
    expect(left.state.scene).toBe('quarry')
    expect(left.state.flags).toContain('opening_done')
    const deck = deriveDeckActions(left.state)
    expect(deck.entries.map(e => e.label)).not.toContain('Walk to the Road')
  })

  it('an old save never gets the gate — not even a mid-game clearing save', () => {
    expect(migrateWorldState({}).flags).toContain('opening_done')
    const played = play(createWorld('Rowan', 'Wanderer'), 'approach old bramble and talk to old bramble').state
    const migrated = migrateWorldState(JSON.parse(JSON.stringify(played)))
    expect(migrated.flags).toContain('opening_done')
    const deck = deriveDeckActions(migrated)
    expect(deck.entries.map(e => e.label)).not.toContain('Walk to the Road')
    expect(deck.entries.map(e => e.label)).toContain('Enter the Shack')
    expect(deck.entries.length).toBeLessThanOrEqual(6)
  })
})

describe('Stage 1: the 18:30 pulse', () => {
  it('the flare fires at 30 minutes, not at 29, once only — and it is not the study', () => {
    expect(advanceWorldTime(createWorld('Rowan', 'Wanderer'), 29).flags).not.toContain('quarry_light_flared')
    const flared = advanceWorldTime(createWorld('Rowan', 'Wanderer'), 30)
    expect(flared.flags).toContain('quarry_light_flared')
    expect(flared.flags).not.toContain('studied_quarry_light')
    expect(flared.events[0].description).toBe('An orange light flares over the quarry ridge, then dies.')
    const again = advanceWorldTime(flared, 30)
    expect(again.events.filter(e => e.id === '1110-quarry-light')).toHaveLength(1)
  })

  it('the context line names the flare while it is fresh, then falls through to the deadline', () => {
    const flared = advanceWorldTime(createWorld('Rowan', 'Wanderer'), 30)
    expect(contextLineFor(flared)).toBe('An orange light flared over the quarry ridge. On the road, Mara watches the light too.')
    const faded = advanceWorldTime(createWorld('Rowan', 'Wanderer'), 60)
    expect(contextLineFor(faded)).toBe('Mara leaves at dawn unless she trusts you.')
  })
})

describe('Stage 1: Mara leaves at dawn', () => {
  it('she says so herself, on first meeting — and the LEADS entry opens with her', () => {
    const s = playAll(createWorld('Rowan', 'Wanderer'), ['approach Mara Venn', 'talk to Mara Venn'])
    expect(s.flags).toContain('mara_deadline_told')
    expect(s.flags).toContain('met_mara')
    const intro = resolveScenario('talk to Mara Venn', play(createWorld('Rowan', 'Wanderer'), 'approach Mara Venn').state)
    expect(intro.message).toMatch(/Dawn, I'm gone/)
    expect(journalEntry(s, 'lead-mara-deadline')?.status).toBe('open')
    expect(nextStepFor(s, journalEntry(s, 'lead-mara-deadline')!)).toBe('Next: earn her trust before dawn — help her, bring her word of Tomas, or return what was his.')
  })

  it('the context line telegraphs it on day 1, while her trust is still unearned', () => {
    expect(contextLineFor(createWorld('Rowan', 'Wanderer'))).toBe('Mara leaves at dawn unless she trusts you.')
  })

  it('with no trust earned, dawn of day 2 takes her — gone, untalkable, and announced once', () => {
    let s = playAll(createWorld('Rowan', 'Wanderer'), ['approach old bramble and talk to old bramble', 'look at the road', 'take the road'])
    s = advanceWorldTime(s, 720)
    expect(s.day).toBe(2)
    expect(s.time).toBe('06:00')
    expect(s.flags).toContain('mara_left_at_dawn')
    const mara = s.npcs.find(n => n.id === 'mara-venn')!
    expect(mara.gone).toBe(true)
    expect(mara.activity).toBe('gone from the road')
    expect(journalEntry(s, 'lead-mara-gone')?.status).toBe('resolved')
    expect(s.events.some(e => /Dawn came, and Mara Venn was gone/.test(e.description))).toBe(true)
    expect(labels(s)).not.toContain('Approach Mara Venn')
    expect(labels(s)).not.toContain('Talk to Mara')
    const announced = play(s, 'look around')
    expect(announced.message).toMatch(/Dawn came, and Mara Venn was gone from the road/)
    expect(announced.state.flags).not.toContain('mara_left_unannounced')
    const again = play(announced.state, 'look around')
    expect(again.message).not.toMatch(/Dawn came, and Mara Venn was gone from the road/)
    const refused = play(again.state, 'talk to Mara Venn')
    expect(refused.accepted).toBe(false)
    expect(refused.message).toMatch(/Mara is gone/)
  })

  it('meeting her is enough: trust 1 keeps her at dawn, and the lead resolves', () => {
    let s = playAll(createWorld('Rowan', 'Wanderer'), ['approach Mara Venn', 'talk to Mara Venn'])
    expect(s.npcs.find(n => n.id === 'mara-venn')!.trust).toBe(1)
    s = advanceWorldTime(s, 720)
    expect(s.flags).toContain('mara_stayed')
    expect(s.flags).not.toContain('mara_left_at_dawn')
    expect(s.npcs.find(n => n.id === 'mara-venn')!.gone).not.toBe(true)
    expect(journalEntry(s, 'lead-mara-deadline')?.status).toBe('resolved')
    expect(journalEntry(s, 'lead-mara-deadline')?.text).toMatch(/Mara stayed/)
  })

  it('helping her is enough too: trust 2 keeps her at dawn', () => {
    let s = playAll(createWorld('Rowan', 'Wanderer'), ['approach Mara Venn', 'offer to help Mara'])
    expect(s.npcs.find(n => n.id === 'mara-venn')!.trust).toBe(2)
    s = advanceWorldTime(s, 720)
    expect(s.flags).toContain('mara_stayed')
    expect(s.flags).not.toContain('mara_left_at_dawn')
  })

  it('migration restores the deadline lead for a day-1 save that met her and then lost her trust', () => {
    let s = playAll(createWorld('Rowan', 'Wanderer'), ['approach Mara Venn', 'talk to Mara Venn', 'threaten Mara'])
    expect(s.npcs.find(n => n.id === 'mara-venn')!.trust).toBe(-1)
    const stripped = JSON.parse(JSON.stringify(s))
    stripped.journal = stripped.journal.filter((e: { id: string }) => e.id !== 'lead-mara-deadline')
    const migrated = migrateWorldState(stripped)
    expect(journalEntry(migrated, 'lead-mara-deadline')?.status).toBe('open')
  })
})

describe('Stage 1: the chapter card', () => {
  it('chapter 1 stands as it is: goal, place, three NPCs, one open thread, no Chapter 2 hook', () => {
    const card = chapterCardFor(createWorld('Rowan', 'Wanderer'))
    expect(card.chapter).toBe(1)
    expect(card.goalLine).toBe('Find your own path')
    expect(card.day).toBe(1)
    expect(card.time).toBe('18:00')
    expect(card.place).toBe('The Old North Road')
    expect(card.npcs.map(n => `${n.name} — ${n.activity}`)).toEqual([
      'Mara Venn — watching the road',
      'Derren Holt — watching the quarry entrance',
      'Old Bramble — watching the clearing',
    ])
    expect(card.openThreads).toBe(1)
    expect(card.changed[0]).toContain('Find your own path')
    expect(card.chapterTwoHook).toBeNull()
  })

  it('the Chapter 2 hook appears only once the tablet exists', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.flags.push('found_ancient_tablet')
    expect(chapterCardFor(world).chapterTwoHook).toBe('The tablet maps underground passages extending far beyond the quarry.')
  })

  it('an old save renders its own chapter card, goal line from its motivation', () => {
    const played = play(createWorld('Rowan', 'Wanderer', 'Find someone I lost'), 'take the road').state
    const card = chapterCardFor(migrateWorldState(JSON.parse(JSON.stringify(played))))
    expect(card.chapter).toBe(1)
    expect(card.goalLine).toBe('Find the one you lost')
    expect(card.place).toBe('The Eastbound Track')
  })
})
