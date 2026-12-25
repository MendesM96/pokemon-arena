// All moves are original to Creature Arena.
import type { MoveData } from '../types';

type M = Omit<MoveData, 'accuracy' | 'priority' | 'pp'> & Partial<Pick<MoveData, 'accuracy' | 'priority' | 'pp'>>;
const list: M[] = [
  // Normal
  { id: 'bonk', name: 'Bonk', type: 'Normal', category: 'physical', power: 40, pp: 35, target: 'opponent', description: 'A simple headbutt.' },
  { id: 'rush_strike', name: 'Rush Strike', type: 'Normal', category: 'physical', power: 40, pp: 30, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'hyper_slam', name: 'Hyper Slam', type: 'Normal', category: 'physical', power: 120, pp: 15, target: 'opponent', recoil: 1 / 3, description: 'A reckless slam. The user takes 1/3 of the damage as recoil.' },
  { id: 'echo_blast', name: 'Echo Blast', type: 'Normal', category: 'special', power: 90, pp: 10, target: 'allOpponents', description: 'A booming sound wave that hits all opponents.' },
  { id: 'war_cry', name: 'War Cry', type: 'Normal', category: 'status', power: 0, pp: 20, target: 'allOpponents', boosts: { atk: -1 }, description: 'Lowers the Attack of all opponents.' },
  { id: 'bulwark', name: 'Bulwark', type: 'Normal', category: 'status', power: 0, pp: 10, priority: 4, accuracy: true, target: 'self', protect: true, description: 'Blocks every move aimed at the user this turn. May fail if used in a row.' },
  { id: 'second_wind', name: 'Second Wind', type: 'Normal', category: 'status', power: 0, pp: 10, accuracy: true, target: 'self', heal: 0.5, description: 'Restores half of the user\'s max HP.' },
  { id: 'hone', name: 'Hone', type: 'Normal', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { atk: 1, accuracy: 1 }, description: 'Raises Attack and accuracy.' },
  { id: 'glare_down', name: 'Glare Down', type: 'Normal', category: 'status', power: 0, pp: 20, target: 'allOpponents', boosts: { def: -1 }, description: 'Lowers the Defense of all opponents.' },
  { id: 'swift_swipe', name: 'Swift Swipe', type: 'Normal', category: 'special', power: 60, pp: 20, accuracy: true, target: 'allOpponents', description: 'Star-shaped sparks that never miss. Hits all opponents.' },

  // Fire
  { id: 'cinder_toss', name: 'Cinder Toss', type: 'Fire', category: 'special', power: 40, pp: 25, target: 'opponent', status: 'burn', statusChance: 10, description: '10% chance to burn.' },
  { id: 'flame_lash', name: 'Flame Lash', type: 'Fire', category: 'physical', power: 75, pp: 15, target: 'opponent', status: 'burn', statusChance: 10, description: '10% chance to burn.' },
  { id: 'blaze_wave', name: 'Blaze Wave', type: 'Fire', category: 'special', power: 95, pp: 10, accuracy: 90, target: 'allOpponents', status: 'burn', statusChance: 10, description: 'A wave of fire that hits all opponents. 10% chance to burn.' },
  { id: 'inferno_burst', name: 'Inferno Burst', type: 'Fire', category: 'special', power: 120, pp: 5, accuracy: 85, target: 'opponent', status: 'burn', statusChance: 30, description: '30% chance to burn.' },
  { id: 'searing_fang', name: 'Searing Fang', type: 'Fire', category: 'physical', power: 65, pp: 15, accuracy: 95, target: 'opponent', status: 'burn', statusChance: 20, description: '20% chance to burn.' },
  { id: 'hex_flame', name: 'Hex Flame', type: 'Fire', category: 'status', power: 0, pp: 15, accuracy: 85, target: 'opponent', status: 'burn', description: 'Burns the target.' },
  { id: 'kindle_sky', name: 'Kindle Sky', type: 'Fire', category: 'status', power: 0, pp: 5, accuracy: true, target: 'field', weather: 'heatwave', description: 'Starts a Heatwave for 5 turns: Fire 1.5x, Water 0.5x, no freezing.' },

  // Water
  { id: 'splash_shot', name: 'Splash Shot', type: 'Water', category: 'special', power: 40, pp: 25, target: 'opponent', description: 'A quick jet of water.' },
  { id: 'riptide_dash', name: 'Riptide Dash', type: 'Water', category: 'physical', power: 40, pp: 20, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'tidal_crash', name: 'Tidal Crash', type: 'Water', category: 'physical', power: 90, pp: 10, target: 'opponent', description: 'Crashes into the target like a wave.' },
  { id: 'torrent_beam', name: 'Torrent Beam', type: 'Water', category: 'special', power: 90, pp: 15, target: 'opponent', description: 'A strong beam of water.' },
  { id: 'surging_wave', name: 'Surging Wave', type: 'Water', category: 'special', power: 90, pp: 10, target: 'allAdjacent', description: 'Floods the field. Hits all other creatures, ally included.' },
  { id: 'geyser_cannon', name: 'Geyser Cannon', type: 'Water', category: 'special', power: 110, pp: 5, accuracy: 80, target: 'opponent', description: 'A huge blast of water.' },
  { id: 'rain_call', name: 'Rain Call', type: 'Water', category: 'status', power: 0, pp: 5, accuracy: true, target: 'field', weather: 'downpour', description: 'Starts a Downpour for 5 turns: Water 1.5x, Fire 0.5x.' },
  { id: 'bubble_veil', name: 'Bubble Veil', type: 'Water', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { def: 1, spd: 1 }, description: 'Raises Defense and Sp. Defense.' },

  // Electric
  { id: 'static_jolt', name: 'Static Jolt', type: 'Electric', category: 'special', power: 40, pp: 30, target: 'opponent', status: 'paralysis', statusChance: 10, description: '10% chance to paralyze.' },
  { id: 'volt_fang', name: 'Volt Fang', type: 'Electric', category: 'physical', power: 65, pp: 15, accuracy: 95, target: 'opponent', status: 'paralysis', statusChance: 10, description: '10% chance to paralyze.' },
  { id: 'arc_bolt', name: 'Arc Bolt', type: 'Electric', category: 'special', power: 90, pp: 15, target: 'opponent', status: 'paralysis', statusChance: 10, description: '10% chance to paralyze.' },
  { id: 'sky_thunder', name: 'Sky Thunder', type: 'Electric', category: 'special', power: 110, pp: 10, accuracy: 70, target: 'opponent', status: 'paralysis', statusChance: 30, description: '30% chance to paralyze.' },
  { id: 'voltage_surge', name: 'Voltage Surge', type: 'Electric', category: 'special', power: 80, pp: 15, target: 'allAdjacent', status: 'paralysis', statusChance: 30, description: 'Hits all other creatures, ally included. 30% chance to paralyze.' },
  { id: 'shock_net', name: 'Shock Net', type: 'Electric', category: 'status', power: 0, pp: 20, accuracy: 90, target: 'opponent', status: 'paralysis', description: 'Paralyzes the target.' },
  { id: 'overcharge', name: 'Overcharge', type: 'Electric', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { spa: 1, spe: 1 }, description: 'Raises Sp. Attack and Speed.' },

  // Grass
  { id: 'vine_snap', name: 'Vine Snap', type: 'Grass', category: 'physical', power: 45, pp: 25, target: 'opponent', description: 'Whips the target with vines.' },
  { id: 'leaf_edge', name: 'Leaf Edge', type: 'Grass', category: 'physical', power: 90, pp: 15, target: 'opponent', critStage: 1, description: 'High critical-hit ratio.' },
  { id: 'pollen_gale', name: 'Pollen Gale', type: 'Grass', category: 'special', power: 80, pp: 10, accuracy: 95, target: 'allOpponents', description: 'A storm of pollen that hits all opponents.' },
  { id: 'sap_drain', name: 'Sap Drain', type: 'Grass', category: 'special', power: 75, pp: 10, target: 'opponent', drain: 0.5, description: 'Heals the user by half the damage dealt.' },
  { id: 'verdant_beam', name: 'Verdant Beam', type: 'Grass', category: 'special', power: 90, pp: 15, target: 'opponent', description: 'A beam of green light.' },
  { id: 'slumber_spores', name: 'Slumber Spores', type: 'Grass', category: 'status', power: 0, pp: 15, accuracy: 75, target: 'opponent', status: 'sleep', description: 'Puts the target to sleep.' },
  { id: 'photosynth', name: 'Photosynth', type: 'Grass', category: 'status', power: 0, pp: 10, accuracy: true, target: 'self', heal: 0.5, description: 'Restores half of the user\'s max HP.' },
  { id: 'overgrow', name: 'Overgrow', type: 'Grass', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { atk: 1, spa: 1 }, description: 'Raises Attack and Sp. Attack.' },

  // Ice
  { id: 'frost_shard', name: 'Frost Shard', type: 'Ice', category: 'physical', power: 40, pp: 30, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'glacier_beam', name: 'Glacier Beam', type: 'Ice', category: 'special', power: 90, pp: 10, target: 'opponent', status: 'freeze', statusChance: 10, description: '10% chance to freeze.' },
  { id: 'snow_squall', name: 'Snow Squall', type: 'Ice', category: 'special', power: 110, pp: 5, accuracy: 70, target: 'allOpponents', status: 'freeze', statusChance: 10, description: 'Hits all opponents. 10% chance to freeze.' },
  { id: 'rime_fang', name: 'Rime Fang', type: 'Ice', category: 'physical', power: 65, pp: 15, accuracy: 95, target: 'opponent', status: 'freeze', statusChance: 10, description: '10% chance to freeze.' },
  { id: 'glacial_crush', name: 'Glacial Crush', type: 'Ice', category: 'physical', power: 85, pp: 10, accuracy: 90, target: 'opponent', description: 'Drops a block of ice on the target.' },
  { id: 'frost_call', name: 'Frost Call', type: 'Ice', category: 'status', power: 0, pp: 5, accuracy: true, target: 'field', weather: 'frostfall', description: 'Starts a Frostfall for 5 turns: chips non-Ice creatures, Ice Defense 1.5x.' },
  { id: 'chill_breath', name: 'Chill Breath', type: 'Ice', category: 'special', power: 55, pp: 15, accuracy: 95, target: 'allOpponents', boosts: { spe: -1 }, description: 'Hits all opponents and lowers their Speed.' },

  // Fighting
  { id: 'swift_palm', name: 'Swift Palm', type: 'Fighting', category: 'physical', power: 40, pp: 30, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'brave_rush', name: 'Brave Rush', type: 'Fighting', category: 'physical', power: 120, pp: 5, target: 'opponent', selfBoosts: { def: -1, spd: -1 }, description: 'Lowers the user\'s Defense and Sp. Defense.' },
  { id: 'aura_burst', name: 'Aura Burst', type: 'Fighting', category: 'special', power: 80, pp: 20, accuracy: true, target: 'opponent', description: 'A blast of fighting spirit that never misses.' },
  { id: 'low_sweep', name: 'Low Sweep', type: 'Fighting', category: 'physical', power: 65, pp: 20, target: 'opponent', boosts: { spe: -1 }, description: 'Lowers the target\'s Speed.' },
  { id: 'muscle_flex', name: 'Muscle Flex', type: 'Fighting', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { atk: 1, def: 1 }, description: 'Raises Attack and Defense.' },
  { id: 'crushing_fist', name: 'Crushing Fist', type: 'Fighting', category: 'physical', power: 90, pp: 10, accuracy: 95, target: 'opponent', description: 'A heavy punch.' },

  // Poison
  { id: 'venom_jab', name: 'Venom Jab', type: 'Poison', category: 'physical', power: 80, pp: 20, target: 'opponent', status: 'poison', statusChance: 30, description: '30% chance to poison.' },
  { id: 'toxic_spray', name: 'Toxic Spray', type: 'Poison', category: 'special', power: 90, pp: 10, target: 'opponent', status: 'poison', statusChance: 30, description: '30% chance to poison.' },
  { id: 'acid_rain', name: 'Acid Rain', type: 'Poison', category: 'special', power: 85, pp: 10, target: 'allOpponents', status: 'poison', statusChance: 10, description: 'Hits all opponents. 10% chance to poison.' },
  { id: 'toxin_cloud', name: 'Toxin Cloud', type: 'Poison', category: 'status', power: 0, pp: 15, accuracy: 90, target: 'opponent', status: 'poison', description: 'Poisons the target.' },
  { id: 'corrode', name: 'Corrode', type: 'Poison', category: 'special', power: 40, pp: 20, target: 'opponent', boosts: { spd: -1 }, boostChance: 50, description: '50% chance to lower Sp. Defense.' },

  // Ground
  { id: 'tremor_quake', name: 'Tremor Quake', type: 'Ground', category: 'physical', power: 100, pp: 10, target: 'allAdjacent', description: 'Shakes the ground. Hits all other creatures, ally included.' },
  { id: 'mud_lob', name: 'Mud Lob', type: 'Ground', category: 'special', power: 55, pp: 15, accuracy: 95, target: 'opponent', boosts: { spe: -1 }, description: 'Lowers the target\'s Speed.' },
  { id: 'burrow_strike', name: 'Burrow Strike', type: 'Ground', category: 'physical', power: 80, pp: 10, target: 'opponent', description: 'Bursts up from below.' },
  { id: 'terra_pulse', name: 'Terra Pulse', type: 'Ground', category: 'special', power: 90, pp: 10, target: 'opponent', description: 'A pulse of earth energy.' },
  { id: 'sand_call', name: 'Sand Call', type: 'Ground', category: 'status', power: 0, pp: 5, accuracy: true, target: 'field', weather: 'duststorm', description: 'Starts a Duststorm for 5 turns: chips non Rock/Ground/Steel, Rock Sp. Def 1.5x.' },

  // Flying
  { id: 'wing_clip', name: 'Wing Clip', type: 'Flying', category: 'physical', power: 60, pp: 25, target: 'opponent', description: 'Slices with sharp wings.' },
  { id: 'sky_dive', name: 'Sky Dive', type: 'Flying', category: 'physical', power: 120, pp: 15, target: 'opponent', recoil: 1 / 3, description: 'A reckless dive. The user takes 1/3 of the damage as recoil.' },
  { id: 'cyclone', name: 'Cyclone', type: 'Flying', category: 'special', power: 80, pp: 10, accuracy: 95, target: 'allOpponents', description: 'A whirlwind that hits all opponents.' },
  { id: 'air_blade', name: 'Air Blade', type: 'Flying', category: 'special', power: 75, pp: 15, accuracy: 95, target: 'opponent', critStage: 1, description: 'High critical-hit ratio.' },
  { id: 'perch_rest', name: 'Perch Rest', type: 'Flying', category: 'status', power: 0, pp: 10, accuracy: true, target: 'self', heal: 0.5, description: 'Restores half of the user\'s max HP.' },

  // Psychic
  { id: 'mind_pulse', name: 'Mind Pulse', type: 'Psychic', category: 'special', power: 80, pp: 15, target: 'opponent', description: 'A wave of psychic force.' },
  { id: 'psi_nova', name: 'Psi Nova', type: 'Psychic', category: 'special', power: 110, pp: 5, accuracy: 90, target: 'opponent', description: 'A blinding psychic explosion.' },
  { id: 'mind_hammer', name: 'Mind Hammer', type: 'Psychic', category: 'physical', power: 80, pp: 15, accuracy: 90, target: 'opponent', description: 'Strikes with focused will.' },
  { id: 'psi_wave', name: 'Psi Wave', type: 'Psychic', category: 'special', power: 75, pp: 10, target: 'allOpponents', description: 'Hits all opponents.' },
  { id: 'lull_wave', name: 'Lull Wave', type: 'Psychic', category: 'status', power: 0, pp: 15, accuracy: 60, target: 'opponent', status: 'sleep', description: 'Puts the target to sleep.' },
  { id: 'inner_calm', name: 'Inner Calm', type: 'Psychic', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { spa: 1, spd: 1 }, description: 'Raises Sp. Attack and Sp. Defense.' },

  // Bug
  { id: 'swarm_bite', name: 'Swarm Bite', type: 'Bug', category: 'physical', power: 70, pp: 20, target: 'opponent', description: 'Many small bites.' },
  { id: 'drone_hum', name: 'Drone Hum', type: 'Bug', category: 'special', power: 90, pp: 10, target: 'opponent', boosts: { spd: -1 }, boostChance: 10, description: '10% chance to lower Sp. Defense.' },
  { id: 'silk_snare', name: 'Silk Snare', type: 'Bug', category: 'status', power: 0, pp: 20, accuracy: 95, target: 'allOpponents', boosts: { spe: -2 }, description: 'Sharply lowers the Speed of all opponents.' },
  { id: 'pincer_clamp', name: 'Pincer Clamp', type: 'Bug', category: 'physical', power: 80, pp: 15, target: 'opponent', critStage: 1, description: 'High critical-hit ratio.' },
  { id: 'molt_dance', name: 'Molt Dance', type: 'Bug', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { spa: 1, spd: 1, spe: 1 }, description: 'Raises Sp. Attack, Sp. Defense and Speed.' },

  // Rock
  { id: 'rock_toss', name: 'Rock Toss', type: 'Rock', category: 'physical', power: 50, pp: 15, accuracy: 90, target: 'opponent', description: 'Throws a rock.' },
  { id: 'crag_spear', name: 'Crag Spear', type: 'Rock', category: 'physical', power: 100, pp: 5, accuracy: 80, target: 'opponent', critStage: 1, description: 'High critical-hit ratio.' },
  { id: 'boulder_rain', name: 'Boulder Rain', type: 'Rock', category: 'physical', power: 75, pp: 10, accuracy: 90, target: 'allOpponents', description: 'Rocks fall on all opponents.' },
  { id: 'geode_beam', name: 'Geode Beam', type: 'Rock', category: 'special', power: 80, pp: 20, target: 'opponent', description: 'A beam of crystal light.' },
  { id: 'stone_skin', name: 'Stone Skin', type: 'Rock', category: 'status', power: 0, pp: 15, accuracy: true, target: 'self', boosts: { def: 2 }, description: 'Sharply raises Defense.' },

  // Ghost
  { id: 'shade_claw', name: 'Shade Claw', type: 'Ghost', category: 'physical', power: 70, pp: 15, target: 'opponent', critStage: 1, description: 'High critical-hit ratio.' },
  { id: 'gloom_orb', name: 'Gloom Orb', type: 'Ghost', category: 'special', power: 80, pp: 15, target: 'opponent', boosts: { spd: -1 }, boostChance: 20, description: '20% chance to lower Sp. Defense.' },
  { id: 'phantom_jab', name: 'Phantom Jab', type: 'Ghost', category: 'physical', power: 40, pp: 30, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'wailing_dirge', name: 'Wailing Dirge', type: 'Ghost', category: 'special', power: 75, pp: 10, target: 'allOpponents', description: 'A haunting song that hits all opponents.' },

  // Dragon
  { id: 'drake_claw', name: 'Drake Claw', type: 'Dragon', category: 'physical', power: 80, pp: 15, target: 'opponent', description: 'Slashes with sharp claws.' },
  { id: 'wyrm_breath', name: 'Wyrm Breath', type: 'Dragon', category: 'special', power: 60, pp: 20, target: 'opponent', status: 'paralysis', statusChance: 30, description: '30% chance to paralyze.' },
  { id: 'comet_fury', name: 'Comet Fury', type: 'Dragon', category: 'special', power: 120, pp: 5, accuracy: 90, target: 'opponent', selfBoosts: { spa: -2 }, description: 'Sharply lowers the user\'s Sp. Attack.' },
  { id: 'scale_dance', name: 'Scale Dance', type: 'Dragon', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { atk: 1, spe: 1 }, description: 'Raises Attack and Speed.' },
  { id: 'wyrm_rampage', name: 'Wyrm Rampage', type: 'Dragon', category: 'physical', power: 110, pp: 10, accuracy: 85, target: 'opponent', description: 'A furious draconic assault.' },

  // Dark
  { id: 'ambush_strike', name: 'Ambush Strike', type: 'Dark', category: 'physical', power: 40, pp: 20, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'grim_bite', name: 'Grim Bite', type: 'Dark', category: 'physical', power: 80, pp: 15, target: 'opponent', boosts: { def: -1 }, boostChance: 20, description: '20% chance to lower Defense.' },
  { id: 'dusk_pulse', name: 'Dusk Pulse', type: 'Dark', category: 'special', power: 80, pp: 15, target: 'opponent', description: 'A pulse of dark energy.' },
  { id: 'jeer', name: 'Jeer', type: 'Dark', category: 'status', power: 0, pp: 20, target: 'allOpponents', boosts: { spa: -1 }, description: 'Lowers the Sp. Attack of all opponents.' },
  { id: 'dark_scheme', name: 'Dark Scheme', type: 'Dark', category: 'status', power: 0, pp: 20, accuracy: true, target: 'self', boosts: { spa: 2 }, description: 'Sharply raises Sp. Attack.' },

  // Steel
  { id: 'iron_bash', name: 'Iron Bash', type: 'Steel', category: 'physical', power: 80, pp: 15, target: 'opponent', description: 'Rams with a steel body.' },
  { id: 'alloy_ray', name: 'Alloy Ray', type: 'Steel', category: 'special', power: 80, pp: 15, target: 'opponent', boosts: { spd: -1 }, boostChance: 10, description: '10% chance to lower Sp. Defense.' },
  { id: 'gear_shot', name: 'Gear Shot', type: 'Steel', category: 'physical', power: 40, pp: 30, priority: 1, target: 'opponent', description: 'Strikes first. +1 priority.' },
  { id: 'plate_up', name: 'Plate Up', type: 'Steel', category: 'status', power: 0, pp: 15, accuracy: true, target: 'self', boosts: { def: 2 }, description: 'Sharply raises Defense.' },
  { id: 'meteor_hammer', name: 'Meteor Hammer', type: 'Steel', category: 'physical', power: 100, pp: 10, accuracy: 90, target: 'opponent', description: 'A crushing blow like a falling star.' },

  // Fairy
  { id: 'glimmer_burst', name: 'Glimmer Burst', type: 'Fairy', category: 'special', power: 90, pp: 15, target: 'opponent', boosts: { spa: -1 }, boostChance: 30, description: '30% chance to lower Sp. Attack.' },
  { id: 'sparkle_strike', name: 'Sparkle Strike', type: 'Fairy', category: 'physical', power: 80, pp: 15, target: 'opponent', description: 'A glittering blow.' },
  { id: 'dazzle_wind', name: 'Dazzle Wind', type: 'Fairy', category: 'special', power: 60, pp: 15, target: 'allOpponents', description: 'A sparkling breeze that hits all opponents.' },
  { id: 'soothing_glow', name: 'Soothing Glow', type: 'Fairy', category: 'status', power: 0, pp: 10, accuracy: true, target: 'ally', heal: 0.5, description: 'Restores half of the ally\'s max HP (Doubles).' },
  { id: 'disarming_smile', name: 'Disarming Smile', type: 'Fairy', category: 'status', power: 0, pp: 20, target: 'opponent', boosts: { atk: -2 }, description: 'Sharply lowers the target\'s Attack.' },
  { id: 'moon_mend', name: 'Moon Mend', type: 'Fairy', category: 'status', power: 0, pp: 10, accuracy: true, target: 'self', heal: 0.5, description: 'Restores half of the user\'s max HP.' },
];

export const MOVES: Record<string, MoveData> = Object.fromEntries(
  list.map((m) => [m.id, { accuracy: 100, priority: 0, pp: 10, ...m } as MoveData]),
);
