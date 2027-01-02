// The two-stage (charge / semi-invulnerable) move model against the REAL dex: on the charge
// turn of a semi-invulnerable move the target cannot be hit except by the official exception
// moves, a charging creature cannot switch out (or use items) until the move completes, and
// Phantom Force / Shadow Force strike through protection on their release turn.
// Official references (Bulbapedia): "Semi-invulnerable turn", "Fly (move)" Gen IV+ (No Guard,
// switch lock), "Shadow Force (move)" (protection bypass), "Solar Beam (move)" Gen II+
// (flinch/paralysis/confusion cancel the charge).
// Speed note: the charger always acts BEFORE its attacker below, so the charge is already up
// when the attacker's move resolves (the semi-invulnerable turn is observable).
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, autoChoice, createBattle, getRequest, validateChoice, type EngineOptions } from '../src/engine';
import type { BattleEvent, BattleState, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';

const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true };
const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const P: SlotChoice = { type: 'pass' };
const S = (to: number): SlotChoice => ({ type: 'switch', to });
const I = (item: string, target: number): SlotChoice => ({ type: 'item', item, target });
const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];

const set = (id: string, moves: string[], item = '', ability?: string): TeamSet => ({
  name: 'x',
  members: [{ species: id, moves, item, ability: ability ?? DEX.species[id]!.abilities[0] ?? '' }],
});

/** A 6-creature team whose lead fights the listed duel; the bench is filler that never acts. */
function team6(species: string, moves: string[], item = '', ability?: string): TeamSet {
  const members: TeamSet['members'] = [{ species, moves, item, ability: ability ?? DEX.species[species]!.abilities[0] ?? '' }];
  for (const f of ['snorlax', 'steelix', 'blastoise', 'zapdos', 'sylveon', 'gengar']) {
    if (members.length >= 6) break;
    members.push({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: '', ability: '' });
  }
  return { name: 'x', members };
}

function start(t0: TeamSet, t1: TeamSet, seed = 7): BattleState {
  return createBattle(DEX, 'singles', [t0, t1], ['A', 'B'], seed).state;
}
function turn(state: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(state, DEX, [c0, c1], opts);
}
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const mi = (t: TeamSet, move: string) => t.members[0]!.moves.indexOf(move);

describe('semi-invulnerable charge turns (real dex moves)', () => {
  // Charger + a SLOWER attacker that is not on the official exception list: the charge is up
  // when the attack resolves, so it MUST dodge. Includes the reported Giga Drain vs a charging
  // Phantom Force.
  const cases: [string, string, string, string, string, string][] = [
    // [charger, charge move, state, attacker, attack, note]
    ['trevenant', 'phantom-force', 'ghost', 'tangrowth', 'giga-drain', 'the reported bug'],
    ['trevenant', 'shadow-force', 'ghost', 'dusknoir', 'shadow-ball', ''],
    ['talonflame', 'fly', 'air', 'scolipede', 'u-turn', ''],
    ['clefable', 'bounce', 'air', 'dusknoir', 'shadow-ball', ''],
    ['sandaconda', 'dig', 'ground', 'golem', 'rock-throw', ''],
    ['blastoise', 'dive', 'water', 'walrein', 'icy-wind', ''],
  ];
  it.each(cases)('%s (%s charge) dodges %s %s', (charger, chargeMove, state, attacker, attack) => {
    const t0 = team6(charger, [chargeMove, 'tackle', 'protect', 'rest']);
    const t1 = team6(attacker, [attack, 'tackle', 'protect', 'rest']);
    expect(DEX.moves[chargeMove]!.chargeState).toBe(state);
    const s = start(t0, t1);
    const r1 = turn(s, [M(mi(t0, chargeMove))], [M(mi(t1, attack))]);
    expect(of(r1.events, 'charge').map((e) => e.move)).toContain(chargeMove);
    expect(of(r1.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(0);
    expect(of(r1.events, 'immune').every((e) => e.reason === 'dodge')).toBe(true);
    // the charge persists into the release turn, which then fires normally
    expect(active(r1.state, 0).charging).toBe(chargeMove);
    const r2 = turn(r1.state, [P], [M(0)]);
    expect(active(r2.state, 0).charging).toBeNull();
    expect(of(r2.events, 'move').some((e) => e.pos.side === 0 && e.move === chargeMove)).toBe(true);
  });

  it('Gust hits a Fly charge for DOUBLE power (official Gen V wording: damage doubled)', () => {
    const t0 = team6('talonflame', ['fly', 'tackle', 'protect', 'rest']);
    const t1 = team6('pidgey', ['gust', 'tackle', 'protect', 'rest']);
    // Plain: Talonflame just attacks; Pidgey gusts a normal (landed) Talonflame.
    const plainEvt = of(turn(start(t0, t1), [M(1)], [M(0)]).events, 'damage').find((e) => e.source === 'move' && e.target.side === 0)!;
    // Charge: Talonflame flies up; the gust connects on the semi-invulnerable turn.
    const r = turn(start(t0, t1), [M(0)], [M(0)]);
    const gustOnCharge = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 0);
    expect(gustOnCharge).toHaveLength(1);
    expect(gustOnCharge[0]!.amount).toBeGreaterThan(plainEvt.amount * 1.8);
    expect(gustOnCharge[0]!.amount).toBeLessThan(plainEvt.amount * 2.2);
  });

  it('the per-class exceptions hit: Earthquake vs Dig, Surf vs Dive, Thunder vs Fly', () => {
    const dig = turn(
      start(team6('sandaconda', ['dig', 'tackle', 'protect', 'rest']), team6('sandshrew', ['earthquake', 'tackle', 'protect', 'rest'])),
      [M(0)], [M(0)]);
    expect(of(dig.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(1);
    expect(active(dig.state, 0).charging).toBe('dig'); // the dig still completes
    const dive = turn(
      start(team6('blastoise', ['dive', 'tackle', 'protect', 'rest']), team6('lanturn', ['surf', 'tackle', 'protect', 'rest'])),
      [M(0)], [M(0)]);
    expect(of(dive.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(1);
    const fly = turn(
      start(team6('talonflame', ['fly', 'tackle', 'protect', 'rest']), team6('nidoran-m', ['thunder', 'tackle', 'protect', 'rest'])),
      [M(0)], [M(0)]);
    expect(of(fly.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(1);
  });

  it('nothing hits the Concealed state — even the air exceptions fail vs a charging Phantom Force', () => {
    const s = start(team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']), team6('caterpie', ['gust', 'tackle', 'protect', 'rest']));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'damage').filter((e) => e.source === 'move')).toHaveLength(0);
    expect(of(r.events, 'immune').every((e) => e.reason === 'dodge')).toBe(true);
  });

  it('No Guard strikes through the semi-invulnerable turn (official Gen IV rule: the turn is an accuracy check)', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('karrablast', ['peck', 'tackle', 'protect', 'rest'], '', 'no-guard');
    const s = start(t0, t1);
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.reason === 'dodge')).toBe(false);
    expect(of(r.events, 'damage').some((e) => e.source === 'move')).toBe(true);
  });

  it('Lock-On aim lets the next move strike a semi-invulnerable target (official universal exception)', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('poliwag', ['mind-reader', 'peck', 'protect', 'rest']);
    const s = start(t0, t1);
    // Turn 1: Poliwag takes aim (faster), Trevenant charges — the aim itself dodges nothing yet.
    const r1 = turn(s, [M(0)], [M(0)]);
    expect(of(r1.events, 'charge').map((e) => e.move)).toContain('phantom-force');
    // Turn 2: Poliwag strikes while the target is still in the semi-invulnerable stage.
    const r2 = turn(r1.state, [P], [M(1)]);
    expect(of(r2.events, 'damage').some((e) => e.source === 'move' && e.target.side === 0)).toBe(true);
  });

  it('Roar fails against a charging creature — semi-invulnerable targets cannot be forced out', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('snubbull', ['roar', 'tackle', 'protect', 'rest']);
    const r = turn(start(t0, t1), [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.reason === 'dodge')).toBe(true);
    expect(of(r.events, 'switch')).toHaveLength(0);
  });
});

describe('charge-stage switch lock (real dex)', () => {
  it('the validator rejects switching the charging creature out, then allows it after release', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('gengar', ['psychic', 'tackle', 'protect', 'rest']);
    const s = start(t0, t1);
    const r1 = turn(s, [M(0)], [M(0)]);
    expect(getRequest(r1.state, DEX, 0).slots[0]!.charging).toBe('Phantom Force');
    expect(validateChoice(r1.state, DEX, 0, [S(1)])).toMatch(/charge stage \(Phantom Force\)/);
    // The same lock for a gathering-style charge move (Solar Beam) — official for ALL two-turn moves.
    const solar = start(team6('trevenant', ['solar-beam', 'tackle', 'protect', 'rest']), team6('gengar', ['psychic', 'tackle', 'protect', 'rest']));
    const r2 = turn(solar, [M(0)], [M(0)]);
    expect(getRequest(r2.state, DEX, 0).slots[0]!.charging).toBe('Solar Beam');
    expect(validateChoice(r2.state, DEX, 0, [S(1)])).toMatch(/charge stage/);
    // Item use is locked too: the stored move only releases through a move action.
    expect(validateChoice(r2.state, DEX, 0, [I('ether', 1)])).toMatch(/charge stage/);
    // After release, switching is legal again.
    const r3 = turn(r2.state, [P], [M(0)]);
    expect(getRequest(r3.state, DEX, 0).slots[0]!.charging).toBeNull();
    expect(validateChoice(r3.state, DEX, 0, [S(1)])).toBeNull();
  });

  it('a Choice-locked charger stays locked to the charged move on the release turn', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest'], 'choice-band');
    const t1 = team6('gengar', ['psychic', 'tackle', 'protect', 'rest']);
    const s = start(t0, t1);
    const r1 = turn(s, [M(0)], [M(0)]);
    expect(active(r1.state, 0).choiceLock).toBe('phantom-force');
    // The release turn asks for nothing: the engine releases the charged move by itself, and the
    // choice lock persists (until a switch resets it).
    const usable = getRequest(r1.state, DEX, 0).slots[0]!.moves.filter((m) => !m.disabled).map((m) => m.id);
    expect(usable).toEqual(['phantom-force']);
    const r2 = turn(r1.state, [P], [M(0)]);
    expect(of(r2.events, 'move').some((e) => e.pos.side === 0 && e.move === 'phantom-force')).toBe(true);
  });
});

describe('release-turn protections (real dex)', () => {
  it('Phantom Force hits through Protect on the release turn; Solar Beam does not', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('gengar', ['psychic', 'protect', 'tackle', 'rest']);
    const s = start(t0, t1);
    const r1 = turn(s, [M(0)], [M(2)]); // charge turn vs a Psychic
    const r2 = turn(r1.state, [P], [M(1)]); // release vs Protect
    expect(of(r2.events, 'damage').some((e) => e.source === 'move' && e.target.side === 1)).toBe(true);
    expect(of(r2.events, 'protected')).toHaveLength(0);
    // Solar Beam keeps the normal rule: the Protect blocks the strike.
    const q0 = team6('trevenant', ['solar-beam', 'tackle', 'protect', 'rest']);
    const q1 = team6('gengar', ['psychic', 'protect', 'tackle', 'rest']);
    const q1s = start(q0, q1);
    const q2 = turn(turn(q1s, [M(0)], [M(2)]).state, [P], [M(1)]);
    expect(of(q2.events, 'damage').some((e) => e.source === 'move' && e.target.side === 1)).toBe(false);
    expect(of(q2.events, 'protected')).toHaveLength(1);
  });

  it('Phantom Force does not bypass protection when it cannot affect the target (Ghost vs Normal)', () => {
    const t0 = team6('trevenant', ['phantom-force', 'tackle', 'protect', 'rest']);
    const t1 = team6('snorlax', ['body-slam', 'protect', 'tackle', 'rest']);
    const s = start(t0, t1);
    const r1 = turn(s, [M(0)], [M(2)]); // charge turn (body-slam is immune vs Ghost anyway)
    const r2 = turn(r1.state, [P], [M(1)]); // release vs Protect
    expect(of(r2.events, 'damage').some((e) => e.source === 'move')).toBe(false);
    expect(of(r2.events, 'protected')).toHaveLength(1);
  });

  it('interruption: Thunder paralysis on the charge turn + full paralysis on the release turn cancels the move (official Gen II+ rule)', () => {
    // Thunder is an air exception: it connects with a charging Talonflame and can paralyze it.
    // On the release turn a full paralysis cancels the stored move (charge lost, official
    // Bulbapedia "Solar Beam": "disrupted by ... paralysis → the entire move is cancelled").
    const t0 = team6('talonflame', ['fly', 'tackle', 'protect', 'rest']);
    const t1 = team6('nidoran-m', ['thunder', 'tackle', 'protect', 'rest']);
    let paralyzed = false;
    for (let seed = 1; seed <= 120 && !paralyzed; seed++) {
      const s = start(t0, t1, seed);
      const r1 = turn(s, [M(0)], [M(0)]);
      if (!of(r1.events, 'status').some((e) => e.status === 'paralysis' && e.target.side === 0)) continue;
      paralyzed = true;
      expect(active(r1.state, 0).status).toBe('paralysis');
      // Full paralysis on the release turn (forced): the move never comes out.
      const r2 = turn(r1.state, [P], [M(0)], { ...fixed, forceStatusAct: false });
      expect(of(r2.events, 'cant').some((e) => e.pos.side === 0 && e.reason === 'paralysis')).toBe(true);
      expect(of(r2.events, 'move').some((e) => e.pos.side === 0 && e.move === 'fly')).toBe(false);
      expect(active(r2.state, 0).charging).toBeNull();
      // ... while a non-stopped release still fires normally through the paralysis.
      const r3 = turn(r1.state, [P], [M(0)], { ...fixed, forceStatusAct: true });
      expect(of(r3.events, 'move').some((e) => e.pos.side === 0 && e.move === 'fly')).toBe(true);
      expect(active(r3.state, 0).charging).toBeNull();
    }
    expect(paralyzed).toBe(true);
  });
});

describe('second turn takes no choice (real dex)', () => {
  it('the charging slot needs nothing: no move, switch or item is accepted', () => {
    const t0 = team6('trevenant', ['solar-beam', 'tackle', 'protect', 'rest']);
    const t1 = team6('gengar', ['psychic', 'tackle', 'protect', 'rest']);
    const r1 = turn(start(t0, t1), [M(0)], [M(0)]);
    const req = getRequest(r1.state, DEX, 0);
    expect(req.wait).toBe(true);
    expect(req.slots[0]!.needed).toBe(false);
    for (const c of [M(0), M(1), S(1), I('ether', 1)]) expect(validateChoice(r1.state, DEX, 0, [c])).toMatch(/must pass/);
    expect(validateChoice(r1.state, DEX, 0, [P])).toBeNull();
    // Once released, the player is asked again.
    const r2 = turn(r1.state, [P], [M(0)]);
    expect(getRequest(r2.state, DEX, 0).slots[0]!.needed).toBe(true);
  });

  it('the release goes out even when the charge spent the last PP', () => {
    const s = start(team6('trevenant', ['solar-beam', 'tackle', 'protect', 'rest']), team6('gengar', ['psychic', 'tackle', 'protect', 'rest']));
    for (const m of active(s, 0).moves) m.pp = m.id === 'solar-beam' ? 1 : 0;
    const r2 = turn(turn(s, [M(0)], [M(2)]).state, [P], [M(2)]);
    expect(of(r2.events, 'move').filter((e) => e.pos.side === 0).map((e) => e.move)).toEqual(['solar-beam']);
  });

  it('doubles: the release keeps the target picked on the charge turn', () => {
    const t0 = team6('trevenant', ['solar-beam', 'tackle', 'protect', 'rest']);
    const t1 = team6('gengar', ['protect', 'rest', 'psychic', 'tackle']);
    const s = createBattle(DEX, 'doubles', [t0, t1], ['A', 'B'], 7).state;
    const r1 = turn(s, [M(0, 1), autoChoice(s, DEX, 0)[1]!], [M(1), M(1)]);
    expect(active(r1.state, 0).charging).toBe('solar-beam');
    const r2 = turn(r1.state, autoChoice(r1.state, DEX, 0), autoChoice(r1.state, DEX, 1));
    const release = of(r2.events, 'move').find((e) => e.move === 'solar-beam')!;
    expect(release.targets).toEqual([{ side: 1, slot: 1 }]);
  });
});
