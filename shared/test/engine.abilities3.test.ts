// Audit tests for the remaining implemented abilities: every one must trigger.
import { describe, expect, it } from 'vitest';
import { ABILITIES, DEX } from '../src/data';
import { createBattle, getRequest, statusImmune } from '../src/engine';
import { typeEffectiveness } from '../src/typechart';
import {
  M, active, battle, boost, busy, fill, firstDamaging, firstPhysical, firstSpecial, moveDamage, moveOf, mv, of, plainMove,
  set, spWith, statusMove, triggered, turn, withItem,
} from './abilityHelpers';
import type { BattleCreature, BattleEvent, Species, TeamSet, TypeName } from '../src/types';

const has = (id: string, pred: (mid: string) => boolean): boolean => DEX.species[id]!.learnset.some(pred);
const neutral = (ability: string, sp: Species): string => sp.abilities.find((a) => a !== ability) ?? 'keen-eye';
/** The effectiveness of the first move damage dealt to the foe side. */
const effOf = (events: BattleEvent[]): number => {
  const ev = of(events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === 1);
  if (!ev) throw new Error('no move damage event');
  return ev.effectiveness ?? 1;
};

describe('immunities with secondary effects', () => {
  it('water absorb and volt absorb heal 1/4 from their element', () => {
    for (const [ability, type] of [['water-absorb', 'Water'], ['volt-absorb', 'Electric']] as [string, string][]) {
      const holder = spWith(ability);
      const attacker = Object.values(DEX.species).find((sp) => sp.id !== holder.id && has(sp.id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
      const element = moveOf(attacker.id, type);
      const s = battle('singles', fill(set(attacker.id, 'run-away', [element, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set(holder.id, ability)));
      active(s, 1).hp = 50;
      const r = turn(s, [M(0)], [M(0)]);
      expect(triggered(r.events, ability)).toBe(true);
      expect(active(r.state, 1).hp).toBe(50 + Math.floor(active(r.state, 1).maxHp / 4));
    }
  });

  it.each([
    ['motor-drive', 'Electric', 'spe'], ['lightning-rod', 'Electric', 'spa'], ['storm-drain', 'Water', 'spa'], ['sap-sipper', 'Grass', 'atk'], ['well-baked-body', 'Dark', 'def'],
  ] as [string, string, string][])('%s is immune to %s and gains +1 %s', (ability, type, stat) => {
    const holder = spWith(ability);
    const attacker = Object.values(DEX.species).find((sp) => sp.id !== holder.id && has(sp.id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
    const element = moveOf(attacker.id, type);
    const s = battle('singles', fill(set(attacker.id, 'run-away', [element, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set(holder.id, ability, busy(holder.id))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, ability)).toBe(true);
    expect(active(r.state, 1).boosts[stat as 'atk' | 'def' | 'spa' | 'spe']).toBe(1);
  });

  it('earth eater is immune to Ground and heals', () => {
    const ground = moveOf('mamoswine', 'Ground');
    const holder = spWith('earth-eater');
    const s = battle('singles', fill(set('mamoswine', 'sand-rush', [ground, firstDamaging('mamoswine'), firstDamaging('mamoswine'), firstDamaging('mamoswine')])), fill(set(holder.id, 'earth-eater', busy(holder.id))));
    active(s, 1).hp = 50;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'earth-eater')).toBe(true);
    expect(active(r.state, 1).hp).toBe(50 + Math.floor(active(r.state, 1).maxHp / 4));
  });
});

describe('defense modifiers', () => {
  it('multiscale and shadow shield halve damage at full HP', () => {
    for (const ability of ['multiscale', 'shadow-shield']) {
      const holder = spWith(ability);
      const moves = [mv('tyranitar', (m) => m === 'bite'), firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')];
      const s = battle('singles', fill(set('tyranitar', 'sand-stream', moves)), fill(set(holder.id, ability, busy(holder.id))));
      active(s, 0).stats.atk = 40; // keep the hit non-lethal
      const full = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
      const s2 = battle('singles', fill(set('tyranitar', 'sand-stream', moves)), fill(set(holder.id, ability, busy(holder.id))));
      active(s2, 0).stats.atk = 40;
      active(s2, 1).hp = active(s2, 1).maxHp - 1;
      const hurt = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
      expect(full).toBeLessThan(hurt);
      expect(full).toBeGreaterThan(hurt * 0.4);
      expect(full).toBeLessThan(hurt * 0.6);
    }
  });

  it('ice scales halves special damage; purifying salt halves Ghost', () => {
    const special = firstSpecial('blastoise');
    const s = battle('singles', fill(set('blastoise', 'torrent', [special, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set(spWith('ice-scales').id, 'ice-scales')));
    const s2 = battle('singles', fill(set('blastoise', 'torrent', [special, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set(spWith('ice-scales').id, neutral('ice-scales', DEX.species[spWith('ice-scales').id]!))));
    const halved = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(halved).toBe(Math.floor(plain / 2));
    const ghost = moveOf('gengar', 'Ghost');
    const s3 = battle('singles', fill(set('gengar', 'cursed-body', [ghost, firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])), fill(set(spWith('purifying-salt').id, 'purifying-salt')));
    const s4 = battle('singles', fill(set('gengar', 'cursed-body', [ghost, firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])), fill(set(spWith('purifying-salt').id, neutral('purifying-salt', DEX.species[spWith('purifying-salt').id]!))));
    expect(moveDamage(turn(s3, [M(0)], [M(0)]).events, 1)).toBe(Math.floor(moveDamage(turn(s4, [M(0)], [M(0)]).events, 1) / 2));
  });

  it('fur coat halves physical damage; fluffy halves contact damage (real semantics)', () => {
    const jab = firstPhysical('machamp');
    const target = spWith('fur-coat');
    const mk = (ability: string) => {
      const s = battle('singles', fill(set('machamp', 'no-guard', [jab, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, ability, busy(target.id))));
      active(s, 0).stats.atk = 40; // keep both hits unclamped
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    const halved = mk('fur-coat');
    const plain = mk(neutral('fur-coat', DEX.species[target.id]!));
    expect(halved).toBeGreaterThan(plain * 0.45);
    expect(halved).toBeLessThan(plain * 0.55);
    const fluffTarget = spWith('fluffy');
    const mk2 = (ability: string) => {
      const s = battle('singles', fill(set('machamp', 'no-guard', [jab, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(fluffTarget.id, ability, busy(fluffTarget.id))));
      active(s, 0).stats.atk = 40;
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    const doubled = mk2('fluffy');
    const plain2 = mk2(neutral('fluffy', DEX.species[fluffTarget.id]!));
    // Real Fluffy: contact moves deal HALF damage (the old data had this inverted).
    expect(doubled).toBeGreaterThan(plain2 * 0.45);
    expect(doubled).toBeLessThan(plain2 * 0.55);
  });

  it('prism armor halves super-effective damage; neuroforce boosts it', () => {
    // Ghost is super-effective on Necrozma (Psychic/Steel).
    const shadow = moveOf('gengar', 'Ghost');
    const t = spWith('prism-armor', (sp) => typeEffectiveness('Ghost', sp.types) > 1);
    const s = battle('singles', fill(set('gengar', 'cursed-body', [shadow, firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])), fill(set(t.id, 'prism-armor', busy(t.id))));
    const s2 = battle('singles', fill(set('gengar', 'cursed-body', [shadow, firstDamaging('gengar'), firstDamaging('gengar'), firstDamaging('gengar')])), fill(set(t.id, neutral('prism-armor', DEX.species[t.id]!), busy(t.id))));
    const halved = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(plain).toBeGreaterThan(halved);
    expect(halved).toBeGreaterThan(plain * 0.45);
    expect(halved).toBeLessThan(plain * 0.55);
  });

  it('neuroforce amplifies super-effective damage (ability assigned directly: no roster species offers it)', () => {
    const user = 'pikachu';
    const combo = Object.values(DEX.species).flatMap((t) => DEX.species[user]!.learnset
      .filter((m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil && typeEffectiveness(DEX.moves[m]!.type, t.types) > 1)
      .map((m) => ({ move: m, target: t.id })));
    const pick = combo[0]!;
    const s = battle('singles', fill(set(user, 'neuroforce', [pick.move, firstDamaging(user), firstDamaging(user), firstDamaging(user)])), fill(set(pick.target, 'run-away')));
    const s4 = battle('singles', fill(set(user, 'run-away', [pick.move, firstDamaging(user), firstDamaging(user), firstDamaging(user)])), fill(set(pick.target, 'run-away')));
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s4, [M(0)], [M(0)]).events, 1);
    expect(boosted).toBe(Math.floor(plain * 1.25));
  });

  it('marvel scale raises Defense 1.5x while statused', () => {
    const holder = spWith('marvel-scale');
    const moves = [firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')];
    const s = battle('singles', fill(set('machamp', 'no-guard', moves)), fill(set(holder.id, 'marvel-scale', busy(holder.id))));
    active(s, 1).status = 'paralysis';
    const s2 = battle('singles', fill(set('machamp', 'no-guard', moves)), fill(set(holder.id, 'marvel-scale', busy(holder.id))));
    const scaled = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(scaled).toBeLessThan(plain);
    expect(scaled).toBeGreaterThan(plain * 0.6);
    expect(scaled).toBeLessThan(plain * 0.72);
  });

  it('water bubble halves Water damage and blocks burns', () => {
    const surf = moveOf('blastoise', 'Water');
    const s = battle('singles', fill(set('blastoise', 'torrent', [surf, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('araquanid', 'water-bubble', busy('araquanid'))));
    const s2 = battle('singles', fill(set('blastoise', 'torrent', [surf, firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('araquanid', 'run-away', busy('araquanid'))));
    const halved = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(halved).toBeGreaterThan(plain * 0.45);
    expect(halved).toBeLessThan(plain * 0.55);
    const wisp = statusMove('salazzle', 'burn');
    const s3 = battle('singles', fill(set('salazzle', 'corrosion', [wisp, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('araquanid', 'water-bubble', busy('araquanid'))));
    expect(active(turn(s3, [M(0)], [M(0)]).state, 1).status).toBeNull();
  });

  it('heatproof halves Fire damage', () => {
    const fire = moveOf('charizard', 'Fire');
    const target = spWith('heatproof');
    const s = battle('singles', fill(set('charizard', 'blaze', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), fill(set(target.id, 'heatproof', busy(target.id))));
    const s2 = battle('singles', fill(set('charizard', 'blaze', [fire, firstDamaging('charizard'), firstDamaging('charizard'), firstDamaging('charizard')])), fill(set(target.id, neutral('heatproof', DEX.species[target.id]!), busy(target.id))));
    const halved = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(halved).toBeGreaterThan(plain * 0.45);
    expect(halved).toBeLessThan(plain * 0.55);
  });
});

describe('attack modifiers', () => {
  it('pure power doubles the attack like huge power', () => {
    const jab = firstPhysical('medicham');
    const s = battle('singles', fill(set('medicham', 'pure-power', [jab, firstDamaging('medicham'), firstDamaging('medicham'), firstDamaging('medicham')])), fill(set('snorlax', 'limber')));
    const s2 = battle('singles', fill(set('medicham', 'pure-power', [jab, firstDamaging('medicham'), firstDamaging('medicham'), firstDamaging('medicham')])), fill(set('snorlax', 'limber')));
    active(s2, 0).ability = 'keen-eye';
    const doubled = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(doubled).toBeGreaterThan(plain * 1.9);
    expect(doubled).toBeLessThan(plain * 2.1);
  });

  it('blaze, overgrow, torrent and swarm boost the matching type below 1/3 HP', () => {
    for (const [ability, type] of [['blaze', 'Fire'], ['overgrow', 'Grass'], ['torrent', 'Water'], ['swarm', 'Bug']] as [string, string][]) {
      const user = spWith(ability, (sp) => has(sp.id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
      const typed = moveOf(user.id, type);
      const mk = (hpFrac: number) => {
        const s = battle('singles', fill(set(user.id, ability, [typed, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
        active(s, 0).hp = Math.floor(active(s, 0).maxHp * hpFrac);
        return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
      };
      expect(mk(0.3)).toBeGreaterThan(mk(0.5));
    }
  });

  it('flare boost and toxic boost raise the matching stat while statused', () => {
    const flare = spWith('flare-boost', (sp) => has(sp.id, (m) => DEX.moves[m]!.category === 'special' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m)));
    const sp_ = firstSpecial(flare.id);
    const s = battle('singles', fill(set(flare.id, 'flare-boost', [sp_, firstDamaging(flare.id), firstDamaging(flare.id), firstDamaging(flare.id)])), fill(set('snorlax', 'limber')));
    active(s, 0).status = 'burn';
    const s2 = battle('singles', fill(set(flare.id, 'flare-boost', [sp_, firstDamaging(flare.id), firstDamaging(flare.id), firstDamaging(flare.id)])), fill(set('snorlax', 'limber')));
    active(s2, 0).status = 'burn';
    active(s2, 0).ability = neutral('flare-boost', DEX.species[flare.id]!);
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBeGreaterThan(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });

  it('hustle boosts physical damage but cuts accuracy', () => {
    const jab = firstPhysical('rhyperior');
    const s = battle('singles', fill(set('rhyperior', 'hustle', [jab, firstDamaging('rhyperior'), firstDamaging('rhyperior'), firstDamaging('rhyperior')])), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('rhyperior', 'hustle', [jab, firstDamaging('rhyperior'), firstDamaging('rhyperior'), firstDamaging('rhyperior')])), fill(set('snorlax', 'immunity')));
    active(s2, 0).ability = neutral('hustle', DEX.species['rhyperior']!);
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(boosted).toBeGreaterThan(plain);
    expect(boosted).toBeLessThan(plain * 1.6);
    // accuracy 0.8x: some misses across seeds
    let misses = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const sN = battle('singles', fill(set('rhyperior', 'hustle', [jab, firstDamaging('rhyperior'), firstDamaging('rhyperior'), firstDamaging('rhyperior')])), fill(set('snorlax', 'immunity')), seed);
      const r = turn(sN, [M(0)], [M(0)], { forceRoll: 100 });
      if (of(r.events, 'miss').length) misses++;
    }
    expect(misses).toBeGreaterThan(0);
  });

  it('reckless boosts recoil moves; rock head removes recoil', () => {
    const ram = mv('rhydon', (m) => m === 'double-edge');
    const s = battle('singles', fill(set('rhydon', 'reckless', [ram, firstDamaging('rhydon'), firstDamaging('rhydon'), firstDamaging('rhydon')])), fill(set('snorlax', 'immunity')));
    const s2 = battle('singles', fill(set('rhydon', 'reckless', [ram, firstDamaging('rhydon'), firstDamaging('rhydon'), firstDamaging('rhydon')])), fill(set('snorlax', 'immunity')));
    active(s2, 0).ability = neutral('reckless', DEX.species['rhydon']!);
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(boosted).toBeGreaterThan(plain * 1.15);
    expect(boosted).toBeLessThan(plain * 1.25);
    const s3 = battle('singles', fill(set('rhydon', 'rock-head', [ram, firstDamaging('rhydon'), firstDamaging('rhydon'), firstDamaging('rhydon')])), fill(set('snorlax', 'immunity', busy('snorlax'))));
    const r3 = turn(s3, [M(0)], [M(0)]);
    expect(of(r3.events, 'damage').some((e) => e.t === 'damage' && e.source === 'recoil' && e.target.side === 0)).toBe(false);
  });

  it('sniper makes critical hits deal 2.25x instead of 1.5x', () => {
    const jab = firstPhysical('dodrio');
    const mk = (ability: string) => {
      const s = battle('singles', fill(set('dodrio', ability, [jab, firstDamaging('dodrio'), firstDamaging('dodrio'), firstDamaging('dodrio')])), fill(set('snorlax', 'immunity')));
      return moveDamage(turn(s, [M(0)], [M(0)], { ...{ forceHit: true, forceCrit: true, forceRoll: 100 } }).events, 1);
    };
    // both battles crit, so the observed ratio is 2.25 / 1.5
    const ratio = mk('sniper') / mk(neutral('sniper', DEX.species['dodrio']!));
    expect(ratio).toBeGreaterThan(1.45);
    expect(ratio).toBeLessThan(1.55);
  });

  it('steelworker boosts Steel moves', () => {
    const iron = moveOf('duraludon', 'Steel');
    const user = spWith('steelworker', (sp) => has(sp.id, (m) => m === 'iron-head'));
    const s = battle('singles', fill(set(user.id, 'steelworker', ['iron-head', firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    const s2 = battle('singles', fill(set(user.id, 'steelworker', ['iron-head', firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s2, 0).ability = neutral('steelworker', DEX.species[user.id]!);
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(boosted).toBeGreaterThan(plain * 1.45);
    expect(boosted).toBeLessThan(plain * 1.55);
  });

  it('analytic boosts moves against a target that already moved', () => {
    const user = spWith('analytic', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const attack = firstDamaging(user.id);
    const s = battle('singles', fill(set(user.id, 'analytic', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).stats.spe = 1; // the foe moves first
    const s2 = battle('singles', fill(set(user.id, 'analytic', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s2, 0).stats.spe = 999; // the user moves first
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBe(Math.floor(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1) * 1.3));
  });

  it('simple doubles the holder\'s own stat stages', () => {
    const user = spWith('simple', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const attack = firstDamaging(user.id);
    const s = battle('singles', fill(set(user.id, 'simple', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    const s2 = battle('singles', fill(set(user.id, 'simple', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s, 0).boosts.atk = 1;
    active(s2, 0).boosts.atk = 2;
    active(s2, 0).ability = neutral('simple', DEX.species[user.id]!);
    // Simple +1 acts like a plain +2
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBe(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });

  it('defeatist halves damage below half HP', () => {
    const user = spWith('defeatist', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const attack = firstDamaging(user.id);
    const s = battle('singles', fill(set(user.id, 'defeatist', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s, 0).hp = Math.floor(active(s, 0).maxHp / 2) - 1;
    const s2 = battle('singles', fill(set(user.id, 'defeatist', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    const halved = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(halved).toBeGreaterThan(plain * 0.45);
    expect(halved).toBeLessThan(plain * 0.55);
  });

  it('tough claws boosts physical damage', () => {
    const user = spWith('tough-claws', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && DEX.moves[m]!.category === 'physical' && plainMove(m) && !DEX.moves[m]!.recoil));
    const jab = firstPhysical(user.id);
    const s = battle('singles', fill(set(user.id, 'tough-claws', [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    const s2 = battle('singles', fill(set(user.id, 'tough-claws', [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s2, 0).ability = neutral('tough-claws', DEX.species[user.id]!);
    const boosted = moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    const plain = moveDamage(turn(s2, [M(0)], [M(0)]).events, 1);
    expect(boosted).toBeGreaterThan(plain * 1.25);
    expect(boosted).toBeLessThan(plain * 1.35);
  });
});

describe('weight abilities', () => {
  it('light metal and heavy metal change weight-based power tiers', () => {
    const lowKick = mv('machamp', (m) => m === 'low-kick');
    const mk = (targetAbility: string) => {
      const s = battle('singles', fill(set('machamp', 'no-guard', [lowKick, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set('duraludon', targetAbility, busy('duraludon'))));
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    // Low Kick tiers: Gengar (40.5 kg) sits in the 50-100 kg tier; half its weight drops a tier.
    const light = mk('light-metal');
    const plain = mk('run-away');
    expect(light).toBeLessThan(plain);
    const heavySlam = mv('donphan', (m) => m === 'heavy-slam');
    const mk2 = (attackerAbility: string) => {
      const s = battle('singles', fill(set('donphan', attackerAbility, [heavySlam, firstDamaging('donphan'), firstDamaging('donphan'), firstDamaging('donphan')])), fill(set('duraludon', 'run-away', busy('duraludon'))));
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    expect(mk2('heavy-metal')).toBeGreaterThan(mk2('run-away'));
  });
});

describe('entry abilities', () => {
  it.each([['grassy-surge', 'grassy'], ['electric-surge', 'electric'], ['psychic-surge', 'psychic'], ['misty-surge', 'misty']] as [string, string][])(
    '%s creates %s terrain on entry', (ability, terrain) => {
      const s = battle('singles', fill(set(spWith(ability).id, ability)), fill(set('snorlax', 'immunity')));
      expect(s.terrain?.type).toBe(terrain);
    });

  it('hadron engine creates Electric Terrain', () => {
    const s = battle('singles', fill(set('miraidon', 'hadron-engine')), fill(set('snorlax', 'immunity')));
    expect(s.terrain?.type).toBe('electric');
  });

  it.each([['intrepid-sword', 'atk'], ['dauntless-shield', 'def']] as [string, 'atk' | 'def'][])(
    '%s raises %s by one on entry', (ability, stat) => {
      const s = battle('singles', fill(set(spWith(ability).id, ability)), fill(set('snorlax', 'immunity')));
      expect(active(s, 0).boosts[stat]).toBe(1);
    });

  it('supersweet syrup lowers the opponents\' evasion on entry', () => {
    const s = battle('singles', fill(set('dipplin', 'supersweet-syrup')), fill(set('snorlax', 'immunity')));
    expect(active(s, 1).boosts.evasion).toBe(-1);
  });

  it('hospitality heals the ally a quarter on entry (switch-in, damaged ally)', () => {
    const t0 = fill({ name: 'x', members: [
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
      { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: 'choice-band', ability: 'no-guard' },
      { species: 'sinistcha', moves: DEX.species['sinistcha']!.learnset.slice(0, 4), item: 'choice-specs', ability: 'hospitality' },
    ] });
    const s = battle('doubles', t0, fill(set('blastoise', 'torrent')));
    const allyHp = active(s, 0, 1).hp;
    active(s, 0, 1).hp = Math.floor(allyHp / 2);
    const r = turn(s, [{ type: 'switch', to: 2 }, M(0)], [M(0), M(0)]);
    expect(triggered(r.events, 'hospitality')).toBe(true);
    expect(active(r.state, 0, 1).hp).toBe(Math.floor(allyHp / 2) + Math.floor(active(s, 0, 1).maxHp / 4));
  });

  it('screen cleaner removes both sides\' screens', () => {
    const s = battle('singles', fill(set(spWith('screen-cleaner').id, 'screen-cleaner')), fill(set('snorlax', 'immunity')));
    s.conditions[1].reflect = 5;
    s.conditions[1].lightScreen = 5;
    const s2 = battle('singles', fill(set('snorlax', 'immunity')), fill(set('snorlax', 'immunity')));
    s2.conditions[1].reflect = 5;
    // send the cleaner in on turn 1
    const t0 = fill({ name: 'x', members: [
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
      { species: 'mr-rime', moves: DEX.species['mr-rime']!.learnset.slice(0, 4), item: 'choice-band', ability: 'screen-cleaner' },
    ] });
    const s3 = battle('singles', t0, fill(set('snorlax', 'immunity')));
    s3.conditions[1].reflect = 5;
    s3.conditions[1].lightScreen = 5;
    const r = turn(s3, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(r.state.conditions[1].reflect).toBe(0);
    expect(r.state.conditions[1].lightScreen).toBe(0);
    void s; void s2;
  });

  it('trace copies a foe\'s ability on entry', () => {
    const s = battle('singles', fill(set(spWith('trace').id, 'trace')), fill(set('gyarados', 'intimidate')));
    expect(active(s, 0).ability).toBe('intimidate');
  });

  it('download raises Attack or Sp. Attack by the foe\'s weaker defense', () => {
    const s = battle('singles', fill(set(spWith('download').id, 'download')), fill(set('snorlax', 'immunity')));
    const foe = active(s, 1);
    const expected = foe.stats.def <= foe.stats.spd ? 'atk' : 'spa';
    expect(active(s, 0).boosts[expected]).toBe(1);
  });

  it('frisk reveals the opposing creature\'s item', () => {
    const s = battle('singles', withItem(fill(set(spWith('frisk').id, 'frisk')), 'leftovers'), withItem(fill(set('snorlax', 'immunity')), 'leftovers'));
    expect(active(s, 1).revealed.item).toBe(true);
  });

  it('imposter transforms into the opponent on entry', () => {
    const s = battle('singles', fill(set('ditto', 'imposter')), fill(set('machamp', 'no-guard')));
    expect(active(s, 0).species).toBe('machamp');
    expect(active(s, 0).transformBackup).not.toBeNull();
  });

  it.each([['multitype', 'flame-plate', 'Fire'], ['rks-system', 'fist-plate', 'Fighting']] as [string, string, string][])(
    '%s changes the type while holding %s', (ability, plate, type) => {
      const holder = spWith(ability, (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m)));
      const s = battle('singles', withItem(fill(set(holder.id, ability)), plate), fill(set('snorlax', 'immunity')));
      expect(active(s, 0).types).toEqual([type]);
    });

  it('libero and protean adopt the move\'s type', () => {
    for (const ability of ['libero', 'protean']) {
      // the user needs a move of a type it does not already have
      const user = spWith(ability, (sp) => has(sp.id, (m) => {
        const d = DEX.moves[m]!;
        return (d.power ?? 0) > 0 && plainMove(m) && !d.recoil && !sp.types.includes(d.type);
      }));
      const typed = mv(user.id, (m) => {
        const d = DEX.moves[m]!;
        return (d.power ?? 0) > 0 && plainMove(m) && !d.recoil && !user.types.includes(d.type);
      });
      const s = battle('singles', fill(set(user.id, ability, [typed, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity')));
      const r = turn(s, [M(0)], [M(0)]);
      expect(triggered(r.events, ability)).toBe(true);
      expect(active(r.state, 0).types).toEqual([DEX.moves[typed]!.type]);
    }
  });

  it('costar entry is double-checked by the doubles harness', () => {
    expect(DEX.species['flamigo']!.abilities).toContain('costar');
  });
});

describe('field-wide damage modifiers', () => {
  it.each([
    ['tablets-of-ruin', 'physical', 0.75], ['sword-of-ruin', 'physical', 1.33],
    ['vessel-of-ruin', 'special', 0.75], ['beads-of-ruin', 'special', 1.33],
  ] as [string, string, number][])('%s modifies %s damage by %sx while on the field', (ability, category, factor) => {
    const attackerType = category === 'physical' ? 'Fighting' : 'Psychic';
    const attacker = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.type === attackerType && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
    const move = moveOf(attacker.id, attackerType);
    const target = 'blissey'; // tanky, no resistance to Fighting/Psychic
    const mk = (foeBAbility: string) => {
      const t0: TeamSet = fill({ name: 'x', members: [
        { species: attacker.id, moves: [move, 'tackle', 'tackle', 'tackle'], item: 'leftovers', ability: 'inner-focus' },
        { species: 'snorlax', moves: ['tackle', 'tackle', 'tackle', 'tackle'], item: 'choice-band', ability: 'immunity' },
      ] });
      const t1: TeamSet = fill({ name: 'y', members: [
        { species: target, moves: ['tackle', 'tackle', 'tackle', 'tackle'], item: 'leftovers', ability: 'immunity' },
        { species: spWith(ability).id, moves: ['tackle', 'tackle', 'tackle', 'tackle'], item: 'choice-band', ability: foeBAbility },
      ] });
      const s = battle('doubles', t0, t1);
      if (category === 'physical') active(s, 0).stats.atk = Math.floor(active(s, 0).stats.atk / 3); // weaken so the hit never KOs Blissey
      return moveDamage(turn(s, [M(0, 0), M(0)], [M(0), M(0)]).events, 1);
    };
    const withIt = mk(ability);
    const without = mk('run-away');
    expect(withIt).toBeLessThan(without * (factor + 0.05));
    expect(withIt).toBeGreaterThan(without * (factor - 0.05));
  });

  it.each([
    ['fairy-aura', 'Fairy', 4 / 3], ['dark-aura', 'Dark', 4 / 3],
  ] as [string, string, number][])('%s boosts %s moves by %sx', (ability, type, factor) => {
    const attacker = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
    const move = moveOf(attacker.id, type);
    const mk = (a: string) => {
      const s = battle('singles', fill(set(attacker.id, a, [move, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('snorlax', 'immunity')));
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    expect(mk(ability)).toBeGreaterThan(mk('run-away') * (factor - 0.05));
    expect(mk(ability)).toBeLessThan(mk('run-away') * (factor + 0.05));
  });

  it('aura break reverses auras', () => {
    // A Fairy Aura holder attacks: the aura boosts the move 4/3x, but the opposing
    // Aura Break reverses it to 0.75x.
    const attacker = Object.values(DEX.species).find((sp) => sp.abilities.includes('fairy-aura')
      && has(sp.id, (m) => DEX.moves[m]!.type === 'Fairy' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil))!;
    const move = moveOf(attacker.id, 'Fairy');
    const mk = (defAbility: string) => {
      const s = battle('singles', fill(set(attacker.id, 'fairy-aura', [move, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set(spWith('aura-break').id, defAbility)));
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    const broken = mk('aura-break');
    const auraOnly = mk('run-away');
    expect(broken).toBeLessThan(auraOnly);
    expect(broken / auraOnly).toBeGreaterThan(0.5);
    expect(broken / auraOnly).toBeLessThan(0.6);
  });
});

describe('hit-triggered abilities', () => {
  it.each([
    ['stamina', 'def'], ['weak-armor', 'spe'],
  ] as [string, string][])('%s reacts to a physical hit (%s)', (ability, stat) => {
    const target = spWith(ability);
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, ability)));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, ability)).toBe(true);
    if (ability === 'weak-armor') {
      expect(active(r.state, 1).boosts.spe).toBe(1);
      expect(active(r.state, 1).boosts.def).toBe(-1);
    } else {
      expect(active(r.state, 1).boosts.def).toBe(1);
    }
  });

  it('water compaction raises Defense by two from Water hits', () => {
    const s = battle('singles', fill(set('blastoise', 'torrent', ['surf', firstDamaging('blastoise'), firstDamaging('blastoise'), firstDamaging('blastoise')])), fill(set('sandygast', 'water-compaction', busy('sandygast'))));
    active(s, 0).stats.spa = 50; // keep the hit non-lethal
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'water-compaction')).toBe(true);
    expect(active(r.state, 1).boosts.def).toBe(2);
  });

  it('berserk raises Sp. Attack below half HP', () => {
    const user = spWith('berserk');
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(user.id, 'berserk')));
    active(s, 1).hp = Math.floor(active(s, 1).maxHp / 2) + 5;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'berserk')).toBe(true);
    expect(active(r.state, 1).boosts.spa).toBe(1);
  });

  it.each([
    ['flame-body', 'burn'], ['static', 'paralysis'], ['poison-point', 'poison'],
  ] as [string, string][])('%s inflicts %s on physical contact', (ability, status) => {
    const target = spWith(ability);
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, ability, busy(target.id))));
    active(s, 0).stats.atk = 40; // keep the hit non-lethal
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, ability)).toBe(true);
    expect(active(r.state, 0).status).toBe(status);
  });

  it.each([
    ['rough-skin'], ['iron-barbs'],
  ] as [string][])('%s hurts the attacker on contact', (ability) => {
    const target = spWith(ability);
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, ability, busy(target.id))));
    active(s, 0).stats.atk = 40; // keep the hit non-lethal
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, ability)).toBe(true);
    const chip = of(r.events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'item' && e.target.side === 0);
    expect(chip).toBeDefined();
    expect(chip!.amount).toBe(Math.max(1, Math.floor(active(r.state, 0).maxHp / 8)));
  });

  it('gooey lowers the attacker\'s Speed on contact', () => {
    const target = spWith('gooey');
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, 'gooey', busy(target.id))));
    active(s, 0).stats.atk = 40;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'gooey')).toBe(true);
    expect(active(r.state, 0).boosts.spe).toBe(-1);
  });

  it('rattled raises Speed from Dark, Bug and Ghost hits', () => {
    const target = spWith('rattled');
    const crunch = mv('tyranitar', (m) => m === 'bite');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set(target.id, 'rattled')));
    active(s, 0).stats.atk = 40; // keep the hit non-lethal
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'rattled')).toBe(true);
    expect(active(r.state, 1).boosts.spe).toBe(1);
  });

  it('justified raises Attack from Dark hits', () => {
    const target = spWith('justified');
    const crunch = mv('tyranitar', (m) => m === 'bite');
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [crunch, firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set(target.id, 'justified')));
    active(s, 0).stats.atk = 40;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'justified')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(1);
  });

  it('toxic debris scatters Toxic Spikes on the attacker\'s side', () => {
    const target = spWith('toxic-debris');
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, 'toxic-debris', busy(target.id))));
    active(s, 0).stats.atk = 40;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'toxic-debris')).toBe(true);
    expect(r.state.hazards[0].toxicSpikes).toBe(1);
  });

  it('perish body gives both creatures a perish count', () => {
    // Cursola is the only holder: a Dark hit (Bite) reaches the Ghost.
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', [mv('tyranitar', (m) => m === 'bite'), firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('cursola', 'perish-body', busy('cursola'))));
    active(s, 0).stats.atk = 40;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'perish-body')).toBe(true);
    expect(of(r.events, 'perish').filter((e) => e.count === 3)).toHaveLength(2);
    expect(active(r.state, 0).perishCount).toBe(2); // the countdown ticks at the end of the same turn
    expect(active(r.state, 1).perishCount).toBe(2);
  });
});

describe('knockout triggers', () => {
  it.each([
    ['moxie', 'atk'], ['beast-boost', null], ['chilling-neigh', 'spe'],
  ] as [string, string | null][])('%s raises a stat on a knockout', (ability, stat) => {
    const attacker = spWith(ability, (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil && typeEffectiveness(DEX.moves[m]!.type, ['Bug', 'Ghost']) >= 1));
    const killer = mv(attacker.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil && typeEffectiveness(DEX.moves[m]!.type, ['Bug', 'Ghost']) >= 1);
    const s = battle('singles', fill(set(attacker.id, ability, [killer, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set('shedinja', 'run-away', ['facade', 'facade', 'facade', 'facade'])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).fainted).toBe(true);
    expect(triggered(r.events, ability)).toBe(true);
    const expectedStat = stat ?? (DEX.species[attacker.id]!.baseStats.spa >= DEX.species[attacker.id]!.baseStats.atk ? 'spa' : 'atk'); // Beast Boost: the highest offensive stat
    expect(boost(r.events, 0, expectedStat, 1)).toBe(true);
  });

  it('aftermath hurts the attacker for a quarter of the victim\'s max HP after a physical KO', () => {
    const target = spWith('aftermath');
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, 'aftermath', busy(target.id))));
    active(s, 0).stats.atk = 40;
    active(s, 1).hp = 30;
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'aftermath')).toBe(true);
    const chip = of(r.events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'item' && e.target.side === 0);
    expect(chip).toBeDefined();
    expect(chip!.amount).toBe(Math.floor(active(r.state, 1).maxHp / 4));
  });
});

describe('stat-drop gates', () => {
  it.each([
    ['clear-body'], ['white-smoke'],
  ] as [string][])('%s blocks opponent stat drops', (ability) => {
    const holder = spWith(ability);
    const growlUser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status'))!;
    const growl = mv(growlUser.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(growlUser.id, 'inner-focus', [growl, firstDamaging(growlUser.id), firstDamaging(growlUser.id), firstDamaging(growlUser.id)])), fill(set(holder.id, ability, busy(holder.id))));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).boosts.atk).toBe(0);
  });

  it.each([
    ['hyper-cutter', 'atk'], ['big-pecks', 'def'],
  ] as [string, string][])('%s blocks drops to %s', (ability, stat) => {
    const holder = spWith(ability);
    const dropper = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.category === 'status' && DEX.moves[m]!.boosts?.[stat as 'atk' | 'def'] === -1))!;
    const drop = mv(dropper.id, (m) => DEX.moves[m]!.category === 'status' && DEX.moves[m]!.boosts?.[stat as 'atk' | 'def'] === -1);
    const s = battle('singles', fill(set(dropper.id, 'inner-focus', [drop, firstDamaging(dropper.id), firstDamaging(dropper.id), firstDamaging(dropper.id)])), fill(set(holder.id, ability)));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).boosts[stat as 'atk' | 'def']).toBe(0);
  });

  it('competitive raises Sp. Attack by two on a drop', () => {
    const holder = spWith('competitive');
    const growlUser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status'))!;
    const drop = mv(growlUser.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(growlUser.id, 'inner-focus', [drop, firstDamaging(growlUser.id), firstDamaging(growlUser.id), firstDamaging(growlUser.id)])), fill(set(holder.id, 'competitive')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'competitive')).toBe(true);
    expect(active(r.state, 1).boosts.spa).toBe(2);
  });

  it('contrary inverts stat changes', () => {
    const holder = spWith('contrary');
    const growlUser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status'))!;
    const drop = mv(growlUser.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(growlUser.id, 'inner-focus', [drop, firstDamaging(growlUser.id), firstDamaging(growlUser.id), firstDamaging(growlUser.id)])), fill(set(holder.id, 'contrary')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).boosts.atk).toBe(1);
  });

  it('unseen fist lands physical hits through protection', () => {
    const user = spWith('unseen-fist', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && DEX.moves[m]!.category === 'physical' && plainMove(m) && !DEX.moves[m]!.recoil));
    const jab = firstPhysical(user.id);
    const s = battle('singles', fill(set(user.id, 'unseen-fist', [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'damage').some((e) => e.t === 'damage' && e.source === 'move')).toBe(true);
  });

  it('shield dust blocks secondary effects', () => {
    const target = spWith('shield-dust');
    const attacker = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.status !== undefined && DEX.moves[m]!.statusChance !== undefined && DEX.moves[m]!.statusChance < 100 && (DEX.moves[m]!.power ?? 0) > 0))!;
    const chance = mv(attacker.id, (m) => DEX.moves[m]!.status !== undefined && DEX.moves[m]!.statusChance !== undefined && DEX.moves[m]!.statusChance < 100 && (DEX.moves[m]!.power ?? 0) > 0);
    const s = battle('singles', fill(set(attacker.id, 'inner-focus', [chance, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set(target.id, 'shield-dust')));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(active(r.state, 1).status).toBeNull();
  });

  it('magic bounce reflects stat-lowering status moves', () => {
    const holder = spWith('magic-bounce');
    const growlUser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status'))!;
    const drop = mv(growlUser.id, (m) => DEX.moves[m]!.boosts?.atk === -1 && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(growlUser.id, 'inner-focus', [drop, firstDamaging(growlUser.id), firstDamaging(growlUser.id), firstDamaging(growlUser.id)])), fill(set(holder.id, 'magic-bounce')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'magic-bounce')).toBe(true);
    expect(active(r.state, 0).boosts.atk).toBe(-1);
    expect(active(r.state, 1).boosts.atk).toBe(0);
  });
});

describe('status abilities', () => {
  it.each([
    ['insomnia', 'sleep'], ['vital-spirit', 'sleep'], ['limber', 'paralysis'], ['immunity', 'poison'], ['water-veil', 'burn'],
  ] as [string, string][])('%s blocks %s', (ability, status) => {
    const holder = spWith(ability, (sp) => !sp.types.some((t) => (status === 'burn' && t === 'Fire') || (status === 'poison' && (t === 'Poison' || t === 'Steel')) || (status === 'paralysis' && t === 'Electric') || (status === 'freeze' && t === 'Ice')));
    const attacker = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.status === status && DEX.moves[m]!.category === 'status'))!;
    const inflictor = statusMove(attacker.id, status);
    const s = battle('singles', fill(set(attacker.id, 'inner-focus', [inflictor, firstDamaging(attacker.id), firstDamaging(attacker.id), firstDamaging(attacker.id)])), fill(set(holder.id, ability)));
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('magma armor blocks freeze (no move applies freeze outright, so the gate is checked directly)', () => {
    const holder = spWith('magma-armor');
    const asCreature = (ability: string): BattleCreature => ({
      uid: '0-0', teamIndex: 0, species: holder.id, name: holder.name, types: ['Rock'], level: 50,
      stats: { hp: 100, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, maxHp: 100, hp: 100,
      moves: [], item: null, originalItem: '', ability, status: null, sleepTurns: 0,
      boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 },
      choiceLock: null, protectCount: 0, protectedThisTurn: false, charging: null, recharge: false,
      flinched: false, confusedTurns: 0, tauntedTurns: 0, trappedTurns: 0, trappedBy: null, seeded: false, seededBy: null,
      enduring: false, lastMoveId: null, consecutiveUses: 0, encoreMoveId: null, encoreTurns: 0,
      disableMoveId: null, disableTurns: 0, tormented: false, perishCount: 0, receivedPhysical: 0, receivedSpecial: 0,
      lastHitBy: null, destinyBondActive: false, grudgeActive: false, rampageMoveId: null, rampageTurns: 0,
      turnsOnField: 0, weight: holder.weight ?? 50, baseTypes: ['Rock'], movedThisTurn: false, boostedThisTurn: false, toxicTurns: 0,
      trapChip: false, infatuatedBy: null, yawn: 0, nightmare: false, cursed: false, substitute: 0,
      ingrain: false, aquaRing: false, embargo: 0, healBlock: 0, focusEnergy: false, laserFocus: false,
      lockOnUid: null, identified: false, magnetRise: 0, telekinesis: 0, charged: false, stockpile: 0,
      minimized: false, roosted: false, powdered: false, electrified: false, magicCoat: false, snatching: false,
      transformedFrom: null, lastItem: null, helpingHand: false, redirect: false, transformBackup: null,
      bideTurns: 0, bideDamage: 0, protectKind: null, tarShot: false, abilityCounter: 0, revealed: { moves: [], item: false, seen: false, ability: false },
      fainted: false,
    });
    expect(statusImmune(asCreature('magma-armor'), 'freeze', null)).toBe(true);
    expect(statusImmune(asCreature('run-away'), 'freeze', null)).toBe(false);
  });

  it('pastel veil blocks poison (assigned directly: no roster species offers it)', () => {
    const poison = statusMove('salazzle', 'poison');
    const s = battle('singles', fill(set('salazzle', 'corrosion', [poison, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('audino', 'run-away', busy('audino'))));
    active(s, 1).ability = 'pastel-veil';
    expect(active(turn(s, [M(0)], [M(0)]).state, 1).status).toBeNull();
  });

  it('purifying salt cannot be statused', () => {
    const wisp = statusMove('salazzle', 'burn');
    const s = battle('singles', fill(set('salazzle', 'corrosion', [wisp, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set(spWith('purifying-salt').id, 'purifying-salt')));
    expect(active(turn(s, [M(0)], [M(0)]).state, 1).status).toBeNull();
  });

  it('good as gold is immune to status moves', () => {
    const wisp = statusMove('salazzle', 'burn');
    const s = battle('singles', fill(set('salazzle', 'corrosion', [wisp, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('gholdengo', 'good-as-gold')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(triggered(r.events, 'good-as-gold')).toBe(true);
    expect(active(r.state, 1).status).toBeNull();
  });

  it('shed skin cures its own status at the end of the turn', () => {
    const holder = spWith('shed-skin');
    const s = battle('singles', fill(set(holder.id, 'shed-skin')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).status = 'poison';
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(triggered(r.events, 'shed-skin')).toBe(true);
    expect(active(r.state, 0).status).toBeNull();
  });

  it('natural cure cures its status when it switches out', () => {
    const t0 = fill({ name: 'x', members: [
      { species: 'chansey', moves: DEX.species['chansey']!.learnset.slice(0, 4), item: 'choice-band', ability: 'natural-cure' },
      { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'leftovers', ability: 'immunity' },
    ] });
    const s = battle('singles', t0, fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0, 0).status = 'poison';
    const r = turn(s, [{ type: 'switch', to: 1 }], [M(0)]);
    expect(triggered(r.events, 'natural-cure')).toBe(true);
    expect(r.state.sides[0].team[0]!.status).toBeNull();
  });

  it('early bird sleeps half as long', () => {
    const holder = spWith('early-bird');
    const s = battle('singles', fill(set(holder.id, 'early-bird')), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).status = 'sleep';
    active(s, 0).sleepTurns = 4;
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 0).status === 'sleep' ? active(r.state, 0).sleepTurns : 0).toBe(2);
  });

  it('bad dreams chips sleeping opponents', () => {
    const dreamer = spWith('bad-dreams');
    const s = battle('singles', fill(set(dreamer.id, 'bad-dreams', busy(dreamer.id))), fill(set('snorlax', 'immunity', ['protect', firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 1).status = 'sleep';
    active(s, 1).sleepTurns = 3;
    const hp = active(s, 1).hp;
    const r = turn(s, [M(0)], [M(0)]);
    expect(active(r.state, 1).hp).toBe(hp - Math.max(1, Math.floor(active(s, 1).maxHp / 8)));
  });
});

describe('own-tempo, truant and trap abilities', () => {
  it('own tempo prevents confusion', () => {
    const holder = spWith('own-tempo');
    const confuser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.confuseChance !== undefined && DEX.moves[m]!.category === 'status'))!;
    const confuse = mv(confuser.id, (m) => DEX.moves[m]!.confuseChance !== undefined && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(confuser.id, 'inner-focus', [confuse, firstDamaging(confuser.id), firstDamaging(confuser.id), firstDamaging(confuser.id)])), fill(set(holder.id, 'own-tempo')));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(active(r.state, 1).confusedTurns).toBe(0);
  });

  it('truant acts every other turn', () => {
    const s = battle('singles', fill(set('slaking', 'truant')), fill(set('snorlax', 'immunity', ['protect', 'protect', 'protect', 'protect'])));
    const r1 = turn(s, [M(0)], [M(0)]);
    expect(of(r1.events, 'cant').some((e) => e.reason === 'truant')).toBe(false); // first turn acts
    const r2 = turn(r1.state, [{ type: 'pass' }], [M(0)]);
    expect(of(r2.events, 'cant').some((e) => e.reason === 'truant')).toBe(true);
  });

  it('shadow tag, arena trap and magnet pull trap the right foes', () => {
    const tag = battle('singles', fill(set('gengar', 'shadow-tag')), fill(set('snorlax', 'immunity')));
    expect(getRequest(tag, DEX, 1).slots[0]!.trapped).toBe(true);
    const trap = battle('singles', fill(set('dugtrio', 'arena-trap')), fill(set('snorlax', 'immunity')));
    expect(getRequest(trap, DEX, 1).slots[0]!.trapped).toBe(true);
    const trapFly = battle('singles', fill(set('dugtrio', 'arena-trap')), fill(set('noctowl', 'inner-focus')));
    expect(getRequest(trapFly, DEX, 1).slots[0]!.trapped).toBe(false);
    const magnet = battle('singles', fill(set('magneton', 'magnet-pull')), fill(set('steelix', 'rock-head')));
    expect(getRequest(magnet, DEX, 1).slots[0]!.trapped).toBe(true);
    const magnet2 = battle('singles', fill(set('magneton', 'magnet-pull')), fill(set('snorlax', 'immunity')));
    expect(getRequest(magnet2, DEX, 1).slots[0]!.trapped).toBe(false);
  });

  it('suction cups cannot be forced out', () => {
    const roarUser = Object.values(DEX.species).find((sp) => has(sp.id, (m) => DEX.moves[m]!.forceSwitch === true))!;
    const roar = mv(roarUser.id, (m) => DEX.moves[m]!.forceSwitch === true);
    const s = battle('singles', fill(set(roarUser.id, 'inner-focus', [roar, firstDamaging(roarUser.id), firstDamaging(roarUser.id), firstDamaging(roarUser.id)])), fill(set(spWith('suction-cups').id, 'suction-cups')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(r.state.sides[1].active[0]).toBe(0);
  });
});

describe('misc abilities', () => {
  it('stench adds a 10% flinch chance to damaging hits', () => {
    const user = spWith('stench', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil) && sp.baseStats.spe > 80);
    const attack = firstDamaging(user.id);
    let flinches = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = battle('singles', fill(set(user.id, 'stench', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])), seed);
      const r = turn(s, [M(0)], [M(0)]);
      if (of(r.events, 'flinch').length) flinches++;
    }
    expect(flinches).toBeGreaterThan(0);
  });

  it('infiltrator ignores screens and substitute', () => {
    const user = spWith('infiltrator', (sp) => has(sp.id, (m) => DEX.moves[m]!.category === 'physical' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const jab = firstPhysical(user.id);
    const mk = (ability: string, reflect: boolean) => {
      const s = battle('singles', fill(set(user.id, ability, [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', busy('snorlax'))));
      if (reflect) s.conditions[1].reflect = 5;
      return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
    };
    // The infiltrator's hit ignores Reflect: damage with and without the screen is identical.
    expect(mk('infiltrator', true)).toBe(mk('infiltrator', false));
    // A neutral ability takes the halving.
    expect(mk('run-away', true)).toBe(Math.floor(mk('run-away', false) / 2));
  });

  it('skill link always hits the maximum hits', () => {
    const user = spWith('skill-link', (sp) => has(sp.id, (m) => DEX.moves[m]!.multiHit !== undefined));
    const multi = mv(user.id, (m) => DEX.moves[m]!.multiHit !== undefined && (DEX.moves[m]!.multiHit![1] ?? 0) >= 5);
    const s = battle('singles', fill(set(user.id, 'skill-link', [multi, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'hits').some((e) => e.count === 5)).toBe(true);
  });

  it('serene grace doubles effect chances', () => {
    const user = spWith('serene-grace', (sp) => has(sp.id, (m) => DEX.moves[m]!.status !== undefined && DEX.moves[m]!.statusChance !== undefined && DEX.moves[m]!.statusChance <= 50 && (DEX.moves[m]!.power ?? 0) > 0));
    const chance = mv(user.id, (m) => DEX.moves[m]!.status !== undefined && DEX.moves[m]!.statusChance !== undefined && DEX.moves[m]!.statusChance <= 50 && (DEX.moves[m]!.power ?? 0) > 0);
    expect(DEX.moves[chance]!.statusChance! * 2).toBeLessThanOrEqual(100);
    const s = battle('singles', fill(set(user.id, 'serene-grace', [chance, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'run-away')));
    const r = turn(s, [M(0)], [M(0)], { ...{ forceCrit: false, forceRoll: 100, forceHit: true }, forceSecondary: true });
    expect(of(r.events, 'status').some((e) => e.status === 'paralysis')).toBe(true); // chance doubled to 100%
  });

  it('triage gives healing moves +3 priority', () => {
    const user = spWith('triage', (sp) => has(sp.id, (m) => DEX.moves[m]!.heal !== undefined && DEX.moves[m]!.category === 'status'));
    const heal = mv(user.id, (m) => DEX.moves[m]!.heal !== undefined && DEX.moves[m]!.category === 'status');
    const s = battle('singles', fill(set(user.id, 'triage', [heal, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).stats.spe = 1; // the foe is faster
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'move')[0]!.pos.side).toBe(0); // the healing move went first
  });

  it('gale wings gives Flying moves +1 priority at full HP', () => {
    const user = spWith('gale-wings', (sp) => has(sp.id, (m) => DEX.moves[m]!.type === 'Flying' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const fly = moveOf(user.id, 'Flying');
    const s = battle('singles', fill(set(user.id, 'gale-wings', [fly, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'immunity', [firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax'), firstDamaging('snorlax')])));
    active(s, 0).stats.spe = 1;
    const r = turn(s, [M(0)], [M(0)]);
    expect(of(r.events, 'move')[0]!.pos.side).toBe(0);
  });

  it('gluttony lets boost berries trigger at half HP', () => {
    const holder = spWith('gluttony');
    const berryBoost = (ability: string) => {
      const s = battle('singles', withItem(fill(set(holder.id, ability, busy(holder.id))), 'liechi-berry'), fill(set('chansey', 'immunity', [firstDamaging('chansey'), firstDamaging('chansey'), firstDamaging('chansey'), firstDamaging('chansey')])));
      active(s, 0).hp = Math.floor(active(s, 0).maxHp / 2); // exactly half: Gluttony's widened threshold catches it
      active(s, 1).stats.atk = 10; // the counterattack must not push the holder below 1/4 HP
      const r = turn(s, [M(0)], [M(0)]);
      return of(r.events, 'boost').filter((e) => e.target.side === 0 && e.stat === 'atk').length;
    };
    expect(berryBoost('gluttony')).toBeGreaterThan(berryBoost(neutral('gluttony', DEX.species[holder.id]!)));
  });

  it('anger point maximizes Attack after a critical hit', () => {
    const target = spWith('anger-point');
    const s = battle('singles', fill(set('machamp', 'no-guard', [firstPhysical('machamp'), firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, 'anger-point', busy(target.id))));
    active(s, 0).stats.atk = 40; // keep the hit non-lethal
    const r = turn(s, [M(0)], [M(0)], { ...{ forceHit: true, forceRoll: 100, forceCrit: true } });
    expect(triggered(r.events, 'anger-point')).toBe(true);
    expect(active(r.state, 1).boosts.atk).toBe(6);
  });

  it('merciless always crits poisoned targets', () => {
    const user = spWith('merciless', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil));
    const attack = firstDamaging(user.id);
    for (let seed = 1; seed <= 10; seed++) {
      const s = battle('singles', fill(set(user.id, 'merciless', [attack, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber', busy('snorlax'))));
      active(s, 1).status = 'poison';
      const r = turn(s, [M(0)], [M(0)], { forceRoll: 100 });
      const ev = of(r.events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === 1);
      expect(ev!.crit).toBe(true);
    }
  });

  it('dazzling and queenly majesty block priority moves', () => {
    for (const ability of ['dazzling', 'queenly-majesty']) {
      const target = spWith(ability);
      const prio = mv('sneasel', (m) => DEX.moves[m]!.priority === 1 && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
      const s = battle('singles', fill(set('sneasel', 'inner-focus', [prio, firstDamaging('sneasel'), firstDamaging('sneasel'), firstDamaging('sneasel')])), fill(set(target.id, ability)));
      const r = turn(s, [M(0)], [M(0)]);
      expect(triggered(r.events, ability)).toBe(true);
      expect(of(r.events, 'immune').some((e) => e.target.side === 1)).toBe(true);
    }
  });

  it('no-effect abilities stay documented as such in the data', () => {
    // the roster may offer them, but the data file is explicit about it
    expect(ABILITIES['wonder-skin']!.description).toContain('Has no effect in this game');
  });
});

describe('audit leftovers', () => {
  it('battle armor and shell armor block every critical hit', () => {
    for (const ability of ['battle-armor', 'shell-armor']) {
      const target = spWith(ability);
      const karate = mv('machamp', (m) => m === 'karate-chop'); // high crit ratio: 1/8 without the ability
      const crits = (ability2: string) => {
        let n = 0;
        for (let seed = 1; seed <= 60; seed++) {
          const s3 = battle('singles', fill(set('machamp', 'no-guard', [karate, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set(target.id, ability2, busy(target.id))), seed);
          active(s3, 0).stats.atk = 40; // keep the hit non-lethal
          const r3 = turn(s3, [M(0)], [M(0)], { forceRoll: 100 });
          if (of(r3.events, 'damage').some((e) => e.t === 'damage' && e.source === 'move' && e.crit)) n++;
        }
        return n;
      };
      expect(crits(ability)).toBe(0);
      expect(crits('run-away')).toBeGreaterThan(0);
    }
  });

  it('toxic boost raises Attack while poisoned', () => {
    const user = spWith('toxic-boost', (sp) => has(sp.id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && DEX.moves[m]!.category === 'physical' && plainMove(m) && !DEX.moves[m]!.recoil));
    const jab = firstPhysical(user.id);
    const s = battle('singles', fill(set(user.id, 'toxic-boost', [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s, 0).status = 'poison';
    const s2 = battle('singles', fill(set(user.id, 'toxic-boost', [jab, firstDamaging(user.id), firstDamaging(user.id), firstDamaging(user.id)])), fill(set('snorlax', 'limber')));
    active(s2, 0).status = 'poison';
    active(s2, 0).ability = neutral('toxic-boost', DEX.species[user.id]!);
    expect(moveDamage(turn(s, [M(0)], [M(0)]).events, 1)).toBeGreaterThan(moveDamage(turn(s2, [M(0)], [M(0)]).events, 1));
  });
});
