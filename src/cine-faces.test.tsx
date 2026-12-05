// @vitest-environment jsdom
/**
 * The cinematic orbit walks AROUND the buildings (Jacob): standing
 * in front of the shack, the old orbit swung the shack around him
 * but drew the same front facade at every angle — a billboard, not
 * a building. The renderer now asks orbitFaceFor which side of a
 * structure the orbiting camera is on and paints that face: front,
 * then a side (narrower, roofline slanting), then the back (no
 * door, no window — a woodpile and a shuttered vent), then the
 * other side.
 *
 * Pinned two ways: orbitFaceFor as a unit, on the shack's real
 * offset from the spawn point; and at the draw level, in a mounted
 * cinematic SceneView walked to the four quarter-turns with the
 * hand-driven RAF harness — the shack's wall aspect (its plank
 * rows' painted bbox: ~48 units wide on front/back, ~32 on the
 * sides, ~24 tall either way, so the ratio separates the faces),
 * its window glass (front + west side only), and its woodpile's
 * cut-log colour (back + east side only).
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { ANIM_SPEED, cineOrbitStep, orbitFaceFor, SIDE_W } from './scene'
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

let pending: ((t: number) => void) | null = null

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
  ;(globalThis as Record<string, unknown>).requestAnimationFrame = (cb: (t: number) => void) => { pending = cb; return 1 }
  ;(globalThis as Record<string, unknown>).cancelAnimationFrame = () => { pending = null }
})

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

const ROW_COLORS = ['#8a6a48', '#7d5f3e', '#77572f', '#84643f'] // the shack's plank rows, every face
const PANE = '#5d7a80' // the window glass by day/dusk — front and west side only
const LOG_END = '#b08d5a' // cut-log ends — the back's woodpile, the east side's logs

/** The shack wall's painted aspect in one still: the plank rows'
 * bbox (full-width row rects only). Front/back ≈ 48/24 = 2.0;
 * sides ≈ 32/24 ≈ 1.33. Scale cancels within a still. */
function wallAspect(frame: Painted[]): number {
  const rows = frame.filter(p => ROW_COLORS.includes(p.style) && p.maxX - p.minX > 10)
  expect(rows.length, 'shack plank rows painted').toBeGreaterThan(0)
  const w = Math.max(...rows.map(p => p.maxX)) - Math.min(...rows.map(p => p.minX))
  const h = Math.max(...rows.map(p => p.maxY)) - Math.min(...rows.map(p => p.minY))
  return w / h
}
const has = (frame: Painted[], style: string) => frame.some(p => p.style === style)

describe('orbitFaceFor: which side of the building the camera is on', () => {
  it('the shack’s real offset from spawn turns front → west → back → east', () => {
    /* the shack stands at (-4.1, -1.8); the player spawns at (0, 3) */
    const dx = -4.1 - 0, dz = -1.8 - 3
    expect(orbitFaceFor(dx, dz, 0)).toBe('front')
    expect(orbitFaceFor(dx, dz, Math.PI / 2)).toBe('west')
    expect(orbitFaceFor(dx, dz, Math.PI)).toBe('back')
    expect(orbitFaceFor(dx, dz, 3 * Math.PI / 2)).toBe('east')
    /* a full turn comes home */
    expect(orbitFaceFor(dx, dz, Math.PI * 2)).toBe('front')
  })
})

describe('the cinematic orbit draws the face it is looking at', () => {
  it('stills at the quarter-turns: front, west side, back, east side', async () => {
    const world: GameState = createWorld('Faces', 'Wanderer') // clearing, 18:00 dusk, player (0,3)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<SceneView world={world} variant="cine" width={SIDE_W} paused={false} />) })
    expect(pending).toBeTruthy()

    let t = 10000
    let vel = 0, phase = 0, first = true
    const step = () => {
      const cb = pending; pending = null
      if (!cb) throw new Error('render loop stopped')
      const dt = first ? 0.016 : 0.05
      first = false
      vel += (1 - vel) * 0.03 * ANIM_SPEED
      phase = cineOrbitStep(phase, vel, dt)
      painted.length = 0
      cb(t)
      t += 50
      return [...painted]
    }
    const stillAt = (target: number): Painted[] => {
      let frame = step()
      while (phase < target) frame = step()
      return frame
    }

    /* θ ≈ 0 — the FRONT: wide wall, window glass, no woodpile */
    const f0 = stillAt(0.02)
    expect(has(f0, PANE), 'front: the window glass shows').toBe(true)
    expect(has(f0, LOG_END), 'front: no cut logs').toBe(false)
    expect(wallAspect(f0)).toBeGreaterThan(1.7)

    /* θ ≈ π/2 — the WEST side: narrow wall, the small window still
       there, still no woodpile */
    const f1 = stillAt(Math.PI / 2)
    expect(has(f1, PANE), 'west side: its window shows').toBe(true)
    expect(has(f1, LOG_END), 'west side: no cut logs').toBe(false)
    expect(wallAspect(f1)).toBeLessThan(1.5)

    /* θ ≈ π — the BACK: wide wall again, but no window anywhere,
       and the woodpile's cut ends against the base */
    const f2 = stillAt(Math.PI)
    expect(has(f2, PANE), 'back: no window glass anywhere').toBe(false)
    expect(has(f2, LOG_END), 'back: the woodpile shows').toBe(true)
    expect(wallAspect(f2)).toBeGreaterThan(1.7)

    /* θ ≈ 3π/2 — the EAST side: narrow, windowless, logs + barrel */
    const f3 = stillAt(3 * Math.PI / 2)
    expect(has(f3, PANE), 'east side: no window glass').toBe(false)
    expect(has(f3, LOG_END), 'east side: the logs show').toBe(true)
    expect(wallAspect(f3)).toBeLessThan(1.5)

    console.log([
      `θ≈0 front: aspect ${wallAspect(f0).toFixed(2)}, pane yes, logs no`,
      `θ≈π/2 west: aspect ${wallAspect(f1).toFixed(2)}, pane yes, logs no`,
      `θ≈π back: aspect ${wallAspect(f2).toFixed(2)}, pane no, logs yes`,
      `θ≈3π/2 east: aspect ${wallAspect(f3).toFixed(2)}, pane no, logs yes`,
    ].join('\n'))

    await act(async () => { root.unmount() })
    host.remove()
  }, 60000)
})
