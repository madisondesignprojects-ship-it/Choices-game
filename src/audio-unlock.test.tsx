// @vitest-environment jsdom
/**
 * The silence bug (Jacob, 2026-12-06: "I just wouldn't hear
 * anything now").
 *
 * Two root causes, both reproduced in Chromium before the fix:
 *
 *   1. THE MIX WAS INAUDIBLE. The whole mix peaked at -46 dBFS
 *      at the destination (blips 0.0035 pre-bus): even with the
 *      context running, nothing the game played could be heard
 *      on iPad speakers. The system TTS narrator used to speak
 *      at system volume and mask that; the synth-only cut
 *      removed the mask, not the quiet.
 *   2. NOTHING EVER WOKE THE CONTEXT. It is born suspended
 *      (autoplay policy) and the only resume path was incidental
 *      (playSfx inside click handlers). Before the first tap the
 *      clock sat frozen at 0 and the music sequencer was
 *      guarded off — total silence — and any line revealing
 *      before that tap scheduled its blips at the frozen clock,
 *      to fire as one burst on resume.
 *
 * The fix these tests pin:
 *   - unlockAudio() resumes the context from the first user
 *     gesture (App registers a capture-phase pointerdown /
 *     keydown listener), and the context stays suspended until
 *     then — mount alone must not unlock it;
 *   - blips peak at an audible level (>= 0.1 at the gain node,
 *     ~-19 dBFS at the destination with master 0.72);
 *   - syllables arriving while the context is suspended are
 *     QUEUED and re-scheduled after resume, spaced like speech
 *     — never dropped, never a burst — and a stopped line drops
 *     its own queued syllables with it.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { unlockAudio } from './audio'
import { flushPendingBlips, pendingBlipCount, VoiceLine } from './voice'

const gainRamps: number[] = []
const oscStarts: Array<{ freq: number; start?: number }> = []
const instances: FakeAudioContext[] = []

class FakeGainParam {
  value = 1
  setValueAtTime() { /* noop */ }
  linearRampToValueAtTime(v: number) { gainRamps.push(v) }
  exponentialRampToValueAtTime() { /* noop */ }
  setTargetAtTime() { /* noop */ }
  cancelScheduledValues() { /* noop */ }
}
class FakeGain {
  gain = new FakeGainParam()
  connect() { /* noop */ }
  disconnect() { /* noop */ }
}
class FakeFilter {
  type = 'lowpass'
  frequency = { value: 0, setValueAtTime() { /* noop */ } }
  Q = { value: 0 }
  connect() { /* noop */ }
  disconnect() { /* noop */ }
}
class FakeOscillator {
  type = 'triangle'
  frequency = { value: 0, setValueAtTime: (v: number) => { this.frequency.value = v }, exponentialRampToValueAtTime: () => { /* noop */ } }
  detune = { setValueAtTime() { /* noop */ } }
  onended: (() => void) | null = null
  connect() { /* noop */ }
  disconnect() { /* noop */ }
  start(when?: number) { oscStarts.push({ freq: this.frequency.value, start: when }) }
  stop() { /* noop */ }
}
class FakeAudioContext {
  currentTime = 0
  state = 'suspended'
  sampleRate = 44100
  destination = {}
  resumeCalls: Array<{ stateBefore: string }> = []
  /** The test stands in for the browser's gesture blessing: only
   * when true does resume() actually wake the context. */
  activationGranted = false
  private listeners: Record<string, Array<() => void>> = {}
  constructor() { instances.push(this) }
  createGain() { return new FakeGain() }
  createBiquadFilter() { return new FakeFilter() }
  createOscillator() { return new FakeOscillator() }
  createBuffer(_channels: number, length: number) { return { getChannelData: () => new Float32Array(length) } }
  createBufferSource() { return { buffer: null, connect() { /* noop */ }, start() { /* noop */ }, stop() { /* noop */ }, disconnect() { /* noop */ } } }
  addEventListener(type: string, fn: () => void) { (this.listeners[type] ??= []).push(fn) }
  removeEventListener() { /* noop */ }
  resume() {
    this.resumeCalls.push({ stateBefore: this.state })
    if (this.activationGranted && this.state !== 'running') {
      this.state = 'running'
      for (const fn of this.listeners['statechange'] ?? []) fn()
    }
    return Promise.resolve()
  }
}

const ctxCache = new WeakMap<HTMLCanvasElement, unknown>()
function recordingCtx(canvas: HTMLCanvasElement) {
  const rects: Array<{ style: string; x: number; y: number; w: number; h: number }> = []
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
  ;(window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext
  ;(globalThis as Record<string, unknown>).OscillatorNode = FakeOscillator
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

afterEach(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
})

/** The audio module holds one shared context for the suite: reset
 * the fake between tests so each one starts suspended, unblessed,
 * with an empty queue. */
beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  gainRamps.length = 0
  oscStarts.length = 0
  for (const ctx of instances) {
    ctx.state = 'suspended'
    ctx.activationGranted = false
    ctx.resumeCalls.length = 0
  }
  expect(pendingBlipCount()).toBe(0)
})

function feedWhole(line: VoiceLine, text: string) {
  for (let i = 0; i < text.length; i++) line.feed(i)
}

describe('the context wakes on the first gesture', () => {
  it('stays suspended through mount-era calls and unlocks on a gesture', () => {
    unlockAudio()
    const ctx = instances[0]
    expect(ctx).toBeDefined()
    expect(ctx.resumeCalls.length).toBeGreaterThan(0)
    expect(ctx.state).toBe('suspended')
    ctx.activationGranted = true
    unlockAudio()
    expect(ctx.state).toBe('running')
  })

  it('a pointerdown anywhere in the mounted app unlocks audio', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => { root.render(<App />) })
    const ctx = instances[0]
    expect(ctx).toBeDefined()
    /* Mounting alone must not unlock it: the settings/music
     * effects call ensure() (and resume()) with no gesture. */
    expect(ctx.state).toBe('suspended')
    ctx.activationGranted = true
    await act(async () => {
      window.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    })
    expect(ctx.state).toBe('running')
    await act(async () => { root.unmount() })
    host.remove()
  })
})

describe('blips are audible', () => {
  it('a syllable peaks at an audible gain, not a whisper', () => {
    const ctx = instances[0] ?? null
    if (ctx) { ctx.activationGranted = true; unlockAudio() }
    const line = new VoiceLine('hello world', 'narrator')
    feedWhole(line, 'hello world')
    line.stop()
    expect(gainRamps.length).toBeGreaterThan(0)
    const peak = Math.max(...gainRamps)
    /* The old peak (0.0035) measured -50 dBFS at the destination.
     * 0.16 lands blips around -19 dBFS with master 0.72: clearly
     * audible, nowhere near clipping. */
    expect(peak).toBeGreaterThanOrEqual(0.1)
    expect(peak).toBeLessThan(0.5)
  })
})

describe('syllables are never dropped while suspended', () => {
  it('queues while suspended and re-schedules, spaced, on resume', () => {
    const text = 'the quick brown fox'
    const line = new VoiceLine(text, 'mara')
    feedWhole(line, text)
    expect(oscStarts.length).toBe(0)
    expect(pendingBlipCount()).toBeGreaterThan(0)
    const ctx = instances[0]
    ctx.activationGranted = true
    unlockAudio()
    expect(ctx.state).toBe('running')
    expect(pendingBlipCount()).toBe(0)
    expect(oscStarts.length).toBeGreaterThan(0)
    /* Flushed blips are spaced like speech (0.07s apart), not a
     * single burst at one frozen timestamp. */
    const starts = [...new Set(oscStarts.map(o => o.start ?? 0))]
    expect(starts.length).toBeGreaterThan(1)
    line.stop()
  })

  it('a stopped line drops its queued syllables with it', () => {
    const text = 'the quick brown fox'
    const line = new VoiceLine(text, 'mara')
    feedWhole(line, text)
    expect(pendingBlipCount()).toBeGreaterThan(0)
    line.stop()
    expect(pendingBlipCount()).toBe(0)
    expect(oscStarts.length).toBe(0)
    /* And nothing leaks out on a later resume. */
    const ctx = instances[0]
    ctx.activationGranted = true
    flushPendingBlips()
    expect(oscStarts.length).toBe(0)
  })
})
