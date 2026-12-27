// Cross-stream integration tests: the ability-audit, Mega-choice and move-flags streams all
// touched shared/src/engine.ts, damage.ts and data/*, so these pin their interactions.
// Helpers follow shared/test/abilityHelpers.ts.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { calcDamage, type DamageCombatant } from '../src/damage';
import { applyTurn, createBattle, getRequest, validateChoice } from '../src/engine';
import type { EngineOptions } from '../src/engine';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, TeamSet } from '../src/types';
import { M, fill, of, active, set, statusMove } from './abilityHelpers';

const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };
const forceSecondary: EngineOptions = { ...fixed, forceSecondary: true };
const MG = (move: number, target?: number): SlotChoice => ({ type: 'move', move, mega: true, target });

function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7): BattleState {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(s, DEX, [c0, c1], opts);
}
const mega = (species: string, stone: string, moves: string[]): TeamSet =>
  fill({ name: 'x', members: [{ species, moves, item: stone, ability: '' }] });
/** Harmless status moves for a defender that must not act destructively. */
const statusy = (id: string): string[] => {
  const ok = DEX.species[id]!.learnset.filter((m) => {
    const d = DEX.moves[m]!;
    return d.category === 'status' && !d.special && !d.forceSwitch && !d.hazard && !d.weather && !d.heal
      && !d.field && !d.protect && !d.protectKind && !d.taunt && !d.disable && !d.encore && !d.torment
      && !d.trap && !d.perishSong && !d.leechSeed && !d.pivot && !d.counter && !d.destinyBond && !d.grudge;
  });
  if (ok.length < 4) throw new Error(`${id} has no harmless status moves`);
  return ok.slice(0, 4);
};
const plain = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.escalating && !d.escalateTurns && !d.charge && !d.recharge
    && !d.rampage && !d.pivot && !d.flinchChance && !d.confuseChance && !d.counter && !d.trap && !d.forceSwitch;
};
const firstFlagMove = (id: string, flag: string): string => {
  const m = DEX.species[id]!.learnset.find((m) => DEX.moves[m]?.flags?.includes(flag as never) && plain(m));
  if (!m) throw new Error(`${id} has no plain ${flag} move`);
  return m;
};
/** The move damage the lead dealt to the foe's lead. */
const leadDamage = (events: BattleEvent[]): number =>
  of(events, 'damage').find((e) => e.t === 'damage' && e.source === 'move' && e.target.side === 1)!.amount;
/** calcDamage combatant built from a real battle creature (so mega forme stats/ability are the input). */
const combatant = (s: BattleState, side: SideId, slot = 0, abilityOverride?: string): DamageCombatant => {
  const c = active(s, side, slot);
  return {
    level: c.level, types: [...c.types], stats: { ...c.stats }, boosts: { ...c.boosts },
    status: c.status, item: c.item ? DEX.items[c.item]! : null, ability: abilityOverride ?? c.ability,
    hp: c.hp, maxHp: c.maxHp,
  };
};

// ---------------------------------------------------------------------------
// Mega forme + move flags

describe('mega forme picks up the move-flag mechanics of its ability', () => {
  it('Mega Charizard X boosts its contact moves through Tough Claws (1.3x, applied once)', () => {
    const moves = ['fire-punch', 'tackle', 'tackle', 'tackle'];
    const s = battle('singles', mega('charizard', 'charizardite-x', moves), fill(set('snorlax', 'thick-fat')));
    expect(DEX.moves['fire-punch']!.flags).toContain('contact');
    const r = turn(s, [MG(0)], [M(0)]);
    expect(active(r.state, 0).ability).toBe('tough-claws');
    const dealt = leadDamage(r.events);
    // The battle damage equals the single-application prediction with Tough Claws on.
    const predicted = calcDamage({ crit: false, roll: 100, spread: false, weather: null, attacker: combatant(r.state, 0), defender: combatant(s, 1), move: DEX.moves['fire-punch']! });
    expect(dealt).toBe(predicted.damage);
    // And Tough Claws itself is exactly floor(power * 1.3): a surviving name-based boost would
    // double up on fire-punch (an old Iron Fist name-match line would catch a punch move too).
    const withoutClaws = calcDamage({ crit: false, roll: 100, spread: false, weather: null, attacker: combatant(r.state, 0, 0, ''), defender: combatant(s, 1), move: DEX.moves['fire-punch']! });
    const rawPower = calcDamage({ crit: false, roll: 100, spread: false, weather: null, attacker: combatant(r.state, 0, 0, ''), defender: combatant(s, 1), move: { ...DEX.moves['fire-punch']!, power: Math.floor(DEX.moves['fire-punch']!.power * 1.3) } });
    expect(predicted.damage).toBe(rawPower.damage);
    expect(predicted.damage).toBeGreaterThan(withoutClaws.damage);
  });

  it('Mega Evolving into Mega Blastoise boosts its pulse moves through Mega Launcher (1.5x, applied once)', () => {
    const move = firstFlagMove('blastoise', 'pulse'); // aura-sphere / dragon-pulse / dark-pulse
    expect(DEX.moves[move]!.flags).toContain('pulse');
    const s = battle('singles', mega('blastoise', 'blastoisinite', [move, 'tackle', 'tackle', 'tackle']), fill(set('snorlax', 'immunity')));
    const r = turn(s, [MG(0)], [M(0)]);
    expect(active(r.state, 0).ability).toBe('mega-launcher');
    const dealt = leadDamage(r.events);
    const predicted = calcDamage({ crit: false, roll: 100, spread: false, weather: null, attacker: combatant(r.state, 0), defender: combatant(s, 1), move: DEX.moves[move]! });
    expect(dealt).toBe(predicted.damage);
    const raw = calcDamage({ crit: false, roll: 100, spread: false, weather: null, attacker: combatant(r.state, 0, 0, ''), defender: combatant(s, 1), move: { ...DEX.moves[move]!, power: Math.floor(DEX.moves[move]!.power * 1.5) } });
    expect(predicted.damage).toBe(raw.damage);
  });
});

// ---------------------------------------------------------------------------
// One Mega per player + auto formes (Primal) independence

describe('one Mega per player coexists with the automatic Primal formes', () => {
  it('doubles: the second stone holder can never Mega after the player spent theirs', () => {
    const t0 = fill({ name: 'x', members: [
      { species: 'charizard', moves: ['fire-punch', 'tackle', 'tackle', 'tackle'], item: 'charizardite-x', ability: '' },
      { species: 'blastoise', moves: ['water-pulse', 'tackle', 'tackle', 'tackle'], item: 'blastoisinite', ability: '' },
    ] });
    const t1 = fill({ name: 'y', members: [
      { species: 'snorlax', moves: ['tackle', 'tackle', 'tackle', 'tackle'], item: '', ability: '' },
      { species: 'machamp', moves: ['tackle', 'tackle', 'tackle', 'tackle'], item: '', ability: '' },
    ] });
    const s = battle('doubles', t0, t1);
    expect(getRequest(s, DEX, 0).slots.map((x) => x.mega)).toEqual(['available', 'available']);
    const r = turn(s, [MG(0, 0), M(0, 0)], [M(0), M(0)]);
    expect(r.state.mega).toEqual([true, false]);
    expect(active(r.state, 0, 0).species).toBe('charizard-mega-x');
    // From now on no slot of that player may Mega.
    expect(getRequest(r.state, DEX, 0).slots.map((x) => x.mega)).toEqual(['used', 'used']);
    expect(validateChoice(r.state, DEX, 0, [M(0, 0), MG(0, 0)])).toMatch(/already used/);
    expect(() => applyTurn(r.state, DEX, [[M(0, 0), MG(0, 0)], [M(0), M(0)]], fixed)).toThrow(/Invalid choice/);
  });

  it('singles: a benched Red Orb still reverts on entry after the player spent their Mega, and the other side\'s Primal never depended on it', () => {
    const t0 = fill({ name: 'x', members: [
      { species: 'charizard', moves: ['fire-punch', 'tackle', 'tackle', 'tackle'], item: 'charizardite-x', ability: '' },
      { species: 'groudon', moves: ['earthquake', 'tackle', 'tackle', 'tackle'], item: 'red-orb', ability: '' },
    ] });
    const t1 = fill({ name: 'y', members: [
      { species: 'kyogre', moves: ['confide', 'defense-curl', 'double-team', 'scary-face'], item: 'blue-orb', ability: '' },
    ] });
    // A Blue Orb on the other side goes Primal at entry, before any Mega was spent.
    let s = battle('singles', t0, t1);
    expect(active(s, 1).species).toBe('kyogre-primal');
    expect(s.mega).toEqual([false, false]);
    s = turn(s, [MG(0)], [M(1)]).state; // the foe idles with a harmless status move
    expect(s.mega).toEqual([true, false]);
    expect(active(s, 1).species).toBe('kyogre-primal'); // the opponent's auto forme is unaffected
    // Switching in my own Red Orb holder still reverts it: autoForm is separate from mega.
    s = turn(s, [{ type: 'switch', to: 1 }], [M(1)]).state;
    expect(active(s, 0).species).toBe('groudon-primal');
    expect(s.autoForm).toEqual([true, true]);
    expect(s.mega).toEqual([true, false]);
  });
});

// ---------------------------------------------------------------------------
// Flags + audit coexistence: Liquid Voice retyping vs Soundproof and type immunities

describe('Liquid Voice retyping coexists with the audit-stream immunities', () => {
  const prime = (moves: string[]): TeamSet => fill(set('primarina', 'liquid-voice', moves));

  it('Soundproof still blocks the sound move even though Liquid Voice made it Water', () => {
    const s = battle('singles', prime(['hyper-voice', 'tackle', 'tackle', 'tackle']), fill(set('voltorb', 'soundproof', statusy('voltorb'))));
    expect(DEX.moves['hyper-voice']!.flags).toContain('sound');
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(leadDamageAll(r.events, 1)).toBe(0);
  });

  it('the Water retyping feeds the type immunity: Water Absorb drinks the sound move, Normal hyper-voice would hurt', () => {
    const voice = prime(['hyper-voice', 'tackle', 'tackle', 'tackle']);
    const plainVoice = fill(set('primarina', '', ['hyper-voice', 'tackle', 'tackle', 'tackle']));
    const s = battle('singles', voice, fill(set('vaporeon', 'water-absorb', statusy('vaporeon'))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'ability').some((e) => e.ability === 'water-absorb')).toBe(true);
    expect(leadDamageAll(r.events, 1)).toBe(0);
    // Without Liquid Voice the move stays Normal and Water Absorb does nothing.
    const s2 = battle('singles', plainVoice, fill(set('vaporeon', 'water-absorb', statusy('vaporeon'))));
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(of(r2.events, 'ability').some((e) => e.ability === 'water-absorb')).toBe(false);
    expect(leadDamageAll(r2.events, 1)).toBeGreaterThan(0);
  });
});
/** Sum of move damage dealt to a side this turn. */
function leadDamageAll(events: BattleEvent[], side: SideId): number {
  return of(events, 'damage').filter((e) => e.t === 'damage' && e.source === 'move' && e.target.side === side).reduce((a, e) => a + e.amount, 0);
}

// ---------------------------------------------------------------------------
// Contact-gated reactions vs Covert Cloak / Shield Dust after the merge

describe('contact reactions still respect the cloak block', () => {
  const attacker = fill(set('grimer', 'poison-touch', ['tackle', 'tackle', 'tackle', 'tackle']));
  const chainAttacker = fill(set('charmander', '', ['tackle', 'tackle', 'tackle', 'tackle']));

  it('Poison Touch cannot poison a Covert Cloak holder', () => {
    const blocked = battle('singles', attacker, fill(set('snorlax', 'thick-fat', statusy('snorlax'))));
    const withCloak = withItemOnDefender(blocked, 'covert-cloak');
    const r = turn(withCloak, [M(0)], [M(0)], forceSecondary);
    expect(active(r.state, 1).status).toBeNull();
    const bare = battle('singles', attacker, fill(set('snorlax', 'thick-fat', statusy('snorlax'))));
    const r2 = turn(bare, [M(0)], [M(0)], forceSecondary);
    expect(active(r2.state, 1).status).toBe('poison');
  });

  it('Toxic Chain cannot poison a Covert Cloak or Shield Dust holder, but poisons an unguarded one', () => {
    const defTeam = (ability: string, item: string): TeamSet => {
      const t = fill(set('okidogi', ability, statusy('okidogi')));
      t.members[0]!.item = item;
      return t;
    };
    const cases: [string, string, string | null][] = [
      ['toxic-chain', '', 'poison'],
      ['toxic-chain', 'covert-cloak', null],
      ['shield-dust', '', null],
    ];
    for (const [ability, item, expected] of cases) {
      const s = battle('singles', chainAttacker, defTeam(ability, item));
      const r = turn(s, [M(0)], [M(0)], forceSecondary);
      expect(active(r.state, 0).status, `${ability}/${item}`).toBe(expected);
    }
  });
});
/** Give the defender's lead a held item (helper mutates the team set like abilityHelpers.withItem). */
function withItemOnDefender(s: BattleState, item: string): BattleState {
  s.sides[1].team[0].item = item;
  return s;
}

// ---------------------------------------------------------------------------
// No name-based double boosts survived the merge

describe('the merged damage pipeline has no double boosts', () => {
  const def = (): DamageCombatant => ({
    level: 50, types: ['Normal'], stats: { hp: 100, atk: 100, def: 120, spa: 100, spd: 120, spe: 100 },
    boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null,
  });
  const atk = (): DamageCombatant => ({
    level: 50, types: ['Psychic'], stats: { hp: 100, atk: 160, def: 100, spa: 160, spd: 100, spe: 100 },
    boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null,
  });
  const calc = (ability: string, moveId: string, powerOverride?: number) => calcDamage({
    crit: false, roll: 100, spread: false, weather: null,
    attacker: { ...atk(), ability }, defender: def(),
    move: powerOverride ? { ...DEX.moves[moveId]!, power: powerOverride } : DEX.moves[moveId]!,
  });

  it('Sharpness is exactly 1.5x on slicing moves — leaf-blade ("Blade" in the name) is not boosted twice', () => {
    const m = DEX.moves['leaf-blade']!;
    expect(m.flags).toContain('slicing');
    const sharp = calc('sharpness', 'leaf-blade');
    expect(sharp.damage).toBe(calc('', 'leaf-blade', Math.floor(m.power * 1.5)).damage);
  });

  it('Mega Launcher is exactly 1.5x on pulse moves — aura-sphere ("Aura" in the name) is not boosted twice', () => {
    const m = DEX.moves['aura-sphere']!;
    expect(m.flags).toContain('pulse');
    const launcher = calc('mega-launcher', 'aura-sphere');
    expect(launcher.damage).toBe(calc('', 'aura-sphere', Math.floor(m.power * 1.5)).damage);
  });

  it('Iron Fist is exactly 1.2x on punch moves and Strong Jaw 1.5x on bite moves — no name-based lines stack on top', () => {
    const fist = calc('iron-fist', 'fire-punch');
    expect(fist.damage).toBe(calc('', 'fire-punch', Math.floor(DEX.moves['fire-punch']!.power * 1.2)).damage);
    const jaw = calc('strong-jaw', 'ice-fang');
    expect(jaw.damage).toBe(calc('', 'ice-fang', Math.floor(DEX.moves['ice-fang']!.power * 1.5)).damage);
  });

  it('Technician (power-gated) stacks nothing else on mach-punch', () => {
    const tech = calc('technician', 'mach-punch');
    expect(tech.damage).toBe(calc('', 'mach-punch', Math.floor(DEX.moves['mach-punch']!.power * 1.5)).damage);
  });
});

// ---------------------------------------------------------------------------
// Mega formes with entry abilities: onEntry fires mid-battle, exactly once

describe('mega-evolving into an entry-ability forme triggers onEntry once', () => {
  it('Mega Charizard Y sets the Heatwave exactly once, with no already-active failure', () => {
    const s = battle('singles', mega('charizard', 'charizardite-y', ['fire-punch', 'tackle', 'tackle', 'tackle']), fill(set('snorlax', 'immunity')));
    expect(s.weather).toBeNull();
    const r = turn(s, [MG(0)], [M(0)]);
    const weather = of(r.events, 'weather');
    expect(weather).toHaveLength(1);
    expect(weather[0]).toMatchObject({ weather: 'heatwave', reason: 'start' });
    // A second onEntry would push a "weather already active" failure.
    expect(of(r.events, 'fail')).toHaveLength(0);
    expect(active(r.state, 0).ability).toBe('drought');
    expect(active(r.state, 0).revealed.ability).toBe(true);
  });

  it('Mega Tyranitar sets the Duststorm mid-battle exactly once', () => {
    const s = battle('singles', mega('tyranitar', 'tyranitarite', ['rock-slide', 'tackle', 'tackle', 'tackle']), fill(set('snorlax', 'immunity')));
    expect(s.weather).toBeNull();
    const r = turn(s, [MG(0)], [M(0)]);
    const weather = of(r.events, 'weather');
    expect(weather).toHaveLength(1);
    expect(weather[0]).toMatchObject({ weather: 'duststorm', reason: 'start' });
    expect(of(r.events, 'fail')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Data gaps the cross-check exposed: the dump missed two real moves' flags

describe('flag data completeness (Soundproof / Bulletproof rely on flags only)', () => {
  it('Soundproof blocks Alluring Voice — a real Gen IX sound move the dump had left unflagged', () => {
    expect(DEX.moves['alluring-voice']!.flags).toContain('sound');
    const s = battle('singles', fill(set('clefairy', '', ['alluring-voice', 'tackle', 'tackle', 'tackle'])), fill(set('voltorb', 'soundproof', statusy('voltorb'))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(leadDamageAll(r.events, 1)).toBe(0);
  });

  it('Overcoat does NOT block Powder Snow (an Ice move whose name merely contains "Powder")', () => {
    expect(DEX.moves['powder-snow']!.flags).not.toContain('powder');
    const s = battle('singles', fill(set('jynx', '', ['powder-snow', 'tackle', 'tackle', 'tackle'])), fill(set('cloyster', 'overcoat', statusy('cloyster'))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(leadDamageAll(r.events, 1)).toBeGreaterThan(0);
  });

  it('Bulletproof blocks Syrup Bomb (real ball-and-bomb move, dump gap) but NOT Population Bomb (a slicing move)', () => {
    expect(DEX.moves['syrup-bomb']!.flags).toContain('ballistics');
    const s = battle('singles', fill(set('dipplin', '', ['syrup-bomb', 'tackle', 'tackle', 'tackle'])), fill(set('chesnaught', 'bulletproof', statusy('chesnaught'))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(leadDamageAll(r.events, 1)).toBe(0);
    expect(DEX.moves['population-bomb']!.flags).toContain('slicing');
    expect(DEX.moves['population-bomb']!.flags).not.toContain('ballistics');
    const s2 = battle('singles', fill(set('maushold-family-of-four', '', ['population-bomb', 'tackle', 'tackle', 'tackle'])), fill(set('chesnaught', 'bulletproof', statusy('chesnaught'))));
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(leadDamageAll(r2.events, 1)).toBeGreaterThan(0);
  });
});
