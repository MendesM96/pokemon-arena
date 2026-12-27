// Move flag (Gen IX classification) data and the flag-based ability/item mechanics.
// Data tests pin the generated flags to the PokeAPI dump (plus the curated Gen IX
// slicing/wind lists); mechanics tests use the real dex so the flags come from the data.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { calcDamage, hasFlag, makesContact } from '../src/damage';
import { applyTurn, createBattle } from '../src/engine';
import { MOVE_FLAGS } from '../src/types';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, Species, TeamSet } from '../src/types';

const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const fixed = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };
const forceSecondary = { ...fixed, forceSecondary: true };

function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7) {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts = fixed) {
  return applyTurn(s, DEX, [c0, c1], opts);
}
const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const set = (id: string, ability: string, moves?: string[]): TeamSet => ({
  name: 'x',
  members: [{ species: id, moves: moves ?? DEX.species[id]!.learnset.slice(0, 4), item: '', ability }],
});
const FILL_ITEMS = ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash'];
const fill = (t: TeamSet): TeamSet => {
  const lead = t.members[0]?.species;
  const fillers = ['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].filter((f) => f !== lead);
  const i0 = t.members.length;
  while (t.members.length < 6) {
    const f = fillers[t.members.length - i0] ?? 'pikachu';
    t.members.push({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: FILL_ITEMS[t.members.length]! });
  }
  return t;
};
/** A straightforward single-hit damaging move (no side rules that change the numbers). */
const plainMove = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.escalating && !d.escalateTurns && !d.charge && !d.recharge
    && !d.rampage && !d.pivot && !d.flinchChance && !d.confuseChance && !d.counter && !d.trap && !d.forceSwitch;
};
const flagMove = (id: string, ability: string, flag: string, pred: (m: string) => boolean = (m) => plainMove(m)): string => {
  const m = DEX.species[id]!.learnset.find((m) => DEX.moves[m] && hasFlag(DEX.moves[m]!, flag as never) && pred(m));
  if (!m) throw new Error(`${id} has no ${flag} move`);
  return m;
};
/** The damage the lead deals on turn 1 with the same seed (identical rolls across variants). */
const leadDamage = (attacker: TeamSet, defender: TeamSet, opts = fixed): number => {
  const r = turn(battle('singles', fill(attacker), fill(defender)), [M(0)], [M(0)], opts);
  return of(r.events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!.amount;
};
/** Harmless status moves for a defender that must not act destructively. */
const statusy = (id: string): string[] => {
  const ok = DEX.species[id]!.learnset.filter((m) => {
    const d = DEX.moves[m]!;
    return d.category === 'status' && !d.special && !d.forceSwitch && !d.hazard && !d.weather && !d.heal
      && !d.field && !d.protect && !d.protectKind && !d.taunt && !d.disable && !d.encore && !d.torment
      && !d.trap && !d.perishSong && !d.leechSeed && !d.pivot && !d.counter && !d.destinyBond && !d.grudge;
  });
  const a = ok[0] ?? 'growl';
  const b = ok[1] ?? a;
  return [a, a, b, b];
};

// ---------------------------------------------------------------------------
// The flag data

const SLICING = [
  'aerial-ace', 'air-cutter', 'air-slash', 'aqua-cutter', 'bitter-blade', 'cross-poison', 'cut',
  'fury-cutter', 'kowtow-cleave', 'leaf-blade', 'mighty-cleave', 'night-slash', 'population-bomb',
  'psyblade', 'psycho-cut', 'razor-leaf', 'razor-shell', 'sacred-sword', 'secret-sword', 'slash',
  'solar-blade', 'stone-axe', 'tachyon-cutter', 'x-scissor',
];
const WIND = [
  'air-cutter', 'bleakwind-storm', 'blizzard', 'fairy-wind', 'gust', 'heat-wave', 'hurricane',
  'icy-wind', 'petal-blizzard', 'sandsear-storm', 'sandstorm', 'springtide-storm', 'tailwind',
  'twister', 'whirlwind', 'wildbolt-storm',
];

describe('move flags data', () => {
  it('every flag on every move is a valid, unique flag name', () => {
    for (const m of Object.values(DEX.moves)) {
      expect(new Set(m.flags ?? []).size).toBe((m.flags ?? []).length);
      for (const f of m.flags ?? []) expect(MOVE_FLAGS, `${m.id}: ${f}`).toContain(f);
    }
  });

  it('a sample set matches the PokeAPI move_flag_map dump exactly', () => {
    const sample: [string, string[]][] = [
      ['fire-punch', ['contact', 'punch', 'mirror']],
      ['leaf-blade', ['contact', 'slicing', 'mirror']],
      ['night-slash', ['contact', 'slicing', 'mirror']],
      ['razor-shell', ['contact', 'slicing', 'mirror']],
      ['bite', ['contact', 'bite', 'mirror']],
      ['aura-sphere', ['pulse', 'ballistics', 'distance', 'mirror']],
      ['hyper-voice', ['sound', 'authentic', 'mirror']],
      ['shadow-ball', ['ballistics', 'mirror']],
      ['sludge-bomb', ['ballistics', 'mirror']],
      ['sleep-powder', ['powder', 'reflectable', 'mirror']],
      ['whirlwind', ['wind', 'authentic', 'reflectable', 'mirror']],
      ['perish-song', ['sound', 'authentic', 'distance']],
      ['recover', ['heal', 'snatch']],
      ['quiver-dance', ['dance', 'snatch']],
      ['teeter-dance', ['dance', 'mirror']],
      ['gust', ['wind', 'distance', 'mirror']],
      ['blizzard', ['wind', 'mirror']],
      ['earthquake', ['non-sky-battle', 'mirror']],
    ];
    for (const [id, flags] of sample) expect(DEX.moves[id]!.flags, id).toEqual(flags);
  });

  it('the curated Gen IX slicing and wind flags cover exactly the real lists', () => {
    expect(Object.values(DEX.moves).filter((m) => m.flags?.includes('slicing')).map((m) => m.id).sort()).toEqual([...SLICING].sort());
    expect(Object.values(DEX.moves).filter((m) => m.flags?.includes('wind')).map((m) => m.id).sort()).toEqual([...WIND].sort());
    expect(DEX.moves['air-cutter']!.flags).toContain('slicing');
    expect(DEX.moves['air-cutter']!.flags).toContain('wind');
  });

  it('the mechanics-relevant classes are populated', () => {
    for (const f of ['contact', 'punch', 'bite', 'pulse', 'slicing', 'sound', 'wind', 'ballistics', 'powder', 'dance', 'heal'] as const) {
      const n = Object.values(DEX.moves).filter((m) => m.flags?.includes(f)).length;
      expect(n, f).toBeGreaterThan(0);
    }
    // contact is the biggest class by far
    expect(Object.values(DEX.moves).filter((m) => m.flags?.includes('contact')).length).toBeGreaterThan(180);
  });
});

// ---------------------------------------------------------------------------
// The flag-based abilities

describe('flag-based ability boosts', () => {
  it('sharpness boosts real slicing moves by 1.5x (the ability used to have no hook at all)', () => {
    const move = flagMove('gallade', 'sharpness', 'slicing');
    expect(DEX.moves[move]!.flags).toContain('slicing');
    const boosted = leadDamage(set('gallade', 'sharpness', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('gallade', 'steadfast', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.4);
    expect(boosted).toBeLessThan(plain * 1.6);
    // and exactly the power floor(power * 1.5) at the damage-formula level
    const m = DEX.moves[move]!;
    const atk = { level: 50, types: ['Psychic'] as const, stats: { hp: 100, atk: 160, def: 100, spa: 100, spd: 100, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null };
    const def = { level: 50, types: ['Normal'] as const, stats: { hp: 100, atk: 100, def: 120, spa: 100, spd: 120, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null };
    const base = { crit: false, roll: 100, spread: false, weather: null } as const;
    const withSharpness = calcDamage({ ...base, attacker: { ...atk, ability: 'sharpness' }, defender: def, move: m });
    const withRawPower = calcDamage({ ...base, attacker: { ...atk, ability: '' }, defender: def, move: { ...m, power: Math.floor(m.power * 1.5) } });
    expect(withSharpness.damage).toBe(withRawPower.damage);
  });

  it('iron fist boosts punch moves by 1.2x', () => {
    const move = flagMove('hitmonchan', 'iron-fist', 'punch');
    const boosted = leadDamage(set('hitmonchan', 'iron-fist', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('hitmonchan', 'keen-eye', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.14);
    expect(boosted).toBeLessThan(plain * 1.26);
  });

  it('strong jaw boosts bite moves by 1.5x', () => {
    const move = flagMove('dracovish', 'strong-jaw', 'bite');
    const boosted = leadDamage(set('dracovish', 'strong-jaw', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('dracovish', 'water-absorb', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.43);
    expect(boosted).toBeLessThan(plain * 1.57);
  });

  it('mega launcher boosts pulse moves by 1.5x', () => {
    const move = flagMove('clawitzer', 'mega-launcher', 'pulse');
    const boosted = leadDamage(set('clawitzer', 'mega-launcher', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('clawitzer', '', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.43);
    expect(boosted).toBeLessThan(plain * 1.57);
  });

  it('punk rock boosts sound moves by 1.3x and halves incoming sound', () => {
    const move = flagMove('toxtricity-amped', 'punk-rock', 'sound');
    const boosted = leadDamage(set('toxtricity-amped', 'punk-rock', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('toxtricity-amped', 'plus', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.24);
    expect(boosted).toBeLessThan(plain * 1.36);
    // defender side: the Punk Rock holder resists sound moves
    const attacker = fill(set('clefairy', '', ['hyper-voice', 'hyper-voice', 'hyper-voice', 'hyper-voice']));
    const resisted = leadDamage(attacker, fill(set('toxtricity-amped', 'punk-rock')));
    const normal = leadDamage(attacker, fill(set('toxtricity-amped', 'plus')));
    expect(resisted).toBeGreaterThan(normal * 0.45);
    expect(resisted).toBeLessThan(normal * 0.55);
  });
});

describe('flag-based ability immunities', () => {
  it('soundproof blocks sound moves (damaging and status)', () => {
    const r = turn(battle('singles', fill(set('clefairy', '', ['hyper-voice', 'sing', 'hyper-voice', 'hyper-voice'])), fill(set('voltorb', 'soundproof', statusy('voltorb')))), [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(of(r.events, 'damage').some((e) => e.target.side === 1 && e.source === 'move')).toBe(false);
    expect(active(r.state, 1).status).toBeNull();
    // and a status sound move
    const s = battle('singles', fill(set('clefairy', '', ['sing', 'hyper-voice', 'hyper-voice', 'hyper-voice'])), fill(set('mr-mime', 'soundproof', statusy('mr-mime'))));
    const r2 = turn(s, [M(0)], [M(0)]);
    expect(of(r2.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(active(r2.state, 1).status).toBeNull();
    const r3 = turn(battle('singles', fill(set('clefairy', '', ['sing', 'hyper-voice', 'hyper-voice', 'hyper-voice'])), fill(set('mr-mime', 'filter', statusy('mr-mime')))), [M(0)], [M(0)], forceSecondary);
    expect(active(r3.state, 1).status).toBe('sleep');
  });

  it('bulletproof blocks ball/bomb moves', () => {
    const r = turn(battle('singles', fill(set('bulbasaur', '', ['sludge-bomb', 'sludge-bomb', 'sludge-bomb', 'sludge-bomb'])), fill(set('chesnaught', 'bulletproof', statusy('chesnaught')))), [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(of(r.events, 'ability').some((e) => e.ability === 'bulletproof')).toBe(true);
  });

  it('overcoat blocks powder moves and Duststorm chip damage', () => {
    const r = turn(battle('singles', fill(set('bulbasaur', '', ['sleep-powder', 'sleep-powder', 'sleep-powder', 'sleep-powder'])), fill(set('cloyster', 'overcoat', statusy('cloyster')))), [M(0)], [M(0)], forceSecondary);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(active(r.state, 1).status).toBeNull();
    // weather chip: Overcoat only shields the Duststorm in the real games
    const s = battle('singles', fill(set('cloyster', 'overcoat', ['surf', 'surf', 'surf', 'surf'])), fill(set('snorlax', 'immunity', statusy('snorlax'))));
    s.weather = { type: 'duststorm', turns: 5 };
    const hp = active(s, 0).hp;
    const r2 = turn(s, [M(0)], [M(0)]);
    expect(of(r2.events, 'damage').some((e) => e.source === 'weather' && e.target.side === 0)).toBe(false);
    expect(active(r2.state, 0).hp).toBe(hp);
    const s2 = battle('singles', fill(set('cloyster', 'shell-armor', ['surf', 'surf', 'surf', 'surf'])), fill(set('snorlax', 'immunity', statusy('snorlax'))));
    s2.weather = { type: 'duststorm', turns: 5 };
    const r3 = turn(s2, [M(0)], [M(0)]);
    expect(of(r3.events, 'damage').some((e) => e.source === 'weather' && e.target.side === 0)).toBe(true);
  });

  it('grass creatures are immune to powder moves (real Gen 6+ rule)', () => {
    const r = turn(battle('singles', fill(set('bulbasaur', '', ['sleep-powder', 'sleep-powder', 'sleep-powder', 'sleep-powder'])), fill(set('venusaur', 'overgrow'))), [M(0)], [M(0)], forceSecondary);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('safety goggles block powder moves', () => {
    const t1 = fill(set('cloyster', 'shell-armor'));
    t1.members[0].item = 'safety-goggles';
    const r = turn(battle('singles', fill(set('bulbasaur', '', ['sleep-powder', 'sleep-powder', 'sleep-powder', 'sleep-powder'])), t1), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('wind rider is immune to wind moves, boosts Attack, and likes Tailwind on entry', () => {
    const r = turn(battle('singles', fill(set('squirtle', '', ['icy-wind', 'icy-wind', 'icy-wind', 'icy-wind'])), fill(set('brambleghast', 'wind-rider', statusy('brambleghast')))), [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(of(r.events, 'ability').some((e) => e.ability === 'wind-rider')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(1);
    // Tailwind entry boost
    const t0 = fill(set('snorlax', 'immunity'));
    const t1 = fill(set('shiftry', 'wind-rider'));
    [t0.members[1], t1.members[1]] = [t1.members[0]!, t0.members[0]!]; // shiftry waits on the bench
    const s = battle('singles', t0, t1);
    s.conditions[0].tailwind = 4;
    const r2 = turn(s, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(active(r2.state, 0).boosts.atk).toBe(1);
  });

  it('wind power charges the holder when hit by a wind move', () => {
    const r = turn(battle('singles', fill(set('squirtle', '', ['icy-wind', 'icy-wind', 'icy-wind', 'icy-wind'])), fill(set('kilowattrel', 'wind-power', statusy('kilowattrel')))), [M(0)], [M(0)]);
    expect(active(r.state, 1).charged).toBe(true);
    expect(of(r.events, 'ability').some((e) => e.ability === 'wind-power')).toBe(true);
  });

  it('liquid voice makes sound moves Water (absorbed by Water Absorb)', () => {
    const hurt = (s: BattleState) => {
      const c = active(s, 1);
      c.hp = Math.floor(c.maxHp / 2); // room for the Water Absorb heal
    };
    const s1 = battle('singles', fill(set('primarina', 'liquid-voice', ['hyper-voice', 'hyper-voice', 'hyper-voice', 'hyper-voice'])), fill(set('vaporeon', 'water-absorb', statusy('vaporeon'))));
    hurt(s1);
    const r = turn(s1, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(of(r.events, 'heal').some((e) => e.target.side === 1)).toBe(true);
    const s2 = battle('singles', fill(set('primarina', '', ['hyper-voice', 'hyper-voice', 'hyper-voice', 'hyper-voice'])), fill(set('vaporeon', 'water-absorb', statusy('vaporeon'))));
    hurt(s2);
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(of(r2.events, 'damage').some((e) => e.target.side === 1 && e.source === 'move')).toBe(true);
  });

  it('triage boosts healing moves via the heal flag (Floral Healing has no heal field)', () => {
    expect(hasFlag(DEX.moves['floral-healing']!, 'heal')).toBe(true);
    expect(DEX.moves['floral-healing']!.heal).toBeUndefined();
    const fast = Object.values(DEX.species).find((s) => s.baseStats.spe > 100 && s.learnset.some((m) => plainMove(m) && (DEX.moves[m]!.power ?? 0) > 0))!;
    const fastMove = fast.learnset.find((m) => plainMove(m) && (DEX.moves[m]!.power ?? 0) > 0)!;
    const withTriage = turn(battle('singles', fill(set('comfey', 'triage', ['draining-kiss', 'floral-healing', 'rest', 'giga-drain'])), fill(set(fast.id, 'immunity', [fastMove, fastMove, fastMove, fastMove]))), [M(0)], [M(0)]);
    expect(of(withTriage.events, 'move')[0].pos.side).toBe(0);
    const without = turn(battle('singles', fill(set('comfey', '', ['draining-kiss', 'floral-healing', 'rest', 'giga-drain'])), fill(set(fast.id, 'immunity', [fastMove, fastMove, fastMove, fastMove]))), [M(0)], [M(0)]);
    expect(of(without.events, 'move')[0].pos.side).toBe(1);
  });
});

describe('flag-based contact mechanics', () => {
  it('flame body, static and poison point only trigger on contact', () => {
    // Earthquake is physical but makes no contact: no burn even with forced secondaries.
    const r = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('magmar', 'flame-body'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 0).status).toBeNull();
    // Leaf Blade is a contact move: burn lands.
    const r2 = turn(battle('singles', fill(set('decidueye', '', ['leaf-blade', 'leaf-blade', 'leaf-blade', 'leaf-blade'])), fill(set('magmar', 'flame-body'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 0).status).toBe('burn');
  });

  it('long reach removes contact from its moves', () => {
    const r = turn(battle('singles', fill(set('decidueye', 'long-reach', ['leaf-blade', 'leaf-blade', 'leaf-blade', 'leaf-blade'])), fill(set('magmar', 'flame-body'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 0).status).toBeNull();
    expect(makesContact({ ability: 'long-reach', item: null }, DEX.moves['leaf-blade']!)).toBe(false);
    expect(makesContact({ ability: '', item: null }, DEX.moves['leaf-blade']!)).toBe(true);
  });

  it('tough claws only boosts contact moves', () => {
    const contact = flagMove('urshifu-single-strike', '', 'contact');
    const nonContact = DEX.moves['earthquake']!;
    expect(makesContact({ ability: 'tough-claws', item: null }, DEX.moves[contact]!)).toBe(true);
    // direct damage-formula check (both moves hit different targets, so compare within one)
    const atk = { level: 50, types: ['Fighting'] as const, stats: { hp: 100, atk: 160, def: 100, spa: 100, spd: 100, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null };
    const def = { level: 50, types: ['Normal'] as const, stats: { hp: 100, atk: 100, def: 120, spa: 100, spd: 120, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null };
    const base = { crit: false, roll: 100, spread: false, weather: null } as const;
    expect(calcDamage({ ...base, attacker: { ...atk, ability: 'tough-claws' }, defender: def, move: DEX.moves[contact]! }).damage)
      .toBeGreaterThan(calcDamage({ ...base, attacker: { ...atk, ability: '' }, defender: def, move: DEX.moves[contact]! }).damage);
    expect(calcDamage({ ...base, attacker: { ...atk, ability: 'tough-claws' }, defender: def, move: nonContact }).damage)
      .toBe(calcDamage({ ...base, attacker: { ...atk, ability: '' }, defender: def, move: nonContact }).damage);
  });

  it('rough skin and iron barbs hurt contact attackers only', () => {
    const r = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('gible', 'rough-skin'))), [M(0)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.target.side === 0 && e.source === 'item')).toBe(false);
    const r2 = turn(battle('singles', fill(set('venusaur', '', ['tackle', 'tackle', 'tackle', 'tackle'])), fill(set('gible', 'rough-skin'))), [M(0)], [M(0)]);
    expect(of(r2.events, 'damage').some((e) => e.target.side === 0 && e.source === 'item')).toBe(true);
  });

  it('fluffy halves contact damage and takes double from fire (real values)', () => {
    const atk = { level: 50, types: ['Normal'] as const, stats: { hp: 100, atk: 160, def: 100, spa: 100, spd: 100, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: '' };
    const def = { level: 50, types: ['Normal'] as const, stats: { hp: 100, atk: 100, def: 120, spa: 100, spd: 120, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: 'fluffy' };
    const base = { crit: false, roll: 100, spread: false, weather: null } as const;
    const tackle = DEX.moves['tackle']!;
    expect(calcDamage({ ...base, attacker: atk, defender: def, move: tackle }).damage)
      .toBeLessThan(calcDamage({ ...base, attacker: { ...atk, ability: 'x' }, defender: { ...def, ability: '' }, move: tackle }).damage);
    const ember = DEX.moves['ember']!;
    expect(calcDamage({ ...base, attacker: atk, defender: def, move: ember }).damage)
      .toBeGreaterThan(calcDamage({ ...base, attacker: { ...atk, ability: 'x' }, defender: { ...def, ability: '' }, move: ember }).damage);
  });

  it('gooey drops the Speed of contact attackers', () => {
    const r = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('goodra', 'gooey'))), [M(0)], [M(0)]);
    expect(active(r.state, 0).boosts.spe).toBe(0);
    const r2 = turn(battle('singles', fill(set('venusaur', '', ['tackle', 'tackle', 'tackle', 'tackle'])), fill(set('goodra', 'gooey'))), [M(0)], [M(0)]);
    expect(active(r2.state, 0).boosts.spe).toBe(-1);
  });

  it('effect spore triggers on contact only', () => {
    const r = turn(battle('singles', fill(set('charmander', '', ['strength', 'strength', 'strength', 'strength'])), fill(set('shroomish', 'effect-spore'))), [M(0)], [M(0)], forceSecondary);
    expect(of(r.events, 'ability').some((e) => e.ability === 'effect-spore')).toBe(true);
    expect(active(r.state, 0).status).not.toBeNull();
    const r2 = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('shroomish', 'effect-spore'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 0).status).toBeNull();
  });

  it('poison touch poisons on contact hits', () => {
    const r = turn(battle('singles', fill(set('grimer', 'poison-touch', ['tackle', 'tackle', 'tackle', 'tackle'])), fill(set('snorlax', 'thick-fat', statusy('snorlax')))), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 1).status).toBe('poison');
    const r2 = turn(battle('singles', fill(set('grimer', 'poison-touch', ['secret-power', 'secret-power', 'secret-power', 'secret-power'])), fill(set('snorlax', 'thick-fat', statusy('snorlax')))), [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 1).status).toBeNull();
  });

  it('unseen fist lets contact moves hit through protection', () => {
    const move = flagMove('urshifu-single-strike', '', 'contact');
    const r = turn(battle('singles', fill(set('urshifu-single-strike', 'unseen-fist', [move, move, move, move])), fill(set('snorlax', 'immunity', ['protect', move, move, move]))), [M(0)], [M(0)]);
    expect(of(r.events, 'protected')).toHaveLength(0);
    expect(of(r.events, 'damage').some((e) => e.target.side === 1)).toBe(true);
    const r2 = turn(battle('singles', fill(set('urshifu-single-strike', '', [move, move, move, move])), fill(set('snorlax', 'immunity', ['protect', move, move, move]))), [M(0)], [M(0)]);
    expect(of(r2.events, 'protected')).toHaveLength(1);
  });

  it('cursed body disables the move that hit it', () => {
    const r = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('gengar', 'cursed-body', statusy('gengar')))), [M(0)], [M(0)], forceSecondary);
    expect(of(r.events, 'ability').some((e) => e.ability === 'cursed-body')).toBe(true);
    expect(active(r.state, 0).disableMoveId).toBe('earthquake');
    expect(active(r.state, 0).disableTurns).toBeGreaterThan(0);
  });

  it('toxic chain can poison on any damaging hit (not just contact)', () => {
    const r = turn(battle('singles', fill(set('charmander', '', ['tackle', 'tackle', 'tackle', 'tackle'])), fill(set('okidogi', 'toxic-chain', statusy('okidogi')))), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 0).status).toBe('poison');
    const r2 = turn(battle('singles', fill(set('charmander', '', ['secret-power', 'secret-power', 'secret-power', 'secret-power'])), fill(set('okidogi', 'toxic-chain', statusy('okidogi')))), [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 0).status).toBe('poison');
  });

  it('stench flinches on any damaging hit', () => {
    const r = turn(battle('singles', fill(set('stunky', 'stench', ['secret-power', 'secret-power', 'secret-power', 'secret-power'])), fill(set('snorlax', 'thick-fat', statusy('snorlax')))), [M(0)], [M(0)], forceSecondary);
    // the volatile is cleared at the end of the turn; assert on the event
    expect(of(r.events, 'flinch').some((e) => e.pos.side === 1)).toBe(true);
  });

  it('dancer copies dance moves from other creatures', () => {
    const quiverUser = Object.values(DEX.species).find((s: Species) => s.learnset.includes('quiver-dance'))!;
    expect(quiverUser.id).toBe('butterfree');
    const t0: TeamSet = {
      name: 'a',
      members: [
        { species: quiverUser.id, moves: ['quiver-dance', 'gust', 'gust', 'gust'], item: '', ability: '' },
        { species: 'snorlax', moves: ['rest', 'protect', 'tackle', 'protect'], item: '', ability: 'immunity' },
        { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: '', ability: '' },
        { species: 'gengar', moves: DEX.species['gengar']!.learnset.slice(0, 4), item: '', ability: 'levitate' },
        { species: 'alakazam', moves: DEX.species['alakazam']!.learnset.slice(0, 4), item: '', ability: '' },
        { species: 'venusaur', moves: DEX.species['venusaur']!.learnset.slice(0, 4), item: '', ability: '' },
      ],
    };
    const t1: TeamSet = {
      name: 'b',
      members: [
        { species: 'snorlax', moves: ['rest', 'protect', 'tackle', 'protect'], item: '', ability: 'immunity' },
        { species: 'oricorio-baile', moves: DEX.species['oricorio-baile']!.learnset.slice(0, 4), item: '', ability: 'dancer' },
        { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: '', ability: '' },
        { species: 'alakazam', moves: DEX.species['alakazam']!.learnset.slice(0, 4), item: '', ability: '' },
        { species: 'venusaur', moves: DEX.species['venusaur']!.learnset.slice(0, 4), item: '', ability: '' },
        { species: 'gengar', moves: DEX.species['gengar']!.learnset.slice(0, 4), item: '', ability: 'levitate' },
      ],
    };
    const r = turn(battle('doubles', t0, t1), [M(0), M(0)], [M(0), M(0)]);
    const dancer = active(r.state, 1, 1);
    expect(of(r.events, 'ability').some((e) => e.ability === 'dancer')).toBe(true);
    expect(dancer.boosts.spe).toBe(1); // copied Quiver Dance, exactly once
    expect(dancer.boosts.spa).toBe(1);
  });
});

describe('flag-based items', () => {
  it('punching glove boosts punch moves by 1.1x and removes their contact', () => {
    const move = flagMove('hitmonchan', '', 'punch');
    const t0 = fill(set('hitmonchan', '', [move, move, move, move]));
    t0.members[0].item = 'punching-glove';
    const boosted = leadDamage(t0, fill(set('snorlax', 'immunity')));
    const plain = leadDamage(set('hitmonchan', '', [move, move, move, move]), fill(set('snorlax', 'immunity')));
    expect(boosted).toBeGreaterThan(plain * 1.04);
    expect(boosted).toBeLessThan(plain * 1.16);
    // no contact: Flame Body cannot burn the puncher
    const tGlove = fill(set('hitmonchan', '', ['drain-punch', 'drain-punch', 'drain-punch', 'drain-punch']));
    tGlove.members[0].item = 'punching-glove';
    const r = turn(battle('singles', tGlove, fill(set('magmar', 'flame-body'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 0).status).toBeNull();
    const r2 = turn(battle('singles', fill(set('hitmonchan', '', ['drain-punch', 'drain-punch', 'drain-punch', 'drain-punch'])), fill(set('magmar', 'flame-body'))), [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 0).status).toBe('burn');
  });

  it('rocky helmet only triggers on contact', () => {
    const t1 = fill(set('togekiss', 'serene-grace', statusy('togekiss')));
    t1.members[0].item = 'rocky-helmet';
    const r = turn(battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), t1), [M(0)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.target.side === 0 && e.source === 'item')).toBe(false);
    const r2 = turn(battle('singles', fill(set('venusaur', '', ['tackle', 'tackle', 'tackle', 'tackle'])), t1), [M(0)], [M(0)]);
    expect(of(r2.events, 'damage').some((e) => e.target.side === 0 && e.source === 'item')).toBe(true);
  });

  it('sticky barb transfers on contact and chips its new holder', () => {
    const t1 = fill(set('togekiss', 'serene-grace', statusy('togekiss')));
    t1.members[0].item = 'sticky-barb';
    const r = turn(battle('singles', fill(set('venusaur', '', ['tackle', 'tackle', 'tackle', 'tackle'])), t1), [M(0)], [M(0)]);
    expect(active(r.state, 0).item).toBe('sticky-barb');
    expect(active(r.state, 1).item).toBeNull();
    expect(of(r.events, 'damage').some((e) => e.target.side === 0 && e.source === 'item')).toBe(true);
  });

  it('perish body spreads the count on contact only', () => {
    // Earthquake is physical but makes no contact; Shadow Claw is a contact move that hits Ghosts.
    const s = battle('singles', fill(set('venusaur', '', ['earthquake', 'earthquake', 'earthquake', 'earthquake'])), fill(set('cursola', 'perish-body', statusy('cursola'))));
    const target = active(s, 1);
    target.maxHp += 100; // survive so the ability can trigger
    target.hp = target.maxHp;
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).perishCount).toBe(0);
    const s2 = battle('singles', fill(set('gengar', 'levitate', ['shadow-claw', 'shadow-claw', 'shadow-claw', 'shadow-claw'])), fill(set('cursola', 'perish-body', statusy('cursola'))));
    const target2 = active(s2, 1);
    target2.maxHp += 100;
    target2.hp = target2.maxHp;
    const r2 = turn(s2, [M(0)], [M(0)], forceSecondary);
    // one turn has ticked by, so the 3-turn counts read 2 after the turn
    expect(active(r2.state, 0).perishCount).toBe(2);
    expect(active(r2.state, 1).perishCount).toBe(2);
  });
});
