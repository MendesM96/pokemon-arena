// Creature Arena battle engine. Pure, deterministic given the seed and the choices.
import { calcDamage, critOdds } from './damage';
import { ABILITIES } from './data/abilities';
import { MEGAS } from './data/megas';
import { Rng } from './rng';
import { accuracyStageMultiplier, calcStats, clampStage, LEVEL, stageMultiplier } from './stats';
import { typeEffectiveness } from './typechart';
import type {
  BattleCreature, BattleEvent, BattleState, BoostStat, Boosts, DamageSource, Dex, Format, ItemData, MoveData,
  Pos, SideChoice, SideId, SlotChoice, StatusName, TeamSet, TypeName, WeatherName,
} from './types';
import { BOOST_STATS } from './types';

const ABILITY_NAME = (idf: string) => ABILITIES[idf]?.name ?? idf;

export const STRUGGLE: MoveData = {
  id: 'struggle', name: 'Struggle', type: 'Normal', category: 'physical', power: 50,
  accuracy: true, pp: 1, priority: 0, target: 'opponent', typeless: true,
  description: 'Used when no moves are left. The user takes 1/4 of its max HP as recoil.',
};
export const WEATHER_TURNS = 5;
export const PROTECT_PRIORITY = 4;

/** Test hooks. The server never passes these. */
export interface EngineOptions {
  forceCrit?: boolean;
  /** Fixed damage roll 85..100. */
  forceRoll?: number;
  /** Skip accuracy checks (always hit). */
  forceHit?: boolean;
  /** Force secondary effect chances (status/boost) to succeed (true) or fail (false). */
  forceSecondary?: boolean;
  /** Force paralysis/freeze/sleep checks: true = creature acts, false = creature is stopped. */
  forceStatusAct?: boolean;
  /** Force survival item checks (Focus Band): true = survives, false = fails. */
  forceSurvive?: boolean;
}

export interface TurnResult {
  state: BattleState;
  events: BattleEvent[];
}

// ---------------------------------------------------------------------------
// Creation

function emptyBoosts(): Boosts {
  return { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 };
}

export function buildCreature(dex: Dex, set: TeamSet['members'][number], side: SideId, index: number): BattleCreature {
  const sp = dex.species[set.species];
  if (!sp) throw new Error(`Unknown species ${set.species}`);
  const stats = calcStats(sp.baseStats, LEVEL);
  return {
    uid: `${side}-${index}`,
    teamIndex: index,
    species: sp.id,
    name: sp.name,
    types: [...sp.types],
    level: LEVEL,
    stats,
    maxHp: stats.hp,
    hp: stats.hp,
    moves: set.moves.map((id) => {
      const m = dex.moves[id];
      if (!m) throw new Error(`Unknown move ${id}`);
      return { id, pp: m.pp, maxPp: m.pp };
    }),
    item: set.item,
    originalItem: set.item,
    ability: set.ability ?? '',
    status: null,
    sleepTurns: 0,
    boosts: emptyBoosts(),
    choiceLock: null,
    protectCount: 0,
    protectedThisTurn: false,
    charging: null,
    recharge: false,
    fainted: false,
    revealed: { moves: [], item: false, seen: false, ability: false },
  };
}

export function createBattle(
  dex: Dex,
  format: Format,
  teams: [TeamSet, TeamSet],
  names: [string, string],
  seed: number,
): TurnResult {
  const activeCount = format === 'doubles' ? 2 : 1;
  const sides = ([0, 1] as SideId[]).map((id) => ({
    id,
    name: names[id],
    team: teams[id].members.map((m, i) => buildCreature(dex, m, id, i)),
    active: Array.from({ length: activeCount }, (_, k) => k) as (number | null)[],
  })) as BattleState['sides'];
  const state: BattleState = {
    format,
    activeCount,
    turn: 1,
    phase: 'choose',
    seed: seed >>> 0,
    rng: seed | 0,
    sides,
    weather: null,
    winner: null,
    endReason: null,
    needsReplace: [[], []],
    mega: [false, false],
  };
  const events: BattleEvent[] = [{ t: 'start', format }];
  const entryCtx = {
    s: state, dex, ev: events, opts: {},
    item: (c: BattleCreature) => (c.item ? dex.items[c.item] ?? null : null),
    creature: (p: Pos) => activeCreature(state, p),
  } as unknown as Ctx;
  for (const side of state.sides) {
    side.active.forEach((idx, slot) => {
      if (idx === null) return;
      const c = side.team[idx];
      c.revealed.seen = true;
      events.push(switchEvent({ side: side.id, slot }, c));
      // Mega Evolution on entry (once per side).
      tryMega(entryCtx, { side: side.id, slot }, c);
      // Entry abilities (weather setters inline; Intimidate and the Gen-8 entry boosts).
      const w = ({ drizzle: 'downpour', drought: 'heatwave', 'sand-stream': 'duststorm', 'snow-warning': 'frostfall', 'primordial-sea': 'downpour', 'desolate-land': 'heatwave' } as Record<string, WeatherName>)[c.ability];
      if (w) {
        setWeather(entryCtx, { side: side.id, slot }, w);
        c.revealed.ability = true;
      }
      if (c.ability === 'intrepid-sword') {
        c.revealed.ability = true;
        events.push({ t: 'ability', pos: { side: side.id, slot }, ability: 'intrepid-sword', name: 'Intrepid Sword' });
        applyBoosts(entryCtx, c, { side: side.id, slot }, { atk: 1 }, true);
      }
      if (c.ability === 'dauntless-shield') {
        c.revealed.ability = true;
        events.push({ t: 'ability', pos: { side: side.id, slot }, ability: 'dauntless-shield', name: 'Dauntless Shield' });
        applyBoosts(entryCtx, c, { side: side.id, slot }, { def: 1 }, true);
      }
      if (c.ability === 'intimidate') {
        c.revealed.ability = true;
        events.push({ t: 'ability', pos: { side: side.id, slot }, ability: 'intimidate', name: 'Intimidate' });
        for (let oslot = 0; oslot < state.activeCount; oslot++) {
          const foeC = state.sides[foeOf(side.id)].active[oslot];
          if (foeC === null || foeC === undefined) continue;
          applyBoosts(entryCtx, state.sides[foeOf(side.id)].team[foeC], { side: foeOf(side.id), slot: oslot }, { atk: -1 }, false);
        }
      }
    });
  }
  events.push({ t: 'turn', turn: 1 });
  return { state, events };
}

function switchEvent(pos: Pos, c: BattleCreature): BattleEvent {
  return { t: 'switch', pos, uid: c.uid, species: c.species, name: c.name, hp: c.hp, maxHp: c.maxHp, status: c.status };
}

// ---------------------------------------------------------------------------
// Queries

export function activeCreature(state: BattleState, pos: Pos): BattleCreature | null {
  const idx = state.sides[pos.side].active[pos.slot];
  if (idx === null || idx === undefined) return null;
  const c = state.sides[pos.side].team[idx];
  return c && !c.fainted ? c : null;
}

export function foeOf(side: SideId): SideId {
  return side === 0 ? 1 : 0;
}

export function effectiveSpeed(c: BattleCreature, dex?: Dex, weather?: WeatherName | null): number {
  let s = Math.floor(c.stats.spe * stageMultiplier(c.boosts.spe));
  const item = c.item && dex ? dex.items[c.item] : undefined;
  if (item?.effect.kind === 'choiceSpe') s = Math.floor(s * item.effect.multiplier);
  // Weather speed doubling and Quick Feet.
  const abilitySpeed: Record<string, WeatherName> = {
    'swift-swim': 'downpour', chlorophyll: 'heatwave', 'sand-rush': 'duststorm', 'slush-rush': 'frostfall',
  };
  if (c.ability && weather && abilitySpeed[c.ability] === weather) s = Math.floor(s * 2);
  if (c.ability === 'quick-feet' && c.status) return Math.floor(s * 1.5);
  if (c.status === 'paralysis') s = Math.floor(s / 2);
  return s;
}

/** Which of a creature's moves can be selected right now. With a dex, Assault Vest also blocks status moves. */
export function usableMoves(c: BattleCreature, dex?: Dex): boolean[] {
  const av = !!(c.item && dex && dex.items[c.item]?.effect.kind === 'assaultVest');
  return c.moves.map((m) => {
    if (m.pp <= 0) return false;
    if (c.choiceLock !== null && c.choiceLock !== m.id) return false;
    if (av && dex && dex.moves[m.id]?.category === 'status') return false;
    return true;
  });
}

export function mustStruggle(c: BattleCreature, dex?: Dex): boolean {
  return !usableMoves(c, dex).some(Boolean);
}

function switchTargets(state: BattleState, side: SideId): number[] {
  const s = state.sides[side];
  return s.team.filter((c) => !c.fainted && !s.active.includes(c.teamIndex)).map((c) => c.teamIndex);
}

export interface SlotRequest {
  slot: number;
  teamIndex: number | null;
  /** True when this slot needs a choice from the player. */
  needed: boolean;
  forceSwitch: boolean;
  moves: { index: number; id: string; name: string; pp: number; maxPp: number; disabled: boolean; target: MoveData['target']; type: string; category: string; power: number }[];
  struggle: boolean;
}
export interface SideRequest {
  side: SideId;
  phase: BattleState['phase'];
  turn: number;
  /** True when this side has nothing to choose (waiting for the opponent). */
  wait: boolean;
  slots: SlotRequest[];
  switchTargets: number[];
}

export function getRequest(state: BattleState, dex: Dex, side: SideId): SideRequest {
  const s = state.sides[side];
  const targets = switchTargets(state, side);
  const slots: SlotRequest[] = s.active.map((idx, slot) => {
    const c = idx === null ? null : s.team[idx];
    const usable = c ? usableMoves(c, dex) : [];
    let needed = false;
    let forceSwitch = false;
    if (state.phase === 'choose') needed = !!c && !c.fainted;
    if (state.phase === 'replace') {
      forceSwitch = state.needsReplace[side].includes(slot);
      needed = forceSwitch;
    }
    return {
      slot,
      teamIndex: idx,
      needed,
      forceSwitch,
      moves: c
        ? c.moves.map((m, i) => {
            const md = dex.moves[m.id];
            return { index: i, id: m.id, name: md.name, pp: m.pp, maxPp: m.maxPp, disabled: !usable[i], target: md.target, type: md.type, category: md.category, power: md.power };
          })
        : [],
      struggle: !!c && mustStruggle(c, dex),
    };
  });
  return {
    side,
    phase: state.phase,
    turn: state.turn,
    wait: state.phase === 'ended' || !slots.some((x) => x.needed),
    slots,
    switchTargets: targets,
  };
}

/** Returns an error string, or null when the choice is legal. */
export function validateChoice(state: BattleState, dex: Dex, side: SideId, choice: unknown): string | null {
  if (state.phase === 'ended') return 'The battle is over';
  if (!Array.isArray(choice)) return 'Choice must be an array';
  const req = getRequest(state, dex, side);
  if (choice.length !== req.slots.length) return `Expected ${req.slots.length} slot choices`;
  const usedSwitch = new Set<number>();
  for (let i = 0; i < req.slots.length; i++) {
    const slot = req.slots[i];
    const ch = choice[i] as SlotChoice;
    if (!ch || typeof ch !== 'object' || typeof (ch as { type?: unknown }).type !== 'string') return `Slot ${i}: invalid choice`;
    if (!slot.needed) {
      if (ch.type !== 'pass') return `Slot ${i}: must pass`;
      continue;
    }
    if (ch.type === 'pass') {
      // Passing a forced switch is only allowed when nobody is left to send in (handled by needsReplace).
      return `Slot ${i}: a choice is required`;
    }
    if (ch.type === 'switch') {
      if (!Number.isInteger(ch.to) || !req.switchTargets.includes(ch.to)) return `Slot ${i}: cannot switch to that creature`;
      if (usedSwitch.has(ch.to)) return `Slot ${i}: that creature is already switching in`;
      usedSwitch.add(ch.to);
      continue;
    }
    if (ch.type === 'move') {
      if (slot.forceSwitch) return `Slot ${i}: you must switch`;
      if (!Number.isInteger(ch.move)) return `Slot ${i}: invalid move`;
      if (!slot.struggle) {
        const m = slot.moves[ch.move];
        if (!m) return `Slot ${i}: invalid move`;
        if (m.disabled) return `Slot ${i}: that move cannot be used`;
        if (m.target === 'opponent' && state.activeCount > 1) {
          if (ch.target !== undefined && (!Number.isInteger(ch.target) || ch.target < 0 || ch.target >= state.activeCount)) {
            return `Slot ${i}: invalid target`;
          }
        }
      }
      continue;
    }
    return `Slot ${i}: unknown choice type`;
  }
  return null;
}

/** A legal default choice (used when the turn timer runs out). */
export function autoChoice(state: BattleState, dex: Dex, side: SideId): SideChoice {
  const req = getRequest(state, dex, side);
  const used = new Set<number>();
  return req.slots.map((slot): SlotChoice => {
    if (!slot.needed) return { type: 'pass' };
    if (slot.forceSwitch) {
      const to = req.switchTargets.find((t) => !used.has(t))!;
      used.add(to);
      return { type: 'switch', to };
    }
    const idx = slot.struggle ? 0 : slot.moves.findIndex((m) => !m.disabled);
    return { type: 'move', move: idx };
  });
}

// ---------------------------------------------------------------------------
// Turn resolution

interface Action {
  kind: 'switch' | 'move';
  pos: Pos;
  uid: string;
  choice: SlotChoice;
  priority: number;
  speed: number;
  tie: number;
}

class Ctx {
  rng: Rng;
  constructor(public s: BattleState, public dex: Dex, public ev: BattleEvent[], public opts: EngineOptions) {
    this.rng = new Rng(s);
  }
  item(c: BattleCreature): ItemData | null {
    return c.item ? this.dex.items[c.item] ?? null : null;
  }
  creature(pos: Pos) {
    return activeCreature(this.s, pos);
  }
  posOf(c: BattleCreature): Pos | null {
    const side = Number(c.uid[0]) as SideId;
    const slot = this.s.sides[side].active.indexOf(c.teamIndex);
    return slot < 0 ? null : { side, slot };
  }
  activePositions(): Pos[] {
    const out: Pos[] = [];
    for (const side of [0, 1] as SideId[]) {
      for (let slot = 0; slot < this.s.activeCount; slot++) if (this.creature({ side, slot })) out.push({ side, slot });
    }
    return out;
  }
  /** Active positions ordered by speed (random ties). */
  bySpeed(): Pos[] {
    return this.activePositions()
      .map((p) => ({ p, spe: effectiveSpeed(this.creature(p)!, this.dex, this.s.weather?.type ?? null), tie: this.rng.next() }))
      .sort((a, b) => b.spe - a.spe || a.tie - b.tie)
      .map((x) => x.p);
  }
  get ended() {
    return this.s.phase === 'ended';
  }
}

export function applyTurn(state: BattleState, dex: Dex, choices: [SideChoice, SideChoice], opts: EngineOptions = {}): TurnResult {
  for (const side of [0, 1] as SideId[]) {
    const err = validateChoice(state, dex, side, choices[side]);
    if (err) throw new Error(`Invalid choice for side ${side}: ${err}`);
  }
  const s: BattleState = structuredClone(state);
  const ctx = new Ctx(s, dex, [], opts);
  if (s.phase === 'replace') {
    resolveReplace(ctx, choices);
  } else {
    resolveTurn(ctx, choices);
  }
  return { state: s, events: ctx.ev };
}

export function forfeit(state: BattleState, side: SideId): TurnResult {
  const s: BattleState = structuredClone(state);
  if (s.phase === 'ended') return { state: s, events: [] };
  const events: BattleEvent[] = [{ t: 'forfeit', side }];
  s.phase = 'ended';
  s.winner = foeOf(side);
  s.endReason = 'forfeit';
  events.push({ t: 'end', winner: s.winner, reason: 'forfeit' });
  return { state: s, events };
}

function resolveReplace(ctx: Ctx, choices: [SideChoice, SideChoice]) {
  const s = ctx.s;
  for (const side of [0, 1] as SideId[]) {
    for (const slot of s.needsReplace[side]) {
      const ch = choices[side][slot];
      if (ch.type === 'switch') doSwitch(ctx, { side, slot }, ch.to);
    }
  }
  s.needsReplace = [[], []];
  s.phase = 'choose';
  s.turn++;
  ctx.ev.push({ t: 'turn', turn: s.turn });
}

function resolveTurn(ctx: Ctx, choices: [SideChoice, SideChoice]) {
  const s = ctx.s;
  for (const side of s.sides) for (const c of side.team) c.protectedThisTurn = false;

  const actions: Action[] = [];
  for (const side of [0, 1] as SideId[]) {
    choices[side].forEach((ch, slot) => {
      const pos = { side, slot };
      const c = ctx.creature(pos);
      if (!c || ch.type === 'pass') return;
      actions.push({ kind: ch.type === 'switch' ? 'switch' : 'move', pos, uid: c.uid, choice: ch, priority: 0, speed: 0, tie: 0 });
    });
  }

  // 1. Switches first (faster creature switches first, random ties).
  const switches = actions.filter((a) => a.kind === 'switch');
  for (const a of switches) {
    a.speed = effectiveSpeed(ctx.creature(a.pos)!, ctx.dex, s.weather?.type ?? null);
    a.tie = ctx.rng.next();
  }
  switches.sort((a, b) => b.speed - a.speed || a.tie - b.tie);
  for (const a of switches) {
    if (a.choice.type === 'switch') doSwitch(ctx, a.pos, a.choice.to);
  }

  // 2. Moves: priority, then speed, ties random.
  const moves = actions.filter((a) => a.kind === 'move');
  for (const a of moves) {
    const c = ctx.creature(a.pos)!;
    a.priority = selectedMove(ctx, c, a.choice).priority;
    // Prankster: status moves gain +1 priority. Gale Wings: Flying moves at full HP too.
    const sel = selectedMove(ctx, c, a.choice);
    if (c.ability === 'prankster' && sel.category === 'status') a.priority += 1;
    if (c.ability === 'gale-wings' && sel.type === 'Flying' && c.hp === c.maxHp) a.priority += 1;
    // Triage: healing moves gain +3 priority.
    if (c.ability === 'triage' && sel.heal) a.priority += 3;
    // Custap Berry: while the holder is at 1/4 max HP or less, its move gains priority once.
    if (ctx.item(c)?.effect.kind === 'custapBerry' && c.hp * 4 <= c.maxHp) {
      a.priority += 1;
      consumeItem(ctx, c, a.pos, 'custap');
    }
    a.speed = effectiveSpeed(c, ctx.dex, s.weather?.type ?? null);
    a.tie = ctx.rng.next();
  }
  moves.sort((a, b) => b.priority - a.priority || b.speed - a.speed || a.tie - b.tie);
  for (const a of moves) {
    if (ctx.ended) return;
    const c = ctx.creature(a.pos);
    if (!c || c.uid !== a.uid) continue;
    runMove(ctx, a.pos, c, a.choice as Extract<SlotChoice, { type: 'move' }>);
  }
  if (ctx.ended) return;

  endOfTurn(ctx);
  if (ctx.ended) return;

  // Forced replacements.
  let anyReplace = false;
  for (const side of [0, 1] as SideId[]) {
    const sd = s.sides[side];
    let reserves = switchTargets(s, side).length;
    const needs: number[] = [];
    sd.active.forEach((idx, slot) => {
      if (idx === null || !sd.team[idx].fainted) return;
      if (reserves > 0) {
        needs.push(slot);
        reserves--;
      } else {
        sd.active[slot] = null;
      }
    });
    s.needsReplace[side] = needs;
    if (needs.length) anyReplace = true;
  }
  if (anyReplace) {
    s.phase = 'replace';
  } else {
    s.turn++;
    ctx.ev.push({ t: 'turn', turn: s.turn });
  }
}

function selectedMove(ctx: Ctx, c: BattleCreature, choice: SlotChoice): MoveData {
  if (choice.type !== 'move' || mustStruggle(c, ctx.dex)) return STRUGGLE;
  return ctx.dex.moves[c.moves[choice.move].id];
}

function resetVolatiles(c: BattleCreature) {
  c.boosts = emptyBoosts();
  c.choiceLock = null;
  c.protectCount = 0;
  c.protectedThisTurn = false;
  c.charging = null;
  c.recharge = false;
}

function doSwitch(ctx: Ctx, pos: Pos, teamIndex: number) {
  const side = ctx.s.sides[pos.side];
  const outIdx = side.active[pos.slot];
  if (outIdx !== null) {
    const out = side.team[outIdx];
    resetVolatiles(out);
    // Switch-out abilities.
    if (out.ability === 'regenerator' && out.hp > 0) {
      const amount = Math.min(out.maxHp - out.hp, Math.max(1, Math.floor(out.maxHp / 3)));
      if (amount > 0) {
        out.hp += amount;
        out.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos, ability: out.ability, name: 'Regenerator' });
        ctx.ev.push({ t: 'heal', target: pos, amount, hp: out.hp, maxHp: out.maxHp, source: 'item' });
      }
    }
    if (out.ability === 'natural-cure' && out.status) {
      const cured = out.status;
      out.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: out.ability, name: 'Natural Cure' });
      out.status = null;
      out.sleepTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: cured });
    }
  }
  side.active[pos.slot] = teamIndex;
  const c = side.team[teamIndex];
  resetVolatiles(c);
  c.revealed.seen = true;
  ctx.ev.push(switchEvent(pos, c));
  onEntry(ctx, pos, c);
}

/** Mega Evolution / Primal Reversion: the species' stone (or orb) transforms it on entry,
 * once per side per battle. HP stays as it is; stats, types and ability switch to the forme's. */
function tryMega(ctx: Ctx, pos: Pos, c: BattleCreature) {
  const item = ctx.item(c);
  if (!item || item.effect.kind !== 'megaStone' || ctx.s.mega[pos.side]) return;
  const mega = MEGAS[item.effect.form];
  if (!mega || mega.base !== c.species) return;
  ctx.s.mega[pos.side] = true;
  c.species = mega.id;
  c.name = mega.name;
  c.types = [...mega.types] as typeof c.types;
  const stats = calcStats(mega.baseStats);
  c.stats = { hp: c.stats.hp, atk: stats.atk, def: stats.def, spa: stats.spa, spd: stats.spd, spe: stats.spe };
  c.ability = mega.ability;
  c.revealed.ability = false;
  ctx.ev.push({ t: 'mega', pos, species: mega.id, name: mega.name });
}

/** Entry abilities: weather setters and Intimidate; plus Mega/Primal transformation on entry. */
function onEntry(ctx: Ctx, pos: Pos, c: BattleCreature) {
  tryMega(ctx, pos, c);
  const weather: Record<string, WeatherName> = {
    drizzle: 'downpour', drought: 'heatwave', 'sand-stream': 'duststorm', 'snow-warning': 'frostfall',
    'primordial-sea': 'downpour', 'desolate-land': 'heatwave',
  };
  const w = weather[c.ability];
  if (w) {
    setWeather(ctx, pos, w);
    c.revealed.ability = true;
  }
  // Gen 8 signature entry boosts.
  if (c.ability === 'intrepid-sword') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Intrepid Sword' });
    applyBoosts(ctx, c, pos, { atk: 1 }, true);
  }
  if (c.ability === 'dauntless-shield') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Dauntless Shield' });
    applyBoosts(ctx, c, pos, { def: 1 }, true);
  }
  if (c.ability === 'intimidate') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: 'intimidate', name: 'Intimidate' });
    for (const fpos of ctx.activePositions()) {
      if (fpos.side === pos.side) continue;
      applyBoosts(ctx, ctx.creature(fpos)!, fpos, { atk: -1 }, false);
    }
  }
}

// ---------------------------------------------------------------------------
// Moves

function roll(ctx: Ctx, num: number, den: number, force: boolean | undefined): boolean {
  if (force !== undefined) return force;
  return ctx.rng.chance(num, den);
}

function resolveTargets(ctx: Ctx, pos: Pos, move: MoveData, choice: Extract<SlotChoice, { type: 'move' }>): Pos[] | null {
  const foe = foeOf(pos.side);
  const n = ctx.s.activeCount;
  const foes: Pos[] = [];
  for (let slot = 0; slot < n; slot++) if (ctx.creature({ side: foe, slot })) foes.push({ side: foe, slot });
  const allyPos: Pos | null = n > 1 && ctx.creature({ side: pos.side, slot: 1 - pos.slot }) ? { side: pos.side, slot: 1 - pos.slot } : null;
  switch (move.target) {
    case 'self':
      return [pos];
    case 'field':
      return [];
    case 'ally':
      return allyPos ? [allyPos] : null;
    case 'allOpponents':
      return foes.length ? foes : null;
    case 'allAdjacent': {
      const t = [...foes];
      if (allyPos) t.push(allyPos);
      return t.length ? t : null;
    }
    case 'opponent': {
      const wanted = n > 1 && choice.target !== undefined ? choice.target : 0;
      const hit = foes.find((f) => f.slot === wanted);
      if (hit) return [hit];
      // Chosen target fainted or is missing: retarget the other opponent.
      return foes.length ? [foes[0]] : null;
    }
  }
}

function runMove(ctx: Ctx, pos: Pos, user: BattleCreature, choice: Extract<SlotChoice, { type: 'move' }>) {
  const { opts } = ctx;
  // Status checks before moving. A creature that cannot act also loses its charge / recharge.
  if (user.status === 'sleep') {
    if (user.sleepTurns > 0 && opts.forceStatusAct !== true) {
      // Early Bird: sleep counts down twice as fast.
      user.sleepTurns -= user.ability === 'early-bird' ? 2 : 1;
      user.charging = null;
      user.recharge = false;
      ctx.ev.push({ t: 'cant', pos, reason: 'sleep' });
      user.protectCount = 0;
      return;
    }
    user.status = null;
    user.sleepTurns = 0;
    ctx.ev.push({ t: 'cure', target: pos, status: 'sleep' });
  } else if (user.status === 'freeze') {
    const thaw = opts.forceStatusAct ?? ctx.rng.chance(1, 5);
    if (!thaw) {
      user.charging = null;
      user.recharge = false;
      ctx.ev.push({ t: 'cant', pos, reason: 'freeze' });
      user.protectCount = 0;
      return;
    }
    user.status = null;
    ctx.ev.push({ t: 'cure', target: pos, status: 'freeze' });
  } else if (user.status === 'paralysis') {
    const stopped = opts.forceStatusAct === undefined ? ctx.rng.chance(1, 4) : !opts.forceStatusAct;
    if (stopped) {
      user.charging = null;
      user.recharge = false;
      ctx.ev.push({ t: 'cant', pos, reason: 'paralysis' });
      user.protectCount = 0;
      return;
    }
  }

  // Hyper Beam: the turn after use is spent recharging (any chosen move is skipped).
  if (user.recharge) {
    user.recharge = false;
    ctx.ev.push({ t: 'cant', pos, reason: 'recharge' });
    user.protectCount = 0;
    return;
  }

  let struggling = mustStruggle(user, ctx.dex);
  // Leppa Berry: when the holder would Struggle, the first empty move gains PP instead.
  if (struggling) {
    const uItem = ctx.item(user);
    if (uItem?.effect.kind === 'leppaBerry') {
      const empty = user.moves.find((m) => m.pp === 0 && m.maxPp > 0);
      if (empty) {
        consumeItem(ctx, user, pos, 'herb');
        empty.pp = Math.min(empty.maxPp, empty.pp + uItem.effect.amount);
        struggling = false;
      }
    }
  }
  let move: MoveData;
  let release = false; // releasing a stored charge: PP was already spent on the charge turn
  if (struggling) {
    move = STRUGGLE;
    user.charging = null;
  } else if (user.charging) {
    move = ctx.dex.moves[user.charging]!;
    user.charging = null;
    release = true;
  } else {
    move = ctx.dex.moves[user.moves[choice.move].id];
  }

  const spend = (bm: BattleCreature['moves'][number]) => {
    bm.pp = Math.max(0, bm.pp - 1);
    if (!user.revealed.moves.includes(bm.id)) user.revealed.moves.push(bm.id);
    const item = ctx.item(user);
    const lockable = item?.effect.kind === 'choiceAtk' || item?.effect.kind === 'choiceSpe' || item?.effect.kind === 'choiceSpa';
    if (lockable && user.choiceLock === null) user.choiceLock = bm.id;
  };

  if (!struggling && !release) {
    const bm = user.moves[choice.move];
    // Charge moves: the first turn only charges (skipped in sunny weather for Solar Beam,
    // or once per battle by a Power Herb).
    const chargeTurn = !!move.charge && !(move.sunSkip && ctx.s.weather?.type === 'heatwave');
    const powerHerb = chargeTurn && ctx.item(user)?.effect.kind === 'powerHerb';
    if (chargeTurn && !powerHerb) {
      spend(bm);
      const targets = resolveTargets(ctx, pos, move, choice);
      ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: targets ?? [] });
      user.charging = move.id;
      ctx.ev.push({ t: 'charge', pos, move: move.id, name: move.name });
      return;
    }
    spend(bm);
    if (chargeTurn && powerHerb) consumeItem(ctx, user, pos, 'herb'); // the charge is skipped entirely
  }

  const targets = resolveTargets(ctx, pos, move, choice);
  ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: targets ?? [] });

  if (move.protect) {
    const ok = user.protectCount === 0 || roll(ctx, 1, Math.pow(3, user.protectCount), undefined);
    if (ok) {
      user.protectedThisTurn = true;
      user.protectCount++;
      ctx.ev.push({ t: 'protect', pos });
    } else {
      user.protectCount = 0;
      ctx.ev.push({ t: 'fail', pos });
    }
    return;
  }
  user.protectCount = 0;

  if (targets === null) {
    ctx.ev.push({ t: 'fail', pos, reason: 'no target' });
    return;
  }
  if (move.target === 'field') {
    if (move.weather) setWeather(ctx, pos, move.weather);
    return;
  }

  const damaging = move.category !== 'status';
  const spread = damaging && targets.length > 1;
  // Libero / Protean: the creature becomes the type of the move it uses.
  if (!struggling && !move.typeless && user.ability && (user.ability === 'libero' || user.ability === 'protean') && !user.types.includes(move.type)) {
    user.types = [move.type];
    user.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: user.ability, name: ABILITY_NAME(user.ability) });
  }
  let totalDamage = 0;
  let hitAny = false;
  let drainOoze = false; // a Liquid Ooze target was drained: the user is hurt instead of healed

  for (const tpos of targets) {
    const target = ctx.creature(tpos);
    if (!target) continue;
    const isSelf = tpos.side === pos.side && tpos.slot === pos.slot;
    if (!isSelf && target.protectedThisTurn) {
      ctx.ev.push({ t: 'protected', target: tpos });
      continue;
    }
    // Semi-invulnerability: while a charge move with an invulnerability state is charging
    // (Fly, Dig, Dive, ...), only moves whose chargeHit list includes that state can hit it
    // (Gust/Twister vs air, Earthquake/Magnitude vs ground, Surf/Whirlpool vs water).
    const invuln = !isSelf && target.charging && !move.typeless ? ctx.dex.moves[target.charging]?.chargeState : undefined;
    if (invuln && !move.chargeHit?.includes(invuln)) {
      ctx.ev.push({ t: 'immune', target: tpos });
      continue;
    }
    if (!isSelf && move.accuracy !== true && !opts.forceHit) {
      const stage = clampStage(user.boosts.accuracy - target.boosts.evasion);
      const uItem = ctx.item(user);
      const dItem = ctx.item(target);
      const uAcc = uItem?.effect.kind === 'accuracyAmp' ? uItem.effect.multiplier : 1;
      let dEvade = dItem?.effect.kind === 'evasion' ? dItem.effect.fraction : 1;
      // Sand Veil / Snow Cloak: a 20% miss chance while their weather is active.
      if (target.ability === 'sand-veil' && ctx.s.weather?.type === 'duststorm') dEvade *= 0.8;
      if (target.ability === 'snow-cloak' && ctx.s.weather?.type === 'frostfall') dEvade *= 0.8;
      // Hustle: physical moves have 0.8x accuracy.
      const uHustle = user.ability === 'hustle' && move.category === 'physical' ? 0.8 : 1;
      const acc = Math.floor(move.accuracy * accuracyStageMultiplier(stage) * uAcc * dEvade * uHustle);
      if (ctx.rng.int(100) >= acc) {
        ctx.ev.push({ t: 'miss', pos, target: tpos });
        // Blunder Policy: Speed +2 once when the holder's move misses.
        const blunder = ctx.item(user);
        if (blunder?.effect.kind === 'blunderPolicy') {
          consumeItem(ctx, user, pos, 'boost');
          applyBoosts(ctx, user, pos, { spe: 2 }, true);
        }
        continue;
      }
    }

    if (damaging) {
      let eff = move.typeless ? 1 : typeEffectiveness(move.type, target.types);
      // Good as Gold / Dazzling / Queenly Majesty: status moves and priority moves cannot hit.
      if (target.ability === 'good-as-gold' && move.category === 'status') {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'good-as-gold', name: 'Good as Gold' });
        ctx.ev.push({ t: 'immune', target: tpos });
        continue;
      }
      if (move.priority > 0 && (target.ability === 'dazzling' || target.ability === 'queenly-majesty')) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: target.ability, name: ABILITY_NAME(target.ability) });
        ctx.ev.push({ t: 'immune', target: tpos });
        continue;
      }
      // Ability immunities (with their secondary effects where implemented).
      const absorbHeal = (ability: string) => {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability, name: ABILITY_NAME(target.ability) });
        if (target.ability === 'water-absorb' || target.ability === 'volt-absorb' || target.ability === 'dry-skin') {
          const amount = Math.min(target.maxHp - target.hp, Math.floor(target.maxHp / 4));
          if (amount > 0) {
            target.hp += amount;
            ctx.ev.push({ t: 'heal', target: tpos, amount, hp: target.hp, maxHp: target.maxHp, source: 'item' });
          }
        } else {
          applyBoosts(ctx, target, tpos, target.ability === 'motor-drive' ? { spe: 1 } : target.ability === 'lightning-rod' || target.ability === 'storm-drain' ? { spa: 1 } : target.ability === 'well-baked-body' ? { def: 1 } : { atk: 1 }, false);
        }
      };
      const immuneTo = (t: TypeName): boolean => {
        switch (target.ability) {
          case 'levitate': return t === 'Ground';
          case 'flash-fire': return t === 'Fire';
          case 'water-absorb': case 'storm-drain': case 'dry-skin': return t === 'Water';
          case 'well-baked-body': return t === 'Dark';
          case 'earth-eater': return t === 'Ground';
          case 'volt-absorb': case 'motor-drive': case 'lightning-rod': return t === 'Electric';
          case 'sap-sipper': return t === 'Grass';
          default: return false;
        }
      };
      if (!move.typeless && immuneTo(move.type)) {
        ctx.ev.push({ t: 'immune', target: tpos });
        absorbHeal(target.ability!);
        continue;
      }
      // Air Balloon: immune to Ground moves while held; the balloon pops when hit (a Ground
      // move pops it without dealing damage; non-Ground hits pop it after dealing damage).
      const balloon = ctx.item(target)?.effect.kind === 'airBalloon';
      if (eff === 0 || (balloon && move.type === 'Ground')) {
        ctx.ev.push({ t: 'immune', target: tpos });
        if (balloon && move.type === 'Ground') consumeItem(ctx, target, tpos, 'pop');
        continue;
      }
      // Wonder Guard: only super-effective hits connect.
      if (target.ability === 'wonder-guard' && eff <= 1) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'wonder-guard', name: 'Wonder Guard' });
        ctx.ev.push({ t: 'immune', target: tpos });
        continue;
      }
      const [cn, cd] = critOdds((move.critStage ?? 0) + (ctx.item(user)?.effect.kind === 'critBonus' ? 1 : 0));
      const critBlocked = target.ability === 'battle-armor' || target.ability === 'shell-armor';
      // Merciless: always crits poisoned targets.
      const merciless = target.status === 'poison' && user.ability === 'merciless';
      const crit = (opts.forceCrit ?? (merciless ? true : ctx.rng.chance(cn, cd))) && !critBlocked;
      const dmgRoll = opts.forceRoll ?? ctx.rng.range(85, 100);
      // Resist berries (halve one super-effective hit) and Kee/Maranga (halve one physical/special hit)
      // are consumed by the hit they weaken.
      let berryHalved = false;
      const tPre = ctx.item(target);
      if (tPre?.effect.kind === 'resistBerry' && tPre.effect.type === move.type && eff > 1) {
        consumeItem(ctx, target, tpos, 'resist');
        berryHalved = true;
      } else if (tPre?.effect.kind === 'onceHalf' && tPre.effect.side === (move.category === 'physical' ? 'physical' : 'special')) {
        consumeItem(ctx, target, tpos, 'resist');
        berryHalved = true;
      }
      const result = calcDamage({
        attacker: { ...user, item: ctx.item(user) },
        defender: { ...target, item: ctx.item(target) },
        move: move.chargeHitDouble && invuln ? { ...move, power: move.power * 2 } : move,
        crit,
        roll: dmgRoll,
        spread,
        weather: ctx.s.weather?.type ?? null,
      });
      let dmg = result.damage;
      if (berryHalved) dmg = Math.floor(dmg / 2);
      // Multiscale/Shadow Shield halve damage at full HP; Ice Scales halves special damage;
      // Purifying Salt halves Ghost damage; Water Bubble halves Water damage.
      if ((target.ability === 'multiscale' || target.ability === 'shadow-shield') && target.hp === target.maxHp) {
        dmg = Math.floor(dmg / 2);
        target.revealed.ability = true;
      }
      if (target.ability === 'ice-scales' && move.category === 'special') {
        dmg = Math.floor(dmg / 2);
        target.revealed.ability = true;
      }
      if (target.ability === 'purifying-salt' && move.type === 'Ghost') {
        dmg = Math.floor(dmg / 2);
        target.revealed.ability = true;
      }
      if (target.ability === 'water-bubble' && move.type === 'Water') {
        dmg = Math.floor(dmg / 2);
        target.revealed.ability = true;
      }
      const tItem = ctx.item(target);
      let survived = false;
      if (tItem?.effect.kind === 'focusSurvive' && target.hp === target.maxHp && dmg >= target.hp) {
        dmg = target.hp - 1;
        survived = true;
      } else if (tItem?.effect.kind === 'chanceSurvive' && dmg >= target.hp
        && roll(ctx, Math.round(tItem.effect.fraction * 100), 100, opts.forceSurvive)) {
        dmg = target.hp - 1;
        survived = false; // Focus Band is not consumed and can trigger again
        ctx.ev.push({ t: 'item', pos: tpos, item: tItem.id, name: tItem.name, effect: 'survive' });
      } else if (target.ability === 'sturdy' && target.hp === target.maxHp && dmg >= target.hp) {
        dmg = target.hp - 1;
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'sturdy', name: 'Sturdy' });
      }
      dmg = Math.min(dmg, target.hp);
      target.hp -= dmg;
      totalDamage += dmg;
      hitAny = true;
      ctx.ev.push({ t: 'damage', target: tpos, amount: dmg, hp: target.hp, maxHp: target.maxHp, source: 'move', crit, effectiveness: eff, spread });
      // Liquid Ooze: the drainer takes the damage it would have healed.
      if (move.drain && dmg > 0 && target.ability === 'liquid-ooze' && !user.fainted) {
        drainOoze = true;
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'liquid-ooze', name: 'Liquid Ooze' });
      }
      if (survived) {
        consumeItem(ctx, target, tpos, 'survive');
      }
      // The balloon pops on any hit that deals damage (after a non-Ground hit lands).
      if (ctx.item(target)?.effect.kind === 'airBalloon' && dmg > 0) consumeItem(ctx, target, tpos, 'pop');
      // Rocky Helmet (contact ≈ physical) and Jaboca/Rowap: the attacker loses max HP.
      const after = ctx.item(target);
      if (after?.effect.kind === 'hurtAttacker' && dmg > 0
        && after.effect.side === (move.category === 'physical' ? 'physical' : 'special')) {
        target.revealed.item = true;
        hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp * after.effect.fraction)), 'item');
      }
      // Enigma Berry: heal 1/4 max HP after a super-effective hit.
      const enigma = ctx.item(target);
      if (eff > 1 && enigma?.effect.kind === 'superEffectiveHeal') {
        consumeItem(ctx, target, tpos, 'pinchHeal');
        const amount = Math.min(target.maxHp - target.hp, Math.floor(target.maxHp * enigma.effect.fraction));
        if (amount > 0) {
          target.hp += amount;
          ctx.ev.push({ t: 'heal', target: tpos, amount, hp: target.hp, maxHp: target.maxHp, source: 'item' });
        }
      }
      // Weakness Policy / Absorb Bulb / Cell Battery / Luminous Moss: stat boosts after a matching hit.
      const hitItem = ctx.item(target);
      if (hitItem?.effect.kind === 'weaknessPolicy' && eff > 1) {
        consumeItem(ctx, target, tpos, 'boost');
        applyBoosts(ctx, target, tpos, hitItem.effect.boosts, false);
      } else if (hitItem?.effect.kind === 'hitBoost' && hitItem.effect.type === move.type) {
        consumeItem(ctx, target, tpos, 'boost');
        applyBoosts(ctx, target, tpos, hitItem.effect.boosts, false);
      }
      // A fire attack thaws a frozen target.
      if (target.status === 'freeze' && move.type === 'Fire' && target.hp > 0) {
        target.status = null;
        ctx.ev.push({ t: 'cure', target: tpos, status: 'freeze' });
      }
      if (checkFaint(ctx, target, tpos)) {
        // Moxie: +1 Attack per knockout. Beast Boost: +1 highest offensive stat.
        if (!user.fainted && (user.ability === 'moxie' || user.ability === 'beast-boost' || user.ability === 'chilling-neigh')) {
          const boost: Partial<Boosts> = user.ability === 'moxie' ? { atk: 1 } : user.ability === 'chilling-neigh' ? { spe: 1 }
            : user.stats.spa >= user.stats.atk ? { spa: 1 } : { atk: 1 };
          user.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos, ability: user.ability, name: ABILITY_NAME(user.ability) });
          applyBoosts(ctx, user, pos, boost, true);
        }
        // Aftermath: the attacker loses 1/4 of its max HP (contact ≈ physical).
        if (!user.fainted && target.ability === 'aftermath' && move.category === 'physical') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: 'aftermath', name: 'Aftermath' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(target.maxHp / 4)), 'item');
        }
        continue;
      }
      pinchCheck(ctx, target, tpos);
      // Anger Point: maximized Attack after taking a critical hit.
      if (crit && dmg > 0 && target.ability === 'anger-point' && !target.fainted) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'anger-point', name: 'Anger Point' });
        applyBoosts(ctx, target, tpos, { atk: 12 }, false); // maximized (clamped to +6)
      }
      // Hit-trigger abilities (Stamina, Weak Armor, contact punishers).
      const hitAbility = target.ability;
      if (dmg > 0 && hitAbility) {
        if (hitAbility === 'stamina') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Stamina' });
          applyBoosts(ctx, target, tpos, { def: 1 }, false);
        } else if (hitAbility === 'berserk' && target.hp * 2 <= target.maxHp) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Berserk' });
          applyBoosts(ctx, target, tpos, { spa: 1 }, false);
        } else if (hitAbility === 'water-compaction' && move.type === 'Water') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Water Compaction' });
          applyBoosts(ctx, target, tpos, { def: 2 }, false);
        } else if (hitAbility === 'weak-armor' && move.category === 'physical') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Weak Armor' });
          applyBoosts(ctx, target, tpos, { spe: 1, def: -1 }, false);
        } else if (move.category === 'physical' && (hitAbility === 'flame-body' || hitAbility === 'static' || hitAbility === 'poison-point')) {
          const status: StatusName = hitAbility === 'flame-body' ? 'burn' : hitAbility === 'static' ? 'paralysis' : 'poison';
          if (roll(ctx, 30, 100, opts.forceSecondary) && !user.fainted && !user.status) {
            target.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: ABILITY_NAME(hitAbility) });
            tryStatus(ctx, user, pos, status, false);
          }
        } else if (move.category === 'physical' && hitAbility === 'gooey' && !user.fainted) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Gooey' });
          applyBoosts(ctx, user, pos, { spe: -1 }, false);
        } else if (move.category === 'physical' && hitAbility === 'iron-barbs') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Iron Barbs' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 8)), 'item');
        } else if (hitAbility === 'sand-spit' && move.type === 'Ground') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Sand Spit' });
          setWeather(ctx, pos, 'duststorm');
        } else if (move.category === 'physical' && hitAbility === 'gooey' && !user.fainted) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Gooey' });
          applyBoosts(ctx, user, pos, { spe: -1 }, false);
        } else if (move.category === 'physical' && hitAbility === 'rough-skin') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Rough Skin' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 8)), 'item');
        }
      }
      // Secondary effects. Covert Cloak shields the holder from a move's additional effects.
      const cloak = ctx.item(target)?.effect.kind === 'covertCloak';
      const grace = user.ability === 'serene-grace';
      // Sheer Force removes the additional effects of boosted moves.
      const sheer = user.ability === 'sheer-force' && (move.status || move.boosts);
      if (move.status && !cloak && !sheer) {
        let ch = move.statusChance ?? 100;
        if (grace) ch = Math.min(100, ch * 2);
        if (roll(ctx, ch, 100, ch >= 100 ? true : opts.forceSecondary)) tryStatus(ctx, target, tpos, move.status, false);
      }
      if (move.boosts && !cloak && !sheer) {
        let ch = move.boostChance ?? 100;
        if (grace) ch = Math.min(100, ch * 2);
        if (roll(ctx, ch, 100, ch >= 100 ? true : opts.forceSecondary)) applyBoosts(ctx, target, tpos, move.boosts, false);
      }
    } else {
      hitAny = true;
      if (move.status) tryStatus(ctx, target, tpos, move.status, true);
      if (move.boosts) applyBoosts(ctx, target, tpos, move.boosts, false);
      if (move.heal) {
        const amount = Math.min(target.maxHp - target.hp, Math.floor(target.maxHp * move.heal));
        if (amount > 0) {
          target.hp += amount;
          ctx.ev.push({ t: 'heal', target: tpos, amount, hp: target.hp, maxHp: target.maxHp, source: 'move' });
        } else {
          ctx.ev.push({ t: 'fail', pos: tpos, reason: 'full HP' });
        }
      }
    }
    if (ctx.ended) return;
  }

  if (ctx.ended || user.fainted) return;
  // After-move effects on the user.
  if (damaging && totalDamage > 0) {
    if (move.drain) {
      // Liquid Ooze: the user takes the amount it would have healed instead.
      if (drainOoze) {
        const ooze = Math.max(1, Math.floor(totalDamage * move.drain));
        hurt(ctx, user, pos, ooze, 'poison');
      } else {
        // Big Root amplifies drain moves by 30%.
        const rootItem = ctx.item(user);
        const bigRoot = rootItem?.effect.kind === 'drainAmp' ? rootItem.effect.multiplier : 1;
        const amount = Math.min(user.maxHp - user.hp, Math.max(1, Math.floor(totalDamage * move.drain * bigRoot)));
        if (amount > 0) {
          user.hp += amount;
          ctx.ev.push({ t: 'heal', target: pos, amount, hp: user.hp, maxHp: user.maxHp, source: 'drain' });
        }
      }
    }
    if (move.recoil && user.ability !== 'rock-head') hurt(ctx, user, pos, Math.max(1, Math.floor(totalDamage * move.recoil)), 'recoil');
    // Shell Bell: heals a fraction of the damage dealt that move.
    const bell = ctx.item(user);
    if (bell?.effect.kind === 'shellBell' && !user.fainted) {
      const amount = Math.min(user.maxHp - user.hp, Math.max(1, Math.floor(totalDamage * bell.effect.fraction)));
      if (amount > 0) {
        user.hp += amount;
        user.revealed.item = true;
        ctx.ev.push({ t: 'heal', target: pos, amount, hp: user.hp, maxHp: user.maxHp, source: 'item' });
      }
    }
  }
  if (struggling && !user.fainted) hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 4)), 'struggle');
  if (hitAny && move.selfBoosts && !user.fainted) applyBoosts(ctx, user, pos, move.selfBoosts, true);
  const uItem = ctx.item(user);
  if (damaging && totalDamage > 0 && uItem?.effect.kind === 'powerRecoil' && !user.fainted) {
    user.revealed.item = true;
    const amount = Math.max(1, Math.floor(user.maxHp * uItem.effect.recoil));
    ctx.ev.push({ t: 'item', pos, item: uItem.id, name: uItem.name, effect: 'recoil' });
    hurt(ctx, user, pos, amount, 'item');
  }
  // Recharge moves: the user cannot act on the next turn (if it is still around).
  if (move.recharge && !user.fainted) user.recharge = true;
}

function setWeather(ctx: Ctx, pos: Pos, w: WeatherName) {
  if (ctx.s.weather?.type === w) {
    ctx.ev.push({ t: 'fail', pos, reason: 'weather already active' });
    return;
  }
  // Damp/Heat/Smooth/Icy Rock extend the summoner's weather to 8 turns.
  const setter = ctx.creature(pos);
  const rock = setter ? ctx.item(setter) : null;
  const extended = rock?.effect.kind === 'weatherRock' && rock.effect.weather === w;
  ctx.s.weather = { type: w, turns: extended ? WEATHER_TURNS + 3 : WEATHER_TURNS };
  ctx.ev.push({ t: 'weather', weather: w, reason: 'start' });
}

/** Non-move damage (recoil, residual). Returns true if the creature fainted. */
function hurt(ctx: Ctx, c: BattleCreature, pos: Pos, amount: number, source: DamageSource): boolean {
  if (c.fainted) return true;
  // Magic Guard only ever takes damage from moves.
  if (c.ability === 'magic-guard' && source !== 'move') return false;
  const dmg = Math.min(c.hp, amount);
  c.hp -= dmg;
  ctx.ev.push({ t: 'damage', target: pos, amount: dmg, hp: c.hp, maxHp: c.maxHp, source });
  if (checkFaint(ctx, c, pos)) return true;
  pinchCheck(ctx, c, pos);
  return false;
}

function checkFaint(ctx: Ctx, c: BattleCreature, pos: Pos): boolean {
  if (c.hp > 0) return false;
  c.hp = 0;
  c.fainted = true;
  c.status = null;
  ctx.ev.push({ t: 'faint', pos, uid: c.uid });
  checkWin(ctx);
  return true;
}

function checkWin(ctx: Ctx) {
  const s = ctx.s;
  const alive = s.sides.map((sd) => sd.team.some((c) => !c.fainted));
  if (alive[0] && alive[1]) return;
  s.phase = 'ended';
  if (alive[0] || alive[1]) {
    s.winner = alive[0] ? 0 : 1;
    s.endReason = 'faint';
  } else {
    s.winner = null;
    s.endReason = 'draw';
  }
  ctx.ev.push({ t: 'end', winner: s.winner, reason: s.endReason });
}

function consumeItem(ctx: Ctx, c: BattleCreature, pos: Pos, effect: 'survive' | 'pinchHeal' | 'cure' | 'resist' | 'pop' | 'boost' | 'custap' | 'herb') {
  const item = ctx.item(c);
  if (!item) return;
  c.item = null;
  c.revealed.item = true;
  ctx.ev.push({ t: 'item', pos, item: item.id, name: item.name, effect });
}

function pinchCheck(ctx: Ctx, c: BattleCreature, pos: Pos) {
  const item = ctx.item(c);
  if (!item || c.fainted) return;
  const heal = (amount: number, effect: 'pinchHeal') => {
    const healed = Math.min(c.maxHp - c.hp, amount);
    if (healed <= 0) return;
    consumeItem(ctx, c, pos, effect);
    c.hp += healed;
    ctx.ev.push({ t: 'heal', target: pos, amount: healed, hp: c.hp, maxHp: c.maxHp, source: 'item' });
  };
  // HP berries trigger when the holder's HP drops below their threshold after damage.
  // Gluttony: stat-boost and power-restoring berries trigger at half HP instead.
  const hungry = c.ability === 'gluttony' ? 2 : 1;
  const atOrBelow = (threshold: number) => c.hp * Math.round(1 / (threshold * hungry)) <= c.maxHp;
  if (item.effect.kind === 'pinchHeal' && c.hp * 2 <= c.maxHp) heal(Math.floor(c.maxHp * item.effect.fraction), 'pinchHeal');
  else if (item.effect.kind === 'healTrigger' && atOrBelow(item.effect.threshold)) heal(Math.floor(c.maxHp * item.effect.fraction), 'pinchHeal');
  else if (item.effect.kind === 'healFixed' && c.hp * 2 <= c.maxHp) heal(item.effect.amount, 'pinchHeal');
  // Stat-boost berries trigger when the holder's HP drops below their threshold.
  if (item.effect.kind === 'pinchBoost' && atOrBelow(item.effect.threshold)) {
    consumeItem(ctx, c, pos, 'boost');
    applyBoosts(ctx, c, pos, item.effect.boosts, false);
  }
}

export function statusImmune(c: BattleCreature, status: StatusName, weather: WeatherName | null): boolean {
  // Ability gates (Insomnia, Limber, Immunity, Water Veil, Magma Armor).
  const abilityBlock: Record<StatusName, string[]> = {
    sleep: ['insomnia', 'vital-spirit'],
    paralysis: ['limber'],
    poison: ['immunity'],
    burn: ['water-veil'],
    freeze: ['magma-armor'],
  };
  if (c.ability && abilityBlock[status].includes(c.ability)) return true;
  // Leaf Guard: no status while the sun is up. Pastel Veil: no poison.
  // Purifying Salt: no status at all; Water Bubble: no burn.
  if (c.ability === 'leaf-guard' && weather === 'heatwave') return true;
  if (c.ability === 'pastel-veil' && status === 'poison') return true;
  if (c.ability === 'purifying-salt') return true;
  if (c.ability === 'water-bubble' && status === 'burn') return true;
  switch (status) {
    case 'burn':
      return c.types.includes('Fire');
    case 'freeze':
      return c.types.includes('Ice') || weather === 'heatwave';
    case 'poison':
      return c.types.includes('Poison') || c.types.includes('Steel');
    case 'paralysis':
      return c.types.includes('Electric');
    case 'sleep':
      return false;
  }
}

function tryStatus(ctx: Ctx, c: BattleCreature, pos: Pos, status: StatusName, announceFail: boolean) {
  if (c.fainted) return;
  if (c.status || statusImmune(c, status, ctx.s.weather?.type ?? null)) {
    if (announceFail) ctx.ev.push({ t: 'fail', pos, reason: c.status ? 'already has a status' : 'immune' });
    return;
  }
  c.status = status;
  if (status === 'sleep') c.sleepTurns = ctx.rng.range(1, 3);
  ctx.ev.push({ t: 'status', target: pos, status });
  // Cure berries trigger the moment the status lands (before any end-of-turn chip damage).
  const item = ctx.item(c);
  if (item?.effect.kind === 'cureStatus' && (item.effect.status === 'any' || item.effect.status === status)) {
    consumeItem(ctx, c, pos, 'cure');
    c.status = null;
    c.sleepTurns = 0;
    ctx.ev.push({ t: 'cure', target: pos, status });
  }
}

function applyBoosts(ctx: Ctx, c: BattleCreature, pos: Pos, boosts: Partial<Boosts>, fromSelf?: boolean) {
  if (c.fainted) return;
  for (const stat of BOOST_STATS) {
    let delta = boosts[stat as BoostStat];
    if (!delta) continue;
    // Contrary inverts every stat change.
    if (c.ability === 'contrary') delta = -delta;
    // White Herb undoes the first stat drop (even self-inflicted); Clear Amulet blocks drops
    // caused by the opponent's moves.
    const item = ctx.item(c);
    if (delta < 0 && item?.effect.kind === 'whiteHerb') {
      consumeItem(ctx, c, pos, 'cure');
      continue;
    }
    if (delta < 0 && !fromSelf && item?.effect.kind === 'blockStatDrop') continue;
    // Ability gates: Hyper Cutter (Attack), Big Pecks (Defense), Keen Eye (accuracy).
    if (delta < 0 && !fromSelf) {
      const gate: Partial<Record<BoostStat, string>> = { atk: 'hyper-cutter', def: 'big-pecks', accuracy: 'keen-eye' };
      if (gate[stat as BoostStat] === c.ability) continue;
      // Clear Body / White Smoke block all opponent stat drops.
      if (c.ability === 'clear-body' || c.ability === 'white-smoke') continue;
      // Defiant / Competitive punish the drop with a two-stage rise.
      if ((c.ability === 'defiant' || c.ability === 'competitive') && stat !== 'accuracy' && stat !== 'evasion') {
        c.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
        const rise = c.ability === 'defiant' ? { atk: 2 } : { spa: 2 };
        for (const [k, v] of Object.entries(rise)) {
          const before2 = c.boosts[k as BoostStat];
          c.boosts[k as BoostStat] = clampStage(before2 + (v as number));
          ctx.ev.push({ t: 'boost', target: pos, stat: k as BoostStat, amount: c.boosts[k as BoostStat] - before2, stage: c.boosts[k as BoostStat] });
        }
      }
    }
    const before = c.boosts[stat];
    c.boosts[stat] = clampStage(before + delta);
    ctx.ev.push({ t: 'boost', target: pos, stat, amount: c.boosts[stat] - before, stage: c.boosts[stat] });
  }
}

// ---------------------------------------------------------------------------
// End of turn

const WEATHER_IMMUNE: Partial<Record<WeatherName, string[]>> = {
  duststorm: ['Rock', 'Ground', 'Steel'],
  frostfall: ['Ice'],
};

function endOfTurn(ctx: Ctx) {
  const s = ctx.s;
  if (s.weather) {
    const w = s.weather.type;
    const immune = WEATHER_IMMUNE[w];
    if (immune) {
      for (const pos of ctx.bySpeed()) {
        const c = ctx.creature(pos);
        // Safety Goggles and Ice Body also shield against weather chip damage; Magic Guard blocks all chip.
        if (!c || c.types.some((t) => immune.includes(t)) || ctx.item(c)?.effect.kind === 'weatherGoggles'
          || (c.ability === 'ice-body' && w === 'frostfall') || c.ability === 'magic-guard') continue;
        hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 16)), 'weather');
        if (ctx.ended) return;
      }
    }
    s.weather.turns--;
    if (s.weather.turns <= 0) {
      s.weather = null;
      ctx.ev.push({ t: 'weather', weather: null, reason: 'end' });
    }
  }
  for (const pos of ctx.bySpeed()) {
    const c = ctx.creature(pos);
    if (!c) continue;
    const item = ctx.item(c);
    if (item?.effect.kind === 'residualHeal' && c.hp < c.maxHp) {
      const amount = Math.min(c.maxHp - c.hp, Math.max(1, Math.floor(c.maxHp * item.effect.fraction)));
      c.hp += amount;
      c.revealed.item = true;
      ctx.ev.push({ t: 'item', pos, item: item.id, name: item.name, effect: 'heal' });
      ctx.ev.push({ t: 'heal', target: pos, amount, hp: c.hp, maxHp: c.maxHp, source: 'item' });
    }
    // Black Sludge heals Poison types and hurts everyone else; Sticky Barb always hurts
    // (its contact transfer is not modeled). Magic Guard only ever takes move damage.
    const magicGuard = c.ability === 'magic-guard';
    if (item?.effect.kind === 'blackSludge' && !magicGuard) {
      if (c.types.includes('Poison')) {
        const amount = Math.min(c.maxHp - c.hp, Math.max(1, Math.floor(c.maxHp * item.effect.fraction)));
        if (amount > 0) {
          c.hp += amount;
          c.revealed.item = true;
          ctx.ev.push({ t: 'item', pos, item: item.id, name: item.name, effect: 'heal' });
          ctx.ev.push({ t: 'heal', target: pos, amount, hp: c.hp, maxHp: c.maxHp, source: 'item' });
        }
      } else {
        c.revealed.item = true;
        hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp * item.effect.fraction)), 'item');
      }
    } else if (item?.effect.kind === 'stickyBarb' && !magicGuard) {
      c.revealed.item = true;
      hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp * item.effect.fraction)), 'item');
    }
    if (c.status === 'burn' && !magicGuard) hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 16)), 'burn');
    else if (c.status === 'poison' && !magicGuard) {
      // Poison Heal heals instead of chipping.
      if (c.ability === 'poison-heal') {
        const amount = Math.min(c.maxHp - c.hp, Math.floor(c.maxHp / 8));
        if (amount > 0) {
          c.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: pos, ability: c.ability, name: 'Poison Heal' });
          c.hp += amount;
          ctx.ev.push({ t: 'heal', target: pos, amount, hp: c.hp, maxHp: c.maxHp, source: 'item' });
        }
      } else hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'poison');
    }
    // Weather healers (Rain Dish, Ice Body).
    const weatherHeal: Record<string, WeatherName> = { 'rain-dish': 'downpour', 'ice-body': 'frostfall' };
    if (c.ability && weatherHeal[c.ability] && s.weather?.type === weatherHeal[c.ability]) {
      const amount = Math.min(c.maxHp - c.hp, Math.floor(c.maxHp / 16));
      if (amount > 0) {
        c.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
        c.hp += amount;
        ctx.ev.push({ t: 'heal', target: pos, amount, hp: c.hp, maxHp: c.maxHp, source: 'item' });
      }
    }
    // Solar Power: loses 1/8 max HP at the end of every turn in the sun.
    if (c.ability === 'solar-power' && s.weather?.type === 'heatwave' && !magicGuard) {
      c.revealed.ability = true;
      hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'weather');
    }
    // Speed Boost.
    if (c.ability === 'speed-boost' && !c.fainted) {
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: pos, ability: c.ability, name: 'Speed Boost' });
      applyBoosts(ctx, c, pos, { spe: 1 }, true);
    }
    // Hydration / Dry Skin (Heatwave chip) / Bad Dreams opponents.
    if (c.ability === 'hydration' && c.status && s.weather?.type === 'downpour') {
      const cured = c.status;
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: pos, ability: c.ability, name: 'Hydration' });
      c.status = null;
      c.sleepTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: cured });
    }
    if (c.ability === 'dry-skin' && s.weather?.type === 'heatwave' && !magicGuard) {
      c.revealed.ability = true;
      hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'weather');
    }
    if (c.status === 'sleep') {
      const dreaming = ctx.activePositions().some((p2) => {
        const o = ctx.creature(p2)!;
        return o.uid !== c.uid && o.ability === 'bad-dreams' && !o.fainted;
      });
      if (dreaming) {
        const src = ctx.activePositions().find((p2) => {
          const o = ctx.creature(p2)!;
          return o.uid !== c.uid && o.ability === 'bad-dreams' && !o.fainted;
        });
        ctx.creature(src!)!.revealed.ability = true;
        hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'poison');
      }
    }
    // Shed Skin: 30% to cure its own status.
    if (c.ability === 'shed-skin' && c.status && roll(ctx, 30, 100, ctx.opts.forceSecondary)) {
      const cured = c.status;
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: pos, ability: c.ability, name: 'Shed Skin' });
      c.status = null;
      c.sleepTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: cured });
    }
    // Flame/Toxic Orb: sets the holder's status at the end of the turn (the chip damage only
    // starts next turn). The orb is not consumed.
    if (item?.effect.kind === 'selfStatus' && !c.status) tryStatus(ctx, c, pos, item.effect.status, false);
    if (ctx.ended) return;
  }
}
