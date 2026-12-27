// Dev utility: lists abilities used by the roster that are not yet implemented.
// Usage: npx tsx tools/list-missing-abilities.ts
import fs from 'node:fs';
import path from 'node:path';

const CSV = process.env.KANTO_CSV_DIR ?? '/tmp/opencode/kanto';
function parseCSV(t: string): string[][] {
  const r: string[][] = []; let f = '', row: string[] = [], q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); r.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); r.push(row); }
  return r;
}
const ab = parseCSV(fs.readFileSync(path.join(CSV, 'abilities.csv'), 'utf8')).slice(1);
const pa = parseCSV(fs.readFileSync(path.join(CSV, 'pokemon_abilities.csv'), 'utf8')).slice(1);
const names = new Map(parseCSV(fs.readFileSync(path.join(CSV, 'ability_names.csv'), 'utf8')).slice(1).filter((r) => r[1] === '9').map((r) => [+r[0], r[2]]));
const gen = fs.readFileSync(path.resolve(import.meta.dirname, '../shared/src/data/abilities.ts'), 'utf8');
const impl = new Set([...gen.matchAll(/\["([a-z0-9-]+)",\{/g)].map((m) => m[1]));
const used = new Map<number, number>();
for (const r of pa) { const pid = +r[0]; if (pid < 1 || pid > 1025) continue; used.set(+r[1], (used.get(+r[1]) ?? 0) + 1); }
const idfOf = new Map(ab.map((r) => [+r[0], r[1]]));
const unimpl = [...used.keys()].map((id) => ({ idf: idfOf.get(id), name: names.get(id), n: used.get(id) }))
  .filter((x) => x.idf && !impl.has(x.idf)).sort((a, b) => b.n - a.n);
console.log(`implemented: ${impl.size} | abilities in use by the roster: ${used.size} | not yet implemented: ${unimpl.length}`);
console.log(unimpl.map((x) => `${x.idf} (${x.n}) — ${x.name}`).join('\n'));
