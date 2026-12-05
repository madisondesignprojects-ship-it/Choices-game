// @vitest-environment jsdom
/**
 * The first-person gaze, recalibrated (Jacob): the automatic scan
 * takes in MORE of the periphery on each side, and its back-and-
 * forth runs at ONE THIRD of the speed the global ×3 round gave
 * it. These pins are numeric, not relative:
 *  - the profile amplitudes are the new ranges (daylight 0.18 →
 *    0.52 rad, night 0.42 → 0.68, combat 0.55 → 0.85), dwells
 *    unchanged;
 *  - the slowdown dial is exactly 3 against ANIM_SPEED's 3, so the
 *    clock FirstPersonView feeds the gaze — (dt · ANIM_SPEED) /
 *    GAZE_SCAN_SLOWDOWN — is plain real time, one third of the old
 *    feed;
 *  - simulated over a seeded minute, target switches (the scan's
 *    back-and-forth) come ~3× less often on the new feed, while
 *    the gaze actually REACHES offsets the old amplitude forbade.
 */
import { describe, expect, it } from 'vitest'
import { ANIM_SPEED, GAZE_SCAN_SLOWDOWN, gazeProfile, gazeStep, type GazeState } from './scene'

/* a deterministic rand: the same sequence for both feeds, so the
 * comparison is the feed's, not the dice's */
const lcg = (seed: number) => {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Run the gaze for 60 real seconds at 60fps, the clock advancing
 * `feed`× per real second (3 = the old ×3 feed, 1 = the new feed),
 * and count how often the scan picks a new target, and how far the
 * offset ever actually travels. */
const runGaze = (feed: number) => {
  let g: GazeState = { offset: 0, target: 0, next: 0 }
  let t = 0, switches = 0, prevTarget = g.target, maxAbs = 0
  const rand = lcg(42)
  for (let i = 0; i < 3600; i++) {
    const step = (1 / 60) * feed
    t += step
    g = gazeStep(g, t, step, false, false, rand)
    if (g.target !== prevTarget) { switches++; prevTarget = g.target }
    maxAbs = Math.max(maxAbs, Math.abs(g.offset))
  }
  return { switches, maxAbs }
}

describe('the FP gaze: wider sweep, one-third speed', () => {
  it('the amplitudes are the new, wider ranges — dwells untouched', () => {
    expect(gazeProfile(false, false)).toEqual({ amp: 0.52, dwellMin: 1.6, dwellMax: 3.4 }) // day: was 0.18
    expect(gazeProfile(false, true)).toEqual({ amp: 0.68, dwellMin: 0.6, dwellMax: 1.5 }) // night: was 0.42
    expect(gazeProfile(true, false)).toEqual({ amp: 0.85, dwellMin: 0.35, dwellMax: 0.9 }) // combat: was 0.55
  })

  it('the slowdown dial cancels the global ×3 exactly', () => {
    expect(ANIM_SPEED).toBe(3)
    expect(GAZE_SCAN_SLOWDOWN).toBe(3)
    /* the fed dt: (dt · ANIM_SPEED) / GAZE_SCAN_SLOWDOWN === dt —
       the gaze runs on real time, one third of its ×3-round rate */
    const dt = 1 / 60
    expect((dt * ANIM_SPEED) / GAZE_SCAN_SLOWDOWN).toBeCloseTo(dt, 12)
  })

  it('over a seeded minute the scan switches targets ~3× less often — and reaches past the old amplitude', () => {
    const oldFeed = runGaze(ANIM_SPEED) // the ×3 round's clock rate
    const newFeed = runGaze(ANIM_SPEED / GAZE_SCAN_SLOWDOWN) // this round's feed: real time
    const ratio = oldFeed.switches / newFeed.switches
    expect(ratio).toBeGreaterThan(2.4)
    expect(ratio).toBeLessThan(3.6)
    /* Reach: gazeStep only ever eases the offset TOWARD a target,
       and targets live within ±amp — so under the old daylight
       amplitude (0.18) the offset could never pass 0.18. On the new
       feed it travels well past that bound, out to the periphery
       the wider sweep promised. */
    expect(newFeed.maxAbs).toBeGreaterThan(0.45)
    expect(newFeed.maxAbs).toBeLessThanOrEqual(gazeProfile(false, false).amp + 1e-9)
    console.log(`gaze cadence: old clock ${oldFeed.switches} switches/min, new clock ${newFeed.switches} switches/min (ratio ${ratio.toFixed(2)}); new reach ${newFeed.maxAbs.toFixed(2)} rad (old amplitude bound: 0.18)`)
  })
})
