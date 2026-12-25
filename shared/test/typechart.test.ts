import { describe, expect, it } from 'vitest';
import { TYPE_CHART, typeEffectiveness } from '../src/typechart';
import { TYPES } from '../src/types';

describe('type chart', () => {
  it('covers all 18 types with valid multipliers', () => {
    expect(TYPES).toHaveLength(18);
    let se = 0, nve = 0, immune = 0;
    for (const a of TYPES) {
      for (const d of TYPES) {
        const m = typeEffectiveness(a, [d]);
        expect([0, 0.5, 1, 2]).toContain(m);
        if (m === 2) se++;
        if (m === 0.5) nve++;
        if (m === 0) immune++;
      }
      for (const key of Object.keys(TYPE_CHART[a])) expect(TYPES).toContain(key);
    }
    // Totals of the standard 18-type chart.
    expect(se).toBe(51);
    expect(nve).toBe(61);
    expect(immune).toBe(8);
  });

  it('has the standard immunities', () => {
    const immunities: [string, string][] = [
      ['Normal', 'Ghost'], ['Ghost', 'Normal'], ['Fighting', 'Ghost'], ['Electric', 'Ground'],
      ['Ground', 'Flying'], ['Psychic', 'Dark'], ['Poison', 'Steel'], ['Dragon', 'Fairy'],
    ];
    for (const [a, d] of immunities) expect(typeEffectiveness(a as never, [d as never])).toBe(0);
  });

  it('handles common matchups', () => {
    expect(typeEffectiveness('Fire', ['Grass'])).toBe(2);
    expect(typeEffectiveness('Water', ['Fire'])).toBe(2);
    expect(typeEffectiveness('Grass', ['Fire'])).toBe(0.5);
    expect(typeEffectiveness('Fairy', ['Dragon'])).toBe(2);
    expect(typeEffectiveness('Steel', ['Fairy'])).toBe(2);
    expect(typeEffectiveness('Ice', ['Ice'])).toBe(0.5);
  });

  it('multiplies dual types', () => {
    expect(typeEffectiveness('Ice', ['Dragon', 'Flying'])).toBe(4);
    expect(typeEffectiveness('Grass', ['Water', 'Ground'])).toBe(4);
    expect(typeEffectiveness('Fire', ['Water', 'Rock'])).toBe(0.25);
    expect(typeEffectiveness('Electric', ['Water', 'Ground'])).toBe(0);
    expect(typeEffectiveness('Fighting', ['Normal', 'Ghost'])).toBe(0);
    expect(typeEffectiveness('Fire', ['Grass', 'Water'])).toBe(1);
  });
});
