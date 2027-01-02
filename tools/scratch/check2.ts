import { DEX } from '../../shared/src/data/index';
for (const sp of ['doublade', 'aron', 'polteageist', 'volbeat', 'illumise', 'hitmontop', 'sableye', 'liepard', 'moltara', 'claydol']) {
  const s = DEX.species[sp];
  console.log(sp, '|', s.abilities.join(','), '|', s.learnset.join(' '));
}
