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
import { NO_RULES, type TeamRules } from './rarity';
import { dexFor } from './custom';
import type { BotLevel } from '../bot';
import type { AiLevel } from '../protocol';
import type { GauntletDifficulty } from '../carry';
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
  /** Region grouping key for the lobby band (a GENERATIONS id, see data/regions.ts). */
  region: string;
  /** Where the canon rosters come from, for tests/docs. */
  source?: string;
  /** Every battle of this gauntlet is doubles (both sides field 2 of their 6). Default singles. */
  format?: 'doubles';
  /** Co-op run: the ladder is entered through a shared entry, one user or a duo. A duo side
   *  seats two users with 3 creatures each (the team-battle-room composition, see protocol);
   *  a solo run is one user with all 6 controlling both slots. The final opponent is played
   *  by the qwen LLM brain at the chosen difficulty's AI level (see COOP_AI_LEVEL), and the
   *  custom-mechanics rule is forced ON for every battle: the teams are BUILT from that
   *  content (Arena Originals, Arcana, underdog items, Night & Fog). */
  coop?: boolean;
  opponents: ChallengeOpponent[];
}

/** The AI challenge level the co-op gauntlet's final boss is prompted at, by difficulty:
 *  Easy→Rookie (plain prompt), Medium→Trainer, Hard→Rival (matchup brief + plan). The
 *  ladder's heuristic members follow the same ladder through hub.ts's bot-level rule
 *  (rookie plays normal, trainer/rival play hard) — see COOP_BOT_LEVEL. */
export const COOP_AI_LEVEL: Record<GauntletDifficulty, AiLevel> = {
  easy: 'rookie', medium: 'trainer', hard: 'rival',
};
/** The heuristic bot level of the co-op gauntlet's ladder members, by difficulty — hub.ts's
 *  own mapping (hub.ts: aiLevel trainer/rival → 'hard', otherwise the user's level) applied
 *  to the gauntlet, where the difficulty IS the player's level choice. */
export const COOP_BOT_LEVEL: Record<GauntletDifficulty, BotLevel> = {
  easy: 'normal', medium: 'hard', hard: 'hard',
};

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
// Challenge 4–9: regional Elite Fours (Johto → Alola). Sources: Bulbapedia
// trainer pages (HGSS/BW/XY/SM "first battle" rosters), fetched 2026-12-29.
// Duplicated canon species become flavor-fitting species drawn from the same
// trainer's other canon teams (rematch / tournament rosters); every pad and
// substitution is documented per opponent in `note`.

const johtoWill: ChallengeOpponent = {
  name: 'Will',
  title: 'Seer of the Indigo League · Psychic',
  image: '/assets/trainers/will.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'HGSS roster (Xatu, Jynx, Slowbro, Exeggutor, repeated Xatu): the repeated Xatu became Grumpig and Gardevoir, both from Will\'s 16-Badge rematch team.',
  team: {
    name: 'Elite Four Will',
    members: [
      member('xatu', ['psychic', 'confuse-ray', 'u-turn', 'aerial-ace'], 'sitrus-berry', 'early-bird', 'timid'),
      member('jynx', ['lovely-kiss', 'ice-punch', 'psychic', 'blizzard'], 'focus-sash', 'oblivious', 'naive'),
      member('slowbro', ['psychic', 'amnesia', 'water-pulse', 'yawn'], 'shell-bell', 'own-tempo', 'bold'),
      member('exeggutor', ['psychic', 'egg-bomb', 'reflect', 'leech-seed'], 'miracle-seed', 'chlorophyll', 'modest'),
      member('grumpig', ['psychic', 'confuse-ray', 'power-gem', 'shadow-ball'], 'big-root', 'own-tempo', 'modest'),
      member('gardevoir', ['psychic', 'calm-mind', 'focus-blast', 'shadow-ball'], 'lum-berry', 'trace', 'timid'),
    ],
  },
};

const johtoKoga: ChallengeOpponent = {
  name: 'Koga',
  title: 'Ninja master of the Indigo League · Poison',
  image: '/assets/trainers/koga.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'HGSS roster (Ariados, Forretress, Muk, Venomoth, Crobat) padded with Skuntank from Koga\'s 16-Badge rematch team.',
  team: {
    name: 'Elite Four Koga',
    members: [
      member('ariados', ['toxic-spikes', 'pin-missile', 'agility', 'double-team'], 'focus-sash', 'insomnia', 'jolly'),
      member('forretress', ['spikes', 'toxic-spikes', 'rapid-spin', 'explosion'], 'sitrus-berry', 'sturdy', 'impish'),
      member('muk', ['sludge-bomb', 'minimize', 'acid-armor', 'explosion'], 'black-sludge', 'sticky-hold', 'careful'),
      member('venomoth', ['bug-buzz', 'sleep-powder', 'toxic', 'psychic'], 'scope-lens', 'shield-dust', 'timid'),
      member('crobat', ['cross-poison', 'air-slash', 'super-fang', 'confuse-ray'], 'lum-berry', 'inner-focus', 'jolly'),
      member('skuntank', ['dark-pulse', 'flamethrower', 'toxic', 'explosion'], 'poison-barb', 'aftermath', 'adamant'),
    ],
  },
};

const johtoBruno: ChallengeOpponent = {
  name: 'Bruno',
  title: 'Iron disciple of the Indigo League · Fighting',
  image: '/assets/trainers/bruno2.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'HGSS roster (Hitmontop, Hitmonlee, Hitmonchan, Onix, Machamp) padded with Hariyama from Bruno\'s 16-Badge rematch team.',
  team: {
    name: 'Elite Four Bruno',
    members: [
      member('hitmontop', ['triple-kick', 'rapid-spin', 'fake-out', 'close-combat'], 'expert-belt', 'technician', 'impish'),
      member('hitmonlee', ['high-jump-kick', 'brick-break', 'facade', 'foresight'], 'choice-band', 'reckless', 'adamant'),
      member('hitmonchan', ['mach-punch', 'thunder-punch', 'ice-punch', 'sky-uppercut'], 'black-belt', 'iron-fist', 'jolly'),
      member('onix', ['earthquake', 'iron-tail', 'roar', 'rock-tomb'], 'hard-stone', 'sturdy', 'jolly'),
      member('hariyama', ['close-combat', 'fake-out', 'knock-off', 'bulk-up'], 'sitrus-berry', 'thick-fat', 'adamant'),
      member('machamp', ['cross-chop', 'earthquake', 'rock-slide', 'bulk-up'], 'muscle-band', 'no-guard', 'adamant'),
    ],
  },
};

const johtoKaren: ChallengeOpponent = {
  name: 'Karen',
  title: 'Whisper of the shadows · Dark',
  image: '/assets/trainers/karen.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'HGSS roster (Umbreon, Vileplume, Murkrow, Gengar, Houndoom) padded with Honchkrow from Karen\'s 16-Badge rematch team.',
  team: {
    name: 'Elite Four Karen',
    members: [
      member('umbreon', ['payback', 'confuse-ray', 'toxic', 'moonlight'], 'leftovers', 'synchronize', 'careful'),
      member('vileplume', ['giga-drain', 'sleep-powder', 'sludge-bomb', 'stun-spore'], 'miracle-seed', 'effect-spore', 'modest'),
      member('murkrow', ['sucker-punch', 'drill-peck', 'pursuit', 'confuse-ray'], 'sharp-beak', 'super-luck', 'jolly'),
      member('gengar', ['shadow-ball', 'hypnosis', 'dream-eater', 'destiny-bond'], 'spell-tag', 'levitate', 'timid'),
      member('houndoom', ['crunch', 'flamethrower', 'nasty-plot', 'sludge-bomb'], 'expert-belt', 'early-bird', 'naive'),
      member('honchkrow', ['night-slash', 'drill-peck', 'sucker-punch', 'roost'], 'scope-lens', 'super-luck', 'jolly'),
    ],
  },
};

const johtoLance: ChallengeOpponent = {
  name: 'Lance',
  title: 'The Dragon master, Champion of Johto',
  image: '/assets/trainers/lance2.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 3, 4],
  note: 'HGSS roster (Gyarados, Dragonite, Dragonite, Aerodactyl, Charizard, Dragonite): the arena forbids repeated species, so one Dragonite stays and the other two became Kingdra (Lance\'s Dragon\'s Den tag battle) and Salamence (his 16-Badge rematch team).',
  team: {
    name: 'Champion Lance',
    members: [
      member('gyarados', ['waterfall', 'ice-fang', 'earthquake', 'dragon-dance'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('dragonite', ['twister', 'thunder-wave', 'blizzard', 'aerial-ace'], 'lum-berry', 'inner-focus', 'adamant'),
      member('kingdra', ['dragon-pulse', 'surf', 'ice-beam', 'hyper-beam'], 'mystic-water', 'swift-swim', 'modest'),
      member('aerodactyl', ['rock-slide', 'ancient-power', 'aerial-ace', 'hyper-beam'], 'hard-stone', 'pressure', 'jolly'),
      member('charizard', ['flamethrower', 'dragon-pulse', 'wing-attack', 'slash'], 'charcoal', 'blaze', 'naive'),
      member('salamence', ['aerial-ace', 'brick-break', 'earthquake', 'dragon-dance'], 'shell-bell', 'intimidate', 'adamant'),
    ],
  },
};

// Hoenn: Emerald rosters; the champion slot is Steven's Ruby/Sapphire
// first-clear six (in Emerald he fights this same team as the Meteor Falls
// post-game boss — Emerald's official champion battle is Wallace).

const hoennSidney: ChallengeOpponent = {
  name: 'Sidney',
  title: 'Cool-headed sinner of Ever Grande · Dark',
  image: '/assets/trainers/sidney.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Emerald roster (Mightyena, Shiftry, Cacturne, Crawdaunt, Absol) padded with Sharpedo from Sidney\'s Ruby/Sapphire roster.',
  team: {
    name: 'Elite Four Sidney',
    members: [
      member('mightyena', ['crunch', 'bite', 'take-down', 'howl'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('shiftry', ['solar-beam', 'razor-leaf', 'feint-attack', 'explosion'], 'miracle-seed', 'chlorophyll', 'modest'),
      member('cacturne', ['needle-arm', 'spikes', 'feint-attack', 'sunny-day'], 'big-root', 'sand-veil', 'adamant'),
      member('crawdaunt', ['crabhammer', 'knock-off', 'x-scissor', 'swords-dance'], 'mystic-water', 'hyper-cutter', 'adamant'),
      member('absol', ['night-slash', 'sucker-punch', 'swords-dance', 'bite'], 'scope-lens', 'super-luck', 'jolly'),
      member('sharpedo', ['crunch', 'surf', 'earthquake', 'agility'], 'life-orb', 'rough-skin', 'adamant'),
    ],
  },
};

const hoennPhoebe: ChallengeOpponent = {
  name: 'Phoebe',
  title: 'Channeler of Mt. Pyre · Ghost',
  image: '/assets/trainers/phoebe.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Emerald roster (Dusclops, Banette, Sableye, repeated Banette, repeated Dusclops): the repeats became Dusknoir and Mismagius from Phoebe\'s ORAS rematch team, plus Drifblim from the same roster as a pad.',
  team: {
    name: 'Elite Four Phoebe',
    members: [
      member('dusclops', ['future-sight', 'ice-beam', 'seismic-toss', 'night-shade'], 'spell-tag', 'pressure', 'impish'),
      member('banette', ['shadow-claw', 'sucker-punch', 'will-o-wisp', 'taunt'], 'lum-berry', 'insomnia', 'adamant'),
      member('sableye', ['feint-attack', 'knock-off', 'night-shade', 'taunt'], 'expert-belt', 'keen-eye', 'careful'),
      member('dusknoir', ['shadow-punch', 'ice-punch', 'earthquake', 'will-o-wisp'], 'leftovers', 'pressure', 'careful'),
      member('mismagius', ['shadow-ball', 'psychic', 'confuse-ray', 'thunderbolt'], 'shell-bell', 'levitate', 'timid'),
      member('drifblim', ['shadow-ball', 'air-slash', 'baton-pass', 'silver-wind'], 'sitrus-berry', 'unburden', 'bold'),
    ],
  },
};

const hoennGlacia: ChallengeOpponent = {
  name: 'Glacia',
  title: 'Chilling guest of Ever Grande · Ice',
  image: '/assets/trainers/glacia.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Emerald roster (Sealeo, Glalie, Sealeo, Glalie, Walrein): the repeats became Froslass (Glacia\'s ORAS first battle) and Beartic (her ORAS rematch), plus Abomasnow from the same rematch as a pad.',
  team: {
    name: 'Elite Four Glacia',
    members: [
      member('sealeo', ['ice-ball', 'aurora-beam', 'hail', 'body-slam'], 'mystic-water', 'thick-fat', 'impish'),
      member('glalie', ['blizzard', 'protect', 'hail', 'earthquake'], 'icy-rock', 'ice-body', 'timid'),
      member('walrein', ['surf', 'ice-beam', 'hail', 'body-slam'], 'sitrus-berry', 'thick-fat', 'modest'),
      member('froslass', ['ice-beam', 'shadow-ball', 'destiny-bond', 'hail'], 'focus-sash', 'snow-cloak', 'timid'),
      member('beartic', ['icicle-crash', 'ice-punch', 'aqua-jet', 'rain-dance'], 'never-melt-ice', 'snow-cloak', 'adamant'),
      member('abomasnow', ['blizzard', 'wood-hammer', 'ice-shard', 'hail'], 'muscle-band', 'snow-warning', 'modest'),
    ],
  },
};

const hoennDrake: ChallengeOpponent = {
  name: 'Drake',
  title: 'Captain of the open sea · Dragon',
  image: '/assets/trainers/drake.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Emerald roster (Shelgon, Altaria, Kingdra, Flygon, Salamence) padded with Dragalge from Drake\'s ORAS rematch team.',
  team: {
    name: 'Elite Four Drake',
    members: [
      member('shelgon', ['protect', 'dragon-breath', 'bite', 'aerial-ace'], 'hard-stone', 'rock-head', 'impish'),
      member('altaria', ['dragon-dance', 'aerial-ace', 'earthquake', 'dragon-breath'], 'sitrus-berry', 'natural-cure', 'adamant'),
      member('kingdra', ['surf', 'ice-beam', 'dragon-pulse', 'dragon-breath'], 'mystic-water', 'swift-swim', 'modest'),
      member('flygon', ['earthquake', 'dragon-claw', 'rock-slide', 'aerial-ace'], 'expert-belt', 'levitate', 'jolly'),
      member('salamence', ['aerial-ace', 'brick-break', 'earthquake', 'dragon-dance'], 'dragon-fang', 'intimidate', 'adamant'),
      member('dragalge', ['sludge-bomb', 'dragon-pulse', 'toxic-spikes', 'dragon-tail'], 'poison-barb', 'poison-point', 'modest'),
    ],
  },
};

const championSteven: ChallengeOpponent = {
  name: 'Steven',
  title: 'The stone-hearted Champion of Hoenn',
  image: '/assets/trainers/steven.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'Ruby/Sapphire first-clear roster (Skarmory, Claydol, Aggron, Cradily, Armaldo, Metagross) — the same six Steven battles with as Emerald\'s Meteor Falls boss; Emerald\'s official champion seat belongs to Wallace.',
  team: {
    name: 'Champion Steven',
    members: [
      member('skarmory', ['toxic', 'spikes', 'aerial-ace', 'steel-wing'], 'metal-coat', 'sturdy', 'impish'),
      member('claydol', ['psychic', 'earthquake', 'reflect', 'cosmic-power'], 'twisted-spoon', 'levitate', 'bold'),
      member('aggron', ['earthquake', 'rock-slide', 'iron-tail', 'double-edge'], 'hard-stone', 'rock-head', 'adamant'),
      member('cradily', ['giga-drain', 'ancient-power', 'toxic', 'recover'], 'miracle-seed', 'suction-cups', 'careful'),
      member('armaldo', ['rock-blast', 'x-scissor', 'earthquake', 'protect'], 'expert-belt', 'battle-armor', 'adamant'),
      member('metagross', ['meteor-mash', 'earthquake', 'psychic', 'brick-break'], 'metagrossite', 'clear-body', 'adamant'),
    ],
  },
};

// Sinnoh: Platinum rosters (the remake-flavored set, like FRLG is to Gen 1).

const sinnohAaron: ChallengeOpponent = {
  name: 'Aaron',
  title: 'Bug catcher of the Sinnoh League · Bug',
  image: '/assets/trainers/aaron.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Platinum roster (Yanmega, Scizor, Heracross, Vespiquen, Drapion) padded with Dustox from Aaron\'s Diamond/Pearl roster.',
  team: {
    name: 'Elite Four Aaron',
    members: [
      member('yanmega', ['bug-buzz', 'air-slash', 'silver-wind', 'protect'], 'focus-sash', 'speed-boost', 'timid'),
      member('scizor', ['bullet-punch', 'x-scissor', 'swords-dance', 'aerial-ace'], 'metal-coat', 'technician', 'adamant'),
      member('heracross', ['megahorn', 'close-combat', 'stone-edge', 'bulk-up'], 'flame-orb', 'guts', 'adamant'),
      member('vespiquen', ['attack-order', 'defend-order', 'heal-order', 'toxic'], 'sitrus-berry', 'pressure', 'careful'),
      member('drapion', ['cross-poison', 'night-slash', 'earthquake', 'toxic-spikes'], 'poison-barb', 'sniper', 'jolly'),
      member('dustox', ['bug-buzz', 'sludge-bomb', 'light-screen', 'protect'], 'scope-lens', 'shield-dust', 'timid'),
    ],
  },
};

const sinnohBertha: ChallengeOpponent = {
  name: 'Bertha',
  title: 'Grandmother of the earth · Ground',
  image: '/assets/trainers/bertha.png',
  botLevel: 'hard',
  canon: [1, 2, 3, 4, 5],
  note: 'Platinum roster (Whiscash, Gliscor, Hippowdon, Golem, Rhyperior) padded with Quagsire from Bertha\'s Diamond/Pearl roster.',
  team: {
    name: 'Elite Four Bertha',
    members: [
      member('quagsire', ['earthquake', 'surf', 'yawn', 'rain-dance'], 'mystic-water', 'water-absorb', 'bold'),
      member('whiscash', ['earthquake', 'water-pulse', 'zen-headbutt', 'blizzard'], 'sitrus-berry', 'oblivious', 'careful'),
      member('gliscor', ['earthquake', 'ice-fang', 'roost', 'aerial-ace'], 'razor-fang', 'sand-veil', 'jolly'),
      member('hippowdon', ['earthquake', 'stone-edge', 'slack-off', 'sandstorm'], 'leftovers', 'sand-stream', 'adamant'),
      member('golem', ['earthquake', 'rock-slide', 'explosion', 'double-edge'], 'hard-stone', 'rock-head', 'adamant'),
      member('rhyperior', ['earthquake', 'rock-wrecker', 'megahorn', 'fire-punch'], 'muscle-band', 'solid-rock', 'adamant'),
    ],
  },
};

const sinnohFlint: ChallengeOpponent = {
  name: 'Flint',
  title: 'Blazing soul of the Sinnoh League · Fire',
  image: '/assets/trainers/flint.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Platinum roster (Houndoom, Flareon, Rapidash, Infernape, Magmortar) padded with Steelix from Flint\'s Diamond/Pearl roster.',
  team: {
    name: 'Elite Four Flint',
    members: [
      member('houndoom', ['flamethrower', 'dark-pulse', 'nasty-plot', 'crunch'], 'expert-belt', 'early-bird', 'timid'),
      member('flareon', ['fire-fang', 'bite', 'dig', 'giga-impact'], 'sitrus-berry', 'flash-fire', 'adamant'),
      member('rapidash', ['fire-blast', 'megahorn', 'solar-beam', 'sunny-day'], 'charcoal', 'flash-fire', 'jolly'),
      member('infernape', ['close-combat', 'flamethrower', 'grass-knot', 'mach-punch'], 'life-orb', 'blaze', 'naive'),
      member('magmortar', ['flamethrower', 'thunderbolt', 'psychic', 'sunny-day'], 'muscle-band', 'flame-body', 'modest'),
      member('steelix', ['earthquake', 'iron-tail', 'crunch', 'dig'], 'hard-stone', 'rock-head', 'impish'),
    ],
  },
};

const sinnohLucian: ChallengeOpponent = {
  name: 'Lucian',
  title: 'Bookish master of the mind · Psychic',
  image: '/assets/trainers/lucian.png',
  botLevel: 'hard',
  canon: [0, 4, 3, 5],
  note: 'Platinum roster (Espeon, Bronzong, Alakazam, Gallade) padded with Girafarig and Medicham from Lucian\'s Diamond/Pearl roster.',
  team: {
    name: 'Elite Four Lucian',
    members: [
      member('espeon', ['psychic', 'morning-sun', 'grass-knot', 'calm-mind'], 'twisted-spoon', 'synchronize', 'timid'),
      member('medicham', ['high-jump-kick', 'psychic', 'ice-punch', 'bulk-up'], 'expert-belt', 'pure-power', 'adamant'),
      member('girafarig', ['psychic', 'crunch', 'baton-pass', 'thunderbolt'], 'lum-berry', 'early-bird', 'timid'),
      member('alakazam', ['psychic', 'recover', 'energy-ball', 'focus-blast'], 'life-orb', 'synchronize', 'timid'),
      member('bronzong', ['psychic', 'earthquake', 'hypnosis', 'light-screen'], 'sitrus-berry', 'levitate', 'bold'),
      member('gallade', ['psycho-cut', 'close-combat', 'swords-dance', 'zen-headbutt'], 'muscle-band', 'steadfast', 'adamant'),
    ],
  },
};

const championCynthia: ChallengeOpponent = {
  name: 'Cynthia',
  title: 'Champion of the Sinnoh League',
  image: '/assets/trainers/cynthia.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'Platinum roster (Spiritomb, Roserade, Togekiss, Lucario, Milotic, Garchomp) — a complete canon team, no pads needed.',
  team: {
    name: 'Champion Cynthia',
    members: [
      member('spiritomb', ['dark-pulse', 'sucker-punch', 'pain-split', 'double-team'], 'leftovers', 'pressure', 'careful'),
      member('roserade', ['energy-ball', 'sludge-bomb', 'shadow-ball', 'grass-knot'], 'black-sludge', 'poison-point', 'modest'),
      member('togekiss', ['air-slash', 'aura-sphere', 'nasty-plot', 'roost'], 'lum-berry', 'serene-grace', 'modest'),
      member('lucario', ['aura-sphere', 'close-combat', 'dragon-pulse', 'extreme-speed'], 'expert-belt', 'steadfast', 'adamant'),
      member('milotic', ['surf', 'ice-beam', 'recover', 'dragon-pulse'], 'mystic-water', 'marvel-scale', 'bold'),
      member('garchomp', ['earthquake', 'dragon-rush', 'brick-break', 'stone-edge'], 'yache-berry', 'sand-veil', 'jolly'),
    ],
  },
};

// Unova: Black & White rosters (Gen 5 first games); Champion Alder per the
// same choice — BW2's Iris would be the alternative.

const unovaShauntal: ChallengeOpponent = {
  name: 'Shauntal',
  title: 'Ghost-story writer of the Unova League · Ghost',
  image: '/assets/trainers/shauntal.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 5],
  note: 'BW roster (Cofagrigus, Jellicent, Golurk, Chandelure) padded with Drifblim and Froslass from Shauntal\'s BW rematch team.',
  team: {
    name: 'Elite Four Shauntal',
    members: [
      member('cofagrigus', ['shadow-ball', 'psychic', 'will-o-wisp', 'protect'], 'leftovers', 'mummy', 'bold'),
      member('jellicent-male', ['surf', 'shadow-ball', 'ice-beam', 'recover'], 'spell-tag', 'water-absorb', 'careful'),
      member('golurk', ['earthquake', 'shadow-punch', 'fly', 'thunder-punch'], 'muscle-band', 'iron-fist', 'adamant'),
      member('drifblim', ['shadow-ball', 'fly', 'baton-pass', 'tailwind'], 'expert-belt', 'unburden', 'bold'),
      member('froslass', ['ice-beam', 'shadow-ball', 'destiny-bond', 'thunderbolt'], 'focus-sash', 'snow-cloak', 'timid'),
      member('chandelure', ['shadow-ball', 'fire-blast', 'hex', 'will-o-wisp'], 'charcoal', 'flame-body', 'modest'),
    ],
  },
};

const unovaGrimsley: ChallengeOpponent = {
  name: 'Grimsley',
  title: 'Gambler of the Unova League · Dark',
  image: '/assets/trainers/grimsley.png',
  botLevel: 'hard',
  canon: [1, 2, 3, 5],
  note: 'BW roster (Scrafty, Krookodile, Liepard, Bisharp) padded with Sharpedo and Drapion from Grimsley\'s BW rematch team.',
  team: {
    name: 'Elite Four Grimsley',
    members: [
      member('sharpedo', ['crunch', 'waterfall', 'ice-beam', 'protect'], 'mystic-water', 'rough-skin', 'adamant'),
      member('scrafty', ['crunch', 'drain-punch', 'dragon-dance', 'facade'], 'leftovers', 'shed-skin', 'adamant'),
      member('krookodile', ['crunch', 'earthquake', 'aerial-ace', 'swagger'], 'black-glasses', 'moxie', 'jolly'),
      member('liepard', ['night-slash', 'sucker-punch', 'nasty-plot', 'fake-out'], 'sharp-beak', 'limber', 'jolly'),
      member('drapion', ['cross-poison', 'night-slash', 'earthquake', 'toxic-spikes'], 'poison-barb', 'sniper', 'jolly'),
      member('bisharp', ['night-slash', 'x-scissor', 'iron-head', 'swords-dance'], 'muscle-band', 'defiant', 'adamant'),
    ],
  },
};

const unovaCaitlin: ChallengeOpponent = {
  name: 'Caitlin',
  title: 'Duchess of the dream team · Psychic',
  image: '/assets/trainers/caitlin.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'BW roster (Musharna, Sigilyph, Reuniclus, Gothitelle) padded with Bronzong and Metagross from Caitlin\'s BW rematch team.',
  team: {
    name: 'Elite Four Caitlin',
    members: [
      member('musharna', ['psychic', 'yawn', 'hypnosis', 'moonlight'], 'twisted-spoon', 'forewarn', 'bold'),
      member('sigilyph', ['psychic', 'air-slash', 'heat-wave', 'cosmic-power'], 'sharp-beak', 'magic-guard', 'timid'),
      member('reuniclus', ['psychic', 'focus-blast', 'recover', 'thunder-wave'], 'life-orb', 'magic-guard', 'modest'),
      member('gothitelle', ['psychic', 'dark-pulse', 'thunderbolt', 'calm-mind'], 'wise-glasses', 'frisk', 'timid'),
      member('bronzong', ['psychic', 'earthquake', 'hypnosis', 'light-screen'], 'light-clay', 'levitate', 'bold'),
      member('metagross', ['meteor-mash', 'earthquake', 'zen-headbutt', 'bullet-punch'], 'metal-coat', 'clear-body', 'adamant'),
    ],
  },
};

const unovaMarshal: ChallengeOpponent = {
  name: 'Marshal',
  title: 'Disciple of the former Champion · Fighting',
  image: '/assets/trainers/marshal.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'BW roster (Throh, Sawk, Conkeldurr, Mienshao) padded with Breloom and Toxicroak from Marshal\'s BW rematch team.',
  team: {
    name: 'Elite Four Marshal',
    members: [
      member('throh', ['storm-throw', 'circle-throw', 'bulk-up', 'payback'], 'black-belt', 'guts', 'impish'),
      member('sawk', ['close-combat', 'bulk-up', 'quick-guard', 'karate-chop'], 'expert-belt', 'sturdy', 'adamant'),
      member('mienshao', ['high-jump-kick', 'fake-out', 'u-turn', 'aerial-ace'], 'focus-sash', 'regenerator', 'jolly'),
      member('conkeldurr', ['drain-punch', 'mach-punch', 'bulk-up', 'rock-slide'], 'flame-orb', 'guts', 'adamant'),
      member('breloom', ['seed-bomb', 'mach-punch', 'spore', 'swords-dance'], 'toxic-orb', 'poison-heal', 'jolly'),
      member('toxicroak', ['cross-chop', 'poison-jab', 'sucker-punch', 'taunt'], 'black-sludge', 'dry-skin', 'careful'),
    ],
  },
};

const championAlder: ChallengeOpponent = {
  name: 'Alder',
  title: 'Champion of the Unova League',
  image: '/assets/trainers/alder.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'BW champion roster (Accelgor, Bouffalant, Druddigon, Vanilluxe, Escavalier, Volcarona) — a complete canon team, no pads needed.',
  team: {
    name: 'Champion Alder',
    members: [
      member('accelgor', ['bug-buzz', 'final-gambit', 'acid-spray', 'focus-blast'], 'focus-sash', 'hydration', 'timid'),
      member('bouffalant', ['head-charge', 'earthquake', 'megahorn', 'wild-charge'], 'muscle-band', 'reckless', 'adamant'),
      member('druddigon', ['dragon-claw', 'crunch', 'outrage', 'fire-fang'], 'rocky-helmet', 'rough-skin', 'adamant'),
      member('vanilluxe', ['blizzard', 'ice-beam', 'hail', 'autotomize'], 'never-melt-ice', 'ice-body', 'modest'),
      member('escavalier', ['iron-head', 'megahorn', 'slash', 'protect'], 'shell-bell', 'shell-armor', 'adamant'),
      member('volcarona', ['fiery-dance', 'quiver-dance', 'bug-buzz', 'psychic'], 'charcoal', 'flame-body', 'timid'),
    ],
  },
};

// Kalos: X & Y rosters. Kalos Elite Four teams hold only 4 canon members, so
// each gets two flavor pads; Diantha's six are complete.

const kalosMalva: ChallengeOpponent = {
  name: 'Malva',
  title: 'Burning reporter of the Kalos League · Fire',
  image: '/assets/trainers/malva.png',
  botLevel: 'hard',
  canon: [0, 1, 3, 4],
  note: 'XY roster (Pyroar, Torkoal, Chandelure, Talonflame) padded with Heatmor (Kalos dex Fire) and Delphox (Kalos Fire starter), Team Flare flavor.',
  team: {
    name: 'Elite Four Malva',
    members: [
      member('pyroar-male', ['flamethrower', 'hyper-voice', 'dark-pulse', 'fire-fang'], 'charcoal', 'unnerve', 'timid'),
      member('torkoal', ['eruption', 'lava-plume', 'protect', 'body-slam'], 'heat-rock', 'white-smoke', 'careful'),
      member('heatmor', ['scorching-sands', 'slash', 'bind', 'hone-claws'], 'expert-belt', 'gluttony', 'adamant'),
      member('chandelure', ['shadow-ball', 'fire-blast', 'hex', 'will-o-wisp'], 'spell-tag', 'flash-fire', 'modest'),
      member('talonflame', ['brave-bird', 'flare-blitz', 'roost', 'u-turn'], 'sharp-beak', 'gale-wings', 'jolly'),
      member('delphox', ['psychic', 'mystical-fire', 'flame-charge', 'grass-knot'], 'wise-glasses', 'blaze', 'timid'),
    ],
  },
};

const kalosSiebold: ChallengeOpponent = {
  name: 'Siebold',
  title: 'Cuisine artist of the Kalos League · Water',
  image: '/assets/trainers/siebold.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 5],
  note: 'XY roster (Clawitzer, Gyarados, Starmie, Barbaracle) padded with Greninja (Kalos Water starter) and Blastoise@Blastoisinite (a Kalos-dex Kanto starter with its canon mega).',
  team: {
    name: 'Elite Four Siebold',
    members: [
      member('clawitzer', ['aura-sphere', 'water-pulse', 'dragon-pulse', 'heal-pulse'], 'wise-glasses', 'mega-launcher', 'modest'),
      member('gyarados', ['waterfall', 'earthquake', 'ice-fang', 'dragon-dance'], 'mystic-water', 'intimidate', 'adamant'),
      member('starmie', ['psychic', 'surf', 'ice-beam', 'recover'], 'twisted-spoon', 'natural-cure', 'timid'),
      member('greninja', ['water-shuriken', 'night-slash', 'dark-pulse', 'hydro-pump'], 'expert-belt', 'torrent', 'timid'),
      member('blastoise', ['hydro-pump', 'ice-beam', 'skull-bash', 'rapid-spin'], 'blastoisinite', 'torrent', 'modest'),
      member('barbaracle', ['stone-edge', 'razor-shell', 'cross-chop', 'stealth-rock'], 'muscle-band', 'tough-claws', 'adamant'),
    ],
  },
};

const kalosWikstrom: ChallengeOpponent = {
  name: 'Wikstrom',
  title: 'Knight of the Kalos League · Steel',
  image: '/assets/trainers/wikstrom.png',
  botLevel: 'hard',
  canon: [0, 1, 4, 5],
  note: 'XY roster (Klefki, Probopass, Scizor, Aegislash) padded with Lucario@Lucarionite (Kalos Steel, canon mega) and Ferrothorn (Steel/Ethical armor flavor).',
  team: {
    name: 'Elite Four Wikstrom',
    members: [
      member('klefki', ['play-rough', 'spikes', 'dazzling-gleam', 'thunder-wave'], 'leftovers', 'prankster', 'careful'),
      member('probopass', ['power-gem', 'earth-power', 'magnet-rise', 'thunder-wave'], 'air-balloon', 'sturdy', 'bold'),
      member('lucario', ['aura-sphere', 'extreme-speed', 'swords-dance', 'close-combat'], 'lucarionite', 'inner-focus', 'adamant'),
      member('ferrothorn', ['power-whip', 'gyro-ball', 'thunder-wave', 'leech-seed'], 'rocky-helmet', 'iron-barbs', 'impish'),
      member('scizor', ['bullet-punch', 'x-scissor', 'swords-dance', 'aerial-ace'], 'metal-coat', 'technician', 'adamant'),
      member('aegislash-shield', ['kings-shield', 'shadow-ball', 'sacred-sword', 'flash-cannon'], 'weakness-policy', 'stance-change', 'quiet'),
    ],
  },
};

const kalosDrasna: ChallengeOpponent = {
  name: 'Drasna',
  title: 'Gentle elder of the Kalos League · Dragon',
  image: '/assets/trainers/drasna.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 4],
  note: 'XY roster (Dragalge, Druddigon, Altaria, Noivern) padded with Flygon and Goodra (Kalos pseudo-legendary dragon).',
  team: {
    name: 'Elite Four Drasna',
    members: [
      member('dragalge', ['sludge-bomb', 'dragon-pulse', 'toxic', 'dragon-tail'], 'black-sludge', 'poison-point', 'careful'),
      member('druddigon', ['dragon-claw', 'crunch', 'outrage', 'fire-fang'], 'rocky-helmet', 'rough-skin', 'adamant'),
      member('flygon', ['earthquake', 'dragon-claw', 'rock-slide', 'aerial-ace'], 'expert-belt', 'levitate', 'jolly'),
      member('altaria', ['dragon-dance', 'aerial-ace', 'earthquake', 'dragon-breath'], 'sitrus-berry', 'natural-cure', 'adamant'),
      member('noivern', ['hurricane', 'hyper-voice', 'dragon-pulse', 'flamethrower'], 'sharp-beak', 'infiltrator', 'timid'),
      member('goodra', ['dragon-pulse', 'thunderbolt', 'flamethrower', 'rest'], 'leftovers', 'sap-sipper', 'modest'),
    ],
  },
};

const championDiantha: ChallengeOpponent = {
  name: 'Diantha',
  title: 'Champion of the Kalos League',
  image: '/assets/trainers/diantha.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'XY roster (Hawlucha, Tyrantrum, Aurorus, Gourgeist, Goodra, Gardevoir@Gardevoirite) — a complete canon team, no pads needed.',
  team: {
    name: 'Champion Diantha',
    members: [
      member('hawlucha', ['high-jump-kick', 'flying-press', 'swords-dance', 'aerial-ace'], 'expert-belt', 'unburden', 'adamant'),
      member('tyrantrum', ['head-smash', 'dragon-dance', 'earthquake', 'crunch'], 'sitrus-berry', 'rock-head', 'adamant'),
      member('aurorus', ['ancient-power', 'blizzard', 'thunder-wave', 'hyper-voice'], 'never-melt-ice', 'snow-warning', 'modest'),
      member('gourgeist-average', ['shadow-ball', 'seed-bomb', 'will-o-wisp', 'phantom-force'], 'spell-tag', 'frisk', 'careful'),
      member('goodra', ['dragon-pulse', 'thunderbolt', 'flamethrower', 'rest'], 'leftovers', 'sap-sipper', 'modest'),
      member('gardevoir', ['psychic', 'moonblast', 'calm-mind', 'focus-blast'], 'gardevoirite', 'trace', 'timid'),
    ],
  },
};

// Alola: Sun & Moon Elite Four; the champion slot is SM's own final battle,
// Professor Kukui defending the League he founded (USUM would offer Hau).

const alolaMolayne: ChallengeOpponent = {
  name: 'Molayne',
  title: 'Steel-witted engineer of the Alola League · Steel',
  image: '/assets/trainers/molayne.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 4, 5],
  note: 'SM title-defense roster (Skarmory, Sandslash, Magnezone, Metagross, Dugtrio) padded with Bisharp from Molayne\'s USUM Elite Four roster. Canon Alolan Sandslash/Dugtrio appear as their base species (the dex has no regional forms).',
  team: {
    name: 'Elite Four Molayne',
    members: [
      member('skarmory', ['brave-bird', 'steel-wing', 'spikes', 'roost'], 'leftovers', 'sturdy', 'impish'),
      member('sandslash', ['earthquake', 'slash', 'swords-dance', 'rapid-spin'], 'soft-sand', 'sand-veil', 'adamant'),
      member('magnezone', ['thunderbolt', 'flash-cannon', 'magnet-rise', 'barrier'], 'air-balloon', 'magnet-pull', 'modest'),
      member('bisharp', ['night-slash', 'x-scissor', 'iron-head', 'swords-dance'], 'muscle-band', 'defiant', 'adamant'),
      member('metagross', ['meteor-mash', 'earthquake', 'zen-headbutt', 'bullet-punch'], 'metal-coat', 'clear-body', 'adamant'),
      member('dugtrio', ['earthquake', 'sucker-punch', 'sand-tomb', 'dig'], 'expert-belt', 'arena-trap', 'jolly'),
    ],
  },
};

const alolaOlivia: ChallengeOpponent = {
  name: 'Olivia',
  title: 'Kahuna of stone and runway · Rock',
  image: '/assets/trainers/olivia.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 4, 5],
  note: 'SM League roster (Relicanth, Carbink, Golem, Probopass, Lycanroc) padded with Gigalith from Olivia\'s USUM roster. Canon Alolan Golem appears as its base species.',
  team: {
    name: 'Elite Four Olivia',
    members: [
      member('relicanth', ['rock-slide', 'head-smash', 'aqua-tail', 'yawn'], 'hard-stone', 'rock-head', 'adamant'),
      member('carbink', ['power-gem', 'moonblast', 'reflect', 'light-screen'], 'light-clay', 'clear-body', 'bold'),
      member('golem', ['earthquake', 'stone-edge', 'thunder-punch', 'double-edge'], 'muscle-band', 'rock-head', 'adamant'),
      member('gigalith', ['rock-slide', 'earthquake', 'solar-beam', 'sandstorm'], 'expert-belt', 'sturdy', 'adamant'),
      member('probopass', ['power-gem', 'earth-power', 'magnet-rise', 'thunder-wave'], 'air-balloon', 'magnet-pull', 'careful'),
      member('lycanroc-midday', ['accelerock', 'crunch', 'stone-edge', 'swords-dance'], 'sitrus-berry', 'sand-rush', 'jolly'),
    ],
  },
};

const alolaHala: ChallengeOpponent = {
  name: 'Hala',
  title: 'Kahuna of a thousand fist bumps · Fighting',
  image: '/assets/trainers/hala.png',
  botLevel: 'hard',
  canon: [0, 1, 3, 4, 5],
  note: 'SM League roster (Hariyama, Primeape, Bewear, Poliwrath, Crabominable) padded with Machamp from Hala\'s USUM roster.',
  team: {
    name: 'Elite Four Hala',
    members: [
      member('hariyama', ['close-combat', 'fake-out', 'knock-off', 'bulk-up'], 'expert-belt', 'thick-fat', 'adamant'),
      member('primeape', ['close-combat', 'cross-chop', 'bulk-up', 'seismic-toss'], 'muscle-band', 'vital-spirit', 'jolly'),
      member('machamp', ['close-combat', 'stone-edge', 'dynamic-punch', 'knock-off'], 'choice-band', 'no-guard', 'adamant'),
      member('poliwrath', ['close-combat', 'hypnosis', 'mind-reader', 'dynamic-punch'], 'mystic-water', 'water-absorb', 'adamant'),
      member('bewear', ['superpower', 'thrash', 'pain-split', 'payback'], 'sitrus-berry', 'fluffy', 'adamant'),
      member('crabominable', ['close-combat', 'ice-punch', 'dynamic-punch', 'dizzy-punch'], 'black-belt', 'iron-fist', 'adamant'),
    ],
  },
};

const alolaKahili: ChallengeOpponent = {
  name: 'Kahili',
  title: 'Golf pro of the Alola League · Flying',
  image: '/assets/trainers/kahili.png',
  botLevel: 'hard',
  canon: [0, 1, 3, 4, 5],
  note: 'SM League roster (Skarmory, Crobat, Oricorio, Mandibuzz, Toucannon) padded with Braviary from Kahili\'s USUM roster.',
  team: {
    name: 'Elite Four Kahili',
    members: [
      member('skarmory', ['brave-bird', 'steel-wing', 'spikes', 'roost'], 'rocky-helmet', 'sturdy', 'impish'),
      member('crobat', ['cross-poison', 'air-slash', 'super-fang', 'taunt'], 'poison-barb', 'inner-focus', 'jolly'),
      member('braviary', ['brave-bird', 'superpower', 'rock-slide', 'aerial-ace'], 'expert-belt', 'sheer-force', 'jolly'),
      member('oricorio-baile', ['revelation-dance', 'air-slash', 'teeter-dance', 'quiver-dance'], 'charcoal', 'dancer', 'modest'),
      member('mandibuzz', ['foul-play', 'brave-bird', 'toxic', 'roost'], 'chesto-berry', 'overcoat', 'careful'),
      member('toucannon', ['drill-peck', 'rock-blast', 'bullet-seed', 'aerial-ace'], 'scope-lens', 'skill-link', 'adamant'),
    ],
  },
};

const championKukui: ChallengeOpponent = {
  name: 'Professor Kukui',
  title: 'The Masked Royal, first Champion of Alola',
  image: '/assets/trainers/kukui.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'SM final-battle roster, Incineroar route (Lycanroc, Ninetales, Braviary, Magnezone, Snorlax, Incineroar) — a complete canon team. Canon Alolan Ninetales appears as its base species (so it uses its base-form learnset); the Firium Z crystal has no arena item, so Incineroar holds Charcoal.',
  team: {
    name: 'Professor Kukui',
    members: [
      member('lycanroc-midday', ['accelerock', 'crunch', 'stone-edge', 'swords-dance'], 'expert-belt', 'sand-rush', 'jolly'),
      member('ninetales', ['flamethrower', 'confuse-ray', 'iron-tail', 'body-slam'], 'icy-rock', 'flash-fire', 'modest'),
      member('magnezone', ['thunderbolt', 'flash-cannon', 'magnet-rise', 'barrier'], 'magnet', 'magnet-pull', 'modest'),
      member('snorlax', ['body-slam', 'rest', 'earthquake', 'belly-drum'], 'leftovers', 'thick-fat', 'careful'),
      member('braviary', ['brave-bird', 'superpower', 'rock-slide', 'aerial-ace'], 'sharp-beak', 'sheer-force', 'jolly'),
      member('incineroar', ['flare-blitz', 'darkest-lariat', 'cross-chop', 'bulk-up'], 'charcoal', 'blaze', 'adamant'),
    ],
  },
};

// ---------------------------------------------------------------------------
// Regional Gym gauntlets (canon badge-order rosters): Johto, Hoenn and Sinnoh.

const johtoFalkner: ChallengeOpponent = {
  name: 'Falkner',
  title: 'Violet City Gym Leader · Flying',
  image: '/assets/trainers/falkner.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'HGSS roster (Pidgey, Pidgeotto) padded with Noctowl, Swellow, Honchkrow and Pidgeot from Falkner\'s 16-Badge rematch team.',
  team: {
    name: 'Leader Falkner',
    members: [
      member('pidgey', ['tackle', 'mud-slap', 'gust', 'sand-attack'], 'sitrus-berry', 'keen-eye', 'jolly'),
      member('pidgeotto', ['wing-attack', 'quick-attack', 'twister', 'sand-attack'], 'sharp-beak', 'keen-eye', 'jolly'),
      member('noctowl', ['psychic', 'air-slash', 'hypnosis', 'reflect'], 'twisted-spoon', 'insomnia', 'modest'),
      member('swellow', ['aerial-ace', 'facade', 'agility', 'steel-wing'], 'expert-belt', 'guts', 'jolly'),
      member('honchkrow', ['night-slash', 'drill-peck', 'sucker-punch', 'roost'], 'scope-lens', 'super-luck', 'jolly'),
      member('pidgeot', ['aerial-ace', 'feather-dance', 'sand-attack', 'whirlwind'], 'wide-lens', 'keen-eye', 'jolly'),
    ],
  },
};

const johtoBugsy: ChallengeOpponent = {
  name: 'Bugsy',
  title: 'Azalea Town Gym Leader · Bug',
  image: '/assets/trainers/bugsy.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'HGSS roster (Scyther, Metapod, Kakuna) padded with Scizor, Pinsir and Heracross from Bugsy\'s 16-Badge rematch team.',
  team: {
    name: 'Leader Bugsy',
    members: [
      member('scyther', ['x-scissor', 'aerial-ace', 'agility', 'swords-dance'], 'focus-sash', 'technician', 'jolly'),
      member('metapod', ['harden', 'tackle', 'bug-bite', 'string-shot'], 'sitrus-berry', 'shed-skin', 'careful'),
      member('kakuna', ['harden', 'poison-sting', 'bug-bite', 'iron-defense'], 'shell-bell', 'shed-skin', 'careful'),
      member('scizor', ['bullet-punch', 'x-scissor', 'swords-dance', 'aerial-ace'], 'metal-coat', 'technician', 'adamant'),
      member('pinsir', ['x-scissor', 'stone-edge', 'earthquake', 'swords-dance'], 'muscle-band', 'hyper-cutter', 'adamant'),
      member('heracross', ['megahorn', 'close-combat', 'stone-edge', 'bulk-up'], 'flame-orb', 'guts', 'adamant'),
    ],
  },
};

const johtoWhitney: ChallengeOpponent = {
  name: 'Whitney',
  title: 'Goldenrod City Gym Leader · Normal',
  image: '/assets/trainers/whitney.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'HGSS roster (Clefairy, Miltank) padded with Girafarig, Lickilicky, Clefable (Whitney\'s 16-Badge rematch) and Tauros (her World Tournament team).',
  team: {
    name: 'Leader Whitney',
    members: [
      member('clefairy', ['return', 'minimize', 'metronome', 'bounce'], 'sitrus-berry', 'magic-guard', 'careful'),
      member('miltank', ['body-slam', 'rollout', 'milk-drink', 'attract'], 'lum-berry', 'thick-fat', 'adamant'),
      member('girafarig', ['psychic', 'crunch', 'baton-pass', 'thunderbolt'], 'twisted-spoon', 'early-bird', 'timid'),
      member('lickilicky', ['body-slam', 'power-whip', 'knock-off', 'swords-dance'], 'expert-belt', 'own-tempo', 'adamant'),
      member('clefable', ['moonblast', 'psychic', 'moonlight', 'thunder-wave'], 'shell-bell', 'magic-guard', 'modest'),
      member('tauros', ['earthquake', 'body-slam', 'double-edge', 'swagger'], 'muscle-band', 'intimidate', 'adamant'),
    ],
  },
};

const johtoMorty: ChallengeOpponent = {
  name: 'Morty',
  title: 'Ecruteak City Gym Leader · Ghost',
  image: '/assets/trainers/morty.png',
  botLevel: 'hard',
  canon: [0, 1, 3],
  note: 'HGSS roster (Gastly, Haunter, Gengar, repeated Haunter): the repeated Haunter became Mismagius, and Dusknoir and Sableye from Morty\'s 16-Badge rematch round it out.',
  team: {
    name: 'Leader Morty',
    members: [
      member('gastly', ['shadow-ball', 'hypnosis', 'dream-eater', 'mean-look'], 'focus-sash', 'levitate', 'timid'),
      member('haunter', ['shadow-ball', 'hypnosis', 'sludge-bomb', 'confuse-ray'], 'poison-barb', 'levitate', 'timid'),
      member('mismagius', ['shadow-ball', 'psychic', 'mystical-fire', 'thunder-wave'], 'shell-bell', 'levitate', 'timid'),
      member('gengar', ['shadow-ball', 'hypnosis', 'dream-eater', 'destiny-bond'], 'spell-tag', 'levitate', 'timid'),
      member('dusknoir', ['shadow-punch', 'ice-punch', 'earthquake', 'will-o-wisp'], 'leftovers', 'pressure', 'careful'),
      member('sableye', ['feint-attack', 'knock-off', 'night-shade', 'taunt'], 'expert-belt', 'keen-eye', 'careful'),
    ],
  },
};

const johtoChuck: ChallengeOpponent = {
  name: 'Chuck',
  title: 'Cianwood City Gym Leader · Fighting',
  image: '/assets/trainers/chuck.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'HGSS roster (Primeape, Poliwrath) padded with Medicham, Hitmonchan, Hitmonlee and Machamp from Chuck\'s rematch and World Tournament teams.',
  team: {
    name: 'Leader Chuck',
    members: [
      member('primeape', ['close-combat', 'cross-chop', 'bulk-up', 'seismic-toss'], 'expert-belt', 'vital-spirit', 'jolly'),
      member('poliwrath', ['close-combat', 'hypnosis', 'mind-reader', 'dynamic-punch'], 'mystic-water', 'water-absorb', 'adamant'),
      member('medicham', ['high-jump-kick', 'psychic', 'ice-punch', 'bulk-up'], 'muscle-band', 'pure-power', 'adamant'),
      member('hitmonchan', ['mach-punch', 'thunder-punch', 'ice-punch', 'sky-uppercut'], 'black-belt', 'iron-fist', 'jolly'),
      member('hitmonlee', ['high-jump-kick', 'brick-break', 'facade', 'foresight'], 'choice-band', 'reckless', 'adamant'),
      member('machamp', ['close-combat', 'stone-edge', 'dynamic-punch', 'knock-off'], 'life-orb', 'no-guard', 'adamant'),
    ],
  },
};

const johtoJasmine: ChallengeOpponent = {
  name: 'Jasmine',
  title: 'Olivine City Gym Leader · Steel',
  image: '/assets/trainers/jasmine.png',
  botLevel: 'hard',
  canon: [0, 2],
  note: 'HGSS roster (Magnemite, repeated Magnemite, Steelix): the repeated Magnemite became Magnezone, and Skarmory, Metagross and Empoleon from Jasmine\'s rematch team round it out.',
  team: {
    name: 'Leader Jasmine',
    members: [
      member('magnemite', ['thunderbolt', 'magnet-bomb', 'thunder-wave', 'sonic-boom'], 'magnet', 'sturdy', 'timid'),
      member('magnezone', ['thunderbolt', 'flash-cannon', 'magnet-rise', 'barrier'], 'air-balloon', 'magnet-pull', 'modest'),
      member('skarmory', ['brave-bird', 'steel-wing', 'spikes', 'roost'], 'leftovers', 'sturdy', 'impish'),
      member('metagross', ['meteor-mash', 'earthquake', 'zen-headbutt', 'bullet-punch'], 'metal-coat', 'clear-body', 'adamant'),
      member('empoleon', ['surf', 'ice-beam', 'flash-cannon', 'grass-knot'], 'mystic-water', 'torrent', 'modest'),
      member('steelix', ['earthquake', 'iron-tail', 'crunch', 'dig'], 'hard-stone', 'rock-head', 'impish'),
    ],
  },
};

const johtoPryce: ChallengeOpponent = {
  name: 'Pryce',
  title: 'Mahogany Town Gym Leader · Ice',
  image: '/assets/trainers/pryce.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'HGSS roster (Seel, Dewgong, Piloswine) padded with Glalie, Froslass and Mamoswine from Pryce\'s 16-Badge rematch team.',
  team: {
    name: 'Leader Pryce',
    members: [
      member('seel', ['surf', 'aurora-beam', 'rest', 'body-slam'], 'mystic-water', 'hydration', 'impish'),
      member('dewgong', ['surf', 'ice-beam', 'rest', 'signal-beam'], 'never-melt-ice', 'thick-fat', 'modest'),
      member('piloswine', ['earthquake', 'ice-shard', 'rock-slide', 'blizzard'], 'sitrus-berry', 'thick-fat', 'adamant'),
      member('glalie', ['blizzard', 'protect', 'hail', 'earthquake'], 'icy-rock', 'ice-body', 'timid'),
      member('froslass', ['ice-beam', 'shadow-ball', 'destiny-bond', 'hail'], 'focus-sash', 'snow-cloak', 'timid'),
      member('mamoswine', ['earthquake', 'icicle-crash', 'rock-slide', 'ice-shard'], 'muscle-band', 'thick-fat', 'adamant'),
    ],
  },
};

const johtoClair: ChallengeOpponent = {
  name: 'Clair',
  title: 'Blackthorn City Gym Leader · Dragon',
  image: '/assets/trainers/clair.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 4],
  note: 'HGSS roster (Gyarados, Dragonair, Dragonair, Kingdra): the repeated Dragonair became Charizard, and Aerodactyl and Dragonite from Clair\'s 16-Badge rematch team round it out.',
  team: {
    name: 'Leader Clair',
    members: [
      member('gyarados', ['waterfall', 'ice-fang', 'earthquake', 'dragon-dance'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('dragonair', ['dragon-dance', 'outrage', 'thunder-wave', 'extreme-speed'], 'shell-bell', 'marvel-scale', 'adamant'),
      member('charizard', ['flamethrower', 'dragon-pulse', 'wing-attack', 'slash'], 'charcoal', 'blaze', 'naive'),
      member('aerodactyl', ['rock-slide', 'ancient-power', 'aerial-ace', 'hyper-beam'], 'hard-stone', 'pressure', 'jolly'),
      member('kingdra', ['dragon-pulse', 'surf', 'ice-beam', 'hyper-beam'], 'mystic-water', 'swift-swim', 'modest'),
      member('dragonite', ['outrage', 'hyper-beam', 'wing-attack', 'safeguard'], 'leftovers', 'multiscale', 'adamant'),
    ],
  },
};

// Hoenn: Emerald gym rosters.

const hoennRoxanne: ChallengeOpponent = {
  name: 'Roxanne',
  title: 'Rustboro City Gym Leader · Rock',
  image: '/assets/trainers/roxanne.png',
  botLevel: 'hard',
  canon: [0, 2],
  note: 'Emerald roster (Geodude, repeated Geodude, Nosepass): the repeated Geodude became Golem, and Kabutops, Steelix and Aerodactyl from Roxanne\'s rematches round it out.',
  team: {
    name: 'Leader Roxanne',
    members: [
      member('geodude', ['rock-blast', 'magnitude', 'earthquake', 'defense-curl'], 'hard-stone', 'rock-head', 'impish'),
      member('golem', ['earthquake', 'rock-slide', 'double-edge', 'explosion'], 'rocky-helmet', 'rock-head', 'adamant'),
      member('nosepass', ['power-gem', 'rock-slide', 'thunder-wave', 'earth-power'], 'air-balloon', 'sturdy', 'careful'),
      member('kabutops', ['stone-edge', 'aqua-jet', 'x-scissor', 'swords-dance'], 'muscle-band', 'swift-swim', 'adamant'),
      member('steelix', ['earthquake', 'iron-tail', 'crunch', 'dig'], 'metal-coat', 'rock-head', 'impish'),
      member('aerodactyl', ['rock-slide', 'ancient-power', 'aerial-ace', 'hyper-beam'], 'sharp-beak', 'pressure', 'jolly'),
    ],
  },
};

const hoennBrawly: ChallengeOpponent = {
  name: 'Brawly',
  title: 'Dewford Town Gym Leader · Fighting',
  image: '/assets/trainers/brawly.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Emerald roster (Machop, Meditite, Makuhita) padded with Machamp, Hitmontop and Hariyama from Brawly\'s rematch teams.',
  team: {
    name: 'Leader Brawly',
    members: [
      member('machop', ['low-kick', 'bulk-up', 'rock-slide', 'seismic-toss'], 'black-belt', 'no-guard', 'adamant'),
      member('meditite', ['high-jump-kick', 'psychic', 'bulk-up', 'fake-out'], 'expert-belt', 'pure-power', 'adamant'),
      member('makuhita', ['close-combat', 'fake-out', 'knock-off', 'bulk-up'], 'sitrus-berry', 'thick-fat', 'adamant'),
      member('machamp', ['close-combat', 'stone-edge', 'dynamic-punch', 'knock-off'], 'choice-band', 'no-guard', 'adamant'),
      member('hitmontop', ['triple-kick', 'rapid-spin', 'fake-out', 'close-combat'], 'focus-band', 'technician', 'impish'),
      member('hariyama', ['close-combat', 'fake-out', 'knock-off', 'bulk-up'], 'muscle-band', 'thick-fat', 'adamant'),
    ],
  },
};

const hoennWattson: ChallengeOpponent = {
  name: 'Wattson',
  title: 'Mauville City Gym Leader · Electric',
  image: '/assets/trainers/wattson.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'Emerald roster (Voltorb, Electrike, Magneton, Manectric) padded with Electrode and Ampharos from Wattson\'s rematch teams.',
  team: {
    name: 'Leader Wattson',
    members: [
      member('voltorb', ['thunderbolt', 'sonic-boom', 'explosion', 'double-team'], 'magnet', 'static', 'timid'),
      member('electrike', ['spark', 'thunder-wave', 'bite', 'thunder-fang'], 'shell-bell', 'static', 'jolly'),
      member('magneton', ['thunderbolt', 'metal-sound', 'sonic-boom', 'rain-dance'], 'metal-coat', 'sturdy', 'modest'),
      member('manectric', ['thunderbolt', 'thunder-fang', 'crunch', 'flamethrower'], 'expert-belt', 'lightning-rod', 'timid'),
      member('electrode', ['thunderbolt', 'sonic-boom', 'explosion', 'double-team'], 'lax-incense', 'static', 'timid'),
      member('ampharos', ['thunderbolt', 'discharge', 'power-gem', 'cotton-guard'], 'sitrus-berry', 'static', 'modest'),
    ],
  },
};

const hoennFlannery: ChallengeOpponent = {
  name: 'Flannery',
  title: 'Lavaridge Town Gym Leader · Fire',
  image: '/assets/trainers/flannery.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'Emerald roster (Numel, Slugma, Camerupt, Torkoal) padded with Magcargo and Houndoom from Flannery\'s rematch teams.',
  team: {
    name: 'Leader Flannery',
    members: [
      member('numel', ['earth-power', 'flamethrower', 'amnesia', 'yawn'], 'charcoal', 'simple', 'modest'),
      member('slugma', ['flamethrower', 'earth-power', 'will-o-wisp', 'smog'], 'flame-orb', 'flame-body', 'modest'),
      member('camerupt', ['earth-power', 'flamethrower', 'rock-slide', 'amnesia'], 'hard-stone', 'solid-rock', 'modest'),
      member('torkoal', ['eruption', 'lava-plume', 'protect', 'body-slam'], 'heat-rock', 'white-smoke', 'careful'),
      member('magcargo', ['lava-plume', 'rock-slide', 'body-slam', 'recover'], 'rocky-helmet', 'flame-body', 'bold'),
      member('houndoom', ['crunch', 'flamethrower', 'nasty-plot', 'sludge-bomb'], 'expert-belt', 'early-bird', 'naive'),
    ],
  },
};

const hoennNorman: ChallengeOpponent = {
  name: 'Norman',
  title: 'Petalburg City Gym Leader · Normal',
  image: '/assets/trainers/norman.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'Emerald roster (Spinda, Vigoroth, Linoone, Slaking) padded with Slakoth (Norman\'s own line) and Exploud from his World Tournament team.',
  team: {
    name: 'Leader Norman',
    members: [
      member('spinda', ['feint-attack', 'psybeam', 'teeter-dance', 'hypnosis'], 'expert-belt', 'own-tempo', 'careful'),
      member('vigoroth', ['slash', 'bulk-up', 'knock-off', 'crush-claw'], 'sitrus-berry', 'vital-spirit', 'jolly'),
      member('linoone', ['extreme-speed', 'belly-drum', 'dig', 'grass-knot'], 'silk-scarf', 'quick-feet', 'jolly'),
      member('slakoth', ['slash', 'body-slam', 'amnesia', 'counter'], 'lum-berry', 'truant', 'careful'),
      member('exploud', ['hyper-voice', 'earthquake', 'crunch', 'flamethrower'], 'muscle-band', 'soundproof', 'modest'),
      member('slaking', ['giga-impact', 'earthquake', 'knock-off', 'bulk-up'], 'life-orb', 'truant', 'adamant'),
    ],
  },
};

const hoennWinona: ChallengeOpponent = {
  name: 'Winona',
  title: 'Fortree City Gym Leader · Flying',
  image: '/assets/trainers/winona.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Emerald roster (Swablu, Tropius, Pelipper, Skarmory, Altaria) padded with Swellow from Winona\'s Ruby/Sapphire roster.',
  team: {
    name: 'Leader Winona',
    members: [
      member('swablu', ['aerial-ace', 'dragon-breath', 'sing', 'safeguard'], 'sitrus-berry', 'natural-cure', 'careful'),
      member('tropius', ['leaf-storm', 'air-slash', 'earthquake', 'sunny-day'], 'miracle-seed', 'harvest', 'modest'),
      member('pelipper', ['hurricane', 'surf', 'roost', 'u-turn'], 'mystic-water', 'drizzle', 'careful'),
      member('skarmory', ['brave-bird', 'steel-wing', 'spikes', 'roost'], 'rocky-helmet', 'sturdy', 'impish'),
      member('altaria', ['dragon-dance', 'aerial-ace', 'earthquake', 'dragon-breath'], 'sharp-beak', 'natural-cure', 'adamant'),
      member('swellow', ['aerial-ace', 'facade', 'agility', 'steel-wing'], 'expert-belt', 'guts', 'jolly'),
    ],
  },
};

// Tate & Liza are canon twin leaders who fight doubles; the arena is singles,
// so the Mossdeep Gym gets two ladder slots — Tate (Solrock) and Liza
// (Lunatone), each with their World Tournament partner teams' pads.

const hoennTate: ChallengeOpponent = {
  name: 'Tate',
  title: 'Mossdeep City Gym Leader (twin brother) · Psychic',
  image: '/assets/trainers/tate.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Emerald gym roster (Claydol, Xatu, Solrock) padded with Chimecho, Grumpig and Gallade from Tate\'s World Tournament team.',
  team: {
    name: 'Leader Tate',
    members: [
      member('claydol', ['psychic', 'earthquake', 'reflect', 'cosmic-power'], 'twisted-spoon', 'levitate', 'bold'),
      member('xatu', ['psychic', 'confuse-ray', 'u-turn', 'aerial-ace'], 'sitrus-berry', 'early-bird', 'timid'),
      member('solrock', ['psychic', 'earthquake', 'rock-slide', 'cosmic-power'], 'hard-stone', 'levitate', 'bold'),
      member('chimecho', ['psychic', 'heal-pulse', 'light-screen', 'healing-wish'], 'light-clay', 'levitate', 'careful'),
      member('grumpig', ['psychic', 'confuse-ray', 'power-gem', 'shadow-ball'], 'big-root', 'own-tempo', 'modest'),
      member('gallade', ['psycho-cut', 'close-combat', 'swords-dance', 'zen-headbutt'], 'muscle-band', 'steadfast', 'adamant'),
    ],
  },
};

const hoennLiza: ChallengeOpponent = {
  name: 'Liza',
  title: 'Mossdeep City Gym Leader (twin sister) · Psychic',
  image: '/assets/trainers/liza.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Emerald gym roster (Lunatone, Xatu, Claydol) padded with Chimecho, Grumpig and Gardevoir from Liza\'s World Tournament team.',
  team: {
    name: 'Leader Liza',
    members: [
      member('lunatone', ['psychic', 'earth-power', 'rock-slide', 'cosmic-power'], 'twisted-spoon', 'levitate', 'bold'),
      member('xatu', ['psychic', 'confuse-ray', 'u-turn', 'aerial-ace'], 'sitrus-berry', 'early-bird', 'timid'),
      member('claydol', ['psychic', 'earthquake', 'reflect', 'cosmic-power'], 'hard-stone', 'levitate', 'bold'),
      member('chimecho', ['psychic', 'heal-pulse', 'light-screen', 'healing-wish'], 'light-clay', 'levitate', 'careful'),
      member('grumpig', ['psychic', 'confuse-ray', 'power-gem', 'shadow-ball'], 'big-root', 'own-tempo', 'modest'),
      member('gardevoir', ['psychic', 'calm-mind', 'focus-blast', 'shadow-ball'], 'lum-berry', 'trace', 'timid'),
    ],
  },
};

const hoennJuan: ChallengeOpponent = {
  name: 'Juan',
  title: 'Sootopolis City Gym Leader · Water',
  image: '/assets/trainers/juan.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4],
  note: 'Emerald roster (Luvdisc, Whiscash, Sealeo, Crawdaunt, Kingdra) padded with Politoed from Juan\'s rematch team.',
  team: {
    name: 'Leader Juan',
    members: [
      member('luvdisc', ['sweet-kiss', 'flail', 'attract', 'agility'], 'sitrus-berry', 'swift-swim', 'timid'),
      member('whiscash', ['earthquake', 'water-pulse', 'zen-headbutt', 'blizzard'], 'mystic-water', 'oblivious', 'careful'),
      member('sealeo', ['ice-ball', 'aurora-beam', 'hail', 'body-slam'], 'never-melt-ice', 'thick-fat', 'impish'),
      member('crawdaunt', ['crabhammer', 'knock-off', 'x-scissor', 'swords-dance'], 'razor-claw', 'hyper-cutter', 'adamant'),
      member('kingdra', ['dragon-pulse', 'surf', 'ice-beam', 'dragon-breath'], 'dragon-fang', 'swift-swim', 'modest'),
      member('politoed', ['surf', 'ice-beam', 'hail', 'perish-song'], 'damp-rock', 'drizzle', 'modest'),
    ],
  },
};

// Sinnoh: Platinum gym rosters.

const sinnohRoark: ChallengeOpponent = {
  name: 'Roark',
  title: 'Oreburgh City Gym Leader · Rock',
  image: '/assets/trainers/roark.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Geodude, Onix, Cranidos) padded with Golem, Probopass and Rampardos from Roark\'s rematch team.',
  team: {
    name: 'Leader Roark',
    members: [
      member('geodude', ['rock-blast', 'magnitude', 'earthquake', 'defense-curl'], 'hard-stone', 'rock-head', 'impish'),
      member('onix', ['rock-tomb', 'bind', 'earthquake', 'iron-tail'], 'metal-coat', 'sturdy', 'jolly'),
      member('cranidos', ['headbutt', 'rock-slide', 'zen-headbutt', 'earthquake'], 'muscle-band', 'sheer-force', 'adamant'),
      member('golem', ['earthquake', 'rock-slide', 'double-edge', 'explosion'], 'rocky-helmet', 'rock-head', 'adamant'),
      member('probopass', ['power-gem', 'earth-power', 'magnet-rise', 'thunder-wave'], 'air-balloon', 'sturdy', 'careful'),
      member('rampardos', ['head-smash', 'zen-headbutt', 'earthquake', 'rock-slide'], 'expert-belt', 'sheer-force', 'adamant'),
    ],
  },
};

const sinnohGardenia: ChallengeOpponent = {
  name: 'Gardenia',
  title: 'Eterna City Gym Leader · Grass',
  image: '/assets/trainers/gardenia.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Turtwig, Cherrim, Roserade) padded with Cherubi (her Diamond/Pearl roster), Bellossom and Torterra from her rematch team.',
  team: {
    name: 'Leader Gardenia',
    members: [
      member('turtwig', ['razor-leaf', 'synthesis', 'bite', 'reflect'], 'miracle-seed', 'overgrow', 'careful'),
      member('cherrim', ['petal-dance', 'sunny-day', 'leech-seed', 'magical-leaf'], 'power-herb', 'flower-gift', 'modest'),
      member('roserade', ['energy-ball', 'sludge-bomb', 'shadow-ball', 'grass-knot'], 'black-sludge', 'poison-point', 'modest'),
      member('cherubi', ['draining-kiss', 'magical-leaf', 'sunny-day', 'growth'], 'big-root', 'chlorophyll', 'modest'),
      member('bellossom', ['petal-dance', 'dazzling-gleam', 'sunny-day', 'solar-beam'], 'shell-bell', 'chlorophyll', 'modest'),
      member('torterra', ['earthquake', 'wood-hammer', 'stone-edge', 'synthesis'], 'muscle-band', 'overgrow', 'adamant'),
    ],
  },
};

const sinnohFantina: ChallengeOpponent = {
  name: 'Fantina',
  title: 'Hearthome City Gym Leader · Ghost',
  image: '/assets/trainers/fantina.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Duskull, Haunter, Mismagius) padded with Drifblim and Gengar from her Diamond/Pearl roster, plus Dusknoir (the evolution of her Duskull).',
  team: {
    name: 'Leader Fantina',
    members: [
      member('duskull', ['shadow-ball', 'will-o-wisp', 'future-sight', 'confuse-ray'], 'spell-tag', 'levitate', 'careful'),
      member('haunter', ['shadow-ball', 'hypnosis', 'sludge-bomb', 'confuse-ray'], 'poison-barb', 'levitate', 'timid'),
      member('mismagius', ['shadow-ball', 'psychic', 'mystical-fire', 'thunder-wave'], 'twisted-spoon', 'levitate', 'timid'),
      member('drifblim', ['shadow-ball', 'air-slash', 'baton-pass', 'silver-wind'], 'sitrus-berry', 'unburden', 'bold'),
      member('gengar', ['shadow-ball', 'hypnosis', 'dream-eater', 'destiny-bond'], 'shell-bell', 'levitate', 'timid'),
      member('dusknoir', ['shadow-punch', 'ice-punch', 'earthquake', 'will-o-wisp'], 'leftovers', 'pressure', 'careful'),
    ],
  },
};

const sinnohMaylene: ChallengeOpponent = {
  name: 'Maylene',
  title: 'Veilstone City Gym Leader · Fighting',
  image: '/assets/trainers/maylene.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Meditite, Machoke, Lucario) padded with Machamp, Medicham and Breloom from Maylene\'s rematch team.',
  team: {
    name: 'Leader Maylene',
    members: [
      member('meditite', ['high-jump-kick', 'psychic', 'bulk-up', 'fake-out'], 'expert-belt', 'pure-power', 'adamant'),
      member('machoke', ['dynamic-punch', 'earthquake', 'bulk-up', 'rock-slide'], 'black-belt', 'no-guard', 'adamant'),
      member('lucario', ['aura-sphere', 'close-combat', 'dragon-pulse', 'extreme-speed'], 'life-orb', 'steadfast', 'adamant'),
      member('machamp', ['close-combat', 'stone-edge', 'dynamic-punch', 'knock-off'], 'assault-vest', 'no-guard', 'adamant'),
      member('medicham', ['high-jump-kick', 'psychic', 'ice-punch', 'bulk-up'], 'muscle-band', 'pure-power', 'adamant'),
      member('breloom', ['seed-bomb', 'mach-punch', 'spore', 'swords-dance'], 'toxic-orb', 'poison-heal', 'jolly'),
    ],
  },
};

const sinnohCrasherWake: ChallengeOpponent = {
  name: 'Crasher Wake',
  title: 'Pastoria City Gym Leader · Water',
  image: '/assets/trainers/crasherwake.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Gyarados, Quagsire, Floatzel) padded with Sharpedo, Ludicolo and Politoed from Crasher Wake\'s rematch team.',
  team: {
    name: 'Leader Crasher Wake',
    members: [
      member('gyarados', ['waterfall', 'ice-fang', 'earthquake', 'dragon-dance'], 'sitrus-berry', 'intimidate', 'adamant'),
      member('quagsire', ['earthquake', 'surf', 'yawn', 'rain-dance'], 'mystic-water', 'water-absorb', 'bold'),
      member('floatzel', ['aqua-jet', 'ice-fang', 'crunch', 'bulk-up'], 'expert-belt', 'swift-swim', 'adamant'),
      member('sharpedo', ['crunch', 'waterfall', 'ice-beam', 'protect'], 'life-orb', 'rough-skin', 'adamant'),
      member('ludicolo', ['surf', 'ice-beam', 'rain-dance', 'energy-ball'], 'miracle-seed', 'swift-swim', 'modest'),
      member('politoed', ['surf', 'ice-beam', 'hail', 'perish-song'], 'damp-rock', 'drizzle', 'modest'),
    ],
  },
};

const sinnohByron: ChallengeOpponent = {
  name: 'Byron',
  title: 'Canalave City Gym Leader · Steel',
  image: '/assets/trainers/byron.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'Platinum roster (Magneton, Steelix, Bastiodon) padded with Skarmory, Magnezone and Aggron from Byron\'s rematch team.',
  team: {
    name: 'Leader Byron',
    members: [
      member('magneton', ['thunderbolt', 'metal-sound', 'sonic-boom', 'rain-dance'], 'magnet', 'sturdy', 'modest'),
      member('steelix', ['earthquake', 'iron-tail', 'crunch', 'dig'], 'hard-stone', 'rock-head', 'impish'),
      member('bastiodon', ['iron-head', 'stone-edge', 'protect', 'metal-burst'], 'air-balloon', 'sturdy', 'impish'),
      member('skarmory', ['brave-bird', 'steel-wing', 'spikes', 'roost'], 'leftovers', 'sturdy', 'impish'),
      member('magnezone', ['thunderbolt', 'flash-cannon', 'magnet-rise', 'barrier'], 'metal-coat', 'magnet-pull', 'modest'),
      member('aggron', ['earthquake', 'rock-slide', 'iron-tail', 'double-edge'], 'muscle-band', 'rock-head', 'adamant'),
    ],
  },
};

const sinnohCandice: ChallengeOpponent = {
  name: 'Candice',
  title: 'Snowpoint City Gym Leader · Ice',
  image: '/assets/trainers/candice.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'Platinum roster (Sneasel, Piloswine, Abomasnow, Froslass) padded with Weavile and Mamoswine from Candice\'s rematch team.',
  team: {
    name: 'Leader Candice',
    members: [
      member('sneasel', ['ice-shard', 'aerial-ace', 'swords-dance', 'low-kick'], 'focus-sash', 'inner-focus', 'jolly'),
      member('piloswine', ['earthquake', 'ice-shard', 'rock-slide', 'blizzard'], 'sitrus-berry', 'thick-fat', 'adamant'),
      member('abomasnow', ['blizzard', 'wood-hammer', 'ice-shard', 'hail'], 'icy-rock', 'snow-warning', 'modest'),
      member('froslass', ['ice-beam', 'shadow-ball', 'destiny-bond', 'hail'], 'wide-lens', 'snow-cloak', 'timid'),
      member('weavile', ['night-slash', 'ice-shard', 'low-kick', 'aerial-ace'], 'expert-belt', 'pressure', 'jolly'),
      member('mamoswine', ['earthquake', 'icicle-crash', 'rock-slide', 'ice-shard'], 'muscle-band', 'thick-fat', 'adamant'),
    ],
  },
};

const sinnohVolkner: ChallengeOpponent = {
  name: 'Volkner',
  title: 'Sunyshore City Gym Leader · Electric',
  image: '/assets/trainers/volkner.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'Platinum roster (Jolteon, Raichu, Luxray, Electivire) padded with Lanturn and Octillery from Volkner\'s Diamond/Pearl roster.',
  team: {
    name: 'Leader Volkner',
    members: [
      member('jolteon', ['thunderbolt', 'thunder-wave', 'quick-attack', 'shadow-ball'], 'magnet', 'volt-absorb', 'timid'),
      member('raichu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'surf'], 'sitrus-berry', 'static', 'timid'),
      member('luxray', ['crunch', 'thunder-fang', 'wild-charge', 'ice-fang'], 'muscle-band', 'guts', 'adamant'),
      member('electivire', ['thunder-punch', 'ice-punch', 'cross-chop', 'psychic'], 'expert-belt', 'vital-spirit', 'naive'),
      member('lanturn', ['surf', 'thunderbolt', 'ice-beam', 'thunder-wave'], 'mystic-water', 'volt-absorb', 'modest'),
      member('octillery', ['surf', 'ice-beam', 'octazooka', 'bullet-seed'], 'scope-lens', 'sniper', 'modest'),
    ],
  },
};

// ---------------------------------------------------------------------------
// Regional Gym circuits: Galar (Sword's canon 8-badge path) and Paldea.

const galarMilo: ChallengeOpponent = {
  name: 'Milo',
  title: 'Turffield Stadium Gym Leader · Grass',
  image: '/assets/trainers/milo.png',
  botLevel: 'hard',
  canon: [0, 1],
  note: 'SwSh roster (Gossifleur, Eldegoss) padded with Wooloo (Milo\'s own farm stock) and Shiftry, Bellossom, Flapple from his Wyndon champion-tournament roster (Sword); Cherrim was cut.',
  team: {
    name: 'Gym Leader Milo',
    members: [
      member('gossifleur', ['razor-leaf', 'magical-leaf', 'sweet-scent', 'rapid-spin'], 'miracle-seed', 'regenerator', 'careful'),
      member('eldegoss', ['pollen-puff', 'cotton-guard', 'leaf-storm', 'protect'], 'leftovers', 'regenerator', 'careful'),
      member('wooloo', ['cotton-guard', 'double-kick', 'headbutt', 'defense-curl'], 'sitrus-berry', 'fluffy', 'impish'),
      member('shiftry', ['leaf-storm', 'nasty-plot', 'knock-off', 'dark-pulse'], 'expert-belt', 'chlorophyll', 'timid'),
      member('bellossom', ['petal-dance', 'dazzling-gleam', 'sunny-day', 'solar-beam'], 'power-herb', 'chlorophyll', 'careful'),
      member('flapple', ['dragon-rush', 'grav-apple', 'acrobatics', 'solar-beam'], 'lum-berry', 'ripen', 'adamant'),
    ],
  },
};

const galarNessa: ChallengeOpponent = {
  name: 'Nessa',
  title: 'Hulbury Stadium Gym Leader · Water',
  image: '/assets/trainers/nessa.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'SwSh roster (Goldeen, Arrokuda, Drednaw) padded with Golisopod, Pelipper and Barraskewda from Nessa\'s Wyndon champion-tournament roster.',
  team: {
    name: 'Gym Leader Nessa',
    members: [
      member('goldeen', ['waterfall', 'horn-attack', 'agility', 'megahorn'], 'mystic-water', 'swift-swim', 'jolly'),
      member('arrokuda', ['aqua-jet', 'agility', 'dive', 'thrash'], 'sharp-beak', 'swift-swim', 'jolly'),
      member('drednaw', ['rock-slide', 'liquidation', 'crunch', 'headbutt'], 'muscle-band', 'strong-jaw', 'adamant'),
      member('golisopod', ['first-impression', 'liquidation', 'aqua-jet', 'swords-dance'], 'assault-vest', 'emergency-exit', 'adamant'),
      member('pelipper', ['hurricane', 'surf', 'roost', 'u-turn'], 'damp-rock', 'drizzle', 'careful'),
      member('barraskewda', ['liquidation', 'aqua-jet', 'bite', 'drill-run'], 'expert-belt', 'swift-swim', 'jolly'),
    ],
  },
};

const galarKabu: ChallengeOpponent = {
  name: 'Kabu',
  title: 'Motostoke Stadium Gym Leader · Fire',
  image: '/assets/trainers/kabu.png',
  botLevel: 'hard',
  canon: [0, 1, 5],
  note: 'SwSh roster (Ninetales, Arcanine, Centiskorch) padded with Torkoal, Salazzle and Heatmor from Kabu\'s Wyndon champion-tournament roster.',
  team: {
    name: 'Gym Leader Kabu',
    members: [
      member('ninetales', ['flamethrower', 'will-o-wisp', 'solar-beam', 'sunny-day'], 'charcoal', 'flash-fire', 'modest'),
      member('salazzle', ['flamethrower', 'sludge-bomb', 'fake-out', 'toxic'], 'black-sludge', 'corrosion', 'modest'),
      member('arcanine', ['flare-blitz', 'extreme-speed', 'crunch', 'morning-sun'], 'expert-belt', 'intimidate', 'adamant'),
      member('heatmor', ['scorching-sands', 'slash', 'bind', 'hone-claws'], 'muscle-band', 'gluttony', 'adamant'),
      member('torkoal', ['eruption', 'lava-plume', 'protect', 'body-slam'], 'heat-rock', 'white-smoke', 'careful'),
      member('centiskorch', ['fire-lash', 'coil', 'bug-buzz', 'flare-blitz'], 'white-herb', 'flash-fire', 'adamant'),
    ],
  },
};

const galarBea: ChallengeOpponent = {
  name: 'Bea',
  title: 'Stow-on-Side Stadium Gym Leader · Fighting',
  image: '/assets/trainers/bea.png',
  botLevel: 'hard',
  canon: [0, 2, 4, 5],
  note: 'Sword roster (Hitmontop, Pangoro, Sirfetch\'d, Machamp) padded with Falinks and Lucario (Galar-dex Fighting types).',
  team: {
    name: 'Gym Leader Bea',
    members: [
      member('hitmontop', ['triple-kick', 'rapid-spin', 'fake-out', 'close-combat'], 'focus-sash', 'technician', 'impish'),
      member('falinks', ['iron-head', 'close-combat', 'first-impression', 'bulk-up'], 'muscle-band', 'battle-armor', 'adamant'),
      member('pangoro', ['night-slash', 'hammer-arm', 'darkest-lariat', 'bulk-up'], 'expert-belt', 'iron-fist', 'adamant'),
      member('lucario', ['aura-sphere', 'close-combat', 'extreme-speed', 'swords-dance'], 'life-orb', 'inner-focus', 'adamant'),
      member('sirfetchd', ['close-combat', 'brave-bird', 'leaf-blade', 'iron-defense'], 'scope-lens', 'scrappy', 'adamant'),
      member('machamp', ['close-combat', 'stone-edge', 'dynamic-punch', 'knock-off'], 'choice-band', 'no-guard', 'adamant'),
    ],
  },
};

const galarOpal: ChallengeOpponent = {
  name: 'Opal',
  title: 'Ballonlea Stadium Gym Leader · Fairy',
  image: '/assets/trainers/opal.png',
  botLevel: 'hard',
  canon: [0, 1, 4, 5],
  note: 'SwSh roster (Weezing, Mawile, Togekiss, Alcremie) padded with Hatterene and Mimikyu (Galar-dex Fairy types). Canon Galarian Weezing appears as its base species.',
  team: {
    name: 'Gym Leader Opal',
    members: [
      member('weezing', ['sludge-bomb', 'clear-smog', 'will-o-wisp', 'heat-wave'], 'black-sludge', 'levitate', 'careful'),
      member('mawile', ['play-rough', 'sucker-punch', 'iron-head', 'swords-dance'], 'muscle-band', 'sheer-force', 'adamant'),
      member('hatterene', ['psychic', 'dazzling-gleam', 'mystical-fire', 'calm-mind'], 'life-orb', 'magic-bounce', 'modest'),
      member('mimikyu-disguised', ['shadow-claw', 'play-rough', 'swords-dance', 'shadow-sneak'], 'spell-tag', 'disguise', 'adamant'),
      member('togekiss', ['air-slash', 'dazzling-gleam', 'nasty-plot', 'roost'], 'lum-berry', 'serene-grace', 'modest'),
      member('alcremie', ['dazzling-gleam', 'decorate', 'recover', 'sweet-scent'], 'leftovers', 'aroma-veil', 'careful'),
    ],
  },
};

const galarGordie: ChallengeOpponent = {
  name: 'Gordie',
  title: 'Circhester Stadium Gym Leader · Rock',
  image: '/assets/trainers/gordie.png',
  botLevel: 'hard',
  canon: [0, 1, 3, 4],
  note: 'Sword roster (Barbaracle, Shuckle, Stonjourner, Coalossal) padded with Tyranitar (his Wyndon champion-tournament roster) and Gigalith (Rock flavor).',
  team: {
    name: 'Gym Leader Gordie',
    members: [
      member('barbaracle', ['stone-edge', 'razor-shell', 'cross-chop', 'stealth-rock'], 'expert-belt', 'tough-claws', 'adamant'),
      member('shuckle', ['toxic', 'stealth-rock', 'power-split', 'stone-edge'], 'leftovers', 'sturdy', 'bold'),
      member('tyranitar', ['stone-edge', 'crunch', 'earthquake', 'dragon-dance'], 'sitrus-berry', 'sand-stream', 'adamant'),
      member('stonjourner', ['rock-slide', 'earthquake', 'rock-tomb', 'block'], 'life-orb', 'power-spot', 'adamant'),
      member('coalossal', ['rock-slide', 'flamethrower', 'solar-beam', 'will-o-wisp'], 'charcoal', 'steam-engine', 'careful'),
      member('gigalith', ['rock-slide', 'earthquake', 'solar-beam', 'stone-edge'], 'muscle-band', 'sturdy', 'adamant'),
    ],
  },
};

const galarPiers: ChallengeOpponent = {
  name: 'Piers',
  title: 'Spikemuth Gym Leader · Dark',
  image: '/assets/trainers/piers.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 4],
  note: 'SwSh roster (Scrafty, Malamar, Skuntank, Obstagoon) padded with Toxtricity (Low Key in canon; base form in the dex) and Morpeko, Spikemuth\'s music-and-snacks flavor.',
  team: {
    name: 'Gym Leader Piers',
    members: [
      member('scrafty', ['crunch', 'drain-punch', 'dragon-dance', 'facade'], 'leftovers', 'shed-skin', 'adamant'),
      member('morpeko-full-belly', ['aura-wheel', 'nasty-plot', 'rapid-spin', 'fake-out'], 'expert-belt', 'hunger-switch', 'jolly'),
      member('malamar', ['superpower', 'throat-chop', 'foul-play', 'psycho-cut'], 'muscle-band', 'contrary', 'adamant'),
      member('toxtricity-amped', ['overdrive', 'boomburst', 'sludge-bomb', 'snarl'], 'magnet', 'punk-rock', 'timid'),
      member('skuntank', ['dark-pulse', 'flamethrower', 'toxic', 'crunch'], 'poison-barb', 'stench', 'careful'),
      member('obstagoon', ['obstruct', 'night-slash', 'throat-chop', 'double-edge'], 'black-glasses', 'reckless', 'adamant'),
    ],
  },
};

const galarRaihan: ChallengeOpponent = {
  name: 'Raihan',
  title: 'Hammerlocke Stadium Gym Leader · Dragon',
  image: '/assets/trainers/raihan.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 5],
  note: 'SwSh roster (Gigalith, Flygon, Sandaconda, Duraludon) padded with Torkoal and Goodra from Raihan\'s Wyndon second-battle roster.',
  team: {
    name: 'Gym Leader Raihan',
    members: [
      member('gigalith', ['rock-slide', 'earthquake', 'solar-beam', 'stone-edge'], 'expert-belt', 'sturdy', 'adamant'),
      member('flygon', ['earthquake', 'dragon-claw', 'rock-slide', 'aerial-ace'], 'scope-lens', 'levitate', 'jolly'),
      member('sandaconda', ['glare', 'sand-tomb', 'coil', 'earthquake'], 'muscle-band', 'sand-spit', 'careful'),
      member('torkoal', ['eruption', 'lava-plume', 'protect', 'body-slam'], 'heat-rock', 'white-smoke', 'careful'),
      member('goodra', ['dragon-pulse', 'thunderbolt', 'flamethrower', 'rest'], 'lum-berry', 'sap-sipper', 'careful'),
      member('duraludon', ['draco-meteor', 'flash-cannon', 'thunderbolt', 'steel-beam'], 'choice-specs', 'light-metal', 'timid'),
    ],
  },
};

const championLeon: ChallengeOpponent = {
  name: 'Leon',
  title: 'Champion of Galar, unbeaten king',
  image: '/assets/trainers/leon.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'SwSh champion roster, Grookey route (Aegislash, Dragapult, Haxorus, Seismitoad, Cinderace, Charizard) — a complete canon team, no pads needed.',
  team: {
    name: 'Champion Leon',
    members: [
      member('aegislash-shield', ['kings-shield', 'shadow-ball', 'sacred-sword', 'flash-cannon'], 'weakness-policy', 'stance-change', 'quiet'),
      member('dragapult', ['dragon-darts', 'phantom-force', 'fire-blast', 'thunderbolt'], 'expert-belt', 'clear-body', 'timid'),
      member('haxorus', ['dragon-dance', 'earthquake', 'dragon-claw', 'iron-head'], 'lum-berry', 'mold-breaker', 'adamant'),
      member('seismitoad', ['earth-power', 'liquidation', 'sludge-bomb', 'rain-dance'], 'muscle-band', 'water-absorb', 'careful'),
      member('cinderace', ['pyro-ball', 'high-jump-kick', 'sucker-punch', 'bulk-up'], 'life-orb', 'blaze', 'jolly'),
      member('charizard', ['fire-blast', 'dragon-claw', 'air-slash', 'solar-beam'], 'charizardite-y', 'blaze', 'naive'),
    ],
  },
};

// Paldea: Scarlet & Violet Victory Road gym leaders + Champion Geeta.

const paldeaKaty: ChallengeOpponent = {
  name: 'Katy',
  title: 'Cortondo Gym Leader · Bug',
  image: '/assets/trainers/katy.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'SV roster (Nymble, Tarountula, Teddiursa) padded with Lokix, Spidops and Heracross from Katy\'s rematch team.',
  team: {
    name: 'Gym Leader Katy',
    members: [
      member('nymble', ['pounce', 'agility', 'sucker-punch', 'take-down'], 'focus-sash', 'swarm', 'jolly'),
      member('tarountula', ['struggle-bug', 'tackle', 'string-shot', 'bug-bite'], 'sitrus-berry', 'insomnia', 'careful'),
      member('teddiursa', ['facade', 'crunch', 'bulk-up', 'play-rough'], 'flame-orb', 'quick-feet', 'adamant'),
      member('lokix', ['first-impression', 'swords-dance', 'bug-buzz', 'lunge'], 'muscle-band', 'swarm', 'adamant'),
      member('spidops', ['circle-throw', 'sticky-web', 'struggle-bug', 'sucker-punch'], 'expert-belt', 'stakeout', 'careful'),
      member('heracross', ['megahorn', 'close-combat', 'stone-edge', 'bulk-up'], 'black-belt', 'guts', 'adamant'),
    ],
  },
};

const paldeaBrassius: ChallengeOpponent = {
  name: 'Brassius',
  title: 'Artazon Gym Leader · Grass',
  image: '/assets/trainers/brassius.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'SV roster (Petilil, Smoliv, Sudowoodo) padded with Lilligant, Dolliv and Arboliva (their own evolution lines / Brassius\'s rematch roster).',
  team: {
    name: 'Gym Leader Brassius',
    members: [
      member('petilil', ['sleep-powder', 'giga-drain', 'magical-leaf', 'sunny-day'], 'miracle-seed', 'chlorophyll', 'timid'),
      member('smoliv', ['razor-leaf', 'seed-bomb', 'bullet-seed', 'sunny-day'], 'big-root', 'early-bird', 'careful'),
      member('sudowoodo', ['rock-slide', 'hammer-arm', 'mimic', 'sucker-punch'], 'hard-stone', 'rock-head', 'adamant'),
      member('lilligant', ['quiver-dance', 'petal-dance', 'giga-drain', 'magical-leaf'], 'power-herb', 'chlorophyll', 'timid'),
      member('dolliv', ['razor-leaf', 'sunny-day', 'seed-bomb', 'energy-ball'], 'lum-berry', 'early-bird', 'careful'),
      member('arboliva', ['giga-drain', 'energy-ball', 'hyper-voice', 'protect'], 'leftovers', 'seed-sower', 'careful'),
    ],
  },
};

const paldeaIono: ChallengeOpponent = {
  name: 'Iono',
  title: 'Levincia Gym Leader · Electric',
  image: '/assets/trainers/iono.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'SV roster (Wattrel, Bellibolt, Luxio, Mismagius) padded with Kilowattrel and Luxray (their own evolution lines / Iono\'s rematch roster).',
  team: {
    name: 'Gym Leader Iono',
    members: [
      member('wattrel', ['spark', 'agility', 'tailwind', 'charge-beam'], 'magnet', 'wind-power', 'timid'),
      member('bellibolt', ['thunderbolt', 'muddy-water', 'slack-off', 'electric-terrain'], 'leftovers', 'electromorphosis', 'careful'),
      member('luxio', ['spark', 'bite', 'charge-beam', 'thunder-fang'], 'expert-belt', 'intimidate', 'careful'),
      member('mismagius', ['shadow-ball', 'psychic', 'mystical-fire', 'thunder-wave'], 'spell-tag', 'levitate', 'timid'),
      member('kilowattrel', ['thunderbolt', 'hurricane', 'tailwind', 'discharge'], 'sharp-beak', 'volt-absorb', 'timid'),
      member('luxray', ['crunch', 'thunder-fang', 'wild-charge', 'ice-fang'], 'muscle-band', 'guts', 'adamant'),
    ],
  },
};

const paldeaKofu: ChallengeOpponent = {
  name: 'Kofu',
  title: 'Cascarrafa Gym Leader · Water',
  image: '/assets/trainers/kofu.png',
  botLevel: 'hard',
  canon: [0, 1, 2],
  note: 'SV roster (Veluza, Wugtrio, Crabominable) padded with Pelipper and Clawitzer from Kofu\'s rematch team, plus Dondozo (Paldea\'s big Water, Kofu flavor).',
  team: {
    name: 'Gym Leader Kofu',
    members: [
      member('veluza', ['aqua-cutter', 'psycho-cut', 'fillet-away', 'surf'], 'mystic-water', 'mold-breaker', 'adamant'),
      member('wugtrio', ['liquidation', 'dig', 'muddy-water', 'throat-chop'], 'muscle-band', 'gooey', 'adamant'),
      member('crabominable', ['close-combat', 'ice-punch', 'dynamic-punch', 'dizzy-punch'], 'black-belt', 'iron-fist', 'adamant'),
      member('pelipper', ['hurricane', 'surf', 'roost', 'u-turn'], 'damp-rock', 'drizzle', 'careful'),
      member('clawitzer', ['aura-sphere', 'water-pulse', 'dragon-pulse', 'heal-pulse'], 'wise-glasses', 'mega-launcher', 'modest'),
      member('dondozo', ['waterfall', 'yawn', 'earthquake', 'rest'], 'leftovers', 'oblivious', 'careful'),
    ],
  },
};

const paldeaLarry: ChallengeOpponent = {
  name: 'Larry',
  title: 'Medali Gym Leader · Normal',
  image: '/assets/trainers/larry.png',
  botLevel: 'hard',
  canon: [0, 1, 5],
  note: 'SV roster (Komala, Dudunsparce, Staraptor) padded with Oinkologne and Braviary from Larry\'s own rosters, plus Flamigo (his Elite Four team).',
  team: {
    name: 'Gym Leader Larry',
    members: [
      member('komala', ['wood-hammer', 'earthquake', 'rapid-spin', 'bulk-up'], 'sitrus-berry', 'comatose', 'adamant'),
      member('oinkologne-male', ['double-edge', 'yawn', 'body-slam', 'headbutt'], 'expert-belt', 'thick-fat', 'adamant'),
      member('dudunsparce-two-segment', ['hyper-drill', 'earthquake', 'coil', 'air-slash'], 'muscle-band', 'serene-grace', 'adamant'),
      member('braviary', ['brave-bird', 'superpower', 'aerial-ace', 'bulk-up'], 'lum-berry', 'sheer-force', 'jolly'),
      member('flamigo', ['close-combat', 'brave-bird', 'throat-chop', 'swords-dance'], 'black-belt', 'scrappy', 'adamant'),
      member('staraptor', ['brave-bird', 'close-combat', 'aerial-ace', 'double-edge'], 'sharp-beak', 'intimidate', 'jolly'),
    ],
  },
};

const paldeaRyme: ChallengeOpponent = {
  name: 'Ryme',
  title: 'Montenevera Gym Leader · Ghost',
  image: '/assets/trainers/ryme.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'SV roster (Banette, Mimikyu, Houndstone, Toxtricity — Low Key in canon, base form in the dex) padded with Spiritomb and Golurk from Ryme\'s rematch team.',
  team: {
    name: 'Gym Leader Ryme',
    members: [
      member('banette', ['shadow-claw', 'sucker-punch', 'will-o-wisp', 'taunt'], 'lum-berry', 'insomnia', 'adamant'),
      member('mimikyu-disguised', ['shadow-claw', 'play-rough', 'swords-dance', 'shadow-sneak'], 'spell-tag', 'disguise', 'adamant'),
      member('houndstone', ['poltergeist', 'shadow-ball', 'last-respects', 'crunch'], 'expert-belt', 'sand-rush', 'adamant'),
      member('toxtricity-amped', ['overdrive', 'boomburst', 'sludge-bomb', 'snarl'], 'magnet', 'punk-rock', 'timid'),
      member('spiritomb', ['dark-pulse', 'sucker-punch', 'pain-split', 'double-team'], 'leftovers', 'pressure', 'careful'),
      member('golurk', ['earthquake', 'shadow-punch', 'fly', 'thunder-punch'], 'muscle-band', 'iron-fist', 'adamant'),
    ],
  },
};

const paldeaTulip: ChallengeOpponent = {
  name: 'Tulip',
  title: 'Alfornada Gym Leader · Psychic',
  image: '/assets/trainers/tulip.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'SV roster (Farigiraf, Gardevoir, Espathra, Florges) padded with Gallade and Delphox from Tulip\'s League Club Room roster.',
  team: {
    name: 'Gym Leader Tulip',
    members: [
      member('farigiraf', ['psychic', 'hyper-voice', 'thunder-wave', 'trick-room'], 'twisted-spoon', 'armor-tail', 'modest'),
      member('gardevoir', ['psychic', 'moonblast', 'calm-mind', 'focus-blast'], 'lum-berry', 'trace', 'timid'),
      member('espathra', ['lumina-crash', 'psychic', 'swift', 'calm-mind'], 'wise-glasses', 'opportunist', 'timid'),
      member('florges', ['moonblast', 'psychic', 'wish', 'synthesis'], 'leftovers', 'flower-veil', 'modest'),
      member('gallade', ['psycho-cut', 'close-combat', 'swords-dance', 'zen-headbutt'], 'muscle-band', 'steadfast', 'adamant'),
      member('delphox', ['psychic', 'mystical-fire', 'flame-charge', 'grass-knot'], 'charcoal', 'blaze', 'timid'),
    ],
  },
};

const paldeaGrusha: ChallengeOpponent = {
  name: 'Grusha',
  title: 'Glaseado Gym Leader · Ice',
  image: '/assets/trainers/grusha.png',
  botLevel: 'hard',
  canon: [0, 1, 2, 3],
  note: 'SV roster (Frosmoth, Beartic, Cetitan, Altaria) padded with Weavile and Ninetales from Grusha\'s rematch roster (canon Alolan Ninetales appears as its base species, with its base-form learnset).',
  team: {
    name: 'Gym Leader Grusha',
    members: [
      member('frosmoth', ['ice-beam', 'bug-buzz', 'quiver-dance', 'blizzard'], 'icy-rock', 'ice-scales', 'timid'),
      member('beartic', ['icicle-crash', 'ice-punch', 'aqua-jet', 'rain-dance'], 'never-melt-ice', 'snow-cloak', 'adamant'),
      member('cetitan', ['icicle-crash', 'earthquake', 'ice-shard', 'heavy-slam'], 'muscle-band', 'thick-fat', 'adamant'),
      member('altaria', ['moonblast', 'flamethrower', 'dragon-dance', 'roost'], 'leftovers', 'cloud-nine', 'modest'),
      member('weavile', ['night-slash', 'ice-shard', 'low-kick', 'aerial-ace'], 'expert-belt', 'pressure', 'jolly'),
      member('ninetales', ['flamethrower', 'confuse-ray', 'iron-tail', 'body-slam'], 'charcoal', 'flash-fire', 'modest'),
    ],
  },
};

const championGeeta: ChallengeOpponent = {
  name: 'Geeta',
  title: 'Top Champion of the Paldea League',
  image: '/assets/trainers/geeta.png',
  champion: true,
  botLevel: 'hard',
  canon: [0, 1, 2, 3, 4, 5],
  note: 'SV champion roster (Espathra, Gogoat, Veluza, Avalugg, Kingambit, Glimmora) — a complete canon team, no pads needed.',
  team: {
    name: 'Top Champion Geeta',
    members: [
      member('espathra', ['lumina-crash', 'psychic', 'swift', 'calm-mind'], 'wise-glasses', 'opportunist', 'timid'),
      member('gogoat', ['leaf-blade', 'earthquake', 'bulk-up', 'synthesis'], 'miracle-seed', 'sap-sipper', 'adamant'),
      member('veluza', ['aqua-cutter', 'psycho-cut', 'fillet-away', 'surf'], 'mystic-water', 'mold-breaker', 'adamant'),
      member('avalugg', ['body-slam', 'rapid-spin', 'recover', 'iron-defense'], 'leftovers', 'ice-body', 'careful'),
      member('kingambit', ['sucker-punch', 'iron-head', 'swords-dance', 'kowtow-cleave'], 'black-glasses', 'supreme-overlord', 'adamant'),
      member('glimmora', ['power-gem', 'sludge-bomb', 'energy-ball', 'stealth-rock'], 'air-balloon', 'toxic-debris', 'timid'),
    ],
  },
};

// ---------------------------------------------------------------------------
// Challenge: Arena Co-op Doubles (custom-mechanics teams, co-op entry, qwen final boss).
//
// An original gauntlet (no canon source): every battle is doubles and built from the game's
// own custom content. The three real-game doubles archetypes it draws on — the lead switch /
// Fake-Out pair, the weather room and a self-contained Apex team — are expressed through the
// Arena Originals, the Arcana (duet / debt / shells / kintsugi), the Night & Fog weather and
// the underdog items. The custom-mechanics rule is forced ON for this challenge's battles
// (the lobby checkbox cannot turn it off here), so these teams are only legal under it —
// `challengeTeamIssues` validates them with the rule on.

const coopTandem: ChallengeOpponent = {
  name: 'Tamsin & Cole',
  title: 'The Twin Vanguard',
  image: '/assets/trainers/coop-vanguard.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original co-op doubles roster: a Prankster duet pair (the Arcana\'s Upbeat/Downbeat in a real doubles combo), two Fake-Out leads and the Relay/handoff additions (silkmarten, bronzong+afterchime/canyon-call, ambipom/hitmontop+handoff-kick).',
  team: {
    name: 'Twin Vanguard',
    members: [
      member('volbeat', ['upbeat', 'tailwind', 'encore', 'protect'], 'wide-lens', 'prankster', 'timid'),
      member('illumise', ['downbeat', 'dazzling-gleam', 'encore', 'protect'], 'bright-powder', 'prankster', 'timid'),
      member('silkmarten', ['snare-line', 'live-wire', 'protect', 'u-turn'], 'leftovers', 'knotmaker', 'jolly'),
      member('bronzong', ['afterchime', 'canyon-call', 'earthquake', 'protect'], 'sitrus-berry', 'resonance', 'relaxed'),
      member('ambipom', ['handoff-kick', 'fake-out', 'u-turn', 'double-hit'], 'muscle-band', 'good-hands', 'jolly'),
      member('hitmontop', ['handoff-kick', 'fake-out', 'wide-guard', 'close-combat'], 'scope-lens', 'intimidate', 'adamant'),
    ],
  },
};

const coopNightkeeper: ChallengeOpponent = {
  name: 'Grudgin',
  title: 'The Nightkeeper',
  image: '/assets/trainers/coop-nightkeeper.png',
  botLevel: 'hard',
  canon: [],
  note: 'Original co-op doubles roster: the weather-room archetype played with the Night & Fog mechanics — two Nightfall starters, two Night Stalkers, and Houndoom carrying the Arcana debt moves under Moonless Sky.',
  team: {
    name: 'The Nightkeeper',
    members: [
      member('umbreon', ['foul-play', 'wish', 'protect', 'payback'], 'leftovers', 'nightfall', 'careful'),
      member('honchkrow', ['brave-bird', 'sucker-punch', 'drill-peck', 'roost'], 'black-glasses', 'nightfall', 'adamant'),
      member('weavile', ['ice-shard', 'knock-off', 'triple-axel', 'protect'], 'razor-claw', 'night-stalker', 'jolly'),
      member('houndoom', ['moonless-sky', 'borrowed-flame', 'overdraft', 'protect'], 'expert-belt', 'flash-fire', 'timid'),
      member('sableye', ['knock-off', 'shadow-claw', 'recover', 'will-o-wisp'], 'sitrus-berry', 'prankster', 'careful'),
      member('liepard', ['sucker-punch', 'nasty-plot', 'fake-out', 'u-turn'], 'scope-lens', 'night-stalker', 'timid'),
    ],
  },
};

const coopApexAnthea: ChallengeOpponent = {
  name: 'Hexensage Anthea',
  title: 'Arena Apex · the qwen mind',
  image: '/assets/trainers/coop-apex-anthea.png',
  champion: true,
  botLevel: 'hard',
  canon: [],
  note: 'Original co-op doubles roster: the Arena\'s own Apex team — Moltara (shells) and Oathound/Parrotide, the kintsugi duo (Polteageist + Claydol, Trick Room option) and Aron holding the Underdog Brute. This final battle is played by the qwen LLM brain at the difficulty\'s AI level.',
  team: {
    name: 'Arena Apex',
    members: [
      member('moltara', ['shell-burst', 'quiver-dance', 'moonblast', 'protect'], 'bright-powder', 'swarm', 'modest'),
      member('oathound', ['sworn-strike', 'close-combat', 'extreme-speed', 'sucker-punch'], 'black-belt', 'true-to-word', 'jolly'),
      member('parrotide', ['tag-wave', 'tailwind', 'hydro-pump', 'protect'], 'mystic-water', 'good-hands', 'timid'),
      member('polteageist', ['shell-smash', 'stored-power', 'shadow-ball', 'ally-switch'], 'twisted-spoon', 'kintsugi', 'timid'),
      member('claydol', ['trick-room', 'earthquake', 'ice-beam', 'ally-switch'], 'hard-stone', 'kintsugi', 'relaxed'),
      member('aron', ['iron-head', 'rock-slide', 'stealth-rock', 'protect'], 'underdog-brute', 'rock-head', 'impish'),
    ],
  },
};

// ---------------------------------------------------------------------------

export const CHALLENGES: Challenge[] = [
  {
    id: 'kanto-elite-four',
    name: 'Kanto Elite Four',
    region: 'kanto',
    source: 'FRLG first-battle rosters (Bulbapedia FRLG Elite Four pages)',
    blurb: 'The classic Indigo Plateau run: four Elite Four members back to back, then the reigning Champion.',
    opponents: [lorelei, bruno, agatha, lance, championBlue],
  },
  {
    id: 'kanto-gym-gauntlet',
    name: 'Kanto Gym Gauntlet',
    region: 'kanto',
    source: 'FRLG gym rosters (Bulbapedia FRLG Gym Leader pages)',
    blurb: 'Four Kanto Gym Leaders in badge order, ending with the Viridian City boss himself.',
    opponents: [brock, misty, surge, erika, giovanni],
  },
  {
    id: 'type-masters',
    name: 'Type Masters',
    region: 'kanto',
    source: 'Original rosters (all Kanto, per-type themes)',
    blurb: 'Four masters of a single type stand in your way — survive them and the Apex Master waits.',
    opponents: [pyra, fern, mira, rex, apexNova],
  },
  {
    id: 'johto-elite-four',
    name: 'Johto Elite Four',
    region: 'johto',
    source: 'HGSS first-battle rosters (Bulbapedia HGSS Elite Four pages)',
    blurb: 'The new faces at Indigo Plateau: Will, Koga, Bruno and Karen, then the Dragon master Lance himself.',
    opponents: [johtoWill, johtoKoga, johtoBruno, johtoKaren, johtoLance],
  },
  {
    id: 'johto-gym-gauntlet',
    name: 'Johto Gym Gauntlet',
    region: 'johto',
    source: 'HGSS gym rosters (Bulbapedia HGSS Gym Leader pages)',
    blurb: 'All eight Johto badges in canon order, from Falkner\'s Pidgey to Clair\'s Kingdra in the Dragon\'s Den.',
    opponents: [johtoFalkner, johtoBugsy, johtoWhitney, johtoMorty, johtoChuck, johtoJasmine, johtoPryce, johtoClair],
  },
  {
    id: 'hoenn-elite-four',
    name: 'Hoenn Elite Four',
    region: 'hoenn',
    source: 'Emerald E4 rosters; Steven\'s Ruby/Sapphire champion six (Bulbapedia)',
    blurb: 'Sidney, Phoebe, Glacia and Drake guard Ever Grande City, where Champion Steven waits with his steel aces.',
    opponents: [hoennSidney, hoennPhoebe, hoennGlacia, hoennDrake, championSteven],
  },
  {
    id: 'hoenn-gym-gauntlet',
    name: 'Hoenn Gym Gauntlet',
    region: 'hoenn',
    source: 'Emerald gym rosters (Bulbapedia Emerald Gym Leader pages)',
    blurb: 'Eight Hoenn gyms in badge order — the Mossdeep twins split into two ladders, ending at Juan\'s Sootopolis.',
    opponents: [hoennRoxanne, hoennBrawly, hoennWattson, hoennFlannery, hoennNorman, hoennWinona, hoennTate, hoennLiza, hoennJuan],
  },
  {
    id: 'sinnoh-elite-four',
    name: 'Sinnoh Elite Four',
    region: 'sinnoh',
    source: 'Platinum first-battle rosters (Bulbapedia Platinum Elite Four pages)',
    blurb: 'Aaron, Bertha, Flint and Lucian test you before the Sinnoh League crowns its Champion.',
    opponents: [sinnohAaron, sinnohBertha, sinnohFlint, sinnohLucian, championCynthia],
  },
  {
    id: 'sinnoh-gym-gauntlet',
    name: 'Sinnoh Gym Gauntlet',
    region: 'sinnoh',
    source: 'Platinum gym rosters (Bulbapedia Platinum Gym Leader pages)',
    blurb: 'Eight Sinnoh gyms in badge order, from Roark\'s fossils underground to Volkner\'s lighthouse of light.',
    opponents: [sinnohRoark, sinnohGardenia, sinnohFantina, sinnohMaylene, sinnohCrasherWake, sinnohByron, sinnohCandice, sinnohVolkner],
  },
  {
    id: 'unova-elite-four',
    name: 'Unova Elite Four',
    region: 'unova',
    source: 'Black & White first-battle rosters; Champion Alder (Bulbapedia)',
    blurb: 'Shauntal, Grimsley, Caitlin and Marshal — four very different masters, and then the wanderer Alder.',
    opponents: [unovaShauntal, unovaGrimsley, unovaCaitlin, unovaMarshal, championAlder],
  },
  {
    id: 'kalos-elite-four',
    name: 'Kalos Elite Four',
    region: 'kalos',
    source: 'X & Y rosters (Bulbapedia XY Elite Four pages)',
    blurb: 'Malva, Siebold, Wikstrom and Drasna hold the Kalos League, where Champion Diantha takes the stage.',
    opponents: [kalosMalva, kalosSiebold, kalosWikstrom, kalosDrasna, championDiantha],
  },
  {
    id: 'alola-elite-four',
    name: 'Alola Elite Four',
    region: 'alola',
    source: 'Sun & Moon rosters; Professor Kukui\'s SM final battle (Bulbapedia)',
    blurb: 'The brand-new Alola League: Molayne, Olivia, Hala and Kahili, then the Masked Royal himself defends the title.',
    opponents: [alolaMolayne, alolaOlivia, alolaHala, alolaKahili, championKukui],
  },
  {
    id: 'galar-gym-circuit',
    name: 'Galar Gym Circuit',
    region: 'galar',
    source: 'Sword rosters, the canon 8-badge path (Bulbapedia SwSh Gym Leader pages)',
    blurb: 'The longest road: Galar\'s canon 8-badge gym challenge in badge order, ending at the unbeaten Champion Leon.',
    opponents: [galarMilo, galarNessa, galarKabu, galarBea, galarOpal, galarGordie, galarPiers, galarRaihan, championLeon],
  },
  {
    id: 'paldea-gym-circuit',
    name: 'Paldea Gym Circuit',
    region: 'paldea',
    source: 'Scarlet & Violet Victory Road rosters (Bulbapedia SV Gym Leader pages)',
    blurb: 'Victory Road, Paldea style: eight open-world gyms in badge order, ending at Top Champion Geeta.',
    opponents: [paldeaKaty, paldeaBrassius, paldeaIono, paldeaKofu, paldeaLarry, paldeaRyme, paldeaTulip, paldeaGrusha, championGeeta],
  },
  {
    id: 'arena-coop-doubles',
    name: 'Arena Co-op Doubles',
    region: 'arena',
    source: 'Original rosters (custom mechanics as build material)',
    blurb: 'A doubles gauntlet for one or two players: bring a partner (3 creatures each) or run it solo with 6, fight squads built from the Arena\'s custom mechanics, and face the Qwen-model final boss. Custom mechanics are always on here, whatever the lobby switch says.',
    format: 'doubles',
    coop: true,
    opponents: [coopTandem, coopNightkeeper, coopApexAnthea],
  },
];

export function getChallenge(id: string): Challenge | null {
  return CHALLENGES.find((c) => c.id === id) ?? null;
}

/** Sanity helper: every gauntlet team must be legal under the arena's own team rules.
 *  Co-op doubles challenges force the custom-mechanics rule ON in battle (hub), and their
 *  teams are built from that content, so they validate under the extended dex with the
 *  rule on. */
export function challengeTeamIssues(dex = DEX): string[] {
  const issues: string[] = [];
  for (const ch of CHALLENGES) {
    const rules: TeamRules = ch.coop ? { ...NO_RULES, customMechanics: true } : NO_RULES;
    for (const opp of ch.opponents) {
      const v = validateTeam(dexFor(dex, rules), opp.team, rules);
      if (!v.ok) issues.push(`${ch.id}/${opp.name}: ${v.errors.join(' | ')}`);
      if (opp.team.members.length !== 6) issues.push(`${ch.id}/${opp.name}: needs 6 members`);
    }
  }
  return issues;
}
