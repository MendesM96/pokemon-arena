// Regions = the generations creatures were introduced in, identified by inclusive indexes
// into CREATURE_LIST (national dex order). The battle rules can restrict play to a subset.
import { CREATURE_LIST } from './creatures';
import type { TeamRules } from './rarity';

/** Regions (generations) in national dex order, by inclusive indexes into CREATURE_LIST. */
export interface Generation {
  id: string;
  name: string;
  /** Inclusive CREATURE_LIST indexes. */
  first: number;
  last: number;
}

export const GENERATIONS: Generation[] = [
  { id: 'kanto', name: 'Kanto', first: 0, last: 150 },
  { id: 'johto', name: 'Johto', first: 151, last: 250 },
  { id: 'hoenn', name: 'Hoenn', first: 251, last: 385 },
  { id: 'sinnoh', name: 'Sinnoh', first: 386, last: 492 },
  { id: 'unova', name: 'Unova', first: 493, last: 648 },
  { id: 'kalos', name: 'Kalos', first: 649, last: 720 },
  { id: 'alola', name: 'Alola', first: 721, last: 808 },
  { id: 'galar', name: 'Galar', first: 809, last: 904 },
  { id: 'paldea', name: 'Paldea', first: 905, last: 1024 },
];

/** The region of the game's own creatures. Not a generation: it has no dex range. */
export const CUSTOM_REGION: Generation = { id: 'custom', name: 'Custom', first: -1, last: -1 };
/** Its members (every custom species; listed here to keep this module free of import cycles). */
export const CUSTOM_REGION_SPECIES: readonly string[] = ['bellwarden', 'silkmarten', 'parrotide', 'oathound', 'moltara'];
/** The lobby band of the co-op doubles gauntlet. Not a region creatures belong to (no dex
 *  range, never selectable in the battle rules — sanitizeRegions does not whitelist it); it
 *  only groups the challenge cards, like the generations do for the canon gauntlets. */
export const ARENA_BAND: Generation = { id: 'arena', name: 'Arena', first: -1, last: -1 };

/** CREATURE_LIST index (national dex number - 1) by species id. */
export const SPECIES_INDEX: Record<string, number> = {};
CREATURE_LIST.forEach((s, i) => { SPECIES_INDEX[s.id] = i; });

/** The region a creature belongs to, or null when out of range. */
export function generationOf(dexIndex: number): Generation | null {
  return GENERATIONS.find((g) => dexIndex >= g.first && dexIndex <= g.last) ?? null;
}

/** Gen I … Gen IX, for compact rule descriptions. */
export const ROMAN_GENERATIONS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

/** The region that disallows this species under the rules, or null when it is allowed. */
export function blockedRegion(id: string, rules: TeamRules | undefined): Generation | null {
  const allowed = rules?.regions;
  if (!allowed || !allowed.length) return null;
  const gen = CUSTOM_REGION_SPECIES.includes(id) ? CUSTOM_REGION : generationOf(SPECIES_INDEX[id] ?? -1);
  return gen && !allowed.includes(gen.id) ? gen : null;
}

/** Coerces untrusted region ids to the allowed-regions list (deduped, GENERATIONS order, Custom last);
 * missing/empty = unrestricted. Custom alone is too few creatures for a team, so it needs a generation too. */
export function sanitizeRegions(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>();
  const all = [...GENERATIONS, CUSTOM_REGION];
  for (const x of input) if (typeof x === 'string' && all.some((g) => g.id === x)) seen.add(x);
  if (!GENERATIONS.some((g) => seen.has(g.id))) return undefined;
  return all.filter((g) => seen.has(g.id)).map((g) => g.id);
}

/** Contiguous index runs, e.g. [0,1,2,8] -> [[0,2],[8,8]]. */
function runsOf(indexes: number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const i of indexes) {
    const last = runs[runs.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs;
}

const fmtRuns = (runs: [number, number][]) => {
  const parts = runs.map(([a, b]) => (a === b ? ROMAN_GENERATIONS[a] : `${ROMAN_GENERATIONS[a]}–${ROMAN_GENERATIONS[b]}`));
  const body = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Gen ${body}`;
};

/** Compact description like "Gen I–III only" or "no Gen VIII–IX"; null when every region is allowed. */
export function describeRegions(allowed?: string[]): string | null {
  const chosen = [...new Set(allowed ?? [])].map((id) => GENERATIONS.findIndex((g) => g.id === id)).filter((i) => i >= 0).sort((a, b) => a - b);
  if (!chosen.length) return null;
  const custom = !!allowed?.includes(CUSTOM_REGION.id);
  if (chosen.length === GENERATIONS.length) return null;
  const allowedRuns = runsOf(chosen);
  const blockedRuns = runsOf([...GENERATIONS.keys()].filter((i) => !chosen.includes(i)));
  // Name the smaller side: "Gen I–III only" for a narrow allowance, "no Gen VIII–IX" for a narrow ban.
  const text = GENERATIONS.length - chosen.length < chosen.length ? `no ${fmtRuns(blockedRuns)}` : `${fmtRuns(allowedRuns)} only`;
  return custom ? `${text} + Custom` : text;
}
