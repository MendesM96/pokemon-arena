import { blockedClass, type TeamRules } from './data/rarity';
import { blockedRegion } from './data/regions';
import { itemRejection } from './data/itemRules';
import { NATURES } from './data/natures';
import { CUSTOM_ABILITIES, CUSTOM_MOVES, CUSTOM_SPECIES, dexFor } from './data/custom';
import { WEATHER_ABILITIES, WEATHER_MOVES } from './data/nightfog';
import { genderFormeOf, GENDER_FORMES, GENDER_FORME_SPECIES, genderRejection } from './data/genders';
import type { Dex, Gender, TeamMemberSet, TeamSet } from './types';

export const TEAM_SIZE = 6;
export const MOVES_PER_CREATURE = 4;
export const TEAM_NAME_MAX = 30;

export type TeamValidation = { ok: true; team: TeamSet } | { ok: false; errors: string[] };

/**
 * Validates an untrusted team object. Returns a normalized copy (unknown fields stripped).
 * Rules: 6 members, existing species, no repeated species, exactly 4 distinct learnable moves,
 * an existing held item, no repeated item, and a name of 1..30 characters.
 * `size` overrides the member count for team-battle rooms: a duo seat brings exactly 3,
 * a solo side still 6. The species / item uniqueness clauses stay per team (per USER squad —
 * two users on one side may legally hold the same item, as two trainers would in the real games).
 */
export function validateTeam(dex: Dex, input: unknown, rules?: TeamRules, size = TEAM_SIZE): TeamValidation {
  // Custom creatures, moves and abilities only exist under its rule (or when the caller passes the full dex).
  dex = dexFor(dex, rules);
  const needsCustom = 'is custom content: the battle must enable custom mechanics';
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['Team must be an object'] };
  const raw = input as { name?: unknown; members?: unknown };
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) errors.push('Team name is required');
  else if (name.length > TEAM_NAME_MAX) errors.push(`Team name must be at most ${TEAM_NAME_MAX} characters`);
  if (!Array.isArray(raw.members)) return { ok: false, errors: [...errors, 'Team members must be a list'] };
  if (raw.members.length !== size) errors.push(`This battle needs exactly ${size} creatures`);

  const seenSpecies = new Set<string>();
  const seenItems = new Set<string>();
  const members: TeamMemberSet[] = [];
  raw.members.slice(0, size + 1).forEach((m: unknown, i: number) => {
    const label = `Slot ${i + 1}`;
    if (!m || typeof m !== 'object') {
      errors.push(`${label}: invalid entry`);
      return;
    }
    const mm = m as { species?: unknown; moves?: unknown; item?: unknown; ability?: unknown; nature?: unknown; gender?: unknown };
    const species = typeof mm.species === 'string' ? dex.species[mm.species] : undefined;
    if (!species || !Object.prototype.hasOwnProperty.call(dex.species, mm.species as string)) {
      const custom = typeof mm.species === 'string' && Object.prototype.hasOwnProperty.call(CUSTOM_SPECIES, mm.species) ? CUSTOM_SPECIES[mm.species] : null;
      errors.push(custom ? `${label}: ${custom.name} ${needsCustom}` : `${label}: unknown creature`);
      return;
    }
    const blocked = blockedClass(species.id, rules);
    if (blocked) errors.push(`${label}: ${species.name} is a ${blocked} creature and is not allowed here`);
    const region = blockedRegion(species.id, rules);
    if (region) errors.push(`${label}: ${species.name} is from ${region.name} and is not allowed here`);
    if (seenSpecies.has(species.id)) errors.push(`${label}: ${species.name} is already on the team`);
    seenSpecies.add(species.id);

    const moves = Array.isArray(mm.moves) ? mm.moves : [];
    if (moves.length !== MOVES_PER_CREATURE) errors.push(`${label}: ${species.name} needs exactly ${MOVES_PER_CREATURE} moves`);
    const seenMoves = new Set<string>();
    for (const mv of moves.slice(0, MOVES_PER_CREATURE + 1)) {
      if (typeof mv !== 'string' || !species.learnset.includes(mv) || !dex.moves[mv]) {
        const custom = typeof mv === 'string' && !dex.moves[mv] && Object.prototype.hasOwnProperty.call({ ...CUSTOM_MOVES, ...WEATHER_MOVES }, mv) ? { ...CUSTOM_MOVES, ...WEATHER_MOVES }[mv] : null;
        errors.push(custom ? `${label}: ${custom.name} ${needsCustom}` : `${label}: ${species.name} cannot learn ${String(mv)}`);
      } else if (seenMoves.has(mv)) {
        errors.push(`${label}: ${dex.moves[mv].name} is listed twice`);
      }
      if (typeof mv === 'string') seenMoves.add(mv);
    }

    const itemId = typeof mm.item === 'string' ? mm.item : '';
    // hasOwnProperty, not a bare lookup: garbage like 'constructor' must read as an unknown item.
    const itemData = itemId && Object.prototype.hasOwnProperty.call(dex.items, itemId) ? dex.items[itemId] : undefined;
    if (!itemId || !itemData) errors.push(`${label}: unknown held item`);
    // Custom-mechanics items are exempt from the one-holder rule: several creatures on the
    // same team may hold the same underdog item (each holder is still eligibility-checked).
    else if (!itemData.custom && seenItems.has(itemId)) errors.push(`${label}: ${itemData.name} is already held by another creature`);
    if (itemData && !itemData.custom) seenItems.add(itemId);

    // Item eligibility, both layers through the one shared helper: canon species-locked items
    // (Light Ball) are rejected ALWAYS — a real-game rule, independent of any toggle — while
    // custom-mechanics items stay rule-gated (with the flag off the item is inert and legal).
    // The client passes this as a hint (editor / lobby), the server re-checks with the parsed rules.
    if (itemId && dex.items[itemId]) {
      const rejection = itemRejection(dex, species.id, itemId, rules);
      if (rejection) errors.push(`${label}: ${rejection}`);
    }

    const abilityId = typeof mm.ability === 'string' ? mm.ability : '';

    // Gender: allowed only when the species actually has it (PokeAPI gender rate) and it is the
    // species' own gender. Missing/undefined = genderless — old teams keep playing unchanged.
    // For the stat-split species (GENDER_FORMES) the gender SELECTS the forme, so both genders
    // are legal and the chosen ability must belong to the SELECTED forme (Meowstic ♀ swaps
    // Prankster for Competitive).
    const gender: Gender | undefined = mm.gender === 'M' || mm.gender === 'F' ? mm.gender : undefined;
    const gForme = gender ? GENDER_FORMES[species.id] : undefined;
    const rejection = gender ? genderRejection(species.id, gender) : null;
    if (gender && rejection) errors.push(`${label}: ${species.name} ${rejection}`);
    const abilityPool = gForme && gender
      ? GENDER_FORME_SPECIES[genderFormeOf(species.id, gender)]?.abilities ?? species.abilities
      : species.abilities;
    if (abilityId && !(abilityPool ?? []).includes(abilityId)) {
      const custom = Object.prototype.hasOwnProperty.call({ ...CUSTOM_ABILITIES, ...WEATHER_ABILITIES }, abilityId) && !rules?.customMechanics ? { ...CUSTOM_ABILITIES, ...WEATHER_ABILITIES }[abilityId] : null;
      errors.push(custom ? `${label}: ${custom.name} ${needsCustom}` : `${label}: ${species.name} cannot have that ability`);
    }

    // Unknown / missing natures fall back to neutral (undefined): old teams keep playing unchanged.
    const natureId = typeof mm.nature === 'string' && NATURES[mm.nature] ? mm.nature : undefined;

    members.push({ species: species.id, moves: moves.filter((x): x is string => typeof x === 'string'), item: itemId, ability: abilityId || undefined, nature: natureId, gender });
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, team: { name, members } };
}
