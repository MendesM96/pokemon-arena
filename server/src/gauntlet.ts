// Gauntlet runs (Elite-Four style ladders) for the hub. One run per user, kept in server memory:
// a server restart abandons an in-progress run (documented caveat; the player's team survives in
// their saved teams, so they can just start again).
import {
  applyRestoreRule, deriveSeed, getChallenge, memberMaxHp,
  CHALLENGES, COOP_BOT_LEVEL, DEX, dexFor, NO_RULES, runBudget,
  type CarrySquad, type CreatureCarryOver, type GauntletDifficulty, type GauntletMemberView,
  type GauntletOpponentView, type GauntletView, type ShopInventoryEntry, type ShopView, type StatusName, type TeamRules, type TeamSet,
} from '@arena/shared';
import type { SessionSeat } from './session';

/** One human seat of a co-op run's player side (which user picks which active slot, and the
 *  team indices of their own creatures — switching may only pull from their own squad). */
export interface GauntletSeat {
  userId: string;
  username: string;
  /** The active slots this user picks for (duo: one each; solo: both). */
  slots: number[];
  /** The run-team indices of this user's creatures (duo; absent solo — the single seat owns all). */
  squad?: number[];
}

export interface GauntletRun {
  id: string;
  userId: string;
  challengeId: string;
  difficulty: GauntletDifficulty;
  /** 'doubles' for the co-op gauntlet (both sides field 2 of their 6); singles otherwise. */
  format: 'singles' | 'doubles';
  rules: TeamRules;
  /** The player's team, locked at gauntlet start. A co-op duo run stores the two squads
   *  MERGED in seat-major order: members 0/2/4 belong to seat 0's user, 1/3/5 to seat 1's. */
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
  /** Co-op run only: every participant userId. The run object is stored under each
   *  participant's key in the hub's gauntlet map, so both users share one run. */
  coop?: string[];
  /** Co-op run only: the player side's seats (slot ownership + squads), fixed at run start. */
  seats?: GauntletSeat[];
  /** Co-op run only: battle-team index -> run-team index of the battle currently (or last)
   *  running; the extracted carry maps back through it. Cleared once applied. */
  battlePerm?: number[];
}

export const isChallengeId = (v: unknown): v is string =>
  typeof v === 'string' && CHALLENGES.some((c) => c.id === v);

/** Starts a fresh run. Any previous run of the same user must have been cleared by the caller. */
export function newRun(userId: string, challengeId: string, difficulty: GauntletDifficulty, team: TeamSet, seed: number): GauntletRun {
  const ch = getChallenge(challengeId)!;
  return {
    id: `${userId}:${challengeId}:${seed.toString(36)}`,
    userId, challengeId, difficulty,
    format: ch.format ?? 'singles',
    rules: NO_RULES,
    team, seed,
    index: 0, carry: freshCarry(team), restore: null,
    budget: runBudget(difficulty, ch.opponents.length),
    shopSpent: 0, inventory: [], battleId: null, battlesWon: 0,
    startedAt: Date.now(),
  };
}

/**
 * The battle-time player team of a co-op run: a healthy-first permutation of the run team.
 * Within EACH SEAT the members are ordered healthy first, then the seats are re-interleaved
 * (seat0 lead, seat1 lead, seat0 second, ...). The engine opens a doubles battle with the
 * first healthy members of the team (startRoomBattle's rule), so after battle-worn losses
 * each seat's own first healthy creature still opens ITS slot — seat k controls slot k.
 * The returned carry is aligned to the battle order, and `perm[battleIndex] = runIndex`
 * maps the battle's end state back onto the run team (see coopCarryBack).
 * Solo co-op runs are an identity permutation: one seat owns both slots and every member.
 */
export function coopBattleTeamOf(run: GauntletRun): {
  team: TeamSet; carry: CarrySquad; seats: SessionSeat[]; perm: number[];
} {
  const healthy = (i: number) => run.carry[i]?.fainted !== true;
  const duo = !!run.seats?.[0].squad;
  if (!duo) {
    return {
      team: { ...run.team },
      carry: run.carry.map((c) => c ?? null),
      seats: (run.seats ?? [{ userId: run.userId, username: run.team.name, slots: [0, 1] }]).map((s) => ({ ...s })),
      perm: [...run.team.members.keys()],
    };
  }
  const seatSquads = run.seats!.map((s) => s.squad!);
  const ordered = seatSquads.map((sq) => {
    const own = [...sq];
    return [...own.filter(healthy), ...own.filter((i) => !healthy(i))];
  });
  const perm: number[] = [];
  for (let k = 0; k < 3; k++) for (const sq of ordered) perm.push(sq[k]);
  const seats: SessionSeat[] = run.seats!.map((s, k) => ({
    userId: s.userId, username: s.username, slots: [...s.slots],
    squad: perm.flatMap((runIdx, battleIdx) => (ordered[k].includes(runIdx) ? [battleIdx] : [])),
  }));
  return {
    team: { name: run.team.name, members: perm.map((i) => run.team.members[i]) },
    carry: perm.map((i) => run.carry[i] ?? null),
    seats, perm,
  };
}

/** Maps the carry extracted from a co-op battle (aligned to the battle team) back onto the
 *  run team via that battle's permutation, and clears the stored mapping. */
export function coopCarryBack(carry: CarrySquad, perm: number[] | undefined): CarrySquad {
  if (!perm) return carry;
  const out: CarrySquad = runCarrySize(perm);
  perm.forEach((runIdx, battleIdx) => { out[runIdx] = carry[battleIdx] ?? null; });
  return out;
}
const runCarrySize = (perm: number[]): CarrySquad => Array.from({ length: perm.length }, () => null);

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

/** The dex a run's own team is read with. Co-op battles force custom mechanics on, so a co-op
 *  squad may hold custom creatures and moves that the base dex does not have. */
export function runDex(run: GauntletRun) {
  return run.coop ? dexFor(DEX, { ...run.rules, customMechanics: true }) : DEX;
}

/** Applies the difficulty's restore rule to the run's carried state; mutates the run. */
export function restoreRun(run: GauntletRun) {
  const { carry, summary } = applyRestoreRule(runDex(run), run.team, run.carry, run.difficulty);
  run.carry = carry;
  run.restore = summary;
}

/** The player's own team snapshot for the client: HP, PP, status, fainted. Never leaks opponents. */
export function teamView(run: GauntletRun): GauntletMemberView[] {
  const dex = runDex(run);
  return run.team.members.map((m, i) => {
    const carried: CreatureCarryOver = run.carry[i] ?? {};
    const maxHp = memberMaxHp(dex, m);
    const fainted = carried.fainted === true;
    const hp = fainted ? 0 : Math.max(0, Math.min(maxHp, carried.hp ?? maxHp));
    return {
      species: m.species,
      name: dex.species[m.species].name,
      moves: m.moves,
      hp,
      maxHp,
      pp: m.moves.map((mv, j) => {
        const max = dex.moves[mv].pp;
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
  return ch.opponents.map((o, i) => ({
    name: o.name,
    title: o.title,
    species: o.team.members.map((m) => m.species),
    champion: !!o.champion,
    // The co-op gauntlet's final boss is played by the qwen LLM brain: the run screen says so.
    ...(ch.coop && i === ch.opponents.length - 1 ? { brain: 'qwen' as const } : {}),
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
