// Natures: data completeness, Lv50 stat math, validation coercion, bot/random determinism,
// mega forme interaction and a turn-order smoke test (+Spe moves first).
import { describe, expect, it } from 'vitest';
import { DEX, MEGAS } from '../src/data';
import { NATURE_LIST, NATURES, natureLabel } from '../src/data/natures';
import { applyTurn, buildCreature, createBattle, type EngineOptions } from '../src/engine';
import { buildBotTeam } from '../src/bot';
import { calcStats } from '../src/stats';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import { viewFor } from '../src/view';
import type { TeamSet } from '../src/types';
import { dex as testDex, team } from './fixtures';

const M = (move: number, target?: number) => ({ type: 'move' as const, move, target });
const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true };
const active = (s: ReturnType<typeof createBattle>['state'], side: 0 | 1) => {
  const idx = s.sides[side].active[0]!;
  return s.sides[side].team[idx];
};

describe('nature data', () => {
  it('has exactly 25 official natures, 5 of them neutral', () => {
    expect(NATURE_LIST).toHaveLength(25);
    const neutral = NATURE_LIST.filter((n) => !n.up && !n.down);
    expect(neutral.map((n) => n.id).sort()).toEqual(['bashful', 'docile', 'hardy', 'quirky', 'serious']);
  });
  it('never raises or lowers HP, and up != down', () => {
    for (const n of NATURE_LIST) {
      expect(n.up).not.toBe('hp');
      expect(n.down).not.toBe('hp');
      if (n.up && n.down) expect(n.up).not.toBe(n.down);
    }
  });
  it('labels a raising nature with both directions', () => {
    expect(natureLabel('adamant')).toBe('Adamant (+Atk / −SpA)');
    expect(natureLabel('hardy')).toBe('Hardy');
    expect(natureLabel(undefined)).toBe('Neutral');
  });
});

describe('calcStats with a nature', () => {
  const base = { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 };
  it('neutral natures produce the old values exactly', () => {
    const neutral = calcStats(base);
    for (const n of NATURE_LIST.filter((x) => !x.up)) expect(calcStats(base, 50, n.id)).toEqual(neutral);
    expect(neutral).toEqual({ hp: 175, atk: 120, def: 120, spa: 120, spd: 120, spe: 120 });
  });
  it('applies +10% and −10% to the right stats and leaves HP alone', () => {
    const s = calcStats(base, 50, 'adamant');
    expect(s.hp).toBe(175);
    expect(s.atk).toBe(Math.floor(120 * 1.1)); // 132
    expect(s.spa).toBe(Math.floor(120 * 0.9)); // 108
    expect(s.def).toBe(120);
    expect(s.spd).toBe(120);
    expect(s.spe).toBe(120);
  });
  it('works for every raising nature and never rounds up past the multiplier', () => {
    for (const n of NATURE_LIST.filter((x) => x.up)) {
      const s = calcStats(base, 50, n.id);
      const neutral = calcStats(base);
      expect(s[n.up!]).toBe(Math.floor(120 * 1.1));
      expect(s[n.down!]).toBe(Math.floor(120 * 0.9));
      for (const k of ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const) {
        if (k === n.up || k === n.down || k === 'hp') continue;
        expect(s[k]).toBe(neutral[k]);
      }
    }
  });
  it('an unknown nature id behaves as neutral', () => {
    expect(calcStats(base, 50, 'not-a-nature')).toEqual(calcStats(base));
  });
});

describe('validation of the nature field', () => {
  const good = (): TeamSet => randomTeam(DEX, 3);
  it('keeps a valid nature', () => {
    const t = good();
    t.members[0].nature = 'adamant';
    const r = validateTeam(DEX, t);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.team.members[0].nature).toBe('adamant');
  });
  it('coerces a garbage nature away to neutral', () => {
    const t = good();
    t.members[0].nature = 'super-saiyan';
    const r = validateTeam(DEX, t);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.team.members[0].nature).toBeUndefined();
  });
  it('an old team JSON without nature still validates (neutral)', () => {
    const t = good() as unknown as TeamSet;
    for (const m of t.members) delete m.nature;
    const r = validateTeam(DEX, JSON.parse(JSON.stringify(t)));
    expect(r.ok).toBe(true);
    if (r.ok) for (const m of r.team.members) expect(m.nature).toBeUndefined();
  });
});

describe('bot and random teams carry deterministic natures', () => {
  it('randomTeam gives every member a valid nature, deterministically per seed', () => {
    for (let seed = 0; seed < 20; seed++) {
      const a = randomTeam(DEX, seed);
      const b = randomTeam(DEX, seed);
      expect(a).toEqual(b);
      for (const m of a.members) expect(NATURES[m.nature ?? '']).toBeDefined();
    }
  });
  it('buildBotTeam gives every member a valid nature, deterministically per seed', () => {
    for (const level of ['normal', 'hard'] as const) {
      for (let seed = 0; seed < 10; seed++) {
        const a = buildBotTeam(DEX, seed, 'Bot', level);
        const b = buildBotTeam(DEX, seed, 'Bot', level);
        expect(a).toEqual(b);
        for (const m of a.members) expect(NATURES[m.nature ?? '']).toBeDefined();
      }
    }
  });
  it('a hard bot picks a nature that boosts its better attacking stat', () => {
    const t = buildBotTeam(DEX, 1, 'Bot', 'hard');
    for (const m of t.members) {
      const s = DEX.species[m.species];
      const betterAtk = s.baseStats.atk >= s.baseStats.spa;
      const n = NATURES[m.nature ?? ''];
      if (n.up) expect(n.up).toBe(betterAtk ? 'atk' : 'spa');
      expect(n.down).not.toBe('spe');
    }
  });
});

describe('natures in battle', () => {
  it('buildCreature applies the nature to the battle stats', () => {
    const sp = DEX.species['garchomp'];
    const neutral = buildCreature(DEX, { species: 'garchomp', moves: ['earthquake', 'stone-edge', 'swords-dance', 'fire-blast'], item: '' }, 0, 0);
    const adamant = buildCreature(DEX, { species: 'garchomp', moves: ['earthquake', 'stone-edge', 'swords-dance', 'fire-blast'], item: '', nature: 'adamant' }, 0, 0);
    expect(adamant.stats.atk).toBe(Math.floor(neutral.stats.atk * 1.1));
    expect(adamant.stats.spa).toBe(Math.floor(neutral.stats.spa * 0.9));
    expect(adamant.stats.hp).toBe(neutral.stats.hp);
    expect(sp.baseStats.atk).toBeGreaterThan(sp.baseStats.spa); // sanity for the fixture
  });

  it('a +Spe nature moves first against the same species without one', () => {
    const faster = team([{ species: 'swift', moves: ['tackle', 'guard', 'rest', 'jab'], nature: 'jolly' }]);
    const slower = team([{ species: 'swift', moves: ['tackle', 'guard', 'rest', 'jab'] }]);
    const s = createBattle(testDex, 'singles', [faster, slower], ['A', 'B'], 7).state;
    expect(active(s, 0).stats.spe).toBeGreaterThan(active(s, 1).stats.spe);
    const { events } = applyTurn(s, testDex, [[M(0)], [M(0)]], fixed);
    expect(events.filter((e) => e.t === 'move')[0].pos.side).toBe(0);
  });

  it('the nature flows into the own-side battle view and never into the foe view', () => {
    const s = createBattle(testDex, 'singles', [team([{ species: 'swift', nature: 'jolly' }]), team([{ species: 'sloth' }])], ['A', 'B'], 7).state;
    const v = viewFor(s, 0);
    expect(v.sides[0].team[0].nature).toBe('jolly');
    expect(v.sides[1].team[0].nature).toBeUndefined();
  });

  it('mega forme stats apply the member\'s nature', () => {
    const me = {
      name: 'x',
      members: [
        { species: 'charizard', moves: ['fire-punch', 'fire-blast', 'earthquake', 'swords-dance'], item: 'charizardite-x', nature: 'jolly' },
        { species: 'snorlax', moves: ['body-slam', 'hyper-beam', 'rest', 'double-edge'], item: 'choice-band' },
        { species: 'machamp', moves: ['dynamic-punch', 'earthquake', 'rest', 'double-edge'], item: 'choice-band' },
        { species: 'pikachu', moves: ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], item: 'magnet' },
        { species: 'golem', moves: ['earthquake', 'stone-edge', 'rest', 'double-edge'], item: 'choice-band' },
        { species: 'lapras', moves: ['ice-beam', 'surf', 'rest', 'double-edge'], item: 'choice-band' },
      ],
    } as TeamSet;
    const foe = {
      name: 'y',
      members: Array.from({ length: 6 }, () => ({ species: 'snorlax', moves: ['body-slam', 'hyper-beam', 'rest', 'double-edge'], item: 'choice-band' })),
    };
    const s = createBattle(DEX, 'singles', [me, foe], ['A', 'B'], 11).state;
    const c = active(s, 0);
    expect(c.nature).toBe('jolly');
    const normal = { ...c.stats };
    const r = applyTurn(s, DEX, [[{ type: 'move', move: 1, mega: true }], [{ type: 'move', move: 1 }]], fixed);
    const megaC = active(r.state, 0);
    expect(megaC.species).toBe('charizard-mega-x');
    const form = MEGAS['charizard-mega-x']!;
    expect(megaC.stats.spe).toBe(calcStats(form.baseStats, 50, 'jolly').spe);
    expect(megaC.stats.atk).toBe(calcStats(form.baseStats, 50, 'jolly').atk);
    // The normal-forme stats were computed with the nature too.
    expect(normal.spe).toBe(calcStats(DEX.species['charizard']!.baseStats, 50, 'jolly').spe);
  });
});
