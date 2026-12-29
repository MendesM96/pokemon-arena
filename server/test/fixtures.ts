import type { TeamSet } from '@arena/shared';

const m = (species: string, moves: string[], item: string) => ({ species, moves, item });

/** A team whose attacks are dominated by one type. */
export const FIRE_HEAVY: TeamSet = {
  name: 'Fire Heavy',
  members: [
    m('charizard', ['flamethrower', 'fire-blast', 'fire-spin', 'swords-dance'], 'charcoal'),
    m('arcanine', ['flamethrower', 'fire-blast', 'fire-fang', 'roar'], 'leftovers'),
    m('ninetales', ['flamethrower', 'fire-blast', 'fire-spin', 'will-o-wisp'], 'sitrus-berry'),
    m('rapidash', ['flare-blitz', 'fire-blast', 'fire-spin', 'agility'], 'focus-sash'),
    m('magmar', ['flamethrower', 'fire-punch', 'fire-blast', 'smokescreen'], 'life-orb'),
    m('flareon', ['flare-blitz', 'flamethrower', 'fire-fang', 'growl'], 'choice-band'),
  ],
};

/** The hand-built team of e2e/play.mjs. */
export const HAND_BUILT: TeamSet = {
  name: 'Hand Built',
  members: [
    m('charizard', ['flamethrower', 'fire-blast', 'earthquake', 'swords-dance'], 'charizardite-x'),
    m('blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance'], 'mystic-water'),
    m('venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day'], 'miracle-seed'),
    m('pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], 'magnet'),
    m('gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak'], 'spell-tag'),
    m('snorlax', ['body-slam', 'hyper-beam', 'rest', 'double-edge'], 'choice-band'),
  ],
};
