// The 30 original creatures of Creature Arena.
// To add a creature: add one entry here, then drop `<id>-front.png` and `<id>-back.png`
// (96x96) into client/public/assets/creatures/. Nothing else needs to change.
import type { BaseStats, Species } from '../types';

const s = (hp: number, atk: number, def: number, spa: number, spd: number, spe: number): BaseStats => ({ hp, atk, def, spa, spd, spe });

export const CREATURE_LIST: Species[] = [
  {
    id: 'emberpup', name: 'Emberpup', types: ['Fire'], baseStats: s(70, 85, 60, 90, 65, 100),
    description: 'A playful pup whose tail glows like a coal.',
    learnset: ['cinder_toss', 'flame_lash', 'searing_fang', 'blaze_wave', 'inferno_burst', 'hex_flame', 'kindle_sky', 'bonk', 'rush_strike', 'grim_bite', 'burrow_strike', 'bulwark', 'hone', 'ambush_strike'],
  },
  {
    id: 'cindrake', name: 'Cindrake', types: ['Fire', 'Dragon'], baseStats: s(85, 105, 80, 95, 75, 90),
    description: 'Its scales shed sparks when it is angry.',
    learnset: ['flame_lash', 'blaze_wave', 'inferno_burst', 'drake_claw', 'wyrm_breath', 'comet_fury', 'scale_dance', 'wyrm_rampage', 'wing_clip', 'sky_dive', 'kindle_sky', 'bulwark', 'tremor_quake', 'hex_flame'],
  },
  {
    id: 'pyrolisk', name: 'Pyrolisk', types: ['Fire', 'Rock'], baseStats: s(90, 110, 105, 60, 70, 55),
    description: 'A lizard with a shell of cooling lava.',
    learnset: ['flame_lash', 'searing_fang', 'inferno_burst', 'rock_toss', 'crag_spear', 'boulder_rain', 'stone_skin', 'burrow_strike', 'tremor_quake', 'sand_call', 'kindle_sky', 'bulwark', 'hyper_slam', 'iron_bash'],
  },
  {
    id: 'tidekit', name: 'Tidekit', types: ['Water'], baseStats: s(75, 65, 70, 95, 85, 90),
    description: 'A sleek otter that surfs on its own bubbles.',
    learnset: ['splash_shot', 'riptide_dash', 'torrent_beam', 'surging_wave', 'geyser_cannon', 'rain_call', 'bubble_veil', 'glacier_beam', 'chill_breath', 'swift_swipe', 'bulwark', 'second_wind', 'dazzle_wind'],
  },
  {
    id: 'coralance', name: 'Coralance', types: ['Water', 'Fairy'], baseStats: s(85, 75, 90, 95, 105, 60),
    description: 'A living coral knight that guards reefs.',
    learnset: ['splash_shot', 'torrent_beam', 'surging_wave', 'rain_call', 'bubble_veil', 'glimmer_burst', 'dazzle_wind', 'soothing_glow', 'moon_mend', 'disarming_smile', 'glacier_beam', 'bulwark', 'mind_pulse'],
  },
  {
    id: 'mireloch', name: 'Mireloch', types: ['Water', 'Ground'], baseStats: s(110, 95, 90, 60, 80, 45),
    description: 'Sleeps buried in riverbank mud for weeks.',
    learnset: ['tidal_crash', 'riptide_dash', 'surging_wave', 'tremor_quake', 'burrow_strike', 'mud_lob', 'sand_call', 'rain_call', 'rock_toss', 'hyper_slam', 'bulwark', 'second_wind', 'glacial_crush'],
  },
  {
    id: 'sproutle', name: 'Sproutle', types: ['Grass'], baseStats: s(80, 70, 80, 90, 90, 60),
    description: 'A turtle with a tiny garden on its shell.',
    learnset: ['vine_snap', 'leaf_edge', 'pollen_gale', 'sap_drain', 'verdant_beam', 'slumber_spores', 'photosynth', 'overgrow', 'mud_lob', 'terra_pulse', 'bulwark', 'bonk', 'stone_skin'],
  },
  {
    id: 'thornback', name: 'Thornback', types: ['Grass', 'Poison'], baseStats: s(85, 100, 95, 70, 75, 65),
    description: 'Its thorny hide drips a numbing sap.',
    learnset: ['vine_snap', 'leaf_edge', 'sap_drain', 'venom_jab', 'toxin_cloud', 'toxic_spray', 'acid_rain', 'overgrow', 'muscle_flex', 'burrow_strike', 'swarm_bite', 'bulwark', 'photosynth'],
  },
  {
    id: 'mossquito', name: 'Mossquito', types: ['Bug', 'Grass'], baseStats: s(60, 90, 60, 70, 60, 115),
    description: 'A buzzing insect covered in soft moss.',
    learnset: ['swarm_bite', 'pincer_clamp', 'drone_hum', 'silk_snare', 'molt_dance', 'vine_snap', 'leaf_edge', 'sap_drain', 'slumber_spores', 'wing_clip', 'air_blade', 'bulwark', 'rush_strike'],
  },
  {
    id: 'voltail', name: 'Voltail', types: ['Electric'], baseStats: s(65, 70, 60, 110, 75, 120),
    description: 'A ferret whose fur crackles with static.',
    learnset: ['static_jolt', 'volt_fang', 'arc_bolt', 'sky_thunder', 'voltage_surge', 'shock_net', 'overcharge', 'swift_swipe', 'rush_strike', 'dusk_pulse', 'bulwark', 'glimmer_burst', 'rain_call'],
  },
  {
    id: 'zaparrow', name: 'Zaparrow', types: ['Electric', 'Flying'], baseStats: s(75, 90, 70, 95, 70, 105),
    description: 'A bird that rides thunderclouds.',
    learnset: ['static_jolt', 'volt_fang', 'arc_bolt', 'sky_thunder', 'shock_net', 'wing_clip', 'sky_dive', 'cyclone', 'air_blade', 'perch_rest', 'overcharge', 'bulwark', 'rain_call'],
  },
  {
    id: 'frostfang', name: 'Frostfang', types: ['Ice', 'Dark'], baseStats: s(80, 110, 70, 70, 65, 105),
    description: 'A white wolf that hunts in blizzards.',
    learnset: ['frost_shard', 'rime_fang', 'glacial_crush', 'chill_breath', 'frost_call', 'grim_bite', 'ambush_strike', 'dusk_pulse', 'jeer', 'low_sweep', 'hone', 'bulwark', 'swift_palm'],
  },
  {
    id: 'glaciorb', name: 'Glaciorb', types: ['Ice', 'Psychic'], baseStats: s(85, 50, 85, 110, 100, 70),
    description: 'A floating sphere of ice that hums with thought.',
    learnset: ['glacier_beam', 'snow_squall', 'chill_breath', 'frost_call', 'mind_pulse', 'psi_nova', 'psi_wave', 'lull_wave', 'inner_calm', 'moon_mend', 'bulwark', 'dazzle_wind', 'splash_shot'],
  },
  {
    id: 'brawlox', name: 'Brawlox', types: ['Fighting'], baseStats: s(95, 120, 85, 50, 70, 80),
    description: 'An ox that trains by headbutting boulders.',
    learnset: ['swift_palm', 'brave_rush', 'crushing_fist', 'low_sweep', 'muscle_flex', 'aura_burst', 'hyper_slam', 'rock_toss', 'tremor_quake', 'grim_bite', 'war_cry', 'bulwark', 'second_wind'],
  },
  {
    id: 'ironmonk', name: 'Ironmonk', types: ['Fighting', 'Steel'], baseStats: s(85, 105, 105, 60, 80, 65),
    description: 'A meditating monk in living iron armor.',
    learnset: ['swift_palm', 'brave_rush', 'crushing_fist', 'aura_burst', 'muscle_flex', 'iron_bash', 'gear_shot', 'plate_up', 'meteor_hammer', 'mind_hammer', 'bulwark', 'inner_calm', 'rock_toss'],
  },
  {
    id: 'sludgehop', name: 'Sludgehop', types: ['Poison'], baseStats: s(90, 80, 90, 85, 90, 65),
    description: 'A bouncing blob that leaves sticky trails.',
    learnset: ['venom_jab', 'toxic_spray', 'acid_rain', 'toxin_cloud', 'corrode', 'mud_lob', 'gloom_orb', 'splash_shot', 'bonk', 'second_wind', 'bulwark', 'dusk_pulse', 'jeer'],
  },
  {
    id: 'dunewyrm', name: 'Dunewyrm', types: ['Ground', 'Dragon'], baseStats: s(95, 115, 90, 65, 75, 85),
    description: 'A desert serpent that swims through sand.',
    learnset: ['tremor_quake', 'burrow_strike', 'mud_lob', 'sand_call', 'drake_claw', 'wyrm_rampage', 'scale_dance', 'wyrm_breath', 'rock_toss', 'crag_spear', 'flame_lash', 'bulwark', 'iron_bash'],
  },
  {
    id: 'quarrok', name: 'Quarrok', types: ['Rock', 'Steel'], baseStats: s(85, 100, 130, 45, 80, 40),
    description: 'A walking quarry with veins of raw metal.',
    learnset: ['rock_toss', 'crag_spear', 'boulder_rain', 'geode_beam', 'stone_skin', 'iron_bash', 'meteor_hammer', 'gear_shot', 'plate_up', 'tremor_quake', 'sand_call', 'bulwark', 'hyper_slam'],
  },
  {
    id: 'galewing', name: 'Galewing', types: ['Normal', 'Flying'], baseStats: s(80, 90, 70, 70, 70, 110),
    description: 'A swift hawk that rides mountain winds.',
    learnset: ['bonk', 'rush_strike', 'hyper_slam', 'echo_blast', 'wing_clip', 'sky_dive', 'cyclone', 'air_blade', 'perch_rest', 'hone', 'war_cry', 'bulwark', 'swift_swipe'],
  },
  {
    id: 'skyrend', name: 'Skyrend', types: ['Flying', 'Dark'], baseStats: s(75, 105, 70, 80, 70, 105),
    description: 'A crow-like raider that strikes from the dusk.',
    learnset: ['wing_clip', 'sky_dive', 'air_blade', 'cyclone', 'perch_rest', 'grim_bite', 'ambush_strike', 'dusk_pulse', 'jeer', 'dark_scheme', 'shade_claw', 'bulwark', 'hone'],
  },
  {
    id: 'mindmoth', name: 'Mindmoth', types: ['Psychic', 'Bug'], baseStats: s(70, 55, 65, 115, 95, 100),
    description: 'Its wing patterns cause vivid daydreams.',
    learnset: ['mind_pulse', 'psi_nova', 'psi_wave', 'lull_wave', 'inner_calm', 'drone_hum', 'silk_snare', 'molt_dance', 'swarm_bite', 'dazzle_wind', 'air_blade', 'bulwark', 'gloom_orb'],
  },
  {
    id: 'seerling', name: 'Seerling', types: ['Psychic', 'Fairy'], baseStats: s(75, 50, 75, 110, 110, 80),
    description: 'A tiny oracle that hums lullabies to the future.',
    learnset: ['mind_pulse', 'psi_nova', 'psi_wave', 'lull_wave', 'inner_calm', 'glimmer_burst', 'dazzle_wind', 'soothing_glow', 'moon_mend', 'disarming_smile', 'gloom_orb', 'bulwark', 'aura_burst'],
  },
  {
    id: 'hivelord', name: 'Hivelord', types: ['Bug', 'Steel'], baseStats: s(80, 110, 110, 50, 80, 70),
    description: 'A beetle commander with a shell of steel plates.',
    learnset: ['swarm_bite', 'pincer_clamp', 'silk_snare', 'iron_bash', 'gear_shot', 'meteor_hammer', 'plate_up', 'muscle_flex', 'crushing_fist', 'rock_toss', 'bulwark', 'second_wind', 'brave_rush'],
  },
  {
    id: 'gloomwisp', name: 'Gloomwisp', types: ['Ghost', 'Poison'], baseStats: s(70, 60, 70, 115, 85, 100),
    description: 'A drifting smoke spirit that smells of swamps.',
    learnset: ['gloom_orb', 'wailing_dirge', 'phantom_jab', 'toxic_spray', 'acid_rain', 'toxin_cloud', 'corrode', 'hex_flame', 'dusk_pulse', 'dark_scheme', 'lull_wave', 'bulwark', 'mind_pulse'],
  },
  {
    id: 'duskshade', name: 'Duskshade', types: ['Ghost', 'Dark'], baseStats: s(80, 95, 85, 90, 85, 65),
    description: 'A living shadow that wears a lantern mask.',
    learnset: ['shade_claw', 'gloom_orb', 'phantom_jab', 'wailing_dirge', 'grim_bite', 'ambush_strike', 'dusk_pulse', 'jeer', 'dark_scheme', 'hex_flame', 'disarming_smile', 'bulwark', 'second_wind'],
  },
  {
    id: 'scalefin', name: 'Scalefin', types: ['Dragon', 'Water'], baseStats: s(90, 90, 85, 90, 85, 75),
    description: 'A sea dragon that sings to the tides.',
    learnset: ['drake_claw', 'wyrm_breath', 'comet_fury', 'scale_dance', 'wyrm_rampage', 'tidal_crash', 'torrent_beam', 'surging_wave', 'rain_call', 'glacier_beam', 'riptide_dash', 'bulwark', 'second_wind'],
  },
  {
    id: 'nightprowl', name: 'Nightprowl', types: ['Dark'], baseStats: s(75, 110, 65, 70, 65, 110),
    description: 'A panther that is only seen by moonlight.',
    learnset: ['ambush_strike', 'grim_bite', 'dusk_pulse', 'jeer', 'dark_scheme', 'shade_claw', 'low_sweep', 'rush_strike', 'hyper_slam', 'hone', 'swift_palm', 'bulwark', 'sparkle_strike'],
  },
  {
    id: 'gearhound', name: 'Gearhound', types: ['Steel', 'Electric'], baseStats: s(80, 95, 100, 90, 80, 70),
    description: 'A clockwork dog powered by a spark heart.',
    learnset: ['iron_bash', 'alloy_ray', 'gear_shot', 'plate_up', 'meteor_hammer', 'volt_fang', 'arc_bolt', 'voltage_surge', 'shock_net', 'overcharge', 'grim_bite', 'bulwark', 'rush_strike'],
  },
  {
    id: 'faebloom', name: 'Faebloom', types: ['Fairy', 'Grass'], baseStats: s(80, 60, 80, 105, 105, 70),
    description: 'A flower sprite whose petals glow at night.',
    learnset: ['glimmer_burst', 'dazzle_wind', 'soothing_glow', 'moon_mend', 'disarming_smile', 'sparkle_strike', 'verdant_beam', 'pollen_gale', 'sap_drain', 'slumber_spores', 'overgrow', 'bulwark', 'kindle_sky'],
  },
  {
    id: 'burrowbun', name: 'Burrowbun', types: ['Normal', 'Ground'], baseStats: s(100, 95, 75, 50, 70, 90),
    description: 'A sturdy rabbit that digs maze-like warrens.',
    learnset: ['bonk', 'rush_strike', 'hyper_slam', 'war_cry', 'glare_down', 'tremor_quake', 'burrow_strike', 'mud_lob', 'sand_call', 'swift_palm', 'low_sweep', 'bulwark', 'second_wind', 'crushing_fist'],
  },
];

export const CREATURES: Record<string, Species> = Object.fromEntries(CREATURE_LIST.map((c) => [c.id, c]));
