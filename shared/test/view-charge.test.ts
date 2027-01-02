// The view's display-only `charging` field: a battle view exposes which move a creature is
// charging (and its semi-invulnerability state) for BOTH sides — the charging move is public
// information in the official games, announced to each player as it is used. The engine's
// charge mechanics themselves are covered by the engine tests and are untouched here.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle } from '../src/engine';
import { viewFor, type ChargeView } from '../src/view';
import type { BattleState, SideChoice } from '../src/types';

const M = (i: number): SideChoice => [{ type: 'move', move: i }];
const set = (id: string, moves: string[]): { name: string; members: { species: string; moves: string[]; item: string; ability: string }[] } => ({
  name: 'x',
  members: [{ species: id, moves, item: '', ability: DEX.species[id]!.abilities[0] ?? '' }],
});

function start(moves0: string[], moves1: string[]): BattleState {
  return createBattle(DEX, 'singles', [set('charizard', moves0), set('snorlax', moves1)], ['A', 'B'], 4).state;
}
const mine = (v: ReturnType<typeof viewFor>) => v.sides[0].team[v.sides[0].active[0]!];
const theirs = (v: ReturnType<typeof viewFor>) => v.sides[1].team[v.sides[1].active[0]!];

describe('view exposes the charging move (display only)', () => {
  it('Solar Beam: charging on the charge turn, null after the strike', () => {
    const s = start(['solar-beam', 'flamethrower', 'swords-dance', 'rest'], ['body-slam', 'rest', 'curse', 'earthquake']);
    const r1 = applyTurn(s, DEX, [M(0), M(0)]);
    const v1 = viewFor(r1.state, 0);
    expect(mine(v1).charging).toEqual({ move: 'solar-beam' });
    // The opponent's view of the same field shows it too (public information).
    expect(mine(viewFor(r1.state, 1)).charging).toEqual({ move: 'solar-beam' });
    expect(theirs(v1).charging).toBeNull();
    const r2 = applyTurn(r1.state, DEX, [[{ type: 'pass' }], M(0)]);
    expect(viewFor(r2.state, 0).sides[0].team[0].charging).toBeNull();
  });

  it('Fly carries state "air", Dig "ground", Dive "water" (from the real move data)', () => {
    const fly = start(['fly', 'flamethrower', 'swords-dance', 'rest'], ['body-slam', 'rest', 'curse', 'earthquake']);
    const rFly = applyTurn(fly, DEX, [M(0), M(0)]);
    expect(mine(viewFor(rFly.state, 0)).charging).toEqual({ move: 'fly', state: 'air' } satisfies ChargeView);
    const dig = start(['dig', 'flamethrower', 'swords-dance', 'rest'], ['body-slam', 'rest', 'curse', 'earthquake']);
    const rDig = applyTurn(dig, DEX, [M(0), M(0)]);
    expect(mine(viewFor(rDig.state, 0)).charging).toEqual({ move: 'dig', state: 'ground' });
    const dive = start(['dive', 'flamethrower', 'swords-dance', 'rest'], ['body-slam', 'rest', 'curse', 'earthquake']);
    const rDive = applyTurn(dive, DEX, [M(0), M(0)]);
    expect(mine(viewFor(rDive.state, 0)).charging).toEqual({ move: 'dive', state: 'water' });
  });

  it('a non-charging move never sets the field; the field shape snapshots', () => {
    const s = start(['flamethrower', 'swords-dance', 'rest', 'fly'], ['body-slam', 'rest', 'curse', 'earthquake']);
    const r = applyTurn(s, DEX, [M(0), M(0)]);
    const v = viewFor(r.state, 0);
    expect(mine(v).charging).toBeNull();
    expect(theirs(v).charging).toBeNull();
    // Field shape: exactly one optional-state object or null.
    const json = JSON.parse(JSON.stringify(mine(v))) as Record<string, unknown>;
    expect(json).toHaveProperty('charging', null);
  });
});
