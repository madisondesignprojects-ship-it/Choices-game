// @vitest-environment jsdom
/**
 * The cinematic orbit goes indoors (Jacob): inside the shack, the
 * cinematic view used to hold the room in a shallow drift — the
 * spin stopped at the door. Now the room's furnishings sit at fixed
 * offsets from the player and swing around the pinned figure
 * through the same orbit rotation (and phase, and period) as the
 * outdoor world, while the walls and floor stay full-bleed beneath
 * them — no exterior, no void, ever.
 *
 * Draw-level pins, in a mounted cinematic SceneView standing inside
 * the shack at dusk (18:00), walked to θ ≈ 0 and θ ≈ π with the
 * hand-driven RAF harness: the window and the door TRADE SIDES at
 * the half-turn, the hearth swings from the player's front to
 * behind-below him, the interior wall colour is on the canvas at
 * both stills, and no outdoor ridge paint appears at either.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { ANIM_SPEED, cineOrbitStep, INTERIOR_WALL, SIDE_W } from './scene'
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

const FIREBOX = '#17110c' // the cold hearth's dark mouth
const PANE = '#e8a56b' // the window at dusk
const DOOR_GLOW = '#e0aa6e' // the open door's dusk light
const DUSK_RIDGES = ['#8a6a80', '#5f5474', '#746482'] // exterior-only paint

function centre(frame: Painted[], style: string): { cx: number; cy: number } {
  const hits = frame.filter(p => p.style === style)
  expect(hits.length, `paint for ${style}`).toBeGreaterThan(0)
  const minX = Math.min(...hits.map(p => p.minX)), maxX = Math.max(...hits.map(p => p.maxX))
  const minY = Math.min(...hits.map(p => p.minY)), maxY = Math.max(...hits.map(p => p.maxY))
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

function insideWorld(): GameState {
  const w = createWorld('Inside', 'Wanderer')
  w.flags.push('inside_shack')
  w.player.x = -4.1
  w.player.z = -1.8
  return w
}

describe('the cinematic orbit, indoors', () => {
  it('the room revolves: window and door trade sides at the half-turn, the hearth swings through', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<SceneView world={insideWorld()} variant="cine" width={SIDE_W} paused={false} />) })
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

    /* -- θ ≈ 0: the room as composed — window left, hearth centre,
       door right, the player pinned in the middle of it -- */
    const f0 = stillAt(0.02)
    const fire0 = centre(f0, FIREBOX), pane0 = centre(f0, PANE), door0 = centre(f0, DOOR_GLOW)
    /* x bounds are the old 264-wide numbers shifted by the centre
       (132 → 88): the room's layout is the same, the frame is
       narrower. The y bounds are untouched — the height never moved. */
    expect(fire0.cx).toBeGreaterThan(81)
    expect(fire0.cx).toBeLessThan(106)
    expect(fire0.cy).toBeGreaterThan(135)
    expect(fire0.cy).toBeLessThan(158)
    expect(pane0.cx).toBeLessThan(36) // the window on the left
    expect(door0.cx).toBeGreaterThan(136) // the door on the right
    expect(f0.some(p => p.style === INTERIOR_WALL)).toBe(true)
    expect(f0.some(p => p.style === '#355c78')).toBe(true) // the player, in the room
    expect(f0.some(p => DUSK_RIDGES.includes(p.style))).toBe(false) // no outside

    /* -- θ ≈ π: the half-turn — the room has revolved around the
       pinned player: window and door have traded sides, and the
       hearth has swung in front of (below) where it stood -- */
    const f2 = stillAt(Math.PI)
    const fire2 = centre(f2, FIREBOX), pane2 = centre(f2, PANE), door2 = centre(f2, DOOR_GLOW)
    expect(pane2.cx).toBeGreaterThan(136) // the window crossed to the right
    expect(door2.cx).toBeLessThan(36) // the door crossed to the left
    expect(fire2.cy).toBeGreaterThan(175) // the hearth swung near: its mouth drops in frame
    expect(f2.some(p => p.style === INTERIOR_WALL)).toBe(true) // still the room — walls at every angle
    expect(f2.some(p => p.style === '#355c78')).toBe(true)
    expect(f2.some(p => DUSK_RIDGES.includes(p.style))).toBe(false) // and still no outside

    console.log([
      `θ≈0  firebox (${fire0.cx.toFixed(0)}, ${fire0.cy.toFixed(0)}) | window cx=${pane0.cx.toFixed(0)} (left) | door cx=${door0.cx.toFixed(0)} (right)`,
      `θ≈π  firebox (${fire2.cx.toFixed(0)}, ${fire2.cy.toFixed(0)}) | window cx=${pane2.cx.toFixed(0)} (right) | door cx=${door2.cx.toFixed(0)} (left)`,
    ].join('\n'))

    await act(async () => { root.unmount() })
    host.remove()
  }, 60000)
})
