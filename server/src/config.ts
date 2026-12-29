import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

// Repo root .env (works from server/src and from the bundled server/dist).
const ROOT = path.resolve(import.meta.dirname, '../..');
dotenv.config({ path: process.env.ENV_FILE ?? path.join(ROOT, '.env'), quiet: true });

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function authSecret(): string {
  if (env.AUTH_SECRET && env.AUTH_SECRET.length >= 32) return env.AUTH_SECRET;
  if (isProd) throw new Error('AUTH_SECRET (at least 32 characters) is required in production');
  console.warn('[config] AUTH_SECRET not set; using a random secret (logins reset on restart)');
  return crypto.randomBytes(32).toString('hex');
}

const flag = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? '').trim());

export const config = {
  root: ROOT,
  isProd,
  host: env.HOST ?? '127.0.0.1',
  port: Number(env.PORT ?? 2567),
  authSecret: authSecret(),
  rules: { blockLegendary: flag(env.BLOCK_LEGENDARY), blockMythical: flag(env.BLOCK_MYTHICAL) },
  store: (env.STORE ?? 'memory') as 'memory' | 'clickhouse',
  clientDist: env.CLIENT_DIST ?? path.join(ROOT, 'client', 'dist'),
  /** Where the AI opponents keep what they learned. */
  aiKnowledgeFile: env.AI_KNOWLEDGE_FILE ?? path.join(ROOT, 'data', 'ai-knowledge.json'),
  clickhouse: {
    url: env.CLICKHOUSE_URL ?? 'http://127.0.0.1:8123',
    username: env.CLICKHOUSE_USER ?? 'arena',
    password: env.CLICKHOUSE_PASSWORD ?? '',
    database: env.CLICKHOUSE_DB ?? 'arena',
  },
};
export type Config = typeof config;
