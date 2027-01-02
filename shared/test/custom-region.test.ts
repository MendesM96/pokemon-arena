// The custom creatures form their own "Custom" region for the region rule.
import { describe, expect, it } from 'vitest';
import {
  ARCANA_SPECIES, CUSTOM_REGION_SPECIES, CUSTOM_SPECIES, DEX, NO_RULES, blockedRegion, buildBotTeam, describeRegions,
  parseRules, randomTeam, sanitizeRegions,
} from '../src';

const on = { ...NO_RULES, customMechanics: true };

describe('Custom region', () => {
  it('holds exactly the custom species', () => {
    expect([...CUSTOM_REGION_SPECIES].sort()).toEqual(Object.keys({ ...CUSTOM_SPECIES, ...ARCANA_SPECIES }).sort());
  });

  it('is blocked unless chosen, and an unrestricted battle allows it', () => {
    for (const id of CUSTOM_REGION_SPECIES) {
      expect(blockedRegion(id, on)).toBeNull();
      expect(blockedRegion(id, { ...on, regions: ['kanto'] })?.name).toBe('Custom');
      expect(blockedRegion(id, { ...on, regions: ['kanto', 'custom'] })).toBeNull();
    }
  });

  it('keeps bot and random teams of a single generation free of custom creatures', () => {
    const rules = { ...on, regions: ['kanto'] };
    for (let seed = 0; seed < 40; seed++) {
      for (const team of [buildBotTeam(DEX, seed, 'b', 'hard', rules), randomTeam(DEX, seed, 'r', rules)]) {
        for (const m of team.members) expect(CUSTOM_REGION_SPECIES).not.toContain(m.species);
      }
    }
  });

  it('never stands alone, and is dropped without custom mechanics', () => {
    expect(sanitizeRegions(['custom'])).toBeUndefined();
    expect(sanitizeRegions(['custom', 'kanto'])).toEqual(['kanto', 'custom']);
    expect(parseRules({ regions: ['kanto', 'custom'] }).regions).toEqual(['kanto']);
    expect(parseRules({ regions: ['kanto', 'custom'], customMechanics: true }).regions).toEqual(['kanto', 'custom']);
    expect(describeRegions(['kanto', 'custom'])).toBe('Gen I only + Custom');
  });
});
