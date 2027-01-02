import { describe, expect, it } from 'vitest';
import {
  FULL_DEX, ARCANA_MOVES, Bot, DEX, NO_RULES, applyTurn, autoChoice, buildBotTeam, buildCreature, createBattle, describeRules,
  dexFor, getRequest, parseRules, randomTeam, sameRules, usableMoves, validateTeam, viewFor, withArcana,
} from '../src';
import type { BattleEvent, BattleState, EngineOptions, SideChoice, SlotChoice, TeamMemberSet, TeamSet, Format } from '../src';

const dex = withArcana(DEX);
const rulesOn = { ...NO_RULES, customMechanics: true };
const OPTS: EngineOptions = { forceHit: true, forceCrit: false, forceRoll: 100, forceSecondary: false, forceStatusAct: true };

const m = (species: string, moves: string[], ability = ''): TeamMemberSet => ({ species, moves, item: '', ability });
const team = (...members: TeamMemberSet[]): TeamSet => ({ name: 't', members });
const wall = () => m('snorlax', ['protect', 'rest', 'body-slam', 'crunch']);
const bench = () => m('blissey', ['splash', 'tackle', 'protect', 'rest']);

function start(a: TeamSet, b: TeamSet, format: Format = 'singles') {
  return createBattle(dex, format, [a, b], ['A', 'B'], 11).state;
}
const mv = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const sw = (to: number): SlotChoice => ({ type: 'switch', to });
function turn(s: BattleState, a: SideChoice, b: SideChoice, opts: EngineOptions = OPTS) {
  return applyTurn(s, dex, [a, b], opts);
}
const lead = (s: BattleState, side: 0 | 1, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!]!;
const damageOf = (ev: BattleEvent[], source: string) => ev.filter((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === source);

describe('rule off', () => {
  it('leaves the base dex, draws and validation untouched', () => {
    expect(dexFor(DEX, NO_RULES)).toBe(DEX);
    expect(dexFor(DEX, undefined)).toBe(DEX);
    expect(DEX.species['moltara']).toBeUndefined();
    for (const id of Object.keys(ARCANA_MOVES)) expect(DEX.moves[id]).toBeUndefined();
    expect(DEX.species['magmortar']!.learnset).not.toContain('borrowed-flame');
    expect(DEX.species['claydol']!.abilities).not.toContain('kintsugi');
    for (let seed = 0; seed < 25; seed++) {
      expect(buildBotTeam(DEX, seed, 'b', 'normal', NO_RULES)).toEqual(buildBotTeam(DEX, seed, 'b', 'normal'));
      expect(randomTeam(DEX, seed, 'r', NO_RULES).members.map((x) => x.species)).not.toContain('moltara');
    }
  });
  it('rejects the new content, and accepts it under the rule', () => {
    const t = team(
      m('moltara', ['shell-burst', 'bug-bite', 'protect', 'rest'], 'swarm'),
      m('claydol', ['protect', 'rest', 'earthquake', 'psychic'], 'kintsugi'),
      m('magmortar', ['borrowed-flame', 'protect', 'rest', 'flamethrower']),
      m('snorlax', ['protect', 'rest', 'body-slam', 'crunch']), m('blissey', ['protect', 'soft-boiled', 'seismic-toss', 'toxic']), m('gengar', ['protect', 'rest', 'shadow-ball', 'substitute']),
    );
    t.members.forEach((x, i) => (x.item = ['leftovers', 'sitrus-berry', 'lum-berry', 'focus-sash', 'life-orb', 'expert-belt'][i]!));
    for (const rules of [undefined, NO_RULES]) {
      const v = validateTeam(DEX, t, rules);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errors).toEqual(expect.arrayContaining(['Slot 1: unknown creature', 'Slot 2: Claydol cannot have that ability', 'Slot 3: Magmortar cannot learn borrowed-flame']));
    }
    const on = validateTeam(DEX, t, rulesOn);
    expect(on.ok ? [] : on.errors).toEqual([]);
  });
  it('rule parsing only turns the flag on for a real true', () => {
    expect(parseRules({}).customMechanics).toBe(false);
    expect(parseRules({ customMechanics: 'yes' }).customMechanics).toBe(false);
    expect(parseRules({ customMechanics: true }).customMechanics).toBe(true);
    expect(sameRules(NO_RULES, rulesOn)).toBe(false);
    expect(describeRules(rulesOn)).toBe('Custom mechanics');
  });
  it('plays a battle identically through the extended dex when no new content is used', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const teams: [TeamSet, TeamSet] = [buildBotTeam(DEX, seed), buildBotTeam(DEX, seed + 100)];
      const play = (d: typeof DEX) => {
        let { state } = createBattle(d, 'doubles', teams, ['A', 'B'], seed);
        const bots = [new Bot(d, seed), new Bot(d, seed + 1)];
        const log: BattleEvent[] = [];
        for (let i = 0; i < 60 && state.phase !== 'ended'; i++) {
          const r = applyTurn(state, d, [bots[0]!.choose(state, 0), bots[1]!.choose(state, 1)]);
          state = r.state;
          log.push(...r.events);
        }
        return { state, log };
      };
      // Metronome draws from the move list, so it is the one move that legitimately differs.
      if (teams.some((t) => t.members.some((x) => x.moves.includes('metronome')))) continue;
      expect(play(dex)).toEqual(play(DEX));
    }
  });
});

describe('debt', () => {
  const debtor = (ability = '') => m('magmortar', ['borrowed-flame', 'overdraft', 'flamethrower', 'protect'], ability);
  const setup = (ability = '') => start(team(debtor(ability), bench()), team(wall(), bench()));

  it('short debt: 45% at the end of the next turn, and no debt move meanwhile', () => {
    const r1 = turn(setup('rock-head'), [mv(0)], [mv(1)]);
    const dealt = damageOf(r1.events, 'move')[0]!.amount;
    const owed = Math.floor(dealt * 0.45);
    expect(lead(r1.state, 0).debt).toEqual({ amount: owed, dueTurn: 2 });
    expect(damageOf(r1.events, 'debt')).toHaveLength(0);
    expect(usableMoves(lead(r1.state, 0), dex, r1.state)).toEqual([false, false, true, true]);
    expect(() => turn(r1.state, [mv(1)], [mv(1)])).toThrow(/cannot be used/);
    expect(viewFor(r1.state, 1).sides[0].team[0]!.debt).toEqual({ amount: owed, turns: 0 });
    const r2 = turn(r1.state, [mv(3)], [mv(1)]);
    expect(damageOf(r2.events, 'debt')[0]!.amount).toBe(owed);
    expect(lead(r2.state, 0).debt).toBeUndefined();
    expect(usableMoves(lead(r2.state, 0), dex, r2.state)[0]).toBe(true);
  });
  it('long debt: 60% at the end of the second turn after', () => {
    const r1 = turn(setup(), [mv(1)], [mv(1)]);
    const owed = Math.floor(damageOf(r1.events, 'move')[0]!.amount * 0.6);
    const r2 = turn(r1.state, [mv(3)], [mv(1)]);
    expect(damageOf(r2.events, 'debt')).toHaveLength(0);
    const r3 = turn(r2.state, [mv(3)], [mv(1)]);
    expect(damageOf(r3.events, 'debt')[0]!.amount).toBe(owed);
  });
  it('is still paid by the user after a knockout on a later turn', () => {
    const r1 = turn(setup(), [mv(1)], [mv(1)]);
    const owed = lead(r1.state, 0).debt!.amount;
    lead(r1.state, 1).hp = 1;
    const r2 = turn(r1.state, [mv(2)], [mv(1)]);
    expect(lead(r2.state, 0).debt!.amount).toBe(owed);
    expect(r2.state.phase).toBe('replace');
    const r3 = turn(r2.state, [{ type: 'pass' }], [sw(1)]);
    const r4 = turn(r3.state, [mv(3)], [mv(1)]);
    expect(damageOf(r4.events, 'debt')[0]!.amount).toBe(owed);
    expect(damageOf(r4.events, 'debt')[0]!.target.side).toBe(0);
  });
  it('switching out collects at once, can faint the user, and ignores Magic Guard', () => {
    const r1 = turn(setup('magic-guard'), [mv(0)], [mv(1)]);
    const owed = lead(r1.state, 0).debt!.amount;
    const hp = lead(r1.state, 0).hp;
    const r2 = turn(r1.state, [sw(1)], [mv(1)]);
    expect(damageOf(r2.events, 'debt')[0]!.amount).toBe(Math.min(hp, owed));
    expect(r2.state.sides[0].team[0]!.debt).toBeUndefined();
    const dying = turn(setup(), [mv(0)], [mv(1)]);
    lead(dying.state, 0).hp = 1;
    const out = turn(dying.state, [sw(1)], [mv(1)]);
    expect(out.state.sides[0].team[0]!.fainted).toBe(true);
    expect(out.state.sides[0].active[0]).toBe(1);
    expect(out.state.phase).toBe('choose');
  });
  it('a miss takes on no debt', () => {
    const r = turn(setup(), [mv(0)], [mv(0)]);
    expect(lead(r.state, 0).debt).toBeUndefined();
  });
});

describe('imprint', () => {
  const painter = () => m('smeargle', ['mirror-fang', 'mirror-pulse', 'splash', 'protect']);
  const setup = () => start(team(painter(), bench()), team(m('charizard', ['protect', 'splash', 'tackle', 'rest']), bench()));

  it('takes the target primary type after damage, visible to both, reset on switching', () => {
    const r1 = turn(setup(), [mv(0)], [mv(1)]);
    expect(lead(r1.state, 0).imprint).toEqual({ 'mirror-fang': 'Fire' });
    expect(getRequest(r1.state, dex, 0).slots[0]!.moves.map((x) => x.type).slice(0, 2)).toEqual(['Fire', 'Normal']);
    for (const side of [0, 1] as const) expect(viewFor(r1.state, side).sides[0].team[0]!.imprint).toEqual({ 'mirror-fang': 'Fire' });
    const r2 = turn(r1.state, [mv(0)], [mv(1)]);
    const move = r2.events.find((e) => e.t === 'move' && e.move === 'mirror-fang');
    expect(move).toMatchObject({ moveType: 'Fire' });
    expect(damageOf(r2.events, 'move')[0]!.effectiveness).toBe(0.5);
    const out = turn(r2.state, [sw(1)], [mv(1)]);
    const back = turn(out.state, [sw(0)], [mv(1)]);
    expect(lead(back.state, 0).imprint).toBeUndefined();
  });
  it('a miss or Protect changes nothing', () => {
    expect(lead(turn(setup(), [mv(0)], [mv(0)]).state, 0).imprint).toBeUndefined();
    const miss = turn(setup(), [mv(0)], [mv(1)], { ...OPTS, forceHit: false });
    if (miss.events.some((e) => e.t === 'miss')) expect(lead(miss.state, 0).imprint).toBeUndefined();
  });
});

describe('kintsugi', () => {
  const setup = () => start(
    team(m('machamp', ['karate-chop', 'splash', 'protect', 'rest']), bench()),
    team(m('claydol', ['splash', 'protect', 'earthquake', 'rest'], 'kintsugi'), bench()),
  );
  it('raises Defense once when a physical move drops it below half', () => {
    const s = setup();
    const t = lead(s, 1);
    t.hp = Math.ceil(t.maxHp / 2);
    const r = turn(s, [mv(0)], [mv(0)]);
    expect(lead(r.state, 1).boosts.def).toBe(2);
    expect(lead(r.state, 1).boosts.spd).toBe(0);
    expect(r.events).toContainEqual(expect.objectContaining({ t: 'ability', ability: 'kintsugi' }));
    const again = structuredClone(r.state);
    lead(again, 1).hp = lead(again, 1).maxHp;
    lead(again, 1).boosts.def = 0;
    lead(again, 1).hp = Math.ceil(lead(again, 1).maxHp / 2);
    expect(lead(turn(again, [mv(0)], [mv(0)]).state, 1).boosts.def).toBe(0);
  });
  it('does not trigger from poison or when already below half', () => {
    const s = setup();
    const t = lead(s, 1);
    t.hp = Math.floor(t.maxHp / 2) + 1;
    t.status = 'poison';
    const r = turn(s, [mv(1)], [mv(0)]);
    expect(lead(r.state, 1).boosts).toMatchObject({ def: 0, spd: 0 });
    const r2 = turn(r.state, [mv(0)], [mv(0)]);
    expect(lead(r2.state, 1).boosts.def).toBe(0);
  });
});

describe('moltara', () => {
  const moltara = () => m('moltara', ['shell-burst', 'protect', 'u-turn', 'rest']);
  it('has the stated stats and starts as Stone', () => {
    expect(FULL_DEX.species['moltara']!.baseStats).toEqual({ hp: 75, atk: 70, def: 70, spa: 70, spd: 70, spe: 65 });
    const c = buildCreature(dex, moltara(), 0, 0);
    expect(c.types).toEqual(['Bug', 'Rock']);
    expect(c.stats.def).toBe(120);
    expect(c.stats.spe).toBe(85);
  });
  it('cycles shells on every switch-out; Shell Burst follows the second type', () => {
    let s = start(team(moltara(), bench()), team(wall(), bench()));
    expect(viewFor(s, 1).sides[0].team[0]!.shell).toEqual({ current: 'Stone', next: 'Silk' });
    const expected = [['Fairy', { def: 90, spe: 115, spa: 90 }], ['Fire', { def: 90, spe: 85, spa: 120 }], ['Rock', { def: 120, spe: 85, spa: 90 }]] as const;
    for (const [type, stats] of expected) {
      for (const move of lead(s, 1).moves) move.pp = move.maxPp;
      s = turn(s, [sw(1)], [mv(1)]).state;
      s = turn(s, [sw(0)], [mv(1)]).state;
      expect(lead(s, 0).types).toEqual(['Bug', type]);
      expect(lead(s, 0).stats).toMatchObject(stats);
      expect(getRequest(s, dex, 0).slots[0]!.moves[0]!.type).toBe(type);
      expect(turn(s, [mv(0)], [mv(1)]).events.find((e) => e.t === 'move' && e.move === 'shell-burst')).toMatchObject({ moveType: type });
    }
  });
});

describe('duet', () => {
  const singer = (species: string, ability = '') => m(species, ['downbeat', 'upbeat', 'harmony', 'crescendo'], ability);
  const foes = () => team(wall(), bench());
  const doubles = () => start(team(singer('plusle'), singer('chatot')), foes(), 'doubles');
  const idle: SideChoice = [mv(1), mv(0)];
  const hits = (ev: BattleEvent[]) => damageOf(ev, 'move').map((e) => e.amount);
  // Plusle (faster) leads, Chatot follows.
  const play = (first: number, second: number) => {
    const s = doubles();
    for (const c of s.sides[0].team) c.hp = Math.floor(c.maxHp / 2);
    return turn(s, [mv(first, 0), mv(second, 1)], idle);
  };

  it('the second duet move gets its bonus', () => {
    const down = play(0, 0);
    expect(down.state.sides[1].team.map((c) => c.boosts.spe)).toEqual([0, -1]);
    const solo = turn(doubles(), [mv(2, 0), mv(1, 1)], idle);
    const boosted = play(2, 1);
    // Same Upbeat by the same follower, with the leader's move blocked by Protect.
    const s = doubles();
    const unboosted = turn(s, [mv(2, 0), mv(1, 1)], [mv(0), mv(0)]);
    expect(hits(boosted.events)[1]!).toBeGreaterThan(hits(unboosted.events)[0]! * 1.4);
    expect(boosted.events.filter((e) => e.t === 'info' && e.msg.includes('duet'))).toHaveLength(1);
    expect(solo.events.filter((e) => e.t === 'info' && e.msg.includes('duet'))).toHaveLength(1);
    const harmony = play(0, 2);
    expect(harmony.events.filter((e) => e.t === 'heal' && e.source === 'move' && e.target.side === 0)).toHaveLength(2);
    const cresc = play(0, 3);
    expect(damageOf(cresc.events, 'move')).toHaveLength(3); // Downbeat + both foes
  });
  it('the leader and a partner that missed give no bonus', () => {
    const guarded = turn(doubles(), [mv(0, 0), mv(3, 1)], [mv(0), mv(0)]); // first foe Protects
    expect(guarded.events.filter((e) => e.t === 'info' && e.msg.includes('duet'))).toHaveLength(0);
    expect(damageOf(guarded.events, 'move')).toHaveLength(1);
  });
  it('is an ordinary move in singles', () => {
    let s = start(team(singer('plusle'), bench()), foes());
    s = turn(s, [mv(0)], [mv(1)]).state;
    expect(lead(s, 1).boosts.spe).toBe(0);
  });
});

describe('bot', () => {
  it('plays full battles with arcana teams without illegal choices', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const a = team(
        m('magmortar', ['borrowed-flame', 'overdraft', 'flamethrower', 'protect']),
        m('moltara', ['shell-burst', 'u-turn', 'protect', 'rock-slide']),
        m('plusle', ['downbeat', 'upbeat', 'harmony', 'crescendo']),
        m('smeargle', ['mirror-fang', 'mirror-pulse', 'splash', 'protect']),
      );
      const b = buildBotTeam(DEX, seed, 'b', 'hard', rulesOn);
      let state = createBattle(dex, seed % 2 ? 'singles' : 'doubles', [a, b], ['A', 'B'], seed).state;
      const bots = [new Bot(dex, seed), new Bot(dex, seed + 1)];
      for (let i = 0; i < 200 && state.phase !== 'ended'; i++) {
        state = applyTurn(state, dex, [bots[0]!.choose(state, 0), i % 7 === 3 ? autoChoice(state, dex, 1) : bots[1]!.choose(state, 1)]).state;
      }
      expect(state.turn).toBeGreaterThan(1);
    }
  });
});
