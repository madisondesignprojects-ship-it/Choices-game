import { useEffect, useMemo, useRef, useState } from 'react'
import { advanceWorldTime, createWorld, migrateWorldState, playerWeapon, resolveScenario, type GameState } from './engine'
import { deriveDeckActions, deriveMap, isInsideShack, MAP_EDGES, type DeckAction, type DeckEntry, type DeckGroup } from './deck'
import SceneView, { CharacterModel, FirstPersonView, sceneName, ZoneBackdrop } from './scene'
import { modeForWorld, playSfx, setAmbientEnabled, setAudioEnabled, setAudioMode, setAudioVolume, setMusicEnabled, setSfxEnabled } from './audio'
import { playVoice, setVoiceEnabled, setVoiceVolume, stopVoice } from './voice'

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

/** Display positions for the deck's parchment map (viewBox 220×160).
 * deck.ts still owns the honest data — which places are known,
 * visited, current, and which travel command a click dispatches —
 * but the drawing is a picture, not a node diagram: a meadow in the
 * west, the eastbound track drawn as a road, the quarry as a worked
 * pit in the north-east, and the passage and chamber as a cutaway
 * beneath it. lx/ly are label anchor points. */
const MAP_ART: Record<string, { x: number; y: number; lx: number; ly: number }> = {
  'clearing': { x: 36, y: 56, lx: 36, ly: 78 },
  'road': { x: 108, y: 68, lx: 108, ly: 90 },
  'quarry': { x: 174, y: 38, lx: 174, ly: 21 },
  'lower-passage': { x: 138, y: 116, lx: 132, ly: 133 },
  'deep-chamber': { x: 188, y: 128, lx: 188, ly: 147 },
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

type DialogueTextProps = { text: string; scene: string; combat: boolean; accelerateRef: { current: () => void } }

function DialogueText({ text, scene, combat, accelerateRef }: DialogueTextProps) {
  const [visibleCount, setVisibleCount] = useState(0)
  const [fast, setFast] = useState(false)
  const visibleRef = useRef(0)

  useEffect(() => {
    visibleRef.current = 0
    setVisibleCount(0)
    setFast(false)
    if (text.trim()) playVoice(text, scene, combat)
    return () => stopVoice()
  }, [text, scene, combat])

  useEffect(() => {
    if (visibleRef.current >= text.length) return
    let carry = 0
    let previous = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      carry += (now - previous) * (fast ? 4 : 1)
      previous = now
      const added = Math.floor(carry / 32)
      if (added < 1) return
      carry -= added * 32
      const next = Math.min(text.length, visibleRef.current + added)
      visibleRef.current = next
      setVisibleCount(next)
    }, 16)
    return () => window.clearInterval(timer)
  }, [text, fast])

  const accelerate = () => {
    if (visibleRef.current >= text.length || fast) return
    setFast(true)
    if (text.length) playVoice(text, scene, combat, 4, visibleRef.current / text.length)
  }

  useEffect(() => {
    accelerateRef.current = accelerate
    return () => { accelerateRef.current = () => {} }
  }, [accelerateRef, text, fast, scene, combat])

  return (
    <p className="deck-scene">
      {text.slice(0, visibleCount)}
      {visibleCount < text.length && <span className="type-caret" aria-hidden="true">▍</span>}
    </p>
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

  useEffect(() => { setAudioEnabled(audioEnabled); setAudioVolume(audioVolume); setMusicEnabled(musicEnabled); setSfxEnabled(sfxEnabled); setAmbientEnabled(ambientEnabled); setVoiceEnabled(voiceEnabled && audioEnabled); setVoiceVolume(audioVolume); try { localStorage.setItem('wayward-voice-enabled', String(voiceEnabled)); localStorage.setItem('wayward-audio-enabled', String(audioEnabled)); localStorage.setItem('wayward-audio-volume', String(audioVolume)); localStorage.setItem('wayward-music-enabled', String(musicEnabled)); localStorage.setItem('wayward-sfx-enabled', String(sfxEnabled)); localStorage.setItem('wayward-ambient-enabled', String(ambientEnabled)) } catch { /* audio still works without persistence */ } }, [audioEnabled, audioVolume, musicEnabled, sfxEnabled, ambientEnabled, voiceEnabled])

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
          <span className="deck-mark" aria-hidden="true">{KIND_MARKS[entry.kind]}</span>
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
        <span className="deck-mark" aria-hidden="true">▸</span>
        <span className="deck-label">{entry.label}</span>
        <span className="deck-box-count">{entry.children.length} choices</span>
      </button>
    )
  }
  const renderOpenBox = (group: DeckGroup) => (
    <>
      <div className="deck-open-head">
        <button className="deck-back-btn" onClick={() => { playSfx('ui'); setOpenBox(null) }}>‹ BACK</button>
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
          {/* HAPPENING rides ABOVE the panel row as a wide, low band:
           * the narration reads left-to-right like a line of news,
           * a couple of lines tall, instead of a tall narrow column
           * competing with the choices for width. It still dictates
           * and never asks; the panels below spend the height. */}
          <aside
            className="deck-happening"
            role="button"
            tabIndex={0}
            title="Tap or click anywhere in this panel to speed up the text"
            onClick={() => accelerateDialogueRef.current()}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); accelerateDialogueRef.current() } }}
          >
            <div className="deck-happening-body">
              <DialogueText text={message} scene={world.scene} combat={!!world.combat} accelerateRef={accelerateDialogueRef} />
              {situation && <p className="deck-situation">{situation}</p>}
            </div>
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

          <section className="deck-actions">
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
              <svg className="deck-map" viewBox="0 0 220 160" preserveAspectRatio="none" role="img" aria-label="Map of the known world">
                <defs>
                  <radialGradient id="map-parchment" cx="42%" cy="38%" r="85%">
                    <stop offset="0%" stopColor="#ecd9ab" />
                    <stop offset="62%" stopColor="#ddc48f" />
                    <stop offset="100%" stopColor="#c3a26a" />
                  </radialGradient>
                  <linearGradient id="map-strata" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8a7350" />
                    <stop offset="100%" stopColor="#5d4830" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width="220" height="160" fill="url(#map-parchment)" />
                <rect x="3.5" y="3.5" width="213" height="153" className="map-frame" />
                {/* the worked earth below: a cutaway band under the quarry */}
                <rect x="8" y="98" width="204" height="54" fill="url(#map-strata)" opacity="0.5" />
                <path d="M8 110 L212 104 M8 124 L212 120 M8 138 L212 134" className="map-strata-line" />
                {/* parchment grain: a seeded scatter of fibre flecks
                    and faint stains, so the sheet reads as a sheet */}
                {[[22, 18], [48, 12], [76, 22], [104, 10], [132, 16], [160, 8], [196, 14], [66, 34], [96, 44], [124, 30], [18, 84], [52, 92], [88, 84], [120, 92], [150, 84], [204, 78], [40, 48], [70, 58], [140, 60], [110, 24]].map(([gx, gy], i) => (
                  <circle key={`grain-${i}`} cx={gx} cy={gy} r={i % 3 === 0 ? 1.1 : 0.7} className="map-grain" />
                ))}
                <ellipse cx="86" cy="20" rx="17" ry="6" className="map-stain" />
                <ellipse cx="30" cy="90" rx="13" ry="5" className="map-stain" />
                {/* the clearing's meadow and its trees */}
                <ellipse cx="36" cy="56" rx="31" ry="21" className="map-meadow" />
                {[[16, 40], [54, 38], [14, 66], [57, 70], [30, 30], [22, 50], [46, 62], [10, 52], [62, 48], [38, 74], [26, 24], [50, 28]].map(([tx, ty]) => (
                  <g key={`${tx}-${ty}`} transform={`translate(${tx} ${ty})`} className="map-tree">
                    <path d="M0 3 L4.5 -6 L9 3 Z" />
                    <path d="M4.5 3 L4.5 6" />
                  </g>
                ))}
                {/* a thicket south of the track — smaller, denser marks */}
                {[[84, 82], [92, 86], [100, 81], [108, 87], [116, 82]].map(([tx, ty]) => (
                  <g key={`thicket-${tx}-${ty}`} transform={`translate(${tx} ${ty}) scale(0.72)`} className="map-tree">
                    <path d="M0 3 L4.5 -6 L9 3 Z" />
                    <path d="M4.5 3 L4.5 6" />
                  </g>
                ))}
                {/* the direct trail to the quarry, faint under the road */}
                <path d="M36 56 C 84 28, 132 24, 174 38" className="map-trail" />
                {/* the eastbound track, drawn as a road — dark edges
                    first, the worn surface over them, the dashed
                    centre line last */}
                <path d="M36 56 C 66 63, 86 71, 108 68 C 132 65, 154 50, 174 38" className="map-road-edge" />
                <path d="M36 56 C 66 63, 86 71, 108 68 C 132 65, 154 50, 174 38" className="map-road" />
                <path d="M36 56 C 66 63, 86 71, 108 68 C 132 65, 154 50, 174 38" className="map-road-line" />
                {/* the quarry: a worked pit of nested stone */}
                <polygon points="156,25 191,23 197,39 187,55 161,55 153,41" className="map-pit-outer" />
                <polygon points="165,31 187,30 191,40 182,50 168,50 161,40" className="map-pit-mid" />
                <polygon points="171,35 184,35 187,41 180,47 172,46 168,40" className="map-pit-core" />
                <path d="M146 62 L152 52 L158 62 Z M196 64 L201 55 L206 64 Z" className="map-rock" />
                {/* hill shading rising toward the pit, and the scree
                    spilled below it — contour strokes, not decoration
                    pasted on: they say the ground climbs here */}
                <path d="M138 66 Q174 56 210 66" className="map-contour" />
                <path d="M142 73 Q174 64 206 73" className="map-contour" />
                <path d="M148 80 Q176 72 200 79" className="map-contour" />
                {[[160, 60], [168, 63], [183, 61], [191, 64], [174, 58]].map(([sx, sy], i) => (
                  <circle key={`scree-${i}`} cx={sx} cy={sy} r={1.15} className="map-scree" />
                ))}
                {/* underground links: the shaft down, the tunnel on */}
                {MAP_EDGES.filter(([a]) => a === 'quarry' || a === 'lower-passage').map(([a, b]) => {
                  const na = MAP_ART[a], nb = MAP_ART[b]
                  return <line key={`${a}-${b}`} x1={na.x} y1={na.y} x2={nb.x} y2={nb.y} className="map-shaft" />
                })}
                {/* the chamber's vault and its blue-glass glint */}
                <path d="M177 140 L177 128 Q188 119 199 128 L199 140 Z" className="map-vault" />
                <circle cx="188" cy="128" r="2.6" className="map-glint" />
                <text x="207" y="17" className="map-compass">N</text>
                <path d="M207 20 L204.5 27 L207 25.4 L209.5 27 Z" className="map-compass-arrow" />
                {mapNodes.map(node => {
                  const art = MAP_ART[node.id]
                  if (!art) return null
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
                      <text x={art.lx} y={art.ly} className="map-label">{node.name}</text>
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
