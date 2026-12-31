import type { BattleEvent, Format, GauntletDifficulty, SideChoice, TeamMemberSet, TeamSet } from '@arena/shared';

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
  /** Team-battle rooms only: every seated user with the side they fought on (side-major).
   *  `players` always records the two SIDES (a duo side shows its first member + the display
   *  name); participants add the per-user rows the matches table columns cannot hold. */
  participants?: { userId: string; username: string; side: 0 | 1 }[];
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

/** One finished gauntlet run: the user beat the whole ladder of a challenge on one difficulty.
 *  Immutable once earned; a re-completion of the same level keeps the earliest date. */
export interface ChallengeCompletion {
  userId: string;
  challengeId: string;
  difficulty: GauntletDifficulty;
  completedAt: number;
}

/** One device's Web Push subscription for battle invites. A row exists only while the user's
 *  "Battle notifications" toggle is on for that device: subscribing IS opting in. */
export interface PushSubscriptionRecord {
  userId: string;
  /** The push service URL (unique per device+browser); upsert key together with the user. */
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: number;
  updatedAt: number;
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
  /** Records a completed gauntlet run (idempotent per user/challenge/difficulty). */
  saveCompletion(c: ChallengeCompletion): Promise<void>;
  /** One row per completed (challenge, difficulty) of the user, earliest completion date kept. */
  listCompletions(userId: string): Promise<ChallengeCompletion[]>;
  /** Upserts the device's battle-invite subscription (same endpoint = update). */
  savePushSubscription(rec: PushSubscriptionRecord): Promise<void>;
  /** Every stored subscription of the user (one row per device). */
  listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  /** Removes exactly that endpoint (the user's other devices keep theirs). */
  deletePushSubscription(userId: string, endpoint: string): Promise<void>;
}
