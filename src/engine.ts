import { editDistance, interpretPlayerIntent } from './intent'
export type NPCScheduleEntry = {
  startHour: number
  endHour: number
  activity: string
  x: number
  z: number
  resting?: boolean
  goalAligned?: boolean
}

export type NPCState = {
  id: string
  name: string
  role: string
  goal: string
  mood: string
  activity: string
  x: number
  z: number
  trust: number
  memories: string[]
  factionId: string
  needs?: { energy: number }
  relationships?: Record<string, number>
  schedule?: NPCScheduleEntry[]
  goalProgress?: number
  /** Combat wear: current health when it differs from the NPC's full
   * combat health (see OPPONENT_STATS). Undefined means unhurt. */
  health?: number
  /** False once the NPC has been killed. Death is permanent: the
   * resolver refuses every later interaction with a dead NPC. */
  alive?: boolean
  /** True once the NPC has left the world for good (Stage 1: Mara
   * at dawn of day 2, when no trust was earned). A gone NPC keeps no
   * schedule, draws no actor, answers no tile and no talk — the
   * departure is final, and the world must not walk her back. */
  gone?: boolean
}

export type FactionState = { id: string; name: string; goal: string; standing: number }
export type JournalCategory = 'lead' | 'commitment' | 'rumor' | 'discovery'
export type JournalEntryStatus = 'open' | 'resolved' | 'confirmed' | 'false'
export type JournalEntry = { id: string; category: JournalCategory; title: string; text: string; day: number; time: string; status: JournalEntryStatus }
export type RumorStatus = 'open' | 'confirmed' | 'false' | 'expired'
export type RumorState = { id: string; source: string; claim: string; truth: 'true' | 'false' | 'unresolved'; dayHeard: number; status: RumorStatus; linkedEntities: string[]; location?: string }
/** Rumors are content data, not code: add new rumors here (or pass the same
 * shape to hearRumor) and the journal, save system, and resolution flow pick
 * them up without new branches in the resolver. */
export const RUMOR_CATALOG: Record<string, Omit<RumorState, 'dayHeard' | 'status'>> = {
  'bramble-three-figures': { id: 'bramble-three-figures', source: 'Old Bramble', claim: 'Three people came through before the rain. Two carried a stretcher; the third kept looking back toward the quarry.', truth: 'unresolved', linkedEntities: ['old-bramble'], location: 'The Old North Road' },
  'quarry-lights-storm': { id: 'quarry-lights-storm', source: 'Derren Holt', claim: 'The quarry lights began after a storm three weeks ago. The pillars ring when they move, and the ground shifts beneath them.', truth: 'true', linkedEntities: ['derren-holt', 'strange-light'], location: 'The Old Quarry' },
  'bramble-keepers-cache': { id: 'bramble-keepers-cache', source: 'Old Bramble', claim: 'The old keepers sealed a supply cache beneath the milestone east of the clearing before the road was abandoned, and never came back for it.', truth: 'unresolved', linkedEntities: ['old-bramble'], location: 'The Old North Road' },
}
export type WorldEvent = { id: string; day: number; time: string; description: string }
/** A non-NPC creature whose state must persist outside the NPC list
 * (the feral dog at the quarry). Kept out of `npcs` so schedules, NPC
 * panels, and migration counts are untouched. */
export type CreatureState = { id: string; health: number; alive: boolean; /** The day on which the creature fled a fight: it keeps away
   * for the rest of that day and cannot be re-engaged until the day
   * rolls over. Undefined when it has never fled (or has returned). */
  fledDay?: number;
  /** Where the creature died, recorded at the killing blow. A creature
   * has no schedule to carry its position, so without this the corpse
   * could only be drawn back at its home post — the body teleported
   * away from the ground the story said it fell on. Undefined while
   * alive (and in old saves): the corpse rests at its home post. */
  x?: number; z?: number }
export type CombatIntent = 'close' | 'strike' | 'recover' | 'distracted' | 'yield' | 'flee' | 'hold' | 'rise' | 'windup' | 'charge'
export type CombatOpponent = {
  id: string; name: string; kind: 'npc' | 'beast'; factionId: string | null;
  health: number; maxHealth: number; damage: number; x: number; z: number;
  rooted: boolean; staggered: boolean; distracted: boolean;
  /** Set when a stagger/distraction has cost the opponent its turn:
   * it is back in the fight, but still off-balance for one strike. */
  offBalance: boolean;
  /** Knocked down by a shove: costs the opponent its next action
   * getting back up, and leaves it off-balance once it rises. */
  prone?: boolean;
  /** The boar has telegraphed its charge and will deliver it on its
   * next action unless the fight ends first. */
  charging?: boolean;
  /** After a charge that missed: the boar is blown and spends its
   * next action recovering, like a stagger. */
  exhausted?: boolean;
  /** How many attention tricks (shout/feint) this opponent has fallen
   * for in this fight. They learn: after two, the trick stops working. */
  distractCount?: number;
  /** A landed feint has pulled this opponent's guard out of line: the
   * player's next strike (before the opponent next acts cleanly)
   * deals bonus damage. */
  feintExposed?: boolean;
  /** This opponent offered surrender at death's door and it was
   * refused or let lapse: they will not offer again. */
  surrenderRefused?: boolean;
}
export type CombatState = {
  round: number; scene: string; aggressor: 'player' | 'opponent';
  opponents: CombatOpponent[];
  playerBraced: boolean; playerReadied: boolean; playerHighGround: boolean;
  healUsed: boolean; thrownWeapon: string | null; playerDamageDealt: number;
  /** Set by dodge/evade: a charging opponent misses a dodging player. */
  playerDodged?: boolean;
  /** Set by close/retreat/climb-down this round: a charge aimed at
   * where the player stood finds empty ground. */
  playerMoved?: boolean;
  /** An NPC opponent at ≤2 HP has yielded and is waiting on the
   * player's word: accept their surrender, or refuse and press on. */
  surrenderOffer?: boolean;
  /** Hard blows landed with the heavy branch this fight: it breaks
   * on the second. */
  branchHits?: number;
  /** Total damage the player has taken this fight (drives "winded"). */
  playerDamageTaken?: number;
  /** Where the player stood when the current turn began. A boar's
   * charge is aimed at this ground: if the player dodges or moves,
   * the charge spends itself there instead of tracking the player to
   * their new position (which made the narrative report one distance
   * and the status line another). */
  turnStartX?: number;
  turnStartZ?: number;
}

export type GameState = {
  player: { name: string; background: string; skills: string[]; inventory: string[]; health: number; maxHealth: number; rightArm: boolean; location: string; x: number; z: number; motivation: string };
  day: number; chapter: number; time: string; minutesElapsed: number; flags: string[]; history: string[]; scene: string; npcs: NPCState[]; events: WorldEvent[]; factions: FactionState[]; journal: JournalEntry[]; rumors: RumorState[]; combat: CombatState | null; creatures: CreatureState[];
  /** Set when the engine's last response asked the player a yes/no
   * question about one specific action ("Do you descend?"). The
   * player's next input confirms it (the stored command is resolved
   * again against the then-current world, so it still has to be
   * legal), declines it, or clears it by doing anything else. It
   * never survives more than one input. */
  pendingAction?: { command: string; label: string } | null;
  /** Set by a bare "investigate": the ids of the investigable things
   * just listed, waiting for the player to pick one. The next input
   * is matched against that list; anything else clears it. */
  pendingInvestigate?: string[] | null;
  /** Bookkeeping for the world-talks-back systems: day numbers,
   * encounter counts, per-scene beat watermarks. Numbers only, so
   * an old save simply starts with an empty ledger. */
  eventState?: Record<string, number>;
  /** Ids of things the player has already investigated. Investigated
   * things answer with a recall instead of the original text and
   * drop out of the bare-"investigate" list. Saved with the world. */
  investigated?: string[];
};
export type Resolution = { accepted: boolean; message: string; prompt: string; state: GameState };
type IntentWorldEntity = { id: string; name: string; aliases: string[]; x: number; z: number }
const getIntentWorldEntities=(s:GameState):IntentWorldEntity[]=>[
 ...s.npcs.filter(npc => !npc.gone).map(npc=>({id:npc.id,name:npc.name,aliases:[npc.role,...npc.role.split(" "),npc.id.replace(/-/g," "),...npc.name.split(" "),...(npc.id==="old-bramble"?["bush"]:[])],x:npc.x,z:npc.z})),
 ...(s.scene==="quarry"&&(s.creatures??[]).some(creature=>creature.id==="quarry-dog"&&creature.alive&&creature.fledDay!==s.day)?[{id:"quarry-dog",name:"the feral dog",aliases:["dog","feral dog","hound","mutt","beast","animal"],x:3.4,z:-5.2}]:[]),
 ...(s.scene==="road"&&(s.creatures??[]).some(creature=>creature.id==="track-boar"&&creature.alive&&creature.fledDay!==s.day)?[{id:"track-boar",name:"the territorial boar",aliases:["boar","territorial boar","tusker","pig","sow","beast","animal"],x:5.5,z:-6}]:[]),
 ...(s.scene==="road"&&(s.creatures??[]).some(creature=>creature.id==="road-dog"&&creature.alive&&creature.fledDay!==s.day)?[{id:"road-dog",name:"the stray dog",aliases:["dog","stray dog","feral dog","hound","mutt","beast","animal"],x:2.2,z:-3.4}]:[]),
 /* The milestone east of the clearing: a real, approachable thing
  * in both surface scenes that share this stretch of road. */
 ...((s.scene==="clearing"||s.scene==="road")?[{id:"milestone",name:"the milestone",aliases:["milestone","marker stone","mile stone"],x:6.5,z:-2}]:[]),
 /* A shadowing stray is PRESENT at the edges of the clearing and
  * the quarry rim — close enough to see, never close enough to
  * corner. It is deliberately NOT an intent entity: it keeps its
  * distance (the approach handler answers for it), and a fight with
  * it can only start on its own ground, the track. */

 {id:"shack",name:"the shack",aliases:["shack","door","house"],x:-4.1,z:-1.8},
 {id:"quarry",name:"the old quarry",aliases:["quarry","stone pit"],x:0,z:-9},
 {id:"winch",name:"the winch",aliases:["winch","gear","mechanism"],x:-2.8,z:-2.5},
 {id:"blue-scarf",name:"the blue scarf",aliases:["scarf","blue cloth","tomas's scarf"],x:1.4,z:-3.5},
 {id:"strange-light",name:"the strange light",aliases:["light","glow","glimmer","orb","pillar"],x:-1.5,z:-5.5},
 {id:"lower-passage",name:"the lower passage",aliases:["lower passage","passage below","underground passage"],x:0,z:-9},
 {id:"scratched-writing",name:"the scratched writing",aliases:["scratched writing","writing","footprints","notebook"],x:-3.8,z:-4},
 {id:"rune-door",name:"the rune door",aliases:["rune door","stone door","sealed door","stone gate"],x:0,z:-10},
 {id:"altar",name:"the altar",aliases:["altar","tablet","inscription"],x:0,z:-5},
];

const add=(s:GameState,f:string)=>{if(!s.flags.includes(f))s.flags.push(f)};
/** Changes a faction's standing and returns a plain-language feedback
 * sentence for the resolution message, or null when nothing changed (the
 * change was clamped away). The world event is still recorded; the
 * returned sentence is what makes the change visible in play. All
 * standing consequences read standingOf() at resolution time, so they
 * derive from the saved standing and can never desync. */
const changeFactionStanding=(s:GameState,id:string,amount:number,reason?:string):string|null=>{const faction=s.factions.find(f=>f.id===id);if(!faction)return null;const previous=faction.standing;faction.standing=Math.max(-5,Math.min(5,faction.standing+amount));if(faction.standing===previous)return null;recordWorldEvent(s,`Your standing with ${faction.name} is now ${faction.standing>0?"+":""}${faction.standing}.`);const signed=faction.standing>0?`+${faction.standing}`:`${faction.standing}`;return `Your standing with ${faction.name} ${faction.standing>previous?"improves":"worsens"} to ${signed}${reason?` — ${reason}`:""}.`};
const standingOf=(s:GameState,id:string):number=>s.factions.find(f=>f.id===id)?.standing??0;
/** How much of the ancient writing the player can currently read:
 * one stage per distinct orange fragment carried. Knowledge as
 * progression — the stone does not change; what you hold does. */
const inscriptionStage=(s:GameState):number=>(s.player.inventory.includes("orange glass fragment")?1:0)+(s.player.inventory.includes("veined orange fragment")?1:0);
const standingTier=(standing:number):"hostile"|"wary"|"neutral"|"friendly"|"trusted"=>standing<=-2?"hostile":standing<0?"wary":standing===0?"neutral":standing>=2?"trusted":"friendly";
const withStandingNote=(message:string,note:string|null):string=>note?`${message} ${note}`:message;
const recordWorldEvent=(s:GameState,description:string)=>{s.events.unshift({id:`${s.minutesElapsed}-${s.events.length}-${description.slice(0,12)}`,day:s.day,time:s.time,description});s.events=s.events.slice(0,12)};
const addJournal=(s:GameState,entry:Omit<JournalEntry,'day'|'time'>)=>{if(!s.journal.some(existing=>existing.id===entry.id))s.journal.push({...entry,day:s.day,time:s.time})};
const setJournalStatus=(s:GameState,id:string,status:JournalEntryStatus)=>{const entry=s.journal.find(existing=>existing.id===id);if(entry)entry.status=status};
/** Records a rumor the player has heard: it lands in the rumor model and as
 * a Rumor entry in the journal. Re-hearing the same rumor changes nothing. */
export const hearRumor=(s:GameState,rumor:Omit<RumorState,'dayHeard'|'status'>)=>{if(s.rumors.some(existing=>existing.id===rumor.id))return;s.rumors.push({...rumor,dayHeard:s.day,status:'open'});addJournal(s,{id:`rumor-${rumor.id}`,category:'rumor',title:rumor.source.toUpperCase(),text:rumor.claim,status:'open'})};
/** Resolves a recorded rumor when a story beat proves or disproves it, and
 * mirrors the outcome onto its journal entry. Safe to call for a rumor the
 * player never heard. */
export const resolveRumor=(s:GameState,id:string,status:Exclude<RumorStatus,'open'>)=>{const rumor=s.rumors.find(existing=>existing.id===id);if(rumor)rumor.status=status;setJournalStatus(s,`rumor-${id}`,status==='expired'?'resolved':status)};
/** Distance and direction the player can act on: world units become paces,
 * and -z is north, matching the movement keys. Display/guidance only. */
export const directionName=(dx:number,dz:number):string=>{if(Math.hypot(dx,dz)<0.4)return 'right here';const ns=dz<-0.4?'north':dz>0.4?'south':'';const ew=dx>0.4?'east':dx<-0.4?'west':'';return ns&&ew?`${ns}${ew}`:ns||ew};
export const pacesFrom=(s:GameState,x:number,z:number):number=>Math.max(1,Math.round(Math.hypot(x-s.player.x,z-s.player.z)*5));
const tooFarMessage=(s:GameState,name:string,x:number,z:number,attempt:string,extra='')=>`${name} is too far away to ${attempt} — about ${pacesFrom(s,x,z)} paces ${directionName(x-s.player.x,z-s.player.z)} of you. The Approach button will take you to ${name}.${extra?` ${extra}`:''}`;
const changeNpcRelationship=(s:GameState,fromId:string,toId:string,amount:number,memory:string)=>{
 const npc=s.npcs.find(person=>person.id===fromId)
 if(!npc)return
 const previous=npc.relationships?.[toId]??0
 const next=Math.max(-5,Math.min(5,previous+amount))
 npc.relationships={...(npc.relationships??{}),[toId]:next}
 if(!npc.memories.includes(memory))npc.memories.push(memory)
 const other=s.npcs.find(person=>person.id===toId)
 recordWorldEvent(s,npc.name+"'s relationship with "+(other?.name??toId)+" changed to "+next+".")
};
const reject=(s:GameState,message:string):Resolution=>({accepted:false,message,prompt:"That doesn't work. The buttons below are everything you can do from here.",state:s});
/** Deterministic typo tolerance for the engine's own text matching: a
 * token is rewritten to a known name or verb only when it is at least
 * four letters long (five for names, so "mark" can never become
 * "Mara"), within edit distance 1 of exactly one vocabulary word (2
 * for words of 7+ letters), and not itself a recognized word. Anything
 * ambiguous is left exactly as typed and falls through to the usual
 * resolution and rejection paths. */
const TYPO_NAMES = ['derren', 'bramble', 'mara', 'tomas', 'winch', 'quarry']
const TYPO_VERBS = ['approach', 'investigate', 'examine', 'inspect', 'question', 'greet', 'travel', 'repair', 'descend', 'search', 'study', 'observe', 'follow', 'listen', 'shout', 'climb', 'throw', 'talk', 'tell', 'rest', 'sleep', 'wait', 'attack', 'threaten', 'apologize', 'offer', 'return', 'insert', 'unlock', 'enter', 'help', 'walk', 'move', 'head', 'leave', 'take', 'give', 'open', 'look', 'check', 'read', 'push', 'pull', 'turn', 'stay', 'heal', 'mend', 'cast', 'strike', 'defend', 'brace', 'dodge', 'flee', 'retreat', 'surrender', 'negotiate', 'parley', 'stab', 'swing', 'punch', 'kick', 'charge', 'block', 'parry', 'distract', 'feint', 'yield', 'truce', 'pick', 'shove']
const TYPO_KNOWN = new Set([...TYPO_NAMES, ...TYPO_VERBS,
  'the', 'and', 'with', 'into', 'from', 'your', 'yours', 'what', 'where', 'when', 'about', 'over', 'under', 'down', 'back', 'here', 'there', 'this', 'that', 'have', 'been', 'will', 'would', 'could', 'should', 'again', 'still', 'quite', 'something', 'someone', 'anything', 'nothing', 'myself', 'them', 'then', 'than', 'just', 'very', 'some',
  'road', 'track', 'grass', 'tree', 'trees', 'pine', 'pines', 'light', 'lights', 'glow', 'lantern', 'shack', 'door', 'stone', 'stones', 'rock', 'rocks', 'scarf', 'blue', 'glass', 'altar', 'rune', 'drag', 'mark', 'marks', 'twig', 'snap', 'sound', 'noise', 'quiet', 'around', 'behind', 'toward', 'towards', 'before', 'after', 'while', 'their', 'they', 'bush', 'keeper', 'guard', 'woman', 'person', 'brother', 'stranger', 'traveler', 'forest', 'night', 'water', 'food', 'knife', 'dagger', 'sword', 'shield', 'spell', 'magic', 'using', 'used', 'make', 'made',
  'sing', 'cook', 'wake', 'lead', 'wave', 'hide', 'knock', 'whistle', 'pray', 'dance', 'laugh', 'whisper', 'smell', 'taste', 'jump', 'crawl', 'peek', 'build', 'swim', 'point', 'follow', 'descend', 'enter', 'sign', 'song', 'tune', 'fire', 'knot', 'rope', 'dirt', 'across', 'spellbook', 'sit', 'throw',
  /* Item-name and combat words the corrector must never rewrite:
   * "sturdy" is one edit from "study", which silently turned "throw
   * the sturdy stick" into an observe action in combat. */
  'sturdy', 'heavy', 'branch', 'boar', 'tusker', 'shove', 'grapple', 'prone', 'mercy', 'charge', 'dodge'])
const correctCommonTypos = (text: string): string => text.replace(/[a-z]+/g, token => {
  if (token.length < 4 || TYPO_KNOWN.has(token)) return token
  const candidates = token.length >= 5 ? [...TYPO_NAMES, ...TYPO_VERBS] : TYPO_VERBS
  let best: string | null = null, bestDist = Infinity, secondDist = Infinity
  for (const candidate of candidates) {
    const dist = editDistance(token, candidate)
    if (dist < bestDist) { secondDist = bestDist; bestDist = dist; best = candidate }
    else if (dist < secondDist) { secondDist = dist }
  }
  const limit = token.length >= 7 ? 2 : 1
  return best && bestDist <= limit && bestDist < secondDist ? best : token
})

/** Every word the engine can honestly respond to: the typo-correction
 * vocabulary, the verb/name lists, the live entity registry, and the
 * general-action layer's verbs and scenery nouns. When the intent
 * parser finds no action AND the input carries a word outside this
 * vocabulary, the input is gibberish to the engine — it gets one clean
 * "I don't understand" rejection instead of leaking into whichever
 * story branch happens to match a noun it contains (the "xyzzy the
 * bush" bug, where a nonsense verb produced an NPC's deflection). */
const GIBBERISH_EXTRA = new Set([
  /* the world-talks-back round's own vocabulary: feeding, showing,
   * the boar's wallow, the keepers' rations are real things now */
  'feed', 'show', 'wallow', 'ration', 'rations', 'portrait',
  'descend', 'lower', 'passage', 'below', 'eat', 'drink', 'sit', 'throw', 'toss', 'hurl', 'fling',
  'sing', 'cook', 'wake', 'lead', 'wave', 'hide', 'dig', 'knock', 'whistle', 'pray', 'dance', 'laugh',
  'whisper', 'smell', 'sniff', 'taste', 'jump', 'leap', 'crawl', 'peek', 'peer', 'build', 'swim',
  'point', 'tie', 'cut', 'break', 'snap', 'sign', 'song', 'tune', 'verse', 'fire', 'knot', 'rope',
  'dirt', 'earth', 'soil', 'air', 'log', 'branch', 'wood', 'across', 'spellbook', 'book', 'page',
  'meal', 'guard', 'watch', 'cover', 'duty', 'post', 'stand', 'standing', 'keep', 'keeping',
  'on', 'a', 'an', 'to', 'of', 'at', 'in', 'my', 'me', 'you', 'it', 'its', 'this', 'that', 'am', 'is',
  'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'let', 'own', 'other', 'another', 'each',
  'every', 'both', 'few', 'more', 'most', 'much', 'many', 'please', 'thanks', 'yes', 'ok', 'okay',
  'hi', 'hey', 'well', 'now', 'here', 'there', 'again', 'still', 'just', 'very', 'quite', 'off',
  'out', 'onto', 'upon', 'between', 'through', 'during', 'until', 'near', 'nearby', 'beside',
  'front', 'loudly', 'softly', 'quietly', 'slowly', 'quickly', 'hard', 'fast', 'forth', 'away',
  'ground', 'floor', 'wall', 'walls', 'corner', 'edge', 'sky', 'sun', 'moon', 'star', 'stars',
  'cloud', 'clouds', 'rain', 'snow', 'wind', 'hill', 'hills', 'mountain', 'valley', 'bridge',
  'river', 'lake', 'pond', 'field', 'fields', 'meadow', 'garden', 'yard', 'fence', 'gate',
  'top', 'bottom', 'side', 'end', 'way', 'thing', 'things', 'something', 'anything', 'nothing',
  'someone', 'anyone', 'everyone', 'nobody', 'one', 'two', 'three', 'first', 'last', 'next',
  'close', 'closed', 'shut', 'stick', 'sticks', 'waterskin', 'flask', 'bottle', 'clearing',
  'fallen', 'cry', 'weep', 'hunger', 'hungry', 'thirst', 'thirsty', 'tired', 'wound', 'wounds',
  'blood', 'hand', 'hands', 'foot', 'feet', 'head', 'eye', 'eyes', 'ear', 'ears', 'mouth',
  'arm', 'arms', 'leg', 'legs', 'back', 'chest', 'shoulder', 'shoulders', 'knee', 'knees',
])
const gibberishVocab = (s: GameState): Set<string> => {
  const vocab = new Set<string>([...TYPO_KNOWN, ...TYPO_VERBS, ...TYPO_NAMES, ...GIBBERISH_EXTRA])
  for (const entity of getIntentWorldEntities(s)) {
    for (const word of [entity.name, ...entity.aliases].flatMap(part => part.toLowerCase().split(/[^a-z0-9]+/))) {
      if (word) vocab.add(word)
    }
  }
  return vocab
}

/** The motivation, carried as a standing goal line (Stage 1): one
 * sentence the player chose at creation, shown in the YOU aside and
 * as the chapter card's header for the whole chapter. An unknown or
 * missing motivation falls back to the pathless line — the same
 * default createWorld uses. */
export function goalLineFor(motivation: string): string {
  switch (motivation) {
    case 'Find someone I lost': return 'Find the one you lost'
    case 'Pay an old debt': return 'Settle the old debt'
    case 'Discover the truth behind strange lights': return 'Learn the truth of the lights'
    case 'Leave my old life behind': return 'Leave your old life behind'
    default: return 'Find your own path'
  }
}

export function createWorld(name:string,background:string,motivation="Find my own path"):GameState{
 const skills=background==="Apprentice"?["minor magic","herbalism"]:background==="Soldier"?["shield training","swordplay"]:["tracking","foraging"];
 const inventory=background==="Soldier"?["wooden shield","dented dagger","waterskin"]:background==="Apprentice"?["spellbook","herb pouch","waterskin"]:["hunting knife","flint","waterskin"];
 const personalItem=motivation==="Find someone I lost"?"creased family portrait":motivation==="Pay an old debt"?"debt marker":motivation==="Discover the truth behind strange lights"?"field notebook":motivation==="Leave my old life behind"?"sealed letter":null;
 if(personalItem)inventory.push(personalItem);
 const world:GameState={player:{name:name.trim()||"Wanderer",background,skills,inventory,health:10,maxHealth:10,rightArm:true,location:"The Old North Road",x:0,z:3,motivation},day:1,chapter:1,time:"18:00",minutesElapsed:1080,flags:[],history:[],scene:"clearing",events:[],journal:[],rumors:[],combat:null,pendingAction:null,pendingInvestigate:null,eventState:{},investigated:[],creatures:[{id:"quarry-dog",health:8,alive:true},{id:"track-boar",health:12,alive:true},{id:"road-dog",health:8,alive:true}],factions:[{id:"roadfolk",name:"The Roadfolk",goal:"Keep the old roads safe and find missing travelers",standing:0},{id:"quarry-keepers",name:"Quarry Keepers",goal:"Keep people away from unstable quarry workings",standing:0},{id:"old-road",name:"Keepers of the Old Road",goal:"Preserve the old paths and their forgotten secrets",standing:0}],npcs:[{id:"mara-venn",name:"Mara Venn",role:"traveler",goal:"Find her missing brother",mood:"wary",activity:"watching the road",x:1.5,z:-7.2,trust:0,memories:[],factionId:"roadfolk",needs:{energy:78},relationships:{"derren-holt":0,"old-bramble":0},goalProgress:0,schedule:[{startHour:0,endHour:6,activity:"sleeping beneath the pines",x:0.5,z:-8.7,resting:true},{startHour:6,endHour:12,activity:"searching the roadside",x:-1.2,z:-6.5,goalAligned:true},{startHour:12,endHour:18,activity:"trading news at the crossroads",x:3.2,z:-5.5},{startHour:18,endHour:21,activity:"watching the road",x:1.5,z:-7.2},{startHour:21,endHour:24,activity:"sleeping beneath the pines",x:0.5,z:-8.7,resting:true}]},{id:"old-bramble",name:"Old Bramble",role:"sentient shrub",goal:"Keep the old road from being forgotten",mood:"guarded",activity:"watching the clearing",x:2.6,z:-1.2,trust:0,memories:[],factionId:"old-road",relationships:{"mara-venn":0,"derren-holt":0},schedule:[{startHour:0,endHour:24,activity:"watching the clearing",x:2.6,z:-1.2,goalAligned:true}]},{id:"derren-holt",name:"Derren Holt",role:"quarry keeper",goal:"Keep people away from the strange lights",mood:"suspicious",activity:"watching the quarry entrance",x:-4,z:-3.2,trust:0,memories:[],factionId:"quarry-keepers",needs:{energy:88},relationships:{"mara-venn":0,"old-bramble":0},goalProgress:0,schedule:[{startHour:0,endHour:6,activity:"resting in the watch hut",x:-4.5,z:-1.5,resting:true},{startHour:6,endHour:18,activity:"checking the quarry stones",x:-2.8,z:-6.5,goalAligned:true},{startHour:18,endHour:21,activity:"watching the quarry entrance",x:-4,z:-3.2},{startHour:21,endHour:24,activity:"resting in the watch hut",x:-4.5,z:-1.5,resting:true}]}]};
 /* The motivation with no keepsake and no direction gets its lead
  * at birth: the joke is structural. Every other motivation's lead
  * opens when the player first handles its trace (see the keepsake
  * examine branch in the resolver). */
 if(motivation==="Find my own path")world.journal.push({id:"lead-motivation-path",category:"lead",title:"NO PATH AT ALL",text:"You came here with no reason worth the name. No one is waiting, nothing is owed, nothing is lost. The road is deciding what to do with you.",day:1,time:"18:00",status:"open"});
 return world;
}
/** Examinable scenery and the scenes it actually exists in. Examining
 * something that belongs to another scene gets a truthful "not here"
 * answer naming where it is — never another scene's description text
 * (the stale-output bug: examining the drag marks at the quarry used to
 * print the clearing's look-around text). `carried` exempts items the
 * player is holding, which are legitimately examinable anywhere. */
const SCENERY_INDEX: Array<{ pattern: RegExp; scenes: string[]; carried?: string; absent: string }> = [
  { pattern: /drag marks?/, scenes: ['clearing', 'road'], absent: "There are no drag marks here. The ones you saw score the ground back in the clearing, where the old road passes the shack." },
  { pattern: /\bpit\b/, scenes: ['quarry'], absent: "There is no pit here. The quarry pit, with its benches of cut stone, is at the Old Quarry beyond the pine ridge." },
  { pattern: /pillars?/, scenes: ['quarry'], absent: "There are no broken pillars here. The pillars stand at the Old Quarry, where the strange lights drift between them." },
  { pattern: /winch/, scenes: ['quarry'], absent: "There is no winch here. The old winch stands beside the quarry's north wall." },
  { pattern: /scarf|blue cloth/, scenes: ['quarry'], carried: 'blue scarf', absent: "There is no blue scarf here. The one you heard about lies near the edge of the quarry pit." },
  { pattern: /scratched|writing|footprints/, scenes: ['lower-passage'], absent: "There is no scratched writing or trail of footprints here. The ones you mean are in the lower passage beneath the quarry." },
  { pattern: /altar/, scenes: ['deep-chamber'], carried: 'ancient stone tablet', absent: "There is no altar here. The stone altar stands in the chamber beyond the sealed door, deep beneath the quarry." },
  { pattern: /rune door|stone door|sealed door/, scenes: ['lower-passage', 'deep-chamber'], absent: "The sealed stone door is not here — it stands at the far end of the lower passage, beneath the quarry." },
  { pattern: /shack|house/, scenes: ['clearing', 'road'], absent: "The shack is not here. It stands back in the clearing, its crooked door hanging beside the old road." },
  { pattern: /lantern/, scenes: ['clearing', 'road'], absent: "No lantern burns here. The lantern glow you saw belongs to the Eastbound Track, where Mara keeps her watch." },
  { pattern: /\bgrass\b/, scenes: ['clearing', 'road'], absent: "No long grass grows here — only gravel and stone underfoot. The grass you mean waves along the old road, back toward the clearing." },
  { pattern: /trees?|pines?|forest|tree line/, scenes: ['clearing', 'road', 'quarry'], absent: "No trees grow down here. The pines crowd the surface — the clearing, the track, and the rim of the quarry above you." },
]
/** Things a player can investigate in a scene: the words that name
 * them and the one-line recall used once they have been looked at.
 * Derived from the examine/investigate handlers in the resolver and
 * the SCENERY_INDEX above — this catalog adds no new content, it only
 * names what those handlers already describe. "examine" and
 * "investigate" route through the same handlers in this engine, so
 * the once-only rule and the bare-verb list apply to both alike. */
export type Investigable = { id: string; name: string; scenes: string[]; pattern: RegExp; recall: string }
export const INVESTIGABLES: Investigable[] = [
  { id: 'drag-marks', name: 'the drag marks', scenes: ['clearing', 'road'], pattern: /drag marks?/, recall: 'Two deep, parallel grooves running toward the tree line, their cut edges still crumbling — something heavy was dragged that way, and recently.' },
  { id: 'lantern-glow', name: 'the lantern glow', scenes: ['clearing', 'road'], pattern: /lantern/, recall: 'A lantern burning far down the descending branch of the track, bobbing gently where the road forks — held or hung there by someone.' },
  { id: 'old-road', name: 'the old road', scenes: ['clearing', 'road'], pattern: /\broad\b|track|path/, recall: 'Wagon ruts, footprints, and the drag marks — and ahead, the track dividing: one branch down toward the lantern glow, one up into the dark pines.' },
  { id: 'milestone', name: 'the milestone', scenes: ['clearing', 'road'], pattern: /milestone/, recall: 'A weathered milestone east of the clearing — initials cut fresh beneath the old carving, and the ground at its base dug through, one way or another.' },
  { id: 'trees', name: 'the trees', scenes: ['clearing', 'road', 'quarry'], pattern: /trees?|pines?|tree line|forest/, recall: 'Close, dark pines with cart-scraped trunks — and the birds gone quiet in that direction.' },
  { id: 'grass', name: 'the grass', scenes: ['clearing', 'road'], pattern: /\bgrass\b/, recall: 'Long grass pressed flat in one smooth sweep near the drag marks, as if something heavy slid over it — everywhere else it springs back.' },
  { id: 'shack', name: 'the shack', scenes: ['clearing', 'road'], pattern: /shack|house/, recall: 'Bare floorboards, leaf litter, mouse sign, and a cold hearth full of old ash — whoever sheltered there left nothing behind.' },
  { id: 'quarry-pit', name: 'the quarry pit', scenes: ['quarry'], pattern: /\bpit\b/, recall: 'Benches of cut stone stepping down into shadow, loose gravel sloping to a floor of fallen pillars — and the gravel scuffed where something orange once lay.' },
  { id: 'winch', name: 'the winch', scenes: ['quarry'], pattern: /winch|gear|mechanism/, recall: 'Rusted almost solid, its rope frayed and a stone jammed in the lower gear — it might still turn, if someone clears the gear and braces the wheel.' },
  { id: 'strange-light', name: 'the strange light', scenes: ['quarry'], pattern: /light|glow|glimmer|pillar/, recall: 'It collapsed into the humming orange glass fragment you carry; the lights that remain pulse faintly between the stones.' },
  { id: 'blue-scarf', name: 'the blue scarf', scenes: ['quarry'], pattern: /scarf|blue cloth/, recall: "Tomas's scarf — torn, pale quarry dust ground into its folds, and a faint warmth lingering in the cloth." },
  { id: 'scratched-writing', name: 'the scratched writing', scenes: ['lower-passage'], pattern: /notebook|scratched|writing|footprints/, recall: "Tomas's message, cut fresh into the stone: the lights are leading him below, and Mara is to be told he kept going." },
  { id: 'rune-door', name: 'the rune door', scenes: ['lower-passage', 'deep-chamber'], pattern: /rune door|stone door|sealed door/, recall: 'Worn runes across heavy stone, and a shallow socket at its center shaped like a piece of orange glass.' },
  { id: 'altar', name: 'the altar', scenes: ['deep-chamber'], pattern: /altar|tablet|inscription/, recall: "The stone altar at the chamber's heart, and the tablet it held: a map of passages stretching far beyond this quarry." },
]
const INVESTIGATE_VERB = /^(?:i\s+)?(?:please\s+)?(?:investigate|examine|inspect|study|observe|search|look\s+at|check\s+out)\s+(.+)$/
const BARE_INVESTIGATE = /^(?:please\s+)?(?:investigate|examine|inspect)\.?$/
const investigatedIds = (s: GameState): string[] => Array.isArray(s.investigated) ? s.investigated : []
const investigablesHere = (s: GameState): Investigable[] => INVESTIGABLES.filter(entry => entry.scenes.includes(s.scene) && !investigatedIds(s).includes(entry.id))
/** "A", "A and B", "A, B, and C" — the list shape of the
 * bare-"investigate" offer. */
const listNames = (names: string[]): string => names.length <= 1 ? (names[0] ?? '') : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
/** Matches an investigate-family command ("examine the pit") to a
 * catalogued thing that exists in the current scene, or null. */
const matchInvestigateCommand = (t: string, s: GameState): Investigable | null => {
  const m = INVESTIGATE_VERB.exec(t)
  if (!m) return null
  const target = m[1]
  /* "my gear", "my notebook" — the player's own possessions route to
   * the inventory/keepsake handlers, never to a scene investigable. */
  if (/^my\s/.test(target)) return null
  return INVESTIGABLES.find(entry => entry.scenes.includes(s.scene) && entry.pattern.test(target)) ?? null
}
/** Matches a pick reply ("the drag marks", "marks", "lantern")
 * against the entries a bare "investigate" just listed: full name,
 * a distinctive word of the name, or the entry's own keyword
 * pattern. */
const matchInvestigatePick = (t: string, offered: Investigable[]): Investigable | null => {
  const cleaned = t.replace(/^(?:the|a|an)\s+/, '').trim()
  if (!cleaned) return null
  for (const entry of offered) {
    const bare = entry.name.replace(/^the\s+/, '')
    if (cleaned === entry.name || cleaned === bare) return entry
    if (entry.pattern.test(cleaned)) return entry
    if (bare.split(/\s+/).some(word => word.length >= 4 && cleaned === word)) return entry
  }
  return null
}
/** Speech requires a speech verb; a bare gesture at an NPC (wave,
 * point, whisper) is not a conversation opener and must not route into
 * the dialogue branches, which would answer a wave with an
 * introduction. The general-action layer handles gestures instead. */
const gestureOnly = (t: string): boolean =>
  /\bwave\b|\bpoint\b|\bwhisper\b/.test(t) &&
  !/talk|speak|ask|tell|question|greet|hello|hail|chat|converse|\bsay\b|apologize|threaten|offer/.test(t)

/** Convert a small, explicit set of everyday phrasings into verbs the
 * existing rules engine already understands. This is local and deterministic:
 * it changes wording only, never targets, permissions, or outcomes. */
const normalizeCommonCommandPhrases = (value: string): string => {
 let text = value
 const replacements: Array<[RegExp, string]> = [
  [/\b(?:have a look around|take a look around|survey the area|look over the area)\b/gi, 'look around'],
  [/\b(?:check|look in|open) my (?:bag|pack|inventory|belongings)\b/gi, 'check my gear'],
  [/\bwhat am i carrying\b/gi, 'check my gear'],
  [/\b(?:get closer|get near|walk up|go over|head over|come over)\s+(?:to\s+)?/gi, 'approach '],
  [/\bmake my way (?:over )?to\b/gi, 'approach'],
  [/\bmove towards?\b/gi, 'approach'],
  [/\b(?:walking|walked|running|moving|sneaking)\s+(?:towards?|to|up to)\b/gi, 'approach'],
  [/\b(?:take a closer look at|get a closer look at|take a look at|have a look at|check out|take a peek at)\b/gi, 'examine'],
  [/\b(?:speak|chat|converse) with\b/gi, 'talk to'],
  [/\bscoop up\b/gi, 'pick up'],
  [/\bpick\s+(.{1,48}?)\s+up\b/gi, 'pick up $1'],
  [/\bhand\s+(.{1,48}?)\s+over\s+to\b/gi, 'give $1 to'],
  [/\bpass\s+(.{1,48}?)\s+to\b/gi, 'give $1 to'],
  [/\boffer\s+(?!help\b)(.{1,48}?)\s+to\b/gi, 'give $1 to'],
  [/\b(?:put|place|slot)\s+(.{1,48}?)\s+(?:into|in)\s+(?:the\s+)?/gi, 'insert $1 into '],
  [/\bbrace myself\b/gi, 'defend'],
  [/\bstrike back\b/gi, 'strike'],
  [/\b(?:catch my breath|take a break|do nothing)\b/gi, 'rest'],
  [/\b(?:say hello to|introduce myself to|start a conversation with|have a conversation with|speak with|chat with)\b/gi, 'talk to'],
  [/\b(?:talking|speaking|chatting)\s+(?:to|with)\b/gi, 'talk to'],
  [/\b(?:examining|inspecting|investigating|studying|searching|checking)\b/gi, 'examine'],
  [/\basking\b/gi, 'ask'],
  [/\btaking\b/gi, 'take'],
  [/\bpicking\s+up\b/gi, 'pick up'],
  [/\bgrabbing\b/gi, 'grab'],
  [/\bopening\b/gi, 'open'],
  [/\busing\b/gi, 'use'],
  [/\battacking\b/gi, 'attack'],
  [/\bstriking\b/gi, 'strike'],
  [/\bresting\b/gi, 'rest'],
  [/\bsleeping\b/gi, 'sleep'],
  [/\bwaiting\b/gi, 'wait'],
  [/\bfollowing\b/gi, 'follow'],
  [/\btravell?ing\b/gi, 'travel'],
  [/\bleaving\b/gi, 'leave'],
 ]
 for (const [pattern, replacement] of replacements) text = text.replace(pattern, replacement)
 return text
}

/* ------------------------------------------------------------------ */
/* Entry and exit movement: stepping INTO and OUT OF the game's       */
/* interiors — the shack (a prop you can step inside, in the          */
/* clearing/track space), the lower passage (through the winch        */
/* opening in the quarry), and the deep chamber (through the stone    */
/* door). Natural phrasings ("go in the shack", "head into the         */
/* shack", "go down", "leave", "go back") are claimed here, before     */
/* the generic handlers — several used to be actively misrouted:      */
/* "head into the shack" and "walk into the shack" matched the road-  */
/* travel catch-all on /head|walk/ and teleported the player to the   */
/* track, and "leave" from underground teleported there too. Entry    */
/* still validates like everything else: a sealed passage, a shut     */
/* door, or a structure in another scene answers honestly and         */
/* specifically, never with a generic don't-understand. "Go to the    */
/* shack" is untouched — that is approach, not entry.                 */
/* ------------------------------------------------------------------ */
export const SHACK_POS = { x: -4.1, z: -1.8 }
const SHACK_DOORSTEP = { x: -2.9, z: -1.8 }
const ENTRY_MOVE = /\b(?:enter|entering|go|going|goes|walk|walking|head|heading|step|stepping|get|getting|come|coming)\s+(?:in|into|inside)\b/
const ENTER_WORD = /\b(?:enter|entering)\b/
const THROUGH_MOVE = /\b(?:go|going|walk|walking|step|stepping|head|heading|come|coming|pass|passing|move|moving)\s+through\b/
const DESCEND_MOVE = /\bdescend(?:s|ing)?\b|\b(?:climb|go|going|head|heading|step|stepping|walk|walking)\s+down\b|\b(?:go|going|head|heading)\s+below\b/
const WHOLE_INSIDE = /^(?:i\s+)?(?:go\s+)?inside[.!?]*$/
const EXIT_MOVE = /\b(?:go|going|walk|walking|head|heading|step|stepping|get|getting|come|coming)\s+(?:out|outside)\b|\bback\s+outside\b/
const EXIT_WORD = /\bexit(?:s|ed|ing)?\b/
const BACK_MOVE = /\b(?:go|going|head|heading|walk|walking|come|coming|climb|climbing|get|getting)\s+back\b/
const UP_MOVE = /\b(?:go|going|climb|climbing|head|heading)\s+up\b|\bascend(?:s|ing)?\b/
const LEAVE_BARE = /^(?:i\s+)?leave[.!?]*$/
const LEAVE_TARGET = /\bleave\s+(?:the\s+|this\s+)?(?:shack|house|chamber|passage|room|place)\b/
const WHOLE_OUTSIDE = /^(?:i\s+)?(?:go\s+)?outside[.!?]*$/
const SHACK_T = /\b(?:shack|house)\b/
const CHAMBER_T = /\bchamber\b/
const DOOR_T = /\b(?:door|doorway|gate)\b/
const RUNE_DOOR_T = /\b(?:stone|sealed|rune)\b/
const PASSAGE_T = /\bpassage\b/
const OPENING_T = /\b(?:opening|gap)\b/
/** The full exit family, claimed only where the player is actually
 * inside something (the shack, the passage, the chamber): there,
 * "out / back / up / leave" has a concrete referent. In open scenes
 * the depart idioms ("leave", "head out") keep their existing
 * road-travel meaning and are NOT claimed. */
const exitishFull = (t: string): boolean =>
  EXIT_MOVE.test(t) || EXIT_WORD.test(t) || BACK_MOVE.test(t) || UP_MOVE.test(t) ||
  LEAVE_BARE.test(t) || LEAVE_TARGET.test(t) || WHOLE_OUTSIDE.test(t)
/** True when an entry phrasing names no target at all ("go in",
 * "enter it", "go inside"): once the entry verb and filler words are
 * stripped, nothing is left. A bare entry means the one enterable
 * the current scene offers — never a guess among several. */
const bareAfterEntryVerb = (t: string): boolean => {
  const stripped = t
    .replace(ENTRY_MOVE, ' ')
    .replace(ENTER_WORD, ' ')
    .replace(THROUGH_MOVE, ' ')
    .replace(/\b(?:the|a|an|to|it|in|into|inside|through|i)\b/g, ' ')
    .replace(/[^a-z ]/g, ' ')
    .trim()
  return stripped.length === 0
}
/** Things with no inside to enter, and the scenes they stand in.
 * Claimed only after the real enterables, so "go in the pit" gets a
 * specific honest answer instead of a generic don't-understand. */
const NO_INSIDE: Array<{ pattern: RegExp; scenes: string[]; text: string }> = [
  { pattern: /trees?|pines?|forest/, scenes: ['clearing', 'road', 'quarry'], text: "There's no inside to a pine — it's solid wood all the way through. You could climb it, but you can't go in it." },
  { pattern: /bush|bramble/, scenes: ['clearing', 'road'], text: "Old Bramble has no inside to go into. It's a bush — a talkative one, but a bush." },
  { pattern: /\bpit\b/, scenes: ['quarry'], text: "The pit is open ground under open sky — you can scramble down to its floor, but there's no inside to enter." },
  { pattern: /lantern|glow/, scenes: ['clearing', 'road'], text: "The lantern glow isn't a place you can go inside — it's lamplight on the track, where Mara keeps her watch." },
  { pattern: /winch/, scenes: ['quarry'], text: "The winch is a mechanism, not a room — there's no inside to it. You could inspect it, or try turning it." },
  { pattern: /altar/, scenes: ['deep-chamber'], text: "The altar is a block of worked stone. There's no inside to it." },
  { pattern: /pillars?/, scenes: ['quarry'], text: "The broken pillars are solid stone — no inside to them." },
  { pattern: /\bgrass\b/, scenes: ['clearing', 'road'], text: "Grass has no inside. It would barely hide you, let alone hold you." },
  { pattern: /scarf|blue cloth/, scenes: ['quarry'], text: "The scarf is a scrap of cloth — there's no going inside it." },
]
const resolveEntryExit = (s: GameState, t: string): Resolution | null => {
  const entryVerb = ENTRY_MOVE.test(t) || ENTER_WORD.test(t) || WHOLE_INSIDE.test(t)
  const throughVerb = THROUGH_MOVE.test(t) || /\bgo\s+beyond\b/.test(t)
  const descendVerb = DESCEND_MOVE.test(t)
  /* "Inside" the shack means the flag is set AND the player is still
   * at the shack: walking away or travelling off quietly ends it, so
   * a stale flag can never strand the state somewhere else. */
  const insideShack = (s.scene === 'clearing' || s.scene === 'road') && s.flags.includes('inside_shack') &&
    Math.hypot(s.player.x - SHACK_POS.x, s.player.z - SHACK_POS.z) <= 1.5
  const descendIntoPassage = (): Resolution => {
    s.player.location = "The Lower Passage"; s.scene = "lower-passage"; s.player.x = 0; s.player.z = 3
    add(s, "entered_lower_passage"); recordWorldEvent(s, "You descended into the lower passage beneath the quarry.")
    return { accepted: true, message: "You step through the gap and descend a narrow stair cut into the rock. The sounds of the quarry fade behind you. Orange veins of crystal pulse in the walls, and fresh footprints continue deeper into the dark.", prompt: "The passage bends ahead. Something has been scratched into the stone beside the footprints. What do you inspect?", state: s }
  }
  const enterChamber = (): Resolution => {
    s.scene = "deep-chamber"; s.player.location = "The Deep Chamber"; s.player.x = 0; s.player.z = 3
    add(s, "entered_deep_chamber"); recordWorldEvent(s, "You entered the chamber beyond the sealed stone door.")
    return { accepted: true, message: "You step into a broad chamber hidden beneath the quarry. A stone altar stands in the center, surrounded by orange crystal veins. The air hums with the same low note as the lights above.", prompt: "Something has been left on the altar. What do you inspect?", state: s }
  }
  const chamberEntry = (): Resolution => {
    if (s.flags.includes("stone_door_open")) return enterChamber()
    if (DOOR_T.test(t) && !CHAMBER_T.test(t)) return { accepted: true, message: "The door is covered in worn runes. A shallow socket sits at its center, shaped like a piece of orange glass.", prompt: "The socket looks deliberate. What do you try?", state: s }
    return reject(s, "The sealed stone door blocks the way into the chamber. Runes are worn across its face, and the shallow socket at its center is shaped like a piece of orange glass — the door will not open without it, or something like it.")
  }
  const exitToPassage = (): Resolution => {
    s.scene = "lower-passage"; s.player.location = "The Lower Passage"; s.player.x = 0; s.player.z = -9
    return { accepted: true, message: "You step back through the stone doorway into the lower passage. The chamber's orange light dims behind you as the passage's crystal veins take over.", prompt: "What do you do?", state: s }
  }
  const exitToQuarry = (): Resolution => {
    s.scene = "quarry"; s.player.location = "The Old Quarry"; s.player.x = 0; s.player.z = 3
    recordWorldEvent(s, "You climbed back up to the quarry.")
    return { accepted: true, message: "You climb the narrow stair back up through the gap and emerge into the quarry, blinking as the open sky and drifting lights open out above you.", prompt: "What do you do?", state: s }
  }
  const enterShack = (): Resolution => {
    if (insideShack) return { accepted: true, message: "You're already inside the shack — bare boards, a cold hearth, and stale air. There's nothing in here you haven't seen.", prompt: "You're inside the shack. What do you do?", state: s }
    const walked = Math.hypot(s.player.x - SHACK_POS.x, s.player.z - SHACK_POS.z) > 1.0
    s.player.x = SHACK_POS.x; s.player.z = SHACK_POS.z; add(s, "inside_shack")
    return { accepted: true, message: `${walked ? "You make your way over to the shack and duck through its crooked door. " : "You duck through the shack's crooked door and step inside. "}Bare floorboards, leaf litter drifted against the walls, a cold hearth full of old ash, and stale air that hasn't moved in seasons. Nothing is stored here, and nothing is hiding.`, prompt: "You're inside the shack. What do you do?", state: s }
  }
  const exitShack = (): Resolution => {
    s.flags = s.flags.filter(flag => flag !== 'inside_shack')
    s.player.x = SHACK_DOORSTEP.x; s.player.z = SHACK_DOORSTEP.z
    return { accepted: true, message: "You step back out through the shack's crooked door into the open air.", prompt: "What do you do?", state: s }
  }

  if (s.scene === 'deep-chamber') {
    if (exitishFull(t) || throughVerb || (entryVerb && PASSAGE_T.test(t))) return exitToPassage()
    if (entryVerb && CHAMBER_T.test(t)) return { accepted: true, message: "You're already in the deep chamber — the altar, the crystal veins, and the silence are all around you.", prompt: "What do you do?", state: s }
    if (entryVerb && bareAfterEntryVerb(t)) return reject(s, "There's nothing further in. The chamber is the bottom of this place — the only way onward is back through the stone door.")
  } else if (s.scene === 'lower-passage') {
    if ((entryVerb || throughVerb || descendVerb) && (CHAMBER_T.test(t) || DOOR_T.test(t))) return chamberEntry()
    if (exitishFull(t) && !CHAMBER_T.test(t) && !DOOR_T.test(t)) return exitToQuarry()
    if (entryVerb && PASSAGE_T.test(t)) return { accepted: true, message: "You're already in the lower passage — crystal veins, dust, and the dark ahead of you.", prompt: "What do you do?", state: s }
    if (descendVerb) return chamberEntry()
    if (entryVerb && bareAfterEntryVerb(t)) return chamberEntry()
  } else if (s.scene === 'quarry') {
    if (entryVerb && SHACK_T.test(t)) return reject(s, "The shack is not here. It stands back in the clearing, its crooked door hanging beside the old road.")
    if (entryVerb && CHAMBER_T.test(t)) return reject(s, "The deep chamber lies beyond the sealed stone door at the far end of the lower passage, beneath the quarry. Reach the lower passage first.")
    if (entryVerb && DOOR_T.test(t)) return reject(s, "The sealed stone door is not here — it stands at the far end of the lower passage, beneath the quarry.")
    if (((entryVerb || descendVerb) && (PASSAGE_T.test(t) || OPENING_T.test(t) || descendVerb || bareAfterEntryVerb(t))) && !/\b(?:road|track)\b/.test(t)) {
      if (s.flags.includes("winch_repaired")) return descendIntoPassage()
      const knowsWinch = ["derren_tomas_clue", "derren_helped", "derren_winch_hint", "mara_lower_passage_lead"].some(flag => s.flags.includes(flag))
      return reject(s, `The way down is sealed. A fallen stone slab blocks the opening to the lower passage, and it won't shift by hand — something heavy put it there, and something mechanical will have to move it back.${knowsWinch ? " The old winch by the north wall is what moves it." : ""}`)
    }
    if ((EXIT_WORD.test(t) || /\b(?:go|step|come|get)\s+(?:out|outside)\b/.test(t)) && !SHACK_T.test(t)) return reject(s, "You're not inside anything — the quarry is open ground under open sky. There's nothing here to exit.")
  } else {
    /* clearing or road: one continuous space, and the shack stands in it. */
    if (entryVerb && PASSAGE_T.test(t)) return reject(s, "The lower passage lies beneath the Old Quarry, sealed under a fallen slab. Travel to the quarry first — the way down starts there, and the Travel buttons will take you.")
    if (entryVerb && CHAMBER_T.test(t)) return reject(s, "The deep chamber lies beyond the sealed stone door at the far end of the lower passage, beneath the quarry. Reach the lower passage first.")
    if (insideShack && exitishFull(t)) return exitShack()
    /* The shack, its (unmodified) door, or a bare "go in / go
     * inside" — the shack is the only inside around here. Entry
     * phrasings naming something else fall to the tail below. */
    if (entryVerb && (SHACK_T.test(t) || (DOOR_T.test(t) && !RUNE_DOOR_T.test(t)) || bareAfterEntryVerb(t))) return enterShack()
    if (!insideShack && (EXIT_WORD.test(t) || EXIT_MOVE.test(t)) && (SHACK_T.test(t) || (DOOR_T.test(t) && !RUNE_DOOR_T.test(t)))) return reject(s, "You're not inside the shack — you're standing outside it, in the open air. There's nothing to exit.")
    if (!insideShack && (EXIT_WORD.test(t) || /\b(?:go|step|come|get)\s+(?:out|outside)\b/.test(t) || WHOLE_OUTSIDE.test(t))) return reject(s, s.scene === 'road' ? "You're out on the open track. There's nothing here to exit." : "You're already outside — open air, grass, and the old road. There's nothing here to exit.")
  }
  /* Tail: entry verbs aimed at things that are somewhere else, or
   * that have no inside at all — specific honest answers, reusing the
   * scenery index's own "not here" texts. */
  if (entryVerb || throughVerb) {
    for (const entry of SCENERY_INDEX) {
      if (entry.pattern.test(t) && !entry.scenes.includes(s.scene)) return reject(s, entry.absent)
    }
    for (const entry of NO_INSIDE) {
      if (entry.pattern.test(t) && entry.scenes.includes(s.scene)) return reject(s, entry.text)
    }
  }
  return null
}

function resolveScenarioCore(raw:string,current:GameState):Resolution{
 const input=raw.trim(),s:GameState=structuredClone(current),t=correctCommonTypos(normalizeCommonCommandPhrases(input.toLowerCase()));
 if(!input)return reject(s,"Write what your character attempts before submitting.");
 if(input.length>320)return reject(s,"Keep a scenario under 320 characters so the action stays clear.");
 /* A bare "investigate" (or "examine"/"inspect") names no target:
  * list what this scene still holds that hasn't been investigated,
  * and hold the list as a pending pick for the player's next input.
  * Everything already investigated here is named as done instead. */
 if(!s.combat&&BARE_INVESTIGATE.test(t)){
  const remaining=investigablesHere(s)
  if(remaining.length===0)return {accepted:true,message:`${s.player.name} has already investigated everything here worth a closer look. Nothing in this place is left unexamined.`,prompt:"What do you do?",state:s}
  s.pendingInvestigate=remaining.map(entry=>entry.id)
  return {accepted:true,message:`${s.player.name} looks at what there is to investigate. There's ${listNames(remaining.map(entry=>entry.name))}. Which one do they pick?`,prompt:"Name one to investigate it.",state:s}
 }
 const intent=interpretPlayerIntent(normalizeCommonCommandPhrases(input),getIntentWorldEntities(s));
 if(/destroy the world|kill everyone|become god|instantly teleport|rewrite reality|summon an army|i win|skip to the end/.test(t))return reject(s,"That outcome is far beyond your character's current abilities and the world's established rules.");
 const intentNpc=intent.entityId?s.npcs.find(npc=>npc.id===intent.entityId):undefined;
 if(intentNpc&&intentNpc.alive===false){
  if(/look|examine|inspect|study|observe|search/.test(t))return {accepted:true,message:`${intentNpc.name} lies dead. Whatever they knew went out of the world with them; the fact of it stays.`,prompt:"What do you do?",state:s};
  return reject(s,`${intentNpc.name} is dead. The dead can't answer, trade, or fight — that ended when they fell.`);
 }
 if(s.combat)return resolveCombatTurn(s,t);
 /* Entry/exit movement is claimed here — before the gibberish gate
  * ("exit", "chamber", "get" are not in its vocabulary) and before
  * the travel catch-all that used to misroute "head into the shack"
  * and underground "leave" to the road. */
 const entryExit=resolveEntryExit(s,t);if(entryExit)return entryExit;
 /* THE WORLD ASKS — the two authored answers. These resolve the
  * pending questions the interruption system (below) puts to the
  * player; they are gated on the event flags, so the same words
  * spoken at any other time mean nothing special. */
 if(s.flags.includes("mara_request_pending")&&/take up|accept|agree/.test(t)&&/mara|request/.test(t)){
  s.flags=s.flags.filter(flag=>flag!=="mara_request_pending");add(s,"mara_request_accepted");addJournal(s,{id:"commitment-mara-request",category:"commitment",title:"MARA'S REQUEST",text:"Mara asked you to check the milestone east of the clearing for Tomas's mark — he used to cut his initials where the road turned. She would know his hand anywhere.",status:"open"});addJournal(s,{id:"lead-milestone",category:"lead",title:"THE MILESTONE",text:"Check the milestone east of the clearing for Tomas's initials. Mara says he marked the road where it turned, like a boy marking a tree.",status:"open"});recordWorldEvent(s,"You took up Mara's request: check the milestone for Tomas's mark.")
  return {accepted:true,message:"“Thank you,” Mara says, and means it in a way that costs her. “East of the clearing, where the road straightens — there's a milestone. Tomas used to cut his initials in things when he thought no one was watching. Trees. Fences. Once, memorably, a magistrate's door.” Her mouth does something complicated. “If his mark's on that stone, he passed this way on purpose. If it isn't — ” She looks at the lantern instead of finishing. “Just look. Please.”",prompt:"The milestone stands east of the clearing. Mara is counting on you.",state:s}
 }
 if(s.flags.includes("derren_confrontation_pending")&&/show/.test(t)&&/tablet|derren/.test(t)){
  s.flags=s.flags.filter(flag=>flag!=="derren_confrontation_pending");add(s,"derren_confronted");add(s,"derren_confronted_truth");const note=changeFactionStanding(s,"quarry-keepers",1,"you answered Derren honestly about what you took from below");addJournal(s,{id:"discovery-derren-truth",category:"discovery",title:"THE KEEPER, TOLD TRUE",text:"Derren Holt climbed out of his quarry to ask what you took from below — and you showed him the tablet. He read it the way a man reads weather: for what it will do to him.",status:"open"});recordWorldEvent(s,"You showed Derren the ancient tablet, and answered him honestly.")
  return {accepted:true,message:withStandingNote("You unwrap the tablet and hold it out. Derren doesn't touch it — he reads it the way a man reads weather, for what it will do to him. “Counting,” he says at last. “It's a census. Of everything that walks.” He looks up, and some of the fight goes out of his shoulders. “You could have lied. Most do — it's the local crop.” He steps back. “Keep it. Bury it, burn it, I don't care — no. I do care. Just… don't let it finish counting you.”",note),prompt:"Derren has his answer. The tablet is yours to carry — and to wonder about.",state:s}
 }
 if(intent.action==="unknown"){
  const vocab=gibberishVocab(s)
  const unknownToken=t.split(/[^a-z0-9]+/).filter(token=>token.length>=3).find(token=>!vocab.has(token))
  if(unknownToken)return reject(s,`I don't understand that — I couldn't work out a concrete action from it, and "${unknownToken}" isn't something your character can do here. The buttons below are the whole of what you can do from here — look around, approach someone, question the bush, check your gear, rest, or head down the road.`)
 }
 if(/\bread\b/.test(t)&&!/notebook|letter|writing|inscription|tablet|scratched|altar|field note|rune|door/.test(t)){
  if(/spellbook|spell book/.test(t)){
   if(!s.player.inventory.includes("spellbook"))return reject(s,"You don't carry a spellbook — your training never put one in your hands.")
   return {accepted:true,message:"You open your spellbook and page through it in the fading light. One spell is marked as truly learned — the small mending phrase. The rest is still a master's notes you can't yet work: wards, sparks, a weather charm, all beyond you for now.",prompt:"The book holds no more than you already knew. What do you do?",state:s}
  }
  return reject(s,"There's nothing here for you to read — no sign, no posted notice, no loose page. The only writing this place holds is cut into stone, deeper in.")
 }
 if(/regenerat|regrow|restore.*arm|limb.*spell/.test(t)){if(!s.player.skills.includes("minor magic"))return reject(s,"You don't know a regeneration spell. Your current training gives you no way to regrow a lost limb.");return reject(s,"Minor magic can close small wounds, not regrow a limb. You would need rare, advanced healing magic.");}
 if(/cast|spell|magic|enchant/.test(t)){if(!s.player.skills.includes("minor magic"))return reject(s,"You have no magical training or known spells.");if(/heal|mend|close.*wound/.test(t)){s.player.health=Math.min(s.player.maxHealth,s.player.health+2);s.time="LATE DUSK";add(s,"used_minor_healing");return {accepted:true,message:"You press a trembling hand to the scrape and whisper the small mending phrase from your lessons. A faint warmth closes the shallow wound. The magic leaves you tired, but steadier.",prompt:"The clearing is quiet again. The bush watches you carefully. What do you do next?",state:s};}return reject(s,"You know only basic mending magic. No other spell is established in your spellbook.");}
 if(/shield|block|parry|deflect/.test(t)){if(!s.player.inventory.includes("wooden shield"))return reject(s,"You don't have a shield. You can still dodge, retreat, or use something you are carrying.");s.time="LATE DUSK";return {accepted:true,message:"You bring the wooden shield up. Its worn rim catches the light as you settle your footing. There is no attacker here yet, but the stance is solid and ready.",prompt:"The bush tilts toward the tree line. Something rustles beyond the broken fence. How do you respond?",state:s};}
 if((/feed/.test(t)||(/give|offer|hand/.test(t)&&/ration|food/.test(t)))&&/dog|stray|hound|mutt/.test(t)&&!(s.scene==="quarry"&&!s.flags.includes("road_dog_shadowing"))){
  const stray=creatureOf(s,"road-dog")
  if(!stray?.alive)return reject(s,"The stray dog is dead. There is nothing left to feed but the crows, and they have not asked.")
  if(!s.player.inventory.includes("dried rations"))return reject(s,"You have nothing a dog would call food. The keepers' cache beneath the milestone east of the clearing is said to hold dried rations — if a bush's memory can be trusted.")
  const strayHere=s.scene==="road"?stray.fledDay!==s.day:(s.flags.includes("road_dog_shadowing")&&(s.scene==="clearing"||s.scene==="quarry")&&stray.fledDay!==s.day)
  if(!strayHere)return reject(s,"There is no stray dog here to feed. It keeps to the eastbound track — and lately, to the edges of wherever you are.")
  s.player.inventory=s.player.inventory.filter(item=>item!=="dried rations");add(s,"fed_road_dog");recordWorldEvent(s,"You fed the stray dog from the keepers' rations.")
  return {accepted:true,message:"You tear the ration packet and toss half of it onto the ground midway between you — the ancient treaty distance. The stray dog creeps in on its belly, snatches it, and retreats exactly as far as it came before eating, watching you the whole time. Trust, purchased at the going rate: one meal, no sudden movements.",prompt:"The stray will remember who fed it. Dogs keep better ledgers than people.",state:s}
 }
 if(/attack|stab|slash|strike|fight|swing|hit|punch|kick|lunge/.test(t)){
  if(s.scene==="quarry"&&/dog|hound|beast|mutt/.test(t)&&creatureOf(s,"quarry-dog")&&!creatureOf(s,"quarry-dog")!.alive)return reject(s,creatureMeta("quarry-dog")!.deadText);
  if(s.scene==="road"&&/boar|tusker/.test(t)&&creatureOf(s,"track-boar")&&!creatureOf(s,"track-boar")!.alive)return reject(s,creatureMeta("track-boar")!.deadText);
  if(s.scene==="road"&&/dog|hound|beast|mutt/.test(t)&&creatureOf(s,"road-dog")&&!creatureOf(s,"road-dog")!.alive)return reject(s,creatureMeta("road-dog")!.deadText);
  if(s.scene==="quarry"&&/dog|hound|mutt/.test(t)&&creatureOf(s,"quarry-dog")?.alive&&creatureOf(s,"quarry-dog")!.fledDay===s.day)return reject(s,"The feral dog fled into the dark after your last fight and is keeping well away. It is still out there, hurt — but you will not corner it again today.");
  if(s.scene==="road"&&/boar|tusker/.test(t)&&creatureOf(s,"track-boar")?.alive&&creatureOf(s,"track-boar")!.fledDay===s.day)return reject(s,"The territorial boar crashed off into the pines after your last fight and is keeping well away. It is still out there, hurt — but you will not corner it again today.");
  if(s.scene==="road"&&/dog|hound|mutt/.test(t)&&creatureOf(s,"road-dog")?.alive&&creatureOf(s,"road-dog")!.fledDay===s.day)return reject(s,"The stray dog slunk off into the pines after your last fight and is keeping well away. It is still out there, hurt — but you will not corner it again today.");
  const targetId=intent.entityId==="quarry-dog"?"quarry-dog"
   :intent.entityId==="track-boar"?"track-boar"
   :intent.entityId==="road-dog"?"road-dog"
   :intent.entityId&&s.npcs.some(npc=>npc.id===intent.entityId)?intent.entityId
   :s.scene==="quarry"&&/keeper|guard|quarryman/.test(t)?"derren-holt"
   :(s.scene==="clearing"||s.scene==="road")&&/traveler|woman|stranger/.test(t)?"mara-venn"
   :null;
  if(targetId==="quarry-dog")return startCombat(s,"quarry-dog","player","You set yourself against the feral dog stalking the quarry pit. This is a fight now.",true);
  if(targetId==="track-boar")return startCombat(s,"track-boar","player","You set yourself against the territorial boar holding the eastbound track. This is a fight now.",true);
  if(targetId==="road-dog")return startCombat(s,"road-dog","player","You set yourself against the stray dog ranging the eastbound track. This is a fight now.",true);
  if(targetId){
   const npc=s.npcs.find(person=>person.id===targetId)!;
   if(!(NPC_SCENES[npc.id]??[]).includes(s.scene))return reject(s,npc.id==="derren-holt"?"That target is at the Old Quarry, beyond the pine ridge. Travel to the quarry first — he is not going anywhere.":`${npc.name} is not here to fight.`);
   return startCombat(s,npc.id,"player",`You turn on ${npc.name}, weapon hand ready. This is a fight now.`,true);
  }
 }
 if(/attack|stab|slash|strike|fight|swing/.test(t)){if(!s.player.inventory.some(x=>/knife|dagger|sword/.test(x)))return reject(s,"You don't have a weapon equipped — and there's no clear target in reach anyway. The Attack buttons name everything here you could honestly swing at.");s.time="LATE DUSK";return {accepted:true,message:"You draw your small blade and test its balance. There is no clear target in the clearing, so you hold your strike rather than cutting blindly into the dark.",prompt:"The movement in the trees stops. You have a moment to choose your next move.",state:s};}
 if((/lantern/.test(t)||(/\bglow\b/.test(t)&&!/strange/.test(t)))&&/head|walk|go|move|approach|follow|descend|make my way/.test(t)&&!["quarry","lower-passage","deep-chamber"].includes(s.scene)){
  const mara=s.npcs.find(person=>person.id==="mara-venn")
  if(mara){
   /* The lantern is hers: when she is gone, the light is gone too —
    * the track is dark where she used to watch, and the words say
    * so rather than walking the player to an empty post. */
   if(mara.gone)return reject(s,"The lantern glow is gone from the track — Mara left at dawn, and no light burns where she used to watch.")
   if(s.scene==="clearing"){s.player.location="The Eastbound Track";s.scene="road";add(s,"left_clearing")}
   if(Math.hypot(mara.x-s.player.x,mara.z-s.player.z)<=2.5)return {accepted:true,message:"You are already standing in the lantern glow. Mara Venn waits by her lantern, watching the road \u2014 close enough to speak with.",prompt:"What do you say to Mara?",state:s}
   movePlayerToward(s,mara.x,mara.z,1.4)
   return {accepted:true,message:"You take the branch that descends toward the faint lantern glow. The light steadies as you near, until it resolves into a lantern held by a traveler on the track \u2014 Mara Venn, watching the road. You stop within speaking distance of her.",prompt:"Mara looks up as you approach. What do you say or ask?",state:s}
  }
 }
 if(/approach|move toward|move closer to|walk toward|walk up to|walk over to|come closer to|sneak toward|sneak over to|sneak to|creep toward|creep closer to|head toward|head over to/.test(t)||(/walk to|walk over to|move to|go to|go over to|run to/.test(t)&&/mara|bush|bramble|shack|door|scarf|derren|winch|light|glow/.test(t))){
  if(/derren|keeper|guard|quarryman|scarf|blue cloth|winch|light|glow/.test(t)&&s.scene!=="quarry")return reject(s,"That target is at the Old Quarry, beyond the pine ridge. Travel to the quarry first — then it will be within approach.")
  if(/notebook|scratched|writing|footprints/.test(t)&&s.scene!=="lower-passage")return reject(s,"That clue is deeper in the lower passage. Reach the passage first.")
  if(/door|rune|stone gate/.test(t)&&!["lower-passage","deep-chamber"].includes(s.scene))return reject(s,"That clue is deeper in the lower passage. Reach the passage first.")
  if(/altar|inscription|tablet/.test(t)&&s.scene!=="deep-chamber")return reject(s,"The altar is beyond the sealed door. Reach the deep chamber first.")
  if(/quarry|stone pit/.test(t)&&s.scene!=="quarry"){s.player.location="The Old Quarry";s.scene="quarry";s.player.x=0;s.player.z=3;add(s,"visited_quarry");recordWorldEvent(s,"You reached the old quarry beyond the pine ridge.");return {accepted:true,message:"You follow the faint trail through the pines until it opens onto the abandoned quarry. Strange lights drift between broken stone pillars. Something orange lies near the edge of the pit.",prompt:"What do you investigate first?",state:s};}
  const registeredTarget=getIntentWorldEntities(s).find(entity=>entity.id===intent.entityId)
  const target=registeredTarget?{x:registeredTarget.x,z:registeredTarget.z,name:registeredTarget.name}:/notebook|scratched|writing|footprints/.test(t)?{x:-3.8,z:-4,name:"the scratched writing"}:null
  if(!target&&s.flags.includes("road_dog_shadowing")&&/dog|stray/.test(t)&&(s.scene==="clearing"||s.scene==="quarry"))return {accepted:true,message:"You start toward the stray dog at the edge of the trees. It retreats exactly as far as you advance, unhurried, almost bored — it has measured you and set its distance, and it keeps the measurement like a religion.",prompt:"The stray keeps its distance. It is not leaving, though. That is new.",state:s}
  if(!target)return reject(s,"There's nothing here that answers to that. The Approach buttons name everyone — and everything — you can walk to from where you stand.")
  const dx=target.x-s.player.x,dz=target.z-s.player.z,distance=Math.hypot(dx,dz)
  if(registeredTarget&&registeredTarget.id==="quarry-dog"&&distance<=DOG_LUNGE_RANGE)return startCombat(s,"quarry-dog","opponent","You are already within the feral dog's reach — it lunges, all teeth and flying gravel.")
  if(registeredTarget&&registeredTarget.id==="track-boar"&&distance<=BOAR_TERRITORY_RANGE)return startCombat(s,"track-boar","opponent","You are already inside the territorial boar's ground — it wheels on you, snorting.")
  if(registeredTarget&&registeredTarget.id==="road-dog"&&distance<=DOG_LUNGE_RANGE&&!s.flags.includes("fed_road_dog"))return startCombat(s,"road-dog","opponent","You are already within the stray dog's reach — it lunges, all teeth and scrabbling claws.")
  /* PEOPLE ARE NOT FURNITURE (Jacob: "I approach a character and they
   * are covering my character"). The old approach stopped the player
   * 0.55 units from the target's centre — inside the target's own
   * figure, so the two sprites stacked and one buried the other. A
   * person is approached to SPEAKING distance (PERSON_APPROACH_STOP):
   * adjacent, both figures whole. And if the player is already closer
   * than that — standing on the same spot after a step, a spawn or a
   * schedule move — the pair settles: the NPC steps aside to speaking
   * distance (Bramble, being rooted, cannot, so the player steps
   * back instead). The destination is never the target's own spot. */
  const personTarget=registeredTarget&&(registeredTarget.id==="mara-venn"||registeredTarget.id==="derren-holt"||registeredTarget.id==="old-bramble")?registeredTarget.id:null
  let settledNote=""
  if(personTarget){
   if(distance<PERSON_APPROACH_STOP){
    const ux=distance>0.01?dx/distance:0.83,uz=distance>0.01?dz/distance:0.55
    if(personTarget==="old-bramble"){
     s.player.x=Number((target.x-ux*PERSON_APPROACH_STOP).toFixed(2));s.player.z=Number((target.z-uz*PERSON_APPROACH_STOP).toFixed(2))
     settledNote=`You step back a pace from ${target.name} — near enough to talk, far enough to see it whole.`
    }else{
     const npc=s.npcs.find(person=>person.id===personTarget)
     if(npc){npc.x=Number(Math.max(-11,Math.min(11,s.player.x+ux*PERSON_APPROACH_STOP)).toFixed(2));npc.z=Number(Math.max(-12,Math.min(8,s.player.z+uz*PERSON_APPROACH_STOP)).toFixed(2))}
     settledNote=`${target.name} steps back half a pace, making room — near enough to talk, far enough to see.`
    }
   }else movePlayerToward(s,target.x,target.z,PERSON_APPROACH_STOP)
  }else{
   if(distance<0.8)return {accepted:true,message:`You are already close to ${target.name}.`,prompt:"What do you do now?",state:s}
   movePlayerToward(s,target.x,target.z,0.55)
  }
  if(registeredTarget&&registeredTarget.id==="quarry-dog")return startCombat(s,"quarry-dog","opponent","You close in on the feral dog — and it lunges, all teeth and flying gravel.")
  if(registeredTarget&&registeredTarget.id==="track-boar")return startCombat(s,"track-boar","opponent","You close in on the territorial boar — it wheels on you, snorting, and drops its head.")
  if(registeredTarget&&registeredTarget.id==="road-dog"){if(s.flags.includes("fed_road_dog"))return {accepted:true,message:"You close in on the stray dog slowly, hands low and open. It watches every step — then, at the last moment, it only backs up two paces and sits. Sits. Like a dog that has decided you are a person who brings food, and that this is a category worth keeping alive.",prompt:"The stray dog, at peace. It will still remember teeth if you offer them.",state:s};return startCombat(s,"road-dog","opponent","You close in on the stray dog — and it lunges, all teeth and scrabbling claws.")}
  const arrival=settledNote||`You make your way to ${target.name}, keeping your attention on the surroundings.`
  if(registeredTarget&&["mara-venn","derren-holt","old-bramble"].includes(registeredTarget.id)){
   const clause=input.split(/\s+and\s+/i).slice(1).find(part=>/talk|speak|ask|say|greet|hello|hail|question|tell|chat|call/.test(part.toLowerCase()))
   if(clause){
    const firstName=registeredTarget.name.split(" ")[0].toLowerCase()
    const named=clause.toLowerCase().includes(firstName)||(registeredTarget.id==="old-bramble"&&/bush|bramble/.test(clause.toLowerCase()))
    const inner=resolveScenarioCore(named?clause:`${clause.trim()} to ${registeredTarget.name}`,s)
    return {...inner,message:`${arrival} ${inner.message}`}
   }
  }
  return {accepted:true,message:arrival,prompt:"You are within reach now. What do you do?",state:s};
 }
 if(/move|walk|run|sneak|step/.test(t)&&/north|south|east|west|forward|backward|back/.test(t)){
  const step=/run/.test(t)?2.0:1.1
  const dx=/east|right/.test(t)?step:/west|left/.test(t)?-step:0
  const dz=/north|forward/.test(t)?-step:/south|backward|back/.test(t)?step:0
  s.player.x=Number(Math.max(-8.5,Math.min(8.5,s.player.x+dx)).toFixed(2))
  s.player.z=Number(Math.max(-12,Math.min(8,s.player.z+dz)).toFixed(2))
  return {accepted:true,message:"You change position, choosing your footing carefully. The clearing shifts around you as you move.",prompt:"What do you do from here?",state:s};
 }
 if(s.scene==="quarry"&&s.flags.includes("winch_repaired")&&/descend|lower passage|go below|enter the passage/.test(t)){s.player.location="The Lower Passage";s.scene="lower-passage";s.player.x=0;s.player.z=3;add(s,"entered_lower_passage");recordWorldEvent(s,"You descended into the lower passage beneath the quarry.");return {accepted:true,message:"You step through the gap and descend a narrow stair cut into the rock. The sounds of the quarry fade behind you. Orange veins of crystal pulse in the walls, and fresh footprints continue deeper into the dark.",prompt:"The passage bends ahead. Something has been scratched into the stone beside the footprints. What do you inspect?",state:s};}
 if(/travel|head|walk|go|follow|take/.test(t)&&/quarry|stone pit/.test(t)){if(s.scene==="quarry")return {accepted:true,message:"You are already at the Old Quarry. Broken pillars ring the pit, gravel shifts under your boots, and the strange lights drift where they will.",prompt:"What do you investigate here?",state:s};s.player.location="The Old Quarry";s.scene="quarry";s.player.x=0;s.player.z=3;s.time="NIGHT";add(s,"visited_quarry");recordWorldEvent(s,"You reached the old quarry beyond the pine ridge.");return {accepted:true,message:"The track climbs through the pines and opens onto a wide, abandoned quarry. Strange lights drift between the broken stone pillars. Something orange lies near the edge of the pit.",prompt:"The quarry is quiet except for a faint ringing beneath the stones. What do you investigate?",state:s};}
 if(/\bfollow\b/.test(t)&&/mara|derren|bramble|traveler|keeper|bush|quarryman/.test(t)){
  const targetId=/derren|keeper|quarryman/.test(t)?"derren-holt":/bramble|bush/.test(t)?"old-bramble":"mara-venn"
  const npc=s.npcs.find(person=>person.id===targetId)
  if(!npc||!(NPC_SCENES[npc.id]??[]).includes(s.scene))return reject(s,`${npc?.name??"That person"} isn't here to follow — nobody by that description shares this place with you right now.`)
  if(npc.gone)return reject(s,`${npc.name} is gone from the road — she left at dawn, and there is no one here to follow any more.`)
  if(targetId==="old-bramble")return {accepted:true,message:"You fall in behind Old Bramble and wait. Nothing happens. Bramble is a bush; its whole journey is the yard of earth its roots can reach, and it has seen the world exactly once, from here, and formed its opinions accordingly. “Were you expecting a procession?” it asks.",prompt:"What do you do?",state:s}
  passWorldTime(s,4)
  return {accepted:true,message:`You fall in a few paces behind ${npc.name}, matching step without crowding. ${targetId==="mara-venn"?"She glances back once — checking whether you're following her or just sharing the road — and, deciding it's the road, lets you be.":"He checks over his shoulder once, weighs you, and goes back to his rounds without a word."} For now, the way you're both walking is the same way.`,prompt:"What do you do?",state:s}
 }
 if(/leave|head|travel|walk|go to|follow|take the road/.test(t)){if(s.scene==="road"&&/road|track/.test(t))return {accepted:true,message:"You are already on the Eastbound Track. The road runs east under the pines, and a lantern glow burns far down the descending branch.",prompt:"Which way do you take from here?",state:s};/* THE OPENING BEAT, verb three: leaving the clearing on foot
   * is the walk — the flag is the beat's record of it, set before
   * the scene flips so the check sees the clearing it left. */
  if(s.scene==="clearing")add(s,"opening_walked_road");s.player.location="The Eastbound Track";s.scene="road";s.player.x=0;s.player.z=-2;s.time="NIGHT";add(s,"left_clearing");return {accepted:true,message:"You leave the shack and follow the narrow track east. The trees crowd closer as the last light drains from the sky. Behind you, the bush calls something you can't quite make out.",prompt:"The track divides ahead: one branch descends toward a faint lantern glow; the other climbs into the dark pines. Which way do you take from here?",state:s};}
 if(/winch/.test(t)&&s.scene==="quarry"&&!/derren|keeper|guard/.test(t)){
  if(Math.hypot(s.player.x+2.8,s.player.z+2.5)>2.0)return reject(s,tooFarMessage(s,"The old winch",-2.8,-2.5,"use it","It stands beside the quarry's north wall."))
  if(/inspect|examine|look|study|investigate/.test(t))return {accepted:true,message:s.flags.includes("derren_rejammed")&&!s.flags.includes("winch_repaired")?"Fresh tool marks score the winch housing, bright in the rust. This wasn't weather or time — someone who knows the mechanism wedged a fresh stone into the lower gear, recently, and meant it. Derren's work, by the care of it. It will still clear the way it cleared before; he knows that too. This wasn't sabotage. It was a message with a return address.":"The winch is rusted almost solid. Its rope is frayed, and a stone has jammed the lower gear. It might still turn if someone clears the gear and braces the wheel.",prompt:"Derren mentioned the mechanism. What do you try?",state:s}
  if(/repair|fix|crank|turn|pull|use|clear/.test(t)){
   if(!s.flags.includes("derren_tomas_clue")&&!s.flags.includes("derren_helped")&&!s.flags.includes("derren_winch_hint")&&!s.flags.includes("mara_lower_passage_lead"))return reject(s,"You don't know enough about the winch yet. Ask Derren what happened to the lower passage.")
   if(s.flags.includes("winch_repaired")){s.pendingAction={command:"descend",label:"descending into the lower passage"};return {accepted:true,message:"The winch is already turning. The heavy stone slab has shifted enough to leave a narrow opening.",prompt:"The lower passage is open. Do you descend?",state:s}}
   const rejammed=s.flags.includes("derren_rejammed");if(rejammed)s.flags=s.flags.filter(flag=>flag!=="derren_rejammed")
   add(s,"winch_repaired");recordWorldEvent(s,`${s.player.name} cleared the jammed winch and shifted the stone slab.`)
   s.pendingAction={command:"descend",label:"descending into the lower passage"}
   return {accepted:true,message:rejammed?"You work the fresh stone out of the gear — it comes easier than the old one did; it was placed to be found. You brace the wheel and turn, and beneath the quarry the slab shifts aside again. Message received, keeper. Message answered.":"You clear the jammed gear and brace the wheel with your shoulder. The winch groans, then turns. Somewhere beneath the quarry, stone scrapes against stone as a slab shifts aside. A cold draft rises from the opening.",prompt:"The lower passage is open. Do you descend into the dark?",state:s}
  }
  return reject(s,"The winch can be examined — and, once you know how it works, repaired. Its buttons are the whole of it.")
 }
 if(/mara|traveler/.test(t)&&/derren|keeper/.test(t)&&s.flags.includes("derren_tomas_clue")){
  const mara=s.npcs.find(person=>person.id==="mara-venn")
  if(!mara)return reject(s,"Mara is nowhere along the road.")
  if(Math.hypot(s.player.x-mara.x,s.player.z-mara.z)>2.5)return reject(s,tooFarMessage(s,"Mara Venn",s.npcs.find(n=>n.id==="mara-venn")?.x??1.5,s.npcs.find(n=>n.id==="mara-venn")?.z??-7.2,"talk to","Look for her lantern beside the eastbound track."))
  changeNpcRelationship(s,"mara-venn","derren-holt",1,"Learned that Derren confirmed Tomas entered the lower passage.")
  return {accepted:true,message:"Mara looks toward the quarry ridge. “Derren told you what he saw? He's difficult — a man who'd argue with his own shadow over the rent — but he watches that place more closely than anyone. If he says Tomas went below, I believe him.”",prompt:"Mara's opinion of Derren has warmed. What do you do next?",state:s}
 }
 if((/derren|keeper|quarryman/.test(t)||(/\bguard\b/.test(t)&&/talk|speak|ask|tell|greet|hello|question|approach|threaten|apologize|help|offer|follow|meet/.test(t)))&&!gestureOnly(t)){
  if(s.scene!=="quarry")return reject(s,"Derren Holt is too far away to talk to — he keeps the Old Quarry, beyond the pine ridge, and you haven't reached his post yet. Travel to the quarry first, then approach Derren at the quarry entrance.")
  const npc=s.npcs.find(n=>n.id==="derren-holt")
  if(!npc)return reject(s,"The quarry keeper is nowhere to be found.")
  if(Math.hypot(s.player.x-npc.x,s.player.z-npc.z)>2.5)return reject(s,tooFarMessage(s,"Derren Holt",npc.x,npc.z,"talk to","He keeps watch near the quarry entrance."))
  if(/threaten|lie to|intimidate/.test(t)){if(standingOf(s,"quarry-keepers")<=-2&&s.flags.includes("derren_wronged"))return startCombat(s,"derren-holt","opponent","You threaten Derren again, here at his own post — and the keeper's patience finally breaks. He closes the gap between you and swings his tool.");npc.trust=Math.max(-3,npc.trust-2);const note=changeFactionStanding(s,"quarry-keepers",-2,"the Keepers mark those who threaten their own");add(s,"derren_wronged");npc.mood="hostile";npc.memories.push(`${s.player.name} threatened him on day ${s.day}.`);recordWorldEvent(s,`${s.player.name} threatened Derren at the quarry.`);return {accepted:true,message:withStandingNote("Derren plants his boots in the gravel. “You don't want trouble in this place. The stones make enough of it — and unlike me, they don't have to live with you afterward.”",note),prompt:"The keeper's hand rests on the haft of his tool. What do you do?",state:s};}
  if(/apologize|say sorry|make amends/.test(t)){npc.trust=Math.min(5,npc.trust+2);npc.mood="wary";npc.memories.push(`${s.player.name} apologized on day ${s.day}.`);let note:string|null=null;if(s.flags.includes("derren_wronged")&&standingOf(s,"quarry-keepers")<0){s.flags=s.flags.filter(flag=>flag!=="derren_wronged");note=changeFactionStanding(s,"quarry-keepers",1,"you apologized to Derren for threatening him, and he accepted it")}return {accepted:true,message:withStandingNote("Derren lets out a slow breath. “Fine. Apology accepted. The grudge I'll keep, for emergencies. We stay practical from here on.”",note),prompt:"What do you need to know about the quarry?",state:s};}
  if(/marker|debt/.test(t)&&s.player.inventory.includes("debt marker")){
   if(/give|hand|pay/.test(t)&&s.flags.includes("derren_named_debt")&&!s.flags.includes("debt_paid")){s.player.inventory=s.player.inventory.filter(item=>item!=="debt marker");add(s,"debt_paid");npc.trust=Math.min(5,npc.trust+1);const note=changeFactionStanding(s,"quarry-keepers",1,"you settled an old company debt with the last of the company");setJournalStatus(s,"lead-motivation-debt","resolved");addJournal(s,{id:"discovery-debt-paid",category:"discovery",title:"THE DEBT, SETTLED",text:"Derren Holt accepted the factor's marker in settlement of the old debt. The Quarry Keepers are square with you — the first time the company has been square with anyone, according to its last employee.",status:"open"});recordWorldEvent(s,"You settled the old debt: Derren accepted the factor's marker.");return {accepted:true,message:withStandingNote("Derren turns the marker over once, twice — then pockets it with the care of a man burying something small. “Company's square with you,” he says. “First time the company's been square with anyone. There's no one left to tell, so I'll tell the stones. They've heard worse.”",note),prompt:"The old debt is settled. The quarry, as ever, is not.",state:s};}
   if(!s.flags.includes("derren_named_debt")){add(s,"derren_named_debt");addJournal(s,{id:"lead-motivation-debt",category:"lead",title:"THE OLD DEBT",text:"The stamp on your debt marker is the Quarry Keepers' old company mark — Derren Holt recognized it on sight. The debt is owed to the company, and he is what's left of it.",status:"open"});recordWorldEvent(s,"Derren recognized the stamp on the debt marker: a Quarry Keepers company mark.");return {accepted:true,message:"Derren goes still at the sight of the brass marker — the way men go still at a voice from a shut room. “Where did you — ” He takes it, turns it to the light, and reads the stamp with his thumb. “Factor's marker. Company stamp, company number. That debt's owed to the quarry company, friend.” He hands it back like it weighs more than brass. “And I'm what's left of the company. I do the collecting now. It's mostly symbolic. Like the company.”",prompt:"Derren knows the marker. The debt has a face now — his.",state:s};}
   return {accepted:true,message:"Derren nods at the marker in your hand. “Company paper, company debt. When you're ready to settle it, settle it. I'll be here. It's the one appointment in my life that's never been kept, so you'll forgive me for not holding my breath.”",prompt:"The marker, the debt, the keeper. What do you do?",state:s};
  }
  if(standingOf(s,"quarry-keepers")<=-2)return reject(s,"Derren turns his back and will not speak with you. The Quarry Keepers have marked you as a threat since you threatened him at his own post. The Apologize button at his post is how you begin making it right.")
  if(/mara|traveler/.test(t)&&s.flags.includes("mara_helped")){changeNpcRelationship(s,"derren-holt","mara-venn",1,"Learned that Mara is searching for her missing brother Tomas.");return {accepted:true,message:"Derren's expression softens a fraction. “Mara's been on that road every day. Tomas shouldn't have gone below alone. If you see her, tell her the quarry keeper hasn't forgotten. Don't tell her I said it nicely — I have a reputation.”",prompt:"Derren has begun to see Mara's search differently. What do you ask him?",state:s};}
  if(/winch|mechanism|lower passage/.test(t)&&npc.trust<0)return reject(s,"Derren won't explain the winch after the way you treated him. Apologize or earn back his trust.")
  if(/winch|mechanism|lower passage/.test(t)){add(s,"derren_winch_hint");recordWorldEvent(s,"Derren explained how the old winch opens the lower passage.");return {accepted:true,message:"“The winch is on the north wall. The lower gear is jammed with stone. Clear it, brace the wheel, then turn slowly. And don't stand beneath the slab — if it drops on you, I'm the one who has to explain the shape of you to Mara.”",prompt:"You know how to operate the winch. What do you do?",state:s};}
  if(/tomas|brother|scarf/.test(t)){add(s,"derren_tomas_clue");addJournal(s,{id:"lead-lower-passage",category:"lead",title:"LOWER PASSAGE",text:"Derren saw Tomas enter the lower passage. Something heavy sealed it afterward.",status:"open"});if(!npc.memories.includes("saw_tomas"))npc.memories.push("Saw a traveler wearing a blue scarf enter the lower passage.");recordWorldEvent(s,"Derren confirmed that Tomas entered the quarry's lower passage.");return {accepted:true,message:"Derren nods toward the broken pillars. “A young man came through wearing a blue scarf. Asked about the lights. Went down into the lower passage. I heard stone grind shut after him. I did not go down after him — I want that noted. I considered it, briefly, the way a coward considers a cold river.”",prompt:"The lower passage is blocked by something heavy. What do you investigate?",state:s};}
  if(/light|glow|pillar|strange/.test(t)){add(s,"derren_light_clue");hearRumor(s,RUMOR_CATALOG["quarry-lights-storm"]);npc.memories.push("Explained the quarry lights began after a storm.");return {accepted:true,message:"“They started after the storm three weeks back. First one light, then two. The pillars ring when they move. I keep people away because the ground shifts under them.”",prompt:"Derren watches the lights between the pillars. What do you ask or do?",state:s};}
  if(/help|offer|assist/.test(t)){npc.trust=Math.min(5,npc.trust+1);const firstHelp=!s.flags.includes("derren_helped");const note=firstHelp?changeFactionStanding(s,"quarry-keepers",1,"you offered to help Derren watch over the lower passage"):null;npc.mood="cooperative";add(s,"derren_helped");addJournal(s,{id:"commitment-derren-holt",category:"commitment",title:"DERREN HOLT",text:"You offered to help Derren investigate the lower passage.",status:"open"});recordWorldEvent(s,`${s.player.name} offered to help Derren investigate the lower passage.`);return {accepted:true,message:withStandingNote("Derren studies you, then points to a cracked winch beside the north wall. “If you're serious, that old mechanism might shift the fallen stone. I won't go down there — a man should know his limits, and mine is exactly at the top of those stairs — but I'll tell you what I know.”",note),prompt:"The winch is damaged. What do you inspect or try?",state:s};}
  if(!s.flags.includes("met_derren")){add(s,"met_derren");npc.trust+=1;npc.memories.push(`Met ${s.player.name} at the quarry on day ${s.day}.`);const tier=standingTier(standingOf(s,"quarry-keepers"));const intro=tier==="friendly"||tier==="trusted"?"A broad-shouldered keeper steps away from the lantern. “Derren Holt. I keep this quarry. Word travels the ridge — I hear you've been straight with folk. Still: don't touch the lights, don't go under the pillars, and we won't have a problem.”":tier==="hostile"||tier==="wary"?"A broad-shouldered keeper steps away from the lantern with his hand already on the haft of his tool. “Derren Holt. I keep this quarry — and I've heard about you. Don't touch the lights, don't go under the pillars, and don't test me.”":"A broad-shouldered keeper steps away from the lantern. “Derren Holt. I keep this quarry — 'keep' meaning I stand here telling people not to die, because their dying becomes my paperwork. Don't touch the lights, don't go under the pillars, and we won't have a problem.”";return {accepted:true,message:intro,prompt:"What do you ask Derren?",state:s};}
  const derrenTier=standingTier(standingOf(s,"quarry-keepers"));let derrenClosing=derrenTier==="friendly"||derrenTier==="trusted"?"Derren gives a short nod as you approach. “Keeper's honest word: the lower passage is sealed, and the lights aren't natural. Ask what you need — I'll answer straight.”":derrenTier==="hostile"||derrenTier==="wary"?"Derren folds his arms and looks past you toward the pillars. “I told you what I know. The lower passage is sealed, and the lights aren't natural. That's all you're getting.”":"Derren folds his arms. “I told you what I know. The lower passage is sealed, and the lights aren't natural. If you're still standing here, you're either lost or hoping I'll soften. Neither is my department.”"
  /* MEMORY: the keeper's greeting remembers what you actually did
   * down his quarry. One callback per deed, spoken once. */
  if(s.flags.includes("quarry_dog_dead")&&!s.flags.includes("callback_derren_dog")){add(s,"callback_derren_dog");derrenClosing="Derren's eyes go, once, to the empty ground where the dog used to range. “You killed it, then. It wasn't mine — it belonged to the quarry, same as me. It barked at who I told it to bark at.” A pause. “It was good at its job. There's less of that every year.”"}
  else if(s.flags.includes("derren_confronted_refused")&&!s.flags.includes("callback_derren_refused")){add(s,"callback_derren_refused");derrenClosing="Derren looks at you the way a man looks at a locked door he's stopped expecting to open. “Still nothing to show me? Then we've said all there is. The quarry keeps its secrets. So, apparently, do you.”"}
  else if(s.flags.includes("found_ancient_tablet")&&!s.flags.includes("derren_confronted")&&!s.flags.includes("callback_derren_tablet")){add(s,"callback_derren_tablet");derrenClosing="Derren's gaze drops to the shape under your pack's flap, and his face does something complicated and settles on tired. “You've got deep dust on you. And a weight that isn't rations. We'll talk about it, you and I. Above ground, where I can see your hands.”"}
  else if(s.flags.includes("entered_lower_passage")&&!s.flags.includes("callback_derren_below")){add(s,"callback_derren_below");derrenClosing="Derren sniffs once, pointedly, as you near. “You went down. I can smell the deep on you — cold stone and old orange. I won't ask what you saw. A man's limits, remember. Mine are at the top of those stairs, and they're load-bearing.”"}
  return {accepted:true,message:derrenClosing,prompt:"Ask about Tomas, the lights, or offer to help with the winch.",state:s};
 }
 if(/light|glow|glimmer|pillar/.test(t)&&s.scene==="quarry"){
  const distance=Math.hypot(s.player.x+1.5,s.player.z+5.5)
  if(distance>2.0)return reject(s,tooFarMessage(s,"The strange light",-1.5,-5.5,"study it","It drifts between the quarry pillars."))
  if(s.flags.includes("studied_quarry_light"))return {accepted:true,message:"The light pulses faintly between the stones. The orange fragment in your pack vibrates in answer, then falls still.",prompt:"The quarry has more secrets than the scarf. What do you investigate next?",state:s}
  s.player.inventory.push("orange glass fragment");add(s,"studied_quarry_light");addJournal(s,{id:"discovery-orange-glass",category:"discovery",title:"ORANGE GLASS",text:"A strange light collapsed into a humming orange fragment between the quarry pillars.",status:"open"});resolveRumor(s,"quarry-lights-storm","confirmed");recordWorldEvent(s,"You studied a strange light and recovered a humming orange glass fragment.")
  return {accepted:true,message:"The light hangs in the air like a drop of liquid amber. When you reach toward it, it collapses into a small orange glass fragment that hums against your palm. The pillars answer with a distant ringing.",prompt:"You found something that does not belong in an ordinary quarry. What do you do with it?",state:s};
 }
 if(/open|unseal|break/.test(t)&&/letter/.test(t)&&s.player.inventory.includes("sealed letter")){
  if(s.flags.includes("letter_opened"))return {accepted:true,message:"You have read it. The words have not improved with keeping: an itemized account of everything your old life cost, in a hand that never once shook. You fold it along its old creases. Some things you carry because putting them down feels like agreeing with them.",prompt:"The letter is read. It changes nothing and everything, in the usual proportions.",state:s}
  add(s,"letter_opened");setJournalStatus(s,"lead-motivation-letter","resolved");addJournal(s,{id:"discovery-letter-read",category:"discovery",title:"READ, AT LAST",text:"You opened the letter. It was a bill. For everything — itemized, dated, and correct. Your old life was never chasing you. It was invoicing you.",status:"open"});recordWorldEvent(s,`${s.player.name} finally opened the sealed letter.`)
  return {accepted:true,message:"Your hands are steadier than you expected. The seal breaks like it was never strong — only unchallenged. Inside: one page, in the hand you have not seen in years. It is a bill. Itemized. Dated. Correct to the last penny — every kindness costed, every debt of the heart given a figure and a due date. Your old life was never chasing you. It was invoicing you. You read it twice, and then you laugh, once, in a way that would worry a bystander.",prompt:"The letter is read. It changes nothing and everything, in the usual proportions.",state:s}
 }
 if(/portrait/.test(t)&&/bramble|bush/.test(t)){
  if(!s.player.inventory.includes("creased family portrait"))return reject(s,"You don't carry a portrait to show.")
  const bush=s.npcs.find(n=>n.id==="old-bramble")
  if(!bush||!(s.scene==="clearing"||s.scene==="road"))return reject(s,"Old Bramble is back in the clearing — there is no one here to show it to.")
  if(Math.hypot(s.player.x-bush.x,s.player.z-bush.z)>2.1)return reject(s,tooFarMessage(s,"Old Bramble",bush.x,bush.z,"show it the portrait","It watches from beside the old road."))
  if(s.flags.includes("bramble_portrait_seen"))return {accepted:true,message:"Old Bramble looks again, dutifully, the way the very old look at photographs of the less old. “Still that face. Still gone the way they went. The lights, friend. Everyone I lose, I lose upward — toward the quarry, toward the glow.”",prompt:"The one you lost went toward the lights. So did Tomas.",state:s}
  add(s,"bramble_portrait_seen");addJournal(s,{id:"lead-motivation-lost",category:"lead",title:"THE ONE YOU LOST",text:"The face beside yours in the portrait has been rubbed almost blank — by your thumb, over years. Someone out there has that face. The road is long, but it is not infinite.",status:"open"});addJournal(s,{id:"discovery-portrait-known",category:"discovery",title:"THE FACE, REMEMBERED",text:"Old Bramble knew the face in your portrait. They came through years ago, asking after the lights, and went up toward the quarry — the way everyone the road loses seems to go.",status:"open"});recordWorldEvent(s,"Old Bramble recognized the face in the portrait — they went toward the quarry lights, years ago.")
  return {accepted:true,message:"Old Bramble goes very still — for a bush, a significant achievement. “Oh,” it says. “Oh, that face. I knew that face when it had a body under it and somewhere to be. Came through here years back, asking after the lights, same as everyone I lose. Polite about it, too. Thanked a bush. You don't forget being thanked by the doomed.” It creaks, softer. “They went up toward the quarry, friend. They all do. It's the local exit.”",prompt:"The one you lost went toward the lights. So did Tomas.",state:s}
 }
 if(/portrait|debt marker|field notebook|notebook|sealed letter/.test(t)){
  const keepsake=s.player.inventory.find(item=>/creased family portrait|debt marker|field notebook|sealed letter/.test(item))
  const matchesKeepsake=keepsake==="creased family portrait"?/portrait/.test(t):keepsake==="debt marker"?/debt|marker/.test(t):keepsake==="field notebook"?/notebook/.test(t):/sealed letter|letter/.test(t)
  if(!keepsake||(!matchesKeepsake&&!/keepsake|personal item/.test(t)))return reject(s,"You don't have that keepsake. Check your inventory to see what you brought from home.")
  const detail=keepsake==="creased family portrait"?"The portrait is worn soft at the folds. Two figures stand in front of a summer house, but the face of the person beside you has been rubbed almost blank.":keepsake==="debt marker"?"The brass marker bears a merchant's stamp and a number scratched into the back. Whoever holds it is owed a favor—or expects one.":keepsake==="field notebook"?"The notebook is full of careful sketches: drifting lights, compass bearings, and dates from places far beyond this road. One symbol matches the strange glow you saw at the quarry.":"The letter is sealed with dark red wax. The name on the front is yours, written in a hand you haven't seen in years."
  if(keepsake==="creased family portrait")addJournal(s,{id:"lead-motivation-lost",category:"lead",title:"THE ONE YOU LOST",text:"The face beside yours in the portrait has been rubbed almost blank — by your thumb, over years. Someone out there has that face. The road is long, but it is not infinite.",status:"open"})
  else if(keepsake==="debt marker")addJournal(s,{id:"lead-motivation-debt",category:"lead",title:"THE OLD DEBT",text:"A brass marker, a merchant's stamp, a number scratched in the back. Whoever holds it is owed a favor — or expects one. Debts do not die of distance; they wait.",status:"open"})
  else if(keepsake==="field notebook")addJournal(s,{id:"lead-motivation-lights",category:"lead",title:"THE TRUTH OF THE LIGHTS",text:"Your notebook is full of lights that should not be: bearings, dates, one symbol drawn again and again. You came to learn what they are. The quarry is humming with them.",status:"open"})
  else if(keepsake==="sealed letter")addJournal(s,{id:"lead-motivation-letter",category:"lead",title:"THE SEALED LETTER",text:"A letter in a hand you have not seen in years, addressed to you, carried unopened all this way. Whatever it says, you have been outrunning it. It is patient. Paper is.",status:"open"})
  add(s,"examined_personal_keepsake");recordWorldEvent(s,`${s.player.name} examined their ${keepsake}.`)
  return {accepted:true,message:detail,prompt:"The keepsake reminds you why you left home. What do you do with that memory?",state:s};
 }
 if(/tablet/.test(t)&&/read|examine|study|inspect|look/.test(t)&&s.player.inventory.includes("ancient stone tablet")){
  const stage=inscriptionStage(s)
  if(stage<=0)return {accepted:true,message:"The tablet's markings shift under your eyes and refuse to hold still — a map one moment, a warning the next. Without the orange glass near, the stone keeps its own counsel.",prompt:"The tablet wants its glass.",state:s}
  if(stage>=2){
   if(!s.flags.includes("inscription_stage_2")){add(s,"inscription_stage_2");addJournal(s,{id:"discovery-inscription-2",category:"discovery",title:"THE INSCRIPTION, MOST OF IT",text:"With both fragments held near, the tablet's inscription reads almost whole: the lights are a census. They count what walks. What the counters do when the counting finishes, the last line said — before a newer hand scratched it out.",status:"open"});recordWorldEvent(s,"With both fragments, the tablet's inscription read almost whole.")}
   let payoff=""
   if(s.player.motivation==="Discover the truth behind strange lights"&&!s.flags.includes("lights_payoff")){add(s,"lights_payoff");setJournalStatus(s,"lead-motivation-lights","resolved");addJournal(s,{id:"discovery-notebook-last-page",category:"discovery",title:"THE NOTEBOOK'S LAST PAGE",text:"The final sketch in your field notebook is the inscription's own diagram, drawn years before you ever saw this tablet. You did not come here to find the lights. You came because, somehow, you had already started answering them.",status:"open"});payoff=" Then your hand stills. The diagram at the inscription's heart — the wheel of lights, the counting spokes — is the final sketch in your own field notebook, drawn years before you ever came to this road. You did not find the lights, traveler. Some part of you had already started answering them."}
   if(s.player.motivation==="Find someone I lost"&&!s.flags.includes("lost_payoff")){add(s,"lost_payoff");setJournalStatus(s,"lead-motivation-lost","resolved");addJournal(s,{id:"discovery-a-name-below",category:"discovery",title:"A NAME BELOW",text:"Among the inscription's later scratches, in a hand far newer than the stone: the initials of the one you lost, and two words — WENT DEEPER. They were here. They went the way Tomas went.",status:"open"});payoff=" Then, low on the tablet where the ancient text gives out, you find the later scratches — a hand much newer than the stone, letters you know better than your own: the initials of the one you lost, and beneath them, two words. WENT DEEPER. They stood where you are standing. They chose the way Tomas chose."}
   return {accepted:true,message:`You hold the veined fragment beside the first, and the tablet wakes like something remembering its lines. Most of the inscription resolves now: “We did not build the lights. We found them counting. They count what walks, what breathes, what burrows — everything, once. When the count is complete, they come to read it aloud.” The last line should follow. It doesn't. Someone scratched it out — not worn away, scratched, stroke by deliberate stroke, by a hand much newer than the rest.${payoff}`,prompt:"The inscription, most of it. The last line is a scar.",state:s}
  }
  if(!s.flags.includes("inscription_stage_1")){add(s,"inscription_stage_1");addJournal(s,{id:"discovery-inscription-1",category:"discovery",title:"THE INSCRIPTION, FIRST LINES",text:"Held near the orange fragment, part of the tablet's inscription resolves: the sky broke politely; they wore its teeth for luck. The rest refuses — for now.",status:"open"});recordWorldEvent(s,"The tablet's inscription partly resolved beside the orange fragment.")}
  return {accepted:true,message:"You hold the tablet near the orange fragment in your pack, and the humming syncs — and where the fragment's light falls, some of the markings stop shifting and hold still long enough to read: “…the sky broke politely, and we were underneath it…” “…we wore its teeth for luck, and called the wearing worship…” “…when the lights return, stand where…” The rest slides away from your eyes like water off wax. It is not locked. It is unfinished — as if the text is waiting for more of its own glass.",prompt:"Part of the inscription reads. The rest wants more light.",state:s}
 }
 if(/door|rune|stone gate/.test(t)&&s.scene==="lower-passage"&&!(s.flags.includes("stone_door_open")&&/enter|pass through|go beyond|step through|open chamber/.test(t))){
  if(Math.hypot(s.player.x,s.player.z+10)>2.0)return reject(s,tooFarMessage(s,"The sealed stone door",0,-10,"open it","It stands at the far end of the lower passage."))
  if(s.flags.includes("stone_door_open")){s.pendingAction={command:"step through the door",label:"entering the chamber"};return {accepted:true,message:"The stone door is already open. Orange light spills through the gap into the chamber beyond.",prompt:"Do you enter the chamber?",state:s}}
  if(/use|place|insert|press|fit/.test(t)&&s.player.inventory.includes("orange glass fragment")){add(s,"stone_door_open");recordWorldEvent(s,"The orange glass fragment unlocked the sealed stone door.");return {accepted:true,message:"The orange fragment fits a shallow socket in the door. Runes flare in sequence, and the stone grinds open. Beyond it lies a chamber lit by a slow pulse of orange light.",prompt:"The doorway is open. What do you do?",state:s};}
  if(/use|place|insert|press|fit/.test(t))return reject(s,"The door has a socket shaped for something small and orange. You need the fragment from the strange quarry light.")
  const runeStage=inscriptionStage(s);return {accepted:true,message:`The door is covered in worn runes. A shallow socket sits at its center, shaped like a piece of orange glass.${runeStage>=1?" But the orange light in your pack leans toward the stone, and two runes beside the socket sharpen long enough to read: WEAR — and TEETH. The rest refuse, politely, the way everything down here refuses.":" The runes are worn smooth as river stones. Whatever they said, they said it to someone carrying better light than yours."}`,prompt:"The socket looks deliberate. What do you try?",state:s};
 }
 if(s.scene==="lower-passage"&&s.flags.includes("stone_door_open")&&/enter|pass through|go beyond|step through|open chamber/.test(t)){s.scene="deep-chamber";s.player.location="The Deep Chamber";s.player.x=0;s.player.z=3;add(s,"entered_deep_chamber");recordWorldEvent(s,"You entered the chamber beyond the sealed stone door.");return {accepted:true,message:"You step into a broad chamber hidden beneath the quarry. A stone altar stands in the center, surrounded by orange crystal veins. The air hums with the same low note as the lights above.",prompt:"Something has been left on the altar. What do you inspect?",state:s};}
 if(/altar|inscription|tablet|record/.test(t)&&s.scene==="deep-chamber"){
  if(Math.hypot(s.player.x,s.player.z+5)>2.0)return reject(s,tooFarMessage(s,"The altar",0,-5,"examine it","It stands in the center of the deep chamber."))
  if(s.flags.includes("found_ancient_tablet"))return {accepted:true,message:"The tablet's markings are still faintly glowing. The symbols seem to describe a network of lights beneath the hills.",prompt:"What do you do with the tablet?",state:s}
  s.player.inventory.push("ancient stone tablet");add(s,"found_ancient_tablet");addJournal(s,{id:"discovery-ancient-tablet",category:"discovery",title:"ANCIENT TABLET",text:"The tablet maps underground passages extending far beyond the quarry.",status:"open"});recordWorldEvent(s,"You recovered an ancient tablet from the deep chamber altar.")
  return {accepted:true,message:"You lift a thin stone tablet from the altar. Its markings shift in the orange light: a map of underground passages stretching far beyond this quarry. One symbol matches the mark in your field notebook.",prompt:"You have found evidence of a much larger network beneath the region. What do you do next?",state:s};
 }
 if(/notebook|scratched wall|writing|footprints/.test(t)&&s.scene==="lower-passage"){
  const writingDistance=Math.hypot(s.player.x+3.8,s.player.z+4)
  let writingNote=""
  if(writingDistance>1.8){
   if(writingDistance>AUTO_APPROACH_RANGE)return reject(s,tooFarMessage(s,"The scratched writing",-3.8,-4,"read it","It is cut into the wall beside the footprints, farther down the passage."))
   movePlayerToward(s,-3.8,-4,1.2);writingNote="You pick your way down the passage to the scratched writing. "
  }
  if(s.flags.includes("found_tomas_note"))return {accepted:true,message:`${writingNote}The scratched message is still there: “The lights are leading me below. If Mara comes looking, tell her I kept going.”`,prompt:"The footprints continue beyond the bend. What do you do?",state:s}
  add(s,"found_tomas_note");addJournal(s,{id:"discovery-tomass-note",category:"discovery",title:"TOMAS'S NOTE",text:"Tomas left a message. He went deeper, following the strange lights. He may still be alive.",status:"open"});setJournalStatus(s,"lead-lower-passage","resolved");s.player.inventory.push("Tomas's field note");recordWorldEvent(s,"You found a message from Tomas scratched into the lower-passage wall.")
  return {accepted:true,message:`${writingNote}The writing is fresh, cut into the stone with a sharp edge: “The lights are leading me below. If Mara comes looking, tell her I kept going.” The footprints continue beyond the bend. Tomas was here—and he may still be alive.`,prompt:"You found proof that Tomas survived the first passage. What do you do now?",state:s};
 }
 if(/scarf|blue cloth/.test(t)&&s.scene==="quarry"){
  const distance=Math.hypot(s.player.x-1.4,s.player.z+3.5)
  if(distance>1.5)return reject(s,tooFarMessage(s,"The blue scarf",1.4,-3.5,"pick it up","It lies near the edge of the quarry pit."))
  if(s.player.inventory.includes("blue scarf"))return {accepted:true,message:"The blue scarf is already in your pack. Its frayed edge is marked with pale quarry dust.",prompt:"You can take it back to Mara or keep exploring the quarry.",state:s}
  s.player.inventory.push("blue scarf");add(s,"found_blue_scarf");addJournal(s,{id:"lead-tomass-scarf",category:"lead",title:"TOMAS'S SCARF",text:"Return the blue scarf to Mara near the eastbound track.",status:"open"});recordWorldEvent(s,"You found Tomas's blue scarf beside the quarry stones.")
  return {accepted:true,message:"You lift the blue scarf from the gravel. The fabric is torn, and pale dust is ground into its folds. A faint warmth lingers in the cloth, though the night air is cold.",prompt:"You have found Tomas's scarf. Mara is waiting near the eastbound track. What do you do?",state:s};
 }
 if(/milestone/.test(t)&&(s.scene==="clearing"||s.scene==="road")&&!/mara|traveler|derren|bramble|bush/.test(t)){
  const milestoneDistance=Math.hypot(s.player.x-6.5,s.player.z+2)
  let milestoneNote=""
  if(milestoneDistance>2.5){
   if(milestoneDistance>AUTO_APPROACH_RANGE)return reject(s,tooFarMessage(s,"The milestone",6.5,-2,"investigate it","It stands east of the clearing, where the old road straightens."))
   movePlayerToward(s,6.5,-2,1.6);milestoneNote="You walk east along the old road to the milestone. "
  }
  if(!s.flags.includes("found_milestone_mark")){
   add(s,"found_milestone_mark");addJournal(s,{id:"discovery-milestone-mark",category:"discovery",title:"INITIALS AT THE MILESTONE",text:"Fresh initials — T.V. — are cut into the old milestone east of the clearing. Tomas passed this way and wanted it known.",status:"open"});recordWorldEvent(s,"You found Tomas's initials cut into the milestone east of the clearing.")
   if((s.flags.includes("mara_went_alone")||(s.flags.includes("mara_refused_request")&&(s.eventState?.maraRequestDay??0)<s.day))&&!s.flags.includes("cache_looted")){add(s,"cache_looted");return {accepted:true,message:`${milestoneNote}The milestone is older than the road's disuse — and below the carved miles, fresher work: initials, T.V., cut by a careful hand. The ground at the base has been dug up and roughly refilled, recently. Whatever the old keepers sealed beneath it, someone has already been at it — the hole is empty but for a torn scrap of oilcloth. Mara said she would come herself if you would not. She keeps her word the way she keeps everything: completely, and at a cost to herself.`,prompt:"The cache is gone. Mara will want to know — or will she?",state:s}}
   if(!s.flags.includes("cache_looted")){add(s,"cache_looted");s.player.inventory.push("dried rations");resolveRumor(s,"bramble-keepers-cache","confirmed");addJournal(s,{id:"discovery-keepers-cache",category:"discovery",title:"THE KEEPERS' CACHE",text:"Beneath the milestone: the old keepers' supply cache, right where Old Bramble said. Dried rations, still sealed. The bush's memory was exact.",status:"open"});recordWorldEvent(s,"You dug out the keepers' cache beneath the milestone: dried rations, still sealed.");return {accepted:true,message:`${milestoneNote}The milestone is older than the road's disuse — and below the carved miles, fresher work: initials, T.V., cut by a careful hand. Tomas passed this way and wanted it known. The earth at the base is soft, and digging with your hands you find it: a sealed oilcloth bundle — the old keepers' supply cache, exactly where Old Bramble said it would be. Inside, dried rations, still good. A bush's memory, it turns out, is better than most people's paperwork.`,prompt:"You found Tomas's mark and the keepers' cache. Mara will want to hear about the initials.",state:s}}
   return {accepted:true,message:`${milestoneNote}The milestone is older than the road's disuse — and below the carved miles, fresher work: initials, T.V., cut by a careful hand. Tomas passed this way and wanted it known.`,prompt:"Tomas marked the milestone. What do you do with that?",state:s}
  }
  return {accepted:true,message:`${milestoneNote}The milestone stands as you left it: old miles above, Tomas's initials below, and the ground at its base dug through.`,prompt:"What do you do?",state:s}
 }
 if(/wallow/.test(t)&&s.scene==="road"){
  const boar=creatureOf(s,"track-boar")
  const wallowDistance=Math.hypot(s.player.x-5.5,s.player.z+6)
  let wallowNote=""
  if(wallowDistance>2.5){
   if(wallowDistance>AUTO_APPROACH_RANGE)return reject(s,tooFarMessage(s,"The boar's wallow",5.5,-6,"search it","It is a churned mud hollow in the boar's ground, farther down the track."))
   movePlayerToward(s,5.5,-6,1.6);wallowNote="You pick your way into the boar's ground to the wallow. "
  }
  if(boar?.alive&&boar.fledDay!==s.day)return {accepted:true,message:`${wallowNote}A churned hollow of mud and matted grass — the boar's wallow, and the boar is standing in it, watching you with the calm of a landlord who has read the lease and found you wanting. Whatever it rolls in down there, it is not sharing while it breathes.`,prompt:"The boar owns this ground. For now.",state:s}
  if(s.flags.includes("found_second_fragment"))return {accepted:true,message:`${wallowNote}The wallow is mud, hair, and old hoofprints now. You took the one bright thing it was keeping.`,prompt:"What do you do?",state:s}
  add(s,"found_second_fragment");s.player.inventory.push("veined orange fragment");addJournal(s,{id:"discovery-second-fragment",category:"discovery",title:"THE SECOND FRAGMENT",text:"A second piece of orange glass, veined like a leaf, pried from the mud of the boar's wallow. The boar had been rolling on it for weeks, guarding it the only way it knew.",status:"open"});recordWorldEvent(s,"You pried a second orange glass fragment from the boar's wallow.")
  return {accepted:true,message:`${wallowNote}With the boar gone, the wallow gives up its secret: something in the mud catches the light — orange, veined like a leaf. The boar had been rolling on a second fragment of the orange glass for weeks, guarding it the only way it knew how: by lying on it. You work it free of the mud. It hums against your palm in a different key than the first.`,prompt:"Two fragments now. The writing below the quarry may have more to say.",state:s}
 }
 if(/investigate|check out|look into/.test(t)&&(/twig|snap|sound|noise|rustl|something|tick/.test(t)||(s.flags.includes("twig_snap_heard")&&!/drag|marks|shack|road|trees?|grass|lantern|pillars?|pit|scarf|lights?|door|altar|winch|writing|footprints?|mara|derren|bush|bramble|stones?|crystal/.test(t)))){
  s.flags=s.flags.filter(flag=>flag!=="twig_snap_heard");s.time="NIGHT"
  if(s.scene==="quarry")return {accepted:true,message:"You rise slowly and move toward the sound, eyes on the pillars. A loose stone ticks down the pit wall and settles \u2014 but as you near, the nearest strange light drifts a little farther off, as if making room for you. Nothing else shows itself.",prompt:"The quarry settles again. The lights are a real lead. What do you do?",state:s}
  if(s.scene==="lower-passage"||s.scene==="deep-chamber")return {accepted:true,message:"You move toward the sound with one hand on the wall. Your fingers find only cold crystal and loose grit. Whatever shifted in the dark has stopped \u2014 the passage ahead is silent again.",prompt:"The dark settles around you. What do you do?",state:s}
  return {accepted:true,message:"You rise slowly and move toward the sound, eyes on the tree line. The rustling fades as you near \u2014 whatever made it has slipped deeper into the dark \u2014 but the drag marks by the trees look fresh, and they lead away from the clearing.",prompt:"The clearing settles again. The drag marks are a real lead. What do you do?",state:s}
 }
 if(/stay quiet|keep quiet|remain silent|stay silent|hold still|freeze|lie low/.test(t)){
  s.flags=s.flags.filter(flag=>flag!=="twig_snap_heard");s.time="NIGHT";s.pendingAction={command:"investigate the sound",label:"investigating the sound"}
  if(s.scene==="quarry")return {accepted:true,message:"You stay quiet and perfectly still among the pillars, listening. Gravel shifts once, somewhere above the pit, then stops. Nothing comes closer \u2014 but you are sure something was moving out there.",prompt:"The moment has passed. Do you investigate where the sound came from, or rest again?",state:s}
  if(s.scene==="lower-passage"||s.scene==="deep-chamber")return {accepted:true,message:"You hold still in the dark, barely breathing. The passage ticks and settles around you, crystal humming faintly, and then the silence is complete. Nothing comes.",prompt:"The moment has passed. Do you investigate where the sound came from, or rest again?",state:s}
  return {accepted:true,message:"You stay quiet and perfectly still, listening. Leaves shift, an owl calls once, and then the night closes over the sound. Nothing comes into the clearing \u2014 but you are sure something was out there.",prompt:"The moment has passed. Do you investigate where the sound came from, or rest again?",state:s}
 }
 if(/look|inspect|examine|investigate|study|observe|peer|search/.test(t)){
  for(const entry of SCENERY_INDEX){
   if(entry.pattern.test(t)&&!entry.scenes.includes(s.scene)&&!(entry.carried&&s.player.inventory.includes(entry.carried)))return {accepted:true,message:entry.absent,prompt:"What do you do?",state:s}
  }
  if(/drag marks|drag mark/.test(t)&&(s.scene==="clearing"||s.scene==="road"))return {accepted:true,message:"You crouch by the drag marks and study them properly. Two deep, parallel grooves run from the road toward the tree line, close enough together for a stretcher or a sledge, with the grass pressed flat and smooth between them. The cut edges are still crumbling \u2014 whatever was dragged this way passed recently, and it was heavy.",prompt:"The marks end at the tree line. What do you do?",state:s}
  if(/lantern/.test(t)&&(s.scene==="clearing"||s.scene==="road"))return {accepted:true,message:"You shade your eyes and study the lantern glow. It burns far down the descending branch of the track, bobbing gently now and then \u2014 someone is holding it, or has hung it where the road forks. It does not come any closer while you watch.",prompt:"The lantern is a long walk down the track. What do you do?",state:s}
  if(/\broad\b|track|path/.test(t)&&(s.scene==="clearing"||s.scene==="road")){/* THE OPENING BEAT, verb two: looking at the road teaches looking — the flag is the beat's record of it. The +5 minutes are the submit pipeline's own (App advances 5 minutes for every accepted non-travel act), so this branch advances nothing itself. */if(!s.flags.includes("opening_looked_road"))add(s,"opening_looked_road");return {accepted:true,message:"The old road runs east and west under a skin of grass and packed dirt. Wagon ruts from years past still groove it, but the only fresh marks are footprints, the drag marks, and your own. Ahead, the eastbound track divides — one branch descending toward a lantern glow, one climbing into the dark pines.",prompt:"What do you do?",state:s}}
  if(/trees?|pines?|tree line|forest/.test(t)&&["clearing","road","quarry"].includes(s.scene))return {accepted:true,message:"The pines stand close and dark, their trunks scarred where carts once scraped past. Nothing moves among them that you can see, but the birds have gone quiet in that direction, and the shadows under the lowest branches are very deep.",prompt:"What do you do?",state:s}
  if(/grass/.test(t)&&(s.scene==="clearing"||s.scene==="road"))return {accepted:true,message:"The long grass moves in a low wind, silvering where it bends. Near the drag marks it lies pressed flat in a long, smooth sweep, as if something heavy slid over it. Everywhere else it springs back, hiding whatever passed.",prompt:"What do you do?",state:s}
  if(/\bpit\b/.test(t)&&s.scene==="quarry")return {accepted:true,message:"You look over the quarry pit. Benches of cut stone step down into shadow, and loose gravel slopes toward a floor littered with broken pillars. Near the edge, the gravel is scuffed where something orange once lay.",prompt:"What do you investigate in the quarry?",state:s}
  if(/\bsearch\b/.test(t)){
   if(/shack|door|house/.test(t)){
    if(Math.hypot(s.player.x+4.1,s.player.z+1.8)>2.8)return reject(s,tooFarMessage(s,"The shack",-4.1,-1.8,"search it"))
    return {accepted:true,message:"You search the shack properly, board by board: bare floorboards, leaf litter drifted against the walls, a cold hearth full of old ash, mouse sign in the corners. Whoever sheltered here left nothing behind — no pack, no tools, no sign of Tomas. Even the mice only visit.",prompt:"The shack is empty. What do you do?",state:s}
   }
   if(s.scene==="quarry")return {accepted:true,message:`You search the quarry bench by bench, sifting gravel and checking the lee of every pillar. Loose stone, pillar dust, old tool-scored rock — nothing hidden and nothing buried.${s.flags.includes("found_blue_scarf")?"":" Near the pit's edge, the gravel is scuffed where something blue lies."}`,prompt:"What do you do?",state:s}
   if(s.scene==="lower-passage")return {accepted:true,message:"You search the passage floor and walls by touch and by what light there is. Fresh footprints in the dust, the scratched writing beside them — and nothing else the passage is keeping. Whatever passed here traveled light.",prompt:"What do you do?",state:s}
   if(s.scene==="deep-chamber")return {accepted:true,message:"You search the chamber slowly, circling the altar. Crystal veins, fallen grit, the altar itself — the room holds nothing it hasn't already shown you.",prompt:"What do you do?",state:s}
   return {accepted:true,message:"You search the ground around you in a slow spiral, parting the grass and turning the leaf litter. Drag marks, old wagon ruts, your own footprints — and nothing dropped, buried, or hidden that this place hasn't already shown you.",prompt:"What do you do?",state:s}
  }
 }
 if(/rune|stone door|sealed door|stone gate/.test(t)&&s.scene==="deep-chamber"&&/look|inspect|examine|search|study|observe|investigate|read/.test(t)){
  if(Math.hypot(s.player.x,s.player.z+10)>2.0)return reject(s,tooFarMessage(s,"The sealed stone door",0,-10,"examine it","It stands at the far end of the chamber, where you came in."))
  return {accepted:true,message:"The stone door stands open the way you left it, cold passage air breathing through the gap. From this side the runes are worn smooth and the socket sits empty and dark.",prompt:"The chamber hums around the altar. What do you do?",state:s}
 }
 if(/look|inspect|examine|search|study|observe|investigate/.test(t)){s.time="LATE DUSK";if((/shack|house/.test(t)||(/door/.test(t)&&!/rune|stone gate|sealed/.test(t)))&&Math.hypot(s.player.x+4.1,s.player.z+1.8)>2.8)return reject(s,tooFarMessage(s,"The shack",-4.1,-1.8,"inspect its door"));
  /* A bare "look around" describes the scene the player is actually
   * standing in. This fallback used to return the clearing's text —
   * shack, road, drag marks — in EVERY scene, so looking around at
   * the quarry or on the track described a shack that wasn't there. */
  const lookAround: Record<string, { message: string; prompt: string }> = {
   clearing: { message: "You take a careful look around. The shack's door hangs crooked, the old road is half-swallowed by grass, and a set of fresh drag marks disappears into the trees. Whoever made them passed through recently.", prompt: "The drag marks lead toward the tree line. What do you inspect or investigate first?" },
   road: { message: "You take a careful look around. The eastbound track runs on under the pines, rutted and grass-grown — one branch descending toward a distant lantern glow, the other climbing into dark timber. Drag marks score the dirt here too, angling away toward the tree line.", prompt: "The track offers two ways on. What do you do?" },
   quarry: { message: "You take a careful look around. Broken pillars ring the wide pit, and gravel slopes down to a floor of fallen stone. Strange lights drift between the pillars, and a cold draft breathes up from somewhere below the benches.", prompt: "What do you investigate here?" },
   'lower-passage': { message: "You take a careful look around. Orange veins of crystal pulse faintly in the passage walls, and fresh footprints thread the dust ahead of you, continuing deeper into the dark.", prompt: "What do you inspect?" },
   'deep-chamber': { message: "You take a careful look around. The chamber is still and cold: a tiered stone altar, crystal veins glowing faintly in the walls, and a silence that feels older than the quarry above.", prompt: "What do you do?" },
  }
  const look = lookAround[s.scene] ?? lookAround.clearing
  return {accepted:true,message:look.message,prompt:look.prompt,state:s};}
 if(/mara|traveler|stranger|woman|person|brother/.test(t)&&!gestureOnly(t)){
  const npc=s.npcs.find(n=>n.id==="mara-venn")
  if(!npc)return reject(s,"There is no traveler here.")
  /* Gone is gone: the road is empty where she used to watch, and
   * the refusal says so — no too-far math against a post forty
   * units off the map. */
  if(npc.gone)return reject(s,"Mara is gone. She left at dawn, and the road is colder for it — no note, no goodbye, only the cold ground where her lantern used to burn.")
  if(Math.hypot(s.player.x-npc.x,s.player.z-npc.z)>2.5)return reject(s,tooFarMessage(s,"Mara Venn",npc.x,npc.z,"hear you","Look for her lantern beside the eastbound track."))
  if(/give|return|show/.test(t)&&s.player.inventory.includes("blue scarf")){s.player.inventory=s.player.inventory.filter(item=>item!=="blue scarf");add(s,"returned_scarf");setJournalStatus(s,"lead-tomas-venn","resolved");setJournalStatus(s,"lead-tomass-scarf","resolved");setJournalStatus(s,"commitment-mara-venn","resolved");npc.trust=Math.min(5,npc.trust+2);const note=changeFactionStanding(s,"roadfolk",2,"you returned Tomas's blue scarf to his sister");npc.mood="grateful";npc.memories.push(`${s.player.name} returned Tomas's blue scarf.`);recordWorldEvent(s,`${s.player.name} returned Tomas's blue scarf to Mara.`);return {accepted:true,message:withStandingNote("Mara takes the scarf with both hands. For a moment she says nothing. Then she presses it to her face and closes her eyes. “Thank you. It was his. I know it was.” She looks up, steadier now. “I won't forget this.”",note),prompt:"Mara has the scarf. The quarry still holds unanswered questions. What do you do next?",state:s};}
  if(/apologize|say sorry|make amends/.test(t)){npc.trust=Math.min(5,npc.trust+2);npc.mood="wary";npc.memories.push(`${s.player.name} apologized on day ${s.day}.`);let note:string|null=null;if(s.flags.includes("mara_wronged")&&standingOf(s,"roadfolk")<0){s.flags=s.flags.filter(flag=>flag!=="mara_wronged");note=changeFactionStanding(s,"roadfolk",1,"you apologized to Mara, and word of it will travel the road")}return {accepted:true,message:withStandingNote("Mara studies you, then gives a small nod. “All right. We can start again. Just don't make me regret it.”",note),prompt:"What do you want to ask Mara?",state:s};}
  if(/threaten|lie to|steal from|attack/.test(t)){npc.trust=Math.max(-3,npc.trust-2);const note=changeFactionStanding(s,"roadfolk",-2,"word of it travels fast along the road");add(s,"mara_wronged");npc.mood="hostile";npc.memories.push(`Felt threatened by ${s.player.name} on day ${s.day}.`);return {accepted:true,message:withStandingNote("Mara steps back, one hand closing around the lantern handle. “Careful. I don't know you, I don't owe you anything, and I've buried enough family to know the paperwork isn't the hard part.”",note),prompt:"Mara watches your hands. How do you respond?",state:s};}
  if(/note/.test(t)&&s.flags.includes("found_tomas_note")&&!s.flags.includes("told_mara_note")){add(s,"told_mara_note");npc.trust=Math.min(5,npc.trust+1);const note=changeFactionStanding(s,"roadfolk",1,"you brought Mara word of Tomas in his own hand");if(s.journal.some(entry=>entry.id==="lead-tomas-venn"))setJournalStatus(s,"lead-tomas-venn","confirmed");else addJournal(s,{id:"lead-tomas-venn",category:"lead",title:"TOMAS VENN",text:"Last seen at the old quarry. Look for a blue scarf and strange lights.",status:"confirmed"});addJournal(s,{id:"discovery-mara-knows",category:"discovery",title:"MARA KNOWS",text:"You showed Mara Tomas's message from the lower passage. He went deeper, following the lights — and he thought of her on the way down.",status:"open"});npc.memories.push(`${s.player.name} brought word of Tomas's note.`);recordWorldEvent(s,"You showed Mara the message Tomas scratched into the passage wall.");return {accepted:true,message:withStandingNote("You tell her about the writing in the passage — his words, cut fresh: the lights are leading me below; tell her I kept going. Mara is quiet for a long time. “He always did leave notes instead of goodbyes,” she says at last. “Cheaper. And they can't argue back.” She wipes her eyes with the heel of her hand, furious at them. “He's alive, then. Or he was, when he cut that. Thank you for not — ” She stops. “Thank you.”",note),prompt:"Mara knows Tomas went deeper. What do you do?",state:s};}
  if(/milestone|initials/.test(t)&&s.flags.includes("found_milestone_mark")&&!s.flags.includes("told_mara_milestone")){add(s,"told_mara_milestone");npc.trust=Math.min(5,npc.trust+1);const hadRequest=s.journal.some(entry=>entry.id==="commitment-mara-request"&&entry.status==="open");if(hadRequest)setJournalStatus(s,"commitment-mara-request","resolved");const note=hadRequest?changeFactionStanding(s,"roadfolk",1,"you kept your word to Mara about the milestone"):null;recordWorldEvent(s,"You told Mara about Tomas's initials at the milestone.");return {accepted:true,message:withStandingNote("“Initials,” Mara repeats. “He carved his initials, like a boy marking a tree.” She laughs once, wetly. “He wanted to be found, then. Even going — he wanted someone to know the way he went. That's my brother: leaving a trail and calling it a disappearance.” She looks toward the quarry ridge. “Thank you. For looking. Most people just tell me to stop.”",note),prompt:"Mara has Tomas's trail: the milestone, then the quarry, then below.",state:s};}
  if(/help|offer|look for|find him|search for/.test(t)){npc.trust=Math.min(5,npc.trust+2);const firstHelp=!s.flags.includes("mara_helped");const note=firstHelp?changeFactionStanding(s,"roadfolk",1,"you offered to help find her brother Tomas"):null;npc.mood="hopeful";npc.memories.push(`${s.player.name} offered to help find her brother.`);add(s,"mara_helped");addJournal(s,{id:"commitment-mara-venn",category:"commitment",title:"MARA VENN",text:"You offered to help find her missing brother.",status:"open"});recordWorldEvent(s,`${s.player.name} offered to help Mara find Tomas.`);return {accepted:true,message:withStandingNote("Mara's expression softens, though the worry doesn't leave her eyes. “Then start at the old quarry. He was following a line of strange lights when he vanished. If you find his blue scarf, bring it back to me. If you find him instead — bring him. I'll take either. I'm not proud.”",note),prompt:"The old quarry lies beyond the pine ridge. What preparations do you make before heading there?",state:s};}
  if(/brother|missing|where|last seen|quarry|scarf|lights/.test(t)&&npc.trust<0)return reject(s,"Mara doesn't trust you enough to share more about Tomas. You may need to make amends.")
  if(/brother|missing|where|last seen|quarry|scarf|lights/.test(t)){add(s,"mara_brother_lead");addJournal(s,{id:"lead-tomas-venn",category:"lead",title:"TOMAS VENN",text:"Last seen at the old quarry. Look for a blue scarf and strange lights.",status:"open"});if(!npc.memories.includes("shared_quarry_lead")){npc.memories.push("Told the player about the old quarry and the blue scarf.");recordWorldEvent(s,"Mara revealed that her brother Tomas vanished near the old quarry.");}return {accepted:true,message:"“His name is Tomas. Last seen near the old quarry, chasing strange lights between the stones — like a moth with a death wish and my mother's stubbornness. He wore a blue scarf. That's all I know, and it's all anyone's bothered to learn.” Mara looks down at the lantern.",prompt:"You now have a lead: the old quarry and a missing blue scarf. What do you do with that information?",state:s};}
  if(standingOf(s,"roadfolk")>=2&&s.flags.includes("met_mara")&&!s.flags.includes("mara_lower_passage_lead")&&!s.flags.includes("derren_tomas_clue")){add(s,"mara_lower_passage_lead");addJournal(s,{id:"lead-lower-passage",category:"lead",title:"LOWER PASSAGE",text:"Mara told you what Derren saw: Tomas entered the lower passage, and the old winch moves the slab that sealed it.",status:"open"});npc.memories.push("Trusted the player with what Derren saw at the quarry.");recordWorldEvent(s,"Mara trusted you with what Derren saw: Tomas entered the lower passage.");return {accepted:true,message:"Mara lowers her voice. “You've done right by me, so hear this plainly — it's more than I'd tell a stranger. Derren saw Tomas go down into the lower passage beneath the quarry, and stone sealed it behind him. The old winch by the north wall is what moves that slab. If Tomas is alive, that's the way down to him.”",prompt:"Mara has trusted you with the way into the lower passage. What do you do?",state:s};}
  if(!s.flags.includes("met_mara")){add(s,"met_mara");npc.trust+=1;npc.memories.push(`Met ${s.player.name} on day ${s.day}.`);const tier=standingTier(standingOf(s,"roadfolk"));let intro=tier==="friendly"||tier==="trusted"?"The traveler glances up from the lantern and her expression eases. “Mara Venn. Word on the road says you help people — I hope it's true. I'm looking for my brother. He was last seen somewhere beyond the pines.”":tier==="hostile"||tier==="wary"?"The traveler glances up from the lantern and angles it between you like a shield. “Mara Venn. I've heard how you treat people on this road. I'm looking for my brother — and no, I don't expect help from the likes of you.”":"The traveler glances up from the lantern. “Mara Venn. I'm looking for my brother. He was last seen somewhere beyond the pines — which is where everyone I love ends up, eventually, so forgive me if I skip the small talk.” She studies you for a moment, weighing whether to trust you.";/* THE SOFT DEADLINE, TOLD BY HERSELF (telegraph 1 of 3): on day 1 Mara says plainly that she leaves at dawn — and the LEADS entry opens with her. The line fires once, on first meeting, and only on day 1: a player who meets her later has already missed the dawn it names. */
   if(s.day===1&&!s.flags.includes("mara_deadline_told")){add(s,"mara_deadline_told");addJournal(s,{id:"lead-mara-deadline",category:"lead",title:"MARA LEAVES AT DAWN",text:"Mara Venn leaves at dawn of day 2 unless she trusts you. Earn it — help her, bring her word of Tomas, return what was his.",status:"open"});intro+=` “Dawn, I'm gone — road or no road. I've waited long enough for a brother who writes notes instead of coming home. Give me a reason to stay, or don't. But don't stand there like the road owes you a second morning.”`;}
   return {accepted:true,message:intro,prompt:"What do you say or ask Mara?",state:s};}
  const maraTier=standingTier(standingOf(s,"roadfolk"));let maraClosing=maraTier==="friendly"||maraTier==="trusted"?"Mara turns the lantern toward you, glad of the company. “I'm still looking for Tomas. If you've found something, say it — I trust your word.”":maraTier==="hostile"||maraTier==="wary"?"Mara keeps the lantern between you and her. “I'm still looking for Tomas. Say what you came to say, and keep your distance.”":"Mara turns the lantern slightly, studying you. “I'm still looking for Tomas. If you have something useful, say it plainly. If you don't — the road's lovely this time of year. Go stand in it.”"
  /* MEMORY: her greeting remembers what you actually did. One
   * callback per deed, spoken once, keyed off real flags. */
  if(s.flags.includes("mara_went_alone")&&!s.flags.includes("callback_mara_cold")){add(s,"callback_mara_cold");maraClosing="Mara's lantern stays angled away from you, and there's a hitch in her step that wasn't there before. “Went to the milestone myself, since it was beneath you. Ground's dug through, in case you were wondering. I found the hole, anyway. It was exactly as informative as your help.”"}
  else if(s.flags.includes("track_boar_dead")&&!s.flags.includes("callback_mara_boar")){add(s,"callback_mara_boar");maraClosing="Mara glances east, toward the boar's old ground. “Heard you killed that boar. The road's safer and the quiet's worse — I keep listening for it anyway. Tomas used to say a road should have something on it that wants you dead. Said it kept a traveler honest.”"}
  else if(s.flags.includes("returned_scarf")&&!s.flags.includes("callback_mara_scarf")){add(s,"callback_mara_scarf");maraClosing="Mara's hand goes, without her seeming to notice, to the blue scarf knotted at her own throat now. “I sleep with it under my pillow. Ma would call that morbid. Ma also married Da, so her judgment's a matter of record.”"}
  return {accepted:true,message:maraClosing,prompt:"Ask about her brother, offer help, or leave her to her search.",state:s};
 }
 if(/talk|ask|say|tell|question|greet|hello|hail|bush/.test(t)&&!gestureOnly(t)){
  const bush=s.npcs.find(n=>n.id==="old-bramble")
  if(!bush)return reject(s,"There is no one here to answer.")
  if(Math.hypot(s.player.x-bush.x,s.player.z-bush.z)>2.1)return reject(s,tooFarMessage(s,"Old Bramble",bush.x,bush.z,"speak with","It watches from beside the old road."))
  /* THE OPENING BEAT, verb one: any accepted talk with the bush
   * teaches talking — the flag is the beat's record of it. */
  if(!s.flags.includes("opening_talked_bramble"))add(s,"opening_talked_bramble")
  if(/drag|tracks|shack|what happened|road|people/.test(t)){const firstClue=!s.flags.includes("bramble_drag_marks_clue");add(s,"bramble_drag_marks_clue");hearRumor(s,RUMOR_CATALOG["bramble-three-figures"]);if(firstClue)bush.memories.push("Shared what it heard near the old road.");const note=firstClue?changeFactionStanding(s,"old-road",1,"you stopped to listen to what the old road remembers"):null;recordWorldEvent(s,"Old Bramble described three figures near the quarry before the rain.");return {accepted:true,message:withStandingNote("The bush's branches creak. “Three people came through before the rain. Two carried a stretcher. The third kept looking back toward the quarry. None of them said hello. People only talk to a bush when they want something — present company included.”",note),prompt:"The quarry has come up twice now. What do you want to investigate?",state:s};}
  if(!s.flags.includes("met_bramble")){add(s,"met_bramble");bush.trust+=1;bush.memories.push(`Met ${s.player.name} on day ${s.day}.`);return {accepted:true,message:"The bush rustles, its little eyes narrowing. “Old Bramble. Yes, I talk. No, I don't know why. The road grew me spiteful and gave me a mouth to match — count yourself lucky it's only words I throw. And stop staring at my leaves.”",prompt:"What do you ask Old Bramble?",state:s};}
  if(/quarry|figures|stretcher|carried/.test(t)){
   if(!s.flags.includes("bramble_drag_marks_clue")){add(s,"bramble_drag_marks_clue");hearRumor(s,RUMOR_CATALOG["bramble-three-figures"]);bush.memories.push("Shared what it heard near the old road.");const note=changeFactionStanding(s,"old-road",1,"you stopped to listen to what the old road remembers");recordWorldEvent(s,"Old Bramble described three figures near the quarry before the rain.");return {accepted:true,message:withStandingNote("The bush's branches creak as it turns toward the ridge. “The quarry? I see what passes, and before the rain three people came through. Two carried a stretcher. The third kept looking back toward the quarry, like it owed him something — or he owed it. The lights were burning up there that night, same as they burn now.”",note),prompt:"The quarry has come up twice now. What do you want to investigate?",state:s};}
   return {accepted:true,message:"Old Bramble's branches sway toward the ridge. “Told you what I saw, and I'll tell it again plainly. Three figures, a stretcher between two of them, and the third forever looking back at the quarry. Whatever they carried up there, they didn't carry it back down — the drag marks by the road are the end of that story that I know. Roots don't wander, and neither does my gossip. Neither, I notice, do you.”",prompt:"The quarry keeps coming up. What do you investigate?",state:s};
  }
  if(standingOf(s,"old-road")>=1&&!s.rumors.some(rumor=>rumor.id==="bramble-keepers-cache")){hearRumor(s,RUMOR_CATALOG["bramble-keepers-cache"]);bush.memories.push("Trusted the player with the keepers' cache rumor.");recordWorldEvent(s,"Old Bramble shared a rumor it only tells those the old road favors.");return {accepted:true,message:"Old Bramble rustles closer, lowering its voice as much as a bush can. “You've listened to the road, so I'll tell you something I don't tell every passerby. The old keepers sealed a supply cache beneath the milestone east of this clearing, before the road was abandoned. Nobody ever came back for it. If it's empty, someone lied to a bush, which tells you everything about people. Mind you — that's a bush's memory, not a promise.”",prompt:"A new rumor is recorded in your journal. What do you ask Old Bramble?",state:s};}
  /* MEMORY: even the bush remembers what you actually did. One
   * callback per deed, spoken once, keyed off real flags. */
  let brambleLine="Old Bramble shifts its branches. “Well? I've stood in this one spot for sixty years. My time is worthless — and you're somehow still wasting it.”"
  if(s.flags.includes("track_boar_dead")&&!s.flags.includes("callback_bramble_boar")){add(s,"callback_bramble_boar");brambleLine="Old Bramble rustles toward the east. “The boar's gone. Sixty years I've listened to it argue with the dark, and now the dark's arguing with nobody. The road feels it too. Roads notice an absence the way teeth notice a gap.”"}
  else if(s.flags.includes("entered_deep_chamber")&&!s.flags.includes("callback_bramble_deep")){add(s,"callback_bramble_deep");brambleLine="Old Bramble goes quiet as you pass, which for it is a kind of shouting. “You smell of deep stone and old counting. The roots know what's under this hill, friend. The roots have always known. The roots just have the sense not to say.”"}
  else if(s.flags.includes("returned_scarf")&&!s.flags.includes("callback_bramble_scarf")){add(s,"callback_bramble_scarf");brambleLine="“The girl walks lighter,” Old Bramble says, to no one in particular, which is how it says everything it means. “A scarf's a small thing to carry home. Grief's the heavy one, and she's still carrying that — but she carries it like a person now, not a porter.”"}
  else if(s.flags.includes("mara_wronged")&&!s.flags.includes("callback_bramble_wronged")){add(s,"callback_bramble_wronged");brambleLine="Old Bramble's little eyes narrow. “Word travels the road, and the road tells me everything, because I am famously discreet.” It is not discreet. “You threatened the lantern girl. Sixty years rooted here and I've never once threatened anybody. I just outlive them. Slower, but the paperwork's better.”"}
  return {accepted:true,message:brambleLine,prompt:"Ask about the road, the shack, or the figures it saw near the quarry.",state:s};
 }
 if(/rest|sleep|sit down|catch my breath/.test(t)){s.player.health=Math.min(s.player.maxHealth,s.player.health+1);s.time="NIGHT";add(s,"twig_snap_heard");const wasWinded=s.flags.includes("winded");if(wasWinded)s.flags=s.flags.filter(flag=>flag!=="winded");const restSpot=s.scene==="quarry"?"a flat stone at the quarry's edge, clear of the pillars":s.scene==="lower-passage"||s.scene==="deep-chamber"?"a dry stretch of stone, your back to the passage wall":"the shack's least-rotten wall";const restPrompt=s.scene==="quarry"?"A twig snaps somewhere among the pillars. Do you investigate, stay quiet, or do something else?":s.scene==="lower-passage"||s.scene==="deep-chamber"?"A small stone ticks down somewhere in the dark. Do you investigate, stay quiet, or do something else?":"A twig snaps somewhere beyond the clearing. Do you investigate, stay quiet, or do something else?";s.pendingAction={command:"investigate the sound",label:"investigating the sound"};return {accepted:true,message:`You settle against ${restSpot} and catch your breath. The cold creeps in, but the brief rest helps. The world, for once, waits — it does so love an audience.${wasWinded?" The rest settles your breathing — the windedness from the last fight passes.":""}`,prompt:restPrompt,state:s};}
 if(/inventory|check my|what do i have|look at my gear/.test(t))return {accepted:true,message:"You check what you're carrying: "+s.player.inventory.join(", ")+".",prompt:"With your gear in mind, what do you do?",state:s};
 if(/eat|drink|waterskin|food/.test(t)){
  const foodItem=s.player.inventory.find(item=>/bread|cheese|apple|meat|ration|berries|food/.test(item))
  if(/eat/.test(t)&&foodItem)return {accepted:true,message:`You eat the ${foodItem} slowly, watching the road. It helps more than you expected.`,prompt:"What do you do?",state:s}
  if(/eat|food|meal|hungry|snack|breakfast|dinner|supper/.test(t)&&!foodItem){
   if(s.player.inventory.includes("waterskin"))return {accepted:true,message:"You have no food \u2014 nothing in your pack would make a meal. You drink from your waterskin instead. It tastes faintly of leather, but it is clean.",prompt:"Hunger will keep. What do you do?",state:s}
   return reject(s,"You have no food with you, and no water either.")
  }
  if(!s.player.inventory.includes("waterskin"))return reject(s,"You don't have water in your inventory.")
  return {accepted:true,message:"You take a measured drink from your waterskin. It tastes faintly of leather, but it is clean.",prompt:"The bush waits, apparently unimpressed. What next?",state:s};
 }
 const generic=resolveGenericAction(s,t)
 if(generic)return generic
 if(intent.needsClarification&&intent.action!=="unknown")return reject(s,`I understand that you want to ${intent.action}, but the world needs a clearer target before it can resolve it. The buttons below name everything you can act on from here.`);
 return reject(s,"I couldn't work out a concrete action from that. The buttons below are the whole of what you can do from here — look around, approach someone by name, question the bush, check your gear, rest, or head down the road. If someone is too far away or an item is missing, the world will tell you exactly what is in the way.");
}

/** How close (world units) a target can be before an interaction attempt
 * simply walks the player over: inside this range the target is clearly in
 * sight and earshot, so the game closes the gap and resolves the interaction
 * instead of demanding a separate approach command. Beyond it, the too-far
 * rejections (which name the distance, direction, and fix) still apply —
 * and a single approach command now covers that whole distance. */
const AUTO_APPROACH_RANGE = 4.0
/** Speaking distance (world units): where an approach to a PERSON
 * stops — adjacent, both figures whole on screen. Anything closer
 * stacks the sprites and one figure buries the other (Jacob's
 * covering complaint); the approach handler settles the pair to
 * exactly this distance when they start out closer. */
export const PERSON_APPROACH_STOP = 1.25
export const INTERACTION_RADIUS: Record<string, number> = {
  'old-bramble': 2.1, 'mara-venn': 2.5, 'derren-holt': 2.5, 'shack': 2.8,
  'winch': 2.0, 'strange-light': 2.0, 'blue-scarf': 1.5, 'milestone': 2.5,
  'scratched-writing': 1.8, 'rune-door': 2.0, 'altar': 2.0,
}
const ENTITY_SCENES: Record<string, string[]> = {
  'old-bramble': ['clearing', 'road'], 'mara-venn': ['clearing', 'road'], 'shack': ['clearing', 'road'],
  'derren-holt': ['quarry'], 'winch': ['quarry'], 'strange-light': ['quarry'], 'blue-scarf': ['quarry'], 'milestone': ['clearing', 'road'],
  'scratched-writing': ['lower-passage'], 'rune-door': ['lower-passage', 'deep-chamber'], 'altar': ['deep-chamber'],
}
export const NPC_SCENES: Record<string, string[]> = {
  'mara-venn': ['clearing', 'road'], 'old-bramble': ['clearing', 'road'], 'derren-holt': ['quarry'],
}
const npcsInScene = (s: GameState): NPCState[] => s.npcs.filter(npc => (NPC_SCENES[npc.id] ?? []).includes(s.scene))
/** Moves the player in a straight line toward a point, stopping the given
 * distance short of it. Returns false when already that close. */
const movePlayerToward = (s: GameState, x: number, z: number, stopDistance: number): boolean => {
  const dx = x - s.player.x, dz = z - s.player.z, distance = Math.hypot(dx, dz)
  if (distance <= stopDistance) return false
  const ratio = (distance - stopDistance) / distance
  s.player.x = Number((s.player.x + dx * ratio).toFixed(2))
  s.player.z = Number((s.player.z + dz * ratio).toFixed(2))
  return true
}

/* =========================================================================
 * Point-and-click walking (Jacob: Kenshi-like, point to click — "the
 * boxes are small"). The world is open ground, so a walk is a straight
 * line at the same speed the renderer already glides the figure at;
 * the only things a line can hit are the structures, and those get
 * walked around at their near edge. The clock is NOT advanced here:
 * the app's background tick already turns world time at 1 game-minute
 * per 10 real seconds, so a walk's real duration is its game time —
 * advancing it here as well would count every step twice. NPC
 * journeys and patrols therefore keep moving while the player walks,
 * because the same tick drives them.
 * ========================================================================= */
/** The walk speed, in world units per real second. MUST equal
 * ACTOR_SPEED in scene.tsx: the renderer glides the figure toward
 * the engine position at exactly this rate, so engine steps and
 * rendered steps agree and the figure never lags its own position.
 * Pinned by a test asserting the equality. */
export const WALK_SPEED_UNITS_PER_SEC = 13.8
/** The ground the player can stand on, in world units — the same
 * bounds the engine already clamps NPC settles to. */
export const WORLD_BOUNDS = { xMin: -11, xMax: 11, zMin: -12, zMax: 8 }
/** A structure a straight walk must go around: a circle on the
 * ground. Trees are NOT here — they are ambience, and the world
 * lets you walk between them; only things with walls, gears or
 * stone get in the way. */
export type WalkObstacle = { x: number; z: number; r: number }
export function walkObstaclesFor(scene: string): WalkObstacle[] {
  switch (scene) {
    case 'clearing': return [{ x: -4.1, z: -1.8, r: 1.6 }] // the shack
    case 'quarry': return [
      { x: -2.8, z: -2.5, r: 0.9 }, // the winch
      // the broken pillars ring the pit's far edge
      { x: -7.5, z: -8.5, r: 0.6 }, { x: -3.5, z: -9.5, r: 0.6 }, { x: 1.5, z: -9, r: 0.6 },
      { x: 6, z: -9.5, r: 0.6 }, { x: 9.5, z: -8, r: 0.6 },
    ]
    case 'lower-passage': return [{ x: 0, z: -10, r: 0.9 }] // the sealed stone door
    case 'deep-chamber': return [{ x: 0, z: -10, r: 0.9 }, { x: 0, z: -5, r: 0.9 }] // door, altar
    default: return []
  }
}
/** Clamp a clicked point to standable ground: inside the world
 * bounds, and outside every structure's circle (pushed to its near
 * edge, half a unit clear). A click ON the shack lands at its door
 * instead of inside its walls. */
export function clampWalkTarget(point: { x: number; z: number }, scene: string): { x: number; z: number } {
  let { x, z } = point
  x = Math.max(WORLD_BOUNDS.xMin, Math.min(WORLD_BOUNDS.xMax, x))
  z = Math.max(WORLD_BOUNDS.zMin, Math.min(WORLD_BOUNDS.zMax, z))
  for (const o of walkObstaclesFor(scene)) {
    const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), min = o.r + 0.5
    if (d < min) {
      const ux = d > 0.01 ? dx / d : 0, uz = d > 0.01 ? dz / d : 1
      x = o.x + ux * min; z = o.z + uz * min
    }
  }
  return { x: Number(x.toFixed(2)), z: Number(z.toFixed(2)) }
}
const segmentHitsCircle = (ax: number, az: number, bx: number, bz: number, o: WalkObstacle, pad: number): boolean => {
  const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((o.x - ax) * dx + (o.z - az) * dz) / len2))
  const cx = ax + dx * t, cz = az + dz * t
  return Math.hypot(o.x - cx, o.z - cz) < o.r + pad
}
/** Route a walk as waypoints: the straight line, unless it would
 * cross a structure — then one waypoint on the structure's near edge
 * (the point on its circle closest to the line, pushed clear), and
 * the walk continues from there. The returned list always ends at
 * the clamped destination. With this world's sparse, separated
 * structures a single deflection per obstacle is enough; the loop
 * caps at three so a pathological line can never spin. */
export function routeWalk(from: { x: number; z: number }, to: { x: number; z: number }, scene: string): Array<{ x: number; z: number }> {
  const dest = clampWalkTarget(to, scene)
  const points: Array<{ x: number; z: number }> = []
  let cur = { ...from }
  for (let i = 0; i < 3; i++) {
    const hit = walkObstaclesFor(scene).find(o => segmentHitsCircle(cur.x, cur.z, dest.x, dest.z, o, 0.4))
    if (!hit) break
    // closest point on the current leg to the obstacle's centre
    const dx = dest.x - cur.x, dz = dest.z - cur.z, len2 = dx * dx + dz * dz
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((hit.x - cur.x) * dx + (hit.z - cur.z) * dz) / len2))
    const cx = cur.x + dx * t, cz = cur.z + dz * t
    let ox = cx - hit.x, oz = cz - hit.z
    const od = Math.hypot(ox, oz)
    if (od < 0.01) { ox = -dz; oz = dx; const pd = Math.hypot(ox, oz) || 1; ox /= pd; oz /= pd }
    else { ox /= od; oz /= od }
    /* The waypoint sits clear of the circle, but the LEGS to it can
       still graze the wall when the walker starts close beside the
       structure — so the offset grows half a unit at a time until
       both legs clear with room to spare. (A walk that clips a
       corner is worse than a walk that swings wide.) */
    let r = hit.r + 0.4
    let waypoint = { x: Number((hit.x + ox * r).toFixed(2)), z: Number((hit.z + oz * r).toFixed(2)) }
    for (let tries = 0; tries < 8 &&
      (segmentHitsCircle(cur.x, cur.z, waypoint.x, waypoint.z, hit, 0.05) ||
        segmentHitsCircle(waypoint.x, waypoint.z, dest.x, dest.z, hit, 0.05)); tries++) {
      r += 0.5
      waypoint = { x: Number((hit.x + ox * r).toFixed(2)), z: Number((hit.z + oz * r).toFixed(2)) }
    }
    points.push(waypoint)
    cur = waypoint
  }
  points.push(dest)
  return points
}
/** One tick of a walk: move the player toward the target at walk
 * speed for dtSeconds of real time. Returns the new state (a clone)
 * and whether the player has arrived (within a footstep of the
 * target, snapped onto it). Pure — the app's walk loop calls it on
 * a timer and writes the returned state. */
export function walkStep(state: GameState, target: { x: number; z: number }, dtSeconds: number): { state: GameState; arrived: boolean } {
  const next = structuredClone(state)
  const dx = target.x - next.player.x, dz = target.z - next.player.z
  const dist = Math.hypot(dx, dz)
  if (dist <= 0.05) {
    next.player.x = target.x; next.player.z = target.z
    return { state: next, arrived: true }
  }
  const step = Math.min(dist, WALK_SPEED_UNITS_PER_SEC * Math.max(0, dtSeconds))
  next.player.x = Number((next.player.x + (dx / dist) * step).toFixed(2))
  next.player.z = Number((next.player.z + (dz / dist) * step).toFixed(2))
  return { state: next, arrived: Math.hypot(target.x - next.player.x, target.z - next.player.z) <= 0.05 }
}
/** Advances the world clock when the state carries a numeric clock,
 * returning descriptions of anything the world did meanwhile. When an
 * earlier branch replaced the clock with a label like "NIGHT", the clock
 * is left alone and nothing is reported. */
const passWorldTime = (s: GameState, minutes: number): string[] => {
  if (!/^\d{2}:\d{2}$/.test(s.time)) return []
  const before = new Set(s.events.map(event => event.id))
  const advanced = advanceWorldTime(s, minutes)
  const fresh = advanced.events.filter(event => !before.has(event.id)).map(event => event.description)
  Object.assign(s, advanced)
  return fresh
}

/** General-action fallback: common-sense actions the scripted story
 * branches don't cover. Runs after every story branch and before the
 * final rejection. It resolves flavor and honest physics from world
 * state only — it never creates story items, moves the player between
 * scenes, or reveals gated information. */
function resolveGenericAction(s: GameState, t: string): Resolution | null {
  const accept = (message: string, prompt: string): Resolution => ({ accepted: true, message, prompt, state: s })
  if (/\bwait\b|listen|keep watch|stand watch|keep an eye/.test(t)) {
    const fresh = passWorldTime(s, 12)
    const report = fresh.length ? ` While you wait, ${fresh[0].charAt(0).toLowerCase() + fresh[0].slice(1)}` : ' The wind moves in the grass, and nothing else does.'
    return accept(`You settle in and ${/listen/.test(t) ? 'listen' : 'wait'}, letting the place reveal itself at its own pace.${report}`, 'The wait is over. What do you do?')
  }
  if (/\bshout|yell|scream|holler|call out|cry out|call for help/.test(t)) {
    passWorldTime(s, 3)
    const near = npcsInScene(s).sort((a, b) => Math.hypot(a.x - s.player.x, a.z - s.player.z) - Math.hypot(b.x - s.player.x, b.z - s.player.z))[0]
    if (near) {
      const line = near.id === 'old-bramble' ? 'Old Bramble\u2019s branches rattle in alarm. \u201cMust you? Some of us are rooted here \u2014 and all of us have opinions about you now.\u201d'
        : near.id === 'mara-venn' ? 'Down the track, Mara Venn snaps upright, her lantern swinging toward your voice. \u201cWho\u2019s there? Show yourself \u2014 I\u2019ve had a long day of not finding my brother, and I\u2019m in the mood to blame someone.\u201d'
        : 'Derren Holt\u2019s voice barks back across the stones. \u201cKeep it down! The pillars ring when there\u2019s noise \u2014 unless you want them awake.\u201d'
      return accept(`You shout ${/help/.test(t) ? 'for help' : 'into the open air'}. Your voice carries farther than you expected. ${line}`, `${near.name} has noticed you. What do you do?`)
    }
    return accept('You shout, and your voice rolls out over the empty ground until the hills give it back as a thin echo. Nothing answers. Whoever is out there is too far to hear \u2014 or chooses not to.', 'The quiet feels larger than before. What do you do?')
  }
  if (/\bclimb|scramble up|clamber/.test(t)) {
    if (s.scene === 'lower-passage' || s.scene === 'deep-chamber') return reject(s, 'There is nothing here you can climb safely \u2014 the passage walls are sheer, slick crystal and stone. You would need gear you don\u2019t have.')
    passWorldTime(s, 5)
    const subject = /rock|boulder|ridge|stone/.test(t) ? 'a shoulder of broken rock' : 'the lowest strong branch of a pine'
    const vantage = npcsInScene(s).map(npc => `${npc.name} is ${directionName(npc.x - s.player.x, npc.z - s.player.z)} of you, about ${pacesFrom(s, npc.x, npc.z)} paces off`).join('; ')
    return accept(`You climb ${subject} and brace yourself, breathing hard. From up here the land opens out: ${s.scene === 'quarry' ? 'the pit below, the broken pillars, and the winch by the north wall' : 'the road unspooling east and west, the shack below, and the tree line pressing close'}.${vantage ? ` You can place everyone: ${vantage}.` : ' No one else is in sight.'} You climb back down before the cold gets into your fingers.`, 'Your feet are back on the ground. What do you do?')
  }
  if (/\bthrow|toss|hurl|fling/.test(t)) {
    const storyTerms: Array<[RegExp, string]> = [[/scarf/, 'the blue scarf'], [/portrait/, 'the creased family portrait'], [/debt marker/, 'the debt marker'], [/notebook/, 'the field notebook'], [/sealed letter|\bletter\b/, 'the sealed letter'], [/fragment/, 'the orange glass fragment'], [/tablet/, 'the ancient stone tablet'], [/field note/, "Tomas's field note"]]
    const story = storyTerms.find(([pattern]) => pattern.test(t))
    if (story) return reject(s, `You heft ${story[1]}, then think better of it. It matters too much to throw away on a whim \u2014 you would not get it back.`)
    if (/rock|stone|pebble|stick|pinecone/.test(t)) {
      passWorldTime(s, 3)
      const near = npcsInScene(s).find(npc => Math.hypot(npc.x - s.player.x, npc.z - s.player.z) < 8)
      const reaction = !near ? '' : near.id === 'old-bramble' ? ' Old Bramble flinches as it lands, branches shivering. \u201cMind where you throw things. I can\u2019t dodge. That\u2019s the whole tragedy of me.\u201d' : near.id === 'mara-venn' ? ' Down the track, Mara\u2019s lantern jerks as she turns toward the sound.' : ' Derren looks up sharply at the clatter, then goes back to his watch.'
      return accept(`You throw the ${/stick/.test(t) ? 'stick' : /pinecone/.test(t) ? 'pinecone' : 'stone'} ${/road/.test(t) ? 'into the road' : /tree|pine/.test(t) ? 'into the trees' : 'out across the open ground'}. It clatters once, twice, and is still.${reaction}`, 'What do you do?')
    }
    if (/knife|dagger/.test(t) && s.player.inventory.some(item => /knife|dagger/.test(item))) {
      passWorldTime(s, 3)
      return accept('You throw your blade underhand at a dead pine. It sticks, quivering, in the bark. You walk over, work it free, and wipe the sap on your sleeve before sheathing it.', 'What do you do?')
    }
    if (/\b(it|that)\b/.test(t)) {
      const carried = s.player.inventory.find(item => ['smooth stone', 'sturdy stick', 'pinecone'].includes(item))
      if (!carried) return reject(s, "You aren't carrying anything you can throw — pick up a rock or a stick first, if you want something in hand to throw.")
      s.player.inventory = s.player.inventory.filter(item => item !== carried)
      passWorldTime(s, 3)
      return accept(`You throw the ${carried} out across the open ground. It clatters once, twice, and is still — gone from your pack, if not from the world.`, 'What do you do?')
    }
    return null
  }
  if (/pick up|\btake\b|grab|collect|pocket/.test(t) && /branch|limb/.test(t)) {
    if (s.scene !== 'clearing' && s.scene !== 'road') return reject(s, "No fallen branch worth the name lies here — this place is gravel, stone, and crystal. The clearing and the track are where the pines drop their limbs.")
    if (s.player.inventory.includes('heavy branch')) return accept('You already carry a heavy branch. One is all the club you can swing.', 'What do you do?')
    s.player.inventory.push('heavy branch')
    passWorldTime(s, 2)
    return accept('You haul a fallen pine limb up onto your shoulder — thick as your wrist and heavy as a promise. As a weapon it is crude, and it will not survive many hard blows, but the blows it does land will count.', 'What do you do?')
  }
  if (/pick up|\btake\b|grab|collect|pocket/.test(t) && /rock|stone|pebble|stick|pinecone/.test(t)) {
    const item = /stick/.test(t) ? 'sturdy stick' : /pinecone/.test(t) ? 'pinecone' : 'smooth stone'
    if (s.player.inventory.includes(item)) return accept(`You turn the ${item} you already pocketed over in your hand and put it back. One is enough.`, 'What do you do?')
    s.player.inventory.push(item)
    passWorldTime(s, 2)
    return accept(`You pick up a ${item} from the ground ${s.scene === 'quarry' ? 'among the gravel' : 'by the roadside'} and pocket it. It has a satisfying weight.`, 'What do you do?')
  }
  if (/\bsit\b|\bsitting\b/.test(t)) {
    passWorldTime(s, 4)
    return accept('You sit down where you are, resting your arms on your knees, and take a minute to simply be in this place. The world does not object.', 'What do you do?')
  }
  /* ---- Verb coverage round: everyday actions a player naturally
   * types. Each resolves honestly from world state — flavor and real
   * physics only, never invented items, places, or information. ---- */
  if (/\bsneak\b|\bcreep\b/.test(t)) {
    passWorldTime(s, 4)
    const brambleNear = s.scene === 'clearing' || s.scene === 'road'
    return accept(`You drop low and pick your way quietly, keeping to the grass and the shadow side of the trees, making less noise than the wind does.${brambleNear ? ' Old Bramble\u2019s leaves rustle as you pass. You can sneak past many things; a bush that watches the road for a living is not one of them.' : ''}`, 'What do you do?')
  }
  if (/\bhide\b|duck behind|take cover/.test(t)) {
    if (s.scene === 'lower-passage' || s.scene === 'deep-chamber') return reject(s, 'There is nothing down here to hide behind but open stone and crystal — no cover, no shadow deep enough. Hiding isn\u2019t an option in the passage.')
    passWorldTime(s, 3)
    const cover = s.scene === 'quarry' ? 'a broken pillar, crouching in its lee where the gravel is deep' : /shack/.test(t) ? 'the shack, pressing your back to its least-rotten wall' : 'the thickest pine you can reach, settling into the shadow of its trunk'
    return accept(`You hide behind ${cover}. From here you can watch without being watched — for as long as you care to hold still. Nothing finds you, because nothing is looking.`, 'What do you do from cover?')
  }
  if (/\brun\b/.test(t)) {
    passWorldTime(s, 3)
    return accept('You run — a short, hard burst along the open ground, arms pumping, breath sawing — and pull up after a stone\u2019s throw, chest heaving. The place hasn\u2019t changed. You have, briefly.', 'What do you do, once your breath is back?')
  }
  if (/\bknock\b/.test(t)) {
    if (s.scene === 'clearing' || s.scene === 'road') {
      passWorldTime(s, 2)
      return accept('You knock on the shack\u2019s crooked door — three hollow raps that come back at you off bare boards. No answer. No shuffle of feet, no voice. Nobody lives here, and nobody has for a long while.', 'What do you do?')
    }
    if (s.scene === 'quarry') return accept('You knock on the nearest pillar. The sound comes back thin and faintly ringing, the way Derren said the stones do. Nothing answers it.', 'What do you do?')
    return accept('You knock on the stone beside you. The sound is flat and dead, swallowed by the dark. Nothing stirs in answer.', 'What do you do?')
  }
  if (/\b(push|pull|open|close|shut)\b/.test(t) && /\bdoor\b/.test(t) && !/rune|stone gate|sealed/.test(t)) {
    if (s.scene !== 'clearing' && s.scene !== 'road') return reject(s, 'There\u2019s no door here to work on — this place is open ground, stone, and dark. The only door you\u2019ve seen hangs on the shack, back in the clearing.')
    if (Math.hypot(s.player.x + 4.1, s.player.z + 1.8) > 2.8) return reject(s, tooFarMessage(s, 'The shack', -4.1, -1.8, 'work its door'))
    if (/\bopen\b|\bpull\b/.test(t)) return accept('You pull the shack\u2019s crooked door open on one complaining hinge. Inside: bare floorboards, leaf litter drifted in the corners, a cold hearth, and stale air that hasn\u2019t moved in seasons. Nothing is stored here, and nothing is hiding.', 'What do you do?')
    if (/\bclose\b|\bshut\b/.test(t)) return accept('You pull the shack\u2019s door to. It hangs crooked in its frame and won\u2019t sit true — a thumb\u2019s width of gap stays open no matter how you lean on it, sighing cold air.', 'What do you do?')
    return accept('You push the shack\u2019s door. It swings inward a hand\u2019s width on its one good hinge, creaking, and settles back with a sigh of stale air. The shack beyond it is bare and long abandoned.', 'What do you do?')
  }
  if (/\bpush\b|\bpull\b/.test(t)) {
    if (/stone|rock|boulder|pillar/.test(t)) return accept('You set your shoulder to the stone and heave. It shifts perhaps a finger\u2019s width, gravel crunching under it, and settles exactly where it has always been. These stones were placed by people with levers, ropes, and time — not by one pair of hands.', 'What do you do?')
    return reject(s, 'Push or pull what? Around here, the things that would move are the shack\u2019s door and loose stones — name one.')
  }
  if (/\bwave\b/.test(t)) {
    passWorldTime(s, 2)
    const near = npcsInScene(s).sort((a, b) => Math.hypot(a.x - s.player.x, a.z - s.player.z) - Math.hypot(b.x - s.player.x, b.z - s.player.z))[0]
    if (!near) return accept('You raise a hand and wave at the empty place. The gesture goes nowhere and greets no one, but it costs nothing.', 'What do you do?')
    const line = near.id === 'old-bramble' ? 'Old Bramble rustles a cluster of leaves back at you — a bush\u2019s wave, stiff and leafy, but unmistakably returned.'
      : near.id === 'mara-venn' ? 'Down the way, Mara Venn lifts one hand in answer — brief, wary, but an answer.'
      : 'Derren Holt gives you the shortest of nods, which from him is practically a parade.'
    return accept(`You wave toward ${near.name}. ${line}`, 'What do you do?')
  }
  if (/\bpoint\b/.test(t)) {
    const near = npcsInScene(s).sort((a, b) => Math.hypot(a.x - s.player.x, a.z - s.player.z) - Math.hypot(b.x - s.player.x, b.z - s.player.z))[0]
    if (near) return accept(`You point — arm out, finger leveled — in ${near.name}\u2019s direction. ${near.id === 'old-bramble' ? 'Old Bramble follows the line of it with its little eyes. \u201cYes. That\u2019s me. Very observant.\u201d' : `${near.name} glances where you\u2019re pointing, then back at you, waiting for the part where you say what about it.`}`, 'What do you do?')
    return accept('You point out across the empty ground. There is no one here to follow the gesture, so it stays between you and the landscape.', 'What do you do?')
  }
  if (/\bwhisper\b/.test(t)) {
    const near = npcsInScene(s).filter(npc => Math.hypot(npc.x - s.player.x, npc.z - s.player.z) <= 3.2).sort((a, b) => Math.hypot(a.x - s.player.x, a.z - s.player.z) - Math.hypot(b.x - s.player.x, b.z - s.player.z))[0]
    if (near) return accept(`You lean in and whisper to ${near.name}. ${near.id === 'old-bramble' ? '\u201cBushes hear everything whispered near them,\u201d Old Bramble murmurs back. \u201cIt\u2019s the one advantage of leaves.\u201d' : 'They tilt their head to catch it, and whatever you said stays between the two of you and the quiet.'}`, 'What do you do?')
    return accept('You whisper it under your breath, to no one. The words come out smaller than they felt inside your head, and the place gives them back as silence.', 'What do you do?')
  }
  if (/\bdig\b/.test(t)) {
    if (s.scene === 'lower-passage' || s.scene === 'deep-chamber') return reject(s, 'The floor down here is solid stone and crystal. Digging would take tools, hours, and a reason — you have none of the three to spare.')
    passWorldTime(s, 6)
    return accept(s.scene === 'quarry'
      ? 'You dig into the quarry gravel with your hands, scooping and sifting. You turn up smaller gravel, a rusted nail bent double, and cold dust all the way down. Whatever this pit is hiding, it isn\u2019t buried in the loose stone.'
      : 'You dig into the topsoil by the roadside, turning over a square of earth with your hands. Roots, a stone, cold dirt, one indignant beetle — and nothing else. Whatever was dragged through here wasn\u2019t buried here.', 'What do you do?')
  }
  if (/\bcut\b/.test(t)) {
    const story = [/scarf/, /portrait/, /debt marker/, /notebook/, /sealed letter/, /fragment/, /tablet/, /field note/].find(pattern => pattern.test(t))
    if (story) return reject(s, 'You could cut it — the blade would go through easily enough. But it matters too much to be carved up on a whim, and some damage can\u2019t be undone. You leave it whole.')
    if (/branch|wood|grass|bush|pine|stick|sapling/.test(t)) {
      const blade = s.player.inventory.find(item => /knife|dagger|sword/.test(item))
      if (!blade) return reject(s, 'You have nothing to cut with — no blade in your pack. Sawing at wood with your hands would only cost you skin.')
      passWorldTime(s, 4)
      if (!s.player.inventory.includes('sturdy stick')) { s.player.inventory.push('sturdy stick'); return accept(`You pick a straight green branch and work it free with your ${blade}, trimming the side shoots as you go. It makes a sturdy stick — not a weapon, exactly, but not nothing.`, 'What do you do?') }
      return accept(`You trim another branch with your ${blade} and toss the green wood aside — you already carry a stick as good as this one.`, 'What do you do?')
    }
    return reject(s, 'Cut what? There\u2019s branch wood and grass here that would take a blade — name something.')
  }
  if (/\btie\b/.test(t)) {
    return reject(s, s.scene === 'quarry'
      ? 'You have no rope or cord of your own to tie with. The only rope here is on the winch, and it\u2019s fixed fast to the mechanism — it isn\u2019t going anywhere, and neither is anything tied with it.'
      : 'You have no rope, cord, or strap of your own to tie with — nothing in your pack would serve, and there\u2019s none lying about here.')
  }
  if (/\bbreak\b/.test(t)) {
    if (/stick|branch|twig|wood/.test(t)) { passWorldTime(s, 2); return accept('You take a dead branch across your knee and snap it — a clean, dry crack that echoes once. Two pieces of firewood-sized wood, and a small feeling of accomplishment.', 'What do you do?') }
    if (/stone|rock|winch|door|pillar/.test(t)) return reject(s, 'That won\u2019t break — not for bare hands and a small blade. Stone, iron-bound wood, and old mechanisms were all built to outlast exactly this kind of enthusiasm.')
    return reject(s, 'Break what? A dead branch would snap happily enough. Stone and ironwork won\u2019t — name something breakable.')
  }
  if (/\bsmell\b|\bsniff\b/.test(t)) {
    if (/scarf/.test(t) && s.player.inventory.includes('blue scarf')) return accept('You hold the blue scarf to your face and breathe in: pale quarry dust, cold stone, and underneath it a faint trace of woodsmoke and pine soap — a person, not so long gone.', 'What do you do?')
    const scent = s.scene === 'quarry' ? 'cold stone dust, iron, and the faint mineral tang that hangs over the pit — like the air before a storm, held still'
      : s.scene === 'lower-passage' || s.scene === 'deep-chamber' ? 'wet stone, mineral cold, and a faint sharpness like struck flint'
      : 'pine resin, damp grass, old woodsmoke from a hearth that\u2019s been cold for seasons, and rain that hasn\u2019t fallen yet'
    return accept(`You stop and breathe the place in properly: ${scent}. Smell tells the truth here — nothing is burning, nothing is rotting, and nothing is closer than it should be.`, 'What do you do?')
  }
  if (/\btaste\b/.test(t)) {
    return reject(s, 'You decide against tasting that. Nothing here is food, and the dust, stone, and roots of this place would tell you nothing worth the mouthful. The only thing you carry that\u2019s fit to taste is the water in your waterskin.')
  }
  if (/\bwhistle\b/.test(t)) {
    passWorldTime(s, 2)
    const near = npcsInScene(s)[0]
    return accept(`You whistle — a few wandering notes of no particular tune. They carry surprisingly far in the still air.${near?.id === 'old-bramble' ? ' Old Bramble rustles. \u201cCharming. The road is full of critics, and now it has a musician.\u201d' : ' Nothing answers but a bird, once, far off, correcting your pitch.'}`, 'What do you do?')
  }
  if (/\bpray\b/.test(t)) {
    passWorldTime(s, 5)
    return accept('You pray — quietly, in whatever words you actually have. No voice answers; this place keeps its own counsel, and no god is established here to claim the prayer. But your breathing slows, and your hands unclench, and that is not nothing.', 'What do you do?')
  }
  if (/\bwake\b/.test(t)) {
    return accept('You\u2019re already awake — eyes open, on your feet, with the world going about its business around you. Whatever you were dreaming, you\u2019re not in it now.', 'What do you do?')
  }
  if (/\blead\b/.test(t)) {
    return reject(s, 'No one here is yours to lead. Mara has her own search, Derren his post, and Old Bramble is rooted where it stands. People here follow their own business — you\u2019d have to give them a reason, not an order.')
  }
  if (/\bguard\b/.test(t)) {
    const fresh = passWorldTime(s, 12)
    const report = fresh.length ? ` While you stand watch, ${fresh[0].charAt(0).toLowerCase() + fresh[0].slice(1)}` : ' The place stays as it was: quiet, cold, and unwatched by anyone but you.'
    return accept(`You take up a guard\u2019s post — feet set, eyes moving, weapon loose in your hand — and hold it properly for a while.${report}`, 'Your watch ends. What do you do?')
  }
  if (/\bpeek\b/.test(t)) {
    passWorldTime(s, 2)
    return accept(s.scene === 'quarry'
      ? 'You ease to the edge of the nearest pillar and peek around it. Pit, gravel, the winch by the wall, the lights drifting where they will — the same quarry, from a sneakier angle. Nothing was hiding behind it but the other side of the stone.'
      : 'You peek around the shack\u2019s corner, slow and careful. Leaf litter, the fence line, the road bending away under the pines — nothing waits there that wasn\u2019t there a moment ago.', 'What do you do?')
  }
  if (/\bcrawl\b/.test(t)) {
    passWorldTime(s, 4)
    return accept(s.scene === 'quarry'
      ? 'You get down and crawl a few paces through the quarry gravel on hands and knees. It is exactly as uncomfortable as it looks, and the view from down here is mostly gravel, closer.'
      : 'You get down and crawl a few paces through the long grass on hands and knees, dew soaking through at the knees. The world from down here is stems, roots, and cold earth — a mouse\u2019s-eye view of the clearing.', 'What do you do, back on your feet?')
  }
  if (/\bjump\b|\bleap\b/.test(t)) {
    passWorldTime(s, 2)
    return accept('You jump — over the widest crack in the ground you can find, because it\u2019s there — and land with a crunch of gravel and a small, private sense of triumph. The world declines to applaud.', 'What do you do?')
  }
  if (/\bswim\b/.test(t)) {
    return reject(s, 'There\u2019s no water here deep enough to swim — no river, no pool, no flooded pit. The deepest water you own is in your waterskin, and it\u2019s spoken for.')
  }
  if (/\blaugh\b/.test(t)) {
    const near = npcsInScene(s)[0]
    return accept(`A laugh gets out of you before you can decide whether you meant it — short, surprised, real.${near?.id === 'old-bramble' ? ' Old Bramble rustles dryly. \u201cSomeone\u2019s enjoying the apocalypse.\u201d' : ' It sounds louder than you expected in the quiet, and then it\u2019s gone.'}`, 'What do you do?')
  }
  if (/\bcry\b|\bweep\b/.test(t)) {
    passWorldTime(s, 3)
    return accept('You cry — quietly, without ceremony, the way people do when there\u2019s no one to perform it for. It passes the way weather does. The place doesn\u2019t mind, and neither, after a minute, do you.', 'What do you do?')
  }
  if (/\bsing\b/.test(t)) {
    passWorldTime(s, 3)
    const near = npcsInScene(s)[0]
    return accept(`You sing — one verse of something half-remembered, keeping it low. Your voice sounds strange out here, and not bad.${near?.id === 'old-bramble' ? ' Old Bramble listens the whole way through, which for Bramble is a standing ovation.' : ' The last note hangs a moment in the cold air and settles.'}`, 'What do you do?')
  }
  if (/\bdance\b/.test(t)) {
    passWorldTime(s, 3)
    return accept('You dance — a few unpracticed steps on the open ground, turning once for no reason but the turning. It changes nothing and improves the minute considerably.', 'What do you do?')
  }
  if (/\bbuild\b|\bmake\b|\bstart\b/.test(t) && /fire|campfire/.test(t)) {
    if (!s.player.inventory.includes('flint')) return reject(s, 'A fire needs a spark you don\u2019t have: no flint in your pack, and nothing you carry makes one. Dry wood isn\u2019t the problem here — ignition is.')
    passWorldTime(s, 8)
    return accept('You scrape a shallow fire pit, ring it with stones, and work your flint over a nest of dry grass until it catches. The fire is small and well-behaved, and the warmth of it reaches your hands like an apology from the evening.', 'What do you do by your fire?')
  }
  if (/\bbuild\b/.test(t)) {
    return reject(s, 'Build what? With what\u2019s at hand — branches, loose stone, and a flint if you carry one — a small fire is about the limit of construction here.')
  }
  if (/\bcook\b/.test(t)) {
    const foodItem = s.player.inventory.find(item => /bread|cheese|apple|meat|ration|berries|food/.test(item))
    if (!foodItem) return reject(s, 'You have no food to cook — nothing in your pack would make a meal, cooked or otherwise.')
    s.player.inventory = s.player.inventory.filter(item => item !== foodItem)
    return accept(`You cook the ${foodItem} carefully and eat it hot. It is, without contest, the best decision you\u2019ve made all day.`, 'What do you do?')
  }
  return null
}

/* ------------------------------------------------------------------ */
/* Strategic turn-based combat — see docs/torque-combat-design.md.     */
/* Deterministic: outcomes read distance, held items, terrain, status  */
/* effects, faction standing, and HP. Never dice. A rejected action    */
/* never consumes the turn, exactly as in exploration.                 */
/* ------------------------------------------------------------------ */
const MELEE_RANGE = 1.3
const THROW_RANGE = 7.0
const COMBAT_STRIDE = 2.6
const DOG_LUNGE_RANGE = 1.6
const DOG_HOME = { x: 3.4, z: -5.2 }
const BOAR_HOME = { x: 5.5, z: -6 }
/** The stray dog's ground: a little way down the eastbound track from
 *  where the player steps onto it (the road begins at (0, -2), so the
 *  dog ranges ~2.6 units — about 13 paces — into the game, well
 *  before the boar's ground further east). Placement only: it is a
 *  second feral dog, with the dog's existing stats and behaviour. */
const ROAD_DOG_HOME = { x: 2.2, z: -3.4 }
const BOAR_TERRITORY_RANGE = 2.4
const BOAR_CHARGE_DAMAGE = 4
const OPPONENT_STATS: Record<string, { maxHealth: number; damage: number }> = {
  'derren-holt': { maxHealth: 12, damage: 3 },
  'mara-venn': { maxHealth: 9, damage: 2 },
  'old-bramble': { maxHealth: 6, damage: 1 },
  'quarry-dog': { maxHealth: 8, damage: 2 },
  'track-boar': { maxHealth: 12, damage: 2 },
  'road-dog': { maxHealth: 8, damage: 2 },
}
/** Everything the combat system needs to know about a creature lives
 * here, so a second (or third) beast is data, not new branches: where
 * it lives, what it is called, and the flags/text its death and flight
 * record. */
const CREATURE_META: Record<string, {
  name: string; scene: string; home: { x: number; z: number };
  killFlag: string; fledFlag: string; killJournal: string; killClosing: string; deadText: string;
}> = {
  'quarry-dog': {
    name: 'The feral dog', scene: 'quarry', home: DOG_HOME,
    killFlag: 'quarry_dog_dead', fledFlag: 'quarry_dog_fled',
    killJournal: 'You killed the feral dog that stalked the quarry pit. The pit is quieter for it.',
    killClosing: 'The feral dog is dead. The quarry pit feels different already — quieter, and less watched.',
    deadText: 'The feral dog is dead — you killed it. The pit stays quiet.',
  },
  'track-boar': {
    name: 'The territorial boar', scene: 'road', home: BOAR_HOME,
    killFlag: 'track_boar_dead', fledFlag: 'track_boar_fled',
    killJournal: 'You killed the territorial boar that held the eastbound track. The track is safer for it, and quieter.',
    killClosing: 'The territorial boar is dead. The track feels different already — wider, and less watched.',
    deadText: 'The territorial boar is dead — you killed it. The track stays quiet.',
  },
  'road-dog': {
    name: 'The stray dog', scene: 'road', home: ROAD_DOG_HOME,
    killFlag: 'road_dog_dead', fledFlag: 'road_dog_fled',
    killJournal: 'You killed the stray dog that ranged the eastbound track. The track is quieter for it.',
    killClosing: 'The stray dog is dead. The track feels different already — quieter, and less watched.',
    deadText: 'The stray dog is dead — you killed it. The track stays quiet.',
  },
}
const creatureMeta = (id: string) => CREATURE_META[id]
/** A creature that fled a fight today is gone from its ground until
 * the day rolls over: it cannot be fought, approached, or examined
 * as if it were still standing there. */
const creatureAvailable = (s: GameState, id: string): boolean => {
  const creature = creatureOf(s, id)
  return Boolean(creature && creature.alive && creature.fledDay !== s.day)
}
type CombatOutcome = 'killed' | 'yielded' | 'opponent-fled' | 'negotiated' | 'fled' | 'surrendered' | 'opponent-surrendered' | 'driven-off' | 'defeat'
const creatureOf = (s: GameState, id: string) => (s.creatures ?? []).find(creature => creature.id === id)
const combatDistance = (s: GameState, opp: CombatOpponent) => Math.hypot(opp.x - s.player.x, opp.z - s.player.z)
const pacesBetween = (s: GameState, opp: CombatOpponent) => Math.max(1, Math.round(combatDistance(s, opp) * 5))
/** Mid-sentence reference to the opponent: creature names carry a
 * capital "The" for sentence starts, the status line, and titles —
 * mid-sentence the article lowercases ("you attacked the feral dog",
 * never "you attacked The feral dog"). NPC names pass through. */
const midName = (opp: CombatOpponent): string => opp.name.replace(/^The /, 'the ')
const conditionText = (opp: CombatOpponent): string => {
  const ratio = opp.health / opp.maxHealth
  return ratio >= 1 ? 'untouched' : ratio > 0.75 ? 'scratched' : ratio > 0.5 ? 'hurt' : ratio > 0.25 ? 'badly hurt' : 'at the edge'
}
const combatStatusPrompt = (s: GameState): string => {
  const combat = s.combat
  if (!combat) return 'What do you do?'
  const opp = combat.opponents[0]
  if (combat.surrenderOffer) return `Round ${combat.round} — You: ${s.player.health}/${s.player.maxHealth} HP · ${opp.name}: ${conditionText(opp)}, weapon down, on their knees. They have yielded and are waiting on your word: accept their surrender, or refuse and press on.`
  const notes = [opp.staggered ? `${midName(opp)} is staggered` : '', opp.distracted ? `${midName(opp)} is distracted` : '', opp.offBalance ? `${midName(opp)} is off-balance` : '', opp.prone ? `${midName(opp)} is prone` : '', opp.charging ? `${midName(opp)} is lined up to CHARGE` : '', combat.playerBraced ? 'you are braced' : '', combat.playerHighGround ? 'you hold the high ground' : ''].filter(Boolean).join(' · ')
  return `Round ${combat.round} — You: ${s.player.health}/${s.player.maxHealth} HP · ${opp.name}: ${conditionText(opp)} · about ${pacesBetween(s, opp)} paces off${notes ? ` · ${notes}` : ''}. Your move: strike, shove, throw, close, retreat, defend, observe, shout, negotiate, or flee.`
}
const strideToward = (x: number, z: number, tx: number, tz: number, maxStep: number, stopDistance: number) => {
  const dx = tx - x, dz = tz - z, distance = Math.hypot(dx, dz)
  if (distance <= stopDistance) return { x, z }
  const step = Math.min(maxStep, distance - stopDistance)
  return { x: Number((x + (dx / distance) * step).toFixed(2)), z: Number((z + (dz / distance) * step).toFixed(2)) }
}
const strideAway = (s: GameState, opp: CombatOpponent, maxStep: number) => {
  const dx = s.player.x - opp.x, dz = s.player.z - opp.z, distance = Math.hypot(dx, dz) || 1
  s.player.x = Number(Math.max(-8.5, Math.min(8.5, s.player.x + (dx / distance) * maxStep)).toFixed(2))
  s.player.z = Number(Math.max(-12, Math.min(8, s.player.z + (dz / distance) * maxStep)).toFixed(2))
}
const buildOpponent = (s: GameState, id: string): CombatOpponent | null => {
  const stats = OPPONENT_STATS[id]
  if (!stats) return null
  const meta = creatureMeta(id)
  if (meta) {
    const creature = creatureOf(s, id)
    if (!creature || !creature.alive || creature.fledDay === s.day) return null
    return { id, name: meta.name, kind: 'beast', factionId: null, health: creature.health, maxHealth: stats.maxHealth, damage: stats.damage, x: meta.home.x, z: meta.home.z, rooted: false, staggered: false, distracted: false, offBalance: false }
  }
  const npc = s.npcs.find(person => person.id === id)
  if (!npc || npc.alive === false) return null
  return { id, name: npc.name, kind: 'npc', factionId: npc.factionId, health: npc.health ?? stats.maxHealth, maxHealth: stats.maxHealth, damage: stats.damage, x: npc.x, z: npc.z, rooted: id === 'old-bramble', staggered: false, distracted: false, offBalance: false }
}
/** The one decision function for opponents. Observe reports exactly
 * what this returns, and the opponent's turn executes it — the
 * telegraph can never lie. */
const decideOpponentIntent = (s: GameState, opp: CombatOpponent): CombatIntent => {
  if (opp.prone) return 'rise'
  /* A beast at its flee threshold bolts on its turn — before stagger,
   * distraction, or exhaustion can spend that turn recovering. (With
   * recovery first, a beast staggered at exactly its threshold lost
   * the turn shaking off the stagger and could be killed before the
   * flee check ever ran.) Prone still comes first: it has to rise
   * before it can run. */
  if (opp.kind === 'beast' && opp.health < opp.maxHealth && opp.health <= Math.ceil(opp.maxHealth / 4)) return 'flee'
  if (opp.staggered) return 'recover'
  if (opp.exhausted) return 'recover'
  if (opp.distracted) return 'distracted'
  if (opp.kind === 'npc') {
    const standing = standingOf(s, opp.factionId ?? '')
    const ratio = opp.health / opp.maxHealth
    /* At ≤2 HP any NPC tries to give up — as a surrender OFFER the
     * player can accept or refuse (see opponentTurn). Above that, the
     * standing-based yield ends the fight outright, as before. An
     * opponent whose surrender was refused never offers again. */
    if (opp.health < opp.maxHealth && !opp.surrenderRefused && ((standing >= 1 && ratio <= 0.5) || (standing === 0 && ratio <= 0.25) || opp.health <= 2)) return 'yield'
  }
  if (opp.id === 'track-boar') {
    if (opp.charging) return 'charge'
    if (combatDistance(s, opp) > MELEE_RANGE) return 'windup'
  }
  if (combatDistance(s, opp) > MELEE_RANGE) return opp.rooted ? 'hold' : 'close'
  return 'strike'
}
const intentDescription = (opp: CombatOpponent, intent: CombatIntent): string => {
  switch (intent) {
    case 'strike': return `${opp.name} is in range and set to strike — this turn, at you. Seeing it coming will take some of the force out of it.`
    case 'close': return `${opp.name} means to close the distance — a stride in now, a strike after.`
    case 'recover': return opp.exhausted ? `${opp.name} is blown from its charge and will spend the turn gathering itself.` : `${opp.name} is still staggered and will spend the turn recovering footing.`
    case 'distracted': return `${opp.name} is distracted and will spend the turn shaking it off.`
    case 'yield': return opp.health <= 2 ? `${opp.name} is at the edge — they are about to beg for mercy and yield. Whether they live through your answer is up to you.` : `${opp.name} has had enough — the fight is going out of them. They are about to yield.`
    case 'flee': return `${opp.name} is about to bolt.`
    case 'hold': return `${opp.name} cannot reach you from where it is and will hold its ground.`
    case 'rise': return `${opp.name} is down and will spend the turn getting back up.`
    case 'windup': return `${opp.name} is pawing the ground, lining up a charge — next turn it comes at full speed. Standing still for that is a bad idea: move, dodge, or get somewhere it cannot reach.`
    case 'charge': return `${opp.name} is CHARGING — this turn, full speed, tusks low. Dodge, move, or be somewhere it cannot reach, or it will hit you very hard.`
  }
}
/** Damage the opponent's strike does to the player right now, with the
 * reason for every reduction, so outcomes can explain themselves. */
const incomingDamage = (s: GameState, opp: CombatOpponent, baseDamage: number = opp.damage): { damage: number; notes: string[] } => {
  let damage = baseDamage
  const notes: string[] = []
  const combat = s.combat
  if (combat?.playerHighGround) { damage -= 1; notes.push('fighting up at you spoils the blow') }
  if (combat?.playerReadied) { damage -= 1; notes.push('you saw it coming') }
  if (combat?.playerBraced) {
    if (s.player.inventory.includes('wooden shield')) { damage = Math.max(0, damage - 3); notes.push('your shield turns the blow') }
    else { damage = Math.max(0, damage - 2); notes.push('your brace takes the worst of it') }
  }
  return { damage: Math.max(0, damage), notes }
}
/** Ends the fight: writes health/aliveness back to the NPC or creature
 * record, records flags, journal, events, and standing consequences,
 * and clears the combat state. Returns the closing text. */
const endCombat = (s: GameState, outcome: CombatOutcome): { text: string } => {
  const combat = s.combat!
  const opp = combat.opponents[0]
  const parts: string[] = []
  if (combat.thrownWeapon) {
    if (outcome === 'fled') parts.push(`Your ${combat.thrownWeapon} is lost where you threw it.`)
    else if (outcome !== 'defeat' && !s.player.inventory.includes(combat.thrownWeapon)) { s.player.inventory.push(combat.thrownWeapon); parts.push(`You recover your ${combat.thrownWeapon}.`) }
  }
  const npc = opp.kind === 'npc' ? s.npcs.find(person => person.id === opp.id) : undefined
  if (npc) { npc.health = Math.max(0, opp.health); npc.x = opp.x; npc.z = opp.z }
  const creature = opp.kind === 'beast' ? creatureOf(s, opp.id) : undefined
  if (creature) { creature.health = Math.max(0, opp.health); if (outcome === 'killed') { creature.x = opp.x; creature.z = opp.z } }
  const meta = creatureMeta(opp.id)
  switch (outcome) {
    case 'killed': {
      if (npc) { npc.alive = false; npc.mood = 'dead'; add(s, `killed_${opp.id}`) }
      if (creature && meta) { creature.alive = false; add(s, meta.killFlag) }
      addJournal(s, { id: `combat-${opp.id}`, category: 'discovery', title: opp.name.toUpperCase(), text: opp.kind === 'beast' ? (meta?.killJournal ?? `You killed ${midName(opp)} in a fight.`) : `You killed ${opp.name} in a fight. The world will remember it, and so will the people who cared about them.`, status: 'open' })
      recordWorldEvent(s, `${s.player.name} killed ${midName(opp)} in a fight.`)
      parts.push(opp.kind === 'beast' ? (meta?.killClosing ?? `${opp.name} is dead.`) : `${opp.name} is dead, by your hand. There is no taking that back.`)
      if (npc && opp.factionId) { const note = changeFactionStanding(s, opp.factionId, -3, `you killed ${midName(opp)}`); if (note) parts.push(note) }
      break
    }
    case 'opponent-surrendered': {
      add(s, `accepted_surrender_of_${opp.id}`)
      if (npc) { npc.mood = 'shaken'; npc.memories.push(`Surrendered to ${s.player.name} in a fight on day ${s.day} — and was spared.`) }
      addJournal(s, { id: `surrender-${opp.id}`, category: 'discovery', title: 'MERCY', text: `${opp.name} yielded to you at the edge of death, and you let them live. That will travel further than the fight did.`, status: 'open' })
      recordWorldEvent(s, `${opp.name} surrendered to ${s.player.name} in a fight and was spared.`)
      parts.push(`${opp.name} stays down, alive, breathing like a bellows. Being spared will sit with them as long as being beaten will.`)
      if (npc && opp.factionId) { const note = changeFactionStanding(s, opp.factionId, 1, `you spared ${midName(opp)} when they surrendered`); if (note) parts.push(note) }
      break
    }
    case 'yielded': {
      add(s, `yielded_${opp.id}`)
      if (npc) { npc.mood = 'shaken'; npc.memories.push(`Yielded to ${s.player.name} in a fight on day ${s.day}.`) }
      recordWorldEvent(s, `${opp.name} yielded to ${s.player.name} in a fight.`)
      parts.push(`${opp.name} stays down, alive, and will remember being spared as much as being beaten.`)
      break
    }
    case 'opponent-fled': {
      if (meta) add(s, meta.fledFlag)
      if (creature) creature.fledDay = s.day
      recordWorldEvent(s, `${opp.name} fled a fight with ${s.player.name}, wounded.`)
      parts.push(`It will not come back for more today — it is gone from its ground, keeping away until at least tomorrow. It is still out there, and it is hurt.`)
      break
    }
    case 'negotiated': {
      add(s, `negotiated_with_${opp.id}`)
      if (npc) { npc.mood = 'wary'; npc.memories.push(`Talked ${s.player.name} down from a fight on day ${s.day} — or was talked down.`) }
      recordWorldEvent(s, `${s.player.name} and ${midName(opp)} talked their fight to a stop.`)
      break
    }
    case 'fled': {
      add(s, `fled_from_${opp.id}`)
      recordWorldEvent(s, `${s.player.name} fled a fight with ${midName(opp)}.`)
      break
    }
    case 'surrendered': {
      add(s, `surrendered_to_${opp.id}`)
      if (npc) npc.memories.push(`${s.player.name} surrendered to them in a fight on day ${s.day}.`)
      recordWorldEvent(s, `${s.player.name} surrendered to ${midName(opp)}.`)
      break
    }
    case 'driven-off': {
      add(s, `driven_off_by_${opp.id}`)
      recordWorldEvent(s, `${opp.name} drove ${s.player.name} off without killing them.`)
      parts.push(`${opp.name} could have finished it, and chose not to. That choice will be remembered on both sides.`)
      break
    }
    case 'defeat': {
      s.player.health = 2
      add(s, `defeated_by_${opp.id}`)
      addJournal(s, { id: `defeat-${opp.id}`, category: 'discovery', title: 'A HARD LESSON', text: `You were beaten by ${midName(opp)} and woke on the ground, alive but taught. The world does not pause for the fallen.`, status: 'open' })
      recordWorldEvent(s, `${s.player.name} was defeated by ${midName(opp)}.`)
      parts.push(`You wake on the ground some time later, alive and hurting (2 HP). ${opp.name} is gone from reach. Whatever you were proving, the answer came back no.`)
      break
    }
  }
  /* A long or bloody fight leaves the winner winded: the flag rides
   * in the save, the next fight's first strike lands soft because of
   * it (see applyPlayerStrike), and rest clears it. Defeat already
   * has its own price — waking at 2 HP — so it doesn't stack. */
  if (outcome !== 'defeat' && (combat.round >= 4 || (combat.playerDamageTaken ?? 0) >= 5)) {
    add(s, 'winded')
    parts.push('You are winded — chest heaving, hands not quite steady. It will pass with rest, but a fight that comes too soon will feel it.')
  }
  s.combat = null
  return { text: parts.join(' ') }
}
/** One opponent strike against the player, with the friendly-standing
 * subdue rule: an NPC whose faction thinks well of you will not land a
 * killing blow. */
const opponentStrike = (s: GameState, opp: CombatOpponent, opts?: { baseDamage?: number; verb?: string }): { text: string; ended: boolean } => {
  const { damage, notes } = incomingDamage(s, opp, opts?.baseDamage)
  const verb = opts?.verb ?? (opp.kind === 'beast' ? 'lunges, teeth flashing' : 'strikes')
  const detail = `${damage} damage${notes.length ? ` (${notes.join('; ')})` : ''}`
  if (opp.kind === 'npc' && opp.factionId && standingOf(s, opp.factionId) >= 1 && s.player.health - damage <= 0) {
    s.player.health = 1
    const end = endCombat(s, 'driven-off')
    return { text: `${opp.name} ${verb} — and pulls the blow short of killing force. You go down at the edge of blacking out (1 HP), and ${midName(opp)} steps back. ${end.text}`, ended: true }
  }
  s.player.health -= damage
  if (s.combat) s.combat.playerDamageTaken = (s.combat.playerDamageTaken ?? 0) + damage
  if (s.player.health <= 0) {
    const end = endCombat(s, 'defeat')
    return { text: `${opp.name} ${verb} — ${detail} — and the world goes dark. ${end.text}`, ended: true }
  }
  return { text: `${opp.name} ${verb} — ${detail}. You are at ${s.player.health}/${s.player.maxHealth} HP.`, ended: false }
}
/** Executes the opponent's turn from the shared decision function,
 * then clears the player's one-turn defenses and advances the round. */
const opponentTurn = (s: GameState): { text: string; ended: boolean } => {
  const combat = s.combat!
  const opp = combat.opponents[0]
  const intent = decideOpponentIntent(s, opp)
  if (intent === 'yield') {
    /* At ≤2 HP the yield is a surrender OFFER, not an ending: the
     * fight pauses on the player's word (see resolveCombatTurn). */
    if (opp.kind === 'npc' && opp.health <= 2 && !opp.surrenderRefused) {
      combat.surrenderOffer = true
      combat.playerBraced = false; combat.playerReadied = false; combat.playerDodged = false; combat.playerMoved = false
      combat.round += 1
      return { text: `${opp.name} staggers back, weapon dropping from nerveless fingers, one hand raised. "I yield — mercy! I yield!" They go to their knees, waiting on your word.`, ended: false }
    }
    const end = endCombat(s, 'yielded'); return { text: `${opp.name} lowers both hands, breathing hard. "Enough. Enough — I yield." ${end.text}`, ended: true }
  }
  if (intent === 'flee') { const end = endCombat(s, 'opponent-fled'); return { text: `${opp.name} breaks and bolts, wounded, away into the dark. ${end.text}`, ended: true } }
  let text = ''
  if (intent === 'rise') { opp.prone = false; opp.offBalance = true; text = opp.kind === 'beast' ? `${opp.name} scrambles back onto its feet, shaking its head — still off-balance.` : `${opp.name} hauls themselves back to their feet, unsteady — still off-balance.` }
  else if (intent === 'recover' && opp.exhausted) { opp.exhausted = false; opp.offBalance = true; text = `${opp.name} stands blowing hard, sides heaving, gathering itself — still spent and off-balance.` }
  else if (intent === 'recover') { opp.staggered = false; opp.offBalance = true; text = `${opp.name} shakes off the stagger and finds its footing again — still off-balance.` }
  else if (intent === 'distracted') { opp.distracted = false; opp.offBalance = true; text = `${opp.name} shakes off the distraction, eyes snapping back to you — still off-balance.` }
  else if (intent === 'hold') { text = opp.rooted ? `${opp.name} lashes at the air, rooted where it grows — it cannot reach you.` : `${opp.name} circles, unable to reach you.` }
  else if (intent === 'windup') { opp.charging = true; text = `${opp.name} paws the ground, head low, breath snorting through its nose — it is lining up a charge. Standing still for that would be a mistake.` }
  else if (intent === 'charge') {
    opp.charging = false
    if (combat.playerHighGround) { opp.exhausted = true; text = `${opp.name} thunders past beneath you, tusks gouging empty air — it cannot reach you up here. It skids to a stop, spent, sides heaving.` }
    else if (combat.playerDodged || combat.playerMoved) {
      /* The charge is aimed at the ground the player occupied when the
       * turn began: a dodge or a move vacates it, and the boar spends
       * itself THERE. It used to stride onto the player's live position
       * while the text claimed it found nothing — so the retreat text
       * reported one distance ("about 35 paces off") and the status
       * line another ("about 5 paces off"). Now the boar ends where
       * the fiction puts it, and the text states the resulting
       * distance, which is the one the status line reports. */
      opp.exhausted = true
      const next = strideToward(opp.x, opp.z, combat.turnStartX ?? s.player.x, combat.turnStartZ ?? s.player.z, 99, 0.9)
      opp.x = next.x; opp.z = next.z
      text = combat.playerDodged
        ? `You throw yourself aside as ${midName(opp)} charges through the space you just left. It crashes past and skids to a stop, spent, blowing hard — now about ${pacesBetween(s, opp)} paces off.`
        : `${opp.name} charges the ground where you stood a moment ago — and finds nothing there. It wheels around, spent, snorting in frustration — now about ${pacesBetween(s, opp)} paces off.`
    }
    else {
      const next = strideToward(opp.x, opp.z, s.player.x, s.player.z, 99, 0.9)
      opp.x = next.x; opp.z = next.z
      const strike = opponentStrike(s, opp, { baseDamage: BOAR_CHARGE_DAMAGE, verb: 'hits you like a falling tree, tusks first' })
      if (strike.ended) return { text: strike.text, ended: true }
      text = strike.text
    }
  }
  else if (intent === 'close') {
    const next = strideToward(opp.x, opp.z, s.player.x, s.player.z, COMBAT_STRIDE, 0.9)
    opp.x = next.x; opp.z = next.z
    text = `${opp.name} closes the distance — now about ${pacesBetween(s, opp)} paces off.`
  } else {
    const strike = opponentStrike(s, opp)
    if (strike.ended) return { text: strike.text, ended: true }
    text = strike.text
  }
  if (s.combat) {
    /* The feint window closes once the opponent has taken a clean
     * action of its own without being struck through it. */
    if (opp.feintExposed && intent !== 'distracted' && intent !== 'recover' && intent !== 'rise') opp.feintExposed = false
    s.combat.playerBraced = false; s.combat.playerReadied = false; s.combat.playerDodged = false; s.combat.playerMoved = false; s.combat.round += 1
  }
  return { text, ended: false }
}
/** What the player is actually striking with, best weapon first.
 * Tiers are explicit and the outcome text names the weapon: a blade
 * (3), a heavy branch or sturdy stick (2), bare fists (1). Exported so
 * the first-person viewmodel shows exactly what combat would use —
 * one source of truth for what the character is holding. */
export const playerWeapon = (s: GameState): { name: string | null; damage: number; kind: 'blade' | 'branch' | 'stick' | 'fists' } => {
  const blade = s.player.inventory.find(item => /knife|dagger|sword/.test(item))
  if (blade) return { name: blade, damage: 3, kind: 'blade' }
  if (s.player.inventory.includes('heavy branch')) return { name: 'heavy branch', damage: 2, kind: 'branch' }
  if (s.player.inventory.includes('sturdy stick')) return { name: 'sturdy stick', damage: 2, kind: 'stick' }
  return { name: null, damage: 1, kind: 'fists' }
}
/** The player's own strike, shared by the combat-entry attack and the
 * in-combat strike tactic. */
const applyPlayerStrike = (s: GameState, opp: CombatOpponent): { text: string; killed: boolean } => {
  const weapon = playerWeapon(s)
  let damage = weapon.damage
  /* An exhausted opponent (a boar blown from its charge) is as open
   * as a staggered one — that openness is the payoff for the dodge. */
  const opening = opp.staggered || opp.distracted || opp.offBalance || opp.exhausted
  const feintPaid = Boolean(opp.feintExposed)
  if (opening || feintPaid) { damage += 1; opp.offBalance = false }
  if (feintPaid) opp.feintExposed = false
  let windedNote = ''
  if (s.flags.includes('winded')) {
    damage = Math.max(1, damage - 1)
    s.flags = s.flags.filter(flag => flag !== 'winded')
    windedNote = ' You are still winded from the last fight — the blow lands soft.'
  }
  opp.health -= damage
  if (s.combat) s.combat.playerDamageDealt += damage
  let text = `${weapon.kind === 'blade' ? `Your ${weapon.name} bites home` : weapon.kind === 'fists' ? 'Your fist connects' : `Your ${weapon.name} cracks home`} — ${damage} damage${opening ? ', pressing the opening while they are off-balance' : ''}${feintPaid ? ', the feint\u2019s opening paying off' : ''}. ${opp.name} is ${conditionText(opp)}.${windedNote}`
  if (weapon.kind === 'branch' && s.combat) {
    s.combat.branchHits = (s.combat.branchHits ?? 0) + 1
    if (s.combat.branchHits >= 2 && s.player.inventory.includes('heavy branch')) {
      s.player.inventory = s.player.inventory.filter(item => item !== 'heavy branch')
      text += ' The heavy branch splits apart on the blow — it has given all it had.'
    }
  }
  if (opp.health <= 0) { const end = endCombat(s, 'killed'); return { text: `${text} ${end.text}`, killed: true } }
  return { text, killed: false }
}
/** Starts a fight. Player-aggressor starts resolve the triggering
 * attack as the first action (when in range); opponent-aggressor
 * starts resolve one opening strike for the attacker. */
function startCombat(s: GameState, id: string, aggressor: 'player' | 'opponent', opening: string, openingStrike = false): Resolution {
  const opp = buildOpponent(s, id)
  if (!opp) return reject(s, 'There is no one here to fight.')
  s.combat = { round: 1, scene: s.scene, aggressor, opponents: [opp], playerBraced: false, playerReadied: false, playerHighGround: false, healUsed: false, thrownWeapon: null, playerDamageDealt: 0, playerDodged: false, playerMoved: false, surrenderOffer: false, branchHits: 0, playerDamageTaken: 0, turnStartX: s.player.x, turnStartZ: s.player.z }
  const parts = [opening]
  if (aggressor === 'player' && opp.kind === 'npc') {
    const npc = s.npcs.find(person => person.id === id)
    if (npc) { npc.trust = Math.max(-3, npc.trust - 2); npc.mood = 'hostile'; npc.memories.push(`${s.player.name} attacked them on day ${s.day}.`) }
    const note = changeFactionStanding(s, opp.factionId ?? '', -2, `you attacked ${midName(opp)}`)
    if (note) parts.push(note)
    recordWorldEvent(s, `${s.player.name} attacked ${midName(opp)}.`)
  }
  if (aggressor === 'opponent') {
    /* The boar does not bite on contact — it charges, and a charge is
     * always telegraphed. Its opening move is the windup itself. */
    if (opp.id === 'track-boar') {
      opp.charging = true
      parts.push('It paws the ground, head dropping low — the charge is coming. Whatever you do next, do not simply stand there.')
      return { accepted: true, message: parts.join(' '), prompt: combatStatusPrompt(s), state: s }
    }
    const strike = opponentStrike(s, opp)
    parts.push(strike.text)
    return { accepted: true, message: parts.join(' '), prompt: strike.ended ? 'The fight is over. What do you do next?' : combatStatusPrompt(s), state: s }
  }
  if (openingStrike) {
    if (combatDistance(s, opp) <= MELEE_RANGE) {
      const strike = applyPlayerStrike(s, opp)
      parts.push(strike.text)
      if (strike.killed) return { accepted: true, message: parts.join(' '), prompt: 'The fight is over. What do you do next?', state: s }
    } else {
      parts.push(`But ${midName(opp)} is about ${pacesBetween(s, opp)} paces off — too far to strike. The fight is on, and closing the distance costs a turn, for you as much as for them.`)
    }
  }
  const turn = opponentTurn(s)
  if (turn.text) parts.push(turn.text)
  return { accepted: true, message: parts.join(' '), prompt: s.combat ? combatStatusPrompt(s) : 'The fight is over. What do you do next?', state: s }
}
/** Resolves one typed action per round while a fight is live. */
function resolveCombatTurn(s: GameState, t: string): Resolution {
  const combat = s.combat!
  const opp = combat.opponents[0]
  /* The ground the player occupies as this turn begins: a boar's
   * charge is aimed here, so moving or dodging vacates it. */
  combat.turnStartX = s.player.x
  combat.turnStartZ = s.player.z
  const dist = combatDistance(s, opp)
  const paces = pacesBetween(s, opp)
  const combatReject = (message: string): Resolution => ({ accepted: false, message, prompt: combatStatusPrompt(s), state: s })
  const finish = (text: string): Resolution => s.combat
    ? { accepted: true, message: text, prompt: combatStatusPrompt(s), state: s }
    : { accepted: true, message: text, prompt: 'The fight is over. What do you do next?', state: s }
  /** Every accepted tactic flows through here: if the fight is still
   * live after the player's action, the opponent takes its turn. */
  const takeTurn = (playerText: string): Resolution => {
    if (!s.combat) return finish(playerText)
    const turn = opponentTurn(s)
    return finish(turn.text ? `${playerText} ${turn.text}` : playerText)
  }
  if (/inventory|check my|what am i carrying|my gear|my pack/.test(t)) return { accepted: true, message: `You are carrying: ${s.player.inventory.join(', ')}. ${opp.name} is ${conditionText(opp)}, about ${paces} paces off.`, prompt: combatStatusPrompt(s), state: s }
  /* Naming a different opponent than the one in front of you is a
   * mistake the engine names, not a silent retarget: v1 fights are
   * one opponent at a time, and the text says so. */
  const namedOpponentId = /derren|keeper|quarryman/.test(t) ? 'derren-holt'
    : /mara|traveler|woman/.test(t) ? 'mara-venn'
    : /bramble|\bbush\b/.test(t) ? 'old-bramble'
    : /boar|tusker/.test(t) ? 'track-boar'
    : /dog|hound|mutt/.test(t) ? (s.scene === 'road' ? 'road-dog' : 'quarry-dog') : null
  if (namedOpponentId && namedOpponentId !== opp.id && /attack|strike|stab|slash|\bhit\b|punch|kick|swing|lunge|throw|toss|hurl|fling|shove|push|tackle/.test(t)) {
    return combatReject(`Your fight is with ${midName(opp)} — one opponent at a time. ${opp.name} is the one in front of you.`)
  }
  /* A surrender offer pauses the fight on the player's word. Accept
   * ends it with mercy; an explicit refusal — or attacking someone
   * who has yielded — presses on with a standing cost; anything else
   * lets the moment lapse (no second offer either way). */
  let offerPrefix = ''
  if (combat.surrenderOffer) {
    if (/refuse|no mercy|finish (it|them|him|her|this)|not done|keep fighting/.test(t)) {
      combat.surrenderOffer = false
      opp.surrenderRefused = true
      const note = opp.factionId ? changeFactionStanding(s, opp.factionId, -1, `you refused ${midName(opp)}'s surrender and pressed the fight`) : null
      return takeTurn(`You shake your head. "You don't get to choose when this ends." ${opp.name}'s face changes — cornered now, and fighting like it.${note ? ` ${note}` : ''}`)
    }
    if (/accept|mercy|spare|let (them|him|her|you) (go|live)|stand down|lower my|enough|i accept|granted/.test(t)) {
      combat.surrenderOffer = false
      const end = endCombat(s, 'opponent-surrendered')
      return finish(`You lower your weapon and step back. "Go, then. Live with it." ${end.text}`)
    }
    const hostile = /attack|strike|stab|slash|\bhit\b|punch|kick|swing|lunge|throw|toss|hurl|fling|shove|push|tackle/.test(t)
    combat.surrenderOffer = false
    opp.surrenderRefused = true
    if (hostile) {
      const note = opp.factionId ? changeFactionStanding(s, opp.factionId, -1, `you struck ${midName(opp)} after they yielded`) : null
      offerPrefix = `${opp.name} had yielded — and you press the attack anyway. Word of that will travel.${note ? ` ${note}` : ''} `
    } else {
      offerPrefix = `While you hesitate, ${midName(opp)} reads the answer in your silence, scrambles back, and takes up their guard again. The moment for mercy has passed. `
    }
  }
  const finishWithOffer = (text: string): Resolution => finish(offerPrefix ? `${offerPrefix}${text}` : text)
  const takeTurnWithOffer = (playerText: string): Resolution => takeTurn(offerPrefix ? `${offerPrefix}${playerText}` : playerText)
  if (/regrow|regenerat|restore.*arm/.test(t)) return combatReject('Minor magic can close small wounds, not regrow a limb — and mid-fight there is time for nothing larger than the small mending anyway.')
  if (/cast|heal|mend|spell/.test(t)) {
    if (!/heal|mend/.test(t)) {
      if (!s.player.skills.includes('minor magic')) return combatReject('You have no magical training or known spells — certainly not one you could work mid-fight.')
      return combatReject('You know only basic mending magic — no other spell is established in your spellbook, and a fight is no place to improvise one.')
    }
    if (!s.player.skills.includes('minor magic')) return combatReject('You have no magical training or known spells — certainly not one you could work mid-fight.')
    if (combat.healUsed) return combatReject('You have already spent your focus on one mending this fight. Once is all you can manage with a weapon swinging at you.')
    combat.healUsed = true
    s.player.health = Math.min(s.player.maxHealth, s.player.health + 2)
    return takeTurnWithOffer('You whisper the small mending phrase and press a trembling hand to your worst cut. Warmth closes it partway (+2 HP) — and costs you the moment.')
  }
  if (/drink|use.*waterskin/.test(t)) {
    if (!s.player.inventory.includes('waterskin')) return combatReject("You don't have water in your inventory.")
    return takeTurnWithOffer('You snatch a swallow from your waterskin without looking away. It mends nothing, but the cold steadies your hands.')
  }
  /* Word boundaries matter here: an unanchored /eat/ matched the
   * middle of "retreat" and made the retreat tactic unusable. */
  if (/\beat\b|\bfood\b|\bmeal\b/.test(t)) return combatReject('There is no eating mid-fight. Win it, talk it down, or run first.')
  if (/flee|escape|run away|get away|run for it|make a run/.test(t)) {
    const clean = dist > MELEE_RANGE || opp.staggered || opp.distracted || combat.playerHighGround
    if (clean) {
      const why = combat.playerHighGround ? 'You scramble down and run before they can follow' : dist > MELEE_RANGE ? 'You are already beyond their reach — you turn and run' : `${opp.name} is off-balance — you turn and run while they recover`
      strideAway(s, opp, 3.2)
      const end = endCombat(s, 'fled')
      return takeTurnWithOffer(`${why}, and you do not stop until the sounds of the fight are behind you. ${end.text}`)
    }
    const { damage, notes } = incomingDamage(s, opp)
    s.player.health -= damage
    combat.playerDamageTaken = (combat.playerDamageTaken ?? 0) + damage
    if (s.player.health <= 0) { const end = endCombat(s, 'defeat'); return takeTurnWithOffer(`You turn to run and ${midName(opp)} brings you down from behind — ${damage} damage${notes.length ? ` (${notes.join('; ')})` : ''}. The flight fails with you. ${end.text}`) }
    strideAway(s, opp, 3.2)
    const end = endCombat(s, 'fled')
    return takeTurnWithOffer(`You turn to run and ${midName(opp)} catches you a parting blow — ${damage} damage${notes.length ? ` (${notes.join('; ')})` : ''} — but you keep your feet and get clear. ${end.text}`)
  }
  if (/surrender|give up|i yield/.test(t)) {
    if (opp.kind === 'beast') return combatReject(`${opp.name} does not take surrenders. Fight, or run.`)
    if (standingOf(s, opp.factionId ?? '') >= 0) { const end = endCombat(s, 'surrendered'); return takeTurnWithOffer(`You lower your weapon and raise your hands. ${opp.name} holds off, breathing hard, and lets you back away. It is over — on their terms. ${end.text}`) }
    return takeTurnWithOffer(`You raise your hands — and ${midName(opp)} only shakes their head. "Now? After all of it?" The answer is in the way they keep coming.`)
  }
  if (/negotiat|parley|\btalk\b|reason with|stand down|lower your|truce|peace|stop fighting|hear me/.test(t)) {
    if (opp.kind === 'beast') return combatReject(`Words mean nothing to ${midName(opp)}. It only understands distance, pain, and flight.`)
    const standing = standingOf(s, opp.factionId ?? '')
    const ratio = opp.health / opp.maxHealth
    const heard = standing >= 2 || (standing === 1 && (ratio <= 0.75 || combat.playerDamageDealt === 0)) || (standing === 0 && ratio <= 0.25)
    if (heard) { const end = endCombat(s, 'negotiated'); return takeTurnWithOffer(`You force the words out between breaths — and ${midName(opp)} listens. Weapons lower by slow degrees. Whatever this was, it ends with talk instead of blood. ${end.text}`) }
    const reason = standing < 0 ? `${midName(opp)} has no reason to trust a word you say — your standing with their people is ${standing}` : `you have not hurt ${midName(opp)} enough for fear to do your arguing`
    return takeTurnWithOffer(`You try to talk, and ${midName(opp)} is not listening — ${reason}. The attempt costs you the moment.`)
  }
  if (/observe|watch|study|assess|examine|inspect|\blook\b/.test(t)) {
    const intent = decideOpponentIntent(s, opp)
    if (intent === 'strike' || intent === 'charge') combat.playerReadied = true
    return takeTurnWithOffer(`You give up your move to read ${midName(opp)}. ${intentDescription(opp, intent)}`)
  }
  if (/\bwait\b|hold my ground|hold position|do nothing/.test(t)) return takeTurnWithOffer('You hold your ground and let the moment pass, giving nothing away.')
  if (/defend|brace|block|parry|dodge|evade|\bguard\b|shield/.test(t)) {
    if (/shield/.test(t) && !s.player.inventory.includes('wooden shield')) return combatReject('You don\'t have a shield. You can still brace, dodge, or set your feet — Defend is in the Position box.')
    combat.playerBraced = true
    /* Dodging also readies you to MOVE: a charge aimed at a dodging
     * player misses outright, where a brace only softens it. */
    if (/dodge|evade/.test(t)) { combat.playerDodged = true; return takeTurnWithOffer('You drop your weight onto the balls of your feet, loose and ready to be somewhere else — the next thing that comes at you will have to find you first.') }
    return takeTurnWithOffer(s.player.inventory.includes('wooden shield') ? 'You raise the wooden shield and set your feet behind it.' : 'You brace — shoulders down, weight low, ready to take the next blow on your terms.')
  }
  if (/shout|yell|scream|holler|distract|taunt|feint/.test(t)) {
    /* Attention tricks work — twice. After that the opponent is
     * watching your hands, not your mouth, and the trick is spent
     * for this fight. (Unlimited, this was an infinite stun-lock:
     * shout every round and the opponent never acted at all.) */
    if ((opp.distractCount ?? 0) >= 2) return combatReject(`${opp.name} is watching your hands and eyes now, not listening for tricks — you have spent that surprise in this fight. It will not work a third time.`)
    opp.distracted = true
    opp.distractCount = (opp.distractCount ?? 0) + 1
    const isFeint = /feint/.test(t)
    if (isFeint) opp.feintExposed = true
    return takeTurnWithOffer(isFeint
      ? `You feint hard to one side, selling a strike that never comes — ${midName(opp)} bites on it, guard pulled out of line. ${opp.name} is distracted, and your next strike will find the opening the feint made.`
      : `You shout at the top of your lungs — ${midName(opp)} flinches toward the sound, attention torn away from your hands. ${opp.name} is distracted.`)
  }
  if (/throw|toss|hurl|fling/.test(t)) {
    const story = [/scarf/, /portrait/, /debt marker/, /notebook/, /sealed letter/, /fragment/, /tablet/, /field note/].find(pattern => pattern.test(t))
    if (story) return combatReject('Not that — it matters too much to throw away, even mid-fight.')
    if (/heavy branch/.test(t)) return combatReject('The heavy branch is a swinging weapon — too heavy and awkward to throw true. Strike with it instead.')
    let item: string | null = null
    let isBlade = false
    if (/knife|dagger|sword|blade/.test(t)) {
      item = s.player.inventory.find(carried => /knife|dagger|sword/.test(carried)) ?? null
      if (!item) return combatReject('You have no blade to throw.')
      isBlade = true
    } else {
      const throwables = ['smooth stone', 'sturdy stick', 'pinecone']
      const named = s.player.inventory.find(carried => t.includes(carried) || t.includes(carried.split(' ').pop()!))
      if (named && !throwables.includes(named)) return combatReject(`The ${named} isn't a weapon — throwing it away mid-fight just loses it. A pocketed stone or stick is what you want.`)
      item = throwables.find(carried => s.player.inventory.includes(carried) && (t.includes(carried) || t.includes(carried.split(' ').pop()!)))
        ?? throwables.find(carried => s.player.inventory.includes(carried)) ?? null
      if (!item) return combatReject(`You have nothing throwable in hand — no pocketed stone or stick. Stooping for a loose one would leave you open, and ${midName(opp)} is not going to wait.`)
    }
    if (dist > THROW_RANGE) return combatReject(`Too far to throw — ${midName(opp)} is about ${paces} paces off, beyond a good throwing arm. Close in first.`)
    s.player.inventory = s.player.inventory.filter(carried => carried !== item)
    if (isBlade) combat.thrownWeapon = item
    const damage = (isBlade ? 2 : 1) + (combat.playerHighGround ? 1 : 0)
    opp.health -= damage
    combat.playerDamageDealt += damage
    if (!isBlade) opp.staggered = true
    const base = `You hurl the ${item} — it strikes true (${damage} damage${combat.playerHighGround ? ', gravity helping' : ''}).`
    if (opp.health <= 0) { const end = endCombat(s, 'killed'); return takeTurnWithOffer(`${base} ${opp.name} goes down and does not get up. ${end.text}`) }
    return takeTurnWithOffer(isBlade ? `${base} Your weapon is out of reach now — you fight bare-handed until this ends.` : `${base} ${opp.name} staggers, thrown off-balance.`)
  }
  if (/climb down|get down|come down/.test(t)) {
    if (!combat.playerHighGround) return combatReject('You are already on the ground.')
    combat.playerHighGround = false
    combat.playerMoved = true
    return takeTurnWithOffer('You climb back down to level ground, eyes on the fight the whole way.')
  }
  if (/climb|scramble|clamber/.test(t)) {
    if (s.scene === 'lower-passage' || s.scene === 'deep-chamber') return combatReject('There is nothing here you can climb — the passage walls are sheer, slick crystal and stone.')
    if (combat.playerHighGround) return combatReject('You are already as high as this ground offers.')
    combat.playerHighGround = true
    return takeTurnWithOffer(s.scene === 'quarry' ? 'You scramble up a broken pillar and brace yourself above the pit floor. From here their blows will lose force, and anything you throw will fall hard — but you cannot strike from up here.' : 'You haul yourself into the lowest strong branches of a pine. From here their blows will lose force, and anything you throw will fall hard — but you cannot strike from up here.')
  }
  if (/shove|grapple|tackle|\bpush\b/.test(t)) {
    if (dist > MELEE_RANGE) return combatReject(`Too far to shove — ${midName(opp)} is about ${paces} paces off. A shove needs your shoulder in them: close the distance first.`)
    if (opp.rooted) return takeTurnWithOffer(`You throw your shoulder into ${midName(opp)} with everything you have — and accomplish nothing at all. Its roots go deeper than your weight. It does not move.`)
    const opening = opp.staggered || opp.distracted || opp.offBalance
    const dx = opp.x - s.player.x, dz = opp.z - s.player.z, d = Math.hypot(dx, dz) || 1
    opp.x = Number(Math.max(-8.5, Math.min(8.5, opp.x + (dx / d) * COMBAT_STRIDE)).toFixed(2))
    opp.z = Number(Math.max(-12, Math.min(8, opp.z + (dz / d) * COMBAT_STRIDE)).toFixed(2))
    let shoveText = opp.kind === 'beast'
      ? `You drive your shoulder into ${midName(opp)} and shove it back, scrambling — it is now about ${pacesBetween(s, opp)} paces off.`
      : `You drive your shoulder into ${midName(opp)} and shove them back a full stride — now about ${pacesBetween(s, opp)} paces off.`
    if (opening) {
      opp.prone = true; opp.staggered = false; opp.distracted = false; opp.offBalance = false
      shoveText += opp.kind === 'beast' ? ` Caught off-balance, it goes down in a tangle of legs — prone, and a moment from doing anything but getting up.` : ` Caught off-balance, they go down hard — prone, and a moment from doing anything but getting up.`
    }
    if (s.scene === 'quarry') shoveText += ' Loose gravel skitters away toward the pit edge and settles. Nothing goes over — this time.'
    return takeTurnWithOffer(shoveText)
  }
  if (/retreat|fall back|back away|step back|withdraw|keep (my |your )?distance/.test(t)) {
    const wasHigh = combat.playerHighGround
    combat.playerHighGround = false
    combat.playerMoved = true
    strideAway(s, opp, COMBAT_STRIDE)
    return takeTurnWithOffer(`You ${wasHigh ? 'climb down and ' : ''}give ground, a full stride back — ${midName(opp)} is now about ${pacesBetween(s, opp)} paces off.`)
  }
  if (/close|advance|approach|charge|step (toward|closer|forward|in)|move (toward|closer|in|forward)|walk (toward|closer|up)|get closer|come closer/.test(t)) {
    if (dist <= MELEE_RANGE) return combatReject(`You are already within striking range of ${midName(opp)}.`)
    const next = strideToward(s.player.x, s.player.z, opp.x, opp.z, COMBAT_STRIDE, 0.9)
    s.player.x = next.x
    s.player.z = next.z
    combat.playerMoved = true
    const now = combatDistance(s, opp)
    return takeTurnWithOffer(`You close in — ${midName(opp)} is now about ${pacesBetween(s, opp)} paces off${now <= MELEE_RANGE ? ', inside striking range' : ''}.`)
  }
  if (/attack|stab|slash|strike|\bhit\b|punch|kick|swing|lunge|\bfight\b/.test(t)) {
    if (combat.playerHighGround) return combatReject("You can't strike from up here — throw something, shout, or climb down first.")
    if (dist > MELEE_RANGE) return combatReject(`Too far to strike — ${midName(opp)} is about ${paces} paces off. Close the distance first — Close the Distance is in the Position box.`)
    const strike = applyPlayerStrike(s, opp)
    return takeTurnWithOffer(strike.text)
  }
  if (/use|operate|repair|unlock|\bopen\b/.test(t)) return combatReject('No time for that mid-fight. Win it, talk it down, or run.')
  if (/rest|sleep|camp/.test(t)) return combatReject('You cannot rest in the middle of a fight.')
  return combatReject("I couldn't work out a combat action from that. In a fight you can: strike, throw, close, retreat, defend, observe, shout, negotiate, use an item, or flee — one action, then they move.")
}

/** Resolves exactly one action: the combat router, the same-scene
 * auto-approach, and the core resolver. Compound handling lives in
 * resolveScenario, which calls this once per step. */
function resolveSingle(raw: string, current: GameState): Resolution {
  // Combat owns resolution while a fight is live: no exploration
  // auto-approach, and movement is a tactical choice per turn.
  if (current.combat) return resolveScenarioCore(raw, current)
  const intent = interpretPlayerIntent(normalizeCommonCommandPhrases(raw.trim()), getIntentWorldEntities(current))
  const entityId = intent.entityId
  const radius = entityId ? INTERACTION_RADIUS[entityId] : undefined
  const scenes = entityId ? ENTITY_SCENES[entityId] : undefined
  if (entityId && radius !== undefined && scenes?.includes(current.scene) &&
      ['interact', 'inspect', 'give', 'take', 'use'].includes(intent.action)) {
    const entity = getIntentWorldEntities(current).find(candidate => candidate.id === entityId)
    if (entity) {
      const distance = Math.hypot(entity.x - current.player.x, entity.z - current.player.z)
      if (distance > radius && distance <= AUTO_APPROACH_RANGE) {
        const moved = structuredClone(current)
        if (movePlayerToward(moved, entity.x, entity.z, Math.max(0.5, radius - 0.5))) {
          const result = resolveScenarioCore(raw, moved)
          return { ...result, message: `You make your way over to ${entity.name}. ${result.message}` }
        }
      }
    }
  }
  return resolveScenarioCore(raw, current)
}

/** Verbs that can head the second step of a compound sentence. The
 * list is deliberately broader than the intent parser's actions —
 * "descend", "throw", and "enter" head real second steps without
 * being intent actions of their own. */
const COMPOUND_VERB = /\b(walk|move|run|sneak|approach|head|go|come|follow|talk|speak|ask|tell|greet|question|inspect|examine|investigate|study|look|observe|search|read|listen|take|grab|collect|give|hand|return|use|operate|repair|fix|turn|pull|push|open|unlock|insert|attack|strike|fight|defend|cast|heal|mend|travel|leave|descend|enter|throw|climb|shout|eat|drink|sit|wave|point|knock|whisper|threaten|apologize|offer|help)\b/i
/** Splits "do X and do Y" at the first conjunction. Returns null when
 * there is no conjunction, when either side is empty, or when the
 * second side doesn't start with (or contain) a real action verb —
 * so "Mara and Derren", "bread and water", and object lists never
 * split. At most two steps are ever produced: everything after the
 * first "and" is the second step, whole. */
const splitCompound = (raw: string): [string, string] | null => {
  const match = /\s+and\s+/i.exec(raw)
  if (!match) return null
  const first = raw.slice(0, match.index).trim()
  const second = raw.slice(match.index + match[0].length).trim()
  if (!first || !second || !COMPOUND_VERB.test(second)) return null
  return [first, second]
}

/** Whole-input yes/no answers to a pending offer. Deliberately
 * whole-input: "yes, and then take the scarf" is a new command, not
 * a confirmation, and falls through to normal processing. */
const YES_REPLY = /^(?:yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please|yes please)$/
const NO_REPLY = /^(?:no|nope|nah|cancel|never mind|don't|do not|stop)$/

function resolveScenarioBase(raw: string, current: GameState): Resolution {
  const text = raw.trim()
  // In combat a compound still resolves ONE action — the first — and
  // the outcome text says why the rest went unacted.
  if (current.combat) {
    const result = resolveScenarioCore(text, current)
    if (result.accepted && splitCompound(text)) {
      return { ...result, message: `${result.message} The rest goes unacted — a fight doesn't wait while you line up a second move. One action at a time.` }
    }
    return result
  }
  /* Pending offers and picks live for exactly one input. A yes
   * re-resolves the offered command against the current world (so
   * it still has to be legal — nothing is rubber-stamped), a no
   * declines it in-fiction, a pick reply is matched against the
   * list that was offered, and anything else clears the pending
   * state and is then processed as the command it actually is. */
  let start: GameState = current
  const reply = correctCommonTypos(normalizeCommonCommandPhrases(text.toLowerCase())).replace(/[.!]+$/, '').trim()
  if (current.pendingAction) {
    const pending = current.pendingAction
    if (YES_REPLY.test(reply)) {
      const cleared = structuredClone(current)
      cleared.pendingAction = null
      return resolveScenario(pending.command, cleared)
    }
    if (NO_REPLY.test(reply)) {
      const cleared = structuredClone(current)
      cleared.pendingAction = null
      return { accepted: true, message: `You decide against ${pending.label}, and let the moment pass.`, prompt: 'What do you do?', state: cleared }
    }
    start = structuredClone(current)
    start.pendingAction = null
  } else if (current.pendingInvestigate && current.pendingInvestigate.length > 0) {
    const offered = INVESTIGABLES.filter(entry => current.pendingInvestigate!.includes(entry.id) && entry.scenes.includes(current.scene))
    /* A reply headed by an approach verb is a command, not a pick:
     * the pick matcher tests each entry's keyword pattern against
     * the whole reply, so "approach the scratched writing" would
     * match the writing's pattern and be swallowed as a pick —
     * dead-ending the very approach the picker offered beside the
     * out-of-range pick. Approach-headed replies clear the pending
     * list and process as the commands they are. */
    const pick = offered.length > 0 && !/^(?:approach|walk|move|head|go|step|come)\b/.test(reply) ? matchInvestigatePick(reply, offered) : null
    if (pick) {
      const cleared = structuredClone(current)
      cleared.pendingInvestigate = null
      return resolveScenario(`investigate ${pick.name}`, cleared)
    }
    start = structuredClone(current)
    start.pendingInvestigate = null
    if (NO_REPLY.test(reply)) {
      return { accepted: true, message: 'You let your eyes move on. Whatever is here will keep until you choose to look closer.', prompt: 'What do you do?', state: start }
    }
  }
  /* Investigate-once: an investigate-family command aimed at a
   * catalogued thing that has already been investigated gets the
   * recall answer instead of the original text. A first-time one
   * runs through the normal resolver unchanged, and is recorded
   * only when it actually lands — a too-far rejection marks
   * nothing. */
  const target = splitCompound(text) ? null : matchInvestigateCommand(reply, start)
  if (target) {
    if (investigatedIds(start).includes(target.id)) {
      return { accepted: true, message: `You've already investigated ${target.name}. ${target.recall}`, prompt: 'What do you do?', state: structuredClone(start) }
    }
    const result = resolveSingle(text, start)
    if (result.accepted && !investigatedIds(result.state).includes(target.id)) {
      result.state.investigated = [...investigatedIds(result.state), target.id]
    }
    return result
  }
  const compound = splitCompound(text)
  if (compound) {
    const [firstText, secondText] = compound
    const firstIntent = interpretPlayerIntent(firstText, getIntentWorldEntities(start))
    // Single-action idioms stay single: "wait and listen" and its kin
    // (a rest-family first step) already resolve as one action with
    // one clock cost, and splitting them would double-charge time.
    if (firstIntent.action !== 'unknown' && firstIntent.action !== 'rest') {
      const first = resolveSingle(firstText, start)
      // Step 1 failed: step 2 is never attempted, and step 1's own
      // rejection — which names the blocker — is the whole answer.
      if (!first.accepted) return first
      const second = resolveSingle(secondText, first.state)
      return {
        accepted: true,
        message: `${first.message} ${second.message}`,
        prompt: second.accepted ? second.prompt : first.prompt,
        state: second.state,
      }
    }
  }
  return resolveSingle(text, start)
}


/* ---------- THE WORLD TALKS BACK ----------
 * Interruptions, memory asides, and fast consequences, applied as
 * a post-pass over every resolution. The base resolver answers the
 * player's action; this pass lets the world answer back — an NPC
 * seeking the player out, a dog that has started following, the
 * narrator-stone noticing what you did. Everything keys off real
 * flags and the eventState ledger; each beat fires once; nothing
 * interrupts combat, overrides a question the game itself is
 * asking, or escalates on a timer. The mystery stays exactly
 * where the player left it. */
const MARA_REQUEST_COMMAND = "take up Mara's request"
const DERREN_ASK_COMMAND = "show Derren the tablet"
const SURFACE_SCENES = ["clearing", "road"]
const evGet = (s: GameState, key: string): number => s.eventState?.[key] ?? 0
const evSet = (s: GameState, key: string, value: number) => { s.eventState = { ...(s.eventState ?? {}), [key]: value } }

function postProcessWorld(raw: string, current: GameState, result: Resolution): Resolution {
  if (!result.accepted) return result
  const s = result.state
  /* THE OPENING BEAT completes the moment its three verbs are
   * taught — or the moment the player leaves the clearing any
   * other way. The beat can never trap the player behind it: the
   * escape hatch is a scene change out of the clearing, whatever
   * command caused it. */
  if (!s.flags.includes('opening_done')) {
    if (['opening_talked_bramble', 'opening_looked_road', 'opening_walked_road'].every(f => s.flags.includes(f))) add(s, 'opening_done')
    else if (current.scene === 'clearing' && s.scene !== 'clearing') add(s, 'opening_done')
  }
  const reply = correctCommonTypos(normalizeCommonCommandPhrases(raw.trim().toLowerCase())).replace(/[.!]+$/, '').trim()
  /* A refusal is an answer, and answers have consequences. The base
   * resolver's "no" is generic; the world is not. */
  if (current.pendingAction?.command === MARA_REQUEST_COMMAND && NO_REPLY.test(reply)) {
    if (s.flags.includes("mara_request_pending")) {
      s.flags = s.flags.filter(f => f !== "mara_request_pending")
      add(s, "mara_refused_request")
      recordWorldEvent(s, "You turned down Mara's request. She will go to the milestone herself.")
    }
    return { ...result, message: `${result.message} Mara looks at you for a moment — not angry, which is worse. “Right,” she says. “Course. It's only my brother.” She turns back to the road. “I'll go myself, then. Tomorrow. It isn't far. Nothing's ever far, when you're the one not going.”` }
  }
  if (current.pendingAction?.command === DERREN_ASK_COMMAND && NO_REPLY.test(reply)) {
    if (s.flags.includes("derren_confrontation_pending")) {
      s.flags = s.flags.filter(f => f !== "derren_confrontation_pending")
      add(s, "derren_confronted"); add(s, "derren_confronted_refused")
      const note = changeFactionStanding(s, "quarry-keepers", -1, "word travels: you had something to hide from the keeper")
      if (s.flags.includes("winch_repaired")) { s.flags = s.flags.filter(f => f !== "winch_repaired"); add(s, "derren_rejammed") }
      recordWorldEvent(s, "You refused Derren an answer. He went back down to his quarry — and to his winch.")
      return { ...result, message: withStandingNote(`${result.message} Derren looks at your empty hands, then at your face, and something in his closes like a gate. “Right,” he says. “Nothing to show me. Then hear this: that winch was turning free this morning. It won't be, by the time you're next down my quarry. A keeper keeps. That's the whole of the job.” He walks back toward the ridge without hurrying, the way men walk when they're deciding things.`, note) }
    }
    return result
  }
  /* Track honest encounters with the stray: every fight that
   * starts with it is one more entry in its ledger of you. */
  if (!current.combat && s.combat?.opponents[0]?.id === "road-dog") evSet(s, "dogEncounters", evGet(s, "dogEncounters") + 1)
  if (s.combat || s.pendingAction || (s.pendingInvestigate && s.pendingInvestigate.length > 0)) return result
  if (current.pendingAction || (current.pendingInvestigate && current.pendingInvestigate.length > 0)) return result

  const sceneChanged = current.scene !== s.scene
  const restedOrWaited = /rest|sleep|wait|sit down/.test(reply)
  const shackToggled = current.flags.includes("inside_shack") !== s.flags.includes("inside_shack")
  const onSurface = SURFACE_SCENES.includes(s.scene)
  let extra = ""

  /* The stray dog begins shadowing you. Its trigger history is the
   * engine's own record: you fed it, you fought and neither of you
   * finished it (it fled, or you did), or it has fought you twice. */
  const stray = (s.creatures ?? []).find(c => c.id === "road-dog")
  if (stray?.alive && !s.flags.includes("road_dog_shadowing") && ["clearing", "road", "quarry"].includes(s.scene) &&
      (s.flags.includes("fed_road_dog") || s.flags.includes("road_dog_fled") || s.flags.includes("fled_from_road-dog") || evGet(s, "dogEncounters") >= 2)) {
    add(s, "road_dog_shadowing")
    addJournal(s, { id: "discovery-stray-shadow", category: "discovery", title: "THE STRAY KEEPS ITS DISTANCE", text: "The stray dog from the track has begun following you — forty paces off, at the tree line, never closer. It has decided something about you. It has not said what.", status: "open" })
    recordWorldEvent(s, "The stray dog has begun shadowing you, keeping its distance.")
    extra += " And then — there, at the tree line. The stray dog from the track. Forty paces off, sitting in the open where it can be seen, watching you with the patience of a debt collector. It followed you here. It is not hiding, and it is not leaving."
  }
  /* Derren comes up from the quarry looking for you — if you took
   * the tablet from below. He meets you on the surface, where he
   * can see your hands. */
  if (!extra && onSurface && s.flags.includes("found_ancient_tablet") && !s.flags.includes("derren_confronted") && !s.flags.includes("derren_confrontation_pending") && (sceneChanged || restedOrWaited)) {
    add(s, "derren_confrontation_pending")
    s.pendingAction = { command: DERREN_ASK_COMMAND, label: "answering Derren" }
    recordWorldEvent(s, "Derren Holt came up from the quarry looking for you.")
    extra += " Boots on the track — coming fast, then slowing, the way men slow when they've rehearsed a speech and reached the part with the audience. Derren Holt. Out of his quarry, which he swore he'd never leave unwatched, with deep dust on his own boots that he has not brushed off. “I went down,” he says, before you can speak. “Noted for the record: I went down, which I said I wouldn't, because the altar's empty and the door was standing open and someone had to know.” His eyes go to your pack. “You took something from below. Show me what it was — or don't, and we'll both learn what that's worth.”"
    return { ...result, state: s, message: `${result.message}${extra}`, prompt: "Derren is waiting. Do you show him the tablet?" }
  }
  /* Mara seeks you out — once she has reason to think you'll act:
   * you helped her, returned the scarf, know about Tomas, or the
   * road speaks well of you. She comes to where you are. */
  const maraFoothold = s.flags.includes("mara_helped") || s.flags.includes("returned_scarf") || s.flags.includes("mara_brother_lead") || standingOf(s, "roadfolk") >= 1
  if (!extra && onSurface && maraFoothold && !s.npcs.find(n => n.id === "mara-venn")?.gone && !s.flags.includes("event_mara_request") && !s.flags.includes("mara_request_pending") && (sceneChanged || restedOrWaited || shackToggled) && !/mara|traveler/.test(reply)) {
    add(s, "event_mara_request"); add(s, "mara_request_pending")
    evSet(s, "maraRequestDay", s.day)
    s.pendingAction = { command: MARA_REQUEST_COMMAND, label: "taking up Mara's request" }
    recordWorldEvent(s, "Mara sought you out with a request of her own.")
    extra += " Mara is coming up the track toward you — not at her post, not waiting to be found. Seeking. Her lantern swings with the hurry of it. “There you are. I've been watching the road both ways, which is a talent.” She stops in front of you, breath short. “I need something looked at that I can't look at myself — not because it's far. Because if his mark's there I'll fall apart, and if it isn't I will too, and I'd rather a witness with a spine.” She swallows. “The milestone, east of here. Tomas used to carve his initials where the road turned. Will you check it for me?”"
    return { ...result, state: s, message: `${result.message}${extra}`, prompt: "Mara is asking. Do you take up her request?" }
  }
  /* Refuse Mara, and she goes herself: the next day she is back at
   * her post, limping, and the milestone ground has been dug
   * through by her hands, not yours. */
  if (!extra && onSurface && s.flags.includes("mara_refused_request") && !s.flags.includes("mara_return_seen") && !s.npcs.find(n => n.id === "mara-venn")?.gone && s.day > evGet(s, "maraRequestDay")) {
    add(s, "mara_return_seen"); add(s, "mara_went_alone")
    recordWorldEvent(s, "Mara went to the milestone herself, and came back limping.")
    extra += s.flags.includes("cache_looted")
      ? " Mara is back at her post — and moving like it costs her. There's a bandage around one hand, self-tied and badly. “Milestone's dug through,” she says, before you ask. “Fresh hole, empty. Someone got there first.” Her eyes stay on yours a moment too long. “Wasn't me, before you wonder. I just got to admire the work.”"
      : " Mara is back at her post — and moving like it costs her. There's a bandage around one hand, self-tied and badly, and mud to her elbows. “Went myself,” she says, before you ask. “Found his initials. Found the keepers' cache too — what's left of it's in my pack, which is more than your help amounted to.” She says it flatly, inventorying. “I keep my own requests from now on.”"
  }
  /* While the stray shadows you, arriving somewhere new means
   * finding it already there — once per scene per day. */
  if (!extra && s.flags.includes("road_dog_shadowing") && sceneChanged && ["clearing", "road", "quarry"].includes(s.scene) && evGet(s, `shadow_${s.scene}`) !== s.day) {
    evSet(s, `shadow_${s.scene}`, s.day)
    extra += s.day % 2 === 0
      ? " The stray dog is already here — at the edge of things, in the open, sitting. It watches you arrive the way landlords watch rent come due."
      : " Forty paces off, at the tree line: the stray dog, keeping the distance it chose. It followed you between places like a rumor with legs."
  }
  /* The pathless motivation lands its joke: the road notices a
   * reason forming whether you meant one or not. */
  if (!extra && s.player.motivation === "Find my own path" && !s.flags.includes("path_payoff") && (s.flags.includes("entered_deep_chamber") || s.flags.includes("returned_scarf") || s.flags.includes("found_ancient_tablet"))) {
    add(s, "path_payoff")
    setJournalStatus(s, "lead-motivation-path", "resolved")
    addJournal(s, { id: "discovery-a-path", category: "discovery", title: "A PATH, APPARENTLY", text: "You came with no reason worth the name. Somewhere between the clearing and the deep places, one grew anyway — the way paths do: by being walked. The road has noticed, even if you haven't.", status: "open" })
    recordWorldEvent(s, "The road has decided what to do with you: it gave you a path.")
    extra += " The stone face in the narration of your life clears its throat. You came here with no reason — no one lost, nothing owed, nothing fled. And yet: here you are, deep in the world's business, carrying its glass and its gossip. A path is just a reason that grew while you were walking. Yours has. The road has noticed, even if you haven't."
  }
  /* The narrator-stone remarks on deeds — once each, in the places
   * where the deed still hangs in the air. */
  if (!extra) {
    const asides: Array<{ flag: string; deed: string; scenes: string[]; text: string }> = [
      { flag: "aside_boar", deed: "track_boar_dead", scenes: ["clearing", "road"], text: " The track east feels wider without the boar on it. You walk it like you own it now. You don't — but the stone face has noticed you walk it that way, and is keeping the observation where it keeps the others." },
      { flag: "aside_below", deed: "entered_lower_passage", scenes: ["quarry", "clearing"], text: " You carry the smell of the deep out of the quarry with you — cold stone, old orange. The surface world smells of pine and rain and seems, by comparison, almost honest about what it is." },
      { flag: "aside_door", deed: "stone_door_open", scenes: ["lower-passage", "quarry", "clearing"], text: " Somewhere below, a stone door stands open that was shut for longer than this road has had a name. Doors remember being opened. So does whatever counted on them staying shut." },
      { flag: "aside_scarf", deed: "returned_scarf", scenes: ["clearing", "road"], text: " A blue scarf changed hands, and the road is measurably less sad for it — a small unit of grief, carried to the right address at last. The stone face approves. It does not say so. Approval is not its department; noticing is." },
    ]
    for (const aside of asides) {
      if (s.flags.includes(aside.deed) && !s.flags.includes(aside.flag) && aside.scenes.includes(s.scene)) {
        add(s, aside.flag)
        extra += aside.text
        break
      }
    }
  }
  /* Dawn's departure, announced once, on the next clean resolve:
   * the event log already carries it; the narration says it too,
   * the first time the world has a quiet moment to. The flag is
   * consumed here so the line can never repeat — and the announce
   * rides the extra slot, so it never shouts over an event that
   * owns the moment. */
  if (!extra && s.flags.includes('mara_left_unannounced')) {
    s.flags = s.flags.filter(f => f !== 'mara_left_unannounced')
    extra += " Dawn came, and Mara Venn was gone from the road — no note, no goodbye, only the cold ground where her lantern used to burn."
  }
  return extra ? { ...result, state: s, message: `${result.message}${extra}` } : result
}

export function resolveScenario(raw: string, current: GameState): Resolution {
  return postProcessWorld(raw, current, resolveScenarioBase(raw, current))
}

export function advanceWorldTime(state: GameState, minutes: number): GameState {
  const next = structuredClone(state)
  const elapsed = Math.max(0, Math.floor(minutes))
  const startMinutes = next.minutesElapsed
  const endMinutes = startMinutes + elapsed

  const clockAt = (totalMinutes: number) => {
    const minuteOfDay = totalMinutes % 1440
    const hours = Math.floor(minuteOfDay / 60).toString().padStart(2, '0')
    const mins = (minuteOfDay % 60).toString().padStart(2, '0')
    return { day: Math.floor(totalMinutes / 1440) + 1, time: `${hours}:${mins}`, hour: Math.floor(minuteOfDay / 60) }
  }

  const applySchedules = (hour: number, advanceNeeds = false, minuteOfDay?: number) => {
    next.npcs = (next.npcs ?? []).map(npc => {
      /* Gone is gone: a departed NPC keeps no schedule — no post to
       * walk to, no activity to resume. The dawn departure relies
       * on this: without it the next schedule turn would walk Mara
       * straight back onto the road she left. */
      if (npc.gone) return npc
      const scheduled = npc.schedule?.find(entry => hour >= entry.startHour && hour < entry.endHour)
      if (!scheduled) return npc

      const energy = npc.needs?.energy ?? 100
      const restEntry = npc.schedule?.find(entry => entry.resting)
      const shouldRecover = Boolean(npc.needs && energy <= 18 && !scheduled.resting && restEntry)
      const chosen = shouldRecover && restEntry ? restEntry : scheduled
      const updatedEnergy = npc.needs
        ? Math.max(0, Math.min(100, energy + (advanceNeeds ? (chosen.resting ? 14 : -4) : 0)))
        : undefined
      const goalProgress = npc.goalProgress === undefined
        ? undefined
        : Math.max(0, Math.min(100, npc.goalProgress + (advanceNeeds && chosen.goalAligned ? 1 : 0)))

      /* THE JOURNEY BETWEEN POSTS: a schedule change used to teleport
       * the NPC — the engine snapped them to the new post the minute
       * the block turned, and the world read as a diorama being
       * rearranged. Now the first JOURNEY_MINUTES of a block are the
       * walk itself: the position is a deterministic function of the
       * clock (previous block's post → this block's post, eased), so
       * the engine's own truth moves over time, identically on every
       * load, and the renderer just draws where the walk has got to.
       * Resting blocks are not journeys (you do not walk to sleep in
       * the telling, you are simply there when the hour turns), and
       * the needs-driven recovery detour keeps its old snap. */
      let x = chosen.x, z = chosen.z
      if (minuteOfDay !== undefined && !chosen.resting && !shouldRecover) {
        const prevHour = (hour + 23) % 24
        const prev = npc.schedule?.find(entry => prevHour >= entry.startHour && prevHour < entry.endHour)
        const into = minuteOfDay - chosen.startHour * 60
        /* a journey pauses for company: if the player is standing
           with the NPC, the NPC stays with the player — nobody
           walks out of their own conversation. The walk resumes
           when the player moves off (the renderer glides the
           remainder, so the resumption is a stroll, not a snap). */
        const playerNear = Math.hypot(next.player.x - npc.x, next.player.z - npc.z) <= 3.0
        if (playerNear) { x = npc.x; z = npc.z }
        else if (prev && (prev.x !== chosen.x || prev.z !== chosen.z) && into >= 0 && into < JOURNEY_MINUTES) {
          const t = into / JOURNEY_MINUTES
          const ease = t * t * (3 - 2 * t)
          x = Number((prev.x + (chosen.x - prev.x) * ease).toFixed(2))
          z = Number((prev.z + (chosen.z - prev.z) * ease).toFixed(2))
        }
      }

      return {
        ...npc,
        activity: chosen.activity,
        x,
        z,
        ...(npc.needs ? { needs: { ...npc.needs, energy: updatedEnergy ?? energy } } : {}),
        ...(goalProgress === undefined ? {} : { goalProgress }),
      }
    })
  }

  // Simulate every crossed hour so long rests and offline catch-up preserve
  // the events that happened along the way, not just the final NPC schedule.
  for (let hourMark = Math.floor(startMinutes / 60) + 1; hourMark <= Math.floor(endMinutes / 60); hourMark++) {
    const stamp = clockAt(hourMark * 60)
    const before = new Map((next.npcs ?? []).map(npc => [npc.id, npc.activity]))
    applySchedules(stamp.hour, true)
    for (const npc of next.npcs) {
      if (before.get(npc.id) !== npc.activity) {
        next.events.unshift({
          id: `${hourMark * 60}-${npc.id}`,
          day: stamp.day,
          time: stamp.time,
          description: `${npc.name} is now ${npc.activity}.`,
        })
      }
    }
    if (stamp.time === '00:00') {
      next.events.unshift({
        id: `${hourMark * 60}-new-day`,
        day: stamp.day,
        time: stamp.time,
        description: `Day ${stamp.day} begins. The world has moved on while you were away.`,
      })
    }
    /* THE SOFT DEADLINE (Stage 1): at dawn of day 2 Mara leaves
     * unless she trusts the player — any single kind act (help,
     * scarf, note, milestone, apology) is enough, and simply
     * meeting her grants +1. The deadline fires only on crossing
     * 06:00 of day 2, never on a save loaded past it: a player who
     * never got the telegraphs must not lose her unseen. This is a
     * character departure, not mystery escalation — the mystery
     * does not move. */
    if (stamp.day === 2 && stamp.time === '06:00') {
      const mara = next.npcs.find(n => n.id === 'mara-venn')
      if (mara && mara.alive !== false && !mara.gone && !next.flags.includes('mara_left_at_dawn') && !next.flags.includes('mara_stayed')) {
        if (mara.trust >= 1) {
          add(next, 'mara_stayed')
          const lead = next.journal.find(e => e.id === 'lead-mara-deadline')
          if (lead) { lead.status = 'resolved'; lead.text = 'Mara stayed. Dawn came and she was still watching the road.' }
          next.events.unshift({ id: `${hourMark * 60}-mara-stayed`, day: stamp.day, time: stamp.time, description: 'Dawn came, and Mara was still watching the road.' })
        } else {
          add(next, 'mara_left_at_dawn')
          add(next, 'mara_left_unannounced')
          mara.gone = true
          mara.activity = 'gone from the road'
          mara.x = 40; mara.z = -40
          const lead = next.journal.find(e => e.id === 'lead-mara-deadline')
          if (lead) { lead.status = 'resolved'; lead.text = 'Mara left at dawn of day 2. She waited for a reason to stay, and none came.' }
          if (!next.journal.some(e => e.id === 'lead-mara-gone')) next.journal.push({ id: 'lead-mara-gone', category: 'lead', title: 'MARA IS GONE', text: 'Mara Venn left at dawn of day 2, and the road is colder for it. She waited for a reason to stay, and none came.', day: stamp.day, time: stamp.time, status: 'resolved' })
          next.events.unshift({ id: `${hourMark * 60}-mara-left`, day: stamp.day, time: stamp.time, description: 'Dawn came, and Mara Venn was gone from the road.' })
        }
      }
    }
    next.events = next.events.slice(0, 12)
  }

  /* THE EARLY PULSE (~18:30, day 1): an orange light flares over
   * the quarry ridge and dies — a distant flash, not the study.
   * Guarded by quarry_light_flared, so it fires once; it must NOT
   * set studied_quarry_light, which grants the fragment. The App
   * plays the one-shot and the scene flashes when the flag appears. */
  if (!next.flags.includes('quarry_light_flared') && startMinutes < 1110 && endMinutes >= 1110) {
    add(next, 'quarry_light_flared')
    const flareEvent = { id: '1110-quarry-light', day: 1, time: '18:30', description: 'An orange light flares over the quarry ridge, then dies.' }
    /* The flare is news when it just happened — but a long advance
     * (a rest, an offline catch-up) may have crossed later hours
     * already, and the log reads newest-first: insert the flare in
     * time order rather than shoving a day-1 event onto the top of
     * a day-5 log. */
    const absMinutes = (e: { day: number; time: string }) => (e.day - 1) * 1440 + Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3, 5))
    const at = next.events.findIndex(e => absMinutes(e) < 1110)
    if (at === -1) next.events.push(flareEvent)
    else next.events.splice(at, 0, flareEvent)
    next.events = next.events.slice(0, 12)
  }

  next.minutesElapsed = endMinutes
  const finalClock = clockAt(endMinutes)
  next.day = finalClock.day
  next.time = finalClock.time
  applySchedules(finalClock.hour, false, endMinutes % 1440)

  /* AMBIENT BARKS — the world audibly lives while time passes: every
   * three quarters of an hour or so, someone in the player's scene
   * does something small and human, and the event log notes it. Pure
   * flavour — no interactables, no facts, nothing the player must
   * answer — and it never lands while a fight or a question owns the
   * player's attention. The cadence lives in eventState so it is the
   * same on every load: the first advance only arms the timer, so a
   * bark can never ambush the opening minutes or a test's first step. */
  const barkAt = typeof next.eventState?.ambient_bark_at === 'number' ? next.eventState.ambient_bark_at : undefined
  if (barkAt === undefined) {
    next.eventState = { ...next.eventState, ambient_bark_at: startMinutes }
  } else if (!next.combat && !next.pendingAction && !next.pendingInvestigate && endMinutes - barkAt >= AMBIENT_BARK_EVERY) {
    const present = (next.npcs ?? []).filter(npc => npc.alive !== false && !npc.gone && (NPC_SCENES[npc.id] ?? []).includes(next.scene) && !/sleeping|resting/i.test(npc.activity))
    const options: string[] = []
    for (const npc of present) options.push(...(AMBIENT_BARKS[npc.id] ?? []))
    if (!options.length) options.push(...AMBIENT_BARKS._env)
    const description = options[Math.floor(endMinutes / AMBIENT_BARK_EVERY) % options.length]
    next.events.unshift({ id: `${endMinutes}-ambient`, day: finalClock.day, time: finalClock.time, description })
    next.events = next.events.slice(0, 12)
    next.eventState = { ...next.eventState, ambient_bark_at: endMinutes }
  }
  return next
}

/** How long (game minutes) an NPC's walk between schedule posts
 * takes at the head of a new block — see the journey in
 * applySchedules. */
export const JOURNEY_MINUTES = 20
/** Game minutes between ambient barks (see advanceWorldTime). */
export const AMBIENT_BARK_EVERY = 45
/** The bark pools: small, in-personality, drawn from who these
 * people already are. `_env` serves the scenes nobody stands in. */
export const AMBIENT_BARKS: Record<string, string[]> = {
  'mara-venn': [
    "Mara trims her lantern wick with her thumbnail, not looking at it — a thing done ten thousand times.",
    "Mara hums two notes of something, thinks better of it, and stops.",
    "Mara checks the road both ways. Then a third time, for whoever she is not expecting.",
  ],
  'derren-holt': [
    "Derren hawks and spits into the pit, professionally, like a man signing his work.",
    "From Derren's post: the slow ring of a hammer being set down, picked up, set down again.",
    "Derren counts the pillars under his breath. Nobody knows why. Least of all Derren.",
  ],
  'old-bramble': [
    "Old Bramble mutters about the road tax of 1843. It has opinions. It has nothing but opinions, and time.",
    "A leaf detaches from Old Bramble and lands like it meant to.",
    "Old Bramble creaks in the wind, holding forth to an audience of grass.",
  ],
  _env: [
    "Somewhere, a stone ticks as it cools.",
    "The wind worries at the grass and moves on, unsatisfied.",
    "A bird crosses high up, on business of its own.",
  ],
}

/** Rebuilds journal entries and rumor records for saves made before those
 * systems existed, using the flags the older build already recorded. */
export function deriveJournalFromFlags(flags: string[], day: number, time: string): { journal: JournalEntry[]; rumors: RumorState[] } {
  const journal: JournalEntry[] = []
  const rumors: RumorState[] = []
  const has = (flag: string) => flags.includes(flag)
  const entry = (id: string, category: JournalCategory, title: string, text: string, status: JournalEntryStatus = 'open') => journal.push({ id, category, title, text, day, time, status })
  const rumor = (id: string, status: RumorStatus = 'open') => {
    const data = RUMOR_CATALOG[id]
    if (data && !rumors.some(existing => existing.id === id)) rumors.push({ ...data, dayHeard: day, status })
    const heard = rumors.find(existing => existing.id === id)
    if (heard) entry(`rumor-${id}`, 'rumor', data.source.toUpperCase(), data.claim, status === 'expired' ? 'resolved' : status)
  }
  if (has('mara_brother_lead')) entry('lead-tomas-venn', 'lead', 'TOMAS VENN', 'Last seen at the old quarry. Look for a blue scarf and strange lights.', has('returned_scarf') ? 'resolved' : 'open')
  if (has('mara_helped')) entry('commitment-mara-venn', 'commitment', 'MARA VENN', 'You offered to help find her missing brother.', has('returned_scarf') ? 'resolved' : 'open')
  if (has('bramble_drag_marks_clue')) rumor('bramble-three-figures')
  if (has('derren_light_clue')) rumor('quarry-lights-storm', has('studied_quarry_light') ? 'confirmed' : 'open')
  if (has('derren_tomas_clue')) entry('lead-lower-passage', 'lead', 'LOWER PASSAGE', 'Derren saw Tomas enter the lower passage. Something heavy sealed it afterward.', has('found_tomas_note') ? 'resolved' : 'open')
  if (has('derren_helped')) entry('commitment-derren-holt', 'commitment', 'DERREN HOLT', 'You offered to help Derren investigate the lower passage.')
  if (has('found_blue_scarf')) entry('lead-tomass-scarf', 'lead', "TOMAS'S SCARF", 'Return the blue scarf to Mara near the eastbound track.', has('returned_scarf') ? 'resolved' : 'open')
  if (has('studied_quarry_light')) entry('discovery-orange-glass', 'discovery', 'ORANGE GLASS', 'A strange light collapsed into a humming orange fragment between the quarry pillars.')
  if (has('found_tomas_note')) entry('discovery-tomass-note', 'discovery', "TOMAS'S NOTE", 'Tomas left a message. He went deeper, following the strange lights. He may still be alive.')
  if (has('found_ancient_tablet')) entry('discovery-ancient-tablet', 'discovery', 'ANCIENT TABLET', 'The tablet maps underground passages extending far beyond the quarry.')
  return { journal, rumors }
}

export function migrateWorldState(saved: Omit<Partial<GameState>, 'player'> & { player?: Partial<GameState['player']> }): GameState {
  const base = createWorld(
    saved.player?.name ?? 'Wanderer',
    saved.player?.background ?? 'Wanderer',
    saved.player?.motivation ?? 'Find my own path',
  )
  const savedNpcs = Array.isArray(saved.npcs) ? saved.npcs : []
  const npcs = base.npcs.map(defaultNpc => {
    const previous = savedNpcs.find(npc => npc.id === defaultNpc.id)
    return previous ? { ...defaultNpc, ...previous, memories: Array.isArray(previous.memories) ? previous.memories : [], factionId: previous.factionId ?? defaultNpc.factionId } : defaultNpc
  })
  for (const previous of savedNpcs) {
    if (!npcs.some(npc => npc.id === previous.id)) npcs.push(previous)
  }
  const savedFactions = Array.isArray(saved.factions) ? saved.factions : []
  const factions = base.factions.map(defaultFaction => {
    const previous = savedFactions.find(faction => faction.id === defaultFaction.id)
    return previous ? { ...defaultFaction, ...previous } : defaultFaction
  })
  for (const previous of savedFactions) {
    if (!factions.some(faction => faction.id === previous.id)) factions.push(previous)
  }
  const savedJournal = Array.isArray(saved.journal) ? saved.journal : null
  const savedRumors = Array.isArray(saved.rumors) ? saved.rumors : null
  const derived = deriveJournalFromFlags(Array.isArray(saved.flags) ? saved.flags : [], saved.day ?? 1, typeof saved.time === 'string' ? saved.time : '18:00')
  /* The shard changed colour (Jacob's orange overhaul): saves from
   * before it carry the fragment under its old blue name, in the
   * pack and in the journal's discovery entry. Rename both on load
   * so an old save's fragment still fits the door's socket and the
   * journal speaks of the same orange glass the world now shows. */
  const renameShard = (name: string) => name === 'blue glass fragment' ? 'orange glass fragment' : name
  const renameShardEntry = (entry: GameState['journal'][number]) => entry.id === 'discovery-blue-glass'
    ? { ...entry, id: 'discovery-orange-glass', title: 'ORANGE GLASS', text: entry.text.replace('humming blue fragment', 'humming orange fragment') }
    : entry
  return {
    ...base,
    ...saved,
    /* Stage 1: every save becomes chapter 1. A save that already
     * has a chapter keeps it (later chapters are real); a save
     * from before chapters existed starts at 1. */
    chapter: typeof saved.chapter === 'number' && saved.chapter >= 1 ? Math.floor(saved.chapter) : 1,
    /* Stage 1: any save that already exists has already played
     * past the opening — it never gets the 3-tile gate. Fresh
     * starts do not go through migration (start() uses
     * createWorld directly), so the beat still opens for them. */
    flags: (() => {
      const flags = Array.isArray(saved.flags) ? [...saved.flags] : []
      if (!flags.includes('opening_done')) flags.push('opening_done')
      return flags
    })(),
    journal: (() => {
      const entries = (savedJournal ?? derived.journal).map(renameShardEntry)
      /* A pathless character's lead is written at creation; a save
       * from before the thread existed has the motivation but not
       * the entry. Restore it, at the status its flags have earned. */
      if ((saved.player?.motivation ?? 'Find my own path') === 'Find my own path' && !entries.some(entry => entry.id === 'lead-motivation-path')) {
        const flags = Array.isArray(saved.flags) ? saved.flags : []
        entries.push({ id: 'lead-motivation-path', category: 'lead', title: 'NO PATH AT ALL', text: 'You came here with no reason worth the name. No one is waiting, nothing is owed, nothing is lost. The road is deciding what to do with you.', day: saved.day ?? 1, time: typeof saved.time === 'string' ? saved.time : '18:00', status: flags.includes('path_payoff') ? 'resolved' : 'open' })
      }
      /* A save that already met Mara on day 1, before this stage
       * existed, never heard her deadline line (the intro only
       * fires once) — but the deadline still stands, so the LEADS
       * entry is restored from the meeting itself. Day 2+ saves
       * are past the dawn the deadline names; the entry would be a
       * stale promise, so it is not restored for them. */
      if ((saved.day ?? 1) === 1 && Array.isArray(saved.flags) && saved.flags.includes('met_mara') && !entries.some(entry => entry.id === 'lead-mara-deadline') && !saved.flags.includes('mara_left_at_dawn') && !saved.flags.includes('mara_stayed')) {
        const mara = npcs.find(n => n.id === 'mara-venn')
        if (mara && (mara.trust ?? 0) < 1) entries.push({ id: 'lead-mara-deadline', category: 'lead', title: 'MARA LEAVES AT DAWN', text: 'Mara Venn leaves at dawn of day 2 unless she trusts you. Earn it — help her, bring her word of Tomas, return what was his.', day: saved.day ?? 1, time: typeof saved.time === 'string' ? saved.time : '18:00', status: 'open' })
      }
      return entries
    })(),
    rumors: savedRumors ?? derived.rumors,
    player: {
      ...base.player,
      ...saved.player,
      inventory: (Array.isArray(saved.player?.inventory) ? saved.player.inventory : base.player.inventory).map(renameShard),
      x: saved.player?.x ?? 0,
      z: saved.player?.z ?? 3,
    },
    minutesElapsed: saved.minutesElapsed ?? 1080,
    history: Array.isArray(saved.history) ? saved.history : [],
    npcs,
    factions,
    events: Array.isArray(saved.events) ? saved.events : [],
    creatures: (() => {
      /* Merge by id so saves from before a creature existed gain it
       * at full health, while existing creature records (wounds,
       * deaths, fled days) carry over untouched. */
      const savedCreatures = Array.isArray(saved.creatures) ? saved.creatures : []
      const merged = base.creatures.map(def => savedCreatures.find(c => c.id === def.id) ?? def)
      for (const extra of savedCreatures) if (!merged.some(c => c.id === extra.id)) merged.push(extra)
      return merged
    })(),
    combat: (() => {
      const savedCombat = (saved as Partial<GameState>).combat
      return savedCombat && typeof savedCombat === 'object' && typeof savedCombat.round === 'number' && Array.isArray(savedCombat.opponents) && savedCombat.opponents.length > 0 && savedCombat.opponents.every(opp => typeof opp?.health === 'number') && saved.scene === savedCombat.scene ? savedCombat : null
    })(),
    investigated: (() => {
      /* Keep what a current save recorded. For older saves, derive
       * it from the flags those builds already set when the thing
       * was investigated, so pre-system discoveries are not offered
       * back as fresh ones. */
      const recorded = Array.isArray(saved.investigated) ? saved.investigated.filter(id => typeof id === 'string') : []
      const flags = Array.isArray(saved.flags) ? saved.flags : []
      const derivedIds: Array<[string, string]> = [['studied_quarry_light', 'strange-light'], ['found_blue_scarf', 'blue-scarf'], ['found_tomas_note', 'scratched-writing'], ['found_ancient_tablet', 'altar']]
      for (const [flag, id] of derivedIds) if (flags.includes(flag) && !recorded.includes(id)) recorded.push(id)
      return recorded
    })(),
    pendingAction: (() => {
      const pending = saved.pendingAction
      return pending && typeof pending === 'object' && typeof pending.command === 'string' && typeof pending.label === 'string' ? pending : null
    })(),
    pendingInvestigate: Array.isArray(saved.pendingInvestigate) ? saved.pendingInvestigate.filter(id => typeof id === 'string') : null,
  }
}
