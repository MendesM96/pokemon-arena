import type { Dex, Species } from '../types';
import { CREATURES } from './creatures';
import { ITEMS } from './items';
import { MOVES } from './moves';
import { MEGA_STONES } from './megas';
import { CUSTOM_ITEMS } from './custom';
import { withArcana } from './arcana';
import type { TeamRules } from './rarity';
import { GENDER_FORMES, GENDER_RATES } from './genders';

export { CREATURE_LIST, CREATURES } from './creatures';
export { ITEMS } from './items';
export { MOVES } from './moves';
export { ABILITIES } from './abilities';
export { MEGAS, MEGA_STONES } from './megas';
export { NATURES, NATURE_LIST, natureLabel, natureShort, type NatureData } from './natures';
export * from './genders';
export * from './regions';

/** The game's data set. The engine takes a Dex, so tests can use their own. Custom-mechanics
 * items (shared/src/data/custom.ts) live in the dex permanently; the CLIENT hides them behind
 * its custom-content toggle and the ENGINE keeps them inert unless the battle's rules enable
 * the owning mechanic — their presence here never changes a default battle. */
export const DEX: Dex = { species: CREATURES, moves: MOVES, items: { ...ITEMS, ...MEGA_STONES, ...CUSTOM_ITEMS } };

// Species gender metadata (shared/src/data/genders.ts), attached onto the dex species in place:
// genderRate on every species, genderFormes on the stat-split ones (Basculegion, Indeedee,
// Meowstic, Oinkologne). The female forme entries themselves are NOT dex species (adding them
// would change the bot team pool's RNG draws); battles resolve them through genderFormeSpecies.
for (const sp of Object.values(CREATURES) as Species[]) {
  if (GENDER_RATES[sp.id] !== undefined) sp.genderRate = GENDER_RATES[sp.id];
  if (GENDER_FORMES[sp.id]) sp.genderFormes = GENDER_FORMES[sp.id];
}

/** Every species and move in the game, custom content included — for DISPLAY lookups (names,
 * sprites, editor). Battles and draws use dexForRules. */
export const ALL_CONTENT_DEX: Dex = withArcana(DEX);

/** The dex a battle under these rules uses: the base dex unless a content mechanic is on. */
export const dexForRules = (rules: TeamRules | undefined, dex: Dex = DEX): Dex => (rules?.arcanaMechanics ? withArcana(dex) : dex);

export const WEATHER_NAMES: Record<string, string> = {
  heatwave: 'Heatwave',
  downpour: 'Downpour',
  duststorm: 'Duststorm',
  frostfall: 'Frostfall',
};
export * from './custom';
export * from './arcana';
export * from './itemRules';
export * from './evolution';
export * from './rarity';
