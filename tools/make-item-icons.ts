// Generates a 24x24 pixel icon for every held item into client/public/assets/items/<id>.png,
// then refreshes the item-icon section of ART.md. Run: npm run item-icons
import fs from 'node:fs';
import path from 'node:path';
import { ITEMS } from '../shared/src/index';
import { drawItemIcon, ITEM_ICON_SECTION } from './item-icons-lib';
import { writeItemIconHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/items');

fs.mkdirSync(OUT, { recursive: true });
let written = 0;
const names = Object.keys(ITEMS);
for (const id of names) {
  const file = path.join(OUT, `${id}.png`);
  fs.writeFileSync(file, drawItemIcon(ITEMS[id]!));
  written++;
}
const artPath = path.join(ROOT, 'ART.md');
let art = fs.existsSync(artPath) ? fs.readFileSync(artPath, 'utf8') : `# Art\n\n${ITEM_ICON_SECTION}\n`;
if (art.includes('<!-- item-icons:start -->')) {
  art = art.replace(/<!-- item-icons:start -->[\s\S]*?<!-- item-icons:end -->/, ITEM_ICON_SECTION);
} else {
  art = art.trimEnd() + `\n\n${ITEM_ICON_SECTION}\n`;
}
fs.writeFileSync(artPath, art);
writeItemIconHashes();
console.log(`item-icons: wrote ${written} icons to ${path.relative(ROOT, OUT)}`);
