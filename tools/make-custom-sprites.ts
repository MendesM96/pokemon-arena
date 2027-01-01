// Original sprites (96x96 PNG, front and back) for the custom creatures.
// Run: npx tsx tools/make-custom-sprites.ts
// Each creature is a back-to-front list of parts drawn at full resolution. Every part gets its own
// colored outline and three-tone cel shading with light from the upper left.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = path.resolve(import.meta.dirname, '../client/public/assets/creatures');
const SIZE = 96;

type Pt = [number, number];
/** [highlight, base, shadow, outline] */
type Ramp = [string, string, string, string];
interface Part { poly: Pt[]; ramp: Ramp; flat?: boolean; depth: number }

/** Closed smooth outline through the points (Catmull-Rom). A repeated point makes a sharp corner. */
function smooth(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [pts[(i + n - 1) % n]!, pts[i]!, pts[(i + 1) % n]!, pts[(i + 2) % n]!];
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      const f = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  return out;
}
/** Smooth blob. */
const blob = (ramp: Ramp, pts: Pt[], depth = 3): Part => ({ poly: smooth(pts), ramp, depth });
/** Straight-edged shape (rock, metal, beak). */
const poly = (ramp: Ramp, pts: Pt[], depth = 2): Part => ({ poly: pts, ramp, depth });
const oval = (ramp: Ramp, cx: number, cy: number, rx: number, ry: number, deg = 0, depth = 3): Part => {
  const a = (deg * Math.PI) / 180;
  const pts: Pt[] = Array.from({ length: 40 }, (_, i) => {
    const t = (i / 40) * Math.PI * 2;
    const [x, y] = [Math.cos(t) * rx, Math.sin(t) * ry];
    return [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
  });
  return { poly: pts, ramp, depth };
};
/** A limb, tail or feather: a path whose width goes from w0 to w1. */
const limb = (ramp: Ramp, pts: Pt[], w0: number, w1: number, depth = 2): Part => {
  const left: Pt[] = [];
  const right: Pt[] = [];
  pts.forEach((p, i) => {
    const [a, b] = [pts[Math.max(0, i - 1)]!, pts[Math.min(pts.length - 1, i + 1)]!];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    const w = (w0 + ((w1 - w0) * i) / (pts.length - 1)) / 2;
    left.push([p[0] + nx * w, p[1] + ny * w]);
    right.unshift([p[0] - nx * w, p[1] - ny * w]);
  });
  return { poly: smooth([...left, ...right]), ramp, depth };
};
/** Unshaded detail without outline (eyes, glints, lines). */
const flat = (color: string, pts: Pt[]): Part => ({ poly: pts, ramp: [color, color, color, color], flat: true, depth: 0 });
const dot = (color: string, cx: number, cy: number, rx: number, ry = rx): Part => ({ ...oval([color, color, color, color], cx, cy, rx, ry), flat: true });
const line = (color: string, pts: Pt[], w = 1.2): Part => ({ ...limb([color, color, color, color], pts, w, w), flat: true });

function inside(poly: Pt[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function render(parts: Part[]): (string | null)[] {
  const px: (string | null)[] = Array(SIZE * SIZE).fill(null);
  for (const part of parts) {
    const mask = new Set<number>();
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (inside(part.poly, x + 0.5, y + 0.5)) mask.add(y * SIZE + x);
    const has = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && mask.has(y * SIZE + x);
    const [light, base, shade, ink] = part.ramp;
    const d = part.depth;
    for (const at of mask) {
      const [x, y] = [at % SIZE, Math.floor(at / SIZE)];
      let c = base;
      if (!part.flat) {
        if (![[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => has(x + dx!, y + dy!))) c = ink;
        else if (!has(x + d, y + d) || !has(x, y + d + 1)) c = shade;
        else if (!has(x - d, y - d)) c = light;
      }
      px[at] = c;
    }
  }
  return px;
}

// ---------------------------------------------------------------- palette
const INK = '201a2c';
const IRON: Ramp = ['c3cbe0', '8790ad', '5a6183', '2c2f4a'];
const IRON_DARK: Ramp = ['5a6183', '40456a', '2c2f4a', '1a1b30'];
const GOLD: Ramp = ['ffe9a0', 'e0b040', 'a8741c', '5a3a10'];
const GHOST: Ramp = ['e0c8ff', 'a878e8', '7048b8', '3c2470'];
const FUR_LIME: Ramp = ['d8ec70', 'a8c030', '728818', '38440c'];
const CREAM: Ramp = ['ffffff', 'f2ecd4', 'c8bc98', '6c6248'];
const FUR_MOSS: Ramp = ['98a848', '68782c', '465218', '252c08'];
const BLUE: Ramp = ['88c8ff', '3c88e0', '2458a8', '122c60'];
const NAVY: Ramp = ['4878c8', '2c50a0', '1c3470', '0e1c40'];
const FOAM: Ramp = ['ffffff', 'b8eef0', '68c0d0', '2c6878'];
const BEAK: Ramp = ['ffd880', 'f89830', 'c06018', '6c3008'];
const COAL: Ramp = ['78707c', '4c4454', '302a38', '16121c'];
const TAN: Ramp = ['f0d0a0', 'c89868', '906840', '4c3018'];
const RED: Ramp = ['ff8068', 'd83830', '981c24', '50080c'];
const WRAP: Ramp = ['ffffff', 'e0dcd0', 'aca490', '585040'];
const ROCK: Ramp = ['d8c498', 'a89068', '746044', '3c2c1c'];
const ROCK_DARK: Ramp = ['a89068', '80684c', '584430', '2c2014'];
const CRYSTAL: Ramp = ['fff0c8', 'f0c060', 'b87c28', '603808'];

/** An angular eye with a white glint, looking left. */
const eye = (cx: number, cy: number, iris: string, w = 4, h = 3.5): Part[] => [
  flat(INK, [[cx - w - 1, cy - h + 0.5], [cx + w, cy - h - 1], [cx + w - 1, cy + h], [cx - w + 1, cy + h]]),
  flat(iris, [[cx - w + 1, cy - h + 2], [cx + w - 1, cy - h + 1], [cx + w - 2, cy + h - 1], [cx - w + 2, cy + h - 1]]),
  dot(INK, cx - 0.5, cy + 0.3, 1.1, 1.8),
  dot('ffffff', cx - 1.5, cy - 1, 1),
];

// ---------------------------------------------------------------- creatures
const chain = (pts: Pt[]): Part[] => pts.map(([x, y], i) => oval(IRON, x, y, i % 2 ? 2.6 : 3.4, i % 2 ? 3.4 : 2.6, 0, 1));

const BELL_BODY: Pt[] = [[48, 17], [62, 22], [68, 36], [70, 52], [79, 64], [79, 64], [64, 68], [48, 69], [32, 68], [17, 64], [17, 64], [26, 52], [28, 36], [34, 22]];
const bellwarden = (back: boolean): Part[] => [
  // ghost fire under the bell
  blob(GHOST, [[34, 62], [62, 62], [64, 74], [74, 78], [60, 80], [58, 90], [58, 90], [50, 80], [42, 92], [42, 92], [39, 80], [26, 82], [26, 82], [33, 73]]),
  // crown loop
  oval(GOLD, 48, 13, 9, 8, 0, 2),
  dot(INK, 48, 12, 4, 3.5),
  // arms: chains ending in a clapper mace and a key
  ...chain([[27, 43], [22, 47], [18, 52], [15, 57]]),
  ...chain([[69, 43], [74, 47], [78, 51], [81, 56]]),
  oval(GOLD, back ? 82 : 13, 65, 7, 7, 0, 2),
  poly(GOLD, [[back ? 11 : 79, 59], [back ? 15 : 83, 59], [back ? 15 : 83, 76], [back ? 20 : 88, 76], [back ? 20 : 88, 80], [back ? 11 : 79, 80]], 1),
  blob(IRON, BELL_BODY, 5),
  blob(GOLD, [[31, 29], [48, 32], [65, 29], [66, 34], [48, 38], [30, 34]], 1),
  blob(GOLD, [[20, 61], [48, 65], [76, 61], [80, 66], [80, 66], [48, 72], [16, 66], [16, 66]], 2),
  ...(back
    ? [
        blob(IRON_DARK, [[48, 42], [56, 49], [48, 59], [40, 49]], 1),
        dot('a878e8', 48, 49, 3), line('2c2f4a', [[37, 20], [34, 30]]), line('2c2f4a', [[59, 20], [62, 30]]),
      ]
    : [
        // the dark window the spirit looks out of
        blob(IRON_DARK, [[29, 42], [44, 39], [60, 43], [60, 53], [46, 58], [31, 53]], 2),
        flat('70e8f0', [[33, 45], [42, 48], [41, 52], [34, 50]]), flat('70e8f0', [[56, 45], [48, 48], [49, 52], [55, 50]]),
        dot('ffffff', 36, 47.5, 1.2), dot('ffffff', 51, 49, 1.2),
        line(INK, [[39, 55], [43, 53], [46, 56], [49, 53], [52, 55]]),
      ]),
  line('c3cbe0', [[35, 25], [31, 40], [30, 50]], 1.8),
];

const silkmarten = (back: boolean): Part[] => {
  if (back) {
    return [
      blob(FUR_MOSS, [[55, 70], [64, 76], [68, 88], [58, 88]]),
      blob(FUR_MOSS, [[24, 66], [36, 70], [32, 88], [22, 86]]),
      // head seen from behind
      blob(FUR_MOSS, [[45, 20], [40, 5], [40, 5], [54, 18]]),
      blob(FUR_MOSS, [[66, 22], [78, 10], [78, 10], [74, 30]]),
      oval(FUR_LIME, 60, 31, 17, 15, 10),
      blob(CREAM, [[74, 34], [84, 38], [74, 44]], 1),
      dot(INK, 75, 31, 1.5, 2.4),
      line(INK, [[54, 19], [50, 8], [41, 3]]), line(INK, [[67, 19], [73, 7], [84, 5]]),
      dot('f2ecd4', 41, 3, 2.6), dot('f2ecd4', 84, 5, 2.6),
      blob(FUR_LIME, [[42, 40], [62, 40], [72, 58], [68, 76], [50, 84], [32, 76], [28, 60]], 5),
      blob(FUR_MOSS, [[46, 42], [54, 46], [50, 68], [40, 74], [42, 56]], 1),
      // the silk-skein tail faces the viewer
      blob(CREAM, [[42, 74], [26, 70], [10, 56], [8, 36], [18, 20], [30, 22], [22, 34], [28, 48], [46, 60], [52, 72]], 5),
      line('c8bc98', [[14, 30], [20, 46], [34, 60], [46, 68]]), line('c8bc98', [[11, 44], [22, 60], [38, 72]]),
      line('c8bc98', [[20, 24], [14, 38]]), line('f2ecd4', [[18, 20], [30, 8], [44, 14]], 1),
    ];
  }
  return [
    // tail, wound like a skein of silk
    blob(CREAM, [[62, 70], [76, 66], [86, 52], [86, 36], [76, 24], [66, 26], [72, 36], [68, 48], [56, 58], [54, 70]], 5),
    line('c8bc98', [[80, 30], [78, 46], [68, 58], [58, 66]]), line('c8bc98', [[85, 44], [76, 60], [62, 70]]),
    // silk thread drawn out to the front paw
    line('f2ecd4', [[74, 25], [56, 14], [30, 58], [18, 66]], 1),
    blob(FUR_MOSS, [[60, 66], [70, 72], [72, 86], [62, 88], [56, 76]]),
    blob(FUR_LIME, [[32, 46], [54, 44], [68, 58], [68, 74], [52, 80], [36, 74], [28, 60]], 5),
    blob(CREAM, [[32, 46], [46, 50], [48, 64], [42, 74], [34, 68], [28, 56]], 3),
    blob(FUR_MOSS, [[42, 70], [52, 72], [50, 88], [38, 88], [38, 84]]),
    limb(FUR_LIME, [[38, 58], [26, 62], [20, 68]], 9, 7),
    oval(FUR_MOSS, 19, 69, 5, 4),
    // ears, then head
    blob(FUR_MOSS, [[24, 26], [12, 12], [12, 12], [34, 20]]),
    blob(FUR_MOSS, [[46, 22], [60, 8], [60, 8], [58, 32]]),
    blob(FUR_LIME, [[22, 24], [40, 18], [56, 28], [56, 42], [44, 52], [28, 50], [14, 44], [14, 44], [20, 34]], 4),
    blob(CREAM, [[14, 44], [26, 38], [38, 44], [36, 50], [24, 50]], 1),
    oval(COAL, 16, 42, 3.5, 2.8, 0, 1),
    line(INK, [[18, 47], [24, 49], [30, 46]]),
    ...eye(28, 33, 'e84870'),
    ...eye(46, 34, 'e84870', 4.5, 3.5),
    line(INK, [[33, 20], [30, 9], [20, 4]]), line(INK, [[43, 20], [47, 8], [40, 2]]),
    dot('f2ecd4', 20, 4, 2.6), dot('f2ecd4', 40, 2.5, 2.6),
  ];
};

const feather = (ramp: Ramp, from: Pt, mid: Pt, to: Pt, w: number): Part => limb(ramp, [from, mid, to], w, 2);
/** A solid raised wing with notched flight feathers; `mirror` flips it to the right side. */
const wing = (mirror: boolean): Part[] => {
  const m = (pts: Pt[]): Pt[] => (mirror ? pts.map(([x, y]) => [96 - x, y]) : pts);
  return [
    poly(NAVY, m([[36, 42], [26, 32], [14, 24], [4, 14], [7, 28], [2, 28], [9, 39], [3, 42], [13, 50], [8, 55], [22, 58], [36, 58]]), 2),
    blob(BLUE, m([[37, 43], [24, 36], [13, 30], [16, 42], [22, 51], [36, 57]]), 3),
    blob(FOAM, m([[36, 44], [27, 40], [20, 37], [25, 45], [35, 50]]), 1),
    line('88c8ff', m([[15, 44], [26, 52]])), line('88c8ff', m([[11, 33], [19, 41]])),
  ];
};
const parrotide = (back: boolean): Part[] => {
  const wingL = wing(false);
  const wingR = wing(true);
  const tail = [feather(NAVY, [50, 66], [62, 82], [78, 88], 11), feather(BLUE, [48, 68], [54, 84], [62, 93], 11), feather(FOAM, [46, 68], [44, 82], [48, 91], 8)];
  const crest = [
    blob(FOAM, [[46, 20], [52, 6], [68, 3], [80, 12], [76, 20], [72, 13], [64, 13], [68, 22], [56, 22]], 3),
    blob(FOAM, [[50, 24], [66, 20], [78, 28], [68, 28], [60, 28]], 2),
  ];
  if (back) {
    return [
      ...crest,
      blob(BLUE, [[42, 20], [60, 16], [70, 28], [64, 42], [46, 42], [38, 30]], 4),
      poly(BEAK, [[66, 24], [78, 28], [80, 38], [74, 34], [66, 34]], 1),
      dot(INK, 64, 27, 2, 2.6),
      blob(BLUE, [[38, 38], [60, 38], [68, 54], [60, 72], [48, 76], [34, 68], [30, 52]], 5),
      ...wingL, ...wingR,
      blob(NAVY, [[38, 40], [58, 40], [56, 60], [47, 70], [40, 58]], 3),
      ...tail,
      line('88c8ff', [[42, 46], [48, 50], [54, 46]]), line('88c8ff', [[43, 53], [48, 57], [53, 53]]),
    ];
  }
  return [
    ...tail,
    ...wingL, ...wingR,
    ...crest,
    limb(BEAK, [[40, 70], [38, 80], [30, 84]], 5, 4, 1), limb(BEAK, [[54, 70], [56, 80], [49, 86]], 5, 4, 1),
    blob(BLUE, [[36, 38], [56, 36], [66, 52], [60, 70], [46, 76], [32, 68], [28, 52]], 5),
    blob(FOAM, [[32, 44], [48, 46], [52, 60], [44, 72], [34, 66], [28, 54]], 3),
    line('68c0d0', [[34, 56], [39, 59], [44, 56]]), line('68c0d0', [[35, 63], [40, 66], [45, 63]]),
    blob(BLUE, [[28, 20], [46, 14], [60, 24], [58, 40], [42, 46], [28, 40], [24, 30]], 4),
    blob(CREAM, [[26, 26], [38, 22], [44, 30], [38, 38], [28, 36]], 2),
    ...eye(36, 29, 'f8c828', 4.5, 4),
    // hooked beak
    poly(BEAK, [[28, 30], [18, 30], [10, 36], [8, 46], [11, 52], [13, 44], [20, 41], [30, 40]], 2),
    poly(BEAK, [[16, 43], [28, 42], [24, 48], [17, 48]], 1),
    line('6c3008', [[12, 42], [20, 40], [30, 39]]), dot('6c3008', 20, 34, 1.2),
  ];
};

const oathound = (back: boolean): Part[] => {
  if (back) {
    return [
      limb(COAL, [[34, 66], [28, 78], [26, 88]], 13, 10), limb(COAL, [[60, 66], [68, 78], [70, 88]], 13, 10),
      oval(WRAP, 25, 88, 8, 5), oval(WRAP, 72, 88, 8, 5),
      // head from behind, turned right
      poly(COAL, [[42, 24], [36, 4], [52, 18]]), poly(COAL, [[62, 18], [74, 3], [74, 26]]),
      blob(COAL, [[44, 18], [62, 16], [76, 28], [88, 34], [86, 40], [70, 42], [52, 40], [42, 30]], 4),
      blob(TAN, [[72, 34], [87, 35], [85, 40], [72, 40]], 1),
      flat('f8c828', [[70, 26], [77, 28], [74, 31]]), dot(INK, 87, 34, 2.4),
      blob(COAL, [[34, 38], [62, 38], [74, 54], [66, 72], [48, 76], [30, 70], [24, 52]], 6),
      limb(COAL, [[30, 46], [16, 54], [14, 66]], 12, 9), oval(WRAP, 14, 68, 6, 7),
      limb(COAL, [[66, 46], [80, 52], [84, 62]], 12, 9), oval(WRAP, 84, 65, 6, 7),
      // the sash knotted at the back
      blob(RED, [[34, 36], [50, 42], [68, 36], [68, 46], [50, 52], [34, 46]], 2),
      limb(RED, [[46, 48], [36, 60], [18, 66], [8, 62]], 10, 3), limb(RED, [[52, 49], [48, 66], [36, 78], [30, 80]], 9, 3),
      oval(RED, 49, 47, 5, 5, 0, 1),
      limb(COAL, [[52, 68], [66, 74], [80, 68], [86, 56]], 11, 3),
    ];
  }
  return [
    // sash tails flying behind
    limb(RED, [[52, 40], [70, 38], [84, 46], [92, 42]], 11, 3), limb(RED, [[52, 44], [68, 52], [76, 64], [88, 66]], 9, 3),
    limb(COAL, [[60, 66], [74, 70], [82, 60], [84, 50]], 10, 3),
    limb(COAL, [[54, 64], [66, 74], [68, 88]], 14, 10), oval(WRAP, 69, 88, 9, 5),
    limb(COAL, [[58, 46], [70, 54], [70, 64]], 12, 9), oval(WRAP, 70, 66, 6, 7),
    blob(COAL, [[32, 40], [54, 38], [64, 52], [60, 68], [46, 72], [34, 66], [28, 52]], 5),
    blob(TAN, [[34, 44], [46, 46], [50, 58], [44, 70], [36, 64], [32, 52]], 2),
    limb(COAL, [[42, 66], [32, 76], [30, 88]], 14, 10), oval(WRAP, 28, 88, 9, 5),
    line('aca490', [[24, 86], [28, 90]]), line('aca490', [[65, 86], [69, 90]]),
    // head
    poly(COAL, [[30, 20], [24, 1], [40, 14]]), poly(COAL, [[46, 14], [62, 2], [58, 26]]),
    flat('d83830', [[30, 15], [28, 7], [35, 13]]), flat('d83830', [[50, 14], [58, 8], [55, 20]]),
    blob(COAL, [[26, 18], [44, 12], [58, 22], [60, 34], [48, 42], [28, 42], [12, 38], [12, 38], [16, 28], [26, 26]], 4),
    blob(TAN, [[12, 31], [24, 30], [34, 36], [30, 42], [14, 38]], 1),
    oval(COAL, 12, 31, 3.5, 3, 0, 1),
    line(INK, [[14, 37], [22, 39], [30, 36]]), flat('ffffff', [[19, 38], [21, 42], [23, 39]]),
    ...eye(28, 25, 'f8c828'), ...eye(46, 25, 'f8c828', 4.5),
    line(INK, [[22, 18], [33, 22]], 2.2), line(INK, [[53, 18], [41, 22]], 2.2),
    // sash around the neck, then the raised fist
    blob(RED, [[30, 40], [44, 45], [58, 38], [60, 46], [46, 53], [30, 48]], 2),
    limb(COAL, [[36, 52], [22, 58], [18, 52]], 12, 10),
    blob(WRAP, [[10, 44], [18, 40], [26, 44], [25, 54], [16, 57], [9, 52]], 2),
    line('aca490', [[13, 45], [24, 50]]), line('aca490', [[11, 50], [21, 55]]),
  ];
};

const leg = (a: Pt, b: Pt, c: Pt): Part[] => [limb(FUR_MOSS, [a, b], 7, 5, 1), limb(FUR_MOSS, [b, c], 5, 2.5, 1), dot('38440c', b[0], b[1], 1.5)];
const crystal = (x: number, y: number, dx: number, h: number): Part[] => [
  poly(CRYSTAL, [[x - 5, y], [x + dx - 3, y - h + 5], [x + dx, y - h], [x + dx + 4, y - h + 6], [x + 5, y]], 1),
  line('fff0c8', [[x - 1, y - 2], [x + dx - 0.5, y - h + 4]], 1),
];
const moltara = (back: boolean): Part[] => {
  if (back) {
    return [
      ...leg([34, 60], [16, 66], [10, 82]), ...leg([62, 60], [80, 66], [86, 82]),
      ...leg([40, 70], [28, 78], [26, 90]), ...leg([56, 70], [68, 78], [70, 90]),
      oval(FUR_LIME, 60, 28, 14, 12, 0, 3),
      line(INK, [[56, 19], [50, 8], [40, 6]]), line(INK, [[68, 19], [76, 9], [87, 10]]),
      dot('a8c030', 40, 6, 3), dot('a8c030', 87, 10, 3),
      oval(FUR_LIME, 71, 29, 3.5, 4.5, 0, 1), dot(INK, 72, 29, 2, 3),
      // the stone shell fills the foreground
      blob(ROCK, [[48, 28], [68, 34], [80, 52], [78, 70], [62, 82], [34, 82], [18, 70], [16, 52], [28, 34]], 7),
      blob(ROCK_DARK, [[46, 32], [52, 32], [54, 80], [44, 80]], 1),
      poly(ROCK_DARK, [[24, 48], [38, 42], [40, 56], [28, 62]], 2), poly(ROCK_DARK, [[60, 42], [72, 50], [68, 62], [58, 56]], 2),
      poly(ROCK_DARK, [[30, 66], [42, 64], [42, 76], [34, 76]], 2), poly(ROCK_DARK, [[56, 64], [68, 66], [64, 76], [56, 75]], 2),
      ...crystal(30, 42, -7, 20), ...crystal(66, 40, 6, 18), ...crystal(49, 36, 0, 22),
    ];
  }
  return [
    ...leg([58, 58], [76, 54], [86, 70]), ...leg([62, 66], [76, 72], [80, 88]),
    // stone shell behind the head
    blob(ROCK, [[50, 22], [70, 28], [84, 46], [80, 66], [66, 76], [44, 72], [30, 58], [32, 36]], 7),
    poly(ROCK_DARK, [[62, 36], [74, 44], [70, 56], [60, 48]], 2), poly(ROCK_DARK, [[66, 60], [76, 58], [70, 70], [62, 68]], 2),
    ...crystal(46, 28, -6, 18), ...crystal(62, 28, 3, 22), ...crystal(76, 42, 9, 16),
    ...leg([40, 66], [24, 70], [20, 86]), ...leg([48, 70], [46, 80], [52, 90]),
    blob(FUR_LIME, [[34, 56], [52, 56], [58, 68], [50, 76], [34, 74]], 3),
    line('728818', [[38, 66], [46, 69], [55, 66]]), line('728818', [[37, 71], [45, 74], [52, 72]]),
    // head with a rocky brow plate
    blob(FUR_LIME, [[20, 38], [38, 32], [54, 40], [56, 56], [44, 66], [26, 66], [14, 56], [14, 46]], 4),
    poly(ROCK, [[16, 42], [22, 32], [40, 27], [54, 34], [56, 43], [38, 38]], 2),
    ...eye(25, 48, 'f07830', 5, 5), ...eye(45, 48, 'f07830', 6, 5),
    poly(CREAM, [[22, 61], [16, 72], [24, 69], [29, 63]], 1), poly(CREAM, [[42, 63], [46, 74], [38, 69], [35, 64]], 1),
    line(INK, [[27, 61], [32, 63], [38, 61]]),
    line(INK, [[25, 32], [16, 20], [7, 20]]), line(INK, [[40, 29], [36, 14], [26, 8]]),
    dot('a8c030', 7, 20, 3), dot('a8c030', 26, 8, 3),
  ];
};

const ART: Record<string, (back: boolean) => Part[]> = { bellwarden, silkmarten, parrotide, oathound, moltara };

/** Shapes are laid out large; scale them to the size of the official sprites, feet on the same line. */
const SCALE = 0.86;
const shrink = (p: Part): Part => ({ ...p, poly: p.poly.map(([x, y]) => [48 + (x - 48) * SCALE, 90 + (y - 90) * SCALE]) });

// ---------------------------------------------------------------- PNG output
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

function png(px: (string | null)[]): Buffer {
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
  px.forEach((c, i) => {
    if (!c) return;
    const at = Math.floor(i / SIZE) * (1 + SIZE * 4) + 1 + (i % SIZE) * 4;
    raw.set([0, 2, 4].map((k) => parseInt(c.slice(k, k + 2), 16)).concat(255), at);
  });
  const head = Buffer.alloc(13);
  head.writeUInt32BE(SIZE, 0);
  head.writeUInt32BE(SIZE, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Print the cache-busting entries for client/src/sprite-hashes.ts (same digest as write-sprite-hashes.ts,
// without rewriting the other generated files).
for (const [id, art] of Object.entries(ART)) {
  const h = crypto.createHash('sha256');
  for (const view of ['front', 'back'] as const) {
    const data = png(render(art(view === 'back').map(shrink)));
    fs.writeFileSync(path.join(OUT, `${id}-${view}.png`), data);
    h.update(data);
  }
  console.log(`  "${id}": "${h.digest('hex').slice(0, 10)}",`);
}
