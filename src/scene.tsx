import { useEffect, useRef } from 'react'
import type { GameState } from './engine'

/**
 * The diorama renderer. One canvas, one composed shot per location.
 *
 * Rules it lives by (see docs/octopath-overhaul-design.md):
 *  - internal resolution is fixed at 480x270 and the canvas is displayed at
 *    the largest INTEGER scale that fits — pixels are never stretched;
 *  - three depth layers (backdrop / midground / blurred foreground) with
 *    gentle parallax — the HD-2D tilt-shift grammar;
 *  - the camera rests. Actors stand at their engine positions and walk
 *    (interpolated) when the engine moves them. Nothing drifts on its own;
 *  - light comes from the engine clock: dawn / day / dusk / night grading,
 *    lantern pools at night, the quarry lights as soft glows.
 */

export const VIEW_W = 480
export const VIEW_H = 270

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

/* ---- projection ---------------------------------------------------------
 * Engine space: x east, z south (larger z = nearer the viewer). The camera
 * follows the player only part-way, so the frame breathes instead of locking.
 */
const footY = (z: number) => 186 + (z + 2) * 6.4
const projX = (x: number, camX: number, par: number) => VIEW_W / 2 + (x - camX * par) * 27

function drawPerson(ctx: Ctx, x: number, foot: number, opts: {
  tunic: string; trim: string; skin: string; hair: string; bob: number; walk: number; lantern?: boolean; cap?: boolean
}) {
  const s = 1 // sprites are drawn at native pixel size; depth lives in placement, not scaling
  const y = foot + opts.bob
  // soft ground shadow
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 8, 2.4, 0, 0, Math.PI * 2); ctx.fill()
  const legSwing = opts.walk > 0 ? Math.round(Math.sin(opts.walk) * 2) : 0
  // legs / boots
  rect(ctx, x - 4, y - 7, 3, 6 + Math.max(0, legSwing) * 0, '#3a3230')
  rect(ctx, x - 4, y - 7 + Math.max(0, legSwing), 3, 7 - Math.max(0, legSwing), '#4a3f36')
  rect(ctx, x + 1, y - 7 + Math.max(0, -legSwing), 3, 7 - Math.max(0, -legSwing), '#4a3f36')
  rect(ctx, x - 4, y - 1 + Math.max(0, legSwing), 4, 2, '#2c2521')
  rect(ctx, x + 0, y - 1 + Math.max(0, -legSwing), 4, 2, '#2c2521')
  // tunic + belt + arms
  rect(ctx, x - 5 * s, y - 19, 10, 13, opts.tunic)
  rect(ctx, x - 5, y - 9, 10, 2, opts.trim)
  rect(ctx, x - 7, y - 18, 2, 9, opts.tunic)
  rect(ctx, x + 5, y - 18, 2, 9, opts.tunic)
  rect(ctx, x - 7, y - 10, 2, 2, opts.skin)
  rect(ctx, x + 5, y - 10, 2, 2, opts.skin)
  // head + hair/cap
  rect(ctx, x - 3, y - 26, 7, 7, opts.skin)
  if (opts.cap) { rect(ctx, x - 4, y - 28, 9, 3, opts.hair); rect(ctx, x - 4, y - 26, 9, 1, opts.hair) }
  else { rect(ctx, x - 3, y - 28, 7, 3, opts.hair); rect(ctx, x - 3, y - 25, 1, 4, opts.hair); rect(ctx, x + 3, y - 25, 1, 4, opts.hair) }
  if (opts.lantern) {
    rect(ctx, x + 7, y - 14, 1, 5, '#5a4632')
    rect(ctx, x + 5, y - 10, 5, 6, '#3d3227')
    rect(ctx, x + 6, y - 9, 3, 4, '#ffd98a')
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

function drawDog(ctx: Ctx, x: number, foot: number, bob: number, hostile: boolean) {
  ctx.fillStyle = 'rgba(10,14,10,0.28)'
  ctx.beginPath(); ctx.ellipse(x, foot + 2, 9, 2.2, 0, 0, Math.PI * 2); ctx.fill()
  const y = foot + bob
  rect(ctx, x - 8, y - 10, 15, 6, '#6e5a49')
  rect(ctx, x + 6, y - 13, 6, 5, '#77634f')
  rect(ctx, x + 10, y - 11, 3, 2, '#5a4636')
  rect(ctx, x + 7, y - 14, 2, 2, '#5a4636'); rect(ctx, x + 11, y - 14, 2, 2, '#5a4636')
  rect(ctx, x - 7, y - 4, 2, 4, '#5d4a3a'); rect(ctx, x + 4, y - 4, 2, 4, '#5d4a3a')
  rect(ctx, x - 11, y - 13, 3, 2, '#77634f')
  rect(ctx, x + 8, y - 11, 1, 1, hostile ? '#e0483e' : '#241d16')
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
  rect(ctx, x + 20, foot - 34, 3, 12, '#6e5136') // broken beam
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

type Actor = {
  id: string; kind: 'player' | 'mara' | 'derren' | 'bramble' | 'dog'
  x: number; z: number; name?: string; alive: boolean
}

type RenderActor = { x: number; z: number; walk: number; moving: boolean }

export default function SceneView({ world, interactive = false }: { world: GameState; interactive?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef(world)
  worldRef.current = world
  const actorsRef = useRef<Map<string, RenderActor>>(new Map())
  const fadeRef = useRef(1)
  const sceneRef = useRef(world.scene)
  const camRef = useRef({ x: world.player.x })

  /* Integer-scale the canvas to its frame. */
  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current
    if (!wrap || !canvas) return
    const fit = () => {
      const r = wrap.getBoundingClientRect()
      const scale = Math.max(1, Math.floor(Math.min(r.width / VIEW_W, r.height / VIEW_H)))
      canvas.style.width = `${VIEW_W * scale}px`
      canvas.style.height = `${VIEW_H * scale}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.imageSmoothingEnabled = false
    let raf = 0
    let disposed = false
    const fg = document.createElement('canvas')
    fg.width = VIEW_W; fg.height = VIEW_H
    const fgCtx = fg.getContext('2d')

    const draw = (t: number) => {
      const w = worldRef.current
      const hour = Number(w.time.slice(0, 2)) || 0
      const phase = DAY_PHASE(hour)
      const night = phase === 'night'
      const pal = palette(w.scene, hour)
      const interior = w.scene === 'lower-passage' || w.scene === 'deep-chamber'
      if (sceneRef.current !== w.scene) { sceneRef.current = w.scene; fadeRef.current = 1; actorsRef.current.clear() }
      fadeRef.current = Math.max(0, fadeRef.current - 0.018)
      camRef.current.x += (w.player.x * 0.45 - camRef.current.x) * 0.06
      const camX = camRef.current.x
      const time = t / 1000

      /* -- backdrop (parallax 0.25) -- */
      const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H)
      grad.addColorStop(0, pal.skyTop); grad.addColorStop(0.55, pal.skyLow); grad.addColorStop(0.56, pal.groundDark); grad.addColorStop(1, pal.groundDark)
      ctx.fillStyle = grad; ctx.fillRect(0, 0, VIEW_W, VIEW_H)
      const horizon = 118
      if (!interior) {
        // stars + moon / sun
        if (night) {
          const rnd = seeded(7)
          for (let i = 0; i < 42; i++) rect(ctx, rnd() * VIEW_W, rnd() * 78, 1, 1, 'rgba(230,225,200,0.7)')
          rect(ctx, 392, 22, 13, 13, '#e8dfc2'); rect(ctx, 388, 19, 6, 5, '#e8dfc2')
        } else if (phase === 'day') {
          rect(ctx, 388, 18, 15, 15, '#ffedb5'); rect(ctx, 384, 14, 8, 6, '#fff6d8')
          const rnd = seeded(11)
          for (let i = 0; i < 5; i++) { const cx = rnd() * 420 + 20, cy = 16 + rnd() * 42; rect(ctx, cx, cy, 30, 3, 'rgba(250,248,238,0.85)'); rect(ctx, cx + 7, cy - 3, 16, 3, 'rgba(250,248,238,0.85)') }
        } else {
          rect(ctx, phase === 'dawn' ? 60 : 386, 74, 13, 13, '#ffb37a'); rect(ctx, phase === 'dawn' ? 57 : 383, 71, 7, 5, '#ffc79a')
        }
        // far ridge + treeline
        const off = -camX * 27 * 0.25
        poly(ctx, [[0, horizon], [60 + off, 66], [128 + off, 92], [196 + off, 58], [268 + off, 90], [338 + off, 64], [408 + off, 94], [480, 72], [480, horizon]], pal.far)
        poly(ctx, [[0, horizon], [44 + off, 88], [110 + off, 102], [188 + off, 82], [262 + off, 104], [330 + off, 86], [404 + off, 100], [480, 88], [480, horizon]], pal.farSoft)
        if (w.scene === 'quarry') {
          poly(ctx, [[0, horizon], [0, 40], [52, 58], [66, horizon]], '#6b6359')
          poly(ctx, [[480, horizon], [480, 34], [424, 54], [408, horizon]], '#655d54')
        }
      } else {
        // interior: stone wall, crystal veins, arch of the way back
        rect(ctx, 0, 0, VIEW_W, horizon + 30, '#202839')
        const rnd = seeded(sceneSeed(w.scene))
        for (let i = 0; i < 130; i++) rect(ctx, rnd() * VIEW_W, rnd() * (horizon + 24), 14 + rnd() * 22, 1, 'rgba(120,135,165,0.10)')
        for (let i = 0; i < 7; i++) { const cx = 30 + rnd() * 420, cy = 26 + rnd() * 90; rect(ctx, cx, cy, 2, 9 + rnd() * 8, '#6fb3e8'); rect(ctx, cx - 1, cy + 3, 4, 2, '#a8d4f5') }
        poly(ctx, [[196, horizon + 26], [196, 52], [240, 34], [284, 52], [284, horizon + 26]], '#171e2c')
      }

      /* -- midground ground -- */
      rect(ctx, 0, horizon, VIEW_W, VIEW_H - horizon, pal.ground)
      {
        const rnd = seeded(sceneSeed(w.scene) + 3)
        for (let i = 0; i < 240; i++) {
          const gx = rnd() * VIEW_W, gy = horizon + 6 + rnd() * (VIEW_H - horizon - 10)
          rect(ctx, gx, gy, 2, 1, rnd() > 0.5 ? pal.groundLight : pal.groundDark)
        }
        if (w.scene === 'road' || w.scene === 'clearing') {
          poly(ctx, [[236 - camX * 27, VIEW_H], [252 - camX * 27, VIEW_H], [246 - camX * 27, horizon + 6], [240 - camX * 27, horizon + 6]], w.scene === 'road' ? '#a8895c' : '#8a7350')
          poly(ctx, [[240 - camX * 27, VIEW_H], [247 - camX * 27, VIEW_H], [244 - camX * 27, horizon + 6], [242 - camX * 27, horizon + 6]], w.scene === 'road' ? '#c2a06b' : '#9d835c')
        }
        if (w.scene === 'quarry') {
          ctx.fillStyle = 'rgba(30,26,22,0.20)'
          ctx.beginPath(); ctx.ellipse(240 - camX * 20, 196, 120, 26, 0, 0, Math.PI * 2); ctx.fill() // the pit
          ctx.fillStyle = 'rgba(0,0,0,0.18)'
          ctx.beginPath(); ctx.ellipse(240 - camX * 20, 196, 88, 17, 0, 0, Math.PI * 2); ctx.fill()
        }
      }

      /* -- collect actors -- */
      const actors: Actor[] = []
      for (const npc of w.npcs) {
        if (!(NPC_SCENES[npc.id] ?? []).includes(w.scene)) continue
        actors.push({
          id: npc.id, kind: npc.id === 'mara-venn' ? 'mara' : npc.id === 'derren-holt' ? 'derren' : 'bramble',
          x: npc.x, z: npc.z, name: npc.name, alive: npc.alive !== false,
        })
      }
      const dog = (w.creatures ?? []).find(c => c.id === 'quarry-dog')
      if (w.scene === 'quarry' && dog?.alive) actors.push({ id: 'quarry-dog', kind: 'dog', x: 3.4, z: -5.2, name: 'Feral dog', alive: true })
      if (w.combat) for (const opp of w.combat.opponents) {
        if (!actors.some(a => a.id === opp.id)) actors.push({ id: opp.id, kind: opp.kind === 'beast' ? 'dog' : opp.id === 'derren-holt' ? 'derren' : opp.id === 'mara-venn' ? 'mara' : 'derren', x: opp.x, z: opp.z, name: opp.name, alive: true })
      }
      actors.push({ id: 'player', kind: 'player', x: w.player.x, z: w.player.z, alive: true })

      /* interpolate actor render positions */
      const rendered = new Map<string, RenderActor>()
      for (const a of actors) {
        const prev = actorsRef.current.get(a.id)
        if (!prev) { rendered.set(a.id, { x: a.x, z: a.z, walk: 0, moving: false }); continue }
        const dx = a.x - prev.x, dz = a.z - prev.z
        const dist = Math.hypot(dx, dz)
        const moving = dist > 0.004
        const step = Math.min(dist, 0.045)
        const nx = moving ? prev.x + (dx / dist) * step : a.x
        const nz = moving ? prev.z + (dz / dist) * step : a.z
        rendered.set(a.id, { x: nx, z: nz, walk: moving ? prev.walk + 0.55 : 0, moving })
      }
      actorsRef.current = rendered

      /* -- props + actors in one y-sorted pass -- */
      type Drawable = { z: number; draw: () => void }
      const layers: Drawable[] = []
      const P = (x: number, z: number) => ({ sx: projX(x, camX, 1), fy: footY(z) })
      if (w.scene === 'clearing' || w.scene === 'road') {
        layers.push({ z: -1.8, draw: () => { const { sx, fy } = P(-4.1, -1.8); drawShack(ctx, sx, fy, night) } })
        const rnd = seeded(sceneSeed(w.scene) + 21)
        const trees: Array<[number, number, number]> = [[-9, -6, 1.1], [-7, 1, 1.25], [8.5, -7, 1.05], [10, 0, 1.3], [-11, -2, 0.95], [6.5, 3.5, 1.15], [-6, -9.5, 0.9], [11.5, -4, 1.0]]
        for (const [tx, tz, ts] of trees) layers.push({ z: tz, draw: () => { const { sx, fy } = P(tx, tz); drawTree(ctx, sx, fy, ts, night) } })
        for (let i = 0; i < 8; i++) { const gx = -12 + rnd() * 24, gz = -9 + rnd() * 13; layers.push({ z: gz, draw: () => { const { sx, fy } = P(gx, gz); rect(ctx, sx, fy - 3, 1, 3, pal.groundLight); rect(ctx, sx + 2, fy - 2, 1, 2, pal.groundLight) } }) }
      }
      if (w.scene === 'quarry') {
        const pillars: Array<[number, number, number, boolean]> = [[-7.5, -8.5, 52, true], [-3.5, -9.5, 66, false], [1.5, -9, 44, true], [6, -9.5, 58, false], [9.5, -8, 38, true]]
        for (const [px, pz, ph, pb] of pillars) layers.push({ z: pz, draw: () => { const { sx, fy } = P(px, pz); drawPillar(ctx, sx, fy, ph, pb) } })
        layers.push({ z: -2.5, draw: () => { const { sx, fy } = P(-2.8, -2.5); drawWinch(ctx, sx, fy) } })
        if (!w.flags.includes('found_blue_scarf') && !w.player.inventory.includes('blue scarf')) {
          layers.push({ z: -3.5, draw: () => { const { sx, fy } = P(1.4, -3.5); rect(ctx, sx - 4, fy - 2, 9, 3, '#3f6ea6'); rect(ctx, sx + 1, fy - 4, 4, 2, '#5484bd') } })
        }
        // the strange lights — soft drifting glows, brighter after dark
        for (let i = 0; i < 3; i++) {
          const lx = 240 + Math.sin(time * 0.24 + i * 2.1) * (60 + i * 34) - camX * 20
          const ly = 128 + Math.cos(time * 0.31 + i * 1.7) * 12 + i * 9
          const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, night ? 26 : 15)
          g.addColorStop(0, night ? 'rgba(150,200,255,0.85)' : 'rgba(150,200,255,0.4)')
          g.addColorStop(1, 'rgba(150,200,255,0)')
          ctx.fillStyle = g; ctx.fillRect(lx - 28, ly - 28, 56, 56)
          rect(ctx, lx - 1, ly - 1, 2, 2, '#cfe8ff')
        }
      }
      if (w.scene === 'lower-passage') {
        layers.push({ z: -10, draw: () => { const { sx, fy } = P(0, -10); rect(ctx, sx - 15, fy - 52, 30, 52, w.flags.includes('stone_door_open') ? '#2c3e57' : '#4c5462'); rect(ctx, sx - 15, fy - 52, 30, 3, '#39424f'); rect(ctx, sx - 2, fy - 34, 4, 4, '#7fb2e8'); rect(ctx, sx - 11, fy - 44, 2, 20, '#39424f'); rect(ctx, sx + 9, fy - 44, 2, 20, '#39424f') } })
      }
      if (w.scene === 'deep-chamber') {
        layers.push({ z: -5, draw: () => { const { sx, fy } = P(0, -5); rect(ctx, sx - 16, fy - 12, 32, 12, '#5d5d6a'); rect(ctx, sx - 20, fy - 15, 40, 4, '#6d6d7a'); rect(ctx, sx - 10, fy - 20, 20, 5, '#55555f'); if (!w.flags.includes('found_ancient_tablet')) { rect(ctx, sx - 4, fy - 24, 8, 4, '#8fa8c8'); rect(ctx, sx - 2, fy - 25, 4, 1, '#c8d8ee') } } })
      }

      for (const a of actors) {
        if (!a.alive && a.kind !== 'player') continue
        const r = rendered.get(a.id)!
        layers.push({
          z: r.z, draw: () => {
            const sx = projX(r.x, camX, 1), fy = footY(r.z)
            const bob = r.moving ? Math.abs(Math.sin(r.walk)) * -1.4 : Math.sin(time * 1.7 + r.x) * 0.6
            if (a.kind === 'bramble') drawBramble(ctx, sx, fy, bob)
            else if (a.kind === 'dog') drawDog(ctx, sx, fy, bob, !!w.combat)
            else if (a.kind === 'mara') drawPerson(ctx, sx, fy, { tunic: '#76516d', trim: '#e8c77d', skin: '#c99b7b', hair: '#493748', bob, walk: r.walk, lantern: true })
            else if (a.kind === 'derren') drawPerson(ctx, sx, fy, { tunic: '#8b493b', trim: '#b18a56', skin: '#c99b7b', hair: '#626d75', bob, walk: r.walk, cap: true })
            else drawPerson(ctx, sx, fy, { tunic: '#355c78', trim: '#b18a56', skin: '#c99b7b', hair: '#514238', bob, walk: r.walk })
            // name labels only for actors near the player — the frame stays quiet
            if (a.name && a.kind !== 'player' && Math.hypot(a.x - w.player.x, a.z - w.player.z) < 3.2) {
              ctx.font = '7px monospace'; ctx.textAlign = 'center'
              ctx.fillStyle = 'rgba(8,10,14,0.55)'; ctx.fillText(a.name.toUpperCase(), sx + 1, fy - 33)
              ctx.fillStyle = '#f0e6cf'; ctx.fillText(a.name.toUpperCase(), sx, fy - 34)
            }
          },
        })
      }
      layers.sort((a, b) => a.z - b.z).forEach(l => l.draw())

      /* -- lighting grade -- */
      if (pal.dark > 0) { ctx.fillStyle = `rgba(10,16,38,${pal.dark})`; ctx.fillRect(0, 0, VIEW_W, VIEW_H) }
      if (pal.warmAlpha > 0) { ctx.fillStyle = pal.warm; ctx.globalAlpha = pal.warmAlpha; ctx.fillRect(0, 0, VIEW_W, VIEW_H); ctx.globalAlpha = 1 }
      if (interior) {
        const g = ctx.createRadialGradient(240, 130, 10, 240, 150, 190)
        g.addColorStop(0, 'rgba(110,160,230,0.10)'); g.addColorStop(1, 'rgba(4,6,12,0.42)')
        ctx.fillStyle = g; ctx.fillRect(0, 0, VIEW_W, VIEW_H)
      }
      if (night && !interior) {
        // warm pools: the player's small light, and Mara's lantern when she is here
        const pool = (sx: number, fy: number, r: number, a: number) => {
          const g = ctx.createRadialGradient(sx, fy - 8, 2, sx, fy - 8, r)
          g.addColorStop(0, `rgba(255,196,110,${a})`); g.addColorStop(1, 'rgba(255,196,110,0)')
          ctx.fillStyle = g; ctx.fillRect(sx - r, fy - 8 - r, r * 2, r * 2)
        }
        const pr = rendered.get('player')
        if (pr) pool(projX(pr.x, camX, 1), footY(pr.z), 52, 0.20)
        const mr = rendered.get('mara-venn')
        if (mr) pool(projX(mr.x, camX, 1), footY(mr.z), 44, 0.26)
      }
      // vignette — always, gently
      const v = ctx.createRadialGradient(240, 128, 120, 240, 140, 300)
      v.addColorStop(0, 'rgba(8,8,14,0)'); v.addColorStop(1, 'rgba(8,8,14,0.34)')
      ctx.fillStyle = v; ctx.fillRect(0, 0, VIEW_W, VIEW_H)

      /* -- foreground (parallax 1.35, blurred) -- */
      if (fgCtx) {
        fgCtx.clearRect(0, 0, VIEW_W, VIEW_H)
        const rnd = seeded(sceneSeed(w.scene) + 99)
        fgCtx.fillStyle = interior ? '#10141f' : pal.groundDark
        for (let i = 0; i < 26; i++) {
          const gx = ((rnd() * VIEW_W - camX * 27 * 0.35) % (VIEW_W + 30) + VIEW_W + 30) % (VIEW_W + 30) - 15
          const gh = 8 + rnd() * 16
          if (interior) { fgCtx.fillRect(gx, VIEW_H - gh - 4, 10 + rnd() * 16, gh + 4) }
          else { fgCtx.beginPath(); fgCtx.moveTo(gx, VIEW_H); fgCtx.lineTo(gx + 3, VIEW_H - gh); fgCtx.lineTo(gx + 6, VIEW_H); fgCtx.fill() }
        }
        try { ctx.filter = 'blur(2px)' } catch { /* older engines: unblurred band is acceptable */ }
        ctx.drawImage(fg, 0, 6)
        try { ctx.filter = 'none' } catch { /* noop */ }
      }

      /* -- scene fade -- */
      if (fadeRef.current > 0) { ctx.fillStyle = `rgba(4,5,9,${fadeRef.current})`; ctx.fillRect(0, 0, VIEW_W, VIEW_H) }
    }

    const loop = (t: number) => { if (disposed) return; draw(t); if (interactive || true) raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => { disposed = true; cancelAnimationFrame(raf) }
  }, [interactive])

  return (
    <div className="scene-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} width={VIEW_W} height={VIEW_H} className="scene-canvas" aria-label={`${sceneName(world.scene)} — a quiet pixel diorama of where you stand`} />
    </div>
  )
}
