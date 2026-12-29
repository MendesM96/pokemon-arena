// Between-battle gauntlet shop: server-authoritative purchase validation. Pure — mutates
// nothing; the hub commits the returned carry and debits the wallet in the store.
import {
  memberMaxHp, RUN_BUDGET, SHOP_CATALOG, isShopItemId,
  type CarrySquad, type CreatureCarryOver, type Dex, type GauntletDifficulty, type ShopItemId, type TeamSet,
} from '@arena/shared';

export interface PurchaseRequest {
  item: ShopItemId;
  /** Index into the player's locked team (the carried squad). */
  member: number;
  /** Ether only: the move slot to refill. */
  move?: number;
}

export interface PurchaseOutcome {
  /** The mutated carry on success (a fresh array; only the bought member's slot changes). */
  carry?: CarrySquad;
  /** Price to debit on success. */
  price?: number;
  /** Rejection reason on failure (also sent to the client as an error). */
  error?: string;
}

export interface PurchaseContext {
  difficulty: GauntletDifficulty;
  /** Already spent in this run (drives the per-run budget cap). */
  shopSpent: number;
  /** Current wallet balance. */
  wallet: number;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/**
 * Validates one shop purchase against the wallet, the per-run budget cap and the member's
 * actual carried state, then applies it: heal caps at max HP, a revive comes back at half
 * max HP with full PP, an Ether fills exactly one move slot. Returns the new carry, or why not.
 */
export function tryPurchase(
  dex: Dex,
  team: TeamSet,
  carry: CarrySquad,
  ctx: PurchaseContext,
  req: PurchaseRequest,
): PurchaseOutcome {
  const cap = RUN_BUDGET[ctx.difficulty];
  if (!cap) return { error: 'Easy has no shop: your team is restored for free between battles.' };
  if (!isShopItemId(req?.item)) return { error: 'Unknown shop item' };
  const item = SHOP_CATALOG[req.item];
  if (!isInt(req.member) || req.member < 0 || req.member >= team.members.length) {
    return { error: 'No such creature in your team' };
  }
  if (ctx.shopSpent + item.price > cap) {
    return { error: `Run budget: only $${cap - ctx.shopSpent} of $${cap.toLocaleString('en-US')} left this run` };
  }
  if (ctx.wallet < item.price) {
    return { error: `Not enough money: the wallet holds $${ctx.wallet.toLocaleString('en-US')}, this costs $${item.price.toLocaleString('en-US')}` };
  }

  const i = req.member;
  const maxHp = memberMaxHp(dex, team.members[i]);
  const prev: CreatureCarryOver = carry[i] ?? {};
  const fainted = prev.fainted === true;
  const hp = fainted ? 0 : (prev.hp ?? maxHp);
  const status = fainted ? null : prev.status ?? null;
  const maxPp = (slot: number) => dex.moves[team.members[i].moves[slot]].pp;
  const fullPp = () => team.members[i].moves.map((_, slot) => maxPp(slot));

  // Medium revives for free between battles, so a paid revive would buy nothing.
  if (item.id === 'revive' && ctx.difficulty === 'medium') {
    return { error: 'Medium already revives fainted creatures for free between battles.' };
  }

  if (item.id === 'potion' || item.id === 'hyper-potion') {
    if (fainted) return { error: 'That creature fainted — only a Revive helps.' };
    if (hp >= maxHp) return { error: 'It is already at full HP.' };
  } else if (item.id === 'full-restore') {
    if (fainted) return { error: 'That creature fainted — only a Revive helps.' };
    if (hp >= maxHp && !status) return { error: 'It is already at full HP with no status to cure.' };
  } else if (item.id === 'ether' || item.id === 'elixir') {
    if (fainted) return { error: 'A fainted creature cannot use PP items — revive it first.' };
    const pp = team.members[i].moves.map((_, slot) => prev.pp?.[slot] ?? maxPp(slot));
    if (item.id === 'ether') {
      if (!isInt(req.move) || req.move < 0 || req.move >= pp.length) return { error: 'Pick a move for the Ether' };
      if (pp[req.move] >= maxPp(req.move)) return { error: 'That move still has full PP.' };
    } else if (pp.every((p, slot) => p >= maxPp(slot))) {
      return { error: 'Every move still has full PP.' };
    }
  } else if (item.id === 'full-heal') {
    if (fainted) return { error: 'That creature fainted — only a Revive helps.' };
    if (!status) return { error: 'It has no status to cure.' };
  } else if (item.id === 'revive' && !fainted) {
    return { error: 'It has not fainted.' };
  }

  const out = carry.map((c) => (c ? { ...c } : null));
  const target: CreatureCarryOver = out[i] ?? {};
  out[i] = target;
  switch (item.id) {
    case 'potion':
      target.hp = Math.min(maxHp, hp + 50);
      break;
    case 'hyper-potion':
      target.hp = Math.min(maxHp, hp + 100);
      break;
    case 'full-restore':
      target.hp = maxHp;
      target.status = null;
      break;
    case 'ether': {
      const move = req.move!;
      target.pp = team.members[i].moves.map((_, slot) => prev.pp?.[slot] ?? maxPp(slot));
      target.pp[move] = maxPp(move);
      break;
    }
    case 'elixir':
      target.pp = fullPp();
      break;
    case 'full-heal':
      target.status = null;
      break;
    case 'revive':
      target.fainted = false;
      target.hp = Math.max(1, Math.floor(maxHp / 2)); // same ceiling the Medium rule uses
      target.status = null;
      target.pp = undefined; // missing = full, matching the revive rule's full-PP refill
      break;
  }
  return { carry: out, price: item.price };
}
