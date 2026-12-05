// @vitest-environment jsdom
/**
 * The YOU card's portrait — and the bug Jacob caught: "it's showing
 * a brown clothed character when mine is blue."
 *
 * Root cause: the sim has ALWAYS drawn the player in one blue
 * (cloak base #355c78 — the outdoor stage, the shack interior),
 * but CharacterModel picked its colours from the character's
 * BACKGROUND: Soldier painted it brown (#765044), Apprentice
 * violet. The fix is one shared appearance, PLAYER_FIGURE, drawn
 * by the world and by every portrait alike. These tests pin it:
 * for EVERY background, the portrait's paint carries the player's
 * own cloak anchor (the 10×13 base rect in #355c78, the load-
 * bearing rect the scene art is built around) and none of the old
 * background browns/violets; and the deck's bust framing keeps the
 * head — hood crown and face — inside its crop.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CharacterModel, PLAYER_FIGURE } from './scene'

type Fill = { style: string; x: number; y: number; w: number; h: number }
const fills: Fill[] = []
const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()

function stubCtx(canvas: HTMLCanvasElement) {
  const ctx: Record<string, unknown> = {
    canvas, fillStyle: '#000', globalAlpha: 1,
    fillRect(x: number, y: number, w: number, h: number) {
      fills.push({ style: String(ctx.fillStyle), x, y, w, h })
    },
    clearRect: () => { /* noop */ },
    save: () => { /* noop */ }, restore: () => { /* noop */ },
    translate: () => { /* noop */ }, scale: () => { /* noop */ },
    beginPath: () => { /* noop */ }, fill: () => { /* noop */ },
    ellipse: () => { /* noop */ },
  }
  return ctx
}

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!ctxCache.has(this)) ctxCache.set(this, stubCtx(this))
    return ctxCache.get(this)
  } as typeof HTMLCanvasElement.prototype.getContext
})

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

async function renderPortrait(background: string, variant: 'full' | 'bust') {
  fills.length = 0
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<CharacterModel background={background} variant={variant} />) })
  const canvas = host.querySelector('canvas')!
  const paint = [...fills]
  await act(async () => { root.unmount() })
  host.remove()
  return { canvas, paint }
}

/* drawPerson's cloak anchor: the torso base rect, figure-space
 * (15, 25) at 10×13, filled with the palette's base colour. */
const cloakAnchor = (paint: Fill[]) =>
  paint.find(f => f.x === 15 && f.y === 25 && f.w === 10 && f.h === 13)

describe('the portrait wears the player’s own colours', () => {
  it('PLAYER_FIGURE is the sim’s blue', () => {
    expect(PLAYER_FIGURE.base).toBe('#355c78')
    expect(PLAYER_FIGURE.head).toBe('hood')
  })

  for (const background of ['Wanderer', 'Soldier', 'Apprentice']) {
    it(`background ${background}: the bust paints the blue cloak, never the old background palette`, async () => {
      const { canvas, paint } = await renderPortrait(background, 'bust')
      expect(cloakAnchor(paint)?.style).toBe(PLAYER_FIGURE.base)
      /* the old per-background wardrobes are gone from the paint */
      expect(paint.some(f => f.style === '#765044')).toBe(false) // Soldier brown
      expect(paint.some(f => f.style === '#594b79')).toBe(false) // Apprentice violet
      /* the bust is a 4:3 close frame, not the full-figure canvas */
      expect(canvas.getAttribute('width')).toBe('200')
      expect(canvas.getAttribute('height')).toBe('150')
    })

    it(`background ${background}: the full figure (inventory portrait) matches too`, async () => {
      const { paint } = await renderPortrait(background, 'full')
      expect(cloakAnchor(paint)?.style).toBe(PLAYER_FIGURE.base)
      expect(paint.some(f => f.style === '#765044')).toBe(false)
    })
  }

  it('the bust crop keeps the head in frame: hood crown and face are painted', async () => {
    const { paint } = await renderPortrait('Wanderer', 'bust')
    /* hood crown: figure-space (14, 14) at 12×3, in the cloak base */
    expect(paint.some(f => f.x === 14 && f.y === 14 && f.w === 12 && f.h === 3 && f.style === PLAYER_FIGURE.base)).toBe(true)
    /* the face: figure-space (17, 17) at 7×7, in the skin tone */
    expect(paint.some(f => f.x === 17 && f.y === 17 && f.w === 7 && f.h === 7 && f.style === PLAYER_FIGURE.skin)).toBe(true)
  })
})
