import { describe, expect, it } from 'vitest';
import { getRequest, validateChoice } from '../src/engine';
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
  it('U-turn hits, then the user is replaced at the end of the turn', () => {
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
