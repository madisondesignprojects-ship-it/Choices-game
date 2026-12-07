// @vitest-environment jsdom
/**
 * The shack interior: when the player steps inside (the engine's
 * inside_shack state), the displays must render the ROOM — plank
 * walls, floorboards, the cold hearth, the door's daylight — and
 * not the clearing outside. Jacob's ask: "a new environment (the
 * inside) shows up", with the camera reframed to fit the room.
 *
 * These tests mount the real SceneView / FirstPersonView with the
 * transform-tracking canvas stub (the camera-ridge harness) and
 * measure device-space paint:
 *  - inside: the interior wall colour covers the frame, the player
 *    stands in the room, and NO outdoor paint appears (no ridge
 *    silhouettes, which the exterior views always draw);
 *  - outside (control): the same world without the flag paints the
 *    exterior as before — ridges included;
 *  - the reframing constants put the player at room scale: large
 *    in frame (≈116px of the 270px frame), feet near the floor.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { FirstPersonView, INTERIOR_FIGURE, INTERIOR_WALL, INTERIOR_WALL_BASE, shackInterior, STAGE_FIGURE, VIEW_H } from './scene'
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

/** Render one view for one world state; return the paint of the
 *  final settled frame. */
async function renderView(node: React.ReactNode): Promise<Painted[]> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(node) })
  await act(async () => { await sleep(250) })
  painted.length = 0
  await act(async () => { await sleep(90) })
  const frame = [...painted]
  await act(async () => { root.unmount() })
  host.remove()
  return frame
}

/** A world standing inside the shack: the engine's own end state
 *  for "go in the shack" (flag set, player on the shack's square). */
function insideWorld(): GameState {
  const w = createWorld('Inside', 'Wanderer')
  w.flags.push('inside_shack')
  w.player.x = -4.1
  w.player.z = -1.8
  return w
}

/* Ridge silhouette colours at dusk (createWorld starts at 18:00) —
   the exterior views always paint these; the room never does. */
const DUSK_RIDGES = ['#8a6a80', '#5f5474', '#746482']

describe('shackInterior: the room is a state, not a mood', () => {
  it('is true only for the flagged player standing in the shack', () => {
    expect(shackInterior(insideWorld())).toBe(true)

    const wandered = insideWorld()
    wandered.player.x = 0
    wandered.player.z = 3 // back at spawn — the flag alone is not the room
    expect(shackInterior(wandered)).toBe(false)

    const outside = createWorld('Outside', 'Wanderer')
    outside.player.x = -4.1
    outside.player.z = -1.8 // on the shack's square, but never went in
    expect(shackInterior(outside)).toBe(false)

    const elsewhere = insideWorld()
    elsewhere.scene = 'quarry'
    expect(shackInterior(elsewhere)).toBe(false)
  })

  it('the reframing constants put the player at room scale', () => {
    const PERSON_NATIVE_H = 31 // drawPerson, foot to hood top
    const playerH = PERSON_NATIVE_H * STAGE_FIGURE * INTERIOR_FIGURE
    expect(playerH).toBeGreaterThanOrEqual(110) // ≈116px — large in frame
    expect(playerH).toBeLessThan(VIEW_H) // and still inside it
    /* the wall fills the top ~62% of the frame; the floorboards
       take the rest — no sky band anywhere in the proportions */
    expect(INTERIOR_WALL_BASE).toBeGreaterThan(0.5)
    expect(INTERIOR_WALL_BASE).toBeLessThan(0.75)
  })
})

describe('the shack interior renders as a room', () => {
  it('main view: plank walls cover the frame, the player stands in the room, no outdoors is painted', async () => {
    const frame = await renderView(<SceneView world={insideWorld()} variant="main" />)
    const walls = frame.filter(p => p.style === INTERIOR_WALL)
    expect(walls.length).toBeGreaterThan(0)
    /* the wall band spans the frame's full width and most of its height */
    expect(Math.max(...walls.map(p => p.maxX - p.minX))).toBeGreaterThanOrEqual(470)
    expect(Math.max(...walls.map(p => p.maxY - p.minY))).toBeGreaterThanOrEqual(140)
    /* the player is in the room (the outdoor player palette's tunic) */
    expect(frame.some(p => p.style === '#355c78')).toBe(true)
    /* nothing of the clearing: no ridge silhouettes at dusk */
    expect(frame.some(p => DUSK_RIDGES.includes(p.style))).toBe(false)
  })

  it('main view control: the same world OUTSIDE the shack still paints the exterior', async () => {
    const outside = createWorld('Outside', 'Wanderer')
    outside.player.x = -4.1
    outside.player.z = -1.8
    const frame = await renderView(<SceneView world={outside} variant="main" />)
    expect(frame.some(p => DUSK_RIDGES.includes(p.style))).toBe(true)
    /* no wall-sized slab of the interior colour (small outdoor
       details share the hue; the room's wall band cannot be faked) */
    expect(frame.some(p => p.style === INTERIOR_WALL && (p.maxX - p.minX) > 300)).toBe(false)
  })

  it('first-person view: the room from inside — walls present, no exterior ridges', async () => {
    const frame = await renderView(<FirstPersonView world={insideWorld()} />)
    const walls = frame.filter(p => p.style === INTERIOR_WALL)
    expect(walls.length).toBeGreaterThan(0)
    /* was 250 when the strip was 264 wide: the walls span the frame,
       and the frame is 176 now (the recorded width runs past the
       frame edge on parallax) */
    expect(Math.max(...walls.map(p => p.maxX - p.minX))).toBeGreaterThanOrEqual(160)
    expect(frame.some(p => DUSK_RIDGES.includes(p.style))).toBe(false)
  })

  it('cinematic view: the room, with the player pinned in it', async () => {
    const frame = await renderView(<SceneView world={insideWorld()} variant="cine" />)
    expect(frame.some(p => p.style === INTERIOR_WALL)).toBe(true)
    expect(frame.some(p => p.style === '#355c78')).toBe(true)
    expect(frame.some(p => DUSK_RIDGES.includes(p.style))).toBe(false)
  })
})
