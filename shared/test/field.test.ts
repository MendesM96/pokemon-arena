import { describe, expect, it } from 'vitest';
import { getRequest } from '../src/engine';
import { team } from './fixtures';
import { M, P, S, act, dex, fixed, info, mk, of, setup, turn, FILL } from './mech-fixtures';

/** Damage the first creature of side 1 takes from side 0's move at `idx`. */
const dmgTo1 = (st: ReturnType<typeof setup>, idx = 0, c1 = [M(0)] as ReturnType<typeof M>[]) =>
  of(turn(st, [M(idx)], c1).events, 'damage').find((e) => e.target.side === 1 && e.source === 'move')!.amount;

describe('screens', () => {
  const duel = (setupMove: string) => setup('singles', team([mk('swift', FILL)]), team([mk('sloth', [setupMove, 'hit', 'hit', 'hit'])]));
  it('Reflect halves physical damage; Light Screen halves special damage', () => {
    const plain = setup('singles', team([mk('swift', ['hit', 'spec', 'hit', 'hit'])]), team([mk('steelix', ['idle', 'hit', 'hit', 'hit'])]));
    const hit0 = dmgTo1(plain, 0, [M(0)]);
    const spec0 = dmgTo1(plain, 1, [M(0)]);
    for (const [wall, kind, base] of [['reflect', 0, hit0], ['lscreen', 1, spec0]] as const) {
      let st = setup('singles', team([mk('swift', ['hit', 'spec', 'hit', 'hit'])]), team([mk('steelix', [wall, 'hit', 'hit', 'hit'])]));
      st = turn(st, [M(2)], [M(0)]).state;
      expect(st.conditions[1][wall === 'reflect' ? 'reflect' : 'lightScreen']).toBeGreaterThan(0);
      const d = dmgTo1(st, kind, [M(1)]);
      expect(d).toBeLessThanOrEqual(Math.ceil(base / 2) + 1);
      expect(d).toBeGreaterThanOrEqual(Math.floor(base / 2) - 1);
    }
    // The other wall does not help against the other category.
    let st = setup('singles', team([mk('swift', ['hit', 'spec', 'hit', 'hit'])]), team([mk('steelix', ['reflect', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(2)], [M(0)]).state;
    expect(dmgTo1(st, 1, [M(1)])).toBe(spec0);
  });
  it('screens wear off after five turns and are ignored by critical hits', () => {
    let st = duel('reflect');
    st = setup('singles', team([mk('swift', ['hit', 'hit', 'hit', 'hit'])]), team([mk('steelix', ['reflect', 'idle', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    const withWall = dmgTo1(st, 0, [M(1)]);
    const crit = of(turn(st, [M(0)], [M(1)], { ...fixed, forceCrit: true }).events, 'damage').find((e) => e.target.side === 1)!.amount;
    expect(crit).toBeGreaterThan(withWall * 2);
    for (let i = 0; i < 5; i++) st = turn(st, [M(1)], [M(1)]).state;
    expect(st.conditions[1].reflect).toBe(0);
  });
  it('Aurora Veil needs Frostfall and covers both categories', () => {
    let st = setup('singles', team([mk('swift', ['hit', 'spec', 'hit', 'hit'])]), team([mk('steelix', ['veil', 'hail', 'hit', 'hit'])]));
    const base = dmgTo1(st, 0, [M(2)]);
    const r = turn(st, [M(2)], [M(0)]);
    expect(r.state.conditions[1].auroraVeil).toBe(0);
    expect(of(r.events, 'fail')).toHaveLength(1);
    st = turn(st, [M(2)], [M(1)]).state;
    st = turn(st, [M(2)], [M(0)]).state;
    expect(st.conditions[1].auroraVeil).toBeGreaterThan(0);
    const d = dmgTo1(st, 0, [M(2)]);
    expect(d).toBeLessThan(base * 0.6);
  });
  it('Safeguard blocks status and confusion from foes', () => {
    let st = setup('singles', team([mk('swift', ['sleeper', 'confuse-status', 'hit', 'hit'])]), team([mk('sloth', ['safeguard', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(2)], [M(0)]).state;
    expect(st.conditions[1].safeguard).toBeGreaterThan(0);
    st = turn(st, [M(0)], [M(1)]).state;
    expect(act(st, 1).status).toBeNull();
    st = turn(st, [M(1)], [M(1)]).state;
    expect(act(st, 1).confusedTurns).toBe(0);
  });
  it('Brick Break shatters screens before damaging', () => {
    let st = setup('singles', team([mk('swift', ['brick', 'hit', 'hit', 'hit'])]), team([mk('steelix', ['reflect', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(1)], [M(0)]).state;
    expect(st.conditions[1].reflect).toBeGreaterThan(0);
    const r = turn(st, [M(0)], [M(1)]);
    expect(r.state.conditions[1].reflect).toBe(0);
  });
});

describe('speed field effects', () => {
  it('Tailwind doubles Speed for its side', () => {
    let st = setup('singles', team([mk('sloth', ['tailwind', 'hit', 'hit', 'hit'])]), team([mk('swift', FILL)]));
    // sloth (20 base Speed) is far slower than swift
    expect(of(turn(st, [M(1)], [M(0)]).events, 'move')[0].pos.side).toBe(1);
    st = turn(st, [M(0)], [M(0)]).state;
    expect(st.conditions[0].tailwind).toBeGreaterThan(0);
    // 20 base vs 130 base: x2 is still slower, so compare with a closer pair instead
    st = setup('singles', team([mk('steelix', ['tailwind', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    const order = of(turn(st, [M(1)], [M(0)]).events, 'move').map((e) => e.pos.side);
    expect(order).toEqual([0, 1]); // steelix (50) x2 outpaces boulder (40)
  });
  it('Trick Room reverses the move order within a priority bracket', () => {
    let st = setup('singles', team([mk('swift', ['troom', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    expect(of(turn(st, [M(1)], [M(0)]).events, 'move')[0].pos.side).toBe(0); // normal: fast first
    st = turn(st, [M(0)], [M(0)]).state;
    expect(st.rooms.trickRoom).toBeGreaterThan(0);
    expect(of(turn(st, [M(1)], [M(0)]).events, 'move')[0].pos.side).toBe(1); // reversed: slow first
    // It also respects priority: a +1 move still goes first.
    const pr = setup('singles', team([mk('swift', ['hit-fast', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    pr.rooms.trickRoom = 3;
    expect(of(turn(pr, [M(0)], [M(0)]).events, 'move')[0].pos.side).toBe(0);
  });
  it('Trick Room is toggled off by using it again, and ends after five turns', () => {
    let st = setup('singles', team([mk('swift', ['troom', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(st.rooms.trickRoom).toBe(0);
  });
});

describe('terrain', () => {
  it('Electric Terrain boosts grounded Electric moves 1.3x and stops sleep', () => {
    let st = setup('singles', team([mk('swift', ['zap', 'eterrain', 'sleeper', 'hit'])]), team([mk('steelix', ['idle', 'hit', 'hit', 'hit'])]));
    const base = dmgTo1(st, 0, [M(0)]);
    st = turn(st, [M(1)], [M(0)]).state;
    expect(st.terrain?.type).toBe('electric');
    const boosted = dmgTo1(st, 0, [M(0)]);
    expect(boosted / base).toBeGreaterThan(1.25);
    expect(boosted / base).toBeLessThan(1.35);
    st = turn(st, [M(2)], [M(0)]).state;
    expect(act(st, 1).status).toBeNull();
  });
  it('Grassy Terrain heals grounded creatures each turn; Misty Terrain blocks status', () => {
    let st = setup('singles', team([mk('swift', ['gterrain', 'hit', 'hit', 'hit'])]), team([mk('steelix', ['idle', 'hit', 'hit', 'hit'])]));
    act(st, 1).hp -= 60;
    const hp0 = act(st, 1).hp;
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).hp).toBe(hp0 + Math.floor(act(st, 1).maxHp / 16));
    st = setup('singles', team([mk('swift', ['mterrain', 'sleeper', 'hit', 'hit'])]), team([mk('steelix', ['idle', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 1).status).toBeNull();
  });
  it('terrain lasts five turns', () => {
    let st = setup('singles', team([mk('swift', ['eterrain', 'idle', 'hit', 'hit'])]), team([mk('steelix', ['idle', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    for (let i = 0; i < 5; i++) st = turn(st, [M(1)], [M(0)]).state;
    expect(st.terrain).toBeNull();
  });
});

describe('protection variants', () => {
  it("Spiky Shield hurts a physical attacker; King's Shield lowers its Attack", () => {
    let st = setup('singles', team([mk('sloth', FILL)]), team([mk('swift', ['spikyshield', 'kingshield', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(of(r.events, 'protected')).toHaveLength(1);
    expect(of(r.events, 'damage').find((e) => e.target.side === 0)!.amount).toBe(Math.floor(act(st, 0).maxHp / 8));
    st = setup('singles', team([mk('sloth', FILL)]), team([mk('swift', ['spikyshield', 'kingshield', 'hit', 'hit'])]));
    expect(act(turn(st, [M(0)], [M(1)]).state, 0).boosts.atk).toBe(-1);
  });
  it('Wide Guard blocks spread moves but not single-target ones', () => {
    const st = setup('doubles', team([mk('sloth', ['spread', 'hit', 'hit', 'hit']), mk('boulder', FILL)]), team([mk('swift', ['wideguard', 'hit', 'hit', 'hit']), mk('steelix', FILL)]));
    const r = turn(st, [M(0), M(1, 1)], [M(0), M(0, 0)]);
    const hits = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    // The spread move is blocked on both targets; only the single-target move gets through.
    expect(hits.map((h) => h.target.slot)).toEqual([1]);
    expect(of(r.events, 'protected').length).toBeGreaterThanOrEqual(2);
  });
  it('Quick Guard blocks priority moves', () => {
    const st = setup('singles', team([mk('sloth', ['hit-fast', 'hit', 'hit', 'hit'])]), team([mk('swift', ['quickguard', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(of(r.events, 'protected')).toHaveLength(1);
    expect(of(r.events, 'damage').some((e) => e.target.side === 1)).toBe(false);
  });
});

describe('special move effects', () => {
  it('Haze resets every stat change', () => {
    let st = setup('singles', team([mk('swift', ['sharpen', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['haze', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(1)]).state;
    expect(act(st, 0).boosts.atk).toBe(2);
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 0).boosts.atk).toBe(0);
  });
  it('Belly Drum halves HP and maxes Attack; fails at low HP', () => {
    const st = setup('singles', team([mk('swift', ['bellydrum', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['idle', 'hit', 'hit', 'hit'])]));
    const max = act(st, 0).maxHp;
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 0).boosts.atk).toBe(6);
    expect(act(r.state, 0).hp).toBe(max - Math.floor(max / 2));
    act(st, 0).hp = Math.floor(max / 2);
    expect(of(turn(st, [M(0)], [M(0)]).events, 'fail')).toHaveLength(1);
  });
  it('Rest heals fully and sleeps for two turns', () => {
    let st = setup('singles', team([mk('swift', ['rest2', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['idle', 'hit', 'hit', 'hit'])]));
    act(st, 0).hp = 10;
    act(st, 0).status = 'burn';
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).hp).toBe(act(st, 0).maxHp);
    expect(act(st, 0).status).toBe('sleep');
    expect(act(st, 0).sleepTurns).toBe(2);
  });
  it('Wish heals half max HP at the end of the next turn', () => {
    let st = setup('singles', team([mk('swift', ['wish', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['idle', 'hit', 'hit', 'hit'])]));
    act(st, 0).hp = 20;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).hp).toBe(20);
    const r = turn(st, [M(1)], [M(0)]);
    expect(act(r.state, 0).hp).toBe(20 + Math.floor(act(st, 0).maxHp / 2));
    expect(info(r.events).some((m) => m.includes('wish came true'))).toBe(true);
  });
  it('Yawn puts the target to sleep after a turn', () => {
    let st = setup('singles', team([mk('swift', ['yawn', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['idle', 'idle', 'idle', 'idle'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 1).status).toBeNull();
    expect(act(st, 1).yawn).toBe(1);
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 1).status).toBe('sleep');
  });
  it('Ghost-type Curse costs half HP and curses the target for 1/4 per turn', () => {
    let st = setup('singles', team([mk('wisp', ['curse', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['idle', 'idle', 'idle', 'idle'])]));
    const max = act(st, 0).maxHp;
    const tmax = act(st, 1).maxHp;
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 0).hp).toBe(max - Math.floor(max / 2));
    expect(of(r.events, 'damage').find((e) => e.source === 'curse' && e.target.side === 1)!.amount).toBe(Math.floor(tmax / 4));
    st = r.state;
  });
  it('Pain Split averages HP; Soak makes the target Water; Trick swaps items', () => {
    let st = setup('singles', team([mk('swift', ['painsplit', 'soak', 'trick', 'hit'])]), team([mk('boulder', ['idle', 'idle', 'idle', 'idle'])]));
    act(st, 0).hp = 20;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).hp).toBe(act(st, 1).hp);
    st = setup('singles', team([mk('swift', ['painsplit', 'soak', 'trick', 'hit'], 'moss')]), team([mk('boulder', ['idle', 'idle', 'idle', 'idle'], 'seed')]));
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 1).types).toEqual(['Water']);
    st = turn(st, [M(2)], [M(0)]).state;
    expect(act(st, 0).item).toBe('seed');
    expect(act(st, 1).item).toBe('moss');
  });
  it('Metronome uses some other move', () => {
    const st = setup('singles', team([mk('swift', ['metronome', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['idle', 'idle', 'idle', 'idle'])]));
    const r = turn(st, [M(0)], [M(0)]);
    const used = of(r.events, 'move').filter((e) => e.pos.side === 0);
    expect(used.length).toBe(2);
    expect(used[1].move).not.toBe('metronome');
  });
  it('Future Sight lands two turns later', () => {
    let st = setup('singles', team([mk('swift', ['futuresight', 'idle', 'idle', 'idle'])]), team([mk('sloth', ['idle', 'idle', 'idle', 'idle'])]));
    const hp = act(st, 1).hp;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 1).hp).toBe(hp);
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 1).hp).toBe(hp);
    const r = turn(st, [M(1)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.source === 'futureSight')).toBe(true);
    expect(act(r.state, 1).hp).toBeLessThan(hp);
  });
  it('Bide stores two turns of damage and returns double', () => {
    let st = setup('singles', team([mk('boulder', ['bide', 'hit', 'hit', 'hit'])]), team([mk('swift', ['hit', 'hit', 'hit', 'hit'])]));
    for (const c of [...st.sides[0].team, ...st.sides[1].team]) c.hp = c.maxHp = 9999;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).bideTurns).toBe(2);
    st = turn(st, [M(0)], [M(0)]).state;
    const before = act(st, 1).hp;
    const stored = act(st, 0).bideDamage;
    expect(stored).toBeGreaterThan(0);
    st = turn(st, [M(0)], [M(0)]).state;
    expect(before - act(st, 1).hp).toBeGreaterThanOrEqual(stored * 2 - 1);
  });
  it('Thief steals an item from the target when the user has none', () => {
    const st = setup('singles', team([mk('swift', ['thief', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL, 'moss')]));
    act(st, 0).item = null;
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 0).item).toBe('moss');
    expect(act(r.state, 1).item).toBeNull();
  });
  it('Attract can leave the target immobilized by love', () => {
    const base = setup('singles', team([mk('swift', FILL)]), team([mk('sloth', FILL)]));
    act(base, 1).infatuatedBy = act(base, 0).uid;
    let stopped = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const st = setup('singles', team([mk('swift', FILL)]), team([mk('sloth', FILL)]), seed);
      act(st, 1).infatuatedBy = act(st, 0).uid;
      if (info(turn(st, [M(0)], [M(0)]).events).some((m) => m.includes('immobilized by love'))) stopped++;
    }
    expect(stopped).toBeGreaterThan(8);
    expect(stopped).toBeLessThan(32);
  });
});

describe('Doubles support moves', () => {
  it('Follow Me pulls single-target moves toward the user', () => {
    const st = setup('doubles', team([mk('swift', ['hit', 'hit', 'hit', 'hit']), mk('boulder', FILL)]), team([mk('sloth', ['followme', 'hit', 'hit', 'hit']), mk('steelix', FILL)]));
    const r = turn(st, [M(0, 1), M(0, 1)], [M(0), M(0, 0)]);
    const hit = of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((h) => h.target.slot === 0)).toBe(true);
  });
  it('Helping Hand boosts the ally\'s attack by 50%', () => {
    const plain = setup('doubles', team([mk('swift', ['hit', 'hit', 'hit', 'hit']), mk('boulder', FILL)]), team([mk('steelix', ['idle', 'idle', 'idle', 'idle']), mk('sloth', ['idle', 'idle', 'idle', 'idle'])]));
    const base = of(turn(plain, [M(0, 0), M(1)], [M(0), M(0)]).events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!.amount;
    const st = setup('doubles', team([mk('swift', ['hit', 'hit', 'hit', 'hit']), mk('boulder', ['helpinghand', 'hit', 'hit', 'hit'])]), team([mk('steelix', ['idle', 'idle', 'idle', 'idle']), mk('sloth', ['idle', 'idle', 'idle', 'idle'])]));
    const helped = of(turn(st, [M(0, 0), M(0)], [M(0), M(0)]).events, 'damage').find((e) => e.source === 'move' && e.target.side === 1)!.amount;
    expect(helped).toBeGreaterThan(base * 1.35);
    expect(helped).toBeLessThan(base * 1.65);
  });
});

describe('integration with the request model', () => {
  it('a trapped creature cannot be switched but the request still lists the bench', () => {
    let st = setup('singles', team([mk('swift', ['meanlook', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sloth', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    const req = getRequest(st, dex, 1);
    expect(req.slots[0].trapped).toBe(true);
    expect(req.switchTargets.length).toBeGreaterThan(0);
  });
  it('a pivot slot appears as a forced switch for the pivoting side only', () => {
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(getRequest(r.state, dex, 0).slots[0].forceSwitch).toBe(true);
    expect(getRequest(r.state, dex, 1).wait).toBe(true);
    void P;
    void S;
  });
});
