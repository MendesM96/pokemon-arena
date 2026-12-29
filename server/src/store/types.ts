import type { BattleEvent, Format, SideChoice, TeamMemberSet, TeamSet } from '@arena/shared';

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: number;
}

export interface TeamRecord {
  id: string;
  userId: string;
  name: string;
  members: TeamMemberSet[];
  createdAt: number;
  updatedAt: number;
}

export interface MatchRecord {
  id: string;
  format: Format;
  players: [{ userId: string; username: string }, { userId: string; username: string }];
  teams: [TeamSet, TeamSet];
  seed: number;
  winner: 0 | 1 | null;
  reason: string;
  turns: number;
  startedAt: number;
  endedAt: number;
}

export interface TurnLogRecord {
  matchId: string;
  seq: number;
  turn: number;
  phase: 'start' | 'choose' | 'replace' | 'forfeit' | 'timeout';
  choices: [SideChoice | null, SideChoice | null];
  events: BattleEvent[];
  at: number;
}

/**
 * Persistence. Live battle state never goes here, only users, teams, finished matches
 * and the turn-by-turn log. Username uniqueness is enforced by UserService, not the store.
 */
export interface Store {
  init(): Promise<void>;
  close(): Promise<void>;
  insertUser(user: UserRecord): Promise<void>;
  getUserByName(username: string): Promise<UserRecord | null>;
  getUser(id: string): Promise<UserRecord | null>;
  listTeams(userId: string): Promise<TeamRecord[]>;
  getTeam(userId: string, id: string): Promise<TeamRecord | null>;
  putTeam(team: TeamRecord): Promise<void>;
  deleteTeam(userId: string, id: string): Promise<void>;
  saveMatch(match: MatchRecord): Promise<void>;
  appendTurns(rows: TurnLogRecord[]): Promise<void>;
  listMatches(userId: string, limit: number): Promise<MatchRecord[]>;
  getTurns(matchId: string): Promise<TurnLogRecord[]>;
}
