/**
 * The command deck's action derivation.
 *
 * ORGANIZING PRINCIPLE: the buttons are not a hand-picked shortlist.
 * This module is a pure function of world state that walks the same
 * truths the resolver walks — who is present (NPC_SCENES), how close
 * they are (INTERACTION_RADIUS), what can still be investigated
 * (INVESTIGABLES minus the investigated set), which creatures are
 * alive and in this scene, what the entry/exit machinery currently
 * allows, which scenes the travel handlers connect — and emits every
 * meaningful command the resolver would accept in that state. If the
 * resolver would accept a meaningful command here, a button (possibly
 * inside one expandable group, e.g. an NPC's name) can produce it.
 * Every button dispatches its command string through the normal
 * submit pipeline (resolveScenario), so validation, journal,
 * autosave, pending states, and sim-sync all live in one place.
 * The buttons are an input surface, not a second engine — and since
 * the typed line was retired, they are the ONLY input surface: this
 * derivation is the game's promise that everything a player needs
 * to do can be done by tapping, which is why the coverage battery
 * below resolves every offered command instead of sampling.
 *
 * Distance gates mirror the resolver's own: a Talk button appears
 * only inside the NPC's interaction radius (an Approach button takes
 * its place outside it), the winch's Repair button only within reach
 * of the winch and only once the player knows how it works, and so
 * on — a button that the resolver would refuse is a derivation bug,
 * and deck.test.ts resolves every offered command to prove none of
 * them draws the generic don't-understand rejection.
 */
import {
  INVESTIGABLES, INTERACTION_RADIUS, NPC_SCENES, SHACK_POS, playerWeapon,
  type GameState, type NPCState,
} from './engine'

export type DeckActionKind =
  | 'confirm' | 'deny' | 'talk' | 'approach' | 'travel' | 'enter' | 'exit'
  | 'investigate' | 'creature' | 'combat' | 'take' | 'item' | 'rest' | 'misc' | 'use'

export type DeckAction = { label: string; command: string; kind: DeckActionKind }
export type DeckGroup = { label: string; kind: 'group'; children: DeckAction[] }
export type DeckEntry = DeckAction | DeckGroup

export type DeckModel = {
  /** When a pending engine state (a yes/no offer, the investigate
   * picker) owns the box, its buttons replace the normal list. */
  pendingTitle: string | null
  pending: DeckAction[] | null
  entries: DeckEntry[]
  inCombat: boolean
}

const dist = (s: GameState, x: number, z: number) => Math.hypot(x - s.player.x, z - s.player.z)
const has = (s: GameState, flag: string) => s.flags.includes(flag)
const firstName = (name: string) => name.split(' ')[0]

/* Positions the resolver's handlers measure distance against (the
 * winch, the scarf, the strange light, the scratched writing, the
 * rune door, the altar). Kept beside the derivation because the
 * engine keeps them inside its own closures; the values are the
 * handlers' own. */
const WINCH_POS = { x: -2.8, z: -2.5 }
const SCARF_POS = { x: 1.4, z: -3.5 }
const LIGHT_POS = { x: -1.5, z: -5.5 }
const WRITING_POS = { x: -3.8, z: -4 }
const DOOR_POS = { x: 0, z: -10 }
const ALTAR_POS = { x: 0, z: -5 }
/* Combat ranges, mirrored from the engine's combat constants. */
const MELEE_RANGE = 1.3
const THROW_RANGE = 7.0
/** Flags that mean the player knows how the winch opens the passage
 * (the resolver's own list, from its winch handler). */
const WINCH_KNOWLEDGE = ['derren_tomas_clue', 'derren_helped', 'derren_winch_hint', 'mara_lower_passage_lead']
const KEEPSAKES = ['creased family portrait', 'debt marker', 'field notebook', 'sealed letter']
const THROWABLES = ['smooth stone', 'sturdy stick', 'pinecone']

/** The entry/exit machinery's own test, restated: the flag is set
 * AND the player is still standing at the shack. */
export const isInsideShack = (s: GameState): boolean =>
  (s.scene === 'clearing' || s.scene === 'road') && has(s, 'inside_shack') &&
  dist(s, SHACK_POS.x, SHACK_POS.z) <= 1.5

const investigablesHere = (s: GameState) =>
  INVESTIGABLES.filter(entry => entry.scenes.includes(s.scene) && !(s.investigated ?? []).includes(entry.id))

const standingOf = (s: GameState, id: string) => s.factions.find(f => f.id === id)?.standing ?? 0

/* ------------------------------------------------------------------ */
/* Combat                                                              */
/* ------------------------------------------------------------------ */

function combatActions(s: GameState): DeckEntry[] {
  const combat = s.combat!
  const opp = combat.opponents[0]
  const d = dist(s, opp.x, opp.z)
  const weapon = playerWeapon(s)
  const out: DeckAction[] = []
  const push = (label: string, command: string) => out.push({ label, command, kind: 'combat' as const })

  /* A surrender offer pauses the fight on the player's word: these
   * two answers lead the list while it stands. */
  if (combat.surrenderOffer) {
    out.push({ label: `Accept ${opp.name}'s Surrender`, command: 'accept their surrender', kind: 'confirm' })
    out.push({ label: 'Refuse the Surrender', command: 'refuse their surrender', kind: 'deny' })
  }
  if (combat.playerHighGround) {
    push('Climb Down', 'climb down')
  } else {
    push(weapon.name ? `Strike with the ${weapon.name}` : 'Strike Bare-Handed', 'strike')
  }
  if (d <= THROW_RANGE) {
    for (const item of THROWABLES) {
      if (s.player.inventory.includes(item)) push(`Throw the ${item}`, `throw the ${item}`)
    }
    const blade = s.player.inventory.find(item => /knife|dagger|sword/.test(item))
    if (blade) push(`Throw the ${blade}`, `throw the ${blade}`)
  }
  if (d > MELEE_RANGE) push('Close the Distance', 'close the distance')
  if (d <= MELEE_RANGE) push('Shove', 'shove')
  push('Defend', 'defend')
  push('Dodge', 'dodge')
  push('Observe', 'observe')
  if ((opp.distractCount ?? 0) < 2) {
    push('Shout a Distraction', 'shout')
    push('Feint', 'feint')
  }
  if (!combat.playerHighGround && s.scene !== 'lower-passage' && s.scene !== 'deep-chamber') push('Climb for High Ground', 'climb')
  push('Retreat', 'retreat')
  if (opp.kind === 'npc') {
    push('Negotiate', 'negotiate')
  }
  if (s.player.skills.includes('minor magic') && !combat.healUsed) push('Mend My Wounds', 'cast mending')
  if (s.player.inventory.includes('waterskin')) push('Drink from the Waterskin', 'drink from the waterskin')
  push('Wait', 'wait')
  push('Flee', 'flee')
  if (opp.kind === 'npc') push('Surrender', 'surrender')
  return out
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

function npcEntries(s: GameState, npc: NPCState): DeckEntry | null {
  if (npc.alive === false) return null
  if (!(NPC_SCENES[npc.id] ?? []).includes(s.scene)) return null
  const radius = INTERACTION_RADIUS[npc.id] ?? 2.5
  const d = dist(s, npc.x, npc.z)
  const first = firstName(npc.name)
  if (d > radius) {
    return { label: `Approach ${npc.name}`, command: `approach ${npc.name}`, kind: 'approach' }
  }
  const children: DeckAction[] = [{ label: `Talk to ${first}`, command: `talk to ${npc.name}`, kind: 'talk' }]
  const inv = s.player.inventory
  if (npc.id === 'mara-venn') {
    if (npc.trust >= 0) children.push({ label: 'Ask About Her Brother', command: 'ask Mara about her brother', kind: 'talk' })
    if (inv.includes('blue scarf')) children.push({ label: 'Give Her the Blue Scarf', command: 'give the blue scarf to Mara', kind: 'item' })
    if (!has(s, 'mara_helped')) children.push({ label: 'Offer to Help', command: 'offer to help Mara', kind: 'talk' })
    if (has(s, 'mara_wronged')) children.push({ label: 'Apologize', command: 'apologize to Mara', kind: 'talk' })
    children.push({ label: 'Follow Her', command: 'follow Mara', kind: 'misc' })
    children.push({ label: 'Threaten Her', command: 'threaten Mara', kind: 'talk' })
  } else if (npc.id === 'old-bramble') {
    children.push({ label: 'Ask About the Road', command: 'ask Old Bramble about the road', kind: 'talk' })
    children.push({ label: 'Ask About the Quarry', command: 'ask Old Bramble about the quarry', kind: 'talk' })
  } else if (npc.id === 'derren-holt') {
    const keepers = standingOf(s, 'quarry-keepers')
    if (keepers <= -2) {
      /* Derren has turned his back; an apology is the only door the
       * resolver leaves open at this standing. */
      return { label: npc.name, kind: 'group', children: [{ label: 'Apologize', command: 'apologize to Derren', kind: 'talk' }] }
    }
    children.push({ label: 'Ask About Tomas', command: 'ask Derren about Tomas', kind: 'talk' })
    children.push({ label: 'Ask About the Lights', command: 'ask Derren about the lights', kind: 'talk' })
    if (npc.trust >= 0 && !has(s, 'derren_winch_hint')) children.push({ label: 'Ask About the Winch', command: 'ask Derren about the winch', kind: 'talk' })
    if (!has(s, 'derren_helped')) children.push({ label: 'Offer to Help', command: 'offer to help Derren', kind: 'talk' })
    if (has(s, 'derren_wronged')) children.push({ label: 'Apologize', command: 'apologize to Derren', kind: 'talk' })
    children.push({ label: 'Follow Him', command: 'follow Derren', kind: 'misc' })
    children.push({ label: 'Threaten Him', command: 'threaten Derren', kind: 'talk' })
  }
  return { label: npc.name, kind: 'group', children }
}

/* ------------------------------------------------------------------ */
/* The world                                                           */
/* ------------------------------------------------------------------ */

function creatureEntries(s: GameState): DeckAction[] {
  const out: DeckAction[] = []
  const creature = (id: string) => (s.creatures ?? []).find(c => c.id === id)
  const present = (id: string) => {
    const c = creature(id)
    return !!c && c.alive && c.fledDay !== s.day
  }
  if (s.scene === 'quarry' && present('quarry-dog')) out.push({ label: 'Attack the Feral Dog', command: 'attack the feral dog', kind: 'creature' })
  if (s.scene === 'road' && present('road-dog')) out.push({ label: 'Attack the Stray Dog', command: 'attack the stray dog', kind: 'creature' })
  if (s.scene === 'road' && present('track-boar')) out.push({ label: 'Attack the Territorial Boar', command: 'attack the boar', kind: 'creature' })
  return out
}

function sceneEntries(s: GameState): DeckAction[] {
  const out: DeckAction[] = []
  const inv = s.player.inventory
  if (s.scene === 'clearing' || s.scene === 'road') {
    out.push({ label: 'Enter the Shack', command: 'go in the shack', kind: 'enter' })
  }
  if (s.scene === 'quarry') {
    if (!has(s, 'winch_repaired') && WINCH_KNOWLEDGE.some(f => has(s, f))) {
      if (dist(s, WINCH_POS.x, WINCH_POS.z) <= 2.0) out.push({ label: 'Repair the Winch', command: 'repair the winch', kind: 'use' })
      else out.push({ label: 'Approach the Winch', command: 'approach the winch', kind: 'approach' })
    }
    if (has(s, 'winch_repaired')) out.push({ label: 'Descend into the Lower Passage', command: 'descend', kind: 'enter' })
    if (!inv.includes('blue scarf') && !has(s, 'returned_scarf')) {
      if (dist(s, SCARF_POS.x, SCARF_POS.z) <= 1.5) out.push({ label: 'Take the Blue Scarf', command: 'take the blue scarf', kind: 'take' })
      else out.push({ label: 'Approach the Blue Scarf', command: 'approach the blue scarf', kind: 'approach' })
    }
    if (!has(s, 'studied_quarry_light')) {
      if (dist(s, LIGHT_POS.x, LIGHT_POS.z) <= 2.0) out.push({ label: 'Study the Strange Light', command: 'study the strange light', kind: 'use' })
      else out.push({ label: 'Approach the Strange Light', command: 'approach the strange light', kind: 'approach' })
    }
  }
  if (s.scene === 'lower-passage') {
    if (!has(s, 'found_tomas_note')) {
      if (dist(s, WRITING_POS.x, WRITING_POS.z) <= 4.0) out.push({ label: 'Read the Scratched Writing', command: 'read the scratched writing', kind: 'use' })
      else out.push({ label: 'Approach the Footprints', command: 'approach the footprints', kind: 'approach' })
    }
    if (dist(s, DOOR_POS.x, DOOR_POS.z) > 2.0) {
      out.push({ label: 'Approach the Stone Door', command: 'approach the stone door', kind: 'approach' })
    } else if (has(s, 'stone_door_open')) {
      out.push({ label: 'Enter the Chamber', command: 'step through the door', kind: 'enter' })
    } else if (inv.includes('blue glass fragment')) {
      out.push({ label: 'Fit the Fragment into the Door', command: 'insert the blue glass fragment into the stone door', kind: 'use' })
    }
    out.push({ label: 'Climb Back to the Quarry', command: 'go back up', kind: 'exit' })
  }
  if (s.scene === 'deep-chamber') {
    if (!has(s, 'found_ancient_tablet')) {
      if (dist(s, ALTAR_POS.x, ALTAR_POS.z) <= 2.0) out.push({ label: 'Take the Ancient Tablet', command: 'take the tablet', kind: 'take' })
      else out.push({ label: 'Approach the Altar', command: 'approach the altar', kind: 'approach' })
    }
    out.push({ label: 'Back to the Lower Passage', command: 'go back', kind: 'exit' })
  }
  return out
}

function gatherGroup(s: GameState): DeckGroup | null {
  if (s.scene !== 'clearing' && s.scene !== 'road' && s.scene !== 'quarry') return null
  const inv = s.player.inventory
  const children: DeckAction[] = []
  if (s.scene !== 'quarry' && !inv.includes('heavy branch')) children.push({ label: 'Take a Heavy Branch', command: 'pick up a branch', kind: 'take' })
  if (!inv.includes('sturdy stick')) children.push({ label: 'Take a Sturdy Stick', command: 'pick up a stick', kind: 'take' })
  if (!inv.includes('smooth stone')) children.push({ label: 'Take a Smooth Stone', command: 'pick up a stone', kind: 'take' })
  if (!inv.includes('pinecone')) children.push({ label: 'Take a Pinecone', command: 'pick up a pinecone', kind: 'take' })
  return children.length ? { label: 'Gather', kind: 'group', children } : null
}

function packGroup(s: GameState): DeckGroup | null {
  const inv = s.player.inventory
  const children: DeckAction[] = []
  if (inv.includes('waterskin')) children.push({ label: 'Drink from the Waterskin', command: 'drink from the waterskin', kind: 'item' })
  const food = inv.find(item => /bread|cheese|apple|meat|ration|berries|food/.test(item))
  if (food) children.push({ label: `Eat the ${food}`, command: `eat the ${food}`, kind: 'item' })
  if (inv.includes('spellbook')) children.push({ label: 'Read the Spellbook', command: 'read my spellbook', kind: 'item' })
  const keepsake = inv.find(item => KEEPSAKES.includes(item))
  if (keepsake) children.push({ label: `Examine the ${keepsake}`, command: `examine my ${keepsake}`, kind: 'item' })
  if (s.player.skills.includes('minor magic') && s.player.health < s.player.maxHealth) {
    children.push({ label: 'Mend My Wounds', command: 'cast mending', kind: 'item' })
  }
  children.push({ label: 'Check My Gear', command: 'check my gear', kind: 'item' })
  return { label: 'Your Pack', kind: 'group', children }
}

function travelEntries(s: GameState): DeckEntry[] {
  const routes: DeckAction[] = []
  if (s.scene === 'clearing') {
    routes.push({ label: 'Take the Road East', command: 'take the road', kind: 'travel' })
    routes.push({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel' })
  } else if (s.scene === 'road') {
    routes.push({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel' })
  } else if (s.scene === 'quarry') {
    routes.push({ label: 'Take the Road', command: 'take the road', kind: 'travel' })
  }
  if (routes.length === 1) return routes
  if (routes.length > 1) return [{ label: 'Travel', kind: 'group', children: routes }]
  return []
}

/* One verb, many targets, one button. When several NPCs are all out
 * of earshot, the raw derivation would stack a top-level "Approach
 * Mara Venn", "Approach Old Bramble", "Approach Derren Holt" — the
 * same verb three times, differing only in who. Jacob: "instead of
 * like 2 'approach' buttons let's do one then it lets you select
 * who." So two or more approach buttons collapse into a single
 * "Approach" group whose children are the people (labelled by name,
 * dispatching the very same commands); a lone approach stays a
 * direct button — one tap, no picker, when there's only one who.
 * The collapsed group takes the first approach's place in the list.
 * (The same one-verb-many-targets shape exists in sceneEntries —
 * "Approach the Winch / the Blue Scarf / the Strange Light" — but
 * those are things, not people, and Jacob named Approach-the-person;
 * the object approaches stay direct buttons, noted rather than
 * silently generalized.) */
function collapseApproaches(entries: DeckEntry[]): DeckEntry[] {
  const isApproach = (e: DeckEntry): e is DeckAction => e.kind === 'approach'
  const approaches = entries.filter(isApproach)
  if (approaches.length < 2) return entries
  const group: DeckGroup = {
    label: 'Approach', kind: 'group',
    children: approaches.map(a => ({ ...a, label: a.label.replace(/^Approach /, '') })),
  }
  const out: DeckEntry[] = []
  let placed = false
  for (const entry of entries) {
    if (isApproach(entry)) {
      if (!placed) { out.push(group); placed = true }
    } else out.push(entry)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* The derivation itself                                               */
/* ------------------------------------------------------------------ */

export function deriveDeckActions(world: GameState): DeckModel {
  /* Pending states own the box, exactly as they own the player's
   * next act: a yes/no offer is answered, a picker is picked from. */
  if (!world.combat && world.pendingAction) {
    const pending: DeckAction[] = [
      { label: `Yes — ${world.pendingAction.label}`, command: 'yes', kind: 'confirm' },
    ]
    if (world.pendingAction.command === 'investigate the sound') {
      pending.push({ label: 'Stay Quiet', command: 'stay quiet', kind: 'misc' })
    }
    pending.push({ label: 'No', command: 'no', kind: 'deny' })
    return { pendingTitle: 'THE WORLD ASKS', pending, entries: [], inCombat: false }
  }
  if (!world.combat && world.pendingInvestigate && world.pendingInvestigate.length > 0) {
    const offered = INVESTIGABLES.filter(e => world.pendingInvestigate!.includes(e.id) && e.scenes.includes(world.scene))
    if (offered.length > 0) {
      return {
        pendingTitle: 'WHICH ONE DO THEY PICK?',
        pending: [
          ...offered.map(e => ({ label: `Investigate ${e.name}`, command: e.name, kind: 'investigate' as const })),
          { label: 'Not Now', command: 'no', kind: 'deny' as const },
        ],
        entries: [], inCombat: false,
      }
    }
  }
  if (world.combat) {
    return { pendingTitle: null, pending: null, entries: combatActions(world), inCombat: true }
  }

  const entries: DeckEntry[] = []
  if (isInsideShack(world)) {
    entries.push({ label: 'Leave the Shack', command: 'go out', kind: 'exit' })
  } else {
    entries.push(...sceneEntries(world))
    entries.push(...creatureEntries(world))
    const npcOut: DeckEntry[] = []
    for (const npc of world.npcs) {
      const entry = npcEntries(world, npc)
      if (entry) npcOut.push(entry)
    }
    entries.push(...collapseApproaches(npcOut))
  }
  if (investigablesHere(world).length > 0) {
    entries.push({ label: 'Investigate', command: 'investigate', kind: 'investigate' })
  }
  if (!isInsideShack(world)) {
    const gather = gatherGroup(world)
    if (gather) entries.push(gather)
    const pack = packGroup(world)
    if (pack) entries.push(pack)
    entries.push(...travelEntries(world))
  }
  entries.push({ label: 'Look Around', command: 'look around', kind: 'misc' })
  entries.push({ label: 'Search the Area', command: 'search', kind: 'misc' })
  if (!isInsideShack(world) && world.scene !== 'lower-passage' && world.scene !== 'deep-chamber') {
    entries.push({ label: 'Climb for a Better View', command: 'climb', kind: 'misc' })
  }
  entries.push({ label: 'Rest', command: 'rest', kind: 'rest' })
  entries.push({ label: 'Wait', command: 'wait', kind: 'rest' })
  return { pendingTitle: null, pending: null, entries, inCombat: false }
}

/* ------------------------------------------------------------------ */
/* The map                                                             */
/* ------------------------------------------------------------------ */

export type MapNodeState = 'current' | 'visited' | 'known'
export type MapNode = {
  id: string; name: string; x: number; y: number;
  state: MapNodeState;
  /** The travel command a click dispatches, or null when no single
   * command honestly routes from the current scene to this one. */
  command: string | null;
}

const MAP_PLACES: Array<{ id: string; name: string; x: number; y: number }> = [
  { id: 'clearing', name: 'The Clearing', x: 24, y: 36 },
  { id: 'road', name: 'Eastbound Track', x: 62, y: 42 },
  { id: 'quarry', name: 'The Old Quarry', x: 95, y: 16 },
  { id: 'lower-passage', name: 'Lower Passage', x: 95, y: 54 },
  { id: 'deep-chamber', name: 'Deep Chamber', x: 95, y: 80 },
]
export const MAP_EDGES: Array<[string, string]> = [
  ['clearing', 'road'], ['clearing', 'quarry'], ['road', 'quarry'],
  ['quarry', 'lower-passage'], ['lower-passage', 'deep-chamber'],
]

/** Direct routes the travel/entry handlers actually accept, from the
 * current scene. Underground links are gated by the same flags the
 * resolver gates them on. */
function routeCommand(world: GameState, to: string): string | null {
  if (world.combat) return null // a fight blocks travel outright
  if (isInsideShack(world)) return null
  const from = world.scene
  if (from === 'clearing' && to === 'road') return 'take the road'
  if (from === 'clearing' && to === 'quarry') return 'travel to the quarry'
  if (from === 'road' && to === 'quarry') return 'travel to the quarry'
  if (from === 'quarry' && to === 'road') return 'take the road'
  if (from === 'quarry' && to === 'lower-passage') return has(world, 'winch_repaired') ? 'descend' : null
  if (from === 'lower-passage' && to === 'quarry') return 'go back up'
  if (from === 'lower-passage' && to === 'deep-chamber') return has(world, 'stone_door_open') ? 'step through the door' : null
  if (from === 'deep-chamber' && to === 'lower-passage') return 'go back'
  return null
}

export function deriveMap(world: GameState): MapNode[] {
  const visited = (id: string): boolean => {
    if (world.scene === id) return true
    switch (id) {
      case 'clearing': return true // the journey starts there
      case 'road': return has(world, 'left_clearing')
      case 'quarry': return has(world, 'visited_quarry')
      case 'lower-passage': return has(world, 'entered_lower_passage')
      case 'deep-chamber': return has(world, 'entered_deep_chamber')
      default: return false
    }
  }
  const known = (id: string): boolean => {
    if (visited(id)) return true
    switch (id) {
      case 'clearing': case 'road': case 'quarry': return true
      case 'lower-passage':
        return WINCH_KNOWLEDGE.some(f => has(world, f)) || has(world, 'winch_repaired') ||
          world.journal.some(j => j.id === 'lead-lower-passage')
      case 'deep-chamber':
        return has(world, 'entered_lower_passage') || has(world, 'stone_door_open')
      default: return false
    }
  }
  return MAP_PLACES
    .filter(place => known(place.id))
    .map(place => ({
      ...place,
      state: (world.scene === place.id ? 'current' : visited(place.id) ? 'visited' : 'known') as MapNodeState,
      command: world.scene === place.id ? null : routeCommand(world, place.id),
    }))
}
