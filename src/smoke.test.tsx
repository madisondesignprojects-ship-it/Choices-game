// @vitest-environment jsdom
/**
 * Smoke pass for the three-viewport dashboard.
 *
 * Mounts the real app in jsdom with a recording canvas stub (jsdom has no
 * 2d context) and plays the opening minutes: title → new game → three
 * canvases painting → travel → combat → journal → autosave.
 *
 * The cinematic assertion is geometric, not vibes: the player's tunic
 * rects recorded on the cinematic canvas must sit on the follow point
 * (the horizontal centre of the 176-wide view) across frames — including
 * after a travel — because the cinematic camera is glued to the player.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import App from './App'
import { ACTOR_SPEED, ANIM_SPEED, animRate, cineCamStep, CINE_FOLLOW_RATE, CINE_ORBIT_PERIOD_S, cineOrbitRotate, cineOrbitStep, cineProject, collectActors, dogProwl, drawMoon, drawViewmodel, fitUnit, FP_FOCAL, FP_HORIZON, fpGroundY, fpHalfFov, fpScale, GAME_BG, gazeProfile, gazeStep, mainCamStep, mainFigureScale, mainProject, mainStageScale, MAIN_ANCHOR_Y, MAIN_FOLLOW_RATE, MAIN_SKY_HORIZON, MAIN_ZOOM, ORBIT_DRIFT, playerScreenX, ridgeHeightAt, ROAD_DOG_POS, SIDE_W, stageFootY, stageScale, STAGE_FIGURE, STAGE_HORIZON, UNIT_W, VIEW_H, VIEW_W, WALK_CYCLE_RATE, WORLD_PX } from './scene'
import { createWorld, playerWeapon, resolveScenario, type GameState } from './engine'
import { deriveDeckActions, tileGridShape } from './deck'

type RectCall = { style: string; x: number; y: number; w: number; h: number }

async function speedUpHappening(host: HTMLElement) {
  /* Tap the narration box (4× reveal) and then POLL until the
   * revealed text equals the full line — the old version slept
   * len*9+200ms, a timing guess that asserted nothing about the
   * correspondence it claimed to test. Polling the actual DOM
   * state is the assertion: the reveal finishes, completely, and
   * the face stops speaking when it does. */
  const panel = host.querySelector('.deck-happening')!
  const fullText = host.querySelector('.deck-log .log-entry:last-child p')?.textContent ?? ''
  await act(async () => {
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const shown = host.querySelector('.deck-happening .deck-scene')?.textContent?.replace(/▍$/, '') ?? ''
    if (shown === fullText) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  }
  throw new Error(`narration reveal never completed: "${host.querySelector('.deck-happening .deck-scene')?.textContent}" vs "${fullText}"`)
}

const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()
function recordingCtx(canvas: HTMLCanvasElement) {
  const rects: RectCall[] = []
  const grad = { addColorStop: () => { /* noop */ } }
  const ctx: Record<string, unknown> = {
    canvas, fillStyle: '#000', globalAlpha: 1, filter: 'none', font: '', textAlign: 'left',
    __rects: rects,
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ style: String(ctx.fillStyle), x, y, w, h }) },
    clearRect: () => { /* noop */ }, drawImage: () => { /* noop */ }, fillText: () => { /* noop */ },
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    beginPath: () => { /* noop */ }, moveTo: () => { /* noop */ }, lineTo: () => { /* noop */ },
    closePath: () => { /* noop */ }, fill: () => { /* noop */ }, ellipse: () => { /* noop */ },
    save: () => { /* noop */ }, restore: () => { /* noop */ }, translate: () => { /* noop */ }, scale: () => { /* noop */ },
  }
  return ctx
}

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!ctxCache.has(this)) ctxCache.set(this, recordingCtx(this))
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
const settle = async (ms: number) => { await act(async () => { await sleep(ms) }) }

const rectsOf = (canvas: HTMLCanvasElement): RectCall[] =>
  ((canvas.getContext('2d') as unknown as { __rects: RectCall[] }).__rects)

const buttonByText = (text: string) =>
  [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(text))

/** Play is buttons only — there is no text field to type into. A
 * test acts the way a player acts: find the deck button for the
 * act (opening a collapsed group first if the button lives inside
 * one) and click it. Keys are the commands the retired typed line
 * took; the map is the button each command became. */
const DECK_LABELS: Record<string, string> = {
  /* the route tile is annotated with what waits at its end —
     at this point in a fresh game, Tomas's scarf is still lying
     at the quarry, and the tile says so */
  'travel to the quarry': "Travel to the Old Quarry (Tomas's scarf)",
  /* attacks collapse like approaches now: the dog is a child of
     the one Attack button, labelled by name alone */
  'attack the dog': 'The Feral Dog',
  'observe': 'Observe',
}
/** A deck button's label lives in its .deck-label span — the
 * button also carries a number span and an icon span, so the full
 * textContent is "7▸Travel", never just "Travel". */
const deckLabelOf = (el: HTMLElement): string =>
  el.querySelector('.deck-label')?.textContent?.trim() ?? ''

/** Finds a deck button by label through the box UI: the button
 * may sit in the grid, or inside an open box — boxes are opened
 * one at a time (backing out of a wrong one via its BACK button)
 * until the label shows. */
const findDeckButton = async (root: ParentNode, label: string): Promise<HTMLElement | undefined> => {
  const find = () => [...root.querySelectorAll<HTMLElement>('.deck-action')]
    .find(el => deckLabelOf(el) === label)
  let el = find()
  const tried = new Set<string>()
  for (let i = 0; i < 24 && !el; i++) {
    const back = root.querySelector<HTMLElement>('.deck-back-btn')
    if (back) { await act(async () => { back.click() }); el = find(); continue }
    const next = [...root.querySelectorAll<HTMLElement>('.deck-group-head')]
      .find(h => !tried.has(deckLabelOf(h)))
    if (!next) break
    tried.add(deckLabelOf(next))
    await act(async () => { next.click() })
    el = find()
  }
  return el
}

const submitAction = async (command: string) => {
  const label = DECK_LABELS[command] ?? command
  const el = await findDeckButton(document, label)
  expect(el, `a deck button labelled "${label}"`).not.toBeUndefined()
  await act(async () => { el!.click() })
}

/** The cold open's three verbs (Stage 1), played the way a new
 * player plays them — talk, look, then walk to the road — and a
 * wait for the walk to arrive, so the deck that follows is the
 * ordinary one. The walk is real (the figure crosses the clearing
 * at ACTOR_SPEED to the road exit, ~0.85 s), so the poll waits up
 * to 10 s for the road deck's Approach tile. The cold-open veil
 * is dismissed first: a tap anywhere lifts it, the way a player
 * lifts it. */
const playOpening = async () => {
  const coldOpen = document.querySelector<HTMLElement>('.cold-open')
  if (coldOpen) await act(async () => { coldOpen.click() })
  await submitAction('Talk to Bramble')
  await submitAction('Look at the Road')
  await submitAction('Walk to the Road')
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const labels = [...document.querySelectorAll<HTMLElement>('.deck-list .deck-action')]
      .map(el => el.querySelector('.deck-label')?.textContent?.trim())
    if (labels.includes('Approach')) return
    await settle(100)
  }
  throw new Error('the opening walk never arrived on the road')
}

describe('cinematic camera math', () => {
  it('converges onto the player and holds the follow point', () => {
    let cam = -14 // camera starts far from the player
    const playerX = 3.25
    for (let i = 0; i < 300; i++) cam = cineCamStep(cam, playerX)
    expect(Math.abs(playerScreenX(264, playerX, cam) - 132)).toBeLessThan(0.5)
    // and once centred, further steps do not drift
    for (let i = 0; i < 60; i++) cam = cineCamStep(cam, playerX)
    expect(Math.abs(playerScreenX(264, playerX, cam) - 132)).toBeLessThan(0.5)
  })

  it('the prowling dog stays on its post and actually moves', () => {
    let min = Infinity, max = -Infinity
    for (let t = 0; t < 32; t += 0.25) {
      const p = dogProwl(t)
      expect(Math.abs(p.dx)).toBeLessThanOrEqual(0.9)
      expect(Math.abs(p.dz)).toBeLessThanOrEqual(0.25)
      min = Math.min(min, p.dx); max = Math.max(max, p.dx)
    }
    expect(max - min).toBeGreaterThan(1.5) // it paces the full patrol
  })
})

describe('main camera — third person, close behind the player (Valheim / Grounded round)', () => {
  /* Jacob: "I still want the main camera to look more like Valheim or
     Grounded." The wide resting stage is gone from the centre display:
     the camera follows the player tightly, the player is pinned big at
     (centre, MAIN_ANCHOR_Y) by one uniform hero transform of the stage
     rendering, and the world towers around them. These assertions pin
     that geometry through mainProject — the closed form of the exact
     transform the renderer applies. */
  it('the follow converges and the player sits on the anchor: centre, lower foreground', () => {
    let cam = -14 // camera starts far from the player
    const playerX = 3.25
    for (let i = 0; i < 300; i++) cam = mainCamStep(cam, playerX)
    expect(Math.abs(cam - playerX)).toBeLessThan(0.01)
    const p = mainProject(VIEW_W, playerX, 3, cam, 3)
    expect(p.sx).toBeCloseTo(VIEW_W / 2, 1) // horizontally centred, always
    expect(p.fy).toBe(MAIN_ANCHOR_Y) // feet pinned on the anchor
    expect(MAIN_ANCHOR_Y).toBeGreaterThan(VIEW_H * 0.82) // the lower foreground, not the middle distance
    // the main follow is tighter than the cinematic one, same lerp form
    expect(MAIN_FOLLOW_RATE).toBeGreaterThan(CINE_FOLLOW_RATE)
    /* the step applies the ×3-effective rate (animRate), not the raw
       base rate — see the ×3 round block below */
    expect(mainCamStep(0, 10)).toBeCloseTo(10 * animRate(MAIN_FOLLOW_RATE), 10)
  })

  it('the player is BIG — over 40% of the frame — the mountains live in a fixed band at the very top, and the world towers past it', () => {
    const PERSON_NATIVE_H = 30 // drawPerson, foot to hood top
    const player = mainProject(VIEW_W, 0, 3, 0, 3)
    const playerH = PERSON_NATIVE_H * player.figureScale
    expect(playerH).toBeGreaterThanOrEqual(108) // 40% of the frame at spawn (composition round 2: MAIN_ZOOM 2.5 + mainStageScale)
    expect(playerH / VIEW_H).toBeGreaterThan(0.4) // Jacob: "still zoomed way out and needs to be closer"
    expect(player.fy - playerH).toBeGreaterThan(100) // head in frame, in the middle band
    /* the mountains' base line is a SCREEN-space constant now, not a
       function of where the player stands: the band owns the top
       ~23% of the frame at every depth, and the player's head clears
       its base by a wide margin of open sky and ground at spawn */
    expect(MAIN_SKY_HORIZON).toBeLessThan(VIEW_H * 0.25)
    expect(player.fy - playerH).toBeGreaterThan(MAIN_SKY_HORIZON + 40)
    /* and the player stays big at the far edge of the world, where
       the old framing shrank him to ~28% inside the slid-down ridge
       band (Jacob's laptop photo): the compressed depth scale holds
       him at ~38% even at z=-12 */
    expect(PERSON_NATIVE_H * mainFigureScale(-12) / VIEW_H).toBeGreaterThan(0.35)
    expect(mainStageScale(-12)).toBeGreaterThan(stageScale(-12)) // compressed: far figures shrink less in the hero framing
    /* a clearing tree (canopy apex 42 native over its foot, size 1.15,
       at z=-6) rises well past the band's base into the sky — the world
       is tall against the player, Grounded-style */
    const tree = mainProject(VIEW_W, -7, -6, 0, 3)
    expect(tree.fy - 42 * 1.15 * tree.figureScale).toBeLessThan(MAIN_SKY_HORIZON - 25)
    /* the shack (42 native, at z=-1.8): its roof crosses the band line too */
    const shack = mainProject(VIEW_W, -4.1, -1.8, 0, 3)
    expect(shack.fy - 42 * shack.figureScale).toBeLessThan(MAIN_SKY_HORIZON)
  })

  it('NPC positions are the engine offsets from the player, through the one projection', () => {
    /* Mara stands at (1.5, -7.2) with the player at (0, 3): she must
       land exactly 1.5 world units east and 10.2 units farther through
       the SAME map that anchors the player — the follow camera frames
       the player, it does not re-place anyone else. */
    const player = mainProject(VIEW_W, 0, 3, 0, 3)
    const mara = mainProject(VIEW_W, 1.5, -7.2, 0, 3)
    expect(mara.sx - player.sx).toBeCloseTo(1.5 * WORLD_PX * MAIN_ZOOM, 5)
    expect(mara.fy).toBeCloseTo(MAIN_ANCHOR_Y + (stageFootY(-7.2) - stageFootY(3)) * MAIN_ZOOM, 5)
    expect(mara.figureScale).toBeLessThan(player.figureScale) // farther = smaller, still
  })
})

describe('spacing + world speed + detail (spread-out round)', () => {
  /* Jacob, happy with the Valheim/Grounded camera, asked for three
     things on top of it: more detailed 2D pixels, a faster-moving
     world (matched to the first-person look-around speed), and
     spacing — points that are far apart in the world rendered
     squished together; he wants them spread out, the game BIG. */
  it('spacing: a world unit is worth more screen, on both axes', () => {
    /* horizontally: 22px per unit on the stage, 55px through the
       main camera's hero framing (was 18 / 27, then 41.8 at zoom 1.9) */
    expect(WORLD_PX).toBe(22)
    expect(WORLD_PX * MAIN_ZOOM).toBeCloseTo(55, 1)
    /* depth was the real squish: the stageFootY slope is the px a
       z-unit buys vertically — 3.55 → 5.0 on the stage, 12.5 through
       the main framing at zoom 2.5 */
    expect((stageFootY(0) - stageFootY(-6)) / 6).toBeCloseTo(5.0, 5)
    /* Mara (z=-7.2) and Bramble (z=-1.2) stand six depth-units apart
       in the clearing: in the main view their feet now separate by
       75px (was 57 at zoom 1.9, ~32 before the spacing round) — open
       ground between them, not a stack */
    const mara = mainProject(VIEW_W, 1.5, -7.2, 0, 3)
    const bramble = mainProject(VIEW_W, 2.6, -1.2, 0, 3)
    expect(Math.abs(bramble.fy - mara.fy)).toBeCloseTo(75, 1)
    /* and size itself argues distance: the depth scale range widened */
    expect(stageScale(-12)).toBeCloseTo(0.55, 5) // far, was 0.60
    expect(stageScale(8)).toBeCloseTo(1.19, 2) // near, was ≈1.03
  })

  it('spacing: bigness costs landmarks in frame — but never anyone you can talk to', () => {
    /* a same-depth NPC leaves the main frame between 4 and 5 units
       east of the player (240px ÷ 55px ≈ 4.4 — composition round 2's
       closer zoom narrowed the window from ≈5.7): the world is big
       and most of it is elsewhere. Talking range is inside that —
       name labels show under 3.2 units — so anyone in conversation
       range is inside the frame. */
    expect(mainProject(VIEW_W, 4, 3, 0, 3).sx).toBeLessThan(VIEW_W) // 4 units east: on screen
    expect(mainProject(VIEW_W, 5, 3, 0, 3).sx).toBeGreaterThan(VIEW_W) // 5 units east: genuinely elsewhere
    expect(mainProject(VIEW_W, 3.2, 3, 0, 3).sx).toBeLessThan(VIEW_W) // talking range stays in frame
  })

  it('world speed: actors stride at FP pace, and the main camera settles like the FP facing', () => {
    expect(ACTOR_SPEED).toBe(13.8) // units/s: 4.6 ×3 in the ×3 round below (was 2.4 originally) — a 10-unit walk is now ~0.7s of striding
    /* the walk cycle speeds up WITH the travel: same stride length
       per unit (phase rate ÷ speed ≈ the old 16 ÷ 2.4), so legs move
       faster because the actor does */
    expect(WALK_CYCLE_RATE / ACTOR_SPEED).toBeCloseTo(16 / 2.4, 0)
    /* the main follow more than doubled (0.14 → 0.30/frame): it
       settles in roughly the FP facing's time — a second of travel
       leaves it essentially converged — while the cinematic camera
       deliberately keeps its slow 0.09 drift */
    expect(MAIN_FOLLOW_RATE).toBe(0.3)
    expect(CINE_FOLLOW_RATE).toBe(0.09)
    let cam = -20
    for (let i = 0; i < 60; i++) cam = mainCamStep(cam, 0)
    expect(Math.abs(cam)).toBeLessThan(0.01)
  })

  it('detail: the figures are drawn in four tones now — a deep tone per character', () => {
    /* The detail round added a fourth (deep) tone to every figure's
       palette, wired through drawPerson's deep edge. Pin the palette
       entries in the source, the way the layout tests pin the CSS. */
    const src = readFileSync(join(process.cwd(), 'src/scene.tsx'), 'utf8')
    for (const tone of ['#1a3247', '#46303e', '#4e271e']) expect(src).toContain(`deep: '${tone}'`) // player, Mara, Derren
    expect(src).toContain('FOUR tones per') // the art header documents the new standard
  })
})

describe('animation speed ×3 + faster cinematic orbit (×3 round)', () => {
  /* Jacob: "the characters are moving slow. The animations are slow
     in the cinematic and third person. I want all animations sped up
     by 3 and also I want a much faster rotating camera for the
     cinematic box." One global factor at the timing sources. */
  it('the global factor is 3, and travel + walk cycle are the old values ×3', () => {
    expect(ANIM_SPEED).toBe(3)
    expect(ACTOR_SPEED).toBeCloseTo(4.6 * ANIM_SPEED, 10) // 13.8 units/s
    expect(WALK_CYCLE_RATE).toBe(30 * ANIM_SPEED) // 90 rad/s
    /* stride length per unit travelled is unchanged: legs move
       faster because the actor does, not because it skates */
    expect(WALK_CYCLE_RATE / ACTOR_SPEED).toBeCloseTo(30 / 4.6, 1)
  })

  it('camera follows converge 3× faster through animRate, base rates unchanged', () => {
    expect(MAIN_FOLLOW_RATE).toBe(0.3) // the pre-×3 base rates stay the documented constants
    expect(CINE_FOLLOW_RATE).toBe(0.09)
    expect(animRate(MAIN_FOLLOW_RATE)).toBeCloseTo(1 - Math.pow(0.7, 3), 10) // ≈0.657/frame
    expect(animRate(CINE_FOLLOW_RATE)).toBeCloseTo(1 - Math.pow(0.91, 3), 10) // ≈0.246/frame
    expect(mainCamStep(0, 10)).toBeCloseTo(10 * animRate(MAIN_FOLLOW_RATE), 10)
    expect(cineCamStep(0, 10)).toBeCloseTo(10 * animRate(CINE_FOLLOW_RATE), 10)
    /* convergence: the main follow now settles in a third of the frames */
    let cam = -20
    for (let i = 0; i < 20; i++) cam = mainCamStep(cam, 0)
    expect(Math.abs(cam)).toBeLessThan(0.01)
  })

  it('the cinematic orbit is a real revolution: one direction, a full 360° per period, layered drift', () => {
    /* Jacob: "still is not doing a 360 pan around like a drone or
       helicopter would around a major crash." The old orbit was a
       sway — sin(phase) rocking the layers ±11px and back. The phase
       is now an angle that only ever advances: at full velocity it
       gains exactly 2π per period, and the period is a drone's
       circling pace, on the order of 20–30 seconds. */
    expect(CINE_ORBIT_PERIOD_S).toBeGreaterThanOrEqual(20)
    expect(CINE_ORBIT_PERIOD_S).toBeLessThanOrEqual(30)
    let phase = 0
    for (let t = 0; t < CINE_ORBIT_PERIOD_S * 60; t++) {
      const next = cineOrbitStep(phase, 1, 1 / 60)
      expect(next).toBeGreaterThan(phase) // never reverses, never rocks back
      phase = next
    }
    expect(phase).toBeCloseTo(Math.PI * 2, 6) // exactly one full turn per period
    /* the layers drift at depth-ordered speeds — far slowest, near
       fastest — so the revolution has real parallax */
    expect(ORBIT_DRIFT[0]).toBeLessThan(ORBIT_DRIFT[1])
    expect(ORBIT_DRIFT[1]).toBeLessThan(ORBIT_DRIFT[2])
    /* and the drift actually moves the mountains: after one full
       revolution's worth of near-layer drift, the profile sampled at
       a fixed screen x is a different range than it was */
    const before = [0, 40, 90, 150, 230, 310, 420].map(x => ridgeHeightAt(1, x))
    const after = [0, 40, 90, 150, 230, 310, 420].map(x => ridgeHeightAt(1, x + ORBIT_DRIFT[1] * Math.PI * 2))
    expect(after).not.toEqual(before)
  })

  it('the orbit rotates the WORLD: an object east of the player swings behind, around, and in front', () => {
    /* Jacob confirmed the flaw in the layer-drift orbit exactly:
       "the background is scrolling" while the shack, trees and NPCs
       stayed fixed relative to the player. The cinematic projection
       (cineProject) now rotates every world point around the player:
       the rotated x is the screen offset, the rotated z is the depth
       the stage machinery reads — foot line, scale, draw order. A
       full swing per object per revolution, not a sway. */
    const A = SIDE_W / 2 // the follow point of the 176-wide cinematic view, converged
    const east = (th: number) => cineProject(SIDE_W, 4, 3, A, 0, 3, th) // 4 units east, same depth
    const t0 = east(0)
    expect(t0.sx).toBeCloseTo(A + 4 * WORLD_PX, 6) // east side, at the player's depth
    expect(t0.rz).toBeCloseTo(0, 6)
    expect(t0.fy).toBe(stageFootY(3))
    /* θ=π/2: BEHIND the player — centred on the anchor, feet HIGHER
       (drawn up-screen), figure SMALLER, negative rotated depth */
    const behind = east(Math.PI / 2)
    expect(behind.rz).toBeCloseTo(-4, 6)
    expect(behind.sx).toBeCloseTo(A, 6)
    expect(behind.fy).toBeLessThan(t0.fy)
    expect(behind.figureScale).toBeLessThan(t0.figureScale)
    expect(behind.zeff).toBeLessThan(3) // sorts before the player: drawn behind
    /* θ=π: the WEST side now, back at the player's own depth */
    const west = east(Math.PI)
    expect(west.sx).toBeCloseTo(A - 4 * WORLD_PX, 6)
    expect(west.rz).toBeCloseTo(0, 6)
    expect(west.fy).toBeCloseTo(t0.fy, 6)
    /* θ=3π/2: IN FRONT — centred, feet LOWER, figure LARGER,
       positive rotated depth, sorts after the player: drawn over */
    const front = east(3 * Math.PI / 2)
    expect(front.rz).toBeCloseTo(4, 6)
    expect(front.sx).toBeCloseTo(A, 6)
    expect(front.fy).toBeGreaterThan(t0.fy)
    expect(front.figureScale).toBeGreaterThan(t0.figureScale)
    expect(front.zeff).toBeGreaterThan(3)
    /* θ=2π: exactly back where it started — a revolution, closed */
    const again = east(Math.PI * 2)
    expect(again.sx).toBeCloseTo(t0.sx, 6)
    expect(again.fy).toBeCloseTo(t0.fy, 6)
    expect(again.rz).toBeCloseTo(0, 6)
    /* and the swing is continuous through the quadrants, never a
       rock back: sx decreases monotonically from east to west over
       the first half-turn */
    let prev = Infinity
    for (let th = 0; th <= Math.PI; th += 0.1) {
      const sx = east(th).sx
      expect(sx).toBeLessThanOrEqual(prev + 1e-9)
      prev = sx
    }
  })

  it('the player is invariant across the whole cinematic orbit — and an object at the player never NaNs', () => {
    /* the pinned subject: offset (0, 0) rotates to itself at every
       angle, so the follow point IS the player's screen position for
       the entire revolution */
    for (const th of [0, 0.7, Math.PI / 2, Math.PI, 3 * Math.PI / 2, 5.9, Math.PI * 2]) {
      const p = cineProject(SIDE_W, 0, 3, SIDE_W / 2, 0, 3, th)
      expect(p.sx).toBeCloseTo(SIDE_W / 2, 9)
      expect(p.fy).toBe(stageFootY(3))
      expect(p.rz).toBeCloseTo(0, 9)
      expect(Number.isFinite(p.sx) && Number.isFinite(p.fy) && Number.isFinite(p.figureScale)).toBe(true)
      const at = cineOrbitRotate(0, 0, th)
      expect(at.rx).toBeCloseTo(0, 12)
      expect(at.rz).toBeCloseTo(0, 12)
    }
  })

  it('the renderer projects the cinematic world through cineProject', () => {
    /* the draw loop's per-frame projection is the orbit projection
       for the cinematic variant — props, actors and corpses alike
       (they all flow through proj/P in the y-sorted pass) */
    const src = readFileSync(join(process.cwd(), 'src/scene.tsx'), 'utf8')
    expect(src).toContain('cineProject(W, x, z, anchorX, playerR.x, playerR.z, cine.phase)')
    expect(src).toContain("if (variant !== 'cine') return { sx: projX(x, camX, 1), fy: footY(z), zeff: z }")
  })

  it('ridge profiles are smooth ranges that never dip below their line', () => {
    /* the ranges are functions of position (ridgeHeightAt): crests
       are always above the horizon line they stand on (height > 0),
       bounded by the layer's amplitude, and smooth — adjacent
       samples never jump, so drift and parallax slide them without
       tearing. This is the property that replaced the old
       hand-clamped polygons. */
    for (let layer = 0; layer < 3; layer++) {
      let prev = ridgeHeightAt(layer, -600)
      expect(prev).toBeGreaterThan(0)
      for (let x = -599.5; x <= 600; x += 0.5) {
        const h = ridgeHeightAt(layer, x)
        expect(h).toBeGreaterThan(0)
        expect(h).toBeLessThanOrEqual(40)
        expect(Math.abs(h - prev)).toBeLessThan(1.2)
        prev = h
      }
    }
  })

  it('both render loops run on animation time — the ×3 is at the clock source', () => {
    const src = readFileSync(join(process.cwd(), 'src/scene.tsx'), 'utf8')
    /* SceneView and FirstPersonView each take their clock from
       (t / 1000) * ANIM_SPEED, so every cycle they drive inherits
       the factor — no per-animation constant can be left behind */
    expect(src.split('(t / 1000) * ANIM_SPEED').length - 1).toBe(2)
    expect(src).toContain('cineOrbitStep(cine.phase, cine.vel, dt)')
  })
})

describe('creature rendering rules (playtest fix round)', () => {
  it('a dead dog is collected as a corpse in the quarry — never as a standing figure', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.creatures.find(c => c.id === 'quarry-dog')!.alive = false
    const dog = collectActors(world).find(a => a.id === 'quarry-dog')
    expect(dog).toBeDefined()
    expect(dog!.dead).toBe(true)
    expect(dog!.alive).toBe(false)
  })

  it('a dog that fled today is not collected at all while it is gone', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    const dog = world.creatures.find(c => c.id === 'quarry-dog')!
    dog.fledDay = world.day
    expect(collectActors(world).some(a => a.id === 'quarry-dog')).toBe(false)
    // ...and it is back on its ground tomorrow.
    world.day += 1
    expect(collectActors(world).some(a => a.id === 'quarry-dog' && a.alive)).toBe(true)
  })

  it('a boar the PLAYER fled from stays on its ground (only a boar that fled leaves)', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    world.flags.push('fled_from_track-boar')
    const boar = collectActors(world).find(a => a.id === 'track-boar')
    expect(boar).toBeDefined()
    expect(boar!.alive).toBe(true)
    expect(boar!.dead).toBeFalsy()
  })

  it('a dead boar is collected as a corpse on the track', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    world.creatures.find(c => c.id === 'track-boar')!.alive = false
    const boar = collectActors(world).find(a => a.id === 'track-boar')
    expect(boar!.dead).toBe(true)
  })

  it('the stray dog stands on the track a little way down from the clearing (the first enemy)', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    const dog = collectActors(world).find(a => a.id === 'road-dog')
    expect(dog).toBeDefined()
    expect(dog!.kind).toBe('dog') // renders — and prowls — exactly like the quarry dog, in every view
    expect(dog!.x).toBe(ROAD_DOG_POS[0])
    expect(dog!.z).toBe(ROAD_DOG_POS[1])
    /* ~13 paces from where the player steps onto the road at (0, -2):
       met in the first minutes, visible before it is on top of you —
       and on its own ground, well short of the boar's further east. */
    const pacesFromEntry = Math.hypot(dog!.x - 0, dog!.z - (-2)) * 5
    expect(pacesFromEntry).toBeGreaterThan(10)
    expect(pacesFromEntry).toBeLessThan(20)
    expect(Math.hypot(dog!.x - 5.5, dog!.z - (-6))).toBeGreaterThan(4)
  })

  it('a dead stray dog is collected as a corpse on the track; one that fled today is gone', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    world.creatures.find(c => c.id === 'road-dog')!.alive = false
    expect(collectActors(world).find(a => a.id === 'road-dog')!.dead).toBe(true)
    const world2 = createWorld('Rowan', 'Wanderer')
    world2.scene = 'road'
    world2.creatures.find(c => c.id === 'road-dog')!.fledDay = world2.day
    expect(collectActors(world2).some(a => a.id === 'road-dog')).toBe(false)
  })

  it('the moon is rasterised as a disc of varying row widths, not a square', () => {
    const rows: Array<{ style: string; x: number; y: number; w: number; h: number }> = []
    const ctx = {
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) { rows.push({ style: String(this.fillStyle), x, y, w, h }) },
    }
    drawMoon(ctx as unknown as CanvasRenderingContext2D, 100, 50, 7)
    const body = rows.filter(r => r.style === '#e8dfc2')
    expect(body.length).toBe(15) // one row per pixel of diameter
    expect(Math.max(...body.map(r => r.w))).toBe(15) // widest at the middle row
    expect(Math.min(...body.map(r => r.w))).toBe(1) // a point at top and bottom
    // and nothing in the whole drawing is a big filled square
    expect(rows.some(r => r.w >= 13 && r.h >= 13)).toBe(false)
  })
})

describe('ground-level stage + first-person viewmodel (playtest round 2)', () => {
  it('the stage is a true ground view: low horizon, feet ON the horizon, readable figures', () => {
    /* The first ground-camera round still read as an air view in the
       clearing, and the numbers said why: horizon at 96 put a 174px
       ground plane (64% of the frame) under the sky, the farthest feet
       stood ~108px below the horizon across a moat of empty dirt, and
       a person rendered ~20px tall. These assertions pin the fix. */
    expect(STAGE_HORIZON).toBeGreaterThan(VIEW_H * 0.6) // horizon low: sky owns the frame
    expect(VIEW_H - STAGE_HORIZON).toBeLessThan(100) // the ground is a band, not a plane (was 174px)
    expect(stageFootY(-12) - STAGE_HORIZON).toBeLessThanOrEqual(10) // farthest feet land ON the horizon (was ~108px below it)
    expect(stageFootY(8)).toBeGreaterThan(VIEW_H - 20) // near feet reach the bottom edge
    expect(stageScale(-12)).toBeLessThan(stageScale(8)) // far = smaller, near = larger
    expect(stageScale(-12)).toBeGreaterThanOrEqual(0.55)
    expect(stageScale(8)).toBeLessThan(1.2) // the spacing round widened the depth range (0.55 far → 1.19 near); cap was 1.1 at the old 0.60 → 1.03 range
    /* a person is 30px tall natively (drawPerson, foot to hood top):
       at the baseline she must render at readable size — and a far
       figure's head must cross the horizon into the sky, the way a
       person stands against the distance at ground level */
    const PERSON_NATIVE_H = 30
    expect(PERSON_NATIVE_H * stageScale(0) * STAGE_FIGURE).toBeGreaterThanOrEqual(40) // was ~20px
    expect(stageFootY(-7.2) - PERSON_NATIVE_H * stageScale(-7.2) * STAGE_FIGURE).toBeLessThan(STAGE_HORIZON) // Mara's head is in the sky
  })

  const fakeCtx = () => {
    const rows: Array<{ style: string; x: number; y: number; w: number; h: number }> = []
    const polys: string[] = []
    const ctx = {
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) { rows.push({ style: String(this.fillStyle), x, y, w, h }) },
      beginPath() { /* noop */ }, moveTo() { /* noop */ }, lineTo() { /* noop */ }, closePath() { /* noop */ },
      fill() { polys.push(String(this.fillStyle)) },
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, rows, polys }
  }

  it('the viewmodel draws the held blade — and loses it when the blade is thrown', () => {
    const world = createWorld('Rowan', 'Wanderer') // starts holding a hunting knife
    expect(playerWeapon(world).kind).toBe('blade')
    const held = fakeCtx()
    drawViewmodel(held.ctx, 264, 270, playerWeapon(world).kind, false, 0, 0)
    expect(held.polys).toContain('#c9ced6') // steel in frame

    world.player.inventory = world.player.inventory.filter(i => i !== 'hunting knife')
    expect(playerWeapon(world).kind).toBe('fists') // thrown: out of the hand
    const thrown = fakeCtx()
    drawViewmodel(thrown.ctx, 264, 270, playerWeapon(world).kind, false, 0, 0)
    expect(thrown.polys).not.toContain('#c9ced6') // no steel in frame
  })

  it('the viewmodel follows the weapon tiers and the shield only when carried', () => {
    const world = createWorld('Rowan', 'Soldier') // dented dagger + wooden shield
    expect(playerWeapon(world).kind).toBe('blade')
    const withShield = fakeCtx()
    drawViewmodel(withShield.ctx, 264, 270, 'branch', world.player.inventory.includes('wooden shield'), 0, 0)
    expect(withShield.rows.some(r => r.style === '#8b8f96')).toBe(true) // shield boss
    const noShield = fakeCtx()
    drawViewmodel(noShield.ctx, 264, 270, 'branch', false, 0, 0)
    expect(noShield.rows.some(r => r.style === '#8b8f96')).toBe(false)
    const branch = fakeCtx()
    drawViewmodel(branch.ctx, 264, 270, 'branch', false, 0, 0)
    expect(branch.polys).toContain('#6d5138') // the club itself
    world.player.inventory = ['waterskin']
    expect(playerWeapon(world).kind).toBe('fists')
  })

  it('the nervous gaze scans wider and faster in combat and at night than in safe daylight', () => {
    const combat = gazeProfile(true, false), night = gazeProfile(false, true), day = gazeProfile(false, false)
    expect(combat.amp).toBeGreaterThan(night.amp)
    expect(night.amp).toBeGreaterThan(day.amp)
    expect(combat.dwellMax).toBeLessThan(night.dwellMax)
    expect(night.dwellMax).toBeLessThan(day.dwellMin)
    // a step eases toward the target without teleporting, and a due
    // switch picks a new target inside the profile's amplitude
    const stepped = gazeStep({ offset: 0, target: 0.4, next: 99 }, 1, 0.016, false, false, () => 0.5)
    expect(stepped.offset).toBeGreaterThan(0)
    expect(stepped.offset).toBeLessThan(0.4)
    const switched = gazeStep({ offset: 0, target: 0, next: 0 }, 5, 0.016, true, false, () => 0.999)
    expect(Math.abs(switched.target)).toBeLessThanOrEqual(gazeProfile(true, false).amp)
    expect(switched.next).toBeGreaterThan(5)
  })
})

describe('mobile interaction layer (iPhone fix round)', () => {
  /* Vitest stubs CSS imports, so the stylesheet is read from disk —
     the suite always runs from the package root. */
  const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8')
  const ruleBody = (selector: string): string => {
    const at = css.indexOf(selector)
    expect(at, `rule for ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', at)
    const close = css.indexOf('}', open)
    return css.slice(open + 1, close)
  }
  const fontSizeOf = (selector: string): number => {
    const m = ruleBody(selector).match(/font-size:\s*([\d.]+)px/)
    expect(m, `font-size in ${selector}`).not.toBeNull()
    return Number(m![1])
  }

  it('the create-screen selects are at least 16px, so iOS Safari never auto-zooms on focus', () => {
    /* The game has no text fields at all any more — the name is
       picked from buttons — so the selects are the only form
       controls left that could trigger the zoom. */
    expect(fontSizeOf('.create-card select')).toBeGreaterThanOrEqual(16)
  })

  it('taps are manipulation-only (no double-tap zoom delay) and the page cannot rubber-band away', () => {
    expect(css).toContain('touch-action: manipulation')
    expect(css).toContain('overscroll-behavior: none')
    expect(ruleBody('.overlay-body')).toContain('overscroll-behavior: contain')
  })

  it('decorative layers never intercept touches', () => {
    expect(ruleBody('.scene-canvas')).toContain('pointer-events: none')
    expect(ruleBody('.title-veil')).toContain('pointer-events: none')
    expect(ruleBody('.view-label')).toContain('pointer-events: none')
    expect(ruleBody('.character-halo')).toContain('pointer-events: none')
    expect(ruleBody('.character-ground')).toContain('pointer-events: none')
  })

  it('the shells size from the visual viewport, and no keyboard mode remains', () => {
    expect(ruleBody('.game-shell')).toContain('var(--app-height')
    expect(ruleBody('.title-shell')).toContain('var(--app-height')
    /* the kb-open rules existed only to serve the typed line; the
       line is gone, and so are they */
    expect(css).not.toContain('kb-open')
  })

  it('coarse pointers get full 44px hit areas on the essential controls', () => {
    const at = css.indexOf('@media (any-pointer: coarse)')
    expect(at).toBeGreaterThanOrEqual(0)
    const block = css.slice(at)
    expect(block).toContain('min-height: 44px') // title / deck / rail buttons
    expect(block).toContain('min-width: 44px') // overlay close button
    expect(block).toMatch(/\.create-card select\s*\{\s*font-size: 16px/)
  })

  it('iPads get the desktop layout, not a third composition (Jacob’s refinement)', () => {
    /* The dashboard unit needs ≈1016px at integer scale 1, so portrait
       viewports up to 1015px — iPad portrait (768–834px) included —
       get the rotate prompt; every landscape iPad (≥1024px) and the
       1024px-wide portrait iPad Pro run the unmodified desktop rules. */
    expect(css).toContain('@media (orientation: portrait) and (max-width: 1015px)')
    /* The ledger spans the full available width at any size —
       Jacob asked for the bottom band to stretch out edge to edge,
       so there is no readable-measure cap on it. (Matched at line
       start: media-query overrides share the selector name.) */
    const panelAt = css.search(/(^|\n)\.ledger \{/)
    expect(panelAt).toBeGreaterThanOrEqual(0)
    expect(css.slice(panelAt, panelAt + 700)).toContain('width: 100%')
    expect(css.slice(panelAt, panelAt + 700)).not.toContain('width: min(')
    /* The touch layer keys on ANY coarse pointer, so an iPad with a
       trackpad attached still counts as a touch device. */
    expect(css).toContain('@media (any-pointer: coarse)')
    expect(css).not.toContain('@media (pointer: coarse)')
  })

  it('hover styles exist only where hover exists — touch never sees a stuck hover', () => {
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const hoverAt = noComments.indexOf('@media (hover: hover)')
    expect(hoverAt).toBeGreaterThanOrEqual(0)
    expect(noComments.slice(0, hoverAt)).not.toContain(':hover')
    expect(noComments.slice(hoverAt)).toContain('.inventory-item:hover')
  })
})

describe('camera pull-back (zoom-out round)', () => {
  it('the third-person views show half again as much world across the frame', () => {
    expect(WORLD_PX).toBe(22) // was 27 in the oldest build, then 18 — the spacing round raised it to spread points apart (see below)
    expect(VIEW_W / WORLD_PX).toBeCloseTo(21.8, 1) // main diorama across, was ≈26.7 units at 18px
    expect(SIDE_W / WORLD_PX).toBeCloseTo(8, 1) // cinematic across, was ≈12 units at 264px — the point-and-click round narrowed the side strips so Main could grow (see below)
    /* figures do NOT shrink with the widened window any more: they are
       drawn at STAGE_FIGURE, oversized against the window scale — the
       ground-view round decoupled figure size from window size */
    expect(STAGE_FIGURE).toBe(1.6)
    // the follow point math is scale-consistent: centred stays centred
    expect(playerScreenX(480, 2, 2)).toBe(240)
    expect(playerScreenX(264, 2, 2)).toBe(132)
  })

  it('the first-person lens keeps its focal — the narrower strip shows a narrower slice (≈83°)', () => {
    /* The lens itself did not change (focal still 100, as widened
       from 132 in the ≈106° round): the point-and-click round
       narrowed the side strips from 264 to 176, so the same lens
       in a narrower window spans less angle — a crop, not a new
       lens. Figure spacing and the FP distance calibration are
       untouched by it; only the slice shown is narrower. */
    expect(FP_FOCAL).toBe(100) // was 132 (≈90°), then 100 (≈106° at 264 wide)
    const halfDeg = (fpHalfFov() * 180) / Math.PI
    expect(halfDeg).toBeGreaterThan(38)
    expect(halfDeg).toBeLessThan(45)
  })
})

describe('cross-view distance agreement (FP calibrated to the main view)', () => {
  /* Jacob: "the house on my first person screen looks wayyyyy
     further than the middle." Measured before the fix, from the
     player's start: the shack stood 92.5px tall in the main view
     and 24.8px in FP (27% of the size), and its feet sat 85.5px
     below the main view's horizon against 30.8px in FP — both cues
     read "much farther" in first person. FP's depth law (2.7 / fwd,
     a true pinhole falloff) was replaced by one fitted to the main
     view's figure scale; these tests pin the AGREEMENT across a
     range of distances, not one tuned point.
   *
   * CLOSE-CAMERA ROUND UPDATE: the main camera has since moved
   * closer (MAIN_ZOOM 1.5 → 1.9, then 2.5 in composition round 2,
   * which also compressed the main view's figure depth scale). Those
   * rounds were scoped to the centre display, so FP's law was NOT re-fitted —
   * the first-person view is pixel-for-pixel what it was. These
   * tests therefore now pin fpScale/fpGroundY against the law they
   * were fitted to (the 1.5-zoom main figure scale), as an
   * invariance record for FP, plus one assertion that the main view
   * really did move by exactly the zoom ratio. */
  const PLAYER_START_Z = 3 // createWorld spawn: (0, 3) in the clearing
  const FIT_ZOOM = 1.5 // the MAIN_ZOOM in force when FP was calibrated
  const fittedFigureScale = (z: number) => stageScale(z) * STAGE_FIGURE * FIT_ZOOM

  it('the main view moved closer by the zoom ratio and its depth compression; FP did not move', () => {
    /* composition round 2 moved the centre camera again (MAIN_ZOOM
       1.9 → 2.5) AND switched its figures to the compressed depth
       scale (mainStageScale): the main view's figure scale at spawn
       is the fitted law's scale times exactly those two factors.
       FP's law is still the one fitted at 1.5 — untouched. */
    const expected = (MAIN_ZOOM / FIT_ZOOM) * (mainStageScale(PLAYER_START_Z) / stageScale(PLAYER_START_Z))
    expect(mainFigureScale(PLAYER_START_Z) / fittedFigureScale(PLAYER_START_Z)).toBeCloseTo(expected, 5)
    expect(MAIN_ZOOM).toBe(2.5)
  })

  it('FP object size still tracks the main-view law it was fitted to, within ±10% from 2 to 14 units', () => {
    for (const d of [2, 3, 4.8, 6, 8, 10, 12, 14]) {
      const ratio = fpScale(d) / fittedFigureScale(PLAYER_START_Z - d)
      expect(ratio, `size at ${d} units`).toBeGreaterThan(0.9)
      expect(ratio, `size at ${d} units`).toBeLessThan(1.1)
    }
  })

  it('the shack from the start reads the same distance against the fitted law', () => {
    /* the shack stands at z=-1.8 — 4.8 units ahead of the spawn */
    const ratio = fpScale(4.8) / fittedFigureScale(-1.8)
    expect(ratio).toBeGreaterThan(0.95)
    expect(ratio).toBeLessThan(1.05)
  })

  it('FP feet still land where the fitted main-view law puts them, within ±30% from 3 to 12 units', () => {
    for (const d of [3, 4.8, 6, 8, 10, 12]) {
      const fpBelow = fpGroundY(d) - FP_HORIZON
      const mainBelow = (stageFootY(PLAYER_START_Z - d) - STAGE_HORIZON) * FIT_ZOOM
      const ratio = fpBelow / mainBelow
      expect(ratio, `feet at ${d} units`).toBeGreaterThan(0.7)
      expect(ratio, `feet at ${d} units`).toBeLessThan(1.3)
    }
  })

  it('the calibration left the lens and horizon — the gaze geometry — untouched', () => {
    expect(FP_FOCAL).toBe(100)
    expect(FP_HORIZON).toBe(116)
  })
})

describe('sim-unit fit: the unit fills the zone, shrinks as one image, or never spills', () => {
  it('fitUnit picks integer scales, then grows the unit to fill — or shrinks it when it cannot fit', () => {
    /* Desktop: integer scale 2 fits, then the unit grows to the zone's
       limiting axis (width here) instead of floating in dead margin. */
    const desk = fitUnit(2560, 748)
    expect(desk.scale).toBe(2)
    expect(desk.unit).toBeCloseTo(1.381, 2) // was 1.265 at the old 1012-wide unit
    /* Exactly scale-1 sized: no transform at all. */
    expect(fitUnit(1016, 272)).toEqual({ scale: 1, unit: 1 })
    /* A wide-but-short zone: growth is limited by height. */
    const squat = fitUnit(3000, 400)
    expect(squat.scale).toBe(1)
    expect(squat.unit).toBeCloseTo(398 / 270, 3)
    /* Landscape phone in an in-app browser: even scale 1 cannot fit. */
    const phone = fitUnit(700, 182)
    expect(phone.scale).toBe(1) // canvases stay at integer scale 1...
    expect(phone.unit).toBeLessThan(1) // ...the UNIT shrinks instead of clipping
    expect(fitUnit(0, 0)).toEqual({ scale: 1, unit: 1 }) // degenerate rects are safe
  })

  it('the displayed unit never exceeds the zone, at any viewport size', () => {
    for (const [zw, zh] of [[2560, 748], [3000, 400], [1920, 561], [1180, 320], [1016, 272], [844, 187], [700, 182], [660, 170]] as const) {
      const { scale, unit } = fitUnit(zw, zh)
      const dispW = (UNIT_W * scale + 4) * unit
      const dispH = VIEW_H * scale * unit
      expect(dispW, `width at ${zw}x${zh}`).toBeLessThanOrEqual(zw - 4 + 0.01)
      expect(dispH, `height at ${zw}x${zh}`).toBeLessThanOrEqual(zh - 2 + 0.01)
    }
  })

  it('on screens with room to spare, the unit touches the zone on its limiting axis', () => {
    /* "Fill the grey space": when the zone is bigger than the unit,
       the displayed unit must reach the zone edge on at least one
       axis — full width or full height — not sit in the middle of
       leftover margin. */
    for (const [zw, zh] of [[2560, 748], [3000, 400], [1920, 561], [1180, 320], [1600, 900]] as const) {
      const { scale, unit } = fitUnit(zw, zh)
      expect(unit, `growth at ${zw}x${zh}`).toBeGreaterThan(1)
      const fillW = ((UNIT_W * scale + 4) * unit) / (zw - 4)
      const fillH = (VIEW_H * scale * unit) / (zh - 2)
      expect(Math.max(fillW, fillH), `fill at ${zw}x${zh}`).toBeCloseTo(1, 2)
    }
  })
})

describe('play-screen layout invariants (the panel can never cover the scene)', () => {
  const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8')
  const ruleBody = (selector: string): string => {
    const at = css.indexOf(selector)
    expect(at, `rule for ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', at)
    const close = css.indexOf('}', open)
    return css.slice(open + 1, close)
  }
  const anchoredBody = (selector: string): string => {
    const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${'{}'}()|[\]\\]/g, '\\$&')} \\{`))
    expect(at, `anchored rule for ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', at)
    const close = css.indexOf('}', open)
    return css.slice(open + 1, close)
  }

  it('the sim zone clips its own contents — the scene cannot paint behind the panel', () => {
    expect(anchoredBody('.sim-zone')).toContain('overflow: hidden')
    expect(anchoredBody('.sim-zone')).toContain('flex: 1 1 auto') // the ledger sizes itself now (its clamp), so the sim takes whatever height the shell has left — its reserved share is retired with the old deck (was 52%, 64%, 60%, 54%, 50%)
    expect(css).toContain('.sim-zone { flex-basis: 42%') // short-landscape (phone) share — the deck takes ~58% there so its six panels fit (was 46%, 56%, 52%, 48%)
    expect(anchoredBody('.sim-zone')).toContain('position: relative') // anchors the backdrop layer
    expect(ruleBody('.game-shell')).toContain('flex-direction: column')
    expect(ruleBody('.game-shell')).toContain('overflow: hidden')
  })

  it('the three views live inside one .sim-unit that the fit transform scales as a whole', () => {
    expect(ruleBody('.sim-unit')).toContain('display: flex')
    expect(ruleBody('.sim-unit')).toContain('transform-origin: center center')
  })

  it('the zone’s leftover margin is the game’s own background, not the scene extended', () => {
    /* ZoneBackdrop paints the whole zone behind the unit flat in
       GAME_BG — #07080d, the exact colour `body` carries, i.e. the
       background the rest of the game sits on (Jacob's call: the
       borders of the simulation are the app's ground, not more
       scene). It must stay a full-zone, input-transparent layer, the
       unit must stack above it, and the zone's own background is the
       same colour, so the frame around the displays is one flat
       ground from edge to edge. */
    expect(GAME_BG).toBe('#07080d')
    expect(anchoredBody('body')).toContain('background: #07080d') // GAME_BG really is the game's background
    const bd = ruleBody('.zone-backdrop')
    expect(bd).toContain('position: absolute')
    expect(bd).toContain('inset: 0')
    expect(bd).toContain('pointer-events: none')
    expect(ruleBody('.sim-unit')).toContain('position: relative')
    expect(anchoredBody('.sim-zone')).toContain('background: #07080d')
  })

  it('the ledger fills the dashboard band; its lists scroll inside their panels', () => {
    const ledger = anchoredBody('.ledger')
    expect(ledger).toContain('flex: 0 0 auto') // the ledger sizes itself (its clamp), the sim takes the rest
    expect(ledger).toContain('height: clamp(240px')
    /* the ledger is a column — the brass tabs over the three
       columns — and the columns below it are one flex row:
       entry + stamp + medallion left, tokens middle, map over
       log right */
    expect(ledger).toContain('display: flex')
    expect(anchoredBody('.ledger-cols')).toContain('display: flex')
    expect(anchoredBody('.ledger-cols')).toContain('min-height: 0')
    expect(anchoredBody('.deck-list')).toContain('overflow-y: auto')
    expect(anchoredBody('.deck-list')).toContain('min-height: 0')
    expect(anchoredBody('.deck-narration-body')).toContain('overflow-y: auto')
    expect(anchoredBody('.deck-log')).toContain('overflow-y: auto')
    expect(ruleBody('.dash-zone')).toContain('flex: 0 0 auto')
  })
})

describe('the bottom band is a rustic command deck (CMD retired)', () => {
  const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8')
  const ruleBody = (selector: string): string => {
    const at = css.indexOf(selector)
    expect(at, `rule for ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', at)
    const close = css.indexOf('}', open)
    return css.slice(open + 1, close)
  }
  const anchoredBody = (selector: string): string => {
    const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${'{}'}()|[\]\\]/g, '\\$&')} \\{`))
    expect(at, `anchored rule for ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', at)
    const close = css.indexOf('}', open)
    return css.slice(open + 1, close)
  }

  it('wood, leather and parchment — chunky squared boxes, no CMD anywhere', () => {
    expect(css).not.toContain('--cmd:')
    expect(css).not.toContain('var(--cmd)')
    const boxes = ruleBody('.deck-you, .deck-happening, .deck-actions, .deck-mapbox, .deck-logbox')
    expect(boxes).toContain('linear-gradient(180deg, #2b2115, #1e1710)')
    expect(boxes).toContain('border: 2px solid #4c3a22')
    expect(boxes).toContain('border-radius: 3px')
    expect(boxes).not.toContain('backdrop-filter')
    expect(ruleBody('.rail-btn')).toContain('linear-gradient(180deg, #2b2115, #1e1710)')
    /* the OPTIONS buttons themselves are no longer wood: Jacob's
       tile mock replaced the rows with flat type-colored tiles —
       rounded, bold, dark ink — while the wood survives on the
       panels and the rail around them */
    expect(ruleBody('.deck-tile {')).toContain('border-radius: 12px')
    expect(ruleBody('.tile-move {')).toContain('#25cfa6')
    expect(ruleBody('.tile-danger {')).toContain('#f9603f')
  })

  it('no label chrome remains — the HP bar in deep red, the scene in parchment', () => {
    /* Jacob: "I don't need every section on the bottom to be
       labeled." The heading bars are gone from the stylesheet
       entirely — no HAPPENING/YOU/MAP/EVENT LOG strips eating the
       panels' height. The one line that survives, the OPTIONS
       title row, is information (the place, the round), set in
       quiet mono — not a bar. */
    expect(css).not.toContain('.deck-heading')
    expect(css).not.toContain('.deck-subhead')
    expect(css).not.toContain('.deck-band-heading')
    expect(ruleBody('.deck-list-title')).toContain('font-family: var(--mono)')
    expect(ruleBody('.deck-hp-track em')).toContain('#7e241b')
    expect(ruleBody('.deck-scene')).toContain('color: #e6d9b8')
    expect(ruleBody('.log-stamp')).toContain('color: #d9a441')
  })

  it('no trace of the retired typed line remains', () => {
    expect(css).not.toContain('.input-row')
    expect(css).not.toContain('.top-strip')
  })
})

describe('dashboard smoke pass', () => {
  it('three views, a player-centred cinematic, a prowling dog, combat, journal, autosave', async () => {
    localStorage.clear()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })

    /* title → create → game */
    await act(async () => { buttonByText('NEW GAME')!.click() })
    await act(async () => { buttonByText('BEGIN STORY')!.click() })

    /* the cold open's three verbs first — the ordinary deck (and
       the Investigate box below) only exists once they are taught */
    await playOpening()

    const canvases = [...document.querySelectorAll<HTMLCanvasElement>('.sim-unit canvas')]
    expect(canvases.map(c => c.width)).toEqual([176, 480, 176]) // the point-and-click round narrowed the side strips (was 264) so Main could grow
    const [, mainCanvas, cineCanvas] = canvases

    /* layout structure: the three views sit inside ONE .sim-unit (the
       element the fit transform scales as a whole), the zone carries a
       full-size backdrop canvas behind the unit painted flat in the
       game's own background colour (the margin around the displays is
       the app's ground, not the scene extended). */
    expect(document.querySelectorAll('.sim-unit > .view-box').length).toBe(3)
    const backdrop = document.querySelector<HTMLCanvasElement>('.sim-zone > canvas.zone-backdrop')
    expect(backdrop).not.toBeNull()
    const bdRects = rectsOf(backdrop!)
    expect(bdRects.length).toBeGreaterThan(0)
    expect(bdRects.every(r => r.style === GAME_BG)).toBe(true) // one flat game-background fill — no scene colours on the border
    expect(bdRects.some(r => r.x === 0 && r.y === 0 && r.w === backdrop!.width && r.h === backdrop!.height)).toBe(true)
    /* the bottom band is the command deck: a wide HAPPENING band
       across the top carrying the narration, and below it a panel
       row — a utility rail (Journal / Pack / Save / Menu — the old
       top strip's buttons, relocated — plus LEADS, the journal's
       open threads as a counted button), a YOU card with the
       player's own name on it (the factions ride it as compact
       rows), an OPTIONS panel of buttons and only buttons (the
       narration does NOT live there — that separation is the fix
       for the buried-buttons failure), and a map over an event
       log. The deck never asks "what do you do?" — HAPPENING
       dictates, OPTIONS offers. There is no top strip and no text
       input anywhere. */
    const ledger = document.querySelector('.ledger')
    expect(ledger).not.toBeNull()
    expect(ledger!.querySelector('.deck-you .deck-name')?.textContent).toContain('Wanderer')
    expect(ledger!.querySelector('.deck-happening .deck-scene')).not.toBeNull()
    expect(ledger!.querySelector('.deck-actions .deck-scene')).toBeNull()
    expect(ledger!.querySelector('.deck-actions textarea')).toBeNull()
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.querySelector('.top-strip')).toBeNull()
    expect(ledger!.querySelectorAll('.deck-rail .rail-btn').length).toBe(6)
    /* LEADS is a button on the rail now, not a panel in the grid */
    expect(ledger!.querySelector('.deck-leads-panel')).toBeNull()
    expect(ledger!.querySelector('.rail-leads .rail-label')?.textContent).toBe('LEADS')
    /* a fresh world has earned no threads yet — the button carries
       no count instead of inventing one */
    expect(ledger!.querySelectorAll('.deck-you .deck-faction').length).toBe(3)
    expect(ledger!.querySelector('.deck-map')).not.toBeNull()
    expect(ledger!.querySelector('.deck-log .log-entry')).not.toBeNull()
    expect(ledger!.textContent).not.toContain('WHAT DO YOU DO?')
    /* no panel wears a label any more (Jacob's refinement round):
       the deck contains no heading elements at all, and the map is
       the whole of its box — the svg fills it, stretched to the
       box's own shape */
    expect(ledger!.querySelector('.deck-heading')).toBeNull()
    expect(ledger!.querySelector('.deck-map')!.getAttribute('preserveAspectRatio')).toBe('none')

    /* deck buttons are the only input there is: Investigate —
       folded into the Explore box with the other ambient acts —
       opens the engine's own picker as buttons, and picking a
       target runs the command through the submit pipeline. */
    await submitAction('Investigate')
    const dragPick = buttonByText('the drag marks')
    expect(dragPick).not.toBeUndefined()
    await act(async () => { dragPick!.click() })
    expect(document.body.textContent).toContain('drag marks')
    /* …and an investigated thing leaves the picker for good. */
    await submitAction('Investigate')
    expect(buttonByText('the drag marks')).toBeUndefined()
    /* the picker is a real choice, not a trap: Not Now lets the
       eyes move on and the ordinary deck returns (buttons-only
       players escape pending states by button, as here) */
    await act(async () => { buttonByText('Not Now')!.click() })
    expect(document.body.textContent).toContain('let your eyes move on')

    /* cinematic: player tunic rects centred on the follow point
       (SIDE_W / 2 — 88 now that the side strips narrowed from 264) */
    const tunicCentres = () =>
      rectsOf(cineCanvas).filter(r => r.style === '#355c78' && r.w === 10 && r.h === 13).map(r => r.x + r.w / 2)
    rectsOf(cineCanvas).length = 0
    await settle(700)
    const before = tunicCentres()
    expect(before.length).toBeGreaterThan(10)
    for (const cx of before) expect(Math.abs(cx - SIDE_W / 2)).toBeLessThanOrEqual(7)

    /* travel: all three views change scene; the cinematic stays glued */
    await submitAction('travel to the quarry')
    expect(document.body.textContent).toContain('The Old Quarry')
    rectsOf(cineCanvas).length = 0
    rectsOf(mainCanvas).length = 0
    await settle(4200)
    const after = tunicCentres()
    expect(after.length).toBeGreaterThan(10)
    for (const cx of after) expect(Math.abs(cx - SIDE_W / 2)).toBeLessThanOrEqual(7)

    /* the dog is in the quarry scene — and it prowls, not poses */
    const dogXs = rectsOf(mainCanvas).filter(r => r.style === '#6e5a49' && r.w === 15).map(r => r.x + r.w / 2)
    expect(dogXs.length).toBeGreaterThan(10)
    expect(Math.max(...dogXs) - Math.min(...dogXs)).toBeGreaterThanOrEqual(3)

    /* combat still enters and a round resolves. (The round used
       to be read off the OPTIONS header's "COMBAT · ROUND n" —
       the header says ACTIONS in every state now, at Jacob's
       word, so the round is read where it still lives: the
       situation line's own "Round n —" opening.) */
    await submitAction('attack the dog')
    expect(document.body.textContent).toMatch(/Round \d+ —/)
    await submitAction('observe')
    expect(document.body.textContent).toMatch(/Round \d+ —/)

    /* journal overlay opens and closes */
    await act(async () => { buttonByText('JOURNAL')!.click() })
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => { (document.querySelector('.overlay-card .close') as HTMLButtonElement).click() })
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    /* autosave under the unchanged v4 key */
    expect(localStorage.getItem('wayward-world-save-v4')).toBeTruthy()

    await act(async () => { root.unmount() })
    host.remove()
  }, 30000)
})

describe('the tavern ledger: the options are on the surface, not buried', () => {
  /* Regression for Jacob's playtest report: the first deck put the
   * narration, the prompt, the input and the buttons in ONE panel,
   * and the button list — the panel's only flexible child — was
   * squeezed to zero height on his phone and to a button or two on
   * desktop/iPad. He saw a textbox asking "what do you do?" and no
   * options at all. The bottom section is one parchment table now
   * (Concept B, Jacob's pick): brass tabs on its top edge, the
   * narration as a ledger entry with the stone face as its seal,
   * the world status as the clerk's stamp at the entry's foot, the
   * actions as stamped wax tokens in the middle column, the map as
   * a folded corner and the log as a margin note at the right, the
   * YOU portrait as a wax-sealed medallion. These tests pin the
   * restructure two ways: the mounted DOM (the table's shape and
   * the six tiles in the middle column) and the vertical budget
   * computed from style.css's own numbers at the three sizes that
   * matter — desktop, iPad landscape, iPad with Safari chrome. */
  const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8')
  const num = (pattern: RegExp, label: string): number => {
    const m = pattern.exec(css)
    expect(m, label).not.toBeNull()
    return Number(m![1])
  }

  it('the ledger holds everything at once: tabs on top, entry + stamp + medallion left, tokens middle, map + log right', async () => {
    localStorage.clear()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    await act(async () => { buttonByText('NEW GAME')!.click() })
    await act(async () => { buttonByText('BEGIN STORY')!.click() })

    /* THE SHAPE: one table, three columns under the tabs. The
       entry is the left column's first child and the stamp its
       second; the medallion card is its third. */
    const ledger = document.querySelector('.ledger')!
    expect(ledger.children[0]).toBe(document.querySelector('.ledger-tabs'))
    expect(ledger.children[1]).toBe(document.querySelector('.ledger-cols'))
    const cols = document.querySelector('.ledger-cols')!
    expect(cols.children[0]).toBe(document.querySelector('.ledger-left'))
    expect(cols.children[1]).toBe(document.querySelector('.ledger-mid'))
    expect(cols.children[2]).toBe(document.querySelector('.ledger-right'))
    const left = document.querySelector('.ledger-left')!
    expect(left.children[0]).toBe(document.querySelector('.ledger-entry'))
    expect(left.children[1]).toBe(document.querySelector('.ledger-stamp'))
    expect(left.children[2]).toBe(document.querySelector('.ledger-you'))

    const options = document.querySelector('.ledger-mid')!
    const buttons = [...options.querySelectorAll('.deck-list > .deck-action, .deck-list > .deck-group > .deck-action')]
    /* At spawn the cold open teaches three verbs and nothing else
       (Stage 1) — exactly three tiles: Talk to Bramble, Look at
       the Road, Walk to the Road. They must be right there in the
       middle column, not behind the narration. */
    expect(buttons.length).toBe(3)
    expect(buttons.map(b => b.textContent).join(' ')).toContain('Talk to Bramble')
    /* THE FIT, at the DOM level (Jacob: no scrolling): the list
       carries the shape the fit rule computed for these 3 tiles —
       2 columns × 2 rows of EQUAL cells (no wide tile any more) —
       as data attributes and CSS vars, and every tile of the view
       is present in it. (jsdom has no layout engine, so
       scrollHeight proves nothing here; the arithmetic battery in
       the next test is the fit proof, and this pins that the app
       asks for the shape it derived.) */
    const tileList = document.querySelector<HTMLElement>('.deck-list.deck-tiles')!
    expect(tileList.dataset.tileCols).toBe('2')
    expect(tileList.dataset.tileRows).toBe('2')
    expect(tileList.style.getPropertyValue('--tile-cols')).toBe('2')
    expect(tileList.style.getPropertyValue('--tile-rows')).toBe('2')
    expect(tileList.querySelectorAll('.deck-tile').length).toBe(3)
    expect(options.querySelector('.deck-scene')).toBeNull()
    /* buttons only: no text field in the middle column, or anywhere else */
    expect(options.querySelector('textarea')).toBeNull()
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.querySelector('input[type="text"]')).toBeNull()
    const entry = host.querySelector('.ledger-entry')!
    expect(entry.getAttribute('role')).toBe('button')
    await speedUpHappening(host)
    expect(entry.querySelector('.deck-scene')?.textContent).toContain('You’re awake')
    expect(document.querySelector('.ledger')!.textContent).not.toContain('WHAT DO YOU DO?')
    /* every part of the table, present — and LEADS is NOT among
       the panels any more: it is a tab on the table's top edge */
    for (const sel of ['.ledger-tabs', '.ledger-entry', '.ledger-stamp', '.ledger-you', '.ledger-medal', '.ledger-mid', '.deck-mapbox', '.deck-logbox', '.deck-worldbox']) {
      expect(document.querySelector(sel), sel).not.toBeNull()
    }
    expect(document.querySelector('.deck-leads-panel')).toBeNull()
    expect(document.querySelector('.rail-leads')).not.toBeNull()
    expect(document.querySelectorAll('.ledger-tabs .rail-btn').length).toBe(6)
    /* the world status left the narration row in the ledger: the
       entry holds no worldbox — the stamp below it does, live
       with the world's own facts */
    expect(entry.querySelector('.deck-worldbox')).toBeNull()
    expect(document.querySelector('.ledger-stamp .worldbox-place')?.textContent).toContain('Clearing')
    /* the navigation toggle rides the Main display: it enlarges
       Main for tap-to-walk — the point-and-click round's mode
       (Main grows, FP/Cinematic shrink to thumbnails that keep
       tracking) — and collapses the table to its tabs, and back */
    const toggle = document.querySelector('.view-expand') as HTMLButtonElement
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-label')).toBe('Enlarge the main view for navigation')
    await act(async () => { toggle.click() })
    expect(document.querySelector('.game-shell')!.className).toContain('nav-expanded')
    expect(document.querySelector('.sim-zone')!.className).toContain('expanded')
    expect(toggle.getAttribute('aria-label')).toBe('Show all three views')
    await act(async () => { toggle.click() })
    expect(document.querySelector('.game-shell')!.className).not.toContain('nav-expanded')
    expect(document.querySelector('.sim-zone')!.className).not.toContain('expanded')

    await act(async () => { root.unmount() })
    host.remove()
  }, 30000)

  it('the YOU aside prints only what the table does not already say: no duplicate day/weapon/place/light rows', async () => {
    /* The four base rows (DAY, HOLDING, WHERE, LIGHT) used to ride
       the YOU aside — 92px of facts the stamp already prints
       (place, day, time, sky phase) and the Pack tab already holds
       (the weapon). In a real browser at 1180x700 that duplication
       pushed all three faction rows below the fold: 83px of hidden
       scroll. The aside now prints the standing GOAL row (Stage 1:
       the motivation's payoff line, always on screen) plus transient
       conditions — winded, injured, sheltered, high ground — and
       the standings stay in view. */
    localStorage.clear()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    await act(async () => { buttonByText('NEW GAME')!.click() })
    await act(async () => { buttonByText('BEGIN STORY')!.click() })
    const you = () => document.querySelector('.ledger-you')!
    /* at spawn the stats block holds only the standing GOAL row —
       no transient condition yet — and all three standings are
       present */
    const spawnStats = you().querySelector('.deck-stats')!
    expect(spawnStats).not.toBeNull()
    expect(spawnStats.textContent).toContain('GOAL')
    expect(spawnStats.textContent).toContain('Find your own path')
    expect(you().querySelectorAll('.deck-faction').length).toBe(3)
    expect(you().textContent).not.toMatch(/DAY|HOLDING|WHERE|LIGHT/)
    /* the facts still live on the table — in the stamp, not the aside */
    expect(document.querySelector('.ledger-stamp .worldbox-place')?.textContent).toContain('Clearing')
    expect(document.querySelector('.ledger-stamp .worldbox-day')?.textContent).toContain('DAY 1')
    expect(document.querySelector('.ledger-stamp .worldbox-time')?.textContent).toContain('18:00')
    expect(document.querySelector('.ledger-stamp .worldbox-phase')?.textContent).toContain('Dusk')
    /* inside the shack the one condition that applies appears
       beside the GOAL row — and nothing else creeps back in */
    await playOpening()
    const shackTile = [...host.querySelectorAll<HTMLElement>('.deck-list .deck-action')]
      .find(el => el.querySelector('.deck-label')?.textContent?.trim() === 'Enter the Shack')!
    await act(async () => { shackTile.click() })
    expect(document.querySelector('.worldbox-place')?.textContent).toContain('Inside the Shack')
    const stats = you().querySelector('.deck-stats')!
    expect(stats).not.toBeNull()
    expect(stats.textContent).toContain('GOAL')
    expect(stats.textContent).toContain('SHELTER')
    expect(stats.textContent).toContain('Inside the shack')
    expect(you().textContent).not.toMatch(/DAY|HOLDING|WHERE|LIGHT/)
    expect(you().querySelectorAll('.deck-faction').length).toBe(3)
    await act(async () => { root.unmount() })
    host.remove()
  }, 30000)

  it('the tile grid fits its column: every view stands whole, nothing scrolls', () => {
    /* THE FIT BATTERY (Jacob: "I don't want to scroll. The point
       of the tiles is so we don't have to scroll."). The old budget
       counted how many fixed 92px tiles stood above a scroll fade;
       the fade is gone, and what is pinned now is FIT itself. The
       ledger sizes itself — height: clamp(240px, 43% of the shell,
       320px) — and the sim takes the rest. The OPTIONS list's
       height is the ledger minus the tabs row (~23px: 11px of tab
       padding + a 12px glyph), the columns' 12px bottom pad, the
       mid column's own 12px of vertical padding, and the title +
       context lines (~44px between them: a 10.5px mono title with
       its 7px margin, a 13.5px context line at 1.25 with its 7px
       margin). For a battery of representative views — derived
       from real states below: top levels, every opened box,
       fights, a pending question, the investigate picker — the
       shape the app computes for the view (tileGridShape, deck.ts)
       must divide the OPTIONS list's real height and width into
       tiles at or above the usable floor (44px tall, ~100px wide),
       at the two sizes that matter. (jsdom still proves no
       layout; the browser run is the layout proof. This battery's
       job is that the arithmetic the CSS encodes can never
       silently drift from the arithmetic checked here.) */
    expect(css).toContain('height: clamp(240px, calc(var(--app-height, 100dvh) * 0.43), 320px)')
    const ledgerH = (shellH: number) => Math.min(320, Math.max(240, shellH * 0.43))
    const tabPadV = (() => {
      const m = /\.ledger-tabs \.rail-btn \{[^}]*?padding: (\d+)px \d+px (\d+)px/.exec(css)!
      return Number(m[1]) + Number(m[2])
    })()
    const tabGlyph = num(/\.ledger-tabs \.rail-glyph \{[^}]*?font-size: (\d+)px/, 'tab glyph') // 12
    const tabsH = tabPadV + tabGlyph // 23
    const colsPadB = num(/\.ledger-cols \{[^}]*?padding: 0 \d+px (\d+)px/, 'columns bottom pad') // 12
    const midPadV = (() => {
      const m = /\.ledger-mid \{[^}]*?padding: (\d+)px \d+px (\d+)px/.exec(css)!
      return Number(m[1]) + Number(m[2])
    })() // 12
    const titleFont = num(/\.deck-list-title \{[^}]*?font-size: ([\d.]+)px/, 'title font') // 10.5
    const ctxFont = num(/\.deck-context \{[^}]*?font-size: ([\d.]+)px/, 'context font') // 13.5
    expect(titleFont).toBe(10.5)
    expect(ctxFont).toBe(13.5)
    const chrome = 44 // title ≈20 + context ≈24, from the fonts above
    const listH = (shellH: number) => ledgerH(shellH) - tabsH - colsPadB - midPadV - chrome
    const tileGap = num(/\.deck-list\.deck-tiles \{[^}]*?gap: (\d+)px/, 'tile grid gap') // 10
    expect(ledgerH(900)).toBe(320) // desktop, capped
    expect(ledgerH(820)).toBe(320) // iPad, capped
    expect(ledgerH(700)).toBeCloseTo(301, 0) // iPad, Safari chrome counted
    expect(listH(900)).toBeCloseTo(229, 0)
    expect(listH(820)).toBeCloseTo(229, 0)
    expect(listH(700)).toBeCloseTo(210, 0)
    /* The mid column is the shell minus the columns' 36px of side
       padding, the two fixed columns (330 + 200) and the two 12px
       gaps — minus the mid column's own 24px of side padding. */
    const listW = (shellW: number) => shellW - 36 - 330 - 200 - 24 - 24
    expect(listW(1180)).toBe(566)

    /* The grid itself swears off scrolling in the stylesheet: the
       fitted rows divide the panel, overflow is hidden, and no
       mask fades a bottom edge that no longer hides anything. The
       list is also the size container the density ladder keys on,
       and the wide tile's rule is gone from the file entirely. */
    const tilesRule = /\.deck-list\.deck-tiles \{([^}]*)\}/.exec(css)![1]
    expect(tilesRule).toContain('overflow: hidden')
    expect(tilesRule).toContain('grid-template-rows: repeat(var(--tile-rows')
    expect(tilesRule).toContain('container-type: size')
    expect(tilesRule).not.toContain('overflow-y: auto')
    expect(tilesRule).not.toContain('grid-auto-rows')
    expect(css).not.toContain('.tile-wide')

    /* Representative states, built the way deck.test.ts builds
       them: walk the resolver to the state, then derive. */
    const at = (w: GameState, scene: string, x: number, z: number, flags: string[] = []) => {
      w.scene = scene; w.player.x = x; w.player.z = z; w.flags.push(...flags); return w
    }
    const near = (world: GameState, command: string) => resolveScenario(command, structuredClone(world)).state
    const spawn = () => createWorld('Rowan', 'Wanderer')
    const STATES: Array<[string, () => GameState]> = [
      ['clearing spawn', spawn],
      ['clearing near Mara', () => near(spawn(), 'approach Mara')],
      ['inside the shack', () => near(spawn(), 'go in the shack')],
      ['the road', () => at(spawn(), 'road', 0, -2, ['left_clearing'])],
      ['quarry fresh', () => at(spawn(), 'quarry', 0, 3, ['visited_quarry'])],
      ['quarry near Derren', () => near(at(spawn(), 'quarry', 0, 3, ['visited_quarry']), 'approach Derren')],
      ['lower passage', () => at(spawn(), 'lower-passage', 0, 3, ['entered_lower_passage', 'winch_repaired'])],
      ['deep chamber', () => at(spawn(), 'deep-chamber', 0, 3, ['entered_deep_chamber', 'stone_door_open'])],
      ['combat vs the stray dog', () => near(at(spawn(), 'road', 0, -2, ['left_clearing']), 'attack the stray dog')],
      ['combat vs Derren, full vocabulary', () => near(near(at(spawn(), 'quarry', 0, 3, ['visited_quarry']), 'approach Derren'), 'attack Derren')],
      ['combat, apprentice with mending', () => near(at(createWorld('Rowan', 'Apprentice', 'Discover the truth behind strange lights'), 'road', 0, -2, ['left_clearing']), 'attack the stray dog')],
      ['pending: a sound in the dark', () => near(spawn(), 'rest')],
      ['pending: the investigate picker', () => near(spawn(), 'investigate')],
    ]
    type View = { state: string; view: string; tiles: number }
    const views: View[] = []
    for (const [name, make] of STATES) {
      const model = deriveDeckActions(make())
      if (model.pending) {
        views.push({ state: name, view: 'pending', tiles: model.pending.length })
        continue
      }
      views.push({ state: name, view: 'top level', tiles: model.entries.length })
      for (const entry of model.entries) {
        if (entry.kind === 'group') views.push({ state: name, view: entry.label, tiles: 1 + entry.children.length })
      }
    }
    /* the battery is not small, and it includes the crowded ones */
    expect(views.length).toBeGreaterThanOrEqual(40)
    for (const { state, view, tiles } of views) {
      const shape = tileGridShape(tiles)
      const label = `${state} / ${view} (${tiles} tiles → ${shape.cols}×${shape.rows})`
      /* the no-scroll guarantee itself: the shape never asks for
         more rows than the fitted ceiling, at any size */
      expect(shape.rows, label).toBeLessThanOrEqual(4)
      for (const [size, shellW, shellH] of [['desktop', 1440, 900], ['iPad', 1180, 820]] as const) {
        const tileH = (listH(shellH) - (shape.rows - 1) * tileGap) / shape.rows
        const tileW = (listW(shellW) - (shape.cols - 1) * tileGap) / shape.cols
        expect(tileH, `${label} at ${size}`).toBeGreaterThanOrEqual(44)
        expect(tileW, `${label} at ${size}`).toBeGreaterThanOrEqual(100)
      }
    }

    /* THE LADDER (the fix for the clipping Jacob photographed):
       fitting the panel was never the whole promise — a tile's
       CONTENT must fit the tile, at the height the screen
       actually gives it. The old density steps keyed on row
       COUNT, but the same 4-row view stands 52px a row at the
       iPad's full height and ~38px a row at 700px of screen —
       where the row-count step's ~47px of content pushed the
       label past the tile's edge and it was sliced mid-word.
       The stylesheet now keys its steps on the row HEIGHT (list
       height × row count, via container queries); this battery
       pins the two sides together: every (step, rows) threshold
       in the table exists in the CSS at exactly the computed
       list height, and for every battery view at desktop, iPad,
       the shorter iPad height and 640, the applicable step's
       content budget — computed for a TWO-LINE label, the honest
       worst case — fits inside the row the shape lands on.
       (jsdom still proves no layout; the browser run is the layout
       proof. This battery's job is that the arithmetic the CSS
       encodes can never silently drift from the arithmetic
       checked here.) */
    const LADDER: Array<{ top: number; content: number }> = [
      { top: Number.POSITIVE_INFINITY, content: 98.7 }, // A: pad 20 + icon 24 + 2×17.5×1.15 + meta ≈14.4
      { top: 100, content: 72.8 }, // B: pad 16 + icon 20 + 2×16×1.15
      { top: 75, content: 61.4 }, //  C: pad 12 + icon 16 + 2×14.5×1.15
      { top: 62, content: 42.2 }, //  D: pad 10 + 2×14×1.15 (icon off)
      { top: 45, content: 34.8 }, //  E: pad 6 + 2×12.5×1.15 (icon off)
      { top: 36, content: 30.5 }, //  F: pad 4 + 2×11.5×1.15 (icon off)
    ]
    for (const step of LADDER.slice(1)) {
      for (let rows = 1; rows <= 4; rows++) {
        const threshold = step.top * rows + (rows - 1) * tileGap
        expect(css, `ladder step (top ${step.top}) at ${rows} rows`).toContain(
          `@container (max-height: ${threshold}px) { .deck-list.deck-tiles[data-tile-rows="${rows}"]`)
      }
    }
    /* the winning step is the smallest band that still contains
       the row — the same winner the CSS cascade produces, where
       the steps are written B → F and later blocks override */
    const stepFor = (rowH: number) => [...LADDER].reverse().find(step => rowH <= step.top) ?? LADDER[0]
    for (const { state, view, tiles } of views) {
      const shape = tileGridShape(tiles)
      const label = `${state} / ${view} (${tiles} tiles → ${shape.cols}×${shape.rows})`
      for (const shellH of [900, 820, 700, 640]) {
        const rowH = (listH(shellH) - (shape.rows - 1) * tileGap) / shape.rows
        if (rowH < 32) continue // below the ladder: the short-screen rules own it (see the phone note)
        expect(stepFor(rowH).content, `${label} at shell ${shellH}: content fits its ${Math.round(rowH)}px row`).toBeLessThanOrEqual(rowH + 0.5)
      }
    }
    /* Phone landscape 844×390, stated plainly: at ~390px tall the
       short-screen rule gives the table 58% of the shell, so the
       list stands ~136px and the shape still fits (the same ≤4
       rows divide it), so nothing scrolls there either — but the
       tiles stand below the floor the real targets hold. The
       short-screen CSS answers with label-only tiles; the number
       is pinned here so it is a fact on record, not a quiet
       failure. */
    const phoneListH = Math.min(240, 390 * 0.58) - tabsH - colsPadB - midPadV - chrome
    const clearing = tileGridShape(8)
    const phoneTileH = (phoneListH - (clearing.rows - 1) * 6) / clearing.rows
    expect(phoneTileH).toBeGreaterThan(20)
    expect(phoneTileH).toBeLessThan(44)
  })

  it('the medallion and the tabs fit the table: the HP bar and LEADS are never the clipped part', () => {
    /* THE LEDGER-FIT BATTERY (Jacob: "half the time the health bar
       is cut off and the leads button too"). The old deck's
       failures were a vertical rail dividing a 218px row and a
       YOU card with ~391px of fixed content in a 214px window.
       The ledger answers differently: the five buttons ride a
       horizontal tab row on the table's top edge (their WIDTH is
       the question now, not their height), and the YOU aside is a
       medallion row + transient conditions + the three standings
       that FITS its 52% cap — the four duplicate base rows
       (DAY/HOLDING/WHERE/LIGHT) are gone from the aside entirely,
       because the stamp already prints them; the fold lands below
       the standings, never on the bar.
       This battery pins the arithmetic the CSS encodes, the way
       the tile battery above pins the tiles'. jsdom proves no
       layout — the browser run (1180×700 and 1180×820; clearing,
       Explore open, inside the shack, a pending question, the
       road, combat at 8/10 and 6/10 HP, the quarry, the lower
       passage, a two-line-who character, and spot heights
       680/660/640) is the layout proof; this battery's job is
       that the numbers can never drift apart silently again. */
    const ledgerH = (shellH: number) => Math.min(320, Math.max(240, shellH * 0.43))
    expect(ledgerH(820)).toBe(320)
    expect(ledgerH(700)).toBeCloseTo(301, 0)
    expect(ledgerH(640)).toBeCloseTo(275.2, 0)
    expect(css).toContain('.ledger {')
    expect(css).toContain('container-type: size')

    /* THE TABS. A tab's width model: the glyph, the button's inner
       gap, the label at ~6px a mono char, and the side padding.
       The LEADS tab carries its count inline (a badge would cover
       the label on a 26px tab), so the count's width joins it.
       The six tabs together must stay a strip on the table's
       edge, well short of the ledger's width — that is the whole
       of the old rail failure, restated horizontally. */
    const tabGlyph = num(/\.ledger-tabs \.rail-glyph \{[^}]*?font-size: (\d+)px/, 'tab glyph')
    const tabLabel = num(/\.ledger-tabs \.rail-label \{[^}]*?font-size: (\d+)px/, 'tab label')
    const tabPadM = /\.ledger-tabs \.rail-btn \{[^}]*?padding: (\d+)px (\d+)px (\d+)px/.exec(css)!
    const tabGap = num(/\.ledger-tabs \.rail-btn \{[^}]*?gap: (\d+)px/, 'tab inner gap')
    const tabsGap = num(/\.ledger-tabs \{[^}]*?gap: (\d+)px/, 'tabs gap')
    const tabW = (chars: number, extra = 0) => tabGlyph + tabGap + chars * 6 + 2 * Number(tabPadM[2]) + extra
    const tabsW = tabW(7) + tabW(4) + tabW(4) + tabW(4) + tabW(5, 22) + tabW(7) + 5 * tabsGap
    expect(tabsW, 'six tabs + gaps stay a strip, not a bar').toBeLessThan(1144 * 0.6)
    /* the tabs' height: vertical padding + the taller of glyph
       and label — the row is the ledger's first flex child, so
       the columns below it take whatever height remains */
    const tabsH = Number(tabPadM[1]) + Number(tabPadM[3]) + Math.max(tabGlyph, tabLabel * 1.2)
    expect(tabsH, 'tabs row height').toBeLessThanOrEqual(24)

    /* THE LEFT COLUMN. Its height is the ledger minus the tabs
       row and the columns' bottom pad. The stamp is ~28px, the
       YOU aside is capped at 52% of the column, and the entry —
       the shock absorber — keeps four lines of narration at
       Jacob's sizes (700 and 820) and at least three and a half
       at the honest sub-iPad heights, where it gives a few pixels
       to the aside so the standings fit. (The entry scrolls to
       its newest line by design, so a shorter entry costs a
       sooner scroll, never a clipped fact.) */
    const leftH = (shellH: number) => ledgerH(shellH) - tabsH - 12
    const stampH = 28
    const youCap = (shellH: number) => leftH(shellH) * 0.52
    const entryH = (shellH: number) => leftH(shellH) - stampH - youCap(shellH) - 16
    for (const shellH of [820, 700]) {
      expect(entryH(shellH), `entry keeps four lines at shell ${shellH}`).toBeGreaterThanOrEqual(80)
    }
    for (const shellH of [660, 640]) {
      expect(entryH(shellH), `entry keeps three and a half lines at shell ${shellH}`).toBeGreaterThanOrEqual(70)
    }
    /* THE YOU ASIDE'S CONTENT. Measured in a real browser: the
       medallion row stands 56px (48px in the ≤300px band), a
       condition row 20px (16px in the band), a standing row 15px
       (14px in the band); the aside carries 6px of vertical
       padding and a 6px margin above each block (4px in the band).
       Stage 1: the stats block always carries the standing GOAL
       row — one row at spawn, plus one per transient condition —
       so spawn is 1 effect, one condition is 2, two conditions
       are 3. At spawn (GOAL only) the whole aside fits its cap at
       every height — the standings are visible, not scrolled to.
       One condition is the edge: the last standing row's tail, by
       at most a row — pinned here as a bound (≤12px over), not a
       target. Two conditions run up to ~31px over at the tallest
       shell — pinned as its own bound, so a future change cannot
       silently widen it. */
    const youContent = (shellH: number, effects: number) => {
      const band = ledgerH(shellH) - 1 <= 300 // the container is the ledger's content box: border-box minus its 1px brass top border
      const row = band ? 48 : 56
      const effectRow = band ? 16 : 20
      const factionRow = band ? 14 : 15
      const margin = band ? 4 : 6
      return row + effects * effectRow + (effects > 0 ? margin : 0) + 3 * factionRow + margin + 6
    }
    for (const shellH of [820, 700, 660, 640]) {
      expect(youContent(shellH, 1), `YOU fits at spawn (GOAL row), shell ${shellH}`).toBeLessThanOrEqual(youCap(shellH))
      expect(youContent(shellH, 2) - youCap(shellH), `one condition + GOAL stay within a row of the cap, shell ${shellH}`).toBeLessThanOrEqual(12)
      expect(youContent(shellH, 3) - youCap(shellH), `two conditions + GOAL stay within ~31px of the cap, shell ${shellH}`).toBeLessThanOrEqual(31)
    }
    /* THE HP BAR. The medallion row is the YOU aside's first
       child, so the bar sits one medallion into the aside — the
       fold can never land on it, because the aside's cap leaves
       the bar a full standing row clear of the column's bottom. */
    const medalH = num(/\.ledger-medal \{[^}]*?height: (\d+)px/, 'medallion') // 56
    for (const shellH of [820, 700, 660, 640]) {
      const hpBottom = leftH(shellH) - youCap(shellH) + 4 + medalH
      expect(hpBottom, `HP bar clears the fold at shell ${shellH}`).toBeLessThanOrEqual(leftH(shellH) - 24)
    }

    /* THE LEDGER'S OWN LADDER: three bands keyed on the table's
       height, each stepping the face and the medallion down. One
       band's body, by brace matching; the 245px band shares its
       header with a tile-ladder step, so the caller names a marker
       the right body must contain. */
    const band = (max: number, marker: string): string => {
      const head = `@container (max-height: ${max}px)`
      let from = 0
      for (;;) {
        const at = css.indexOf(head, from)
        expect(at, `ledger band ≤${max}px (${marker})`).toBeGreaterThanOrEqual(0)
        let depth = 0, i = css.indexOf('{', at)
        const start = i
        for (; i < css.length; i++) {
          if (css[i] === '{') depth++
          else if (css[i] === '}' && --depth === 0) break
        }
        const body = css.slice(start, i + 1)
        if (body.includes(marker)) return body
        from = at + head.length
      }
    }
    for (const [max, face, medal] of [[300, 56, 48], [265, 48, 42], [245, 44, 38]] as const) {
      const body = band(max, '.ledger-entry')
      expect(body, `ledger band ≤${max}px shrinks the face`).toContain(`width: ${face}px`)
      expect(body, `ledger band ≤${max}px shrinks the medallion`).toContain(`width: ${medal}px`)
    }

    /* NAV-EXPANDED: the table collapses to its tabs alone while
       the point-and-click round's expanded mode runs (the toggle
       is pinned by the DOM test above; this pins the CSS the
       collapse relies on). The side views are NOT hidden here —
       PnC keeps them as 96px thumbnails that keep tracking — so
       there is deliberately no rule hiding .fp-box/.cine-box. */
    expect(css).toContain('.game-shell.nav-expanded .ledger { height: auto; container-type: normal; }')
    expect(css).toContain('.game-shell.nav-expanded .ledger-cols { display: none; }')
    expect(css).not.toContain('.game-shell.nav-expanded .fp-box')
    /* the map/log split the right column 45/55 — the map test
       below recomputes the panel from these same numbers */
    expect(css).toContain('.ledger-right .deck-mapbox { flex: 0 0 45%;')
  })
})


describe('buttons only: creation, leads, and the rail (typing retired)', () => {
  /* Jacob: "Get rid of the typing completely." These tests pin the
   * consequences: no text field exists on any screen, the name is
   * picked from buttons, the journal's open threads are counted on
   * the rail's LEADS button the moment they are earned (the panel
   * that listed them is gone — the button opens the Journal), and
   * the strip's buttons live on the deck rail. */
  const mount = async () => {
    localStorage.clear()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    return { host, root }
  }
  const unmount = async (root: ReturnType<typeof createRoot>, host: HTMLElement) => {
    await act(async () => { root.unmount() })
    host.remove()
  }
  /* host-scoped versions of the shared helpers, so these tests
     only ever see their own app */
  const btn = (host: HTMLElement, text: string) =>
    [...host.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(text))
  const clickDeck = async (host: HTMLElement, label: string) => {
    const el = await findDeckButton(host, label)
    expect(el, `a deck button labelled "${label}"`).not.toBeUndefined()
    await act(async () => { el!.click() })
  }
  /* host-scoped playOpening: the cold open's three verbs, then a
     wait for the road deck — see the shared helper above. */
  const playOpening = async (host: HTMLElement) => {
    const coldOpen = host.querySelector<HTMLElement>('.cold-open')
    if (coldOpen) await act(async () => { coldOpen.click() })
    await clickDeck(host, 'Talk to Bramble')
    await clickDeck(host, 'Look at the Road')
    await clickDeck(host, 'Walk to the Road')
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      const labels = [...host.querySelectorAll<HTMLElement>('.deck-list .deck-action')]
        .map(el => el.querySelector('.deck-label')?.textContent?.trim())
      if (labels.includes('Approach')) return
      await settle(100)
    }
    throw new Error('the opening walk never arrived on the road')
  }


  it('no screen has a text field, and the name is chosen by tapping', async () => {
    const { host, root } = await mount()
    /* title */
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.querySelector('input[type="text"]')).toBeNull()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    /* create: the name is a row of buttons, not a field */
    expect(host.querySelector('.create-card input[type="text"]')).toBeNull()
    expect(host.querySelector('.create-card textarea')).toBeNull()
    const nameButtons = [...host.querySelectorAll('.name-picker button')]
    expect(nameButtons.length).toBeGreaterThanOrEqual(6)
    await act(async () => { btn(host, 'Maren')!.click() })
    expect(host.querySelector('.name-picker button.selected')?.textContent).toBe('Maren')
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    /* game: still no text field, and the chosen name is on the YOU card */
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.querySelector('input[type="text"]')).toBeNull()
    expect(host.querySelector('.deck-you .deck-name')?.textContent).toContain('Maren')
    await unmount(root, host)
  }, 30000)

  it('a lead earned in play is counted on the LEADS button, and tapping it opens the Journal', async () => {
    const { host, root } = await mount()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    /* the character's own thread is already open: the default
       motivation (Find my own path) writes its lead at creation —
       the button counts it from the first minute */
    const leadsBtn = () => host.querySelector<HTMLElement>('.rail-leads')!
    /* the count rides the button as a corner BADGE now (it was a
       "LEADS · 1" line of its own until the deck-fit round: the
       extra line made LEADS the tallest rail button, and the
       first thing a short screen ate) — so the count is asserted
       on the badge itself, and the label stays just LEADS */
    expect(leadsBtn().querySelector('.rail-label')?.textContent).toBe('LEADS')
    expect(leadsBtn().querySelector('.rail-count')?.textContent).toBe('1')
    /* Mara knows where her brother went. Walk to her and ask —
       the opening's three verbs come first, so the walk starts
       on the road, where she keeps her watch. */
    await playOpening(host)
    await clickDeck(host, 'Approach')
    await clickDeck(host, 'Mara Venn')
    await clickDeck(host, 'Ask About Her Brother')
    /* the earned thread joins the count on the badge, live */
    expect(leadsBtn().querySelector('.rail-count')?.textContent).toBe('2')
    await act(async () => { leadsBtn().click() })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.textContent).toContain('NO PATH AT ALL')
    expect(host.textContent).toContain('TOMAS VENN')
    await unmount(root, host)
  }, 30000)

  it('the rail carries Journal, Pack, Save, Menu, Leads and Chapter — one tap each', async () => {
    const { host, root } = await mount()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    const railLabels = [...host.querySelectorAll('.deck-rail .rail-btn .rail-label')].map(el => el.textContent)
    expect(railLabels).toEqual(['JOURNAL', 'PACK', 'SAVE', 'MENU', 'LEADS', 'CHAPTER'])
    const packBtn = [...host.querySelectorAll<HTMLElement>('.deck-rail .rail-btn')]
      .find(b => b.textContent?.includes('PACK'))!
    await act(async () => { packBtn.click() })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    /* CHAPTER opens the chapter card, not the journal — the
       story's standing state, headed by its chapter and goal */
    const chapterBtn = [...host.querySelectorAll<HTMLElement>('.deck-rail .rail-btn')]
      .find(b => b.textContent?.includes('CHAPTER'))!
    await act(async () => { chapterBtn.click() })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.textContent).toContain('CHAPTER 1')
    expect(host.textContent).toContain('Find your own path')
    await unmount(root, host)
  }, 30000)

  it('the keyboard plays too: number keys press the numbered options, arrows walk the tiles', async () => {
    const { host, root } = await mount()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    /* the cold open's three verbs first — the numbered road deck
       is what the keys below press */
    await playOpening(host)
    const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
    const list = host.querySelector<HTMLElement>('.deck-list')!
    /* the numbers are ON the buttons, in order, heads included —
       the number a player sees is the key that presses it */
    const numbered = [...host.querySelectorAll<HTMLElement>('.deck-list .deck-action')]
    expect(numbered.length).toBe(6)
    numbered.forEach((el, i) => {
      expect(el.querySelector('.deck-num')?.textContent, `button ${i + 1} carries its number`).toBe(String(i + 1))
    })
    /* a number key presses the tile that wears it, exactly as a
       click would: on the road the people rank first, so Enter the
       Shack wears 2 — press 2 and the world moves inside.
       (Where-you-are is read off the world-status box now: the
       centre display's plate names the display — "Main" — in
       every state, at Jacob's word.) */
    expect(host.querySelector('.main-box .view-label')?.textContent).toBe('Main')
    expect(host.querySelector('.worldbox-place')?.textContent).not.toContain('Inside')
    const shackTile = [...host.querySelectorAll<HTMLElement>('.deck-list .deck-action')]
      .find(el => el.querySelector('.deck-label')?.textContent?.trim() === 'Enter the Shack')!
    const shackKey = shackTile.querySelector('.deck-num')?.textContent?.trim()
    expect(shackKey).toBe('2')
    await act(async () => { key(shackKey!) })
    expect(host.querySelector('.main-box .view-label')?.textContent).toBe('Main')
    expect(host.querySelector('.worldbox-place')?.textContent).toContain('Inside the Shack')
    /* an open overlay keeps its own keys: with the Journal up, a
       number key must NOT fire an option behind it */
    await act(async () => { btn(host, 'JOURNAL')!.click() })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => { key('2') })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.querySelector('.worldbox-place')?.textContent).toContain('Inside the Shack')
    await act(async () => { (host.querySelector('.overlay-card .close') as HTMLButtonElement).click() })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    /* the arrows walk FOCUS through the tiles now, a column at a
       time — the grid fits its panel, so there is nothing left to
       scroll, and the list's scrollTop never moves. (Inside the
       shack the grid stands two columns wide: down steps two
       tiles, up steps back.) */
    const tiles = () => [...list.querySelectorAll<HTMLElement>('button.deck-tile')]
    expect(tiles().length).toBe(3)
    await act(async () => { key('ArrowDown') })
    expect(document.activeElement).toBe(tiles()[0])
    await act(async () => { key('ArrowDown') })
    expect(document.activeElement).toBe(tiles()[2])
    await act(async () => { key('ArrowUp') })
    expect(document.activeElement).toBe(tiles()[0])
    expect(list.scrollTop).toBe(0)
    await unmount(root, host)
  }, 30000)

  it('OPTIONS is a tile grid: a group tile opens to fill the section, the BACK tile and Backspace return', async () => {
    const { host, root } = await mount()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    /* the cold open's three verbs first — the road deck below is
       the ordinary one, with its Approach group */
    await playOpening(host)
    const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
    /* grid level: tiles, one per group or lone action, group
       tiles carrying their choice counts in the meta line */
    expect(host.querySelector('.deck-list.deck-tiles'), 'the OPTIONS section opens as a tile grid').not.toBeNull()
    /* every tile is ONE cell — the double-wide priority tile is
       dead (Jacob: "Why is 1 so long for that selection box? Just
       make them all fit."). The reworked ranking puts the people
       first: the first tile is Approach, in movement teal, the
       same size as everything beside it, and the panel's header
       says ACTIONS in every state. */
    expect(host.querySelector('.deck-tile.tile-wide'), 'no tile spans wide').toBeNull()
    expect(host.querySelector('.deck-list-title span')?.textContent).toBe('ACTIONS')
    const first = host.querySelector<HTMLElement>('.deck-tile')
    expect(deckLabelOf(first!)).toBe('Approach')
    expect(first!.className).toContain('tile-move')
    const approachBox = [...host.querySelectorAll<HTMLElement>('.deck-tile.deck-group-head')]
      .find(el => deckLabelOf(el) === 'Approach')
    expect(approachBox).not.toBeUndefined()
    expect(approachBox!.className).toContain('tile-move')
    expect(approachBox!.querySelector('.deck-tile-meta')?.textContent).toMatch(/2 CHOICES/)
    /* choosing the tile opens its sub-tiles over the whole section */
    await act(async () => { approachBox!.click() })
    const open = host.querySelector('.deck-list.view-open')
    expect(open, 'the open group takes over the whole section').not.toBeNull()
    expect(host.querySelector('.deck-list.view-grid')).toBeNull()
    expect(open!.querySelector('.deck-back-btn')).not.toBeNull()
    expect([...open!.querySelectorAll<HTMLElement>('.deck-action')].map(el => deckLabelOf(el))).toEqual(['Mara Venn', 'Old Bramble'])
    /* Backspace returns to the grid */
    await act(async () => { key('Backspace') })
    expect(host.querySelector('.deck-list.deck-tiles')).not.toBeNull()
    expect(host.querySelector('.view-open')).toBeNull()
    /* reopen, and the BACK tile returns too */
    await clickDeck(host, 'Approach')
    expect(host.querySelector('.view-open')).not.toBeNull()
    await act(async () => { host.querySelector<HTMLElement>('.deck-back-btn')!.click() })
    expect(host.querySelector('.deck-list.deck-tiles')).not.toBeNull()
    /* number keys work inside an open group: reopen Approach and
       press 1 — the first sub-tile (Mara Venn) is approached
       exactly as a tap would, and the pick closes the group
       behind it */
    await clickDeck(host, 'Approach')
    await act(async () => { key('1') })
    expect(host.querySelector('.view-open')).toBeNull()
    const maraHead = [...host.querySelectorAll<HTMLElement>('.deck-group-head')].find(el => deckLabelOf(el) === 'Mara Venn')
    expect(maraHead, 'after approaching, Mara has her own tile in the grid').not.toBeUndefined()
    await unmount(root, host)
  }, 30000)

  it('the group open is a real CSS expand animation, and the tiles are a grid', () => {
    const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8')
    expect(css).toContain('@keyframes deck-open-in')
    expect(css).toMatch(/\.view-open\s*\{[^}]*animation:\s*deck-open-in/)
    expect(css).toMatch(/\.deck-tiles\s*\{[^}]*display:\s*grid/)
  })

  it('the event log follows its tail: a new entry scrolls it to the bottom', async () => {
    const { host, root } = await mount()
    await act(async () => { btn(host, 'NEW GAME')!.click() })
    await act(async () => { btn(host, 'BEGIN STORY')!.click() })
    /* the cold open's three verbs first — Look Around lives in
       the road deck's Explore box */
    await playOpening(host)
    const logEl = host.querySelector<HTMLElement>('.deck-log')!
    /* jsdom has no layout, so give the log a virtual depth: if the
       auto-scroll fires on the next entry, scrollTop must land on
       exactly this scrollHeight */
    Object.defineProperty(logEl, 'scrollHeight', { value: 500, configurable: true })
    logEl.scrollTop = 0
    await clickDeck(host, 'Look Around')
    await speedUpHappening(host)
    expect(logEl.scrollTop).toBe(500)
    /* the entry itself arrived, newest LAST — the log reads
       chronologically, so the bottom is where the latest lives:
       the visible window holds the last three beats (the opening
       beat has scrolled out of the window by now, after the
       opening's three verbs), and the last entry is the very
       message HAPPENING is showing */
    const entries = [...host.querySelectorAll('.deck-log .log-entry p')].map(el => el.textContent ?? '')
    expect(entries.length).toBe(3)
    expect(entries[0]).toContain('The old road runs east')
    expect(entries[1]).toContain('leave the shack')
    expect(entries[entries.length - 1]).toBe(host.querySelector('.deck-scene')?.textContent)
    await unmount(root, host)
  }, 30000)
})

describe('the narrator, the true-proportioned map, and the living OPTIONS box', () => {
  /* Jacob's round: a stone narrator face that speaks the
   * narration (mouth driven by the same reveal state as the
   * letters), a map rebuilt at its panel's real shape after the
   * stretched one ("look at it, it's fucked"), and an OPTIONS box
   * that wears the world's state — shield and iron-red in a
   * fight, calm wood in open country. */
  const mountSave = async (world: GameState) => {
    localStorage.clear()
    localStorage.setItem('wayward-world-save-v4', JSON.stringify({ version: 4, savedAt: Date.now(), world, message: '...', prompt: '' }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    await act(async () => { buttonByText('CONTINUE')!.click() })
    await act(async () => { await new Promise(r => setTimeout(r, 60)) })
    return { host, root }
  }
  const unmountSave = async (root: { unmount: () => void }, host: HTMLElement) => {
    await act(async () => { root.unmount() })
    host.remove()
  }

  it('the stone face sits in the narration box, speaks while the letters land, and rests when they finish', async () => {
    localStorage.clear()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    await act(async () => { buttonByText('NEW GAME')!.click() })
    await act(async () => { buttonByText('BEGIN STORY')!.click() })
    const face = host.querySelector('.deck-happening .narrator-face')
    expect(face).not.toBeNull()
    /* Face LEFT, text middle (Jacob's annotated screenshot: the
     * face moves left so another box can stand where it was):
     * the face's container is the entry's FIRST element, and the
     * world-status box — the face's old home — is the clerk's
     * stamp at the entry's foot now, live with the world's own
     * facts. */
    const box = host.querySelector('.deck-happening')!
    expect(box.firstElementChild?.className).toContain('deck-narrator')
    expect(box.lastElementChild?.className).toContain('deck-narration-body')
    const stamp = host.querySelector('.ledger-stamp')!
    expect(stamp.querySelector('.deck-worldbox')).not.toBeNull()
    expect(stamp.querySelector('.worldbox-place')?.textContent).toContain('Clearing')
    expect(stamp.querySelector('.worldbox-day')?.textContent).toBe('DAY 1')
    let sawSpeaking = face!.getAttribute('data-speaking') === 'true'
    const deadline = Date.now() + 12000
    while (Date.now() < deadline && face!.getAttribute('data-speaking') !== 'false') {
      if (face!.getAttribute('data-speaking') === 'true') sawSpeaking = true
      await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    }
    expect(sawSpeaking).toBe(true)
    expect(face!.getAttribute('data-speaking')).toBe('false')
    /* Finished means finished: the full line is on screen. */
    expect(host.querySelector('.deck-scene')?.textContent).toContain('You’re awake')
    await act(async () => { root.unmount() })
    host.remove()
  }, 30000)

  it('the map is drawn at its panel\'s real aspect — circles stay circles, the geography reads true', async () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.flags.push('left_clearing', 'visited_quarry', 'entered_lower_passage', 'entered_deep_chamber')
    const { host, root } = await mountSave(world)
    const nodes = [...host.querySelectorAll('.map-node')].map(g => {
      const circle = g.querySelector('circle')!
      return {
        label: g.querySelector('text')?.textContent ?? '',
        tag: circle.tagName.toLowerCase(),
        cx: Number(circle.getAttribute('cx')), cy: Number(circle.getAttribute('cy')),
        r: Number(circle.getAttribute('r')),
      }
    })
    expect(nodes.length).toBe(5)
    for (const n of nodes) { expect(n.tag).toBe('circle'); expect(n.r).toBeGreaterThan(0) }
    const at = (part: string) => nodes.find(n => n.label.toLowerCase().includes(part))!
    /* East is east: the quarry sits beyond the road beyond the
     * clearing; down is down: the chamber lies below the passage. */
    expect(at('quarry').cx).toBeGreaterThan(at('eastbound').cx)
    expect(at('eastbound').cx).toBeGreaterThan(at('clearing').cx)
    expect(at('chamber').cy).toBeGreaterThan(at('passage').cy)
    expect(at('passage').cy).toBeGreaterThan(at('quarry').cy)
    await unmountSave(root, host)

    /* The proportions contract, computed from the sources: the
     * svg's viewBox aspect must sit within 12% of the panel's
     * real aspect at desktop and iPad sizes. The map is a folded
     * corner now: the right column is 200px fixed, the map takes
     * 45% of the column's inner height (the ledger minus the tabs
     * row ~23px and the columns' 12px bottom pad, minus the 8px
     * gap between map and log), and the sheet is cropped to the
     * surface only (300×175). Below 700px of shell the short-screen
     * ledger gives the log its three entries and the sheet
     * stretches — the drift there is pinned as a fact, not hidden:
     * ~10% at 640, ~24% at 560, ~29% at 390. */
    const appSrc = readFileSync(join(process.cwd(), 'src/App.tsx'), 'utf8')
    const vb = /className="deck-map" viewBox="0 0 (\d+) (\d+)"/.exec(appSrc)!
    const viewAspect = Number(vb[1]) / Number(vb[2])
    const ledgerH = (shellH: number) =>
      shellH <= 560 ? Math.min(240, shellH * 0.58) : Math.min(320, Math.max(240, shellH * 0.43))
    const panelAspect = (shellH: number) => {
      const colH = ledgerH(shellH) - 23 - 12
      const mapH = (colH - 8) * 0.45
      return 200 / mapH
    }
    for (const [name, shellH] of [['desktop 900', 900], ['iPad 820', 820], ['iPad 700', 700], ['iPad 640', 640]] as const) {
      const aspect = panelAspect(shellH)
      const drift = Math.abs(viewAspect - aspect) / aspect
      expect(drift, `${name}: viewBox aspect ${viewAspect.toFixed(2)} vs panel ${aspect.toFixed(2)}`).toBeLessThanOrEqual(0.12)
    }
    /* short screens: the stretch is bounded and on the record */
    const drift560 = Math.abs(viewAspect - panelAspect(560)) / panelAspect(560)
    expect(drift560).toBeGreaterThan(0.12)
    expect(drift560).toBeLessThan(0.25)
    const drift390 = Math.abs(viewAspect - panelAspect(390)) / panelAspect(390)
    expect(drift390).toBeGreaterThan(0.25)
    expect(drift390).toBeLessThan(0.32)
  }, 30000)

  it('OPTIONS wears the fight: combat raises the shield theme and emblem; open country rests it', async () => {
    let s = createWorld('Rowan', 'Wanderer')
    for (const c of ['travel to the quarry', 'approach the feral dog', 'attack the feral dog']) {
      s = resolveScenario(c, structuredClone(s)).state
    }
    expect(s.combat).not.toBeNull()
    const fight = await mountSave(s)
    const actionsEl = fight.host.querySelector('.deck-actions')!
    expect(actionsEl.className).toContain('theme-combat')
    /* the shield emblem is up, drawn not typed */
    expect(actionsEl.querySelector('.deck-emblem .deck-icon')).not.toBeNull()
    /* and the fight's tiles themselves are danger coral — the
       type color, not the frame, carries the fight. The fight is
       condensed now (Strike and the boxes: Position, Maneuvers,
       and the thrown knife when one is carried), so the coral
       count is the top level's danger tiles, not the old flat
       dozen */
    expect(actionsEl.querySelectorAll('.deck-tile.tile-danger').length).toBeGreaterThanOrEqual(4)
    /* Strike still leads a fight — by position, not by size:
       the double-wide tile is dead, so the first tile is Strike
       and no tile in the fight spans wide */
    expect(actionsEl.querySelector('.deck-tile.tile-wide')).toBeNull()
    expect(deckLabelOf(actionsEl.querySelector<HTMLElement>('.deck-tile')!)).toMatch(/Strike/)
    /* the verbs of body live one level down, in the same coral */
    const positionBox = [...actionsEl.querySelectorAll<HTMLElement>('.deck-tile')]
      .find(el => deckLabelOf(el) === 'Position')!
    await act(async () => { positionBox.click() })
    const defend = [...actionsEl.querySelectorAll<HTMLElement>('.deck-tile')]
      .find(el => deckLabelOf(el) === 'Defend')!
    expect(defend.className).toContain('tile-danger')
    await unmountSave(fight.root, fight.host)

    const calm = await mountSave(createWorld('Rowan', 'Wanderer'))
    const calmEl = calm.host.querySelector('.deck-actions')!
    expect(calmEl.className).toContain('theme-roam')
    expect(calmEl.className).not.toContain('theme-combat')
    /* and in the calm grid, the tiles carry drawn symbols */
    expect(calmEl.querySelectorAll('.deck-tile .deck-icon').length).toBeGreaterThanOrEqual(5)
    await unmountSave(calm.root, calm.host)
  }, 30000)
})
