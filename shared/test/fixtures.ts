// A tiny dex used only by the engine tests (the real game data lives in src/data).
import type { BaseStats, Dex, MoveData, Species, TeamSet, TypeName } from '../src/types';

const stats = (hp: number, atk: number, def: number, spa: number, spd: number, spe: number): BaseStats => ({ hp, atk, def, spa, spd, spe });

const sp = (id: string, types: TypeName[], base: BaseStats, abilities: string[] = []): Species => ({
  id, name: id[0].toUpperCase() + id.slice(1), types: types as Species['types'], baseStats: base, learnset: [], abilities,
});

export const species: Record<string, Species> = Object.fromEntries(
  [
    sp('blazer', ['Fire'], stats(80, 100, 80, 100, 80, 100)),
    sp('tidal', ['Water'], stats(80, 80, 80, 100, 80, 80)),
    sp('sprout', ['Grass', 'Poison'], stats(80, 80, 80, 80, 80, 60)),
    sp('wisp', ['Ghost'], stats(80, 80, 80, 80, 80, 90)),
    sp('boulder', ['Rock', 'Ground'], stats(100, 100, 120, 50, 60, 40)),
    sp('sparky', ['Electric'], stats(70, 70, 70, 110, 70, 120)),
    sp('swift', ['Normal'], stats(80, 80, 80, 80, 80, 130)),
    sp('sloth', ['Normal'], stats(80, 80, 80, 80, 80, 20)),
    sp('frosty', ['Ice'], stats(80, 80, 80, 80, 80, 70)),
    sp('steelix', ['Steel'], stats(80, 80, 120, 80, 80, 50)),
  ].map((s) => [s.id, s]),
);

const mv = (m: Partial<MoveData> & Pick<MoveData, 'id' | 'type' | 'category' | 'power' | 'target'>): MoveData => ({
  name: m.id, accuracy: 100, pp: 10, priority: 0, ...m,
});

export const moves: Record<string, MoveData> = Object.fromEntries(
  [
    mv({ id: 'tackle', type: 'Normal', category: 'physical', power: 40, target: 'opponent', pp: 35 }),
    mv({ id: 'ember', type: 'Fire', category: 'special', power: 40, target: 'opponent' }),
    mv({ id: 'flare', type: 'Fire', category: 'physical', power: 60, target: 'opponent', status: 'burn', statusChance: 100 }),
    mv({ id: 'squirt', type: 'Water', category: 'special', power: 40, target: 'opponent' }),
    mv({ id: 'wave', type: 'Water', category: 'special', power: 90, target: 'allAdjacent' }),
    mv({ id: 'blast', type: 'Fire', category: 'special', power: 90, target: 'allOpponents', accuracy: 50 }),
    mv({ id: 'jab', type: 'Normal', category: 'physical', power: 40, target: 'opponent', priority: 1 }),
    mv({ id: 'guard', type: 'Normal', category: 'status', power: 0, target: 'self', protect: true, priority: 4 }),
    mv({ id: 'rest', type: 'Normal', category: 'status', power: 0, target: 'self', heal: 0.5 }),
    mv({ id: 'mend', type: 'Fairy', category: 'status', power: 0, target: 'ally', heal: 0.5 }),
    mv({ id: 'sunup', type: 'Fire', category: 'status', power: 0, target: 'field', weather: 'heatwave' }),
    mv({ id: 'dust', type: 'Rock', category: 'status', power: 0, target: 'field', weather: 'duststorm' }),
    mv({ id: 'sharpen', type: 'Normal', category: 'status', power: 0, target: 'self', boosts: { atk: 2 } }),
    mv({ id: 'snarl', type: 'Normal', category: 'status', power: 0, target: 'opponent', boosts: { atk: -1 } }),
    mv({ id: 'zap', type: 'Electric', category: 'status', power: 0, target: 'opponent', status: 'paralysis' }),
    mv({ id: 'toxin', type: 'Poison', category: 'status', power: 0, target: 'opponent', status: 'poison' }),
    mv({ id: 'lullaby', type: 'Psychic', category: 'status', power: 0, target: 'opponent', status: 'sleep' }),
    mv({ id: 'chill', type: 'Ice', category: 'status', power: 0, target: 'opponent', status: 'freeze' }),
    mv({ id: 'quake', type: 'Ground', category: 'physical', power: 100, target: 'allAdjacent' }),
    mv({ id: 'shadow', type: 'Ghost', category: 'special', power: 80, target: 'opponent' }),
    mv({ id: 'nuke', type: 'Normal', category: 'physical', power: 1000, target: 'opponent' }),
    mv({ id: 'onepp', type: 'Normal', category: 'physical', power: 40, target: 'opponent', pp: 1 }),
    mv({ id: 'leech', type: 'Grass', category: 'special', power: 60, target: 'opponent', drain: 0.5 }),
    mv({ id: 'ram', type: 'Normal', category: 'physical', power: 100, target: 'opponent', recoil: 1 / 3 }),
    mv({ id: 'beam', type: 'Grass', category: 'special', power: 120, target: 'opponent', charge: true, sunSkip: true }),
    mv({ id: 'gigablast', type: 'Normal', category: 'special', power: 150, target: 'opponent', recharge: true }),
    mv({ id: 'skydive', type: 'Flying', category: 'physical', power: 90, target: 'opponent', charge: true, chargeState: 'air' }),
    mv({ id: 'tunnel', type: 'Ground', category: 'physical', power: 80, target: 'opponent', charge: true, chargeState: 'ground' }),
    mv({ id: 'submerge', type: 'Water', category: 'physical', power: 80, target: 'opponent', charge: true, chargeState: 'water' }),
    mv({ id: 'gusty', type: 'Normal', category: 'special', power: 40, target: 'opponent', chargeHit: ['air'], chargeHitDouble: true }),
    mv({ id: 'groundshaker', type: 'Ground', category: 'physical', power: 30, target: 'opponent', chargeHit: ['ground'], chargeHitDouble: true }),
    mv({ id: 'tidal', type: 'Water', category: 'special', power: 30, target: 'opponent', chargeHit: ['water'], chargeHitDouble: true }),
    mv({ id: 'squirt', type: 'Water', category: 'special', power: 40, target: 'opponent' }),
  ].map((m) => [m.id, m]),
);

export const dex: Dex = {
  species,
  moves,
  items: {
    moss: { id: 'moss', name: 'Moss', description: '', effect: { kind: 'residualHeal', fraction: 1 / 16 } },
    gauntlet: { id: 'gauntlet', name: 'Gauntlet', description: '', effect: { kind: 'choiceAtk', multiplier: 1.5 } },
    specs: { id: 'specs', name: 'Specs', description: '', effect: { kind: 'choiceSpa', multiplier: 1.5 } },
    scarf: { id: 'scarf', name: 'Scarf', description: '', effect: { kind: 'choiceSpe', multiplier: 1.5 } },
    vest: { id: 'vest', name: 'Vest', description: '', effect: { kind: 'assaultVest' } },
    cureany: { id: 'cureany', name: 'CureAll', description: '', effect: { kind: 'cureStatus', status: 'any' } },
    resistb: { id: 'resistb', name: 'ResistFire', description: '', effect: { kind: 'resistBerry', type: 'Fire' } },
    helmet: { id: 'helmet', name: 'Helmet', description: '', effect: { kind: 'hurtAttacker', side: 'physical', fraction: 1 / 6 } },
    pherb: { id: 'pherb', name: 'PowerHerb', description: '', effect: { kind: 'powerHerb' } },
    fexp: { id: 'fexp', name: 'FlameOrb', description: '', effect: { kind: 'selfStatus', status: 'burn' } },
    wherb: { id: 'wherb', name: 'WhiteHerb', description: '', effect: { kind: 'whiteHerb' } },
    leppa: { id: 'leppa', name: 'Leppa', description: '', effect: { kind: 'leppaBerry', amount: 10 } },
    cloak: { id: 'cloak', name: 'Cloak', description: '', effect: { kind: 'covertCloak' } },
    belt: { id: 'belt', name: 'Belt', description: '', effect: { kind: 'damageAmp', multiplier: 1.2, when: 'supereffective' } },
    band10: { id: 'band10', name: 'FocusBand', description: '', effect: { kind: 'chanceSurvive', fraction: 0.1 } },
    balloon: { id: 'balloon', name: 'Balloon', description: '', effect: { kind: 'airBalloon' } },
    wpol: { id: 'wpol', name: 'WeaknessPolicy', description: '', effect: { kind: 'weaknessPolicy', boosts: { atk: 2, spa: 2 } } },
    core: { id: 'core', name: 'Core', description: '', effect: { kind: 'powerRecoil', multiplier: 1.3, recoil: 0.1 } },
    pin: { id: 'pin', name: 'Pin', description: '', effect: { kind: 'focusSurvive' } },
    seed: { id: 'seed', name: 'Seed', description: '', effect: { kind: 'pinchHeal', fraction: 0.25 } },
    shellbell: { id: 'shellbell', name: 'ShellBell', description: '', effect: { kind: 'shellBell', fraction: 1 / 8 } },
    coal: { id: 'coal', name: 'Coal', description: '', effect: { kind: 'typeBoost', type: 'Fire', multiplier: 1.2 } },
  },
};

export interface MemberSpec {
  species: string;
  moves?: string[];
  item?: string;
  nature?: string;
}

/** Builds a 6-creature team: given members first, then filler. Unknown items ('none') are ignored by the engine. */
export function team(members: (MemberSpec | string)[], fillMoves = ['tackle', 'guard', 'rest', 'jab']): TeamSet {
  const list = members.map((m) => (typeof m === 'string' ? { species: m } : m));
  const fillers = ['sloth', 'steelix', 'frosty', 'boulder', 'tidal', 'sprout', 'wisp', 'blazer'];
  for (const f of fillers) {
    if (list.length >= 6) break;
    if (!list.some((m) => m.species === f)) list.push({ species: f });
  }
  return {
    name: 'test',
    members: list.map((m) => ({ species: m.species, moves: m.moves ?? fillMoves, item: m.item ?? 'none', nature: m.nature })),
  };
}

export function moveIndex(t: TeamSet, member: number, move: string): number {
  return t.members[member].moves.indexOf(move);
}
