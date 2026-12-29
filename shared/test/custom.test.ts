// Custom mechanics: the underdog stat-boost items (Light-Ball-style), their eligibility and
// stat math, the tendency targeting against the line's final-stage stats, and the engine
// gate — with the rule off (and by default) battles must be byte-identical to the stock engine.
import { describe, expect, it } from 'vitest';
import {
  NO_RULES, parseRules, underdogBoost, underdogRejection, underdogAnnouncement, validateTeam,
  calcStats, createBattle, DEX, notFullyEvolved, type BattleEvent, type StatName, type TeamSet,
} from '../src';

const rulesOn = { ...NO_RULES, customMechanics: true };

/** A member with its own first four learnset moves (validateTeam requires exactly 4 learnable moves). */
const member = (species: string, item: string, nature?: string) => ({
  species,
  moves: DEX.species[species].learnset.slice(0, 4),
  item,
  nature,
});

/**
 * A valid 6-slot team around the member under test: weak filler creatures with their own
 * distinct real items (validateTeam rejects an empty item slot and repeats).
 */
const teamAround = (m: { species: string; item: string; nature?: string }): TeamSet => {
  const fillSpecies = ['caterpie', 'weedle', 'magikarp', 'pidgey', 'zubat', 'spearow'].filter((s) => s !== m.species);
  const fillItems = ['oran-berry', 'sitrus-berry', 'cheri-berry', 'rawst-berry', 'aspear-berry'];
  return {
    name: 't',
    members: [member(m.species, m.item, m.nature), ...fillSpecies.slice(0, 5).map((s, i) => member(s, fillItems[i]))].slice(0, 6),
  };
};

const neutralStats = (species: string) => calcStats(DEX.species[species].baseStats, 50);

const gateTeams = (): [TeamSet, TeamSet] => [teamAround(member('rattata', 'underdog-charm')), teamAround(member('raticate', ''))];

describe('underdog eligibility (base stat total, evolution stage)', () => {
  it('accepts a weak basic holder (Rattata, BST 253, NFE)', () => {
    expect(underdogRejection(DEX, 'rattata', 'underdog-charm')).toBeNull();
    const v = validateTeam(DEX, teamAround(member('rattata', 'underdog-charm')), rulesOn);
    expect(v.ok).toBe(true);
  });

  it('rejects an already-strong holder with a clear reason (Machamp, BST 505)', () => {
    expect(underdogRejection(DEX, 'machamp', 'underdog-charm')).toMatch(/too strong for underdog items \(base stat total 505, limit 450\)/);
    const v = validateTeam(DEX, teamAround(member('machamp', 'underdog-charm')), rulesOn);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join(' ')).toMatch(/Slot 1: Machamp is too strong/);
  });

  it('rejects at the exact 450 boundary and accepts just below it', () => {
    // Sandslash sits exactly on the limit: rejected. Fearow (442, final stage) is eligible.
    expect(underdogRejection(DEX, 'sandslash', 'underdog-charm')).toMatch(/base stat total 450/);
    expect(underdogRejection(DEX, 'fearow', 'underdog-charm')).toBeNull();
  });

  it('multiplier curve: ×2.0 for a not-fully-evolved holder under BST 350, ×1.5 otherwise', () => {
    // Boundary pair: Pidgeotto (NFE, 349) doubles; Growlithe (NFE, exactly 350) does not.
    expect(underdogBoost(DEX, 'pidgeotto', 'underdog-charm')!.multiplier).toBe(2);
    expect(underdogBoost(DEX, 'growlithe', 'underdog-charm')!.multiplier).toBe(1.5);
    // A final-stage creature never gets ×2, however weak (Butterfree 395, Shedinja 236, Ditto 288).
    expect(underdogBoost(DEX, 'butterfree', 'underdog-charm')!.multiplier).toBe(1.5);
    expect(underdogBoost(DEX, 'shedinja', 'underdog-charm')!.multiplier).toBe(1.5);
    expect(underdogBoost(DEX, 'ditto', 'underdog-charm')!.multiplier).toBe(1.5);
    // Mid-tier NFE (Haunter 405): eligible but only ×1.5.
    expect(underdogBoost(DEX, 'haunter', 'underdog-charm')!.multiplier).toBe(1.5);
  });

  it('is rule-gated: with the custom rule off a team holding the items stays valid (the item is inert)', () => {
    const t = teamAround(member('machamp', 'underdog-charm'));
    expect(validateTeam(DEX, t, NO_RULES).ok).toBe(true);
    expect(validateTeam(DEX, t).ok).toBe(true);
  });

  it('mega-holder rule: eligibility is computed on the BASE species, and the boost never reaches a transformed forme', () => {
    // Beedrill has a Mega forme, but the BASE species (BST 395) is what decides: it may hold
    // the item. One item per creature means an underdog holder can never also hold its Mega
    // Stone, so no live battle path combines the boost with a transformed forme; the engine
    // also recomputes stats from the forme's baseStats on any forme change, which drops the
    // boost by construction (megaEvolve → applyForm uses calcStats without the multiplier).
    expect(notFullyEvolved('beedrill')).toBe(false); // final stage
    expect(underdogRejection(DEX, 'beedrill', 'underdog-charm')).toBeNull();
    const boost = underdogBoost(DEX, 'beedrill', 'underdog-charm')!;
    expect(boost).toMatchObject({ multiplier: 1.5, stats: ['atk', 'spe'] }); // base species' own stats
  });
});

describe('underdog stat math (Lv50, max IVs, floored like the nature math)', () => {
  it('×2.0 goes only to the targeted stats; HP never changes (Caterpie: Sp. Atk + Speed)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('caterpie', 'underdog-charm')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('caterpie');
    const c = state.sides[0].team[0];
    // Line final = Butterfree (spa 90 > spe 70 > atk 45): the charm targets Sp. Atk and Speed.
    expect(c.stats.spa).toBe(neutral.spa * 2);
    expect(c.stats.spe).toBe(neutral.spe * 2);
    expect(c.stats.atk).toBe(neutral.atk); // not targeted
    expect(c.stats.def).toBe(neutral.def);
    expect(c.stats.spd).toBe(neutral.spd);
    expect(c.stats.hp).toBe(neutral.hp); // HP is never multiplied (Light-Ball rule)
    expect(c.stats.hp).toBe(c.maxHp);
  });

  it('×1.5 floors exactly (Haunter: Sp. Atk 135 → 202, Speed 115 → 172)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('haunter', 'underdog-charm')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('haunter');
    const c = state.sides[0].team[0];
    expect(neutral.spa).toBe(135);
    expect(c.stats.spa).toBe(202); // floor(135 × 1.5)
    expect(neutral.spe).toBe(115);
    expect(c.stats.spe).toBe(172); // floor(115 × 1.5)
    expect(c.stats.atk).toBe(neutral.atk);
  });

  it('nature composes with the boost (the multiplier applies to the nature-adjusted stat)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('caterpie', 'underdog-charm', 'adamant')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const c = state.sides[0].team[0];
    const neutral = neutralStats('caterpie');
    // Adamant: atk ×1.1 first; the ×2 boost applies to the targeted spa (×0.9 nature) and spe.
    expect(c.stats.spa).toBe(Math.floor(Math.floor(neutral.spa * 0.9) * 2));
    expect(c.stats.atk).toBe(Math.floor(neutral.atk * 1.1)); // untargeted: nature only
    expect(c.stats.spe).toBe(neutral.spe * 2);
  });

  it('the defensive item targets the line\'s Defense-side stats (Geodude → Golem: Def + Sp. Def ×2)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('geodude', 'underdog-ward')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('geodude');
    const c = state.sides[0].team[0];
    expect(c.stats.def).toBe(neutral.def * 2);
    expect(c.stats.spd).toBe(neutral.spd * 2);
    expect(c.stats.atk).toBe(neutral.atk); // offense stats untouched by the ward
    expect(c.stats.hp).toBe(neutral.hp);
  });

  it('ties in the line\'s final stats break toward the canonical stat order (Ditto: Atk + Sp. Atk)', () => {
    const boost = underdogBoost(DEX, 'ditto', 'underdog-charm')!;
    expect(boost.stats).toEqual(['atk', 'spa']); // the final stat pool is all 48s: stable sort keeps atk, spa
  });
});

describe('tendency targeting follows the line\'s final stage', () => {
  it('a fast-attacker line gets Attack + Speed (Rattata → Raticate)', () => {
    const boost = underdogBoost(DEX, 'rattata', 'underdog-charm')!;
    expect(boost.stats).toEqual(['spe', 'atk']); // Raticate: spe 97, atk 81 vs spa 50 (ranked strongest first)
    expect(boost.multiplier).toBe(2);
  });

  it('a bulky line gets Defense + Sp. Def (Geodude → Golem)', () => {
    const boost = underdogBoost(DEX, 'geodude', 'underdog-ward')!;
    expect(boost.stats).toEqual(['def', 'spd']); // Golem: def 130, spd 65
  });

  it('a line that ends special gets Sp. Atk even when the holder is physical-leaning (Caterpie → Butterfree)', () => {
    const boost = underdogBoost(DEX, 'caterpie', 'underdog-charm')!;
    expect(boost.stats).toEqual(['spa', 'spe']); // guided by Butterfree, not by Caterpie itself
  });

  it('branching lines without a unique final use the holder\'s own stats (Eevee)', () => {
    const boost = underdogBoost(DEX, 'eevee', 'underdog-charm')!;
    expect(boost.stats).toEqual(['atk', 'spe']); // Eevee: atk 55, spe 55 vs spa 45 (stable tie-break)
  });
});

describe('engine gate: default battles are byte-identical, the rule applies the boost once and announces it', () => {
  it('with the rule off (default) the stats are neutral and no announcement exists', () => {
    const { state, events } = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7);
    expect(state.sides[0].team[0].stats).toEqual(neutralStats('rattata'));
    expect(JSON.stringify(events)).not.toContain('CUSTOM');
  });

  it('the serialized battle with no custom items is byte-identical with the gate on or off', () => {
    const plain = (): [TeamSet, TeamSet] => [teamAround(member('rattata', '')), teamAround(member('raticate', ''))];
    const off = createBattle(DEX, 'singles', plain(), ['A', 'B'], 7);
    const on = createBattle(DEX, 'singles', plain(), ['A', 'B'], 7, undefined, true);
    expect(JSON.stringify(on)).toBe(JSON.stringify(off));
  });

  it('with the rule on the boost applies exactly once and the holder\'s side is announced at battle start', () => {
    const off = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7);
    const on = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, true);
    expect(on.state.sides[0].team[0].stats.atk).toBe(off.state.sides[0].team[0].stats.atk * 2);
    expect(on.state.sides[0].team[0].stats.spe).toBe(off.state.sides[0].team[0].stats.spe * 2);
    expect(on.state.sides[0].team[0].stats.hp).toBe(off.state.sides[0].team[0].stats.hp);
    // Exactly one CUSTOM note, scoped to the holder's own side (the itemless opponent gets none).
    const notes = on.events.filter((e: BattleEvent) => e.t === 'info' && e.msg.includes('CUSTOM'));
    expect(notes).toHaveLength(1);
    const note = notes[0] as Extract<BattleEvent, { t: 'info' }>;
    expect(note.side).toBe(0);
    expect(note.msg).toBe(underdogAnnouncement('Rattata', 'underdog-charm', underdogBoost(DEX, 'rattata', 'underdog-charm')!));
    expect(note.msg).toBe('CUSTOM: Rattata\'s Underdog Charm doubles its Speed and Attack (×2.0)');
  });

  it('the boost is applied at creature init (buildCreature), not per turn: it never compounds', () => {
    const { state } = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, true);
    expect(state.sides[0].team[0].stats.atk).toBe(neutralStats('rattata').atk * 2); // exactly ×2 of the stock stat
  });
});

describe('rules serialization: lobby checkbox → parseRules → engine gate', () => {
  it('garbage is coerced to false; only boolean true passes', () => {
    expect(parseRules({ customMechanics: true }).customMechanics).toBe(true);
    expect(parseRules({ customMechanics: 'yes' }).customMechanics).toBe(false);
    expect(parseRules({ customMechanics: 1 }).customMechanics).toBe(false);
    expect(parseRules({}).customMechanics).toBe(false);
    expect(parseRules('junk').customMechanics).toBe(false);
    expect(parseRules(undefined).customMechanics).toBe(false);
    expect(NO_RULES.customMechanics).toBe(false);
  });

  it('the parsed flag drives the engine gate', () => {
    const parsed = parseRules({ customMechanics: true });
    const on = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, parsed.customMechanics);
    expect(on.state.sides[0].team[0].stats.atk).toBe(neutralStats('rattata').atk * 2);
    const off = parseRules({ customMechanics: 'garbage' });
    const neutral = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, off.customMechanics);
    expect(neutral.state.sides[0].team[0].stats).toEqual(neutralStats('rattata'));
  });
});

// Reassurance for the StatName import used in the helper types above.
export type { StatName };
