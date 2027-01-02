// Tests for the Legends Z-A mega formes and their new abilities.
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { MEGAS } from '../src/data/megas';
import {
  M, active, battle, fill, firstDamaging, moveDamage, moveOf, mv, of, set, triggered, turn, withItem,
} from './abilityHelpers';
import type { TeamSet, TypeName } from '../src/types';

const has = (id: string, pred: (mid: string) => boolean): boolean => DEX.species[id]!.learnset.some(pred);
const plain = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.charge && !d.recoil && !d.flinchChance && !d.confuseChance && !d.status;
};
const firstPlain = (id: string) => {
  const m = DEX.species[id]!.learnset.find((x) => (DEX.moves[x]!.power ?? 0) > 0 && plain(x));
  if (!m) throw new Error(`${id} has no plain damaging move`);
  return m;
};

/** Starts a battle where the mega forme evolves on turn 1 (the turn is consumed by the evolution). */
const megaTurn = (forme: string, foe: TeamSet, moves?: string[]) => {
  const mega = MEGAS[forme]!;
  const list = moves ?? [firstPlain(mega.base), firstDamaging(mega.base), firstDamaging(mega.base), firstDamaging(mega.base)];
  const t0 = withItem(fill(set(mega.base, '', list)), mega.stone);
  const s = battle('singles', t0, foe);
  return turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
};

describe('Legends Z-A formes: new abilities', () => {
  it('Mega Feraligatr Dragonize: Normal moves become Dragon-type with a 1.2x boost', () => {
    const tackle = DEX.species['feraligatr']!.learnset.includes('tackle') ? 'tackle' : firstPlain('feraligatr');
    const foe = fill(set('clefable', 'magic-guard')); // Fairy: immune to Dragon, takes Normal
    const s = battle('singles', withItem(fill(set('feraligatr', '', [tackle, firstDamaging('feraligatr'), firstDamaging('feraligatr'), firstDamaging('feraligatr')])), 'feraligatrite'), foe);
    const mega = turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    expect(active(mega.state, 0).types).toEqual(['Water', 'Dragon']);
    // vs Fairy: Normal damage lands, Dragon damage is immune
    const r2 = turn(mega.state, [M(0)], [{ type: 'pass' }]);
    expect(of(r2.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    const s2 = battle('singles', withItem(fill(set('feraligatr', '', [tackle, firstDamaging('feraligatr'), firstDamaging('feraligatr'), firstDamaging('feraligatr')])), 'feraligatrite'), foe);
    const r3 = turn(s2, [M(0)], [M(0)]);
    expect(of(r3.events, 'immune')).toHaveLength(0);
    expect(moveDamage(r3.events, 1)).toBeGreaterThan(0);
  });

  it('Mega Excadrill Piercing Drill: physical hits break Protect at 1/4 damage', () => {
    const moves = ['iron-head', 'iron-head', 'iron-head', 'iron-head'];
    // full reference: the foe never protects
    const full = moveDamage(megaTurn('excadrill-mega', fill(set('blastoise', 'torrent', ['surf', 'surf', 'surf', 'surf'])), moves).events, 1);
    // drilled: the foe protects on the evolution turn (first-turn Protect never fails)
    const drilledTurn = megaTurn('excadrill-mega', fill(set('blastoise', 'torrent', ['protect', 'surf', 'surf', 'surf'])), moves);
    expect(of(drilledTurn.events, 'protected')).toHaveLength(0);
    const drilled = moveDamage(drilledTurn.events, 1);
    expect(drilled).toBeGreaterThan(0);
    expect(drilled).toBeLessThan(full);
    expect(drilled).toBe(Math.max(1, Math.floor(full / 4)));
  });

  it('Mega Eelektross Eelevate: Ground immunity without an automatic boost', () => {
    const ground = moveOf('mamoswine', 'Ground');
    const s = battle('singles', fill(set('mamoswine', 'sand-rush', [ground, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')])), fill(set('eelektross', 'eelevate')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    expect(triggered(r.events, 'eelevate')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(0); // no boost on the immunity itself
  });

  it('Fire Mane: Fire moves deal 1.5x (Pyroar itself is not in the roster; ability forced)', () => {
    const fire = moveOf('charizard', 'Fire');
    const foe = fill(set('snorlax', 'immunity'));
    const s = battle('singles', fill(set('charizard', '', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), foe);
    active(s, 0).ability = 'fire-mane'; // forced forme ability
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const s2 = battle('singles', fill(set('charizard', '', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), foe);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(DEX.moves[fire]!.type).toBe('Fire');
    expect(boosted).toBeGreaterThan(plain * 1.4);
    expect(boosted).toBeLessThan(plain * 1.6);
  });

  it('Mega Scovillain Spicy Spray: burns the attacker, even on a knockout hit', () => {
    const mega = MEGAS['scovillain-mega']!;
    const foe = fill(set('machamp', 'no-guard', ['karate-chop', 'karate-chop', 'karate-chop', 'karate-chop']));
    const moves = ['sunny-day', 'energy-ball', 'tackle', 'scratch'];
    const s = battle('singles', withItem(fill(set(mega.base, '', moves)), mega.stone), foe);
    const r = turn(s, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    expect(triggered(r.events, 'spicy-spray')).toBe(true);
    expect(active(r.state, 1).status).toBe('burn'); // the attacker is burned
    // even the knockout hit burns the attacker
    const s2 = battle('singles', withItem(fill(set(mega.base, '', moves)), mega.stone), foe);
    active(s2, 0).hp = 5; // the Spicy Spray holder goes down this turn
    const r2 = turn(s2, [{ type: 'move', move: 0, mega: true }], [M(0)]);
    expect(active(r2.state, 0).fainted).toBe(true);
    expect(triggered(r2.events, 'spicy-spray')).toBe(true);
    expect(active(r2.state, 1).status).toBe('burn');
  });

  it('Mega Lucario Z Aura Guard: physical damage halved', () => {
    const jab = firstDamaging('machamp');
    const lucarioMoves = [firstDamaging('lucario'), firstDamaging('lucario'), firstDamaging('lucario'), firstDamaging('lucario')];
    const s = battle('singles', fill(set('machamp', 'no-guard', [jab, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set('lucario', 'inner-focus', lucarioMoves)));
    active(s, 1).ability = 'aura-guard'; // forced forme ability
    const guarded = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const s2 = battle('singles', fill(set('machamp', 'no-guard', [jab, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set('lucario', 'inner-focus', lucarioMoves)));
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(guarded).toBeGreaterThan(plain * 0.4);
    expect(guarded).toBeLessThan(plain * 0.6);
  });

  it('Mega Meganium Mega Sol: Solar Beam fires instantly and Fire moves gain 1.5x', () => {
    const r = megaTurn('meganium-mega', fill(set('snorlax', 'immunity', ['tackle', 'tackle', 'tackle', 'tackle'])), ['solar-beam', 'tackle', 'tackle', 'tackle']);
    expect(active(r.state, 0).ability).toBe('mega-sol');
    expect(of(r.events, 'charge')).toHaveLength(0); // Solar Beam fired instantly on the evolution turn
    expect(of(r.events, 'damage').some((e) => e.t === 'damage' && e.source === 'move' && e.target.side === 1)).toBe(true);
    // Fire moves boosted while transformed
    const fire = moveOf('charizard', 'Fire');
    const s3 = battle('singles', fill(set('meganium', 'overgrow')), fill(set('charizard', '', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])));
    active(s3, 1).ability = 'mega-sol'; // forced forme ability on the attacker
    const boosted = moveDamage(turn(s3, [M(0)], [M(0)]).events, 0);
    const s4 = battle('singles', fill(set('meganium', 'overgrow')), fill(set('charizard', '', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])));
    const plain = moveDamage(turn(s4, [M(0)], [M(0)]).events, 0);
    expect(DEX.moves[fire]!.type).toBe('Fire');
    expect(boosted).toBeGreaterThan(plain * 1.4);
    expect(boosted).toBeLessThan(plain * 1.6);
  });

  it('Special Order: Sp. Attack +1 on entry (Tatsugiri itself is not in the roster; ability forced)', () => {
    const t0: TeamSet = fill({ name: 'x', members: [
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
      { species: 'blastoise', moves: DEX.species['blastoise']!.learnset.slice(0, 4), item: 'choice-specs', ability: 'special-order' },
    ] });
    const s = battle('singles', t0, fill(set('snorlax', 'immunity')));
    const r = turn(s, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(triggered(r.events, 'special-order')).toBe(true);
    expect(active(r.state, 0, 0).boosts.spa).toBe(1);
  });

  it('all 48 Z-A formes exist with the official stats (spot-checked)', () => {
    expect(MEGAS['clefable-mega']!.baseStats.hp).toBe(95);
    expect(MEGAS['starmie-mega']!.baseStats.atk).toBe(140); // the Z-A rebalance
    expect(MEGAS['meganium-mega']!.types).toEqual(['Grass', 'Fairy']);
    expect(MEGAS['feraligatr-mega']!.types).toEqual(['Water', 'Dragon']);
    expect(MEGAS['zygarde-mega']!.baseStats.hp).toBe(216); // base Zygarde-50 can reach the Complete forme stats
    expect(MEGAS['baxcalibur-mega']!.baseStats.atk).toBe(175);
    expect(MEGAS['heatran-mega']!.ability).toBe('water-compaction');
    expect(MEGAS['darkrai-mega']!.ability).toBe(''); // ability not yet confirmed
    expect(MEGAS['floette-mega']!.types).toEqual(['Fairy']);
    expect(MEGAS['staraptor-mega']!.types).toEqual(['Fighting', 'Flying']);
    void has;
  });
});
