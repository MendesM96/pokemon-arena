import { describe, expect, it } from 'vitest';
import { CREATURE_LIST, DEX, GENERATIONS, ITEMS, MOVES, generationOf } from '../src/data';
import { TYPES, type TypeName } from '../src/types';

const byId = Object.fromEntries(CREATURE_LIST.map((c) => [c.id, c]));

describe('creature data', () => {
  it('has all 1025 Gen 1-9 Pokémon with unique ids and names', () => {
    expect(CREATURE_LIST).toHaveLength(1025);
    expect(new Set(CREATURE_LIST.map((c) => c.id)).size).toBe(1025);
    expect(new Set(CREATURE_LIST.map((c) => c.name)).size).toBe(1025);
  });
  it('lists them in national dex order across the five generations', () => {
    expect(CREATURE_LIST.slice(0, 9).map((c) => c.id)).toEqual([
      'bulbasaur', 'ivysaur', 'venusaur', 'charmander', 'charmeleon', 'charizard', 'squirtle', 'wartortle', 'blastoise',
    ]);
    expect(CREATURE_LIST[150]!.id).toBe('mew');
    expect(CREATURE_LIST[151]!.id).toBe('chikorita'); // Johto
    expect(CREATURE_LIST[251]!.id).toBe('treecko'); // Hoenn
    expect(CREATURE_LIST[386]!.id).toBe('turtwig'); // Sinnoh
    expect(CREATURE_LIST[493]!.id).toBe('victini'); // Unova starts with Victini
    expect(CREATURE_LIST[494]!.id).toBe('snivy');
    expect(CREATURE_LIST[649]!.id).toBe('chespin'); // Kalos
    expect(CREATURE_LIST[721]!.id).toBe('rowlet'); // Alola
    expect(CREATURE_LIST[808]!.id).toBe('melmetal');
  });
  it.each(CREATURE_LIST.map((c) => [c.id, c] as const))('%s is well formed', (_id, c) => {
    expect(c.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(c.types.length).toBeGreaterThanOrEqual(1);
    expect(c.types.length).toBeLessThanOrEqual(2);
    expect(new Set(c.types).size).toBe(c.types.length);
    for (const t of c.types) expect(TYPES).toContain(t);
    for (const v of Object.values(c.baseStats)) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(255);
    }
    expect(Object.keys(c.baseStats).sort()).toEqual(['atk', 'def', 'hp', 'spa', 'spd', 'spe']);
    expect(c.learnset.length).toBeGreaterThanOrEqual(10);
    expect(new Set(c.learnset).size).toBe(c.learnset.length);
    for (const m of c.learnset) expect(MOVES[m], `${c.id} learns unknown move ${m}`).toBeDefined();
  });
  it('matches the real Kanto base stats and types (dataset spot checks)', () => {
    expect(byId['bulbasaur']!.types).toEqual(['Grass', 'Poison']);
    expect(byId['bulbasaur']!.baseStats).toEqual({ hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 });
    expect(byId['charizard']!.types).toEqual(['Fire', 'Flying']);
    expect(byId['charizard']!.baseStats).toEqual({ hp: 78, atk: 84, def: 78, spa: 109, spd: 85, spe: 100 });
    expect(byId['pikachu']!.baseStats).toEqual({ hp: 35, atk: 55, def: 40, spa: 50, spd: 50, spe: 90 });
    expect(byId['mewtwo']!.baseStats).toEqual({ hp: 106, atk: 110, def: 90, spa: 154, spd: 90, spe: 130 });
    expect(byId['magikarp']!.baseStats.hp).toBe(20);
    expect(byId['mew']!.baseStats).toEqual({ hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 });
  });
  it('uses the modern canonical types (Magnemite is Steel, Clefairy is Fairy)', () => {
    expect(byId['magnemite']!.types).toEqual(['Electric', 'Steel']);
    expect(byId['clefairy']!.types).toEqual(['Fairy']);
  });
  it('covers all 18 types (Gen 1 alone has no Dark-type Pokémon; later generations do)', () => {
    const seen = new Set(CREATURE_LIST.flatMap((c) => c.types));
    expect(seen.size).toBe(18);
    expect(byId['umbreon']!.types).toEqual(['Dark']);
    expect(byId['tyranitar']!.types).toEqual(['Rock', 'Dark']);
    // Dark moves exist in the game (Bite became Dark in later generations).
    expect(Object.values(MOVES).some((m) => m.type === 'Dark')).toBe(true);
  });
  it('uses real stats and types for later-generation species (dataset spot checks)', () => {
    expect(byId['tyranitar']!.baseStats).toEqual({ hp: 100, atk: 134, def: 110, spa: 95, spd: 100, spe: 61 });
    expect(byId['lugia']!.baseStats).toEqual({ hp: 106, atk: 90, def: 130, spa: 90, spd: 154, spe: 110 });
    expect(byId['garchomp']!.types).toEqual(['Dragon', 'Ground']);
    expect(byId['salamence']!.types).toEqual(['Dragon', 'Flying']);
  });
  it('uses authentic learnsets (spot checks, including later-game additions)', () => {
    expect(byId['charizard']!.learnset).toContain('flamethrower');
    expect(byId['squirtle']!.learnset).toContain('surf');
    expect(byId['pikachu']!.learnset).toContain('thunderbolt');
    expect(byId['magikarp']!.learnset).toContain('splash');
    expect(byId['mewtwo']!.learnset).toContain('psychic');
    // Later-generation additions: weather, protection and Fairy moves.
    expect(byId['charizard']!.learnset).toContain('sunny-day');
    expect(byId['blastoise']!.learnset).toContain('rain-dance');
    expect(byId['snorlax']!.learnset).toContain('protect');
    expect(byId['clefable']!.learnset).toContain('moonblast');
  });
  it('regions partition the roster in national dex order', () => {
    const id = (i: number) => CREATURE_LIST[i]!.id;
    expect(GENERATIONS.map((g) => g.name)).toEqual(['Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea']);
    expect(GENERATIONS[0]!.first).toBe(0);
    expect(id(GENERATIONS[0]!.first)).toBe('bulbasaur');
    expect(id(GENERATIONS[0]!.last)).toBe('mew');
    expect(id(GENERATIONS[1]!.first)).toBe('chikorita');
    expect(id(GENERATIONS[1]!.last)).toBe('celebi');
    expect(id(GENERATIONS[2]!.first)).toBe('treecko');
    expect(id(GENERATIONS[2]!.last)).toBe('deoxys-normal');
    expect(id(GENERATIONS[3]!.first)).toBe('turtwig');
    expect(id(GENERATIONS[3]!.last)).toBe('arceus');
    expect(id(GENERATIONS[4]!.first)).toBe('victini');
    expect(id(GENERATIONS[4]!.last)).toBe('genesect');
    expect(id(GENERATIONS[5]!.first)).toBe('chespin');
    expect(id(GENERATIONS[5]!.last)).toBe('volcanion');
    expect(id(GENERATIONS[6]!.first)).toBe('rowlet');
    expect(id(GENERATIONS[6]!.last)).toBe('melmetal');
    expect(id(GENERATIONS[7]!.first)).toBe('grookey');
    expect(id(GENERATIONS[7]!.last)).toBe('enamorus-incarnate');
    expect(id(GENERATIONS[8]!.first)).toBe('sprigatito');
    expect(id(GENERATIONS[8]!.last)).toBe('pecharunt');
    for (let i = 0; i < CREATURE_LIST.length; i++) expect(generationOf(i), `index ${i}`).not.toBeNull();
  });
});

describe('move data', () => {
  const moves = Object.values(MOVES);
  it('ids match keys and names are unique', () => {
    for (const [k, m] of Object.entries(MOVES)) expect(m.id).toBe(k);
    expect(new Set(moves.map((m) => m.name)).size).toBe(moves.length);
  });
  it.each(moves.map((m) => [m.id, m] as const))('%s is well formed', (_id, m) => {
    expect(TYPES).toContain(m.type);
    expect(['physical', 'special', 'status']).toContain(m.category);
    if (m.category === 'status') expect(m.power).toBe(0);
    else expect(m.power).toBeGreaterThan(0);
    if (m.accuracy !== true) {
      expect(m.accuracy).toBeGreaterThan(0);
      expect(m.accuracy).toBeLessThanOrEqual(100);
    }
    expect(m.pp).toBeGreaterThan(0);
    expect(['opponent', 'allOpponents', 'allAdjacent', 'self', 'ally', 'field', 'userSide', 'foeSide', 'userAndAllies']).toContain(m.target);
    if (m.target === 'field') expect(m.weather ?? m.field ?? m.special, `${m.id} needs an effect`).toBeDefined();
    if (m.target === 'userSide' || m.target === 'foeSide') expect(m.field ?? m.hazard ?? m.special ?? m.weather, `${m.id} needs an effect`).toBeDefined();
    if (m.statusChance !== undefined) {
      expect(m.statusChance).toBeGreaterThan(0);
      expect(m.statusChance).toBeLessThanOrEqual(100);
    }
  });
  it('every move is learnable by at least one creature', () => {
    const learnable = new Set(CREATURE_LIST.flatMap((c) => c.learnset));
    for (const m of moves) expect(learnable.has(m.id), `${m.id} is never learned`).toBe(true);
  });
  it('has the full modern move pool for the Kanto species', () => {
    expect(moves.length).toBeGreaterThanOrEqual(500);
    for (const id of ['tackle', 'ember', 'thunderbolt', 'psychic', 'earthquake', 'ice-beam', 'body-slam', 'hyper-beam', 'swords-dance',
      'dragon-dance', 'outrage', 'draco-meteor', 'dragon-pulse', 'shadow-ball', 'energy-ball', 'psyshock', 'quiver-dance']) {
      expect(MOVES[id], `${id} is missing`).toBeDefined();
    }
    // Dragonite's later-generation pool, the user's example
    expect(byId['dragonite']!.learnset).toContain('dragon-dance');
    expect(byId['dragonite']!.learnset).toContain('outrage');
    expect(byId['dragonite']!.learnset).toContain('draco-meteor');
    expect(byId['dragonite']!.learnset).toContain('dragon-pulse');
    expect(byId['gengar']!.learnset).toContain('shadow-ball');
    expect(byId['venusaur']!.learnset).toContain('energy-ball');
  });
  it('iconic moves use the real power/accuracy/PP', () => {
    expect(MOVES['flamethrower']!.power).toBe(90);
    expect(MOVES['flamethrower']!.pp).toBe(15);
    expect(MOVES['thunderbolt']!.status).toBe('paralysis');
    expect(MOVES['thunderbolt']!.statusChance).toBe(10);
    expect(MOVES['earthquake']!.target).toBe('allAdjacent');
    expect(MOVES['ice-beam']!.power).toBe(90);
    expect(MOVES['body-slam']!.power).toBe(85);
    expect(MOVES['hyper-beam']!.power).toBe(150);
    expect(MOVES['swords-dance']!.selfBoosts).toEqual({ atk: 2 });
    expect(MOVES['recover']!.heal).toBe(0.5);
    expect(MOVES['explosion']!.recoil).toBe(1);
  });
  it('includes protect, priority, spread, healing and weather moves', () => {
    expect(moves.some((m) => m.protect)).toBe(true);
    expect(moves.filter((m) => m.priority > 0 && m.power > 0).length).toBeGreaterThanOrEqual(5);
    expect(moves.filter((m) => m.target === 'allOpponents' && m.power > 0).length).toBeGreaterThanOrEqual(5);
    expect(moves.filter((m) => m.target === 'allAdjacent').length).toBeGreaterThanOrEqual(2);
    expect(moves.some((m) => m.heal && m.target === 'self')).toBe(true);
    expect(moves.some((m) => m.heal && m.target === 'ally')).toBe(true);
    expect(new Set(moves.map((m) => m.weather).filter(Boolean))).toEqual(new Set(['heatwave', 'downpour', 'duststorm', 'frostfall']));
    for (const st of ['burn', 'poison', 'paralysis', 'sleep', 'freeze']) expect(moves.some((m) => m.status === st)).toBe(true);
  });
});

describe('item data', () => {
  const items = Object.values(ITEMS);
  it('uses the real held items', () => {
    expect(items.length).toBeGreaterThanOrEqual(25);
    expect(new Set(items.map((i) => i.name)).size).toBe(items.length);
    for (const id of ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash', 'sitrus-berry', 'assault-vest', 'charcoal', 'mystic-water', 'magnet', 'miracle-seed', 'never-melt-ice', 'black-belt', 'poison-barb', 'soft-sand', 'sharp-beak', 'twisted-spoon', 'silver-powder', 'hard-stone', 'spell-tag', 'dragon-fang', 'black-glasses', 'metal-coat', 'pixie-plate']) {
      expect(ITEMS[id], `${id} is missing`).toBeDefined();
    }
  });
  it('maps them to the right engine effects', () => {
    expect(ITEMS['leftovers']!.effect).toEqual({ kind: 'residualHeal', fraction: 1 / 16 });
    expect(ITEMS['choice-band']!.effect).toEqual({ kind: 'choiceAtk', multiplier: 1.5 });
    expect(ITEMS['choice-specs']!.effect).toEqual({ kind: 'choiceSpa', multiplier: 1.5 });
    expect(ITEMS['choice-scarf']!.effect).toEqual({ kind: 'choiceSpe', multiplier: 1.5 });
    expect(ITEMS['life-orb']!.effect).toEqual({ kind: 'powerRecoil', multiplier: 1.3, recoil: 0.1 });
    expect(ITEMS['focus-sash']!.effect).toEqual({ kind: 'focusSurvive' });
    expect(ITEMS['sitrus-berry']!.effect).toEqual({ kind: 'pinchHeal', fraction: 0.25 });
    // Shell Bell heals 1/8 of the damage dealt (canon value, not the old 1/4).
    expect(ITEMS['shell-bell']!.effect).toEqual({ kind: 'shellBell', fraction: 1 / 8 });
    expect(ITEMS['shell-bell']!.description).toContain('1/8');
    expect(ITEMS['shell-bell']!.description).not.toContain('1/4');
    expect(ITEMS['assault-vest']!.effect).toEqual({ kind: 'assaultVest' });
  });
  it('groups every item into an editor category', () => {
    const cats = ['berries', 'choice', 'offense', 'defense', 'recovery', 'utility'] as const;
    for (const it of items) expect(cats, `${it.id} has no category`).toContain(it.category);
    expect(items.filter((i) => i.category === 'berries').length).toBeGreaterThanOrEqual(38);
    expect(items.filter((i) => i.category === 'choice').length).toBe(3);
    expect(items.filter((i) => i.category === 'offense').length).toBe(49); // 38 boosters + Life Orb, Expert Belt, bands, glasses, lens, claw, King's Rock, Razor Fang, Binding Band, Grip Claw, Punching Glove
  });
  it('has one or more 1.2x booster per type (classic items, plates and incenses)', () => {
    const boosters = items.filter((i) => i.effect.kind === 'typeBoost') as { effect: { type: TypeName; multiplier: number } }[];
    expect(boosters.length).toBeGreaterThanOrEqual(38);
    const perType = new Map<TypeName, number>();
    for (const b of boosters) {
      expect(b.effect.multiplier).toBe(1.2);
      perType.set(b.effect.type, (perType.get(b.effect.type) ?? 0) + 1);
    }
    expect([...perType.keys()].sort()).toEqual([...TYPES].sort());
    // Water/Psychic/Rock have booster + plate + incense; Fairy has plate + incense
    // (Pixie Plate is the classic Fairy booster).
    for (const t of ['Water', 'Psychic', 'Rock'] as TypeName[]) expect(perType.get(t)).toBe(3);
    expect(perType.get('Fairy')).toBe(2);
  });
  it('adds the full modern item set with exact triggers', () => {
    for (const id of ['rocky-helmet', 'focus-band', 'air-balloon', 'shell-bell', 'black-sludge', 'sticky-barb', 'flame-orb', 'toxic-orb',
      'white-herb', 'clear-amulet', 'covert-cloak', 'wide-lens', 'bright-powder', 'big-root', 'power-herb', 'weakness-policy',
      'lum-berry', 'oran-berry', 'leppa-berry', 'figy-berry', 'liechi-berry', 'custap-berry', 'enigma-berry', 'jaboca-berry', 'kee-berry',
      'occa-berry', 'babiri-berry', 'flame-plate', 'sea-incense', 'berry-juice', 'safety-goggles', 'razor-claw']) {
      expect(ITEMS[id], `${id} is missing`).toBeDefined();
    }
  });
});

describe('dex', () => {
  it('exposes species, moves and items', () => {
    expect(Object.keys(DEX.species)).toHaveLength(1025);
    expect(DEX.moves).toBe(MOVES);
  });
});
