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
  INVESTIGABLES, INTERACTION_RADIUS, NPC_SCENES, SHACK_POS, pacesFrom, playerWeapon,
  type GameState, type NPCState,
} from './engine'

export type DeckActionKind =
  | 'confirm' | 'deny' | 'talk' | 'approach' | 'travel' | 'enter' | 'exit'
  | 'investigate' | 'creature' | 'combat' | 'take' | 'item' | 'rest' | 'misc' | 'use'

/* ------------------------------------------------------------------ */
/* THE TILE CODE (Jacob's tile mock: "color means action type —      */
/* players learn the code fast and can read the panel at a glance")  */
/*                                                                   */
/* Every action the deck offers is painted, here at derivation       */
/* time, with a COLOR and a META line, and the tiles in App.tsx      */
/* render nothing else: the color is the type, the meta names it     */
/* and adds the one honest detail the engine knows. The mapping is   */
/* a pure function of the action (kind + command), so an action      */
/* wears the same color everywhere it appears — top level, inside    */
/* a group, in the picker.                                           */
/*                                                                   */
/*   move   (teal)   going somewhere: approach, travel, enter,       */
/*                   exit, descend, climb for a view, follow         */
/*   seek   (amber)  investigating and engaging the world's          */
/*                   mysteries: investigate, examine, study, read,   */
/*                   repair, use — and ANSWERS (yes/no): when the     */
/*                   world asks, its questions are amber in every    */
/*                   view, combat included (a surrender offer is     */
/*                   the opponent asking, and reads as one)          */
/*   rest   (violet) rest, wait, passing time — and staying quiet    */
/*   danger (coral)  combat and creatures: every fight verb, every   */
/*                   attack, and threats                           */
/*   loot   (blue)   taking and keeping: gather, take, the pack      */
/*                   and everything done with what's in it           */
/*   talk   (sage)   people: talking, asking, apologizing,           */
/*                   offering help — an NPC's group wears it too     */
/*                                                                   */
/* Overrides, where the kind alone would lie: casting mending is     */
/* seek (minor magic is the world's mystery, not loot, not a fight   */
/* verb — the same amber in the pack and in combat); reading or      */
/* examining your own keepsakes is seek, not loot; threatening is    */
/* danger whatever the verb's family.                                */
/*                                                                   */
/* META is the type word, plus a detail ONLY where the engine        */
/* actually knows it: a destination for travel/enter/exit (set at    */
/* the derivation sites, which know where the command leads) and a   */
/* distance in paces for approaches (the engine's own pacesFrom,     */
/* the same measure its too-far messages use). Strike's weapon is    */
/* already in its label. No invented numbers: where the engine       */
/* models no cost, the meta is the type word alone.                  */
/* ------------------------------------------------------------------ */

export type TileColor = 'move' | 'seek' | 'rest' | 'danger' | 'loot' | 'talk'

const TILE_TYPE_WORD: Record<TileColor, string> = {
  move: 'MOVE', seek: 'INVESTIGATE', rest: 'REST', danger: 'DANGER', loot: 'LOOT', talk: 'TALK',
}

export type DeckAction = {
  label: string; command: string; kind: DeckActionKind
  /** Painted by deriveDeckActions (see THE TILE CODE above); a
   * derivation site may pre-set either field where it knows more
   * than the centre does (Strike's weapon, a route's destination). */
  color?: TileColor; meta?: string
}
export type DeckGroup = { label: string; kind: 'group'; color?: TileColor; children: DeckAction[] }
export type DeckEntry = DeckAction | DeckGroup

export type DeckModel = {
  /** When a pending engine state (a yes/no offer, the investigate
   * picker) owns the box, its buttons replace the normal list. */
  pendingTitle: string | null
  pending: DeckAction[] | null
  entries: DeckEntry[]
  inCombat: boolean
}

/* ------------------------------------------------------------------ */
/* THE FIT RULE (Jacob: "I don't want to scroll. The point of the   */
/* tiles is so we don't have to scroll.")                            */
/*                                                                   */
/* The tile grid NEVER scrolls: it sizes itself to the panel. The   */
/* panel's binding constraint is the iPad's OPTIONS list — about    */
/* 242px of height — where a tile shorter than ~44px stops being a  */
/* tile and starts being a list row with ambitions. So a view may   */
/* stand at most TILE_MAX_ROWS rows tall there, and the grid picks  */
/* the fewest columns (2, then 3, then 4) that keep it within that  */
/* budget. EVERY tile takes exactly one cell: the double-wide       */
/* priority tile is dead (Jacob, over his photo of tile 1 spanning  */
/* the row: "Why is 1 so long for that selection box? Just make     */
/* them all fit.") — all tiles in a view are the same size, full    */
/* stop. Where even four columns can't hold a view at that size,    */
/* the answer is not smaller tiles — it is fewer tiles: the         */
/* derivation condenses (combat's verbs fold into boxes, below).    */
/* App.tsx sets the returned shape on the grid as CSS vars; the     */
/* fit battery in deck.test.ts proves every representative view     */
/* fits at desktop and iPad metrics, and style.css's height-keyed   */
/* density ladder (container queries on the list) sizes each tile's */
/* content to the row height the shape actually lands at.           */
/* ------------------------------------------------------------------ */

export const TILE_MAX_ROWS = 4

export function tileGridShape(tileCount: number): { cols: number; rows: number } {
  if (tileCount <= 0) return { cols: 2, rows: 1 }
  for (const cols of [2, 3, 4]) {
    const rows = Math.ceil(tileCount / cols)
    if (rows <= TILE_MAX_ROWS) return { cols, rows }
  }
  return { cols: 4, rows: Math.ceil(tileCount / 4) }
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
/* Investigables whose handlers refuse from beyond a fixed range
 * (the resolver's own gates, measured from the same anchors):
 * investigating one from farther out draws a too-far rejection, so
 * the approach that closes the gap is part of the offer wherever
 * the investigable is listed — Jacob's rule after the scratched-
 * writing dead-end: no listed action may dead-end on distance with
 * no way to close it. The remaining catalog entries (drag marks,
 * lantern glow, the road, the trees, the grass, the pit) answer
 * from anywhere in their scene and need no approach. */
const INVESTIGATE_GATES: Record<string, { x: number; z: number; range: number; approachLabel: string; approachCommand: string }> = {
  'scratched-writing': { ...WRITING_POS, range: 4.0, approachLabel: 'Approach the Scratched Writing', approachCommand: 'approach the scratched writing' },
  'rune-door': { ...DOOR_POS, range: 2.0, approachLabel: 'Approach the Stone Door', approachCommand: 'approach the stone door' },
  'altar': { ...ALTAR_POS, range: 2.0, approachLabel: 'Approach the Altar', approachCommand: 'approach the altar' },
  'winch': { ...WINCH_POS, range: 2.0, approachLabel: 'Approach the Winch', approachCommand: 'approach the winch' },
  'blue-scarf': { ...SCARF_POS, range: 1.5, approachLabel: 'Approach the Blue Scarf', approachCommand: 'approach the blue scarf' },
  'strange-light': { ...LIGHT_POS, range: 2.0, approachLabel: 'Approach the Strange Light', approachCommand: 'approach the strange light' },
  'shack': { ...SHACK_POS, range: 2.8, approachLabel: 'Approach the Shack', approachCommand: 'approach the shack' },
  /* The milestone's handler auto-approaches inside 4.0 and refuses
   * beyond it, so the picker's approach offer uses that same 4.0. */
  'milestone': { x: 6.5, z: -2, range: 4.0, approachLabel: 'Approach the Milestone', approachCommand: 'approach the milestone' },
}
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

/* The painting itself. colorFor is the whole code in one function;
 * metaFor adds the honest detail. Both are pure in the action (plus
 * the world, for approach distances), so colors are stable across
 * every view an action appears in. */
function colorFor(action: DeckAction): TileColor {
  /* mending first: in a fight it arrives wearing kind 'combat',
   * and its amber must survive that — the override is the point */
  if (action.command === 'cast mending') return 'seek'
  /* Reading the tablet and opening the letter are knowledge, not
   * loot: the inscription is the mystery itself, and the letter is
   * the personal layer — both wear amber wherever they appear. */
  if (action.command === 'read the ancient stone tablet') return 'seek'
  if (action.command === 'open the sealed letter') return 'seek'
  if (action.kind === 'combat' || action.kind === 'creature') return 'danger'
  if (action.command === 'stay quiet') return 'rest'
  if (action.command === 'climb') return 'move'
  if (/^(read|examine) my /.test(action.command)) return 'seek'
  if (action.label.startsWith('Threaten')) return 'danger'
  switch (action.kind) {
    case 'confirm': case 'deny': return 'seek'
    case 'approach': case 'travel': case 'enter': case 'exit': return 'move'
    case 'investigate': case 'use': return 'seek'
    case 'take': case 'item': return 'loot'
    case 'rest': return 'rest'
    case 'talk': return 'talk'
    case 'misc': return action.command.startsWith('follow ') ? 'move' : 'seek'
  }
}

function approachTargetPos(world: GameState, command: string): { x: number; z: number } | null {
  const npc = world.npcs.find(n => command === `approach ${n.name}`)
  if (npc) return npc
  const gate = Object.values(INVESTIGATE_GATES).find(g => g.approachCommand === command)
  return gate ?? null
}

function metaFor(world: GameState, action: DeckAction, color: TileColor): string {
  if (action.meta) return action.meta // a derivation site knew more
  if (action.kind === 'approach') {
    const pos = approachTargetPos(world, action.command)
    if (pos) return `MOVE · ${pacesFrom(world, pos.x, pos.z)} PACES`
  }
  if (action.command === 'cast mending') return 'MINOR MAGIC'
  if (action.command === 'stay quiet') return 'STAY QUIET'
  if (action.kind === 'confirm') return 'ANSWER'
  if (action.kind === 'deny') return 'REFUSE'
  return TILE_TYPE_WORD[color]
}

const GROUP_COLORS: Record<string, TileColor> = {
  Approach: 'move', Attack: 'danger', Throw: 'danger', Gather: 'loot',
  'Your Pack': 'loot', Travel: 'move', Explore: 'seek', 'Pass Time': 'rest',
  /* combat's condensed boxes: the fight's own coat for the verbs
   * of body and trickery, sage for settling it with words, blue
   * for the pack's contents (their children keep their own colors
   * inside — mending stays amber in there) */
  Position: 'danger', Maneuvers: 'danger', Talk: 'talk', Items: 'loot',
}

function paintAction(world: GameState, action: DeckAction): void {
  action.color = colorFor(action)
  action.meta = metaFor(world, action, action.color)
}

function paintEntries(world: GameState, entries: DeckEntry[]): DeckEntry[] {
  for (const entry of entries) {
    if (entry.kind === 'group') {
      entry.children.forEach(child => paintAction(world, child))
      entry.color = GROUP_COLORS[entry.label] ?? entry.children[0]?.color ?? 'talk'
    } else {
      paintAction(world, entry)
    }
  }
  return entries
}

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
  const out: DeckEntry[] = []
  const push = (label: string, command: string) => out.push({ label, command, kind: 'combat' as const })
  const act = (label: string, command: string): DeckAction => ({ label, command, kind: 'combat' as const })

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
    /* Every throwable in hand is the same verb aimed at a different
     * thing in the pack — one Throw button that picks what, not a
     * stack of near-identical buttons (see collapseVerb). A lone
     * throwable stays a direct button. */
    const throws: DeckAction[] = []
    for (const item of THROWABLES) {
      if (s.player.inventory.includes(item)) throws.push({ label: `Throw the ${item}`, command: `throw the ${item}`, kind: 'combat' })
    }
    const blade = s.player.inventory.find(item => /knife|dagger|sword/.test(item))
    if (blade) throws.push({ label: `Throw the ${blade}`, command: `throw the ${blade}`, kind: 'combat' })
    out.push(...collapseVerb('Throw', throws))
  }
  /* THE CONDENSE LEVER (Jacob, approving both: fit the grid, "or
   * find a way to condense it"). A full fight vocabulary is a dozen
   * or more verbs — at tile sizes worth reading, no panel this
   * deck owns can hold them all at once, and shrinking the tiles
   * to list rows is the failure the tiles exist to replace. So the
   * fight's verbs fold into boxes, one level down under the same
   * mechanics as the top level: POSITION for guarding, moving and
   * leaving; MANEUVERS for reading and tricking the opponent; TALK
   * for settling it with words (people only); ITEMS for what the
   * hands can do mid-fight. Strike and a surrender's answers stay
   * direct — the fight's heartbeat is never two taps away. The top
   * level of a fight is now at most eight tiles, usually four. */
  const position: DeckAction[] = []
  if (d > MELEE_RANGE) position.push(act('Close the Distance', 'close the distance'))
  if (d <= MELEE_RANGE) position.push(act('Shove', 'shove'))
  position.push(act('Defend', 'defend'), act('Dodge', 'dodge'))
  if (!combat.playerHighGround && s.scene !== 'lower-passage' && s.scene !== 'deep-chamber') position.push(act('Climb for High Ground', 'climb'))
  position.push(act('Retreat', 'retreat'), act('Flee', 'flee'), act('Wait', 'wait'))
  out.push({ label: 'Position', kind: 'group', children: position })

  const maneuvers: DeckAction[] = [act('Observe', 'observe')]
  if ((opp.distractCount ?? 0) < 2) {
    maneuvers.push(act('Shout a Distraction', 'shout'), act('Feint', 'feint'))
  }
  out.push({ label: 'Maneuvers', kind: 'group', children: maneuvers })

  if (opp.kind === 'npc') {
    out.push({
      label: 'Talk', kind: 'group',
      children: [act('Negotiate', 'negotiate'), act('Surrender', 'surrender')],
    })
  }
  const items: DeckAction[] = []
  if (s.player.skills.includes('minor magic') && !combat.healUsed) items.push(act('Mend My Wounds', 'cast mending'))
  if (s.player.inventory.includes('waterskin')) items.push(act('Drink from the Waterskin', 'drink from the waterskin'))
  if (items.length) out.push({ label: 'Items', kind: 'group', children: items })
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
    if (has(s, 'found_tomas_note') && !has(s, 'told_mara_note')) children.push({ label: "Tell Her About Tomas's Note", command: 'tell Mara about the note', kind: 'talk' })
    if (has(s, 'found_milestone_mark') && !has(s, 'told_mara_milestone')) children.push({ label: 'Tell Her About the Milestone', command: 'tell Mara about the milestone', kind: 'talk' })
    if (inv.includes('blue scarf')) children.push({ label: 'Give Her the Blue Scarf', command: 'give the blue scarf to Mara', kind: 'item' })
    if (!has(s, 'mara_helped')) children.push({ label: 'Offer to Help', command: 'offer to help Mara', kind: 'talk' })
    if (has(s, 'mara_wronged')) children.push({ label: 'Apologize', command: 'apologize to Mara', kind: 'talk' })
    children.push({ label: 'Follow Her', command: 'follow Mara', kind: 'misc' })
    children.push({ label: 'Threaten Her', command: 'threaten Mara', kind: 'talk' })
  } else if (npc.id === 'old-bramble') {
    children.push({ label: 'Ask About the Road', command: 'ask Old Bramble about the road', kind: 'talk' })
    children.push({ label: 'Ask About the Quarry', command: 'ask Old Bramble about the quarry', kind: 'talk' })
    if (inv.includes('creased family portrait') && !has(s, 'bramble_portrait_seen')) children.push({ label: 'Show the Portrait', command: 'show the portrait to Old Bramble', kind: 'talk' })
  } else if (npc.id === 'derren-holt') {
    const keepers = standingOf(s, 'quarry-keepers')
    if (keepers <= -2) {
      /* Derren has turned his back; an apology is the only door the
       * resolver leaves open at this standing. */
      return { label: npc.name, kind: 'group', children: [{ label: 'Apologize', command: 'apologize to Derren', kind: 'talk' }] }
    }
    children.push({ label: 'Ask About Tomas', command: 'ask Derren about Tomas', kind: 'talk' })
    children.push({ label: 'Ask About the Lights', command: 'ask Derren about the lights', kind: 'talk' })
    if (inv.includes('debt marker') && !has(s, 'debt_paid')) {
      if (!has(s, 'derren_named_debt')) children.push({ label: 'Ask About the Debt Marker', command: 'ask Derren about the debt marker', kind: 'talk' })
      else children.push({ label: 'Give Him the Debt Marker', command: 'give the debt marker to Derren', kind: 'item' })
    }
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

/* Attacks on people. The deck deliberately offered no NPC-attack
 * buttons while the interface was young; Jacob has now asked for an
 * Attack button outright ("same for attack as approach; one button,
 * then attack options"), so the derivation offers what the resolver
 * itself allows — no more, no less. The resolver's own gates are
 * the only ones mirrored here: the person is alive and present in
 * this scene (NPC_SCENES, the same list its attack handler checks
 * before startCombat). There is no distance gate in the resolver —
 * turning on someone across the clearing starts the fight, with the
 * standing consequences the engine applies — so there is none here.
 * The coverage battery resolves every one of these commands, so an
 * attack the engine would not honour fails the suite, not the
 * player. */
function npcAttackActions(s: GameState): DeckAction[] {
  const out: DeckAction[] = []
  for (const npc of s.npcs) {
    if (npc.alive === false) continue
    if (!(NPC_SCENES[npc.id] ?? []).includes(s.scene)) continue
    out.push({ label: `Attack ${npc.name}`, command: `attack ${npc.name}`, kind: 'combat' })
  }
  return out
}

function sceneEntries(s: GameState): DeckAction[] {
  const out: DeckAction[] = []
  const inv = s.player.inventory
  if (s.scene === 'clearing' || s.scene === 'road') {
    out.push({ label: 'Enter the Shack', command: 'go in the shack', kind: 'enter', meta: 'MOVE · THE SHACK' })
  }
  if (s.scene === 'road') {
    const stray = (s.creatures ?? []).find(c => c.id === 'road-dog')
    if (stray?.alive && stray.fledDay !== s.day && inv.includes('dried rations') && !has(s, 'fed_road_dog')) {
      out.push({ label: 'Feed the Stray Dog', command: 'feed the stray dog', kind: 'talk', meta: 'TALK · IT REMEMBERS MEALS' })
    }
    /* The wallow only gives up its secret once the boar is off its
     * ground — dead, or driven off for the day. While the boar
     * stands in it, the deck offers nothing: the resolver would
     * only describe the landlord. */
    const boar = (s.creatures ?? []).find(c => c.id === 'track-boar')
    if (boar && (!boar.alive || boar.fledDay === s.day) && !has(s, 'found_second_fragment')) {
      out.push({ label: "Search the Boar's Wallow", command: "search the boar's wallow", kind: 'investigate', meta: 'INVESTIGATE · WHAT IT GUARDED' })
    }
  }
  if ((s.scene === 'clearing' || s.scene === 'quarry') && has(s, 'road_dog_shadowing') && inv.includes('dried rations') && !has(s, 'fed_road_dog')) {
    const stray = (s.creatures ?? []).find(c => c.id === 'road-dog')
    if (stray?.alive && stray.fledDay !== s.day) {
      out.push({ label: 'Feed the Stray Dog', command: 'feed the stray dog', kind: 'talk', meta: 'TALK · IT REMEMBERS MEALS' })
    }
  }
  if (s.scene === 'quarry') {
    if (!has(s, 'winch_repaired')) {
      /* The approach is offered whenever the winch is out of reach
       * — knowledge or not: investigating it refuses from beyond
       * its radius too, and no listed action may dead-end on
       * distance. Repair itself still waits for know-how + reach. */
      if (dist(s, WINCH_POS.x, WINCH_POS.z) > 2.0) out.push({ label: 'Approach the Winch', command: 'approach the winch', kind: 'approach' })
      else if (WINCH_KNOWLEDGE.some(f => has(s, f))) out.push({ label: 'Repair the Winch', command: 'repair the winch', kind: 'use', meta: 'REPAIR' })
      /* At the winch without the know-how, the winch still gets a
       * verb (the same anti-silence rule as the stone door): its
       * examination describes the jammed gear Derren can explain. */
      else out.push({ label: 'Examine the Winch', command: 'examine the winch', kind: 'investigate' })
    }
    if (has(s, 'winch_repaired')) out.push({ label: 'Descend into the Lower Passage', command: 'descend', kind: 'enter', meta: 'MOVE · LOWER PASSAGE' })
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
      else out.push({ label: 'Approach the Scratched Writing', command: 'approach the scratched writing', kind: 'approach' })
    }
    if (dist(s, DOOR_POS.x, DOOR_POS.z) > 2.0) {
      out.push({ label: 'Approach the Stone Door', command: 'approach the stone door', kind: 'approach' })
    } else if (has(s, 'stone_door_open')) {
      out.push({ label: 'Enter the Chamber', command: 'step through the door', kind: 'enter', meta: 'MOVE · DEEP CHAMBER' })
    } else if (inv.includes('orange glass fragment')) {
      out.push({ label: 'Fit the Fragment into the Door', command: 'insert the orange glass fragment into the stone door', kind: 'use' })
    } else {
      /* THE STUCK-AT-THE-DOOR TRAP (Jacob's live bug, reproduced by
       * playing to this exact state): standing AT the sealed door
       * without the fragment, this chain used to offer NOTHING —
       * no approach (already there), no fit (no fragment), and
       * once the door had been investigated the Investigate button
       * vanished too, leaving a room whose only verb was leaving.
       * The door must always have a presence in the deck: examining
       * it answers with the description of the orange-glass socket —
       * which is also the hint that sends the player back up to
       * the strange light. */
      out.push({ label: 'Examine the Stone Door', command: 'examine the stone door', kind: 'investigate' })
    }
    out.push({ label: 'Climb Back to the Quarry', command: 'go back up', kind: 'exit', meta: 'MOVE · THE OLD QUARRY' })
  }
  if (s.scene === 'deep-chamber') {
    if (!has(s, 'found_ancient_tablet')) {
      if (dist(s, ALTAR_POS.x, ALTAR_POS.z) <= 2.0) out.push({ label: 'Take the Ancient Tablet', command: 'take the tablet', kind: 'take' })
      else out.push({ label: 'Approach the Altar', command: 'approach the altar', kind: 'approach' })
    } else {
      /* The altar after the tablet: the same trap as the passage
       * door — the room's reason for existing offered no verb at
       * all once its prize was taken (and once the altar had been
       * investigated, the Investigate button was gone too). The
       * altar stays examinable, and approachable from across the
       * room: a finished room is a place you can still stand in,
       * not a bare corridor to the exit. */
      if (dist(s, ALTAR_POS.x, ALTAR_POS.z) <= 2.0) out.push({ label: 'Examine the Altar', command: 'examine the altar', kind: 'investigate' })
      else out.push({ label: 'Approach the Altar', command: 'approach the altar', kind: 'approach' })
    }
    /* The rune door is investigable from this side too, and its
     * examine refuses from beyond reach — so its approach is
     * offered here exactly as it is in the passage; and at reach,
     * the door itself is examinable rather than silent. */
    if (dist(s, DOOR_POS.x, DOOR_POS.z) > 2.0) {
      out.push({ label: 'Approach the Stone Door', command: 'approach the stone door', kind: 'approach' })
    } else {
      out.push({ label: 'Examine the Stone Door', command: 'examine the stone door', kind: 'investigate' })
    }
    out.push({ label: 'Back to the Lower Passage', command: 'go back', kind: 'exit', meta: 'MOVE · LOWER PASSAGE' })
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
  if (inv.includes('sealed letter') && !has(s, 'letter_opened')) children.push({ label: 'Open the Sealed Letter', command: 'open the sealed letter', kind: 'item' })
  if (inv.includes('ancient stone tablet')) children.push({ label: 'Read the Ancient Tablet', command: 'read the ancient stone tablet', kind: 'item' })
  if (s.player.skills.includes('minor magic') && s.player.health < s.player.maxHealth) {
    children.push({ label: 'Mend My Wounds', command: 'cast mending', kind: 'item' })
  }
  children.push({ label: 'Check My Gear', command: 'check my gear', kind: 'item' })
  return { label: 'Your Pack', kind: 'group', children }
}

function travelEntries(s: GameState): DeckEntry[] {
  const routes: DeckAction[] = []
  if (s.scene === 'clearing') {
    routes.push({ label: 'Take the Road East', command: 'take the road', kind: 'travel', meta: 'MOVE · EASTBOUND TRACK' })
    routes.push({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel', meta: 'MOVE · THE OLD QUARRY' })
  } else if (s.scene === 'road') {
    routes.push({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel', meta: 'MOVE · THE OLD QUARRY' })
  } else if (s.scene === 'quarry') {
    routes.push({ label: 'Take the Road', command: 'take the road', kind: 'travel', meta: 'MOVE · EASTBOUND TRACK' })
  }
  if (routes.length === 1) return routes
  if (routes.length > 1) return [{ label: 'Travel', kind: 'group', children: routes }]
  return []
}

/* One verb, many targets, one button. Jacob's rule, stated first
 * for Approach ("instead of like 2 'approach' buttons let's do one
 * then it lets you select who") and then generalized by him
 * outright: "same for attack as approach; one button, then attack
 * options. The list needs to be condensed." So the rule is uniform
 * now: whenever the derivation would stack two or more top-level
 * buttons carrying the SAME verb and differing only by target, they
 * collapse into a single group named for the verb, whose children
 * are the targets (dispatching the very same commands). A lone
 * instance of the verb stays a direct button — one tap, no picker,
 * when there's only one target. It applies to:
 *  - Approach, across the WHOLE list: people out of earshot AND the
 *    scene's things (the winch, the blue scarf, the strange light,
 *    the stone door, the altar…) — Jacob's generalization retired
 *    the earlier people-only carve-out;
 *  - Attack: the scene's creatures and its people pooled into one
 *    list before collapsing, so the quarry offers one Attack button
 *    (the feral dog, Derren Holt), never a stack;
 *  - Throw, inside combat: every throwable in the pack.
 * The collapsed group takes the first collapsed button's place in
 * the list; children keep their derivation order. */
const stripVerb = (label: string, verb: string): string => {
  const stripped = label.startsWith(`${verb} `) ? label.slice(verb.length + 1) : label
  return stripped.charAt(0).toUpperCase() + stripped.slice(1)
}

function collapseVerb(verb: string, actions: DeckAction[]): DeckEntry[] {
  if (actions.length < 2) return actions
  return [{
    label: verb, kind: 'group',
    children: actions.map(a => ({ ...a, label: stripVerb(a.label, verb) })),
  }]
}

function collapseApproaches(entries: DeckEntry[]): DeckEntry[] {
  const isApproach = (e: DeckEntry): e is DeckAction => e.kind === 'approach'
  const approaches = entries.filter(isApproach)
  if (approaches.length < 2) return entries
  const group: DeckGroup = {
    label: 'Approach', kind: 'group',
    children: approaches.map(a => ({ ...a, label: stripVerb(a.label, 'Approach') })),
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
    pending.forEach(a => paintAction(world, a))
    return { pendingTitle: 'THE WORLD ASKS', pending, entries: [], inCombat: false }
  }
  if (!world.combat && world.pendingInvestigate && world.pendingInvestigate.length > 0) {
    const offered = INVESTIGABLES.filter(e => world.pendingInvestigate!.includes(e.id) && e.scenes.includes(world.scene))
    if (offered.length > 0) {
      const pending: DeckAction[] = []
      for (const e of offered) {
        pending.push({ label: `Investigate ${e.name}`, command: e.name, kind: 'investigate' })
        /* An out-of-range pick would dead-end on a too-far
         * rejection, so its approach is listed right beside it —
         * the way to close the distance is part of the offer. */
        const gate = INVESTIGATE_GATES[e.id]
        if (gate && dist(world, gate.x, gate.z) > gate.range) {
          pending.push({ label: gate.approachLabel, command: gate.approachCommand, kind: 'approach' })
        }
      }
      pending.push({ label: 'Not Now', command: 'no', kind: 'deny' })
      pending.forEach(a => paintAction(world, a))
      return { pendingTitle: 'WHICH ONE DO THEY PICK?', pending, entries: [], inCombat: false }
    }
  }
  if (world.combat) {
    return { pendingTitle: null, pending: null, entries: paintEntries(world, combatActions(world)), inCombat: true }
  }

  const entries: DeckEntry[] = []
  if (isInsideShack(world)) {
    entries.push({ label: 'Leave the Shack', command: 'go out', kind: 'exit', meta: 'MOVE · THE CLEARING' })
  } else {
    entries.push(...sceneEntries(world))
    /* Every attack the resolver allows in this scene — creatures
     * and people pooled — behind one Attack button when there are
     * two or more (collapseVerb). */
    entries.push(...collapseVerb('Attack', [...creatureEntries(world), ...npcAttackActions(world)]))
    for (const npc of world.npcs) {
      const entry = npcEntries(world, npc)
      if (entry) entries.push(entry)
    }
  }
  if (!isInsideShack(world)) {
    const gather = gatherGroup(world)
    if (gather) entries.push(gather)
    const pack = packGroup(world)
    if (pack) entries.push(pack)
    entries.push(...travelEntries(world))
  }
  /* The ambient tail, folded hard (Jacob, over his annotated
   * screenshot of a clearing grid numbered to 12: "if we can help
   * it, there shouldn't be 12 actions to choose"). The verbs that
   * merely take stock of where you stand — Investigate itself,
   * looking, searching, climbing for a view — share one EXPLORE
   * box, and the verbs that let the hours pass share one PASS
   * TIME box (which also retires the screenshot's duplicate moon
   * buttons: Rest and Wait wore the same face as separate boxes).
   * Nothing is removed: every command stays exactly as reachable
   * as it was, one box deeper, and the coverage battery still
   * resolves each one through the extra layer. The top level at
   * the clearing drops 12 → 8 (Enter, Attack, Approach, Gather,
   * Pack, Travel, Explore, Pass Time); at the quarry, 11 → 7. */
  const explore: DeckAction[] = []
  if (investigablesHere(world).length > 0) {
    explore.push({ label: 'Investigate', command: 'investigate', kind: 'investigate' })
  }
  explore.push({ label: 'Look Around', command: 'look around', kind: 'misc' })
  explore.push({ label: 'Search the Area', command: 'search', kind: 'misc' })
  if (!isInsideShack(world) && world.scene !== 'lower-passage' && world.scene !== 'deep-chamber') {
    explore.push({ label: 'Climb for a Better View', command: 'climb', kind: 'misc' })
  }
  entries.push({ label: 'Explore', kind: 'group', children: explore })
  entries.push({
    label: 'Pass Time', kind: 'group',
    children: [
      { label: 'Rest', command: 'rest', kind: 'rest' },
      { label: 'Wait', command: 'wait', kind: 'rest' },
    ],
  })
  /* Approaches collapse LAST, across the whole list — scene things
   * and people alike — so the group lands where the first approach
   * of any kind sits (see collapseApproaches). */
  return { pendingTitle: null, pending: null, entries: paintEntries(world, collapseApproaches(entries)), inCombat: false }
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
