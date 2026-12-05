import type { GameState } from './engine'

// Set by the GitHub Pages build from the repository variable
// WAYWARD_COMMAND_API_URL. The URL is public; no provider secret belongs here.
const COMMAND_API_URL = (import.meta as ImportMeta & {
  env?: Record<string, string | undefined>
}).env?.VITE_COMMAND_API_URL?.replace(/\/$/, '') ?? ''

type Interpretation = {
  command: string
  confidence: number
  needsClarification: boolean
}

function gameContext(world: GameState) {
  return {
    scene: world.scene,
    time: world.time,
    player: {
      name: world.player.name,
      background: world.player.background,
      inventory: world.player.inventory,
      position: { x: world.player.x, z: world.player.z },
    },
    characters: (world.npcs ?? []).map(npc => ({
      id: npc.id,
      name: npc.name,
      activity: npc.activity,
    })),
    creatures: (world.creatures ?? []).map(creature => ({
      id: creature.id,
      name: creature.id === 'quarry-dog' ? 'feral dog' : creature.id === 'track-boar' ? 'territorial boar' : creature.id === 'road-dog' ? 'stray dog' : creature.id.replace(/-/g, ' '),
      alive: creature.alive,
      health: creature.health,
    })),
    knownWorldObjects: [
      'the broken shack', 'the winch', 'the old quarry', 'the blue scarf',
      'the strange light', 'the lower passage', 'the rune door', 'the altar',
    ],
    combat: world.combat ? {
      active: true,
      round: world.combat.round,
      opponents: world.combat.opponents.map(opponent => ({
        id: opponent.id,
        name: opponent.name,
        health: opponent.health,
      })),
    } : { active: false },
  }
}

/**
 * Sends rejected wording to Wayward World's hosted Qwen service.
 * The service only returns a normalized command. The local deterministic
 * resolver still validates and executes every action.
 */
export async function interpretWithQwen(raw: string, world: GameState): Promise<string | null> {
  if (!COMMAND_API_URL || raw.length > 320) return null

  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 15000)

  try {
    const response = await fetch(`${COMMAND_API_URL}/interpret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        command: raw,
        context: gameContext(world),
      }),
    })

    if (!response.ok) return null
    const parsed = await response.json() as Partial<Interpretation>
    if (parsed.needsClarification || typeof parsed.command !== 'string') return null

    const command = parsed.command.trim()
    const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0
    if (!command || command.length > 320 || confidence < 0.65) return null
    return command
  } catch {
    // The game remains playable if the hosted AI is offline or unreachable.
    return null
  } finally {
    window.clearTimeout(timeout)
  }
}
