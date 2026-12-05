// @vitest-environment jsdom
/**
 * Regression test for Jacob's spawn report: "even right when i start
 * the game im already standing on the mountains."
 *
 * Root cause, measured with this same harness before the fix: the
 * near-treeline ridge layer (pal.farSoft) was drawn with crest points
 * 4–8px BELOW the horizon line, so mountain silhouette was painted
 * into the ground band; in the main camera's hero framing that dip
 * magnified to ~12px of ridge below the horizon at spawn (device
 * y 116.5..128.5 against a horizon line at 116.5), and the whole
 * composition — horizon at 43% of the frame, ranges filling the top
 * ~40% — read as a backdrop wall the player stood against.
 *
 * The fix (close-camera round): every ridge crest point sits at or
 * above the horizon, and MAIN_ZOOM 1.5 → 1.9 raised the main view's
 * horizon (y 116.5 → ≈84 at spawn) and grew the player (~74px →
 * ~94px, about a third of the frame).
 *
 * This test mounts the REAL SceneView with a transform-tracking
 * canvas stub (jsdom has no 2d context) and measures DEVICE-space
 * paint: where the ridge polygons actually land on screen versus the
 * horizon line the same transform gives, at spawn and at walked
 * positions. The rule it pins: ridge/backdrop silhouettes never
 * paint below the horizon line in the main view, and at spawn the
 * ridge band ends well above the player's head.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { MAIN_ANCHOR_Y, MAIN_ZOOM, mainFigureScale, stageFootY, STAGE_HORIZON } from './scene'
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
}
const GROUND_DAY = '#64914c'

/** The horizon line's device y under the hero transform, for a player
 *  standing at playerZ — the same closed form mainProject encodes. */
const horizonOnScreen = (playerZ: number) => MAIN_ANCHOR_Y + (STAGE_HORIZON - stageFootY(playerZ)) * MAIN_ZOOM

describe('main camera: the ridges stay in the distance (close-camera round)', () => {
  it('at spawn (clearing, dusk): no ridge paint below the horizon, and the band ends well above the player\u2019s head', async () => {
    const world = createWorld('Ridge', 'Wanderer') // spawn (0, 3), 18:00 → dusk
    const frame = await renderMain(world)
    const horizon = horizonOnScreen(world.player.z)
    expect(horizon).toBeCloseTo(84.1, 1) // was 116.5 at MAIN_ZOOM 1.5 — "much higher"
    const ridges = frame.filter(p => p.kind === 'poly' && RIDGE_COLORS.dusk.includes(p.style))
    expect(ridges.length).toBeGreaterThanOrEqual(3) // farFar, far, farSoft, across the settled frames
    for (const r of ridges) {
      expect(r.maxY, `ridge ${r.style} bottom vs horizon`).toBeLessThanOrEqual(horizon + 1)
    }
    /* the player's head (30 native px over the anchor at the spawn
       figure scale) clears the ridge band by a wide margin of open
       ground and sky — nobody is standing on any mountains */
    const headTop = MAIN_ANCHOR_Y - 30 * mainFigureScale(world.player.z)
    const ridgeBottom = Math.max(...ridges.map(r => r.maxY))
    expect(ridgeBottom).toBeLessThan(headTop - 40)
    /* and the ground really does start at that horizon line */
    const ground = frame.filter(p => p.kind === 'rect' && p.style === GROUND_DAY && p.maxX - p.minX > 300)
    expect(ground.length).toBeGreaterThan(0)
    expect(Math.min(...ground.map(g => g.minY))).toBeCloseTo(horizon, 0)
  }, 20000)

  it('walked north in the clearing (standing with Mara, day): ridge paint still never crosses the horizon line', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '12:00'
    world.player.x = 1.5
    world.player.z = -7.2
    const frame = await renderMain(world)
    const horizon = horizonOnScreen(world.player.z)
    const ridges = frame.filter(p => p.kind === 'poly' && RIDGE_COLORS.day.includes(p.style))
    expect(ridges.length).toBeGreaterThanOrEqual(3)
    for (const r of ridges) {
      expect(r.maxY, `ridge ${r.style} bottom vs horizon`).toBeLessThanOrEqual(horizon + 1)
    }
  }, 20000)

  it('on the road (day): ridge paint still never crosses the horizon line', async () => {
    const world = createWorld('Ridge', 'Wanderer')
    world.time = '12:00'
    world.scene = 'road'
    world.player.x = 0
    world.player.z = -2
    const frame = await renderMain(world)
    const horizon = horizonOnScreen(world.player.z)
    const ridges = frame.filter(p => p.kind === 'poly' && RIDGE_COLORS.day.includes(p.style))
    expect(ridges.length).toBeGreaterThanOrEqual(3)
    for (const r of ridges) {
      expect(r.maxY, `ridge ${r.style} bottom vs horizon`).toBeLessThanOrEqual(horizon + 1)
    }
  }, 20000)
})
