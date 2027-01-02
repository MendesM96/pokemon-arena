// Weather and terrain layers. Everything here sits between the arena floor and the creature sprites,
// so the atmosphere is strong without ever hiding who is fighting.
import { GameObjects, type Scene, type Types } from 'phaser';
import type { TerrainName, WeatherName } from '@arena/shared';
import { backdropKey, BAND_Y, HORIZON, platformKey, TERRAIN_COLOR, terrainKey, W, type PlatformStyle } from './art';

export const DEPTH = { backdrop: 0, terrain: 1, platform: 2, weather: 3, shadow: 4, sprite: 5, fx: 8, hud: 9, band: 10, chip: 12, popup: 30, banner: 40 };

/** Phones get fewer particles. */
export const DENSITY = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 0.65 : 1;
export const CALM = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

type Emitter = Types.GameObjects.Particles.ParticleEmitterConfig;

/** A group of game objects that fades in as one and cleans itself (tweens, timers) up on the way out. */
class Layer {
  private objects: GameObjects.GameObject[] = [];
  private cleanups: (() => void)[] = [];

  constructor(private scene: Scene) {}

  add<T extends GameObjects.GameObject>(o: T, fadeMs = 700): T {
    this.objects.push(o);
    const a = o as unknown as { alpha: number };
    const to = a.alpha;
    if (fadeMs > 0) {
      a.alpha = 0;
      this.scene.tweens.add({ targets: o, alpha: to, duration: fadeMs });
    }
    return o;
  }

  /** Continuous emitter, pre-warmed so the weather is already everywhere the moment it starts. */
  emit(key: string, depth: number, cfg: Emitter) {
    const max = Math.ceil((cfg.maxAliveParticles ?? 60) * DENSITY);
    const e = this.scene.add.particles(0, 0, key, {
      ...cfg,
      maxAliveParticles: max,
      frequency: ((cfg.frequency as number) ?? 50) / DENSITY,
      advance: typeof cfg.lifespan === 'number' ? cfg.lifespan : 2000,
    }).setDepth(depth);
    return this.add(e, 350);
  }

  every(delay: number, fn: () => void) {
    const t = this.scene.time.addEvent({ delay, loop: true, callback: fn });
    this.cleanups.push(() => t.remove());
  }

  destroy(fadeMs = 500) {
    for (const c of this.cleanups) c();
    const objects = this.objects;
    this.objects = [];
    for (const o of objects) this.scene.tweens.killTweensOf(o);
    const done = () => objects.forEach((o) => o.destroy());
    if (fadeMs <= 0 || !objects.length) done();
    else this.scene.tweens.add({ targets: objects, alpha: 0, duration: fadeMs, onComplete: done });
  }
}

/** Sky/ground art plus the dedicated particle system of the current weather. */
export class WeatherLayer {
  type: WeatherName | null = null;
  private backdrop: GameObjects.Image;
  private layer: Layer;

  constructor(private scene: Scene) {
    this.backdrop = scene.add.image(0, 0, backdropKey(scene, 'clear')).setOrigin(0).setDepth(DEPTH.backdrop);
    this.layer = new Layer(scene);
  }

  set(type: WeatherName | null, instant = false) {
    if (type === this.type) return;
    this.type = type;
    this.layer.destroy(instant ? 0 : 500);
    this.layer = new Layer(this.scene);

    // Crossfade the whole arena to the new sky and ground.
    const old = this.backdrop;
    this.scene.tweens.killTweensOf(old);
    this.backdrop = this.scene.add.image(0, 0, backdropKey(this.scene, type ?? 'clear')).setOrigin(0).setDepth(DEPTH.backdrop);
    if (instant) old.destroy();
    else {
      this.backdrop.setAlpha(0);
      old.setAlpha(1);
      this.scene.tweens.add({ targets: this.backdrop, alpha: 1, duration: 600, onComplete: () => old.destroy() });
    }
    if (type === 'downpour') this.rain();
    else if (type === 'heatwave') this.sun();
    else if (type === 'frostfall') this.snow();
    else if (type === 'duststorm') this.sand();
    else if (type === 'deepnight') this.night();
    else if (type === 'fog') this.haze();
  }

  private grade(color: number, alpha: number) {
    return this.layer.add(this.scene.add.rectangle(0, 0, W, BAND_Y, color, alpha).setOrigin(0).setDepth(DEPTH.weather));
  }

  private rain() {
    const d = DEPTH.weather;
    this.grade(0x0a1840, 0.22);
    // Two sheets of streaks: thin far ones and heavy near ones.
    this.layer.emit('p-rain', d, { x: { min: 0, max: W + 200 }, y: { min: -90, max: -20 }, speedX: -150, speedY: { min: 640, max: 760 }, rotate: 12, scaleX: 0.7, scaleY: 0.8, alpha: 0.5, lifespan: 800, frequency: 9, quantity: 1, maxAliveParticles: 90 });
    this.layer.emit('p-rain', d, { x: { min: 0, max: W + 200 }, y: { min: -90, max: -20 }, speedX: -230, speedY: { min: 1000, max: 1150 }, rotate: 12, scaleY: 1.5, alpha: 0.9, lifespan: 540, frequency: 9, quantity: 1, maxAliveParticles: 70 });
    this.layer.emit('p-splash', d, { x: { min: 0, max: W }, y: { min: HORIZON + 14, max: BAND_Y - 6 }, scale: { start: 0.2, end: 1.2 }, alpha: { start: 0.9, end: 0 }, lifespan: 380, frequency: 22, maxAliveParticles: 22 });
    if (CALM) return;
    const flash = this.layer.add(this.scene.add.rectangle(0, 0, W, BAND_Y, 0xdcebff, 0).setOrigin(0).setDepth(d), 0);
    this.layer.every(5200, () => this.scene.tweens.add({ targets: flash, fillAlpha: 0.45, duration: 70, yoyo: true, repeat: 1 }));
  }

  private sun() {
    const d = DEPTH.weather;
    const t = this.scene.tweens;
    this.grade(0xff8a1f, 0.13);
    const x = 480;
    const y = 62;
    const rays = this.layer.add(this.scene.add.image(x, y, 'sun-rays').setScale(1.5).setDepth(d).setBlendMode('ADD').setAlpha(0.6));
    t.add({ targets: rays, angle: 360, duration: 40000, repeat: -1 });
    const glow = this.layer.add(this.scene.add.image(x, y, 'p-soft').setScale(2.6).setDepth(d).setTint(0xffd45a).setBlendMode('ADD'));
    t.add({ targets: glow, scale: 3.3, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.layer.add(this.scene.add.circle(x, y, 34, 0xfff6c8).setStrokeStyle(7, 0xffc53d).setDepth(d));
    // Heat shimmer rising off the ground, and drifting embers.
    this.layer.emit('p-shimmer', d, { x: { min: 0, max: W }, y: { min: HORIZON + 10, max: BAND_Y }, speedY: { min: -36, max: -16 }, scaleX: { min: 0.6, max: 1.3 }, alpha: { start: 0.42, end: 0 }, lifespan: 1800, frequency: 70, maxAliveParticles: 24, blendMode: 'ADD' });
    this.layer.emit('p-dot', d, { x: { min: 0, max: W }, y: { min: 250, max: BAND_Y }, speedY: { min: -70, max: -25 }, speedX: { min: -18, max: 18 }, scale: { start: 0.45, end: 0 }, tint: [0xfff2a8, 0xffb347, 0xff7b39], lifespan: 3000, frequency: 80, maxAliveParticles: 34, blendMode: 'ADD' });
  }

  private snow() {
    const d = DEPTH.weather;
    this.grade(0xcfe6ff, 0.1);
    const fall = { x: { min: -40, max: W + 40 }, y: -16 };
    this.layer.emit('p-snow', d, { ...fall, speedY: { min: 55, max: 95 }, speedX: { min: -28, max: 28 }, scale: { min: 0.45, max: 0.9 }, lifespan: 8000, frequency: 75, maxAliveParticles: 100 });
    this.layer.emit('p-flake', d, { ...fall, speedY: { min: 75, max: 130 }, speedX: { min: -55, max: 20 }, rotate: { start: 0, end: 260 }, scale: { min: 0.7, max: 1.35 }, lifespan: 5600, frequency: 110, maxAliveParticles: 50 });
    this.fog(0xffffff, 0.3, 3);
  }

  private sand() {
    const d = DEPTH.weather;
    this.grade(0xb07f30, 0.2);
    const wind = { x: { min: W, max: W + 260 }, y: { min: 0, max: BAND_Y } };
    this.layer.emit('p-sand', d, { ...wind, speedX: { min: -940, max: -620 }, speedY: { min: -40, max: 70 }, scale: { min: 0.5, max: 1.5 }, tint: [0xfff0c0, 0xe3bd72, 0x8a6228], lifespan: 1900, frequency: 11, maxAliveParticles: 140 });
    this.layer.emit('p-dot', d, { ...wind, speedX: { min: -620, max: -380 }, speedY: { min: -90, max: 90 }, scale: { min: 0.15, max: 0.4 }, tint: [0xf6dc9c, 0xa87c38], lifespan: 2800, frequency: 40, maxAliveParticles: 60 });
    this.fog(0xd9b56c, 0.5, 4);
    for (let i = 0; i < 4; i++) {
      const s = this.layer.add(this.scene.add.image(W + 120, 190 + i * 70, 'p-swirl').setDepth(d).setScale(0.8 + i * 0.2).setAlpha(0.85));
      this.scene.tweens.add({ targets: s, x: -200, duration: 2600 + i * 500, delay: i * 650, repeat: -1 });
      this.scene.tweens.add({ targets: s, angle: i % 2 ? 14 : -14, y: s.y - 34, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  private night() {
    const d = DEPTH.weather;
    const t = this.scene.tweens;
    this.grade(0x0c0630, 0.2);
    const glow = this.layer.add(this.scene.add.image(480, 62, 'p-soft').setScale(1.8).setDepth(d).setTint(0x9a86ff).setBlendMode('ADD').setAlpha(0.55));
    t.add({ targets: glow, scale: 2.6, alpha: 0.35, duration: 2600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    // Twinkling stars.
    for (let i = 0; i < 26 * DENSITY; i++) {
      const star = this.layer.add(this.scene.add.image((i * 137) % W, 12 + ((i * 53) % 120), 'p-dot').setDepth(d).setScale(0.18 + (i % 3) * 0.07).setBlendMode('ADD'));
      t.add({ targets: star, scale: 0.05, duration: 500 + (i % 5) * 260, delay: i * 90, yoyo: true, repeat: -1 });
    }
    // Shadows seeping up from the ground, and violet fireflies.
    this.layer.emit('p-soft', d, { x: { min: 0, max: W }, y: { min: HORIZON + 60, max: BAND_Y }, speedY: { min: -34, max: -12 }, scale: { start: 0.9, end: 0.2 }, alpha: { values: [0, 0.6, 0] }, tint: [0x12062e, 0x2a0f52], lifespan: 3600, frequency: 160, maxAliveParticles: 22 });
    this.layer.emit('p-dot', d, { x: { min: 0, max: W }, y: { min: 180, max: BAND_Y }, speedY: { min: -26, max: 14 }, speedX: { min: -30, max: 30 }, scale: { min: 0.15, max: 0.4 }, alpha: { values: [0, 1, 0.2, 1, 0] }, tint: [0xc9a8ff, 0x8f7bff, 0xf0e6ff], lifespan: 3800, frequency: 130, maxAliveParticles: 30, blendMode: 'ADD' });
    if (CALM) return;
    this.layer.every(3800, () => {
      const x = 120 + Math.random() * 600;
      const comet = this.scene.add.rectangle(x, 14 + Math.random() * 40, 60, 2.5, 0xffffff, 0.9).setAngle(22).setDepth(d);
      t.add({ targets: comet, x: x + 190, y: comet.y + 76, alpha: 0, duration: 520, onComplete: () => comet.destroy() });
    });
  }

  private haze() {
    const d = DEPTH.weather;
    const t = this.scene.tweens;
    this.grade(0x9fb2b8, 0.16);
    this.fog(0xe6eeee, 0.5, 5);
    this.fog(0x9fb4ba, 0.4, 3);
    // Low mist crawling over the floor.
    this.layer.emit('p-soft', d, { x: { min: -80, max: W }, y: { min: HORIZON + 20, max: BAND_Y }, speedX: { min: 16, max: 48 }, scaleX: { min: 2, max: 3.6 }, scaleY: { min: 0.5, max: 1 }, alpha: { values: [0, 0.5, 0] }, tint: [0xffffff, 0xcfdede], lifespan: 6000, frequency: 220, maxAliveParticles: 30 });
    // Will-o'-wisps bobbing in the murk.
    const wisps: [number, number, number][] = [[110, 196, 0x8fffd8], [330, 160, 0xb79bff], [660, 176, 0x8fffd8], [850, 232, 0xb79bff], [500, 128, 0xbff4ff]];
    wisps.forEach(([x, y, color], i) => {
      const halo = this.layer.add(this.scene.add.image(x, y, 'p-soft').setScale(0.8).setTint(color).setDepth(d).setBlendMode('ADD').setAlpha(0.8));
      const core = this.layer.add(this.scene.add.image(x, y, 'p-dot').setScale(0.6).setTint(0xffffff).setDepth(d).setBlendMode('ADD'));
      t.add({ targets: [halo, core], y: y - 24, x: x + (i % 2 ? 30 : -30), duration: 2200 + i * 320, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      t.add({ targets: halo, alpha: 0.3, scale: 1.2, duration: 900 + i * 130, yoyo: true, repeat: -1 });
    });
    if (CALM) return;
    // Now and then a pair of eyes opens in the fog.
    this.layer.every(4300, () => {
      const x = 60 + Math.random() * (W - 120);
      const y = 140 + Math.random() * 60;
      for (const dx of [-9, 9]) {
        const eye = this.scene.add.ellipse(x + dx, y, 9, 5, 0xff5a7a, 1).setDepth(d).setAlpha(0);
        t.add({ targets: eye, alpha: 0.9, duration: 420, hold: 700, yoyo: true, onComplete: () => eye.destroy() });
      }
    });
  }

  /** Big soft banks drifting across the field. */
  private fog(color: number, alpha: number, n: number) {
    for (let i = 0; i < n; i++) {
      const f = this.layer.add(this.scene.add.image((i * W) / n, 230 + (i % 2) * 130, 'p-soft').setDepth(DEPTH.weather).setTint(color).setAlpha(alpha).setScale(4.2, 1.2));
      this.scene.tweens.add({ targets: f, x: f.x - 260, duration: 4200 + i * 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }
}

/** Repaints the floor (and the platforms) while a terrain is up. */
export class TerrainLayer {
  type: TerrainName | null = null;
  private layer: Layer;

  constructor(private scene: Scene) {
    this.layer = new Layer(scene);
  }

  set(type: TerrainName | null, instant = false) {
    if (type === this.type) return;
    this.type = type;
    this.layer.destroy(instant ? 0 : 500);
    this.layer = new Layer(this.scene);
    if (!type) return;
    const d = DEPTH.terrain;
    const t = this.scene.tweens;
    const color = TERRAIN_COLOR[type];
    const ground = this.layer.add(this.scene.add.image(0, HORIZON, terrainKey(this.scene, type)).setOrigin(0).setDepth(d), instant ? 0 : 700);
    t.add({ targets: ground, alpha: 0.74, delay: 800, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    if (!instant) {
      // A shockwave sweeps outwards from the middle of the field.
      for (const delay of [0, 180]) {
        const ring = this.scene.add.ellipse(480, 330, 80, 22).setStrokeStyle(8, color).setDepth(DEPTH.weather);
        t.add({ targets: ring, scaleX: 15, scaleY: 9, alpha: 0, delay, duration: 800, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
      }
    }
    const area = { x: { min: 0, max: W }, y: { min: HORIZON + 20, max: BAND_Y } };
    const p = DEPTH.weather;
    if (type === 'grassy') {
      this.layer.emit('p-leaf', p, { ...area, speedY: { min: -46, max: -18 }, speedX: { min: -22, max: 22 }, rotate: { start: 0, end: 320 }, scale: { min: 0.7, max: 1.2 }, alpha: { start: 1, end: 0 }, tint: [0xb6ff5c, 0x3fd13f, 0xfff27a], lifespan: 2600, frequency: 90, maxAliveParticles: 30 });
    } else if (type === 'electric') {
      this.layer.emit('p-bolt', p, { ...area, speedY: { min: -60, max: -10 }, scale: { min: 0.5, max: 1.1 }, rotate: { min: -35, max: 35 }, alpha: { start: 1, end: 0 }, tint: [0xfff35a, 0xffffff], lifespan: 380, frequency: 45, maxAliveParticles: 14 });
      this.layer.emit('p-dot', p, { ...area, speedY: { min: -120, max: -50 }, scale: { start: 0.4, end: 0 }, tint: 0xfff6a0, lifespan: 900, frequency: 60, maxAliveParticles: 18, blendMode: 'ADD' });
    } else if (type === 'misty') {
      this.layer.emit('p-soft', p, { x: { min: -60, max: W }, y: { min: 290, max: BAND_Y }, speedX: { min: 14, max: 42 }, scale: { min: 0.8, max: 1.7 }, alpha: { values: [0, 0.6, 0] }, tint: [0xffd6ee, 0xffffff], lifespan: 5000, frequency: 200, maxAliveParticles: 24 });
    } else {
      this.layer.emit('p-ring', p, { ...area, speedY: { min: -40, max: -15 }, scaleX: { start: 0.2, end: 1.1 }, scaleY: { start: 0.07, end: 0.36 }, alpha: { start: 0.9, end: 0 }, tint: [0xf0a8ff, 0x8fe8ff], lifespan: 2000, frequency: 120, maxAliveParticles: 18 });
    }
  }
}

/** The ovals under the creatures; they take the terrain's colour, else the weather's ground. */
export class Platforms {
  private images: GameObjects.Image[] = [];
  private style: PlatformStyle = 'clear';

  constructor(private scene: Scene) {}

  layout(spots: { x: number; y: number; scale: number }[]) {
    for (const i of this.images) i.destroy();
    this.images = spots.map((s) => this.scene.add.image(s.x, s.y, platformKey(this.scene, this.style)).setOrigin(0.5, 44 / 110).setScale(s.scale).setDepth(DEPTH.platform));
  }

  setStyle(style: PlatformStyle) {
    if (style === this.style) return;
    this.style = style;
    const key = platformKey(this.scene, style);
    for (const i of this.images) i.setTexture(key);
  }
}
