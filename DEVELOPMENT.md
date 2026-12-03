# Development Guide

This file is the durable handoff point for ongoing work on Wayward World. Update it whenever architecture, priorities, or project status materially changes.

## Source of truth

- **Code and decisions:** this GitHub repository, branch `main`.
- **Live build:** Vercel production deployment connected to `main`.
- **Plan:** [ROADMAP.md](./ROADMAP.md).
- **Continuous integration:** GitHub Actions runs the engine tests and production build on pushes to `main` and pull requests.
- **Current project state:** the sections below and the latest commit history.

## Product principles

1. **A living world, not a branching dialogue tree.** The simulation owns time, location, entities, capabilities, and consequences.
2. **Player-authored intent.** The player describes what they attempt; they are not restricted to four canned actions.
3. **Rules before narration.** Resolve the action against authoritative state first. Narration must never silently grant impossible abilities, items, knowledge, or outcomes.
4. **Continuity matters.** NPCs remember, schedules advance, events have causes, and saves preserve the world.
5. **Direction without rails.** Use character motivations, local opportunities, rumors, commitments, and world events to give the player reasons to act without forcing one main quest.
6. **Player-owned perspective.** Keep one large primary viewport and two live picture-in-picture previews. The player chooses when to swap views; never auto-cycle or steal control.
7. **Visual identity.** Actual 3D geometry with low-poly forms and a deliberately pixelated, retro presentation. Avoid replacing the world with a flat illustration or a text-only interface.

## Technical baseline

- Vite + React + TypeScript
- Three.js for the 3D scene
- Vercel for production hosting
- GitHub repository: `madisondesignprojects-ship-it/Choices-game`
- Production branch: `main`

Keep game rules and state transitions out of React presentation components. Prefer small, testable engine modules with explicit inputs and outputs. Keep secrets and AI provider credentials on the server; never put private keys in browser code or committed files.

## Working loop

For each development increment:

1. Read the current implementation and this guide before changing code.
2. Choose one coherent, testable slice from the roadmap.
3. Implement it without breaking the established product principles.
4. Run `npm run build` and add/update tests for engine behavior where practical.
5. Review the diff for regressions, unsafe secret handling, and mobile usability.
6. Commit to GitHub with a descriptive message.
7. Verify the Vercel deployment reaches `READY`; do not call a build successful before checking.
8. Update this guide and the roadmap with what changed and what is next.

Prefer small commits that leave the project deployable. Do not claim a feature is complete merely because its UI exists; verify the underlying behavior.

## Current state (2026-12-02)

- [x] Three.js scene foundation committed.
- [x] Third-person, first-person, and cinematic orbit cameras render simultaneously from the same 3D scene.
- [x] Keep one large primary viewport with two selectable picture-in-picture previews.
- [x] Persist the player's preferred primary camera across browser sessions.
- [x] Render the two preview views at lower resolution and a reduced frame rate.
- [x] Start / character setup flow and free-text scenario input exist.
- [x] Basic rule-based scenario resolver exists.
- [x] Browser-local save/continue exists, including version-2/version-3 migration, version-4 saves, autosave, and character motivation.
- [x] Player movement persists in the save.
- [x] Field journal records accepted actions, optional leads, and player commitments.
- [x] Recent world events are stored and shown separately from player journal entries.
- [x] NPC schedule changes and major clues generate causal world events.
- [x] The first optional story loop is playable: Mara's lead → Old Quarry → recover Tomas's scarf → return it to Mara.
- [x] The quarry also contains a proximity-gated strange-light discovery and a persistent blue glass fragment.
- [x] The quarry has its own 3D environment and a visible, proximity-gated clue.
- [x] World time advances while playing and catches up after the player returns.
- [x] Natural-language movement attempts can approach named world entities.
- [x] Action-based world clock advances time and days.
- [x] Real-time world clock advances while playing and catches up after offline time.
- [x] Day/night/twilight changes the 3D lighting and fog without rebuilding the scene.
- [x] Bush/shack interactions enforce proximity.
- [x] Mara Venn and Derren Holt exist as persistent NPCs with data-driven daily schedules, position changes, energy needs, trust, conversation memories, branching dialogue, and optional story leads.
- [x] NPC schedules use shared schedule data rather than hardcoded character-specific time branches.
- [x] Low-energy NPCs can interrupt their routine to rest and recover.
- [x] NPC-to-NPC relationships can change through information learned during player-mediated conversations.
- [x] NPC position is reflected in the 3D scene without rebuilding the renderer.
- [x] Derren's quarry schedule, dialogue, winch guidance, and lower-passage clues are persisted.
- [x] NPCs belong to factions; player actions change persistent faction reputation.
- [x] NPC trust controls information sharing; threats and apologies have persistent consequences.
- [x] The quarry winch opens a distinct lower-passage scene where the player can find Tomas's message.
- [x] The blue glass fragment unlocks a rune door to a crystal-lit deep chamber containing an ancient tablet.
- [x] Production deployment for commit `1e1dc370c7b886cd6ba0c1f6c1e8ac72dd64ed2a` reached Vercel `READY`.
- [ ] Verify the deployed experience in desktop and mobile browsers.
- [x] Add automated tests for world-state transitions and scenario resolution.
- [x] Add player movement, touch controls, and proximity-gated interactions.
- [ ] Replace the prototype's loose state shape with a fully versioned, serializable world model (legacy-save migration now exists).
- [x] Add a typed natural-language intent layer that remains separate from deterministic outcome validation.
- [ ] Add a server-side AI interpreter and separate post-validation narration stage.

## Definition of done

A feature is done when:
- It works in the running game, not just in a mockup.
- Its rules are enforced by the engine, not only described in text.
- State changes persist when they should.
- It handles invalid input and edge cases.
- It builds successfully and the deployed version is verified.
- The roadmap and relevant docs reflect the new reality.


## Deployment handoff (2026-12-03)

- Current source version: `0.7.1`.
- Latest verified GitHub Actions build: commit `acfaff7a8e256f4713a69401da49aeb4962313c9`; 32 engine tests passed and the production build completed.
- Latest ready Vercel production deployment: commit `2259fe9e7a8eeca63de23b79ba43f0a3a862a2df`, alias `https://choices-game-mdp-solo.vercel.app`.
- Newer commits are committed to `main) and CI-verified, but the Vercel deployment API temporarily rejected additional manual deployments due to its daily deployment limit. Recheck deployment availability after the limit window resets; do not roll back source to match the older live deployment.


## Natural-language intent foundation (2026-12-03)

- Source version: `0.7.0`.
- Added `src/intent.ts` with a typed intent contract: action, target, method, manner, constraints, confidence, and clarification requirement.
- Added a deterministic baseline interpreter and focused tests in `src/intent.test.ts`.
- Integrated clarification for recognized but underspecified actions. Existing world-state rules remain authoritative.
- This is not yet an LLM-powered interpreter. The next implementation step is a server-side, schema-constrained interpretation endpoint; model output must never directly mutate world state or narrate unvalidated success.


## Player-owned camera system (2026-12-03)

- The primary camera defaults to third-person and remains stable until the player changes it.
- First-person and cinematic orbit render simultaneously in two picture-in-picture windows.
- Selecting either preview promotes it to the primary viewport; the other two perspectives become previews.
- Camera preference is stored in browser local storage and restored on later sessions.
- Preview renderers use 240×135 internal resolution and render at a reduced cadence; the main view remains 480×270 internally.
- No timer or automatic camera cycling remains.

## Autonomous NPC foundation (2026-12-03)

- NPC daily routines are represented as per-character schedule data and resolved by a shared simulation function.
- Mara and Derren track energy; low energy can override their normal routine with a scheduled rest activity.
- NPC goal progress advances only on simulation-hour ticks when their current activity supports their goal.
- NPCs maintain relationship values and memories about other residents. The player can carry information between Mara and Derren, changing their relationship.
- NPC activity, goals, mood, and energy are visible in the resident panel.
- Save migration merges these new fields with defaults for older saves.


## World-registry intent targeting (2026-12-03)

- The intent interpreter now resolves names and aliases against the current world's entity registry.
- NPC first names, last names, role names, and known aliases can identify an entity without expanding a static keyword list.
- Scene objects are represented in the same registry with stable IDs and coordinates.
- Movement resolution uses the resolved entity ID, while the engine still checks scene, proximity, inventory, capabilities, and world-state rules.
- Automated coverage verifies unfamiliar NPC descriptions resolve to the correct registered entity.
