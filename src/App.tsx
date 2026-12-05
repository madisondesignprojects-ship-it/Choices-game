import { useEffect, useMemo, useRef, useState } from 'react'
import { advanceWorldTime, createWorld, migrateWorldState, playerWeapon, resolveScenario, type GameState } from './engine'
import { deriveDeckActions, deriveMap, isInsideShack, MAP_EDGES, type DeckAction, type DeckEntry, type DeckGroup } from './deck'
import SceneView, { CharacterModel, FirstPersonView, NarratorFace, sceneName, ZoneBackdrop } from './scene'
import { modeForWorld, playSfx, setAmbientEnabled, setAudioEnabled, setAudioMode, setAudioVolume, setMusicEnabled, setSfxEnabled } from './audio'
import { setVoiceEnabled, startVoiceLine } from './voice'
import { TextReveal, voiceStyleForLine } from './reveal'

const SAVE_KEY = 'wayward-world-save-v4'
const LEGACY_SAVE_KEYS = ['wayward-world-save-v3', 'wayward-world-save-v2']

const OPENING_MESSAGE = 'Oh, good. You’re awake.\nI was starting to think you were dead.'
const OPENING_PROMPT = 'The bush is watching you from beside the broken shack. What do you do?'

/** Creation is button-driven like the rest of the game — there is
 * no text field anywhere in the app, so the name is chosen from a
 * list of names that belong to this world rather than typed. */
const NAME_OPTIONS = ['Rowan', 'Maren', 'Ash', 'Bryn', 'Corin', 'Elowen', 'Hollis', 'Kael', 'Wanderer']

type Overlay = 'journal' | 'pack' | 'menu' | 'settings' | null

/** One entry in the deck's event log: the narrative beat a command
 * produced, stamped with the world's own day and time. Session state
 * only — the engine's journal remains the permanent record. */
type LogEntry = { id: number; day: number; time: string; text: string; refused: boolean }

const KIND_MARKS: Record<DeckAction['kind'], string> = {
  confirm: '✓', deny: '✕', talk: '❝', approach: '→', travel: '➶', enter: '⇥', exit: '⇤',
  investigate: '◎', creature: '⚔', combat: '⚔', take: '✥', item: '◆', rest: '☾', misc: '·', use: '✦',
}

/* Drawn symbols for the OPTIONS boxes (Jacob: the selections box
 * should POP — "almost as visual as the simulation"). Inline SVG
 * in the game's line language — shield, swords, eye, speech,
 * pack, road — never emoji. The same set supplies the panel's
 * context emblem (the big corner mark that changes with the
 * theme: a shield when a fight starts, orange glass underground). */
const ICONS: Record<string, { paths: string[]; circles?: Array<[number, number, number]> }> = {
  shield: { paths: ['M12 3l7 2.5V11c0 4.6-3 7.6-7 9.2-4-1.6-7-4.6-7-9.2V5.5L12 3z', 'M12 7v7'] },
  attack: { paths: ['M4.5 4.5c2.8.8 6.3 4.3 7.5 7M19.5 4.5c-2.8.8-6.3 4.3-7.5 7', 'M6.8 14.8L4 17.6M17.2 14.8L20 17.6', 'M4 20.5l2.3-2.3M20 20.5l-2.3-2.3'] },
  approach: { paths: ['M4 12h13M13 6l6 6-6 6'] },
  eye: { paths: ['M2.5 12c2.8-4.8 6-7 9.5-7s6.7 2.2 9.5 7c-2.8 4.8-6 7-9.5 7s-6.7-2.2-9.5-7z'], circles: [[12, 12, 2.1]] },
  talk: { paths: ['M4 4.5h16V15h-9.5L5 19.5v-15z', 'M8 8.5h8M8 11.8h5'] },
  pack: { paths: ['M6.5 8V7a5.5 5.5 0 0111 0v1', 'M5 8h14l-1.1 12.2H6.1L5 8z', 'M9.5 12.5h5'] },
  travel: { paths: ['M7.5 20L11 4M16.5 20L13 4', 'M12 17.5v-2.2M12 12V9.8M12 6.8V5'] },
  gather: { paths: ['M5.5 19.5C5.5 11 12 5.5 19.5 5.5c0 8-4.8 14-13 14z', 'M5.5 19.5c2.8-5.8 6.5-9.3 10.5-11'] },
  door: { paths: ['M6.5 21V4a1 1 0 011-1h9a1 1 0 011 1v17', 'M4 21h16'], circles: [[14.2, 12, 1]] },
  exit: { paths: ['M9.5 21H6a1 1 0 01-1-1V4a1 1 0 011-1h3.5', 'M15.5 16.5L20 12l-4.5-4.5', 'M20 12H9.5'] },
  take: { paths: ['M12 3.5V13', 'M7.5 9L12 13.5L16.5 9', 'M5 20h14'] },
  spark: { paths: ['M12 3l1.9 6.1L20 11l-6.1 1.9L12 19l-1.9-6.1L4 11l6.1-1.9L12 3z'] },
  moon: { paths: ['M19.5 14.5A8.2 8.2 0 1110 4.2a6.8 6.8 0 009.5 10.3z'] },
  check: { paths: ['M5 12.8l4.4 4.4L19 7.5'] },
  cross: { paths: ['M6 6l12 12M18 6L6 18'] },
  question: { paths: ['M9.2 9a2.9 2.9 0 115.6.7c-.3 1.8-2.8 2.1-2.8 3.8'], circles: [[12, 18.6, 1.1]] },
  lantern: { paths: ['M9.5 3.5h5', 'M10.2 3.5V7h3.6V3.5', 'M8 7h8l1.1 9.5H6.9L8 7z', 'M9 20.5h6'], circles: [[12, 11.8, 2.2]] },
  diamond: { paths: ['M12 3l6.5 9L12 21l-6.5-9L12 3z', 'M12 8l2.8 4L12 16l-2.8-4L12 8z'] },
  compass: { paths: ['M12 3v3M12 18v3M3 12h3M18 12h3', 'M12 8.2l2.1 3.8L12 15.8l-2.1-3.8L12 8.2z'] },
}

function DeckIcon({ name }: { name: string }) {
  const icon = ICONS[name] ?? ICONS.compass
  return (
    <svg className="deck-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icon.paths.map((d, i) => <path key={i} d={d} />)}
      {icon.circles?.map(([cx, cy, r], i) => <circle key={`c${i}`} cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />)}
    </svg>
  )
}

const KIND_ICONS: Record<DeckAction['kind'], string> = {
  confirm: 'check', deny: 'cross', talk: 'talk', approach: 'approach', travel: 'travel', enter: 'door', exit: 'exit',
  investigate: 'eye', creature: 'attack', combat: 'attack', take: 'take', item: 'pack', rest: 'moon', misc: 'compass', use: 'spark',
}
const GROUP_ICONS: Record<string, string> = {
  'Approach': 'approach', 'Attack': 'attack', 'Gather': 'gather', 'Your Pack': 'pack', 'Travel': 'travel', 'Throw': 'spark',
}
const groupIconName = (entry: DeckGroup): string =>
  GROUP_ICONS[entry.label] ?? (entry.children.some(c => c.kind === 'talk') ? 'talk' : 'compass')

/** Display positions for the deck's parchment map (viewBox
 * 300×300 — see the map's own note in style.css: the sheet is
 * designed natively at the shape its panel actually has, after
 * rounds in which a wrong-shaped drawing was stretched by
 * preserveAspectRatio="none" and every circle became a pancake.
 * The panel stands SQUARE now, beside the event log, so the
 * sheet is square too). deck.ts still owns the honest data —
 * which places are known, visited, current, and which travel
 * command a click dispatches — but the drawing is a picture, not
 * a node diagram: a meadow in the west, the eastbound track
 * drawn as a road, the quarry as a worked pit in the east, and
 * below a full-width cutaway of worked earth, the passage and
 * chamber under the quarry, laid out proportionally to deck.ts's
 * own MAP_PLACES geography (clearing west, road centre, quarry
 * east; the shaft below the quarry, the chamber below the
 * passage). lx/ly are label anchor points. */
const MAP_ART: Record<string, { x: number; y: number; lx: number; ly: number }> = {
  'clearing': { x: 58, y: 74, lx: 58, ly: 102 },
  'road': { x: 152, y: 88, lx: 152, ly: 116 },
  'quarry': { x: 240, y: 58, lx: 240, ly: 20 },
  'lower-passage': { x: 226, y: 208, lx: 186, ly: 212 },
  'deep-chamber': { x: 248, y: 254, lx: 248, ly: 284 },
}

const standingTierWord = (standing: number) =>
  standing <= -2 ? 'HOSTILE' : standing < 0 ? 'WARY' : standing === 0 ? 'NEUTRAL' : standing >= 2 ? 'TRUSTED' : 'FRIENDLY'

const phaseOf = (time: string): string => {
  const m = /^(\d{2}):(\d{2})$/.exec(time)
  if (!m) return time // the engine sometimes speaks in labels (NIGHT, LATE DUSK)
  const h = Number(m[1])
  return h < 5 ? 'Night' : h < 8 ? 'Dawn' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 20 ? 'Dusk' : 'Night'
}

type SettingsProps = {
  audioEnabled: boolean; setAudioEnabledState: (value: boolean) => void
  audioVolume: number; setAudioVolumeState: (value: number) => void
  musicEnabled: boolean; setMusicEnabledState: (value: boolean) => void
  sfxEnabled: boolean; setSfxEnabledState: (value: boolean) => void
  ambientEnabled: boolean; setAmbientEnabledState: (value: boolean) => void
  voiceEnabled: boolean; setVoiceEnabledState: (value: boolean) => void
  onBack?: () => void
}

function SettingsPanel(props: SettingsProps) {
  const { audioEnabled, setAudioEnabledState, audioVolume, setAudioVolumeState, musicEnabled, setMusicEnabledState, sfxEnabled, setSfxEnabledState, ambientEnabled, setAmbientEnabledState, voiceEnabled, setVoiceEnabledState, onBack } = props
  return <div className="settings-content">
    <p className="quiet">AUDIO</p>
    <label className="setting-row"><span><b>MASTER SOUND</b><small>Mute or enable all game audio</small></span><input type="checkbox" checked={audioEnabled} onChange={e => { setAudioEnabledState(e.target.checked); if (e.target.checked) playSfx('confirm') }} /></label>
    <label className="setting-row"><span><b>MUSIC</b><small>Exploration, location, and combat themes</small></span><input type="checkbox" checked={musicEnabled} onChange={e => setMusicEnabledState(e.target.checked)} /></label>
    <label className="setting-row"><span><b>SOUND EFFECTS</b><small>Combat, movement, and interface sounds</small></span><input type="checkbox" checked={sfxEnabled} onChange={e => setSfxEnabledState(e.target.checked)} /></label>
    <label className="setting-row"><span><b>AMBIENCE</b><small>Environmental atmosphere and subtle world sounds</small></span><input type="checkbox" checked={ambientEnabled} onChange={e => setAmbientEnabledState(e.target.checked)} /></label>
    <label className="setting-row"><span><b>CHARACTER VOICES</b><small>Chirpy, Animal Crossing-style vocal sounds for spoken text</small></span><input type="checkbox" checked={voiceEnabled} onChange={e => setVoiceEnabledState(e.target.checked)} /></label>
    <label className="setting-volume"><span><b>MASTER VOLUME</b><strong>{Math.round(audioVolume * 100)}%</strong></span><input type="range" min="0" max="1" step="0.01" value={audioVolume} onChange={e => setAudioVolumeState(Number(e.target.value))} /></label>
    <p className="quiet settings-note">Settings are saved automatically on this device.</p>
    {onBack && <button className="primary settings-back" onClick={onBack}>BACK TO GAME</button>}
  </div>
}

type NarrationBoxProps = { text: string; scene: string; combat: boolean; situation: string; accelerateRef: { current: () => void } }

/** The narration box: the game's spoken text, and the stone face
 * that speaks it. ONE TextReveal (reveal.ts) is the clock for
 * everything in this box — the letters land by its ticks, the
 * voice line is fed character by character from its onChar hook
 * (so a syllable sounds at the moment its letters appear, and the
 * punctuation holds built into the reveal pause the voice too),
 * and the narrator face's `speaking` state is the reveal's own —
 * mouth, letters and sound start and stop together.
 *
 * This replaces the component ChatGPT shipped, in which the text
 * advanced on a setInterval while the voice pre-scheduled the
 * whole line on a separate WebAudio timeline and a tap restarted
 * the voice from a guessed character fraction: two clocks, steady
 * drift, and a caret assertion in their own tests that had to be
 * deleted as "timing-sensitive" rather than fixed.
 *
 * A tap anywhere in the box calls accelerate() — 4× from wherever
 * the reveal stands — and a tap after the line has finished is a
 * no-op by construction: nothing restarts, nothing replays. */
function NarrationBox({ text, scene, combat, situation, accelerateRef }: NarrationBoxProps) {
  const [shown, setShown] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const revealRef = useRef<TextReveal | null>(null)

  useEffect(() => {
    const line = startVoiceLine(text, voiceStyleForLine(text, scene, combat))
    const reveal = new TextReveal(text, {
      onChar: index => line?.feed(index),
    })
    revealRef.current = reveal
    setShown('')
    setSpeaking(reveal.speaking)
    let raf = 0
    let lastShown = -1
    const loop = (t: number) => {
      reveal.tick(t)
      if (reveal.revealed !== lastShown) {
        lastShown = reveal.revealed
        setShown(text.slice(0, reveal.revealed))
      }
      setSpeaking(prev => (prev === reveal.speaking ? prev : reveal.speaking))
      if (!reveal.done) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      line?.stop()
      revealRef.current = null
    }
  }, [text, scene, combat])

  useEffect(() => {
    accelerateRef.current = () => revealRef.current?.accelerate()
    return () => { accelerateRef.current = () => {} }
  }, [accelerateRef])

  return (
    <>
      <div className="deck-narration-body">
        <p className="deck-scene">
          {shown}
          {speaking && <span className="type-caret" aria-hidden="true">▍</span>}
        </p>
        {situation && <p className="deck-situation">{situation}</p>}
      </div>
      <div className="deck-narrator">
        <NarratorFace speaking={speaking} />
      </div>
    </>
  )
}

export default function App() {
  const [screen, setScreen] = useState<'title' | 'create' | 'game' | 'settings'>('title')
  const [name, setName] = useState('Wanderer')
  const [background, setBackground] = useState('Wanderer')
  const [motivation, setMotivation] = useState('Find my own path')
  const [world, setWorld] = useState<GameState | null>(null)
  const [message, setMessage] = useState(OPENING_MESSAGE)
  const [prompt, setPrompt] = useState(OPENING_PROMPT)
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [inventoryTab, setInventoryTab] = useState<'all' | 'weapons' | 'tools' | 'supplies' | 'keepsakes'>('all')
  const [audioEnabled, setAudioEnabledState] = useState(() => { try { return localStorage.getItem('wayward-audio-enabled') !== 'false' } catch { return true } })
  const [audioVolume, setAudioVolumeState] = useState(() => { try { const saved = Number(localStorage.getItem('wayward-audio-volume')); return Number.isFinite(saved) && localStorage.getItem('wayward-audio-volume') !== null ? Math.max(0, Math.min(1, saved)) : 0.72 } catch { return 0.72 } })
  const [musicEnabled, setMusicEnabledState] = useState(() => { try { return localStorage.getItem('wayward-music-enabled') !== 'false' } catch { return true } })
  const [sfxEnabled, setSfxEnabledState] = useState(() => { try { return localStorage.getItem('wayward-sfx-enabled') !== 'false' } catch { return true } })
  const [ambientEnabled, setAmbientEnabledState] = useState(() => { try { return localStorage.getItem('wayward-ambient-enabled') !== 'false' } catch { return true } })
  const [voiceEnabled, setVoiceEnabledState] = useState(() => { try { return localStorage.getItem('wayward-voice-enabled') !== 'false' } catch { return true } })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [log, setLog] = useState<LogEntry[]>([])
  const [openBox, setOpenBox] = useState<string | null>(null)
  const logId = useRef(0)
  const lastWorldTickRef = useRef(Date.now())
  const logRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const accelerateDialogueRef = useRef<() => void>(() => {})
  const keyTargetsRef = useRef<Array<() => void>>([])
  /* Mirrors for the once-registered keyboard handler: it must read
   * the CURRENT screen, overlay and submission state, not the
   * render it was born in. */
  const screenRef = useRef(screen); screenRef.current = screen
  const overlayRef = useRef(overlay); overlayRef.current = overlay
  const submittingRef = useRef(isSubmitting); submittingRef.current = isSubmitting
  const openBoxRef = useRef(openBox); openBoxRef.current = openBox

  /* Viewport sizing: iOS Safari and in-app browsers do not always
     agree with the layout viewport about how much screen the game
     actually gets (browser chrome, split views), so the visual
     viewport is mirrored into CSS vars and the shells size from
     them. There is no text input anywhere in the game any more —
     play is buttons only — so nothing here serves a keyboard; the
     kb-open handling that used to hide the sim zone while typing
     went away with the input it served. */
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const update = () => {
      root.style.setProperty('--app-height', `${vv.height}px`)
      root.style.setProperty('--app-top', `${vv.offsetTop}px`)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--app-height')
      root.style.removeProperty('--app-top')
    }
  }, [])
  const titleWorld = useMemo(() => createWorld('Wanderer', 'Wanderer', 'Find my own path'), [])

  useEffect(() => { setAudioEnabled(audioEnabled); setAudioVolume(audioVolume); setMusicEnabled(musicEnabled); setSfxEnabled(sfxEnabled); setAmbientEnabled(ambientEnabled); setVoiceEnabled(voiceEnabled && audioEnabled); try { localStorage.setItem('wayward-voice-enabled', String(voiceEnabled)); localStorage.setItem('wayward-audio-enabled', String(audioEnabled)); localStorage.setItem('wayward-audio-volume', String(audioVolume)); localStorage.setItem('wayward-music-enabled', String(musicEnabled)); localStorage.setItem('wayward-sfx-enabled', String(sfxEnabled)); localStorage.setItem('wayward-ambient-enabled', String(ambientEnabled)) } catch { /* audio still works without persistence */ } }, [audioEnabled, audioVolume, musicEnabled, sfxEnabled, ambientEnabled, voiceEnabled])

  useEffect(() => { setAudioMode(screen === 'game' && world ? modeForWorld(world.scene, !!world.combat, Number(world.time.slice(0, 2)) || 12) : screen === 'title' ? 'title' : null) }, [screen, world?.scene, world?.combat, world?.time])

  const canContinue = useMemo(() => {
    try { return !!(localStorage.getItem(SAVE_KEY) || LEGACY_SAVE_KEYS.map(key => localStorage.getItem(key)).find(Boolean)) } catch { return false }
  }, [screen])

  const start = () => {
    playSfx('confirm')
    const fresh = createWorld(name, background, motivation)
    setWorld(fresh)
    setMessage(OPENING_MESSAGE)
    setPrompt(`Your reason for traveling: ${motivation}. The bush is watching you from beside the broken shack. What do you do?`)
    setLog([{ id: ++logId.current, day: fresh.day, time: fresh.time, text: OPENING_MESSAGE, refused: false }])
    setOpenBox(null)
    setNotice(''); setOverlay(null); setScreen('game')
  }

  const continueGame = () => {
    playSfx('confirm')
    try {
      const raw = localStorage.getItem(SAVE_KEY) || LEGACY_SAVE_KEYS.map(key => localStorage.getItem(key)).find(Boolean)
      if (raw) {
        const d = JSON.parse(raw)
        const migrated = migrateWorldState(d.world ?? {})
        const offlineMinutes = d.savedAt ? Math.max(0, Math.floor((Date.now() - d.savedAt) / 10000)) : 0
        const resumed = advanceWorldTime(migrated, Math.min(10080, offlineMinutes))
        setWorld(resumed)
        setMessage(d.message ?? 'The world settles around you.')
        setPrompt(d.prompt ?? 'What do you do next?')
        setLog([{ id: ++logId.current, day: resumed.day, time: resumed.time, text: d.message ?? 'The world settles around you.', refused: false }])
        setOpenBox(null)
        setOverlay(null); setScreen('game')
      }
    } catch { setNotice('Save could not be loaded.') }
  }

  const save = () => {
    if (!world) return
    playSfx('save')
    localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 4, savedAt: Date.now(), world, message, prompt }))
    setSaved(true)
    window.setTimeout(() => setSaved(false), 1600)
  }

  /* The world clock keeps turning while you play (same cadence as before). */
  useEffect(() => {
    if (screen !== 'game') return
    lastWorldTickRef.current = Date.now()
    const tick = window.setInterval(() => {
      const now = Date.now()
      const elapsedMinutes = Math.floor((now - lastWorldTickRef.current) / 10000)
      if (elapsedMinutes > 0) {
        lastWorldTickRef.current += elapsedMinutes * 10000
        setWorld(current => current ? advanceWorldTime(current, elapsedMinutes) : current)
      }
    }, 1000)
    return () => window.clearInterval(tick)
  }, [screen])

  useEffect(() => {
    if (!world) return
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 4, savedAt: Date.now(), world, message, prompt }))
    } catch { setNotice('AUTO-SAVE UNAVAILABLE') }
  }, [world, message, prompt])

  /* The one pipeline for the game's only input surface: every deck
     button (and every map node) dispatches its command string
     through here, so a tap is a complete act to the world — same
     resolver, same journal, same autosave, same pending states.
     The derivation in deck.ts is the guarantee that a button exists
     for everything the resolver would accept; deck.test.ts resolves
     every offered command to prove it. */
  const submitCommand = async (commandText: string) => {
    if (!world || !commandText.trim() || isSubmitting) return
    const rawInput = commandText.trim()
    setIsSubmitting(true)
    try {
      const result = resolveScenario(rawInput, world)
      const normalizedAction = rawInput.toLowerCase()
      if (!result.accepted) playSfx('reject')
      else if (/attack|strike|swing|stab|sword|dagger|shield|parry|block|dodge/.test(normalizedAction)) playSfx('metal')
      else if (/spell|cast|magic|rune|light/.test(normalizedAction)) playSfx('magic')
      else if (/open|close|door|unlock|push|pull|winch/.test(normalizedAction)) playSfx('door')
      else if (/take|pick up|collect|grab|find|search/.test(normalizedAction)) playSfx('pickup')
      else if (/walk|travel|leave|head|go to|follow|approach|move|run/.test(normalizedAction)) { playSfx('footstep'); window.setTimeout(() => playSfx('footstep'), 230) }
      else if (/talk|ask|tell|question|greet|speak|say|whisper/.test(normalizedAction)) playSfx('dialogue')
      else playSfx('rustle')
      let finalState = result.state
      if (result.accepted) {
        result.state.history.push(rawInput)
        const minutes = /rest|sleep|catch my breath/i.test(normalizedAction) ? 120 : /leave|head|travel|walk|go to|follow|take the road/i.test(normalizedAction) ? 45 : 5
        finalState = advanceWorldTime(result.state, minutes)
      }
      setWorld(finalState)
      setMessage(result.message); setPrompt(result.prompt)
      setNotice(result.accepted ? 'accepted' : 'rejected')
      /* A chosen option closes its box: the pick is made, and the
       * section returns to the grid (or to whatever the new state
       * forces — a pending question, a fight). */
      setOpenBox(null)
      /* appended, not prepended: the log reads chronologically,
       * newest at the bottom, and the auto-scroll effect above
       * keeps that newest entry in view */
      setLog(prev => [...prev, { id: ++logId.current, day: finalState.day, time: finalState.time, text: result.message, refused: !result.accepted }].slice(-40))
    } finally {
      setIsSubmitting(false)
    }
  }

  /* An expanded deck group belongs to the place it was opened in. */
  useEffect(() => { setOpenBox(null) }, [world?.scene])

  /* The event log follows its own tail (Jacob): entries read
   * chronologically, newest last, and when a new one lands the log
   * scrolls to the bottom so the latest beat is the visible one —
   * no manual scrolling to catch up with the story. */
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  /* Keyboard control for the OPTIONS list (Jacob): the buttons
   * carry visible numbers, and the number keys press them — 1–9,
   * and 0 for the tenth — exactly as a click would, group heads
   * included; the up/down arrows scroll the list itself. Scoped to
   * the game screen with no overlay open (an open overlay keeps its
   * own keys and its own scrolling) and never while a form control
   * holds focus. The targets are rebuilt every render (see
   * keyTargets below) so a key always presses the button whose
   * number it matches, in the list as it currently stands. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screenRef.current !== 'game' || overlayRef.current !== null) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const el = listRef.current
        if (!el) return
        e.preventDefault()
        el.scrollTop += e.key === 'ArrowDown' ? 84 : -84
        return
      }
      /* Backspace backs out of an open box to the grid (Jacob) —
       * the same move as the section's BACK button. With no box
       * open it does nothing here. */
      if (e.key === 'Backspace' && openBoxRef.current !== null) {
        e.preventDefault()
        setOpenBox(null)
        return
      }
      if (/^[0-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const run = keyTargetsRef.current[(e.key === '0' ? 10 : Number(e.key)) - 1]
        if (run) { e.preventDefault(); run() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { playSfx('ui'); if (overlay) setOverlay(null); else if (screen === 'game') setOverlay('menu') }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && screen === 'game') { e.preventDefault(); save() }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [screen, world, message, prompt, overlay])

  if (screen === 'title') return (
    <main className="title-shell">
      <div className="title-scene"><SceneView world={titleWorld} /></div>
      <div className="title-veil" />
      <div className="title-card">
        <p className="eyebrow">A LIVING WORLD / A PERSONAL STORY</p>
        <h1>WAYWARD<br /><span>WORLD</span></h1>
        <p className="tagline">The world does not wait for you.</p>
        <nav className="title-menu">
          <button onClick={() => { playSfx('ui'); setScreen('create') }}>NEW GAME <b>▶</b></button>
          <button disabled={!canContinue} onClick={continueGame}>CONTINUE <b>↵</b></button>
          <button onClick={() => { playSfx('ui'); setScreen('settings') }}>SETTINGS</button>
        </nav>
        <small>A WORLD THAT DOESN’T WAIT</small>
      </div>
    </main>
  )

  if (screen === 'settings') return (
    <main className="title-shell plain">
      <div className="title-card">
        <p className="eyebrow">CONFIGURATION</p>
        <h2>SETTINGS</h2>
        <p className="tagline">Your journey is stored locally in this browser.</p>
        <SettingsPanel audioEnabled={audioEnabled} setAudioEnabledState={setAudioEnabledState} audioVolume={audioVolume} setAudioVolumeState={setAudioVolumeState} musicEnabled={musicEnabled} setMusicEnabledState={setMusicEnabledState} sfxEnabled={sfxEnabled} setSfxEnabledState={setSfxEnabledState} ambientEnabled={ambientEnabled} setAmbientEnabledState={setAmbientEnabledState} voiceEnabled={voiceEnabled} setVoiceEnabledState={setVoiceEnabledState} />
        <button className="primary" onClick={() => { playSfx('ui'); setScreen('title') }}>BACK</button>
      </div>
    </main>
  )

  if (screen === 'create') return (
    <main className="title-shell plain">
      <div className="title-card create-card">
        <p className="eyebrow">BEFORE THE WORLD BEGINS</p>
        <h2>WHO ARE YOU?</h2>
        <div className="create-field">
          <span className="create-field-label">NAME</span>
          <div className="name-picker" role="group" aria-label="Choose your name">
            {NAME_OPTIONS.map(option => (
              <button key={option} className={name === option ? 'selected' : ''} aria-pressed={name === option} onClick={() => { playSfx('ui'); setName(option) }}>{option}</button>
            ))}
          </div>
        </div>
        <label>BACKGROUND<select value={background} onChange={e => setBackground(e.target.value)}><option>Wanderer</option><option>Soldier</option><option>Apprentice</option></select></label>
        <label>PERSONAL MOTIVATION<select value={motivation} onChange={e => setMotivation(e.target.value)}><option>Find my own path</option><option>Find someone I lost</option><option>Pay an old debt</option><option>Discover the truth behind strange lights</option><option>Leave my old life behind</option></select></label>
        <div className="kit"><b>STARTING KIT</b><p>{background === 'Soldier' ? 'Wooden shield · Dented dagger · Waterskin' : background === 'Apprentice' ? 'Spellbook · Herb pouch · Waterskin' : 'Hunting knife · Flint · Waterskin'}</p><p className="muted">{background === 'Soldier' ? 'Shield training and swordplay' : background === 'Apprentice' ? 'Minor magic and herbalism' : 'Tracking and foraging'}</p></div>
        <div className="actions"><button onClick={() => { playSfx('ui'); setScreen('title') }}>BACK</button><button className="primary" onClick={start}>BEGIN STORY</button></div>
      </div>
    </main>
  )

  if (!world) return null

  const hp = world.player.health, maxHp = world.player.maxHealth
  const deck = deriveDeckActions(world)
  const mapNodes = deriveMap(world)
  const weapon = playerWeapon(world)
  const statusRows: Array<[string, string]> = [
    ['DAY', `Day ${world.day} · ${world.time}`],
    ['HOLDING', weapon.name ?? 'Bare hands'],
    ['WHERE', isInsideShack(world) ? 'Inside the shack' : sceneName(world.scene)],
    ['LIGHT', phaseOf(world.time)],
  ]
  /* The journal, counted: the rail's LEADS button carries the number
   * of threads still open — leads, commitments, rumors the player
   * hasn't closed — and opens the full Journal overlay on tap. The
   * panel that used to list them is gone; the grid's width belongs
   * to the panels that remain. */
  const leadEntries = world.journal
    .filter(entry => entry.category === 'lead' || entry.category === 'commitment' || entry.category === 'rumor')
    .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1))
  const openLeadCount = leadEntries.filter(entry => entry.status === 'open').length
  if (world.flags.includes('winded')) statusRows.push(['CONDITION', 'Winded'])
  if (!world.player.rightArm) statusRows.push(['RIGHT ARM', 'Injured'])
  if (isInsideShack(world)) statusRows.push(['SHELTER', 'Inside the shack'])
  if (world.combat?.playerHighGround) statusRows.push(['GROUND', 'High ground'])
  /* The deck never asks the player a question: the HAPPENING panel
   * states the situation (the engine's prompt, minus its generic
   * "What do you do?" tail — the OPTIONS panel is the answer to that,
   * it doesn't need to be asked), and the OPTIONS panel simply
   * presents choices under the place's name. */
  const situation = prompt.replace(/\s*What do you do( next)?\?\s*$/i, '').trim()
  const optionsTitle = deck.pending
    ? (deck.pendingTitle === 'THE WORLD ASKS' ? 'THE WORLD ASKS' : 'CHOOSE')
    : deck.inCombat ? `COMBAT · ROUND ${world.combat?.round ?? 1}` : sceneName(world.scene).toUpperCase()

  /* The OPTIONS box wears the world's state (Jacob: it should
   * pop — "if I fight someone a shield symbol comes up and the
   * box color changes"). The theme class re-skins the panel with
   * an animated crossfade, and the emblem in its corner is the
   * context's drawn symbol: shield in a fight, the question mark
   * when the world asks, orange glass underground, a lantern inside
   * the shack, the compass rose in open country. */
  const optionsTheme = world.combat || deck.inCombat ? 'theme-combat'
    : deck.pending ? 'theme-asks'
    : world.scene === 'lower-passage' || world.scene === 'deep-chamber' ? 'theme-under'
    : isInsideShack(world) ? 'theme-shack' : 'theme-roam'
  const optionsEmblem = { 'theme-combat': 'shield', 'theme-asks': 'question', 'theme-under': 'diamond', 'theme-shack': 'lantern', 'theme-roam': 'compass' }[optionsTheme]

  const renderAction = (action: DeckAction, num?: number) => (
    <button
      key={`${action.kind}-${action.command}-${action.label}`}
      className={`deck-action kind-${action.kind}`}
      disabled={isSubmitting}
      onClick={() => { void submitCommand(action.command) }}
    >
      {num !== undefined && <span className="deck-num">{num}</span>}
      <span className="deck-mark" aria-hidden="true">{KIND_MARKS[action.kind]}</span>
      <span className="deck-label">{action.label}</span>
    </button>
  )

  /* The keyboard's view of the OPTIONS section (see the key
   * handler above): every button the section currently shows, in
   * render order, each paired with the run its click performs —
   * the boxes at grid level, or the open box's options inside it.
   * The numbers printed on the buttons are positions in this same
   * list, so the number a player sees is the key that presses it.
   * Rebuilt fresh each render and handed over through the ref. */
  const keyTargets: Array<() => void> = []
  const numberedAction = (action: DeckAction) => {
    keyTargets.push(() => { if (!submittingRef.current) void submitCommand(action.command) })
    return renderAction(action, keyTargets.length)
  }
  /* The box grid (Jacob's redesign of the OPTIONS section): the
   * top level is a GRID OF BOXES — one box per group or lone
   * action, filling the section. Choosing a group box plays the
   * open animation and its options take over the ENTIRE section;
   * a BACK button (or the Backspace key) returns to the grid, and
   * choosing an option closes the box behind the pick. Pending
   * questions and combat keep their forced full-section lists —
   * unmissable, no grid to hide behind. */
  const renderBox = (entry: DeckEntry) => {
    if (entry.kind !== 'group') {
      keyTargets.push(() => { if (!submittingRef.current) void submitCommand(entry.command) })
      const num = keyTargets.length
      return (
        <button
          key={`box-${entry.label}`}
          className={`deck-action deck-box kind-${entry.kind}`}
          disabled={isSubmitting}
          onClick={() => { void submitCommand(entry.command) }}
        >
          <span className="deck-num">{num}</span>
          <DeckIcon name={KIND_ICONS[entry.kind]} />
          <span className="deck-label">{entry.label}</span>
        </button>
      )
    }
    keyTargets.push(() => { if (!submittingRef.current) { playSfx('ui'); setOpenBox(entry.label) } })
    const num = keyTargets.length
    return (
      <button
        key={`box-${entry.label}`}
        className="deck-action deck-box deck-group-head"
        disabled={isSubmitting}
        onClick={() => { playSfx('ui'); setOpenBox(entry.label) }}
      >
        <span className="deck-num">{num}</span>
        <DeckIcon name={groupIconName(entry)} />
        <span className="deck-label">{entry.label}</span>
        <span className="deck-box-count">{entry.children.length} choices</span>
      </button>
    )
  }
  const renderOpenBox = (group: DeckGroup) => (
    <>
      <div className="deck-open-head">
        <button className="deck-back-btn" onClick={() => { playSfx('ui'); setOpenBox(null) }}>‹ BACK</button>
        <DeckIcon name={groupIconName(group)} />
        <span className="deck-open-title">{group.label}</span>
      </div>
      {group.children.map(child => numberedAction(child))}
    </>
  )
  const openEntry = openBox ? deck.entries.find(e => e.kind === 'group' && e.label === openBox) : undefined
  const optionsView = deck.pending ? 'pending' : openEntry ? `box-${openEntry.label}` : 'grid'
  const optionsBody = deck.pending
    ? deck.pending.map(action => numberedAction(action))
    : openEntry && openEntry.kind === 'group'
      ? renderOpenBox(openEntry)
      : deck.entries.map(entry => renderBox(entry))
  keyTargetsRef.current = keyTargets

  return (
    <main className="game-shell">
      <div className="sim-zone">
        <ZoneBackdrop />
        <div className="sim-unit">
          <div className="view-box fp-box">
            <span className="view-label">FIRST PERSON</span>
            <FirstPersonView world={world} />
          </div>
          <div className="view-box main-box">
            <span className="view-label">{isInsideShack(world) ? 'INSIDE THE SHACK' : sceneName(world.scene).toUpperCase()}</span>
            <SceneView world={world} interactive />
          </div>
          <div className="view-box cine-box">
            <span className="view-label">CINEMATIC</span>
            <SceneView world={world} variant="cine" width={264} paused={!!world.combat || overlay !== null} />
          </div>
        </div>
      </div>
      <div className="dash-zone">
        <section className="deck">
          {/* The NARRATION BOX rides directly under the sim, taller
           * than the thin band it replaces (Jacob: higher, bigger,
           * closer to the pictures): the spoken text is aligned
           * LEFT, and on the RIGHT sits the narrator — a carved
           * stone face with orange light hovering around it, whose
           * mouth moves while the reveal speaks the words. It
           * still dictates and never asks; the panels below spend
           * what height remains. */}
          <aside
            className="deck-happening"
            role="button"
            tabIndex={0}
            title="Tap or click anywhere in this panel to speed up the text"
            onClick={() => accelerateDialogueRef.current()}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); accelerateDialogueRef.current() } }}
          >
            <NarrationBox text={message} scene={world.scene} combat={!!world.combat} situation={situation} accelerateRef={accelerateDialogueRef} />
          </aside>

          <div className="deck-grid">
          <nav className="deck-rail" aria-label="Game">
            <button className="rail-btn" onClick={() => { playSfx('ui'); setOverlay('journal') }}>
              <span className="rail-glyph" aria-hidden="true">❦</span><span className="rail-label">JOURNAL</span>
            </button>
            <button className="rail-btn" onClick={() => { playSfx('ui'); setSelectedItem(world.player.inventory[0] ?? null); setInventoryTab('all'); setOverlay('pack') }}>
              <span className="rail-glyph" aria-hidden="true">▣</span><span className="rail-label">PACK</span>
            </button>
            <button className="rail-btn" onClick={save}>
              <span className="rail-glyph" aria-hidden="true">{saved ? '✓' : '▽'}</span><span className="rail-label">{saved ? 'SAVED' : 'SAVE'}</span>
            </button>
            <button className="rail-btn" onClick={() => { playSfx('ui'); setOverlay('menu') }}>
              <span className="rail-glyph" aria-hidden="true">☰</span><span className="rail-label">MENU</span>
            </button>
            {/* LEADS is a button now, not a panel: the journal's open
             * threads counted on the rail, one tap from the full
             * Journal — the grid's width belongs to the panels. */}
            <button className="rail-btn rail-leads" onClick={() => { playSfx('ui'); setOverlay('journal') }}>
              <span className="rail-glyph" aria-hidden="true">✦</span><span className="rail-label">LEADS</span>{openLeadCount > 0 && <span className="rail-count"> · {openLeadCount}</span>}
            </button>
          </nav>

          <aside className="deck-you">
            <div className="deck-portrait"><CharacterModel background={world.player.background} variant="bust" /></div>
            <div className="deck-name">{world.player.name}</div>
            <div className="deck-who">{world.player.background} · {world.player.motivation}</div>
            <div className="deck-hp">
              <i className="deck-hp-track"><em style={{ width: `${Math.max(0, Math.min(100, (hp / maxHp) * 100))}%` }} /></i>
              <span>{hp}/{maxHp} HP</span>
            </div>
            <dl className="deck-stats">
              {statusRows.map(([term, value]) => (
                <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            <div className="deck-factions">
              {world.factions.map(faction => {
                const tier = standingTierWord(faction.standing)
                return (
                  <div key={faction.id} className="deck-faction">
                    <span>{faction.name}</span>
                    <b className={`tier-${tier.toLowerCase()}`}>{faction.standing > 0 ? '+' : ''}{faction.standing} · {tier}</b>
                  </div>
                )
              })}
            </div>
          </aside>

          <section className={`deck-actions ${optionsTheme}`}>
            <div className="deck-emblem" key={optionsTheme} aria-hidden="true">
              <DeckIcon name={optionsEmblem} />
            </div>
            {/* No heading bar (Jacob: the labels go, the content
             * fills the box) — but the title row stays: it is not a
             * label, it is information (where you are, or the combat
             * round, or what the world is asking), set as one slim
             * line inside the panel with the verdict beside it. */}
            <div className="deck-list-title">
              <span>{optionsTitle}</span>
              {notice && <span className={`deck-notice ${notice === 'accepted' ? 'good' : 'bad'}`}>{notice === 'accepted' ? 'THE WORLD ANSWERS' : 'THE WORLD REFUSES'}</span>}
            </div>
            <div
              className={`deck-list${optionsView === 'grid' ? ' deck-boxes' : optionsView !== 'pending' ? ' deck-openview' : ''}`}
              ref={listRef}
              key={optionsView}
            >
              {optionsBody}
            </div>
          </section>

          <aside className="deck-side">
            <div className="deck-mapbox">
              <svg className="deck-map" viewBox="0 0 300 300" preserveAspectRatio="none" role="img" aria-label="Map of the known world">
                <defs>
                  <radialGradient id="map-parchment" cx="42%" cy="30%" r="90%">
                    <stop offset="0%" stopColor="#ecd9ab" />
                    <stop offset="62%" stopColor="#ddc48f" />
                    <stop offset="100%" stopColor="#c3a26a" />
                  </radialGradient>
                  <linearGradient id="map-strata" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8a7350" />
                    <stop offset="100%" stopColor="#5d4830" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width="300" height="300" fill="url(#map-parchment)" />
                <rect x="6" y="6" width="288" height="288" className="map-frame" />
                {/* the worked earth below: a cutaway band across the
                    whole sheet's foot, where the shaft goes down */}
                <rect x="8" y="150" width="284" height="144" fill="url(#map-strata)" opacity="0.55" />
                <rect x="8" y="149" width="284" height="2.5" fill="#7c5f2c" opacity="0.55" />
                <path d="M8 176 L292 173 M8 204 L292 201 M8 232 L292 229 M8 260 L292 257" className="map-strata-line" />
                {/* parchment grain: a seeded scatter of fibre flecks
                    and faint stains, so the sheet reads as a sheet */}
                {[[30, 20], [70, 14], [120, 24], [180, 16], [250, 12], [284, 32], [20, 138], [64, 128], [112, 140], [164, 132], [214, 142], [282, 132], [140, 52], [96, 20], [200, 96], [36, 64]].map(([gx, gy], i) => (
                  <circle key={`grain-${i}`} cx={gx} cy={gy} r={i % 3 === 0 ? 1.1 : 0.7} className="map-grain" />
                ))}
                <ellipse cx="120" cy="26" rx="26" ry="7" className="map-stain" />
                <ellipse cx="52" cy="140" rx="18" ry="5" className="map-stain" />
                {/* the clearing's meadow and its trees */}
                <ellipse cx="58" cy="74" rx="48" ry="36" className="map-meadow" />
                {[[30, 48], [84, 44], [24, 92], [92, 100], [44, 34], [76, 112], [30, 116], [100, 66]].map(([tx, ty]) => (
                  <g key={`${tx}-${ty}`} transform={`translate(${tx} ${ty})`} className="map-tree">
                    <path d="M0 3 L4.5 -6 L9 3 Z" />
                    <path d="M4.5 3 L4.5 6" />
                  </g>
                ))}
                {/* a thicket south of the track — smaller, denser marks */}
                {[[108, 124], [124, 130], [196, 122], [210, 128]].map(([tx, ty]) => (
                  <g key={`thicket-${tx}-${ty}`} transform={`translate(${tx} ${ty}) scale(0.72)`} className="map-tree">
                    <path d="M0 3 L4.5 -6 L9 3 Z" />
                    <path d="M4.5 3 L4.5 6" />
                  </g>
                ))}
                {/* the direct trail to the quarry, faint over the road */}
                <path d="M58 74 C 130 40, 190 30, 240 50" className="map-trail" />
                {/* the eastbound track, drawn as a road — dark edges
                    first, the worn surface over them, the dashed
                    centre line last */}
                <path d="M58 74 C 100 92, 122 96, 152 88 C 184 80, 212 66, 240 58" className="map-road-edge" />
                <path d="M58 74 C 100 92, 122 96, 152 88 C 184 80, 212 66, 240 58" className="map-road" />
                <path d="M58 74 C 100 92, 122 96, 152 88 C 184 80, 212 66, 240 58" className="map-road-line" />
                {/* the quarry: a worked pit of nested stone */}
                <polygon points="200,28 258,24 280,44 270,80 216,88 194,52" className="map-pit-outer" />
                <polygon points="210,36 252,33 266,48 258,72 222,78 206,52" className="map-pit-mid" />
                <polygon points="220,43 246,41 255,50 248,64 226,67 216,52" className="map-pit-core" />
                <path d="M196 108 L203 98 L210 108 Z M272 104 L278 95 L284 104 Z" className="map-rock" />
                {/* hill shading rising toward the pit, and the scree
                    spilled below it — contour strokes, not decoration
                    pasted on: they say the ground climbs here */}
                <path d="M204 100 Q240 92 276 100" className="map-contour" />
                <path d="M212 112 Q240 105 268 112" className="map-contour" />
                {[[224, 94], [236, 97], [252, 93], [262, 96], [242, 101]].map(([sx, sy], i) => (
                  <circle key={`scree-${i}`} cx={sx} cy={sy} r={1.4} className="map-scree" />
                ))}
                {/* underground links: the shaft down, the tunnel on */}
                {MAP_EDGES.filter(([a]) => a === 'quarry' || a === 'lower-passage').map(([a, b]) => {
                  const na = MAP_ART[a], nb = MAP_ART[b]
                  return <line key={`${a}-${b}`} x1={na.x} y1={na.y} x2={nb.x} y2={nb.y} className="map-shaft" />
                })}
                {/* the chamber's vault and its orange-glass glint */}
                <path d="M230 266 L230 250 Q248 236 266 250 L266 266 Z" className="map-vault" />
                <path d="M248 233 L249.8 238.2 L255 240 L249.8 241.8 L248 247 L246.2 241.8 L241 240 L246.2 238.2 Z" className="map-glint" />
                <circle cx="248" cy="240" r="2.4" className="map-glint" />
                <text x="272" y="22" className="map-compass">N</text>
                <path d="M272 25 L269.5 32 L272 30.4 L274.5 32 Z" className="map-compass-arrow" />
                {mapNodes.map(node => {
                  const art = MAP_ART[node.id]
                  if (!art) return null
                  const under = node.id === 'lower-passage' || node.id === 'deep-chamber'
                  return (
                    <g
                      key={node.id}
                      className={`map-node state-${node.state}${node.command ? ' clickable' : ''}`}
                      onClick={node.command && !isSubmitting ? () => { void submitCommand(node.command!) } : undefined}
                    >
                      <title>{node.name}{node.state === 'current' ? ' — you are here' : node.command ? ' — travel there' : ''}</title>
                      <circle cx={art.x} cy={art.y} r={11} className="map-hit" />
                      {node.state === 'current' && <circle cx={art.x} cy={art.y} r={9} className="map-pulse" />}
                      <circle cx={art.x} cy={art.y} r={4.4} className="map-dot" />
                      {node.state === 'current' && <path d={`M ${art.x} ${art.y - 16} L ${art.x + 3.6} ${art.y - 11.5} L ${art.x} ${art.y - 7} L ${art.x - 3.6} ${art.y - 11.5} Z`} className="map-here" />}
                      <text x={art.lx} y={art.ly} className={`map-label${under ? ' under' : ''}`}>{node.name}</text>
                    </g>
                  )
                })}
              </svg>
            </div>
            <div className="deck-logbox">
              <div className="deck-log" ref={logRef}>
                {log.length === 0 && <p className="deck-log-empty">Nothing has happened yet.</p>}
                {log.map(entry => (
                  <div key={entry.id} className={`log-entry${entry.refused ? ' refused' : ''}`}>
                    <span className="log-stamp">DAY {entry.day} · {entry.time}</span>
                    <p>{entry.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </aside>
          </div>
        </section>

        {overlay && (
          <div className="overlay-veil" onClick={() => setOverlay(null)}>
            <section className={overlay === 'pack' ? "overlay-card inventory-card" : "overlay-card"} onClick={e => e.stopPropagation()} role="dialog" aria-label={overlay === 'journal' ? 'Field journal' : overlay === 'menu' ? 'Game menu' : overlay === 'settings' ? 'Settings' : 'Your pack'}>
              <header>
                <h3>{overlay === 'journal' ? 'FIELD JOURNAL' : overlay === 'menu' ? 'WAYWARD WORLD / MENU' : overlay === 'settings' ? 'SETTINGS' : 'CHARACTER / INVENTORY'}</h3>
                <button className="close" onClick={() => { playSfx('ui'); setOverlay(null) }} aria-label="Close">✕</button>
              </header>
              {overlay === 'menu' ? (
                <div className="overlay-body pause-menu">
                  <p className="quiet">PAUSED · YOUR WORLD IS WAITING</p>
                  <button className="pause-option primary" onClick={() => { playSfx('ui'); setOverlay(null) }}><span>RESUME JOURNEY</span><small>Return to the world</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setOverlay('settings') }}><span>SETTINGS</span><small>Music, sound effects, ambience, and volume</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setSelectedItem(world.player.inventory[0] ?? null); setInventoryTab('all'); setOverlay('pack') }}><span>CHARACTER & INVENTORY</span><small>Inspect your character and carried items</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setOverlay('journal') }}><span>FIELD JOURNAL</span><small>Leads, discoveries, rumors, and recent events</small></button>
                  <button className="pause-option" onClick={() => { save(); setOverlay(null) }}><span>SAVE GAME</span><small>{saved ? 'Saved successfully' : 'Write your current progress to this device'}</small></button>
                  <button className="pause-option return-title" onClick={() => { save(); setOverlay(null); setScreen('title') }}><span>RETURN TO TITLE</span><small>Save and leave your current session</small></button>
                </div>
              ) : overlay === 'settings' ? (
                <SettingsPanel audioEnabled={audioEnabled} setAudioEnabledState={setAudioEnabledState} audioVolume={audioVolume} setAudioVolumeState={setAudioVolumeState} musicEnabled={musicEnabled} setMusicEnabledState={setMusicEnabledState} sfxEnabled={sfxEnabled} setSfxEnabledState={setSfxEnabledState} ambientEnabled={ambientEnabled} setAmbientEnabledState={setAmbientEnabledState} voiceEnabled={voiceEnabled} setVoiceEnabledState={setVoiceEnabledState} onBack={() => setOverlay('menu')} />
              ) : overlay === 'journal' ? (
                <div className="overlay-body">
                  {(['lead', 'commitment', 'rumor', 'discovery'] as const).map(category => {
                    const entries = world.journal.filter(entry => entry.category === category)
                    return entries.length ? (
                      <div key={category} className="journal-group">
                        <h4>{category === 'lead' ? 'LEADS' : category === 'commitment' ? 'COMMITMENTS' : category === 'rumor' ? 'RUMORS' : 'DISCOVERIES'} · {entries.length}</h4>
                        {entries.map(entry => (
                          <div key={entry.id} className="journal-entry">
                            <b>{entry.title}{entry.status !== 'open' ? ` / ${entry.status.toUpperCase()}` : ''}</b>
                            <span>{entry.text}</span>
                            <small>DAY {entry.day} · {entry.time}</small>
                          </div>
                        ))}
                      </div>
                    ) : null
                  })}
                  {!world.journal.length && <p className="quiet">Nothing recorded yet. Rumors you hear, promises you make, and things you discover will be kept here.</p>}
                  <div className="journal-group">
                    <h4>THE WORLD, LATELY</h4>
                    {world.events.length ? world.events.slice(0, 5).map(event => (
                      <div key={event.id} className="journal-entry"><span>{event.description}</span><small>DAY {event.day} · {event.time}</small></div>
                    )) : <p className="quiet">The world is quiet for now.</p>}
                  </div>
                  <div className="journal-group">
                    <h4>FACTION STANDING</h4>
                    {world.factions.map(faction => (
                      <div key={faction.id} className="standing-row"><span>{faction.name}</span><b>{faction.standing > 0 ? '+' : ''}{faction.standing}</b></div>
                    ))}
                  </div>
                  {world.history.length > 0 && (
                    <div className="journal-group">
                      <h4>RECENT ACTIONS</h4>
                      <ol className="history-list">{world.history.slice(-5).reverse().map((entry, index) => <li key={`${world.history.length - index}-${entry}`}>{entry}</li>)}</ol>
                    </div>
                  )}
                </div>
              ) : (
                <div className="inventory-layout">
                  <aside className="character-pane">
                    <div className="character-identity">
                      <span className="section-kicker">YOUR CHARACTER</span>
                      <h4>{world.player.name}</h4>
                      <p>{world.player.background} · DAY {world.day}</p>
                    </div>
                    <div className="character-stage">
                      <div className="character-halo" />
                      <div className="character-ground" />
                      <CharacterModel background={world.player.background} />
                    </div>
                    <div className="character-vitals">
                      <div><span>VITALITY</span><b>{world.player.health} / {world.player.maxHealth}</b></div>
                      <i><em style={{ width: `${Math.max(0, Math.min(100, world.player.health / world.player.maxHealth * 100))}%` }} /></i>
                      <div className="character-traits"><span>RIGHT ARM</span><b>{world.player.rightArm ? 'INTACT' : 'INJURED'}</b></div>
                      <div className="character-traits"><span>SKILLS</span><b>{world.player.skills.join(' · ') || 'NONE'}</b></div>
                    </div>
                  </aside>
                  <section className="inventory-main">
                    <div className="equipment-section">
                      <div className="inventory-section-heading"><span>EQUIPMENT</span><small>WORN & READIED</small></div>
                      <div className="equipment-grid">
                        {['HEAD', 'BODY', 'MAIN HAND', 'OFF HAND', 'ACCESSORY'].map(slot => (
                          <div className="equipment-slot" key={slot}>
                            <span className="slot-mark">{slot === 'MAIN HAND' ? '⚔' : slot === 'OFF HAND' ? '◈' : slot === 'HEAD' ? '⌑' : slot === 'BODY' ? '▣' : '✧'}</span>
                            <span>{slot}</span>
                            <b>EMPTY</b>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="storage-section">
                      <div className="inventory-section-heading"><span>PACK CONTENTS <b>{world.player.inventory.length}</b></span><small>SELECT AN ITEM TO INSPECT</small></div>
                      <nav className="inventory-tabs" aria-label="Inventory filters">
                        {(['all', 'weapons', 'tools', 'supplies', 'keepsakes'] as const).map(tab => (
                          <button key={tab} className={inventoryTab === tab ? 'active' : ''} onClick={() => setInventoryTab(tab)}>{tab.toUpperCase()}</button>
                        ))}
                      </nav>
                      <div className="item-grid">
                        {world.player.inventory.map((item, index) => {
                          const lower = item.toLowerCase()
                          const kind = /knife|dagger|sword|blade|shield|weapon|branch/.test(lower) ? 'weapons'
                            : /flint|rope|tool|key|torch|lantern|kit/.test(lower) ? 'tools'
                            : /water|food|herb|potion|bandage|bread|meat/.test(lower) ? 'supplies' : 'keepsakes'
                          if (inventoryTab !== 'all' && inventoryTab !== kind) return null
                          const glyph = kind === 'weapons' ? '⚔' : kind === 'tools' ? '⌁' : kind === 'supplies' ? '✚' : '◇'
                          return (
                            <button key={`${item}-${index}`} className={`inventory-item ${selectedItem === item ? 'selected' : ''}`} onClick={() => { playSfx('ui'); setSelectedItem(item) }}>
                              <span className="item-glyph">{glyph}</span>
                              <span>{item}</span>
                            </button>
                          )
                        })}
                        {!world.player.inventory.length && <p className="empty-pack">Your pack is empty. The road has not given you much yet.</p>}
                        {world.player.inventory.length > 0 && !world.player.inventory.some(item => {
                          const lower = item.toLowerCase()
                          const kind = /knife|dagger|sword|blade|shield|weapon|branch/.test(lower) ? 'weapons' : /flint|rope|tool|key|torch|lantern|kit/.test(lower) ? 'tools' : /water|food|herb|potion|bandage|bread|meat/.test(lower) ? 'supplies' : 'keepsakes'
                          return inventoryTab === 'all' || inventoryTab === kind
                        }) && <p className="empty-pack">Nothing in this category.</p>}
                      </div>
                    </div>
                    <div className="item-inspector">
                      <div className="inspector-icon">{selectedItem ? '◇' : '—'}</div>
                      <div className="inspector-copy">
                        <span className="section-kicker">ITEM DETAILS</span>
                        <b>{selectedItem ?? 'SELECT AN ITEM'}</b>
                        <p>{selectedItem ? 'Carried in your pack. Its use depends on the situation and the choices you make.' : 'Choose an item from your pack to inspect it.'}</p>
                      </div>
                      <span className="pack-weight">{world.player.inventory.length} ITEMS</span>
                    </div>
                  </section>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
      <div className="rotate-prompt"><p>⟳</p><p>ROTATE YOUR DEVICE</p><small>Wayward World plays in landscape.</small></div>
    </main>
  )
}
