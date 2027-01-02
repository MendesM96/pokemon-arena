import { stageMultiplier } from './stats';
import { typeEffectiveness } from './typechart';
import { NIGHTFOG_BOOST, NIGHTFOG_DEFENSE, NIGHTFOG_WEAKEN } from './data/nightfog';
import type { ItemData, MoveData, MoveFlag, StatName, TypeName, WeatherName } from './types';

/** True when the move carries a move flag (see tools/make-move-flags.ts). */
export function hasFlag(move: MoveData, flag: MoveFlag): boolean {
  return !!move.flags?.includes(flag);
}

/** True when the attacker's hit actually makes contact (Long Reach and Punching Glove remove it). */
export function makesContact(user: { ability?: string; item?: ItemData | null }, move: MoveData): boolean {
  if (!hasFlag(move, 'contact') || user.ability === 'long-reach') return false;
  if (user.ability === 'klutz') return true; // Klutz ignores held items, so Punching Glove cannot remove the contact
  const eff = user.item?.effect;
  return !(eff?.kind === 'flagBoost' && eff.noContact && hasFlag(move, eff.flag));
}

/**
 * True when the move carries an additional effect on its target: a status or stat-stage chance, or a
 * flinch/confusion chance. This is Sheer Force's criterion — such moves deal 1.3x damage in exchange
 * for skipping the effects (Bulbapedia "Sheer Force (Ability)": causing the target to flinch and
 * inflicting volatile status both count). Lives here so the damage formula and the engine's effect
 * suppression agree on exactly which moves are boosted.
 */
export function hasExtraEffect(move: MoveData): boolean {
  return !!(move.status || move.boosts || move.flinchChance || move.confuseChance);
}
/** Critical hit odds by stage: 1/24, 1/8, 1/2, always. Returns [num, den]. */
export function critOdds(stage: number): [number, number] {
  if (stage <= 0) return [1, 24];
  if (stage === 1) return [1, 8];
  if (stage === 2) return [1, 2];
  return [1, 1];
}

export const CRIT_MULTIPLIER = 1.5;
export const SPREAD_MULTIPLIER = 0.75;
export const STAB_MULTIPLIER = 1.5;

// ---------- Damage trace (admin debugging: how a hit's damage was computed) ----------
// PURE and ADDITIVE: tracing only records the values the pipeline already computes. Every
// recorded step is produced by the same expressions the result uses (see `mul`/`rec` below),
// so a traced call and an untraced call return identical numbers (asserted by the tests).
// The trace is hidden information (exact stats/rolls) — the server strips it from every
// stream sent to non-admin users (see shared/src/admin.ts and server/src/session.ts).

/** What a trace step modifies. The order of steps follows the engine's own pipeline order. */
export type DamageTraceKind =
  /** Move base power: the engine's move-power rules and power scaling (items/abilities). */
  | 'basePower'
  /** The attacking stat (base → stat stages → ability → item). */
  | 'attack'
  /** The defending stat (base → stat stages → weather → ability → item). */
  | 'defense'
  /** The level/A/D base damage formula. */
  | 'formula'
  /** Field multipliers: spread in doubles, screens/terrain/auras. */
  | 'field'
  | 'weather'
  | 'crit'
  | 'roll'
  | 'stab'
  | 'type'
  /** Status conditions on the damage itself (burn halving). */
  | 'status'
  | 'item'
  /** A fired ability (attacker or defender) modified the damage. */
  | 'ability'
  /** A fixed-damage rule overrode the computed amount. */
  | 'rule'
  /** Post-formula survival mechanics (endure/focus/sturdy clamp, HP cap). */
  | 'survive'
  | 'cap'
  /** Self-damage paths (confusion self-hit, recoil, Struggle). */
  | 'recoil'
  /** The final (dealt) amount. */
  | 'final';

export interface DamageTraceStep {
  kind: DamageTraceKind;
  label: string;
  /** Value before the step (for basePower steps: the previous power). */
  from: number;
  /** Value after the step. */
  to: number;
  multiplier?: number;
  detail?: string;
}

/** One damaging hit's full computation. `attacker`/`defender` are display names the engine fills
 *  in (damage.ts only sees stats). `total` is the final amount the trace's event deals. */
export interface DamageTrace {
  move: string;
  attacker: string;
  defender: string;
  steps: DamageTraceStep[];
  total: number;
}

export interface DamageCombatant {
  level: number;
  types: readonly TypeName[];
  stats: Record<StatName, number>;
  boosts: { atk: number; def: number; spa: number; spd: number };
  status: string | null;
  item: ItemData | null;
  /** Chosen ability id ('' = none); a few abilities modify damage. */
  ability?: string;
  /** Supreme Overlord's entry snapshot (fainted-ally tally at the holder's last entry; see
   *  the engine's onEntry). Undefined = no snapshot / 0 boost. */
  overlordStacks?: number;
  /** Gender (officially public): Rivalry reads both sides' genders. */
  gender?: 'M' | 'F';
  /** Current and maximum HP — needed by the Blaze/Overgrow/Torrent/Swarm pinch abilities. */
  hp?: number;
  maxHp?: number;
}

export interface DamageInput {
  attacker: DamageCombatant;
  defender: DamageCombatant;
  move: MoveData;
  crit: boolean;
  /** Integer 85..100. */
  roll: number;
  spread: boolean;
  weather: WeatherName | null;
  /** Extra damage multiplier applied at the end (screens, terrain). */
  multiplier?: number;
  /** Precomputed type effectiveness (Foresight, Gravity, Tar Shot...). */
  effectiveness?: number;
  /** Wonder Room: Defense and Sp. Defense are swapped. */
  wonderRoom?: boolean;
  /** Admin tracing: record a structured `DamageTrace` of this hit. Purely additive. */
  trace?: boolean;
}

export interface DamageResult {
  damage: number;
  effectiveness: number;
  stab: boolean;
  /** Ability ids that ACTUALLY modified this hit's damage, per side — at most one per side,
   *  because a creature has exactly one ability. The engine announces each one with a public
   *  `{t:'ability'}` event (deduped per activation streak there), so every damage-modifier
   *  activation that fires and matters shows its toast. Condition-gated: an ability whose
   *  condition was not met (e.g. Technician on a 90 BP move) is never reported. */
  fired: { attacker?: string; defender?: string };
  /** Present only when `input.trace` was set. */
  trace?: DamageTrace;
}

/** 'sharpness' → 'Sharpness' for trace labels. */
const pretty = (id: string): string => id.replace(/(^|-)([a-z])/g, (_, s, c) => (s ? ' ' : '') + c.toUpperCase());

export function isStab(move: MoveData, types: readonly TypeName[]): boolean {
  return !move.typeless && types.includes(move.type);
}

/**
 * base = floor(floor((floor(2*level/5)+2) * power * A / D) / 50) + 2,
 * then spread, weather, critical, random, STAB, type, burn and item modifiers (floored after each).
 */
export function calcDamage(input: DamageInput): DamageResult {
  const { attacker, defender, move, crit, roll, spread, weather } = input;
  const fired: DamageResult['fired'] = {};
  const wantTrace = input.trace === true;
  const steps: DamageTraceStep[] = [];
  /** Records a step verbatim and returns `to`. No-op when tracing is off — `mul` still runs
   *  the exact same `Math.floor(v * m)` the untraced pipeline used, so numbers never differ. */
  const rec = (kind: DamageTraceKind, label: string, from: number, to: number, multiplier?: number, detail?: string): number => {
    if (wantTrace) steps.push(multiplier === undefined ? { kind, label, from, to, ...(detail !== undefined ? { detail } : {}) } : { kind, label, from, to, multiplier, ...(detail !== undefined ? { detail } : {}) });
    return to;
  };
  /** The one helper used for multiplicative steps: it returns EXACTLY `Math.floor(v * m)` — the
   *  same expression the untraced code runs — so tracing can never change a computed number. */
  const mul = (kind: DamageTraceKind, label: string, v: number, m: number, detail?: string): number =>
    rec(kind, label, v, Math.floor(v * m), m, detail);
  const physical = move.category === 'physical';
  const atkStat = move.usesDefense ? 'def' : physical ? 'atk' : 'spa';
  let defStat: 'def' | 'spd' = move.hitsPhysicalDefense ? 'def' : physical ? 'def' : 'spd';
  if (input.wonderRoom) defStat = defStat === 'def' ? 'spd' : 'def';

  let atkStage = move.ignoreStages ? 0 : attacker.boosts[atkStat];
  let defStage = move.ignoreStages ? 0 : defender.boosts[defStat];
  if (crit) {
    // Crits ignore the attacker's lowered attack and the defender's raised defense.
    atkStage = Math.max(0, atkStage);
    defStage = Math.min(0, defStage);
  }
  // Unaware: both sides of the matchup ignore the other creature's offensive/defensive stat changes.
  if (defender.ability === 'unaware' && atkStage !== 0) {
    atkStage = 0;
    fired.defender = 'unaware';
  }
  if (attacker.ability === 'unaware' && defStage !== 0) {
    defStage = 0;
    fired.attacker = 'unaware';
  }
  // Simple: the holder's own stat stages count twice.
  if (attacker.ability === 'simple' && (atkStat === 'atk' || atkStat === 'spa') && atkStage !== 0) {
    fired.attacker = 'simple';
    atkStage = Math.max(-6, Math.min(6, atkStage * 2));
  }
  if (defender.ability === 'simple' && (defStat === 'def' || defStat === 'spd') && defStage !== 0) {
    fired.defender = 'simple';
    defStage = Math.max(-6, Math.min(6, defStage * 2));
  }

  const statLabel = (stat: StatName): string => (stat === 'atk' ? 'Attack' : stat === 'spa' ? 'Sp. Atk' : stat === 'def' ? 'Defense' : 'Sp. Def');
  const atkStageMult = stageMultiplier(atkStage);
  let A = mul('attack', statLabel(atkStat), attacker.stats[atkStat], atkStageMult,
    wantTrace ? `base ${attacker.stats[atkStat]} · stat stage ${atkStage > 0 ? '+' : ''}${atkStage}${crit ? ' (crit keeps only positive attacker / negative defender stages)' : ''}` : undefined);
  // Huge Power / Pure Power double the final Attack stat.
  if (atkStat === 'atk' && (attacker.ability === 'huge-power' || attacker.ability === 'pure-power')) {
    fired.attacker = attacker.ability;
    A = mul('ability', `${pretty(attacker.ability)} (Attack ×2)`, A, 2);
  }
  // Supreme Overlord: like Huge Power a SILENT offensive-stat multiplier (no entry
  // announcement), but stacked: +10% per fainted ally on the holder's OWN side, read from the
  // entry snapshot (see the engine's onEntry — never the live tally, so a faint while the
  // holder is out changes nothing until it re-enters). Applies to BOTH offensive stats.
  if (attacker.ability === 'supreme-overlord' && attacker.overlordStacks) {
    const stacks = attacker.overlordStacks;
    fired.attacker = 'supreme-overlord';
    A = mul('ability', `Supreme Overlord (${stacks} fainted ${stacks === 1 ? 'ally' : 'allies'} ×${(1 + 0.1 * stacks).toFixed(1)})`, A, 1 + 0.1 * stacks);
  }
  // Guts: x1.5 attack while statused (the burn drop is ignored).
  if (attacker.ability === 'guts' && attacker.status) {
    A = mul('ability', 'Guts ×1.5 (statused)', A, 1.5);
    fired.attacker = 'guts';
  }
  // Solar Power: Sp. Attack x1.5 in the sun.
  if (attacker.ability === 'solar-power' && weather === 'heatwave' && atkStat === 'spa') {
    A = mul('ability', 'Solar Power ×1.5 (sun)', A, 1.5);
    fired.attacker = 'solar-power';
  }
  if (physical && atkStat === 'atk' && attacker.item?.effect.kind === 'choiceAtk') {
    A = mul('item', `${attacker.item.name} (choice)`, A, attacker.item.effect.multiplier);
  }
  if (!physical && atkStat === 'spa' && attacker.item?.effect.kind === 'choiceSpa') {
    A = mul('item', `${attacker.item.name} (choice)`, A, attacker.item.effect.multiplier);
  }
  const defStageMult = stageMultiplier(defStage);
  let D = mul('defense', statLabel(defStat), defender.stats[defStat], defStageMult,
    wantTrace ? `base ${defender.stats[defStat]} · stat stage ${defStage > 0 ? '+' : ''}${defStage}` : undefined);
  if (weather === 'duststorm' && !physical && defender.types.includes('Rock')) D = mul('weather', 'Dust storm (Rock Sp. Def ×1.5)', D, 1.5);
  if (weather === 'frostfall' && physical && defender.types.includes('Ice')) D = mul('weather', 'Frostfall (Ice Defense ×1.5)', D, 1.5);
  if (weather === 'deepnight' && !physical && defender.types.includes('Dark')) D = mul('weather', 'Deep Night (Dark Sp. Def ×1.3)', D, NIGHTFOG_DEFENSE);
  if (weather === 'fog' && physical && defender.types.includes('Ghost')) D = mul('weather', 'Fog (Ghost Defense ×1.3)', D, NIGHTFOG_DEFENSE);
  if (!physical && defStat === 'spd' && defender.item?.effect.kind === 'assaultVest') D = mul('item', `${defender.item.name} (Sp. Def ×1.5)`, D, 1.5);
  // Marvel Scale: Defense x1.5 while statused.
  if (defender.ability === 'marvel-scale' && defender.status) {
    D = mul('ability', 'Marvel Scale ×1.5 (statused)', D, 1.5);
    fired.defender = 'marvel-scale';
  }
  if (D < 1) D = rec('defense', 'Defense clamped to 1', D, 1);
  const effectiveness = input.effectiveness ?? (move.typeless ? 1 : typeEffectiveness(move.type, defender.types));

  let power = move.power;
  // The trace's power-line anchor: the BP as it entered calcDamage → the effective BP after
  // item/ability scaling (the engine's move-power rules are recorded before this step).
  rec('basePower', 'Base power', move.power, power);
  const itemEff = attacker.item?.effect;
  if (itemEff?.kind === 'typeBoost' && itemEff.type === move.type && !move.typeless) {
    power = mul('item', `${attacker.item!.name} (${itemEff.type} boost ×${itemEff.multiplier})`, power, itemEff.multiplier);
  }
  // Flag-targeting items (Punching Glove: punch moves 1.1x; no contact on the boosted moves).
  if (itemEff?.kind === 'flagBoost' && hasFlag(move, itemEff.flag) && !move.typeless) {
    power = mul('item', `${attacker.item!.name} (${itemEff.flag} ×${itemEff.multiplier})`, power, itemEff.multiplier);
  }
  // Iron Fist / Strong Jaw / Mega Launcher / Sharpness / Punk Rock: flag-based move-class boosts.
  if (attacker.ability === 'iron-fist' && hasFlag(move, 'punch')) {
    power = mul('ability', 'Iron Fist (punch ×1.2)', power, 1.2);
    fired.attacker = 'iron-fist';
  }
  if (attacker.ability === 'strong-jaw' && hasFlag(move, 'bite')) {
    power = mul('ability', 'Strong Jaw (bite ×1.5)', power, 1.5);
    fired.attacker = 'strong-jaw';
  }
  if (attacker.ability === 'mega-launcher' && hasFlag(move, 'pulse')) {
    power = mul('ability', 'Mega Launcher (pulse ×1.5)', power, 1.5);
    fired.attacker = 'mega-launcher';
  }
  if (attacker.ability === 'sharpness' && hasFlag(move, 'slicing')) {
    power = mul('ability', 'Sharpness (slicing ×1.5)', power, 1.5);
    fired.attacker = 'sharpness';
  }
  if (attacker.ability === 'punk-rock' && hasFlag(move, 'sound')) {
    power = mul('ability', 'Punk Rock (sound ×1.3)', power, 1.3);
    fired.attacker = 'punk-rock';
  }
  // Reckless: recoil moves deal 1.2x damage.
  if (attacker.ability === 'reckless' && move.recoil) {
    power = mul('ability', 'Reckless (recoil ×1.2)', power, 1.2);
    fired.attacker = 'reckless';
  }
  // Technician boosts moves of 60 power or less.
  if (attacker.ability === 'technician' && power <= 60) {
    power = mul('ability', 'Technician (≤60 BP ×1.5)', power, 1.5);
    fired.attacker = 'technician';
  }
  // Sheer Force: moves with additional effects deal 1.3x damage (the effects are skipped in the engine).
  if (attacker.ability === 'sheer-force' && hasExtraEffect(move)) {
    power = mul('ability', 'Sheer Force (extra effects ×1.3)', power, 1.3);
    fired.attacker = 'sheer-force';
  }
  // Hustle: physical x1.5 (the accuracy drop is applied in the engine).
  if (attacker.ability === 'hustle' && physical) {
    power = mul('ability', 'Hustle (physical ×1.5)', power, 1.5);
    fired.attacker = 'hustle';
  }
  // Rivalry (Bulbapedia "Rivalry (Ability)"): damage x1.25 against a target of the SAME gender
  // and x0.75 against one of the OPPOSITE gender. Either side genderless (or a genderless
  // user) leaves the damage untouched.
  if (attacker.ability === 'rivalry' && attacker.gender && defender.gender) {
    fired.attacker = 'rivalry';
    power = mul('ability', `Rivalry (${attacker.gender === defender.gender ? 'same' : 'opposite'} gender)`, power, attacker.gender === defender.gender ? 1.25 : 0.75);
  }
  // Steelworker / Sand Force / Flare & Toxic Boost.
  if ((attacker.ability === 'steelworker' || attacker.ability === 'steely-spirit') && move.type === 'Steel') {
    power = mul('ability', `${pretty(attacker.ability)} (Steel ×1.5)`, power, 1.5);
    fired.attacker = attacker.ability;
  }
  if (attacker.ability === 'sand-force' && weather === 'duststorm' && ['Ground', 'Rock', 'Steel'].includes(move.type)) {
    power = mul('ability', 'Sand Force (dust storm ×1.3)', power, 1.3);
    fired.attacker = 'sand-force';
  }
  if (attacker.ability === 'flare-boost' && attacker.status === 'burn' && atkStat === 'spa') {
    A = mul('ability', 'Flare Boost ×1.5 (burned)', A, 1.5);
    fired.attacker = 'flare-boost';
  }
  if (attacker.ability === 'toxic-boost' && attacker.status === 'poison' && atkStat === 'atk') {
    A = mul('ability', 'Toxic Boost ×1.5 (poisoned)', A, 1.5);
    fired.attacker = 'toxic-boost';
  }
  // Transistor / Rocky Payload / Dragon's Maw: single-type damage boosts.
  if (attacker.ability === 'transistor' && move.type === 'Electric') {
    power = mul('ability', 'Transistor (Electric ×1.5)', power, 1.5);
    fired.attacker = 'transistor';
  }
  if (attacker.ability === 'fire-mane' && move.type === 'Fire') {
    power = mul('ability', "Fire Mane (Fire ×1.5)", power, 1.5);
    fired.attacker = 'fire-mane';
  }
  if (attacker.ability === 'rocky-payload' && move.type === 'Rock') {
    power = mul('ability', 'Rocky Payload (Rock ×1.5)', power, 1.5);
    fired.attacker = 'rocky-payload';
  }
  if (attacker.ability === 'dragons-maw' && move.type === 'Dragon') {
    power = mul('ability', "Dragon's Maw (Dragon ×1.5)", power, 1.5);
    fired.attacker = 'dragons-maw';
  }
  // Tough Claws boosts contact moves; Defeatist halves everything below half HP;
  // Neuroforce amplifies super-effective damage.
  if (attacker.ability === 'tough-claws' && makesContact(attacker, move)) {
    power = mul('ability', 'Tough Claws (contact ×1.3)', power, 1.3);
    fired.attacker = 'tough-claws';
  }
  if (attacker.ability === 'defeatist' && attacker.hp !== undefined && attacker.maxHp !== undefined && attacker.hp * 2 <= attacker.maxHp) {
    power = mul('ability', 'Defeatist (≤½ HP ×0.5)', power, 0.5);
    fired.attacker = 'defeatist';
  }
  // Blaze / Overgrow / Torrent / Swarm: 1.5x same-type damage below 1/3 HP.
  const PINCH_BOOST: Record<string, TypeName> = { blaze: 'Fire', overgrow: 'Grass', torrent: 'Water', swarm: 'Bug' };
  const pinchType = attacker.ability ? PINCH_BOOST[attacker.ability] : undefined;
  if (pinchType === move.type && attacker.hp !== undefined && attacker.maxHp !== undefined && attacker.hp * 3 <= attacker.maxHp) {
    power = mul('ability', `${pretty(attacker.ability!)} (≤⅓ HP ×1.5)`, power, 1.5);
    fired.attacker = attacker.ability;
  }
  // Thick Fat / Heatproof halve Fire (Thick Fat also Ice) damage against the defender.
  if (!move.typeless) {
    if (defender.ability === 'thick-fat' && (move.type === 'Fire' || move.type === 'Ice')) {
      power = mul('ability', 'Thick Fat (defender, Fire/Ice ×0.5)', power, 0.5);
      fired.defender = 'thick-fat';
    }
    if (defender.ability === 'heatproof' && move.type === 'Fire') {
      power = mul('ability', 'Heatproof (defender, Fire ×0.5)', power, 0.5);
      fired.defender = 'heatproof';
    }
    if (defender.ability === 'punk-rock' && hasFlag(move, 'sound')) {
      power = mul('ability', 'Punk Rock (defender, sound ×0.5)', power, 0.5);
      fired.defender = 'punk-rock';
    }
    if (defender.ability === 'fluffy') {
      // Contact is halved and Fire is doubled (a contact Fire move ends up regular).
      const fluffyContact = makesContact(defender, move);
      if (fluffyContact || move.type === 'Fire') fired.defender = 'fluffy';
      if (fluffyContact) power = mul('ability', 'Fluffy (defender, contact ×0.5)', power, 0.5);
      if (move.type === 'Fire') power = mul('ability', 'Fluffy (defender, Fire ×2)', power, 2);
    }
    if (defender.ability === 'fur-coat' && physical) {
      power = mul('ability', 'Fur Coat (defender, physical ×0.5)', power, 0.5);
      fired.defender = 'fur-coat';
    }
    if (defender.ability === 'aura-guard' && physical) {
      power = mul('ability', 'Aura Guard (defender, physical ×0.5)', power, 0.5);
      fired.defender = 'aura-guard';
    }
    if (defender.ability === 'prism-armor' && effectiveness > 1) {
      power = mul('ability', 'Prism Armor (defender, super-effective ×0.5)', power, 0.5);
      fired.defender = 'prism-armor';
    }
    // Solid Rock / Filter: super-effective moves deal 3/4 damage instead of the usual reduction.
    if ((defender.ability === 'solid-rock' || defender.ability === 'filter') && effectiveness > 1) {
      power = mul('ability', `${pretty(defender.ability!)} (defender, super-effective ×0.75)`, power, 0.75);
      fired.defender = defender.ability;
    }
    // Dry Skin takes 1.25x Fire damage (and heals from Water moves via the engine's absorb path).
    if (defender.ability === 'dry-skin' && move.type === 'Fire') {
      power = mul('ability', 'Dry Skin (defender, Fire ×1.25)', power, 1.25);
      fired.defender = 'dry-skin';
    }
  }

  // The engine's move-power rules already scaled `hitMove.power`; the scaling done inside
  // calcDamage is recorded right after the anchor step, so nothing more to record here.

  const levelFactor = Math.floor((2 * attacker.level) / 5) + 2;
  let damage = Math.floor(Math.floor((levelFactor * power * A) / D) / 50) + 2;
  if (wantTrace) steps.push({ kind: 'formula', label: 'Base damage formula', from: power, to: damage, detail: `(2·Lv/5+2)·BP·A/D ÷50 + 2 — Lv ${attacker.level}, BP ${power}, A ${A}, D ${D}` });

  if (spread) damage = mul('field', 'Doubles spread ×0.75', damage, SPREAD_MULTIPLIER);
  if (weather === 'heatwave') {
    if (move.type === 'Fire') damage = mul('weather', 'Heat wave (Fire ×1.5)', damage, 1.5);
    else if (move.type === 'Water') damage = mul('weather', 'Heat wave (Water ×0.5)', damage, 0.5);
  } else if (weather === 'downpour') {
    if (move.type === 'Water') damage = mul('weather', 'Downpour (Water ×1.5)', damage, 1.5);
    else if (move.type === 'Fire') damage = mul('weather', 'Downpour (Fire ×0.5)', damage, 0.5);
  } else if (weather === 'deepnight') {
    if (move.type === 'Dark') damage = mul('weather', 'Deep Night (Dark ×1.5)', damage, NIGHTFOG_BOOST);
    else if (move.type === 'Fairy') damage = mul('weather', 'Deep Night (Fairy ×0.5)', damage, NIGHTFOG_WEAKEN);
  } else if (weather === 'fog') {
    if (move.type === 'Ghost') damage = mul('weather', 'Fog (Ghost ×1.5)', damage, NIGHTFOG_BOOST);
  }
  if (crit) {
    const critMult = attacker.ability === 'sniper' ? 2.25 : CRIT_MULTIPLIER;
    damage = mul('crit', attacker.ability === 'sniper' ? 'Critical hit (Sniper ×2.25)' : 'Critical hit ×1.5', damage, critMult);
    if (attacker.ability === 'sniper') fired.attacker = 'sniper';
  }
  // The roll keeps the engine's exact integer arithmetic (Math.floor((d*roll)/100)); the recorded
  // multiplier is only for display.
  {
    const rolled = damage;
    damage = Math.floor((damage * roll) / 100);
    if (wantTrace) steps.push({ kind: 'roll', label: 'Random roll', from: rolled, to: damage, multiplier: roll / 100, detail: `roll ${roll}/100 (range 85–100)` });
  }
  const stab = isStab(move, attacker.types);
  if (stab) {
    damage = mul('stab', attacker.ability === 'adaptability' ? 'STAB (Adaptability ×2)' : 'STAB ×1.5', damage, attacker.ability === 'adaptability' ? 2 : STAB_MULTIPLIER);
    if (attacker.ability === 'adaptability') fired.attacker = 'adaptability';
  }
  damage = mul('type', wantTrace ? `Type effectiveness ×${effectiveness}` : 'Type effectiveness', damage, effectiveness);
  // Tinted Lens doubles not-very-effective damage.
  if (attacker.ability === 'tinted-lens' && effectiveness < 1 && effectiveness > 0) {
    damage = mul('ability', 'Tinted Lens (resisted ×2)', damage, 2);
    fired.attacker = 'tinted-lens';
  }
  if (physical && attacker.status === 'burn' && attacker.ability !== 'guts') damage = mul('status', 'Burn (physical ×0.5)', damage, 0.5);
  if (itemEff?.kind === 'powerRecoil') damage = mul('item', `${attacker.item!.name} (recoil ×${itemEff.multiplier})`, damage, itemEff.multiplier);

  if (effectiveness === 0) {
    if (wantTrace) {
      rec('final', 'No damage (immune)', 0, 0, undefined, 'type effectiveness ×0');
      return { damage: 0, effectiveness, stab, fired, trace: finishTrace(input, steps, 0) };
    }
    return { damage: 0, effectiveness, stab, fired };
  }
  // Neuroforce amplifies super-effective damage.
  if (attacker.ability === 'neuroforce' && effectiveness > 1) {
    damage = mul('ability', 'Neuroforce (super-effective ×1.25)', damage, 1.25);
    fired.attacker = 'neuroforce';
  }
  // Muscle Band / Wise Glasses / Expert Belt amplify the final damage.
  if (itemEff?.kind === 'damageAmp' && (!itemEff.category || itemEff.category === (physical ? 'physical' : 'special'))) {
    if (itemEff.when !== 'supereffective' || effectiveness > 1) damage = mul('item', `${attacker.item!.name} (×${itemEff.multiplier})`, damage, itemEff.multiplier);
  }
  if (input.multiplier !== undefined && input.multiplier !== 1) damage = mul('field', 'Field effects (screens/terrain/aura)', damage, input.multiplier);
  const final = Math.max(1, damage);
  if (wantTrace) {
    rec('final', 'Final damage', damage, final, undefined, final === 1 && damage < 1 ? 'minimum 1' : undefined);
    return { damage: final, effectiveness, stab, fired, trace: finishTrace(input, steps, final) };
  }
  return { damage: final, effectiveness, stab, fired };
}

/** Assembles the trace once the pipeline is done (attacker/defender names are display-only,
 *  filled by the caller when it knows the creatures — see the engine's hit branch). */
function finishTrace(input: DamageInput, steps: DamageTraceStep[], total: number): DamageTrace {
  return { move: input.move.id, attacker: '', defender: '', steps, total };
}
