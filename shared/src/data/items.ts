// Real Pokémon held items and berries (names and effects as in the current games). Every effect
// maps to an engine mechanic; each description states exactly WHEN the item triggers and whether
// it is consumed (one-time battle use). Deliberate simplifications are noted in the description:
// Sticky Barb's transfer keeps the 1/8 chip on the new holder, Toxic Orb inflicts regular poison,
// and Custap Berry acts as +1 priority. Species-specific items (Soul Dew, Deep Sea Tooth,
// Adamant/Lustrous/Griseous Orb, Eviolite), flinch items (King's Rock, Razor Fang) and
// out-of-battle/utility items are not included. Light Clay, Terrain Extender, Binding Band, Grip Claw,
// Shed Shell and Iron Ball are 'marker' items: the engine looks them up by id.
// Light Ball is the first species-locked item (`speciesOnly`, enforced always — see itemRules.ts);
// its stat layer lives in engine.ts buildCreature (speciesStatBoost), not in turn resolution.
// Items keyed on move flags (Punching Glove's punch boost, Rocky Helmet's contact trigger,
// Safety Goggles' powder immunity, Sticky Barb's contact transfer) use the shared move-flag data.
import type { ItemData, TypeName } from '../types';

const list: ItemData[] = [
  // ---- species-locked items (canon: ONLY the `speciesOnly` species may hold them; the rule is
  // real-game content, enforced unconditionally by itemRejection — never the custom toggle).
  // The stat boost applies to the FINAL Lv50 stat, after nature, floored (Gen V+ rule).
  { id: 'light-ball', name: 'Light Ball', description: 'If held by Pikachu, its Attack and Sp. Atk are doubled (the modern, Gen V+ rule — earlier generations boosted Sp. Atk only). Held by anyone else it does nothing. Never consumed.', effect: { kind: 'speciesStatBoost', multiplier: 2, stats: ['atk', 'spa'] }, category: 'utility', speciesOnly: ['pikachu'] },

  // ---- constant / recurring effects
  { id: 'leftovers', name: 'Leftovers', description: 'Restores 1/16 of max HP at the end of every turn.', effect: { kind: 'residualHeal', fraction: 1 / 16 } , category: 'recovery' },
  { id: 'black-sludge', name: 'Black Sludge', description: 'Restores 1/8 of max HP at the end of every turn for Poison types; everyone else loses 1/8 instead.', effect: { kind: 'blackSludge', fraction: 1 / 8 } , category: 'recovery' },
  { id: 'sticky-barb', name: 'Sticky Barb', description: 'The holder loses 1/8 of its max HP at the end of every turn. When the holder is hit by a contact move, the barb sticks to the attacker instead (if it has no item).', effect: { kind: 'stickyBarb', fraction: 1 / 8 } , category: 'utility' },
  { id: 'shell-bell', name: 'Shell Bell', description: 'After the holder deals damage with a move, it heals 1/8 of the damage dealt.', effect: { kind: 'shellBell', fraction: 1 / 8 } , category: 'recovery' },
  { id: 'big-root', name: 'Big Root', description: 'Drain moves (Giga Drain, Drain Punch, ...) heal the holder 1.3x more.', effect: { kind: 'drainAmp', multiplier: 1.3 } , category: 'recovery' },

  // ---- choice items
  { id: 'choice-band', name: 'Choice Band', description: 'Attack x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceAtk', multiplier: 1.5 } , category: 'choice' },
  { id: 'choice-specs', name: 'Choice Specs', description: 'Sp. Attack x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceSpa', multiplier: 1.5 } , category: 'choice' },
  { id: 'choice-scarf', name: 'Choice Scarf', description: 'Speed x1.5, but the holder is locked into the first move it uses until it switches out.', effect: { kind: 'choiceSpe', multiplier: 1.5 } , category: 'choice' },

  // ---- amplifiers
  { id: 'life-orb', name: 'Life Orb', description: 'Every damaging move deals 1.3x damage, but the holder loses 1/10 of its max HP each time.', effect: { kind: 'powerRecoil', multiplier: 1.3, recoil: 0.1 } , category: 'offense' },
  { id: 'expert-belt', name: 'Expert Belt', description: 'Super-effective damaging moves deal 1.2x damage. Never consumed.', effect: { kind: 'damageAmp', multiplier: 1.2, when: 'supereffective' } , category: 'offense' },
  { id: 'muscle-band', name: 'Muscle Band', description: 'Physical moves deal 1.1x damage. Never consumed.', effect: { kind: 'damageAmp', multiplier: 1.1, category: 'physical' } , category: 'offense' },
  { id: 'wise-glasses', name: 'Wise Glasses', description: 'Special moves deal 1.1x damage. Never consumed.', effect: { kind: 'damageAmp', multiplier: 1.1, category: 'special' } , category: 'offense' },

  // ---- crit / accuracy
  { id: 'scope-lens', name: 'Scope Lens', description: 'The holder\'s moves have a higher critical-hit ratio (crit stage +1). Never consumed.', effect: { kind: 'critBonus' } , category: 'offense' },
  { id: 'razor-claw', name: 'Razor Claw', description: 'The holder\'s moves have a higher critical-hit ratio (crit stage +1). Never consumed.', effect: { kind: 'critBonus' } , category: 'offense' },
  { id: 'wide-lens', name: 'Wide Lens', description: 'The holder\'s moves have 1.1x accuracy. Never consumed.', effect: { kind: 'accuracyAmp', multiplier: 1.1 } , category: 'utility' },
  { id: 'bright-powder', name: 'Bright Powder', description: 'Incoming attacks have a 10% chance to miss the holder. Never consumed.', effect: { kind: 'evasion', fraction: 0.9 } , category: 'utility' },
  { id: 'lax-incense', name: 'Lax Incense', description: 'Incoming attacks have a 10% chance to miss the holder. Never consumed.', effect: { kind: 'evasion', fraction: 0.9 } , category: 'utility' },

  // ---- survival
  { id: 'focus-sash', name: 'Focus Sash', description: 'Once, if the holder is at full HP, it survives one knockout hit with 1 HP. Single use.', effect: { kind: 'focusSurvive' } , category: 'defense' },
  { id: 'focus-band', name: 'Focus Band', description: 'Whenever a hit would knock the holder out, it has a 10% chance to hang on with 1 HP instead. Not consumed; it can trigger again.', effect: { kind: 'chanceSurvive', fraction: 0.1 } , category: 'defense' },
  { id: 'air-balloon', name: 'Air Balloon', description: 'The holder is immune to Ground moves while it holds this. Pops (single use) when the holder is hit by any damaging move.', effect: { kind: 'airBalloon' } , category: 'defense' },
  { id: 'safety-goggles', name: 'Safety Goggles', description: 'The holder takes no damage from sandstorms and hail, and is immune to powder and spore moves. Never consumed.', effect: { kind: 'weatherGoggles' } , category: 'defense' },

  // ---- self-inflicted status
  { id: 'flame-orb', name: 'Flame Orb', description: 'At the end of the turn, if the holder has no status, it burns itself. Never consumed.', effect: { kind: 'selfStatus', status: 'burn' } , category: 'utility' },
  { id: 'toxic-orb', name: 'Toxic Orb', description: 'At the end of the turn, if the holder has no status, it poisons itself. (Badly poisoned in the real games; regular poison here.) Never consumed.', effect: { kind: 'selfStatus', status: 'poison' } , category: 'utility' },

  // ---- stat-drop protection
  { id: 'white-herb', name: 'White Herb', description: 'Once, when any of the holder\'s stat stages would be lowered (even by its own move), the drop is prevented. Single use.', effect: { kind: 'whiteHerb' } , category: 'defense' },
  { id: 'clear-amulet', name: 'Clear Amulet', description: 'The holder\'s stat stages cannot be lowered by an opponent\'s move. Never consumed.', effect: { kind: 'blockStatDrop' } , category: 'defense' },
  { id: 'covert-cloak', name: 'Covert Cloak', description: 'The holder does not receive the additional effects of the opponent\'s hits (status and stat-stage chances). Never consumed.', effect: { kind: 'covertCloak' } , category: 'defense' },

  // ---- triggered boosts
  { id: 'weakness-policy', name: 'Weakness Policy', description: 'Once, when the holder is hit by a super-effective move, its Attack and Sp. Attack rise by two stages. Single use.', effect: { kind: 'weaknessPolicy', boosts: { atk: 2, spa: 2 } }, category: 'defense' },
  { id: 'absorb-bulb', name: 'Absorb Bulb', description: 'Once, when the holder is hit by a Water move, its Sp. Attack rises by one stage. Single use.', effect: { kind: 'hitBoost', type: 'Water', boosts: { spa: 1 } }, category: 'defense' },
  { id: 'cell-battery', name: 'Cell Battery', description: 'Once, when the holder is hit by an Electric move, its Sp. Attack rises by one stage. Single use.', effect: { kind: 'hitBoost', type: 'Electric', boosts: { spa: 1 } }, category: 'defense' },
  { id: 'luminous-moss', name: 'Luminous Moss', description: 'Once, when the holder is hit by a Water move, its Sp. Defense rises by one stage. Single use.', effect: { kind: 'hitBoost', type: 'Water', boosts: { spd: 1 } }, category: 'defense' },
  { id: 'power-herb', name: 'Power Herb', description: 'Once, a two-turn charge move (Solar Beam, Fly, Dig, ...) is executed immediately without charging. Single use.', effect: { kind: 'powerHerb' } , category: 'utility' },
  { id: 'damp-rock', name: 'Damp Rock', description: 'Downpour lasts 8 turns instead of 5 when this creature summons it. Never consumed.', effect: { kind: 'weatherRock', weather: 'downpour' }, category: 'utility' },
  { id: 'heat-rock', name: 'Heat Rock', description: 'Heatwave lasts 8 turns instead of 5 when this creature summons it. Never consumed.', effect: { kind: 'weatherRock', weather: 'heatwave' }, category: 'utility' },
  { id: 'smooth-rock', name: 'Smooth Rock', description: 'Duststorm lasts 8 turns instead of 5 when this creature summons it. Never consumed.', effect: { kind: 'weatherRock', weather: 'duststorm' }, category: 'utility' },
  { id: 'icy-rock', name: 'Icy Rock', description: 'Frostfall lasts 8 turns instead of 5 when this creature summons it. Never consumed.', effect: { kind: 'weatherRock', weather: 'frostfall' }, category: 'utility' },
  { id: 'blunder-policy', name: 'Blunder Policy', description: 'Once, when the holder\'s move misses, its Speed rises by two stages. Single use.', effect: { kind: 'blunderPolicy' }, category: 'utility' },
  { id: 'king-s-rock', name: "King's Rock", description: '10% chance to make the target flinch when the holder hits with a damaging move. Never consumed.', effect: { kind: 'flinchItem' }, category: 'offense' },
  { id: 'razor-fang', name: 'Razor Fang', description: '10% chance to make the target flinch when the holder hits with a damaging move. Never consumed.', effect: { kind: 'flinchItem' }, category: 'offense' },
  { id: 'persim-berry', name: 'Persim Berry', description: 'Once, when the holder becomes confused, the confusion is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'confusion' }, category: 'berries' },
  { id: 'light-clay', name: 'Light Clay', description: 'Reflect, Light Screen and Aurora Veil set by the holder last 8 turns instead of 5.', effect: { kind: 'marker' }, category: 'utility' },
  { id: 'terrain-extender', name: 'Terrain Extender', description: 'Terrain set by the holder lasts 8 turns instead of 5.', effect: { kind: 'marker' }, category: 'utility' },
  { id: 'binding-band', name: 'Binding Band', description: 'Trapping moves used by the holder deal 1/6 max HP per turn instead of 1/8.', effect: { kind: 'marker' }, category: 'offense' },
  { id: 'grip-claw', name: 'Grip Claw', description: 'Trapping moves used by the holder always last 7 turns.', effect: { kind: 'marker' }, category: 'offense' },
  { id: 'shed-shell', name: 'Shed Shell', description: 'The holder can always switch out, even when trapped.', effect: { kind: 'marker' }, category: 'utility' },
  { id: 'iron-ball', name: 'Iron Ball', description: "Halves the holder's Speed and keeps it on the ground (Ground moves hit it, hazards affect it).", effect: { kind: 'marker' }, category: 'utility' },
  { id: 'heavy-duty-boots', name: 'Heavy-Duty Boots', description: 'The holder takes no damage from entry hazards (Stealth Rock, Spikes, Toxic Spikes, Sticky Web). Never consumed.', effect: { kind: 'hazardBoots' }, category: 'defense' },
  { id: 'assault-vest', name: 'Assault Vest', description: 'Sp. Defense x1.5, but the holder cannot use status moves.', effect: { kind: 'assaultVest' } , category: 'defense' },

  // ---- attacker punishment
  { id: 'rocky-helmet', name: 'Rocky Helmet', description: 'When the holder is hit by a contact move, the attacker loses 1/6 of its max HP. Never consumed.', effect: { kind: 'hurtAttacker', side: 'physical', fraction: 1 / 6, contact: true } , category: 'defense' },
  { id: 'jaboca-berry', name: 'Jaboca Berry', description: 'Once, when the holder is hit by a physical move, the attacker loses 1/8 of its max HP. Single use.', effect: { kind: 'hurtAttacker', side: 'physical', fraction: 1 / 8 } , category: 'berries' },
  { id: 'rowap-berry', name: 'Rowap Berry', description: 'Once, when the holder is hit by a special move, the attacker loses 1/8 of its max HP. Single use.', effect: { kind: 'hurtAttacker', side: 'special', fraction: 1 / 8 } , category: 'berries' },

  // ---- status cure berries (trigger the moment the status is inflicted; single use)
  { id: 'cheri-berry', name: 'Cheri Berry', description: 'Once, when the holder is paralyzed, the paralysis is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'paralysis' } , category: 'berries' },
  { id: 'chesto-berry', name: 'Chesto Berry', description: 'Once, when the holder falls asleep, it is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'sleep' } , category: 'berries' },
  { id: 'pecha-berry', name: 'Pecha Berry', description: 'Once, when the holder is poisoned, the poison is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'poison' } , category: 'berries' },
  { id: 'rawst-berry', name: 'Rawst Berry', description: 'Once, when the holder is burned, the burn is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'burn' } , category: 'berries' },
  { id: 'aspear-berry', name: 'Aspear Berry', description: 'Once, when the holder is frozen, it is thawed immediately. Single use.', effect: { kind: 'cureStatus', status: 'freeze' } , category: 'berries' },
  { id: 'lum-berry', name: 'Lum Berry', description: 'Once, when the holder gets any status problem, it is cured immediately. Single use.', effect: { kind: 'cureStatus', status: 'any' } , category: 'berries' },

  // ---- HP berries (trigger when HP drops below the threshold after taking damage)
  { id: 'oran-berry', name: 'Oran Berry', description: 'Once, when the holder drops below half HP, it restores 10 HP. Single use.', effect: { kind: 'healFixed', amount: 10, threshold: 0.5 } , category: 'berries' },
  { id: 'berry-juice', name: 'Berry Juice', description: 'Once, when the holder drops below half HP, it restores 20 HP. Single use.', effect: { kind: 'healFixed', amount: 20, threshold: 0.5 } , category: 'berries' },
  { id: 'sitrus-berry', name: 'Sitrus Berry', description: 'Once, when the holder drops below half HP, it restores 1/4 of its max HP. Single use.', effect: { kind: 'pinchHeal', fraction: 0.25 } , category: 'berries' },
  ...(['figy', 'wiki', 'mago', 'aguav', 'iapapa'] as const).map((id): ItemData => ({
    id: `${id}-berry`,
    name: `${id[0]!.toUpperCase()}${id.slice(1)} Berry`,
    description: 'Once, when the holder drops below 1/3 of its max HP, it restores half of its max HP. (It would confuse the holder in the real games; not modeled.) Single use.',
    effect: { kind: 'healTrigger', fraction: 1 / 2, threshold: 1 / 3 },
    category: 'berries',
  })),
  { id: 'leppa-berry', name: 'Leppa Berry', description: 'Once, when the holder would Struggle because a move ran out of PP, that move regains up to 10 PP instead. Single use.', effect: { kind: 'leppaBerry', amount: 10 } , category: 'berries' },

  // ---- pinch stat-boost berries (below 1/4 HP; single use)
  { id: 'liechi-berry', name: 'Liechi Berry', description: 'Once, when the holder drops below 1/4 HP, its Attack rises by two stages. Single use.', effect: { kind: 'pinchBoost', boosts: { atk: 2 }, threshold: 0.25 } , category: 'berries' },
  { id: 'ganlon-berry', name: 'Ganlon Berry', description: 'Once, when the holder drops below 1/4 HP, its Defense rises by two stages. Single use.', effect: { kind: 'pinchBoost', boosts: { def: 2 }, threshold: 0.25 } , category: 'berries' },
  { id: 'salac-berry', name: 'Salac Berry', description: 'Once, when the holder drops below 1/4 HP, its Speed rises by two stages. Single use.', effect: { kind: 'pinchBoost', boosts: { spe: 2 }, threshold: 0.25 } , category: 'berries' },
  { id: 'petaya-berry', name: 'Petaya Berry', description: 'Once, when the holder drops below 1/4 HP, its Sp. Attack rises by two stages. Single use.', effect: { kind: 'pinchBoost', boosts: { spa: 2 }, threshold: 0.25 } , category: 'berries' },
  { id: 'apicot-berry', name: 'Apicot Berry', description: 'Once, when the holder drops below 1/4 HP, its Sp. Defense rises by two stages. Single use.', effect: { kind: 'pinchBoost', boosts: { spd: 2 }, threshold: 0.25 } , category: 'berries' },
  { id: 'custap-berry', name: 'Custap Berry', description: 'Once, when the holder is at 1/4 HP or less, its move goes first (+1 priority). Single use.', effect: { kind: 'custapBerry' } , category: 'berries' },

  // ---- hit-response berries
  ...([
    ['occa-berry', 'Occa Berry', 'Fire'], ['wacan-berry', 'Wacan Berry', 'Electric'], ['rindo-berry', 'Rindo Berry', 'Grass'],
    ['yache-berry', 'Yache Berry', 'Ice'], ['chople-berry', 'Chople Berry', 'Fighting'], ['kebia-berry', 'Kebia Berry', 'Poison'],
    ['shuca-berry', 'Shuca Berry', 'Ground'], ['coba-berry', 'Coba Berry', 'Flying'], ['payapa-berry', 'Payapa Berry', 'Psychic'],
    ['tanga-berry', 'Tanga Berry', 'Bug'], ['charti-berry', 'Charti Berry', 'Rock'], ['kasib-berry', 'Kasib Berry', 'Ghost'],
    ['haban-berry', 'Haban Berry', 'Dragon'], ['colbur-berry', 'Colbur Berry', 'Dark'], ['babiri-berry', 'Babiri Berry', 'Steel'],
    ['roseli-berry', 'Roseli Berry', 'Fairy'],
  ] as [string, string, TypeName][]).map(([id, name, type]): ItemData => ({
    id,
    name,
    description: `Once, when the holder is hit by a super-effective ${type} move, that hit deals half damage. Single use.`,
    effect: { kind: 'resistBerry', type },
    category: 'berries',
  })),
  { id: 'kee-berry', name: 'Kee Berry', description: 'Once, when the holder is hit by a physical move, that hit deals half damage. Single use.', effect: { kind: 'onceHalf', side: 'physical' } , category: 'berries' },
  { id: 'maranga-berry', name: 'Maranga Berry', description: 'Once, when the holder is hit by a special move, that hit deals half damage. Single use.', effect: { kind: 'onceHalf', side: 'special' } , category: 'berries' },
  { id: 'enigma-berry', name: 'Enigma Berry', description: 'Once, when the holder is hit by a super-effective move, it restores 1/4 of its max HP. Single use.', effect: { kind: 'superEffectiveHeal', fraction: 1 / 4 } , category: 'berries' },

  // ---- flag-targeting items (Punching Glove is the real Gen IX item; the generic `flagBoost`
  // effect kind lets a future item target any move flag — e.g. a slicing item — without engine surgery)
  { id: 'punching-glove', name: 'Punching Glove', description: 'Punch moves deal 1.1x damage and no longer make contact. Never consumed.', effect: { kind: 'flagBoost', flag: 'punch', multiplier: 1.1, noContact: true } , category: 'offense' },

  // ---- type plates (x1.2 like the boosters; Arceus-only type changes not modeled)
  ...([
    ['flame-plate', 'Flame Plate', 'Fire'], ['splash-plate', 'Splash Plate', 'Water'], ['zap-plate', 'Zap Plate', 'Electric'],
    ['meadow-plate', 'Meadow Plate', 'Grass'], ['icicle-plate', 'Icicle Plate', 'Ice'], ['fist-plate', 'Fist Plate', 'Fighting'],
    ['toxic-plate', 'Toxic Plate', 'Poison'], ['earth-plate', 'Earth Plate', 'Ground'], ['sky-plate', 'Sky Plate', 'Flying'],
    ['mind-plate', 'Mind Plate', 'Psychic'], ['insect-plate', 'Insect Plate', 'Bug'], ['stone-plate', 'Stone Plate', 'Rock'],
    ['spooky-plate', 'Spooky Plate', 'Ghost'], ['draco-plate', 'Draco Plate', 'Dragon'], ['dread-plate', 'Dread Plate', 'Dark'],
    ['iron-plate', 'Iron Plate', 'Steel'],
  ] as [string, string, TypeName][]).map(([id, name, type]): ItemData => ({
    id,
    name,
    description: `${type} moves have 1.2x power.`,
    effect: { kind: 'typeBoost', type, multiplier: 1.2 },
    category: 'offense',
  })),

  // ---- type incenses (x1.2 like the boosters)
  ...([
    ['sea-incense', 'Sea Incense', 'Water'], ['odd-incense', 'Odd Incense', 'Psychic'],
    ['rock-incense', 'Rock Incense', 'Rock'], ['rose-incense', 'Rose Incense', 'Fairy'],
  ] as [string, string, TypeName][]).map(([id, name, type]): ItemData => ({
    id,
    name,
    description: `${type} moves have 1.2x power.`,
    effect: { kind: 'typeBoost', type, multiplier: 1.2 },
    category: 'offense',
  })),

  // ---- the 18 classic type boosters
  ...([
    ['silk-scarf', 'Silk Scarf', 'Normal'], ['charcoal', 'Charcoal', 'Fire'], ['mystic-water', 'Mystic Water', 'Water'],
    ['magnet', 'Magnet', 'Electric'], ['miracle-seed', 'Miracle Seed', 'Grass'], ['never-melt-ice', 'Never-Melt Ice', 'Ice'],
    ['black-belt', 'Black Belt', 'Fighting'], ['poison-barb', 'Poison Barb', 'Poison'], ['soft-sand', 'Soft Sand', 'Ground'],
    ['sharp-beak', 'Sharp Beak', 'Flying'], ['twisted-spoon', 'Twisted Spoon', 'Psychic'], ['silver-powder', 'Silver Powder', 'Bug'],
    ['hard-stone', 'Hard Stone', 'Rock'], ['spell-tag', 'Spell Tag', 'Ghost'], ['dragon-fang', 'Dragon Fang', 'Dragon'],
    ['black-glasses', 'Black Glasses', 'Dark'], ['metal-coat', 'Metal Coat', 'Steel'], ['pixie-plate', 'Pixie Plate', 'Fairy'],
  ] as [string, string, TypeName][]).map(([id, name, type]): ItemData => ({
    id,
    name,
    description: `${type} moves have 1.2x power.`,
    effect: { kind: 'typeBoost', type, multiplier: 1.2 },
    category: 'offense',
  })),
];

export const ITEMS: Record<string, ItemData> = Object.fromEntries(list.map((i) => [i.id, i]));
