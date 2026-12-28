import { describe, expect, it } from 'vitest';
import { calcDamage, critOdds, type DamageCombatant } from '../src/damage';
import { DEX } from '../src/data';
import { Rng } from '../src/rng';
import { calcStats } from '../src/stats';
import type { ItemData, MoveData, TypeName } from '../src/types';
import { dex } from './fixtures';

const flat = { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 };
function mon(types: TypeName[], over: Partial<DamageCombatant> = {}): DamageCombatant {
  return { level: 50, types, stats: { ...flat }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ...over };
}
const move = (over: Partial<MoveData>): MoveData => ({
  id: 'm', name: 'm', type: 'Normal', category: 'physical', power: 40, accuracy: 100, pp: 10, priority: 0, target: 'opponent', ...over,
});
const base = { crit: false, roll: 100, spread: false, weather: null } as const;

describe('damage formula', () => {
  it('matches the base formula', () => {
    // floor(floor((floor(2*50/5)+2) * 40 * 100 / 100) / 50) + 2 = floor(880/50) + 2 = 19
    const r = calcDamage({ ...base, attacker: mon(['Fire']), defender: mon(['Fire']), move: move({}) });
    expect(r.damage).toBe(19);
    const r2 = calcDamage({ ...base, attacker: mon(['Fire'], { stats: { ...flat, atk: 150 } }), defender: mon(['Fire']), move: move({ power: 90 }) });
    // floor(floor(22*90*150/100)/50)+2 = floor(2970/50)+2 = 59+2 = 61
    expect(r2.damage).toBe(61);
  });

  it('applies the random roll (85..100)', () => {
    const r = calcDamage({ ...base, roll: 85, attacker: mon(['Fire']), defender: mon(['Fire']), move: move({ power: 90 }) });
    // base 41 -> floor(41*0.85) = 34
    expect(r.damage).toBe(34);
  });

  it('applies STAB 1.5x only when the move type matches a user type', () => {
    const plain = calcDamage({ ...base, attacker: mon(['Fire']), defender: mon(['Ghost']), move: move({ type: 'Water', power: 90 }) });
    const stab = calcDamage({ ...base, attacker: mon(['Fire', 'Water']), defender: mon(['Ghost']), move: move({ type: 'Water', power: 90 }) });
    expect(plain.stab).toBe(false);
    expect(stab.stab).toBe(true);
    expect(stab.damage).toBe(Math.floor(plain.damage * 1.5));
  });

  it('applies type effectiveness including immunities and dual types', () => {
    const neutral = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Normal']), move: move({ type: 'Ice', power: 90 }) });
    const quad = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Dragon', 'Flying']), move: move({ type: 'Ice', power: 90 }) });
    const immune = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Ghost']), move: move({ type: 'Normal' }) });
    expect(quad.effectiveness).toBe(4);
    expect(quad.damage).toBe(neutral.damage * 4);
    expect(immune.damage).toBe(0);
    expect(immune.effectiveness).toBe(0);
  });

  it('uses Attack/Defense for physical and Sp. stats for special moves', () => {
    const att = mon(['Normal'], { stats: { ...flat, atk: 200, spa: 50 } });
    const def = mon(['Normal'], { stats: { ...flat, def: 50, spd: 200 } });
    const phys = calcDamage({ ...base, attacker: att, defender: def, move: move({ type: 'Fire', category: 'physical', power: 80 }) });
    const spec = calcDamage({ ...base, attacker: att, defender: def, move: move({ type: 'Fire', category: 'special', power: 80 }) });
    expect(phys.damage).toBeGreaterThan(spec.damage * 10);
  });

  it('halves physical damage when burned', () => {
    const ok = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Fire']), move: move({ type: 'Water', power: 90 }) });
    const burned = calcDamage({ ...base, attacker: mon(['Normal'], { status: 'burn' }), defender: mon(['Fire']), move: move({ type: 'Water', power: 90 }) });
    const special = calcDamage({ ...base, attacker: mon(['Normal'], { status: 'burn' }), defender: mon(['Fire']), move: move({ type: 'Water', power: 90, category: 'special' }) });
    expect(burned.damage).toBe(Math.floor(ok.damage / 2));
    expect(special.damage).toBe(ok.damage);
  });

  it('applies 0.75x to spread hits', () => {
    const single = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Fire']), move: move({ type: 'Water', power: 90 }) });
    const spread = calcDamage({ ...base, spread: true, attacker: mon(['Normal']), defender: mon(['Fire']), move: move({ type: 'Water', power: 90 }) });
    // single: base 41 -> x2 = 82. spread: floor(41*0.75)=30 -> x2 = 60
    expect(single.damage).toBe(82);
    expect(spread.damage).toBe(60);
  });

  it('special moves can hit Defense (Psyshock), attack with Defense (Body Press) and ignore stages', () => {
    const bulky = mon(['Normal'], { stats: { ...flat, def: 300, spd: 50 } });
    const normal = calcDamage({ ...base, attacker: mon(['Normal']), defender: bulky, move: move({ category: 'special', power: 90 }) });
    const psyshock = calcDamage({ ...base, attacker: mon(['Normal']), defender: bulky, move: move({ category: 'special', power: 90, hitsPhysicalDefense: true }) });
    expect(psyshock.damage).toBeLessThan(normal.damage);
    // Body Press with a raised Defense stage benefits from it
    const pressing = mon(['Normal'], { stats: { ...flat, def: 300, atk: 10 }, boosts: { atk: 0, def: 2, spa: 0, spd: 0 } });
    const press = calcDamage({ ...base, attacker: pressing, defender: mon(['Normal']), move: move({ usesDefense: true, power: 80 }) });
    expect(press.damage).toBeGreaterThan(0);
    // ignoreStages: a +2 Defense stage on the defender no longer reduces damage
    const boosting = mon(['Normal'], { boosts: { atk: 0, def: 2, spa: 0, spd: 0 } });
    const ignore = calcDamage({ ...base, attacker: mon(['Normal']), defender: boosting, move: move({ power: 90, ignoreStages: true }) });
    const respects = calcDamage({ ...base, attacker: mon(['Normal']), defender: boosting, move: move({ power: 90 }) });
    expect(ignore.damage).toBeGreaterThan(respects.damage);
  });

  it('sheer force boosts flinch/confuse-chance moves by 1.3x, but not plain hits', () => {
    // Fire attacker/defender with Normal-type moves: no STAB, neutral effectiveness.
    const sf = mon(['Fire'], { ability: 'sheer-force' });
    const plain = mon(['Fire'], { ability: 'keen-eye' });
    const target = mon(['Fire']);
    // A flinch chance (Headbutt, real dex data) and a confusion chance are additional effects.
    const headbutt = DEX.moves['headbutt']!;
    const boosted = calcDamage({ ...base, attacker: sf, defender: target, move: headbutt }).damage;
    const unboosted = calcDamage({ ...base, attacker: plain, defender: target, move: headbutt }).damage;
    expect(boosted).toBeGreaterThan(unboosted);
    // The boost raises the move's base power (floored): the result matches the same formula run
    // with the move's power already multiplied by 1.3.
    const viaPower = (m: MoveData) =>
      calcDamage({ ...base, attacker: plain, defender: target, move: { ...m, power: Math.floor(m.power! * 1.3) } }).damage;
    expect(boosted).toBe(viaPower(headbutt));
    const confused = calcDamage({ ...base, attacker: sf, defender: target, move: move({ power: 60, confuseChance: 20 }) }).damage;
    expect(confused).toBe(viaPower(move({ power: 60, confuseChance: 20 })));
    expect(confused).toBeGreaterThan(calcDamage({ ...base, attacker: plain, defender: target, move: move({ power: 60, confuseChance: 20 }) }).damage);
    // A move with no additional effect is not boosted (40 power neutral hit is 19).
    expect(calcDamage({ ...base, attacker: sf, defender: target, move: move({}) }).damage).toBe(19);
    // Recoil and high crit ratio are not additional effects.
    expect(calcDamage({ ...base, attacker: sf, defender: target, move: move({ recoil: 0.33 }) }).damage).toBe(19);
  });
});

describe('critical hits', () => {
  it('has a 1/24 base chance, higher with stages', () => {
    expect(critOdds(0)).toEqual([1, 24]);
    expect(critOdds(1)).toEqual([1, 8]);
    expect(critOdds(2)).toEqual([1, 2]);
    expect(critOdds(3)).toEqual([1, 1]);
    const rng = new Rng({ rng: 12345 });
    let hits = 0;
    const n = 48000;
    for (let i = 0; i < n; i++) if (rng.chance(1, 24)) hits++;
    expect(hits / n).toBeGreaterThan(1 / 24 - 0.005);
    expect(hits / n).toBeLessThan(1 / 24 + 0.005);
  });

  it('deals 1.5x damage', () => {
    const args = { ...base, attacker: mon(['Normal']), defender: mon(['Normal']), move: move({ type: 'Fire', power: 90 }) };
    const normal = calcDamage(args).damage;
    const crit = calcDamage({ ...args, crit: true }).damage;
    expect(normal).toBe(41);
    expect(crit).toBe(61); // floor(41 * 1.5)
  });

  it("ignores the attacker's lowered attack and the defender's raised defense", () => {
    const m = move({ type: 'Fire', power: 90 });
    const weakened = mon(['Normal'], { boosts: { atk: -2, def: 0, spa: 0, spd: 0 } });
    const walled = mon(['Normal'], { boosts: { atk: 0, def: 2, spa: 0, spd: 0 } });
    const clean = calcDamage({ ...base, crit: true, attacker: mon(['Normal']), defender: mon(['Normal']), move: m }).damage;
    expect(calcDamage({ ...base, crit: true, attacker: weakened, defender: walled, move: m }).damage).toBe(clean);
    expect(calcDamage({ ...base, crit: false, attacker: weakened, defender: walled, move: m }).damage).toBeLessThan(clean / 3);
  });

  it("keeps the attacker's raised attack and the defender's lowered defense", () => {
    const m = move({ type: 'Fire', power: 90 });
    const clean = calcDamage({ ...base, crit: true, attacker: mon(['Normal']), defender: mon(['Normal']), move: m }).damage;
    const boosted = mon(['Normal'], { boosts: { atk: 2, def: 0, spa: 0, spd: 0 } });
    const softened = mon(['Normal'], { boosts: { atk: 0, def: -2, spa: 0, spd: 0 } });
    expect(calcDamage({ ...base, crit: true, attacker: boosted, defender: softened, move: m }).damage).toBeGreaterThan(clean * 3);
  });
});

describe('item damage modifiers', () => {
  const item = (id: string): ItemData => dex.items[id];
  it('choice item multiplies Attack by 1.5 for physical moves only', () => {
    const phys = move({ type: 'Fire', power: 90 });
    const spec = move({ type: 'Fire', power: 90, category: 'special' });
    const p0 = calcDamage({ ...base, attacker: mon(['Normal']), defender: mon(['Normal']), move: phys }).damage;
    const p1 = calcDamage({ ...base, attacker: mon(['Normal'], { item: item('gauntlet') }), defender: mon(['Normal']), move: phys }).damage;
    const s1 = calcDamage({ ...base, attacker: mon(['Normal'], { item: item('gauntlet') }), defender: mon(['Normal']), move: spec }).damage;
    expect(p0).toBe(41);
    expect(p1).toBe(61); // floor(floor(22*90*150/100)/50)+2
    expect(s1).toBe(41);
  });
  it('power item multiplies damage by 1.3', () => {
    const m = move({ type: 'Fire', power: 90 });
    expect(calcDamage({ ...base, attacker: mon(['Normal'], { item: item('core') }), defender: mon(['Normal']), move: m }).damage).toBe(53);
  });
  it('type booster raises power of matching moves only', () => {
    const fire = move({ type: 'Fire', power: 90 });
    const water = move({ type: 'Water', power: 90 });
    const att = mon(['Normal'], { item: item('coal') });
    // power 108: floor(floor(22*108)/50)+2 = floor(2376/50)+2 = 49
    expect(calcDamage({ ...base, attacker: att, defender: mon(['Normal']), move: fire }).damage).toBe(49);
    expect(calcDamage({ ...base, attacker: att, defender: mon(['Normal']), move: water }).damage).toBe(41);
  });
});

describe('stats', () => {
  it('computes level-50 stats with max IVs, no EVs, neutral nature', () => {
    const s = calcStats({ hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 });
    expect(s.hp).toBe(175); // floor((200+31)*50/100)+60
    expect(s.atk).toBe(120); // floor(231/2)+5
  });
});
