// Core data and battle types for Creature Arena. Pure TypeScript, no runtime deps.

import type { DamageTrace } from './damage';

export const TYPES = [
  'Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground',
  'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy',
] as const;
export type TypeName = (typeof TYPES)[number];

export type StatName = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';
export type BaseStats = Record<StatName, number>;
export type BoostStat = 'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'accuracy' | 'evasion';
export const BOOST_STATS: BoostStat[] = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
export type Boosts = Record<BoostStat, number>;

export type StatusName = 'burn' | 'poison' | 'paralysis' | 'sleep' | 'freeze';
export type WeatherName = 'heatwave' | 'downpour' | 'duststorm' | 'frostfall' | 'deepnight' | 'fog';
export type MoveCategory = 'physical' | 'special' | 'status';

/**
 * Move flags, as in the current (Gen IX) games. Sourced from the PokeAPI CSV dump
 * (tools/make-move-flags.ts) plus the `slicing` and `wind` flags that dump does not
 * carry yet (curated from the real Gen IX data). Flags that duplicate a first-class
 * engine field (charge, recharge, protect) are not stored.
 */
export type MoveFlag =
  | 'contact' | 'punch' | 'bite' | 'pulse' | 'slicing' | 'sound' | 'ballistics' | 'powder'
  | 'dance' | 'heal' | 'wind' | 'gravity' | 'defrost' | 'distance' | 'authentic' | 'mental'
  | 'reflectable' | 'snatch' | 'mirror' | 'non-sky-battle';
/** The canonical runtime list (used by the generator, tests and validation). */
export const MOVE_FLAGS: MoveFlag[] = [
  'contact', 'punch', 'bite', 'pulse', 'slicing', 'sound', 'wind', 'ballistics', 'powder',
  'dance', 'heal', 'defrost', 'gravity', 'authentic', 'mental', 'distance', 'non-sky-battle',
  'reflectable', 'snatch', 'mirror',
];
/**
 * opponent      – one opponent (chosen in Doubles; retargets if it faints)
 * allOpponents  – every opponent
 * allAdjacent   – every other active creature, ally included
 * self          – the user
 * ally          – the user's partner (Doubles only)
 * field         – the whole field (weather etc.)
 */
export type MoveTarget = 'opponent' | 'allOpponents' | 'allAdjacent' | 'self' | 'ally' | 'field' | 'userSide' | 'foeSide' | 'userAndAllies';
/** Conditions that cover one whole side of the field for a few turns. */
export type SideCondition = 'reflect' | 'lightScreen' | 'auroraVeil' | 'safeguard' | 'mist' | 'luckyChant' | 'tailwind';
export type TerrainName = 'electric' | 'grassy' | 'misty' | 'psychic';
export type RoomName = 'trickRoom' | 'gravity' | 'wonderRoom' | 'magicRoom';
/** Field effect a move creates (screens, terrain, rooms, Tailwind...). */
export type FieldEffect = SideCondition | `${TerrainName}Terrain` | RoomName | 'mudSport' | 'waterSport';
export type Format = 'singles' | 'doubles';

export type TetherKind = 'lifeline' | 'livewire' | 'snare';

export interface Species {
  id: string;
  name: string;
  types: [TypeName] | [TypeName, TypeName];
  baseStats: BaseStats;
  /** Move ids this creature can learn (at least 10). */
  learnset: string[];
  /** Battle abilities this creature can choose (its real abilities, filtered to implemented ones). */
  abilities: string[];
  /** Weight in kilograms (real data; Heavy/Light Metal modify it). */
  weight?: number;
  description?: string;
  /**
   * PokeAPI gender_rate, attached at dex build time from shared/src/data/genders.ts:
   * -1 genderless, 0 male-only, 8 female-only, 1..7 both genders (the female chance in eighths).
   */
  genderRate?: number;
  /** The stat-split gender formes ({m,f} dex ids; see GENDER_FORMES). A member's gender SELECTS
   *  the forme — stats, abilities and sprite follow. Cosmetic gender differences are not formes. */
  genderFormes?: { m: string; f: string };
  /** Arcana (custom): the creature cycles shells on switching out (see data/arcana.ts). */
  shells?: boolean;
  /** Custom (non-official) content. */
  custom?: boolean;
}

/** A creature's gender as shown by the official ♂/♀ symbol. A member without one plays as
 *  genderless (old teams and genderless species — gender-dependent mechanics never apply). */
export type Gender = 'M' | 'F';

export interface MoveData {
  id: string;
  name: string;
  type: TypeName;
  category: MoveCategory;
  /** 0 for status moves. */
  power: number;
  /** Percentage, or true = never misses. */
  accuracy: number | true;
  pp: number;
  priority: number;
  target: MoveTarget;
  /** Move flags (slicing, punch, sound, contact...); see tools/make-move-flags.ts. */
  flags?: MoveFlag[];
  description?: string;
  /** +1 = high critical ratio. */
  critStage?: number;
  /** Fraction of damage dealt healed by the user. */
  drain?: number;
  /** Fraction of damage dealt taken as recoil. */
  recoil?: number;
  /** Fraction of the target's max HP restored (status moves). */
  heal?: number;
  status?: StatusName;
  /** Percent chance for `status` (default 100). */
  statusChance?: number;
  /** Stage changes applied to each target. */
  boosts?: Partial<Boosts>;
  /** Stage changes applied to the user after the move hits. */
  selfBoosts?: Partial<Boosts>;
  /** Percent chance for boosts / selfBoosts (default 100). */
  boostChance?: number;
  weather?: WeatherName;
  protect?: boolean;
  /** Ignores type chart and STAB (Struggle). */
  typeless?: boolean;
  /** Two-turn charge move: charges on the first turn, strikes on the second. */
  charge?: boolean;
  /** Charge is skipped in sunny weather (Solar Beam). */
  sunSkip?: boolean;
  /** While charging, the user is semi-invulnerable: air (Fly/Bounce), ground (Dig), water (Dive)
   *  or ghost (Phantom Force / Shadow Force — "Concealed", nothing can hit it). */
  chargeState?: 'air' | 'ground' | 'water' | 'ghost';
  /** Charge states this move can hit even while the target is semi-invulnerable. */
  chargeHit?: ('air' | 'ground' | 'water' | 'ghost')[];
  /** Power doubles when hitting a semi-invulnerable target (Gust/Twister vs air, Earthquake vs ground, Surf vs water). */
  chargeHitDouble?: boolean;
  /** After use, the user must skip the next turn to recharge (Hyper Beam). */
  recharge?: boolean;
  /** % chance to flinch the target (only if it has not moved yet this turn). */
  flinchChance?: number;
  /** % chance to confuse the target. */
  confuseChance?: number;
  /** True to confuse the target when its stats were boosted during the turn (Alluring Voice). */
  confuseIfBoosted?: boolean;
  /** Sets an entry hazard on the opposing side. */
  hazard?: 'stealthRock' | 'spikes' | 'toxicSpikes' | 'stickyWeb';
  /** Traps the target (chip damage + cannot switch). */
  trap?: boolean;
  /** Forces the target to switch after the move connects. */
  forceSwitch?: boolean;
  /** Target cannot use status moves for 3 turns. */
  taunt?: boolean;
  /** Seeds the target: it loses 1/8 max HP per turn, healing the seeder. */
  leechSeed?: boolean;
  /** Survives any lethal damage this turn with 1 HP. */
  endure?: boolean;
  /** Reflects physical (or special) damage received this turn, doubled. */
  counter?: 'physical' | 'special';
  /** If the user faints before moving again, the attacker faints too. */
  destinyBond?: boolean;
  /** If the user faints, the move that knocked it out loses all PP. */
  grudge?: boolean;
  /** Every active creature gets a 3-turn countdown, then faints. */
  perishSong?: boolean;
  /** The target is locked into its last used move for 3 turns. */
  encore?: boolean;
  /** The target's last used move is disabled for 3 turns. */
  disable?: boolean;
  /** The target cannot use the same move twice in a row. */
  torment?: boolean;
  /** Removes hazards on the user's side, trapping and Leech Seed on the user. */
  rapidSpin?: boolean;
  /** Hits min..max times (random when min != max). */
  multiHit?: [number, number];
  /** Triple Kick / Triple Axel: each successive hit deals more damage. */
  escalating?: boolean;
  /** Power is derived from weight or relative Speed (Heavy Slam, Low Kick, Gyro Ball, ...). */
  weightPower?: 'heavySlam' | 'lowKick' | 'gyroBall' | 'electroBall' | 'heatCrash';
  /** Only works if the target is about to use a damaging move. */
  suckerPunch?: boolean;
  /** Only works on the user's first turn after entry, then flinches. */
  fakeOut?: boolean;
  /** Locks the user into this move for 2-3 turns, then confuses it (Outrage, Thrash, ...). */
  rampage?: boolean;
  /** Power doubles per consecutive use, capped (Rollout, Fury Cutter). */
  escalateTurns?: boolean;
  /** Special move that damages using the target's Defense (Psyshock). */
  hitsPhysicalDefense?: boolean;
  /** Physical move that attacks with the user's Defense stat (Body Press). */
  usesDefense?: boolean;
  /** Ignores the attacker's and defender's stat stages (Chip Away). */
  ignoreStages?: boolean;
  /** Badly poisons (Toxic): the poison damage grows every turn. */
  toxic?: boolean;
  /** Name of a hand-coded effect (haze, belly-drum, metronome, ...); see effects in engine.ts. */
  special?: string;
  /** Damage that ignores the normal formula. */
  damageRule?: 'level' | 'fixed' | 'halfHp' | 'ohko' | 'psywave' | 'endeavor' | 'finalGambit' | 'metalBurst';
  /** Amount for damageRule 'fixed'. */
  fixedDamage?: number;
  /** Power that depends on the battle state (Flail, Facade, Hex, Knock Off, ...). */
  powerRule?: 'flail' | 'return' | 'frustration' | 'eruption' | 'facade' | 'hex' | 'venoshock' | 'acrobatics' | 'knockOff'
    | 'payback' | 'revenge' | 'avalanche' | 'brine' | 'storedPower' | 'assurance' | 'punishment' | 'crushGrip' | 'trumpCard'
    | 'electroBall' | 'gyroBall' | 'lowKick' | 'heavySlam' | 'wakeUpSlap' | 'smellingSalts' | 'doubleOnStatus' | 'terrainPulse' | 'weatherBall' | 'fusion' | 'lastRespects';
  /** Switches the user out after the move (U-turn family), or passes its state on (Baton Pass). */
  pivot?: 'uTurn' | 'partingShot' | 'batonPass';
  /** Creates this field effect (screens, terrain, rooms, Tailwind). */
  field?: FieldEffect;
  /** The attack lands this many turns later (Future Sight, Doom Desire). */
  delayed?: number;
  /** Custom (non-official) content: Arena Originals and Arcana. */
  custom?: boolean;
  /** Relay: stronger on the first turn after entering through an ally's pivot. */
  relay?: boolean;
  /** Echo: a weaker second hit lands at the end of the next turn. */
  echo?: boolean;
  /** Oath: declared now, strikes at the end of the turn 1 or 2 turns later. */
  oath?: boolean;
  /** Fraction of max HP the user pays to declare an oath. */
  oathCost?: number;
  /** Tether: links the target to the user. */
  tether?: TetherKind;
  /** Fraction of the target's max HP restored to the whole party (Heal Bell: status instead). */
  /** Makes the user's next turn a protection variant: spiky/king/baneful or team guards. */
  protectKind?: 'normal' | 'spiky' | 'king' | 'baneful' | 'silk' | 'burning' | 'quick' | 'wide' | 'crafty' | 'mat' | 'obstruct' | 'endure';
  // ---- Arcana (custom) move properties; see data/arcana.ts ----
  /** Debt move: part of the damage dealt is paid back later. */
  debt?: 'short' | 'long';
  /** The move takes the primary type of the last target it damaged. */
  imprint?: boolean;
  /** The move takes the second type of the user's shell. */
  shellMove?: boolean;
  duet?: 'downbeat' | 'upbeat' | 'harmony' | 'crescendo';
  /** Set by the engine on the copy of a duet move that got its bonus. */
  duetBonus?: boolean;
}

export type ItemEffect =
  | { kind: 'residualHeal'; fraction: number }
  | { kind: 'choiceAtk'; multiplier: number }
  | { kind: 'choiceSpa'; multiplier: number }
  | { kind: 'choiceSpe'; multiplier: number }
  | { kind: 'powerRecoil'; multiplier: number; recoil: number }
  | { kind: 'focusSurvive' }
  | { kind: 'chanceSurvive'; fraction: number }
  | { kind: 'pinchHeal'; fraction: number }
  | { kind: 'healFixed'; amount: number; threshold: number }
  | { kind: 'healTrigger'; fraction: number; threshold: number }

  | { kind: 'leppaBerry'; amount: number }
  | { kind: 'pinchBoost'; boosts: Partial<Boosts>; threshold: number }
  | { kind: 'hitBoost'; type: TypeName; boosts: Partial<Boosts> }
  | { kind: 'weaknessPolicy'; boosts: Partial<Boosts> }
  | { kind: 'resistBerry'; type: TypeName }
  | { kind: 'onceHalf'; side: 'physical' | 'special' }
  | { kind: 'superEffectiveHeal'; fraction: number }
  | { kind: 'hurtAttacker'; side: 'physical' | 'special'; fraction: number; /** Rocky Helmet: only moves that make contact trigger it. */ contact?: boolean }
  | { kind: 'airBalloon' }
  | { kind: 'assaultVest' }
  | { kind: 'shellBell'; fraction: number }
  | { kind: 'blackSludge'; fraction: number }
  | { kind: 'stickyBarb'; fraction: number }
  | { kind: 'selfStatus'; status: StatusName }
  | { kind: 'whiteHerb' }
  | { kind: 'blockStatDrop' }
  | { kind: 'covertCloak' }
  | { kind: 'damageAmp'; multiplier: number; when?: 'supereffective'; category?: 'physical' | 'special' }
  | { kind: 'critBonus' }
  | { kind: 'accuracyAmp'; multiplier: number }
  | { kind: 'evasion'; fraction: number }
  | { kind: 'drainAmp'; multiplier: number }
  | { kind: 'powerHerb' }
  | { kind: 'custapBerry' }
  | { kind: 'weatherRock'; weather: WeatherName }
  | { kind: 'flinchItem' }
  | { kind: 'cureStatus'; status: StatusName | 'any' | 'confusion' }
  | { kind: 'hazardBoots' }
  /** Behavior is keyed on the item id inside the engine (Light Clay, Shed Shell, ...). */
  | { kind: 'marker' }
  | { kind: 'blunderPolicy' }
  | { kind: 'weatherGoggles' }
  | { kind: 'megaStone'; form: string }
  | { kind: 'typeBoost'; type: TypeName; multiplier: number }
  /** Boosts moves carrying a move flag (Punching Glove: punch). A future flag item plugs in here too. */
  | { kind: 'flagBoost'; flag: MoveFlag; multiplier: number; /** Removes the contact flag from the boosted moves (Punching Glove). */ noContact?: boolean }
  /**
   * Custom-mechanics item: the engine keys the behavior by item id inside shared/src/data/custom.ts,
   * which resolves the effect per holder (eligibility, multiplier, targeted stats) — these items are
   * adaptive, not flat. Inert unless the battle's rules enable the owning custom mechanic.
   */
  | { kind: 'custom'; mechanic: string }
  /**
   * Canon species-locked stat item (Light Ball): the listed FINAL Lv50 stats are multiplied after
   * nature (the official order — nature is baked into the stat first), floored; HP is never a
   * target. Only meaningful on an item with `speciesOnly`; the engine re-checks the holder's
   * species itself, so the boost can never apply to another holder. Future canon species-locked
   * items (Soul Dew, Deep Sea Tooth, ...) plug in the same way.
   */
  | { kind: 'speciesStatBoost'; multiplier: number; stats: StatName[] };

export interface ItemData {
  id: string;
  name: string;
  description: string;
  effect: ItemEffect;
  /** Editor grouping: berries, choice, offense, defense, recovery, utility, mega. */
  category?: 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega' | 'custom';
  /** True for custom-mechanics content: only shown in the UI while the client's custom-content toggle is on. */
  custom?: boolean;
  /**
   * Canon species-locked items (Light Ball): the species ids that may hold it, EXACT match —
   * evolutions and pre-evolutions do not inherit the restriction (Raichu cannot hold a Light
   * Ball). Enforced ALWAYS: a real-game rule, never gated on the custom-mechanics toggle
   * (validate.ts and the editor picker both call itemRejection, shared/src/data/itemRules.ts).
   */
  speciesOnly?: string[];
}

export interface Dex {
  species: Record<string, Species>;
  moves: Record<string, MoveData>;
  items: Record<string, ItemData>;
}

// ---------- Teams ----------
export interface TeamMemberSet {
  species: string;
  moves: string[];
  item: string;
  /** Chosen ability id; empty = no ability (older teams). */
  ability?: string;
  /** Chosen nature id; missing = neutral (older teams). */
  nature?: string;
  /** Chosen gender ('M' | 'F'); missing = genderless (older teams, or genderless species).
   *  For stat-split species (Basculegion & co) the gender selects the forme. */
  gender?: Gender;
}
export interface TeamSet {
  name: string;
  members: TeamMemberSet[];
}

// ---------- Gauntlet carry-over (state carried between consecutive battles) ----------
/** A creature's state as it enters a gauntlet battle, extracted at the end of the previous one. */
export interface CreatureCarryOver {
  /** Current HP (0..maxHp); missing = full. */
  hp?: number;
  /** Current PP per move slot; missing slots = full. */
  pp?: number[];
  /** Carried status condition; null/missing = healthy. */
  status?: StatusName | null;
  /** True when the creature fainted in an earlier battle of the gauntlet. */
  fainted?: boolean;
}
/** One side's carry-over, aligned with `TeamSet.members`; null/undefined = that member starts fresh. */
export type CarrySquad = (CreatureCarryOver | null | undefined)[];

// ---------- Battle state ----------
export type SideId = 0 | 1;
export interface Pos {
  side: SideId;
  slot: number;
}

export interface BattleMove {
  id: string;
  pp: number;
  maxPp: number;
}

export interface BattleCreature {
  uid: string;
  teamIndex: number;
  species: string;
  name: string;
  types: TypeName[];
  level: number;
  stats: Record<StatName, number>;
  maxHp: number;
  hp: number;
  moves: BattleMove[];
  /** Current held item; null once consumed. */
  item: string | null;
  originalItem: string;
  /** Chosen ability ('' = none). Hidden from the opponent until it first activates. */
  ability: string;
  /** Chosen nature id (undefined = neutral). Own-side information only. */
  nature?: string;
  /** Chosen gender (undefined = genderless). Officially public: both players may see it. */
  gender?: Gender;
  status: StatusName | null;
  sleepTurns: number;
  boosts: Boosts;
  choiceLock: string | null;
  /** Volatile battle states, cleared on switch-out. */
  flinched: boolean;
  confusedTurns: number;
  tauntedTurns: number;
  trappedTurns: number;
  trappedBy: string | null;
  seeded: boolean;
  seededBy: string | null;
  enduring: boolean;
  lastMoveId: string | null;
  consecutiveUses: number;
  encoreMoveId: string | null;
  encoreTurns: number;
  disableMoveId: string | null;
  disableTurns: number;
  tormented: boolean;
  perishCount: number;
  receivedPhysical: number;
  receivedSpecial: number;
  lastHitBy: Pos | null;
  destinyBondActive: boolean;
  grudgeActive: boolean;
  rampageMoveId: string | null;
  rampageTurns: number;
  turnsOnField: number;
  /** Weight in kg (used by Heavy Slam, Low Kick, ...). */
  weight: number;
  /** Types the creature was built with (restored when it switches out). */
  baseTypes: TypeName[];
  /** True once this creature has used (or tried to use) a move this turn; flinching only works before that. */
  movedThisTurn: boolean;
  /** True when any stat stage of this creature rose during the current turn (Alluring Voice). */
  boostedThisTurn: boolean;
  /** Turns of badly-poisoned damage so far (0 = regular poison / not poisoned). */
  toxicTurns: number;
  /** Whether the trap deals 1/8 chip damage (Fire Spin) or just blocks switching (Mean Look). */
  trapChip: boolean;
  /** Infatuated with this creature (uid) — 50% to be immobilized. */
  infatuatedBy: string | null;
  /** Turns until Yawn puts the creature to sleep (0 = not yawning). */
  yawn: number;
  nightmare: boolean;
  /** Cursed by a Ghost-type Curse: loses 1/4 HP each turn. */
  cursed: boolean;
  /** HP of the Substitute (0 = none). */
  substitute: number;
  ingrain: boolean;
  aquaRing: boolean;
  embargo: number;
  healBlock: number;
  focusEnergy: boolean;
  laserFocus: boolean;
  /** Mind Reader / Lock-On: the next move against this uid cannot miss. */
  lockOnUid: string | null;
  /** Foresight / Odor Sleuth / Miracle Eye: Ghost/Dark hit normally, evasion ignored. */
  identified: boolean;
  magnetRise: number;
  telekinesis: number;
  /** Charge: next Electric move deals double damage. */
  charged: boolean;
  stockpile: number;
  minimized: boolean;
  /** Roost: temporarily loses the Flying type this turn. */
  roosted: boolean;
  /** Spite/Imprison/Powder/Electrify style one-turn flags. */
  powdered: boolean;
  electrified: boolean;
  /** Magic Coat / Snatch: set this turn only. */
  magicCoat: boolean;
  snatching: boolean;
  /** Types added by Trick-or-Treat / Forest's Curse (kept in `types`; listed for clarity). */
  /** After Transform: the original species data to restore on switch-out. */
  transformedFrom: string | null;
  /** Item used up earlier in the battle (Recycle). */
  lastItem: string | null;
  /** Helping Hand: the next move this turn deals 1.5x damage. */
  helpingHand: boolean;
  /** Follow Me / Rage Powder / Spotlight: opposing single-target moves aim at this creature this turn. */
  redirect: boolean;
  /** Original battle data to restore when a Transform ends (switch-out). */
  transformBackup: { species: string; name: string; types: TypeName[]; stats: Record<StatName, number>; moves: BattleMove[]; ability: string; weight: number } | null;
  /** Counts how many hits the creature took in a row without moving (Bide). */
  bideTurns: number;
  bideDamage: number;
  protectKind: string | null;
  /** Tar Shot: Fire moves are super effective against the creature. */
  tarShot: boolean;
  /** Turns spent with Slow Start / counters used by abilities. */
  abilityCounter: number;
  protectCount: number;
  protectedThisTurn: boolean;
  /** Set while a charge move (Solar Beam, Fly, ...) is charging: the move id to release. */
  charging: string | null;
  /** The target picked on the charge turn, used when the move releases (doubles). */
  chargeTarget?: number | 'ally';
  /** True on the turn after Hyper Beam: the creature cannot act. */
  recharge: boolean;
  fainted: boolean;
  revealed: { moves: string[]; item: boolean; seen: boolean; ability: boolean };
  /** Relay (Arena Originals): the turn on which this creature's relay moves are boosted. */
  relayTurn?: number;
  /** Supreme Overlord: the faint tally of the holder's OWN side, snapshotted when the holder
   *  ENTERED the field (Showdown computes the boost at switch-in from side.totalFainted). A
   *  faint while the holder is already out only matters at the next entry. Absent until the
   *  holder's first entry (battle start counts as an entry → 0 while no ally has fainted). */
  overlordStacks?: number;
  // ---- Arcana (custom) state: absent unless the content is in play ----
  /** HP owed for a debt move, paid at the end of turn `dueTurn`. */
  debt?: { amount: number; dueTurn: number };
  /** Current type per imprint move id (cleared on switching out). */
  imprint?: Record<string, TypeName>;
  kintsugiUsed?: boolean;
  /** Index into SHELLS. */
  shell?: number;
  /** The turn on which this creature last landed a duet move. */
  duetTurn?: number;
}

export interface SideState {
  id: SideId;
  name: string;
  team: BattleCreature[];
  /** Team index per active slot; null when the slot is empty. */
  active: (number | null)[];
  /** Faints on this side during the current battle (Showdown's `side.totalFainted`) — Last
   *  Respects reads it; a faint carried over from a previous battle does not count. */
  totalFainted: number;
}

export interface BattleState {
  format: Format;
  activeCount: number;
  turn: number;
  phase: 'choose' | 'replace' | 'ended';
  seed: number;
  /** Seeded generator state (mulberry32). */
  rng: number;
  sides: [SideState, SideState];
  weather: { type: WeatherName; turns: number } | null;
  winner: SideId | null;
  endReason: 'faint' | 'forfeit' | 'draw' | null;
  /** Slots that must be refilled in the 'replace' phase. */
  needsReplace: [number[], number[]];
  /** Entry hazards per side. */
  hazards: { stealthRock: boolean; spikes: number; toxicSpikes: number; stickyWeb: boolean }[];
  /** Whether each side has already used its one Mega Evolution this battle (a player choice, see SlotChoice). */
  mega: [boolean, boolean];
  /** Whether each side's automatic on-entry reversion (Primal Reversion, Crowned formes) already happened. */
  autoForm: [boolean, boolean];
  terrain: { type: TerrainName; turns: number } | null;
  /** Turns left for each room-style field effect (0 = inactive). */
  rooms: Record<RoomName, number>;
  /** Mud Sport / Water Sport turns left (0 = inactive). */
  sports: { mudSport: number; waterSport: number };
  /** Screens, Tailwind and friends per side: turns left (0 = inactive). */
  conditions: Record<SideCondition, number>[];
  /** Wish: heals the creature in that slot two turns later. */
  wishes: { side: SideId; slot: number; amount: number; turns: number }[];
  /** Future Sight / Doom Desire: damage waiting to land. */
  futureHits: { side: SideId; slot: number; turns: number; attackerUid: string; moveId: string; attackerSide: SideId }[];
  /** Healing Wish / Lunar Dance: the next creature sent in is fully restored. */
  healingWish: boolean[];
  /** Creatures that switch out immediately after their pivot move resolves (U-turn family; the
   *  player picks the replacement through the replace phase, which pauses the turn mid-flight). */
  pivots: { side: SideId; slot: number; uid: string; baton: boolean }[];
  /** The last move used by anyone (Copycat). */
  lastMove: string | null;
  /** Mid-turn continuation for an immediate pivot switch: a U-turn-class move paused the turn
   *  right after it resolved, waiting for its replacement choice. The still-unexecuted move
   *  actions (in their resolved order) and the original side choices park here until the
   *  replace phase hands back control; then the rest of the turn runs against the replacement. */
  pendingTurn?: { moves: { pos: Pos; uid: string; choice: SlotChoice }[]; sideChoices: [SideChoice, SideChoice] } | null;
  // Arena Originals state. All optional and only created when used.
  /** Echoes waiting to land on a slot at the end of turn `turn`. */
  echoes?: { side: SideId; slot: number; attackerUid: string; moveId: string; turn: number; fraction: number }[];
  /** Pending oaths, at most one per side. `due` is HIDDEN information: it must never reach a view or event. */
  oaths?: { side: SideId; uid: string; moveId: string; slot: number; due: number }[];
  /** Active links: `uid` is the user, `targetUid` the linked foe. */
  tethers?: { uid: string; targetUid: string; kind: TetherKind; moveId: string; turns: number; knot: boolean }[];
}

// ---------- Choices ----------
export type SlotChoice =
  /** `mega`: also Mega Evolve the user this turn (server-validated; one per player per battle).
   *  `target` picks the victim of a single-target ('opponent') move among the ADJACENT creatures:
   *  0/1 = that opposing slot; 'ally' = the user's partner (Doubles only — official rule: a
   *  single-target move may be aimed at any adjacent creature, Bulbapedia "Targeting"/Showdown
   *  target 'normal'). In Singles the engine ignores the field. */
  | { type: 'move'; move: number; target?: number | 'ally'; mega?: boolean }
  | { type: 'switch'; to: number }
  /** Gauntlet consumables: using an item is the user's action for this turn (the server
   *  validates the run's inventory; the engine validates the battle state). */
  | { type: 'item'; item: string; target: number; move?: number }
  | { type: 'pass' };
export type SideChoice = SlotChoice[];

// ---------- Events ----------
export type DamageSource = 'move' | 'recoil' | 'burn' | 'poison' | 'weather' | 'item' | 'struggle' | 'confusion' | 'hazard' | 'leechSeed' | 'counter' | 'trap' | 'nightmare' | 'curse' | 'perish' | 'bide' | 'futureSight' | 'substitute' | 'terrain' | 'toxic' | 'echo' | 'oath' | 'tether' | 'debt';
export type BattleEvent =
  | { t: 'start'; format: Format }
  | { t: 'turn'; turn: number }
  | { t: 'switch'; pos: Pos; uid: string; species: string; name: string; hp: number; maxHp: number; status: StatusName | null; gender?: Gender; /** Only for creatures whose types differ from their species (shells). */ types?: TypeName[] }
  | { t: 'move'; pos: Pos; uid: string; move: string; name: string; targets: Pos[]; /** Current type of a type-changing move. */ moveType?: TypeName }
  | { t: 'cant'; pos: Pos; reason: 'sleep' | 'freeze' | 'paralysis' | 'recharge' | 'truant' }
  | { t: 'charge'; pos: Pos; move: string; name: string }
  | { t: 'fail'; pos: Pos; reason?: string }
  | { t: 'miss'; pos: Pos; target: Pos }
  | { t: 'protect'; pos: Pos }
  | { t: 'protected'; target: Pos }
  | { t: 'immune'; target: Pos; /** 'dodge' — the target is in a semi-invulnerable charge stage. */ reason?: 'dodge' }
  | { t: 'damage'; target: Pos; amount: number; hp: number; maxHp: number; source: DamageSource; crit?: boolean; effectiveness?: number; spread?: boolean;
      /** Admin-only debug info: how this hit's damage was computed (DamageTrace). The SERVER
       *  strips this field from every stream sent to non-admin users (server/src/session.ts);
       *  absent from old transcripts and from untraced paths (weather/field damage). */
      trace?: DamageTrace }
  | { t: 'heal'; target: Pos; amount: number; hp: number; maxHp: number; source: 'move' | 'drain' | 'item' }
  | { t: 'status'; target: Pos; status: StatusName; toxic?: boolean }
  | { t: 'cure'; target: Pos; status: StatusName }
  | { t: 'boost'; target: Pos; stat: BoostStat; amount: number; stage: number }
  | { t: 'weather'; weather: WeatherName | null; reason: 'start' | 'end' }
  | { t: 'item'; pos: Pos; item: string; name: string; effect: 'heal' | 'recoil' | 'survive' | 'pinchHeal' | 'cure' | 'resist' | 'pop' | 'boost' | 'custap' | 'herb' }
  | { t: 'ability'; pos: Pos; ability: string; name: string }
  /** A gauntlet consumable was used as a turn action. `pos`/`uid` identify the user; `target`
   *  is the team index that received the effect and `targetSlot` its field slot (null = bench). */
  | { t: 'useitem'; pos: Pos; uid: string; item: string; name: string; side: SideId; target: number; targetSlot: number | null; hp: number; maxHp: number; cured?: StatusName }
  | { t: 'mega'; pos: Pos; species: string; name: string }
  | { t: 'flinch'; pos: Pos }
  | { t: 'hazards'; side: SideId; hazard: 'stealthRock' | 'spikes' | 'toxicSpikes' | 'stickyWeb' }
  | { t: 'seeded'; pos: Pos }
  | { t: 'trapped'; pos: Pos; turns: number }
  | { t: 'taunted'; pos: Pos }
  | { t: 'confused'; pos: Pos; turns: number }
  | { t: 'encored'; pos: Pos; move: string }
  | { t: 'disabled'; pos: Pos; move: string }
  | { t: 'tormented'; pos: Pos }
  | { t: 'perish'; pos: Pos; count: number }
  | { t: 'endured'; pos: Pos }
  | { t: 'info'; pos?: Pos; msg: string; /**
   * Optional: only deliver this info to that one side (custom-mechanics start announcements).
   * Both players' streams filter it in the session payload, so the opponent never learns the
   * holder's unrevealed item — the boost itself only shows through normal stat behavior.
   * Stored in the shared match log (replay reveals everything, as with item reveals).
   */
  side?: SideId }
  | { t: 'hits'; pos: Pos; count: number }
  | { t: 'field'; effect: string; side?: SideId; on: boolean }
  | { t: 'faint'; pos: Pos; uid: string }
  | { t: 'forfeit'; side: SideId }
  | { t: 'end'; winner: SideId | null; reason: 'faint' | 'forfeit' | 'draw' };
