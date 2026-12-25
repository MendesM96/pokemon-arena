import { describe, expect, it } from 'vitest';
import { applyTurn, createBattle } from '../src/engine';
import { viewFor } from '../src/view';
import { dex, team } from './fixtures';

describe('per-player views hide unrevealed information', () => {
  const t0 = team([{ species: 'boulder', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'moss' }]);
  const t1 = team([{ species: 'sloth', moves: ['tackle', 'guard', 'rest', 'jab'], item: 'gauntlet' }, { species: 'wisp', moves: ['shadow', 'guard', 'rest', 'jab'], item: 'seed' }]);

  it('shows the full own team but only seen opponents', () => {
    const { state } = createBattle(dex, 'singles', [t0, t1], ['A', 'B'], 1);
    const v = viewFor(state, 0);
    expect(v.sides[0].team).toHaveLength(6);
    expect(v.sides[0].team[0].item).toBe('moss');
    expect(v.sides[0].team[0].moves[0].pp).toBe(35);
    expect(v.sides[1].team).toHaveLength(1);
    expect(v.sides[1].team[0].species).toBe('sloth');
    expect(v.sides[1].team[0].moves).toEqual([]);
    expect('item' in v.sides[1].team[0]).toBe(false);
    expect(v.sides[1].team[0].stats).toBeUndefined();
    expect(v.sides[1].teamSize).toBe(6);
    expect(v.sides[1].remaining).toBe(6);
    const json = JSON.stringify(v);
    expect(json).not.toContain('wisp');
    expect(json).not.toContain('gauntlet');
    expect(json).not.toContain('shadow');
  });

  it('reveals moves when used and creatures when sent out', () => {
    const { state } = createBattle(dex, 'singles', [t0, t1], ['A', 'B'], 1);
    const s1 = applyTurn(state, dex, [[{ type: 'move', move: 0 }], [{ type: 'move', move: 3 }]]).state;
    const v = viewFor(s1, 0);
    expect(v.sides[1].team[0].moves).toEqual([{ id: 'jab' }]);
    const s2 = applyTurn(s1, dex, [[{ type: 'move', move: 1 }], [{ type: 'switch', to: 1 }]]).state;
    const v2 = viewFor(s2, 0);
    expect(v2.sides[1].team.map((c) => c.species)).toEqual(['sloth', 'wisp']);
    expect(JSON.stringify(v2)).not.toContain('"seed"');
  });

  it('reveals an item once it activates', () => {
    const { state } = createBattle(dex, 'singles', [t0, t1], ['A', 'B'], 1);
    state.sides[0].team[0].hp = 10;
    const s1 = applyTurn(state, dex, [[{ type: 'move', move: 1 }], [{ type: 'move', move: 1 }]]).state;
    expect(viewFor(s1, 1).sides[0].team[0].item).toBe('moss');
  });
});
