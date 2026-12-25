import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { randomTeam } from '../src/teams';
import { validateTeam } from '../src/validate';
import type { TeamSet } from '../src/types';

const good = (): TeamSet => ({
  name: 'My Team',
  members: [
    { species: 'emberpup', moves: ['flame_lash', 'blaze_wave', 'rush_strike', 'bulwark'], item: 'ember_coal' },
    { species: 'tidekit', moves: ['torrent_beam', 'surging_wave', 'rain_call', 'bulwark'], item: 'tide_pearl' },
    { species: 'sproutle', moves: ['leaf_edge', 'sap_drain', 'photosynth', 'slumber_spores'], item: 'moss_cloak' },
    { species: 'voltail', moves: ['arc_bolt', 'voltage_surge', 'shock_net', 'overcharge'], item: 'volt_coil' },
    { species: 'brawlox', moves: ['brave_rush', 'swift_palm', 'muscle_flex', 'tremor_quake'], item: 'iron_gauntlet' },
    { species: 'seerling', moves: ['mind_pulse', 'glimmer_burst', 'soothing_glow', 'moon_mend'], item: 'last_stand_pin' },
  ],
});
const errs = (t: unknown) => {
  const r = validateTeam(DEX, t);
  return r.ok ? [] : r.errors;
};

describe('team validation', () => {
  it('accepts a legal team', () => {
    expect(validateTeam(DEX, good())).toEqual({ ok: true, team: good() });
  });
  it('accepts random legal teams', () => {
    for (let i = 0; i < 50; i++) expect(validateTeam(DEX, randomTeam(DEX, i)).ok).toBe(true);
  });
  it('requires exactly 6 creatures', () => {
    const t = good();
    t.members.pop();
    expect(errs(t).join()).toMatch(/exactly 6/);
    const t2 = good();
    t2.members.push({ ...t2.members[0], species: 'cindrake', item: 'drake_scale' });
    expect(errs(t2).join()).toMatch(/exactly 6/);
  });
  it('rejects repeated creatures', () => {
    const t = good();
    t.members[1] = { ...t.members[0], item: 'mender_berry' };
    expect(errs(t).join()).toMatch(/already on the team/);
  });
  it('rejects repeated items', () => {
    const t = good();
    t.members[1].item = 'ember_coal';
    expect(errs(t).join()).toMatch(/already held/);
  });
  it('rejects moves outside the learnset, wrong counts and duplicates', () => {
    const t = good();
    t.members[0].moves[0] = 'comet_fury';
    expect(errs(t).join()).toMatch(/cannot learn/);
    const t2 = good();
    t2.members[0].moves.pop();
    expect(errs(t2).join()).toMatch(/exactly 4 moves/);
    const t3 = good();
    t3.members[0].moves[1] = t3.members[0].moves[0];
    expect(errs(t3).join()).toMatch(/listed twice/);
    const t4 = good();
    t4.members[0].moves.push('hone');
    expect(errs(t4).join()).toMatch(/exactly 4 moves/);
  });
  it('rejects unknown creatures, moves and items', () => {
    const t = good();
    t.members[0].species = 'missingno';
    t.members[1].item = 'golden_ticket';
    t.members[2].moves[0] = 'laser';
    const e = errs(t).join();
    expect(e).toMatch(/unknown creature/);
    expect(e).toMatch(/unknown held item/);
    expect(e).toMatch(/cannot learn/);
  });
  it('rejects prototype-polluting keys', () => {
    const t = good() as unknown as { members: { species: string; item: string }[] };
    t.members[0].species = '__proto__';
    t.members[1].item = 'constructor';
    const e = errs(t).join();
    expect(e).toMatch(/unknown creature/);
    expect(e).toMatch(/unknown held item/);
  });
  it('validates the team name', () => {
    expect(errs({ ...good(), name: '   ' }).join()).toMatch(/name is required/);
    expect(errs({ ...good(), name: 'x'.repeat(31) }).join()).toMatch(/at most 30/);
  });
  it('rejects garbage input and strips unknown fields', () => {
    expect(errs(null)).not.toHaveLength(0);
    expect(errs('team')).not.toHaveLength(0);
    expect(errs({ name: 'a', members: 'nope' })).not.toHaveLength(0);
    expect(errs({ ...good(), members: [1, 2, 3, 4, 5, 6] })).not.toHaveLength(0);
    const dirty = good() as unknown as { hacked: boolean; members: Record<string, unknown>[] };
    dirty.hacked = true;
    dirty.members[0].level = 100;
    const r = validateTeam(DEX, dirty);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.team).toEqual(good());
      expect('hacked' in r.team).toBe(false);
    }
  });
});
