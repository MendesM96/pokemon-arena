// Core data and battle types for Creature Arena. Pure TypeScript, no runtime deps.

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
export type WeatherName = 'heatwave' | 'downpour' | 'duststorm' | 'frostfall';
export type MoveCategory = 'physical' | 'special' | 'status';
/**
 * opponent      – one opponent (chosen in Doubles; retargets if it faints)
 * allOpponents  – every opponent
 * allAdjacent   – every other active creature, ally included
 * self          – the user
 * ally          – the user's partner (Doubles only)
 * field         – the whole field (weather etc.)
 */
export type MoveTarget = 'opponent' | 'allOpponents' | 'allAdjacent' | 'self' | 'ally' | 'field';
export type Format = 'singles' | 'doubles';

export interface Species {
  id: string;
  name: string;
  types: [TypeName] | [TypeName, TypeName];
  baseStats: BaseStats;
  /** Move ids this creature can learn (at least 10). */
  learnset: string[];
  /** Battle abilities this creature can choose (its real abilities, filtered to implemented ones). */
  abilities: string[];
  description?: string;
}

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
  /** While charging, the user is semi-invulnerable: air (Fly/Sky Attack/Bounce), ground (Dig) or water (Dive). */
  chargeState?: 'air' | 'ground' | 'water';
  /** Charge states this move can hit even while the target is semi-invulnerable. */
  chargeHit?: ('air' | 'ground' | 'water')[];
  /** Power doubles when hitting a semi-invulnerable target (Gust/Twister vs air, Earthquake vs ground, Surf vs water). */
  chargeHitDouble?: boolean;
  /** After use, the user must skip the next turn to recharge (Hyper Beam). */
  recharge?: boolean;
  /** Special move that damages using the target's Defense (Psyshock). */
  hitsPhysicalDefense?: boolean;
  /** Physical move that attacks with the user's Defense stat (Body Press). */
  usesDefense?: boolean;
  /** Ignores the attacker's and defender's stat stages (Chip Away). */
  ignoreStages?: boolean;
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
  | { kind: 'cureStatus'; status: StatusName | 'any' }
  | { kind: 'leppaBerry'; amount: number }
  | { kind: 'pinchBoost'; boosts: Partial<Boosts>; threshold: number }
  | { kind: 'hitBoost'; type: TypeName; boosts: Partial<Boosts> }
  | { kind: 'weaknessPolicy'; boosts: Partial<Boosts> }
  | { kind: 'resistBerry'; type: TypeName }
  | { kind: 'onceHalf'; side: 'physical' | 'special' }
  | { kind: 'superEffectiveHeal'; fraction: number }
  | { kind: 'hurtAttacker'; side: 'physical' | 'special'; fraction: number }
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
  | { kind: 'blunderPolicy' }
  | { kind: 'weatherGoggles' }
  | { kind: 'megaStone'; form: string }
  | { kind: 'typeBoost'; type: TypeName; multiplier: number };

export interface ItemData {
  id: string;
  name: string;
  description: string;
  effect: ItemEffect;
  /** Editor grouping: berries, choice, offense, defense, recovery, utility. */
  category?: 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega';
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
}
export interface TeamSet {
  name: string;
  members: TeamMemberSet[];
}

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
  status: StatusName | null;
  sleepTurns: number;
  boosts: Boosts;
  choiceLock: string | null;
  protectCount: number;
  protectedThisTurn: boolean;
  /** Set while a charge move (Solar Beam, Fly, ...) is charging: the move id to release. */
  charging: string | null;
  /** True on the turn after Hyper Beam: the creature cannot act. */
  recharge: boolean;
  fainted: boolean;
  revealed: { moves: string[]; item: boolean; seen: boolean; ability: boolean };
}

export interface SideState {
  id: SideId;
  name: string;
  team: BattleCreature[];
  /** Team index per active slot; null when the slot is empty. */
  active: (number | null)[];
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
  /** Whether each side has already Mega Evolved this battle. */
  mega: [boolean, boolean];
}

// ---------- Choices ----------
export type SlotChoice =
  | { type: 'move'; move: number; target?: number }
  | { type: 'switch'; to: number }
  | { type: 'pass' };
export type SideChoice = SlotChoice[];

// ---------- Events ----------
export type DamageSource = 'move' | 'recoil' | 'burn' | 'poison' | 'weather' | 'item' | 'struggle';
export type BattleEvent =
  | { t: 'start'; format: Format }
  | { t: 'turn'; turn: number }
  | { t: 'switch'; pos: Pos; uid: string; species: string; name: string; hp: number; maxHp: number; status: StatusName | null }
  | { t: 'move'; pos: Pos; uid: string; move: string; name: string; targets: Pos[] }
  | { t: 'cant'; pos: Pos; reason: 'sleep' | 'freeze' | 'paralysis' | 'recharge' }
  | { t: 'charge'; pos: Pos; move: string; name: string }
  | { t: 'fail'; pos: Pos; reason?: string }
  | { t: 'miss'; pos: Pos; target: Pos }
  | { t: 'protect'; pos: Pos }
  | { t: 'protected'; target: Pos }
  | { t: 'immune'; target: Pos }
  | { t: 'damage'; target: Pos; amount: number; hp: number; maxHp: number; source: DamageSource; crit?: boolean; effectiveness?: number; spread?: boolean }
  | { t: 'heal'; target: Pos; amount: number; hp: number; maxHp: number; source: 'move' | 'drain' | 'item' }
  | { t: 'status'; target: Pos; status: StatusName }
  | { t: 'cure'; target: Pos; status: StatusName }
  | { t: 'boost'; target: Pos; stat: BoostStat; amount: number; stage: number }
  | { t: 'weather'; weather: WeatherName | null; reason: 'start' | 'end' }
  | { t: 'item'; pos: Pos; item: string; name: string; effect: 'heal' | 'recoil' | 'survive' | 'pinchHeal' | 'cure' | 'resist' | 'pop' | 'boost' | 'custap' | 'herb' }
  | { t: 'ability'; pos: Pos; ability: string; name: string }
  | { t: 'mega'; pos: Pos; species: string; name: string }
  | { t: 'faint'; pos: Pos; uid: string }
  | { t: 'forfeit'; side: SideId }
  | { t: 'end'; winner: SideId | null; reason: 'faint' | 'forfeit' | 'draw' };
