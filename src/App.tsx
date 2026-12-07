import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { advanceWorldTime, clampWalkTarget, createWorld, goalLineFor, migrateWorldState, resolveScenario, routeWalk, walkStep, type GameState } from './engine'
import { deriveDeckActions, deriveMap, isInsideShack, MAP_EDGES, nextStepFor, tileGridShape, type DeckAction, type DeckEntry, type DeckGroup } from './deck'
import { chapterCardFor } from './chapter'
import SceneView, { CharacterModel, EXPANDED_SIDE_W, FirstPersonView, NarratorFace, sceneName, SIDE_W, ZoneBackdrop, type Hotspot } from './scene'
import { modeForWorld, playSfx, setAmbientEnabled, setAudioEnabled, setAudioMode, setAudioVolume, setMusicEnabled, setSfxEnabled, unlockAudio } from './audio'
import { setVoiceEnabled, startVoiceLine } from './voice'
import { quoteSegments, TextReveal, voiceSegmentsForLine, voiceStyleForLine } from './reveal'

const SAVE_KEY = 'wayward-world-save-v4'
const LEGACY_SAVE_KEYS = ['wayward-world-save-v3', 'wayward-world-save-v2']

const OPENING_MESSAGE = 'Oh, good. You’re awake.\nI was starting to think you were dead.'
const OPENING_PROMPT = 'The bush is watching you from beside the broken shack. What do you do?'

/** Creation is button-driven like the rest of the game — there is
 * no text field anywhere in the app, so the name is chosen from a
 * list of names that belong to this world rather than typed. */
const NAME_OPTIONS = ['Rowan', 'Maren', 'Ash', 'Bryn', 'Corin', 'Elowen', 'Hollis', 'Kael', 'Wanderer']

type Overlay = 'journal' | 'pack' | 'menu' | 'settings' | 'chapter' | null

/** One entry in the deck's event log: the narrative beat a command
 * produced, stamped with the world's own day and time. Session state
 * only — the engine's journal remains the permanent record. */
type LogEntry = { id: number; day: number; time: string; text: string; refused: boolean }

/* The old text-glyph KIND_MARKS are gone: the tiles carry their
 * meaning in COLOR now (deck.ts paints every action — see THE TILE
 * CODE there), with a drawn icon on top. */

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
  back: { paths: ['M20 12H5', 'M11 5.5L4.5 12l6.5 6.5'] },
  search: { paths: ['M10.5 4.2a6.3 6.3 0 1 1 0 12.6 6.3 6.3 0 0 1 0-12.6z', 'M15.2 15.2L20.5 20.5'] },
  climb: { paths: ['M3.5 20L10 6.5l3.8 5.4L16.5 8l4 12z'] },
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
  investigate: 'eye', creature: 'attack', combat: 'attack', take: 'take', item: 'pack', rest: 'moon', misc: 'compass', use: 'spark', walk: 'travel',
}
const GROUP_ICONS: Record<string, string> = {
  'Approach': 'approach', 'Attack': 'attack', 'Your Pack': 'pack', 'Throw': 'spark',
  'Explore': 'eye', 'Pass Time': 'moon', 'Move On': 'travel', 'More': 'compass',
}
const groupIconName = (entry: DeckGroup): string =>
  GROUP_ICONS[entry.label] ?? (entry.children.some(c => c.kind === 'talk') ? 'talk' : 'compass')

/* Per-command icons where the kind's symbol would mislead: a
 * shield for Defend, an eye for Observe, a peak for the climbs. */
const COMMAND_ICONS: Record<string, string> = {
  'defend': 'shield', 'observe': 'eye', 'flee': 'exit', 'retreat': 'exit', 'dodge': 'approach',
  'shout': 'talk', 'feint': 'spark', 'negotiate': 'talk', 'surrender': 'question',
  'close the distance': 'approach', 'shove': 'attack', 'climb': 'climb', 'climb down': 'climb',
  'cast mending': 'spark', 'wait': 'moon', 'stay quiet': 'moon', 'drink from the waterskin': 'pack',
  'search': 'search', 'look around': 'compass', 'investigate': 'eye',
}
const iconForAction = (action: DeckAction): string => COMMAND_ICONS[action.command] ?? KIND_ICONS[action.kind]

/** Display positions for the deck's parchment map (viewBox
 * 300×330 — see the map's own note in style.css: the sheet is
 * designed natively at the shape its panel actually has, after
 * rounds in which a wrong-shaped drawing was stretched by
 * preserveAspectRatio="none" and every circle became a pancake.
 * The panel stands beside the event log, squarish and — since
 * the narration box shrank — a little taller than it is wide,
 * so the sheet is 300×330 now). deck.ts still owns the honest
 * data — which places are known, visited, current, and which
 * travel command a click dispatches — but the drawing is a
 * picture, not a node diagram: a meadow in the west, the
 * eastbound track drawn as a road, the quarry as a terraced pit
 * in the east, and below a full-width cutaway of graded earth,
 * the passage and chamber under the quarry, laid out
 * proportionally to deck.ts's own MAP_PLACES geography
 * (clearing west, road centre, quarry east; the shaft below
 * the quarry, the chamber below the passage). lx/ly are label
 * anchor points. */
const MAP_ART: Record<string, { x: number; y: number; lx: number; ly: number }> = {
  'clearing': { x: 56, y: 72, lx: 56, ly: 106 },
  'road': { x: 150, y: 88, lx: 150, ly: 122 },
  'quarry': { x: 238, y: 54, lx: 238, ly: 18 },
  'lower-passage': { x: 222, y: 224, lx: 164, ly: 228 },
  'deep-chamber': { x: 246, y: 276, lx: 246, ly: 310 },
}

/* The map's trees, drawn one by one (Jacob has asked for a
 * richer map three times — this pass answers with variation,
 * not a stamped glyph): three silhouettes — the layered pine,
 * the round pine, the low bush — at varied scales, each with
 * its own shadow, scattered over the meadow, along the track,
 * and thickening into the thicket south of the road. */
const MAP_TREES: Array<{ x: number; y: number; v: 'pine' | 'round' | 'bush'; s: number }> = [
  { x: 24, y: 46, v: 'pine', s: 1 }, { x: 88, y: 38, v: 'pine', s: 0.9 },
  { x: 18, y: 94, v: 'round', s: 1 }, { x: 96, y: 104, v: 'pine', s: 1.05 },
  { x: 42, y: 28, v: 'round', s: 0.85 }, { x: 80, y: 118, v: 'bush', s: 1 },
  { x: 28, y: 120, v: 'pine', s: 0.8 }, { x: 106, y: 62, v: 'round', s: 0.9 },
  { x: 64, y: 20, v: 'pine', s: 0.7 }, { x: 128, y: 108, v: 'pine', s: 0.8 },
  { x: 176, y: 62, v: 'round', s: 0.75 },
  { x: 108, y: 130, v: 'bush', s: 0.7 }, { x: 124, y: 136, v: 'bush', s: 0.65 },
  { x: 198, y: 126, v: 'bush', s: 0.7 }, { x: 214, y: 132, v: 'bush', s: 0.6 },
  { x: 234, y: 120, v: 'pine', s: 0.7 },
  { x: 148, y: 44, v: 'round', s: 0.7 }, { x: 36, y: 140, v: 'bush', s: 0.75 },
  { x: 246, y: 140, v: 'bush', s: 0.65 },
]

function MapTree({ x, y, v, s }: { x: number; y: number; v: 'pine' | 'round' | 'bush'; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} className="map-tree">
      <ellipse cx="0" cy="1.2" rx="5.2" ry="1.5" className="map-tree-shadow" />
      <rect x="-0.9" y="-3.2" width="1.8" height="3.6" className="map-tree-trunk" />
      {v === 'pine' && <>
        <path d="M-5.2 -1.5 L0 -10.5 L5.2 -1.5 Z" className="map-tree-a" />
        <path d="M-4.1 -6.5 L0 -14.5 L4.1 -6.5 Z" className="map-tree-b" />
        <path d="M-2.8 -11 L0 -17.5 L2.8 -11 Z" className="map-tree-c" />
      </>}
      {v === 'round' && <>
        <ellipse cx="0" cy="-8" rx="5.6" ry="6.6" className="map-tree-a" />
        <ellipse cx="-1.6" cy="-10.2" rx="3" ry="3.4" className="map-tree-c" />
      </>}
      {v === 'bush' && <>
        <circle cx="-3" cy="-2.8" r="3" className="map-tree-a" />
        <circle cx="3.1" cy="-2.6" r="3.2" className="map-tree-b" />
        <circle cx="0" cy="-5.4" r="3.6" className="map-tree-c" />
      </>}
    </g>
  )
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
    <label className="setting-row"><span><b>VOICE</b><small>Character voice noises — narration and dialogue alike</small></span><input type="checkbox" checked={voiceEnabled} onChange={e => setVoiceEnabledState(e.target.checked)} /></label>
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
export function NarrationBox({ text, scene, combat, situation, accelerateRef }: NarrationBoxProps) {
  const [shown, setShown] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const revealRef = useRef<TextReveal | null>(null)

  useEffect(() => {
    /* ONE voice system (Jacob: "I only want character noises
     * from now on. Even the narrator. Get rid of any other voice
     * model."): voiceSegmentsForLine (reveal.ts) cuts the line
     * into ordered segments covering every character — narration
     * in the narrator's own synth style, each quoted span in its
     * attributed speaker's style, a quote-free line whole in the
     * line's opening-anchored style (voiceStyleForLine) — and
     * each segment is a synth line fed by the reveal, so no word
     * is voiceless and none is voiced by anything else. */
    const segments = voiceSegmentsForLine(text, voiceStyleForLine(text, scene, combat))
    const lines = segments.map(segment => ({
      ...segment,
      line: startVoiceLine(segment.text, segment.style),
    }))
    const reveal = new TextReveal(text, {
      onChar: index => {
        for (const segment of lines) {
          if (index >= segment.start && index < segment.end) segment.line?.feed(index - segment.start)
        }
      },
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
      for (const segment of lines) segment.line?.stop()
      revealRef.current = null
    }
  }, [text])

  useEffect(() => {
    accelerateRef.current = () => revealRef.current?.accelerate()
    return () => { accelerateRef.current = () => {} }
  }, [accelerateRef])

  /* The row's order is Jacob's, from his annotated screenshot:
   * the stone face stands at the LEFT now, the spoken text in the
   * middle, and the face's old home at the right end belongs to
   * the world-status box App renders after this component. */
  return (
    <>
      <div className="deck-narrator">
        <NarratorFace speaking={speaking} />
      </div>
      <div className="deck-narration-body">
        <p className="deck-scene">
          {/* Dialogue pops (Jacob): the text inside quotation marks
           * renders BOLD, so speech stands off the narration and
           * reading never becomes a wall. The segmentation runs on
           * the revealed prefix each frame — a quote is bold from
           * the moment its opening mark lands — and it is styling
           * only: the reveal's letters, holds and syllable feeds
           * are untouched. */}
          {quoteSegments(shown).map((segment, i) => segment.quoted
            ? <strong key={i}>{segment.text}</strong>
            : <span key={i}>{segment.text}</span>)}
          {speaking && <span className="type-caret" aria-hidden="true">▍</span>}
        </p>
        {situation && <p className="deck-situation">{situation}</p>}
      </div>
    </>
  )
}

/** The world-status box: the panel that took the narrator's old
 * home at the right end of the narration row (Jacob: the face
 * moves left "so there's room for another box where it previously
 * was" — and when the slot existed, he decided its content:
 * WORLD STATUS). A finished panel, live from the world state on
 * every render: where you stand, the day, the time, and the
 * sky's phase. The phase line is the honest weather readout —
 * the engine simulates no separate weather; the light the sim
 * itself paints (dawn, morning, dusk, night) IS the world's sky
 * state, and phaseOf names it from the same clock everything
 * else reads. Nothing here is decoration: each line is derived
 * from the state the player is standing in. */
function WorldStatusBox({ world }: { world: GameState }) {
  return (
    <div className="deck-worldbox" aria-label="World status">
      <span className="worldbox-place">{isInsideShack(world) ? 'Inside the Shack' : sceneName(world.scene)}</span>
      <span className="worldbox-rule" aria-hidden="true" />
      <span className="worldbox-day">DAY {world.day}</span>
      <span className="worldbox-time">{world.time}</span>
      <span className="worldbox-phase">{phaseOf(world.time)}</span>
    </div>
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
  /* The cold open (Stage 1): a black screen carrying Bramble's
   * line, fading onto the standing figure. 'show' until dismissed,
   * 'fading' for the 900 ms the CSS fade takes, then null. */
  const [coldOpen, setColdOpen] = useState<'show' | 'fading' | null>(null)
  const coldOpenRef = useRef<'show' | 'fading' | null>(null); coldOpenRef.current = coldOpen
  /* The 18:30 pulse, heard once: the flare one-shot fires when
   * the flag appears mid-session. Seeded when a world is
   * installed, so resuming a save that already flared stays
   * silent. */
  const flareHeardRef = useRef(false)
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
  /* Point-and-click navigation (Jacob: Kenshi-like, point to click).
   * The walk lives in refs, not state: the interval below steps the
   * engine position on a timer and the renderer glides the figure
   * there, so a walk is a dozen quiet state writes, not a turn. */
  const [mainExpanded, setMainExpanded] = useState(false)
  const [activeTarget, setActiveTarget] = useState<{ x: number; z: number; label: string | null } | null>(null)
  const worldRef = useRef(world); worldRef.current = world
  const walkRef = useRef<{ queue: Array<{ x: number; z: number }>; scene: string; onArrive: (() => void) | null } | null>(null)
  const submitCommandRef = useRef<(commandText: string) => Promise<void>>(async () => {})
  const cancelWalk = () => { walkRef.current = null; setActiveTarget(null) }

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

  /* The audio context is born suspended (autoplay policy) and
   * only a user gesture wakes it. The first pointerdown or key
   * press anywhere in the game unlocks it — capture phase, so
   * it runs BEFORE any tile's click handler — and no opening
   * line ever blips into a frozen clock again. Before the first
   * gesture the game is silent by policy, not by bug; the
   * syllable queue in voice.ts holds anything the reveal starts
   * early and replays it on the resume. */
  useEffect(() => {
    const unlock = () => { unlockAudio() }
    window.addEventListener('pointerdown', unlock, { capture: true })
    window.addEventListener('keydown', unlock, { capture: true })
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true })
      window.removeEventListener('keydown', unlock, { capture: true })
    }
  }, [])

  useEffect(() => {
    if (screen !== 'game' || !world) { setAudioMode(screen === 'title' ? 'title' : null); return }
    /* the early pulse colours the music, briefly: a quarry-mode
     * tint while the flare is fresh (until 19:00), then the hour
     * table resumes. modeForWorld is not rewired for this. */
    const flareFresh = world.flags.includes('quarry_light_flared') && world.minutesElapsed >= 1110 && world.minutesElapsed < 1140
    setAudioMode(flareFresh ? 'quarry' : modeForWorld(world.scene, !!world.combat, Number(world.time.slice(0, 2)) || 12))
  }, [screen, world?.scene, world?.combat, world?.time, world?.minutesElapsed])

  /* The 18:30 pulse, heard once: when the flare flag appears
   * mid-session, the magic one-shot fires. The ref is seeded when
   * a world is installed (start / continue), so resuming a save
   * that already flared stays silent. */
  useEffect(() => {
    if (!world) return
    if (world.flags.includes('quarry_light_flared') && !flareHeardRef.current) {
      flareHeardRef.current = true
      playSfx('magic')
    } else if (!world.flags.includes('quarry_light_flared')) {
      flareHeardRef.current = false
    }
  }, [world?.flags])

  const canContinue = useMemo(() => {
    try { return !!(localStorage.getItem(SAVE_KEY) || LEGACY_SAVE_KEYS.map(key => localStorage.getItem(key)).find(Boolean)) } catch { return false }
  }, [screen])

  const start = () => {
    playSfx('confirm')
    const fresh = createWorld(name, background, motivation)
    flareHeardRef.current = false
    setWorld(fresh)
    setMessage(OPENING_MESSAGE)
    setPrompt(`Your reason for traveling: ${motivation}. The bush is watching you from beside the broken shack. What do you do?`)
    setLog([{ id: ++logId.current, day: fresh.day, time: fresh.time, text: OPENING_MESSAGE, refused: false }])
    setOpenBox(null)
    setColdOpen('show')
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
        flareHeardRef.current = resumed.flags.includes('quarry_light_flared')
        setWorld(resumed)
        setMessage(d.message ?? 'The world settles around you.')
        setPrompt(d.prompt ?? 'What do you do next?')
        setLog([{ id: ++logId.current, day: resumed.day, time: resumed.time, text: d.message ?? 'The world settles around you.', refused: false }])
        setOpenBox(null)
        setOverlay(null); setScreen('game')
      }
    } catch { setNotice('Save could not be loaded.') }
  }

  /* The cold open (Stage 1): a black screen carrying Bramble's
   * line, fading onto the standing figure. Any tap dismisses it;
   * a 12-second backstop dismisses it on its own, so it can never
   * trap the player on a black screen. */
  const dismissColdOpen = () => {
    if (coldOpenRef.current !== 'show') return
    playSfx('ui')
    setColdOpen('fading')
    window.setTimeout(() => setColdOpen(null), 900)
  }
  useEffect(() => {
    if (coldOpen !== 'show') return
    const id = window.setTimeout(() => dismissColdOpen(), 12000)
    return () => window.clearTimeout(id)
  }, [coldOpen])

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
    /* a chosen tile cancels any walk in progress — the tile is the
       act now, and the figure stops where the walk had got to */
    cancelWalk()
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

  submitCommandRef.current = submitCommand

  /* -- Point-and-click walking. A walk is NOT a turn: it steps the
     engine position toward its destination on a 120ms timer at walk
     speed, and the renderer glides the figure there (engine steps
     and render glide run at the same rate, so the figure tracks its
     own position). The world clock keeps turning on its own tick
     while the walk runs, so NPC journeys and patrols move around a
     walking player. The walk cancels the moment the world stops
     being walkable: a fight starts, a yes/no question owns the box,
     an overlay opens, or the scene changes under it. */
  const canWalkNow = (w: GameState | null): w is GameState =>
    !!w && !w.combat && !w.pendingAction && !isInsideShack(w) && overlayRef.current === null && screenRef.current === 'game'
  const startWalk = (points: Array<{ x: number; z: number }>, onArrive: (() => void) | null, target: { x: number; z: number; label: string | null } | null) => {
    const w = worldRef.current
    if (!canWalkNow(w) || points.length === 0) return
    walkRef.current = { queue: [...points], scene: w.scene, onArrive }
    setActiveTarget(target)
  }
  /** Walk to a ground point: any ground point is a valid
   * destination (the forgiving-hit rule — no precision needed). */
  const walkToPoint = (point: { x: number; z: number }) => {
    const w = worldRef.current
    if (!canWalkNow(w)) return
    const dest = clampWalkTarget(point, w.scene)
    if (Math.hypot(dest.x - w.player.x, dest.z - w.player.z) < 0.1) return
    startWalk(routeWalk({ x: w.player.x, z: w.player.z }, dest, w.scene), null, { ...dest, label: null })
  }
  /** Walk to a hotspot's approach point. People and objects stop
   * there and the tiles take it from there; creatures are then
   * approached through the engine (walking into their ground IS
   * the fight, exactly as their Attack tile would be); exits are
   * travelled through on arrival. */
  const walkToHotspot = (hotspot: Hotspot) => {
    const w = worldRef.current
    if (!canWalkNow(w)) return
    const dx = hotspot.x - w.player.x, dz = hotspot.z - w.player.z
    const dist = Math.hypot(dx, dz)
    if (dist <= Math.max(hotspot.approachStop, 0.3)) {
      // already there: exits and creatures act at once, people and
      // objects need nothing — their tiles are already in range
      if (hotspot.command) void submitCommandRef.current(hotspot.command)
      return
    }
    const stop = hotspot.approachStop
    const approach = stop > 0
      ? { x: hotspot.x - (dx / dist) * stop, z: hotspot.z - (dz / dist) * stop }
      : { x: hotspot.x, z: hotspot.z }
    const onArrive = hotspot.command ? () => { void submitCommandRef.current(hotspot.command!) } : null
    startWalk(
      routeWalk({ x: w.player.x, z: w.player.z }, approach, w.scene),
      onArrive,
      { x: hotspot.x, z: hotspot.z, label: hotspot.label },
    )
  }
  useEffect(() => {
    if (screen !== 'game') return
    let lastTick = Date.now()
    const id = window.setInterval(() => {
      const w = walkRef.current
      const current = worldRef.current
      if (!w || !current) { lastTick = Date.now(); return }
      if (current.combat || current.pendingAction || overlayRef.current !== null || current.scene !== w.scene) {
        walkRef.current = null; setActiveTarget(null); lastTick = Date.now(); return
      }
      const now = Date.now()
      const dt = Math.min(0.25, Math.max(0.01, (now - lastTick) / 1000))
      lastTick = now
      const target = w.queue[0]
      const stepped = walkStep(current, target, dt)
      /* a tile tapped between the read and this write cancels the
         walk — if the walk is gone, the step is gone with it, so a
         command's result can never be overwritten by a stale step */
      if (walkRef.current !== w) return
      setWorld(stepped.state)
      if (stepped.arrived) {
        w.queue.shift()
        if (w.queue.length === 0) {
          walkRef.current = null
          setActiveTarget(null)
          const done = w.onArrive
          if (done) done()
        }
      }
    }, 120)
    return () => window.clearInterval(id)
  }, [screen])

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
   * included. The up/down arrows used to scroll the list; the tile
   * grid doesn't scroll any more (the grid fits its panel — see
   * THE FIT RULE in deck.ts), so the arrows walk FOCUS through the
   * tiles instead, a column at a time, the way a grid is read.
   * Scoped to the game screen with no overlay open (an open
   * overlay keeps its own keys) and never while a form control
   * holds focus. The targets are rebuilt every render (see
   * keyTargets below) so a key always presses the button whose
   * number it matches, in the list as it currently stands. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      /* the cold open blocks keys only while it is UP ('show'): once
       * it is fading the tiles are visible again and a fast player
       * pressing a number must not lose the press to the 900 ms
       * fade */
      if (screenRef.current !== 'game' || overlayRef.current !== null || coldOpenRef.current === 'show') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const el = listRef.current
        if (!el) return
        const tiles = [...el.querySelectorAll<HTMLElement>('button.deck-tile:not(:disabled)')]
        if (!tiles.length) return
        e.preventDefault()
        const cols = Math.max(1, Number.parseInt(el.style.getPropertyValue('--tile-cols')) || 2)
        const idx = tiles.indexOf(document.activeElement as HTMLElement)
        if (idx < 0) {
          (e.key === 'ArrowDown' ? tiles[0] : tiles[tiles.length - 1]).focus()
          return
        }
        const next = idx + (e.key === 'ArrowDown' ? cols : -cols)
        if (next >= 0 && next < tiles.length) tiles[next].focus()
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
      if (e.key === 'Escape') { playSfx('ui'); if (coldOpenRef.current === 'show') { dismissColdOpen(); return } if (overlay) setOverlay(null); else if (screen === 'game') setOverlay('menu') }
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
        <h1><span>JOURNEY</span></h1>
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
  /* The chapter card, derived live (Stage 1): the story's standing
   * state, read off the world each render — it can never disagree
   * with the game. */
  const chapterCard = chapterCardFor(world)
  const mapNodes = deriveMap(world)
  /* The ledger's YOU aside prints only the rows that say something
   * the table doesn't already say. Day, weapon, place and light are
   * the stamp's job — the stamp beside the entry already shows the
   * place, the day, the time and the sky's phase, and the Pack tab
   * holds the weapon — so printing them again spent the aside's
   * whole height on facts already on the table and pushed the
   * standings below the fold (measured in a real browser at
   * 1180x700: 83px of hidden scroll, all three faction rows out
   * of view). What stays is transient condition: winded, injured,
   * sheltered, high ground — the state the player needs to see
   * next to the HP bar. */
  const statusEffects: Array<[string, string]> = []
  /* The journal, counted: the rail's LEADS button carries the number
   * of threads still open — leads, commitments, rumors the player
   * hasn't closed — and opens the full Journal overlay on tap. The
   * panel that used to list them is gone; the grid's width belongs
   * to the panels that remain. */
  const leadEntries = world.journal
    .filter(entry => entry.category === 'lead' || entry.category === 'commitment' || entry.category === 'rumor')
    .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1))
  const openLeadCount = leadEntries.filter(entry => entry.status === 'open').length
  if (world.flags.includes('winded')) statusEffects.push(['CONDITION', 'Winded'])
  if (!world.player.rightArm) statusEffects.push(['RIGHT ARM', 'Injured'])
  if (isInsideShack(world)) statusEffects.push(['SHELTER', 'Inside the shack'])
  if (world.combat?.playerHighGround) statusEffects.push(['GROUND', 'High ground'])
  /* The deck never asks the player a question: the HAPPENING panel
   * states the situation (the engine's prompt, minus its generic
   * "What do you do?" tail — the OPTIONS panel is the answer to that,
   * it doesn't need to be asked), and the OPTIONS panel simply
   * presents choices under the place's name. */
  const situation = prompt.replace(/\s*What do you do( next)?\?\s*$/i, '').trim()
  const openEntry = openBox ? deck.entries.find(e => e.kind === 'group' && e.label === openBox) : undefined
  /* The panel's slim header says ACTIONS — always (Jacob: instead
   * of it saying "the clearing", have it say "Actions"). The place
   * still lives where place belongs — the world-status box beside
   * the narration — and the world's verdict on the last act still
   * rides the header's right end. */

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

  /* The keyboard's view of the OPTIONS section (see the key
   * handler above): every tile the section currently shows, in
   * render order, each paired with the run its tap performs —
   * the tiles at grid level, or the open group's tiles inside it.
   * The badges printed on the tiles are positions in this same
   * list, so the number a player sees is the key that presses it.
   * (The BACK tile is deliberately unbadged — Backspace is its
   * key, as the mock numbers a group's sub-choices from 1.)
   * Rebuilt fresh each render and handed over through the ref. */
  const keyTargets: Array<() => void> = []

  /* THE TILE GRID (Jacob's mock: "this is more close to what I
   * want for the selections box"). Every view of this panel —
   * the top level, an opened group, combat, a pending question —
   * is the same grid of chunky rounded TILES on a near-black
   * field, sized to FIT the panel with nothing left to scroll
   * (the shape is computed below; deck.ts holds THE FIT RULE).
   * A tile's COLOR is its action type (deck.ts paints it; see
   * THE TILE CODE), its bold serif label is the choice, the
   * small-caps line under it is the type word plus the one honest
   * detail the engine knows, and the black badge in its corner
   * is its number key. Tapping a group tile plays the open
   * animation and its sub-tiles take over the section, led by a
   * dark BACK tile; a pick closes the group behind it.
   *
   * EVERY tile is the same size — one cell each, in every view.
   * The double-wide priority tile is gone (Jacob, over his photo
   * of tile 1 spanning the row: "Why is 1 so long for that
   * selection box? Just make them all fit."): no state points at
   * a chosen tile by making it bigger any more. */
  /* A WALK tile (the opening's third verb) walks the figure to its
   * destination and only then submits its travel command — the walk
   * IS the lesson, not a teleport. runAction is the single tap
   * path for tiles (tap and number key alike): walk tiles walk,
   * everything else submits. */
  const walkTileTo = (action: DeckAction) => {
    const w = worldRef.current
    if (!w || !action.walkTo || !canWalkNow(w)) return
    const dest = clampWalkTarget(action.walkTo, w.scene)
    playSfx('footstep')
    startWalk(
      routeWalk({ x: w.player.x, z: w.player.z }, dest, w.scene),
      () => { void submitCommandRef.current(action.command) },
      { ...dest, label: action.label },
    )
  }
  const runAction = (action: DeckAction) => {
    if (action.kind === 'walk' && action.walkTo) { walkTileTo(action); return }
    void submitCommand(action.command)
  }

  const renderTile = (action: DeckAction, num: number) => (
    <button
      key={`tile-${action.kind}-${action.command}-${action.label}`}
      className={`deck-action deck-tile tile-${action.color ?? 'seek'}`}
      disabled={isSubmitting}
      onClick={() => runAction(action)}
    >
      <span className="deck-num">{num}</span>
      <span className="deck-tile-top"><DeckIcon name={iconForAction(action)} /></span>
      <span className="deck-tile-text">
        <span className="deck-label">{action.label}</span>
        <span className="deck-tile-meta">{action.meta}</span>
      </span>
    </button>
  )
  const numberedTile = (action: DeckAction) => {
    keyTargets.push(() => { if (!submittingRef.current) runAction(action) })
    return renderTile(action, keyTargets.length)
  }
  const renderGroupTile = (entry: DeckGroup) => {
    keyTargets.push(() => { if (!submittingRef.current) { playSfx('ui'); setOpenBox(entry.label) } })
    const num = keyTargets.length
    return (
      <button
        key={`tile-${entry.label}`}
        className={`deck-action deck-tile deck-group-head tile-${entry.color ?? 'seek'}`}
        disabled={isSubmitting}
        onClick={() => { playSfx('ui'); setOpenBox(entry.label) }}
      >
        <span className="deck-num">{num}</span>
        <span className="deck-tile-top"><DeckIcon name={groupIconName(entry)} /></span>
        <span className="deck-tile-text">
          <span className="deck-label">{entry.label}</span>
          <span className="deck-tile-meta">
            <span className="tile-pips" aria-hidden="true">
              {Array.from({ length: Math.min(entry.children.length, 6) }, (_, i) => <i key={i} />)}
            </span>
            {`${entry.children.length} CHOICES`}
          </span>
        </span>
      </button>
    )
  }
  /* The mock's dark BACK tile: one uniform cell at the head of an
   * open group, the way back named by the place it returns to. */
  const renderBackTile = () => (
    <button key="tile-back" className="deck-tile tile-back deck-back-btn" onClick={() => { playSfx('ui'); setOpenBox(null) }}>
      <span className="deck-tile-top"><DeckIcon name="back" /></span>
      <span className="deck-tile-text">
        <span className="deck-label">Back</span>
        <span className="deck-tile-meta">{isInsideShack(world) ? 'INSIDE THE SHACK' : sceneName(world.scene).toUpperCase()}</span>
      </span>
    </button>
  )
  const optionsView = deck.pending ? 'pending' : openEntry ? `box-${openEntry.label}` : 'grid'
  const optionsBody = deck.pending
    ? deck.pending.map(action => numberedTile(action))
    : openEntry && openEntry.kind === 'group'
      ? <>{renderBackTile()}{openEntry.children.map(child => numberedTile(child))}</>
      : deck.entries.map(entry => entry.kind === 'group'
        ? renderGroupTile(entry)
        : numberedTile(entry))
  keyTargetsRef.current = keyTargets

  /* THE FIT (deck.ts holds the rule): the grid is shaped for the
   * view it currently shows — this many tiles, all of them equal —
   * and the shape rides the list element as CSS vars, so the rows
   * and columns divide the panel exactly and nothing ever scrolls.
   * An opened group counts its BACK tile; a pending view counts
   * its answers. The data attributes are the shape, readable by
   * the fit battery. */
  const viewTileCount = deck.pending
    ? deck.pending.length
    : openEntry && openEntry.kind === 'group'
      ? 1 + openEntry.children.length
      : deck.entries.length
  const tileShape = tileGridShape(viewTileCount)

  return (
    <main className={`game-shell${mainExpanded ? ' nav-expanded' : ''}`}>
      <div className={`sim-zone${mainExpanded ? ' expanded' : ''}`}>
        <ZoneBackdrop />
        <div className="sim-unit">
          <div className="view-box fp-box">
            <span className="view-label">FIRST PERSON</span>
            <FirstPersonView world={world} width={mainExpanded ? EXPANDED_SIDE_W : SIDE_W} expanded={mainExpanded} />
          </div>
          <div className="view-box main-box">
            {/* The centre display's plate names the DISPLAY, not the
             * place (Jacob: for the middle visual sim box, change
             * "the clearing" to "Main"). The place keeps its name
             * everywhere it means the place — the world-status box,
             * the narration, the map. */}
            <span className="view-label">Main</span>
            <SceneView world={world} interactive expanded={mainExpanded}
              onGroundClick={walkToPoint} onHotspotClick={walkToHotspot} activeTarget={activeTarget} />
            {/* Expanded navigation (Jacob: "will that main box be
                big enough to click and navigate?"): tap to grow
                Main for navigation while the other views shrink to
                thumbnails — they keep tracking, and a walk keeps
                walking. Tap again to restore the triple layout. */}
            <button type="button" className="view-expand" onClick={() => { playSfx('ui'); setMainExpanded(e => !e) }}
              aria-pressed={mainExpanded} aria-label={mainExpanded ? 'Show all three views' : 'Enlarge the main view for navigation'}>
              {mainExpanded ? '✕' : '⤢'}
            </button>
          </div>
          <div className="view-box cine-box">
            <span className="view-label">CINEMATIC</span>
            <SceneView world={world} variant="cine" width={mainExpanded ? EXPANDED_SIDE_W : SIDE_W} expanded={mainExpanded} paused={!!world.combat || overlay !== null} />
          </div>
        </div>
      </div>
      <div className="dash-zone">
        <section className="ledger">
          {/* THE TAVERN LEDGER (Jacob's pick, Concept B): the whole
           * bottom section is ONE parchment table. The rail is now
           * brass tabs along the table's top edge; the narration is
           * a ledger entry (drop cap, stone face as the entry's
           * seal) with the world status as the clerk's stamp at its
           * foot; the actions are stamped wax tokens in the middle
           * column; the map is a folded corner and the log a margin
           * note at the right. Everything stays visible at once —
           * the ledger's height is a clamp (240px floor, 43% of the
           * shell, 320px cap) and its contents step down by
           * available height before anything clips. The old
           * .deck-grid is gone; the three columns are .ledger-cols. */}
          <nav className="deck-rail ledger-tabs" aria-label="Game">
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
              <span className="rail-glyph" aria-hidden="true">✦</span><span className="rail-label">LEADS</span>{openLeadCount > 0 && <span className="rail-count">{openLeadCount}</span>}
            </button>
            {/* CHAPTER is a tab now, not a panel: the story's standing
             * state, one tap from the full card — quiet, no badge,
             * no pulse. */}
            <button className="rail-btn" onClick={() => { playSfx('ui'); setOverlay('chapter') }}>
              <span className="rail-glyph" aria-hidden="true">❖</span><span className="rail-label">CHAPTER</span>
            </button>
          </nav>
          <div className="ledger-cols">
            <div className="ledger-left">
          <aside
            className="deck-happening ledger-entry"
            role="button"
            tabIndex={0}
            title="Tap or click anywhere in this panel to speed up the text"
            onClick={() => accelerateDialogueRef.current()}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); accelerateDialogueRef.current() } }}
          >
            <NarrationBox text={message} scene={world.scene} combat={!!world.combat} situation={situation} accelerateRef={accelerateDialogueRef} />
          </aside>
          <div className="ledger-stamp">
            <WorldStatusBox world={world} />
            {notice && <span className={`deck-notice ${notice === 'accepted' ? 'good' : 'bad'}`}>{notice === 'accepted' ? 'THE WORLD ANSWERS' : 'THE WORLD REFUSES'}</span>}
          </div>
          <aside className="deck-you ledger-you">
            <div className="ledger-you-row">
              <div className="ledger-medal"><CharacterModel background={world.player.background} variant="bust" /></div>
              <div className="ledger-who">
                <div className="deck-name">{world.player.name}</div>
                <div className="deck-who">{world.player.background} · {world.player.motivation}</div>
                <div className="deck-hp">
                  <i className="deck-hp-track"><em style={{ width: `${Math.max(0, Math.min(100, (hp / maxHp) * 100))}%` }} /></i>
                  <span>{hp}/{maxHp} HP</span>
                </div>
              </div>
            </div>
            {/* The standing goal: the motivation's payoff line, always
             * on screen in the YOU aside — the one permanent row
             * among the transient conditions, in their same row
             * style. */}
            <dl className="deck-stats">
              <div><dt>GOAL</dt><dd>{goalLineFor(world.player.motivation)}</dd></div>
              {statusEffects.map(([term, value]) => (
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
          </div>

          <section className={`ledger-mid deck-actions ${optionsTheme}`}>
            <div className="deck-emblem" key={optionsTheme} aria-hidden="true">
              <DeckIcon name={optionsEmblem} />
            </div>
            {/* No heading bar (Jacob: the labels go, the content
             * fills the box) — but the title row stays, and it now
             * carries one word of Jacob's choosing: ACTIONS, in
             * every state, with the world's verdict beside it. */}
            <div className="deck-list-title">
              <span>ACTIONS</span>
            </div>
            {/* The context line: what am I doing here, at a glance —
             * the immediate situation in plain words, derived from
             * the same state as the tiles (deck.ts contextLineFor).
             * It states; it never asks, and it never invents. */}
            {deck.contextLine && <div className="deck-context">{deck.contextLine}</div>}
            <div
              className={`deck-list deck-tiles${optionsView === 'grid' || optionsView === 'pending' ? ' view-grid' : ' view-open'}`}
              ref={listRef}
              key={optionsView}
              data-tile-cols={tileShape.cols}
              data-tile-rows={tileShape.rows}
              style={{ '--tile-cols': tileShape.cols, '--tile-rows': tileShape.rows } as CSSProperties}
            >
              {optionsBody}
            </div>
          </section>

          <aside className="ledger-right deck-side">
            <div className="deck-mapbox">
              <svg className="deck-map" viewBox="0 0 300 175" preserveAspectRatio="none" role="img" aria-label="Map of the known world">
                <defs>
                  <radialGradient id="map-parchment" cx="42%" cy="28%" r="95%">
                    <stop offset="0%" stopColor="#f0deb2" />
                    <stop offset="55%" stopColor="#e2cb96" />
                    <stop offset="82%" stopColor="#cfb478" />
                    <stop offset="100%" stopColor="#bb9a5e" />
                  </radialGradient>
                  <radialGradient id="map-vignette" cx="50%" cy="46%" r="72%">
                    <stop offset="62%" stopColor="#7a5a28" stopOpacity="0" />
                    <stop offset="88%" stopColor="#7a5a28" stopOpacity="0.13" />
                    <stop offset="100%" stopColor="#5d421c" stopOpacity="0.3" />
                  </radialGradient>
                  <linearGradient id="map-depth" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#180e05" stopOpacity="0" />
                    <stop offset="100%" stopColor="#180e05" stopOpacity="0.38" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width="300" height="330" fill="url(#map-parchment)" />
                {/* parchment age: fibre flecks, stains, a few hair
                    fibres — the sheet is old paper, not a printout */}
                {[[30, 20], [70, 14], [120, 24], [180, 16], [250, 12], [284, 32], [20, 138], [64, 128], [112, 140], [164, 132], [214, 142], [282, 132], [140, 52], [96, 20], [200, 96], [36, 64], [150, 30], [230, 36], [44, 84], [268, 66], [88, 148], [176, 148], [16, 40], [290, 96], [134, 70], [58, 44], [206, 20]].map(([gx, gy], i) => (
                  <circle key={`grain-${i}`} cx={gx} cy={gy} r={i % 3 === 0 ? 1.1 : 0.7} className="map-grain" />
                ))}
                <ellipse cx="120" cy="26" rx="26" ry="7" className="map-stain" />
                <ellipse cx="52" cy="140" rx="18" ry="5" className="map-stain" />
                <ellipse cx="238" cy="146" rx="22" ry="5" className="map-stain" />
                <ellipse cx="282" cy="52" rx="7" ry="17" className="map-stain" />
                <path d="M24 58 l7 -2 M262 88 l8 1 M96 152 l7 2 M188 44 l6 -3" className="map-fibre" />
                <rect x="0" y="0" width="300" height="330" fill="url(#map-vignette)" />
                {/* ---------- the surface ---------- */}
                {/* the clearing's meadow: layered light — a lit
                    heart, a worn darker skirtside — not one flat
                    green ellipse */}
                <ellipse cx="56" cy="72" rx="52" ry="38" className="map-meadow" />
                <ellipse cx="47" cy="62" rx="34" ry="23" className="map-meadow-light" />
                <ellipse cx="74" cy="88" rx="30" ry="17" className="map-meadow-dark" />
                {/* worn earth first, where feet and wheels have
                    beaten the grass down along the road's line */}
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-worn" />
                {/* the eastbound track as a road: dark edges, worn
                    surface, two wheel ruts, the dashed centre last */}
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-road-edge" />
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-road" />
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-rut" transform="translate(0 -2.3)" />
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-rut" transform="translate(0 2.3)" />
                <path d="M56 72 C 98 92, 120 96, 150 88 C 182 80, 210 64, 238 54" className="map-road-line" />
                {/* the direct trail to the quarry, faint over it all */}
                <path d="M56 72 C 128 38, 188 28, 238 46" className="map-trail" />
                {/* the trees, one by one */}
                {MAP_TREES.map((t, i) => <MapTree key={`tree-${i}`} {...t} />)}
                {/* boulders: two faces each, lit and shadowed */}
                <g className="map-boulder">
                  <path d="M190 108 L197 97 L205 103 L203 111 L193 112 Z" className="map-boulder-light" />
                  <path d="M197 97 L205 103 L203 111 L198 108 Z" className="map-boulder-dark" />
                </g>
                <g className="map-boulder">
                  <path d="M268 100 L274 93 L280 99 L278 105 L270 106 Z" className="map-boulder-light" />
                  <path d="M274 93 L280 99 L278 105 L273 102 Z" className="map-boulder-dark" />
                </g>
                <path d="M114 106 L119 100 L124 105 L122 109 L116 109 Z" className="map-boulder-light" />
                {/* the quarry: a terraced pit — five benches of
                    worked stone stepping down to a dark core, a lit
                    rim on the weather side, shadow in the lee */}
                <polygon points="196,22 262,18 286,42 276,84 212,92 188,50" className="map-pit-1" />
                <polygon points="206,30 256,27 274,46 265,76 220,83 199,50" className="map-pit-2" />
                <polygon points="216,38 250,36 262,50 255,68 226,73 209,51" className="map-pit-3" />
                <polygon points="224,45 246,44 254,53 248,63 230,66 218,53" className="map-pit-4" />
                <polygon points="230,50 243,49 248,55 243,60 232,61 227,55" className="map-pit-5" />
                <path d="M196 22 L262 18 L286 42" className="map-pit-rim" />
                <path d="M265 76 L220 83 L199 50" className="map-pit-shade" />
                {/* the benches are WORKED stone, not turned on a
                    lathe: a ledge shadow under two bench lips, and
                    cut blocks left sitting on the benches */}
                <path d="M209 51 L226 73 L255 68" className="map-pit-ledge" />
                <path d="M218 53 L230 66 L248 63" className="map-pit-ledge" />
                <polygon points="238,32 244,31 245,35 239,36" className="map-pit-chip" />
                <polygon points="216,58 221,57 222,61 217,62" className="map-pit-chip" />
                <polygon points="252,52 257,52 257,56 252,56" className="map-pit-chip" />
                {/* the ground climbs to the pit: contour strokes,
                    and the scree it has spilled below itself */}
                <path d="M200 96 Q238 86 278 96" className="map-contour" />
                <path d="M208 108 Q240 99 272 108" className="map-contour" />
                <path d="M216 119 Q242 112 266 119" className="map-contour" />
                {[[222, 96, 1.3], [234, 100, 1.8], [248, 95, 1.1], [260, 99, 1.5], [228, 108, 0.9], [244, 110, 1.4], [256, 107, 1], [216, 102, 1.2], [266, 90, 0.8], [238, 90, 1], [252, 118, 1.3], [226, 117, 0.9], [262, 116, 1.1], [240, 122, 0.8]].map(([sx, sy, sr], i) => (
                  <circle key={`scree-${i}`} cx={sx} cy={sy} r={sr} className="map-scree" />
                ))}
                {/* a proper compass rose, south-east where the
                    sheet has room for it */}
                <g className="map-rose">
                  <circle cx="270" cy="124" r="12.5" className="map-rose-ring" />
                  <path d="M270 113 L273 121 L281 118 L275 124 L281 130 L273 127 L270 135 L267 127 L259 130 L265 124 L259 118 L267 121 Z" className="map-rose-star" />
                  <circle cx="270" cy="124" r="1.7" className="map-rose-dot" />
                  <text x="270" y="107" className="map-rose-n">N</text>
                </g>
                {/* ---------- the cutaway ---------- */}
                {/* graded earth: five bands of strata, darker with
                    depth, wavy seams between them, speckled stone */}
                <rect x="8" y="158" width="284" height="33" className="map-strata-1" />
                <rect x="8" y="191" width="284" height="33" className="map-strata-2" />
                <rect x="8" y="224" width="284" height="33" className="map-strata-3" />
                <rect x="8" y="257" width="284" height="33" className="map-strata-4" />
                <rect x="8" y="290" width="284" height="32" className="map-strata-5" />
                <path d="M8 191 Q 80 187 150 191 T 292 191" className="map-strata-seam" />
                <path d="M8 224 Q 80 220 150 224 T 292 224" className="map-strata-seam" />
                <path d="M8 257 Q 80 253 150 257 T 292 257" className="map-strata-seam" />
                <path d="M8 290 Q 80 286 150 290 T 292 290" className="map-strata-seam" />
                <rect x="8" y="157" width="284" height="2.5" fill="#7c5f2c" opacity="0.55" />
                {[[40, 176], [120, 182], [210, 170], [270, 184], [60, 208], [160, 214], [250, 206], [36, 240], [140, 248], [230, 238], [80, 272], [190, 282], [260, 268], [110, 304], [220, 306], [92, 196], [24, 222], [196, 232], [52, 262], [168, 266], [284, 246], [128, 288], [30, 300]].map(([sx, sy], i) => (
                  <circle key={`speck-${i}`} cx={sx} cy={sy} r="1.1" className="map-speck" />
                ))}
                {/* stone inside the stone: darker and lighter
                    inclusions bedded in the bands, and hairline
                    cracks running down the deep ones — the cutaway
                    is rock, not stacked planks */}
                <ellipse cx="86" cy="206" rx="13" ry="4.5" className="map-rock-in" />
                <ellipse cx="238" cy="272" rx="15" ry="5" className="map-rock-in" />
                <ellipse cx="52" cy="282" rx="10" ry="4" className="map-rock-in" />
                <ellipse cx="172" cy="238" rx="11" ry="4" className="map-rock-in-light" />
                <ellipse cx="118" cy="172" rx="9" ry="3.4" className="map-rock-in-light" />
                <path d="M148 258 L146 272 L149 284" className="map-crack" />
                <path d="M64 226 L66 238 L63 250" className="map-crack" />
                <path d="M262 292 L260 304 L263 314" className="map-crack" />
                {/* ember veins in the deep rock — the orange glass
                    runs in seams down here, glowing against the dark */}
                <path d="M118 306 C 152 292, 182 296, 208 276" className="map-vein-glow" />
                <path d="M118 306 C 152 292, 182 296, 208 276" className="map-vein" />
                <path d="M176 294 C 192 282, 202 264, 206 248" className="map-vein-glow" />
                <path d="M176 294 C 192 282, 202 264, 206 248" className="map-vein" />
                <path d="M26 276 C 48 268, 62 256, 70 240" className="map-vein-glow" />
                <path d="M26 276 C 48 268, 62 256, 70 240" className="map-vein" />
                <path d="M38 234 C 68 224, 94 226, 116 212" className="map-vein-glow" />
                <path d="M38 234 C 68 224, 94 226, 116 212" className="map-vein" />
                <circle cx="208" cy="276" r="1.7" className="map-glint" />
                <circle cx="70" cy="240" r="1.4" className="map-glint" />
                <circle cx="38" cy="234" r="1.3" className="map-glint" />
                {/* the way down and along: shaft lines from the
                    honest route data, a bored tunnel at the
                    passage, the vaulted chamber at the bottom */}
                {MAP_EDGES.filter(([a]) => a === 'quarry' || a === 'lower-passage').map(([a, b]) => {
                  const na = MAP_ART[a], nb = MAP_ART[b]
                  return <line key={`${a}-${b}`} x1={na.x} y1={na.y} x2={nb.x} y2={nb.y} className="map-shaft" />
                })}
                <rect x="184" y="213" width="76" height="22" rx="10" className="map-tunnel" />
                <path d="M190 231 L254 231" className="map-tunnel-floor" />
                <path d="M220 294 L220 270 Q246 250 272 270 L272 294 Z" className="map-vault" />
                <ellipse cx="246" cy="284" rx="17" ry="9" className="map-chamber-glow" />
                <rect x="243" y="274" width="6" height="20" className="map-door-slit" />
                <path d="M246 257 L247.8 262.2 L253 264 L247.8 265.8 L246 271 L244.2 265.8 L239 264 L244.2 262.2 Z" className="map-glint" />
                <circle cx="246" cy="264" r="2.2" className="map-glint" />
                {/* depth itself, drawn: the deeper the sheet goes,
                    the darker the earth reads */}
                <rect x="8" y="158" width="284" height="164" fill="url(#map-depth)" />
                {/* ---------- the frame ---------- */}
                <rect x="2.5" y="2.5" width="295" height="325" className="map-frame-outer" />
                <rect x="8" y="8" width="284" height="314" className="map-frame" />
                <path d="M8 3.5 L12.5 8 L8 12.5 L3.5 8 Z" className="map-corner" />
                <path d="M292 3.5 L296.5 8 L292 12.5 L287.5 8 Z" className="map-corner" />
                <path d="M8 317.5 L12.5 322 L8 326.5 L3.5 322 Z" className="map-corner" />
                <path d="M292 317.5 L296.5 322 L292 326.5 L287.5 322 Z" className="map-corner" />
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
                      <text x={art.lx} y={art.ly} className={`map-label${under ? ' under' : ''}`}>{node.name.toUpperCase()}</text>
                    </g>
                  )
                })}
              </svg>
            </div>
            <div className="deck-logbox">
              <div className="deck-log" ref={logRef}>
                {log.length === 0 && <p className="deck-log-empty">Nothing has happened yet.</p>}
                {log.slice(-3).map(entry => (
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
            <section className={overlay === 'pack' ? "overlay-card inventory-card" : "overlay-card"} onClick={e => e.stopPropagation()} role="dialog" aria-label={overlay === 'journal' ? 'Field journal' : overlay === 'menu' ? 'Game menu' : overlay === 'settings' ? 'Settings' : overlay === 'chapter' ? 'Chapter' : 'Your pack'}>
              <header>
                <h3>{overlay === 'journal' ? 'FIELD JOURNAL' : overlay === 'menu' ? 'JOURNEY / MENU' : overlay === 'settings' ? 'SETTINGS' : overlay === 'chapter' ? 'CHAPTER' : 'CHARACTER / INVENTORY'}</h3>
                <button className="close" onClick={() => { playSfx('ui'); setOverlay(null) }} aria-label="Close">✕</button>
              </header>
              {overlay === 'menu' ? (
                <div className="overlay-body pause-menu">
                  <p className="quiet">PAUSED · YOUR WORLD IS WAITING</p>
                  <button className="pause-option primary" onClick={() => { playSfx('ui'); setOverlay(null) }}><span>RESUME JOURNEY</span><small>Return to the world</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setOverlay('settings') }}><span>SETTINGS</span><small>Music, sound effects, ambience, and volume</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setSelectedItem(world.player.inventory[0] ?? null); setInventoryTab('all'); setOverlay('pack') }}><span>CHARACTER & INVENTORY</span><small>Inspect your character and carried items</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setOverlay('journal') }}><span>FIELD JOURNAL</span><small>Leads, discoveries, rumors, and recent events</small></button>
                  <button className="pause-option" onClick={() => { playSfx('ui'); setOverlay('chapter') }}><span>CHAPTER</span><small>Where the story stands, and what has changed</small></button>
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
                        {entries.map(entry => {
                          /* Every open thread names its next step,
                           * in plain words, under its name — derived
                           * from the thread's own state (deck.ts
                           * nextStepFor), so the journal is a way
                           * forward, not just a record. */
                          const nextStep = nextStepFor(world, entry)
                          return (
                            <div key={entry.id} className="journal-entry">
                              <b>{entry.title}{entry.status !== 'open' ? ` / ${entry.status.toUpperCase()}` : ''}</b>
                              <span>{entry.text}</span>
                              {nextStep && <span className="journal-next">{nextStep}</span>}
                              <small>DAY {entry.day} · {entry.time}</small>
                            </div>
                          )
                        })}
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
              ) : overlay === 'chapter' ? (
                <div className="overlay-body">
                  {/* The chapter card (Stage 1): the story's standing
                   * state, in the journal's own language — no new
                   * palette, no badge, no pulse. */}
                  <div className="chapter-head">
                    <h4>CHAPTER {chapterCard.chapter}</h4>
                    <p className="chapter-goal">{chapterCard.goalLine}</p>
                  </div>
                  <div className="journal-group">
                    <h4>THE WORLD AS IT STANDS</h4>
                    <div className="journal-entry"><span>Day {chapterCard.day} · {chapterCard.time} · {chapterCard.place}</span></div>
                    {chapterCard.npcs.map(npc => (
                      <div key={npc.id} className="journal-entry"><span><b>{npc.name}</b> — {npc.activity}.</span></div>
                    ))}
                    <div className="journal-entry"><span>{chapterCard.openThreads} open thread{chapterCard.openThreads === 1 ? '' : 's'}.</span></div>
                  </div>
                  <div className="journal-group">
                    <h4>WHAT CHANGED</h4>
                    {chapterCard.changed.map((line, i) => (
                      <div key={i} className="journal-entry"><span>{line}</span></div>
                    ))}
                  </div>
                  {chapterCard.chapterTwoHook && (
                    <div className="journal-group">
                      <h4>WHAT LIES BEYOND</h4>
                      <div className="journal-entry"><span>{chapterCard.chapterTwoHook}</span></div>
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
        {/* The cold open (Stage 1): a black screen carrying
         * Bramble's line, fading onto the standing figure — the
         * scene's own fade handles the figure; this veil only
         * carries the words, and a tap (or the 12-second backstop)
         * lifts it. */}
        {coldOpen && (
          <div className={`cold-open${coldOpen === 'fading' ? ' fading' : ''}`} onClick={dismissColdOpen} role="button" aria-label="Begin the journey">
            <p className="cold-open-line">{OPENING_MESSAGE}</p>
            <small className="cold-open-hint">TAP ANYWHERE TO BEGIN</small>
          </div>
        )}
      </div>
      <div className="rotate-prompt"><p>⟳</p><p>ROTATE YOUR DEVICE</p><small>Journey plays in landscape.</small></div>
    </main>
  )
}
