// The view's display-only `confusedTurns` field: a battle view exposes the remaining confusion
// turns for BOTH sides — confusion is public information in the official games (both players
// watch "X is confused" and the wobble each turn). The engine's confusion mechanics themselves
// are covered by the engine tests (mechanics.test.ts, confusion.test.ts) and are untouched here.
// Proven per-turn: the field mirrors the engine's counter while confused, is absent after
// snap-out, and cleared on switch-out (a re-entered creature is fresh).
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle } from '../src/engine';
import { viewFor } from '../src/view';
import type { BattleState, SideChoice, TeamSet } from '../src/types';

const M = (i: number): SideChoice => [{ type: 'move', move: i }];
const teamOf = (members: [string, string[]][]): TeamSet => ({
  name: 'x',
  members: members.map(([species, moves]) => ({ species, moves, item: '', ability: DEX.species[species]!.abilities[0] ?? '' })),
});

// Real dex: Golduck (a Confuse Ray learner) leads; the lead is confused in the application
// turn (it acts after the confuser), so the state's counter is the drawn duration minus one.
const CONFUSER: [string, string[]] = ['golduck', ['confuse-ray', 'screech', 'surf', 'rest']];
const VICTIM: [string, string[]] = ['snorlax', ['body-slam', 'rest', 'curse', 'earthquake']];
const BENCH: [string, string[]] = ['slowbro', ['surf', 'psychic', 'rest', 'ice-beam']];

function start(): BattleState {
  return createBattle(DEX, 'singles', [teamOf([CONFUSER, BENCH]), teamOf([VICTIM, BENCH])], ['A', 'B'], 4).state;
}
/** The side whose creatures "you" (per the view) owns, and the opposing one. */
const ownSide = (v: ReturnType<typeof viewFor>) => v.sides.find((s) => s.id === v.you)!;
const foeSide = (v: ReturnType<typeof viewFor>) => v.sides.find((s) => s.id !== v.you)!;
const ownActive = (v: ReturnType<typeof viewFor>) => ownSide(v).team[ownSide(v).active[0]!];
const foeActive = (v: ReturnType<typeof viewFor>) => foeSide(v).team[foeSide(v).active[0]!];
const confuseIdx = CONFUSER[1].indexOf('confuse-ray');

describe('view exposes the remaining confusion turns (display only, both sides)', () => {
  it('confusion is on the view of the confused creature for BOTH sides, matching the engine state', () => {
    const s = start();
    const r = applyTurn(s, DEX, [M(confuseIdx), M(0)]);
    const applied = r.events.find((e) => e.t === 'confused' && e.turns > 0) as { turns: number } | undefined;
    expect(applied).toBeDefined();
    const drawn = applied!.turns;
    expect(drawn).toBeGreaterThanOrEqual(2);
    expect(drawn).toBeLessThanOrEqual(5);
    // My view of the (foe) confused creature and the opponent's view of its own confused
    // creature agree exactly, and both match the engine's (already once-ticked) counter.
    const stateTurns = r.state.sides[1].team[r.state.sides[1].active[0]!].confusedTurns;
    const v0 = viewFor(r.state, 0);
    const v1 = viewFor(r.state, 1);
    expect(foeActive(v0).confusedTurns).toBe(stateTurns);
    expect(ownActive(v1).confusedTurns).toBe(stateTurns);
    expect(stateTurns).toBeGreaterThan(0);
    // Standers-by are not confused: the field is simply absent (undefined).
    expect(ownActive(v0).confusedTurns).toBeUndefined();
    expect(foeActive(v1).confusedTurns).toBeUndefined();
  });

  it('cleared after snap-out; cleared on switch-out (re-entry is fresh)', () => {
    const s = start();
    let st = applyTurn(s, DEX, [M(confuseIdx), M(0)]).state;
    // Fast-forward: run turns until the view no longer carries a confusion counter.
    for (let i = 0; i < 8; i++) {
      if (!(foeActive(viewFor(st, 0))?.confusedTurns ?? 0)) break;
      st = applyTurn(st, DEX, [M(confuseIdx), M(0)]).state;
    }
    expect(foeActive(viewFor(st, 0)).confusedTurns).toBeUndefined();
    // Switch the (now healthy) flow back and confuse again, then bench the confused creature:
    // the fresh re-entry carries no confusion.
    const r1 = applyTurn(st, DEX, [M(confuseIdx), M(0)]);
    const confused = r1.state.sides[1].team[r1.state.sides[1].active[0]!];
    if (confused.confusedTurns > 0) {
      const surf = CONFUSER[1].indexOf('surf');
      const r2 = applyTurn(r1.state, DEX, [[{ type: 'move', move: surf }], [{ type: 'switch', to: 1 }]]);
      const v2 = viewFor(r2.state, 1);
      const active = v2.sides[1].team[v2.sides[1].active[0]!];
      expect(active.confusedTurns).toBeUndefined(); // a re-entered creature is fresh
    }
  });
});
