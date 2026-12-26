// Generates original placeholder sprites (96x96 PNG, front and back) for every creature,
// plus ART.md. Run: npm run sprites   (add --force to overwrite existing PNGs)
// The sprites are simple chunky pixel art (32x32 grid scaled 3x) so they are easy to redraw in Krita.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CREATURE_LIST, type Species, type TypeName } from '../shared/src/index';
import { writeSpriteHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/creatures');
const GRID = 32;
const SCALE = 3;
const SIZE = GRID * SCALE; // 96
const force = process.argv.includes('--force');

export const TYPE_COLORS: Record<TypeName, string> = {
  Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c', Ice: '#96d9d6',
  Fighting: '#c22e28', Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3', Psychic: '#f95587', Bug: '#a6b91a',
  Rock: '#b6a136', Ghost: '#735797', Dragon: '#6f35fc', Dark: '#705746', Steel: '#b7b7ce', Fairy: '#d685ad',
};

type RGBA = [number, number, number, number];
const hex = (h: string, a = 255): RGBA => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];
const shade = (c: RGBA, f: number): RGBA => [Math.round(c[0] * f), Math.round(c[1] * f), Math.round(c[2] * f), c[3]];
const mix = (a: RGBA, b: RGBA, t: number): RGBA => [0, 1, 2].map((i) => Math.round(a[i] * (1 - t) + b[i] * t)).concat(255) as RGBA;

// ---------------------------------------------------------------- PNG encoder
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

// ---------------------------------------------------------------- tiny raster
class Grid {
  px: (RGBA | null)[] = new Array(GRID * GRID).fill(null);
  set(x: number, y: number, c: RGBA) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < GRID && y < GRID) this.px[y * GRID + x] = c;
  }
  get(x: number, y: number) {
    return x >= 0 && y >= 0 && x < GRID && y < GRID ? this.px[y * GRID + x] : null;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGBA | ((x: number, y: number) => RGBA)) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, typeof c === 'function' ? c(x, y) : c);
      }
    }
  }
  rect(x0: number, y0: number, w: number, h: number, c: RGBA) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c);
  }
  tri(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, c: RGBA) {
    const minX = Math.floor(Math.min(ax, bx, cx)), maxX = Math.ceil(Math.max(ax, bx, cx));
    const minY = Math.floor(Math.min(ay, by, cy)), maxY = Math.ceil(Math.max(ay, by, cy));
    const sign = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d1 = sign(x, y, ax, ay, bx, by), d2 = sign(x, y, bx, by, cx, cy), d3 = sign(x, y, cx, cy, ax, ay);
        const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
        if (!(neg && pos)) this.set(x, y, c);
      }
    }
  }
  outline(c: RGBA) {
    const add: [number, number][] = [];
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (this.get(x, y)) continue;
      if (this.get(x + 1, y) || this.get(x - 1, y) || this.get(x, y + 1) || this.get(x, y - 1)) add.push([x, y]);
    }
    for (const [x, y] of add) this.set(x, y, c);
  }
  mirrorLeftToRight() {
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID / 2; x++) this.px[y * GRID + (GRID - 1 - x)] = this.px[y * GRID + x];
  }
  toPng(): Buffer {
    const out = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const c = this.px[Math.floor(y / SCALE) * GRID + Math.floor(x / SCALE)];
      if (c) out.set(c, (y * SIZE + x) * 4);
    }
    return encodePng(SIZE, SIZE, out);
  }
}

function hash(s: string) {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
function rand(seed: number) {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- creature drawing
function draw(sp: Species, view: 'front' | 'back'): Grid {
  const r = rand(hash(sp.id));
  const g = new Grid();
  const main = hex(TYPE_COLORS[sp.types[0]]);
  const second = hex(TYPE_COLORS[sp.types[1] ?? sp.types[0]]);
  const accent = sp.types[1] ? second : shade(main, 1.25).map((v, i) => (i < 3 ? Math.min(255, v) : v)) as RGBA;
  const dark = shade(main, 0.75);
  const outline = shade(main, 0.35);
  const back = view === 'back';

  const bodyW = 7 + Math.floor(r() * 4); // half widths (left half, then mirrored)
  const bodyH = 6 + Math.floor(r() * 3);
  const headR = 5 + Math.floor(r() * 3);
  const bodyY = 22;
  const headY = bodyY - bodyH - headR + 5;
  const cx = 15.5;
  const types = new Set(sp.types);

  // Feature layers behind the body
  if (types.has('Flying') || types.has('Dragon') || types.has('Bug')) {
    const wc = types.has('Bug') ? mix(accent, hex('#ffffff'), 0.5) : shade(accent, 0.9);
    g.tri(cx - bodyW + 1, bodyY - 4, cx - bodyW - 7, bodyY - 12 - r() * 3, cx - bodyW - 4, bodyY + 1, wc);
  }
  if (types.has('Electric')) {
    g.tri(cx - bodyW, bodyY + 2, cx - bodyW - 6, bodyY - 3, cx - bodyW - 3, bodyY + 3, accent);
    g.tri(cx - bodyW - 4, bodyY - 2, cx - bodyW - 8, bodyY - 9, cx - bodyW - 3, bodyY - 4, accent);
  }
  if (types.has('Water')) g.tri(cx, headY - headR - 3, cx - 4, headY - headR + 2, cx, headY - headR + 2, accent);

  // Body + head (left half, mirrored later)
  const belly = mix(main, hex('#fff6dc'), 0.45);
  g.ellipse(cx, bodyY, bodyW, bodyH, (x, y) => (!back && Math.hypot((x - cx) / (bodyW * 0.6), (y - bodyY - 1) / (bodyH * 0.7)) < 1 ? belly : y > bodyY + bodyH * 0.4 ? dark : main));
  g.ellipse(cx, headY, headR, headR - 0.5, (_x, y) => (y > headY + headR * 0.5 ? dark : main));
  // Feet
  g.rect(Math.round(cx - bodyW + 1), bodyY + bodyH - 1, 3, 2, dark);

  // Type features on/around the head
  if (types.has('Fire')) {
    g.tri(cx - 2, headY - headR + 1, cx, headY - headR - 5, cx + 0.5, headY - headR + 1, hex('#ffcf4a'));
    g.tri(cx - 4, headY - headR + 2, cx - 3, headY - headR - 2, cx - 1, headY - headR + 1, hex('#ff7a2a'));
  }
  if (types.has('Grass')) g.ellipse(cx - 2, headY - headR - 1, 2, 1.2, hex('#4fa83a'));
  if (types.has('Ice') || types.has('Rock') || types.has('Steel')) {
    const sc = types.has('Ice') ? hex('#e6ffff') : types.has('Steel') ? hex('#dfe3ee') : hex('#8c7a3a');
    g.tri(cx - headR + 1, headY - 1, cx - headR - 2, headY - headR - 1, cx - headR + 3, headY - headR + 1, sc);
  }
  if (types.has('Dark') || types.has('Normal') || types.has('Fighting')) {
    const pointy = types.has('Dark');
    if (pointy) g.tri(cx - headR + 1, headY - headR + 2, cx - headR, headY - headR - 4, cx - headR + 4, headY - headR + 1, dark);
    else g.ellipse(cx - headR + 1.5, headY - headR + 1, 1.6, 2.4, dark);
  }
  if (types.has('Dragon') || types.has('Ground')) g.tri(cx - 3, headY - headR + 1, cx - 5, headY - headR - 3, cx - 2, headY - headR, hex('#f2e6c4'));
  if (types.has('Bug')) {
    g.set(cx - 2, headY - headR, outline);
    g.set(cx - 3, headY - headR - 1, outline);
    g.set(cx - 4, headY - headR - 2, accent);
  }
  if (types.has('Ghost')) {
    for (let x = Math.floor(cx - bodyW); x <= cx; x += 3) g.ellipse(x + 1, bodyY + bodyH, 1.4, 1.4, dark);
  }
  if (types.has('Poison')) {
    g.set(cx - bodyW + 3, bodyY - 2, accent);
    g.set(cx - bodyW + 2, bodyY + 1, accent);
    g.set(cx - 3, bodyY - bodyH + 2, accent);
  }
  if (types.has('Fighting')) g.rect(Math.round(cx - headR), Math.round(headY - 2), headR + 1, 1, hex('#ffffff'));

  g.mirrorLeftToRight();

  // Face (front only) — drawn after mirroring so it can be asymmetric if needed.
  if (!back) {
    const ey = Math.round(headY);
    const ex = 2 + Math.floor(r() * 2);
    for (const sx of [-1, 1]) {
      const x = Math.round(cx + sx * ex);
      g.set(x, ey, hex('#ffffff'));
      g.set(x, ey + 1, hex('#1b1b1b'));
      g.set(x + (sx < 0 ? 0 : 0), ey - 1, hex('#ffffff'));
    }
    if (types.has('Psychic')) g.set(15, ey - 3, hex('#ff3d7f')), g.set(16, ey - 3, hex('#ff3d7f'));
    g.set(15, ey + 3, outline);
    g.set(16, ey + 3, outline);
    // Cheek / accent spots for dual types
    if (sp.types[1]) {
      g.set(Math.round(cx - ex - 2), ey + 2, accent);
      g.set(Math.round(cx + ex + 2), ey + 2, accent);
    }
  } else {
    // Back view: a stripe of the secondary colour down the back.
    for (let y = Math.round(headY - 1); y < bodyY + bodyH - 2; y++) {
      if (g.get(15, y)) g.set(15, y, accent), g.set(16, y, accent);
    }
  }
  if (types.has('Fairy')) {
    g.set(4, 6, hex('#ffffff'));
    g.set(27, 9, hex('#ffe9f6'));
    g.set(25, 4, hex('#ffffff'));
  }
  g.outline(outline);
  return g;
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let written = 0;
  const rows: string[] = [];
  for (const sp of CREATURE_LIST) {
    for (const view of ['front', 'back'] as const) {
      const file = path.join(OUT, `${sp.id}-${view}.png`);
      if (force || !fs.existsSync(file)) {
        fs.writeFileSync(file, draw(sp, view).toPng());
        written++;
      }
      rows.push(`| \`client/public/assets/creatures/${sp.id}-${view}.png\` | ${sp.name} (${sp.types.join('/')}) | ${view} | 96×96 |`);
    }
  }
  writeSpriteHashes(OUT, CREATURE_LIST);
  const md = `# Art

All art in Creature Arena is original. The current sprites are **placeholders** generated by
\`tools/make-sprites.ts\` (chunky 32×32 pixel art scaled 3× to 96×96). Redraw any of them in Krita
and overwrite the file — keep the same name and size.

- Format: PNG, RGBA with a transparent background, **96×96 pixels**.
- Front sprites are shown for the opponent's creatures; back sprites for your own.
- Missing or broken images never break the game: the battle scene and the team builder fall back to a
  coloured placeholder with the creature's initial.
- \`npm run sprites\` only creates files that are missing; \`npm run sprites -- --force\` regenerates all of them
  (this overwrites your drawings!).

## Adding a creature

1. Add an entry to \`shared/src/data/creatures.ts\` (id, name, types, base stats, learnset of 10+ moves).
2. Add \`<id>-front.png\` and \`<id>-back.png\` (96×96) to \`client/public/assets/creatures/\`
   (or run \`npm run sprites\` to generate placeholders).

## Files (${rows.length})

| File | Creature | View | Size |
| --- | --- | --- | --- |
${rows.join('\n')}

Other assets: no image files besides the creature sprites. UI, type badges and backgrounds are drawn in code;
sound effects are synthesized at runtime with the Web Audio API (\`client/src/sound.ts\`).
`;
  fs.writeFileSync(path.join(ROOT, 'ART.md'), md);
  console.log(`sprites: wrote ${written} PNG(s) to ${path.relative(ROOT, OUT)}; ART.md lists ${rows.length} files`);
}

main();
