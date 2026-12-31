// Generates shared/src/data/genders.ts — the species gender data — from the public PokeAPI CSV
// dump (https://github.com/PokeAPI/pokeapi, data/v2/csv):
//
// - GENDER_RATES: pokemon_species.csv `gender_rate` for every dex id (the CREATURE_LIST
//   identifiers, i.e. the pokemon.csv rows with id 1..1025 — the default forme's identifier).
//   -1 = genderless, 0 = male-only, 8 = female-only, 1..7 = both genders (female chance in eighths).
// - GENDER_FORMES / GENDER_FORME_SPECIES / FEMALE_SPRITES are hand-verified below (PokeAPI lists
//   the female formes with forme ids > 1025, so the main generator cannot reach them): the four
//   species whose male/female formes differ in stats or abilities (Basculegion, Indeedee,
//   Meowstic, Oinkologne) plus the cosmetic-only female sprite variants (Frillish, Jellicent,
//   Unfezant, Pyroar). Values are the PokeAPI forme rows, cross-checked against Bulbapedia.
//
// Usage: npm run gender-data   (expects the CSV files in $KANTO_CSV_DIR, default /tmp/opencode/kanto)
import fs from 'node:fs';
import path from 'node:path';
import { CREATURE_LIST } from '../shared/src/data/creatures';
import type { Species, TypeName } from '../shared/src/types';

const CSV_DIR = process.env.KANTO_CSV_DIR ?? '/tmp/opencode/kanto';
const OUT = path.resolve(import.meta.dirname, '../shared/src/data/genders.ts');

function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let f = '', row: string[] = [], q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const table = (name: string) => {
  const rows = parseCSV(fs.readFileSync(path.join(CSV_DIR, name), 'utf8'));
  const head = rows[0]!;
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
};

const species = table('pokemon_species.csv');
const pokemon = table('pokemon.csv').filter((r) => +r.id >= 1 && +r.id <= 1025);
const rateOf = new Map(species.map((r) => [+r.id, +r.gender_rate]));

// pokemon.csv row id -> CREATURE_LIST identifier (the game's dex ids). Every row id <= 1025
// is either a species' default forme or a standalone forme; make-kanto-data.ts generates one
// CREATURE_LIST entry per row, so this map is exactly the game's id set.
const byPokemonId = new Map<number, Species>(CREATURE_LIST.map((s, i) => [i + 1, s]));
if (byPokemonId.size !== pokemon.length) throw new Error(`CREATURE_LIST has ${byPokemonId.size} entries, CSV has ${pokemon.length}`);

const rates: Record<string, number> = {};
for (const p of pokemon) {
  const sp = byPokemonId.get(+p.id);
  if (!sp) throw new Error(`pokemon id ${p.id} (${p.identifier}) has no CREATURE_LIST entry`);
  if (sp.id !== p.identifier) throw new Error(`id ${p.id}: CSV identifier ${p.identifier} != CREATURE_LIST id ${sp.id}`);
  const rate = rateOf.get(+p.species_id);
  if (rate === undefined) throw new Error(`species ${p.species_id} missing from pokemon_species.csv`);
  rates[sp.id] = rate;
}

// ---------------------------------------------------------------- female formes (hand-verified)
// The female forme of each gender-forme species: PokeAPI pokemon.csv rows 10025 (Meowstic-F),
// 10186 (Indeedee-F), 10248 (Basculegion-F), 10254 (Oinkologne-F) — stats, types, abilities
// (hidden last) and weight are those rows' values; the learnset is the male forme's entry
// (the two pools differ only in a handful of version-specific moves; the game validates moves
// against the species' base entry either way). Names and flavor text are the species'.
const types = (t: TypeName[]): Species['types'] => t as Species['types'];

const FEMALE_FORMES: { id: string; base: string; types: Species['types']; stats: [number, number, number, number, number, number]; abilities: string[]; weight: number; pokeId: number }[] = [
  // Meowstic ♀ (PokeAPI 10025): same stats as the male forme; hidden ability Competitive (Prankster on the male).
  { id: 'meowstic-female', base: 'meowstic-male', types: types(['Psychic']), stats: [74, 48, 76, 83, 81, 104], abilities: ['keen-eye', 'infiltrator', 'competitive'], weight: 8.5, pokeId: 10025 },
  // Indeedee ♀ (PokeAPI 10186): 70/55/65/95/105/85 vs the male 60/65/55/105/95/95; Own Tempo instead of Inner Focus.
  { id: 'indeedee-female', base: 'indeedee-male', types: types(['Psychic', 'Normal']), stats: [70, 55, 65, 95, 105, 85], abilities: ['own-tempo', 'synchronize', 'psychic-surge'], weight: 28, pokeId: 10186 },
  // Basculegion ♀ (PokeAPI 10248): 120/92/65/100/75/78 vs the male 120/112/65/80/75/78.
  { id: 'basculegion-female', base: 'basculegion-male', types: types(['Water', 'Ghost']), stats: [120, 92, 65, 100, 75, 78], abilities: ['swift-swim', 'adaptability', 'mold-breaker'], weight: 110, pokeId: 10248 },
  // Oinkologne ♀ (PokeAPI 10254): 110/90/70/59/90/65 vs the male 110/100/75/59/80/65; Aroma Veil instead of Lingering Aroma.
  { id: 'oinkologne-female', base: 'oinkologne-male', types: types(['Normal']), stats: [110, 90, 70, 59, 90, 65], abilities: ['aroma-veil', 'gluttony', 'thick-fat'], weight: 120, pokeId: 10254 },
];

const formeSpecies = (f: (typeof FEMALE_FORMES)[number]): Species => {
  const base = CREATURE_LIST.find((s) => s.id === f.base);
  if (!base) throw new Error(`female forme ${f.id}: base ${f.base} not in CREATURE_LIST`);
  const [hp, atk, def, spa, spd, spe] = f.stats;
  return { id: f.id, name: base.name, types: f.types, baseStats: { hp, atk, def, spa, spd, spe }, learnset: [...base.learnset], abilities: f.abilities, weight: f.weight, description: base.description };
};

const GENDER_FORMES: Record<string, { m: string; f: string }> = Object.fromEntries(
  FEMALE_FORMES.map((f) => [f.base, { m: f.base, f: f.id }]),
);
const GENDER_FORME_SPECIES: Record<string, Species> = Object.fromEntries(FEMALE_FORMES.map((f) => [f.id, formeSpecies(f)]));

// Cosmetic-only gender sprites: same stats either way; the client shows the female variant
// sprite when the member's gender is F (files fetched by tools/fetch-sprites.ts from the
// PokeAPI sprites mirror, female/<dex>.png). Species not listed here have no female asset.
const FEMALE_SPRITES: Record<string, string> = {
  'frillish-male': 'frillish-female', // dex 592
  'jellicent-male': 'jellicent-female', // dex 593
  unfezant: 'unfezant-female', // dex 521
  'pyroar-male': 'pyroar-female', // dex 668
};

const file = `// Species gender data. GENDER_RATES is generated by tools/gen-genders.ts from the public PokeAPI
// CSV dump (https://github.com/PokeAPI/pokeapi, data/v2/csv — pokemon_species.csv gender_rate, joined
// with pokemon.csv ids 1..1025); the forme and sprite blocks are hand-verified against PokeAPI's
// female forme rows (10025 Meowstic-F, 10186 Indeedee-F, 10248 Basculegion-F, 10254 Oinkologne-F)
// and Bulbapedia. Do not edit by hand: regenerate with \`npm run gender-data\`.
//
// - GENDER_RATES: gender rate per dex id (the CREATURE_LIST ids):
//     -1 genderless · 0 male-only · 8 female-only · 1..7 both genders (the female chance in eighths).
//     A species' rate is species-level; Oinkologne's CSV rate is 0 (male-only) although its female
//     forme exists — GENDER_FORMES species always offer both genders (each gender IS its forme).
// - GENDER_FORMES: the species whose male/female formes have DIFFERENT stats or abilities
//     (Basculegion, Indeedee, Meowstic, Oinkologne): each gender maps to its forme's dex id. The
//     male forme is the species' default forme (its own CREATURE_LIST entry); the female forme is
//     a standalone entry below (PokeAPI lists it with a forme id > 1025, so the main generator
//     never created it).
// - GENDER_FORME_SPECIES: the female forme entries. Types, base stats, abilities (hidden last) and
//     weight are PokeAPI's; the learnset is the male forme's (the two pools differ only in a few
//     version-specific moves; move legality is validated against the species' base entry).
// - FEMALE_SPRITES: cosmetic-only gender differences (identical stats): the female sprite variant
//     file used for an F member, fetched by tools/fetch-sprites.ts (PokeAPI sprites, female/<dex>.png).
//     Species without an entry here have no female asset (the normal sprite is shown).
//
// Team members carry the chosen gender (TeamMemberSet.gender); members without one are treated as
// GENDERLESS in battle (official genderless behaviour: Attract and Cute Charm never land on them).
import type { Dex, Gender, Species } from '../types';

export const GENDER_RATES: Record<string, number> = {
${Object.entries(rates).map(([id, r]) => `  ${JSON.stringify(id)}: ${r},`).join('\n')}
};

export const GENDER_FORMES: Record<string, { m: string; f: string }> = ${JSON.stringify(GENDER_FORMES, null, 2)};

export const GENDER_FORME_SPECIES: Record<string, Species> = ${JSON.stringify(Object.fromEntries(Object.entries(GENDER_FORME_SPECIES)), null, 2)};

export const FEMALE_SPRITES: Record<string, string> = ${JSON.stringify(FEMALE_SPRITES, null, 2)};

export const GENDER_FORME_IDS: readonly string[] = ${JSON.stringify(FEMALE_FORMES.map((f) => f.id))};

/** The species' PokeAPI gender rate, or undefined when it has none (never happens for dex ids). */
export function genderRateOf(id: string): number | undefined {
  return GENDER_RATES[id];
}

/** True when BOTH genders are selectable in the editor (a stat-forme species offers both; every
 * other species with 1..7 does too). Mono-gender species (rate 0 / 8) have nothing to choose. */
export function hasGenderChoice(id: string): boolean {
  return !!GENDER_FORMES[id] || ((GENDER_RATES[id] ?? -1) >= 1 && GENDER_RATES[id]! <= 7);
}

/** The species' only possible gender for mono-gender species (PokeAPI rate 0 = male-only,
 * 8 = female-only); undefined for both-gender and genderless species. Stat-forme species
 * always offer both, so they never imply one (Oinkologne's CSV rate 0 included). */
export function impliedGender(id: string): Gender | undefined {
  if (GENDER_FORMES[id]) return undefined;
  const rate = GENDER_RATES[id];
  if (rate === 0) return 'M';
  if (rate === 8) return 'F';
  return undefined;
}

/** True when the species has a gender at all (any non-genderless rate, or a stat-forme species):
 * the editor shows the gender picker (locked to the single option for mono-gender species). */
export function hasGender(id: string): boolean {
  return hasGenderChoice(id) || !!impliedGender(id);
}

/** The dex id of the species' forme for this gender: a stat-forme species maps to its forme's
 * id; everything else stays the species id (sprite variant aside — see genderSpriteOf). */
export function genderFormeOf(id: string, gender: Gender): string {
  const f = GENDER_FORMES[id];
  return f ? (gender === 'F' ? f.f : f.m) : id;
}

/** The full species a member's gender resolves to (stats/types/abilities/weight source): the
 * female forme entry when the gender selects one, the species itself otherwise. */
export function genderFormeSpecies(dex: Dex, id: string, gender: Gender | undefined): Species {
  if (!gender) return dex.species[id];
  const fid = genderFormeOf(id, gender);
  if (fid === id) return dex.species[id];
  return GENDER_FORME_SPECIES[fid] ?? dex.species[fid] ?? dex.species[id];
}

/** The sprite source id for a member: the gender's forme for stat-forme species, the female
 * variant asset for cosmetic-gender species, the species id otherwise. */
export function genderSpriteOf(id: string, gender: Gender | undefined): string {
  if (!gender) return id;
  const formes = GENDER_FORMES[id];
  if (formes) return gender === 'F' ? formes.f : formes.m;
  return gender === 'F' ? (FEMALE_SPRITES[id] ?? id) : id;
}

/** Why this gender is not allowed on this species (validate.ts / editor wording), or null. */
export function genderRejection(id: string, gender: Gender): string | null {
  if (GENDER_FORMES[id]) return null; // a gender-forme species offers both: each gender IS its forme
  const rate = GENDER_RATES[id];
  if (rate === undefined) return 'has no gender data';
  if (rate === -1) return 'has no gender';
  if (rate === 0 && gender !== 'M') return 'is male-only';
  if (rate === 8 && gender !== 'F') return 'is female-only';
  return null;
}
`;

fs.writeFileSync(OUT, file);
console.log(`gen-genders: wrote ${OUT} (${Object.keys(rates).length} gender rates, ${FEMALE_FORMES.length} female formes)`);
