// Engine probes for Supreme Overlord (feat/supreme-pressure).
//
// Official rule, cited:
//   Bulbapedia "Supreme Overlord (Ability)": "When the Pokémon enters battle, its Attack and
//   Sp. Attack are increased by 10% for each fainted ally currently in its party." (Gen IX)
//   Showdown implements the boost at switch-in from `side.totalFainted` — an ENTRY SNAPSHOT:
//   a faint while the holder is already out has no immediate effect and only shows up the
//   next time the holder switches in. The faint count is the same per-faint-event tally Last
//   Respects reads (a revived ally that faints again counts again; a member carried into the
//   battle ALREADY fainted from a previous gauntlet battle was never fainted THIS battle and
//   does not count). Battle start counts as an entry (always 0 fainted allies at that point).
//
// Implementation shape: the multiplier lives in the damage pipeline's ability layer (like
// Huge Power, a silent offensive-stat multiplier) but reads `overlordStacks`, a per-creature
// field snapshotted in the engine's onEntry hook (the same hook Intrepid Sword /
// Dauntless Shield / Special Order use). It is NEVER read live from the side tally.
import { describe, expect, it } from 'vitest';
import type { BattleEvent, BattleState, CarrySquad, SideChoice, TeamMemberSet, TeamSet } from '../src/types';
import { calcDamage } from '../src/damage';
import { createBattle } from '../src/engine';
import { dex, M, P, S, act, fixed, mk, of, FILL, turn } from './mech-fixtures';

const singles = (a: TeamSet, b: TeamSet, seed = 5) =>
  createBattle(dex, 'singles', [a, b], ['A', 'B'], seed).state;
const doubles = (a: TeamSet, b: TeamSet, seed = 5) =>
  createBattle(dex, 'doubles', [a, b], ['A', 'B'], seed).state;
const step = (s: BattleState, a: SideChoice, b: SideChoice) => turn(s, a, b, fixed);

const mkAb = (species: string, ability: string, moves: string[] = FILL): TeamMemberSet =>
  ({ ...mk(species, moves), ability });
const mine = (members: TeamMemberSet[]): TeamSet => ({ name: 'Mine', members });
const foeTeam = (members: TeamMemberSet[]): TeamSet => ({ name: 'Foe', members });

/** Harmless foe slots: they never attack except on the scripted KO turns, so the holder's
 *  HP never moves and every probe stays purely about the multiplier. */
const IDLE = ['idle', 'idle', 'idle', 'idle'];
const KOER = ['hit-fast', 'idle', 'idle', 'idle'];

const stacks = (s: BattleState, side: 0 | 1, slot = 0) => act(s, side, slot).overlordStacks;
const toasts = (ev: BattleEvent[], ability: string) => of(ev, 'ability').filter((e) => e.ability === ability);

/** The damage of the single move hit that lands on the foe side this turn. */
function hitOnFoe(r: { events: BattleEvent[] }): number[] {
  return of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1).map((e) => e.amount);
}

/** Mirrors the engine's own damage call: the creature snapshot spread carries
 *  `overlordStacks`, so a mismatch means the engine computed a different multiplier. */
function mirror(s: BattleState, target = 0): number {
  const me = act(s, 0);
  const foe = act(s, 1, target);
  return calcDamage({
    attacker: { ...me, item: null, types: me.types, hp: me.hp, maxHp: me.maxHp },
    defender: { ...foe, item: null, types: foe.types },
    move: { ...dex.moves['hit']! },
    crit: false, roll: 100, spread: false, weather: null,
  }).damage;
}

describe('Supreme Overlord — entry snapshot (synthetic dex, doubles)', () => {
  it('battle start counts as an entry: the lead snapshots 0 fainted allies', () => {
    const s = doubles(
      mine([mkAb('wisp', 'supreme-overlord'), mk('sloth', FILL)]),
      foeTeam([mk('boulder', IDLE), mk('boulder', IDLE)]),
    );
    expect(stacks(s, 0, 0)).toBe(0);
  });

  it('an ally faint while the holder is out has NO immediate effect — not even same-turn', () => {
    const s = doubles(
      mine([mkAb('wisp', 'supreme-overlord'), mk('sloth', IDLE), mk('frosty', IDLE), mk('sprout', IDLE)]),
      foeTeam([mk('boulder', KOER), mk('boulder', IDLE)]),
    );
    act(s, 0, 1).hp = 1; // the frail ally
    // The foe's +1-priority hit faints the ally BEFORE the holder acts this same turn: the
    // holder's damage that very turn must still be the BASE amount (no live tally read).
    const r1 = step(s, [M(0), M(0)], [M(0, 1), M(1)]);
    const d1 = hitOnFoe(r1);
    expect(d1).toHaveLength(1);
    expect(d1[0]).toBe(mirror(r1.state, 0));
    expect(toasts(r1.events, 'supreme-overlord')).toHaveLength(0);
    expect(stacks(r1.state, 0, 0)).toBe(0); // still the entry snapshot
    expect(r1.state.sides[0].totalFainted).toBe(1); // the tally grew...

    // ...and the NEXT turn's hit is still base: no live update while it stays out.
    const s2 = step(r1.state, [P, S(2)], [P, P]).state; // a replacement fills the slot
    const r2 = step(s2, [M(0), M(0)], [M(1), M(1)]);
    const d2 = hitOnFoe(r2);
    expect(d2).toHaveLength(1);
    expect(d2[0]).toBe(mirror(r2.state, 0));
    expect(toasts(r2.events, 'supreme-overlord')).toHaveLength(0);
  });

  it('switching out and back in re-applies the tally: +10% per fainted ally (toast at hit time)', () => {
    const s = doubles(
      mine([mkAb('wisp', 'supreme-overlord'), mk('sloth', IDLE), mk('frosty', IDLE), mk('sprout', IDLE)]),
      foeTeam([mk('boulder', KOER), mk('boulder', IDLE)]),
    );
    act(s, 0, 1).hp = 1;
    let st = step(s, [M(0), M(0)], [M(0, 1), M(1)]).state; // ally faints (tally 1, stacks stay 0)
    st = step(st, [P, S(2)], [P, P]).state; // a replacement fills the slot
    st = step(st, [S(3), M(0)], [M(1), M(1)]).state; // the holder switches OUT (sprout steps in)
    expect(act(st, 0, 0).species).toBe('sprout');
    st = step(st, [S(0), M(0)], [M(1), M(1)]).state; // ...and back IN → new snapshot
    expect(act(st, 0, 0).species).toBe('wisp');
    expect(stacks(st, 0, 0)).toBe(1); // snapshot taken at entry
    const r = step(st, [M(0), M(0)], [M(1), M(1)]);
    const d = hitOnFoe(r);
    expect(d).toHaveLength(1);
    expect(d[0]).toBe(mirror(r.state, 0)); // mirror reads stacks=1 → ×1.1
    expect(toasts(r.events, 'supreme-overlord')).toHaveLength(1); // Huge-Power style hit toast
  });

  it('revived-refaint tally: faint → Revive → faint again counts +2 at the next entry', () => {
    const s = doubles(
      mine([mkAb('wisp', 'supreme-overlord'), mk('sloth', IDLE), mk('frosty', IDLE), mk('sprout', IDLE)]),
      foeTeam([mk('boulder', KOER), mk('boulder', IDLE)]),
    );
    act(s, 0, 1).hp = 1;
    let st = step(s, [M(0), M(0)], [M(0, 1), M(1)]).state; // ally faints (tally 1)
    st = step(st, [P, S(2)], [P, P]).state; // replacement fills the slot
    // Revive the benched ally (the tally must NOT shrink), then send it back in to faint again.
    st = step(st, [{ type: 'item', item: 'revive', target: 1 }, M(0)], [M(1), M(1)]).state;
    expect(st.sides[0].team[1].fainted).toBe(false);
    expect(st.sides[0].totalFainted).toBe(1); // the tally survives the Revive
    st.sides[0].team[1].hp = 1; // frail again
    st = step(st, [M(0), S(1)], [M(1), M(1)]).state; // the ally steps back in
    st = step(st, [M(0), M(0)], [M(0, 1), M(1)]).state; // ...and faints again (tally 2)
    expect(st.sides[0].totalFainted).toBe(2);
    expect(st.sides[0].team[1].fainted).toBe(true);
    st = step(st, [P, S(2)], [P, P]).state; // replacement
    st = step(st, [S(3), M(0)], [M(1), M(1)]).state; // holder out
    st = step(st, [S(0), M(0)], [M(1), M(1)]).state; // holder in → stacks 2
    expect(stacks(st, 0, 0)).toBe(2);
    const r = step(st, [M(0), M(0)], [M(1), M(1)]);
    expect(hitOnFoe(r)[0]).toBe(mirror(r.state, 0)); // ×1.2
    expect(toasts(r.events, 'supreme-overlord')).toHaveLength(1);
  });
});

describe('Supreme Overlord — side scoping and carry-over (singles)', () => {
  it('a member carried into the battle ALREADY fainted does not count (previous-battle faint)', () => {
    // Hard-gauntlet flow: the lead fainted in the PREVIOUS battle and stays down (hard rule);
    // the holder leads instead. Its entry snapshot must ignore the carried faint.
    const members = [mk('sloth', FILL), mkAb('wisp', 'supreme-overlord')];
    const carry: CarrySquad = [{ fainted: true }, null];
    const { state: st } = createBattle(dex, 'singles',
      [{ name: 'Mine', members }, foeTeam([mk('boulder', FILL)])], ['A', 'B'], 7, [carry, undefined]);
    expect(st.sides[0].team[0].fainted).toBe(true); // down from the previous battle
    expect(st.sides[0].totalFainted).toBe(0); // never fainted THIS battle
    expect(stacks(st, 0, 0)).toBe(0); // the holder led: snapshot 0
  });

  it("foe-side faints never boost the holder (the tally is the holder's OWN side)", () => {
    const s = singles(
      mine([mkAb('wisp', 'supreme-overlord')]),
      foeTeam([mk('sloth', FILL)]),
    );
    act(s, 1).hp = 1;
    const r = step(s, [M(0)], [M(0)]); // the foe faints to my hit
    expect(r.state.sides[1].totalFainted).toBe(1);
    expect(stacks(r.state, 0, 0)).toBe(0);
  });
});
