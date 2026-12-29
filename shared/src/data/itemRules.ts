// Species-locked and custom item rules in ONE place, so the server (validateTeam) and the
// client (editor item picker, slot auto-clear) can never drift apart. Two distinct layers:
//
//   Canon species-locked items (Light Ball today; Soul Dew, Deep Sea Tooth, ... the same way):
//   the item carries `speciesOnly` — the EXACT species ids that may hold it — and its effect is
//   `speciesStatBoost`. The holder rule is REAL-GAME content, so it is enforced ALWAYS,
//   independently of the custom-mechanics toggle (that toggle only governs custom.ts content).
//
//   Custom underdog items (custom.ts): eligibility is a custom mechanic, so the check stays
//   rule-gated exactly as before — with the flag off the item is inert and legal.
//
// The engine's stat layer (buildCreature) reads `speciesStatBoost` through speciesStatBoost
// here; the editor statbox preview reads the same resolver, so the preview is mathematically
// identical to what the engine builds.

import type { Dex, StatName } from '../types';
import type { TeamRules } from './rarity';
import { isUnderdogItem, underdogRejection } from './custom';

const STAT_LABEL: Record<StatName, string> = {
  hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed',
};

export interface SpeciesStatBoost {
  /** The final-stat multiplier (Light Ball: 2). */
  multiplier: number;
  /** The non-HP final stats the multiplier applies to (Light Ball: atk + spa). */
  stats: StatName[];
  /** Human stat list ("Attack and Sp. Atk") for tooltips and the Lv50 line. */
  statNames: string;
}

/**
 * Resolves a canon species-locked item's stat boost for one holder: null when the item is not
 * species-locked, the effect is not a speciesStatBoost, or THIS species may not hold it (exact
 * match — evolutions and pre-evolutions do not inherit the rule; Raichu gains nothing from a
 * Light Ball). Pure — the engine (buildCreature) and the editor preview both call this.
 */
export function speciesStatBoost(
  dex: Pick<Dex, 'items'>,
  speciesId: string,
  itemId: string | null | undefined,
): SpeciesStatBoost | null {
  if (!itemId) return null;
  // hasOwnProperty, not a bare lookup: garbage ids must read as absent.
  const item = Object.prototype.hasOwnProperty.call(dex.items, itemId) ? dex.items[itemId] : undefined;
  if (!item?.speciesOnly || item.effect.kind !== 'speciesStatBoost') return null;
  if (!item.speciesOnly.includes(speciesId)) return null;
  return {
    multiplier: item.effect.multiplier,
    stats: [...item.effect.stats],
    statNames: item.effect.stats.filter((s) => s !== 'hp').map((s) => STAT_LABEL[s]).join(' and '),
  };
}

/**
 * Why THIS species cannot hold THIS item, or null when it can. Covers both layers: canon
 * species-locked items are rejected ALWAYS with a clear holder message; custom underdog items
 * stay rule-gated (the rejection only fires when `rules?.customMechanics` is on — with it off
 * the item is inert and any team stays valid). Unknown items return null: validateTeam has
 * already reported those. Used by validateTeam (server authority) and the editor picker.
 */
export function itemRejection(
  dex: Dex,
  speciesId: string,
  itemId: string,
  rules?: TeamRules,
): string | null {
  const item = itemId && Object.prototype.hasOwnProperty.call(dex.items, itemId) ? dex.items[itemId] : undefined;
  if (!item) return null;
  if (item.speciesOnly) {
    if (!item.speciesOnly.includes(speciesId)) {
      const holder = dex.species[speciesId];
      const names = item.speciesOnly.map((id) => dex.species[id]?.name ?? id).join(', ');
      return `Only ${names} can hold ${item.name}${holder ? ` — ${holder.name} gains nothing from it` : ''}`;
    }
    return null;
  }
  // Custom-mechanics eligibility stays rule-gated, exactly as before this helper existed.
  if (rules?.customMechanics && isUnderdogItem(itemId)) return underdogRejection(dex, speciesId, itemId);
  return null;
}
