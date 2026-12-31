import type { ChallengeCompletion, MatchRecord, PushSubscriptionRecord, Store, TeamRecord, TurnLogRecord, UserRecord } from './types';
import { GAUNTLET_DIFFICULTY_LIST, type GauntletDifficulty } from '@arena/shared';

/** In-memory store for development and tests. */
export class MemoryStore implements Store {
  users = new Map<string, UserRecord>();
  teams = new Map<string, TeamRecord>();
  matches: MatchRecord[] = [];
  turns: TurnLogRecord[] = [];
  /** userId -> `${challengeId}:${difficulty}` -> earliest completion (ms). */
  completions = new Map<string, Map<string, number>>();

  async init() {}
  async close() {}
  async insertUser(user: UserRecord) {
    this.users.set(user.id, structuredClone(user));
  }
  async getUserByName(username: string) {
    const lower = username.toLowerCase();
    for (const u of this.users.values()) if (u.username.toLowerCase() === lower) return structuredClone(u);
    return null;
  }
  async getUser(id: string) {
    const u = this.users.get(id);
    return u ? structuredClone(u) : null;
  }
  async listTeams(userId: string) {
    return [...this.teams.values()].filter((t) => t.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt).map((t) => structuredClone(t));
  }
  async getTeam(userId: string, id: string) {
    const t = this.teams.get(id);
    return t && t.userId === userId ? structuredClone(t) : null;
  }
  async putTeam(team: TeamRecord) {
    this.teams.set(team.id, structuredClone(team));
  }
  async deleteTeam(userId: string, id: string) {
    const t = this.teams.get(id);
    if (t && t.userId === userId) this.teams.delete(id);
  }
  async saveMatch(match: MatchRecord) {
    this.matches.push(structuredClone(match));
  }
  async appendTurns(rows: TurnLogRecord[]) {
    this.turns.push(...structuredClone(rows));
  }
  async listMatches(userId: string, limit: number) {
    const mine = this.matches.filter((m) => m.players.some((p) => p.userId === userId) || m.participants?.some((p) => p.userId === userId));
    return mine.sort((a, b) => b.endedAt - a.endedAt).slice(0, limit);
  }
  async getTurns(matchId: string) {
    return this.turns.filter((t) => t.matchId === matchId).sort((a, b) => a.seq - b.seq);
  }

  async saveCompletion(c: ChallengeCompletion) {
    let mine = this.completions.get(c.userId);
    if (!mine) this.completions.set(c.userId, (mine = new Map()));
    const key = `${c.challengeId}:${c.difficulty}`;
    const prev = mine.get(key);
    if (prev === undefined || c.completedAt < prev) mine.set(key, c.completedAt); // earliest wins
  }

  /** userId -> endpoint -> latest subscription (one entry per device). */
  pushSubscriptions = new Map<string, Map<string, PushSubscriptionRecord>>();

  async savePushSubscription(rec: PushSubscriptionRecord) {
    let mine = this.pushSubscriptions.get(rec.userId);
    if (!mine) this.pushSubscriptions.set(rec.userId, (mine = new Map()));
    const prev = mine.get(rec.endpoint);
    mine.set(rec.endpoint, structuredClone({ ...rec, createdAt: prev?.createdAt ?? rec.createdAt }));
  }

  async listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    return [...(this.pushSubscriptions.get(userId)?.values() ?? [])].map((s) => structuredClone(s));
  }

  async deletePushSubscription(userId: string, endpoint: string) {
    this.pushSubscriptions.get(userId)?.delete(endpoint); // only that device's endpoint
  }

  async listCompletions(userId: string): Promise<ChallengeCompletion[]> {
    const mine = this.completions.get(userId);
    if (!mine) return [];
    return [...mine.entries()]
      .map(([key, completedAt]): ChallengeCompletion => {
        const [challengeId, difficulty] = key.split(':');
        return { userId, challengeId, difficulty: difficulty as GauntletDifficulty, completedAt };
      })
      .sort((a, b) => a.challengeId.localeCompare(b.challengeId)
        || GAUNTLET_DIFFICULTY_LIST.indexOf(a.difficulty) - GAUNTLET_DIFFICULTY_LIST.indexOf(b.difficulty));
  }
}
