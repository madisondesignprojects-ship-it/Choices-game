// @vitest-environment jsdom
/**
 * The cinematic orbit, at the draw level: a mounted SceneView in its
 * cinematic variant, its requestAnimationFrame clock driven by hand
 * so the orbit phase can be walked to exact quarter-turns.
 *
 * Jacob's confirmed flaw in the previous orbit: the backdrop layers
 * revolved but the WORLD — shack, trees, NPCs — stayed fixed
 * relative to the player, reading as "the background is scrolling,"
 * not a drone circling the scene. The fix projects every prop and
 * actor through cineProject: the world rotates around the pinned
 * player. This test measures DEVICE-space paint (a transform-
 * tracking canvas stub, as in camera-ridge.test.tsx) at θ ≈ 0, π/2,
 * π and 3π/2 and pins where the shack and Mara actually are in each
 * still — and in which order they were drawn relative to the player
 * (behind = painted first, in front = painted over).
 *
 * The scene is the clearing at spawn (18:00, dusk): the player at
 * (0, 3), the shack at (-4.1, -1.8) west-north, Mara at (1.5, -7.2)
 * east-north on her evening post. The orbit phase mirror below
 * replicates the component's own recurrence (vel easing + dt from
 * the same timestamps), so the mirror's phase is the drawn phase.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { ANIM_SPEED, CINE_ORBIT_PERIOD_S, cineOrbitStep, SIDE_W, stageFootY } from './scene'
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

/* a hand-driven RAF clock: the component keeps exactly one callback
   pending at a time; step() fires it with a synthetic timestamp */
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

const PLAYER_C = '#355c78' // the player's tunic
const MARA_C = '#76516d' // Mara's cloak
const SHACK_C = '#8a6a48' // the shack's plank rows (centre + draw order)
const SHACK_FOOT = 'rgba(20,14,8,0.35)' // the shack's contact shade: its bottom IS the foot line

type Mark = { cx: number; bottom: number; height: number; firstIdx: number }
function mark(frame: Painted[], style: string, wide = false): Mark {
  const hits = frame.map((p, i) => ({ p, i })).filter(({ p }) => p.style === style && (!wide || p.maxX - p.minX > 40))
  expect(hits.length, `paint for ${style}`).toBeGreaterThan(0)
  const minX = Math.min(...hits.map(({ p }) => p.minX)), maxX = Math.max(...hits.map(({ p }) => p.maxX))
  const minY = Math.min(...hits.map(({ p }) => p.minY)), maxY = Math.max(...hits.map(({ p }) => p.maxY))
  return { cx: (minX + maxX) / 2, bottom: maxY, height: maxY - minY, firstIdx: Math.min(...hits.map(({ i }) => i)) }
}

describe('cinematic orbit — the world revolves around the pinned player (draw level)', () => {
  it('stills at θ = 0, π/2, π, 3π/2: the shack and Mara swing around the player', async () => {
    const world: GameState = createWorld('Orbit', 'Wanderer') // clearing, 18:00 dusk, player (0,3)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<SceneView world={world} variant="cine" width={SIDE_W} paused={false} />) })
    expect(pending).toBeTruthy()

    /* walk the component's own clock: timestamps 50ms apart (the
       first frame's dt is the component's 0.016 default), mirroring
       its vel/phase recurrence exactly */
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

    const A = SIDE_W / 2 // 132: the follow point
    const playerFeet = stageFootY(3) // 259

    /* -- θ ≈ 0: the world as the stage knows it. Shack west (left),
       Mara east (right) and far (feet high up-screen); both sort
       behind the player's depth and paint before the player. -- */
    const f0 = stillAt(0.02)
    const p0 = mark(f0, PLAYER_C), s0 = mark(f0, SHACK_C, true), m0 = mark(f0, MARA_C)
    expect(Math.abs(p0.cx - A)).toBeLessThan(2.5) // pinned at the follow point (bbox centre, up to his satchel's asymmetry)
    expect(p0.bottom).toBeGreaterThan(playerFeet - 14) // the tunic's lowest blue rect rides ~10px above the boot line at stageFootY(3)
    expect(s0.cx).toBeLessThan(A - 60) // the shack stands west of the player
    /* Mara EAST of the player — with a budget for her own life: she
       now strolls her post (npcPatrol, ±0.95 units ≈ ±21px), and her
       post is +33px east, so the honest floor is ≈A+12. A+8 keeps
       the assertion's meaning (east, clearly) with the patrol's
       whole range inside it. (Was A+15 before the patrol existed —
       it failed by 0.2px the first time her stroll carried her to
       its western extreme in this still.) */
    expect(m0.cx).toBeGreaterThan(A + 8) // Mara east of the player
    expect(m0.bottom).toBeLessThan(p0.bottom - 30) // and far: her feet are well above his
    expect(s0.firstIdx).toBeLessThan(p0.firstIdx)
    expect(m0.firstIdx).toBeLessThan(p0.firstIdx)

    /* -- θ ≈ π/2: the quarter turn. The shack has swung IN FRONT of
       the player (feet below his, painted over him); Mara has swung
       wide off the left edge, passing behind. -- */
    const f1 = stillAt(Math.PI / 2)
    const p1 = mark(f1, PLAYER_C), s1 = mark(f1, SHACK_C, true), s1f = mark(f1, SHACK_FOOT), m1 = mark(f1, MARA_C)
    expect(Math.abs(p1.cx - A)).toBeLessThan(2.5) // the player has not moved
    expect(s1f.bottom).toBeGreaterThan(p1.bottom + 8) // the shack's feet are BELOW the player's: in front
    expect(s1.firstIdx).toBeGreaterThan(p1.firstIdx) // and it paints over him
    expect(m1.cx).toBeLessThan(0) // Mara swung out past the left edge
    expect(m1.firstIdx).toBeLessThan(p1.firstIdx) // on the behind leg of her swing

    /* -- θ ≈ π: the half turn. The shack is on the EAST side now,
       still in front; Mara has come around onto the near side —
       centred-ish, feet below the frame's bottom, and roughly twice
       the height she was at θ=0. -- */
    const f2 = stillAt(Math.PI)
    const p2 = mark(f2, PLAYER_C), s2 = mark(f2, SHACK_C, true), m2 = mark(f2, MARA_C)
    expect(Math.abs(p2.cx - A)).toBeLessThan(2.5)
    expect(s2.cx).toBeGreaterThan(A + 60) // the shack crossed to the east
    expect(s2.firstIdx).toBeGreaterThan(p2.firstIdx)
    expect(Math.abs(m2.cx - A)).toBeLessThan(60) // Mara near the centre line
    expect(m2.bottom).toBeGreaterThan(270) // her feet below the frame: she is CLOSE now
    expect(m2.height).toBeGreaterThan(m0.height * 1.5) // and much larger than her distant θ=0 self
    expect(m2.firstIdx).toBeGreaterThan(p2.firstIdx) // painted over the player

    /* -- θ ≈ 3π/2: the three-quarter turn. The shack is back on the
       east side but BEHIND again (feet above the player's, painted
       first); Mara has swung out past the right edge. One more
       quarter and both are home. -- */
    const f3 = stillAt(3 * Math.PI / 2)
    const p3 = mark(f3, PLAYER_C), s3 = mark(f3, SHACK_C, true), s3f = mark(f3, SHACK_FOOT), m3 = mark(f3, MARA_C)
    expect(Math.abs(p3.cx - A)).toBeLessThan(2.5)
    expect(s3.cx).toBeGreaterThan(A + 60)
    expect(s3f.bottom).toBeLessThan(p3.bottom - 8) // behind: feet above the player's
    expect(s3.firstIdx).toBeLessThan(p3.firstIdx)
    expect(m3.cx).toBeGreaterThan(SIDE_W) // Mara out past the right edge

    /* the stills, for the record */
    console.log([
      `θ≈0     player cx=${p0.cx.toFixed(0)} | shack cx=${s0.cx.toFixed(0)} feet=${s0.bottom.toFixed(0)} (west, behind) | Mara cx=${m0.cx.toFixed(0)} feet=${m0.bottom.toFixed(0)} h=${m0.height.toFixed(0)} (east, far)`,
      `θ≈π/2   player cx=${p1.cx.toFixed(0)} | shack feet=${s1f.bottom.toFixed(0)} (in front, over) | Mara cx=${m1.cx.toFixed(0)} (out left, behind)`,
      `θ≈π     player cx=${p2.cx.toFixed(0)} | shack cx=${s2.cx.toFixed(0)} (east, in front) | Mara cx=${m2.cx.toFixed(0)} feet=${m2.bottom.toFixed(0)} h=${m2.height.toFixed(0)} (near side, over)`,
      `θ≈3π/2  player cx=${p3.cx.toFixed(0)} | shack cx=${s3.cx.toFixed(0)} feet=${s3f.bottom.toFixed(0)} (east, behind again) | Mara cx=${m3.cx.toFixed(0)} (out right)`,
      `orbit period ${CINE_ORBIT_PERIOD_S}s; player feet at y=${playerFeet}`,
    ].join('\n'))

    await act(async () => { root.unmount() })
    host.remove()
  }, 60000)
})
