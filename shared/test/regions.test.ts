import { describe, expect, it } from 'vitest';
import { CREATURE_LIST, DEX, GENERATIONS, NO_RULES, blockedRegion, describeRegions } from '../src/data';
import { buildBotTeam } from '../src/bot';
import { randomTeam } from '../src/teams';
import { describeRules, parseRules, sameRules, type TeamRules } from '../src/data/rarity';
import { validateTeam } from '../src/validate';
import type { TeamSet } from '../src/types';

const fillers = ['pikachu', 'snorlax', 'gyarados', 'alakazam', 'machamp']; // all Kanto
const items = ['charcoal', 'mystic-water', 'miracle-seed', 'magnet', 'spell-tag', 'choice-band'];

function teamWith(species: string): TeamSet {
  return {
    name: 'x',
    members: [species, ...fillers].map((sp, i) => ({
      species: sp,
      moves: DEX.species[sp]!.learnset.slice(0, 4),
      item: items[i]!,
    })),
  };
}

const kantoOnly: TeamRules = { ...NO_RULES, regions: ['kanto'] };
const noRegions: TeamRules = { ...NO_RULES, regions: [] };
const dexIndexOf = (id: string) => CREATURE_LIST.findIndex((s) => s.id === id);
const inRegion = (id: string, gen: string) => {
  const g = GENERATIONS.find((x) => x.id === gen)!;
  const i = dexIndexOf(id);
  return i >= g.first && i <= g.last;
};

describe('region rules', () => {
  it('maps every creature in the dex to a region', () => {
    for (const id of Object.keys(DEX.species)) {
      // Kanto is the only region missing from the allowed list, so exactly the Kanto creatures are blocked.
      const g = blockedRegion(id, { ...NO_RULES, regions: GENERATIONS.map((x) => x.id).filter((x) => x !== 'kanto') });
      expect(g ? g.id : null, id).toBe(inRegion(id, 'kanto') ? 'kanto' : null);
      expect(blockedRegion(id, { ...NO_RULES, regions: GENERATIONS.map((x) => x.id) })).toBeNull();
    }
  });

  it('team validation rejects creatures from disallowed regions', () => {
    const t = teamWith('garchomp'); // Sinnoh
    expect(validateTeam(DEX, t, kantoOnly)).toMatchObject({ ok: false, errors: ['Slot 1: Garchomp is from Sinnoh and is not allowed here'] });
    expect(validateTeam(DEX, t).ok).toBe(true);
    expect(validateTeam(DEX, t, NO_RULES).ok).toBe(true);
    expect(validateTeam(DEX, t, noRegions).ok).toBe(true); // empty list = all regions
    // Unknown region ids in the rules are ignored (never trusted), the rest still applies.
    expect(validateTeam(DEX, t, { ...NO_RULES, regions: ['kanto', 'atlantis'] }).ok).toBe(false);
    expect(validateTeam(DEX, teamWith('rattata'), kantoOnly).ok).toBe(true);
  });

  it('random and bot teams only use allowed regions, even for one narrow region', () => {
    for (const region of ['kanto', 'kalos', 'paldea']) { // kalos is the smallest region (72 creatures)
      const rules: TeamRules = { ...NO_RULES, regions: [region] };
      for (let seed = 1; seed <= 30; seed++) {
        for (const t of [randomTeam(DEX, seed, 'r', rules), buildBotTeam(DEX, seed, 'b', 'hard', rules), buildBotTeam(DEX, seed, 'b', 'normal', rules)]) {
          expect(t.members).toHaveLength(6);
          expect(validateTeam(DEX, t, rules).ok).toBe(true);
          for (const m of t.members) expect(inRegion(m.species, region), `${m.species} in ${region}`).toBe(true);
        }
      }
    }
    // Class blocks still stack with the region restriction.
    const strict: TeamRules = { blockLegendary: true, blockMythical: true, regions: ['kalos'] };
    for (let seed = 1; seed <= 30; seed++) expect(validateTeam(DEX, buildBotTeam(DEX, seed, 'b', 'hard', strict), strict).ok).toBe(true);
  });

  it('describes region restrictions compactly', () => {
    expect(describeRegions(undefined)).toBeNull();
    expect(describeRegions([])).toBeNull();
    expect(describeRegions(GENERATIONS.map((g) => g.id))).toBeNull();
    expect(describeRegions(['kanto', 'johto', 'hoenn'])).toBe('Gen I–III only');
    expect(describeRegions(['kanto'])).toBe('Gen I only');
    expect(describeRegions(['sinnoh'])).toBe('Gen IV only');
    expect(describeRegions(['paldea'])).toBe('Gen IX only');
    expect(describeRegions(GENERATIONS.slice(0, 7).map((g) => g.id))).toBe('no Gen VIII–IX');
    expect(describeRegions(['kanto', 'johto', 'hoenn', 'paldea'])).toBe('Gen I–III and IX only');
    expect(describeRegions(['atlantis'])).toBeNull(); // garbage only = unrestricted
    expect(describeRules({ ...NO_RULES, regions: ['kanto', 'johto', 'hoenn'] })).toBe('Gen I–III only');
    expect(describeRules({ blockLegendary: true, blockMythical: false, regions: ['kanto'] })).toBe('No legendary · Gen I only');
    expect(describeRules(NO_RULES)).toBe('All creatures allowed');
  });

  it('parses garbage region payloads by dropping what is not a region', () => {
    expect(parseRules({ blockLegendary: true, regions: ['kanto', 'atlantis', 123, 'kanto', null, ['johto']] }))
      .toEqual({ blockLegendary: true, blockMythical: false, customMechanics: false, regions: ['kanto'] });
    expect(parseRules({ regions: 'kanto' })).toEqual({ blockLegendary: false, blockMythical: false, customMechanics: false }); // not a list
    expect(parseRules({ regions: [] })).toEqual({ blockLegendary: false, blockMythical: false, customMechanics: false }); // empty = unrestricted
    expect(parseRules({ regions: ['paldea', 'johto'] }).regions).toEqual(['johto', 'paldea']); // canonical dex order
    expect(parseRules({ regions: ['Kanto'] }).regions).toBeUndefined(); // ids are case sensitive
    // Fallback (the server's own rules) is used verbatim when the payload is not an object.
    expect(parseRules(undefined, kantoOnly)).toEqual({ blockLegendary: false, blockMythical: false, customMechanics: false, regions: ['kanto'] });
    expect(parseRules('junk', kantoOnly)).toEqual({ blockLegendary: false, blockMythical: false, customMechanics: false, regions: ['kanto'] });
  });

  it('sameRules treats region sets as part of the rules', () => {
    expect(sameRules({ ...NO_RULES, regions: ['kanto', 'johto'] }, { ...NO_RULES, regions: ['johto', 'kanto'] })).toBe(true);
    expect(sameRules({ ...NO_RULES, regions: [] }, NO_RULES)).toBe(true);
    expect(sameRules({ ...NO_RULES, regions: ['kanto'] }, NO_RULES)).toBe(false);
    expect(sameRules({ ...NO_RULES, regions: ['kanto'] }, { ...NO_RULES, regions: ['johto'] })).toBe(false);
    expect(sameRules({ ...NO_RULES, regions: ['kanto'] }, { blockLegendary: true, blockMythical: false, regions: ['kanto'] })).toBe(false);
  });
});
