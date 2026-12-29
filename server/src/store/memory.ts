import type { MatchRecord, Store, TeamRecord, TurnLogRecord, UserRecord } from './types';

/** In-memory store for development and tests. */
export class MemoryStore implements Store {
  users = new Map<string, UserRecord>();
  teams = new Map<string, TeamRecord>();
  matches: MatchRecord[] = [];
  turns: TurnLogRecord[] = [];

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
    return this.matches.filter((m) => m.players.some((p) => p.userId === userId)).sort((a, b) => b.endedAt - a.endedAt).slice(0, limit);
  }
  async getTurns(matchId: string) {
    return this.turns.filter((t) => t.matchId === matchId).sort((a, b) => a.seq - b.seq);
  }
}
