// "Rival" AI level: builds a team that counter-picks the player's team.
//
// This is the one place where the computer deliberately reads the player's sets, and only
// BEFORE the battle (PvE, the player is told so in the UI). During the battle the Rival is as
// blind as any other opponent. Pure and deterministic for a given (player team, seed, rules).
//
// Scoring uses the engine's own damage formula (stats, natures, items, abilities) plus the
// ability immunities the engine applies.
import {
  blockedClass, blockedRegion, buildBotTeam, dexForRules, buildCreature, calcDamage, classifyRole, CONDITIONAL, giveItems,
  HAMPERED, pickNature, Rng, typeEffectiveness, utilityValue, validateTeam,
  type BattleCreature, type Dex, type MoveData, type Species, type TeamMemberSet, type TeamRules, type TeamSet, type TypeName,
} from '@arena/shared';

/** Abilities that make their holder immune to a whole attacking type (mirrors the engine). */
export const IMMUNITY: Record<string, TypeName> = {
  levitate: 'Ground', eelevate: 'Ground', 'earth-eater': 'Ground', 'flash-fire': 'Fire', 'well-baked-body': 'Dark',
  'water-absorb': 'Water', 'storm-drain': 'Water', 'dry-skin': 'Water',
  'volt-absorb': 'Electric', 'motor-drive': 'Electric', 'lightning-rod': 'Electric', 'sap-sipper': 'Grass',
};

/** How many of the best candidates each slot is drawn from. */
const POOL = 10;
/** Damage taken weighs a little more than damage dealt. */
const THREAT_WEIGHT = 1.5;

/** Type multiplier of a move against a creature, ability immunities included. */
function effectiveness(move: MoveData, def: BattleCreature): number {
  if (IMMUNITY[def.ability] === move.type) return 0;
  return typeEffectiveness(move.type, def.types);
}

/** Attacks the computer can rely on: real power, no setup turn, no self-KO, no special condition. */
const reliable = (m: MoveData | undefined): m is MoveData => !!m && m.category !== 'status' && m.power > 0
  && !m.damageRule && !m.charge && !m.recharge && !(m.recoil && m.recoil >= 1) && (CONDITIONAL[m.id] ?? 1) >= 0.75;

/** Expected fraction of the defender's max HP removed by one use (no crit, average roll). */
function hit(dex: Dex, att: BattleCreature, def: BattleCreature, move: MoveData): number {
  const eff = effectiveness(move, def);
  if (eff === 0) return 0;
  const item = (c: BattleCreature) => (c.item ? dex.items[c.item] ?? null : null);
  const r = calcDamage({
    attacker: { ...att, item: item(att) }, defender: { ...def, item: item(def) },
    move, crit: false, roll: 92, spread: false, weather: null, effectiveness: eff,
  });
  const acc = move.accuracy === true ? 1 : move.accuracy / 100;
  const hits = move.multiHit ? (move.multiHit[0] === move.multiHit[1] ? move.multiHit[0] : 3.1) : 1;
  return (r.damage * acc * hits) / def.maxHp;
}

interface Threat { move: MoveData; weight: number }

/** What a player creature is likely to attack with: its damaging moves, plus its STAB types. */
function threatsOf(dex: Dex, c: BattleCreature): Threat[] {
  const carried = c.moves.map((m) => dex.moves[m.id]).filter((m) => m && m.category !== 'status' && m.power > 0);
  const category = c.stats.atk >= c.stats.spa ? 'physical' : 'special';
  const stab: Threat[] = c.types.map((type) => ({
    weight: 0.8,
    move: { id: 'stab-guess', name: 'STAB', type, category, power: 80, accuracy: 100, pp: 10, priority: 0, target: 'opponent' },
  }));
  return [...carried.map((move) => ({ move, weight: 1 })), ...stab];
}

/** A species' best reliable attack of each type (by rough power), to keep scoring cheap. */
function attacksByType(dex: Dex, s: Species): MoveData[] {
  const rough = (m: MoveData) => m.power * (s.types.includes(m.type) ? 1.5 : 1)
    * (m.category === 'physical' ? s.baseStats.atk : s.baseStats.spa) * (m.accuracy === true ? 1 : m.accuracy / 100)
    * (m.multiHit ? (m.multiHit[0] + m.multiHit[1]) / 2 : 1)
    * (m.selfBoosts && Object.values(m.selfBoosts).some((v) => (v ?? 0) < 0) ? 0.8 : 1)
    * (m.recoil ? 0.9 : 1) * (CONDITIONAL[m.id] ?? 1);
  const best = new Map<TypeName, MoveData>();
  for (const id of s.learnset) {
    const m = dex.moves[id];
    if (!reliable(m)) continue;
    const cur = best.get(m.type);
    if (!cur || rough(m) > rough(cur)) best.set(m.type, m);
  }
  return [...best.values()];
}

interface Candidate {
  s: Species;
  creature: BattleCreature;
  /** Matchup value against each player member (about -1.2 .. 1.3). */
  pair: number[];
  base: number;
}

function score(dex: Dex, s: Species, player: BattleCreature[], threats: Threat[][]): Candidate {
  const nature = s.baseStats.atk >= s.baseStats.spa ? 'adamant' : 'modest';
  const creature = buildCreature(dex, { species: s.id, moves: [], item: '', ability: s.abilities?.[0], nature }, 1, 0);
  const attacks = attacksByType(dex, s);
  const pair = player.map((p, i) => {
    let offense = 0;
    let superEffective = false;
    for (const m of attacks) {
      offense = Math.max(offense, hit(dex, creature, p, m));
      superEffective ||= effectiveness(m, p) > 1;
    }
    const threat = Math.max(0, ...threats[i].map((t) => t.weight * hit(dex, p, creature, t.move)));
    const faster = creature.stats.spe > p.stats.spe;
    return Math.min(1, offense) - THREAT_WEIGHT * Math.min(1.2, threat)
      + (superEffective ? 0.15 : 0) + (faster ? (offense >= 0.5 ? 0.15 : 0.07) : 0);
  });
  const bst = Object.values(s.baseStats).reduce((a, b) => a + b, 0);
  const base = pair.reduce((a, b) => a + b, 0) / pair.length + bst / 2000 + s.baseStats.spe / 2000;
  return { s, creature, pair, base };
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

/** Four moves: the three that together hurt the player's team most, then utility or a fourth angle. */
function counterMoves(dex: Dex, rng: Rng, c: Candidate, player: BattleCreature[]): string[] {
  const attacks = attacksByType(dex, c.s);
  const chosen: string[] = [];
  const covered = player.map(() => 0);
  const pickAttack = () => {
    let best: { m: MoveData; value: number } | null = null;
    for (const m of attacks) {
      if (chosen.includes(m.id)) continue;
      const dmg = player.map((p) => Math.min(1, hit(dex, c.creature, p, m)));
      const value = dmg.reduce((n, d, i) => n + Math.max(0, d - covered[i]) + d * 0.1, 0);
      if (!best || value > best.value) best = { m, value };
    }
    if (!best) return;
    chosen.push(best.m.id);
    player.forEach((p, i) => (covered[i] = Math.max(covered[i], Math.min(1, hit(dex, c.creature, p, best!.m)))));
  };
  for (let i = 0; i < 3; i++) pickAttack();
  const utility = c.s.learnset.filter((id) => dex.moves[id] && utilityValue(c.s, dex.moves[id]) >= 0.7);
  if (utility.length && rng.chance(1, 2)) {
    chosen.push(utility[weightedIndex(rng, utility.map((id) => utilityValue(c.s, dex.moves[id]) ** 3))]);
  } else pickAttack();
  // Sparse learnsets: fill with whatever is left.
  for (const id of c.s.learnset) {
    if (chosen.length >= 4) break;
    if (dex.moves[id] && !chosen.includes(id)) chosen.push(id);
  }
  return chosen;
}

/**
 * Builds the Rival's team against `player`. Species are picked one at a time: each slot scores the
 * remaining species by their overall matchup plus how much they improve on the members the team
 * does not answer yet, then draws (seeded, rank-weighted) from the best ones.
 * Members are ordered so that the opener(s) answer the player's opener(s).
 */
export function buildCounterTeam(dex: Dex, playerTeam: TeamSet, seed: number, name = 'Arena AI', rules?: TeamRules): TeamSet {
  dex = dexForRules(rules, dex);
  const rng = new Rng({ rng: (seed ^ 0x5eed1e55) | 0 });
  const player = playerTeam.members.map((m, i) => buildCreature(dex, m, 0, i));
  const threats = player.map((p) => threatsOf(dex, p));
  let pool = Object.values(dex.species)
    .filter((s) => !blockedClass(s.id, rules) && !blockedRegion(s.id, rules) && !HAMPERED.includes(s.abilities?.[0] ?? ''))
    .filter((s) => s.learnset.filter((m) => dex.moves[m] && dex.moves[m].category !== 'status').length >= 3)
    .map((s) => score(dex, s, player, threats));

  const picked: Candidate[] = [];
  const answered = player.map(() => -0.5);
  const typeCount = new Map<TypeName, number>();
  while (picked.length < 6 && pool.length) {
    const balanced = pool.filter((c) => c.s.types.every((t) => (typeCount.get(t) ?? 0) < 2));
    const value = (c: Candidate) => c.base + c.pair.reduce((n, v, i) => n + Math.max(0, v - answered[i]), 0) / 3;
    const top = (balanced.length ? balanced : pool)
      .map((c) => ({ c, v: value(c) }))
      .sort((a, b) => b.v - a.v || a.c.s.id.localeCompare(b.c.s.id))
      .slice(0, POOL);
    const { c } = top[weightedIndex(rng, top.map((_, i) => POOL + 2 - i))];
    picked.push(c);
    pool = pool.filter((x) => x.s.id !== c.s.id);
    c.pair.forEach((v, i) => (answered[i] = Math.max(answered[i], v)));
    for (const t of c.s.types) typeCount.set(t, (typeCount.get(t) ?? 0) + 1);
  }

  // Openers: the best answer to the player's first creature, then (Doubles) to their second.
  for (const slot of [0, 1]) {
    let best = slot;
    for (let i = slot + 1; i < picked.length; i++) if (picked[i].pair[slot] > picked[best].pair[slot]) best = i;
    [picked[slot], picked[best]] = [picked[best], picked[slot]];
  }

  const members: TeamMemberSet[] = picked.map((c) => ({
    species: c.s.id, moves: counterMoves(dex, rng, c, player), item: '', ability: c.s.abilities?.[0], nature: pickNature(rng, c.s),
  }));
  giveItems(dex, rng, members, members.map((m) => classifyRole(dex, m)), 'hard');
  const v = validateTeam(dex, { name, members }, rules);
  return v.ok ? v.team : buildBotTeam(dex, seed, name, 'hard', rules);
}

// ---------------------------------------------------------------- report

export interface MatchupRow {
  species: string;
  /** Opponent creatures with a super-effective damaging move against this player creature. */
  weakTo: string[];
  /** Opponent creatures that resist (or are immune to) every STAB type of this player creature. */
  resistedBy: string[];
}

export interface MatchupReport {
  rows: MatchupRow[];
  /** Player creatures weak to at least one opponent creature. */
  weakCount: number;
  /** (player, opponent) pairs where the opponent has a super-effective move, out of 36. */
  superEffectivePairs: number;
  /** Mean type multiplier of the player's damaging moves against the opponent team. */
  playerMeanEffectiveness: number;
}

/** Type-coverage numbers of an opponent team against the player's team (for logs and tests). */
export function matchupReport(dex: Dex, playerTeam: TeamSet, opponent: TeamSet): MatchupReport {
  const build = (t: TeamSet) => t.members.map((m, i) => buildCreature(dex, m, 0, i));
  const [player, foes] = [build(playerTeam), build(opponent)];
  const damaging = (c: BattleCreature) => c.moves.map((m) => dex.moves[m.id]).filter((m) => m.category !== 'status' && m.power > 0);
  let sum = 0;
  let n = 0;
  const rows = player.map((p): MatchupRow => {
    for (const m of damaging(p)) {
      for (const f of foes) {
        sum += effectiveness(m, f);
        n++;
      }
    }
    return {
      species: p.species,
      weakTo: foes.filter((f) => damaging(f).some((m) => effectiveness(m, p) > 1)).map((f) => f.species),
      resistedBy: foes.filter((f) => p.types.every((t) => IMMUNITY[f.ability] === t || typeEffectiveness(t, f.types) < 1)).map((f) => f.species),
    };
  });
  return {
    rows,
    weakCount: rows.filter((r) => r.weakTo.length).length,
    superEffectivePairs: rows.reduce((a, r) => a + r.weakTo.length, 0),
    playerMeanEffectiveness: n ? sum / n : 1,
  };
}
