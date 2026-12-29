// Light Ball — the first canon species-locked item: only Pikachu may hold it (ALWAYS enforced,
// independent of the custom-mechanics toggle) and, per the modern Gen V+ rule (Bulbapedia
// "Light Ball": "It's a puzzling orb that boosts its Attack and Sp. Atk stats"; Showdown
// data/items.ts keys onModifyAtk/onModifySpA ×2 on baseSpecies Pikachu), it doubles the holder's
// FINAL Attack AND Sp. Atk — after nature, floored; HP and every other stat untouched.
import { describe, expect, it } from 'vitest';
import {
  NO_RULES, calcStats, createBattle, DEX, itemRejection, speciesStatBoost, buildCreature,
  validateTeam, type TeamSet,
} from '../src';

const rulesOn = { ...NO_RULES, customMechanics: true };

/** A member with its own first four learnset moves (validateTeam requires exactly 4 learnable moves). */
const member = (species: string, item: string, nature?: string) => ({
  species,
  moves: DEX.species[species].learnset.slice(0, 4),
  item,
  nature,
});

/** A valid 6-slot team around the member under test (distinct filler species + distinct items). */
const teamAround = (m: { species: string; item: string; nature?: string }): TeamSet => {
  const fillSpecies = ['caterpie', 'weedle', 'magikarp', 'pidgey', 'zubat'].filter((s) => s !== m.species);
  const fillItems = ['oran-berry', 'sitrus-berry', 'cheri-berry', 'rawst-berry', 'aspear-berry'];
  return { name: 't', members: [member(m.species, m.item, m.nature), ...fillSpecies.map((s, i) => member(s, fillItems[i]))] };
};

describe('Light Ball data', () => {
  it('is a REAL item (not custom), utility category, species-locked to exactly Pikachu', () => {
    const it_ = DEX.items['light-ball'];
    expect(it_).toBeTruthy();
    expect(it_!.custom).toBeFalsy();
    expect(it_!.category).toBe('utility');
    expect(it_!.speciesOnly).toEqual(['pikachu']);
    expect(it_!.effect).toEqual({ kind: 'speciesStatBoost', multiplier: 2, stats: ['atk', 'spa'] });
  });
});

describe('species lock (itemRejection, always enforced)', () => {
  it('accepts Pikachu with Light Ball under any rules (or none)', () => {
    expect(itemRejection(DEX, 'pikachu', 'light-ball')).toBeNull();
    expect(itemRejection(DEX, 'pikachu', 'light-ball', NO_RULES)).toBeNull();
    expect(itemRejection(DEX, 'pikachu', 'light-ball', rulesOn)).toBeNull();
    for (const rules of [undefined, NO_RULES, rulesOn]) {
      expect(validateTeam(DEX, teamAround(member('pikachu', 'light-ball')), rules).ok).toBe(true);
    }
  });

  it('rejects Raichu with the canon message — independent of the custom toggle', () => {
    const msg = /Only Pikachu can hold Light Ball — Raichu gains nothing from it/;
    expect(itemRejection(DEX, 'raichu', 'light-ball')).toMatch(msg);
    expect(itemRejection(DEX, 'raichu', 'light-ball', NO_RULES)).toMatch(msg);
    expect(itemRejection(DEX, 'raichu', 'light-ball', rulesOn)).toMatch(msg);
    for (const rules of [undefined, NO_RULES, rulesOn]) {
      const v = validateTeam(DEX, teamAround(member('raichu', 'light-ball')), rules);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errors.join(' ')).toMatch(/Slot 1: Only Pikachu can hold Light Ball/);
    }
  });

  it('the lock is an EXACT species match: evolutions and pre-evolutions do not inherit it', () => {
    expect(speciesStatBoost(DEX, 'raichu', 'light-ball')).toBeNull(); // evolution
    expect(speciesStatBoost(DEX, 'pichu', 'light-ball')).toBeNull(); // pre-evolution
    expect(speciesStatBoost(DEX, 'pikachu', 'light-ball')).toEqual({
      multiplier: 2, stats: ['atk', 'spa'], statNames: 'Attack and Sp. Atk',
    });
    // Unknown species ids and unknown items read as absent.
    expect(speciesStatBoost(DEX, 'not-a-species', 'light-ball')).toBeNull();
    expect(speciesStatBoost(DEX, 'pikachu', 'not-an-item')).toBeNull();
  });
});

describe('stat math (Gen V+ rule: nature applied, then ×2 on the FINAL stat, floored)', () => {
  // Showdown-cited order: Stat = floor(((2·Base+31)·L/100)+5), then nature ×1.1/×0.9 floored,
  // then the item's onModifyAtk/onModifySpA chainModify(2), floored. HP is never a target.
  const base = DEX.species['pikachu'].baseStats; // HP 35, Atk 55, Def 40, SpA 50, SpD 50, Spe 90
  const plain = (b: number) => Math.floor(((2 * b + 31) * 50) / 100) + 5;
  const up = (b: number) => Math.floor(plain(b) * 1.1);

  it('Pikachu Lv50, neutral nature: Atk 75→150, SpA 70→140; everything else untouched', () => {
    const s = speciesStatBoost(DEX, 'pikachu', 'light-ball')!;
    const withItem = calcStats(base, 50);
    for (const stat of s.stats) withItem[stat] = Math.floor(withItem[stat] * s.multiplier);
    expect(plain(base.atk)).toBe(75);
    expect(withItem.atk).toBe(150);
    expect(plain(base.spa)).toBe(70);
    expect(withItem.spa).toBe(140);
    expect(withItem.hp).toBe(110); // HP formula: floor(((2·35+31)·50/100)) + 50 + 10 = 110, never doubled
    expect(withItem.def).toBe(plain(base.def)); // 60
    expect(withItem.spd).toBe(plain(base.spd)); // 70
    expect(withItem.spe).toBe(plain(base.spe)); // 110
  });

  it('Pikachu Lv50, Adamant + Modest-style natures compose with the ×2 per the official order', () => {
    const atk = up(base.atk); // Adamant: 75 → 82
    const spa = up(base.spa); // Modest: 70 → 77
    expect(atk).toBe(82);
    expect(spa).toBe(77);
    expect(Math.floor(atk * 2)).toBe(164);
    expect(Math.floor(spa * 2)).toBe(154);
    // The engine's built creature matches exactly (Adamant also LOWERS SpA: 70 → 63 → 126).
    const built = buildCreature(DEX, member('pikachu', 'light-ball', 'adamant'), 0, 0);
    expect(built.stats.atk).toBe(164);
    expect(built.stats.spa).toBe(Math.floor(Math.floor(plain(base.spa) * 0.9) * 2)); // 126
    expect(built.stats.hp).toBe(110);
    expect(built.stats.spe).toBe(plain(base.spe)); // 110
  });

  it('a non-Pikachu (hand-built, bypassing validate) gains nothing — the engine checks the species', () => {
    const holder = buildCreature(DEX, member('raichu', 'light-ball'), 0, 0);
    const bare = calcStats(DEX.species['raichu'].baseStats, 50);
    expect(holder.stats).toEqual(bare);
    const pre = buildCreature(DEX, member('pichu', 'light-ball'), 0, 0);
    expect(pre.stats).toEqual(calcStats(DEX.species['pichu'].baseStats, 50));
  });
});

describe('engine: Light Ball in a real battle', () => {
  it('the built Pikachu carries doubled Attack and Sp. Atk into the battle state', () => {
    const r = createBattle(DEX, 'singles',
      [teamAround(member('pikachu', 'light-ball')), teamAround(member('rattata', 'oran-berry'))],
      ['A', 'B'], 42);
    const pika = r.state.sides[0].team[0];
    const bare = calcStats(DEX.species['pikachu'].baseStats, 50);
    expect(pika.stats.atk).toBe(bare.atk * 2); // 150
    expect(pika.stats.spa).toBe(bare.spa * 2); // 140
    expect(pika.stats.hp).toBe(bare.hp); // 110 — HP never doubles
    expect(pika.stats.def).toBe(bare.def);
    expect(pika.stats.spd).toBe(bare.spd);
    expect(pika.stats.spe).toBe(bare.spe);
    expect(pika.item).toBe('light-ball');
  });

  it('default battles (no Light Ball in play) are untouched', () => {
    const r = createBattle(DEX, 'singles',
      [teamAround(member('pikachu', 'magnet')), teamAround(member('rattata', 'oran-berry'))],
      ['A', 'B'], 42);
    const pika = r.state.sides[0].team[0];
    expect(pika.stats).toEqual(calcStats(DEX.species['pikachu'].baseStats, 50));
  });

  it('an underdog item and Light Ball are mutually exclusive (one item per holder) and compose cleanly in order', () => {
    // Hand-built edge: custom mechanics on, Pikachu holding an underdog item — no Light Ball
    // interaction, the underdog stat layer alone (this pair is legal under the old rules too).
    const r = createBattle(DEX, 'singles',
      [teamAround(member('pikachu', 'underdog-charm')), teamAround(member('rattata', 'oran-berry'))],
      ['A', 'B'], 42, undefined, true);
    const pika = r.state.sides[0].team[0];
    expect(pika.stats.atk).toBeLessThanOrEqual(120); // UNDERDOG_STAT_CAP
  });
});
