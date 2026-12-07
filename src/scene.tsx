import { useEffect, useRef } from 'react'
import type { GameState } from './engine'
import { PERSON_APPROACH_STOP, playerWeapon } from './engine'
import { MAP_EDGES, routeCommand } from './deck'

/**
 * The three simulation viewports. All of them draw ONLY what the engine
 * state places in the world — same actors, same props, same clock.
 *
 *  - SceneView (main): the hero camera — a third-person ground camera in
 *    the Valheim / Grounded mould. It follows the player tightly: the
 *    player is big, anchored at screen centre in the lower foreground,
 *    and the world scrolls past them through the stage projection.
 *    Its backdrop is painted in screen space — the mountain ranges
 *    live in a fixed band at the very top of the frame (composition
 *    round 2) — a fog bank sits on that band's base line, and dark
 *    grass silhouettes frame the bottom corners. (It used to be a
 *    wide resting stage; Jacob asked for the close follow camera
 *    instead.)
 *  - SceneView (cine): the same diorama under a continuous cinematic
 *    ORBIT — a true 360° revolution of the whole WORLD around the
 *    player, drone-style, one turn per ~24s: every prop and actor is
 *    projected through a rotating frame centred on the player (see
 *    cineProject), so the shack and the trees swing behind the
 *    player, around the far side, and sweep past in front, while the
 *    parallax layers drift in the same direction underneath. The
 *    PLAYER is the focal point 24/7 — the camera follows the player
 *    and the orbit revolves the world around them; it never wanders
 *    off on its own. It eases to a stop when a fight is active or an
 *    overlay is open, still framed on the player. The cinematic view
 *    is a presentational camera by design: the main and first-person
 *    views remain the truthful projections.
 *  - FirstPersonView: what the character sees, projected from the player's
 *    engine position and facing (facing is renderer view-state derived from
 *    the player's real movement; it is never written to the save).
 *
 * Every canvas has a fixed internal resolution and is displayed at the
 * largest INTEGER scale that fits its box, letterboxed. Pixels are never
 * stretched — fractional/non-uniform scaling was the old build's distortion
 * bug and it does not come back. The three-view unit is then scaled as ONE
 * image by a single uniform transform (see fitUnit): it shrinks when even
 * scale 1 cannot fit a small screen, and it GROWS to fill the sim zone on
 * larger ones — the displays always occupy the zone, the unit never clips
 * and never spills over the panel, and no canvas is ever scaled alone.
 * Whatever margin the zone's aspect still leaves is painted by
 * ZoneBackdrop in the game's own background colour (#07080d) — the
 * margin around the displays is the app's ground, not more scene.
 */

export const VIEW_W = 480
export const VIEW_H = 270
/* The side strips are NARROWER than the main display now (Jacob:
 * "will that main box be big enough to click and navigate?" — the
 * signature is three views at once, not three EQUAL views). Main
 * keeps its 480-wide close framing; the sides step back to 176, so
 * at Jacob's iPad size the unit's width stops being the limiter and
 * the main display grows from ~553px to ~619px wide at 1180×700
 * (~673px at 1180×820). The cinematic span this pins is ~8 world
 * units across (was ~12); the orbit still revolves the whole world,
 * in a narrower frame. */
export const SIDE_W = 176
export const SIDE_H = 270
/** Expanded navigation mode: the side views shrink to thumbnails
 * while Main takes the room — see EXPANDED_UNIT_W. */
export const EXPANDED_SIDE_W = 96

const NPC_SCENES: Record<string, string[]> = {
  'mara-venn': ['clearing', 'road'],
  'old-bramble': ['clearing', 'road'],
  'derren-holt': ['quarry'],
}

const SCENE_NAMES: Record<string, string> = {
  clearing: 'The Clearing',
  road: 'The Eastbound Track',
  quarry: 'The Old Quarry',
  'lower-passage': 'The Lower Passage',
  'deep-chamber': 'The Deep Chamber',
}
export const sceneName = (scene: string) => SCENE_NAMES[scene] ?? scene

/* Deterministic per-scene scatter so the set dressing never jumps between frames. */
const seeded = (seed: number) => {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const sceneSeed = (scene: string) => {
  let h = 2166136261
  for (let i = 0; i < scene.length; i++) h = Math.imul(h ^ scene.charCodeAt(i), 16777619)
  return h >>> 0
}

type Palette = {
  skyTop: string; skyLow: string; farFar: string; far: string; farSoft: string
  ground: string; groundDark: string; groundLight: string
  dark: number; warm: string; warmAlpha: number
}

/* hex colour → rgba() string, for haze bands and glows */
const hexA = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

const DAY_PHASE = (hour: number): 'night' | 'dawn' | 'day' | 'dusk' =>
  hour >= 21 || hour < 5 ? 'night' : hour < 8 ? 'dawn' : hour < 17 ? 'day' : hour < 21 ? 'dusk' : 'night'

function palette(scene: string, hour: number): Palette {
  const phase = DAY_PHASE(hour)
  const interior = scene === 'lower-passage' || scene === 'deep-chamber'
  if (interior) {
    /* The underground is lit by the motif itself — the crystal
     * veins' ember light — so its rock is warm charcoal-browns,
     * not the blue-grey it wore when the light was blue. */
    return {
      skyTop: '#17110b', skyLow: '#2b2013', farFar: '#2e2115', far: '#20180f', farSoft: '#3a2a18',
      ground: '#55504b', groundDark: '#403a35', groundLight: '#6b6259',
      dark: 0.25, warm: EMBER.base, warmAlpha: 0.05,
    }
  }
  /* Committed art direction: warm key light against cool shadow. Gold dawn,
   * bright noon, amber dusk, blue night — each phase has its own sky, its
   * own ridge haze, and its own ground temperature. */
  const sky: Record<string, [string, string]> = {
    night: ['#0e1830', '#27395c'],
    dawn: ['#3d3a5e', '#e08a54'],
    day: ['#5f97cc', '#d2e6d6'],
    dusk: ['#3f3358', '#e07f4a'],
  }
  const ridge: Record<string, [string, string, string]> = {
    night: ['#2a3c5e', '#1e2c44', '#2c405f'],
    dawn: ['#93819b', '#6d6a8c', '#7d7a94'],
    day: ['#9dbfa9', '#6f9a8c', '#87ab97'],
    dusk: ['#8a6a80', '#5f5474', '#746482'],
  }
  const base: [string, string, string] = scene === 'quarry'
    ? ['#97836a', '#7d6c54', '#ab9878']
    : ['#64914c', '#4f7a3a', '#7cab5c']
  return {
    skyTop: sky[phase][0], skyLow: sky[phase][1],
    farFar: ridge[phase][0], far: ridge[phase][1], farSoft: ridge[phase][2],
    ground: base[0], groundDark: base[1], groundLight: base[2],
    dark: phase === 'night' ? 0.42 : phase === 'day' ? 0 : 0.14,
    warm: phase === 'dawn' ? '#ffb066' : '#ff9e57',
    warmAlpha: phase === 'dawn' || phase === 'dusk' ? 0.16 : 0,
  }
}

type Ctx = CanvasRenderingContext2D
const rect = (ctx: Ctx, x: number, y: number, w: number, h: number, c: string) => {
  ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
}
const poly = (ctx: Ctx, pts: number[][], c: string) => {
  ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1])
  pts.slice(1).forEach(([x, y]) => ctx.lineTo(x, y)); ctx.closePath(); ctx.fill()
}
/** A filled pixel disc, rasterised row by row so it stays crisp at
 * integer scales. The moon used to be drawn as stacked squares and
 * read as a broken-image placeholder; it is round now. */
const disc = (ctx: Ctx, cx: number, cy: number, r: number, c: string) => {
  ctx.fillStyle = c
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy))
    ctx.fillRect(Math.round(cx - half), Math.round(cy + dy), half * 2 + 1, 1)
  }
}
/** The moon: a soft glow, a round pale disc, and darker craters. */
export const drawMoon = (ctx: Ctx, cx: number, cy: number, r: number) => {
  disc(ctx, cx, cy, r + 5, 'rgba(232,223,194,0.08)')
  disc(ctx, cx, cy, r + 3, 'rgba(232,223,194,0.16)')
  disc(ctx, cx, cy, r, '#e8dfc2')
  disc(ctx, cx - Math.round(r * 0.35), cy - Math.round(r * 0.25), Math.max(1, Math.round(r * 0.22)), '#cfc39f')
  disc(ctx, cx + Math.round(r * 0.3), cy + Math.round(r * 0.32), Math.max(1, Math.round(r * 0.16)), '#cfc39f')
  disc(ctx, cx + Math.round(r * 0.45), cy - Math.round(r * 0.45), Math.max(1, Math.round(r * 0.13)), '#d8cfae')
}

/* ---- shared set dressing (single source of truth for both third-person
 *      and first-person views — if it isn't listed here, it isn't drawn) -- */
const TREES: Array<[number, number, number]> = [[-9, -6, 1.1], [-7, 1, 1.25], [8.5, -7, 1.05], [10, 0, 1.3], [-11, -2, 0.95], [6.5, 3.5, 1.15], [-6, -9.5, 0.9], [11.5, -4, 1.0]]
const PILLARS: Array<[number, number, number, boolean]> = [[-7.5, -8.5, 52, true], [-3.5, -9.5, 66, false], [1.5, -9, 44, true], [6, -9.5, 58, false], [9.5, -8, 38, true]]
const SHACK_POS: [number, number] = [-4.1, -1.8]
const WINCH_POS: [number, number] = [-2.8, -2.5]
const SCARF_POS: [number, number] = [1.4, -3.5]
const DOG_POS: [number, number] = [3.4, -5.2]
const BOAR_POS: [number, number] = [5.5, -6]
export const ROAD_DOG_POS: [number, number] = [2.2, -3.4]
/** Where the quarry's strange lights hover: three anchors around
 * the pit, the middle one on the engine's own strange-light spot
 * (-1.5, -5.5). They are drawn through the frame's projection in
 * the y-sorted pass — world objects, not screen decoration. */
export const STRANGE_LIGHT_ANCHORS: Array<[number, number]> = [[-2.6, -6.4], [-1.5, -5.5], [-0.2, -6.7]]
const DOOR_POS: [number, number] = [0, -10]
const ALTAR_POS: [number, number] = [0, -5]

/* =========================================================================
 * Character art — hand-tuned pixel figures, drawn in FOUR tones per
 * material (deep / shadow / base / highlight) with a committed key light
 * from the upper right: the deep tone anchors the far-left edge, shadow
 * masses sit left, highlights right, and a 1px rim of the phase's light
 * colour finishes the lit edge. Faces carry brow, nose and mouth
 * pixels; gear (satchel strap, belt knife, lantern ironwork) is drawn,
 * not implied. The player's cloak base rect (10×13, #355c78) and the
 * dog's body rect (15 wide, #6e5a49) are load-bearing — the smoke pass
 * measures them — so shading is layered around those anchors, never
 * over them. (Detail round: Jacob — "make the pixels and graphics
 * better. Still 2D, but more detailed." Same sprites, finer work:
 * extra tones, texture ticks and accents chosen to read at display
 * size, not noise sprinkled over them.)
 * ========================================================================= */

type PersonOpts = {
  base: string; shadow: string; light: string; trim: string; deep?: string
  skin: string; skinShadow: string; hair: string; hairLight?: string
  head: 'hood' | 'hair' | 'hat'; hat?: string; beard?: string; broad?: boolean
  satchel?: boolean
  bob: number; walk: number; lantern?: boolean
  look?: number; flicker?: number; sway?: number; rim?: string
}

/** THE player's figure — one appearance, everywhere. The sim has
 * always drawn the player in this blue (cloak base #355c78): the
 * outdoor stage, the shack interior, and every portrait go through
 * this single definition, so the character on the deck can never
 * drift from the character in the world. (The portrait once picked
 * its colours from the character's BACKGROUND instead — a Soldier
 * background painted it brown while the world stayed blue. Jacob
 * caught it: "it's showing a brown clothed character when mine is
 * blue." Background is a history, not a wardrobe.) */
export const PLAYER_FIGURE: Pick<PersonOpts, 'base' | 'shadow' | 'light' | 'trim' | 'deep' | 'skin' | 'skinShadow' | 'hair' | 'head' | 'satchel'> = {
  base: '#355c78', shadow: '#24425c', light: '#527fa6', trim: '#c9a45c', deep: '#1a3247',
  skin: '#e2ab7d', skinShadow: '#c68c5c', hair: '#514238', head: 'hood', satchel: true,
}

function drawPerson(ctx: Ctx, x: number, foot: number, o: PersonOpts) {
  const y = foot + o.bob
  const look = o.look ?? 0
  const tw = o.broad ? 12 : 10
  const tx = x - tw / 2
  /* cast shadow — soft ellipse, light-direction consistent */
  ctx.fillStyle = 'rgba(10,14,10,0.30)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, o.broad ? 9.5 : 8.5, 2.4, 0, 0, Math.PI * 2); ctx.fill()

  /* walk: a four-beat cycle quantised from the phase — legs alternate
   * forward/back with a 1px lift on the passing leg; idle stands square */
  const sw = o.walk ? Math.sin(o.walk) : 0
  const legA = sw > 0.45 ? 2 : sw < -0.45 ? -2 : 0
  const legB = -legA
  const leg = (lx: number, off: number) => {
    const lift = off !== 0 ? 1 : 0
    rect(ctx, lx, y - 8, 3, 7 - lift, off > 0 ? '#463a30' : '#3a2f26')
    rect(ctx, lx - (off < 0 ? 1 : 0) + (off > 0 ? 1 : 0), y - 2 - lift, 4, 2, '#241d17')
    rect(ctx, lx - (off < 0 ? 1 : 0) + (off > 0 ? 1 : 0) + 3, y - 2 - lift, 1, 1, '#3d322a') // boot toe catches the light
  }
  leg(x - 4, legA)
  leg(x + 1, legB)

  /* long hair falls behind the shoulders (Mara) */
  if (o.head === 'hair') {
    rect(ctx, tx - 1, y - 24, 2, 13, o.hair)
    rect(ctx, tx + tw - 1, y - 24, 2, 13, o.hair)
    rect(ctx, tx - 1, y - 24, 1, 13, o.hairLight ?? o.hair)
  }
  /* hood mass behind the face (the player) */
  if (o.head === 'hood') {
    rect(ctx, x - 6, y - 29, 12, 12, o.shadow)
    rect(ctx, x - 8, y - 26, 2, 5, o.shadow)
  }
  /* satchel on the player's hip, under the arm */
  if (o.satchel) {
    rect(ctx, x - 9, y - 15, 4, 6, '#6e5136')
    rect(ctx, x - 9, y - 15, 4, 2, '#543e28')
    rect(ctx, x - 6, y - 18, 2, 4, '#543e28')
  }

  /* torso: base mass, then deep edge / shadow left / light right,
     hem, belt, detail — four tones on one cloak */
  rect(ctx, tx, y - 19, tw, 13, o.base)
  rect(ctx, tx, y - 19, 3, 13, o.shadow)
  rect(ctx, tx, y - 19, 1, 13, o.deep ?? o.shadow)
  rect(ctx, tx + tw - 2, y - 19, 2, 13, o.light)
  rect(ctx, tx - 1, y - 6, tw + 2, 2, o.shadow)               // cloak hem
  rect(ctx, tx - 1, y - 6, tw + 2, 1, o.light)                // hem catches light
  rect(ctx, tx, y - 11, tw, 2, '#4a3826')                     // belt
  rect(ctx, x - 1, y - 11, 2, 2, o.trim)                      // buckle
  rect(ctx, tx + 2, y - 19, tw - 4, 1, o.trim)                // collar
  if (o.head === 'hood') rect(ctx, x, y - 18, 1, 7, o.shadow) // cloak front seam
  if (o.head === 'hair') {                                    // Mara's gold cloak edging
    rect(ctx, tx + 1, y - 18, 1, 8, o.trim)
    rect(ctx, tx + tw - 2, y - 18, 1, 8, o.trim)
  }
  if (o.broad) {                                              // Derren's work strap + buttons
    rect(ctx, x + 1, y - 18, 2, 7, '#4a3826')
    rect(ctx, x - 3, y - 16, 1, 1, o.trim); rect(ctx, x - 3, y - 13, 1, 1, o.trim)
  }
  if (o.satchel) rect(ctx, x + 3, y - 10, 1, 3, '#aebac4')    // belt knife glint
  if (o.satchel) {                                            // the satchel strap, worn diagonal
    rect(ctx, tx + 2, y - 18, 2, 2, '#4a3826'); rect(ctx, tx + 4, y - 15, 2, 2, '#4a3826'); rect(ctx, tx + 6, y - 12, 2, 2, '#4a3826')
  }

  /* arms: sleeves swing against the legs; hands are skin */
  const arm = (ax: number, off: number, sleeve: string) => {
    const lift = Math.round(off * 0.5)
    rect(ctx, ax, y - 18 - lift, 2, 8, sleeve)
    rect(ctx, ax, y - 10 - lift, 2, 2, o.skin)
  }
  arm(tx - 2, legB, o.shadow)
  if (!o.lantern) arm(tx + tw, legA, o.base)

  /* head */
  rect(ctx, x - 2, y - 21, 4, 2, o.skinShadow)                // neck
  rect(ctx, x - 3, y - 27, 7, 7, o.skin)                      // face
  rect(ctx, x - 3, y - 27, 2, 7, o.skinShadow)                // face in shadow
  rect(ctx, x + 2, y - 27, 1, 5, '#f2c894')                   // face highlight
  if (o.head !== 'hat') { rect(ctx, x - 3 + look, y - 24, 3, 1, o.hair); rect(ctx, x + 1 + look, y - 24, 3, 1, o.hair) } // brows
  rect(ctx, x - 1 + look, y - 23, 1, 2, '#2a2019')            // eyes
  rect(ctx, x + 2 + look, y - 23, 1, 2, '#2a2019')
  rect(ctx, x + look, y - 22, 1, 1, o.skinShadow)             // nose
  if (!o.beard) rect(ctx, x + look, y - 21, 2, 1, o.skinShadow) // mouth
  if (o.head === 'hair') {
    rect(ctx, x - 3 + look, y - 28, 7, 3, o.hair)
    rect(ctx, x - 3 + look, y - 28, 7, 1, o.hairLight ?? o.hair)
    rect(ctx, x - 3 + look, y - 25, 1, 4, o.hair)
    rect(ctx, x + 3 + look, y - 25, 1, 4, o.hair)
    /* strands falling through the back hair — the deep tone again */
    rect(ctx, tx, y - 22, 1, 9, '#2a1c26'); rect(ctx, tx + tw - 1, y - 22, 1, 9, '#2a1c26')
  }
  if (o.head === 'hood') {
    rect(ctx, x - 6, y - 30, 12, 3, o.base)
    rect(ctx, x - 6, y - 30, 12, 1, o.light)
    rect(ctx, x - 6, y - 27, 2, 9, o.base)
    rect(ctx, x + 4, y - 27, 2, 9, o.base)
    rect(ctx, x - 4, y - 27, 1, 6, o.shadow)
    rect(ctx, x + 3, y - 27, 1, 6, o.base)
  }
  if (o.head === 'hat') {
    rect(ctx, x - 4, y - 30, 9, 5, o.hat ?? '#5d4a33')
    rect(ctx, x - 4, y - 30, 9, 1, '#77603f')
    rect(ctx, x + 2, y - 29, 3, 4, '#4e3c27')                 // crown falls into shade on the right
    rect(ctx, x - 4, y - 26, 9, 1, o.trim)
    rect(ctx, x - 7, y - 25, 14, 2, '#463723')
    rect(ctx, x - 7, y - 25, 14, 1, o.hat ?? '#5d4a33')
  }
  if (o.beard) {
    rect(ctx, x - 3, y - 22, 7, 3, o.beard)
    rect(ctx, x - 1, y - 21, 3, 1, '#c3c9cf')
    rect(ctx, x - 2, y - 19, 5, 1, o.beard)
    rect(ctx, x - 3, y - 22, 1, 3, '#7e858c'); rect(ctx, x - 2, y - 19, 5, 1, '#7e858c') // the beard's shaded side and underside
  }

  /* rim light down the lit edge — the phase's light, worn thin */
  if (o.rim) {
    ctx.globalAlpha = 0.5
    rect(ctx, tx + tw - 1, y - 19, 1, 13, o.rim)
    rect(ctx, x + 3, y - 27, 1, 7, o.rim)
    ctx.globalAlpha = 1
  }

  /* Mara's lantern: iron frame, guttering glass, warm core — a separate
   * glowing element hung from her hand, swaying as she walks */
  if (o.lantern) {
    arm(tx + tw, 0, o.base)
    const lx = x + 10 + (o.sway ?? 0)
    const fl = o.flicker ?? 0.5
    rect(ctx, lx - 4, y - 11, 3, 1, '#2e2620')
    rect(ctx, lx - 1, y - 12, 1, 3, '#2e2620')
    rect(ctx, lx - 3, y - 10, 7, 1, '#2e2620')
    rect(ctx, lx - 3, y - 9, 1, 6, '#2e2620'); rect(ctx, lx + 3, y - 9, 1, 6, '#2e2620')
    rect(ctx, lx - 2, y - 9, 5, 6, fl > 0.75 ? '#fff3c4' : fl > 0.4 ? '#ffe9b0' : '#ffd98a')
    rect(ctx, lx, y - 8, 2, 4, '#fff8dc')
    rect(ctx, lx - 3, y - 3, 7, 1, '#2e2620')
  }
}


/** A native-pixel portrait of the player's character, drawn from
 * PLAYER_FIGURE — the exact figure the sim draws — so the portrait
 * IS the character in the world (blue cloak and all), whatever
 * background they were created with. Two framings: 'full', the
 * whole figure (the inventory screen's character stage), and
 * 'bust', a close crop on the head and shoulders — the deck's YOU
 * card wants a face, not a figure: the model is a visual presence
 * there, not an information element. */
export function CharacterModel({ background = 'Wanderer', variant = 'full' }: { background?: string; variant?: 'full' | 'bust' }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (variant === 'bust') {
      /* The medallion's ground (Jacob's face-card redesign): the
       * bust no longer floats on transparency inside its frame —
       * it stands against a dusk scene tint, three quiet bands of
       * deepening colour with a warm lantern glow haloed behind
       * the head, painted in canvas space before the figure's lens
       * transform. The CSS frame and the engraved name plaque in
       * App/style.css complete the card; the figure itself is the
       * same PLAYER_FIGURE the sim draws. */
      rect(ctx, 0, 0, 200, 54, '#2c3648')
      rect(ctx, 0, 54, 200, 44, '#4a4453')
      rect(ctx, 0, 98, 200, 52, '#5d5348')
      rect(ctx, 0, 96, 200, 2, 'rgba(20,16,10,0.35)') // the ground line the shoulders sit against
      ctx.fillStyle = 'rgba(232,179,75,0.16)'
      ctx.beginPath(); ctx.ellipse(100, 62, 47, 41, 0, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(232,179,75,0.14)'
      ctx.beginPath(); ctx.ellipse(100, 62, 31, 27, 0, 0, Math.PI * 2); ctx.fill()
    }
    ctx.save()
    if (variant === 'bust') {
      /* drawPerson paints the figure around (20, foot 44): the head
       * and shoulders live in figure x 10–30, y 13–29. A ×9 lens
       * with the hood's crown set just under the top edge puts the
       * face at the canvas's centre and the shoulders at its foot —
       * nothing else of the figure survives the crop. */
      ctx.translate(-80, -120)
      ctx.scale(9, 9)
    } else {
      ctx.translate(0, 4)
      ctx.scale(4, 4)
    }
    drawPerson(ctx, 20, 44, { ...PLAYER_FIGURE, bob: 0, walk: 0, rim: '#d9e8ed' })
    ctx.restore()
  }, [background, variant])
  return variant === 'bust'
    ? <canvas ref={canvasRef} width={200} height={150} className="character-model bust" aria-label={`${background} character portrait`} />
    : <canvas ref={canvasRef} width={160} height={192} className="character-model" aria-label={`${background} character portrait`} />
}

/* ---------- the light motif ----------
 * The mystery's light — the strange lights over the quarry, the
 * glass shard, the rune door's fire, the narrator's halo — burns
 * ORANGE (Jacob's overhaul: "anything to do with the blue lights
 * and shards etc. has to instead be a pretty orange"). One ember
 * family, spent everywhere the motif appears, so the light over
 * the pit, the shard in the pack and the face that narrates them
 * are all the same fire. (The player's blue cloak is his
 * character, not the motif, and stays blue; the quarry's blue
 * scarf is a scarf, and stays too.) */
export const EMBER = {
  core: '#ffe9c4',    // the hottest point — wisp hearts, lit glyphs
  bright: '#ffc46b',  // runes awake, glints while speaking
  base: '#ff9a3c',    // the motif's own colour — runes at rest, the map's glint
  deep: '#e06f1f',    // the glow's falloff — halo edges
  glow: '255,154,60', // rgb triplet for rgba() glows
}

/* ---------- the narrator ----------
 * A carved stone face — an ancient ruin idol, not a person — that
 * speaks the narration from the left side of the narration box
 * (it stood at the right until Jacob moved it left to free that
 * end for the world-status box).
 * Orange light hovers around it (the game's orange-glass motif:
 * wisps in slow orbit and a halo that brightens while it speaks),
 * its eyes carry the same ember glint, and its mouth articulates
 * while the text reveal is running. The mouth is NOT animated on
 * its own schedule: the component receives `speaking` from the
 * reveal (reveal.ts) — the same state that fires the voice's
 * syllables — so face, letters and sound all start and stop
 * together. */

/** Mouth openness 0..1 at time t. Shut when the reveal is not
 * speaking; while speaking, an irregular two-sine articulation —
 * never a metronome. Pure, so the coupling is pinned by tests. */
export function narratorMouthOpenAt(tMs: number, speaking: boolean): number {
  if (!speaking) return 0
  const a = Math.sin(tMs * 0.019)
  const b = Math.sin(tMs * 0.0073 + 1.3)
  return Math.max(0, Math.min(1, 0.45 + 0.38 * a + 0.25 * b))
}

const STONE = { base: '#6f6a5e', light: '#8d8776', shadow: '#4c473e', deep: '#35322b', cavity: '#14100c' }

export function paintNarratorFace(ctx: Ctx, tMs: number, speaking: boolean) {
  const W = 120, H = 120
  const mouth = narratorMouthOpenAt(tMs, speaking)
  const glowPulse = 0.5 + 0.5 * Math.sin(tMs * 0.0016)
  const glow = speaking ? 0.55 + 0.3 * glowPulse : 0.22 + 0.1 * glowPulse
  /* the alcove it sits in: warm near-black, so the ember light
   * reads as light and the stone reads as old */
  rect(ctx, 0, 0, W, H, '#16100a')
  rect(ctx, 0, 0, W, 26, '#1e150c')
  rect(ctx, 0, 94, W, 26, '#0d0906')
  /* the halo of orange light behind the head */
  ctx.fillStyle = `rgba(224,111,31,${(glow * 0.35).toFixed(3)})`
  ctx.beginPath(); ctx.ellipse(60, 58, 46, 48, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = `rgba(${EMBER.glow},${(glow * 0.3).toFixed(3)})`
  ctx.beginPath(); ctx.ellipse(60, 58, 31, 33, 0, 0, Math.PI * 2); ctx.fill()
  /* The carving is painted BIG (Jacob: no border around him,
   * and bigger): every rect of the idol goes through R, a lens
   * that scales the carving about the face's centre, so the
   * head fills its canvas instead of sitting small in the alcove.
   * The lens is ×1.36 now: the narration box shrank (144→104px)
   * and the face's display with it (124→88px), so the carving
   * grows within the canvas to keep the head's presence — the
   * chin still lands inside the frame, the shoulders still run
   * off its foot as they always have. The alcove and the halo
   * above are NOT lensed — they are the room and the light, not
   * the carving. */
  const R = (x: number, y: number, w: number, h: number, c: string) =>
    rect(ctx, 60 + (x - 60) * 1.36, 57 + (y - 57) * 1.36, w * 1.36, h * 1.36, c)
  /* shoulders and neck — the idol rises out of the box's dark */
  R(36, 100, 48, 14, STONE.shadow)
  R(36, 100, 48, 3, STONE.base)
  R(52, 92, 16, 10, STONE.shadow)
  /* the head: cranium, cheeks, jaw — carved planes, lit from the
   * upper left, in four stone tones */
  R(40, 22, 40, 32, STONE.base)            // cranium
  R(40, 22, 40, 4, STONE.light)            // crown light
  R(40, 22, 4, 32, STONE.light)            // left plane
  R(76, 22, 4, 32, STONE.shadow)           // right plane
  R(42, 54, 36, 24, STONE.base)            // cheeks
  R(42, 54, 3, 24, STONE.light)
  R(75, 54, 3, 24, STONE.shadow)
  R(46, 78, 28, 15, STONE.base)            // jaw
  R(46, 78, 3, 15, STONE.light)
  R(71, 78, 3, 15, STONE.shadow)
  R(50, 93, 20, 5, STONE.shadow)           // chin
  /* age: cracks and a worn patch */
  R(47, 26, 1, 12, STONE.deep)
  R(47, 38, 4, 1, STONE.deep)
  R(70, 58, 1, 10, STONE.deep)
  R(41, 66, 3, 5, '#565a48')
  R(77, 40, 3, 6, '#565a48')
  /* the orange-glass rune set into the forehead — the mystery's
   * motif, worn by the thing that narrates it */
  const rune = speaking ? '#ffd9a0' : EMBER.base
  R(59, 30, 2, 2, rune); R(58, 31, 4, 2, rune); R(59, 33, 2, 2, rune)
  /* brow ridge, heavy and carved */
  R(40, 44, 40, 6, STONE.shadow)
  R(40, 44, 40, 2, STONE.light)
  /* eyes under the brow: stone lids, and the ember glint that
   * brightens while it speaks */
  R(45, 51, 11, 4, STONE.deep)
  R(64, 51, 11, 4, STONE.deep)
  const glint = speaking ? EMBER.core : EMBER.bright
  R(48, 52, 5, speaking ? 2 : 1, glint)
  R(67, 52, 5, speaking ? 2 : 1, glint)
  /* nose: a carved block, lit edge and shadow side */
  R(56, 56, 3, 15, STONE.light)
  R(59, 56, 4, 15, STONE.shadow)
  R(53, 71, 14, 2, STONE.deep)
  /* the mouth: an upper lip line, a cavity that opens with
   * `mouth`, a stone lower lip that rides down as it opens */
  R(50, 81, 20, 2, STONE.deep)
  const cavityH = Math.round(mouth * 7)
  if (cavityH > 0) {
    R(52, 83, 16, cavityH, STONE.cavity)
    if (cavityH >= 3) R(54, 83, 12, 1, '#9a958a') // worn tooth edge
  }
  R(50, 83 + cavityH, 20, 2, STONE.shadow)
  /* the hovering wisps: three motes of orange light in slow,
   * uneven orbits around the head */
  for (let i = 0; i < 3; i++) {
    const angle = tMs * 0.00035 * (1 + i * 0.37) + i * 2.1
    const wx = 60 + Math.cos(angle) * (47 + i * 3)
    const wy = 56 + Math.sin(angle * 1.3 + i) * 38
    ctx.fillStyle = `rgba(${EMBER.glow},${(0.16 + glow * 0.2).toFixed(3)})`
    ctx.beginPath(); ctx.ellipse(wx, wy, 6, 6, 0, 0, Math.PI * 2); ctx.fill()
    rect(ctx, wx - 1, wy - 1, 2, 2, EMBER.core)
  }
}

export function NarratorFace({ speaking }: { speaking: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const speakingRef = useRef(speaking)
  speakingRef.current = speaking
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    let raf = 0
    const loop = (t: number) => {
      paintNarratorFace(ctx, t, speakingRef.current)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={canvasRef} width={120} height={120} className="narrator-face" data-speaking={speaking ? 'true' : 'false'} role="img" aria-label="The narrator — a carved stone face" />
}

function drawBramble(ctx: Ctx, x: number, foot: number, bob: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.30)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 13, 2.6, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  const blob = (cx: number, cy: number, rx: number, ry: number, c: string) => {
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x + cx, y + cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill()
  }
  /* gnarled trunk and roots, three bark tones, grooves and a knot */
  rect(ctx, x - 7, y - 2, 5, 2, '#4a3524'); rect(ctx, x + 3, y - 2, 5, 2, '#4a3524')
  rect(ctx, x - 3, y - 7, 6, 7, '#4a3524')
  rect(ctx, x - 1, y - 7, 2, 7, '#5d4630')
  rect(ctx, x - 2, y - 5, 1, 1, '#33261a')
  rect(ctx, x - 3, y - 6, 1, 4, '#33261a'); rect(ctx, x + 2, y - 7, 1, 3, '#33261a')
  rect(ctx, x + 6, y - 15, 2, 9, '#4a3524'); rect(ctx, x + 7, y - 17, 3, 1, '#4a3524')
  /* twig arms with leaf tufts */
  rect(ctx, x - 16, y - 12, 5, 2, '#4a3524'); blob(-16, -13, 3.5, 2.4, '#2e5c37')
  rect(ctx, x + 11, y - 14, 5, 2, '#4a3524'); blob(16, -15, 3.5, 2.4, '#2e5c37')
  /* layered canopy: a deepest mass low on the shaded side, then the
     deep mass, mid tone, lit crown — four greens deep */
  blob(5, -11, 13, 7, '#16281a')
  blob(0, -15, 17, 10, '#22452b')
  blob(-3, -18, 13, 8, '#2e5c37')
  blob(-4, -21, 9, 6, '#3f7a45')
  blob(-6, -23, 5, 3, '#548c52')
  /* leaf speckle — light ticks above, shadow pits below */
  rect(ctx, x - 12, y - 20, 2, 1, '#6aa563'); rect(ctx, x + 2, y - 24, 2, 1, '#6aa563'); rect(ctx, x + 8, y - 18, 2, 1, '#548c52')
  rect(ctx, x - 2, y - 26, 2, 1, '#6aa563'); rect(ctx, x + 11, y - 22, 2, 1, '#6aa563'); rect(ctx, x - 15, y - 17, 2, 1, '#548c52')
  rect(ctx, x - 6, y - 12, 2, 1, '#1b3822'); rect(ctx, x + 6, y - 11, 2, 1, '#1b3822'); rect(ctx, x - 13, y - 15, 2, 1, '#1b3822')
  /* berries */
  rect(ctx, x - 10, y - 14, 2, 2, '#c9503f'); rect(ctx, x + 9, y - 20, 2, 2, '#c9503f'); rect(ctx, x + 1, y - 25, 2, 2, '#d4695a')
  /* the face in the branches: amber eyes under twig brows, a crooked mouth */
  rect(ctx, x - 5, y - 19, 4, 1, '#4a3524'); rect(ctx, x + 2, y - 19, 4, 1, '#4a3524')
  rect(ctx, x - 4, y - 17, 2, 3, '#f3d88a'); rect(ctx, x + 3, y - 17, 2, 3, '#f3d88a')
  rect(ctx, x - 4, y - 15, 2, 1, '#7a5a20'); rect(ctx, x + 3, y - 15, 2, 1, '#7a5a20')
  rect(ctx, x - 1, y - 12, 3, 1, '#16281a'); rect(ctx, x + 2, y - 11, 1, 1, '#16281a')
}

function drawDog(ctx: Ctx, x: number, foot: number, bob: number, hostile: boolean, walk = 0, flip = false) {
  ctx.fillStyle = 'rgba(10,14,10,0.30)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 10, 2.2, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  if (flip) { ctx.save(); ctx.translate(2 * x, 0); ctx.scale(-1, 1) }
  /* trot: diagonal leg pairs move together */
  const sw = walk ? Math.sin(walk) : 0
  const offA = sw > 0.45 ? 1 : sw < -0.45 ? -1 : 0
  const legD = (lx: number, off: number, c: string) => rect(ctx, lx + off, y - 5, 2, 5, c)
  legD(x - 6, offA, '#544334'); legD(x + 4, -offA, '#544334')   // far pair
  legD(x - 5, -offA, '#5d4a3a'); legD(x + 5, offA, '#5d4a3a')   // near pair
  rect(ctx, x - 6 + offA, y - 1, 3, 1, '#463723'); rect(ctx, x + 4 - offA, y - 1, 3, 1, '#463723')
  /* body: base mass (the measured rect), lit back with highlight
     ticks, shaded belly over a deep underside — four tones of coat */
  rect(ctx, x - 8, y - 10, 15, 6, '#6e5a49')
  rect(ctx, x - 8, y - 10, 15, 2, '#86735c')
  rect(ctx, x - 4, y - 10, 2, 1, '#97836a'); rect(ctx, x + 2, y - 10, 2, 1, '#97836a')
  rect(ctx, x - 8, y - 5, 15, 1, '#594636')
  rect(ctx, x - 8, y - 4, 15, 1, '#463723')
  rect(ctx, x + 3, y - 8, 1, 3, '#63503e'); rect(ctx, x - 3, y - 8, 1, 3, '#63503e')
  /* tail, wagging with the stride */
  const wag = walk ? Math.round(Math.sin(walk) * 0.7) : 0
  rect(ctx, x - 11, y - 13 + wag, 3, 2, '#77634f')
  rect(ctx, x - 11, y - 12 + wag, 3, 1, '#5d4a3a')
  rect(ctx, x - 12, y - 14 + wag, 2, 2, '#86735c')
  /* head: lowered and forward when hostile, teeth out */
  const hy = hostile ? 1 : 0
  rect(ctx, x + 6, y - 12 + hy, 4, 4, '#77634f')
  rect(ctx, x + 7, y - 14 + hy, 6, 5, '#77634f')
  rect(ctx, x + 7, y - 14 + hy, 6, 1, '#8a7660')
  rect(ctx, x + 7, y - 16 + hy, 2, 4, '#544334')                 // floppy ear
  rect(ctx, x + 8, y - 15 + hy, 1, 2, '#463723')                 // the ear's shaded fold
  rect(ctx, x + 12, y - 11 + hy, 4, 3, '#5d4a3a')                // snout
  rect(ctx, x + 15, y - 11 + hy, 1, 1, '#191411')                // nose
  if (hostile) rect(ctx, x + 13, y - 8 + hy, 2, 1, '#e8e2d4')   // teeth
  else rect(ctx, x + 12, y - 8 + hy, 3, 1, '#544334')           // jaw
  rect(ctx, x + 10, y - 12 + hy, 1, 1, hostile ? '#e0483e' : '#201913')
  if (flip) ctx.restore()
}

/** The territorial boar: lower and heavier than the dog, all shoulder
 * and head, with a bristle ridge and white tusks. Same three-tone
 * treatment and diagonal-pair trot as the dog so the two beasts read
 * as kin at a glance — and as different animals up close. */
function drawBoar(ctx: Ctx, x: number, foot: number, bob: number, hostile: boolean, walk = 0, flip = false) {
  ctx.fillStyle = 'rgba(10,14,10,0.32)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 12, 2.4, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  if (flip) { ctx.save(); ctx.translate(2 * x, 0); ctx.scale(-1, 1) }
  const sw = walk ? Math.sin(walk) : 0
  const offA = sw > 0.45 ? 1 : sw < -0.45 ? -1 : 0
  const legD = (lx: number, off: number, c: string) => rect(ctx, lx + off, y - 5, 2, 5, c)
  legD(x - 7, offA, '#3d3230'); legD(x + 5, -offA, '#3d3230')
  legD(x - 6, -offA, '#463a36'); legD(x + 6, offA, '#463a36')
  rect(ctx, x - 7 + offA, y - 1, 3, 1, '#2c2320'); rect(ctx, x + 5 - offA, y - 1, 3, 1, '#2c2320')
  /* body: a heavy shoulder hump falling to the hips, lit back, dark
     belly, and a deep tone under the shoulder mass — four tones */
  rect(ctx, x - 9, y - 11, 17, 7, '#57493f')
  rect(ctx, x - 9, y - 13, 10, 3, '#57493f')
  rect(ctx, x - 9, y - 13, 10, 1, '#6d5c4e')
  rect(ctx, x - 9, y - 11, 17, 2, '#66564a')
  rect(ctx, x - 9, y - 8, 4, 4, '#453931')
  rect(ctx, x - 9, y - 5, 17, 1, '#453931')
  rect(ctx, x - 9, y - 4, 17, 1, '#2c2320')
  /* bristle ridge along the spine, two of them catching the light */
  rect(ctx, x - 8, y - 14, 2, 1, '#33291f'); rect(ctx, x - 5, y - 15, 2, 1, '#33291f'); rect(ctx, x - 2, y - 14, 2, 1, '#33291f'); rect(ctx, x + 1, y - 13, 2, 1, '#33291f')
  rect(ctx, x - 6, y - 15, 1, 1, '#7d6a58'); rect(ctx, x - 1, y - 14, 1, 1, '#7d6a58')
  /* short curled tail */
  rect(ctx, x - 11, y - 10, 2, 3, '#463a36'); rect(ctx, x - 11, y - 7, 1, 1, '#33291f')
  /* head: big, low, and forward — lowered further when hostile */
  const hy = hostile ? 1 : 0
  rect(ctx, x + 7, y - 12 + hy, 5, 6, '#4c3e35')
  rect(ctx, x + 11, y - 10 + hy, 5, 4, '#57493f')                // snout block
  rect(ctx, x + 15, y - 9 + hy, 1, 2, '#241c17')                 // nose
  rect(ctx, x + 14, y - 9 + hy, 1, 1, '#17110d')                 // nostril
  rect(ctx, x + 8, y - 13 + hy, 4, 1, '#33291f')                 // brow ridge over the eye
  rect(ctx, x + 8, y - 14 + hy, 3, 2, '#3d3230')                 // ear
  rect(ctx, x + 13, y - 6 + hy, 2, 1, '#e8e2d4')                 // tusk
  rect(ctx, x + 10, y - 10 + hy, 1, 1, hostile ? '#e0483e' : '#1d150f')
  if (flip) ctx.restore()
}

/** A corpse: a low, slumped form on the ground where the creature or
 * person fell. This is a persistent world — a kill stays visible as a
 * body, it does not vanish, and it never stands as a ghost of itself.
 * The tones are the living animal's, darkened a step toward the dirt. */
export function drawCorpse(ctx: Ctx, x: number, foot: number, kind: 'dog' | 'boar' | 'person' | 'bush') {
  ctx.fillStyle = 'rgba(10,10,8,0.30)'
  ctx.beginPath(); ctx.ellipse(x, foot + 1, kind === 'boar' ? 13 : 10, 2.4, 0, 0, Math.PI * 2); ctx.fill()
  if (kind === 'dog') {
    rect(ctx, x - 8, foot - 4, 15, 4, '#5d4c3c')        // body on its side
    rect(ctx, x - 8, foot - 4, 15, 1, '#6e5a49')        // the lit back, along the top
    rect(ctx, x + 6, foot - 3, 5, 3, '#544334')         // head slumped forward
    rect(ctx, x + 9, foot - 1, 3, 1, '#453723')          // muzzle resting on the ground
    rect(ctx, x - 6, foot - 7, 2, 3, '#544334')         // legs folded stiff
    rect(ctx, x + 1, foot - 7, 2, 3, '#544334')
    rect(ctx, x - 11, foot - 3, 3, 1, '#544334')        // tail, still
  } else if (kind === 'boar') {
    rect(ctx, x - 11, foot - 6, 21, 6, '#4c4038')       // the heavy body, down
    rect(ctx, x - 11, foot - 6, 21, 2, '#5d4f43')
    rect(ctx, x + 9, foot - 4, 6, 4, '#423830')          // head down in the dirt
    rect(ctx, x + 13, foot - 1, 3, 1, '#d8d2c2')        // a tusk against the ground
    rect(ctx, x - 8, foot - 9, 2, 3, '#423830')         // legs folded stiff
    rect(ctx, x + 3, foot - 9, 2, 3, '#423830')
  } else if (kind === 'bush') {
    rect(ctx, x - 8, foot - 5, 16, 5, '#3a3226')        // the canopy, collapsed and browning
    rect(ctx, x - 5, foot - 8, 9, 3, '#443a2a')
    rect(ctx, x - 10, foot - 2, 4, 1, '#2e281e')        // branches drooped to the ground
    rect(ctx, x + 6, foot - 2, 4, 1, '#2e281e')
  } else {
    rect(ctx, x - 9, foot - 3, 18, 3, '#3d4652')        // a person lying still, cloak gone dark
    rect(ctx, x - 9, foot - 3, 18, 1, '#4d5866')
    rect(ctx, x + 8, foot - 3, 4, 3, '#b87f56')         // head
    rect(ctx, x - 13, foot - 1, 4, 1, '#333c46')        // legs stretched out
  }
}

function drawTree(ctx: Ctx, x: number, foot: number, s: number, dark: boolean) {
  ctx.fillStyle = 'rgba(10,14,10,0.22)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 10 * s, 2.2 * s, 0, 0, Math.PI * 2); ctx.fill()
  /* trunk: four bark tones, root flares, a knot, grain lines running
     down the shaded side */
  rect(ctx, x - 1.5 * s, foot - 16 * s, 3 * s, 16 * s, '#4c3a2a')
  rect(ctx, x - 1.5 * s, foot - 16 * s, 1 * s, 16 * s, '#3c2d20')
  rect(ctx, x + 0.5 * s, foot - 16 * s, 1 * s, 16 * s, '#5f4936')
  rect(ctx, x - 1.2 * s, foot - 13 * s, 0.7 * s, 5 * s, '#2e2115')
  rect(ctx, x - 1.2 * s, foot - 6 * s, 0.7 * s, 3 * s, '#2e2115')
  rect(ctx, x - 3 * s, foot - 2 * s, 2.4 * s, 2 * s, '#3c2d20')
  rect(ctx, x + 0.8 * s, foot - 2 * s, 2.4 * s, 2 * s, '#3c2d20')
  rect(ctx, x - 0.5 * s, foot - 9 * s, 1 * s, 1 * s, '#2e2115')
  /* three canopy tiers, each two-tone: shadow mass, lit upper-left */
  const tiers: Array<[number, number, number, string, string]> = dark
    ? [[11, 12, 34, '#1e3a2a', '#275134'], [8, 20, 38, '#24482e', '#31603c'], [5, 28, 42, '#2c5233', '#3c7043']]
    : [[11, 12, 34, '#2c5a34', '#38693f'], [8, 20, 38, '#38693f', '#47794a'], [5, 28, 42, '#47794a', '#5d9159']]
  for (const [hw, base, top, cShadow, cLight] of tiers) {
    poly(ctx, [[x - hw * s, foot - base * s], [x, foot - top * s], [x + hw * s, foot - base * s]], cShadow)
    poly(ctx, [[x - hw * s * 0.72, foot - (base + 3) * s], [x - hw * s * 0.1, foot - top * s], [x + hw * s * 0.45, foot - (base + 2) * s]], cLight)
  }
  /* a deep tone down the canopy's right flank — the fourth green,
     worn translucent so the tier shapes still read through it */
  ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = dark ? '#101f16' : '#1f4a28'
  ctx.beginPath(); ctx.moveTo(x + 1.5 * s, foot - 40 * s); ctx.lineTo(x + 9.5 * s, foot - 18 * s); ctx.lineTo(x + 5 * s, foot - 12 * s); ctx.lineTo(x + 0.5 * s, foot - 30 * s); ctx.closePath(); ctx.fill()
  ctx.restore()
  /* needle speckle on the lit side, and shadow pits on the shaded */
  const sp = dark ? '#3c7043' : '#74a758'
  rect(ctx, x - 6 * s, foot - 24 * s, 2 * s, 1 * s, sp); rect(ctx, x - 3 * s, foot - 31 * s, 2 * s, 1 * s, sp)
  rect(ctx, x - 7 * s, foot - 16 * s, 2 * s, 1 * s, sp); rect(ctx, x + 1 * s, foot - 27 * s, 1.6 * s, 1 * s, sp)
  rect(ctx, x - 4 * s, foot - 20 * s, 2 * s, 1 * s, sp); rect(ctx, x - 8 * s, foot - 28 * s, 1.6 * s, 1 * s, sp); rect(ctx, x + 3 * s, foot - 34 * s, 1.6 * s, 1 * s, sp)
  const pit = dark ? '#122419' : '#22452b'
  rect(ctx, x + 5 * s, foot - 15 * s, 2 * s, 1 * s, pit); rect(ctx, x + 6 * s, foot - 23 * s, 1.6 * s, 1 * s, pit)
}

function drawShack(ctx: Ctx, x: number, foot: number, night: boolean, face: StructureFace = 'front') {
  /* The cinematic orbit walks AROUND the building (orbitFaceFor):
   * the back and the two sides are their own drawings in the same
   * plank-and-shingle language — no door on the back, the chimney
   * swung to the other end, a woodpile where the lean-to would be.
   * Every other view passes 'front' and gets the facade below. */
  if (face === 'back') return drawShackBack(ctx, x, foot)
  if (face === 'east' || face === 'west') return drawShackSide(ctx, x, foot, night, face)
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 31, 4, 0, 0, Math.PI * 2); ctx.fill()
  /* plank walls: alternating row tones, dark seams, lit corner posts */
  const rows = ['#8a6a48', '#7d5f3e', '#8a6a48', '#77572f', '#84643f', '#7d5f3e']
  rows.forEach((c, i) => rect(ctx, x - 24, foot - 26 + i * 4, 48, 4, c))
  for (let i = 1; i < 6; i++) rect(ctx, x - 24, foot - 26 + i * 4, 48, 1, '#5d4530')
  /* wood grain running through the planks, and nail heads on the posts */
  rect(ctx, x - 16, foot - 24, 8, 1, 'rgba(30,20,10,0.20)'); rect(ctx, x + 4, foot - 20, 9, 1, 'rgba(30,20,10,0.20)')
  rect(ctx, x - 10, foot - 12, 6, 1, 'rgba(30,20,10,0.20)'); rect(ctx, x + 10, foot - 16, 7, 1, 'rgba(30,20,10,0.20)')
  rect(ctx, x - 20, foot - 8, 5, 1, 'rgba(30,20,10,0.16)'); rect(ctx, x + 14, foot - 6, 6, 1, 'rgba(30,20,10,0.16)')
  rect(ctx, x - 23, foot - 24, 1, 1, '#2e2620'); rect(ctx, x + 22, foot - 24, 1, 1, '#2e2620')
  rect(ctx, x - 23, foot - 8, 1, 1, '#2e2620'); rect(ctx, x + 22, foot - 8, 1, 1, '#2e2620')
  rect(ctx, x - 24, foot - 26, 3, 26, '#543e28'); rect(ctx, x + 21, foot - 26, 3, 26, '#6e5136')
  rect(ctx, x - 24, foot - 3, 48, 3, 'rgba(20,14,8,0.35)')   // contact shade
  rect(ctx, x - 20, foot - 2, 5, 2, '#6b6359'); rect(ctx, x + 14, foot - 2, 6, 2, '#776e62') // base stones
  /* roof: shingle rows under a lit ridge, eaves shadow on the wall */
  poly(ctx, [[x - 29, foot - 25], [x, foot - 42], [x + 29, foot - 25], [x + 22, foot - 21], [x, foot - 35], [x - 22, foot - 21]], '#5d4034')
  poly(ctx, [[x - 23, foot - 25], [x, foot - 38], [x + 23, foot - 25], [x + 17, foot - 22], [x, foot - 32], [x - 17, foot - 22]], '#7a4a38')
  poly(ctx, [[x - 14, foot - 29], [x, foot - 38], [x + 6, foot - 30], [x, foot - 34]], '#8a5a40')
  /* shingle courses stepping down the roof slope */
  rect(ctx, x - 20, foot - 31, 40, 1, 'rgba(24,16,10,0.35)'); rect(ctx, x - 13, foot - 35, 26, 1, 'rgba(24,16,10,0.35)')
  rect(ctx, x - 24, foot - 26, 48, 2, 'rgba(24,16,10,0.4)')
  /* chimney, stone-shaded, with mortar lines across it */
  rect(ctx, x + 19, foot - 36, 5, 14, '#6e675e')
  rect(ctx, x + 19, foot - 36, 2, 14, '#7d766c'); rect(ctx, x + 18, foot - 37, 7, 2, '#5a544c')
  rect(ctx, x + 19, foot - 30, 5, 1, '#5a544c'); rect(ctx, x + 19, foot - 24, 5, 1, '#5a544c')
  /* door: framed planks, iron hinges, a ring handle, a stone step */
  rect(ctx, x - 6, foot - 18, 12, 18, '#38291b')
  rect(ctx, x - 5, foot - 17, 10, 17, '#453325')
  rect(ctx, x - 2, foot - 17, 1, 17, '#33261a'); rect(ctx, x + 2, foot - 17, 1, 17, '#33261a')
  rect(ctx, x - 5, foot - 15, 3, 1, '#2c2c30'); rect(ctx, x - 5, foot - 6, 3, 1, '#2c2c30')
  rect(ctx, x + 3, foot - 10, 2, 2, '#8a8f96')
  rect(ctx, x + 4, foot - 8, 1, 1, '#191411')                 // keyhole under the ring
  rect(ctx, x - 7, foot - 1, 14, 1, '#776e62')
  /* window: framed, muntin cross; warm and glowing at night */
  rect(ctx, x + 9, foot - 20, 10, 9, '#38291b')
  rect(ctx, x + 10, foot - 19, 8, 7, night ? '#ffca7a' : '#5d7a80')
  if (night) {
    rect(ctx, x + 11, foot - 18, 6, 5, '#ffe1a0')
    const g = ctx.createRadialGradient(x + 14, foot - 15, 1, x + 14, foot - 15, 17)
    g.addColorStop(0, 'rgba(255,190,100,0.32)'); g.addColorStop(1, 'rgba(255,190,100,0)')
    ctx.fillStyle = g; ctx.fillRect(x - 3, foot - 32, 34, 34)
  } else {
    rect(ctx, x + 11, foot - 18, 3, 3, '#87a8ad')
  }
  rect(ctx, x + 13, foot - 19, 1, 7, '#38291b'); rect(ctx, x + 10, foot - 16, 8, 1, '#38291b')
}

/* The shack's back: the same plank rows and roof, but the chimney
 * stands at the other end of the ridge, there is no door and no
 * window — a shuttered vent high in the wall, and the winter
 * woodpile stacked against the base. */
function drawShackBack(ctx: Ctx, x: number, foot: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 31, 4, 0, 0, Math.PI * 2); ctx.fill()
  const rows = ['#8a6a48', '#7d5f3e', '#8a6a48', '#77572f', '#84643f', '#7d5f3e']
  rows.forEach((c, i) => rect(ctx, x - 24, foot - 26 + i * 4, 48, 4, c))
  for (let i = 1; i < 6; i++) rect(ctx, x - 24, foot - 26 + i * 4, 48, 1, '#5d4530')
  rect(ctx, x - 14, foot - 22, 9, 1, 'rgba(30,20,10,0.20)'); rect(ctx, x + 6, foot - 14, 8, 1, 'rgba(30,20,10,0.20)')
  rect(ctx, x + 12, foot - 20, 6, 1, 'rgba(30,20,10,0.16)')
  rect(ctx, x - 23, foot - 24, 1, 1, '#2e2620'); rect(ctx, x + 22, foot - 24, 1, 1, '#2e2620')
  rect(ctx, x - 23, foot - 8, 1, 1, '#2e2620'); rect(ctx, x + 22, foot - 8, 1, 1, '#2e2620')
  rect(ctx, x - 24, foot - 26, 3, 26, '#543e28'); rect(ctx, x + 21, foot - 26, 3, 26, '#6e5136')
  rect(ctx, x - 24, foot - 3, 48, 3, 'rgba(20,14,8,0.35)')   // contact shade
  rect(ctx, x + 15, foot - 2, 6, 2, '#776e62') // a base stone clear of the pile
  poly(ctx, [[x - 29, foot - 25], [x, foot - 42], [x + 29, foot - 25], [x + 22, foot - 21], [x, foot - 35], [x - 22, foot - 21]], '#5d4034')
  poly(ctx, [[x - 23, foot - 25], [x, foot - 38], [x + 23, foot - 25], [x + 17, foot - 22], [x, foot - 32], [x - 17, foot - 22]], '#7a4a38')
  poly(ctx, [[x - 14, foot - 29], [x, foot - 38], [x + 6, foot - 30], [x, foot - 34]], '#8a5a40')
  rect(ctx, x - 20, foot - 31, 40, 1, 'rgba(24,16,10,0.35)'); rect(ctx, x - 13, foot - 35, 26, 1, 'rgba(24,16,10,0.35)')
  rect(ctx, x - 24, foot - 26, 48, 2, 'rgba(24,16,10,0.4)')
  /* chimney at the ridge's LEFT end — the front view's right */
  rect(ctx, x - 24, foot - 36, 5, 14, '#6e675e')
  rect(ctx, x - 22, foot - 36, 2, 14, '#7d766c'); rect(ctx, x - 25, foot - 37, 7, 2, '#5a544c')
  rect(ctx, x - 24, foot - 30, 5, 1, '#5a544c'); rect(ctx, x - 24, foot - 24, 5, 1, '#5a544c')
  /* shuttered vent, high in the wall: frame and slats, no glass */
  rect(ctx, x + 6, foot - 22, 9, 8, '#38291b')
  rect(ctx, x + 7, foot - 21, 7, 6, '#453325')
  rect(ctx, x + 7, foot - 19, 7, 1, '#2c2015'); rect(ctx, x + 7, foot - 17, 7, 1, '#2c2015')
  /* the woodpile: log ends in pale cut wood, bark sides below */
  rect(ctx, x - 23, foot - 9, 4, 4, '#b08d5a'); rect(ctx, x - 18, foot - 9, 4, 4, '#b08d5a'); rect(ctx, x - 13, foot - 9, 4, 4, '#b08d5a')
  rect(ctx, x - 21, foot - 5, 4, 4, '#b08d5a'); rect(ctx, x - 16, foot - 5, 4, 4, '#b08d5a')
  rect(ctx, x - 23, foot - 8, 1, 2, '#8a6a48'); rect(ctx, x - 18, foot - 8, 1, 2, '#8a6a48'); rect(ctx, x - 14, foot - 4, 1, 2, '#8a6a48')
  rect(ctx, x - 24, foot - 1, 20, 1, '#6e5136')
}

/* A gable end of the shack: a narrower wall (the building's depth,
 * not its length) under a roof that slopes away to one side. The
 * west end carries the small window; the east end carries a barrel
 * and a few logs instead. The roofline slants — the slope faces
 * front-to-back, so from the side it reads as one long pitch. */
function drawShackSide(ctx: Ctx, x: number, foot: number, night: boolean, face: 'east' | 'west') {
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 19, 3.4, 0, 0, Math.PI * 2); ctx.fill()
  const rows = ['#8a6a48', '#7d5f3e', '#8a6a48', '#77572f', '#84643f', '#7d5f3e']
  rows.forEach((c, i) => rect(ctx, x - 16, foot - 26 + i * 4, 32, 4, c))
  for (let i = 1; i < 6; i++) rect(ctx, x - 16, foot - 26 + i * 4, 32, 1, '#5d4530')
  rect(ctx, x - 10, foot - 18, 7, 1, 'rgba(30,20,10,0.20)'); rect(ctx, x + 3, foot - 10, 6, 1, 'rgba(30,20,10,0.16)')
  rect(ctx, x - 16, foot - 26, 3, 26, '#543e28'); rect(ctx, x + 13, foot - 26, 3, 26, '#6e5136')
  rect(ctx, x - 16, foot - 3, 32, 3, 'rgba(20,14,8,0.35)')   // contact shade
  rect(ctx, x - 12, foot - 2, 5, 2, '#6b6359')
  /* the pitch: ridge at one end, eave at the other — west looks
   * down the roof's front slope, east down its back slope */
  if (face === 'west') {
    poly(ctx, [[x - 19, foot - 25], [x + 13, foot - 39], [x + 19, foot - 25], [x + 12, foot - 21], [x + 9, foot - 33], [x - 13, foot - 21]], '#5d4034')
    poly(ctx, [[x - 14, foot - 25], [x + 11, foot - 36], [x + 15, foot - 25], [x + 10, foot - 22], [x + 8, foot - 31], [x - 9, foot - 22]], '#7a4a38')
    rect(ctx, x - 6, foot - 28, 16, 1, 'rgba(24,16,10,0.35)'); rect(ctx, x + 1, foot - 32, 11, 1, 'rgba(24,16,10,0.35)')
  } else {
    poly(ctx, [[x - 19, foot - 25], [x - 13, foot - 39], [x + 19, foot - 25], [x + 13, foot - 21], [x - 9, foot - 33], [x - 12, foot - 21]], '#5d4034')
    poly(ctx, [[x - 15, foot - 25], [x - 11, foot - 36], [x + 14, foot - 25], [x + 9, foot - 22], [x - 8, foot - 31], [x - 10, foot - 22]], '#7a4a38')
    rect(ctx, x - 10, foot - 28, 16, 1, 'rgba(24,16,10,0.35)'); rect(ctx, x - 12, foot - 32, 11, 1, 'rgba(24,16,10,0.35)')
  }
  rect(ctx, x - 17, foot - 26, 34, 2, 'rgba(24,16,10,0.4)')
  if (face === 'west') {
    /* the small window, same frame and glass as the front's */
    rect(ctx, x - 5, foot - 20, 10, 9, '#38291b')
    rect(ctx, x - 4, foot - 19, 8, 7, night ? '#ffca7a' : '#5d7a80')
    if (night) rect(ctx, x - 3, foot - 18, 6, 5, '#ffe1a0')
    else rect(ctx, x - 3, foot - 18, 3, 3, '#87a8ad')
    rect(ctx, x - 1, foot - 19, 1, 7, '#38291b'); rect(ctx, x - 4, foot - 16, 8, 1, '#38291b')
  } else {
    /* a barrel against the wall, and two logs beside it */
    rect(ctx, x + 3, foot - 10, 9, 10, '#6d5138')
    rect(ctx, x + 3, foot - 10, 9, 1, '#8a744e'); rect(ctx, x + 3, foot - 6, 9, 1, '#3a3f46'); rect(ctx, x + 3, foot - 2, 9, 1, '#4c3a2a')
    rect(ctx, x - 9, foot - 5, 4, 4, '#b08d5a'); rect(ctx, x - 9, foot - 9, 4, 4, '#b08d5a')
    rect(ctx, x - 8, foot - 8, 1, 2, '#8a6a48')
  }
}

function drawWinch(ctx: Ctx, x: number, foot: number, face: StructureFace = 'front') {
  /* The orbit sees the winch from every side too: from behind it
   * is the same machine mirrored (crank and rope swap ends); from
   * either side it is one A-frame leg and the drum's round end. */
  if (face === 'back') {
    ctx.save(); ctx.translate(2 * x, 0); ctx.scale(-1, 1)
    drawWinchFront(ctx, x, foot)
    ctx.restore()
    return
  }
  if (face === 'east' || face === 'west') return drawWinchSide(ctx, x, foot)
  drawWinchFront(ctx, x, foot)
}

function drawWinchSide(ctx: Ctx, x: number, foot: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.26)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 8, 2.2, 0, 0, Math.PI * 2); ctx.fill()
  /* one A-frame leg in profile, braced */
  poly(ctx, [[x - 3, foot], [x + 3, foot], [x + 1, foot - 22], [x - 2, foot - 22]], '#5d4630')
  rect(ctx, x - 3, foot - 11, 6, 2, '#4c3a2a')
  rect(ctx, x - 4, foot - 25, 8, 3, '#77603f'); rect(ctx, x - 4, foot - 25, 8, 1, '#8a744e')
  /* the drum end-on: a round of rope between iron bands */
  rect(ctx, x - 5, foot - 21, 10, 6, '#8a6a48')
  rect(ctx, x - 5, foot - 21, 2, 6, '#b39b6d'); rect(ctx, x + 3, foot - 21, 2, 6, '#b39b6d')
  rect(ctx, x - 5, foot - 21, 10, 1, '#3a3f46'); rect(ctx, x - 5, foot - 16, 10, 1, '#2e2620')
  /* the rope drops straight off the drum's near edge, hook at rest */
  rect(ctx, x + 3, foot - 15, 1, 10, '#b39b6d'); rect(ctx, x + 3, foot - 5, 2, 1, '#3a3f46')
  rect(ctx, x - 4, foot - 1, 4, 1, '#6b6359')
}

function drawWinchFront(ctx: Ctx, x: number, foot: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.26)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 14, 2.6, 0, 0, Math.PI * 2); ctx.fill()
  /* A-frame posts and a diagonal brace, three wood tones */
  poly(ctx, [[x - 12, foot], [x - 8, foot], [x - 3, foot - 22], [x - 6, foot - 22]], '#5d4630')
  poly(ctx, [[x + 8, foot], [x + 12, foot], [x + 6, foot - 22], [x + 3, foot - 22]], '#6e5136')
  rect(ctx, x - 9, foot - 8, 3, 2, '#4c3a2a'); rect(ctx, x + 4, foot - 14, 3, 2, '#4c3a2a')
  rect(ctx, x - 7, foot - 25, 14, 3, '#77603f'); rect(ctx, x - 7, foot - 25, 14, 1, '#8a744e')
  /* the drum: rope wraps between iron bands */
  rect(ctx, x - 8, foot - 21, 16, 6, '#8a6a48')
  for (let i = 0; i < 4; i++) { rect(ctx, x - 5 + i * 3, foot - 21, 2, 6, '#b39b6d'); rect(ctx, x - 3 + i * 3, foot - 21, 1, 6, '#8a744e') }
  rect(ctx, x - 8, foot - 21, 1, 6, '#3a3f46'); rect(ctx, x + 7, foot - 21, 1, 6, '#3a3f46')
  rect(ctx, x - 8, foot - 21, 1, 2, '#565d66'); rect(ctx, x + 7, foot - 21, 1, 2, '#565d66') // the bands' worn top edges
  rect(ctx, x - 8, foot - 16, 16, 1, '#2e2620')
  /* crank and hanging rope with its hook — the rope's twist ticked in */
  rect(ctx, x + 9, foot - 19, 1, 6, '#3a3f46'); rect(ctx, x + 9, foot - 13, 3, 1, '#5d4630')
  rect(ctx, x - 1, foot - 15, 1, 10, '#b39b6d'); rect(ctx, x - 1, foot - 5, 2, 1, '#3a3f46')
  rect(ctx, x - 1, foot - 12, 1, 1, '#8a744e'); rect(ctx, x - 1, foot - 8, 1, 1, '#8a744e')
  rect(ctx, x - 11, foot - 1, 5, 1, '#6b6359'); rect(ctx, x + 6, foot - 1, 5, 1, '#776e62') // stones footing the frame
  rect(ctx, x - 5, foot - 3, 10, 3, '#4c3a2a')
}

function drawPillar(ctx: Ctx, x: number, foot: number, h: number, broken: boolean) {
  ctx.fillStyle = 'rgba(10,14,10,0.24)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 11, 2.2, 0, 0, Math.PI * 2); ctx.fill()
  /* shaft in strata bands with a mortar line under each course, lit
     left, shaded right, and a chipped notch out of the left edge */
  const bands = ['#7d7468', '#847b6e', '#6f675c']
  for (let yy = 0; yy < h; yy += 6) {
    rect(ctx, x - 6, foot - h + yy, 12, Math.min(6, h - yy), bands[(yy / 6) % 3])
    if (yy + 6 <= h) rect(ctx, x - 6, foot - h + yy + 5, 12, 1, '#5f574e')
  }
  rect(ctx, x - 6, foot - h, 2, h, '#968c7e')
  rect(ctx, x + 4, foot - h, 2, h, '#5f574e')
  rect(ctx, x - 6, foot - h + 12, 2, 2, '#5f574e')
  /* a crack worrying its way down, with a branch splitting off it */
  rect(ctx, x + 1, foot - h + 3, 1, 5, '#4c463e'); rect(ctx, x, foot - h + 9, 1, 6, '#4c463e'); rect(ctx, x + 1, foot - h + 16, 1, 5, '#4c463e')
  rect(ctx, x + 1, foot - h + 13, 2, 1, '#4c463e')
  /* capital and plinth */
  rect(ctx, x - 8, foot - h - 4, 16, 5, '#847b6e')
  rect(ctx, x - 8, foot - h - 4, 16, 1, '#9a9184'); rect(ctx, x - 8, foot - h, 16, 1, '#5f574e')
  rect(ctx, x - 8, foot - 3, 16, 3, '#6b6359'); rect(ctx, x - 8, foot - 3, 16, 1, '#7d7468')
  /* moss at the foot */
  rect(ctx, x - 5, foot - 4, 2, 1, '#4c7040'); rect(ctx, x + 2, foot - 3, 3, 1, '#4c7040'); rect(ctx, x - 1, foot - 6, 1, 1, '#5d8148')
  if (broken) {
    rect(ctx, x + 8, foot - 4, 9, 4, '#776e62')
    rect(ctx, x + 8, foot - 4, 9, 1, '#847b6e'); rect(ctx, x + 8, foot - 2, 9, 1, '#6f675c')
    rect(ctx, x + 10, foot - 7, 5, 3, '#847b6e'); rect(ctx, x + 10, foot - 7, 5, 1, '#968c7e')
  }
}

/** The blue scarf — the scene's one bright accent, waving a little. */
function drawScarf(ctx: Ctx, x: number, fy: number, t: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.20)'
  ctx.beginPath(); ctx.ellipse(x, fy + 1, 7, 1.6, 0, 0, Math.PI * 2); ctx.fill()
  const wave = Math.round(Math.sin(t * 2.2 + x) * 1)
  rect(ctx, x - 5, fy - 3, 10, 3, '#3a6ea8')
  rect(ctx, x - 5, fy - 3, 10, 1, '#5b8cc4')
  rect(ctx, x + 2, fy - 3, 3, 3, '#2c5484')
  rect(ctx, x - 1, fy - 3, 1, 3, '#2c5484'); rect(ctx, x - 6, fy - 2, 2, 2, '#2c5484')   // a fold, and the knot it hangs from
  rect(ctx, x - 2, fy - 3, 1, 3, '#e8c77d')
  rect(ctx, x + 5, fy - 2 + wave, 3, 2, '#3a6ea8')
  rect(ctx, x + 7, fy - 1 + wave, 1, 2, '#5b8cc4'); rect(ctx, x + 5, fy + wave, 1, 1, '#2c5484')
}

/* The rune door's stone surround — shared by the front and the
 * back, which is the same masonry seen from the other side. */
function drawDoorSurround(ctx: Ctx, x: number, foot: number) {
  ctx.fillStyle = 'rgba(6,8,12,0.35)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 19, 3, 0, 0, Math.PI * 2); ctx.fill()
  /* block courses with lit left edges and a vertical joint cut
     through each block */
  for (let i = 0; i < 6; i++) {
    rect(ctx, x - 19, foot - 54 + i * 9, 4, 9, i % 2 ? '#3d4450' : '#454e5c')
    rect(ctx, x + 15, foot - 54 + i * 9, 4, 9, i % 2 ? '#454e5c' : '#3d4450')
    rect(ctx, x - 19, foot - 54 + i * 9, 1, 9, '#59636f')
    rect(ctx, x - 17, foot - 54 + i * 9, 1, 9, '#333a44'); rect(ctx, x + 17, foot - 54 + i * 9, 1, 9, '#333a44')
  }
  rect(ctx, x - 19, foot - 58, 38, 5, '#4c5462'); rect(ctx, x - 19, foot - 58, 38, 1, '#68727f')
}

function drawDoor(ctx: Ctx, x: number, foot: number, open: boolean, night = false, face: StructureFace = 'front') {
  /* The orbit's other faces of the door: from behind, plain stone
   * courses — the slab's back, unbanded, unruned, shut from this
   * side whatever its state; from either side, the jamb and the
   * slab's edge, a stone slot in the passage wall. */
  if (face === 'back') {
    drawDoorSurround(ctx, x, foot)
    rect(ctx, x - 15, foot - 53, 30, 53, '#454e5c')
    rect(ctx, x - 15, foot - 53, 30, 2, '#59636f')
    for (let i = 0; i < 5; i++) rect(ctx, x - 15, foot - 44 + i * 10, 30, 1, '#39424f')
    rect(ctx, x - 1, foot - 53, 1, 53, '#39424f')
    rect(ctx, x - 15, foot - 3, 30, 3, 'rgba(6,8,12,0.30)')
    return
  }
  if (face === 'east' || face === 'west') {
    ctx.fillStyle = 'rgba(6,8,12,0.35)'
    ctx.beginPath(); ctx.ellipse(x, foot + 2, 7, 2.4, 0, 0, Math.PI * 2); ctx.fill()
    rect(ctx, x - 4, foot - 58, 3, 58, '#454e5c'); rect(ctx, x - 4, foot - 58, 1, 58, '#59636f')
    rect(ctx, x + 1, foot - 58, 3, 58, '#3d4450')
    rect(ctx, x - 1, foot - 53, 2, 53, open ? '#2a1708' : '#2e333b')
    rect(ctx, x - 4, foot - 58, 8, 3, '#4c5462')
    return
  }
  drawDoorSurround(ctx, x, foot)
  /* the slab: banded, studded, carved — or open onto ember dark */
  rect(ctx, x - 15, foot - 53, 30, 53, open ? '#2a1708' : '#454e5c')
  if (!open) {
    rect(ctx, x - 15, foot - 53, 30, 2, '#59636f')
    rect(ctx, x - 13, foot - 38, 26, 2, '#2e333b'); rect(ctx, x - 13, foot - 16, 26, 2, '#2e333b')
    for (const sx of [-11, -4, 3, 10]) { rect(ctx, x + sx, foot - 38, 1, 2, '#59636f'); rect(ctx, x + sx, foot - 16, 1, 2, '#59636f'); rect(ctx, x + sx, foot - 38, 1, 1, '#7d8794') }
    rect(ctx, x - 6, foot - 47, 12, 6, '#39424f'); rect(ctx, x - 4, foot - 45, 8, 2, '#2e333b')
  } else {
    rect(ctx, x - 15, foot - 53, 3, 53, '#4a2c10')
    rect(ctx, x - 12, foot - 50, 1, 44, 'rgba(255,170,80,0.35)')
  }
  /* carved runes — faint by day, awake at night, burning the
   * motif's ember orange either way */
  const rune = night ? EMBER.bright : '#e07f2e'
  if (night) {
    ctx.fillStyle = `rgba(${EMBER.glow},0.16)`
    ctx.beginPath(); ctx.ellipse(x, foot - 32, 13, 20, 0, 0, Math.PI * 2); ctx.fill()
  }
  rect(ctx, x - 2, foot - 34, 4, 4, rune)
  rect(ctx, x - 1, foot - 33, 2, 2, open ? '#2a1708' : '#454e5c')
  rect(ctx, x - 11, foot - 44, 2, 6, rune); rect(ctx, x - 11, foot - 44, 4, 1, rune); rect(ctx, x - 11, foot - 40, 3, 1, rune)
  rect(ctx, x + 9, foot - 44, 2, 6, rune); rect(ctx, x + 7, foot - 41, 4, 1, rune)
  rect(ctx, x - 11, foot - 24, 2, 5, rune); rect(ctx, x - 11, foot - 21, 4, 1, rune)
  rect(ctx, x + 9, foot - 24, 2, 5, rune); rect(ctx, x + 9, foot - 24, 4, 1, rune)
  rect(ctx, x - 1, foot - 13, 2, 3, rune); rect(ctx, x - 2, foot - 11, 4, 1, rune)   // a fifth rune, low and central
}

function drawAltar(ctx: Ctx, x: number, foot: number, tablet: boolean, face: StructureFace = 'front') {
  /* The orbit's other faces of the altar: from behind, the same
   * tiers with a plain back — the carved panel faces the door, and
   * only the door; from either side, the tiers at their depth
   * (about three-fifths the width). The tablet rides the top from
   * every side: it is a thing ON the altar, not a carving. */
  if (face === 'back' || face === 'east' || face === 'west') {
    const hw = face === 'back' ? 18 : 11 // half-width of the base course
    ctx.fillStyle = 'rgba(6,8,12,0.32)'
    ctx.beginPath(); ctx.ellipse(x, foot + 2, hw + 4, 3, 0, 0, Math.PI * 2); ctx.fill()
    rect(ctx, x - hw, foot - 10, hw * 2, 10, '#55555f')
    rect(ctx, x - hw, foot - 10, hw * 2, 1, '#6d6d7a'); rect(ctx, x - hw, foot - 2, hw * 2, 2, '#43434c')
    rect(ctx, x - hw, foot - 6, hw * 2, 1, '#43434c')
    rect(ctx, x - hw + 4, foot - 15, (hw - 4) * 2, 5, '#5d5d6a'); rect(ctx, x - hw + 4, foot - 15, (hw - 4) * 2, 1, '#757583')
    rect(ctx, x - hw - 2, foot - 19, (hw + 2) * 2, 4, '#6d6d7a'); rect(ctx, x - hw - 2, foot - 19, (hw + 2) * 2, 1, '#83838f')
    if (face === 'back') { rect(ctx, x + 9, foot - 5, 2, 1, '#4c7040'); rect(ctx, x - 13, foot - 8, 3, 1, '#4c7040') }
    if (tablet) {
      rect(ctx, x - 4, foot - 24, 8, 5, '#8fa8c8')
      rect(ctx, x - 4, foot - 24, 8, 1, '#c8d8ee'); rect(ctx, x + 3, foot - 24, 1, 5, '#6d84a8')
      rect(ctx, x - 4, foot - 20, 8, 1, '#6d84a8')
      rect(ctx, x - 2, foot - 22, 1, 2, '#e6eefb'); rect(ctx, x + 1, foot - 23, 1, 3, '#e6eefb')
    }
    return
  }
  ctx.fillStyle = 'rgba(6,8,12,0.32)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 22, 3, 0, 0, Math.PI * 2); ctx.fill()
  /* tiered stone, each course lit on top and shaded at the front,
     with a mortar line cut across the base course */
  rect(ctx, x - 18, foot - 10, 36, 10, '#55555f')
  rect(ctx, x - 18, foot - 10, 36, 1, '#6d6d7a'); rect(ctx, x - 18, foot - 2, 36, 2, '#43434c')
  rect(ctx, x - 18, foot - 6, 36, 1, '#43434c')
  rect(ctx, x - 14, foot - 15, 28, 5, '#5d5d6a'); rect(ctx, x - 14, foot - 15, 28, 1, '#757583')
  rect(ctx, x - 20, foot - 19, 40, 4, '#6d6d7a'); rect(ctx, x - 20, foot - 19, 40, 1, '#83838f')
  /* carved front panel with glyph lines */
  rect(ctx, x - 8, foot - 9, 16, 6, '#494952')
  rect(ctx, x - 6, foot - 7, 5, 1, '#7d8aa0'); rect(ctx, x + 1, foot - 7, 5, 1, '#7d8aa0')
  rect(ctx, x - 4, foot - 5, 8, 1, '#66738a')
  rect(ctx, x - 6, foot - 3, 12, 1, '#66738a')
  rect(ctx, x + 13, foot - 6, 2, 1, '#4c7040'); rect(ctx, x - 16, foot - 4, 3, 1, '#4c7040')
  if (tablet) {
    rect(ctx, x - 4, foot - 24, 8, 5, '#8fa8c8')
    rect(ctx, x - 4, foot - 24, 8, 1, '#c8d8ee'); rect(ctx, x + 3, foot - 24, 1, 5, '#6d84a8')
    rect(ctx, x - 4, foot - 20, 8, 1, '#6d84a8')
    rect(ctx, x - 2, foot - 22, 1, 2, '#e6eefb'); rect(ctx, x + 1, foot - 23, 1, 3, '#e6eefb')
  }
}

/* =========================================================================
 * Ambience — pure presentation. Wind, birds, motes, ridge silhouettes and
 * eyes in the dark are weather and wildlife, never interactables: nothing
 * here reads or writes engine state, and anything the player can act on
 * still comes only from collectActors / the scene's prop tables.
 * ========================================================================= */

const hashStr = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return Math.abs(h) }

/** A small flock crosses the sky on a slow cycle. Day/dusk silhouettes in
 *  the diorama; in first person they read as distant specks. */
function drawBirds(ctx: Ctx, time: number, W: number, drift: number, scaleF = 1) {
  const cyc = time % 29
  if (cyc >= 10) return
  const p = cyc / 10
  const bx = -24 + p * (W + 48) + drift
  const flap = Math.round(Math.sin(time * 9) * 1.4 * scaleF)
  ctx.fillStyle = 'rgba(18,24,34,0.75)'
  const bird = (ox: number, oy: number, s: number) => {
    ctx.fillRect(Math.round(bx + ox - 3 * s), Math.round(oy - flap * s), Math.round(2.4 * s), Math.max(1, Math.round(s)))
    ctx.fillRect(Math.round(bx + ox + 1 * s), Math.round(oy - flap * s), Math.round(2.4 * s), Math.max(1, Math.round(s)))
    ctx.fillRect(Math.round(bx + ox - 1), Math.round(oy), Math.max(1, Math.round(2 * s)), Math.max(1, Math.round(s)))
  }
  bird(0, 36 + Math.sin(p * 8) * 4, scaleF)
  bird(16 * scaleF, 44 + Math.sin(p * 8 + 1) * 4, 0.75 * scaleF)
  bird(-14 * scaleF, 47 + Math.sin(p * 8 + 2) * 4, 0.65 * scaleF)
}

/** Drifting motes / blown leaves — a light wind made visible. */
function drawMotes(ctx: Ctx, time: number, W: number, H: number, horizon: number, warm: boolean) {
  const rnd = seeded(4242)
  ctx.fillStyle = warm ? 'rgba(255,214,150,0.5)' : 'rgba(240,238,220,0.42)'
  for (let i = 0; i < 12; i++) {
    const bx = rnd() * W, by = rnd() * (H - horizon - 24), sp = 3.5 + rnd() * 5, ph = rnd() * 9
    const x = ((bx + time * sp) % (W + 16) + W + 16) % (W + 16) - 8
    const y = horizon + 8 + ((by + time * (1.1 + (i % 3) * 0.35) + Math.sin(time * 0.8 + ph) * 5) % (H - horizon - 16) + H - horizon - 16) % (H - horizon - 16)
    ctx.fillRect(Math.round(x), Math.round(y), i % 4 === 0 ? 2 : 1, 1)
  }
}

/** Eyes in the dark treeline — a pair of faint points that fade in, hold,
 *  blink, and are gone. Environmental menace only; there is no actor here. */
function nightEyesAlpha(time: number): number {
  const cyc = time % 23
  if (cyc < 1.2) return cyc / 1.2
  if (cyc < 5.4) return (Math.abs(cyc - 3.1) < 0.14 || Math.abs(cyc - 4.4) < 0.12) ? 0.08 : 1
  if (cyc < 6.6) return 1 - (cyc - 5.4) / 1.2
  return 0
}

/** A far shape crosses the ridge line every minute or so — too distant to
 *  be anything the player could reach, gone before it can be studied.
 *  The line it crosses is the caller's horizon: the stage's for the
 *  cinematic view, the main view's screen-space band base for the
 *  hero camera. */
function drawRidgeSilhouette(ctx: Ctx, time: number, W: number, camOff: number, horizonY: number = STAGE_HORIZON) {
  const cyc = time % 67
  if (cyc >= 24) return
  const p = cyc / 24
  const sx = -30 + p * (W + 60) + camOff
  const sy = horizonY - 3 + Math.sin(p * Math.PI) * 2
  const lp = Math.round(Math.sin(time * 5.2) * 1)
  ctx.fillStyle = 'rgba(10,14,22,0.8)'
  ctx.fillRect(Math.round(sx - 8), Math.round(sy - 6), 15, 5)            // body
  ctx.fillRect(Math.round(sx + 6), Math.round(sy - 9), 5, 5)             // head/neck
  ctx.fillRect(Math.round(sx - 11), Math.round(sy - 8), 3, 3)            // tail
  ctx.fillRect(Math.round(sx - 6 + lp), Math.round(sy - 1), 2, 5)        // legs
  ctx.fillRect(Math.round(sx + 3 - lp), Math.round(sy - 1), 2, 5)
}

/* =========================================================================
 * ANIMATION SPEED — everything moves three times faster (Jacob:
 * "the characters are moving slow. The animations are slow in the
 * cinematic and third person. I want all animations sped up by 3").
 *
 * One factor, applied at the timing sources so nothing can drift
 * out of sync with anything else:
 *  - Both render loops run on ANIMATION time (real seconds ×
 *    ANIM_SPEED), so every cycle the loops drive from that clock —
 *    prowl, breathing, head-turn looks, lantern sway and flicker,
 *    grass sway, clouds, birds, motes, the night eyes, the ridge
 *    silhouette, the quarry light pulses, the hit-flash and its
 *    shake, the scene fade — runs 3× faster, together.
 *  - Actor travel and the walk cycle are constants (ACTOR_SPEED,
 *    WALK_CYCLE_RATE below), each multiplied by 3 in place: travel
 *    is 13.8 units/s and the legs cycle in exact proportion, so the
 *    stride length per unit is unchanged — actors stride faster,
 *    they do not skate.
 *  - Per-frame lerp rates (both camera follows, the FP facing
 *    settle) go through animRate(): the rate that reaches the same
 *    convergence in a third of the frames.
 *  - The FP nervous gaze WAS sped up with everything else in the
 *    ×3 round; Jacob has since carved it out explicitly: the scan
 *    now runs at one third of that rate (its own clock, divided by
 *    GAZE_SCAN_SLOWDOWN below) and sweeps wider. It is the single
 *    stated exception to this factor — everything else still takes
 *    the ×3.
 * NOT animation, and NOT sped up: the engine's turn logic, the
 * world clock / day-night length (App.tsx advances game time from
 * real elapsed time), autosave, and every gameplay semantic.
 * ========================================================================= */
export const ANIM_SPEED = 3
/** A per-frame lerp rate made ANIM_SPEED× faster: applying the
 *  base rate for 1/ANIM_SPEED as many frames lands in the same
 *  place, so the effective rate is 1 − (1 − base)^ANIM_SPEED. */
export const animRate = (base: number): number => 1 - Math.pow(1 - base, ANIM_SPEED)

/* =========================================================================
 * Cinematic camera — the player is the focal point, 24/7.
 * The camera state is a single world-x that lerps onto the player's
 * RENDERED position every frame; the orbit never enters the camera
 * state at all — it rotates the WORLD's projection around the player
 * (cineProject below), so the world sweeps around a player who never
 * leaves the follow point.
 * ========================================================================= */
export const CINE_FOLLOW_RATE = 0.09
export function cineCamStep(camX: number, playerX: number): number {
  return camX + (playerX - camX) * animRate(CINE_FOLLOW_RATE)
}
/** The cinematic orbit (Jacob: "still is not doing a 360 pan around
 *  like a drone or helicopter would around a major crash"). The old
 *  orbit was a SWAY: sin(phase) pushed the parallax layers ±11px and
 *  back — the world rocked, it never went AROUND. The next version
 *  made the phase a true REVOLUTION of the parallax layers — but
 *  Jacob confirmed the remaining flaw exactly: "the sky/mountains
 *  revolve, but the actual world around you (the shack, trees,
 *  NPCs) is staying put relative to you, so it reads as 'the
 *  background is scrolling' instead of 'a drone is circling the
 *  scene'."
 *
 *  So the orbit is now a revolution of the WORLD ITSELF. The phase
 *  is an angle that advances in ONE direction at a constant rate,
 *  one full turn per CINE_ORBIT_PERIOD_S seconds of real time, and
 *  in the cinematic view every prop and actor is projected through
 *  cineProject: its offset from the player is rotated by the phase,
 *  the rotated x becomes its screen offset and the rotated z
 *  becomes its depth — foot line, figure scale and draw order all
 *  read the rotated depth, so a tree at the player's side swings
 *  BEHIND them (higher, smaller, drawn first), comes around the
 *  other side, then sweeps IN FRONT (lower, larger, drawn over) —
 *  one full swing per object per revolution, like the helicopter
 *  circling the crash site with the subject pinned centre-frame.
 *  The parallax layers keep their continuous drift in the SAME
 *  direction (far ridges crawl, the near treeline travels faster,
 *  the blurred foreground sweeps fastest — no counter-rotation), a
 *  gentle altitude bob and the breathing zoom ride on the same
 *  angle, and the sprites stay billboarded side-view, as everywhere
 *  in this renderer. The advance is dt-based (real seconds), so the
 *  period is the period at any refresh rate. */
export const CINE_ORBIT_PERIOD_S = 24
/** Advance the orbit angle: vel eases the motion in and out around
 *  pauses; at vel 1 the angle gains exactly 2π per period. */
export const cineOrbitStep = (phase: number, vel: number, dt: number): number =>
  phase + vel * dt * (Math.PI * 2 / CINE_ORBIT_PERIOD_S)
/** Continuous one-direction drift (stage px) the orbit gives each
 *  backdrop layer per radian of phase: depth sets the speed — the
 *  far range barely moves, the near treeline travels ~3× farther
 *  over one revolution, and the foreground layer (in the draw loop)
 *  sweeps faster still. */
export const ORBIT_DRIFT: [number, number, number] = [9, 18, 30]
/** Rotate a world offset (dx east, dz toward the viewer) by the
 *  orbit angle. The sign convention is chosen so the rotated depth
 *  rz plugs straight into the stage machinery (stageFootY /
 *  stageScale / draw order all take a plain z): rz < 0 is BEHIND
 *  the player (feet higher, figure smaller, drawn first), rz > 0 is
 *  IN FRONT (feet lower, larger, drawn over). An object due east of
 *  the player therefore swings behind at θ=π/2, reaches the west at
 *  θ=π, and sweeps in front at θ=3π/2 — and on screen everything
 *  travels right-to-left, the same direction the backdrop drift and
 *  the foreground sweep already move. An offset of exactly (0, 0) —
 *  the player themself — rotates to (0, 0) at every angle: the
 *  pinned subject cannot jitter. */
export function cineOrbitRotate(dx: number, dz: number, theta: number): { rx: number; rz: number } {
  const c = Math.cos(theta), s = Math.sin(theta)
  return { rx: dx * c + dz * s, rz: -dx * s + dz * c }
}
/** The cinematic projection: where a world point (x, z) lands in a
 *  view `viewW` wide when the camera has orbited by `theta` around
 *  a player standing at (playerX, playerZ) whose own screen position
 *  is `anchorX` (the follow point — viewW/2 once the follow has
 *  converged). Returns the screen x, the foot line and the figure
 *  scale at the ROTATED depth, plus the rotated depth itself (rz,
 *  signed) and the effective stage z (zeff = playerZ + rz) that the
 *  draw order sorts by. The player's own position projects to
 *  (anchorX, stageFootY(playerZ)) at every θ — the invariance the
 *  follow camera promises. */
export function cineProject(viewW: number, x: number, z: number, anchorX: number, playerX: number, playerZ: number, theta: number): { sx: number; fy: number; figureScale: number; rz: number; zeff: number } {
  void viewW // the anchor carries the frame position; viewW is kept for symmetry with mainProject
  const { rx, rz } = cineOrbitRotate(x - playerX, z - playerZ, theta)
  const zeff = playerZ + rz
  return { sx: anchorX + rx * WORLD_PX, fy: stageFootY(zeff), figureScale: stageScale(zeff), rz, zeff }
}

/* =========================================================================
 * Which face of a building the orbiting camera sees.
 *
 * Jacob: standing in front of the shack, the cinematic swung the
 * shack AROUND him but the shack itself stayed its front facade the
 * whole revolution — a billboard, not a building. The orbit's own
 * geometry says where the camera is: the projection behaves as a
 * camera parked CINE_ORBIT_RADIUS units from the player on the
 * side the world appears to rotate away from — at phase θ the
 * camera sits at player + (−R·sinθ, +R·cosθ) (south of the player
 * at θ=0, looking north at the facades the game has always drawn;
 * east at θ=π/2; north — behind the buildings — at θ=π; west at
 * θ=3π/2). A structure at offset (dx, dz) from the player is seen
 * from the direction v = camera − structure; the dominant axis of
 * v names the face: v pointing south of the structure (vz > 0,
 * camera on its south side) shows its FRONT — the face the static
 * views have always drawn — vz < 0 its BACK, vx > 0 its EAST side,
 * vx < 0 its WEST side. Only the cinematic view asks; every other
 * view keeps 'front', the facade the game was drawn around.
 * ========================================================================= */
export type StructureFace = 'front' | 'back' | 'east' | 'west'
export const CINE_ORBIT_RADIUS = 12
export function orbitFaceFor(dx: number, dz: number, theta: number): StructureFace {
  const vx = -dx - CINE_ORBIT_RADIUS * Math.sin(theta)
  const vz = -dz + CINE_ORBIT_RADIUS * Math.cos(theta)
  if (Math.abs(vz) >= Math.abs(vx)) return vz >= 0 ? 'front' : 'back'
  return vx >= 0 ? 'east' : 'west'
}

/* =========================================================================
 * Main camera — third person, close behind the player (Valheim /
 * Grounded), built on the same stage projection as the cinematic view.
 *
 * Jacob: "I still want the main camera to look more like Valheim or
 * Grounded." What that means in this renderer:
 *
 *  - TIGHT FOLLOW, PLAYER ANCHORED. The camera state lerps onto the
 *    player's rendered position (0.30/frame — more than double the
 *    old 0.14, matched to the first-person camera's settle speed;
 *    the cinematic follow stays a lazy 0.09), and the frame is then composed AROUND the player: a
 *    constant hero transform (MAIN_ZOOM about the player's stage
 *    position, re-anchored to (centre, MAIN_ANCHOR_Y)) pins the player
 *    big in the lower-centre foreground while the world scrolls past.
 *    The player cannot drift to a stage edge — there is no stage any
 *    more, there is a camera.
 *  - THE WORLD TOWERS. MAIN_ZOOM enlarges everything around the
 *    anchor, so trees, the shack, pillars and the rune door rise well
 *    past the horizon into the sky, large against a player who is
 *    himself ~a third of the frame height — Grounded's small-person-
 *    in-a-giant-world read, at readable size.
 *  - HONEST POSITIONS. The transform is one uniform map of the stage
 *    rendering, so every actor and prop keeps exactly the screen
 *    position the stage projection gives it relative to the player —
 *    mainProject() below is that map in closed form (converged
 *    camera), and the tests pin NPC offsets against it.
 *  - EDGES. The backdrop is painted wider than the frame and the sky /
 *    ground gradient spans it, so when the player stands at a scene
 *    boundary the backdrop simply continues — no void, no clamp seam.
 * ========================================================================= */
export const MAIN_FOLLOW_RATE = 0.3
export function mainCamStep(camX: number, playerX: number): number {
  return camX + (playerX - camX) * animRate(MAIN_FOLLOW_RATE)
}
/** The hero framing: the world rendering is magnified by this much
 *  about the player, and the player's feet are pinned this far down
 *  the 270px frame — lower-centre foreground, head in the frame's
 *  middle band, world rising behind and above them.
 *
 *  COMPOSITION ROUND 2 (Jacob, with a photo of his laptop: "the
 *  mountains are on the bottom, when they should be on the top…
 *  the character is standing on mountains, but should never be
 *  able"). The round-1 fix measured the spawn view and passed it —
 *  but Jacob's save had him standing at the clearing's far north
 *  edge, and there the OLD framing fell apart completely, measured
 *  this round by rendering the shipped code at his conditions
 *  (midday, z=-12): because the backdrop was painted THROUGH the
 *  hero transform, the stage horizon's screen height was
 *  MAIN_ANCHOR_Y − (stageFootY(playerZ) − STAGE_HORIZON) · ZOOM —
 *  y≈84 at spawn, but y≈227 (84% down the frame) at z=-12. The
 *  ridge ranges are anchored to that horizon, so they slid down
 *  with it: at the north edge the mountain band filled the lower
 *  middle of the frame, its base landed at the player's ankles,
 *  the depth-shrunk player stood ~28% tall inside it, and the dog
 *  stood squarely ON the ridge line. No clamp on the stage-space
 *  backdrop can fix that — the backdrop's screen position was a
 *  function of where the player stands.
 *
 *  So the main view's backdrop no longer goes through the hero
 *  transform at all. It is painted in SCREEN space: sky, sun/moon,
 *  clouds and the three ridge ranges live in a fixed band at the
 *  very top of the frame, bases on MAIN_SKY_HORIZON, and below that
 *  line the frame is ground — the stage ground is re-anchored so
 *  its top edge lands exactly on the band's base at every player
 *  position. Mountains at the top, world around the character,
 *  feet on earth: a property of the frame, not of the position.
 *  MAIN_ZOOM also rises 1.9 → 2.5 (Jacob: "still zoomed way out
 *  and needs to be closer"), and the main view's figure depth scale
 *  is compressed (mainStageScale) so the player stays big even at
 *  the far edge of the world: ~128px at spawn (47% of the frame),
 *  ~103px (38%) at the far north edge. The price is the honest one:
 *  the frame shows ≈8.7 world units across, and a same-depth NPC
 *  leaves the frame at ≈4.4 units east/west — still outside
 *  talking range (3.2u), which stays in frame. */
export const MAIN_ZOOM = 2.5
export const MAIN_ANCHOR_Y = 238
/** The main view's mountain band: the ridge ranges' bases sit on
 *  this screen line and their crests rise above it — the top ~23%
 *  of the frame is sky and distance, everything below the line is
 *  the world the character stands in. Fixed in screen space, so no
 *  player position can drag the mountains down the frame again. */
export const MAIN_SKY_HORIZON = 62
/** The main view's figure depth scale: the stage's honest range
 *  (0.55 far → 1.19 near) shrank a far-edge player to a token —
 *  28% of the frame at z=-12 under the old zoom, standing inside
 *  the slid-down ridge band in Jacob's photo. The main camera is a
 *  composed shot, so its depth range is compressed (0.86 far →
 *  1.14 near): far figures still read smaller than near ones, but
 *  nobody the camera follows shrinks away. The cinematic view keeps
 *  the stage's own stageScale — its framing is the wide one. */
export const mainStageScale = (z: number): number => 0.86 + (z + 12) * 0.01375
/** Where the main camera puts a world point once its follow has
 *  converged (camX = the player's x): screen x, foot y, and the total
 *  figure draw scale at that depth. One projection for everything —
 *  an NPC three units east of the player stands exactly
 *  3 · WORLD_PX · MAIN_ZOOM px right of the player's anchor. */
export function mainProject(viewW: number, x: number, z: number, camX: number, playerZ: number): { sx: number; fy: number; figureScale: number } {
  return {
    sx: viewW / 2 + (x - camX) * WORLD_PX * MAIN_ZOOM,
    fy: MAIN_ANCHOR_Y + (stageFootY(z) - stageFootY(playerZ)) * MAIN_ZOOM,
    figureScale: mainFigureScale(z),
  }
}
/** The main view's total draw scale for a figure standing at depth z —
 *  the reference truth every other view's distances are judged
 *  against (see the FP calibration below). Since composition round 2
 *  it runs on the main view's compressed depth scale (mainStageScale),
 *  not the stage's — the FP law below was fitted against an older
 *  main framing and is retained as an invariance record, not a live
 *  fit; see its own comment. */
export const mainFigureScale = (z: number): number => mainStageScale(z) * STAGE_FIGURE * MAIN_ZOOM

/* =========================================================================
 * Point-and-click: the main view's screen ↔ world map, in closed form.
 *
 * The main view draws through the hero transform about the RENDERED
 * player position (see heroOn in the draw loop): a world point lands
 * at canvasX = W/2 + (x − playerX) · WORLD_PX · MAIN_ZOOM and
 * canvasY = MAIN_ANCHOR_Y + (stageFootY(z) − stageFootY(playerZ)) ·
 * MAIN_ZOOM. The camera's own lag (camX) cancels out of that map —
 * the hero transform is anchored on the player, not the camera — so
 * a click inverts with the player's rendered position alone, and a
 * hotspot's screen position is the same map. Both are pure, so the
 * click handler, the hit test and the tests all share one truth.
 * ========================================================================= */
/** Canvas coordinates of a world point in the main view, given the
 * rendered player position (the frame's anchor). */
export function mainScreenPoint(viewW: number, x: number, z: number, playerX: number, playerZ: number): { sx: number; fy: number } {
  return {
    sx: viewW / 2 + (x - playerX) * WORLD_PX * MAIN_ZOOM,
    fy: MAIN_ANCHOR_Y + (stageFootY(z) - stageFootY(playerZ)) * MAIN_ZOOM,
  }
}
/** Inverse: the world point under a canvas point in the main view.
 * stageFootY is linear in z (5.0px per unit), so the inverse is
 * exact — no iteration, no approximation. */
export function mainWorldPoint(viewW: number, sx: number, fy: number, playerX: number, playerZ: number): { x: number; z: number } {
  return {
    x: playerX + (sx - viewW / 2) / (WORLD_PX * MAIN_ZOOM),
    z: playerZ + (fy - MAIN_ANCHOR_Y) / (MAIN_ZOOM * 5.0),
  }
}

/* =========================================================================
 * Hotspots — the small clickable markers in the sim (Jacob: "the
 * boxes are small"). Every interactable present in the scene gets
 * one: people, creatures, objects, scene exits. A marker is a tiny
 * ember diamond at the target's base — never a button, never big
 * enough to cover a figure. What a tap DOES depends on the kind:
 * people and objects are walked to (their contextual tiles appear
 * when you arrive); creatures are walked to and then approached
 * through the engine (walking into a territorial boar's ground IS
 * the fight, exactly as tapping its Attack tile would be); exits
 * are walked to and then travelled through. The derivation reads
 * the same state the deck does, so a hotspot can never offer
 * something the tiles wouldn't.
 * ========================================================================= */
export type HotspotKind = 'person' | 'creature' | 'object' | 'exit'
export type Hotspot = {
  id: string; kind: HotspotKind; label: string; x: number; z: number;
  /** How close the walk stops: speaking distance for people, the
   * engine's 0.55 approach stop for creatures and objects, 0 for
   * exits (you walk onto the edge itself). */
  approachStop: number;
  /** The command dispatched on arrival, or null when arrival is
   * the whole act (people, objects — the tiles take it from there). */
  command: string | null;
}
/** Where a scene's exits sit on the ground: the edge of the world
 * the road actually leaves by. The winch and the stone door double
 * as exits when their routes are open (see hotspotsFor's dedupe). */
const EXIT_POINTS: Record<string, Record<string, { x: number; z: number; label: string }>> = {
  clearing: {
    road: { x: 10.5, z: -2, label: 'Eastbound Track' },
    quarry: { x: -8.5, z: -10.5, label: 'Old Quarry' },
  },
  road: {
    quarry: { x: 2, z: -10.5, label: 'Old Quarry' },
  },
  quarry: {
    road: { x: 0, z: 7.5, label: 'Eastbound Track' },
    'lower-passage': { x: -2.8, z: -2.5, label: 'Descend — Lower Passage' },
  },
  'lower-passage': {
    quarry: { x: 0, z: -9, label: 'Climb Back to the Quarry' },
    'deep-chamber': { x: 0, z: -10, label: 'Step Through the Door' },
  },
  'deep-chamber': {
    'lower-passage': { x: 0, z: -10, label: 'Back to the Lower Passage' },
  },
}
/* The edges a hotspot can be: the map's edges plus the two
 * underground returns, which the map's list omits (they are
 * 'go back' commands, not map routes) but which the engine
 * honestly accepts — a hotspot must exist for every way out.
 * Deliberately NOT here: road→clearing and quarry→clearing.
 * The engine has no return route to the clearing at all — no
 * tile offers it, routeCommand knows no such command — so no
 * marker may pretend one exists. That gap is pre-existing (the
 * tiles agree with it); it needs Jacob's call, not a hotspot. */
const EXIT_EDGES: Array<[string, string]> = [
  ...MAP_EDGES,
  ['quarry', 'road'],
  ['lower-passage', 'quarry'],
  ['deep-chamber', 'lower-passage'],
]
export function hotspotsFor(world: GameState): Hotspot[] {
  if (shackInterior(world)) return [] // the room is a station, not a walk
  if (world.combat) return [] // a fight owns the player's feet
  const out: Hotspot[] = []
  const alive = (id: string) => {
    const c = (world.creatures ?? []).find(cr => cr.id === id)
    return !!c && c.alive && c.fledDay !== world.day
  }
  // people, at their live positions (schedules move them)
  for (const npc of world.npcs) {
    if (!(NPC_SCENES[npc.id] ?? []).includes(world.scene)) continue
    if (npc.alive === false) continue
    /* Gone is gone: a departed NPC leaves no hotspot to walk to —
     * the road is empty where she used to watch. */
    if (npc.gone) continue
    out.push({ id: npc.id, kind: 'person', label: npc.name, x: npc.x, z: npc.z, approachStop: PERSON_APPROACH_STOP, command: null })
  }
  // creatures, at their home posts — and the shadowing stray at the
  // edges, which the engine deliberately keeps uncornerable (its
  // approach handler answers with the keep-its-distance line)
  const creature = (id: string, scene: string, home: [number, number], label: string, command: string) => {
    if (world.scene !== scene || !alive(id)) return
    out.push({ id, kind: 'creature', label, x: home[0], z: home[1], approachStop: 0.55, command })
  }
  creature('quarry-dog', 'quarry', DOG_POS, 'Feral Dog', 'approach the feral dog')
  creature('track-boar', 'road', BOAR_POS, 'Territorial Boar', 'approach the territorial boar')
  creature('road-dog', 'road', ROAD_DOG_POS, 'Stray Dog', 'approach the stray dog')
  if ((world.flags ?? []).includes('road_dog_shadowing') && alive('road-dog')) {
    if (world.scene === 'clearing') out.push({ id: 'road-dog-shadow', kind: 'creature', label: 'Stray Dog', x: 7.6, z: -6.4, approachStop: 0.55, command: 'approach the stray dog' })
    if (world.scene === 'quarry') out.push({ id: 'road-dog-shadow', kind: 'creature', label: 'Stray Dog', x: 6.8, z: -1.2, approachStop: 0.55, command: 'approach the stray dog' })
  }
  // objects — the same landmarks the deck's investigate gates use
  const object = (id: string, scene: string, x: number, z: number, label: string, present: boolean = true) => {
    if (world.scene !== scene || !present) return
    out.push({ id, kind: 'object', label, x, z, approachStop: 0.55, command: null })
  }
  object('shack', 'clearing', SHACK_POS[0], SHACK_POS[1], 'The Shack')
  object('milestone', 'clearing', 6.5, -2, 'Milestone')
  object('milestone', 'road', 6.5, -2, 'Milestone')
  object('winch', 'quarry', WINCH_POS[0], WINCH_POS[1], 'The Winch')
  object('blue-scarf', 'quarry', 1.4, -3.5, 'Blue Scarf', !world.player.inventory.includes('blue scarf'))
  object('strange-light', 'quarry', -1.5, -5.5, 'Strange Light')
  object('scratched-writing', 'lower-passage', -3.8, -4, 'Scratched Writing')
  object('rune-door', 'lower-passage', DOOR_POS[0], DOOR_POS[1], 'Stone Door', !(world.flags ?? []).includes('stone_door_open'))
  object('altar', 'deep-chamber', ALTAR_POS[0], ALTAR_POS[1], 'The Altar')
  // exits — only where the engine honestly routes from here (the
  // winch and the door are already objects above; when their route
  // opens, the exit replaces the object at the same spot)
  for (const [from, to] of EXIT_EDGES) {
    if (from !== world.scene) continue
    const command = routeCommand(world, to)
    if (!command) continue
    const edge = EXIT_POINTS[from]?.[to]
    if (!edge) continue
    const clash = out.findIndex(h => Math.hypot(h.x - edge.x, h.z - edge.z) < 0.6)
    if (clash >= 0) out.splice(clash, 1)
    out.push({ id: `exit-${to}`, kind: 'exit', label: edge.label, x: edge.x, z: edge.z, approachStop: 0, command })
  }
  return out
}

/* =========================================================================
 * The stage projection — a camera ON the ground, not above it.
 * The first ground-camera round (horizon at y=96, feet in a band at
 * the very bottom) still read as an AIR view in the clearing, and the
 * measurements said why: the ground plane filled 174 of 270 rows
 * (64% of the frame), the farthest feet stood ~108px BELOW the
 * horizon with nothing but empty textured dirt in between, the
 * ground's tonal patches and speckle were one size spread evenly
 * over that whole plane (a floor seen from above), and a person
 * rendered ~20px tall — 7% of the frame. Sprites were already
 * upright side elevations; the PLANE was the problem.
 *
 * So now the geometry is a true ground view. The horizon sits LOW
 * in the frame (y=178): the sky and ridge backdrop own the top
 * two-thirds, and the ground is a 92px band at the bottom. Distant
 * feet land just under the horizon (z=-12 → 8px below it), so far
 * figures and props stand ON the horizon line and their heads,
 * roofs and canopies cross into the sky; near feet reach the bottom
 * edge. And figures are drawn at STAGE_FIGURE — deliberately larger
 * than the world window's scale (the Octopath trick): a person at
 * the baseline is ~41-44px tall, ~16% of the frame, not a token on
 * a floor. Depth stays honest: farther z = higher feet, smaller
 * scale, nearer the horizon — it just reads across, not down.
 * ========================================================================= */
export const STAGE_HORIZON = 178
export const stageFootY = (z: number): number => STAGE_HORIZON + 6 + (z + 12) * 5.0
export const stageScale = (z: number): number => 0.55 + (z + 12) * 0.032

/* =========================================================================
 * Ridge profiles — the mountain ranges are FUNCTIONS of position,
 * not fixed polygons. Each layer's crest height at any x is a smooth
 * value-noise swell between seeded segment peaks, defined for every
 * x, positive everywhere (a crest is always ABOVE its horizon line,
 * never below it — that is a property of the function, not a clamp
 * applied after the fact). Two payoffs:
 *  - The cinematic orbit can drift the layers in one direction
 *    forever: sampling the same function at x + drift wraps
 *    seamlessly, where sliding a fixed polygon ran out of mountain.
 *  - The main camera paints its ranges from the same functions in
 *    SCREEN space (see MAIN_SKY_HORIZON), so the band's position is
 *    a property of the frame, not of where the player happens to
 *    stand — the round-2 composition fix.
 * ========================================================================= */
export const RIDGE_SEG: [number, number, number] = [118, 86, 64]
export const RIDGE_AMP: [number, number, number] = [30, 40, 20]
export const RIDGE_MIN: [number, number, number] = [8, 5, 3]
export function ridgeHeightAt(layer: number, x: number): number {
  const seg = RIDGE_SEG[layer], amp = RIDGE_AMP[layer], min = RIDGE_MIN[layer]
  const i = Math.floor(x / seg), f = (x - i * seg) / seg
  const peak = (n: number) => {
    const s = Math.sin(n * 127.1 + layer * 311.7) * 43758.5453
    return min + (s - Math.floor(s)) * (amp - min)
  }
  const u = f * f * (3 - 2 * f) // smoothstep: crests join without corners
  return peak(i) + (peak(i + 1) - peak(i)) * u
}
/* SPACING (Jacob: "there's a lot of distance between points in the
 * visual space but it's all squished together — I want it more spread
 * out and open. The game should feel big."). Measured, the squish was
 * mostly DEPTH: the old stageFootY slope was 3.55px per z-unit, so two
 * people six units apart in depth (Mara at z=-7.2, Bramble at z=-1.2)
 * stood ~32px apart vertically in the main view while their figures
 * are 40-67px tall — everything stacked into one shallow band and the
 * clearing read as one tight diorama. The fix spreads BOTH axes:
 *  - WORLD_PX 18 → 22 (+22%): the main view's hero framing now maps
 *    22 · MAIN_ZOOM = 55px to a world unit horizontally (27px in the
 *    first hero framing at zoom 1.5, 41.8 at 1.9, 55 since
 *    composition round 2 raised MAIN_ZOOM to 2.5 — see MAIN_ZOOM);
 *    the stage shows ≈21.8 units across, the main view ≈8.7, the
 *    side views ≈12.
 *  - stageFootY slope 3.55 → 5.0px per z-unit (+41%): depth points
 *    separate vertically — that same Mara↔Bramble gap is now 75px
 *    in the main view (57px at zoom 1.9, ~32 before the spacing
 *    round) — and far feet still land 6px under the horizon while
 *    near feet pass the bottom edge, so the band stays honest.
 *  - stageScale's depth range widens (0.55 far → 1.19 near, was
 *    0.60 → 1.03): far figures shrink more, near figures grow more,
 *    so size itself argues distance. (The main view compresses this
 *    range for its figures — mainStageScale — so its followed
 *    player never shrinks to a token at the far edge.)
 * Bigness has a price and it is the right one: fewer landmarks share
 * the frame. In the main view a same-depth NPC leaves the frame at
 * ≈4.4 units east/west of the player (240px ÷ 55px) — still outside
 * talking range (labels show under 3.2 units, and interaction
 * auto-approaches first), so anyone you can speak to is someone you
 * can see; the rest of the world is genuinely ELSEWHERE and scrolls
 * in as you travel. The cinematic view shares this projection and
 * spreads with it; the first-person view is a true pinhole
 * projection whose spacing was already honest, and is unchanged. */
export const WORLD_PX = 22
export const STAGE_FIGURE = 1.6
/** Where the player lands on screen for a given camera state. With the
 *  cinematic follow this converges to exactly viewW / 2 and stays there. */
export function playerScreenX(viewW: number, playerX: number, camX: number): number {
  return viewW / 2 + (playerX - camX) * WORLD_PX
}

/* =========================================================================
 * World speed (Jacob: "I still want the simulated world to move
 * faster. The first person looking around quickly is perfect and
 * matches the speed I want the world to move at."). Measured against
 * the FP camera he praised: its gaze saccades ease at rate 11/s (a
 * shift lands in ~0.2s) and its facing settles behind real movement
 * with a ~0.13s time constant — quick, decisive motion. The world
 * moved nothing like that: actors interpolated at 2.4 units/s (a
 * 10-unit walk took over 4 seconds of gliding) and the main camera
 * followed at 0.14/frame. So travel speed nearly doubles to
 * ACTOR_SPEED, the walk cycle speeds up in proportion (same stride
 * length per unit travelled — legs move faster because the actor
 * does, not because the animation was sped up in place), and the
 * main follow more than doubles to 0.30/frame, settling in ~0.25s
 * the way the FP facing does. This is render/travel speed only:
 * combat timing, telegraphs and the observe contract are engine
 * semantics and are untouched. The cinematic view keeps its slow
 * 0.09 follow and breathing drift — it is the relaxed camera by
 * design — but its actors stride at the same ACTOR_SPEED, because
 * the world is the same world in every window.
 * ========================================================================= */
/* ×3 ROUND (Jacob: "all animations sped up by 3"): both constants
 * multiplied by 3 in place — travel 4.6 → 13.8 units/s, walk cycle
 * 30 → 90 rad/s — so the stride length per unit travelled is
 * exactly what it was, only covered three times faster. A 10-unit
 * walk is now ~0.7s of striding; interpolation is delta-timed, so
 * it stays smooth at any display rate, no judder. See ANIM_SPEED
 * above for the rest of the round. */
export const ACTOR_SPEED = 13.8
export const WALK_CYCLE_RATE = 90

/** The quarry dog prowls: it paces a short patrol around its engine post,
 *  turning at each end. Presentation only — the engine still owns the
 *  dog's location, health and temper; this is the animal shifting its
 *  weight through the ground it already guards. */
export function dogProwl(time: number): { dx: number; dz: number; moving: boolean; walk: number; flip: boolean } {
  const leg = 8 // seconds per pass
  const ph = (time % (leg * 2)) / leg // 0..2
  const tri = ph < 1 ? ph : 2 - ph
  const ease = tri * tri * (3 - 2 * tri)
  const dx = (ease - 0.5) * 1.8
  const eps = 0.05
  const ph2 = ((time + eps) % (leg * 2)) / leg
  const tri2 = ph2 < 1 ? ph2 : 2 - ph2
  const dx2 = ((tri2 * tri2 * (3 - 2 * tri2)) - 0.5) * 1.8
  const vel = (dx2 - dx) / eps
  return { dx, dz: Math.sin(time * 0.45) * 0.22, moving: Math.abs(vel) > 0.05, walk: time * 6.5, flip: vel < -0.02 }
}

/** An NPC's stroll around their post — the visible half of the
 *  world's routines (Jacob: "the game feels like it's at a
 *  standstill most of the time"). Presentation only, anchored at the
 *  engine's post exactly the way dogProwl is: the engine still owns
 *  where the NPC is; this is the person shifting through the ground
 *  they stand on — a slow walk out, a pause to look at the road, the
 *  walk back, a longer pause. A pure function of animation time and
 *  a per-NPC seed, so it is identical on every frame and every load,
 *  and it stands down for combat, the dead, and the sleeping (the
 *  caller checks `resting`). The cycle is 34 seconds: out 8, pause 6,
 *  back 8, pause 12 — mostly stillness, which is what makes the
 *  walking read as life instead of pacing. */
export function npcPatrol(time: number, seed: number): { dx: number; dz: number; moving: boolean; walk: number; flip: boolean } {
  const CYCLE = 34, OUT = 8, PAUSE1 = 6, BACK = 8
  const t = ((time + seed * 13.7) % CYCLE + CYCLE) % CYCLE
  const ease = (k: number) => k * k * (3 - 2 * k)
  let k = 0, moving = false
  if (t < OUT) { k = ease(t / OUT); moving = true }
  else if (t < OUT + PAUSE1) { k = 1 }
  else if (t < OUT + PAUSE1 + BACK) { k = 1 - ease((t - OUT - PAUSE1) / BACK); moving = true }
  const amp = 1.05
  const dx = (k - 0.5) * 2 * amp * 0.9
  const dz = Math.sin(k * Math.PI) * 0.38 * (seed % 2 === 0 ? 1 : -1)
  /* walk phase from the same easing derivative the dog uses: sample
     the offset a breath later and read the velocity off it */
  const eps = 0.05
  const t2 = ((time + eps + seed * 13.7) % CYCLE + CYCLE) % CYCLE
  let k2 = 0
  if (t2 < OUT) k2 = ease(t2 / OUT)
  else if (t2 < OUT + PAUSE1) k2 = 1
  else if (t2 < OUT + PAUSE1 + BACK) k2 = 1 - ease((t2 - OUT - PAUSE1) / BACK)
  const vel = (k2 - k) / eps
  return { dx, dz, moving: moving && Math.abs(vel) > 0.004, walk: time * 6.5, flip: vel < -0.002 }
}

/** The boar at its wallow: it does not prowl like the dogs — it
 *  roots, shifts its weight, and now and then drags itself a few
 *  feet through its own mud. Presentation only, like the prowl;
 *  a slow 26-second cycle of small moves and long stillness, with
 *  the head-down rooting bob while it shifts. */
export function boarShift(time: number, seed: number): { dx: number; dz: number; moving: boolean; walk: number; flip: boolean; root: number } {
  const CYCLE = 26
  const t = ((time + seed * 7.3) % CYCLE + CYCLE) % CYCLE
  const ease = (k: number) => k * k * (3 - 2 * k)
  /* two short shifts per cycle: out over 5s, hold, back over 5s */
  let k = 0, moving = false
  if (t < 5) { k = ease(t / 5); moving = true }
  else if (t < 13) { k = 1 }
  else if (t < 18) { k = 1 - ease((t - 13) / 5); moving = true }
  const dx = (k - 0.5) * 1.1
  const dz = Math.sin(k * Math.PI) * 0.3
  /* rooting: while it holds at the far end it works the ground —
     a slow double-nod the caller folds into the figure's bob */
  const root = t >= 5 && t < 13 ? Math.max(0, Math.sin((t - 5) * 1.9)) * 0.9 : 0
  return { dx, dz, moving, walk: time * 5.2, flip: dx < 0, root }
}

/** The draw-time settle: no figure may stand ON the player. However
 * two figures came to be co-located — an approach, a spawn, a
 * schedule walk through the player's spot — the approached (or
 * approached-by) figure is drawn stepped aside to a readable
 * separation, so neither sprite ever fully buries the other. Pure
 * presentation: engine positions are untouched; this only decides
 * where the pixels go. Returns the offset to ADD to the actor's
 * drawn position (zero when already readable). */
export const SETTLE_SEPARATION = 0.85
export function settleOffset(px: number, pz: number, ax: number, az: number, seed = 0): { dx: number; dz: number } {
  const dx = ax - px, dz = az - pz
  const dist = Math.hypot(dx, dz)
  if (dist >= SETTLE_SEPARATION) return { dx: 0, dz: 0 }
  if (dist < 0.001) {
    /* exactly coincident: step aside on a per-actor bearing so two
       figures on the same spot don't pick the same side */
    const ang = (seed % 8) * (Math.PI / 4)
    return { dx: Math.cos(ang) * SETTLE_SEPARATION, dz: Math.sin(ang) * SETTLE_SEPARATION }
  }
  const push = (SETTLE_SEPARATION - dist) / dist
  return { dx: dx * push, dz: dz * push }
}

/** How a non-combat actor's rendered position closes on its engine
 * position: an ease, not a race. The player and combat opponents
 * keep ACTOR_SPEED (the dial Jacob approved — a fight and your own
 * feet answer NOW); an NPC crossing the clearing to a new post
 * WALKS there over a couple of seconds and settles the last of it,
 * instead of snapping across in a third of a second. */
export const NPC_GLIDE_RATE = 2.0
export function ambientGlideStep(dist: number, dt: number): number {
  return Math.min(dist, Math.max(dt * 0.35, dist * (1 - Math.exp(-dt * NPC_GLIDE_RATE))))
}

type Actor = {
  id: string; kind: 'player' | 'mara' | 'derren' | 'bramble' | 'dog' | 'boar'
  x: number; z: number; name?: string; alive: boolean
  /** The NPC's current schedule block is a resting one (or their
   * needs drove them to it): they lie still — no patrol. Mirrors the
   * engine's own choice in applySchedules. */
  resting?: boolean
  /** Dead, and staying in the world as a corpse (see drawCorpse). */
  dead?: boolean
  /** Combat truth, when this actor is the current opponent (or the
   * player): the renderer draws the fight the story is telling —
   * position, wounds and posture — not the actor's ambient post. */
  health?: number; maxHealth?: number
  charging?: boolean; exhausted?: boolean; offBalance?: boolean
  /** The opponent has yielded and is on their knees awaiting the
   * player's word (combat.surrenderOffer). */
  yielding?: boolean
  /** The player has climbed (combat.playerHighGround): draw them up. */
  highGround?: boolean
  /** This actor is the current combat opponent: no ambient prowl,
   * no patrol — it is where the fight puts it. */
  inCombat?: boolean
}

/** Every actor the engine places in the current scene — shared by all views.
 * A creature that fled a fight is gone from its ground for the rest of
 * the day and is NOT collected; a dead one is collected as a corpse. A
 * creature the PLAYER fled from never left, so it stays.
 *
 * COMBAT SYNC (the bug Jacob caught — "the sim is supposed to show
 * what is happening; it doesn't"): this used to place every creature
 * at its fixed home post and every NPC at its schedule position, and
 * the combat block below only added an opponent that wasn't already
 * listed — so for the whole of a fight the sim drew the dog standing
 * at its post while the story had it closing, lunging, charging,
 * being shoved and dying somewhere else entirely. Now the combat
 * opponent's live record (position, health, posture) OVERRIDES the
 * ambient entry for the same id, and a creature's corpse rests where
 * the engine recorded its death (creature.x/z), not back at its post. */
export function collectActors(w: GameState): Actor[] {
  const actors: Actor[] = []
  const opp = w.combat?.opponents[0]
  const isOpp = (id: string) => !!opp && opp.id === id && w.combat?.scene === w.scene
  for (const npc of w.npcs) {
    if (!(NPC_SCENES[npc.id] ?? []).includes(w.scene)) continue
    /* Gone is gone: a departed NPC draws no figure on the road
     * she left — the world must not show her standing where the
     * engine says she isn't. */
    if (npc.gone) continue
    const fighting = isOpp(npc.id)
    /* resting, the way the engine itself decides it in
       applySchedules: the current block is a resting block, or the
       NPC's energy is spent and a resting block exists to take them */
    const hourNow = Number(w.time.slice(0, 2)) || 0
    const schedNow = npc.schedule?.find(e => hourNow >= e.startHour && hourNow < e.endHour)
    const resting = !!schedNow && (!!schedNow.resting || (!!npc.needs && npc.needs.energy <= 18 && !schedNow.resting && (npc.schedule ?? []).some(e => e.resting)))
    actors.push({
      id: npc.id, kind: npc.id === 'mara-venn' ? 'mara' : npc.id === 'derren-holt' ? 'derren' : 'bramble',
      x: fighting ? opp!.x : npc.x, z: fighting ? opp!.z : npc.z, name: npc.name, alive: npc.alive !== false, dead: npc.alive === false, resting,
      ...(fighting ? { health: opp!.health, maxHealth: opp!.maxHealth, charging: !!opp!.charging, exhausted: !!opp!.exhausted, offBalance: !!opp!.offBalance, yielding: !!w.combat?.surrenderOffer, inCombat: true } : {}),
    })
  }
  const creatureActor = (id: string, kind: 'dog' | 'boar', scene: string, home: [number, number], name: string) => {
    const c = (w.creatures ?? []).find(cr => cr.id === id)
    if (w.scene !== scene || !c) return
    const fighting = isOpp(id)
    if (c.alive && c.fledDay !== w.day) actors.push({
      id, kind, name, alive: true,
      x: fighting ? opp!.x : home[0], z: fighting ? opp!.z : home[1],
      ...(fighting ? { health: opp!.health, maxHealth: opp!.maxHealth, charging: !!opp!.charging, exhausted: !!opp!.exhausted, offBalance: !!opp!.offBalance, inCombat: true } : {}),
    })
    else if (!c.alive) actors.push({ id, kind, x: c.x ?? home[0], z: c.z ?? home[1], name, alive: false, dead: true })
  }
  creatureActor('quarry-dog', 'dog', 'quarry', DOG_POS, 'Feral dog')
  creatureActor('track-boar', 'boar', 'road', BOAR_POS, 'Territorial boar')
  /* The stray dog: a second feral dog, ranging the eastbound track a
     little way down from the clearing — the game's first enemy. It
     renders exactly like the quarry dog (same kind, so the prowl and
     the corpse come free in every view). */
  creatureActor('road-dog', 'dog', 'road', ROAD_DOG_POS, 'Stray dog')
  /* SHADOWING: once the stray has begun following the player (the
   * engine's road_dog_shadowing flag — earned by feeding it, or by
   * fights neither side finished), it is also present at the edges
   * of the clearing and the quarry rim, at its chosen distance. It
   * is drawn, never cornered: no fight starts from these posts, and
   * a dead dog casts no shadow (the corpse stays where it fell). */
  const strayState = (w.creatures ?? []).find(cr => cr.id === 'road-dog')
  if (strayState?.alive && (w.flags ?? []).includes('road_dog_shadowing')) {
    creatureActor('road-dog', 'dog', 'clearing', [7.6, -6.4], 'Stray dog')
    creatureActor('road-dog', 'dog', 'quarry', [6.8, -1.2], 'Stray dog')
  }
  if (w.combat) for (const o of w.combat.opponents) {
    if (!actors.some(a => a.id === o.id)) actors.push({
      id: o.id, kind: o.kind === 'beast' ? (o.id === 'track-boar' ? 'boar' : 'dog') : o.id === 'derren-holt' ? 'derren' : o.id === 'mara-venn' ? 'mara' : 'derren',
      x: o.x, z: o.z, name: o.name, alive: true,
      health: o.health, maxHealth: o.maxHealth, charging: !!o.charging, exhausted: !!o.exhausted, offBalance: !!o.offBalance, yielding: !!w.combat?.surrenderOffer, inCombat: true,
    })
  }
  actors.push({ id: 'player', kind: 'player', x: w.player.x, z: w.player.z, alive: true, health: w.player.health, maxHealth: w.player.maxHealth, highGround: !!w.combat?.playerHighGround })
  return actors
}

type RenderActor = { x: number; z: number; walk: number; moving: boolean }

/** The dashboard unit: the three canvases side by side (176 + 480 + 176)
 * with two 2px seams — 832px wide, 270px tall at scale 1. */
export const UNIT_W = SIDE_W + VIEW_W + SIDE_W
/** The expanded-navigation unit: Main at full width, the side views
 * as 96px thumbnails (672px wide). The zone also grows taller in
 * expanded mode (see .sim-zone.expanded), so Main lands at ~771px
 * wide at 1180×700 — the size a thumb can actually navigate in. */
export const EXPANDED_UNIT_W = EXPANDED_SIDE_W + VIEW_W + EXPANDED_SIDE_W

/** Fit the three-view unit into the sim zone, and make it FILL the zone.
 * Canvases are only ever displayed at INTEGER scales (the
 * anti-distortion rule) — but on a screen too small for even scale 1
 * (a landscape phone is ~180px of zone height and often <1012px of
 * usable width, especially inside an in-app browser whose visible
 * width is less than innerWidth claims), flooring the scale at 1 made
 * the unit OVERFLOW the zone: the scene spilled down behind the story
 * panel and the left display slid off the screen edge. And on a large
 * screen the integer scale left the unit floating in dead margin —
 * grey space that was not the simulation.
 *
 * So the fit is two steps, one truth. First the largest integer canvas
 * scale that fits. Then ONE uniform transform on the whole .sim-unit
 * (`unit`): below 1 it shrinks the unit, as one image, until every
 * display is fully visible; above 1 it grows the unit until it touches
 * the zone on its limiting axis — full width, or full height, whichever
 * the aspect reaches first — so the displays occupy the zone instead
 * of sitting in it. The canvases themselves are never scaled
 * fractionally or individually; the unit scales, or the unit fits —
 * it never clips and never spills. */
export function fitUnit(zoneW: number, zoneH: number, unitW: number = UNIT_W): { scale: number; unit: number } {
  const availW = zoneW - 4 // the zone's horizontal padding
  const availH = zoneH - 2 // the zone's top padding
  if (!(availW > 0) || !(availH > 0)) return { scale: 1, unit: 1 }
  const s = Math.floor(Math.min((availW - 4) / unitW, availH / VIEW_H))
  if (s >= 1) {
    /* Grow the whole unit to the zone's limiting axis. (On this branch
       both ratios are ≥ 1 by construction — s only fits if the room
       for it exists — the max() is belt and braces.) */
    const grow = Math.min(availW / (unitW * s + 4), availH / (VIEW_H * s))
    return { scale: s, unit: Math.max(1, grow) }
  }
  const shrink = Math.min(availW / (unitW + 4), availH / VIEW_H)
  return { scale: 1, unit: Math.min(1, Math.max(0.05, shrink)) }
}

/** Integer-scale a canvas inside its wrapper — the anti-distortion rule.
 * In the dashboard the three views pack together as ONE centered unit:
 * each view-box is sized to exactly its canvas, so leftover horizontal
 * space lands in the outer margins, evenly, instead of opening black
 * gaps between the displays — the views sit edge to edge with only the
 * 2px seams between them. All three hooks measure the same zone and run
 * the same fitUnit math, so they agree on one scale and one unit
 * transform (shrink on small screens, growth to fill on large ones). */
function useIntegerFit(wrapRef: React.RefObject<HTMLDivElement | null>, canvasRef: React.RefObject<HTMLCanvasElement | null>, W: number, H: number, unitW: number = UNIT_W) {
  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current
    if (!wrap || !canvas) return
    const zone = wrap.closest('.sim-zone') as HTMLElement | null
    const box = wrap.closest('.view-box') as HTMLElement | null
    const unit = wrap.closest('.sim-unit') as HTMLElement | null
    const fit = () => {
      let scale: number
      if (zone && box) {
        const zr = zone.getBoundingClientRect()
        const fitted = fitUnit(zr.width, zr.height, unitW)
        scale = fitted.scale
        box.style.width = `${W * scale}px`
        box.style.height = `${H * scale}px`
        if (unit) unit.style.transform = fitted.unit !== 1 ? `scale(${fitted.unit})` : ''
      } else {
        const r = wrap.getBoundingClientRect()
        scale = Math.max(1, Math.floor(Math.min(r.width / W, r.height / H)))
      }
      canvas.style.width = `${W * scale}px`
      canvas.style.height = `${H * scale}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(zone ?? wrap)
    return () => ro.disconnect()
  }, [wrapRef, canvasRef, W, H, unitW])
}

/* =========================================================================
 * ZoneBackdrop — the game's own background, behind the displays.
 * The display unit fills the zone on its limiting axis, but the zone's
 * aspect rarely matches the unit's exactly, so a margin can remain on
 * the other axis. That margin is NOT more scene: this layer sits behind
 * the unit and paints the whole zone flat in GAME_BG — #07080d, the
 * exact background `body` carries in style.css, the ground the rest of
 * the game sits on — so the displays read as sitting IN the app, not
 * inside a widened strip of their own world. (One round painted the
 * scene extended to the zone's edges here; Jacob asked for the game's
 * background colour instead.) The layer keeps its layout role — a
 * full-zone canvas behind the unit, sized to the zone, input-transparent
 * — only its visible output changed: one flat fill, no palette, no
 * horizon, nothing the engine would have to answer for.
 * ========================================================================= */

/** The game's background colour — the exact value `body` uses in
 * style.css (#07080d). The .sim-zone background uses the same value,
 * so the frame around the displays is one colour: the app's own
 * ground. */
export const GAME_BG = '#07080d'

export function ZoneBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const zone = canvas.parentElement as HTMLElement | null
    const paint = () => {
      const r = (zone ?? canvas).getBoundingClientRect()
      const W = Math.max(2, Math.round(r.width / 2)) // half-res is plenty for a flat fill
      const H = Math.max(2, Math.round(r.height / 2))
      if (canvas.width !== W) canvas.width = W
      if (canvas.height !== H) canvas.height = H
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = GAME_BG
      ctx.fillRect(0, 0, W, H)
    }
    paint()
    const ro = new ResizeObserver(paint)
    if (zone) ro.observe(zone)
    return () => ro.disconnect()
  }, [])

  return <canvas ref={canvasRef} className="zone-backdrop" aria-hidden="true" />
}

/* =========================================================================
 * The shack interior — a room, not a backdrop.
 *
 * The engine has long known the player can be INSIDE the shack (the
 * inside_shack flag, set by the entry/exit machinery while the player
 * stands at the shack), and the deck and HAPPENING have described the
 * room all along — bare floorboards, leaf litter drifted against the
 * walls, a cold hearth full of old ash — while the displays kept
 * drawing the clearing outside. The renderer answers to the same
 * state now: when shackInterior(w) holds, the views draw the room
 * instead of the clearing.
 *
 * The room is composed once, in one function (paintShackRoom), and
 * shared by the views: plank walls above a floorboard floor, the
 * cold hearth, a small window, and the door standing open on the day
 * outside — the day's phase tints both openings, so night in the
 * room is night. The main view reframes to room scale: the room
 * fills the frame and the player stands large on the boards — no
 * sky, no horizon, no mountains, because there is no outside in
 * frame. The first-person view paints the same room from inside,
 * slid a few px by the gaze. The cinematic view ORBITS the room
 * (Jacob: the spin must work indoors too): the furnishings sit at
 * fixed offsets from the player and swing around the pinned figure
 * through the same orbit rotation as the outdoor world, on the
 * same phase and period — while the walls and floor stay
 * full-bleed beneath them, so the revolution never opens a void or
 * shows an outside. Nothing outside the walls is ever shown.
 * ========================================================================= */

/** Engine truth, restated for the renderer (deck.ts keeps the same
 * test for its Leave button): the inside_shack flag is set AND the
 * player is still standing at the shack. */
export function shackInterior(w: GameState): boolean {
  return (w.scene === 'clearing' || w.scene === 'road') && w.flags.includes('inside_shack') &&
    Math.hypot(w.player.x - SHACK_POS[0], w.player.z - SHACK_POS[1]) <= 1.5
}

/** Where the wall meets the floor, as a fraction of frame height:
 * walls above, boards below — the room's horizon, if it had one. */
export const INTERIOR_WALL_BASE = 0.62
/** The player's figure scale inside the room, in the atScale units
 * the outdoor pass uses, at the main view's 480px composition. The
 * room is a close camera: the figure stands ~115px in a 270px frame
 * (over 40% of it), where the outdoor stage keeps him nearer a
 * quarter — the proportions change to fit the room, per Jacob. */
export const INTERIOR_FIGURE = 2.35
/** Figure scale for a view `W` px wide: the room is composed at
 * VIEW_W and scales with the frame, like the backdrop art does. */
export const interiorFigureScale = (W: number): number => INTERIOR_FIGURE * (W / VIEW_W)
/** The player's feet on the room's floor, in a frame `H` px tall. */
export const interiorPlayerFoot = (H: number): number => H - 30
/** The room's wall colour — the interior's marker paint: if this is
 * on the canvas, the room is; the outdoor sky never uses it. */
export const INTERIOR_WALL = '#6e5136'

type ShackRoomOpts = {
  time: number
  phase: 'night' | 'dawn' | 'day' | 'dusk'
  /** Parallax drift per layer (px): the first-person gaze. Zero in
   * the main view. (The cinematic view no longer drifts the room —
   * it orbits it, via orbitPhase below.) */
  parWall: number; parMid: number; parFloor: number
  /** Draw the player standing in the room (the third-person views).
   * First person IS the player, so it passes false. */
  player: boolean
  /** The cinematic orbit's phase, when this frame is the orbiting
   * view: the room's furnishings then swing around the pinned
   * player through the outdoor orbit's own rotation. Undefined in
   * every other view — the room composes flat, exactly as before. */
  orbitPhase?: number
}

/* The room's three furnishings, painted in a frame of the given
 * size: the flat views call them with the real frame; the cinematic
 * orbit calls them with the composition frame (VIEW_W × VIEW_H)
 * under a transform that swings them around the player. Same paint
 * either way — only the placement differs. */

/* window, left: framed, a muntin cross, the day (or the night) in it */
function paintRoomWindow(ctx: Ctx, W: number, H: number, wallBase: number, u: number, pane: string, phase: ShackRoomOpts['phase']) {
  const night = phase === 'night'
  const wx = Math.round(W * 0.145), wy = Math.round(H * 0.17), ww = Math.round(W * 0.115), wh = Math.round(H * 0.235)
  rect(ctx, wx - 3, wy - 3, ww + 6, wh + 6, '#38291b')
  rect(ctx, wx, wy, ww, wh, pane)
  if (night) {
    drawMoon(ctx, wx + ww - 13, wy + 12, 4)
    rect(ctx, wx + 8, wy + 8, 1, 1, 'rgba(230,225,200,0.8)'); rect(ctx, wx + 16, wy + 20, 1, 1, 'rgba(230,225,200,0.6)')
  } else if (phase === 'day') {
    rect(ctx, wx + 4, wy + 4, 12, 6, 'rgba(255,250,230,0.55)') // sun glare in the top corner
  }
  rect(ctx, wx + Math.floor(ww / 2), wy, 2, wh, '#38291b'); rect(ctx, wx, wy + Math.floor(wh / 2), ww, 2, '#38291b')
  rect(ctx, wx - 4, wy + wh + 3, ww + 8, 3, '#453322') // sill
  if (!night) {
    /* the light falls in: a shaft from the window to the boards */
    ctx.fillStyle = phase === 'day' ? 'rgba(255,240,200,0.10)' : 'rgba(255,190,120,0.12)'
    poly(ctx, [[wx + 4, wy + wh], [wx + ww, wy + wh], [wx + ww + 66 * u, wallBase + 34], [wx + 30 * u, wallBase + 30]], ctx.fillStyle as string)
  }
}

/* the cold hearth, centre: worked stone, a dark firebox, old ash.
 * Cold means cold — no flame, no ember; the story says the air in
 * here hasn't moved in seasons, and the picture agrees. */
function paintRoomHearth(ctx: Ctx, W: number, H: number, wallBase: number) {
  const hx = Math.round(W * 0.435), hw = Math.round(W * 0.175), hh = Math.round(H * 0.315), hy = wallBase - hh
  rect(ctx, hx - 5, hy - 6, hw + 10, 6, '#4c3a26') // mantel beam
  rect(ctx, hx - 5, hy - 6, hw + 10, 2, '#5d4830')
  rect(ctx, hx, hy, hw, hh, '#6e675e')
  rect(ctx, hx, hy, hw, 2, '#7d766c')
  for (let ry = 12; ry < hh - 4; ry += 11) { // mortar courses
    rect(ctx, hx, hy + ry, hw, 1, '#4c463f')
    rect(ctx, hx + ((ry * 7) % hw), hy + ry, 1, 11, '#4c463f')
  }
  const fx = hx + Math.round(hw * 0.22), fw = Math.round(hw * 0.56), fy = wallBase - Math.round(hh * 0.52), fh = Math.round(hh * 0.52)
  rect(ctx, fx - 2, fy - 2, fw + 4, fh + 2, '#57534b')
  rect(ctx, fx, fy, fw, fh, '#17110c') // the firebox
  ctx.fillStyle = '#9a958c' // the ash pile: pale, settled, undisturbed
  ctx.beginPath(); ctx.ellipse(fx + fw / 2, wallBase - 2, fw * 0.42, 5, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#7d766c'
  ctx.beginPath(); ctx.ellipse(fx + fw * 0.36, wallBase - 3, fw * 0.2, 3, 0, 0, Math.PI * 2); ctx.fill()
  rect(ctx, fx + 4, wallBase - 9, 13, 3, '#241a12'); rect(ctx, fx + fw - 15, wallBase - 8, 11, 3, '#2c2016') // charred logs
  rect(ctx, hx - 8, wallBase - 2, 9, 2, '#7d766c'); rect(ctx, hx + hw + 1, wallBase - 2, 8, 2, '#6e675e') // hearth stones
}

/* the door, right: standing open on the day outside */
function paintRoomDoor(ctx: Ctx, W: number, H: number, wallBase: number, u: number, doorGlow: string, phase: ShackRoomOpts['phase']) {
  const night = phase === 'night'
  const dx = Math.round(W * 0.755), dy = Math.round(H * 0.155), dw = Math.round(W * 0.115), dh = wallBase + 7 - dy
  rect(ctx, dx - 3, dy - 3, dw + 6, dh + 3, '#38291b')
  rect(ctx, dx, dy, dw, dh, doorGlow)
  if (night) {
    rect(ctx, dx + 7, dy + 9, 1, 1, 'rgba(230,225,200,0.8)'); rect(ctx, dx + dw - 10, dy + 16, 1, 1, 'rgba(230,225,200,0.6)')
    drawMoon(ctx, dx + dw - 12, dy + 11, 3.4)
  } else {
    /* grass at the door's foot and a tree's dark hint — the
     * clearing reduced to what a doorway honestly frames */
    rect(ctx, dx, dy + dh - 12, dw, 12, night ? '#14213c' : '#7cab5c')
    rect(ctx, dx, dy + dh - 12, dw, 2, 'rgba(20,30,16,0.25)')
    poly(ctx, [[dx + dw * 0.68, dy + dh - 12], [dx + dw * 0.8, dy + dh - 30], [dx + dw * 0.92, dy + dh - 12]], 'rgba(38,66,40,0.55)')
  }
  /* the door itself, swung inward against the wall */
  poly(ctx, [[dx + dw + 3, dy + 2], [dx + dw + 26 * u, dy + 10], [dx + dw + 26 * u, dy + dh - 4], [dx + dw + 3, dy + dh]], '#453325')
  poly(ctx, [[dx + dw + 8 * u, dy + 8], [dx + dw + 21 * u, dy + 14], [dx + dw + 21 * u, dy + dh - 10], [dx + dw + 8 * u, dy + dh - 6]], '#38291b')
  rect(ctx, dx + dw + 10 * u, dy + dh * 0.52, 2, 2, '#8a8f96') // the ring handle, edge-on
  if (!night) {
    /* daylight spills across the boards from the open door */
    ctx.fillStyle = phase === 'day' ? 'rgba(255,244,205,0.13)' : 'rgba(255,196,130,0.13)'
    poly(ctx, [[dx, wallBase + 2], [dx + dw, wallBase + 2], [dx + dw - 30 * u, H - 4], [dx - 74 * u, H - 4]], ctx.fillStyle as string)
  }
}

/** The wall line in composition coordinates — the orbit places the
 * furnishings' anchors against it. */
const ROOM_BASE_C = Math.round(VIEW_H * INTERIOR_WALL_BASE)

function paintShackRoom(ctx: Ctx, W: number, H: number, o: ShackRoomOpts) {
  const u = W / VIEW_W
  const night = o.phase === 'night'
  const wallBase = Math.round(H * INTERIOR_WALL_BASE)
  /* the day outside, seen through the two openings — the ONLY
   * outside the room ever shows, and it is light, not land */
  const pane = night ? '#1d2c49' : o.phase === 'day' ? '#b9d6de' : '#e8a56b'
  const doorGlow = night ? '#14213c' : o.phase === 'day' ? '#dcebc8' : '#e0aa6e'

  /* -- the wall: vertical planks, a top beam, a skirting board -- */
  ctx.save(); ctx.translate(o.parWall, 0)
  rect(ctx, -18, 0, W + 36, wallBase, INTERIOR_WALL)
  for (let i = 0, x = -18; x < W + 18; i++, x += 16 * u) {
    if (i % 2 === 0) rect(ctx, x, 0, 16 * u, wallBase, 'rgba(255,235,200,0.045)')
    rect(ctx, x, 0, 1, wallBase, 'rgba(30,20,10,0.35)')
    rect(ctx, x + 5 * u, 14 + (i * 37) % 90, 6 * u, 1, 'rgba(30,20,10,0.18)') // grain
    rect(ctx, x + 3 * u, wallBase - 26 - (i * 23) % 40, 7 * u, 1, 'rgba(30,20,10,0.15)')
  }
  rect(ctx, -18, 0, W + 36, 11, '#4c3a26') // the top beam
  rect(ctx, -18, 11, W + 36, 2, 'rgba(20,12,6,0.5)')
  rect(ctx, -18, wallBase - 9, W + 36, 9, '#543e28') // skirting
  rect(ctx, -18, wallBase - 9, W + 36, 1, 'rgba(255,235,200,0.10)')
  /* the wall falls away at the edges — a room, not a stage flat */
  const wallShade = ctx.createLinearGradient(0, 0, W, 0)
  wallShade.addColorStop(0, 'rgba(8,6,4,0.34)'); wallShade.addColorStop(0.18, 'rgba(8,6,4,0)')
  wallShade.addColorStop(0.82, 'rgba(8,6,4,0)'); wallShade.addColorStop(1, 'rgba(8,6,4,0.34)')
  ctx.fillStyle = wallShade; ctx.fillRect(-18, 0, W + 36, wallBase)
  ctx.restore()

  /* -- the floor: boards running away from the wall, seams widening
   * as they come toward the viewer, joints staggered board to board -- */
  ctx.save(); ctx.translate(o.parFloor, 0)
  rect(ctx, -18, wallBase, W + 36, H - wallBase, '#77572f')
  {
    const seams = [0, 9, 19, 31, 45, 62, 82]
    for (let i = 0; i < seams.length; i++) {
      const y = wallBase + Math.round(seams[i] * (H / VIEW_H))
      if (y > H) break
      if (i % 2 === 1) rect(ctx, -18, y, W + 36, Math.round(10 * (H / VIEW_H)), 'rgba(255,235,200,0.04)')
      rect(ctx, -18, y, W + 36, 1, 'rgba(24,16,8,0.45)')
      const joint = ((i * 173) % (W + 60)) - 30
      rect(ctx, joint, y, 1, Math.round(12 * (H / VIEW_H)), 'rgba(24,16,8,0.35)')
    }
    /* the floor darkens toward the wall — depth in a small room */
    const fg = ctx.createLinearGradient(0, wallBase, 0, H)
    fg.addColorStop(0, 'rgba(10,8,5,0.30)'); fg.addColorStop(0.5, 'rgba(10,8,5,0)')
    ctx.fillStyle = fg; ctx.fillRect(-18, wallBase, W + 36, H - wallBase)
  }
  ctx.restore()

  /* -- the middle layer: window, hearth, door -- */
  /* Each furnishing has a place in the room, stated as an offset
   * from the player (who stands at the room's heart, z = −1.8 on
   * the shack's square) and as the centre-x its flat composition
   * gives it. The flat views paint them in place; the cinematic
   * view rotates the offsets by its orbit phase and paints them
   * swung around the pinned player — computed here, drawn around
   * the player below, in rotated-depth order. */
  type PlacedFeature = { cx: number; rz: number; s: number; ax: number; ay: number; draw: () => void }
  let orbitFeats: PlacedFeature[] | null = null
  if (o.orbitPhase === undefined) {
    ctx.save(); ctx.translate(o.parMid, 0)
    paintRoomWindow(ctx, W, H, wallBase, u, pane, o.phase)
    paintRoomHearth(ctx, W, H, wallBase)
    paintRoomDoor(ctx, W, H, wallBase, u, doorGlow, o.phase)
    ctx.restore()
  } else {
    const th = o.orbitPhase
    const sy = H / VIEW_H
    const feats = [
      { dx: -2.1, dz: -2.3, cx: 97.5, draw: () => paintRoomWindow(ctx, VIEW_W, VIEW_H, ROOM_BASE_C, 1, pane, o.phase) },
      { dx: 0.15, dz: -2.6, cx: 251, draw: () => paintRoomHearth(ctx, VIEW_W, VIEW_H, ROOM_BASE_C) },
      { dx: 2.2, dz: -2.3, cx: 389.5, draw: () => paintRoomDoor(ctx, VIEW_W, VIEW_H, ROOM_BASE_C, 1, doorGlow, o.phase) },
    ]
    orbitFeats = feats.map(f => {
      const { rx, rz } = cineOrbitRotate(f.dx, f.dz, th)
      /* depth scale against the player's own station (z = −1.8):
       * a furnishing swung behind the player shrinks and rises, one
       * swung in front grows and drops — the outdoor orbit's law,
       * at room scale, clamped so nothing ever leaves the room */
      const s = Math.min(1.9, Math.max(0.45, stageScale(-1.8 + rz) / stageScale(-1.8 + f.dz)))
      return {
        cx: f.cx, rz, s, draw: f.draw,
        ax: W / 2 + rx * 68 * u,
        ay: wallBase + (rz - f.dz) * 10 * sy + (f.dz + 2.6) * 14 * sy,
      }
    }).sort((a, b) => a.rz - b.rz)
  }
  const drawOrbitFeature = (f: PlacedFeature) => {
    ctx.save()
    ctx.translate(f.ax, f.ay)
    ctx.scale(f.s * u, f.s * (H / VIEW_H))
    ctx.translate(-f.cx, -ROOM_BASE_C)
    f.draw()
    ctx.restore()
  }

  /* -- leaf litter on the boards, drifted against the walls and in
   * from the door, exactly where the story says it is -- */
  if (orbitFeats === null) {
    ctx.save(); ctx.translate(o.parFloor, 0)
    {
      const lrnd = seeded(1717)
      for (let i = 0; i < 30; i++) {
        const nearDoor = lrnd() > 0.45
        const lx = nearDoor ? W * 0.68 + lrnd() * W * 0.3 : lrnd() * W
        const ly = wallBase + 8 + lrnd() * (H - wallBase - 14)
        const c = ['#7a5c2e', '#8a6a35', '#5d6030', '#6e5136'][i % 4]
        rect(ctx, lx, ly, 2 + lrnd() * 3, 1 + lrnd() * 1.5, c)
      }
    }
    ctx.restore()
  } else {
    /* the same litter, but each drift of leaves has a place on the
     * floor and orbits with the room: seeded spots at floor offsets
     * from the player, rotated by the phase, drawn on the boards
     * beneath everything that stands */
    const th = o.orbitPhase!
    const sy = H / VIEW_H
    const lrnd = seeded(1717)
    for (let i = 0; i < 30; i++) {
      const ox = -3.4 + lrnd() * 6.8, oz = -2.9 + lrnd() * 3.7
      const wob = lrnd()
      const { rx, rz } = cineOrbitRotate(ox, oz, th)
      const s = Math.min(1.9, Math.max(0.45, stageScale(-1.8 + rz) / stageScale(-1.8 + oz)))
      const lx = W / 2 + rx * 68 * u
      const ly = wallBase + (rz - oz) * 10 * sy + (oz + 2.6) * 14 * sy + 8 * sy
      const c = ['#7a5c2e', '#8a6a35', '#5d6030', '#6e5136'][i % 4]
      rect(ctx, lx, ly, (2 + wob * 3) * s * u, (1 + wob * 1.5) * s * sy, c)
    }
    /* furnishings behind the player (rotated depth at or behind
     * his station) paint before him; the rest paint after — the
     * outdoor pass's draw-order law, indoors */
    for (const f of orbitFeats) if (f.rz <= 0) drawOrbitFeature(f)
  }

  /* -- the player, standing in the room -- */
  if (o.player) {
    const foot = interiorPlayerFoot(H)
    const px = W / 2
    const bob = Math.sin(o.time * 1.7) * 0.55 + Math.sin(o.time * 0.43) * 0.3
    const s = STAGE_FIGURE * interiorFigureScale(W)
    ctx.save(); ctx.translate(px, foot); ctx.scale(s, s); ctx.translate(-px, -foot)
    drawPerson(ctx, px, foot, {
      ...PLAYER_FIGURE,
      bob, walk: 0, rim: night ? '#8fb4dd' : '#ffe1a0',
    })
    ctx.restore()
  }
  /* furnishings the orbit has swung IN FRONT of the player paint
   * over him — he walks behind his own hearth at the half-turn */
  if (orbitFeats !== null) for (const f of orbitFeats) if (f.rz > 0) drawOrbitFeature(f)

  /* -- the room's own grade: dim, still air, edges falling off -- */
  ctx.fillStyle = night ? 'rgba(6,8,18,0.30)' : 'rgba(10,10,16,0.13)'
  ctx.fillRect(0, 0, W, H)
  const v = ctx.createRadialGradient(W / 2, H / 2 - 8, 90, W / 2, H / 2, 290)
  v.addColorStop(0, 'rgba(6,6,10,0)'); v.addColorStop(1, 'rgba(6,6,10,0.38)')
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H)
}

/* =========================================================================
 * SceneView — the stage rendering, under the main hero camera or the
 * cinematic orbit. Both variants draw the same world; the main view
 * projects it through the stage projection under the hero transform,
 * the cinematic view through the orbit projection (cineProject) that
 * revolves the world around the pinned player.
 * ========================================================================= */
export default function SceneView({ world, interactive = false, variant = 'main', paused = false, width = VIEW_W, height = VIEW_H, onGroundClick, onHotspotClick, activeTarget, expanded = false }: {
  world: GameState; interactive?: boolean; variant?: 'main' | 'cine'; paused?: boolean; width?: number; height?: number
  /** Point-and-click (main view only): a ground tap walks there, a
   * hotspot tap walks to it. The App owns the walk; this view only
   * reports clicks in world terms. */
  onGroundClick?: (point: { x: number; z: number }) => void
  onHotspotClick?: (hotspot: Hotspot) => void
  /** The walk's current destination, so its marker can wear the
   * label while the figure is on its way there. */
  activeTarget?: { x: number; z: number; label: string | null } | null
  /** Expanded navigation mode: the side views render at thumbnail
   * width and the unit fits to the expanded composition. */
  expanded?: boolean
}) {
  const W = width, H = height
  const unitW = expanded ? EXPANDED_UNIT_W : UNIT_W
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef(world)
  worldRef.current = world
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  /* Click math reads the RENDERED player position (the frame's
   * anchor — see mainScreenPoint/mainWorldPoint), so the click
   * handler needs the draw loop's latest values, and the callbacks
   * need to stay current without restarting the rAF loop. */
  const frameRef = useRef({ playerX: world.player.x, playerZ: world.player.z })
  const groundClickRef = useRef(onGroundClick); groundClickRef.current = onGroundClick
  const hotspotClickRef = useRef(onHotspotClick); hotspotClickRef.current = onHotspotClick
  const activeTargetRef = useRef(activeTarget); activeTargetRef.current = activeTarget
  const hoveredRef = useRef<string | null>(null)
  const actorsRef = useRef<Map<string, RenderActor>>(new Map())
  /* Hit feedback: the sim used to draw a strike exactly like a miss —
   * nothing moved, nothing flashed, the story said "3 damage" and the
   * picture shrugged. Track each actor's last-seen health; when it
   * DROPS, the actor flashes and shakes for a beat. Derived purely
   * from state diffs, so every damage source (strike, throw, charge,
   * lunge) shows, in every view that shares this loop. */
  const healthRef = useRef<Map<string, number>>(new Map())
  const flashRef = useRef<Map<string, number>>(new Map())
  const fadeRef = useRef(1)
  /* The early pulse's flash: the animation time at which the
   * flare flag first appeared (see the tracking in draw) — the
   * orange band decays from this moment, in animation time. */
  const flareAtRef = useRef<number | null>(null)
  const sceneRef = useRef(world.scene)
  const insideRef = useRef(false)
  const camRef = useRef({ x: world.player.x })
  const cineRef = useRef({ phase: 0, vel: 0 })
  const lastTRef = useRef(0)

  useIntegerFit(wrapRef, canvasRef, W, H, unitW)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    let raf = 0
    let disposed = false
    const fg = document.createElement('canvas')
    fg.width = W; fg.height = H
    const fgCtx = fg.getContext('2d')

    /* projection for this instance's internal resolution — the ground-
       level stage: feet live in the shallow band under a high horizon */
    const footY = stageFootY
    const projX = (x: number, camX: number, par: number) => W / 2 + (x - camX * par) * WORLD_PX
    /* draw fn with the depth scale applied about the figure's feet, so
       far things stand smaller toward the horizon line — and the
       ground-view figure size (STAGE_FIGURE) folded in, so figures
       stand at readable size on the baseline instead of shrinking
       with the widened world window */
    const atScale = (sx: number, fy: number, s: number, fn: () => void) => {
      const zs = s * STAGE_FIGURE
      if (Math.abs(zs - 1) < 0.01) { fn(); return }
      ctx.save(); ctx.translate(sx, fy); ctx.scale(zs, zs); ctx.translate(-sx, -fy); fn(); ctx.restore()
    }
    const X = (v: number) => v * (W / VIEW_W) // backdrop artwork was composed for 480 wide

    const draw = (t: number) => {
      const w = worldRef.current
      const hour = Number(w.time.slice(0, 2)) || 0
      const phase = DAY_PHASE(hour)
      const night = phase === 'night'
      const pal = palette(w.scene, hour)
      const interior = w.scene === 'lower-passage' || w.scene === 'deep-chamber'
      const sceneChanged = sceneRef.current !== w.scene
      if (sceneChanged) { sceneRef.current = w.scene; fadeRef.current = 1; actorsRef.current.clear(); healthRef.current.clear(); flashRef.current.clear() }
      /* stepping through the shack door is a scene change in every
         way that matters to the eye, though the engine's scene id
         stays 'clearing' — fade on the flip, like a scene change */
      const inShack = shackInterior(w)
      if (insideRef.current !== inShack) { insideRef.current = inShack; fadeRef.current = 1 }
      fadeRef.current = Math.max(0, fadeRef.current - 0.018 * ANIM_SPEED)
      /* the whole loop runs on animation time (see ANIM_SPEED): every
         cycle below — prowl, bob, flicker, sway, clouds, birds,
         motes, the hit flash — reads this clock, so all of it runs
         3× faster together. The interpolation dt stays REAL seconds:
         travel's ×3 lives in ACTOR_SPEED itself, and scaling both
         would compound to ×9. */
      const time = (t / 1000) * ANIM_SPEED
      /* the flare's arrival, on the animation clock: the flash
         below decays from this moment. A fresh world (flag
         absent) clears it, so a new game never inherits an old
         flare's light. */
      if (!w.flags.includes('quarry_light_flared')) flareAtRef.current = null
      else if (flareAtRef.current === null) flareAtRef.current = time
      const horizon = STAGE_HORIZON
      const dt = Math.min(0.05, Math.max(0.001, lastTRef.current ? (t - lastTRef.current) / 1000 : 0.016))
      lastTRef.current = t

      /* -- actors, interpolated toward their engine positions (delta-timed,
            so movement glides at the same speed on any display rate and an
            actor in transit visibly walks the whole way) -- */
      const actors = collectActors(w)
      for (const a of actors) {
        if (a.health === undefined) continue
        const prev = healthRef.current.get(a.id)
        if (prev !== undefined && a.health < prev) flashRef.current.set(a.id, time + 0.38)
        healthRef.current.set(a.id, a.health)
      }
      const rendered = new Map<string, RenderActor>()
      for (const a of actors) {
        const prev = actorsRef.current.get(a.id)
        if (!prev) { rendered.set(a.id, { x: a.x, z: a.z, walk: 0, moving: false }); continue }
        const dx = a.x - prev.x, dz = a.z - prev.z
        const dist = Math.hypot(dx, dz)
        const moving = dist > 0.004
        /* the player and anyone in a fight close at ACTOR_SPEED —
           the approved dial. Everyone else WALKS: an NPC whose post
           changed (a schedule turn, a journey's next leg, coming to
           find the player) crosses at the ambient glide and settles
           into the post instead of snapping across the frame. */
        const step = a.kind === 'player' || a.inCombat ? Math.min(dist, dt * ACTOR_SPEED) : ambientGlideStep(dist, dt)
        const nx = moving ? prev.x + (dx / dist) * step : a.x
        const nz = moving ? prev.z + (dz / dist) * step : a.z
        rendered.set(a.id, { x: nx, z: nz, walk: moving ? prev.walk + dt * WALK_CYCLE_RATE : 0, moving })
      }
      actorsRef.current = rendered
      const playerR = rendered.get('player') ?? { x: w.player.x, z: w.player.z, walk: 0, moving: false }
      /* the frame's anchor for click math: the rendered player
         position, refreshed every frame (see mainWorldPoint) */
      frameRef.current = { playerX: playerR.x, playerZ: playerR.z }

      /* cinematic orbit: the phase is an ANGLE that advances in one
         direction only while unpaused, easing in/out — a full 360°
         revolution per CINE_ORBIT_PERIOD_S (see cineOrbitStep). The
         orbit is NOT part of the camera position — it rotates the
         WORLD's projection around the player (proj/cineProject
         below), drives the parallax layers' continuous drift, the
         altitude bob and the breathing zoom. The player stays on
         the follow point and the world revolves around them,
         drone-style. */
      const cine = cineRef.current
      if (variant === 'cine') {
        cine.vel += ((pausedRef.current ? 0 : 1) - cine.vel) * 0.03 * ANIM_SPEED
        cine.phase = cineOrbitStep(cine.phase, cine.vel, dt)
      } else { cine.vel = 0; cine.phase = 0 }
      const zoom = variant === 'cine' ? 1 + 0.045 * Math.sin(cine.phase * 0.63 + 1.3) : 1

      /* camera: BOTH third-person views are glued to the player now. The
         cinematic state lerps onto the player's rendered position so the
         player sits at the follow point (screen centre) 24/7 while the
         world sweeps around them. The main camera follows the same way
         (a touch snappier) and then composes its frame around the player
         with the hero transform below. On a scene change both cameras
         snap behind the fade. */
      if (sceneChanged) camRef.current.x = playerR.x
      else if (variant === 'cine') camRef.current.x = cineCamStep(camRef.current.x, playerR.x)
      else camRef.current.x = mainCamStep(camRef.current.x, playerR.x)
      const camX = camRef.current.x

      /* -- the projection every world point in this frame goes
         through. Main (and the stage the main hero transform is
         applied to) projects as always. The CINEMATIC view projects
         through the orbit: the point's offset from the player is
         rotated by the orbit phase, so props and actors swing
         around the pinned player — behind, around, in front — with
         their foot line, scale and draw order all reading the
         rotated depth (zeff). The player's own offset is (0, 0),
         which rotates to itself: the anchor cannot move. -- */
      const anchorX = projX(playerR.x, camX, 1)
      const proj = (x: number, z: number): { sx: number; fy: number; zeff: number } => {
        if (variant !== 'cine') return { sx: projX(x, camX, 1), fy: footY(z), zeff: z }
        const p = cineProject(W, x, z, anchorX, playerR.x, playerR.z, cine.phase)
        return { sx: p.sx, fy: p.fy, zeff: p.zeff }
      }

      /* -- the shack interior: when the player is inside, the room is
         the whole world in frame (see paintShackRoom). The outdoor
         pipeline below is skipped wholesale — no sky, no ridges, no
         clearing props, no outside actors. Mara waits outside the
         door, and the picture says so by not showing her. The main
         view reframes to the room; the cinematic view ORBITS it —
         the same phase that revolves the outdoor world swings the
         room's furnishings around the pinned player, walls and
         floor full-bleed beneath (paintShackRoom's orbitPhase). -- */
      if (inShack) {
        paintShackRoom(ctx, W, H, {
          time, phase,
          parWall: 0, parMid: 0, parFloor: 0,
          player: true,
          orbitPhase: variant === 'cine' ? cine.phase : undefined,
        })
        if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, W, H) }
        return
      }

      /* -- backdrop -- */
      let cloudPts: Array<[number, number]> = []
      /* Sample one ridge layer as a filled range whose crests ride
         ABOVE baseY and whose base sits exactly ON it. The profile is
         ridgeHeightAt — a function of position — so any horizontal
         drift (camera parallax, the cinematic orbit) wraps seamlessly
         instead of sliding a fixed polygon off the frame's edge. */
      const drawRidgeLayer = (layer: number, baseY: number, off: number, color: string) => {
        const pts: number[][] = [[-24, baseY]]
        for (let sx = -24; sx <= W + 24; sx += 8) pts.push([sx, baseY - ridgeHeightAt(layer, sx / (W / VIEW_W) + off)])
        pts.push([W + 24, baseY])
        poly(ctx, pts, color)
      }
      /* the hero framing: magnify the world rendering about the
         player's stage position and re-anchor that point to
         (centre, MAIN_ANCHOR_Y) — the player is pinned big in the
         lower-centre foreground, and the world takes its place
         relative to them */
      const heroOn = () => {
        const px = projX(playerR.x, camX, 1), py = footY(playerR.z)
        ctx.translate(W / 2, MAIN_ANCHOR_Y); ctx.scale(MAIN_ZOOM, MAIN_ZOOM); ctx.translate(-px, -py)
      }
      ctx.save()
      if (variant === 'main' && !interior) {
        /* THE MAIN BACKDROP IS PAINTED IN SCREEN SPACE (composition
           round 2 — see MAIN_SKY_HORIZON). Sky, sun/moon, clouds and
           the mountain ranges live in a fixed band at the very top of
           the frame, bases on the band line; below it, a hazed ground
           wash that the stage ground covers from exactly that line
           down. The hero transform below applies to the WORLD —
           ground, props, actors — never to the distance, so no player
           position can drag the mountains down the frame or under
           anyone's feet again. */
        const band = MAIN_SKY_HORIZON
        const skyGrad = ctx.createLinearGradient(0, 0, 0, band)
        skyGrad.addColorStop(0, pal.skyTop); skyGrad.addColorStop(1, pal.skyLow)
        ctx.fillStyle = skyGrad; ctx.fillRect(0, 0, W, band)
        ctx.fillStyle = pal.ground; ctx.fillRect(0, band, W, H - band)
        const wash = ctx.createLinearGradient(0, band, 0, band + 90)
        wash.addColorStop(0, hexA(pal.skyLow, 0.45)); wash.addColorStop(1, hexA(pal.skyLow, 0))
        ctx.fillStyle = wash; ctx.fillRect(0, band, W, 90)
        if (night) {
          const rnd = seeded(7)
          for (let i = 0; i < 42; i++) rect(ctx, rnd() * W, rnd() * (band - 14), 1, 1, 'rgba(230,225,200,0.7)')
          /* a few bright stars among the dim field, one with a sparkle cross */
          for (let i = 0; i < 5; i++) rect(ctx, rnd() * W, rnd() * (band - 26), 2, 1, 'rgba(240,236,210,0.9)')
          const sx2 = 40 + rnd() * (W - 80), sy2 = 8 + rnd() * 22
          rect(ctx, sx2 - 2, sy2, 5, 1, 'rgba(240,236,210,0.35)'); rect(ctx, sx2, sy2 - 2, 1, 5, 'rgba(240,236,210,0.35)')
          drawMoon(ctx, W - 82, 15, 7)
        } else if (phase === 'day') {
          rect(ctx, W - 96, 6, 23, 23, 'rgba(255,237,181,0.22)'); rect(ctx, W - 100, 2, 31, 31, 'rgba(255,237,181,0.10)')
          rect(ctx, W - 92, 10, 15, 15, '#ffedb5'); rect(ctx, W - 96, 6, 8, 6, '#fff6d8')
          const rnd = seeded(11)
          for (let i = 0; i < 5; i++) {
            const bx = rnd() * (W + 60) - 30, cy = 8 + rnd() * 30
            const cx = ((bx + time * 2.4) % (W + 90) + W + 90) % (W + 90) - 45
            rect(ctx, cx, cy, 30, 3, 'rgba(250,248,238,0.85)'); rect(ctx, cx + 7, cy - 3, 16, 3, 'rgba(250,248,238,0.85)')
            rect(ctx, cx + 18, cy - 5, 9, 2, 'rgba(250,248,238,0.85)')       // a third, smaller puff
            rect(ctx, cx + 3, cy + 3, 24, 1, 'rgba(120,140,160,0.30)')       // the cloud's shaded underside
          }
        } else {
          /* dawn/dusk: the sun sits ON the band's base line — the
             day's ends happen at the eye line of the distance */
          rect(ctx, phase === 'dawn' ? 60 : W - 94, band - 13, 13, 13, '#ffb37a'); rect(ctx, phase === 'dawn' ? 57 : W - 97, band - 16, 7, 5, '#ffc79a')
        }
        const par = -camX * WORLD_PX * 0.25
        /* three receding ridge layers with haze between them — the
           distance goes blue and quiet instead of stopping at one
           silhouette. Their bases sit ON the band line and their
           crests above it, by construction of the profile function:
           mountain paint exists only inside the top band, and below
           the line is ground, all the way to the player's feet. The
           rule is pinned by camera-ridge.test.tsx. */
        drawRidgeLayer(0, band, par * 0.5, pal.farFar)
        const hz = ctx.createLinearGradient(0, band - 22, 0, band)
        hz.addColorStop(0, hexA(pal.skyLow, 0)); hz.addColorStop(1, hexA(pal.skyLow, 0.32))
        ctx.fillStyle = hz; ctx.fillRect(0, band - 22, W, 22)
        drawRidgeLayer(1, band, par, pal.far)
        drawRidgeLayer(2, band, par * 1.5, pal.farSoft)
        /* Valheim's mist: a fog bank sitting ON the band's base line —
           the distance goes soft and pale before it reaches the
           treeline, so the midground stands out against weather, not
           against a hard silhouette edge */
        const fog = ctx.createLinearGradient(0, band - 40, 0, band + 14)
        fog.addColorStop(0, hexA(pal.skyLow, 0)); fog.addColorStop(0.7, hexA(pal.skyLow, 0.34)); fog.addColorStop(1, hexA(pal.skyLow, 0))
        ctx.fillStyle = fog; ctx.fillRect(0, band - 40, W, 54)
        if (w.scene === 'quarry') {
          poly(ctx, [[0, band], [0, band - 44], [52, band - 30], [66, band]], '#6b6359')
          poly(ctx, [[W, band], [W, band - 48], [W - 56, band - 33], [W - 72, band]], '#655d54')
        }
        if (night && (w.scene === 'clearing' || w.scene === 'road')) {
          /* the night treeline eyes, in the band at its base line */
          const ea = nightEyesAlpha(time)
          if (ea > 0.01) {
            const ernd = seeded(900 + Math.floor(time / 23) * 17)
            const ex = -11 + ernd() * 22, ey = band - 5 - ernd() * 3, second = ernd() > 0.55
            const ex2 = -11 + ernd() * 22
            ctx.fillStyle = `rgba(255,214,140,${(ea * 0.85).toFixed(3)})`
            const esx = W / 2 + (ex - camX) * WORLD_PX * 0.9
            ctx.fillRect(Math.round(esx - 3), Math.round(ey), 2, 2)
            ctx.fillRect(Math.round(esx + 2), Math.round(ey), 2, 2)
            if (second) {
              const esx2 = W / 2 + (ex2 - camX) * WORLD_PX * 0.9
              ctx.fillRect(Math.round(esx2 - 3), Math.round(ey + 2), 2, 2)
              ctx.fillRect(Math.round(esx2 + 2), Math.round(ey + 2), 2, 2)
            }
          }
        }
        if (phase === 'day' || phase === 'dusk') drawBirds(ctx, time, W, -camX * 4)
        if (!night) drawRidgeSilhouette(ctx, time, W, par, band)
        heroOn()
      } else {
        if (variant === 'main') heroOn()
        else if (zoom !== 1) {
          const px = projX(playerR.x, camX, 1), py = footY(playerR.z)
          ctx.translate(px, py); ctx.scale(zoom, zoom); ctx.translate(-px, -py)
        }
        /* the cinematic drone's altitude: the backdrop breathes a
           few px up and down on the orbit angle while the ground and
           the player stay put — the horizon itself is alive */
        /* (the bob is deliberately NOT rounded to whole pixels: the
           rounded version ticked the whole horizon in 1px steps as
           the sine crossed each integer — a staircase in the sky) */
        const cineBob = variant === 'cine' && !interior ? Math.sin(cine.phase) * 3.5 : 0
        if (cineBob !== 0) ctx.translate(0, cineBob)
        const grad = ctx.createLinearGradient(0, 0, 0, H)
        grad.addColorStop(0, pal.skyTop); grad.addColorStop((horizon - 3) / H, pal.skyLow); grad.addColorStop((horizon + 3) / H, pal.groundDark); grad.addColorStop(1, pal.groundDark)
        ctx.fillStyle = grad; ctx.fillRect(-90, -70, W + 180, H + 140)
        if (!interior) {
          if (night) {
            const rnd = seeded(7)
            for (let i = 0; i < 42; i++) rect(ctx, rnd() * W, rnd() * (horizon - 16), 1, 1, 'rgba(230,225,200,0.7)')
            /* a few bright stars among the dim field, one with a sparkle cross */
            for (let i = 0; i < 5; i++) rect(ctx, rnd() * W, rnd() * (horizon - 30), 2, 1, 'rgba(240,236,210,0.9)')
            const sx2 = 40 + rnd() * (W - 80), sy2 = 18 + rnd() * 40
            rect(ctx, sx2 - 2, sy2, 5, 1, 'rgba(240,236,210,0.35)'); rect(ctx, sx2, sy2 - 2, 1, 5, 'rgba(240,236,210,0.35)')
            drawMoon(ctx, W - 82, 27, 7)
          } else if (phase === 'day') {
            rect(ctx, W - 96, 14, 23, 23, 'rgba(255,237,181,0.22)'); rect(ctx, W - 100, 10, 31, 31, 'rgba(255,237,181,0.10)')
            rect(ctx, W - 92, 18, 15, 15, '#ffedb5'); rect(ctx, W - 96, 14, 8, 6, '#fff6d8')
            const rnd = seeded(11)
            for (let i = 0; i < 5; i++) {
              const bx = rnd() * (W + 60) - 30, cy = 16 + rnd() * 42
              const cx = ((bx + time * 2.4) % (W + 90) + W + 90) % (W + 90) - 45
              cloudPts.push([cx, cy])
              rect(ctx, cx, cy, 30, 3, 'rgba(250,248,238,0.85)'); rect(ctx, cx + 7, cy - 3, 16, 3, 'rgba(250,248,238,0.85)')
              rect(ctx, cx + 18, cy - 5, 9, 2, 'rgba(250,248,238,0.85)')       // a third, smaller puff
              rect(ctx, cx + 3, cy + 3, 24, 1, 'rgba(120,140,160,0.30)')       // the cloud's shaded underside
            }
          } else {
            /* dawn/dusk: the sun sits ON the horizon now — the camera is
               down at ground level, so the day's ends happen at eye line */
            rect(ctx, phase === 'dawn' ? 60 : W - 94, horizon - 24, 13, 13, '#ffb37a'); rect(ctx, phase === 'dawn' ? 57 : W - 97, horizon - 27, 7, 5, '#ffc79a')
          }
          /* the orbit's continuous drift: each layer's profile is
             sampled at x + its own drift — far layers crawl, near
             layers travel — in ONE direction, forever, around the
             pinned player (see ORBIT_DRIFT). Camera parallax rides
             on the same offsets. */
          const off = -camX * WORLD_PX * 0.25 + (variant === 'cine' ? cine.phase * ORBIT_DRIFT[1] : 0)
          drawRidgeLayer(0, horizon, -camX * WORLD_PX * 0.25 * 0.5 + (variant === 'cine' ? cine.phase * ORBIT_DRIFT[0] : 0), pal.farFar)
          const hz = ctx.createLinearGradient(0, horizon - 22, 0, horizon)
          hz.addColorStop(0, hexA(pal.skyLow, 0)); hz.addColorStop(1, hexA(pal.skyLow, 0.32))
          ctx.fillStyle = hz; ctx.fillRect(0, horizon - 22, W, 22)
          drawRidgeLayer(1, horizon, off, pal.far)
          drawRidgeLayer(2, horizon, -camX * WORLD_PX * 0.25 * 1.5 + (variant === 'cine' ? cine.phase * ORBIT_DRIFT[2] : 0), pal.farSoft)
          if (w.scene === 'quarry') {
            poly(ctx, [[0, horizon], [0, horizon - 56], [X(52), horizon - 38], [X(66), horizon]], '#6b6359')
            poly(ctx, [[W, horizon], [W, horizon - 62], [W - X(56), horizon - 42], [W - X(72), horizon]], '#655d54')
          }
          if (phase === 'day' || phase === 'dusk') drawBirds(ctx, time, W, -camX * 4)
          if (!night) drawRidgeSilhouette(ctx, time, W, off)
        } else {
          rect(ctx, 0, 0, W, horizon + 30, '#241a10')
          const rnd = seeded(sceneSeed(w.scene))
          for (let i = 0; i < 130; i++) rect(ctx, rnd() * W, rnd() * (horizon + 24), 14 + rnd() * 22, 1, 'rgba(165,140,110,0.10)')
          /* the crystal veins in the walls — the motif's light,
           * burning ember orange down here */
          for (let i = 0; i < 7; i++) { const cx = 30 + rnd() * (W - 60), cy = 26 + rnd() * 90; rect(ctx, cx, cy, 2, 9 + rnd() * 8, EMBER.base); rect(ctx, cx - 1, cy + 3, 4, 2, EMBER.bright) }
          poly(ctx, [[X(196), horizon + 26], [X(196), 52], [X(240), 34], [X(284), 52], [X(284), horizon + 26]], '#1c130a')
        }
        if (cineBob !== 0) ctx.translate(0, -cineBob)
      }

      /* -- eyes in the dark treeline (ambience only — nothing lives there
            that the engine knows about; it is the night looking back).
            The main view draws its own in its screen-space backdrop;
            this stage-space pair serves the cinematic view. -- */
      if (night && !interior && variant !== 'main' && (w.scene === 'clearing' || w.scene === 'road')) {
        const ea = nightEyesAlpha(time)
        if (ea > 0.01) {
          const ernd = seeded(900 + Math.floor(time / 23) * 17)
          const ex = -11 + ernd() * 22, ey = horizon - 5 - ernd() * 3, second = ernd() > 0.55
          const ex2 = -11 + ernd() * 22
          ctx.fillStyle = `rgba(255,214,140,${(ea * 0.85).toFixed(3)})`
          const esx = projX(ex, camX, 1)
          ctx.fillRect(Math.round(esx - 3), Math.round(ey), 2, 2)
          ctx.fillRect(Math.round(esx + 2), Math.round(ey), 2, 2)
          if (second) {
            const esx2 = projX(ex2, camX, 1)
            ctx.fillRect(Math.round(esx2 - 3), Math.round(ey + 2), 2, 2)
            ctx.fillRect(Math.round(esx2 + 2), Math.round(ey + 2), 2, 2)
          }
        }
      }

      /* -- midground ground: base, then tonal patches so the earth reads
            as worn ground with light on it, not a flat fill. The patches
            are PERSPECTIVE-scaled: a patch's size and strength grow with
            its depth fraction down the band, so near the horizon they
            are thin faint smears and only open out toward the viewer's
            feet. Uniform patches spread over the whole plane was the
            plan-view tell of the old aerial read. -- */
      /* The ground's top edge, in stage coordinates. For the
         cinematic view (and interiors) it is the stage horizon, as
         always. For the main view it is SOLVED from the frame: the
         stage y that the hero transform lands exactly on the
         screen-space mountain band's base line (MAIN_SKY_HORIZON),
         whatever the player's depth — so the painted ground meets
         the painted distance at the same screen line everywhere,
         and the ground texture below is keyed to that edge. */
      const groundTop = variant === 'main' && !interior
        ? stageFootY(playerR.z) + (MAIN_SKY_HORIZON - MAIN_ANCHOR_Y) / MAIN_ZOOM
        : horizon
      rect(ctx, 0, groundTop, W, H - groundTop, pal.ground)
      if (variant === 'main') {
        /* ground perspective in the main camera: the band falls away
           from the viewer — a breath of light at the horizon, deepening
           to the darkest, richest ground at the bottom edge where the
           camera stands, so the terrain reads as receding ground and
           not a lit strip */
        const gg = ctx.createLinearGradient(0, groundTop, 0, H)
        gg.addColorStop(0, hexA(pal.groundLight, 0.12)); gg.addColorStop(0.45, hexA(pal.ground, 0)); gg.addColorStop(1, hexA(pal.groundDark, 0.40))
        ctx.fillStyle = gg; ctx.fillRect(-90, groundTop, W + 180, H - groundTop)
      }
      {
        const prnd = seeded(sceneSeed(w.scene) + 7)
        for (let i = 0; i < 11; i++) {
          const px2 = prnd() * W, py2 = groundTop + 10 + prnd() * (H - groundTop - 14)
          const depthT = (py2 - groundTop) / (H - groundTop)
          ctx.fillStyle = hexA(prnd() > 0.5 ? pal.groundLight : pal.groundDark, 0.04 + depthT * 0.10)
          ctx.beginPath(); ctx.ellipse(px2, py2, 10 + depthT * 46, 1.5 + depthT * 6, 0, 0, Math.PI * 2); ctx.fill()
        }
        if (interior) {
          for (let gx = 0; gx < W; gx += 34) rect(ctx, gx, groundTop, 1, H - groundTop, 'rgba(10,12,20,0.16)')
          for (let gy = groundTop + 16; gy < H; gy += 18) rect(ctx, 0, gy, W, 1, 'rgba(10,12,20,0.16)')
        }
      }
      for (const [ccx] of cloudPts) {
        ctx.fillStyle = 'rgba(20,26,20,0.07)'
        ctx.beginPath(); ctx.ellipse(ccx + 30, groundTop + 34, 54, 8, 0, 0, Math.PI * 2); ctx.fill()
      }
      {
        const rnd = seeded(sceneSeed(w.scene) + 3)
        for (let i = 0; i < 300; i++) {
          const gx = rnd() * W, gy = groundTop + 5 + rnd() * (H - groundTop - 8)
          /* speckle compresses with depth too: single pixels up by the
             horizon, two-pixel flecks down by the viewer's feet — and
             every ninth fleck is a dirt clod, wider and darker, so the
             ground has grain at two sizes, not one */
          if (i % 9 === 0) { rect(ctx, gx, gy, 3, 1, pal.groundDark); continue }
          rect(ctx, gx, gy, (gy - groundTop) / (H - groundTop) > 0.5 ? 2 : 1, 1, rnd() > 0.5 ? pal.groundLight : pal.groundDark)
        }
        if (w.scene === 'road' || w.scene === 'clearing') {
          /* the dirt track is a world feature (it runs north through
             world x≈0.25). In the cinematic view it is projected as
             what it is — a quad on the ground between a near point
             at the player's feet and a far point up the track — so
             the orbit swings its far end around with the world while
             its near end stays underfoot. (It used to be a vertical
             strip slid sideways by its anchor's orbit shift: the
             strip itself never turned, so mid-orbit the track lay
             across ground the world had already rotated away from
             under it.) In the other views the strip is as it was. */
          if (variant === 'cine') {
            const near = proj(0.25, playerR.z + 5), far = proj(0.25, playerR.z - 15)
            const baseScale = stageScale(playerR.z + 5)
            const hw = (zeff: number) => 8 * (stageScale(zeff) / baseScale)
            poly(ctx, [[near.sx - hw(near.zeff), H], [near.sx + hw(near.zeff), H], [far.sx + hw(far.zeff), far.fy + 4], [far.sx - hw(far.zeff), far.fy + 4]], w.scene === 'road' ? '#a8895c' : '#8a7350')
            poly(ctx, [[near.sx - hw(near.zeff) * 0.45, H], [near.sx + hw(near.zeff) * 0.45, H], [far.sx + hw(far.zeff) * 0.45, far.fy + 4], [far.sx - hw(far.zeff) * 0.45, far.fy + 4]], w.scene === 'road' ? '#c2a06b' : '#9d835c')
          } else {
            poly(ctx, [[X(236) - camX * WORLD_PX, H], [X(252) - camX * WORLD_PX, H], [X(246) - camX * WORLD_PX, groundTop + 6], [X(240) - camX * WORLD_PX, groundTop + 6]], w.scene === 'road' ? '#a8895c' : '#8a7350')
            poly(ctx, [[X(240) - camX * WORLD_PX, H], [X(247) - camX * WORLD_PX, H], [X(244) - camX * WORLD_PX, groundTop + 6], [X(242) - camX * WORLD_PX, groundTop + 6]], w.scene === 'road' ? '#c2a06b' : '#9d835c')
          }
        }
        if (w.scene === 'quarry') {
          /* the pit is a world feature too (centred near world
             (0, -6.8)): in the cinematic view its centre rides the
             full orbit projection, swinging and rising/falling with
             its rotated depth like everything else */
          const pit = variant === 'cine' ? proj(0, -6.8) : null
          const pitX = pit ? pit.sx : W / 2 - camX * WORLD_PX * 0.74
          const pitY = pit ? pit.fy : groundTop + 32
          ctx.fillStyle = 'rgba(30,26,22,0.20)'
          ctx.beginPath(); ctx.ellipse(pitX, pitY, 120, 17, 0, 0, Math.PI * 2); ctx.fill()
          ctx.fillStyle = 'rgba(0,0,0,0.18)'
          ctx.beginPath(); ctx.ellipse(pitX, pitY, 88, 11, 0, 0, Math.PI * 2); ctx.fill()
          /* gravel beds: grey speckle and a few two-tone stones */
          const grnd = seeded(sceneSeed(w.scene) + 31)
          for (let i = 0; i < 90; i++) {
            const gx = grnd() * W, gy = groundTop + 8 + grnd() * (H - groundTop - 12)
            rect(ctx, gx, gy, 2, 1, ['#8d8478', '#6b6359', '#9a9184'][i % 3])
          }
          for (let i = 0; i < 7; i++) {
            const gx = grnd() * W, gy = groundTop + 16 + grnd() * (H - groundTop - 24)
            rect(ctx, gx, gy, 4, 2, '#7d7468'); rect(ctx, gx, gy, 4, 1, '#968c7e')
          }
        }
      }

      /* -- props + actors in one y-sorted pass -- */
      /* the depth scale figures and props are drawn at: the main
         view uses its compressed range (mainStageScale — nobody the
         hero camera follows shrinks to a token at the far edge);
         the cinematic view keeps the stage's own honest range */
      const figScale = (z: number): number => variant === 'main' ? mainStageScale(z) : stageScale(z)
      type Drawable = { z: number; draw: () => void }
      const layers: Drawable[] = []
      /* P is the frame's projection (proj above): in the cinematic
         view it carries the orbit, so a prop's sort depth, foot line
         and scale are its ROTATED depth — props swing around the
         player in the same pass as the actors */
      const P = proj
      /* Structures present the face the camera has earned: only the
         cinematic view orbits, so only it asks orbitFaceFor which
         side of a building it is looking at; the main view and the
         stage keep the front facade they were composed around. */
      const faceOf = (x: number, z: number): StructureFace =>
        variant === 'cine' ? orbitFaceFor(x - playerR.x, z - playerR.z, cine.phase) : 'front'
      if (w.scene === 'clearing' || w.scene === 'road') {
        const pp = P(SHACK_POS[0], SHACK_POS[1])
        layers.push({ z: pp.zeff, draw: () => { atScale(pp.sx, pp.fy, figScale(pp.zeff), () => drawShack(ctx, pp.sx, pp.fy, night, faceOf(SHACK_POS[0], SHACK_POS[1]))) } })
        const rnd = seeded(sceneSeed(w.scene) + 21)
        for (const [tx, tz, ts] of TREES) { const tp = P(tx, tz); layers.push({ z: tp.zeff, draw: () => { atScale(tp.sx, tp.fy, figScale(tp.zeff), () => drawTree(ctx, tp.sx, tp.fy, ts, night)) } }) }
        for (let i = 0; i < 10; i++) { const gx = -12 + rnd() * 24, gz = -9 + rnd() * 13; const gp = P(gx, gz); layers.push({ z: gp.zeff, draw: () => { const { sx, fy } = gp; const sw = Math.round(Math.sin(time * 1.9 + gx * 1.7 + gz) * 1); rect(ctx, sx, fy - 2, 1, 2, pal.groundLight); rect(ctx, sx + sw, fy - 4, 1, 2, pal.groundLight); rect(ctx, sx + 2, fy - 1, 1, 1, pal.groundLight); rect(ctx, sx + 3 + sw, fy - 3, 1, 2, pal.groundLight); rect(ctx, sx + 1, fy - 3, 1, 3, pal.groundDark); rect(ctx, sx + 4, fy - 2, 1, 2, pal.groundDark) } }) }
      }
      if (w.scene === 'quarry') {
        for (const [px, pz, ph, pb] of PILLARS) { const pp2 = P(px, pz); layers.push({ z: pp2.zeff, draw: () => { atScale(pp2.sx, pp2.fy, figScale(pp2.zeff), () => drawPillar(ctx, pp2.sx, pp2.fy, ph, pb)) } }) }
        const wp = P(WINCH_POS[0], WINCH_POS[1])
        layers.push({ z: wp.zeff, draw: () => { atScale(wp.sx, wp.fy, figScale(wp.zeff), () => drawWinch(ctx, wp.sx, wp.fy, faceOf(WINCH_POS[0], WINCH_POS[1]))) } })
        /* the strange lights, in the world at last: three of them,
           hovering over the pit around the engine's strange-light
           spot (-1.5, -5.5), each wandering a hand's breadth around
           its anchor. Projected and depth-sorted like everything
           else, so in the cinematic view they swing WITH the pit —
           and a figure can pass in front of one. Ambience in motion,
           not an interactable: the engine's light is the middle one,
           and approaching it works exactly as it always has. */
        for (let i = 0; i < 3; i++) {
          const [lx0, lz0] = STRANGE_LIGHT_ANCHORS[i]
          const wx = lx0 + Math.sin(time * 0.24 + i * 2.1) * 0.35
          const wz = lz0 + Math.cos(time * 0.31 + i * 1.7) * 0.3
          const lp = P(wx, wz)
          layers.push({
            z: lp.zeff, draw: () => {
              const sf = figScale(lp.zeff) * STAGE_FIGURE / 1.6
              const cy = lp.fy - 15 * sf + Math.cos(time * 0.31 + i * 1.7) * 2
              const pulse = 0.72 + 0.28 * Math.sin(time * 1.25 + i * 2.4)
              const rr = (night ? 26 : 15) * (1 + 0.16 * Math.sin(time * 0.9 + i * 1.9)) * sf
              const g = ctx.createRadialGradient(lp.sx, cy, 0, lp.sx, cy, rr)
              g.addColorStop(0, night ? `rgba(255,170,80,${(0.85 * pulse).toFixed(3)})` : `rgba(255,170,80,${(0.4 * pulse).toFixed(3)})`)
              g.addColorStop(1, 'rgba(255,170,80,0)')
              ctx.fillStyle = g; ctx.fillRect(lp.sx - rr, cy - rr, rr * 2, rr * 2)
              const core = Math.max(1, Math.round(2 * sf))
              rect(ctx, lp.sx - core / 2, cy - core / 2, core, core, EMBER.core)
            },
          })
        }
        if (!w.flags.includes('found_blue_scarf') && !w.player.inventory.includes('blue scarf')) {
          const sp = P(SCARF_POS[0], SCARF_POS[1])
          layers.push({ z: sp.zeff, draw: () => { atScale(sp.sx, sp.fy, figScale(sp.zeff), () => drawScarf(ctx, sp.sx, sp.fy, time)) } })
        }
        /* the strange lights are NOT painted here any more: they
           used to be drawn in screen space (a sine drift around the
           frame centre with a fixed camera parallax), which meant
           they belonged to no place in the world — and in the
           cinematic view, while the pit and pillars swung around the
           player, the lights stayed behind, hovering over whatever
           the orbit had moved beneath them. They are world things
           now, in the y-sorted pass below, anchored at the engine's
           own strange-light ground (see STRANGE_LIGHT_ANCHORS). */
      }
      if (w.scene === 'lower-passage') {
        const dp = P(DOOR_POS[0], DOOR_POS[1])
        layers.push({ z: dp.zeff, draw: () => { atScale(dp.sx, dp.fy, figScale(dp.zeff), () => drawDoor(ctx, dp.sx, dp.fy, w.flags.includes('stone_door_open'), night, faceOf(DOOR_POS[0], DOOR_POS[1]))) } })
      }
      if (w.scene === 'deep-chamber') {
        const ap = P(ALTAR_POS[0], ALTAR_POS[1])
        layers.push({ z: ap.zeff, draw: () => { atScale(ap.sx, ap.fy, figScale(ap.zeff), () => drawAltar(ctx, ap.sx, ap.fy, !w.flags.includes('found_ancient_tablet'), faceOf(ALTAR_POS[0], ALTAR_POS[1]))) } })
      }

      for (const a of actors) {
        if (a.dead) {
          /* A corpse, not a ghost: the body stays on the ground where
           * it fell, in the y-sorted pass like everything else — and
           * in the cinematic view it orbits with the world, through
           * the same rotated projection as the living. */
          const cp = proj(a.x, a.z)
          layers.push({
            z: cp.zeff, draw: () => {
              atScale(cp.sx, cp.fy, figScale(cp.zeff), () => drawCorpse(ctx, cp.sx, cp.fy, a.kind === 'dog' ? 'dog' : a.kind === 'boar' ? 'boar' : a.kind === 'bramble' ? 'bush' : 'person'))
            },
          })
          continue
        }
        if (!a.alive && a.kind !== 'player') continue
        const r = rendered.get(a.id)!
        /* The prowl is ambient life for a dog at its post. A dog IN a
           fight is where the fight puts it — pacing its patrol while
           the story has it lunging at your throat was half the sync
           bug, so the prowl stands down for the combat opponent. */
        const pw = a.kind === 'dog' && !a.inCombat ? dogProwl(time) : null
        /* The same law for everyone else with somewhere to be: people
           stroll their post (npcPatrol), the boar works its wallow
           (boarShift) — ambient motion anchored at the engine's
           position, standing down for combat, and for the sleeping. */
        const patrol = (a.kind === 'mara' || a.kind === 'derren') && !a.inCombat && !a.resting ? npcPatrol(time, hashStr(a.id)) : null
        const shift = a.kind === 'boar' && !a.inCombat ? boarShift(time, hashStr(a.id)) : null
        const amb = pw ?? patrol ?? shift
        let ax = r.x + (amb?.dx ?? 0), az = r.z + (amb?.dz ?? 0)
        /* THE SETTLE (Jacob: "they are covering my character"): however
           two figures came to share a spot — an approach, a spawn, a
           schedule walk through the player's ground — the other figure
           is DRAWN stepped aside to a readable separation. The engine
           keeps its truth; the picture keeps both people visible. */
        if (a.kind !== 'player' && !a.inCombat) {
          const so = settleOffset(playerR.x, playerR.z, ax, az, hashStr(a.id))
          ax += so.dx; az += so.dz
        }
        const ambMoving = !!amb?.moving
        const effMoving = r.moving || ambMoving
        const effWalk = r.moving ? r.walk : ambMoving ? amb!.walk : r.walk
        const flashing = (flashRef.current.get(a.id) ?? 0) > time
        /* the actor's place in THIS frame's projection: in the
           cinematic view the orbit rotates it around the player, so
           its screen position, foot line, scale and sort depth all
           come from the rotated projection — combat opponents
           included, since they are actors in the same pass */
        const ap2 = proj(ax, az)
        layers.push({
          z: ap2.zeff, draw: () => {
            const shake = (flashing ? (Math.floor(time * 24) % 2 === 0 ? 2 : -2) : 0) + (a.charging ? Math.round(Math.sin(time * 26) * 1.5) : 0)
            const sx = ap2.sx + shake, fy = ap2.fy
            /* A player who climbed fights from up there: the figure
               rises off the baseline (its shadow rides with it, onto
               the pillar top / branch it is standing on). */
            const figY = a.highGround ? fy - 15 : fy
            const ph = hashStr(a.id)
            /* breathing with variation, not a metronome — and a real
               stride while any of the actor's motions (engine glide,
               patrol, wallow shift) has them walking */
            const bob = (effMoving ? Math.abs(Math.sin(effWalk)) * -1.4 : Math.sin(time * 1.7 + ph) * 0.55 + Math.sin(time * 0.43 + ph * 1.7) * 0.3) + (shift?.root ?? 0) * 1.1
            /* business idles: heads turn to scan, Mara's lantern sways and
               its flame gutters — sprite-level life only, no new facts */
            const look = (a.kind === 'mara' || a.kind === 'derren') ? [-1, 0, 1, 0][Math.floor(time / 2.6 + ph) % 4] : 0
            const flick = 0.5 + 0.32 * Math.sin(time * 12.7 + ph) + 0.18 * Math.sin(time * 23.3 + ph * 2)
            const sway = Math.round(Math.sin(time * 1.4 + ph) * 0.8)
            /* rim light: the phase's key colour on the lit edge — cool
               moonlight at night, gold at the day's ends, sky by day */
            const rim = interior ? EMBER.bright : night ? '#8fb4dd' : phase === 'day' ? '#e6f3ff' : '#ffc79a'
            const drawFigure = () => atScale(sx, figY, figScale(ap2.zeff), () => {
              if (a.kind === 'bramble') drawBramble(ctx, sx, figY, bob)
              else if (a.kind === 'dog') drawDog(ctx, sx, figY, pw?.moving ? Math.abs(Math.sin(pw.walk)) * -1.2 : bob, !!w.combat, pw?.moving ? pw.walk : effWalk, pw?.flip ?? false)
              else if (a.kind === 'boar') drawBoar(ctx, sx, figY, bob, !!w.combat, effMoving ? effWalk : 0, shift?.flip ?? false)
              else if (a.kind === 'mara') drawPerson(ctx, sx, figY, { base: '#76516d', shadow: '#553c4f', light: '#9a738e', trim: '#e8c77d', deep: '#46303e', skin: '#e2ab7d', skinShadow: '#c68c5c', hair: '#3a2938', hairLight: '#5d4356', head: 'hair', bob, walk: effWalk, lantern: true, look, flicker: flick, sway, rim })
              else if (a.kind === 'derren') drawPerson(ctx, sx, figY, { base: '#8b493b', shadow: '#653327', light: '#ab6250', trim: '#b18a56', deep: '#4e271e', skin: '#d69c72', skinShadow: '#b87f56', hair: '#626d75', head: 'hat', hat: '#5d4a33', beard: '#9aa0a6', broad: true, bob, walk: effWalk, look, rim })
              else drawPerson(ctx, sx, figY, { ...PLAYER_FIGURE, bob, walk: r.walk, rim })
            })
            if (a.yielding) {
              /* On their knees, weapon down, waiting on the player's
                 word: the figure folds to two-thirds height about its
                 feet. Standing tall through a surrender offer was the
                 story and the picture telling two different tales. */
              ctx.save(); ctx.translate(sx, figY); ctx.scale(1, 0.68); ctx.translate(-sx, -figY); drawFigure(); ctx.restore()
            } else drawFigure()
            if (flashing) {
              /* the hit lands HERE: a red beat over the figure the
                 frame its health dropped */
              const fs = figScale(ap2.zeff) * STAGE_FIGURE
              ctx.fillStyle = 'rgba(255,64,40,0.36)'
              ctx.fillRect(Math.round(sx - 8 * fs), Math.round(figY - 33 * fs), Math.round(16 * fs), Math.round(33 * fs))
            }
            if (a.name && a.kind !== 'player' && Math.hypot(a.x - w.player.x, a.z - w.player.z) < 3.2) {
              /* the label rides above the figure's scaled head — figures
                 are drawn at STAGE_FIGURE now, so a fixed offset would
                 land mid-body */
              const topNative = a.kind === 'dog' ? 17 : a.kind === 'boar' ? 16 : a.kind === 'bramble' ? 28 : 31
              const labelY = figY - Math.round(topNative * figScale(ap2.zeff) * STAGE_FIGURE * (a.yielding ? 0.68 : 1)) - 3
              ctx.font = '7px monospace'; ctx.textAlign = 'center'
              ctx.fillStyle = 'rgba(8,10,14,0.55)'; ctx.fillText(a.name.toUpperCase(), sx + 1, labelY + 1)
              ctx.fillStyle = '#f0e6cf'; ctx.fillText(a.name.toUpperCase(), sx, labelY)
            }
          },
        })
      }
      /* -- hotspot markers: tiny ember diamonds at the base of
         everything clickable in the scene (see hotspotsFor). They
         ride this same depth-sorted pass, just behind the figure
         standing on their spot, so a marker never floats over a
         figure in front of it. The title screen is a backdrop, not
         a game — no markers there (it is neither interactive nor
         the cinematic view). The hovered marker and the walk's
         destination wear their name, in the same 7px label voice
         as the figures' names. */
      if (interactive || variant === 'cine') {
        const spots = hotspotsFor(w)
        const active = activeTargetRef.current
        const hovered = hoveredRef.current
        const markSize = variant === 'main' ? 2.5 : 5
        const drawMark = (sx: number, fy: number, zeff: number, filled: boolean, label: string | null) => {
          layers.push({
            z: zeff - 0.01, draw: () => {
              const breathe = 0.72 + 0.28 * Math.sin(time * 2.1 + sx * 0.13)
              ctx.save()
              ctx.globalAlpha = breathe
              /* two fills, no stroke: a deeper-ember rim diamond with
                 the core on top — solid ember when filled, dark when
                 hollow (the walk's destination). Fill-only, so the
                 test doubles' canvas mocks never meet a call they
                 don't implement. */
              const diamond = (r: number) => {
                ctx.beginPath()
                ctx.moveTo(sx, fy - r); ctx.lineTo(sx + r, fy); ctx.lineTo(sx, fy + r); ctx.lineTo(sx - r, fy)
                ctx.closePath(); ctx.fill()
              }
              ctx.fillStyle = EMBER.base; diamond(markSize + 1)
              ctx.fillStyle = filled ? EMBER.bright : '#07080d'; diamond(markSize)
              ctx.restore()
              if (label) {
                ctx.font = '7px monospace'; ctx.textAlign = 'center'
                ctx.fillStyle = 'rgba(8,10,14,0.55)'; ctx.fillText(label.toUpperCase(), sx + 1, fy - markSize - 4)
                ctx.fillStyle = '#f0e6cf'; ctx.fillText(label.toUpperCase(), sx, fy - markSize - 5)
              }
            },
          })
        }
        for (const h of spots) {
          const p = proj(h.x, h.z)
          drawMark(p.sx, p.fy, p.zeff, true, hovered === h.id ? h.label : null)
        }
        if (active) {
          const p = proj(active.x, active.z)
          drawMark(p.sx, p.fy, p.zeff, false, active.label)
        }
      }
      layers.sort((a, b) => a.z - b.z).forEach(l => l.draw())
      ctx.restore()

      /* -- wind-borne motes / leaves over the ground -- */
      drawMotes(ctx, time, W, H, horizon, phase !== 'day')

      /* -- lighting grade (full frame, unzoomed) -- */
      if (pal.dark > 0) { ctx.fillStyle = `rgba(10,16,38,${pal.dark})`; ctx.fillRect(0, 0, W, H) }
      if (pal.warmAlpha > 0) { ctx.fillStyle = pal.warm; ctx.globalAlpha = pal.warmAlpha; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1 }
      if (interior) {
        const g = ctx.createRadialGradient(W / 2, 130, 10, W / 2, 150, 190)
        g.addColorStop(0, `rgba(${EMBER.glow},0.10)`); g.addColorStop(1, 'rgba(10,6,3,0.42)')
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      }
      if (night && !interior) {
        const pool = (sx: number, fy: number, r: number, a: number) => {
          const g = ctx.createRadialGradient(sx, fy - 8, 2, sx, fy - 8, r)
          g.addColorStop(0, `rgba(255,196,110,${a})`); g.addColorStop(1, 'rgba(255,196,110,0)')
          ctx.fillStyle = g; ctx.fillRect(sx - r, fy - 8 - r, r * 2, r * 2)
        }
        /* the pools are positioned in stage coordinates, so in the
           main view they are painted through the same hero transform
           as the actors they belong to — a lantern's light stays on
           its carrier, not on the stage spot she happens to cross */
        if (variant === 'main') {
          const px = projX(playerR.x, camX, 1), py = footY(playerR.z)
          ctx.save(); ctx.translate(W / 2, MAIN_ANCHOR_Y); ctx.scale(MAIN_ZOOM, MAIN_ZOOM); ctx.translate(-px, -py)
        }
        /* pool positions go through the frame's projection too: in
           the cinematic view Mara's lantern light orbits with Mara,
           not with the stage spot she happens to be crossing */
        const pr = rendered.get('player')
        if (pr) { const pp3 = proj(pr.x, pr.z); pool(pp3.sx, pp3.fy, 52, 0.20) }
        const mr = rendered.get('mara-venn')
        if (mr) { const mp3 = proj(mr.x, mr.z); pool(mp3.sx, mp3.fy, 44, 0.26 * (0.86 + 0.14 * Math.sin(time * 12.7) + 0.06 * Math.sin(time * 23.3))) }
        if (variant === 'main') ctx.restore()
      }
      const v = ctx.createRadialGradient(W / 2, H / 2 - 12, 120, W / 2, H / 2, 300)
      v.addColorStop(0, 'rgba(8,8,14,0)'); v.addColorStop(1, 'rgba(8,8,14,0.34)')
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H)

      /* -- foreground (parallax 1.35, blurred) -- */
      if (fgCtx) {
        fgCtx.clearRect(0, 0, W, H)
        const rnd = seeded(sceneSeed(w.scene) + 99)
        fgCtx.fillStyle = interior ? '#10141f' : pal.groundDark
        for (let i = 0; i < 26; i++) {
          const gx = ((rnd() * W - camX * WORLD_PX * 0.35) % (W + 30) + W + 30) % (W + 30) - 15
          const gh = 8 + rnd() * 16
          if (interior) { fgCtx.fillRect(gx, H - gh - 4, 10 + rnd() * 16, gh + 4) }
          else { fgCtx.beginPath(); fgCtx.moveTo(gx, H); fgCtx.lineTo(gx + 3, H - gh); fgCtx.lineTo(gx + 6, H); fgCtx.fill() }
        }
        if (variant === 'main') {
          /* Grounded's framing: grass the size of trees, right against
             the lens. Dark silhouette blades and foliage masses in the
             two bottom corners ONLY — pure frame-edge dressing on the
             blurred foreground layer (so they read out of focus), in
             generic shapes that belong to no place and nothing in the
             engine: there is nothing to interact with here, and nothing
             here pretends otherwise. They sway a little in the same
             wind as everything else. */
          const srnd = seeded(sceneSeed(w.scene) + 7)
          fgCtx.fillStyle = interior ? '#05070d' : '#0a140b'
          for (const corner of [0, W]) {
            const dir = corner === 0 ? 1 : -1
            fgCtx.beginPath(); fgCtx.ellipse(corner + dir * 12, H + 10, 46, 21, 0, 0, Math.PI * 2); fgCtx.fill()
            fgCtx.beginPath(); fgCtx.ellipse(corner + dir * 36, H + 14, 30, 14, 0, 0, Math.PI * 2); fgCtx.fill()
            for (let i = 0; i < 9; i++) {
              const bx = corner + dir * (4 + srnd() * 62)
              const bh = 30 + srnd() * 46
              const lean = dir * (2 + srnd() * 7) + Math.sin(time * 1.3 + i * 1.7) * 1.3
              fgCtx.beginPath(); fgCtx.moveTo(bx - 3, H + 6); fgCtx.lineTo(bx + lean, H - bh); fgCtx.lineTo(bx + 3, H + 6); fgCtx.fill()
            }
          }
        }
        try { ctx.filter = 'blur(2px)' } catch { /* older engines: unblurred band is acceptable */ }
        if (variant === 'cine') {
          /* the orbit's nearest layer: the foreground silhouettes
             sweep past the lens continuously in the orbit's one
             direction — ~440px per revolution, the fastest layer —
             tiled by drawing the band twice so the sweep wraps
             seamlessly instead of rocking back and forth */
          const fgShift = Math.floor((cine.phase * 70) % W)
          ctx.drawImage(fg, -fgShift, 6)
          if (fgShift > 0) ctx.drawImage(fg, W - fgShift, 6)
        } else {
          ctx.drawImage(fg, 0, 6)
        }
        try { ctx.filter = 'none' } catch { /* noop */ }
      }

      /* -- scene fade -- */
      if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, W, H) }

      /* -- the early pulse: an orange flare over the ridge, in the
         minutes after 18:30 on day 1. A real-time decay (the
         flag's arrival is the trigger, the animation clock the
         fade), so the light dies in about two seconds of watching
         rather than lingering for the whole five game-minutes the
         flag stays fresh. */
      if (flareAtRef.current !== null) {
        const age = time - flareAtRef.current
        const alpha = age < 6 ? 0.22 * (1 - age / 6) : 0
        if (alpha > 0) {
          const g = ctx.createLinearGradient(0, 0, 0, Math.round(H * 0.4))
          g.addColorStop(0, `rgba(255,150,50,${alpha.toFixed(3)})`)
          g.addColorStop(1, 'rgba(255,150,50,0)')
          ctx.fillStyle = g
          ctx.fillRect(0, 0, W, Math.round(H * 0.4))
        }
      }
    }

    const loop = (t: number) => { if (disposed) return; draw(t); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => { disposed = true; cancelAnimationFrame(raf) }
  }, [interactive, variant, W, H])

  /* Point-and-click, main view only. The canvas is displayed at a
   * scaled size (integer fit + the unit transform), so client
   * coordinates map back through the canvas's own bounding rect —
   * never through assumed layout. A tap is forgiving by design:
   * markers are small to look at but their invisible touch target
   * is ≥44 displayed px, and any ground point at all is a valid
   * destination, so a walk never needs precision. */
  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      sx: (e.clientX - rect.left) * (W / rect.width),
      fy: (e.clientY - rect.top) * (H / rect.height),
      /* one displayed pixel in canvas units — the touch target is
         measured in displayed px and converted here */
      px: W / rect.width,
    }
  }
  const hotspotAt = (sx: number, fy: number, pxPerUnit: number) => {
    const { playerX, playerZ } = frameRef.current
    const radius = 22 * pxPerUnit // 44 displayed px across
    let best: Hotspot | null = null
    let bestD = Infinity
    for (const h of hotspotsFor(worldRef.current)) {
      const p = mainScreenPoint(W, h.x, h.z, playerX, playerZ)
      const d = Math.hypot(p.sx - sx, p.fy - fy)
      if (d <= radius && d < bestD) { best = h; bestD = d }
    }
    return best
  }
  const onPointerDown = interactive && variant === 'main' ? (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = canvasPoint(e)
    if (!pt) return
    const hit = hotspotAt(pt.sx, pt.fy, pt.px)
    if (hit) { hotspotClickRef.current?.(hit); return }
    const { playerX, playerZ } = frameRef.current
    groundClickRef.current?.(mainWorldPoint(W, pt.sx, pt.fy, playerX, playerZ))
  } : undefined
  const onPointerMove = interactive && variant === 'main' ? (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== 'mouse') return
    const pt = canvasPoint(e)
    hoveredRef.current = pt ? hotspotAt(pt.sx, pt.fy, pt.px)?.id ?? null : null
  } : undefined
  const onPointerLeave = interactive && variant === 'main' ? () => { hoveredRef.current = null } : undefined

  return (
    <div className="scene-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef} width={W} height={H} className="scene-canvas"
        aria-label={`${sceneName(world.scene)} — a quiet pixel diorama of where you stand`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={onPointerLeave}
      />
    </div>
  )
}

/* =========================================================================
 * FirstPersonView — what the character sees.
 *
 * A true projection from engine state: the player's (x, z) is the camera,
 * facing is the direction of the player's last real movement (default:
 * north, into the scene). Everything drawn is placed by the same engine
 * coordinates the diorama uses — forward distance sets size and height in
 * frame, lateral offset sets screen x. Nothing is invented: if it is not
 * in the engine's scene, it is not in this view.
 * ========================================================================= */

/* Sprites are rendered once to stamps at native size, then stamped at a
 * depth-honest scale with smoothing off — pixel shapes stay pixel shapes. */
const stampCache = new Map<string, HTMLCanvasElement>()
function stamp(key: string, w: number, h: number, draw: (ctx: Ctx) => void): HTMLCanvasElement | null {
  const hit = stampCache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  draw(ctx)
  stampCache.set(key, c)
  return c
}

/* =========================================================================
 * The nervous gaze — the first-person camera is a person in an unsure
 * situation, not a tripod. The gaze drifts in irregular saccades:
 * quick shifts, a dwell, another shift. In combat or in the dark the
 * shifts come faster and range wider; in safe daylight they slow and
 * shrink. The gaze is camera-only: the projection facing is the
 * engine facing (direction of last real movement) PLUS the gaze
 * offset, and the offset always eases back toward the facing.
 * ========================================================================= */
export type GazeState = { offset: number; target: number; next: number }
/* The gaze's own slowdown (Jacob, this round): the scan's
 * back-and-forth runs at ONE THIRD the speed it had under the
 * global ×3 — FirstPersonView advances the gaze clock by
 * (dt · ANIM_SPEED) / GAZE_SCAN_SLOWDOWN, which at ANIM_SPEED 3 is
 * plain real time. The sweep is WIDER in the same breath: the
 * amplitudes below are the new ranges (daylight 0.18 → 0.52 rad,
 * night 0.42 → 0.68, combat 0.55 → 0.85), so each saccade takes in
 * more of the periphery. Dwells are unchanged — the slowing comes
 * from the clock, not from longer pauses. */
export const GAZE_SCAN_SLOWDOWN = 3
export const gazeProfile = (inCombat: boolean, night: boolean): { amp: number; dwellMin: number; dwellMax: number } =>
  inCombat ? { amp: 0.85, dwellMin: 0.35, dwellMax: 0.9 }
    : night ? { amp: 0.68, dwellMin: 0.6, dwellMax: 1.5 }
      : { amp: 0.52, dwellMin: 1.6, dwellMax: 3.4 }
export function gazeStep(g: GazeState, time: number, dt: number, inCombat: boolean, night: boolean, rand: () => number): GazeState {
  let { target, next } = g
  if (time >= next) {
    const p = gazeProfile(inCombat, night)
    target = (rand() * 2 - 1) * p.amp
    next = time + p.dwellMin + rand() * (p.dwellMax - p.dwellMin)
  }
  /* a saccade: most of the way there in a few frames, never instant */
  const offset = g.offset + (target - g.offset) * Math.min(1, dt * 11)
  return { offset, target, next }
}

/* =========================================================================
 * The viewmodel — what the character's own hands hold, in frame.
 * The weapon is whatever the ENGINE says is in hand (playerWeapon:
 * the same pick combat strikes with), so it tracks state honestly:
 * throw the knife and it is gone from the frame until the fight ends
 * and it is recovered; the heavy branch vanishes the blow it breaks.
 * The wooden shield rides in the off hand when — and only when — the
 * engine counts it as carried. The whole rig sways a beat behind the
 * gaze, the way a held thing lags a turning head.
 * ========================================================================= */
export function drawViewmodel(ctx: Ctx, W: number, H: number, kind: 'blade' | 'branch' | 'stick' | 'fists', shield: boolean, swayX: number, bobY: number) {
  if (shield) {
    /* the off hand, lower left: the shield's upper arc in frame */
    const sx = 6 + swayX * 0.6, sy = H - 44 + bobY
    rect(ctx, sx + 4, sy, 44, 4, '#4c3a2a')
    rect(ctx, sx, sy + 4, 52, 40, '#6d5138')
    rect(ctx, sx, sy + 4, 52, 3, '#7d5f42')
    for (const px of [12, 25, 38]) rect(ctx, sx + px, sy + 7, 1, 37, '#543e29')
    rect(ctx, sx + 20, sy + 16, 12, 12, '#8b8f96')
    rect(ctx, sx + 20, sy + 16, 12, 2, '#a9adb5'); rect(ctx, sx + 24, sy + 20, 4, 4, '#c3c7cd')
  }
  /* the weapon hand, lower right, entering from the corner */
  const gx = W - 74 + swayX, gy = H - 2 + bobY
  if (kind === 'fists') {
    /* a lowered empty hand — knuckles and a cuff, mostly out of frame */
    rect(ctx, gx + 16, gy - 12, 26, 14, '#355c78')
    rect(ctx, gx + 16, gy - 12, 26, 3, '#24425c')
    rect(ctx, gx + 6, gy - 20, 15, 11, '#e2ab7d')
    rect(ctx, gx + 6, gy - 20, 15, 3, '#c68c5c')
    for (const fx of [9, 13, 17]) rect(ctx, gx + fx, gy - 22, 3, 3, '#e2ab7d')
    return
  }
  /* forearm: a stepped diagonal from the corner up to the grip */
  poly(ctx, [[gx + 20, gy - 30], [gx + 34, gy - 26], [gx + 62, gy + 4], [gx + 44, gy + 8]], '#355c78')
  poly(ctx, [[gx + 20, gy - 30], [gx + 26, gy - 22], [gx + 50, gy + 6], [gx + 44, gy + 8]], '#24425c')
  /* the weapon itself, rising from the grip */
  if (kind === 'blade') {
    poly(ctx, [[gx + 12, gy - 78], [gx + 19, gy - 80], [gx + 24, gy - 40], [gx + 15, gy - 38]], '#c9ced6')
    poly(ctx, [[gx + 12, gy - 78], [gx + 15, gy - 76], [gx + 18, gy - 40], [gx + 15, gy - 38]], '#eef1f5')
    rect(ctx, gx + 16, gy - 74, 1, 30, '#9aa1ad')
    rect(ctx, gx + 11, gy - 40, 13, 3, '#8a6d3b')
    rect(ctx, gx + 14, gy - 37, 6, 11, '#5d4630')
    rect(ctx, gx + 14, gy - 28, 6, 2, '#4c3a2a')
  } else if (kind === 'branch') {
    poly(ctx, [[gx + 10, gy - 84], [gx + 22, gy - 86], [gx + 24, gy - 38], [gx + 14, gy - 36]], '#6d5138')
    poly(ctx, [[gx + 10, gy - 84], [gx + 15, gy - 85], [gx + 17, gy - 37], [gx + 14, gy - 36]], '#7d5f42')
    rect(ctx, gx + 17, gy - 66, 3, 3, '#543e29'); rect(ctx, gx + 13, gy - 50, 2, 2, '#543e29')
  } else {
    poly(ctx, [[gx + 13, gy - 82], [gx + 19, gy - 83], [gx + 22, gy - 38], [gx + 15, gy - 37]], '#7a5c3e')
    poly(ctx, [[gx + 13, gy - 82], [gx + 16, gy - 82], [gx + 18, gy - 38], [gx + 15, gy - 37]], '#8f6d49')
  }
  /* the gripping hand over the haft */
  rect(ctx, gx + 11, gy - 38, 13, 10, '#e2ab7d')
  rect(ctx, gx + 11, gy - 31, 13, 3, '#c68c5c')
  for (const fx of [13, 17, 21]) rect(ctx, gx + fx, gy - 40, 3, 4, '#e2ab7d')
}

/* The FP lens. The projection's focal length sets the field of view:
 * at 132px the 264-wide view spanned exactly 90°. Jacob asked for a
 * wider look, so the focal is now 100px — a ≈106° horizontal field —
 * broad enough to catch more of what's ahead at the edges.
 * No fisheye: it is the same pinhole projection with a shorter lens.
 *
 * THE DEPTH LAW IS CALIBRATED TO THE MAIN VIEW (Jacob: "the house on
 * my first person screen looks wayyyyy further than the middle").
 * Measured, he was right, and it was not close: FP shrank things by
 * a true pinhole falloff (2.7 / fwd) while the centre view's stage
 * law (mainFigureScale) barely shrinks with distance at all — size
 * there encodes scene depth. From the player's start, the shack
 * (4.8 units ahead) stood 92.5px tall in the middle view and 24.8px
 * in FP — 27% — and its feet sat 85.5px below the main view's
 * on-screen horizon against 30.8px in FP. Both cues said "much
 * farther away" in first person, and the gap widened with distance
 * (15% of the main view's size at 12 units).
 *
 * So FP's depth law is no longer a pinhole's: fpScale is a
 * reciprocal-with-offset fitted to mainFigureScale for an object
 * that many units ahead of the player's start (z = 3), and it
 * tracks the centre view within ±4% from 2 to 14 units out.
 * fpGroundY is fitted the same way to the main view's feet position
 * (stageFootY through the hero transform), within ±20% from 3 to
 * 12 units, exact at the shack's distance. The bearing math — and
 * with it the fast look-around and gaze feel Jacob praised — is
 * untouched: only how BIG things are and where their feet land
 * changed. The regression tests pin the agreement.
 *
 * RETAINED AS FITTED (close-camera round): MAIN_ZOOM has since risen
 * 1.5 → 1.9 → 2.5 and the centre view's figures moved to a compressed
 * depth scale (mainStageScale) — Jacob kept asking for the centre
 * camera closer — so the centre view now stands much closer than
 * the framing this law was fitted to. This law is deliberately NOT
 * re-fitted: the first-person view stays pixel-for-pixel what it was
 * (those rounds were scoped to the centre display), and the tests
 * pin fpScale/fpGroundY against the 1.5-era main law they were
 * calibrated to, as an invariance record. FP's own backdrop never
 * had the round-2 bug, either: its ridge crests all sit above
 * FP_HORIZON and every FP actor stands at fpGroundY, on the ground
 * side of that line — verified against Jacob's photo, where the FP
 * mountains sit mid-frame, which is where a standing person sees
 * distant ranges. */
export const FP_FOCAL = 100
export const fpHalfFov = (): number => Math.atan((SIDE_W / 2) / FP_FOCAL)
export const FP_HORIZON = 116
/** FP draw scale for a thing `fwd` units ahead — calibrated to the
 *  main view (see above): 45 / (fwd + 17), safety-clamped. */
export const fpScale = (fwd: number): number => Math.min(3.4, Math.max(0.1, 45 / (fwd + 17)))
/** FP ground line (the y of a thing's feet) `fwd` units ahead —
 *  calibrated to the main view the same way. */
export const fpGroundY = (fwd: number): number => FP_HORIZON + 500 / (fwd + 1.4)

export function FirstPersonView({ world, width = SIDE_W, expanded = false }: { world: GameState; width?: number; expanded?: boolean }) {
  const W = width, H = SIDE_H
  const unitW = expanded ? EXPANDED_UNIT_W : UNIT_W
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef(world)
  worldRef.current = world
  const facingRef = useRef(0) // radians; 0 = north (-z), + = toward east
  const gazeRef = useRef<GazeState>({ offset: 0, target: 0, next: 0 })
  const gazeClockRef = useRef(0) // the gaze's own clock — see the feed below
  const lastTRef = useRef(0)
  const lastPosRef = useRef<{ x: number; z: number } | null>(null)
  const fadeRef = useRef(1)
  const sceneRef = useRef(world.scene)
  const insideRef = useRef(false)

  useIntegerFit(wrapRef, canvasRef, W, H, unitW)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    let raf = 0
    let disposed = false
    const horizon = FP_HORIZON

    const draw = (t: number) => {
      const w = worldRef.current
      const hour = Number(w.time.slice(0, 2)) || 0
      const phase = DAY_PHASE(hour)
      const night = phase === 'night'
      const pal = palette(w.scene, hour)
      const interior = w.scene === 'lower-passage' || w.scene === 'deep-chamber'
      if (sceneRef.current !== w.scene) { sceneRef.current = w.scene; fadeRef.current = 1; lastPosRef.current = null }
      /* the shack door, again: entering or leaving fades like a
         scene change, though the engine's scene id does not move */
      const inShack = shackInterior(w)
      if (insideRef.current !== inShack) { insideRef.current = inShack; fadeRef.current = 1 }
      fadeRef.current = Math.max(0, fadeRef.current - 0.018 * ANIM_SPEED)
      /* animation time, like the diorama loops (see ANIM_SPEED):
         clouds, birds, the treeline eyes, the idle bob and the
         viewmodel sway all run 3× faster on this clock */
      const time = (t / 1000) * ANIM_SPEED

      /* facing follows the player's real movement, turning smoothly */
      const px = w.player.x, pz = w.player.z
      const last = lastPosRef.current
      if (last) {
        const dx = px - last.x, dz = pz - last.z
        if (Math.hypot(dx, dz) > 0.02) {
          const target = Math.atan2(dx, -dz)
          let diff = target - facingRef.current
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          facingRef.current += diff * animRate(0.12)
          lastPosRef.current = { x: px, z: pz }
        }
      } else lastPosRef.current = { x: px, z: pz }
      /* the nervous gaze: render facing = engine facing + gaze offset.
         The engine facing still turns only with real movement; the gaze
         is a camera layer over it that eases back to its target. */
      const dt = Math.min(0.05, Math.max(0.001, lastTRef.current ? (t - lastTRef.current) / 1000 : 0.016))
      lastTRef.current = t
      /* the gaze is the ONE exception to the global ×3 (Jacob's
         explicit carve-out): it runs on its own clock advanced by
         (dt · ANIM_SPEED) / GAZE_SCAN_SLOWDOWN — at ANIM_SPEED 3
         that is plain real time, exactly one third of the rate the
         ×3 round gave it. Saccades ease and dwells last on that
         clock; the sweep's width lives in gazeProfile. */
      const gazeDt = (dt * ANIM_SPEED) / GAZE_SCAN_SLOWDOWN
      gazeClockRef.current += gazeDt
      gazeRef.current = gazeStep(gazeRef.current, gazeClockRef.current, gazeDt, !!w.combat, night, Math.random)
      const gaze = gazeRef.current
      const a = facingRef.current + gaze.offset
      const fx = Math.sin(a), fz = -Math.cos(a) // forward
      const rx = Math.cos(a), rz = Math.sin(a)  // right

      /* project a world point: returns null when behind the eye */
      const project = (x: number, z: number) => {
        const dx = x - px, dz = z - pz
        const fwd = dx * fx + dz * fz
        if (fwd < 0.35) return null
        const right = dx * rx + dz * rz
        return {
          fwd,
          sx: W / 2 + (right / fwd) * FP_FOCAL,
          groundY: fpGroundY(fwd),
          scale: fpScale(fwd),
        }
      }

      /* -- the shack interior, from inside: the same room the
         diorama paints (paintShackRoom), seen from within. The gaze
         slides the room a few px — the walls are too close for the
         outdoor projection to mean anything — the held weapon still
         rides the frame, and nothing of the clearing is drawn:
         through the door is the only outside there is, and it is
         painted as light, not land. -- */
      if (inShack) {
        const look = -gaze.offset * 30
        paintShackRoom(ctx, W, H, {
          time, phase,
          parWall: look * 0.7, parMid: look, parFloor: look * 1.3,
          player: false,
        })
        drawViewmodel(ctx, W, H, playerWeapon(w).kind, w.player.inventory.includes('wooden shield'), (gaze.target - gaze.offset) * 30, Math.sin(time * 1.7) * 1.1)
        if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, W, H) }
        return
      }

      /* -- sky / wall -- */
      const grad = ctx.createLinearGradient(0, 0, 0, H)
      grad.addColorStop(0, pal.skyTop); grad.addColorStop(0.44, pal.skyLow); grad.addColorStop(0.45, pal.ground); grad.addColorStop(1, pal.groundDark)
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)
      if (!interior) {
        /* sky layers drift with the facing angle; their rates scale with
           the focal length so the sky turns at the same rate as the
           projected world (46 and 60 at the old 132px lens) */
        const drift = -a * 35
        if (night) {
          const rnd = seeded(7)
          for (let i = 0; i < 30; i++) rect(ctx, ((rnd() * (W + 90) + drift) % (W + 90) + W + 90) % (W + 90) - 45, rnd() * 70, 1, 1, 'rgba(230,225,200,0.7)')
          drawMoon(ctx, W / 2 - a * 45, 26, 6)
        } else if (phase === 'day') {
          rect(ctx, W / 2 - a * 45 - 8, 16, 15, 15, '#ffedb5')
          const rnd = seeded(13)
          for (let i = 0; i < 4; i++) {
            const bx = rnd() * (W + 60) - 30, cy = 12 + rnd() * 34
            const cx = ((bx + time * 2.2 + drift) % (W + 80) + W + 80) % (W + 80) - 40
            rect(ctx, cx, cy, 24, 3, 'rgba(250,248,238,0.8)'); rect(ctx, cx + 6, cy - 3, 13, 3, 'rgba(250,248,238,0.8)')
            rect(ctx, cx + 3, cy + 3, 18, 1, 'rgba(120,140,160,0.30)')
          }
        } else {
          rect(ctx, W / 2 - a * 45 - 7, 66, 13, 13, '#ffb37a')
        }
        poly(ctx, [[0, horizon], [48 + drift, 58], [110 + drift, 80], [168 + drift, 54], [226 + drift, 78], [W, 62], [W, horizon]], pal.farFar)
        const hz = ctx.createLinearGradient(0, horizon - 20, 0, horizon)
        hz.addColorStop(0, hexA(pal.skyLow, 0)); hz.addColorStop(1, hexA(pal.skyLow, 0.32))
        ctx.fillStyle = hz; ctx.fillRect(0, horizon - 20, W, 20)
        poly(ctx, [[0, horizon], [36 + drift, 74], [88 + drift, 94], [140 + drift, 68], [196 + drift, 92], [238 + drift, 76], [W, 96], [W, horizon]], pal.far)
        poly(ctx, [[0, horizon], [30 + drift, 92], [84 + drift, 100], [150 + drift, 86], [210 + drift, 102], [W, 90], [W, horizon]], pal.farSoft)
        if (phase === 'day' || phase === 'dusk') drawBirds(ctx, time, W, drift, 0.55)
        if (night && (w.scene === 'clearing' || w.scene === 'road')) {
          /* the treeline eyes, placed by bearing — visible only when the
             character is actually looking their way */
          const ea = nightEyesAlpha(time)
          if (ea > 0.01) {
            const ernd = seeded(900 + Math.floor(time / 23) * 17)
            const ang = ernd() * Math.PI * 2
            let rel = ang - a
            while (rel > Math.PI) rel -= Math.PI * 2
            while (rel < -Math.PI) rel += Math.PI * 2
            if (Math.abs(rel) < 0.95) {
              const esx = W / 2 + rel * 90, ey = horizon - 4
              ctx.fillStyle = `rgba(255,214,140,${(ea * 0.85).toFixed(3)})`
              ctx.fillRect(Math.round(esx - 3), Math.round(ey), 2, 2)
              ctx.fillRect(Math.round(esx + 2), Math.round(ey), 2, 2)
            }
          }
        }
      } else {
        rect(ctx, 0, 0, W, horizon + 26, '#241a10')
        const rnd = seeded(sceneSeed(w.scene))
        for (let i = 0; i < 90; i++) rect(ctx, rnd() * W, rnd() * (horizon + 20), 14 + rnd() * 22, 1, 'rgba(165,140,110,0.10)')
        for (let i = 0; i < 6; i++) { const cx = 24 + rnd() * (W - 48), cy = 24 + rnd() * 84; rect(ctx, cx, cy, 2, 9 + rnd() * 8, EMBER.base); rect(ctx, cx - 1, cy + 3, 4, 2, EMBER.bright) }
      }

      /* -- ground: perspective bands + world-anchored speckle -- */
      rect(ctx, 0, horizon, W, H - horizon, pal.ground)
      ctx.fillStyle = pal.groundDark
      for (const d of [14, 9, 6, 4, 2.8, 2, 1.4, 1]) {
        const y = fpGroundY(d)
        ctx.globalAlpha = 0.25; ctx.fillRect(0, Math.round(y), W, 1); ctx.globalAlpha = 1
      }
      {
        const R = 13
        /* broad tonal patches anchored to the world, so the perspective
           ground has worn earth in it instead of flat stripes */
        for (let gx = Math.floor(px / 3) - 5; gx <= Math.floor(px / 3) + 5; gx++) {
          for (let gz = Math.floor(pz / 3) - 5; gz <= Math.floor(pz / 3) + 5; gz++) {
            const hsh = seeded((gx * 31) ^ (gz * 57) ^ (sceneSeed(w.scene) >> 3))()
            if (hsh < 0.55) continue
            const p = project(gx * 3 + hsh * 2, gz * 3 + ((hsh * 5) % 1) * 2)
            if (!p || p.sx < -30 || p.sx > W + 30) continue
            ctx.fillStyle = hexA(hsh > 0.78 ? pal.groundLight : pal.groundDark, 0.16)
            ctx.beginPath(); ctx.ellipse(p.sx, p.groundY, 26 * p.scale, 4.5 * p.scale, 0, 0, Math.PI * 2); ctx.fill()
          }
        }
        for (let gx = Math.floor(px) - R; gx <= Math.floor(px) + R; gx++) {
          for (let gz = Math.floor(pz) - R; gz <= Math.floor(pz) + R; gz++) {
            const hsh = seeded((gx * 73856093) ^ (gz * 19349663) ^ sceneSeed(w.scene))()
            if (hsh < 0.45) continue
            const p = project(gx + hsh * 0.7, gz + ((hsh * 7) % 1) * 0.7)
            if (!p || p.sx < -4 || p.sx > W + 4) continue
            rect(ctx, p.sx, p.groundY - 1, Math.max(1, 3 * p.scale * 0.4), 1, hsh > 0.75 ? pal.groundLight : pal.groundDark)
          }
        }
      }

      /* -- things in the world, far to near -- */
      type FPItem = { fwd: number; draw: () => void }
      const items: FPItem[] = []
      const stampAt = (s: HTMLCanvasElement | null, x: number, z: number, name?: string, squashY = 1) => {
        const p = project(x, z)
        if (!p || !s) return
        const dw = s.width * p.scale, dh = s.height * p.scale * squashY
        if (p.sx + dw / 2 < -10 || p.sx - dw / 2 > W + 10) return
        items.push({
          fwd: p.fwd, draw: () => {
            ctx.drawImage(s, Math.round(p.sx - dw / 2), Math.round(p.groundY - dh + 3 * p.scale), Math.round(dw), Math.round(dh))
            if (name && p.fwd < 3) {
              ctx.font = '7px monospace'; ctx.textAlign = 'center'
              ctx.fillStyle = 'rgba(8,10,14,0.55)'; ctx.fillText(name.toUpperCase(), p.sx + 1, p.groundY - dh - 3)
              ctx.fillStyle = '#f0e6cf'; ctx.fillText(name.toUpperCase(), p.sx, p.groundY - dh - 4)
            }
          },
        })
      }

      if (w.scene === 'clearing' || w.scene === 'road') {
        stampAt(stamp(`shack-${night}`, 66, 48, c => drawShack(c, 33, 44, night)), SHACK_POS[0], SHACK_POS[1])
        for (const [tx, tz, ts] of TREES) stampAt(stamp(`tree-${night}-${ts}`, 48, 62, c => drawTree(c, 24, 58, ts, night)), tx, tz)
      }
      if (w.scene === 'quarry') {
        for (const [pxx, pzz, ph, pb] of PILLARS) stampAt(stamp(`pillar-${ph}-${pb}`, 36, ph + 12, c => drawPillar(c, 16, ph + 8, ph, pb)), pxx, pzz)
        stampAt(stamp('winch', 30, 32, c => drawWinch(c, 15, 28)), WINCH_POS[0], WINCH_POS[1])
        if (!w.flags.includes('found_blue_scarf') && !w.player.inventory.includes('blue scarf')) {
          const p = project(SCARF_POS[0], SCARF_POS[1])
          if (p) items.push({
            fwd: p.fwd, draw: () => {
              ctx.save(); ctx.translate(p.sx, p.groundY); ctx.scale(p.scale, p.scale); ctx.translate(-p.sx, -p.groundY)
              drawScarf(ctx, p.sx, p.groundY, 0)
              ctx.restore()
            },
          })
        }
      }
      if (w.scene === 'lower-passage') {
        const open = w.flags.includes('stone_door_open')
        stampAt(stamp(`door-${open}-${night}`, 44, 64, c => drawDoor(c, 22, 60, open, night)), DOOR_POS[0], DOOR_POS[1])
      }
      if (w.scene === 'deep-chamber') {
        const tablet = !w.flags.includes('found_ancient_tablet')
        stampAt(stamp(`altar-${tablet}`, 44, 30, c => drawAltar(c, 22, 26, tablet)), ALTAR_POS[0], ALTAR_POS[1])
      }

      for (const act of collectActors(w)) {
        if (act.kind === 'player') continue
        if (act.dead) {
          const kind = act.kind === 'dog' ? 'dog' : act.kind === 'boar' ? 'boar' : act.kind === 'bramble' ? 'bush' : 'person'
          stampAt(stamp(`corpse-${kind}`, 38, 26, c => drawCorpse(c, 19, 22, kind)), act.x, act.z)
          continue
        }
        if (!act.alive) continue
        const bob = Math.sin(time * 1.7 + act.x) * 0.6
        if (act.kind === 'bramble') stampAt(stamp('bramble', 44, 38, c => drawBramble(c, 22, 34, bob)), act.x, act.z, act.name)
        else if (act.kind === 'dog') { const pw = act.inCombat ? null : dogProwl(time); stampAt(stamp(`dog-${!!w.combat}-${pw?.flip ?? false}`, 34, 24, c => drawDog(c, 14, 20, 0, !!w.combat, 0, pw?.flip ?? false)), act.x + (pw?.dx ?? 0), act.z + (pw?.dz ?? 0), act.name) }
        else if (act.kind === 'boar') stampAt(stamp(`boar-${!!w.combat}`, 38, 26, c => drawBoar(c, 16, 22, 0, !!w.combat, 0)), act.x, act.z, act.name)
        else if (act.kind === 'mara') stampAt(stamp('mara', 36, 40, c => drawPerson(c, 17, 36, { base: '#76516d', shadow: '#553c4f', light: '#9a738e', trim: '#e8c77d', deep: '#46303e', skin: '#e2ab7d', skinShadow: '#c68c5c', hair: '#3a2938', hairLight: '#5d4356', head: 'hair', bob, walk: 0, lantern: true })), act.x, act.z, act.name, act.yielding ? 0.68 : 1)
        else if (act.kind === 'derren') stampAt(stamp('derren', 36, 40, c => drawPerson(c, 17, 36, { base: '#8b493b', shadow: '#653327', light: '#ab6250', trim: '#b18a56', deep: '#4e271e', skin: '#d69c72', skinShadow: '#b87f56', hair: '#626d75', head: 'hat', hat: '#5d4a33', beard: '#9aa0a6', broad: true, bob, walk: 0 })), act.x, act.z, act.name, act.yielding ? 0.68 : 1)
      }
      items.sort((m, n) => n.fwd - m.fwd).forEach(i => i.draw())

      /* -- the viewmodel: the character's own held weapon (and shield),
            swaying a beat behind the gaze like a real held thing -- */
      drawViewmodel(ctx, W, H, playerWeapon(w).kind, w.player.inventory.includes('wooden shield'), (gaze.target - gaze.offset) * 30, Math.sin(time * 1.7) * 1.1)

      /* -- grade, vignette, fade — same light as the diorama -- */
      if (pal.dark > 0) { ctx.fillStyle = `rgba(10,16,38,${pal.dark})`; ctx.fillRect(0, 0, W, H) }
      if (pal.warmAlpha > 0) { ctx.fillStyle = pal.warm; ctx.globalAlpha = pal.warmAlpha; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1 }
      if (night && !interior) {
        const g = ctx.createRadialGradient(W / 2, H - 6, 4, W / 2, H - 6, 120)
        g.addColorStop(0, 'rgba(255,196,110,0.16)'); g.addColorStop(1, 'rgba(255,196,110,0)')
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      }
      const v = ctx.createRadialGradient(W / 2, H / 2 - 10, 90, W / 2, H / 2, 240)
      v.addColorStop(0, 'rgba(8,8,14,0)'); v.addColorStop(1, 'rgba(8,8,14,0.36)')
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H)
      if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, W, H) }
    }

    const loop = (t: number) => { if (disposed) return; draw(t); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => { disposed = true; cancelAnimationFrame(raf) }
  }, [])

  return (
    <div className="scene-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} width={W} height={H} className="scene-canvas" aria-label={`${sceneName(world.scene)} — what your character sees`} />
    </div>
  )
}
