// Arena Originals and Arcana together: the two rules compose, and delayed hits reach Arcana hooks.
import { describe, expect, it } from 'vitest';
import { Bot, DEX, FULL_DEX, NO_RULES, applyTurn, buildBotTeam, createBattle, dexFor, validateTeam } from '../src';
import type { BattleState, EngineOptions, SideChoice, TeamMemberSet, TeamSet } from '../src';

const both = { ...NO_RULES, arenaOriginals: true, arcanaMechanics: true };
const dex = dexFor(DEX, both);
const OPTS: EngineOptions = { forceHit: true, forceCrit: false, forceRoll: 100, forceSecondary: false, forceStatusAct: true };
const m = (species: string, moves: string[], ability = ''): TeamMemberSet => ({ species, moves, item: '', ability });
const team = (...members: TeamMemberSet[]): TeamSet => ({ name: 't', members });
const use = (move: number): SideChoice => [{ type: 'move', move }];
const lead = (s: BattleState, side: 0 | 1) => s.sides[side].team[s.sides[side].active[0]!]!;

describe('both custom rules', () => {
  it('offers both contents, and each rule alone only its own', () => {
    for (const id of ['bellwarden', 'moltara']) expect(dex.species[id]).toBeDefined();
    expect(FULL_DEX.species['moltara']).toBeDefined();
    expect(FULL_DEX.species['bellwarden']).toBeDefined();
    expect(dexFor(DEX, { ...NO_RULES, arenaOriginals: true }).species['moltara']).toBeUndefined();
    expect(dexFor(DEX, { ...NO_RULES, arcanaMechanics: true }).species['bellwarden']).toBeUndefined();
  });

  it('accepts a mixed team only with both rules', () => {
    const t = team(
      m('bellwarden', ['death-knell', 'canyon-call', 'protect', 'rest'].filter((id) => dex.species.bellwarden!.learnset.includes(id)), 'resonance'),
      m('moltara', ['shell-burst', 'bug-bite', 'protect', 'rest'], 'swarm'),
      m('snorlax', ['protect', 'rest', 'body-slam', 'crunch']), m('blissey', ['protect', 'soft-boiled', 'seismic-toss', 'toxic']),
      m('gengar', ['protect', 'rest', 'shadow-ball', 'substitute']), m('golem', ['canyon-call', 'protect', 'rest', 'earthquake']),
    );
    const bell = t.members[0]!;
    bell.moves = [...new Set([...bell.moves, ...dex.species.bellwarden!.learnset])].slice(0, 4);
    t.members.forEach((x, i) => (x.item = ['leftovers', 'sitrus-berry', 'lum-berry', 'focus-sash', 'life-orb', 'expert-belt'][i]!));
    const v = validateTeam(DEX, t, both);
    expect(v.ok ? [] : v.errors).toEqual([]);
    expect(validateTeam(DEX, t, { ...NO_RULES, arenaOriginals: true }).ok).toBe(false);
    expect(validateTeam(DEX, t, { ...NO_RULES, arcanaMechanics: true }).ok).toBe(false);
  });

  const echoBattle = (foe: TeamMemberSet) => createBattle(
    dex, 'singles',
    [team(m('golem', ['canyon-call', 'protect']), m('snorlax', ['protect'])), team(foe, m('blissey', ['protect']))],
    ['A', 'B'], 7,
  ).state;

  it('a knockout by an echo cancels a debt', () => {
    let s = echoBattle(m('snorlax', ['rest', 'splash']));
    s = applyTurn(s, dex, [use(0), use(1)], OPTS).state;
    lead(s, 0).debt = { amount: 10, turn: s.turn - 1, dueTurn: s.turn + 3 };
    lead(s, 1).hp = 1;
    s = applyTurn(s, dex, [use(1), use(1)], OPTS).state;
    expect(s.sides[1].team[0]!.fainted).toBe(true);
    expect(lead(s, 0).debt).toBeUndefined();
  });

  it('an echo that drops the holder below half triggers Kintsugi', () => {
    let s = echoBattle(m('claydol', ['rest', 'splash'], 'kintsugi'));
    s = applyTurn(s, dex, [use(0), use(1)], OPTS).state;
    const foe = lead(s, 1);
    foe.hp = Math.ceil(foe.maxHp / 2);
    foe.kintsugiUsed = false;
    s = applyTurn(s, dex, [use(1), use(1)], OPTS).state;
    expect(lead(s, 1).boosts.spd).toBe(2);
  });

  it('bot battles with both rules run to the end without throwing', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const format = seed % 2 ? 'singles' : 'doubles';
      const teams = [buildBotTeam(DEX, seed, 'a', 'hard', both), buildBotTeam(DEX, seed + 1000, 'b', 'hard', both)] as [TeamSet, TeamSet];
      // Put content from both batches into every battle.
      teams[0].members[0] = m('bellwarden', ['death-knell', 'protect'], 'resonance');
      teams[0].members[1] = m('moltara', ['shell-burst', 'u-turn'], 'swarm');
      teams[1].members[0] = m('magmortar', ['borrowed-flame', 'protect']);
      teams[1].members[1] = m('oathound', ['blood-vow', 'drain-punch'], 'true-to-word');
      let s = createBattle(dex, format, teams, ['A', 'B'], seed).state;
      const bots = [new Bot(dex, seed, 'hard'), new Bot(dex, seed + 1, 'hard')];
      for (let i = 0; i < 300 && s.phase !== 'ended'; i++) {
        s = applyTurn(s, dex, [bots[0]!.choose(s, 0), bots[1]!.choose(s, 1)]).state;
        for (const side of s.sides) for (const c of side.team) expect(c.hp).toBeGreaterThanOrEqual(0);
      }
      expect(s.phase).toBe('ended');
    }
  }, 120_000);
});
