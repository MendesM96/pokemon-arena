// Gauntlet consumable shop: the catalog and the money rules, shared by server (authoritative)
// and client (which renders the mart, the cart and the budget meter). Pure data only.
// Item ids double as sprite ids in client/public/assets/shop/ (tools/fetch-shop-icons.ts).
import type { GauntletDifficulty } from './carry';
import type { StatusName } from './types';

/** How much money a run gets: $800 per opponent on Medium, $1200 per opponent on Hard — the
 *  longer the ladder, the more money to survive it. Easy restores for free and has no shop.
 *  Not a persistent wallet: every run grants this budget fresh, and unspent money is simply
 *  left behind. */
export const RUN_MONEY_PER_OPPONENT: Record<Exclude<GauntletDifficulty, 'easy'>, number> = {
  medium: 800,
  hard: 1200,
};

/** The fixed shopping budget for one run of `opponents` opponents at `difficulty`. */
export function runBudget(difficulty: GauntletDifficulty, opponents: number): number {
  if (difficulty === 'easy') return 0;
  return RUN_MONEY_PER_OPPONENT[difficulty] * Math.max(0, Math.floor(opponents));
}

export type ShopItemId =
  | 'potion' | 'super-potion' | 'hyper-potion' | 'max-potion' | 'full-restore'
  | 'ether' | 'elixir'
  | 'antidote' | 'burn-heal' | 'ice-heal' | 'awakening' | 'paralyze-heal' | 'full-heal'
  | 'revive' | 'max-revive';

export type ShopKind = 'hp' | 'pp' | 'status' | 'revive';

export interface ShopItem {
  id: ShopItemId;
  name: string;
  /** What it does, written plainly for the mart card. */
  effect: string;
  price: number;
  kind: ShopKind;
  /** hp items: HP restored to one creature ('full' = up to max). */
  heal?: number | 'full';
  /** pp items: refills 'one' move slot or 'all' slots of one creature. */
  scope?: 'one' | 'all';
  /** status items: the one status this cures, or null = any status. */
  cures?: StatusName | null;
  /** revives: fraction of max HP the creature returns at (0.5 or 1). */
  revive?: number;
}

/** The mart catalog (standard item flavors, applied immediately to a chosen creature). */
export const SHOP_CATALOG: Record<ShopItemId, ShopItem> = {
  potion: { id: 'potion', name: 'Potion', effect: 'Restores 50 HP to one creature.', price: 200, kind: 'hp', heal: 50 },
  'super-potion': { id: 'super-potion', name: 'Super Potion', effect: 'Restores 100 HP to one creature.', price: 500, kind: 'hp', heal: 100 },
  'hyper-potion': { id: 'hyper-potion', name: 'Hyper Potion', effect: 'Restores 200 HP to one creature.', price: 700, kind: 'hp', heal: 200 },
  'max-potion': { id: 'max-potion', name: 'Max Potion', effect: "Fully restores one creature's HP.", price: 1000, kind: 'hp', heal: 'full' },
  'full-restore': { id: 'full-restore', name: 'Full Restore', effect: "Fully restores one creature's HP and cures any status.", price: 1200, kind: 'hp', heal: 'full', cures: null },
  ether: { id: 'ether', name: 'Ether', effect: 'Fully restores the PP of one move.', price: 300, kind: 'pp', scope: 'one' },
  elixir: { id: 'elixir', name: 'Elixir', effect: "Fully restores every move's PP of one creature.", price: 900, kind: 'pp', scope: 'all' },
  antidote: { id: 'antidote', name: 'Antidote', effect: 'Cures a poisoned creature.', price: 250, kind: 'status', cures: 'poison' },
  'burn-heal': { id: 'burn-heal', name: 'Burn Heal', effect: 'Cures a burned creature.', price: 250, kind: 'status', cures: 'burn' },
  'ice-heal': { id: 'ice-heal', name: 'Ice Heal', effect: 'Thaws a frozen creature.', price: 250, kind: 'status', cures: 'freeze' },
  awakening: { id: 'awakening', name: 'Awakening', effect: 'Wakes a sleeping creature.', price: 250, kind: 'status', cures: 'sleep' },
  'paralyze-heal': { id: 'paralyze-heal', name: 'Paralyze Heal', effect: 'Cures a paralyzed creature.', price: 250, kind: 'status', cures: 'paralysis' },
  'full-heal': { id: 'full-heal', name: 'Full Heal', effect: 'Cures any status condition.', price: 500, kind: 'status', cures: null },
  revive: { id: 'revive', name: 'Revive', effect: 'Revives a fainted creature at half its max HP (PP comes back full).', price: 1500, kind: 'revive', revive: 0.5 },
  'max-revive': { id: 'max-revive', name: 'Max Revive', effect: 'Revives a fainted creature at full max HP (PP comes back full).', price: 2000, kind: 'revive', revive: 1 },
};

export const SHOP_CATALOG_LIST: ShopItem[] = Object.values(SHOP_CATALOG);

/** The mart's shelf sections, in display order. */
export const SHOP_SECTIONS: { id: ShopKind; title: string }[] = [
  { id: 'hp', title: 'HP recovery' },
  { id: 'pp', title: 'PP recovery' },
  { id: 'status', title: 'Status cures' },
  { id: 'revive', title: 'Revives' },
];

export const isShopItemId = (v: unknown): v is ShopItemId =>
  typeof v === 'string' && v in SHOP_CATALOG;

/** One line of the shopping cart. The member is only a planning hint — items are targeted
 *  live when they are used in battle. Repeated picks of the same item merge into one line:
 *  `qty` counts the units on it (omitted = 1), so the client sends compact carts and the
 *  server validates the whole quantity authoritatively. */
export interface ShopCartEntry {
  item: ShopItemId;
  member?: number;
  move?: number;
  /** Units of this line (positive integer, default 1). */
  qty?: number;
}

/** A stocked consumable waiting in the run's battle inventory (uid for client keys). */
export interface ShopInventoryEntry {
  uid: string;
  item: ShopItemId;
  move?: number;
}
