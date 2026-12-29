import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHALLENGES, DEX, GAUNTLET_DIFFICULTY_LIST, GENERATIONS, NO_RULES, applyRestoreRule, challengeTeamIssues, getChallenge,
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

/** The full challenge band: id -> ladder length (canon badge/E4 order per region). */
const LADDER_LENGTHS: Record<string, number> = {
  'kanto-elite-four': 5,
  'kanto-gym-gauntlet': 5,
  'type-masters': 5,
  'johto-elite-four': 5,
  'johto-gym-gauntlet': 8,
  'hoenn-elite-four': 5,
  'hoenn-gym-gauntlet': 9,
  'sinnoh-elite-four': 5,
  'sinnoh-gym-gauntlet': 8,
  'unova-elite-four': 5,
  'kalos-elite-four': 5,
  'alola-elite-four': 5,
  'galar-gym-circuit': 9,
  'paldea-gym-circuit': 9,
};

const ROOT = path.resolve(import.meta.dirname, '../..');
const TRAINERS = path.join(ROOT, 'client', 'public', 'assets', 'trainers');

describe('challenge data', () => {
  it('offers every regional challenge with its canon ladder length, champion last', () => {
    expect(CHALLENGES.map((c) => c.id)).toEqual(Object.keys(LADDER_LENGTHS));
    for (const ch of CHALLENGES) {
      expect(ch.opponents, ch.id).toHaveLength(LADDER_LENGTHS[ch.id]);
      expect(ch.opponents.slice(0, -1).every((o) => !o.champion), ch.id).toBe(true);
      expect(ch.opponents[ch.opponents.length - 1].champion, ch.id).toBe(true);
      expect(ch.blurb.length).toBeGreaterThan(10);
      expect(ch.source, ch.id).toBeTruthy();
    }
  });

  it('groups the challenges by canon region', () => {
    const genIds = new Set(GENERATIONS.map((g) => g.id));
    for (const ch of CHALLENGES) expect(genIds.has(ch.region), ch.id).toBe(true);
    expect(CHALLENGES.filter((ch) => ch.region === 'kanto').map((ch) => ch.id))
      .toEqual(['kanto-elite-four', 'kanto-gym-gauntlet', 'type-masters']);
    for (const region of ['johto', 'hoenn', 'sinnoh', 'unova', 'kalos', 'alola', 'galar', 'paldea']) {
      expect(CHALLENGES.some((ch) => ch.region === region), region).toBe(true);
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

  it('every opponent documents its canon core in canon order, with a note when padded', () => {
    for (const ch of CHALLENGES) {
      for (const opp of ch.opponents) {
        const members = opp.team.members.map((m) => m.species);
        const canon = opp.canon.map((i) => members[i]);
        expect(new Set(canon).size).toBe(canon.length); // no repeated canon species
        expect(canon.every((s) => DEX.species[s]), `${ch.id}/${opp.name}: ${canon.join(',')}`).toBe(true);
        if (members.length > canon.length) expect(opp.note, `${ch.id}/${opp.name}`).toBeTruthy();
        if (opp.note) expect(opp.note.length).toBeGreaterThan(20);
      }
    }
  });

  it('every opponent has a portrait or emblem asset on disk', () => {
    for (const ch of CHALLENGES) {
      for (const opp of ch.opponents) {
        expect(opp.image, `${ch.id}/${opp.name}`).toMatch(/^\/assets\/trainers\/.+\.png$/);
        const file = path.join(TRAINERS, opp.image!.split('/').pop()!);
        expect(fs.existsSync(file), `missing asset: ${opp.image} (${ch.id}/${opp.name})`).toBe(true);
      }
    }
  });

  it('challenges are the same source of truth the client sees (all difficulty combos resolvable)', () => {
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

  it('opponent species all exist in the dex with real moves', () => {
    for (const ch of CHALLENGES) {
      const check = (o: ChallengeOpponent) => {
        for (const m of o.team.members) {
          expect(DEX.species[m.species], `${ch.id} ${o.name}: ${m.species}`).toBeDefined();
          for (const mv of m.moves) {
            expect(DEX.moves[mv], `${ch.id} ${o.name}: ${m.species} / ${mv}`).toBeDefined();
            expect(DEX.species[m.species].learnset).toContain(mv);
          }
          expect(DEX.items[m.item], `${ch.id} ${o.name}: ${m.species} / ${m.item}`).toBeDefined();
          expect(DEX.species[m.species].abilities).toContain(m.ability);
        }
      };
      for (const o of ch.opponents) check(o);
    }
  });
});
