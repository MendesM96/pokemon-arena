// Focused check: an item choice consumes exactly one stocked entry.
import { describe, expect, it } from 'vitest';
import { DEX, randomTeam, type ServerMessage } from '@arena/shared';
import { BattleSession } from '../src/session';

function setup(items: { uid: string; item: 'potion' | 'full-heal' }[]) {
  const sent: { userId: string; msg: ServerMessage }[] = [];
  const s = new BattleSession({
    id: 'b1', format: 'singles', seed: 42,
    players: [
      { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
      { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
    ],
    items: { side: 0, entries: items },
    initial: [[{ hp: 10 }], undefined],
    send: (userId, msg) => sent.push({ userId, msg }),
  });
  s.start();
  return { s, sent };
}

describe('session item consumption', () => {
  it('one item choice consumes exactly one entry and the stock reaches the payload', () => {
    const { s, sent } = setup([{ uid: '1', item: 'potion' }, { uid: '2', item: 'full-heal' }]);
    const p0 = sent.find((x) => x.userId === 'u0' && x.msg.t === 'battle');
    if (p0?.msg.t !== 'battle') throw new Error('no battle payload');
    expect(p0.msg.items!.map((e) => e.item)).toEqual(['potion', 'full-heal']);
    const choice = [{ type: 'item', item: 'potion', target: 0 }];
    expect(s.choose('u0', 1, choice)).toBeNull();
    expect(s.choose('u1', 1, [{ type: 'move', move: 0 }])).toBeNull();
    expect(s.remainingItems().map((e) => e.item)).toEqual(['full-heal']);
    const upd = [...sent].reverse().find((x) => x.userId === 'u0' && x.msg.t === 'battleUpdate');
    if (upd?.msg.t !== 'battleUpdate') throw new Error('no update');
    expect(upd.msg.items!.map((e) => e.item)).toEqual(['full-heal']);
  });
});
