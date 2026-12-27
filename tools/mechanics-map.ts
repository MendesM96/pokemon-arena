// Battle mechanics -> move data mapping used by tools/make-kanto-data.ts.
//
// Two layers:
//  - MECH_BY_EFFECT: dataset effect ids (PokeAPI move_effect) for whole families (flinch, confusion,
//    multi-hit, trapping, pivoting...). Chance-based fields use -1 = "take effect_chance from the dataset".
//  - MECH_BY_NAME: per-move mechanics (field effects, hand-coded `special` effects, damage rules...).
//    These override everything else and also rescue moves the generator used to deny.
import type { MoveData } from '../shared/src/types';

export type Mech = Partial<MoveData> & { note?: string; /** use the dataset's effect_chance for status moves/secondary status */ chance?: boolean };

const sp = (special: string, extra: Mech = {}): Mech => ({ special, ...extra });

/** Effect-id families. */
export const MECH_BY_EFFECT: Record<number, Mech> = {
  // flinch
  32: { flinchChance: -1 }, 151: { flinchChance: -1 }, 147: { flinchChance: -1 }, 93: { flinchChance: -1 },
  76: { charge: true, flinchChance: -1 },
  274: { status: 'burn', statusChance: 10, flinchChance: 10 },
  275: { status: 'freeze', statusChance: 10, flinchChance: 10 },
  276: { status: 'paralysis', statusChance: 10, flinchChance: 10 },
  // confusion
  77: { confuseChance: -1 }, 334: { confuseChance: -1 }, 268: { confuseChance: -1 },
  50: { confuseChance: 100 }, 200: { confuseChance: 100 },
  // multi-hit
  30: { multiHit: [2, 5] }, 361: { multiHit: [2, 5] }, 45: { multiHit: [2, 2] }, 450: { multiHit: [2, 2] },
  78: { multiHit: [2, 2], status: 'poison', statusChance: 20 },
  105: { multiHit: [3, 3], escalating: true },
  486: { multiHit: [3, 3], critStage: 3 },
  443: { multiHit: [2, 5], selfBoosts: { spe: 1, def: -1 } },
  // trapping
  43: { trap: true }, 262: { trap: true }, 385: { trap: true },
  // switching
  229: { pivot: 'uTurn' },
  347: { boosts: { atk: -1, spa: -1 }, pivot: 'partingShot' },
  314: { forceSwitch: true },
  29: { forceSwitch: true },
  // damage rules
  39: { damageRule: 'ohko', power: 1 },
  41: { damageRule: 'halfHp', power: 1 },
  88: { damageRule: 'level', power: 1 },
  89: { damageRule: 'psywave', power: 1 },
  // toxic
  34: { status: 'poison', toxic: true },
  203: { status: 'poison', toxic: true },
  // rampage
  28: { rampage: true },
  // first-turn / conditional attacks
  249: { suckerPunch: true },
  159: { fakeOut: true, flinchChance: 100 },
  383: { fakeOut: true, flinchChance: 100 },
};

const POWER_RULES: Record<string, NonNullable<MoveData['powerRule']>> = {
  flail: 'flail', reversal: 'flail', return: 'return', frustration: 'frustration', eruption: 'eruption', 'water-spout': 'eruption',
  'dragon-energy': 'eruption', facade: 'facade', hex: 'hex', venoshock: 'venoshock', acrobatics: 'acrobatics', 'knock-off': 'knockOff',
  payback: 'payback', revenge: 'revenge', avalanche: 'avalanche', assurance: 'assurance', brine: 'brine', 'stored-power': 'storedPower',
  'power-trip': 'storedPower', punishment: 'punishment', 'crush-grip': 'crushGrip', 'wring-out': 'crushGrip', 'wake-up-slap': 'wakeUpSlap',
  'smelling-salts': 'smellingSalts', 'weather-ball': 'weatherBall', 'terrain-pulse': 'terrainPulse',
};

const WEIGHT_POWER: Record<string, NonNullable<MoveData['weightPower']>> = {
  'low-kick': 'lowKick', 'grass-knot': 'lowKick', 'heavy-slam': 'heavySlam', 'heat-crash': 'heavySlam', 'gyro-ball': 'gyroBall', 'electro-ball': 'electroBall',
};

/** Moves with a hand-coded `special` effect (the id of the handler in the engine's registry). */
const SPECIAL_ALIASES: Record<string, string> = {
  aromatherapy: 'heal-bell', switcheroo: 'trick', block: 'mean-look', 'spider-web': 'mean-look', 'mind-reader': 'lock-on',
  'odor-sleuth': 'foresight', 'miracle-eye': 'foresight', 'rage-powder': 'follow-me', 'lunar-blessing': 'jungle-healing',
  'power-shift': 'power-trick', 'psychic-fangs': 'break-screens', 'brick-break': 'break-screens', 'raging-bull': 'break-screens',
  'burn-up': 'lose-fire', 'double-shock': 'lose-electric', covet: 'thief', 'doom-desire': 'future-sight',
};
const SPECIAL_NAMES = [
  'haze', 'belly-drum', 'clangorous-soul', 'focus-energy', 'laser-focus', 'substitute', 'ingrain', 'aqua-ring', 'rest', 'wish', 'roost', 'yawn',
  'nightmare', 'curse', 'attract', 'swagger', 'flatter', 'psych-up', 'heart-swap', 'power-swap', 'guard-swap', 'speed-swap', 'power-trick',
  'power-split', 'guard-split', 'topsy-turvy', 'heal-bell', 'refresh', 'pain-split', 'metronome', 'mirror-move', 'copycat', 'me-first', 'assist',
  'sleep-talk', 'instruct', 'nature-power', 'mimic', 'sketch', 'transform', 'trick', 'bestow', 'recycle', 'role-play', 'skill-swap', 'worry-seed',
  'simple-beam', 'entrainment', 'gastro-acid', 'soak', 'magic-powder', 'trick-or-treat', 'forests-curse', 'camouflage', 'conversion', 'conversion-2',
  'reflect-type', 'mean-look', 'lock-on', 'foresight', 'magnet-rise', 'telekinesis', 'charge', 'stockpile', 'swallow', 'spit-up', 'spite',
  'helping-hand', 'follow-me', 'ally-switch', 'after-you', 'quash', 'magic-coat', 'snatch', 'electrify', 'ion-deluge', 'powder', 'life-dew',
  'floral-healing', 'jungle-healing', 'strength-sap', 'purify', 'psycho-shift', 'venom-drench', 'tar-shot', 'no-retreat', 'octolock', 'acupressure',
  'coaching', 'aromatic-mist', 'gear-up', 'magnetic-flux', 'flower-shield', 'rototiller', 'defog', 'court-change', 'healing-wish', 'lunar-dance',
  'bide', 'embargo', 'heal-block', 'focus-punch', 'dream-eater', 'poltergeist', 'break-screens', 'lose-fire', 'lose-electric', 'thief', 'future-sight', 'fillet-away', 'tidy-up',
];

export const MECH_BY_NAME: Record<string, Mech> = {};
for (const n of SPECIAL_NAMES) MECH_BY_NAME[n] = sp(n);
for (const [alias, handler] of Object.entries(SPECIAL_ALIASES)) MECH_BY_NAME[alias] = sp(handler);
for (const [n, r] of Object.entries(POWER_RULES)) MECH_BY_NAME[n] = { ...MECH_BY_NAME[n], powerRule: r };
for (const [n, r] of Object.entries(WEIGHT_POWER)) MECH_BY_NAME[n] = { ...MECH_BY_NAME[n], weightPower: r };

Object.assign(MECH_BY_NAME, {
  // ---- field effects
  reflect: { field: 'reflect' }, 'light-screen': { field: 'lightScreen' }, 'aurora-veil': { field: 'auroraVeil' }, safeguard: { field: 'safeguard' },
  mist: { field: 'mist' }, 'lucky-chant': { field: 'luckyChant' }, tailwind: { field: 'tailwind' },
  'electric-terrain': { field: 'electricTerrain' }, 'grassy-terrain': { field: 'grassyTerrain' }, 'misty-terrain': { field: 'mistyTerrain' }, 'psychic-terrain': { field: 'psychicTerrain' },
  'trick-room': { field: 'trickRoom' }, gravity: { field: 'gravity' }, 'wonder-room': { field: 'wonderRoom' }, 'magic-room': { field: 'magicRoom' },
  'mud-sport': { field: 'mudSport' }, 'water-sport': { field: 'waterSport' },
  snowscape: { weather: 'frostfall' },
  // ---- hazards
  'stealth-rock': { hazard: 'stealthRock' }, spikes: { hazard: 'spikes' }, 'toxic-spikes': { hazard: 'toxicSpikes' }, 'sticky-web': { hazard: 'stickyWeb' },
  // ---- statuses and volatile flags
  toxic: { status: 'poison', toxic: true },
  'poison-fang': { status: 'poison', statusChance: 50, toxic: true },
  'toxic-thread': { status: 'poison', boosts: { spe: -1 } },
  'leech-seed': { leechSeed: true }, taunt: { taunt: true }, encore: { encore: true }, disable: { disable: true }, torment: { torment: true },
  'destiny-bond': { destinyBond: true }, grudge: { grudge: true }, 'perish-song': { perishSong: true },
  'rapid-spin': { rapidSpin: true }, 'mortal-spin': { rapidSpin: true },
  'confuse-ray': { confuseChance: 100 }, supersonic: { confuseChance: 100 }, 'sweet-kiss': { confuseChance: 100 }, 'teeter-dance': { confuseChance: 100 },
  roar: { forceSwitch: true }, whirlwind: { forceSwitch: true },
  'baton-pass': { pivot: 'batonPass' }, teleport: { pivot: 'uTurn' },
  // ---- damage rules
  'sonic-boom': { damageRule: 'fixed', fixedDamage: 20, power: 1 },
  'dragon-rage': { damageRule: 'fixed', fixedDamage: 40, power: 1 },
  'seismic-toss': { damageRule: 'level', power: 1 }, 'night-shade': { damageRule: 'level', power: 1 },
  'super-fang': { damageRule: 'halfHp', power: 1 }, 'natures-madness': { damageRule: 'halfHp', power: 1 }, ruination: { damageRule: 'halfHp', power: 1 },
  endeavor: { damageRule: 'endeavor', power: 1 }, 'final-gambit': { damageRule: 'finalGambit', power: 1 }, 'metal-burst': { damageRule: 'metalBurst', target: 'opponent' },
  guillotine: { damageRule: 'ohko', power: 1 }, 'horn-drill': { damageRule: 'ohko', power: 1 }, fissure: { damageRule: 'ohko', power: 1 }, 'sheer-cold': { damageRule: 'ohko', power: 1 },
  counter: { counter: 'physical' }, 'mirror-coat': { counter: 'special' },
  // ---- multi-hit moves whose curated entries are replaced by the real mechanic
  'triple-kick': { multiHit: [3, 3], escalating: true }, 'triple-axel': { multiHit: [3, 3], escalating: true },
  'surging-strikes': { multiHit: [3, 3], critStage: 3 }, 'triple-dive': { multiHit: [3, 3] }, 'population-bomb': { multiHit: [10, 10] },
  'tachyon-cutter': { multiHit: [2, 2] }, 'twin-beam': { multiHit: [2, 2] }, 'dragon-darts': { multiHit: [2, 2] }, 'dual-chop': { multiHit: [2, 2] },
  'double-hit': { multiHit: [2, 2] }, 'double-kick': { multiHit: [2, 2] }, bonemerang: { multiHit: [2, 2] }, 'gear-grind': { multiHit: [2, 2] },
  'dual-wingbeat': { multiHit: [2, 2] }, 'double-iron-bash': { multiHit: [2, 2], flinchChance: 30 },
  twineedle: { multiHit: [2, 2], status: 'poison', statusChance: 20 },
  'scale-shot': { multiHit: [2, 5], selfBoosts: { spe: 1, def: -1 } },
  'rollout': { escalateTurns: true }, 'ice-ball': { escalateTurns: true }, 'fury-cutter': { escalateTurns: true },
  // ---- trapping and rampaging
  'whirlpool': { trap: true }, thrash: { rampage: true }, 'petal-dance': { rampage: true }, outrage: { rampage: true },
  // ---- protection variants
  endure: { protectKind: 'endure', target: 'self' },
  'kings-shield': { protectKind: 'king', protect: true }, 'spiky-shield': { protectKind: 'spiky', protect: true },
  'baneful-bunker': { protectKind: 'baneful', protect: true }, 'silk-trap': { protectKind: 'silk', protect: true },
  obstruct: { protectKind: 'obstruct', protect: true }, 'burning-bulwark': { protectKind: 'burning', protect: true },
  'quick-guard': { protectKind: 'quick', target: 'self' }, 'wide-guard': { protectKind: 'wide', target: 'self' },
  'crafty-shield': { protectKind: 'crafty', target: 'self' }, 'mat-block': { protectKind: 'mat', target: 'self' },
  // ---- boosting moves that just need a mapping
  geomancy: { charge: true, selfBoosts: { spa: 2, spd: 2, spe: 2 } },
  'spicy-extract': { boosts: { atk: 2, def: -2 } },
  decorate: { boosts: { atk: 2, spa: 2 } },
});

/** Moves that used to be denied and must now be built (their mechanic exists), and moves that stay denied. */
export const UNDENY = new Set([
  'bide', 'counter', 'conversion', 'disable', 'focus-energy', 'haze', 'leech-seed', 'metronome', 'mimic', 'mirror-move', 'mist', 'roar', 'teleport',
  'whirlwind', 'substitute', 'mirror-coat', 'metal-burst', 'endeavor',
]);
/** Moves with no engine mechanic yet: kept out of the game. */
export const STILL_DENIED = new Set([
  'rage', 'spit-up-never', 'natural-gift', 'fling', 'imprison', 'teatime', 'fairy-lock', 'spotlight', 'revival-blessing', 'doodle', 'shed-tail',
  'chilly-reception', 'take-heart', 'shelter', 'dragon-cheer', 'stuff-cheeks', 'captivate', 'recycle-never', 'jaw-lock',
  'sky-drop', 'beak-blast', 'shell-trap', 'pursuit-never', 'thousand-waves', 'fairy-lock',
]);
