// Offline challenge gauntlets ("Elite Four runs"): ladders of consecutive battles against fixed
// trainer teams. The player picks a challenge and a difficulty; the server plays each opponent
// through the normal battle engine with a seeded Bot.
//
// Roster sourcing: the canon rosters follow Pokémon FireRed & LeafGreen (Gen 3 remakes) —
// Elite Four + Champion per Bulbapedia/Dittobase FRLG pages, Gym Leaders per the FRLG game data
// (pokemondb.net / serebii.net FRLG gym pages). The arena's teams hold exactly 6 creatures while
// several canon rosters hold 5 (or repeat a species); those rosters keep their canon members in
// canon order and are padded with flavor-fitting species from the Kanto dex. Every padded slot is
// documented in the opponent's `note`, and `canon` lists the indices that are part of the canon
// roster so tests can verify the canon core.
import { validateTeam } from '../validate';
import { NO_RULES } from './rarity';
import type { BotLevel } from '../bot';
import { DEX } from './index';
import type { TeamMemberSet, TeamSet } from '../types';

export interface ChallengeOpponent {
  /** Trainer name shown on the ladder and as the opponent username in battle. */
  name: string;
  /** Flavor title shown under the name. */
  title: string;
  /** Local trainer portrait shown next to the name before the fight (teams stay hidden — surprise).
   *  A URL like '/assets/trainers/<id>.png' (see tools/fetch-trainers.ts); display-only. */
  image?: string;
  /** The final, strongest member of the ladder. */
  champion?: boolean;
  /** Which Bot drives this opponent (today: members and champions all play 'hard' bots). */
  botLevel: BotLevel;
  team: TeamSet;
  /** Member indices (0-based) that belong to the canon FRLG roster, in canon order. */
  canon: number[];
  /** Why the team is not byte-for-byte the canon roster (pads / substitutions). */
  note?: string;
}

export interface Challenge {
  id: string;
  name: string;
  /** One-line description shown on the lobby card. */
  blurb: string;
  opponents: ChallengeOpponent[];
}

const member = (
  species: string,
  moves: string[],
  item: string,
  ability: string,
  nature?: string,
): TeamMemberSet => ({ species, moves, item, ability, nature });

// ---------------------------------------------------------------------------
// Challenge 1: Kanto Elite Four (canon FRLG rosters).

const lorelei: ChallengeOpponent = {
  name: 'Lorelei',
  title: 'Ice-virtuoso of the Elite Four',
  image: '/assets/trainers/lorelei.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'FRLG roster (Dewgong, Cloyster, Slowbro, Jynx, Lapras) padded with Articuno — the Kanto dex\'s remaining Ice type — to fill the arena\'s 6-slot teams.',
  team: {
    name: 'Elite Four Lorelei',
    members: [
      member('dewgong', ['surf', 'ice-beam', 'safeguard', 'hail'], 'mystic-water', 'thick-fat', 'modest'),
      member('cloyster', ['hail', 'dive', 'protect', 'spikes'], 'leftovers', 'skill-link', 'relaxed'),
      member('slowbro', ['surf', 'amnesia', 'yawn', 'ice-beam'], 'sitrus-berry', 'regenerator', 'bold'),
      member('jynx', ['lovely-kiss', 'ice-punch', 'double-slap', 'attract'], 'focus-sash', 'dry-skin', 'naive'),
      member('lapras', ['confuse-ray', 'body-slam', 'ice-beam', 'surf'], 'never-melt-ice', 'shell-armor', 'modest'),
      member('articuno', ['blizzard', 'ice-beam', 'agility', 'reflect'], 'shell-bell', 'pressure', 'timid'),
    ],
  },
};

const bruno: ChallengeOpponent = {
  name: 'Bruno',
  title: 'Rock-solid master of Fighting',
  image: '/assets/trainers/bruno.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 5],
  note: 'FRLG roster (Onix, Hitmonchan, Hitmonlee, second Onix, Machamp): the repeated Onix became a Golem and a Poliwrath rounds the team out (both Fighting/Rock flavor).',
  team: {
    name: 'Elite Four Bruno',
    members: [
      member('onix', ['earthquake', 'iron-tail', 'roar', 'rock-tomb'], 'hard-stone', 'sturdy', 'impish'),
      member('hitmonchan', ['mach-punch', 'rock-tomb', 'counter', 'sky-uppercut'], 'black-belt', 'iron-fist', 'jolly'),
      member('hitmonlee', ['brick-break', 'facade', 'mega-kick', 'foresight'], 'expert-belt', 'reckless', 'adamant'),
      member('golem', ['earthquake', 'rock-slide', 'double-edge', 'explosion'], 'sitrus-berry', 'rock-head', 'adamant'),
      member('poliwrath', ['surf', 'dynamic-punch', 'mind-reader', 'hypnosis'], 'mystic-water', 'swift-swim', 'adamant'),
      member('machamp', ['bulk-up', 'cross-chop', 'earthquake', 'rock-slide'], 'choice-band', 'no-guard', 'adamant'),
    ],
  },
};

const agatha: ChallengeOpponent = {
  name: 'Agatha',
  title: 'Elder of ghosts and poison',
  image: '/assets/trainers/agatha.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'FRLG roster (Gengar, Golbat, Haunter, Arbok, second Gengar): the repeated Gengar was replaced with Weezing and Muk, Agatha\'s poison theme.',
  team: {
    name: 'Elite Four Agatha',
    members: [
      member('gengar', ['confuse-ray', 'double-team', 'shadow-punch', 'toxic'], 'spell-tag', 'levitate', 'timid'),
      member('golbat', ['confuse-ray', 'air-cutter', 'bite', 'poison-fang'], 'scope-lens', 'infiltrator', 'jolly'),
      member('haunter', ['curse', 'dream-eater', 'hypnosis', 'mean-look'], 'lum-berry', 'levitate', 'timid'),
      member('arbok', ['sludge-bomb', 'screech', 'iron-tail', 'bite'], 'poison-barb', 'intimidate', 'adamant'),
      member('weezing', ['sludge', 'smokescreen', 'toxic', 'explosion'], 'sitrus-berry', 'levitate', 'impish'),
      member('muk', ['minimize', 'sludge', 'acid-armor', 'toxic'], 'black-sludge', 'sticky-hold', 'careful'),
    ],
  },
};

const lance: ChallengeOpponent = {
  name: 'Lance',
  title: 'The Dragon Tamer',
  image: '/assets/trainers/lance.png',
  botLevel: 'hard',
  canon: [0, 1, 3, 5],
  note: 'FRLG roster (Gyarados, two Dragonair, Aerodactyl, Dragonite): the repeated Dragonair was replaced with a Charizard (Lance\'s own Gen-2 team) and a Fearow.',
  team: {
    name: 'Elite Four Lance',
    members: [
      member('gyarados', ['twister', 'hydro-pump', 'dragon-rage', 'bite'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('dragonair', ['outrage', 'hyper-beam', 'dragon-rage', 'safeguard'], 'shell-bell', 'marvel-scale', 'adamant'),
      member('charizard', ['flamethrower', 'dragon-claw', 'wing-attack', 'fire-spin'], 'charcoal', 'blaze', 'naive'),
      member('aerodactyl', ['wing-attack', 'ancient-power', 'earthquake', 'hyper-beam'], 'hard-stone', 'pressure', 'jolly'),
      member('fearow', ['drill-peck', 'aerial-ace', 'agility', 'pursuit'], 'sharp-beak', 'sniper', 'jolly'),
      member('dragonite', ['outrage', 'hyper-beam', 'wing-attack', 'safeguard'], 'leftovers', 'multiscale', 'adamant'),
    ],
  },
};

const championBlue: ChallengeOpponent = {
  name: 'Champion Blue',
  title: 'The reigning Champion of the Kanto League',
  image: '/assets/trainers/blue.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'FRLG first-clear roster (Bulbasaur route): Pidgeot, Alakazam, Rhydon, Exeggutor, Gyarados, Charizard.',
  team: {
    name: 'Champion Blue',
    members: [
      member('pidgeot', ['aerial-ace', 'feather-dance', 'sand-attack', 'whirlwind'], 'sharp-beak', 'keen-eye', 'jolly'),
      member('alakazam', ['psychic', 'future-sight', 'recover', 'reflect'], 'twisted-spoon', 'synchronize', 'timid'),
      member('rhydon', ['earthquake', 'rock-tomb', 'scary-face', 'take-down'], 'hard-stone', 'lightning-rod', 'adamant'),
      member('exeggutor', ['egg-bomb', 'psychic', 'giga-drain', 'light-screen'], 'miracle-seed', 'chlorophyll', 'modest'),
      member('gyarados', ['hydro-pump', 'dragon-rage', 'bite', 'thrash'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('charizard', ['fire-blast', 'aerial-ace', 'slash', 'fire-spin'], 'charcoal', 'blaze', 'naive'),
    ],
  },
};

// ---------------------------------------------------------------------------
// Challenge 2: Kanto Gym Gauntlet (FRLG gym rosters, first four badges + Viridian boss).

const brock: ChallengeOpponent = {
  name: 'Brock',
  title: 'Pewter City Gym Leader · Rock',
  image: '/assets/trainers/brock.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'FRLG roster (Geodude, Onix) padded with its own evolution line and Rhyhorn/Rhydon, Rock/Ground flavor.',
  team: {
    name: 'Leader Brock',
    members: [
      member('geodude', ['magnitude', 'rock-tomb', 'defense-curl', 'earthquake'], 'hard-stone', 'rock-head', 'impish'),
      member('graveler', ['rock-slide', 'self-destruct', 'earthquake', 'rock-tomb'], 'sitrus-berry', 'sturdy', 'impish'),
      member('onix', ['rock-tomb', 'bind', 'earthquake', 'iron-tail'], 'shell-bell', 'sturdy', 'jolly'),
      member('golem', ['earthquake', 'rock-slide', 'double-edge', 'explosion'], 'leftovers', 'rock-head', 'adamant'),
      member('rhyhorn', ['rock-blast', 'earthquake', 'scary-face', 'take-down'], 'expert-belt', 'rock-head', 'adamant'),
      member('rhydon', ['earthquake', 'rock-slide', 'megahorn', 'take-down'], 'choice-band', 'lightning-rod', 'adamant'),
    ],
  },
};

const misty: ChallengeOpponent = {
  name: 'Misty',
  title: 'Cerulean City Gym Leader · Water',
  image: '/assets/trainers/misty.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'FRLG roster (Staryu, Starmie) padded with Misty\'s own Goldeen/Seaking (Gen 2) and Psyduck/Golduck (anime), Water flavor.',
  team: {
    name: 'Leader Misty',
    members: [
      member('staryu', ['water-pulse', 'recover', 'harden', 'swift'], 'mystic-water', 'natural-cure', 'timid'),
      member('goldeen', ['waterfall', 'megahorn', 'agility', 'rain-dance'], 'focus-sash', 'swift-swim', 'jolly'),
      member('psyduck', ['water-pulse', 'psychic', 'disable', 'yawn'], 'twisted-spoon', 'cloud-nine', 'modest'),
      member('golduck', ['surf', 'psychic', 'calm-mind', 'ice-beam'], 'shell-bell', 'cloud-nine', 'modest'),
      member('seaking', ['waterfall', 'megahorn', 'rain-dance', 'surf'], 'sitrus-berry', 'swift-swim', 'adamant'),
      member('starmie', ['surf', 'psychic', 'ice-beam', 'recover'], 'leftovers', 'natural-cure', 'timid'),
    ],
  },
};

const surge: ChallengeOpponent = {
  name: 'Lt. Surge',
  title: 'Vermilion City Gym Leader · Electric',
  image: '/assets/trainers/surge.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'FRLG roster (Voltorb, Pikachu, Raichu) padded with Electrode, Electabuzz and Magneton, Electric flavor.',
  team: {
    name: 'Lt. Surge',
    members: [
      member('voltorb', ['shock-wave', 'sonic-boom', 'screech', 'tackle'], 'shell-bell', 'soundproof', 'timid'),
      member('pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'double-team'], 'lum-berry', 'static', 'timid'),
      member('electrode', ['thunderbolt', 'sonic-boom', 'explosion', 'double-team'], 'sitrus-berry', 'static', 'timid'),
      member('raichu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'surf'], 'magnet', 'static', 'timid'),
      member('magneton', ['thunderbolt', 'metal-sound', 'sonic-boom', 'rain-dance'], 'hard-stone', 'sturdy', 'modest'),
      member('electabuzz', ['thunder-punch', 'thunderbolt', 'cross-chop', 'psychic'], 'expert-belt', 'vital-spirit', 'naive'),
    ],
  },
};

const erika: ChallengeOpponent = {
  name: 'Erika',
  title: 'Celadon City Gym Leader · Grass',
  image: '/assets/trainers/erika.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'FRLG roster (Victreebel, Tangela, Vileplume) padded with Weepinbell, Gloom and Exeggutor, Grass flavor.',
  team: {
    name: 'Leader Erika',
    members: [
      member('victreebel', ['stun-spore', 'acid', 'poison-powder', 'giga-drain'], 'miracle-seed', 'chlorophyll', 'modest'),
      member('weepinbell', ['razor-leaf', 'sleep-powder', 'giga-drain', 'sludge-bomb'], 'poison-barb', 'chlorophyll', 'naive'),
      member('tangela', ['poison-powder', 'constrict', 'ingrain', 'giga-drain'], 'leftovers', 'regenerator', 'bold'),
      member('gloom', ['mega-drain', 'sleep-powder', 'stun-spore', 'acid'], 'big-root', 'chlorophyll', 'modest'),
      member('vileplume', ['sleep-powder', 'acid', 'stun-spore', 'giga-drain'], 'black-sludge', 'effect-spore', 'modest'),
      member('exeggutor', ['hypnosis', 'egg-bomb', 'light-screen', 'psychic'], 'twisted-spoon', 'chlorophyll', 'modest'),
    ],
  },
};

const giovanni: ChallengeOpponent = {
  name: 'Giovanni',
  title: 'Viridian City Gym Leader · Ground',
  image: '/assets/trainers/giovanni.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 5],
  note: 'FRLG roster (Rhyhorn, Dugtrio, Nidoqueen, Nidoking, repeated Rhyhorn, Rhydon): the repeated Rhyhorn became a Marowak.',
  team: {
    name: 'Boss Giovanni',
    members: [
      member('rhyhorn', ['rock-blast', 'scary-face', 'earthquake', 'take-down'], 'hard-stone', 'rock-head', 'adamant'),
      member('dugtrio', ['earthquake', 'sand-tomb', 'mud-slap', 'slash'], 'focus-sash', 'arena-trap', 'jolly'),
      member('nidoqueen', ['double-kick', 'earthquake', 'poison-sting', 'body-slam'], 'leftovers', 'sheer-force', 'adamant'),
      member('nidoking', ['earthquake', 'thrash', 'poison-sting', 'megahorn'], 'expert-belt', 'sheer-force', 'naive'),
      member('marowak', ['bonemerang', 'bone-club', 'thunder-punch', 'double-edge'], 'sitrus-berry', 'rock-head', 'adamant'),
      member('rhydon', ['earthquake', 'rock-slide', 'megahorn', 'take-down'], 'choice-band', 'reckless', 'adamant'),
    ],
  },
};

// ---------------------------------------------------------------------------
// Challenge 3: Type Masters — four mono-type masters and a hall-of-fame Champion.

const pyra: ChallengeOpponent = {
  name: 'Pyra',
  title: 'Master of the Flame',
  image: '/assets/trainers/pyra.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original themed roster (all Kanto Fire types).',
  team: {
    name: 'Flame Master Pyra',
    members: [
      member('ninetales', ['flamethrower', 'will-o-wisp', 'confuse-ray', 'sunny-day'], 'charcoal', 'flash-fire', 'timid'),
      member('rapidash', ['fire-blast', 'body-slam', 'agility', 'megahorn'], 'scope-lens', 'flash-fire', 'jolly'),
      member('magmar', ['fire-punch', 'thunder-punch', 'confuse-ray', 'psychic'], 'expert-belt', 'flame-body', 'naive'),
      member('flareon', ['fire-fang', 'quick-attack', 'bite', 'double-edge'], 'black-belt', 'guts', 'adamant'),
      member('arcanine', ['extreme-speed', 'flamethrower', 'crunch', 'roar'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('charizard', ['fire-blast', 'wing-attack', 'dragon-claw', 'earthquake'], 'charizardite-y', 'blaze', 'naive'),
    ],
  },
};

const fern: ChallengeOpponent = {
  name: 'Fern',
  title: 'Master of the Verdant Way',
  image: '/assets/trainers/fern.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original themed roster (all Kanto Grass types).',
  team: {
    name: 'Grass Master Fern',
    members: [
      member('parasect', ['spore', 'x-scissor', 'growth', 'giga-drain'], 'miracle-seed', 'effect-spore', 'adamant'),
      member('gloom', ['sleep-powder', 'mega-drain', 'acid', 'stun-spore'], 'big-root', 'chlorophyll', 'modest'),
      member('tangela', ['ingrain', 'giga-drain', 'toxic', 'sleep-powder'], 'leftovers', 'regenerator', 'bold'),
      member('vileplume', ['giga-drain', 'sludge-bomb', 'sleep-powder', 'sunny-day'], 'black-sludge', 'effect-spore', 'modest'),
      member('victreebel', ['razor-leaf', 'sleep-powder', 'giga-drain', 'growth'], 'poison-barb', 'chlorophyll', 'jolly'),
      member('venusaur', ['solar-beam', 'sunny-day', 'sleep-powder', 'sludge-bomb'], 'sitrus-berry', 'chlorophyll', 'modest'),
    ],
  },
};

const mira: ChallengeOpponent = {
  name: 'Mira',
  title: 'Master of the Mind',
  image: '/assets/trainers/mira.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original themed roster (all Kanto Psychic types).',
  team: {
    name: 'Psychic Master Mira',
    members: [
      member('kadabra', ['psybeam', 'reflect', 'future-sight', 'recover'], 'twisted-spoon', 'synchronize', 'timid'),
      member('venomoth', ['psybeam', 'gust', 'sleep-powder', 'leech-life'], 'scope-lens', 'shield-dust', 'timid'),
      member('hypno', ['psychic', 'hypnosis', 'dream-eater', 'meditate'], 'leftovers', 'insomnia', 'bold'),
      member('mr-mime', ['psychic', 'barrier', 'psybeam', 'baton-pass'], 'light-clay', 'filter', 'timid'),
      member('slowbro', ['psychic', 'surf', 'amnesia', 'yawn'], 'sitrus-berry', 'regenerator', 'bold'),
      member('alakazam', ['psychic', 'recover', 'future-sight', 'reflect'], 'shell-bell', 'synchronize', 'timid'),
    ],
  },
};

const rex: ChallengeOpponent = {
  name: 'Rex',
  title: 'Master of the Iron Fist',
  image: '/assets/trainers/rex.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original themed roster (all Kanto Fighting types).',
  team: {
    name: 'Fighting Master Rex',
    members: [
      member('primeape', ['cross-chop', 'low-kick', 'bulk-up', 'seismic-toss'], 'black-belt', 'defiant', 'jolly'),
      member('machoke', ['submission', 'earthquake', 'bulk-up', 'rock-slide'], 'expert-belt', 'no-guard', 'adamant'),
      member('hitmonlee', ['brick-break', 'mega-kick', 'high-jump-kick', 'mind-reader'], 'choice-band', 'reckless', 'adamant'),
      member('hitmonchan', ['mach-punch', 'sky-uppercut', 'counter', 'thunder-punch'], 'scope-lens', 'iron-fist', 'jolly'),
      member('poliwrath', ['dynamic-punch', 'surf', 'hypnosis', 'mind-reader'], 'mystic-water', 'water-absorb', 'adamant'),
      member('machamp', ['cross-chop', 'bulk-up', 'earthquake', 'rock-slide'], 'sitrus-berry', 'no-guard', 'adamant'),
    ],
  },
};

const apexNova: ChallengeOpponent = {
  name: 'Apex Master Nova',
  title: 'Keeper of the hall of fame',
  image: '/assets/trainers/nova.png',
  champion: true,
  botLevel: 'hard',
  canon: [],
  note: 'Original roster: a balanced hall-of-famers team (the League\'s ultimate test).',
  team: {
    name: 'Apex Master Nova',
    members: [
      member('snorlax', ['body-slam', 'rest', 'earthquake', 'double-edge'], 'leftovers', 'thick-fat', 'adamant'),
      member('gengar', ['shadow-ball', 'hypnosis', 'dream-eater', 'explosion'], 'spell-tag', 'levitate', 'timid'),
      member('exeggutor', ['psychic', 'giga-drain', 'egg-bomb', 'light-screen'], 'miracle-seed', 'chlorophyll', 'modest'),
      member('rhydon', ['earthquake', 'rock-slide', 'megahorn', 'rock-blast'], 'hard-stone', 'reckless', 'adamant'),
      member('dragonite', ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], 'lum-berry', 'multiscale', 'adamant'),
      member('mewtwo', ['psychic', 'ice-beam', 'thunderbolt', 'recover'], 'twisted-spoon', 'pressure', 'timid'),
    ],
  },
};

// ---------------------------------------------------------------------------

export const CHALLENGES: Challenge[] = [
  {
    id: 'kanto-elite-four',
    name: 'Kanto Elite Four',
    blurb: 'The classic Indigo Plateau run: four Elite Four members back to back, then the reigning Champion.',
    opponents: [lorelei, bruno, agatha, lance, championBlue],
  },
  {
    id: 'kanto-gym-gauntlet',
    name: 'Kanto Gym Gauntlet',
    blurb: 'Four Kanto Gym Leaders in badge order, ending with the Viridian City boss himself.',
    opponents: [brock, misty, surge, erika, giovanni],
  },
  {
    id: 'type-masters',
    name: 'Type Masters',
    blurb: 'Four masters of a single type stand in your way — survive them and the Apex Master waits.',
    opponents: [pyra, fern, mira, rex, apexNova],
  },
];

export function getChallenge(id: string): Challenge | null {
  return CHALLENGES.find((c) => c.id === id) ?? null;
}

/** Sanity helper: every gauntlet team must be legal under the arena's own team rules. */
export function challengeTeamIssues(dex = DEX): string[] {
  const issues: string[] = [];
  for (const ch of CHALLENGES) {
    for (const opp of ch.opponents) {
      const v = validateTeam(dex, opp.team, NO_RULES);
      if (!v.ok) issues.push(`${ch.id}/${opp.name}: ${v.errors.join(' | ')}`);
      if (opp.team.members.length !== 6) issues.push(`${ch.id}/${opp.name}: needs 6 members`);
    }
  }
  return issues;
}
