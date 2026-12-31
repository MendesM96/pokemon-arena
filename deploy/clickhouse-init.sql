-- Creature Arena: ClickHouse setup. Run once as an admin user.
-- Touches only the `arena` database and the `arena` user.
-- Replace {{ARENA_PASSWORD}} with a long random password (put the same value in .env).
--
--   sed "s/{{ARENA_PASSWORD}}/$PASS/" deploy/clickhouse-init.sql | docker exec -i clickhouse clickhouse-client --multiquery

CREATE DATABASE IF NOT EXISTS arena;

-- Users: ReplacingMergeTree keyed by id; read with FINAL. Unique usernames are enforced by the server.
CREATE TABLE IF NOT EXISTS arena.users
(
    id             UUID,
    username       String,
    username_lower String,
    password_hash  String,
    created_at     DateTime64(3, 'UTC'),
    version        UInt64
)
ENGINE = ReplacingMergeTree(version)
ORDER BY id;

-- Teams: every save inserts a new version; delete inserts a tombstone (is_deleted = 1). Read with FINAL.
CREATE TABLE IF NOT EXISTS arena.teams
(
    id         UUID,
    user_id    UUID,
    name       String,
    members    String,               -- JSON array of {species, moves[4], item}
    created_at DateTime64(3, 'UTC'),
    updated_at DateTime64(3, 'UTC'),
    version    UInt64,
    is_deleted UInt8
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY (user_id, id);

-- Finished matches (append-only). Seed + teams + turn choices are enough to replay a battle.
CREATE TABLE IF NOT EXISTS arena.matches
(
    id         UUID,
    format     LowCardinality(String),
    p1_id      UUID,
    p1_name    String,
    p2_id      UUID,
    p2_name    String,
    team1      String,                -- JSON TeamSet
    team2      String,
    seed       UInt32,
    winner     Int8,                  -- 0 = player 1, 1 = player 2, -1 = draw
    reason     LowCardinality(String),
    turns      UInt32,
    started_at DateTime64(3, 'UTC'),
    ended_at   DateTime64(3, 'UTC')
)
ENGINE = MergeTree
ORDER BY (ended_at, id);

-- Turn-by-turn log (append-only): both players' choices and the resulting events.
CREATE TABLE IF NOT EXISTS arena.match_turns
(
    match_id UUID,
    seq      UInt32,
    turn     UInt32,
    phase    LowCardinality(String),
    choices  String,                  -- JSON [side0 choice, side1 choice]
    events   String,                  -- JSON BattleEvent[]
    at       DateTime64(3, 'UTC')
)
ENGINE = MergeTree
ORDER BY (match_id, seq);

-- Completed gauntlet runs: one row per earned (user, challenge, difficulty). Immutable once
-- earned; ReplacingMergeTree dedupes a re-completion of the same key at merge time, and reads
-- collapse duplicates with GROUP BY + min(completed_at), so they are correct before merges too.
CREATE TABLE IF NOT EXISTS arena.challenge_completions
(
    user_id      UUID,
    challenge_id LowCardinality(String),
    difficulty   LowCardinality(String),  -- easy | medium | hard
    completed_at DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree
ORDER BY (user_id, challenge_id, difficulty);

-- Battle-invite Web Push subscriptions: one row per (user, device endpoint). Re-subscribing
-- inserts a newer version (upsert at merge time, argMax on read); toggle-off inserts a
-- tombstone (is_deleted = 1). The subscription IS the user's per-device opt-in.
CREATE TABLE IF NOT EXISTS arena.push_subscriptions
(
    user_id    UUID,
    endpoint   String,                 -- push service URL, unique per device + browser
    p256dh     String,                 -- client ECDH public key (base64url)
    auth       String,                 -- auth secret (base64url)
    created_at DateTime64(3, 'UTC'),
    updated_at DateTime64(3, 'UTC'),
    version    UInt64,
    is_deleted UInt8
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY (user_id, endpoint);

-- Team-battle rooms: one row per seated user of a finished match. The matches table's two
-- player columns record the two SIDES (a duo side shows its first member + display name);
-- this purely additive table carries the per-user rows the columns cannot hold.
CREATE TABLE IF NOT EXISTS arena.match_participants
(
    match_id UUID,
    user_id  UUID,
    username String,
    side     Int8  -- 0 or 1
)
ENGINE = MergeTree
ORDER BY (match_id, user_id);

-- Application user, limited to the arena database.
CREATE USER IF NOT EXISTS arena IDENTIFIED WITH sha256_password BY '{{ARENA_PASSWORD}}' DEFAULT DATABASE arena;
GRANT SELECT, INSERT, CREATE TABLE, DROP TABLE, SHOW TABLES ON arena.* TO arena;
