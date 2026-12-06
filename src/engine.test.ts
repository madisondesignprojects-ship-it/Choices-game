import { describe, expect, it } from 'vitest'
import { advanceWorldTime, createWorld, hearRumor, migrateWorldState, resolveScenario, resolveRumor, RUMOR_CATALOG } from './engine'

describe('Wayward World engine', () => {
  it('creates a wanderer with a valid starting kit and position', () => {
    const world = createWorld('  Rowan  ', 'Wanderer')
    expect(world.player.name).toBe('Rowan')
    expect(world.player.inventory).toContain('hunting knife')
    expect(world.player.x).toBe(0)
    expect(world.player.z).toBe(3)
    expect(world.day).toBe(1)
  })

  it('uses the intent interpreter to clarify an underspecified use action', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I use', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/clearer target or detail/i)
    expect(result.state.player.inventory).toEqual(world.player.inventory)
  })

  it('migrates older saves that lack position, NPC, event, and motivation fields', () => {
    const migrated = migrateWorldState({ player: { name: 'Ada', background: 'Soldier' } })
    expect(migrated.player.name).toBe('Ada')
    expect(migrated.player.motivation).toBe('Find my own path')
    expect(migrated.player.x).toBe(0)
    expect(migrated.player.z).toBe(3)
    expect(migrated.npcs).toHaveLength(3)
    expect(migrated.events).toEqual([])
    expect(migrated.history).toEqual([])
  })

  it('adds new default NPCs when migrating a previous version-3 save', () => {
    const oldWorld = createWorld('Ada', 'Wanderer')
    oldWorld.npcs = oldWorld.npcs.filter(npc => npc.id !== 'derren-holt')
    oldWorld.npcs[0].memories.push('A memory from the older save.')
    const migrated = migrateWorldState({ player: oldWorld.player, npcs: oldWorld.npcs })
    expect(migrated.npcs).toHaveLength(3)
    expect(migrated.npcs.find(npc => npc.id === 'mara-venn')?.memories).toContain('A memory from the older save.')
    expect(migrated.npcs.some(npc => npc.id === 'derren-holt')).toBe(true)
  })

  it('renames the blue glass fragment to orange in a migrated save — item and journal alike', () => {
    /* The motif changed colour (Jacob: the blue lights and shards
     * are a pretty orange now). A save written before the change
     * may be carrying the shard under its old name and its journal
     * may hold the old Discovery entry; the door checks the pack
     * for the orange name, so the migration renames both. */
    const oldWorld = createWorld('Ada', 'Wanderer')
    oldWorld.player.inventory.push('blue glass fragment')
    oldWorld.journal.push({ id: 'discovery-blue-glass', category: 'discovery', title: 'BLUE GLASS', text: 'You carry a humming blue fragment taken from the quarry lights.', status: 'confirmed', day: 1, time: '18:00' })
    const migrated = migrateWorldState({ player: oldWorld.player, journal: oldWorld.journal })
    expect(migrated.player.inventory).toContain('orange glass fragment')
    expect(migrated.player.inventory).not.toContain('blue glass fragment')
    const entry = migrated.journal.find(item => item.id === 'discovery-orange-glass')
    expect(entry?.title).toBe('ORANGE GLASS')
    expect(entry?.text).toContain('humming orange fragment')
  })

  it('preserves faction standings and adds new factions during save migration', () => {
    const oldWorld = createWorld('Ada', 'Wanderer')
    const migrated = migrateWorldState({ player: oldWorld.player })
    expect(migrated.factions).toHaveLength(3)
    expect(migrated.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(0)
    expect(migrated.npcs.find(npc => npc.id === 'mara-venn')?.factionId).toBe('roadfolk')
  })

  it('changes faction reputation when the player helps Mara', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const result = resolveScenario('I offer to help Mara find her brother', world)
    expect(result.accepted).toBe(true)
    expect(result.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(1)
  })

  it('changes faction reputation when the player helps Derren', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = -4
    world.player.z = -3.2
    const result = resolveScenario('I offer to help Derren', world)
    expect(result.accepted).toBe(true)
    expect(result.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(1)
  })

  it('stores the character motivation as part of the world state', () => {
    const world = createWorld('Rowan', 'Wanderer', 'Find someone I lost')
    expect(world.player.motivation).toBe('Find someone I lost')
  })

  it('assigns a keepsake that reflects the character motivation', () => {
    const cases = [
      ['Find someone I lost', 'creased family portrait'],
      ['Pay an old debt', 'debt marker'],
      ['Discover the truth behind strange lights', 'field notebook'],
      ['Leave my old life behind', 'sealed letter'],
    ] as const
    for (const [motivation, item] of cases) {
      expect(createWorld('Rowan', 'Wanderer', motivation).player.inventory).toContain(item)
    }
  })

  it('lets the player inspect their personal keepsake', () => {
    const cases = [
      ['Find someone I lost', 'portrait'],
      ['Pay an old debt', 'debt marker'],
      ['Discover the truth behind strange lights', 'field notebook'],
      ['Leave my old life behind', 'sealed letter'],
    ] as const
    for (const [motivation, phrase] of cases) {
      const world = createWorld('Rowan', 'Wanderer', motivation)
      const result = resolveScenario(`I inspect my ${phrase}`, world)
      expect(result.accepted).toBe(true)
      expect(result.state.flags).toContain('examined_personal_keepsake')
    }
  })

  it('rejects actions that exceed the character abilities', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I cast a spell to heal myself', world)
    expect(result.accepted).toBe(false)
    expect(result.state.player.health).toBe(10)
  })

  it('requires the player to approach the bush before speaking to it', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I talk to the bush', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/too far away/i)
  })

  it('allows interaction with the bush when the player is close enough', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const result = resolveScenario('I ask the bush who it is', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/bush rustles/i)
  })

  it('uses the live entity registry to approach an NPC by an unfamiliar description', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I approach the sentient shrub', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.x).toBeGreaterThan(world.player.x)
    expect(result.state.player.z).toBeLessThan(world.player.z)
  })

  it('supports natural-language movement toward a nearby character', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I sneak toward Mara carefully', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.x).toBeGreaterThan(0)
    expect(result.state.player.z).toBeLessThan(3)
  })

  it('can travel to the old quarry when following Mara’s lead', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.flags.push('mara_brother_lead')
    const result = resolveScenario('I head toward the old quarry', world)
    expect(result.accepted).toBe(true)
    expect(result.state.scene).toBe('quarry')
    expect(result.state.player.location).toBe('The Old Quarry')
    expect(result.state.flags).toContain('visited_quarry')
  })

  it('gives Derren a proximity-gated conversation and a clue about Tomas', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    world.player.x = -4
    world.player.z = -3.2
    const introduction = resolveScenario('I talk to Derren', world)
    expect(introduction.accepted).toBe(true)
    expect(introduction.state.flags).toContain('met_derren')
    const clue = resolveScenario('I ask Derren about Tomas', introduction.state)
    expect(clue.accepted).toBe(true)
    expect(clue.state.flags).toContain('derren_tomas_clue')
  })

  it('requires Derren knowledge and proximity to operate the winch', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    world.player.x = -2.8
    world.player.z = -2.5
    const unknown = resolveScenario('I repair the winch', world)
    expect(unknown.accepted).toBe(false)
    world.flags.push('derren_winch_hint')
    const repaired = resolveScenario('I repair the winch', world)
    expect(repaired.accepted).toBe(true)
    expect(repaired.state.flags).toContain('winch_repaired')
  })

  it('opens the lower passage after the winch is repaired', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.flags.push('winch_repaired')
    const result = resolveScenario('I descend into the lower passage', world)
    expect(result.accepted).toBe(true)
    expect(result.state.scene).toBe('lower-passage')
    expect(result.state.player.location).toBe('The Lower Passage')
  })

  it('requires the orange glass fragment to open the rune door', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.player.location = 'The Lower Passage'
    world.player.x = 0
    world.player.z = -10
    const locked = resolveScenario('I insert the orange glass fragment into the stone door', world)
    expect(locked.accepted).toBe(false)
    world.player.inventory.push('orange glass fragment')
    const opened = resolveScenario('I insert the orange glass fragment into the stone door', world)
    expect(opened.accepted).toBe(true)
    expect(opened.state.flags).toContain('stone_door_open')
  })

  it('enters the deep chamber and recovers the ancient tablet', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.flags.push('stone_door_open')
    const entered = resolveScenario('I step through the open door', world)
    expect(entered.accepted).toBe(true)
    expect(entered.state.scene).toBe('deep-chamber')
    entered.state.player.x = 0
    entered.state.player.z = -5
    const tablet = resolveScenario('I inspect the altar', entered.state)
    expect(tablet.accepted).toBe(true)
    expect(tablet.state.flags).toContain('found_ancient_tablet')
    expect(tablet.state.player.inventory).toContain('ancient stone tablet')
  })

  it('finds Tomas’s message in the lower passage', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.player.location = 'The Lower Passage'
    world.player.x = -3.8
    world.player.z = -4
    const result = resolveScenario('I inspect the scratched writing', world)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).toContain('found_tomas_note')
    expect(result.state.player.inventory).toContain("Tomas's field note")
  })

  it('makes Mara withhold information after being threatened until an apology', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const met = resolveScenario('I talk to Mara', world)
    const threatened = resolveScenario('I threaten Mara', met.state)
    expect(threatened.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(-2)
    const refused = resolveScenario('I ask Mara about her brother', threatened.state)
    expect(refused.accepted).toBe(false)
    const apology = resolveScenario('I apologize to Mara', threatened.state)
    const lead = resolveScenario('I ask Mara about her brother', apology.state)
    expect(lead.accepted).toBe(true)
  })

  it('makes Derren withhold winch instructions after being threatened until an apology', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = -4
    world.player.z = -3.2
    const met = resolveScenario('I talk to Derren', world)
    const threatened = resolveScenario('I threaten Derren', met.state)
    expect(threatened.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-2)
    const refused = resolveScenario('I ask Derren about the winch', threatened.state)
    expect(refused.accepted).toBe(false)
    const apology = resolveScenario('I apologize to Derren', threatened.state)
    const instructions = resolveScenario('I ask Derren about the winch', apology.state)
    expect(instructions.accepted).toBe(true)
  })

  it('requires proximity to study a strange quarry light', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    const tooFar = resolveScenario('I study the strange light', world)
    expect(tooFar.accepted).toBe(false)
    world.player.x = -1.5
    world.player.z = -5.5
    const nearby = resolveScenario('I study the strange light', world)
    expect(nearby.accepted).toBe(true)
    expect(nearby.state.player.inventory).toContain('orange glass fragment')
    expect(nearby.state.flags).toContain('studied_quarry_light')
  })

  it('finds Tomas’s scarf at the quarry and records the discovery', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    world.player.x = 1.4
    world.player.z = -3.5
    const result = resolveScenario('I inspect the blue scarf', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.inventory).toContain('blue scarf')
    expect(result.state.flags).toContain('found_blue_scarf')
    expect(result.state.events[0].description).toMatch(/found Tomas's blue scarf/)
  })

  it('lets the player return the scarf to Mara', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    world.player.inventory.push('blue scarf')
    const result = resolveScenario('I give Mara the blue scarf', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.inventory).not.toContain('blue scarf')
    expect(result.state.flags).toContain('returned_scarf')
    expect(result.state.npcs[0].trust).toBe(2)
  })

  it('understands alternate phrasing for approaching a world resident', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I sneak over to the bush', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.x).toBeGreaterThan(0)
    expect(result.state.player.z).toBeLessThan(3)
  })

  it('normalizes everyday movement phrasing locally', () => {
    for (const command of ['I want to get closer to the bush', 'I am walking toward the bush', 'I make my way over to the bush']) {
      const world = createWorld('Rowan', 'Wanderer')
      const result = resolveScenario(command, world)
      expect(result.accepted, command).toBe(true)
      expect(result.state.player.z).toBeLessThan(world.player.z)
    }
  })

  it('normalizes conversational speech and rest phrasing locally', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const conversation = resolveScenario('I am talking to the bush', world)
    expect(conversation.accepted).toBe(false)
    expect(conversation.message).toMatch(/too far away/i)

    const rest = resolveScenario('I take a break', world)
    expect(rest.accepted).toBe(true)
  })

  it('moves the player to the eastbound track when they travel', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I head down the road', world)
    expect(result.accepted).toBe(true)
    expect(result.state.scene).toBe('road')
    expect(result.state.player.location).toBe('The Eastbound Track')
    expect(result.state.player.z).toBe(-2)
  })

  it('advances the world clock and rolls over to the next day', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const next = advanceWorldTime(world, 360)
    expect(next.time).toBe('00:00')
    expect(next.day).toBe(2)
    expect(next.minutesElapsed).toBe(1440)
  })

  it('gives Old Bramble a persistent identity and remembered clue', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const introduction = resolveScenario('I talk to the bush', world)
    expect(introduction.accepted).toBe(true)
    expect(introduction.state.flags).toContain('met_bramble')
    const clue = resolveScenario('I ask Old Bramble about the road', introduction.state)
    expect(clue.accepted).toBe(true)
    expect(clue.state.flags).toContain('bramble_drag_marks_clue')
    expect(clue.state.npcs.find(npc => npc.id === 'old-bramble')?.memories.length).toBe(2)
    expect(clue.state.events[0].description).toMatch(/Old Bramble described three figures/)
    expect(clue.state.factions.find(faction => faction.id === 'old-road')?.standing).toBe(1)
  })

  it('requires physical proximity before speaking with Mara', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const tooFar = resolveScenario('I talk to Mara', world)
    expect(tooFar.accepted).toBe(false)
    expect(tooFar.message).toMatch(/too far away/i)

    world.player.x = 1.5
    world.player.z = -7.2
    const nearby = resolveScenario('I talk to Mara', world)
    expect(nearby.accepted).toBe(true)
    expect(nearby.state.npcs[0].trust).toBe(1)
    expect(nearby.state.npcs[0].memories).toHaveLength(1)
  })

  it('lets Mara reveal a lead after the player earns a conversation', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const introduction = resolveScenario('I talk to Mara', world)
    const lead = resolveScenario('I ask Mara about her missing brother', introduction.state)
    expect(lead.accepted).toBe(true)
    expect(lead.state.flags).toContain('mara_brother_lead')
    expect(lead.state.npcs[0].memories).toContain('Told the player about the old quarry and the blue scarf.')
    expect(lead.state.events[0].description).toMatch(/Mara revealed/)
  })

  it('uses autonomous NPC schedules and lets exhausted residents recover energy', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const mara = world.npcs.find(npc => npc.id === 'mara-venn')!
    mara.needs = { energy: 0 }
    const advanced = advanceWorldTime(world, 60)
    const restedMara = advanced.npcs.find(npc => npc.id === 'mara-venn')!
    expect(restedMara.activity).toBe('sleeping beneath the pines')
    expect(restedMara.x).toBe(0.5)
    expect(restedMara.needs?.energy).toBe(14)
  })

  it('stores relationship changes when NPCs learn about each other through the player', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    world.flags.push('derren_tomas_clue')
    const result = resolveScenario('I ask Mara about Derren', world)
    const mara = result.state.npcs.find(npc => npc.id === 'mara-venn')!
    expect(result.accepted).toBe(true)
    expect(mara.relationships?.['derren-holt']).toBe(1)
    expect(mara.memories.some(memory => memory.includes('Derren confirmed Tomas'))).toBe(true)
  })

  it('updates NPC activity when the world clock advances', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const night = advanceWorldTime(world, 180)
    expect(night.time).toBe('21:00')
    expect(night.npcs[0].activity).toBe('sleeping beneath the pines')
    expect(night.npcs[0].x).toBe(0.5)
    expect(night.npcs[0].z).toBe(-8.7)
    const keeper = night.npcs.find(npc => npc.id === 'derren-holt')
    expect(keeper?.activity).toBe('resting in the watch hut')
    expect(keeper?.x).toBe(-4.5)
    expect(night.events.some(event => /Mara Venn is now sleeping/.test(event.description))).toBe(true)
  })

  it('records NPC schedule changes crossed during a long offline interval', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const next = advanceWorldTime(world, 8 * 60)
    expect(next.time).toBe('02:00')
    expect(next.npcs.find(npc => npc.id === 'mara-venn')?.activity).toBe('sleeping beneath the pines')
    expect(next.events.some(event => event.time === '21:00' && /Mara Venn is now sleeping/.test(event.description))).toBe(true)
    expect(next.events.some(event => event.time === '21:00' && /Derren Holt is now resting/.test(event.description))).toBe(true)
  })

  it('keeps only the twelve most recent events after a multi-day simulation', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const next = advanceWorldTime(world, 4 * 1440)
    expect(next.day).toBe(5)
    expect(next.events.length).toBeLessThanOrEqual(12)
    expect(next.events[0].day).toBe(5)
  })

  it('does not allow a novice to regenerate a lost limb', () => {
    const world = createWorld('Rowan', 'Apprentice')
    world.player.rightArm = false
    const result = resolveScenario('I cast a spell to regrow my arm', world)
    expect(result.accepted).toBe(false)
    expect(result.state.player.rightArm).toBe(false)
  })
})

describe('validator suggested actions and specific rejections', () => {
  it('accepts the investigate and stay-quiet choices the rest prompt itself offers', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const rested = resolveScenario('I rest', world)
    expect(rested.accepted).toBe(true)
    expect(rested.prompt).toMatch(/investigate, stay quiet/i)
    const investigated = resolveScenario('I investigate the twig snap', rested.state)
    expect(investigated.accepted).toBe(true)
    const quiet = resolveScenario('I stay quiet', rested.state)
    expect(quiet.accepted).toBe(true)
  })

  it('accepts greeting and questioning the bush in natural phrasing when close', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const greeted = resolveScenario('I greet the bush politely and ask who it is', world)
    expect(greeted.accepted).toBe(true)
    const questioned = resolveScenario('I question the bush', greeted.state)
    expect(questioned.accepted).toBe(true)
  })

  it('explains a too-far rejection with distance, direction, and the fix', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I greet the bush politely and ask who it is and where the Old North Road leads', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/too far away/i)
    expect(result.message).toMatch(/paces/i)
    expect(result.message).toMatch(/north|south|east|west/i)
    expect(result.message).toMatch(/approach/i)
  })

  it('names the missing item when the rune door cannot be opened', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.player.x = 0
    world.player.z = -10
    const result = resolveScenario('I insert something into the stone door', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/fragment from the strange quarry light/i)
  })

  it('gives Derren a specific wrong-place rejection before the player reaches the quarry', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I greet Derren Holt and ask what he is doing out here', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/quarry/i)
    expect(result.message).not.toMatch(/can't validate/i)
  })
})

describe('field journal categories and rumors', () => {
  const nearMara = () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    return world
  }

  it('records a Lead when Mara shares what she knows', () => {
    const met = resolveScenario('I talk to Mara', nearMara())
    const lead = resolveScenario('I ask Mara about her missing brother', met.state)
    const entry = lead.state.journal.find(item => item.id === 'lead-tomas-venn')
    expect(entry?.category).toBe('lead')
    expect(entry?.day).toBe(1)
  })

  it('records a Commitment when the player offers Mara help', () => {
    const result = resolveScenario('I offer to help Mara find her brother', nearMara())
    expect(result.state.journal.some(item => item.category === 'commitment' && item.title === 'MARA VENN')).toBe(true)
  })

  it('records Old Bramble’s rumor as a Rumor in both the journal and the rumor model', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const met = resolveScenario('I talk to the bush', world)
    const clue = resolveScenario('I ask Old Bramble about the road', met.state)
    expect(clue.state.journal.some(item => item.category === 'rumor' && item.id === 'rumor-bramble-three-figures')).toBe(true)
    const rumor = clue.state.rumors.find(item => item.id === 'bramble-three-figures')
    expect(rumor?.source).toBe('Old Bramble')
    expect(rumor?.status).toBe('open')
    expect(rumor?.dayHeard).toBe(1)
  })

  it('confirms the quarry-lights rumor once the player studies a light, and records the Discovery', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = -4
    world.player.z = -3.2
    const met = resolveScenario('I talk to Derren', world)
    const heard = resolveScenario('I ask Derren about the strange lights', met.state)
    expect(heard.state.rumors.find(item => item.id === 'quarry-lights-storm')?.status).toBe('open')
    heard.state.player.x = -1.5
    heard.state.player.z = -5.5
    const studied = resolveScenario('I study the strange light', heard.state)
    expect(studied.accepted).toBe(true)
    expect(studied.state.rumors.find(item => item.id === 'quarry-lights-storm')?.status).toBe('confirmed')
    expect(studied.state.journal.find(item => item.id === 'rumor-quarry-lights-storm')?.status).toBe('confirmed')
    expect(studied.state.journal.some(item => item.category === 'discovery' && item.id === 'discovery-orange-glass')).toBe(true)
  })

  it('resolves the scarf lead when the scarf is returned to Mara', () => {
    const world = nearMara()
    world.player.inventory.push('blue scarf')
    world.journal.push({ id: 'lead-tomass-scarf', category: 'lead', title: "TOMAS'S SCARF", text: 'Return the blue scarf to Mara near the eastbound track.', day: 1, time: '18:00', status: 'open' })
    const result = resolveScenario('I give Mara the blue scarf', world)
    expect(result.state.journal.find(item => item.id === 'lead-tomass-scarf')?.status).toBe('resolved')
  })

  it('lets story code resolve a rumor as false through the shared helper', () => {
    const world = createWorld('Rowan', 'Wanderer')
    hearRumor(world, RUMOR_CATALOG['bramble-three-figures'])
    resolveRumor(world, 'bramble-three-figures', 'false')
    expect(world.rumors[0].status).toBe('false')
    /* journal[0] is the pathless character's own lead (written at
     * creation); the rumor's entry is found by its id. */
    expect(world.journal.find(entry => entry.id === 'rumor-bramble-three-figures')?.status).toBe('false')
  })

  it('rebuilds journal categories for older saves that only have flags', () => {
    const migrated = migrateWorldState({ player: { name: 'Ada', background: 'Wanderer' }, flags: ['mara_brother_lead', 'bramble_drag_marks_clue', 'studied_quarry_light'] })
    expect(migrated.journal.some(item => item.category === 'lead')).toBe(true)
    expect(migrated.journal.some(item => item.category === 'rumor')).toBe(true)
    expect(migrated.journal.some(item => item.category === 'discovery')).toBe(true)
    expect(migrated.rumors).toHaveLength(1)
  })

  it('persists journal and rumors through a save-shaped round trip', () => {
    const met = resolveScenario('I talk to Mara', nearMara())
    const lead = resolveScenario('I ask Mara about her missing brother', met.state)
    const restored = migrateWorldState(JSON.parse(JSON.stringify(lead.state)))
    expect(restored.journal).toEqual(lead.state.journal)
    expect(restored.rumors).toEqual(lead.state.rumors)
  })
})

describe('approach, auto-approach, and the lantern glow (playtest fix round)', () => {
  const distTo = (state: ReturnType<typeof createWorld>, x: number, z: number) => Math.hypot(state.player.x - x, state.player.z - z)

  it('moves the player all the way into interaction range with a single approach', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const approached = resolveScenario('I approach Old Bramble', world)
    expect(approached.accepted).toBe(true)
    expect(distTo(approached.state, 2.6, -1.2)).toBeLessThanOrEqual(2.1)
    const asked = resolveScenario('I ask Old Bramble about the quarry', approached.state)
    expect(asked.accepted).toBe(true)
  })

  it('resolves a walk-up-and-greet compound action in one submission', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I walk up to the bush and say hello', world)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).toContain('met_bramble')
    expect(distTo(result.state, 2.6, -1.2)).toBeLessThanOrEqual(2.1)
  })

  it('auto-approaches a target that is in the same scene but out of interaction range', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 0
    world.player.z = 0
    const result = resolveScenario('I ask the bush what it is', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/make your way over/i)
    expect(result.state.flags).toContain('met_bramble')
    expect(distTo(result.state, 2.6, -1.2)).toBeLessThanOrEqual(2.1)
  })

  it('closes the last stretch on its own after a partial approach (the 19-paces case)', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = 2.59
    const result = resolveScenario('I ask Old Bramble about the quarry', world)
    expect(result.accepted).toBe(true)
    expect(distTo(result.state, 2.6, -1.2)).toBeLessThanOrEqual(2.1)
  })

  it('auto-approaches the winch, then explains the real blocker after arriving', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    world.player.x = -2.8
    world.player.z = 0.5
    const result = resolveScenario('I repair the winch', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/make your way over/i)
    expect(result.message).toMatch(/don't know enough about the winch/i)
    expect(distTo(result.state, -2.8, -2.5)).toBeLessThanOrEqual(2.0)
  })

  it('heads toward the lantern glow on the track without mapping it to the quarry lights', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    world.player.location = 'The Eastbound Track'
    world.player.x = 0
    world.player.z = -2
    const result = resolveScenario('I head toward the lantern glow', world)
    expect(result.accepted).toBe(true)
    expect(result.message).not.toMatch(/Travel there first/i)
    expect(result.message).toMatch(/lantern/i)
    expect(distTo(result.state, 1.5, -7.2)).toBeLessThanOrEqual(2.5)
  })

  it('takes the lantern branch out of the clearing as well', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I follow the lantern glow', world)
    expect(result.accepted).toBe(true)
    expect(result.state.scene).toBe('road')
    expect(distTo(result.state, 1.5, -7.2)).toBeLessThanOrEqual(2.5)
  })
})

describe('typo tolerance in the engine', () => {
  it('approaches in full from a misspelled approach verb', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I approch Old Bramble', world)
    expect(result.accepted).toBe(true)
    const distance = Math.hypot(result.state.player.x - 2.6, result.state.player.z - -1.2)
    expect(distance).toBeLessThanOrEqual(2.1)
  })

  it('resolves a transposed NPC name at the quarry', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    world.player.x = -4
    world.player.z = -3.2
    const result = resolveScenario('I ask Derern about Tomas', world)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).toContain('derren_tomas_clue')
  })

  it('routes a doubled-letter name to the right NPC branch', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I talk to Maraa', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/Mara Venn is too far away/)
  })

  it('examines the drag marks from a misspelled investigate', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I invstigate the drag marks', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/parallel grooves/)
  })

  it('reaches the shack branch from a transposed search verb', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I serach the shack', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/too far away/)
    expect(result.message).not.toMatch(/couldn't work out/)
  })

  it('still rejects gibberish outright', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I xyzzy the flibberty', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/couldn't work out/)
  })
})

describe('general-action fallback layer', () => {
  it('resolves waiting and listening with a real outcome and a passing clock', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I wait and listen', world)
    expect(result.accepted).toBe(true)
    expect(result.message).not.toMatch(/couldn't work out/i)
    expect(result.message.length).toBeGreaterThan(20)
    expect(result.state.minutesElapsed).toBe(world.minutesElapsed + 12)
  })

  it('makes a shout carry to whoever shares the scene', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I shout for help', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/Bramble/)
  })

  it('lets the player climb for a vantage that names who is where', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I climb a tree', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/climb/i)
    expect(result.message).toMatch(/Old Bramble/)
  })

  it('throws a loose stone with a scene-appropriate outcome', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I throw a rock into the road', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/throw the stone into the road/i)
  })

  it('refuses to throw away a unique story item', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.inventory.push('blue scarf')
    const result = resolveScenario('I throw the blue scarf', world)
    expect(result.accepted).toBe(false)
    expect(result.message).toMatch(/think better of it/i)
    expect(result.state.player.inventory).toContain('blue scarf')
  })

  it('lets the player pocket a generic loose object', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I pick up a rock', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.inventory).toContain('smooth stone')
  })

  it('resolves a plain sit without turning it into a full rest', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I sit on the ground', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/sit/i)
    expect(result.state.flags).not.toContain('twig_snap_heard')
  })

  it('is honest that eating means drinking when there is no food', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I eat something', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/no food/i)
    expect(result.message).toMatch(/drink/i)
  })

  it('describes scenery the scene text mentions instead of the generic look', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const marks = resolveScenario('I examine the drag marks', world)
    expect(marks.accepted).toBe(true)
    expect(marks.message).toMatch(/parallel grooves/i)
    const lantern = resolveScenario('I examine the lantern', world)
    expect(lantern.accepted).toBe(true)
    expect(lantern.message).toMatch(/lantern glow/i)
    const trees = resolveScenario('I look at the trees', world)
    expect(trees.accepted).toBe(true)
    expect(trees.message).toMatch(/pines/i)
  })
})

describe('accepted actions always produce fresh outcome text', () => {
  it('examining the drag marks gives their own description, not the repeated look-around text', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const looked = resolveScenario('I look around', world)
    const examined = resolveScenario('I examine the drag marks', looked.state)
    expect(examined.accepted).toBe(true)
    expect(examined.message).toMatch(/parallel grooves/i)
    expect(examined.message).not.toBe(looked.message)
  })

  it('traveling to the quarry while already there says so and costs no time', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    const result = resolveScenario('I travel to the quarry', world)
    expect(result.accepted).toBe(true)
    expect(result.message).toMatch(/already at the Old Quarry/i)
    expect(result.state.time).toBe(world.time)
    expect(result.state.minutesElapsed).toBe(world.minutesElapsed)
  })

  it('makes the twig-snap outcomes scene-aware at the quarry', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.location = 'The Old Quarry'
    const rested = resolveScenario('I rest', world)
    expect(rested.accepted).toBe(true)
    expect(rested.prompt).toMatch(/investigate, stay quiet/i)
    const investigated = resolveScenario('I investigate', rested.state)
    expect(investigated.accepted).toBe(true)
    expect(investigated.message).toMatch(/pillars/i)
    expect(investigated.message).not.toMatch(/shack/i)
    const quiet = resolveScenario('I stay quiet', rested.state)
    expect(quiet.accepted).toBe(true)
    expect(quiet.message).toMatch(/pillars/i)
  })

  it('announces standing changes in the outcome text with faction and direction', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const helped = resolveScenario('I offer to help Mara find her brother', world)
    expect(helped.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(1)
    expect(helped.message).toMatch(/standing with The Roadfolk improves to \+1/)
    const threatened = resolveScenario('I threaten Mara', helped.state)
    expect(threatened.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(-1)
    expect(threatened.message).toMatch(/standing with The Roadfolk worsens to -1/)
  })

  it('announces the scarf return as a Roadfolk standing gain', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    world.player.inventory.push('blue scarf')
    const result = resolveScenario('I give Mara the blue scarf', world)
    expect(result.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(2)
    expect(result.message).toMatch(/standing with The Roadfolk improves to \+2/)
    expect(result.message).toMatch(/returned Tomas's blue scarf/)
  })

  it('does not grant standing twice for repeating the same offer of help', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const first = resolveScenario('I offer to help Mara find her brother', world)
    const second = resolveScenario('I offer to help Mara find her brother', first.state)
    expect(second.accepted).toBe(true)
    expect(second.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(1)
    expect(second.message).not.toMatch(/standing with The Roadfolk/)
  })

  it('varies Derren’s greeting by Quarry Keepers standing tier', () => {
    const meetAt = (standing: number) => {
      const world = createWorld('Rowan', 'Wanderer')
      world.scene = 'quarry'
      world.player.x = -4
      world.player.z = -3.2
      const faction = world.factions.find(item => item.id === 'quarry-keepers')
      if (faction) faction.standing = standing
      return resolveScenario('I talk to Derren', world)
    }
    const neutral = meetAt(0)
    const friendly = meetAt(2)
    const hostile = meetAt(-1)
    expect(friendly.message).toMatch(/Word travels the ridge/)
    expect(hostile.message).toMatch(/I've heard about you/)
    expect(friendly.message).not.toBe(neutral.message)
    expect(hostile.message).not.toBe(neutral.message)
  })

  it('varies Mara’s greeting by Roadfolk standing tier', () => {
    const meetAt = (standing: number) => {
      const world = createWorld('Rowan', 'Wanderer')
      world.player.x = 1.5
      world.player.z = -7.2
      const faction = world.factions.find(item => item.id === 'roadfolk')
      if (faction) faction.standing = standing
      return resolveScenario('I talk to Mara', world)
    }
    const neutral = meetAt(0)
    const friendly = meetAt(1)
    const hostile = meetAt(-1)
    expect(friendly.message).toMatch(/Word on the road says you help people/)
    expect(hostile.message).toMatch(/I've heard how you treat people/)
    expect(friendly.message).not.toBe(neutral.message)
    expect(hostile.message).not.toBe(neutral.message)
  })

  it('opens the lower-passage lead when Mara trusts the road’s opinion of you', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const met = resolveScenario('I talk to Mara', world)
    const faction = met.state.factions.find(item => item.id === 'roadfolk')
    if (faction) faction.standing = 2
    const volunteered = resolveScenario('I talk to Mara', met.state)
    expect(volunteered.accepted).toBe(true)
    expect(volunteered.state.flags).toContain('mara_lower_passage_lead')
    expect(volunteered.state.journal.some(entry => entry.id === 'lead-lower-passage')).toBe(true)
    // The volunteered lead counts as winch knowledge at the quarry.
    volunteered.state.scene = 'quarry'
    volunteered.state.player.location = 'The Old Quarry'
    volunteered.state.player.x = -2.8
    volunteered.state.player.z = -2.5
    const repaired = resolveScenario('I repair the winch', volunteered.state)
    expect(repaired.accepted).toBe(true)
    expect(repaired.state.flags).toContain('winch_repaired')
  })

  it('does not volunteer the lower-passage lead below the Roadfolk threshold', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const met = resolveScenario('I talk to Mara', world)
    const faction = met.state.factions.find(item => item.id === 'roadfolk')
    if (faction) faction.standing = 1
    const result = resolveScenario('I talk to Mara', met.state)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).not.toContain('mara_lower_passage_lead')
  })

  it('makes Derren refuse conversation at hostile Quarry Keepers standing until an apology repairs it', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = -4
    world.player.z = -3.2
    const met = resolveScenario('I talk to Derren', world)
    const threatened = resolveScenario('I threaten Derren', met.state)
    expect(threatened.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-2)
    expect(threatened.message).toMatch(/standing with Quarry Keepers worsens to -2/)
    const refused = resolveScenario('I ask Derren about Tomas', threatened.state)
    expect(refused.accepted).toBe(false)
    expect(refused.message).toMatch(/will not speak with you/)
    expect(refused.message).toMatch(/apologize to Derren/i)
    const apology = resolveScenario('I apologize to Derren', threatened.state)
    expect(apology.accepted).toBe(true)
    expect(apology.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-1)
    expect(apology.message).toMatch(/standing with Quarry Keepers improves to -1/)
    const clue = resolveScenario('I ask Derren about Tomas', apology.state)
    expect(clue.accepted).toBe(true)
    expect(clue.state.flags).toContain('derren_tomas_clue')
  })

  it('lets an apology repair standing only once per wrong', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'quarry'
    world.player.x = -4
    world.player.z = -3.2
    const met = resolveScenario('I talk to Derren', world)
    const threatened = resolveScenario('I threaten Derren', met.state)
    const firstApology = resolveScenario('I apologize to Derren', threatened.state)
    expect(firstApology.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-1)
    const secondApology = resolveScenario('I apologize to Derren', firstApology.state)
    expect(secondApology.accepted).toBe(true)
    expect(secondApology.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-1)
    expect(secondApology.message).not.toMatch(/standing with Quarry Keepers/)
    // A fresh threat opens a fresh debt that a new apology can repair.
    const threatenedAgain = resolveScenario('I threaten Derren', secondApology.state)
    expect(threatenedAgain.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-3)
    const repairedAgain = resolveScenario('I apologize to Derren', threatenedAgain.state)
    expect(repairedAgain.state.factions.find(faction => faction.id === 'quarry-keepers')?.standing).toBe(-2)
  })

  it('lets an apology repair Roadfolk standing once after threatening Mara', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 1.5
    world.player.z = -7.2
    const met = resolveScenario('I talk to Mara', world)
    const threatened = resolveScenario('I threaten Mara', met.state)
    const apology = resolveScenario('I apologize to Mara', threatened.state)
    expect(apology.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(-1)
    expect(apology.message).toMatch(/standing with The Roadfolk improves to -1/)
    const secondApology = resolveScenario('I apologize to Mara', apology.state)
    expect(secondApology.state.factions.find(faction => faction.id === 'roadfolk')?.standing).toBe(-1)
  })

  it('has Bramble volunteer an extra rumor once the old road favors you', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const introduction = resolveScenario('I talk to the bush', world)
    const clue = resolveScenario('I ask Old Bramble about the road', introduction.state)
    expect(clue.state.factions.find(faction => faction.id === 'old-road')?.standing).toBe(1)
    expect(clue.message).toMatch(/standing with Keepers of the Old Road improves to \+1/)
    const rumor = resolveScenario('I talk to the bush', clue.state)
    expect(rumor.accepted).toBe(true)
    expect(rumor.message).toMatch(/supply cache/)
    expect(rumor.state.rumors.some(item => item.id === 'bramble-keepers-cache')).toBe(true)
    const again = resolveScenario('I talk to the bush', rumor.state)
    expect(again.message).not.toMatch(/supply cache/)
  })
})

describe('strategic turn-based combat', () => {
  const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; return w }
  const place = (w: ReturnType<typeof createWorld>, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }
  const standing = (w: ReturnType<typeof createWorld>, id: string) => w.factions.find(f => f.id === id)?.standing
  const setStanding = (w: ReturnType<typeof createWorld>, id: string, value: number) => { const f = w.factions.find(f => f.id === id); if (f) f.standing = value }

  it('enters combat when the player attacks a present NPC, resolving the opening strike and the opponent turn', () => {
    const world = place(quarryWorld(), -4, -2.3) // 0.9 from Derren
    const result = resolveScenario('attack Derren', world)
    expect(result.accepted).toBe(true)
    expect(result.state.combat).not.toBeNull()
    expect(result.state.combat?.opponents[0].id).toBe('derren-holt')
    expect(result.state.combat?.opponents[0].health).toBe(9) // 12 - 3 blade
    expect(result.state.player.health).toBe(7) // Derren's answering strike, 3 damage
    expect(result.prompt).toMatch(/Round 2/)
    expect(result.prompt).toMatch(/HP/)
    expect(standing(result.state, 'quarry-keepers')).toBe(-2) // attacking a Keeper costs standing
  })

  it('gates strikes by range and never consumes the turn on a rejection', () => {
    const world = place(quarryWorld(), -4, 3) // 6.2 from Derren
    const entry = resolveScenario('attack Derren', world)
    expect(entry.state.combat).not.toBeNull()
    expect(entry.message).toMatch(/too far to strike/i)
    expect(entry.state.combat?.opponents[0].health).toBe(12) // no opening strike at range
    const round = entry.state.combat?.round
    const strike = resolveScenario('strike Derren', entry.state)
    expect(strike.accepted).toBe(false)
    expect(strike.message).toMatch(/Too far to strike/)
    expect(strike.state.combat?.round).toBe(round) // turn not consumed
    expect(strike.state.combat?.opponents[0].health).toBe(12)
    const closed = resolveScenario('close the distance', strike.state)
    expect(closed.accepted).toBe(true)
    const hit = resolveScenario('strike Derren', closed.state)
    expect(hit.accepted).toBe(true)
    expect(hit.state.combat?.opponents[0].health).toBe(9)
  })

  it('lets a thrown stone stagger the dog, costing it a turn and opening it to a harder strike', () => {
    const world = place(quarryWorld(), 3.4, -1.0) // 4.2 from the dog
    world.player.inventory.push('smooth stone') // picked up earlier in exploration
    const entry = resolveScenario('attack the dog', world)
    expect(entry.state.combat?.opponents[0].id).toBe('quarry-dog')
    const thrown = resolveScenario('throw the smooth stone at the dog', entry.state)
    expect(thrown.accepted).toBe(true)
    expect(thrown.message).toMatch(/staggers/)
    expect(thrown.state.combat?.opponents[0].health).toBe(7) // 8 - 1
    expect(thrown.state.player.health).toBe(10) // the dog spent its turn recovering, not striking
    expect(thrown.state.player.inventory).not.toContain('smooth stone')
    const closed = resolveScenario('close the distance', thrown.state)
    expect(closed.state.player.health).toBe(8) // back in range, the dog bites for 2
    const hit = resolveScenario('strike the dog', closed.state)
    expect(hit.state.combat?.opponents[0].health).toBe(3) // 7 - (3 blade + 1 off-balance)
  })

  it('observe telegraphs the opponent intent truthfully and readies the player', () => {
    const world = place(quarryWorld(), 3.4, -1.0)
    const entry = resolveScenario('attack the dog', world) // dog closes to ~1.6
    const watched = resolveScenario('observe the dog', entry.state)
    expect(watched.message).toMatch(/close the distance/) // telegraph: it will close
    const watched2 = resolveScenario('observe the dog', watched.state)
    expect(watched2.message).toMatch(/set to strike/)
    expect(watched2.state.player.health).toBe(9) // readied: the telegraphed strike lands for 2 - 1
  })

  it('defending braces and reduces the next incoming blow', () => {
    const world = place(quarryWorld(), 3.4, -4.3) // 0.9 from the dog
    const entry = resolveScenario('attack the dog', world)
    expect(entry.state.player.health).toBe(8) // full 2-damage bite after the opening strike
    const braced = resolveScenario('defend', entry.state)
    expect(braced.state.player.health).toBe(8) // brace absorbs up to 2 damage
  })

  it('fleeing succeeds cleanly beyond striking range', () => {
    const world = place(quarryWorld(), 3.4, -1.0)
    const entry = resolveScenario('attack the dog', world)
    const fled = resolveScenario('flee', entry.state)
    expect(fled.state.combat).toBeNull()
    expect(fled.state.flags).toContain('fled_from_quarry-dog')
    expect(fled.state.player.health).toBe(10)
  })

  it('fleeing from melee range costs a parting blow but still ends the fight', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    const entry = resolveScenario('attack the dog', world)
    const fled = resolveScenario('run away', entry.state)
    expect(fled.state.combat).toBeNull()
    expect(fled.state.player.health).toBe(6) // 8 - 2 parting bite
    expect(fled.state.flags).toContain('fled_from_quarry-dog')
  })

  it('negotiation succeeds with a faction that still thinks well of you', () => {
    const world = createWorld('Rowan', 'Wanderer'); world.scene = 'road'
    setStanding(world, 'roadfolk', 3) // attacking drops it to 1
    place(world, 1.5, -6.3) // 0.9 from Mara
    const entry = resolveScenario('attack Mara', world)
    expect(entry.state.combat).not.toBeNull()
    const talked = resolveScenario('negotiate with Mara', entry.state)
    expect(talked.state.combat).toBeNull()
    expect(talked.state.flags).toContain('negotiated_with_mara-venn')
    expect(talked.state.npcs.find(n => n.id === 'mara-venn')?.alive).not.toBe(false)
  })

  it('negotiation is refused at hostile standing, and the attempt costs the turn', () => {
    const world = place(quarryWorld(), -4, -2.3)
    const entry = resolveScenario('attack Derren', world) // keepers standing now -2
    const healthBefore = entry.state.player.health
    const talked = resolveScenario('talk to Derren', entry.state)
    expect(talked.state.combat).not.toBeNull()
    expect(talked.message).toMatch(/not listening/)
    expect(talked.state.player.health).toBe(healthBefore - 3) // Derren used the turn you spent talking
  })

  it('killing the dog persists: creature state, flag, journal, and no second fight', () => {
    // A wounded dog flees at 2 HP, so the kill has to come through the
    // stagger opening: throw, close, burst, finish.
    const world = place(quarryWorld(), 3.4, -1.0)
    world.player.inventory.push('smooth stone')
    let state = resolveScenario('attack the dog', world).state // dog closes
    state = resolveScenario('throw the smooth stone at the dog', state).state // dog 7, staggered
    state = resolveScenario('close the distance', state).state // dog bites: player 8
    state = resolveScenario('strike the dog', state).state // dog 3, dog bites: player 6
    const killing = resolveScenario('strike the dog', state)
    expect(killing.state.combat).toBeNull()
    expect(killing.state.creatures.find(c => c.id === 'quarry-dog')?.alive).toBe(false)
    expect(killing.state.flags).toContain('quarry_dog_dead')
    expect(killing.state.journal.some(j => j.id === 'combat-quarry-dog' && j.category === 'discovery')).toBe(true)
    expect(killing.state.player.health).toBe(6) // wounds carry into the world
    const again = resolveScenario('attack the dog', killing.state)
    expect(again.accepted).toBe(false)
    expect(again.message).toMatch(/feral dog is dead/i)
  })

  it('killing an NPC is permanent, remembered, and costs their faction dearly', () => {
    const world = place(quarryWorld(), -4, -2.3)
    let state = resolveScenario('attack Derren', world).state // Derren 9, player 7
    state = resolveScenario('strike Derren', state).state // 6, player 4
    state = resolveScenario('strike Derren', state).state // 3, player 1
    const killing = resolveScenario('strike Derren', state)
    expect(killing.state.combat).toBeNull()
    const derren = killing.state.npcs.find(n => n.id === 'derren-holt')
    expect(derren?.alive).toBe(false)
    expect(derren?.health).toBe(0)
    expect(killing.state.flags).toContain('killed_derren-holt')
    expect(standing(killing.state, 'quarry-keepers')).toBe(-5) // -2 attack, -3 kill
    const talk = resolveScenario('talk to Derren', killing.state)
    expect(talk.accepted).toBe(false)
    expect(talk.message).toMatch(/is dead/)
    const look = resolveScenario('examine Derren', killing.state)
    expect(look.accepted).toBe(true)
    expect(look.message).toMatch(/lies dead/)
  })

  it('defeat ends the fight with the player alive at 2 HP and the world remembering', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    world.player.health = 2
    const result = resolveScenario('attack the dog', world)
    expect(result.state.combat).toBeNull()
    expect(result.state.player.health).toBe(2) // wakes at 2, not dead
    expect(result.state.flags).toContain('defeated_by_quarry-dog')
    expect(result.state.creatures.find(c => c.id === 'quarry-dog')?.health).toBe(5) // the opening strike still landed
    expect(result.state.journal.some(j => j.id === 'defeat-quarry-dog')).toBe(true)
  })

  it('a friendly-standing NPC pulls the killing blow and drives you off instead', () => {
    const world = createWorld('Rowan', 'Wanderer'); world.scene = 'road'
    setStanding(world, 'roadfolk', 3)
    place(world, 1.5, -6.3)
    world.player.health = 2
    const result = resolveScenario('attack Mara', world)
    expect(result.state.combat).toBeNull()
    expect(result.state.player.health).toBe(1) // subdued, not killed
    expect(result.state.flags).toContain('driven_off_by_mara-venn')
    expect(result.state.npcs.find(n => n.id === 'mara-venn')?.alive).not.toBe(false)
  })

  it('a hurt NPC with positive standing yields instead of fighting to the death', () => {
    const world = createWorld('Rowan', 'Wanderer'); world.scene = 'road'
    setStanding(world, 'roadfolk', 5) // attacking drops it to 3
    place(world, 1.5, -6.3)
    let state = resolveScenario('attack Mara', world).state // Mara 6 of 9
    const second = resolveScenario('strike Mara', state) // Mara 3 of 9 -> yields on her turn
    expect(second.state.combat).toBeNull()
    expect(second.state.flags).toContain('yielded_mara-venn')
    const mara = second.state.npcs.find(n => n.id === 'mara-venn')
    expect(mara?.alive).not.toBe(false)
    expect(mara?.health).toBe(3)
    expect(mara?.mood).toBe('shaken')
  })

  it('combat survives a save/load round trip through migration', () => {
    const world = place(quarryWorld(), 3.4, -1.0)
    const entry = resolveScenario('attack the dog', world)
    const revived = migrateWorldState(JSON.parse(JSON.stringify(entry.state)))
    expect(revived.combat).not.toBeNull()
    expect(revived.combat?.round).toBe(entry.state.combat?.round)
    expect(revived.combat?.opponents[0].health).toBe(8)
    const legacy = migrateWorldState({ player: { name: 'Ada', background: 'Soldier' } })
    expect(legacy.combat).toBeNull()
    expect(legacy.creatures).toEqual([{ id: 'quarry-dog', health: 8, alive: true }, { id: 'track-boar', health: 12, alive: true }, { id: 'road-dog', health: 8, alive: true }])
  })

  it('refuses invented reality in combat: unheld blade, non-weapon throw, absent target', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    world.player.inventory = world.player.inventory.filter(item => item !== 'hunting knife')
    const entry = resolveScenario('attack the dog', world) // fists still work: dog 7
    expect(entry.state.combat?.opponents[0].health).toBe(7)
    const thrown = resolveScenario('throw the hunting knife at the dog', entry.state)
    expect(thrown.accepted).toBe(false)
    expect(thrown.message).toMatch(/no blade to throw/i)
    const water = resolveScenario('throw the waterskin at the dog', entry.state)
    expect(water.accepted).toBe(false)
    expect(water.message).toMatch(/isn't a weapon/)
    const absent = resolveScenario('attack Derren', createWorld('Rowan', 'Wanderer'))
    expect(absent.accepted).toBe(false)
    expect(absent.message).toMatch(/Old Quarry/)
  })

  it('Derren starts the fight himself when threatened again at hostile standing with a wrong outstanding', () => {
    const world = place(quarryWorld(), -4, -2.3)
    setStanding(world, 'quarry-keepers', -2)
    world.flags.push('derren_wronged')
    const result = resolveScenario('threaten Derren', world)
    expect(result.state.combat).not.toBeNull()
    expect(result.state.combat?.aggressor).toBe('opponent')
    expect(result.message).toMatch(/patience finally breaks/)
    expect(result.state.player.health).toBe(7) // his opening strike
  })

  it('the feral dog lunges when you approach it in the quarry', () => {
    const world = place(quarryWorld(), 3.4, 1.0)
    const result = resolveScenario('approach the dog', world)
    expect(result.state.combat).not.toBeNull()
    expect(result.state.combat?.aggressor).toBe('opponent')
    expect(result.message).toMatch(/lunges/)
    expect(result.state.player.health).toBe(8)
  })

  it('a rooted opponent cannot close, and combat blocks travel and saving', () => {
    const world = createWorld('Rowan', 'Wanderer') // clearing, Bramble at (-3.2, 1.8)
    const entry = resolveScenario('attack Bramble', world)
    expect(entry.state.combat).not.toBeNull()
    expect(entry.message).toMatch(/rooted/)
    expect(entry.state.player.health).toBe(10) // it cannot reach you
    const travel = resolveScenario('travel to the quarry', entry.state)
    expect(travel.accepted).toBe(false)
    expect(travel.state.combat).not.toBeNull()
    expect(travel.state.scene).toBe('clearing')
    const save = resolveScenario('save the world', entry.state)
    expect(save.accepted).toBe(false)
    expect(save.state.combat).not.toBeNull()
  })

  it('mid-fight healing is the small mending only, once, and only for the trained', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    const untrained = resolveScenario('attack the dog', world)
    const cast = resolveScenario('cast a healing spell', untrained.state)
    expect(cast.accepted).toBe(false)
    expect(cast.message).toMatch(/no magical training/i)

    const adept = createWorld('Rowan', 'Apprentice'); adept.scene = 'quarry'; place(adept, 3.4, -4.3)
    adept.player.health = 6
    const entry = resolveScenario('attack the dog', adept) // dog bites for 2 -> 4
    expect(entry.state.player.health).toBe(4)
    const healed = resolveScenario('heal myself', entry.state) // +2, then the dog bites for 2
    expect(healed.state.player.health).toBe(4)
    const again = resolveScenario('heal myself', healed.state)
    expect(again.accepted).toBe(false)
    expect(again.message).toMatch(/already spent/)
  })

  it('climbing buys safety at the cost of your own reach', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    world.player.inventory.push('smooth stone')
    const entry = resolveScenario('attack the dog', world) // player 8
    const climbed = resolveScenario('climb the pillar', entry.state)
    expect(climbed.state.player.health).toBe(7) // high ground: bite lands for 2 - 1
    const strike = resolveScenario('strike the dog', climbed.state)
    expect(strike.accepted).toBe(false)
    expect(strike.message).toMatch(/can't strike from up here/i)
    const thrown = resolveScenario('throw the smooth stone at the dog', climbed.state)
    expect(thrown.accepted).toBe(true)
    expect(thrown.state.combat?.opponents[0].health).toBe(3) // 5 - (1 stone + 1 gravity)
  })
})

describe('refinement pass: playtest leftovers, verb coverage, compound actions', () => {
  const nearBramble = () => { const w = createWorld('Rowan', 'Wanderer'); w.player.x = 2.6; w.player.z = -1.2; return w }
  const nearShack = () => { const w = createWorld('Rowan', 'Wanderer'); w.player.x = -4.1; w.player.z = -1.8; return w }
  const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; w.player.location = 'The Old Quarry'; return w }
  const place = (w: ReturnType<typeof createWorld>, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }

  describe('leftover 1a: Bramble answers quarry questions with quarry content', () => {
    it('gives the figures account — not a repeated deflection — when asked about the quarry after being deflected', () => {
      const met = resolveScenario('I talk to the bush', nearBramble())
      const deflected = resolveScenario('I talk to the bush', met.state)
      expect(deflected.message).toMatch(/time is worthless/i)
      const asked = resolveScenario('I ask Old Bramble about the quarry', deflected.state)
      expect(asked.accepted).toBe(true)
      expect(asked.message).not.toBe(deflected.message)
      expect(asked.message).toMatch(/stretcher/i)
      expect(asked.message).toMatch(/quarry/i)
      expect(asked.state.rumors.some(rumor => rumor.id === 'bramble-three-figures')).toBe(true)
    })

    it('still answers on-topic, with new detail, when the quarry question is repeated', () => {
      const met = resolveScenario('I talk to the bush', nearBramble())
      const first = resolveScenario('I ask Old Bramble about the quarry', met.state)
      const second = resolveScenario('I ask Old Bramble about the quarry', first.state)
      expect(second.accepted).toBe(true)
      expect(second.message).not.toBe(first.message)
      expect(second.message).toMatch(/drag marks/i)
      expect(second.message).not.toMatch(/time is worthless/i)
    })
  })

  describe('leftover 1b: gibberish gets one clean rejection, never an NPC deflection', () => {
    it('rejects "xyzzy the bush" beside Bramble without meeting him or spending time', () => {
      const world = nearBramble()
      const result = resolveScenario('I xyzzy the bush', world)
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/don't understand/i)
      expect(result.message).not.toMatch(/Old Bramble. Since you're asking/)
      expect(result.state.flags).not.toContain('met_bramble')
      expect(result.state.minutesElapsed).toBe(world.minutesElapsed)
    })

    it('rejects a nonsense verb aimed at Mara the same way', () => {
      const world = createWorld('Rowan', 'Wanderer')
      world.player.x = 1.5
      world.player.z = -7.2
      const result = resolveScenario('I flibberty Mara', world)
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/don't understand/i)
      expect(result.state.flags).not.toContain('met_mara')
    })
  })

  describe('leftover 1c: examining absent scenery names where it actually is', () => {
    it('answers the drag marks at the quarry with a not-here, not the clearing text', () => {
      const result = resolveScenario('I examine the drag marks', quarryWorld())
      expect(result.accepted).toBe(true)
      expect(result.message).toMatch(/no drag marks here/i)
      expect(result.message).toMatch(/clearing/i)
      expect(result.message).not.toMatch(/shack's door hangs crooked/i)
    })

    it('answers the pillars from the clearing and the winch from the clearing', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const pillars = resolveScenario('I examine the pillars', world)
      expect(pillars.message).toMatch(/no broken pillars here/i)
      expect(pillars.message).toMatch(/Old Quarry/i)
      const winch = resolveScenario('I examine the winch', world)
      expect(winch.message).toMatch(/no winch here/i)
      expect(winch.message).toMatch(/north wall/i)
    })

    it('answers the grass at the quarry and the shack from the quarry', () => {
      const grass = resolveScenario('I examine the grass', quarryWorld())
      expect(grass.message).toMatch(/no long grass/i)
      const shack = resolveScenario('I examine the shack', quarryWorld())
      expect(shack.message).toMatch(/shack is not here/i)
    })

    it('still examines present scenery normally', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const marks = resolveScenario('I examine the drag marks', world)
      expect(marks.message).toMatch(/parallel grooves/i)
    })
  })

  describe('verb coverage: everyday actions resolve honestly', () => {
    it('sneak, hide, and run resolve as real actions', () => {
      const world = createWorld('Rowan', 'Wanderer')
      expect(resolveScenario('I sneak around quietly', world).accepted).toBe(true)
      const hid = resolveScenario('I hide behind a tree', world)
      expect(hid.accepted).toBe(true)
      expect(hid.message).toMatch(/hide behind/i)
      expect(resolveScenario('I run', world).accepted).toBe(true)
    })

    it('knocking on the shack door gets an honest no-answer', () => {
      const result = resolveScenario('I knock on the shack door', createWorld('Rowan', 'Wanderer'))
      expect(result.accepted).toBe(true)
      expect(result.message).toMatch(/knock/i)
      expect(result.message).toMatch(/no answer/i)
    })

    it('searching actually searches: the shack, the ground, and the quarry', () => {
      const shack = resolveScenario('I search the shack', nearShack())
      expect(shack.accepted).toBe(true)
      expect(shack.message).toMatch(/search the shack/i)
      expect(shack.message).toMatch(/nothing behind/i)
      const ground = resolveScenario('I search the ground', createWorld('Rowan', 'Wanderer'))
      expect(ground.accepted).toBe(true)
      expect(ground.message).toMatch(/nothing dropped, buried, or hidden/i)
      const quarry = resolveScenario('I search the quarry', quarryWorld())
      expect(quarry.accepted).toBe(true)
      expect(quarry.message).toMatch(/bench by bench/i)
    })

    it('pushes, pulls, opens, and closes the shack door when close enough', () => {
      for (const input of ['I push the shack door', 'I pull the shack door', 'I open the shack door', 'I close the shack door']) {
        const result = resolveScenario(input, nearShack())
        expect(result.accepted).toBe(true)
        expect(result.message).toMatch(/door/i)
      }
      const far = resolveScenario('I open the shack door', createWorld('Rowan', 'Wanderer'))
      expect(far.accepted).toBe(false)
      expect(far.message).toMatch(/too far away/i)
    })

    it('reads a carried spellbook honestly and refuses a nonexistent sign specifically', () => {
      const read = resolveScenario('I read my spellbook', createWorld('Rowan', 'Apprentice'))
      expect(read.accepted).toBe(true)
      expect(read.message).toMatch(/mending/i)
      const sign = resolveScenario('I read the sign', createWorld('Rowan', 'Wanderer'))
      expect(sign.accepted).toBe(false)
      expect(sign.message).toMatch(/nothing here for you to read/i)
    })

    it('wave, point, and whisper are gestures, not conversation openers', () => {
      const waved = resolveScenario('I wave at the bush', nearBramble())
      expect(waved.accepted).toBe(true)
      expect(waved.message).toMatch(/wave/i)
      expect(waved.message).not.toMatch(/Since you're asking/)
      expect(waved.state.flags).not.toContain('met_bramble')
      const pointed = resolveScenario('I point at the bush', nearBramble())
      expect(pointed.accepted).toBe(true)
      expect(pointed.message).toMatch(/point/i)
      const whispered = resolveScenario('I whisper to the bush', nearBramble())
      expect(whispered.accepted).toBe(true)
      expect(whispered.message).toMatch(/whisper/i)
      expect(whispered.state.flags).not.toContain('met_bramble')
    })

    it('digging finds only what the ground honestly holds', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const dug = resolveScenario('I dig in the dirt', world)
      expect(dug.accepted).toBe(true)
      expect(dug.message).toMatch(/dig/i)
      expect(dug.state.player.inventory).toEqual(world.player.inventory)
    })

    it('cutting a branch needs a blade and yields the same stick the ground offers', () => {
      const cut = resolveScenario('I cut a branch from the pine', createWorld('Rowan', 'Wanderer'))
      expect(cut.accepted).toBe(true)
      expect(cut.state.player.inventory).toContain('sturdy stick')
      const bladeless = resolveScenario('I cut a branch from the pine', createWorld('Rowan', 'Apprentice'))
      expect(bladeless.accepted).toBe(false)
      expect(bladeless.message).toMatch(/nothing to cut with/i)
    })

    it('tying is refused for the specific missing thing: rope', () => {
      const result = resolveScenario('I tie a knot in the rope', createWorld('Rowan', 'Wanderer'))
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/no rope/i)
    })

    it('breaking works on a branch and refuses stone with a reason', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const snapped = resolveScenario('I break a stick', world)
      expect(snapped.accepted).toBe(true)
      expect(snapped.message).toMatch(/snap/i)
      const stone = resolveScenario('I break a stone', quarryWorld())
      expect(stone.accepted).toBe(false)
      expect(stone.message).toMatch(/break — not for bare hands/i)
    })

    it('smell reports the scene; taste refuses non-food with a reason', () => {
      const smelled = resolveScenario('I smell the air', createWorld('Rowan', 'Wanderer'))
      expect(smelled.accepted).toBe(true)
      expect(smelled.message).toMatch(/pine resin/i)
      const tasted = resolveScenario('I taste a stone', quarryWorld())
      expect(tasted.accepted).toBe(false)
      expect(tasted.message).toMatch(/decide against tasting/i)
      const water = resolveScenario('I taste the water in my waterskin', createWorld('Rowan', 'Wanderer'))
      expect(water.accepted).toBe(true)
    })

    it('whistle, pray, laugh, cry, sing, and dance are small real actions', () => {
      const world = createWorld('Rowan', 'Wanderer')
      for (const [input, pattern] of [['I whistle a tune', /whistle/i], ['I pray quietly', /pray/i], ['I laugh', /laugh/i], ['I cry', /cry/i], ['I sing a song', /sing/i], ['I dance around the clearing', /dance/i]] as Array<[string, RegExp]>) {
        const result = resolveScenario(input, world)
        expect(result.accepted).toBe(true)
        expect(result.message).toMatch(pattern)
      }
      const sung = resolveScenario('I sing a song', world)
      expect(sung.message).not.toMatch(/blade/i)
    })

    it('sleep rests and waking is answered truthfully', () => {
      const world = createWorld('Rowan', 'Wanderer')
      expect(resolveScenario('I sleep for a while', world).accepted).toBe(true)
      const woke = resolveScenario('I wake up', world)
      expect(woke.accepted).toBe(true)
      expect(woke.message).toMatch(/already awake/i)
    })

    it('following an NPC trails them in place instead of changing the scene', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const followed = resolveScenario('I follow Mara', world)
      expect(followed.accepted).toBe(true)
      expect(followed.state.scene).toBe('clearing')
      expect(followed.message).toMatch(/behind Mara Venn/i)
      const bush = resolveScenario('I follow the bush', world)
      expect(bush.accepted).toBe(true)
      expect(bush.message).toMatch(/rooted|roots/i)
    })

    it('leading is refused because nobody here is yours to lead', () => {
      const result = resolveScenario('I lead the way', nearBramble())
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/yours to lead/i)
    })

    it('standing guard is a watch, not a conversation with Derren', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const result = resolveScenario('I stand guard over the clearing', world)
      expect(result.accepted).toBe(true)
      expect(result.message).toMatch(/guard/i)
      expect(result.message).not.toMatch(/Derren Holt is too far away/)
      expect(result.state.minutesElapsed).toBe(world.minutesElapsed + 12)
    })

    it('peek, crawl, and jump resolve as small movements', () => {
      const world = createWorld('Rowan', 'Wanderer')
      expect(resolveScenario('I peek around the shack', world).message).toMatch(/peek/i)
      expect(resolveScenario('I crawl through the grass', world).message).toMatch(/crawl/i)
      expect(resolveScenario('I jump over a fallen log', world).message).toMatch(/jump/i)
    })

    it('swimming is refused because there is no water to swim in', () => {
      const result = resolveScenario('I swim across', createWorld('Rowan', 'Wanderer'))
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/no water here deep enough/i)
    })

    it('building a fire needs flint; building nothing-in-particular is refused by name', () => {
      const fire = resolveScenario('I build a fire', createWorld('Rowan', 'Wanderer'))
      expect(fire.accepted).toBe(true)
      expect(fire.message).toMatch(/fire/i)
      const soldier = resolveScenario('I build a fire', createWorld('Rowan', 'Soldier'))
      expect(soldier.accepted).toBe(false)
      expect(soldier.message).toMatch(/flint|spark/i)
      const vague = resolveScenario('I build something', createWorld('Rowan', 'Wanderer'))
      expect(vague.accepted).toBe(false)
      expect(vague.message).toMatch(/build what/i)
    })

    it('cooking is refused when there is no food to cook', () => {
      const result = resolveScenario('I cook a meal', createWorld('Rowan', 'Wanderer'))
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/no food to cook/i)
    })

    it('throwing "it" needs something carried to throw', () => {
      const empty = resolveScenario('I throw it', createWorld('Rowan', 'Wanderer'))
      expect(empty.accepted).toBe(false)
      expect(empty.message).toMatch(/aren't carrying anything you can throw/i)
    })
  })

  describe('two-step compound actions', () => {
    it('resolves pick-up-and-throw in order, the second step using what the first provided', () => {
      const result = resolveScenario('I pick up a rock and throw it', createWorld('Rowan', 'Wanderer'))
      expect(result.accepted).toBe(true)
      expect(result.message).toMatch(/pick up a smooth stone/i)
      expect(result.message).toMatch(/throw the smooth stone/i)
      expect(result.state.player.inventory).not.toContain('smooth stone')
    })

    it('resolves a second step that only becomes possible because the first succeeded (winch, then descend)', () => {
      const world = place(quarryWorld(), -2.8, -2.5)
      world.flags.push('derren_winch_hint')
      const result = resolveScenario('I repair the winch and descend into the lower passage', world)
      expect(result.accepted).toBe(true)
      expect(result.state.flags).toContain('winch_repaired')
      expect(result.state.scene).toBe('lower-passage')
    })

    it('never attempts the second step when the first fails', () => {
      const world = place(quarryWorld(), -2.8, -2.5)
      const result = resolveScenario('I repair the winch and descend into the lower passage', world)
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/don't know enough about the winch/i)
      expect(result.state.scene).toBe('quarry')
      expect(result.state.flags).not.toContain('winch_repaired')
    })

    it('keeps the first step\u2019s result when the second step honestly fails', () => {
      const world = place(quarryWorld(), 1.4, -3.5)
      const result = resolveScenario('I take the blue scarf and give it to Mara', world)
      expect(result.accepted).toBe(true)
      expect(result.state.player.inventory).toContain('blue scarf')
      expect(result.message).toMatch(/lift the blue scarf/i)
      expect(result.message).toMatch(/too far away/i)
    })

    it('resolves only the first action of a compound in combat, and says why', () => {
      const world = place(quarryWorld(), 0, 3)
      world.player.inventory.push('smooth stone')
      const entry = resolveScenario('attack the dog', world)
      expect(entry.state.combat).not.toBeNull()
      const result = resolveScenario('I throw the smooth stone at the dog and strike the dog', entry.state)
      expect(result.accepted).toBe(true)
      expect(result.message).toMatch(/doesn't wait/i)
      expect(result.message).toMatch(/one action at a time/i)
      expect(result.state.player.inventory).not.toContain('smooth stone')
      // Only the throw landed (1 damage): no strike damage on top of it.
      expect(result.state.combat?.opponents[0].health).toBe(7)
      expect(result.state.combat).not.toBeNull()
    })

    it('keeps single-idiom inputs single: "wait and listen" still costs one wait', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const result = resolveScenario('I wait and listen', world)
      expect(result.accepted).toBe(true)
      expect(result.state.minutesElapsed).toBe(world.minutesElapsed + 12)
    })
  })
})

describe('battle testing round: bug regressions', () => {
  const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; return w }
  const place = (w: ReturnType<typeof createWorld>, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }

  it('retreat works in combat (regression: an unanchored /eat/ regex matched "retreat")', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    const entry = resolveScenario('attack the dog', world)
    const retreated = resolveScenario('retreat', entry.state)
    expect(retreated.accepted).toBe(true)
    expect(retreated.message).toMatch(/give ground/)
    expect(retreated.message).not.toMatch(/no eating/i)
    expect(retreated.state.combat).not.toBeNull()
  })

  it('the sturdy stick can be thrown in combat by name (regression: typo corrector rewrote "sturdy" to "study")', () => {
    const world = place(quarryWorld(), 3.4, -1.0)
    world.player.inventory.push('sturdy stick')
    const entry = resolveScenario('attack the dog', world)
    const thrown = resolveScenario('throw the sturdy stick at the dog', entry.state)
    expect(thrown.accepted).toBe(true)
    expect(thrown.message).toMatch(/hurl the sturdy stick/)
    expect(thrown.state.combat?.opponents[0].health).toBe(7)
    expect(thrown.state.player.inventory).not.toContain('sturdy stick')
  })

  it('attention tricks stop working after two uses: no shout stun-lock', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    let state = resolveScenario('attack the dog', world).state
    state = resolveScenario('shout at the dog', state).state
    state = resolveScenario('shout at the dog', state).state
    const third = resolveScenario('shout at the dog', state)
    expect(third.accepted).toBe(false)
    expect(third.message).toMatch(/watching your hands/)
    expect(third.state.combat?.round).toBe(state.combat?.round) // rejection consumed no turn
    // And the fight is not locked: it progresses normally against other tactics
    // (here the strike — 3 blade + 1 for the off-balance the shouts left —
    // drops the dog to 1 HP and it flees on its own turn).
    const struck = resolveScenario('strike the dog', third.state)
    expect(struck.state.combat).toBeNull()
    expect(struck.state.creatures.find(c => c.id === 'quarry-dog')?.health).toBe(1)
  })

  it('a fled beast keeps away for the rest of the day and returns tomorrow', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    let state = resolveScenario('attack the dog', world).state // dog 5
    state = resolveScenario('strike the dog', state).state // dog 2 -> flees on its turn
    expect(state.combat).toBeNull()
    expect(state.creatures.find(c => c.id === 'quarry-dog')?.fledDay).toBe(1)
    const again = resolveScenario('attack the dog', state)
    expect(again.accepted).toBe(false)
    expect(again.message).toMatch(/keeping well away/)
    const healed = structuredClone(state)
    healed.creatures.find(c => c.id === 'quarry-dog')!.health = 6 // it licked its wounds overnight
    const tomorrow = advanceWorldTime(healed, 60 * 26) // crosses midnight into day 2 and beyond
    expect(tomorrow.day).toBeGreaterThan(1)
    const returned = resolveScenario('attack the dog', tomorrow)
    expect(returned.state.combat).not.toBeNull()
    expect(returned.state.combat?.opponents[0].health).toBe(3) // 6 - 3 opening strike: it is back, and fightable
  })

  it('casting a non-healing spell mid-fight gets the honest rejection, not the heal-used one', () => {
    const world = createWorld('Rowan', 'Apprentice'); world.scene = 'quarry'; place(world, 3.4, -4.3); world.player.health = 5
    const entry = resolveScenario('attack the dog', world)
    const fire = resolveScenario('cast a fire spell', entry.state)
    expect(fire.accepted).toBe(false)
    expect(fire.message).toMatch(/only basic mending magic/)
  })

  it('naming a different opponent in combat is called out, not silently retargeted', () => {
    const world = place(quarryWorld(), 3.4, -4.3)
    const entry = resolveScenario('attack the dog', world)
    const wrong = resolveScenario('strike Derren', entry.state)
    expect(wrong.accepted).toBe(false)
    expect(wrong.message).toMatch(/one opponent at a time/)
    expect(wrong.state.combat?.opponents[0].health).toBe(5) // the dog was not hit by a strike aimed at Derren
  })
})

describe('battle testing round: new features', () => {
  const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; return w }
  const roadWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'road'; w.player.location = 'The Eastbound Track'; return w }
  const place = (w: ReturnType<typeof createWorld>, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }
  const standing = (w: ReturnType<typeof createWorld>, id: string) => w.factions.find(f => f.id === id)?.standing

  describe('the territorial boar', () => {
    it('telegraphs its charge: standing still for it costs 4 damage', () => {
      const world = place(roadWorld(), 0, -2)
      const entry = resolveScenario('attack the boar', world)
      expect(entry.state.combat?.opponents[0].id).toBe('track-boar')
      expect(entry.state.combat?.opponents[0].charging).toBe(true) // wound up on its first turn
      const waited = resolveScenario('wait', entry.state)
      expect(waited.state.player.health).toBe(6) // 10 - 4 charge
      expect(waited.message).toMatch(/falling tree/)
    })

    it('observe reads the windup truthfully, and the charge follows', () => {
      const world = place(roadWorld(), 0, -2)
      const entry = resolveScenario('attack the boar', world)
      const watched = resolveScenario('observe the boar', entry.state)
      expect(watched.message).toMatch(/CHARGING/)
      expect(watched.state.player.health).toBe(7) // readied: 4 - 1
    })

    it('dodging the charge makes it miss and leaves the boar exhausted and open', () => {
      const world = place(roadWorld(), 5.5, -1)
      const entry = resolveScenario('approach the boar', world)
      expect(entry.state.combat?.aggressor).toBe('opponent')
      expect(entry.state.player.health).toBe(10) // the boar winds up; it does not bite on contact
      const dodged = resolveScenario('dodge', entry.state)
      expect(dodged.state.player.health).toBe(10) // charge missed entirely
      expect(dodged.state.combat?.opponents[0].exhausted).toBe(true)
      const hit = resolveScenario('strike the boar', dodged.state)
      expect(hit.state.combat?.opponents[0].health).toBe(8) // 12 - (3 blade + 1 exhausted opening)
      expect(hit.message).toMatch(/off-balance|opening/)
    })

    it('retreating from the windup also makes the charge miss', () => {
      const world = place(roadWorld(), 5.5, -3.4)
      const entry = resolveScenario('attack the boar', world)
      const retreated = resolveScenario('retreat', entry.state)
      expect(retreated.state.player.health).toBe(10)
      expect(retreated.state.combat?.opponents[0].exhausted).toBe(true)
    })

    it('a wounded boar flees and keeps away for the day; a killed boar stays dead', () => {
      const world = place(roadWorld(), 5.5, -5.1)
      world.creatures.find(c => c.id === 'track-boar')!.health = 4
      const fled = resolveScenario('attack the boar', world) // opening strike -> 1 HP -> bolts
      expect(fled.state.combat).toBeNull()
      expect(fled.state.flags).toContain('track_boar_fled')
      expect(resolveScenario('attack the boar', fled.state).accepted).toBe(false)

      const world2 = place(roadWorld(), 5.5, -5.1)
      world2.creatures.find(c => c.id === 'track-boar')!.health = 3
      const killed = resolveScenario('attack the boar', world2) // opening strike kills outright
      expect(killed.state.combat).toBeNull()
      expect(killed.state.creatures.find(c => c.id === 'track-boar')?.alive).toBe(false)
      expect(killed.state.flags).toContain('track_boar_dead')
      expect(resolveScenario('attack the boar', killed.state).message).toMatch(/boar is dead/)
    })
  })

  describe('the stray dog on the track (the first enemy — placement only)', () => {
    it('a new game places it on the road at full health', () => {
      const world = createWorld('Rowan', 'Wanderer')
      expect(world.creatures.find(c => c.id === 'road-dog')).toEqual({ id: 'road-dog', health: 8, alive: true })
    })

    it('an old save gains it through migration, wounds elsewhere untouched', () => {
      const saved = JSON.parse(JSON.stringify(createWorld('Rowan', 'Wanderer'))) as ReturnType<typeof createWorld>
      saved.creatures = saved.creatures.filter(c => c.id !== 'road-dog')
      saved.creatures.find(c => c.id === 'track-boar')!.health = 5
      const migrated = migrateWorldState(saved)
      expect(migrated.creatures.find(c => c.id === 'road-dog')).toEqual({ id: 'road-dog', health: 8, alive: true })
      expect(migrated.creatures.find(c => c.id === 'track-boar')?.health).toBe(5)
    })

    it('approaching it from the road entrance starts the existing dog fight — it lunges', () => {
      const world = place(roadWorld(), 0, -2) // where the player steps onto the Eastbound Track
      const entry = resolveScenario('approach the dog', world)
      expect(entry.state.combat?.opponents[0].id).toBe('road-dog')
      expect(entry.state.combat?.opponents[0].name).toBe('The stray dog')
      expect(entry.state.combat?.opponents[0].health).toBe(8) // the feral dog's existing stats, unchanged
      expect(entry.state.combat?.aggressor).toBe('opponent')
    })

    it('a wounded stray dog flees at the dog threshold and keeps away for the day', () => {
      const world = place(roadWorld(), 2.2, -2.5)
      world.creatures.find(c => c.id === 'road-dog')!.health = 4
      const fled = resolveScenario('attack the dog', world) // opening strike -> 1 HP -> bolts, like the quarry dog
      expect(fled.state.combat).toBeNull()
      expect(fled.state.flags).toContain('road_dog_fled')
      expect(resolveScenario('attack the dog', fled.state).accepted).toBe(false)
    })

    it('a killed stray dog stays dead, with the road_dog_dead flag', () => {
      const world = place(roadWorld(), 2.2, -2.5)
      world.creatures.find(c => c.id === 'road-dog')!.health = 3
      const killed = resolveScenario('attack the dog', world) // opening strike kills outright
      expect(killed.state.combat).toBeNull()
      expect(killed.state.creatures.find(c => c.id === 'road-dog')?.alive).toBe(false)
      expect(killed.state.flags).toContain('road_dog_dead')
      expect(resolveScenario('attack the dog', killed.state).message).toMatch(/stray dog is dead/)
    })
  })

  describe('shove and grapple', () => {
    it('shoving pushes the opponent back: it must spend its turn closing instead of biting', () => {
      const world = place(quarryWorld(), 3.4, -4.3)
      const entry = resolveScenario('attack the dog', world)
      const healthBefore = entry.state.player.health
      const shoved = resolveScenario('shove the dog', entry.state)
      expect(shoved.accepted).toBe(true)
      expect(shoved.message).toMatch(/shove it back/)
      expect(shoved.message).toMatch(/18 paces off/) // a full stride of new distance
      expect(shoved.state.player.health).toBe(healthBefore) // the dog closed on its turn; it did not bite
      expect(shoved.state.combat).not.toBeNull()
    })

    it('shoving an off-balance opponent knocks it prone and costs it a turn rising', () => {
      const world = place(quarryWorld(), 3.4, -1.0)
      world.player.inventory.push('smooth stone')
      let state = resolveScenario('attack the dog', world).state
      state = resolveScenario('throw the smooth stone at the dog', state).state // staggered -> recovers off-balance
      state = resolveScenario('close the distance', state).state
      const shoved = resolveScenario('shove the dog', state)
      expect(shoved.message).toMatch(/prone/)
      // The dog spent its turn rising instead of biting: player took no damage from the shove turn.
      expect(shoved.state.player.health).toBe(state.player.health)
      const hit = resolveScenario('close the distance', shoved.state)
      const struck = resolveScenario('strike the dog', hit.state)
      expect(struck.state.combat?.opponents[0].health).toBe(3) // 7 - (3 blade + 1 risen off-balance opening)... dog was at 7 after the stone
    })

    it('a rooted opponent cannot be shoved, and the attempt costs the turn', () => {
      const world = createWorld('Rowan', 'Wanderer'); place(world, 2.6, -0.9)
      const entry = resolveScenario('attack Bramble', world)
      const healthBefore = entry.state.player.health
      const shoved = resolveScenario('shove Bramble', entry.state)
      expect(shoved.accepted).toBe(true)
      expect(shoved.message).toMatch(/roots go deeper/)
      expect(shoved.state.player.health).toBe(healthBefore - 1) // Bramble used the turn you spent pushing
    })

    it('shoving from range is rejected without consuming the turn', () => {
      const world = place(quarryWorld(), 3.4, -1.0)
      const entry = resolveScenario('attack the dog', world)
      const shoved = resolveScenario('shove the dog', entry.state)
      expect(shoved.accepted).toBe(false)
      expect(shoved.message).toMatch(/Too far to shove/)
      expect(shoved.state.combat?.round).toBe(entry.state.combat?.round)
    })
  })

  describe('feint combo', () => {
    it('a landed feint pays off in damage on the next strike', () => {
      const world = place(quarryWorld(), 3.4, -4.3)
      const entry = resolveScenario('attack the dog', world) // dog at 5
      const feinted = resolveScenario('feint at the dog', entry.state)
      expect(feinted.message).toMatch(/next strike will find the opening/)
      const struck = resolveScenario('strike the dog', feinted.state)
      // Feint grants one combined opening bonus (not a duplicate bonus for off-balance + feint): 4 damage.
      // The dog reaches 1 HP and flees rather than being deleted by a two-action combo.
      expect(struck.state.combat).toBeNull()
      expect(struck.message).toMatch(/feint/)
      expect(struck.state.creatures.find(c => c.id === 'quarry-dog')?.alive).toBe(true)
      expect(struck.state.creatures.find(c => c.id === 'quarry-dog')?.health).toBe(1)
    })

    it('the feint window closes if the opponent takes a clean action first', () => {
      const world = place(quarryWorld(), 3.4, -4.3)
      let state = resolveScenario('attack the dog', world).state // dog 5
      state = resolveScenario('feint at the dog', state).state
      state = resolveScenario('wait', state).state // dog acts cleanly (bites): window closes
      const struck = resolveScenario('strike the dog', state)
      // No feint bonus (3 blade + 1 lingering off-balance opening = 4): the dog
      // drops to 1 HP and flees on its turn. The feint payoff is gone.
      expect(struck.state.creatures.find(c => c.id === 'quarry-dog')?.health).toBe(1)
      expect(struck.message).not.toMatch(/feint/)
    })
  })

  describe('weapon tiers and the heavy branch', () => {
    it('names the weapon and tiers damage: stick 2, blade 3, fists 1', () => {
      const stickWorld = place(quarryWorld(), 3.4, -4.3)
      stickWorld.player.inventory = ['sturdy stick', 'waterskin']
      const stickHit = resolveScenario('attack the dog', stickWorld)
      expect(stickHit.state.combat?.opponents[0].health).toBe(6) // 8 - 2
      expect(stickHit.message).toMatch(/sturdy stick cracks home/)
    })

    it('the heavy branch is picked up at the clearing, strikes for 2, and breaks on the second hit', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const picked = resolveScenario('pick up the heavy branch', world)
      expect(picked.accepted).toBe(true)
      expect(picked.state.player.inventory).toContain('heavy branch')
      const q = place(quarryWorld(), 3.4, -4.3)
      q.player.inventory = ['heavy branch', 'waterskin']
      const first = resolveScenario('attack the dog', q)
      expect(first.state.combat?.opponents[0].health).toBe(6) // 8 - 2
      expect(first.message).toMatch(/heavy branch cracks home/)
      const second = resolveScenario('strike the dog', first.state)
      expect(second.message).toMatch(/splits apart/)
      expect(second.state.player.inventory).not.toContain('heavy branch')
      const third = resolveScenario('strike the dog', second.state)
      expect(third.message).toMatch(/fist connects/) // back to bare hands
    })

    it('there is no heavy branch to pick up at the quarry', () => {
      const world = place(quarryWorld(), 0, 3)
      const result = resolveScenario('pick up a heavy branch', world)
      expect(result.accepted).toBe(false)
      expect(result.message).toMatch(/No fallen branch/)
    })

    it('the heavy branch cannot be thrown', () => {
      const world = place(quarryWorld(), 3.4, -1.0)
      world.player.inventory.push('heavy branch')
      const entry = resolveScenario('attack the dog', world)
      const thrown = resolveScenario('throw the heavy branch at the dog', entry.state)
      expect(thrown.accepted).toBe(false)
      expect(thrown.message).toMatch(/swinging weapon/)
    })
  })

  describe('opponent surrender', () => {
    const hurtDerren = () => { const w = place(quarryWorld(), -4, -2.3); w.npcs.find(n => n.id === 'derren-holt')!.health = 5; return w }

    it('an NPC at 2 HP offers surrender; accepting ends the fight with mercy recorded', () => {
      const entry = resolveScenario('attack Derren', hurtDerren()) // 5 - 3 = 2 -> offer
      expect(entry.state.combat).not.toBeNull()
      expect(entry.state.combat?.surrenderOffer).toBe(true)
      expect(entry.prompt).toMatch(/accept their surrender/)
      const accepted = resolveScenario('accept his surrender', entry.state)
      expect(accepted.state.combat).toBeNull()
      expect(accepted.state.flags).toContain('accepted_surrender_of_derren-holt')
      const derren = accepted.state.npcs.find(n => n.id === 'derren-holt')
      expect(derren?.alive).not.toBe(false)
      expect(derren?.health).toBe(2)
      expect(derren?.memories.some(m => /Surrendered/.test(m))).toBe(true)
      expect(accepted.state.journal.some(j => j.id === 'surrender-derren-holt')).toBe(true)
      expect(standing(accepted.state, 'quarry-keepers')).toBe(-1) // -2 attack, +1 mercy
    })

    it('refusing a surrender costs standing and the fight presses on with no second offer', () => {
      const entry = resolveScenario('attack Derren', hurtDerren())
      const refused = resolveScenario('refuse', entry.state)
      expect(refused.state.combat).not.toBeNull()
      expect(refused.state.combat?.surrenderOffer).toBe(false)
      expect(standing(refused.state, 'quarry-keepers')).toBe(-3) // -2 attack, -1 refusal
      const killed = resolveScenario('strike Derren', refused.state)
      expect(killed.state.combat).toBeNull()
      expect(killed.state.npcs.find(n => n.id === 'derren-holt')?.alive).toBe(false)
    })

    it('striking a yielded opponent is a refusal with its own standing cost', () => {
      const entry = resolveScenario('attack Derren', hurtDerren())
      const struck = resolveScenario('strike Derren', entry.state)
      expect(struck.message).toMatch(/had yielded/)
      expect(struck.state.npcs.find(n => n.id === 'derren-holt')?.alive).toBe(false)
      expect(standing(struck.state, 'quarry-keepers')).toBe(-5) // -2 attack, -1 striking the yielded, -3 kill (clamped)
    })

    it('hesitating lets the offer lapse without a standing cost — and without a second offer', () => {
      const entry = resolveScenario('attack Derren', hurtDerren())
      const lapsed = resolveScenario('observe Derren', entry.state)
      expect(lapsed.message).toMatch(/moment for mercy has passed/)
      expect(lapsed.state.combat?.surrenderOffer).toBe(false)
      expect(standing(lapsed.state, 'quarry-keepers')).toBe(-2) // unchanged
    })
  })

  describe('winded', () => {
    it('a long fight leaves the winner winded; the next fight\u2019s first strike lands soft; rest clears it', () => {
      const world = place(quarryWorld(), 3.4, -1.0)
      world.player.inventory.push('smooth stone')
      let state = resolveScenario('attack the dog', world).state
      state = resolveScenario('throw the smooth stone at the dog', state).state
      state = resolveScenario('close the distance', state).state
      state = resolveScenario('strike the dog', state).state
      const fin = resolveScenario('strike the dog', state) // kills on round 5
      expect(fin.state.flags).toContain('winded')
      // Next fight: the first strike is soft (3 - 1 = 2) and spends the windedness.
      const q2 = place(quarryWorld(), -4, -2.3)
      q2.flags = fin.state.flags
      q2.player.health = fin.state.player.health
      q2.player.inventory = fin.state.player.inventory
      const soft = resolveScenario('attack Derren', q2)
      expect(soft.state.combat?.opponents[0].health).toBe(10) // 12 - 2 soft blade
      expect(soft.message).toMatch(/winded/)
      expect(soft.state.flags).not.toContain('winded')
    })

    it('a short clean fight does not leave the player winded', () => {
      const world = place(quarryWorld(), 3.4, -4.3)
      const entry = resolveScenario('attack the dog', world)
      const fled = resolveScenario('flee', entry.state)
      expect(fled.state.flags).not.toContain('winded')
    })
  })
})

describe('live playtest fix round', () => {
  const quarryWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'quarry'; return w }
  const roadWorld = () => { const w = createWorld('Rowan', 'Wanderer'); w.scene = 'road'; w.player.location = 'The Eastbound Track'; return w }
  const place = (w: ReturnType<typeof createWorld>, x: number, z: number) => { w.player.x = x; w.player.z = z; return w }
  const lastNarrativePaces = (message: string) => {
    const matches = [...message.matchAll(/about (\d+) paces off/g)]
    return matches.length ? Number(matches[matches.length - 1][1]) : null
  }
  const statusPaces = (prompt: string) => Number(/about (\d+) paces off/.exec(prompt)?.[1])

  describe('item 1: narrative and status-line distances agree', () => {
    it('retreating from the boar windup: the missed charge ends where the text says, and the status line agrees', () => {
      const world = place(roadWorld(), 5.5, -3.4)
      const entry = resolveScenario('attack the boar', world)
      const retreated = resolveScenario('retreat', entry.state)
      expect(retreated.message).toMatch(/finds nothing there/)
      expect(retreated.state.combat?.opponents[0].exhausted).toBe(true)
      expect(retreated.state.player.health).toBe(10)
      // The last distance the narrative states is the distance the status line reports.
      expect(lastNarrativePaces(retreated.message)).not.toBeNull()
      expect(lastNarrativePaces(retreated.message)).toBe(statusPaces(retreated.prompt))
    })

    it('dodging the charge: the stated distance is the status-line distance', () => {
      const world = place(roadWorld(), 5.5, -3.4)
      const entry = resolveScenario('attack the boar', world)
      const dodged = resolveScenario('dodge', entry.state)
      expect(dodged.state.player.health).toBe(10)
      expect(lastNarrativePaces(dodged.message)).toBe(statusPaces(dodged.prompt))
    })

    it('closing on the dog: narrative distance equals status distance', () => {
      const world = place(quarryWorld(), 3.4, -0.6)
      const entry = resolveScenario('attack the dog', world)
      const closed = resolveScenario('close the distance', entry.state)
      expect(lastNarrativePaces(closed.message)).toBe(statusPaces(closed.prompt))
    })

    it('retreating from the dog: the dog closes, restates, and the status line agrees', () => {
      const world = place(quarryWorld(), 3.4, -0.6)
      const entry = resolveScenario('attack the dog', world)
      const retreated = resolveScenario('retreat', entry.state)
      expect(lastNarrativePaces(retreated.message)).toBe(statusPaces(retreated.prompt))
    })
  })

  describe('item 2: creature names lowercase mid-sentence', () => {
    it('the out-of-range entry text reads "But the territorial boar", never "But The…"', () => {
      const world = place(roadWorld(), 5.5, -3.4)
      const entry = resolveScenario('attack the boar', world)
      expect(entry.message).toMatch(/But the territorial boar is about/)
      expect(entry.message).not.toMatch(/But The territorial boar/)
      // The status line keeps the capital in its label position.
      expect(entry.prompt).toMatch(/The territorial boar: untouched/)
    })

    it('no combat message puts a capital "The" after a word or an em dash', () => {
      const world = place(quarryWorld(), 3.4, -0.6)
      world.player.inventory.push('smooth stone')
      const script = ['attack the dog', 'throw the smooth stone at the dog', 'close the distance', 'retreat', 'close the distance', 'shove the dog', 'strike the dog']
      let state = world as ReturnType<typeof createWorld>
      const texts: string[] = []
      for (const action of script) {
        const result = resolveScenario(action, state)
        texts.push(result.message, result.prompt)
        state = result.state
        if (!state.combat) break
      }
      const joined = texts.join('\n')
      expect(joined).not.toMatch(/[a-z—] The (feral dog|territorial boar)/)
      expect(joined).toMatch(/— the feral dog is now about/)
    })
  })

  describe('item 3: the dog flee check', () => {
    it('a dog at exactly 2 HP (its flee threshold) flees on its turn', () => {
      const world = place(quarryWorld(), 0, 3)
      world.creatures.find(c => c.id === 'quarry-dog')!.health = 2
      const entry = resolveScenario('attack the dog', world)
      expect(entry.state.combat).toBeNull() // it bolted on its first turn
      expect(entry.state.flags).toContain('quarry_dog_fled')
      const dog = entry.state.creatures.find(c => c.id === 'quarry-dog')!
      expect(dog.alive).toBe(true)
      expect(dog.health).toBe(2)
      expect(dog.fledDay).toBe(entry.state.day)
    })

    it('a dog staggered AT its threshold still flees — the stagger does not spend the flee turn', () => {
      const world = place(quarryWorld(), 3.4, -0.6)
      world.creatures.find(c => c.id === 'quarry-dog')!.health = 3
      world.player.inventory.push('smooth stone')
      const entry = resolveScenario('attack the dog', world)
      const thrown = resolveScenario('throw the smooth stone at the dog', entry.state) // 1 damage -> 2 HP, staggered
      expect(thrown.state.combat).toBeNull() // fled instead of recovering
      expect(thrown.state.flags).toContain('quarry_dog_fled')
      expect(thrown.state.creatures.find(c => c.id === 'quarry-dog')!.health).toBe(2)
    })

    it('the playtest sequence was correct: at 3 HP the dog does NOT flee, and the next strike kills it', () => {
      // Playtest damage: 1 (throw) + 4 (strike through the off-balance
      // opening) + 3 (strike) = 8 = the dog's full health. Before the
      // killing blow the dog stood at 3 HP — above its ≤2 flee
      // threshold — so fighting on was the designed behavior.
      const world = place(quarryWorld(), 3.4, -0.6)
      world.player.inventory.push('smooth stone')
      let state = resolveScenario('attack the dog', world).state
      state = resolveScenario('throw the smooth stone at the dog', state).state // dog: 7, staggered -> recovers off-balance
      state = resolveScenario('close the distance', state).state
      const bigHit = resolveScenario('strike the dog', state) // 3 blade + 1 opening = 4 -> dog at 3
      expect(bigHit.state.combat?.opponents[0].health).toBe(3)
      expect(bigHit.state.combat).not.toBeNull() // 3 HP > threshold: no flee, correctly
      expect(bigHit.state.flags).not.toContain('quarry_dog_fled')
      const kill = resolveScenario('strike the dog', bigHit.state) // 3 -> dead
      expect(kill.state.combat).toBeNull()
      expect(kill.state.creatures.find(c => c.id === 'quarry-dog')!.alive).toBe(false)
      expect(kill.state.flags).toContain('quarry_dog_dead')
    })
  })

  describe('item 7: look around describes the scene you are standing in', () => {
    it('at the clearing it describes the shack, the road, and the drag marks', () => {
      const world = createWorld('Rowan', 'Wanderer')
      const result = resolveScenario('look around', world)
      expect(result.message).toMatch(/shack's door hangs crooked/)
    })

    it('at the quarry it describes the quarry — no shack, no drag marks', () => {
      const world = place(quarryWorld(), 0, 3)
      const result = resolveScenario('look around', world)
      expect(result.message).toMatch(/Broken pillars ring the wide pit/)
      expect(result.message).not.toMatch(/shack/)
      expect(result.message).not.toMatch(/drag marks/)
    })

    it('on the track it describes the track — no shack', () => {
      const world = place(roadWorld(), 0, -2)
      const result = resolveScenario('look around', world)
      expect(result.message).toMatch(/eastbound track/)
      expect(result.message).not.toMatch(/shack's door hangs crooked/)
    })

    it('below ground it describes the passage and the chamber, not the surface', () => {
      const passage = createWorld('Rowan', 'Wanderer'); passage.scene = 'lower-passage'
      expect(resolveScenario('look around', passage).message).toMatch(/crystal/)
      const chamber = createWorld('Rowan', 'Wanderer'); chamber.scene = 'deep-chamber'
      const chamberLook = resolveScenario('look around', chamber)
      expect(chamberLook.message).toMatch(/altar/)
      expect(chamberLook.message).not.toMatch(/shack/)
    })
  })
})


describe('combat simulation smoke matrix', () => {
  const encounters = [
    { id: 'derren-holt', scene: 'quarry', x: -4, z: -2.3, action: 'attack Derren' },
    { id: 'mara-venn', scene: 'road', x: 1.5, z: -6.3, action: 'attack Mara' },
    { id: 'old-bramble', scene: 'clearing', x: 2.6, z: -1.2, action: 'attack Bramble' },
    { id: 'quarry-dog', scene: 'quarry', x: 3.4, z: -4.3, action: 'attack the dog' },
    { id: 'track-boar', scene: 'road', x: 5.5, z: -5, action: 'attack the boar' },
  ] as const

  const encounterWorld = (background: 'Wanderer' | 'Soldier' | 'Apprentice', encounter: typeof encounters[number]) => {
    const world = createWorld('Test Player', background)
    world.scene = encounter.scene
    world.player.location = encounter.scene === 'quarry' ? 'The Old Quarry' : encounter.scene === 'road' ? 'The Eastbound Track' : 'The Clearing'
    world.player.x = encounter.x
    world.player.z = encounter.z
    return world
  }

  it('starts a valid encounter against every combatant from every character background', () => {
    for (const background of ['Wanderer', 'Soldier', 'Apprentice'] as const) {
      for (const encounter of encounters) {
        const result = resolveScenario(encounter.action, encounterWorld(background, encounter))
        expect(result.accepted, background + ' vs ' + encounter.id + ': ' + result.message).toBe(true)
        expect(result.state.combat?.opponents[0].id, background + ' vs ' + encounter.id).toBe(encounter.id)
        expect(result.state.player.health).toBeGreaterThan(0)
        expect(result.state.time).toBe('18:00')
      }
    }
  })

  it('replays identical tactical choices to identical outcomes and never advances the world clock', () => {
    const scripts = [
      { encounter: encounters[0], moves: ['attack Derren', 'observe Derren', 'defend', 'strike Derren'] },
      { encounter: encounters[1], moves: ['attack Mara', 'observe Mara', 'retreat', 'close the distance'] },
      { encounter: encounters[2], moves: ['attack Bramble', 'observe Bramble', 'shout at Bramble', 'strike Bramble'] },
      { encounter: encounters[3], moves: ['attack the dog', 'defend', 'strike the dog', 'flee'] },
      { encounter: encounters[4], moves: ['attack the boar', 'observe the boar', 'dodge the charge', 'strike the boar'] },
    ] as const

    for (const { encounter, moves } of scripts) {
      const run = () => {
        let state = encounterWorld('Wanderer', encounter)
        for (const move of moves) {
          if (!state.combat) break
          state = resolveScenario(move, state).state
        }
        return state
      }
      const first = run()
      const second = run()
      expect(first).toEqual(second)
      expect(first.time).toBe('18:00')
      expect(first.minutesElapsed).toBe(1080)
      expect(first.player.health).toBeGreaterThan(0)
    }
  })
})


describe('combat balance benchmark', () => {
  type Background = 'Wanderer' | 'Soldier' | 'Apprentice'
  const dogAtMelee = (background: Background = 'Wanderer') => {
    const w = createWorld('Balance Tester', background)
    w.scene = 'quarry'; w.player.x = 3.4; w.player.z = -4.3
    return w
  }
  const boarAtRange = (background: Background = 'Wanderer') => {
    const w = createWorld('Balance Tester', background)
    w.scene = 'road'; w.player.x = 5.5; w.player.z = -3.5
    return w
  }
  const run = (world: ReturnType<typeof createWorld>, opening: string, moves: string[]) => {
    let state = resolveScenario(opening, world).state
    const transcript: string[] = []
    for (const move of moves) {
      if (!state.combat) break
      const result = resolveScenario(move, state)
      transcript.push(result.message)
      state = result.state
    }
    return { state, transcript }
  }

  it('compares direct, defensive, information, and feint play against the quarry dog', () => {
    const strategies = [
      { name: 'direct', moves: ['strike the dog', 'strike the dog'] },
      { name: 'brace', moves: ['defend', 'strike the dog', 'strike the dog'] },
      { name: 'observe', moves: ['observe the dog', 'strike the dog', 'strike the dog'] },
      { name: 'feint', moves: ['feint at the dog', 'strike the dog'] },
    ]
    const report = strategies.map(strategy => {
      const result = run(dogAtMelee(), 'attack the dog', strategy.moves)
      return { strategy: strategy.name, hp: result.state.player.health, enemyHp: result.state.combat?.opponents[0].health ?? 0, ending: result.state.combat ? 'still fighting' : result.state.flags.find(flag => /quarry_dog_dead|quarry_dog_fled|fled_from|defeated_by/.test(flag)) ?? 'ended', turns: result.transcript.length }
    })
    console.info('[combat-balance] quarry dog', JSON.stringify(report))
    expect(report.every(row => row.hp > 0)).toBe(true)
    expect(report.find(row => row.strategy === 'feint')?.ending).toBe('quarry_dog_fled')
    expect(report.find(row => row.strategy === 'direct')?.ending).toBe('quarry_dog_fled')
    expect(report.find(row => row.strategy === 'feint')?.hp).toBeGreaterThanOrEqual(report.find(row => row.strategy === 'direct')?.hp ?? 0)
  })

  it('compares dodge and brace against the boar\'s telegraphed charge', () => {
    const dodge = run(boarAtRange(), 'attack the boar', ['dodge', 'strike the boar', 'strike the boar'])
    const brace = run(boarAtRange(), 'attack the boar', ['defend', 'strike the boar', 'strike the boar'])
    const report = [
      { strategy: 'dodge', hp: dodge.state.player.health, enemyHp: dodge.state.combat?.opponents[0].health ?? 0, ending: dodge.state.combat ? 'still fighting' : 'ended' },
      { strategy: 'brace', hp: brace.state.player.health, enemyHp: brace.state.combat?.opponents[0].health ?? 0, ending: brace.state.combat ? 'still fighting' : 'ended' },
    ]
    console.info('[combat-balance] boar charge', JSON.stringify(report))
    expect(dodge.state.player.health).toBeGreaterThan(brace.state.player.health)
    expect(dodge.state.player.health).toBe(8) // the charge misses; the boar still lands two ordinary bites
  })

  it('checks each background has a distinct sensible response to a hard human opponent', () => {
    const strategies: { background: Background; moves: string[]; expectedFlag: string }[] = [
      { background: 'Wanderer', moves: ['feint at Derren', 'strike Derren', 'strike Derren', 'strike Derren'], expectedFlag: 'killed_derren-holt' },
      { background: 'Soldier', moves: ['defend', 'strike Derren', 'strike Derren', 'strike Derren'], expectedFlag: 'killed_derren-holt' },
      { background: 'Apprentice', moves: ['flee'], expectedFlag: 'fled_from_derren-holt' },
    ]
    const report = strategies.map(strategy => {
      const w = createWorld('Balance Tester', strategy.background)
      w.scene = 'quarry'; w.player.x = -4; w.player.z = -2.3
      const result = run(w, 'attack Derren', strategy.moves)
      return { background: strategy.background, hp: result.state.player.health, expectedOutcome: strategy.expectedFlag, achieved: result.state.flags.includes(strategy.expectedFlag), combatEnded: !result.state.combat }
    })
    console.info('[combat-balance] Derren by background', JSON.stringify(report))
    expect(report.every(row => row.hp > 0 && row.achieved && row.combatEnded)).toBe(true)
  })
})


describe('local natural-language command coverage', () => {
  it('understands alternate ways to inspect the scene and check inventory', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const look = resolveScenario('I have a look around', world)
    expect(look.accepted).toBe(true)
    expect(look.message).toMatch(/shack|road|drag marks/i)

    const inventory = resolveScenario('What am I carrying?', world)
    expect(inventory.accepted).toBe(true)
    expect(inventory.message).toMatch(/carrying/i)
    expect(inventory.message).toContain('hunting knife')
  })

  it('understands conversational wording for speaking with a character', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.player.x = 2.6
    world.player.z = -1.2
    const result = resolveScenario('I would like to speak with the bush', world)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).toContain('met_bramble')
    expect(result.message).toMatch(/Bramble|branches|shrub/i)
  })

  it('understands pickup phrasing without changing the item rules', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('I scoop up a fallen branch', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.inventory).toContain('heavy branch')
  })

  it('understands handing an item to a character', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'road'
    world.player.location = 'The Eastbound Track'
    world.player.x = 1.5
    world.player.z = -7.2
    world.player.inventory.push('blue scarf')
    const result = resolveScenario('I hand the blue scarf over to Mara', world)
    expect(result.accepted).toBe(true)
    expect(result.state.player.inventory).not.toContain('blue scarf')
    expect(result.state.flags).toContain('returned_scarf')
  })

  it('understands putting the orange fragment into the sealed door', () => {
    const world = createWorld('Rowan', 'Wanderer')
    world.scene = 'lower-passage'
    world.player.location = 'The Lower Passage'
    world.player.x = 0
    world.player.z = -8
    world.player.inventory.push('orange glass fragment')
    const result = resolveScenario('I put the orange fragment into the door', world)
    expect(result.accepted).toBe(true)
    expect(result.state.flags).toContain('stone_door_open')
  })

  it('does not reinterpret unrelated sentences as actions', () => {
    const world = createWorld('Rowan', 'Wanderer')
    const result = resolveScenario('The rain is getting heavier and the road is quiet', world)
    expect(result.accepted).toBe(false)
    expect(result.state.player.inventory).toEqual(world.player.inventory)
    expect(result.state.scene).toBe(world.scene)
  })
})
