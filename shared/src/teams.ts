import { blockedClass, type TeamRules } from './data/rarity';
import { blockedRegion } from './data/regions';
import { dexFor } from './data/custom';
import { NATURE_LIST } from './data/natures';
import { Rng } from './rng';
import type { Dex, TeamSet } from './types';
import { TEAM_NAME_MAX, TEAM_SIZE } from './validate';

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
  dex = dexFor(dex, rules);
  const rng = new Rng({ rng: seed | 0 });
  const species = shuffle(Object.keys(dex.species).filter((id) => !blockedClass(id, rules) && !blockedRegion(id, rules)), rng).slice(0, TEAM_SIZE);
  const itemIds = shuffle(Object.keys(dex.items), rng);
  const used = new Set<string>();
  return {
    name,
    members: species.map((id) => {
      // Species-locked items (Light Ball) are only in the pool for a species that may hold them.
      const holdable = itemIds.filter((itemId) => !used.has(itemId)
        && !(dex.items[itemId]?.speciesOnly && !dex.items[itemId]!.speciesOnly!.includes(id)));
      const item = holdable[0] ?? itemIds.find((itemId) => !used.has(itemId) && !dex.items[itemId]?.speciesOnly) ?? '';
      if (item) used.add(item);
      return {
        species: id,
        moves: shuffle(dex.species[id].learnset, rng).slice(0, 4),
        item,
        ability: pickAbility(dex, id, rng),
        nature: NATURE_LIST[rng.int(NATURE_LIST.length)].id,
      };
    }),
  };
}

/** A random ability from the species' list ('' when it has none). */
function pickAbility(dex: Dex, id: string, rng: Rng): string | undefined {
  const list = dex.species[id]?.abilities ?? [];
  return list.length ? list[rng.int(list.length)]! : undefined;
}

/**
 * The name for a copy of a team: "Copy of <name>", deduped against names already in use
 * ("Copy of <name> 2", " 3", ...) and always within the team-name length limit.
 */
export function copyTeamName(name: string, existing: readonly string[] = []): string {
  const taken = new Set(existing);
  let base = `Copy of ${name}`;
  if (base.length > TEAM_NAME_MAX) base = base.slice(0, TEAM_NAME_MAX);
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) {
    const suffix = ` ${n}`;
    candidate = base.slice(0, TEAM_NAME_MAX - suffix.length) + suffix;
  }
  return candidate;
}
