// @vitest-environment jsdom
/**
 * THE DESCENT — regression coverage for the bug Jacob reported
 * TWICE: in the lower passage and the altar room he saw no
 * Approach and no Investigate option at all, and got stuck.
 *
 * The first round of fixes made the writing/altar investigable,
 * and derivation-level tests passed — while the trap stayed
 * live, because it was never in the derivation of a FRESH state.
 * Playing the real path down (this file) found it: the trap is a
 * STATE — standing AT the sealed stone door without the blue
 * glass fragment, note read, door already investigated. There,
 * the door's derivation chain offered nothing (no approach —
 * already there; no fit — no fragment), and with everything in
 * the room investigated, the Investigate button vanished too.
 * The room's only verbs were generics and the exit. The same
 * silence waited in the chamber once the tablet was taken.
 *
 * These tests PLAY the path (engine + deck derivation, then the
 * real App DOM) and assert the rooms always offer their objects:
 * an approach for what's out of range, an investigate/examine
 * for what's in reach, and a working exit — including from a
 * migrated save with no recorded investigations.
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import App from './App'
import { deriveDeckActions, type DeckAction, type DeckEntry } from './deck'
import { createWorld, migrateWorldState, resolveScenario, type GameState } from './engine'

const flatten = (entries: DeckEntry[]): DeckAction[] =>
  entries.flatMap(e => (e.kind === 'group' ? e.children : [e]))
const offered = (world: GameState): DeckAction[] => {
  const model = deriveDeckActions(world)
  return [...(model.pending ?? []), ...flatten(model.entries)]
}
const labels = (world: GameState): string[] => offered(world).map(a => a.label)

const GENERIC = [
  /I don't understand that/i,
  /couldn't work out a concrete action/i,
  /couldn't work out a combat action/i,
  /I understand that you want to .+ but the world needs a clearer target/i,
  /Describe what you are approaching/i,
  /\(try\s*["“]/i,
  /Describe (what|how|which|one)\b/i,
]

function play(state: GameState, command: string): GameState {
  return resolveScenario(command, structuredClone(state)).state
}
function playAll(commands: string[]): GameState {
  let s = createWorld('Rowan', 'Wanderer')
  for (const c of commands) s = play(s, c)
  return s
}

/* The real path down, exactly as a player walks it. */
const TO_QUARRY_READY = [
  'travel to the quarry',
  'approach the strange light', 'study the strange light',
  'approach Derren Holt', 'ask Derren about the winch',
  'approach the winch', 'repair the winch', 'yes',
]
const TO_PASSAGE_NO_FRAGMENT = [
  'travel to the quarry',
  'approach Derren Holt', 'ask Derren about the winch',
  'approach the winch', 'repair the winch', 'yes',
]

describe('the descent, played end to end', () => {
  it('the lower passage on arrival offers approach, investigate and the climb back', () => {
    const s = playAll(TO_QUARRY_READY)
    expect(s.scene).toBe('lower-passage')
    const ls = labels(s)
    /* The Approach box's targets, flattened: both of the room's
     * objects are reachable from the arrival spot. */
    expect(ls).toContain('The Scratched Writing')
    expect(ls).toContain('The Stone Door')
    expect(ls).toContain('Investigate')
    expect(ls).toContain('Climb Back to the Quarry')
    /* and every one of them actually works from where you stand */
    for (const action of offered(s)) {
      const r = resolveScenario(action.command, structuredClone(s))
      for (const pattern of GENERIC) expect(r.message, `${action.label} (${action.command})`).not.toMatch(pattern)
    }
  })

  it('THE STUCK STATE: at the sealed door, no fragment, everything investigated — the door still speaks', () => {
    let s = playAll(TO_PASSAGE_NO_FRAGMENT)
    s = play(s, 'approach the scratched writing')
    s = play(s, 'investigate the scratched writing')
    s = play(s, 'approach the stone door')
    s = play(s, 'investigate the stone door')
    /* Preconditions of Jacob's trap, all genuinely reached: */
    expect(s.scene).toBe('lower-passage')
    expect(s.player.inventory).not.toContain('orange glass fragment')
    expect(s.flags).toContain('found_tomas_note')
    expect(s.investigated).toEqual(expect.arrayContaining(['scratched-writing', 'rune-door']))
    /* The room must still offer its door — and examining it must
     * answer with the hint that unsticks the player: the socket
     * shaped like orange glass. */
    expect(labels(s)).toContain('Examine the Stone Door')
    expect(labels(s)).toContain('Climb Back to the Quarry')
    const r = resolveScenario('examine the stone door', structuredClone(s))
    expect(r.message).toMatch(/orange glass/i)
    /* Nothing offered in this state is a dead button. */
    for (const action of offered(s)) {
      const res = resolveScenario(action.command, structuredClone(s))
      for (const pattern of GENERIC) expect(res.message, `${action.label} (${action.command})`).not.toMatch(pattern)
    }
  })

  it('the chamber on arrival offers the altar and the door; after the tablet, both still answer', () => {
    let s = playAll(TO_QUARRY_READY)
    s = play(s, 'approach the stone door')
    s = play(s, 'insert the orange glass fragment into the stone door')
    s = play(s, 'step through the door')
    expect(s.scene).toBe('deep-chamber')
    let ls = labels(s)
    expect(ls).toContain('The Altar')
    expect(ls).toContain('The Stone Door')
    expect(ls).toContain('Investigate')
    expect(ls).toContain('Back to the Lower Passage')

    s = play(s, 'approach the altar')
    expect(labels(s)).toContain('Take the Ancient Tablet')
    s = play(s, 'take the tablet')
    expect(s.flags).toContain('found_ancient_tablet')
    /* The finished room is not a bare corridor: the altar is
     * examinable where you stand... */
    expect(labels(s)).toContain('Examine the Altar')
    const r = resolveScenario('examine the altar', structuredClone(s))
    for (const pattern of GENERIC) expect(r.message).not.toMatch(pattern)
    /* ...and at the door, the door itself answers too. */
    s = play(s, 'approach the stone door')
    expect(labels(s)).toContain('Examine the Stone Door')
    expect(labels(s)).toContain('Back to the Lower Passage')
  })

  it('a migrated save with no recorded investigations still derives the passage in full', () => {
    const played = playAll(TO_QUARRY_READY)
    const legacy = structuredClone(played) as unknown as Record<string, unknown>
    delete legacy.investigated
    const migrated = migrateWorldState(legacy)
    expect(migrated.scene).toBe('lower-passage')
    const ls = labels(migrated)
    expect(ls).toContain('The Scratched Writing')
    expect(ls).toContain('The Stone Door')
    expect(ls).toContain('Investigate')
    expect(ls).toContain('Climb Back to the Quarry')
  })
})

/* ---------- the same trap, through the real App DOM ---------- */
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
HTMLCanvasElement.prototype.getContext = function () {
  const grad = { addColorStop: () => {} }
  return new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => grad
      if (prop === 'measureText') return () => ({ width: 0 })
      if (prop === 'getImageData') return () => ({ data: [] })
      return typeof prop === 'string' ? (() => {}) : undefined
    },
    set: () => true,
  })
} as never
;(globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

async function mountWithSave(world: GameState): Promise<() => Promise<void>> {
  localStorage.clear()
  localStorage.setItem('wayward-world-save-v4', JSON.stringify({ version: 4, savedAt: Date.now(), world, message: '...', prompt: '' }))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<App />) })
  const btn = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('CONTINUE'))
  await act(async () => { btn!.click() })
  await act(async () => { await new Promise(r => setTimeout(r, 60)) })
  return async () => { await act(async () => { root.unmount() }); host.remove() }
}

describe('the descent, rendered', () => {
  it('OPTIONS in the stuck state shows the door — in the DOM, not just the derivation', async () => {
    let s = playAll(TO_PASSAGE_NO_FRAGMENT)
    s = play(s, 'approach the scratched writing')
    s = play(s, 'investigate the scratched writing')
    s = play(s, 'approach the stone door')
    s = play(s, 'investigate the stone door')
    const unmount = await mountWithSave(s)
    const options = document.querySelector('.deck-actions')!
    expect(options.textContent).toContain('Examine the Stone Door')
    expect(options.textContent).toContain('Climb Back to the Quarry')
    /* and the narration box wears the narrator's face */
    expect(document.querySelector('.deck-happening .narrator-face')).not.toBeNull()
    await unmount()
  }, 30000)
})
