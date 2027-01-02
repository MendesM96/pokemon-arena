import { describe, expect, it } from 'vitest';
import {
  applyTurn, autoChoice, createBattle, effectiveSpeed, forfeit, getRequest, validateChoice, type EngineOptions,
} from '../src/engine';
import { calcDamage } from '../src/damage';
import { Rng } from '../src/rng';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';
import { dex, team } from './fixtures';

const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const S = (to: number): SlotChoice => ({ type: 'switch', to });
const P: SlotChoice = { type: 'pass' };
const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true };

function start(format: Format, t0: TeamSet, t1: TeamSet, seed = 7) {
  return createBattle(dex, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(state: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(state, dex, [c0, c1], opts);
}
const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];

describe('turn order', () => {
  const moves = ['tackle', 'jab', 'guard', 'rest'];
  it('faster creature moves first', () => {
    const s = start('singles', team([{ species: 'sloth', moves }]), team([{ species: 'swift', moves }]));
    const { events } = turn(s, [M(0)], [M(0)]);
    expect(of(events, 'move').map((e) => e.pos.side)).toEqual([1, 0]);
  });
  it('priority beats speed', () => {
    const s = start('singles', team([{ species: 'sloth', moves }]), team([{ species: 'swift', moves }]));
    const { events } = turn(s, [M(1)], [M(0)]);
    expect(of(events, 'move').map((e) => e.pos.side)).toEqual([0, 1]);
  });
  it('switches happen before any move, even priority moves', () => {
    const s = start('singles', team([{ species: 'swift', moves }]), team([{ species: 'sloth', moves }]));
    const { events } = turn(s, [M(1)], [S(1)]);
    const order = events.filter((e) => e.t === 'switch' || e.t === 'move').map((e) => e.t);
    expect(order).toEqual(['switch', 'move']);
  });
  it('speed ties are broken randomly (but deterministically per seed)', () => {
    const firsts = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = start('singles', team([{ species: 'swift', moves }]), team([{ species: 'swift', moves }]), seed);
      const a = turn(s, [M(0)], [M(0)]);
      const b = turn(s, [M(0)], [M(0)]);
      expect(a.events).toEqual(b.events);
      firsts.add(of(a.events, 'move')[0].pos.side);
    }
    expect(firsts).toEqual(new Set([0, 1]));
  });
  it('paralysis halves speed and stat stages change it', () => {
    const s = start('singles', team(['swift']), team(['sloth']));
    const c = active(s, 0);
    const base = effectiveSpeed(c);
    c.status = 'paralysis';
    expect(effectiveSpeed(c)).toBe(Math.floor(base / 2));
    c.status = null;
    c.boosts.spe = 2;
    expect(effectiveSpeed(c)).toBe(base * 2);
  });
  it('a speed boost changes order on the next turn', () => {
    const ms = ['sharpen', 'tackle', 'rest', 'guard'];
    let s = start('singles', team([{ species: 'sloth', moves: ms }]), team([{ species: 'swift', moves: ms }]));
    active(s, 0).boosts.spe = 6; // 4x speed
    const { events } = turn(s, [M(1)], [M(1)]);
    expect(of(events, 'move')[0].pos.side).toBe(0);
    s = start('singles', team([{ species: 'sloth', moves: ms }]), team([{ species: 'swift', moves: ms }]));
  });
});

describe('doubles targeting and spread damage', () => {
  const blaster = { species: 'blazer', moves: ['blast', 'tackle', 'wave', 'jab'] };
  const mender = { species: 'swift', moves: ['tackle', 'mend', 'jab', 'guard'] };
  const foes = team(['sloth', 'steelix']);

  it('allOpponents hits both foes at 0.75x each', () => {
    const s = start('doubles', team([blaster, mender]), foes);
    const { events } = turn(s, [M(0), M(3)], [M(0, 0), M(0, 0)]);
    const hits = of(events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    // blast hits both; sloth and steelix's tackles target side 0
    expect(hits.map((h) => h.target.slot).sort()).toEqual([0, 1]);
    expect(hits.every((h) => h.spread)).toBe(true);
    const user = active(s, 0, 0);
    const target = active(s, 1, 0);
    const expected = calcDamage({
      attacker: { ...user, item: null }, defender: { ...target, item: null }, move: dex.moves.blast,
      crit: false, roll: 100, spread: true, weather: null,
    }).damage;
    expect(hits.find((h) => h.target.slot === 0)!.amount).toBe(expected);
  });

  it('allAdjacent also hits the ally', () => {
    const s = start('doubles', team([{ ...blaster }, mender]), foes);
    const { events } = turn(s, [M(2), M(3)], [M(0, 0), M(0, 0)]);
    const move = of(events, 'move').find((e) => e.move === 'wave')!;
    expect(move.targets).toHaveLength(3);
    expect(move.targets).toContainEqual({ side: 0, slot: 1 });
  });

  it('no spread reduction when only one target remains', () => {
    const s = start('doubles', team([blaster, mender]), foes);
    s.sides[1].team[1].hp = 0;
    s.sides[1].team[1].fainted = true;
    const { events } = turn(s, [M(0), M(3)], [M(0, 0), P]);
    const hits = of(events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    expect(hits).toHaveLength(1);
    expect(hits[0].spread).toBe(false);
  });

  it('retargets the other opponent when the chosen target already fainted', () => {
    const s = start('doubles', team([{ species: 'swift', moves: ['jab', 'tackle', 'guard', 'rest'] }, { species: 'sloth', moves: ['tackle', 'jab', 'guard', 'rest'] }]), foes);
    s.sides[1].team[0].hp = 1;
    const { events } = turn(s, [M(0, 0), M(0, 0)], [M(2), M(3)]);
    expect(of(events, 'faint').map((e) => e.uid)).toEqual(['1-0']);
    const slothMove = of(events, 'move').find((e) => e.uid === '0-1')!;
    expect(slothMove.targets).toEqual([{ side: 1, slot: 1 }]);
  });

  it('single-target moves hit the chosen foe', () => {
    const s = start('doubles', team([{ species: 'swift', moves: ['tackle', 'jab', 'guard', 'rest'] }, mender]), foes);
    const { events } = turn(s, [M(0, 1), M(3)], [M(2), M(3)]);
    expect(of(events, 'move').find((e) => e.uid === '0-0')!.targets).toEqual([{ side: 1, slot: 1 }]);
  });

  it('accuracy is rolled per target', () => {
    let mixed = false;
    for (let seed = 1; seed < 60 && !mixed; seed++) {
      const s = start('doubles', team([blaster, mender]), foes, seed);
      const { events } = applyTurn(s, dex, [[M(0), M(3)], [M(2), M(2)]], { forceCrit: false });
      const blastHits = of(events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1).length;
      const misses = of(events, 'miss').length;
      if (blastHits === 1 && misses === 1) mixed = true;
    }
    expect(mixed).toBe(true);
  });

  it('ally-target healing moves heal the partner', () => {
    const s = start('doubles', team([blaster, mender]), foes);
    active(s, 0, 0).hp = 10;
    const { events } = turn(s, [M(3), M(1)], [M(2), M(2)]);
    const heal = of(events, 'heal').find((e) => e.source === 'move')!;
    expect(heal.target).toEqual({ side: 0, slot: 0 });
    expect(heal.amount).toBe(Math.floor(active(s, 0, 0).maxHp / 2));
  });

  it('ally-target moves fail in singles', () => {
    const s = start('singles', team([mender]), team(['sloth']));
    const { events } = turn(s, [M(1)], [M(2)]);
    expect(of(events, 'fail')[0].reason).toBe('no target');
  });

  it('validates doubles targets and duplicate switches', () => {
    const s = start('doubles', team([blaster, mender]), foes);
    expect(validateChoice(s, dex, 0, [M(1, 5), M(0)])).toMatch(/target/);
    expect(validateChoice(s, dex, 0, [S(2), S(2)])).toMatch(/already/);
    expect(validateChoice(s, dex, 0, [S(1), M(0)])).toMatch(/cannot switch/);
    expect(validateChoice(s, dex, 0, [M(1, 1), S(3)])).toBeNull();
    expect(validateChoice(s, dex, 0, [M(1, 1)])).toMatch(/Expected 2/);
  });
});

describe('protect', () => {
  const ms = ['tackle', 'guard', 'blast', 'rest'];
  it('blocks a direct attack', () => {
    const s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    const { events } = turn(s, [M(0)], [M(1)]);
    expect(of(events, 'protect')).toHaveLength(1);
    expect(of(events, 'protected')).toHaveLength(1);
    expect(of(events, 'damage')).toHaveLength(0);
  });
  it('blocks only the protecting target of a spread move', () => {
    const s = start('doubles', team([{ species: 'blazer', moves: ms }, 'swift']), team([{ species: 'sloth', moves: ms }, { species: 'steelix', moves: ms }]));
    const { events } = turn(s, [M(2), M(2)], [M(1), M(3)]);
    expect(of(events, 'protected').map((e) => e.target)).toEqual([{ side: 1, slot: 0 }]);
    const hit = of(events, 'damage').filter((e) => e.source === 'move');
    expect(hit).toHaveLength(1);
    expect(hit[0].spread).toBe(true);
  });
  it('consecutive use can fail', () => {
    let failed = false;
    for (let seed = 1; seed < 20 && !failed; seed++) {
      let s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'sloth', moves: ms }]), seed);
      s = turn(s, [M(1)], [M(3)]).state;
      const r = turn(s, [M(1)], [M(3)]);
      if (of(r.events, 'fail').length) failed = true;
    }
    expect(failed).toBe(true);
  });
});

describe('PP and struggle', () => {
  it('spends PP and disables empty moves, then struggles', () => {
    const ms = ['onepp', 'tackle', 'guard', 'rest'];
    let s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'boulder', moves: ms }]));
    s = turn(s, [M(0)], [M(3)]).state;
    const req = getRequest(s, dex, 0);
    expect(req.slots[0].moves[0].pp).toBe(0);
    expect(req.slots[0].moves[0].disabled).toBe(true);
    expect(validateChoice(s, dex, 0, [M(0)])).toMatch(/cannot be used/);
    for (const m of active(s, 0).moves) m.pp = 0;
    expect(getRequest(s, dex, 0).slots[0].struggle).toBe(true);
    const r = turn(s, [M(0)], [M(3)]);
    expect(of(r.events, 'move').find((e) => e.pos.side === 0)!.move).toBe('struggle');
    const recoil = of(r.events, 'damage').find((e) => e.source === 'struggle')!;
    expect(recoil.amount).toBe(Math.floor(active(s, 0).maxHp / 4));
  });
});

describe('charge and recharge moves', () => {
  it('charge moves take one turn to charge and strike the next (PP spent once)', () => {
    const ms = ['beam', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team(['sloth']));
    const r1 = turn(s, [M(0)], [M(2)]);
    expect(of(r1.events, 'move').filter((e) => e.pos.side === 0).map((e) => e.move)).toEqual(['beam']);
    expect(of(r1.events, 'charge')).toHaveLength(1);
    expect(of(r1.events, 'damage')).toHaveLength(0);
    expect(active(r1.state, 0).charging).toBe('beam');
    expect(active(r1.state, 0).moves[0].pp).toBe(9);
    const r2 = turn(r1.state, [P], [M(2)]);
    expect(of(r2.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
    expect(active(r2.state, 0).charging).toBeNull();
    expect(active(r2.state, 0).moves[0].pp).toBe(9); // release costs no extra PP
  });
  it('solar beam fires immediately in sunny weather', () => {
    const ms = ['beam', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team(['sloth']));
    s.weather = { type: 'heatwave', turns: 5 };
    const r = turn(s, [M(0)], [M(2)]);
    expect(of(r.events, 'charge')).toHaveLength(0);
    expect(of(r.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
    expect(active(r.state, 0).charging).toBeNull();
  });
  it('hyper beam forces a recharge turn that spends no PP', () => {
    const ms = ['gigablast', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team(['sloth']));
    const r1 = turn(s, [M(0)], [M(2)]);
    expect(of(r1.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
    expect(active(r1.state, 0).recharge).toBe(true);
    const r2 = turn(r1.state, [P], [M(2)]);
    expect(of(r2.events, 'cant').map((e) => e.reason)).toContain('recharge');
    expect(of(r2.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(0);
    expect(active(r2.state, 0).recharge).toBe(false);
    expect(active(r2.state, 0).moves[0].pp).toBe(9);
    const r3 = turn(r2.state, [M(0)], [M(2)]);
    expect(of(r3.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
  });
  it('the release and recharge turns take no choice, not even a switch', () => {
    const ms = ['beam', 'gigablast', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }, { species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'] }]), team(['steelix']));
    const mon = (st: BattleState) => st.sides[0].team[0]; // the blazer
    // charge, then try to switch out: the validator rejects it and the charge persists
    const r1 = turn(s, [M(0)], [M(2)]);
    expect(mon(r1.state).charging).toBe('beam');
    expect(validateChoice(r1.state, dex, 0, [S(1)])).toMatch(/charge stage/);
    // the release turn: the stored move fires normally and clears the stage
    const r2 = turn(r1.state, [P], [M(2)]);
    expect(mon(r2.state).charging).toBeNull();
    // switching out is allowed again once the charge stage is over
    const r3 = turn(r2.state, [S(1)], [M(2)]);
    const r4 = turn(r3.state, [S(0)], [M(2)]);
    // fire Hyper Beam: the recharge turn takes no choice at all, not even a switch
    const r5 = turn(r4.state, [M(1)], [M(2)]);
    expect(mon(r5.state).recharge).toBe(true);
    expect(mon(r5.state).moves[1]!.pp).toBe(9);
    expect(validateChoice(r5.state, dex, 0, [S(1)])).toMatch(/recharging/);
    const r6 = turn(r5.state, [P], [M(2)]);
    expect(mon(r6.state).recharge).toBe(false);
    const r8 = turn(r6.state, [M(1)], [M(2)]);
    expect(of(r8.events, 'cant').map((e) => e.reason)).not.toContain('recharge');
    expect(of(r8.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
    expect(mon(r8.state).moves[1]!.pp).toBe(8);
  });
  it('being unable to move (sleep) cancels a charge', () => {
    const s = start('singles', team([{ species: 'sloth', moves: ['beam', 'tackle', 'guard', 'rest'] }]), team([{ species: 'blazer', moves: ['lullaby', 'tackle', 'guard', 'rest'] }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'charge')).toHaveLength(0);
    expect(of(r.events, 'status').map((e) => e.status)).toContain('sleep');
    expect(active(r.state, 0).charging).toBeNull();
  });
});

describe('semi-invulnerability during charge moves', () => {
  const it2 = it.each([
    ['skydive', 'gusty', 'air'],
    ['tunnel', 'groundshaker', 'ground'],
    ['submerge', 'tidal', 'water'],
  ] as const);
  it.each([
    ['air', 'skydive', 'gusty'],
    ['ground', 'tunnel', 'groundshaker'],
    ['water', 'submerge', 'tidal'],
  ] as const)('%s charge is untargetable, and %s can hit it with doubled power', (_state, chargeMove, hitMove) => {
    const ms = [chargeMove, 'tackle', 'guard', 'rest'];
    const hit = [hitMove, 'tackle', 'guard', 'rest'];
    // on the charge turn, the charging creature cannot be hit by a normal move
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'sloth', moves: hit }]));
    const r1 = turn(s, [M(0)], [M(1)]);
    expect(of(r1.events, 'charge')).toHaveLength(1);
    expect(of(r1.events, 'immune').length).toBeGreaterThanOrEqual(1);
    expect(of(r1.events, 'damage')).toHaveLength(0);
    // ... but the matching hit move connects for double damage
    const s2 = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'sloth', moves: hit }]));
    const r2 = turn(s2, [M(0)], [M(0)]);
    const hitDamage = of(r2.events, 'damage').find((e) => e.source === 'move')!.amount;
    // same hit against a non-charging target: roughly half the damage (exact ratio shifts with flooring)
    const s3 = start('singles', team([{ species: 'blazer', moves: ['tackle', 'guard', 'rest', 'beam'] }]), team([{ species: 'sloth', moves: hit }]));
    const r3 = turn(s3, [M(0)], [M(0)]);
    const plainDamage = of(r3.events, 'damage').find((e) => e.source === 'move' && e.target.side === 0)!.amount;
    expect(hitDamage).toBeGreaterThan(plainDamage * 1.8);
    expect(hitDamage).toBeLessThan(plainDamage * 2.1);
  });
});

describe('triggered items', () => {
  it('cure berries trigger the moment the status lands', () => {
    const s = start('singles', team([{ species: 'blazer', moves: ['toxin', 'tackle', 'guard', 'rest'] }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'cureany' }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'status').map((e) => e.status)).toContain('poison');
    expect(of(r.events, 'cure')).toHaveLength(1);
    expect(of(r.events, 'item')[0].effect).toBe('cure');
    expect(active(r.state, 1).status).toBeNull();
    expect(active(r.state, 1).item).toBeNull();
  });
  it('resist berries halve one super-effective hit and are consumed', () => {
    const ms = ['ember', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'sprout', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'resistb' }]));
    const r = turn(s, [M(0)], [M(0)]);
    const halved = of(r.events, 'damage').find((e) => e.source === 'move')!.amount;
    const s2 = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'sprout', moves: ['tackle', 'guard', 'rest', 'jab'] }]));
    const full = of(turn(s2, [M(0)], [M(0)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(halved).toBe(Math.floor(full / 2));
    expect(active(r.state, 1).item).toBeNull();
  });
  it('air balloon blocks Ground moves and pops on hits', () => {
    const ms = ['quake', 'squirt', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'balloon' }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune')).toHaveLength(1);
    expect(of(r.events, 'item')[0].effect).toBe('pop');
    expect(active(r.state, 1).hp).toBe(active(s, 1).maxHp);
    // after popping, Ground moves connect
    const r2 = turn(r.state, [M(0)], [M(0)]);
    expect(of(r2.events, 'damage').some((e) => e.source === 'move')).toBe(true);
  });
  it('rocky helmet style items hurt physical attackers only', () => {
    const ms = ['tackle', 'squirt', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'helmet' }]));
    const r = turn(s, [M(0)], [M(0)]);
    const back = of(r.events, 'damage').find((e) => e.source === 'item')!;
    expect(back.amount).toBe(Math.floor(active(s, 0).maxHp / 6));
    expect(back.target.side).toBe(0);
    expect(active(r.state, 1).item).not.toBeNull(); // persistent
    const r2 = turn(r.state, [M(1)], [M(0)]); // special hit: no punishment
    expect(of(r2.events, 'damage').filter((e) => e.source === 'item')).toHaveLength(0);
  });
  it('power herb executes a charge move immediately (once)', () => {
    const ms = ['beam', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms, item: 'pherb' }]), team(['sloth']));
    const r = turn(s, [M(0)], [M(2)]);
    expect(of(r.events, 'charge')).toHaveLength(0);
    expect(of(r.events, 'damage').find((e) => e.source === 'move')).toBeTruthy();
    expect(active(r.state, 0).item).toBeNull();
    expect(active(r.state, 0).charging).toBeNull();
  });
  it('flame orb burns at the end of the turn and chips from the next one', () => {
    const s = start('singles', team([{ species: 'sloth', moves: ['guard', 'tackle', 'rest', 'jab'], item: 'fexp' }]), team(['sloth']));
    const r1 = turn(s, [M(0)], [M(0)]);
    expect(active(r1.state, 0).status).toBe('burn');
    expect(active(r1.state, 0).item).not.toBeNull();
    const hpAfterBurn = active(r1.state, 0).hp;
    const r2 = turn(r1.state, [M(1)], [M(1)]);
    expect(active(r2.state, 0).hp).toBe(hpAfterBurn - Math.floor(active(r2.state, 0).maxHp / 16));
  });
  it('white herb blocks the first stat drop (even self-inflicted)', () => {
    const s = start('singles', team([{ species: 'blazer', moves: ['snarl', 'tackle', 'guard', 'rest'] }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'wherb' }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'boost')).toHaveLength(0);
    expect(active(r.state, 1).item).toBeNull();
    expect(active(r.state, 1).boosts.atk).toBe(0);
  });
  it('leppa berry restores an empty move instead of Struggling', () => {
    const s = start('singles', team([{ species: 'blazer', moves: ['guard', 'tackle', 'rest', 'jab'] }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'leppa' }]));
    const me = active(s, 1);
    for (const m of me.moves) m.pp = 0;
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'move').some((e) => e.move === 'struggle')).toBe(false);
    expect(of(r.events, 'move').some((e) => e.pos.side === 1 && e.move === 'tackle')).toBe(true);
    expect(active(r.state, 1).moves[0]!.pp).toBe(9); // restored to 10, then spent on the move it just used
    expect(active(r.state, 1).item).toBeNull();
  });
  it('covert cloak blocks chance-based secondary effects', () => {
    const s = start('singles', team([{ species: 'blazer', moves: ['ember', 'tackle', 'guard', 'rest'] }]), team([{ species: 'sprout', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'cloak' }]));
    const r = turn(s, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    expect(of(r.events, 'status')).toHaveLength(0);
    expect(active(r.state, 1).item).not.toBeNull();
  });
  it('expert belt amplifies super-effective hits', () => {
    const ms = ['ember', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms, item: 'belt' }]), team(['sprout']));
    const withBelt = of(turn(s, [M(0)], [M(2)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const s2 = start('singles', team([{ species: 'blazer', moves: ms }]), team(['sprout']));
    const without = of(turn(s2, [M(0)], [M(2)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withBelt).toBe(Math.floor(without * 1.2));
  });
  it('weakness policy boosts after a super-effective hit (once)', () => {
    const s = start('singles', team([{ species: 'blazer', moves: ['ember', 'tackle', 'guard', 'rest'] }]), team([{ species: 'sprout', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'wpol' }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'item')[0].effect).toBe('boost');
    expect(active(r.state, 1).boosts.atk).toBe(2);
    expect(active(r.state, 1).boosts.spa).toBe(2);
    expect(active(r.state, 1).item).toBeNull();
  });
  it('focus band survives at any HP when its chance triggers, and stays held', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ['nuke', 'tackle', 'guard', 'rest'] }]), team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'band10' }]));
    active(s, 1).hp = 50; // not full HP: the Sash would not work, the Band can
    const r = turn(s, [M(0)], [M(0)], { ...fixed, forceSurvive: true });
    expect(active(r.state, 1).hp).toBe(1);
    expect(of(r.events, 'item')[0].effect).toBe('survive');
    expect(active(r.state, 1).item).not.toBeNull();
  });
});

describe('held items', () => {
  const ms = ['tackle', 'nuke', 'guard', 'rest'];
  it('residual heal restores 1/16 per turn', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms, item: 'moss' }]), team([{ species: 'sloth', moves: ms }]));
    active(s, 0).hp = 50;
    const { events, state } = turn(s, [M(3)], [M(2)]);
    expect(of(events, 'item')[0].effect).toBe('heal');
    const max = active(s, 0).maxHp;
    // rest heals 1/2, then moss 1/16
    expect(active(state, 0).hp).toBe(50 + Math.floor(max / 2) + Math.floor(max / 16));
  });
  it('choice item locks the creature into its first move until it switches', () => {
    const s0 = start('singles', team([{ species: 'boulder', moves: ms, item: 'gauntlet' }]), team([{ species: 'steelix', moves: ms }]));
    let s = turn(s0, [M(0)], [M(3)]).state;
    const req = getRequest(s, dex, 0);
    expect(req.slots[0].moves.map((m) => m.disabled)).toEqual([false, true, true, true]);
    expect(validateChoice(s, dex, 0, [M(1)])).toMatch(/cannot be used/);
    s = turn(s, [S(1)], [M(3)]).state;
    s = turn(s, [S(0)], [M(3)]).state;
    expect(getRequest(s, dex, 0).slots[0].moves.every((m) => !m.disabled)).toBe(true);
  });
  it('choice scarf multiplies speed and locks too', () => {
    const ms2 = ['tackle', 'guard', 'rest', 'nuke'];
    // sparky (spe 120) holds the scarf: 180 > swift's 130, so it moves first (it never would without it).
    const s = start('singles', team([{ species: 'sparky', moves: ms2, item: 'scarf' }]), team([{ species: 'swift', moves: ms2 }]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'move').map((e) => e.pos.side)).toEqual([0, 1]);
    const req = getRequest(r.state, dex, 0);
    expect(req.slots[0].moves.map((m) => m.disabled)).toEqual([false, true, true, true]);
  });
  it('choice specs boosts special damage', () => {
    const atk = ['ember', 'sharpen', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'sparky', moves: atk, item: 'specs' }]), team(['sloth']));
    const withSpecs = of(turn(s, [M(0)], [M(2)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const s2 = start('singles', team([{ species: 'sparky', moves: atk }]), team(['sloth']));
    const without = of(turn(s2, [M(0)], [M(2)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withSpecs).toBeGreaterThan(without);
    expect(withSpecs / without).toBeGreaterThan(1.4);
    expect(withSpecs / without).toBeLessThan(1.6);
  });
  it('assault vest blocks status moves (and forces Struggle when only those are left)', () => {
    const ms2 = ['tackle', 'rest', 'guard', 'sharpen'];
    const s = start('singles', team([{ species: 'sloth', moves: ms2, item: 'vest' }]), team(['swift']));
    const req = getRequest(s, dex, 0);
    expect(req.slots[0].moves.map((m) => m.disabled)).toEqual([false, true, true, true]);
    expect(validateChoice(s, dex, 0, [M(1)])).toMatch(/cannot be used/);
    const { events } = turn(s, [M(0)], [M(0)]);
    expect(of(events, 'move').some((e) => e.move === 'tackle')).toBe(true);
    const s2 = start('singles', team([{ species: 'sloth', moves: ['rest', 'guard', 'sharpen', 'snarl'], item: 'vest' }]), team(['swift']));
    const { events: ev2 } = turn(s2, [M(0)], [M(0)]);
    expect(of(ev2, 'move').find((e) => e.pos.side === 0)!.move).toBe('struggle');
  });
  it('power item adds recoil of 1/10 max HP after damaging moves', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms, item: 'core' }]), team([{ species: 'steelix', moves: ms }]));
    const { events } = turn(s, [M(0)], [M(3)]);
    const recoil = of(events, 'damage').find((e) => e.source === 'item')!;
    expect(recoil.amount).toBe(Math.floor(active(s, 0).maxHp / 10));
    expect(active(s, 0).revealed.item).toBe(false);
  });
  it('survival item leaves the holder at 1 HP from full, once', () => {
    let s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms, item: 'pin' }]));
    const r1 = turn(s, [M(1)], [M(0)]);
    s = r1.state;
    expect(active(s, 1).hp).toBe(1);
    expect(active(s, 1).item).toBeNull();
    expect(of(r1.events, 'item')[0].effect).toBe('survive');
    const r2 = turn(s, [M(0)], [M(2)]);
    expect(of(r2.events, 'protect')).toHaveLength(1);
    const r3 = turn(r2.state, [M(1)], [M(3)]);
    expect(of(r3.events, 'faint')).toHaveLength(1);
  });
  it('survival item does nothing when not at full HP', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms, item: 'pin' }]));
    active(s, 1).hp -= 1;
    const { events } = turn(s, [M(1)], [M(3)]);
    expect(of(events, 'faint')).toHaveLength(1);
  });
  it('pinch berry heals 1/4 once when dropping below half', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms, item: 'seed' }]));
    const t = active(s, 1);
    t.hp = Math.floor(t.maxHp / 2) + 5;
    const { events, state } = turn(s, [M(0)], [M(2)].map(() => M(0)));
    const heal = of(events, 'heal').find((e) => e.source === 'item')!;
    expect(heal.amount).toBe(Math.floor(t.maxHp / 4));
    expect(active(state, 1).item).toBeNull();
    expect(active(state, 1).revealed.item).toBe(true);
  });
  it('shell bell heals exactly 1/8 of the damage dealt (damage 80 → heal 10)', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms, item: 'shellbell' }]), team([{ species: 'sloth', moves: ms }]));
    const me = active(s, 0);
    // Lv50 tackle (BP 40, no STAB, roll forced to 100): floor(floor(22·40·880/197)/50)+2 = 80 —
    // a damage value where the 1/8 quotient is exact (80/8 = 10; the old 1/4 value would heal 20).
    me.stats.atk = 880;
    active(s, 1).stats.def = 197;
    me.hp = me.maxHp - 50; // leave room so the heal is not capped by max HP
    const { events, state } = turn(s, [M(0)], [M(0)]);
    const dmg = of(events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!.amount;
    const heal = of(events, 'heal').find((e) => e.source === 'item')!;
    expect(dmg).toBe(80);
    expect(heal.amount).toBe(Math.floor(dmg / 8)); // the heal derives from the item's fraction
    expect(heal.amount).toBe(10);
    expect(active(state, 0).revealed.item).toBe(true);
    // Same event pair as Leftovers: the 'item' event names the item in the battle log.
    expect(of(events, 'item')).toHaveLength(1);
    expect(of(events, 'item')[0].effect).toBe('heal');
  });
  it('shell bell floors the heal (damage 81 → heal 10, not 11)', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms, item: 'shellbell' }]), team([{ species: 'sloth', moves: ms }]));
    const me = active(s, 0);
    // Same setup with def 196: floor(floor(22·40·880/196)/50)+2 = 81 — not divisible by 8, so the
    // floor matters (81/8 = 10.125 → heal 10; 1/4 would heal 20).
    me.stats.atk = 880;
    active(s, 1).stats.def = 196;
    me.hp = me.maxHp - 50;
    const { events } = turn(s, [M(0)], [M(0)]);
    const dmg = of(events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!.amount;
    const heal = of(events, 'heal').find((e) => e.source === 'item')!;
    expect(dmg).toBe(81);
    expect(heal.amount).toBe(Math.floor(dmg / 8));
    expect(heal.amount).toBe(10);
  });
});

describe('status conditions', () => {
  it('burn: inflicted by a move, 1/16 per turn, Fire types immune', () => {
    const ms = ['flare', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'boulder', moves: ms }, { species: 'blazer', moves: ms }]));
    const r = turn(s, [M(0)], [M(3)]);
    expect(active(r.state, 1).status).toBe('burn');
    const burn = of(r.events, 'damage').find((e) => e.source === 'burn')!;
    expect(burn.amount).toBe(Math.floor(active(s, 1).maxHp / 16));
    const s2 = turn(s, [M(1)], [S(1)]).state;
    const r2 = turn(s2, [M(0)], [M(3)]);
    expect(active(r2.state, 1).status).toBeNull();
  });
  it('poison: 1/8 per turn; Steel types immune', () => {
    const ms = ['toxin', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'boulder', moves: ms }, { species: 'steelix', moves: ms }]));
    const r = turn(s, [M(0)], [M(2)].map(() => M(1)));
    const psn = of(r.events, 'damage').find((e) => e.source === 'poison')!;
    expect(psn.amount).toBe(Math.floor(active(s, 1).maxHp / 8));
    const s2 = turn(s, [M(1)], [S(1)]).state;
    const r2 = turn(s2, [M(0)], [M(1)]);
    expect(of(r2.events, 'fail')[0].reason).toBe('immune');
  });
  it('paralysis: Electric types immune; may stop the creature', () => {
    const ms = ['zap', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'sparky', moves: ms }, { species: 'sloth', moves: ms }]));
    expect(active(turn(s, [M(0)], [M(3)]).state, 1).status).toBeNull();
    let s2 = turn(s, [M(1)], [S(1)]).state;
    s2 = turn(s2, [M(0)], [M(3)]).state;
    expect(active(s2, 1).status).toBe('paralysis');
    const stopped = turn(s2, [M(1)], [M(1)], { ...fixed, forceStatusAct: false });
    expect(of(stopped.events, 'cant')[0].reason).toBe('paralysis');
  });
  it('sleep: skips 1-3 turns, then wakes', () => {
    const ms = ['lullaby', 'tackle', 'guard', 'rest'];
    let s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'boulder', moves: ms }]));
    s = turn(s, [M(0)], [M(3)]).state;
    const turns = active(s, 1).sleepTurns;
    expect(turns).toBeGreaterThanOrEqual(1);
    expect(turns).toBeLessThanOrEqual(3);
    let skipped = 0;
    for (let i = 0; i < 4; i++) {
      const r = turn(s, [M(2)], [M(1)]);
      skipped += of(r.events, 'cant').length;
      s = r.state;
    }
    expect(skipped).toBe(turns);
    expect(active(s, 1).status).toBeNull();
  });
  it('freeze: Ice types immune, a Fire hit thaws', () => {
    const ms = ['chill', 'ember', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'frosty', moves: ms }, { species: 'boulder', moves: ms }]));
    expect(active(turn(s, [M(0)], [M(3)]).state, 1).status).toBeNull();
    let s2 = turn(s, [M(2)], [S(1)]).state;
    s2 = turn(s2, [M(0)], [M(3)]).state;
    expect(active(s2, 1).status).toBe('freeze');
    const frozen = turn(s2, [M(2)], [M(1)], { ...fixed, forceStatusAct: false });
    expect(of(frozen.events, 'cant')[0].reason).toBe('freeze');
    const thawed = turn(frozen.state, [M(1)], [M(2)].map(() => M(3)), { ...fixed, forceStatusAct: false });
    expect(of(thawed.events, 'cure')[0].status).toBe('freeze');
  });
});

describe('stat stages', () => {
  it('clamp at +6/-6', () => {
    const ms = ['sharpen', 'snarl', 'guard', 'tackle'];
    let s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    for (let i = 0; i < 4; i++) s = turn(s, [M(0)], [M(2)].map(() => M(1))).state;
    expect(active(s, 0).boosts.atk).toBe(4); // +2 x4 = +8 minus 4 snarls = 4
    for (let i = 0; i < 5; i++) s = turn(s, [M(0)], [M(3)]).state;
    expect(active(s, 0).boosts.atk).toBe(6);
  });
  it('reset on switch', () => {
    const ms = ['sharpen', 'snarl', 'guard', 'tackle'];
    let s = start('singles', team([{ species: 'swift', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    s = turn(s, [M(0)], [M(2)]).state;
    s = turn(s, [S(1)], [M(2)]).state;
    s = turn(s, [S(0)], [M(2)]).state;
    expect(active(s, 0).boosts.atk).toBe(0);
  });
});

describe('drain and recoil moves', () => {
  it('drain heals half the damage, recoil hurts a third', () => {
    const ms = ['leech', 'ram', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'sloth', moves: ms }]), team([{ species: 'tidal', moves: ms }]));
    active(s, 0).hp = 20;
    const r = turn(s, [M(0)], [M(3)]);
    const dmg = of(r.events, 'damage').find((e) => e.source === 'move')!;
    const heal = of(r.events, 'heal').find((e) => e.source === 'drain')!;
    expect(heal.amount).toBe(Math.floor(dmg.amount / 2));
    const r2 = turn(s, [M(1)], [M(3)]);
    const hit = of(r2.events, 'damage').find((e) => e.source === 'move')!;
    expect(of(r2.events, 'damage').find((e) => e.source === 'recoil')!.amount).toBe(Math.min(20, Math.floor(hit.amount / 3)));
  });
});

describe('weather', () => {
  it('heatwave boosts Fire 1.5x and lasts 5 turns', () => {
    const ms = ['sunup', 'ember', 'guard', 'rest'];
    let s = start('singles', team([{ species: 'blazer', moves: ms }]), team([{ species: 'steelix', moves: ms }]));
    const before = of(turn(s, [M(1)], [M(3)]).events, 'damage')[0].amount;
    const r = turn(s, [M(0)], [M(2)]);
    expect(r.state.weather).toEqual({ type: 'heatwave', turns: 4 });
    s = r.state;
    const after = of(turn(s, [M(1)], [M(3)]).events, 'damage')[0].amount;
    expect(after).toBeGreaterThan(before);
    let ended = false;
    for (let i = 0; i < 4; i++) {
      const t = turn(s, [M(2)], [M(3)]);
      s = t.state;
      if (of(t.events, 'weather').some((e) => e.reason === 'end')) ended = i === 3;
    }
    expect(ended).toBe(true);
    expect(s.weather).toBeNull();
  });
  it('duststorm chips non Rock/Ground/Steel creatures for 1/16', () => {
    const ms = ['dust', 'tackle', 'guard', 'rest'];
    const s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    const r = turn(s, [M(0)], [M(2)]);
    const chip = of(r.events, 'damage').filter((e) => e.source === 'weather');
    expect(chip).toHaveLength(1);
    expect(chip[0].target.side).toBe(1);
    expect(chip[0].amount).toBe(Math.floor(active(s, 1).maxHp / 16));
  });
});

describe('fainting, replacement and winning', () => {
  const ms = ['nuke', 'tackle', 'guard', 'rest'];
  it('asks for a replacement after a faint', () => {
    let s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    s = turn(s, [M(0)], [M(3)]).state;
    expect(s.phase).toBe('replace');
    expect(s.needsReplace).toEqual([[], [0]]);
    expect(getRequest(s, dex, 0).wait).toBe(true);
    expect(getRequest(s, dex, 1).slots[0].forceSwitch).toBe(true);
    expect(validateChoice(s, dex, 1, [M(0)])).toMatch(/must switch/);
    const r = turn(s, [P], [S(2)]);
    expect(r.state.phase).toBe('choose');
    expect(r.state.turn).toBe(2);
    expect(r.state.sides[1].active).toEqual([2]);
  });
  it('a side loses when all 6 creatures faint', () => {
    const s = start('singles', team([{ species: 'boulder', moves: ms }]), team([{ species: 'sloth', moves: ms }]));
    for (const c of s.sides[1].team.slice(1)) { c.hp = 0; c.fainted = true; }
    const r = turn(s, [M(0)], [M(3)]);
    expect(r.state.phase).toBe('ended');
    expect(r.state.winner).toBe(0);
    expect(of(r.events, 'end')[0]).toEqual({ t: 'end', winner: 0, reason: 'faint' });
  });
  it('a doubles slot stays empty when no reserves remain', () => {
    const s = start('doubles', team([{ species: 'boulder', moves: ms }, 'swift']), team([{ species: 'sloth', moves: ms }, { species: 'steelix', moves: ms }]));
    for (const c of s.sides[1].team.slice(2)) { c.hp = 0; c.fainted = true; }
    const r = turn(s, [M(0, 0), M(2)], [M(3), M(2)]);
    expect(r.state.phase).toBe('choose');
    expect(r.state.sides[1].active).toEqual([null, 1]);
    expect(getRequest(r.state, dex, 1).slots[0].needed).toBe(false);
  });
  it('forfeit ends the battle', () => {
    const s = start('singles', team(['boulder']), team(['sloth']));
    const r = forfeit(s, 1);
    expect(r.state.winner).toBe(0);
    expect(r.state.endReason).toBe('forfeit');
  });
});

// Random legal choices, used for fuzzing and replay checks.
function randomChoice(state: BattleState, side: SideId, rng: Rng): SideChoice {
  const req = getRequest(state, dex, side);
  const used = new Set<number>();
  return req.slots.map((slot): SlotChoice => {
    if (!slot.needed) return P;
    const free = req.switchTargets.filter((t) => !used.has(t));
    if (slot.forceSwitch || (free.length && !slot.trapped && !slot.charging && rng.chance(1, 8))) {
      const to = free[rng.int(free.length)];
      used.add(to);
      return S(to);
    }
    const ok = slot.moves.filter((m) => !m.disabled);
    if (!ok.length) return M(0);
    return M(ok[rng.int(ok.length)].index, rng.int(state.activeCount));
  });
}

function playRandom(format: Format, seed: number, maxTurns = 500) {
  const pool = Object.keys(dex.moves);
  const mk = (r: Rng): TeamSet => {
    const ids = Object.keys(dex.species).sort(() => r.next() - 0.5).slice(0, 6);
    const items = Object.keys(dex.items);
    return {
      name: 'r',
      members: ids.map((id, i) => ({ species: id, moves: [...pool].sort(() => r.next() - 0.5).slice(0, 4), item: items[i] ?? 'none' })),
    };
  };
  const r = new Rng({ rng: seed });
  let { state, events } = createBattle(dex, format, [mk(r), mk(r)], ['A', 'B'], seed);
  const all = [...events];
  let steps = 0;
  while (state.phase !== 'ended' && steps++ < maxTurns) {
    const res = applyTurn(state, dex, [randomChoice(state, 0, r), randomChoice(state, 1, r)]);
    state = res.state;
    all.push(...res.events);
  }
  return { state, events: all };
}

describe('determinism and robustness', () => {
  it('the same seed and choices replay identically', () => {
    const a = playRandom('doubles', 99);
    const b = playRandom('doubles', 99);
    expect(a.events).toEqual(b.events);
    expect(a.state).toEqual(b.state);
  });
  it('autoChoice is always legal', () => {
    let { state } = createBattle(dex, 'doubles', [team(['boulder', 'swift']), team(['sloth', 'steelix'])], ['A', 'B'], 3);
    for (let i = 0; i < 30 && state.phase !== 'ended'; i++) {
      state = applyTurn(state, dex, [autoChoice(state, dex, 0), autoChoice(state, dex, 1)]).state;
    }
  });
  it('random singles and doubles battles always finish without errors', () => {
    for (let seed = 1; seed <= 60; seed++) {
      for (const f of ['singles', 'doubles'] as Format[]) {
        const { state } = playRandom(f, seed);
        expect(state.phase).toBe('ended');
        for (const sd of state.sides) for (const c of sd.team) {
          expect(c.hp).toBeGreaterThanOrEqual(0);
          expect(c.hp).toBeLessThanOrEqual(c.maxHp);
        }
      }
    }
  });
});
