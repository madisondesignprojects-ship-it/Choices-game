# Wayward World Roadmap

This is a living plan, not a promise that every feature ships in one release. Priorities may change as the prototype is tested, but preserve the core vision.

## Now — Milestone 0: make the prototype dependable

- [ ] Open and test the production deployment on desktop and mobile.
- [ ] Fix any build/runtime issues found during hands-on testing.
- [ ] Add engine tests for character creation, valid actions, rejected actions, inventory, health, and time.
- [x] Refactor Three.js lifecycle so camera changes do not rebuild the scene.
- [ ] Make the pixelated render scale cleanly with the viewport.
- [ ] Add reliable resize and WebGL cleanup handling.

**Exit condition:** a stable, responsive prototype with a repeatable build and tested core rules.

## Next — Milestone 1: inhabiting the world

- [ ] Player movement (keyboard/controller-ready architecture).
- [x] One large player-controlled camera with two live selectable picture-in-picture perspectives.
- [x] Save and restore the preferred main camera.
- [ ] Collision boundaries and basic terrain navigation.
- [ ] Interactable objects and NPCs with clear proximity/interaction feedback.
- [x] World clock advances according to action duration.
- [x] Migrate earlier local saves to the current state shape (formal versioning still needed).

**Exit condition:** the player can move through the scene, approach things, interact, and resume a coherent saved game.

## Milestone 2: a world that lives without the player

- [ ] Explicit world model: regions, locations, entities, factions, resources, and events.
- [ ] NPC profiles: personality traits, needs, skills, relationships, memories, and goals.
- [ ] Schedules and activity selection based on time, location, needs, and current events.
- [ ] Deterministic simulation ticks so the same state and inputs produce reproducible outcomes.
- [ ] Events with causes and consequences: trade, conflict, travel, weather, scarcity, rumors.
- [ ] Simulate distant locations efficiently rather than rendering every entity.

**Exit condition:** NPCs and factions continue pursuing goals and the world changes for understandable reasons while the player is elsewhere.

## Milestone 3: free-form story interaction

- [ ] Parse player text into structured intent: actor, action, target, method, and constraints.
- [ ] Validate intent against skills, inventory, distance, time, world rules, and entity state.
- [ ] Separate deterministic resolution from descriptive narration.
- [ ] Explain failed attempts in-world and suggest plausible alternatives without turning everything into buttons.
- [ ] Add an optional server-side AI narration/interpretation layer with strict schemas and no client-exposed secrets.
- [ ] Keep a deterministic fallback so the game remains playable without an AI service.

**Exit condition:** players can describe varied actions naturally, and narration never overrides authoritative game state.

## Milestone 4: meaningful direction and persistence

- [ ] Personal motivations selected during character creation.
- [ ] Local opportunities and problems that react to the player.
- [ ] Rumors, leads, and commitments tracked in a journal.
- [ ] NPC memory and relationship consequences.
- [ ] Faction reputation and evolving regional conditions.
- [ ] Save/load the complete world state, not only the player.

**Exit condition:** players have reasons to care and long-running consequences without a forced main quest.

## Later — Milestone 5: breadth and polish

- [ ] More regions, settlements, interiors, and environmental variety.
- [ ] Combat, stealth, crafting, gathering, trade, and survival systems.
- [ ] Faction diplomacy, conflict, migration, and emergent regional stories.
- [ ] Better character models, animation, lighting, sound, and music.
- [ ] Performance profiling and accessibility options.
- [ ] Controller and touch controls.

## Non-goals / guardrails

- Do not turn the core experience into a fixed four-choice adventure.
- Do not fake 3D with a flat scene or give three equal viewports; keep one dominant view with two small selectable previews.
- Do not let a language model invent inventory, skills, world facts, or successful outcomes.
- Do not build a giant feature list before movement, simulation, and persistence are reliable.


## Current implementation notes (2026-12-02)

- Movement is discrete: WASD/arrow keys or the on-screen directional pad.
- The player position is part of saved world state.
- Camera perspective changes no longer rebuild the Three.js scene.
- Camera follow and first-person aim respect the player's facing direction.
- The field journal records accepted player actions.
- Speaking to the bush and inspecting the shack require physical proximity.
- Accepted actions advance an in-world clock; resting and travel consume more time than ordinary actions.
- The production build now runs Vitest before TypeScript and Vite compilation.


## NPC simulation slice (2026-12-02)

- [x] Add Mara Venn as a persistent world resident with a goal, mood, trust, and memory.
- [x] Give Mara a time-of-day schedule that moves her between roadside locations.
- [x] Render her as a 3D traveler with a lantern in the shared world scene.
- [x] Require proximity before the player can speak with her.
- [x] Record conversations in her memory and increase trust.
- [x] Add automated tests for NPC proximity, schedule, and movement.

Next simulation work: multiple NPCs, causal events, relationships between NPCs, and off-screen simulation that remains consistent when the player is elsewhere.


## Emergent character story slice (2026-12-02)

- [x] Mara's location changes with the in-world time of day.
- [x] Her schedule affects both her activity and her physical position in the 3D scene.
- [x] Her conversations require proximity and persist trust and memories.
- [x] Dialogue branches based on player intent: ask about her brother, offer help, or threaten her.
- [x] An optional lead and commitment appear in the field journal.
- [x] Automated tests cover the NPC conversation and lead flow.

The next narrative milestone is generalizing this from one hand-authored NPC to reusable data-driven NPCs and world events.


## World events and persistence slice (2026-12-02)

- [x] Add a bounded, persistent world-event log.
- [x] Record schedule changes as NPCs move through their day.
- [x] Record meaningful discoveries and commitments as world events.
- [x] Show recent world activity separately from the player's field journal.
- [x] Add natural-language movement attempts such as sneaking toward a named NPC.
- [x] Upgrade saves to version 3 while preserving version 2 saves.
- [x] Autosave after world-state changes and movement.


## First playable story loop (2026-12-02)

- [x] Give the player a real destination: the Old Quarry.
- [x] Build a distinct 3D quarry scene with broken pillars, quarry walls, drifting lights, and a blue scarf clue.
- [x] Let the player travel there after hearing Mara's lead.
- [x] Require the player to approach the scarf before inspecting and collecting it.
- [x] Let the player return the scarf to Mara and persist the relationship/quest outcome.
- [x] Track discovery, return, and related world events in saves and the journal.
- [x] Keep world time advancing while the game is open and catch up elapsed time on return (capped at seven in-game days per load).


## Character identity slice (2026-12-02)

- [x] Add a personal motivation during character creation.
- [x] Persist the motivation in world saves and display it in the player status strip.
- [x] Preserve compatibility with older saves that do not contain a motivation.
- [x] Add an engine test for motivation persistence.


## Time-of-day presentation (2026-12-02)

- [x] Drive 3D ambient, directional, sky, and fog lighting from the world clock.
- [x] Distinguish daylight, twilight, and night visually.
- [x] Keep lighting updates live without rebuilding the Three.js scene.


## Quarry discovery extension (2026-12-02)

- [x] Add visible, drifting strange-light orbs between the quarry pillars.
- [x] Require proximity before studying a light.
- [x] Turn the light into a persistent blue glass fragment.
- [x] Record the discovery in the world-event log and field journal.
- [x] Add automated coverage for the proximity and reward rules.


## Personal keepsakes (2026-12-02)

- [x] Give each non-default motivation a unique starting keepsake.
- [x] Make keepsakes inspectable through free-text actions.
- [x] Record keepsake discoveries in the world-event log.
- [x] Cover all motivation-to-keepsake combinations with automated tests.


## Second independent resident (2026-12-02)

- [x] Add Derren Holt, the quarry keeper, with his own goal, mood, trust, memories, and daily schedule.
- [x] Move Derren between the quarry entrance, stone checks, and watch hut as time advances.
- [x] Render Derren as a distinct 3D character in the quarry.
- [x] Add proximity-gated dialogue with clues about Tomas, the lights, and the lower passage.
- [x] Add an optional commitment to help repair the quarry winch.
- [x] Update save migration and tests for three persistent NPCs.


## Lower-passage story continuation (2026-12-02)

- [x] Derren explains how the quarry winch opens the lower passage.
- [x] Require knowledge and proximity before repairing the winch.
- [x] Add a physical 3D winch to the quarry.
- [x] Open a distinct, crystal-lit lower-passage 3D environment.
- [x] Add a proximity-gated message from Tomas that confirms he survived the first passage.
- [x] Track the winch objective, passage access, and Tomas's message in the journal.
- [x] Add automated tests for the repair, descent, and discovery sequence.


## Deep-chamber discovery (2026-12-02)

- [x] Add a sealed rune door at the end of the lower passage.
- [x] Require the blue glass fragment from the quarry light to unlock it.
- [x] Build a distinct underground chamber with a crystal-lit altar.
- [x] Add an ancient tablet that reveals a wider underground network.
- [x] Persist the door state, tablet, and discoveries in the journal and world events.
- [x] Test the key, door, transition, and tablet rules.


## Faction reputation (2026-12-02)

- [x] Add Roadfolk, Quarry Keepers, and Keepers of the Old Road.
- [x] Associate each persistent NPC with a faction.
- [x] Change reputation when the player helps or threatens faction members.
- [x] Persist reputation and migrate older saves with default factions.
- [x] Display faction standings in the game interface.
- [x] Add automated tests for reputation changes and save migration.


## Relationship consequences (2026-12-02)

- [x] Make NPC trust affect whether they share information.
- [x] Threats damage individual trust and faction reputation.
- [x] Allow apologies to repair trust after hostile actions.
- [x] Add automated tests for trust-gated dialogue.


## Natural-language intent foundation (2026-12-03)

- [x] Add a reusable, typed player-intent representation (action, target, method, manner, constraints, confidence).
- [x] Add a deterministic baseline interpreter for common free-form action language.
- [x] Keep interpretation separate from world-state mutation and outcome validation.
- [x] Connect unresolved/underspecified actions to contextual clarification instead of generic failure.
- [x] Add focused automated tests for intent extraction and clarification.
- [ ] Expand target resolution from a small known-entity vocabulary to world-registry-driven entities.
- [ ] Add a server-side language-model interpreter that returns schema-validated intent only.
- [ ] Pass interpreted intent through deterministic engine validation; retain deterministic fallback when AI is unavailable.
- [ ] Add narration as a separate output stage that receives only validated outcomes.

Next: generalize NPC goal pursuit and event reactions, then connect the optional server-side interpreter and narration layer without giving either authority over game state.


## Player-owned three-view camera (2026-12-03)

- [x] Keep third-person as the default large primary viewport.
- [x] Render first-person and cinematic orbit simultaneously in two small picture-in-picture windows.
- [x] Let the player tap/click either preview to promote it to the main view.
- [x] Remove automatic camera cycling and countdowns.
- [x] Persist the chosen main camera across sessions.
- [x] Render preview cameras at lower internal resolution and reduced frame rate.

## Autonomous NPC simulation foundation (2026-12-03)

- [x] Move daily routines into per-NPC schedule data resolved by one shared simulation function.
- [x] Add persistent energy needs to Mara and Derren.
- [x] Allow low-energy NPCs to break routine and recover through rest.
- [x] Track progress toward an NPC's stated goal during goal-aligned activities.
- [x] Add persistent NPC-to-NPC relationship values and memories.
- [x] Let player-mediated information change relationships between Mara and Derren.
- [x] Display NPC mood, activity, goal, and energy in the resident panel.
- [ ] Add needs beyond energy (safety, social contact, resources) with consequences in the simulation.
- [ ] Let NPCs choose among competing goals based on needs, relationships, and current events.
- [ ] Add NPC-to-NPC encounters and world events that arise without player involvement.


## World-registry intent targeting (2026-12-03)

- [x] Resolve NPC names, aliases, and role descriptions against live world entities.
- [x] Give world entities stable IDs so intent interpretation does not depend on brittle display-name matching.
- [x] Resolve movement targets from the world registry rather than a hardcoded target ternary.
- [x] Keep action success, proximity, location, inventory, and capability checks in the deterministic engine.
- [x] Add tests for unfamiliar NPC descriptions and entity aliases.
- [ ] Add scene-aware target disambiguation for ambiguous words such as "door", "keeper", or "light".


## Pixel-diorama presentation pass (2026-12-03)

- [x] Replace the perspective-led camera setup with an orthographic composition.
- [x] Move primary environmental silhouettes to hand-authored pixel-art sprite planes.
- [x] Retain selective 3D geometry for crystals, light, and spatial depth.
- [x] Add a dedicated pixel-art title scene and improve the illustrated outdoor landmarks.
- [ ] Replace procedural prototype sprites with a cohesive, professionally authored asset set.
- [ ] Add stronger foreground/midground/background staging and location-specific environmental storytelling.
- [ ] Validate the published build visually at desktop resolutions and tune composition against the agreed HD-2D reference.

**Status:** the renderer direction has changed, but the visual overhaul is still in progress. Passing CI confirms the code builds; it does not certify the art direction as finished.
