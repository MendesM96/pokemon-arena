import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoChoice, DEX, randomTeam, type ServerMessage } from '@arena/shared';
import { BattleSession, type SessionResult } from '../src/session';
import type { TurnLogRecord } from '../src/store/types';

function setup(format: 'singles' | 'doubles' = 'singles') {
  const sent: { userId: string; msg: ServerMessage }[] = [];
  const logs: TurnLogRecord[] = [];
  let result: SessionResult | null = null;
  const s = new BattleSession({
    id: 'b1', format, seed: 42,
    players: [
      { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
      { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
    ],
    send: (userId, msg) => sent.push({ userId, msg }),
    onLog: (rows) => logs.push(...rows),
    onEnd: (r) => (result = r),
  });
  s.start();
  const last = (userId: string) => [...sent].reverse().find((x) => x.userId === userId)!.msg;
  return { s, sent, logs, last, result: () => result };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('battle session', () => {
  it('sends each player a start payload and resolves when both choose', () => {
    const { s, sent, logs, last } = setup();
    expect(sent.filter((x) => x.msg.t === 'battle')).toHaveLength(2);
    expect(s.choose('u0', 1, autoChoice(s.state, DEX, 0))).toBeNull();
    const ack = last('u0');
    expect(ack.t === 'battleUpdate' && ack.chosen).toBe(true);
    expect(s.choose('u0', 1, autoChoice(s.state, DEX, 0))).toMatch(/already/);
    expect(s.choose('u1', 1, autoChoice(s.state, DEX, 1))).toBeNull();
    expect(logs.map((l) => l.phase)).toEqual(['start', 'choose']);
    expect(logs[1].turn).toBe(1);
    const upd = last('u1');
    expect(upd.t).toBe('battleUpdate');
    if (upd.t === 'battleUpdate') expect(upd.events.length).toBeGreaterThan(0);
  });

  it('rejects illegal, stale and foreign choices', () => {
    const { s } = setup();
    expect(s.choose('u0', 1, [{ type: 'move', move: 9 }])).toMatch(/invalid move/);
    expect(s.choose('u0', 1, 'hax')).toMatch(/array/);
    expect(s.choose('u0', 7, autoChoice(s.state, DEX, 0))).toMatch(/turn/);
    expect(s.choose('stranger', 1, autoChoice(s.state, DEX, 0))).toMatch(/not in this battle/);
  });

  it("never sends a player the opponent's unrevealed bench, moves or items", () => {
    const { sent } = setup('doubles');
    const toAlice = sent.filter((x) => x.userId === 'u0').map((x) => JSON.stringify(x.msg)).join();
    const bob = randomTeam(DEX, 2);
    const alice = randomTeam(DEX, 1);
    const aliceItems = new Set(alice.members.map((m) => m.item));
    const aliceMoves = new Set(alice.members.flatMap((m) => m.moves));
    const aliceSpecies = new Set(alice.members.map((m) => m.species));
    for (const m of bob.members.slice(2)) if (!aliceSpecies.has(m.species)) expect(toAlice).not.toContain(`"${m.species}"`);
    for (const m of bob.members) {
      if (!aliceItems.has(m.item)) expect(toAlice).not.toContain(`"${m.item}"`);
      for (const mv of m.moves) if (!aliceMoves.has(mv)) expect(toAlice).not.toContain(`"${mv}"`);
    }
  });

  it('auto-picks a move when the 60 second timer runs out', () => {
    const { s, logs } = setup();
    s.choose('u0', 1, autoChoice(s.state, DEX, 0));
    vi.advanceTimersByTime(59_000);
    expect(logs).toHaveLength(1);
    vi.advanceTimersByTime(1_500);
    expect(logs).toHaveLength(2);
    expect(s.state.turn).toBeGreaterThan(1);
  });

  it('forfeits a player who stays disconnected for 90 seconds', () => {
    const { s, result, sent } = setup();
    s.disconnect('u1');
    expect(sent.some((x) => x.userId === 'u0' && x.msg.t === 'opponentStatus' && !x.msg.connected)).toBe(true);
    vi.advanceTimersByTime(89_000);
    expect(result()).toBeNull();
    vi.advanceTimersByTime(1_500);
    expect(result()?.winner).toBe(0);
    expect(result()?.reason).toBe('forfeit');
  });

  it('pauses the turn timer while disconnected and resumes on reconnect', () => {
    const { s, logs, last } = setup();
    s.choose('u0', 1, autoChoice(s.state, DEX, 0));
    vi.advanceTimersByTime(50_000);
    s.disconnect('u1');
    vi.advanceTimersByTime(80_000); // would have timed out without the pause
    expect(logs).toHaveLength(1);
    s.reconnect('u1');
    const resumed = last('u1');
    expect(resumed.t === 'battle' && resumed.resumed).toBe(true);
    if (resumed.t === 'battle') expect(resumed.deadline! - Date.now()).toBe(15_000);
    vi.advanceTimersByTime(15_500);
    expect(logs).toHaveLength(2);
  });

  it('forfeit ends the battle for both', () => {
    const { s, sent, result } = setup();
    s.forfeit('u0');
    expect(result()?.winner).toBe(1);
    expect(sent.filter((x) => x.msg.t === 'battleEnd')).toHaveLength(2);
    expect(s.choose('u1', 1, autoChoice(s.state, DEX, 1))).toMatch(/over/);
  });

  it('plays a full battle to the end through timeouts alone', () => {
    const { s, result, logs } = setup('doubles');
    for (let i = 0; i < 2000 && !result(); i++) vi.advanceTimersByTime(60_000);
    expect(result()).not.toBeNull();
    expect(s.ended).toBe(true);
    expect(logs.at(-1)!.events.some((e) => e.t === 'end')).toBe(true);
  });
});
