import { DEX } from '../../shared/src/data/index';
import { CUSTOM_ADDITIONS, CUSTOM_SPECIES } from '../../shared/src/data/custom';
import { ARCANA_ADDITIONS, ARCANA_SPECIES } from '../../shared/src/data/arcana';
import { WEATHER_ADDITIONS } from '../../shared/src/data/nightfog';

const cand: [string, string[]][] = [
  ['silkmarten', ['snare-line', 'live-wire', 'protect', 'u-turn']],
  ['doublade', ['king\'s-shield', 'shadow-sneak', 'iron-head', 'sacred-sword']],
  ['ambipom', ['handoff-kick', 'fake-out', 'u-turn', 'double-hit']],
  ['bronzong', ['afterchime', 'canyon-call', 'protect', 'earthquake']],
  ['volbeat', ['upbeat', 'tail-glow', 'bug-buzz', 'encore']],
  ['illumise', ['downbeat', 'harmony', 'encore', 'protect']],
  ['hitmontop', ['handoff-kick', 'fake-out', 'feint', 'close-combat']],
  ['umbreon', ['nightfall', 'foul-play', 'protect', 'wish']],
  ['honchkrow', ['nightfall', 'brave-bird', 'sucker-punch', 'drill-peck']],
  ['weavile', ['night-stalker', 'ice-shard', 'knock-off', 'triple-axel']],
  ['houndoom', ['moonless-sky', 'borrowed-flame', 'overdraft', 'protect']],
  ['sableye', ['moonless-sky', 'shadow-claw', 'knock-off', 'recover']],
  ['liepard', ['night-stalker', 'knock-off', 'sucker-punch', 'nasty-plot']],
  ['moltara', ['shell-burst', 'quiver-dance', 'moonblast', 'protect']],
  ['oathound', ['sworn-strike', 'close-combat', 'extreme-speed', 'protect']],
  ['parrotide', ['tag-wave', 'tailwind', 'hydro-pump', 'protect']],
  ['polteageist', ['kintsugi', 'stored-power', 'shadow-ball', 'shell-smash']],
  ['claydol', ['kintsugi', 'earthquake', 'psychic', 'ice-beam']],
  ['aron', ['iron-head', 'rock-slide', 'headbutt', 'protect']],
];
for (const [sp, moves] of cand) {
  const s = DEX.species[sp] ?? CUSTOM_SPECIES[sp] ?? ARCANA_SPECIES[sp];
  if (!s) { console.log(`${sp}: SPECIES MISSING`); continue; }
  const learn = new Set([...s.learnset, ...(CUSTOM_ADDITIONS[sp]?.moves ?? []), ...(ARCANA_ADDITIONS[sp]?.moves ?? []), ...(WEATHER_ADDITIONS[sp]?.moves ?? [])]);
  const ab = new Set([...s.abilities, ...(CUSTOM_ADDITIONS[sp]?.abilities ?? []), ...(ARCANA_ADDITIONS[sp]?.abilities ?? []), ...(WEATHER_ADDITIONS[sp]?.abilities ?? [])]);
  console.log(sp, '| abilities:', [...ab].join(','), '| missing:', moves.filter(m => !learn.has(m) && m !== 'kintsugi' && m !== 'nightfall' && m !== 'night-stalker').join(','));
}
