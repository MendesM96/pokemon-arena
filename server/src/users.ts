import crypto from 'node:crypto';
import { hashPassword, validateCredentials, verifyPassword } from './auth';
import type { Store, UserRecord } from './store/types';

/** Serializes async work so read-check-insert sequences cannot interleave. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export type RegisterResult = { ok: true; user: UserRecord } | { ok: false; error: string; status: number };

/**
 * ClickHouse has no unique constraints, so usernames are kept unique here:
 * registrations run one at a time and check the (case-insensitive) name first.
 */
export class UserService {
  private lock = new Mutex();
  constructor(private store: Store) {}

  async register(username: unknown, password: unknown): Promise<RegisterResult> {
    const err = validateCredentials(username, password);
    if (err) return { ok: false, error: err, status: 400 };
    const name = username as string;
    const hash = await hashPassword(password as string);
    return this.lock.run(async () => {
      if (await this.store.getUserByName(name)) return { ok: false, error: 'That username is taken', status: 409 } as const;
      const user: UserRecord = { id: crypto.randomUUID(), username: name, passwordHash: hash, createdAt: Date.now() };
      await this.store.insertUser(user);
      return { ok: true, user } as const;
    });
  }

  async login(username: unknown, password: unknown): Promise<UserRecord | null> {
    if (typeof username !== 'string' || typeof password !== 'string' || username.length > 32 || password.length > 200) return null;
    const user = await this.store.getUserByName(username);
    if (!user) {
      await hashPassword('timing-equalizer');
      return null;
    }
    return (await verifyPassword(password, user.passwordHash)) ? user : null;
  }
}
