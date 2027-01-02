// Empirical probes for the confusion mechanic (feat/confusion-ui audit). Each checklist item
// from the audit is verified against the engine as-is, seeded:
//   1. the 1/3 self-hit rate over 240 seeds (±5% window);
//   2. the 2–5 turn duration (distribution over seeds) with snap-out BEFORE acting on the
//      expiring turn (the creature acts normally that turn);
//   3. the self-hit is a typeless 40 BP strike against the creature's own Defense — no crit,
//      exact expected damage, sane KO-to-0 edge, and it resets a charge turn and a rampage;
//   4. switching out clears confusion (a re-entered creature is fresh — resetVolatiles);
//   5. Full Heal (the gauntlet consumable) cures confusion mid-battle — and the choice
//      validator accepts a confused (but status-less) creature as its target;
//   6. Safeguard blocks foe-applied confusion (field.test.ts:51 — cited, unchanged);
//   7. Own Tempo prevents confusion (engine.abilities3.test.ts:812 — cited, unchanged);
//   8. a cureStatus 'any'/'confusion' held berry (Lum/Persim stand-in 'cureany') cures on
//      application.
// Known coverage cited unchanged: mechanics.test.ts (apply, snap-out, rampage fatigue),
// field.test.ts:51, engine.abilities3.test.ts:812.
import { describe, expect, it } from 'vitest';
import { calcDamage } from '../src/damage';
import { STRUGGLE, validateChoice } from '../src/engine';
import type { SlotChoice } from '../src/types';
import { M, P, S, act, dex, fixed, mk, of, setup, turn, FILL } from './mech-fixtures';
import { team } from './fixtures';

const item = (id: string, target = 0): SlotChoice => ({ type: 'item', item: id, target });
const CONFUSER = ['confuse-status', 'idle', 'hit', 'hit'];

/** Confuses MY lead (side 1's sloth hits it with confuse-status), returning the state. */
function confusedMe(seed = 5): ReturnType<typeof setup> {
  let st = setup('singles', team([mk('sloth', FILL)]), team([mk('swift', CONFUSER)]), seed);
  st = turn(st, [M(0)], [M(0)]).state;
  expect(act(st, 0).confusedTurns).toBeGreaterThan(0);
  return st;
}

/** Confuses the FOE lead, returning the state. */
function confusedFoe(seed = 5): ReturnType<typeof setup> {
  let st = setup('singles', team([mk('swift', CONFUSER)]), team([mk('sloth', FILL)]), seed);
  st = turn(st, [M(0)], [M(0)]).state;
  expect(act(st, 1).confusedTurns).toBeGreaterThan(0);
  return st;
}

/** The confusion duration the engine DREW at application (the wire event, not the state's
 *  counter — the confused creature may already have ticked once in the application turn). */
function drawnTurns(ev: Parameters<typeof of<'confused'>>[0]): number {
  const applied = of(ev, 'confused').find((e) => e.turns > 0);
  expect(applied).toBeDefined();
  return applied!.turns;
}

describe('confusion audit probes', () => {
  it('1 · hurts itself about 1/3 of the time per confused act attempt (300+ attempts, ±5%)', () => {
    let attempts = 0;
    let selfHits = 0;
    for (let i = 0; i < 3000 && attempts < 600; i++) {
      const seed = (i * 2654435761 >>> 0) || 1;
      let st = setup('singles', team([mk('swift', CONFUSER)]), team([mk('sloth', FILL)]), seed);
      // Turn 1: the confused creature acts after the confuser, so its first confused act
      // attempt (and self-hit roll) already happens this turn.
      const r1 = turn(st, [M(0)], [M(0)]);
      st = r1.state;
      if (of(r1.events, 'info').some((e) => e.msg === '{p} is confused!')) {
        attempts++;
        if (of(r1.events, 'damage').some((e) => e.source === 'confusion' && e.target.side === 1)) selfHits++;
      }
      // Turn 2: one more attempt while it is still confused (it may have snapped out).
      if (act(st, 1).confusedTurns > 0) {
        const r2 = turn(st, [M(1)], [M(0)]);
        if (of(r2.events, 'info').some((e) => e.msg === '{p} is confused!')) {
          attempts++;
          if (of(r2.events, 'damage').some((e) => e.source === 'confusion' && e.target.side === 1)) selfHits++;
        }
      }
    }
    const pct = (100 * selfHits) / attempts;
    // eslint-disable-next-line no-console
    console.log(`self-hit rate: ${selfHits}/${attempts} attempts = ${pct.toFixed(1)}% (expected ≈33.3%)`);
    expect(attempts).toBeGreaterThanOrEqual(300);
    expect(pct).toBeGreaterThan(28);
    expect(pct).toBeLessThan(38);
  });

  it('2 · lasts exactly 2–5 turns (distribution over 300 seeds)', () => {
    const tally: Record<number, number> = {};
    for (let seed = 1; seed <= 300; seed++) {
      let st = setup('singles', team([mk('swift', CONFUSER)]), team([mk('sloth', FILL)]), seed);
      const r1 = turn(st, [M(0)], [M(0)]);
      st = r1.state;
      const turns = drawnTurns(r1.events);
      expect(turns).toBeGreaterThanOrEqual(2);
      expect(turns).toBeLessThanOrEqual(5);
      tally[turns] = (tally[turns] ?? 0) + 1;
    }
    // eslint-disable-next-line no-console
    console.log('confusion duration distribution (turns):', tally);
    for (const t of [2, 3, 4, 5]) expect(tally[t]).toBeGreaterThan(0); // every value in range occurs
  });

  it('2b · snaps out BEFORE acting on the expiring turn (it acts normally that turn)', () => {
    const st = confusedFoe();
    act(st, 1).confusedTurns = 1; // the next move attempt is the expiring turn
    const r = turn(st, [M(1)], [M(0)], { ...fixed, forceConfuse: false });
    expect(of(r.events, 'confused').some((e) => e.turns === 0 && e.pos.side === 1)).toBe(true);
    expect(of(r.events, 'move').some((e) => e.pos.side === 1)).toBe(true);
    expect(of(r.events, 'damage').some((e) => e.source === 'confusion')).toBe(false);
    expect(act(r.state, 1).confusedTurns).toBe(0);
  });

  /** Mirrors the engine's own self-hit calculation (engine.ts: STRUGGLE at 40 BP, typeless,
   *  no held item, attacker = defender, crit false, roll 100) for an exact damage match. */
  function expectedSelfHit(st: ReturnType<typeof setup>): number {
    const me = act(st, 1);
    return Math.max(1, Math.min(me.hp, calcDamage({
      attacker: { ...me, item: null, hp: me.hp, maxHp: me.maxHp },
      defender: { ...me, item: null, hp: me.hp, maxHp: me.maxHp },
      move: { ...STRUGGLE, power: 40, typeless: true },
      crit: false, roll: 100, spread: false, weather: null,
    }).damage));
  }

  it('3 · self-hit: typeless 40 BP vs its own Def, exact expected damage, no crit, resets a charge turn', () => {
    const st = confusedFoe();
    const me = act(st, 1);
    me.confusedTurns = 2;
    me.charging = 'beam';
    const expected = expectedSelfHit(st);
    const r = turn(st, [M(1)], [{ type: 'pass' }], { ...fixed, forceConfuse: true });
    const d = of(r.events, 'damage').find((e) => e.source === 'confusion' && e.target.side === 1);
    expect(d).toBeDefined();
    expect(d!.amount).toBe(expected);
    expect(d!.amount).toBeGreaterThan(0);
    expect(d!.crit ?? false).toBe(false); // never a critical hit
    expect(of(r.events, 'move').some((e) => e.pos.side === 1)).toBe(false); // it did not move
    expect(act(r.state, 1).charging).toBeNull(); // the charge turn is disrupted
  });

  it('3a · self-hit also disrupts a rampage (reset to fresh)', () => {
    let st = setup('singles', team([mk('swift', CONFUSER)]), team([mk('sloth', ['rampager', 'hit', 'hit', 'hit'])]), 5);
    st = turn(st, [M(0)], [M(0)]).state;
    const me = act(st, 1);
    me.confusedTurns = 2;
    me.rampageMoveId = 'rampager';
    me.rampageTurns = 2;
    const expected = expectedSelfHit(st);
    // A rampaging slot is auto-resolved by the engine (it repeats the rampage move without
    // being asked): the side passes, and the confusion tick still runs in the act flow.
    const r = turn(st, [M(1)], [{ type: 'pass' }], { ...fixed, forceConfuse: true });
    const d = of(r.events, 'damage').find((e) => e.source === 'confusion' && e.target.side === 1);
    expect(d).toBeDefined();
    expect(d!.amount).toBe(expected);
    expect(act(r.state, 1).rampageMoveId).toBeNull();
    expect(act(r.state, 1).rampageTurns).toBe(0);
  });

  it('3b · self-hit at 1 HP faints cleanly at 0 (no negative HP)', () => {
    const st = confusedFoe();
    act(st, 1).confusedTurns = 2;
    act(st, 1).hp = 1;
    const r = turn(st, [M(1)], [M(0)], { ...fixed, forceConfuse: true });
    const d = of(r.events, 'damage').find((e) => e.source === 'confusion' && e.target.side === 1);
    expect(d!.amount).toBe(1);
    expect(act(r.state, 1).fainted).toBe(true);
    expect(act(r.state, 1).hp).toBe(0);
  });

  it('4 · switching out clears confusion (re-entry is fresh)', () => {
    const st = setup('singles', team([mk('swift', CONFUSER)]), team([mk('sloth', FILL), mk('boulder', FILL)]));
    let st2 = turn(st, [M(0)], [M(0)]).state;
    expect(act(st2, 1).confusedTurns).toBeGreaterThan(0);
    const r = turn(st2, [M(1)], [S(1)]);
    expect(of(r.events, 'switch').some((e) => e.pos.side === 1)).toBe(true);
    expect(act(r.state, 1).confusedTurns).toBe(0); // the creature sent in is fresh
    expect(r.state.sides[1].team.find((c) => c.teamIndex === 0)!.confusedTurns).toBe(0); // and so is the one benched
  });
});

describe('Full Heal / consumable cure path (gauntlet in-battle items)', () => {
  it('5 · the validator accepts a confused (status-less) creature as the target', () => {
    const st = confusedMe();
    expect(validateChoice(st, dex, 0, [item('full-heal')])).toBeNull();
    // A specific cure (Antidote) must still refuse a confused (status-less) creature.
    expect(validateChoice(st, dex, 0, [item('antidote')])).toMatch(/cures a poisoned creature/);
  });

  it('5b · Full Heal cures confusion mid-battle', () => {
    const st = confusedMe();
    const r = turn(st, [item('full-heal')], [M(1)]); // side 1 idles: no re-confusion
    expect(of(r.events, 'useitem').some((e) => e.item === 'full-heal')).toBe(true);
    expect(of(r.events, 'confused').some((e) => e.turns === 0 && e.pos.side === 0)).toBe(true);
    expect(act(r.state, 0).confusedTurns).toBe(0);
    // The item took the user's turn: the confused creature used no move this turn.
    expect(of(r.events, 'move').some((e) => e.pos.side === 0)).toBe(false);
  });

  it('5c · Full Restore (an HP cure-any item) cures confusion too', () => {
    const st = confusedMe();
    const r = turn(st, [item('full-restore')], [M(1)]);
    expect(of(r.events, 'confused').some((e) => e.turns === 0 && e.pos.side === 0)).toBe(true);
    expect(act(r.state, 0).confusedTurns).toBe(0);
  });

  it('8 · a cureStatus held berry (Lum/Persim stand-in) cures on application', () => {
    let st = setup('singles', team([mk('sloth', FILL, 'cureany')]), team([mk('swift', CONFUSER)]));
    const r = turn(st, [M(0)], [M(0)]);
    // Both the application and the immediate cure are on the wire (the chip flashes on then off).
    const applied = of(r.events, 'confused').filter((e) => e.pos.side === 0).map((e) => e.turns);
    expect(applied[0]).toBeGreaterThan(0);
    expect(applied[1]).toBe(0);
    expect(act(r.state, 0).confusedTurns).toBe(0);
  });
});
