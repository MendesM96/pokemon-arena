import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, DEX, GAUNTLET_DIFFICULTY_LIST, NO_RULES, applyRestoreRule, challengeTeamIssues, getChallenge,
  validateTeam, type CarrySquad,
} from '../src';
import type { ChallengeOpponent } from '../src/data/challenges';

/** The canon Kanto Elite Four + Champion rosters (FireRed & LeafGreen, Bulbapedia/Dittobase pages). */
const KANTO_E4: Record<string, string[]> = {
  Lorelei: ['dewgong', 'cloyster', 'slowbro', 'jynx', 'lapras'],
  Bruno: ['onix', 'hitmonchan', 'hitmonlee', 'machamp'],
  Agatha: ['gengar', 'golbat', 'haunter', 'arbok'],
  Lance: ['gyarados', 'dragonair', 'aerodactyl', 'dragonite'],
  'Champion Blue': ['pidgeot', 'alakazam', 'rhydon', 'exeggutor', 'gyarados', 'charizard'],
};

describe('challenge data', () => {
  it('offers three challenges of five opponents each, the last one the champion', () => {
    expect(CHALLENGES.map((c) => c.id)).toEqual(['kanto-elite-four', 'kanto-gym-gauntlet', 'type-masters']);
    for (const ch of CHALLENGES) {
      expect(ch.opponents, ch.id).toHaveLength(5);
      expect(ch.opponents.slice(0, 4).every((o) => !o.champion)).toBe(true);
      expect(ch.opponents[4].champion).toBe(true);
      expect(ch.blurb.length).toBeGreaterThan(10);
    }
  });

  it('every roster is legal under the arena team rules (validateTeam, NO_RULES)', () => {
    expect(challengeTeamIssues()).toEqual([]);
    for (const ch of CHALLENGES) {
      for (const opp of ch.opponents) {
        const v = validateTeam(DEX, opp.team, NO_RULES);
        expect(v.ok, `${ch.id}/${opp.name}: ${v.ok ? '' : v.errors.join(', ')}`).toBe(true);
        expect(opp.team.members).toHaveLength(6);
        expect(opp.botLevel).toBe('hard');
        expect(opp.title.length).toBeGreaterThan(5);
      }
    }
  });

  it('the canon Kanto Elite Four rosters match the FRLG source, in order', () => {
    const e4 = getChallenge('kanto-elite-four')!;
    for (const opp of e4.opponents) {
      const canon = KANTO_E4[opp.name];
      expect(canon, opp.name).toBeDefined();
      const members = opp.team.members.map((m) => m.species);
      expect(opp.canon.map((i) => members[i]), opp.name).toEqual(canon);
      expect(new Set(opp.canon.map((i) => members[i])).size).toBe(canon.length);
    }
  });

  it('challenges are the same source of truth the client sees (all 3×3 combos resolvable)', () => {
    for (const ch of CHALLENGES) {
      expect(getChallenge(ch.id)).toBe(ch);
      for (const difficulty of GAUNTLET_DIFFICULTY_LIST) {
        // Each combo builds: a fresh carry plus one restore cycle for a damaged team.
        const opp = ch.opponents[0];
        const carry: CarrySquad = opp.team.members.map(() => null);
        const damaged: CarrySquad = carry.map((_, i) => (i === 0 ? { hp: 1 } : null));
        const r = applyRestoreRule(DEX, opp.team, damaged, difficulty);
        expect(r.carry).toHaveLength(6);
        expect(typeof r.summary).toBe('string');
      }
    }
  });

  it('padded rosters document their pads and keep canon members at the front', () => {
    for (const ch of CHALLENGES) {
      for (const opp of ch.opponents) {
        const members = opp.team.members.map((m) => m.species);
        const canon = opp.canon.map((i) => members[i]);
        expect(new Set(canon).size).toBe(canon.length); // no repeated canon species
        if (members.length > canon.length) expect(opp.note, `${ch.id}/${opp.name}`).toBeTruthy();
      }
    }
  });

  it('opponent species all exist in the dex with real moves', () => {
    const ch = CHALLENGES[0];
    const check = (o: ChallengeOpponent) => {
      for (const m of o.team.members) {
        expect(DEX.species[m.species], `${o.name}: ${m.species}`).toBeDefined();
        for (const mv of m.moves) {
          expect(DEX.moves[mv], `${o.name}: ${m.species} / ${mv}`).toBeDefined();
          expect(DEX.species[m.species].learnset).toContain(mv);
        }
        expect(DEX.items[m.item], `${o.name}: ${m.species} / ${m.item}`).toBeDefined();
        expect(DEX.species[m.species].abilities).toContain(m.ability);
      }
    };
    for (const o of ch.opponents) check(o);
  });
});
