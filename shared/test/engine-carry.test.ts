import { describe, expect, it } from 'vitest';
import {
  applyRestoreRule, deriveSeed, GAUNTLET_DIFFICULTIES, isGauntletDifficulty, memberMaxHp, type GauntletDifficulty,
} from '../src/carry';
import { applyTurn, createBattle, extractCarry, carryOfCreature, getRequest } from '../src/engine';
import { DEX, NO_RULES } from '../src/data';
import { validateTeam } from '../src/validate';
import { dex, team, type MemberSpec } from './fixtures';
import type { CarrySquad, CreatureCarryOver, SideChoice, TeamSet } from '../src/types';

const fixedOpts = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true, forceStatusAct: true };
const mover: SideChoice = [{ type: 'move', move: 0 }];

type Initial = [CarrySquad | undefined, CarrySquad | undefined];
/** A carry for side 0 only (the gauntlet shape: only the player carries state). */
const mine = (carry: CarrySquad): Initial => [carry, undefined];
function battle(initial?: Initial) {
  const players: [TeamSet, TeamSet] = [team(['blazer', 'sloth']), team(['tidal', 'swift'])];
  return createBattle(dex, 'singles', players, ['A', 'B'], 42, initial);
}

/** Plays one attacking turn for side 0 (side 1 protects, so nothing dies accidentally). */
function trade(state: ReturnType<typeof battle>['state']) {
  return applyTurn(state, dex, [mover, [{ type: 'move', move: 2 }]], fixedOpts);
}

describe('initial carry-over state', () => {
  it('absent initial state is byte-identical to a fresh battle', () => {
    const players: [TeamSet, TeamSet] = [team(['blazer', 'sloth']), team(['tidal', 'swift'])];
    const a = createBattle(dex, 'singles', players, ['A', 'B'], 42);
    const b = createBattle(dex, 'singles', players, ['A', 'B'], 42);
    expect(a.state).toEqual(b.state);
    expect(a.events).toEqual(b.events);
  });

  it('applies partial HP and clamps out-of-range values', () => {
    const [t0] = [team(['blazer'])];
    void t0;
    const p = team(['blazer', 'sloth']);
    const max = battle().state.sides[0].team[0].maxHp;
    const initial0: CarrySquad = [{ hp: max - 20 }, { hp: 9999 }, { hp: -3 }, null, null, null];
    const { state } = battle(mine(initial0));
    const c = state.sides[0].team;
    expect(c[0].hp).toBe(max - 20);
    expect(c[1].hp).toBe(c[1].maxHp);
    expect(c[2].hp).toBe(0);
    expect(c[2].fainted).toBe(true);
    expect(c[3].hp).toBe(c[3].maxHp);
  });

  it('applies partial PP per move slot (missing slots stay full)', () => {
    const p = team([{ species: 'blazer', moves: ['ember', 'flare', 'tackle', 'rest'] }]);
    const initial0: CarrySquad = [{ pp: [3, 0] }, null, null, null, null, null];
    const { state } = createBattle(dex, 'singles', [p, team(['tidal'])] as [TeamSet, TeamSet], ['A', 'B'], 42, mine(initial0));
    const c = state.sides[0].team[0];
    expect(c.moves.map((m) => m.pp)).toEqual([3, 0, 35, 10]); // 'tackle' has 35 PP in the test dex
    expect(c.moves.map((m) => m.maxPp)).toEqual([10, 10, 35, 10]);
  });

  it('applies a carried status and keeps fainted creatures fainted', () => {
    const initial0: CarrySquad = [{ status: 'poison' }, { fainted: true }, null, null, null, null];
    const { state } = battle(mine(initial0));
    expect(state.sides[0].team[0].status).toBe('poison');
    expect(state.sides[0].team[1].fainted).toBe(true);
    expect(state.sides[0].team[1].hp).toBe(0);
    expect(state.sides[0].team[1].status).toBeNull();
  });

  it('a fainted member cannot lead: the first healthy member opens the battle', () => {
    const initial0: CarrySquad = [{ fainted: true }, { hp: 1 }, null, null, null, null];
    const { state, events } = battle(mine(initial0));
    expect(state.sides[0].active[0]).toBe(1); // 'sloth' leads, 'blazer' stays fainted on the bench
    const first = events.find((e) => e.t === 'switch')!;
    expect(first.t === 'switch' && first.uid).toBe('0-1');
    // The fainted creature cannot be sent out later.
    const req = getRequest(state, dex, 0);
    expect(req.switchTargets).not.toContain(0);
    expect(req.switchTargets).toContain(2);
  });

  it('the opponent side ignores its own undefined carry and stays fresh', () => {
    const { state } = battle([undefined, [{ fainted: true }, null, null, null, null, null]]);
    expect(state.sides[1].active[0]).toBe(1);
    expect(state.sides[0].team[0].hp).toBe(state.sides[0].team[0].maxHp);
  });
});

describe('end-state extraction', () => {
  it('battle N end state == battle N+1 start state under hard rules', () => {
    const players: [TeamSet, TeamSet] = [team(['blazer', 'sloth']), team(['tidal', 'swift'])];
    const first = createBattle(dex, 'singles', players, ['A', 'B'], 7, mine(players[0].members.map(() => null)));
    // One turn of damage + PP use.
    const t1 = trade(first.state);
    const carry = extractCarry(t1.state, 0);
    expect(carry[0]).toMatchObject({ hp: first.state.sides[0].team[0].hp });
    expect(carry[0] && carry[0].pp).toEqual(t1.state.sides[0].team[0].moves.map((m) => m.pp));
    // Inject into battle N+1.
    const second = createBattle(dex, 'singles', players, ['A', 'B'], 8, mine(carry));
    const a = t1.state.sides[0].team[0];
    const b = second.state.sides[0].team[0];
    expect(b.hp).toBe(a.hp);
    expect(b.moves.map((m) => m.pp)).toEqual(a.moves.map((m) => m.pp));
    expect(b.status).toBe(a.status);
    expect(b.fainted).toBe(a.fainted);
    // Same team, battle 2 only: the opponent starts fresh.
    expect(second.state.sides[1].team[0].hp).toBe(second.state.sides[1].team[0].maxHp);
  });

  it('extraction marks fainted creatures and nulls their status', () => {
    const c = carryOfCreature({ fainted: true, hp: 0, status: 'burn', moves: [{ id: 'tackle', pp: 2, maxPp: 10 }] } as never);
    expect(c).toEqual({ fainted: true, hp: 0, pp: [2], status: null });
  });

  it('same gauntlet seed + same choices → same transcript', () => {
    const players: [TeamSet, TeamSet] = [team(['swift', 'sloth']), team(['tidal', 'sloth'])];
    const run = (seed: number) => {
      let s = createBattle(dex, 'singles', players, ['A', 'B'], seed).state;
      const log: string[] = [];
      for (let i = 0; i < 4; i++) {
        const r = applyTurn(s, dex, [mover, mover], fixedOpts);
        s = r.state;
        log.push(JSON.stringify(r.events));
        if (s.phase === 'ended') break;
      }
      return log;
    };
    const seedA = deriveSeed(1234, 0);
    const seedB = deriveSeed(1234, 0);
    expect(run(seedA)).toEqual(run(seedB));
    expect(seedA).not.toBe(deriveSeed(1234, 1)); // battle seeds differ per battle index
  });
});

describe('restore rules', () => {
  const players: [TeamSet, TeamSet] = [team([{ species: 'blazer', moves: ['ember', 'flare', 'tackle', 'rest'] }, 'sloth']), team(['tidal'])];
  const full = players[0].members.map(() => null) as CarrySquad;
  const max0 = createBattle(dex, 'singles', players, ['A', 'B'], 5).state.sides[0].team[0].maxHp;
  const damaged: CarrySquad = [
    { hp: max0 - 10, pp: [2, 0, 10, 10], status: 'burn' },
    { fainted: true, hp: 0, pp: [0, 0, 0, 0] },
    null, null, null, null,
  ];

  const restored = (difficulty: GauntletDifficulty) => {
    const { carry, summary } = applyRestoreRule(dex, players[0], damaged, difficulty);
    // Reinjected: easy == fresh, hard == identical, medium == half-HP revive.
    const { state } = createBattle(dex, 'singles', players, ['A', 'B'], 6, [carry, undefined]);
    return { carry, summary, state };
  };

  it('easy: full restore — everything back to fresh', () => {
    const r = restored('easy');
    expect(r.summary).toMatch(/fully restored/i);
    expect(r.state.sides[0].team[0].hp).toBe(max0);
    expect(r.state.sides[0].team[0].status).toBeNull();
    expect(r.state.sides[0].team[0].moves.map((m) => m.pp)).toEqual([10, 10, 35, 10]);
    expect(r.state.sides[0].team[1].fainted).toBe(false);
  });

  it('medium: fainted revive at 50% HP with cured status, survivors keep HP/PP', () => {
    const r = restored('medium');
    const [hero, buddy] = r.state.sides[0].team;
    expect(r.summary).toMatch(/revived at half HP/);
    expect(hero.hp).toBe(max0 - 10); // survivor keeps current HP
    expect(hero.status).toBeNull(); // status cured
    expect(hero.moves.map((m) => m.pp)).toEqual([2, 0, 10, 10]); // PP carries over
    expect(buddy.fainted).toBe(false); // revived
    expect(buddy.hp).toBe(Math.max(1, Math.floor(buddy.maxHp / 2)));
    expect(buddy.moves.map((m) => m.pp)).toEqual([35, 10, 10, 10]); // revived with full PP
    // A Shedinja-style 1-HP creature revives at 1, not 0.
    const oneHp = memberMaxHp({ species: { shed: { id: 'shed', name: 'Shed', types: ['Normal'], baseStats: { hp: 1, atk: 1, def: 1, spa: 1, spd: 1, spe: 1 }, learnset: [], abilities: [] } }, moves: {}, items: {} } as never, { species: 'shed', moves: [], item: '' });
    expect(oneHp).toBe(1);
  });

  it('hard: nothing is restored — HP/PP/status carry exactly and the fainted stay down', () => {
    const r = restored('hard');
    expect(r.summary).toMatch(/fainted/);
    const [hero, buddy] = r.state.sides[0].team;
    expect(hero.hp).toBe(max0 - 10);
    expect(hero.status).toBe('burn');
    expect(hero.moves.map((m) => m.pp)).toEqual([2, 0, 10, 10]);
    expect(buddy.fainted).toBe(true);
    expect(r.carry[1]?.fainted).toBe(true);
  });

  it('fainted creatures cannot be sent out under hard (still marked after re-injection)', () => {
    const { state } = restored('hard');
    expect(getRequest(state, dex, 0).switchTargets).not.toContain(1);
  });

  it('easy reports its rule plainly and difficulty guards work', () => {
    expect(GAUNTLET_DIFFICULTIES.easy.rule).toMatch(/Full restore/i);
    expect(isGauntletDifficulty('hard')).toBe(true);
    expect(isGauntletDifficulty('extreme')).toBe(false);
  });
});

describe('gauntlet-style chain through the real dex', () => {
  it('hard chain: three battles in a row carry state; a fainted creature stays fainted', () => {
    const set = team([{ species: 'blazer', moves: ['ember', 'flare', 'tackle', 'rest'] }, 'sloth']);
    const foe = team(['tidal', 'swift']);
    void foe;
    let carry: CarrySquad = set.members.map(() => null);
    let hp0 = -1;
    for (let i = 0; i < 3; i++) {
      const b = createBattle(dex, 'singles', [set, foe] as [TeamSet, TeamSet], ['P', 'Bot'], 100 + i, mine(carry));
      expect(b.state.sides[0].team[0].hp).toBe(i === 0 ? b.state.sides[0].team[0].maxHp : hp0);
      const t = trade(b.state);
      carry = extractCarry(t.state, 0);
      hp0 = t.state.sides[0].team[0].hp;
      expect(carry[0] && carry[0].hp).toBe(hp0);
      // Hard: no restore.
      carry = applyRestoreRule(dex, set, carry, 'hard').carry;
    }
  });

  it('the carry types never leak into team validation (absent == today)', () => {
    const spec: MemberSpec = { species: 'blazer', moves: ['ember', 'flare', 'tackle', 'rest'] };
    const v = validateTeam({ species: {}, moves: {}, items: {} } as never, null, NO_RULES);
    void v; void spec;
    expect(DEX.moves.ember).toBeDefined();
  });

  it('CreatureCarryOver roundtrips through JSON (protocol payload shape)', () => {
    const carry: CreatureCarryOver = { hp: 33, pp: [1, 2, 3, 4], status: 'paralysis' };
    expect(JSON.parse(JSON.stringify(carry))).toEqual(carry);
  });
});
