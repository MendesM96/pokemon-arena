// Gauntlet consumable shop: the catalog and the money rules, shared by server (authoritative)
// and client (which renders the catalog and budget meter). Pure data only.
import type { GauntletDifficulty } from './carry';

/** Coin balance every user starts with — enough to run the first Medium shop immediately. */
export const STARTING_BALANCE = 2000;

/** How much of the WALLET can be spent in ONE run, per difficulty. Easy has no shop at all. */
export const RUN_BUDGET: Record<GauntletDifficulty, number> = {
  easy: 0,
  medium: 2000,
  hard: 4000,
};

export type ShopItemId =
  | 'potion' | 'hyper-potion' | 'full-restore'
  | 'ether' | 'elixir'
  | 'full-heal' | 'revive';

export interface ShopItem {
  id: ShopItemId;
  name: string;
  /** What it does, written plainly for the shop card. */
  effect: string;
  price: number;
}

/** The consumable catalog (standard item flavors, applied immediately to a chosen member). */
export const SHOP_CATALOG: Record<ShopItemId, ShopItem> = {
  potion: { id: 'potion', name: 'Potion', effect: 'Restores 50 HP to one creature.', price: 400 },
  'hyper-potion': { id: 'hyper-potion', name: 'Hyper Potion', effect: 'Restores 100 HP to one creature.', price: 700 },
  'full-restore': { id: 'full-restore', name: 'Full Restore', effect: "Fully restores one creature's HP and cures its status.", price: 1200 },
  ether: { id: 'ether', name: 'Ether', effect: "Fully restores the PP of one move.", price: 300 },
  elixir: { id: 'elixir', name: 'Elixir', effect: "Fully restores every move's PP of one creature.", price: 900 },
  'full-heal': { id: 'full-heal', name: 'Full Heal', effect: "Cures one creature's status condition.", price: 500 },
  revive: { id: 'revive', name: 'Revive', effect: 'Revives a fainted creature at half its max HP (PP comes back full).', price: 1500 },
};

export const SHOP_CATALOG_LIST: ShopItem[] = Object.values(SHOP_CATALOG);

export const isShopItemId = (v: unknown): v is ShopItemId =>
  typeof v === 'string' && v in SHOP_CATALOG;
