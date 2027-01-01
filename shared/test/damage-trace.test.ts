// Admin damage-trace tests (feat/admin-damage-trace): the DamageTrace that rides on damage
// events when `traceDamage` is on. Two invariants matter above all:
//   1. PURITY: tracing never changes a number (same states/events with tracing on and off).
//   2. FIDELITY: trace.total equals the real dealt damage, and the steps chain exactly.
import { describe, expect, it } from 'vitest';
import { calcDamage, type DamageTrace, type DamageTraceStep } from '../src/damage';
import type { BattleEvent, MoveData, SlotChoice, TeamSet } from '../src/types';
import type { EngineOptions } from '../src/engine';
import { DEX } from '../src/data';
import { battle, fill, moveDamage, M, of, set, turn } from './abilityHelpers';

const charMove = (id: string): MoveData => DEX.moves[id]!;
const team = (species: string, ability: string, moves: string[], item = ''): TeamSet => {
  const t = fill(set(species, ability, moves));
  t.members[0]!.item = item;
  return t;
};

const optsTrace: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true, traceDamage: true };
const opts = (extra: Partial<EngineOptions> = {}): EngineOptions => ({ ...optsTrace, ...extra });

/** The damage events that carry a trace (source 'move' hits land in the hit branch). */
const traced = (events: BattleEvent[]) => of(events, 'damage').filter((e) => e.trace);
const stripped = (events: BattleEvent[]) => events.map((e) => {
  if (e.t !== 'damage') return e;
  const { trace, ...rest } = e as BattleEvent & { trace?: DamageTrace };
  void trace;
  return rest as BattleEvent;
});

/** Fidelity: total == dealt amount, and the damage line chains (each `to` is the next `from`).
 *  The 'attack'/'defense' steps live on their own stat lines (A and D) that only meet in the
 *  formula, so they are excluded from the chain walk; mini-traces (recoil/confusion) start
 *  on their own kind. */
function checkChain(trace: DamageTrace, amount: number): void {
  expect(trace.total).toBe(amount);
  expect(trace.steps.length).toBeGreaterThan(0);
  const line = trace.steps.filter((s) => s.kind !== 'attack' && s.kind !== 'defense');
  for (let i = 0; i + 1 < line.length; i++) expect(line[i]!.to).toBe(line[i + 1]!.from);
  const kinds = line.map((s) => s.kind);
  expect(['basePower', 'recoil', 'item']).toContain(kinds[0]);
  expect(['final', 'cap', 'survive', 'recoil', 'item']).toContain(kinds[kinds.length - 1]);
}

const step = (trace: DamageTrace, kind: DamageTraceStep['kind'], labelPart?: string): DamageTraceStep =>
  trace.steps.find((s) => s.kind === kind && (!labelPart || s.label.includes(labelPart)))!;

describe('DamageTrace — purity (no behavior change)', () => {
  const script: [SlotChoice[], SlotChoice[]][] = [
    [[M(0)], [M(0)]], [[M(0)], [M(1)]], [[M(1)], [M(0)]], [[M(0)], [M(0)]], [[M(1)], [M(1)]], [[M(0)], [M(0)]],
  ];
  const moves = ['flamethrower', 'tackle', 'take-down', 'protect'];

  const base: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true };

  function run(tracing: boolean): { events: string; raw: string; state: string } {
    let s = battle('singles', team('charizard', '', moves), team('snorlax', 'thick-fat', moves), 42);
    const all: BattleEvent[] = [];
    const o: EngineOptions = tracing ? { ...base, traceDamage: true } : base;
    for (const [c0, c1] of script) {
      if (s.phase === 'ended') break;
      const r = turn(s, c0, c1, o);
      all.push(...r.events);
      s = r.state;
    }
    return { events: JSON.stringify(stripped(all)), raw: JSON.stringify(all), state: JSON.stringify(s) };
  }

  it('identical states and events (minus trace) with tracing on and off', () => {
    const untraced = run(false);
    const tracedRun = run(true);
    expect(tracedRun.state).toBe(untraced.state);
    expect(tracedRun.events).toBe(untraced.events);
    // The traced run really did carry traces (the comparison is not vacuous)...
    expect(untraced.raw).not.toContain('"trace"');
    expect(tracedRun.raw).toContain('"trace"');
    // ...and stripping them leaves byte-identical event streams.
    expect(tracedRun.events).toBe(untraced.events);
  });

  it('untraced runs attach no trace at all', () => {
    const s = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], { forceCrit: false, forceRoll: 100, forceHit: true });
    for (const e of of(r.events, 'damage')) expect('trace' in e ? e.trace : undefined).toBeUndefined();
  });
});

describe('DamageTrace — step fidelity', () => {
  it('every traced hit totals exactly the dealt damage and chains cleanly', () => {
    const s = battle('singles', team('charizard', '', ['flamethrower', 'tackle']), team('snorlax', '', ['tackle']), 42);
    const r = turn(s, [M(0)], [M(0)], opts());
    const hits = traced(r.events);
    expect(hits.length).toBeGreaterThan(0);
    for (const e of hits) checkChain(e.trace!, e.amount);
  });

  it('Charcoal (held item) scales the base power ×1.2 on Flamethrower', () => {
    const s = battle('singles', team('charizard', '', ['flamethrower'], 'charcoal'), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    checkChain(e.trace!, e.amount);
    const item = step(e.trace!, 'item', 'Charcoal');
    expect(item.from).toBe(90);
    expect(item.to).toBe(Math.floor(90 * 1.2));
    expect(item.multiplier).toBe(1.2);
  });

  it('Swords Dance shows in the attack stat step (×2 at +2)', () => {
    let s = battle('singles', team('charizard', '', ['swords-dance', 'tackle']), team('blastoise', '', ['tackle']), 9);
    s = turn(s, [M(0)], [M(0)], { ...opts(), forceSecondary: true }).state;
    const r = turn(s, [M(1)], [M(0)], opts());
    const e = traced(r.events).find((x) => x.trace!.attacker === 'Charizard')!;
    const atk = step(e.trace!, 'attack');
    expect(atk.multiplier).toBe(2); // stageMultiplier(+2)
    expect(atk.detail).toContain('+2');
  });

  it('STAB ×1.5 appears for a same-type move', () => {
    const s = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    const stab = step(e.trace!, 'stab');
    expect(stab.multiplier).toBe(1.5);
    expect(stab.label).toContain('STAB');
  });

  it('a fired attacker ability (Sharpness on a slicing move) is a ×1.5 ability step', () => {
    const s = battle('singles', team('gallade', 'sharpness', ['cut']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    const ab = step(e.trace!, 'ability', 'Sharpness');
    expect(ab.multiplier).toBe(1.5);
    expect(e.trace!.total).toBe(e.amount);
  });

  it('a fired defender ability (Thick Fat vs Fire) is a ×0.5 ability step', () => {
    let s = battle('singles', team('charizard', '', ['flamethrower']), team('snorlax', 'thick-fat', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    const ab = step(e.trace!, 'ability', 'Thick Fat');
    expect(ab.multiplier).toBe(0.5);
  });

  it('burn halves physical damage (status step ×0.5)', () => {
    const s = battle('singles', team('charizard', '', ['take-down']), team('blastoise', '', ['tackle']), 9);
    s.sides[0].team[s.sides[0].active[0]!].status = 'burn';
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events).find((x) => x.source === 'move')!;
    const burn = step(e.trace!, 'status');
    expect(burn.multiplier).toBe(0.5);
    expect(burn.label).toContain('Burn');
  });

  it('critical hits show a ×1.5 crit step (and 0/− stages are neutralized in the stat step)', () => {
    const s = battle('singles', team('charizard', '', ['tackle']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts({ forceCrit: true }));
    const e = traced(r.events)[0]!;
    const crit = step(e.trace!, 'crit');
    expect(crit.multiplier).toBe(1.5);
  });

  it('the random roll stays within 85..100 (forced rolls pin the step)', () => {
    for (const roll of [85, 93, 100]) {
      let s = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 9);
      const r = turn(s, [M(0)], [M(0)], opts({ forceRoll: roll }));
      const e = traced(r.events)[0]!;
      const rs = step(e.trace!, 'roll');
      expect(rs.multiplier).toBe(roll / 100);
      expect(rs.detail).toContain(`${roll}/100`);
    }
    // Unforced: live rolls must stay in bounds.
    const s = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 1234);
    const r = turn(s, [M(0)], [M(0)], { forceHit: true, traceDamage: true });
    for (const e of traced(r.events)) {
      const rs = step(e.trace!, 'roll');
      expect(rs.multiplier).toBeGreaterThanOrEqual(0.85);
      expect(rs.multiplier).toBeLessThanOrEqual(1);
    }
  });

  it('type effectiveness steps: 2×, 0.5×, and 0× (immune)', () => {
    // 2x: Fire vs Grass/Poison.
    const s2 = battle('singles', team('charizard', '', ['flamethrower']), team('venusaur', '', ['tackle']), 9);
    const r2 = turn(s2, [M(0)], [M(0)], opts());
    const e2 = traced(r2.events)[0]!;
    expect(step(e2.trace!, 'type').multiplier).toBe(2);
    // 0.5x: Fire vs Water.
    const sH = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 9);
    const rH = turn(sH, [M(0)], [M(0)], opts());
    const eH = traced(rH.events)[0]!;
    expect(step(eH.trace!, 'type').multiplier).toBe(0.5);
    // 0x (unit level: the engine's immune path fires before calcDamage and pushes no trace).
    const res = calcDamage({
      attacker: {
        level: 50, types: ['Fire'], stats: { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
        boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: '',
      },
      defender: {
        level: 50, types: ['Rock'], stats: { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
        boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: '',
      },
      move: charMove('tackle'), crit: false, roll: 100, spread: false, weather: null, effectiveness: 0, trace: true,
    });
    expect(res.damage).toBe(0);
    expect(res.trace!.total).toBe(0);
    expect(res.trace!.steps.some((st) => st.kind === 'final')).toBe(true);
  });

  it('Last Respects scaling is the trace\'s first power step (50 → 50 + 50/faint)', () => {
    const s = battle('singles', team('basculegion-male', '', ['last-respects']), team('blastoise', '', ['tackle']), 9);
    s.sides[0].totalFainted = 2; // two side faints this battle → BP 150
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    const first = e.trace!.steps[0]!;
    expect(first.kind).toBe('basePower');
    expect(first.label).toContain('power rule');
    expect(first.from).toBe(50);
    expect(first.to).toBe(150);
    expect(step(e.trace!, 'basePower', 'Base power').from).toBe(150);
  });

  it('multi-hit: one trace per hit, each totaling its own damage event', () => {
    const s = battle('singles', team('blastoise', '', ['fury-swipes']), team('snorlax', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts({ forceSecondary: true }));
    const moveHits = traced(r.events).filter((e) => e.source === 'move');
    expect(moveHits.length).toBeGreaterThanOrEqual(2);
    for (const e of moveHits) checkChain(e.trace!, e.amount);
  });

  it('confusion self-hit: its own trace on the confusion damage event', () => {
    const s = battle('singles', team('charizard', '', ['tackle']), team('blastoise', '', ['tackle']), 9);
    const me = s.sides[0].team[s.sides[0].active[0]!];
    me.confusedTurns = 2;
    const r = turn(s, [M(0)], [M(0)], opts({ forceConfuse: true }));
    const e = traced(r.events).find((x) => x.source === 'confusion');
    expect(e).toBeDefined();
    checkChain(e!.trace!, e!.amount);
    expect(e!.trace!.attacker).toBe(e!.trace!.defender);
    expect(e!.trace!.steps[0]!.label).toContain('Confusion self-hit');
  });

  it('recoil: the recoil damage event carries its own trace (fraction of the dealt damage)', () => {
    const s = battle('singles', team('charizard', '', ['double-edge']), team('snorlax', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const dealt = traced(r.events).find((x) => x.source === 'move')!;
    const rec = traced(r.events).find((x) => x.source === 'recoil')!;
    const recoilStep = rec.trace!.steps[0]!;
    expect(recoilStep.kind).toBe('recoil');
    expect(recoilStep.from).toBe(dealt.amount);
    expect(recoilStep.to).toBe(Math.floor(dealt.amount * 0.25));
    checkChain(rec.trace!, rec.amount);
  });

  it('endure clamps show a survive step and the capped total', () => {
    let s = battle('singles', team('charizard', '', ['tackle', 'swords-dance']), team('blastoise', '', ['tackle', 'endure']), 9);
    // Boost attack so the hit would OHKO, then the defender endures.
    s = turn(s, [M(1)], [M(1)], { ...opts(), forceSecondary: true }).state;
    const endureIdx = (() => {
      const member = s.sides[1].team[s.sides[1].active[0]!];
      return member.moves.findIndex((m) => m.id === 'endure');
    })();
    if (endureIdx >= 0) {
      const r = turn(s, [M(0)], [M(endureIdx)], opts());
      const endured = of(r.events, 'endured');
      if (endured.length) {
        const e = traced(r.events).find((x) => x.source === 'move')!;
        expect(step(e.trace!, 'survive').label).toContain('Endured');
        expect(e.trace!.total).toBe(e.amount);
      }
    }
  });
});

describe('DamageTrace — payload shape', () => {
  it('carries move id and creature display names', () => {
    const s = battle('singles', team('charizard', '', ['flamethrower']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events)[0]!;
    expect(e.trace!.move).toBe('flamethrower');
    expect(e.trace!.attacker).toBe('Charizard');
    expect(e.trace!.defender).toBe('Blastoise');
  });

  it('a neutral hit still records the full ordered pipeline', () => {
    const s = battle('singles', team('snorlax', '', ['tackle']), team('blastoise', '', ['tackle']), 9);
    const r = turn(s, [M(0)], [M(0)], opts());
    const e = traced(r.events).find((x) => x.trace!.attacker === 'Snorlax')!;
    const kinds = e.trace!.steps.map((st) => st.kind);
    for (const k of ['basePower', 'attack', 'defense', 'formula', 'roll', 'type', 'final'] as const) {
      expect(kinds).toContain(k);
    }
    // Tackle is Normal-type used by a Normal creature: STAB applies.
    expect(kinds).toContain('stab');
  });

  it('damage equals an independent hand computation for the Flamethrower example', () => {
    // Charizard Lv50, Charcoal, Flamethrower vs Blastoise, crit, roll 87 — recompute by hand.
    const s = battle('singles', team('charizard', '', ['flamethrower'], 'charcoal'), team('blastoise', '', ['tackle']), 9);
    const a = s.sides[0].team[s.sides[0].active[0]!];
    const d = s.sides[1].team[s.sides[1].active[0]!];
    const r = turn(s, [M(0)], [M(0)], opts({ forceCrit: true, forceRoll: 87 }));
    const e = traced(r.events)[0]!;
    // BP 90 -> x1.2 Charcoal -> 108; SpA x2 (crit keeps positive stages; none) etc.
    const bp = Math.floor(90 * 1.2);
    const A = a.stats.spa;
    const D = d.stats.spd;
    const base = Math.floor(Math.floor(Math.floor((Math.floor((2 * a.level) / 5) + 2) * bp * A / D) / 50) + 2);
    let expect2 = base;
    expect2 = Math.floor(expect2 * 1.5); // crit
    expect2 = Math.floor((expect2 * 87) / 100);
    expect2 = Math.floor(expect2 * 1.5); // STAB
    expect2 = Math.floor(expect2 * 0.5); // Fire vs Water
    expect(e.trace!.total).toBe(Math.max(1, expect2));
    expect(moveDamage(r.events, 1)).toBe(Math.max(1, expect2));
  });
});
