import { stageMultiplier } from './stats';
import { typeEffectiveness } from './typechart';
import type { ItemData, MoveData, StatName, TypeName, WeatherName } from './types';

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

export interface DamageCombatant {
  level: number;
  types: readonly TypeName[];
  stats: Record<StatName, number>;
  boosts: { atk: number; def: number; spa: number; spd: number };
  status: string | null;
  item: ItemData | null;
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
}

export interface DamageResult {
  damage: number;
  effectiveness: number;
  stab: boolean;
}

export function isStab(move: MoveData, types: readonly TypeName[]): boolean {
  return !move.typeless && types.includes(move.type);
}

/**
 * base = floor(floor((floor(2*level/5)+2) * power * A / D) / 50) + 2,
 * then spread, weather, critical, random, STAB, type, burn and item modifiers (floored after each).
 */
export function calcDamage(input: DamageInput): DamageResult {
  const { attacker, defender, move, crit, roll, spread, weather } = input;
  const physical = move.category === 'physical';
  const atkStat = move.usesDefense ? 'def' : physical ? 'atk' : 'spa';
  const defStat = move.hitsPhysicalDefense ? 'def' : physical ? 'def' : 'spd';

  let atkStage = move.ignoreStages ? 0 : attacker.boosts[atkStat];
  let defStage = move.ignoreStages ? 0 : defender.boosts[defStat];
  if (crit) {
    // Crits ignore the attacker's lowered attack and the defender's raised defense.
    atkStage = Math.max(0, atkStage);
    defStage = Math.min(0, defStage);
  }

  let A = Math.floor(attacker.stats[atkStat] * stageMultiplier(atkStage));
  if (physical && atkStat === 'atk' && attacker.item?.effect.kind === 'choiceAtk') {
    A = Math.floor(A * attacker.item.effect.multiplier);
  }
  if (!physical && atkStat === 'spa' && attacker.item?.effect.kind === 'choiceSpa') {
    A = Math.floor(A * attacker.item.effect.multiplier);
  }
  let D = Math.floor(defender.stats[defStat] * stageMultiplier(defStage));
  if (weather === 'duststorm' && !physical && defender.types.includes('Rock')) D = Math.floor(D * 1.5);
  if (weather === 'frostfall' && physical && defender.types.includes('Ice')) D = Math.floor(D * 1.5);
  if (!physical && defStat === 'spd' && defender.item?.effect.kind === 'assaultVest') D = Math.floor(D * 1.5);
  D = Math.max(1, D);

  let power = move.power;
  const itemEff = attacker.item?.effect;
  if (itemEff?.kind === 'typeBoost' && itemEff.type === move.type && !move.typeless) {
    power = Math.floor(power * itemEff.multiplier);
  }
  const effectiveness = move.typeless ? 1 : typeEffectiveness(move.type, defender.types);

  const levelFactor = Math.floor((2 * attacker.level) / 5) + 2;
  let damage = Math.floor(Math.floor((levelFactor * power * A) / D) / 50) + 2;

  if (spread) damage = Math.floor(damage * SPREAD_MULTIPLIER);
  if (weather === 'heatwave') {
    if (move.type === 'Fire') damage = Math.floor(damage * 1.5);
    else if (move.type === 'Water') damage = Math.floor(damage * 0.5);
  } else if (weather === 'downpour') {
    if (move.type === 'Water') damage = Math.floor(damage * 1.5);
    else if (move.type === 'Fire') damage = Math.floor(damage * 0.5);
  }
  if (crit) damage = Math.floor(damage * CRIT_MULTIPLIER);
  damage = Math.floor((damage * roll) / 100);
  const stab = isStab(move, attacker.types);
  if (stab) damage = Math.floor(damage * STAB_MULTIPLIER);
  damage = Math.floor(damage * effectiveness);
  if (physical && attacker.status === 'burn') damage = Math.floor(damage * 0.5);
  if (itemEff?.kind === 'powerRecoil') damage = Math.floor(damage * itemEff.multiplier);

  if (effectiveness === 0) return { damage: 0, effectiveness, stab };
  // Muscle Band / Wise Glasses / Expert Belt amplify the final damage.
  if (itemEff?.kind === 'damageAmp' && (!itemEff.category || itemEff.category === (physical ? 'physical' : 'special'))) {
    if (itemEff.when !== 'supereffective' || effectiveness > 1) damage = Math.floor(damage * itemEff.multiplier);
  }
  return { damage: Math.max(1, damage), effectiveness, stab };
}
