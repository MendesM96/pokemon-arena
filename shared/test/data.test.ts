import { describe, expect, it } from 'vitest';
import { CREATURE_LIST, DEX, ITEMS, MOVES } from '../src/data';
import { TYPES } from '../src/types';

describe('creature data', () => {
  it('has 30 creatures with unique ids and names', () => {
    expect(CREATURE_LIST).toHaveLength(30);
    expect(new Set(CREATURE_LIST.map((c) => c.id)).size).toBe(30);
    expect(new Set(CREATURE_LIST.map((c) => c.name)).size).toBe(30);
  });
  it.each(CREATURE_LIST.map((c) => [c.id, c] as const))('%s is well formed', (_id, c) => {
    expect(c.id).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(c.types.length).toBeGreaterThanOrEqual(1);
    expect(c.types.length).toBeLessThanOrEqual(2);
    expect(new Set(c.types).size).toBe(c.types.length);
    for (const t of c.types) expect(TYPES).toContain(t);
    for (const v of Object.values(c.baseStats)) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(255);
    }
    expect(Object.keys(c.baseStats).sort()).toEqual(['atk', 'def', 'hp', 'spa', 'spd', 'spe']);
    expect(c.learnset.length).toBeGreaterThanOrEqual(10);
    expect(new Set(c.learnset).size).toBe(c.learnset.length);
    for (const m of c.learnset) expect(MOVES[m], `${c.id} learns unknown move ${m}`).toBeDefined();
  });
  it('covers all 18 types', () => {
    const seen = new Set(CREATURE_LIST.flatMap((c) => c.types));
    expect(seen.size).toBe(18);
  });
});

describe('move data', () => {
  const moves = Object.values(MOVES);
  it('ids match keys and names are unique', () => {
    for (const [k, m] of Object.entries(MOVES)) expect(m.id).toBe(k);
    expect(new Set(moves.map((m) => m.name)).size).toBe(moves.length);
  });
  it.each(moves.map((m) => [m.id, m] as const))('%s is well formed', (_id, m) => {
    expect(TYPES).toContain(m.type);
    expect(['physical', 'special', 'status']).toContain(m.category);
    if (m.category === 'status') expect(m.power).toBe(0);
    else expect(m.power).toBeGreaterThan(0);
    if (m.accuracy !== true) {
      expect(m.accuracy).toBeGreaterThan(0);
      expect(m.accuracy).toBeLessThanOrEqual(100);
    }
    expect(m.pp).toBeGreaterThan(0);
    expect(['opponent', 'allOpponents', 'allAdjacent', 'self', 'ally', 'field']).toContain(m.target);
    if (m.target === 'field') expect(m.weather).toBeDefined();
  });
  it('every move is learnable by at least one creature', () => {
    const learnable = new Set(CREATURE_LIST.flatMap((c) => c.learnset));
    for (const m of moves) expect(learnable.has(m.id), `${m.id} is never learned`).toBe(true);
  });
  it('includes protect, priority, spread, healing and weather moves', () => {
    expect(moves.some((m) => m.protect)).toBe(true);
    expect(moves.filter((m) => m.priority > 0 && m.power > 0).length).toBeGreaterThanOrEqual(5);
    expect(moves.filter((m) => m.target === 'allOpponents' && m.power > 0).length).toBeGreaterThanOrEqual(5);
    expect(moves.filter((m) => m.target === 'allAdjacent').length).toBeGreaterThanOrEqual(2);
    expect(moves.some((m) => m.heal && m.target === 'self')).toBe(true);
    expect(moves.some((m) => m.heal && m.target === 'ally')).toBe(true);
    expect(new Set(moves.map((m) => m.weather).filter(Boolean))).toEqual(new Set(['heatwave', 'downpour', 'duststorm', 'frostfall']));
    for (const st of ['burn', 'poison', 'paralysis', 'sleep', 'freeze']) expect(moves.some((m) => m.status === st)).toBe(true);
  });
});

describe('item data', () => {
  const items = Object.values(ITEMS);
  it('includes every required effect', () => {
    const kinds = items.map((i) => i.effect.kind);
    for (const k of ['residualHeal', 'choiceAtk', 'powerRecoil', 'focusSurvive', 'pinchHeal']) expect(kinds).toContain(k);
    expect(kinds.filter((k) => k === 'typeBoost').length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeGreaterThanOrEqual(6); // a team of 6 needs 6 different items
    expect(new Set(items.map((i) => i.name)).size).toBe(items.length);
  });
});

describe('originality guard', () => {
  // A small list of franchise names that must never appear in our data.
  const banned = [
    'pikachu', 'charizard', 'bulbasaur', 'squirtle', 'eevee', 'mewtwo', 'pokemon', 'pokémon', 'pokeball',
    'flamethrower', 'thunderbolt', 'hydro pump', 'earthquake', 'protect', 'surf', 'leftovers', 'choice band',
    'life orb', 'focus sash', 'sitrus', 'quick attack', 'tackle', 'ember', 'water gun', 'thunder wave',
    'swords dance', 'rock slide', 'heat wave', 'dragon claw', 'shadow ball', 'moonblast', 'close combat',
  ];
  it('uses no franchise names', () => {
    const names = [
      ...CREATURE_LIST.map((c) => c.name), ...Object.values(MOVES).map((m) => m.name), ...Object.values(ITEMS).map((i) => i.name),
    ].map((n) => n.toLowerCase());
    for (const n of names) for (const b of banned) expect(n === b || n.includes(b) && b.length > 5, `${n} ~ ${b}`).toBe(false);
  });
});

describe('dex', () => {
  it('exposes species, moves and items', () => {
    expect(Object.keys(DEX.species)).toHaveLength(30);
    expect(DEX.moves).toBe(MOVES);
  });
});
