// The Rival's counter-pick (pure function).
import { describe, expect, it } from 'vitest';
import { buildBotTeam, DEX, typeEffectiveness, validateTeam, type TeamRules, type TeamSet } from '@arena/shared';
import { buildCounterTeam, matchupReport } from '../src/counterpick';
import { FIRE_HEAVY, HAND_BUILT } from './fixtures';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const rivals = SEEDS.map((s) => buildCounterTeam(DEX, HAND_BUILT, s));
const rookies = SEEDS.map((s) => buildBotTeam(DEX, s, 'Arena AI', 'hard'));

describe('buildCounterTeam', () => {
  it('builds legal teams of six distinct species', () => {
    for (const t of rivals) {
      expect(validateTeam(DEX, t).ok).toBe(true);
      expect(new Set(t.members.map((m) => m.species)).size).toBe(6);
    }
  });

  it('respects the battle rules', () => {
    const rules: TeamRules = { blockLegendary: true, blockMythical: true, regions: ['kanto'] };
    for (const s of SEEDS.slice(0, 4)) {
      const t = buildCounterTeam(DEX, HAND_BUILT, s, 'Arena AI', rules);
      expect(validateTeam(DEX, t, rules).ok).toBe(true);
    }
  });

  it('is deterministic per (team, seed) and varies across seeds', () => {
    expect(buildCounterTeam(DEX, HAND_BUILT, 3)).toEqual(rivals[2]);
    const sets = new Set(rivals.map((t) => t.members.map((m) => m.species).sort().join(',')));
    expect(sets.size).toBeGreaterThan(4);
  });

  it('takes less from the player\u2019s attacks than a random strong team does', () => {
    const taken = (ts: TeamSet[]) => avg(ts.map((t) => matchupReport(DEX, HAND_BUILT, t).playerMeanEffectiveness));
    expect(taken(rivals)).toBeLessThan(taken(rookies));
  });

  it('resists a dominant attacking type', () => {
    const fire = SEEDS.map((s) => buildCounterTeam(DEX, FIRE_HEAVY, s));
    for (const t of fire) expect(validateTeam(DEX, t).ok).toBe(true);
    const fireTaken = (ts: TeamSet[]) => avg(ts.flatMap((t) => t.members.map((m) => typeEffectiveness('Fire', DEX.species[m.species].types))));
    expect(fireTaken(fire)).toBeLessThan(0.75);
    expect(fireTaken(fire)).toBeLessThan(fireTaken(rookies) * 0.75);
  });

  it('hits the player super effectively far more often than a random strong team', () => {
    const pairs = (ts: TeamSet[]) => avg(ts.map((t) => matchupReport(DEX, HAND_BUILT, t).superEffectivePairs));
    for (const t of rivals) expect(matchupReport(DEX, HAND_BUILT, t).weakCount).toBeGreaterThanOrEqual(5);
    expect(pairs(rivals)).toBeGreaterThan(pairs(rookies) * 1.3);
  });

  it('depends on the player\u2019s team', () => {
    const other = buildBotTeam(DEX, 99, 'Other', 'hard');
    expect(buildCounterTeam(DEX, other, 3).members.map((m) => m.species)).not.toEqual(rivals[2].members.map((m) => m.species));
  });
});
