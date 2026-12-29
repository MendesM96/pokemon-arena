// Between-battle gauntlet shop: server-authoritative cart validation. The cart's items do NOT
// touch the team here — a checkout stocks the run's battle inventory, and the items are used
// during battle as turn actions (the engine validates those uses). Pure — mutates nothing.
import { RUN_BUDGET, SHOP_CATALOG, isShopItemId, type GauntletDifficulty, type ShopItemId } from '@arena/shared';

/** Validates a whole cart against the run's fixed money: every entry must be a known item and
 *  the total must fit in the remaining budget. Returns the total, or why not. */
export function validateCart(
  difficulty: GauntletDifficulty,
  shopSpent: number,
  items: unknown,
): { total?: number; entries?: { item: ShopItemId; move?: number }[]; error?: string } {
  const cap = RUN_BUDGET[difficulty];
  if (!cap) return { error: 'Easy has no shop: your team is restored for free between battles.' };
  if (!Array.isArray(items) || !items.length) return { error: 'The cart is empty' };
  if (items.length > 40) return { error: 'Too many items in the cart' };
  let total = 0;
  const entries: { item: ShopItemId; move?: number }[] = [];
  for (const [i, raw] of items.entries()) {
    const entry = (raw ?? {}) as { item?: unknown; move?: unknown };
    if (!isShopItemId(entry.item)) return { error: `Cart item ${i + 1}: unknown shop item` };
    const item = SHOP_CATALOG[entry.item];
    if (total + item.price > cap - shopSpent) {
      return { error: `Cart item ${i + 1}: Run budget: only $${(cap - shopSpent - total).toLocaleString('en-US')} of $${cap.toLocaleString('en-US')} left this run` };
    }
    total += item.price;
    entries.push({ item: entry.item, move: typeof entry.move === 'number' ? entry.move : undefined });
  }
  return { total, entries };
}
