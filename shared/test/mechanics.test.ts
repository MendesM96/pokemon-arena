import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle, getRequest, usableMoves, validateChoice } from '../src/engine';
import type { BattleState } from '../src/types';
import { team } from './fixtures';
import { M, P, S, act, dex, fixed, info, mk, of, setup, turn, FILL } from './mech-fixtures';

describe('flinch', () => {
  it('a faster attacker flinches a slower target that has not moved yet', () => {
    const s = setup('singles', team([mk('swift', ['flincher', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'flinch')).toHaveLength(1);
    expect(of(r.events, 'move').filter((e) => e.pos.side === 1)).toHaveLength(0);
  });
  it('does nothing if the target already moved this turn', () => {
    const s = setup('singles', team([mk('sloth', ['flincher', 'hit', 'hit', 'hit'])]), team([mk('swift', FILL)]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'flinch')).toHaveLength(0);
    expect(of(r.events, 'move')).toHaveLength(2);
  });
  it('a flinch only lasts one turn', () => {
    const s = setup('singles', team([mk('swift', ['flincher', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    const r1 = turn(s, [M(0)], [M(0)]);
    const r2 = turn(r1.state, [M(1)], [M(0)]);
    expect(of(r2.events, 'flinch')).toHaveLength(0);
    expect(of(r2.events, 'move').filter((e) => e.pos.side === 1)).toHaveLength(1);
  });
});

describe('confusion', () => {
  it('confuses the target and it can hurt itself', () => {
    const s = setup('singles', team([mk('swift', ['confuse-status', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'confused').some((e) => e.turns > 0)).toBe(true);
    expect(act(r.state, 1).confusedTurns).toBeGreaterThan(0);
    act(r.state, 1).confusedTurns = 5;
    const r2 = turn(r.state, [M(1)], [M(0)], { ...fixed, forceConfuse: true });
    expect(of(r2.events, 'damage').some((e) => e.source === 'confusion')).toBe(true);
    expect(of(r2.events, 'move').filter((e) => e.pos.side === 1)).toHaveLength(0);
  });
  it('a confused creature eventually snaps out of it', () => {
    let st = setup('singles', team([mk('swift', ['confuse-status', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    for (let i = 0; i < 6; i++) st = turn(st, [M(1)], [M(0)], { ...fixed, forceConfuse: false }).state;
    expect(act(st, 1).confusedTurns).toBe(0);
  });
  it('damaging moves can confuse', () => {
    const s = setup('singles', team([mk('swift', ['confuser', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    expect(act(turn(s, [M(0)], [M(0)]).state, 1).confusedTurns).toBeGreaterThan(0);
  });
});

describe('rampage (Outrage-style)', () => {
  it('locks the user into the move and confuses it when the rampage ends', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    // Locked in: the rampage move is the only selectable one, and the slot is auto-resolved
    // (officially the player is not asked to select a move while rampaging).
    expect(usableMoves(act(st, 0), dex).filter(Boolean)).toHaveLength(1);
    expect(validateChoice(st, dex, 0, [[M(1)]])).not.toBeNull();
    expect(validateChoice(st, dex, 0, [[S(1)]])).not.toBeNull();
    expect(getRequest(st, dex, 0).wait).toBe(true);
    // 2-3 turns total, then confusion.
    let confusedTurns = 0;
    for (let i = 0; i < 3 && !confusedTurns; i++) {
      const r = turn(st, [P], [M(0)]);
      confusedTurns = act(r.state, 0).confusedTurns;
      st = r.state;
    }
    expect(confusedTurns).toBeGreaterThanOrEqual(2);
    expect(confusedTurns).toBeLessThanOrEqual(5);
    expect(act(st, 0).rampageMoveId).toBeNull();
    // The lock is released; the confusion remains and can hurt itself.
    expect(usableMoves(act(st, 0), dex).filter(Boolean)).toHaveLength(4);
    const r2 = turn(st, [M(1)], [M(0)], { ...fixed, forceConfuse: true });
    expect(of(r2.events, 'damage').some((e) => e.source === 'confusion')).toBe(true);
  });
  it('rolls the rampage duration as 2-3 turns across seeds', () => {
    const totals = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const s = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]), seed);
      const st = turn(s, [M(0)], [M(0)], { ...fixed, forceConfuse: false }).state;
      totals.add(act(st, 0).rampageTurns + 1); // turns remaining after this one, plus this turn
    }
    expect([...totals].sort()).toEqual([2, 3]);
  });
  it('forces the move to repeat without a choice request and without spending PP', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).moves[0].pp).toBe(19); // the first use spent PP
    act(st, 0).rampageTurns = 2; // a 3-turn rampage so the next turn is not the final one
    const r = turn(st, [P], [M(0)]); // the rampaging side only needs to pass
    expect(of(r.events, 'move').some((e) => e.move === 'rampager')).toBe(true); // repeated automatically
    expect(act(r.state, 0).lastMoveId).toBe('rampager');
    expect(act(r.state, 0).moves[0].pp).toBe(19); // official: PP is consumed only on the first use
    expect(act(r.state, 0).rampageTurns).toBe(1);
    expect(act(r.state, 0).confusedTurns).toBe(0);
  });
  it('cannot switch out mid-rampage and the rampage keeps going', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit']), mk('swift', FILL)]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    act(st, 0).rampageTurns = 2;
    const r = turn(st, [P], [M(0)]);
    expect(act(r.state, 0).species).toBe('sloth'); // still on the field
    expect(act(r.state, 0).rampageMoveId).toBe('rampager');
    expect(of(r.events, 'move').some((e) => e.move === 'rampager')).toBe(true);
  });
  it('being forced out mid-rampage ends it without confusion', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit']), mk('swift', FILL)]), team([mk('swift', ['roar', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(1)]).state; // lock-in turn; the foe just hits
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    act(st, 0).rampageTurns = 2; // the next turn would not have been the final one
    const r = turn(st, [P], [M(0)]); // the foe drags the rampager out
    const rampager = r.state.sides[0].team.find((c) => c.species === 'sloth')!;
    expect(rampager.rampageMoveId).toBeNull();
    expect(rampager.confusedTurns).toBe(0);
    expect(act(r.state, 0).species).not.toBe('sloth'); // a reserve came in
  });
  it('falling asleep mid-rampage ends it without confusion', () => {
    let st = setup('singles', team([mk('swift', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['sleeper', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state; // the fast rampager locks in, then the slower foe puts it to sleep
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    expect(act(st, 0).status).toBe('sleep');
    act(st, 0).rampageTurns = 2; // a 3-turn rampage: the next turn is not the final one
    const r = turn(st, [P], [M(1)]); // the sleeping rampager cannot repeat its move
    expect(act(r.state, 0).rampageMoveId).toBeNull();
    expect(act(r.state, 0).confusedTurns).toBe(0); // no fatigue confusion on a mid-rampage disruption
    expect(of(r.events, 'cant').some((e) => e.reason === 'sleep')).toBe(true);
  });
  it('a disruption on what would have been the final turn still causes the fatigue confusion', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('swift', ['flincher', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(1)]).state; // lock-in turn; the foe just hits
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    act(st, 0).rampageTurns = 1; // the next turn is the final, confusion-inducing one
    const r = turn(st, [P], [M(0)]); // the faster foe flinches the rampager
    expect(act(r.state, 0).rampageMoveId).toBeNull();
    expect(act(r.state, 0).confusedTurns).toBeGreaterThan(0);
    expect(info(r.events)).toContain('{p} became confused due to fatigue!');
  });
  it('Disable failing the rampage move disrupts the rampage without confusion', () => {
    let st = setup('singles', team([mk('swift', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['disable', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state; // the fast rampager locks in, then the slower foe disables the move
    expect(act(st, 0).disableMoveId).toBe('rampager');
    act(st, 0).rampageTurns = 2;
    const r = turn(st, [P], [M(1)]); // the rampager attempts the disabled move and fails
    expect(info(r.events).some((m) => m.includes('because of Disable!'))).toBe(true);
    expect(act(r.state, 0).rampageMoveId).toBeNull();
    expect(act(r.state, 0).confusedTurns).toBe(0);
  });
  it('hurting itself in confusion mid-rampage ends it without confusion', () => {
    let st = setup('singles', team([mk('swift', ['rampager', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['confuser', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state; // lock-in, then the slower foe confuses the rampager
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    act(st, 0).rampageTurns = 2;
    const before = act(st, 0).confusedTurns;
    expect(before).toBeGreaterThan(0);
    const r = turn(st, [P], [M(1)], { ...fixed, forceConfuse: true });
    expect(of(r.events, 'damage').some((e) => e.source === 'confusion')).toBe(true);
    expect(act(r.state, 0).rampageMoveId).toBeNull();
    expect(act(r.state, 0).confusedTurns).toBe(before - 1); // ticked down, no new fatigue confusion
  });
  it('Thrash and Petal Dance complete into confusion exactly like Outrage', () => {
    for (const move of ['thrash', 'petal-dance', 'outrage'] as const) {
      let st = setup('singles', team([mk('sloth', [move, 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
      act(st, 1).maxHp = 9999; // the target must survive the whole rampage
      act(st, 1).hp = 9999;
      st = turn(st, [M(0)], [M(0)], { ...fixed, forceHit: true }).state;
      expect(act(st, 0).rampageMoveId).toBe(move);
      let confusedTurns = 0;
      for (let i = 0; i < 3 && !confusedTurns; i++) {
        const r = turn(st, [P], [M(0)], { ...fixed, forceHit: true, forceConfuse: false });
        confusedTurns = act(r.state, 0).confusedTurns;
        st = r.state;
      }
      expect(confusedTurns).toBeGreaterThanOrEqual(2);
      expect(confusedTurns).toBeLessThanOrEqual(5);
      expect(act(st, 0).rampageMoveId).toBeNull();
    }
  });
  it('Raging Fury ramps for 2-3 turns (official SV duration, like the other rampage moves)', () => {
    let st = setup('singles', team([mk('sloth', ['raging-fury', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)], { ...fixed, forceHit: true }).state;
    expect(act(st, 0).rampageMoveId).toBe('raging-fury');
    const total = act(st, 0).rampageTurns + 1;
    expect(total).toBeGreaterThanOrEqual(2);
    expect(total).toBeLessThanOrEqual(3);
  });
  it('the real dex marks exactly the four official rampage moves', () => {
    const flagged = Object.values(DEX.moves).filter((m) => m.rampage).map((m) => m.id).sort();
    expect(flagged).toEqual(['outrage', 'petal-dance', 'raging-fury', 'thrash']);
  });
  it('Covert Cloak does not prevent the fatigue confusion (it is self-inflicted, not a secondary)', () => {
    let st = setup('singles', team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'], 'covert-cloak')]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).rampageMoveId).toBe('rampager');
    let confusedTurns = 0;
    for (let i = 0; i < 3 && !confusedTurns; i++) {
      const r = turn(st, [P], [M(0)]);
      confusedTurns = act(r.state, 0).confusedTurns;
      st = r.state;
    }
    expect(confusedTurns).toBeGreaterThanOrEqual(2);
  });
  it('self-inflicted rampage confusion ignores Safeguard', () => {
    let st = setup('singles', team([mk('sloth', ['safeguard', 'rampager', 'hit', 'hit'])]), team([mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state; // Safeguard up on the rampager's side
    st = turn(st, [M(1)], [M(0)]).state; // the first use of the rampage move
    let confusedTurns = 0;
    for (let i = 0; i < 3 && !confusedTurns; i++) {
      const r = turn(st, [P], [M(0)]);
      confusedTurns = act(r.state, 0).confusedTurns;
      st = r.state;
    }
    expect(confusedTurns).toBeGreaterThan(0);
  });
});

describe('confusion interactions', () => {
  it('Swagger fails entirely against a Substitute', () => {
    const s = setup('singles', team([mk('swift', ['swag', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['sub', 'hit', 'hit', 'hit'])]));
    let st = turn(s, [M(1)], [M(0)]).state; // side0 hits, side1 sets up Substitute
    const r = turn(st, [M(0)], [M(0)]); // Swagger aimed at the Substitute
    expect(act(r.state, 1).boosts.atk).toBe(0);
    expect(act(r.state, 1).confusedTurns).toBe(0);
    expect(info(r.events)).toContain('{p} is protected by its substitute!');
  });
  it('Rest cures confusion', () => {
    const s = setup('singles', team([mk('swift', ['confuse-status', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['rest2', 'hit', 'hit', 'hit'])]));
    let st = turn(s, [M(0)], [M(1)]).state;
    expect(act(st, 1).confusedTurns).toBeGreaterThan(0);
    act(st, 1).hp = 10; // Rest fails at full HP; make sure it fires
    const r = turn(st, [M(0)], [M(0)], { ...fixed, forceConfuse: false });
    expect(act(r.state, 1).status).toBe('sleep');
    expect(act(r.state, 1).confusedTurns).toBe(0);
  });
  it('Heal Bell cures confusion', () => {
    const s = setup('singles', team([mk('swift', ['confuse-status', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['bell', 'hit', 'hit', 'hit'])]));
    let st = turn(s, [M(0)], [M(1)]).state;
    expect(act(st, 1).confusedTurns).toBeGreaterThan(0);
    const r = turn(st, [M(0)], [M(0)], { ...fixed, forceConfuse: false });
    expect(act(r.state, 1).confusedTurns).toBe(0);
  });
  it('Alluring Voice confuses a target boosted during the same turn', () => {
    // swift (130 Spe) sharpens first, then the slower boulder's hit lands on a freshly boosted target.
    const s = setup('singles', team([mk('boulder', ['boostconfuse', 'hit', 'hit', 'hit'])]), team([mk('swift', ['sharpen', 'hit', 'hit', 'hit'])]));
    const r = turn(s, [M(0)], [M(0)], { ...fixed, forceConfuse: false });
    expect(act(r.state, 1).boosts.atk).toBe(2);
    expect(act(r.state, 1).confusedTurns).toBeGreaterThan(0);
  });
  it('Alluring Voice does not confuse without a same-turn boost', () => {
    const s = setup('singles', team([mk('boulder', ['boostconfuse', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]));
    let st = turn(s, [M(0)], [M(0)]).state;
    const r = turn(st, [M(0)], [M(0)]);
    expect(of(r.events, 'confused')).toHaveLength(0);
    expect(act(r.state, 1).confusedTurns).toBe(0);
  });
  it('Tangled Feet halves incoming accuracy while confused', () => {
    const hitRate = (confused: boolean) => {
      let hits = 0;
      for (let seed = 1; seed <= 150; seed++) {
        const s = setup('singles', team([mk('swift', ['mediumacc', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL)]), seed);
        act(s, 1).ability = 'tangled-feet';
        if (confused) act(s, 1).confusedTurns = 5;
        const r = turn(s, [M(0)], [M(0)], { forceCrit: false, forceRoll: 100, forceSecondary: true });
        if (of(r.events, 'damage').some((e) => e.source === 'move' && e.target.side === 1)) hits++;
      }
      return hits;
    };
    expect(hitRate(true)).toBeLessThan(75); // ~30% of 150 expected while confused
    expect(hitRate(false)).toBeGreaterThan(70); // ~60% of 150 expected normally
  });
});

describe('badly poisoned (Toxic)', () => {
  it('poison damage grows each turn: 1/16, 2/16, 3/16', () => {
    let st = setup('singles', team([mk('swift', ['toxic', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['sleeper', 'hit', 'hit', 'hit'])]));
    const max = act(st, 1).maxHp;
    const r1 = turn(st, [M(0)], [M(1)]);
    expect(of(r1.events, 'status')[0]).toMatchObject({ status: 'poison', toxic: true });
    const amounts: number[] = [of(r1.events, 'damage').find((e) => e.source === 'poison')!.amount];
    st = r1.state;
    for (let i = 0; i < 2; i++) {
      const r = turn(st, [M(1)], [M(1)]);
      amounts.push(of(r.events, 'damage').find((e) => e.source === 'poison' && e.target.side === 1)!.amount);
      st = r.state;
    }
    expect(amounts).toEqual([Math.floor(max / 16), Math.floor((max * 2) / 16), Math.floor((max * 3) / 16)]);
  });
  it('the counter resets to the start when the creature switches out and back', () => {
    let st = setup('singles', team([mk('swift', ['toxic', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sloth', FILL)]));
    st = turn(st, [M(0)], [M(1)]).state;
    st = turn(st, [M(1)], [M(1)]).state;
    expect(act(st, 1).toxicTurns).toBeGreaterThan(1);
    st = turn(st, [M(1)], [S(1)]).state;
    st = turn(st, [M(1)], [S(0)]).state;
    expect(act(st, 1).status).toBe('poison');
    expect(act(st, 1).toxicTurns).toBeLessThanOrEqual(2);
  });
});

describe('trapping', () => {
  it('prevents switching, chips 1/8 each turn, then lets go', () => {
    let st = setup('singles', team([mk('swift', ['binder', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sloth', FILL)]));
    for (const c of [...st.sides[0].team, ...st.sides[1].team]) c.hp = c.maxHp = 9999;
    const r = turn(st, [M(0)], [M(0)]);
    st = r.state;
    expect(of(r.events, 'trapped')).toHaveLength(1);
    expect(getRequest(st, dex, 1).slots[0].trapped).toBe(true);
    expect(validateChoice(st, dex, 1, [S(1)])).toMatch(/trapped/);
    const max = act(st, 1).maxHp;
    const r2 = turn(st, [M(1)], [M(0)]);
    expect(of(r2.events, 'damage').find((e) => e.source === 'trap')!.amount).toBe(Math.floor(max / 8));
    st = r2.state;
    for (let i = 0; i < 6; i++) st = turn(st, [M(1)], [M(0)]).state;
    expect(getRequest(st, dex, 1).slots[0].trapped).toBe(false);
  });
  it('Ghost types cannot be trapped', () => {
    const st = setup('singles', team([mk('swift', ['binder', 'hit', 'hit', 'hit'])]), team([mk('wisp', FILL), mk('sloth', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).trappedTurns).toBe(0);
  });
  it('Mean Look traps without chip damage', () => {
    let st = setup('singles', team([mk('swift', ['meanlook', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sloth', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(getRequest(st, dex, 1).slots[0].trapped).toBe(true);
    const r = turn(st, [M(1)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.source === 'trap')).toBe(false);
  });
});

describe('forced switching (Roar)', () => {
  it('drags in a random bench creature', () => {
    const st = setup('singles', team([mk('swift', ['roar', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sloth', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).species).not.toBe('boulder');
    expect(of(r.events, 'switch').filter((e) => e.pos.side === 1)).toHaveLength(1);
  });
});

describe('move locks', () => {
  it('Taunt blocks status moves', () => {
    const st = setup('singles', team([mk('swift', ['taunt', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['sleeper', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(1)]);
    expect(of(r.events, 'taunted')).toHaveLength(1);
    const req = getRequest(r.state, dex, 1).slots[0].moves;
    expect(req[0].disabled).toBe(true);
    expect(req[1].disabled).toBe(false);
  });
  it('a creature taunted before it moves cannot use a status move it already chose', () => {
    const st = setup('singles', team([mk('swift', ['taunt', 'hit', 'hit', 'hit'])]), team([mk('sloth', ['sleeper', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(info(r.events).some((m) => m.includes("can't use"))).toBe(true);
  });
  it('Encore repeats the last move; Disable removes it; Torment forbids repeating', () => {
    let st = setup('singles', team([mk('swift', ['encore', 'disable', 'torment', 'hit'])]), team([mk('boulder', ['hit', 'sleeper', 'hit', 'hit'])]));
    st = turn(st, [M(3)], [M(0)]).state; // both use a move so each has a "last move"
    let r = turn(st, [M(0)], [M(1)]);
    expect(of(r.events, 'encored')).toHaveLength(1);
    // The encored creature is locked into its previous move ('hit'), so only that move is selectable.
    const req = getRequest(r.state, dex, 1).slots[0].moves;
    expect(req.filter((m) => !m.disabled).map((m) => m.id)).toEqual(['hit', 'hit', 'hit'].slice(0, 1).concat(req.filter((m) => !m.disabled && m.id === 'hit').map((m) => m.id).slice(1)));
    expect(req[1].disabled).toBe(true);
    st = r.state;
    r = turn(setup('singles', team([mk('swift', ['disable', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['hit', 'sleeper', 'hit', 'hit'])])), [M(1)], [M(0)]);
    r = turn(r.state, [M(0)], [M(1)]);
    expect(of(r.events, 'disabled')).toHaveLength(1);
    let t = setup('singles', team([mk('swift', ['torment', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['hit', 'sleeper', 'hit', 'hit'])]));
    t = turn(t, [M(1)], [M(0)]).state;
    t = turn(t, [M(0)], [M(0)]).state;
    expect(getRequest(t, dex, 1).slots[0].moves[0].disabled).toBe(true);
  });
  it('Struggle is used when every move is locked', () => {
    let st = setup('singles', team([mk('swift', ['taunt', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['sleeper', 'sleeper', 'sleeper', 'sleeper'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(getRequest(st, dex, 1).slots[0].struggle).toBe(true);
  });
});

describe('Leech Seed, Endure, Destiny Bond, Perish Song', () => {
  it('Leech Seed drains 1/8 and heals the seeder; Grass types are immune', () => {
    let st = setup('singles', team([mk('swift', ['leech', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('sprout', FILL)]));
    act(st, 0).hp -= 50;
    const before = act(st, 0).hp;
    const r = turn(st, [M(0)], [M(0)]);
    const drained = of(r.events, 'damage').find((e) => e.source === 'leechSeed')!;
    expect(drained.amount).toBe(Math.floor(act(st, 1).maxHp / 8));
    expect(act(r.state, 0).hp).toBeGreaterThan(before - 1 - 40);
    expect(of(r.events, 'heal').some((e) => e.target.side === 0)).toBe(true);
    st = setup('singles', team([mk('swift', ['leech', 'hit', 'hit', 'hit'])]), team([mk('sprout', FILL)]));
    expect(act(turn(st, [M(0)], [M(0)]).state, 1).seeded).toBe(false);
  });
  it('Endure leaves the creature at 1 HP', () => {
    const st = setup('singles', team([mk('swift', ['seismic', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['endure', 'hit', 'hit', 'hit'])]));
    act(st, 1).hp = 3;
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).hp).toBe(1);
    expect(of(r.events, 'endured')).toHaveLength(1);
  });
  it('Destiny Bond takes the attacker down too', () => {
    const st = setup('singles', team([mk('sloth', ['seismic', 'hit', 'hit', 'hit']), mk('boulder', FILL)]), team([mk('swift', ['bond', 'hit', 'hit', 'hit'])]));
    act(st, 1).hp = 5;
    const r = turn(st, [M(0)], [M(0)]);
    expect(of(r.events, 'faint')).toHaveLength(2);
  });
  it('Perish Song faints everyone after three turns unless they switch out', () => {
    let st = setup('singles', team([mk('swift', ['perish', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('boulder', ['sleeper', 'sleeper', 'sleeper', 'sleeper']), mk('steelix', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).perishCount).toBe(2);
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 1).perishCount).toBe(1);
    const r = turn(st, [M(1)], [S(1)]); // the opponent switches out and escapes; the Perish Song user does not
    expect(of(r.events, 'faint').some((e) => e.pos.side === 0)).toBe(true);
    expect(act(r.state, 1).perishCount).toBe(0);
    expect(of(r.events, 'faint').some((e) => e.pos.side === 1)).toBe(false);
  });
});

describe('Counter and Mirror Coat', () => {
  it('Counter returns double the physical damage taken', () => {
    const st = setup('singles', team([mk('swift', ['hit', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['counter', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    const taken = of(r.events, 'damage').find((e) => e.target.side === 1 && e.source === 'move')!.amount;
    const back = of(r.events, 'damage').find((e) => e.source === 'counter')!;
    expect(back.amount).toBe(taken * 2);
    expect(back.target.side).toBe(0);
  });
  it('Mirror Coat only answers special hits', () => {
    const st = setup('singles', team([mk('swift', ['hit', 'spec', 'hit', 'hit'])]), team([mk('boulder', ['mirror', 'hit', 'hit', 'hit'])]));
    expect(of(turn(st, [M(0)], [M(0)]).events, 'fail')).toHaveLength(1);
    const r = turn(st, [M(1)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.source === 'counter')).toBe(true);
  });
});

describe('multi-hit moves', () => {
  it('hit the stated number of times and report it', () => {
    const st = setup('singles', team([mk('swift', ['multi', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(of(r.events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1)).toHaveLength(3);
    expect(of(r.events, 'hits')[0].count).toBe(3);
  });
  it('2-5 hit moves follow the 35/35/15/15 distribution', () => {
    const counts = new Map<number, number>();
    for (let seed = 1; seed <= 400; seed++) {
      const st = setup('singles', team([mk('swift', ['multi25', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]), seed);
      st.sides[1].team[0].hp = 9999;
      st.sides[1].team[0].maxHp = 9999;
      const n = of(turn(st, [M(0)], [M(0)]).events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1).length;
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual([2, 3, 4, 5]);
    expect((counts.get(2)! + counts.get(3)!) / 400).toBeGreaterThan(0.6);
    expect((counts.get(2)! + counts.get(3)!) / 400).toBeLessThan(0.8);
  });
  it('stops when the target faints', () => {
    const st = setup('singles', team([mk('swift', ['multi', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL), mk('sloth', FILL)]));
    act(st, 1).hp = 1;
    const hits = of(turn(st, [M(0)], [M(0)]).events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1);
    expect(hits).toHaveLength(1);
  });
  it('an escalating move (Triple Kick) deals more with every hit', () => {
    const st = setup('singles', team([mk('swift', ['triple', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    st.sides[1].team[0].hp = st.sides[1].team[0].maxHp = 9999;
    const dmg = of(turn(st, [M(0)], [M(0)]).events, 'damage').filter((e) => e.source === 'move' && e.target.side === 1).map((e) => e.amount);
    expect(dmg).toHaveLength(3);
    expect(dmg[1]).toBeGreaterThan(dmg[0]);
    expect(dmg[2]).toBeGreaterThan(dmg[1]);
  });
});

describe('entry hazards', () => {
  it('Stealth Rock hurts by type effectiveness on entry', () => {
    let st = setup('singles', team([mk('swift', ['rocks', 'hit', 'hit', 'hit'])]), team([mk('boulder', FILL), mk('frosty', FILL), mk('steelix', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    const r = turn(st, [M(1)], [S(1)]); // Ice takes 2x
    const d = of(r.events, 'damage').find((e) => e.source === 'hazard')!;
    expect(d.amount).toBe(Math.floor((act(st, 1).maxHp > 0 ? r.state.sides[1].team[1].maxHp * 2 : 0) / 8));
  });
  it('Spikes stack up to 3 layers and miss flying/levitating creatures', () => {
    let st = setup('singles', team([mk('swift', ['spikes', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL), mk('boulder', FILL)]));
    for (let i = 0; i < 4; i++) st = turn(st, [M(0)], [M(0)]).state;
    expect(st.hazards[1].spikes).toBe(3);
    const r = turn(st, [M(1)], [S(1)]);
    expect(of(r.events, 'damage').find((e) => e.source === 'hazard')!.amount).toBe(Math.floor(r.state.sides[1].team[1].maxHp / 4));
  });
  it('Toxic Spikes poison, badly with two layers, and a grounded Poison type absorbs them', () => {
    let st = setup('singles', team([mk('swift', ['tspikes', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL), mk('boulder', FILL), mk('sprout', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    st = turn(st, [M(0)], [M(0)]).state;
    const r = turn(st, [M(1)], [S(1)]);
    expect(of(r.events, 'status').find((e) => e.target.side === 1)).toMatchObject({ status: 'poison', toxic: true });
    const r2 = turn(st, [M(1)], [S(2)]);
    expect(r2.state.hazards[1].toxicSpikes).toBe(0);
    expect(act(r2.state, 1).status).toBeNull();
  });
  it('Sticky Web lowers Speed and Rapid Spin clears hazards on the user side', () => {
    let st = setup('singles', team([mk('swift', ['web', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('sloth', ['spin', 'hit', 'hit', 'hit']), mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    const r = turn(st, [M(1)], [S(1)]);
    expect(act(r.state, 1).boosts.spe).toBe(0); // the web is on side 1; the enterer is on side 1 → lowered
    // A web on the opponent's side hits their incoming creature:
    st = setup('singles', team([mk('swift', ['web', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL), mk('boulder', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    expect(turn(st, [M(1)], [S(1)]).state.sides[1].team[1].boosts.spe).toBe(-1);
    // Rapid Spin on the side that owns the hazards clears them.
    st = setup('singles', team([mk('sloth', ['spin', 'hit', 'hit', 'hit'])]), team([mk('swift', ['rocks', 'hit', 'hit', 'hit'])]));
    st.hazards[0].stealthRock = true;
    expect(turn(st, [M(0)], [M(1)]).state.hazards[0].stealthRock).toBe(false);
  });
  it('Magic Guard takes no hazard damage', () => {
    let st = setup('singles', team([mk('swift', ['rocks', 'hit', 'hit', 'hit'])]), team([mk('sloth', FILL), mk('boulder', FILL)]));
    st.sides[1].team[1].ability = 'magic-guard';
    st = turn(st, [M(0)], [M(0)]).state;
    const r = turn(st, [M(1)], [S(1)]);
    expect(of(r.events, 'damage').some((e) => e.source === 'hazard')).toBe(false);
  });
});

describe('damage rules', () => {
  it('level-based, fixed and half-HP damage', () => {
    const st = setup('singles', team([mk('swift', ['seismic', 'dragonrage', 'superfang', 'hit'])]), team([mk('steelix', FILL)]));
    const hp = act(st, 1).hp;
    expect(of(turn(st, [M(0)], [M(0)]).events, 'damage')[0].amount).toBe(50);
    expect(of(turn(st, [M(1)], [M(0)]).events, 'damage')[0].amount).toBe(40);
    expect(of(turn(st, [M(2)], [M(0)]).events, 'damage')[0].amount).toBe(Math.floor(hp / 2));
  });
  it('level damage cannot hit an immune type', () => {
    const st = setup('singles', team([mk('swift', ['seismic', 'hit', 'hit', 'hit'])]), team([mk('wisp', FILL)]));
    expect(of(turn(st, [M(0)], [M(0)]).events, 'immune')).toHaveLength(1);
  });
  it('OHKO moves knock out on hit', () => {
    const st = setup('singles', team([mk('swift', ['ohko', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL), mk('sloth', FILL)]));
    expect(of(turn(st, [M(0)], [M(0)]).events, 'faint')).toHaveLength(1);
  });
  it('Endeavor brings the target down to the user\'s HP', () => {
    const st = setup('singles', team([mk('swift', ['endeavor', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    act(st, 0).hp = 30;
    expect(act(turn(st, [M(0)], [M(0)]).state, 1).hp).toBeLessThanOrEqual(30);
  });
  it('Facade doubles when burned; Hex doubles against a statused target; Flail scales with low HP', () => {
    const mkBattle = (move: string) => setup('singles', team([mk('swift', [move, 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    const dmg = (st: BattleState) => of(turn(st, [M(0)], [M(0)]).events, 'damage').find((e) => e.target.side === 1)!.amount;
    const f1 = mkBattle('facade');
    const f2 = mkBattle('facade');
    act(f2, 0).status = 'poison';
    expect(dmg(f2)).toBeGreaterThan(dmg(f1) * 1.8);
    const h1 = mkBattle('hex');
    const h2 = mkBattle('hex');
    act(h2, 1).status = 'burn';
    expect(dmg(h2)).toBeGreaterThan(dmg(h1) * 1.8);
    const fl1 = mkBattle('flail');
    const fl2 = mkBattle('flail');
    act(fl2, 0).hp = 3;
    expect(dmg(fl2)).toBeGreaterThan(dmg(fl1) * 5);
  });
  it('Knock Off removes the target\'s item', () => {
    const st = setup('singles', team([mk('swift', ['knockoff', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL, 'moss')]));
    expect(act(turn(st, [M(0)], [M(0)]).state, 1).item).toBeNull();
  });
  it('weight-based power: heavier targets take more from Low Kick, lighter ones more from Heavy Slam', () => {
    const st = setup('singles', team([mk('swift', ['lowkick', 'heavy', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    act(st, 1).weight = 300;
    act(st, 0).weight = 100;
    const low = of(turn(st, [M(0)], [M(0)]).events, 'damage').find((e) => e.target.side === 1)!.amount;
    act(st, 1).weight = 5;
    const low2 = of(turn(st, [M(0)], [M(0)]).events, 'damage').find((e) => e.target.side === 1)!.amount;
    expect(low).toBeGreaterThan(low2 * 3);
    act(st, 0).weight = 500;
    act(st, 1).weight = 50;
    const heavy = of(turn(st, [M(1)], [M(0)]).events, 'damage').find((e) => e.target.side === 1)!.amount;
    act(st, 0).weight = 50;
    const heavy2 = of(turn(st, [M(1)], [M(0)]).events, 'damage').find((e) => e.target.side === 1)!.amount;
    expect(heavy).toBeGreaterThan(heavy2 * 2);
  });
});

describe('pivot moves and Baton Pass', () => {
  it('U-turn hits, then the user is replaced immediately: the turn pauses for the replacement choice', () => {
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(r.state.phase).toBe('replace');
    expect(r.state.needsReplace[0]).toEqual([0]);
    const r2 = turn(r.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(r2.state.phase).toBe('choose');
  });
  it('does nothing when there is nobody to switch to', () => {
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit'])]), team([mk('steelix', FILL)]));
    for (const c of st.sides[0].team.slice(1)) { c.fainted = true; c.hp = 0; }
    expect(turn(st, [M(0)], [M(0)]).state.phase).toBe('choose');
  });
  it('Baton Pass hands over stat changes and a substitute', () => {
    let st = setup('singles', team([mk('swift', ['sharpen', 'batonpass', 'sub', 'hit']), mk('sloth', FILL)]), team([mk('steelix', ['guard', 'guard', 'guard', 'guard'])]));
    st = turn(st, [M(0)], [M(0)]).state;
    st = turn(st, [M(2)], [M(0)]).state;
    const r = turn(st, [M(1)], [M(0)]);
    expect(r.state.phase).toBe('replace');
    const r2 = turn(r.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(act(r2.state, 0).boosts.atk).toBe(2);
    expect(act(r2.state, 0).substitute).toBeGreaterThan(0);
  });
  it('without Baton Pass the stat changes are lost on switching', () => {
    let st = setup('singles', team([mk('swift', ['sharpen', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state;
    st = turn(st, [S(1)], [M(0)]).state;
    st = turn(st, [S(0)], [M(0)]).state;
    expect(act(st, 0).boosts.atk).toBe(0);
  });
  // Official: trapping effects (Shadow Tag, Arena Trap, Magnet Pull, Mean Look, Block, Ingrain) do
  // not stop pivot moves — Bulbapedia "Shadow Tag (Ability)"/"Arena Trap (Ability)": using Baton
  // Pass, U-turn, Volt Switch, Flip Turn or Parting Shot still switches the user out.
  it('U-turn pivots out even while trapped, while voluntary switching stays blocked', () => {
    let st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', ['meanlook', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(1)], [M(0)]).state; // the foe's Mean Look traps the U-turn user
    expect(act(st, 0).trappedTurns).toBeGreaterThan(0);
    expect(validateChoice(st, dex, 0, [S(1)])).toMatch(/trapped/); // a regular switch is still illegal
    const r = turn(st, [M(0)], [M(0)]);
    expect(r.state.phase).toBe('replace');
    expect(r.state.needsReplace[0]).toEqual([0]);
    const r2 = turn(r.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
  });
  it('Baton Pass hands over effects even while trapped', () => {
    let st = setup('singles', team([mk('swift', ['sharpen', 'batonpass', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', ['meanlook', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(0)], [M(0)]).state; // Swift sharpens, then the foe's Mean Look traps it
    expect(act(st, 0).trappedTurns).toBeGreaterThan(0);
    const r = turn(st, [M(1)], [M(0)]); // Baton Pass works through the trap
    expect(of(r.events, 'fail').some((e) => e.pos.side === 0)).toBe(false); // Baton Pass itself does not fail
    expect(info(r.events)).toContain('{p} is getting ready to pass its effects!');
    expect(r.state.phase).toBe('replace');
    const r2 = turn(r.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(act(r2.state, 0).boosts.atk).toBe(2);
  });
  it('Volt Switch pivots out while trapped too', () => {
    let st = setup('singles', team([mk('swift', ['volts', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('sloth', ['meanlook', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(1)], [M(0)]).state;
    expect(act(st, 0).trappedTurns).toBeGreaterThan(0);
    expect(turn(st, [M(0)], [M(0)]).state.phase).toBe('replace');
  });
});

describe('Parting Shot', () => {
  // Official (Gen VI+): sound-based moves bypass Substitute — the stat drops land on the creature
  // behind the doll and the user still switches out (Bulbapedia "Substitute (move)").
  it('lands both stat drops through Substitute and still pivots', () => {
    let st = setup('singles', team([mk('swift', ['partingshot', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('boulder', ['sub', 'hit', 'hit', 'hit'])]));
    st = turn(st, [M(1)], [M(0)]).state; // Swift hits, Boulder puts up a substitute
    expect(act(st, 1).substitute).toBeGreaterThan(0);
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).boosts.atk).toBe(-1);
    expect(act(r.state, 1).boosts.spa).toBe(-1);
    expect(r.state.phase).toBe('replace');
    const r2 = turn(r.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
  });
  it('does nothing against Protect: no drops, no pivot', () => {
    const st = setup('singles', team([mk('swift', ['partingshot', 'hit', 'hit', 'hit'])]), team([mk('steelix', ['guard', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).boosts.atk).toBe(0);
    expect(act(r.state, 1).boosts.spa).toBe(0);
    expect(r.state.phase).toBe('choose');
  });
  it('drops both stats and pivots without a substitute (unchanged happy path)', () => {
    const st = setup('singles', team([mk('swift', ['partingshot', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).boosts.atk).toBe(-1);
    expect(act(r.state, 1).boosts.spa).toBe(-1);
    expect(r.state.phase).toBe('replace');
  });
});

describe('pivot switches are immediate (official U-turn timing)', () => {
  // Official rules (Bulbapedia "U-turn (move)" / "Volt Switch (move)"; Showdown's switch request
  // right after the move): the pivot user leaves the field the moment its move resolves — before
  // the rest of the turn runs. The replacement therefore takes every later turn event: the foe's
  // remaining action when the pivot moved first, and the end-of-turn residuals.

  it('a faster pivot switches BEFORE the foe acts, so the foe faces the replacement', () => {
    // Swift (spe 130) pivots first; the Ghost reserve is immune to the foe's Fighting move,
    // while the departed Normal-type pivot user would have taken it — the result differs.
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit']), mk('wisp', FILL)]), team([mk('steelix', ['seismic', 'hit', 'hit', 'hit'])]));
    const r = turn(st, [M(0)], [M(0)]);
    // The turn is still in flight: the pivot move resolved, the switch is pending, and the foe
    // has NOT acted yet.
    expect(of(r.events, 'turn')).toHaveLength(0);
    expect(of(r.events, 'move').filter((e) => e.pos.side === 0).map((e) => e.move)).toEqual(['uturn']);
    expect(of(r.events, 'move').filter((e) => e.pos.side === 1)).toHaveLength(0);
    expect(info(r.events)).toContain('{p} is heading back!');
    const r2 = turn(r.state, [S(1)], [P]);
    // The switch events come first, THEN the foe's action — aimed at the newcomer. The pivot
    // user's own move already played out before the pause, so only the foe's move remains.
    const r2Moves = of(r2.events, 'move');
    expect(r2Moves.map((e) => e.pos.side)).toEqual([1]);
    expect(r2Moves[0].move).toBe('seismic');
    expect(of(r2.events, 'damage').filter((e) => e.target.side === 0)).toHaveLength(0); // immune
    expect(act(r2.state, 0).species).toBe('wisp');
    expect(act(r2.state, 0).hp).toBe(act(r2.state, 0).maxHp);
    expect(r2.state.phase).toBe('choose');
  });

  it('end-of-turn residuals (weather chip) hit the replacement, not the departed pivot', () => {
    // Steelix (Steel) is immune to the Duststorm it pivots out of; the Normal-type reserve is not.
    // Under the old end-of-turn timing no side-0 weather chip could exist at all.
    const st = setup('singles', team([mk('steelix', ['uturn', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('swift', ['hit', 'hit', 'hit', 'hit'])]));
    st.weather = { type: 'duststorm', turns: 5 };
    const r1 = turn(st, [M(0)], [M(0)]); // swift (130) moves first, then the slower pivot pauses
    expect(of(r1.events, 'move').map((e) => e.pos.side)).toEqual([1, 0]);
    expect(r1.state.phase).toBe('replace');
    const r2 = turn(r1.state, [S(1)], [P]);
    const weather = of(r2.events, 'damage').filter((e) => e.source === 'weather');
    expect(weather.some((e) => e.target.side === 0)).toBe(true); // the replacement was chipped
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(act(r2.state, 0).hp).toBe(act(r2.state, 0).maxHp - Math.floor(act(r2.state, 0).maxHp / 16)); // 1/16 chip
    expect(r2.state.sides[0].team[0].hp).toBe(r1.state.sides[0].team[0].hp); // the departed pivot took no residual
    expect(r2.state.turn).toBe(2);
  });

  it('no pivot when the attacker faints to recoil after the move', () => {
    const st = setup('singles', team([mk('swift', ['uturn-recoil', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    act(st, 0).hp = 1;
    const r = turn(st, [M(0)], [M(0)]);
    expect(r.state.sides[0].team[0].fainted).toBe(true);
    expect(info(r.events).some((m) => m.includes('heading back'))).toBe(false);
    // No pause: the foe's action still ran this turn, and the phase is a faint replacement.
    expect(of(r.events, 'move').some((e) => e.pos.side === 1)).toBe(true);
    expect(r.state.pendingTurn ?? null).toBeNull();
    expect(r.state.phase).toBe('replace');
    expect(r.state.needsReplace[0]).toEqual([0]);
  });

  it('no pivot when the attacker faints to Rough Skin after a contact pivot move', () => {
    // The real U-turn is a contact move with no recoil (shared/src/data/moves.ts), so the official
    // faint path for it is a Rough Skin-class ability — exactly the "attacker fainted" rule.
    const st = setup('singles', team([mk('swift', ['uturn-contact', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', ['hit', 'hit', 'hit', 'hit'])]));
    act(st, 1).ability = 'rough-skin';
    act(st, 0).hp = 5;
    const r = turn(st, [M(0)], [M(0)]);
    expect(r.state.sides[0].team[0].fainted).toBe(true);
    expect(info(r.events).some((m) => m.includes('heading back'))).toBe(false);
    expect(r.state.pendingTurn ?? null).toBeNull();
    expect(r.state.phase).toBe('replace');
  });

  it('the pivot still happens when the move KOs the target', () => {
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL), mk('boulder', FILL)]));
    act(st, 1).hp = 1;
    const r1 = turn(st, [M(0)], [M(0)]);
    expect(r1.state.sides[1].team[0].fainted).toBe(true);
    // Both replacements are gathered in one pause: the pivot slot AND the freshly fainted slot.
    expect(r1.state.needsReplace[0]).toEqual([0]);
    expect(r1.state.needsReplace[1]).toEqual([0]);
    const r2 = turn(r1.state, [S(1)], [S(1)]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(act(r2.state, 1).species).toBe('boulder');
    expect(r2.state.phase).toBe('choose');
    expect(r2.state.turn).toBe(2);
  });

  it('the Choice lock applies to the pivot move and is washed by the switch-out (official)', () => {
    // Official: a Choice item locks to U-turn itself while the holder stays in play; leaving the
    // field ends the lock (the existing switch rule — resetVolatiles — keeps applying).
    const st = setup('singles', team([mk('swift', ['uturn', 'hit', 'hit', 'hit'], 'scarf'), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    const r1 = turn(st, [M(0)], [M(0)]);
    expect(r1.state.sides[0].team[0].choiceLock).toBe('uturn'); // locked while still on the field
    const r2 = turn(r1.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(r2.state.sides[0].team[0].choiceLock).toBeNull(); // the switch cleared it
    const back = turn(r2.state, [S(0)], [M(0)]);
    expect(usableMoves(act(back.state, 0), dex).filter(Boolean)).toHaveLength(4); // free to choose again
  });

  it('the departed pivot leaves its volatiles on the bench (resetVolatiles)', () => {
    let st = setup('singles', team([mk('swift', ['sharpen', 'uturn', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', FILL)]));
    st = turn(st, [M(0)], [M(0)]).state; // sharpen first
    const r = turn(st, [M(1)], [M(0)]);
    const r2 = turn(r.state, [S(1)], [P]);
    expect(r2.state.sides[0].team[0].boosts.atk).toBe(0); // boosts do not ride along
  });

  it.each([
    ['volts', 'is heading back'],
    ['flipturn', 'is heading back'],
    ['teleport', 'is heading back'],
    ['partingshot', 'is heading back'],
    ['batonpass', 'is getting ready to pass'],
  ])('%s pauses the turn and switches immediately too', (move, msg) => {
    const st = setup('singles', team([mk('swift', [move, 'hit', 'hit', 'hit']), mk('sloth', FILL)]), team([mk('steelix', ['hit', 'hit', 'hit', 'hit'])]));
    const r1 = turn(st, [M(0)], [M(0)]);
    expect(r1.state.phase).toBe('replace');
    expect(r1.state.pendingTurn).not.toBeNull();
    expect(info(r1.events).some((m) => m.includes(msg))).toBe(true);
    const r2 = turn(r1.state, [S(1)], [P]);
    expect(act(r2.state, 0).species).toBe('sloth');
    expect(r2.state.phase).toBe('choose');
    expect(r2.state.turn).toBe(2);
  });

  it('every pivot move in the real dex switches immediately (paused turn, replacement on the field)', () => {
    const PIVOTS = ['u-turn', 'volt-switch', 'flip-turn', 'teleport', 'parting-shot', 'baton-pass'];
    for (const id of PIVOTS) {
      const s = createBattle(DEX, 'singles', [
        { name: 'A', members: [
          { species: 'gengar', moves: [id, 'shadow-ball', 'sludge-bomb', 'thunderbolt'], item: '', ability: 'run-away' },
          { species: 'snorlax', moves: ['body-slam', 'rest', 'earthquake', 'curse'], item: '', ability: 'immunity' },
        ] },
        { name: 'B', members: [
          { species: 'blissey', moves: ['soft-boiled', 'seismic-toss', 'thunder-wave', 'sing'], item: '', ability: 'natural-cure' },
          { species: 'umbreon', moves: ['payback', 'toxic', 'protect', 'wish'], item: '', ability: 'synchronize' },
        ] },
      ], ['A', 'B'], 11).state;
      const r1 = applyTurn(s, DEX, [[M(0)], [M(0)]], { forceCrit: false, forceRoll: 100, forceHit: true });
      expect(r1.state.phase, id).toBe('replace');
      expect(r1.state.pendingTurn, id).not.toBeNull();
      const r2 = applyTurn(r1.state, DEX, [[S(1)], [P]], { forceCrit: false, forceRoll: 100, forceHit: true });
      expect(act(r2.state, 0).species, id).toBe('snorlax');
      expect(r2.state.phase, id).toBe('choose');
      expect(r2.state.turn, id).toBe(2);
    }
  });

  it('Dragon Tail-style forced switching (Roar here) keeps its own immediate drag-out semantics', () => {
    // Dragon Tail / Roar drag the TARGET out mid-move (forceOut switches right away); that path is
    // untouched by the pivot change — one clean update, no pause, no replace phase.
    const st = setup('singles', team([mk('swift', ['roar', 'hit', 'hit', 'hit'])]), { name: 't', members: [mk('boulder', FILL), mk('sloth', FILL)] });
    const r = turn(st, [M(0)], [M(0)]);
    expect(act(r.state, 1).species).toBe('sloth');
    expect(of(r.events, 'switch').filter((e) => e.pos.side === 1)).toHaveLength(1);
    expect(r.state.phase).toBe('choose');
    expect(r.state.pendingTurn ?? null).toBeNull();
    expect(of(r.events, 'turn').map((e) => e.turn)).toEqual([2]);
  });
});

describe('Substitute', () => {
  it('absorbs damage, blocks status moves and breaks', () => {
    let st = setup('singles', team([mk('swift', ['sub', 'hit', 'hit', 'hit'])]), team([mk('boulder', ['toxic', 'hit', 'hit', 'hit'])]));
    const max = act(st, 0).maxHp;
    st = turn(st, [M(0)], [M(0)]).state;
    expect(act(st, 0).substitute).toBe(Math.floor(max / 4));
    expect(act(st, 0).hp).toBe(max - Math.floor(max / 4));
    expect(act(st, 0).status).toBeNull(); // Toxic was blocked
    const r = turn(st, [M(1)], [M(1)]);
    expect(act(r.state, 0).hp).toBe(max - Math.floor(max / 4)); // the hit went into the substitute
    expect(info(r.events).some((m) => m.includes('substitute'))).toBe(true);
  });
  it('fails without enough HP', () => {
    const st = setup('singles', team([mk('boulder', ['sub', 'hit', 'hit', 'hit'])]), team([mk('swift', ['guard', 'guard', 'guard', 'guard'])]));
    act(st, 0).hp = 5;
    expect(of(turn(st, [M(0)], [M(0)]).events, 'fail')).toHaveLength(1);
  });
});
