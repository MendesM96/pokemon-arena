// Deep Night and Fog: content is gated by the custom-mechanics rule; effects key on the weather.
import { describe, expect, it } from 'vitest';
import { DEX, NO_RULES, WEATHER_ADDITIONS, applyTurn, createBattle, dexFor, effectiveSpeed } from '../src';
import type { BattleState, EngineOptions, SideChoice, TeamMemberSet, TeamSet, WeatherName } from '../src';

const dex = dexFor(DEX, { ...NO_RULES, customMechanics: true });
const OPTS: EngineOptions = { forceHit: true, forceCrit: false, forceRoll: 100, forceSecondary: false, forceStatusAct: true };
const m = (species: string, moves: string[], ability = ''): TeamMemberSet => ({ species, moves, item: '', ability });
const team = (...members: TeamMemberSet[]): TeamSet => ({ name: 't', members });
const use = (move: number): SideChoice => [{ type: 'move', move }];
const lead = (s: BattleState, side: 0 | 1) => s.sides[side].team[s.sides[side].active[0]!]!;
const start = (a: TeamMemberSet, b: TeamMemberSet, bench = m('blissey', ['protect'])) =>
  createBattle(dex, 'singles', [team(a, bench), team(b, m('blissey', ['protect']))], ['A', 'B'], 5).state;
const weather = (type: WeatherName) => ({ type, turns: 5 });
const hit = (s: BattleState, w: WeatherName | null) => {
  s.weather = w ? weather(w) : null;
  const before = lead(s, 1).hp;
  return before - lead(applyTurn(s, dex, [use(0), use(0)], OPTS).state, 1).hp;
};

describe('Night and Fog', () => {
  it('every addition names a real species, absent until the rule is on', () => {
    for (const [id, add] of Object.entries(WEATHER_ADDITIONS)) {
      expect(DEX.species[id], id).toBeDefined();
      for (const a of add.abilities ?? []) expect(dex.species[id]!.abilities).toContain(a);
      for (const mv of add.moves ?? []) expect(dex.species[id]!.learnset).toContain(mv);
    }
    expect(DEX.moves['moonless-sky']).toBeUndefined();
    expect(DEX.species.umbreon!.abilities).not.toContain('nightfall');
  });

  it('abilities and moves start the weathers', () => {
    expect(start(m('umbreon', ['protect'], 'nightfall'), m('snorlax', ['rest'])).weather?.type).toBe('deepnight');
    expect(start(m('mismagius', ['protect'], 'haunting-mist'), m('snorlax', ['rest'])).weather?.type).toBe('fog');
    for (const [species, move, expected] of [['absol', 'moonless-sky', 'deepnight'], ['misdreavus', 'grave-mist', 'fog']] as const) {
      const s = applyTurn(start(m(species, [move]), m('snorlax', ['protect'])), dex, [use(0), use(0)], OPTS).state;
      expect(s.weather?.type).toBe(expected);
    }
  });

  it('boosts Dark at night and Ghost in fog', () => {
    const dark = () => start(m('umbreon', ['crunch']), m('snorlax', ['splash']));
    expect(hit(dark(), 'deepnight')).toBeGreaterThan(hit(dark(), null));
    const ghost = () => start(m('gengar', ['shadow-ball']), m('musharna', ['splash']));
    expect(hit(ghost(), 'fog')).toBeGreaterThan(hit(ghost(), null));
  });

  it('strengthens by 1.5x and weakens by 0.5x; Fog weakens no type', () => {
    const cases = [
      ['umbreon', 'crunch', 'snorlax', 'deepnight', 1.5], ['sylveon', 'moonblast', 'snorlax', 'deepnight', 0.5],
      ['gengar', 'shadow-ball', 'cresselia', 'fog', 1.5], ['arcanine', 'flamethrower', 'snorlax', 'fog', 1],
    ] as const;
    for (const [attacker, move, defender, w, factor] of cases) {
      const battle = () => start(m(attacker, [move]), m(defender, ['splash']));
      const ratio = hit(battle(), w) / hit(battle(), null);
      expect(Math.abs(ratio - factor), `${move} in ${w}: ${ratio}`).toBeLessThan(0.05);
    }
  });

  it('Night Stalker speeds up only at night', () => {
    const s = start(m('weavile', ['protect'], 'night-stalker'), m('snorlax', ['rest']));
    const base = effectiveSpeed(lead(s, 0), dex, null);
    expect(effectiveSpeed(lead(s, 0), dex, 'deepnight')).toBe(Math.floor(base * 1.5));
  });

  it('Fog lowers non-Ghost accuracy, heals departing Ghosts and Fog Walkers, and Defog clears it', () => {
    let misses = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const s = createBattle(dex, 'singles', [team(m('snorlax', ['body-slam'])), team(m('blissey', ['splash']))], ['A', 'B'], seed).state;
      s.weather = weather('fog');
      if (applyTurn(s, dex, [use(0), use(0)]).events.some((e) => e.t === 'miss')) misses++;
    }
    expect(misses).toBeGreaterThan(20);
    expect(misses).toBeLessThan(75);

    const s = start(m('gengar', ['protect']), m('snorlax', ['rest']), m('golurk', ['protect', 'defog'], 'fog-walker'));
    s.weather = weather('fog');
    lead(s, 0).hp = 50;
    const out = applyTurn(s, dex, [[{ type: 'switch', to: 1 }], use(0)], OPTS).state;
    expect(out.sides[0].team[0]!.hp).toBeGreaterThan(50);
    lead(out, 0).hp = 20;
    const walked = applyTurn(out, dex, [use(0), use(0)], OPTS).state;
    expect(lead(walked, 0).hp).toBeGreaterThan(20);
    expect(applyTurn(walked, dex, [use(1), use(0)], OPTS).state.weather).toBeNull();
  });
});
