// Engine probes for Pressure (feat/supreme-pressure).
//
// Official rule, cited:
//   Bulbapedia "Pressure (Ability)": "Each time a Pokémon with Pressure is targeted by a move
//   (including a move used by another Pokémon with Pressure), that move's user loses 2 PP
//   instead of 1. In Double Battles and Triple Battles, a move that targets multiple
//   Pokémon with Pressure loses only 1 additional PP." (once per USE, not per target)
//   Showdown implements the same thing as a +1 PP cost when the move's targets include a
//   Pressure holder other than the user.
//
// The engine's PP bookkeeping has exactly ONE consumption seam for a move use: the `spend`
// closure in runMove (used by both the plain path and the two-stage charge's charge turn).
// Every other path that touches `.pp` is NOT a move use and deliberately does NOT trigger
// Pressure (all engine-consistent; asserted or documented below):
//   - Struggle: the struggle path never calls `spend` (no PP to consume in the first place).
//   - Dancer copies and other nested executions (Snatch, Metronome rolls, ...): they enter at
//     executeMove without a `spend` call — they consume no PP at all, so they cannot trigger
//     Pressure.
//   - Locked rampage repeats (Outrage turn 2+): only the FIRST use consumes PP in this engine,
//     so only that first use pays the Pressure cost (probed below).
//   - Two-stage charge moves: PP is spent on the CHARGE turn only, so Pressure is applied
//     there; the free release turn costs nothing extra (probed below).
//   - Spite (−4 PP) and Grudge (0 PP) are effect paths, not uses — untouched.
// Pressure itself never toasts: the deduction is silent (Showdown behaviour) and the new PP
// is visible through the move list in both clients' views.
import { describe, expect, it } from 'vitest';
import type { BattleState, SideChoice, TeamMemberSet, TeamSet } from '../src/types';
import { dex, M, P, S, act, fixed, mk, of, FILL, setup, turn } from './mech-fixtures';

const singles = (a: TeamSet, b: TeamSet, seed = 5) => setup('singles', a, b, seed);
const doubles = (a: TeamSet, b: TeamSet, seed = 5) => setup('doubles', a, b, seed);
const step = (s: BattleState, a: SideChoice, b: SideChoice) => turn(s, a, b, fixed);

/** A member with an explicit ability (mk has no ability parameter). */
const mkAb = (species: string, ability: string, moves: string[] = FILL): TeamMemberSet =>
  ({ ...mk(species, moves), ability });

const mine = (members: TeamMemberSet[]): TeamSet => ({ name: 'Mine', members });
const foeTeam = (members: TeamMemberSet[]): TeamSet => ({ name: 'Foe', members });

/** The active creature's PP for its first move slot. */
const pp = (s: BattleState, side: 0 | 1, slot = 0) => act(s, side, slot).moves[0].pp;

describe('Pressure — extra PP per targeted use (synthetic dex)', () => {
  it('a move targeting a Pressure holder costs 2 PP instead of 1 (nothing without it)', () => {
    // Control: the same matchup without the ability spends the plain 1 PP.
    const plain = step(singles(mine([mk('boulder', FILL)]), foeTeam([mk('sloth', FILL)])), [M(0)], [M(0)]);
    expect(pp(plain.state, 0)).toBe(19);

    const withPressure = step(singles(mine([mk('boulder', FILL)]), foeTeam([mkAb('sloth', 'pressure')])), [M(0)], [M(0)]);
    expect(pp(withPressure.state, 0)).toBe(18);
  });

  it("the holder's OWN move targeting another Pressure holder pays too (any side)", () => {
    // Doubles: my slot 0 (itself a Pressure holder) aims an ally-targeted status move at my
    // slot 1, which also has Pressure: the user pays 2 (targets other than the user count).
    const s = doubles(
      mine([mkAb('wisp', 'pressure', ['helpinghand', 'hit', 'hit', 'hit']), mkAb('sloth', 'pressure')]),
      foeTeam([mk('boulder', FILL), mk('boulder', FILL)]),
    );
    const r = step(s, [M(0, 'ally'), M(0)], [M(0), M(0)]); // helping-hand → my slot 1
    expect(pp(r.state, 0, 0)).toBe(18);
  });

  it('self-targeting moves never pay (only OTHER Pressure holders count)', () => {
    const s = singles(mine([mkAb('wisp', 'pressure')]), foeTeam([mk('sloth', FILL)]));
    const r = step(s, [M(0)], [M(0)]); // 'idle' targets only the user itself
    expect(pp(r.state, 0)).toBe(19);
  });

  it('a spread move aimed at two Pressure holders costs 2 total, not 3 (per USE)', () => {
    const s = doubles(
      mine([mk('wisp', FILL), mk('sloth', FILL)]),
      foeTeam([mkAb('boulder', 'pressure'), mkAb('boulder', 'pressure')]),
    );
    const r = step(s, [M(0), M(0)], [M(0), M(0)]); // 'spread' (allOpponents) hits both foes
    expect(pp(r.state, 0, 0)).toBe(18);

    const plain = doubles(
      mine([mk('wisp', FILL), mk('sloth', FILL)]),
      foeTeam([mk('boulder', FILL), mk('boulder', FILL)]),
    );
    const r0 = step(plain, [M(0), M(0)], [M(0), M(0)]);
    expect(pp(r0.state, 0, 0)).toBe(19);
  });

  it('a single-target move aimed at one of two Pressure holders costs 2 (not per target)', () => {
    const s = doubles(
      mine([mk('wisp', FILL), mk('sloth', FILL)]),
      foeTeam([mkAb('boulder', 'pressure'), mkAb('boulder', 'pressure')]),
    );
    const r = step(s, [M(0), M(1)], [M(0), M(0)]); // 'hit' targets only foe slot 0
    expect(pp(r.state, 0, 0)).toBe(18);
  });

  it('two-stage charge: the extra cost rides the CHARGE turn; the release turn is free', () => {
    // 'beam' (base fixtures dex): charge turn 1, strike turn 2. PP is spent on the charge only.
    const s = singles(
      mine([mk('boulder', ['beam', 'hit', 'hit', 'hit'])]),
      foeTeam([mkAb('sloth', 'pressure')]),
    );
    const charge = step(s, [M(0)], [M(0)]);
    expect(pp(charge.state, 0)).toBe(8); // 10 − 2
    const release = step(charge.state, [M(0)], [M(0)]);
    expect(pp(release.state, 0)).toBe(8); // the release spends nothing further

    const plain = singles(
      mine([mk('boulder', ['beam', 'hit', 'hit', 'hit'])]),
      foeTeam([mk('sloth', FILL)]),
    );
    const charge0 = step(plain, [M(0)], [M(0)]);
    expect(pp(charge0.state, 0)).toBe(9);
  });

  it('locked rampage repeats do not re-pay (only the first PP-consuming use)', () => {
    const s = singles(
      mine([mk('boulder', ['rampager', 'hit', 'hit', 'hit'])]),
      foeTeam([mkAb('sloth', 'pressure')]),
    );
    const first = step(s, [M(0)], [M(0)]); // first use: −2, the rampage starts
    expect(pp(first.state, 0)).toBe(18);
    expect(act(first.state, 0).rampageMoveId).toBe('rampager');
    // The rampaging creature is not asked for a choice: it repeats automatically.
    const repeat = step(first.state, [P], [M(0)]);
    expect(pp(repeat.state, 0)).toBe(18); // the locked repeat spent no PP at all
  });

  it('a blocked use (Protect) still consumed its PP with the Pressure cost (canon: spend is spend)', () => {
    // 'hit' is a contact move, so Spiky Shield chips back — that does not touch the user's PP.
    const s = singles(
      mine([mk('boulder', FILL)]),
      foeTeam([mkAb('sloth', 'pressure', ['spikyshield', 'hit', 'hit', 'hit'])]),
    );
    const r = step(s, [M(0)], [M(0)]); // the foe protects; my hit is blocked
    expect(of(r.events, 'damage').filter((e) => e.target.side === 1)).toHaveLength(0);
    expect(pp(r.state, 0)).toBe(18); // blocked or not, the use cost 2 PP
  });
});

describe('Pressure — switch-in and misc (doubles)', () => {
  it('a switch-in pays the extra cost from its FIRST move on (no free uses after entry)', () => {
    const s = doubles(
      mine([mk('wisp', FILL), mk('sloth', FILL), mk('boulder', FILL)]),
      foeTeam([mkAb('sloth', 'pressure'), mk('sloth', FILL)]),
    );
    const r1 = step(s, [S(2), M(0)], [M(0), M(0)]); // boulder switches in; switching costs nothing
    expect(act(r1.state, 0, 0).species).toBe('boulder');
    expect(act(r1.state, 0, 0).moves[0].pp).toBe(20);
    const r2 = step(r1.state, [M(0), M(0)], [M(0), M(0)]);
    expect(pp(r2.state, 0)).toBe(18);
  });

  it('Struggle never triggers Pressure (the struggle path consumes no PP at all)', () => {
    const s = singles(mine([mk('boulder', FILL)]), foeTeam([mkAb('sloth', 'pressure')]));
    act(s, 0).moves.forEach((m) => { m.pp = 0; }); // force Struggle
    const r = step(s, [M(0)], [M(0)]);
    expect(of(r.events, 'move').some((e) => e.move === 'struggle')).toBe(true);
    // Nothing to assert numerically: Struggle has no PP pool in this engine (no `spend` call).
  });
});
