// All background, decor and particle art is original and painted here at runtime on canvas textures.
import { Textures, type Scene } from 'phaser';
import type { TerrainName, WeatherName } from '@arena/shared';

export const W = 960;
export const H = 540;
/** Top of the message band. */
export const BAND_Y = 466;
/** Where the sky meets the arena floor. */
export const HORIZON = 214;

export type Backdrop = WeatherName | 'clear';
export type PlatformStyle = Backdrop | TerrainName;

type Ctx = CanvasRenderingContext2D;

/** Creates a canvas texture once; later calls are free. */
function paint(scene: Scene, key: string, w: number, h: number, draw: (c: Ctx) => void): string {
  if (!scene.textures.exists(key)) {
    const t = scene.textures.createCanvas(key, w, h)!;
    draw(t.context);
    t.refresh();
    t.setFilter(Textures.FilterMode.LINEAR);
  }
  return key;
}

/** Small deterministic generator, so the decor looks the same every battle. */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 48271) % 2147483647) / 2147483647);
}

export const hex = (n: number, a = 1) => `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;

function vGradient(c: Ctx, y0: number, y1: number, stops: string[]) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
}

function radial(c: Ctx, x: number, y: number, r: number, inner: string, outer: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

// ------------------------------------------------------------------ backdrops

interface Palette {
  sky: string[];
  cloud: string;
  clouds: number;
  far: string;
  near: string;
  wall: string;
  lamp: string;
  ground: string[];
  stripe: string;
  line: string;
}

const PALETTES: Record<Backdrop, Palette> = {
  clear: { sky: ['#3f8fe0', '#8cc9f7', '#e4f6ff'], cloud: 'rgba(255,255,255,0.9)', clouds: 7, far: '#8fb4d9', near: '#5d93a8', wall: '#3d4a73', lamp: '#fff3b0', ground: ['#79b86a', '#4f9653'], stripe: 'rgba(255,255,255,0.07)', line: 'rgba(255,255,255,0.45)' },
  downpour: { sky: ['#0d1430', '#24335a', '#4c6288'], cloud: 'rgba(24,32,62,0.85)', clouds: 26, far: '#2a3a5e', near: '#1c2a47', wall: '#131a33', lamp: '#9fc4ff', ground: ['#3d5a70', '#1f3a4c'], stripe: 'rgba(150,200,255,0.09)', line: 'rgba(170,210,255,0.4)' },
  heatwave: { sky: ['#d9480f', '#ff8c2a', '#ffe39a'], cloud: 'rgba(255,236,190,0.35)', clouds: 4, far: '#d0712f', near: '#a9471f', wall: '#6b2a1c', lamp: '#ffe28a', ground: ['#e0a255', '#b56a2e'], stripe: 'rgba(255,240,180,0.12)', line: 'rgba(255,246,214,0.55)' },
  duststorm: { sky: ['#6d4f24', '#b08a48', '#dcc389'], cloud: 'rgba(206,170,104,0.55)', clouds: 30, far: '#9c7a42', near: '#7d5c2e', wall: '#4f3a1e', lamp: '#f5d98a', ground: ['#c9a463', '#8f6c36'], stripe: 'rgba(255,230,170,0.12)', line: 'rgba(255,240,200,0.4)' },
  frostfall: { sky: ['#6d8fc4', '#b7d3ee', '#f2f9ff'], cloud: 'rgba(255,255,255,0.75)', clouds: 18, far: '#b9cfe6', near: '#8fadcf', wall: '#4d6694', lamp: '#e6fbff', ground: ['#eef7ff', '#b7d0ea'], stripe: 'rgba(120,160,210,0.12)', line: 'rgba(110,150,205,0.5)' },
  deepnight: { sky: ['#05031a', '#161046', '#3b2a70'], cloud: 'rgba(70,52,130,0.4)', clouds: 9, far: '#1c1545', near: '#100c2e', wall: '#0b0820', lamp: '#c9b6ff', ground: ['#2b2d5c', '#141232'], stripe: 'rgba(170,150,255,0.07)', line: 'rgba(190,175,255,0.38)' },
  fog: { sky: ['#4d5d6b', '#8395a0', '#c4cfd0'], cloud: 'rgba(218,228,228,0.6)', clouds: 24, far: '#7d8f95', near: '#55686d', wall: '#323c46', lamp: '#d6ffe8', ground: ['#86988f', '#51625f'], stripe: 'rgba(230,245,240,0.08)', line: 'rgba(225,240,235,0.35)' },
};

function ridge(c: Ctx, color: string, base: number, amp: number, step: number, seed: number) {
  const r = rng(seed);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, base);
  for (let x = 0; x <= W + step; x += step) c.lineTo(x, base - amp * (0.25 + r() * 0.75));
  c.lineTo(W + step, base);
  c.lineTo(W + step, HORIZON);
  c.lineTo(0, HORIZON);
  c.closePath();
  c.fill();
}

/** Stars and a thin crescent moon. */
function nightSky(c: Ctx, r: () => number) {
  for (let i = 0; i < 170; i++) {
    const s = r() < 0.08 ? 2.5 : 1.2;
    c.fillStyle = `rgba(235,228,255,${0.25 + r() * 0.7})`;
    c.fillRect(r() * W, r() * 130, s, s);
  }
  radial(c, 480, 62, 120, 'rgba(170,150,255,0.45)', 'rgba(170,150,255,0)');
  c.fillStyle = '#f1ecff';
  ellipse(c, 480, 62, 30, 30);
  c.fill();
  c.fillStyle = '#171044'; // the bite that makes it a crescent
  ellipse(c, 494, 55, 27, 27);
  c.fill();
}

/** Bare trees and leaning gravestones standing behind the stadium wall. */
function graveyard(c: Ctx, r: () => number) {
  c.strokeStyle = c.fillStyle = 'rgba(38,48,56,0.75)';
  c.lineCap = 'round';
  const branch = (x: number, y: number, angle: number, len: number, w: number) => {
    const [x2, y2] = [x + Math.cos(angle) * len, y + Math.sin(angle) * len];
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x2, y2);
    c.stroke();
    if (w > 1.6) for (const turn of [-0.6, 0.5]) branch(x2, y2, angle + turn + (r() - 0.5) * 0.4, len * 0.72, w * 0.62);
  };
  for (const x of [70, 250, 705, 890]) branch(x, 188, -Math.PI / 2 + (r() - 0.5) * 0.25, 34 + r() * 14, 8);
  for (let x = 26; x < W; x += 58 + r() * 40) {
    const [h, tilt] = [14 + r() * 16, (r() - 0.5) * 0.3];
    c.save();
    c.translate(x, 188);
    c.rotate(tilt);
    if (r() < 0.6) {
      c.beginPath();
      c.moveTo(-8, 0);
      c.lineTo(-8, -h);
      c.quadraticCurveTo(0, -h - 11, 8, -h);
      c.lineTo(8, 0);
      c.fill();
    } else {
      c.fillRect(-2.5, -h - 8, 5, h + 8);
      c.fillRect(-9, -h - 1, 18, 5);
    }
    c.restore();
  }
}

function paintBackdrop(c: Ctx, kind: Backdrop) {
  const p = PALETTES[kind];
  const r = rng(11 + kind.length);
  c.fillStyle = vGradient(c, 0, HORIZON, p.sky);
  c.fillRect(0, 0, W, HORIZON);
  if (kind === 'clear') radial(c, 860, 40, 90, 'rgba(255,250,215,0.95)', 'rgba(255,250,215,0)');
  // Clouds: soft clusters of blobs.
  for (let i = 0; i < p.clouds; i++) {
    const x = r() * W;
    const y = 8 + r() * (kind === 'duststorm' ? 190 : 110);
    const s = 18 + r() * 34;
    for (let j = 0; j < 5; j++) radial(c, x + (j - 2) * s * 0.75, y + (j % 2) * s * 0.18, s * (j === 2 ? 1.15 : 0.85), p.cloud, p.cloud.replace(/[\d.]+\)$/, '0)'));
  }
  ridge(c, p.far, 176, 66, 68, 5);
  if (kind === 'frostfall' || kind === 'clear') ridge(c, 'rgba(255,255,255,0.28)', 176, 44, 68, 5);
  ridge(c, p.near, 190, 38, 46, 9);
  if (kind === 'deepnight') nightSky(c, r);
  if (kind === 'fog') graveyard(c, r);

  // Stadium wall with crowd lights and pennants.
  c.fillStyle = p.wall;
  c.fillRect(0, 186, W, HORIZON - 186);
  for (let x = 6; x < W; x += 11) {
    c.fillStyle = r() < 0.5 ? p.lamp : 'rgba(255,255,255,0.25)';
    c.globalAlpha = 0.25 + r() * 0.55;
    c.fillRect(x, 192 + Math.floor(r() * 3) * 5, 3, 3);
  }
  c.globalAlpha = 1;
  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.fillRect(0, 185, W, 2);
  for (let x = 40; x < W; x += 110) {
    c.fillStyle = 'rgba(255,255,255,0.6)';
    c.fillRect(x, 164, 2, 22);
    c.fillStyle = p.lamp;
    c.beginPath();
    c.moveTo(x + 2, 165);
    c.lineTo(x + 20, 170);
    c.lineTo(x + 2, 176);
    c.fill();
  }

  // Arena floor with mowing stripes converging on the horizon.
  c.fillStyle = vGradient(c, HORIZON, BAND_Y, p.ground);
  c.fillRect(0, HORIZON, W, BAND_Y - HORIZON);
  c.fillStyle = p.stripe;
  for (let i = -8; i < 8; i += 2) {
    c.beginPath();
    c.moveTo(480 + i * 34, HORIZON);
    c.lineTo(480 + (i + 1) * 34, HORIZON);
    c.lineTo(480 + (i + 1) * 190, BAND_Y);
    c.lineTo(480 + i * 190, BAND_Y);
    c.fill();
  }
  c.strokeStyle = p.line;
  c.lineWidth = 3;
  ellipse(c, 480, 318, 300, 70);
  c.stroke();
  ellipse(c, 480, 318, 58, 15);
  c.stroke();
  c.beginPath();
  c.moveTo(0, 318);
  c.lineTo(W, 318);
  c.stroke();
  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.fillRect(0, HORIZON, W, 4);

  // Ground detail per weather.
  if (kind === 'downpour') {
    for (let i = 0; i < 16; i++) {
      const x = r() * W;
      const y = 232 + r() * 220;
      const s = 16 + ((y - HORIZON) / 250) * 56;
      c.fillStyle = 'rgba(140,190,255,0.22)';
      ellipse(c, x, y, s, s * 0.2);
      c.fill();
      c.strokeStyle = 'rgba(210,235,255,0.35)';
      c.lineWidth = 1.5;
      ellipse(c, x, y, s * 0.6, s * 0.11);
      c.stroke();
    }
  } else if (kind === 'heatwave' || kind === 'duststorm') {
    c.strokeStyle = 'rgba(90,45,10,0.3)';
    c.lineWidth = 2;
    for (let i = 0; i < 34; i++) {
      let x = r() * W;
      let y = 228 + r() * 230;
      c.beginPath();
      c.moveTo(x, y);
      for (let j = 0; j < 3; j++) c.lineTo((x += (r() - 0.4) * 34), (y += (r() - 0.5) * 12));
      c.stroke();
    }
  } else if (kind === 'deepnight') {
    // Pools of moonlight and glints on the dark ground.
    for (let i = 0; i < 9; i++) radial(c, r() * W, 240 + r() * 210, 34 + r() * 50, 'rgba(160,145,255,0.16)', 'rgba(160,145,255,0)');
    for (let i = 0; i < 120; i++) {
      c.fillStyle = 'rgba(205,190,255,0.4)';
      c.fillRect(r() * W, HORIZON + 10 + r() * (BAND_Y - HORIZON - 14), 2, 2);
    }
  } else if (kind === 'fog') {
    for (let i = 0; i < 22; i++) radial(c, r() * W, HORIZON + r() * 240, 40 + r() * 70, 'rgba(225,235,235,0.34)', 'rgba(225,235,235,0)');
  } else {
    const snow = kind === 'frostfall';
    for (let i = 0; i < 260; i++) {
      const y = HORIZON + 8 + r() * (BAND_Y - HORIZON - 8);
      const s = 1 + ((y - HORIZON) / 250) * 4;
      c.fillStyle = snow ? 'rgba(255,255,255,0.95)' : r() < 0.06 ? 'rgba(255,240,150,0.9)' : 'rgba(30,100,45,0.35)';
      c.fillRect(r() * W, y, snow ? s * 1.6 : s * 0.7, snow ? s * 0.6 : s);
    }
    if (snow) for (let i = 0; i < 12; i++) radial(c, r() * W, 230 + r() * 230, 30 + r() * 40, 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
  }
}

export function backdropKey(scene: Scene, kind: Backdrop): string {
  return paint(scene, `bg-${kind}`, W, BAND_Y, (c) => paintBackdrop(c, kind));
}

// ------------------------------------------------------------------ platforms

const PLATFORMS: Record<PlatformStyle, [top: string, side: string, rim: string]> = {
  clear: ['#a9d98c', '#5b7f4a', '#eaffd9'],
  downpour: ['#56788e', '#22384c', '#a9d4ff'],
  heatwave: ['#f0bd6e', '#8a4a22', '#fff0bd'],
  duststorm: ['#d9b774', '#6f5128', '#fbe6ad'],
  frostfall: ['#ffffff', '#84a3c9', '#cdeeff'],
  deepnight: ['#4a428c', '#1a1545', '#b9a8ff'],
  fog: ['#a7b8b2', '#52645f', '#e2f5ee'],
  electric: ['#ffe75a', '#8a6a00', '#fffbd0'],
  grassy: ['#58c94a', '#1f6b25', '#c6ffae'],
  misty: ['#ffc4e4', '#a85c8c', '#ffeefa'],
  psychic: ['#d478ff', '#5c2491', '#f6d9ff'],
};

export const PLATFORM_W = 400;
export const PLATFORM_H = 110;

/** A raised oval the creatures stand on; the walkable centre is at y = 44 of the texture. */
export function platformKey(scene: Scene, style: PlatformStyle): string {
  return paint(scene, `plat-${style}`, PLATFORM_W, PLATFORM_H, (c) => {
    const [top, side, rim] = PLATFORMS[style];
    const cx = PLATFORM_W / 2;
    c.fillStyle = 'rgba(0,0,0,0.22)';
    ellipse(c, cx, 66, 196, 40);
    c.fill();
    c.fillStyle = side;
    ellipse(c, cx, 58, 190, 38);
    c.fill();
    c.fillStyle = top;
    ellipse(c, cx, 44, 190, 38);
    c.fill();
    c.strokeStyle = rim;
    c.lineWidth = 4;
    c.stroke();
    c.lineWidth = 2;
    c.globalAlpha = 0.6;
    ellipse(c, cx, 44, 132, 25);
    c.stroke();
    c.globalAlpha = 1;
    c.save();
    ellipse(c, cx, 44, 188, 37);
    c.clip();
    radial(c, cx - 60, 28, 150, 'rgba(255,255,255,0.35)', 'rgba(255,255,255,0)');
    c.restore();
  });
}

// ------------------------------------------------------------------ terrain ground

export const TERRAIN_COLOR: Record<TerrainName, number> = { electric: 0xffd91f, grassy: 0x2fbf35, misty: 0xff8fd0, psychic: 0xa845f0 };

/** A full ground repaint: colour wash plus a pattern drawn in perspective. */
export function terrainKey(scene: Scene, t: TerrainName): string {
  const gh = BAND_Y - HORIZON;
  return paint(scene, `terrain-${t}`, W, gh, (c) => {
    const r = rng(31 + t.length);
    const depth = (y: number) => 0.25 + (y / gh) * 0.75;
    const color = TERRAIN_COLOR[t];
    c.fillStyle = vGradient(c, 0, gh, [hex(color, 0.45), hex(color, 0.78)]);
    c.fillRect(0, 0, W, gh);

    if (t === 'grassy') {
      for (let y = 8; y < gh + 10; y += 7 + (y / gh) * 12) {
        const d = depth(y);
        for (let x = r() * 30; x < W; x += 16 + d * 34 * (0.6 + r())) {
          c.strokeStyle = r() < 0.5 ? '#14701f' : '#b4f55a';
          c.lineWidth = 1 + d * 2;
          for (let b = -1; b <= 1; b++) {
            c.beginPath();
            c.moveTo(x + b * d * 4, y);
            c.quadraticCurveTo(x + b * d * 7, y - d * 12, x + b * d * 13, y - d * (15 + r() * 8));
            c.stroke();
          }
          if (r() < 0.05) {
            c.fillStyle = r() < 0.5 ? '#fff27a' : '#ffffff';
            ellipse(c, x, y - d * 18, d * 6, d * 4);
            c.fill();
          }
        }
      }
    } else if (t === 'electric') {
      const lines = (width: number, style: string) => {
        c.lineWidth = width;
        c.strokeStyle = style;
        for (let i = -12; i <= 12; i++) {
          c.beginPath();
          c.moveTo(480 + i * 42, 0);
          c.lineTo(480 + i * 170, gh);
          c.stroke();
        }
        for (let y = 6, step = 12; y < gh; y += step, step *= 1.32) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(W, y);
          c.stroke();
        }
      };
      lines(7, 'rgba(255,240,90,0.28)');
      lines(2, 'rgba(255,255,225,0.85)');
      for (let i = 0; i < 26; i++) {
        const y = 16 + r() * (gh - 30);
        const d = depth(y);
        let x = r() * W;
        let yy = y;
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1 + d * 2.5;
        c.beginPath();
        c.moveTo(x, yy);
        for (let j = 0; j < 4; j++) c.lineTo((x += d * 18), (yy += (j % 2 ? -1 : 1) * d * 9));
        c.stroke();
      }
    } else if (t === 'misty') {
      for (let i = 0; i < 130; i++) {
        const y = r() * gh;
        const d = depth(y);
        radial(c, r() * W, y, 16 + d * 46, r() < 0.5 ? 'rgba(255,255,255,0.55)' : 'rgba(255,170,225,0.55)', 'rgba(255,200,235,0)');
      }
      c.fillStyle = 'rgba(255,255,255,0.8)';
      for (let i = 0; i < 90; i++) {
        const y = r() * gh;
        ellipse(c, r() * W, y, depth(y) * 2.5, depth(y) * 2.5);
        c.fill();
      }
    } else {
      // psychic: concentric rings and rays from the centre of the field
      for (let i = 1; i <= 11; i++) {
        c.strokeStyle = i % 2 ? 'rgba(255,190,255,0.85)' : 'rgba(120,230,255,0.6)';
        c.lineWidth = i % 2 ? 5 : 2;
        ellipse(c, 480, 100, i * 58, i * 17);
        c.stroke();
      }
      c.strokeStyle = 'rgba(255,215,255,0.35)';
      c.lineWidth = 3;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        c.beginPath();
        c.moveTo(480, 100);
        c.lineTo(480 + Math.cos(a) * 900, 100 + Math.sin(a) * 270);
        c.stroke();
      }
    }
    // Bright seam where the terrain starts.
    c.fillStyle = hex(color, 0.95);
    c.fillRect(0, 0, W, 5);
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.fillRect(0, 5, W, 2);
  });
}

// ------------------------------------------------------------------ particles and icons

/** Textures shared by the particle emitters and move effects. */
export function makeParticleTextures(scene: Scene) {
  paint(scene, 'p-dot', 32, 32, (c) => radial(c, 16, 16, 16, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  paint(scene, 'p-soft', 128, 128, (c) => radial(c, 64, 64, 64, 'rgba(255,255,255,0.75)', 'rgba(255,255,255,0)'));
  paint(scene, 'p-rain', 4, 40, (c) => {
    c.fillStyle = vGradient(c, 0, 40, ['rgba(190,220,255,0)', 'rgba(215,235,255,1)']);
    c.fillRect(0, 0, 4, 40);
  });
  paint(scene, 'p-splash', 32, 12, (c) => {
    c.strokeStyle = '#d6ecff';
    c.lineWidth = 2;
    ellipse(c, 16, 6, 14, 4);
    c.stroke();
  });
  paint(scene, 'p-flake', 24, 24, (c) => {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 2.6;
    c.lineCap = 'round';
    c.shadowColor = 'rgba(50,90,160,0.9)';
    c.shadowBlur = 3;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI;
      c.beginPath();
      c.moveTo(12 - Math.cos(a) * 9, 12 - Math.sin(a) * 9);
      c.lineTo(12 + Math.cos(a) * 9, 12 + Math.sin(a) * 9);
      c.stroke();
    }
  });
  paint(scene, 'p-snow', 14, 14, (c) => {
    c.shadowColor = 'rgba(50,90,160,0.7)';
    c.shadowBlur = 3;
    c.fillStyle = '#ffffff';
    ellipse(c, 7, 7, 4, 4);
    c.fill();
  });
  paint(scene, 'p-sand', 40, 4, (c) => {
    const g = c.createLinearGradient(0, 0, 40, 0);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 40, 4);
  });
  paint(scene, 'p-swirl', 200, 90, (c) => {
    c.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      c.strokeStyle = `rgba(255,240,200,${0.8 - i * 0.16})`;
      c.lineWidth = 5 - i;
      c.beginPath();
      c.ellipse(100, 45, 92 - i * 20, 36 - i * 8, 0, i * 0.9, i * 0.9 + Math.PI * 1.35);
      c.stroke();
    }
  });
  paint(scene, 'p-shimmer', 160, 14, (c) => {
    c.strokeStyle = 'rgba(255,250,220,0.9)';
    c.lineWidth = 3;
    c.lineCap = 'round';
    c.beginPath();
    for (let x = 4; x <= 156; x += 4) c.lineTo(x, 7 + Math.sin(x / 13) * 4);
    c.stroke();
  });
  paint(scene, 'p-leaf', 18, 12, (c) => {
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.moveTo(1, 6);
    c.quadraticCurveTo(9, -3, 17, 6);
    c.quadraticCurveTo(9, 15, 1, 6);
    c.fill();
  });
  paint(scene, 'p-bolt', 20, 30, (c) => {
    c.fillStyle = '#ffffff';
    c.beginPath();
    [[12, 0], [2, 17], [9, 17], [6, 30], [18, 11], [11, 11]].forEach(([x, y]) => c.lineTo(x, y));
    c.fill();
  });
  paint(scene, 'p-ring', 64, 64, (c) => {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 5;
    ellipse(c, 32, 32, 28, 28);
    c.stroke();
  });
  paint(scene, 'p-star', 32, 32, (c) => {
    c.fillStyle = '#ffffff';
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const d = i % 2 ? 4 : 16;
      c.lineTo(16 + Math.cos(a) * d, 16 + Math.sin(a) * d);
    }
    c.fill();
  });
  paint(scene, 'sun-rays', 420, 420, (c) => {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const g = c.createRadialGradient(210, 210, 30, 210, 210, 210);
      g.addColorStop(0, 'rgba(255,245,190,0.75)');
      g.addColorStop(1, 'rgba(255,245,190,0)');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(210, 210);
      c.arc(210, 210, 210, a, a + (i % 2 ? 0.13 : 0.23));
      c.fill();
    }
  });
}

export type IconName = WeatherName | TerrainName;

/** 40x40 white glyphs for the state chips and banners. */
export function iconKey(scene: Scene, name: IconName): string {
  return paint(scene, `icon-${name}`, 40, 40, (c) => {
    c.strokeStyle = c.fillStyle = '#ffffff';
    c.lineWidth = 3.5;
    c.lineCap = c.lineJoin = 'round';
    const line = (...p: number[]) => {
      c.beginPath();
      for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      c.stroke();
    };
    const cloud = () => {
      for (const [x, y, rad] of [[13, 17, 7], [21, 12, 9], [28, 17, 7]]) {
        ellipse(c, x, y, rad, rad);
        c.fill();
      }
      c.fillRect(13, 15, 15, 9);
    };
    switch (name) {
      case 'downpour':
        cloud();
        for (const x of [13, 21, 29]) line(x, 28, x - 4, 36);
        break;
      case 'heatwave':
        ellipse(c, 20, 20, 8, 8);
        c.fill();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          line(20 + Math.cos(a) * 12, 20 + Math.sin(a) * 12, 20 + Math.cos(a) * 17, 20 + Math.sin(a) * 17);
        }
        break;
      case 'frostfall':
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const x = 20 + Math.cos(a) * 16;
          const y = 20 + Math.sin(a) * 16;
          line(20, 20, x, y);
          for (const d of [-0.5, 0.5]) line(20 + Math.cos(a) * 10, 20 + Math.sin(a) * 10, 20 + Math.cos(a + d) * 14, 20 + Math.sin(a + d) * 14);
        }
        break;
      case 'deepnight':
        c.beginPath();
        c.arc(19, 20, 15, Math.PI * 0.35, Math.PI * 1.65);
        c.quadraticCurveTo(13, 20, 19 + 15 * Math.cos(Math.PI * 0.35), 20 + 15 * Math.sin(Math.PI * 0.35));
        c.fill();
        for (const [x, y] of [[30, 12], [34, 25]]) {
          line(x - 3, y, x + 3, y);
          line(x, y - 3, x, y + 3);
        }
        break;
      case 'fog':
        // A little ghost sinking into bands of mist.
        c.beginPath();
        c.arc(20, 14, 9, Math.PI, 0);
        c.lineTo(29, 22);
        c.lineTo(11, 22);
        c.fill();
        line(5, 28, 27, 28);
        line(13, 35, 35, 35);
        break;
      case 'duststorm':
        for (const [y, end, bend] of [[11, 26, -1], [20, 32, -1], [29, 22, 1]]) {
          c.beginPath();
          c.moveTo(4, y);
          c.lineTo(end, y);
          c.arc(end, y + bend * 4, 4, (-bend * Math.PI) / 2, (bend * Math.PI) / 2, bend > 0 ? true : false);
          c.stroke();
        }
        break;
      case 'grassy':
        for (const [x, tx, ty] of [[12, 4, 10], [20, 20, 3], [28, 36, 10]]) {
          c.beginPath();
          c.moveTo(x - 4, 36);
          c.quadraticCurveTo(x - 2, 20, tx, ty);
          c.quadraticCurveTo(x + 6, 22, x + 4, 36);
          c.fill();
        }
        break;
      case 'electric':
        c.beginPath();
        [[24, 2], [8, 23], [18, 23], [14, 38], [33, 15], [22, 15]].forEach(([x, y]) => c.lineTo(x, y));
        c.fill();
        break;
      case 'misty':
        for (const y of [11, 20, 29]) {
          c.beginPath();
          for (let x = 5; x <= 35; x += 3) c.lineTo(x, y + Math.sin(x / 4 + y) * 3);
          c.stroke();
        }
        break;
      case 'psychic':
        c.beginPath();
        c.moveTo(4, 20);
        c.quadraticCurveTo(20, 2, 36, 20);
        c.quadraticCurveTo(20, 38, 4, 20);
        c.stroke();
        ellipse(c, 20, 20, 6, 6);
        c.fill();
        break;
    }
  });
}
