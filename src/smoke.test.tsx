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
 * (the horizontal centre of the 264-wide view) across frames — including
 * after a travel — because the cinematic camera is glued to the player.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import App from './App'
import { cineCamStep, dogProwl, playerScreenX } from './scene'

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

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const settle = async (ms: number) => { await act(async () => { await sleep(ms) }) }

const rectsOf = (canvas: HTMLCanvasElement): RectCall[] =>
  ((canvas.getContext('2d') as unknown as { __rects: RectCall[] }).__rects)

const buttonByText = (text: string) =>
  [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(text))

const submitAction = async (text: string) => {
  const ta = document.querySelector('textarea')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(ta, text)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { buttonByText('DO IT')!.click() })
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

    const canvases = [...document.querySelectorAll<HTMLCanvasElement>('.sim-zone canvas')]
    expect(canvases.map(c => c.width)).toEqual([264, 480, 264])
    const [, mainCanvas, cineCanvas] = canvases

    /* cinematic: player tunic rects centred on the follow point (132) */
    const tunicCentres = () =>
      rectsOf(cineCanvas).filter(r => r.style === '#355c78' && r.w === 10 && r.h === 13).map(r => r.x + r.w / 2)
    rectsOf(cineCanvas).length = 0
    await settle(700)
    const before = tunicCentres()
    expect(before.length).toBeGreaterThan(10)
    for (const cx of before) expect(Math.abs(cx - 132)).toBeLessThanOrEqual(7)

    /* travel: all three views change scene; the cinematic stays glued */
    await submitAction('travel to the quarry')
    expect(document.body.textContent).toContain('The Old Quarry')
    rectsOf(cineCanvas).length = 0
    rectsOf(mainCanvas).length = 0
    await settle(4200)
    const after = tunicCentres()
    expect(after.length).toBeGreaterThan(10)
    for (const cx of after) expect(Math.abs(cx - 132)).toBeLessThanOrEqual(7)

    /* the dog is in the quarry scene — and it prowls, not poses */
    const dogXs = rectsOf(mainCanvas).filter(r => r.style === '#6e5a49' && r.w === 15).map(r => r.x + r.w / 2)
    expect(dogXs.length).toBeGreaterThan(10)
    expect(Math.max(...dogXs) - Math.min(...dogXs)).toBeGreaterThanOrEqual(3)

    /* combat still enters and a round resolves */
    await submitAction('attack the dog')
    expect(document.body.textContent).toMatch(/ROUND \d+/)
    await submitAction('observe')
    expect(document.body.textContent).toMatch(/ROUND \d+/)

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
