import { NATURES } from './data/natures';
import type { BaseStats, StatName } from './types';

export const LEVEL = 50;
export const IV = 31;

/** Level-50 stats with max IVs and no EVs; a nature applies its +10% / −10% to the non-HP stats. */
export function calcStats(base: BaseStats, level = LEVEL, nature?: string): Record<StatName, number> {
  const n = nature ? NATURES[nature] : undefined;
  const other = (b: number, stat: StatName) => {
    const v = Math.floor(((2 * b + IV) * level) / 100) + 5;
    return n?.up === stat ? Math.floor(v * 1.1) : n?.down === stat ? Math.floor(v * 0.9) : v;
  };
  const stats = {
    hp: Math.floor(((2 * base.hp + IV) * level) / 100) + level + 10,
    atk: other(base.atk, 'atk'),
    def: other(base.def, 'def'),
    spa: other(base.spa, 'spa'),
    spd: other(base.spd, 'spd'),
    spe: other(base.spe, 'spe'),
  };
  // Shedinja keeps its signature 1 max HP.
  if (base.hp === 1) stats.hp = 1;
  return stats;
}

/** Multiplier for atk/def/spa/spd/spe stages (-6..+6). */
export function stageMultiplier(stage: number): number {
  return stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
}

/** Multiplier for accuracy/evasion stages (-6..+6). */
export function accuracyStageMultiplier(stage: number): number {
  return stage >= 0 ? (3 + stage) / 3 : 3 / (3 - stage);
}

export function clampStage(stage: number): number {
  return Math.max(-6, Math.min(6, stage));
}
