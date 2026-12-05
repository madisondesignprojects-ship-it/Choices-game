# Wayward World — Presentation Overhaul: Diagnosis & New Design

Jacob's verdict on the shipped build: *"The simulation is terrible. It's squished
and distorted and there's shit everywhere. I just want something simple that
looks and feels more like Octopath Traveler."* And: *"Don't even try to edit
it. Change it."* This document records why the old presentation felt broken and
what replaces it. The engine (branch `torque/validator-journal-fix`, commit
728582e8 — typed actions, journal, faction standing, turn-based combat, 164
tests) is untouched. Only the shell is new.

## Diagnosis — why the old build looked broken

Read of `main`'s `src/App.tsx` + `src/style.css` (504 + 650 lines, plus ~370
more lines of layered CSS patches appended over time):

1. **Three cameras at once.** The world frame renders a composite: a tall
   first-person strip canvas (192×540) beside an 80%-width "cinematic" canvas,
   plus a separate title-art canvas — three simultaneous views of the same
   moment, each with its own projection. Octopath shows *one* composed shot.
   Three competing shots is the single biggest source of "shit everywhere."
2. **Everything else is on screen too.** Below the cameras the page stacks, all
   at once: dialogue frame, FACTION STANDING frame, WORLD RESIDENTS frame
   (every NPC's mood/goal/energy bars), WORLD ACTIVITY frame, FIELD JOURNAL
   frame, a six-cell status strip, and a footer. Seven bordered panels compete
   with the scene. Nothing is allowed to just be a picture.
3. **Distortion from fractional, non-uniform scaling.** The world canvas is
   320×180 internally, multiplied by a hard-coded `PIXEL_SCALE = 3`, then CSS
   stretches it to `width:100%` of whatever container it lands in — a
   fractional, often non-uniform scale. Pixel art scaled by 2.83× horizontally
   and 3.41× vertically shimmers and squishes. The first-person canvas is
   authored at 64×180 and displayed at 192×540 inside a 20%-width flex cell
   that then gets resized again by the grid — three different aspect stories
   for one image.
4. **A fake camera that fights the simulation.** The "cinematic" view applies
   a continuous sinusoidal "camera yaw" (`sin(frame*0.003)`) that shifts near
   and far scenery at different rates *forever* — landmarks drift even when
   nothing moves, so the world never sits still long enough to read. The
   player is also directly steerable with WASD/tap *independently of the
   engine*, so the picture and the simulation routinely disagree about where
   the player is standing.
5. **CSS archaeology.** The stylesheet is ~1,000 effective lines of overrides:
   the same `.game-shell` is redefined at least six times (parchment theme
   pasted over the dark theme, then a full-viewport grid pasted over that).
   Which rule wins depends on order, not intent — the layout literally cannot
   be reasoned about, which is why it feels held together with tape.

None of this is fixable by editing. The renderer and layout were replaced
wholesale.

## The new presentation

One idea, held everywhere: **a single composed diorama, and nothing else on
screen unless you ask for it.**

### The scene (src/scene.tsx)

- One canvas, internal resolution **480×270**, displayed at the largest
  **integer scale** that fits its frame (measured and snapped in JS), with
  `image-rendering: pixelated`. Sprites are never stretched; a pixel is a
  pixel at 1×, 2×, 3×, 4×.
- Layered 2.5D composition, back to front:
  1. **Backdrop** — sky gradient, distant ridge/treeline (parallax 0.25).
  2. **Midground** — the playable ground: props (shack, winch, pillars, rune
     door, altar — placed at the engine's own entity coordinates), then
     actors (player, NPCs, the quarry dog) painted in one y-sorted pass so
     nearer figures overlap farther ones.
  3. **Foreground** — a soft band of out-of-focus grass/rock silhouettes
     along the bottom edge (drawn through a blur pass, parallax 1.35). This
     blurred foreground + sharp midground + soft distance is the HD-2D
     tilt-shift grammar.
- **Calm simulation.** No yaw, no auto-cycle, no free WASD movement. The
  camera rests; it eases a few pixels toward the player's position. Actors
  stand at their engine positions, idle-bob gently, and *walk* (lerped, with
  a two-frame leg cycle) when the engine moves them — schedules made visible
  without noise. Name labels appear only for actors near the player.
- **Time-of-day light.** The engine's clock grades the scene: dawn (warm
  low light), day (clear), dusk (amber), night (deep blue, with warm light
  pools around Mara's lantern and the player, and the quarry's strange
  lights drifting as soft glows). A constant gentle vignette and a faint
  warm bloom at light sources finish the frame.
- **Scene changes fade** through black over ~600 ms instead of jump-cutting.
- Combat needs no separate screen: the fight happens in the scene, the
  opponent is the sprite in front of you, and the engine's status line rides
  in the story panel as before.

### The shell (src/App.tsx, src/style.css — both written from zero)

- The scene fills the screen. Over it, only:
  - a **slim top strip**: location · day/time · HP · (combat round when fighting);
  - **one bottom panel** (dark glass, committed — no parchment indecision):
    the story text, the prompt, and the typed action input, in one column;
  - two quiet buttons (Journal, Pack) that open **overlays** covering the
    scene: journal (leads/commitments/rumors/discoveries, recent world
    events, faction standing) and pack (inventory, background, motive,
    skills, nearby residents). Save/Menu live in the top strip.
- Title screen reuses the same diorama (the clearing at dusk) behind the
  menu — one visual language from the first second.
- Portrait phones get the rotate prompt; landscape plays. Save format is
  unchanged (`wayward-world-save-v4`, same migration path), so existing
  saves load untouched. All view state (open overlay, fade) lives outside
  the save.

### Honest simplifications vs. the ideal

- Sprites are procedural pixel figures drawn in code (no sprite-sheet art
  pipeline exists in this repo); they are consistent, correctly proportioned,
  and animated, but they are silhouettes-with-character, not hand-drawn
  Octopath sprites.
- Weather is not simulated by the engine, so none is faked on screen.
- The foreground blur uses a canvas filter pass; on browsers without
  `ctx.filter` it degrades to a darker, unblurred foreground band.

## Addendum (2026-12-03): the three-viewport dashboard

Jacob liked the diorama but asked for the dashboard layout back — done
right this time. The screen is now two zones:

- **Top half — the simulation zone.** Three viewports in a row, in a wide
  letterbox band (odd proportions are intended):
  - **Left — FIRST PERSON** (internal 264×270). A true projection from
    engine state: the player's (x, z) is the camera; facing is the
    direction of the player's last real movement (renderer view-state,
    never saved; default north, into the scene). Forward distance sets a
    thing's size and height in frame; only scenes/props/NPCs the engine
    places in the location are drawn, via the same coordinate tables the
    diorama uses.
  - **Center — the main diorama** (480×270), the primary view, exactly as
    shipped in the overhaul.
  - **Right — CINEMATIC** (264×270). The same diorama under a slow orbit:
    the camera's follow-point sweeps gently side to side with a subtle
    scale breathing — a move over the true scene, never a fake yaw. The
    orbit eases to a full stop while a fight is active or an overlay is
    open, so decisions are made over a still frame.
- **Bottom half — the dashboard.** Status strip as a solid bar, then the
  one dark-glass story/prompt/input panel; Journal/Pack remain overlays.

The anti-distortion rule is unchanged and now applies per box: each
canvas has a fixed internal resolution and displays at the largest
integer scale that fits its box, letterboxed. All three views share the
engine clock's time-of-day grade and fade together on scene change
(each view runs the same fade on the same scene-change signal).

## Addendum — feedback round: one display, a glued camera, a living world

Jacob's notes on the dashboard, and what changed:

1. **Seams, not boxes.** The three viewports now sit edge-to-edge with
   hairline (2px) seams on a shared near-black ground — no borders, no
   rounded frames. Letterbox fill inside each view uses the same
   near-black the vignette fades to, so unpainted margins read as part
   of the picture. View labels shrank to small, low-contrast corner
   chips. The top half reads as ONE wide display with faint divides.
2. **The cinematic camera is glued to the player.** Its camera state is
   a single world-x that lerps onto the player's *rendered* position
   every frame (`cineCamStep`, follow point = screen centre, verified
   geometrically in the smoke pass before and after a travel). The
   orbit no longer touches the camera position at all: it is applied
   to the parallax layers (±11px backdrop sway, ∓9px foreground) and
   to a breathing zoom centred on the player's own screen position —
   the world sweeps around a player who never leaves the frame's
   focus. It still eases to a stop in combat/overlays, framed on the
   player throughout.
3. **Life.** Actor interpolation is delta-timed (same speed at any
   refresh rate; actors in transit walk the whole way). Idles gained
   variation: two-frequency breathing, head-turn look cycles for Mara
   and Derren, Mara's lantern swaying with a guttering flame and a
   flickering night light-pool. Weather and wildlife are presentation
   only: grass tufts lean in a light wind, motes/leaves drift, clouds
   cross the sky and drag soft shadows over the ground, bird flocks
   pass on a slow cycle (distant specks in first person), the quarry
   lights pulse as they drift.
4. **Danger.** The quarry dog prowls — it paces a patrol around its
   engine post, turning at each end, in all three views (the engine
   still owns where the dog lives; this is the animal moving through
   its own ground). At night in the wooded scenes, a pair of faint
   eyes fades in at the treeline, blinks, and is gone; in first person
   they are placed by bearing, visible only when the character looks
   their way. Every minute or so a far silhouette crosses the ridge
   line in the third-person views. None of it is interactable and none
   of it pretends to be: menace is weather, actors are engine.

## Addendum — graphics overhaul: the art itself

Jacob: *"Alter not just the camera but the actual graphics."* The camera
work stood; everything *drawn* was rebuilt to a higher standard, still in
`src/scene.tsx`, still shared by all three views (the first-person view
stamps come from the same sprite functions, so near things now look
genuinely good big, not just bigger).

**Art direction, committed:**

- **Warm key, cool shadow.** Every material is painted in three tones —
  base, shadow, highlight. The key light lives in the upper right and
  never moves: shadow masses sit on the left of every figure and prop,
  highlights on the right, and a 1px rim of the phase's light colour
  (sky-white by day, gold at dawn/dusk, moon-blue at night, rune-blue
  underground) finishes the lit edge of every actor.
- **Palette.** Richer and more decided than before: gold dawn
  (`#e08a54` horizon), bright noon, amber dusk, deep blue night; ground
  greens `#64914c / #4f7a3a / #7cab5c`, quarry earth
  `#97836a / #7d6c54 / #ab9878`. One bright accent is allowed per scene
  and it is the blue scarf (`#3a6ea8`, gold stripe, fringed, waving).
- **Characters** are distinct silhouettes first, details second: the
  player is a hooded traveler (cloak with front seam, satchel, belt
  knife); Mara is long dark hair, plum cloak with gold edging, and a
  lantern built as its own glowing object — iron frame, guttering
  glass, warm core; Derren is broader, wide-brim hat, grey beard, work
  strap; Bramble is a gnarled trunk under a three-mass canopy with a
  face in the branches and berries; the dog is four-legged with a trot
  cycle (diagonal pairs), a wagging tail, and a lowered, teeth-out head
  in a fight. People walk on a four-beat leg cycle with arm swing;
  every actor casts a soft ellipse shadow.
- **Environment** carries texture: ground is broad tonal patches under
  the speckle (gravel beds and two-tone stones at the quarry, tile
  seams underground, worn path on the road); the shack has plank rows,
  shingle shading, iron-hinged door and a window that glows at night;
  trees are three two-tone canopy tiers over a shaded trunk; pillars
  are strata-banded stone with a crack, capital, plinth and moss; the
  winch has rope wraps between iron bands and a hanging hook; the rune
  door is block-coursed with carved runes that wake (halo + pale blue)
  at night; the altar is tiered with a carved glyph panel.
- **Depth.** The backdrop is now three receding ridge layers with a
  haze band between the far and mid layers, matched in the first-person
  sky; light sources bloom through layered radial glows (sun, moon,
  lantern pools, the shack window, the quarry lights).

**Load-bearing anchors.** Two rects are measured by the smoke pass and
were treated as fixed points, with all new shading layered around them:
the player's cloak base (10×13, `#355c78`) and the dog's body
(15 wide, `#6e5a49`). All 167 tests pass unchanged.

**Honest note.** The art is still procedural — drawn in code, not from
hand-authored sprite sheets — but it is now *hand-tuned* procedural:
every figure and prop above is an individually composed arrangement of
tones, not a generic shape with a character's name on it. Performance
is unchanged in shape: figures are a few dozen rects each, first-person
stamps are prerendered once and cached, and nothing per-frame redraws
art that could have been baked.

## Addendum — the sim fills its space (fill-the-grey round)

Jacob: "fill up the grey space and make the visual sim a little bigger
to replace the non-visual-sim space." Three changes:

- **The zone's share grew.** `.sim-zone` is now `flex: 0 0 64%` of the
  shell (was 52%); the short-landscape override (max-height 560px,
  i.e. phones) is 56% (was 46%). The CMD panel keeps the rest — its
  story region scrolls and its input stays pinned, which is all the
  room it ever needed.
- **fitUnit grows as well as shrinks.** The fit is still: largest
  integer canvas scale that fits, then ONE uniform transform on the
  whole `.sim-unit`. That transform used to only shrink (small
  screens). It now also grows the unit to the zone's limiting axis —
  full width or full height — so on any screen with room to spare the
  displays occupy the zone instead of floating in margin. Canvases are
  still never scaled individually or fractionally. `fitUnit` returns
  `{ scale, unit }` (the old `shrink` field is the same transform,
  generalised).
- **The leftover margin is the scene, extended.** A new full-zone
  backdrop layer (`ZoneBackdrop` in scene.tsx, `.zone-backdrop` in
  CSS) sits behind the unit and paints the current scene's backdrop
  across the whole zone — same palette, same horizon fraction
  (STAGE_HORIZON / VIEW_H), sky, ridge silhouettes and ground — at
  half resolution. Whatever margin the unit's aspect leaves shows the
  world continuing, not flat near-black. Backdrop only: no actors, no
  props, nothing the engine would have to answer for.

## Addendum — a little shorter, and the frame is the game's background

Jacob, on the fill-the-grey build: "The sizing is better on the
boxes, but I need them cut vertically by just a little more, and
instead of the same color on the borders of the visual simulation I
want the background color the rest of the game has." Two changes:

- **The zone's share trimmed.** `.sim-zone` is `flex: 0 0 60%` of the
  shell (was 64% for one round; 52% before that); the short-landscape
  override is 52% (was 56%; 46% before that). A few points back to the
  CMD panel, no more — the fit invariants are untouched: integer
  canvas scales, one uniform unit transform to the zone's limiting
  axis, nothing clipped, keyboard behaviour unchanged.
- **The border is the game's background now.** `ZoneBackdrop` no
  longer paints the scene extended. It fills the whole zone flat with
  `GAME_BG` — `#07080d`, the exact value `body` carries in style.css,
  the ground the rest of the UI sits on — and the `.sim-zone`
  background is the same value, so the frame around the displays is
  one flat app-background colour. The layer itself stays (full-zone,
  behind the unit, input-transparent); only its visible output
  changed. The three displays keep their full scene rendering.

## Addendum — the clearing camera is a ground view now, for real

Jacob, on the shipped ground-camera round: *"In the clearing camera,
it's still an air view. I want ground view."* He was right, and the
measurements in `scene.tsx` said why: the horizon sat at y=96, so the
ground plane filled 174 of 270 rows (64% of the frame); the farthest
feet stood ~108px BELOW the horizon across a moat of empty textured
dirt; the ground's patches and speckle were one size spread evenly
over the whole plane — a floor seen from above; and a person rendered
~20px tall, 7% of the frame. The sprites were already upright side
elevations; the plane was the problem.

- **The horizon dropped to y=178** (`STAGE_HORIZON`). Sky and ridges
  own the top two-thirds; the ground is a 92px band at the bottom.
  Ridge crests keep their old offsets from the horizon line, so the
  far range rides in the sky and the near treeline straddles the
  horizon itself; the dawn/dusk sun sits on the horizon; the ridge
  silhouette walks the horizon line.
- **Feet land ON the horizon.** `stageFootY(z) = horizon + 8 +
  (z+12)·3.55`: the farthest ground (z=-12) stands 8px under the
  horizon, near feet reach the bottom edge. Far figures' heads, the
  shack's roof and the tree canopies now cross into the sky.
- **Figures are drawn at `STAGE_FIGURE` = 1.6**, decoupled from the
  widened world window (`WORLD_PX` stays 18): a person at the
  baseline is ~41–44px tall (~16% of the frame, was ~20px). Depth
  stays honest — `stageScale` runs 0.60 far → 1.03 near.
- **Ground texture is perspective-scaled.** Tonal patches and
  speckle shrink and fade toward the horizon instead of spreading
  plan-view over the plane; the quarry pit shading and light pools
  shrank into the band with it. Name labels ride above each figure's
  scaled head.
- The first-person view already converged feet to its horizon and
  scaled figures by depth; it is unchanged and now agrees with the
  diorama. Tests pin the new geometry (horizon fraction, ground-band
  height, far-feet gap ≤10px, baseline figure height ≥40px, a far
  figure's head above the horizon).

## Addendum — the main camera is a Valheim / Grounded follow camera

Jacob: *"I still want the main camera to look more like Valheim or
Grounded / Grounded 2."* The ground-view round fixed the plane, but
the centre display was still a wide stage with the player standing
wherever the scene put him. Now the MAIN camera (centre display
only) is a third-person follow camera in that mould:

- **Tight follow, player anchored.** The camera state lerps onto the
  player's rendered position (`mainCamStep`, rate 0.14 — snappier
  than the cinematic 0.09), and a constant hero transform
  (`MAIN_ZOOM` = 1.5 about the player's stage position, re-anchored
  to (centre, `MAIN_ANCHOR_Y` = 238)) pins the player in the
  lower-centre foreground while the world scrolls past. The player
  renders ~67px tall at the start position — about a quarter of the
  frame (the stage framing gave ~44px).
- **The world towers.** The same magnification raises everything
  around the anchor: a clearing tree's canopy apex lands ~41px above
  the on-screen horizon, the shack's roof crosses it too, and the
  rune door looms larger still — a small person in a tall world.
- **Depth and atmosphere.** A fog bank sits on the horizon in the
  main view (Valheim's mist), the ground band is graded from a breath
  of light at the horizon to the darkest ground at the viewer's feet,
  and the blurred foreground layer gains dark silhouette grass and
  foliage in the bottom corners only — Grounded's grass-against-the-
  lens framing. Pure frame-edge dressing: generic shapes, nothing
  the engine places, nothing to interact with.
- **Honest positions.** The hero transform is one uniform map of the
  stage rendering, so NPCs, creatures, corpses, labels and lantern
  light keep exactly the positions the stage projection gives them
  relative to the player; `mainProject()` is that map in closed form
  and the tests pin an NPC's offset against it. The backdrop is
  painted wider than the frame, so at a scene boundary the sky and
  ground simply continue — no void, no clamp seam. Night light pools
  are painted through the same transform so a lantern's light stays
  on its carrier.
- The cinematic view keeps its orbit, breathing zoom and follow; the
  first-person view is untouched. Only shared code paths (the stage
  projection itself) serve all three, and they did not change.

## Addendum — detail, speed and spacing (the spread-out round)

Jacob, happy with the Valheim/Grounded main camera ("this is more
what I've been looking for"), asked for three things on top of it:

- **More detailed 2D pixels.** A fourth tone (deep) joins every
  figure's palette (shadow/base/highlight → deep/shadow/base/
  highlight): people gain brows, noses, a satchel strap, boot-toe
  light, hair strands, beard shade; the dog and boar gain deep
  undersides, coat/bristle highlights, an ear fold, a nostril, a
  brow ridge. Props gain texture: wood grain and nail heads on the
  shack, shingle courses and chimney mortar, trunk grain and a
  deep canopy flank on trees, mortar lines and a chipped notch on
  pillars, block joints and a fifth rune on the door, a mortar line
  and third glyph row on the altar, rope-twist ticks and footing
  stones on the winch. Ground speckle goes 240 → 300 flecks with a
  wider dirt clod every ninth; grass tufts gain a dark blade; day
  clouds gain a shaded underside and third puff; the night sky
  gains bright stars and one sparkle cross. All accents decorate
  existing engine objects and surfaces only — no new interactables.
  First-person stamps redraw from the same sprite functions, so the
  detail reaches all three views. Per-frame cost stays trivial:
  the additions are tens of rects per sprite.
- **A faster world.** Measured against the first-person camera
  Jacob praised (gaze saccades ease at rate 11/s, facing settles
  with a ~0.13s constant): actor travel 2.4 → 4.6 units/s
  (`ACTOR_SPEED`; a 10-unit walk took >4s, now ~2.2s), the walk
  cycle 16 → 30 rad/s (`WALK_CYCLE_RATE` — the same stride length
  per unit, so legs move faster because the actor does), and the
  main follow 0.14 → 0.30/frame, settling in ~0.25s. The cinematic
  view keeps its slow 0.09 follow and drift by design, but its
  actors stride at the same world speed. Combat timing and the
  observe/telegraph contract are engine semantics — untouched.
- **Spacing — the game should feel big.** The squish was mostly
  depth: at a 3.55px-per-unit stageFootY slope, Mara (z=-7.2) and
  Bramble (z=-1.2) stood ~32px apart vertically in the main view
  while their figures are 40-67px tall. Now `WORLD_PX` 18 → 22
  (33px per unit through the main hero framing), the stageFootY
  slope is 5.0px per z-unit (7.5px in the main view; that same
  Mara↔Bramble gap is 45px), and stageScale's depth range widens
  to 0.55 far → 1.19 near so size argues distance. The honest
  price: a same-depth NPC leaves the main frame at ≈7.3 units
  from the player — most of the world is genuinely elsewhere and
  scrolls in as you travel. Talking range is far inside that
  (labels show under 3.2 units; interaction auto-approaches), so
  anyone you can speak to is someone you can see. The cinematic
  view shares the projection and spreads with it; the first-person
  pinhole projection was already honest and is unchanged.

## Textbox stretch, FP distance calibration, and a first enemy (round notes)

- **The textbox stretches out.** Jacob: "make the textbox at the
  bottom stretch out so we don't have to scroll." The CMD panel's
  760px width cap is gone — it spans the full shell width like the
  sim zone — and the sim zone gives back height for it: 60% → 54%
  of the shell (short-landscape phones 52% → 48%). The sim stays
  the bigger half; the story region gains roughly half again as
  many visible lines on desktop (about 11 → 14 at 1080p, and 2.5×
  the width) before scrolling is ever needed. Input and meta stay
  pinned; kb-open behaviour and the no-overlap invariants are
  untouched.
- **First person now agrees with the middle about distance.**
  Jacob: "the house on my first person screen looks wayyyyy
  further than the middle." Measured from the player's start, the
  shack stood 92.5px tall in the main view and 24.8px in FP (27%),
  its feet 85.5px below the main horizon against 30.8px in FP:
  FP's depth law was a true pinhole falloff (2.7 / fwd) while the
  main view's stage law barely shrinks with distance. FP's depth
  law is now CALIBRATED to the main view: `fpScale` =
  45 / (fwd + 17) tracks `mainFigureScale` within ±4% from 2 to
  14 units, and `fpGroundY` = horizon + 500 / (fwd + 1.4) tracks
  the main view's feet position within ±20% from 3 to 12 units.
  The lens (focal 100, ≈106°), the horizon, the gaze and the
  viewmodel are untouched — only how big things are and where
  their feet land changed. Regression tests pin the agreement
  across the range, not at one tuned point.
- **A first enemy, a little way down the road.** Jacob: "put an
  enemy at almost the very beginning of the game, just a little
  forward down the road — don't change any battle mechanics." A
  second feral dog — the stray dog (`road-dog`) — now ranges the
  Eastbound Track at (2.2, -3.4): ~13 paces from where the player
  steps onto the road, well before the boar's ground. It is pure
  placement through the creature data tables (`CREATURE_META`,
  `OPPONENT_STATS` — the dog's own 8 HP / 2 damage, the generic
  beast decision function, the dog's lunge range): no new moves,
  no stat changes, no combat changes. Old saves gain it through
  the same merge-by-id migration the boar used; it prowls, flees
  at the dog threshold, and stays dead exactly like the quarry
  dog, and it renders in all three views through the existing
  dog path in `collectActors`.

## Sim/story sync fix (2026-12-04)

Jacob: "the visual sim is supposed to show what is happening on
the screen [the story text]. It doesn't show it." A scenario
battery (engine state vs the renderer's own `collectActors` and a
recording-canvas draw pass) found the update path itself healthy —
App passes live React state into the views and the RAF loop reads
it through a ref — but `collectActors` discarded the fight:

- Creatures were collected at fixed home posts (DOG_POS /
  BOAR_POS / ROAD_DOG_POS) and NPCs at their schedule positions,
  and the combat block only appended an opponent that wasn't
  already listed — so during a fight the sim drew the dog standing
  at its post while the story had it lunging, being shoved and
  dying somewhere else. A killed creature's corpse also teleported
  back to its post, because creature state recorded no position.
- Combat statuses had no path to the renderer at all: the boar's
  wind-up, a surrender offer, the player's climbed perch, and even
  opponent health (a landed strike changed nothing visible).

Fixes: the current opponent's live combat record now overrides
its ambient actor entry (position, health, charging / exhausted /
off-balance, and `yielding` from the surrender offer); NPC
opponents use their combat position mid-fight (the engine only
writes it back to the schedule record when the fight ends);
`endCombat` records the death position on the creature record
(`creature.x/z`, migrated with the save) and corpses rest there;
the ambient prowl no longer applies to a fighting creature; a
yielding actor is drawn folded to its knees; a player on high
ground is drawn raised on their perch; a wound-up boar paws the
ground; and a per-frame health watch flashes any actor red with a
shake the moment its health drops, so every hit — the player's
included — visibly lands. Regression coverage: `src/sim-sync.test.tsx`
(8 tests: actor-data scenarios + a draw-level test asserting the
dog's body rect moves to the fight projection and the flash
paints). Battery before the fix: 3 of 11 scenarios matched the
story; after: 11 of 11, full suite 266.

## Animation speed ×3 + faster cinematic orbit

Jacob, on the Valheim/Grounded camera and the spread/detail round:
"we are getting closer to the right idea but again, the characters
are moving slow. The animations are slow in the cinematic and third
person. I want all animations sped up by 3 and also I want a much
faster rotating camera for the cinematic box."

One global factor, `ANIM_SPEED = 3` in scene.tsx, applied at the
timing sources so nothing drifts apart:

- Both render loops (SceneView main/cine, FirstPersonView) run on
  animation time — `(t / 1000) * ANIM_SPEED` — so every cycle read
  from that clock runs 3× faster together: prowl patrol, breathing
  idles, head-turn look cycles, lantern sway/flicker, grass sway,
  clouds, bird flocks, drifting motes, the night-eyes blink cycle,
  the ridge silhouette, quarry light pulses, the hit flash and its
  shake (the flash beat now lasts a third as long), and the scene
  fade.
- Travel constants multiplied in place: `ACTOR_SPEED` 4.6 → 13.8
  units/s, `WALK_CYCLE_RATE` 30 → 90 rad/s — the stride length per
  unit is unchanged, so actors stride faster instead of skating;
  interpolation stays delta-timed and smooth.
- Per-frame lerp rates go through `animRate(base) = 1 −
  (1 − base)^ANIM_SPEED`: main follow 0.30 → ≈0.657 effective,
  cinematic follow 0.09 → ≈0.246, FP facing settle 0.12 → ≈0.319.
  The exported base constants keep their documented values.
- The FP nervous gaze is fed animation time and dt at its step, so
  saccades ease 3× faster and dwells run a third as long. (Jacob
  previously called FP look-around "perfect"; his instruction this
  round was ALL animations ×3, so the gaze is in — it is the same
  single dial if he wants it back separately.)
- NOT sped up: engine turn logic, the world clock / day-night
  length, autosave — gameplay semantics, not animation.

The cinematic orbit gets its own boost on top: the phase advance
is `CINE_ORBIT_RATE (0.0021) × ANIM_SPEED × CINE_ORBIT_BOOST (3)`
— nine times the old rate. One full sway of the parallax layers
and breathing zoom took ~50s; it now takes ~5.5s. The orbit still
never enters the camera position: the follow keeps the player on
the anchor and the world rotates around them.

Tests: 270 passing (266 + 4 new pinning the factor, the travelled
constants, animRate convergence, and the orbit period). Assertions
updated where rates genuinely changed: `ACTOR_SPEED` 4.6 → 13.8
and the `mainCamStep` expectation (now the ×3-effective rate).
