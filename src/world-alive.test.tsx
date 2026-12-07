// @vitest-environment jsdom
/**
 * OVERHAUL WAVE 1 — the world lives, the orbit holds, nobody stands
 * on anybody.
 *
 * Jacob's complaints, verbatim essence: "the game feels like it's at
 * a standstill most of the time" / "the cinematic camera has trouble
 * rotating objects and fixing them in the right spot" / "when I
 * approach a character they are covering my character."
 *
 * What is pinned here:
 *  - APPROACH (engine): approaching a person stops at speaking
 *    distance (PERSON_APPROACH_STOP) from every direction, never on
 *    their spot; starting ON their spot settles the pair (the NPC
 *    steps aside; rooted Bramble makes the PLAYER step back).
 *  - JOURNEY (engine): a schedule turn is a walk — the NPC's engine
 *    position partway through the first minutes of a new block is
 *    partway between the old post and the new one.
 *  - BARKS (engine): ambient event-log life on a 45-minute cadence,
 *    armed-not-fired by the first advance, silent while a fight or
 *    a question owns the player.
 *  - PATROL / SHIFT / SETTLE / GLIDE (renderer, pure): bounded,
 *    deterministic ambient motion; a draw-time separation that can
 *    never leave two figures stacked; an NPC glide that settles
 *    instead of snapping.
 *  - ORBIT (pure): cineProject is continuous in θ — sampled at
 *    π/64 steps, no object's screen position jumps — and the face
 *    sequence around a revolution is orderly.
 *  - DRAW LEVEL: a mounted main view, watched for twenty seconds of
 *    its own clock, shows Mara somewhere else than where she
 *    started (the standstill proof); and a player placed exactly on
 *    Mara's spot is NOT painted under her (the covering proof).
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, {
  ANIM_SPEED, STRANGE_LIGHT_ANCHORS, VIEW_W, ambientGlideStep, boarShift, cineProject,
  npcPatrol, orbitFaceFor, settleOffset, SETTLE_SEPARATION, ACTOR_SPEED,
} from './scene'
import {
  AMBIENT_BARKS, JOURNEY_MINUTES, PERSON_APPROACH_STOP,
  advanceWorldTime, createWorld, resolveScenario, type GameState,
} from './engine'

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz)

/* ------------------------------------------------------------------ */
/* APPROACH — the destination is never the target's own spot           */
/* ------------------------------------------------------------------ */

describe('approach positioning — adjacent, never stacked', () => {
  const cases: Array<{ id: string; name: string; command: string; scene: string }> = [
    { id: 'mara-venn', name: 'Mara Venn', command: 'approach Mara Venn', scene: 'clearing' },
    { id: 'derren-holt', name: 'Derren Holt', command: 'approach Derren Holt', scene: 'quarry' },
    { id: 'old-bramble', name: 'Old Bramble', command: 'approach Old Bramble', scene: 'clearing' },
  ]
  for (const c of cases) {
    it(`${c.name}: from all four directions the player stops at speaking distance`, () => {
      for (const [ox, oz] of [[6, 0], [-6, 0], [0, 6], [0, -6]] as const) {
        const w = createWorld('Tester', 'Wanderer')
        w.scene = c.scene
        const npc = w.npcs.find(n => n.id === c.id)!
        w.player.x = npc.x + ox; w.player.z = npc.z + oz
        const r = resolveScenario(c.command, w)
        expect(r.accepted, `${c.command} from (${ox},${oz})`).toBe(true)
        const after = r.state.npcs.find(n => n.id === c.id)!
        const d = dist(r.state.player.x, r.state.player.z, after.x, after.z)
        expect(d, `separation from (${ox},${oz})`).toBeGreaterThanOrEqual(PERSON_APPROACH_STOP - 0.06)
        expect(d, `separation from (${ox},${oz})`).toBeLessThanOrEqual(PERSON_APPROACH_STOP + 0.06)
      }
    })

    it(`${c.name}: starting on their exact spot settles the pair apart`, () => {
      const w = createWorld('Tester', 'Wanderer')
      w.scene = c.scene
      const npc = w.npcs.find(n => n.id === c.id)!
      const postBefore = { x: npc.x, z: npc.z }
      w.player.x = npc.x; w.player.z = npc.z
      const r = resolveScenario(c.command, w)
      expect(r.accepted).toBe(true)
      const after = r.state.npcs.find(n => n.id === c.id)!
      const d = dist(r.state.player.x, r.state.player.z, after.x, after.z)
      expect(d).toBeGreaterThanOrEqual(PERSON_APPROACH_STOP - 0.06)
      if (c.id === 'old-bramble') {
        /* rooted: the bush does not move — the player stepped back */
        expect({ x: after.x, z: after.z }).toEqual(postBefore)
        expect(dist(r.state.player.x, r.state.player.z, postBefore.x, postBefore.z)).toBeGreaterThanOrEqual(PERSON_APPROACH_STOP - 0.06)
      } else {
        /* the NPC stepped aside; the player stayed put */
        expect({ x: r.state.player.x, z: r.state.player.z }).toEqual(postBefore)
      }
    })
  }

  it('creatures still answer an approach with the fight, as before', () => {
    const w = createWorld('Tester', 'Wanderer')
    w.scene = 'quarry'
    w.player.x = 0; w.player.z = 3
    const r = resolveScenario('approach the feral dog', w)
    expect(r.state.combat).toBeTruthy()
  })

  it('objects keep their old close stop (the winch is not a person)', () => {
    const w = createWorld('Tester', 'Wanderer')
    w.scene = 'quarry'
    w.player.x = 0; w.player.z = 3
    const r = resolveScenario('approach the winch', w)
    expect(r.accepted).toBe(true)
    expect(dist(r.state.player.x, r.state.player.z, -2.8, -2.5)).toBeLessThanOrEqual(0.61)
  })
})

/* ------------------------------------------------------------------ */
/* JOURNEY — schedule turns are walks, in the engine's own truth       */
/* ------------------------------------------------------------------ */

describe('the journey between posts', () => {
  it('ten minutes into a new block, Mara is halfway along the walk', () => {
    const w = createWorld('Tester', 'Wanderer') // day 1, 18:00 — her evening block starts now
    const next = advanceWorldTime(w, 10)
    const mara = next.npcs.find(n => n.id === 'mara-venn')!
    /* from the crossroads post (3.2, -5.5) to the road post
       (1.5, -7.2); 10 of JOURNEY_MINUTES in, eased halfway */
    expect(mara.activity).toBe('watching the road')
    expect(mara.x).toBeCloseTo(2.35, 2)
    expect(mara.z).toBeCloseTo(-6.35, 2)
  })

  it('once the journey minutes are gone she is simply at her post', () => {
    const w = createWorld('Tester', 'Wanderer')
    const next = advanceWorldTime(w, JOURNEY_MINUTES + 5)
    const mara = next.npcs.find(n => n.id === 'mara-venn')!
    expect(mara.x).toBe(1.5)
    expect(mara.z).toBe(-7.2)
  })

  it('a journey pauses for company — she does not walk out of her own conversation', () => {
    const w = createWorld('Tester', 'Wanderer')
    const mara0 = w.npcs.find(n => n.id === 'mara-venn')!
    w.player.x = mara0.x; w.player.z = mara0.z // standing with her as the block turns
    const next = advanceWorldTime(w, 10)
    const mara = next.npcs.find(n => n.id === 'mara-venn')!
    expect(mara.x).toBe(mara0.x)
    expect(mara.z).toBe(mara0.z)
  })

  it('mid-block there is no journey — the position is the post', () => {
    const w = createWorld('Tester', 'Wanderer')
    const next = advanceWorldTime(w, 90) // 19:30, deep in the 18–21 block
    const mara = next.npcs.find(n => n.id === 'mara-venn')!
    expect(mara.x).toBe(1.5)
    expect(mara.z).toBe(-7.2)
  })
})

/* ------------------------------------------------------------------ */
/* BARKS — the event log hears a living world                          */
/* ------------------------------------------------------------------ */

describe('ambient barks', () => {
  const ambientOf = (s: GameState) => s.events.filter(e => e.id.endsWith('-ambient'))

  it('the first advance only arms the timer — no bark ambushes the opening', () => {
    const w = createWorld('Tester', 'Wanderer')
    expect(ambientOf(advanceWorldTime(w, 10))).toHaveLength(0)
    expect(ambientOf(advanceWorldTime(w, 600))).toHaveLength(0) // even a long first step only arms
  })

  it('after the cadence, exactly one bark, from someone actually here', () => {
    let w = createWorld('Tester', 'Wanderer')
    w = advanceWorldTime(w, 5) // arm
    w = advanceWorldTime(w, 50) // past the 45-minute cadence
    const barks = ambientOf(w)
    expect(barks).toHaveLength(1)
    const here = [...(AMBIENT_BARKS['mara-venn'] ?? []), ...(AMBIENT_BARKS['old-bramble'] ?? [])]
    expect(here).toContain(barks[0].description)
    /* and the cadence holds: a short step adds none */
    const w2 = advanceWorldTime(w, 10)
    expect(ambientOf(w2)).toHaveLength(1)
    const w3 = advanceWorldTime(w2, 40)
    expect(ambientOf(w3)).toHaveLength(2)
  })

  it('no bark while a question owns the player', () => {
    let w = createWorld('Tester', 'Wanderer')
    w = advanceWorldTime(w, 5)
    w.pendingAction = { command: 'descend', label: 'descending' }
    const w2 = advanceWorldTime(w, 90)
    expect(ambientOf(w2)).toHaveLength(0)
  })

  it('no bark during a fight', () => {
    let w = createWorld('Tester', 'Wanderer')
    w.scene = 'road'
    w.player.x = 0; w.player.z = -2
    w = advanceWorldTime(w, 5) // arm, before the fight
    const fight = resolveScenario('attack the stray dog', w)
    expect(fight.state.combat).toBeTruthy()
    const w2 = advanceWorldTime(fight.state, 90)
    expect(ambientOf(w2)).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */
/* Renderer motion — patrol, shift, settle, glide                      */
/* ------------------------------------------------------------------ */

describe('ambient motion (pure)', () => {
  it('npcPatrol is bounded, deterministic, and mostly stillness with walking in it', () => {
    let sawMoving = false, sawStill = false, maxRun = 0, run = 0
    for (let t = 0; t <= 240; t += 0.25) {
      const p = npcPatrol(t, 42)
      expect(Math.abs(p.dx)).toBeLessThanOrEqual(0.95)
      expect(Math.abs(p.dz)).toBeLessThanOrEqual(0.39)
      if (p.moving) { sawMoving = true; run = 0 } else { sawStill = true; run += 0.25; maxRun = Math.max(maxRun, run) }
    }
    expect(sawMoving).toBe(true)
    expect(sawStill).toBe(true)
    expect(maxRun).toBeGreaterThanOrEqual(5) // a real pause, not a metronome
    expect(npcPatrol(37.5, 42)).toEqual(npcPatrol(37.5, 42))
  })

  it('boarShift stays at the wallow and roots while it holds', () => {
    let sawRoot = false
    for (let t = 0; t <= 120; t += 0.25) {
      const b = boarShift(t, 7)
      expect(Math.abs(b.dx)).toBeLessThanOrEqual(0.56)
      expect(Math.abs(b.dz)).toBeLessThanOrEqual(0.31)
      if (b.root > 0.3) sawRoot = true
    }
    expect(sawRoot).toBe(true)
  })

  it('settleOffset guarantees a readable separation', () => {
    /* coincident: pushed a full separation away, on some bearing */
    const c = settleOffset(2, 2, 2, 2, 3)
    expect(Math.hypot(c.dx, c.dz)).toBeCloseTo(SETTLE_SEPARATION, 5)
    /* too close: the pair ends exactly a separation apart */
    const near = settleOffset(0, 0, 0.4, 0)
    expect(Math.hypot(0.4 + near.dx, near.dz)).toBeCloseTo(SETTLE_SEPARATION, 5)
    /* far enough: untouched */
    expect(settleOffset(0, 0, 2.5, -1)).toEqual({ dx: 0, dz: 0 })
  })

  it('the ambient glide settles — brisk at first, never a snap, always arriving', () => {
    const dt = 1 / 60
    /* one frame of glide moves far less than one frame of ACTOR_SPEED */
    expect(ambientGlideStep(4, dt)).toBeLessThan(dt * ACTOR_SPEED)
    let remaining = 4
    for (let i = 0; i < 60 * 4; i++) remaining -= ambientGlideStep(remaining, dt)
    expect(remaining).toBeLessThan(0.01)
    expect(remaining).toBeGreaterThanOrEqual(0)
  })
})

/* ------------------------------------------------------------------ */
/* ORBIT — continuous in θ, faces in order                             */
/* ------------------------------------------------------------------ */

describe('orbit continuity', () => {
  const SAMPLES = 128
  const path = (x: number, z: number, px: number, pz: number) => {
    const pts: Array<{ sx: number; fy: number }> = []
    for (let i = 0; i <= SAMPLES; i++) {
      const th = (i / SAMPLES) * Math.PI * 2
      const p = cineProject(VIEW_W, x, z, VIEW_W / 2, px, pz, th)
      pts.push({ sx: p.sx, fy: p.fy })
    }
    return pts
  }
  it('no object jumps: per-step screen movement stays under the rotation bound', () => {
    const spots: Array<[number, number, number, number]> = [
      [-4.1, -1.8, 0, 3], // the shack, from spawn
      [1.5, -7.2, 0, 3], // Mara, from spawn
      ...STRANGE_LIGHT_ANCHORS.map(([x, z]) => [x, z, 0, 3] as [number, number, number, number]), // the lights, quarry spawn
      [2.6, -1.2, 0, -9.5], // Bramble, from Jacob's far-north ground
    ]
    for (const [x, z, px, pz] of spots) {
      const r = Math.hypot(x - px, z - pz)
      const pts = path(x, z, px, pz)
      for (let i = 1; i < pts.length; i++) {
        /* the fastest a point at radius r can sweep per step is
           r·Δθ on screen-x (×WORLD_PX) and r·Δθ in depth (×5px) */
        expect(Math.abs(pts[i].sx - pts[i - 1].sx), `sx jump at (${x},${z}) step ${i}`).toBeLessThanOrEqual(r * (Math.PI * 2 / SAMPLES) * 22 + 0.6)
        expect(Math.abs(pts[i].fy - pts[i - 1].fy), `fy jump at (${x},${z}) step ${i}`).toBeLessThanOrEqual(r * (Math.PI * 2 / SAMPLES) * 5 + 0.6)
      }
      /* and the path closes: a full revolution returns to the start */
      expect(pts[SAMPLES].sx).toBeCloseTo(pts[0].sx, 5)
      expect(pts[SAMPLES].fy).toBeCloseTo(pts[0].fy, 5)
    }
  })

  it('the face sequence around a revolution is orderly — four turns, no flicker', () => {
    const faces: string[] = []
    for (let i = 0; i <= 256; i++) {
      const th = (i / 256) * Math.PI * 2
      const f = orbitFaceFor(-4.1 - 0, -1.8 - 3, th)
      if (faces[faces.length - 1] !== f) faces.push(f)
    }
    /* front → a side → back → the other side → front again */
    expect(faces.length).toBe(5)
    expect(faces[0]).toBe('front')
    expect(faces[2]).toBe('back')
    expect(faces[4]).toBe('front')
    expect(new Set(faces.slice(0, 4)).size).toBe(4)
  })
})

/* ------------------------------------------------------------------ */
/* DRAW LEVEL — the standstill proof and the covering proof            */
/* ------------------------------------------------------------------ */

type Painted = { style: string; minX: number; minY: number; maxX: number; maxY: number }
const painted: Painted[] = []
const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()
function trackingCtx(canvas: HTMLCanvasElement) {
  let m = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  let path: Array<[number, number]> = []
  const apply = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const push = (style: unknown, pts: Array<[number, number]>) => {
    if (pts.length === 0) return
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    painted.push({ style: String(style), minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) })
  }
  const grad = { addColorStop: () => { /* noop */ } }
  const ctx: Record<string, unknown> = {
    canvas, fillStyle: '#000', globalAlpha: 1, filter: 'none', font: '', textAlign: 'left',
    fillRect(x: number, y: number, w: number, h: number) { push(ctx.fillStyle, [apply(x, y), apply(x + w, y), apply(x, y + h), apply(x + w, y + h)]) },
    clearRect: () => { /* noop */ }, drawImage: () => { /* noop */ }, fillText: () => { /* noop */ },
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    beginPath: () => { path = [] },
    moveTo(x: number, y: number) { path.push(apply(x, y)) },
    lineTo(x: number, y: number) { path.push(apply(x, y)) },
    closePath: () => { /* noop */ },
    fill: () => { if (path.length > 1) push(ctx.fillStyle, path) },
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
afterAll(() => { delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT })

const PLAYER_C = '#355c78'
const MARA_C = '#76516d'
function mark(frame: Painted[], style: string) {
  const hits = frame.filter(p => p.style === style)
  expect(hits.length, `paint for ${style}`).toBeGreaterThan(0)
  const minX = Math.min(...hits.map(p => p.minX)), maxX = Math.max(...hits.map(p => p.maxX))
  const minY = Math.min(...hits.map(p => p.minY)), maxY = Math.max(...hits.map(p => p.maxY))
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, bottom: maxY }
}

describe('the world, watched (draw level)', () => {
  it('twenty idle seconds in, Mara is somewhere else — the standstill is gone', async () => {
    const world: GameState = createWorld('Watcher', 'Wanderer') // clearing, player (0,3), Mara at her post
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<SceneView world={world} variant="main" width={VIEW_W} paused={false} />) })
    expect(pending).toBeTruthy()
    /* drive the component's own clock: 50ms frames. Its animation
       time runs at ANIM_SPEED, so 400 frames ≈ 20 real seconds of
       watching ≈ 60 animation-seconds — nearly two patrol cycles. */
    let t = 10000
    const step = () => {
      const cb = pending; pending = null
      if (!cb) throw new Error('render loop stopped')
      painted.length = 0
      cb(t)
      t += 50
      return [...painted]
    }
    const first = mark(step(), MARA_C)
    let maxDrift = 0
    for (let i = 0; i < 400; i++) {
      const f = step()
      if (i % 10 !== 0) continue
      const m = mark(f, MARA_C)
      maxDrift = Math.max(maxDrift, Math.abs(m.cx - first.cx), Math.abs(m.bottom - first.bottom))
    }
    expect(maxDrift).toBeGreaterThan(10) // she visibly went somewhere
    await act(async () => { root.unmount() })
  })

  it('a player standing exactly on Mara is not painted under her', async () => {
    const world: GameState = createWorld('Cover', 'Wanderer')
    const mara = world.npcs.find(n => n.id === 'mara-venn')!
    world.player.x = mara.x; world.player.z = mara.z // the covering case, exactly
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<SceneView world={world} variant="main" width={VIEW_W} paused={false} />) })
    const cb = pending; pending = null
    if (!cb) throw new Error('render loop stopped')
    painted.length = 0
    cb(10000)
    const p = mark([...painted], PLAYER_C)
    const m = mark([...painted], MARA_C)
    const separation = Math.hypot(m.cx - p.cx, m.cy - p.cy)
    expect(separation).toBeGreaterThan(9) // the settle drew them apart
    await act(async () => { root.unmount() })
  })
})
