// Persistent weather/terrain state chips and the announcement banner.
import type { GameObjects, Scene } from 'phaser';
import { WEATHER_NAMES, type TerrainName, type WeatherName } from '@arena/shared';
import { H, iconKey, W, type IconName } from './art';
import { DEPTH } from './atmosphere';

const FONT = 'system-ui, sans-serif';

interface Info { title: string; detail: string; color: number }

export const WEATHER_INFO: Record<WeatherName, Info> = {
  downpour: { title: WEATHER_NAMES.downpour, detail: 'Rain: Water moves stronger, Fire weaker', color: 0x2f6fe0 },
  heatwave: { title: WEATHER_NAMES.heatwave, detail: 'Harsh sun: Fire moves stronger, Water weaker', color: 0xe8590c },
  duststorm: { title: WEATHER_NAMES.duststorm, detail: 'Sandstorm: hurts all but Rock, Ground, Steel', color: 0x97712c },
  frostfall: { title: WEATHER_NAMES.frostfall, detail: 'Snow: hurts all but Ice types', color: 0x2b8fc4 },
  deepnight: { title: WEATHER_NAMES.deepnight, detail: 'Moonless: Dark stronger, Fairy weaker, longer sleep', color: 0x3a2a86 },
  fog: { title: WEATHER_NAMES.fog, detail: 'Haze: Ghost stronger, others miss more', color: 0x5f7480 },
};

export const TERRAIN_INFO: Record<TerrainName, Info> = {
  electric: { title: 'Electric Terrain', detail: 'Grounded: Electric stronger, no sleep', color: 0xb38600 },
  grassy: { title: 'Grassy Terrain', detail: 'Grounded: Grass stronger, slowly heals', color: 0x23892c },
  misty: { title: 'Misty Terrain', detail: 'Grounded: no status, Dragon hits halved', color: 0xc4478f },
  psychic: { title: 'Psychic Terrain', detail: 'Grounded: Psychic moves stronger', color: 0x8430c4 },
};

export interface HudState {
  weather: { type: WeatherName; turns?: number } | null;
  terrain: { type: TerrainName; turns?: number } | null;
  /** Rooms, screens, hazards... already formatted. */
  notes: string[];
}

/** Top-right column of chips: always tells which weather and terrain are up, and for how long. */
export class StateChips {
  private box: GameObjects.Container;
  private shown = '';

  constructor(private scene: Scene) {
    this.box = scene.add.container(W - 12, 10).setDepth(DEPTH.chip);
  }

  set(s: HudState) {
    const key = JSON.stringify(s);
    if (key === this.shown) return;
    this.shown = key;
    this.box.removeAll(true);
    let y = 0;
    const big = (icon: IconName, info: Info, turns?: number) => {
      const text = this.scene.add.text(0, 0, info.title.toUpperCase(), { fontFamily: FONT, fontSize: '24px', fontStyle: 'bold', color: '#ffffff', resolution: 2 });
      const count = turns ? this.scene.add.text(0, 0, `${turns}`, { fontFamily: FONT, fontSize: '22px', fontStyle: 'bold', color: '#10132a', resolution: 2 }).setOrigin(0.5) : null;
      const w = 54 + Math.ceil(text.width) + (count ? 46 : 14);
      const g = this.scene.add.graphics();
      g.fillStyle(info.color, 1).fillRoundedRect(-w, y, w, 46, 23);
      g.lineStyle(3, 0xffffff, 0.95).strokeRoundedRect(-w, y, w, 46, 23);
      const img = this.scene.add.image(-w + 29, y + 23, iconKey(this.scene, icon)).setScale(0.85);
      text.setPosition(-w + 54, y + 23).setOrigin(0, 0.5);
      this.box.add([g, img, text]);
      if (count) {
        g.fillStyle(0xffffff, 1).fillCircle(-24, y + 23, 17);
        this.box.add(count.setPosition(-24, y + 23));
      }
      y += 52;
    };
    if (s.weather) big(s.weather.type, WEATHER_INFO[s.weather.type], s.weather.turns);
    if (s.terrain) big(s.terrain.type, TERRAIN_INFO[s.terrain.type], s.terrain.turns);
    for (const note of s.notes) {
      const t = this.scene.add.text(0, y, note, { fontFamily: FONT, fontSize: '17px', color: '#ffffff', backgroundColor: '#10132ad9', padding: { x: 10, y: 4 }, resolution: 2 }).setOrigin(1, 0);
      this.box.add(t);
      y += t.height + 4;
    }
  }
}

interface Announcement { icon: IconName | null; title: string; detail: string; color: number }

/** A short, unmissable strip across the field. Several announcements play one after another. */
export class Banners {
  private queue: Announcement[] = [];
  private current: GameObjects.Container | null = null;
  speed = 1;

  constructor(private scene: Scene) {}

  show(a: Announcement) {
    this.queue.push(a);
    if (!this.current) this.next();
  }

  clear() {
    this.queue = [];
    if (this.current) {
      this.scene.tweens.killTweensOf(this.current);
      this.current.destroy();
      this.current = null;
    }
  }

  private next() {
    const a = this.queue.shift();
    if (!a) return;
    const h = a.icon ? 116 : 72;
    const g = this.scene.add.graphics();
    g.fillStyle(0x0b0e22, 0.55).fillRect(-W / 2, -h / 2 - 8, W, h + 16);
    g.fillStyle(a.color, 0.96).fillRect(-W / 2, -h / 2, W, h);
    g.fillStyle(0xffffff, 0.9).fillRect(-W / 2, -h / 2 + 5, W, 3).fillRect(-W / 2, h / 2 - 8, W, 3);
    const title = this.scene.add.text(0, a.icon ? -18 : 0, a.title.toUpperCase(), { fontFamily: FONT, fontSize: a.icon ? '56px' : '34px', fontStyle: 'bold', color: '#ffffff', stroke: '#10132a', strokeThickness: 6, resolution: 2 }).setOrigin(0.5);
    const parts: GameObjects.GameObject[] = [g, title];
    if (a.icon) {
      parts.push(this.scene.add.text(0, 32, a.detail, { fontFamily: FONT, fontSize: '24px', fontStyle: 'bold', color: '#ffffff', stroke: '#10132a', strokeThickness: 4, resolution: 2 }).setOrigin(0.5));
      const key = iconKey(this.scene, a.icon);
      for (const side of [-1, 1]) parts.push(this.scene.add.image(side * (title.width / 2 + 64), -18, key).setScale(1.7));
    }
    const box = this.scene.add.container(W / 2, H * 0.4, parts).setDepth(DEPTH.banner).setScale(1, 0.1).setAlpha(0);
    this.current = box;
    const done = () => {
      if (this.current !== box) return;
      this.current = null;
      box.destroy();
      this.next();
    };
    const sp = this.speed;
    const hold = (a.icon ? 1250 : 600) / sp;
    this.scene.tweens.add({ targets: box, scaleY: 1, alpha: 1, duration: 180 / sp, ease: 'Back.easeOut' });
    this.scene.tweens.add({ targets: box, alpha: 0, x: W / 2 + 90, delay: 180 / sp + hold, duration: 260 / sp, onComplete: done });
    setTimeout(done, 440 / sp + hold + 800); // never get stuck behind a paused game loop
  }
}
