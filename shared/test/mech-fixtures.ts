import { applyTurn, createBattle, type EngineOptions } from '../src/engine';
import type { BattleEvent, BattleState, Dex, Format, MoveData, SideChoice, SlotChoice, TeamSet } from '../src/types';
import { DEX } from '../src/data';
import { dex as baseDex } from './fixtures';

// ---- fixtures: a tiny dex plus the mechanic moves under test
const base = (m: Partial<MoveData> & { id: string }): MoveData => ({
  name: m.id, type: 'Normal', category: 'physical', power: 40, accuracy: 100, pp: 20, priority: 0, target: 'opponent', ...m,
});
// The real rampage moves (Outrage, Thrash, Petal Dance, Raging Fury) so the mechanic tests can
// exercise the actual dex data alongside the synthetic 'rampager'.
const realRampage: MoveData[] = ['outrage', 'thrash', 'petal-dance', 'raging-fury'].map((id) => DEX.moves[id]!);
const extra: MoveData[] = [
  ...realRampage,
  base({ id: 'hit', flags: ['contact'] }),
  base({ id: 'idle', category: 'status', power: 0, target: 'self' }),
  base({ id: 'hit-fast', priority: 1 }),
  base({ id: 'flincher', flinchChance: 100 }),
  base({ id: 'confuser', confuseChance: 100 }),
  base({ id: 'boostconfuse', confuseIfBoosted: true }),
  base({ id: 'rampager', rampage: true, power: 120 }),
  base({ id: 'swag', category: 'status', power: 0, special: 'swagger' }),
  base({ id: 'bell', category: 'status', power: 0, target: 'userAndAllies', special: 'heal-bell' }),
  base({ id: 'mediumacc', accuracy: 60 }),
  base({ id: 'confuse-status', category: 'status', power: 0, confuseChance: 100 }),
  base({ id: 'toxic', category: 'status', power: 0, status: 'poison', toxic: true }),
  base({ id: 'binder', trap: true, power: 20 }),
  base({ id: 'roar', category: 'status', power: 0, forceSwitch: true, accuracy: 100 }),
  base({ id: 'taunt', category: 'status', power: 0, taunt: true }),
  base({ id: 'encore', category: 'status', power: 0, encore: true }),
  base({ id: 'disable', category: 'status', power: 0, disable: true }),
  base({ id: 'torment', category: 'status', power: 0, torment: true }),
  base({ id: 'leech', category: 'status', power: 0, leechSeed: true, type: 'Grass' }),
  base({ id: 'endure', category: 'status', power: 0, protectKind: 'endure', target: 'self', priority: 4 }),
  base({ id: 'bond', category: 'status', power: 0, destinyBond: true, target: 'self' }),
  base({ id: 'perish', category: 'status', power: 0, perishSong: true, target: 'self' }),
  base({ id: 'counter', counter: 'physical', priority: -5, power: 1 }),
  base({ id: 'mirror', counter: 'special', priority: -5, power: 1, category: 'special' }),
  base({ id: 'multi', multiHit: [3, 3], power: 20 }),
  base({ id: 'multi25', multiHit: [2, 5], power: 20 }),
  base({ id: 'triple', multiHit: [3, 3], escalating: true, power: 10 }),
  base({ id: 'rocks', category: 'status', power: 0, target: 'foeSide', hazard: 'stealthRock', type: 'Rock' }),
  base({ id: 'spikes', category: 'status', power: 0, target: 'foeSide', hazard: 'spikes', type: 'Ground' }),
  base({ id: 'tspikes', category: 'status', power: 0, target: 'foeSide', hazard: 'toxicSpikes', type: 'Poison' }),
  base({ id: 'web', category: 'status', power: 0, target: 'foeSide', hazard: 'stickyWeb', type: 'Bug' }),
  base({ id: 'spin', rapidSpin: true }),
  base({ id: 'seismic', damageRule: 'level', power: 1, type: 'Fighting' }),
  base({ id: 'dragonrage', damageRule: 'fixed', fixedDamage: 40, power: 1 }),
  base({ id: 'superfang', damageRule: 'halfHp', power: 1 }),
  base({ id: 'ohko', damageRule: 'ohko', power: 1, accuracy: 30 }),
  base({ id: 'endeavor', damageRule: 'endeavor', power: 1 }),
  base({ id: 'facade', powerRule: 'facade', power: 70 }),
  base({ id: 'hex', powerRule: 'hex', power: 65, type: 'Ghost', category: 'special' }),
  base({ id: 'flail', powerRule: 'flail', power: 1 }),
  base({ id: 'knockoff', powerRule: 'knockOff', power: 65, type: 'Dark' }),
  base({ id: 'heavy', weightPower: 'heavySlam', power: 1 }),
  base({ id: 'lowkick', weightPower: 'lowKick', power: 1 }),
  base({ id: 'reflect', category: 'status', power: 0, target: 'userSide', field: 'reflect', type: 'Psychic' }),
  base({ id: 'lscreen', category: 'status', power: 0, target: 'userSide', field: 'lightScreen', type: 'Psychic' }),
  base({ id: 'veil', category: 'status', power: 0, target: 'userSide', field: 'auroraVeil', type: 'Ice' }),
  base({ id: 'hail', category: 'status', power: 0, target: 'field', weather: 'frostfall', type: 'Ice' }),
  base({ id: 'safeguard', category: 'status', power: 0, target: 'userSide', field: 'safeguard', type: 'Normal' }),
  base({ id: 'tailwind', category: 'status', power: 0, target: 'userSide', field: 'tailwind', type: 'Flying' }),
  base({ id: 'troom', category: 'status', power: 0, target: 'field', field: 'trickRoom', type: 'Psychic', priority: -7 }),
  base({ id: 'eterrain', category: 'status', power: 0, target: 'field', field: 'electricTerrain', type: 'Electric' }),
  base({ id: 'gterrain', category: 'status', power: 0, target: 'field', field: 'grassyTerrain', type: 'Grass' }),
  base({ id: 'mterrain', category: 'status', power: 0, target: 'field', field: 'mistyTerrain', type: 'Fairy' }),
  base({ id: 'sleeper', category: 'status', power: 0, status: 'sleep', accuracy: true }),
  base({ id: 'zap', type: 'Electric', category: 'special', power: 80 }),
  base({ id: 'spec', category: 'special', power: 60 }),
  base({ id: 'uturn', pivot: 'uTurn', type: 'Bug' }),
  // Pivot variants mirroring the real dex: a recoil pivot (no real pivot move has recoil, but the
  // faint-after-the-move rule is shared), a contact pivot for Rough Skin, plus Flip Turn and
  // Teleport as they exist in shared/src/data/moves.ts (both pivot: 'uTurn').
  base({ id: 'uturn-recoil', pivot: 'uTurn', type: 'Bug', recoil: 0.5 }),
  base({ id: 'uturn-contact', pivot: 'uTurn', type: 'Bug', flags: ['contact'] }),
  base({ id: 'flipturn', pivot: 'uTurn', type: 'Water', category: 'physical', power: 60 }),
  base({ id: 'teleport', pivot: 'uTurn', category: 'status', power: 0, accuracy: true, target: 'self', priority: -6, type: 'Psychic' }),
  base({ id: 'volts', pivot: 'uTurn', type: 'Electric', category: 'special', power: 60 }),
  base({ id: 'batonpass', category: 'status', power: 0, target: 'self', pivot: 'batonPass' }),
  base({ id: 'partingshot', category: 'status', power: 0, target: 'opponent', boosts: { atk: -1, spa: -1 }, pivot: 'partingShot', flags: ['sound', 'reflectable'] }),
  base({ id: 'sharpen', category: 'status', power: 0, target: 'self', selfBoosts: { atk: 2 } }),
  base({ id: 'sub', category: 'status', power: 0, target: 'self', special: 'substitute' }),
  base({ id: 'bellydrum', category: 'status', power: 0, target: 'self', special: 'belly-drum' }),
  base({ id: 'haze', category: 'status', power: 0, target: 'field', special: 'haze' }),
  base({ id: 'rest2', category: 'status', power: 0, target: 'self', special: 'rest' }),
  base({ id: 'wish', category: 'status', power: 0, target: 'self', special: 'wish' }),
  base({ id: 'roost', category: 'status', power: 0, target: 'self', special: 'roost' }),
  base({ id: 'yawn', category: 'status', power: 0, special: 'yawn' }),
  base({ id: 'curse', category: 'status', power: 0, special: 'curse', type: 'Ghost' }),
  base({ id: 'painsplit', category: 'status', power: 0, special: 'pain-split' }),
  base({ id: 'metronome', category: 'status', power: 0, target: 'self', special: 'metronome' }),
  base({ id: 'soak', category: 'status', power: 0, special: 'soak', type: 'Water' }),
  base({ id: 'meanlook', category: 'status', power: 0, special: 'mean-look' }),
  base({ id: 'trick', category: 'status', power: 0, special: 'trick' }),
  base({ id: 'spikyshield', category: 'status', power: 0, target: 'self', protect: true, protectKind: 'spiky', priority: 4 }),
  base({ id: 'kingshield', category: 'status', power: 0, target: 'self', protect: true, protectKind: 'king', priority: 4 }),
  base({ id: 'wideguard', category: 'status', power: 0, target: 'self', protectKind: 'wide', priority: 3 }),
  base({ id: 'quickguard', category: 'status', power: 0, target: 'self', protectKind: 'quick', priority: 3 }),
  base({ id: 'spread', target: 'allOpponents', power: 60 }),
  base({ id: 'followme', category: 'status', power: 0, target: 'self', special: 'follow-me', priority: 2 }),
  base({ id: 'helpinghand', category: 'status', power: 0, target: 'ally', special: 'helping-hand', priority: 5 }),
  base({ id: 'futuresight', category: 'special', power: 80, type: 'Psychic', special: 'future-sight' }),
  base({ id: 'bide', category: 'physical', power: 1, target: 'self', special: 'bide', priority: 1 }),
  base({ id: 'wake', powerRule: 'wakeUpSlap', power: 70 }),
  base({ id: 'thief', special: 'thief', power: 60, type: 'Dark' }),
  base({ id: 'brick', special: 'break-screens', power: 75, type: 'Fighting' }),
];
export const dex: Dex = {
  ...baseDex,
  moves: { ...baseDex.moves, ...Object.fromEntries(extra.map((m) => [m.id, m])) },
  items: {
    ...baseDex.items,
    'covert-cloak': DEX.items['covert-cloak'],
    'sticky-hold': { id: 'sticky-hold', name: 'x', description: '', effect: { kind: 'residualHeal', fraction: 0 } },
  },
};

export const M = (move: number, target?: number | 'ally'): SlotChoice => ({ type: 'move', move, target });
export const S = (to: number): SlotChoice => ({ type: 'switch', to });
export const P: SlotChoice = { type: 'pass' };
export const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true };

export function mk(species: string, moves: string[], item = 'none') {
  return { species, moves, item };
}
export function setup(format: Format, a: TeamSet, b: TeamSet, seed = 5) {
  return createBattle(dex, format, [a, b], ['A', 'B'], seed).state;
}
export function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(s, dex, [c0, c1], opts);
}
export const of = <T extends BattleEvent['t']>(ev: BattleEvent[], t: T) => ev.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
export const act = (s: BattleState, side: 0 | 1, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
export const info = (ev: BattleEvent[]) => of(ev, 'info').map((e) => e.msg);
export const FILL = ['hit', 'hit', 'hit', 'hit'];

