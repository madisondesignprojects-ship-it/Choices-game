// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import SceneView, {
  ACTOR_SPEED, EXPANDED_SIDE_W, EXPANDED_UNIT_W, SIDE_W, UNIT_W, VIEW_W,
  FirstPersonView, fitUnit, hotspotsFor, mainScreenPoint, mainWorldPoint,
} from './scene'
import { WALK_SPEED_UNITS_PER_SEC, clampWalkTarget, createWorld, routeWalk, walkStep } from './engine'
import type { GameState } from './engine'

/* Point-and-click navigation (Jacob: Kenshi-like, point to click,
 * small hotspot markers, three cameras kept). The pure pieces —
 * the screen↔world map, the walk step, the route, the hotspot
 * derivation, the fit — are tested directly; the DOM test proves
 * a real pointer event on the real main canvas reaches the right
 * handler with the right world point. */

describe('main view screen ↔ world map', () => {
  it('round-trips: the click inverse undoes the projection, at spawn and off-centre', () => {
    const cases: Array<[number, number, number, number]> = [
      [0, 3, 0, 0], // player at spawn, world origin
      [0, 3, 1.5, -7.2], // Mara's post, from spawn
      [2.5, -4, -4.1, -1.8], // the shack, from a walker's position
      [-6, 6, 10.5, -2], // far east edge, from far west
    ]
    for (const [px, pz, x, z] of cases) {
      const p = mainScreenPoint(VIEW_W, x, z, px, pz)
      const back = mainWorldPoint(VIEW_W, p.sx, p.fy, px, pz)
      expect(back.x).toBeCloseTo(x, 9)
      expect(back.z).toBeCloseTo(z, 9)
    }
  })

  it('a ground point far from the player maps to a far world point, not a nearby one', () => {
    const p = mainWorldPoint(VIEW_W, 420, 200, 0, 3)
    expect(p.x).toBeGreaterThan(2)
    expect(p.z).toBeLessThan(3)
  })
})

describe('walkStep', () => {
  it('moves toward the target at walk speed and arrives within 0.05, snapping exactly', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const from = { x: world.player.x, z: world.player.z }
    const target = { x: from.x + 5, z: from.z }
    let state = world
    let steps = 0
    let arrived = false
    while (!arrived && steps < 200) {
      const r = walkStep(state, target, 0.1)
      state = r.state
      arrived = r.arrived
      steps++
    }
    expect(arrived).toBe(true)
    expect(state.player.x).toBeCloseTo(target.x, 9)
    expect(state.player.z).toBeCloseTo(target.z, 9)
    // 5 units at 13.8 u/s is ~0.36s — a handful of 0.1s steps, not dozens
    expect(steps).toBeLessThan(10)
  })

  it('a single 0.1s step moves 1.38 units — the walk and the render glide share one speed', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const r = walkStep(world, { x: world.player.x + 5, z: world.player.z }, 0.1)
    expect(r.state.player.x - world.player.x).toBeCloseTo(1.38, 6)
    expect(r.arrived).toBe(false)
  })

  it('does not advance the clock — the background tick owns world time, so a walk is never double-counted', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const r = walkStep(world, { x: world.player.x + 2, z: world.player.z }, 0.1)
    expect(r.state.day).toBe(world.day)
    expect(r.state.time).toBe(world.time)
    expect(r.state.minutesElapsed).toBe(world.minutesElapsed)
  })

  it('does not mutate the input state', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const before = world.player.x
    walkStep(world, { x: world.player.x + 2, z: world.player.z }, 0.1)
    expect(world.player.x).toBe(before)
  })

  it('walk speed equals the renderer glide speed, or the figure would chase its own position', () => {
    expect(WALK_SPEED_UNITS_PER_SEC).toBe(ACTOR_SPEED)
  })
})

describe('routeWalk and clampWalkTarget', () => {
  it('walks straight in open ground — no detour where nothing blocks', () => {
    const pts = routeWalk({ x: 0, z: 3 }, { x: 4, z: 3 }, 'clearing')
    expect(pts).toEqual([{ x: 4, z: 3 }])
  })

  it('walks AROUND the shack instead of through it, and still ends at the destination', () => {
    const dest = { x: -4.1, z: -4 }
    const pts = routeWalk({ x: -4.1, z: 0 }, dest, 'clearing')
    expect(pts.length).toBeGreaterThan(1)
    expect(pts[pts.length - 1]).toEqual(dest)
    // no segment of the walked path enters the shack's circle (r 1.6)
    const segDist = (a: { x: number; z: number }, b: { x: number; z: number }, c: { x: number; z: number }) => {
      const dx = b.x - a.x, dz = b.z - a.z
      const len2 = dx * dx + dz * dz
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.z - a.z) * dz) / len2))
      return Math.hypot(c.x - (a.x + t * dx), c.z - (a.z + t * dz))
    }
    const path = [{ x: -4.1, z: 0 }, ...pts]
    for (let i = 0; i + 1 < path.length; i++) {
      expect(segDist(path[i], path[i + 1], { x: -4.1, z: -1.8 })).toBeGreaterThan(1.6)
    }
  })

  it('clamps a click outside the world to the world edge, and a click inside a structure out of it', () => {
    const far = clampWalkTarget({ x: 40, z: -40 }, 'clearing')
    expect(far.x).toBeLessThanOrEqual(11)
    expect(far.z).toBeGreaterThanOrEqual(-12)
    const inside = clampWalkTarget({ x: -4.1, z: -1.8 }, 'clearing')
    expect(Math.hypot(inside.x - -4.1, inside.z - -1.8)).toBeCloseTo(2.1, 6)
  })
})

describe('hotspotsFor', () => {
  it('the clearing offers Mara, Bramble, the shack, the milestone, and both scene exits', () => {
    const spots = hotspotsFor(createWorld('Rowan', 'Wanderer'))
    const ids = spots.map(s => s.id)
    expect(ids).toContain('mara-venn')
    expect(ids).toContain('old-bramble')
    expect(ids).toContain('shack')
    expect(ids).toContain('milestone')
    expect(ids).toContain('exit-road')
    expect(ids).toContain('exit-quarry')
    expect(spots.find(s => s.id === 'mara-venn')?.kind).toBe('person')
    expect(spots.find(s => s.id === 'mara-venn')?.approachStop).toBe(1.25)
  })

  it('the quarry offers Derren, the winch object, the scarf, the strange light, and the road back', () => {
    const world: GameState = { ...createWorld('Rowan', 'Wanderer'), scene: 'quarry' }
    const spots = hotspotsFor(world)
    const ids = spots.map(s => s.id)
    expect(ids).toContain('derren-holt')
    expect(ids).toContain('winch')
    expect(ids).toContain('blue-scarf')
    expect(ids).toContain('strange-light')
    expect(ids).toContain('exit-road')
    // the way down is gated on the repaired winch — no exit
    // pretends to exist before the engine allows it
    expect(ids).not.toContain('exit-lower-passage')
  })

  it('once the winch is repaired, the descend exit replaces the winch object at the same spot', () => {
    const base = createWorld('Rowan', 'Wanderer')
    const world: GameState = { ...base, scene: 'quarry', flags: [...(base.flags ?? []), 'winch_repaired'] }
    const ids = hotspotsFor(world).map(s => s.id)
    expect(ids).toContain('exit-lower-passage')
    expect(ids).not.toContain('winch')
  })

  it('the scarf hotspot disappears once the scarf is in the pack', () => {
    const base = createWorld('Rowan', 'Wanderer')
    const world: GameState = { ...base, scene: 'quarry', player: { ...base.player, inventory: ['blue scarf'] } }
    expect(hotspotsFor(world).map(s => s.id)).not.toContain('blue-scarf')
  })

  it('the deep chamber offers the altar and the way back; the lower passage offers the stone door while it is shut', () => {
    const base = createWorld('Rowan', 'Wanderer')
    const chamber: GameState = { ...base, scene: 'deep-chamber' }
    expect(hotspotsFor(chamber).map(s => s.id)).toEqual(expect.arrayContaining(['altar', 'exit-lower-passage']))
    const passage: GameState = { ...base, scene: 'lower-passage' }
    expect(hotspotsFor(passage).map(s => s.id)).toContain('rune-door')
    expect(hotspotsFor(passage).map(s => s.id)).toContain('exit-quarry') // the climb back is always open
    const open: GameState = { ...base, scene: 'lower-passage', flags: [...(base.flags ?? []), 'stone_door_open'] }
    expect(hotspotsFor(open).map(s => s.id)).not.toContain('rune-door')
    expect(hotspotsFor(open).map(s => s.id)).toContain('exit-deep-chamber')
  })

  it('no hotspots during combat, and none inside the shack — the room is a station, not a walk', () => {
    const base = createWorld('Rowan', 'Wanderer')
    const fighting: GameState = {
      ...base,
      combat: {
        round: 1, scene: 'quarry', aggressor: 'opponent',
        opponents: [{ id: 'quarry-dog', name: 'Feral Dog', kind: 'beast', factionId: null, health: 8, maxHealth: 8, damage: 2, x: 0, z: 0, rooted: false, staggered: false, distracted: false, offBalance: false }],
        playerBraced: false, playerReadied: false, playerHighGround: false,
        healUsed: false, thrownWeapon: null, playerDamageDealt: 0,
      },
    }
    expect(hotspotsFor(fighting)).toEqual([])
    const inside: GameState = { ...base, flags: [...(base.flags ?? []), 'inside_shack'], player: { ...base.player, x: -4.1, z: -1.8 } }
    expect(hotspotsFor(inside)).toEqual([])
  })

  it('a creature hotspot carries the approach command; people and objects carry none (the tiles take it from there)', () => {
    const world: GameState = { ...createWorld('Rowan', 'Wanderer'), scene: 'road' }
    const spots = hotspotsFor(world)
    expect(spots.find(s => s.id === 'track-boar')?.command).toBe('approach the territorial boar')
    expect(spots.find(s => s.id === 'road-dog')?.command).toBe('approach the stray dog')
    const clearing = hotspotsFor(createWorld('Rowan', 'Wanderer'))
    expect(clearing.find(s => s.id === 'mara-venn')?.command).toBeNull()
    expect(clearing.find(s => s.id === 'shack')?.command).toBeNull()
  })
})

describe('triple layout re-balance (Jacob: "will that main box be big enough to click and navigate?")', () => {
  it('the side strips are narrower than Main — the signature is three views at once, not three equal views', () => {
    expect(SIDE_W).toBeLessThan(VIEW_W)
    expect(SIDE_W).toBe(176)
    expect(UNIT_W).toBe(832)
  })

  it('at 1180×700 Main lands at ~619px wide — up from ~556px in the old equal-width layout', () => {
    const f = fitUnit(1180, 350)
    expect(f.scale).toBe(1)
    expect(VIEW_W * f.unit).toBeCloseTo(618.7, 0)
    expect(VIEW_W * f.unit).toBeGreaterThan(556)
  })

  it('expanded mode at 1180×700 grows Main to ~768px while the sides become 96px thumbnails', () => {
    expect(EXPANDED_UNIT_W).toBe(672)
    expect(EXPANDED_SIDE_W).toBe(96)
    const f = fitUnit(1180, 434, EXPANDED_UNIT_W)
    expect(f.scale).toBe(1)
    expect(VIEW_W * f.unit).toBeCloseTo(768, 0)
  })

  it('at 1180×820 Main is ~675px in the triple layout and ~835px expanded', () => {
    const triple = fitUnit(1180, 410)
    expect(VIEW_W * triple.unit).toBeCloseTo(675.2, 0)
    const expanded = fitUnit(1180, 508, EXPANDED_UNIT_W)
    expect(VIEW_W * expanded.unit).toBeCloseTo(835, 0)
  })
})

/* --- DOM: a real pointer event on the real main canvas --- */

const painted: Array<{ style: string; kind: string; minX: number; minY: number; maxX: number; maxY: number }> = []
const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()

function trackingCtx(canvas: HTMLCanvasElement) {
  let m = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  let path: Array<[number, number]> = []
  const apply = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const push = (style: unknown, pts: Array<[number, number]>, kind: string) => {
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
    stroke: () => { /* noop */ },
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
  /* the canvas is displayed at its own pixel size in this test, so a
     client point is a canvas point — the fit transform is out of it */
  HTMLCanvasElement.prototype.getBoundingClientRect = function (this: HTMLCanvasElement) {
    return { left: 0, top: 0, width: this.width, height: this.height, right: this.width, bottom: this.height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  }
})

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('clicking the main canvas', () => {
  it('a ground tap reports the world point under the tap; a tap on Mara reports her hotspot', async () => {
    const world = createWorld('Rowan', 'Wanderer')
    const onGroundClick = vi.fn()
    const onHotspotClick = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<SceneView world={world} interactive onGroundClick={onGroundClick} onHotspotClick={onHotspotClick} />)
    })
    await act(async () => { await sleep(120) })
    const canvas = host.querySelector('canvas')
    expect(canvas).not.toBeNull()

    // a ground tap, well away from any marker: canvas (420, 200)
    await act(async () => {
      canvas!.dispatchEvent(new MouseEvent('pointerdown', { clientX: 420, clientY: 200, bubbles: true }))
    })
    expect(onGroundClick).toHaveBeenCalledTimes(1)
    const reported = onGroundClick.mock.calls[0][0] as { x: number; z: number }
    const expected = mainWorldPoint(VIEW_W, 420, 200, world.player.x, world.player.z)
    expect(reported.x).toBeCloseTo(expected.x, 6)
    expect(reported.z).toBeCloseTo(expected.z, 6)

    // a tap on Mara's marker: her screen point, from the same map
    const mara = mainScreenPoint(VIEW_W, 1.5, -7.2, world.player.x, world.player.z)
    await act(async () => {
      canvas!.dispatchEvent(new MouseEvent('pointerdown', { clientX: mara.sx, clientY: mara.fy, bubbles: true }))
    })
    expect(onHotspotClick).toHaveBeenCalledTimes(1)
    expect((onHotspotClick.mock.calls[0][0] as { id: string }).id).toBe('mara-venn')
    expect(onGroundClick).toHaveBeenCalledTimes(1) // the hotspot tap is not also a ground tap

    await act(async () => { root.unmount() })
    host.remove()
  })

  it('the first-person view renders at thumbnail width when expanded', async () => {
    const world = createWorld('Rowan', 'Wanderer')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<FirstPersonView world={world} width={EXPANDED_SIDE_W} expanded />)
    })
    await act(async () => { await sleep(60) })
    const canvas = host.querySelector('canvas')
    expect(canvas?.width).toBe(EXPANDED_SIDE_W)
    await act(async () => { root.unmount() })
    host.remove()
  })
})
