import { describe, it } from 'vitest';
import { DEX } from '../src/data';
import { M, active, battle, fill, firstPhysical, of, set, turn } from './abilityHelpers';

describe('dbg6', () => {
  it('cursed body', () => {
    const punch = firstPhysical('machamp');
    console.log('punch =', punch, DEX.moves[punch]!.name);
    const s = battle('singles', fill(set('machamp', 'no-guard', [punch, firstPhysical('machamp'), firstPhysical('machamp'), firstPhysical('machamp')])), fill(set('gengar', 'cursed-body')));
    console.log('gengar ability', active(s, 1).ability);
    const r = turn(s, [M(0)], [M(0)], { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true });
    console.log(JSON.stringify(of(r.events, 'ability')));
    console.log(JSON.stringify(of(r.events, 'damage')));
    console.log(JSON.stringify(r.events));
    console.log('machamp pp', JSON.stringify(active(r.state, 0).moves));
  });
});
