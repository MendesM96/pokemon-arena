// Coin wallet: starting-balance backfill, earning, spending, insufficient funds.
// Memory store always; ClickHouse store when .env credentials are present (skipped otherwise).
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STARTING_BALANCE } from '@arena/shared';
import { MemoryStore } from '../src/store/memory';
import { ClickHouseStore } from '../src/store/clickhouse';
import { startServer } from './helpers';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });
const chEnabled = !!process.env.CLICKHOUSE_PASSWORD;

/** Shared wallet behavior contract, exercised on both stores. */
async function walletSuite(name: string, makeStore: () => { store: MemoryStore | ClickHouseStore; cleanup?: () => Promise<void> }) {
  it(`${name}: first read backfills the starting balance (write-on-read)`, async () => {
    const { store, cleanup } = makeStore();
    try {
      const id = crypto.randomUUID();
      expect(await store.getWallet(id)).toBe(STARTING_BALANCE);
      // The backfill persisted: a second read returns the same balance.
      expect(await store.getWallet(id)).toBe(STARTING_BALANCE);
    } finally {
      await cleanup?.();
    }
  });

  it(`${name}: earns, spends and keeps the balance across reads`, async () => {
    const { store, cleanup } = makeStore();
    try {
      const id = crypto.randomUUID();
      expect(await store.addWallet(id, 500)).toBe(STARTING_BALANCE + 500);
      expect(await store.addWallet(id, 1000)).toBe(STARTING_BALANCE + 1500);
      expect(await store.spendWallet(id, 400)).toBe(STARTING_BALANCE + 1100);
      expect(await store.getWallet(id)).toBe(STARTING_BALANCE + 1100);
    } finally {
      await cleanup?.();
    }
  });

  it(`${name}: rejects an overdraft without changing the balance`, async () => {
    const { store, cleanup } = makeStore();
    try {
      const id = crypto.randomUUID();
      expect(await store.spendWallet(id, STARTING_BALANCE + 1)).toBeNull();
      expect(await store.getWallet(id)).toBe(STARTING_BALANCE);
      // Spending the exact balance is fine and lands at zero.
      expect(await store.spendWallet(id, STARTING_BALANCE)).toBe(0);
      expect(await store.getWallet(id)).toBe(0);
    } finally {
      await cleanup?.();
    }
  });

  it(`${name}: serves the balance over /api/wallet`, async () => {
    const { store, cleanup } = makeStore();
    try {
      const srv = await startServer({ store });
      try {
        const uname = `wallet_${crypto.randomBytes(3).toString('hex')}`;
        const reg = await srv.api('POST', '/register', { username: uname, password: 'secret123' });
        const token = reg.body.token as string;
        const r1 = await srv.api('GET', '/wallet', undefined, token);
        expect(r1.status).toBe(200);
        expect(r1.body.balance).toBe(STARTING_BALANCE);
        const me = await srv.api('GET', '/me', undefined, token);
        const user = await store.getUserByName((me.body as { username: string }).username);
        await store.addWallet(user!.id, 250);
        const r2 = await srv.api('GET', '/wallet', undefined, token);
        expect(r2.body.balance).toBe(STARTING_BALANCE + 250);
        expect((await srv.api('GET', '/wallet')).status).toBe(401);
      } finally {
        await srv.close();
      }
    } finally {
      await cleanup?.();
    }
  });
}

describe('wallet (memory store)', () => {
  walletSuite('memory', () => ({ store: new MemoryStore() }));
});

describe.skipIf(!chEnabled)('wallet (clickhouse store)', () => {
  const prefix = `test_${crypto.randomBytes(4).toString('hex')}_`;
  let store: ClickHouseStore;
  beforeAll(async () => {
    store = new ClickHouseStore({
      url: process.env.CLICKHOUSE_URL ?? 'http://127.0.0.1:8123', username: process.env.CLICKHOUSE_USER ?? 'arena',
      password: process.env.CLICKHOUSE_PASSWORD!, database: process.env.CLICKHOUSE_DB ?? 'arena', prefix,
    });
    await store.init();
  });
  afterAll(async () => {
    await store.dropAll();
    await store.close();
  });
  walletSuite('clickhouse', () => ({ store }));
});
