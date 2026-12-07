/** The chapter card: where the story stands, derived live from the
 * world (Stage 1). No stored card, no invented state — every line
 * is read off flags, the journal, and the NPCs as they stand, so
 * the card can never disagree with the game. Chapter 1 is the
 * opening: what changed is the opening itself (the three verbs,
 * the flare, Mara's dawn), and the Chapter 2 hook appears ONLY
 * once found_ancient_tablet exists — the tablet maps passages
 * beyond the quarry, and until it is found there is nothing to
 * promise. */
import { goalLineFor, type GameState } from './engine'

export type ChapterNpcLine = { id: string; name: string; activity: string; gone: boolean }
export type ChapterCard = {
  chapter: number
  goalLine: string
  day: number
  time: string
  place: string
  npcs: ChapterNpcLine[]
  openThreads: number
  changed: string[]
  chapterTwoHook: string | null
}

const OPENING_FLAGS = ['opening_talked_bramble', 'opening_looked_road', 'opening_walked_road'] as const

export function chapterCardFor(world: GameState): ChapterCard {
  const goalLine = goalLineFor(world.player.motivation)
  const has = (flag: string) => world.flags.includes(flag)
  const changed: string[] = [`You woke in the clearing with a single goal: ${goalLine}.`]
  if (OPENING_FLAGS.every(f => has(f))) changed.push('The opening is behind you — Bramble spoken to, the road looked at, the road walked.')
  else if (has('opening_done')) changed.push('You left the clearing, and the opening, behind you.')
  if (has('quarry_light_flared')) changed.push('An orange light flared over the quarry ridge at dusk, then died.')
  if (has('mara_stayed')) changed.push('Mara stayed. Dawn came and she was still watching the road.')
  if (has('mara_left_at_dawn')) changed.push('Mara left at dawn. The road is colder for it.')
  const npcs: ChapterNpcLine[] = ['mara-venn', 'derren-holt', 'old-bramble'].map(id => {
    const npc = world.npcs.find(n => n.id === id)
    return { id, name: npc?.name ?? id, activity: npc?.gone ? 'gone from the road' : npc?.activity ?? 'elsewhere', gone: !!npc?.gone }
  })
  return {
    chapter: world.chapter,
    goalLine,
    day: world.day,
    time: world.time,
    place: world.player.location,
    npcs,
    openThreads: world.journal.filter(e => (e.category === 'lead' || e.category === 'commitment') && (e.status === 'open' || e.status === 'confirmed')).length,
    changed,
    chapterTwoHook: has('found_ancient_tablet') ? 'The tablet maps underground passages extending far beyond the quarry.' : null,
  }
}
