// Writes the `flags` field of every move in shared/src/data/moves.ts, in place.
//
// Data source: the public PokeAPI CSV dump (https://github.com/PokeAPI/pokeapi, data/v2/csv):
// move_flags.csv (flag id -> identifier) and move_flag_map.csv (move id -> flag id), the same dump
// tools/make-kanto-data.ts uses. Expect both files in $KANTO_CSV_DIR (default /tmp/opencode/kanto).
//
// The dump does not carry the two newer Gen IX flags yet, so `slicing` and `wind` are curated
// below from the real Gen IX move data (cross-checked against the Smogon pokemon-showdown dump).
//
// Flags that duplicate a first-class engine field are NOT stored: charge -> `charge`,
// recharge -> `recharge`, protect -> `protect`. `ballistics` is the real Ball/Bomb flag kept
// under its dataset identifier.
//
// Usage: npm run flags-data
import fs from 'node:fs';
import path from 'node:path';
import { MOVE_FLAGS } from '../shared/src/types';
import type { MoveFlag } from '../shared/src/types';

const CSV_DIR = process.env.KANTO_CSV_DIR ?? '/tmp/opencode/kanto';
const OUT = path.resolve(import.meta.dirname, '../shared/src/data/moves.ts');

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

// ---------------------------------------------------------------- curated Gen IX flags
// Move identifiers (PokeAPI style) carrying the two Gen IX flags the PokeAPI dump does not have yet.
// Slicing: every Blade/Cutter/Slash/Sickle move plus the other Gen IX slicing-class moves.
// Wind: the Gen IX wind-class moves (air/wind/storm movers; status weather wind moves included).
const SLICING = [
  'aerial-ace', 'air-cutter', 'air-slash', 'aqua-cutter', 'bitter-blade', 'cross-poison', 'cut',
  'fury-cutter', 'kowtow-cleave', 'leaf-blade', 'mighty-cleave', 'night-slash', 'population-bomb',
  'psyblade', 'psycho-cut', 'razor-leaf', 'razor-shell', 'sacred-sword', 'secret-sword', 'slash',
  'solar-blade', 'stone-axe', 'tachyon-cutter', 'x-scissor',
];
const WIND = [
  'air-cutter', 'bleakwind-storm', 'blizzard', 'fairy-wind', 'gust', 'heat-wave', 'hurricane',
  'icy-wind', 'petal-blizzard', 'sandsear-storm', 'sandstorm', 'springtide-storm', 'tailwind',
  'twister', 'whirlwind', 'wildbolt-storm',
];

// Flags the dump misses for real Gen IX moves (cross-checked against Bulbapedia):
// Alluring Voice is a sound move (Soundproof must block it), and Syrup Bomb is a
// ball-and-bomb move (Bulletproof blocks it).
const EXTRA = [
  ['alluring-voice', 'sound'],
  ['syrup-bomb', 'ballistics'],
] as const;

// PokeAPI flag identifier -> our MoveFlag (unchanged unless noted).
const FLAG_NAMES: Record<string, MoveFlag | null> = {
  contact: 'contact',
  charge: null, // the engine's first-class `charge` field
  recharge: null, // the engine's first-class `recharge` field
  protect: null, // the engine's first-class `protect` field
  reflectable: 'reflectable',
  snatch: 'snatch',
  mirror: 'mirror',
  punch: 'punch',
  sound: 'sound',
  gravity: 'gravity',
  defrost: 'defrost',
  distance: 'distance',
  heal: 'heal',
  authentic: 'authentic',
  powder: 'powder',
  bite: 'bite',
  pulse: 'pulse',
  ballistics: 'ballistics', // the real Ball/Bomb flag
  mental: 'mental',
  'non-sky-battle': 'non-sky-battle',
  dance: 'dance',
};

// ---------------------------------------------------------------- build the move -> flags map
const flagById = new Map<string, MoveFlag>();
for (const f of table('move_flags.csv')) {
  const name = FLAG_NAMES[f.identifier!];
  if (name) flagById.set(f.id!, name);
}
const flagsByMoveId = new Map<string, MoveFlag[]>();
for (const m of table('move_flag_map.csv')) {
  const flag = flagById.get(m.move_flag_id!);
  if (!flag) continue;
  const list = flagsByMoveId.get(m.move_id!) ?? [];
  list.push(flag);
  flagsByMoveId.set(m.move_id!, list);
}

// move id (numeric) -> identifier
const idToName = new Map<string, string>();
for (const m of table('moves.csv')) idToName.set(m.id!, m.identifier!);
const dumpFlags = new Map<string, MoveFlag[]>();
for (const [moveId, list] of flagsByMoveId) {
  const name = idToName.get(moveId);
  if (name) dumpFlags.set(name, list);
}
for (const id of SLICING) {
  const list = dumpFlags.get(id) ?? [];
  if (!list.includes('slicing')) list.push('slicing');
  dumpFlags.set(id, list);
}
for (const id of WIND) {
  const list = dumpFlags.get(id) ?? [];
  if (!list.includes('wind')) list.push('wind');
  dumpFlags.set(id, list);
}
for (const [id, flag] of EXTRA) {
  const list = dumpFlags.get(id) ?? [];
  if (!list.includes(flag)) list.push(flag);
  dumpFlags.set(id, list);
}

// ---------------------------------------------------------------- rewrite moves.ts
const text = fs.readFileSync(OUT, 'utf8');
// types.ts exports the canonical flag list; the generator emits flags in that order.
const FLAG_ORDER: MoveFlag[] = [...MOVE_FLAGS];

const counts = new Map<MoveFlag, number>();
let total = 0;
const lines = text.split('\n').map((line) => {
  const m = line.match(/^  \{ id: "([a-z0-9-]+)"/);
  if (!m) return line;
  // strip any previously generated flags so the tool is idempotent
  let out = line.replace(/ flags: \[[^\n]*?\], description:/, ' description:');
  const flags = dumpFlags.get(m[1]!);
  if (!flags?.length) return out;
  const ordered = FLAG_ORDER.filter((f) => flags.includes(f));
  if (ordered.length !== flags.length) throw new Error(`unknown flag on ${m[1]}: ${flags.join()}`);
  const refs = ordered.map((f) => (/[a-z]/.test(f) && !f.includes('-') ? `F.${f}` : `F[${JSON.stringify(f)}]`));
  out = out.replace(' description:', ` flags: [${refs.join(', ')}], description:`);
  total++;
  for (const f of ordered) counts.set(f, (counts.get(f) ?? 0) + 1);
  return out;
});
fs.writeFileSync(OUT, lines.join('\n'));
console.log(`Flags written to ${path.relative(process.cwd(), OUT)} for ${total} moves.`);
for (const [flag, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${flag}: ${n}`);
