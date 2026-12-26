// Restricted creature classes. Servers can block them with BLOCK_LEGENDARY / BLOCK_MYTHICAL.
export const LEGENDARY_IDS: readonly string[] = ['articuno', 'zapdos', 'moltres'];
export const MYTHICAL_IDS: readonly string[] = ['mew', 'mewtwo'];

export type SpeciesClass = 'legendary' | 'mythical' | null;

export function speciesClass(id: string): SpeciesClass {
  if (LEGENDARY_IDS.includes(id)) return 'legendary';
  if (MYTHICAL_IDS.includes(id)) return 'mythical';
  return null;
}

/** Which restricted classes are not allowed. */
export interface TeamRules {
  blockLegendary: boolean;
  blockMythical: boolean;
}

export const NO_RULES: TeamRules = { blockLegendary: false, blockMythical: false };

/** The class that blocks this species under the rules, or null when it is allowed. */
export function blockedClass(id: string, rules: TeamRules | undefined): 'legendary' | 'mythical' | null {
  const c = speciesClass(id);
  if (c === 'legendary' && rules?.blockLegendary) return c;
  if (c === 'mythical' && rules?.blockMythical) return c;
  return null;
}
