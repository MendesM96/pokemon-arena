import { TYPES, type MoveCategory, type MoveData, type TypeName } from './types';

/** Move-picker sort orders: '' keeps the learnset (default) order. */
export type MoveSort = '' | 'type' | 'name' | 'power';

export interface MoveFilterOpts {
  /** Name fragment (case-insensitive; combined AND with the other filters). */
  text?: string;
  /** Single type chip ('' = all types). */
  type?: TypeName | '';
  /** Physical / Special / Status ('' = all categories). */
  category?: MoveCategory | '';
  /** Sort of the filtered list (default: input order — the learnset order). */
  sort?: MoveSort;
}

/**
 * Filters and sorts a learnset for the team editor's move picker. Input is the species'
 * learnset, so the result can only ever contain LEGAL moves for that creature — search and
 * filters narrow, they never widen. Sorting is stable: ties keep the learnset order.
 * - type    — grouped by the standard 18-type order (TYPES), learnset order within a type
 * - name    — alphabetical
 * - power   — base power descending; status moves (power 0) sort last
 */
export function filterMoveIds(
  ids: readonly string[],
  moveOf: (id: string) => MoveData | undefined,
  opts: MoveFilterOpts = {},
): string[] {
  const q = (opts.text ?? '').trim().toLowerCase();
  const type = opts.type ?? '';
  const cat = opts.category ?? '';
  const list = ids.filter((id) => {
    const mv = moveOf(id);
    if (!mv) return false;
    if (q && !mv.name.toLowerCase().includes(q)) return false;
    if (type && mv.type !== type) return false;
    if (cat && mv.category !== cat) return false;
    return true;
  });
  if (opts.sort !== 'type' && opts.sort !== 'name' && opts.sort !== 'power') return list;
  const rows = list.map((id, i) => ({ id, i, mv: moveOf(id)! }));
  if (opts.sort === 'type') {
    rows.sort((a, b) => TYPES.indexOf(a.mv.type) - TYPES.indexOf(b.mv.type) || a.i - b.i);
  } else if (opts.sort === 'name') {
    rows.sort((a, b) => a.mv.name.localeCompare(b.mv.name) || a.i - b.i);
  } else {
    // Status moves have power 0 but are utility, not weak attacks: always last.
    rows.sort((a, b) => {
      const ap = a.mv.category === 'status' ? -1 : a.mv.power;
      const bp = b.mv.category === 'status' ? -1 : b.mv.power;
      return bp - ap || a.i - b.i;
    });
  }
  return rows.map((r) => r.id);
}
