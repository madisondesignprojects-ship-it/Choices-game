import { useEffect, useRef } from 'react'
import type { GameState } from './engine'

/**
 * The three simulation viewports. All of them draw ONLY what the engine
 * state places in the world — same actors, same props, same clock.
 *
 *  - SceneView (main): the composed third-person diorama. The camera rests;
 *    actors stand at their engine positions.
 *  - SceneView (cine): the same diorama under a slow cinematic orbit. The
 *    PLAYER is the focal point 24/7 — the camera follows the player and
 *    the orbit sweeps the world's layers around them; it never wanders
 *    off on its own. It eases to a stop when a fight is active or an
 *    overlay is open, still framed on the player.
 *  - FirstPersonView: what the character sees, projected from the player's
 *    engine position and facing (facing is renderer view-state derived from
 *    the player's real movement; it is never written to the save).
 *
 * Every canvas has a fixed internal resolution and is displayed at the
 * largest INTEGER scale that fits its box, letterboxed. Pixels are never
 * stretched — fractional/non-uniform scaling was the old build's distortion
 * bug and it does not come back.
 */

export const VIEW_W = 480
export const VIEW_H = 270
export const SIDE_W = 264
export const SIDE_H = 270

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
  skyTop: string; skyLow: string; far: string; farSoft: string
  ground: string; groundDark: string; groundLight: string
  dark: number; warm: string; warmAlpha: number
}

const DAY_PHASE = (hour: number): 'night' | 'dawn' | 'day' | 'dusk' =>
  hour >= 21 || hour < 5 ? 'night' : hour < 8 ? 'dawn' : hour < 17 ? 'day' : hour < 21 ? 'dusk' : 'night'

function palette(scene: string, hour: number): Palette {
  const phase = DAY_PHASE(hour)
  const interior = scene === 'lower-passage' || scene === 'deep-chamber'
  if (interior) {
    return {
      skyTop: '#141a28', skyLow: '#232c40', far: '#1a2130', farSoft: '#2a3448',
      ground: '#4a4a55', groundDark: '#3a3a44', groundLight: '#5d5d6a',
      dark: 0.25, warm: '#7fb2e8', warmAlpha: 0.05,
    }
  }
  const sky: Record<string, [string, string]> = {
    night: ['#131c33', '#2b3a58'],
    dawn: ['#4a4468', '#c97e5d'],
    day: ['#6f9fd0', '#c4dcd2'],
    dusk: ['#463a5e', '#d98a52'],
  }
  const base: [string, string, string] = scene === 'quarry'
    ? ['#8d7d63', '#77684f', '#a08e6e']
    : ['#5d8a48', '#4c7539', '#74a758']
  return {
    skyTop: sky[phase][0], skyLow: sky[phase][1],
    far: phase === 'night' ? '#22314c' : '#5d7f8c',
    farSoft: phase === 'night' ? '#2c405f' : '#7d9a90',
    ground: base[0], groundDark: base[1], groundLight: base[2],
    dark: phase === 'night' ? 0.42 : phase === 'day' ? 0 : 0.14,
    warm: phase === 'dawn' || phase === 'dusk' ? '#ff9e57' : '#ffd9a0',
    warmAlpha: phase === 'dawn' || phase === 'dusk' ? 0.13 : 0,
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

/* ---- shared set dressing (single source of truth for both third-person
 *      and first-person views — if it isn't listed here, it isn't drawn) -- */
const TREES: Array<[number, number, number]> = [[-9, -6, 1.1], [-7, 1, 1.25], [8.5, -7, 1.05], [10, 0, 1.3], [-11, -2, 0.95], [6.5, 3.5, 1.15], [-6, -9.5, 0.9], [11.5, -4, 1.0]]
const PILLARS: Array<[number, number, number, boolean]> = [[-7.5, -8.5, 52, true], [-3.5, -9.5, 66, false], [1.5, -9, 44, true], [6, -9.5, 58, false], [9.5, -8, 38, true]]
const SHACK_POS: [number, number] = [-4.1, -1.8]
const WINCH_POS: [number, number] = [-2.8, -2.5]
const SCARF_POS: [number, number] = [1.4, -3.5]
const DOG_POS: [number, number] = [3.4, -5.2]
const DOOR_POS: [number, number] = [0, -10]
const ALTAR_POS: [number, number] = [0, -5]

function drawPerson(ctx: Ctx, x: number, foot: number, opts: {
  tunic: string; trim: string; skin: string; hair: string; bob: number; walk: number; lantern?: boolean; cap?: boolean
  look?: number; flicker?: number; sway?: number
}) {
  const y = foot + opts.bob
  const look = opts.look ?? 0
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 8, 2.4, 0, 0, Math.PI * 2); ctx.fill()
  const legSwing = opts.walk > 0 ? Math.round(Math.sin(opts.walk) * 2) : 0
  rect(ctx, x - 4, y - 7 + Math.max(0, legSwing), 3, 7 - Math.max(0, legSwing), '#4a3f36')
  rect(ctx, x + 1, y - 7 + Math.max(0, -legSwing), 3, 7 - Math.max(0, -legSwing), '#4a3f36')
  rect(ctx, x - 4, y - 1 + Math.max(0, legSwing), 4, 2, '#2c2521')
  rect(ctx, x + 0, y - 1 + Math.max(0, -legSwing), 4, 2, '#2c2521')
  rect(ctx, x - 5, y - 19, 10, 13, opts.tunic)
  rect(ctx, x - 5, y - 9, 10, 2, opts.trim)
  rect(ctx, x - 7, y - 18, 2, 9, opts.tunic)
  rect(ctx, x + 5, y - 18, 2, 9, opts.tunic)
  rect(ctx, x - 7, y - 10, 2, 2, opts.skin)
  rect(ctx, x + 5, y - 10, 2, 2, opts.skin)
  /* head: the hair/face features shift a pixel with `look` — a head turn */
  rect(ctx, x - 3, y - 26, 7, 7, opts.skin)
  if (opts.cap) { rect(ctx, x - 4 + look, y - 28, 9, 3, opts.hair); rect(ctx, x - 4 + look, y - 26, 9, 1, opts.hair) }
  else { rect(ctx, x - 3 + look, y - 28, 7, 3, opts.hair); rect(ctx, x - 3 + look, y - 25, 1, 4, opts.hair); rect(ctx, x + 3 + look, y - 25, 1, 4, opts.hair) }
  if (opts.lantern) {
    const lx = x + (opts.sway ?? 0)
    const fl = opts.flicker ?? 0.5
    rect(ctx, lx + 7, y - 14, 1, 5, '#5a4632')
    rect(ctx, lx + 5, y - 10, 5, 6, '#3d3227')
    rect(ctx, lx + 6, y - 9 - Math.round(fl), 3, 4 + Math.round(fl), fl > 0.72 ? '#ffe9b0' : '#ffd98a')
  }
}

function drawBramble(ctx: Ctx, x: number, foot: number, bob: number) {
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 11, 2.6, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  rect(ctx, x - 2, y - 4, 4, 4, '#5d4630')
  rect(ctx, x - 11, y - 16, 22, 13, '#2c5a34')
  rect(ctx, x - 8, y - 21, 16, 7, '#38693f')
  rect(ctx, x - 5, y - 25, 10, 5, '#47794a')
  rect(ctx, x - 9, y - 14, 4, 2, '#5d9159'); rect(ctx, x + 4, y - 19, 4, 2, '#5d9159'); rect(ctx, x - 1, y - 11, 3, 2, '#6aa563')
  rect(ctx, x - 4, y - 15, 2, 2, '#f3d88a'); rect(ctx, x + 3, y - 15, 2, 2, '#f3d88a')
}

function drawDog(ctx: Ctx, x: number, foot: number, bob: number, hostile: boolean, walk = 0, flip = false) {
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 9, 2.2, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  if (flip) { ctx.save(); ctx.translate(2 * x, 0); ctx.scale(-1, 1) }
  const sw = walk ? Math.round(Math.sin(walk) * 1.3) : 0
  rect(ctx, x - 8, y - 10, 15, 6, '#6e5a49')
  rect(ctx, x + 6, y - 13, 6, 5, '#77634f')
  rect(ctx, x + 10, y - 11, 3, 2, '#5a4636')
  rect(ctx, x + 7, y - 14, 2, 2, '#5a4636'); rect(ctx, x + 11, y - 14, 2, 2, '#5a4636')
  rect(ctx, x - 7 + sw, y - 4, 2, 4, '#5d4a3a'); rect(ctx, x + 4 - sw, y - 4, 2, 4, '#5d4a3a')
  rect(ctx, x - 11, y - 13 + (walk ? Math.round(Math.sin(walk) * 0.7) : 0), 3, 2, '#77634f')
  rect(ctx, x + 8, y - 11, 1, 1, hostile ? '#e0483e' : '#241d16')
  if (flip) ctx.restore()
}

function drawTree(ctx: Ctx, x: number, foot: number, s: number, dark: boolean) {
  rect(ctx, x - 1.5 * s, foot - 16 * s, 3 * s, 16 * s, '#4c3a2a')
  const c1 = dark ? '#1e3a2a' : '#2c5a34', c2 = dark ? '#275134' : '#38693f', c3 = dark ? '#31603c' : '#4c8148'
  poly(ctx, [[x - 11 * s, foot - 12 * s], [x, foot - 34 * s], [x + 11 * s, foot - 12 * s]], c1)
  poly(ctx, [[x - 8 * s, foot - 20 * s], [x, foot - 38 * s], [x + 8 * s, foot - 20 * s]], c2)
  poly(ctx, [[x - 5 * s, foot - 28 * s], [x, foot - 42 * s], [x + 5 * s, foot - 28 * s]], c3)
}

function drawShack(ctx: Ctx, x: number, foot: number, night: boolean) {
  ctx.fillStyle = 'rgba(10,14,10,0.25)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 30, 4, 0, 0, Math.PI * 2); ctx.fill()
  rect(ctx, x - 24, foot - 26, 48, 26, '#8a6a48')
  rect(ctx, x - 24, foot - 26, 48, 3, '#77572f')
  rect(ctx, x - 21, foot - 20, 3, 20, '#6e5136'); rect(ctx, x + 18, foot - 20, 3, 20, '#6e5136')
  poly(ctx, [[x - 29, foot - 25], [x, foot - 42], [x + 29, foot - 25], [x + 22, foot - 21], [x, foot - 35], [x - 22, foot - 21]], '#5d4034')
  poly(ctx, [[x - 23, foot - 25], [x, foot - 38], [x + 23, foot - 25], [x + 17, foot - 22], [x, foot - 32], [x - 17, foot - 22]], '#7a4a38')
  rect(ctx, x - 5, foot - 17, 10, 17, '#453325')
  rect(ctx, x + 10, foot - 19, 8, 7, night ? '#ffca7a' : '#5d7a80')
  rect(ctx, x + 20, foot - 34, 3, 12, '#6e5136')
}

function drawWinch(ctx: Ctx, x: number, foot: number) {
  rect(ctx, x - 2, foot - 22, 4, 22, '#5d4630')
  rect(ctx, x - 11, foot - 21, 22, 3, '#8a6a48')
  rect(ctx, x - 7, foot - 26, 14, 3, '#6e5136')
  rect(ctx, x + 6, foot - 19, 3, 7, '#5d4630'); rect(ctx, x + 4, foot - 13, 7, 3, '#77603f')
  rect(ctx, x - 4, foot - 6, 8, 3, '#4c3a2a')
}

function drawPillar(ctx: Ctx, x: number, foot: number, h: number, broken: boolean) {
  rect(ctx, x - 6, foot - h, 12, h, '#7d7468')
  rect(ctx, x - 6, foot - h, 3, h, '#8d8478'); rect(ctx, x + 3, foot - h, 3, h, '#6b6359')
  rect(ctx, x - 7, foot - h - 3, 14, 4, '#8d8478')
  if (broken) { rect(ctx, x + 8, foot - 4, 9, 4, '#776e62'); rect(ctx, x + 10, foot - 7, 5, 3, '#847b6e') }
  rect(ctx, x - 8, foot - 2, 16, 2, '#6b6359')
}

function drawDoor(ctx: Ctx, x: number, foot: number, open: boolean) {
  rect(ctx, x - 15, foot - 52, 30, 52, open ? '#2c3e57' : '#4c5462')
  rect(ctx, x - 15, foot - 52, 30, 3, '#39424f')
  rect(ctx, x - 2, foot - 34, 4, 4, '#7fb2e8')
  rect(ctx, x - 11, foot - 44, 2, 20, '#39424f'); rect(ctx, x + 9, foot - 44, 2, 20, '#39424f')
}

function drawAltar(ctx: Ctx, x: number, foot: number, tablet: boolean) {
  rect(ctx, x - 16, foot - 12, 32, 12, '#5d5d6a')
  rect(ctx, x - 20, foot - 15, 40, 4, '#6d6d7a')
  rect(ctx, x - 10, foot - 20, 20, 5, '#55555f')
  if (tablet) { rect(ctx, x - 4, foot - 24, 8, 4, '#8fa8c8'); rect(ctx, x - 2, foot - 25, 4, 1, '#c8d8ee') }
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
 *  be anything the player could reach, gone before it can be studied. */
function drawRidgeSilhouette(ctx: Ctx, time: number, W: number, camOff: number) {
  const cyc = time % 67
  if (cyc >= 24) return
  const p = cyc / 24
  const sx = -30 + p * (W + 60) + camOff
  const sy = 88 + Math.sin(p * Math.PI) * 5
  const lp = Math.round(Math.sin(time * 5.2) * 1)
  ctx.fillStyle = 'rgba(10,14,22,0.8)'
  ctx.fillRect(Math.round(sx - 8), Math.round(sy - 6), 15, 5)            // body
  ctx.fillRect(Math.round(sx + 6), Math.round(sy - 9), 5, 5)             // head/neck
  ctx.fillRect(Math.round(sx - 11), Math.round(sy - 8), 3, 3)            // tail
  ctx.fillRect(Math.round(sx - 6 + lp), Math.round(sy - 1), 2, 5)        // legs
  ctx.fillRect(Math.round(sx + 3 - lp), Math.round(sy - 1), 2, 5)
}

/* =========================================================================
 * Cinematic camera — the player is the focal point, 24/7.
 * The camera state is a single world-x that lerps onto the player's
 * RENDERED position every frame; the orbit never enters the camera state
 * at all — it is applied to the parallax layers and the breathing zoom,
 * so the world sweeps around a player who never leaves the follow point.
 * ========================================================================= */
export const CINE_FOLLOW_RATE = 0.09
export function cineCamStep(camX: number, playerX: number): number {
  return camX + (playerX - camX) * CINE_FOLLOW_RATE
}
/** Where the player lands on screen for a given camera state. With the
 *  cinematic follow this converges to exactly viewW / 2 and stays there. */
export function playerScreenX(viewW: number, playerX: number, camX: number): number {
  return viewW / 2 + (playerX - camX) * 27
}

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

type Actor = {
  id: string; kind: 'player' | 'mara' | 'derren' | 'bramble' | 'dog'
  x: number; z: number; name?: string; alive: boolean
}

/** Every actor the engine places in the current scene — shared by all views. */
function collectActors(w: GameState): Actor[] {
  const actors: Actor[] = []
  for (const npc of w.npcs) {
    if (!(NPC_SCENES[npc.id] ?? []).includes(w.scene)) continue
    actors.push({
      id: npc.id, kind: npc.id === 'mara-venn' ? 'mara' : npc.id === 'derren-holt' ? 'derren' : 'bramble',
      x: npc.x, z: npc.z, name: npc.name, alive: npc.alive !== false,
    })
  }
  const dog = (w.creatures ?? []).find(c => c.id === 'quarry-dog')
  if (w.scene === 'quarry' && dog?.alive) actors.push({ id: 'quarry-dog', kind: 'dog', x: DOG_POS[0], z: DOG_POS[1], name: 'Feral dog', alive: true })
  if (w.combat) for (const opp of w.combat.opponents) {
    if (!actors.some(a => a.id === opp.id)) actors.push({ id: opp.id, kind: opp.kind === 'beast' ? 'dog' : opp.id === 'derren-holt' ? 'derren' : opp.id === 'mara-venn' ? 'mara' : 'derren', x: opp.x, z: opp.z, name: opp.name, alive: true })
  }
  actors.push({ id: 'player', kind: 'player', x: w.player.x, z: w.player.z, alive: true })
  return actors
}

type RenderActor = { x: number; z: number; walk: number; moving: boolean }

/** Integer-scale a canvas inside its wrapper — the anti-distortion rule. */
function useIntegerFit(wrapRef: React.RefObject<HTMLDivElement | null>, canvasRef: React.RefObject<HTMLCanvasElement | null>, W: number, H: number) {
  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current
    if (!wrap || !canvas) return
    const fit = () => {
      const r = wrap.getBoundingClientRect()
      const scale = Math.max(1, Math.floor(Math.min(r.width / W, r.height / H)))
      canvas.style.width = `${W * scale}px`
      canvas.style.height = `${H * scale}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [wrapRef, canvasRef, W, H])
}

/* =========================================================================
 * SceneView — the diorama, as the main view or under the cinematic orbit.
 * ========================================================================= */
export default function SceneView({ world, interactive = false, variant = 'main', paused = false, width = VIEW_W, height = VIEW_H }: {
  world: GameState; interactive?: boolean; variant?: 'main' | 'cine'; paused?: boolean; width?: number; height?: number
}) {
  const W = width, H = height
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef(world)
  worldRef.current = world
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const actorsRef = useRef<Map<string, RenderActor>>(new Map())
  const fadeRef = useRef(1)
  const sceneRef = useRef(world.scene)
  const camRef = useRef({ x: world.player.x })
  const cineRef = useRef({ phase: 0, vel: 0 })
  const lastTRef = useRef(0)

  useIntegerFit(wrapRef, canvasRef, W, H)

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

    /* projection for this instance's internal resolution */
    const footY = (z: number) => 186 + (z + 2) * 6.4
    const projX = (x: number, camX: number, par: number) => W / 2 + (x - camX * par) * 27
    const X = (v: number) => v * (W / VIEW_W) // backdrop artwork was composed for 480 wide

    const draw = (t: number) => {
      const w = worldRef.current
      const hour = Number(w.time.slice(0, 2)) || 0
      const phase = DAY_PHASE(hour)
      const night = phase === 'night'
      const pal = palette(w.scene, hour)
      const interior = w.scene === 'lower-passage' || w.scene === 'deep-chamber'
      const sceneChanged = sceneRef.current !== w.scene
      if (sceneChanged) { sceneRef.current = w.scene; fadeRef.current = 1; actorsRef.current.clear() }
      fadeRef.current = Math.max(0, fadeRef.current - 0.018)
      const time = t / 1000
      const horizon = 118
      const dt = Math.min(0.05, Math.max(0.001, lastTRef.current ? (t - lastTRef.current) / 1000 : 0.016))
      lastTRef.current = t

      /* -- actors, interpolated toward their engine positions (delta-timed,
            so movement glides at the same speed on any display rate and an
            actor in transit visibly walks the whole way) -- */
      const actors = collectActors(w)
      const rendered = new Map<string, RenderActor>()
      for (const a of actors) {
        const prev = actorsRef.current.get(a.id)
        if (!prev) { rendered.set(a.id, { x: a.x, z: a.z, walk: 0, moving: false }); continue }
        const dx = a.x - prev.x, dz = a.z - prev.z
        const dist = Math.hypot(dx, dz)
        const moving = dist > 0.004
        const step = Math.min(dist, dt * 2.4)
        const nx = moving ? prev.x + (dx / dist) * step : a.x
        const nz = moving ? prev.z + (dz / dist) * step : a.z
        rendered.set(a.id, { x: nx, z: nz, walk: moving ? prev.walk + dt * 16 : 0, moving })
      }
      actorsRef.current = rendered
      const playerR = rendered.get('player') ?? { x: w.player.x, z: w.player.z, walk: 0, moving: false }

      /* cinematic orbit: phase advances only while unpaused, easing in/out.
         The orbit is NOT part of the camera position — it is applied to the
         parallax layers and the breathing zoom, below. */
      const cine = cineRef.current
      if (variant === 'cine') {
        cine.vel += ((pausedRef.current ? 0 : 1) - cine.vel) * 0.03
        cine.phase += cine.vel * 0.0021
      } else { cine.vel = 0; cine.phase = 0 }
      const orbitSway = variant === 'cine' ? Math.sin(cine.phase) : 0
      const zoom = variant === 'cine' ? 1 + 0.045 * Math.sin(cine.phase * 0.63 + 1.3) : 1

      /* camera: the cinematic view is glued to the player — its state lerps
         onto the player's rendered position every frame, so the player sits
         at the follow point (screen centre) 24/7 while the world sweeps
         around them. On a scene change the camera snaps behind the fade.
         The main view keeps its resting, loosely-tethered camera. */
      if (sceneChanged) camRef.current.x = variant === 'cine' ? playerR.x : w.player.x * 0.45
      else if (variant === 'cine') camRef.current.x = cineCamStep(camRef.current.x, playerR.x)
      else camRef.current.x += (w.player.x * 0.45 - camRef.current.x) * 0.06
      const camX = camRef.current.x

      ctx.save()
      if (zoom !== 1) {
        const px = projX(playerR.x, camX, 1), py = footY(playerR.z)
        ctx.translate(px, py); ctx.scale(zoom, zoom); ctx.translate(-px, -py)
      }

      /* -- backdrop (parallax 0.25) -- */
      let cloudPts: Array<[number, number]> = []
      const grad = ctx.createLinearGradient(0, 0, 0, H)
      grad.addColorStop(0, pal.skyTop); grad.addColorStop(0.55, pal.skyLow); grad.addColorStop(0.56, pal.groundDark); grad.addColorStop(1, pal.groundDark)
      ctx.fillStyle = grad; ctx.fillRect(-90, -70, W + 180, H + 140)
      if (!interior) {
        if (night) {
          const rnd = seeded(7)
          for (let i = 0; i < 42; i++) rect(ctx, rnd() * W, rnd() * 78, 1, 1, 'rgba(230,225,200,0.7)')
          rect(ctx, W - 88, 22, 13, 13, '#e8dfc2'); rect(ctx, W - 92, 19, 6, 5, '#e8dfc2')
        } else if (phase === 'day') {
          rect(ctx, W - 92, 18, 15, 15, '#ffedb5'); rect(ctx, W - 96, 14, 8, 6, '#fff6d8')
          const rnd = seeded(11)
          for (let i = 0; i < 5; i++) {
            const bx = rnd() * (W + 60) - 30, cy = 16 + rnd() * 42
            const cx = ((bx + time * 2.4) % (W + 90) + W + 90) % (W + 90) - 45
            cloudPts.push([cx, cy])
            rect(ctx, cx, cy, 30, 3, 'rgba(250,248,238,0.85)'); rect(ctx, cx + 7, cy - 3, 16, 3, 'rgba(250,248,238,0.85)')
          }
        } else {
          rect(ctx, phase === 'dawn' ? 60 : W - 94, 74, 13, 13, '#ffb37a'); rect(ctx, phase === 'dawn' ? 57 : W - 97, 71, 7, 5, '#ffc79a')
        }
        const off = -camX * 27 * 0.25 + orbitSway * 11
        poly(ctx, [[0, horizon], [X(60) + off, 66], [X(128) + off, 92], [X(196) + off, 58], [X(268) + off, 90], [X(338) + off, 64], [X(408) + off, 94], [W, 72], [W, horizon]], pal.far)
        poly(ctx, [[0, horizon], [X(44) + off, 88], [X(110) + off, 102], [X(188) + off, 82], [X(262) + off, 104], [X(330) + off, 86], [X(404) + off, 100], [W, 88], [W, horizon]], pal.farSoft)
        if (w.scene === 'quarry') {
          poly(ctx, [[0, horizon], [0, 40], [X(52), 58], [X(66), horizon]], '#6b6359')
          poly(ctx, [[W, horizon], [W, 34], [W - X(56), 54], [W - X(72), horizon]], '#655d54')
        }
        if (phase === 'day' || phase === 'dusk') drawBirds(ctx, time, W, -camX * 6)
        if (!night) drawRidgeSilhouette(ctx, time, W, off)
      } else {
        rect(ctx, 0, 0, W, horizon + 30, '#202839')
        const rnd = seeded(sceneSeed(w.scene))
        for (let i = 0; i < 130; i++) rect(ctx, rnd() * W, rnd() * (horizon + 24), 14 + rnd() * 22, 1, 'rgba(120,135,165,0.10)')
        for (let i = 0; i < 7; i++) { const cx = 30 + rnd() * (W - 60), cy = 26 + rnd() * 90; rect(ctx, cx, cy, 2, 9 + rnd() * 8, '#6fb3e8'); rect(ctx, cx - 1, cy + 3, 4, 2, '#a8d4f5') }
        poly(ctx, [[X(196), horizon + 26], [X(196), 52], [X(240), 34], [X(284), 52], [X(284), horizon + 26]], '#171e2c')
      }

      /* -- eyes in the dark treeline (ambience only — nothing lives there
            that the engine knows about; it is the night looking back) -- */
      if (night && !interior && (w.scene === 'clearing' || w.scene === 'road')) {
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

      /* -- midground ground -- */
      rect(ctx, 0, horizon, W, H - horizon, pal.ground)
      for (const [ccx] of cloudPts) {
        ctx.fillStyle = 'rgba(20,26,20,0.07)'
        ctx.beginPath(); ctx.ellipse(ccx + 30, 216, 54, 10, 0, 0, Math.PI * 2); ctx.fill()
      }
      {
        const rnd = seeded(sceneSeed(w.scene) + 3)
        for (let i = 0; i < 240; i++) {
          const gx = rnd() * W, gy = horizon + 6 + rnd() * (H - horizon - 10)
          rect(ctx, gx, gy, 2, 1, rnd() > 0.5 ? pal.groundLight : pal.groundDark)
        }
        if (w.scene === 'road' || w.scene === 'clearing') {
          poly(ctx, [[X(236) - camX * 27, H], [X(252) - camX * 27, H], [X(246) - camX * 27, horizon + 6], [X(240) - camX * 27, horizon + 6]], w.scene === 'road' ? '#a8895c' : '#8a7350')
          poly(ctx, [[X(240) - camX * 27, H], [X(247) - camX * 27, H], [X(244) - camX * 27, horizon + 6], [X(242) - camX * 27, horizon + 6]], w.scene === 'road' ? '#c2a06b' : '#9d835c')
        }
        if (w.scene === 'quarry') {
          ctx.fillStyle = 'rgba(30,26,22,0.20)'
          ctx.beginPath(); ctx.ellipse(W / 2 - camX * 20, 196, 120, 26, 0, 0, Math.PI * 2); ctx.fill()
          ctx.fillStyle = 'rgba(0,0,0,0.18)'
          ctx.beginPath(); ctx.ellipse(W / 2 - camX * 20, 196, 88, 17, 0, 0, Math.PI * 2); ctx.fill()
        }
      }

      /* -- props + actors in one y-sorted pass -- */
      type Drawable = { z: number; draw: () => void }
      const layers: Drawable[] = []
      const P = (x: number, z: number) => ({ sx: projX(x, camX, 1), fy: footY(z) })
      if (w.scene === 'clearing' || w.scene === 'road') {
        layers.push({ z: SHACK_POS[1], draw: () => { const { sx, fy } = P(SHACK_POS[0], SHACK_POS[1]); drawShack(ctx, sx, fy, night) } })
        const rnd = seeded(sceneSeed(w.scene) + 21)
        for (const [tx, tz, ts] of TREES) layers.push({ z: tz, draw: () => { const { sx, fy } = P(tx, tz); drawTree(ctx, sx, fy, ts, night) } })
        for (let i = 0; i < 8; i++) { const gx = -12 + rnd() * 24, gz = -9 + rnd() * 13; layers.push({ z: gz, draw: () => { const { sx, fy } = P(gx, gz); const sw = Math.round(Math.sin(time * 1.9 + gx * 1.7 + gz) * 1); rect(ctx, sx, fy - 2, 1, 2, pal.groundLight); rect(ctx, sx + sw, fy - 4, 1, 2, pal.groundLight); rect(ctx, sx + 2, fy - 1, 1, 1, pal.groundLight); rect(ctx, sx + 3 + sw, fy - 3, 1, 2, pal.groundLight) } }) }
      }
      if (w.scene === 'quarry') {
        for (const [px, pz, ph, pb] of PILLARS) layers.push({ z: pz, draw: () => { const { sx, fy } = P(px, pz); drawPillar(ctx, sx, fy, ph, pb) } })
        layers.push({ z: WINCH_POS[1], draw: () => { const { sx, fy } = P(WINCH_POS[0], WINCH_POS[1]); drawWinch(ctx, sx, fy) } })
        if (!w.flags.includes('found_blue_scarf') && !w.player.inventory.includes('blue scarf')) {
          layers.push({ z: SCARF_POS[1], draw: () => { const { sx, fy } = P(SCARF_POS[0], SCARF_POS[1]); rect(ctx, sx - 4, fy - 2, 9, 3, '#3f6ea6'); rect(ctx, sx + 1, fy - 4, 4, 2, '#5484bd') } })
        }
        for (let i = 0; i < 3; i++) {
          const lx = W / 2 + Math.sin(time * 0.24 + i * 2.1) * (60 + i * 34) - camX * 20
          const ly = 128 + Math.cos(time * 0.31 + i * 1.7) * 12 + i * 9
          const pulse = 0.72 + 0.28 * Math.sin(time * 1.25 + i * 2.4)
          const rr = (night ? 26 : 15) * (1 + 0.16 * Math.sin(time * 0.9 + i * 1.9))
          const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, rr)
          g.addColorStop(0, night ? `rgba(150,200,255,${(0.85 * pulse).toFixed(3)})` : `rgba(150,200,255,${(0.4 * pulse).toFixed(3)})`)
          g.addColorStop(1, 'rgba(150,200,255,0)')
          ctx.fillStyle = g; ctx.fillRect(lx - rr, ly - rr, rr * 2, rr * 2)
          rect(ctx, lx - 1, ly - 1, 2, 2, '#cfe8ff')
        }
      }
      if (w.scene === 'lower-passage') {
        layers.push({ z: DOOR_POS[1], draw: () => { const { sx, fy } = P(DOOR_POS[0], DOOR_POS[1]); drawDoor(ctx, sx, fy, w.flags.includes('stone_door_open')) } })
      }
      if (w.scene === 'deep-chamber') {
        layers.push({ z: ALTAR_POS[1], draw: () => { const { sx, fy } = P(ALTAR_POS[0], ALTAR_POS[1]); drawAltar(ctx, sx, fy, !w.flags.includes('found_ancient_tablet')) } })
      }

      for (const a of actors) {
        if (!a.alive && a.kind !== 'player') continue
        const r = rendered.get(a.id)!
        const pw = a.kind === 'dog' ? dogProwl(time) : null
        const az = pw ? r.z + pw.dz : r.z
        layers.push({
          z: az, draw: () => {
            const ax = pw ? r.x + pw.dx : r.x
            const sx = projX(ax, camX, 1), fy = footY(az)
            const ph = hashStr(a.id)
            /* breathing with variation, not a metronome */
            const bob = r.moving ? Math.abs(Math.sin(r.walk)) * -1.4 : Math.sin(time * 1.7 + ph) * 0.55 + Math.sin(time * 0.43 + ph * 1.7) * 0.3
            /* business idles: heads turn to scan, Mara's lantern sways and
               its flame gutters — sprite-level life only, no new facts */
            const look = (a.kind === 'mara' || a.kind === 'derren') ? [-1, 0, 1, 0][Math.floor(time / 2.6 + ph) % 4] : 0
            const flick = 0.5 + 0.32 * Math.sin(time * 12.7 + ph) + 0.18 * Math.sin(time * 23.3 + ph * 2)
            const sway = Math.round(Math.sin(time * 1.4 + ph) * 0.8)
            if (a.kind === 'bramble') drawBramble(ctx, sx, fy, bob)
            else if (pw) drawDog(ctx, sx, fy, pw.moving ? Math.abs(Math.sin(pw.walk)) * -1.2 : bob, !!w.combat, pw.moving ? pw.walk : 0, pw.flip)
            else if (a.kind === 'mara') drawPerson(ctx, sx, fy, { tunic: '#76516d', trim: '#e8c77d', skin: '#c99b7b', hair: '#493748', bob, walk: r.walk, lantern: true, look, flicker: flick, sway })
            else if (a.kind === 'derren') drawPerson(ctx, sx, fy, { tunic: '#8b493b', trim: '#b18a56', skin: '#c99b7b', hair: '#626d75', bob, walk: r.walk, cap: true, look })
            else drawPerson(ctx, sx, fy, { tunic: '#355c78', trim: '#b18a56', skin: '#c99b7b', hair: '#514238', bob, walk: r.walk })
            if (a.name && a.kind !== 'player' && Math.hypot(a.x - w.player.x, a.z - w.player.z) < 3.2) {
              ctx.font = '7px monospace'; ctx.textAlign = 'center'
              ctx.fillStyle = 'rgba(8,10,14,0.55)'; ctx.fillText(a.name.toUpperCase(), sx + 1, fy - 33)
              ctx.fillStyle = '#f0e6cf'; ctx.fillText(a.name.toUpperCase(), sx, fy - 34)
            }
          },
        })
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
        g.addColorStop(0, 'rgba(110,160,230,0.10)'); g.addColorStop(1, 'rgba(4,6,12,0.42)')
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      }
      if (night && !interior) {
        const pool = (sx: number, fy: number, r: number, a: number) => {
          const g = ctx.createRadialGradient(sx, fy - 8, 2, sx, fy - 8, r)
          g.addColorStop(0, `rgba(255,196,110,${a})`); g.addColorStop(1, 'rgba(255,196,110,0)')
          ctx.fillStyle = g; ctx.fillRect(sx - r, fy - 8 - r, r * 2, r * 2)
        }
        const pr = rendered.get('player')
        if (pr) pool(projX(pr.x, camX, 1), footY(pr.z), 52, 0.20)
        const mr = rendered.get('mara-venn')
        if (mr) pool(projX(mr.x, camX, 1), footY(mr.z), 44, 0.26 * (0.86 + 0.14 * Math.sin(time * 12.7) + 0.06 * Math.sin(time * 23.3)))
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
          const gx = ((rnd() * W - camX * 27 * 0.35) % (W + 30) + W + 30) % (W + 30) - 15
          const gh = 8 + rnd() * 16
          if (interior) { fgCtx.fillRect(gx, H - gh - 4, 10 + rnd() * 16, gh + 4) }
          else { fgCtx.beginPath(); fgCtx.moveTo(gx, H); fgCtx.lineTo(gx + 3, H - gh); fgCtx.lineTo(gx + 6, H); fgCtx.fill() }
        }
        try { ctx.filter = 'blur(2px)' } catch { /* older engines: unblurred band is acceptable */ }
        ctx.drawImage(fg, variant === 'cine' ? Math.round(orbitSway * -9) : 0, 6)
        try { ctx.filter = 'none' } catch { /* noop */ }
      }

      /* -- scene fade -- */
      if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, W, H) }
    }

    const loop = (t: number) => { if (disposed) return; draw(t); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => { disposed = true; cancelAnimationFrame(raf) }
  }, [interactive, variant, W, H])

  return (
    <div className="scene-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} width={W} height={H} className="scene-canvas" aria-label={`${sceneName(world.scene)} — a quiet pixel diorama of where you stand`} />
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

export function FirstPersonView({ world }: { world: GameState }) {
  const W = SIDE_W, H = SIDE_H
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef(world)
  worldRef.current = world
  const facingRef = useRef(0) // radians; 0 = north (-z), + = toward east
  const lastPosRef = useRef<{ x: number; z: number } | null>(null)
  const fadeRef = useRef(1)
  const sceneRef = useRef(world.scene)

  useIntegerFit(wrapRef, canvasRef, W, H)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    let raf = 0
    let disposed = false
    const horizon = 116

    const draw = (t: number) => {
      const w = worldRef.current
      const hour = Number(w.time.slice(0, 2)) || 0
      const phase = DAY_PHASE(hour)
      const night = phase === 'night'
      const pal = palette(w.scene, hour)
      const interior = w.scene === 'lower-passage' || w.scene === 'deep-chamber'
      if (sceneRef.current !== w.scene) { sceneRef.current = w.scene; fadeRef.current = 1; lastPosRef.current = null }
      fadeRef.current = Math.max(0, fadeRef.current - 0.018)
      const time = t / 1000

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
          facingRef.current += diff * 0.12
          lastPosRef.current = { x: px, z: pz }
        }
      } else lastPosRef.current = { x: px, z: pz }
      const a = facingRef.current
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
          sx: W / 2 + (right / fwd) * 132,
          groundY: horizon + 148 / fwd,
          scale: Math.min(3.4, Math.max(0.1, 2.7 / fwd)),
        }
      }

      /* -- sky / wall -- */
      const grad = ctx.createLinearGradient(0, 0, 0, H)
      grad.addColorStop(0, pal.skyTop); grad.addColorStop(0.44, pal.skyLow); grad.addColorStop(0.45, pal.ground); grad.addColorStop(1, pal.groundDark)
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)
      if (!interior) {
        const drift = -a * 46
        if (night) {
          const rnd = seeded(7)
          for (let i = 0; i < 30; i++) rect(ctx, ((rnd() * (W + 90) + drift) % (W + 90) + W + 90) % (W + 90) - 45, rnd() * 70, 1, 1, 'rgba(230,225,200,0.7)')
          rect(ctx, W / 2 - a * 60 - 7, 20, 13, 13, '#e8dfc2')
        } else if (phase === 'day') {
          rect(ctx, W / 2 - a * 60 - 8, 16, 15, 15, '#ffedb5')
          const rnd = seeded(13)
          for (let i = 0; i < 4; i++) {
            const bx = rnd() * (W + 60) - 30, cy = 12 + rnd() * 34
            const cx = ((bx + time * 2.2 + drift) % (W + 80) + W + 80) % (W + 80) - 40
            rect(ctx, cx, cy, 24, 3, 'rgba(250,248,238,0.8)'); rect(ctx, cx + 6, cy - 3, 13, 3, 'rgba(250,248,238,0.8)')
          }
        } else {
          rect(ctx, W / 2 - a * 60 - 7, 66, 13, 13, '#ffb37a')
        }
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
            if (Math.abs(rel) < 1.05) {
              const esx = W / 2 + rel * 118, ey = horizon - 4
              ctx.fillStyle = `rgba(255,214,140,${(ea * 0.85).toFixed(3)})`
              ctx.fillRect(Math.round(esx - 3), Math.round(ey), 2, 2)
              ctx.fillRect(Math.round(esx + 2), Math.round(ey), 2, 2)
            }
          }
        }
      } else {
        rect(ctx, 0, 0, W, horizon + 26, '#202839')
        const rnd = seeded(sceneSeed(w.scene))
        for (let i = 0; i < 90; i++) rect(ctx, rnd() * W, rnd() * (horizon + 20), 14 + rnd() * 22, 1, 'rgba(120,135,165,0.10)')
        for (let i = 0; i < 6; i++) { const cx = 24 + rnd() * (W - 48), cy = 24 + rnd() * 84; rect(ctx, cx, cy, 2, 9 + rnd() * 8, '#6fb3e8'); rect(ctx, cx - 1, cy + 3, 4, 2, '#a8d4f5') }
      }

      /* -- ground: perspective bands + world-anchored speckle -- */
      rect(ctx, 0, horizon, W, H - horizon, pal.ground)
      ctx.fillStyle = pal.groundDark
      for (const d of [14, 9, 6, 4, 2.8, 2, 1.4, 1]) {
        const y = horizon + 148 / d
        ctx.globalAlpha = 0.25; ctx.fillRect(0, Math.round(y), W, 1); ctx.globalAlpha = 1
      }
      {
        const R = 13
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
      const stampAt = (s: HTMLCanvasElement | null, x: number, z: number, name?: string) => {
        const p = project(x, z)
        if (!p || !s) return
        const dw = s.width * p.scale, dh = s.height * p.scale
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
        for (const [pxx, pzz, ph, pb] of PILLARS) stampAt(stamp(`pillar-${ph}-${pb}`, 30, ph + 10, c => drawPillar(c, 14, ph + 6, ph, pb)), pxx, pzz)
        stampAt(stamp('winch', 30, 32, c => drawWinch(c, 15, 28)), WINCH_POS[0], WINCH_POS[1])
        if (!w.flags.includes('found_blue_scarf') && !w.player.inventory.includes('blue scarf')) {
          const p = project(SCARF_POS[0], SCARF_POS[1])
          if (p) items.push({ fwd: p.fwd, draw: () => { rect(ctx, p.sx - 4 * p.scale, p.groundY - 2 * p.scale, 9 * p.scale, 3 * p.scale, '#3f6ea6'); rect(ctx, p.sx + 1 * p.scale, p.groundY - 4 * p.scale, 4 * p.scale, 2 * p.scale, '#5484bd') } })
        }
      }
      if (w.scene === 'lower-passage') {
        const open = w.flags.includes('stone_door_open')
        stampAt(stamp(`door-${open}`, 36, 58, c => drawDoor(c, 18, 54, open)), DOOR_POS[0], DOOR_POS[1])
      }
      if (w.scene === 'deep-chamber') {
        const tablet = !w.flags.includes('found_ancient_tablet')
        stampAt(stamp(`altar-${tablet}`, 44, 30, c => drawAltar(c, 22, 26, tablet)), ALTAR_POS[0], ALTAR_POS[1])
      }

      for (const act of collectActors(w)) {
        if (act.kind === 'player' || !act.alive) continue
        const bob = Math.sin(time * 1.7 + act.x) * 0.6
        if (act.kind === 'bramble') stampAt(stamp('bramble', 30, 32, c => drawBramble(c, 15, 28, bob)), act.x, act.z, act.name)
        else if (act.kind === 'dog') { const pw = dogProwl(time); stampAt(stamp(`dog-${!!w.combat}-${pw.flip}`, 30, 22, c => drawDog(c, 14, 18, 0, !!w.combat, 0, pw.flip)), act.x + pw.dx, act.z + pw.dz, act.name) }
        else if (act.kind === 'mara') stampAt(stamp('mara', 24, 38, c => drawPerson(c, 12, 34, { tunic: '#76516d', trim: '#e8c77d', skin: '#c99b7b', hair: '#493748', bob, walk: 0, lantern: true })), act.x, act.z, act.name)
        else if (act.kind === 'derren') stampAt(stamp('derren', 24, 38, c => drawPerson(c, 12, 34, { tunic: '#8b493b', trim: '#b18a56', skin: '#c99b7b', hair: '#626d75', bob, walk: 0, cap: true })), act.x, act.z, act.name)
      }
      items.sort((m, n) => n.fwd - m.fwd).forEach(i => i.draw())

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
