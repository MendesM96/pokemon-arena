// Between-battle state rules for gauntlet runs (Elite-Four style ladders). Pure and shared by
// server (which applies the rule) and client (which describes it in plain words).
import { LEVEL, calcStats } from './stats';
import { SHOP_CATALOG, type ShopItem, type ShopItemId } from './shop';
import type { CarrySquad, CreatureCarryOver, Dex, TeamMemberSet, TeamSet } from './types';

export type GauntletDifficulty = 'easy' | 'medium' | 'hard';

export interface DifficultyInfo {
  id: GauntletDifficulty;
  name: string;
  /** The restore rule, written plainly for the lobby buttons. */
  rule: string;
}

export const GAUNTLET_DIFFICULTIES: Record<GauntletDifficulty, DifficultyInfo> = {
  easy: { id: 'easy', name: 'Easy', rule: 'Full restore between battles: HP, PP and status all come back.' },
  medium: { id: 'medium', name: 'Medium', rule: 'Fainted creatures revive at 50% HP, status is cured, and survivors keep their HP and PP.' },
  hard: { id: 'hard', name: 'Hard', rule: 'Nothing is restored: HP, PP and status carry over exactly, and fainted creatures stay down.' },
};

export const GAUNTLET_DIFFICULTY_LIST: GauntletDifficulty[] = ['easy', 'medium', 'hard'];

export function isGauntletDifficulty(v: unknown): v is GauntletDifficulty {
  return typeof v === 'string' && (GAUNTLET_DIFFICULTY_LIST as string[]).includes(v);
}

/** The member's battle max HP (Level-50 stats, max IVs, nature applied). */
export function memberMaxHp(dex: Dex, member: TeamMemberSet): number {
  const sp = dex.species[member.species];
  return calcStats(sp.baseStats, LEVEL, member.nature).hp;
}

/**
 * Applies the difficulty's restore rule to a team's carried state. Returns the state to inject into
 * the next battle plus a one-line summary for the UI.
 * - easy:   everything back to fresh (all null carries).
 * - medium: fainted creatures revive at half max HP with full PP and no status; survivors keep their
 *           HP and PP, and every status is cured.
 * - hard:   the carried state is passed through untouched.
 */
export function applyRestoreRule(
  dex: Dex,
  team: TeamSet,
  carry: CarrySquad,
  difficulty: GauntletDifficulty,
): { carry: CarrySquad; summary: string } {
  if (difficulty === 'easy') {
    return { carry: team.members.map(() => null), summary: 'Easy: your team was fully restored.' };
  }
  if (difficulty === 'hard') {
    const down = team.members.filter((_, i) => !!carry[i]?.fainted).length;
    return {
      carry: carry.map((c) => c ?? null),
      summary: down
        ? `Hard: nothing was restored — ${down} ${down === 1 ? 'creature' : 'creatures'} fainted.`
        : 'Hard: nothing was restored — HP, PP and status carried over exactly.',
    };
  }
  // medium
  const revived: number[] = [];
  const out: CarrySquad = team.members.map((m, i) => {
    const prev = carry[i];
    const max = memberMaxHp(dex, m);
    if (!prev || prev.fainted) {
      revived.push(i);
      return { hp: Math.max(1, Math.floor(max / 2)), status: null }; // revived: full PP, status cured
    }
    return { hp: prev.hp ?? max, pp: prev.pp, status: null };
  });
  const summary = revived.length
    ? `Medium: ${revived.length} fainted ${revived.length === 1 ? 'creature was' : 'creatures were'} revived at half HP; everyone else kept their HP and PP.`
    : 'Medium: status cured — HP and PP carried over.';
  return { carry: out, summary };
}

/** Derives a stable per-battle seed from one gauntlet seed (same seed + same battle index → same battle). */
export function deriveSeed(gauntletSeed: number, battleIndex: number): number {
  let h = (gauntletSeed ^ Math.imul(battleIndex + 1, 0x9e3779b9)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x21f0aaad);
  h ^= h >>> 15;
  h = Math.imul(h, 0x735a2d97);
  h ^= h >>> 15;
  return h >>> 0;
}

const ITEM_STATUS_WORD: Record<string, string> = {
  burn: 'burned', poison: 'poisoned', paralysis: 'paralyzed', sleep: 'sleeping', freeze: 'frozen',
};

/** True when the stocked consumable would do something to this member's carried state (the
 *  client mirrors the server's check to gray out useless picks; the server re-validates). */
export function carryItemValid(
  dex: Dex,
  member: TeamMemberSet,
  carry: CreatureCarryOver | null | undefined,
  itemId: ShopItemId,
  move?: number,
): boolean {
  const item: ShopItem = SHOP_CATALOG[itemId];
  const fainted = carry?.fainted === true;
  const status = fainted ? null : carry?.status ?? null;
  if (item.kind === 'revive') return fainted;
  if (fainted) return false;
  if (item.kind === 'hp') {
    const cure = item.cures !== undefined;
    const hp = carry?.hp ?? memberMaxHp(dex, member);
    return hp < memberMaxHp(dex, member) || (cure && status !== null);
  }
  if (item.kind === 'pp') {
    const full = (j: number) => (carry?.pp?.[j] ?? dex.moves[member.moves[j]].pp) >= dex.moves[member.moves[j]].pp;
    if (item.scope === 'one') {
      return typeof move === 'number' && move >= 0 && move < member.moves.length && !full(move);
    }
    return member.moves.some((_, j) => !full(j));
  }
  if (item.kind === 'status') return status !== null && (!item.cures || item.cures === status);
  return false;
}

/** Uses one stocked consumable on a member's carried state between battles (the run screen's
 *  Field bag). The rules mirror the engine's in-battle item use exactly: HP items heal or cure
 *  (never revive), PP items refill one move (Ether) or every move (Elixir), status items cure,
 *  and a Revive brings a fainted creature back with full PP. Returns the new carried state, or
 *  why the item would do nothing (the same plain-worded reasons as in battle). */
export function useCarryItem(
  dex: Dex,
  member: TeamMemberSet,
  carry: CreatureCarryOver | null | undefined,
  itemId: ShopItemId,
  move?: number,
): { carry: CreatureCarryOver; error?: string } {
  const item = SHOP_CATALOG[itemId];
  const maxHp = memberMaxHp(dex, member);
  const fainted = carry?.fainted === true;
  const status = fainted ? null : carry?.status ?? null;
  const slot: CreatureCarryOver = { ...carry };
  if (item.kind === 'revive') {
    if (!fainted) return { carry: slot, error: 'That creature has not fainted' };
  } else {
    if (fainted) return { carry: slot, error: 'That creature fainted — only a Revive helps' };
    if (item.kind === 'hp') {
      const cure = item.cures !== undefined;
      const hp = carry?.hp ?? maxHp;
      if (hp >= maxHp && (!cure || !status)) return { carry: slot, error: 'That creature needs nothing' };
    } else if (item.kind === 'pp') {
      const full = (j: number) => (carry?.pp?.[j] ?? dex.moves[member.moves[j]].pp) >= dex.moves[member.moves[j]].pp;
      if (item.scope === 'one') {
        if (typeof move !== 'number' || move < 0 || move >= member.moves.length) return { carry: slot, error: 'Pick a move for the Ether' };
        if (full(move)) return { carry: slot, error: 'That move still has full PP' };
      } else if (member.moves.every((_, j) => full(j))) return { carry: slot, error: 'Every move still has full PP' };
    } else if (item.kind === 'status') {
      if (!status) return { carry: slot, error: 'No status to cure' };
      if (item.cures && status !== item.cures) return { carry: slot, error: `That cures a ${ITEM_STATUS_WORD[item.cures]} creature` };
    }
  }
  switch (item.kind) {
    case 'hp': {
      const hp = carry?.hp ?? maxHp;
      slot.hp = item.heal === 'full' ? maxHp : Math.min(maxHp, hp + item.heal!);
      if (item.cures !== undefined && status) slot.status = null;
      break;
    }
    case 'pp': {
      const slots = item.scope === 'one' ? [move!] : member.moves.map((_, j) => j);
      const pp = member.moves.map((mv, j) => (slots.includes(j) ? dex.moves[mv].pp : carry?.pp?.[j] ?? dex.moves[mv].pp));
      slot.pp = pp;
      break;
    }
    case 'status': {
      slot.status = null;
      break;
    }
    case 'revive': {
      slot.fainted = false;
      slot.hp = Math.max(1, Math.floor(maxHp * item.revive!)); // Revive 50%, Max Revive 100%
      slot.pp = member.moves.map((mv) => dex.moves[mv].pp); // PP comes back full
      slot.status = null;
      break;
    }
  }
  return { carry: slot };
}
