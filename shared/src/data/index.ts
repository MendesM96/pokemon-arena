import type { Dex } from '../types';
import { CREATURES } from './creatures';
import { ITEMS } from './items';
import { MOVES } from './moves';
import { MEGA_STONES } from './megas';
import { CUSTOM_ITEMS } from './custom';

export { CREATURE_LIST, CREATURES } from './creatures';
export { ITEMS } from './items';
export { MOVES } from './moves';
export { ABILITIES } from './abilities';
export { MEGAS, MEGA_STONES } from './megas';
export { NATURES, NATURE_LIST, natureLabel, natureShort, type NatureData } from './natures';
export * from './regions';

/** The game's data set. The engine takes a Dex, so tests can use their own. Custom-mechanics
 * items (shared/src/data/custom.ts) live in the dex permanently; the CLIENT hides them behind
 * its custom-content toggle and the ENGINE keeps them inert unless the battle's rules enable
 * the owning mechanic — their presence here never changes a default battle. */
export const DEX: Dex = { species: CREATURES, moves: MOVES, items: { ...ITEMS, ...MEGA_STONES, ...CUSTOM_ITEMS } };

export const WEATHER_NAMES: Record<string, string> = {
  heatwave: 'Heatwave',
  downpour: 'Downpour',
  duststorm: 'Duststorm',
  frostfall: 'Frostfall',
};
export * from './custom';
export * from './itemRules';
export * from './evolution';
export * from './rarity';
