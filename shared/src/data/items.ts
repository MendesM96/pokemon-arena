// Real Pokémon held items (names and effects as in the current games), replacing the original
// ones. Only items the battle engine can express exactly are included; other real items
// (Rocky Helmet, Lum Berry, Focus Band, Black Sludge, Expert Belt, Wide Lens, Leppa Berry, ...)
// have no engine equivalent yet. The engine's original placeholder items live on in
// shared/test/fixtures.ts for the engine tests.
import type { ItemData, TypeName } from '../types';

// The 18 type boosters: <type> moves have 1.2x power (modern games' boosting items).
const BOOSTERS: [TypeName, string, string][] = [
  ['Normal', 'silk-scarf', 'Silk Scarf'],
  ['Fire', 'charcoal', 'Charcoal'],
  ['Water', 'mystic-water', 'Mystic Water'],
  ['Electric', 'magnet', 'Magnet'],
  ['Grass', 'miracle-seed', 'Miracle Seed'],
  ['Ice', 'never-melt-ice', 'Never-Melt Ice'],
  ['Fighting', 'black-belt', 'Black Belt'],
  ['Poison', 'poison-barb', 'Poison Barb'],
  ['Ground', 'soft-sand', 'Soft Sand'],
  ['Flying', 'sharp-beak', 'Sharp Beak'],
  ['Psychic', 'twisted-spoon', 'Twisted Spoon'],
  ['Bug', 'silver-powder', 'Silver Powder'],
  ['Rock', 'hard-stone', 'Hard Stone'],
  ['Ghost', 'spell-tag', 'Spell Tag'],
  ['Dragon', 'dragon-fang', 'Dragon Fang'],
  ['Dark', 'black-glasses', 'Black Glasses'],
  ['Steel', 'metal-coat', 'Metal Coat'],
  ['Fairy', 'pixie-plate', 'Pixie Plate'],
];

const list: ItemData[] = [
  { id: 'leftovers', name: 'Leftovers', description: 'Restores 1/16 of max HP at the end of every turn.', effect: { kind: 'residualHeal', fraction: 1 / 16 } },
  { id: 'choice-band', name: 'Choice Band', description: 'Attack x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceAtk', multiplier: 1.5 } },
  { id: 'choice-specs', name: 'Choice Specs', description: 'Sp. Attack x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceSpa', multiplier: 1.5 } },
  { id: 'choice-scarf', name: 'Choice Scarf', description: 'Speed x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceSpe', multiplier: 1.5 } },
  { id: 'life-orb', name: 'Life Orb', description: 'Damaging moves deal 1.3x damage, but the holder loses 1/10 of its max HP each time.', effect: { kind: 'powerRecoil', multiplier: 1.3, recoil: 0.1 } },
  { id: 'focus-sash', name: 'Focus Sash', description: 'If the holder is at full HP, it survives one knockout hit with 1 HP. Single use.', effect: { kind: 'focusSurvive' } },
  { id: 'sitrus-berry', name: 'Sitrus Berry', description: 'Restores 1/4 of max HP once when the holder drops below half HP.', effect: { kind: 'pinchHeal', fraction: 0.25 } },
  { id: 'assault-vest', name: 'Assault Vest', description: 'Sp. Defense x1.5, but the holder cannot use status moves.', effect: { kind: 'assaultVest' } },
  ...BOOSTERS.map(([type, id, name]): ItemData => ({
    id,
    name,
    description: `${type} moves have 1.2x power.`,
    effect: { kind: 'typeBoost', type, multiplier: 1.2 },
  })),
];

export const ITEMS: Record<string, ItemData> = Object.fromEntries(list.map((i) => [i.id, i]));
