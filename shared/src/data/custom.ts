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
    description: 'Custom stat-boost items that only weak creatures may hold; the boost is bigger for weaker holders and targets the stats the evolution line is strong in.',
    flag: 'customMechanics',
    itemIds: [
      'underdog-charm', 'underdog-ward', 'underdog-spell', 'underdog-bulwark', 'underdog-might',
      'underdog-surge', 'underdog-rush', 'underdog-shell', 'underdog-veil',
      'underdog-anchor', 'underdog-brute', 'underdog-sage', 'underdog-aegis',
    ],
  },
  {
    id: 'arcana',
    name: 'Arcana mechanics',
    description: 'Debt, Imprint and Duet moves, the Kintsugi ability and the creature Moltara. The content lives in ./arcana.ts.',
    flag: 'arcanaMechanics',
    itemIds: [],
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
// Two item shapes share the same skeleton:
//
//   PAIR items (charm, ward, spell, bulwark) — multiply two stats.
//     · Eligibility — the holder's species base stat total (BST) must be under
//       UNDERDOG_ELIGIBLE_MAX (inclusive). Stronger creatures cannot hold the items at all.
//       Eligibility
//       is computed on the BASE species saved on the team (Mega formes cannot be reached
//       anyway: one item per creature means an underdog holder never holds a Mega Stone).
//     · Multiplier — not-fully-evolved (still has an evolution ahead in its chain) and weak
//       (BST < UNDERDOG_TOP_TIER_MAX): ×1.5, the top tier. Everyone else eligible: ×1.3. A
//       final-stage creature is never ×1.5, however weak.
//     · Targeting — the boosted stats are the highest base stats of the item's focus pool,
//       ranked on the evolution line's FINAL species' stats (EVOS[species].f) so a weak
//       member of a strong line is guided by what its line is good at. Branching lines
//       without a unique final (Eevee) fall back to the holder's own stats. HP is never
//       multiplied (Light Ball mirrors this).
//
//   EDGE items (surge, rush, anchor) — one flat addition plus a multiplier on ONE stat.
//     · Eligibility is the same BST < 450 limit.
//     · An edge item may touch exactly two stats: the added one and one multiplied one
//       (the spec forbids improving three stats with a single item).
//     · surge: +Speed & ×Sp. Atk. rush: +Speed & ×Atk. anchor: +HP & ×Defense.
//     · Multipliers use the SAME rule as the pair items: ×1.5 for a not-fully-evolved
//       holder under 350 BST, otherwise ×1.3.
//     · The flat addition is tiered by BST only: +10 under 350 BST, +5 up to the 450 limit.
//
//   Application (underdogStats, shared by the engine and the editor preview): the multiplier
//   and the flat addition hit the BASE stats FIRST (base × mult, base + add), then the
//   ordinary Lv50 math — IVs, level, nature ±10% — runs on the adjusted base via `calc`,
//   and only then the final Lv50 stat is capped at UNDERDOG_STAT_CAP so no underdog stat can
//   run away. The cap covers every underdog-increased non-HP stat (multiplied or added);
//   HP additions are bounded by their own flat +10/+5 and are never capped. The boost
//   belongs to the base forme: any forme change recomputes stats from that forme's (raw,
//   unboosted) base stats and therefore drops it (the boost does not apply while transformed).

/** BST at or under which a species counts as an underdog eligible to hold the items (inclusive limit). */
export const UNDERDOG_ELIGIBLE_MAX = 450;
/** BST under which a not-fully-evolved holder gets the top ×1.5 tier (all items). */
export const UNDERDOG_TOP_TIER_MAX = 350;
/** BST under which an edge item's flat addition is +10 (else +5 up to the eligibility limit). */
export const UNDERDOG_EDGE_TOP_MAX = 350;
/** Hard cap for a boosted Lv50 stat: the underdog increase can never push a stat past this. */
export const UNDERDOG_STAT_CAP = 120;
/** Edge-item flat additions: +10 below 350 BST, +5 up to the eligibility limit. */
export const UNDERDOG_EDGE_ADD_TOP = 10;
export const UNDERDOG_EDGE_ADD_LOW = 5;

export type UnderdogFocus = 'offense' | 'defense' | 'special' | 'bulwark' | 'might';
/** The stat pools the pair items draw from, in canonical tie-break order. */
const FOCUS_STATS: Record<UnderdogFocus, StatName[]> = {
  offense: ['atk', 'spa', 'spe'],
  defense: ['def', 'spd'],
  special: ['spa', 'spd'],
  bulwark: ['atk', 'def'],
  might: ['atk', 'spa'],
};

/** Per-item underdog spec: 'pair' = multiply the two ranked pool stats; 'edge' = flat add + ×1 stat. */
interface UnderdogSpec {
  kind: 'pair' | 'edge';
  /** Pair items: the stats ranked (strongest first) for the multiplier (top two boosted). */
  pool?: StatName[];
  /** Edge items: the ONE stat the multiplier applies to (two touched stats total). */
  mult?: StatName;
  /** Edge items: the stat that receives the flat base addition. */
  add?: StatName;
}

const UNDERDOG_SPECS: Record<string, UnderdogSpec> = {
  'underdog-charm': { kind: 'pair', pool: FOCUS_STATS.offense },
  'underdog-ward': { kind: 'pair', pool: FOCUS_STATS.defense },
  'underdog-spell': { kind: 'pair', pool: FOCUS_STATS.special },
  'underdog-bulwark': { kind: 'pair', pool: FOCUS_STATS.bulwark },
  'underdog-might': { kind: 'pair', pool: FOCUS_STATS.might },
  'underdog-surge': { kind: 'edge', mult: 'spa', add: 'spe' },
  'underdog-rush': { kind: 'edge', mult: 'atk', add: 'spe' },
  'underdog-shell': { kind: 'edge', mult: 'def', add: 'spe' },
  'underdog-veil': { kind: 'edge', mult: 'spd', add: 'spe' },
  'underdog-anchor': { kind: 'edge', mult: 'def', add: 'hp' },
  'underdog-brute': { kind: 'edge', mult: 'atk', add: 'hp' },
  'underdog-sage': { kind: 'edge', mult: 'spa', add: 'hp' },
  'underdog-aegis': { kind: 'edge', mult: 'spd', add: 'hp' },
};

const STAT_LABEL: Record<StatName, string> = {
  hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed',
};

export interface UnderdogBoost {
  /** The resolved multiplier (1.5/1.3, the same curve for pair and edge items). */
  multiplier: number;
  /** The non-HP stats the multiplier applies to (exactly two for pair items, one for edge items). */
  stats: StatName[];
  /** Edge items only: the flat base-stat addition (its tier already resolved). */
  add?: { stat: StatName; amount: number };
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

const bstOf = (holder: SpeciesLike) => Object.values(holder.baseStats).reduce((a, b) => a + b, 0);

/**
 * Resolves an underdog item's adaptive effect for one holder: null when the item is not an
 * underdog item or the holder is ineligible (too strong); otherwise the multiplier, the
 * targeted stats and (edge items) the flat addition. Pure — the engine, validateTeam and
 * the editor preview all call this.
 */
export function underdogBoost(
  dex: DexLike,
  speciesId: string,
  itemId: string,
): UnderdogBoost | null {
  const spec = UNDERDOG_SPECS[itemId];
  if (!spec) return null;
  const holder = dex.species[speciesId];
  if (!holder) return null;
  const bst = bstOf(holder);
  if (bst > UNDERDOG_ELIGIBLE_MAX) return null;
  if (spec.kind === 'edge') {
    // The multiplier curve is the pair items' curve (×1.5 for a not-fully-evolved holder
    // under 350 BST, otherwise ×1.3); only the flat addition is tiered by BST alone.
    const multiplier = notFullyEvolved(speciesId) && bst < UNDERDOG_TOP_TIER_MAX ? 1.5 : 1.3;
    return {
      multiplier,
      stats: [spec.mult!],
      add: { stat: spec.add!, amount: bst < UNDERDOG_EDGE_TOP_MAX ? UNDERDOG_EDGE_ADD_TOP : UNDERDOG_EDGE_ADD_LOW },
      statNames: STAT_LABEL[spec.mult!],
    };
  }
  const multiplier = notFullyEvolved(speciesId) && bst < UNDERDOG_TOP_TIER_MAX ? 1.5 : 1.3;
  // The line's final species guides the tendency (falls back to the holder for branchy lines).
  const lineFinal = EVOS[speciesId]?.f ?? null;
  const reference = (lineFinal && dex.species[lineFinal]) || holder;
  const ranked = [...spec.pool!].sort((a, b) => reference.baseStats[b] - reference.baseStats[a]);
  // Pair items multiply exactly TWO stats: the two highest-ranked of the pool.
  const stats = ranked.slice(0, 2);
  return {
    multiplier,
    stats,
    statNames: stats.map((s) => STAT_LABEL[s]).join(' and '),
  };
}

/** True when the item is any underdog item (either shape). */
export function isUnderdogItem(itemId: string): boolean {
  return !!UNDERDOG_SPECS[itemId];
}

/** Why this holder cannot hold an underdog item, or null when it can. Used by validateTeam (rule-gated). */
export function underdogRejection(
  dex: DexLike,
  speciesId: string,
  itemId: string,
): string | null {
  if (!isUnderdogItem(itemId)) return null;
  const holder = dex.species[speciesId];
  if (!holder) return null;
  const bst = bstOf(holder);
  if (bst > UNDERDOG_ELIGIBLE_MAX) {
    return `${holder.name} is too strong for underdog items (base stat total ${bst}, limit ${UNDERDOG_ELIGIBLE_MAX})`;
  }
  return null;
}

/**
 * The one place the boost is turned into stats — the engine (buildCreature) and the editor
 * preview both call this, so they can never drift. Order matters: the multiplier and the
 * flat addition hit the BASE stats first (base × mult, base + add), then the ordinary Lv50
 * math (IVs, level, nature ±10%) runs on the adjusted base via `calc`, and only then the
 * final Lv50 stat is capped at UNDERDOG_STAT_CAP. The cap can only ever limit an INCREASE,
 * never lower a stat: a stat whose natural Lv50 value is already above the cap (base ≥ ~100)
 * keeps its natural value instead of being dragged down — an underdog item makes its holder
 * strictly no worse on the stats it touches. The flat HP addition is bounded by its own
 * +10/+5 and is never capped. Shedinja's 1-HP special case stays inside calcStats.
 */
export function underdogStats(
  base: Record<StatName, number>,
  level: number,
  nature: string | undefined,
  calc: (base: Record<StatName, number>, level: number, nature?: string) => Record<StatName, number>,
  boost: UnderdogBoost,
): Record<StatName, number> {
  const boostedBase = { ...base };
  const increased = new Set<StatName>(boost.stats);
  for (const stat of boost.stats) {
    if (stat !== 'hp') boostedBase[stat] = Math.floor(boostedBase[stat] * boost.multiplier);
  }
  if (boost.add) {
    const stat = boost.add.stat;
    boostedBase[stat] += boost.add.amount;
    if (stat !== 'hp') increased.add(stat);
  }
  const stats = calc(boostedBase, level, nature);
  const natural = calc(base, level, nature);
  for (const stat of increased) {
    if (stat === 'hp') continue;
    // min(boosted, cap) then max(natural): the cap limits the increase, it never nerfs a
    // stat the holder already had above the cap (Dugtrio Speed, Gastly Sp. Atk, ...).
    stats[stat] = Math.max(Math.min(stats[stat], UNDERDOG_STAT_CAP), natural[stat]);
  }
  return stats;
}

// ---------------------------------------------------------------------------
// The items themselves (content of the underdog mechanic)

const pairDescription = (poolLabel: string, stageNote: string): string =>
  `CUSTOM mechanic (not from the real games): only a weak underdog can hold it — the highest of the evolution line's final-forme ${poolLabel} base stats are multiplied ×1.5 for ${stageNote} under a 350 base stat total, otherwise ×1.3 (eligibility limit 450); the boost applies to the base stats, before nature, and the boosted Lv50 stat never exceeds 120. HP never changes. Does nothing unless the battle enables custom mechanics.`;

const edgeDescription = (addLabel: string, multLabel: string): string =>
  `CUSTOM mechanic (not from the real games): only a weak underdog can hold it — its ${addLabel} base stat is raised by 10 (holder under a 350 base stat total) or 5 (up to the 450 limit), and its ${multLabel} base stat is multiplied ×1.5 for a not-fully-evolved holder under 350, otherwise ×1.3; the boost applies to the base stats, before nature, and the boosted Lv50 stat never exceeds 120. Does nothing unless the battle enables custom mechanics.`;

/** One-line summary of what the item changes — shown at the top of the editor's item cards. */
export function underdogChangeSummary(itemId: string): string {
  const spec = UNDERDOG_SPECS[itemId];
  if (!spec) return '';
  if (spec.kind === 'edge') {
    return `${STAT_LABEL[spec.add!]} +10/+5 · ${STAT_LABEL[spec.mult!]} ×1.5/×1.3`;
  }
  const targets = spec.pool!.map((s) => STAT_LABEL[s]).join(' / ');
  return spec.pool!.length > 2 ? `${targets} — best two ×1.5/×1.3` : `${targets} ×1.5/×1.3`;
}

export const CUSTOM_ITEMS: Record<string, ItemData> = {
  'underdog-charm': {
    id: 'underdog-charm',
    name: 'Underdog Charm',
    description: pairDescription('Attack / Sp. Atk / Speed', 'a not-fully-evolved holder'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-ward': {
    id: 'underdog-ward',
    name: 'Underdog Ward',
    description: pairDescription('Defense / Sp. Def', 'a not-fully-evolved holder'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-spell': {
    id: 'underdog-spell',
    name: 'Underdog Spell',
    description: pairDescription('Sp. Atk / Sp. Def', 'a not-fully-evolved holder'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-bulwark': {
    id: 'underdog-bulwark',
    name: 'Underdog Bulwark',
    description: pairDescription('Attack / Defense', 'a not-fully-evolved holder'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-might': {
    id: 'underdog-might',
    name: 'Underdog Might',
    description: pairDescription('Attack / Sp. Atk', 'a not-fully-evolved holder'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-surge': {
    id: 'underdog-surge',
    name: 'Underdog Surge',
    description: edgeDescription('Speed', 'Sp. Atk'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-rush': {
    id: 'underdog-rush',
    name: 'Underdog Rush',
    description: edgeDescription('Speed', 'Attack'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-anchor': {
    id: 'underdog-anchor',
    name: 'Underdog Anchor',
    description: edgeDescription('HP', 'Defense'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-brute': {
    id: 'underdog-brute',
    name: 'Underdog Brute',
    description: edgeDescription('HP', 'Attack'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-sage': {
    id: 'underdog-sage',
    name: 'Underdog Sage',
    description: edgeDescription('HP', 'Sp. Atk'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-aegis': {
    id: 'underdog-aegis',
    name: 'Underdog Aegis',
    description: edgeDescription('HP', 'Sp. Def'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-shell': {
    id: 'underdog-shell',
    name: 'Underdog Shell',
    description: edgeDescription('Speed', 'Defense'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
  'underdog-veil': {
    id: 'underdog-veil',
    name: 'Underdog Veil',
    description: edgeDescription('Speed', 'Sp. Def'),
    effect: { kind: 'custom', mechanic: 'underdog' },
    category: 'custom',
    custom: true,
  },
};

/** Multiplier for display: keeps two decimals when they matter (1.35), one or none otherwise. */
export const underdogMultLabel = (m: number) => String(+m.toFixed(2));

/** The battle-start announcement line for one holder (already scoped to the holder's side). */
export function underdogAnnouncement(name: string, itemId: string, boost: UnderdogBoost): string {
  const item = CUSTOM_ITEMS[itemId];
  const mult = `raises its ${boost.statNames} (×${underdogMultLabel(boost.multiplier)})`;
  const add = boost.add
    ? ` and its ${STAT_LABEL[boost.add.stat]} (base +${boost.add.amount})`
    : '';
  return `CUSTOM: ${name}'s ${item?.name ?? itemId} ${mult}${add}`;
}
