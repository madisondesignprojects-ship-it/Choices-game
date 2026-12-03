# Design notes: faction standing & offscreen resolution

Status: **section 1 (faction standing) IMPLEMENTED on this branch** — see
"Implemented" at the end of section 1. Section 2 remains notes only: it
overlaps ChatGPT's world-simulation workstream, so it stays a coordination
document, not an implementation.

## 1. Faction standing

### What the code already does

- `GameState.factions` holds three factions (`roadfolk`, `quarry-keepers`,
  `old-road`), each with a `standing` clamped to −5…+5 by
  `changeFactionStanding` in `src/engine.ts`.
- Standing **does** move in the current source (0.7.x), contrary to the
  0.5.0 playtest where it never moved from 0/0/0:
  - Helping Mara: Roadfolk +1; returning Tomas's scarf: Roadfolk +2;
    threatening Mara: Roadfolk −2.
  - Helping Derren: Quarry Keepers +1; threatening Derren: −2.
  - Hearing Old Bramble's road clue: Keepers of the Old Road +1.
  - `changeFactionStanding` also posts a world event when standing changes,
    and standings survive save migration.
- Tests cover the Mara/Derren help cases (`engine.test.ts`).

### Why it still *felt* dead in play

- Every standing change sits behind the proximity/conversation gates that
  blocked the playtest, so a player who never reaches an NPC never sees a
  number move. The validator/journal fixes on this branch attack that
  upstream problem.
- Standing is display-only today: no NPC, price, gate, or story beat reads
  `standing` (or NPC `trust`, beyond Derren withholding winch instructions
  and Mara withholding Tomas details at negative trust). Numbers that
  nothing consumes feel inert even when they move.

### Proposed minimal approach (for Chat's NPC-intelligence pass)

1. Pick **one** readable consequence per faction for the current story
   slice — e.g. Roadfolk ≥ +2: Mara volunteers the lower-passage lead
   without being asked; Quarry Keepers ≤ −2: Derren refuses conversation
   until an apology (pattern already exists for trust); Old Road ≥ +1:
   Bramble offers one extra rumor.
2. Surface the *reason* when standing changes (the world event exists;
   echo it in the resolution message so the player connects action → effect).
3. Do not add new factions or a decay system until one consequence per
   faction is playable end to end.

### Implemented (this branch)

- `changeFactionStanding` returns a feedback sentence (faction, direction,
  new standing, reason) that every standing-moving action appends to its
  outcome message — no more silent number changes. Standing-moving actions
  that were repeatable (offering help to Mara/Derren, Bramble's road clue)
  now grant standing only the first time, so standing can't be ground.
- Tiers derive from saved standing at resolution time (`standingOf` /
  `standingTier`: hostile ≤−2, wary −1, neutral 0, friendly +1, trusted
  ≥+2). Derren's and Mara's introductions and idle remarks vary by tier.
- Positive gate: Roadfolk ≥ +2 → Mara volunteers the lower-passage lead
  (sets `mara_lower_passage_lead`, which the winch accepts as knowledge).
  Old Road ≥ +1 → Bramble volunteers the extra `bramble-keepers-cache`
  rumor.
- Negative gate: Quarry Keepers ≤ −2 → Derren refuses all conversation
  except an apology; the refusal names the repair.
- Repair: threatening an NPC sets a "wronged" flag (`derren_wronged` /
  `mara_wronged`); apologizing to that NPC while their faction's standing
  is negative clears the flag and restores +1 standing — once per wrong,
  so apologies can't be farmed. A fresh threat opens a fresh debt.

## 2. Offscreen resolution ("what happened while you were away")

### What the code already does

- `advanceWorldTime(state, minutes)` in `src/engine.ts` is the offscreen
  engine: it steps hour by hour, applies NPC schedules (activity, position,
  energy recovery, goal progress), records schedule-change events, handles
  day rollover, and caps the event log at 12.
- `App.tsx` calls it for elapsed real time and for offline time on load
  (capped at 7 days), and `migrateWorldState` restores saves into it.
- Per Jacob's design call, the world does **not** need true simulation:
  fake what the player can't check; only simulate what is cheap.

### Gaps worth coordinating

- Offscreen resolution is schedule-only: NPCs move and rest, but no story
  state changes while away — flags, journal entries, rumors, and faction
  standing are frozen until the player acts. Nothing ever *resolves*
  offscreen (a rumor never expires, a search never progresses visibly
  beyond `goalProgress`).
- Events are generated only for NPC activity changes and standing changes;
  there is no hook where a world-simulation pass could post "something
  happened at the quarry while you were gone."

### Proposed minimal approach (for Chat's world-simulation pass)

1. Add a single `resolveOffscreen(state, elapsedMinutes)` hook called from
   `advanceWorldTime` (or right after it in `App.tsx`) that receives the
   same elapsed-minutes budget — one integration point, no new clocks.
2. Inside it, resolve only **pre-declared, data-shaped** outcomes: e.g. a
   rumor whose `dayHeard` is several days old can expire via the
   `resolveRumor(state, id, 'expired')` helper added on this branch;
   an NPC's `goalProgress` hitting 100 can post one world event. Outcomes
   are dictated/assumed, not simulated — consistent with the design rule.
3. Write every offscreen outcome to the world event feed (and the journal
   where it touches the player), so the player can always audit what the
   world claims happened. Never contradict a recorded fact.

## Coordination note

The journal/rumor helpers on this branch (`hearRumor`, `resolveRumor`,
`addJournal`-style entries with day/time and status) were shaped so both
proposals above can build on them without another data migration.
