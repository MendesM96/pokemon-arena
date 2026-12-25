import type { BaseStats, StatName } from './types';

export const LEVEL = 50;
export const IV = 31;

/** Level-50 stats with max IVs, no EVs and a neutral nature. */
export function calcStats(base: BaseStats, level = LEVEL): Record<StatName, number> {
  const other = (b: number) => Math.floor(((2 * b + IV) * level) / 100) + 5;
  return {
    hp: Math.floor(((2 * base.hp + IV) * level) / 100) + level + 10,
    atk: other(base.atk),
    def: other(base.def),
    spa: other(base.spa),
    spd: other(base.spd),
    spe: other(base.spe),
  };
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
