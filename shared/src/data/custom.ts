// Custom mechanics ("totally custom" content that does NOT belong to the real Pokémon games).
//
// This file is the single registry every future custom mechanic plugs into. The pattern, in
// three pieces (the Underdog items below are the working example):
//
//   1. Register the mechanic here: one entry in CUSTOM_MECHANICS with a stable `id`, a
//      human `name` + `description`, and `flag` — the TeamRules boolean key that enables it.
//      Add that key to TeamRules (types.ts) so the lobby checkbox can carry it; parseRules
//      (data/rarity.ts) must coerce it from untrusted input. Default OFF everywhere.
//   2. Ship the mechanic's CONTENT in this file (items, data tables — anything with
//      `custom: true` / the mechanic's id) so the client can show it behind the
//      custom-content toggle and the server can validate it. Engine behavior keys on the
//      item/data id inside this file — no engine surgery for data-level mechanics.
//   3. Hook the mechanic into the engine behind its rule flag, read ONCE at battle
//      creation (engine.ts createBattle passes the flag into buildCreature). The hook must
//      no-op when the flag is off: with customMechanics === false battles are byte-identical
//      to the pre-custom engine (see shared/test/custom.test.ts gate-invariance tests).
//
// Content is inert without the rule: a team may hold a custom item in any battle, but it
// does nothing unless that battle's rules enable the mechanic. Eligibility checks (for
// mechanics that gate content by holder) only run when the rule is on — validateTeam takes
// the rules, the client passes them as a hint, the server as the authority.

import type { ItemData, StatName } from '../types';
import { type TeamRules } from './rarity';
import { EVOS, notFullyEvolved } from './evolution';

// ---------------------------------------------------------------------------
// The registry

export interface CustomMechanic {
  id: string;
  name: string;
  description: string;
  /** TeamRules key that enables this mechanic in a battle (lobby checkbox → parseRules → engine gate). */
  flag: keyof TeamRules;
  /** Item ids this mechanic ships (shown with a CUSTOM badge in the editor while the client toggle is on). */
  itemIds: string[];
}

/** Every custom mechanic in the game. Order = display order. */
export const CUSTOM_MECHANICS: CustomMechanic[] = [
  {
    id: 'underdog',
    name: 'Underdog items',
    description: 'Custom stat-boost items that only weak, not-fully-evolved creatures may hold; the boost is bigger for weaker holders and targets the stats the evolution line is strong in.',
    flag: 'customMechanics',
    itemIds: ['underdog-charm', 'underdog-ward'],
  },
];

/** The mechanic an item belongs to, or null for a real (official) item. */
export function mechanicOfItem(itemId: string | null | undefined): CustomMechanic | null {
  if (!itemId) return null;
  return CUSTOM_MECHANICS.find((m) => m.itemIds.includes(itemId)) ?? null;
}

/** True when the item's mechanic is enabled for a battle under these rules (rules are the parsed TeamRules). */
export function itemEnabledInBattle(itemId: string, rules: TeamRules | undefined): boolean {
  const m = mechanicOfItem(itemId);
  if (!m) return false;
  return rules?.[m.flag] === true;
}

// ---------------------------------------------------------------------------
// Mechanic 1: underdog stat-boost items (Light-Ball-style, adaptive per holder)
//
// Design rules (deliberate, grounded in the roster's stat distribution — see the report):
//   · Eligibility — the holder's species base stat total (BST) must be under
//     UNDERDOG_ELIGIBLE_MAX. Stronger creatures cannot hold the items at all. Eligibility is
//     computed on the BASE species saved on the team (Mega formes cannot be reached anyway:
//     one item per creature means an underdog holder never holds a Mega Stone).
//   · Multiplier — not-fully-evolved (still has an evolution ahead in its chain) and weak
//     (BST < UNDERDOG_TOP_TIER_MAX): ×1.5, the top tier. Everyone else eligible: ×1.3. A
//     final-stage creature is never ×1.5, however weak.
//   · Targeting — the stats boosted are the two highest base stats of the item's focus set,
//     ranked on the evolution line's FINAL species' stats (EVOS[species].f) so a weak member
//     of a strong line is guided by what its line is good at (a fast-attacker line gets
//     Attack/Speed, never Defense). Branching lines without a unique final (Eevee) fall back
//     to the holder's own stats. HP is never boosted (Light Ball mirrors this).
//   · Application — the multiplier hits the BASE stats FIRST (underdogStats): the ordinary
//     Lv50 stat math — IVs, level, nature ±10% — then runs on the boosted base, and the final
//     Lv50 stat is capped at UNDERDOG_STAT_CAP so no underdog stat can run away. The boost
//     belongs to the base forme: any forme change recomputes stats from that forme's (raw,
//     unboosted) base stats and therefore drops it (the boost does not apply while transformed).

/** BST under which a species counts as an underdog eligible to hold the items. */
export const UNDERDOG_ELIGIBLE_MAX = 450;
/** BST under which a not-fully-evolved holder gets the top ×1.5 tier. */
export const UNDERDOG_TOP_TIER_MAX = 350;
/** Hard cap for a boosted Lv50 stat: the underdog increase can never push a stat past this. */
export const UNDERDOG_STAT_CAP = 120;

export type UnderdogFocus = 'offense' | 'defense';
/** The stat pools the two items draw from, in canonical tie-break order. */
const FOCUS_STATS: Record<UnderdogFocus, StatName[]> = {
  offense: ['atk', 'spa', 'spe'],
  defense: ['def', 'spd'],
};
const STAT_LABEL: Record<StatName, string> = {
  hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed',
};

export interface UnderdogBoost {
  /** The resolved multiplier (2 or 1.5). */
  multiplier: number;
  /** Exactly two non-HP stat ids, ordered strongest first. */
  stats: [StatName, StatName];
  /** Human stat list for the battle log ("Attack and Speed"). */
  statNames: string;
}

/** The slice of Species the resolver needs (real Species satisfies it; tests may pass a stub). */
interface SpeciesLike {
  id: string;
  name: string;
  baseStats: Record<StatName, number>;
}
type DexLike = { species: Record<string, SpeciesLike> };

/**
 * Resolves an underdog item's adaptive effect for one holder: null when the item is not an
 * underdog item or the holder is ineligible (too strong); otherwise the multiplier and the
 * two targeted stats. Pure — the engine, validateTeam and the editor preview all call this.
 */
export function underdogBoost(
  dex: DexLike,
  speciesId: string,
  itemId: string,
): UnderdogBoost | null {
  const focus = underdogFocusOf(itemId);
  if (!focus) return null;
  const holder = dex.species[speciesId];
  if (!holder) return null;
  const bst = Object.values(holder.baseStats).reduce((a, b) => a + b, 0);
  if (bst >= UNDERDOG_ELIGIBLE_MAX) return null;
  const multiplier = notFullyEvolved(speciesId) && bst < UNDERDOG_TOP_TIER_MAX ? 1.5 : 1.3;
  // The line's final species guides the tendency (falls back to the holder for branchy lines).
  const lineFinal = EVOS[speciesId]?.f ?? null;
  const reference = (lineFinal && dex.species[lineFinal]) || holder;
  const pool = FOCUS_STATS[focus];
  const ranked = [...pool].sort((a, b) => reference.baseStats[b] - reference.baseStats[a]);
  const [first, second] = ranked as [StatName, StatName];
  return {
    multiplier,
    stats: [first, second],
    statNames: `${STAT_LABEL[first]} and ${STAT_LABEL[second]}`,
  };
}

/** Why this holder cannot hold an underdog item, or null when it can. Used by validateTeam (rule-gated). */
export function underdogRejection(
  dex: DexLike,
  speciesId: string,
  itemId: string,
): string | null {
  if (!underdogFocusOf(itemId)) return null;
  const holder = dex.species[speciesId];
  if (!holder) return null;
  const bst = Object.values(holder.baseStats).reduce((a, b) => a + b, 0);
  if (bst >= UNDERDOG_ELIGIBLE_MAX) {
    return `${holder.name} is too strong for underdog items (base stat total ${bst}, limit ${UNDERDOG_ELIGIBLE_MAX})`;
  }
  return null;
}

/**
 * The one place the boost is turned into stats — the engine (buildCreature) and the editor
 * preview both call this, so they can never drift. Order matters: the multiplier hits the
 * BASE stats first, then the ordinary Lv50 math (IVs, level, nature ±10%) runs on the boosted
 * base via `calc`, and only then the final Lv50 stat is capped at UNDERDOG_STAT_CAP. HP is
 * never touched, and Shedinja's 1-HP special case stays inside calcStats.
 */
export function underdogStats(
  base: Record<StatName, number>,
  level: number,
  nature: string | undefined,
  calc: (base: Record<StatName, number>, level: number, nature?: string) => Record<StatName, number>,
  boost: UnderdogBoost,
): Record<StatName, number> {
  const boostedBase = { ...base };
  for (const stat of boost.stats) {
    if (stat !== 'hp') boostedBase[stat] = Math.floor(boostedBase[stat] * boost.multiplier);
  }
  const stats = calc(boostedBase, level, nature);
  for (const stat of boost.stats) {
    if (stat !== 'hp') stats[stat] = Math.min(stats[stat], UNDERDOG_STAT_CAP);
  }
  return stats;
}

// ---------------------------------------------------------------------------
// The items themselves (content of the underdog mechanic)

const itemDescription = (focus: UnderdogFocus): string => {
  const pool = focus === 'offense' ? 'Attack / Sp. Atk / Speed' : 'Defense / Sp. Def';
  return `CUSTOM mechanic (not from the real games): only a weak underdog can hold it — the two highest of the evolution line's final-forme ${pool} base stats are multiplied ×1.5 for a not-fully-evolved holder under a 350 base stat total, otherwise ×1.3 (eligibility limit 450); the boost applies to the base stats, before nature, and the boosted Lv50 stat never exceeds 120. HP never changes. Does nothing unless the battle enables custom mechanics.`;
};

export function underdogFocusOf(itemId: string): UnderdogFocus | null {
  if (itemId === 'underdog-charm') return 'offense';
  if (itemId === 'underdog-ward') return 'defense';
  return null;
}

export const CUSTOM_ITEMS: Record<string, ItemData> = {
  'underdog-charm': {
    id: 'underdog-charm',
    name: 'Underdog Charm',
    description: itemDescription('offense'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-ward': {
    id: 'underdog-ward',
    name: 'Underdog Ward',
    description: itemDescription('defense'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
};

/** The battle-start announcement line for one holder (already scoped to the holder's side). */
export function underdogAnnouncement(name: string, itemId: string, boost: UnderdogBoost): string {
  const item = CUSTOM_ITEMS[itemId];
  return `CUSTOM: ${name}'s ${item?.name ?? itemId} raises its ${boost.statNames} (×${boost.multiplier.toFixed(1)})`;
}
