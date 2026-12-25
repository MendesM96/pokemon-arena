// All held items are original to Creature Arena.
import type { ItemData } from '../types';

const list: ItemData[] = [
  { id: 'moss_cloak', name: 'Moss Cloak', description: 'Restores 1/16 of max HP at the end of every turn.', effect: { kind: 'residualHeal', fraction: 1 / 16 } },
  { id: 'iron_gauntlet', name: 'Iron Gauntlet', description: 'Attack x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceAtk', multiplier: 1.5 } },
  { id: 'overdrive_core', name: 'Overdrive Core', description: 'Damaging moves deal 1.3x damage, but the holder loses 1/10 of its max HP each time.', effect: { kind: 'powerRecoil', multiplier: 1.3, recoil: 0.1 } },
  { id: 'last_stand_pin', name: 'Last Stand Pin', description: 'If the holder is at full HP, it survives one knockout hit with 1 HP. Single use.', effect: { kind: 'focusSurvive' } },
  { id: 'mender_berry', name: 'Mender Berry', description: 'Restores 1/4 of max HP once when the holder drops below half HP.', effect: { kind: 'pinchHeal', fraction: 0.25 } },
  { id: 'ember_coal', name: 'Ember Coal', description: 'Fire moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Fire', multiplier: 1.2 } },
  { id: 'tide_pearl', name: 'Tide Pearl', description: 'Water moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Water', multiplier: 1.2 } },
  { id: 'volt_coil', name: 'Volt Coil', description: 'Electric moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Electric', multiplier: 1.2 } },
  { id: 'thorn_seed', name: 'Thorn Seed', description: 'Grass moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Grass', multiplier: 1.2 } },
  { id: 'rime_crystal', name: 'Rime Crystal', description: 'Ice moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Ice', multiplier: 1.2 } },
  { id: 'drake_scale', name: 'Drake Scale', description: 'Dragon moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Dragon', multiplier: 1.2 } },
  { id: 'shade_lantern', name: 'Shade Lantern', description: 'Ghost moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Ghost', multiplier: 1.2 } },
  { id: 'brawler_wrap', name: 'Brawler Wrap', description: 'Fighting moves have 1.2x power.', effect: { kind: 'typeBoost', type: 'Fighting', multiplier: 1.2 } },
];

export const ITEMS: Record<string, ItemData> = Object.fromEntries(list.map((i) => [i.id, i]));
