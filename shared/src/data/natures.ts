import type { StatName } from '../types';

/** A battle nature: one non-HP stat raised 10%, another lowered 10% (undefined = neutral). */
export interface NatureData {
  id: string;
  name: string;
  up?: StatName;
  down?: StatName;
}

/** The 25 official natures. HP is never affected. */
export const NATURES: Record<string, NatureData> = {
  hardy: { id: 'hardy', name: 'Hardy' },
  lonely: { id: 'lonely', name: 'Lonely', up: 'atk', down: 'def' },
  brave: { id: 'brave', name: 'Brave', up: 'atk', down: 'spe' },
  adamant: { id: 'adamant', name: 'Adamant', up: 'atk', down: 'spa' },
  naughty: { id: 'naughty', name: 'Naughty', up: 'atk', down: 'spd' },
  bold: { id: 'bold', name: 'Bold', up: 'def', down: 'atk' },
  docile: { id: 'docile', name: 'Docile' },
  relaxed: { id: 'relaxed', name: 'Relaxed', up: 'def', down: 'spe' },
  impish: { id: 'impish', name: 'Impish', up: 'def', down: 'spa' },
  lax: { id: 'lax', name: 'Lax', up: 'def', down: 'spd' },
  timid: { id: 'timid', name: 'Timid', up: 'spe', down: 'atk' },
  hasty: { id: 'hasty', name: 'Hasty', up: 'spe', down: 'def' },
  serious: { id: 'serious', name: 'Serious' },
  jolly: { id: 'jolly', name: 'Jolly', up: 'spe', down: 'spa' },
  naive: { id: 'naive', name: 'Naive', up: 'spe', down: 'spd' },
  modest: { id: 'modest', name: 'Modest', up: 'spa', down: 'atk' },
  mild: { id: 'mild', name: 'Mild', up: 'spa', down: 'def' },
  quiet: { id: 'quiet', name: 'Quiet', up: 'spa', down: 'spe' },
  bashful: { id: 'bashful', name: 'Bashful' },
  rash: { id: 'rash', name: 'Rash', up: 'spa', down: 'spd' },
  calm: { id: 'calm', name: 'Calm', up: 'spd', down: 'atk' },
  gentle: { id: 'gentle', name: 'Gentle', up: 'spd', down: 'def' },
  sassy: { id: 'sassy', name: 'Sassy', up: 'spd', down: 'spe' },
  careful: { id: 'careful', name: 'Careful', up: 'spd', down: 'spa' },
  quirky: { id: 'quirky', name: 'Quirky' },
};

export const NATURE_LIST: NatureData[] = Object.values(NATURES);

const STAT_ABBR: Record<Exclude<StatName, 'hp'>, string> = { atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };

/** 'Adamant (+Atk / −SpA)' summary used by the editor, team cards and the battle screen. */
export function natureLabel(id: string | undefined): string {
  const n = id ? NATURES[id] : undefined;
  if (!n) return 'Neutral';
  if (!n.up || !n.down) return n.name;
  return `${n.name} (+${STAT_ABBR[n.up as Exclude<StatName, 'hp'>]} / −${STAT_ABBR[n.down as Exclude<StatName, 'hp'>]})`;
}

/** Short pill text ('Adamant') for the team view; callers show the detail as a title. */
export function natureShort(id: string | undefined): string {
  return (id ? NATURES[id]?.name : undefined) ?? 'Neutral';
}
