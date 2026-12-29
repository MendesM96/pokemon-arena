// Downloads trainer portraits for the challenge gauntlet opponents from the Pokémon Showdown fan
// trainer sprite set (https://play.pokemonshowdown.com/sprites/trainers/) into
// client/public/assets/trainers/<id>.png, and draws the five "Type Master" emblems (original art,
// painted here in code: a coloured sigil on a dark disc — no external art for them).
// Then it rewrites client/src/trainer-hashes.ts (cache-busting ?v= hashes).
//
// Attribution: the Showdown trainer sprites are fan artwork collected by the Pokémon Showdown
// project (artist credits: https://play.pokemonshowdown.com/sprites/trainers/?filter=credited).
// Only for this private, non-commercial game.
//
// Usage: npx tsx tools/fetch-trainers.ts   (re-run any time to refresh)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { writeTrainerHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/trainers');
const BASE = 'https://play.pokemonshowdown.com/sprites/trainers';

/** Local file id -> Showdown sprite id. Art is picked to match each roster's source game:
 *  Gen 3 (FRLG-style) for Kanto, Gen 2 (HGSS-style) for Johto, Gen 3 (Emerald-style) for Hoenn,
 *  D/P-gen art for Sinnoh, BW art for Unova, XY art for Kalos, SM art for Alola, SwSh for Galar
 *  and SV for Paldea. Every id below was probed with an HTTP 200 before being listed here. */
const SHOWDOWN_IDS: Record<string, string> = {
  // Kanto (FRLG-style art)
  lorelei: 'lorelei-gen3',
  bruno: 'bruno-gen3',
  agatha: 'agatha-gen3',
  lance: 'lance-gen3',
  blue: 'blue-gen3champion', // Champion Blue, as he appears on the champion podium
  brock: 'brock-gen3',
  misty: 'misty-gen3',
  surge: 'ltsurge-gen3', // Lt. Surge ("ltsurge" on Showdown)
  erika: 'erika-gen3',
  giovanni: 'giovanni-gen3',
  // Johto (Gen 2 / HGSS-style art)
  will: 'will-gen2',
  koga: 'koga-gen2',
  bruno2: 'bruno-gen2', // Johto's Bruno — same trainer as Kanto's, Gen 2 art
  karen: 'karen-gen2',
  lance2: 'lance-gen2', // Champion Lance of Johto, Gen 2 art
  falkner: 'falkner-gen2',
  bugsy: 'bugsy-gen2',
  whitney: 'whitney-gen2',
  morty: 'morty-gen2',
  chuck: 'chuck-gen2',
  jasmine: 'jasmine-gen2',
  pryce: 'pryce-gen2',
  clair: 'clair-gen2',
  // Hoenn (Emerald-style Gen 3 art)
  sidney: 'sidney-gen3',
  phoebe: 'phoebe-gen3',
  glacia: 'glacia-gen3',
  drake: 'drake-gen3',
  steven: 'steven-gen3',
  roxanne: 'roxanne-gen3',
  brawly: 'brawly',
  wattson: 'wattson',
  flannery: 'flannery',
  norman: 'norman',
  winona: 'winona',
  tate: 'tate',
  liza: 'liza',
  juan: 'juan-gen3',
  // Sinnoh (D/P-gen art)
  aaron: 'aaron',
  bertha: 'bertha',
  flint: 'flint',
  lucian: 'lucian',
  cynthia: 'cynthia',
  roark: 'roark',
  gardenia: 'gardenia',
  fantina: 'fantina',
  maylene: 'maylene',
  crasherwake: 'crasherwake',
  byron: 'byron',
  candice: 'candice',
  volkner: 'volkner',
  // Unova (BW art)
  shauntal: 'shauntal',
  grimsley: 'grimsley',
  caitlin: 'caitlin',
  marshal: 'marshal',
  alder: 'alder',
  // Kalos (XY art)
  malva: 'malva',
  siebold: 'siebold',
  wikstrom: 'wikstrom',
  drasna: 'drasna',
  diantha: 'diantha',
  // Alola (SM art)
  molayne: 'molayne',
  olivia: 'olivia',
  hala: 'hala',
  kahili: 'kahili',
  kukui: 'kukui',
  // Galar (SwSh art)
  milo: 'milo',
  nessa: 'nessa',
  kabu: 'kabu',
  bea: 'bea',
  opal: 'opal',
  gordie: 'gordie',
  piers: 'piers',
  raihan: 'raihan',
  leon: 'leon',
  // Paldea (SV art)
  katy: 'katy',
  brassius: 'brassius',
  iono: 'iono',
  kofu: 'kofu',
  larry: 'larry',
  ryme: 'ryme',
  tulip: 'tulip',
  grusha: 'grusha',
  geeta: 'geeta',
};

/** PNG IHDR width/height (big-endian at bytes 16..24). */
function pngSize(buf: Buffer): [number, number] {
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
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

// ---------------------------------------------------------------- downloaded Showdown portraits
fs.mkdirSync(OUT, { recursive: true });
const failures: string[] = [];
for (const [id, showdownId] of Object.entries(SHOWDOWN_IDS)) {
  const url = `${BASE}/${showdownId}.png`;
  const res = await fetch(url);
  if (!res.ok) {
    failures.push(`${id} (${url}): HTTP ${res.status}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const [w, h] = pngSize(buf);
  fs.writeFileSync(path.join(OUT, `${id}.png`), buf);
  console.log(`fetch-trainers: ${id}.png <- ${showdownId}.png (${w}x${h})`);
}

// ---------------------------------------------------------------- Type Master emblems (original art)
// The Type Masters are original characters with no canon art, so each gets an abstract sigil in
// her/his type colour on a dark disc, drawn here pixel by pixel (same visual family as the
// code-painted UI art in client/src/game/art.ts).
const SIZE = 96;
const C = SIZE / 2;
type RGB = [number, number, number];
const SIGIL: Record<string, RGB> = {
  pyra: [238, 129, 48], // Fire
  fern: [122, 199, 76], // Grass
  mira: [249, 85, 135], // Psychic
  rex: [194, 46, 40], // Fighting
  nova: [247, 208, 44], // Apex champion (gold)
};
const DISC: RGB = [26, 29, 48]; // dark navy, the UI's panel tone

/** Point-in-triangle (apex-up flame mark). */
const inTri = (x: number, y: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
  const s = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
  const t = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const u = (cx - bx) * (y - by) - (cy - by) * (x - bx);
  return (s >= 0 && t >= 0 && u >= 0) || (s <= 0 && t <= 0 && u <= 0);
};
/** Distance from point to segment. */
const segDist = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - (ax + t * vx), y - (ay + t * vy));
};

function sigilAt(id: string, x: number, y: number): boolean {
  switch (id) {
    case 'pyra': // flame: a tall apex-up triangle
      return inTri(x, y, 0, -24, -17, 14, 17, 14);
    case 'fern': // leaf: a diagonal pointed ellipse
      {
        const u = (x + y) / Math.SQRT2;
        const v = (y - x) / Math.SQRT2;
        return (u / 26) ** 2 + (v / 11) ** 2 <= 1;
      }
    case 'mira': // all-seeing eye: lens + pupil with a bright core
      {
        const lens = (x / 26) ** 2 + (y / 15) ** 2 <= 1;
        if (!lens) return false;
        const r = Math.hypot(x, y);
        return r > 9 || r <= 4; // lens ring, dark pupil, bright core
      }
    case 'rex': // two stacked power chevrons
      return segDist(x, y, -18, 6, 0, -12) <= 4.5 || segDist(x, y, 0, -12, 18, 6) <= 4.5
        || segDist(x, y, -18, 22, 0, 4) <= 4.5 || segDist(x, y, 0, 4, 18, 22) <= 4.5;
    case 'nova': // four-point apex star
      {
        const star = Math.abs(x) ** 0.5 + Math.abs(y) ** 0.5 <= 30 ** 0.5;
        const cut = Math.abs(x) ** 0.5 + Math.abs(y) ** 0.5 <= 9 ** 0.5; // negative-space core
        return star && !cut;
      }
    default:
      return false;
  }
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
  console.log(`fetch-trainers: ${id}.png (original emblem, ${SIZE}x${SIZE})`);
}

writeTrainerHashes();
console.log(`fetch-trainers: wrote ${Object.keys(SIGIL).length} emblems + ${Object.keys(SHOWDOWN_IDS).length - failures.length} portrait(s); trainer-hashes.ts updated`);
if (failures.length) {
  console.error('failures:\n' + failures.join('\n'));
  process.exitCode = 1;
}
