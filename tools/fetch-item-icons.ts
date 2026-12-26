// Downloads the official Pokémon item sprites (PokeAPI sprites project) for every held item,
// replacing the generated placeholder icons. Same file names, so no client change is needed.
// The sprites are Nintendo/Game Freak/Creatures artwork — private, non-commercial use only.
// Usage: npm run fetch-item-icons
import fs from 'node:fs';
import path from 'node:path';
import { DEX } from '../shared/src/index';
import { writeItemIconHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/items');
const BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items';

fs.mkdirSync(OUT, { recursive: true });
let written = 0;
const failures: string[] = [];
for (const id of Object.keys(DEX.items)) {
  const url = `${BASE}/${id}.png`;
  const res = await fetch(url);
  if (!res.ok) {
    failures.push(`${id}: HTTP ${res.status}`);
    continue;
  }
  fs.writeFileSync(path.join(OUT, `${id}.png`), Buffer.from(await res.arrayBuffer()));
  written++;
}

writeItemIconHashes();

const artPath = path.join(ROOT, 'ART.md');
let art = fs.existsSync(artPath) ? fs.readFileSync(artPath, 'utf8') : '# Art\n\n';
const section = `<!-- item-icons:start -->
## Item icons

\`client/public/assets/items/<id>.png\` are the **official Pokémon item sprites** (Nintendo / Game Freak /
Creatures), fetched from the [PokeAPI sprites](https://github.com/PokeAPI/sprites) project with
\`tools/fetch-item-icons.ts\` (\`npm run fetch-item-icons\`). Private, non-commercial use only.
Re-run \`npm run item-icons\` to fall back to the original generated pixel icons.
<!-- item-icons:end -->`;
if (art.includes('<!-- item-icons:start -->')) {
  art = art.replace(/<!-- item-icons:start -->[\s\S]*?<!-- item-icons:end -->/, section);
} else {
  art = art.trimEnd() + `\n\n${section}\n`;
}
fs.writeFileSync(artPath, art);

console.log(`fetch-item-icons: wrote ${written} official icon(s)`);
if (failures.length) {
  console.error('failures:\n' + failures.join('\n'));
  process.exitCode = 1;
}
