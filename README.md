# Wayward World

A persistent, player-directed 3D fantasy RPG prototype. The intended experience combines low-poly 3D environments, a pixelated retro presentation, and free-form player-authored scenarios inside a world governed by consistent rules.

## Play / preview

- Production preview: https://choices-game-mdp-solo.vercel.app
- GitHub repository: https://github.com/madisondesignprojects-ship-it/Choices-game

## Current build

The current prototype has a Three.js 3D world with a clearing, an eastbound track, and the Old Quarry; a controllable player; a sentient shrub; a scheduled traveler; a persistent story lead; a collectible clue; and three automatically rotating camera perspectives:

1. Third-person follow
2. First-person
3. Cinematic orbit

The interface includes a start flow with character motivations and inspectable keepsakes, free-text scenario input, rule-based action validation, keyboard and touch movement, proximity-gated conversations, a field journal, faction reputation, world-event log, autosave, offline time catch-up, and a live day/night lighting cycle. The first optional story arc follows Mara's lead to the Old Quarry, recovers Tomas's blue scarf, and returns it to Mara. Derren can explain how to open the lower passage, where a message from Tomas reveals that he continued deeper. The blue glass fragment can unlock a rune door to a hidden chamber and an ancient map.

This is an early prototype. The world is not yet a fully simulated persistent sandbox, and the current scenario resolver is a small deterministic ruleset rather than an AI narrator.

## Continuous integration

GitHub Actions runs `npm run build` on pushes to `main` and pull requests. This runs the engine tests, TypeScript checks, and Vite production build.

## Run locally

```bash
npm install
npm run dev
```

Create a production build:

```bash
npm run build
```

## Project direction

Wayward World is built around one principle: **the player creates the story, but the world decides what is actually possible.**

- The world continues to exist beyond the player's immediate actions.
- NPCs have identities, memories, needs, relationships, and independent goals.
- Time, travel, resources, injuries, factions, and events follow consistent rules.
- Players describe intentions in natural language instead of choosing from a fixed menu.
- The game resolves actions against world state before narrating their outcomes.
- Story direction emerges from personal motivations, local problems, and larger world events—not a mandatory quest chain.

## Development

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the working agreements and [ROADMAP.md](./ROADMAP.md) for the current sequence of milestones.
