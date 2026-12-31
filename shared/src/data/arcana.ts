// Custom mechanic "Arcana": original moves, one ability and one creature, all behind the
// TeamRules.arcanaMechanics rule (default off). See the header of ./custom.ts.
//
// The gate is the DEX itself: none of this content is in the base dex (DEX), so with the rule
// off nothing can reach it — bot/counterpick draws, Metronome, validation and battles see the
// exact same data as before. With the rule on, callers use `withArcana(dex)` (server session,
// bot builders, validateTeam), which APPENDS: new moves, the new species, extra learnset
// entries and abilities on existing species. The engine hooks key on the data these entries
// carry (move.debt / imprint / duet / shellMove, species.shells, the 'kintsugi' ability).
import type { AbilityDef } from './abilities';
import type { BattleCreature, Dex, MoveData, Species, StatName, TypeName } from '../types';

export const DEBT_FRACTION = { short: 0.45, long: 0.6 } as const;
/** End-of-turn countdown: turns after the debt move's turn at whose end the debt is paid. */
export const DEBT_DELAY = { short: 1, long: 2 } as const;

export interface Shell {
  name: string;
  /** The second type while wearing the shell (the first stays Bug). */
  type: TypeName;
  stat: StatName;
  bonus: number;
}
/** Cycle order on every switch-out; a creature starts on index 0. */
export const SHELLS: Shell[] = [
  { name: 'Stone', type: 'Rock', stat: 'def', bonus: 30 },
  { name: 'Silk', type: 'Fairy', stat: 'spe', bonus: 30 },
  { name: 'Flame', type: 'Fire', stat: 'spa', bonus: 30 },
];
export const nextShell = (i: number) => (i + 1) % SHELLS.length;

const move = (m: Omit<MoveData, 'priority' | 'target' | 'accuracy' | 'custom'>): MoveData => ({
  accuracy: 100, priority: 0, target: 'opponent', custom: true, ...m,
});
const debtText = (kind: 'short' | 'long') =>
  `CUSTOM: borrows power. The user pays ${Math.round(DEBT_FRACTION[kind] * 100)}% of the damage dealt at the end of ${kind === 'short' ? 'the next turn' : 'the second turn after'}. A knockout on a later turn cancels the debt; switching out collects it at once. No debt move can be used while one is owed.`;

export const ARCANA_MOVES: Record<string, MoveData> = Object.fromEntries([
  move({ id: 'borrowed-flame', name: 'Borrowed Flame', type: 'Fire', category: 'special', power: 135, pp: 5, debt: 'short', description: debtText('short') }),
  move({ id: 'overdraft', name: 'Overdraft', type: 'Dark', category: 'physical', power: 135, pp: 5, debt: 'long', flags: ['contact'], description: debtText('long') }),
  move({ id: 'mirror-fang', name: 'Mirror Fang', type: 'Normal', category: 'physical', power: 80, pp: 10, imprint: true, flags: ['contact', 'bite'], description: "CUSTOM: after dealing damage the move takes the target's primary type until its next hit. Resets on switching out." }),
  move({ id: 'mirror-pulse', name: 'Mirror Pulse', type: 'Normal', category: 'special', power: 80, pp: 10, imprint: true, flags: ['pulse'], description: "CUSTOM: after dealing damage the move takes the target's primary type until its next hit. Resets on switching out." }),
  move({ id: 'shell-burst', name: 'Shell Burst', type: 'Bug', category: 'special', power: 70, pp: 15, shellMove: true, description: "CUSTOM: takes the second type of the user's current shell (Rock, Fairy or Fire)." }),
  move({ id: 'downbeat', name: 'Downbeat', type: 'Normal', category: 'physical', power: 60, pp: 15, duet: 'downbeat', flags: ['sound'], description: "CUSTOM duet: if the partner already landed a duet move this turn, lowers the target's Speed by 1." }),
  move({ id: 'upbeat', name: 'Upbeat', type: 'Electric', category: 'special', power: 70, pp: 15, duet: 'upbeat', flags: ['sound'], description: 'CUSTOM duet: if the partner already landed a duet move this turn, +50% power.' }),
  move({ id: 'harmony', name: 'Harmony', type: 'Fairy', category: 'special', power: 65, pp: 10, duet: 'harmony', flags: ['sound'], description: 'CUSTOM duet: if the partner already landed a duet move this turn, both allies recover 1/8 of their max HP.' }),
  move({ id: 'crescendo', name: 'Crescendo', type: 'Fire', category: 'special', power: 60, pp: 10, duet: 'crescendo', flags: ['sound'], description: 'CUSTOM duet: if the partner already landed a duet move this turn, +50% power and it hits both foes.' }),
].map((m) => [m.id, m]));

export const ARCANA_ABILITIES: Record<string, AbilityDef> = {
  kintsugi: {
    id: 'kintsugi',
    name: 'Kintsugi',
    description: 'CUSTOM: once per battle, when a move drops the holder below half HP and it survives, Defense (physical move) or Sp. Def (special move) rises by 2.',
  },
};

const MOLTARA_LEARNSET = [
  'shell-burst', 'bug-bite', 'bug-buzz', 'x-scissor', 'u-turn', 'rock-slide', 'stone-edge', 'power-gem',
  'flamethrower', 'fire-blast', 'moonblast', 'dazzling-gleam', 'protect', 'stealth-rock', 'quiver-dance',
  'string-shot', 'substitute', 'rest',
];

export const ARCANA_SPECIES: Record<string, Species> = {
  moltara: {
    id: 'moltara',
    name: 'Moltara',
    types: ['Bug', 'Rock'],
    baseStats: { hp: 75, atk: 70, def: 70, spa: 70, spd: 70, spe: 65 },
    learnset: MOLTARA_LEARNSET,
    abilities: ['shed-skin', 'swarm'],
    weight: 45,
    description: 'CUSTOM: Molting Pokémon. Grows a new shell every time it leaves the field: Stone (Bug/Rock, +30 Defense), then Silk (Bug/Fairy, +30 Speed), then Flame (Bug/Fire, +30 Sp. Atk). It starts in Stone.',
    shells: true,
    custom: true,
  },
};

const DUET_MOVES = ['downbeat', 'upbeat', 'harmony', 'crescendo'];
const DEBT_MOVES = ['borrowed-flame', 'overdraft'];
const MIRROR_MOVES = ['mirror-fang', 'mirror-pulse'];

/** Appended to existing species (never replacing anything). Ids missing from a dex are skipped. */
export const ARCANA_ADDITIONS: Record<string, { moves?: string[]; abilities?: string[] }> = {
  magmortar: { moves: DEBT_MOVES },
  houndoom: { moves: DEBT_MOVES },
  smeargle: { moves: MIRROR_MOVES },
  kecleon: { moves: MIRROR_MOVES },
  polteageist: { abilities: ['kintsugi'] },
  claydol: { abilities: ['kintsugi'] },
  runerigus: { abilities: ['kintsugi'] },
  plusle: { moves: DUET_MOVES },
  minun: { moves: DUET_MOVES },
  volbeat: { moves: DUET_MOVES },
  illumise: { moves: DUET_MOVES },
  chatot: { moves: DUET_MOVES },
};

const extended = new WeakMap<Dex, Dex>();
const isExtended = new WeakSet<Dex>();

/** The dex with the Arcana content appended. Pure (the input is untouched), cached, idempotent. */
export function withArcana(dex: Dex): Dex {
  if (isExtended.has(dex)) return dex;
  let out = extended.get(dex);
  if (out) return out;
  const moves = { ...dex.moves, ...ARCANA_MOVES };
  const species: Record<string, Species> = { ...dex.species };
  for (const [id, add] of Object.entries(ARCANA_ADDITIONS)) {
    const s = species[id];
    if (!s) continue;
    species[id] = {
      ...s,
      learnset: [...s.learnset, ...(add.moves ?? []).filter((m) => !s.learnset.includes(m))],
      abilities: [...s.abilities, ...(add.abilities ?? []).filter((a) => !s.abilities.includes(a))],
    };
  }
  for (const [id, s] of Object.entries(ARCANA_SPECIES)) species[id] = { ...s, learnset: s.learnset.filter((m) => moves[m]) };
  out = { species, moves, items: dex.items };
  extended.set(dex, out);
  isExtended.add(out);
  return out;
}

/** The type a move currently has in this creature's hands (imprint and shell moves change it). */
export function arcanaMoveType(c: Pick<BattleCreature, 'imprint' | 'shell' | 'types'>, m: MoveData): TypeName {
  if (m.imprint) return c.imprint?.[m.id] ?? m.type;
  if (m.shellMove) return (c.shell !== undefined ? SHELLS[c.shell]!.type : c.types[1]) ?? m.type;
  return m.type;
}
