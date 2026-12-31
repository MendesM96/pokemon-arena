// Gauntlet runs (Elite-Four style ladders) for the hub. One run per user, kept in server memory:
// a server restart abandons an in-progress run (documented caveat; the player's team survives in
// their saved teams, so they can just start again).
import {
  applyRestoreRule, deriveSeed, getChallenge, memberMaxHp,
  CHALLENGES, DEX, NO_RULES, runBudget,
  type CarrySquad, type CreatureCarryOver, type GauntletDifficulty, type GauntletMemberView,
  type GauntletOpponentView, type GauntletView, type ShopInventoryEntry, type ShopView, type StatusName, type TeamRules, type TeamSet,
} from '@arena/shared';

export interface GauntletRun {
  id: string;
  userId: string;
  challengeId: string;
  difficulty: GauntletDifficulty;
  format: 'singles';
  rules: TeamRules;
  /** The player's team, locked at gauntlet start. */
  team: TeamSet;
  /** One seed for the whole run; every battle derives its own seed from it. */
  seed: number;
  /** 0-based index of the opponent currently faced. */
  index: number;
  /** The player team's carried state (HP/PP/status/fainted per member). */
  carry: CarrySquad;
  /** Restore summary of the battle just finished, for the UI. */
  restore: string | null;
  /** The run's fixed shopping money: per-opponent money × the ladder length, locked at start. */
  budget: number;
  /** Run money applied in this run's shop so far (capped by the budget). */
  shopSpent: number;
  /** Consumables stocked for battle (checked-out cart entries not yet used). */
  inventory: ShopInventoryEntry[];
  /** The running battle session's id, if any. */
  battleId: string | null;
  battlesWon: number;
  startedAt: number;
}

export const isChallengeId = (v: unknown): v is string =>
  typeof v === 'string' && CHALLENGES.some((c) => c.id === v);

/** Starts a fresh run. Any previous run of the same user must have been cleared by the caller. */
export function newRun(userId: string, challengeId: string, difficulty: GauntletDifficulty, team: TeamSet, seed: number): GauntletRun {
  const opponents = getChallenge(challengeId)!.opponents.length;
  return {
    id: `${userId}:${challengeId}:${seed.toString(36)}`,
    userId, challengeId, difficulty,
    format: 'singles',
    rules: NO_RULES,
    team, seed,
    index: 0, carry: freshCarry(team), restore: null,
    budget: runBudget(difficulty, opponents),
    shopSpent: 0, inventory: [], battleId: null, battlesWon: 0,
    startedAt: Date.now(),
  };
}

/** The opponent the run currently faces. */
export function opponentOf(run: GauntletRun) {
  const ch = getChallenge(run.challengeId)!;
  return ch.opponents[Math.min(run.index, ch.opponents.length - 1)];
}

/** Builds a fresh carry from nothing (all members start full). */
export const freshCarry = (team: TeamSet): CarrySquad => team.members.map(() => null);

/** True when `order` is a valid reorder permutation for a team of `size` members:
 *  every old index 0..size-1 appears exactly once (no duplicates, none missing). */
export function isReorderOrder(order: unknown, size: number): order is number[] {
  return Array.isArray(order) && order.length === size
    && new Set(order).size === size
    && order.every((i) => Number.isInteger(i) && i >= 0 && i < size);
}

/** Applies a validated reorder permutation to the run, mutating it. The members and the
 *  carried state are permuted TOGETHER (the same `order` indexes both arrays), so each
 *  creature's HP/PP/status/fainted moves with it — slot data never shifts under a creature. */
export function reorderRun(run: GauntletRun, order: number[]) {
  if (!isReorderOrder(order, run.team.members.length)) {
    throw new Error('not a valid team order');
  }
  run.team = { ...run.team, members: order.map((i) => run.team.members[i]) };
  run.carry = order.map((i) => run.carry[i] ?? null);
}

/** Applies the difficulty's restore rule to the run's carried state; mutates the run. */
export function restoreRun(run: GauntletRun) {
  const { carry, summary } = applyRestoreRule(DEX, run.team, run.carry, run.difficulty);
  run.carry = carry;
  run.restore = summary;
}

/** The player's own team snapshot for the client: HP, PP, status, fainted. Never leaks opponents. */
export function teamView(run: GauntletRun): GauntletMemberView[] {
  return run.team.members.map((m, i) => {
    const carried: CreatureCarryOver = run.carry[i] ?? {};
    const maxHp = memberMaxHp(DEX, m);
    const fainted = carried.fainted === true;
    const hp = fainted ? 0 : Math.max(0, Math.min(maxHp, carried.hp ?? maxHp));
    return {
      species: m.species,
      name: DEX.species[m.species].name,
      moves: m.moves,
      hp,
      maxHp,
      pp: m.moves.map((mv, j) => {
        const max = DEX.moves[mv].pp;
        const pp = carried.pp?.[j];
        return Math.max(0, Math.min(max, pp ?? max));
      }),
      fainted,
      status: (fainted ? null : carried.status ?? null) as StatusName | null,
    };
  });
}

/** The ladder preview: public challenge data only. */
export function opponentsView(run: GauntletRun): GauntletOpponentView[] {
  const ch = getChallenge(run.challengeId)!;
  return ch.opponents.map((o) => ({
    name: o.name,
    title: o.title,
    species: o.team.members.map((m) => m.species),
    champion: !!o.champion,
  }));
}

/** The between-battles shop state, or null when this run has none (Easy, before the first
 *  battle is won — nothing to fix on a fresh team — or the run is finished). */
export function shopViewOf(run: GauntletRun): ShopView | null {
  if (!run.budget) return null;
  if (!run.restore) return null; // shop phase opens after the first won battle
  if (run.index >= getChallenge(run.challengeId)!.opponents.length) return null; // nothing left to prepare for
  return { cap: run.budget, spent: run.shopSpent, inventory: run.inventory };
}

export function viewOf(run: GauntletRun, shop: ShopView | null = null): GauntletView {
  const ch = getChallenge(run.challengeId)!;
  return {
    challengeId: run.challengeId,
    challengeName: ch.name,
    difficulty: run.difficulty,
    index: run.index,
    opponents: opponentsView(run),
    restore: run.restore,
    team: teamView(run),
    battleId: run.battleId,
    battlesWon: run.battlesWon,
    shop,
    inventory: run.inventory,
  };
}

/** The seed of the battle against the current opponent (stable: same run seed → same battle seed). */
export function battleSeed(run: GauntletRun): number {
  return deriveSeed(run.seed, run.index);
}
