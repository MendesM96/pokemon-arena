// Custom mechanic "Night and Fog": two original weathers, Deep Night and Fog, with the moves and
// abilities that use them. Like the other custom content (see ./custom.ts) none of it is in the
// base DEX: `withNightFog(dex)` appends it when the battle's custom-mechanics rule is on.
// The weather effects themselves live in engine.ts / damage.ts under the weather ids.
import type { Dex, MoveData, Species } from '../types';

/** Move power in Deep Night (Dark up, Fairy down) and Fog (Ghost up). */
export const NIGHTFOG_BOOST = 1.5;
export const NIGHTFOG_WEAKEN = 0.5;
/** Defensive boost: Dark Sp. Def in Deep Night, Ghost Defense in Fog. */
export const NIGHTFOG_DEFENSE = 1.3;
/** Accuracy factor for non-Ghost attackers in Fog. */
export const FOG_ACCURACY = 0.85;
/** Fraction of max HP a Ghost recovers when it switches out in Fog. */
export const FOG_SWITCH_HEAL = 1 / 8;

export const WEATHER_ABILITIES: Record<string, { id: string; name: string; description: string }> = {
  nightfall: { id: 'nightfall', name: 'Nightfall', description: 'CUSTOM: starts Deep Night when the creature enters the field.' },
  'haunting-mist': { id: 'haunting-mist', name: 'Haunting Mist', description: 'CUSTOM: starts Fog when the creature enters the field.' },
  'night-stalker': { id: 'night-stalker', name: 'Night Stalker', description: 'CUSTOM: Speed is 1.5x in Deep Night.' },
  'fog-walker': { id: 'fog-walker', name: 'Fog Walker', description: 'CUSTOM: recovers 1/16 of max HP at the end of each turn in Fog.' },
};

const weatherMove = (id: string, name: string, type: 'Dark' | 'Ghost', weather: 'deepnight' | 'fog', description: string): MoveData => ({
  id, name, type, category: 'status', power: 0, accuracy: true, pp: 5, priority: 0, target: 'field', weather, custom: true, description,
});

export const WEATHER_MOVES: Record<string, MoveData> = {
  'moonless-sky': weatherMove('moonless-sky', 'Moonless Sky', 'Dark', 'deepnight', 'CUSTOM: starts Deep Night for 5 turns.'),
  'grave-mist': weatherMove('grave-mist', 'Grave Mist', 'Ghost', 'fog', 'CUSTOM: starts Fog for 5 turns.'),
};

/** What existing species gain: appended to their own lists, never replacing. */
export const WEATHER_ADDITIONS: Record<string, { abilities?: string[]; moves?: string[] }> = {
  umbreon: { abilities: ['nightfall'] },
  honchkrow: { abilities: ['nightfall'] },
  mightyena: { abilities: ['nightfall'] },
  mismagius: { abilities: ['haunting-mist'] },
  drifblim: { abilities: ['haunting-mist'] },
  dusknoir: { abilities: ['haunting-mist'] },
  absol: { moves: ['moonless-sky'] },
  murkrow: { moves: ['moonless-sky'] },
  sableye: { moves: ['moonless-sky'] },
  houndoom: { moves: ['moonless-sky'] },
  misdreavus: { moves: ['grave-mist'] },
  duskull: { moves: ['grave-mist'] },
  froslass: { moves: ['grave-mist'] },
  cofagrigus: { moves: ['grave-mist'] },
  liepard: { abilities: ['night-stalker'] },
  weavile: { abilities: ['night-stalker'] },
  golurk: { abilities: ['fog-walker'] },
  'jellicent-male': { abilities: ['fog-walker'] },
};

const extended = new WeakMap<Dex, Dex>();

/** The dex with the Night and Fog content appended. Pure, cached, idempotent. */
export function withNightFog(dex: Dex): Dex {
  if (dex.moves['moonless-sky'] === WEATHER_MOVES['moonless-sky']) return dex;
  let out = extended.get(dex);
  if (out) return out;
  const species: Record<string, Species> = { ...dex.species };
  for (const [id, add] of Object.entries(WEATHER_ADDITIONS)) {
    const s = species[id];
    if (!s) continue;
    species[id] = {
      ...s,
      abilities: [...new Set([...s.abilities, ...(add.abilities ?? [])])],
      learnset: [...new Set([...s.learnset, ...(add.moves ?? [])])],
    };
  }
  out = { species, moves: { ...dex.moves, ...WEATHER_MOVES }, items: dex.items };
  extended.set(dex, out);
  return out;
}
