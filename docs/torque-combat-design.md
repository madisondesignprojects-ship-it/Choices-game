# Design: strategic turn-based combat for Wayward World

Status: v1 implemented in `src/engine.ts` (combat section) on branch
`torque/validator-journal-fix`. Jacob's direction: "a unique battling
system" that is *strategic turn-based combat*, native to this game's
typed-action engine. No dice anywhere: every outcome is computed from
world state the player can see and change — distance, held items,
terrain, status effects the player created, faction standing, and HP.
Every result explains *why* it worked or failed.

## How a fight starts (from the world, not a menu)

Combat state lives in `GameState.combat` (`CombatState | null`) and is
saved/loaded with the rest of the world; old saves migrate to
`combat: null`. Three entry points, all deterministic:

1. **The player attacks a present, living NPC** — "attack Derren",
   "stab Mara", "fight the keeper". The named target must share the
   player's scene; cross-scene targets get the usual travel-first
   rejection, absent/dead targets are refused outright.
2. **The feral dog at the quarry lunges** — a creature (tracked in
   `GameState.creatures`, *not* in the NPC list, so schedules, NPC
   cards, and the migration tests are untouched) holds the pit's east
   side at (3.4, -5.2). Approaching it (an approach command resolves
   to arm's reach) makes it attack: it gets one opening strike, then
   round 1 is the player's. Attacking it from range also starts the
   fight, with the player as aggressor.
3. **Derren snaps** — threatening Derren again while Quarry Keepers
   standing is already hostile (≤ −2) and he carries a wrong
   (`derren_wronged`) starts a fight with Derren as aggressor. This is
   the existing threat/apology economy reaching its stated end.

Attacking an NPC is an act the world remembers: −2 standing with their
faction (announced in the outcome text, via `changeFactionStanding`),
−2 trust, and a memory. Killing one costs −3 more.

## Turn structure

One typed action per turn through the normal input box. Resolution
order inside a turn:

1. The player's action resolves (or is rejected — **a rejected action
   never consumes the turn**, matching exploration rules; the fight
   state is returned unchanged).
2. If the fight continues, the opponent takes its turn.
3. The next round opens with a status prompt: round number, player HP,
   opponent condition (Untouched / Scratched / Hurt / Badly hurt / At
   the edge), distance in paces, and any live state (braced, high
   ground, opponent staggered).

Combat ends on: opponent dead (victory), opponent yields, opponent
flees (the dog), negotiated stand-down, player flees, player
surrenders, player driven off (subdued by a friendly-standing NPC), or
player defeated.

## The player's tactics

| Tactic | Rule |
| --- | --- |
| Strike | Melee only (≤ 1.3 units). Blade (knife/dagger/sword in inventory) = 3 damage; bare hands = 1. Striking a staggered or distracted opponent deals +1 ("you press the opening"). Out of range is a free rejection that says exactly that and names the fix. |
| Throw | Needs something throwable *in hand*: pocketed smooth stone / sturdy stick / pinecone (1 damage + **stagger**), or your blade if you name it (2 damage, weapon leaves your hand until the fight ends — recovered if you win, stand down, or yield; lost if you flee or fall). Range ≤ 7 units. Story items are refused, same as exploration. High ground adds +1 damage. |
| Close / retreat | Movement is a *turn*, unlike exploration auto-approach. Close moves one stride (2.6 units) toward the opponent; retreat moves one stride away. Closing into a telegraphed strike is a real risk. |
| Flee | At range (> melee): clean escape. In melee vs a staggered/distracted opponent: clean escape. In melee vs a ready opponent: a parting strike lands first — survive it and you're out; don't, and the fight ends in defeat. High ground counts as out of reach (you scramble down and run). |
| Defend / brace | Covers the *next* opponent turn only: incoming strike damage is reduced by 2 (minimum 0); with a wooden shield it is reduced by 3 instead. |
| Observe / wait | Reveals the opponent's intent — the exact decision the opponent AI will execute this turn (close, strike, recover, yield, flee, hold) — and if the intent is a strike, you are *readied*: that strike deals −1 ("you saw it coming"). Waiting without observing gives no read. |
| Shout / distract | The opponent is **distracted**: its next turn is spent shaking it off. Sets up a free strike (+1), a clean flee, or a negotiation. |
| Climb / use the ground | Quarry: a broken pillar. Clearing/road: a pine. High ground: opponent strikes deal −1, your throws +1, but you cannot strike from up there — throw, shout, or climb down (each a turn). Underground scenes refuse, honestly (sheer walls), like exploration climbing. |
| Negotiate | NPCs only (the dog gets a plain refusal, turn not consumed). Trusted standing (≥ +2): always heard. Friendly (+1): heard if they are at ≤ 75% health, or if you have dealt no damage yet this fight (a talk-first attempt). Neutral (0): heard only when they are losing (≤ 25%). Hostile (< 0): refused, and the refusal costs your turn — they press the attack. Player surrender: accepted at standing ≥ 0 (you walk away, flagged), refused below that. |
| Use an item | Drink from the waterskin: honest — no healing, but a turn spent steadying yourself (opponent acts). Minor healing: only with the existing `minor magic` skill, +2 HP, **once per fight** (the exploration cast branch is bypassed in combat so its unlimited out-of-fight use can't be imported). Eating mid-fight is refused. |

## The opponent, on the same rules

One deterministic decision function (`decideOpponentIntent`) drives
both the telegraph (observe) and the actual turn, so what you are told
is what happens:

1. Staggered → spends the turn recovering (stagger cleared).
2. Distracted → spends the turn shaking it off (distraction cleared).
3. Yield check (NPCs): positive standing yields at ≤ 50% health,
   neutral at ≤ 25%, hostile never yields. The dog flees at ≤ 25%.
4. Rooted (Old Bramble) and out of range → holds, lashing at air.
5. Out of melee range → closes one stride.
6. In range → strikes.

Opponent strikes read the same world: your brace, your high ground,
and your observe-read each reduce the damage, and the text says which
and by how much. Damage: Derren 3 (keeper's tool), Mara 2, the dog 2,
Bramble 1. A **friendly-standing NPC (≥ +1) will not kill you**: a
strike that would drop you to 0 instead leaves you at 1 HP and ends
the fight with you driven off. A hostile one finishes the job —
defeat.

## Consequences that persist

- HP is real on both sides: NPC health is written back to
  `NPCState.health` (new optional field; undefined = full), the dog's
  to `GameState.creatures`. A yielded opponent stays hurt. Dead is
  dead: `NPCState.alive = false`, a world flag, and every later
  interaction with that NPC is refused by a dead-target guard in the
  resolver ("The dead can't answer") — inspect gets a somber look
  instead. No resurrection path exists.
- Victory by kill: journal **Discovery** entry + world event +
  standing consequences above. Defeat: player wakes at 2 HP in the
  same scene, flag `defeated_by_<id>`, journal Discovery ("a hard
  lesson"), world event. Yield / negotiated / fled endings write
  flags (`yielded_<id>`, `negotiated_with_<id>`, `fled_from_<id>`,
  `surrendered_to_<id>`, `driven_off_by_<id>`) and NPC memories/mood.
- Combat does not advance the world clock (a fight is minutes; the
  label clocks the exploration layer uses would desync) and does not
  auto-approach: the `resolveScenario` wrapper bypasses its
  exploration auto-approach entirely while `combat` is active.

## Numbers (all deterministic)

Melee range 1.3 · throw range 7.0 · stride 2.6 · dog lunge range 1.6.
Player: blade 3, fists 1, thrown stone/stick/pinecone 1 + stagger,
thrown blade 2. Opponents: Derren HP 12 / dmg 3, Mara HP 9 / dmg 2,
dog HP 8 / dmg 2, Bramble HP 6 / dmg 1. Brace: halve (round down), or
−3 with a shield. High ground: −1 taken, +1 thrown. Readied: −1.

## Not in v1 (future work)

- **One opponent at a time.** The state shape holds a list, but entry
  points only ever create one; pack fights (dog + keeper) are future.
- No companions or allies in combat.
- No tactical grid: distance is a single number per opponent, and
  directional movement in combat ("step north") is refused with
  guidance — close/retreat are the movement verbs.
- NPCs other than Derren don't initiate fights (Mara flees trouble in
  fiction; a provoked-Mara entry is future work).
- The dog is a single placed creature, not a wildlife system; it does
  not roam, respawn, or hunt the player between scenes.
- No combat-specific UI: status rides in the prompt line and the
  existing HP display, per the current division of labor on visuals.
