import { describe, expect, it } from 'vitest';
import { DEX, LEGENDARY_IDS, MYTHICAL_IDS, NO_RULES, blockedClass, speciesClass } from '../src/data';
import { buildBotTeam } from '../src/bot';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import type { TeamSet } from '../src/types';

const both = { blockLegendary: true, blockMythical: true };

function teamWith(species: string): TeamSet {
  const fillers = ['pikachu', 'snorlax', 'gyarados', 'alakazam', 'machamp'];
  const items = ['charcoal', 'mystic-water', 'miracle-seed', 'magnet', 'spell-tag', 'choice-band'];
  return {
    name: 'x',
    members: [species, ...fillers].map((sp, i) => ({
      species: sp,
      moves: DEX.species[sp]!.learnset.slice(0, 4),
      item: items[i]!,
    })),
  };
}

describe('legendary and mythical creatures', () => {
  it('exist in the roster and are classified as requested', () => {
    expect(new Set(LEGENDARY_IDS).size).toBe(LEGENDARY_IDS.length); // no duplicates
    expect(new Set(MYTHICAL_IDS).size).toBe(MYTHICAL_IDS.length);
    expect(LEGENDARY_IDS.filter((id) => MYTHICAL_IDS.includes(id))).toEqual([]); // each creature is in one class only
    for (const id of ['articuno', 'zapdos', 'moltres']) expect(LEGENDARY_IDS).toContain(id);
    for (const id of ['mew', 'mewtwo']) expect(MYTHICAL_IDS).toContain(id);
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

  // 150 seeds x 3 team builds of full validation: the body runs ~6s, over the default 5s
  // testTimeout under full-suite parallel load (pre-existing flake, seen on main too).
  it('random and bot teams never contain blocked creatures', { timeout: 20000 }, () => {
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

  it('classifies Reshiram, Zekrom and Kyurem as legendary, and nothing restricted is left unclassified', () => {
    for (const id of ['reshiram', 'zekrom', 'kyurem']) {
      expect(DEX.species[id], id).toBeDefined();
      expect(speciesClass(id)).toBe('legendary');
      expect(blockedClass(id, { blockLegendary: true, blockMythical: false })).toBe('legendary');
      expect(blockedClass(id, { blockLegendary: false, blockMythical: true })).toBeNull();
    }
    // Every creature the CSV flags as legendary or mythical (plus the box-art convention) must be
    // classified; Ultra Beasts are NOT flagged in pokemon_species.csv and stay common.
    const restricted = [
      'articuno', 'zapdos', 'moltres', 'mewtwo', 'mew', 'raikou', 'entei', 'suicune', 'lugia', 'ho-oh', 'celebi', 'regirock', 'regice',
      'registeel', 'latias', 'latios', 'kyogre', 'groudon', 'rayquaza', 'jirachi', 'deoxys-normal', 'uxie', 'mesprit', 'azelf', 'dialga',
      'palkia', 'heatran', 'regigigas', 'giratina-altered', 'cresselia', 'phione', 'manaphy', 'darkrai', 'shaymin-land', 'arceus', 'victini',
      'cobalion', 'terrakion', 'virizion', 'tornadus-incarnate', 'thundurus-incarnate', 'reshiram', 'zekrom', 'landorus-incarnate', 'kyurem',
      'keldeo-ordinary', 'meloetta-aria', 'genesect', 'xerneas', 'yveltal', 'zygarde-50', 'diancie', 'hoopa', 'volcanion', 'type-null',
      'silvally', 'tapu-koko', 'tapu-lele', 'tapu-bulu', 'tapu-fini', 'cosmog', 'cosmoem', 'solgaleo', 'lunala', 'necrozma', 'magearna',
      'marshadow', 'zeraora', 'meltan', 'melmetal',
      // Galar
      'zacian', 'zamazenta', 'eternatus', 'kubfu', 'urshifu-single-strike', 'calyrex', 'regieleki', 'regidrago', 'glastrier', 'spectrier', 'zarude',
      // Hisui
      'enamorus-incarnate',
      // Paldea + Kitakami
      'koraidon', 'miraidon', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu', 'okidogi', 'munkidori', 'fezandipiti', 'ogerpon', 'terapagos', 'pecharunt',
    ];
    expect(restricted.filter((id) => DEX.species[id] && !speciesClass(id))).toEqual([]);
    // ...and no ordinary creature is classified by mistake (Ultra Beasts included).
    const ultraBeasts = ['nihilego', 'buzzwole', 'pheromosa', 'xurkitree', 'celesteela', 'kartana', 'guzzlord', 'poipole', 'naganadel', 'stakataka', 'blacephalon'];
    expect(ultraBeasts.map((id) => speciesClass(id))).toEqual(Array(ultraBeasts.length).fill(null));
    expect(Object.keys(DEX.species).filter((id) => speciesClass(id) && !restricted.includes(id))).toEqual([]);
  });

  it('classifies Paldea special creatures per the PokeAPI CSV flags', () => {
    // pokemon_species.csv: is_legendary = 1
    for (const id of ['koraidon', 'wo-chien', 'ogerpon', 'terapagos', 'okidogi']) {
      expect(speciesClass(id)).toBe('legendary');
      expect(blockedClass(id, { blockLegendary: true, blockMythical: false })).toBe('legendary');
    }
    // pokemon_species.csv: is_mythical = 1
    expect(speciesClass('pecharunt')).toBe('mythical');
    // Not flagged in the CSV: stay common even though they look special.
    for (const id of ['walking-wake', 'iron-leaves', 'gouging-fire', 'iron-boulder', 'sinistcha', 'ursaluna']) {
      expect(speciesClass(id), id).toBeNull();
    }
    // Ordinary Paldea species are common.
    expect(speciesClass('meowscarada')).toBeNull();
    expect(speciesClass('gholdengo')).toBeNull();
  });
});
