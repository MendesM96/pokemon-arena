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
  /** The user's coin balance. The first read backfills the starting balance (write-on-read). */
  getWallet(userId: string): Promise<number>;
  /** Credits coins (delta > 0) and returns the new balance. */
  addWallet(userId: string, delta: number): Promise<number>;
  /** Debits coins; returns the new balance, or null when the balance is too low (nothing changes). */
  spendWallet(userId: string, amount: number): Promise<number | null>;
}
