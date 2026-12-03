# Wayward World

A persistent, player-directed 3D fantasy RPG prototype. The intended experience combines low-poly 3D environments, a pixelated retro presentation, and free-form player-authored scenarios inside a world governed by consistent rules.

## Play / preview

- Production preview: https://choices-game-mdp-solo.vercel.app
- GitHub repository: https://github.com/madisondesignprojects-ship-it/Choices-game

## Current build

The current prototype has a Three.js 3D clearing, a player character, a shack, trees, a strange bush, and three automatically rotating camera perspectives:

1. Third-person follow
2. First-person
3. Cinematic orbit

The interface includes a start flow, character backgrounds, free-text scenario input, basic rule-based scenario resolution, and browser-local save/continue.

This is an early prototype. The world is not yet a fully simulated persistent sandbox, and the current scenario resolver is a small deterministic ruleset rather than an AI narrator.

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
