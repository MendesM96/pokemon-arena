// Generates shared/src/data/creatures.ts and shared/src/data/moves.ts from the
// public PokeAPI CSV dump (https://github.com/PokeAPI/pokeapi, data/v2/csv).
//
// Data source: PokeAPI (master) — pokemon.csv, pokemon_species.csv, pokemon_species_names.csv,
// pokemon_types.csv, types.csv, pokemon_stats.csv, moves.csv, pokemon_moves.csv, move_flavor_text.csv.
//
// Rules:
// - The species are pokemon ids 1..1025: all of Gen 1-9 (Kanto, Johto, Hoenn, Sinnoh, Unova,
//   Kalos, Alola, Galar and Paldea), with their modern canonical types and base stats
//   (type chart and stats as they are in the current games; Gen-1-era stat values are not used).
// - The move list is every move that appears in the Red/Blue (version group 1) learnsets of those
//   151 species, plus a small set of additions (weather moves, Protect/Detect, Fairy moves and
//   priority moves) so the engine's existing mechanics stay fully usable.
// - Movepools are the authentic Red/Blue learnsets, widened with any move from the final move list
//   that the species learned in a later game. Egg moves are widened family-wide: PokeAPI's
//   pokemon_moves.csv records egg moves (move method 2) only on the base species/formes of a line,
//   but in the real games every member of the evolutionary family can hold them (hatched with the
//   egg move, or passed on as the mother — e.g. Rillaboom's Fake Out). Regional variant lines
//   (Alola/Galar/Hisui formes) stay separate. Species whose pool is still below 10 moves are padded
//   with hand-picked moves (see PAD) — noted in a comment in the generated file.
// - Move power/accuracy/PP/category/target are the dataset's canonical (current-generation) values.
//   Engine effects (status, boosts, drain, recoil, ...) are curated per move; where the real move has
//   a mechanic the engine does not implement, the closest existing effect is used and the move
//   description says so.
//
// Usage: npm run kanto-data   (expects the CSV files in $KANTO_CSV_DIR, default /tmp/opencode/kanto;
// includes pokemon_species.csv for the evolution chains used by the egg-move widening)
import fs from 'node:fs';
import path from 'node:path';
import type { MoveData, Species, StatusName, TypeName, WeatherName } from '../shared/src/types';
import { MECH_BY_EFFECT, MECH_BY_NAME, STILL_DENIED, UNDENY } from './mechanics-map';

const CSV_DIR = process.env.KANTO_CSV_DIR ?? '/tmp/opencode/kanto';
const OUT = path.resolve(import.meta.dirname, '../shared/src/data');

// ---------------------------------------------------------------- CSV
function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let f = '', row: string[] = [], q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const table = (name: string) => {
  const rows = parseCSV(fs.readFileSync(path.join(CSV_DIR, name), 'utf8'));
  const head = rows[0]!;
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
};

// ---------------------------------------------------------------- curated engine effects
// Moves whose real mechanic the engine cannot express, or that need explicit effects the
// dataset does not encode. Keys are move identifiers.
const DENY = new Set([
  // mechanics the engine cannot express at all (stat-reset, copying, forced switching, ...):
  'bide', 'counter', 'conversion', 'disable', 'focus-energy', 'haze', 'leech-seed', 'metronome',
  'mimic', 'mirror-move', 'mist', 'rage', 'roar', 'teleport', 'whirlwind', 'substitute',
  'mirror-coat', 'metal-burst', 'spit-up', 'endeavor', 'natural-gift', 'fling',
  // the engine has its own Struggle (typeless, 1/4 max HP recoil):
  'struggle',
]);

for (const n of UNDENY) DENY.delete(n);
for (const n of STILL_DENIED) DENY.add(n);

type Eff = Partial<MoveData> & { note?: string };

/** Curated engine effects / approximations per move identifier. */
const EFFECTS: Record<string, Eff> = {
  // ---- multi-hit moves: approximated as one hit with the combined power of two average hits
  'double-slap': { power: 45, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'comet-punch': { power: 54, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'fury-attack': { power: 45, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'pin-missile': { power: 75, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'barrage': { power: 45, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'fury-swipes': { power: 54, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'spike-cannon': { power: 60, note: 'Hits 2–5 times in the real games; used as a single hit here.' },
  'double-kick': { power: 60, note: 'Hits twice in the real games; used as a single hit here.' },
  'bonemerang': { power: 100, note: 'Hits twice in the real games; used as a single hit here.' },
  'twineedle': { power: 50, note: 'Hits twice in the real games; used as a single hit here.' },

  // ---- fixed-damage moves: approximated as normal hits
  'dragon-rage': { power: 40, note: 'Always deals 40 HP in the real games; approximated as a normal hit.' },
  'sonic-boom': { power: 20, note: 'Always deals 20 HP in the real games; approximated as a normal hit.' },
  'night-shade': { power: 50, note: 'Deals damage equal to the user\'s level in the real games; approximated as a normal hit.' },
  'psywave': { power: 50, note: 'Deals damage based on the user\'s level in the real games; approximated as a normal hit.' },
  'seismic-toss': { power: 50, note: 'Deals damage equal to the user\'s level in the real games; approximated as a normal hit.' },
  'low-kick': { power: 50, note: 'Damage grows with the target\'s weight in the real games; approximated as a normal hit.' },
  'super-fang': { power: 90, note: 'Cuts the target\'s HP in half in the real games; approximated as a strong hit.' },

  // ---- one-hit KO moves: approximated as very strong, very inaccurate hits
  'guillotine': { power: 150, note: 'One-hit KO in the real games; approximated as a very strong, very inaccurate hit.' },
  'fissure': { power: 150, note: 'One-hit KO in the real games; approximated as a very strong, very inaccurate hit.' },
  'horn-drill': { power: 150, note: 'One-hit KO in the real games; approximated as a very strong, very inaccurate hit.' },

  // ---- charging moves: implemented for real (charge turn, then strike; Solar Beam skips
  // the charge in sunny weather). Switching out or being unable to move cancels the charge.
  // Fly/Sky Attack/Bounce, Dig and Dive also make the user semi-invulnerable (chargeState);
  // only moves with a matching chargeHit list can hit them (Gust, Earthquake, Surf, ...).
  fly: { charge: true, chargeState: 'air' as const },
  dig: { charge: true, chargeState: 'ground' as const },
  dive: { charge: true, chargeState: 'water' as const },
  bounce: { charge: true, chargeState: 'air' as const, status: 'paralysis', statusChance: 30 },
  'sky-attack': { charge: true, chargeState: 'air' as const },
  'solar-beam': { charge: true, sunSkip: true, note: 'Fires immediately in sunny weather.' },
  'razor-wind': { charge: true },
  'skull-bash': { charge: true },
  'hyper-beam': { recharge: true, note: 'The user must recharge on the next turn.' },
  'gust': { chargeHit: ['air'] as const, chargeHitDouble: true },
  twister: { chargeHit: ['air'] as const, chargeHitDouble: true },
  thunder: { chargeHit: ['air'] as const },
  hurricane: { chargeHit: ['air'] as const },
  'sky-uppercut': { chargeHit: ['air'] as const },
  earthquake: { chargeHit: ['ground'] as const, chargeHitDouble: true },
  magnitude: { chargeHit: ['ground'] as const, chargeHitDouble: true, note: 'Variable power in the real games; fixed here.' },
  surf: { chargeHit: ['water'] as const, chargeHitDouble: true },
  whirlpool: { chargeHit: ['water'] as const },

  // ---- trapping moves: approximated as plain hits
  'wrap': { note: 'Traps the target in the real games; used as a plain hit here.' },
  'bind': { note: 'Traps the target in the real games; used as a plain hit here.' },
  'fire-spin': { note: 'Traps the target in the real games; used as a plain hit here.' },
  'clamp': { note: 'Traps the target in the real games; used as a plain hit here.' },
  'constrict': { note: 'Traps the target in the real games; used as a plain hit here.' },

  // ---- explosion: the user faints in the real games; full recoil is the closest engine effect
  'self-destruct': { recoil: 1, note: 'Faints the user in the real games; approximated as full recoil.' },
  'explosion': { recoil: 1, note: 'Faints the user in the real games; approximated as full recoil.' },

  // ---- recoil (Gen-1 fractions)
  'take-down': { recoil: 1 / 4 },
  'double-edge': { recoil: 1 / 4, note: '1/3 recoil in the modern games; 1/4 (the Gen-1 value) here.' },
  'submission': { recoil: 1 / 4 },
  'jump-kick': { recoil: 1 / 8, note: 'Damages the user only on a miss in the real games; small recoil here.' },
  'high-jump-kick': { recoil: 1 / 8, note: 'Damages the user only on a miss in the real games; small recoil here.' },

  // ---- drain
  absorb: { drain: 1 / 2 },
  'mega-drain': { drain: 1 / 2 },
  'leech-life': { drain: 1 / 2 },
  'dream-eater': { drain: 1 / 2, note: 'Only works on sleeping targets in the real games; used as a plain drain here.' },
  'beat-up': { power: 25, note: 'Hits once per conscious teammate in the real games; a single weaker hit here.' },

  // ---- healing
  recover: { heal: 1 / 2 },
  'soft-boiled': { heal: 1 / 2 },
  rest: { heal: 1 / 2, note: 'Heals fully and puts the user to sleep in the real games; approximated as a 50% heal.' },
  'heal-pulse': { target: 'ally', heal: 1 / 2, note: 'Can also heal an opponent in the real games; used as an ally-only heal here.' },

  // ---- protection (added: no Gen-1 move protects, but the engine keeps the mechanic)
  protect: { protect: true },
  detect: { protect: true },

  // ---- weather (added; the engine's four weathers)
  'sunny-day': { weather: 'heatwave' satisfies WeatherName as WeatherName, target: 'field' },
  'rain-dance': { weather: 'downpour' satisfies WeatherName as WeatherName, target: 'field' },
  sandstorm: { weather: 'duststorm' satisfies WeatherName as WeatherName, target: 'field' },
  hail: { weather: 'frostfall' satisfies WeatherName as WeatherName, target: 'field' },

  // ---- screen moves: team-wide in the real games; approximated as self boosts
  'light-screen': { target: 'self', selfBoosts: { spd: 1 }, note: 'Protects the whole team in the real games; approximated as a self boost.' },
  reflect: { target: 'self', selfBoosts: { def: 1 }, note: 'Protects the whole team in the real games; approximated as a self boost.' },

  // ---- confusion (volatile) is not implemented: closest existing effect is an accuracy drop
  supersonic: { boosts: { accuracy: -1 }, note: 'Causes confusion in the real games; approximated as lowering accuracy.' },
  'confuse-ray': { boosts: { accuracy: -1 }, note: 'Causes confusion in the real games; approximated as lowering accuracy.' },
  confusion: { boosts: { accuracy: -1 }, boostChance: 10, note: 'May confuse in the real games; approximated as a 10% accuracy drop.' },
  psybeam: { boosts: { accuracy: -1 }, boostChance: 10, note: 'May confuse in the real games; approximated as a 10% accuracy drop.' },

  // ---- stat moves (modern values where they differ from Gen 1)
  growth: { selfBoosts: { spa: 1, spd: 1 }, note: 'Raises the Gen-1 Special stat (both Sp. Atk and Sp. Def); kept here.' },
  'defense-curl': { selfBoosts: { def: 1 }, note: 'Also protects against crits in the real games; approximated as a Defense boost.' },

  // ---- no-op (authentic)
  splash: { note: 'Does nothing — just like in the real games.' },

  // ---- Ditto's signature: copying the target is impossible, closest effect is a full stat-up
  // (kept so Ditto keeps its identity; learnset otherwise padded with basic moves).
  transform: { target: 'self', selfBoosts: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 }, note: 'Copies the target in the real games; approximated as raising every stat.' },
};

// Flinch moves: flinchChance comes from the dataset's effect_chance via the effect-id handlers.
// Damaging moves with a secondary status (chance from the dataset):
const STATUS_DAMAGING: Record<string, StatusName> = {
  'body-slam': 'paralysis', lick: 'paralysis', 'tri-attack': 'paralysis',
  thunderbolt: 'paralysis', thunder: 'paralysis', 'thunder-shock': 'paralysis',
  ember: 'burn', 'fire-punch': 'burn', flamethrower: 'burn', 'fire-blast': 'burn',
  'poison-sting': 'poison', sludge: 'poison', smog: 'poison', twineedle: 'poison',
  blizzard: 'freeze', 'ice-beam': 'freeze',
};
// Status-only moves (category status) and their status:
const STATUS_ONLY: Record<string, StatusName> = {
  'thunder-wave': 'paralysis', 'stun-spore': 'paralysis', glare: 'paralysis',
  'poison-gas': 'poison', 'poison-powder': 'poison', toxic: 'poison',
  sing: 'sleep', hypnosis: 'sleep', 'sleep-powder': 'sleep', 'lovely-kiss': 'sleep', spore: 'sleep',
};
// Stat-lowering moves aimed at the target (status category):
const TARGET_BOOSTS: Record<string, Partial<Record<'atk' | 'def' | 'spe' | 'accuracy', number>>> = {
  growl: { atk: -1 }, 'tail-whip': { def: -1 }, leer: { def: -1 }, screech: { def: -2 },
  'sand-attack': { accuracy: -1 }, flash: { accuracy: -1 }, smokescreen: { accuracy: -1 },
  'string-shot': { spe: -1 },
};
// Stat-lowering secondary effects on damaging moves (with a percent chance):
const DAMAGING_BOOSTS: Record<string, Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>>> = {
  'aurora-beam': { atk: -1 }, bubble: { spe: -1 }, 'bubble-beam': { spe: -1 },
  psychic: { spd: -1 }, acid: { spd: -1 },
};
// Self stat-up moves (status category):
const SELF_BOOSTS: Record<string, Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'evasion', number>>> = {
  'swords-dance': { atk: 2 }, agility: { spe: 2 }, barrier: { def: 2 }, amnesia: { spd: 2 },
  'acid-armor': { def: 2 }, harden: { def: 1 }, withdraw: { def: 1 }, 'defense-curl': { def: 1 },
  meditate: { atk: 1 }, sharpen: { atk: 1 }, growth: { spa: 1, spd: 1 },
  minimize: { evasion: 2 }, 'double-team': { evasion: 1 },
  'light-screen': { spd: 1 }, reflect: { def: 1 }, transform: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 },
};
// High critical-hit ratio moves (Gen 1):
const CRIT_MOVES = new Set(['karate-chop', 'slash', 'razor-leaf', 'crabhammer']);
// Moves that flinch in the real games, with their flinch chances (effect_chance in the dataset
// for effect ids 32/151/147; fixed values for the Gen-1 moves whose chance is not in the dataset).
const FLINCH_MOVES: Record<string, number> = {
  bite: 30, headbutt: 30, 'bone-club': 10, 'hyper-fang': 10, 'rock-slide': 30, stomp: 30,
  'rolling-kick': 30, 'sky-attack': 30, 'iron-head': 30, 'zen-headbutt': 20, 'ice-fang': 10,
  'thunder-fang': 10, 'fire-fang': 10, 'dragon-rush': 20, 'waterfall': 20, snore: 30, bump: 0,
};
// Added moves (later-generation, so the engine's mechanics stay covered by the real move set):
const ADDITIONS = [
  'sunny-day', 'rain-dance', 'sandstorm', 'hail', // weather
  'protect', 'detect', // protection
  'dazzling-gleam', 'moonblast', 'play-rough', 'disarming-voice', // Fairy
  'mach-punch', 'bullet-punch', 'aqua-jet', 'extreme-speed', 'shadow-sneak', // priority
  'heal-pulse', // ally healing (Doubles)
];

// ---------------------------------------------------------------- effect-id handlers
// Moves beyond Gen 1 are mapped by their dataset effect id (move_effect_prose). `chance` takes the
// percent from the move's effect_chance; `scale` multiplies power for multi-hit approximations.
interface EffHandler {
  eff?: Partial<MoveData>;
  /** Percent chance for the handler's status/boosts (from effect_chance). */
  chance?: boolean;
  /** Power multiplier for multi-hit approximations (single hit with the combined power). */
  scale?: number;
  power?: number;
  note?: string;
  deny?: boolean;
}
const CONFUSE_NOTE = 'Confuses in the real games; approximated as lowering accuracy.';
const EFFECT_ID: Record<number, EffHandler> = {
  // chance-based statuses
  3: { eff: { status: 'poison' }, chance: true },
  203: { eff: { status: 'poison' }, chance: true, note: 'Badly poisons in the real games; regular poison here.' },
  5: { eff: { status: 'burn' }, chance: true },
  126: { eff: { status: 'burn' }, chance: true },
  201: { eff: { status: 'burn', critStage: 1 }, chance: true },
  6: { eff: { status: 'freeze' }, chance: true },
  261: { eff: { status: 'freeze' }, chance: true },
  7: { eff: { status: 'paralysis' }, chance: true },
  153: { eff: { status: 'paralysis' }, chance: true },
  372: { eff: { status: 'paralysis' }, chance: true },
  330: { eff: { status: 'sleep' }, chance: true },
  37: { eff: { status: 'paralysis' }, chance: true, note: 'Random status in the real games; paralysis here.' },
  // target stat drops (chance)
  69: { eff: { boosts: { atk: -1 } }, chance: true },
  396: { eff: { boosts: { atk: -1 } }, chance: true },
  70: { eff: { boosts: { def: -1 } }, chance: true },
  397: { eff: { boosts: { def: -1 } }, chance: true },
  470: { eff: { boosts: { def: -1 } }, chance: true },
  71: { eff: { boosts: { spe: -1 } }, chance: true },
  21: { eff: { boosts: { spe: -1 } }, chance: true },
  331: { eff: { boosts: { spe: -1 } }, chance: true },
  72: { eff: { boosts: { spa: -1 } }, chance: true },
  358: { eff: { boosts: { spa: -1 } }, chance: true },
  73: { eff: { boosts: { spd: -1 } }, chance: true },
  469: { eff: { boosts: { spd: -1 } }, chance: true },
  74: { eff: { boosts: { accuracy: -1 } }, chance: true },
  24: { eff: { boosts: { accuracy: -1 } }, chance: true },
  25: { eff: { boosts: { evasion: -1 } }, chance: true },
  77: { eff: { boosts: { accuracy: -1 } }, chance: true, note: CONFUSE_NOTE },
  334: { eff: { boosts: { accuracy: -1 } }, chance: true, note: CONFUSE_NOTE },
  268: { eff: { boosts: { accuracy: -1 } }, chance: true, note: CONFUSE_NOTE },
  272: { eff: { boosts: { spd: -2 } }, chance: true },
  297: { eff: { boosts: { spd: -2 } }, chance: true },
  // self boosts
  140: { eff: { selfBoosts: { atk: 1 } }, chance: true },
  139: { eff: { selfBoosts: { def: 1 } }, chance: true },
  277: { eff: { selfBoosts: { spa: 1 } }, chance: true },
  141: { eff: { selfBoosts: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 } }, chance: true },
  375: { eff: { selfBoosts: { atk: 1 } } },
  296: { eff: { selfBoosts: { spe: 1 } } },
  468: { eff: { selfBoosts: { spe: 1 } }, note: 'Form-dependent typing is not modeled.' },
  443: { eff: { selfBoosts: { spe: 1, def: -1 } }, scale: 3 },
  205: { eff: { selfBoosts: { spa: -2 } } },
  230: { eff: { selfBoosts: { def: -1, spd: -1 } } },
  183: { eff: { selfBoosts: { atk: -1, def: -1 } } },
  335: { eff: { selfBoosts: { def: -1, spd: -1, spe: -1 } } },
  219: { eff: { selfBoosts: { spe: -1 } } },
  405: { eff: { selfBoosts: { def: -1 } } },
  // multi-hit (single hit with combined power)
  30: { scale: 3 },
  361: { scale: 3 },
  45: { scale: 2 },
  78: { scale: 2, eff: { status: 'poison' }, chance: true },
  105: { scale: 3 },
  486: { scale: 3, eff: { critStage: 3 } },
  450: { scale: 2 },
  // crits / drain / recoil
  44: { eff: { critStage: 1 } },
  210: { eff: { critStage: 1, status: 'poison' }, chance: true },
  289: { eff: { critStage: 3 } },
  4: { eff: { drain: 1 / 2 } },
  9: { eff: { drain: 1 / 2 } },
  349: { eff: { drain: 3 / 4 } },
  346: { eff: { drain: 1 / 2 } },
  49: { eff: { recoil: 1 / 4 } },
  199: { eff: { recoil: 1 / 3 } },
  254: { eff: { recoil: 1 / 3, status: 'burn' }, chance: true },
  263: { eff: { recoil: 1 / 3, status: 'paralysis' }, chance: true },
  270: { eff: { recoil: 1 / 2 } },
  46: { eff: { recoil: 1 / 8 }, note: 'Crash recoil only on a miss in the real games; small recoil here.' },
  8: { eff: { recoil: 1 }, note: 'Faints the user in the real games; approximated as full recoil.' },
  321: { power: 80, eff: { recoil: 1 }, note: 'Deals damage equal to the user\'s remaining HP and faints in the real games; approximated.' },
  // charge / recharge (implemented by the engine)
  81: { eff: { recharge: true } },
  40: { eff: { charge: true } },
  152: { eff: { charge: true } },
  156: { eff: { charge: true, chargeState: 'air' } },
  256: { eff: { charge: true, chargeState: 'water' } },
  257: { eff: { charge: true, chargeState: 'ground' } },
  264: { eff: { charge: true, chargeState: 'air' } },
  273: { eff: { charge: true } },
  76: { eff: { charge: true } },
  146: { eff: { charge: true }, note: 'Defense boost on the charge turn is not applied.' },
  332: { eff: { charge: true, status: 'paralysis' }, chance: true },
  333: { eff: { charge: true, status: 'burn' }, chance: true },
  475: { eff: { charge: true }, note: 'Sp. Attack boost on the charge turn is not applied.' },
  149: { eff: { charge: true }, note: 'Hits two turns later in the real games; charged for one turn here.' },
  // semi-invulnerability interactions
  150: { eff: { chargeHit: ['air'], chargeHitDouble: true } },
  148: { eff: { chargeHit: ['ground'], chargeHitDouble: true } },
  258: { eff: { chargeHit: ['water'], chargeHitDouble: true } },
  127: { eff: { chargeHit: ['ground'], chargeHitDouble: true } },
  262: { eff: { chargeHit: ['water'] } },
  // fixed / approximate power
  39: { power: 150, note: 'One-hit KO in the real games; approximated as a very strong, very inaccurate hit.' },
  41: { power: 90, note: 'Cuts the target\'s HP in half in the real games; approximated as a strong hit.' },
  42: { power: 20, note: 'Fixed damage in the real games; approximated as a normal hit.' },
  131: { power: 20, note: 'Fixed damage in the real games; approximated as a normal hit.' },
  88: { power: 50, note: 'Deals damage equal to the user\'s level in the real games; approximated as a normal hit.' },
  89: { power: 50, note: 'Deals damage based on the user\'s level in the real games; approximated as a normal hit.' },
  // special damage rules implemented by the engine
  283: { eff: { hitsPhysicalDefense: true } },
  466: { eff: { usesDefense: true } },
  304: { eff: { ignoreStages: true }, note: 'Ignores stat changes in the real games; implemented here.' },
  // conditions not modeled — plain hit with a note
  229: { note: 'Switches the user out in the real games; not modeled here.' },
  249: { suckerPunch: true },
  159: { fakeOut: true, flinchChance: 100 },
  383: { fakeOut: true, flinchChance: 100 },
  93: { note: 'Only works while asleep in the real games; a plain hit here.' },
  476: { note: 'Switches between physical and special in the real games; a plain hit here.' },
  298: { note: 'Uses the target\'s Attack in the real games; a normal hit here.' },
  338: { note: 'Counts as both Fighting and Flying in the real games; a plain hit here.' },
  204: { note: 'Type and power change with the weather in the real games; a plain hit here.' },
  293: { note: 'Only hits Pokémon sharing the user\'s type in the real games; a plain hit here.' },
  155: { note: 'Hits once per conscious teammate in the real games; a plain hit here.' },
  342: { note: 'Raises Attack only on a KO in the real games; a plain hit here.' },
  394: { note: 'Heals allies in the real games; a plain hit here.' },
  // item-dependent — denied
  // berry-dependent damaging moves: keep as plain hits, drop the berry interaction
  225: { note: 'Eats the target\'s Berry in the real games; a plain hit here.' },
  483: { note: 'Fails against itemless targets in the real games; a plain hit here.' },
  106: { note: 'Steals the target\'s held item in the real games; a plain hit here.' },
  189: { note: 'Knocks the target\'s item away in the real games; a plain hit here.' },
  315: { note: 'Destroys the target\'s Berry in the real games; a plain hit here.' },
  155: { note: 'Hits once per conscious teammate in the real games; a plain hit here.' },
  // berry/item dependent — denied entirely
  223: { deny: true },
  234: { deny: true },
};

// Status-move effect ids (mapped like above; unlisted ones deny the move).
const STATUS_EFFECT_ID: Record<number, EffHandler> = {
  86: {}, // no effect (Splash) — allowed as a no-op
  2: { eff: { status: 'sleep' } },
  67: { eff: { status: 'poison' } },
  34: { eff: { status: 'poison' }, note: 'Badly poisons in the real games; regular poison here.' },
  68: { eff: { status: 'paralysis' } },
  168: { eff: { status: 'burn' } },
  50: { eff: { boosts: { accuracy: -1 } }, note: CONFUSE_NOTE },
  200: { eff: { boosts: { accuracy: -1 } }, note: CONFUSE_NOTE },
  33: { eff: { heal: 1 / 2 } },
  215: { eff: { heal: 1 / 2 } },
  133: { eff: { heal: 1 / 2 }, note: 'Heals more in certain weather in the real games; fixed here.' },
  382: { eff: { heal: 1 / 2 }, note: 'Heals more in sandstorms in the real games; fixed here.' },
  180: { eff: { heal: 1 / 2 }, note: 'Heals at the end of the next turn in the real games; immediately here.' },
  310: { eff: { target: 'ally', heal: 1 / 2 }, note: 'Can also heal an opponent in the real games; ally-only here.' },
  11: { eff: { selfBoosts: { atk: 1 } } },
  51: { eff: { selfBoosts: { atk: 2 } } },
  59: { eff: { boosts: { atk: -2 } } },
  12: { eff: { selfBoosts: { def: 1 } } },
  157: { eff: { selfBoosts: { def: 1 } } },
  52: { eff: { selfBoosts: { def: 2 } } },
  329: { eff: { selfBoosts: { def: 3 } } },
  53: { eff: { selfBoosts: { spe: 2 } } },
  285: { eff: { selfBoosts: { spe: 2 } }, note: 'Also halves the user\'s weight in the real games.' },
  54: { eff: { selfBoosts: { spa: 2 } } },
  322: { eff: { selfBoosts: { spa: 3 } } },
  55: { eff: { selfBoosts: { spd: 2 } } },
  17: { eff: { selfBoosts: { evasion: 1 } } },
  109: { eff: { selfBoosts: { evasion: 2 } } },
  207: { eff: { selfBoosts: { def: 1, spd: 1 } } },
  209: { eff: { selfBoosts: { atk: 1, def: 1 } } },
  212: { eff: { selfBoosts: { spa: 1, spd: 1 } } },
  213: { eff: { selfBoosts: { atk: 1, spe: 1 } } },
  313: { eff: { selfBoosts: { atk: 1, spe: 2 } } },
  317: { eff: { selfBoosts: { atk: 1, spa: 1 } } },
  328: { eff: { selfBoosts: { atk: 1, spa: 1 } } },
  291: { eff: { selfBoosts: { spa: 1, spd: 1, spe: 1 } } },
  323: { eff: { selfBoosts: { atk: 1, def: 1, accuracy: 1 } } },
  278: { eff: { selfBoosts: { atk: 1, accuracy: 1 } } },
  309: { eff: { selfBoosts: { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 } }, note: 'Prevents switching out in the real games; not modeled here.' },
  175: { eff: { selfBoosts: { spd: 1 } }, note: 'Doubles the next Electric move in the real games; not modeled here.' },
  169: { eff: { boosts: { atk: -2, spa: -2 } }, note: 'Faints the user in the real games; not modeled here.' },
  19: { eff: { boosts: { atk: -1 } } },
  357: { eff: { boosts: { atk: -1 } } },
  365: { eff: { boosts: { atk: -1 } } },
  20: { eff: { boosts: { def: -1 } } },
  60: { eff: { boosts: { def: -2 } } },
  61: { eff: { boosts: { spe: -2 } } },
  62: { eff: { boosts: { spa: -2 } } },
  63: { eff: { boosts: { spd: -2 } } },
  206: { eff: { boosts: { atk: -1, def: -1 } } },
  344: { eff: { boosts: { atk: -1, spa: -1 } } },
  412: { eff: { boosts: { atk: -1, spa: -1 } } },
  24: { eff: { boosts: { accuracy: -1 } } },
  25: { eff: { boosts: { evasion: -1 } } },
  112: { eff: { protect: true } },
  356: { eff: { protect: true }, note: 'Also poisons contact attackers in the real games; not modeled here.' },
  362: { eff: { protect: true }, note: 'Also damages contact attackers in the real games; not modeled here.' },
  472: { eff: { protect: true }, note: 'Also lowers contact attackers\' Attack in the real games; not modeled here.' },
  36: { eff: { target: 'self', selfBoosts: { spd: 1 } }, note: 'Protects the whole team in the real games; approximated as a self boost.' },
  66: { eff: { target: 'self', selfBoosts: { def: 1 } }, note: 'Protects the whole team in the real games; approximated as a self boost.' },
  188: { eff: { status: 'sleep' }, note: 'Puts the target to sleep at the end of the next turn in the real games; immediately here.' },
};

// ---------------------------------------------------------------- load dataset
const types = table('types.csv');
const typeName = (id: number): TypeName => {
  const idf = types.find((r) => +r.id === id)!.identifier;
  return (idf[0]!.toUpperCase() + idf.slice(1)) as TypeName;
};
const pokemon = table('pokemon.csv').filter((r) => +r.id >= 1 && +r.id <= 1025);
const speciesNames = table('pokemon_species_names.csv').filter((r) => +r.local_language_id === 9);
const pokemonTypes = table('pokemon_types.csv');
const pokemonStats = table('pokemon_stats.csv');
const movesCsv = table('moves.csv');
const pokemonMoves = table('pokemon_moves.csv');
const flavor = table('move_flavor_text.csv').filter((r) => +r.language_id === 9);
const FLAVOR_VG = [27, 26, 25, 24, 23, 20, 19, 18, 17, 16, 15, 14, 11, 10, 9, 8, 7, 6, 5, 4, 3];

// ---------------------------------------------------------------- build move list
// Every move any of the 151 species can learn in ANY game (Gen 1 through the latest), so the
// movepools include modern staples like Dragon Dance, Outrage, Shadow Ball and Energy Ball.
const include = new Set(pokemonMoves.filter((r) => +r.pokemon_id >= 1 && +r.pokemon_id <= 1025).map((r) => +r.move_id));
const byId = new Map(movesCsv.map((r) => [+r.id, r]));
const TARGET_MAP: Record<string, MoveData['target'] | null> = {
  '10': 'opponent', '2': 'opponent', '8': 'opponent', '1': 'opponent', // selected / me-first / random / specific-move
  '11': 'allOpponents', '9': 'allAdjacent', '14': 'allAdjacent',
  '7': 'self', '5': 'ally', '3': 'ally',
  '4': 'userSide', '12': 'field', '13': 'userAndAllies',
  // hazards and other unsupported targets: the move gets denied
  '6': 'foeSide', '15': 'userAndAllies', '16': null,
};
const titleCase = (idf: string) => idf.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
const cleanText = (t: string) => t.replace(/\f/g, ' ').replace(/\s+/g, ' ').trim();

function moveDescription(id: number, note?: string): string {
  const rows = flavor.filter((r) => +r.move_id === id && !/^This move can/.test(r.flavor_text))
    .sort((a, b) => FLAVOR_VG.indexOf(+a.version_group_id) - FLAVOR_VG.indexOf(+b.version_group_id));
  let text = rows.length ? cleanText(rows[0]!.flavor_text) : '';
  if (note) text = text ? `${text} (${note})` : note;
  return text.length > 200 ? text.slice(0, 197) + '…' : text;
}

const EFFECT_KEYS = ['critStage', 'drain', 'recoil', 'heal', 'status', 'statusChance', 'boosts', 'selfBoosts', 'boostChance', 'weather', 'protect', 'charge', 'sunSkip', 'recharge', 'chargeState', 'chargeHit', 'chargeHitDouble', 'hitsPhysicalDefense', 'usesDefense', 'ignoreStages'] as const;
const denied: string[] = [];
const variablePower: string[] = [];

const moveList: MoveData[] = [];
for (const id of [...include].sort((a, b) => a - b)) {
  const m = byId.get(id)!;
  const idf = m.identifier;
  if (DENY.has(idf)) continue;
  const target = TARGET_MAP[m.target_id];
  if (target === undefined) throw new Error(`No target mapping for ${idf} (target_id ${m.target_id})`);
  if (target === null) {
    denied.push(idf);
    continue;
  }
  const category = m.damage_class_id === '1' ? 'status' : m.damage_class_id === '2' ? 'physical' : 'special';
  const type = typeName(+m.type_id);
  if (category === 'status' && STATUS_DAMAGING[idf]) throw new Error(`${idf}: damaging-status map vs status category`);
  const mechName = MECH_BY_NAME[idf];
  const mechEffect = MECH_BY_EFFECT[+m.effect_id];
  const eff = mechName || mechEffect ? {} : EFFECTS[idf] ?? {};
  const move: MoveData = {
    id: idf,
    name: titleCase(idf),
    type,
    category,
    power: eff.power ?? (category === 'status' ? 0 : +m.power || 0),
    accuracy: m.accuracy === '' || m.accuracy === '0' ? true : +m.accuracy,
    pp: +m.pp,
    priority: +m.priority,
    target: eff.target ?? target,
  };
  let note = eff.note;
  // Apply the curated engine effects first so the checks below see the final move.
  if (category === 'status' && STATUS_ONLY[idf]) move.status = STATUS_ONLY[idf];
  if (category === 'status' && TARGET_BOOSTS[idf]) move.boosts = TARGET_BOOSTS[idf];
  if (category !== 'status') {
    if (STATUS_DAMAGING[idf]) {
      move.status = STATUS_DAMAGING[idf]!;
      move.statusChance = +m.effect_chance;
      if (!move.statusChance) throw new Error(`${idf}: status without a chance`);
    }
    if (DAMAGING_BOOSTS[idf]) {
      move.boosts = DAMAGING_BOOSTS[idf];
      move.boostChance = +m.effect_chance;
    }
  }
  for (const k of EFFECT_KEYS) {
    const v = eff[k];
    if (v !== undefined && k !== 'target') (move as unknown as Record<string, unknown>)[k] = v;
  }
  // Later-generation moves: map the dataset's effect id to an engine effect.
  const eh = category === 'status' ? STATUS_EFFECT_ID[+m.effect_id] : EFFECT_ID[+m.effect_id];
  if (eh?.deny) {
    denied.push(idf);
    continue;
  }
  if (!EFFECTS[idf] && eh && !mechName && !mechEffect) {
    if (eh.power !== undefined) move.power = eh.power;
    if (eh.scale && move.power) move.power = Math.round(move.power * eh.scale);
    if (eh.eff) {
      for (const [k, v] of Object.entries(eh.eff)) {
        if (k === 'target') { move.target = v as MoveData['target']; continue; }
        (move as unknown as Record<string, unknown>)[k] = v;
      }
      if (eh.chance) {
        const pct = +m.effect_chance || 100;
        if (move.status && !move.statusChance) move.statusChance = pct;
        if (move.boosts && !move.boostChance) move.boostChance = pct;
      }
    }
    if (eh.note && !note) note = eh.note;
  }
  // Real battle mechanics (flinch, confusion, multi-hit, field effects, special effects...).
  const mech = { ...(mechEffect ?? {}), ...(mechName ?? {}) };
  const hasMech = Object.keys(mech).length > 0;
  if (hasMech) {
    const { note: mechNote, chance: _chance, ...fields } = mech;
    void _chance;
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'target') { move.target = v as MoveData['target']; continue; }
      if ((k === 'flinchChance' || k === 'confuseChance') && v === -1) { (move as unknown as Record<string, unknown>)[k] = +m.effect_chance || 100; continue; }
      (move as unknown as Record<string, unknown>)[k] = v;
    }
    note = mechNote;
  }
  if (category === 'status') {
    if (SELF_BOOSTS[idf] && !mech.field && !mech.hazard && !mech.protectKind && !mech.special) {
      move.selfBoosts = SELF_BOOSTS[idf];
      if (move.target !== 'self') throw new Error(`${idf}: self boosts but target ${move.target}`);
    }
    if (!hasMech && !move.protect && !move.weather && !move.heal && !move.boosts && !move.selfBoosts && !move.status && !EFFECT_ID[+m.effect_id] && !STATUS_EFFECT_ID[+m.effect_id]) {
      denied.push(idf);
      continue;
    }
    if (move.target === 'field' && !move.weather && !move.field && !move.special) { denied.push(idf); continue; }
  } else {
    if (!move.power) {
      move.power = 60;
      if (!hasMech) {
        note = note ?? 'Variable power in the real games; fixed here.';
        variablePower.push(idf);
      }
    }
    if (move.target === 'field' || move.target === 'ally') { denied.push(idf); continue; }
  }
  if (CRIT_MOVES.has(idf)) move.critStage = 1;
  move.description = moveDescription(id, note);
  moveList.push(move);
}

// ---------------------------------------------------------------- abilities
// Real abilities per species (pokemon_abilities.csv), filtered to the ones the engine implements.
// Each entry: display name + a description that states the trigger (and any simplification).
type AbilityDef = { name: string; description: string };
const ABILITY_DEFS: Record<string, AbilityDef> = {
  'inner-focus': { name: 'Inner Focus', description: 'The creature cannot be made to flinch.' },
  'steadfast': { name: 'Steadfast', description: 'Speed rises by one stage each time the creature flinches.' },
  'run-away': { name: 'Run Away', description: 'Has no effect in this game: there are no wild battles.' },
  'pressure': { name: 'Pressure', description: 'A move that targets this creature costs the user 1 extra PP (once per use, even for spread moves and the holder\'s own moves; Struggle and PP-free copies are exempt).' },
  'own-tempo': { name: 'Own Tempo', description: "The creature cannot be confused." },
  'oblivious': { name: 'Oblivious', description: "The creature cannot be taunted or infatuated." },
  'cute-charm': { name: 'Cute Charm', description: 'Has no effect in this game: infatuation is not modeled.' },
  'infiltrator': { name: 'Infiltrator', description: "The creature's moves ignore the foe's screens (Reflect, Light Screen, Aurora Veil) and Substitute." },
  'anticipation': { name: 'Anticipation', description: "Has no effect in this game: learning the foe's moves has no gameplay effect here." },
  'forewarn': { name: 'Forewarn', description: "Has no effect in this game: learning the foe's moves has no gameplay effect here." },
  'stakeout': { name: 'Stakeout', description: 'Has no effect in this game: switch-in tracking is not modeled.' },
  'illuminate': { name: 'Illuminate', description: 'Has no effect in this game: there are no wild battles.' },
  'honey-gather': { name: 'Honey Gather', description: 'Has no effect in this game: there is no out-of-battle gathering.' },
  'pickup': { name: 'Pickup', description: 'Has no effect in this game: there is no out-of-battle item pickup.' },
  'rivalry': { name: 'Rivalry', description: 'Has no effect in this game: creatures have no genders in this game.' },
  'stench': { name: 'Stench', description: '10% chance to make the target flinch when the creature hits with a damaging move. (Contact-only in the real games; approximated as all damaging hits.)' },
  'slow-start': { name: 'Slow Start', description: 'Has no effect in this game: temporary form/timer tracking is not modeled.' },
  'truant': { name: 'Truant', description: "The creature can only act every other turn." },
  'flower-veil': { name: 'Flower Veil', description: 'Has no effect in this game: ally protection is not modeled.' },
  'aroma-veil': { name: 'Aroma Veil', description: 'Has no effect in this game: ally protection is not modeled.' },
  'shadow-tag': { name: 'Shadow Tag', description: "Opposing creatures cannot switch out (except Ghost types and other Shadow Tag holders)." },
  'arena-trap': { name: 'Arena Trap', description: "Grounded opposing creatures cannot switch out (Ghost types excepted)." },
  'magnet-pull': { name: 'Magnet Pull', description: "Opposing Steel types cannot switch out (Ghost types excepted)." },
  'suction-cups': { name: 'Suction Cups', description: "The creature cannot be forced out by Roar, Whirlwind, Dragon Tail or Circle Throw." },
  'stall': { name: 'Stall', description: 'Has no effect in this game: moving last has no extra effect.' },
  'analytic': { name: 'Analytic', description: "Moves deal 1.3x damage if the target has already moved this turn." },
  'wandering-spirit': { name: 'Wandering Spirit', description: 'Has no effect in this game: ability swapping is not modeled.' },
  'mummy': { name: 'Mummy', description: 'Has no effect in this game: ability spreading is not modeled.' },
  'lingering-aroma': { name: 'Lingering Aroma', description: 'Has no effect in this game: ability spreading is not modeled.' },
  'receiver': { name: 'Receiver', description: 'Has no effect in this game: ability copying is not modeled.' },
  'power-of-alchemy': { name: 'Power of Alchemy', description: 'Has no effect in this game: ability copying is not modeled.' },
  'imposter': { name: 'Imposter', description: "On entry, the creature transforms into the opposing creature, copying its types, stats, moves and ability." },
  'illusion': { name: 'Illusion', description: 'Has no effect in this game: disguising as another creature is not modeled.' },
  'forecast': { name: 'Forecast', description: 'Has no effect in this game: weather-based type changes are not modeled.' },
  'zen-mode': { name: 'Zen Mode', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'stance-change': { name: 'Stance Change', description: 'Has no effect in this game: form changes per move are not modeled.' },
  'shields-down': { name: 'Shields Down', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'schooling': { name: 'Schooling', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'hunger-switch': { name: 'Hunger Switch', description: 'Has no effect in this game: form changes per turn are not modeled.' },
  'ice-face': { name: 'Ice Face', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'disguise': { name: 'Disguise', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'zero-to-hero': { name: 'Zero to Hero', description: 'Has no effect in this game: form changes on switching out are not modeled.' },
  'commander': { name: 'Commander', description: 'Has no effect in this game: riding another creature is not modeled.' },
  'opportunist': { name: 'Opportunist', description: 'Has no effect in this game: copying stat boosts is not modeled.' },
  'cud-chew': { name: 'Cud Chew', description: 'Has no effect in this game: repeat berry consumption is not modeled.' },
  'mycelium-might': { name: 'Mycelium Might', description: 'Has no effect in this game: ignoring abilities with slower status moves is not modeled.' },
  'toxic-debris': { name: 'Toxic Debris', description: "When hit by a physical move, scatters Toxic Spikes on the attacker's side (up to 2 layers)." },
  'wind-rider': { name: 'Wind Rider', description: 'Has no effect in this game: wind moves are not flagged.' },
  'wind-power': { name: 'Wind Power', description: 'Has no effect in this game: being hit by wind moves is not flagged.' },
  'electromorphosis': { name: 'Electromorphosis', description: 'Has no effect in this game: charge tracking is not modeled.' },
  'ball-fetch': { name: 'Ball Fetch', description: 'Has no effect in this game: it only copies used items, which are not tracked.' },
  'gulp-missile': { name: 'Gulp Missile', description: 'Has no effect in this game: gulping and spitting is not modeled.' },
  'perish-body': { name: 'Perish Body', description: "When hit by a physical move, both the creature and the attacker get a 3-turn Perish count." },
  'screen-cleaner': { name: 'Screen Cleaner', description: "On entry, removes Reflect, Light Screen and Aurora Veil from both sides." },
  'stalwart': { name: 'Stalwart', description: 'Has no effect in this game: redirecting moves is not modeled.' },
  'propeller-tail': { name: 'Propeller Tail', description: 'Has no effect in this game: redirecting moves is not modeled.' },
  'guard-dog': { name: 'Guard Dog', description: 'Has no effect in this game: intimidate immunity (works) plus rivalry immunity (no genders) is partial.' },
  'poison-puppeteer': { name: 'Poison Puppeteer', description: 'Has no effect in this game: confusion is not modeled.' },
  'tera-shift': { name: 'Tera Shift', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'orichalcum-pulse': { name: 'Orichalcum Pulse', description: 'Has no effect in this game: terrains are not modeled.' },
  'hadron-engine': { name: 'Hadron Engine', description: "On entry, creates Electric Terrain for 5 turns." },
  'tablets-of-ruin': { name: 'Tablets of Ruin', description: "Other creatures' physical moves deal 0.75x damage while this creature is on the field." },
  'sword-of-ruin': { name: 'Sword of Ruin', description: "Physical hits against every other creature deal 1.33x damage while this creature is on the field." },
  'vessel-of-ruin': { name: 'Vessel of Ruin', description: "Other creatures' special moves deal 0.75x damage while this creature is on the field." },
  'beads-of-ruin': { name: 'Beads of Ruin', description: "Special hits against every other creature deal 1.33x damage while this creature is on the field." },
  'fairy-aura': { name: 'Fairy Aura', description: "Fairy moves from every creature on the field deal 4/3x damage (0.75x if Aura Break is out)." },
  'dark-aura': { name: 'Dark Aura', description: "Dark moves from every creature on the field deal 4/3x damage (0.75x if Aura Break is out)." },
  'aura-break': { name: 'Aura Break', description: "Reverses Fairy Aura and Dark Aura: their moves deal 0.75x instead." },
  'battery': { name: 'Battery', description: 'Has no effect in this game: ally power boosts are not modeled.' },
  'dancer': { name: 'Dancer', description: 'Has no effect in this game: copying dance moves is not modeled.' },
  'victory-star': { name: 'Victory Star', description: 'Has no effect in this game: ally accuracy boosts are not modeled.' },
  'plus': { name: 'Plus', description: 'Has no effect in this game: ally ability pairing is not modeled.' },
  'minus': { name: 'Minus', description: 'Has no effect in this game: ally ability pairing is not modeled.' },
  'light-metal': { name: 'Light Metal', description: "The creature weighs half as much (affects Heavy Slam, Heat Crash, Low Kick, Grass Knot)." },
  'heavy-metal': { name: 'Heavy Metal', description: "The creature weighs twice as much (affects Heavy Slam, Heat Crash, Low Kick, Grass Knot)." },
  'grass-pelt': { name: 'Grass Pelt', description: 'Has no effect in this game: terrains are not modeled.' },
  'healer': { name: 'Healer', description: 'Has no effect in this game: healing allies is only modeled for the Hospitality ability.' },
  'symbiosis': { name: 'Symbiosis', description: 'Has no effect in this game: passing items to allies is not modeled.' },
  'flower-gift': { name: 'Flower Gift', description: 'Has no effect in this game: form and ally changes are not modeled.' },
  'punk': { name: 'Punk', description: 'Has no effect in this game: the mechanic this ability needs is not modeled in this game.' },
  'cursed-body': { name: 'Cursed Body', description: "30% chance to empty the PP of the move that hits it. (Contact-only and disable-based in the real games; approximated as all physical hits emptying the move's PP.)" },
  'pickpocket': { name: 'Pickpocket', description: "When hit by a physical move, it takes the attacker's held item (if it has none and the attacker is not Sticky Hold)." },
  'magician': { name: 'Magician', description: "After damaging a target with a move, it takes the target's held item (if it has none and the target is not Sticky Hold)." },
  'shield-dust': { name: 'Shield Dust', description: "The creature does not receive the additional effects of the moves that hit it (status and stat-stage chances)." },
  'unnerve': { name: 'Unnerve', description: "Has no effect in this game: opponents still eat their berries normally." },
  'protosynthesis': { name: 'Protosynthesis', description: "Has no effect in this game: Booster Energy activation is not modeled." },
  'quark-drive': { name: 'Quark Drive', description: "Has no effect in this game: Booster Energy activation is not modeled." },
  'tangled-feet': { name: 'Tangled Feet', description: "Has no effect in this game: confusion is not modeled." },
  'friend-guard': { name: 'Friend Guard', description: "Has no effect in this game: ally damage reduction is not modeled." },
  'skill-link': { name: 'Skill Link', description: "Multi-hit moves always hit the maximum number of times. (Multi-hit moves are approximated as one combined hit here, so this has no extra effect.)" },
  'cloud-nine': { name: 'Cloud Nine', description: "Has no effect in this game: suppressing the weather is not modeled." },
  'magic-bounce': { name: 'Magic Bounce', description: "Stat-lowering moves aimed at this creature are reflected back at the user." },
  'wonder-skin': { name: 'Wonder Skin', description: "Has no effect in this game: blocking status moves by chance is not modeled." },
  'solid-rock': { name: 'Solid Rock', description: "Super-effective moves deal 3/4 damage to this creature instead of the usual reduction." },
  'corrosion': { name: 'Corrosion', description: "Can poison even Poison and Steel creatures with its status moves." },
  'grassy-surge': { name: 'Grassy Surge', description: "On entry, creates Grassy Terrain for 5 turns." },
  'filter': { name: 'Filter', description: "Super-effective moves deal 3/4 damage to this creature instead of the usual reduction." },
  'long-reach': { name: 'Long Reach', description: "Has no effect in this game: contact is not modeled." },
  'liquid-voice': { name: 'Liquid Voice', description: "Has no effect in this game: sound-based Water moves are not flagged." },
  'ripen': { name: 'Ripen', description: "Berries the creature eats have double their usual effect." },
  'neutralizing-gas': { name: 'Neutralizing Gas', description: "Has no effect in this game: suppressing other abilities is not modeled." },
  'electric-surge': { name: 'Electric Surge', description: "On entry, creates Electric Terrain for 5 turns." },
  'psychic-surge': { name: 'Psychic Surge', description: "On entry, creates Psychic Terrain for 5 turns." },
  'misty-surge': { name: 'Misty Surge', description: "On entry, creates Misty Terrain for 5 turns." },
  'cotton-down': { name: 'Cotton Down', description: "When hit, every other creature's Speed falls by one stage." },
  'air-lock': { name: 'Air Lock', description: "Has no effect in this game: suppressing the weather is not modeled." },
  'wimp-out': { name: 'Wimp Out', description: "Has no effect in this game: auto-switching below half HP is not modeled." },
  'emergency-exit': { name: 'Emergency Exit', description: "Has no effect in this game: auto-switching below half HP is not modeled." },
  'innards-out': { name: 'Innards Out', description: "When this creature faints, the attacker loses HP equal to the HP this creature had left." },
  'comatose': { name: 'Comatose', description: "Treated as having no special effect: the creature acts normally and cannot be statused." },
  'full-metal-body': { name: 'Full Metal Body', description: "Has no effect in this game: weather-based stat protection is not modeled." },
  'mirror-armor': { name: 'Mirror Armor', description: "Stat-lowering effects aimed at this creature are reflected back at the user." },
  'sticky-hold': { name: 'Sticky Hold', description: "Its item cannot be stolen by Pickpocket, Magician or similar effects." },
  'klutz': { name: 'Klutz', description: "Its held item has no effect." },
  'unburden': { name: 'Unburden', description: "Speed x2 once its held item has been used up." },
  'harvest': { name: 'Harvest', description: "In a Heatwave, 50% chance at the end of every turn to restore a berry it has eaten." },
  'cheek-pouch': { name: 'Cheek Pouch', description: "When it eats a berry, it also heals 1/3 of its max HP." },
  'moody': { name: 'Moody', description: "At the end of every turn, one of its stats rises by two stages and a different one falls by one stage." },
  'synchronize': { name: 'Synchronize', description: "When the creature is poisoned, burned or paralyzed, the attacker suffers the same status. (Only works for these three statuses.)" },
  'effect-spore': { name: 'Effect Spore', description: "30% chance to poison, paralyze or put to sleep the attacker when hit by a physical move. (Contact-only in the real games; approximated as all physical hits.)" },
  'poison-touch': { name: 'Poison Touch', description: "30% chance to poison the target when it hits with a physical move. (Contact-only in the real games; approximated as all physical hits.)" },
  'scrappy': { name: 'Scrappy', description: "Normal and Fighting moves can hit Ghost creatures." },
  'unaware': { name: 'Unaware', description: "Ignores the other creature's stat changes when calculating damage." },
  'simple': { name: 'Simple', description: "The creature's own stat stages count twice (a +1 boost acts like +2)." },
  'no-guard': { name: 'No Guard', description: "Every move used by or against this creature never misses." },
  'super-luck': { name: 'Super Luck', description: "The creature's moves have a higher critical-hit ratio (crit stage +1)." },
  'compound-eyes': { name: 'Compound Eyes', description: "The creature's moves have 1.3x accuracy." },
  'iron-fist': { name: 'Iron Fist', description: "Punch moves (Fire Punch, Drain Punch, ...) deal 1.2x damage. (Move names are matched; the real list is slightly larger.)" },
  'strong-jaw': { name: 'Strong Jaw', description: "Bite, Fang and Jaw moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'mega-launcher': { name: 'Mega Launcher', description: "Pulse and Aura moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'sharpness': { name: 'Sharpness', description: "Blade, Cutter, Slash and Sickle moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'punk-rock': { name: 'Punk Rock', description: "Sound-based moves (Voice/Sound/Chatter in the name) deal 1.3x damage, and such moves deal half damage to this creature." },
  'bulletproof': { name: 'Bulletproof', description: "Immune to ball and bomb moves (Ball or Bomb in the name)." },
  'soundproof': { name: 'Soundproof', description: "Immune to sound-based moves (Voice/Sound/Chatter in the name)." },
  'overcoat': { name: 'Overcoat', description: "Takes no weather chip damage and is immune to powder and spore moves." },
  'damp': { name: 'Damp', description: "Self-Destruct and Explosion cannot be used while this creature is on the field." },
  'mold-breaker': { name: 'Mold Breaker', description: "The creature's moves ignore the defending creature's ability." },
  'teravolt': { name: 'Teravolt', description: "The creature's moves ignore the defending creature's ability." },
  'turboblaze': { name: 'Turboblaze', description: "The creature's moves ignore the defending creature's ability." },
  'unseen-fist': { name: 'Unseen Fist', description: "Physical moves can hit creatures that are protected. (Contact-only in the real games; approximated as all physical hits.)" },
  'supersweet-syrup': { name: 'Supersweet Syrup', description: "On entry, every opponent's evasion falls by one stage." },
  'hospitality': { name: 'Hospitality', description: "Heals 1/4 of the ally's max HP when this creature enters battle. (Doubles only.)" },
  'costar': { name: 'Costar', description: "On entry, copies the stat stages of its ally. (Doubles only.)" },
  'soul-heart': { name: 'Soul-Heart', description: "Sp. Attack rises by one stage whenever this creature knocks another out." },
  'grim-neigh': { name: 'Grim Neigh', description: "Speed rises by one stage whenever this creature knocks another out." },
  'anger-shell': { name: 'Anger Shell', description: "When it drops below half HP, its Attack and Speed rise by one stage and its Defense and Sp. Defense fall by one stage." },
  'armor-tail': { name: 'Armor Tail', description: "Priority moves cannot hit this creature (or its allies in the real games)." },
  'thermal-exchange': { name: 'Thermal Exchange', description: "Attack rises by one stage when hit by a Fire move, and it cannot be burned." },
  'steam-engine': { name: 'Steam Engine', description: "Speed rises drastically when hit by a Water or Fire move." },
  'rocky-payload': { name: 'Rocky Payload', description: "Rock moves deal 1.5x damage." },
  'dragons-maw': { name: "Dragon's Maw", description: "Dragon moves deal 1.5x damage." },
  'steely-spirit': { name: 'Steely Spirit', description: "Steel moves deal 1.5x damage. (It also boosts allies in the real games; not modeled.)" },
  'multitype': { name: 'Multitype', description: "While holding a Plate, the creature becomes that Plate's type." },
  'rks-system': { name: 'RKS System', description: "While holding a Plate, the creature becomes that Plate's type." },
  'color-change': { name: 'Color Change', description: "The creature becomes the type of the move that last damaged it." },
  'trace': { name: 'Trace', description: "On entry, it copies a random opposing creature's battle ability." },
  'download': { name: 'Download', description: "On entry, its Attack or Sp. Attack rises by one stage, whichever hits the opposing creature's weaker defense." },
  'frisk': { name: 'Frisk', description: "On entry, it reveals the held items of the opposing creatures." },
  'sweet-veil': { name: 'Sweet Veil', description: "Cannot fall asleep." },
  'telepathy': { name: 'Telepathy', description: "Its ally's spread moves cannot hit it. (Doubles only.)" },
  'normalize': { name: 'Normalize', description: "All of the creature's moves become Normal-type." },
  'refrigerate': { name: 'Refrigerate', description: "The creature's Normal-type moves become Ice-type and deal 1.2x damage." },
  'pixilate': { name: 'Pixilate', description: "The creature's Normal-type moves become Fairy-type and deal 1.2x damage." },
  'aerilate': { name: 'Aerilate', description: "The creature's Normal-type moves become Flying-type and deal 1.2x damage." },
  'galvanize': { name: 'Galvanize', description: "The creature's Normal-type moves become Electric-type and deal 1.2x damage." },
  'power-spot': { name: 'Power Spot', description: "Has no effect in this game: ally power boosts are not modeled." },
  'transistor': { name: 'Transistor', description: "Electric moves deal 1.5x damage." },
  'seed-sower': { name: 'Seed Sower', description: "Has no effect in this game: terrains are not modeled." },
  'supreme-overlord': { name: 'Supreme Overlord', description: "When the creature enters battle, its Attack and Sp. Attack each rise 10% per fainted ally on its side this battle (a faint tally: revived allies that faint again count again). A faint while it is already out only takes effect at the next entry." },
  // weather setters (on entry)
  drizzle: { name: 'Drizzle', description: 'Summons a Downpour when this creature enters battle.' },
  drought: { name: 'Drought', description: 'Summons a Heatwave when this creature enters battle.' },
  'sand-stream': { name: 'Sand Stream', description: 'Summons a Duststorm when this creature enters battle.' },
  'snow-warning': { name: 'Snow Warning', description: 'Summons a Frostfall when this creature enters battle.' },
  // weather speed doubling
  'swift-swim': { name: 'Swift Swim', description: 'Speed x2 while a Downpour is active.' },
  chlorophyll: { name: 'Chlorophyll', description: 'Speed x2 while a Heatwave is active.' },
  'sand-rush': { name: 'Sand Rush', description: 'Speed x2 while a Duststorm is active.' },
  'slush-rush': { name: 'Slush Rush', description: 'Speed x2 while a Frostfall is active.' },
  // immunities
  levitate: { name: 'Levitate', description: 'Immune to Ground moves.' },
  'flash-fire': { name: 'Flash Fire', description: 'Immune to Fire moves.' },
  'water-absorb': { name: 'Water Absorb', description: 'Immune to Water moves and heals 1/4 of its max HP instead.' },
  'volt-absorb': { name: 'Volt Absorb', description: 'Immune to Electric moves and heals 1/4 of its max HP instead.' },
  'motor-drive': { name: 'Motor Drive', description: 'Immune to Electric moves; its Speed rises by one stage instead.' },
  'lightning-rod': { name: 'Lightning Rod', description: 'Immune to Electric moves; its Sp. Attack rises by one stage instead. (Redirecting single-target Electric moves is not modeled.)' },
  'sap-sipper': { name: 'Sap Sipper', description: 'Immune to Grass moves; its Attack rises by one stage instead.' },
  'storm-drain': { name: 'Storm Drain', description: 'Immune to Water moves; its Sp. Attack rises by one stage instead. (Redirecting single-target Water moves is not modeled.)' },
  'wonder-guard': { name: 'Wonder Guard', description: 'Only super-effective moves can hit this creature.' },
  // damage modifiers
  'huge-power': { name: 'Huge Power', description: 'Attack x2.' },
  'pure-power': { name: 'Pure Power', description: 'Attack x2.' },
  guts: { name: 'Guts', description: 'Attack x1.5 while the holder has any status; the burn attack drop does not apply.' },
  adaptability: { name: 'Adaptability', description: 'Same-type attack bonus is x2 instead of x1.5.' },
  technician: { name: 'Technician', description: 'Moves with 60 power or less deal 1.5x damage.' },
  'thick-fat': { name: 'Thick Fat', description: 'Fire and Ice moves deal half damage to this creature.' },
  heatproof: { name: 'Heatproof', description: 'Fire moves deal half damage to this creature (its own burn chip damage is normal).' },
  // on entry
  intimidate: { name: 'Intimidate', description: 'On entry, every opponent\'s Attack falls by one stage.' },
  // hit triggers
  sturdy: { name: 'Sturdy', description: 'If at full HP, the creature survives any single knockout hit with 1 HP. Can trigger again after being fully healed.' },
  multiscale: { name: 'Multiscale', description: 'Damage from incoming hits is halved while the creature is at full HP.' },
  stamina: { name: 'Stamina', description: 'Defense rises by one stage whenever the creature is hit.' },
  'weak-armor': { name: 'Weak Armor', description: 'When hit by a physical move, Speed rises and Defense fall by one stage each.' },
  'flame-body': { name: 'Flame Body', description: '30% chance to burn the attacker when hit by a physical move. (Contact-only in the real games; approximated as all physical hits.)' },
  static: { name: 'Static', description: '30% chance to paralyze the attacker when hit by a physical move. (Contact-only in the real games; approximated as all physical hits.)' },
  'poison-point': { name: 'Poison Point', description: '30% chance to poison the attacker when hit by a physical move. (Contact-only in the real games; approximated as all physical hits.)' },
  'rough-skin': { name: 'Rough Skin', description: 'The attacker loses 1/8 of its max HP when it hits this creature. (Contact-only in the real games; approximated as all physical hits.)' },
  // on knockout
  moxie: { name: 'Moxie', description: 'Attack rises by one stage whenever this creature knocks another out.' },
  // stat-drop gates
  'hyper-cutter': { name: 'Hyper Cutter', description: 'Its Attack cannot be lowered.' },
  'big-pecks': { name: 'Big Pecks', description: 'Its Defense cannot be lowered.' },
  'keen-eye': { name: 'Keen Eye', description: 'Its accuracy cannot be lowered.' },
  // status gates
  insomnia: { name: 'Insomnia', description: 'Cannot fall asleep.' },
  'vital-spirit': { name: 'Vital Spirit', description: 'Cannot fall asleep.' },
  limber: { name: 'Limber', description: 'Cannot be paralyzed.' },
  immunity: { name: 'Immunity', description: 'Cannot be poisoned.' },
  'water-veil': { name: 'Water Veil', description: 'Cannot be burned.' },
  'magma-armor': { name: 'Magma Armor', description: 'Cannot be frozen.' },
  // end of turn
  'speed-boost': { name: 'Speed Boost', description: 'Speed rises by one stage at the end of every turn.' },
  'shed-skin': { name: 'Shed Skin', description: '30% chance to cure its own status at the end of every turn.' },
  'poison-heal': { name: 'Poison Heal', description: 'While poisoned, it heals 1/8 of its max HP at the end of every turn instead of taking damage.' },
  'magic-guard': { name: 'Magic Guard', description: 'The creature only takes damage from moves — burns, poison, weather, recoil and items cannot hurt it.' },
  'rain-dish': { name: 'Rain Dish', description: 'Heals 1/16 of its max HP at the end of every turn while a Downpour is active.' },
  'ice-body': { name: 'Ice Body', description: 'Heals 1/16 of its max HP at the end of every turn while a Frostfall is active, and takes no Frostfall chip damage.' },
  // misc
  'rock-head': { name: 'Rock Head', description: 'The creature takes no recoil from its own moves.' },
  'serene-grace': { name: 'Serene Grace', description: 'Chance-based move effects have double their chance.' },
  prankster: { name: 'Prankster', description: 'Status moves gain +1 priority.' },
  regenerator: { name: 'Regenerator', description: 'Heals 1/3 of its max HP when it switches out.' },
  'natural-cure': { name: 'Natural Cure', description: 'Cures its own status when it switches out.' },
  'battle-armor': { name: 'Battle Armor', description: 'Incoming moves never land a critical hit.' },
  'shell-armor': { name: 'Shell Armor', description: 'Incoming moves never land a critical hit.' },
  'quick-feet': { name: 'Quick Feet', description: 'Speed x1.5 while the creature has a status (the paralysis speed drop does not apply).' },
  // starter signature boosts
  blaze: { name: 'Blaze', description: 'Fire moves deal 1.5x damage while the creature is below 1/3 HP.' },
  overgrow: { name: 'Overgrow', description: 'Grass moves deal 1.5x damage while the creature is below 1/3 HP.' },
  torrent: { name: 'Torrent', description: 'Water moves deal 1.5x damage while the creature is below 1/3 HP.' },
  swarm: { name: 'Swarm', description: 'Bug moves deal 1.5x damage while the creature is below 1/3 HP.' },
  // Gen 6/7 additions
  'tough-claws': { name: 'Tough Claws', description: 'Physical moves deal 1.3x damage. (Contact-only in the real games; approximated as all physical hits.)' },
  'gale-wings': { name: 'Gale Wings', description: 'Flying moves gain +1 priority while the creature is at full HP.' },
  defeatist: { name: 'Defeatist', description: 'Moves deal half damage while the creature is below half HP.' },
  'fur-coat': { name: 'Fur Coat', description: 'Physical moves deal half damage to this creature.' },
  fluffy: { name: 'Fluffy', description: 'Physical moves deal double damage to this creature, but Fire moves deal half. (Contact-only in the real games; approximated as all physical hits.)' },
  berserk: { name: 'Berserk', description: 'Sp. Attack rises by one stage when the creature drops below half HP.' },
  'water-compaction': { name: 'Water Compaction', description: 'Defense rises by two stages when hit by a Water move.' },
  'shadow-shield': { name: 'Shadow Shield', description: 'Damage from incoming hits is halved while the creature is at full HP.' },
  'prism-armor': { name: 'Prism Armor', description: 'Super-effective moves deal half damage to this creature.' },
  neuroforce: { name: 'Neuroforce', description: 'Super-effective moves deal 1.25x damage.' },
  'beast-boost': { name: 'Beast Boost', description: 'Its highest offensive stat rises by one stage whenever it knocks another creature out.' },
  // Primal abilities (their full "nullifies a move type" power is simplified to the weather they set).
  'desolate-land': { name: 'Desolate Land', description: 'Summons a Heatwave when this creature enters battle. (Its full power — evaporating Water moves — is not modeled.)' },
  'primordial-sea': { name: 'Primordial Sea', description: 'Summons a Downpour when this creature enters battle. (Its full power — dousing Fire moves — is not modeled.)' },
  // wide-coverage additions
  'sheer-force': { name: 'Sheer Force', description: 'Moves with additional effects deal 1.3x damage, but those effects (status and stat changes on the target) never occur.' },
  hustle: { name: 'Hustle', description: 'Physical moves deal 1.5x damage but have 0.8x accuracy.' },
  'tinted-lens': { name: 'Tinted Lens', description: 'Not-very-effective moves deal 2x damage.' },
  sniper: { name: 'Sniper', description: 'Critical hits deal 2.25x damage instead of 1.5x.' },
  steelworker: { name: 'Steelworker', description: 'Steel moves deal 1.5x damage.' },
  'sand-force': { name: 'Sand Force', description: 'Ground, Rock and Steel moves deal 1.3x damage while a Duststorm is active.' },
  'flare-boost': { name: 'Flare Boost', description: 'Sp. Attack x1.5 while the creature is burned.' },
  'toxic-boost': { name: 'Toxic Boost', description: 'Attack x1.5 while the creature is poisoned.' },
  'marvel-scale': { name: 'Marvel Scale', description: 'Defense x1.5 while the creature has any status.' },
  'sand-veil': { name: 'Sand Veil', description: 'Incoming attacks have a 20% chance to miss while a Duststorm is active.' },
  'snow-cloak': { name: 'Snow Cloak', description: 'Incoming attacks have a 20% chance to miss while a Frostfall is active.' },
  'clear-body': { name: 'Clear Body', description: 'Its stat stages cannot be lowered by an opponent\'s move.' },
  'white-smoke': { name: 'White Smoke', description: 'Its stat stages cannot be lowered by an opponent\'s move.' },
  defiant: { name: 'Defiant', description: 'When a stat stage is lowered by an opponent, its Attack rises by two stages.' },
  competitive: { name: 'Competitive', description: 'When a stat stage is lowered by an opponent, its Sp. Attack rises by two stages.' },
  'anger-point': { name: 'Anger Point', description: 'When it takes a critical hit, its Attack is maximized.' },
  'liquid-ooze': { name: 'Liquid Ooze', description: 'Drain moves hurt the attacker instead of healing it.' },
  gooey: { name: 'Gooey', description: 'Attackers that hit it physically have their Speed lowered by one stage. (Contact-only in the real games; approximated as all physical hits.)' },
  'bad-dreams': { name: 'Bad Dreams', description: 'Sleeping opponents lose 1/8 of their max HP at the end of every turn.' },
  'early-bird': { name: 'Early Bird', description: 'Sleep lasts half as long.' },
  hydration: { name: 'Hydration', description: 'Cures its own status at the end of every turn while a Downpour is active.' },
  'leaf-guard': { name: 'Leaf Guard', description: 'Cannot be statused while a Heatwave is active.' },
  'dry-skin': { name: 'Dry Skin', description: 'Immune to Water moves and heals 1/4 of its max HP instead; Fire moves deal 1.25x damage to it; it loses 1/8 of its max HP at the end of every turn while a Heatwave is active.' },
  justified: { name: 'Justified', description: 'Attack rises by one stage when hit by a Dark move.' },
  // Gen 8/9 additions
  'ice-scales': { name: 'Ice Scales', description: 'Special moves deal half damage to this creature.' },
  'purifying-salt': { name: 'Purifying Salt', description: 'Cannot be statused, and Ghost moves deal half damage.' },
  'good-as-gold': { name: 'Good as Gold', description: 'Immune to status moves entirely.' },
  'well-baked-body': { name: 'Well-Baked Body', description: 'Immune to Dark moves; its Defense rises by one stage instead.' },
  'earth-eater': { name: 'Earth Eater', description: 'Immune to Ground moves and heals 1/4 of its max HP instead.' },
  'intrepid-sword': { name: 'Intrepid Sword', description: 'Attack rises by one stage when this creature enters battle.' },
  'dauntless-shield': { name: 'Dauntless Shield', description: 'Defense rises by one stage when this creature enters battle.' },
  libero: { name: 'Libero', description: 'The creature becomes the type of the move it is about to use.' },
  protean: { name: 'Protean', description: 'The creature becomes the type of the move it is about to use.' },
  rattled: { name: 'Rattled', description: 'Speed rises by one stage when hit by a Dark, Bug or Ghost move.' },
  'chilling-neigh': { name: 'Chilling Neigh', description: 'Speed rises by one stage whenever this creature knocks another out.' },
  merciless: { name: 'Merciless', description: 'Its moves always land critical hits on poisoned targets.' },
  dazzling: { name: 'Dazzling', description: 'Priority moves cannot hit this creature.' },
  'queenly-majesty': { name: 'Queenly Majesty', description: 'Priority moves cannot hit this creature (or its allies in the real games).' },
  triage: { name: 'Triage', description: 'Healing moves gain +3 priority.' },
  gluttony: { name: 'Gluttony', description: 'Stat-boost and power-restoring berries trigger at half HP instead of their usual thresholds.' },
  contrary: { name: 'Contrary', description: 'Stat changes are inverted: drops raise its stats and rises lower them.' },
  'toxic-chain': { name: 'Toxic Chain', description: '30% chance to badly poison the attacker when hit by a physical move (regular poison here). (Contact-only in the real games; approximated as all physical hits.)' },
  'iron-barbs': { name: 'Iron Barbs', description: 'The attacker loses 1/8 of its max HP when it hits this creature. (Contact-only in the real games; approximated as all physical hits.)' },
  aftermath: { name: 'Aftermath', description: 'When this creature is knocked out by a physical hit, the attacker loses 1/4 of its max HP. (Contact-only in the real games; approximated as all physical hits.)' },
  'water-bubble': { name: 'Water Bubble', description: 'Water moves deal half damage, the creature cannot be burned, and its Water moves deal 2x damage.' },
  'solar-power': { name: 'Solar Power', description: 'Sp. Attack x1.5 while a Heatwave is active, but it loses 1/8 of its max HP at the end of every turn during one.' },
  reckless: { name: 'Reckless', description: 'Recoil moves deal 1.2x damage (the recoil itself is not reduced).' },
  'pastel-veil': { name: 'Pastel Veil', description: 'Cannot be poisoned. (It also cures its allies on entry in the real games; not modeled.)' },
  'sand-spit': { name: 'Sand Spit', description: 'When hit by a Ground move, it summons a Duststorm.' },
'inner-focus': { name: 'Inner Focus', description: 'The creature cannot be made to flinch.' },
  'steadfast': { name: 'Steadfast', description: 'Speed rises by one stage each time the creature flinches.' },
  'run-away': { name: 'Run Away', description: 'Has no effect in this game: there are no wild battles.' },
  'pressure': { name: 'Pressure', description: 'A move that targets this creature costs the user 1 extra PP (once per use, even for spread moves and the holder\'s own moves; Struggle and PP-free copies are exempt).' },
  'own-tempo': { name: 'Own Tempo', description: "The creature cannot be confused." },
  'oblivious': { name: 'Oblivious', description: "The creature cannot be taunted or infatuated." },
  'cute-charm': { name: 'Cute Charm', description: 'Has no effect in this game: infatuation is not modeled.' },
  'infiltrator': { name: 'Infiltrator', description: "The creature's moves ignore the foe's screens (Reflect, Light Screen, Aurora Veil) and Substitute." },
  'anticipation': { name: 'Anticipation', description: "Has no effect in this game: learning the foe's moves has no gameplay effect here." },
  'forewarn': { name: 'Forewarn', description: "Has no effect in this game: learning the foe's moves has no gameplay effect here." },
  'stakeout': { name: 'Stakeout', description: 'Has no effect in this game: switch-in tracking is not modeled.' },
  'illuminate': { name: 'Illuminate', description: 'Has no effect in this game: there are no wild battles.' },
  'honey-gather': { name: 'Honey Gather', description: 'Has no effect in this game: there is no out-of-battle gathering.' },
  'pickup': { name: 'Pickup', description: 'Has no effect in this game: there is no out-of-battle item pickup.' },
  'rivalry': { name: 'Rivalry', description: 'Has no effect in this game: creatures have no genders in this game.' },
  'stench': { name: 'Stench', description: '10% chance to make the target flinch when the creature hits with a damaging move. (Contact-only in the real games; approximated as all damaging hits.)' },
  'slow-start': { name: 'Slow Start', description: 'Has no effect in this game: temporary form/timer tracking is not modeled.' },
  'truant': { name: 'Truant', description: "The creature can only act every other turn." },
  'flower-veil': { name: 'Flower Veil', description: 'Has no effect in this game: ally protection is not modeled.' },
  'aroma-veil': { name: 'Aroma Veil', description: 'Has no effect in this game: ally protection is not modeled.' },
  'shadow-tag': { name: 'Shadow Tag', description: "Opposing creatures cannot switch out (except Ghost types and other Shadow Tag holders)." },
  'arena-trap': { name: 'Arena Trap', description: "Grounded opposing creatures cannot switch out (Ghost types excepted)." },
  'magnet-pull': { name: 'Magnet Pull', description: "Opposing Steel types cannot switch out (Ghost types excepted)." },
  'suction-cups': { name: 'Suction Cups', description: "The creature cannot be forced out by Roar, Whirlwind, Dragon Tail or Circle Throw." },
  'stall': { name: 'Stall', description: 'Has no effect in this game: moving last has no extra effect.' },
  'analytic': { name: 'Analytic', description: "Moves deal 1.3x damage if the target has already moved this turn." },
  'wandering-spirit': { name: 'Wandering Spirit', description: 'Has no effect in this game: ability swapping is not modeled.' },
  'mummy': { name: 'Mummy', description: 'Has no effect in this game: ability spreading is not modeled.' },
  'lingering-aroma': { name: 'Lingering Aroma', description: 'Has no effect in this game: ability spreading is not modeled.' },
  'receiver': { name: 'Receiver', description: 'Has no effect in this game: ability copying is not modeled.' },
  'power-of-alchemy': { name: 'Power of Alchemy', description: 'Has no effect in this game: ability copying is not modeled.' },
  'imposter': { name: 'Imposter', description: "On entry, the creature transforms into the opposing creature, copying its types, stats, moves and ability." },
  'illusion': { name: 'Illusion', description: 'Has no effect in this game: disguising as another creature is not modeled.' },
  'forecast': { name: 'Forecast', description: 'Has no effect in this game: weather-based type changes are not modeled.' },
  'zen-mode': { name: 'Zen Mode', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'stance-change': { name: 'Stance Change', description: 'Has no effect in this game: form changes per move are not modeled.' },
  'shields-down': { name: 'Shields Down', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'schooling': { name: 'Schooling', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'hunger-switch': { name: 'Hunger Switch', description: 'Has no effect in this game: form changes per turn are not modeled.' },
  'ice-face': { name: 'Ice Face', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'disguise': { name: 'Disguise', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'zero-to-hero': { name: 'Zero to Hero', description: 'Has no effect in this game: form changes on switching out are not modeled.' },
  'commander': { name: 'Commander', description: 'Has no effect in this game: riding another creature is not modeled.' },
  'opportunist': { name: 'Opportunist', description: 'Has no effect in this game: copying stat boosts is not modeled.' },
  'cud-chew': { name: 'Cud Chew', description: 'Has no effect in this game: repeat berry consumption is not modeled.' },
  'mycelium-might': { name: 'Mycelium Might', description: 'Has no effect in this game: ignoring abilities with slower status moves is not modeled.' },
  'toxic-debris': { name: 'Toxic Debris', description: "When hit by a physical move, scatters Toxic Spikes on the attacker's side (up to 2 layers)." },
  'wind-rider': { name: 'Wind Rider', description: 'Has no effect in this game: wind moves are not flagged.' },
  'wind-power': { name: 'Wind Power', description: 'Has no effect in this game: being hit by wind moves is not flagged.' },
  'electromorphosis': { name: 'Electromorphosis', description: 'Has no effect in this game: charge tracking is not modeled.' },
  'ball-fetch': { name: 'Ball Fetch', description: 'Has no effect in this game: it only copies used items, which are not tracked.' },
  'gulp-missile': { name: 'Gulp Missile', description: 'Has no effect in this game: gulping and spitting is not modeled.' },
  'perish-body': { name: 'Perish Body', description: "When hit by a physical move, both the creature and the attacker get a 3-turn Perish count." },
  'screen-cleaner': { name: 'Screen Cleaner', description: "On entry, removes Reflect, Light Screen and Aurora Veil from both sides." },
  'stalwart': { name: 'Stalwart', description: 'Has no effect in this game: redirecting moves is not modeled.' },
  'propeller-tail': { name: 'Propeller Tail', description: 'Has no effect in this game: redirecting moves is not modeled.' },
  'guard-dog': { name: 'Guard Dog', description: 'Has no effect in this game: intimidate immunity (works) plus rivalry immunity (no genders) is partial.' },
  'poison-puppeteer': { name: 'Poison Puppeteer', description: 'Has no effect in this game: confusion is not modeled.' },
  'tera-shift': { name: 'Tera Shift', description: 'Has no effect in this game: form changes are not modeled for this creature.' },
  'orichalcum-pulse': { name: 'Orichalcum Pulse', description: 'Has no effect in this game: terrains are not modeled.' },
  'hadron-engine': { name: 'Hadron Engine', description: "On entry, creates Electric Terrain for 5 turns." },
  'tablets-of-ruin': { name: 'Tablets of Ruin', description: "Other creatures' physical moves deal 0.75x damage while this creature is on the field." },
  'sword-of-ruin': { name: 'Sword of Ruin', description: "Physical hits against every other creature deal 1.33x damage while this creature is on the field." },
  'vessel-of-ruin': { name: 'Vessel of Ruin', description: "Other creatures' special moves deal 0.75x damage while this creature is on the field." },
  'beads-of-ruin': { name: 'Beads of Ruin', description: "Special hits against every other creature deal 1.33x damage while this creature is on the field." },
  'fairy-aura': { name: 'Fairy Aura', description: "Fairy moves from every creature on the field deal 4/3x damage (0.75x if Aura Break is out)." },
  'dark-aura': { name: 'Dark Aura', description: "Dark moves from every creature on the field deal 4/3x damage (0.75x if Aura Break is out)." },
  'aura-break': { name: 'Aura Break', description: "Reverses Fairy Aura and Dark Aura: their moves deal 0.75x instead." },
  'battery': { name: 'Battery', description: 'Has no effect in this game: ally power boosts are not modeled.' },
  'dancer': { name: 'Dancer', description: 'Has no effect in this game: copying dance moves is not modeled.' },
  'victory-star': { name: 'Victory Star', description: 'Has no effect in this game: ally accuracy boosts are not modeled.' },
  'plus': { name: 'Plus', description: 'Has no effect in this game: ally ability pairing is not modeled.' },
  'minus': { name: 'Minus', description: 'Has no effect in this game: ally ability pairing is not modeled.' },
  'light-metal': { name: 'Light Metal', description: "The creature weighs half as much (affects Heavy Slam, Heat Crash, Low Kick, Grass Knot)." },
  'heavy-metal': { name: 'Heavy Metal', description: "The creature weighs twice as much (affects Heavy Slam, Heat Crash, Low Kick, Grass Knot)." },
  'grass-pelt': { name: 'Grass Pelt', description: 'Has no effect in this game: terrains are not modeled.' },
  'healer': { name: 'Healer', description: 'Has no effect in this game: healing allies is only modeled for the Hospitality ability.' },
  'symbiosis': { name: 'Symbiosis', description: 'Has no effect in this game: passing items to allies is not modeled.' },
  'flower-gift': { name: 'Flower Gift', description: 'Has no effect in this game: form and ally changes are not modeled.' },
  'punk': { name: 'Punk', description: 'Has no effect in this game: the mechanic this ability needs is not modeled in this game.' },
  'cursed-body': { name: 'Cursed Body', description: "30% chance to empty the PP of the move that hits it. (Contact-only and disable-based in the real games; approximated as all physical hits emptying the move's PP.)" },
  'pickpocket': { name: 'Pickpocket', description: "When hit by a physical move, it takes the attacker's held item (if it has none and the attacker is not Sticky Hold)." },
  'magician': { name: 'Magician', description: "After damaging a target with a move, it takes the target's held item (if it has none and the target is not Sticky Hold)." },
  'sticky-hold': { name: 'Sticky Hold', description: "Its item cannot be stolen by Pickpocket, Magician or similar effects." },
  'klutz': { name: 'Klutz', description: "Its held item has no effect." },
  'unburden': { name: 'Unburden', description: "Speed x2 once its held item has been used up." },
  'harvest': { name: 'Harvest', description: "In a Heatwave, 50% chance at the end of every turn to restore a berry it has eaten." },
  'cheek-pouch': { name: 'Cheek Pouch', description: "When it eats a berry, it also heals 1/3 of its max HP." },
  'moody': { name: 'Moody', description: "At the end of every turn, one of its stats rises by two stages and a different one falls by one stage." },
  'synchronize': { name: 'Synchronize', description: "When the creature is poisoned, burned or paralyzed, the attacker suffers the same status. (Only works for these three statuses.)" },
  'effect-spore': { name: 'Effect Spore', description: "30% chance to poison, paralyze or put to sleep the attacker when hit by a physical move. (Contact-only in the real games; approximated as all physical hits.)" },
  'poison-touch': { name: 'Poison Touch', description: "30% chance to poison the target when it hits with a physical move. (Contact-only in the real games; approximated as all physical hits.)" },
  'scrappy': { name: 'Scrappy', description: "Normal and Fighting moves can hit Ghost creatures." },
  'unaware': { name: 'Unaware', description: "Ignores the other creature's stat changes when calculating damage." },
  'simple': { name: 'Simple', description: "The creature's own stat stages count twice (a +1 boost acts like +2)." },
  'no-guard': { name: 'No Guard', description: "Every move used by or against this creature never misses." },
  'super-luck': { name: 'Super Luck', description: "The creature's moves have a higher critical-hit ratio (crit stage +1)." },
  'compound-eyes': { name: 'Compound Eyes', description: "The creature's moves have 1.3x accuracy." },
  'iron-fist': { name: 'Iron Fist', description: "Punch moves (Fire Punch, Drain Punch, ...) deal 1.2x damage. (Move names are matched; the real list is slightly larger.)" },
  'strong-jaw': { name: 'Strong Jaw', description: "Bite, Fang and Jaw moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'mega-launcher': { name: 'Mega Launcher', description: "Pulse and Aura moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'sharpness': { name: 'Sharpness', description: "Blade, Cutter, Slash and Sickle moves deal 1.5x damage. (Move names are matched; the real list is slightly larger.)" },
  'punk-rock': { name: 'Punk Rock', description: "Sound-based moves (Voice/Sound/Chatter in the name) deal 1.3x damage, and such moves deal half damage to this creature." },
  'bulletproof': { name: 'Bulletproof', description: "Immune to ball and bomb moves (Ball or Bomb in the name)." },
  'soundproof': { name: 'Soundproof', description: "Immune to sound-based moves (Voice/Sound/Chatter in the name)." },
  'overcoat': { name: 'Overcoat', description: "Takes no weather chip damage and is immune to powder and spore moves." },
  'damp': { name: 'Damp', description: "Self-Destruct and Explosion cannot be used while this creature is on the field." },
  'mold-breaker': { name: 'Mold Breaker', description: "The creature's moves ignore the defending creature's ability." },
  'teravolt': { name: 'Teravolt', description: "The creature's moves ignore the defending creature's ability." },
  'turboblaze': { name: 'Turboblaze', description: "The creature's moves ignore the defending creature's ability." },
  'unseen-fist': { name: 'Unseen Fist', description: "Physical moves can hit creatures that are protected. (Contact-only in the real games; approximated as all physical hits.)" },
  'supersweet-syrup': { name: 'Supersweet Syrup', description: "On entry, every opponent's evasion falls by one stage." },
  'hospitality': { name: 'Hospitality', description: "Heals 1/4 of the ally's max HP when this creature enters battle. (Doubles only.)" },
  'costar': { name: 'Costar', description: "On entry, copies the stat stages of its ally. (Doubles only.)" },
  'soul-heart': { name: 'Soul-Heart', description: "Sp. Attack rises by one stage whenever this creature knocks another out." },
  'grim-neigh': { name: 'Grim Neigh', description: "Speed rises by one stage whenever this creature knocks another out." },
  'anger-shell': { name: 'Anger Shell', description: "When it drops below half HP, its Attack and Speed rise by one stage and its Defense and Sp. Defense fall by one stage." },
  'armor-tail': { name: 'Armor Tail', description: "Priority moves cannot hit this creature (or its allies in the real games)." },
  'thermal-exchange': { name: 'Thermal Exchange', description: "Attack rises by one stage when hit by a Fire move, and it cannot be burned." },
  'steam-engine': { name: 'Steam Engine', description: "Speed rises drastically when hit by a Water or Fire move." },
  'rocky-payload': { name: 'Rocky Payload', description: "Rock moves deal 1.5x damage." },
  'dragons-maw': { name: "Dragon's Maw", description: "Dragon moves deal 1.5x damage." },
  'steely-spirit': { name: 'Steely Spirit', description: "Steel moves deal 1.5x damage. (It also boosts allies in the real games; not modeled.)" },
  'multitype': { name: 'Multitype', description: "While holding a Plate, the creature becomes that Plate's type." },
  'rks-system': { name: 'RKS System', description: "While holding a Plate, the creature becomes that Plate's type." },
  'color-change': { name: 'Color Change', description: "The creature becomes the type of the move that last damaged it." },
  'trace': { name: 'Trace', description: "On entry, it copies a random opposing creature's battle ability." },
  'download': { name: 'Download', description: "On entry, its Attack or Sp. Attack rises by one stage, whichever hits the opposing creature's weaker defense." },
  'frisk': { name: 'Frisk', description: "On entry, it reveals the held items of the opposing creatures." },
  'sweet-veil': { name: 'Sweet Veil', description: "Cannot fall asleep." },
  'telepathy': { name: 'Telepathy', description: "Its ally's spread moves cannot hit it. (Doubles only.)" },
  'normalize': { name: 'Normalize', description: "All of the creature's moves become Normal-type." },
  'refrigerate': { name: 'Refrigerate', description: "The creature's Normal-type moves become Ice-type and deal 1.2x damage." },
  'pixilate': { name: 'Pixilate', description: "The creature's Normal-type moves become Fairy-type and deal 1.2x damage." },
  'aerilate': { name: 'Aerilate', description: "The creature's Normal-type moves become Flying-type and deal 1.2x damage." },
  'galvanize': { name: 'Galvanize', description: "The creature's Normal-type moves become Electric-type and deal 1.2x damage." },
};

const ABILITIES: Record<string, AbilityDef> = ABILITY_DEFS;
const implementedAbility = (idf: string) => ABILITIES[idf];

// Historical extras: abilities the species had in earlier generations that the modern dataset omits.
const EXTRA_ABILITIES: Record<number, string[]> = {
  94: ['levitate'], // Gengar had Levitate through Gen 6
};

const abilityNames = table('ability_names.csv').filter((r) => +r.local_language_id === 9);
const abilitiesCsv = table('abilities.csv');
const abilitiesById = new Map(abilitiesCsv.map((r) => [+r.id, r]));
const pokemonAbilities = table('pokemon_abilities.csv');
const abilitiesByPokemon = new Map<number, string[]>();
for (const r of pokemonAbilities) {
  const pid = +r.pokemon_id;
  if (pid < 1 || pid > 10290) continue;
  const idf = abilitiesById.get(+r.ability_id)?.identifier;
  if (!idf) continue;
  if (!abilitiesByPokemon.has(pid)) abilitiesByPokemon.set(pid, []);
  abilitiesByPokemon.get(pid)!.push(idf);
}
for (const [pidStr, extras] of Object.entries(EXTRA_ABILITIES)) {
  const pid = +pidStr;
  if (!abilitiesByPokemon.has(pid)) abilitiesByPokemon.set(pid, []);
  for (const a of extras) if (!abilitiesByPokemon.get(pid)!.includes(a)) abilitiesByPokemon.get(pid)!.unshift(a);
}
// dedupe, keep dataset order (slot 1/2 then hidden, as in the CSV)
for (const [pid, list] of abilitiesByPokemon) {
  const seen = new Set<string>();
  abilitiesByPokemon.set(pid, list.filter((x) => (seen.has(x) ? false : (seen.add(x), true))));
}
const abilityNamesById = new Map(abilityNames.map((r) => [r.ability_id, r.name]));
const implementedAbilityCount = Object.keys(ABILITIES).length;

// ---------------------------------------------------------------- build creatures
const PAD: Record<string, string[]> = {
  // Tiny pools (Caterpie line, Magikarp, Ditto, and a few Gen 2-5 oddities like Wobbuffet,
  // Smeargle, Unown) padded with moves from their evolutionary family or basic moves so every
  // creature has the 10-move minimum this game requires.
  caterpie: ['tackle', 'string-shot', 'confusion', 'sleep-powder', 'stun-spore', 'supersonic', 'poison-powder', 'gust', 'psybeam', 'protect'],
  metapod: ['harden', 'tackle', 'string-shot', 'confusion', 'sleep-powder', 'stun-spore', 'supersonic', 'poison-powder', 'psybeam', 'gust', 'protect'],
  weedle: ['poison-sting', 'string-shot', 'fury-attack', 'twineedle', 'pin-missile', 'agility', 'headbutt', 'poison-gas', 'toxic', 'protect'],
  kakuna: ['harden', 'poison-sting', 'string-shot', 'fury-attack', 'twineedle', 'pin-missile', 'agility', 'protect', 'toxic', 'headbutt'],
  magikarp: ['splash', 'tackle', 'bite', 'dragon-rage', 'leer', 'bubble', 'water-gun', 'hydro-pump', 'hyper-beam', 'protect'],
  ditto: ['transform', 'tackle', 'scratch', 'pound', 'headbutt', 'swift', 'rest', 'recover', 'double-team', 'protect'],
  // Gen 2-5 oddities whose real learnsets are too small or mostly unrepresentable (Wobbuffet's
  // real kit is Counter/Mirror Coat/Destiny Bond — all denied); padded with plausible basic
  // moves (documented approximation to reach the 10-move minimum).
  unown: ['hidden-power', 'tackle', 'scratch', 'confusion', 'psybeam', 'psychic', 'psywave', 'light-screen', 'reflect', 'protect'],
  wobbuffet: ['tackle', 'headbutt', 'body-slam', 'double-team', 'protect', 'rest', 'pound', 'swift', 'light-screen', 'reflect'],
  wynaut: ['splash', 'charm', 'tackle', 'headbutt', 'body-slam', 'double-team', 'protect', 'rest', 'pound', 'swift'],
  smeargle: ['tackle', 'scratch', 'headbutt', 'swift', 'double-team', 'protect', 'rest', 'sunny-day', 'rain-dance', 'quick-attack'],
  feebas: ['splash', 'tackle', 'flail', 'water-gun', 'bubble', 'waterfall', 'surf', 'protect', 'rest', 'double-team'],
  beldum: ['take-down', 'iron-head', 'zen-headbutt', 'iron-defense', 'protect', 'rest', 'double-team', 'headbutt', 'iron-tail', 'body-slam'],
  // small bug / larva pools: padded with their evolutionary family's moves
  wurmple: ['bug-bite', 'electroweb', 'poison-sting', 'snore', 'string-shot', 'tackle', 'bug-buzz', 'fury-attack', 'headbutt', 'poison-powder', 'protect'],
  silcoon: ['bug-bite', 'electroweb', 'harden', 'iron-defense', 'poison-sting', 'string-shot', 'tackle', 'headbutt', 'confusion', 'gust', 'protect'],
  cascoon: ['bug-bite', 'electroweb', 'harden', 'iron-defense', 'poison-sting', 'string-shot', 'tackle', 'headbutt', 'confusion', 'poison-powder', 'protect'],
  burmy: ['bug-bite', 'electroweb', 'hidden-power', 'protect', 'snore', 'string-shot', 'struggle-bug', 'tackle', 'confusion', 'gust'],
  tynamo: ['charge', 'charge-beam', 'facade', 'knock-off', 'protect', 'spark', 'tackle', 'tera-blast', 'thunder-wave', 'thunderbolt', 'thunder', 'discharge'],
  cosmog: ['splash', 'cosmic-power', 'light-screen', 'reflect', 'protect', 'rest', 'double-team', 'confusion', 'psybeam', 'hidden-power'],
  cosmoem: ['cosmic-power', 'light-screen', 'reflect', 'protect', 'rest', 'double-team', 'confusion', 'psybeam', 'hidden-power', 'amnesia'],
  // Galar / Paldea small pools
  blipbug: ['infestation', 'recover', 'struggle-bug', 'supersonic', 'tackle', 'bug-bite', 'string-shot', 'growl', 'confusion', 'protect', 'toxic'],
  applin: ['astonish', 'defense-curl', 'draco-meteor', 'grassy-glide', 'pounce', 'rollout', 'sucker-punch', 'tera-blast', 'withdraw', 'tackle', 'headbutt', 'protect'],
};

const typeNameById = (id: number) => typeName(id);
const statKey: Record<string, 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe'> = {
  '1': 'hp', '2': 'atk', '3': 'def', '4': 'spa', '5': 'spd', '6': 'spe',
};
const TYPE_LIST: TypeName[] = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
const TYPE_ORDER: Record<TypeName, number> = Object.fromEntries(TYPE_LIST.map((t, i) => [t, i])) as Record<TypeName, number>;
const CAT_ORDER = { physical: 0, special: 1, status: 2 } as const;
const moveById = new Map(moveList.map((m) => [m.id, m]));
// Moves learnable across ALL games (any version group) per species; the move list is filtered to it.
const allByPokemon = new Map<number, Set<string>>();
for (const r of pokemonMoves) {
  const pid = +r.pokemon_id;
  if (pid < 1 || pid > 1025) continue;
  const idf = byId.get(+r.move_id)!.identifier;
  if (!allByPokemon.has(pid)) allByPokemon.set(pid, new Set());
  allByPokemon.get(pid)!.add(idf);
}

// Evolution chains and egg moves (move method 2) for the family-wide egg-move widening below.
const speciesCsv = table('pokemon_species.csv');
const chainMembers = new Map<number, number[]>();
for (const s of speciesCsv) {
  const c = +s.evolution_chain_id;
  if (!chainMembers.has(c)) chainMembers.set(c, []);
  chainMembers.get(c)!.push(+s.id);
}
const chainBySpecies = new Map<number, number[]>();
for (const [c, ids] of chainMembers) for (const id of ids) chainBySpecies.set(id, ids);
const speciesIdOf = new Map(pokemon.map((p) => [+p.id, +p.species_id]));
const formesOfSpecies = new Map<number, number[]>();
const formeIdf = new Map<number, string>();
for (const p of pokemon) {
  const s = +p.species_id;
  if (!formesOfSpecies.has(s)) formesOfSpecies.set(s, []);
  formesOfSpecies.get(s)!.push(+p.id);
  formeIdf.set(+p.id, p.identifier);
}
const eggMovesByForme = new Map<number, Set<string>>();
for (const r of pokemonMoves) {
  if (r.pokemon_move_method_id !== '2') continue;
  const idf = byId.get(+r.move_id)?.identifier;
  if (!idf) continue;
  if (!eggMovesByForme.has(+r.pokemon_id)) eggMovesByForme.set(+r.pokemon_id, new Set());
  eggMovesByForme.get(+r.pokemon_id)!.add(idf);
}
const regionOf = (idf: string) => (['-alola', '-galar', '-hisui'].find((sfx) => idf.includes(sfx)) ?? null);

const creatures: Species[] = [];
const padded: string[] = [];
const missingPad: string[] = [];
for (const p of pokemon) {
  const pid = +p.id;
  const names = speciesNames.find((r) => +r.pokemon_species_id === pid)!;
  const types2 = pokemonTypes.filter((r) => +r.pokemon_id === pid).sort((a, b) => +a.slot - +b.slot).map((r) => typeNameById(+r.type_id));
  if (types2.length < 1 || types2.length > 2) throw new Error(`${p.identifier}: ${types2.length} types`);
  const stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  for (const r of pokemonStats.filter((r) => +r.pokemon_id === pid)) {
    const k = statKey[r.stat_id];
    if (!k) continue;
    stats[k] = +r.base_stat;
  }
  const moves = new Set<string>([...(allByPokemon.get(pid) ?? [])]);
  for (const idf of [...moves]) if (!moveById.has(idf)) moves.delete(idf);
  if (moves.size < 10) {
    const pad = PAD[p.identifier];
    if (!pad) {
      missingPad.push(`${p.identifier}#${pid} raw=[${[...(allByPokemon.get(pid) ?? [])].filter((m) => moveById.has(m)).sort().join(' ')}]`);
      continue;
    }
    for (const m of pad) {
      if (!moveById.has(m)) throw new Error(`PAD move ${m} for ${p.identifier} is not in the move list`);
      moves.add(m);
    }
    padded.push(p.identifier);
  }
  // Egg moves are family-wide: add the egg moves (move method 2) of every member of this species's
  // evolutionary chain (all formes), keeping regional variant lines separate. PokeAPI records egg
  // moves on the base species/formes only; this restores the real-game behaviour where an evolved
  // female passes her egg moves on (Rillaboom's Fake Out, Infernape's Fake Out, ...).
  const myRegion = regionOf(p.identifier);
  for (const sid of chainBySpecies.get(+speciesIdOf.get(pid)!) ?? []) {
    for (const f of formesOfSpecies.get(sid) ?? []) {
      if (regionOf(formeIdf.get(f)!) !== myRegion) continue;
      for (const idf of eggMovesByForme.get(f) ?? []) if (moveById.has(idf)) moves.add(idf);
    }
  }
  const learnset = [...moves].sort((a, b) => {
    const ma = moveById.get(a)!, mb = moveById.get(b)!;
    return TYPE_ORDER[ma.type] - TYPE_ORDER[mb.type] || CAT_ORDER[ma.category] - CAT_ORDER[mb.category]
      || (mb.category === 'status' ? 0 : mb.power - ma.power) || a.localeCompare(b);
  });
  if (learnset.length < 10) throw new Error(`${p.identifier}: learnset ${learnset.length} < 10`);
  const abilities = abilitiesByPokemon.get(pid) ?? [];
  creatures.push({
    id: p.identifier,
    name: names.name,
    types: types2 as Species['types'],
    baseStats: stats,
    description: names.genus,
    learnset,
    abilities,
  });
}
const noAbilities = creatures.filter((c) => c.abilities.length === 0).length;
// ---------------------------------------------------------------- megas
const SPECIES_NAMES: Record<string, string> = Object.fromEntries(creatures.map((c) => [c.id, c.name]));
// Official Mega formes (XY/ORAS, pokemon ids 10033..10090) and the two Primal reversions.
// A creature holding its species' Mega Stone can Mega Evolve during battle (a player choice),
// keeping its current HP. The formes PokeAPI lists beyond id 10090 are fan-made and excluded;
// Rayquaza needs Dragon Ascent instead of a stone and is excluded too.
const megaForms = table('pokemon.csv').filter((r) => +r.id >= 10033 && +r.id <= 10090 && /-mega|-primal/.test(r.identifier) && +r.species_id <= 809 && r.identifier !== 'rayquaza-mega')
  .concat(table('pokemon.csv').filter((r) => /^zacian-crowned$|^zamazenta-crowned$/.test(r.identifier)));
const megaAbilityOf = (pid: number): string => {
  const idfs = (abilitiesByPokemon.get(pid) ?? []).filter((a) => implementedAbility(a));
  return idfs[0] ?? '';
};
const idToIdentifier = new Map(pokemon.filter((r) => +r.id <= 1025).map((r) => [+r.id, r.identifier]));
const weightOf = (idf: string) => { const row = pokemon.find((r) => r.identifier === idf); return row ? +row.weight / 10 : 0; };
const FORM_STONE: Record<string, string> = {
  'charizard-mega-x': 'charizardite-x', 'charizard-mega-y': 'charizardite-y',
  'mewtwo-mega-x': 'mewtwonite-x', 'mewtwo-mega-y': 'mewtwonite-y',
};
const MEGA_NAME = (idf: string) => {
  const suffix = idf.endsWith('-x') ? ' X' : idf.endsWith('-y') ? ' Y' : '';
  return idf.includes('-primal')
    ? ('Primal ' + titleCase(idf.replace('-primal', ' ').replace(/-/g, ' '))).trim()
    : idf.includes('crowned')
      ? `${titleCase(idf.replace('-crowned', '').replace(/-/g, ' '))} (Crowned ${idf.includes('zacian') ? 'Sword' : 'Shield'})`
      : ('Mega ' + titleCase(idf.replace(/-mega(-[xy])?$/, '').replace(/-/g, ' ')) + suffix).trim();
};
const megaStats = (pid: number) => {
  const stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  for (const r of pokemonStats.filter((r) => +r.pokemon_id === pid)) {
    const k = statKey[r.stat_id];
    if (k) stats[k] = +r.base_stat;
  }
  return stats;
};
const megaTypes = (pid: number) => pokemonTypes.filter((r) => +r.pokemon_id === pid).sort((a, b) => +a.slot - +b.slot).map((r) => typeNameById(+r.type_id));
const STONE_OF: Record<string, string> = {
  venusaur: 'venusaurite', blastoise: 'blastoisinite', alakazam: 'alakazite', gengar: 'gengarite',
  kangaskhan: 'kangaskhanite', pinsir: 'pinsirite', gyarados: 'gyaradosite', aerodactyl: 'aerodactylite',
  ampharos: 'ampharosite', scizor: 'scizorite', heracross: 'heracronite', houndoom: 'houndoominite',
  tyranitar: 'tyranitarite', blaziken: 'blazikenite', gardevoir: 'gardevoirite', mawile: 'mawilite',
  aggron: 'aggronite', medicham: 'medichamite', manectric: 'manectite', banette: 'banettite',
  absol: 'absolite', garchomp: 'garchompite', lucario: 'lucarionite', abomasnow: 'abomasite',
  latias: 'latiasite', latios: 'latiosite', swampert: 'swampertite', sceptile: 'sceptilite',
  sableye: 'sablenite', altaria: 'altarianite', gallade: 'galladite', audino: 'audinite',
  sharpedo: 'sharpedonite', slowbro: 'slowbronite', steelix: 'steelixite', pidgeot: 'pidgeotite',
  glalie: 'glalitite', diancie: 'diancite', metagross: 'metagrossite', camerupt: 'cameruptite',
  lopunny: 'lopunnite', salamence: 'salamencite', beedrill: 'beedrillite',
  zacian: 'rusted-sword', zamazenta: 'rusted-shield',
};
const MEGAS: { id: string; base: string; stone: string; name: string; types: string[]; baseStats: ReturnType<typeof megaStats>; ability: string }[] = [];
for (const f of megaForms) {
  const base = idToIdentifier.get(+f.species_id)!;
  const stone = f.identifier.includes('-primal')
    ? (f.identifier === 'groudon-primal' ? 'red-orb' : 'blue-orb')
    : FORM_STONE[f.identifier] ?? STONE_OF[base] ?? `${base}-ite`;
  MEGAS.push({
    id: f.identifier,
    base,
    stone,
    name: MEGA_NAME(f.identifier),
    types: megaTypes(+f.id),
    baseStats: megaStats(+f.id),
    ability: megaAbilityOf(+f.id),
  });
}
const stoneNames = new Set(MEGAS.map((m) => m.stone));
if (MEGAS.some((m) => !stoneNames.has(m.stone))) throw new Error('mega without stone');
void stoneNames;

console.log(`abilities: ${implementedAbilityCount} implemented, ${creatures.length - noAbilities}/${creatures.length} species have a choice`);
void implementedAbility;

// ---------------------------------------------------------------- validations
const weatherSet = new Set(moveList.map((m) => m.weather).filter(Boolean));
if (weatherSet.size !== 4 || ![...weatherSet].every((w) => ['heatwave', 'downpour', 'duststorm', 'frostfall'].includes(w!))) {
  throw new Error(`weather moves wrong: ${[...weatherSet]}`);
}
if (!moveList.some((m) => m.protect)) throw new Error('no protect move');
const learned = new Set(creatures.flatMap((c) => c.learnset));
for (const m of moveList) if (!learned.has(m.id)) throw new Error(`move ${m.id} is never learned`);
const seenType = new Set(creatures.flatMap((c) => c.types));
const missingTypes = TYPE_LIST.filter((t) => !seenType.has(t));
if (missingPad.length) throw new Error(`species below 10 moves without PAD entries:\n  ${missingPad.join('\n  ')}`);
if (creatures.length !== 1025) throw new Error(`expected 1025 creatures, got ${creatures.length}`);
console.log(`moves: ${moveList.length}, creatures: ${creatures.length}, types covered: ${seenType.size}/18 (missing: ${missingTypes.join(', ') || 'none'})`);
console.log(`padded species: ${padded.join(', ')}`);
console.log(`priority+power moves: ${moveList.filter((m) => m.priority > 0 && m.power > 0).length}`);
console.log(`spread moves: allOpponents=${moveList.filter((m) => m.target === 'allOpponents' && m.power > 0).length}, allAdjacent=${moveList.filter((m) => m.target === 'allAdjacent').length}`);
console.log(`denied (${denied.length}): ${denied.join(' ')}`);
console.log(`variable power approximated (${variablePower.length}): ${variablePower.join(' ')}`);

// ---------------------------------------------------------------- emit
const J = (v: unknown) => JSON.stringify(v);
const comment = (m: MoveData) => {
  const notes: string[] = [];
  if (m.critStage) notes.push('high crit ratio in the real games');
  if (m.status && m.category !== 'status') notes.push(`${m.statusChance}% chance to ${m.status}`);
  if (m.status && m.category === 'status') notes.push(`${m.status}${m.statusChance && m.statusChance < 100 ? ` (${m.statusChance}%)` : ''}`);
  if (m.boosts) notes.push(`${m.boostChance && m.boostChance < 100 ? `${m.boostChance}% chance to ` : ''}lowers ${Object.keys(m.boosts).join(', ')} of the target`);
  if (m.selfBoosts) notes.push(`raises ${Object.keys(m.selfBoosts).join(', ')} of the user`);
  if (m.drain) notes.push('drains 50% of damage dealt');
  if (m.recoil) notes.push(`recoil ${Math.round(m.recoil * 100)}%`);
  if (m.heal) notes.push(`heals ${Math.round(m.heal * 100)}% max HP`);
  if (m.weather) notes.push(`starts ${m.weather}`);
  if (m.protect) notes.push('protect');
  return notes.join('; ');
};

const movesByType = new Map<TypeName, MoveData[]>();
for (const m of moveList) {
  if (!movesByType.has(m.type)) movesByType.set(m.type, []);
  movesByType.get(m.type)!.push(m);
}
let movesTs = `// Real Pokémon moves, generated by tools/make-kanto-data.ts from the public PokeAPI CSV dump
// (https://github.com/PokeAPI/pokeapi, data/v2/csv — moves.csv, pokemon_moves.csv, move_flavor_text.csv).
//
// - The list is every move learnable by the 151 Gen-1 species in ANY game (Gen 1 through the latest
//   generation), minus moves the engine cannot express (copy/switch/ability/hazard/field moves —
//   see the deny list in tools/make-kanto-data.ts). Gen 1 moves keep their curated effects; later
//   moves are mapped from the dataset's effect ids: status chances, stat-stage chances, drains,
//   recoil, multi-hit (one hit with combined power), high/always crits, charge and recharge moves,
//   Psyshock-style Defense targeting and Body Press-style Defense attacks.
// - Power, accuracy, PP, category (modern physical/special split), target and effect chances are the
//   dataset's canonical current-generation values.
// - Simplifications (each affected move says so in its description): flinch and confusion are not
//   modeled (flinch moves are plain hits; confusion approximated as an accuracy drop), variable-power
//   moves use a fixed power, badly poisoned becomes regular poison, trapping moves are plain hits, and
//   switch-out/pivot effects (U-turn, Volt Switch, Parting Shot) are not modeled.
import type { MoveData } from '../types';

type M = Omit<MoveData, 'accuracy' | 'priority' | 'pp'> & Partial<Pick<MoveData, 'accuracy' | 'priority' | 'pp'>>;
const list: M[] = [
`;
for (const [type, ms] of movesByType) {
  movesTs += `\n  // ${type}\n`;
  for (const m of ms) {
    const c = comment(m);
    if (c) movesTs += `  // ${c}\n`;
    const fields = [
      `id: ${J(m.id)}`, `name: ${J(m.name)}`, `type: ${J(m.type)}`, `category: ${J(m.category)}`,
      `power: ${m.power}`, m.accuracy === true ? 'accuracy: true' : `accuracy: ${m.accuracy}`, `pp: ${m.pp}`,
      `priority: ${m.priority}`, `target: ${J(m.target)}`,
    ];
    if (m.critStage) fields.push(`critStage: ${m.critStage}`);
    if (m.drain) fields.push(`drain: ${m.drain}`);
    if (m.recoil) fields.push(`recoil: ${m.recoil}`);
    if (m.heal) fields.push(`heal: ${m.heal}`);
    if (m.status) {
      fields.push(`status: ${J(m.status)}`);
      if (m.statusChance) fields.push(`statusChance: ${m.statusChance}`);
    }
    if (m.boosts) fields.push(`boosts: ${JSON.stringify(m.boosts)}`, `boostChance: ${m.boostChance ?? 100}`);
    if (m.selfBoosts) fields.push(`selfBoosts: ${JSON.stringify(m.selfBoosts)}`);
    if (m.weather) fields.push(`weather: ${J(m.weather)}`);
    if (m.protect) fields.push('protect: true');
    if (m.charge) fields.push('charge: true');
    if (m.sunSkip) fields.push('sunSkip: true');
    if (m.recharge) fields.push('recharge: true');
    if (m.chargeState) fields.push(`chargeState: ${J(m.chargeState)}`);
    if (m.chargeHit) fields.push(`chargeHit: ${JSON.stringify(m.chargeHit)}`);
    if (m.chargeHitDouble) fields.push('chargeHitDouble: true');
    if (m.hitsPhysicalDefense) fields.push('hitsPhysicalDefense: true');
    if (m.usesDefense) fields.push('usesDefense: true');
    if (m.ignoreStages) fields.push('ignoreStages: true');
    if (m.flinchChance) fields.push(`flinchChance: ${m.flinchChance}`);
    if (m.confuseChance) fields.push(`confuseChance: ${m.confuseChance}`);
    if (m.toxic) fields.push('toxic: true');
    if (m.hazard) fields.push(`hazard: ${J(m.hazard)}`);
    if (m.trap) fields.push('trap: true');
    if (m.forceSwitch) fields.push('forceSwitch: true');
    if (m.taunt) fields.push('taunt: true');
    if (m.leechSeed) fields.push('leechSeed: true');
    if (m.counter) fields.push(`counter: ${J(m.counter)}`);
    if (m.destinyBond) fields.push('destinyBond: true');
    if (m.grudge) fields.push('grudge: true');
    if (m.perishSong) fields.push('perishSong: true');
    if (m.encore) fields.push('encore: true');
    if (m.disable) fields.push('disable: true');
    if (m.torment) fields.push('torment: true');
    if (m.rapidSpin) fields.push('rapidSpin: true');
    if (m.multiHit) fields.push(`multiHit: ${JSON.stringify(m.multiHit)}`);
    if (m.escalating) fields.push('escalating: true');
    if (m.weightPower) fields.push(`weightPower: ${J(m.weightPower)}`);
    if (m.suckerPunch) fields.push('suckerPunch: true');
    if (m.fakeOut) fields.push('fakeOut: true');
    if (m.rampage) fields.push('rampage: true');
    if (m.escalateTurns) fields.push('escalateTurns: true');
    if (m.special) fields.push(`special: ${J(m.special)}`);
    if (m.damageRule) fields.push(`damageRule: ${J(m.damageRule)}`);
    if (m.fixedDamage !== undefined) fields.push(`fixedDamage: ${m.fixedDamage}`);
    if (m.powerRule) fields.push(`powerRule: ${J(m.powerRule)}`);
    if (m.pivot) fields.push(`pivot: ${J(m.pivot)}`);
    if (m.field) fields.push(`field: ${J(m.field)}`);
    if (m.protectKind) fields.push(`protectKind: ${J(m.protectKind)}`);
    fields.push(`description: ${J(m.description)}`);
    movesTs += `  { ${fields.join(', ')} },\n`;
  }
}
movesTs += `];

export const MOVES: Record<string, MoveData> = Object.fromEntries(
  list.map((m) => [m.id, { accuracy: 100, priority: 0, pp: 10, ...m } as MoveData]),
);
`;
fs.writeFileSync(path.join(OUT, 'moves.ts'), movesTs);

const boostNote = (self: boolean) => {
  void self;
  return '';
};
void boostNote;
let creaturesTs = `// The 151 real Kanto (Gen 1) Pokémon, generated by tools/make-kanto-data.ts from the public
// PokeAPI CSV dump (https://github.com/PokeAPI/pokeapi, data/v2/csv — pokemon.csv,
// pokemon_species.csv, pokemon_species_names.csv, pokemon_types.csv, pokemon_stats.csv,
// pokemon_moves.csv).
//
// - Types and base stats are the species' modern canonical values.
// - Learnsets are widened to every move the species learns in ANY game (Gen 1 through the latest
//   generation, level-up + TM/tutor + egg moves from pokemon_moves.csv), filtered to the game's
//   move list; egg moves apply to the whole evolutionary family (PokeAPI records them on the base
//   species only, but evolved formes can hold them too — e.g. Rillaboom's Fake Out).
//   Movepools are therefore large (Mew learns everything it can). A few species with tiny pools
//   (Caterpie line, Magikarp, Ditto) are padded with moves from their evolutionary family (or
//   basic moves, for Ditto) to reach the 10-move minimum; Ditto's Transform is approximated as a
//   full stat-up.
// To add a creature: add one entry here, then drop \`<id>-front.png\` and \`<id>-back.png\`
// (96x96) into client/public/assets/creatures/. Nothing else needs to change.
import type { BaseStats, Species } from '../types';

const s = (hp: number, atk: number, def: number, spa: number, spd: number, spe: number): BaseStats => ({ hp, atk, def, spa, spd, spe });

export const CREATURE_LIST: Species[] = [
`;
for (const c of creatures) {
  const b = c.baseStats;
  creaturesTs += `  {
    id: ${J(c.id)}, name: ${J(c.name)}, types: ${JSON.stringify(c.types)}, baseStats: s(${b.hp}, ${b.atk}, ${b.def}, ${b.spa}, ${b.spd}, ${b.spe}),
    description: ${J(c.description)},
    learnset: ${JSON.stringify(c.learnset)},
    abilities: ${JSON.stringify(c.abilities)},
    weight: ${JSON.stringify(Math.round(weightOf(c.id) * 10) / 10)},
  },
`;
}
creaturesTs += `];

export const CREATURES: Record<string, Species> = Object.fromEntries(CREATURE_LIST.map((c) => [c.id, c]));
`;
fs.writeFileSync(path.join(OUT, 'creatures.ts'), creaturesTs);

const abilitiesTs = `// Battle abilities implemented by the engine, with the trigger in each description. Species can
// only choose from their real ability list (pokemon_abilities.csv) filtered to this set.
// Abilities whose mechanics the engine cannot express are not offered.
export interface AbilityDef {
  id: string;
  name: string;
  description: string;
}

export const ABILITIES: Record<string, AbilityDef> = Object.fromEntries(
  (${JSON.stringify(Object.entries(ABILITIES))} as [string, { name: string; description: string }][]).map(([id, a]) => [id, { id, ...a }]),
);
`;
fs.writeFileSync(path.join(OUT, 'abilities.ts'), abilitiesTs);

const megasTs = `// Official Mega Evolutions (XY/ORAS) and the two Primal reversions, generated by
// tools/make-kanto-data.ts from the PokeAPI CSV dump. A creature holding its species' Mega Stone
// can Mega Evolve during battle: a player choice on the move pick, resolved at the start of the turn, one
// per player per battle (see engine.ts megaEvolve). The Red/Blue Orb and Rusted Sword/Shield instead
// transform automatically on entry. HP is kept; the forme's ability is its first battle-implemented one.
import type { BaseStats, ItemData, TypeName } from '../types';

export interface MegaForm {
  id: string;
  base: string;
  /** The held item that triggers the transformation. */
  stone: string;
  name: string;
  types: TypeName[];
  baseStats: BaseStats;
  /** First battle-implemented ability of the forme ('' when none). */
  ability: string;
}

type MegaEntry = MegaForm & { stoneName: string; stoneDescription: string };

const list: MegaEntry[] = ${JSON.stringify(MEGAS.map((m) => ({
  ...m,
  stoneName: m.stone === 'red-orb' ? 'Red Orb' : m.stone === 'blue-orb' ? 'Blue Orb' : m.stone[0]!.toUpperCase() + m.stone.slice(1),
  stoneDescription: m.stone.includes('-orb')
    ? `Triggers the Primal Reversion of ${SPECIES_NAMES[m.base]} on entry, once per battle.`
    : m.stone === 'rusted-sword' || m.stone === 'rusted-shield'
      ? `Transforms ${SPECIES_NAMES[m.base]} into its Crowned forme on entry, once per battle.`
      : `Lets ${SPECIES_NAMES[m.base]} Mega Evolve in battle (the holder's player chooses when; one Mega Evolution per player per battle).`,
})))};

export const MEGAS: Record<string, MegaForm> = Object.fromEntries(list.map((m) => [m.id, m]));

export const MEGA_STONES: Record<string, ItemData> = Object.fromEntries(
  list.map((m) => [m.stone, {
    id: m.stone,
    name: m.stoneName,
    description: m.stoneDescription,
    effect: { kind: 'megaStone', form: m.id },
    category: 'mega',
  }]),
);
`;
fs.writeFileSync(path.join(OUT, 'megas.ts'), megasTs);
console.log(`wrote ${path.join(OUT, 'moves.ts')}, ${path.join(OUT, 'creatures.ts')}, ${path.join(OUT, 'abilities.ts')} and ${path.join(OUT, 'megas.ts')}`);
