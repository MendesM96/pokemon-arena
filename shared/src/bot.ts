// Computer opponent. Pure and deterministic for a given seed.
// It plays fair: it reads its own team, and about the opponent only what a human could see
// (species, types, HP, status, stat stages, and the moves that were revealed by using them).
import { calcDamage } from './damage';
import { typeEffectiveness } from './typechart';
import { NATURE_LIST } from './data/natures';
import { effectiveSpeed, foeOf, getRequest, statusImmune, usableMoves } from './engine';
import { Rng } from './rng';
import type {
  BattleCreature, BattleState, Dex, MoveData, Pos, SideChoice, SideId, SlotChoice, TeamMemberSet, TeamSet, TypeName,
} from './types';
import { TEAM_SIZE, validateTeam } from './validate';
import { randomTeam } from './teams';
import { blockedClass, type TeamRules } from './data/rarity';
import { blockedRegion } from './data/regions';

export type BotLevel = 'normal' | 'hard';

// ---------------------------------------------------------------- team building

const bst = (s: { baseStats: Record<string, number> }) => Object.values(s.baseStats).reduce((a, b) => a + b, 0);

/** A nature that boosts the creature's better attacking stat, drawn from the rng (never one that lowers Speed). */
function pickNature(rng: Rng, s: { baseStats: { atk: number; spa: number } }): string {
  const up = s.baseStats.atk >= s.baseStats.spa ? 'atk' : 'spa';
  const fitting = NATURE_LIST.filter((n) => n.up === up && n.down !== 'spe');
  return fitting.length ? fitting[rng.int(fitting.length)].id : NATURE_LIST[0].id;
}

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
  const drawback = (m.recoil ? 0.85 : 1) * (m.selfBoosts && Object.values(m.selfBoosts).some((v) => (v ?? 0) < 0) ? 0.8 : 1);
  return m.power * stab * fit * acc * spread * drawback + (m.priority > 0 ? 12 : 0);
}

/** A sensible team. Hard: strong, varied creatures. Normal: a truly random roster. Both get good attacks, utility moves and fitting items. */
export function buildBotTeam(dex: Dex, seed: number, name = 'Bot Team', level: BotLevel = 'hard', rules?: TeamRules): TeamSet {
  const rng = new Rng({ rng: seed | 0 });
  const pool = Object.values(dex.species)
    .filter((s) => !blockedClass(s.id, rules) && !blockedRegion(s.id, rules))
    .filter((s) => s.learnset.filter((m) => dex.moves[m]?.category !== 'status').length >= 3)
    .map((s) => ({ s, score: level === 'hard' ? bst(s) * (0.8 + rng.next() * 0.4) : rng.next() }))
    .sort((a, b) => b.score - a.score);
  const picked: typeof pool = [];
  const typeCount = new Map<TypeName, number>();
  for (const c of pool) {
    if (picked.length >= TEAM_SIZE) break;
    if (c.s.types.some((t) => (typeCount.get(t) ?? 0) >= 2)) continue;
    picked.push(c);
    for (const t of c.s.types) typeCount.set(t, (typeCount.get(t) ?? 0) + 1);
  }
  for (const c of pool) if (picked.length < TEAM_SIZE && !picked.includes(c)) picked.push(c);

  const members: TeamMemberSet[] = picked.map(({ s }) => {
    const attacks = s.learnset
      .filter((m) => dex.moves[m] && dex.moves[m].category !== 'status')
      .sort((a, b) => attackValue(dex, s.id, b) - attackValue(dex, s.id, a));
    const chosen: string[] = [];
    const usedTypes = new Set<TypeName>();
    for (const m of attacks) {
      if (chosen.length >= 3) break;
      if (usedTypes.has(dex.moves[m].type)) continue; // coverage: different types
      chosen.push(m);
      usedTypes.add(dex.moves[m].type);
    }
    const util = s.learnset.filter((m) => dex.moves[m]?.category === 'status');
    const pick = (pred: (m: MoveData) => boolean) => util.find((m) => !chosen.includes(m) && pred(dex.moves[m]));
    const extra = pick((m) => !!m.protect) ?? pick((m) => !!m.heal && m.target === 'self') ?? pick((m) => m.status === 'sleep' || m.status === 'paralysis')
      ?? pick((m) => !!m.boosts && m.target === 'self');
    if (extra) chosen.push(extra);
    for (const m of [...attacks, ...util]) {
      if (chosen.length >= 4) break;
      if (!chosen.includes(m)) chosen.push(m);
    }
    return { species: s.id, moves: chosen.slice(0, 4), item: '', ability: s.abilities?.[0], nature: pickNature(rng, s) };
  });

  // Items: boosters matching a creature's best attack type, durable creatures get survival/healing items.
  const taken = new Set<string>();
  const give = (m: TeamMemberSet, id: string) => {
    if (dex.items[id] && !taken.has(id)) {
      m.item = id;
      taken.add(id);
      return true;
    }
    return false;
  };
  const byBulk = [...members].sort((a, b) => {
    const bulk = (x: TeamMemberSet) => { const s = dex.species[x.species].baseStats; return s.hp + s.def + s.spd; };
    return bulk(b) - bulk(a);
  });
  const defensiveItems = ['focus-sash', 'leftovers', 'sitrus-berry'];
  for (const m of byBulk.slice(0, 3)) for (const id of defensiveItems) if (give(m, id)) break;
  for (const m of members) {
    if (m.item) continue;
    const top = m.moves.map((x) => dex.moves[x]).filter((x) => x.category !== 'status').sort((a, b) => b.power - a.power)[0];
    const boost = Object.values(dex.items).find((i) => i.effect.kind === 'typeBoost' && i.effect.type === top?.type && !taken.has(i.id));
    if (boost) give(m, boost.id);
  }
  for (const m of members) {
    if (m.item) continue;
    // Choice items lock the bot into one move, Assault Vest disables its utility move, and
    // self-damaging/healing items (Black Sludge on non-Poison, Sticky Barb, Flame/Toxic Orb)
    // play badly in the bot's hands — hand out a type booster instead.
    const any = Object.keys(dex.items).find((id) => !taken.has(id) && !['choiceAtk', 'choiceSpa', 'choiceSpe', 'assaultVest', 'stickyBarb', 'blackSludge', 'selfStatus'].includes(dex.items[id]!.effect.kind))
      ?? Object.keys(dex.items).find((id) => !taken.has(id))!;
    give(m, any);
  }
  const team = { name, members };
  const v = validateTeam(dex, team, rules);
  return v.ok ? v.team : randomTeam(dex, seed, name, rules);
}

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
  return (r.damage * acc * hits) / def.hp;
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
  private noise: number;
  private smart: boolean;

  constructor(private dex: Dex, seed: number, public level: BotLevel = 'hard') {
    this.rng = new Rng({ rng: seed | 0 });
    this.noise = level === 'hard' ? 0.06 : 1.6;
    this.smart = level === 'hard';
  }

  private fuzz(v: number) {
    return v * (1 + (this.rng.next() - 0.5) * this.noise) + (this.rng.next() - 0.5) * this.noise * 0.2;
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
    let megaUsed = false;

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
        const to = bench().sort((a, b) => benchScore(b) - benchScore(a))[0];
        used.add(to);
        return { type: 'switch', to };
      }
      const ally = state.activeCount > 1 ? mine.team[mine.active[1 - i] ?? -1] : undefined;
      const allyOk = ally && !ally.fainted ? ally : undefined;
      const usable = usableMoves(me, dex);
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
              const spread = t.foes.length + (t.ally ? 1 : 0) > 1;
              let score = 0;
              const plan: [number, number][] = [];
              for (const f of t.foes) {
                const frac = dmgFraction(state, dex, me, f.c, move, spread);
                const already = (planned.get(f.pos.slot) ?? 0) / f.c.hp;
                const eff = Math.min(frac, Math.max(0, 1 - already)); // don't overkill what partner already finishes
                let v = eff;
                if (frac >= 1 - already - 0.02) {
                  v += 0.5; // a knockout
                  if (move.priority > 0 || !foeFaster(f)) v += 0.35; // and it lands before the foe acts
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
              if (move.drain) score += (move.drain * score * 0.3) * (1 - myHp);
              if (move.recoil) score -= move.recoil * score * 0.5;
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
              score = layers >= max || reserves === 0 ? -1 : Math.min(0.55, 0.12 * reserves + 0.1);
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
              score = move.special === 'wish' ? missing * 0.9 - 0.1 : missing > 0.3 ? missing * 1.7 - threat * 0.25 : -0.5;
            } else if (move.special === 'substitute') {
              score = me.substitute > 0 || myHp < 0.5 ? -1 : 0.15 + (foes.some((f) => f.c.status === 'sleep') ? 0.3 : 0);
            } else if (move.confuseChance && !move.special) {
              score = foes.reduce((n, f) => n + (f.c.confusedTurns > 0 ? 0 : 0.4 * (f.c.hp / f.c.maxHp)), 0);
            } else if (move.leechSeed) {
              score = foes.reduce((n, f) => n + (f.c.seeded || f.c.types.includes('Grass') ? 0 : 0.35), 0);
            } else if (move.taunt || move.encore || move.disable || move.torment) {
              score = 0.12;
            } else if (move.special && !move.protect) {
              score = 0.05;
            } else if (move.protect) {
              if (protectUsed || me.protectCount > 0) score = -1;
              else {
                score = 0.04;
                if (this.smart) {
                  if (threat > 0.7 && foes.some(foeFaster)) score += 0.35;
                  if (foes.some((f) => f.c.status === 'burn' || f.c.status === 'poison') && me.hp >= me.maxHp * 0.4) score += 0.25;
                  if (state.weather && state.weather.turns <= 2) score += 0.1;
                }
              }
            } else if (move.heal) {
              const target = t.ally ? allyOk! : me;
              const missing = 1 - target.hp / target.maxHp;
              const gain = Math.min(move.heal, missing);
              score = gain > 0.15 ? gain * 1.7 * (target.hp / target.maxHp < 0.5 ? 1.5 : 1) - threat * 0.25 : -0.5;
              if (threat >= 1 && gain < move.heal * 0.9) score -= 0.3; // healing would not outpace the damage
            } else if (move.weather) {
              if (weatherSet || state.weather?.type === move.weather) score = -0.5;
              else {
                const mineBoost = [me, allyOk].filter((x): x is BattleCreature => !!x).reduce((n, c) => n + c.moves.filter((m) => {
                  const md = dex.moves[m.id];
                  return md.category !== 'status' && ((move.weather === 'heatwave' && md.type === 'Fire') || (move.weather === 'downpour' && md.type === 'Water'));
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
                  score += worth * acc * (f.c.hp / f.c.maxHp);
                }
              }
              if (move.boosts && t.foes.length) {
                for (const f of t.foes) for (const [stat, v] of Object.entries(move.boosts)) {
                  if ((v ?? 0) < 0 && (f.c.boosts[stat as 'atk'] ?? 0) > -2) score += 0.1 * -(v ?? 0) * (stat === 'spe' && !foeFaster(f) ? 0.3 : 1);
                }
              }
              if (move.boosts && t.self) {
                const safe = myHp > 0.55 && threat < 0.55;
                for (const [stat, v] of Object.entries(move.boosts)) {
                  const cur = me.boosts[stat as 'atk'] ?? 0;
                  if ((v ?? 0) <= 0 || cur >= 3) continue;
                  const physical = me.stats.atk >= me.stats.spa;
                  const useful = stat === 'atk' ? (physical ? 1 : 0.2) : stat === 'spa' ? (physical ? 0.2 : 1) : stat === 'spe' ? 0.6 : stat === 'def' || stat === 'spd' ? 0.5 : 0.3;
                  score += (safe ? 0.3 : 0.05) * (v ?? 0) * useful * (1 - cur / 6);
                }
              }
              if (!t.foes.length && !t.self && !t.ally && !move.weather) score = -0.2;
            }
            consider(score, { type: 'move', move: sm.index, target: 0 });
          }
        });
      }

      // ---- switching (hard only): leave a bad matchup for a clearly better creature
      const canSwitch = bench().length > 0 && !slot.trapped;
      if (this.smart && canSwitch && foes.length && !slot.struggle) {
        const lastTurn = this.lastSwitch.get(me.teamIndex) ?? -9;
        const recently = state.turn - lastTurn < 3;
        const noGoodMove = best.score < 0.3;
        const doomed = threat >= 1 && best.score < 1.0;
        if ((noGoodMove || doomed) && !recently && myHp > 0.2) {
          const cur = benchScore(me.teamIndex);
          for (const idx of bench()) {
            const gain = benchScore(idx) - cur;
            const value = gain * 0.9 - 0.3 + (doomed ? 0.25 : 0);
            if (value > 0.12) consider(value + 0.3, { type: 'switch', to: idx });
          }
        }
      }

      if (best.choice.type === 'switch') {
        used.add(best.choice.to);
        this.lastSwitch.set(me.teamIndex, state.turn);
      } else if (best.choice.type === 'move' && !slot.struggle) {
        const md = dex.moves[slot.moves[best.choice.move].id];
        if (md.protect) protectUsed = true;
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
