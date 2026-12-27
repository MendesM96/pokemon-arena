import { blockedClass, type TeamRules } from './data/rarity';
import { blockedRegion } from './data/regions';
import { NATURE_LIST } from './data/natures';
import { Rng } from './rng';
import type { Dex, TeamSet } from './types';
import { TEAM_SIZE } from './validate';

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A random legal team (6 different creatures, 4 moves each, 6 different items). */
export function randomTeam(dex: Dex, seed: number, name = 'Random Team', rules?: TeamRules): TeamSet {
  const rng = new Rng({ rng: seed | 0 });
  const species = shuffle(Object.keys(dex.species).filter((id) => !blockedClass(id, rules) && !blockedRegion(id, rules)), rng).slice(0, TEAM_SIZE);
  const items = shuffle(Object.keys(dex.items), rng);
  return {
    name,
    members: species.map((id, i) => ({
      species: id,
      moves: shuffle(dex.species[id].learnset, rng).slice(0, 4),
      item: items[i % items.length],
      ability: pickAbility(dex, id, rng),
      nature: NATURE_LIST[rng.int(NATURE_LIST.length)].id,
    })),
  };
}

/** A random ability from the species' list ('' when it has none). */
function pickAbility(dex: Dex, id: string, rng: Rng): string | undefined {
  const list = dex.species[id]?.abilities ?? [];
  return list.length ? list[rng.int(list.length)]! : undefined;
}
