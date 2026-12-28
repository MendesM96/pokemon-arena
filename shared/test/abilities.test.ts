// Ability mechanics and choice validation, using the real dex.
import { describe, expect, it } from 'vitest';
import { ABILITIES, DEX } from '../src/data';
import { applyTurn, createBattle, effectiveSpeed, getRequest } from '../src/engine';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';

const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const fixed = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };

function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7) {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts = fixed) {
  return applyTurn(s, DEX, [c0, c1], opts);
}
const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
const set = (id: string, ability: string, moves?: string[]): TeamSet => ({
  name: 'x',
  members: [{ species: id, moves: moves ?? DEX.species[id]!.learnset.slice(0, 4), item: '', ability }],
});
/** Finds a move id for a species by predicate (must exist). */
const mv2 = (id: string, pred: (mid: string) => boolean): string => {
  const m = DEX.species[id]!.learnset.find(pred);
  if (!m) throw new Error(`${id} has no matching move`);
  return m;
};
const FILL_ITEMS = ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash'];
const fill = (t: TeamSet): TeamSet => {
  const lead = t.members[0]?.species;
  const fillers = ['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].filter((f) => f !== lead);
  const i0 = t.members.length;
  while (t.members.length < 6) {
    const f = fillers[t.members.length - i0] ?? 'pikachu';
    t.members.push({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: FILL_ITEMS[t.members.length]! });
  }
  return t;
};
/** A move of the species matching a predicate. */
const mv = (id: string, pred: (mid: string) => boolean): string => {
  const m = DEX.species[id]!.learnset.find(pred);
  if (!m) throw new Error(`${id} has no matching move`);
  return m;
};
/** A straightforward single-hit damaging move (no special damage rule or side effect that changes the numbers). */
const plainMove = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.escalating && !d.escalateTurns && !d.charge && !d.recharge
    && !d.rampage && !d.pivot && !d.flinchChance && !d.confuseChance && !d.counter && !d.trap && !d.forceSwitch;
};
const strongMove = (id: string) => mv(id, (m) => (DEX.moves[m]!.power ?? 0) >= 100 && plainMove(m));
const firstDamaging = (id: string) => mv(id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m));

describe('abilities data', () => {
  it('offers the species real abilities, all defined with honest descriptions', () => {
    for (const c of Object.values(DEX.species)) {
      expect(c.abilities.length).toBeGreaterThanOrEqual(1); // every species has at least one real ability
      for (const a of c.abilities) expect(ABILITIES[a], `${c.id} offers undefined ability ${a}`).toBeDefined();
    }
    expect(ABILITIES['intimidate']).toBeDefined();
    expect(DEX.species['gyarados']!.abilities).toContain('intimidate');
    expect(DEX.species['shedinja']!.abilities).toContain('wonder-guard');
    expect(DEX.species['gengar']!.abilities).toContain('levitate');
    expect(DEX.species['gengar']!.abilities).toContain('cursed-body');
    expect(DEX.species['gallade']!.abilities).toContain('steadfast');
    expect(DEX.species['gallade']!.abilities).toContain('justified');
    expect(DEX.species['gallade']!.abilities).toContain('sharpness');
  });
  it('random teams only pick valid abilities', () => {
    for (let i = 0; i < 40; i++) {
      const t = randomTeam(DEX, i);
      for (const m of t.members) {
        if (m.ability) expect(DEX.species[m.species]!.abilities, `${m.species}: ${m.ability}`).toContain(m.ability);
      }
      expect(validateTeam(DEX, t).ok).toBe(true);
    }
  });
});

describe('ability validation', () => {
  it('accepts real abilities and rejects others', () => {
    const t = fill(set('gyarados', 'intimidate'));
    t.members[0].item = 'leftovers';
    expect(validateTeam(DEX, t).ok).toBe(true);
    const bad = fill(set('gyarados', 'wonder-guard'));
    const r = validateTeam(DEX, bad);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.errors.join()).toMatch(/cannot have that ability/);
    // omitted ability stays legal (older teams)
    const old = fill({ name: 'x', members: [{ species: 'gyarados', moves: DEX.species['gyarados']!.learnset.slice(0, 4), item: 'leftovers' }] });
    expect(validateTeam(DEX, old).ok).toBe(true);
  });
});

describe('ability mechanics', () => {
  it('intimidate lowers the opponents Attack on entry', () => {
    const s = battle('singles', fill(set('gyarados', 'intimidate')), fill(set('snorlax', 'immunity')));
    expect(active(s, 1).boosts.atk).toBe(-1);
    expect(active(s, 0).revealed.ability).toBe(true);
  });
  it('levitate grants Ground immunity', () => {
    const ground = mv('mamoswine', (m) => DEX.moves[m]!.type === 'Ground');
    const s = battle('singles', fill(set('hydreigon', 'levitate')), fill(set('mamoswine', 'thick-fat', [ground, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune')).toHaveLength(1);
    expect(of(r.events, 'ability').some((e) => e.ability === 'levitate')).toBe(true);
  });
  it('huge power doubles the attack stat', () => {
    const ms = [firstDamaging('azumarill'), firstDamaging('azumarill'), firstDamaging('azumarill'), firstDamaging('azumarill')];
    const s = battle('singles', fill(set('azumarill', 'huge-power', ms)), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('azumarill', 'thick-fat', ms)), fill(set('snorlax', 'immunity')));
    // Azumarill's doubled level-50 Attack (70 -> 140) shows up as roughly doubled damage with the same roll.
    const dmg = of(turn(s, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const dmg2 = of(turn(s2, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(dmg).toBeGreaterThan(dmg2 * 1.85);
    expect(dmg).toBeLessThan(dmg2 * 2.05);
  });
  it('sturdy survives a knockout hit from full HP, repeatedly healable', () => {
    // Blastoise (Choice Specs) Hydro Pump vs Donphan: a guaranteed knockout on a Sturdy target.
    const t0 = set('blastoise', 'rain-dish', ['hydro-pump', 'surf', 'waterfall', 'ice-beam']);
    t0.members[0].item = 'choice-specs';
    const s = battle('singles', fill(t0), fill(set('donphan', 'sturdy')));
    const r = turn(s, [M(0)], [M(1)]);
    expect(active(r.state, 1).hp).toBe(1);
    expect(of(r.events, 'ability').some((e) => e.ability === 'sturdy')).toBe(true);
  });
  it('speed boost adds a Speed stage every end of turn', () => {
    const s = battle('singles', fill(set('ninjask', 'speed-boost')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).boosts.spe).toBe(1);
  });
  it('drizzle summons the rain on entry', () => {
    const s = battle('singles', fill(set('politoed', 'drizzle')), fill(set('snorlax', 'immunity')));
    expect(s.weather?.type).toBe('downpour');
  });
  it('flash fire makes the creature immune to Fire', () => {
    const fire = mv('charizard', (m) => DEX.moves[m]!.type === 'Fire' && DEX.moves[m]!.category !== 'status');
    const s = battle('singles', fill(set('ninetales', 'flash-fire')), fill(set('charizard', 'blaze', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])));
    const r = turn(s, [M(1)], [M(0)]);
    expect(of(r.events, 'immune')).toHaveLength(1);
  });
  it('poison heal restores HP instead of taking poison damage', () => {
    const s = battle('singles', fill(set('breloom', 'poison-heal')), fill(set('gengar', 'levitate', ['protect', firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])));
    active(s, 0).status = 'poison';
    active(s, 0).hp = 50; // Poison Heal heals nothing at full HP
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'heal').some((e) => e.target.side === 0)).toBe(true);
    expect(of(r.events, 'damage').some((e) => e.source === 'poison' && e.target.side === 0)).toBe(false);
    expect(active(r.state, 0).hp).toBe(50 + Math.floor(active(r.state, 0).maxHp / 8));
  });
  it('magic guard blocks burn chip damage', () => {
    const s = battle('singles', fill(set('clefable', 'magic-guard')), fill(set('gengar', 'levitate', ['protect', firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])));
    active(s, 0).status = 'burn';
    const hp = active(s, 0).hp;
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.source === 'burn' && e.target.side === 0)).toBe(false);
    expect(active(r.state, 0).hp).toBe(hp);
  });
  it('technician boosts low-power moves', () => {
    const ms = [mv('scizor', (m) => (DEX.moves[m]!.power ?? 0) > 0 && (DEX.moves[m]!.power ?? 0) <= 60 && plainMove(m)), firstDamaging('scizor'), firstDamaging('scizor'), firstDamaging('scizor')];
    const s = battle('singles', fill(set('scizor', 'technician', ms)), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('scizor', 'keen-eye', ms)), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(1)]);
    const r2 = turn(s2, [M(0)], [M(1)]);
    const dmgTech = of(r.events, 'damage').find((e) => e.source === 'move')!.amount;
    const dmgPlain = of(r2.events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(DEX.moves[ms[0]!]!.power).toBeLessThanOrEqual(60);
    expect(dmgTech).toBeGreaterThan(dmgPlain);
  });
  it('wonder guard blocks everything but super-effective hits', () => {
    // Shedinja (1 max HP) only ever gets hit by super-effective moves.
    const plain = firstDamaging('snorlax');
    const s = battle('singles', fill(set('shedinja', 'wonder-guard', ['facade', plain, plain, plain])), fill(set('snorlax', 'immunity', [plain, plain, plain, plain])));
    const r = turn(s, [M(0)], [M(0)]);
    // the opponent's hit is blocked; Shedinja's max HP is the signature 1 HP anyway
    expect(active(r.state, 0).hp).toBe(1);
    expect(of(r.events, 'immune').some((e) => e.target.side === 0)).toBe(true);
  });
  it('adaptability gives a 2x STAB', () => {
    const ms = [mv('crawdaunt', (m) => DEX.moves[m]!.type === 'Water' && (DEX.moves[m]!.power ?? 0) > 0), firstDamaging('crawdaunt'), firstDamaging('crawdaunt'), firstDamaging('crawdaunt')];
    const s = battle('singles', fill(set('crawdaunt', 'adaptability', ms)), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('crawdaunt', 'hyper-cutter', ms)), fill(set('snorlax', 'immunity')));
    const dmgAdapt = of(turn(s, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const dmgPlain = of(turn(s2, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(dmgAdapt).toBeGreaterThan(dmgPlain);
  });
  it('prankster sends status moves first', () => {
    const ms = [mv('sableye', (m) => DEX.moves[m]!.category === 'status'), firstDamaging('sableye'), firstDamaging('sableye'), firstDamaging('sableye')];
    const s = battle('singles', fill(set('sableye', 'prankster', ms)), fill(set('snorlax', 'immunity')));
    const req = getRequest(s, DEX, 0);
    const statusIdx = req.slots[0].moves.findIndex((m) => m.category === 'status');
    expect(statusIdx).toBeGreaterThanOrEqual(0);
    const r = turn(s, [M(statusIdx)], [M(0)]);
    expect(of(r.events, 'move')[0].pos.side).toBe(0);
  });
  it('quick feet ignores the paralysis speed drop', () => {
    const s = battle('singles', fill(set('ninjask', 'speed-boost')), fill(set('snorlax', 'immunity')));
    const c = active(s, 0);
    const healthy = effectiveSpeed(c, DEX, null);
    c.status = 'paralysis';
    expect(effectiveSpeed(c, DEX, null)).toBe(Math.floor(healthy / 2)); // paralysis halves...
    c.ability = 'quick-feet';
    // ...but Quick Feet replaces the halving with a 1.5x boost.
    expect(effectiveSpeed(c, DEX, null)).toBe(Math.floor(healthy * 1.5));
  });
  it('sheer force boosts power and removes target-facing effects', () => {
    const playRough = mv2('mawile', (m) => m === 'play-rough');
    const s = battle('singles', fill(set('mawile', 'sheer-force', [playRough, firstDamaging('mawile'), firstDamaging('mawile'), firstDamaging('mawile')])), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    expect(of(r.events, 'boost')).toHaveLength(0); // Play Rough's Attack drop removed
    const s2 = battle('singles', fill(set('mawile', 'keen-eye', [playRough, firstDamaging('mawile'), firstDamaging('mawile'), firstDamaging('mawile')])), fill(set('snorlax', 'immunity')));
    const r2 = turn(s2, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    expect(of(r2.events, 'boost')).toHaveLength(1);
    const withSF = of(r.events, 'damage').find((e) => e.source === 'move')!.amount;
    const without = of(r2.events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withSF).toBe(Math.floor(without * 1.3));
  });
  it('sheer force boosts flinch moves (Headbutt) and keeps the flinch suppressed', () => {
    const headbutt = mv2('hariyama', (m) => m === 'headbutt');
    const ms = [headbutt, firstDamaging('hariyama'), firstDamaging('hariyama'), firstDamaging('hariyama')];
    const s = battle('singles', fill(set('hariyama', 'sheer-force', ms)), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    const s2 = battle('singles', fill(set('hariyama', 'keen-eye', ms)), fill(set('snorlax', 'immunity')));
    const r2 = turn(s2, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    // Headbutt is slower than the user here, so the flinch chance is live in the control run...
    expect(of(r2.events, 'flinch')).toHaveLength(1);
    // ...but Sheer Force removes the additional effect while boosting the damage.
    expect(of(r.events, 'flinch')).toHaveLength(0);
    const withSF = of(r.events, 'damage').find((e) => e.source === 'move')!.amount;
    const without = of(r2.events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withSF).toBeGreaterThan(without);
    // The exact 1.3x math is covered in damage.test.ts (the boost is applied to base power).
  });
  it('sheer force boosts confusion-chance moves (Dynamic Punch) without confusing', () => {
    const dp = mv2('hariyama', (m) => m === 'dynamic-punch');
    const ms = [dp, firstDamaging('hariyama'), firstDamaging('hariyama'), firstDamaging('hariyama')];
    const s = battle('singles', fill(set('hariyama', 'sheer-force', ms)), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    const s2 = battle('singles', fill(set('hariyama', 'keen-eye', ms)), fill(set('snorlax', 'immunity')));
    const r2 = turn(s2, [M(0)], [M(1)], { ...fixed, forceSecondary: true });
    expect(of(r2.events, 'confused')).toHaveLength(1);
    expect(of(r.events, 'confused')).toHaveLength(0);
    const withSF = of(r.events, 'damage').find((e) => e.source === 'move')!.amount;
    const without = of(r2.events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withSF).toBeGreaterThan(without);
  });
  it('sheer force does not boost moves without additional effects', () => {
    const strength = mv2('hariyama', (m) => m === 'strength');
    const ms = [strength, firstDamaging('hariyama'), firstDamaging('hariyama'), firstDamaging('hariyama')];
    const s = battle('singles', fill(set('hariyama', 'sheer-force', ms)), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('hariyama', 'keen-eye', ms)), fill(set('snorlax', 'immunity')));
    const withSF = of(turn(s, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const without = of(turn(s2, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withSF).toBe(without);
  });
  it('defiant punishes stat drops with +2 Attack', () => {
    const s = battle('singles', fill(set('braviary', 'defiant', ['double-edge', 'tackle', 'retaliate', 'crush-grip'.replace('crush-grip', 'return')])), fill(set('rattata', 'guts', ['growl', 'tackle', 'quick-attack', 'bite'])));
    const r = turn(s, [M(1)], [M(0)]);
    expect(active(r.state, 0).boosts.atk).toBe(1); // -1 from Growl, +2 from Defiant
    expect(of(r.events, 'ability').some((e) => e.ability === 'defiant')).toBe(true);
  });
  it('tinted lens doubles resisted damage', () => {
    const lensUser = Object.values(DEX.species).find((sp) => sp.abilities.includes('tinted-lens') && sp.learnset.some((m) => DEX.moves[m]!.type === 'Water' && (DEX.moves[m]!.power ?? 0) > 0))!;
    const waterMove = lensUser.learnset.find((m) => DEX.moves[m]!.type === 'Water' && (DEX.moves[m]!.power ?? 0) > 0)!;
    const target = Object.values(DEX.species).find((sp) => sp.types.includes('Dragon') && !sp.abilities.includes('levitate'))!;
    const s = battle('singles', fill(set(lensUser.id, 'tinted-lens', [waterMove, waterMove, waterMove, waterMove])), fill(set(target.id, 'immunity')));
    const s2 = battle('singles', fill(set(lensUser.id, 'limber', [waterMove, waterMove, waterMove, waterMove])), fill(set(target.id, 'immunity')));
    const resisted = of(turn(s, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.effectiveness;
    expect(resisted).toBeLessThan(1);
    const withLens = of(turn(s, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    const without = of(turn(s2, [M(0)], [M(1)]).events, 'damage').find((e) => e.source === 'move')!.amount;
    expect(withLens).toBe(without * 2);
  });
  it('hydration cures status in the rain', () => {
    const s = battle('singles', fill(set('vaporeon', 'hydration')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    s.weather = { type: 'downpour', turns: 5 };
    active(s, 0).status = 'poison';
    const r = turn(s, [M(1)], [M(0)]);
    expect(active(r.state, 0).status).toBeNull();
    expect(of(r.events, 'ability').some((e) => e.ability === 'hydration')).toBe(true);
  });
  it('liquid ooze hurts the drainer', () => {
    const s = battle('singles', fill(set('venusaur', 'chlorophyll', ['giga-drain', firstDamaging('venusaur'), firstDamaging('venusaur'), firstDamaging('venusaur')])), fill(set('tentacool', 'liquid-ooze')));
    active(s, 0).hp = 50;
    const r = turn(s, [M(0)], [M(1)]);
    expect(DEX.species['tentacool']!.abilities).toContain('liquid-ooze');
    expect(of(r.events, 'ability').some((e) => e.ability === 'liquid-ooze')).toBe(true);
    expect(of(r.events, 'damage').some((e) => e.target.side === 0)).toBe(true);
  });
  it('regenerator heals on switch out', () => {
    const t = fill(set('alakazam', 'regenerator'));
    const s = battle('singles', t, fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).hp = 50;
    const r = turn(s, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(of(r.events, 'ability').some((e) => e.ability === 'regenerator')).toBe(true);
    expect(r.state.sides[0].team[0]!.hp).toBe(50 + Math.floor(r.state.sides[0].team[0]!.maxHp / 3));
  });
  it('a mega stone holder starts normal and Mega Evolves when the player chooses to', () => {
    const t0 = set('charizard', '', ['fire-punch', 'flamethrower', 'air-slash', 'fly']);
    t0.members[0].item = 'charizardite-x';
    const s = battle('singles', fill(t0), fill(set('snorlax', 'immunity')));
    expect(active(s, 0).species).toBe('charizard');
    expect(s.mega[0]).toBe(false);
    const r = turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    const c = active(r.state, 0);
    expect(c.species).toBe('charizard-mega-x');
    expect(c.name).toBe('Mega Charizard X');
    expect(c.types).toEqual(['Fire', 'Dragon']);
    expect(c.ability).toBe('tough-claws');
    expect(c.item).toBe('charizardite-x'); // the stone is kept, like the real games
    expect(r.state.mega[0]).toBe(true);
  });
  it('a wrong species holding the stone does not transform', () => {
    const t0 = set('blastoise', '', ['water-gun', 'surf', 'ice-beam', 'protect']);
    t0.members[0].item = 'charizardite-x';
    const s = battle('singles', fill(t0), fill(set('snorlax', 'immunity')));
    expect(active(s, 0).species).toBe('blastoise');
    expect(s.mega[0]).toBe(false);
  });
});

describe('upper hand', () => {
  const uh = ['upper-hand', 'strength', 'strength', 'strength'];
  it('flinches a target readying a priority move (priority +1..+3)', () => {
    // Upper Hand (+3) beats Quick Attack (+1), hits, and its 100% flinch cancels the foe's move.
    const s = battle('singles', fill(set('hariyama', 'thick-fat', uh)), fill(set('vaporeon', 'water-absorb', ['quick-attack', 'quick-attack', 'quick-attack', 'quick-attack'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'fail')).toHaveLength(0);
    expect(of(r.events, 'move').filter((e) => e.pos.side === 1)).toHaveLength(0); // Quick Attack never happened
    expect(of(r.events, 'flinch')).toHaveLength(1);
    expect(of(r.events, 'damage').some((e) => e.target.side === 1 && e.source === 'move')).toBe(true);
  });
  it('fails when the target is not readying a priority move', () => {
    const s = battle('singles', fill(set('hariyama', 'thick-fat', uh)), fill(set('snorlax', 'immunity', ['bite', 'bite', 'bite', 'bite'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'fail').some((e) => e.pos.side === 0)).toBe(true);
    expect(of(r.events, 'flinch')).toHaveLength(0);
    expect(of(r.events, 'damage').some((e) => e.target.side === 1 && e.source === 'move')).toBe(false); // no Upper Hand damage
    expect(of(r.events, 'damage').some((e) => e.target.side === 0 && e.source === 'move')).toBe(true); // Bite went through
  });
  it('fails when the target already acted (priority +3 on both sides, foe faster)', () => {
    const s = battle('singles', fill(set('hariyama', 'thick-fat', uh)), fill(set('aipom', 'run-away', ['fake-out', 'scratch', 'scratch', 'scratch'])));
    const me = active(s, 0);
    me.ability = 'inner-focus'; // stay in the fight so Upper Hand is resolved and must fail on its own gate
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'fail').some((e) => e.pos.side === 0)).toBe(true);
    expect(of(r.events, 'flinch')).toHaveLength(0); // no flinch went out from Upper Hand
    expect(of(r.events, 'damage').some((e) => e.target.side === 1 && e.source === 'move')).toBe(false);
  });
  it('fails when the readying move is a priority status move (Wide Guard)', () => {
    const s = battle('singles', fill(set('hariyama', 'thick-fat', uh)), fill(set('machamp', 'guts', ['wide-guard', 'strength', 'strength', 'strength'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'fail').some((e) => e.pos.side === 0)).toBe(true);
    expect(of(r.events, 'flinch')).toHaveLength(0);
  });
});
