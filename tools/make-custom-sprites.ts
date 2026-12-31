// Original placeholder pixel art (96x96 PNG, front and back) for the Arena Originals creatures.
// Run: npx tsx tools/make-custom-sprites.ts
// Each creature is drawn from a few shapes on a 32x32 grid scaled 3x, outlined automatically.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const OUT = path.resolve(import.meta.dirname, '../client/public/assets/creatures');
const GRID = 32;
const SCALE = 3;

type Shape =
  | { e: [cx: number, cy: number, rx: number, ry: number]; c: string; face?: boolean }
  | { r: [x: number, y: number, w: number, h: number]; c: string; face?: boolean };

/** `face` shapes (eyes, snouts) are only drawn on the front view. */
const ART: Record<string, Shape[]> = {
  bellwarden: [
    { e: [16, 6, 3, 3], c: '8a8fa8' }, { e: [16, 16, 9, 9], c: 'b7b7ce' }, { r: [7, 16, 19, 8], c: 'b7b7ce' },
    { r: [4, 23, 25, 3], c: '8a8fa8' }, { e: [16, 28, 3, 3], c: '735797' }, { r: [9, 10, 2, 9], c: 'dcdcec' },
    { r: [11, 15, 3, 4], c: '3b2a5c', face: true }, { r: [19, 15, 3, 4], c: '3b2a5c', face: true },
  ],
  silkmarten: [
    { e: [25, 14, 4, 9], c: 'e8e4d0' }, { e: [16, 21, 8, 7], c: 'a6b91a' }, { r: [9, 25, 4, 5], c: '6f7c12' },
    { r: [19, 25, 4, 5], c: '6f7c12' }, { e: [13, 11, 7, 6], c: 'a6b91a' }, { e: [8, 5, 2, 3], c: '6f7c12' }, { e: [17, 5, 2, 3], c: '6f7c12' },
    { r: [9, 10, 2, 2], c: '1c1c1c', face: true }, { r: [15, 10, 2, 2], c: '1c1c1c', face: true }, { e: [12, 14, 3, 2], c: 'e8e4d0', face: true },
  ],
  parrotide: [
    { e: [16, 27, 13, 3], c: '96d9d6' }, { e: [16, 18, 7, 8], c: '6390f0' }, { e: [6, 17, 4, 7], c: 'a98ff3' }, { e: [26, 17, 4, 7], c: 'a98ff3' },
    { e: [16, 9, 6, 6], c: '6390f0' }, { e: [16, 3, 2, 3], c: 'f7d02c' }, { e: [16, 20, 4, 5], c: 'cfe6ff', face: true },
    { r: [12, 7, 2, 2], c: '1c1c1c', face: true }, { r: [18, 7, 2, 2], c: '1c1c1c', face: true }, { e: [16, 12, 3, 2], c: 'ee8130', face: true },
  ],
  oathound: [
    { e: [27, 15, 3, 7], c: 'c22e28' }, { e: [17, 20, 10, 7], c: '705746' }, { r: [8, 23, 4, 7], c: '4d3b2f' }, { r: [22, 23, 4, 7], c: '4d3b2f' },
    { e: [11, 12, 7, 7], c: '705746' }, { r: [4, 2, 3, 7], c: '4d3b2f' }, { r: [15, 2, 3, 7], c: '4d3b2f' }, { r: [7, 18, 10, 3], c: 'c22e28' },
    { r: [7, 10, 2, 2], c: 'f7d02c', face: true }, { r: [13, 10, 2, 2], c: 'f7d02c', face: true }, { e: [11, 15, 3, 2], c: '2a1f19', face: true },
  ],
};

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  let c = 0xffffffff;
  for (const b of body) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}

function png(grid: (string | null)[][]): Buffer {
  const size = GRID * SCALE;
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = grid[Math.floor(y / SCALE)]![Math.floor(x / SCALE)];
      if (!c) continue;
      const at = y * (1 + size * 4) + 1 + x * 4;
      for (let k = 0; k < 3; k++) raw[at + k] = parseInt(c.slice(k * 2, k * 2 + 2), 16);
      raw[at + 3] = 255;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function draw(shapes: Shape[], back: boolean): (string | null)[][] {
  const grid: (string | null)[][] = Array.from({ length: GRID }, () => Array<string | null>(GRID).fill(null));
  for (const s of shapes) {
    if (back && s.face) continue;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const inside = 'e' in s
          ? ((x - s.e[0]) / (s.e[2] + 0.4)) ** 2 + ((y - s.e[1]) / (s.e[3] + 0.4)) ** 2 <= 1
          : x >= s.r[0] && x < s.r[0] + s.r[2] && y >= s.r[1] && y < s.r[1] + s.r[3];
        // The back view is the mirrored silhouette.
        if (inside) grid[y]![back ? GRID - 1 - x : x] = s.c;
      }
    }
  }
  const outline = grid.map((row) => [...row]);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      if (!grid[y]![x] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => grid[y + dy!]?.[x + dx!])) outline[y]![x] = '1c1a2e';
    }
  }
  return outline;
}

for (const [id, shapes] of Object.entries(ART)) {
  fs.writeFileSync(path.join(OUT, `${id}-front.png`), png(draw(shapes, false)));
  fs.writeFileSync(path.join(OUT, `${id}-back.png`), png(draw(shapes, true)));
}
// Print the cache-busting entries for client/src/sprite-hashes.ts (same digest as write-sprite-hashes.ts,
// without rewriting the other generated files).
for (const id of Object.keys(ART)) {
  const h = crypto.createHash('sha256');
  for (const view of ['front', 'back']) h.update(fs.readFileSync(path.join(OUT, `${id}-${view}.png`)));
  console.log(`  "${id}": "${h.digest('hex').slice(0, 10)}",`);
}
