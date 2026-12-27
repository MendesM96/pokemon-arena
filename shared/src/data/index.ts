import type { Dex } from '../types';
import { CREATURES } from './creatures';
import { ITEMS } from './items';
import { MOVES } from './moves';
import { MEGA_STONES } from './megas';

export { CREATURE_LIST, CREATURES } from './creatures';
export { ITEMS } from './items';
export { MOVES } from './moves';
export { ABILITIES } from './abilities';
export { MEGAS, MEGA_STONES } from './megas';
export { NATURES, NATURE_LIST, natureLabel, natureShort, type NatureData } from './natures';
export * from './regions';

/** The game's data set. The engine takes a Dex, so tests can use their own. */
export const DEX: Dex = { species: CREATURES, moves: MOVES, items: { ...ITEMS, ...MEGA_STONES } };

export const WEATHER_NAMES: Record<string, string> = {
  heatwave: 'Heatwave',
  downpour: 'Downpour',
  duststorm: 'Duststorm',
  frostfall: 'Frostfall',
};
export * from './rarity';
