// Draws the icons of the custom (Underdog) items into client/public/assets/items/<id>.png.
// Original art, 30x30 like the official icons. It writes only the ids in CUSTOM_ITEMS, so the
// other icons are never touched. Run: npm run custom-item-icons
import fs from 'node:fs';
import path from 'node:path';
import { CUSTOM_ITEMS } from '../shared/src/index';
import { encodePng } from './item-icons-lib';
import { writeItemIconHashes } from './write-sprite-hashes';

const SIZE = 30;
type RGB = [number, number, number];
type Pt = [number, number];
type Shape = (x: number, y: number) => boolean;

const rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as RGB;
const OUTLINE = rgb('#231a2e');
const WHITE = rgb('#ffffff');

// ---------------------------------------------------------------- shapes
const ellipse = (cx: number, cy: number, rx: number, ry = rx): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const box = (x0: number, y0: number, x1: number, y1: number): Shape => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const poly = (...p: Pt[]): Shape => (x, y) => {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[i]!, [bx, by] = p[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
const line = (ax: number, ay: number, bx: number, by: number, w: number): Shape => (x, y) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= w / 2;
};

class Icon {
  px: (RGB | null)[] = new Array(SIZE * SIZE).fill(null);
  /** A cel-shaded part: lit on the upper-left rim, shaded on the lower-right rim. */
  part(shape: Shape, color: string) {
    const base = rgb(color);
    const at = (x: number, y: number) => shape(x + 0.5, y + 0.5);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      if (!at(x, y)) continue;
      const lit = !at(x - 2, y - 2);
      const shaded = !at(x + 2, y + 2);
      this.px[y * SIZE + x] = shaded ? mix(base, OUTLINE, 0.35) : lit ? mix(base, WHITE, 0.35) : base;
    }
  }
  /** A flat detail drawn over the parts. */
  flat(shape: Shape, color: string) {
    const c = rgb(color);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (shape(x + 0.5, y + 0.5)) this.px[y * SIZE + x] = c;
  }
  png(): Buffer {
    const out = new Uint8Array(SIZE * SIZE * 4);
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && !!this.px[y * SIZE + x];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const c = this.px[y * SIZE + x] ?? (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1) ? OUTLINE : null);
      if (c) out.set([...c, 255], (y * SIZE + x) * 4);
    }
    return encodePng(SIZE, SIZE, out);
  }
}

const shield: Pt[] = [[5, 4], [25, 4], [25, 15], [21, 23], [15, 27], [9, 23], [5, 15]];

const DRAW: Record<string, (i: Icon) => void> = {
  // A red talisman disc on a loop, with a sword-bright star.
  'underdog-charm': (i) => {
    i.part((x, y) => ellipse(15, 6, 5)(x, y) && !ellipse(15, 6, 2.4)(x, y), '#d9b14a');
    i.part(ellipse(15, 18, 10), '#d94c4c');
    i.part(ellipse(15, 18, 6.5), '#f3d372');
    i.flat(poly([15, 12.5], [16.7, 16.3], [20.5, 18], [16.7, 19.7], [15, 23.5], [13.3, 19.7], [9.5, 18], [13.3, 16.3]), '#a8282f');
  },
  // A paper ward with a blue seal.
  'underdog-ward': (i) => {
    i.part(poly([8, 3], [22, 3], [22, 27], [18.5, 24], [15, 27], [11.5, 24], [8, 27]), '#f1e6c4');
    i.part(box(6, 3, 24, 7), '#4a78c8');
    i.flat(ellipse(15, 15, 4.6), '#3f6fc4');
    i.flat(ellipse(15, 15, 2), '#f1e6c4');
    i.flat(box(12, 21, 18, 22), '#3f6fc4');
  },
  // An open spellbook with a rising spark.
  'underdog-spell': (i) => {
    i.part(poly([2, 13], [15, 16], [28, 13], [28, 25], [15, 28], [2, 25]), '#7b4bb3');
    i.part(poly([4, 12], [14, 14], [14, 25], [4, 23]), '#f6ecd2');
    i.part(poly([16, 14], [26, 12], [26, 23], [16, 25]), '#f6ecd2');
    for (const y of [17, 20]) { i.flat(line(6, y - 1, 12, y, 1), '#8a78a8'); i.flat(line(18, y, 24, y - 1, 1), '#8a78a8'); }
    i.part(poly([15, 1], [17, 6], [22, 7], [17, 9], [15, 13], [13, 9], [8, 7], [13, 6]), '#ff8fd8');
  },
  // A square stone tower shield.
  'underdog-bulwark': (i) => {
    i.part(poly([6, 7], [6, 3], [10, 3], [10, 5], [13, 5], [13, 3], [17, 3], [17, 5], [20, 5], [20, 3], [24, 3], [24, 7], [24, 22], [15, 27], [6, 22]), '#9aa3ad');
    for (const y of [10, 16]) i.flat(box(7, y, 23, y + 1), '#5f6873');
    i.flat(box(14, 7, 15, 10), '#5f6873');
    i.flat(box(10, 11, 11, 16), '#5f6873');
    i.flat(box(19, 11, 20, 16), '#5f6873');
    i.flat(box(14, 17, 15, 23), '#5f6873');
  },
  // A gold gauntlet fist.
  'underdog-might': (i) => {
    i.part(box(8, 19, 22, 27), '#a8322f');
    i.part(box(7, 10, 23, 21), '#e8b33c');
    for (const x of [7, 11.2, 15.4, 19.6]) i.part(box(x, 4, x + 3.6, 12), '#e8b33c');
    i.part(poly([6, 14], [17, 14], [19, 18], [9, 19], [4, 17]), '#f3c95a');
    i.flat(box(9, 23, 21, 24), '#f3d372');
  },
  // A lightning bolt in front of a violet orb (Sp. Atk + Speed).
  'underdog-surge': (i) => {
    i.part(ellipse(15, 15, 12), '#6a55c9');
    i.flat(ellipse(10, 9, 2.5, 1.8), '#b9adf5');
    i.part(poly([18, 2], [8, 17], [14, 17], [11, 28], [23, 12], [16, 12], [21, 2]), '#ffe24d');
  },
  // A winged boot (Attack + Speed).
  'underdog-rush': (i) => {
    i.part(poly([11, 5], [19, 5], [19, 17], [26, 20], [27, 25], [11, 25]), '#d4533c');
    i.part(box(11, 24, 27, 27), '#6b3a2a');
    i.part(box(11, 4, 19, 8), '#f3d372');
    i.part(poly([15, 15], [2, 6], [5, 12], [2, 13], [6, 17], [4, 19], [14, 20]), '#eef4ff');
  },
  // A spiral shell (Defense + Speed).
  'underdog-shell': (i) => {
    i.part(poly([3, 24], [8, 27], [27, 24], [22, 18]), '#f0c9a0');
    i.part(ellipse(16, 15, 11), '#3fa58c');
    i.part(ellipse(18, 16, 7), '#5cc4a6');
    i.part(ellipse(19.5, 17, 3.8), '#8fe0c4');
    for (const [x, y] of [[8, 8], [15, 4], [23, 6]] as Pt[]) i.part(poly([x - 2, y + 3], [x, y - 2], [x + 3, y + 2]), '#f3e6c4');
  },
  // A hanging veil under a circlet (Sp. Def + Speed).
  'underdog-veil': (i) => {
    i.part(poly([9, 6], [21, 6], [27, 26], [23, 23], [19, 27], [15, 23], [11, 27], [7, 23], [3, 26]), '#8fb7ee');
    i.flat(line(11, 11, 8, 22, 1.4), '#d8e8ff');
    i.flat(line(19, 11, 21, 22, 1.4), '#5f86c4');
    i.part(box(8, 4, 22, 8), '#e8b33c');
    i.part(ellipse(15, 5, 2.8), '#e06ab0');
  },
  // An iron anchor (HP + Defense).
  'underdog-anchor': (i) => {
    const iron = '#6f8fae';
    i.part((x, y) => ellipse(15, 15, 12)(x, y) && !ellipse(15, 14, 8.4)(x, y) && y > 17, iron);
    i.part(box(13, 8, 17, 26), iron);
    i.part(box(8, 10, 22, 13), iron);
    i.part((x, y) => ellipse(15, 5.5, 4.4)(x, y) && !ellipse(15, 5.5, 1.8)(x, y), iron);
    i.part(poly([1, 20], [7, 15], [8, 22]), iron);
    i.part(poly([29, 20], [23, 15], [22, 22]), iron);
  },
  // A studded wooden club (HP + Attack).
  'underdog-brute': (i) => {
    for (const [x, y] of [[13, 3], [23, 4], [27, 13], [11, 10], [21, 19]] as Pt[]) i.part(ellipse(x, y, 2.4), '#c9ced6');
    i.part(line(5, 25, 12, 18, 5), '#7a4a2c');
    i.part(poly([9, 16], [16, 4], [25, 6], [26, 15], [15, 21]), '#a86a3a');
    for (const [x, y] of [[17, 9], [21, 13], [15, 15]] as Pt[]) i.part(ellipse(x, y, 1.7), '#c9ced6');
    i.part(ellipse(5, 25, 3.2), '#d4533c');
  },
  // A wizard hat with a star (HP + Sp. Atk).
  'underdog-sage': (i) => {
    i.part(poly([17, 2], [25, 5], [19, 8], [23, 22], [7, 22], [12, 9]), '#4b59b8');
    i.part(ellipse(15, 23, 13, 4), '#4b59b8');
    i.part(poly([8, 18], [22, 18], [23, 22], [7, 22]), '#e8b33c');
    i.flat(poly([15, 9], [16.2, 12], [19.5, 12.5], [16.8, 14], [17.6, 17], [15, 15.2], [12.4, 17], [13.2, 14], [10.5, 12.5], [13.8, 12]), '#ffe24d');
  },
  // A shield with a gem (HP + Sp. Def).
  'underdog-aegis': (i) => {
    i.part(poly(...shield), '#e8b33c');
    i.part(poly([8, 7], [22, 7], [22, 14.5], [19, 20.5], [15, 23.5], [11, 20.5], [8, 14.5]), '#3f8f9c');
    i.part(poly([15, 9], [20, 14], [15, 20], [10, 14]), '#7ff0e4');
  },
};

const out = path.resolve(import.meta.dirname, '../client/public/assets/items');
for (const id of Object.keys(CUSTOM_ITEMS)) {
  const draw = DRAW[id];
  if (!draw) throw new Error(`custom-item-icons: no drawing for ${id}`);
  const icon = new Icon();
  draw(icon);
  fs.writeFileSync(path.join(out, `${id}.png`), icon.png());
}
writeItemIconHashes();
console.log(`custom-item-icons: wrote ${Object.keys(CUSTOM_ITEMS).length} icons`);
