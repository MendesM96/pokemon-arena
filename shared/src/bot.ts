// Computer opponent. Pure and deterministic for a given seed.
// It plays fair: it reads its own team, and about the opponent only what a human could see
// (species, types, HP, status, stat stages, and the moves that were revealed by using them).
import { calcDamage } from './damage';
import { typeEffectiveness } from './typechart';
import { NATURE_LIST } from './data/natures';
import { MEGAS } from './data/megas';
import { dexFor, RELAY_MULTIPLIER } from './data/custom';
import { effectiveSpeed, foeOf, getRequest, statusImmune, usableMoves } from './engine';
import { Rng } from './rng';
import type {
  BattleCreature, BattleState, Dex, MoveData, Pos, SideChoice, SideId, SlotChoice, Species, TeamMemberSet, TeamSet, TypeName,
} from './types';
import { validateTeam } from './validate';
import { randomTeam } from './teams';
import { blockedClass, type TeamRules } from './data/rarity';
import { blockedRegion } from './data/regions';
import { DEBT_FRACTION, arcanaMoveType } from './data/arcana';

export type BotLevel = 'normal' | 'hard';

// ---------------------------------------------------------------- roles

export type BotRole = 'lead' | 'physical' | 'special' | 'wall' | 'support';

const bst = (s: Species) => Object.values(s.baseStats).reduce((a, b) => a + b, 0);
const bulkOf = (s: Species) => s.baseStats.hp + s.baseStats.def + s.baseStats.spd;
const offenseOf = (s: Species) => Math.max(s.baseStats.atk, s.baseStats.spa);
const isBulky = (s: Species) => bulkOf(s) >= offenseOf(s) * 2.6;
const isPhysical = (s: Species) => s.baseStats.atk >= s.baseStats.spa;
/** Speed from which a creature can plausibly act first and set the pace. */
const LEAD_SPEED = 80;

/** Moves that shape the opening: hazards, taunt, first-turn flinch and switching attacks. */
const isLeadTool = (m: MoveData) => !!(m.hazard || m.taunt || m.pivot === 'uTurn' || m.pivot === 'partingShot' || m.fakeOut);

/** The role a finished team member plays, read from its stats and moves. */
export function classifyRole(dex: Dex, member: TeamMemberSet): BotRole {
  const s = dex.species[member.species];
  const moves = member.moves.map((m) => dex.moves[m]);
  if (moves.filter((m) => m.category === 'status').length >= 2) return isBulky(s) ? 'wall' : 'support';
  if (s.baseStats.spe >= LEAD_SPEED && moves.some(isLeadTool)) return 'lead';
  return isPhysical(s) ? 'physical' : 'special';
}

// ---------------------------------------------------------------- team building

/** Abilities that cripple a creature in the bot's hands. */
export const HAMPERED = ['truant', 'slow-start', 'defeatist'];

/** Moves that only work under conditions the bot rarely sets up, with the fraction of their value kept. */
export const CONDITIONAL: Record<string, number> = {
  'dream-eater': 0.15, snore: 0.1, 'last-resort': 0.1, belch: 0.1, synchronoise: 0.2, 'steel-roller': 0.1,
  'focus-punch': 0.3, 'future-sight': 0.4, 'doom-desire': 0.4, 'sucker-punch': 0.75, 'fake-out': 0.6, poltergeist: 0.8,
  'foul-play': 0.6,
  // Arena Originals: oath moves land late and are lost on a switch.
  'sworn-strike': 0.5, vowfire: 0.5, 'blood-vow': 0.45,
};

function attackValue(dex: Dex, speciesId: string, moveId: string): number {
  const sp = dex.species[speciesId];
  const m = dex.moves[moveId];
  if (!m || m.category === 'status') return 0;
  const stab = sp.types.includes(m.type) ? 1.5 : 1;
  const stat = m.category === 'physical' ? sp.baseStats.atk : sp.baseStats.spa;
  const other = m.category === 'physical' ? sp.baseStats.spa : sp.baseStats.atk;
  const fit = stat >= other * 0.8 ? 1 : 0.45; // wrong-category attackers are weak
  const acc = m.accuracy === true ? 1 : m.accuracy / 100;
  const spread = m.target === 'allOpponents' || m.target === 'allAdjacent' ? 0.85 : 1;
  const selfDrop = m.selfBoosts && Object.values(m.selfBoosts).some((v) => (v ?? 0) < 0) ? 0.8 : 1;
  const recoil = m.recoil ? (m.recoil >= 1 ? 0.15 : 0.85) : 1;
  const tempo = (m.recharge ? 0.55 : 1) * (m.charge ? 0.5 : 1);
  const value = m.power * stab * fit * acc * spread * selfDrop * recoil * tempo * (CONDITIONAL[m.id] ?? 1);
  // Arcana: a debt move's power is partly borrowed from the user's own HP.
  const debt = m.debt ? (m.debt === 'short' ? 0.7 : 0.65) : 1;
  return value * debt + (m.priority > 0 ? 12 : 0);
}

/** How useful a status move is to the bot (0 = it does not know how to use it). */
export function utilityValue(s: Species, m: MoveData): number {
  if (m.category !== 'status') return 0;
  const boosts = m.selfBoosts ?? (m.target === 'self' ? m.boosts : undefined);
  if (boosts) {
    const attackStat = isPhysical(s) ? 'atk' : 'spa';
    if ((boosts[attackStat] ?? 0) > 0) return (boosts[attackStat] ?? 0) >= 2 || boosts.spe ? 1 : 0.7;
    if (isBulky(s) && ((boosts.def ?? 0) > 0 || (boosts.spd ?? 0) > 0)) return 0.5;
    return 0;
  }
  if (m.heal && m.target === 'self') return 1;
  if (m.special === 'roost') return 1;
  if (m.special === 'wish') return 0.6;
  if (m.status) return (m.status === 'sleep' ? 1 : 0.8) * (m.accuracy === true ? 1 : m.accuracy / 100);
  if (m.hazard) return m.hazard === 'stealthRock' ? 1 : 0.7;
  if (m.leechSeed) return 0.7;
  if (m.protect) return 0.6;
  if (m.taunt) return 0.6;
  if (m.field === 'reflect' || m.field === 'lightScreen' || m.field === 'tailwind') return 0.6;
  if (m.pivot === 'partingShot') return 0.6;
  if (m.special === 'haze' || m.forceSwitch) return 0.4;
  return 0;
}

const statusMoves = (dex: Dex, s: Species) => s.learnset.filter((id) => dex.moves[id] && utilityValue(s, dex.moves[id]) > 0);
const attackMoves = (dex: Dex, s: Species) => s.learnset
  .filter((id) => dex.moves[id] && dex.moves[id].category !== 'status' && attackValue(dex, s.id, id) > 0)
  .sort((a, b) => attackValue(dex, s.id, b) - attackValue(dex, s.id, a));
const leadTools = (dex: Dex, s: Species) => s.learnset.filter((id) => dex.moves[id] && isLeadTool(dex.moves[id]));

/** Whether a species can fill a role so that the finished set is classified as that role. */
function fits(dex: Dex, s: Species, role: BotRole): boolean {
  switch (role) {
    case 'physical': return isPhysical(s) && s.baseStats.atk >= 80;
    case 'special': return !isPhysical(s) && s.baseStats.spa >= 80;
    case 'lead': return s.baseStats.spe >= LEAD_SPEED && leadTools(dex, s).length > 0;
    case 'wall': return isBulky(s) && statusMoves(dex, s).length >= 2;
    case 'support': return !isBulky(s) && statusMoves(dex, s).length >= 2;
  }
}

/** Strength of a species in a role: total stats, plus the stats the role leans on. */
function roleScore(s: Species, role: BotRole): number {
  const { atk, spa, spe } = s.baseStats;
  const lean = {
    physical: atk * 1.2 + spe * 0.6,
    special: spa * 1.2 + spe * 0.6,
    lead: spe * 1.0 + offenseOf(s) * 0.6,
    wall: bulkOf(s) * 0.7,
    support: bulkOf(s) * 0.3 + spe * 0.5,
  }[role];
  const hampered = s.abilities?.[0] && HAMPERED.includes(s.abilities[0]) ? 200 : 0;
  return bst(s) + lean - hampered;
}

/** Index drawn with probability proportional to its weight. */
function weightedIndex(rng: Rng, weights: number[]): number {
  let roll = rng.next() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

/** How many of the best candidates of a role the hard bot draws from. */
const HARD_POOL = 70;

/** Draws one species for a role. Hard: among the strongest, favouring the top. Normal: anyone who fits. */
function drawSpecies(rng: Rng, candidates: Species[], role: BotRole, level: BotLevel): Species {
  if (level === 'normal') return candidates[rng.int(candidates.length)];
  const top = [...candidates].sort((a, b) => roleScore(b, role) - roleScore(a, role)).slice(0, HARD_POOL);
  return top[weightedIndex(rng, top.map((_, i) => HARD_POOL * 1.3 - i))];
}

/** A nature that boosts the creature's better attacking stat, drawn from the rng (never one that lowers Speed). */
export function pickNature(rng: Rng, s: { baseStats: { atk: number; spa: number } }): string {
  const up = s.baseStats.atk >= s.baseStats.spa ? 'atk' : 'spa';
  const fitting = NATURE_LIST.filter((n) => n.up === up && n.down !== 'spe');
  return fitting.length ? fitting[rng.int(fitting.length)].id : NATURE_LIST[0].id;
}

/** Four moves for a species in a role. */
function buildMoves(dex: Dex, rng: Rng, s: Species, role: BotRole): string[] {
  const chosen: string[] = [];
  const usedTypes = new Set<TypeName>();
  const usedKinds = new Set<string>();
  // Sweepers and leads carry no other lead tool, so that their set reads as their role.
  const attacks = attackMoves(dex, s).filter((id) => !isLeadTool(dex.moves[id]));
  const addAttacks = (count: number) => {
    let added = 0;
    while (added < count && chosen.length < 4) {
      const free = attacks.filter((id) => !chosen.includes(id) && !usedTypes.has(dex.moves[id].type)); // coverage
      if (!free.length) return;
      // Any attack close to the best one is fair game, so sets differ between matches.
      const best = attackValue(dex, s.id, free[0]);
      const near = free.filter((id) => attackValue(dex, s.id, id) >= best * 0.85).slice(0, 4);
      const pick = near[weightedIndex(rng, near.map((id) => attackValue(dex, s.id, id)))];
      chosen.push(pick);
      usedTypes.add(dex.moves[pick].type);
      added++;
    }
  };
  const kindOf = (m: MoveData) => (m.selfBoosts || (m.boosts && m.target === 'self') ? 'setup'
    : m.heal || m.special === 'roost' || m.special === 'wish' ? 'heal'
      : m.status ? 'status' : m.hazard ? 'hazard' : m.field ? 'screen' : m.id);
  const addUtility = (accept: (m: MoveData) => boolean = () => true): boolean => {
    const options = statusMoves(dex, s).filter((id) => !chosen.includes(id) && !usedKinds.has(kindOf(dex.moves[id])) && accept(dex.moves[id]));
    if (!options.length || chosen.length >= 4) return false;
    const pick = options[weightedIndex(rng, options.map((id) => utilityValue(s, dex.moves[id]) ** 3))];
    chosen.push(pick);
    usedKinds.add(kindOf(dex.moves[pick]));
    return true;
  };

  if (role === 'wall' || role === 'support') {
    addAttacks(1); // a real attack first, so it is never helpless
    if (role === 'wall') addUtility((m) => kindOf(m) === 'heal');
    addUtility();
    if (chosen.length < 3) addUtility();
    addAttacks(1);
  } else {
    if (role === 'lead') {
      const tools = leadTools(dex, s);
      const tool = tools[weightedIndex(rng, tools.map((id) => (dex.moves[id].hazard === 'stealthRock' ? 3 : 1)))];
      chosen.push(tool);
      if (dex.moves[tool].category !== 'status') usedTypes.add(dex.moves[tool].type);
      addAttacks(3);
    } else {
      addAttacks(2);
      // Fourth option: set up, guard, or a third angle of attack.
      const roll = rng.next();
      if (roll < 0.35) addUtility((m) => kindOf(m) === 'setup');
      else if (roll < 0.45) addUtility((m) => !!m.protect || kindOf(m) === 'heal');
      addAttacks(4 - chosen.length);
    }
  }
  // Sparse learnsets: fill with whatever is left, keeping the number of status moves the role calls for.
  const wantsStatus = role === 'wall' || role === 'support';
  const rest = [...attackMoves(dex, s), ...statusMoves(dex, s), ...s.learnset.filter((id) => dex.moves[id])];
  if (wantsStatus) rest.unshift(...statusMoves(dex, s));
  for (const id of rest) {
    if (chosen.length >= 4) break;
    if (!chosen.includes(id)) chosen.push(id);
  }
  return chosen.slice(0, 4);
}

const megaStoneFor = (dex: Dex, speciesId: string) =>
  Object.values(MEGAS).filter((m) => m.base === speciesId && dex.items[m.stone]).map((m) => m.stone);

/** One item each: a Mega Stone, survival and recovery for those who need it, damage boosters for attackers. */
export function giveItems(dex: Dex, rng: Rng, members: TeamMemberSet[], roles: BotRole[], level: BotLevel) {
  const taken = new Set<string>();
  const give = (i: number, id: string | undefined) => {
    if (!id || members[i].item || !dex.items[id] || taken.has(id)) return false;
    // Canon species-locked items (Light Ball): only the listed species may hold one.
    const lock = dex.items[id].speciesOnly;
    if (lock && !lock.includes(members[i].species)) return false;
    members[i].item = id;
    taken.add(id);
    return true;
  };
  const byKind = (i: number, match: (e: Dex['items'][string]['effect']) => boolean) =>
    Object.values(dex.items).find((x) => !taken.has(x.id)
      && (!x.speciesOnly || x.speciesOnly.includes(members[i].species))
      && match(x.effect))?.id;

  if (level === 'hard') {
    const megas = members.map((m, i) => ({ i, stones: megaStoneFor(dex, m.species) })).filter((x) => x.stones.length);
    if (megas.length) {
      const m = megas[rng.int(megas.length)];
      give(m.i, m.stones[rng.int(m.stones.length)]);
    }
  }
  roles.forEach((role, i) => {
    if (role === 'wall') void (give(i, 'leftovers') || give(i, 'sitrus-berry'));
    else if (role === 'lead') void (give(i, 'focus-sash') || give(i, 'sitrus-berry'));
    else if (role === 'support') void (give(i, 'sitrus-berry') || give(i, 'leftovers'));
  });
  roles.forEach((role, i) => {
    if (role !== 'physical' && role !== 'special') return;
    const top = members[i].moves.map((x) => dex.moves[x]).filter((x) => x.category !== 'status').sort((a, b) => b.power - a.power)[0];
    const typed = byKind(i, (e) => e.kind === 'typeBoost' && e.type === top?.type);
    const amp = byKind(i, (e) => e.kind === 'powerRecoil') ?? byKind(i, (e) => e.kind === 'damageAmp');
    const options = [typed, amp, 'focus-sash', 'leftovers'].filter((x): x is string => !!x && !taken.has(x));
    if (options.length) give(i, options[weightedIndex(rng, options.map((_, k) => options.length - k))]);
  });
  members.forEach((_, i) => {
    // Choice items lock the bot into one move, Assault Vest disables its utility move, and
    // self-damaging items play badly in the bot's hands.
    const fallback = byKind(i, (e) => !['choiceAtk', 'choiceSpa', 'choiceSpe', 'assaultVest', 'stickyBarb', 'blackSludge', 'selfStatus', 'megaStone'].includes(e.kind))
      ?? byKind(i, () => true);
    give(i, fallback);
  });
}

/**
 * A team with a mix of roles: a lead, a physical and a special attacker, a wall or a support, and two
 * more drawn at random. Each creature is a weighted draw, so rosters differ from seed to seed.
 * Hard draws from the strongest candidates of each role; normal from everyone who fits it.
 */
export function buildBotTeam(dex: Dex, seed: number, name = 'Bot Team', level: BotLevel = 'hard', rules?: TeamRules): TeamSet {
  dex = dexFor(dex, rules);
  const rng = new Rng({ rng: seed | 0 });
  const pool = Object.values(dex.species)
    .filter((s) => !blockedClass(s.id, rules) && !blockedRegion(s.id, rules))
    .filter((s) => s.learnset.filter((m) => dex.moves[m]?.category !== 'status').length >= 3);
  const byRole = new Map<BotRole, Species[]>();
  const candidates = (role: BotRole) => {
    let list = byRole.get(role);
    if (!list) byRole.set(role, (list = pool.filter((s) => fits(dex, s, role))));
    return list;
  };

  const defensive: BotRole[] = ['wall', 'support'];
  const flex: BotRole[] = ['physical', 'special', 'physical', 'special', 'wall', 'support'];
  const plan: BotRole[] = ['lead', 'physical', 'special', defensive[rng.int(2)], flex[rng.int(flex.length)], flex[rng.int(flex.length)]];

  const picked: { s: Species; role: BotRole }[] = [];
  const typeCount = new Map<TypeName, number>();
  const taken = new Set<string>();
  for (const role of plan) {
    const free = candidates(role).filter((s) => !taken.has(s.id));
    const balanced = free.filter((s) => s.types.every((t) => (typeCount.get(t) ?? 0) < 2));
    const options = balanced.length ? balanced : free.length ? free : pool.filter((s) => !taken.has(s.id));
    if (!options.length) break;
    const s = drawSpecies(rng, options, role, level);
    taken.add(s.id);
    picked.push({ s, role });
    for (const t of s.types) typeCount.set(t, (typeCount.get(t) ?? 0) + 1);
  }

  // Shuffle the order, so the opening creature is not predictable; the planned lead still opens most often.
  for (let i = picked.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  const lead = picked.findIndex((p) => p.role === 'lead');
  if (lead > 0 && rng.chance(1, 2)) [picked[0], picked[lead]] = [picked[lead], picked[0]];

  const members: TeamMemberSet[] = picked.map(({ s, role }) => ({
    species: s.id, moves: buildMoves(dex, rng, s, role), item: '', ability: s.abilities?.[0], nature: pickNature(rng, s),
  }));
  giveItems(dex, rng, members, picked.map((p) => p.role), level);
  const v = validateTeam(dex, { name, members }, rules);
  return v.ok ? v.team : randomTeam(dex, seed, name, rules);
}

// ---------------------------------------------------------------- personalities

/** How a bot leans when it weighs its options. */
export interface Personality {
  name: string;
  /** Relative size of the random nudge on every option's score. */
  noise: number;
  /** Multiplier on expected damage. */
  damage: number;
  /** Bonus for a knockout. */
  ko: number;
  /** Willingness to raise its own stats. */
  setup: number;
  /** Value of status, hazards, taunt and other disruption. */
  disruption: number;
  /** Value of healing and guarding. */
  recovery: number;
  /** How much incoming damage worries it. */
  caution: number;
  /** A switch must be worth at least this much (lower = switches more). */
  switchMargin: number;
  /** Extra love for attacks that switch out (U-turn and friends). */
  pivot: number;
}

export const PERSONALITIES: Personality[] = [
  { name: 'Aggressive', noise: 0.18, damage: 1.15, ko: 0.65, setup: 0.7, disruption: 0.65, recovery: 0.7, caution: 0.6, switchMargin: 0.2, pivot: 0 },
  { name: 'Tactician', noise: 0.2, damage: 1, ko: 0.5, setup: 1.4, disruption: 1.2, recovery: 1.15, caution: 1.1, switchMargin: 0.12, pivot: 0 },
  { name: 'Trickster', noise: 0.3, damage: 1, ko: 0.5, setup: 0.9, disruption: 1.15, recovery: 1, caution: 1, switchMargin: 0.06, pivot: 0.14 },
  { name: 'Balanced', noise: 0.15, damage: 1, ko: 0.55, setup: 1, disruption: 1, recovery: 1, caution: 1, switchMargin: 0.12, pivot: 0.04 },
];

/** The normal bot has no personality: neutral weights and a lot of noise. */
const CASUAL: Personality = { name: '', noise: 1.6, damage: 1, ko: 0.5, setup: 1, disruption: 1, recovery: 1, caution: 1, switchMargin: 0.12, pivot: 0 };

// ---------------------------------------------------------------- battle AI

interface Foe {
  pos: Pos;
  c: BattleCreature;
}

/** What the bot knows about a foe creature's moves: revealed ones, else a guess from its types. */
function threatMoves(dex: Dex, c: BattleCreature): MoveData[] {
  const known = c.revealed.moves.map((id) => dex.moves[id]).filter((m) => m && m.category !== 'status');
  const guess: MoveData[] = c.types.map((t) => ({
    id: 'guess', name: 'guess', type: t, category: c.stats.atk >= c.stats.spa ? 'physical' : 'special',
    power: 80, accuracy: 100, pp: 10, priority: 0, target: 'opponent',
  }));
  return [...known, ...guess];
}

/** Expected fraction of the defender's current HP removed by one use of the move (no crit, average roll). */
function dmgFraction(state: BattleState, dex: Dex, att: BattleCreature, def: BattleCreature, move: MoveData, spread: boolean): number {
  if (move.category === 'status' || def.hp <= 0) return 0;
  if (move.imprint || move.shellMove) move = { ...move, type: arcanaMoveType(att, move) };
  // Moves with their own damage rule do not follow the usual formula.
  if (move.damageRule) {
    if (!move.typeless && typeEffectiveness(move.type, def.types) === 0) return 0;
    const acc = move.accuracy === true ? 1 : move.accuracy / 100;
    switch (move.damageRule) {
      case 'level': return (att.level * acc) / def.hp;
      case 'fixed': return ((move.fixedDamage ?? 1) * acc) / def.hp;
      case 'halfHp': return 0.5 * acc;
      case 'ohko': return 1 * acc;
      case 'endeavor': return Math.max(0, def.hp - att.hp) / def.hp;
      case 'psywave': return (att.level * acc) / def.hp;
      case 'finalGambit': return att.hp / def.hp;
      default: break;
    }
  }
  const r = calcDamage({
    attacker: { ...att, item: att.item ? dex.items[att.item] ?? null : null },
    defender: { ...def, item: null },
    move, crit: false, roll: 92, spread, weather: state.weather?.type ?? null,
  });
  const acc = move.accuracy === true ? 1 : move.accuracy / 100;
  const hits = move.multiHit ? (move.multiHit[0] === move.multiHit[1] ? move.multiHit[0] : 3.1) : 1;
  const relay = move.relay && att.relayTurn === state.turn ? RELAY_MULTIPLIER : 1;
  return (r.damage * acc * hits * relay) / def.hp;
}

/** How much damage (fraction of my current HP) the foes are expected to do to me per turn. */
function threatTo(state: BattleState, dex: Dex, me: BattleCreature, foes: Foe[]): number {
  let total = 0;
  for (const f of foes) {
    const best = Math.max(0, ...threatMoves(dex, f.c).map((m) => dmgFraction(state, dex, f.c, me, m, false)));
    total += best;
  }
  return total;
}

function bestAttack(state: BattleState, dex: Dex, me: BattleCreature, foe: BattleCreature): number {
  return Math.max(0, ...me.moves.filter((m) => m.pp > 0).map((m) => dmgFraction(state, dex, me, foe, dex.moves[m.id], false)));
}

export class Bot {
  private rng: Rng;
  private lastSwitch = new Map<number, number>();
  private smart: boolean;
  readonly personality: Personality;

  /** `personality` (hard only) is drawn from the seed unless given. */
  constructor(private dex: Dex, seed: number, public level: BotLevel = 'hard', personality?: Personality) {
    this.rng = new Rng({ rng: seed | 0 });
    this.smart = level === 'hard';
    this.personality = this.smart ? personality ?? PERSONALITIES[this.rng.int(PERSONALITIES.length)] : CASUAL;
  }

  private fuzz(v: number) {
    const { noise } = this.personality;
    return v * (1 + (this.rng.next() - 0.5) * noise) + (this.rng.next() - 0.5) * noise * 0.2;
  }

  /** Picks a complete, legal choice for the side. */
  choose(state: BattleState, side: SideId): SideChoice {
    const dex = this.dex;
    const req = getRequest(state, dex, side);
    const mine = state.sides[side];
    const foeSide = state.sides[foeOf(side)];
    const foes: Foe[] = foeSide.active
      .map((idx, slot) => ({ pos: { side: foeOf(side), slot }, c: idx === null ? null : foeSide.team[idx] }))
      .filter((f): f is Foe => !!f.c && !f.c.fainted);
    const used = new Set<number>();
    const planned = new Map<number, number>(); // foe slot -> HP already planned to be dealt this turn
    let protectUsed = false;
    let weatherSet = false;
    // One oath per side. The bot only reads whether one is pending, never when it lands.
    let oathPending = !!state.oaths?.some((o) => o.side === side);
    let megaUsed = false;
    let duetPlanned = false; // Arcana: the partner already picked a duet move this turn

    const bench = () => req.switchTargets.filter((t) => !used.has(t));

    const benchScore = (idx: number) => {
      const b = mine.team[idx];
      const off = foes.length ? Math.max(...foes.map((f) => Math.min(1.2, bestAttack(state, dex, b, f.c)))) : 0;
      const threat = foes.length ? threatTo(state, dex, b, foes) : 0;
      return off - threat * 0.9 + (b.hp / b.maxHp) * 0.3;
    };

    return req.slots.map((slot, i): SlotChoice => {
      if (!slot.needed) return { type: 'pass' };
      const me = mine.team[slot.teamIndex!];
      if (slot.forceSwitch) {
        // Near-equal replacements are a coin toss, so the send-out order is not fixed.
        const to = bench().map((t) => ({ t, score: this.fuzz(benchScore(t)) })).sort((a, b) => b.score - a.score)[0].t;
        used.add(to);
        return { type: 'switch', to };
      }
      const ally = state.activeCount > 1 ? mine.team[mine.active[1 - i] ?? -1] : undefined;
      const allyOk = ally && !ally.fainted ? ally : undefined;
      const usable = usableMoves(me, dex);
      const style = this.personality;
      const weather = state.weather?.type ?? null;
      /** Stat stages a foe has set up: the reason to hit it, or to undo them, right now. */
      const setUp = (c: BattleCreature) => (this.smart ? (['atk', 'spa', 'spe', 'def', 'spd'] as const).reduce((n, k) => n + Math.max(0, c.boosts[k]), 0) : 0);
      const threat = threatTo(state, dex, me, foes);
      const myHp = me.hp / me.maxHp;
      // Own speed uses the real formula (stat stages, Choice Scarf, paralysis); the foe's item is
      // unknown (hidden information), so its speed estimate ignores held items.
      const mySpeed = effectiveSpeed(me, dex, state.weather?.type ?? null);
      const foeFaster = (f: Foe) => f.c.stats.spe * (f.c.boosts.spe >= 0 ? (2 + f.c.boosts.spe) / 2 : 2 / (2 - f.c.boosts.spe)) * (f.c.status === 'paralysis' ? 0.5 : 1) > mySpeed;

      let best: { score: number; choice: SlotChoice; plan?: [number, number][] } = { score: -Infinity, choice: { type: 'move', move: 0 } };
      const consider = (score: number, choice: SlotChoice, plan?: [number, number][]) => {
        const s = this.fuzz(score);
        if (s > best.score) best = { score: s, choice, plan };
      };

      if (slot.struggle) {
        consider(0, { type: 'move', move: 0, target: foes[0]?.pos.slot });
      } else {
        slot.moves.forEach((sm) => {
          if (!usable[sm.index]) return;
          const move = dex.moves[sm.id];
          // Moves that would simply fail right now.
          if (this.smart && move.fakeOut && me.turnsOnField > 0) return;
          if (this.smart && move.special === 'dream-eater' && !foes.some((f) => f.c.status === 'sleep')) return;
          if (this.smart && (sm.id === 'snore' || move.special === 'sleep-talk') && me.status !== 'sleep') return;
          const targetsFor = (): { foes: Foe[]; ally: boolean; self: boolean }[] => {
            switch (move.target) {
              case 'opponent': return foes.map((f) => ({ foes: [f], ally: false, self: false }));
              case 'allOpponents': return [{ foes, ally: false, self: false }];
              case 'allAdjacent': return [{ foes, ally: !!allyOk, self: false }];
              case 'self': return [{ foes: [], ally: false, self: true }];
              case 'ally': return allyOk ? [{ foes: [], ally: true, self: false }] : [];
              case 'field': case 'userSide': return [{ foes: [], ally: false, self: false }];
              case 'foeSide': return [{ foes, ally: false, self: false }];
              case 'userAndAllies': return [{ foes: [], ally: false, self: true }];
            }
          };
          for (const t of targetsFor()) {
            if (move.category !== 'status') {
              if (!t.foes.length) continue;
              if (move.oath) {
                // A late hit: worth less than an immediate one, nothing while another oath is pending,
                // and risky when the user may be forced to leave.
                const f = t.foes[0];
                const frac = Math.min(1, dmgFraction(state, dex, me, f.c, move, false));
                consider(oathPending ? -1 : frac * style.damage * (threat >= 1 ? 0.2 : 0.55), { type: 'move', move: sm.index, target: f.pos.slot });
                continue;
              }
              const spread = t.foes.length + (t.ally ? 1 : 0) > 1;
              let score = 0;
              const plan: [number, number][] = [];
              for (const f of t.foes) {
                const frac = dmgFraction(state, dex, me, f.c, move, spread);
                const already = (planned.get(f.pos.slot) ?? 0) / f.c.hp;
                const eff = Math.min(frac, Math.max(0, 1 - already)); // don't overkill what partner already finishes
                let v = eff * style.damage * (1 + Math.min(0.4, 0.1 * setUp(f.c))); // punish free set-up
                if (move.special === 'dream-eater' && this.smart && f.c.status !== 'sleep') v = 0;
                if (eff > 0 && frac >= 1 - already - 0.02) {
                  v += style.ko; // a knockout
                  if (me.debt && state.turn > me.debt.turn) v += 0.4; // Arcana: and it cancels the debt
                  if (move.priority > 0 || !foeFaster(f)) v += 0.35; // and it lands before the foe acts
                  // About to be knocked out by a faster foe: only priority gets the last word.
                  if (this.smart && move.priority > 0 && threat >= 1 && foeFaster(f)) v += 0.4;
                }
                if (move.status && !f.c.status && !statusImmune(f.c, move.status, state.weather?.type ?? null)) v += 0.06 * ((move.statusChance ?? 100) / 100);
                if (move.boosts) v += 0.04;
                score += v;
                plan.push([f.pos.slot, frac * f.c.hp]);
              }
              if (t.ally && allyOk) {
                const frac = dmgFraction(state, dex, me, allyOk, move, spread);
                score -= frac * 1.4 + (frac >= 1 ? 0.8 : 0);
              }
              if (move.debt) {
                // Arcana: the HP paid back later; nothing is paid when this ends the battle.
                const dealt = plan.reduce((n, [s_, hp]) => n + Math.min(hp, foes.find((f) => f.pos.slot === s_)?.c.hp ?? 0), 0);
                const cost = (dealt * DEBT_FRACTION[move.debt]) / me.hp;
                const winsNow = foeSide.team.filter((x) => !x.fainted).every((x) => plan.some(([s_, hp]) => foeSide.active[s_] === x.teamIndex && hp >= x.hp));
                if (!winsNow) score -= Math.min(1, cost) * 0.4 + (cost >= 1 ? 0.3 : 0);
              }
              if (move.duet && allyOk) score += duetPlanned ? (move.duet === 'downbeat' ? 0.08 : 0.2) : allyOk.moves.some((m) => dex.moves[m.id]?.duet) ? 0.05 : 0;
              if (move.drain) score += (move.drain * score * 0.3) * (1 - myHp);
              if (move.recoil) score -= move.recoil * score * 0.5;
              if (this.smart) {
                const finishes = plan.some(([slot_, hp]) => hp >= (foes.find((f) => f.pos.slot === slot_)?.c.hp ?? Infinity));
                // A turn spent recharging or charging is only worth it for a knockout.
                if (move.recharge && !finishes) score *= 0.65;
                if (move.charge && me.charging !== sm.id && !(move.sunSkip && weather === 'heatwave')) score *= 0.55;
                if (move.recoil && move.recoil >= 1) score -= myHp * 0.9; // it costs the user its life
                if (move.special === 'focus-punch' && threat > 0.15) score *= 0.4;
                if (move.suckerPunch) score *= 0.85;
                if (move.pivot && bench().length && (threat > 0.5 || score < 0.35)) score += style.pivot;
              }
              if (move.selfBoosts && Object.values(move.selfBoosts).some((v) => (v ?? 0) < 0)) score -= 0.12;
              if (this.smart && move.target === 'opponent' && t.foes.length === 1 && state.activeCount > 1) {
                // In Doubles prefer the target that is easier to knock out or more dangerous.
                const f = t.foes[0];
                score += (1 - f.c.hp / f.c.maxHp) * 0.12;
              }
              consider(score, { type: 'move', move: sm.index, target: t.foes.length === 1 ? t.foes[0].pos.slot : 0 }, plan);
              continue;
            }
            // ---- status moves
            let score = 0;
            const foeSideId = foeOf(side);
            const hasSpecialHeal = move.special === 'roost' || move.special === 'rest' || move.special === 'wish' || move.special === 'life-dew' || move.special === 'jungle-healing';
            if (move.hazard) {
              const hz = state.hazards[foeSideId];
              const layers = move.hazard === 'spikes' ? hz.spikes : move.hazard === 'toxicSpikes' ? hz.toxicSpikes : hz[move.hazard] ? 1 : 0;
              const max = move.hazard === 'spikes' ? 3 : move.hazard === 'toxicSpikes' ? 2 : 1;
              const reserves = foeSide.team.filter((x) => !x.fainted && !foeSide.active.includes(x.teamIndex)).length;
              score = layers >= max || reserves === 0 ? -1 : Math.min(0.55, 0.12 * reserves + 0.1) * style.disruption;
            } else if (move.field) {
              const f = move.field;
              const mineCond = state.conditions[side];
              const sideField = ['reflect', 'lightScreen', 'auroraVeil', 'safeguard', 'mist', 'luckyChant', 'tailwind'].includes(f);
              if (sideField && mineCond[f as keyof typeof mineCond] > 0) score = -1;
              else if (f === 'reflect' || f === 'lightScreen' || f === 'auroraVeil') score = f === 'auroraVeil' && state.weather?.type !== 'frostfall' ? -1 : 0.3 + threat * 0.15;
              else if (f === 'tailwind') score = foes.some(foeFaster) ? 0.35 : 0.1;
              else if (f === 'trickRoom') {
                const slower = foes.length > 0 && foes.every(foeFaster);
                score = state.rooms.trickRoom > 0 ? (slower ? -0.5 : 0.3) : slower ? 0.4 : -0.3;
              } else score = state.terrain || state.rooms[f as keyof typeof state.rooms] ? -0.2 : 0.08;
            } else if (hasSpecialHeal) {
              const missing = 1 - myHp;
              score = move.special === 'wish' ? missing * 0.9 - 0.1 : missing > 0.3 ? missing * 1.7 * style.recovery - threat * 0.25 * style.caution : -0.5;
            } else if (move.special === 'substitute') {
              score = me.substitute > 0 || myHp < 0.5 ? -1 : 0.15 + (foes.some((f) => f.c.status === 'sleep') ? 0.3 : 0);
            } else if (move.confuseChance && !move.special) {
              score = foes.reduce((n, f) => n + (f.c.confusedTurns > 0 ? 0 : 0.4 * (f.c.hp / f.c.maxHp)), 0);
            } else if (move.leechSeed) {
              score = foes.reduce((n, f) => n + (f.c.seeded || f.c.types.includes('Grass') ? 0 : 0.35), 0);
            } else if (this.smart && (move.special === 'haze' || move.forceSwitch)) {
              const stages = Math.max(0, ...(t.foes.length ? t.foes : foes).map((f) => setUp(f.c)));
              score = stages >= 2 ? 0.25 * stages * style.disruption : -0.2;
            } else if (move.taunt || move.encore || move.disable || move.torment) {
              // Worth more while the foe is fresh, when it has the most set-up and support left to lose.
              score = 0.12 * style.disruption * (move.taunt && foes.some((f) => f.c.hp === f.c.maxHp && !f.c.tauntedTurns) ? 1.8 : 1);
            } else if (move.special && !move.protect && !move.selfBoosts) {
              score = 0.05;
            } else if (move.protect) {
              if (protectUsed || me.protectCount > 0) score = -1;
              else {
                score = 0.04;
                if (this.smart) {
                  if (threat > 0.7 && foes.some(foeFaster)) score += 0.35;
                  if (foes.some((f) => f.c.status === 'burn' || f.c.status === 'poison') && me.hp >= me.maxHp * 0.4) score += 0.25;
                  if (state.weather && state.weather.turns <= 2) score += 0.1;
                  score *= style.recovery;
                }
              }
            } else if (move.heal) {
              const target = t.ally ? allyOk! : me;
              const missing = 1 - target.hp / target.maxHp;
              const gain = Math.min(move.heal, missing);
              score = gain > 0.15 ? gain * 1.7 * style.recovery * (target.hp / target.maxHp < 0.5 ? 1.5 : 1) - threat * 0.25 * style.caution : -0.5;
              if (threat >= 1 && gain < move.heal * 0.9) score -= 0.3; // healing would not outpace the damage
            } else if (move.weather) {
              if (weatherSet || state.weather?.type === move.weather) score = -0.5;
              else {
                const mineBoost = [me, allyOk].filter((x): x is BattleCreature => !!x).reduce((n, c) => n + c.moves.filter((m) => {
                  const md = dex.moves[m.id];
                  return md.category !== 'status' && ((move.weather === 'heatwave' && md.type === 'Fire') || (move.weather === 'downpour' && md.type === 'Water')
                    || (move.weather === 'deepnight' && md.type === 'Dark') || (move.weather === 'fog' && md.type === 'Ghost'));
                }).length, 0);
                score = 0.12 + mineBoost * 0.18;
                if (state.weather) score -= 0.05;
              }
            } else {
              if (move.status && t.foes.length) {
                for (const f of t.foes) {
                  if (f.c.status || statusImmune(f.c, move.status, state.weather?.type ?? null)) continue;
                  if (move.status === 'sleep' && foes.some((x) => x.c.status === 'sleep')) continue; // sleep clause
                  const acc = move.accuracy === true ? 1 : move.accuracy / 100;
                  const worth = { sleep: 0.8, paralysis: foeFaster(f) ? 0.65 : 0.4, burn: f.c.stats.atk > f.c.stats.spa ? 0.6 : 0.2, poison: 0.4, freeze: 0.5 }[move.status];
                  score += worth * acc * (f.c.hp / f.c.maxHp) * style.disruption;
                }
              }
              if (move.boosts && t.foes.length) {
                for (const f of t.foes) for (const [stat, v] of Object.entries(move.boosts)) {
                  if ((v ?? 0) < 0 && (f.c.boosts[stat as 'atk'] ?? 0) > -2) score += 0.1 * -(v ?? 0) * (stat === 'spe' && !foeFaster(f) ? 0.3 : 1);
                }
              }
              // Swords Dance and friends carry `selfBoosts`; a few self-targeted moves use `boosts`.
              const raises = t.self ? move.selfBoosts ?? move.boosts : undefined;
              if (raises) {
                const safe = myHp > 0.55 && threat * style.caution < 0.55;
                for (const [stat, v] of Object.entries(raises)) {
                  const cur = me.boosts[stat as 'atk'] ?? 0;
                  if ((v ?? 0) <= 0 || cur >= 2) continue;
                  const physical = me.stats.atk >= me.stats.spa;
                  const useful = stat === 'atk' ? (physical ? 1 : 0.2) : stat === 'spa' ? (physical ? 0.2 : 1) : stat === 'spe' ? 0.6 : stat === 'def' || stat === 'spd' ? 0.5 : 0.3;
                  score += (safe ? 0.22 : 0.02) * (v ?? 0) * useful * (1 - cur / 6) * style.setup;
                }
              }
              if (!t.foes.length && !t.self && !t.ally && !move.weather && move.special !== 'haze') score = -0.2;
            }
            consider(score, { type: 'move', move: sm.index, target: t.foes.length === 1 ? t.foes[0].pos.slot : 0 });
          }
        });
      }

      // ---- switching (hard only): leave a bad matchup for a clearly better creature
      const canSwitch = bench().length > 0 && !slot.trapped && !slot.charging;
      if (this.smart && canSwitch && foes.length && !slot.struggle) {
        const lastTurn = this.lastSwitch.get(me.teamIndex) ?? -9;
        const recently = state.turn - lastTurn < 3;
        const noGoodMove = best.score < 0.3;
        const doomed = threat >= 1 && best.score < 1.0;
        // Hard-walled: nothing here can dent what is in front of it.
        const walled = foes.every((f) => bestAttack(state, dex, me, f.c) < 0.2);
        if ((noGoodMove || doomed || walled) && !recently && myHp > 0.2) {
          const cur = benchScore(me.teamIndex);
          // Don't throw away its own set-up lightly; an unused Mega makes it better than it looks.
          const invested = 0.15 * setUp(me) + (slot.mega === 'available' ? 0.3 : 0);
          for (const idx of bench()) {
            const gain = benchScore(idx) - cur;
            const value = gain * 0.9 - 0.3 + (doomed ? 0.25 : 0) + (walled ? 0.15 : 0) - invested - (me.debt ? me.debt.amount / me.maxHp / 2 : 0);
            if (value > style.switchMargin) consider(value + 0.3, { type: 'switch', to: idx });
          }
        }
      }

      if (best.choice.type === 'switch') {
        used.add(best.choice.to);
        this.lastSwitch.set(me.teamIndex, state.turn);
        this.lastSwitch.set(best.choice.to, state.turn); // the newcomer does not bounce straight back
      } else if (best.choice.type === 'move' && !slot.struggle) {
        const md = dex.moves[slot.moves[best.choice.move].id];
        if (md.protect) protectUsed = true;
        if (md.oath) oathPending = true;
        if (md.duet) duetPlanned = true;
        if (md.weather) weatherSet = true;
        for (const [fs, hp] of best.plan ?? []) planned.set(fs, (planned.get(fs) ?? 0) + hp);
      }
      // Mega Evolve whenever it is possible (one per turn; the engine allows one per battle).
      if (best.choice.type === 'move' && slot.mega === 'available' && !megaUsed) {
        megaUsed = true;
        return { ...best.choice, mega: true };
      }
      return best.choice;
    });
  }
}
