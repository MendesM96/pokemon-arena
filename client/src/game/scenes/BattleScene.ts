import { GameObjects, Scene, Textures, TintModes } from 'phaser';
import { FULL_DEX, FULL_DEX as DEX, MEGAS, genderSpriteOf, type BattleEvent, type BattlePayload, type BattleView, type Gender, type Pos, type SideId, type StatusName, type TerrainName, type TypeName, type WeatherName } from '@arena/shared';
import { ambience, cutSfx, sfx, setBattleMusic, setLowHp, stopBattleLoops } from '../../sound';
import { speciesColor, spriteUrl, TYPE_COLORS } from '../../sprites';
import { describe, type NameCtx } from '../../text';
import { BAND_Y, H, makeParticleTextures, W } from '../art';
import { DEPTH, Platforms, TerrainLayer, WeatherLayer } from '../atmosphere';
import { aura, burst, floatText, impact, projectile, statShift, statusPuff, typeColor, type Point } from '../fx';
import { hasMoveFx, playMoveFx, STOMPS } from '../moveFx';
import { Banners, StateChips, TERRAIN_INFO, WEATHER_INFO, type HudState } from '../hud';

export { H, W };

const FONT = 'system-ui, sans-serif';
const HP_W = 220;

interface SlotDisplay {
  pos: Pos;
  uid: string | null;
  species: string;
  name: string;
  gender: Gender | undefined;
  hp: number;
  maxHp: number;
  status: StatusName | null;
  sprite: GameObjects.Image;
  shadow: GameObjects.Ellipse;
  box: GameObjects.Container;
  nameText: GameObjects.Text;
  /** Tiny ♂/♀ chip beside the name (officially public); empty for genderless creatures. */
  genderText: GameObjects.Text;
  hpBar: GameObjects.Rectangle;
  /** Trails behind the real bar so the size of a hit is visible. */
  hpGhost: GameObjects.Rectangle;
  hpText: GameObjects.Text;
  statusText: GameObjects.Text;
  boostText: GameObjects.Text;
  typeBox: GameObjects.Container;
  home: { x: number; y: number; scale: number };
  /** The charge visual currently painted on this slot (from the view's `charging` field). */
  charge: ChargeApplied | null;
  /** Pulsing gathering aura for charge moves without a semi-invulnerability state. */
  chargeGlow: GameObjects.Container | null;
  /** Slow ambient motes while hiding underground / underwater or gathering light. */
  chargeTimer: Phaser.Time.TimerEvent | null;
  /** Remaining confusion turns (mirror of the view's `confusedTurns`); 0 = not confused. */
  confusedTurns: number;
  /** Confusion tag inside the info box, in the status-chip row (visible while confused). */
  confusionChip: GameObjects.Text | null;
  /** Transient dizzy swirl above the head while the act-turn wobble plays (null when idle). */
  confuseFx: GameObjects.Container | null;
}

type ChargeKind = 'air' | 'ground' | 'water' | 'ghost' | 'glow';
interface ChargeApplied {
  move: string;
  kind: ChargeKind;
}

const STATUS_TAG: Record<StatusName, [string, string]> = {
  burn: ['BRN', '#ee8130'], poison: ['PSN', '#a33ea1'], paralysis: ['PAR', '#d4b000'], sleep: ['SLP', '#8a8fb0'], freeze: ['FRZ', '#2b9fc0'],
};
const CLEARED_COLOR = 0x4a5075;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Renders the battlefield and animates server events. Knows nothing about networking. */
export class BattleScene extends Scene {
  private slots = new Map<string, SlotDisplay>();
  private you: SideId = 0;
  private names: [string, string] = ['', ''];
  private format: 'singles' | 'doubles' = 'singles';
  private message!: GameObjects.Text;
  private weather!: WeatherLayer;
  private terrain!: TerrainLayer;
  private platforms!: Platforms;
  private chips!: StateChips;
  private banners!: Banners;
  private hud: HudState = { weather: null, terrain: null, notes: [] };
  private teamDots: GameObjects.Container[] = [];
  /** Type of the move being resolved, so its hits are coloured to match. */
  private moveType: TypeName = 'Normal';
  private moveCategory: 'physical' | 'special' | 'status' = 'physical';
  private failed = new Set<string>();
  private ready!: Promise<void>;
  private markReady!: () => void;
  /** Bumped every time the field is wiped for a battle boundary (leave, a new battle's start):
   *  a play() that began under an older generation belongs to the previous battle — it must stop
   *  touching the field (slots, floats, the closing sync) instead of bleeding it into the next one. */
  private fieldGen = 0;
  /** Which battle the field currently renders (the payload's battleId, stamped by show/showStart).
   *  A late/orphaned play() from the PREVIOUS battle must not repaint this one — even a same-opponent
   *  rematch, where names/format/you are identical but the battle is not. */
  private fieldTag = '';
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
        // The gender's sprite: the forme for stat-split species, the female variant asset for
        // cosmetic-gender species (identical otherwise).
        ids.add(genderSpriteOf(c.species, c.gender));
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
    makeParticleTextures(this);
    this.weather = new WeatherLayer(this);
    this.terrain = new TerrainLayer(this);
    this.platforms = new Platforms(this);
    this.chips = new StateChips(this);
    this.banners = new Banners(this);
    // Message band.
    const band = this.add.graphics().setDepth(DEPTH.band);
    band.fillStyle(0x10132a, 0.97).fillRect(0, BAND_Y, W, H - BAND_Y);
    band.fillStyle(0xffb347, 1).fillRect(0, BAND_Y, W, 3);
    this.message = this.add.text(24, (BAND_Y + H) / 2 + 1, '', { fontFamily: FONT, fontSize: '27px', fontStyle: 'bold', color: '#ffffff', wordWrap: { width: W - 48 }, resolution: 2 }).setOrigin(0, 0.5).setDepth(DEPTH.band + 1);
    this.time.addEvent({
      delay: 700, loop: true,
      callback: () => {
        for (const s of this.slots.values()) if (s.status && s.sprite.visible && !document.hidden) statusPuff(this, s.sprite, s.status);
      },
    });
    this.markReady();
  }

  /** Gentle breathing: moves the drawn origin only, so it never fights the movement tweens. */
  update(time: number) {
    for (const s of this.slots.values()) {
      if (s.sprite.visible) s.sprite.displayOriginY = s.sprite.height / 2 + Math.sin(time / 430 + s.pos.side * 2 + s.pos.slot) * (s.status === 'sleep' ? 0.6 : 1.4);
    }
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
      c.fillText((FULL_DEX.species[species]?.name ?? species)[0]?.toUpperCase() ?? '?', 48, 54);
      t.refresh();
    }
    return fb;
  }

  // ------------------------------------------------------------------ layout

  private layout(pos: Pos) {
    const mine = pos.side === this.you;
    if (this.format === 'singles') {
      return mine
        ? { x: 260, y: 360, scale: 2.2, plat: 0.92, box: { x: 590, y: 368 } }
        : { x: 690, y: 190, scale: 2, plat: 0.82, box: { x: 30, y: 28 } };
    }
    return mine
      ? { x: pos.slot === 0 ? 170 : 375, y: pos.slot === 0 ? 370 : 385, scale: 1.65, plat: 0.52, box: { x: 608, y: pos.slot === 0 ? 292 : 378 } }
      : { x: pos.slot === 0 ? 590 : 800, y: pos.slot === 0 ? 185 : 200, scale: 1.45, plat: 0.47, box: { x: 16, y: pos.slot === 0 ? 14 : 100 } };
  }

  private key(pos: Pos) {
    return `${pos.side}-${pos.slot}`;
  }

  private makeSlot(pos: Pos): SlotDisplay {
    const L = this.layout(pos);
    const mine = pos.side === this.you;
    const shadow = this.add.ellipse(L.x, L.y + 38 * L.scale, 66 * L.scale, 15 * L.scale, 0x000000, 0.28).setDepth(DEPTH.shadow).setVisible(false);
    const sprite = this.add.image(L.x, L.y, '__DEFAULT').setScale(L.scale).setDepth(DEPTH.sprite).setVisible(false);
    const box = this.add.container(L.box.x, L.box.y).setDepth(DEPTH.hud);
    const bg = this.add.graphics();
    bg.fillStyle(0x10132a, 0.9).fillRoundedRect(0, 0, 340, 80, 14);
    bg.fillStyle(mine ? 0x4fb3ff : 0xff6b6b, 1).fillRoundedRect(0, 0, 8, 80, { tl: 14, bl: 14, tr: 0, br: 0 });
    bg.lineStyle(2, 0xffffff, 0.35).strokeRoundedRect(0, 0, 340, 80, 14);
    const nameText = this.add.text(18, 4, '', { fontFamily: FONT, fontSize: '23px', color: '#ffffff', fontStyle: 'bold', resolution: 2 });
    const genderText = this.add.text(18, 8, '', { fontFamily: FONT, fontSize: '17px', color: '#8fd0ff', fontStyle: 'bold', resolution: 2 }).setVisible(false);
    const statusText = this.add.text(328, 8, '', { fontFamily: FONT, fontSize: '16px', color: '#ffffff', fontStyle: 'bold', padding: { x: 6, y: 1 }, resolution: 2 }).setOrigin(1, 0);
    const hpBack = this.add.rectangle(18, 36, HP_W, 14, 0x343a5e).setOrigin(0).setStrokeStyle(2, 0x000000, 0.5);
    const hpGhost = this.add.rectangle(18, 36, HP_W, 14, 0xffffff, 0.85).setOrigin(0);
    const hpBar = this.add.rectangle(18, 36, HP_W, 14, 0x5fd68a).setOrigin(0);
    const hpText = this.add.text(331, 43, '', { fontFamily: FONT, fontSize: '18px', fontStyle: 'bold', color: '#ffffff', resolution: 2 }).setOrigin(1, 0.5);
    const typeBox = this.add.container(18, 57);
    const boostText = this.add.text(330, 58, '', { fontFamily: FONT, fontSize: '13px', fontStyle: 'bold', color: '#ffd58a', resolution: 2 }).setOrigin(1, 0);
    box.add([bg, nameText, genderText, statusText, hpBack, hpGhost, hpBar, hpText, typeBox, boostText]);
    box.setVisible(false);
    return { pos, uid: null, species: '', name: '', gender: undefined, hp: 0, maxHp: 1, status: null, sprite, shadow, box, nameText, genderText, hpBar, hpGhost, hpText, statusText, boostText, typeBox, home: { x: L.x, y: L.y, scale: L.scale }, charge: null, chargeGlow: null, chargeTimer: null, confusedTurns: 0, confusionChip: null, confuseFx: null };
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
    this.fieldTag = p.battleId; // the field now belongs to THIS battle: stale plays must not repaint it
    const reset = this.you !== p.you || this.format !== p.format || this.names.join() !== p.names.join();
    if (reset) {
      for (const s of this.slots.values()) {
        this.destroyChip(s);
        this.stopConfuseFx(s);
        s.sprite.destroy();
        s.shadow.destroy();
        s.box.destroy();
      }
      this.slots.clear();
    }
    this.you = p.you;
    this.names = p.names;
    this.format = p.format;
    const spots: { x: number; y: number; scale: number }[] = [];
    for (const side of [0, 1] as SideId[]) {
      for (let slot = 0; slot < (this.format === 'doubles' ? 2 : 1); slot++) {
        const L = this.layout({ side, slot });
        spots.push({ x: L.x, y: L.y + 38 * L.scale, scale: L.plat });
      }
    }
    this.platforms.layout(spots);
    this.sync(p.view);
  }

  /** Drops weather, terrain and banners (leaving a battle, or before a new one). */
  clearField() {
    this.fieldGen++; // anything still animating belongs to the old battle: play() drops it
    this.tweens.killAll(); // cosmetic tweens must not touch slots that a reset is about to destroy
    for (const s of this.slots.values()) {
      this.stopChargeFx(s);
      s.charge = null;
      this.stopConfuseFx(s);
      this.destroyChip(s);
    }
    this.banners.clear();
    this.popupCount.clear(); // toast stack counts do not outlive the battle
    this.abilityToastLive.clear(); // nor do ability-toast cooldown keys
    this.weather.set(null, true);
    this.terrain.set(null, true);
    this.platforms.setStyle('clear');
    this.hud = { weather: null, terrain: null, notes: [] };
    this.chips.set(this.hud);
    stopBattleLoops(); // ambience, low-HP heartbeat and the music bed all stop with the battle
  }

  /**
   * Battle start: put both leads on the field immediately (no send-out animation) and log the opening lines.
   * Later switches during the battle are still animated.
   */
  showStart(p: BattlePayload) {
    this.clearField();
    this.show(p);
    // Arena sting + the quiet music bed; weather/terrain ambience came from show→sync.
    sfx.battleStart();
    setBattleMusic(true);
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
          this.stopChargeFx(s);
          s.charge = null;
          s.sprite.setVisible(false);
          s.shadow.setVisible(false);
          s.box.setVisible(false);
          continue;
        }
        this.setCreature(s, c.uid, c.species, c.name, c.hp, c.maxHp, c.status, c.types, c.gender);
        const b = Object.entries(c.boosts).filter(([, v]) => v !== 0).map(([k, v]) => `${k === 'accuracy' ? 'Acc' : k === 'evasion' ? 'Eva' : k[0].toUpperCase() + k.slice(1)} ${v > 0 ? '+' : ''}${v}`);
        // Arcana: the owed debt and the shell coming next, public for both sides.
        if (c.debt) b.push(`Debt ${c.debt.amount}`);
        if (c.shell) b.push(`Next: ${c.shell.next}`);
        s.boostText.setText(b.join(' '));
        // The confusion chip mirrors the view's public confusedTurns (both sides; the view is
        // per-turn, so the chip reflects the remaining state and clears on snap-out/switch).
        this.setConfusion(s, c.confusedTurns ?? 0);
        // The view diff drives the charge pose: applying it restores the sprite whenever anything
        // cleared `charging` mid-turn (flinch, sleep, faint, switch, Gravity...).
        if (c.charging) void this.applyCharge(s, c.charging.move);
        else if (s.charge) void this.clearCharge(s, true);
      }
    }
    // Terrain and the other conditions first, so the chips are complete when the weather is applied.
    const mine = view.field.sides[this.you];
    const theirs = view.field.sides[this.you === 0 ? 1 : 0];
    this.hud.notes = view.field.global.filter((l) => !/ Terrain \(/.test(l));
    if (mine.length) this.hud.notes.push(`You: ${mine.join(', ')}`);
    if (theirs.length) this.hud.notes.push(`Foe: ${theirs.join(', ')}`);
    this.setWeather(view.weather?.type ?? null, view.weather?.turns);
    // A server that predates `view.terrain` sends nothing: keep what the events said.
    if (view.terrain !== undefined) this.setTerrain(view.terrain?.type ?? null, view.terrain?.turns);
    this.drawTeamDots(view);
    this.updateTension(view);
  }

  /** Low-HP heartbeat under 25%: lowest fraction among MY standing active creatures. */
  private updateTension(view: BattleView) {
    let worst = 1;
    for (const side of view.sides) {
      if (side.id !== this.you) continue;
      for (const idx of side.active) {
        const c = idx === null ? undefined : side.team.find((x) => x.teamIndex === idx);
        if (c && !c.fainted) worst = Math.min(worst, c.hp / c.maxHp);
      }
    }
    setLowHp(worst > 0 && worst < 0.25);
  }

  private setCreature(s: SlotDisplay, uid: string, species: string, name: string, hp: number, maxHp: number, status: StatusName | null, types: readonly TypeName[], gender?: Gender) {
    const mine = s.pos.side === this.you;
    if (s.uid && s.uid !== uid) {
      // A different creature took the slot: its charge pose (if any) goes with it.
      this.stopChargeFx(s);
      s.charge = null;
      // ...and so does any confusion (a re-entered creature is fresh — official behavior).
      this.stopConfuseFx(s);
      this.destroyChip(s);
      // ...and its popup stack: toasts belong to the creature, not the slot. In-flight toast
      // boxes still fade themselves out (their done() decrements at most to 0).
      this.popupCount.delete(this.key(s.pos));
      s.shadow.setScale(1).setAlpha(1);
    }
    s.uid = uid;
    s.species = species;
    s.name = name;
    s.gender = gender;
    // The gender's forme/variant sprite: stat-forme species swap sprites with the gender
    // (Basculegion), cosmetic-gender species show the female asset (Frillish, Unfezant...).
    s.sprite.setTexture(this.textureFor(genderSpriteOf(species, gender), mine ? 'back' : 'front')).setVisible(true).setAlpha(1);
    s.sprite.clearTint().setTintMode(TintModes.MULTIPLY);
    s.sprite.setPosition(s.home.x, s.home.y).setScale(s.home.scale);
    s.shadow.setVisible(true);
    s.box.setVisible(true).setAlpha(1);
    s.nameText.setText(`${name}  Lv50`);
    // Tiny ♂/♀ chip beside the name, colored blue/pink; hidden for genderless creatures.
    s.genderText.setText(gender ? (gender === 'F' ? '♀' : '♂') : '');
    s.genderText.setColor(gender === 'F' ? '#ff9ad5' : '#8fd0ff').setVisible(!!gender);
    s.genderText.setPosition(18 + s.nameText.width + 6, 8);
    this.setHp(s, hp, maxHp);
    s.hpGhost.width = s.hpBar.width;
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
        fontFamily: FONT, fontSize: '13px', color: '#ffffff', fontStyle: 'bold',
        backgroundColor: TYPE_COLORS[t], padding: { x: 6, y: 1 }, resolution: 2,
      }).setShadow(0, 1, '#000000', 2, false, true);
      s.typeBox.add(pill);
      x += pill.width + 5;
    }
  }

  private setHp(s: SlotDisplay, hp: number, maxHp: number) {
    // A stale animation (its slot was destroyed by a reset, e.g. the next gauntlet battle starting)
    // must not touch destroyed game objects or textures that are already gone.
    if (!s.hpText?.active || !s.hpText.frame?.source?.image) return;
    s.hp = hp;
    s.maxHp = maxHp;
    const f = Math.max(0, Math.min(1, hp / maxHp));
    s.hpBar.width = HP_W * f;
    s.hpBar.fillColor = f > 0.5 ? 0x5fd68a : f > 0.2 ? 0xf2c14e : 0xff6b6b;
    s.hpText.setText(`${hp}/${maxHp}`);
  }

  private setStatus(s: SlotDisplay, st: StatusName | null) {
    s.status = st;
    if (!st) {
      s.statusText.setText('').setBackgroundColor('transparent');
      this.layoutTags(s); // the confusion tag slides into the freed status slot
      return;
    }
    const [tag, color] = STATUS_TAG[st];
    s.statusText.setText(tag).setBackgroundColor(color);
    this.layoutTags(s);
  }

  private restylePlatforms() {
    this.platforms.setStyle(this.terrain.type ?? this.weather.type ?? 'clear');
  }

  /** Keeps the ambience layers matched to the current weather/terrain state. */
  private syncAmbience() {
    ambience.set(this.weather.type, this.terrain.type);
  }

  /** Applies a weather; a change is announced with a banner. */
  private setWeather(type: WeatherName | null, turns?: number) {
    const changed = type !== this.weather.type;
    this.weather.set(type, this.instant);
    this.restylePlatforms();
    this.hud.weather = type ? { type, turns } : null;
    this.chips.set(this.hud);
    this.syncAmbience();
    if (!changed || this.instant) return;
    this.banners.speed = this.speed;
    this.banners.show(type ? { icon: type, ...WEATHER_INFO[type] } : { icon: null, title: 'The weather cleared', detail: '', color: CLEARED_COLOR });
  }

  private setTerrain(type: TerrainName | null, turns?: number) {
    const changed = type !== this.terrain.type;
    this.terrain.set(type, this.instant);
    this.restylePlatforms();
    this.hud.terrain = type ? { type, turns } : null;
    this.chips.set(this.hud);
    this.syncAmbience();
    if (!changed || this.instant) return;
    this.banners.speed = this.speed;
    this.banners.show(type ? { icon: type, ...TERRAIN_INFO[type] } : { icon: null, title: 'The terrain faded', detail: '', color: CLEARED_COLOR });
  }

  private drawTeamDots(view: BattleView) {
    for (const d of this.teamDots) d.destroy();
    this.teamDots = [];
    const doubles = this.format === 'doubles';
    for (const side of view.sides) {
      const mine = side.id === this.you;
      // Next to the matching HP cards: above yours, below the foe's.
      const x = mine ? W - 16 - 6 * 22 : doubles ? 18 : 32;
      const y = mine ? (doubles ? 278 : 353) : doubles ? 193 : 122;
      const cont = this.add.container(x, y).setDepth(DEPTH.hud);
      const back = this.add.graphics();
      back.fillStyle(0x10132a, 0.75).fillRoundedRect(-4, -12, side.teamSize * 22 + 8, 24, 12);
      cont.add(back);
      for (let i = 0; i < side.teamSize; i++) {
        const c = side.team[i];
        const color = !c ? 0xffffff : c.fainted ? 0x666a80 : c.status ? 0xf2c14e : 0xff5a5a;
        cont.add(this.add.circle(i * 22 + 11, 0, 8, color, c ? 1 : 0.45).setStrokeStyle(2, 0xffffff, c ? 0.9 : 0.4));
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

  private pause(ms: number) {
    return this.instant ? Promise.resolve() : sleep(ms / this.speed);
  }

  /** Where effects aim at: the middle of the creature (or its spot, if it is not on screen).
   *  Follows the sprite itself, so a raised (Fly) or sunk (Dig/Dive) target is aimed at correctly. */
  private center(s: SlotDisplay): Point {
    if (s.sprite.visible) return { x: s.sprite.x, y: s.sprite.y + 6 };
    return { x: s.home.x, y: s.home.y + 6 };
  }

  private dust(s: SlotDisplay) {
    burst(this, { x: s.home.x, y: s.home.y + 38 * s.home.scale }, 'p-soft', [0xffffff, 0xd9d2c0], 10, 0.8, this.speed);
  }

  /** Solid white silhouette for an instant: the classic "got hit" read. */
  private async flash(s: SlotDisplay, color = 0xffffff, times = 2) {
    if (this.instant) return;
    for (let i = 0; i < times; i++) {
      s.sprite.setTint(color).setTintMode(TintModes.FILL);
      await sleep(65 / this.speed);
      s.sprite.clearTint().setTintMode(TintModes.MULTIPLY);
      await sleep(55 / this.speed);
    }
  }

  private ghosts(s: SlotDisplay) {
    for (const delay of [40, 80, 120]) {
      this.time.delayedCall(delay / this.speed, () => {
        if (!s.sprite.visible) return;
        const g = this.add.image(s.sprite.x, s.sprite.y, s.sprite.texture.key).setScale(s.home.scale).setDepth(DEPTH.sprite - 0.1).setAlpha(0.45).setTint(typeColor(this.moveType));
        this.tweens.add({ targets: g, alpha: 0, duration: 220 / this.speed, onComplete: () => g.destroy() });
      });
    }
  }

  /** Physical moves lunge, special moves fire a projectile, status moves glow around the user.
   *  The most-used moves swap in their own effect (moveFx.ts) with the very same waits.
   *  `next` is the event that follows: a super effective or critical hit makes the effect bigger. */
  private async attack(e: Extract<BattleEvent, { t: 'move' }>, next?: BattleEvent) {
    const s = this.slot(e.pos);
    const md = FULL_DEX.moves[e.move];
    this.moveType = e.moveType ?? md?.type ?? 'Normal';
    this.moveCategory = md?.category ?? 'physical';
    if (this.instant) return;
    const foes = e.targets.filter((t) => this.key(t) !== this.key(e.pos)).map((t) => this.slot(t)).filter((t) => t.sprite.visible);
    const dir = e.pos.side === this.you ? 1 : -1;
    const bespoke = hasMoveFx(e.move);
    const strong = next?.t === 'damage' && next.source === 'move' && ((next.effectiveness ?? 1) > 1 || !!next.crit);
    const play = () => playMoveFx(this, e.move, { from: this.center(s), targets: foes.map((t) => this.center(t)), speed: this.speed, strong });
    if (!md || md.category === 'status' || !foes.length) {
      // Protect's shield only goes up when it works (the engine follows it with a 'protect' event).
      if (bespoke && e.move === 'protect' && next?.t === 'protect') playMoveFx(this, e.move, { from: this.center(s), targets: [this.center(s)], speed: this.speed, strong: false });
      else aura(this, this.center(s), this.moveType, this.speed);
      await this.tween({ targets: s.sprite, y: s.home.y - 22, yoyo: true, ease: 'Quad.easeOut' }, 170);
    } else if (md.category === 'physical' && STOMPS.has(e.move)) {
      // A hop and a stomp in place of the lunge, over the same two beats.
      await this.tween({ targets: s.sprite, y: s.home.y - 46, ease: 'Quad.easeOut' }, 110);
      await this.tween({ targets: s.sprite, y: s.home.y, ease: 'Cubic.easeIn' }, 170);
      play();
      void this.tween({ targets: s.sprite, scaleX: s.home.scale * 1.14, scaleY: s.home.scale * 0.86, yoyo: true, ease: 'Quad.easeOut' }, 115);
    } else if (md.category === 'physical') {
      const t = foes[0];
      // Contact moves track the target's sprite, so a raised (Fly) climber is lunged at up high.
      const ty = t.sprite.visible ? t.sprite.y : t.home.y;
      await this.tween({ targets: s.sprite, x: s.home.x - 26 * dir, ease: 'Quad.easeOut' }, 110);
      this.ghosts(s);
      await this.tween({ targets: s.sprite, x: s.home.x + (t.home.x - s.home.x) * 0.62, y: s.home.y + (ty - s.home.y) * 0.62, ease: 'Cubic.easeIn' }, 170);
      if (bespoke) play();
      // Spring home while the hit lands.
      void this.tween({ targets: s.sprite, x: s.home.x, y: s.home.y, ease: 'Quad.easeOut' }, 230);
    } else {
      await this.tween({ targets: s.sprite, x: s.home.x - 18 * dir, yoyo: true, ease: 'Sine.easeOut' }, 120);
      if (bespoke) play();
      else for (const t of foes) projectile(this, this.center(s), this.center(t), this.moveType, 340 / this.speed);
      await sleep(330 / this.speed);
    }
  }

  private async hit(s: SlotDisplay, e: Extract<BattleEvent, { t: 'damage' }>) {
    const at = this.center(s);
    if (e.source !== 'move') {
      if (!this.instant) floatText(this, at, `-${e.amount}`, '#ffd0d0', this.speed, 30);
      sfx.chip(); // passive damage (burn, poison, weather...) still gets a quiet tick of pain
      await this.flash(s, 0xff5a5a, 1);
      return;
    }
    const eff = e.effectiveness ?? 1;
    sfx.moveHit(this.moveType, this.moveCategory, eff, !!e.crit);
    if (this.instant) return;
    const strong = eff > 1 || !!e.crit;
    impact(this, at, this.moveType, strong, this.speed);
    floatText(this, at, `-${e.amount}`, strong ? '#ffe066' : '#ffffff', this.speed, strong ? 42 : 34);
    const note = e.crit ? 'CRITICAL!' : eff > 1 ? 'SUPER EFFECTIVE' : eff < 1 ? 'RESISTED' : '';
    if (note) floatText(this, { x: at.x, y: at.y + 36 }, note, strong ? '#ffb03a' : '#c9cdf0', this.speed, 22);
    if (strong) this.cameras.main.shake(180 / this.speed, 0.007);
    const back = e.target.side === this.you ? -1 : 1;
    void this.tween({ targets: s.sprite, x: s.home.x + back * (strong ? 28 : 16), yoyo: true, ease: 'Quad.easeOut' }, 80);
    await this.flash(s);
    s.sprite.x = s.home.x;
  }

  // ------------------------------------------------------------------ charge turns

  /** How a charging move reads on the field: a semi-invulnerable pose, a ghost silhouette,
   *  or a generic gathering glow (Solar Beam, Meteor Beam...). */
  private chargeKind(move: string): ChargeKind {
    const md = FULL_DEX.moves[move];
    if (md?.chargeState) return md.chargeState;
    if (md?.type === 'Ghost') return 'ghost';
    return 'glow';
  }

  /** Element tint of the gathering glow: gold for the Solar pair, otherwise the move's type. */
  private chargeTint(move: string): number {
    if (move === 'solar-beam' || move === 'solar-blade') return 0xffd75a;
    const t = FULL_DEX.moves[move]?.type;
    return t ? typeColor(t) : 0xffffff;
  }

  /** How high above the platform a Fly/Bounce/Sky Attack climber parks. */
  private chargeY(s: SlotDisplay) {
    return s.home.y - 54;
  }

  private dirtPuff(s: SlotDisplay) {
    burst(this, { x: s.home.x, y: s.home.y + 38 * s.home.scale }, 'p-soft', [0xb98d5a, 0xd9d2c0, 0x8a6a44], 14, 0.9, this.speed);
  }

  private splashPuff(s: SlotDisplay) {
    burst(this, { x: s.home.x, y: s.home.y + 38 * s.home.scale }, 'p-dot', [0x68c8f0, 0xbfeaff, 0xffffff], 16, 0.9, this.speed);
  }

  /** An incoming attack whiffs against the absent target: a puff where it used to be. */
  private dodgePuff(s: SlotDisplay) {
    if (s.charge?.kind === 'ground') this.dirtPuff(s);
    else if (s.charge?.kind === 'water') this.splashPuff(s);
    else burst(this, { x: s.home.x, y: s.home.y }, 'p-soft', [0xffffff, 0xc9d4ff], 8, 0.7, this.speed);
  }

  /** The pulsing gathering aura for charge moves with no field to hide in. */
  private makeGlow(s: SlotDisplay, move: string) {
    const c = this.center(s);
    const tint = this.chargeTint(move);
    const halo = this.add.image(0, 0, 'p-soft').setTint(tint).setScale(2.2).setAlpha(0.5).setBlendMode('ADD');
    const core = this.add.image(0, 0, 'p-soft').setTint(0xffffff).setScale(0.9).setAlpha(0.4).setBlendMode('ADD');
    const glow = this.add.container(c.x, c.y, [halo, core]).setDepth(DEPTH.sprite - 0.5);
    s.chargeGlow = glow;
    this.tweens.add({ targets: halo, scale: 3, alpha: 0.75, duration: 700 / this.speed, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  /** Slow ambient motes (dirt, bubbles, gathered light) so a hidden/gathering creature stays readable. */
  private startChargeMotes(s: SlotDisplay, kind: ChargeKind) {
    if (kind === 'air' || kind === 'ghost') return;
    const tint = s.charge ? this.chargeTint(s.charge.move) : 0xffffff;
    s.chargeTimer = this.time.addEvent({
      delay: 480 / this.speed, loop: true,
      callback: () => {
        if (document.hidden || !s.charge || !s.sprite.active) return;
        if (kind === 'glow' && !s.chargeGlow?.active) return;
        if (kind !== 'glow' && s.sprite.visible) return; // only while actually below
        const at = this.center(s);
        const tints = kind === 'ground' ? [0xb98d5a, 0xd9d2c0] : kind === 'water' ? [0x68c8f0, 0xbfeaff] : [tint, 0xffffff];
        const m = this.add.image(at.x + (Math.random() - 0.5) * 80, at.y + (kind === 'glow' ? 26 : 44), kind === 'water' ? 'p-dot' : 'p-soft')
          .setTint(tints[Math.floor(Math.random() * tints.length)])
          .setScale(kind === 'glow' ? 0.5 : 0.35)
          .setDepth(DEPTH.fx)
          .setBlendMode(kind === 'glow' ? 'ADD' : 'NORMAL');
        this.tweens.add({ targets: m, y: m.y - 52, alpha: 0, duration: 720 / this.speed, onComplete: () => m.destroy() });
      },
    });
  }

  private stopChargeFx(s: SlotDisplay) {
    if (s.chargeTimer) {
      s.chargeTimer.remove();
      s.chargeTimer = null;
    }
    if (s.chargeGlow) {
      const g = s.chargeGlow;
      s.chargeGlow = null;
      this.tweens.killTweensOf(g);
      if (this.instant) g.destroy();
      else this.tweens.add({ targets: g, alpha: 0, duration: 220 / this.speed, onComplete: () => g.destroy() });
    }
  }

  /** Everything back on its platform mark, sprite and shadow (the idle pose). */
  private snapHome(s: SlotDisplay) {
    s.sprite.setVisible(true).setAlpha(1).clearTint().setTintMode(TintModes.MULTIPLY);
    s.sprite.setPosition(s.home.x, s.home.y).setScale(s.home.scale, s.home.scale);
    s.shadow.setVisible(true).setScale(1).setAlpha(1);
  }

  /** The charged pose, set without animation (used for instant speed and after a sync reset). */
  private snapCharge(s: SlotDisplay, kind: ChargeKind) {
    switch (kind) {
      case 'air':
        s.sprite.setVisible(true).setAlpha(1).clearTint().setTintMode(TintModes.MULTIPLY);
        s.sprite.setY(this.chargeY(s));
        s.shadow.setVisible(true).setScale(0.55).setAlpha(0.08);
        break;
      case 'ground':
      case 'water':
        s.sprite.setVisible(false).setAlpha(0);
        s.sprite.setPosition(s.home.x, s.home.y + (kind === 'ground' ? 20 : 24));
        s.sprite.setScale(s.home.scale * (kind === 'ground' ? 0.6 : 0.55), s.home.scale * (kind === 'ground' ? 0.5 : 0.45));
        s.shadow.setVisible(false).setAlpha(0);
        break;
      case 'ghost':
        s.sprite.setVisible(true).setAlpha(0.38).setTint(0x7d84a8).setTintMode(TintModes.FILL);
        break;
      case 'glow':
        s.sprite.setVisible(true).setAlpha(1).clearTint().setTintMode(TintModes.MULTIPLY);
        s.sprite.setPosition(s.home.x, s.home.y).setScale(s.home.scale, s.home.scale);
        if (!s.chargeGlow?.active) this.makeGlow(s, s.charge!.move);
        break;
    }
  }

  /** Paints the charge-turn pose for a move. Idempotent: a repeated call only re-asserts the pose. */
  private async applyCharge(s: SlotDisplay, move: string) {
    const kind = this.chargeKind(move);
    if (s.charge && s.charge.move === move && s.charge.kind === kind) {
      this.snapCharge(s, kind);
      return;
    }
    if (s.charge) await this.clearCharge(s, true);
    s.charge = { move, kind };
    this.tweens.killTweensOf(s.sprite);
    s.sprite.setVisible(true).setAlpha(1).clearTint().setTintMode(TintModes.MULTIPLY);
    if (this.instant) {
      this.snapCharge(s, kind);
      this.startChargeMotes(s, kind);
      return;
    }
    switch (kind) {
      case 'air':
        await Promise.all([
          this.tween({ targets: s.sprite, y: this.chargeY(s), ease: 'Cubic.easeOut' }, 420),
          this.tween({ targets: s.shadow, scaleX: 0.55, scaleY: 0.55, alpha: 0.08 }, 420),
        ]);
        break;
      case 'ground':
        this.dirtPuff(s);
        s.shadow.setVisible(false);
        await this.tween({ targets: s.sprite, y: s.home.y + 20, scaleX: s.home.scale * 0.6, scaleY: s.home.scale * 0.5, alpha: 0, ease: 'Quad.easeIn' }, 380);
        s.sprite.setVisible(false);
        break;
      case 'water':
        this.splashPuff(s);
        s.shadow.setVisible(false);
        await this.tween({ targets: s.sprite, y: s.home.y + 24, scaleX: s.home.scale * 0.55, scaleY: s.home.scale * 0.45, alpha: 0, ease: 'Quad.easeIn' }, 380);
        s.sprite.setVisible(false);
        break;
      case 'ghost':
        s.sprite.setTint(0x7d84a8).setTintMode(TintModes.FILL);
        await this.tween({ targets: s.sprite, alpha: 0.38 }, 280);
        break;
      case 'glow':
        this.makeGlow(s, move);
        break;
    }
    this.startChargeMotes(s, kind);
  }

  /** The strike turn (or any reset): the creature comes back to its platform before the attack plays. */
  private async clearCharge(s: SlotDisplay, animated: boolean) {
    const kind = s.charge?.kind;
    s.charge = null;
    this.stopChargeFx(s);
    if (!kind) return;
    this.tweens.killTweensOf(s.sprite);
    if (!animated || this.instant) {
      this.snapHome(s);
      return;
    }
    switch (kind) {
      case 'air':
        // The dive back down onto its platform.
        await Promise.all([
          this.tween({ targets: s.sprite, y: s.home.y, ease: 'Cubic.easeIn' }, 300),
          this.tween({ targets: s.shadow, scaleX: 1, scaleY: 1, alpha: 1 }, 300),
        ]);
        this.dust(s);
        break;
      case 'ground':
      case 'water':
        await this.emerge(s, kind);
        break;
      case 'ghost':
        s.sprite.clearTint().setTintMode(TintModes.MULTIPLY);
        await this.tween({ targets: s.sprite, alpha: 1 }, 240);
        break;
      case 'glow':
        break; // the glow fades out via stopChargeFx
    }
    this.snapHome(s);
  }

  /** Pop up out of the ground / water onto the platform. */
  private async emerge(s: SlotDisplay, kind: 'ground' | 'water') {
    s.sprite.setVisible(true).setAlpha(0);
    s.sprite.setY(s.home.y + 26);
    s.sprite.setScale(s.home.scale * 0.7, s.home.scale * 0.6);
    s.shadow.setVisible(true);
    if (kind === 'ground') this.dirtPuff(s);
    else this.splashPuff(s);
    await Promise.all([
      this.tween({ targets: s.sprite, y: s.home.y, scaleX: s.home.scale, scaleY: s.home.scale, alpha: 1, ease: 'Quad.easeOut' }, 340),
      this.tween({ targets: s.shadow, alpha: 1 }, 340),
    ]);
  }

  // ------------------------------------------------------------------ confusion

  /** The confusion color (the scene's dizzy purple, distinct from the status tag colors). */
  private static readonly CONFUSE_COLOR = 0xb08aff;

  /** Paints (or clears) the persistent confusion tag IN the info box, in the same chip
   *  language as the status badges: right-aligned on the status row, just left of an existing
   *  BRN/SLP/... badge (taking its slot when there is none). Shows the remaining turns. */
  private setConfusion(s: SlotDisplay, turns: number) {
    s.confusedTurns = Math.max(0, turns);
    if (s.confusedTurns <= 0) {
      this.destroyChip(s);
      return;
    }
    if (!s.confusionChip?.active) {
      this.destroyChip(s); // clear any half-built leftovers
      const tag = this.add.text(0, 0, `CNF ×${s.confusedTurns}`, {
        fontFamily: FONT, fontSize: '15px', color: '#ffffff', fontStyle: 'bold',
        backgroundColor: '#7b5fc0', padding: { x: 6, y: 2 }, resolution: 2,
      }).setOrigin(1, 0);
      s.box.add(tag);
      s.confusionChip = tag;
    } else {
      s.confusionChip.setText(`CNF ×${s.confusedTurns}`);
    }
    this.layoutTags(s);
  }

  /** Right-aligns the info-box chips: the status badge keeps its spot at the right edge and
   *  the confusion tag sits immediately to its left (same slot when no status is present). */
  private layoutTags(s: SlotDisplay) {
    if (!s.confusionChip?.active) return;
    s.confusionChip.setPosition(328 - (s.status ? s.statusText.width + 5 : 0), 9);
  }

  private destroyChip(s: SlotDisplay) {
    if (s.confusionChip) {
      s.confusionChip.destroy();
      s.confusionChip = null;
    }
    s.confusedTurns = 0;
  }

  /** The act-turn wobble, small and anchored to the creature: a tight swirl of 3 stars
   *  orbiting just above the head plus a slight tilt of the sprite itself (~340ms, ≤400ms,
   *  no position change). Idempotent and cancellable — a re-entry kills the previous swirl
   *  and resets the tilt. */
  private async wobbleConfused(s: SlotDisplay) {
    this.stopConfuseFx(s);
    if (s.sprite.visible) {
      this.tweens.killTweensOf(s.sprite);
      s.sprite.x = s.home.x;
      s.sprite.angle = 0;
    }
    if (this.instant) return;
    const at = { x: s.home.x, y: s.home.y - 38 * s.home.scale };
    const stars = [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return this.add.image(Math.cos(a) * 13, Math.sin(a) * 5, 'p-star').setTint(BattleScene.CONFUSE_COLOR).setScale(0.55);
    });
    const swirl = this.add.container(at.x, at.y, stars).setDepth(DEPTH.fx).setAlpha(0.95);
    s.confuseFx = swirl;
    this.tweens.add({ targets: swirl, angle: 540, duration: 340 / this.speed }); // 1.5 loops
    this.tweens.add({ targets: swirl, alpha: 0, delay: 260 / this.speed, duration: 90 / this.speed, onComplete: () => this.stopConfuseFx(s) });
    if (!s.sprite.visible) return;
    await this.tween({ targets: s.sprite, angle: 4, yoyo: true, repeat: 1, ease: 'Sine.easeInOut' }, 85);
    s.sprite.angle = 0;
  }

  private stopConfuseFx(s: SlotDisplay) {
    if (s.confuseFx) {
      const fx = s.confuseFx;
      s.confuseFx = null;
      this.tweens.killTweensOf(fx);
      fx.destroy();
    }
  }

  /** Snap-out cue: the chip drops with a brief sparkle ("snapped out" float text). Also fired
   *  when a cure (Full Heal, Lum Berry, Heal Bell, Rest) clears the confusion. */
  private snappedOut(s: SlotDisplay) {
    if (!s.confusionChip?.active && !s.confusedTurns) return; // nothing to clear
    const at = this.center(s);
    this.stopConfuseFx(s);
    this.destroyChip(s);
    if (this.instant) return;
    burst(this, at, 'p-star', [0xfff0a0, 0xffffff], 10, 0.7, this.speed);
    floatText(this, { x: at.x, y: at.y - 30 }, 'Snapped out!', '#fff0a0', this.speed, 22);
  }

  // ------------------------------------------------------------------ action popups

  /** Popups currently showing per slot, so several in a row stack instead of overlapping. */
  private popupCount = new Map<string, number>();
  /** Ability toast cooldown per (pos, ability): a repeat activation within the cooldown shows
   *  nothing extra — one toast per (pos, ability) cooldown. The engine already emits one event
   *  per activation streak; this is the client-side guard against a same-moment double trigger.
   *  The 900ms window is short enough that per-turn repeaters (Speed Boost, weather speed)
   *  toast again on their next turn, but long enough to swallow true duplicates. */
  private abilityToastLive = new Map<string, number>();
  /** Ring buffer of recent toasts (test/observability hook: `window.__arenaScene.toastLog`). */
  toastLog: { pos: string; kind: string; title: string; at: number }[] = [];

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
    // Ability dedupe: one toast per (pos, ability) cooldown window.
    const toastKey = `${key}:${title}`;
    if (kind === 'ability') {
      const last = this.abilityToastLive.get(toastKey) ?? -Infinity;
      if (Date.now() - last < 900) return;
      this.abilityToastLive.set(toastKey, Date.now());
    }
    this.toastLog.push({ pos: key, kind, title, at: Date.now() });
    if (this.toastLog.length > 40) this.toastLog.splice(0, this.toastLog.length - 40);
    const stack = this.popupCount.get(key) ?? 0;
    this.popupCount.set(key, stack + 1);

    const tag = this.add.text(0, 0, style.tag, { fontFamily: FONT, fontSize: '11px', color: '#ffffffcc', fontStyle: 'bold', resolution: 2 });
    const name = this.add.text(0, 0, title, { fontFamily: FONT, fontSize: '20px', color: '#ffffff', fontStyle: 'bold', resolution: 2 });
    const w = Math.ceil(Math.max(tag.width, name.width)) + 64;
    const h = 46;
    const g = this.add.graphics();
    g.fillStyle(0x10132a, 0.92).fillRoundedRect(0, 0, w, h, 12);
    g.fillStyle(style.color, 1).fillRoundedRect(0, 0, 44, h, { tl: 12, bl: 12, tr: 0, br: 0 });
    g.lineStyle(2, 0xffffff, 0.85).strokeRoundedRect(0, 0, w, h, 12);
    const icon = this.add.text(22, h / 2, style.icon, { fontFamily: FONT, fontSize: '24px', color: '#ffffff', fontStyle: 'bold', resolution: 2 }).setOrigin(0.5);
    tag.setPosition(54, 6);
    name.setPosition(54, 19);

    const baseY = Math.max(8, s.home.y - 96 * s.home.scale * 0.6 - h - 6 - stack * (h + 6));
    // High popups stay left of the weather/terrain chips in the top-right corner.
    const right = baseY < 130 ? W - 310 : W - 8;
    const x = Math.min(right - w, Math.max(8, s.home.x - w / 2));
    const box = this.add.container(x, baseY + 16, [g, icon, tag, name]).setDepth(DEPTH.popup).setAlpha(0).setScale(0.7);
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
    this.showMessage(line);
    this.onLog(line);
    await this.pause(750);
  }

  private showMessage(text: string) {
    this.message.setText(text);
    if (this.instant) return;
    this.tweens.killTweensOf(this.message);
    this.message.setAlpha(0).setX(40);
    this.tweens.add({ targets: this.message, alpha: 1, x: 24, duration: 140 / this.speed });
  }

  /** Plays events in order, then snaps to the final view. `tag` is the battle the events belong
   *  to (the payload's battleId): if the field moved on — the next battle started, or this battle
   *  was re-shown/resumed — the remaining events and the closing sync belong to the OLD battle and
   *  are dropped instead of bleeding its creatures, HP bars and last damage into the current one. */
  async play(events: BattleEvent[], finalView: BattleView, tag = this.fieldTag) {
    const gen = this.fieldGen;
    await this.ensureTextures(finalView, events);
    for (let i = 0; i < events.length; i++) {
      if (gen !== this.fieldGen || tag !== this.fieldTag) return;
      try {
        await this.animate(events[i], events[i + 1]);
      } catch (err) {
        console.warn('animation error', err);
      }
    }
    if (gen !== this.fieldGen || tag !== this.fieldTag) return;
    this.sync(finalView);
  }

  private async animate(e: BattleEvent, next?: BattleEvent) {
    const ctx = this.ctx();
    const lines = describe(e, ctx);
    switch (e.t) {
      case 'turn':
        this.onLog(`Turn ${e.turn}`, true);
        sfx.turnTick(); // breath-quiet rhythm tick
        return;
      case 'switch': {
        const s = this.slot(e.pos);
        if (s.uid && s.sprite.visible) {
          await this.tween({ targets: s.sprite, alpha: 0, scale: s.home.scale * 0.3, y: s.home.y + 30, ease: 'Back.easeIn' }, 260);
        }
        this.setCreature(s, e.uid, e.species, e.name, e.hp, e.maxHp, e.status, e.types ?? FULL_DEX.species[e.species]?.types ?? [], e.gender);
        sfx.sendOut();
        if (!this.instant) {
          s.sprite.setAlpha(0).setY(s.home.y - 130);
          await this.tween({ targets: s.sprite, alpha: 1, y: s.home.y, ease: 'Quad.easeIn' }, 260);
          this.dust(s);
          await this.tween({ targets: s.sprite, scaleX: s.home.scale * 1.14, scaleY: s.home.scale * 0.84, yoyo: true, ease: 'Quad.easeOut' }, 90);
          s.sprite.setScale(s.home.scale);
        }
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
        sfx.mega(); // riser + impact: the one big moment of the battle
        if (!this.instant) {
          aura(this, this.center(s), 'Psychic', this.speed);
          s.sprite.setTint(0xffffff).setTintMode(TintModes.FILL);
          await this.tween({ targets: s.sprite, scale: s.home.scale * 1.3, alpha: 0.4, yoyo: true, repeat: 1 }, 170);
        }
        if (s.uid) this.setCreature(s, s.uid, e.species, e.name, s.hp, s.maxHp, s.status, MEGAS[e.species]?.types ?? FULL_DEX.species[e.species]?.types ?? [], s.gender);
        if (!this.instant) burst(this, this.center(s), 'p-star', [0xff7ad9, 0x7a8bff, 0xffffff], 28, 1.3, this.speed);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'move': {
        for (const l of lines) await this.say(l);
        const s = this.slot(e.pos);
        const releasing = s.charge?.move === e.move;
        // A charge turn announces the move but does not strike yet: the 'charge' event that
        // immediately follows paints the pose (only when the release isn't a Power Herb/sun skip).
        const charging = !releasing && !!FULL_DEX.moves[e.move]?.charge && next?.t === 'charge'
          && next.pos.side === e.pos.side && next.pos.slot === e.pos.slot && next.move === e.move;
        if (releasing) await this.clearCharge(s, true); // the creature returns to the field before striking
        if (!charging) await this.attack(e, next);
        return;
      }
      case 'damage': {
        const s = this.slot(e.target);
        await this.hit(s, e);
        await this.tweenHp(s, e.hp, e.maxHp);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'heal': {
        const s = this.slot(e.target);
        sfx.heal();
        if (!this.instant) {
          burst(this, this.center(s), 'p-star', [0x8dffb0, 0xffffff], 12, 0.7, this.speed);
          floatText(this, this.center(s), `+${e.amount}`, '#8dffb0', this.speed);
        }
        await this.tweenHp(s, e.hp, e.maxHp);
        for (const l of lines) await this.say(l);
        return;
      }
      case 'status': {
        const s = this.slot(e.target);
        this.setStatus(s, e.status);
        sfx.status();
        if (!this.instant && s.sprite.visible) {
          for (let i = 0; i < 4; i++) statusPuff(this, this.center(s), e.status);
          await this.flash(s, parseInt(STATUS_TAG[e.status][1].slice(1), 16), 2);
        }
        break;
      }
      case 'cure':
        this.setStatus(this.slot(e.target), null);
        break;
      case 'charge': {
        for (const l of lines) await this.say(l);
        await this.applyCharge(this.slot(e.pos), e.move);
        return;
      }
      case 'immune': {
        // Semi-invulnerability (Fly/Dig/Dive) or type immunity: while the target is away
        // (charging), a puff where it used to be sells the miss.
        const s = this.slot(e.target);
        if (s.charge && !this.instant) this.dodgePuff(s);
        break;
      }
      case 'flinch': {
        // A quick knockback-then-return wince before the log line (same shorthand as a small hit).
        const s = this.slot(e.pos);
        if (!this.instant && s.sprite.visible) {
          const back = e.pos.side === this.you ? -1 : 1;
          await this.tween({ targets: s.sprite, x: s.home.x + back * 20, yoyo: true, ease: 'Quad.easeOut' }, 240);
          s.sprite.x = s.home.x;
        }
        break;
      }
      case 'boost': {
        (e.amount >= 0 ? sfx.boost : sfx.drop)();
        const s = this.slot(e.target);
        if (!this.instant && e.amount !== 0 && s.sprite.visible) statShift(this, this.center(s), e.amount > 0, this.speed);
        break;
      }
      case 'weather':
        this.setWeather(e.weather);
        // Give the change a beat to land before the battle moves on.
        await this.pause(800);
        break;
      case 'confused': {
        // turns > 0: the confusion is applied — the chip goes up right away (both sides can see
        // it). turns = 0: the creature snapped out (or a cure — Full Heal, Lum, Heal Bell —
        // cleared it): clear the chip with the snap-out sparkle. The rampage-fatigue confusion
        // (post-Outrage) arrives through the same event, so it inherits chip + animation.
        const s = this.slot(e.pos);
        if (e.turns > 0) this.setConfusion(s, e.turns);
        else this.snappedOut(s);
        break;
      }
      case 'info': {
        // The act turn while still confused: the tick already ran (the engine pushes no confused
        // event for this), so mirror the remaining count on the chip and play the wobble.
        if (e.msg === '{p} is confused!' && e.pos) {
          const s = this.slot(e.pos);
          if (s.confusedTurns > 0) this.setConfusion(s, s.confusedTurns - 1);
          await this.wobbleConfused(s);
        }
        break;
      }
      case 'field':
        if (e.effect.endsWith('Terrain')) {
          const type = e.effect.replace('Terrain', '') as TerrainName;
          if (e.on) this.setTerrain(type);
          else if (this.terrain.type === type) this.setTerrain(null);
          await this.pause(800);
        }
        break;
      case 'faint': {
        const s = this.slot(e.pos);
        sfx.faint();
        this.stopChargeFx(s); // any charge visual goes down with the creature
        s.charge = null;
        this.stopConfuseFx(s);
        this.destroyChip(s); // confusion goes down with it too
        for (const l of lines) await this.say(l);
        if (!this.instant) s.sprite.setTint(0x777a99);
        await this.tween({ targets: s.sprite, y: s.home.y + 60, scaleY: s.home.scale * 0.4, alpha: 0, ease: 'Quad.easeIn' }, 420);
        if (!this.instant) this.dust(s);
        s.sprite.setVisible(false);
        s.shadow.setVisible(false);
        s.box.setVisible(false);
        s.uid = null;
        return;
      }
      case 'end': {
        // The battle is over: cut everything ringing, let the freed nodes drain, then the jingle.
        cutSfx();
        const victory = e.winner === this.you;
        if (this.instant) (victory ? sfx.win : sfx.lose)();
        else setTimeout(() => (victory ? sfx.win : sfx.lose)(), 200);
        // The field goes quiet (the music bed keeps playing until the player leaves).
        ambience.stopAll();
        setLowHp(false);
        break;
      }
    }
    for (const l of lines) await this.say(l);
  }

  private async tweenHp(s: SlotDisplay, hp: number, maxHp: number) {
    const from = { v: s.hp };
    if (this.instant) {
      this.setHp(s, hp, maxHp);
      s.hpGhost.width = s.hpBar.width;
      return;
    }
    const target = HP_W * Math.max(0, Math.min(1, hp / maxHp));
    // Healing: the pale bar jumps ahead; damage: it lags behind.
    this.tweens.killTweensOf(s.hpGhost);
    if (hp > s.hp) s.hpGhost.width = target;
    else this.tweens.add({ targets: s.hpGhost, width: target, delay: 380 / this.speed, duration: 420 / this.speed, ease: 'Sine.easeIn' });
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.setHp(s, hp, maxHp);
        resolve();
      };
      this.tweens.add({
        targets: from, v: hp, duration: 500 / this.speed, ease: 'Cubic.easeOut',
        onUpdate: () => this.setHp(s, Math.round(from.v), maxHp),
        onComplete: finish,
      });
      setTimeout(finish, 500 / this.speed + 400);
    });
  }

  setMessage(text: string) {
    this.message?.setText(text);
  }
}
