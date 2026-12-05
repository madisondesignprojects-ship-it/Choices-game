// @vitest-environment jsdom
/**
 * Sim/story sync regression tests.
 *
 * Jacob's report: "The visual sim is supposed to show what is happening
 * on the screen [in the story]. It doesn't show it." The diagnosis: the
 * update path (App state → worldRef → RAF loop) was live, but
 * collectActors threw the fight away — creatures were collected at
 * their fixed home posts, NPCs at their schedule positions, and the
 * combat record was only used for opponents not already listed. So for
 * an entire fight the story said the dog closed, lunged, was shoved,
 * charged and died somewhere, and the sim drew it standing at its
 * post, unwounded, the whole time. Corpses teleported back to the
 * post, the dog kept prowling mid-fight, and nothing anywhere showed
 * a hit land.
 *
 * These tests pin the fix at two levels: the actor data every view
 * shares (collectActors must carry the combat record: position,
 * health, posture), and the actual pixels (a mounted SceneView must
 * draw the dog where the fight put it, and flash when its health
 * drops).
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import SceneView, { collectActors, VIEW_W, WORLD_PX } from './scene'
import { createWorld, migrateWorldState, resolveScenario, type GameState } from './engine'

const place = (w: GameState, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }
const roadWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'road'; w.player.location = 'The Eastbound Track'; return w }
const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; w.player.location = 'The Old Quarry'; return w }
const actor = (w: GameState, id: string) => collectActors(w).find(a => a.id === id)

describe('sim/story sync — actor data', () => {
  it('travel shows the new scene and its actors immediately', () => {
    const r = resolveScenario('take the road', createWorld('Rowan', 'Wanderer'))
    expect(r.state.scene).toBe('road')
    expect(actor(r.state, 'road-dog')).toBeTruthy()
    expect(actor(r.state, 'player')).toMatchObject({ x: r.state.player.x, z: r.state.player.z })
  })

  it('a combat creature is drawn at its combat position, not its post', () => {
    const entry = resolveScenario('approach the dog', place(roadWorld(), 0, -2))
    const after = resolveScenario('retreat', entry.state) // story: "the stray dog closes the distance — now about 4 paces off"
    const opp = after.state.combat!.opponents[0]
    expect(after.message).toMatch(/closes the distance/)
    expect(actor(after.state, 'road-dog')).toMatchObject({ x: opp.x, z: opp.z, inCombat: true })
  })

  it('a charging boar is where the charge put it, and reads as charging', () => {
    const entry = resolveScenario('attack the boar', place(roadWorld(), 5.5, -3.6))
    expect(entry.state.combat!.opponents[0].charging).toBe(true)
    expect(actor(entry.state, 'track-boar')).toMatchObject({ charging: true })
    const charged = resolveScenario('observe', entry.state) // the charge executes: boar ends at the player's ground
    const opp = charged.state.combat!.opponents[0]
    expect(actor(charged.state, 'track-boar')).toMatchObject({ x: opp.x, z: opp.z })
  })

  it('an NPC opponent is drawn at their combat position during the fight', () => {
    const entry = resolveScenario('attack Derren', place(quarryWorld(), -4, -2.3))
    const retreated = resolveScenario('retreat', entry.state) // Derren closes to the player's new ground
    const opp = retreated.state.combat!.opponents[0]
    expect(actor(retreated.state, 'derren-holt')).toMatchObject({ x: opp.x, z: opp.z, inCombat: true })
  })

  it('a wounded opponent carries its health to the renderer', () => {
    const entry = resolveScenario('attack the dog', place(quarryWorld(), 3.4, -4.3))
    expect(actor(entry.state, 'quarry-dog')).toMatchObject({ health: entry.state.combat!.opponents[0].health, maxHealth: 8 })
  })

  it('a surrender offer reads as yielding; a climbed player reads as high ground', () => {
    const w = place(quarryWorld(), -4, -2.3)
    w.npcs.find(n => n.id === 'derren-holt')!.health = 5
    const entry = resolveScenario('attack Derren', w)
    expect(entry.state.combat!.surrenderOffer).toBe(true)
    expect(actor(entry.state, 'derren-holt')).toMatchObject({ yielding: true })

    const fight = resolveScenario('attack the dog', place(quarryWorld(), 3.4, -4.3))
    const climbed = resolveScenario('climb', fight.state)
    expect(climbed.state.combat!.playerHighGround).toBe(true)
    expect(actor(climbed.state, 'player')).toMatchObject({ highGround: true })
  })

  it('a fled creature is gone the same turn; a killed one rests where it died', () => {
    const w = place(roadWorld(), 2.2, -2.5)
    w.creatures.find(c => c.id === 'road-dog')!.health = 4
    const fled = resolveScenario('attack the dog', w)
    expect(actor(fled.state, 'road-dog')).toBeUndefined()

    const kw = place(quarryWorld(), 0, -5.2)
    kw.creatures.find(c => c.id === 'quarry-dog')!.health = 3
    const entry = resolveScenario('attack the dog', kw)
    const closed = resolveScenario('observe', entry.state) // dog closes to (0.9, -5.2)
    const deathPos = { x: closed.state.combat!.opponents[0].x, z: closed.state.combat!.opponents[0].z }
    const killed = resolveScenario('strike the dog', closed.state)
    expect(killed.state.combat).toBeNull()
    expect(actor(killed.state, 'quarry-dog')).toMatchObject({ dead: true, ...deathPos })
    // and the death ground survives a save/load round trip
    const migrated = migrateWorldState(JSON.parse(JSON.stringify(killed.state)))
    expect(actor(migrated, 'quarry-dog')).toMatchObject({ dead: true, ...deathPos })
  })
})

/* ---- draw level: a mounted SceneView, canvas calls recorded ---- */
type RectCall = { style: string; x: number; y: number; w: number; h: number }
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
afterAll(() => { delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT })

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const settle = async (ms: number) => { await act(async () => { await sleep(ms) }) }
/** The dog's load-bearing body rect: 15 wide, #6e5a49. Its recorded x
 * is the JS-computed projection (the recording stub does not apply
 * canvas transforms), so it tracks the rendered position directly. */
const dogBodyXs = (canvas: HTMLCanvasElement, from: number): number[] =>
  ((canvas.getContext('2d') as unknown as { __rects: RectCall[] }).__rects)
    .slice(from).filter(r => r.style === '#6e5a49' && r.w === 15).map(r => r.x)

describe('sim/story sync — drawn pixels', () => {
  it('the diorama draws the dog where the fight put it, and flashes when a hit lands', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    /* The fight, in three states: (0) no fight — the dog prowls its
       post at (3.4, -5.2); (1) combat entry — the dog has closed 2.5
       units to the player at (0, -5.2) during the entry resolution
       itself, ending at (0.9, -5.2); (2) a strike lands (8 → 5 HP). */
    const w0 = place(quarryWorld(), 0, -5.2)
    const entry = resolveScenario('attack the dog', w0)
    const oppEntry = entry.state.combat!.opponents[0]
    expect(oppEntry).toMatchObject({ x: 0.9, z: -5.2 })
    const w3 = resolveScenario('strike the dog', entry.state).state
    expect(w3.combat!.opponents[0].health).toBeLessThan(oppEntry.health)
    expect(w3.combat!.opponents[0]).toMatchObject({ x: oppEntry.x, z: oppEntry.z })

    await act(async () => { root.render(<SceneView world={w0} />) })
    await settle(600)
    const canvas = container.querySelector('canvas')!
    const rects = (canvas.getContext('2d') as unknown as { __rects: RectCall[] }).__rects
    const before = dogBodyXs(canvas, 0)
    expect(before.length).toBeGreaterThan(0)
    /* The dog prowls ±0.9 units around its post on a 16s cycle, so no
       short sample gives the post itself — the assertions below are
       against the analytic projections: post (3.4) vs fight (0.9),
       with the camera settled on the player at x=0. */
    const proj = (wx: number) => VIEW_W / 2 + wx * WORLD_PX - 8 // body rect x = projX(wx, camX=0) - 8
    const postProj = proj(3.4), fightProj = proj(0.9)
    expect(Math.max(...before.map(x => Math.abs(x - postProj)))).toBeLessThan(0.95 * WORLD_PX + 2) // never far from its post pre-fight

    const mark = rects.length
    await act(async () => { root.render(<SceneView world={entry.state} />) })
    await settle(900) // interpolation (2.5 units at ACTOR_SPEED) arrives
    const fightMark = rects.length
    await act(async () => { root.render(<SceneView world={w3} />) })
    await settle(250)
    /* the hit flash is painted in the frames right after the drop */
    const flashSeen = rects.slice(fightMark).some(r => r.style === 'rgba(255,64,40,0.36)')
    expect(flashSeen).toBe(true)

    const after = dogBodyXs(canvas, mark)
    expect(after.length).toBeGreaterThan(0)
    const fightX = after[after.length - 1]
    /* the dog closed 2.5 units to the player: its drawn body sits on
       the FIGHT projection, a full 2.5 × WORLD_PX from its post */
    expect(Math.abs(fightX - fightProj)).toBeLessThan(3)
    expect(postProj - fightX).toBeGreaterThan(2.5 * WORLD_PX * 0.9)

    await act(async () => { root.unmount() })
    container.remove()
  }, 15000)
})
