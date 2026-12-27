import { GameObjects, Scene, Textures } from 'phaser';
import { DEX, MEGAS, WEATHER_NAMES, type BattleEvent, type BattlePayload, type BattleView, type Pos, type SideId, type StatusName, type TypeName } from '@arena/shared';
import { sfx } from '../../sound';
import { speciesColor, spriteUrl, TYPE_COLORS } from '../../sprites';
import { describe, type NameCtx } from '../../text';

export const W = 960;
export const H = 540;
const BAND_Y = 466;

interface SlotDisplay {
  pos: Pos;
  uid: string | null;
  species: string;
  name: string;
  hp: number;
  maxHp: number;
  status: StatusName | null;
  sprite: GameObjects.Image;
  shadow: GameObjects.Ellipse;
  box: GameObjects.Container;
  nameText: GameObjects.Text;
  hpBar: GameObjects.Rectangle;
  hpText: GameObjects.Text;
  statusText: GameObjects.Text;
  boostText: GameObjects.Text;
  typeBox: GameObjects.Container;
  home: { x: number; y: number; scale: number };
}

const STATUS_TAG: Record<StatusName, [string, string]> = {
  burn: ['BRN', '#ee8130'], poison: ['PSN', '#a33ea1'], paralysis: ['PAR', '#d4b000'], sleep: ['SLP', '#8a8fb0'], freeze: ['FRZ', '#5bc0d6'],
};
const WEATHER_TINT: Record<string, number> = { heatwave: 0xff9a3c, downpour: 0x3c6cff, duststorm: 0xc9a25a, frostfall: 0xbfefff };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Renders the battlefield and animates server events. Knows nothing about networking. */
export class BattleScene extends Scene {
  private slots = new Map<string, SlotDisplay>();
  private you: SideId = 0;
  private names: [string, string] = ['', ''];
  private format: 'singles' | 'doubles' = 'singles';
  private message!: GameObjects.Text;
  private weatherText!: GameObjects.Text;
  private fieldText!: GameObjects.Text;
  private weatherOverlay!: GameObjects.Rectangle;
  private teamDots: GameObjects.Container[] = [];
  private failed = new Set<string>();
  private ready!: Promise<void>;
  private markReady!: () => void;
  /** Called with every log line (for the DOM battle log). */
  onLog: (line: string, isTurn?: boolean) => void = () => {};
  speed = 1;

  constructor() {
    super('Battle');
    this.ready = new Promise((r) => (this.markReady = r));
  }

  whenReady() {
    return this.ready;
  }

  preload() {
    // Sprites are loaded on demand (see ensureTextures): preloading all of them took 10+ seconds.
    this.load.on('loaderror', (file: { key: string }) => this.failed.add(file.key));
  }

  /**
   * Loads the sprites a battle needs: every creature in the view (front and back), the species in the events
   * (switch-ins, Mega Evolutions) and the Mega forme of any creature holding its stone. Resolves when done.
   */
  async ensureTextures(view: BattleView, events: BattleEvent[] = []): Promise<void> {
    const ids = new Set<string>();
    for (const side of view.sides) {
      for (const c of side.team) {
        ids.add(c.species);
        if (c.item) for (const m of Object.values(MEGAS)) if (m.base === c.species && m.stone === c.item) ids.add(m.id);
      }
    }
    for (const e of events) if (e.t === 'switch' || e.t === 'mega') ids.add(e.species);
    const keys = [...ids].flatMap((id) => [`${id}-front`, `${id}-back`]);
    const need = keys.filter((k) => !this.textures.exists(k) && !this.failed.has(k));
    if (!need.length) return;
    await new Promise<void>((resolve) => {
      const done = () => need.every((k) => this.textures.exists(k) || this.failed.has(k));
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.load.off('filecomplete', check);
        this.load.off('loaderror', check);
        for (const k of need) if (this.textures.exists(k)) this.textures.get(k).setFilter(Textures.FilterMode.NEAREST);
        resolve();
      };
      const check = () => { if (done()) finish(); };
      this.load.on('filecomplete', check);
      this.load.on('loaderror', check);
      for (const k of need) this.load.image(k, spriteUrl(k.slice(0, k.lastIndexOf('-')), k.endsWith('-back') ? 'back' : 'front'));
      if (!this.load.isLoading()) this.load.start();
      setTimeout(finish, 12000); // never leave the player on a black screen
    });
  }

  create() {
    // Background: sky, horizon and two arenas.
    this.add.rectangle(0, 0, W, H, 0x9fd3ff).setOrigin(0);
    this.add.rectangle(0, 210, W, H - 210, 0x7cc46a).setOrigin(0);
    this.add.rectangle(0, 205, W, 10, 0x5fa34f).setOrigin(0);
    this.add.ellipse(700, 285, 360, 70, 0x6bb35b);
    this.add.ellipse(260, 445, 420, 80, 0x6bb35b);
    this.weatherOverlay = this.add.rectangle(0, 0, W, H, 0xffffff, 0).setOrigin(0).setDepth(5);
    this.add.rectangle(0, BAND_Y, W, H - BAND_Y, 0x1d2033, 0.95).setOrigin(0).setDepth(10);
    this.message = this.add.text(24, BAND_Y + 14, '', { fontFamily: 'system-ui, sans-serif', fontSize: '26px', color: '#ffffff', wordWrap: { width: W - 48 }, resolution: 2 }).setDepth(11);
    this.weatherText = this.add.text(W - 16, 12, '', { fontFamily: 'system-ui, sans-serif', fontSize: '18px', color: '#1d2033', backgroundColor: '#ffffffcc', padding: { x: 8, y: 4 }, resolution: 2 }).setOrigin(1, 0).setDepth(12);
    this.fieldText = this.add.text(W / 2 + 60, 10, '', { fontFamily: 'system-ui, sans-serif', fontSize: '14px', color: '#1d2033', backgroundColor: '#ffffffcc', padding: { x: 8, y: 4 }, align: 'center', wordWrap: { width: 300 }, resolution: 2 }).setOrigin(0.5, 0).setDepth(12).setVisible(false);
    for (const key of this.textures.getTextureKeys()) this.textures.get(key).setFilter(Textures.FilterMode.NEAREST);
    this.markReady();
  }

  // ------------------------------------------------------------------ textures

  private textureFor(species: string, view: 'front' | 'back'): string {
    const key = `${species}-${view}`;
    if (this.textures.exists(key) && !this.failed.has(key)) return key;
    const fb = `fallback-${key}`;
    if (!this.textures.exists(fb)) {
      // Missing art never breaks the game: draw a coloured placeholder.
      const t = this.textures.createCanvas(fb, 96, 96)!;
      const c = t.context;
      c.fillStyle = speciesColor(species);
      c.beginPath();
      c.arc(48, 52, 38, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = 4;
      c.strokeStyle = '#00000066';
      c.stroke();
      c.fillStyle = '#ffffff';
      c.font = 'bold 40px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText((DEX.species[species]?.name ?? species)[0]?.toUpperCase() ?? '?', 48, 54);
      t.refresh();
    }
    return fb;
  }

  // ------------------------------------------------------------------ layout

  private layout(pos: Pos) {
    const mine = pos.side === this.you;
    if (this.format === 'singles') {
      return mine
        ? { x: 260, y: 360, scale: 2.2, box: { x: 580, y: 362 } }
        : { x: 700, y: 190, scale: 2, box: { x: 40, y: 40 } };
    }
    return mine
      ? { x: pos.slot === 0 ? 170 : 370, y: pos.slot === 0 ? 370 : 385, scale: 1.65, box: { x: 610, y: pos.slot === 0 ? 284 : 364 } }
      : { x: pos.slot === 0 ? 610 : 810, y: pos.slot === 0 ? 185 : 200, scale: 1.45, box: { x: 20, y: pos.slot === 0 ? 20 : 100 } };
  }

  private key(pos: Pos) {
    return `${pos.side}-${pos.slot}`;
  }

  private makeSlot(pos: Pos): SlotDisplay {
    const L = this.layout(pos);
    const mine = pos.side === this.you;
    const shadow = this.add.ellipse(L.x, L.y + 44 * L.scale, 70 * L.scale, 16 * L.scale, 0x000000, 0.18);
    const sprite = this.add.image(L.x, L.y, '__DEFAULT').setScale(L.scale).setVisible(false);
    const box = this.add.container(L.box.x, L.box.y).setDepth(6);
    const bg = this.add.rectangle(0, 0, 330, 78, 0xffffff, 0.92).setOrigin(0).setStrokeStyle(3, 0x1d2033);
    const nameText = this.add.text(12, 6, '', { fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: '#1d2033', fontStyle: 'bold', resolution: 2 });
    const statusText = this.add.text(318, 8, '', { fontFamily: 'system-ui, sans-serif', fontSize: '14px', color: '#ffffff', fontStyle: 'bold', padding: { x: 5, y: 2 }, resolution: 2 }).setOrigin(1, 0);
    this.add.existing(statusText);
    const hpBack = this.add.rectangle(12, 38, 230, 12, 0x3a3f5c).setOrigin(0);
    const hpBar = this.add.rectangle(12, 38, 230, 12, 0x5fd68a).setOrigin(0);
    const hpText = this.add.text(250, 32, '', { fontFamily: 'system-ui, sans-serif', fontSize: '16px', color: '#1d2033', resolution: 2 });
    const typeBox = this.add.container(12, 55);
    const boostText = this.add.text(160, 55, '', { fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#4a4f74', resolution: 2 });
    box.add([bg, nameText, statusText, hpBack, hpBar, hpText, typeBox, boostText]);
    box.setVisible(false);
    if (!mine) hpText.setVisible(true);
    return { pos, uid: null, species: '', name: '', hp: 0, maxHp: 1, status: null, sprite, shadow, box, nameText, hpBar, hpText, statusText, boostText, typeBox, home: { x: L.x, y: L.y, scale: L.scale } };
  }

  private slot(pos: Pos): SlotDisplay {
    const k = this.key(pos);
    let s = this.slots.get(k);
    if (!s) {
      s = this.makeSlot(pos);
      this.slots.set(k, s);
    }
    return s;
  }

  nameAt = (pos: Pos) => this.slots.get(this.key(pos))?.name || 'creature';

  private ctx(): NameCtx {
    return { you: this.you, names: this.names, nameAt: this.nameAt };
  }

  // ------------------------------------------------------------------ state sync

  /** Draws the field exactly as in a view (no animation). */
  show(p: BattlePayload) {
    const reset = this.you !== p.you || this.format !== p.format || this.names.join() !== p.names.join();
    if (reset) {
      for (const s of this.slots.values()) {
        s.sprite.destroy();
        s.shadow.destroy();
        s.box.destroy();
      }
      this.slots.clear();
    }
    this.you = p.you;
    this.names = p.names;
    this.format = p.format;
    this.sync(p.view);
  }

  /**
   * Battle start: put both leads on the field immediately (no send-out animation) and log the opening lines.
   * Later switches during the battle are still animated.
   */
  showStart(p: BattlePayload) {
    this.show(p);
    const ctx = this.ctx();
    for (const e of p.events) for (const line of describe(e, ctx)) this.onLog(line);
    this.onLog(`Turn ${p.view.turn}`, true);
    this.message.setText(`${p.names[0]} vs ${p.names[1]}`);
    // Abilities that trigger on entry still get their popup.
    for (const e of p.events) {
      if (e.t === 'ability') this.popup(e.pos, 'ability', e.name);
      else if (e.t === 'item') this.itemPopup(e);
    }
  }

  sync(view: BattleView) {
    for (const side of view.sides) {
      for (let slot = 0; slot < (this.format === 'doubles' ? 2 : 1); slot++) {
        const pos = { side: side.id, slot };
        const s = this.slot(pos);
        const idx = side.active[slot];
        const c = idx === null ? undefined : side.team.find((x) => x.teamIndex === idx);
        if (!c || c.fainted) {
          s.uid = null;
          s.sprite.setVisible(false);
          s.shadow.setVisible(false);
          s.box.setVisible(false);
          continue;
        }
        this.setCreature(s, c.uid, c.species, c.name, c.hp, c.maxHp, c.status, c.types);
        const b = Object.entries(c.boosts).filter(([, v]) => v !== 0).map(([k, v]) => `${k === 'accuracy' ? 'Acc' : k === 'evasion' ? 'Eva' : k[0].toUpperCase() + k.slice(1)} ${v > 0 ? '+' : ''}${v}`);
        s.boostText.setText(b.join('  '));
      }
    }
    this.setWeather(view.weather?.type ?? null, view.weather?.turns);
    this.setField(view);
    this.drawTeamDots(view);
  }

  private setCreature(s: SlotDisplay, uid: string, species: string, name: string, hp: number, maxHp: number, status: StatusName | null, types: readonly TypeName[]) {
    const mine = s.pos.side === this.you;
    s.uid = uid;
    s.species = species;
    s.name = name;
    s.sprite.setTexture(this.textureFor(species, mine ? 'back' : 'front')).setVisible(true).setAlpha(1);
    s.sprite.setPosition(s.home.x, s.home.y).setScale(s.home.scale);
    s.shadow.setVisible(true);
    s.box.setVisible(true).setAlpha(1);
    s.nameText.setText(`${name}  Lv50`);
    this.setHp(s, hp, maxHp);
    this.setStatus(s, status);
    s.boostText.setText('');
    this.setTypes(s, types);
  }

  /** Type badges under the name, e.g. FIRE / FLYING. */
  private setTypes(s: SlotDisplay, types: readonly TypeName[]) {
    s.typeBox.removeAll(true);
    let x = 0;
    for (const t of types) {
      const pill = this.add.text(x, 0, t.toUpperCase(), {
        fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#ffffff', fontStyle: 'bold',
        backgroundColor: TYPE_COLORS[t], padding: { x: 6, y: 2 }, resolution: 2,
      }).setShadow(0, 1, '#000000', 2, false, true);
      s.typeBox.add(pill);
      x += pill.width + 5;
    }
  }

  private setHp(s: SlotDisplay, hp: number, maxHp: number) {
    s.hp = hp;
    s.maxHp = maxHp;
    const f = Math.max(0, Math.min(1, hp / maxHp));
    s.hpBar.width = 230 * f;
    s.hpBar.fillColor = f > 0.5 ? 0x5fd68a : f > 0.2 ? 0xf2c14e : 0xff6b6b;
    s.hpText.setText(`${hp}/${maxHp}`);
  }

  private setStatus(s: SlotDisplay, st: StatusName | null) {
    s.status = st;
    if (!st) {
      s.statusText.setText('').setBackgroundColor('transparent');
      return;
    }
    const [tag, color] = STATUS_TAG[st];
    s.statusText.setText(tag).setBackgroundColor(color);
  }

  /** Terrain, rooms, screens and hazards, as a small label at the top of the field. */
  private setField(view: BattleView) {
    const lines: string[] = [...view.field.global];
    const mine = view.field.sides[this.you];
    const theirs = view.field.sides[this.you === 0 ? 1 : 0];
    if (mine.length) lines.push(`You: ${mine.join(', ')}`);
    if (theirs.length) lines.push(`Foe: ${theirs.join(', ')}`);
    this.fieldText.setText(lines.join('\n')).setVisible(lines.length > 0);
  }

  private setWeather(w: string | null, turns?: number) {
    this.weatherText.setText(w ? `${WEATHER_NAMES[w]}${turns ? ` (${turns})` : ''}` : '').setVisible(!!w);
    this.weatherOverlay.fillColor = w ? WEATHER_TINT[w] ?? 0xffffff : 0xffffff;
    this.weatherOverlay.fillAlpha = w ? 0.16 : 0;
  }

  private drawTeamDots(view: BattleView) {
    for (const d of this.teamDots) d.destroy();
    this.teamDots = [];
    for (const side of view.sides) {
      const mine = side.id === this.you;
      const x0 = mine ? W - 16 - 6 * 22 : W - 16 - 6 * 22;
      const y = mine ? BAND_Y - 18 : 52;
      const cont = this.add.container(x0, y).setDepth(7);
      const seen = side.team;
      for (let i = 0; i < side.teamSize; i++) {
        const c = mine ? side.team[i] : seen[i];
        const color = !c ? 0xffffff : c.fainted ? 0x666a80 : c.status ? 0xf2c14e : 0xff5a5a;
        const dot = this.add.circle(i * 22 + 9, 0, 8, color).setStrokeStyle(2, 0x1d2033);
        if (!c) dot.setFillStyle(0xffffff, 0.6);
        cont.add(dot);
      }
      this.teamDots.push(cont);
    }
  }

  // ------------------------------------------------------------------ animation

  private get instant() {
    return document.hidden || this.speed <= 0;
  }

  private tween(cfg: Phaser.Types.Tweens.TweenBuilderConfig, ms: number): Promise<void> {
    if (this.instant) {
      const targets = Array.isArray(cfg.targets) ? cfg.targets : [cfg.targets];
      for (const t of targets) {
        for (const [k, v] of Object.entries(cfg)) {
          if (['targets', 'duration', 'yoyo', 'ease', 'repeat', 'onComplete'].includes(k)) continue;
          if (!cfg.yoyo && typeof v === 'number') (t as Record<string, number>)[k] = v;
        }
      }
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      this.tweens.add({ ...cfg, duration: ms / this.speed, onComplete: finish });
      setTimeout(finish, ms / this.speed + 400); // never hang
    });
  }

  // ------------------------------------------------------------------ action popups

  /** Popups currently showing per slot, so several in a row stack instead of overlapping. */
  private popupCount = new Map<string, number>();

  /**
   * A small animated banner above a creature: "ABILITY" when an ability triggers, "ITEM USED" or
   * "ITEM CONSUMED" for held items. Purely visual and non-blocking.
   */
  private popup(pos: Pos, kind: 'ability' | 'item' | 'consumed', title: string) {
    if (this.instant) return;
    const s = this.slot(pos);
    const style = {
      ability: { color: 0x6b4de6, tag: 'ABILITY', icon: 'A' },
      item: { color: 0x1f9d6b, tag: 'ITEM', icon: 'I' },
      consumed: { color: 0xd9531e, tag: 'ITEM CONSUMED', icon: 'I' },
    }[kind];
    const key = this.key(pos);
    const stack = this.popupCount.get(key) ?? 0;
    this.popupCount.set(key, stack + 1);

    const font = 'system-ui, sans-serif';
    const tag = this.add.text(0, 0, style.tag, { fontFamily: font, fontSize: '11px', color: '#ffffffcc', fontStyle: 'bold', resolution: 2 });
    const name = this.add.text(0, 0, title, { fontFamily: font, fontSize: '20px', color: '#ffffff', fontStyle: 'bold', resolution: 2 });
    const w = Math.ceil(Math.max(tag.width, name.width)) + 64;
    const h = 46;
    const g = this.add.graphics();
    g.fillStyle(0x10132a, 0.92).fillRoundedRect(0, 0, w, h, 12);
    g.fillStyle(style.color, 1).fillRoundedRect(0, 0, 44, h, { tl: 12, bl: 12, tr: 0, br: 0 });
    g.lineStyle(2, 0xffffff, 0.85).strokeRoundedRect(0, 0, w, h, 12);
    const icon = this.add.text(22, h / 2, style.icon, { fontFamily: font, fontSize: '24px', color: '#ffffff', fontStyle: 'bold', resolution: 2 }).setOrigin(0.5);
    tag.setPosition(54, 6);
    name.setPosition(54, 19);

    const x = Math.min(W - w - 8, Math.max(8, s.home.x - w / 2));
    const baseY = Math.max(8, s.home.y - 96 * s.home.scale * 0.6 - h - 6 - stack * (h + 6));
    const box = this.add.container(x, baseY + 16, [g, icon, tag, name]).setDepth(30).setAlpha(0).setScale(0.7);
    box.setSize(w, h);

    const done = () => {
      box.destroy();
      this.popupCount.set(key, Math.max(0, (this.popupCount.get(key) ?? 1) - 1));
    };
    const sp = this.speed;
    this.tweens.add({
      targets: box, alpha: 1, scale: 1, y: baseY, duration: 220 / sp, ease: 'Back.easeOut',
      onComplete: () => {
        this.tweens.add({
          targets: box, delay: 1000 / sp, alpha: 0, y: baseY - 18, duration: 350 / sp, ease: 'Sine.easeIn', onComplete: done,
        });
      },
    });
    setTimeout(() => box.active && done(), 3500 / sp + 500); // safety net
  }

  private itemPopup(e: Extract<BattleEvent, { t: 'item' }>) {
    const name = DEX.items[e.item]?.name ?? e.name;
    this.popup(e.pos, e.effect === 'heal' || e.effect === 'recoil' ? 'item' : 'consumed', name);
  }

  private async say(line: string) {
    this.message.setText(line);
    this.onLog(line);
    if (!this.instant) await sleep(750 / this.speed);
  }

  /** Plays events in order, then snaps to the final view. */
  async play(events: BattleEvent[], finalView: BattleView) {
    await this.ensureTextures(finalView, events);
    for (const e of events) {
      try {
        await this.animate(e);
      } catch (err) {
        console.warn('animation error', err);
      }
    }
    this.sync(finalView);
  }

  private async animate(e: BattleEvent) {
    const ctx = this.ctx();
    const lines = describe(e, ctx);
    switch (e.t) {
      case 'turn':
        this.onLog(`Turn ${e.turn}`, true);
        return;
      case 'switch': {
        const s = this.slot(e.pos);
        if (s.uid && s.sprite.visible) {
          await this.tween({ targets: s.sprite, alpha: 0, scale: s.home.scale * 0.6 }, 250);
        }
        this.setCreature(s, e.uid, e.species, e.name, e.hp, e.maxHp, e.status, DEX.species[e.species]?.types ?? []);
        s.sprite.setAlpha(0).setScale(s.home.scale * 0.6);
        sfx.click();
        await this.tween({ targets: s.sprite, alpha: 1, scale: s.home.scale }, 300);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'ability':
        this.popup(e.pos, 'ability', e.name);
        break;
      case 'item':
        this.itemPopup(e);
        break;
      case 'mega': {
        const s = this.slot(e.pos);
        sfx.boost();
        await this.tween({ targets: s.sprite, alpha: 0.2, yoyo: true, repeat: 2 }, 120);
        if (s.uid) this.setCreature(s, s.uid, e.species, e.name, s.hp, s.maxHp, s.status, MEGAS[e.species]?.types ?? DEX.species[e.species]?.types ?? []);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'move': {
        for (const l of lines) await this.say(l);
        const s = this.slot(e.pos);
        const dx = e.pos.side === this.you ? 30 : -30;
        await this.tween({ targets: s.sprite, x: s.home.x + dx, yoyo: true, ease: 'Quad.easeOut' }, 160);
        s.sprite.x = s.home.x;
        return;
      }
      case 'damage': {
        const s = this.slot(e.target);
        if (e.source === 'move') {
          const eff = e.effectiveness ?? 1;
          (eff > 1 ? sfx.superHit : eff < 1 ? sfx.weakHit : sfx.hit)();
          await this.tween({ targets: s.sprite, alpha: 0.2, yoyo: true, repeat: 1 }, 90);
          s.sprite.setAlpha(1);
        }
        await this.tweenHp(s, e.hp, e.maxHp);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'heal': {
        const s = this.slot(e.target);
        sfx.heal();
        await this.tweenHp(s, e.hp, e.maxHp);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'status': {
        this.setStatus(this.slot(e.target), e.status);
        sfx.status();
        break;
      }
      case 'cure':
        this.setStatus(this.slot(e.target), null);
        break;
      case 'boost':
        (e.amount >= 0 ? sfx.boost : sfx.drop)();
        break;
      case 'weather':
        this.setWeather(e.weather);
        break;
      case 'faint': {
        const s = this.slot(e.pos);
        sfx.faint();
        for (const l of lines) await this.say(l);
        await this.tween({ targets: s.sprite, y: s.home.y + 60, alpha: 0 }, 400);
        s.sprite.setVisible(false);
        s.shadow.setVisible(false);
        s.box.setVisible(false);
        s.uid = null;
        return;
      }
      case 'end':
        (e.winner === this.you ? sfx.win : sfx.lose)();
        break;
    }
    for (const l of lines) await this.say(l);
  }

  private async tweenHp(s: SlotDisplay, hp: number, maxHp: number) {
    const from = { v: s.hp };
    if (this.instant) {
      this.setHp(s, hp, maxHp);
      return;
    }
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.setHp(s, hp, maxHp);
        resolve();
      };
      this.tweens.add({
        targets: from, v: hp, duration: 450 / this.speed,
        onUpdate: () => this.setHp(s, Math.round(from.v), maxHp),
        onComplete: finish,
      });
      setTimeout(finish, 450 / this.speed + 400);
    });
  }

  setMessage(text: string) {
    this.message?.setText(text);
  }
}
