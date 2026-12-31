// Audit probes for Last Respects (Basculegion's signature move) — feat/last-respects.
//
// Official rule, cited:
//   Bulbapedia "Last Respects (move)": "Its base power, which starts at 50, is increased by an
//   additional 50 each time a Pokémon in the user's party faints during a battle. Revived
//   Pokémon who then faint again also count, with the base power capping at 5,050 after
//   Pokémon faint 100 times in the same battle." Ghost, Physical, 100% accuracy, PP 10, no
//   secondary effect (and not even contact).
//   Showdown data/moves.ts ("lastrespects"): basePower 50 with
//     basePowerCallback(pokemon) { return 50 + 50 * pokemon.side.totalFainted; }
//   — a SIDE tally of faint events (the user's own faints count too, e.g. after a Revive).
// NOTE: the audit brief guessed "30 + 30 per ally, cap 330"; both cited sources and this
// repo's own dex entry (power: 50 — official display data) say 50/+50/cap 5050, so these
// probes assert the cited official rule: BP 50/100/150/200/250/300 for 0..5 fainted allies
// on a 6-member singles side. The count is the side's faint EVENTS this battle (Showdown's
// side.totalFainted), so the tally is side-scoped and a doubles side (3 members) composes
// naturally; a fainted member carried over from a previous gauntlet battle does not count.
//
// STEP 0 (what the engine did before the fix): the dex entry existed (moves.ts, BP 50) and
// Basculegion/Houndstone learnsets carried it, but `movePower` had no case for the move —
// it hit as a STATIC 50 BP physical move. The probes below were written against that state
// and failed on every k ≥ 1 (k = 0 passed, pinning the harness itself).
//
// Hidden-info note: a side's faint count is public information (every faint is announced
// with a `faint` event), so no view changes are needed for either client to agree.
import { describe, expect, it } from 'vitest';
import { applyTurn, createBattle, type EngineOptions } from '../src/engine';
import { calcDamage } from '../src/damage';
import { DEX } from '../src/data';
import { GENDER_FORME_SPECIES } from '../src/data/genders';
import type { BattleEvent, BattleState, CarrySquad, Dex, MoveData, SideChoice, TeamMemberSet, TeamSet } from '../src/types';
import { dex as mechDex, M, P, S, act, fixed, mk, of, FILL } from './mech-fixtures';
import { team } from './fixtures';

// ---- synthetic-dex engine probes -------------------------------------------------------------
// The probe move mirrors the real dex entry's engine-relevant fields.
const LR_MOVE: MoveData = {
  id: 'lastrespects', name: 'Last Respects', type: 'Ghost', category: 'physical', power: 50, accuracy: 100,
  pp: 10, priority: 0, target: 'opponent', powerRule: 'lastRespects',
};
const dex: Dex = { ...mechDex, moves: { ...mechDex.moves, lastrespects: LR_MOVE } };
const setup = (a: TeamSet, b: TeamSet, seed = 5) => createBattle(dex, 'singles', [a, b], ['A', 'B'], seed).state;
const turn = (s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) =>
  applyTurn(s, dex, [c0, c1], opts);

const USER_MOVES = ['lastrespects', 'hit', 'hit', 'hit'];
const SAC_MOVES = ['snarl', 'hit', 'hit', 'hit']; // Snarl: a harmless status move (no damage)
// Sacrifical leads take NEUTRAL damage from the foe's Normal-type Nuke: no Steel/Rock
// (0.5x resist) and no Ghost (immunity) — so every sweep faint is a one-round real KO.
const SAC = ['blazer', 'tidal', 'frosty', 'swift', 'sprout'];
/** The foe: slower than the user (spe 40 vs 90) and hittable by Ghost; its Nuke (1000 BP,
 *  fixtures dex) KOs any sacrificial lead in one real engine faint. */
const FOE = team([mk('boulder', ['nuke', 'hit', 'hit', 'hit'])]);

/** A 6-member side where `k` sacrificial members lead and the Last Respects user ('wisp',
 *  a Ghost) waits behind them at index k — so sweeping the sacrificial members one by one
 *  leaves exactly k faints on the side, all while the user sat on the bench (replacement
 *  rule: the tally belongs to the SIDE, not to whoever is active). */
function side(k: number): TeamSet {
  return team([
    ...SAC.slice(0, k).map((sp) => mk(sp, SAC_MOVES)),
    mk('wisp', USER_MOVES),
    ...SAC.slice(k).map((sp) => mk(sp, SAC_MOVES)),
  ].slice(0, 6));
}

/** Sweeps `k` sacrificial members with the foe's Nuke (a real engine KO every round), then
 *  sends the next member in from each replace phase. Leaves the user active. */
function sweep(st: BattleState, k: number): BattleState {
  for (let i = 0; i < k; i++) {
    st = turn(st, [M(0)], [M(0)]).state; // my Snarl, then the foe's Nuke KOs my active
    expect(st.phase).toBe('replace');
    expect(act(st, 0).species).not.toBe('wisp'); // the user is never the one swept
    st = turn(st, [S(i + 1)], [P]).state; // the next member steps in
  }
  return st;
}

/** The damage of the single move hit that lands on the foe this turn. */
function hitOnFoe(r: { events: BattleEvent[] }): number {
  const hits = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
  expect(hits.length).toBe(1);
  return hits[0].amount;
}

/** Mirrors the engine's own damage call at the hit site (engine.ts): the same creature
 *  snapshots, resolved items (none here), effective types, no crit, roll 100 — with the
 *  expected base power, so a mismatch means the engine used a different power. */
function mirror(st: BattleState, bp: number): number {
  const me = act(st, 0);
  const foe = act(st, 1);
  return calcDamage({
    attacker: { ...me, item: null, types: me.types, hp: me.hp, maxHp: me.maxHp },
    defender: { ...foe, item: null, types: foe.types, hp: foe.hp, maxHp: foe.maxHp },
    move: { ...dex.moves['lastrespects']!, power: bp },
    crit: false, roll: 100, spread: false, weather: null,
  }).damage;
}

describe('Last Respects — engine probes (synthetic dex)', () => {
  it('0..5 fainted allies scale the BP 50/100/150/200/250/300 (exact seeded damage)', () => {
    for (let k = 0; k <= 5; k++) {
      const st = sweep(setup(side(k), FOE), k);
      expect(st.sides[0].totalFainted).toBe(k);
      expect(act(st, 0).species).toBe('wisp');
      expect(hitOnFoe(turn(st, [M(0)], [M(0)]))).toBe(mirror(st, 50 + 50 * k));
    }
  });

  it('foe-side faints do NOT count (the tally is side-scoped, not global)', () => {
    const st = setup(side(0), team([mk('sprout', FILL), mk('blazer', FILL)]));
    act(st, 1).hp = 5; // the first Last Respects KOs the foe's lead — a real engine faint
    const r1 = turn(st, [M(0)], [M(0)]);
    expect(st.sides[0].totalFainted).toBe(0);
    expect(r1.state.sides[1].totalFainted).toBe(1);
    const first = hitOnFoe(r1);
    const st2 = turn(r1.state, [P], [S(1)]).state; // the foe's replacement steps in
    const second = hitOnFoe(turn(st2, [M(0)], [M(0)]));
    expect(second).toBe(first); // unchanged: the foe's faint did not power the user up
    expect(second).toBe(mirror(st2, 50));
  });

  it('composes with Technician on the EFFECTIVE power (fires at 50 BP, not past 60)', () => {
    // 0 faints: effective 50 BP — inside Technician's ≤60 window (→ 75).
    const withTech = (k: number) => {
      const t = side(k);
      t.members[k].ability = 'technician'; // the Last Respects user sits at index k
      return t;
    };
    const st0 = setup(withTech(0), FOE);
    const r0 = turn(st0, [M(0)], [M(0)]);
    expect(hitOnFoe(r0)).toBe(mirror(st0, 50)); // the mirror's Technician applies (50 → 75)
    expect(of(r0.events, 'ability').some((e) => e.ability === 'technician')).toBe(true);
    // 1 fainted ally: effective 100 BP — outside the window, no Technician.
    const st1 = sweep(setup(withTech(1), FOE), 1);
    const r1 = turn(st1, [M(0)], [M(0)]);
    expect(hitOnFoe(r1)).toBe(mirror(st1, 100)); // 100 > 60: no boost on either side
    expect(of(r1.events, 'ability').some((e) => e.ability === 'technician')).toBe(false);
  });
});

// ---- real dex: data + seeded battle probes ----------------------------------------------------
const realFixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true };
const realTurn = (s: BattleState, c0: SideChoice, c1: SideChoice) => applyTurn(s, DEX, [c0, c1], realFixed);
const rm = (species: string, moves: string[]): TeamMemberSet => ({ species, moves, item: '', nature: 'hardy' });
const LR_SET = ['last-respects', 'surf', 'shadow-ball', 'rest'];
const HARM = ['growl', 'rest', 'defense-curl', 'tackle'];
/** Small helper so the battle constructions read cleanly. */
const mine = (members: TeamMemberSet[]): TeamSet => ({ name: 'Mine', members });
/** The KO engine: Ember hits the hp-1 sacrificial Snorlax at 1x and the hp-1 (or revived)
 *  Water/Ghost Basculegion at 0.5x — every hit lands for >=1, and 1 HP faints to any of it. */
const realFoe = (): TeamSet => ({ name: 'Foe', members: [rm('charmander', ['ember', 'growl', 'rest', 'defense-curl'])] });

/** A real 6-member side: k hp-1 sacrificial Snorlax leads, Basculegion waits at index k. */
function realSide(k: number): [TeamSet, CarrySquad] {
  const members = [
    ...Array.from({ length: k }, () => rm('snorlax', HARM)),
    rm('basculegion-male', LR_SET),
    ...Array.from({ length: 5 - k }, () => rm('snorlax', HARM)),
  ];
  return [{ name: 'Mine', members }, members.map((_, i) => (i < k ? { hp: 1 } : null))];
}

function realMirror(st: BattleState, bp: number): number {
  const me = act(st, 0);
  const foe = act(st, 1);
  return calcDamage({
    attacker: { ...me, item: null, types: me.types, hp: me.hp, maxHp: me.maxHp },
    defender: { ...foe, item: null, types: foe.types, hp: foe.hp, maxHp: foe.maxHp },
    move: { ...DEX.moves['last-respects']!, power: bp },
    crit: false, roll: 100, spread: false, weather: null,
  }).damage;
}

describe('Last Respects — real dex data (Basculegion)', () => {
  it('the dex entry is the official data: Ghost, physical, 50 BP, 100%, PP 10, no extras', () => {
    const m = DEX.moves['last-respects']!;
    expect(m.type).toBe('Ghost');
    expect(m.category).toBe('physical');
    expect(m.power).toBe(50);
    expect(m.accuracy).toBe(100);
    expect(m.pp).toBe(10);
    expect(m.priority).toBe(0);
    expect(m.target).toBe('opponent');
    expect(m.powerRule).toBe('lastRespects');
    expect(m.flags ?? []).toEqual([]); // no contact, no secondary-effect classes
    expect(m.status).toBeUndefined();
    expect(m.boosts).toBeUndefined();
  });

  it('Basculegion (both formes) and Houndstone learn it', () => {
    expect(DEX.species['basculegion-male']!.learnset).toContain('last-respects');
    expect(GENDER_FORME_SPECIES['basculegion-female']!.learnset).toContain('last-respects');
    expect(DEX.species['houndstone']!.learnset).toContain('last-respects');
  });
});

describe('Last Respects — seeded real-data battle probe (Basculegion)', () => {
  it('a swept side: 0..5 fainted allies → exact damage at BP 50/100/150/200/250/300', () => {
    for (let k = 0; k <= 5; k++) {
      const [mine, carry] = realSide(k);
      let st = createBattle(DEX, 'singles', [mine, realFoe()], ['A', 'B'], 11, [carry, undefined]).state;
      for (let i = 0; i < k; i++) {
        st = realTurn(st, [M(0)], [M(0)]).state; // Growl; the foe's Tackle KOs the hp-1 lead
        expect(st.phase).toBe('replace');
        st = realTurn(st, [S(i + 1)], [P]).state;
      }
      expect(st.sides[0].totalFainted).toBe(k);
      expect(act(st, 0).species).toBe('basculegion-male');
      const r = realTurn(st, [M(0)], [M(0)]);
      const hits = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
      expect(hits.length).toBe(1);
      expect(hits[0].amount).toBe(realMirror(st, 50 + 50 * k));
    }
  });

  it("the user's own faint counts too (Showdown's side.totalFainted): faint, revive, +50", () => {
    const members = [rm('basculegion-male', LR_SET), rm('snorlax', HARM)];
    let st = createBattle(DEX, 'singles', [mine(members), realFoe()], ['A', 'B'], 13, [[{ hp: 1 }, null], undefined]).state;
    // Turn 1: the hp-1 Basculegion is KO'd by Tackle — its OWN faint enters the side tally.
    st = realTurn(st, [M(0)], [M(0)]).state;
    expect(st.sides[0].team[0].fainted).toBe(true);
    expect(st.sides[0].totalFainted).toBe(1);
    expect(st.phase).toBe('replace');
    st = realTurn(st, [S(1)], [P]).state; // the partner steps in
    // The partner spends its turn Reviving Basculegion (team slot 0).
    st = realTurn(st, [{ type: 'item', item: 'revive', target: 0 }], [M(0)]).state;
    expect(st.sides[0].team[0].fainted).toBe(false);
    expect(st.sides[0].totalFainted).toBe(1); // the tally survives the Revive (official rule)
    st = realTurn(st, [S(0)], [P]).state; // Basculegion returns
    const r = realTurn(st, [M(0)], [M(0)]);
    const hits = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    expect(hits.length).toBe(1);
    expect(hits[0].amount).toBe(realMirror(st, 100)); // own faint counted: 50 + 50 = 100 BP
  });
});
