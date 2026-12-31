// The team-copy name helper (feat/teamcopy): "Copy of <name>", deduped against existing
// names with numeric suffixes, always within the 30-character team-name limit.
import { describe, expect, it } from 'vitest';
import { copyTeamName } from '../src/teams';
import { TEAM_NAME_MAX } from '../src/validate';

describe('copyTeamName', () => {
  it('prefixes "Copy of"', () => {
    expect(copyTeamName('Champs')).toBe('Copy of Champs');
  });

  it('suffixes when the copy would clash with an existing name', () => {
    expect(copyTeamName('Champs', ['Copy of Champs'])).toBe('Copy of Champs 2');
    expect(copyTeamName('Champs', ['Copy of Champs', 'Copy of Champs 2'])).toBe('Copy of Champs 3');
  });

  it('never exceeds the team-name limit', () => {
    const long = 'A'.repeat(TEAM_NAME_MAX);
    const n = copyTeamName(long);
    expect(n.length).toBeLessThanOrEqual(TEAM_NAME_MAX);
    expect(n).toBe(`Copy of ${'A'.repeat(TEAM_NAME_MAX - 8)}`);
    // Clashes on a truncated name still fit the limit with the suffix.
    const n2 = copyTeamName(long, [n]);
    expect(n2.length).toBeLessThanOrEqual(TEAM_NAME_MAX);
    expect(n2.endsWith(' 2')).toBe(true);
  });

  it('dedupes against arbitrary existing names, not just copies', () => {
    expect(copyTeamName('Champs', ['Copy of Champs 2'])).toBe('Copy of Champs');
  });
});
