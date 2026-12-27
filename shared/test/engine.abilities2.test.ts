// Tests for the abilities that were implemented-in-name but dead in the engine until the audit fixes.
import { describe, expect, it } from 'vitest';
import { ABILITIES, DEX } from '../src/data';
import { calcDamage } from '../src/damage';
import { createBattle, effectiveSpeed } from '../src/engine';
import { typeEffectiveness } from '../src/typechart';
import {
  M, active, battle, boost, fill, firstDamaging, firstPhysical, moveDamage, moveOf, mv, of, plainMove,
  set, spWith, statusMove, triggered, turn, withItem,
} from './abilityHelpers';
import type { BattleEvent, Species, TeamSet, TypeName } from '../src/types';

/** Non-throwing move lookup for search predicates. */
const has = (id: string, pred: (mid: string) => boolean): boolean => DEX.species[id]!.learnset.some(pred);
const neutral = (ability: string, sp: Species): string => sp.abilities.find((a) => a !== ability) ?? 'keen-eye';
const lvl50 = (sp: Species) => {
  const calc = (b: number) => Math.floor(Math.floor((2 * b + 35) * 50 / 100) + 5);
  return { hp: Math.floor((2 * sp.baseStats.hp + 35) * 50 / 100) + 60, atk: calc(sp.baseStats.atk), def: calc(sp.baseStats.def), spa: calc(sp.baseStats.spa), spd: calc(sp.baseStats.spd), spe: calc(sp.baseStats.spe) };
};
/** calcDamage against a defender with an arbitrary ability (same attacker either way). */
const dmg = (atkAbility: string, defAbility: string, moveId: string, defenderTypes: TypeName[]): number => calcDamage({
  attacker: { level: 50, types: ['Normal'], stats: { hp: 100, atk: 150, def: 100, spa: 150, spd: 100, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: atkAbility },
  defender: { level: 50, types: defenderTypes, stats: { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 }, boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability: defAbility },
  move: DEX.moves[moveId]!, crit: false, roll: 100, spread: false, weather: null,
}).damage;

describe('damage modifiers (audit fixes)', () => {
  it('unaware ignores the attacker\'s offensive stat changes while defending', () => {
    const defenderTeam = fill(set(spWith('unaware').id, 'unaware'));
    const attackerMoves = [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')];
    const s = battle('singles', fill(set('machamp', 'no-guard', attackerMoves)), defenderTeam);
    const s2 = battle('singles', fill(set('machamp', 'no-guard', attackerMoves)), defenderTeam);
    active(s, 0).boosts.atk = 2;
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBe(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });

  it('unaware ignores the defender\'s defensive stat changes while attacking', () => {
    const defenderTeam = fill(set('snorlax', 'limber', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')]));
    const attacker = spWith('unaware');
    const moves = [firstPhysical(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)];
    const s = battle('singles', fill(set(attacker.id, 'unaware', moves)), defenderTeam);
    const s2 = battle('singles', fill(set(attacker.id, 'unaware', moves)), defenderTeam);
    active(s, 1).boosts.def = 2;
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBe(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });

  it('scrappy lets Normal and Fighting moves hit Ghosts', () => {
    const attacker = spWith('scrappy', (sp) => has(sp.id, (m) => DEX.moves[m]!.type === 'Normal' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const normal = mv(attacker.id, (m) => DEX.moves[m]!.type === 'Normal' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const s = battle('singles', fill(set(attacker.id, 'scrappy', [normal, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('gengar', 'levitate')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune')).toHaveLength(0);
    expect(moveDamage(r.events, 1)).toBeGreaterThan(0);
  });

  it.each([
    ['solid-rock', 'camerupt', 'surf'], ['filter', 'mr-mime', 'sludge-bomb'],
  ] as [string, string, string][])('%s makes super-effective moves deal 3/4 damage', (ability, species, moveId) => {
    expect(ABILITIES[ability]).toBeDefined();
    const sp = DEX.species[species]!;
    expect(typeEffectiveness(DEX.moves[moveId]!.type, sp.types)).toBeGreaterThan(1);
    const boosted = dmg('run-away', ability, moveId, sp.types);
    const plain = dmg('run-away', 'oblivious', moveId, sp.types);
    expect(plain).toBeGreaterThan(boosted);
    expect(boosted / plain).toBeGreaterThan(0.7);
    expect(boosted / plain).toBeLessThan(0.8);
  });

  it('the Solid Rock / Filter wiring reaches real battles', () => {
    const s = battle('singles', fill(set('blastoise', 'torrent', ['water-gun', firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('camerupt', 'solid-rock')));
    const s2 = battle('singles', fill(set('blastoise', 'torrent', ['water-gun', firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('camerupt', 'oblivious')));
    const a = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const b = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(a).toBeLessThan(b);
    expect(a).toBeGreaterThan(0); // the camerupt survives the 0.75x hit
  });

  it.each([
    ['iron-fist', 'fire-punch', 1.2], ['strong-jaw', 'ice-fang', 1.5], ['mega-launcher', 'dark-pulse', 1.5],
    ['sharpness', 'leaf-blade', 1.5], ['punk-rock', 'hyper-voice', 1.3],
  ] as [string, string, number][])('%s boosts its move family (%s) in real battles', (ability, moveId, factor) => {
    const attacker = spWith(ability, (sp) => has(sp.id, (m) => m === moveId))?.id ?? null;
    const user = attacker ?? Object.values(DEX.species).find((sp) => has(sp.id, (m) => m === moveId))!.id;
    const moves = [moveId, firstDamaging(user), firstDamaging(user), firstDamaging(user)];
    const withIt = battle('singles', fill(set(user, attacker ? ability : 'keen-eye', moves)), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    const s2 = battle('singles', fill(set(user, 'keen-eye', moves)), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    const a = moveDamage(turn(withIt, [M(0)], [M(0)]).events, 1);
    const b = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(a / b).toBeGreaterThan(factor - 0.1);
    expect(a / b).toBeLessThan(factor + 0.1);
  });

  it('punk rock halves incoming sound damage', () => {
    const sound = mv('toxtricity-amped', (m) => /(Voice|Sound|Chatter)/.test(DEX.moves[m]!.name) && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m));
    const s = battle('singles', fill(set('toxtricity-amped', 'punk-rock', [sound, firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped')])), fill(set('loudred', 'soundproof')));
    const s2 = battle('singles', fill(set('toxtricity-amped', 'punk-rock', [sound, firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped')])), fill(set('loudred', 'run-away')));
    // Soundproof already makes it immune, so compare Punk Rock against itself via a different target pairing
    const t = battle('singles', fill(set('toxtricity-amped', 'punk-rock', [sound, firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped')])), fill(set('snorlax', 'punk-rock')));
    const t2 = battle('singles', fill(set('toxtricity-amped', 'punk-rock', [sound, firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped')])), fill(set('snorlax', 'immunity')));
    expect(moveDamage(turn(t, [M(0)], [M(0)]).events, 1)).toBeLessThan(moveDamage(turn(t2, [M(0)], [M(0)]).events, 1));
    void s; void s2;
  });

  it.each([
    ['transistor', 'Electric', 'thunderbolt'], ['rocky-payload', 'Rock', 'stone-edge'], ['dragons-maw', 'Dragon', 'dragon-claw'], ['steely-spirit', 'Steel', 'iron-head'],
  ] as [string, string, string][])('%s boosts %s moves by 1.5x', (ability, type, moveId) => {
    const attacker = spWith(ability, (sp) => has(sp.id, (m) => m === moveId));
    const withIt = dmg(ability, 'run-away', moveId, ['Normal']);
    const without = dmg('keen-eye', 'run-away', moveId, ['Normal']);
    expect(typeEffectiveness(type as TypeName, ['Normal'])).toBe(1);
    expect(withIt / without).toBeGreaterThan(1.45);
    expect(withIt / without).toBeLessThan(1.55);
    void attacker;
  });

  /** A status move that keeps a creature busy without touching HP, protection or the field. */
  const busy = (id: string): string[] => {
    const m = DEX.species[id]!.learnset.find((x) => {
      const d = DEX.moves[x]!;
      return d.category === 'status' && !d.protect && !d.protectKind && !d.heal && !d.hazard && !d.weather && !d.field;
    })!;
    return [m, m, m, m];
  };

  /** The effectiveness of our move's damage event against the foe side. */
  const effOf = (ability: string, target: string): number => {
    const s = battle('singles', fill(set('pikachu', ability, ['swift', firstDamaging('pikachu'), firstDamaging('pikachu'), firstDamaging('pikachu')])), fill(set(target, 'run-away', busy(target))));
    const r = turn(s, [M(0)], [M(0)]);
    const ev = of(r.events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === 1);
    if (!ev) throw new Error('no swift damage event');
    return ev.effectiveness ?? 1;
  };

  it.each([
    ['refrigerate', 'Ice', 'dragonite'], ['aerilate', 'Flying', 'machamp'], ['galvanize', 'Electric', 'gyarados'],
  ] as [string, string, string][])('%s changes Normal moves into %s', (ability, toType, target) => {
    // Swift is a plain Normal move; the ability is assigned directly (aerilate/galvanize are mega-only).
    expect(effOf(ability, target)).toBe(typeEffectiveness(toType as TypeName, DEX.species[target]!.types));
    expect(effOf(ability, target)).toBeGreaterThan(1);
    expect(effOf('run-away', target)).toBe(1);
  });

  it('pixilate changes Normal moves into Fairy', () => {
    expect(effOf('pixilate', 'hydreigon')).toBe(typeEffectiveness('Fairy', DEX.species['hydreigon']!.types));
    expect(effOf('pixilate', 'hydreigon')).toBeGreaterThan(1);
    expect(effOf('run-away', 'hydreigon')).toBe(1);
  });

  it('the -ate power boost is 1.2x when STAB is kept', () => {
    // A Normal/Flying attacker keeps STAB either way, and Flying and Normal are both neutral on Snorlax.
    const attacker = Object.values(DEX.species).find((sp) => sp.types.includes('Flying') && sp.types.includes('Normal')
      && has(sp.id, (m) => DEX.moves[m]!.type === 'Normal' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
    const normalMove = mv(attacker.id, (m) => DEX.moves[m]!.type === 'Normal' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const mk = (ability: string): number => {
      const s = battle('singles', fill(set(attacker.id, ability, [normalMove, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('snorlax', 'run-away', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    const ratio = mk('aerilate') / mk('run-away');
    expect(ratio).toBeGreaterThan(1.15);
    expect(ratio).toBeLessThan(1.25);
  });

  it('normalize turns every move Normal-type (Shadow Ball hits Normal-types)', () => {
    const ghost = mv('delcatty', (m) => DEX.moves[m]!.type === 'Ghost' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const s = battle('singles', fill(set('delcatty', 'normalize', [ghost, firstDamaging('delcatty'), firstDamaging('delcatty'), firstDamaging('delcatty')])), fill(set('snorlax', 'limber')));
    const s2 = battle('singles', fill(set('delcatty', 'normalize', [ghost, firstDamaging('delcatty'), firstDamaging('delcatty'), firstDamaging('delcatty')])), fill(set('snorlax', 'limber')));
    active(s2, 0).ability = 'run-away';
    const r = turn(s, [M(0)], [M(0)]);
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(moveDamage(r.events, 1)).toBeGreaterThan(0); // Normalize: hits
    expect(of(r2.events, 'immune').some((e) => e.target.side === 1)).toBe(true); // Ghost: immune
  });

  it('mold breaker, teravolt and turboblaze ignore the defender\'s ability (Ground vs Levitate)', () => {
    for (const ability of ['mold-breaker', 'teravolt', 'turboblaze']) {
      const attacker = spWith(ability, (sp) => has(sp.id, (m) => DEX.moves[m]!.type === 'Ground' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
      const ground = mv(attacker.id, (m) => DEX.moves[m]!.type === 'Ground' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
      const moves = [ground, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)];
      const s = battle('singles', fill(set(attacker.id, ability, moves)), fill(set('gengar', 'levitate')));
      const s2 = battle('singles', fill(set(attacker.id, 'run-away', moves)), fill(set('gengar', 'levitate')));
      const r = turn(s, [M(0)], [M(0)]);
      const r2 = turn(s2, [M(0)], [M(0)]);
      expect(of(r2.events, 'immune').some((e) => e.target.side === 1)).toBe(true); // grounded ability ignored: the hit lands
      expect(of(r.events, 'immune')).toHaveLength(0);
      expect(moveDamage(r.events, 1)).toBeGreaterThan(0);
    }
  });
});

describe('hit-triggered abilities (audit fixes)', () => {
  it('cursed body disables the move that hit it (real semantics, not PP zeroing)', () => {
    const bite = mv('tyranitar', (m) => m === 'bite');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [bite, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('gengar', 'cursed-body', ['confide', 'confide', 'confide', 'confide'])));
    active(s, 0).stats.atk = 40; // weaken the bite so Gengar survives it
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'cursed-body')).toBe(true);
    // Real Cursed Body: the move is disabled for the next few turns, PP stays.
    const atk = active(r.state, 0);
    expect(atk.disableMoveId).toBe(bite);
    expect(atk.disableTurns).toBeGreaterThan(0);
    expect(atk.moves.find((m) => m.id === bite)!.pp).toBeGreaterThan(0);
  });

  it('pickpocket takes the attacker\'s item on a contact hit', () => {
    const crunch = mv('tyranitar', (m) => m === 'crunch');
    const s = battle('singles', withItem(fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), 'life-orb'), fill(set('sneasel', 'pickpocket')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'pickpocket')).toBe(true);
    expect(active(r.state, 1).item).toBe('life-orb');
    expect(active(r.state, 0).item).toBeNull();
  });

  it('magician takes the target\'s item after damaging it', () => {
    const attacker = spWith('magician', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const moves = [firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)];
    const defenderTeam = withItem(fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])), 'leftovers');
    const s = battle('singles', fill(set(attacker.id, 'magician', moves)), defenderTeam);
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'magician')).toBe(true);
    expect(active(r.state, 0).item).toBe('leftovers');
    expect(active(r.state, 1).item).toBeNull();
  });

  it('corrosion lets status moves poison Poison-types', () => {
    const poison = statusMove('salazzle', 'poison');
    const s = battle('singles', fill(set('salazzle', 'corrosion', [poison, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('muk', 'sticky-hold')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).status).toBe('poison');
  });

  it('synchronize passes poison back to the attacker', () => {
    // the attacker must not be Poison-type (Synchronize reflects onto it)
    const attacker = Object.values(DEX.species).find((sp) => !sp.types.includes('Poison')
      && has(sp.id, (m) => DEX.moves[m]!.category === 'status' && DEX.moves[m]!.status === 'poison'))!;
    const poison = statusMove(attacker.id, 'poison');
    const s = battle('singles', fill(set(attacker.id, 'inner-focus', [poison, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('alakazam', 'synchronize')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'synchronize')).toBe(true);
    expect(active(r.state, 0).status).toBe('poison');
    expect(active(r.state, 1).status).toBe('poison');
  });

  it('effect spore puts the attacker under a random status on a physical hit', () => {
    const crunch = mv('tyranitar', (m) => m === 'crunch');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('parasect', 'effect-spore')));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'effect-spore')).toBe(true);
    expect(active(r.state, 0).status).not.toBeNull();
  });

  it('poison touch poisons the target on a physical hit', () => {
    const jab = mv('toxicroak', (m) => m === 'poison-jab');
    const s = battle('singles', fill(set('toxicroak', 'poison-touch', [jab, firstDamaging('toxicroak'), firstDamaging('toxicroak'), firstDamaging('toxicroak')])), fill(set('snorlax', 'limber', ['confide', 'confide', 'confide', 'confide'])));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'poison-touch')).toBe(true);
    expect(active(r.state, 1).status).toBe('poison');
  });

  it('toxic chain poisons the attacker on a physical hit', () => {
    const crunch = mv('tyranitar', (m) => m === 'crunch');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('okidogi', 'toxic-chain')));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'toxic-chain')).toBe(true);
    expect(active(r.state, 0).status).toBe('poison');
  });

  it('cotton down lowers every other creature\'s Speed when hit', () => {
    const crunch = mv('tyranitar', (m) => m === 'crunch');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('eldegoss', 'cotton-down')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'cotton-down')).toBe(true);
    expect(active(r.state, 0).boosts.spe).toBe(-1);
  });

  it('innards out hurts the attacker for the HP the target had left', () => {
    const crunch = mv('tyranitar', (m) => m === 'crunch');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('pyukumuku', 'innards-out')));
    active(s, 1).hp = 50;
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).fainted).toBe(true);
    expect(active(r.state, 0).hp).toBe(active(s, 0).maxHp - 50);
  });

  it('mirror armor bounces stat drops back at the user', () => {
    const s = battle('singles', fill({ name: 'x', members: [
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
      { species: 'gyarados', moves: DEX.species['gyarados']!.learnset.slice(0, 4), item: 'choice-band', ability: 'intimidate' },
    ] }), fill(set('corviknight', 'mirror-armor')));
    const r = turn(s, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(triggered(r.events, 'mirror-armor')).toBe(true);
    expect(active(r.state, 0).boosts.atk).toBe(-1);
    expect(active(r.state, 1).boosts.atk).toBe(0);
  });

  it('comatose cannot be statused', () => {
    const poison = statusMove('salazzle', 'poison');
    const s = battle('singles', fill(set('salazzle', 'corrosion', [poison, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('komala', 'comatose')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('sweet veil cannot fall asleep', () => {
    const sleep = statusMove('hypno', 'sleep');
    const s = battle('singles', fill(set('hypno', 'inner-focus', [sleep, firstDamaging('hypno'), firstDamaging('hypno'), firstDamaging('hypno')])), fill(set('swirlix', 'sweet-veil')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('thermal exchange raises Attack from Fire hits and cannot be burned', () => {
    const fire = moveOf('charizard', 'Fire');
    const s = battle('singles', fill(set('charizard', 'blaze', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), fill(set('frigibax', 'thermal-exchange')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'thermal-exchange')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(1);
    const wisp = statusMove('salazzle', 'burn');
    const s2 = battle('singles', fill(set('salazzle', 'inner-focus', [wisp, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('frigibax', 'thermal-exchange')));
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(active(r2.state, 1).status).toBeNull();
  });

  it('steam engine raises Speed drastically from Fire hits', () => {
    // A Fire hit (0.25x on the Rock/Fire holder) instead of Water (4x would knock it out).
    const fire = moveOf('charizard', 'Fire');
    const s = battle('singles', fill(set('charizard', 'blaze', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), fill(set('coalossal', 'steam-engine')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'steam-engine')).toBe(true);
    expect(active(r.state, 1).boosts.spe).toBe(6);
  });

  it('color change adopts the type of the last damaging move', () => {
    const water = moveOf('blastoise', 'Water');
    const s = battle('singles', fill(set('blastoise', 'torrent', [water, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('kecleon', 'color-change')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'color-change')).toBe(true);
    expect(active(r.state, 1).types).toEqual(['Water']);
  });

  it('anger shell raises Attack and Speed and lowers Defense and Sp. Defense below half HP', () => {
    const jab = moveOf('toxicroak', 'Poison');
    const s = battle('singles', fill(set('toxicroak', 'poison-touch', [jab, firstDamaging('toxicroak'), firstDamaging('toxicroak'), firstDamaging('toxicroak')])), fill(set('klawf', 'anger-shell')));
    active(s, 1).hp = Math.floor(active(s, 1).maxHp / 2) + 5;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'anger-shell')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(1);
    expect(active(r.state, 1).boosts.spe).toBe(1);
    expect(active(r.state, 1).boosts.def).toBe(-1);
    expect(active(r.state, 1).boosts.spd).toBe(-1);
  });
});

describe('accuracy and crit abilities (audit fixes)', () => {
  it('no-guard makes every move by or against the holder never miss', () => {
    const lowAcc = mv('machamp', (m) => DEX.moves[m]!.category !== 'status' && typeof DEX.moves[m]!.accuracy === 'number' && (DEX.moves[m]!.accuracy as number) < 100 && plainMove(m) && !DEX.moves[m]!.recoil);
    expect(DEX.moves[lowAcc]!.accuracy).toBeLessThan(100);
    for (let seed = 1; seed <= 10; seed++) {
      const s = battle('singles', fill(set('machamp', 'no-guard', [lowAcc, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set('snorlax', 'immunity')), seed);
      const r = turn(s, [M(0)], [M(0)], { forceRoll: 100 });
      expect(of(r.events, 'miss')).toHaveLength(0);
    }
  });

  it('compound eyes gives 1.3x accuracy', () => {
    const lowAcc = statusMove('butterfree', 'sleep');
    expect(DEX.moves[lowAcc]!.accuracy).toBeLessThan(100);
    const landed = (ability: string) => {
      let n = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const s = battle('singles', fill(set('butterfree', ability, [lowAcc, firstDamaging('butterfree'), firstDamaging('butterfree'), firstDamaging('butterfree')])), fill(set('snorlax', 'immunity')), seed);
        const r = turn(s, [M(0)], [M(0)], { forceRoll: 100 });
        if (!of(r.events, 'miss').length) n++;
      }
      return n;
    };
    expect(landed('compound-eyes')).toBeGreaterThan(landed(neutral('compound-eyes', DEX.species['butterfree']!)));
  });

  it('super luck raises the critical-hit ratio', () => {
    const attacker = spWith('super-luck', (sp) => has(sp.id, (m) => DEX.moves[m]!.critStage !== undefined && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const highCrit = mv(attacker.id, (m) => DEX.moves[m]!.critStage !== undefined && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const crits = (ability: string) => {
      let n = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const s = battle('singles', fill(set(attacker.id, ability, [highCrit, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('snorlax', 'immunity')), seed);
        const r = turn(s, [M(0)], [M(0)], { forceRoll: 100 });
        if (of(r.events, 'damage').some((e) => e.t === 'damage' && e.source === 'move' && e.crit)) n++;
      }
      return n;
    };
    expect(crits('super-luck')).toBeGreaterThan(crits(neutral('super-luck', DEX.species[attacker.id]!)));
  });
});

describe('immunity families (audit fixes)', () => {
  it('bulletproof is immune to ball and bomb moves', () => {
    const bomb = mv('gengar', (m) => /(Ball|Bomb)/.test(DEX.moves[m]!.name) && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const s = battle('singles', fill(set('gengar', 'levitate', [bomb, firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])), fill(set('chesnaught', 'bulletproof')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'bulletproof')).toBe(true);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
  });

  it('soundproof is immune to sound-based moves', () => {
    const sound = mv('toxtricity-amped', (m) => /(Voice|Sound|Chatter)/.test(DEX.moves[m]!.name) && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const s = battle('singles', fill(set('toxtricity-amped', 'punk-rock', [sound, firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped'), firstDamaging('toxtricity-amped')])), fill(set('loudred', 'soundproof')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'soundproof')).toBe(true);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
  });

  it('overcoat blocks powder and spore moves and weather chip', () => {
    const powder = mv('butterfree', (m) => /(Powder|Spore)/.test(DEX.moves[m]!.name) && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set('butterfree', 'compound-eyes', [powder, firstDamaging('butterfree'), firstDamaging('butterfree'), firstDamaging('butterfree')])), fill(set('cloyster', 'overcoat')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'overcoat')).toBe(true);
    expect(active(r.state, 1).status).toBeNull();
    const s2 = battle('singles', fill(set('cloyster', 'overcoat')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    s2.weather = { type: 'duststorm', turns: 5 };
    const hp = active(s2, 0).hp;
    const r2 = turn(s2, [M(0)], [M(0)]);
    expect(active(r2.state, 0).hp).toBe(hp);
  });

  it('damp prevents Self-Destruct and Explosion', () => {
    const boom = mv('golem', (m) => ['explosion', 'self-destruct', 'misty-explosion'].includes(m));
    const s = battle('singles', fill(set('golem', 'rock-head', [boom, firstDamaging('golem'), firstDamaging('golem'), firstDamaging('golem')])), fill(set('parasect', 'damp')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).fainted).toBe(false);
    // the move was never used: its PP is untouched
    expect(active(r.state, 0).moves.find((m) => m.id === boom)!.pp).toBe(active(s, 0).moves.find((m) => m.id === boom)!.pp);
    expect(triggered(r.events, 'damp') || of(r.events, 'info').some((e) => e.msg.includes('Damp'))).toBe(true);
  });
});

describe('item and end-of-turn abilities (audit fixes)', () => {
  it('klutz disables the held item (Leftovers does not heal)', () => {
    const s = battle('singles', withItem(fill(set('lopunny', 'klutz')), 'leftovers'), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).hp = active(s, 0).maxHp - 10;
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).hp).toBe(active(r.state, 0).maxHp - 10);
  });

  it('unburden doubles Speed once the held item is used up', () => {
    // Chansey hits as weakly as possible so the holder always survives to eat its berry.
    const weak = firstDamaging('chansey');
    const s = battle('singles', withItem(fill(set('hitmonlee', 'unburden', ['endure', 'endure', 'endure', 'endure'])), 'sitrus-berry'), fill(set('chansey', 'immunity', [weak, weak, weak, weak])));
    const c = active(s, 0);
    const base = effectiveSpeed({ ...c, item: null, originalItem: '' }, DEX, null);
    c.hp = Math.floor(c.maxHp / 2);
    const r = turn(s, [M(0)], [M(0)]);
    expect(r.state.sides[0].team[0]!.item).toBeNull();
    expect(effectiveSpeed(r.state.sides[0].team[0]!, DEX, null)).toBe(Math.floor(base * 2));
  });

  it('harvest restores the eaten berry in a Heatwave', () => {
    const weak = firstDamaging('chansey');
    const s = battle('singles', withItem(fill(set('exeggutor', 'harvest', ['endure', 'endure', 'endure', 'endure'])), 'sitrus-berry'), fill(set('chansey', 'immunity', [weak, weak, weak, weak])));
    s.weather = { type: 'heatwave', turns: 5 };
    active(s, 0).hp = Math.floor(active(s, 0).maxHp / 2);
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'harvest')).toBe(true);
    expect(active(r.state, 0).item).toBe('sitrus-berry');
  });

  it('cheek pouch heals 1/3 max HP when eating a berry', () => {
    const weak = firstDamaging('chansey');
    const s = battle('singles', withItem(fill(set('diggersby', 'cheek-pouch', ['endure', 'endure', 'endure', 'endure'])), 'sitrus-berry'), fill(set('chansey', 'immunity', [weak, weak, weak, weak])));
    active(s, 0).hp = Math.floor(active(s, 0).maxHp / 2);
    const r = turn(s, [M(0)], [M(0)]);
    const heals = of(r.events, 'heal').filter((e) => e.target.side === 0).reduce((a, e) => a + e.amount, 0);
    expect(heals).toBeGreaterThan(Math.floor(active(s, 0).maxHp / 4)); // berry heal plus the 1/3 bonus
  });

  it('ripen doubles the berry effect', () => {
    const weak = firstDamaging('chansey');
    const heals = (ability: string) => {
      const s = battle('singles', withItem(fill(set('appletun', ability, ['endure', 'endure', 'endure', 'endure'])), 'sitrus-berry'), fill(set('chansey', 'immunity', [weak, weak, weak, weak])));
      active(s, 0).hp = Math.floor(active(s, 0).maxHp / 2) + 5;
      const r = turn(s, [M(0)], [M(0)]);
      return of(r.events, 'heal').filter((e) => e.target.side === 0).reduce((a, e) => a + e.amount, 0);
    };
    expect(heals('ripen')).toBe(heals(neutral('ripen', DEX.species['appletun']!)) * 2);
  });

  it('moody raises one stat by two and drops another by one each turn', () => {
    const s = battle('singles', fill(set('glalie', 'moody')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'moody')).toBe(true);
    const deltas = Object.entries(active(r.state, 0).boosts).filter(([, v]) => v !== 0);
    expect(deltas.some(([, v]) => v >= 2)).toBe(true);
    expect(deltas.some(([, v]) => v < 0)).toBe(true);
  });
});

describe('entry, KO and other triggers (audit fixes)', () => {
  it('costar copies the ally\'s stat stages on entry', () => {
    const t0: TeamSet = fill({ name: 'x', members: [
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
      { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: 'choice-band', ability: 'no-guard' },
      { species: 'flamigo', moves: DEX.species['flamigo']!.learnset.slice(0, 4), item: 'choice-specs', ability: 'costar' },
    ] });
    const t1: TeamSet = fill({ name: 'y', members: [
      { species: 'blastoise', moves: DEX.species['blastoise']!.learnset.slice(0, 4), item: 'leftovers', ability: 'torrent' },
      { species: 'gengar', moves: DEX.species['gengar']!.learnset.slice(0, 4), item: 'choice-band', ability: 'levitate' },
    ] });
    const s = battle('doubles', t0, t1);
    active(s, 0, 1).boosts.atk = 2;
    active(s, 0, 1).boosts.def = -1;
    const r = turn(s, [{ type: 'switch', to: 2 }, M(0)], [M(0), M(0)]);
    const star = r.state.sides[0].team[2]!;
    expect(triggered(r.events, 'costar')).toBe(true);
    expect(star.boosts.atk).toBe(2);
    expect(star.boosts.def).toBe(-1);
  });

  it('telepathy: the ally is not hit by spread moves', () => {
    const quake = mv('rhydon', (m) => DEX.moves[m]!.type === 'Ground' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const t0: TeamSet = fill({ name: 'x', members: [
      { species: 'rhydon', moves: [quake, firstDamaging('rhydon'), firstDamaging('rhydon'), firstDamaging('rhydon')], item: 'leftovers', ability: 'lightning-rod' },
      { species: 'gardevoir', moves: DEX.species['gardevoir']!.learnset.slice(0, 4), item: 'choice-band', ability: 'telepathy' },
    ] });
    const t1: TeamSet = fill({ name: 'y', members: [
      { species: 'blastoise', moves: DEX.species['blastoise']!.learnset.slice(0, 4), item: 'leftovers', ability: 'torrent' },
      { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: 'choice-band', ability: 'no-guard' },
    ] });
    const s = battle('doubles', t0, t1);
    const r = turn(s, [M(0, 0), M(0)], [M(0), M(0)]);
    expect(triggered(r.events, 'telepathy')).toBe(true);
    expect(active(r.state, 0, 1).hp).toBe(active(s, 0, 1).hp);
    expect(active(r.state, 1, 0).hp).toBeLessThan(active(s, 1, 0).hp);
  });

  it('soul-heart raises Sp. Attack and grim neigh raises Speed on each knockout', () => {
    for (const [ability, stat] of [['soul-heart', 'spa'], ['grim-neigh', 'spe']] as [string, 'spa' | 'spe'][]) {
      const attacker = spWith(ability, (sp) => has(sp.id, (m) => {
        const d = DEX.moves[m]!;
        return (d.power ?? 0) > 0 && plainMove(m) && !d.recoil && typeEffectiveness(d.type, ['Bug', 'Ghost']) >= 1;
      }));
      const killer = mv(attacker.id, (m) => {
        const d = DEX.moves[m]!;
        return (d.power ?? 0) > 0 && plainMove(m) && !d.recoil && typeEffectiveness(d.type, ['Bug', 'Ghost']) >= 1;
      });
      const s = battle('singles', fill(set(attacker.id, ability, [killer, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('shedinja', 'run-away', ['facade', 'facade', 'facade', 'facade'])));
      const r = turn(s, [M(0)], [M(0)]);
      expect(active(r.state, 1).fainted).toBe(true);
      expect(boost(r.events, 0, stat, 1)).toBe(true);
      expect(triggered(r.events, ability)).toBe(true);
    }
  });

  it('armor tail blocks priority moves', () => {
    const prio = mv('sneasel', (m) => DEX.moves[m]!.priority === 1 && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
    const s = battle('singles', fill(set('sneasel', 'inner-focus', [prio, firstDamaging('sneasel'), firstDamaging('sneasel'), firstDamaging('sneasel')])), fill(set('farigiraf', 'armor-tail')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'armor-tail')).toBe(true);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
  });
});
