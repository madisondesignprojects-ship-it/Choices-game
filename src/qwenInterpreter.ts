import type { GameState } from './engine'

const OLLAMA_CHAT_URL = 'http://127.0.0.1:11434/api/chat'
const MODEL = 'qwen3.5:4b'

type Interpretation = {
  command: string
  confidence: number
  needsClarification: boolean
}

const responseSchema = {
  type: 'object',
  properties: {
    command: { type: 'string' },
    confidence: { type: 'number' },
    needsClarification: { type: 'boolean' },
  },
  required: ['command', 'confidence', 'needsClarification'],
  additionalProperties: false,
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
 * Uses a locally running Ollama instance to translate a player's wording
 * into a clearer command for the deterministic scenario resolver.
 * The model never receives permission to mutate game state or decide outcomes.
 * Returns null when Ollama is unavailable or the interpretation is uncertain.
 */
export async function interpretWithQwen(raw: string, world: GameState): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)

  try {
    const response = await fetch(OLLAMA_CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        think: false,
        format: responseSchema,
        options: { temperature: 0.1, num_predict: 180 },
        messages: [
          {
            role: 'system',
            content: [
              'You are the command-language interpreter for Wayward World, a deterministic fantasy RPG.',
              'Translate the player\'s wording into one clear command that the existing game engine can understand.',
              'Correct spelling, typos, grammar, shorthand, speech-to-text errors, and indirect phrasing.',
              'Preserve the player\'s actual intent. Do not add actions, targets, items, motives, or outcomes they did not request.',
              'Use only characters, creatures, and objects present in the supplied game context. Prefer their exact displayed names.',
              'Keep a compound command only when the player clearly requested multiple actions.',
              'Use direct game verbs when possible: walk, move, run, sneak, approach, follow, talk, ask, threaten, inspect, look at, take, grab, give, use, open, unlock, pull, push, attack, stab, strike, defend, block, parry, dodge, cast, heal, rest, sleep, wait, travel, or leave.',
              'Do not narrate what happens. Do not claim an action succeeds. The game engine decides whether it is possible.',
              'If the intent or target is genuinely ambiguous, return an empty command and set needsClarification to true.',
              'Return only the requested JSON object.',
            ].join(' '),
          },
          {
            role: 'user',
            content: JSON.stringify({
              playerCommand: raw,
              currentGameContext: gameContext(world),
            }),
          },
        ],
      }),
    })

    if (!response.ok) return null
    const payload = await response.json() as { message?: { content?: string } }
    if (!payload.message?.content) return null

    const parsed = JSON.parse(payload.message.content) as Partial<Interpretation>
    if (parsed.needsClarification || typeof parsed.command !== 'string') return null
    const command = parsed.command.trim()
    const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0
    if (!command || command.length > 320 || confidence < 0.65) return null
    return command
  } catch {
    // Ollama is optional. Network, CORS, timeout, and model errors all fall
    // through to the existing deterministic parser without blocking play.
    return null
  } finally {
    clearTimeout(timeout)
  }
}
