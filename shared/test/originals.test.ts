// Arena Originals (rule flag `arenaOriginals`): Relay, Echo, Oath, Tether, Good Hands, the content
// gate, hidden information, and the invariance of everything with the rule off.
import { describe, expect, it } from 'vitest';
import {
  ABILITIES, Bot, buildBotTeam, CUSTOM_ADDITIONS, CUSTOM_ABILITIES, CUSTOM_MECHANICS, CUSTOM_MOVES, CUSTOM_SPECIES,
  DEX, dexFor, FULL_DEX, NO_RULES, parseRules, randomTeam, sameRules, describeRules, validateTeam, viewFor,
  createBattle, applyTurn, type BattleEvent, type BattleState, type EngineOptions, type Format,
  type SideChoice, type SlotChoice, type TeamMemberSet, type TeamSet,
} from '../src';

const rulesOn = { ...NO_RULES, arenaOriginals: true };
const opts: EngineOptions = { forceHit: true, forceCrit: false, forceRoll: 100, forceSecondary: false, forceStatusAct: true };

const mon = (species: string, moves: string[], ability = ''): TeamMemberSet => ({ species, moves, item: '', ability });
const BENCH = ['snorlax', 'blissey', 'lapras', 'milotic', 'slowbro'];
const team = (...lead: TeamMemberSet[]): TeamSet => ({
  name: 't',
  members: [...lead, ...BENCH.map((s) => mon(s, ['splash', 'protect', 'tackle', 'rest']))].slice(0, 6),
});

function battle(a: TeamSet, b: TeamSet, seed = 1, format: Format = 'singles') {
  let { state } = createBattle(FULL_DEX, format, [a, b], ['A', 'B'], seed);
  const turn = (x: SlotChoice | SideChoice, y: SlotChoice | SideChoice): BattleEvent[] => {
    const r = applyTurn(state, FULL_DEX, [Array.isArray(x) ? x : [x], Array.isArray(y) ? y : [y]], opts);
    state = r.state;
    return r.events;
  };
  return { turn, get state(): BattleState { return state; } };
}

const use = (move: number): SlotChoice => ({ type: 'move', move });
const swap = (to: number): SlotChoice => ({ type: 'switch', to });
const pass: SlotChoice = { type: 'pass' };
const active = (s: BattleState, side: 0 | 1) => s.sides[side].team[s.sides[side].active[0]!]!;
const hits = (ev: BattleEvent[], source: string) => ev.filter((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === source);
const said = (ev: BattleEvent[], text: string) => ev.some((e) => e.t === 'info' && e.msg.includes(text));

/** A foe that only does harmless things: 0 splash, 1 protect. */
const dummy = (species = 'snorlax') => team(mon(species, ['splash', 'protect', 'tackle', 'rest']), mon('wobbuffet', ['splash', 'protect', 'tackle', 'rest']));

describe('content and gate', () => {
  it('ships exactly what the registry lists, and every reference resolves', () => {
    const m = CUSTOM_MECHANICS.find((x) => x.id === 'originals')!;
    expect(m.flag).toBe('arenaOriginals');
    expect([...m.speciesIds!].sort()).toEqual(Object.keys(CUSTOM_SPECIES).sort());
    expect([...m.moveIds!].sort()).toEqual(Object.keys(CUSTOM_MOVES).sort());
    expect([...m.abilityIds!].sort()).toEqual(Object.keys(CUSTOM_ABILITIES).sort());
    for (const s of Object.values(CUSTOM_SPECIES)) {
      expect(s.learnset.length).toBeGreaterThanOrEqual(10);
      for (const id of s.learnset) expect(FULL_DEX.moves[id], `${s.id}: ${id}`).toBeDefined();
      for (const a of s.abilities) expect(ABILITIES[a]).toBeDefined();
    }
    for (const id of Object.keys(CUSTOM_ADDITIONS)) expect(DEX.species[id], id).toBeDefined();
    for (const id of Object.keys(CUSTOM_MOVES)) expect(Object.values(FULL_DEX.species).some((s) => s.learnset.includes(id)), id).toBe(true);
  });

  it('Oathound is Dark/Fighting and its signature Blood Vow is a Dark move', () => {
    expect(FULL_DEX.species.oathound!.types).toEqual(['Dark', 'Fighting']);
    expect(FULL_DEX.moves['blood-vow']!.type).toBe('Dark');
  });

  it('the base dex is untouched and dexFor returns it unchanged with the rule off', () => {
    expect(dexFor(DEX, NO_RULES)).toBe(DEX);
    expect(dexFor(DEX, undefined)).toBe(DEX);
    expect(dexFor(DEX, { ...NO_RULES, customMechanics: true })).toBe(DEX);
    expect(Object.keys(DEX.species)).toHaveLength(1025);
    expect(DEX.species.bellwarden).toBeUndefined();
    expect(DEX.moves['sworn-strike']).toBeUndefined();
    expect(DEX.species.bisharp!.learnset).not.toContain('sworn-strike');
    expect(DEX.species.bisharp!.abilities).not.toContain('true-to-word');
  });

  it('existing species gain abilities and moves appended, never replaced', () => {
    for (const [id, add] of Object.entries(CUSTOM_ADDITIONS)) {
      const base = DEX.species[id]!;
      const ext = FULL_DEX.species[id]!;
      expect(ext.abilities).toEqual([...base.abilities, ...(add.abilities ?? [])]);
      expect(ext.learnset).toEqual([...base.learnset, ...(add.moves ?? [])]);
    }
    expect(dexFor(FULL_DEX, rulesOn)).toBe(FULL_DEX); // idempotent
  });

  it('parses, compares and describes the rule', () => {
    expect(parseRules({ arenaOriginals: true }).arenaOriginals).toBe(true);
    expect(parseRules({ arenaOriginals: 'yes' }).arenaOriginals).toBeUndefined();
    expect(parseRules({}).arenaOriginals).toBeUndefined();
    expect(sameRules(NO_RULES, rulesOn)).toBe(false);
    expect(sameRules(NO_RULES, { ...NO_RULES, arenaOriginals: false })).toBe(true);
    expect(describeRules(rulesOn)).toBe('Arena Originals');
  });

  it('validation accepts the content only under the rule', () => {
    const custom = team(
      mon('oathound', ['sworn-strike', 'vowfire', 'blood-vow', 'protect'], 'true-to-word'),
      mon('bisharp', ['sworn-strike', 'protect', 'iron-head', 'night-slash'], 'true-to-word'),
    );
    const items = ['leftovers', 'sitrus-berry', 'lum-berry', 'focus-sash', 'life-orb', 'oran-berry'];
    custom.members = custom.members.map((m, i) => ({ ...m, item: items[i]!, moves: i < 2 ? m.moves : DEX.species[m.species]!.learnset.slice(0, 4), ability: i < 2 ? m.ability : undefined }));
    expect(validateTeam(DEX, custom, rulesOn)).toMatchObject({ ok: true });
    const off = validateTeam(DEX, custom, NO_RULES);
    expect(off.ok).toBe(false);
    if (!off.ok) {
      expect(off.errors.join('\n')).toContain('Oathound is custom content');
      expect(off.errors.join('\n')).toContain('Sworn Strike is custom content');
      expect(off.errors.join('\n')).toContain('True to Word is custom content');
    }
  });

  it('a custom ability is inert when the battle dex does not grant it', () => {
    const t = team(mon('bisharp', ['tackle'], 'true-to-word'));
    expect(createBattle(DEX, 'singles', [t, dummy()], ['A', 'B'], 1).state.sides[0].team[0]!.ability).toBe('');
    expect(createBattle(FULL_DEX, 'singles', [t, dummy()], ['A', 'B'], 1).state.sides[0].team[0]!.ability).toBe('true-to-word');
  });
});

describe('rule off: everything as before', () => {
  it('bot teams, random teams and battles never contain custom content', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const t of [buildBotTeam(DEX, seed, 'b', 'hard', NO_RULES), randomTeam(DEX, seed)]) {
        for (const m of t.members) {
          expect(DEX.species[m.species]).toBeDefined();
          for (const mv of m.moves) expect(CUSTOM_MOVES[mv]).toBeUndefined();
          expect(CUSTOM_ABILITIES[m.ability ?? '']).toBeUndefined();
        }
      }
      expect(buildBotTeam(DEX, seed, 'b', 'hard', NO_RULES)).toEqual(buildBotTeam(DEX, seed, 'b', 'hard'));
    }
  });

  it('the extended dex plays an ordinary battle byte-identically', () => {
    const teams: [TeamSet, TeamSet] = [buildBotTeam(DEX, 5), buildBotTeam(DEX, 6)];
    const run = (dex: typeof DEX) => {
      let { state, events } = createBattle(dex, 'singles', teams, ['A', 'B'], 9);
      const bots = [new Bot(dex, 1), new Bot(dex, 2)];
      const log = [...events];
      for (let i = 0; i < 40 && state.phase !== 'ended'; i++) {
        const r = applyTurn(state, dex, [bots[0]!.choose(state, 0), bots[1]!.choose(state, 1)]);
        state = r.state;
        log.push(...r.events);
      }
      return JSON.stringify({ state, log });
    };
    expect(run(FULL_DEX)).toBe(run(DEX));
    expect(run(DEX)).not.toMatch(/"(echoes|oaths|tethers|relayTurn)"/);
  });

  it('with the rule on, bot teams can use the new content and stay legal', () => {
    let seen = false;
    for (let seed = 1; seed <= 300 && !seen; seed++) {
      const t = buildBotTeam(DEX, seed, 'b', 'normal', rulesOn);
      expect(validateTeam(DEX, t, rulesOn).ok).toBe(true);
      seen = t.members.some((m) => CUSTOM_SPECIES[m.species] || m.moves.some((mv) => CUSTOM_MOVES[mv]));
    }
    expect(seen).toBe(true);
  });
});

describe('Relay and Good Hands', () => {
  const pivoter = (ability: string) => mon('parrotide', ['tag-wave', 'splash', 'protect', 'tackle'], ability);
  const runner = mon('hitmontop', ['handoff-kick', 'splash', 'protect', 'tackle']);
  const run = (ability: string) => {
    const b = battle(team(pivoter(ability), runner), dummy('slowbro'));
    b.turn(use(0), use(0));
    expect(b.state.phase).toBe('replace');
    const entry = b.turn(swap(1), pass);
    return { b, entry };
  };

  it('a relay move is 1.5x on the first turn after a pivot entry only', () => {
    const { b } = run('');
    expect(viewFor(b.state, 0).sides[0].team[1]!.relay).toBe(true);
    expect(viewFor(b.state, 1).sides[0].team.some((c) => c.relay)).toBe(false);
    const first = b.turn(use(0), use(0));
    const second = b.turn(use(0), use(0));
    expect(said(first, 'relayed')).toBe(true);
    expect(said(second, 'relayed')).toBe(false);
    expect(hits(first, 'move')[0]!.amount / hits(second, 'move')[0]!.amount).toBeCloseTo(1.5, 1);
  });

  it('a hard switch gives no relay bonus', () => {
    const b = battle(team(pivoter(''), runner), dummy('blissey'));
    b.turn(swap(1), use(0));
    expect(said(b.turn(use(0), use(0)), 'relayed')).toBe(false);
  });

  it('Good Hands raises the Speed of the ally pivoted in', () => {
    const { b, entry } = run('good-hands');
    expect(said(entry, 'Good Hands set up')).toBe(true);
    expect(active(b.state, 0).boosts.spe).toBe(1);
    expect(run('').b.state.sides[0].team[1]!.boosts.spe).toBe(0);
  });
});

describe('Echo', () => {
  const caller = (ability = '') => team(mon('bellwarden', ['canyon-call', 'splash', 'protect', 'tackle'], ability));
  const echoOf = (ability: string) => {
    const b = battle(caller(ability), dummy('blissey'));
    const first = b.turn(use(0), use(0));
    expect(hits(first, 'echo')).toHaveLength(0);
    const second = b.turn(use(1), use(0));
    return { b, first: hits(first, 'move')[0]!.amount, echo: hits(second, 'echo')[0]!.amount };
  };

  it('hits again at 40% at the end of the next turn, once', () => {
    const { b, first, echo } = echoOf('');
    expect(echo / first).toBeCloseTo(0.4, 1);
    expect(hits(b.turn(use(1), use(0)), 'echo')).toHaveLength(0);
  });

  it('Resonance makes it 70%', () => {
    const { first, echo } = echoOf('resonance');
    expect(echo / first).toBeCloseTo(0.7, 1);
  });

  it('lands on whoever stands in the slot, even through Protect', () => {
    const b = battle(caller(), dummy('blissey'));
    b.turn(use(0), use(0));
    const ev = b.turn(use(1), swap(1));
    expect(hits(ev, 'echo')).toHaveLength(1);
    expect(active(b.state, 1).species).toBe('wobbuffet');
    expect(active(b.state, 1).hp).toBeLessThan(active(b.state, 1).maxHp);
    b.turn(use(0), use(0));
    expect(hits(b.turn(use(1), use(1)), 'echo')).toHaveLength(1);
  });
});

describe('Oath', () => {
  const sworn = (ability = '', move = 'sworn-strike') => team(mon('oathound', [move, 'splash', 'protect', 'tackle'], ability));
  /** A seed whose first oath waits `delay` turns. */
  const seedFor = (delay: number) => {
    for (let seed = 1; seed < 100; seed++) {
      const b = battle(sworn(), dummy('blissey'), seed);
      b.turn(use(0), use(0));
      if (b.state.oaths![0]!.due === 1 + delay) return seed;
    }
    throw new Error('no seed');
  };

  it.each([1, 2])('strikes at the end of the turn %i turn(s) later', (delay) => {
    const b = battle(sworn(), dummy('blissey'), seedFor(delay));
    const declared = b.turn(use(0), use(0));
    expect(said(declared, 'swore an oath')).toBe(true);
    expect(hits(declared, 'oath')).toHaveLength(0);
    for (let t = 1; t <= delay; t++) expect(hits(b.turn(use(1), use(0)), 'oath')).toHaveLength(t === delay ? 1 : 0);
    expect(b.state.oaths).toEqual([]);
  });

  it('the strike turn is never visible: views and events are identical for both delays', () => {
    const [a, b] = [seedFor(1), seedFor(2)].map((seed) => {
      const x = battle(sworn(), dummy('blissey'), seed);
      const events = x.turn(use(0), use(0));
      return { events, views: [viewFor(x.state, 0), viewFor(x.state, 1)] };
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(a)).not.toContain('due');
    expect(a!.views[1]!.field.sides[0]).toEqual(['Oath: Sworn Strike']);
  });

  it('the bot chooses the same way whatever the hidden delay is', () => {
    const b = battle(sworn(), dummy('blissey'));
    b.turn(use(0), use(0));
    const peek = (due: number) => {
      const s = structuredClone(b.state);
      s.oaths![0]!.due = due;
      return [new Bot(FULL_DEX, 3).choose(s, 0), new Bot(FULL_DEX, 3).choose(s, 1)];
    };
    expect(peek(2)).toEqual(peek(3));
  });

  it('switching out cancels it', () => {
    const b = battle(sworn(), dummy('blissey'));
    b.turn(use(0), use(0));
    const ev = b.turn(swap(1), use(0));
    expect(said(ev, 'was broken')).toBe(true);
    expect(b.state.oaths).toEqual([]);
    expect(hits([...ev, ...b.turn(use(0), use(0))], 'oath')).toHaveLength(0);
  });

  it('only one oath may be pending per side', () => {
    const b = battle(sworn(), dummy('blissey'), seedFor(2));
    b.turn(use(0), use(0));
    const ev = b.turn(use(0), use(0));
    expect(ev.some((e) => e.t === 'fail')).toBe(true);
  });

  it('Protect on the strike turn blocks it', () => {
    const b = battle(sworn(), dummy('blissey'), seedFor(1));
    b.turn(use(0), use(0));
    const ev = b.turn(use(1), use(1));
    expect(ev.some((e) => e.t === 'protected')).toBe(true);
    expect(hits(ev, 'oath')).toHaveLength(0);
    expect(b.state.oaths).toEqual([]);
  });

  it('True to Word strikes 1.3x harder; Blood Vow costs 1/8 max HP', () => {
    const strike = (ability: string) => {
      const b = battle(sworn(ability), dummy(), seedFor(1));
      b.turn(use(0), use(0));
      return hits(b.turn(use(1), use(0)), 'oath')[0]!.amount;
    };
    expect(strike('true-to-word') / strike('')).toBeCloseTo(1.3, 1);
    const b = battle(sworn('', 'blood-vow'), dummy('blissey'));
    b.turn(use(0), use(0));
    const hound = active(b.state, 0);
    expect(hound.hp).toBe(hound.maxHp - Math.floor(hound.maxHp / 8));
  });

  it('in Doubles it retargets when the declared slot is empty and follows the slot otherwise', () => {
    const two = team(mon('oathound', ['sworn-strike', 'splash', 'protect', 'tackle']), mon('snorlax', ['splash', 'protect', 'tackle', 'rest']));
    const b = battle(two, dummy('blissey'), 1, 'doubles');
    b.turn([{ type: 'move', move: 0, target: 1 }, use(0)], [use(0), use(0)]);
    const ev = [...b.turn([use(1), use(0)], [use(0), use(0)]), ...b.turn([use(1), use(0)], [use(0), use(0)])];
    expect(hits(ev, 'oath')).toEqual([expect.objectContaining({ target: { side: 1, slot: 1 } })]);
  });
});

describe('Tether', () => {
  const linker = (move: string, ability = '') => team(mon('silkmarten', [move, 'splash', 'protect', 'tackle'], ability));
  const foeMax = (s: BattleState) => active(s, 1).maxHp;

  it('Lifeline drains 1/10 for three turns, then wears off', () => {
    const b = battle(linker('lifeline'), team(mon('blissey', ['splash', 'protect', 'tackle', 'rest'])));
    b.turn(swap(0 + 1), use(0)); // bench Snorlax in, back again, so the linker can be damaged first
    b.turn(swap(0), use(2));
    const ticks = [b.turn(use(0), use(0)), b.turn(use(1), use(0)), b.turn(use(1), use(0))];
    for (const ev of ticks) expect(hits(ev, 'tether').map((e) => e.amount)).toEqual([Math.floor(foeMax(b.state) / 10)]);
    expect(said(ticks[2]!, 'wore off')).toBe(true);
    expect(b.state.tethers).toEqual([]);
    expect(hits(b.turn(use(1), use(0)), 'tether')).toHaveLength(0);
  });

  it('Live Wire chips the foe and half as much the user', () => {
    const b = battle(linker('live-wire'), dummy('blissey'));
    const ev = b.turn(use(0), use(0));
    const chip = Math.floor(foeMax(b.state) / 10);
    expect(hits(ev, 'tether').map((e) => [e.target.side, e.amount])).toEqual([[1, chip], [0, Math.floor(chip / 2)]]);
  });

  it('Snare Line lowers Speed each turn and is shown to both players', () => {
    const b = battle(linker('snare-line'), dummy('blissey'));
    b.turn(use(0), use(0));
    expect(active(b.state, 1).boosts.spe).toBe(-1);
    b.turn(use(1), use(0));
    expect(active(b.state, 1).boosts.spe).toBe(-2);
    for (const side of [0, 1] as const) expect(viewFor(b.state, side).field.sides[1]).toContain('Tethered: Snare Line (1)');
  });

  it.each([0, 1] as const)('snaps when side %i switches', (side) => {
    const b = battle(linker('lifeline'), dummy('blissey'));
    b.turn(use(0), use(0));
    const ev = b.turn(side === 0 ? swap(1) : use(1), side === 1 ? swap(1) : use(0));
    expect(said(ev, 'snapped')).toBe(true);
    expect(b.state.tethers).toEqual([]);
  });

  it('Knotmaker lasts five turns and moves to the replacement, but snaps if its holder leaves', () => {
    const b = battle(linker('lifeline', 'knotmaker'), dummy('blissey'));
    b.turn(use(0), use(0));
    expect(b.state.tethers![0]!.turns).toBe(4);
    const ev = b.turn(use(1), swap(1));
    expect(said(ev, 'caught Wobbuffet')).toBe(true);
    expect(hits(ev, 'tether')[0]!.target.side).toBe(1);
    b.turn(swap(1), use(0));
    expect(b.state.tethers).toEqual([]);
  });
});
