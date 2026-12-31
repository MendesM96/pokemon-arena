// Original placeholder art for the custom Arcana creature (Moltara): 32x32 pixel art scaled 3x,
// front and back. Run: npx tsx tools/make-arcana-sprites.ts
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = path.resolve(import.meta.dirname, '../client/public/assets/creatures');
const GRID = 32;
const SCALE = 3;
type RGBA = [number, number, number];
const INK: RGBA = [38, 28, 40];
const SHELL: RGBA = [176, 150, 96];
const SHELL_DARK: RGBA = [128, 104, 68];
const BODY: RGBA = [166, 185, 26];
const EYE: RGBA = [250, 250, 240];

function draw(back: boolean): (RGBA | null)[] {
  const px: (RGBA | null)[] = Array(GRID * GRID).fill(null);
  const set = (x: number, y: number, c: RGBA) => { if (x >= 0 && y >= 0 && x < GRID && y < GRID) px[y * GRID + x] = c; };
  const oval = (cx: number, cy: number, rx: number, ry: number, c: RGBA) => {
    const d = (x: number, y: number, a: number, b: number) => ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2;
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (d(x, y, rx, ry) <= 1) set(x, y, c);
      else if (d(x, y, rx + 1, ry + 1) <= 1) set(x, y, INK);
    }
  };
  // legs
  for (const x of [7, 12, 19, 24]) for (let y = 25; y < 29; y++) { set(x, y, INK); set(x + 1, y, INK); }
  // antennae
  for (let i = 0; i < 6; i++) { set(11 - i, 9 - i, INK); set(20 + i, 9 - i, INK); }
  oval(4.5, 3.5, 1, 1, BODY);
  oval(26.5, 3.5, 1, 1, BODY);
  if (back) {
    oval(15.5, 11, 6, 4, BODY);
    oval(15.5, 18.5, 11, 8, SHELL);
    for (let y = 12; y < 27; y++) set(15, y, SHELL_DARK), set(16, y, SHELL_DARK);
    for (let x = 8; x < 24; x++) set(x, 17 + Math.round(((x - 15.5) / 6) ** 2), SHELL_DARK);
    for (let x = 9; x < 23; x++) set(x, 22 + Math.round(((x - 15.5) / 6) ** 2), SHELL_DARK);
  } else {
    oval(15.5, 14, 11, 8, SHELL);
    for (const x of [8, 12, 19, 23]) for (let y = 8; y < 13; y++) set(x, y, SHELL_DARK);
    oval(15.5, 20.5, 7, 5, BODY);
    for (const ex of [11, 18]) {
      for (let y = 18; y < 21; y++) for (let x = ex; x < ex + 3; x++) set(x, y, EYE);
      set(ex + 1, 19, INK); set(ex + 1, 20, INK);
    }
    for (let x = 14; x < 18; x++) set(x, 23, INK);
  }
  return px;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer) {
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let c = 0xffffffff;
  for (const b of td) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  const out = Buffer.alloc(td.length + 8);
  out.writeUInt32BE(data.length, 0);
  td.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, td.length + 4);
  return out;
}
function png(px: (RGBA | null)[]) {
  const size = GRID * SCALE;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = px[Math.floor(y / SCALE) * GRID + Math.floor(x / SCALE)];
    if (c) raw.set([...c, 255], y * (size * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hash = crypto.createHash('sha256');
for (const view of ['front', 'back'] as const) {
  const data = png(draw(view === 'back'));
  fs.writeFileSync(path.join(OUT, `moltara-${view}.png`), data);
  hash.update(data);
}
console.log(`moltara sprite hash: ${hash.digest('hex').slice(0, 10)} (client/src/sprite-hashes.ts)`);
