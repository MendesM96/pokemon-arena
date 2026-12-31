// Per-player redacted views. A player never receives the opponent's unrevealed moves,
// items or bench creatures.
import type { BattleCreature, BattleState, Boosts, Format, SideId, StatName, StatusName, TerrainName, TypeName, WeatherName } from './types';
import { CUSTOM_MOVES } from './data/custom';
import { MOVES } from './data/moves';
import { SHELLS, nextShell } from './data/arcana';

/** The charging move is public information in the official games: both players watch the move
 *  being announced and the creature leave the field, so it is exposed for BOTH sides. Matches
 *  are stored as event streams and never re-simulated, so old transcripts replay with
 *  `charging: null` everywhere. */
export interface ChargeView {
  move: string;
  /** Semi-invulnerability state while charging (Fly → 'air', Dig → 'ground', Dive → 'water',
   *  Phantom Force / Shadow Force → 'ghost' — the official "Concealed" state). */
  state?: 'air' | 'ground' | 'water' | 'ghost';
}

export interface CreatureView {
  uid: string;
  teamIndex: number;
  species: string;
  name: string;
  types: TypeName[];
  level: number;
  hp: number;
  maxHp: number;
  status: StatusName | null;
  boosts: Boosts;
  fainted: boolean;
  /** Own creatures: full move list with PP. Opponent: only moves it has used (no PP). */
  moves: { id: string; pp?: number; maxPp?: number }[];
  /** Held item id, or null when consumed. Undefined = unknown (opponent, not yet revealed). */
  item?: string | null;
  /** Chosen ability; undefined = unknown (opponent, not yet revealed) or none. */
  ability?: string;
  /** Chosen nature id; undefined = neutral or hidden (the opponent's nature is never sent). */
  nature?: string;
  /** Chosen gender; undefined = genderless. Officially public information (the ♂/♀ symbol). */
  gender?: 'M' | 'F';
  stats?: Record<StatName, number>;
  /** Own side only: relay moves are boosted this turn. */
  relay?: boolean;
  /** Display-only: the charge move this creature is mid-way through (Solar Beam, Fly, ...).
   *  Purely presentational — the engine's charge mechanics are unchanged. */
  charging: ChargeView | null;
  /** Display-only: remaining confusion turns. Confusion is PUBLIC information in the official
   *  games — both players watch "X is confused" being announced and the wobble each turn — so
   *  it is exposed for BOTH sides. There is no hidden-information violation: everything the
   *  opponent legitimately knows from the battle log is already on the wire here, and the
   *  engine's confusion mechanics (chance, duration) are unchanged. The view is per-turn, so
   *  the chip reflects the remaining state naturally and clears on snap-out or switch. */
  confusedTurns?: number;
  // ---- Arcana (custom), public to both players ----
  /** HP owed; `turns` = 0 means it is paid at the end of this turn. */
  debt?: { amount: number; turns: number };
  /** Current type of imprint moves that have changed. */
  imprint?: Record<string, TypeName>;
  shell?: { current: string; next: string };
}

export interface SideView {
  id: SideId;
  name: string;
  active: (number | null)[];
  /** Own side: all 6. Opponent: only creatures that have been sent out. */
  team: CreatureView[];
  teamSize: number;
  remaining: number;
}

export interface FieldView {
  /** e.g. 'Electric Terrain (4)', 'Trick Room (3)'. */
  global: string[];
  /** Per side: screens, Tailwind, hazards... */
  sides: [string[], string[]];
}

const COND_NAMES: Record<string, string> = {
  reflect: 'Reflect', lightScreen: 'Light Screen', auroraVeil: 'Aurora Veil', safeguard: 'Safeguard', mist: 'Mist', luckyChant: 'Lucky Chant', tailwind: 'Tailwind',
};
const ROOM_NAMES: Record<string, string> = { trickRoom: 'Trick Room', gravity: 'Gravity', wonderRoom: 'Wonder Room', magicRoom: 'Magic Room' };

function fieldView(state: BattleState): FieldView {
  const global: string[] = [];
  if (state.terrain) global.push(`${state.terrain.type[0].toUpperCase()}${state.terrain.type.slice(1)} Terrain (${state.terrain.turns})`);
  for (const [k, n] of Object.entries(state.rooms)) if (n > 0) global.push(`${ROOM_NAMES[k]} (${n})`);
  if (state.sports.mudSport > 0) global.push(`Mud Sport (${state.sports.mudSport})`);
  if (state.sports.waterSport > 0) global.push(`Water Sport (${state.sports.waterSport})`);
  const side = (i: 0 | 1): string[] => {
    const out: string[] = [];
    for (const [k, n] of Object.entries(state.conditions[i])) if (n > 0) out.push(`${COND_NAMES[k]} (${n})`);
    const hz = state.hazards[i];
    if (hz.stealthRock) out.push('Stealth Rock');
    if (hz.spikes) out.push(`Spikes x${hz.spikes}`);
    if (hz.toxicSpikes) out.push(`Toxic Spikes x${hz.toxicSpikes}`);
    if (hz.stickyWeb) out.push('Sticky Web');
    // Arena Originals. All of it is announced in battle; an oath's strike turn is NOT and stays out.
    const named = (id: string) => CUSTOM_MOVES[id]?.name ?? id;
    for (const o of state.oaths ?? []) if (o.side === i) out.push(`Oath: ${named(o.moveId)}`);
    for (const e of state.echoes ?? []) if (e.side === i) out.push(`Echo: ${named(e.moveId)}`);
    for (const t of state.tethers ?? []) if (t.targetUid.startsWith(`${i}-`)) out.push(`Tethered: ${named(t.moveId)} (${t.turns})`);
    return out;
  };
  return { global, sides: [side(0), side(1)] };
}

export interface BattleView {
  format: Format;
  turn: number;
  phase: BattleState['phase'];
  weather: { type: WeatherName; turns: number } | null;
  /** Active terrain, so the client can paint the ground (display only; public to both players). */
  terrain: { type: TerrainName; turns: number } | null;
  /** Field-wide and per-side conditions, ready to display. */
  field: FieldView;
  winner: SideId | null;
  endReason: BattleState['endReason'];
  you: SideId;
  sides: [SideView, SideView];
}

const chargeView = (c: BattleCreature): ChargeView | null => {
  if (!c.charging) return null;
  const state = MOVES[c.charging]?.chargeState;
  return state ? { move: c.charging, state } : { move: c.charging };
};

function arcanaView(c: BattleCreature, turn: number): Pick<CreatureView, 'debt' | 'imprint' | 'shell'> {
  const out: Pick<CreatureView, 'debt' | 'imprint' | 'shell'> = {};
  if (c.debt) out.debt = { amount: c.debt.amount, turns: Math.max(0, c.debt.dueTurn - turn) };
  if (c.imprint) out.imprint = { ...c.imprint };
  if (c.shell !== undefined) out.shell = { current: SHELLS[c.shell]!.name, next: SHELLS[nextShell(c.shell)]!.name };
  return out;
}

function own(c: BattleCreature, turn: number): CreatureView {
  return {
    ...(c.relayTurn === turn ? { relay: true } : {}),
    ...arcanaView(c, turn),
    uid: c.uid, teamIndex: c.teamIndex, species: c.species, name: c.name, types: [...c.types], level: c.level,
    hp: c.hp, maxHp: c.maxHp, status: c.status, boosts: { ...c.boosts }, fainted: c.fainted,
    moves: c.moves.map((m) => ({ id: m.id, pp: m.pp, maxPp: m.maxPp })),
    item: c.item, ability: c.ability || undefined, nature: c.nature, gender: c.gender, stats: { ...c.stats },
    charging: chargeView(c),
    confusedTurns: c.confusedTurns > 0 ? c.confusedTurns : undefined,
  };
}

function foe(c: BattleCreature, turn: number): CreatureView {
  const v: CreatureView = {
    ...arcanaView(c, turn),
    uid: c.uid, teamIndex: c.teamIndex, species: c.species, name: c.name, types: [...c.types], level: c.level,
    hp: c.hp, maxHp: c.maxHp, status: c.status, boosts: { ...c.boosts }, fainted: c.fainted,
    moves: c.revealed.moves.map((id) => ({ id })),
    gender: c.gender,
    charging: chargeView(c),
  };
  if (c.revealed.item) v.item = c.item === null ? null : c.originalItem;
  if (c.revealed.ability) v.ability = c.ability || undefined;
  if (c.confusedTurns > 0) v.confusedTurns = c.confusedTurns;
  return v;
}

export function viewFor(state: BattleState, you: SideId): BattleView {
  const sides = state.sides.map((s) => {
    const mine = s.id === you;
    return {
      id: s.id,
      name: s.name,
      active: [...s.active],
      team: mine ? s.team.map((c) => own(c, state.turn)) : s.team.filter((c) => c.revealed.seen).map((c) => foe(c, state.turn)),
      teamSize: s.team.length,
      remaining: s.team.filter((c) => !c.fainted).length,
    };
  }) as [SideView, SideView];
  return {
    format: state.format, turn: state.turn, phase: state.phase, weather: state.weather ? { ...state.weather } : null,
    terrain: state.terrain ? { ...state.terrain } : null, field: fieldView(state),
    winner: state.winner, endReason: state.endReason, you, sides,
  };
}
