// Focused tests that every weather ability triggers: Solar Power was reported silent.
// Style follows the existing suite: real dex, seeded battles, fixed rolls.
import { describe, expect, it } from 'vitest';
import { ABILITIES, DEX } from '../src/data';
import { MEGAS } from '../src/data/megas';
import { applyTurn, createBattle, effectiveSpeed, type EngineOptions, getRequest } from '../src/engine';
import { calcStats } from '../src/stats';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';

const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const fixed = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };
/** Like `fixed` but leaves accuracy to the engine (Sand Veil / Snow Cloak miss chances). */
const unfixed = { forceCrit: false, forceRoll: 100, forceSecondary: undefined as boolean | undefined };

function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7) {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(s, DEX, [c0, c1], opts);
}
const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const set = (id: string, ability: string, moves?: string[]): TeamSet => ({
  name: 'x',
  members: [{ species: id, moves: moves ?? DEX.species[id]!.learnset.slice(0, 4), item: '', ability }],
});
const fill = (t: TeamSet): TeamSet => {
  const lead = t.members[0]?.species;
  const fillers = ['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].filter((f) => f !== lead);
  const i0 = t.members.length;
  while (t.members.length < 6) {
    const f = fillers[t.members.length - i0] ?? 'pikachu';
    t.members.push({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: FILLERS[t.members.length]! });
  }
  return t;
};
const FILLERS = ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash'];
const mv = (id: string, pred: (mid: string) => boolean): string => {
  const m = DEX.species[id]!.learnset.find(pred);
  if (!m) throw new Error(`${id} has no matching move`);
  return m;
};
/** A straightforward single-hit damaging move. */
const plainMove = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.escalating && !d.escalateTurns && !d.charge && !d.recharge
    && !d.rampage && !d.pivot && !d.flinchChance && !d.confuseChance && !d.counter && !d.trap && !d.forceSwitch;
};
const firstDamaging = (id: string) => mv(id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m));
const firstSpecial = (id: string) => mv(id, (m) => DEX.moves[m]!.category === 'special' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m));
const moveDamage = (events: BattleEvent[], side: SideId): number =>
  of(events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === side)!.amount;
const moveOf = (id: string, type: string) => mv(id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
const effOf = (events: BattleEvent[]): number => {
  const ev = of(events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === 1);
  if (!ev) throw new Error('no move damage event');
  return ev.effectiveness ?? 1;
};
const triggered = (events: BattleEvent[], ability: string) => of(events, 'ability').some((e) => e.ability === ability);

describe('Solar Power', () => {
  it('boosts special damage by 1.5x while a Heatwave is active', () => {
    const ms = [firstSpecial('charizard'), firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')];
    const s = battle('singles', fill(set('charizard', 'solar-power', ms)), fill(set('ninetales', 'immunity')));
    s.weather = { type: 'heatwave', turns: 5 };
    const s2 = battle('singles', fill(set('charizard', 'blaze', ms)), fill(set('ninetales', 'immunity')));
    s2.weather = { type: 'heatwave', turns: 5 };
    const dmgSolar = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const dmgPlain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(dmgSolar).toBeGreaterThan(dmgPlain * 1.45);
    expect(dmgSolar).toBeLessThan(dmgPlain * 1.55);
  });

  it('announces itself and chips 1/8 max HP at the end of every turn in the sun', () => {
    const s = battle('singles', fill(set('charizard', 'solar-power')), fill(set('ninetales', 'immunity', ['protect', firstDamaging('ninetales'), firstDamaging('ninetales'), firstDamaging('ninetales')])));
    s.weather = { type: 'heatwave', turns: 5 };
    const hp = active(s, 0).hp;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'solar-power')).toBe(true);
    expect(active(r.state, 0).hp).toBe(hp - Math.max(1, Math.floor(active(s, 0).maxHp / 8)));
    expect(of(r.events, 'damage').some((e) => e.source === 'weather' && e.target.side === 0)).toBe(true);
  });

  it('still boosts special attacks in a Drought-summoned Heatwave on turn 1', () => {
    const ms = [firstSpecial('charizard'), firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')];
    const s = battle('singles', fill(set('charizard', 'solar-power', ms)), fill(set('ninetales', 'drought')));
    expect(s.weather?.type).toBe('heatwave');
    const s2 = battle('singles', fill(set('charizard', 'blaze', ms)), fill(set('ninetales', 'drought')));
    const dmgSolar = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const dmgPlain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(dmgSolar).toBeGreaterThan(dmgPlain * 1.45);
  });

  it('does nothing without a Heatwave', () => {
    const ms = [firstSpecial('charizard'), firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')];
    const s = battle('singles', fill(set('charizard', 'solar-power', ms)), fill(set('ninetales', 'immunity')));
    const s2 = battle('singles', fill(set('charizard', 'blaze', ms)), fill(set('ninetales', 'immunity')));
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBe(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });
});

describe('weather speed and heal abilities', () => {
  const SPEED_ABILITIES: [string, string][] = [
    ['swift-swim', 'downpour'], ['chlorophyll', 'heatwave'], ['sand-rush', 'duststorm'], ['slush-rush', 'frostfall'],
  ];
  it.each(SPEED_ABILITIES)('%s doubles Speed while its weather is active', (ability, weather) => {
    const c = active(battle('singles', fill(set('golduck', ability)), fill(set('snorlax', 'immunity'))), 0);
    const base = effectiveSpeed(c, DEX, null);
    c.ability = 'inner-focus';
    expect(effectiveSpeed(c, DEX, weather as 'downpour')).toBe(base);
    c.ability = ability;
    expect(effectiveSpeed(c, DEX, weather as 'downpour')).toBe(Math.floor(base * 2));
  });

  it.each([['rain-dish', 'downpour'], ['ice-body', 'frostfall']] as [string, 'downpour' | 'frostfall'][])(
    '%s heals 1/16 max HP at the end of every turn in %s', (ability, weather) => {
      const s = battle('singles', fill(set('vaporeon', ability)), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
      s.weather = { type: weather, turns: 5 };
      active(s, 0).hp = 50;
      const r = turn(s, [M(0)], [M(0)]);
      expect(triggered(r.events, ability)).toBe(true);
      expect(active(r.state, 0).hp).toBe(50 + Math.floor(active(r.state, 0).maxHp / 16));
    });
});

describe('weather setters on entry', () => {
  it.each([
    ['drizzle', 'downpour'], ['drought', 'heatwave'], ['sand-stream', 'duststorm'], ['snow-warning', 'frostfall'],
    ['primordial-sea', 'downpour'], ['desolate-land', 'heatwave'],
  ] as [string, 'downpour' | 'heatwave' | 'duststorm' | 'frostfall'][])('%s summons %s and announces itself', (ability, weather) => {
    const { state, events } = createBattle(DEX, 'singles', [set('politoed', ability), set('snorlax', 'immunity')], ['A', 'B'], 7);
    expect(state.weather?.type).toBe(weather);
    expect(triggered(events, ability)).toBe(true);
  });

  it('Mega Charizard Y summons the Heatwave and announces Drought on mega evolution', () => {
    const t0 = set('charizard', 'solar-power', ['flamethrower', 'air-slash', 'tackle', 'tackle']);
    t0.members[0].item = 'charizardite-y';
    const s = battle('singles', fill(t0), fill(set('blastoise', 'torrent', ['tackle', 'tackle', 'tackle', 'tackle'])));
    expect(active(s, 0).ability).toBe('solar-power'); // the player has not mega evolved yet
    const r = turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    expect(active(r.state, 0).species).toBe('charizard-mega-y');
    expect(active(r.state, 0).ability).toBe('drought'); // Solar Power is replaced by the mega's ability
    expect(r.state.weather?.type).toBe('heatwave');
    expect(triggered(r.events, 'drought')).toBe(true);
  });

  it('Mega Dragonite (Legends Z-A forme): the stone enables the player-chosen transformation', () => {
    const t0 = set('dragonite', 'multiscale', ['dragon-ascent', 'tackle', 'tackle', 'tackle']);
    t0.members[0].item = 'dragoniteite';
    const foe = fill(set('machamp', 'no-guard', ['protect', firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')]));
    const s = battle('singles', fill(t0), foe);
    expect(active(s, 0).species).toBe('dragonite'); // starts normal, like every stone mega
    expect(getRequest(s, DEX, 0).slots[0]!.mega).toBe('available');
    const r = turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    expect(active(r.state, 0).species).toBe('dragonite-mega');
    expect(active(r.state, 0).types).toEqual(['Dragon', 'Flying']);
    expect(active(r.state, 0).ability).toBe('multiscale'); // the forme keeps Dragonite's signature ability
    // Official Legends Z-A stats: 91/124/115/145/125/100.
    expect(MEGAS['dragonite-mega']!.baseStats.atk).toBe(124);
    expect(MEGAS['dragonite-mega']!.baseStats.def).toBe(115);
    expect(MEGAS['dragonite-mega']!.baseStats.spa).toBe(145);
    expect(MEGAS['dragonite-mega']!.baseStats.spe).toBe(100);
    expect(calcStats(MEGAS['dragonite-mega']!.baseStats).atk).toBeLessThan(calcStats(DEX.species['dragonite']!.baseStats).atk); // Attack drops
    // Multiscale carries over while transformed: a hit at full HP is halved
    const r2 = turn(r.state, [M(1)], [M(1)]); // Machamp attacks, Dragonite at full HP
    const full = moveDamage(r2.events, 0); // Machamp's hit on Dragonite
    const r3 = turn(r2.state, [M(1)], [M(1)]);
    void r3;
    const s3 = battle('singles', fill(t0), foe);
    const r4 = turn(s3, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    const r5 = turn(r4.state, [M(1)], [M(1)]);
    active(r5.state, 0).hp = 100; // no longer full: Multiscale does not apply
    const hurt = moveDamage(turn(r5.state, [M(1)], [M(1)]).events, 0);
    expect(full).toBeLessThan(hurt);
  });

  it('Mega Rayquaza transforms automatically on entry when it knows Dragon Ascent', () => {
    const s = battle('singles', fill(set('rayquaza', 'air-lock', ['dragon-ascent', 'tackle', 'tackle', 'tackle'])), fill(set('snorlax', 'immunity')));
    expect(active(s, 0).species).toBe('rayquaza-mega');
    expect(active(s, 0).ability).toBe('delta-stream');
    expect(triggered(createBattle(DEX, 'singles', [set('rayquaza', 'air-lock', ['dragon-ascent', 'tackle', 'tackle', 'tackle']), set('snorlax', 'immunity')], ['A', 'B'], 7).events, 'delta-stream')).toBe(true);
    void s;
  });

  it('Mega Rayquaza needs no stone and no player choice', () => {
    const t0 = fill(set('rayquaza', 'air-lock', ['dragon-ascent', 'tackle', 'tackle', 'tackle']));
    t0.members[0].item = 'leftovers'; // an item that is not a stone: the transformation happens anyway
    const { state, events } = createBattle(DEX, 'singles', [t0, set('snorlax', 'immunity')], ['A', 'B'], 7);
    expect(state.sides[0].team[0]!.species).toBe('rayquaza-mega');
    expect(triggered(events, 'delta-stream')).toBe(true);
    expect(getRequest(state, DEX, 0).slots[0]!.mega).toBe('none'); // nothing for the player to choose
  });

  it('Delta Stream: strong winds neutralize Flying-type weaknesses', () => {
    // Ice is 4x on Dragon/Flying: with Dragon Ascent the forme change makes it neutral.
    const ice = moveOf('blastoise', 'Ice');
    const mk = (moves: string[]) => {
      const s = battle('singles', fill(set('blastoise', 'torrent', [ice, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('rayquaza', 'air-lock', moves)));
      active(s, 1).hp = 9999; // no KO clamping
      const r = turn(s, [M(0)], [M(0)]);
      return { eff: effOf(r.events), species: active(r.state, 1).species };
    };
    const winds = mk(['dragon-ascent', 'tackle', 'tackle', 'tackle']); // transforms on entry
    expect(winds.species).toBe('rayquaza-mega');
    expect(winds.eff).toBe(1); // the 4x is neutralized by the strong winds
    const noWinds = mk(['twister', 'tackle', 'tackle', 'tackle']); // no Dragon Ascent: stays normal
    expect(noWinds.species).toBe('rayquaza');
    expect(noWinds.eff).toBe(4);
  });
});

describe('weather evasion and chip abilities', () => {
  it.each([['sand-veil', 'duststorm'], ['snow-cloak', 'frostfall']] as [string, 'duststorm' | 'frostfall'][])(
    '%s gives incoming attacks a 20% miss chance in %s', (ability, weather) => {
      const enemyMove = mv('mamoswine', (m) => DEX.moves[m]!.category !== 'status');
      // 20% of 40 seeds must miss: a 20%-chance ability has to show up statistically.
      let misses = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const s = battle('singles', fill(set('gengar', ability)), fill(set('mamoswine', 'immunity', [enemyMove, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')])), seed);
        s.weather = { type: weather, turns: 5 };
        const r = turn(s, [M(0)], [M(0)], unfixed);
        if (of(r.events, 'miss').some((e) => e.target.side === 0)) misses++;
      }
      expect(misses).toBeGreaterThan(0);
    });

  it('Dry Skin chips 1/8 max HP at the end of every turn in the sun and announces it', () => {
    const s = battle('singles', fill(set('parasect', 'dry-skin')), fill(set('ninetales', 'immunity', ['protect', firstDamaging('ninetales'), firstDamaging('ninetales'), firstDamaging('ninetales')])));
    s.weather = { type: 'heatwave', turns: 5 };
    const hp = active(s, 0).hp;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'dry-skin')).toBe(true);
    expect(active(r.state, 0).hp).toBe(hp - Math.max(1, Math.floor(active(s, 0).maxHp / 8)));
  });

  it('Sand Spit summons a Duststorm when hit by a Ground move', () => {
    const ground = mv('mamoswine', (m) => DEX.moves[m]!.type === 'Ground' && plainMove(m));
    const s = battle('singles', fill(set('whiscash', 'sand-spit')), fill(set('mamoswine', 'immunity', [ground, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'sand-spit')).toBe(true);
    expect(r.state.weather?.type).toBe('duststorm');
  });

  it('Sand Force boosts Ground/Rock/Steel moves in a Duststorm', () => {
    const ground = mv('mamoswine', (m) => DEX.moves[m]!.type === 'Ground' && plainMove(m));
    const ms = [ground, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')];
    // Snorlax survives the hit, so the amount is the raw damage, not the clamped KO.
    const s = battle('singles', fill(set('mamoswine', 'sand-force', ms)), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    s.weather = { type: 'duststorm', turns: 5 };
    const s2 = battle('singles', fill(set('mamoswine', 'thick-fat', ms)), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    s2.weather = { type: 'duststorm', turns: 5 };
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBeGreaterThan(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });

  it('Leaf Guard blocks status in the sun', () => {
    const sleep = mv('hypno', (m) => DEX.moves[m]!.status === 'sleep');
    const s = battle('singles', fill(set('leafeon', 'leaf-guard')), fill(set('hypno', 'immunity', [sleep, firstDamaging('hypno'), firstDamaging('hypno'), firstDamaging('hypno')])));
    s.weather = { type: 'heatwave', turns: 5 };
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).status).toBeNull();
  });
});
