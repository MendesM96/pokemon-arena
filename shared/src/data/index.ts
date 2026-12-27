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

/** The game's data set. The engine takes a Dex, so tests can use their own. */
export const DEX: Dex = { species: CREATURES, moves: MOVES, items: { ...ITEMS, ...MEGA_STONES } };

export const WEATHER_NAMES: Record<string, string> = {
  heatwave: 'Heatwave',
  downpour: 'Downpour',
  duststorm: 'Duststorm',
  frostfall: 'Frostfall',
};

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

/** The region a creature belongs to, or null when out of range. */
export function generationOf(dexIndex: number): Generation | null {
  return GENERATIONS.find((g) => dexIndex >= g.first && dexIndex <= g.last) ?? null;
}
export * from './rarity';
