// @vitest-environment jsdom
/**
 * Regression test for Jacob's composition reports:
 *  - Round 1: "even right when i start the game im already standing
 *    on the mountains."
 *  - Round 2 (with a photo of his laptop, Day 9, 13:50, the
 *    Clearing): "the mountains are on the bottom, when they should
 *    be on the top… the character is standing on mountains, but
 *    should never be able."
 *
 * Round 1 clamped the ridge crests to the stage horizon and measured
 * the spawn view — and passed. Round 2 found why Jacob still saw
 * the bug: the backdrop was painted THROUGH the main camera's hero
 * transform, so the horizon's screen height was a function of the
 * player's depth — y≈84 at spawn, but y≈227 (84% of the frame) at
 * the world's far north edge (z=-12), where his save had him
 * standing. The ridge ranges are anchored to that horizon, so they
 * slid down the frame with it: measured on the shipped code at his
 * conditions, ridge paint filled the lower middle of the frame, its
 * base sat at the player's ankles, and the dog stood on the ridge
 * line. His photo is that render.
 *
 * The round-2 fix: the main view's backdrop is painted in SCREEN
 * space. The mountain ranges (ridgeHeightAt profiles) live in a
 * fixed band at the very top of the frame, bases on
 * MAIN_SKY_HORIZON, and the stage ground is re-anchored so its top
 * edge lands on that same line at every player position.
 *
 * This test mounts the REAL SceneView with a transform-tracking
 * canvas stub (jsdom has no 2d context) and measures DEVICE-space
 * paint. The rules it pins, at spawn and at the far north edge, by
 * day, dusk and night:
 *  - ridge paint NEVER goes below MAIN_SKY_HORIZON (+1px) — the
 *    mountains occupy only the top band, wherever the player stands;
 *  - the ground's top edge lands ON that line — below it is ground,
 *    all the way to the player's feet;
 *  - at spawn the band ends well above the player's head.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { MAIN_ANCHOR_Y, MAIN_SKY_HORIZON, mainFigureScale } from './scene'
import { createWorld } from './engine'
import type { GameState } from './engine'

type Painted = { style: string; kind: 'rect' | 'poly'; minX: number; minY: number; maxX: number; maxY: number }

const painted: Painted[] = []
const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()

function trackingCtx(canvas: HTMLCanvasElement) {
  let m = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  let path: Array<[number, number]> = []
  const apply = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const push = (style: unknown, pts: Array<[number, number]>, kind: 'rect' | 'poly') => {
    if (pts.length === 0) return
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    painted.push({ style: String(style), kind, minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) })
  }
  const grad = { addColorStop: () => { /* noop */ } }
  const ctx: Record<string, unknown> = {
    canvas, fillStyle: '#000', globalAlpha: 1, filter: 'none', font: '', textAlign: 'left',
    fillRect(x: number, y: number, w: number, h: number) {
      push(ctx.fillStyle, [apply(x, y), apply(x + w, y), apply(x, y + h), apply(x + w, y + h)], 'rect')
    },
    clearRect: () => { /* noop */ }, drawImage: () => { /* noop */ }, fillText: () => { /* noop */ },
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    beginPath: () => { path = [] },
    moveTo(x: number, y: number) { path.push(apply(x, y)) },
    lineTo(x: number, y: number) { path.push(apply(x, y)) },
    closePath: () => { /* noop */ },
    fill: () => { if (path.length > 1) push(ctx.fillStyle, path, 'poly') },
    ellipse(x: number, y: number, rx: number, ry: number) { path.push(apply(x - rx, y - ry), apply(x + rx, y + ry)) },
    save: () => { stack.push([...m]) },
    restore: () => { const p = stack.pop(); if (p) m = p },
    translate: (tx: number, ty: number) => { m = [m[0], m[1], m[2], m[3], m[4] + m[0] * tx + m[2] * ty, m[5] + m[1] * tx + m[3] * ty] },
    scale: (sx: number, sy: number) => { m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]] },
  }
  return ctx
}

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!ctxCache.has(this)) ctxCache.set(this, trackingCtx(this))
    return ctxCache.get(this)
  } as typeof HTMLCanvasElement.prototype.getContext
  ;(globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  }
})

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Render the main view for one world state; return the paint of the
 *  final settled frame. */
async function renderMain(world: GameState): Promise<Painted[]> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<SceneView world={world} variant="main" />) })
  await act(async () => { await sleep(250) })
  painted.length = 0
  await act(async () => { await sleep(90) })
  const frame = [...painted]
  await act(async () => { root.unmount() })
  host.remove()
  return frame
}

/* Ridge layer colours per phase, from palette() in scene.tsx. */
const RIDGE_COLORS: Record<string, string[]> = {
  day: ['#9dbfa9', '#6f9a8c', '#87ab97'],
  dusk: ['#8a6a80', '#5f5474', '#746482'],
  night: ['#2a3c5e', '#1e2c44', '#2c405f'],
}
const GROUND_DAY = '#64914c'

function expectBandAndGround(frame: Painted[], phase: keyof typeof RIDGE_COLORS) {
  const ridges = frame.filter(p => p.kind === 'poly' && RIDGE_COLORS[phase].includes(p.style))
  expect(ridges.length).toBeGreaterThanOrEqual(3) // farFar, far, farSoft, across the settled frames
  for (const r of ridges) {
    /* the mountains occupy ONLY the top band — at any player depth */
    expect(r.maxY, `ridge ${r.style} bottom vs the band line`).toBeLessThanOrEqual(MAIN_SKY_HORIZON + 1)
    expect(r.minY, `ridge ${r.style} top`).toBeGreaterThanOrEqual(-1)
  }
  /* and the ground starts exactly at the band's base line, so below
     the mountains is ground all the way to the player's feet */
  const ground = frame.filter(p => p.kind === 'rect' && p.style === GROUND_DAY && p.maxX - p.minX > 300)
  expect(ground.length).toBeGreaterThan(0)
  expect(Math.min(...ground.map(g => g.minY))).toBeCloseTo(MAIN_SKY_HORIZON, 0)
  return Math.max(...ridges.map(r => r.maxY))
}

describe('main camera: the mountains stay at the top of the frame (composition round 2)', () => {
  it('at spawn (clearing, midday — Jacob\u2019s photo conditions): band at the top, ground from the band line, band ends well above the player\u2019s head', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '13:50' // the photo's clock: midday, day phase
    const frame = await renderMain(world)
    const ridgeBottom = expectBandAndGround(frame, 'day')
    /* the player's head (30 native px over the anchor at the spawn
       figure scale) clears the ridge band by a wide margin — and the
       player himself is over 40% of the frame now */
    const headTop = MAIN_ANCHOR_Y - 30 * mainFigureScale(world.player.z)
    expect(ridgeBottom).toBeLessThan(headTop - 40)
    expect(30 * mainFigureScale(world.player.z)).toBeGreaterThanOrEqual(0.4 * 270)
  }, 20000)

  it('at the far north edge (z=-12, midday): the SAME band — this is the position in Jacob\u2019s photo, where the old framing put ridge paint at y\u2248227', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '13:50'
    world.player.z = -12 // the engine's own clamp: the farthest north a player can stand
    const frame = await renderMain(world)
    const ridgeBottom = expectBandAndGround(frame, 'day')
    /* the band's base is ~176px above the player's feet: nobody
       stands on a mountain, at the position where they used to */
    expect(ridgeBottom).toBeLessThan(MAIN_ANCHOR_Y - 150)
    /* and the far-edge player is still a presence, not a token */
    expect(30 * mainFigureScale(-12)).toBeGreaterThan(0.35 * 270)
  }, 20000)

  it('standing with Mara (z=-7.2, midday): band and ground hold', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '12:00'
    world.player.x = 1.5
    world.player.z = -7.2
    const frame = await renderMain(world)
    expectBandAndGround(frame, 'day')
  }, 20000)

  it('at spawn (dusk): band and ground hold in the dusk ranges', async () => {
    const world = createWorld('Ridge', 'Wanderer') // 18:00 → dusk
    const frame = await renderMain(world)
    expectBandAndGround(frame, 'dusk')
  }, 20000)

  it('at spawn (night): band and ground hold in the night ranges', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '23:00'
    const frame = await renderMain(world)
    expectBandAndGround(frame, 'night')
  }, 20000)

  it('on the road (midday): band and ground hold', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '12:00'
    world.scene = 'road'
    world.player.x = 0
    world.player.z = -2
    const frame = await renderMain(world)
    expectBandAndGround(frame, 'day')
  }, 20000)
})
