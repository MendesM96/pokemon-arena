// Team-battle room battles at session level: seats, per-slot ownership, per-user payloads
// and the hidden-info rule (partners share their side, foes stay redacted).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoChoice, DEX, randomTeam, type BattlePayload, type ServerMessage, type TeamSet } from '@arena/shared';
import { BattleSession, type SessionResult, type SessionSeat } from '../src/session';
import type { TurnLogRecord } from '../src/store/types';
const items = ['leftovers', 'life-orb', 'choice-scarf'];
/** A legal 3-creature squad (one item each — the uniqueness clause is per user). */
const squad = (species: string[], name = 'squad'): TeamSet => ({
  name,
  members: species.map((s, i) => ({ species: s, moves: DEX.species[s].learnset.slice(0, 4), item: items[i % 3] })),
});

/** 1v2 layout: u0 fights solo on side 0 (6 creatures, both slots); u1/u2 share side 1. */
function roomSession(seed = 42) {
  const sent: { userId: string; msg: ServerMessage }[] = [];
  const logs: TurnLogRecord[] = [];
  let result: SessionResult | null = null;
  const seats: [SessionSeat[], SessionSeat[]] = [
    [{ userId: 'u0', username: 'solo', slots: [0, 1] }],
    [{ userId: 'u1', username: 'left', slots: [0] }, { userId: 'u2', username: 'right', slots: [1] }],
  ];
  const s = new BattleSession({
    id: 'room1', format: 'doubles', seed,
    players: [
      { userId: 'u0', username: 'solo', team: randomTeam(DEX, 1) },
      { userId: 'u1', username: 'duo', team: squad(['spearow', 'rattata', 'nidoran-f'], 'duo') },
    ],
    seats,
    send: (userId, msg) => sent.push({ userId, msg }),
    onLog: (rows) => logs.push(...rows),
    onEnd: (r) => (result = r),
  });
  s.start();
  const payloads = () => Object.fromEntries(['u0', 'u1', 'u2'].map((u) => {
    const m = [...sent].reverse().find((x) => x.userId === u && (x.msg.t === 'battle' || x.msg.t === 'battleUpdate'))!.msg;
    return [u, m as BattlePayload & ServerMessage];
  })) as Record<string, BattlePayload>;
  const last = (userId: string) => [...sent].reverse().find((x) => x.userId === userId)!.msg;
  return { s, sent, logs, last, payloads, result: () => result };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('room battle session', () => {
  it('sends the start payload to every seated user with their own slots and owners', () => {
    const { sent, payloads } = roomSession();
    expect(sent.filter((x) => x.msg.t === 'battle')).toHaveLength(3);
    expect(payloads().u0.mine).toEqual([0, 1]);
    expect(payloads().u1.mine).toEqual([0]);
    expect(payloads().u2.mine).toEqual([1]);
    expect(payloads().u0.owners).toEqual(['solo']);
    expect(payloads().u1.owners).toEqual(['left', 'right']);
    expect(payloads().u0.names).toEqual(['solo', 'duo']);
  });

  it('enforces slot ownership: a user cannot pick for a partner slot', () => {
    const { s, payloads } = roomSession();
    // u1 owns slot 0: a move on slot 1 must be rejected even though the engine would allow it.
    const full = autoChoice(s.state, DEX, 1);
    expect(s.choose('u1', 1, full)).toMatch(/partner controls/);
    // Their own slot with a pass for the partner's is legal.
    expect(s.choose('u1', 1, [full[0], { type: 'pass' }])).toBeNull();
    expect(payloads().u1.chosen).toBe(true);
    expect(payloads().u2.chosen).toBe(false);
  });

  it('resolves the turn only once every seat of both sides has picked', () => {
    const { s, logs, payloads } = roomSession();
    const full0 = autoChoice(s.state, DEX, 0);
    expect(s.choose('u0', 1, full0)).toBeNull();
    expect(logs).toHaveLength(1); // side 1 still picking
    const full1 = autoChoice(s.state, DEX, 1);
    expect(s.choose('u1', 1, [full1[0], { type: 'pass' }])).toBeNull();
    expect(logs).toHaveLength(1);
    expect(s.choose('u2', 1, [{ type: 'pass' }, full1[1]])).toBeNull();
    expect(logs.map((l) => l.phase)).toEqual(['start', 'choose']);
    expect(payloads().u1.chosen).toBe(false); // new decision began
  });

  it('partners see their side\u2019s whole bench, foes only what was revealed', () => {
    const { sent } = roomSession();
    const toFoe = sent.filter((x) => x.userId === 'u0').map((x) => JSON.stringify(x.msg)).join();
    // The duo's two LEADS are public (they are on the field); the third member is hidden.
    expect(toFoe).toContain('"spearow"');
    expect(toFoe).not.toContain('"nidoran-f"');
    const toPartner = sent.filter((x) => x.userId === 'u1').map((x) => JSON.stringify(x.msg)).join();
    expect(toPartner).toContain('"nidoran-f"'); // the partner's own side: full 3+3 bench
    // ...but the solo side's unrevealed bench (team members 2+) stays hidden from the duo too.
    const soloBench = randomTeam(DEX, 1).members.slice(2).map((m) => `"${m.species}"`);
    for (const sp of soloBench) expect(toPartner).not.toContain(sp);
  });

  it('the 60s timer auto-picks only the slots nobody picked (whole side on timeout)', () => {
    const { s, logs } = roomSession();
    vi.advanceTimersByTime(60_500);
    expect(logs).toHaveLength(2); // both sides auto-resolved (turn or replace phase)
    expect(s.state.turn > 1 || s.state.phase === 'replace').toBe(true);
  });

  it('auto-picks a departed seat\u2019s slots without stalling the side', () => {
    const { s, logs } = roomSession();
    const full = autoChoice(s.state, DEX, 1);
    expect(s.choose('u1', 1, [full[0], { type: 'pass' }])).toBeNull();
    vi.advanceTimersByTime(60_500); // u2 never answers
    expect(logs).toHaveLength(2);
  });

  it('forfeit of one user ends the whole side; battleEnd reaches every user', () => {
    const { s, sent, result } = roomSession();
    s.forfeit('u2'); // the right duo member forfeits the duo side
    expect(result()?.winner).toBe(0);
    const ends = sent.filter((x) => x.msg.t === 'battleEnd');
    expect(ends.map((x) => x.userId).sort()).toEqual(['u0', 'u1', 'u2']);
    const byUser = Object.fromEntries(ends.map((x) => [x.userId, (x.msg as Extract<ServerMessage, { t: 'battleEnd' }>).you]));
    expect(byUser).toMatchObject({ u0: 0, u1: 1, u2: 1 });
  });

  it('records every seated user on the result (side-major, with their side)', () => {
    const { s, result } = roomSession();
    s.forfeit('u1');
    const r = result();
    expect(r?.seats).toHaveLength(3);
    expect(r?.seats?.map((x) => x.userId)).toEqual(['u0', 'u1', 'u2']);
    expect(r?.seats?.map((x) => x.side)).toEqual([0, 1, 1]);
  });

  it('a solo seat\u2019s switch targets stay the side\u2019s bench and slots resolve per slot', () => {
    const { s } = roomSession();
    // Damage side 1 slot 0's creature to fainting, forcing a replace on u1's slot only.
    const c = s.state.sides[1].team[s.state.sides[1].active[0]!];
    c.hp = 0;
    c.fainted = true;
    const full0 = autoChoice(s.state, DEX, 0);
    const full1 = autoChoice(s.state, DEX, 1);
    expect(s.choose('u0', 1, full0)).toBeNull();
    expect(s.choose('u1', 1, [full1[0], { type: 'pass' }])).toBeNull();
    expect(s.choose('u2', 1, [{ type: 'pass' }, full1[1]])).toBeNull();
    expect(s.state.needsReplace[1]).toEqual([0]);
  });
});

describe('legacy sessions are untouched by seats', () => {
  it('a plain doubles battle behaves exactly as before (implicit seat owns everything)', () => {
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const s = new BattleSession({
      id: 'plain', format: 'doubles', seed: 42,
      players: [
        { userId: 'a', username: 'alice', team: randomTeam(DEX, 1) },
        { userId: 'b', username: 'bob', team: randomTeam(DEX, 2) },
      ],
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    expect(sent.filter((x) => x.msg.t === 'battle')).toHaveLength(2);
    const mine = (u: string) => {
      const m = sent.find((x) => x.userId === u && x.msg.t === 'battle')!.msg as BattlePayload;
      return m.mine;
    };
    expect(mine('a')).toBeUndefined(); // no mine/owners: the client owns every slot as before
    expect(mine('b')).toBeUndefined();
    expect(s.choose('a', 1, autoChoice(s.state, DEX, 0))).toBeNull();
    expect(s.choose('b', 1, autoChoice(s.state, DEX, 1))).toBeNull();
    expect(s.state.turn).toBe(2);
  });
});

describe('a duo seat whose own squad is exhausted', () => {
  /** Side 1 is a duo with squad-scoped seats (left owns team 0/2/4, right owns 1/3/5), the
   *  rooms' and co-op gauntlet's layout. `faint` marks side-1 creatures out before the turn. */
  function squadSession(faint: number[]) {
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const s = new BattleSession({
      id: 'room2', format: 'doubles', seed: 42,
      players: [
        { userId: 'u0', username: 'solo', team: randomTeam(DEX, 1) },
        { userId: 'u1', username: 'duo', team: randomTeam(DEX, 2) },
      ],
      seats: [
        [{ userId: 'u0', username: 'solo', slots: [0, 1] }],
        [
          { userId: 'u1', username: 'left', slots: [0], squad: [0, 2, 4] },
          { userId: 'u2', username: 'right', slots: [1], squad: [1, 3, 5] },
        ],
      ],
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    for (const i of faint) Object.assign(s.state.sides[1].team[i], { hp: 0, fainted: true });
    const updates = (userId: string) => sent
      .filter((x) => x.userId === userId && x.msg.t === 'battleUpdate')
      .map((x) => x.msg as unknown as BattlePayload);
    const playTurn = () => {
      const full0 = autoChoice(s.state, DEX, 0);
      const full1 = autoChoice(s.state, DEX, 1);
      expect(s.choose('u0', 1, full0)).toBeNull();
      // With both actives already out, the duo has nothing to choose until the replacement.
      if (s.state.phase !== 'choose') return;
      // A fainted active is not asked for a move, so its slot goes out as a pass.
      expect(s.choose('u1', 1, [full1[0], { type: 'pass' }])).toBeNull();
      expect(s.choose('u2', 1, [{ type: 'pass' }, full1[1]])).toBeNull();
    };
    return { s, updates, playTurn };
  }

  it('the partner reserve fills the slot at once: no waiting on a seat with nothing legal to pick', () => {
    const { s, updates, playTurn } = squadSession([0, 2, 4]);
    playTurn();
    // No timer advanced: the replacement already happened.
    expect(s.state.phase).toBe('choose');
    expect([3, 5]).toContain(s.state.sides[1].active[0]);
    // Clients see the faint turn first (replace pending, nothing for the exhausted seat to do),
    // then the switch-in.
    const phases = updates('u0').map((p) => p.view.phase);
    expect(phases.slice(-2)).toEqual(['replace', 'choose']);
    const pending = updates('u1').find((p) => p.view.phase === 'replace')!;
    expect(pending.request.wait).toBe(true);
    expect(pending.request.slots[0].needed).toBe(false);
  });

  it('when both slots need a body, the partner still picks their own and the other is filled', () => {
    const { s, updates, playTurn } = squadSession([0, 1, 2, 4]);
    playTurn();
    expect(s.state.phase).toBe('replace');
    expect(updates('u2').at(-1)!.request.switchTargets).toEqual([3, 5]);
    // The partner takes what would have been the default for the exhausted slot.
    expect(s.choose('u2', s.state.turn, [{ type: 'pass' }, { type: 'switch', to: 3 }])).toBeNull();
    expect(s.state.phase).toBe('choose');
    expect(s.state.sides[1].active).toEqual([5, 3]);
  });
});
