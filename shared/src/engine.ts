// Creature Arena battle engine. Pure, deterministic given the seed and the choices.
import { calcDamage, critOdds, hasExtraEffect, hasFlag, makesContact, type DamageTrace, type DamageTraceKind } from './damage';
import { ABILITIES } from './data/abilities';
import { genderFormeSpecies } from './data/genders';
import { FOG_ACCURACY, FOG_SWITCH_HEAL, WEATHER_ABILITIES } from './data/nightfog';
import { ARCANA_ABILITIES, DEBT_DELAY, DEBT_FRACTION, SHELLS, arcanaMoveType, nextShell } from './data/arcana';
import { MEGAS, type MegaForm } from './data/megas';
import {
  CUSTOM_ABILITIES, ECHO_FRACTION, KNOTMAKER_TURNS, RELAY_MULTIPLIER, RESONANCE_FRACTION, TETHER_CHIP, TETHER_TURNS,
  TRUE_TO_WORD_MULTIPLIER, underdogAnnouncement, underdogBoost, underdogStats,
} from './data/custom';
import { speciesStatBoost } from './data/itemRules';
import { Rng } from './rng';
import { SHOP_CATALOG, isShopItemId, type ShopItem } from './shop';
import { accuracyStageMultiplier, calcStats, clampStage, LEVEL, stageMultiplier } from './stats';
import { typeEffectiveness } from './typechart';
import type {
  BattleCreature, BattleEvent, BattleState, BoostStat, Boosts, CarrySquad, CreatureCarryOver, DamageSource, Dex, Format, ItemData, MoveData,
  Pos, SideChoice, SideCondition, SideId, SlotChoice, StatusName, TeamSet, TerrainName, TypeName, WeatherName,
} from './types';
import { BOOST_STATS, TYPES } from './types';

const ABILITY_NAME = (idf: string) => ABILITIES[idf]?.name ?? ARCANA_ABILITIES[idf]?.name ?? idf;

/**
 * Announces one ability activation with the public `{t:'ability'}` event, deduped within
 * `streak` (the set lives for one activation streak — usually one move execution, incl. all
 * its multi-hits; end-of-turn repeaters get a fresh set each turn), so a multi-hit sequence
 * or a same-turn double trigger shows exactly ONE toast. Ability identity is PUBLIC
 * information in the official games (activations are announced to both players), and in this
 * game abilities are chosen openly at team build, so emitting it on the shared event stream
 * leaks no hidden information. Only call this when the ability actually fired — an ability
 * whose condition was not met gets no event at all (the client asserts the absence).
 */
function announceAbility(ctx: Ctx, streak: Set<string>, pos: Pos, ability: string) {
  if (!ability) return;
  const key = `${pos.side}:${pos.slot}:${ability}`;
  if (streak.has(key)) return;
  streak.add(key);
  ctx.ev.push({ t: 'ability', pos, ability, name: ABILITY_NAME(ability) });
}

/** Plain-English status words for the item-use rejection messages. */
const ITEM_STATUS_WORD: Record<string, string> = {
  burn: 'burned', poison: 'poisoned', paralysis: 'paralyzed', sleep: 'sleeping', freeze: 'frozen',
};

/** Applies one gauntlet consumable as the user's turn action. The engine is inventory-agnostic:
 *  the session validates that the side actually owns the item before the turn resolves. */
function useItem(ctx: Ctx, pos: Pos, choice: Extract<SlotChoice, { type: 'item' }>) {
  const s = ctx.s;
  const item: ShopItem = SHOP_CATALOG[isShopItemId(choice.item) ? choice.item : 'potion']; // validated in validateChoice
  const user = ctx.creature(pos)!;
  const target = s.sides[pos.side].team[choice.target];
  const targetSlot: number | null = s.sides[pos.side].active.indexOf(choice.target) >= 0
    ? s.sides[pos.side].active.indexOf(choice.target)
    : null;
  // Cures-any consumables (Full Heal, Full Restore) also cure confusion — a volatile, not a
  // status condition. The cure is announced with the same {t:'confused', turns:0} event the
  // engine pushes when a creature snaps out, so the client clears its confusion chip.
  const cureConfusion = () => {
    if (target.confusedTurns <= 0) return;
    target.confusedTurns = 0;
    if (targetSlot !== null) ctx.ev.push({ t: 'confused', pos: { side: pos.side, slot: targetSlot }, turns: 0 });
  };
  ctx.ev.push({
    t: 'useitem', pos, uid: user.uid, item: item.id, name: item.name, side: pos.side,
    target: choice.target, targetSlot, hp: target.hp, maxHp: target.maxHp,
    cured: target.status ?? undefined,
  });
  switch (item.kind) {
    case 'hp': {
      const before = target.hp;
      target.hp = item.heal === 'full' ? target.maxHp : Math.min(target.maxHp, target.hp + item.heal!);
      if (item.cures !== undefined && target.status) target.status = null;
      if (item.cures !== undefined) cureConfusion();
      if (targetSlot !== null) {
        ctx.ev.push({ t: 'heal', target: { side: pos.side, slot: targetSlot }, amount: target.hp - before, hp: target.hp, maxHp: target.maxHp, source: 'item' });
      }
      break;
    }
    case 'pp': {
      const move = choice.move ?? 0;
      const slots = item.scope === 'one' ? [move] : target.moves.map((_, j) => j);
      for (const j of slots) target.moves[j].pp = ctx.dex.moves[target.moves[j].id].pp;
      break;
    }
    case 'status': {
      if (target.status) target.status = null;
      if (item.cures === null) cureConfusion(); // Full Heal (cures any): confusion goes too
      break;
    }
    case 'revive': {
      target.fainted = false;
      target.hp = Math.max(1, Math.floor(target.maxHp * item.revive!)); // Revive 50%, Max Revive 100%
      for (const m of target.moves) m.pp = ctx.dex.moves[m.id].pp;
      target.status = null;
      break;
    }
  }
}

export const STRUGGLE: MoveData = {
  id: 'struggle', name: 'Struggle', type: 'Normal', category: 'physical', power: 50,
  accuracy: true, pp: 1, priority: 0, target: 'opponent', typeless: true, flags: ['contact'],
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
  /** Force confusion self-hits: true = hurts itself, false = acts normally. */
  forceConfuse?: boolean;
  /** Force survival item checks (Focus Band): true = survives, false = fails. */
  forceSurvive?: boolean;
  /** Admin tracing: every damaging hit records a `DamageTrace` on its damage event. Purely
   *  additive (the numbers are identical); the server strips the trace from non-admin streams. */
  traceDamage?: boolean;
}

export interface TurnResult {
  state: BattleState;
  events: BattleEvent[];
}

// ---------------------------------------------------------------------------
// Creation

function emptyConditions(): Record<SideCondition, number> {
  return { reflect: 0, lightScreen: 0, auroraVeil: 0, safeguard: 0, mist: 0, luckyChant: 0, tailwind: 0 };
}

function emptyBoosts(): Boosts {
  return { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 };
}

export function buildCreature(dex: Dex, set: TeamSet['members'][number], side: SideId, index: number, carry?: CreatureCarryOver | null, customMechanics = false): BattleCreature {
  const base = dex.species[set.species];
  if (!base) throw new Error(`Unknown species ${set.species}`);
  // The member's gender may select the species' stat-split forme (Basculegion & co): the forme's
  // base stats, types, abilities and weight apply. No gender (or a cosmetic gender difference)
  // resolves to the species itself — old teams and cosmetic genders are unchanged.
  const sp = genderFormeSpecies(dex, base.id, set.gender);
  let stats = calcStats(sp.baseStats, LEVEL, set.nature);
  // Custom-mechanics gate: read once, at battle creation (createBattle passes the rule flag).
  // With the flag off — the default — nothing below runs and the creature is byte-identical
  // to the pre-custom engine. The underdog boost multiplies the BASE stats first (nature and
  // forme math run on top, see underdogStats) and caps the boosted Lv50 stat; it is a
  // base-forme init change: any forme change later recomputes stats from that forme's raw
  // baseStats and therefore drops it.
  if (customMechanics && set.item) {
    const boost = underdogBoost(dex, base.id, set.item);
    if (boost) stats = underdogStats(sp.baseStats, LEVEL, set.nature, calcStats, boost);
  }
  // Canon species-locked items (Light Ball): NOT rule-gated — a real-game item effect, applied
  // in every battle. The multiplier hits the FINAL Lv50 stat, after nature (the official order,
  // Gen V+ rule: nature is baked into the stat, then the ×2 applies, floored — Showdown's
  // onModifyAtk/onModifySpA; HP is never a target). speciesStatBoost re-checks the holder's
  // species itself, so a hand-built non-Pikachu holding the item gains nothing. Like the
  // underdog boost it belongs to the base forme: any forme change later recomputes stats from
  // that forme's baseStats and therefore drops it. A holder has ONE item, so this never
  // combines with an underdog item.
  const locked = speciesStatBoost(dex, base.id, set.item);
  if (locked) {
    for (const stat of locked.stats) {
      if (stat !== 'hp') stats[stat] = Math.floor(stats[stat] * locked.multiplier);
    }
  }
  const c: BattleCreature = {
    uid: `${side}-${index}`,
    teamIndex: index,
    // The species id stays the team's dex id (MEGAS/EVOS lookups keep working); the member's
    // gender (public, shown as ♂/♀) tells both clients which forme's sprite and stats to show.
    species: base.id,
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
    // An Arena Originals ability works only when this dex grants it (i.e. the rule is on).
    ability: set.ability && (CUSTOM_ABILITIES[set.ability] || WEATHER_ABILITIES[set.ability]) && !sp.abilities.includes(set.ability) ? '' : set.ability ?? '',
    nature: set.nature,
    gender: set.gender,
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
    flinched: false, confusedTurns: 0, tauntedTurns: 0,
    trappedTurns: 0, trappedBy: null, seeded: false, seededBy: null,
    enduring: false, lastMoveId: null, consecutiveUses: 0,
    encoreMoveId: null, encoreTurns: 0, disableMoveId: null, disableTurns: 0,
    tormented: false, perishCount: 0,
    receivedPhysical: 0, receivedSpecial: 0, lastHitBy: null,
    destinyBondActive: false, grudgeActive: false,
    rampageMoveId: null, rampageTurns: 0, turnsOnField: 0,
    weight: sp.weight ?? 50,
    baseTypes: [...sp.types],
    movedThisTurn: false, boostedThisTurn: false, toxicTurns: 0, trapChip: false, infatuatedBy: null, yawn: 0, nightmare: false, cursed: false,
    substitute: 0, ingrain: false, aquaRing: false, embargo: 0, healBlock: 0, focusEnergy: false, laserFocus: false,
    lockOnUid: null, identified: false, magnetRise: 0, telekinesis: 0, charged: false, stockpile: 0, minimized: false,
    roosted: false, powdered: false, electrified: false, magicCoat: false, snatching: false, transformedFrom: null,
    bideTurns: 0, bideDamage: 0, protectKind: null, tarShot: false, abilityCounter: 0,
    lastItem: null, helpingHand: false, redirect: false, transformBackup: null,
  };
  if (sp.shells) setShell(dex, c, 0);
  if (carry) applyCarry(c, carry);
  return c;
}

/** Applies a gauntlet carry-over to a freshly built creature (clamped, fainted-aware).
 * Sleep turn counters are NOT carried: a carried sleeper wakes normally in the next battle. */
function applyCarry(c: BattleCreature, carry: CreatureCarryOver) {
  if (carry.pp) {
    c.moves = c.moves.map((m, i) => {
      const pp = carry.pp![i];
      return pp === undefined || pp === null ? m : { ...m, pp: Math.max(0, Math.min(m.maxPp, Math.floor(pp))) };
    });
  }
  if (carry.fainted) {
    c.hp = 0;
    c.fainted = true;
    c.status = null; // status never survives a faint
    return;
  }
  if (carry.hp !== undefined && carry.hp !== null) {
    c.hp = Math.max(0, Math.min(c.maxHp, Math.floor(carry.hp)));
    if (c.hp === 0) {
      c.fainted = true;
      c.status = null;
      return;
    }
  }
  if (carry.status) c.status = carry.status;
}

/** Which team indices open the battle. With a carry-over, the first healthy members lead; when nothing
 * is healthy, the fresh-battle order is used (a battle is never created with an all-fainted lead). */
function leadSlots(count: number, carry: CarrySquad | undefined, activeCount: number): number[] {
  const out: number[] = [];
  if (carry) {
    for (let i = 0; i < count && out.length < activeCount; i++) {
      const c = carry[i];
      if (c && (c.fainted || c.hp === 0)) continue;
      out.push(i);
    }
  }
  if (out.length < activeCount) {
    out.length = 0;
    for (let i = 0; i < activeCount; i++) out.push(i);
  }
  return out;
}

export function createBattle(
  dex: Dex,
  format: Format,
  teams: [TeamSet, TeamSet],
  names: [string, string],
  seed: number,
  initial?: [CarrySquad | undefined, CarrySquad | undefined],
  customMechanics = false,
): TurnResult {
  const activeCount = format === 'doubles' ? 2 : 1;
  const sides = ([0, 1] as SideId[]).map((id) => ({
    id,
    name: names[id],
    totalFainted: 0,
    team: teams[id].members.map((m, i) => buildCreature(dex, m, id, i, initial?.[id]?.[i], customMechanics)),
    active: leadSlots(teams[id].members.length, initial?.[id], activeCount),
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
    hazards: [
      { stealthRock: false, spikes: 0, toxicSpikes: 0, stickyWeb: false },
      { stealthRock: false, spikes: 0, toxicSpikes: 0, stickyWeb: false },
    ],
    needsReplace: [[], []],
    mega: [false, false],
    autoForm: [false, false],
    terrain: null,
    rooms: { trickRoom: 0, gravity: 0, wonderRoom: 0, magicRoom: 0 },
    sports: { mudSport: 0, waterSport: 0 },
    conditions: [emptyConditions(), emptyConditions()],
    wishes: [],
    futureHits: [],
    healingWish: [false, false],
    pivots: [],
    lastMove: null,
    pendingTurn: null,
  };
  const events: BattleEvent[] = [{ t: 'start', format }];
  const entryCtx = {
    s: state, dex, ev: events, opts: {},
    item: (c: BattleCreature) => (c.item ? dex.items[c.item] ?? null : null),
    creature: (p: Pos) => activeCreature(state, p),
    activePositions: () => {
      const out: Pos[] = [];
      for (const side of [0, 1] as SideId[]) {
        for (let slot = 0; slot < state.activeCount; slot++) if (state.sides[side].active[slot] !== null) out.push({ side, slot });
      }
      return out;
    },
    rng: new Rng(state),
  } as unknown as Ctx;
  for (const side of state.sides) {
    side.active.forEach((idx, slot) => {
      if (idx === null) return;
      const c = side.team[idx];
      c.revealed.seen = true;
      events.push(switchEvent({ side: side.id, slot }, c));
      if (c.shell !== undefined) events.push(shellMessage({ side: side.id, slot }, c));
      // The full entry ability set runs for the leads too (auto formes, weather, terrains, Intimidate, ...).
      onEntry(entryCtx, { side: side.id, slot }, c);
    });
  }
  // Custom-mechanics transparency: one per-holder announcement at battle start, scoped to the
  // holder's OWN side (the `side` field makes the session deliver it to that player only — the
  // opponent must not learn the unrevealed item; they only see the boost through its stats).
  if (customMechanics) {
    for (const side of state.sides) {
      for (const c of side.team) {
        if (!c.item || c.fainted) continue;
        const boost = underdogBoost(dex, c.species, c.item);
        if (boost) {
          events.push({
            t: 'info',
            side: side.id,
            msg: underdogAnnouncement(c.name, c.item, boost),
          });
        }
      }
    }
  }
  events.push({ t: 'turn', turn: 1 });
  return { state, events };
}

function switchEvent(pos: Pos, c: BattleCreature): BattleEvent {
  return { t: 'switch', pos, uid: c.uid, species: c.species, name: c.name, hp: c.hp, maxHp: c.maxHp, status: c.status, gender: c.gender, ...(c.shell !== undefined ? { types: [...c.types] } : {}) };
}

// ---------------------------------------------------------------------------
// Queries

export function activeCreature(state: BattleState, pos: Pos): BattleCreature | null {
  const idx = state.sides[pos.side].active[pos.slot];
  if (idx === null || idx === undefined) return null;
  const c = state.sides[pos.side].team[idx];
  return c && !c.fainted ? c : null;
}

// ---------------------------------------------------------------------------
// Carry-over (gauntlet support): read accessors over the final battle state.

/** One creature's portable end-of-battle state. */
export function carryOfCreature(c: BattleCreature): CreatureCarryOver {
  return c.fainted
    ? { fainted: true, hp: 0, pp: c.moves.map((m) => m.pp), status: null }
    : { hp: c.hp, pp: c.moves.map((m) => m.pp), status: c.status };
}

/** Extracts a whole side's end-of-battle state, aligned with `TeamSet.members`. */
export function extractCarry(state: BattleState, side: SideId): CarrySquad {
  return state.sides[side].team.map(carryOfCreature);
}

export function foeOf(side: SideId): SideId {
  return side === 0 ? 1 : 0;
}

export function effectiveSpeed(c: BattleCreature, dex?: Dex, weather?: WeatherName | null, state?: BattleState): number {
  let s = Math.floor(c.stats.spe * stageMultiplier(c.boosts.spe));
  if (state && state.conditions[Number(c.uid[0])]?.tailwind > 0) s *= 2;
  const item = c.item && dex ? dex.items[c.item] : undefined;
  if (item?.effect.kind === 'choiceSpe') s = Math.floor(s * item.effect.multiplier);
  // Weather speed doubling and Quick Feet.
  const abilitySpeed: Record<string, WeatherName> = {
    'swift-swim': 'downpour', chlorophyll: 'heatwave', 'sand-rush': 'duststorm', 'slush-rush': 'frostfall',
  };
  if (c.ability && weather && abilitySpeed[c.ability] === weather) s = Math.floor(s * 2);
  if (c.ability === 'night-stalker' && weather === 'deepnight') s = Math.floor(s * 1.5);
  // Unburden: Speed x2 once its held item has been used up.
  if (c.ability === 'unburden' && !c.item && c.originalItem) s = Math.floor(s * 2);
  if (c.ability === 'quick-feet' && c.status) return Math.floor(s * 1.5);
  if (c.status === 'paralysis') s = Math.floor(s / 2);
  if (c.item === 'iron-ball') s = Math.floor(s / 2);
  return s;
}

/** Which of a creature's moves can be selected right now. With a dex, Assault Vest also blocks status moves. */
export function usableMoves(c: BattleCreature, dex?: Dex, state?: BattleState): boolean[] {
  const av = !!(c.item && dex && dex.items[c.item]?.effect.kind === 'assaultVest');
  // A real rampage lock repeats the move without spending further PP, so a 0-PP rampage move stays
  // usable while the creature is rampaging (Bide stores its charge in the same fields but is not a
  // rampage move and keeps the normal PP rule).
  const encored = c.encoreTurns > 0 && c.encoreMoveId ? c.moves.find((m) => m.id === c.encoreMoveId && m.pp > 0) : undefined;
  const rampageLocked = c.rampageMoveId !== null && c.rampageTurns > 0 && !!dex?.moves[c.rampageMoveId]?.rampage;
  return c.moves.map((m) => {
    if (m.pp <= 0 && !(rampageLocked && m.id === c.rampageMoveId)) return false;
    if (c.choiceLock !== null && c.choiceLock !== m.id) return false;
    const md = dex?.moves[m.id];
    // Arcana: no debt move while a debt is owed.
    if (c.debt && md?.debt) return false;
    if (av && md?.category === 'status') return false;
    // Encore / Disable / Torment / Taunt / rampage and the other move locks. A real rampage lock
    // outranks Disable and Torment: the rampaging creature must attempt its move, and Disable then
    // fails it at execution time, which officially disrupts the rampage. (Bide's charge lives in the
    // same fields but keeps the normal lock ordering.)
    if (encored && m.id !== encored.id) return false;
    if (rampageLocked && m.id === c.rampageMoveId) return true;
    if (c.disableTurns > 0 && c.disableMoveId === m.id) return false;
    // Bide and any other user of the rampage fields is still locked into that one move.
    if (c.rampageMoveId && c.rampageTurns > 0) return m.id === c.rampageMoveId;
    if (c.tormented && c.lastMoveId === m.id && !md?.protect) return false;
    if (c.tauntedTurns > 0 && md?.category === 'status') return false;
    if (state && md) {
      if (state.rooms.gravity > 0 && GRAVITY_BANNED.includes(m.id)) return false;
      if (c.healBlock > 0 && (md.heal || md.drain || md.special === 'wish' || md.special === 'rest' || md.special === 'roost')) return false;
    }
    return true;
  });
}

export function mustStruggle(c: BattleCreature, dex?: Dex, state?: BattleState): boolean {
  return !usableMoves(c, dex, state).some(Boolean);
}

function switchTargets(state: BattleState, side: SideId): number[] {
  const s = state.sides[side];
  return s.team.filter((c) => !c.fainted && !s.active.includes(c.teamIndex)).map((c) => c.teamIndex);
}

/** Primal Reversion and the Crowned formes are automatic on entry; only real Mega formes are a player choice. */
const isMegaForm = (formId: string) => formId.includes('-mega');

/** The Mega forme this creature could Mega Evolve into right now, or null. It needs: a Mega Stone matching
 * its own (untransformed) species, a still-unused Mega for its player, and to be alive. The stone is read
 * straight from the slot (Embargo / Magic Room do not stop a Mega Evolution). */
export function megaFormOf(state: BattleState, dex: Dex, side: SideId, c: BattleCreature): MegaForm | null {
  if (state.mega[side] || c.fainted) return null;
  return megaHeldForm(dex, c);
}

/** The Mega forme this creature's held stone would give it (ignoring whether the player already used theirs). */
function megaHeldForm(dex: Dex, c: BattleCreature): MegaForm | null {
  const item = c.item ? dex.items[c.item] : null;
  if (!item || item.effect.kind !== 'megaStone' || !isMegaForm(item.effect.form)) return null;
  const mega = MEGAS[item.effect.form];
  if (!mega || mega.base !== c.species || c.transformBackup) return null;
  return mega;
}

/** 'available': it can Mega Evolve this turn; 'used': it holds a stone but the player's Mega is spent (or it
 * already is Mega); 'none': no Mega Evolution applies. Only ever sent to the creature's own player. */
function megaStatus(state: BattleState, dex: Dex, side: SideId, c: BattleCreature | null): 'available' | 'used' | 'none' {
  if (!c || c.fainted) return 'none';
  if (megaFormOf(state, dex, side, c)) return 'available';
  if (state.mega[side]) {
    // Spent: still show 'used' on creatures that hold a stone (or already are Mega), 'none' otherwise.
    const alreadyMega = !!MEGAS[c.species] && isMegaForm(c.species);
    return alreadyMega || megaHeldForm(dex, c) ? 'used' : 'none';
  }
  return 'none';
}

export interface SlotRequest {
  slot: number;
  teamIndex: number | null;
  /** True when this slot needs a choice from the player. */
  needed: boolean;
  forceSwitch: boolean;
  /** The creature is held in place and cannot be switched out this turn. */
  trapped: boolean;
  /** The creature is in a charge stage (two-turn move charging or release-pending): the move is
   *  released automatically, so the slot needs no choice and cannot switch out or use items
   *  (official: Bulbapedia "Fly" — "Once Fly is selected, the user will be unable to switch out
   *  unless Fly is disrupted or fully executed"). The value is the charging move's name for the UI
   *  hint; null = not charging. */
  charging: string | null;
  /** The creature spends this turn recharging (Hyper Beam): the slot needs no choice. */
  recharging: boolean;
  moves: { index: number; id: string; name: string; pp: number; maxPp: number; disabled: boolean; target: MoveData['target']; type: string; category: string; power: number }[];
  struggle: boolean;
  /** Mega Evolution control state for this slot's creature (own side only; never reveals the opponent's item). */
  mega: 'available' | 'used' | 'none';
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
    const usable = c ? usableMoves(c, dex, state) : [];
    let needed = false;
    let forceSwitch = false;
    if (state.phase === 'choose') {
      // A locked creature is not asked for a choice: it releases its charged move, recharges or
      // repeats its rampage move automatically (officially the player is given no menu on these turns).
      needed = !!c && !c.fainted && !isTurnLocked(c, dex);
    }
    if (state.phase === 'replace') {
      forceSwitch = state.needsReplace[side].includes(slot);
      needed = forceSwitch;
    }
    return {
      slot,
      teamIndex: idx,
      needed,
      forceSwitch,
      trapped: !!c && state.phase === 'choose' && isTrapped(state, c, { side, slot }),
      charging: c && state.phase === 'choose' && c.charging ? (dex.moves[c.charging]?.name ?? c.charging) : null,
      recharging: !!c && state.phase === 'choose' && c.recharge,
      moves: c
        ? c.moves.map((m, i) => {
            const md = dex.moves[m.id];
            return { index: i, id: m.id, name: md.name, pp: m.pp, maxPp: m.maxPp, disabled: !usable[i], target: md.target, type: arcanaMoveType(c, md), category: md.category, power: md.power };
          })
        : [],
      struggle: !!c && mustStruggle(c, dex, state),
      mega: state.phase === 'choose' ? megaStatus(state, dex, side, c) : 'none',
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
  let megaSlots = 0;
  for (let i = 0; i < req.slots.length; i++) {
    const slot = req.slots[i];
    const ch = choice[i] as SlotChoice;
    if (!ch || typeof ch !== 'object' || typeof (ch as { type?: unknown }).type !== 'string') return `Slot ${i}: invalid choice`;
    if (!slot.needed) {
      if (ch.type === 'pass') continue;
      if (slot.charging) return `Slot ${i}: must pass — that creature is in a charge stage (${slot.charging})`;
      if (slot.recharging) return `Slot ${i}: must pass — that creature is recharging`;
      return `Slot ${i}: must pass`;
    }
    if (ch.type === 'pass') {
      // Passing a forced switch is only allowed when nobody is left to send in (handled by needsReplace).
      return `Slot ${i}: a choice is required`;
    }
    if (ch.type === 'switch') {
      if (!Number.isInteger(ch.to) || !req.switchTargets.includes(ch.to)) return `Slot ${i}: cannot switch to that creature`;
      if (slot.trapped) return `Slot ${i}: that creature is trapped and cannot switch out`;
      if (usedSwitch.has(ch.to)) return `Slot ${i}: that creature is already switching in`;
      usedSwitch.add(ch.to);
      continue;
    }
    if (ch.type === 'move') {
      if (slot.forceSwitch) return `Slot ${i}: you must switch`;
      if (ch.mega !== undefined && typeof ch.mega !== 'boolean') return `Slot ${i}: invalid mega flag`;
      if (ch.mega) {
        if (state.phase !== 'choose') return `Slot ${i}: cannot Mega Evolve now`;
        if (slot.mega !== 'available') return `Slot ${i}: ${slot.mega === 'used' ? 'Mega Evolution was already used' : 'this creature cannot Mega Evolve'}`;
        if (++megaSlots > 1) return `Slot ${i}: only one Mega Evolution per turn`;
      }
      if (!Number.isInteger(ch.move)) return `Slot ${i}: invalid move`;
      if (!slot.struggle) {
        const m = slot.moves[ch.move];
        if (!m) return `Slot ${i}: invalid move`;
        if (m.disabled) return `Slot ${i}: that move cannot be used`;
        if (m.target === 'opponent' && state.activeCount > 1) {
          if (ch.target === 'ally') {
            // Aimed at your own partner: legal only when a living ally occupies the other slot.
            const ally = activeCreature(state, { side, slot: 1 - slot.slot });
            if (!ally) return `Slot ${i}: no ally to target`;
          } else if (ch.target !== undefined && (!Number.isInteger(ch.target) || ch.target < 0 || ch.target >= state.activeCount)) {
            return `Slot ${i}: invalid target`;
          }
        }
      }
      continue;
    }
    if (ch.type === 'item') {
      if (state.phase !== 'choose') return `Slot ${i}: items can only be used while choosing`;
      if (slot.forceSwitch) return `Slot ${i}: you must switch`;
      if (!isShopItemId(ch.item)) return `Slot ${i}: unknown item`;
      const item = SHOP_CATALOG[ch.item];
      const squad = state.sides[side].team;
      if (!Number.isInteger(ch.target) || ch.target < 0 || ch.target >= squad.length) return `Slot ${i}: invalid item target`;
      const t = squad[ch.target];
      if (item.kind === 'revive') {
        if (!t.fainted) return `Slot ${i}: that creature has not fainted`;
      } else {
        if (t.fainted) return `Slot ${i}: that creature fainted — only a Revive helps`;
        if (item.kind === 'hp') {
          const cure = item.cures !== undefined;
          if (t.hp >= t.maxHp && (!cure || (!t.status && t.confusedTurns <= 0))) return `Slot ${i}: that creature needs nothing`;
        } else if (item.kind === 'pp') {
          const full = (j: number) => t.moves[j].pp >= dex.moves[t.moves[j].id].pp;
          if (item.scope === 'one') {
            const move = ch.move;
            if (!Number.isInteger(move) || move! < 0 || move! >= t.moves.length) return `Slot ${i}: pick a move for the Ether`;
            if (full(move!)) return `Slot ${i}: that move still has full PP`;
          } else if (t.moves.every((_, j) => full(j))) return `Slot ${i}: every move still has full PP`;
        } else if (item.kind === 'status') {
          if (!t.status && t.confusedTurns <= 0) return `Slot ${i}: no status to cure`;
          if (item.cures && t.status !== item.cures) return `Slot ${i}: that cures a ${ITEM_STATUS_WORD[item.cures]} creature`;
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
  kind: 'switch' | 'move' | 'item';
  pos: Pos;
  uid: string;
  choice: SlotChoice;
  priority: number;
  speed: number;
  tie: number;
}

class Ctx {
  rng: Rng;
  /** The move actions of the turn being resolved, so After You / Quash can reorder them. */
  queue: { actions: Action[]; index: number } | null = null;
  constructor(public s: BattleState, public dex: Dex, public ev: BattleEvent[], public opts: EngineOptions) {
    this.rng = new Rng(s);
  }
  item(c: BattleCreature): ItemData | null {
    // Klutz: the held item has no effect at all.
    if (this.s.rooms.magicRoom > 0 || c.embargo > 0 || c.ability === 'klutz') return null;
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
      .sort((a, b) => (this.s.rooms.trickRoom > 0 ? a.spe - b.spe : b.spe - a.spe) || a.tie - b.tie)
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

// Pivot timing (official rules — Bulbapedia "U-turn (move)" / "Volt Switch (move)" / "Baton Pass
// (move)", Showdown battle-timer behavior): the pivot user is replaced IMMEDIATELY after the pivot
// move resolves — the incoming creature is on the field for the rest of the turn, so a slower foe
// acting after the U-turn hits the INCOMING creature (an Electric attack would miss a Ground-type
// reserve that came in), and end-of-turn residuals (weather, status chip, Leftovers-class items)
// apply to the replacement, not to the departed pivot user. The turn is therefore PAUSED right
// after a pivot move resolves: `pendingTurn` parks the remaining move actions, the replace phase
// gathers the replacement choice (the same player-facing flow as a faint replacement), and
// `resolveReplace` resumes the turn — remaining moves first, then end-of-turn — against the
// newcomer. Nobody left to send in (or the user fainted to Rough Skin/recoil before the pivot
// point) means no pivot at all, exactly as before.
function resolveReplace(ctx: Ctx, choices: [SideChoice, SideChoice]) {
  const s = ctx.s;
  for (const side of [0, 1] as SideId[]) {
    for (const slot of s.needsReplace[side]) {
      const ch = choices[side][slot];
      if (ch.type !== 'switch') continue;
      const outIdx = s.sides[side].active[slot];
      const out = outIdx === null ? null : s.sides[side].team[outIdx];
      const pivot = s.pivots.find((p) => p.side === side && p.slot === slot);
      const pass = pivot?.baton && out && !out.fainted ? snapshotBaton(out) : null;
      doSwitch(ctx, { side, slot }, ch.to);
      if (pass) applyBaton(ctx, { side, slot }, pass);
      if (pivot && out && !out.fainted) onPivotEntry(ctx, { side, slot }, out);
    }
  }
  s.pivots = [];
  s.needsReplace = [[], []];
  if (ctx.ended) return;
  // A mid-turn pivot pause (U-turn family): the replacements are on the field now — resume the
  // paused turn. The remaining move actions run against them, then the normal end-of-turn.
  if (s.pendingTurn) {
    const cont = s.pendingTurn;
    s.pendingTurn = null;
    s.phase = 'choose';
    const rest: Action[] = cont.moves.map((m) => ({ kind: 'move', priority: 0, speed: 0, tie: 0, ...m }));
    ctx.queue = { actions: rest, index: 0 };
    runMoveActions(ctx, rest, cont.sideChoices);
    ctx.queue = null;
    if (ctx.ended) return;
    finishTurn(ctx);
    return;
  }
  s.phase = 'choose';
  s.turn++;
  ctx.ev.push({ t: 'turn', turn: s.turn });
}

function resolveTurn(ctx: Ctx, choices: [SideChoice, SideChoice]) {
  const s = ctx.s;
  for (const side of s.sides) {
    for (const c of side.team) {
      c.protectedThisTurn = false;
      c.protectKind = null;
      c.movedThisTurn = false;
      c.boostedThisTurn = false;
      c.flinched = false;
      c.receivedPhysical = 0;
      c.receivedSpecial = 0;
      c.lastHitBy = null;
      c.enduring = false;
      c.roosted = false;
      c.powdered = false;
      c.electrified = false;
      c.magicCoat = false;
      c.snatching = false;
      c.helpingHand = false;
      c.redirect = false;
    }
  }
  // Weather-speed abilities (Swift Swim, Chlorophyll, Sand Rush, Slush Rush) are per-turn
  // repeaters: one toast per (pos, ability) per turn while their weather is up (Speed Boost
  // announces from endOfTurn the same way).
  const weatherSpeed: Record<string, WeatherName> = {
    'night-stalker': 'deepnight',
    'swift-swim': 'downpour', chlorophyll: 'heatwave', 'sand-rush': 'duststorm', 'slush-rush': 'frostfall',
  };
  if (s.weather) {
    const perTurn = new Set<string>();
    for (const q of ctx.activePositions()) {
      const c = ctx.creature(q);
      if (c && !c.fainted && weatherSpeed[c.ability] === s.weather.type) announceAbility(ctx, perTurn, q, c.ability);
    }
  }

  // Locked creatures were not asked for a choice (their slot arrives as a pass): fill in the move they
  // are committed to, so turn order and foe-reading moves (Sucker Punch, Me First) see it.
  choices = choices.map((sideChoice, side) => sideChoice.map((ch, slot) => {
    const c = ctx.creature({ side: side as SideId, slot });
    return (c && lockedChoice(c, ctx.dex)) || ch;
  })) as [SideChoice, SideChoice];

  const actions: Action[] = [];
  for (const side of [0, 1] as SideId[]) {
    choices[side].forEach((ch, slot) => {
      const pos = { side, slot };
      const c = ctx.creature(pos);
      if (!c) return;
      // A recharging creature does nothing, but still takes its place in the queue so runMove can
      // announce it (its side choice stays a pass: it is not readying any move).
      if (c.recharge) {
        actions.push({ kind: 'move', pos, uid: c.uid, choice: { type: 'move', move: 0 }, priority: 0, speed: 0, tie: 0 });
        return;
      }
      if (ch.type === 'pass') return;
      actions.push({ kind: ch.type === 'switch' ? 'switch' : ch.type === 'item' ? 'item' : 'move', pos, uid: c.uid, choice: ch, priority: 0, speed: 0, tie: 0 });
    });
  }

  // 0. Mega Evolution happens before anything else in the turn (real-games rule, Gen 7+): megas evolve in
  // speed order (random ties, only drawn when both players mega), and every later speed lookup - this turn's
  // move order included - uses the creature's POST-Mega Speed, so the move executes in the new forme.
  const megas = actions.filter((a) => a.choice.type === 'move' && a.choice.mega);
  for (const a of megas) {
    a.speed = effectiveSpeed(ctx.creature(a.pos)!, ctx.dex, s.weather?.type ?? null, s);
    a.tie = megas.length > 1 ? ctx.rng.next() : 0;
  }
  const trMega = s.rooms.trickRoom > 0;
  megas.sort((a, b) => (trMega ? a.speed - b.speed : b.speed - a.speed) || a.tie - b.tie);
  for (const a of megas) megaEvolve(ctx, a.pos);

  // 1. Switches first (faster creature switches first, random ties).
  const switches = actions.filter((a) => a.kind === 'switch');
  for (const a of switches) {
    a.speed = effectiveSpeed(ctx.creature(a.pos)!, ctx.dex, s.weather?.type ?? null, s);
    a.tie = ctx.rng.next();
  }
  const tr = s.rooms.trickRoom > 0;
  switches.sort((a, b) => (tr ? a.speed - b.speed : b.speed - a.speed) || a.tie - b.tie);
  for (const a of switches) {
    if (a.choice.type === 'switch') doSwitch(ctx, a.pos, a.choice.to);
  }

  // 1.5. Gauntlet consumables: using an item is the user's whole action. Both sides' items
  // resolve in speed order BEFORE any move (intentional simplification: real games interleave
  // items with moves by speed; here the item always lands before the turn's attacks).
  const itemUses = actions.filter((a) => a.kind === 'item');
  for (const a of itemUses) {
    a.speed = effectiveSpeed(ctx.creature(a.pos)!, ctx.dex, s.weather?.type ?? null, s);
    a.tie = ctx.rng.next();
  }
  itemUses.sort((a, b) => (tr ? a.speed - b.speed : b.speed - a.speed) || a.tie - b.tie);
  for (const a of itemUses) {
    if (ctx.ended) return;
    const c = s.sides[a.pos.side].team.find((x) => x.uid === a.uid);
    if (!c || c.fainted) continue;
    useItem(ctx, a.pos, a.choice as Extract<SlotChoice, { type: 'item' }>);
  }
  if (ctx.ended) return;

  // 2. Moves: priority, then speed, ties random.
  const moves = actions.filter((a) => a.kind === 'move');
  for (const a of moves) {
    const c = ctx.creature(a.pos)!;
    a.priority = selectedMove(ctx, c, a.choice).priority;
    // Prankster: status moves gain +1 priority. Gale Wings: Flying moves at full HP too.
    const sel = selectedMove(ctx, c, a.choice);
    if (c.ability === 'prankster' && sel.category === 'status') a.priority += 1;
    if (c.ability === 'gale-wings' && sel.type === 'Flying' && c.hp === c.maxHp) a.priority += 1;
    // Triage: healing moves gain +3 priority (the heal field or the heal flag).
    if (c.ability === 'triage' && (sel.heal || hasFlag(sel, 'heal'))) a.priority += 3;
    // Custap Berry: while the holder is at 1/4 max HP or less, its move gains priority once.
    if (!c.recharge && ctx.item(c)?.effect.kind === 'custapBerry' && c.hp * 4 <= c.maxHp) {
      a.priority += 1;
      consumeItem(ctx, c, a.pos, 'custap');
    }
    a.speed = effectiveSpeed(c, ctx.dex, s.weather?.type ?? null, s);
    a.tie = ctx.rng.next();
  }
  moves.sort((a, b) => b.priority - a.priority || (tr ? a.speed - b.speed : b.speed - a.speed) || a.tie - b.tie);
  ctx.queue = { actions: moves, index: 0 };
  runMoveActions(ctx, moves, choices);
  ctx.queue = null;
  if (ctx.ended) return;
  finishTurn(ctx);
}

/** Runs the turn's move actions in their resolved order. A pivot move (U-turn family) pauses the
 *  turn right after it resolves — see the pivot-timing comment above `resolveReplace`. */
function runMoveActions(ctx: Ctx, moves: Action[], sideChoices: [SideChoice, SideChoice]) {
  const queue = ctx.queue;
  if (!queue) return;
  for (let ai = 0; ai < moves.length; ai++) {
    queue.index = ai;
    const a = moves[ai];
    if (ctx.ended) return;
    // Look the creature up by identity: Ally Switch may have moved it to another slot.
    const c = ctx.s.sides[a.pos.side].team.find((x) => x.uid === a.uid);
    const cpos = c ? ctx.posOf(c) : null;
    if (!c || !cpos || c.fainted) continue;
    a.pos = cpos;
    runMove(ctx, cpos, c, a.choice as Extract<SlotChoice, { type: 'move' }>, sideChoices[foeOf(cpos.side)], ai);
    // The pivot user leaves the field NOW, not at end of turn (official U-turn / Volt Switch /
    // Flip Turn / Parting Shot / Baton Pass / Teleport behavior): pause here, gather the
    // replacement through the replace phase, then run the rest of the turn against it.
    if (ctx.s.pivots.some((p) => p.side === a.pos.side && p.uid === a.uid)) {
      pauseForReplace(ctx, moves.slice(ai + 1), sideChoices);
      return;
    }
  }
}

/** Parks the rest of a paused turn and computes the replacement needs (the pivot slot itself,
 *  plus any slot fainted by the pivot move) so the replace phase can gather the choices. */
function pauseForReplace(ctx: Ctx, rest: Action[], sideChoices: [SideChoice, SideChoice]) {
  const s = ctx.s;
  s.pendingTurn = {
    moves: rest.map((a) => ({ pos: a.pos, uid: a.uid, choice: a.choice })),
    sideChoices,
  };
  computeNeedsReplace(s);
  s.phase = 'replace';
}

/** Collects the slots that need a replacement right now: fainted actives with reserves, and
 *  pivoted-out actives (U-turn family) with reserves. Returns true when a replace is pending. */
function computeNeedsReplace(s: BattleState): boolean {
  let anyReplace = false;
  for (const side of [0, 1] as SideId[]) {
    const sd = s.sides[side];
    let reserves = switchTargets(s, side).length;
    const needs: number[] = [];
    sd.active.forEach((idx, slot) => {
      if (idx === null) return;
      const c = sd.team[idx];
      if (c.fainted) {
        if (reserves > 0) {
          needs.push(slot);
          reserves--;
        } else {
          sd.active[slot] = null;
        }
      } else if (s.pivots.some((p) => p.side === side && p.slot === slot && p.uid === c.uid) && reserves > 0) {
        needs.push(slot);
        reserves--;
      }
    });
    s.needsReplace[side] = needs;
    if (needs.length) anyReplace = true;
  }
  if (!anyReplace) s.pivots = [];
  return anyReplace;
}

/** End of a fully-resolved turn: residuals, counters, then either the replace phase (faints and
 *  pivots that still need a body in a slot) or the next turn marker. */
function finishTurn(ctx: Ctx) {
  endOfTurn(ctx);
  if (ctx.ended) return;
  tickCounters(ctx);
  if (computeNeedsReplace(ctx.s)) {
    ctx.s.phase = 'replace';
  } else {
    ctx.s.turn++;
    ctx.ev.push({ t: 'turn', turn: ctx.s.turn });
  }
}

/** Why a creature cannot use this move right now (a status that applied after it chose), or null. */
function moveBlockedReason(ctx: Ctx, c: BattleCreature, move: MoveData): string | null {
  if (c.tauntedTurns > 0 && move.category === 'status') return 'Taunt';
  if (c.debt && move.debt) return 'its unpaid debt';
  if (c.disableTurns > 0 && c.disableMoveId === move.id) return 'Disable';
  // Torment cannot break a rampage: the lock outranks it (the rampage move is repeated regardless).
  if (c.tormented && c.lastMoveId === move.id && !move.protect && !isRampaging(c, ctx.dex)) return 'Torment';
  if (c.healBlock > 0 && (move.heal || move.drain || move.special === 'wish' || move.special === 'rest' || move.special === 'roost')) return 'Heal Block';
  if (ctx.s.rooms.gravity > 0 && GRAVITY_BANNED.includes(move.id)) return 'Gravity';
  return null;
}
const GRAVITY_BANNED = ['fly', 'bounce', 'high-jump-kick', 'jump-kick', 'flying-press', 'magnet-rise', 'telekinesis', 'splash', 'sky-drop', 'floaty-fall'];
/** Explosion-style moves that Damp blocks. */
const SELF_KO_MOVES = ['self-destruct', 'explosion', 'misty-explosion'];

/** True while the creature is locked into a Rampage move (Outrage, Thrash, Petal Dance, Raging Fury).
 * Bide stores its charge in the same rampageMoveId/rampageTurns fields, but is not a rampage move. */
function isRampaging(c: BattleCreature, dex: Dex): boolean {
  return c.rampageMoveId !== null && c.rampageTurns > 0 && !!dex.moves[c.rampageMoveId]?.rampage;
}

/** A locked rampage is disrupted when its user is prevented from moving: flinch, sleep, freeze, full
 * paralysis, immobilization by love, hurting itself in confusion, or Disable failing the move. The
 * rampage then ends without confusion — except when the disruption lands on what would have been the
 * final, confusion-inducing turn, which officially still causes the fatigue confusion (Gen V–VIII).
 * Switching out, being forced out, fainting and battle end simply end it, never with confusion. */
function disruptRampage(ctx: Ctx, user: BattleCreature, pos: Pos): void {
  if (!isRampaging(user, ctx.dex)) return;
  const wasFinal = user.rampageTurns === 1;
  user.rampageMoveId = null;
  user.rampageTurns = 0;
  if (wasFinal && !user.fainted && !ctx.ended) {
    info(ctx, pos, '{p} became confused due to fatigue!');
    tryConfuse(ctx, user, pos, false, true);
  }
}

/** True while the creature is committed to this turn's action and its player gets no choice: releasing
 * a charged move, recharging, or rampaging. Bide is not one of these — its player keeps choosing. */
function isTurnLocked(c: BattleCreature, dex: Dex): boolean {
  return !!c.charging || c.recharge || isRampaging(c, dex);
}

/** The choice a locked creature makes by itself, or null when it is free (or only recharging). */
function lockedChoice(c: BattleCreature, dex: Dex): SlotChoice | null {
  // The release runs from `charging` itself, so the slot index only matters for bookkeeping; a
  // charged move keeps the target picked on the charge turn.
  if (c.charging) return { type: 'move', move: Math.max(0, c.moves.findIndex((m) => m.id === c.charging)), target: c.chargeTarget };
  if (!isRampaging(c, dex)) return null;
  const move = c.moves.findIndex((m) => m.id === c.rampageMoveId);
  return move < 0 ? null : { type: 'move', move };
}

function selectedMove(ctx: Ctx, c: BattleCreature, choice: SlotChoice): MoveData {
  // Recharging has no priority of its own; a charged move releases even with no PP left anywhere.
  if (c.recharge) return STRUGGLE;
  if (c.charging) return ctx.dex.moves[c.charging]!;
  if (choice.type !== 'move' || mustStruggle(c, ctx.dex, ctx.s)) return STRUGGLE;
  return ctx.dex.moves[c.moves[choice.move].id];
}

function resetVolatiles(c: BattleCreature) {
  c.boosts = emptyBoosts();
  c.choiceLock = null;
  c.protectCount = 0;
  c.protectedThisTurn = false;
  c.charging = null;
  c.recharge = false;
  c.flinched = false;
  c.confusedTurns = 0;
  c.tauntedTurns = 0;
  c.trappedTurns = 0;
  c.trappedBy = null;
  c.seeded = false;
  c.seededBy = null;
  c.enduring = false;
  c.lastMoveId = null;
  c.consecutiveUses = 0;
  c.encoreMoveId = null;
  c.encoreTurns = 0;
  c.disableMoveId = null;
  c.disableTurns = 0;
  c.tormented = false;
  c.rampageMoveId = null;
  c.rampageTurns = 0;
  c.toxicTurns = c.toxicTurns > 0 ? 1 : 0;
  c.trapChip = false;
  c.infatuatedBy = null;
  c.yawn = 0;
  c.nightmare = false;
  c.cursed = false;
  c.substitute = 0;
  c.ingrain = false;
  c.aquaRing = false;
  c.embargo = 0;
  c.healBlock = 0;
  c.focusEnergy = false;
  c.laserFocus = false;
  c.lockOnUid = null;
  c.identified = false;
  c.magnetRise = 0;
  c.telekinesis = 0;
  c.charged = false;
  c.stockpile = 0;
  c.minimized = false;
  c.roosted = false;
  c.perishCount = 0;
  c.bideTurns = 0;
  c.bideDamage = 0;
  c.tarShot = false;
  c.helpingHand = false;
  c.redirect = false;
  c.destinyBondActive = false;
  c.grudgeActive = false;
  c.abilityCounter = 0;
  c.turnsOnField = 0;
  delete c.imprint;
  c.types = [...c.baseTypes];
  delete c.relayTurn;
  if (c.transformBackup) {
    const b = c.transformBackup;
    c.species = b.species;
    c.name = b.name;
    c.types = [...b.types];
    c.baseTypes = [...b.types];
    c.stats = { ...b.stats };
    c.moves = b.moves.map((m) => ({ ...m }));
    c.ability = b.ability;
    c.weight = b.weight;
    c.transformBackup = null;
    c.transformedFrom = null;
  }
}

function doSwitch(ctx: Ctx, pos: Pos, teamIndex: number) {
  const side = ctx.s.sides[pos.side];
  const outIdx = side.active[pos.slot];
  if (outIdx !== null) {
    const out = side.team[outIdx];
    // Arcana: leaving the field collects a debt at once (it may faint the leaver).
    if (out.debt && !out.fainted) collectDebt(ctx, out, pos);
    resetVolatiles(out);
    if (out.shell !== undefined && !out.fainted) {
      setShell(ctx.dex, out, nextShell(out.shell));
      ctx.ev.push({ t: 'info', pos, msg: `{p} molted: it will wear its ${SHELLS[out.shell]!.name} shell next.` });
    }
    // Fog shelters a departing Ghost.
    if (ctx.s.weather?.type === 'fog' && !out.fainted && out.healBlock <= 0 && effTypes(out).includes('Ghost')) {
      const amount = Math.min(out.maxHp - out.hp, Math.max(1, Math.floor(out.maxHp * FOG_SWITCH_HEAL)));
      if (amount > 0) {
        out.hp += amount;
        ctx.ev.push({ t: 'info', pos, msg: '{p} drew strength from the fog.' });
        ctx.ev.push({ t: 'heal', target: pos, amount, hp: out.hp, maxHp: out.maxHp, source: 'item' });
      }
    }
    // Zero to Hero-ish forme change on switching out is not modeled.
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
  if (outIdx !== null) onLeaveField(ctx, side.team[outIdx], c);
  resetVolatiles(c);
  c.revealed.seen = true;
  ctx.ev.push(switchEvent(pos, c));
  if (c.shell !== undefined) ctx.ev.push(shellMessage(pos, c));
  if (ctx.s.healingWish[pos.side] && !c.fainted) {
    ctx.s.healingWish[pos.side] = false;
    c.hp = c.maxHp;
    c.status = null;
    c.toxicTurns = 0;
    c.sleepTurns = 0;
    ctx.ev.push({ t: 'info', pos, msg: '{p} was restored by the healing wish!' });
    ctx.ev.push({ t: 'heal', target: pos, amount: 0, hp: c.hp, maxHp: c.maxHp, source: 'move' });
  }
  onEntry(ctx, pos, c);
  applyHazards(ctx, pos, c);
}

/** Applies a reflected status effect (Magic Bounce / Magic Coat): the user receives it instead. */
function applyReflected(ctx: Ctx, bouncerPos: Pos, move: MoveData, user: BattleCreature) {
  const userPos = ctx.posOf(user);
  const bouncer = ctx.creature(bouncerPos);
  if (!userPos || !bouncer) return;
  if (move.hazard) {
    setHazard(ctx, userPos.side, move.hazard);
    return;
  }
  applyNonDamageEffects(ctx, bouncer, bouncerPos, user, userPos, move, new Set());
}

/** Applies the opposing side's entry hazards to an incoming creature. */
function applyHazards(ctx: Ctx, pos: Pos, c: BattleCreature) {
  const hz = ctx.s.hazards[pos.side === 0 ? 1 : 0];
  // Hazards sit on the side of the field the creature enters: they were set by the opponent.
  const own = ctx.s.hazards[pos.side];
  void hz;
  const boots = ctx.item(c)?.effect.kind === 'hazardBoots';
  const grounded = isGrounded(ctx, c);
  if (c.ability === 'magic-guard') return;
  if (own.stealthRock && !boots) {
    const eff = typeEffectiveness('Rock', effTypes(c));
    if (eff > 0) hurt(ctx, c, pos, Math.max(1, Math.floor((c.maxHp * eff) / 8)), 'hazard');
  }
  if (c.fainted || ctx.ended) return;
  if (own.spikes > 0 && grounded && !boots) {
    const frac = own.spikes === 1 ? 8 : own.spikes === 2 ? 6 : 4;
    hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / frac)), 'hazard');
  }
  if (c.fainted || ctx.ended) return;
  if (own.toxicSpikes > 0 && grounded) {
    if (c.types.includes('Poison')) {
      // A grounded Poison type absorbs the Toxic Spikes.
      own.toxicSpikes = 0;
      ctx.ev.push({ t: 'info', pos, msg: '{p} absorbed the toxic spikes!' });
    } else if (!boots) {
      tryStatus(ctx, c, pos, 'poison', false, own.toxicSpikes >= 2, true);
    }
  }
  if (c.fainted || ctx.ended) return;
  if (own.stickyWeb && grounded && !boots) {
    applyBoosts(ctx, c, pos, { spe: -1 }, false);
  }
}

/** Swaps a creature into a stone's forme: new stats / types / ability, HP kept. */
function applyForm(ctx: Ctx, pos: Pos, c: BattleCreature, form: MegaForm) {
  c.species = form.id;
  c.name = form.name;
  c.types = [...form.types] as typeof c.types;
  c.baseTypes = [...c.types];
  // Nature applies to the transformed stats too (it belongs to the creature, not the forme).
  const stats = calcStats(form.baseStats, LEVEL, c.nature);
  c.stats = { hp: c.stats.hp, atk: stats.atk, def: stats.def, spa: stats.spa, spd: stats.spd, spe: stats.spe };
  c.ability = form.ability;
  c.revealed.ability = false;
  ctx.ev.push({ t: 'mega', pos, species: form.id, name: form.name });
}

/** Primal Reversion and the Crowned formes (Red/Blue Orb, Rusted Sword/Shield): automatic on entry, once per side
 * per battle. Real Mega Evolution is NOT automatic: it is a player choice (see megaEvolve). */
function tryAutoForm(ctx: Ctx, pos: Pos, c: BattleCreature) {
  const item = ctx.item(c);
  if (item && item.effect.kind === 'megaStone' && !ctx.s.autoForm[pos.side]) {
    const form = MEGAS[item.effect.form];
    if (form && !isMegaForm(form.id) && form.base === c.species) {
      ctx.s.autoForm[pos.side] = true;
      applyForm(ctx, pos, c, form);
    }
  }
  // Mega Rayquaza: transforms on entry when it knows Dragon Ascent — no held item, no player choice.
  if (!ctx.s.autoForm[pos.side]) {
    const form = MEGAS['rayquaza-mega'];
    if (form && form.base === c.species && !c.transformBackup && c.moves.some((mv) => mv.id === 'dragon-ascent')) {
      ctx.s.autoForm[pos.side] = true;
      applyForm(ctx, pos, c, form);
    }
  }
}

/** Mega Evolution, resolved at the start of the turn. Spends the player's one Mega for the battle; the forme (and
 * the spent flag) persist through switching out until the creature faints. The stone is revealed publicly. */
function megaEvolve(ctx: Ctx, pos: Pos): boolean {
  const c = ctx.creature(pos);
  const form = c ? megaFormOf(ctx.s, ctx.dex, pos.side, c) : null;
  if (!c || !form) return false;
  ctx.s.mega[pos.side] = true;
  c.revealed.item = true;
  applyForm(ctx, pos, c, form);
  // The new forme's ability takes effect right away (Drought, Intimidate, ...).
  onEntry(ctx, pos, c);
  return true;
}

/** Entry abilities: weather setters, Intimidate, the Gen-8 entry boosts, Download/Frisk/Trace.
 * Plus the automatic Primal / Crowned formes on entry. */
function onEntry(ctx: Ctx, pos: Pos, c: BattleCreature) {
  tryAutoForm(ctx, pos, c);
  const weather: Record<string, WeatherName> = {
    drizzle: 'downpour', drought: 'heatwave', 'sand-stream': 'duststorm', 'snow-warning': 'frostfall',
    'primordial-sea': 'downpour', 'desolate-land': 'heatwave',
    nightfall: 'deepnight', 'haunting-mist': 'fog',
  };
  const w = weather[c.ability];
  if (w) {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
    setWeather(ctx, pos, w);
  }
  const surge: Record<string, TerrainName> = { 'electric-surge': 'electric', 'grassy-surge': 'grassy', 'misty-surge': 'misty', 'psychic-surge': 'psychic', 'hadron-engine': 'electric' };
  const terrain = surge[c.ability];
  if (terrain && ctx.s.terrain?.type !== terrain) {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
    ctx.s.terrain = { type: terrain, turns: ctx.item(c)?.id === 'terrain-extender' ? 8 : 5 };
    ctx.ev.push({ t: 'field', effect: `${terrain}Terrain`, on: true });
  }
  if (c.ability === 'screen-cleaner') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Screen Cleaner' });
    for (const side of [0, 1] as SideId[]) { const k = ctx.s.conditions[side]; k.reflect = k.lightScreen = k.auroraVeil = 0; }
  }
  // Delta Stream: strong winds blow while Mega Rayquaza is on the field.
  if (c.ability === 'delta-stream') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Delta Stream' });
    ctx.ev.push({ t: 'info', pos, msg: 'A mighty wind blows around the battlefield!' });
  }
  if (c.ability === 'imposter' && !c.transformBackup) {
    const foe = ctx.activePositions().find((p2) => p2.side !== pos.side);
    if (foe) runSpecial(ctx, 'before', pos, c, [foe], { id: 'imposter', name: 'Imposter', type: 'Normal', category: 'status', power: 0, accuracy: true, pp: 1, priority: 0, target: 'opponent', special: 'transform' });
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
  // Special Order: Sp. Atk +1 every time it enters battle.
  if (c.ability === 'special-order') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Special Order' });
    applyBoosts(ctx, c, pos, { spa: 1 }, true);
  }
  // Supreme Overlord: +10% Attack AND Sp. Attack per fainted ally on the holder's OWN side.
  // The boost is snapshotted at ENTRY (battle start counts as an entry — this hook runs for
  // the leads too): Showdown reads side.totalFainted at switch-in, and a faint while the
  // holder is already out has NO immediate effect — the multiplier only re-applies when the
  // holder switches out and enters again. The tally is the same per-faint-event tally Last
  // Respects reads (a revived ally that faints again counts again; a member carried over
  // fainted from a PREVIOUS battle does not — see checkFaint). The snapshot is silent here
  // (Huge Power style): the boost surfaces through damage, the {t:'ability'} toast fired at
  // hit time, and the admin damage trace — and only when it is above 1x.
  if (c.ability === 'supreme-overlord') {
    c.overlordStacks = ctx.s.sides[pos.side].totalFainted;
  }
  // Costar: copies the ally's stat stages (Doubles only).
  if (c.ability === 'costar' && ctx.s.activeCount > 1) {
    const ally = ctx.creature({ side: pos.side, slot: 1 - pos.slot });
    if (ally) {
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: 'costar', name: 'Costar' });
      c.boosts = { ...ally.boosts };
      info(ctx, pos, '{p} copied its ally\'s stat changes!');
    }
  }
  // Supersweet Syrup: every opponent's evasion falls by one stage.
  if (c.ability === 'supersweet-syrup') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Supersweet Syrup' });
    for (const fpos of ctx.activePositions()) {
      if (fpos.side === pos.side) continue;
      applyBoosts(ctx, ctx.creature(fpos)!, fpos, { evasion: -1 }, false, { c, pos });
    }
  }
  // Hospitality: heal the ally (Doubles).
  if (c.ability === 'hospitality' && ctx.s.activeCount > 1) {
    const ally = ctx.creature({ side: pos.side, slot: 1 - pos.slot });
    if (ally) {
      const amount = Math.min(ally.maxHp - ally.hp, Math.floor(ally.maxHp / 4));
      if (amount > 0) {
        c.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Hospitality' });
        ally.hp += amount;
        ctx.ev.push({ t: 'heal', target: { side: pos.side, slot: 1 - pos.slot }, amount, hp: ally.hp, maxHp: ally.maxHp, source: 'item' });
      }
    }
  }
  // Download: compare the first opposing creature's defenses.
  if (c.ability === 'download') {
    const foe = ctx.activePositions().find((p2) => p2.side !== pos.side);
    if (foe) {
      const fc = ctx.creature(foe)!;
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Download' });
      applyBoosts(ctx, c, pos, fc.stats.def <= fc.stats.spd ? { atk: 1 } : { spa: 1 }, true);
    }
  }
  // Frisk: reveal the opposing creatures' held items.
  if (c.ability === 'frisk') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: 'Frisk' });
    for (const fpos of ctx.activePositions()) {
      if (fpos.side !== pos.side && ctx.creature(fpos)!.item) ctx.creature(fpos)!.revealed.item = true;
    }
  }
  // Trace: copy a random opposing creature's battle ability.
  if (c.ability === 'trace') {
    const foes = ctx.activePositions().filter((p2) => p2.side !== pos.side && ctx.creature(p2)!.ability);
    if (foes.length) {
      const pick = ctx.creature(foes[ctx.rng.int(foes.length)])!;
      c.ability = pick.ability;
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
    }
  }
  // Multitype / RKS System: a Plate changes the creature's type.
  const plate = ctx.item(c);
  if ((c.ability === 'multitype' || c.ability === 'rks-system') && plate?.effect.kind === 'typeBoost' && plate.id.endsWith('-plate')) {
    c.types = [plate.effect.type];
  }
  if (c.ability === 'intimidate') {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: 'intimidate', name: 'Intimidate' });
    for (const fpos of ctx.activePositions()) {
      if (fpos.side === pos.side) continue;
      applyBoosts(ctx, ctx.creature(fpos)!, fpos, { atk: -1 }, false, { c, pos });
    }
  }
  // Wind Rider: Attack rises on entry while the creature's side has Tailwind.
  if (c.ability === 'wind-rider' && ctx.s.conditions[pos.side].tailwind > 0) {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: 'wind-rider', name: 'Wind Rider' });
    applyBoosts(ctx, c, pos, { atk: 1 }, true);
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
    case 'userSide':
    case 'foeSide':
      return [];
    case 'userAndAllies':
      return allyPos ? [pos, allyPos] : [pos];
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
      // Officially a single-target move may be aimed at ANY adjacent creature: the foe side
      // (0/1 or auto) or the user's own partner ('ally'; e.g. Simple Beam, Heal Pulse —
      // Bulbapedia "Targeting", Showdown 'normal'). Ally-aimed moves are NOT pulled by
      // Follow Me / Rage Powder redirection: those only seize moves that target the foe side.
      if (n > 1 && choice.target === 'ally') return allyPos ? [allyPos] : null;
      // Follow Me / Rage Powder pull single-target moves toward the creature that used them.
      const lure = n > 1 ? foes.find((f) => ctx.creature(f)!.redirect) : undefined;
      if (lure) return [lure];
      const wanted = n > 1 && typeof choice.target === 'number' ? choice.target : 0;
      const hit = foes.find((f) => f.slot === wanted);
      if (hit) return [hit];
      // Chosen target fainted or is missing: retarget the other opponent.
      return foes.length ? [foes[0]] : null;
    }
  }
}

/** Number of hits a multi-hit move makes this use. */
function rollHits(ctx: Ctx, user: BattleCreature, move: MoveData): number {
  if (!move.multiHit) return 1;
  const [min, max] = move.multiHit;
  if (min === max) return min;
  if (user.ability === 'skill-link') return max;
  if (min === 2 && max === 5) {
    const r = ctx.rng.int(100);
    return r < 35 ? 2 : r < 70 ? 3 : r < 85 ? 4 : 5;
  }
  return ctx.rng.range(min, max);
}

function runMove(ctx: Ctx, pos: Pos, user: BattleCreature, choice: Extract<SlotChoice, { type: 'move' }>, foeChoice?: SideChoice, actionIndex = 0) {
  const { opts } = ctx;
  void foeChoice;
  void actionIndex;
  // Truant / Slow Start turn-based gates.
  if (user.ability === 'truant' && user.turnsOnField % 2 === 1) {
    user.charging = null;
    user.recharge = false;
    ctx.ev.push({ t: 'cant', pos, reason: 'truant' });
    return;
  }
  // Destiny Bond / Grudge last until the user's next move.
  user.destinyBondActive = false;
  user.grudgeActive = false;
  // Flinch check (set when the creature was hit by a flinch-causing move earlier this turn).
  if (user.flinched) {
    user.flinched = false;
    user.charging = null;
    user.recharge = false;
    ctx.ev.push({ t: 'flinch', pos });
    if (user.ability === 'steadfast') {
      user.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: 'steadfast', name: 'Steadfast' });
      applyBoosts(ctx, user, pos, { spe: 1 }, true);
    }
    // Flinching officially disrupts a rampage (it pauses it in Gen II, but from Gen V on it ends it).
    disruptRampage(ctx, user, pos);
    return;
  }
  // Confusion: the counter ticks down each time the creature tries to move; at 0 it snaps out,
  // otherwise there is a 1/3 chance it hurts itself instead of moving.
  if (user.confusedTurns > 0) {
    user.confusedTurns--;
    if (user.confusedTurns <= 0) {
      ctx.ev.push({ t: 'confused', pos, turns: 0 });
    } else {
      ctx.ev.push({ t: 'info', pos, msg: '{p} is confused!' });
      const hurtSelf = opts.forceConfuse ?? ctx.rng.chance(1, 3);
      if (hurtSelf) {
        user.charging = null;
        user.recharge = false;
        const selfMove: MoveData = { ...STRUGGLE, power: 40, typeless: true };
        const me = { ...user, item: null, hp: user.hp, maxHp: user.maxHp };
        const result = calcDamage({ attacker: me, defender: me, move: selfMove, crit: false, roll: 100, spread: false, weather: null, trace: ctx.opts.traceDamage === true });
        if (result.trace) {
          result.trace.attacker = user.name;
          result.trace.defender = user.name;
          result.trace.steps.unshift({ kind: 'basePower', label: 'Confusion self-hit (fixed 40 BP)', from: STRUGGLE.power, to: 40, detail: 'typeless' });
        }
        // Hurting itself in confusion officially disrupts a rampage.
        disruptRampage(ctx, user, pos);
        hurt(ctx, user, pos, Math.max(1, Math.min(user.hp, result.damage)), 'confusion', false, result.trace);
        return;
      }
    }
  }
  // Infatuation: 50% chance to be immobilized (ends if the other creature has left the field).
  if (user.infatuatedBy) {
    const other = ctx.s.sides.flatMap((sd) => sd.team).find((c) => c.uid === user.infatuatedBy);
    if (!other || other.fainted || !ctx.posOf(other)) {
      user.infatuatedBy = null;
    } else {
      ctx.ev.push({ t: 'info', pos, msg: '{p} is in love with its foe!' });
      if (ctx.rng.chance(1, 2)) {
        user.charging = null;
        user.recharge = false;
        ctx.ev.push({ t: 'info', pos, msg: '{p} is immobilized by love!' });
        // Infatuation officially disrupts a rampage (Gen II and later).
        disruptRampage(ctx, user, pos);
        return;
      }
    }
  }
  if (user.status === 'sleep') {
    let stayAsleep = false;
    if (user.sleepTurns > 0 && opts.forceStatusAct !== true) {
      // Early Bird: sleep counts down twice as fast.
      user.sleepTurns -= user.ability === 'early-bird' ? 2 : 1;
      // Sleep Talk can be used while asleep.
      const chosenMove = choice.type === 'move' ? ctx.dex.moves[user.moves[choice.move]?.id ?? ''] : undefined;
      if (chosenMove?.special !== 'sleep-talk') {
        user.charging = null;
        user.recharge = false;
        ctx.ev.push({ t: 'cant', pos, reason: 'sleep' });
        user.protectCount = 0;
        // Being unable to move because of sleep officially disrupts a rampage.
        disruptRampage(ctx, user, pos);
        return;
      }
      stayAsleep = true;
    }
    if (!stayAsleep) {
      user.status = null;
      user.sleepTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: 'sleep' });
    }
  } else if (user.status === 'freeze') {
    const thaw = opts.forceStatusAct ?? ctx.rng.chance(1, 5);
    if (!thaw) {
      user.charging = null;
      user.recharge = false;
      ctx.ev.push({ t: 'cant', pos, reason: 'freeze' });
      user.protectCount = 0;
      // Being unable to move because of being frozen officially disrupts a rampage.
      disruptRampage(ctx, user, pos);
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
      // Full paralysis officially disrupts a rampage.
      disruptRampage(ctx, user, pos);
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

  user.movedThisTurn = true;
  // Encore: the creature is forced to repeat its last move.
  if (user.encoreTurns > 0 && user.encoreMoveId && !user.charging && choice.type === 'move') {
    const idx = user.moves.findIndex((m) => m.id === user.encoreMoveId && m.pp > 0);
    if (idx >= 0) choice = { ...choice, move: idx };
  }
  // A stored charge releases even if its PP was the last one: Struggle never replaces it.
  let struggling = !user.charging && mustStruggle(user, ctx.dex, ctx.s);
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
  } else if (user.charging) {
    move = ctx.dex.moves[user.charging]!;
    user.charging = null;
    release = true;
  } else {
    move = ctx.dex.moves[user.moves[choice.move].id];
  }

  // Damp: no creature on the field can use the self-KO explosion moves.
  if (!struggling && !release && SELF_KO_MOVES.includes(move.id)
    && ctx.activePositions().some((p2) => ctx.creature(p2)?.ability === 'damp')) {
    ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: [] });
    info(ctx, pos, '{p} cannot use that move while Damp is active!');
    return;
  }

  // Moves can be blocked after they were chosen (Taunt, Disable and Torment applied earlier this turn).
  if (!struggling && !release) {
    const why = moveBlockedReason(ctx, user, move);
    if (why) {
      ctx.ev.push({ t: 'info', pos, msg: `{p} can't use ${move.name} because of ${why}!` });
      // Disable failing the locked rampage move officially disrupts the rampage.
      disruptRampage(ctx, user, pos);
      return;
    }
  }
  // Pressure (Showdown rule, Bulbapedia "Pressure (Ability)"): a move that TARGETS a Pressure
  // holder costs the user 1 extra PP — once PER USE, not per target (a spread move aimed at
  // two Pressure holders deducts 2 total, not 3), and the holder's OWN moves pay too when they
  // target ANOTHER Pressure holder (any side; only the user itself is exempt). Engine seams
  // that do NOT trigger it (all stay engine-consistent):
  //  - Struggle: the engine's struggle path never calls `spend` (no PP to consume).
  //  - Dancer copies and other nested executions (Snatch, Metronome rolls, ...): they enter at
  //    executeMove without a `spend` call, so they consume no PP at all.
  //  - Locked rampage repeats (Outrage turn 2+): only the first use consumes PP in this engine.
  //  - Charge two-stage moves: PP is spent on the CHARGE turn only — so Pressure is applied
  //    there (targets are resolved the same way they will be at release), and the free release
  //    turn costs nothing.
  //  - Failed/blocked uses that already spent PP above still spend the Pressure cost (canon:
  //    a PP-consuming use consumes normally). Uses that find NO target resolve to `null` here
  //    and pay the plain cost only.
  const spend = (bm: BattleCreature['moves'][number]) => {
    const targets = struggling || release ? null : resolveTargets(ctx, pos, move, choice);
    const pressurized = !!targets?.some((t) => !(t.side === pos.side && t.slot === pos.slot)
      && ctx.creature(t)?.ability === 'pressure');
    bm.pp = Math.max(0, bm.pp - (pressurized ? 2 : 1));
    if (!user.revealed.moves.includes(bm.id)) user.revealed.moves.push(bm.id);
    const item = ctx.item(user);
    const lockable = item?.effect.kind === 'choiceAtk' || item?.effect.kind === 'choiceSpe' || item?.effect.kind === 'choiceSpa';
    if (lockable && user.choiceLock === null) user.choiceLock = bm.id;
  };

  // A locked rampage repeats its move without spending further PP (official rule): only the first use
  // of a rampage move consumes PP.
  const rampageContinue = isRampaging(user, ctx.dex) && user.rampageMoveId === move.id;
  if (!struggling && !release && !rampageContinue) {
    const bm = user.moves[choice.move];
    // Charge moves: the first turn only charges (skipped in sunny weather for Solar Beam,
    // or once per battle by a Power Herb).
    const chargeTurn = !!move.charge && !(move.sunSkip && (ctx.s.weather?.type === 'heatwave' || user.ability === 'mega-sol'));
    const powerHerb = chargeTurn && ctx.item(user)?.effect.kind === 'powerHerb';
    if (chargeTurn && !powerHerb) {
      spend(bm);
      const targets = resolveTargets(ctx, pos, move, choice);
      ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: targets ?? [] });
      user.charging = move.id;
      user.chargeTarget = choice.target;
      ctx.ev.push({ t: 'charge', pos, move: move.id, name: move.name });
      return;
    }
    spend(bm);
    if (chargeTurn && powerHerb) consumeItem(ctx, user, pos, 'herb'); // the charge is skipped entirely
  }
  // Consecutive-use streak (Rollout, Fury Cutter, Torment, Encore all look at the last move used).
  const streak = user.lastMoveId === move.id ? user.consecutiveUses + 1 : 0;
  user.consecutiveUses = streak;
  user.lastMoveId = move.id;

  // Rampage moves (Outrage, Thrash, Petal Dance, Raging Fury): the first successful use locks the user
  // in for 2-3 turns total (official duration for all four moves). Each locked turn repeats the move
  // automatically; when the FINAL turn completes, the user becomes confused due to fatigue. A turn on
  // which the move is not successful (miss, Protect, type immunity) officially disrupts the rampage.
  const evLen = ctx.ev.length;
  executeMove(ctx, pos, user, move, choice, foeChoice, streak, struggling, false, release);

  if (move.rampage && !struggling && !release) {
    const succeeded = ctx.ev.slice(evLen).some((e) => e.t === 'damage' && e.source === 'move');
    if (rampageContinue) {
      if (succeeded && --user.rampageTurns <= 0) {
        // The rampage fully ran its course: confusion due to fatigue (self-inflicted, so it ignores
        // the user's own Safeguard; a real confusion, so Lum Berry still cures it).
        user.rampageMoveId = null;
        user.rampageTurns = 0;
        if (!user.fainted && !ctx.ended) {
          info(ctx, pos, '{p} became confused due to fatigue!');
          tryConfuse(ctx, user, pos, false, true);
        }
      } else if (!succeeded) {
        disruptRampage(ctx, user, pos);
      }
    } else if (succeeded && !user.fainted && !ctx.ended) {
      // First successful use: enter the rampage. This turn counts as the first of 2-3.
      user.rampageMoveId = move.id;
      user.rampageTurns = ctx.rng.range(2, 3) - 1; // turns remaining after this one
      info(ctx, pos, '{p} went on a rampage!');
    }
  }
}

/** Everything that happens once a move is actually being used (targets, hits, secondary effects). */
function executeMove(ctx: Ctx, pos: Pos, user: BattleCreature, move: MoveData, choice: Extract<SlotChoice, { type: 'move' }>, foeChoice: SideChoice | undefined, streak: number, struggling: boolean, nested = false, release = false): void {
  const { opts } = ctx;
  // One activation streak per move execution: every (pos, ability) pair announces at most once
  // across all targets and all hits of this use (the announceAbility dedupe set).
  const announced = new Set<string>();
  // Arcana: imprint and shell moves carry their current type from here on.
  const shownType = move.imprint || move.shellMove ? arcanaMoveType(user, move) : undefined;
  if (shownType) move = { ...move, type: shownType };
  // Arcana: a duet move gets its bonus when the partner already landed one this turn.
  if (move.duet && ctx.s.activeCount > 1 && ctx.s.sides[pos.side].team.some((c) => c.uid !== user.uid && c.duetTurn === ctx.s.turn)) {
    move = { ...move, duetBonus: true, ...(move.duet === 'crescendo' ? { target: 'allOpponents' as const } : {}) };
  }
  if (user.electrified && !move.typeless && move.type !== 'Electric') move = { ...move, type: 'Electric' };
  const targets = resolveTargets(ctx, pos, move, choice);
  ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: targets ?? [], ...(shownType ? { moveType: move.type } : {}) });
  if (move.duetBonus) info(ctx, pos, '{p} joined the duet!');
  // Arcana: a second debt cannot be taken on (Metronome, Encore and the like).
  if (move.debt && user.debt) {
    ctx.ev.push({ t: 'fail', pos, reason: 'debt owed' });
    return;
  }
  // Powder: a Fire move used by a powdered creature fails and hurts it.
  if (user.powdered && move.type === 'Fire') {
    ctx.ev.push({ t: 'info', pos, msg: '{p} was caught by the powder and its move failed!' });
    hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 4)), 'item');
    return;
  }
  // Snatch: a self-targeting move is stolen by a waiting opponent.
  if (!nested && move.category === 'status' && (move.target === 'self' || move.target === 'userSide' || move.target === 'userAndAllies') && !move.protect) {
    const thief = ctx.activePositions().map((p2) => ({ p2, c: ctx.creature(p2)! })).find((x) => x.p2.side !== pos.side && x.c.snatching);
    if (thief) {
      thief.c.snatching = false;
      ctx.ev.push({ t: 'info', pos: thief.p2, msg: `{p} snatched the move!` });
      executeMove(ctx, thief.p2, thief.c, move, choice, foeChoice, 0, false, true);
      return;
    }
  }

  if (move.protect || move.protectKind) {
    const kind = move.protectKind ?? 'normal';
    const tooLate = kind === 'mat' && user.turnsOnField > 0;
    const ok = !tooLate && (user.protectCount === 0 || roll(ctx, 1, Math.pow(3, user.protectCount), undefined));
    if (ok) {
      user.protectCount++;
      if (kind === 'endure') {
        user.enduring = true;
        ctx.ev.push({ t: 'info', pos, msg: '{p} braced itself!' });
      } else {
        user.protectKind = kind;
        if (kind === 'normal' || kind === 'spiky' || kind === 'king' || kind === 'baneful' || kind === 'silk' || kind === 'obstruct' || kind === 'burning') user.protectedThisTurn = true;
        ctx.ev.push({ t: 'protect', pos });
      }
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
  if (move.oath) {
    declareOath(ctx, pos, user, move, targets[0]!);
    ctx.s.lastMove = move.id;
    return;
  }
  if (move.target === 'field' || move.target === 'userSide' || move.target === 'foeSide') {
    runFieldMove(ctx, pos, user, move);
    return;
  }

  // Fake Out / First Impression: only on the user's first turn after entry.
  if (move.fakeOut && user.turnsOnField > 0) {
    ctx.ev.push({ t: 'fail', pos, reason: 'not first turn' });
    return;
  }
  // Upper Hand: officially fails unless the target is readying a damaging move with priority +1..+3
  // and has not yet acted; on a hit it flinches (flinchChance 100 in the move data). The target's
  // chosen action this turn arrives as `foeChoice` (per-slot, the same context Counter/Snatch rely on).
  if (move.id === 'upper-hand') {
    const tpos0 = targets[0];
    const target = tpos0 ? ctx.creature(tpos0) : null;
    const foeSel = tpos0 && target ? foeChoice?.[tpos0.slot] : undefined;
    const foeMove = target && foeSel && foeSel.type === 'move' ? selectedMove(ctx, target, foeSel) : null;
    // Only damaging moves qualify. Prankster and Triage only boost status/healing moves, which never
    // do; Gale Wings grants priority to Flying attacks at full HP and does.
    let foePrio = foeMove && foeMove.category !== 'status' ? foeMove.priority : 0;
    if (foePrio > 0 && target!.ability === 'gale-wings' && foeMove!.type === 'Flying' && target!.hp === target!.maxHp) foePrio += 1;
    if (!foeMove || foePrio <= 0 || foePrio > 3 || target!.movedThisTurn) {
      ctx.ev.push({ t: 'fail', pos, reason: 'no priority move' });
      return;
    }
  }
  // Counter / Mirror Coat: reflect damage received this turn (cleared each turn in resolveTurn).
  if ((move.counter || move.damageRule === 'metalBurst') && !user.fainted) {
    const received = move.damageRule === 'metalBurst' ? user.receivedPhysical + user.receivedSpecial : move.counter === 'physical' ? user.receivedPhysical : user.receivedSpecial;
    const src = user.lastHitBy;
    if (received > 0 && src && ctx.creature(src)) {
      const attacker = ctx.creature(src)!;
      if (!attacker.fainted) {
        ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: [src] });
        const hpBefore = attacker.hp;
        if (!hurt(ctx, attacker, src, Math.max(1, Math.floor(received * (move.damageRule === 'metalBurst' ? 1.5 : 2))), 'counter') && attacker.ability === 'kintsugi') kintsugi(ctx, attacker, src, hpBefore, move.category);
      } else ctx.ev.push({ t: 'fail', pos, reason: 'no target' });
    } else ctx.ev.push({ t: 'fail', pos, reason: 'no target' });
    return;
  }
  // Rapid Spin: clears the user's side hazards, trapping and Leech Seed.
  if (move.rapidSpin) {
    ctx.s.hazards[pos.side] = { stealthRock: false, spikes: 0, toxicSpikes: 0, stickyWeb: false };
    user.trappedTurns = 0;
    user.trappedBy = null;
    user.seeded = false;
    user.seededBy = null;
  }
  // Destiny Bond / Grudge activate until the user's next move.
  if (move.destinyBond) user.destinyBondActive = true;
  if (move.grudge) user.grudgeActive = true;
  // Perish Song: every active creature gets a 3-turn countdown (Soundproof blocks it).
  if (move.perishSong) {
    ctx.ev.push({ t: 'move', pos, uid: user.uid, move: move.id, name: move.name, targets: ctx.activePositions() });
    for (const p2 of ctx.activePositions()) {
      const c2 = ctx.creature(p2)!;
      if (c2.ability === 'soundproof') continue;
      if (c2.perishCount === 0) {
        c2.perishCount = 3;
        ctx.ev.push({ t: 'perish', pos: p2, count: 3 });
      }
    }
    return;
  }

  if (move.special) {
    // Special-handled moves aimed at a foe still have to get past protection and the accuracy check.
    const foeAimed = targets.length > 0 && targets[0].side !== pos.side && move.category === 'status';
    if (foeAimed) {
      const t0 = ctx.creature(targets[0]);
      if (t0) {
        const guard = protectingCreature(ctx, user, t0, targets[0], move);
        if (guard) {
          ctx.ev.push({ t: 'protected', target: targets[0] });
          return;
        }
        if (move.accuracy !== true && !opts.forceHit && user.lockOnUid !== t0.uid) {
          const evasion = t0.identified ? Math.min(0, t0.boosts.evasion) : t0.boosts.evasion;
          const acc = Math.floor(move.accuracy * accuracyStageMultiplier(clampStage(user.boosts.accuracy - evasion)));
          if (ctx.rng.int(100) >= acc) {
            ctx.ev.push({ t: 'miss', pos, target: targets[0] });
            return;
          }
        }
      }
    }
    const r = runSpecial(ctx, 'before', pos, user, targets, move, { choice, foeChoice });
    if (r === 'fail') {
      ctx.ev.push({ t: 'fail', pos });
      return;
    }
    if (r === 'done') {
      ctx.s.lastMove = move.id;
      return;
    }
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
  let relayed = false;
  /** Targets this use damaged (directly or through a substitute), for Echo and Tether. */
  const struck: { tpos: Pos; uid: string; sub: boolean }[] = [];
  const markStruck = (tpos: Pos, uid: string, sub: boolean) => {
    if ((move.echo || move.tether) && !struck.some((x) => x.uid === uid)) struck.push({ tpos, uid, sub });
  };

  /** Applies one hit of the move to one target. Returns true when another hit may follow. */
  const hitTarget = (tpos: Pos, hitNo: number): boolean => {
    const target = ctx.creature(tpos);
    if (!target) return false;
    const isSelf = tpos.side === pos.side && tpos.slot === pos.slot;
    const hpBefore = target.hp;
    // Mold Breaker / Teravolt / Turboblaze: the user's moves ignore the defender's ability.
    const tAb = user.ability === 'mold-breaker' || user.ability === 'teravolt' || user.ability === 'turboblaze' ? '' : target.ability;
    // Piercing Drill: this physical hit punches through protection at 1/4 damage.
    let drilled = false;
    if (!isSelf) {
      const guard = protectingCreature(ctx, user, target, tpos, move);
      if (guard) {
        // Phantom Force and Shadow Force strike through protection on their release turn and remove
        // its effects for the rest of the turn (official: Bulbapedia "Shadow Force" — "hits the
        // target even if it is protected by a protection move, and removes the effects of protection
        // moves from the target for the remainder of the turn"; protection is NOT removed when the
        // move cannot affect the target, e.g. a Ghost move vs a Normal type).
        const phased = release && (move.id === 'phantom-force' || move.id === 'shadow-force')
          && typeEffectiveness(move.type, effTypes(target)) !== 0;
        if (phased) {
          guard.protectedThisTurn = false;
          guard.protectKind = null;
        } else if (user.ability === 'piercing-drill' && move.category === 'physical') {
          drilled = true;
        } else {
          ctx.ev.push({ t: 'protected', target: tpos });
          if (hitNo === 0) onProtectContact(ctx, user, pos, guard, move);
          return false;
        }
      }
      // Telepathy: the ally refuses to be hit by the user's spread moves.
      if (tpos.side === pos.side && move.category !== 'status' && targets.length > 1 && target.ability === 'telepathy') {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'telepathy', name: 'Telepathy' });
        ctx.ev.push({ t: 'immune', target: tpos });
        return false;
      }
    }
    // Sucker Punch: only if the target is about to use a damaging move.
    if (move.suckerPunch && !isSelf) {
      const foeCh = foeChoice?.[tpos.slot];
      const foeMove = foeCh?.type === 'move' && !mustStruggle(target, ctx.dex, ctx.s) ? ctx.dex.moves[target.moves[foeCh.move]?.id ?? ''] : null;
      if (!foeMove || foeMove.category === 'status') {
        ctx.ev.push({ t: 'fail', pos, reason: 'target not attacking' });
        return false;
      }
    }
    // Fake Out: only on the user's first turn (already checked) — flinch applies at hit time.
    // Magic Bounce / Magic Coat: status moves aimed at the holder are reflected back at the user.
    if ((target.ability === 'magic-bounce' || target.magicCoat) && !isSelf && isReflectable(move)) {
      if (target.magicCoat) ctx.ev.push({ t: 'info', pos: tpos, msg: '{p} bounced the move back!' });
      else {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'magic-bounce', name: 'Magic Bounce' });
      }
      applyReflected(ctx, tpos, move, user);
      return false;
    }
    // Substitute blocks status moves aimed at the creature behind it — except sound-based ones:
    // from Gen VI on, sound moves bypass Substitute and affect the target directly (Bulbapedia
    // "Substitute (move)"; Showdown "bypasssub"). So Parting Shot's stat drops land through the
    // doll and the user still pivots; Growl/Sing/Perish Song behave the same.
    if (!isSelf && move.category === 'status' && target.substitute > 0 && user.ability !== 'infiltrator' && !hasFlag(move, 'sound') && (move.status || move.boosts || move.confuseChance || move.leechSeed || move.taunt || move.encore || move.disable || move.torment || move.trap)) {
      ctx.ev.push({ t: 'info', pos: tpos, msg: '{p} is protected by its substitute!' });
      return false;
    }
    // Bulletproof / Soundproof / Overcoat: whole move families are matched by flag below, together
    // with the real Grass-type powder immunity and Wind Rider.
    if (!isSelf) {
      // Good as Gold: status moves cannot touch the holder at all.
      if (tAb === 'good-as-gold' && move.category === 'status') {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'good-as-gold', name: 'Good as Gold' });
        ctx.ev.push({ t: 'immune', target: tpos });
        return false;
      }
    }
    // Semi-invulnerability: while a charge move with an invulnerability state is charging
    // (Fly, Dig, Dive, Phantom Force, ...), only moves whose chargeHit list includes that state can
    // hit it (Gust/Twister/Thunder vs air, Earthquake/Magnitude vs ground, Surf/Whirlpool vs water;
    // nothing vs ghost). Official universal exceptions (Bulbapedia "Semi-invulnerable turn"):
    // No Guard on either combatant and Lock-On/Mind Reader aim strike through, because No Guard
    // ignores accuracy/evasion checks and the semi-invulnerable turn is enforced AS an accuracy
    // failure in the real games.
    const invuln = !isSelf && target.charging && !move.typeless ? ctx.dex.moves[target.charging]?.chargeState : undefined;
    if (invuln && !move.chargeHit?.includes(invuln)
      && user.ability !== 'no-guard' && tAb !== 'no-guard' && user.lockOnUid !== target.uid) {
      ctx.ev.push({ t: 'immune', target: tpos, reason: 'dodge' });
      return false;
    }
    if (!isSelf && move.accuracy !== true && !opts.forceHit && (hitNo === 0 || move.escalating)
      && user.ability !== 'no-guard' && target.ability !== 'no-guard') {
      const evasion = target.identified ? Math.min(0, target.boosts.evasion) : target.boosts.evasion;
      // Simple: the holder's own accuracy and evasion stages count twice.
      const targetEvasion = tAb === 'simple' ? Math.max(-6, Math.min(6, evasion * 2)) : evasion;
      const stage = clampStage((user.ability === 'simple' ? Math.max(-6, Math.min(6, user.boosts.accuracy * 2)) : user.boosts.accuracy) - targetEvasion);
      const uItem = ctx.item(user);
      const dItem = ctx.item(target);
      const uAcc = (uItem?.effect.kind === 'accuracyAmp' ? uItem.effect.multiplier : 1)
        * (user.ability === 'compound-eyes' ? 1.3 : 1);
      let dEvade = dItem?.effect.kind === 'evasion' ? dItem.effect.fraction : 1;
      // Sand Veil / Snow Cloak: a 20% miss chance while their weather is active.
      if (tAb === 'sand-veil' && ctx.s.weather?.type === 'duststorm') dEvade *= 0.8;
      if (tAb === 'snow-cloak' && ctx.s.weather?.type === 'frostfall') dEvade *= 0.8;
      // Tangled Feet: moves aimed at a confused creature are half as accurate.
      if (tAb === 'tangled-feet' && target.confusedTurns > 0) dEvade *= 0.5;
      // Hustle: physical moves have 0.8x accuracy.
      const uHustle = user.ability === 'hustle' && move.category === 'physical' ? 0.8 : 1;
      const gravity = ctx.s.rooms.gravity > 0 ? 5 / 3 : 1;
      const baseAcc = user.ability === 'mega-sol' && (move.id === 'thunder' || move.id === 'hurricane') ? 50 : move.accuracy;
      // Fog: everyone but Ghost types aims worse.
      const haze = ctx.s.weather?.type === 'fog' && !effTypes(user).includes('Ghost') ? FOG_ACCURACY : 1;
      const acc = Math.floor(baseAcc * accuracyStageMultiplier(stage) * uAcc * dEvade * uHustle * gravity * haze);
      const sure = user.lockOnUid === target.uid;
      if (!sure && ctx.rng.int(100) >= acc) {
        ctx.ev.push({ t: 'miss', pos, target: tpos });
        // Blunder Policy: Speed +2 once when the holder's move misses.
        const blunder = ctx.item(user);
        if (blunder?.effect.kind === 'blunderPolicy') {
          consumeItem(ctx, user, pos, 'boost');
          applyBoosts(ctx, user, pos, { spe: 2 }, true);
        }
        return false;
      }
    }

    if (damaging) {
      const hitInfo = movePower(ctx, user, target, move, hitNo, streak);
      if (move.relay && user.relayTurn === ctx.s.turn) {
        hitInfo.power = Math.floor(hitInfo.power * RELAY_MULTIPLIER);
        if (!relayed) info(ctx, pos, '{p} relayed the momentum!');
        relayed = true;
      }
      const hitMove: MoveData = hitInfo.power !== move.power || hitInfo.type !== move.type ? { ...move, power: hitInfo.power, type: hitInfo.type } : move;
      // Type-converting abilities announce when a move actually changes type (Normalize, the
      // -ate family, Dragonize, Liquid Voice) — one toast per move use via `announced`.
      if (!move.typeless && hitInfo.type !== move.type
        && ['normalize', 'refrigerate', 'pixilate', 'aerilate', 'galvanize', 'dragonize', 'liquid-voice'].includes(user.ability)) {
        announceAbility(ctx, announced, pos, user.ability);
      }
      // Mega Sol acts as if the sun were up: Fire moves 1.5x, Water moves 0.5x, and its
      // Weather Ball behaves as Fire (a type change) — announce when any of that applied.
      if (!move.typeless && user.ability === 'mega-sol'
        && (hitInfo.type !== move.type || move.type === 'Fire' || move.type === 'Water')) {
        announceAbility(ctx, announced, pos, user.ability);
      }
      // Contact status for the contact-gated abilities below (Flame Body, Gooey, Rough Skin, ...).
      const contact = makesContact({ ability: user.ability, item: ctx.item(user) }, hitMove);
      let eff = moveEffectiveness(ctx, move, hitMove.type, target, user);
      // Dazzling / Queenly Majesty / Armor Tail: priority moves cannot hit.
      if (move.priority > 0 && (tAb === 'dazzling' || tAb === 'queenly-majesty' || tAb === 'armor-tail')) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: target.ability, name: ABILITY_NAME(target.ability) });
        ctx.ev.push({ t: 'immune', target: tpos });
        return false;
      }
      // Flag immunities: Soundproof (sound), Bulletproof (ball/bomb), Overcoat and Safety Goggles
      // (powder), Wind Rider (wind — it boosts Attack instead of just blocking), plus the real
      // Grass-type immunity to powder moves.
      const flagImmune = (target.ability === 'soundproof' && hasFlag(move, 'sound'))
        || (target.ability === 'bulletproof' && hasFlag(move, 'ballistics'))
        || ((target.ability === 'overcoat' || ctx.item(target)?.effect.kind === 'weatherGoggles') && hasFlag(move, 'powder'))
        || (hasFlag(move, 'powder') && target.types.includes('Grass'));
      const windRider = target.ability === 'wind-rider' && hasFlag(move, 'wind');
      if (flagImmune || windRider) {
        if (windRider || ['soundproof', 'bulletproof', 'overcoat'].includes(target.ability)) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: target.ability, name: ABILITY_NAME(target.ability) });
        }
        ctx.ev.push({ t: 'immune', target: tpos });
        if (windRider) applyBoosts(ctx, target, tpos, { atk: 1 }, true);
        return false;
      }
      // Ability immunities (with their secondary effects where implemented).
      const absorbHeal = (ability: string) => {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability, name: ABILITY_NAME(target.ability) });
        if (tAb === 'eelevate') return; // immunity only; its boost comes from knockouts
        if (tAb === 'water-absorb' || tAb === 'volt-absorb' || tAb === 'dry-skin' || tAb === 'earth-eater') {
          const amount = Math.min(target.maxHp - target.hp, Math.floor(target.maxHp / 4));
          if (amount > 0) {
            target.hp += amount;
            ctx.ev.push({ t: 'heal', target: tpos, amount, hp: target.hp, maxHp: target.maxHp, source: 'item' });
          }
        } else {
          applyBoosts(ctx, target, tpos, tAb === 'motor-drive' ? { spe: 1 } : tAb === 'lightning-rod' || tAb === 'storm-drain' ? { spa: 1 } : tAb === 'well-baked-body' ? { def: 1 } : { atk: 1 }, false);
        }
      };
      const immuneTo = (t: TypeName): boolean => {
        switch (tAb) {
          case 'levitate': return t === 'Ground';
          case 'flash-fire': return t === 'Fire';
          case 'water-absorb': case 'storm-drain': case 'dry-skin': return t === 'Water';
          case 'well-baked-body': return t === 'Dark';
          case 'earth-eater': case 'eelevate': return t === 'Ground';
          case 'volt-absorb': case 'motor-drive': case 'lightning-rod': return t === 'Electric';
          case 'sap-sipper': return t === 'Grass';
          default: return false;
        }
      };
      if (!move.typeless && immuneTo(hitMove.type)) {
        ctx.ev.push({ t: 'immune', target: tpos });
        absorbHeal(target.ability!);
        return false;
      }
      // Air Balloon: immune to Ground moves while held; the balloon pops when hit (a Ground
      // move pops it without dealing damage; non-Ground hits pop it after dealing damage).
      const balloon = ctx.item(target)?.effect.kind === 'airBalloon';
      if (eff === 0 || (balloon && move.type === 'Ground')) {
        ctx.ev.push({ t: 'immune', target: tpos });
        if (balloon && move.type === 'Ground') consumeItem(ctx, target, tpos, 'pop');
        return false;
      }
      // Wonder Guard: only super-effective hits connect.
      if (tAb === 'wonder-guard' && eff <= 1) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'wonder-guard', name: 'Wonder Guard' });
        ctx.ev.push({ t: 'immune', target: tpos });
        return false;
      }
      const [cn, cd] = critOdds((move.critStage ?? 0) + (ctx.item(user)?.effect.kind === 'critBonus' ? 1 : 0) + (user.focusEnergy ? 2 : 0)
        + (user.ability === 'super-luck' ? 1 : 0));
      const critBlocked = tAb === 'battle-armor' || tAb === 'shell-armor' || ctx.s.conditions[tpos.side].luckyChant > 0;
      // Merciless: always crits poisoned targets.
      const merciless = (target.status === 'poison' && user.ability === 'merciless') || user.laserFocus;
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
      // Screens/terrain/aura multipliers, plus the field-ability activations among them.
      const fieldMult = fieldMultiplier(ctx, user, target, tpos, move, hitMove.type, crit);
      // Admin trace (optional): the doubled charged hit is recorded as its own power step.
      const hitMoveUsed = move.chargeHitDouble && invuln ? { ...hitMove, power: hitMove.power * 2 } : hitMove;
      const result = calcDamage({
        attacker: { ...user, item: ctx.item(user), types: effTypes(user) },
        defender: { ...target, item: ctx.item(target), types: effTypes(target), ability: tAb },
        move: hitMoveUsed,
        crit,
        roll: dmgRoll,
        spread,
        weather: ctx.s.weather?.type ?? null,
        multiplier: fieldMult.m,
        effectiveness: eff,
        wonderRoom: ctx.s.rooms.wonderRoom > 0,
        trace: ctx.opts.traceDamage === true,
      });
      const tr = result.trace;
      if (tr) {
        tr.attacker = user.name;
        tr.defender = target.name;
        // The engine's move-power rules (Last Respects, Flail, Weather Ball, ...) applied
        // BEFORE calcDamage — record them as the trace's first basePower step.
        if (hitInfo.power !== move.power) tr.steps.unshift({ kind: 'basePower', label: 'Move power rule', from: move.power, to: hitInfo.power, detail: move.powerRule ?? 'variable power' });
        if (hitMoveUsed !== hitMove) tr.steps.unshift({ kind: 'basePower', label: 'Charged hit (power ×2)', from: hitMove.power, to: hitMoveUsed.power });
      }
      // Post-calc steps append to the same trace (the pipeline continues after calcDamage).
      const traceHalf = (kind: DamageTraceKind, label: string, detail?: string) => {
        if (tr) {
          const before = dmg;
          dmg = Math.floor(dmg / 2);
          tr.steps.push({ kind, label, from: before, to: dmg, multiplier: 0.5, ...(detail ? { detail } : {}) });
        } else {
          dmg = Math.floor(dmg / 2);
        }
      };
      let dmg = result.damage;
      // The abilities that modified this hit announce themselves (damage-modifier class:
      // Sharpness, Technician, Multiscale-adjacent stat blockers, auras, ...), one toast per
      // activation streak. Defender-side abilities belong to the target, attacker-side to the user.
      if (result.fired.attacker) announceAbility(ctx, announced, pos, result.fired.attacker);
      if (result.fired.defender) announceAbility(ctx, announced, tpos, result.fired.defender);
      for (const f of fieldMult.fired) announceAbility(ctx, announced, f.pos, f.ability);
      if (move.damageRule === 'ohko' && (tAb === 'sturdy' || (move.id === 'sheer-cold' && target.types.includes('Ice')))) {
        ctx.ev.push({ t: 'immune', target: tpos });
        return false;
      }
      const ruled = ruleDamage(ctx, user, target, move, eff);
      if (ruled !== null) {
        if (ruled <= 0) {
          ctx.ev.push({ t: 'fail', pos, reason: move.damageRule === 'endeavor' ? 'no effect' : undefined });
          return false;
        }
        if (tr) {
          const before = dmg;
          dmg = ruled;
          tr.steps.push({ kind: 'rule', label: 'Fixed-damage rule', from: before, to: dmg, detail: move.damageRule });
        } else {
          dmg = ruled;
        }
      }
      if (user.charged && hitMove.type === 'Electric') user.charged = false;
      if (berryHalved) traceHalf('item', `${tPre!.name} (resist berry ×0.5)`);
      if (drilled) {
        if (tr) {
          const before = dmg;
          dmg = Math.max(1, Math.floor(dmg / 4));
          tr.steps.push({ kind: 'ability', label: 'Drill-clash counter (÷4)', from: before, to: dmg, multiplier: 0.25 });
        } else {
          dmg = Math.max(1, Math.floor(dmg / 4));
        }
      }
      // Multiscale/Shadow Shield halve damage at full HP; Ice Scales halves special damage;
      // Purifying Salt halves Ghost damage; Water Bubble halves Water damage.
      if ((tAb === 'multiscale' || tAb === 'shadow-shield') && target.hp === target.maxHp) {
        traceHalf('ability', 'Multiscale (full HP ×0.5)');
        target.revealed.ability = true;
        announceAbility(ctx, announced, tpos, tAb);
      }
      if (tAb === 'ice-scales' && move.category === 'special') {
        traceHalf('ability', 'Ice Scales (special ×0.5)');
        target.revealed.ability = true;
        announceAbility(ctx, announced, tpos, tAb);
      }
      if (tAb === 'purifying-salt' && move.type === 'Ghost') {
        traceHalf('ability', 'Purifying Salt (Ghost ×0.5)');
        target.revealed.ability = true;
        announceAbility(ctx, announced, tpos, tAb);
      }
      if (tAb === 'water-bubble' && move.type === 'Water') {
        traceHalf('ability', 'Water Bubble (Water ×0.5)');
        target.revealed.ability = true;
        announceAbility(ctx, announced, tpos, tAb);
      }
      const tItem = ctx.item(target);
      let survived = false;
      if (target.enduring && dmg >= target.hp) {
        if (tr && dmg !== target.hp - 1) tr.steps.push({ kind: 'survive', label: 'Endured', from: dmg, to: target.hp - 1, detail: 'left with 1 HP' });
        dmg = target.hp - 1;
        ctx.ev.push({ t: 'endured', pos: tpos });
      } else if (tItem?.effect.kind === 'focusSurvive' && target.hp === target.maxHp && dmg >= target.hp) {
        if (tr) tr.steps.push({ kind: 'survive', label: `${tItem.name} (survived)`, from: dmg, to: target.hp - 1, detail: 'left with 1 HP' });
        dmg = target.hp - 1;
        survived = true;
      } else if (tItem?.effect.kind === 'chanceSurvive' && dmg >= target.hp
        && roll(ctx, Math.round(tItem.effect.fraction * 100), 100, opts.forceSurvive)) {
        if (tr) tr.steps.push({ kind: 'survive', label: `${tItem.name} (survived)`, from: dmg, to: target.hp - 1, detail: 'left with 1 HP' });
        dmg = target.hp - 1;
        survived = false; // Focus Band is not consumed and can trigger again
        ctx.ev.push({ t: 'item', pos: tpos, item: tItem.id, name: tItem.name, effect: 'survive' });
      } else if (tAb === 'sturdy' && target.hp === target.maxHp && dmg >= target.hp) {
        if (tr) tr.steps.push({ kind: 'survive', label: 'Sturdy (survived)', from: dmg, to: target.hp - 1, detail: 'left with 1 HP' });
        dmg = target.hp - 1;
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'sturdy', name: 'Sturdy' });
      }
      if (target.substitute > 0 && user.ability !== 'infiltrator' && !isSelf) {
        const sd = Math.min(dmg, target.substitute);
        target.substitute -= sd;
        totalDamage += sd;
        hitAny = true;
        markStruck(tpos, target.uid, true);
        ctx.ev.push({ t: 'info', pos: tpos, msg: target.substitute > 0 ? 'The substitute took damage for {p}!' : "{p}'s substitute faded!" });
        if (move.imprint && sd > 0) imprintFrom(ctx, pos, user, target, move);
        return !ctx.ended;
      }
      const preCap = dmg;
      dmg = Math.min(dmg, target.hp);
      if (tr) {
        if (preCap !== dmg) tr.steps.push({ kind: 'cap', label: 'Capped by remaining HP', from: preCap, to: dmg, detail: `${target.name} had ${target.hp + dmg} HP` });
        tr.total = dmg;
      }
      target.hp -= dmg;
      totalDamage += dmg;
      hitAny = true;
      markStruck(tpos, target.uid, false);
      if (move.category === 'physical') target.receivedPhysical += dmg;
      else target.receivedSpecial += dmg;
      target.lastHitBy = pos;
      if (target.bideTurns > 0) target.bideDamage += dmg;
      ctx.ev.push({ t: 'damage', target: tpos, amount: dmg, hp: target.hp, maxHp: target.maxHp, source: 'move', crit, effectiveness: eff, spread, ...(tr ? { trace: tr } : {}) });
      if (move.imprint && dmg > 0) imprintFrom(ctx, pos, user, target, move);
      if (tAb === 'kintsugi') kintsugi(ctx, target, tpos, hpBefore, move.category);
      // Liquid Ooze: the drainer takes the damage it would have healed.
      if (move.drain && dmg > 0 && tAb === 'liquid-ooze' && !user.fainted) {
        drainOoze = true;
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'liquid-ooze', name: 'Liquid Ooze' });
      }
      if (survived) {
        consumeItem(ctx, target, tpos, 'survive');
      }
      // The balloon pops on any hit that deals damage (after a non-Ground hit lands).
      if (ctx.item(target)?.effect.kind === 'airBalloon' && dmg > 0) consumeItem(ctx, target, tpos, 'pop');
      // Rocky Helmet (contact only) and Jaboca/Rowap (any physical/special hit): the attacker loses max HP.
      const after = ctx.item(target);
      if (after?.effect.kind === 'hurtAttacker' && dmg > 0
        && after.effect.side === (move.category === 'physical' ? 'physical' : 'special')
        && (!after.effect.contact || contact)) {
        target.revealed.item = true;
        hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp * after.effect.fraction)), 'item');
      }
      // Sticky Barb: sticks to the attacker on a contact hit (when the attacker has no item).
      if (after?.effect.kind === 'stickyBarb' && contact && !ctx.item(user) && !user.fainted) {
        target.revealed.item = true;
        user.revealed.item = true;
        user.item = after.id;
        target.item = null;
        ctx.ev.push({ t: 'info', pos, msg: 'The Sticky Barb stuck to {p}!' });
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
        onKnockedOut(ctx, target, tpos, user, pos, move);
        // Moxie / Chilling Neigh: +1 Attack or Speed per knockout. Beast Boost: +1 highest offensive stat.
        // Soul-Heart: +1 Sp. Attack. Grim Neigh: +1 Speed.
        if (!user.fainted && (user.ability === 'moxie' || user.ability === 'beast-boost' || user.ability === 'chilling-neigh' || user.ability === 'soul-heart' || user.ability === 'grim-neigh' || user.ability === 'eelevate')) {
          const boost: Partial<Boosts> = user.ability === 'moxie' ? { atk: 1 } : user.ability === 'beast-boost'
            ? (user.stats.spa >= user.stats.atk ? { spa: 1 } : { atk: 1 })
            : user.ability === 'soul-heart' ? { spa: 1 }
            : user.ability === 'eelevate' ? (() => {
                // highest stat other than HP (ties resolve Atk > Def > SpA > SpD > Spe)
                const order: ('atk' | 'def' | 'spa' | 'spd' | 'spe')[] = ['atk', 'def', 'spa', 'spd', 'spe'];
                const best = order.reduce((a, b) => (user.stats[b] > user.stats[a] ? b : a));
                return { [best]: 1 } as Partial<Boosts>;
              })()
            : { spe: 1 };
          user.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos, ability: user.ability, name: ABILITY_NAME(user.ability) });
          applyBoosts(ctx, user, pos, boost, true);
        }
        // Aftermath: the attacker loses 1/4 of its max HP on a contact knockout.
        if (!user.fainted && target.ability === 'aftermath' && contact) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: 'aftermath', name: 'Aftermath' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(target.maxHp / 4)), 'item');
        }
        // Innards Out: the attacker loses HP equal to what the target had left before the hit.
        if (!user.fainted && target.ability === 'innards-out' && hpBefore > 0) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: 'innards-out', name: 'Innards Out' });
          hurt(ctx, user, pos, hpBefore, 'item');
        }
        // Spicy Spray: burns the attacker even on the hit that knocks the holder out.
        if (!user.fainted && !user.status && target.ability === 'spicy-spray') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: 'spicy-spray', name: 'Spicy Spray' });
          tryStatus(ctx, user, pos, 'burn', false);
        }
        return false;
      }
      pinchCheck(ctx, target, tpos);
      // Anger Point: maximized Attack after taking a critical hit.
      if (crit && dmg > 0 && tAb === 'anger-point' && !target.fainted) {
        target.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos: tpos, ability: 'anger-point', name: 'Anger Point' });
        applyBoosts(ctx, target, tpos, { atk: 12 }, false); // maximized (clamped to +6)
      }
      // Hit-trigger abilities (Stamina, Weak Armor, contact punishers).
      const hitAbility = tAb;
      // Covert Cloak / Shield Dust also block the Poison Touch and Toxic Chain reactions.
      const cloakNow = ctx.item(target)?.effect.kind === 'covertCloak' || tAb === 'shield-dust';
      if (dmg > 0 && hitAbility) {
        if (hitAbility === 'stamina') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Stamina' });
          applyBoosts(ctx, target, tpos, { def: 1 }, false);
        } else if (hitAbility === 'berserk' && target.hp * 2 <= target.maxHp) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Berserk' });
          applyBoosts(ctx, target, tpos, { spa: 1 }, false);
        } else if (hitAbility === 'anger-shell' && target.hp * 2 <= target.maxHp) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Anger Shell' });
          applyBoosts(ctx, target, tpos, { atk: 1, spe: 1, def: -1, spd: -1 }, true);
        } else if (hitAbility === 'water-compaction' && move.type === 'Water') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Water Compaction' });
          applyBoosts(ctx, target, tpos, { def: 2 }, false);
        } else if (hitAbility === 'weak-armor' && move.category === 'physical') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Weak Armor' });
          applyBoosts(ctx, target, tpos, { spe: 1, def: -1 }, false);
        } else if (hitAbility === 'justified' && move.type === 'Dark') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Justified' });
          applyBoosts(ctx, target, tpos, { atk: 1 }, false);
        } else if (hitAbility === 'rattled' && ['Dark', 'Bug', 'Ghost'].includes(move.type)) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Rattled' });
          applyBoosts(ctx, target, tpos, { spe: 1 }, false);
        } else if (hitAbility === 'thermal-exchange' && move.type === 'Fire') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Thermal Exchange' });
          applyBoosts(ctx, target, tpos, { atk: 1 }, false);
        } else if (hitAbility === 'steam-engine' && (move.type === 'Water' || move.type === 'Fire')) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Steam Engine' });
          applyBoosts(ctx, target, tpos, { spe: 6 }, false);
        } else if (hitAbility === 'color-change' && !move.typeless && !target.types.includes(move.type)) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Color Change' });
          target.types = [move.type];
        } else if (hitAbility === 'toxic-debris') {
          // Any damaging hit lays Toxic Spikes on the attacker's side.
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Toxic Debris' });
          setHazard(ctx, user.uid[0] === '0' ? 0 : 1, 'toxicSpikes');
        } else if (contact && (hitAbility === 'flame-body' || hitAbility === 'static' || hitAbility === 'poison-point')) {
          const status: StatusName = hitAbility === 'flame-body' ? 'burn' : hitAbility === 'static' ? 'paralysis' : 'poison';
          if (roll(ctx, 30, 100, opts.forceSecondary) && !user.fainted && !user.status) {
            target.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: ABILITY_NAME(hitAbility) });
            tryStatus(ctx, user, pos, status, false);
          }
        } else if (contact && hitAbility === 'effect-spore' && !user.fainted && !user.status && user.ability !== 'overcoat' && ctx.item(user)?.effect.kind !== 'weatherGoggles') {
          // 30% on a contact hit: a third each of poison, paralysis and sleep (Grass types are immune).
          if (roll(ctx, 30, 100, opts.forceSecondary)) {
            target.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: ABILITY_NAME(hitAbility) });
            const status: StatusName = user.types.includes('Grass') ? 'poison'
              : (['poison', 'paralysis', 'sleep'] as StatusName[])[ctx.rng.int(3)];
            tryStatus(ctx, user, pos, status, false);
          }
        } else if (contact && hitAbility === 'gooey' && !user.fainted) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Gooey' });
          applyBoosts(ctx, user, pos, { spe: -1 }, false);
        } else if (contact && hitAbility === 'cute-charm' && !user.fainted && !user.infatuatedBy && user.ability !== 'oblivious'
          && user.gender && target.gender && user.gender !== target.gender) {
          // Cute Charm: 30% on a contact hit to infatuate the ATTACKER — only between two
          // gendered creatures of opposite gender; a genderless or same-gender attacker, an
          // Oblivious attacker or an attacker already in love is unaffected (Bulbapedia).
          if (roll(ctx, 30, 100, opts.forceSecondary)) {
            target.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: ABILITY_NAME(hitAbility) });
            user.infatuatedBy = target.uid;
            info(ctx, pos, '{p} fell in love!');
          }
        } else if (contact && hitAbility === 'iron-barbs') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Iron Barbs' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 8)), 'item');
        } else if (contact && hitAbility === 'perish-body' && target.perishCount === 0 && user.perishCount === 0) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Perish Body' });
          target.perishCount = 3;
          user.perishCount = 3;
          ctx.ev.push({ t: 'perish', pos: tpos, count: 3 });
          ctx.ev.push({ t: 'perish', pos, count: 3 });
        } else if (hitAbility === 'cotton-down') {
          // Cotton Down: every other creature's Speed falls by one stage.
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Cotton Down' });
          for (const op of ctx.activePositions()) {
            const oc = ctx.creature(op)!;
            if (oc.uid === target.uid) continue;
            applyBoosts(ctx, oc, op, { spe: -1 }, false, { c: target, pos: tpos });
          }
        } else if (hitAbility === 'sand-spit' && move.type === 'Ground') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Sand Spit' });
          setWeather(ctx, pos, 'duststorm');
        } else if (contact && hitAbility === 'rough-skin') {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Rough Skin' });
          hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 8)), 'item');
        } else if (hitAbility === 'wind-power' && hasFlag(move, 'wind') && !target.charged) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Wind Power' });
          target.charged = true;
          ctx.ev.push({ t: 'info', pos: tpos, msg: '{p} is charged with electricity!' });
        } else if (hitAbility === 'toxic-chain' && !cloakNow && !user.fainted && !user.status) {
          // Any damaging hit (not just contact): 30% to poison the attacker (badly poisoned there; regular here).
          if (roll(ctx, 30, 100, opts.forceSecondary)) {
            target.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Toxic Chain' });
            tryStatus(ctx, user, pos, 'poison', false);
          }
        } else if (hitAbility === 'spicy-spray' && !user.fainted && !user.status) {
          target.revealed.ability = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Spicy Spray' });
          tryStatus(ctx, user, pos, 'burn', false);
        } else if (hitAbility === 'cursed-body' && !user.fainted && move.id !== 'struggle' && user.disableTurns === 0) {
          // 30% to disable the move that hit it (any move, not just contact).
          if (roll(ctx, 30, 100, opts.forceSecondary)) {
            const bm = user.moves.find((m) => m.id === move.id);
            if (bm && bm.pp > 0) {
              target.revealed.ability = true;
              ctx.ev.push({ t: 'ability', pos: tpos, ability: hitAbility, name: 'Cursed Body' });
              user.disableMoveId = move.id;
              user.disableTurns = 3;
              ctx.ev.push({ t: 'disabled', pos, move: move.id });
            }
          }
        }
        // Poison Touch: 30% to poison on a contact hit (Covert Cloak / Shield Dust block it).
        if (user.ability === 'poison-touch' && contact && !cloakNow && dmg > 0 && !target.fainted && !target.status && !user.fainted) {
          if (roll(ctx, 30, 100, opts.forceSecondary)) {
            user.revealed.ability = true;
            ctx.ev.push({ t: 'ability', pos, ability: 'poison-touch', name: 'Poison Touch' });
            tryStatus(ctx, target, tpos, 'poison', false);
          }
        }
        // Pickpocket (contact hits) and Magician (any damaging hit): item steal, each with its own
        // preconditions — Pickpocket's holder must be empty-handed and the attacker must hold an item;
        // Magician is the reverse.
        const pickpocketSteal = hitAbility === 'pickpocket' && contact;
        const magicianSteal = user.ability === 'magician' && !isSelf && dmg > 0;
        if (pickpocketSteal && !target.fainted && !user.fainted && !ctx.item(target) && ctx.item(user) && user.ability !== 'sticky-hold') {
          // Pickpocket: the defender takes the attacker's held item.
          target.revealed.ability = true;
          const itemName = ctx.item(user)!.name;
          target.item = ctx.item(user)!.id;
          user.item = null;
          user.revealed.item = true;
          target.revealed.item = true;
          ctx.ev.push({ t: 'ability', pos: tpos, ability: 'pickpocket', name: ABILITY_NAME('pickpocket') });
          ctx.ev.push({ t: 'info', pos: tpos, msg: `{p} took the attacker's ${itemName}!` });
        } else if (magicianSteal && !user.fainted && !ctx.item(user) && ctx.item(target) && target.ability !== 'sticky-hold') {
          // Magician: the attacker takes the victim's held item.
          user.revealed.ability = true;
          const itemName = ctx.item(target)!.name;
          user.item = ctx.item(target)!.id;
          target.item = null;
          user.revealed.item = true;
          target.revealed.item = true;
          ctx.ev.push({ t: 'ability', pos, ability: 'magician', name: ABILITY_NAME('magician') });
          ctx.ev.push({ t: 'info', pos: tpos, msg: `{p}'s ${itemName} was stolen!` });
        }
      }
      // Secondary effects. Covert Cloak shields the holder from a move's additional effects.
      const cloak = cloakNow;
      const grace = user.ability === 'serene-grace';
      // Sheer Force removes the additional effects of boosted moves (same criterion as the damage boost).
      const sheer = user.ability === 'sheer-force' && hasExtraEffect(move);
      if (move.status && !cloak && !sheer) {
        let ch = move.statusChance ?? 100;
        if (grace) ch = Math.min(100, ch * 2);
        if (roll(ctx, ch, 100, ch >= 100 ? true : opts.forceSecondary)) tryStatus(ctx, target, tpos, move.status, false, !!move.toxic, true, false, { c: user, pos });
      }
      if (move.boosts && !cloak && !sheer) {
        let ch = move.boostChance ?? 100;
        if (grace) ch = Math.min(100, ch * 2);
        if (roll(ctx, ch, 100, ch >= 100 ? true : opts.forceSecondary)) applyBoosts(ctx, target, tpos, move.boosts, false, { c: user, pos });
      }
      applyDamagingSecondaries(ctx, user, pos, target, tpos, move, cloak || sheer, announced);
      if (move.duetBonus && move.duet === 'downbeat' && !cloak && !target.fainted) applyBoosts(ctx, target, tpos, { spe: -1 }, false, { c: user, pos });
    } else {
      hitAny = true;
      applyNonDamageEffects(ctx, user, pos, target, tpos, move, announced);
    }
    return !ctx.ended && !target.fainted;
  };

  for (const tpos of targets) {
    const hits = rollHits(ctx, user, move);
    let landed = 0;
    for (let h = 0; h < hits; h++) {
      const before = totalDamage;
      const more = hitTarget(tpos, h);
      if (totalDamage > before || (hitAny && h === 0 && !damaging)) landed++;
      if (ctx.ended) return;
      if (!more) break;
    }
    if (landed > 1) ctx.ev.push({ t: 'hits', pos, count: landed });
  }

  // The echo is already on its way even if the user fainted using the move.
  if (move.echo && !ctx.ended) queueEchoes(ctx, pos, user, move, struck.map((x) => x.tpos));
  // Arcana: a landed duet move opens the partner's bonus.
  if (move.duet && totalDamage > 0) user.duetTurn = ctx.s.turn;
  if (ctx.ended || user.fainted) return;
  if (move.tether) for (const x of struck) if (!x.sub) attachTether(ctx, pos, user, x.tpos, x.uid, move);
  // After-move effects on the user.
  if (move.duetBonus && move.duet === 'harmony' && totalDamage > 0) {
    for (const p2 of ctx.activePositions().filter((q) => q.side === pos.side)) {
      const ally = ctx.creature(p2)!;
      const amount = Math.min(ally.maxHp - ally.hp, Math.max(1, Math.floor(ally.maxHp / 8)));
      if (amount <= 0 || ally.healBlock > 0) continue;
      ally.hp += amount;
      ctx.ev.push({ t: 'heal', target: p2, amount, hp: ally.hp, maxHp: ally.maxHp, source: 'move' });
    }
  }
  if (move.debt && totalDamage > 0) {
    const amount = Math.max(1, Math.floor(totalDamage * DEBT_FRACTION[move.debt]));
    user.debt = { amount, dueTurn: ctx.s.turn + DEBT_DELAY[move.debt] };
    info(ctx, pos, `{p} took on a debt of ${amount} HP, due at the end of turn ${user.debt.dueTurn}.`);
  }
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
    if (move.recoil && user.ability !== 'rock-head') {
      const amount = Math.max(1, Math.floor(totalDamage * move.recoil));
      const trace = ctx.opts.traceDamage === true ? {
        move: move.id, attacker: user.name, defender: user.name, total: amount,
        steps: [{ kind: 'recoil' as const, label: `Recoil from ${move.name} (×${move.recoil})`, from: totalDamage, to: amount, multiplier: move.recoil, detail: `${Math.round(move.recoil * 100)}% of the ${totalDamage} damage dealt` }],
      } : undefined;
      hurt(ctx, user, pos, amount, 'recoil', false, trace);
    }
    // Shell Bell: heals a fraction of the damage dealt that move.
    const bell = ctx.item(user);
    if (bell?.effect.kind === 'shellBell' && !user.fainted) {
      const amount = Math.min(user.maxHp - user.hp, Math.max(1, Math.floor(totalDamage * bell.effect.fraction)));
      if (amount > 0) {
        user.hp += amount;
        user.revealed.item = true;
        // Same event pair as Leftovers/Black Sludge: the 'item' line names the item in the battle
        // log, the silent 'heal' event moves the HP bar (and floats the amount in the scene).
        ctx.ev.push({ t: 'item', pos, item: bell.id, name: bell.name, effect: 'heal' });
        ctx.ev.push({ t: 'heal', target: pos, amount, hp: user.hp, maxHp: user.maxHp, source: 'item' });
      }
    }
  }
  if (struggling && !user.fainted) {
    const amount = Math.max(1, Math.floor(user.maxHp / 4));
    const trace = ctx.opts.traceDamage === true ? {
      move: move.id, attacker: user.name, defender: user.name, total: amount,
      steps: [{ kind: 'recoil' as const, label: 'Struggle recoil (¼ max HP)', from: user.maxHp, to: amount, multiplier: 0.25, detail: `max HP ${user.maxHp}` }],
    } : undefined;
    hurt(ctx, user, pos, amount, 'struggle', false, trace);
  }
  if (hitAny && move.selfBoosts && !user.fainted) applyBoosts(ctx, user, pos, move.selfBoosts, true);
  const uItem = ctx.item(user);
  if (damaging && totalDamage > 0 && uItem?.effect.kind === 'powerRecoil' && !user.fainted) {
    user.revealed.item = true;
    const amount = Math.max(1, Math.floor(user.maxHp * uItem.effect.recoil));
    ctx.ev.push({ t: 'item', pos, item: uItem.id, name: uItem.name, effect: 'recoil' });
    const trace = ctx.opts.traceDamage === true ? {
      move: move.id, attacker: user.name, defender: user.name, total: amount,
      steps: [{ kind: 'item' as const, label: `${uItem.name} recoil (${Math.round(uItem.effect.recoil * 100)}% max HP)`, from: user.maxHp, to: amount, multiplier: uItem.effect.recoil, detail: `max HP ${user.maxHp}` }],
    } : undefined;
    hurt(ctx, user, pos, amount, 'item', false, trace);
  }
  // Recharge moves: the user cannot act on the next turn (if it is still around).
  if (move.recharge && !user.fainted) user.recharge = true;
  if (move.special) runSpecial(ctx, 'after', pos, user, targets, move, { total: totalDamage });
  if (move.damageRule === 'finalGambit' && !user.fainted) hurt(ctx, user, pos, user.hp, 'move', true);
  // U-turn / Volt Switch / Flip Turn / Parting Shot / Baton Pass / Teleport: the user leaves the
  // field immediately after the move resolves (the player picks who comes in through the replace
  // phase, which pauses the turn mid-flight — see the pivot-timing comment above resolveReplace).
  if (move.pivot && !user.fainted && !ctx.ended && (move.pivot === 'batonPass' || hitAny)) queuePivot(ctx, pos, user, move.pivot === 'batonPass');
  if (user.lockOnUid && move.category !== 'status' && hitAny) { /* Lock-On lasts for one move */ user.lockOnUid = null; }
  if (user.laserFocus && damaging) user.laserFocus = false;
  ctx.s.lastMove = move.id;
  // Dancer: every other active Dancer copies a dance move (the copies do not trigger Dancer again).
  if (!nested && !struggling && hasFlag(move, 'dance')) {
    for (const dpos of ctx.activePositions()) {
      if (dpos.side === pos.side && dpos.slot === pos.slot) continue;
      const dancer = ctx.creature(dpos);
      if (!dancer || dancer.fainted || dancer.ability !== 'dancer') continue;
      dancer.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: dpos, ability: 'dancer', name: 'Dancer' });
      executeMove(ctx, dpos, dancer, move, choice, foeChoice, 0, false, true);
    }
  }
}

type BatonPass = Pick<BattleCreature, 'boosts' | 'substitute' | 'focusEnergy' | 'seeded' | 'seededBy' | 'confusedTurns' | 'ingrain' | 'aquaRing' | 'magnetRise' | 'telekinesis' | 'embargo' | 'healBlock' | 'cursed' | 'nightmare' | 'yawn' | 'perishCount' | 'lockOnUid' | 'identified'>;
function snapshotBaton(c: BattleCreature): BatonPass {
  const { boosts, substitute, focusEnergy, seeded, seededBy, confusedTurns, ingrain, aquaRing, magnetRise, telekinesis, embargo, healBlock, cursed, nightmare, yawn, perishCount, lockOnUid, identified } = c;
  return { boosts: { ...boosts }, substitute, focusEnergy, seeded, seededBy, confusedTurns, ingrain, aquaRing, magnetRise, telekinesis, embargo, healBlock, cursed, nightmare, yawn, perishCount, lockOnUid, identified };
}
function applyBaton(ctx: Ctx, pos: Pos, pass: BatonPass) {
  const c = ctx.creature(pos);
  if (!c) return;
  Object.assign(c, pass);
  ctx.ev.push({ t: 'info', pos, msg: '{p} received the passed effects!' });
}

function queuePivot(ctx: Ctx, pos: Pos, user: BattleCreature, baton: boolean) {
  // Pivot moves are not blocked by trapping effects (official): U-turn, Volt Switch, Flip Turn,
  // Baton Pass and Parting Shot all switch the user out even while it is trapped by Shadow Tag,
  // Arena Trap, Magnet Pull, Mean Look, Block or Ingrain (Bulbapedia "Shadow Tag (Ability)" /
  // "Arena Trap (Ability)": "Using Baton Pass, U-turn, Volt Switch, Flip Turn, or Parting Shot
  // will still cause the Pokémon to switch out."). Voluntary switching stays blocked (validateChoice).
  if (switchTargets(ctx.s, pos.side).length === 0) {
    if (baton) ctx.ev.push({ t: 'fail', pos });
    return;
  }
  if (ctx.s.pivots.some((p) => p.side === pos.side && p.slot === pos.slot)) return;
  ctx.s.pivots.push({ side: pos.side, slot: pos.slot, uid: user.uid, baton });
  ctx.ev.push({ t: 'info', pos, msg: baton ? '{p} is getting ready to pass its effects!' : '{p} is heading back!' });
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

/** Non-move damage (recoil, residual). Returns true if the creature fainted. `trace` (admin
 *  debugging, optional) rides on the damage event for the self-damage paths that trace. */
function hurt(ctx: Ctx, c: BattleCreature, pos: Pos, amount: number, source: DamageSource, bypassGuard = false, trace?: DamageTrace): boolean {
  if (c.fainted) return true;
  // Magic Guard only ever takes damage from moves.
  if (c.ability === 'magic-guard' && source !== 'move' && !bypassGuard) return false;
  const dmg = Math.min(c.hp, amount);
  c.hp -= dmg;
  if (trace) {
    if (amount !== dmg) trace.steps.push({ kind: 'cap', label: 'Capped by remaining HP', from: amount, to: dmg, detail: `${c.name} had ${c.hp + dmg} HP` });
    trace.total = dmg;
  }
  ctx.ev.push({ t: 'damage', target: pos, amount: dmg, hp: c.hp, maxHp: c.maxHp, source, ...(trace ? { trace } : {}) });
  if (checkFaint(ctx, c, pos)) return true;
  pinchCheck(ctx, c, pos);
  return false;
}

function checkFaint(ctx: Ctx, c: BattleCreature, pos: Pos): boolean {
  if (c.hp > 0) return false;
  c.hp = 0;
  c.fainted = true;
  c.status = null;
  // Side-scoped faint tally (Showdown's side.totalFainted): Last Respects reads it, and the
  // count is the side's own, so a doubles side composes naturally. A member carried over
  // from a previous gauntlet battle was never fainted THIS battle and does not count.
  ctx.s.sides[pos.side].totalFainted++;
  delete c.debt;
  ctx.ev.push({ t: 'faint', pos, uid: c.uid });
  onCreatureGone(ctx, c);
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
  // The eaten item is remembered: Recycle and Harvest can bring it back.
  c.lastItem = item.id;
  c.revealed.item = true;
  ctx.ev.push({ t: 'item', pos, item: item.id, name: item.name, effect });
  // Cheek Pouch: eating a berry also heals 1/3 of max HP.
  if (c.ability === 'cheek-pouch' && item.category === 'berries') {
    const amount = Math.min(c.maxHp - c.hp, Math.floor(c.maxHp / 3));
    if (amount > 0) {
      c.hp += amount;
      ctx.ev.push({ t: 'heal', target: pos, amount, hp: c.hp, maxHp: c.maxHp, source: 'item' });
    }
  }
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
  // Ripen: the berry's effect is doubled.
  const hungry = c.ability === 'gluttony' ? 2 : 1;
  const ripe = c.ability === 'ripen' ? 2 : 1;
  const atOrBelow = (threshold: number) => c.hp * Math.round(1 / (threshold * hungry)) <= c.maxHp;
  if (item.effect.kind === 'pinchHeal' && c.hp * 2 <= c.maxHp) heal(Math.floor(c.maxHp * item.effect.fraction * ripe), 'pinchHeal');
  else if (item.effect.kind === 'healTrigger' && atOrBelow(item.effect.threshold)) heal(Math.floor(c.maxHp * item.effect.fraction * ripe), 'pinchHeal');
  else if (item.effect.kind === 'healFixed' && c.hp * 2 <= c.maxHp) heal(item.effect.amount * ripe, 'pinchHeal');
  // Stat-boost berries trigger when the holder's HP drops below their threshold.
  if (item.effect.kind === 'pinchBoost' && atOrBelow(item.effect.threshold)) {
    consumeItem(ctx, c, pos, 'boost');
    applyBoosts(ctx, c, pos, Object.fromEntries(Object.entries(item.effect.boosts).map(([k, v]) => [k, (v as number) * ripe])) as Partial<Boosts>, false);
  }
}

export function statusImmune(c: BattleCreature, status: StatusName, weather: WeatherName | null, corrode = false): boolean {
  // Comatose: treated as sleeping, so it cannot be statused at all.
  if (c.ability === 'comatose') return true;
  // Ability gates (Insomnia, Limber, Immunity, Water Veil, Magma Armor, Sweet Veil).
  const abilityBlock: Record<StatusName, string[]> = {
    sleep: ['insomnia', 'vital-spirit', 'sweet-veil'],
    paralysis: ['limber'],
    poison: ['immunity'],
    burn: ['water-veil', 'thermal-exchange'],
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
      // Corrosion lets status moves poison Poison- and Steel-types.
      if (corrode) return false;
      return c.types.includes('Poison') || c.types.includes('Steel');
    case 'paralysis':
      return c.types.includes('Electric');
    case 'sleep':
      return false;
  }
}

function tryStatus(ctx: Ctx, c: BattleCreature, pos: Pos, status: StatusName, announceFail: boolean, toxic = false, fromFoe = false, corrode = false, source?: { c: BattleCreature; pos: Pos }) {
  if (c.fainted) return;
  const fail = (why: string) => {
    if (announceFail) ctx.ev.push({ t: 'fail', pos, reason: why });
    return;
  };
  if (c.status) return fail('already has a status');
  if (statusImmune(c, status, ctx.s.weather?.type ?? null, corrode)) return fail('immune');
  if (fromFoe && ctx.s.conditions[pos.side].safeguard > 0) return fail('safeguard');
  const grounded = isGrounded(ctx, c);
  if (ctx.s.terrain?.type === 'misty' && grounded) return fail('misty terrain');
  if (ctx.s.terrain?.type === 'electric' && grounded && status === 'sleep') return fail('electric terrain');
  if (c.yawn > 0 && status === 'sleep') return fail('already drowsy');
  c.status = status;
  c.toxicTurns = status === 'poison' && toxic ? 1 : 0;
  if (status === 'sleep') c.sleepTurns = ctx.rng.range(1, 3) + (ctx.s.weather?.type === 'deepnight' ? 1 : 0);
  ctx.ev.push({ t: 'status', target: pos, status, toxic: status === 'poison' && toxic ? true : undefined });
  // Synchronize: the attacker suffers the same poison, burn or paralysis.
  if (source && source.c !== c && c.ability === 'synchronize'
    && (status === 'poison' || status === 'burn' || status === 'paralysis')) {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: 'synchronize', name: 'Synchronize' });
    tryStatus(ctx, source.c, source.pos, status, false, toxic, true);
  }
  // Cure berries trigger the moment the status lands (before any end-of-turn chip damage).
  const item = ctx.item(c);
  if (item?.effect.kind === 'cureStatus' && (item.effect.status === 'any' || item.effect.status === status)) {
    consumeItem(ctx, c, pos, 'cure');
    c.status = null;
    c.sleepTurns = 0;
    c.toxicTurns = 0;
    ctx.ev.push({ t: 'cure', target: pos, status });
  }
}

function applyBoosts(ctx: Ctx, c: BattleCreature, pos: Pos, boosts: Partial<Boosts>, fromSelf?: boolean, source?: { c: BattleCreature; pos: Pos }) {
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
      // Mirror Armor: stat-lowering effects aimed at the holder bounce back at the user.
      if (c.ability === 'mirror-armor' && source && source.c !== c && !source.c.fainted) {
        c.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos, ability: 'mirror-armor', name: 'Mirror Armor' });
        applyBoosts(ctx, source.c, source.pos, { [stat]: delta } as Partial<Boosts>, true);
        continue;
      }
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
    if (c.boosts[stat] > before) c.boostedThisTurn = true;
    ctx.ev.push({ t: 'boost', target: pos, stat, amount: c.boosts[stat] - before, stage: c.boosts[stat] });
  }
}

// ---------------------------------------------------------------------------
// Arcana (custom mechanics, data/arcana.ts). Every hook is keyed on content that only exists in
// the extended dex, so none of this runs in a battle without the rule.

/** Pays the debt now. Neither Rock Head nor Magic Guard blocks it. */
function collectDebt(ctx: Ctx, c: BattleCreature, pos: Pos) {
  const amount = c.debt!.amount;
  delete c.debt;
  info(ctx, pos, '{p} paid its debt!');
  hurt(ctx, c, pos, amount, 'debt', true);
}

function payDueDebts(ctx: Ctx) {
  if (!ctx.activePositions().some((p) => ctx.creature(p)!.debt)) return;
  for (const pos of ctx.bySpeed()) {
    const c = ctx.creature(pos);
    if (!c?.debt || ctx.s.turn < c.debt.dueTurn) continue;
    collectDebt(ctx, c, pos);
    if (ctx.ended) return;
  }
}

function imprintFrom(ctx: Ctx, pos: Pos, user: BattleCreature, target: BattleCreature, move: MoveData) {
  const type = target.types[0];
  if (!type || (user.imprint?.[move.id] ?? ctx.dex.moves[move.id]?.type) === type) return;
  user.imprint = { ...user.imprint, [move.id]: type };
  info(ctx, pos, `{p}'s ${move.name} is now ${type} type!`);
}

/** Called after a move damaged a Kintsugi holder; `hpBefore` is its HP before that hit. */
function kintsugi(ctx: Ctx, c: BattleCreature, pos: Pos, hpBefore: number, category: MoveData['category']) {
  if (c.fainted || c.kintsugiUsed || hpBefore * 2 < c.maxHp || c.hp * 2 >= c.maxHp) return;
  c.kintsugiUsed = true;
  c.revealed.ability = true;
  ctx.ev.push({ t: 'ability', pos, ability: 'kintsugi', name: ABILITY_NAME('kintsugi') });
  applyBoosts(ctx, c, pos, category === 'physical' ? { def: 2 } : { spd: 2 }, true);
}

/** Puts on a shell: second type plus the stat bonus (added as a delta, so item boosts survive). */
function setShell(dex: Dex, c: BattleCreature, index: number) {
  const base = dex.species[c.species]!.baseStats;
  const gain = (i: number) => {
    const s = SHELLS[i]!;
    return calcStats({ ...base, [s.stat]: base[s.stat] + s.bonus }, LEVEL, c.nature)[s.stat] - calcStats(base, LEVEL, c.nature)[s.stat];
  };
  if (c.shell !== undefined) c.stats[SHELLS[c.shell]!.stat] -= gain(c.shell);
  c.shell = index;
  c.stats[SHELLS[index]!.stat] += gain(index);
  c.types = ['Bug', SHELLS[index]!.type];
  c.baseTypes = [...c.types];
}

function shellMessage(pos: Pos, c: BattleCreature): BattleEvent {
  const s = SHELLS[c.shell!]!;
  return { t: 'info', pos, msg: `{p} wears its ${s.name} shell (Bug/${s.type}). Next: ${SHELLS[nextShell(c.shell!)]!.name}.` };
}

// ---------------------------------------------------------------------------
// Mechanics: volatile statuses, hazards, forced switches, field conditions, move power rules

const FLYING_BLOCKED_ROOST = true;
void FLYING_BLOCKED_ROOST;

/** The creature's types as they count right now (Roost removes Flying for the turn). */
export function effTypes(c: BattleCreature): TypeName[] {
  return c.roosted ? c.types.filter((t) => t !== 'Flying') : c.types;
}

/** True when the creature is touching the ground (hazards, terrain, Ground moves). */
export function isGrounded(ctx: Ctx, c: BattleCreature): boolean {
  if (ctx.s.rooms.gravity > 0) return true;
  if (c.ingrain) return true;
  if (ctx.item(c)?.id === 'iron-ball') return true;
  if (c.magnetRise > 0 || c.telekinesis > 0 || c.ability === 'levitate' || c.ability === 'eelevate') return false;
  if (ctx.item(c)?.effect.kind === 'airBalloon') return false;
  return !effTypes(c).includes('Flying');
}

/** Whether the creature is held in place and cannot switch out voluntarily. */
export function isTrapped(state: BattleState, c: BattleCreature, pos: Pos): boolean {
  if (c.types.includes('Ghost')) return false;
  if (c.item && c.item === 'shed-shell') return false;
  if (c.trappedTurns > 0 || c.ingrain) return true;
  const foeSide = state.sides[pos.side === 0 ? 1 : 0];
  for (const idx of foeSide.active) {
    if (idx === null) continue;
    const f = foeSide.team[idx];
    if (f.fainted) continue;
    if (f.ability === 'shadow-tag' && c.ability !== 'shadow-tag') return true;
    if (f.ability === 'arena-trap' && !c.types.includes('Flying') && c.ability !== 'levitate' && c.magnetRise <= 0 && c.item !== 'air-balloon') return true;
    if (f.ability === 'magnet-pull' && c.types.includes('Steel')) return true;
  }
  return false;
}

function setHazard(ctx: Ctx, side: SideId, hazard: NonNullable<MoveData['hazard']>): boolean {
  const hz = ctx.s.hazards[side];
  if (hazard === 'spikes') {
    if (hz.spikes >= 3) return false;
    hz.spikes++;
  } else if (hazard === 'toxicSpikes') {
    if (hz.toxicSpikes >= 2) return false;
    hz.toxicSpikes++;
  } else {
    if (hz[hazard]) return false;
    hz[hazard] = true;
  }
  ctx.ev.push({ t: 'hazards', side, hazard });
  return true;
}

/** Confusion from a move or effect. Returns true when the creature became confused. */
function tryConfuse(ctx: Ctx, c: BattleCreature, pos: Pos, announce: boolean, own = false): boolean {
  if (c.fainted) return false;
  const fail = (why: string) => {
    if (announce) ctx.ev.push({ t: 'info', pos, msg: `{p} ${why}` });
    return false;
  };
  if (c.confusedTurns > 0) return fail('is already confused!');
  if (c.ability === 'own-tempo' || c.ability === 'oblivious' && false) {
    c.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: c.ability, name: ABILITY_NAME(c.ability) });
    return false;
  }
  if (!own && ctx.s.conditions[pos.side].safeguard > 0) return fail("is protected by Safeguard!");
  if (ctx.s.terrain?.type === 'misty' && isGrounded(ctx, c)) return fail('is protected by Misty Terrain!');
  c.confusedTurns = ctx.rng.range(2, 5);
  ctx.ev.push({ t: 'confused', pos, turns: c.confusedTurns });
  const item = ctx.item(c);
  if (item?.effect.kind === 'cureStatus' && (item.effect.status === 'confusion' || item.effect.status === 'any')) {
    consumeItem(ctx, c, pos, 'cure');
    c.confusedTurns = 0;
    ctx.ev.push({ t: 'confused', pos, turns: 0 });
  }
  return true;
}

/** Sends a random bench creature in place of the one at `pos` (Roar, Whirlwind, Dragon Tail). */
function forceOut(ctx: Ctx, pos: Pos, target: BattleCreature, streak?: Set<string>): boolean {
  if (target.ability === 'suction-cups' || target.ingrain) {
    if (target.ability === 'suction-cups') {
      target.revealed.ability = true;
      announceAbility(ctx, streak ?? new Set(), pos, 'suction-cups');
    }
    ctx.ev.push({ t: 'info', pos, msg: '{p} anchors itself in place!' });
    return false;
  }
  const side = ctx.s.sides[pos.side];
  const bench = side.team.filter((c) => !c.fainted && !side.active.includes(c.teamIndex)).map((c) => c.teamIndex);
  if (!bench.length) return false;
  ctx.ev.push({ t: 'info', pos, msg: '{p} was dragged out!' });
  doSwitch(ctx, pos, bench[ctx.rng.int(bench.length)]);
  return true;
}

/** Hooks that fire when a creature is knocked out by another creature's move. */
function onKnockedOut(ctx: Ctx, target: BattleCreature, tpos: Pos, user: BattleCreature, pos: Pos, move: MoveData) {
  if (target.destinyBondActive && !user.fainted && user.uid !== target.uid) {
    ctx.ev.push({ t: 'info', pos: tpos, msg: '{p} took its attacker down with it!' });
    hurt(ctx, user, pos, user.hp, 'move', true);
  }
  if (target.grudgeActive && !user.fainted) {
    const bm = user.moves.find((m) => m.id === move.id);
    if (bm) {
      bm.pp = 0;
      ctx.ev.push({ t: 'info', pos, msg: `{p}'s ${move.name} lost all its PP!` });
    }
  }
}

/** Power of the move for this particular hit (Flail, Facade, Hex, Heavy Slam, Rollout, ...). */
const weightOf = (c: BattleCreature) => c.weight * (c.ability === 'heavy-metal' ? 2 : c.ability === 'light-metal' ? 0.5 : 1);

/** Last Respects' effective base power (Bulbapedia "Last Respects (move)"): it starts at 50 and
 *  gains 50 for each fainted party member on the user's side this battle — a faint tally, so a
 *  revived member that faints again counts again — capped at 5050, the highest base power any
 *  move can reach (Bulbapedia Trivia). Pure so the cap branch is unit-testable; movePower feeds
 *  the side's tally into it. Showdown computes the same thing in basePowerCallback:
 *  `50 + 50 * pokemon.side.totalFainted`. */
export function lastRespectsPower(totalFainted: number): number {
  return Math.min(5050, 50 + 50 * totalFainted);
}

function movePower(ctx: Ctx, user: BattleCreature, target: BattleCreature, move: MoveData, hitNo: number, streak: number): { power: number; type: TypeName } {
  let power = move.power;
  let type = move.type;
  const hpFrac = user.hp / user.maxHp;
  const statusy = (c: BattleCreature) => !!c.status;
  const positiveBoosts = (c: BattleCreature) => Object.values(c.boosts).filter((v) => v > 0).reduce((a, b) => a + b, 0);
  switch (move.powerRule) {
    case 'flail': {
      const r = Math.floor((user.hp * 48) / user.maxHp);
      power = r <= 1 ? 200 : r <= 4 ? 150 : r <= 9 ? 100 : r <= 16 ? 80 : r <= 32 ? 40 : 20;
      break;
    }
    case 'return': case 'frustration': power = 102; break;
    case 'eruption': power = Math.max(1, Math.floor(move.power * hpFrac)); break;
    case 'facade': if (user.status === 'burn' || user.status === 'poison' || user.status === 'paralysis') power *= 2; break;
    case 'hex': if (statusy(target)) power *= 2; break;
    case 'venoshock': if (target.status === 'poison') power *= 2; break;
    case 'acrobatics': if (!user.item) power *= 2; break;
    case 'knockOff': if (target.item) power = Math.floor(power * 1.5); break;
    case 'payback': if (target.movedThisTurn) power *= 2; break;
    case 'revenge': case 'avalanche': if (user.receivedPhysical + user.receivedSpecial > 0) power *= 2; break;
    case 'assurance': if (target.receivedPhysical + target.receivedSpecial > 0) power *= 2; break;
    case 'brine': if (target.hp * 2 <= target.maxHp) power *= 2; break;
    case 'storedPower': power = 20 + 20 * positiveBoosts(user); break;
    case 'punishment': power = Math.min(200, 60 + 20 * positiveBoosts(target)); break;
    case 'crushGrip': power = Math.max(1, Math.floor(120 * target.hp / target.maxHp)); break;
    case 'wakeUpSlap': if (target.status === 'sleep') power *= 2; break;
    case 'smellingSalts': if (target.status === 'paralysis') power *= 2; break;
    // Last Respects: 50 + 50 per faint on the USER's side this battle (see lastRespectsPower).
    // It is a move property, so it sits in the engine's move-BP layer (like Flail/Hex), NOT in
    // the ability layer of damage.ts — and because movePower's result becomes the hit's MoveData,
    // the BP-dependent downstream modifiers (Technician's <=60 window, ... ) see the effective BP.
    case 'lastRespects': {
      const upos = ctx.posOf(user);
      if (upos) power = lastRespectsPower(ctx.s.sides[upos.side].totalFainted);
      break;
    }
    case 'weatherBall': {
      const w = ctx.s.weather?.type;
      if (w) {
        power = 100;
        type = w === 'heatwave' ? 'Fire' : w === 'downpour' ? 'Water' : w === 'duststorm' ? 'Rock' : w === 'deepnight' ? 'Dark' : w === 'fog' ? 'Ghost' : 'Ice';
      }
      break;
    }
    case 'terrainPulse': {
      const t = ctx.s.terrain?.type;
      if (t && isGrounded(ctx, user)) {
        power = 100;
        type = t === 'electric' ? 'Electric' : t === 'grassy' ? 'Grass' : t === 'misty' ? 'Fairy' : 'Psychic';
      }
      break;
    }
    default: break;
  }
  switch (move.weightPower) {
    case 'lowKick': {
      const w = weightOf(target);
      power = w < 10 ? 20 : w < 25 ? 40 : w < 50 ? 60 : w < 100 ? 80 : w < 200 ? 100 : 120;
      break;
    }
    case 'heavySlam': case 'heatCrash': {
      const r = weightOf(user) / Math.max(0.1, weightOf(target));
      power = r >= 5 ? 120 : r >= 4 ? 100 : r >= 3 ? 80 : r >= 2 ? 60 : 40;
      break;
    }
    case 'gyroBall': {
      const us = effectiveSpeed(user, ctx.dex, ctx.s.weather?.type ?? null, ctx.s);
      const ts = effectiveSpeed(target, ctx.dex, ctx.s.weather?.type ?? null, ctx.s);
      power = Math.min(150, Math.floor((25 * ts) / Math.max(1, us)) + 1);
      break;
    }
    case 'electroBall': {
      const us = effectiveSpeed(user, ctx.dex, ctx.s.weather?.type ?? null, ctx.s);
      const ts = Math.max(1, effectiveSpeed(target, ctx.dex, ctx.s.weather?.type ?? null, ctx.s));
      const r = us / ts;
      power = r >= 4 ? 150 : r >= 3 ? 120 : r >= 2 ? 80 : r >= 1 ? 60 : 40;
      break;
    }
    default: break;
  }
  if (move.escalating) power = move.power * (hitNo + 1);
  if (move.escalateTurns) {
    const cap = move.id === 'fury-cutter' ? 2 : 4;
    power = move.power * 2 ** Math.min(streak, cap);
  }
  if (move.special === 'spit-up') power = 100 * user.stockpile;
  if (user.charged && type === 'Electric') power *= 2;
  if (user.helpingHand) power *= 1.5;
  if (move.duetBonus && (move.duet === 'upbeat' || move.duet === 'crescendo')) power *= 1.5;
  // Mega Sol: the user's moves behave as if the sunlight were harsh.
  if (user.ability === 'mega-sol' && !move.typeless) {
    if (move.powerRule === 'weatherBall') { power = 100; type = 'Fire'; }
    if (type === 'Fire') power = Math.floor(power * 1.5);
    else if (type === 'Water') power = Math.floor(power * 0.5);
  }
  // Liquid Voice: sound moves become Water-type (before the -ate abilities, so a Normal sound
  // move becomes Water rather than being converted again by Refrigerate/Pixilate/...).
  if (user.ability === 'liquid-voice' && hasFlag(move, 'sound')) type = 'Water';
  // Normalize and the -ate abilities: the user's moves change type (-ate boosts Normal moves 1.2x).
  else if (!move.typeless) {
    if (user.ability === 'normalize') {
      type = 'Normal';
    } else if (type === 'Normal') {
      const ate: Record<string, TypeName> = { refrigerate: 'Ice', pixilate: 'Fairy', aerilate: 'Flying', galvanize: 'Electric', dragonize: 'Dragon' };
      const to = ate[user.ability];
      if (to) {
        type = to;
        power = Math.floor(power * 1.2);
      }
    }
  }
  return { power: Math.max(1, Math.floor(power)), type };
}

/** Type effectiveness of a move on a target, with Foresight/Roost/Gravity/Tar Shot adjustments. */
function moveEffectiveness(ctx: Ctx, move: MoveData, type: TypeName, target: BattleCreature, user?: BattleCreature): number {
  if (move.typeless) return 1;
  let types: TypeName[] = effTypes(target);
  // Scrappy: the attacker's Normal and Fighting moves can hit Ghost creatures.
  if (user?.ability === 'scrappy' && (type === 'Normal' || type === 'Fighting')) {
    types = types.map((t) => (t === 'Ghost' ? 'Normal' : t));
  }
  if (target.identified) {
    types = types.filter((t) => !(t === 'Ghost' && (type === 'Normal' || type === 'Fighting')) && !(t === 'Dark' && type === 'Psychic'));
  }
  if (ctx.s.rooms.gravity > 0 && type === 'Ground') types = types.filter((t) => t !== 'Flying');
  let eff = typeEffectiveness(type, types);
  // Delta Stream: strong winds neutralize Flying-type weaknesses while Mega Rayquaza is out.
  if (eff > 1 && types.includes('Flying')
    && ctx.activePositions().some((p2) => ctx.creature(p2)?.ability === 'delta-stream')) eff = 1;
  if (target.tarShot && type === 'Fire') eff *= 2;
  if (target.magnetRise > 0 && type === 'Ground') return 0;
  return eff;
}

/** Damage multiplier from screens and terrain for one hit, plus the field-ability activations
 *  among them (auras, the Ruin abilities, Analytic): each is reported as { pos, ability } so the
 *  hit's resolution can announce it — only when the clause actually changed the multiplier. */
function fieldMultiplier(ctx: Ctx, user: BattleCreature, target: BattleCreature, tpos: Pos, move: MoveData, type: TypeName, crit: boolean): { m: number; fired: { pos: Pos; ability: string }[] } {
  const fired: { pos: Pos; ability: string }[] = [];
  const holder = (ability: string): Pos | null => {
    const p2 = ctx.activePositions().find((q) => ctx.creature(q)?.ability === ability);
    return p2 ?? null;
  };
  let m = 1;
  const c = ctx.s.conditions[tpos.side];
  if (!crit && user.ability !== 'infiltrator') {
    const wall = c.auroraVeil > 0 || (move.category === 'physical' ? c.reflect > 0 : c.lightScreen > 0);
    if (wall) m *= ctx.s.activeCount > 1 ? 2732 / 4096 : 0.5;
  }
  const terrain = ctx.s.terrain?.type;
  if (terrain) {
    if (isGrounded(ctx, user)) {
      if (terrain === 'electric' && type === 'Electric') m *= 1.3;
      if (terrain === 'grassy' && type === 'Grass') m *= 1.3;
      if (terrain === 'psychic' && type === 'Psychic') m *= 1.3;
    }
    if (terrain === 'misty' && type === 'Dragon' && isGrounded(ctx, target)) m *= 0.5;
    if (terrain === 'grassy' && ['earthquake', 'bulldoze', 'magnitude'].includes(move.id) && isGrounded(ctx, target)) m *= 0.5;
  }
  // Aura and Ruin abilities affect everyone on the field.
  const field = ctx.activePositions().map((p2) => ctx.creature(p2)!);
  const breaker = field.some((c) => c.ability === 'aura-break');
  const fairyAura = field.some((c) => c.ability === 'fairy-aura');
  const darkAura = field.some((c) => c.ability === 'dark-aura');
  if (type === 'Fairy' && fairyAura) {
    const h = holder('aura-break');
    if (breaker) {
      if (h) fired.push({ pos: h, ability: 'aura-break' });
      m *= 0.75;
    } else {
      if (h) fired.push({ pos: h, ability: 'fairy-aura' });
      m *= 4 / 3;
    }
  } else if (type === 'Dark' && darkAura) {
    const h = holder('aura-break');
    if (breaker) {
      if (h) fired.push({ pos: h, ability: 'aura-break' });
      m *= 0.75;
    } else {
      if (h) fired.push({ pos: h, ability: 'dark-aura' });
      m *= 4 / 3;
    }
  }
  const ruin = (ability: string, holderIsTarget: boolean) => field.some((c) => c.ability === ability && c.uid !== (holderIsTarget ? target.uid : user.uid));
  if (move.category === 'physical') {
    if (ruin('tablets-of-ruin', false)) {
      m *= 0.75;
      const h = holder('tablets-of-ruin');
      if (h) fired.push({ pos: h, ability: 'tablets-of-ruin' });
    }
    if (ruin('sword-of-ruin', true)) {
      m *= 1.33;
      const h = holder('sword-of-ruin');
      if (h) fired.push({ pos: h, ability: 'sword-of-ruin' });
    }
  } else if (move.category === 'special') {
    if (ruin('vessel-of-ruin', false)) {
      m *= 0.75;
      const h = holder('vessel-of-ruin');
      if (h) fired.push({ pos: h, ability: 'vessel-of-ruin' });
    }
    if (ruin('beads-of-ruin', true)) {
      m *= 1.33;
      const h = holder('beads-of-ruin');
      if (h) fired.push({ pos: h, ability: 'beads-of-ruin' });
    }
  }
  if (user.ability === 'analytic' && target.movedThisTurn) {
    m *= 1.3;
    const h = ctx.posOf(user);
    if (h) fired.push({ pos: h, ability: 'analytic' });
  }
  if (type === 'Electric' && ctx.s.sports.mudSport > 0) m *= 1 / 3;
  if (type === 'Fire' && ctx.s.sports.waterSport > 0) m *= 1 / 3;
  return { m, fired };
}

/** Damage for the move's `damageRule`, or null for normal damage. */
function ruleDamage(ctx: Ctx, user: BattleCreature, target: BattleCreature, move: MoveData, eff: number): number | null {
  switch (move.damageRule) {
    case 'level': return eff === 0 ? 0 : user.level;
    case 'fixed': return eff === 0 ? 0 : move.fixedDamage ?? 1;
    case 'halfHp': return eff === 0 ? 0 : Math.max(1, Math.floor(target.hp / 2));
    case 'psywave': return Math.max(1, Math.floor((user.level * (ctx.rng.range(50, 150))) / 100));
    case 'ohko': return target.hp;
    case 'endeavor': return Math.max(0, target.hp - user.hp);
    case 'finalGambit': return user.hp;
    default: return null;
  }
}

/** Grants a status condition that grows or lasts (Toxic, Yawn, Nightmare...). */
function applyVolatileStatus(ctx: Ctx, user: BattleCreature, pos: Pos, target: BattleCreature, tpos: Pos, move: MoveData): void {
  if (move.taunt) {
    if (target.ability === 'oblivious') { target.revealed.ability = true; ctx.ev.push({ t: 'ability', pos: tpos, ability: 'oblivious', name: 'Oblivious' }); }
    else if (target.tauntedTurns > 0) ctx.ev.push({ t: 'fail', pos });
    else { target.tauntedTurns = 3; ctx.ev.push({ t: 'taunted', pos: tpos }); }
  }
  if (move.leechSeed) {
    if (target.types.includes('Grass') || target.seeded) ctx.ev.push({ t: 'fail', pos, reason: target.seeded ? 'already seeded' : 'immune' });
    else { target.seeded = true; target.seededBy = user.uid; ctx.ev.push({ t: 'seeded', pos: tpos }); }
  }
  if (move.encore) {
    const last = target.lastMoveId;
    const bm = target.moves.find((m) => m.id === last);
    if (!last || !bm || bm.pp <= 0 || target.encoreTurns > 0 || last === 'encore') ctx.ev.push({ t: 'fail', pos });
    else { target.encoreMoveId = last; target.encoreTurns = 3; ctx.ev.push({ t: 'encored', pos: tpos, move: last }); }
  }
  if (move.disable) {
    const last = target.lastMoveId;
    if (!last || target.disableTurns > 0 || !target.moves.some((m) => m.id === last)) ctx.ev.push({ t: 'fail', pos });
    else { target.disableMoveId = last; target.disableTurns = 4; ctx.ev.push({ t: 'disabled', pos: tpos, move: last }); }
  }
  if (move.torment) {
    if (target.tormented) ctx.ev.push({ t: 'fail', pos });
    else { target.tormented = true; ctx.ev.push({ t: 'tormented', pos: tpos }); }
  }
  if (move.trap) {
    if (target.trappedTurns > 0 || target.types.includes('Ghost')) ctx.ev.push({ t: 'fail', pos });
    else {
      target.trappedTurns = user.item === 'grip-claw' ? 7 : ctx.rng.range(4, 5);
      target.trappedBy = user.uid;
      target.trapChip = true;
      ctx.ev.push({ t: 'trapped', pos: tpos, turns: target.trappedTurns });
    }
  }
}

/** Non-damaging effects of a move on one target: status, confusion, stat changes, healing, volatile conditions. */
function applyNonDamageEffects(ctx: Ctx, user: BattleCreature, pos: Pos, target: BattleCreature, tpos: Pos, move: MoveData, streak: Set<string>): void {
  // Flag immunities for status moves: Soundproof (sound), Bulletproof (ball/bomb), Overcoat and
  // Safety Goggles (powder), plus the real Grass-type immunity to powder moves.
  const flagImmune = (target.ability === 'soundproof' && hasFlag(move, 'sound'))
    || (target.ability === 'bulletproof' && hasFlag(move, 'ballistics'))
    || ((target.ability === 'overcoat' || ctx.item(target)?.effect.kind === 'weatherGoggles') && hasFlag(move, 'powder'))
    || (hasFlag(move, 'powder') && target.types.includes('Grass'));
  if (flagImmune) {
    if (['soundproof', 'bulletproof', 'overcoat'].includes(target.ability)) {
      target.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: tpos, ability: target.ability, name: ABILITY_NAME(target.ability) });
    }
    ctx.ev.push({ t: 'immune', target: tpos });
    return;
  }
  // Wind Rider: immune to wind moves and boosts Attack instead.
  if (target.ability === 'wind-rider' && hasFlag(move, 'wind')) {
    target.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos: tpos, ability: 'wind-rider', name: 'Wind Rider' });
    ctx.ev.push({ t: 'immune', target: tpos });
    applyBoosts(ctx, target, tpos, { atk: 1 }, true);
    return;
  }
  if (move.status) tryStatus(ctx, target, tpos, move.status, true, !!move.toxic, tpos.side !== pos.side || tpos.slot !== pos.slot, user.ability === 'corrosion', { c: user, pos });
  if (move.confuseChance) tryConfuse(ctx, target, tpos, true);
  if (move.boosts) applyBoosts(ctx, target, tpos, move.boosts, false, { c: user, pos });
  applyVolatileStatus(ctx, user, pos, target, tpos, move);
  if (move.forceSwitch) forceOut(ctx, tpos, target, streak);
  if (move.heal) {
    if (target.healBlock > 0) {
      ctx.ev.push({ t: 'info', pos: tpos, msg: '{p} is prevented from healing!' });
    } else {
      const night = ctx.s.weather?.type === 'deepnight';
      const healFrac = user.ability === 'mega-sol' && (move.id === 'synthesis' || move.id === 'moonlight' || move.id === 'morning-sun') ? 2 / 3
        : night && move.id === 'moonlight' ? 2 / 3
        : night && (move.id === 'synthesis' || move.id === 'morning-sun') ? 1 / 4
        : move.heal;
      const amount = Math.min(target.maxHp - target.hp, Math.floor(target.maxHp * healFrac));
      if (amount > 0) {
        target.hp += amount;
        ctx.ev.push({ t: 'heal', target: tpos, amount, hp: target.hp, maxHp: target.maxHp, source: 'move' });
      } else {
        ctx.ev.push({ t: 'fail', pos: tpos, reason: 'full HP' });
      }
    }
  }
}

/** Secondary effects that follow a damaging hit: flinch, confusion, item removal... */
function applyDamagingSecondaries(ctx: Ctx, user: BattleCreature, pos: Pos, target: BattleCreature, tpos: Pos, move: MoveData, blocked: boolean, streak: Set<string>): void {
  if (target.fainted) return;
  const grace = user.ability === 'serene-grace' ? 2 : 1;
  const chance = (pct: number) => roll(ctx, Math.min(100, pct * grace), 100, pct >= 100 ? true : ctx.opts.forceSecondary);
  if (!blocked) {
    let flinchPct = move.flinchChance ?? 0;
    const heldFlinch = ctx.item(user)?.effect.kind === 'flinchItem' || user.ability === 'stench';
    if (!flinchPct && heldFlinch) flinchPct = 10;
    if (flinchPct && !target.movedThisTurn && !target.fainted) {
      if (target.ability === 'inner-focus') {
        if (move.fakeOut) { target.revealed.ability = true; ctx.ev.push({ t: 'ability', pos: tpos, ability: 'inner-focus', name: 'Inner Focus' }); }
      } else if (chance(flinchPct)) {
        target.flinched = true;
        // Stench: the 10% flinch chance came from the ability itself — announce it (a move with
        // its own flinch chance does not, the ability did not add anything).
        if (user.ability === 'stench' && !move.flinchChance) announceAbility(ctx, streak, pos, 'stench');
      }
    }
    if (move.confuseChance && chance(move.confuseChance)) tryConfuse(ctx, target, tpos, false);
    if (move.confuseIfBoosted && target.boostedThisTurn) tryConfuse(ctx, target, tpos, false);
    if (move.trap) applyVolatileStatus(ctx, user, pos, target, tpos, { ...move, taunt: false, leechSeed: false, encore: false, disable: false, torment: false });
    if (move.forceSwitch) forceOut(ctx, tpos, target, streak);
  }
  if (move.powerRule === 'knockOff' && target.item && !target.fainted && target.ability !== 'sticky-hold') {
    ctx.ev.push({ t: 'info', pos: tpos, msg: `{p}'s ${ctx.item(target)?.name ?? 'item'} was knocked off!` });
    target.item = null;
    target.revealed.item = true;
  }
  if (move.powerRule === 'wakeUpSlap' && target.status === 'sleep') { target.status = null; target.sleepTurns = 0; ctx.ev.push({ t: 'cure', target: tpos, status: 'sleep' }); }
  if (move.powerRule === 'smellingSalts' && target.status === 'paralysis') { target.status = null; ctx.ev.push({ t: 'cure', target: tpos, status: 'paralysis' }); }
}


/** The creature (if any) whose protection stops this move from reaching the target. */
function protectingCreature(ctx: Ctx, user: BattleCreature, target: BattleCreature, tpos: Pos, move: MoveData): BattleCreature | null {
  // Unseen Fist: contact moves hit through protection.
  if (user.ability === 'unseen-fist' && makesContact({ ability: user.ability, item: ctx.item(user) }, move)) return null;
  if (target.protectedThisTurn) return target;
  const spread = move.target === 'allOpponents' || move.target === 'allAdjacent';
  for (let slot = 0; slot < ctx.s.activeCount; slot++) {
    const g = ctx.creature({ side: tpos.side, slot });
    if (!g || !g.protectKind) continue;
    if (g.protectKind === 'wide' && spread) return g;
    if (g.protectKind === 'quick' && move.priority > 0) return g;
    if (g.protectKind === 'crafty' && move.category === 'status' && move.target !== 'self') return g;
    if (g.protectKind === 'mat' && move.category !== 'status') return g;
  }
  return null;
}

/** Reactions of King's Shield, Spiky Shield, Baneful Bunker, Silk Trap and Obstruct to a blocked contact move. */
function onProtectContact(ctx: Ctx, user: BattleCreature, pos: Pos, guard: BattleCreature, move: MoveData) {
  if (!makesContact({ ability: user.ability, item: ctx.item(user) }, move) || user.fainted) return;
  const guardPos = ctx.posOf(guard);
  const guardSource = guardPos ? { c: guard, pos: guardPos } : undefined;
  switch (guard.protectKind) {
    case 'spiky': hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp / 8)), 'item'); break;
    case 'king': applyBoosts(ctx, user, pos, { atk: -1 }, false, guardSource); break;
    case 'baneful': tryStatus(ctx, user, pos, 'poison', false, false, true); break;
    case 'silk': applyBoosts(ctx, user, pos, { spe: -1 }, false, guardSource); break;
    case 'obstruct': applyBoosts(ctx, user, pos, { def: -2 }, false, guardSource); break;
    case 'burning': tryStatus(ctx, user, pos, 'burn', false, false, true); break;
    default: break;
  }
}

/** Status moves that Magic Bounce / Magic Coat send back to the user. */
function isReflectable(move: MoveData): boolean {
  if (move.category !== 'status' || move.target === 'self' || move.target === 'userSide' || move.target === 'ally') return false;
  return !!(move.status || move.boosts || move.confuseChance || move.leechSeed || move.taunt || move.encore || move.disable
    || move.torment || move.hazard || move.trap || move.forceSwitch || move.special === 'spite' || move.special === 'gastro-acid' || move.special === 'worry-seed' || move.special === 'yawn');
}

/** Moves aimed at the whole field or at one side of it: weather, terrain, screens, rooms, hazards. */
function runFieldMove(ctx: Ctx, pos: Pos, user: BattleCreature, move: MoveData) {
  const side = pos.side;
  const foe = foeOf(side);
  if (move.weather) setWeather(ctx, pos, move.weather);
  if (move.hazard) {
    // Magic Bounce bounces hazards back onto the user's own side.
    const bouncer = ctx.activePositions().map((p2) => ({ p2, c: ctx.creature(p2)! })).find((x) => x.p2.side === foe && x.c.ability === 'magic-bounce');
    if (bouncer) {
      bouncer.c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: bouncer.p2, ability: 'magic-bounce', name: 'Magic Bounce' });
      if (!setHazard(ctx, side, move.hazard)) ctx.ev.push({ t: 'fail', pos });
    } else if (!setHazard(ctx, foe, move.hazard)) ctx.ev.push({ t: 'fail', pos });
  }
  if (move.field) setFieldEffect(ctx, pos, user, move.field);
  if (move.special) runSpecial(ctx, 'before', pos, user, [], move);
}

function setFieldEffect(ctx: Ctx, pos: Pos, user: BattleCreature, effect: NonNullable<MoveData['field']>) {
  const s = ctx.s;
  const side = pos.side;
  const extend = ctx.item(user)?.id === 'light-clay' ? 8 : 5;
  const turns = (n: number) => (ctx.item(user)?.id === 'terrain-extender' ? n + 3 : n);
  const sideCond = (cond: SideCondition, n: number, label: string) => {
    if (s.conditions[side][cond] > 0) { ctx.ev.push({ t: 'fail', pos }); return; }
    s.conditions[side][cond] = n;
    ctx.ev.push({ t: 'field', effect: cond, side, on: true });
    ctx.ev.push({ t: 'info', pos, msg: `${label} began on {p}'s side!` });
  };
  switch (effect) {
    case 'reflect': sideCond('reflect', extend, 'Reflect'); return;
    case 'lightScreen': sideCond('lightScreen', extend, 'Light Screen'); return;
    case 'auroraVeil':
      if (s.weather?.type !== 'frostfall') { ctx.ev.push({ t: 'fail', pos, reason: 'needs Frostfall' }); return; }
      sideCond('auroraVeil', extend, 'Aurora Veil');
      return;
    case 'safeguard': sideCond('safeguard', 5, 'Safeguard'); return;
    case 'mist': sideCond('mist', 5, 'Mist'); return;
    case 'luckyChant': sideCond('luckyChant', 5, 'Lucky Chant'); return;
    case 'tailwind': sideCond('tailwind', 4, 'Tailwind'); return;
    case 'electricTerrain': case 'grassyTerrain': case 'mistyTerrain': case 'psychicTerrain': {
      const type = effect.replace('Terrain', '') as TerrainName;
      if (s.terrain?.type === type) { ctx.ev.push({ t: 'fail', pos }); return; }
      s.terrain = { type, turns: turns(5) };
      ctx.ev.push({ t: 'field', effect: `${type}Terrain`, on: true });
      return;
    }
    case 'trickRoom': {
      if (s.rooms.trickRoom > 0) { s.rooms.trickRoom = 0; ctx.ev.push({ t: 'field', effect: 'trickRoom', on: false }); return; }
      s.rooms.trickRoom = 5;
      ctx.ev.push({ t: 'field', effect: 'trickRoom', on: true });
      return;
    }
    case 'gravity': case 'wonderRoom': case 'magicRoom': {
      if (s.rooms[effect] > 0) { ctx.ev.push({ t: 'fail', pos }); return; }
      s.rooms[effect] = effect === 'gravity' ? 5 : 5;
      ctx.ev.push({ t: 'field', effect, on: true });
      if (effect === 'gravity') {
        for (const p2 of ctx.activePositions()) {
          const c2 = ctx.creature(p2)!;
          c2.magnetRise = 0;
          c2.telekinesis = 0;
          if (c2.charging && ctx.dex.moves[c2.charging]?.chargeState === 'air') c2.charging = null;
        }
      }
      return;
    }
    case 'mudSport': case 'waterSport': {
      if (s.sports[effect] > 0) { ctx.ev.push({ t: 'fail', pos }); return; }
      s.sports[effect] = 5;
      ctx.ev.push({ t: 'field', effect, on: true });
      return;
    }
  }
}

// --- hand-coded move effects ------------------------------------------------------------------
interface SpecialArgs {
  ctx: Ctx;
  pos: Pos;
  user: BattleCreature;
  targets: Pos[];
  move: MoveData;
  choice: Extract<SlotChoice, { type: 'move' }>;
  foeChoice?: SideChoice;
}
/** 'done' = fully handled, 'fail' = the move fails, undefined = carry on with the normal effects. */
type SpecialResult = 'done' | 'fail' | undefined;
interface SpecialHandler {
  before?: (a: SpecialArgs) => SpecialResult;
  after?: (a: SpecialArgs & { total: number }) => void;
}

const META_BANNED = new Set([
  'metronome', 'mirror-move', 'copycat', 'sleep-talk', 'assist', 'me-first', 'mimic', 'sketch', 'transform', 'struggle', 'nature-power',
  'protect', 'detect', 'endure', 'counter', 'mirror-coat', 'focus-punch', 'bide', 'instruct', 'sky-drop', 'snatch', 'after-you', 'quash',
  'helping-hand', 'follow-me', 'rage-powder', 'destiny-bond', 'baton-pass', 'trick', 'switcheroo', 'covet', 'thief', 'bestow',
]);

const allCreatures = (ctx: Ctx) => ctx.activePositions().map((p) => ({ p, c: ctx.creature(p)! }));
const allyOf = (ctx: Ctx, pos: Pos) => (ctx.s.activeCount > 1 ? ctx.creature({ side: pos.side, slot: 1 - pos.slot }) : null);
const info = (ctx: Ctx, pos: Pos, msg: string) => ctx.ev.push({ t: 'info', pos, msg });
const healBy = (ctx: Ctx, c: BattleCreature, pos: Pos, amount: number): number => {
  if (c.healBlock > 0) { info(ctx, pos, '{p} is prevented from healing!'); return 0; }
  const a = Math.min(c.maxHp - c.hp, amount);
  if (a <= 0) return 0;
  c.hp += a;
  ctx.ev.push({ t: 'heal', target: pos, amount: a, hp: c.hp, maxHp: c.maxHp, source: 'move' });
  return a;
};

/** Executes another move as part of this one (Metronome, Sleep Talk, Mirror Move, Copycat, ...). */
function callMove(a: SpecialArgs, moveId: string): SpecialResult {
  const mv = a.ctx.dex.moves[moveId];
  if (!mv) return 'fail';
  executeMove(a.ctx, a.pos, a.user, mv, { type: 'move', move: a.choice.move, target: a.choice.target }, a.foeChoice, 0, false, true);
  return 'done';
}

function lastMoveOf(c: BattleCreature | undefined): string | null {
  return c?.lastMoveId ?? null;
}

const SPECIALS: Record<string, SpecialHandler> = {
  haze: {
    before: ({ ctx, pos }) => {
      for (const { c } of allCreatures(ctx)) c.boosts = emptyBoosts();
      info(ctx, pos, 'All stat changes were eliminated!');
      return 'done';
    },
  },
  'belly-drum': {
    before: ({ ctx, pos, user }) => {
      if (user.hp * 2 <= user.maxHp || user.boosts.atk >= 6) return 'fail';
      hurt(ctx, user, pos, Math.floor(user.maxHp / 2), 'substitute', true);
      applyBoosts(ctx, user, pos, { atk: 12 }, true);
      return 'done';
    },
  },
  'clangorous-soul': {
    before: ({ ctx, pos, user }) => {
      if (user.hp <= Math.floor(user.maxHp / 3)) return 'fail';
      hurt(ctx, user, pos, Math.floor(user.maxHp / 3), 'substitute', true);
      applyBoosts(ctx, user, pos, { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 }, true);
      return 'done';
    },
  },
  'focus-energy': { before: ({ ctx, pos, user }) => { if (user.focusEnergy) return 'fail'; user.focusEnergy = true; info(ctx, pos, '{p} is getting pumped!'); return 'done'; } },
  'laser-focus': { before: ({ ctx, pos, user }) => { user.laserFocus = true; info(ctx, pos, '{p} concentrated intensely!'); return 'done'; } },
  substitute: {
    before: ({ ctx, pos, user }) => {
      const cost = Math.floor(user.maxHp / 4);
      if (user.substitute > 0) { info(ctx, pos, '{p} already has a substitute!'); return 'fail'; }
      if (user.hp <= cost) { info(ctx, pos, '{p} does not have enough HP to make a substitute!'); return 'fail'; }
      hurt(ctx, user, pos, cost, 'substitute', true);
      user.substitute = cost;
      info(ctx, pos, '{p} put in a substitute!');
      return 'done';
    },
  },
  ingrain: { before: ({ ctx, pos, user }) => { if (user.ingrain) return 'fail'; user.ingrain = true; info(ctx, pos, '{p} planted its roots!'); return 'done'; } },
  'aqua-ring': { before: ({ ctx, pos, user }) => { if (user.aquaRing) return 'fail'; user.aquaRing = true; info(ctx, pos, '{p} surrounded itself with a veil of water!'); return 'done'; } },
  rest: {
    before: ({ ctx, pos, user }) => {
      if (user.hp >= user.maxHp || user.status === 'sleep' || user.ability === 'insomnia' || user.ability === 'vital-spirit') return 'fail';
      if (ctx.s.terrain?.type === 'electric' && isGrounded(ctx, user)) return 'fail';
      user.status = 'sleep';
      user.sleepTurns = 2;
      user.toxicTurns = 0;
      // Rest also cures confusion (it is a full refresh, not just a status cure).
      if (user.confusedTurns > 0) { user.confusedTurns = 0; ctx.ev.push({ t: 'confused', pos, turns: 0 }); }
      ctx.ev.push({ t: 'status', target: pos, status: 'sleep' });
      healBy(ctx, user, pos, user.maxHp);
      return 'done';
    },
  },
  wish: {
    before: ({ ctx, pos, user }) => {
      if (ctx.s.wishes.some((w) => w.side === pos.side && w.slot === pos.slot)) return 'fail';
      ctx.s.wishes.push({ side: pos.side, slot: pos.slot, amount: Math.floor(user.maxHp / 2), turns: 2 });
      info(ctx, pos, '{p} made a wish!');
      return 'done';
    },
  },
  roost: {
    before: ({ ctx, pos, user }) => {
      if (user.hp >= user.maxHp) return 'fail';
      healBy(ctx, user, pos, Math.floor(user.maxHp / 2));
      user.roosted = true;
      return 'done';
    },
  },
  yawn: {
    before: ({ ctx, targets, pos }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.status || t.yawn > 0 || t.substitute > 0 || ctx.s.conditions[targets[0].side].safeguard > 0) return 'fail';
      t.yawn = 2;
      info(ctx, targets[0], '{p} grew drowsy!');
      void pos;
      return 'done';
    },
  },
  nightmare: {
    before: ({ ctx, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.status !== 'sleep' || t.nightmare) return 'fail';
      t.nightmare = true;
      info(ctx, targets[0], '{p} began having a nightmare!');
      return 'done';
    },
  },
  curse: {
    before: ({ ctx, pos, user, targets }) => {
      if (!user.types.includes('Ghost')) {
        applyBoosts(ctx, user, pos, { atk: 1, def: 1, spe: -1 }, true);
        return 'done';
      }
      const t = ctx.creature(targets[0]);
      if (!t || t.cursed) return 'fail';
      hurt(ctx, user, pos, Math.floor(user.maxHp / 2), 'curse', true);
      t.cursed = true;
      info(ctx, targets[0], '{p} was cursed!');
      return 'done';
    },
  },
  attract: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.infatuatedBy || t.ability === 'oblivious' || t.substitute > 0) return 'fail';
      // Official (Bulbapedia "Attract (move)"): it works only between two GENDERED creatures of
      // OPPOSITE gender — a genderless user or target, or a same-gender pair, is unaffected.
      if (!user.gender || !t.gender || user.gender === t.gender) return 'fail';
      t.infatuatedBy = user.uid;
      info(ctx, targets[0], '{p} fell in love!');
      return 'done';
    },
  },
  swagger: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t) return 'fail';
      if (t.substitute > 0 && user.ability !== 'infiltrator') {
        info(ctx, targets[0], '{p} is protected by its substitute!');
        return 'fail';
      }
      applyBoosts(ctx, t, targets[0], { atk: 2 }, false);
      tryConfuse(ctx, t, targets[0], true);
      return 'done';
    },
  },
  flatter: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t) return 'fail';
      if (t.substitute > 0 && user.ability !== 'infiltrator') {
        info(ctx, targets[0], '{p} is protected by its substitute!');
        return 'fail';
      }
      applyBoosts(ctx, t, targets[0], { spa: 1 }, false);
      tryConfuse(ctx, t, targets[0], true);
      return 'done';
    },
  },
  'psych-up': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; user.boosts = { ...t.boosts }; info(ctx, pos, '{p} copied the foe\'s stat changes!'); return 'done'; } },
  'heart-swap': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; [user.boosts, t.boosts] = [t.boosts, user.boosts]; info(ctx, pos, '{p} switched stat changes with the target!'); return 'done'; } },
  'power-swap': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; for (const k of ['atk', 'spa'] as const) [user.boosts[k], t.boosts[k]] = [t.boosts[k], user.boosts[k]]; info(ctx, pos, '{p} switched offensive stat changes!'); return 'done'; } },
  'guard-swap': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; for (const k of ['def', 'spd'] as const) [user.boosts[k], t.boosts[k]] = [t.boosts[k], user.boosts[k]]; info(ctx, pos, '{p} switched defensive stat changes!'); return 'done'; } },
  'speed-swap': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; [user.stats.spe, t.stats.spe] = [t.stats.spe, user.stats.spe]; info(ctx, pos, '{p} exchanged Speed with the target!'); return 'done'; } },
  'power-trick': { before: ({ user, ctx, pos }) => { [user.stats.atk, user.stats.def] = [user.stats.def, user.stats.atk]; info(ctx, pos, '{p} switched its Attack and Defense!'); return 'done'; } },
  'power-split': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; for (const k of ['atk', 'spa'] as const) { const v = Math.floor((user.stats[k] + t.stats[k]) / 2); user.stats[k] = v; t.stats[k] = v; } info(ctx, pos, '{p} shared its power with the target!'); return 'done'; } },
  'guard-split': { before: ({ user, ctx, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; for (const k of ['def', 'spd'] as const) { const v = Math.floor((user.stats[k] + t.stats[k]) / 2); user.stats[k] = v; t.stats[k] = v; } info(ctx, pos, '{p} shared its guard with the target!'); return 'done'; } },
  'topsy-turvy': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; for (const k of Object.keys(t.boosts) as BoostStat[]) t.boosts[k] = -t.boosts[k]; info(ctx, targets[0], "{p}'s stat changes were inverted!"); return 'done'; } },
  'heal-bell': {
    before: ({ ctx, pos }) => {
      for (const c of ctx.s.sides[pos.side].team) {
        if (c.fainted) continue;
        if (c.status) { const was = c.status; c.status = null; c.sleepTurns = 0; c.toxicTurns = 0; const cp = ctx.posOf(c); if (cp) ctx.ev.push({ t: 'cure', target: cp, status: was }); }
        // Heal Bell (and Aromatherapy, which shares this handler) cures confusion as well.
        if (c.confusedTurns > 0) { c.confusedTurns = 0; const cp = ctx.posOf(c); if (cp) ctx.ev.push({ t: 'confused', pos: cp, turns: 0 }); }
      }
      info(ctx, pos, 'A bell chimed — the team was cured of its status conditions!');
      return 'done';
    },
  },
  refresh: {
    before: ({ ctx, pos, user }) => {
      if (!user.status || user.status === 'sleep' || user.status === 'freeze') return 'fail';
      const was = user.status;
      user.status = null;
      user.toxicTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: was });
      return 'done';
    },
  },
  'pain-split': {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.substitute > 0) return 'fail';
      const avg = Math.floor((user.hp + t.hp) / 2);
      user.hp = Math.min(user.maxHp, avg);
      t.hp = Math.min(t.maxHp, avg);
      ctx.ev.push({ t: 'heal', target: pos, amount: 0, hp: user.hp, maxHp: user.maxHp, source: 'move' });
      ctx.ev.push({ t: 'heal', target: targets[0], amount: 0, hp: t.hp, maxHp: t.maxHp, source: 'move' });
      info(ctx, pos, 'The battlers shared their pain!');
      return 'done';
    },
  },
  metronome: {
    before: (a) => {
      const ids = Object.keys(a.ctx.dex.moves).filter((id) => !META_BANNED.has(id) && !a.ctx.dex.moves[id].custom && !a.ctx.dex.moves[id].special?.match(/^(metronome|mirror-move|copycat|sleep-talk|assist)$/));
      const id = ids[a.ctx.rng.int(ids.length)];
      info(a.ctx, a.pos, `{p} waggled a finger and used ${a.ctx.dex.moves[id].name}!`);
      return callMove(a, id);
    },
  },
  'mirror-move': {
    before: (a) => {
      const last = lastMoveOf(a.ctx.creature(a.targets[0]) ?? undefined);
      const mv = last ? a.ctx.dex.moves[last] : undefined;
      if (!mv || META_BANNED.has(mv.id)) return 'fail';
      return callMove(a, mv.id);
    },
  },
  copycat: {
    before: (a) => {
      const last = a.ctx.s.lastMove;
      if (!last || META_BANNED.has(last)) return 'fail';
      return callMove(a, last);
    },
  },
  'me-first': {
    before: (a) => {
      const t = a.ctx.creature(a.targets[0]);
      const ch = a.foeChoice?.[a.targets[0]?.slot];
      const foeMove = t && ch?.type === 'move' ? a.ctx.dex.moves[t.moves[ch.move]?.id ?? ''] : undefined;
      if (!foeMove || foeMove.category === 'status' || META_BANNED.has(foeMove.id)) return 'fail';
      return callMove(a, foeMove.id);
    },
  },
  assist: {
    before: (a) => {
      const side = a.ctx.s.sides[a.pos.side];
      const pool = side.team.filter((c) => c.uid !== a.user.uid).flatMap((c) => c.moves.map((m) => m.id)).filter((id) => !META_BANNED.has(id) && a.ctx.dex.moves[id]);
      if (!pool.length) return 'fail';
      return callMove(a, pool[a.ctx.rng.int(pool.length)]);
    },
  },
  'sleep-talk': {
    before: (a) => {
      if (a.user.status !== 'sleep') return 'fail';
      const pool = a.user.moves.filter((m) => m.id !== a.move.id && !META_BANNED.has(m.id)).map((m) => m.id);
      if (!pool.length) return 'fail';
      return callMove(a, pool[a.ctx.rng.int(pool.length)]);
    },
  },
  instruct: {
    before: (a) => {
      const t = a.ctx.creature(a.targets[0]);
      if (!t?.lastMoveId || META_BANNED.has(t.lastMoveId)) return 'fail';
      const mv = a.ctx.dex.moves[t.lastMoveId];
      if (!mv) return 'fail';
      executeMove(a.ctx, a.targets[0], t, mv, { type: 'move', move: 0, target: 0 }, a.foeChoice, 0, false, true);
      return 'done';
    },
  },
  'nature-power': {
    before: (a) => {
      const t = a.ctx.s.terrain?.type;
      const id = t === 'electric' ? 'thunderbolt' : t === 'grassy' ? 'energy-ball' : t === 'misty' ? 'moonblast' : t === 'psychic' ? 'psychic' : 'tri-attack';
      return callMove(a, a.ctx.dex.moves[id] ? id : 'tri-attack');
    },
  },
  mimic: {
    before: ({ ctx, user, pos, move, targets }) => {
      const t = ctx.creature(targets[0]);
      const last = t?.lastMoveId;
      const mv = last ? ctx.dex.moves[last] : undefined;
      if (!mv || META_BANNED.has(mv.id) || user.moves.some((m) => m.id === mv.id)) return 'fail';
      const idx = user.moves.findIndex((m) => m.id === move.id);
      if (idx < 0) return 'fail';
      user.moves[idx] = { id: mv.id, pp: Math.min(5, mv.pp), maxPp: Math.min(5, mv.pp) };
      info(ctx, pos, `{p} learned ${mv.name}!`);
      return 'done';
    },
  },
  sketch: {
    before: ({ ctx, user, pos, move, targets }) => {
      const t = ctx.creature(targets[0]);
      const last = t?.lastMoveId;
      const mv = last ? ctx.dex.moves[last] : undefined;
      if (!mv || META_BANNED.has(mv.id) || user.moves.some((m) => m.id === mv.id)) return 'fail';
      const idx = user.moves.findIndex((m) => m.id === move.id);
      if (idx < 0) return 'fail';
      user.moves[idx] = { id: mv.id, pp: mv.pp, maxPp: mv.pp };
      info(ctx, pos, `{p} sketched ${mv.name}!`);
      return 'done';
    },
  },
  transform: {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.substitute > 0 || user.transformBackup) return 'fail';
      user.transformBackup = { species: user.species, name: user.name, types: [...user.types], stats: { ...user.stats }, moves: user.moves.map((m) => ({ ...m })), ability: user.ability, weight: user.weight };
      user.transformedFrom = user.species;
      user.species = t.species;
      user.name = t.name;
      user.types = [...t.types];
      user.stats = { ...t.stats, hp: user.stats.hp };
      user.moves = t.moves.map((m) => ({ id: m.id, pp: Math.min(5, m.maxPp), maxPp: Math.min(5, m.maxPp) }));
      user.ability = t.ability;
      user.weight = t.weight;
      user.boosts = { ...t.boosts };
      ctx.ev.push({ t: 'mega', pos, species: t.species, name: t.name });
      info(ctx, pos, '{p} transformed!');
      return 'done';
    },
  },
  trick: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.substitute > 0 || (!user.item && !t.item) || t.ability === 'sticky-hold') return 'fail';
      [user.item, t.item] = [t.item, user.item];
      user.revealed.item = true;
      t.revealed.item = true;
      info(ctx, targets[0], '{p} switched items with its target!');
      return 'done';
    },
  },
  bestow: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || !user.item || t.item) return 'fail';
      t.item = user.item;
      user.item = null;
      info(ctx, targets[0], '{p} received an item!');
      return 'done';
    },
  },
  recycle: {
    before: ({ ctx, user, pos }) => {
      if (user.item || !user.lastItem) return 'fail';
      user.item = user.lastItem;
      user.lastItem = null;
      info(ctx, pos, '{p} found one item to recycle!');
      return 'done';
    },
  },
  'role-play': { before: ({ ctx, user, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t?.ability) return 'fail'; user.ability = t.ability; info(ctx, pos, `{p} copied ${ABILITY_NAME(t.ability)}!`); return 'done'; } },
  'skill-swap': { before: ({ ctx, user, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; [user.ability, t.ability] = [t.ability, user.ability]; info(ctx, pos, '{p} swapped abilities with its target!'); return 'done'; } },
  'worry-seed': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.substitute > 0) return 'fail'; t.ability = 'insomnia'; info(ctx, targets[0], '{p} acquired Insomnia!'); return 'done'; } },
  'simple-beam': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.substitute > 0) return 'fail'; t.ability = 'simple'; info(ctx, targets[0], '{p} acquired Simple!'); return 'done'; } },
  entrainment: { before: ({ ctx, user, targets }) => { const t = ctx.creature(targets[0]); if (!t || !user.ability || t.substitute > 0) return 'fail'; t.ability = user.ability; info(ctx, targets[0], `{p} acquired ${ABILITY_NAME(user.ability)}!`); return 'done'; } },
  'gastro-acid': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t?.ability || t.substitute > 0) return 'fail'; t.ability = ''; info(ctx, targets[0], "{p}'s ability was suppressed!"); return 'done'; } },
  soak: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.substitute > 0) return 'fail'; t.types = ['Water']; info(ctx, targets[0], '{p} transformed into the Water type!'); return 'done'; } },
  'magic-powder': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.substitute > 0) return 'fail'; t.types = ['Psychic']; info(ctx, targets[0], '{p} transformed into the Psychic type!'); return 'done'; } },
  'trick-or-treat': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.types.includes('Ghost')) return 'fail'; t.types = [...t.types, 'Ghost'].slice(0, 3) as TypeName[]; info(ctx, targets[0], '{p} became a Ghost too!'); return 'done'; } },
  'forests-curse': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.types.includes('Grass')) return 'fail'; t.types = [...t.types, 'Grass'].slice(0, 3) as TypeName[]; info(ctx, targets[0], '{p} became a Grass type too!'); return 'done'; } },
  camouflage: {
    before: ({ ctx, user, pos }) => {
      const tt = ctx.s.terrain?.type;
      const type: TypeName = tt === 'electric' ? 'Electric' : tt === 'grassy' ? 'Grass' : tt === 'misty' ? 'Fairy' : tt === 'psychic' ? 'Psychic' : 'Normal';
      user.types = [type];
      info(ctx, pos, `{p} became the ${type} type!`);
      return 'done';
    },
  },
  conversion: {
    before: ({ ctx, user, pos }) => {
      const t = user.moves.map((m) => ctx.dex.moves[m.id]?.type).find((ty) => ty && !user.types.includes(ty));
      if (!t) return 'fail';
      user.types = [t];
      info(ctx, pos, `{p} became the ${t} type!`);
      return 'done';
    },
  },
  'conversion-2': {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      const last = t?.lastMoveId ? ctx.dex.moves[t.lastMoveId] : undefined;
      if (!last) return 'fail';
      const choices = TYPES.filter((ty) => typeEffectiveness(last.type, [ty]) < 1);
      if (!choices.length) return 'fail';
      user.types = [choices[ctx.rng.int(choices.length)]];
      info(ctx, pos, `{p} became the ${user.types[0]} type!`);
      return 'done';
    },
  },
  'reflect-type': { before: ({ ctx, user, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; user.types = [...t.types]; info(ctx, pos, '{p} copied its target\'s types!'); return 'done'; } },
  'mean-look': {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.types.includes('Ghost') || t.trappedTurns > 0 || t.substitute > 0) return 'fail';
      t.trappedTurns = 99;
      t.trappedBy = user.uid;
      t.trapChip = false;
      ctx.ev.push({ t: 'trapped', pos: targets[0], turns: 99 });
      return 'done';
    },
  },
  'lock-on': { before: ({ ctx, user, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; user.lockOnUid = t.uid; user.abilityCounter = 2; info(ctx, pos, '{p} took aim at its target!'); return 'done'; } },
  foresight: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; t.identified = true; info(ctx, targets[0], '{p} was identified!'); return 'done'; } },
  'magnet-rise': { before: ({ ctx, user, pos }) => { if (user.magnetRise > 0 || user.ingrain || ctx.s.rooms.gravity > 0) return 'fail'; user.magnetRise = 5; info(ctx, pos, '{p} levitated with electromagnetism!'); return 'done'; } },
  telekinesis: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.ingrain || ctx.s.rooms.gravity > 0) return 'fail'; t.telekinesis = 3; info(ctx, targets[0], '{p} was hurled into the air!'); return 'done'; } },
  charge: { before: ({ ctx, user, pos }) => { user.charged = true; info(ctx, pos, '{p} began charging power!'); return undefined; } },
  stockpile: {
    before: ({ ctx, user, pos }) => {
      if (user.stockpile >= 3) return 'fail';
      user.stockpile++;
      info(ctx, pos, `{p} stockpiled ${user.stockpile}!`);
      applyBoosts(ctx, user, pos, { def: 1, spd: 1 }, true);
      return 'done';
    },
  },
  swallow: {
    before: ({ ctx, user, pos }) => {
      if (user.stockpile <= 0) return 'fail';
      const frac = user.stockpile === 1 ? 0.25 : user.stockpile === 2 ? 0.5 : 1;
      healBy(ctx, user, pos, Math.floor(user.maxHp * frac));
      applyBoosts(ctx, user, pos, { def: -user.stockpile, spd: -user.stockpile }, true);
      user.stockpile = 0;
      return 'done';
    },
  },
  'spit-up': {
    before: ({ ctx, user }) => (user.stockpile <= 0 ? (info(ctx, { side: Number(user.uid[0]) as SideId, slot: 0 }, 'But there was nothing stockpiled!'), 'fail') : undefined),
    after: ({ ctx, user, pos }) => {
      if (user.fainted) return;
      applyBoosts(ctx, user, pos, { def: -user.stockpile, spd: -user.stockpile }, true);
      user.stockpile = 0;
    },
  },
  spite: {
    before: ({ ctx, targets }) => {
      const t = ctx.creature(targets[0]);
      const bm = t?.moves.find((m) => m.id === t.lastMoveId);
      if (!t || !bm || bm.pp <= 0) return 'fail';
      bm.pp = Math.max(0, bm.pp - 4);
      info(ctx, targets[0], `{p}'s ${ctx.dex.moves[bm.id]?.name ?? 'move'} lost PP!`);
      return 'done';
    },
  },
  'helping-hand': { before: ({ ctx, pos }) => { const ally = allyOf(ctx, pos); if (!ally) return 'fail'; ally.helpingHand = true; info(ctx, pos, '{p} is ready to help its ally!'); return 'done'; } },
  'follow-me': { before: ({ ctx, user, pos }) => { if (ctx.s.activeCount < 2) return 'fail'; user.redirect = true; info(ctx, pos, '{p} became the center of attention!'); return 'done'; } },
  'ally-switch': {
    before: ({ ctx, pos }) => {
      const ally = allyOf(ctx, pos);
      if (!ally) return 'fail';
      const act = ctx.s.sides[pos.side].active;
      [act[0], act[1]] = [act[1], act[0]];
      info(ctx, pos, '{p} and its ally swapped places!');
      return 'done';
    },
  },
  'after-you': {
    before: ({ ctx, targets }) => {
      const q = ctx.queue;
      if (!q) return 'fail';
      const t = ctx.creature(targets[0]);
      const i = q.actions.findIndex((x, n) => n > q.index && x.uid === t?.uid);
      if (i < 0) return 'fail';
      const [a] = q.actions.splice(i, 1);
      q.actions.splice(q.index + 1, 0, a);
      info(ctx, targets[0], '{p} took the kind offer!');
      return 'done';
    },
  },
  quash: {
    before: ({ ctx, targets }) => {
      const q = ctx.queue;
      if (!q) return 'fail';
      const t = ctx.creature(targets[0]);
      const i = q.actions.findIndex((x, n) => n > q.index && x.uid === t?.uid);
      if (i < 0) return 'fail';
      const [a] = q.actions.splice(i, 1);
      q.actions.push(a);
      info(ctx, targets[0], "{p}'s move was postponed!");
      return 'done';
    },
  },
  'magic-coat': { before: ({ ctx, user, pos }) => { user.magicCoat = true; info(ctx, pos, '{p} shrouded itself with Magic Coat!'); return 'done'; } },
  snatch: { before: ({ ctx, user, pos }) => { user.snatching = true; info(ctx, pos, '{p} waits for a target to make a move!'); return 'done'; } },
  electrify: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; t.electrified = true; info(ctx, targets[0], '{p} was electrified!'); return 'done'; } },
  'ion-deluge': { before: ({ ctx, pos }) => { for (const { c } of allCreatures(ctx)) c.electrified = true; info(ctx, pos, 'A deluge of ions showers the battlefield!'); return 'done'; } },
  powder: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; t.powdered = true; info(ctx, targets[0], '{p} is covered in powder!'); return 'done'; } },
  'life-dew': {
    before: ({ ctx, user, pos }) => {
      healBy(ctx, user, pos, Math.floor(user.maxHp / 4));
      const ally = allyOf(ctx, pos);
      if (ally) healBy(ctx, ally, { side: pos.side, slot: 1 - pos.slot }, Math.floor(ally.maxHp / 4));
      return 'done';
    },
  },
  'floral-healing': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; healBy(ctx, t, targets[0], Math.floor(t.maxHp * (ctx.s.terrain?.type === 'grassy' ? 2 / 3 : 1 / 2))); return 'done'; } },
  'jungle-healing': {
    before: ({ ctx, user, pos }) => {
      for (const p of [pos, ...(allyOf(ctx, pos) ? [{ side: pos.side, slot: 1 - pos.slot }] : [])]) {
        const c = ctx.creature(p);
        if (!c) continue;
        healBy(ctx, c, p, Math.floor(c.maxHp / 4));
        if (c.status) { const was = c.status; c.status = null; ctx.ev.push({ t: 'cure', target: p, status: was }); }
      }
      void user;
      return 'done';
    },
  },
  'strength-sap': {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t) return 'fail';
      healBy(ctx, user, pos, Math.floor(t.stats.atk * stageMultiplier(t.boosts.atk)));
      applyBoosts(ctx, t, targets[0], { atk: -1 }, false, { c: user, pos });
      return 'done';
    },
  },
  purify: {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t?.status) return 'fail';
      const was = t.status;
      t.status = null;
      t.toxicTurns = 0;
      ctx.ev.push({ t: 'cure', target: targets[0], status: was });
      healBy(ctx, user, pos, Math.floor(user.maxHp / 2));
      return 'done';
    },
  },
  'psycho-shift': {
    before: ({ ctx, user, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || !user.status || t.status) return 'fail';
      const st = user.status;
      const tox = user.toxicTurns > 0;
      user.status = null;
      user.toxicTurns = 0;
      ctx.ev.push({ t: 'cure', target: pos, status: st });
      tryStatus(ctx, t, targets[0], st, true, tox, true);
      return 'done';
    },
  },
  'venom-drench': { before: ({ ctx, user, pos, targets }) => { for (const tp of targets) { const t = ctx.creature(tp); if (t?.status === 'poison') applyBoosts(ctx, t, tp, { atk: -1, spa: -1, spe: -1 }, false, { c: user, pos }); } return 'done'; } },
  'tar-shot': { before: ({ ctx, user, pos, targets }) => { const t = ctx.creature(targets[0]); if (!t) return 'fail'; t.tarShot = true; applyBoosts(ctx, t, targets[0], { spe: -1 }, false, { c: user, pos }); info(ctx, targets[0], '{p} became easier to ignite!'); return 'done'; } },
  'no-retreat': {
    before: ({ ctx, user, pos }) => {
      if (user.trappedTurns > 0) return 'fail';
      applyBoosts(ctx, user, pos, { atk: 1, def: 1, spa: 1, spd: 1, spe: 1 }, true);
      user.trappedTurns = 99;
      user.trapChip = false;
      user.trappedBy = user.uid;
      return 'done';
    },
  },
  octolock: {
    before: ({ ctx, user, targets }) => {
      const t = ctx.creature(targets[0]);
      if (!t || t.types.includes('Ghost') || t.trappedTurns > 0) return 'fail';
      t.trappedTurns = 99;
      t.trappedBy = user.uid;
      t.trapChip = false;
      ctx.ev.push({ t: 'trapped', pos: targets[0], turns: 99 });
      return 'done';
    },
  },
  acupressure: {
    before: ({ ctx, user, pos }) => {
      const stats = (['atk', 'def', 'spa', 'spd', 'spe'] as const).filter((k) => user.boosts[k] < 6);
      if (!stats.length) return 'fail';
      applyBoosts(ctx, user, pos, { [stats[ctx.rng.int(stats.length)]]: 2 }, true);
      return 'done';
    },
  },
  coaching: { before: ({ ctx, pos }) => { const ally = allyOf(ctx, pos); if (!ally) return 'fail'; applyBoosts(ctx, ally, { side: pos.side, slot: 1 - pos.slot }, { atk: 1, def: 1 }, true); return 'done'; } },
  'aromatic-mist': { before: ({ ctx, pos }) => { const ally = allyOf(ctx, pos); if (!ally) return 'fail'; applyBoosts(ctx, ally, { side: pos.side, slot: 1 - pos.slot }, { spd: 1 }, true); return 'done'; } },
  'gear-up': {
    before: ({ ctx, user, pos }) => {
      applyBoosts(ctx, user, pos, { atk: 1, spa: 1 }, true);
      const ally = allyOf(ctx, pos);
      if (ally) applyBoosts(ctx, ally, { side: pos.side, slot: 1 - pos.slot }, { atk: 1, spa: 1 }, true);
      return 'done';
    },
  },
  'magnetic-flux': {
    before: ({ ctx, user, pos }) => {
      applyBoosts(ctx, user, pos, { def: 1, spd: 1 }, true);
      const ally = allyOf(ctx, pos);
      if (ally) applyBoosts(ctx, ally, { side: pos.side, slot: 1 - pos.slot }, { def: 1, spd: 1 }, true);
      return 'done';
    },
  },
  'flower-shield': { before: ({ ctx }) => { for (const { p, c } of allCreatures(ctx)) if (c.types.includes('Grass')) applyBoosts(ctx, c, p, { def: 1 }, false); return 'done'; } },
  rototiller: { before: ({ ctx }) => { for (const { p, c } of allCreatures(ctx)) if (c.types.includes('Grass') && isGrounded(ctx, c)) applyBoosts(ctx, c, p, { atk: 1, spa: 1 }, false); return 'done'; } },
  defog: {
    before: ({ ctx, pos, targets }) => {
      const t = ctx.creature(targets[0]);
      if (t) applyBoosts(ctx, t, targets[0], { evasion: -1 }, false);
      for (const side of [0, 1] as SideId[]) ctx.s.hazards[side] = { stealthRock: false, spikes: 0, toxicSpikes: 0, stickyWeb: false };
      const foe = ctx.s.conditions[foeOf(pos.side)];
      foe.reflect = foe.lightScreen = foe.auroraVeil = foe.safeguard = foe.mist = 0;
      info(ctx, pos, 'The hazards and barriers were blown away!');
      ctx.s.terrain = null;
      if (ctx.s.weather?.type === 'fog') {
        ctx.s.weather = null;
        ctx.ev.push({ t: 'weather', weather: null, reason: 'end' });
      }
      return 'done';
    },
  },
  'court-change': {
    before: ({ ctx, pos }) => {
      const s = ctx.s;
      const o = foeOf(pos.side);
      [s.hazards[pos.side], s.hazards[o]] = [s.hazards[o], s.hazards[pos.side]];
      [s.conditions[pos.side], s.conditions[o]] = [s.conditions[o], s.conditions[pos.side]];
      info(ctx, pos, '{p} swapped the battle conditions of the two sides!');
      return 'done';
    },
  },
  'healing-wish': {
    before: ({ ctx, user, pos }) => {
      if (switchTargets(ctx.s, pos.side).length === 0) return 'fail';
      ctx.s.healingWish[pos.side] = true;
      hurt(ctx, user, pos, user.hp, 'substitute', true);
      return 'done';
    },
  },
  'lunar-dance': {
    before: ({ ctx, user, pos }) => {
      if (switchTargets(ctx.s, pos.side).length === 0) return 'fail';
      ctx.s.healingWish[pos.side] = true;
      hurt(ctx, user, pos, user.hp, 'substitute', true);
      return 'done';
    },
  },
  bide: {
    before: ({ ctx, user, pos }) => {
      if (user.bideTurns === 0) {
        user.bideTurns = 2;
        user.bideDamage = 0;
        user.rampageMoveId = 'bide';
        user.rampageTurns = 3;
        info(ctx, pos, '{p} is storing energy!');
        return 'done';
      }
      user.bideTurns--;
      if (user.bideTurns > 0) { info(ctx, pos, '{p} is storing energy!'); return 'done'; }
      user.rampageMoveId = null;
      user.rampageTurns = 0;
      const stored = user.bideDamage;
      user.bideDamage = 0;
      const tp = user.lastHitBy && ctx.creature(user.lastHitBy) ? user.lastHitBy : ctx.activePositions().find((p2) => p2.side !== pos.side);
      const t = tp ? ctx.creature(tp) : null;
      if (!t || !tp || stored <= 0) return 'fail';
      info(ctx, pos, '{p} unleashed energy!');
      hurt(ctx, t, tp, Math.min(t.hp, stored * 2), 'bide', true);
      return 'done';
    },
  },
  'focus-punch': {
    before: ({ ctx, user, pos }) => {
      if (user.receivedPhysical + user.receivedSpecial > 0) { info(ctx, pos, '{p} lost its focus and couldn\'t move!'); return 'done'; }
      return undefined;
    },
  },
  embargo: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.embargo > 0) return 'fail'; t.embargo = 5; info(ctx, targets[0], '{p} can no longer use items!'); return 'done'; } },
  'heal-block': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); if (!t || t.healBlock > 0) return 'fail'; t.healBlock = 5; info(ctx, targets[0], '{p} was prevented from healing!'); return 'done'; } },
  'fillet-away': {
    before: ({ ctx, user, pos }) => {
      if (user.hp * 2 <= user.maxHp) return 'fail';
      hurt(ctx, user, pos, Math.floor(user.maxHp / 2), 'substitute', true);
      applyBoosts(ctx, user, pos, { atk: 2, spa: 2, spe: 2 }, true);
      return 'done';
    },
  },
  'tidy-up': {
    before: ({ ctx, user, pos }) => {
      for (const side of [0, 1] as SideId[]) ctx.s.hazards[side] = { stealthRock: false, spikes: 0, toxicSpikes: 0, stickyWeb: false };
      for (const { c } of allCreatures(ctx)) c.substitute = 0;
      applyBoosts(ctx, user, pos, { atk: 1, spe: 1 }, true);
      return 'done';
    },
  },
  'dream-eater': { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); return t && t.status === 'sleep' ? undefined : 'fail'; } },
  poltergeist: { before: ({ ctx, targets }) => { const t = ctx.creature(targets[0]); return t?.item ? undefined : 'fail'; } },
  'break-screens': {
    before: ({ ctx, targets }) => {
      const c = ctx.s.conditions[targets[0]?.side ?? 0];
      if (targets[0] && (c.reflect || c.lightScreen || c.auroraVeil)) {
        c.reflect = c.lightScreen = c.auroraVeil = 0;
        info(ctx, targets[0], 'The barriers shattered!');
      }
      return undefined;
    },
  },
  'lose-fire': { after: ({ user, ctx, pos }) => { if (!user.fainted && user.types.includes('Fire')) { user.types = user.types.filter((t) => t !== 'Fire'); if (!user.types.length) user.types = ['Normal']; info(ctx, pos, '{p} burned itself out!'); } } },
  'lose-electric': { after: ({ user, ctx, pos }) => { if (!user.fainted && user.types.includes('Electric')) { user.types = user.types.filter((t) => t !== 'Electric'); if (!user.types.length) user.types = ['Normal']; info(ctx, pos, '{p} used up its electricity!'); } } },
  thief: {
    after: ({ ctx, user, targets, total }) => {
      const t = ctx.creature(targets[0]);
      if (!t || total <= 0 || user.item || !t.item || t.ability === 'sticky-hold' || user.fainted) return;
      user.item = t.item;
      t.item = null;
      user.revealed.item = true;
      t.revealed.item = true;
      info(ctx, targets[0], '{p}\'s item was stolen!');
    },
  },
  'future-sight': {
    before: ({ ctx, user, pos, targets, move }) => {
      const tp = targets[0];
      if (!tp || ctx.s.futureHits.some((f) => f.side === tp.side && f.slot === tp.slot)) return 'fail';
      ctx.s.futureHits.push({ side: tp.side, slot: tp.slot, turns: 3, attackerUid: user.uid, moveId: move.id, attackerSide: pos.side });
      info(ctx, pos, `{p} foresaw an attack!`);
      return 'done';
    },
  },
};

function runSpecial(ctx: Ctx, phase: 'before' | 'after', pos: Pos, user: BattleCreature, targets: Pos[], move: MoveData, extra: { choice?: Extract<SlotChoice, { type: 'move' }>; foeChoice?: SideChoice; total?: number } = {}): SpecialResult {
  const h = move.special ? SPECIALS[move.special] : undefined;
  if (!h) return undefined;
  const args = { ctx, pos, user, targets, move, choice: extra.choice ?? { type: 'move' as const, move: 0 }, foeChoice: extra.foeChoice };
  if (phase === 'before') return h.before?.(args);
  h.after?.({ ...args, total: extra.total ?? 0 });
  return undefined;
}

/** End-of-turn countdowns for volatile conditions and field effects. */
function tickCounters(ctx: Ctx) {
  const s = ctx.s;
  for (const sd of s.sides) {
    for (const c of sd.team) {
      if (c.fainted) continue;
      c.flinched = false;
      if (c.tauntedTurns > 0) c.tauntedTurns--;
      if (c.encoreTurns > 0 && --c.encoreTurns === 0) c.encoreMoveId = null;
      if (c.disableTurns > 0 && --c.disableTurns === 0) c.disableMoveId = null;
      if (c.embargo > 0) c.embargo--;
      if (c.healBlock > 0) c.healBlock--;
      if (c.magnetRise > 0) c.magnetRise--;
      if (c.telekinesis > 0) c.telekinesis--;
      if (c.lockOnUid && --c.abilityCounter <= 0) c.lockOnUid = null;
    }
    for (const idx of sd.active) if (idx !== null && !sd.team[idx].fainted) sd.team[idx].turnsOnField++;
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
        // Overcoat only blocks the sandstorm (Duststorm) part of the weather in the real games.
        if (!c || c.types.some((t) => immune.includes(t)) || ctx.item(c)?.effect.kind === 'weatherGoggles'
          || (c.ability === 'ice-body' && w === 'frostfall') || (c.ability === 'overcoat' && w === 'duststorm')
          || c.ability === 'magic-guard') continue;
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
      } else if (c.toxicTurns > 0) {
        hurt(ctx, c, pos, Math.max(1, Math.floor((c.maxHp * c.toxicTurns) / 16)), 'poison');
        c.toxicTurns = Math.min(15, c.toxicTurns + 1);
      } else hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'poison');
    }
    // Weather healers (Rain Dish, Ice Body).
    const weatherHeal: Record<string, WeatherName> = { 'rain-dish': 'downpour', 'ice-body': 'frostfall', 'fog-walker': 'fog' };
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
      ctx.ev.push({ t: 'ability', pos, ability: 'solar-power', name: ABILITY_NAME('solar-power') });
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
      ctx.ev.push({ t: 'ability', pos, ability: 'dry-skin', name: ABILITY_NAME('dry-skin') });
      hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 8)), 'weather');
    }
    // Harvest: 50% chance in a Heatwave to restore a berry it has eaten.
    if (c.ability === 'harvest' && s.weather?.type === 'heatwave' && !c.item && c.lastItem
      && ctx.dex.items[c.lastItem]?.category === 'berries' && roll(ctx, 1, 2, ctx.opts.forceSecondary)) {
      c.item = c.lastItem;
      c.lastItem = null;
      c.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: 'harvest', name: 'Harvest' });
      ctx.ev.push({ t: 'item', pos, item: c.item, name: ctx.dex.items[c.item]!.name, effect: 'herb' });
    }
    // Moody: one stat rises by two stages, a different one falls by one.
    if (c.ability === 'moody' && !c.fainted) {
      const upPool = BOOST_STATS.filter((st) => c.boosts[st] < 6);
      const up = upPool.length ? upPool[ctx.rng.int(upPool.length)]! : null;
      const downPool = BOOST_STATS.filter((st) => st !== up && c.boosts[st] > -6);
      if (upPool.length || downPool.length) {
        c.revealed.ability = true;
        ctx.ev.push({ t: 'ability', pos, ability: 'moody', name: 'Moody' });
      }
      if (up) applyBoosts(ctx, c, pos, { [up]: 2 } as Partial<Boosts>, true);
      if (downPool.length) applyBoosts(ctx, c, pos, { [downPool[ctx.rng.int(downPool.length)]!]: -1 } as Partial<Boosts>, true);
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
        ctx.ev.push({ t: 'ability', pos: src!, ability: 'bad-dreams', name: 'Bad Dreams' });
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
    if (item?.effect.kind === 'selfStatus' && !c.status) tryStatus(ctx, c, pos, item.effect.status, false, item.id === 'toxic-orb');
    if (ctx.ended) return;
  }
  endOfTurnConditions(ctx);
  if (!ctx.ended) payDueDebts(ctx);
}

/** Volatile conditions and field effects that act at the end of the turn. */
function endOfTurnConditions(ctx: Ctx) {
  const s = ctx.s;
  const heal = (c: BattleCreature, pos: Pos, amount: number, source: 'item' | 'move' = 'item') => {
    if (c.healBlock > 0) return;
    const a = Math.min(c.maxHp - c.hp, amount);
    if (a <= 0) return;
    c.hp += a;
    ctx.ev.push({ t: 'heal', target: pos, amount: a, hp: c.hp, maxHp: c.maxHp, source });
  };
  // Wish and Future Sight resolve first.
  for (const w of s.wishes) {
    if (--w.turns > 0) continue;
    const c = ctx.creature({ side: w.side, slot: w.slot });
    if (c) {
      ctx.ev.push({ t: 'info', pos: { side: w.side, slot: w.slot }, msg: "{p}'s wish came true!" });
      heal(c, { side: w.side, slot: w.slot }, w.amount, 'move');
    }
  }
  s.wishes = s.wishes.filter((w) => w.turns > 0);
  for (const f of s.futureHits) {
    if (--f.turns > 0) continue;
    const target = ctx.creature({ side: f.side, slot: f.slot });
    const attacker = s.sides[f.attackerSide].team.find((c) => c.uid === f.attackerUid);
    const mv = ctx.dex.moves[f.moveId];
    if (target && attacker && mv) {
      const eff = moveEffectiveness(ctx, mv, mv.type, target, attacker);
      const r = calcDamage({
        attacker: { ...attacker, item: null, types: effTypes(attacker) }, defender: { ...target, item: null, types: effTypes(target) },
        move: mv, crit: false, roll: ctx.opts.forceRoll ?? ctx.rng.range(85, 100), spread: false, weather: s.weather?.type ?? null, effectiveness: eff,
        trace: ctx.opts.traceDamage === true,
      });
      if (r.trace) {
        r.trace.attacker = attacker.name;
        r.trace.defender = target.name;
      }
      ctx.ev.push({ t: 'info', pos: { side: f.side, slot: f.slot }, msg: `{p} took the ${mv.name} attack!` });
      if (eff > 0) {
        const hpBefore = target.hp;
        const tpos = { side: f.side, slot: f.slot };
        if (!hurt(ctx, target, tpos, Math.min(target.hp, r.damage), 'futureSight', true, r.trace) && target.ability === 'kintsugi') kintsugi(ctx, target, tpos, hpBefore, mv.category);
      }
      else ctx.ev.push({ t: 'immune', target: { side: f.side, slot: f.slot } });
      if (ctx.ended) return;
    }
  }
  s.futureHits = s.futureHits.filter((f) => f.turns > 0);
  if (!resolveEchoes(ctx) || !resolveOaths(ctx) || !resolveTethers(ctx)) return;

  for (const pos of ctx.bySpeed()) {
    const c = ctx.creature(pos);
    if (!c) continue;
    const guard = c.ability === 'magic-guard';
    // Grassy Terrain, Ingrain and Aqua Ring heal.
    if (s.terrain?.type === 'grassy' && isGrounded(ctx, c)) heal(c, pos, Math.floor(c.maxHp / 16));
    if (c.ingrain) heal(c, pos, Math.floor(c.maxHp / 16));
    if (c.aquaRing) heal(c, pos, Math.floor(c.maxHp / 16));
    // Leech Seed: drains 1/8 and heals the seeder.
    if (c.seeded && !guard) {
      const seeder = s.sides.flatMap((sd) => sd.team).find((x) => x.uid === c.seededBy);
      const seederPos = seeder ? ctx.posOf(seeder) : null;
      if (!seeder || seeder.fainted || !seederPos) {
        c.seeded = false;
        c.seededBy = null;
      } else {
        const amount = Math.max(1, Math.floor(c.maxHp / 8));
        const lost = Math.min(c.hp, amount);
        if (hurt(ctx, c, pos, amount, 'leechSeed')) { if (ctx.ended) return; continue; }
        if (seeder.ability === 'liquid-ooze' || c.ability === 'liquid-ooze') hurt(ctx, seeder, seederPos, lost, 'poison');
        else heal(seeder, seederPos, lost);
      }
    }
    // Trapping moves: chip damage, and the hold ends when the trapper leaves the field.
    if (c.trappedTurns > 0) {
      const trapper = s.sides.flatMap((sd) => sd.team).find((x) => x.uid === c.trappedBy);
      if (c.trapChip && trapper && !trapper.fainted && ctx.posOf(trapper)) {
        const band = trapper.item === 'binding-band' ? 6 : 8;
        if (!guard && hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / band)), 'trap')) { if (ctx.ended) return; continue; }
      }
      c.trappedTurns--;
      if (c.trappedTurns <= 0 || (c.trapChip && (!trapper || trapper.fainted || !ctx.posOf(trapper)))) {
        c.trappedTurns = 0;
        c.trappedBy = null;
        ctx.ev.push({ t: 'info', pos, msg: '{p} was freed!' });
      }
    }
    if (c.nightmare) {
      if (c.status === 'sleep') { if (!guard && hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 4)), 'nightmare')) { if (ctx.ended) return; continue; } }
      else c.nightmare = false;
    }
    if (c.cursed && !guard && hurt(ctx, c, pos, Math.max(1, Math.floor(c.maxHp / 4)), 'curse')) { if (ctx.ended) return; continue; }
    // Yawn: falls asleep at the end of the next turn.
    if (c.yawn > 0 && --c.yawn === 0) tryStatus(ctx, c, pos, 'sleep', false, false, true);
    // Perish Song countdown.
    if (c.perishCount > 0) {
      c.perishCount--;
      ctx.ev.push({ t: 'perish', pos, count: c.perishCount });
      if (c.perishCount === 0) { hurt(ctx, c, pos, c.hp, 'perish', true); if (ctx.ended) return; }
    }
  }

  // Field effects wear off.
  for (const side of [0, 1] as SideId[]) {
    for (const k of Object.keys(s.conditions[side]) as SideCondition[]) {
      if (s.conditions[side][k] > 0 && --s.conditions[side][k] === 0) ctx.ev.push({ t: 'field', effect: k, side, on: false });
    }
  }
  if (s.terrain && --s.terrain.turns <= 0) {
    ctx.ev.push({ t: 'field', effect: `${s.terrain.type}Terrain`, on: false });
    s.terrain = null;
  }
  for (const k of Object.keys(s.rooms) as (keyof typeof s.rooms)[]) {
    if (s.rooms[k] > 0 && --s.rooms[k] === 0) ctx.ev.push({ t: 'field', effect: k, on: false });
  }
  for (const k of ['mudSport', 'waterSport'] as const) {
    if (s.sports[k] > 0 && --s.sports[k] === 0) ctx.ev.push({ t: 'field', effect: k, on: false });
  }
}

// ---------------------------------------------------------------------------
// Arena Originals (data/custom.ts): Relay, Echo, Oath, Tether and Good Hands. Everything here keys
// on move flags / ability ids that only exist in the extended dex, and on optional state that is
// only created by them, so ordinary battles never touch it.

/** An ally arrived through a pivot move: Good Hands and Relay. */
function onPivotEntry(ctx: Ctx, pos: Pos, out: BattleCreature) {
  const c = ctx.creature(pos);
  if (!c || ctx.ended) return;
  // The replacement enters during turn N (the pivot pause); its first turn to act is N+1.
  if (c.moves.some((m) => ctx.dex.moves[m.id]?.relay)) c.relayTurn = ctx.s.turn + 1;
  if (out.ability === 'good-hands') {
    out.revealed.ability = true;
    // Not an `ability` event: the holder has left, and that event would credit the newcomer.
    info(ctx, pos, `${out.name}'s Good Hands set up {p}!`);
    applyBoosts(ctx, c, pos, { spe: 1 }, true);
  }
}

const creatureByUid = (s: BattleState, uid: string) => s.sides.flatMap((sd) => sd.team).find((c) => c.uid === uid);
const moveName = (ctx: Ctx, id: string) => ctx.dex.moves[id]?.name ?? id;

function breakOaths(ctx: Ctx, uid: string) {
  const s = ctx.s;
  for (const o of s.oaths ?? []) {
    if (o.uid === uid) ctx.ev.push({ t: 'info', msg: `${creatureByUid(s, uid)?.name ?? 'The creature'}'s oath (${moveName(ctx, o.moveId)}) was broken.` });
  }
  if (s.oaths) s.oaths = s.oaths.filter((o) => o.uid !== uid);
}

/** Drops every tether matching the predicate, announcing each one. */
function snapTethers(ctx: Ctx, pred: (t: NonNullable<BattleState['tethers']>[number]) => boolean) {
  const s = ctx.s;
  for (const t of s.tethers ?? []) if (pred(t)) ctx.ev.push({ t: 'info', msg: `The ${moveName(ctx, t.moveId)} tether snapped!` });
  if (s.tethers) s.tethers = s.tethers.filter((t) => !pred(t));
}

/** A creature was replaced in its slot (switch, pivot, drag-out or faint replacement). */
function onLeaveField(ctx: Ctx, out: BattleCreature, incoming: BattleCreature) {
  if (out.uid === incoming.uid) return;
  breakOaths(ctx, out.uid);
  snapTethers(ctx, (t) => t.uid === out.uid || (t.targetUid === out.uid && !t.knot));
  for (const t of ctx.s.tethers ?? []) {
    if (t.targetUid !== out.uid) continue;
    t.targetUid = incoming.uid;
    ctx.ev.push({ t: 'info', msg: `The ${moveName(ctx, t.moveId)} tether caught ${incoming.name}!` });
  }
}

/** A creature fainted: its oath and its own links end; links on it survive only for Knotmaker. */
function onCreatureGone(ctx: Ctx, c: BattleCreature) {
  breakOaths(ctx, c.uid);
  snapTethers(ctx, (t) => t.uid === c.uid || (t.targetUid === c.uid && !t.knot));
}

function queueEchoes(ctx: Ctx, pos: Pos, user: BattleCreature, move: MoveData, targets: Pos[]) {
  const resonant = user.ability === 'resonance';
  for (const tpos of targets) {
    (ctx.s.echoes ??= []).push({
      side: tpos.side, slot: tpos.slot, attackerUid: user.uid, moveId: move.id, turn: ctx.s.turn + 1,
      fraction: resonant ? RESONANCE_FRACTION : ECHO_FRACTION,
    });
    if (resonant) {
      user.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: 'resonance', name: ABILITY_NAME('resonance') });
    }
    ctx.ev.push({ t: 'info', msg: `The ${move.name} is still echoing...` });
  }
}

function declareOath(ctx: Ctx, pos: Pos, user: BattleCreature, move: MoveData, target: Pos) {
  const s = ctx.s;
  if (s.oaths?.some((o) => o.side === pos.side)) {
    info(ctx, pos, '{p}\'s side already has an oath pending!');
    ctx.ev.push({ t: 'fail', pos });
    return;
  }
  // Seeded and hidden: `due` never leaves the engine state.
  (s.oaths ??= []).push({ side: pos.side, uid: user.uid, moveId: move.id, slot: target.slot, due: s.turn + 1 + ctx.rng.int(2) });
  info(ctx, pos, `{p} swore an oath: ${move.name} will strike in a turn or two!`);
  if (move.oathCost) hurt(ctx, user, pos, Math.max(1, Math.floor(user.maxHp * move.oathCost)), 'recoil');
}

/** A delayed hit (Echo / Oath) computed now, against whoever stands at `tpos`. No crit, never misses. */
function lingeringHit(ctx: Ctx, attacker: BattleCreature, tpos: Pos, move: MoveData, multiplier: number, source: 'echo' | 'oath') {
  const target = ctx.creature(tpos);
  if (!target) return;
  const eff = moveEffectiveness(ctx, move, move.type, target, attacker);
  const immune = eff === 0
    || (target.ability === 'soundproof' && hasFlag(move, 'sound'))
    || (target.ability === 'wonder-guard' && eff <= 1)
    || (move.type === 'Fire' && (target.ability === 'flash-fire' || target.ability === 'well-baked-body'));
  if (immune) {
    ctx.ev.push({ t: 'immune', target: tpos });
    return;
  }
  const field = fieldMultiplier(ctx, attacker, target, tpos, move, move.type, false);
  const r = calcDamage({
    attacker: { ...attacker, item: ctx.item(attacker), types: effTypes(attacker) },
    defender: { ...target, item: ctx.item(target), types: effTypes(target) },
    move, crit: false, roll: ctx.opts.forceRoll ?? ctx.rng.range(85, 100), spread: false,
    weather: ctx.s.weather?.type ?? null, multiplier: field.m * multiplier, effectiveness: eff, wonderRoom: ctx.s.rooms.wonderRoom > 0,
  });
  let dmg = Math.max(1, r.damage);
  // A full-strength oath strike respects Sturdy and Focus Sash; an echo is a plain lingering hit.
  if (source === 'oath' && target.hp === target.maxHp && dmg >= target.hp) {
    if (target.ability === 'sturdy') {
      dmg = target.hp - 1;
      target.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos: tpos, ability: 'sturdy', name: 'Sturdy' });
    } else if (ctx.item(target)?.effect.kind === 'focusSurvive') {
      dmg = target.hp - 1;
      consumeItem(ctx, target, tpos, 'survive');
    }
  }
  dmg = Math.min(dmg, target.hp);
  const hpBefore = target.hp;
  target.hp -= dmg;
  ctx.ev.push({ t: 'damage', target: tpos, amount: dmg, hp: target.hp, maxHp: target.maxHp, source, effectiveness: eff });
  if (!checkFaint(ctx, target, tpos)) {
    if (target.ability === 'kintsugi') kintsugi(ctx, target, tpos, hpBefore, move.category);
    pinchCheck(ctx, target, tpos);
  }
}

/** Echoes due this turn. Returns false when the battle ended. */
function resolveEchoes(ctx: Ctx): boolean {
  const s = ctx.s;
  if (!s.echoes) return true;
  const due = s.echoes.filter((e) => e.turn <= s.turn);
  s.echoes = s.echoes.filter((e) => e.turn > s.turn);
  for (const e of due) {
    const attacker = creatureByUid(s, e.attackerUid);
    const mv = ctx.dex.moves[e.moveId];
    const tpos = { side: e.side, slot: e.slot };
    if (!attacker || !mv || !ctx.creature(tpos)) continue;
    ctx.ev.push({ t: 'info', pos: tpos, msg: `The echo of ${mv.name} reached {p}!` });
    lingeringHit(ctx, attacker, tpos, mv, e.fraction, 'echo');
    if (ctx.ended) return false;
  }
  return true;
}

/** Oaths due this turn. Returns false when the battle ended. */
function resolveOaths(ctx: Ctx): boolean {
  const s = ctx.s;
  if (!s.oaths) return true;
  const due = s.oaths.filter((o) => o.due <= s.turn);
  s.oaths = s.oaths.filter((o) => o.due > s.turn);
  for (const o of due) {
    const attacker = creatureByUid(s, o.uid);
    const pos = attacker ? ctx.posOf(attacker) : null;
    const mv = ctx.dex.moves[o.moveId];
    if (!attacker || attacker.fainted || !pos || !mv) continue;
    // The declared slot, or the other foe when that slot is empty (Doubles).
    let tpos: Pos = { side: foeOf(o.side), slot: o.slot };
    if (!ctx.creature(tpos)) tpos = { side: tpos.side, slot: 1 - o.slot };
    info(ctx, pos, `{p} keeps its oath: ${mv.name}!`);
    if (tpos.slot >= s.activeCount || !ctx.creature(tpos)) {
      ctx.ev.push({ t: 'fail', pos, reason: 'no target' });
      continue;
    }
    if (protectingCreature(ctx, attacker, ctx.creature(tpos)!, tpos, mv)) {
      ctx.ev.push({ t: 'protected', target: tpos });
      continue;
    }
    const trueWord = attacker.ability === 'true-to-word';
    if (trueWord) {
      attacker.revealed.ability = true;
      ctx.ev.push({ t: 'ability', pos, ability: 'true-to-word', name: ABILITY_NAME('true-to-word') });
    }
    lingeringHit(ctx, attacker, tpos, mv, trueWord ? TRUE_TO_WORD_MULTIPLIER : 1, 'oath');
    if (ctx.ended) return false;
  }
  return true;
}

function attachTether(ctx: Ctx, pos: Pos, user: BattleCreature, tpos: Pos, targetUid: string, move: MoveData) {
  const s = ctx.s;
  const knot = user.ability === 'knotmaker';
  // A foe knocked out by the linking hit can only be followed by a Knotmaker.
  if (tpos.side === pos.side || (creatureByUid(s, targetUid)?.fainted && !knot)) return;
  // One link per user and per target: a new one replaces the old.
  s.tethers = (s.tethers ?? []).filter((t) => t.uid !== user.uid && t.targetUid !== targetUid);
  s.tethers.push({ uid: user.uid, targetUid, kind: move.tether!, moveId: move.id, turns: knot ? KNOTMAKER_TURNS : TETHER_TURNS, knot });
  if (knot) {
    user.revealed.ability = true;
    ctx.ev.push({ t: 'ability', pos, ability: 'knotmaker', name: ABILITY_NAME('knotmaker') });
  }
  ctx.ev.push({ t: 'info', pos, msg: `{p} linked its foe with ${move.name}!` });
}

/** One end-of-turn tick of every link. Returns false when the battle ended. */
function resolveTethers(ctx: Ctx): boolean {
  const s = ctx.s;
  for (const t of [...(s.tethers ?? [])]) {
    if (!s.tethers!.includes(t)) continue; // snapped by an earlier tick's faint
    const user = creatureByUid(s, t.uid);
    const target = creatureByUid(s, t.targetUid);
    const pos = user ? ctx.posOf(user) : null;
    const tpos = target ? ctx.posOf(target) : null;
    t.turns--;
    if (user && pos && !user.fainted && target && tpos && !target.fainted) {
      if (t.kind === 'snare') applyBoosts(ctx, target, tpos, { spe: -1 }, false, { c: user, pos });
      else if (target.ability !== 'magic-guard') {
        const amount = Math.max(1, Math.floor(target.maxHp * TETHER_CHIP));
        const lost = Math.min(target.hp, amount);
        hurt(ctx, target, tpos, amount, 'tether');
        if (ctx.ended) return false;
        if (t.kind === 'livewire') hurt(ctx, user, pos, Math.max(1, Math.floor(lost / 2)), 'tether');
        else if (target.ability === 'liquid-ooze') hurt(ctx, user, pos, lost, 'poison');
        else if (user.healBlock <= 0) {
          const healed = Math.min(user.maxHp - user.hp, lost);
          if (healed > 0) {
            user.hp += healed;
            ctx.ev.push({ t: 'heal', target: pos, amount: healed, hp: user.hp, maxHp: user.maxHp, source: 'drain' });
          }
        }
        if (ctx.ended) return false;
      }
    }
    if (t.turns <= 0 && s.tethers!.includes(t)) {
      s.tethers = s.tethers!.filter((x) => x !== t);
      ctx.ev.push({ t: 'info', msg: `The ${moveName(ctx, t.moveId)} tether wore off.` });
    }
  }
  return true;
}
