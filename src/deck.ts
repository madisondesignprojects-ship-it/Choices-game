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
  | 'investigate' | 'creature' | 'combat' | 'take' | 'item' | 'rest' | 'misc' | 'use' | 'walk'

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
  /** A WALK tile's destination (Stage 1): the App intercepts
   * kind 'walk' and walks the figure there before submitting the
   * command — the walk IS the lesson, not a teleport. Only the
   * opening's third verb uses it. */
  walkTo?: { x: number; z: number }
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
  /** The slim line at the top of the ACTIONS panel naming the
   * immediate situation in plain words — what am I doing here, at
   * a glance. Derived from real state only (presence, pending
   * threads, scene signature state); it states, never asks, and
   * never invents. See contextLineFor. */
  contextLine: string | null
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
  /* The top level is capped at six tiles now (see THE SIX-TILE
   * RULE in the derivation), and six or fewer tiles stand in the
   * calm shapes: a single pair, a 2×2, or a 3×2 — the biggest
   * tiles the panel can give them. Bigger views (an opened box
   * and its BACK tile, the investigate picker) keep the older
   * ladder: the fewest columns that hold the row ceiling. */
  if (tileCount <= 2) return { cols: 2, rows: 1 }
  if (tileCount <= 4) return { cols: 2, rows: 2 }
  if (tileCount <= 6) return { cols: 3, rows: 2 }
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
    case 'approach': case 'travel': case 'enter': case 'exit': case 'walk': return 'move'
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
  Approach: 'move', Attack: 'danger', Throw: 'danger',
  'Your Pack': 'loot', Explore: 'seek', 'Pass Time': 'rest',
  /* the leaving-and-resting box: teal while it carries routes,
   * violet in its Pass Time shape (no routes to offer) */
  'Move On': 'move',
  /* the pressure drawer (see enforceTileCap): it wears the color
   * of whatever it first absorbed, set at merge time */
  More: 'seek',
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
  /* THE SIX-TILE RULE reaches the fight too (see the derivation):
   * the fullest NPC fight — a surrender standing, a throwable in
   * hand, mending unspent — stacks eight tiles, so the boxes fold
   * into each other until six remain: Throw pours into Maneuvers
   * (a thrown stone IS a maneuver), then Maneuvers pours into
   * Position. Strike and a surrender's answers never fold — the
   * fight's heartbeat stays one tap away. Ordinary fights (five
   * tiles or fewer) never see this. */
  const foldGroupInto = (fromLabel: string, intoLabel: string) => {
    const from = out.findIndex(e => e.label === fromLabel)
    const into = out.findIndex(e => e.kind === 'group' && e.label === intoLabel)
    if (from < 0 || into < 0 || from === into) return
    const source = out[from]
    const target = out[into] as DeckGroup
    target.children = [...target.children, ...(source.kind === 'group' ? source.children : [source])]
    out.splice(from, 1)
  }
  if (out.length > 6) foldGroupInto('Throw', 'Maneuvers')
  if (out.length > 6) foldGroupInto('Maneuvers', 'Position')
  return out
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

function npcEntries(s: GameState, npc: NPCState, skipCommands: ReadonlySet<string> = new Set()): DeckEntry | null {
  if (npc.alive === false || npc.gone) return null
  if (!(NPC_SCENES[npc.id] ?? []).includes(s.scene)) return null
  const radius = INTERACTION_RADIUS[npc.id] ?? 2.5
  const d = dist(s, npc.x, npc.z)
  const first = firstName(npc.name)
  if (d > radius) {
    return { label: `Approach ${npc.name}`, command: `approach ${npc.name}`, kind: 'approach' }
  }
  const allChildren: DeckAction[] = [{ label: `Talk to ${first}`, command: `talk to ${npc.name}`, kind: 'talk' }]
  const inv = s.player.inventory
  if (npc.id === 'mara-venn') {
    if (npc.trust >= 0) allChildren.push({ label: 'Ask About Her Brother', command: 'ask Mara about her brother', kind: 'talk' })
    if (has(s, 'found_tomas_note') && !has(s, 'told_mara_note')) allChildren.push({ label: "Tell Her About Tomas's Note", command: 'tell Mara about the note', kind: 'talk' })
    if (has(s, 'found_milestone_mark') && !has(s, 'told_mara_milestone')) allChildren.push({ label: 'Tell Her About the Milestone', command: 'tell Mara about the milestone', kind: 'talk' })
    if (inv.includes('blue scarf')) allChildren.push({ label: 'Give Her the Blue Scarf', command: 'give the blue scarf to Mara', kind: 'item' })
    if (!has(s, 'mara_helped')) allChildren.push({ label: 'Offer to Help', command: 'offer to help Mara', kind: 'talk' })
    if (has(s, 'mara_wronged')) allChildren.push({ label: 'Apologize', command: 'apologize to Mara', kind: 'talk' })
    allChildren.push({ label: 'Follow Her', command: 'follow Mara', kind: 'misc' })
    allChildren.push({ label: 'Threaten Her', command: 'threaten Mara', kind: 'talk' })
  } else if (npc.id === 'old-bramble') {
    allChildren.push({ label: 'Ask About the Road', command: 'ask Old Bramble about the road', kind: 'talk' })
    allChildren.push({ label: 'Ask About the Quarry', command: 'ask Old Bramble about the quarry', kind: 'talk' })
    if (inv.includes('creased family portrait') && !has(s, 'bramble_portrait_seen')) allChildren.push({ label: 'Show the Portrait', command: 'show the portrait to Old Bramble', kind: 'talk' })
  } else if (npc.id === 'derren-holt') {
    const keepers = standingOf(s, 'quarry-keepers')
    if (keepers <= -2) {
      /* Derren has turned his back; an apology is the only door the
       * resolver leaves open at this standing. */
      return { label: npc.name, kind: 'group', children: [{ label: 'Apologize', command: 'apologize to Derren', kind: 'talk' }] }
    }
    allChildren.push({ label: 'Ask About Tomas', command: 'ask Derren about Tomas', kind: 'talk' })
    allChildren.push({ label: 'Ask About the Lights', command: 'ask Derren about the lights', kind: 'talk' })
    if (inv.includes('debt marker') && !has(s, 'debt_paid')) {
      if (!has(s, 'derren_named_debt')) allChildren.push({ label: 'Ask About the Debt Marker', command: 'ask Derren about the debt marker', kind: 'talk' })
      else allChildren.push({ label: 'Give Him the Debt Marker', command: 'give the debt marker to Derren', kind: 'item' })
    }
    if (npc.trust >= 0 && !has(s, 'derren_winch_hint')) allChildren.push({ label: 'Ask About the Winch', command: 'ask Derren about the winch', kind: 'talk' })
    if (!has(s, 'derren_helped')) allChildren.push({ label: 'Offer to Help', command: 'offer to help Derren', kind: 'talk' })
    if (has(s, 'derren_wronged')) allChildren.push({ label: 'Apologize', command: 'apologize to Derren', kind: 'talk' })
    allChildren.push({ label: 'Follow Him', command: 'follow Derren', kind: 'misc' })
    allChildren.push({ label: 'Threaten Him', command: 'threaten Derren', kind: 'talk' })
  }
  /* A thread step this person is waiting on already stands at
   * the top level as a pursue tile (see pursueActions) — the same
   * command is not offered twice. Talk always remains, so the
   * group never empties. */
  const children = allChildren.filter(a => !skipCommands.has(a.command))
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
    if (npc.alive === false || npc.gone) continue
    if (!(NPC_SCENES[npc.id] ?? []).includes(s.scene)) continue
    out.push({ label: `Attack ${npc.name}`, command: `attack ${npc.name}`, kind: 'combat' })
  }
  return out
}

function sceneEntries(s: GameState): DeckAction[] {
  /* The scene's SIGNATURE tiles only. Everything that is a thread's
   * next step — the winch, the scarf, the light, the writing, the
   * fragment, the tablet, the wallow, the stray's dinner — is
   * derived by pursueActions and stands ahead of these; what
   * remains here is the place itself: its door in and out, and the
   * anti-silence presence of its great objects once their thread
   * has been served. */
  const out: DeckAction[] = []
  if (s.scene === 'clearing' || s.scene === 'road') {
    out.push({ label: 'Enter the Shack', command: 'go in the shack', kind: 'enter', meta: 'MOVE · THE SHACK' })
  }
  if (s.scene === 'lower-passage') {
    if (dist(s, DOOR_POS.x, DOOR_POS.z) > 2.0) {
      out.push({ label: 'Approach the Stone Door', command: 'approach the stone door', kind: 'approach' })
    } else if (has(s, 'stone_door_open')) {
      out.push({ label: 'Enter the Chamber', command: 'step through the door', kind: 'enter', meta: 'MOVE · DEEP CHAMBER' })
    } else if (!s.player.inventory.includes('orange glass fragment')) {
      /* THE STUCK-AT-THE-DOOR TRAP (Jacob's live bug, reproduced by
       * playing to this exact state): standing AT the sealed door
       * without the fragment, this chain used to offer NOTHING —
       * no approach (already there), no fit (no fragment), and
       * once the door had been investigated the Investigate button
       * vanished too, leaving a room whose only verb was leaving.
       * The door must always have a presence in the deck: examining
       * it answers with the description of the orange-glass socket —
       * which is also the hint that sends the player back up to
       * the strange light. (With the fragment in hand, the pursue
       * derivation offers the Fit itself, ahead of this.) */
      out.push({ label: 'Examine the Stone Door', command: 'examine the stone door', kind: 'investigate' })
    }
    out.push({ label: 'Climb Back to the Quarry', command: 'go back up', kind: 'exit', meta: 'MOVE · THE OLD QUARRY' })
  }
  if (s.scene === 'deep-chamber') {
    if (has(s, 'found_ancient_tablet')) {
      /* The altar after the tablet: the same trap as the passage
       * door — the room's reason for existing offered no verb at
       * all once its prize was taken (and once the altar had been
       * investigated, the Investigate button was gone too). The
       * altar stays examinable, and approachable from across the
       * room: a finished room is a place you can still stand in,
       * not a bare corridor to the exit. (Before the take, the
       * pursue derivation offers the approach and the take.) */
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

/* ------------------------------------------------------------------ */
/* Pursue: the next step of every open thread, offered where it      */
/* happens (Jacob: "I have to guess what to do and it's not even     */
/* like a puzzle — it's just laid out shitty")                       */
/*                                                                   */
/* THE NO-GUESSING RULE: every open thread offers its next step as  */
/* a tile, in the place where the step happens, named for the step  */
/* itself. A step that belongs to a person stands at the top level  */
/* while you are with them (and steps out of their talk group, so   */
/* nothing is offered twice); a step that belongs to a place is an  */
/* approach while you are far from it and the step itself once you */
/* are in reach — never a tile the resolver would refuse for        */
/* distance. Steps whose moment is in your pack (the tablet that    */
/* wants reading with a new fragment beside it, the letter that     */
/* wants opening) stand wherever you are. What a pursue tile does   */
/* not cover, the LEADS journal names in plain words (nextStepFor)  */
/* and the travel tiles annotate (destinationThread).               */
/* ------------------------------------------------------------------ */

const MILESTONE_POS = { x: 6.5, z: -2 }
const WALLOW_POS = { x: 5.5, z: -6 }

const journalOpen = (s: GameState, id: string) =>
  s.journal.some(e => e.id === id && e.status === 'open')

function pursueActions(s: GameState): DeckAction[] {
  const out: DeckAction[] = []
  const inv = s.player.inventory
  const creature = (id: string) => (s.creatures ?? []).find(c => c.id === id)

  /* --- steps that belong to a person, while you are with them --- */
  const npcHere = (id: string) => {
    const npc = s.npcs.find(n => n.id === id)
    if (!npc || npc.alive === false || npc.gone) return null
    if (!(NPC_SCENES[npc.id] ?? []).includes(s.scene)) return null
    return dist(s, npc.x, npc.z) <= (INTERACTION_RADIUS[npc.id] ?? 2.5) ? npc : null
  }
  if (npcHere('mara-venn')) {
    if (has(s, 'found_tomas_note') && !has(s, 'told_mara_note')) {
      out.push({ label: "Tell Her About Tomas's Note", command: 'tell Mara about the note', kind: 'talk', meta: 'TALK · HIS OWN WORDS' })
    }
    if (has(s, 'found_milestone_mark') && !has(s, 'told_mara_milestone')) {
      out.push({ label: 'Tell Her About the Milestone', command: 'tell Mara about the milestone', kind: 'talk', meta: 'TALK · HIS INITIALS' })
    }
    if (inv.includes('blue scarf')) {
      out.push({ label: 'Give Her the Blue Scarf', command: 'give the blue scarf to Mara', kind: 'item', meta: 'LOOT · IT WAS HIS' })
    }
  }
  if (npcHere('old-bramble')) {
    if (inv.includes('creased family portrait') && !has(s, 'bramble_portrait_seen')) {
      out.push({ label: 'Show the Portrait', command: 'show the portrait to Old Bramble', kind: 'talk', meta: 'TALK · IT REMEMBERS FACES' })
    }
  }
  if (npcHere('derren-holt') && standingOf(s, 'quarry-keepers') > -2) {
    if (inv.includes('debt marker') && !has(s, 'debt_paid')) {
      if (!has(s, 'derren_named_debt')) out.push({ label: 'Ask About the Debt Marker', command: 'ask Derren about the debt marker', kind: 'talk', meta: 'TALK · THE OLD DEBT' })
      else out.push({ label: 'Give Him the Debt Marker', command: 'give the debt marker to Derren', kind: 'item', meta: 'LOOT · SETTLE IT' })
    }
  }

  /* --- steps that belong to a place --- */
  if (s.scene === 'clearing' || s.scene === 'road') {
    /* Mara's milestone (and the keepers' cache buried at its base,
     * which the same investigation turns up): the step is offered
     * from either scene the milestone stands in — as the approach
     * while it is beyond the handler's auto-approach reach, and as
     * the check itself once you are close enough that the handler
     * walks you the rest of the way. */
    const milestoneWanted =
      (journalOpen(s, 'lead-milestone') || journalOpen(s, 'commitment-mara-request') ||
        journalOpen(s, 'rumor-bramble-keepers-cache')) && !has(s, 'found_milestone_mark')
    if (milestoneWanted) {
      if (dist(s, MILESTONE_POS.x, MILESTONE_POS.z) > 4.0) {
        out.push({ label: 'Approach the Milestone', command: 'approach the milestone', kind: 'approach' })
      } else {
        out.push({ label: 'Check the Milestone', command: 'check the milestone', kind: 'investigate', meta: "INVESTIGATE · MARA'S REQUEST" })
      }
    }
  }
  if (s.scene === 'road') {
    /* The wallow gives up its fragment only with the boar off its
     * ground, and its handler only walks you in from close by —
     * approaching the wallow by name means approaching the boar,
     * so the step is offered where it can honestly be taken: in
     * the boar's own ground, in reach. From farther off, the
     * travel annotation and the journal's next step carry it. */
    const boar = creature('track-boar')
    if (boar && (!boar.alive || boar.fledDay === s.day) && !has(s, 'found_second_fragment') &&
        dist(s, WALLOW_POS.x, WALLOW_POS.z) <= 4.0) {
      out.push({ label: "Search the Boar's Wallow", command: "search the boar's wallow", kind: 'investigate', meta: 'INVESTIGATE · WHAT IT GUARDED' })
    }
  }
  /* The stray's dinner: the dog thread's step, wherever the dog
   * honestly is — on its track, or at the tree line of the place
   * it has followed you to. */
  const stray = creature('road-dog')
  if (stray?.alive && stray.fledDay !== s.day && inv.includes('dried rations') && !has(s, 'fed_road_dog')) {
    if (s.scene === 'road' || ((s.scene === 'clearing' || s.scene === 'quarry') && has(s, 'road_dog_shadowing'))) {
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
    } else {
      out.push({ label: 'Descend into the Lower Passage', command: 'descend', kind: 'enter', meta: 'MOVE · LOWER PASSAGE' })
    }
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
    if (!has(s, 'stone_door_open') && inv.includes('orange glass fragment') && dist(s, DOOR_POS.x, DOOR_POS.z) <= 2.0) {
      out.push({ label: 'Fit the Fragment into the Door', command: 'insert the orange glass fragment into the stone door', kind: 'use' })
    }
  }
  if (s.scene === 'deep-chamber' && !has(s, 'found_ancient_tablet')) {
    if (dist(s, ALTAR_POS.x, ALTAR_POS.z) <= 2.0) out.push({ label: 'Take the Ancient Tablet', command: 'take the tablet', kind: 'take' })
    else out.push({ label: 'Approach the Altar', command: 'approach the altar', kind: 'approach' })
  }

  /* --- steps that live in the pack, wherever you are standing --- */
  if (inv.includes('ancient stone tablet')) {
    const stage = (inv.includes('orange glass fragment') ? 1 : 0) + (inv.includes('veined orange fragment') ? 1 : 0)
    if ((stage >= 1 && !has(s, 'inscription_stage_1')) || (stage >= 2 && !has(s, 'inscription_stage_2'))) {
      out.push({ label: 'Read the Ancient Tablet', command: 'read the ancient stone tablet', kind: 'item', meta: 'INVESTIGATE · IT READS MORE NOW' })
    }
  }
  if (inv.includes('sealed letter') && !has(s, 'letter_opened') && journalOpen(s, 'lead-motivation-letter')) {
    out.push({ label: 'Open the Sealed Letter', command: 'open the sealed letter', kind: 'item', meta: 'INVESTIGATE · IT HAS WAITED' })
  }
  return out
}

/* Gather has folded into Your Pack (the six-tile cap leaves no
 * room for two loot boxes, and from the player's seat they were
 * always one question — what can I pick up or use?). The pack's
 * own item actions come first, then what the ground here offers,
 * then the inventory check. */
function packGroup(s: GameState, skipCommands: ReadonlySet<string> = new Set()): DeckGroup {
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
  if (s.scene === 'clearing' || s.scene === 'road' || s.scene === 'quarry') {
    if (s.scene !== 'quarry' && !inv.includes('heavy branch')) children.push({ label: 'Take a Heavy Branch', command: 'pick up a branch', kind: 'take' })
    if (!inv.includes('sturdy stick')) children.push({ label: 'Take a Sturdy Stick', command: 'pick up a stick', kind: 'take' })
    if (!inv.includes('smooth stone')) children.push({ label: 'Take a Smooth Stone', command: 'pick up a stone', kind: 'take' })
    if (!inv.includes('pinecone')) children.push({ label: 'Take a Pinecone', command: 'pick up a pinecone', kind: 'take' })
  }
  children.push({ label: 'Check My Gear', command: 'check my gear', kind: 'item' })
  /* A step already standing at the top level as a pursue tile
   * (the tablet that reads more now, the letter that wants
   * opening) is not offered a second time inside the pack. */
  return { label: 'Your Pack', kind: 'group', children: children.filter(a => !skipCommands.has(a.command)) }
}

/* What waits at a destination, when a thread does — the travel
 * tile names it, so going somewhere is a decision, not a guess.
 * First match wins; the order is the threads' urgency, not the
 * alphabet's. Null when nothing waits: the tile stays plain. */
function destinationThread(s: GameState, to: string): string | null {
  const inv = s.player.inventory
  if (to === 'road') {
    if ((journalOpen(s, 'lead-milestone') || journalOpen(s, 'commitment-mara-request')) && !has(s, 'found_milestone_mark')) return "Mara's milestone"
    if (inv.includes('blue scarf') || (has(s, 'found_tomas_note') && !has(s, 'told_mara_note'))) return 'Mara is waiting'
    const boar = (s.creatures ?? []).find(c => c.id === 'track-boar')
    if (boar && (!boar.alive || boar.fledDay === s.day) && !has(s, 'found_second_fragment')) return "the boar's wallow"
    return null
  }
  if (to === 'quarry') {
    if (!has(s, 'winch_repaired') && WINCH_KNOWLEDGE.some(f => has(s, f))) return 'the winch, and the way down'
    if (!inv.includes('blue scarf') && !has(s, 'returned_scarf')) return "Tomas's scarf"
    if (!has(s, 'studied_quarry_light')) return 'the strange light'
    if (has(s, 'winch_repaired')) return 'the way down'
    return null
  }
  return null
}

/* The leaving box: every route out of here, annotated with what
 * waits at its end, and — because leaving and letting the hours
 * go are the same decision from where the player stands — Rest
 * and Wait ride in the same box. It is called MOVE ON while it
 * carries a route; in the places with no route to offer (inside
 * the shack, below ground) it keeps its older name, PASS TIME,
 * and its violet. */
function moveOnGroup(s: GameState): DeckGroup {
  const routes: DeckAction[] = []
  /* Inside the shack there are no routes — the Leave tile is the
   * way out, and the box is Pass Time there, as it is below
   * ground. */
  if (isInsideShack(s)) {
    return {
      label: 'Pass Time', kind: 'group',
      children: [
        { label: 'Rest', command: 'rest', kind: 'rest' },
        { label: 'Wait', command: 'wait', kind: 'rest' },
      ],
    }
  }
  const annotate = (a: DeckAction, to: string): DeckAction => {
    const thread = destinationThread(s, to)
    return thread ? { ...a, label: `${a.label} (${thread})` } : a
  }
  if (s.scene === 'clearing') {
    routes.push(annotate({ label: 'Take the Road East', command: 'take the road', kind: 'travel', meta: 'MOVE · EASTBOUND TRACK' }, 'road'))
    routes.push(annotate({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel', meta: 'MOVE · THE OLD QUARRY' }, 'quarry'))
  } else if (s.scene === 'road') {
    routes.push(annotate({ label: 'Travel to the Old Quarry', command: 'travel to the quarry', kind: 'travel', meta: 'MOVE · THE OLD QUARRY' }, 'quarry'))
  } else if (s.scene === 'quarry') {
    routes.push(annotate({ label: 'Take the Road', command: 'take the road', kind: 'travel', meta: 'MOVE · EASTBOUND TRACK' }, 'road'))
  }
  const children: DeckAction[] = [
    ...routes,
    { label: 'Rest', command: 'rest', kind: 'rest' },
    { label: 'Wait', command: 'wait', kind: 'rest' },
  ]
  return { label: routes.length ? 'Move On' : 'Pass Time', kind: 'group', children }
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
    return { pendingTitle: 'THE WORLD ASKS', pending, entries: [], inCombat: false, contextLine: contextLineFor(world) }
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
      return { pendingTitle: 'WHICH ONE DO THEY PICK?', pending, entries: [], inCombat: false, contextLine: contextLineFor(world) }
    }
  }
  if (world.combat) {
    return { pendingTitle: null, pending: null, entries: paintEntries(world, combatActions(world)), inCombat: true, contextLine: contextLineFor(world) }
  }

  /* THE COLD OPEN (Stage 1): a fresh game teaches three verbs and
   * nothing else — talk, look, walk — one tile each, in the
   * clearing, until all three are done (or the player leaves the
   * clearing any other way, which opens the deck too — see
   * postProcessWorld). Pending questions and combat still win:
   * the beat can never coincide with them, but the ordering stays
   * safe. Old saves never see this gate: migration sets
   * opening_done for every save that already exists. The shack
   * is excluded: a fresh game cannot be inside it yet, and an
   * indoor deck must never be replaced by the opening three. */
  if (!has(world, 'opening_done') && world.scene === 'clearing' && !isInsideShack(world)) {
    const opening: DeckAction[] = [
      /* Talk first: the approach is part of the command, because
       * Bramble stands ~5 units from spawn and a bare "talk to"
       * would draw the resolver's too-far refusal — the walk to
       * speaking distance IS the lesson. */
      { label: 'Talk to Bramble', command: 'approach old bramble and talk to old bramble', kind: 'talk' },
      { label: 'Look at the Road', command: 'look at the road', kind: 'investigate' },
      /* Walk, not travel: the tile walks the figure to the road
       * exit (the App intercepts kind 'walk' and walks the figure
       * there); the travel command only fires on arrival. */
      { label: 'Walk to the Road', command: 'take the road', kind: 'walk', walkTo: { x: 10.5, z: -2 }, meta: 'MOVE · TAP TO WALK' },
    ]
    return { pendingTitle: null, pending: null, entries: paintEntries(world, opening), inCombat: false, contextLine: contextLineFor(world) }
  }

  /* THE SIX-TILE RULE (the tile rework): the top level is RANKED,
   * then CAPPED. Ranked: an open thread's next step first (the
   * pursue tiles — what this moment is about), then the people
   * who are here, then the place's own signature tiles, then the
   * fight that could start, then the three boxes that are always
   * true — Your Pack (Gather folded in), Explore, and Move On
   * (the routes, annotated with what waits at their end, with
   * Rest and Wait riding along). Capped: six tiles, hard — the
   * grid is a calm 3×2 at most, every label at full size. In the
   * ordinary states the ranking alone lands at six or fewer; the
   * crowded ones (the road with every thread open at once) fold
   * the tail into a single More box until the cap holds — see
   * enforceTileCap. Nothing is ever removed: a folded tile's
   * commands live one tap down, and the coverage battery still
   * resolves every one of them. */
  const pursue = isInsideShack(world) ? [] : pursueActions(world)
  const pursuedCommands = new Set(pursue.map(a => a.command))
  const entries: DeckEntry[] = []
  if (isInsideShack(world)) {
    entries.push({ label: 'Leave the Shack', command: 'go out', kind: 'exit', meta: 'MOVE · THE CLEARING' })
  } else {
    entries.push(...pursue)
    for (const npc of world.npcs) {
      const entry = npcEntries(world, npc, pursuedCommands)
      if (entry) entries.push(entry)
    }
    entries.push(...sceneEntries(world))
    /* Every attack the resolver allows in this scene — creatures
     * and people pooled — behind one Attack button when there are
     * two or more (collapseVerb). */
    entries.push(...collapseVerb('Attack', [...creatureEntries(world), ...npcAttackActions(world)]))
  }
  /* The ambient tail. EXPLORE keeps the verbs that take stock of
   * where you stand (Investigate itself, looking, searching,
   * climbing for a view); YOUR PACK and MOVE ON are derived with
   * the tail (see packGroup / moveOnGroup). */
  const explore: DeckAction[] = []
  if (investigablesHere(world).length > 0) {
    explore.push({ label: 'Investigate', command: 'investigate', kind: 'investigate' })
  }
  explore.push({ label: 'Look Around', command: 'look around', kind: 'misc' })
  explore.push({ label: 'Search the Area', command: 'search', kind: 'misc' })
  if (!isInsideShack(world) && world.scene !== 'lower-passage' && world.scene !== 'deep-chamber') {
    explore.push({ label: 'Climb for a Better View', command: 'climb', kind: 'misc' })
  }
  /* Your Pack stands ahead of Explore in the ranking — the pack
   * is personal, the exploring is ambient. Inside the shack the
   * pack stays shut, as it always has: the indoor deck is Leave,
   * Explore, Pass Time. */
  if (!isInsideShack(world)) entries.push(packGroup(world, pursuedCommands))
  entries.push({ label: 'Explore', kind: 'group', children: explore })
  entries.push(moveOnGroup(world))
  /* Approaches collapse across the whole list — scene things and
   * people alike — so the group lands where the first approach of
   * any kind sits (see collapseApproaches); then the cap folds
   * what the ranking could not. */
  const capped = enforceTileCap(collapseApproaches(entries))
  return { pendingTitle: null, pending: null, entries: paintEntries(world, capped), inCombat: false, contextLine: contextLineFor(world) }
}

/* THE CAP, enforced. Six top-level tiles, no exceptions the
 * ranking can produce: when a crowded state stacks more, the
 * ambient tail folds into a single MORE box — Explore pours into
 * Move On first (the leaving box absorbs the looking), then Your
 * Pack pours in, then the place's own door (Enter/Leave) — until
 * six remain. The pursue tiles, the people, and the Attack never
 * fold: they are what the moment is about, and the tail is what
 * yields. The merged box keeps the first absorbed box's color and
 * stands where the first absorbed box stood. */
export const TILE_TOP_CAP = 6

function enforceTileCap(entries: DeckEntry[]): DeckEntry[] {
  const out = [...entries]
  const groupIndex = (label: string) => out.findIndex(e => e.kind === 'group' && e.label === label)
  const mergeIntoMore = (labels: string[]) => {
    const indexes = labels
      .map(label => out.findIndex(e => (e.kind === 'group' && e.label === label) || e.label === label))
      .filter(i => i >= 0)
      .sort((a, b) => a - b)
    if (indexes.length < 1) return false
    const first = indexes[0]
    const children: DeckAction[] = []
    let color: TileColor | undefined
    for (const i of indexes) {
      const entry = out[i]
      color = color ?? entry.color
      children.push(...(entry.kind === 'group' ? entry.children : [entry]))
    }
    const more: DeckGroup = { label: 'More', kind: 'group', children, color }
    for (const i of [...indexes].sort((a, b) => b - a)) out.splice(i, 1)
    out.splice(first, 0, more)
    return true
  }
  if (out.length > TILE_TOP_CAP) {
    /* Explore + Move On (either name it wears) pour into More. */
    const exploreAt = groupIndex('Explore')
    const moveLabel = groupIndex('Move On') >= 0 ? 'Move On' : 'Pass Time'
    if (exploreAt >= 0 && groupIndex(moveLabel) >= 0) mergeIntoMore(['Explore', moveLabel])
  }
  if (out.length > TILE_TOP_CAP) mergeIntoMore(['Your Pack', 'More'])
  if (out.length > TILE_TOP_CAP) {
    const doors = out.filter(e => e.kind !== 'group' && (e.kind === 'enter' || e.kind === 'exit')).map(e => e.label)
    if (doors.length) mergeIntoMore([...doors, 'More'])
  }
  return out
}

/* ------------------------------------------------------------------ */
/* The context line: what am I doing here, at a glance               */
/*                                                                   */
/* A slim line at the top of the ACTIONS panel naming the          */
/* immediate situation in plain words. It is derived from the      */
/* same truths as the tiles — a fight, a pending question, an      */
/* unanswered thread, a presence, the scene's signature state —    */
/* first match wins, and it only ever STATES: the deck does not    */
/* ask questions, and this line does not invent. When nothing      */
/* presses, it names the place's quiet fact.                       */
/* ------------------------------------------------------------------ */

export function contextLineFor(s: GameState): string {
  const inv = s.player.inventory
  if (s.combat) {
    const opp = s.combat.opponents[0]
    if (s.combat.surrenderOffer) return `${opp.name} wants to yield.`
    return `${opp.name} is on you.`
  }
  if (s.pendingAction) {
    if (s.pendingAction.command === "take up Mara's request") return 'Mara is waiting on your word.'
    if (s.pendingAction.command === 'show Derren the tablet') return 'Derren is waiting to see what you took.'
    return 'The world is waiting on your answer.'
  }
  if (s.pendingInvestigate && s.pendingInvestigate.length > 0) return 'Something here wants a closer look.'
  /* the early pulse is news while it is fresh (30 game-minutes):
   * the light, and Mara watching it too */
  const maraForFlare = s.npcs.find(n => n.id === 'mara-venn')
  if (has(s, 'quarry_light_flared') && s.minutesElapsed >= 1110 && s.minutesElapsed < 1140 && maraForFlare?.alive !== false && !maraForFlare?.gone) return 'An orange light flared over the quarry ridge. On the road, Mara watches the light too.'
  /* the hot threads first — the ones with a step standing open */
  if (has(s, 'found_tomas_note') && !has(s, 'told_mara_note')) return "You are carrying word of Tomas that Mara hasn't heard."
  if (inv.includes('blue scarf')) return "Tomas's scarf is in your pack, and Mara doesn't know yet."
  if (s.scene === 'quarry' && !has(s, 'winch_repaired')) return "Derren's winch is jammed."
  if (has(s, 'found_ancient_tablet') && !has(s, 'derren_confronted')) return "Derren doesn't know about the tablet. Yet."
  if ((journalOpen(s, 'lead-milestone') || journalOpen(s, 'commitment-mara-request')) && !has(s, 'found_milestone_mark')) {
    return 'Mara is waiting by the track.'
  }
  if (has(s, 'road_dog_shadowing') && ['clearing', 'road', 'quarry'].includes(s.scene)) return 'The stray is watching you.'
  if (has(s, 'mara_went_alone')) return 'Mara went to the milestone herself. It cost her.'
  /* presence, then the place itself */
  const present = (id: string) => {
    const npc = s.npcs.find(n => n.id === id)
    return !!npc && npc.alive !== false && !npc.gone && (NPC_SCENES[npc.id] ?? []).includes(s.scene)
  }
  /* the soft deadline, telegraphed (2 of 3): day 1, Mara present,
   * her trust still unearned — the line stops showing the moment
   * any single kind act earns it */
  const mara = s.npcs.find(n => n.id === 'mara-venn')
  if (s.day === 1 && present('mara-venn') && (mara?.trust ?? 0) < 1 && !has(s, 'mara_left_at_dawn')) return 'Mara leaves at dawn unless she trusts you.'
  if (present('mara-venn')) return 'Mara is watching the road.'
  if (present('derren-holt')) return 'Derren is watching his quarry.'
  if (present('old-bramble')) return 'Old Bramble has stood here longer than the road.'
  if (isInsideShack(s)) return 'The shack is quiet. The road is not.'
  switch (s.scene) {
    case 'road': {
      const boar = (s.creatures ?? []).find(c => c.id === 'track-boar')
      return boar?.alive && boar.fledDay !== s.day ? 'The track runs east, and the boar owns part of it.' : 'The track runs east.'
    }
    case 'lower-passage':
      return has(s, 'stone_door_open') ? 'The stone door stands open below.' : 'The stone door is shut, and patient.'
    case 'deep-chamber':
      return has(s, 'found_ancient_tablet') ? 'The altar is empty now. The chamber remembers it full.' : 'The altar is still holding something.'
    default:
      return 'The clearing is quiet — for the clearing.'
  }
}

/* ------------------------------------------------------------------ */
/* LEADS: every open thread names its next step                      */
/*                                                                   */
/* The journal's other half of the no-guessing rule. A pursue tile */
/* offers the step where it happens; where the step is ELSEWHERE,  */
/* the lead itself says where, in plain words — derived here from  */
/* the same thread state the engine tracks (flags, inventory, the  */
/* journal's own statuses), never hand-written per save. Returns   */
/* null when the thread has no next step to name: it is resolved,  */
/* or it is a record, not a thread. The App renders the step under */
/* the entry's name in the journal (the LEADS panel).              */
/* ------------------------------------------------------------------ */

export function nextStepFor(s: GameState, entry: { id: string; status: string }): string | null {
  if (entry.status !== 'open' && entry.status !== 'confirmed') return null
  const inv = s.player.inventory
  const hasTablet = inv.includes('ancient stone tablet')
  const stage = (inv.includes('orange glass fragment') ? 1 : 0) + (inv.includes('veined orange fragment') ? 1 : 0)
  const readStep = !hasTablet
    ? 'Next: find the ancient tablet, deep below the Old Quarry — and read its inscription with both orange fragments held near.'
    : stage >= 2
      ? null
      : stage === 1
        ? 'Next: find the second fragment — the boar on the Eastbound Track has been guarding one — then read the tablet again.'
        : 'Next: the inscription wakes beside orange glass — the strange light at the Old Quarry leaves a fragment behind.'
  switch (entry.id) {
    case 'lead-tomas-venn':
    case 'commitment-mara-venn': {
      if (has(s, 'found_tomas_note') && !has(s, 'told_mara_note')) return "Next: tell Mara about Tomas's note — she's by the Eastbound Track."
      if (!has(s, 'found_tomas_note')) return "Next: follow Tomas's trail — his scarf lies at the Old Quarry, and Derren saw him go below."
      if (!has(s, 'entered_deep_chamber')) return 'Next: follow him down — through the Lower Passage, past the stone door.'
      return null
    }
    case 'lead-milestone':
    case 'commitment-mara-request': {
      if (!has(s, 'found_milestone_mark')) return "Next: check the milestone, east of the clearing where the road turns — the Eastbound Track."
      if (!has(s, 'told_mara_milestone')) return "Next: tell Mara what you found — she's by the Eastbound Track."
      return null
    }
    case 'lead-tomass-scarf': {
      if (!inv.includes('blue scarf') && !has(s, 'returned_scarf')) return 'Next: take the blue scarf at the Old Quarry.'
      if (inv.includes('blue scarf')) return "Next: give the blue scarf to Mara — she's by the Eastbound Track."
      return null
    }
    case 'lead-lower-passage':
    case 'commitment-derren-holt': {
      if (!WINCH_KNOWLEDGE.some(f => has(s, f)) && !has(s, 'winch_repaired')) return 'Next: learn how the winch works — Derren keeps it, at the Old Quarry.'
      if (!has(s, 'winch_repaired')) return 'Next: repair the winch at the Old Quarry.'
      if (!has(s, 'entered_lower_passage')) return 'Next: descend at the quarry winch, into the Lower Passage.'
      if (!has(s, 'found_tomas_note')) return 'Next: read the scratched writing in the Lower Passage.'
      return null
    }
    case 'lead-motivation-lost': {
      if (!has(s, 'bramble_portrait_seen')) return 'Next: show the portrait to Old Bramble — it stands in the Clearing, and it remembers faces.'
      if (!has(s, 'lost_payoff')) return readStep ?? 'Next: read the tablet again — the deep keeps names, and one of them is theirs.'
      return null
    }
    case 'lead-motivation-debt': {
      if (!has(s, 'derren_named_debt')) return "Next: show the debt marker to Derren Holt, at the Old Quarry."
      if (!has(s, 'debt_paid')) return "Next: give the debt marker to Derren — he is what's left of the company."
      return null
    }
    case 'lead-motivation-lights': {
      if (!has(s, 'studied_quarry_light')) return 'Next: study the strange light at the Old Quarry.'
      if (!has(s, 'lights_payoff')) return readStep ?? 'Next: the notebook and the inscription are the same drawing. Sit with that.'
      return null
    }
    case 'lead-motivation-letter':
      return "Next: open the sealed letter — it's in your pack. Whatever it says, it has waited this long."
    case 'lead-motivation-path':
      return 'Next: nothing. Do something that matters — return a scarf, open a sealed door, take the tablet — and the road will notice.'
    case 'lead-mara-deadline':
      return 'Next: earn her trust before dawn — help her, bring her word of Tomas, or return what was his.'
    case 'rumor-bramble-keepers-cache': {
      if (!has(s, 'cache_looted')) return 'Next: dig at the milestone, east of the clearing — the keepers buried it at its base.'
      return null
    }
    case 'discovery-ancient-tablet': {
      if (!has(s, 'derren_confronted')) return 'Next: Derren will come up looking for what you took. And the inscription reads more with both fragments held near — it is in your pack.'
      return readStep
    }
    case 'discovery-second-fragment':
      return hasTablet && !has(s, 'inscription_stage_2') ? 'Next: read the ancient tablet with both fragments held near.' : null
    case 'discovery-orange-glass':
      return !has(s, 'stone_door_open') ? 'Next: the stone door in the Lower Passage has a socket shaped like this glass.' : null
    case 'discovery-stray-shadow':
      return !has(s, 'fed_road_dog') ? 'Next: feed it dried rations, if you have them — it remembers meals.' : null
    default:
      return null
  }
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
 * resolver gates them on. Exported for the sim's exit hotspots: a
 * tap on a scene-edge marker dispatches exactly the command the
 * travel tiles would. */
export function routeCommand(world: GameState, to: string): string | null {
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
