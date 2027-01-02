// Bespoke animations for the most-used damaging moves; every other move keeps the generic
// per-type effects in fx.ts. All purely visual, all original art (textures painted below).
//
// Contract: these never change the battle's pacing. BattleScene waits exactly as long as it does
// for the generic effect; whatever runs longer is layered over the hit that follows. Each effect
// lives inside one `movefx:<id>` container that a scene timer destroys (timers, unlike tweens,
// survive `tweens.killAll()` on a battle reset), so nothing is ever left on the field.
import { Textures, type GameObjects, type Scene } from 'phaser';
import { BAND_Y, W } from './art';
import { CALM, DENSITY, DEPTH } from './atmosphere';
import type { Point } from './fx';

export interface MoveFxOptions {
  /** Centre of the attacker. */
  from: Point;
  /** Centres of the creatures being attacked (never empty). */
  targets: Point[];
  /** Battle speed multiplier. */
  speed: number;
  /** Super effective or critical: bigger. */
  strong: boolean;
}

interface Tween {
  at?: number;
  ms: number;
  ease?: string;
  [prop: string]: unknown;
}

/** Everything a routine needs; all times are milliseconds at speed x1. */
interface Kit extends MoveFxOptions {
  scene: Scene;
  /** Size multiplier from `strong`. */
  k: number;
  /** Particle count after the phone density cut. */
  n: (count: number) => number;
  img: (x: number, y: number, key: string, tint?: number) => GameObjects.Image;
  gfx: (x?: number, y?: number) => GameObjects.Graphics;
  tw: (target: object, cfg: Tween) => void;
  later: (ms: number, fn: () => void) => void;
}

/** Ground level under a creature whose centre is `p`. */
const feet = (p: Point): Point => ({ x: p.x, y: p.y + 70 });
const mid = (ps: Point[]): Point => ({ x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length });
const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** An expanding, fading ring; `flat` < 1 lays it on the ground. */
function ring(c: Kit, p: Point, color: number, from: number, to: number, at: number, ms: number, flat = 1) {
  const r = c.img(p.x, p.y, 'p-ring', color).setScale(from, from * flat).setAlpha(0);
  c.tw(r, { at, ms, scaleX: to, scaleY: to * flat, alpha: { from: 1, to: 0 }, ease: 'Cubic.easeOut' });
}

/** Particles flung out from a point. */
function spray(c: Kit, p: Point, key: string, tints: number[], count: number, dist: number, at: number, ms: number, scale = 1, gravity = 0) {
  for (let i = 0; i < c.n(count); i++) {
    const a = rand(0, Math.PI * 2);
    const d = dist * rand(0.45, 1);
    const s = c.img(p.x, p.y, key, tints[i % tints.length]).setScale(scale * rand(0.7, 1.3)).setAlpha(0).setAngle(rand(0, 360));
    c.tw(s, { at, ms, x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d + gravity, alpha: { from: 1, to: 0 }, angle: s.angle + rand(-180, 180), ease: 'Cubic.easeOut' });
  }
}

/** A soft glow that swells and fades. */
function glow(c: Kit, p: Point, color: number, from: number, to: number, at: number, ms: number, alpha = 1) {
  const g = c.img(p.x, p.y, 'p-soft', color).setScale(from).setAlpha(0);
  c.tw(g, { at, ms, scale: to, alpha: { from: alpha, to: 0 }, ease: 'Quad.easeOut' });
}

/** A whole-field colour wash, which keeps bright effects readable against bright skies. */
function veil(c: Kit, color: number, alpha: number, at: number, ms: number) {
  const r = c.gfx().fillStyle(color, 1).fillRect(0, 0, W, BAND_Y).setAlpha(0);
  c.tw(r, { at, ms: ms / 2, alpha, yoyo: true, ease: 'Sine.easeOut' });
}

function shake(c: Kit, ms: number, power: number) {
  if (!CALM) c.scene.cameras.main.shake(ms / c.speed, power);
}

// ------------------------------------------------------------------ the moves

/** A fireball flies over and bursts into a huge five-armed blaze sigil amid an ember storm. */
function fireBlast(c: Kit) {
  glow(c, c.from, 0xff7a1f, 0.4, 1.5, 0, 160);
  for (const t of c.targets) {
    const ball = c.img(c.from.x, c.from.y, 'p-sigil').setScale(0.28);
    c.tw(ball, { ms: 300, x: t.x, y: t.y, angle: 360, ease: 'Sine.easeIn' });
    c.tw(ball, { at: 300, ms: 60, alpha: 0 });
    for (let i = 0; i < c.n(8); i++) {
      const p = i / 8;
      const e = c.img(c.from.x + (t.x - c.from.x) * p, c.from.y + (t.y - c.from.y) * p, 'p-flame', 0xffa030).setScale(0.9).setAlpha(0);
      c.tw(e, { at: 300 * p, ms: 240, alpha: { from: 0.9, to: 0 }, scale: 0.3, y: e.y - 20 });
    }
    veil(c, 0x3a0a00, 0.38, 240, 560);
    const heat = c.img(t.x, t.y, 'p-soft', 0xff5a10).setScale(1).setAlpha(0);
    c.tw(heat, { at: 290, ms: 200, alpha: 0.9, scale: 2.8 * c.k });
    c.tw(heat, { at: 560, ms: 260, alpha: 0 });
    const sigil = c.img(t.x, t.y - 8, 'p-sigil').setScale(0.3).setAlpha(0);
    c.tw(sigil, { at: 290, ms: 210, scale: 1.25 * c.k, alpha: { from: 0.6, to: 1 }, ease: 'Back.easeOut' });
    c.tw(sigil, { at: 640, ms: 220, scale: 1.55 * c.k, alpha: 0 });
    c.later(300, () => shake(c, 220, 0.008));
    spray(c, t, 'p-flame', [0xffd23a, 0xff7a1f, 0xe8341c], 26, 210 * c.k, 320, 520, 1.1, -30);
    ring(c, t, 0xffb03a, 0.6, 4.6 * c.k, 320, 380);
  }
}

/** A sustained stream of fire from the attacker's mouth to the target. */
function flamethrower(c: Kit) {
  for (const t of c.targets) {
    const dx = t.x - c.from.x;
    const dy = t.y - c.from.y;
    const len = Math.hypot(dx, dy) || 1;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    const count = c.n(34);
    for (let i = 0; i < count; i++) {
      const spread = rand(-34, 34);
      const f = c.img(c.from.x, c.from.y, 'p-flame', [0xfff2a0, 0xffa028, 0xf0461c][i % 3]).setScale(0.6).setAlpha(0).setAngle(angle);
      c.tw(f, { at: (i / count) * 400, ms: 260, x: t.x + (-dy / len) * spread, y: t.y + (dx / len) * spread, scale: 2.1 * c.k, alpha: { from: 1, to: 0.35 } });
      c.tw(f, { at: (i / count) * 400 + 260, ms: 90, alpha: 0 });
    }
    glow(c, t, 0xff5a10, 0.8, 2.4 * c.k, 280, 480);
    spray(c, t, 'p-flame', [0xffd23a, 0xff7a1f], 10, 90 * c.k, 420, 340, 1, -50);
  }
}

/** A wall of water rises in front of the attacker and rolls over the whole target side. */
function surf(c: Kit) {
  // In doubles the wave must reach the farthest creature it washes over.
  const far = c.targets.reduce((a, b) => (Math.abs(b.x - c.from.x) > Math.abs(a.x - c.from.x) ? b : a));
  const to = { x: far.x, y: mid(c.targets).y };
  const dir = to.x >= c.from.x ? 1 : -1;
  const base = feet(to).y + 8;
  const startX = c.from.x - dir * 60;
  const startY = feet(c.from).y;
  veil(c, 0x0a3a80, 0.25, 60, 700);
  [{ lag: 0, dy: 0, size: 1.25, tint: 0xffffff }, { lag: 70, dy: 26, size: 0.9, tint: 0xcfe8ff }].forEach((w) => {
    const wave = c.img(startX, startY + w.dy, 'p-wave', w.tint).setOrigin(0.5, 1).setFlipX(dir < 0).setScale(w.size * 0.5, 0.15).setAlpha(0);
    c.tw(wave, { at: w.lag, ms: 330, x: to.x, y: base + w.dy, scaleX: w.size * 1.35 * c.k, scaleY: w.size * c.k, alpha: { from: 0.7, to: 0.95 }, ease: 'Sine.easeIn' });
    c.tw(wave, { at: w.lag + 330, ms: 360, x: to.x + dir * 150, scaleY: 0.1, alpha: 0, ease: 'Quad.easeOut' });
  });
  for (const t of c.targets) {
    spray(c, t, 'p-dot', [0xffffff, 0xbfeaff, 0x4aa8ff], 22, 150 * c.k, 320, 420, 0.9, 60);
    ring(c, feet(t), 0xbfeaff, 0.8, 4.4, 330, 400, 0.35);
  }
}

/** Jagged bolts strike from the sky. */
function thunderbolt(c: Kit) {
  veil(c, 0x0a0c2a, 0.5, 40, 640);
  for (const t of c.targets) {
    glow(c, { x: t.x, y: 24 }, 0xffe93a, 0.6, 2.6, 60, 420, 0.8);
    [170, 270, 380].forEach((at, strike) => {
      const pts: Point[] = [{ x: t.x + rand(-70, 70), y: 0 }];
      for (let i = 1; i < 7; i++) {
        const p = i / 7;
        pts.push({ x: pts[0].x + (t.x - pts[0].x) * p + (i % 2 ? 1 : -1) * rand(14, 38), y: (t.y + 20) * p });
      }
      pts.push({ x: t.x, y: t.y + 20 });
      const g = c.gfx();
      for (const [width, color] of [[22, 0x8a6a00], [14, 0xffe93a], [5, 0xffffff]]) {
        g.lineStyle(width * (strike === 2 ? c.k : 0.75), color, 1).beginPath();
        for (const p of pts) g.lineTo(p.x, p.y);
        g.strokePath();
      }
      g.setVisible(false);
      c.later(at, () => g.setVisible(true));
      c.tw(g, { at: at + (strike === 2 ? 130 : 40), ms: strike === 2 ? 170 : 40, alpha: 0 });
      glow(c, t, 0xfff6b0, 0.6, 1.9 * c.k, at, 150);
    });
    spray(c, t, 'p-bolt', [0xffe93a, 0xffffff], 18, 130 * c.k, 380, 340, 1.1);
    ring(c, feet(t), 0xffe93a, 0.5, 3.8, 380, 320, 0.38);
    c.later(380, () => shake(c, 150, 0.006));
  }
}

/** A freezing beam; crystals close in around the target. */
function iceBeam(c: Kit) {
  for (const t of c.targets) {
    const dx = t.x - c.from.x;
    const dy = t.y - c.from.y;
    const len = Math.hypot(dx, dy);
    glow(c, c.from, 0xbdf1ff, 0.3, 1.2, 0, 260);
    for (const [height, color, alpha] of [[34, 0x2a78c8, 0.75], [20, 0x8fe4ff, 0.95], [7, 0xffffff, 1]]) {
      const beam = c.gfx(c.from.x, c.from.y).fillStyle(color, alpha).fillRoundedRect(0, (-height * c.k) / 2, len, height * c.k, height / 2);
      beam.setRotation(Math.atan2(dy, dx)).setScale(0, 1);
      c.tw(beam, { at: 30, ms: 250, scaleX: 1 });
      c.tw(beam, { at: 440, ms: 180, scaleY: 0, alpha: 0 });
    }
    for (let i = 0; i < c.n(10); i++) {
      const p = (i + 1) / 11;
      const f = c.img(c.from.x + dx * p, c.from.y + dy * p, 'p-flake').setAlpha(0);
      c.tw(f, { at: 40 + 250 * p, ms: 320, y: f.y + rand(-34, 34), angle: 160, alpha: { from: 1, to: 0 } });
    }
    const shards = 9;
    for (let i = 0; i < shards; i++) {
      const a = (i / shards) * Math.PI * 2;
      const s = c.img(t.x + Math.cos(a) * 46, t.y + Math.sin(a) * 40, 'p-shard').setOrigin(0.5, 1).setRotation(a + Math.PI / 2).setScale(0);
      c.tw(s, { at: 280 + i * 14, ms: 130, scale: (i % 2 ? 0.8 : 1.15) * c.k, ease: 'Back.easeOut' });
      c.tw(s, { at: 640, ms: 160, alpha: 0 });
    }
    spray(c, t, 'p-star', [0xffffff, 0xbdf1ff], 14, 130 * c.k, 400, 360, 0.7);
  }
}

/** The ground splits, rocks jump and the whole field shakes. */
function earthquake(c: Kit) {
  c.later(20, () => shake(c, 520, 0.016 * c.k));
  veil(c, 0x3a2408, 0.28, 0, 700);
  for (const t of c.targets) {
    const g0 = feet(t);
    const crack = c.gfx(g0.x, g0.y);
    for (const [width, color] of [[11, 0x2a1606], [4, 0xffa640]]) {
      crack.lineStyle(width, color, 1);
      for (let arm = 0; arm < 6; arm++) {
        const a = (arm / 6) * Math.PI * 2 + 0.3;
        let r = 0;
        crack.beginPath().moveTo(0, 0);
        for (let j = 1; j <= 4; j++) {
          r += 36 * c.k;
          const wobble = (j % 2 ? 1 : -1) * 0.22 * ((arm % 3) - 1 || 1);
          crack.lineTo(Math.cos(a + wobble) * r, Math.sin(a + wobble) * r * 0.36);
        }
        crack.strokePath();
      }
    }
    crack.setScale(0.1);
    c.tw(crack, { ms: 220, scale: 1, ease: 'Cubic.easeOut' });
    c.tw(crack, { at: 620, ms: 200, alpha: 0 });
    for (let i = 0; i < c.n(14); i++) {
      const x = g0.x + rand(-130, 130) * c.k;
      const rock = c.img(x, g0.y + rand(-14, 20), 'p-rock', i % 2 ? 0xb98d5a : 0x8a6a44).setScale(rand(0.6, 1.4) * c.k).setAlpha(0);
      const at = rand(40, 260);
      c.tw(rock, { at, ms: 230, y: rock.y - rand(70, 160), angle: rand(-200, 200), alpha: { from: 1, to: 1 }, ease: 'Quad.easeOut' });
      c.tw(rock, { at: at + 230, ms: 250, y: rock.y + 8, alpha: 0, ease: 'Quad.easeIn' });
    }
    for (let i = 0; i < c.n(7); i++) {
      const puff = c.img(g0.x + rand(-140, 140), g0.y + 6, 'p-soft', 0xc9a877).setScale(0.3).setAlpha(0);
      c.tw(puff, { at: rand(0, 240), ms: 480, y: puff.y - 46, scale: 1.1, alpha: { from: 0.9, to: 0 } });
    }
    ring(c, g0, 0xffd9a0, 0.6, 6 * c.k, 20, 480, 0.33);
    ring(c, g0, 0xb98d5a, 0.4, 5, 180, 460, 0.33);
  }
}

/** A mind-bending halo: rings close in on the target, then ripple back out. */
function psychic(c: Kit) {
  veil(c, 0x5a1090, 0.45, 0, 760);
  ring(c, c.from, 0xff9ae8, 0.3, 2.4, 0, 260);
  for (const t of c.targets) {
    for (let i = 0; i < 4; i++) {
      const color = i % 2 ? 0x7ae6ff : 0xff6ad5;
      const r = c.img(t.x, t.y, 'p-ring', color).setScale(4.6 * c.k, 3 * c.k).setAlpha(0);
      c.tw(r, { at: 60 + i * 75, ms: 260, scaleX: 0.9, scaleY: 0.6, alpha: { from: 0.4, to: 1 }, ease: 'Quad.easeIn' });
      c.tw(r, { at: 320 + i * 75, ms: 80, alpha: 0 });
      ring(c, t, color, 0.8, 5 * c.k, 380 + i * 80, 300, 0.7);
    }
    const halo = c.img(t.x, t.y - 62, 'p-ring', 0xffd9ff).setScale(0.4, 0.14).setAlpha(0);
    c.tw(halo, { at: 80, ms: 300, scaleX: 2 * c.k, scaleY: 0.65, alpha: 1 });
    c.tw(halo, { at: 560, ms: 220, y: halo.y - 24, alpha: 0 });
    glow(c, t, 0xd478ff, 0.6, 2.4 * c.k, 320, 420);
    spray(c, t, 'p-star', [0xffc4f4, 0xffffff], 10, 120, 400, 340, 0.7);
  }
}

/** A dark orb charges at the attacker, flies across and detonates. */
function shadowBall(c: Kit) {
  const orb = (p: Point) => {
    const parts = [
      c.img(p.x, p.y, 'p-soft', 0x7a3ad0).setScale(1.2),
      c.img(p.x, p.y, 'p-soft', 0x12041f).setScale(0.85),
      c.img(p.x, p.y, 'p-dot', 0x1a062e).setScale(2.4),
      c.img(p.x, p.y, 'p-ring', 0xb77cff).setScale(0.8),
    ];
    for (const o of parts) o.setData('s', o.scale).setScale(0);
    return parts;
  };
  for (const t of c.targets) {
    orb(c.from).forEach((o, i) => {
      c.tw(o, { ms: 140, scale: o.getData('s') * c.k, ease: 'Back.easeOut' });
      c.tw(o, { at: 150, ms: 180, x: t.x, y: t.y, angle: i === 3 ? 360 : 0, ease: 'Quad.easeIn' });
      c.tw(o, { at: 330, ms: i === 3 ? 260 : 340, scale: o.getData('s') * (i === 3 ? 6 : 2.6) * c.k, alpha: 0, ease: 'Cubic.easeOut' });
    });
    for (let i = 0; i < c.n(8); i++) {
      const a = (i / 8) * Math.PI * 2;
      const w = c.img(c.from.x + Math.cos(a) * 80, c.from.y + Math.sin(a) * 80, 'p-soft', 0x9a5ae0).setScale(0.28).setAlpha(0);
      c.tw(w, { ms: 150, x: c.from.x, y: c.from.y, alpha: { from: 0.2, to: 1 } });
      c.tw(w, { at: 150, ms: 50, alpha: 0 });
    }
    spray(c, t, 'p-soft', [0x5a1a9a, 0x1a062e, 0xb77cff], 18, 140 * c.k, 340, 440, 0.4);
    veil(c, 0x14042a, 0.4, 300, 420);
  }
}

/** A red-violet fury boils off the attacker, then wild slashes rake the target. */
function outrage(c: Kit) {
  glow(c, c.from, 0xff2a4a, 0.8, 2.6, 0, 420, 0.9);
  ring(c, c.from, 0xff3a5a, 0.5, 3.6, 0, 320);
  spray(c, c.from, 'p-flame', [0xff2a4a, 0x8a2ae0], 14, 120, 0, 420, 1.2, -60);
  veil(c, 0x50001a, 0.35, 0, 640);
  for (const t of c.targets) {
    const angles = [35, -40, 70, -15, 50];
    angles.forEach((angle, i) => {
      const at = 40 + i * 95;
      const p = { x: t.x + rand(-28, 28), y: t.y + rand(-28, 28) };
      // A dark edge under a hot core, so the cut reads on snow and sky alike.
      const colors = i % 2 ? [0x3a0a6a, 0xd08aff] : [0x6a0418, 0xff5070];
      let s = p as Point;
      colors.forEach((color, layer) => {
        const cut = c.img(p.x, p.y, 'p-slash', color).setAngle(angle).setScale(0.1, layer ? 1.5 : 2.8).setAlpha(0);
        c.tw(cut, { at, ms: 90, scaleX: 1.5 * c.k, alpha: { from: 1, to: 1 }, ease: 'Cubic.easeOut' });
        c.tw(cut, { at: at + 150, ms: 180, scaleY: 0.1, alpha: 0 });
        s = cut;
      });
      spray(c, s, 'p-star', [0xff4060, 0xffffff], 3, 80, at + 40, 220, 0.8);
    });
    c.later(40, () => shake(c, 460, 0.007 * c.k));
  }
}

/** Two rows of fangs snap shut on the target. */
function crunch(c: Kit) {
  for (const t of c.targets) {
    glow(c, t, 0x1a0a2a, 1.4, 2.6 * c.k, 0, 520, 0.85);
    for (const side of [-1, 1]) {
      const jaw = c.img(t.x, t.y + side * 110, 'p-jaw').setFlipY(side > 0).setScale(1.1 * c.k).setAlpha(0);
      c.tw(jaw, { ms: 90, alpha: 1 });
      c.tw(jaw, { at: 80, ms: 110, y: t.y + side * 24 * c.k, ease: 'Cubic.easeIn' });
      c.tw(jaw, { at: 260, ms: 90, y: t.y + side * 52 * c.k, yoyo: true, ease: 'Sine.easeInOut' });
      c.tw(jaw, { at: 500, ms: 160, alpha: 0 });
    }
    c.later(190, () => shake(c, 140, 0.007 * c.k));
    glow(c, t, 0xffffff, 0.3, 1.6, 190, 140);
    spray(c, t, 'p-star', [0xffffff, 0xb08aff], 14, 130 * c.k, 190, 360, 0.9);
    ring(c, t, 0x8a5ad0, 0.5, 3.4 * c.k, 190, 340);
  }
}

/** A full-weight slam: impact star, speed lines and a shockwave along the ground. */
function bodySlam(c: Kit) {
  veil(c, 0x2a1a10, 0.22, 0, 560);
  for (const t of c.targets) {
    const g0 = feet(t);
    const back = c.img(t.x, t.y, 'p-star', 0x8a3a10).setScale(0.6);
    const star = c.img(t.x, t.y, 'p-star', 0xffe27a).setScale(0.5);
    for (const [o, size] of [[back, 8.4], [star, 6.6]] as const) {
      c.tw(o, { ms: 160, scale: size * c.k, angle: 30, ease: 'Back.easeOut' });
      c.tw(o, { at: 420, ms: 240, scale: (size + 1.5) * c.k, alpha: 0 });
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const line = c.img(t.x + Math.cos(a) * 70, t.y + Math.sin(a) * 70, 'p-slash', i % 2 ? 0xffffff : 0x8a3a10).setRotation(a).setScale(0.5, 0.9);
      c.tw(line, { ms: 480, x: t.x + Math.cos(a) * 160 * c.k, y: t.y + Math.sin(a) * 160 * c.k, alpha: { from: 1, to: 0 }, ease: 'Cubic.easeOut' });
    }
    ring(c, g0, 0xffffff, 0.8, 5.4 * c.k, 0, 460, 0.3);
    ring(c, g0, 0x8a5a30, 0.6, 4.8, 140, 480, 0.3);
    ring(c, g0, 0xffffff, 0.6, 4, 300, 440, 0.3);
    for (let i = 0; i < c.n(14); i++) {
      const side = i % 2 ? 1 : -1;
      const puff = c.img(g0.x, g0.y, 'p-soft', i % 3 ? 0xe8d8b8 : 0xb09468).setScale(0.35);
      c.tw(puff, { ms: 660, x: g0.x + side * rand(40, 170) * c.k, y: g0.y - rand(0, 56), scale: 1, alpha: 0, ease: 'Cubic.easeOut' });
    }
    c.later(10, () => shake(c, 240, 0.01 * c.k));
  }
}

/** A diving strike: wind streaks from the sky, then a gust of feathers. */
function fly(c: Kit) {
  veil(c, 0x0c2450, 0.38, 0, 720);
  for (const t of c.targets) {
    const dir = t.x >= c.from.x ? 1 : -1;
    const angle = Math.atan2(220, dir * 210);
    for (let i = 0; i < 7; i++) {
      const off = (i - 3) * 22;
      const at = Math.abs(i - 3) * 28;
      for (const [tint, thick] of [[0x2a62b8, 1.6], [0xffffff, 0.7]]) {
        const s = c.img(t.x - dir * 200 + off, t.y - 200 - off * 0.4, 'p-slash', tint).setRotation(angle).setScale(0.6, thick).setAlpha(0);
        c.tw(s, { at, ms: 210, x: t.x + off * 0.5, y: t.y - off * 0.2, scaleX: 1.5 * c.k, alpha: { from: 1, to: 0.9 }, ease: 'Cubic.easeIn' });
        c.tw(s, { at: at + 250, ms: 160, alpha: 0, scaleX: 0.3 });
      }
    }
    glow(c, t, 0xffffff, 0.6, 2.6 * c.k, 200, 300);
    ring(c, t, 0xffffff, 0.5, 4.6 * c.k, 210, 460);
    ring(c, feet(t), 0xffffff, 0.6, 5, 270, 480, 0.3);
    for (let i = 0; i < c.n(18); i++) {
      const a = rand(0, Math.PI * 2);
      const d = rand(60, 150) * c.k;
      const f = c.img(t.x, t.y, 'p-feather').setScale(rand(0.8, 1.3)).setAlpha(0).setAngle(rand(0, 360));
      c.tw(f, { at: 210, ms: 320, x: t.x + Math.cos(a) * d, y: t.y + Math.sin(a) * d * 0.7, angle: f.angle + rand(-180, 180), alpha: { from: 1, to: 1 }, ease: 'Cubic.easeOut' });
      c.tw(f, { at: 530, ms: 320, y: t.y + Math.sin(a) * d * 0.7 + rand(40, 90), angle: f.angle + rand(-90, 90), alpha: 0, ease: 'Sine.easeIn' });
    }
    c.later(210, () => shake(c, 180, 0.009 * c.k));
  }
}

/** A great tail of water whips round through the target and throws up spray. */
function aquaTail(c: Kit) {
  veil(c, 0x06306a, 0.25, 0, 620);
  for (const t of c.targets) {
    const dir = t.x >= c.from.x ? 1 : -1;
    const pivot = { x: t.x, y: t.y - 6 };
    // Beads of water along an arc, each a little later than the one ahead: a tapering tail.
    const beads = c.n(18);
    for (let i = 0; i < beads; i++) {
      const u = i / beads;
      const size = (1 - u * 0.65) * 1.45 * c.k;
      const parts = [
        c.img(pivot.x, pivot.y, 'p-soft', 0x1660c8).setScale(0.62 * size),
        c.img(pivot.x, pivot.y, 'p-dot', i % 3 ? 0x4ac0ff : 0xe0f6ff).setScale(2 * size),
      ];
      const path = { a: -2.7 };
      const place = () => {
        for (const o of parts) o.setPosition(pivot.x + dir * Math.cos(path.a) * 105 * c.k, pivot.y + Math.sin(path.a) * 70 * c.k);
      };
      place();
      for (const o of parts) o.setAlpha(0);
      c.later(u * 150, () => parts.forEach((o) => o.setAlpha(1)));
      c.tw(path, { at: u * 150, ms: 300, a: 0.9, ease: 'Sine.easeInOut', onUpdate: place });
      for (const o of parts) c.tw(o, { at: u * 150 + 430, ms: 220, alpha: 0, scale: 0.1 });
    }
    glow(c, t, 0xbfeaff, 0.5, 2.2 * c.k, 190, 260);
    spray(c, t, 'p-dot', [0xffffff, 0xbfeaff, 0x4aa8ff], 24, 150 * c.k, 210, 480, 1.5, 80);
    ring(c, feet(t), 0xbfeaff, 0.6, 4.6 * c.k, 230, 420, 0.32);
    c.later(210, () => shake(c, 160, 0.007 * c.k));
  }
}

/** Move id → bespoke routine. Anything absent uses the generic per-type effects. */
const MOVE_FX: Record<string, (c: Kit) => void> = {
  earthquake,
  psychic,
  thunderbolt,
  fly,
  surf,
  'shadow-ball': shadowBall,
  outrage,
  'ice-beam': iceBeam,
  crunch,
  'fire-blast': fireBlast,
  flamethrower,
  'body-slam': bodySlam,
  'aqua-tail': aquaTail,
};

/** Moves whose user stays on its platform (it hops and stomps) instead of lunging at the target. */
export const STOMPS = new Set(['earthquake']);

export const hasMoveFx = (id: string) => Object.hasOwn(MOVE_FX, id);

/** How long a routine's container lives at speed x1; every tween inside ends before this. */
const LIFE = 900;

export function playMoveFx(scene: Scene, id: string, opts: MoveFxOptions) {
  makeMoveTextures(scene);
  const { speed } = opts;
  const box = scene.add.container(0, 0).setDepth(DEPTH.fx).setName(`movefx:${id}`);
  const add = <T extends GameObjects.GameObject>(o: T) => {
    box.add(o);
    return o;
  };
  MOVE_FX[id]({
    ...opts,
    scene,
    k: opts.strong ? 1.25 : 1,
    n: (count) => Math.round(count * DENSITY),
    img: (x, y, key, tint) => {
      const i = add(scene.add.image(x, y, key));
      return tint === undefined ? i : i.setTint(tint);
    },
    gfx: (x = 0, y = 0) => add(scene.add.graphics({ x, y })),
    tw: (target, { at = 0, ms, ...props }) => void scene.tweens.add({ ...props, targets: target, delay: at / speed, duration: ms / speed }),
    later: (ms, fn) => void scene.time.delayedCall(ms / speed, () => box.active && fn()),
  });
  scene.time.delayedCall(LIFE / speed, () => {
    if (!box.active) return;
    scene.tweens.killTweensOf(box.list);
    box.destroy();
  });
}

// ------------------------------------------------------------------ textures

type Ctx = CanvasRenderingContext2D;

function paint(scene: Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  if (scene.textures.exists(key)) return;
  const t = scene.textures.createCanvas(key, w, h)!;
  draw(t.context);
  t.refresh();
  t.setFilter(Textures.FilterMode.LINEAR);
}

function poly(c: Ctx, color: string, pts: number[][]) {
  c.fillStyle = color;
  c.beginPath();
  for (const [x, y] of pts) c.lineTo(x, y);
  c.closePath();
  c.fill();
}

/** A tongue of flame from (0,0) towards +x, with a wavy edge. */
function tongue(c: Ctx, len: number, half: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, -half * 0.75);
  c.bezierCurveTo(len * 0.3, -half * 1.5, len * 0.55, -half * 0.35, len, -half * 0.3);
  c.bezierCurveTo(len * 0.82, half * 0.15, len * 0.9, half * 0.5, len * 0.74, half * 0.9);
  c.bezierCurveTo(len * 0.55, half * 0.45, len * 0.3, half * 1.4, 0, half * 0.75);
  c.closePath();
  c.fill();
}

function makeMoveTextures(scene: Scene) {
  // The blaze sigil: five flame arms (up, two sides, two legs), painted dark to hot.
  paint(scene, 'p-sigil', 256, 256, (c) => {
    const arms = [[-90, 112, 24], [178, 108, 22], [2, 108, 22], [127, 124, 24], [53, 124, 24]];
    const layers = [['#8a1404', 1.06, 1.35], ['#f0461c', 1, 1], ['#ffa028', 0.82, 0.68], ['#fff2a0', 0.55, 0.34]] as const;
    for (const [color, long, wide] of layers) {
      for (const [angle, len, half] of arms) {
        c.save();
        c.translate(128, 124);
        c.rotate((angle * Math.PI) / 180);
        tongue(c, len * long, half * wide, color);
        c.restore();
      }
      c.fillStyle = color;
      c.beginPath();
      c.arc(128, 124, 30 * wide, 0, Math.PI * 2);
      c.fill();
    }
  });
  paint(scene, 'p-flame', 26, 34, (c) => {
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.moveTo(13, 0);
    c.bezierCurveTo(16, 10, 26, 14, 25, 23);
    c.bezierCurveTo(24, 38, 2, 38, 1, 23);
    c.bezierCurveTo(1, 15, 8, 12, 13, 0);
    c.fill();
  });
  paint(scene, 'p-wave', 260, 170, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 170);
    g.addColorStop(0, '#8fdcff');
    g.addColorStop(0.5, '#2f8fe8');
    g.addColorStop(1, 'rgba(24,80,190,0.35)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, 170);
    c.bezierCurveTo(40, 110, 90, 10, 180, 12);
    c.bezierCurveTo(240, 14, 258, 60, 236, 84);
    c.bezierCurveTo(232, 52, 196, 44, 184, 66);
    c.bezierCurveTo(192, 110, 232, 130, 260, 170);
    c.closePath();
    c.fill();
    c.strokeStyle = '#ffffff';
    c.lineCap = 'round';
    c.lineWidth = 9;
    c.beginPath();
    c.moveTo(70, 66);
    c.bezierCurveTo(110, 16, 158, 8, 196, 16);
    c.bezierCurveTo(238, 24, 250, 58, 236, 80);
    c.stroke();
    c.lineWidth = 3;
    for (const [y, x] of [[100, 60], [126, 44], [148, 74]]) {
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + 55, y - 30, x + 110, y - 12);
      c.stroke();
    }
    for (const [x, y, r] of [[244, 92, 6], [224, 100, 4], [250, 112, 3], [204, 6, 4]]) {
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  });
  paint(scene, 'p-shard', 22, 52, (c) => {
    poly(c, '#5ab8e8', [[11, 0], [22, 38], [11, 52], [0, 38]]);
    poly(c, '#d6f6ff', [[11, 3], [11, 49], [2, 37]]);
    poly(c, '#ffffff', [[11, 8], [15, 36], [11, 42]]);
  });
  paint(scene, 'p-rock', 22, 20, (c) => poly(c, '#ffffff', [[5, 1], [17, 0], [22, 11], [15, 20], [3, 17], [0, 8]]));
  paint(scene, 'p-feather', 40, 18, (c) => {
    poly(c, '#2f5f9e', [[0, 9], [9, 2], [27, 0], [40, 7], [30, 16], [11, 16]]);
    poly(c, '#ffffff', [[3, 9], [11, 4], [27, 3], [36, 7], [28, 13], [12, 13]]);
    poly(c, '#7fa8d8', [[0, 9], [36, 7], [36, 8], [0, 10]]);
  });
  paint(scene, 'p-slash', 150, 18, (c) => poly(c, '#ffffff', [[0, 9], [62, 2], [150, 9], [62, 16]]));
  paint(scene, 'p-jaw', 150, 64, (c) => {
    // Upper jaw: a dark gum line with five fangs hanging from it.
    for (const [x, w, h] of [[8, 26, 50], [38, 22, 32], [64, 22, 28], [90, 22, 32], [116, 26, 50]]) {
      poly(c, '#2a1240', [[x - 3, 8], [x + w + 3, 8], [x + w / 2, h + 12]]);
      poly(c, '#ffffff', [[x, 10], [x + w, 10], [x + w / 2, h + 6]]);
    }
    c.fillStyle = '#2a1240';
    c.beginPath();
    c.roundRect(2, 0, 146, 16, 8);
    c.fill();
  });
}
