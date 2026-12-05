# Wayward World

A persistent, player-directed fantasy RPG prototype built around a **2.5D / HD-2D presentation**: illustrated pixel-art planes, layered depth, selective 3D geometry and lighting, and a world simulation that remains spatial.

## Play

- GitHub Pages: https://madisondesignprojects-ship-it.github.io/Choices-game/
- Vercel preview: https://choices-game-mdp-solo.vercel.app
- GitHub repository: https://github.com/madisondesignprojects-ship-it/Choices-game

## Current prototype

The current build includes:

- A low-resolution orthographic world view with pixel-art character and environment sprites, layered scenery, and selective 3D elements for depth and light.
- A desktop-first game layout with a start flow, character backgrounds, motivations, and personal keepsakes.
- Player movement, proximity-based conversations, and free-text scenario input.
- A deterministic rules engine that validates actions against skills, inventory, distance, flags, and world state.
- Hosted Qwen command interpretation for typo-tolerant natural-language input; players do not need a local model or AI installation.
- NPC schedules, goals, needs, memories, relationships, and faction standing.
- A connected story thread involving Mara, Derren, Tomas, the Old Quarry, the lower passage, and the hidden chamber.
- A field journal, world-event log, autosave, offline time catch-up, and day/night lighting.
- Three live camera perspectives: third-person, first-person, and cinematic orbit. The player chooses which perspective occupies the main view; the other two remain selectable picture-in-picture previews. The preferred main camera is saved.

This is an early prototype, not a finished HD-2D art production or a fully simulated open world. The scenario resolver is a deterministic ruleset, not an AI narrator. The simulation—not a language model—remains authoritative over outcomes.

## Art direction

The intended look is closer to a hand-authored SNES/HD-2D RPG diorama than a conventional low-poly game with a pixel filter. Pixel clusters, limited palettes, readable silhouettes, layered backgrounds, and selective 3D depth are the target. The current sprites are procedural prototype art and still need a substantial dedicated art pass.

## Controls and platform

The game is designed for desktop play. Use WASD or the arrow keys to move. Interact through the scenario prompt and the available in-world conversation controls. Mobile browsers are not a supported play target yet.

## Development

- Install dependencies: `npm install`
- Start locally: `npm run dev`
- Run tests and production build: `npm run build`

GitHub Actions runs the test/type-check/build pipeline on pushes to `main`, and publishes the production build to GitHub Pages.

See [DEVELOPMENT.md](./DEVELOPMENT.md) for working agreements, [ROADMAP.md](./ROADMAP.md) for the current development sequence, and [the hosted Qwen setup guide](./docs/qwen-hosted-setup.md) to deploy the shared command interpreter.
