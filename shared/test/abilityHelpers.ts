// Shared harness for the ability audit tests: real dex, seeded battles, fixed rolls.
import { DEX } from '../src/data';
import { applyTurn, createBattle, effectiveSpeed, type EngineOptions } from '../src/engine';
import type { BattleEvent, BattleState, Format, SideChoice, SideId, SlotChoice, Species, TeamSet } from '../src/types';

export const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
export const fixed: EngineOptions = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };
/** Like `fixed` but leaves the engine's randomness (accuracy, 30% chances) alone. */
export const live = (seed?: Partial<EngineOptions>): EngineOptions => ({ forceRoll: 100, ...seed });

export function battle(format: Format, t0: TeamSet, t1: TeamSet, seed = 7): BattleState {
  return createBattle(DEX, format, [t0, t1], ['A', 'B'], seed).state;
}
export function turn(s: BattleState, c0: SideChoice, c1: SideChoice, opts: EngineOptions = fixed) {
  return applyTurn(s, DEX, [c0, c1], opts);
}
export const of = <T extends BattleEvent['t']>(events: BattleEvent[], t: T) => events.filter((e) => e.t === t) as Extract<BattleEvent, { t: T }>[];
export const active = (s: BattleState, side: SideId, slot = 0) => s.sides[side].team[s.sides[side].active[slot]!];
export const set = (id: string, ability: string, moves?: string[]): TeamSet => ({
  name: 'x',
  members: [{ species: id, moves: moves ?? DEX.species[id]!.learnset.slice(0, 4), item: '', ability }],
});
const FILLERS = ['leftovers', 'choice-band', 'choice-specs', 'choice-scarf', 'life-orb', 'focus-sash'];
export const fill = (t: TeamSet): TeamSet => {
  const lead = t.members[0]?.species;
  const fillers = ['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].filter((f) => f !== lead);
  const i0 = t.members.length;
  while (t.members.length < 6) {
    const f = fillers[t.members.length - i0] ?? 'pikachu';
    t.members.push({ species: f, moves: DEX.species[f]!.learnset.slice(0, 4), item: FILLERS[t.members.length]! });
  }
  return t;
};
export const withItem = (t: TeamSet, item: string, slot = 0): TeamSet => {
  t.members[slot]!.item = item;
  return t;
};

export const mv = (id: string, pred: (mid: string) => boolean): string => {
  const m = DEX.species[id]!.learnset.find(pred);
  if (!m) throw new Error(`${id} has no matching move`);
  return m;
};
/** A straightforward single-hit damaging move (no special damage rules or side effects). */
export const plainMove = (m: string) => {
  const d = DEX.moves[m]!;
  return !d.damageRule && !d.special && !d.powerRule && !d.weightPower && !d.multiHit && !d.escalating && !d.escalateTurns && !d.charge && !d.recharge
    && !d.rampage && !d.pivot && !d.flinchChance && !d.confuseChance && !d.counter && !d.trap && !d.forceSwitch;
};
export const firstDamaging = (id: string) => mv(id, (m) => (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
export const firstSpecial = (id: string) => mv(id, (m) => DEX.moves[m]!.category === 'special' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
export const firstPhysical = (id: string) => mv(id, (m) => DEX.moves[m]!.category === 'physical' && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
export const moveOf = (id: string, type: string) => mv(id, (m) => DEX.moves[m]!.type === type && (DEX.moves[m]!.power ?? 0) > 0 && plainMove(m) && !DEX.moves[m]!.recoil);
export const statusMove = (id: string, status: string) => mv(id, (m) => DEX.moves[m]!.category === 'status' && DEX.moves[m]!.status === status);

/** A species that can choose the given ability (optionally filtered further). */
export const spWith = (ability: string, pred?: (sp: Species) => boolean): Species => {
  const sp = Object.values(DEX.species).find((s) => s.abilities.includes(ability) && (!pred || pred(s)));
  if (!sp) throw new Error(`no species offers ${ability}`);
  return sp;
};
/** The first damage event dealt to a side by a move. */
export const moveDamage = (events: BattleEvent[], side: SideId): number =>
  of(events, 'damage').find((e): e is Extract<BattleEvent, { t: 'damage' }> => e.t === 'damage' && e.source === 'move' && e.target.side === side)!.amount;
export const triggered = (events: BattleEvent[], ability: string) => of(events, 'ability').some((e) => e.ability === ability);
export const boost = (events: BattleEvent[], side: SideId, stat: string, amount?: number) =>
  of(events, 'boost').some((e) => e.target.side === side && e.stat === stat && (amount === undefined || e.amount === amount));

/** A status move that keeps a creature busy without touching HP, protection or the field. */export const busyMove = (id: string): string => {
  const m = DEX.species[id]!.learnset.find((x) => {
    const d = DEX.moves[x]!;
    return d.category === 'status' && !d.protect && !d.protectKind && !d.heal && !d.hazard && !d.weather && !d.field
      && !d.special && !d.status && !d.confuseChance && !d.taunt && !d.encore && !d.disable && !d.torment
      && !d.trap && !d.forceSwitch && !d.leechSeed && !d.destinyBond && !d.grudge && !d.perishSong && !d.pivot;
  });
  if (!m) throw new Error(`${id} has no busy status move`);
  return m;
};
/** Four copies of the busy move: the creature does nothing meaningful all turn. */
export const busy = (id: string): string[] => {
  const m = busyMove(id);
  return [m, m, m, m];
};

/** Compares the damage of the same move with two abilities (same seed and roll). */
export function damageWithAbility(ability: string, moves: string[], attacker: string, defender: TeamSet): number {
  const s = battle('singles', fill(set(attacker, ability, moves)), defender);
  return moveDamage(turn(s, [M(0)], [M(0)]).events, 1);
}
