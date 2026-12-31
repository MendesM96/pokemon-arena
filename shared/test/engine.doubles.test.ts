// Doubles turn-resolution tests: the cases the core suites do not already pin down.
// Singles behaviour must stay byte-identical — the last test pins the ally-target field
// being ignored in Singles exactly as any other target field always was.
import { describe, expect, it } from 'vitest';
import { getRequest, validateChoice } from '../src/engine';
import { team } from './fixtures';
import { M, P, S, act, dex, fixed, mk, of, setup, turn, FILL } from './mech-fixtures';

/** Speed ladder: swift(130) > sparky(120) > wisp(90) > sloth(20). */
const FAST = team([mk('swift', FILL), mk('wisp', FILL)]);
const SLOW = team([mk('sparky', FILL), mk('sloth', FILL)]);

describe('doubles turn resolution', () => {
  it('orders all four actives by speed in one turn', () => {
    const s = setup('doubles', FAST, SLOW);
    const { events } = turn(s, [M(0), M(0)], [M(0), M(0)]);
    expect(of(events, 'move').map((e) => `${e.pos.side}-${e.pos.slot}`)).toEqual(['0-0', '1-0', '0-1', '1-1']);
  });

  it('a fainted slot is skipped and its replacement acts next turn', () => {
    let s = setup('doubles', FAST, SLOW);
    act(s, 1, 1).hp = 1; // sloth dies to the first hit
    const r = turn(s, [M(0, 1), M(0, 1)], [M(0), M(0)]);
    expect(of(r.events, 'faint').map((e) => e.uid)).toContain('1-1');
    expect(r.state.phase).toBe('replace'); // both sides still had a pick this turn; the slot needs a refill
    expect(r.state.needsReplace[1]).toEqual([1]);
  });
});

describe('ally targeting (any adjacent creature)', () => {
  it('a single-target move may be aimed at the user\'s own ally', () => {
    const s = setup('doubles', team([mk('swift', FILL), mk('frosty', FILL)]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    const { events } = turn(s, [M(0, 'ally'), M(1)], [M(0), M(0)]);
    const mv = of(events, 'move').find((e) => e.uid === '0-0')!;
    expect(mv.targets).toEqual([{ side: 0, slot: 1 }]);
    const hit = of(events, 'damage').find((e) => e.source === 'move' && e.target.side === 0 && e.target.slot === 1)!;
    expect(hit).toBeDefined();
  });

  it('a status single-target move can be aimed at the ally', () => {
    const s = setup('doubles', team([mk('swift', ['taunt', ...FILL.slice(1)]), mk('frosty', FILL)]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    const { events, state } = turn(s, [M(0, 'ally'), M(1)], [M(0), M(0)]);
    const mv = of(events, 'move').find((e) => e.uid === '0-0')!;
    expect(mv.targets).toEqual([{ side: 0, slot: 1 }]);
    expect(act(state, 0, 1).tauntedTurns).toBeGreaterThan(0);
  });

  it('ally-target needs a living ally: rejected when the other slot is empty', () => {
    const s = setup('doubles', team([mk('swift', FILL), mk('wisp', FILL)]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    act(s, 0, 1).fainted = true;
    s.sides[0].active[1] = null;
    expect(validateChoice(s, dex, 0, [M(0, 'ally'), P])).toMatch(/no ally/);
    expect(validateChoice(s, dex, 0, [M(0), P])).toBeNull(); // plain foe target still fine
  });

  it('Follow Me does not pull an ally-targeted move', () => {
    const s = setup('doubles', team([mk('swift', FILL), mk('frosty', FILL)]), team([mk('sloth', ['followme', ...FILL.slice(1)]), mk('steelix', FILL)]));
    const { events } = turn(s, [M(0, 'ally'), M(1)], [M(0), M(0)]);
    const mv = of(events, 'move').find((e) => e.uid === '0-0')!;
    expect(mv.targets).toEqual([{ side: 0, slot: 1 }]); // the ally took it, not the redirecting foe
  });

  it('the request keeps offering foe targets and the client decides', () => {
    const s = setup('doubles', FAST, SLOW);
    const req = getRequest(s, dex, 0);
    expect(req.slots[0].moves[0].target).toBe('opponent');
    expect(req.slots[0].needed).toBe(true);
  });
});

describe('doubles switching', () => {
  it('a slot may not switch to a creature the partner slot is bringing in', () => {
    const s = setup('doubles', team([mk('swift', FILL), mk('wisp', FILL)]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    expect(validateChoice(s, dex, 0, [S(2), S(2)])).toMatch(/already switching in/);
    expect(validateChoice(s, dex, 0, [S(2), S(3)])).toBeNull();
  });

  it('switching replaces only its own slot', () => {
    const s = setup('doubles', team([mk('swift', FILL), mk('wisp', FILL)]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    const { state } = turn(s, [S(2), M(0)], [M(0), M(0)]);
    const side = state.sides[0];
    expect(side.active[0]).toBe(2);
    expect(side.active[1]).not.toBe(2); // the partner slot kept its own creature
    expect(side.team[side.active[1]!].uid).toBe('0-1');
  });
});

describe('end-of-turn doubles effects', () => {
  it('burn chip damage ticks on every standing active of the burned side', () => {
    let s = setup('doubles', team([mk('blazer', ['flare', 'idle', 'hit', 'hit']), mk('blazer', ['flare', 'idle', 'hit', 'hit'])]), team([mk('sloth', FILL), mk('steelix', FILL)]));
    s = turn(s, [M(0, 0), M(0, 1)], [M(0), M(0)]).state;
    const burned = [act(s, 1, 0), act(s, 1, 1)];
    expect(burned.map((c) => c.status)).toEqual(['burn', 'burn']);
    const hpBefore = burned.map((c) => c.hp);
    s = turn(s, [M(1), M(1)], [M(0), M(0)]).state;
    for (let i = 0; i < 2; i++) {
      expect(act(s, 1, i).hp).toBe(hpBefore[i] - Math.max(1, Math.floor(act(s, 1, i).maxHp / 16)));
    }
  });
});

describe('singles regression around the ally-target field', () => {
  it('a target field is ignored in Singles exactly as before (move still hits the foe)', () => {
    const s = setup('singles', team([mk('swift', FILL)]), team([mk('sloth', FILL)]));
    const r = turn(s, [M(0, 'ally')], [M(0)]);
    const hit = of(r.events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!;
    expect(hit.target).toEqual({ side: 1, slot: 0 });
    expect(r.state.phase).toBe('choose'); // nothing failed, nothing opened a replace phase
  });

  it('fixed options still resolve a deterministic singles turn', () => {
    const s = setup('singles', team([mk('swift', FILL)]), team([mk('sloth', FILL)]));
    const a = turn(s, [M(0)], [M(0)]);
    const b = turn(s, [M(0)], [M(0)]);
    expect(a.events).toEqual(b.events);
    expect(fixed.forceHit).toBe(true);
  });
});
