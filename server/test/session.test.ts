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

  it('custom mechanics: the start announcement reaches only the holder\'s side (the item stays hidden)', () => {
    const mk = (species: string, item: string) => ({
      name: 't',
      members: [species, 'caterpie', 'weedle', 'magikarp', 'pidgey', 'zubat'].map((s, i) => ({
        species: s, moves: DEX.species[s].learnset.slice(0, 4), item: i === 0 ? item : 'oran-berry',
      })),
    });
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const s = new BattleSession({
      id: 'cx', format: 'singles', seed: 42,
      rules: { blockLegendary: false, blockMythical: false, customMechanics: true },
      players: [
        { userId: 'u0', username: 'alice', team: mk('rattata', 'underdog-charm') },
        { userId: 'u1', username: 'bob', team: mk('spearow', 'sitrus-berry') },
      ],
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    // Alice sees her Rattata's Underdog Charm announced and the boost in her own stats view.
    const toAlice = sent.filter((x) => x.userId === 'u0').map((x) => JSON.stringify(x.msg)).join();
    const toBob = sent.filter((x) => x.userId === 'u1').map((x) => JSON.stringify(x.msg)).join();
    expect(toAlice).toContain('CUSTOM: Rattata');
    expect(toAlice).toContain('Underdog Charm');
    expect(toBob).not.toContain('Underdog Charm');
    expect(toBob).not.toContain('underdog-charm');
    // The boost itself is public only through stats: Bob's view of Alice's Rattata carries no stats.
    const bobMsg = sent.find((x) => x.userId === 'u1' && x.msg.t === 'battle')!.msg;
    expect(bobMsg.t === 'battle' && bobMsg.view.sides[0].team[0].stats).toBeUndefined();
    expect(bobMsg.t === 'battle' && bobMsg.view.sides[0].team[0].item).toBeUndefined();
  });
});

describe('mega evolution through the session (server authoritative)', () => {
  const member = (species: string, item: string) => ({ species, moves: ['tackle', 'protect', 'tackle', 'tackle'], item, ability: '' });
  const withMega = () => {
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const fill = ['snorlax', 'machamp', 'pikachu', 'golem', 'lapras'].map((s) => member(s, ''));
    const mk = (first: ReturnType<typeof member>) => ({ name: 't', members: [first, ...fill] });
    const s = new BattleSession({
      id: 'b2', format: 'singles', seed: 5,
      players: [
        { userId: 'u0', username: 'alice', team: mk(member('charizard', 'charizardite-x')) },
        { userId: 'u1', username: 'bob', team: mk(member('gengar', 'gengarite')) },
      ],
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    return { s, sent };
  };

  it('rejects a Mega request from a player whose creature cannot Mega Evolve and never trusts the client', () => {
    const { s } = withMega();
    s.state.sides[1].team[0].item = 'leftovers'; // bob's holder lost the stone
    expect(s.choose('u1', 1, [{ type: 'move', move: 0, mega: true }])).toMatch(/cannot Mega Evolve/);
    expect(s.choose('u0', 1, [{ type: 'move', move: 0, mega: 1 }])).toMatch(/invalid mega flag/);
    expect(s.choose('u0', 1, [{ type: 'move', move: 0, mega: true }])).toBeNull();
  });

  it('starts normal, shows the Mega control only to its owner, and announces the transformation to both', () => {
    const { s, sent } = withMega();
    const first = (u: string) => sent.find((x) => x.userId === u && x.msg.t === 'battle')!.msg as Extract<ServerMessage, { t: 'battle' }>;
    expect(first('u0').view.sides[0].team[0].species).toBe('charizard');
    expect(first('u0').request.slots[0].mega).toBe('available');
    expect(first('u1').request.slots[0].mega).toBe('available');
    expect(JSON.stringify(first('u0'))).not.toContain('gengarite'); // the foe's stone stays hidden
    s.choose('u0', 1, [{ type: 'move', move: 1, mega: true }]);
    s.choose('u1', 1, [{ type: 'move', move: 1 }]);
    for (const u of ['u0', 'u1']) {
      const upd = [...sent].reverse().find((x) => x.userId === u && x.msg.t === 'battleUpdate')!.msg as Extract<ServerMessage, { t: 'battleUpdate' }>;
      expect(upd.events.some((e) => e.t === 'mega' && e.name === 'Mega Charizard X')).toBe(true);
    }
    expect(JSON.stringify(sent.filter((x) => x.userId === 'u0').map((x) => x.msg))).not.toContain('gengarite');
  });
});
