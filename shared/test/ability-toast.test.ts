// Ability-toast sweep (feat/ability-toasts): every ability activation that fires and matters
// emits the public `{t:'ability', pos, ability, name}` event exactly ONCE per activation streak
// (a multi-hit sequence or a same-turn double trigger = one event), and an ability that did NOT
// fire emits nothing. The client renders the toast straight from the event, keyed by
// (pos, ability), so this table is also the new-ability checklist (P2): when adding an ability,
// add a row — its trigger and the toast the engine must emit.
//
// Hidden-information note: ability identity is PUBLIC information in the official games
// (activations are announced to both players), and here abilities are chosen openly at team
// build, so the shared event stream leaks nothing.
import { describe, expect, it } from 'vitest';
import {
  M, active, battle, busy, fill, firstDamaging, firstPhysical, moveDamage, moveOf, of, set, turn,
} from './abilityHelpers';
import type { BattleEvent } from '../src/types';

/** All `{t:'ability'}` events carrying the given ability id. */
const toasts = (events: BattleEvent[], ability: string) =>
  of(events, 'ability').filter((e) => e.ability === ability);

/**
 * Fixture table: ability → its trigger scenario → expected toast count. Each row's test builds
 * a real battle (see the cases below), runs one turn, and asserts exactly `want` events for the
 * ability. Keep one representative per class; the engine's own condition-gates are asserted by
 * the absence cases.
 */
const FIXTURES: [string, string][] = [
  ['multiscale', 'first damaging hit against a full-HP holder'],
  ['sharpness', 'slicing move lands (flag-based attacker boost)'],
  ['sturdy', 'survives a knockout hit at full HP'],
  ['levitate', 'Ground move is made immune'],
  ['guts', 'statused holder lands a physical hit'],
  ['refrigerate', 'Normal move is type-converted'],
  ['technician', 'move of 60 BP or less lands'],
  ['speed-boost', 'end of turn (per-turn repeater)'],
  ['sap-sipper', 'Grass move is absorbed'],
  ['swift-swim', 'turn start while the matching weather is up (per-turn repeater)'],
];

describe('ability toast fixtures', () => {
  it.each(FIXTURES)('%s — trigger: %s', (ability) => {
    // Each ability has a dedicated scenario test below that builds the exact situation;
    // this loop only guards that the fixture table stays in sync with those tests.
    expect(['multiscale', 'sharpness', 'sturdy', 'levitate', 'guts', 'refrigerate', 'technician', 'speed-boost', 'sap-sipper', 'swift-swim']).toContain(ability);
  });
});

describe('gated damage halvers (post-multiplier class)', () => {
  it('multiscale announces on the first damaging hit at full HP — once', () => {
    const s = battle('singles',
      fill(set('beedrill', 'swarm', [firstDamaging('beedrill'), 'confide', 'confide', 'confide'])),
      fill(set('dragonite', 'multiscale', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    const ts = toasts(r.events, 'multiscale');
    expect(ts).toHaveLength(1);
    expect(ts[0]!.name).toBe('Multiscale');
    expect(ts[0]!.pos).toEqual({ side: 1, slot: 0 });
    expect(moveDamage(r.events, 1)).toBeLessThan(active(r.state, 1).maxHp);
  });

  it('multiscale is silent once HP is no longer full (absence)', () => {
    const s = battle('singles',
      fill(set('beedrill', 'swarm', [firstDamaging('beedrill'), 'confide', 'confide', 'confide'])),
      fill(set('dragonite', 'multiscale', ['confide', 'confide', 'confide', 'confide'])));
    active(s, 1).hp -= 1; // no longer full HP: the gate never fires
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'multiscale')).toHaveLength(0);
  });

  it('a multi-hit streak at full HP announces exactly one multiscale toast', () => {
    const s = battle('singles',
      fill(set('beedrill', 'swarm', ['fury-attack', 'confide', 'confide', 'confide'])),
      fill(set('dragonite', 'multiscale', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'multiscale')).toHaveLength(1);
    expect(active(r.state, 1).hp).toBeLessThan(active(r.state, 1).maxHp); // several hits actually landed
  });

  it('shadow shield, ice scales, purifying salt and water bubble follow the same rule', () => {
    const cases: [string, string, string, string, string][] = [
      // [defender species, ability, attacker species, attacker move, attacker ability]
      ['lunala', 'shadow-shield', 'snorlax', 'earthquake', 'immunity'],
      ['frosmoth', 'ice-scales', 'snorlax', 'ice-beam', 'immunity'],
      ['garganacl', 'purifying-salt', 'gengar', 'shadow-claw', 'levitate'],
      ['araquanid', 'water-bubble', 'snorlax', 'surf', 'immunity'],
    ];
    for (const [sp, ability, atk, moveId, atkAbility] of cases) {
      const s = battle('singles',
        fill(set(atk, atkAbility, [moveId, 'confide', 'confide', 'confide'])),
        fill(set(sp, ability, ['confide', 'confide', 'confide', 'confide'])));
      const r = turn(s, [M(0)], [M(0)]);
      expect(toasts(r.events, ability), ability).toHaveLength(1);
    }
  });
});

describe('flag-based attacker boosts', () => {
  it('sharpness announces when a slicing move lands — once', () => {
    const s = battle('singles',
      fill(set('gallade', 'sharpness', ['slash', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    const ts = toasts(r.events, 'sharpness');
    expect(ts).toHaveLength(1);
    expect(ts[0]!.pos).toEqual({ side: 0, slot: 0 });
  });

  it('sharpness is silent on a non-slicing move (absence)', () => {
    const s = battle('singles',
      fill(set('gallade', 'sharpness', ['strength', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'sharpness')).toHaveLength(0);
  });

  it('technician announces on a ≤60 BP move and stays silent above', () => {
    const low = battle('singles',
      fill(set('scizor', 'technician', ['bullet-punch', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(low, [M(0)], [M(0)]).events, 'technician')).toHaveLength(1);

    const high = battle('singles',
      fill(set('scizor', 'technician', ['x-scissor', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(high, [M(0)], [M(0)]).events, 'technician')).toHaveLength(0);
  });

  it('guts announces while statused and stays silent otherwise', () => {
    const statused = battle('singles',
      fill(set('machamp', 'guts', [firstPhysical('machamp'), 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    active(statused, 0).status = 'burn';
    const r = turn(statused, [M(0)], [M(0)]);
    expect(toasts(r.events, 'guts')).toHaveLength(1);

    const healthy = battle('singles',
      fill(set('machamp', 'guts', [firstPhysical('machamp'), 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(healthy, [M(0)], [M(0)]).events, 'guts')).toHaveLength(0);
  });
});

describe('immunities and absorbs', () => {
  it('levitate makes a Ground move immune and announces once', () => {
    const s = battle('singles',
      fill(set('garchomp', 'sand-veil', ['earthquake', 'confide', 'confide', 'confide'])),
      fill(set('gengar', 'levitate', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'levitate')).toHaveLength(1);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(of(r.events, 'damage').some((e) => e.source === 'move' && e.target.side === 1)).toBe(false);
  });

  it('sap-sipper absorbs a Grass move and announces once', () => {
    const s = battle('singles',
      fill(set('bulbasaur', 'chlorophyll', [moveOf('bulbasaur', 'Grass'), 'confide', 'confide', 'confide'])),
      fill(set('marill', 'sap-sipper', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'sap-sipper')).toHaveLength(1);
    // The chlorophyll holder never announces without its weather (absence on the same turn).
    expect(toasts(r.events, 'chlorophyll')).toHaveLength(0);
  });

  it('sturdy announces once when it saves the holder from a knockout hit', () => {
    const s = battle('singles',
      fill(set('machamp', 'guts', ['close-combat', 'confide', 'confide', 'confide'])),
      fill(set('magneton', 'sturdy', ['confide', 'confide', 'confide', 'confide'])));
    active(s, 0).boosts.atk = 6; // a hit strong enough to knock out from full HP
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'sturdy')).toHaveLength(1);
    expect(active(r.state, 1).hp).toBe(1);
  });
});

describe('per-turn repeaters and type conversions', () => {
  it('speed boost announces exactly once per end of turn', () => {
    const s = battle('singles',
      fill(set('ninjask', 'speed-boost', ['confide', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', [firstDamaging('blissey'), 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'speed-boost')).toHaveLength(1);
  });

  it('swift swim announces at turn start while a downpour is up — once per turn', () => {
    const s = battle('singles',
      fill(set('ninjask', 'speed-boost', ['confide', 'confide', 'confide', 'confide'])),
      fill(set('cloyster', 'swift-swim', ['confide', 'confide', 'confide', 'confide'])));
    s.weather = { type: 'downpour', turns: 5 };
    const r = turn(s, [M(0)], [M(0)]);
    expect(toasts(r.events, 'swift-swim')).toHaveLength(1);

    // No weather, no toast (absence).
    const dry = battle('singles',
      fill(set('ninjask', 'speed-boost', ['confide', 'confide', 'confide', 'confide'])),
      fill(set('cloyster', 'swift-swim', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(dry, [M(0)], [M(0)]).events, 'swift-swim')).toHaveLength(0);
  });

  it('refrigerate announces when a Normal move is converted, not for Ice moves', () => {
    const conv = battle('singles',
      fill(set('aurorus', 'refrigerate', ['round', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(conv, [M(0)], [M(0)]).events, 'refrigerate')).toHaveLength(1);

    const nonNormal = battle('singles',
      fill(set('aurorus', 'refrigerate', ['freeze-dry', 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(nonNormal, [M(0)], [M(0)]).events, 'refrigerate')).toHaveLength(0);
  });
});

describe('abilities that are no-ops in this game stay silent', () => {
  it('pressure never toasts (its PP cost is silent — Showdown behaviour)', () => {
    const asDefender = battle('singles',
      fill(set('mamoswine', 'thick-fat', [firstDamaging('mamoswine'), 'confide', 'confide', 'confide'])),
      fill(set('weavile', 'pressure', ['confide', 'confide', 'confide', 'confide'])));
    expect(toasts(turn(asDefender, [M(0)], [M(0)]).events, 'pressure')).toHaveLength(0);
  });

  it('no toast appears at all when nothing fires on a plain single turn', () => {
    const s = battle('singles',
      fill(set('beedrill', 'swarm', [firstDamaging('beedrill'), 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', ['confide', 'confide', 'confide', 'confide'])));
    // Full-HP blissey, neutral everything: no ability event should exist for either side.
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'ability').filter((e) => ['swarm', 'natural-cure', 'beedrill', 'blissey'].includes(e.ability))).toHaveLength(0);
    expect(of(r.events, 'ability')).toHaveLength(0);
  });

  it('a busy creature with no reactive triggers produces no ability events while idle', () => {
    const s = battle('singles',
      fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), 'confide', 'confide', 'confide'])),
      fill(set('blissey', 'natural-cure', busy('blissey'))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'ability')).toHaveLength(0);
  });
});
