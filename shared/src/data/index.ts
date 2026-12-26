import type { Dex } from '../types';
import { CREATURES } from './creatures';
import { ITEMS } from './items';
import { MOVES } from './moves';

export { CREATURE_LIST, CREATURES } from './creatures';
export { ITEMS } from './items';
export { MOVES } from './moves';

/** The game's data set. The engine takes a Dex, so tests can use their own. */
export const DEX: Dex = { species: CREATURES, moves: MOVES, items: ITEMS };

export const WEATHER_NAMES: Record<string, string> = {
  heatwave: 'Heatwave',
  downpour: 'Downpour',
  duststorm: 'Duststorm',
  frostfall: 'Frostfall',
};
export * from './rarity';
