import { createClient, type ClickHouseClient } from '@clickhouse/client';
import { GAUNTLET_DIFFICULTY_LIST, type GauntletDifficulty } from '@arena/shared';
import type { ChallengeCompletion, MatchRecord, PushSubscriptionRecord, Store, TeamRecord, TurnLogRecord, UserRecord } from './types';

export interface ClickHouseConfig {
  url: string;
  username: string;
  password: string;
  database: string;
  /** Table name prefix (tests use a throwaway prefix inside the arena database). */
  prefix?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ClickHouse DateTime64(3,'UTC') text form. */
const ts = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

/**
 * Persistent store on ClickHouse.
 * - users, teams: ReplacingMergeTree, always read with FINAL (latest version wins, tombstones hide deletes).
 * - matches, match_turns: append-only MergeTree.
 * ClickHouse has no unique constraints; UserService serializes sign-ups to keep usernames unique.
 */
export class ClickHouseStore implements Store {
  private ch: ClickHouseClient;
  private t: { users: string; teams: string; matches: string; turns: string; completions: string; push: string; participants: string };
  private lastVersion = 0;

  constructor(cfg: ClickHouseConfig) {
    this.ch = createClient({
      url: cfg.url,
      username: cfg.username,
      password: cfg.password,
      database: cfg.database,
      request_timeout: 15_000,
      // prefer_column_name_to_alias: `toString(id) AS id` must not shadow the column in WHERE.
      clickhouse_settings: { wait_end_of_query: 1, prefer_column_name_to_alias: 1 },
    });
    const p = cfg.prefix ?? '';
    this.t = { users: `${p}users`, teams: `${p}teams`, matches: `${p}matches`, turns: `${p}match_turns`, completions: `${p}challenge_completions`, push: `${p}push_subscriptions`, participants: `${p}match_participants` };
  }

  /** Monotonic version numbers for ReplacingMergeTree. */
  private version() {
    this.lastVersion = Math.max(Date.now() * 1000, this.lastVersion + 1);
    return this.lastVersion;
  }

  async init() {
    // Same DDL as deploy/clickhouse-init.sql; a no-op when the tables already exist.
    const ddl = [
      `CREATE TABLE IF NOT EXISTS ${this.t.users} (id UUID, username String, username_lower String, password_hash String,
        created_at DateTime64(3, 'UTC'), version UInt64) ENGINE = ReplacingMergeTree(version) ORDER BY id`,
      `CREATE TABLE IF NOT EXISTS ${this.t.teams} (id UUID, user_id UUID, name String, members String,
        created_at DateTime64(3, 'UTC'), updated_at DateTime64(3, 'UTC'), version UInt64, is_deleted UInt8)
        ENGINE = ReplacingMergeTree(version, is_deleted) ORDER BY (user_id, id)`,
      `CREATE TABLE IF NOT EXISTS ${this.t.matches} (id UUID, format LowCardinality(String), p1_id UUID, p1_name String,
        p2_id UUID, p2_name String, team1 String, team2 String, seed UInt32, winner Int8, reason LowCardinality(String),
        turns UInt32, started_at DateTime64(3, 'UTC'), ended_at DateTime64(3, 'UTC')) ENGINE = MergeTree ORDER BY (ended_at, id)`,
      `CREATE TABLE IF NOT EXISTS ${this.t.turns} (match_id UUID, seq UInt32, turn UInt32, phase LowCardinality(String),
        choices String, events String, at DateTime64(3, 'UTC')) ENGINE = MergeTree ORDER BY (match_id, seq)`,
      // Completed gauntlet runs: immutable once earned. ReplacingMergeTree dedupes a
      // re-completion of the same (user, challenge, difficulty) key at merge time; the read
      // below collapses duplicates with GROUP BY anyway, so it is correct before merges too.
      `CREATE TABLE IF NOT EXISTS ${this.t.completions} (user_id UUID, challenge_id LowCardinality(String),
        difficulty LowCardinality(String), completed_at DateTime64(3, 'UTC'))
        ENGINE = ReplacingMergeTree ORDER BY (user_id, challenge_id, difficulty)`,
      // Battle-invite push subscriptions: one row per (user, device endpoint). Re-subscribing
      // inserts a newer version (upsert at merge time, GROUP BY on read); toggle-off inserts
      // a tombstone. Same pattern as teams — no destructive migration, only a new table.
      `CREATE TABLE IF NOT EXISTS ${this.t.push} (user_id UUID, endpoint String, p256dh String, auth String,
        created_at DateTime64(3, 'UTC'), updated_at DateTime64(3, 'UTC'), version UInt64, is_deleted UInt8)
        ENGINE = ReplacingMergeTree(version, is_deleted) ORDER BY (user_id, endpoint)`,
      // Team-battle rooms: one row per seated user of a finished match (the matches table's
      // two player columns only hold the two SIDES). Purely additive — nothing existing changes.
      `CREATE TABLE IF NOT EXISTS ${this.t.participants} (match_id UUID, user_id UUID, username String,
        side Int8) ENGINE = MergeTree ORDER BY (match_id, user_id)`,
    ];
    for (const q of ddl) await this.ch.command({ query: q });
  }

  async close() {
    await this.ch.close();
  }

  /** Drops this store's tables. Only used by tests with a throwaway prefix. */
  async dropAll() {
    for (const name of Object.values(this.t)) await this.ch.command({ query: `DROP TABLE IF EXISTS ${name}` });
  }

  private async rows<T>(query: string, params: Record<string, unknown> = {}): Promise<T[]> {
    const rs = await this.ch.query({ query, query_params: params, format: 'JSONEachRow' });
    return rs.json<T>();
  }

  private insert(table: string, values: Record<string, unknown>[]) {
    return this.ch.insert({ table, values, format: 'JSONEachRow' });
  }

  // ---------------------------------------------------------------- users

  async insertUser(u: UserRecord) {
    await this.insert(this.t.users, [{
      id: u.id, username: u.username, username_lower: u.username.toLowerCase(), password_hash: u.passwordHash,
      created_at: ts(u.createdAt), version: this.version(),
    }]);
  }

  private userCols = `toString(id) AS id, username, password_hash AS passwordHash, toUnixTimestamp64Milli(created_at) AS createdAt`;

  async getUserByName(username: string) {
    const r = await this.rows<UserRecord>(
      `SELECT ${this.userCols} FROM ${this.t.users} FINAL WHERE username_lower = {u:String} ORDER BY created_at LIMIT 1`,
      { u: username.toLowerCase() },
    );
    return r[0] ? { ...r[0], createdAt: Number(r[0].createdAt) } : null;
  }

  async getUser(id: string) {
    if (!UUID_RE.test(id)) return null;
    const r = await this.rows<UserRecord>(`SELECT ${this.userCols} FROM ${this.t.users} FINAL WHERE id = {id:UUID} LIMIT 1`, { id });
    return r[0] ? { ...r[0], createdAt: Number(r[0].createdAt) } : null;
  }

  // ---------------------------------------------------------------- teams

  private teamCols = `toString(id) AS id, toString(user_id) AS userId, name, members,
    toUnixTimestamp64Milli(created_at) AS createdAt, toUnixTimestamp64Milli(updated_at) AS updatedAt`;

  private toTeam(r: Record<string, unknown>): TeamRecord {
    return {
      id: String(r.id), userId: String(r.userId), name: String(r.name), members: JSON.parse(String(r.members)),
      createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
    };
  }

  async listTeams(userId: string) {
    if (!UUID_RE.test(userId)) return [];
    const r = await this.rows<Record<string, unknown>>(
      `SELECT ${this.teamCols} FROM ${this.t.teams} FINAL WHERE user_id = {u:UUID} AND is_deleted = 0 ORDER BY updated_at DESC`,
      { u: userId },
    );
    return r.map((x) => this.toTeam(x));
  }

  async getTeam(userId: string, id: string) {
    if (!UUID_RE.test(userId) || !UUID_RE.test(id)) return null;
    const r = await this.rows<Record<string, unknown>>(
      `SELECT ${this.teamCols} FROM ${this.t.teams} FINAL WHERE user_id = {u:UUID} AND id = {id:UUID} AND is_deleted = 0 LIMIT 1`,
      { u: userId, id },
    );
    return r[0] ? this.toTeam(r[0]) : null;
  }

  async putTeam(t: TeamRecord) {
    await this.insert(this.t.teams, [{
      id: t.id, user_id: t.userId, name: t.name, members: JSON.stringify(t.members),
      created_at: ts(t.createdAt), updated_at: ts(t.updatedAt), version: this.version(), is_deleted: 0,
    }]);
  }

  async deleteTeam(userId: string, id: string) {
    const t = await this.getTeam(userId, id);
    if (!t) return;
    await this.insert(this.t.teams, [{
      id: t.id, user_id: t.userId, name: t.name, members: JSON.stringify(t.members),
      created_at: ts(t.createdAt), updated_at: ts(Date.now()), version: this.version(), is_deleted: 1,
    }]);
  }

  // ---------------------------------------------------------------- matches

  async saveMatch(m: MatchRecord) {
    await this.insert(this.t.matches, [{
      id: m.id, format: m.format,
      p1_id: m.players[0].userId, p1_name: m.players[0].username,
      p2_id: m.players[1].userId, p2_name: m.players[1].username,
      team1: JSON.stringify(m.teams[0]), team2: JSON.stringify(m.teams[1]),
      seed: m.seed >>> 0, winner: m.winner === null ? -1 : m.winner, reason: m.reason, turns: m.turns,
      started_at: ts(m.startedAt), ended_at: ts(m.endedAt),
    }]);
    if (m.participants?.length) {
      await this.insert(this.t.participants, m.participants.map((p) => ({
        match_id: m.id, user_id: p.userId, username: p.username, side: p.side,
      })));
    }
  }

  async appendTurns(rows: TurnLogRecord[]) {
    if (!rows.length) return;
    await this.insert(this.t.turns, rows.map((r) => ({
      match_id: r.matchId, seq: r.seq, turn: r.turn, phase: r.phase,
      choices: JSON.stringify(r.choices), events: JSON.stringify(r.events), at: ts(r.at),
    })));
  }

  async listMatches(userId: string, limit: number) {
    if (!UUID_RE.test(userId)) return [];
    const r = await this.rows<Record<string, unknown>>(
      `SELECT toString(id) AS id, format, toString(p1_id) AS p1_id, p1_name, toString(p2_id) AS p2_id, p2_name, team1, team2,
        seed, winner, reason, turns, toUnixTimestamp64Milli(started_at) AS started_at, toUnixTimestamp64Milli(ended_at) AS ended_at
       FROM ${this.t.matches}
       WHERE p1_id = {u:UUID} OR p2_id = {u:UUID}
          OR id IN (SELECT match_id FROM ${this.t.participants} WHERE user_id = {u:UUID})
       ORDER BY ended_at DESC LIMIT {n:UInt32}`,
      { u: userId, n: Math.max(1, Math.min(100, limit)) },
    );
    return r.map((x): MatchRecord => ({
      id: String(x.id),
      format: x.format as MatchRecord['format'],
      players: [{ userId: String(x.p1_id), username: String(x.p1_name) }, { userId: String(x.p2_id), username: String(x.p2_name) }],
      teams: [JSON.parse(String(x.team1)), JSON.parse(String(x.team2))],
      seed: Number(x.seed),
      winner: Number(x.winner) === -1 ? null : (Number(x.winner) as 0 | 1),
      reason: String(x.reason),
      turns: Number(x.turns),
      startedAt: Number(x.started_at),
      endedAt: Number(x.ended_at),
    }));
  }

  async getTurns(matchId: string) {
    if (!UUID_RE.test(matchId)) return [];
    const r = await this.rows<Record<string, unknown>>(
      `SELECT toString(match_id) AS matchId, seq, turn, phase, choices, events, toUnixTimestamp64Milli(at) AS at
       FROM ${this.t.turns} WHERE match_id = {m:UUID} ORDER BY seq`,
      { m: matchId },
    );
    return r.map((x): TurnLogRecord => ({
      matchId: String(x.matchId), seq: Number(x.seq), turn: Number(x.turn), phase: x.phase as TurnLogRecord['phase'],
      choices: JSON.parse(String(x.choices)), events: JSON.parse(String(x.events)), at: Number(x.at),
    }));
  }

  // ---------------------------------------------------------------- challenge completions

  async saveCompletion(c: ChallengeCompletion) {
    if (!UUID_RE.test(c.userId)) return;
    await this.insert(this.t.completions, [{
      user_id: c.userId, challenge_id: c.challengeId, difficulty: c.difficulty, completed_at: ts(c.completedAt),
    }]);
  }

  async listCompletions(userId: string): Promise<ChallengeCompletion[]> {
    if (!UUID_RE.test(userId)) return [];
    // GROUP BY collapses duplicate rows of the same key immediately (no FINAL needed) and
    // min() keeps the earliest completion date across re-completions.
    const r = await this.rows<Record<string, unknown>>(
      `SELECT challenge_id AS challengeId, difficulty, toUnixTimestamp64Milli(min(completed_at)) AS completedAt
       FROM ${this.t.completions} WHERE user_id = {u:UUID} GROUP BY challenge_id, difficulty`,
      { u: userId },
    );
    return r
      .map((x): ChallengeCompletion => ({
        userId, challengeId: String(x.challengeId), difficulty: String(x.difficulty) as GauntletDifficulty,
        completedAt: Number(x.completedAt),
      }))
      .sort((a, b) => a.challengeId.localeCompare(b.challengeId)
        || GAUNTLET_DIFFICULTY_LIST.indexOf(a.difficulty) - GAUNTLET_DIFFICULTY_LIST.indexOf(b.difficulty));
  }

  // ---------------------------------------------------------------- push subscriptions

  private toPush(r: Record<string, unknown>, userId: string): PushSubscriptionRecord {
    return {
      userId, endpoint: String(r.endpoint), p256dh: String(r.p256dh), auth: String(r.auth),
      createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
    };
  }

  async savePushSubscription(rec: PushSubscriptionRecord) {
    if (!UUID_RE.test(rec.userId)) return;
    await this.insert(this.t.push, [{
      user_id: rec.userId, endpoint: rec.endpoint, p256dh: rec.p256dh, auth: rec.auth,
      created_at: ts(rec.createdAt), updated_at: ts(rec.updatedAt), version: this.version(), is_deleted: 0,
    }]);
  }

  async listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    if (!UUID_RE.test(userId)) return [];
    // GROUP BY keeps it correct before merges too: the highest-version row of each endpoint wins.
    const r = await this.rows<Record<string, unknown>>(
      `SELECT argMax(endpoint, version) AS endpoint, argMax(p256dh, version) AS p256dh, argMax(auth, version) AS auth,
        toUnixTimestamp64Milli(min(created_at)) AS created_at,
        toUnixTimestamp64Milli(max(updated_at)) AS updated_at, argMax(is_deleted, version) AS is_deleted
       FROM ${this.t.push} WHERE user_id = {u:UUID} GROUP BY endpoint HAVING is_deleted = 0`,
      { u: userId },
    );
    return r.map((x) => this.toPush(x, userId));
  }

  async deletePushSubscription(userId: string, endpoint: string) {
    if (!UUID_RE.test(userId)) return;
    const old = await this.rows<Record<string, unknown>>(
      `SELECT toUnixTimestamp64Milli(min(created_at)) AS created_at FROM ${this.t.push}
       WHERE user_id = {u:UUID} AND endpoint = {e:String}`,
      { u: userId, e: endpoint },
    );
    await this.insert(this.t.push, [{
      user_id: userId, endpoint, p256dh: '', auth: '',
      created_at: ts(Number(old[0]?.created_at ?? Date.now())), updated_at: ts(Date.now()),
      version: this.version(), is_deleted: 1,
    }]);
  }
}
