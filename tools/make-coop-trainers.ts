// Draws the three co-op doubles gauntlet opponents' emblems (original art, painted here in
// code — no external art): the same visual family as the Type Master sigils in
// tools/fetch-trainers.ts (a coloured sigil on a dark disc). Then it rewrites
// client/src/trainer-hashes.ts (cache-busting ?v= hashes).
//
// Usage: npx tsx tools/make-coop-trainers.ts   (re-run any time to refresh)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { writeTrainerHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/trainers');

const SIZE = 96;
const C = SIZE / 2;
type RGB = [number, number, number];
const SIGIL: Record<string, RGB> = {
  // Tamsin & Cole, the Twin Vanguard: two linked relay rings (the handoff theme).
  'coop-vanguard': [168, 130, 255], // Relay violet
  // Grudgin, the Nightkeeper: a crescent moon inside an eye (Deep Night weather room).
  'coop-nightkeeper': [112, 128, 255], // Deep Night blue
  // Hexensage Anthea, Arena Apex: a four-point star inside a bell (the qwen final boss).
  'coop-apex-anthea': [255, 196, 64], // Apex gold
};
const DISC: RGB = [26, 29, 48]; // dark navy, the UI's panel tone

const segDist = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - (ax + t * vx), y - (ay + t * vy));
};

function sigilAt(id: string, x: number, y: number): boolean {
  switch (id) {
    case 'coop-vanguard': // two overlapping rings with a cross-link (a relay handoff)
      {
        const r1 = Math.abs(Math.hypot(x + 11, y - 6) - 15) <= 4.5;
        const r2 = Math.abs(Math.hypot(x - 11, y + 6) - 15) <= 4.5;
        const link = segDist(x, y, -11, -6, 11, 6) <= 2.5;
        return r1 || r2 || link;
      }
    case 'coop-nightkeeper': // a waxing crescent moon nested in an open eye
      {
        const lens = (x / 27) ** 2 + (y / 15) ** 2 <= 1;
        if (!lens) return false;
        const outer = Math.hypot(x, y + 2) <= 14;
        const bite = Math.hypot(x - 7, y + 2) <= 11;
        const moon = outer && !bite;
        const pupil = Math.hypot(x, y) <= 4;
        return moon || pupil;
      }
    case 'coop-apex-anthea': // a bell silhouette inside a star of four points
      {
        const star = Math.abs(x) ** 0.5 + Math.abs(y) ** 0.5 <= 30 ** 0.5;
        const bell = y >= -16 && y <= 18 && Math.abs(x) <= 10 + Math.max(0, y + 6) * 0.35
          && !(y > 4 && Math.abs(x) < 6); // hollow bell mouth
        return star && !bell;
      }
    default:
      return false;
  }
}

// ---------------------------------------------------------------- PNG encoder (same as tools/make-sprites.ts)
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w: number, h: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const id of Object.keys(SIGIL)) {
  const col = SIGIL[id]!;
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  const set = (x: number, y: number, c: RGB) => {
    const i = (y * SIZE + x) * 4;
    rgba[i] = c[0];
    rgba[i + 1] = c[1];
    rgba[i + 2] = c[2];
    rgba[i + 3] = 255;
  };
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x + 0.5 - C;
      const dy = y + 0.5 - C;
      const r = Math.hypot(dx, dy);
      if (r > 46) continue; // outside the disc
      set(x, y, r > 43 ? col : DISC); // rim ring in the sigil colour, dark disc inside
      if (sigilAt(id, dx, dy)) set(x, y, col);
    }
  }
  fs.writeFileSync(path.join(OUT, `${id}.png`), encodePng(SIZE, SIZE, rgba));
  console.log(`make-coop-trainers: ${id}.png (original emblem, ${SIZE}x${SIZE})`);
}

writeTrainerHashes();
console.log('make-coop-trainers: trainer-hashes.ts updated');
