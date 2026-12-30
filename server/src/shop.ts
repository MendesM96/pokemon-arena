// Between-battle gauntlet shop: server-authoritative cart validation. The cart's items do NOT
// touch the team here — a checkout stocks the run's battle inventory, and the items are used
// during battle as turn actions (the engine validates those uses). Pure — mutates nothing.
import { RUN_BUDGET, SHOP_CATALOG, isShopItemId, type GauntletDifficulty, type ShopItemId } from '@arena/shared';

/** Validates a whole cart against the run's fixed money: every entry must be a known item,
 *  quantities must be whole numbers of 1..40 units per line, and the total must fit in the
 *  remaining budget. Returns the total and the cart expanded to one entry per unit (each
 *  stocked unit becomes its own inventory entry), or why not. */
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
    const entry = (raw ?? {}) as { item?: unknown; move?: unknown; qty?: unknown };
    if (!isShopItemId(entry.item)) return { error: `Cart item ${i + 1}: unknown shop item` };
    const item = SHOP_CATALOG[entry.item];
    let qty = 1;
    const rawQty: unknown = entry.qty;
    if (rawQty !== undefined) {
      if (typeof rawQty !== 'number' || !Number.isInteger(rawQty) || rawQty < 1 || rawQty > 40) {
        return { error: `Cart item ${i + 1}: the quantity must be a whole number from 1 to 40` };
      }
      qty = rawQty;
    }
    if (total + item.price * qty > cap - shopSpent) {
      return { error: `Cart item ${i + 1}: Run budget: only $${(cap - shopSpent - total).toLocaleString('en-US')} of $${cap.toLocaleString('en-US')} left this run` };
    }
    total += item.price * qty;
    for (let k = 0; k < qty; k++) {
      entries.push({ item: entry.item, move: typeof entry.move === 'number' ? entry.move : undefined });
    }
  }
  return { total, entries };
}
