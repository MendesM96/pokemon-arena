import { describe, it } from 'vitest';
import { DEX } from '../src/data';
import { M, active, battle, fill, firstDamaging, firstPhysical, mv, of, set, statusMove, turn } from './abilityHelpers';

describe('dbg7', () => {
  it('corrosion', () => {
    const poison = statusMove('salazzle', 'poison');
    console.log('poison move', poison);
    const s = battle('singles', fill(set('salazzle', 'corrosion', [poison, firstDamaging('salazzle'), firstDamaging('salazzle'), firstDamaging('salazzle')])), fill(set('muk', 'sticky-hold')));
    console.log('muk', active(s, 1).species, active(s, 1).types, active(s, 1).ability);
    const r = turn(s, [M(0)], [M(0)]);
    console.log('events', JSON.stringify(r.events));
    console.log('muk status', active(r.state, 1).status);
  });
  it('pickpocket', () => {
    const punch = firstPhysical('machamp');
    const s = battle('singles', fill(set('machamp', 'no-guard', [punch, firstDamaging('machamp'), firstDamaging('machamp'), firstDamaging('machamp')])), fill(set('sneasel', 'pickpocket')));
    console.log('punch', punch);
    const r = turn(s, [M(0)], [M(0)]);
    console.log('events', JSON.stringify(r.events));
    console.log('items', active(r.state, 0).item, active(r.state, 1).item);
  });
});
