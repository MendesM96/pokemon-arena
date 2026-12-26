// Per-player redacted views. A player never receives the opponent's unrevealed moves,
// items or bench creatures.
import type { BattleCreature, BattleState, Boosts, Format, SideId, StatName, StatusName, TypeName, WeatherName } from './types';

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
  stats?: Record<StatName, number>;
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

export interface BattleView {
  format: Format;
  turn: number;
  phase: BattleState['phase'];
  weather: { type: WeatherName; turns: number } | null;
  winner: SideId | null;
  endReason: BattleState['endReason'];
  you: SideId;
  sides: [SideView, SideView];
}

function own(c: BattleCreature): CreatureView {
  return {
    uid: c.uid, teamIndex: c.teamIndex, species: c.species, name: c.name, types: [...c.types], level: c.level,
    hp: c.hp, maxHp: c.maxHp, status: c.status, boosts: { ...c.boosts }, fainted: c.fainted,
    moves: c.moves.map((m) => ({ id: m.id, pp: m.pp, maxPp: m.maxPp })),
    item: c.item, ability: c.ability || undefined, stats: { ...c.stats },
  };
}

function foe(c: BattleCreature): CreatureView {
  const v: CreatureView = {
    uid: c.uid, teamIndex: c.teamIndex, species: c.species, name: c.name, types: [...c.types], level: c.level,
    hp: c.hp, maxHp: c.maxHp, status: c.status, boosts: { ...c.boosts }, fainted: c.fainted,
    moves: c.revealed.moves.map((id) => ({ id })),
  };
  if (c.revealed.item) v.item = c.item === null ? null : c.originalItem;
  if (c.revealed.ability) v.ability = c.ability || undefined;
  return v;
}

export function viewFor(state: BattleState, you: SideId): BattleView {
  const sides = state.sides.map((s) => {
    const mine = s.id === you;
    return {
      id: s.id,
      name: s.name,
      active: [...s.active],
      team: mine ? s.team.map(own) : s.team.filter((c) => c.revealed.seen).map(foe),
      teamSize: s.team.length,
      remaining: s.team.filter((c) => !c.fainted).length,
    };
  }) as [SideView, SideView];
  return {
    format: state.format, turn: state.turn, phase: state.phase, weather: state.weather ? { ...state.weather } : null,
    winner: state.winner, endReason: state.endReason, you, sides,
  };
}
