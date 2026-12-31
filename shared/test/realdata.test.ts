import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle, getRequest } from '../src/engine';
import { Rng } from '../src/rng';
import { randomTeam } from '../src/teams';
import type { BattleState, Format, SideChoice, SideId } from '../src/types';

function pick(state: BattleState, side: SideId, rng: Rng): SideChoice {
  const req = getRequest(state, DEX, side);
  const used = new Set<number>();
  return req.slots.map((slot) => {
    if (!slot.needed) return { type: 'pass' as const };
    const free = req.switchTargets.filter((t) => !used.has(t));
    if (slot.forceSwitch || (free.length && !slot.trapped && !slot.charging && rng.chance(1, 10))) {
      const to = free[rng.int(free.length)];
      used.add(to);
      return { type: 'switch' as const, to };
    }
    const ok = slot.moves.filter((m) => !m.disabled);
    return { type: 'move' as const, move: ok.length ? ok[rng.int(ok.length)].index : 0, target: rng.int(state.activeCount) };
  });
}

describe('battles with the real data', () => {
  it.each(['singles', 'doubles'] as Format[])('%s random battles finish', (format) => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = new Rng({ rng: seed * 7 });
      let { state } = createBattle(DEX, format, [randomTeam(DEX, seed), randomTeam(DEX, seed + 1000)], ['A', 'B'], seed);
      let turns = 0;
      while (state.phase !== 'ended' && turns++ < 1000) state = applyTurn(state, DEX, [pick(state, 0, rng), pick(state, 1, rng)]).state;
      expect(state.phase).toBe('ended');
    }
  });
});
