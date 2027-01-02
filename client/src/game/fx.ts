// Short-lived battle effects: projectiles, impacts, auras and floating numbers. All purely visual.
import type { Scene } from 'phaser';
import type { StatusName, TypeName } from '@arena/shared';
import { TYPE_COLORS } from '../sprites';
import { DEPTH } from './atmosphere';

export interface Point { x: number; y: number }

export const typeColor = (t: TypeName) => parseInt(TYPE_COLORS[t].slice(1), 16);

/** Which particle shape each move type sprays. */
const SHAPE: Partial<Record<TypeName, string>> = {
  Electric: 'p-bolt', Grass: 'p-leaf', Bug: 'p-leaf', Ice: 'p-flake', Psychic: 'p-ring', Fairy: 'p-star',
  Fire: 'p-dot', Water: 'p-dot', Ghost: 'p-soft', Poison: 'p-ring', Dragon: 'p-star',
};

/** One-shot particle burst that removes itself. */
export function burst(scene: Scene, at: Point, key: string, tint: number[], count: number, power = 1, speed = 1) {
  const small = key === 'p-soft';
  const e = scene.add.particles(at.x, at.y, key, {
    speed: { min: 60 * power, max: 260 * power },
    scale: { start: (small ? 0.35 : 1) * power, end: 0 },
    alpha: { start: 1, end: 0 },
    rotate: { min: 0, max: 360 },
    lifespan: 480 / speed,
    tint,
    emitting: false,
  }).setDepth(DEPTH.fx);
  e.explode(count);
  scene.time.delayedCall(560 / speed, () => e.destroy());
}

function ring(scene: Scene, at: Point, color: number, from: number, to: number, ms: number, flat = 1, delay = 0) {
  const r = scene.add.image(at.x, at.y, 'p-ring').setTint(color).setScale(from, from * flat).setDepth(DEPTH.fx).setAlpha(0);
  scene.tweens.add({ targets: r, scaleX: to, scaleY: to * flat, alpha: { from: 1, to: 0 }, duration: ms, delay, ease: 'Cubic.easeOut', onComplete: () => r.destroy() });
}

export function impact(scene: Scene, at: Point, type: TypeName, strong: boolean, speed: number) {
  const color = typeColor(type);
  const power = strong ? 1.35 : 1;
  burst(scene, at, SHAPE[type] ?? 'p-star', [color, color, 0xffffff], strong ? 22 : 14, power, speed);
  ring(scene, at, color, 0.4, 3 * power, 340 / speed);
  const flash = scene.add.image(at.x, at.y, 'p-soft').setTint(0xffffff).setScale(1.1 * power).setDepth(DEPTH.fx).setBlendMode('ADD');
  scene.tweens.add({ targets: flash, alpha: 0, scale: 1.8 * power, duration: 200 / speed, onComplete: () => flash.destroy() });
}

/** A glowing orb (with a trail) that flies in a slight arc from the attacker to the target. */
export function projectile(scene: Scene, from: Point, to: Point, type: TypeName, ms: number) {
  const color = typeColor(type);
  const shape = SHAPE[type] ?? 'p-dot';
  const orb = scene.add.container(from.x, from.y, [
    scene.add.image(0, 0, 'p-soft').setTint(0x10132a).setScale(1), // dark halo: readable against bright skies
    scene.add.image(0, 0, 'p-soft').setTint(color).setScale(0.8),
    scene.add.image(0, 0, 'p-dot').setTint(color).setScale(2.2),
    scene.add.image(0, 0, shape).setScale(1.3),
  ]).setDepth(DEPTH.fx).setName('fx:projectile');
  const trail = scene.add.particles(0, 0, shape, {
    speed: { min: 10, max: 60 }, scale: { start: shape === 'p-soft' ? 0.3 : 0.9, end: 0 }, alpha: { start: 0.9, end: 0 },
    tint: color, lifespan: 260, frequency: 18, maxAliveParticles: 20, rotate: { min: 0, max: 360 },
  }).setDepth(DEPTH.fx);
  trail.startFollow(orb);
  const t = { v: 0 };
  const stop = () => {
    if (!orb.active) return;
    orb.destroy();
    trail.destroy();
  };
  scene.tweens.add({
    targets: t, v: 1, duration: ms, ease: 'Sine.easeIn',
    onUpdate: () => {
      if (!orb.active) return;
      orb.setPosition(from.x + (to.x - from.x) * t.v, from.y + (to.y - from.y) * t.v - Math.sin(t.v * Math.PI) * 50);
      orb.angle = t.v * 540;
    },
    onComplete: stop,
  });
  setTimeout(stop, ms + 500);
}

/** Status / self-targeted moves: rings rising around the user. */
export function aura(scene: Scene, at: Point, type: TypeName, speed: number) {
  const color = typeColor(type);
  for (let i = 0; i < 3; i++) ring(scene, { x: at.x, y: at.y + 50 - i * 36 }, color, 0.8, 3.4, 420 / speed, 0.38, (i * 90) / speed);
  burst(scene, at, 'p-star', [color, 0xffffff], 10, 0.8, speed);
}

/** Arrows of light going up (boost) or down (drop). */
export function statShift(scene: Scene, at: Point, up: boolean, speed: number) {
  for (let i = 0; i < 6; i++) {
    const x = at.x - 70 + i * 28;
    const a = scene.add.triangle(x, at.y + (up ? 40 : -50), 0, up ? 14 : 0, 9, up ? 0 : 14, 18, up ? 14 : 0, up ? 0xffb03a : 0x4aa8ff).setStrokeStyle(2, 0xffffff).setDepth(DEPTH.fx);
    scene.tweens.add({ targets: a, y: a.y + (up ? -80 : 80), alpha: 0, delay: ((i % 3) * 80) / speed, duration: 520 / speed, onComplete: () => a.destroy() });
  }
}

export function floatText(scene: Scene, at: Point, text: string, color: string, speed: number, size = 34) {
  const t = scene.add.text(at.x, at.y, text, { fontFamily: 'system-ui, sans-serif', fontSize: `${size}px`, fontStyle: 'bold', color, stroke: '#10132a', strokeThickness: 7, resolution: 2 })
    .setOrigin(0.5).setDepth(DEPTH.popup).setScale(0.5);
  scene.tweens.add({ targets: t, scale: 1, duration: 160 / speed, ease: 'Back.easeOut' });
  scene.tweens.add({ targets: t, y: at.y - 56, duration: 900 / speed, ease: 'Sine.easeOut' });
  scene.tweens.add({ targets: t, alpha: 0, delay: 600 / speed, duration: 300 / speed, onComplete: () => t.destroy() });
}

/** Periodic little tell-tale particles so a status is visible on the creature itself. */
export function statusPuff(scene: Scene, at: Point, status: StatusName) {
  const spread = () => ({ x: at.x + (Math.random() - 0.5) * 90, y: at.y + (Math.random() - 0.3) * 80 });
  const rise = (key: string, tint: number, from: number, to: number, dy: number) => {
    const p = spread();
    const i = scene.add.image(p.x, p.y, key).setTint(tint).setScale(from).setDepth(DEPTH.fx);
    scene.tweens.add({ targets: i, y: p.y + dy, scale: to, alpha: 0, duration: 850, onComplete: () => i.destroy() });
  };
  if (status === 'burn') rise('p-dot', 0xff7a1f, 1, 0.2, -50);
  else if (status === 'poison') rise('p-ring', 0xc65ad6, 0.15, 0.4, -44);
  else if (status === 'paralysis') rise('p-bolt', 0xffe93a, 1, 0.6, -10);
  else if (status === 'freeze') rise('p-flake', 0xbdf1ff, 1.1, 0.6, 24);
  else {
    const p = spread();
    floatText(scene, p, 'z', '#dfe3ff', 1, 26);
  }
}
