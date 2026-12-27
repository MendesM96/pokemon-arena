import { describe, it } from 'vitest';
import { DEX } from '../src/data';
import { MEGAS } from '../src/data/megas';
import { typeEffectiveness } from '../src/typechart';
import { M, active, battle, fill, firstDamaging, moveOf, mv, of, set, triggered, turn, withItem } from './abilityHelpers';
import { effectiveSpeed } from '../src/engine';

describe('dbg8', () => {
  it('pixilate', () => {
    console.log('hydreigon', DEX.species['hydreigon']?.types, typeEffectiveness('Fairy', DEX.species['hydreigon']!.types));
    const s = battle('singles', fill(set('pikachu', 'pixilate', ['swift', firstDamaging('pikachu'), firstDamaging('pikachu'), firstDamaging('pikachu')])), fill(set('hydreigon', 'run-away')));
    const r = turn(s, [M(0)], [M(0)]);
    console.log('pixilate events', JSON.stringify(of(r.events, 'damage')));
    console.log('quick attack type', DEX.moves[mv('pikachu', (m) => DEX.moves[m]!.type === 'Normal' && (DEX.moves[m]!.power ?? 0) > 0 && !DEX.moves[m]!.recoil)]!.name);
  });

  it('mold breaker triples', () => {
    for (const ability of ['mold-breaker', 'teravolt', 'turboblaze']) {
      const sps = Object.values(DEX.species).filter((x) => x.abilities.includes(ability));
      for (const sp of sps) {
        const big = sp.learnset.find((m) => (DEX.moves[m]!.power ?? 0) >= 90 && !DEX.moves[m]!.recoil && !DEX.moves[m]!.special && !DEX.moves[m]!.powerRule && !DEX.moves[m]!.multiHit);
        if (!big) continue;
        const targets = Object.values(DEX.species).filter((t) => t.abilities.includes('sturdy') && typeEffectiveness(DEX.moves[big]!.type, t.types) > 1 && t.baseStats.hp < 130);
        console.log(ability, sp.id, DEX.moves[big]!.name, '->', targets.map((t) => t.id).join(','));
      }
    }
  });

  it('cursed body', () => {
    const s = battle('singles', fill(set('tyranitar', 'sand-stream', ['crunch', firstDamaging('tyranitar'), firstDamaging('tyranitar'), firstDamaging('tyranitar')])), fill(set('gengar', 'cursed-body')));
    const r = turn(s, [M(0)], [M(0)], { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true });
    console.log('cb events', JSON.stringify(r.events));
  });

  it('poison touch', () => {
    const jab = moveOf('toxicroak', 'Poison');
    console.log('jab', jab, DEX.moves[jab]);
    const s = battle('singles', fill(set('toxicroak', 'poison-touch', [jab, firstDamaging('toxicroak'), firstDamaging('toxicroak'), firstDamaging('toxicroak')])), fill(set('snorlax', 'immunity')));
    const r = turn(s, [M(0)], [M(0)], { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true });
    console.log('pt events', JSON.stringify(r.events));
  });

  it('unburden', () => {
    const weak = mv('chansey', (m) => DEX.moves[m]!.category !== 'status' && (DEX.moves[m]!.power ?? 0) > 0 && !DEX.moves[m]!.recoil);
    console.log('weak', weak);
    const s = battle('singles', withItem(fill(set('hitmonlee', 'unburden')), 'sitrus-berry'), fill(set('chansey', 'immunity', [weak, weak, weak, weak])));
    const c = active(s, 0);
    c.hp = Math.floor(c.maxHp / 2);
    const r = turn(s, [M(0)], [M(0)]);
    console.log('ub events', JSON.stringify(r.events));
    console.log('item', r.state.sides[0].team[0]!.item, 'hp', r.state.sides[0].team[0]!.hp, 'of', r.state.sides[0].team[0]!.maxHp);
  });

  it('soul heart', () => {
    const s = battle('singles', fill(set('magearna', 'soul-heart', [firstDamaging('magearna'), firstDamaging('magearna'), firstDamaging('magearna'), firstDamaging('magearna')])), fill(set('shedinja', 'run-away', ['facade', 'facade', 'facade', 'facade'])));
    const r = turn(s, [M(0)], [M(0)]);
    console.log('sh events', JSON.stringify(r.events));
    console.log('megas galvanize', Object.entries(MEGAS).filter(([, m]) => m.ability === 'galvanize').map(([k]) => k));
    void effectiveSpeed;
    void triggered;
  });
});
