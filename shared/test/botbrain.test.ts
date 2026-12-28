import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { Bot, buildBotTeam, classifyRole, PERSONALITIES, type BotLevel } from '../src/bot';
import { applyTurn, autoChoice, createBattle, validateChoice } from '../src/engine';
import { validateTeam } from '../src/validate';
import type { TeamRules } from '../src/data/rarity';
import type { BattleEvent, Format, SideChoice, SideId, TeamSet } from '../src/types';

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
const roster = (t: TeamSet) => t.members.map((m) => m.species).sort().join();

/** A fixed, decent hand-built team (the "human" side). */
const human = (): TeamSet => {
  const list: [string, string[], string][] = [
    ['dragonite', ['dragon-claw', 'earthquake', 'extreme-speed', 'dragon-dance'], 'lum-berry'],
    ['tyranitar', ['rock-slide', 'crunch', 'earthquake', 'stealth-rock'], 'sitrus-berry'],
    ['gyarados', ['waterfall', 'crunch', 'ice-fang', 'dragon-dance'], 'mystic-water'],
    ['gengar', ['shadow-ball', 'sludge-bomb', 'thunderbolt', 'protect'], 'focus-sash'],
    ['scizor', ['bullet-punch', 'u-turn', 'brick-break', 'swords-dance'], 'metal-coat'],
    ['togekiss', ['air-slash', 'dazzling-gleam', 'flamethrower', 'roost'], 'leftovers'],
  ];
  const v = validateTeam(DEX, { name: 'human', members: list.map(([species, moves, item]) => ({ species, moves, item, ability: DEX.species[species].abilities[0] })) });
  if (!v.ok) throw new Error(v.errors.join('; '));
  return v.team;
};

describe('bot team variety and roles', () => {
  it('draws many different hard rosters', () => {
    const teams = SEEDS.map((s) => buildBotTeam(DEX, s));
    const species = new Set(teams.flatMap((t) => t.members.map((m) => m.species)));
    // 180 slots over 30 seeds; taking the top of the list used to give about 30 species.
    expect(species.size).toBeGreaterThanOrEqual(60);
    expect(new Set(teams.map(roster)).size).toBe(SEEDS.length);
    expect(new Set(teams.map((t) => t.members[0].species)).size).toBeGreaterThanOrEqual(15);
  });

  const rules: [string, TeamRules | undefined][] = [
    ['no rules', undefined],
    ['Kanto only, no legendary or mythical', { blockLegendary: true, blockMythical: true, regions: ['kanto'] }],
  ];
  it.each(rules)('every team is legal and mixes roles (%s)', (_, r) => {
    for (const level of ['hard', 'normal'] as BotLevel[]) {
      for (let seed = 1; seed <= 100; seed++) {
        const t = buildBotTeam(DEX, seed, 'Bot', level, r);
        expect(validateTeam(DEX, t, r).ok, `${level} ${seed}`).toBe(true);
        const roles = t.members.map((m) => classifyRole(DEX, m));
        for (const need of ['lead', 'physical', 'special']) expect(roles, `${level} ${seed} ${roster(t)}`).toContain(need);
        expect(roles.some((x) => x === 'wall' || x === 'support'), `${level} ${seed} ${roles}`).toBe(true);
        const attackTypes = new Set(t.members.flatMap((m) => m.moves.map((id) => DEX.moves[id]).filter((m) => m.category !== 'status').map((m) => m.type)));
        expect(attackTypes.size, `${level} ${seed}`).toBeGreaterThanOrEqual(5);
      }
    }
  });
});

/** Bot against a fixed opponent that always takes its first legal option. */
function transcript(format: Format, seed: number) {
  const bot = new Bot(DEX, seed, 'hard');
  let { state } = createBattle(DEX, format, [buildBotTeam(DEX, seed), human()], ['A', 'B'], seed);
  const log: { choices: SideChoice[]; events: BattleEvent[] }[] = [];
  for (let i = 0; i < 40 && state.phase !== 'ended'; i++) {
    const choices: [SideChoice, SideChoice] = [bot.choose(state, 0), autoChoice(state, DEX, 1)];
    const r = applyTurn(state, DEX, choices);
    log.push({ choices, events: r.events });
    state = r.state;
  }
  return { personality: bot.personality.name, log };
}

describe('bot determinism', () => {
  it.each(['singles', 'doubles'] as Format[])('same seed gives the same team and %s transcript', (format) => {
    for (const seed of [3, 11, 29]) {
      expect(JSON.stringify(buildBotTeam(DEX, seed))).toBe(JSON.stringify(buildBotTeam(DEX, seed)));
      expect(JSON.stringify(transcript(format, seed))).toBe(JSON.stringify(transcript(format, seed)));
    }
  });
});

describe('bot play style', () => {
  /** Turn one with the given members leading. */
  const opening = (a: number, b: number) => {
    const lead = (i: number) => { const t = human(); t.members.unshift(...t.members.splice(i, 1)); return t; };
    return createBattle(DEX, 'singles', [lead(a), lead(b)], ['A', 'B'], 5).state;
  };
  const fixed = () => opening(1, 3); // Tyranitar into Gengar: more than one good answer

  it('draws every personality across seeds, and none for the normal bot', () => {
    const names = new Set(SEEDS.map((s) => new Bot(DEX, s, 'hard').personality.name));
    expect([...names].sort()).toEqual(PERSONALITIES.map((p) => p.name).sort());
    expect(new Bot(DEX, 1, 'normal').personality.name).toBe('');
  });

  it('does not answer the same position the same way every time', () => {
    const picks = new Set(SEEDS.map((s) => JSON.stringify(new Bot(DEX, s, 'hard').choose(fixed(), 0))));
    expect(picks.size).toBeGreaterThanOrEqual(2);
    // The variance comes from the noise too, not only from the personality drawn.
    const balanced = PERSONALITIES.find((p) => p.name === 'Balanced')!;
    const same = new Set(Array.from({ length: 100 }, (_, s) => JSON.stringify(new Bot(DEX, s, 'hard', balanced).choose(fixed(), 0))));
    expect(same.size).toBeGreaterThanOrEqual(2);
  });

  it('uses set-up moves when it is safe (Swords Dance raises via selfBoosts)', () => {
    const s = opening(0, 0);
    const me = s.sides[0].team[s.sides[0].active[0]!];
    me.moves = [{ id: 'swords-dance', pp: 20, maxPp: 20 }];
    me.moves.push({ id: 'dragon-claw', pp: 15, maxPp: 15 });
    const foe = s.sides[1].team[s.sides[1].active[0]!];
    foe.types = ['Fairy']; // immune to the attack, and its guessed moves hit softly
    foe.stats = { ...foe.stats, atk: 10, spa: 10 };
    const tactician = PERSONALITIES.find((p) => p.name === 'Tactician')!;
    const bot = new Bot(DEX, 1, 'hard', tactician);
    s.sides[0].team.forEach((c) => { if (c !== me) c.fainted = true; });
    expect(bot.choose(s, 0)[0]).toMatchObject({ type: 'move', move: 0 });
  });
});

describe('bot strength', () => {
  // Measured over 800 seeds against the previous hard bot's pilot: about 80% here (previous bot: about 73%).
  it.each(['singles', 'doubles'] as Format[])('the hard bot stays a real opponent for a decent team in %s', (format) => {
    let wins = 0;
    const games = 20;
    for (let g = 0; g < games; g++) {
      const botSide = (g % 2) as SideId;
      const bot = new Bot(DEX, g + 1, 'hard');
      const pilot = new Bot(DEX, g + 4242, 'hard', PERSONALITIES.find((p) => p.name === 'Balanced'));
      const botTeam = buildBotTeam(DEX, g + 1);
      let { state } = createBattle(DEX, format, botSide === 0 ? [botTeam, human()] : [human(), botTeam], ['A', 'B'], g * 7 + 3);
      for (let i = 0; i < 300 && state.phase !== 'ended'; i++) {
        const choices = ([0, 1] as SideId[]).map((side) => (side === botSide ? bot : pilot).choose(state, side)) as [SideChoice, SideChoice];
        for (const side of [0, 1] as SideId[]) expect(validateChoice(state, DEX, side, choices[side])).toBeNull();
        state = applyTurn(state, DEX, choices).state;
      }
      if (state.winner === botSide) wins++;
    }
    console.log(`bot strength ${format}: ${wins}/${games}`);
    expect(wins / games).toBeGreaterThanOrEqual(0.5);
  }, 60_000);
});
