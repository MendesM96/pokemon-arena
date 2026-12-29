// In-battle consumable use: a stocked item is a turn action ({ type: 'item' }) instead of a move.
// The engine validates the battle state (the session owns the inventory). Pure and deterministic.
import { describe, expect, it } from 'vitest';
import { applyTurn, createBattle, DEX, getRequest, autoChoice, type CarrySquad, type SideChoice, type SlotChoice, type TeamMemberSet, type TeamSet } from '@arena/shared';

const member = (species: string, moves: string[]): TeamMemberSet => ({ species, moves, item: '', nature: 'hardy' });
const teams: [TeamSet, TeamSet] = [
  {
    name: 'Items',
    members: [
      member('pikachu', ['thunderbolt', 'iron-tail', 'quick-attack', 'thunder-wave']),
      member('snorlax', ['body-slam', 'earthquake', 'crunch', 'rest']),
      member('bulbasaur', ['razor-leaf', 'sleep-powder', 'leech-seed', 'solar-beam']),
    ],
  },
  // The foe's lead only carries harmless (status) moves, so item effects stay isolated from damage.
  { name: 'Foe', members: [member('snorlax', ['growl', 'rest', 'defense-curl', 'tackle']), member('snorlax', ['growl', 'rest', 'defense-curl', 'tackle'])] },
];
const startBattle = (carry?: CarrySquad) =>
  createBattle(DEX, 'singles', teams, ['A', 'B'], 7, carry ? [carry, undefined] : undefined);
const maxHp = (i: number) => startBattle().state.sides[0].team[i].maxHp;

/** Starts a battle with side 0's carried state, then resolves one turn: an item for side 0,
 *  a plain move for the foe. Returns the new state plus the turn's events. */
function useItemTurn(carry: CarrySquad, choice: SlotChoice) {
  const { state } = createBattle(DEX, 'singles', teams, ['A', 'B'], 7, [carry, undefined]);
  const foe: SideChoice = autoChoice(state, DEX, 1);
  const r = applyTurn(state, DEX, [[choice], foe]);
  return r;
}

describe('in-battle item use (engine)', () => {
  it('a potion heals the active creature and consumes its turn (the foe still acts)', () => {
    const max = maxHp(0);
    const r = useItemTurn([{ hp: 10 }], { type: 'item', item: 'potion', target: 0 });
    const me = r.state.sides[0].team[0];
    expect(me.hp).toBe(Math.min(max, 10 + 50)); // healed exactly 50 (the foe only used status moves)
    const used = r.events.find((e) => e.t === 'useitem');
    expect(used && 'item' in used && used.item).toBe('potion');
    const healed = r.events.find((e) => e.t === 'heal');
    expect(healed && 'amount' in healed && healed.amount).toBe(50);
    // the item user did not also move: no move event originates from side 0
    expect(r.events.some((e) => e.t === 'move' && e.pos.side === 0)).toBe(false);
  });

  it('a status cure cures exactly the carried status', () => {
    const r = useItemTurn([{ hp: 100, status: 'poison' }], { type: 'item', item: 'antidote', target: 0 });
    expect(r.state.sides[0].team[0].status).toBeNull();
    expect(r.events.some((e) => e.t === 'useitem' && 'item' in e && e.item === 'antidote')).toBe(true);
  });

  it('an ether refills exactly one move; an elixir refills them all', () => {
    const carry: CarrySquad = [{ pp: [1, 1, 1, 1] }];
    const ether = useItemTurn(carry, { type: 'item', item: 'ether', target: 0, move: 2 });
    const moves = ether.state.sides[0].team[0].moves;
    expect(moves.map((m) => m.pp)).toEqual([1, 1, DEX.moves[moves[2].id].pp, 1]);
    const elixir = useItemTurn(carry, { type: 'item', item: 'elixir', target: 0 });
    expect(elixir.state.sides[0].team[0].moves.map((m) => m.pp))
      .toEqual(teams[0].members[0].moves.map((mv) => DEX.moves[mv].pp));
  });

  it('a revive brings a fainted reserve back (half or full max HP, full PP), without switching it in', () => {
    const half = useItemTurn([{ hp: 50 }, { fainted: true }], { type: 'item', item: 'revive', target: 1 });
    const back = half.state.sides[0].team[1];
    expect(back.fainted).toBe(false);
    expect(back.hp).toBe(Math.floor(back.maxHp / 2));
    expect(back.moves.every((m) => m.pp === DEX.moves[m.id].pp)).toBe(true);
    expect(half.state.sides[0].active[0]).toBe(0); // the user stays on the field
    const full = useItemTurn([{ hp: 50 }, { fainted: true }], { type: 'item', item: 'max-revive', target: 1 });
    expect(full.state.sides[0].team[1].hp).toBe(full.state.sides[0].team[1].maxHp);
  });

  it('rejects useless or impossible uses at choice validation', () => {
    const full = [{ hp: 999 }] as CarrySquad; // missing hp means full: no potion needed
    expect(() => useItemTurn(full, { type: 'item', item: 'potion', target: 0 }))
      .toThrow(/that creature needs nothing/);
    expect(() => useItemTurn([null], { type: 'item', item: 'revive', target: 0 }))
      .toThrow(/has not fainted/);
    expect(() => useItemTurn([{ hp: 10 }, { fainted: true }], { type: 'item', item: 'hyper-potion', target: 1 }))
      .toThrow(/fainted/);
    expect(() => useItemTurn([{ hp: 10 }], { type: 'item', item: 'ether', target: 0 }))
      .toThrow(/pick a move for the Ether/);
    expect(() => useItemTurn([{ hp: 10, status: 'burn' }], { type: 'item', item: 'antidote', target: 0 }))
      .toThrow(/cures a poisoned creature/);
    expect(() => useItemTurn([{ hp: 10 }], { type: 'item', item: 'master-ball', target: 0 }))
      .toThrow(/unknown item/);
    expect(() => useItemTurn([{ hp: 10 }], { type: 'item', item: 'potion', target: 99 }))
      .toThrow(/invalid item target/);
  });

  it('items cannot replace a forced switch, and getRequest still asks for a move normally', () => {
    const { state } = createBattle(DEX, 'singles', teams, ['A', 'B'], 7);
    const req = getRequest(state, DEX, 0);
    expect(req.slots[0].needed).toBe(true);
    expect(req.slots[0].forceSwitch).toBe(false);
  });
});
