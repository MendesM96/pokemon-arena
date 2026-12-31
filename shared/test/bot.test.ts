import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { Bot, buildBotTeam } from '../src/bot';
import { applyTurn, createBattle, getRequest, validateChoice } from '../src/engine';
import { Rng } from '../src/rng';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import type { BattleState, Format, SideChoice, SideId, SlotChoice } from '../src/types';

function randomPlayer(state: BattleState, side: SideId, rng: Rng): SideChoice {
  const req = getRequest(state, DEX, side);
  const used = new Set<number>();
  return req.slots.map((slot): SlotChoice => {
    if (!slot.needed) return { type: 'pass' };
    const free = req.switchTargets.filter((t) => !used.has(t));
    if (slot.forceSwitch || (free.length && !slot.trapped && !slot.charging && rng.chance(1, 10))) {
      const to = free[rng.int(free.length)];
      used.add(to);
      return { type: 'switch', to };
    }
    const ok = slot.moves.filter((m) => !m.disabled);
    return { type: 'move', move: ok.length ? ok[rng.int(ok.length)].index : 0, target: rng.int(state.activeCount) };
  });
}

type Player = (s: BattleState, side: SideId) => SideChoice;

/** Plays one battle; returns the winning side (null on draw / turn cap). */
function duel(format: Format, p0: Player, p1: Player, t0: ReturnType<typeof randomTeam>, t1: ReturnType<typeof randomTeam>, seed: number) {
  let { state } = createBattle(DEX, format, [t0, t1], ['A', 'B'], seed);
  for (let i = 0; i < 400 && state.phase !== 'ended'; i++) {
    const c0 = p0(state, 0);
    const c1 = p1(state, 1);
    for (const [side, c] of [[0, c0], [1, c1]] as const) {
      const err = validateChoice(state, DEX, side, c);
      if (err) throw new Error(`illegal bot/player choice (side ${side}): ${err} ${JSON.stringify(c)}`);
    }
    state = applyTurn(state, DEX, [c0, c1]).state;
  }
  return state.winner;
}

describe('bot team builder', () => {
  it('always builds legal, varied teams', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const t = buildBotTeam(DEX, seed);
      expect(validateTeam(DEX, t).ok, `seed ${seed}`).toBe(true);
      for (const m of t.members) seen.add(m.species);
      for (const m of t.members) expect(m.moves.some((x) => DEX.moves[x].category !== 'status')).toBe(true);
    }
    expect(seen.size).toBeGreaterThan(30);
  });
});

describe('bot play', () => {
  it.each(['singles', 'doubles'] as Format[])('only ever makes legal %s choices', (format) => {
    for (let seed = 1; seed <= 25; seed++) {
      const bots = [new Bot(DEX, seed, 'hard'), new Bot(DEX, seed + 99, 'normal')];
      const winner = duel(format, (s, side) => bots[0].choose(s, side), (s, side) => bots[1].choose(s, side), buildBotTeam(DEX, seed), buildBotTeam(DEX, seed + 500), seed);
      expect(winner === 0 || winner === 1 || winner === null).toBe(true);
    }
  }, 60_000);

  it.each(['singles', 'doubles'] as Format[])('the hard bot clearly beats a random-move player in %s', (format) => {
    let wins = 0;
    const games = 40;
    for (let g = 0; g < games; g++) {
      const bot = new Bot(DEX, g + 7, 'hard');
      const rng = new Rng({ rng: g * 31 + 5 });
      const botSide: SideId = g % 2 === 0 ? 0 : 1;
      const botTeam = buildBotTeam(DEX, g + 3);
      const rndTeam = randomTeam(DEX, g + 777);
      const players: [Player, Player] = botSide === 0
        ? [(s, side) => bot.choose(s, side), (s, side) => randomPlayer(s, side, rng)]
        : [(s, side) => randomPlayer(s, side, rng), (s, side) => bot.choose(s, side)];
      const w = duel(format, players[0], players[1], botSide === 0 ? botTeam : rndTeam, botSide === 0 ? rndTeam : botTeam, g + 1);
      if (w === botSide) wins++;
    }
    expect(wins / games).toBeGreaterThan(0.8);
  }, 120_000);

  it.each(['singles', 'doubles'] as Format[])('hard beats normal in %s', (format) => {
    let hard = 0;
    const games = 160;
    for (let g = 0; g < games; g++) {
      const a = new Bot(DEX, g + 1, 'hard');
      const b = new Bot(DEX, g + 2, 'normal');
      const hardSide: SideId = g % 2 === 0 ? 0 : 1;
      const w = duel(format, (s, side) => (hardSide === 0 ? a : b).choose(s, side), (s, side) => (hardSide === 1 ? a : b).choose(s, side), buildBotTeam(DEX, g + 11), buildBotTeam(DEX, g + 12), g + 1);
      if (w === hardSide) hard++;
    }
    expect(hard / games).toBeGreaterThan(0.54);
  }, 120_000);
});
