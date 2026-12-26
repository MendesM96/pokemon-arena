import { describe, expect, it } from 'vitest';
import { DEX, LEGENDARY_IDS, MYTHICAL_IDS, NO_RULES, blockedClass, speciesClass } from '../src/data';
import { buildBotTeam } from '../src/bot';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import type { TeamSet } from '../src/types';

const both = { blockLegendary: true, blockMythical: true };

function teamWith(species: string): TeamSet {
  const t = randomTeam(DEX, 3, 'x');
  const old = t.members[0].species;
  const sp = DEX.species[species];
  t.members[0] = { species, moves: sp.learnset.slice(0, 4), item: t.members[0].item };
  // keep species unique if the random team already had it
  const dup = t.members.findIndex((m, i) => i > 0 && m.species === species);
  if (dup > 0) t.members[dup] = { ...randomTeam(DEX, 99).members.find((m) => m.species !== species && !t.members.some((x) => x.species === m.species))!, item: t.members[dup].item };
  void old;
  return t;
}

describe('legendary and mythical creatures', () => {
  it('exist in the roster and are classified as requested', () => {
    expect([...LEGENDARY_IDS]).toEqual(['articuno', 'zapdos', 'moltres']);
    expect([...MYTHICAL_IDS]).toEqual(['mew', 'mewtwo']);
    for (const id of [...LEGENDARY_IDS, ...MYTHICAL_IDS]) expect(DEX.species[id], id).toBeDefined();
    expect(speciesClass('zapdos')).toBe('legendary');
    expect(speciesClass('mew')).toBe('mythical');
    expect(speciesClass('pikachu')).toBeNull();
  });

  it('blocks each class independently', () => {
    expect(blockedClass('articuno', { blockLegendary: true, blockMythical: false })).toBe('legendary');
    expect(blockedClass('articuno', { blockLegendary: false, blockMythical: true })).toBeNull();
    expect(blockedClass('mewtwo', { blockLegendary: false, blockMythical: true })).toBe('mythical');
    expect(blockedClass('mewtwo', { blockLegendary: true, blockMythical: false })).toBeNull();
    expect(blockedClass('mewtwo', undefined)).toBeNull();
  });

  it('team validation rejects blocked creatures only when the rule is on', () => {
    for (const id of [...LEGENDARY_IDS, ...MYTHICAL_IDS]) {
      const t = teamWith(id);
      expect(validateTeam(DEX, t).ok, `${id} allowed by default`).toBe(true);
      expect(validateTeam(DEX, t, NO_RULES).ok).toBe(true);
      const r = validateTeam(DEX, t, both);
      expect(r.ok).toBe(false);
      expect(r.ok ? '' : r.errors.join()).toMatch(/not allowed here/);
    }
    const leg = validateTeam(DEX, teamWith('moltres'), { blockLegendary: false, blockMythical: true });
    expect(leg.ok).toBe(true);
    const myth = validateTeam(DEX, teamWith('mew'), { blockLegendary: true, blockMythical: false });
    expect(myth.ok).toBe(true);
  });

  it('random and bot teams never contain blocked creatures', () => {
    for (let seed = 1; seed <= 150; seed++) {
      for (const t of [randomTeam(DEX, seed, 'r', both), buildBotTeam(DEX, seed, 'b', 'hard', both), buildBotTeam(DEX, seed, 'b', 'normal', both)]) {
        expect(validateTeam(DEX, t, both).ok).toBe(true);
        for (const m of t.members) expect(speciesClass(m.species)).toBeNull();
      }
    }
    // Without the rule they do show up (random teams over many seeds).
    const seen = new Set<string>();
    for (let seed = 1; seed <= 400; seed++) randomTeam(DEX, seed).members.forEach((m) => seen.add(m.species));
    expect(['articuno', 'mewtwo'].every((id) => seen.has(id))).toBe(true);
  });
});
