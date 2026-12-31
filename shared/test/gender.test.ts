// The gender system: species gender data (PokeAPI gender rates + the stat-split female formes),
// gender validation, forme selection (stats/abilities follow the chosen gender), and the
// gender-dependent mechanics — Attract, Cute Charm and Rivalry (cited per Bulbapedia).
// Style follows the existing suite: real dex, seeded battles, fixed rolls.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { GENDER_FORMES, GENDER_FORME_SPECIES, GENDER_RATES, genderFormeSpecies, genderRejection, hasGender, hasGenderChoice, impliedGender } from '../src/data/genders';
import { MEGAS } from '../src/data/megas';
import { calcDamage, type DamageCombatant } from '../src/damage';
import { applyTurn, buildCreature, createBattle, type EngineOptions } from '../src/engine';
import { calcStats } from '../src/stats';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';
import { validateTeam } from '../src/validate';

const M = (move: number, target?: number): SideChoice => [{ type: 'move', move, target }];
const fixed = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined } satisfies EngineOptions;
function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7) {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  const r = applyTurn(s, DEX, [c0, c1], opts);
  Object.assign(s, r.state); // keep the caller's handle pointing at the post-turn state
  return r.events;
}
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const moveIndex = (id: string, learnset: string[]): number => {
  const i = learnset.indexOf(id);
  if (i < 0 || i > 3) throw new Error(`${id} must be one of the first four moves`);
  return i;
};
/** A 6-slot team whose first member carries the given gender (fillers use distinct items). */
const FILLERS = ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash'];
const teamWith = (species: string, gender?: 'M' | 'F', moves?: string[], ability?: string): TeamSet => ({
  name: 'x',
  members: [
    { species, moves: moves ?? DEX.species[species]!.learnset.slice(0, 4), item: 'focus-sash', ability, gender },
    ...['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].map((f, i) => ({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: FILLERS[i]! })),
  ],
});

// ---------------------------------------------------------------- data

describe('gender data (PokeAPI csv + female formes)', () => {
  it('carries the PokeAPI gender_rate for sample species', () => {
    expect(GENDER_RATES['porygon']).toBe(-1);
    expect(GENDER_RATES['magnemite']).toBe(-1);
    expect(GENDER_RATES['starmie']).toBe(-1);
    expect(GENDER_RATES['tauros']).toBe(0); // male-only
    expect(GENDER_RATES['miltank']).toBe(8); // female-only
    expect(GENDER_RATES['pikachu']).toBe(4); // both genders
    // The four stat-split species (their default formes are the dex entries).
    expect(GENDER_RATES['basculegion-male']).toBe(4);
    expect(GENDER_RATES['indeedee-male']).toBe(4);
    expect(GENDER_RATES['meowstic-male']).toBe(4);
    expect(GENDER_RATES['oinkologne-male']).toBe(0); // CSV species rate; the forme species offer both
  });

  it('maps every stat-split species to both formes', () => {
    expect(GENDER_FORMES['basculegion-male']).toEqual({ m: 'basculegion-male', f: 'basculegion-female' });
    expect(GENDER_FORMES['indeedee-male']).toEqual({ m: 'indeedee-male', f: 'indeedee-female' });
    expect(GENDER_FORMES['meowstic-male']).toEqual({ m: 'meowstic-male', f: 'meowstic-female' });
    expect(GENDER_FORMES['oinkologne-male']).toEqual({ m: 'oinkologne-male', f: 'oinkologne-female' });
  });

  it('has the four female formes with their official stats (PokeAPI formes 10025/10186/10248/10254)', () => {
    // Cited: PokeAPI pokemon_stats.csv (forme ids 10025, 10186, 10248, 10254), cross-checked
    // against Bulbapedia. Order: hp / atk / def / spa / spd / spe.
    expect(GENDER_FORME_SPECIES['basculegion-female']!.baseStats).toEqual({ hp: 120, atk: 92, def: 65, spa: 100, spd: 75, spe: 78 });
    expect(GENDER_FORME_SPECIES['basculegion-female']!.types).toEqual(['Water', 'Ghost']);
    expect(GENDER_FORME_SPECIES['indeedee-female']!.baseStats).toEqual({ hp: 70, atk: 55, def: 65, spa: 95, spd: 105, spe: 85 });
    expect(GENDER_FORME_SPECIES['indeedee-female']!.types).toEqual(['Psychic', 'Normal']);
    expect(GENDER_FORME_SPECIES['meowstic-female']!.baseStats).toEqual({ hp: 74, atk: 48, def: 76, spa: 83, spd: 81, spe: 104 });
    expect(GENDER_FORME_SPECIES['oinkologne-female']!.baseStats).toEqual({ hp: 110, atk: 90, def: 70, spa: 59, spd: 90, spe: 65 });
    // Official abilities: Meowstic ♀ swaps the male's Prankster for Competitive; Indeedee ♀ swaps
    // Inner Focus for Own Tempo; Oinkologne ♀ swaps Lingering Aroma for Aroma Veil.
    expect(GENDER_FORME_SPECIES['meowstic-female']!.abilities).toEqual(['keen-eye', 'infiltrator', 'competitive']);
    expect(GENDER_FORME_SPECIES['indeedee-female']!.abilities).toEqual(['own-tempo', 'synchronize', 'psychic-surge']);
    expect(GENDER_FORME_SPECIES['basculegion-female']!.abilities).toEqual(['swift-swim', 'adaptability', 'mold-breaker']);
    expect(GENDER_FORME_SPECIES['oinkologne-female']!.abilities).toEqual(['aroma-veil', 'gluttony', 'thick-fat']);
  });

  it('the male dex entry keeps the species-level gender metadata', () => {
    expect(DEX.species['basculegion-male']!.genderRate).toBe(4);
    expect(DEX.species['basculegion-male']!.genderFormes).toEqual({ m: 'basculegion-male', f: 'basculegion-female' });
    expect(DEX.species['porygon']!.genderRate).toBe(-1);
  });

  it('no Mega Evolution applies to a gender-forme species', () => {
    const bases = new Set(Object.values(MEGAS).map((m) => m.base));
    for (const id of Object.keys(GENDER_FORMES)) expect(bases.has(id)).toBe(false);
  });

  it('offers a gender choice exactly where one is meaningful', () => {
    expect(hasGenderChoice('basculegion-male')).toBe(true);
    expect(hasGenderChoice('oinkologne-male')).toBe(true);
    expect(hasGenderChoice('pikachu')).toBe(true);
    expect(hasGenderChoice('porygon')).toBe(false); // genderless
    expect(hasGenderChoice('tauros')).toBe(false); // male-only: nothing to choose
    expect(hasGenderChoice('miltank')).toBe(false); // female-only
  });

  it('mono-gender species imply their only gender; both-gender and genderless species do not', () => {
    expect(impliedGender('gallade')).toBe('M');
    expect(impliedGender('tauros')).toBe('M');
    expect(impliedGender('volbeat')).toBe('M');
    expect(impliedGender('miltank')).toBe('F');
    expect(impliedGender('cresselia')).toBe('F');
    expect(impliedGender('froslass')).toBe('F');
    expect(impliedGender('pikachu')).toBeUndefined();
    expect(impliedGender('porygon')).toBeUndefined();
    // Stat-forme species always offer both (Oinkologne's CSV rate is 0 despite the ♀ forme).
    expect(impliedGender('oinkologne-male')).toBeUndefined();
    expect(impliedGender('basculegion-male')).toBeUndefined();
  });

  it('hasGender covers every species the editor shows a picker for', () => {
    expect(hasGender('gallade')).toBe(true);
    expect(hasGender('miltank')).toBe(true);
    expect(hasGender('pikachu')).toBe(true);
    expect(hasGender('porygon')).toBe(false);
  });
});

// ---------------------------------------------------------------- validation

describe('gender validation', () => {
  // A full, valid 6-slot team; slot 0 carries the gender/ability under test.
  const v = (gender?: 'M' | 'F', species = 'basculegion-male', ability?: string) =>
    validateTeam(DEX, teamWith(species, gender, undefined, ability));

  it('accepts M and F on a gender-forme species', () => {
    expect(v('M').ok).toBe(true);
    expect(v('F').ok).toBe(true);
    expect(v(undefined).ok).toBe(true); // old teams: no gender, still valid
  });

  it('rejects a gender on a genderless species', () => {
    expect(v('F', 'porygon').ok).toBe(false);
    expect(v('M', 'magnemite').ok).toBe(false);
    const r = v('F', 'porygon');
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/has no gender/);
  });

  it('rejects the wrong gender on mono-gender species', () => {
    expect(v('F', 'tauros').ok).toBe(false);
    expect(v('M', 'tauros').ok).toBe(true);
    expect(v('M', 'miltank').ok).toBe(false);
    expect(v('F', 'miltank').ok).toBe(true);
  });

  it('validates the ability against the gender-selected forme', () => {
    // Meowstic ♀ has Competitive (not Prankster); the male keeps Prankster.
    expect(v('F', 'meowstic-male', 'competitive').ok).toBe(true);
    expect(v('F', 'meowstic-male', 'prankster').ok).toBe(false);
    expect(v('M', 'meowstic-male', 'prankster').ok).toBe(true);
    // Oinkologne ♀ has Aroma Veil (not Lingering Aroma).
    expect(v('F', 'oinkologne-male', 'aroma-veil').ok).toBe(true);
    expect(v('F', 'oinkologne-male', 'lingering-aroma').ok).toBe(false);
  });

  it('garbage gender values are dropped, not rejected', () => {
    const t = teamWith('basculegion-male');
    t.members[0]!.gender = 'X' as unknown as 'M' | 'F';
    const r = validateTeam(DEX, t);
    expect(r.ok).toBe(true);
    expect(r.ok && r.team.members[0]!.gender).toBeUndefined();
  });
});

// ---------------------------------------------------------------- forme selection

describe('gender selects the forme (stats/abilities)', () => {
  it('an F Basculegion builds with the female forme\'s stats and keeps its dex species id', () => {
    const c = buildCreature(DEX, teamWith('basculegion-male', 'F').members[0]!, 0, 0);
    expect(c.gender).toBe('F');
    expect(c.species).toBe('basculegion-male');
    expect(c.name).toBe('Basculegion');
    expect(c.types).toEqual(['Water', 'Ghost']);
    // Lv50, IV 31, no EVs, neutral nature (calcStats): ♀ 120/92/65/100/75/78.
    expect(c.stats).toEqual(calcStats({ hp: 120, atk: 92, def: 65, spa: 100, spd: 75, spe: 78 }, 50));
    expect(c.stats.atk).toBe(112); // ♀ Atk 92 → 112 at Lv50 (the male's is 132)
    expect(c.weight).toBe(110);
  });

  it('an M Basculegion plays exactly like the species entry', () => {
    const male = teamWith('basculegion-male', 'M').members[0]!;
    const old = teamWith('basculegion-male', undefined).members[0]!;
    const m = buildCreature(DEX, male, 0, 0);
    const o = buildCreature(DEX, old, 0, 0);
    expect(m.stats).toEqual(o.stats);
    expect(m.stats).toEqual(calcStats(DEX.species['basculegion-male']!.baseStats, 50));
  });

  it('an F Meowstic gets the female ability pool', () => {
    const set = { species: 'meowstic-male', moves: DEX.species['meowstic-male']!.learnset.slice(0, 4), item: '', ability: 'competitive', gender: 'F' as const };
    const c = buildCreature(DEX, set, 0, 0);
    expect(c.ability).toBe('competitive');
    // The female forme keeps the male forme's base stats: identical Lv50 stats.
    expect(c.stats).toEqual(calcStats(DEX.species['meowstic-male']!.baseStats, 50));
  });

  it('a cosmetic gender (Frillish) resolves to the species itself — stats unchanged', () => {
    const sp = genderFormeSpecies(DEX, 'frillish-male', 'F');
    expect(sp).toBe(DEX.species['frillish-male']);
    expect(genderRejection('frillish-male', 'F')).toBeNull();
  });
});

// ---------------------------------------------------------------- Attract

describe('Attract gender gate (seeded)', () => {
  const movesFor = (species: string): string[] => {
    const learn = DEX.species[species]!.learnset;
    if (!learn.includes('attract')) throw new Error(`${species} cannot learn attract`);
    return ['attract', ...learn.filter((m) => m !== 'attract').slice(0, 3)];
  };
  /** machamp (Speed 55) outspeeds snorlax (30): attract is applied on turn 1. */
  const attractState = () => battle('singles',
    teamWith('machamp', undefined, movesFor('machamp')),
    teamWith('snorlax', undefined, movesFor('snorlax')), 7);

  it('lands on an opposite-gender target', () => {
    const s = attractState();
    active(s, 0).gender = 'M';
    active(s, 1).gender = 'F';
    turn(s, M(0), M(0));
    expect(active(s, 1).infatuatedBy).toBe(active(s, 0).uid);
  });

  it('fails on a same-gender target', () => {
    const s = attractState();
    active(s, 0).gender = 'M';
    active(s, 1).gender = 'M';
    turn(s, M(0), M(0));
    expect(active(s, 1).infatuatedBy).toBeNull();
  });

  it('fails when the target is genderless (genderless species, or an old team without genders)', () => {
    const s = attractState();
    active(s, 0).gender = 'M';
    turn(s, M(0), M(0)); // target keeps no gender
    expect(active(s, 1).infatuatedBy).toBeNull();
  });

  it('fails when the user is genderless', () => {
    const s = attractState();
    active(s, 1).gender = 'F';
    turn(s, M(0), M(0)); // user keeps no gender
    expect(active(s, 1).infatuatedBy).toBeNull();
  });

  it('still respects Oblivious (official immune), on top of the gender gate', () => {
    const s = attractState();
    active(s, 0).gender = 'M';
    active(s, 1).gender = 'F';
    active(s, 1).ability = 'oblivious';
    turn(s, M(0), M(0));
    expect(active(s, 1).infatuatedBy).toBeNull();
  });
});

// ---------------------------------------------------------------- Cute Charm

describe('Cute Charm (30% on contact, opposite genders only)', () => {
  const contactMoves = (species: string): string[] => {
    const learn = DEX.species[species]!.learnset;
    const mv = learn.find((id) => DEX.moves[id]!.power && DEX.moves[id]!.flags?.includes('contact') && !DEX.moves[id]!.status);
    if (!mv) throw new Error(`${species} has no contact move`);
    return [mv, ...learn.filter((m) => m !== mv).slice(0, 3)];
  };
  /** machamp attacks first; the defender holds Cute Charm (skitty's ability). */
  const charmState = () => battle('singles',
    teamWith('machamp', undefined, contactMoves('machamp')),
    teamWith('skitty', undefined, DEX.species['skitty']!.learnset.slice(0, 4), 'cute-charm'), 7);

  it('infatuates an opposite-gender attacker on a contact hit', () => {
    const s = charmState();
    active(s, 0).gender = 'M';
    active(s, 1).gender = 'F';
    turn(s, M(0), M(0), { ...fixed, forceSecondary: true });
    expect(active(s, 0).infatuatedBy).toBe(active(s, 1).uid);
  });

  it('never triggers on a same-gender or genderless attacker', () => {
    const s = charmState();
    active(s, 0).gender = 'M';
    active(s, 1).gender = 'M';
    turn(s, M(0), M(0), { ...fixed, forceSecondary: true });
    expect(active(s, 0).infatuatedBy).toBeNull();
    const s2 = charmState();
    active(s2, 1).gender = 'F';
    turn(s2, M(0), M(0), { ...fixed, forceSecondary: true }); // attacker genderless
    expect(active(s2, 0).infatuatedBy).toBeNull();
  });
});

// ---------------------------------------------------------------- Rivalry

describe('Rivalry damage modifier (Bulbapedia: x1.25 same gender, x0.75 opposite, x1 genderless)', () => {
  // Earthquake (power 100): x1.25 → exactly 125, x0.75 → exactly 75, so every step of the
  // engine's floored formula stays integral and the ratios are verifiable to the unit.
  // Water on both sides: no STAB for a Ground move, and Ground vs Water is x1.
  const move = DEX.moves['earthquake']!;
  const combatant = (ability: string, gender?: 'M' | 'F'): DamageCombatant => ({
    level: 50,
    types: ['Water'],
    stats: { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
    boosts: { atk: 0, def: 0, spa: 0, spd: 0 },
    status: null,
    item: null,
    ability,
    gender,
  });
  const dmg = (userAbility: string, u?: 'M' | 'F', t?: 'M' | 'F') => calcDamage({
    attacker: combatant(userAbility, u),
    defender: combatant('', t),
    move,
    crit: false,
    roll: 100,
    spread: false,
    weather: null,
  }).damage;

  // Derivation: Rivalry multiplies the MOVE POWER first (the engine's power-modifier block,
  // floored), then the standard formula: base = floor((floor(2*50/5)+2) * power * A / D / 50) + 2
  // with A = D = 100 (no stages), roll 100, no STAB, x1 type.
  //   no Rivalry:  power 100 → floor(22*100/50) + 2 = 46
  //   same gender: power 125 → floor(22*125/50) + 2 = 57  (= the x1.25 rule)
  //   opposite:    power 75  → floor(22*75/50)  + 2 = 35  (= the x0.75 rule)
  it('deals exactly x1.25 damage against the same gender', () => {
    expect(dmg('rivalry', 'M', 'M')).toBe(57);
    expect(dmg('', 'M', 'M')).toBe(46);
  });
  it('deals exactly x0.75 damage against the opposite gender', () => {
    expect(dmg('rivalry', 'M', 'F')).toBe(35);
  });
  it('deals normal damage when either side is genderless', () => {
    expect(dmg('rivalry', 'M', undefined)).toBe(46);
    expect(dmg('rivalry', undefined, 'F')).toBe(46);
  });
});
