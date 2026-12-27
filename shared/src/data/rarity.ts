// Restricted creature classes. Servers can block them with BLOCK_LEGENDARY / BLOCK_MYTHICAL.
// Classes follow the PokeAPI CSV dump's pokemon_species.csv is_legendary / is_mythical flags
// (github.com/PokeAPI/pokeapi, data/v2/csv), with one documented deviation: the box-art legends
// (Mewtwo, Lugia, Ho-Oh, ... through Necrozma) are grouped under "mythical" alongside the event
// mythicals, following the Gen-1 split (the birds are legendary, Mew/Mewtwo mythical).
// Everything else (including the Ultra Beasts, which the CSV does not flag) is "common".
// Region (generation) restrictions live in ./regions.
import { describeRegions, sanitizeRegions } from './regions';

export const LEGENDARY_IDS: readonly string[] = [
  // Kanto
  'articuno', 'zapdos', 'moltres',
  // Johto
  'raikou', 'entei', 'suicune',
  // Hoenn
  'regirock', 'regice', 'registeel', 'latias', 'latios',
  // Sinnoh
  'uxie', 'mesprit', 'azelf', 'heatran', 'regigigas', 'cresselia',
  // Unova
  'cobalion', 'terrakion', 'virizion', 'tornadus-incarnate', 'thundurus-incarnate', 'landorus-incarnate',
  'reshiram', 'zekrom', 'kyurem',
  // Kalos + Alola
  'zygarde-50', 'type-null', 'silvally', 'tapu-koko', 'tapu-lele', 'tapu-bulu', 'tapu-fini', 'cosmog', 'cosmoem',
  // Galar
  'zacian', 'zamazenta', 'eternatus', 'kubfu', 'urshifu-single-strike', 'calyrex',
  'regieleki', 'regidrago', 'glastrier', 'spectrier',
  // Hisui
  'enamorus-incarnate',
  // Paldea + Kitakami
  'koraidon', 'miraidon', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu',
  'okidogi', 'munkidori', 'fezandipiti', 'ogerpon', 'terapagos',
];
export const MYTHICAL_IDS: readonly string[] = [
  // Kanto
  'mew', 'mewtwo',
  // Johto
  'lugia', 'ho-oh', 'celebi',
  // Hoenn
  'kyogre', 'groudon', 'rayquaza', 'jirachi', 'deoxys-normal',
  // Sinnoh
  'dialga', 'palkia', 'giratina-altered', 'manaphy', 'phione', 'darkrai', 'shaymin-land', 'arceus',
  // Unova
  'victini', 'keldeo-ordinary', 'meloetta-aria', 'genesect',
  // Kalos + Alola
  'xerneas', 'yveltal', 'diancie', 'hoopa', 'volcanion', 'solgaleo', 'lunala', 'necrozma',
  'magearna', 'marshadow', 'zeraora', 'meltan', 'melmetal',
  // Galar + Paldea mythicals
  'zarude', 'pecharunt',
];

export type SpeciesClass = 'legendary' | 'mythical' | null;

export function speciesClass(id: string): SpeciesClass {
  if (LEGENDARY_IDS.includes(id)) return 'legendary';
  if (MYTHICAL_IDS.includes(id)) return 'mythical';
  return null;
}

/** Which restricted classes are not allowed, and which regions (generations) may be used. */
export interface TeamRules {
  blockLegendary: boolean;
  blockMythical: boolean;
  /** Allowed region (generation) ids; missing or empty = every region. */
  regions?: string[];
}

export const NO_RULES: TeamRules = { blockLegendary: false, blockMythical: false };

/** The class that blocks this species under the rules, or null when it is allowed. */
export function blockedClass(id: string, rules: TeamRules | undefined): 'legendary' | 'mythical' | null {
  const c = speciesClass(id);
  if (c === 'legendary' && rules?.blockLegendary) return c;
  if (c === 'mythical' && rules?.blockMythical) return c;
  return null;
}

/** Reads untrusted rules from a message; anything missing or malformed falls back to the defaults. */
export function parseRules(input: unknown, fallback: TeamRules = NO_RULES): TeamRules {
  if (!input || typeof input !== 'object') return { ...fallback, ...(fallback.regions ? { regions: [...fallback.regions] } : {}) };
  const r = input as Record<string, unknown>;
  const out: TeamRules = { blockLegendary: r.blockLegendary === true, blockMythical: r.blockMythical === true };
  const regions = sanitizeRegions(r.regions);
  if (regions) out.regions = regions;
  return out;
}

export const sameRules = (a: TeamRules, b: TeamRules) =>
  a.blockLegendary === b.blockLegendary && a.blockMythical === b.blockMythical
  && (sanitizeRegions(a.regions)?.join(',') ?? '') === (sanitizeRegions(b.regions)?.join(',') ?? '');

export function describeRules(r: TeamRules): string {
  const classes = r.blockLegendary && r.blockMythical ? 'No legendary or mythical'
    : r.blockLegendary ? 'No legendary'
    : r.blockMythical ? 'No mythical'
    : null;
  const regions = describeRegions(r.regions);
  if (classes && regions) return `${classes} · ${regions}`;
  return classes ?? regions ?? 'All creatures allowed';
}
