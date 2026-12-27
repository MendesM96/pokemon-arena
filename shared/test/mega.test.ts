// Mega Evolution as a battle choice: starts normal, transforms when the turn resolves, one per player per battle.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle, getRequest, validateChoice } from '../src/engine';
import { Bot } from '../src/bot';
import { viewFor } from '../src/view';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';

const fixed = { forceCrit: false, forceRoll: 100, forceHit: true };
const M = (move = 0, mega = false, target?: number): SlotChoice => (mega ? { type: 'move', move, mega: true, target } : { type: 'move', move, target });
const member = (species: string, item: string, moves = ['tackle', 'protect', 'tackle', 'tackle']) => ({ species, moves, item, ability: '' });
const team = (...members: ReturnType<typeof member>[]): TeamSet => {
  const out = [...members];
  const fillers = ['snorlax', 'machamp', 'pikachu', 'golem', 'lapras'];
  while (out.length < 6) out.push(member(fillers[out.length - members.length]!, ''));
  return { name: 'x', members: out };
};
const start = (t0: TeamSet, t1: TeamSet, format: Format = 'singles', seed = 11): BattleState => createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
const turn = (s: BattleState, c0: SideChoice, c1: SideChoice) => applyTurn(s, DEX, [c0, c1], fixed);
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const evs = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
const foeTeam = () => team(member('snorlax', ''));

describe('mega evolution is a battle choice', () => {
  it('a stone holder starts the battle in its normal forme and is offered the Mega control', () => {
    const s = start(team(member('charizard', 'charizardite-x')), foeTeam());
    const c = active(s, 0);
    expect(c.species).toBe('charizard');
    expect(c.types).toEqual(['Fire', 'Flying']);
    expect(c.item).toBe('charizardite-x');
    expect(s.mega).toEqual([false, false]);
    expect(getRequest(s, DEX, 0).slots[0].mega).toBe('available');
    expect(getRequest(s, DEX, 1).slots[0].mega).toBe('none');
    expect(validateChoice(s, DEX, 0, [M(0, true)])).toBeNull();
  });

  it('transforms mid-turn: the move executes in the new forme (stats, types, ability)', () => {
    const t0 = team(member('charizard', 'charizardite-x', ['fire-punch', 'protect', 'tackle', 'tackle']));
    const s = start(t0, foeTeam());
    const plain = turn(s, [M(0)], [M(1)]); // foe protects: no damage, just to compare the later hit
    expect(evs(plain.events, 'mega')).toHaveLength(0);
    const base = evs(turn(s, [M(0)], [M(3)]).events, 'damage').find((e) => e.target.side === 1 && e.source === 'move')!;
    const r = turn(s, [M(0, true)], [M(3)]);
    const mega = evs(r.events, 'damage').find((e) => e.target.side === 1 && e.source === 'move')!;
    expect(mega.amount).toBeGreaterThan(base.amount); // Mega Charizard X: 130 Atk (and Tough Claws on a contact move)
    // The transformation is announced before the move, publicly.
    const order = r.events.map((e) => e.t);
    expect(order.indexOf('mega')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('mega')).toBeLessThan(order.indexOf('move'));
    const c = active(r.state, 0);
    expect(c.species).toBe('charizard-mega-x');
    expect(c.types).toEqual(['Fire', 'Dragon']);
    expect(c.ability).toBe('tough-claws');
    expect(c.item).toBe('charizardite-x'); // the stone is kept
    expect(r.state.mega).toEqual([true, false]);
    expect(c.hp).toBe(c.maxHp - (evs(r.events, 'damage').find((e) => e.target.side === 0)?.amount ?? 0)); // HP is kept, not refilled
  });

  it('uses the post-Mega Speed for this turn\'s move order', () => {
    // Beedrill (75 base Speed) is slower than Alakazam (120) but Mega Beedrill (145) is faster.
    const t0 = team(member('beedrill', 'beedrillite'));
    const t1 = team(member('alakazam', ''));
    const s = start(t0, t1);
    const firstMover = (r: ReturnType<typeof turn>) => evs(r.events, 'move')[0].pos.side;
    expect(firstMover(turn(s, [M(0)], [M(0)]))).toBe(1);
    expect(firstMover(turn(s, [M(0, true)], [M(0)]))).toBe(0);
  });

  it('the new forme ability applies right away (Drought from Mega Charizard Y)', () => {
    const s = start(team(member('charizard', 'charizardite-y')), foeTeam());
    expect(s.weather).toBeNull();
    const r = turn(s, [M(0, true)], [M(0)]);
    expect(r.state.weather?.type).toBe('heatwave');
  });

  it('enforces one Mega Evolution per player per battle, even with two stones on the team', () => {
    const t0 = team(member('charizard', 'charizardite-x'), member('blastoise', 'blastoisinite'));
    let s = start(t0, foeTeam());
    s = turn(s, [M(0, true)], [M(1)]).state; // Charizard megas
    expect(active(s, 0).species).toBe('charizard-mega-x');
    s = turn(s, [{ type: 'switch', to: 1 }], [M(1)]).state;
    expect(active(s, 0).species).toBe('blastoise'); // the second stone holder stays normal
    const req = getRequest(s, DEX, 0).slots[0];
    expect(req.mega).toBe('used');
    expect(validateChoice(s, DEX, 0, [M(0, true)])).toMatch(/already used/);
    expect(() => turn(s, [M(0, true)], [M(1)])).toThrow(/Invalid choice/);
    const r = turn(s, [M(0)], [M(1)]);
    expect(active(r.state, 0).species).toBe('blastoise');
  });

  it('switching out and back in keeps the Mega forme and the spent flag', () => {
    const t0 = team(member('charizard', 'charizardite-x'), member('blastoise', 'blastoisinite'));
    let s = start(t0, foeTeam());
    s = turn(s, [M(0, true)], [M(1)]).state;
    s = turn(s, [{ type: 'switch', to: 1 }], [M(1)]).state;
    expect(s.sides[0].team[0].species).toBe('charizard-mega-x'); // benched, still Mega
    s = turn(s, [{ type: 'switch', to: 0 }], [M(1)]).state;
    const c = active(s, 0);
    expect(c.species).toBe('charizard-mega-x');
    expect(c.types).toEqual(['Fire', 'Dragon']);
    expect(c.ability).toBe('tough-claws');
    expect(s.mega[0]).toBe(true);
    expect(getRequest(s, DEX, 0).slots[0].mega).toBe('used');
  });

  it('a creature sent out later stays normal while the player\'s Mega is still available', () => {
    const t0 = team(member('snorlax', ''), member('charizard', 'charizardite-x'));
    let s = start(t0, foeTeam());
    s = turn(s, [{ type: 'switch', to: 1 }], [M(1)]).state;
    expect(active(s, 0).species).toBe('charizard'); // switching in does not evolve it
    expect(getRequest(s, DEX, 0).slots[0].mega).toBe('available');
    s = turn(s, [M(0, true)], [M(1)]).state;
    expect(active(s, 0).species).toBe('charizard-mega-x');
  });

  it('rejects illegal Mega requests', () => {
    const noStone = start(team(member('charizard', 'leftovers')), foeTeam());
    expect(validateChoice(noStone, DEX, 0, [M(0, true)])).toMatch(/cannot Mega Evolve/);
    expect(() => turn(noStone, [M(0, true)], [M(1)])).toThrow(/Invalid choice/);

    // The wrong species holding a stone, and a species with no Mega forme.
    expect(validateChoice(start(team(member('blastoise', 'charizardite-x')), foeTeam()), DEX, 0, [M(0, true)])).toMatch(/cannot Mega Evolve/);
    expect(validateChoice(start(team(member('snorlax', 'charizardite-x')), foeTeam()), DEX, 0, [M(0, true)])).toMatch(/cannot Mega Evolve/);

    // A non-boolean flag is rejected rather than coerced.
    const s = start(team(member('charizard', 'charizardite-x')), foeTeam());
    expect(validateChoice(s, DEX, 0, [{ type: 'move', move: 0, mega: 'yes' } as unknown as SlotChoice])).toMatch(/invalid mega flag/);

    // The opponent cannot Mega Evolve through my stone: their own slot has no stone.
    expect(validateChoice(s, DEX, 1, [M(0, true)])).toMatch(/cannot Mega Evolve/);

    // A fainted holder, a switch-out and a replace phase never carry a Mega.
    const dead = start(team(member('charizard', 'charizardite-x'), member('snorlax', '')), foeTeam());
    dead.sides[0].team[0].fainted = true;
    expect(validateChoice(dead, DEX, 0, [M(0, true)])).not.toBeNull();
  });

  it('allows only one Mega per turn even in doubles with two stone holders', () => {
    const t0 = team(member('charizard', 'charizardite-x'), member('blastoise', 'blastoisinite'));
    const s = start(t0, foeTeam(), 'doubles');
    const req = getRequest(s, DEX, 0);
    expect(req.slots.map((x) => x.mega)).toEqual(['available', 'available']);
    expect(validateChoice(s, DEX, 0, [M(0, true, 0), M(0, true, 0)])).toMatch(/only one Mega/);
    expect(validateChoice(s, DEX, 0, [M(0, true, 0), M(0, false, 0)])).toBeNull();
    const r = applyTurn(s, DEX, [[M(0, false, 0), M(0, true, 0)], [M(1), M(1)]], fixed);
    expect(r.state.sides[0].team[1].species).toBe('blastoise-mega');
    expect(r.state.sides[0].team[0].species).toBe('charizard');
  });

  it('leaves Primal Reversion automatic on entry and independent of the Mega choice', () => {
    const t0 = team(member('groudon', 'red-orb'), member('charizard', 'charizardite-x'));
    const s = start(t0, foeTeam());
    expect(active(s, 0).species).toBe('groudon-primal');
    expect(s.mega[0]).toBe(false); // does not spend the player's Mega
    expect(getRequest(s, DEX, 0).slots[0].mega).toBe('none'); // already Primal, and the orb is not a Mega Stone choice
    expect(validateChoice(s, DEX, 0, [M(0, true)])).toMatch(/cannot Mega Evolve/);
    const swapped = turn(s, [{ type: 'switch', to: 1 }], [M(1)]).state;
    expect(getRequest(swapped, DEX, 0).slots[0].mega).toBe('available');
  });

  it('keeps the opponent\'s stone hidden until the transformation, which is public', () => {
    const s = start(team(member('charizard', 'charizardite-x')), team(member('gengar', 'gengarite')));
    const foeView = viewFor(s, 0).sides[1].team[0];
    expect(foeView.species).toBe('gengar');
    expect(foeView.item).toBeUndefined();
    // Their request is theirs only: the view of their creature on my side never carries a Mega flag.
    expect(JSON.stringify(viewFor(s, 0))).not.toContain('gengarite');
    expect(getRequest(s, DEX, 0).slots[0].mega).toBe('available');

    const r = turn(s, [M(1)], [M(0, true)]);
    expect(evs(r.events, 'mega').map((e) => e.name)).toEqual(['Mega Gengar']);
    const after = viewFor(r.state, 0).sides[1].team[0];
    expect(after.species).toBe('gengar-mega');
    expect(after.item).toBe('gengarite');
  });

  it('the bot Mega Evolves when it can, and its choices stay legal', () => {
    const s = start(team(member('charizard', 'charizardite-x')), foeTeam());
    const choice = new Bot(DEX, 3, 'hard').choose(s, 0);
    expect(validateChoice(s, DEX, 0, choice)).toBeNull();
    expect(choice[0]).toMatchObject({ type: 'move', mega: true });
    const r = turn(s, choice, [M(1)]);
    expect(active(r.state, 0).species).toBe('charizard-mega-x');
  });
});
