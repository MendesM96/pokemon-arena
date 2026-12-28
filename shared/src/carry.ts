// Between-battle state rules for gauntlet runs (Elite-Four style ladders). Pure and shared by
// server (which applies the rule) and client (which describes it in plain words).
import { LEVEL, calcStats } from './stats';
import type { CarrySquad, Dex, TeamMemberSet, TeamSet } from './types';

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
