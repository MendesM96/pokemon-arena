// The move-picker filter/sort helper (feat/movesearch): type chips, category chips and
// search text compose AND; the three sorts produce the expected ordering; the learnset
// input guarantees only legal moves can ever come out. Runs on the real dex: Blastoise
// has a big mixed learnset (Water physical/special/status + Normal + Ice ...).
import { describe, expect, it } from 'vitest';
import { DEX } from '../src/data';
import { filterMoveIds } from '../src/movesearch';
import { TYPES } from '../src/types';

const of = (id: string) => DEX.moves[id];
const ids = (list: string[]) => list;

describe('filterMoveIds', () => {
  const learnset = DEX.species.blastoise.learnset;

  it('returns the learnset unchanged with no filters or sort (default order)', () => {
    expect(filterMoveIds(learnset, of)).toEqual(learnset);
    expect(filterMoveIds(learnset, of, { text: '', type: '', category: '', sort: '' })).toEqual(learnset);
  });

  it('type filter narrows to exactly the moves of that type', () => {
    const water = filterMoveIds(learnset, of, { type: 'Water' });
    expect(water.every((id) => of(id)!.type === 'Water')).toBe(true);
    expect(water).toEqual(learnset.filter((id) => of(id)!.type === 'Water')); // learnset order kept
    expect(water).toContain('wave-crash');
    expect(water).toContain('hydro-pump');
    expect(water).not.toContain('flamethrower');
  });

  it('category filter narrows to physical / special / status', () => {
    const phys = filterMoveIds(learnset, of, { category: 'physical' });
    expect(phys.every((id) => of(id)!.category === 'physical')).toBe(true);
    expect(filterMoveIds(learnset, of, { category: 'status' }).every((id) => of(id)!.category === 'status')).toBe(true);
    expect(filterMoveIds(learnset, of, { category: 'special' }).some((id) => of(id)!.category === 'physical')).toBe(false);
  });

  it('search text, type and category compose AND', () => {
    // "pump" alone matches Hydro Pump only; with Water it still matches; as physical it matches nothing.
    expect(filterMoveIds(learnset, of, { text: 'pump' })).toEqual(['hydro-pump']);
    expect(filterMoveIds(learnset, of, { text: 'pump', type: 'Water' })).toEqual(['hydro-pump']);
    expect(filterMoveIds(learnset, of, { text: 'pump', type: 'Water', category: 'physical' })).toEqual([]);
    expect(filterMoveIds(learnset, of, { text: 'surf', type: 'Water', category: 'special' })).toEqual(['surf']);
    // Search is case-insensitive and trims.
    expect(filterMoveIds(learnset, of, { text: '  SURF ' })).toEqual(['surf']);
  });

  it('name sort is alphabetical', () => {
    const list = filterMoveIds(learnset, of, { sort: 'name' });
    const names = list.map((id) => of(id)!.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(list).toHaveLength(learnset.length); // filtering never drops moves
  });

  it('power sort is base power descending with status moves (power 0) last', () => {
    const list = filterMoveIds(learnset, of, { sort: 'power' });
    const powers = list.map((id) => (of(id)!.category === 'status' ? -1 : of(id)!.power));
    expect(powers).toEqual([...powers].sort((a, b) => b - a));
    const nStatus = list.filter((id) => of(id)!.category === 'status').length;
    expect(list.slice(-nStatus).every((id) => of(id)!.category === 'status')).toBe(true);
    expect(of(list[0])!.power).toBe(150); // Hydro Cannon / Water Spout / Giga Impact tier
  });

  it('type sort groups moves by the standard 18-type order, learnset order within a type', () => {
    const list = filterMoveIds(learnset, of, { sort: 'type' });
    const indexes = list.map((id) => TYPES.indexOf(of(id)!.type));
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    // First group is the lowest-index type present on the learnset, in learnset order.
    const firstType = TYPES[Math.min(...indexes)];
    expect(list.slice(0, indexes.filter((i) => i === indexes[0]).length)
      .every((id) => of(id)!.type === firstType)).toBe(true);
  });

  it('sorts are stable: equal keys keep the learnset order', () => {
    const surf = filterMoveIds(learnset, of, { sort: 'power' });
    // Muddy Water and Surf are both Water special 90 — learnset order is muddy-water, surf.
    expect(surf.indexOf('muddy-water')).toBeLessThan(surf.indexOf('surf'));
  });

  it('never offers a move outside the input learnset (legality gate)', () => {
    const out = filterMoveIds(learnset, of, { sort: 'name' });
    expect(out.every((id) => learnset.includes(id))).toBe(true);
    expect(out).not.toContain('sacred-fire'); // Ho-Oh only — illegal for Blastoise
  });

  it('sorts a filtered subset (chips + sort combined)', () => {
    const list = filterMoveIds(learnset, of, { type: 'Water', category: 'physical', sort: 'power' });
    expect(list).toEqual(['wave-crash', 'aqua-tail', 'liquidation', 'dive', 'waterfall', 'flip-turn', 'aqua-jet']);
  });

  it('handles a raw id list with unknown ids defensively', () => {
    expect(filterMoveIds(ids(['surf', 'not-a-move', 'body-slam']), of)).toEqual(['surf', 'body-slam']);
  });
});
