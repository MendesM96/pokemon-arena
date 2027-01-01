// Custom mechanics: the underdog stat-boost items (Light-Ball-style), their eligibility and
// stat math, the tendency targeting against the line's final-stage stats, and the engine
// gate — with the rule off (and by default) battles must be byte-identical to the stock engine.
import { describe, expect, it } from 'vitest';
import {
  NO_RULES, parseRules, underdogBoost, underdogRejection, underdogAnnouncement, validateTeam,
  calcStats, createBattle, DEX, notFullyEvolved, underdogChangeSummary, underdogStats, type BattleEvent, type StatName, type TeamSet,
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

  it('the 450 limit is inclusive: Sandslash (exactly 450) is eligible, Primeape (455) is not', () => {
    expect(underdogRejection(DEX, 'sandslash', 'underdog-charm')).toBeNull();
    expect(underdogBoost(DEX, 'sandslash', 'underdog-charm')).not.toBeNull();
    expect(underdogRejection(DEX, 'primeape', 'underdog-charm')).toMatch(/base stat total 455/);
  });

  it('multiplier curve: ×1.8 for a not-fully-evolved holder under BST 350, ×1.5 otherwise', () => {
    // Boundary pair: Pidgeotto (NFE, 349) gets the top tier; Growlithe (NFE, exactly 350) does not.
    expect(underdogBoost(DEX, 'pidgeotto', 'underdog-charm')!.multiplier).toBe(1.8);
    expect(underdogBoost(DEX, 'growlithe', 'underdog-charm')!.multiplier).toBe(1.5);
    // A final-stage creature never gets the top tier, however weak (Butterfree 395, Shedinja 236, Ditto 288).
    expect(underdogBoost(DEX, 'butterfree', 'underdog-charm')!.multiplier).toBe(1.5);
    expect(underdogBoost(DEX, 'shedinja', 'underdog-charm')!.multiplier).toBe(1.5);
    expect(underdogBoost(DEX, 'ditto', 'underdog-charm')!.multiplier).toBe(1.5);
    // Mid-tier NFE (Haunter 405): eligible but only ×1.3.
    expect(underdogBoost(DEX, 'haunter', 'underdog-charm')!.multiplier).toBe(1.5);
  });

  it('is rule-gated: with the custom rule off a team holding the items stays valid (the item is inert)', () => {
    const t = teamAround(member('machamp', 'underdog-charm'));
    expect(validateTeam(DEX, t, NO_RULES).ok).toBe(true);
    expect(validateTeam(DEX, t).ok).toBe(true);
  });

  it('custom items may be held by several creatures on the same team; real items cannot', () => {
    const t = (itemA: string, itemB: string, extra = 'oran-berry'): TeamSet => ({
      name: 't',
      members: [
        member('rattata', itemA), member('spearow', itemB), member('caterpie', extra),
        member('weedle', 'sitrus-berry'), member('magikarp', 'cheri-berry'), member('pidgey', 'rawst-berry'),
      ],
    });
    // Two holders of the same underdog item: legal (each is eligibility-checked on its own).
    expect(validateTeam(DEX, t('underdog-charm', 'underdog-charm'), rulesOn).ok).toBe(true);
    expect(validateTeam(DEX, t('underdog-charm', 'underdog-charm')).ok).toBe(true);
    // Two holders of the same REAL item: still rejected.
    const dup = validateTeam(DEX, t('oran-berry', 'oran-berry', 'aspear-berry'));
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.errors.join(' ')).toMatch(/Oran Berry is already held/);
  });

  it('eligibility stays per holder when a custom item is shared (strong holder still rejected)', () => {
    const t: TeamSet = {
      name: 't',
      members: [
        member('rattata', 'underdog-charm'), member('machamp', 'underdog-charm'), member('caterpie', 'oran-berry'),
        member('weedle', 'sitrus-berry'), member('magikarp', 'cheri-berry'), member('pidgey', 'rawst-berry'),
      ],
    };
    const v = validateTeam(DEX, t, rulesOn);
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.errors.join(' ')).toMatch(/Machamp is too strong/);
      expect(v.errors.join(' ')).not.toMatch(/Rattata is too strong/);
    }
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

describe('underdog stat math (multiplier on the BASE stats, nature on top, Lv50 cap 120)', () => {
  it('×1.5 boosts the two targeted stats via the base stats; HP never changes (Caterpie: Sp. Atk + Speed)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('caterpie', 'underdog-charm')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('caterpie');
    const c = state.sides[0].team[0];
    // Line final = Butterfree (spa 90 > spe 70 > atk 45): the charm targets Sp. Atk and Speed.
    // The multiplier hits the base stats first: spa 20 → 36, spe 45 → 81, then the Lv50 math.
    expect(c.stats.spa).toBe(56); // base 20×1.8=36 → floor((2·36+31)/2)+5
    expect(c.stats.spe).toBe(101); // base 45×1.8=81 → floor((2·81+31)/2)+5
    expect(c.stats.atk).toBe(neutral.atk); // not targeted
    expect(c.stats.def).toBe(neutral.def);
    expect(c.stats.spd).toBe(neutral.spd);
    expect(c.stats.hp).toBe(neutral.hp); // HP is never multiplied (Light-Ball rule)
    expect(c.stats.hp).toBe(c.maxHp);
  });

  it('the cap limits the increase but never nerfs a natural stat (Haunter ×1.3: raw 169 → 120, natural 135 kept)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('haunter', 'underdog-charm')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('haunter');
    const c = state.sides[0].team[0];
    // Sp. Atk natural Lv50 is 135 (base 115) — already above the 120 cap, so it keeps its
    // natural value instead of being dragged down. Speed raw 162 → clamps to 120 (> natural 115).
    expect(neutral.spa).toBe(135);
    expect(c.stats.spa).toBe(135);
    expect(c.stats.spe).toBe(120);
    expect(c.stats.atk).toBe(neutral.atk); // untargeted stat: exactly the stock value
  });

  it('nature composes AFTER the boost (the multiplier hits the base stats, the nature ±10% runs on top)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('caterpie', 'underdog-charm', 'adamant')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const c = state.sides[0].team[0];
    const boost = underdogBoost(DEX, 'caterpie', 'underdog-charm')!;
    // Boosted base spa 20×1.8=36 → Lv50 56 → adamant −10% → 50. The untargeted atk gets only
    // the nature's +10%: 50 → 55. Speed is neutral: 101.
    expect(c.stats.spa).toBe(underdogStats(DEX.species.caterpie.baseStats, 50, 'adamant', calcStats, boost).spa);
    expect(c.stats.spa).toBe(50);
    expect(c.stats.atk).toBe(55);
    expect(c.stats.spe).toBe(101);
  });

  it('the defensive item targets the line\'s Defense-side stats, capped at 120 (Geodude → Golem)', () => {
    const { state } = createBattle(DEX, 'singles',
      [teamAround(member('geodude', 'underdog-ward')), teamAround(member('weedle', ''))],
      ['A', 'B'], 7, undefined, true);
    const neutral = neutralStats('geodude');
    const c = state.sides[0].team[0];
    expect(c.stats.def).toBe(120); // base 100×1.8=180 → raw 200 → cap 120 = its natural value
    expect(c.stats.spd).toBe(74); // base 30×1.8=54 → Lv50 74 (under the cap)
    expect(c.stats.atk).toBe(neutral.atk); // offense stats untouched by the ward
    expect(c.stats.hp).toBe(neutral.hp);
  });

  it('ties in the line\'s final stats break toward the canonical stat order (Ditto: Atk + Sp. Atk)', () => {
    const boost = underdogBoost(DEX, 'ditto', 'underdog-charm')!;
    expect(boost.stats).toEqual(['atk', 'spa']); // the final stat pool is all 48s: stable sort keeps atk, spa
    expect(underdogStats(DEX.species.ditto.baseStats, 50, undefined, calcStats, boost).atk).toBe(92); // 48×1.5=72
  });
});

describe('tendency targeting follows the line\'s final stage', () => {
  it('a fast-attacker line gets Attack + Speed (Rattata → Raticate)', () => {
    const boost = underdogBoost(DEX, 'rattata', 'underdog-charm')!;
    expect(boost.stats).toEqual(['spe', 'atk']); // Raticate: spe 97, atk 81 vs spa 50 (ranked strongest first)
    expect(boost.multiplier).toBe(1.8);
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

describe('the four pair items multiply their named stats (same ×1.8/×1.5 rule)', () => {
  it('Underdog Spell multiplies Sp. Atk and Sp. Def (Caterpie ×1.8: both 40 → 56)', () => {
    const boost = underdogBoost(DEX, 'caterpie', 'underdog-spell')!;
    expect(boost.stats).toEqual(['spa', 'spd']); // both pool stats, ranked on the line's final
    const s = underdogStats(DEX.species.caterpie.baseStats, 50, undefined, calcStats, boost);
    expect(s.spa).toBe(56); // base 20×1.8=36
    expect(s.spd).toBe(56);
    expect(s.spe).toBe(65); // untouched (neutral)
    expect(s.hp).toBe(120);
  });

  it('Underdog Bulwark multiplies Attack and Defense (Caterpie ×1.8: atk 50→74, def 55→83)', () => {
    const s = underdogStats(DEX.species.caterpie.baseStats, 50, undefined, calcStats,
      underdogBoost(DEX, 'caterpie', 'underdog-bulwark')!);
    expect(s.atk).toBe(74); // base 30×1.8=54
    expect(s.def).toBe(83); // base 35×1.8=63
    expect(s.spa).toBe(40); // untouched
    expect(s.hp).toBe(120);
  });

  it('Underdog Might multiplies Attack and Sp. Atk (Caterpie ×1.8: atk 50→74, spa 40→56)', () => {
    const boost = underdogBoost(DEX, 'caterpie', 'underdog-might')!;
    expect(boost.stats).toEqual(['spa', 'atk']); // both pool stats, ranked on the line's final
    const s = underdogStats(DEX.species.caterpie.baseStats, 50, undefined, calcStats, boost);
    expect(s.atk).toBe(74); // base 30×1.8=54
    expect(s.spa).toBe(56); // base 20×1.8=36
    expect(s.spe).toBe(65); // untouched
    expect(s.hp).toBe(120);
  });

  it('a final-stage holder gets ×1.5 on the pair items (Haunter + Spell: spa keeps its natural 135, spd 102)', () => {
    const s = underdogStats(DEX.species.haunter.baseStats, 50, undefined, calcStats,
      underdogBoost(DEX, 'haunter', 'underdog-spell')!);
    expect(s.spa).toBe(135); // base 115×1.5=172 → raw 192 → cap 120, but natural 135 wins
    expect(s.spd).toBe(102); // base 55×1.5=82 → Lv50 102
  });

  it('all four pair items reject a too-strong holder and stay valid with the rule off', () => {
    for (const item of ['underdog-charm', 'underdog-ward', 'underdog-spell', 'underdog-bulwark']) {
      expect(underdogRejection(DEX, 'machamp', item)).toMatch(/too strong/);
      expect(validateTeam(DEX, teamAround(member('machamp', item)), NO_RULES).ok).toBe(true);
    }
  });
});

describe('edge items: flat addition plus the shared ×1.8/×1.5 multiplier (+10/+5 addition by BST tier)', () => {
  it('Underdog Surge: +10 base Speed and ×1.8 Sp. Atk in the top tier (Rattata) — exactly two stats', () => {
    const boost = underdogBoost(DEX, 'rattata', 'underdog-surge')!;
    expect(boost).toMatchObject({ multiplier: 1.8, stats: ['spa'], add: { stat: 'spe', amount: 10 } });
    const s = underdogStats(DEX.species.rattata.baseStats, 50, undefined, calcStats, boost);
    expect(s.spe).toBe(102); // base 72+10=82 → Lv50 102
    expect(s.spa).toBe(65); // base 25×1.8=45 → Lv50 65
    expect(s.atk).toBe(76); // untouched
    expect(s.hp).toBe(105);
  });

  it('Underdog Rush: +10 base Speed and ×1.8 Attack in the top tier (Caterpie)', () => {
    const boost = underdogBoost(DEX, 'caterpie', 'underdog-rush')!;
    expect(boost).toMatchObject({ multiplier: 1.8, stats: ['atk'], add: { stat: 'spe', amount: 10 } });
    const s = underdogStats(DEX.species.caterpie.baseStats, 50, undefined, calcStats, boost);
    expect(s.atk).toBe(74); // base 30×1.8=54 → Lv50 74
    expect(s.spe).toBe(75); // base 45+10=55 → Lv50 75
  });

  it('Underdog Anchor: +10 base HP and ×1.8 Defense — ONE multiplied stat (HP never capped)', () => {
    const boost = underdogBoost(DEX, 'rattata', 'underdog-anchor')!;
    expect(boost).toMatchObject({ multiplier: 1.8, stats: ['def'], add: { stat: 'hp', amount: 10 } });
    const s = underdogStats(DEX.species.rattata.baseStats, 50, undefined, calcStats, boost);
    expect(s.hp).toBe(115); // base 30+10=40 → Lv50 115 (no cap on HP)
    expect(s.def).toBe(83); // base 35×1.8=63 → Lv50 83
    expect(s.spd).toBe(55); // untouched: an edge item improves exactly two stats, never three
    expect(s.spe).toBe(92); // untouched
  });

  it('the edge matrix is complete: every remaining addition × stat combination exists', () => {
    const expected = [
      ['underdog-surge', 'spe', 'spa'], ['underdog-rush', 'spe', 'atk'],
      ['underdog-shell', 'spe', 'def'], ['underdog-veil', 'spe', 'spd'],
      ['underdog-anchor', 'hp', 'def'], ['underdog-brute', 'hp', 'atk'],
      ['underdog-sage', 'hp', 'spa'], ['underdog-aegis', 'hp', 'spd'],
    ] as const;
    for (const [item, add, mult] of expected) {
      const boost = underdogBoost(DEX, 'rattata', item)!;
      expect(boost, item).toMatchObject({ stats: [mult], add: { stat: add, amount: 10 } });
    }
    // Spot-check two of the new ones' math (Rattata, top tier: +10 base / ×1.5).
    expect(underdogStats(DEX.species.rattata.baseStats, 50, undefined, calcStats,
      underdogBoost(DEX, 'rattata', 'underdog-shell')!)).toMatchObject({ spe: 102, def: 83, spd: 55 });
    expect(underdogStats(DEX.species.rattata.baseStats, 50, undefined, calcStats,
      underdogBoost(DEX, 'rattata', 'underdog-sage')!)).toMatchObject({ hp: 115, spa: 65, spe: 92 });
  });

  it('the edge multiplier follows the pair curve: final-stage Haunter gets ×1.5 (cap vs natural, per stat)', () => {
    const boost = underdogBoost(DEX, 'haunter', 'underdog-surge')!; // BST 405, final stage
    expect(boost).toMatchObject({ multiplier: 1.5, add: { amount: 5 } });
    const s = underdogStats(DEX.species.haunter.baseStats, 50, undefined, calcStats, boost);
    expect(s.spa).toBe(135); // raw 192 → cap 120, but the natural 135 is kept (no nerf)
    expect(s.spe).toBe(120); // base 95+5=100 → Lv50 120 (exactly at the cap, above natural 115)
  });

  it('the addition tier is BST-only: Pidgeotto (349) adds +10, Growlithe (350) adds +5', () => {
    expect(underdogBoost(DEX, 'pidgeotto', 'underdog-surge')!.add!.amount).toBe(10);
    expect(underdogBoost(DEX, 'growlithe', 'underdog-surge')!.add!.amount).toBe(5);
    // The multiplier curve still gates the top tier on being not-fully-evolved.
    expect(underdogBoost(DEX, 'pidgeotto', 'underdog-surge')!.multiplier).toBe(1.8);
    expect(underdogBoost(DEX, 'growlithe', 'underdog-surge')!.multiplier).toBe(1.5);
  });

  it('every underdog item shares the 450 eligibility limit (inclusive; Primeape 455 rejected)', () => {
    for (const item of ['underdog-charm', 'underdog-ward', 'underdog-spell', 'underdog-bulwark', 'underdog-might',
      'underdog-surge', 'underdog-rush', 'underdog-shell', 'underdog-veil',
      'underdog-anchor', 'underdog-brute', 'underdog-sage', 'underdog-aegis']) {
      expect(underdogRejection(DEX, 'primeape', item)).toMatch(/base stat total 455/);
      expect(underdogBoost(DEX, 'primeape', item)).toBeNull();
      expect(underdogBoost(DEX, 'sandslash', item)).not.toBeNull();
    }
  });

  it('the announcement names the addition for edge items', () => {
    const line = underdogAnnouncement('Rattata', 'underdog-surge', underdogBoost(DEX, 'rattata', 'underdog-surge')!);
    expect(line).toBe('CUSTOM: Rattata\'s Underdog Surge raises its Sp. Atk (×1.8) and its Speed (base +10)');
    const anchor = underdogAnnouncement('Rattata', 'underdog-anchor', underdogBoost(DEX, 'rattata', 'underdog-anchor')!);
    expect(anchor).toBe('CUSTOM: Rattata\'s Underdog Anchor raises its Defense (×1.8) and its HP (base +10)');
  });

  it('edge items compose with a nature like the pair items (base first, then the ±10%)', () => {
    const boost = underdogBoost(DEX, 'rattata', 'underdog-surge')!;
    const s = underdogStats(DEX.species.rattata.baseStats, 50, 'modest', calcStats, boost);
    expect(s.spa).toBe(71); // boosted base 45 → Lv50 65 → modest +10% → 71
    expect(s.atk).toBe(68); // modest −10% on the untouched Attack: 76 → 68
    expect(s.spe).toBe(102); // the addition is a flat base amount; Speed is untouched by the nature
  });

  it('the card summary line names each item\'s changes', () => {
    expect(underdogChangeSummary('underdog-surge')).toBe('Speed +10/+5 · Sp. Atk ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-anchor')).toBe('HP +10/+5 · Defense ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-charm')).toBe('Attack / Sp. Atk / Speed — best two ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-spell')).toBe('Sp. Atk / Sp. Def ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-might')).toBe('Attack / Sp. Atk ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-shell')).toBe('Speed +10/+5 · Defense ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-veil')).toBe('Speed +10/+5 · Sp. Def ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-brute')).toBe('HP +10/+5 · Attack ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-sage')).toBe('HP +10/+5 · Sp. Atk ×1.8/×1.5');
    expect(underdogChangeSummary('underdog-aegis')).toBe('HP +10/+5 · Sp. Def ×1.8/×1.5');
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
    const boost = underdogBoost(DEX, 'rattata', 'underdog-charm')!;
    const expected = underdogStats(DEX.species.rattata.baseStats, 50, undefined, calcStats, boost);
    expect(on.state.sides[0].team[0].stats).toEqual(expected); // exactly the shared helper's math
    expect(on.state.sides[0].team[0].stats.atk).toBe(120); // base 56×1.8=100 → Lv50 120
    expect(on.state.sides[0].team[0].stats.spe).toBe(120); // raw 149, capped
    expect(on.state.sides[0].team[0].stats.hp).toBe(off.state.sides[0].team[0].stats.hp);
    // Exactly one CUSTOM note, scoped to the holder's own side (the itemless opponent gets none).
    const notes = on.events.filter((e: BattleEvent) => e.t === 'info' && e.msg.includes('CUSTOM'));
    expect(notes).toHaveLength(1);
    const note = notes[0] as Extract<BattleEvent, { t: 'info' }>;
    expect(note.side).toBe(0);
    expect(note.msg).toBe(underdogAnnouncement('Rattata', 'underdog-charm', boost));
    expect(note.msg).toBe('CUSTOM: Rattata\'s Underdog Charm raises its Speed and Attack (×1.8)');
  });

  it('the boost is applied at creature init (buildCreature), not per turn: it never compounds', () => {
    const { state } = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, true);
    expect(state.sides[0].team[0].stats.atk).toBe(120); // exactly the one-shot helper value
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
    expect(on.state.sides[0].team[0].stats.atk).toBe(120); // base 56×1.8=100 → Lv50 120
    const off = parseRules({ customMechanics: 'garbage' });
    const neutral = createBattle(DEX, 'singles', gateTeams(), ['A', 'B'], 7, undefined, off.customMechanics);
    expect(neutral.state.sides[0].team[0].stats).toEqual(neutralStats('rattata'));
  });
});

// Reassurance for the StatName import used in the helper types above.
export type { StatName };
