import type { MatchRecord, Store, TeamRecord, TurnLogRecord, UserRecord } from './types';
import { STARTING_BALANCE } from '@arena/shared';

/** In-memory store for development and tests. */
export class MemoryStore implements Store {
  users = new Map<string, UserRecord>();
  teams = new Map<string, TeamRecord>();
  matches: MatchRecord[] = [];
  turns: TurnLogRecord[] = [];
  /** Coin balances, backfilled with the starting balance on first read. */
  wallets = new Map<string, number>();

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

  // ---------------------------------------------------------------- wallet

  async getWallet(userId: string) {
    let balance = this.wallets.get(userId);
    if (balance === undefined) {
      balance = STARTING_BALANCE; // backfill on first read
      this.wallets.set(userId, balance);
    }
    return balance;
  }
  async addWallet(userId: string, delta: number) {
    const balance = (await this.getWallet(userId)) + delta;
    this.wallets.set(userId, balance);
    return balance;
  }
  async spendWallet(userId: string, amount: number) {
    const balance = await this.getWallet(userId);
    if (balance < amount) return null;
    this.wallets.set(userId, balance - amount);
    return balance - amount;
  }
}
