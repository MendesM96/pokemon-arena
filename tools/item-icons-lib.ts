// Shared item icon drawing: 24x24 pixel-art icons for every held item, keyed by category shape
// and a per-item colour (type colour where the item boosts/repels a type, otherwise a fixed or
// hashed colour). Used by tools/make-item-icons.ts; the ART.md icon section comes from here too.
import zlib from 'node:zlib';
import { ITEMS } from '../shared/src/index';
import { TYPE_COLORS } from './colors';
import type { ItemData, TypeName } from '../shared/src/types';

export const ICON = 24;

type RGBA = [number, number, number, number];
const hex = (h: string): RGBA => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
const shade = (c: RGBA, f: number): RGBA => [Math.max(0, Math.min(255, Math.round(c[0] * f))), Math.max(0, Math.min(255, Math.round(c[1] * f))), Math.max(0, Math.min(255, Math.round(c[2] * f))), 255];

class Canvas {
  px: (RGBA | null)[] = new Array(ICON * ICON).fill(null);
  set(x: number, y: number, c: RGBA) {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && y >= 0 && x < ICON && y < ICON) this.px[y! * ICON + x!] = c;
  }
  get(x: number, y: number) { return x >= 0 && y >= 0 && x < ICON && y < ICON ? this.px[y * ICON + x] : null; }
  rect(x0: number, y0: number, w: number, h: number, c: RGBA) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c); }
  circle(cx: number, cy: number, r: number, c: RGBA, ring?: RGBA) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r && (!ring || d > r - 1.6)) this.set(x, y, ring ?? c);
      else if (d <= r && !ring) this.set(x, y, c);
    }
  }
  outline(c: RGBA) {
    const add: [number, number][] = [];
    for (let y = 0; y < ICON; y++) for (let x = 0; x < ICON; x++) {
      if (this.get(x, y)) continue;
      if (this.get(x + 1, y) || this.get(x - 1, y) || this.get(x, y + 1) || this.get(x, y - 1)) add.push([x, y]);
    }
    for (const [x, y] of add) this.set(x, y, c);
  }
}

function hash(s: string) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }

const TYPE_KEYS = Object.keys(TYPE_COLORS) as TypeName[];
function colorOf(item: ItemData): RGBA {
  if (item.effect.kind === 'typeBoost' || item.effect.kind === 'resistBerry') return hex(TYPE_COLORS[item.effect.type] ?? '#888888');
  const fixed: Record<string, string> = {
    'oran-berry': '#6ec4f0', 'berry-juice': '#e0a040', 'sitrus-berry': '#f0d060', 'lum-berry': '#b8e060',
    'cheri-berry': '#e05050', 'chesto-berry': '#8060c0', 'pecha-berry': '#f0a0c0', 'rawst-berry': '#e08040',
    'aspear-berry': '#60c0b0', 'leppa-berry': '#d05060', 'figy-berry': '#d86050', 'wiki-berry': '#5080d8',
    'mago-berry': '#e8c860', 'aguav-berry': '#68c058', 'iapapa-berry': '#e8a850', 'liechi-berry': '#d870a0',
    'ganlon-berry': '#b0c8d8', 'salac-berry': '#e0c050', 'petaya-berry': '#e890b8', 'apicot-berry': '#6090d8',
    'custap-berry': '#a870d8', 'enigma-berry': '#d8d0a0', 'jaboca-berry': '#90c060', 'rowap-berry': '#b060d0',
    'kee-berry': '#d8c088', 'maranga-berry': '#88a8d8', 'flame-orb': '#e05840', 'toxic-orb': '#b050c0',
    'air-balloon': '#d8d0c0', 'choice-band': '#d86048', 'choice-specs': '#5078d0', 'choice-scarf': '#d878a8',
    'leftovers': '#c8b878', 'black-sludge': '#584860', 'shell-bell': '#d8d0a8', 'big-root': '#c07850',
    'rocky-helmet': '#9890a0', 'focus-sash': '#e8e8e8', 'focus-band': '#d8d8c0', 'white-herb': '#e8e8e0',
    'clear-amulet': '#b8e0e8', 'covert-cloak': '#7868a0', 'expert-belt': '#c8a050', 'muscle-band': '#c86848',
    'wise-glasses': '#7890c8', 'scope-lens': '#d8c878', 'razor-claw': '#a8b0c0', 'wide-lens': '#a8c8d8',
    'bright-powder': '#d8d8e0', 'lax-incense': '#e0d8b0', 'power-herb': '#b8d878', 'sticky-barb': '#806858',
    'assault-vest': '#c85038', 'safety-goggles': '#90b860',
  };
  const fixedColor = fixed[item.id];
  if (fixedColor) return hex(fixedColor);
  const h = hash(item.id);
  const hue = h % 360, sat = 0.55 + (h % 20) / 100, lit = 0.55;
  const f = (n: number) => { const k = (n + hue / 30) % 12; const a = sat * Math.min(lit, 1 - lit); return Math.round(255 * (lit - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) ; };
  return [f(0), f(8), f(4), 255] as RGBA;
}

type Drawer = (c: Canvas, col: RGBA) => void;
const dark = (col: RGBA) => shade(col, 0.55);
const light = (col: RGBA) => shade(col, 1.35);

function berryShape(c: Canvas, col: RGBA) {
  c.circle(12, 14, 7.5, col);
  c.rect(11, 4, 2, 4, shade(col, 0.7)); // stem
  c.rect(13, 5, 4, 2, hex('#4fa83a')); // leaf
  c.set(9, 11, light(col)); c.set(10, 10, light(col));
  c.outline(dark(col));
}
const SHAPES: Record<string, Drawer> = {
  berry: berryShape,
  juice: (c, col) => { c.rect(7, 8, 10, 11, col); c.rect(7, 8, 10, 2, light(col)); c.rect(10, 5, 4, 3, shade(col, 0.8)); c.outline(dark(col)); },
  orb: (c, col) => { c.circle(12, 12, 9, col); c.circle(12, 12, 5, light(col), dark(col)); c.outline(dark(col)); },
  plate: (c, col) => { c.rect(4, 6, 16, 12, col); c.rect(4, 6, 16, 3, light(col)); c.rect(6, 11, 12, 2, light(col)); c.outline(dark(col)); },
  incense: (c, col) => { for (const [y, w] of [[6, 6], [10, 10], [14, 14]] as const) c.rect(12 - w / 2, y, w, 4, y === 6 ? light(col) : col); c.outline(dark(col)); },
  scarf: (c, col) => { c.rect(5, 7, 14, 5, col); c.rect(8, 12, 5, 7, col); c.rect(5, 7, 14, 2, light(col)); c.outline(dark(col)); },
  band: (c, col) => { c.rect(4, 10, 16, 5, col); c.rect(4, 10, 16, 2, light(col)); c.rect(10, 9, 4, 7, shade(col, 0.8)); c.outline(dark(col)); },
  specs: (c, col) => { c.circle(8, 12, 4, col, dark(col)); c.circle(17, 12, 4, col, dark(col)); c.rect(11, 11, 3, 2, dark(col)); },
  lens: (c, col) => { c.circle(12, 12, 9, light(col), dark(col)); c.circle(12, 12, 5, col); },
  powder: (c, col) => { for (const [x, y] of [[7, 8], [15, 7], [11, 12], [6, 16], [16, 15], [12, 19]]) { c.set(x, y, col); c.set(x + 1, y, light(col)); c.set(x, y + 1, col); } },
  herb: (c, col) => { for (let y = 5; y <= 18; y++) for (let x = 12 - Math.floor((y - 5) / 2.4); x <= 12 + Math.floor((y - 5) / 2.4); x++) c.set(x, y, col); c.rect(11, 5, 2, 14, shade(col, 0.75)); c.outline(dark(col)); },
  helmet: (c, col) => { for (let y = 8; y <= 16; y++) { const w = 2 + Math.round((y - 8) * 1.2); c.rect(12 - w, y, w * 2, 1, y < 11 ? light(col) : col); } c.rect(5, 17, 14, 2, dark(col)); c.outline(dark(col)); },
  sash: (c, col) => { for (let i = 0; i < 18; i++) { c.set(4 + i, 18 - i, col); c.set(5 + i, 18 - i, light(col)); c.set(4 + i, 19 - i, dark(col)); } },
  balloon: (c, col) => { c.circle(12, 9, 7, col); c.rect(11, 16, 2, 3, dark(col)); c.rect(11, 19, 2, 1, dark(col)); c.set(9, 6, light(col)); c.outline(dark(col)); },
  fang: (c, col) => { for (let y = 6; y <= 18; y++) { const w = Math.max(1, Math.round(6 - (y - 6) * 0.5)); c.rect(12 - w, y, w * 2, 1, y < 10 ? light(col) : col); } c.outline(dark(col)); },
  spikeball: (c, col) => { c.circle(12, 12, 6, col); for (const [dx, dy] of [[0, -7], [0, 7], [-7, 0], [7, 0], [-5, -5], [5, -5], [-5, 5], [5, 5]]) c.set(12 + dx, 12 + dy, dark(col)); c.outline(dark(col)); },
  blob: (c, col) => { c.circle(11, 13, 7, col); c.circle(16, 10, 4, col); c.set(9, 10, light(col)); c.outline(dark(col)); },
  bell: (c, col) => { for (let y = 6; y <= 16; y++) { const w = 3 + Math.round((y - 6) * 0.7); c.rect(12 - w, y, w * 2, 1, y < 9 ? light(col) : col); } c.rect(10, 17, 4, 2, dark(col)); c.set(12, 5, dark(col)); c.outline(dark(col)); },
  bulb: (c, col) => { c.circle(12, 13, 7, col); c.rect(10, 4, 4, 4, shade(col, 0.75)); c.rect(9, 5, 2, 2, hex('#4fa83a')); c.outline(dark(col)); },
  battery: (c, col) => { c.rect(6, 7, 12, 11, col); c.rect(10, 4, 4, 3, dark(col)); c.rect(6, 7, 12, 2, light(col)); c.rect(11, 10, 2, 5, light(col)); c.outline(dark(col)); },
  moss: (c, col) => { c.circle(9, 12, 4, col); c.circle(15, 11, 5, col); c.circle(12, 16, 4, light(col)); c.set(11, 9, light(col)); c.outline(dark(col)); },
  root: (c, col) => { for (let y = 5; y <= 19; y++) { const w = Math.max(1, Math.round(6 - (y - 5) * 0.42)); c.rect(12 - w, y, w * 2, 1, y < 8 ? light(col) : col); } c.rect(10, 3, 1, 3, hex('#4fa83a')); c.rect(13, 3, 1, 3, hex('#4fa83a')); c.outline(dark(col)); },
  seed: (c, col) => { c.circle(12, 12, 7, col); c.rect(11, 5, 2, 14, light(col)); c.outline(dark(col)); },
  belt: (c, col) => { c.rect(3, 10, 18, 5, col); c.rect(3, 10, 18, 2, light(col)); c.rect(10, 9, 5, 7, dark(col)); c.rect(11, 11, 3, 3, light(col)); c.outline(dark(col)); },
  amulet: (c, col) => { c.circle(12, 11, 6, col, dark(col)); c.rect(11, 17, 2, 4, dark(col)); c.set(12, 11, light(col)); },
  cloak: (c, col) => { c.rect(6, 5, 12, 4, light(col)); for (let y = 9; y <= 18; y++) { const w = 3 + Math.round((y - 9) * 1.1); c.rect(12 - w, y, w * 2, 1, col); } c.outline(dark(col)); },
  vest: (c, col) => { c.rect(5, 6, 14, 12, col); c.rect(9, 6, 6, 4, dark(col)); c.rect(5, 6, 3, 12, light(col)); c.outline(dark(col)); },
  gem: (c, col) => { for (let y = 5; y <= 19; y++) { const w = y <= 12 ? y - 4 : 20 - y; c.rect(12 - w, y, w * 2, 1, col); } c.set(10, 8, light(col)); c.set(11, 7, light(col)); c.outline(dark(col)); },
};

const SHAPES_BY_KEYWORD: [string, string][] = [
  ['berry-juice', 'juice'], ['-berry', 'berry'], ['air-balloon', 'balloon'], ['-plate', 'plate'], ['-incense', 'incense'],
  ['choice-specs', 'specs'], ['choice-scarf', 'scarf'], ['choice-band', 'band'], ['-orb', 'orb'], ['glasses', 'specs'],
  ['lens', 'lens'], ['powder', 'powder'], ['white-herb', 'herb'], ['power-herb', 'herb'], ['helmet', 'helmet'],
  ['sash', 'sash'], ['razor-claw', 'fang'], ['dragon-fang', 'fang'], ['sticky-barb', 'spikeball'], ['black-sludge', 'blob'],
  ['shell-bell', 'bell'], ['absorb-bulb', 'bulb'], ['cell-battery', 'battery'], ['luminous-moss', 'moss'], ['big-root', 'root'],
  ['miracle-seed', 'seed'], ['expert-belt', 'belt'], ['muscle-band', 'belt'], ['clear-amulet', 'amulet'], ['covert-cloak', 'cloak'],
  ['assault-vest', 'vest'], ['safety-goggles', 'specs'], ['never-melt-ice', 'gem'], ['hard-stone', 'gem'], ['silver-powder', 'powder'],
];

export function drawItemIcon(item: ItemData): Buffer {
  const col = colorOf(item);
  const c = new Canvas();
  const shape = SHAPES_BY_KEYWORD.find(([k]) => item.id.includes(k))?.[1] ?? 'gem';
  (SHAPES[shape] ?? SHAPES.gem!)(c, col);
  const out = new Uint8Array(ICON * ICON * 4);
  for (let i = 0; i < ICON * ICON; i++) {
    const px = c.px[i];
    if (px) out.set(px, i * 4);
  }
  return encodePng(ICON, ICON, out);
}

// ---------------------------------------------------------------- PNG encoder (same as make-sprites)
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf: Buffer) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function encodePng(w: number, h: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const ITEM_ICON_SECTION = `<!-- item-icons:start -->
## Item icons

\`client/public/assets/items/<id>.png\` are generated **24×24 pixel icons** by
\`tools/make-item-icons.ts\` (\`npm run item-icons\`): one per held item, shape by item kind and colour
by type (boosters, plates, incenses, resist berries) or a fixed palette. They are original art.
<!-- item-icons:end -->`;
