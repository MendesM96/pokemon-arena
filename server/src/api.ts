import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { FULL_DEX, GAUNTLET_DIFFICULTY_LIST, NO_RULES, isAdmin, validateTeam, type GauntletDifficulty, type PublicConfig, type SavedTeam, type TeamRules } from '@arena/shared';
import { RateLimiter, signToken, verifyToken } from './auth';
import type { Redeployer } from './redeploy';
import type { DamageTraceLogEntry } from './session';
import type { Store, TeamRecord } from './store/types';
import type { UserService } from './users';


export const MAX_TEAMS = 50;

export interface ApiDeps {
  store: Store;
  users: UserService;
  secret: string;
  /** Which restricted creature classes are blocked. */
  rules?: TeamRules;
  /** Usernames currently connected (for /api/online). */
  online?: () => string[];
  /** Register/login attempts per minute per client (default 10). */
  authLimit?: number;
  /** Live battle lookup for the admin damage-trace endpoint (null = unknown battle). */
  adminTraces?: (battleId: string) => DamageTraceLogEntry[] | null;
  /** VAPID public key handed to browsers for battle-notification subscriptions (null = push off). */
  vapidPublicKey?: string | null;
  /** Admin self-service redeploy (null = not available on this server). */
  redeploy?: Redeployer | null;
}

type AuthedRequest = Request & { userId?: string };

function toSaved(t: TeamRecord): SavedTeam {
  return { id: t.id, name: t.name, members: t.members, updatedAt: t.updatedAt };
}

const isId = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s);

/** A saved roster's member count: exactly 3 = one duo seat of a team-battle room, anything else 6. */
function memberSize(body: unknown): 3 | 6 {
  const n = Array.isArray((body as { members?: unknown[] })?.members) ? (body as { members: unknown[] }).members.length : 0;
  return n === 3 ? 3 : 6;
}

export function createApi(deps: ApiDeps) {
  const { store, users, secret } = deps;
  const rules = deps.rules ?? NO_RULES;
  const router = express.Router();
  const authLimiter = new RateLimiter(deps.authLimit ?? 10, 60_000);

  router.use(express.json({ limit: '32kb' }));

  const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    fn(req as AuthedRequest, res).catch(next);
  };

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    const p = verifyToken(secret, h.startsWith('Bearer ') ? h.slice(7) : '');
    if (!p) {
      res.status(401).json({ error: 'Please log in' });
      return;
    }
    req.userId = p.uid;
    next();
  };

  router.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/config', (_req, res) => {
    res.json({ rules } satisfies PublicConfig);
  });

  router.post('/register', wrap(async (req, res) => {
    if (!authLimiter.allow(`r:${req.ip}`)) return res.status(429).json({ error: 'Too many attempts, wait a minute' });
    const r = await users.register(req.body?.username, req.body?.password);
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    res.status(201).json({ token: signToken(secret, r.user.id), username: r.user.username });
  }));

  router.post('/login', wrap(async (req, res) => {
    if (!authLimiter.allow(`l:${req.ip}:${String(req.body?.username).toLowerCase()}`)) {
      return res.status(429).json({ error: 'Too many attempts, wait a minute' });
    }
    const user = await users.login(req.body?.username, req.body?.password);
    if (!user) return res.status(401).json({ error: 'Wrong username or password' });
    res.json({ token: signToken(secret, user.id), username: user.username });
  }));

  router.get('/me', requireAuth, wrap(async (req, res) => {
    const user = await store.getUser(req.userId!);
    if (!user) return res.status(401).json({ error: 'Please log in' });
    res.json({ username: user.username });
  }));

  router.get('/teams', requireAuth, wrap(async (req, res) => {
    res.json((await store.listTeams(req.userId!)).map(toSaved));
  }));

  // Custom content may be saved: every battle re-validates the team under its own rules.
  router.post('/teams', requireAuth, wrap(async (req, res) => {
    const v = validateTeam(FULL_DEX, req.body, undefined, memberSize(req.body));
    if (!v.ok) return res.status(400).json({ error: 'Invalid team', details: v.errors });
    const existing = await store.listTeams(req.userId!);
    if (existing.length >= MAX_TEAMS) return res.status(400).json({ error: `You can save up to ${MAX_TEAMS} teams` });
    const now = Date.now();
    const rec: TeamRecord = { id: crypto.randomUUID(), userId: req.userId!, name: v.team.name, members: v.team.members, createdAt: now, updatedAt: now };
    await store.putTeam(rec);
    res.status(201).json(toSaved(rec));
  }));

  router.put('/teams/:id', requireAuth, wrap(async (req, res) => {
    const id = req.params.id;
    if (!isId(id)) return res.status(404).json({ error: 'Team not found' });
    const old = await store.getTeam(req.userId!, id);
    if (!old) return res.status(404).json({ error: 'Team not found' });
    const v = validateTeam(FULL_DEX, req.body, undefined, memberSize(req.body));
    if (!v.ok) return res.status(400).json({ error: 'Invalid team', details: v.errors });
    const rec: TeamRecord = { ...old, name: v.team.name, members: v.team.members, updatedAt: Math.max(Date.now(), old.updatedAt + 1) };
    await store.putTeam(rec);
    res.json(toSaved(rec));
  }));

  router.delete('/teams/:id', requireAuth, wrap(async (req, res) => {
    const id = req.params.id;
    if (!isId(id) || !(await store.getTeam(req.userId!, id))) return res.status(404).json({ error: 'Team not found' });
    await store.deleteTeam(req.userId!, id);
    res.status(204).end();
  }));

  router.get('/matches', requireAuth, wrap(async (req, res) => {
    const list = await store.listMatches(req.userId!, 20);
    res.json(list.map((m) => ({
      id: m.id, format: m.format, players: m.players.map((p) => p.username), winner: m.winner, reason: m.reason,
      turns: m.turns, endedAt: m.endedAt,
      // Room battles: the user's SIDE (they may not be the side's first member).
      you: m.participants?.find((p) => p.userId === req.userId)?.side ?? m.players.findIndex((p) => p.userId === req.userId),
    })));
  }));

  /** Admin-only: the damage-calculation breakdown of a live battle (the session's ring buffer
   *  of the last ~50 traced hits). Hidden information — 403 for everyone but ADMIN_USERS. */
  router.get('/admin/damage/:battleId', requireAuth, wrap(async (req, res) => {
    const user = await store.getUser(req.userId!);
    if (!user || !isAdmin(user.username)) return res.status(403).json({ error: 'Forbidden' });
    const traces = deps.adminTraces?.(String(req.params.battleId));
    if (!traces) return res.status(404).json({ error: 'Battle not found' });
    res.json({ battleId: req.params.battleId, traces });
  }));

  /** Same gate as the damage trace: 403 for everyone but ADMIN_USERS. */
  const requireAdmin = (req: AuthedRequest, res: Response, next: NextFunction) => {
    store.getUser(req.userId!).then((user) => {
      if (!user || !isAdmin(user.username)) return void res.status(403).json({ error: 'Forbidden' });
      next();
    }).catch(next);
  };

  const unavailable = { error: 'Redeploy is not available on this server' };

  /** Admin-only: the last (or running) redeploy and the end of its log. */
  router.get('/admin/redeploy', requireAuth, requireAdmin, wrap(async (_req, res) => {
    if (!deps.redeploy) return res.status(503).json(unavailable);
    res.json({ status: await deps.redeploy.status(), log: deps.redeploy.logTail() });
  }));

  /** Admin-only: starts the fixed redeploy procedure. The request body is never read. */
  router.post('/admin/redeploy', requireAuth, requireAdmin, wrap(async (_req, res) => {
    if (!deps.redeploy) return res.status(503).json(unavailable);
    const r = await deps.redeploy.trigger();
    if (!r.ok) return res.status(r.code).json({ error: r.error });
    console.log(`[redeploy] ${r.status.id} started`);
    res.status(202).json({ status: r.status });
  }));

  /** Which gauntlet challenges the user completed, and at which difficulty:
   *  `{ "kanto-elite-four": ["easy", "hard"], ... }` (difficulties in easy→medium→hard order). */
  router.get('/challenges-completed', requireAuth, wrap(async (req, res) => {
    const rows = await store.listCompletions(req.userId!);
    const byChallenge: Record<string, GauntletDifficulty[]> = {};
    for (const r of rows) (byChallenge[r.challengeId] ??= []).push(r.difficulty);
    const order = GAUNTLET_DIFFICULTY_LIST;
    for (const list of Object.values(byChallenge)) list.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    res.json(byChallenge);
  }));

  // ---------------------------------------------------------------- battle notifications

  /** The VAPID public key the browser needs to subscribe (null = notifications disabled). */
  router.get('/push/vapid-public-key', (_req, res) => {
    res.json({ publicKey: deps.vapidPublicKey ?? null });
  });

  const parseSubscription = (body: unknown): { endpoint: string; p256dh: string; auth: string } | string => {
    const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
    const endpoint = typeof b?.endpoint === 'string' ? b.endpoint : '';
    const p256dh = typeof b?.keys?.p256dh === 'string' ? b.keys.p256dh : '';
    const auth = typeof b?.keys?.auth === 'string' ? b.keys.auth : '';
    if (!endpoint.startsWith('https://') || endpoint.length > 2048
      || !p256dh.length || p256dh.length > 256
      || !auth.length || auth.length > 256) {
      return 'Invalid subscription';
    }
    return { endpoint, p256dh, auth };
  };

  /** Stores the device's subscription — the server-side opt-in for battle invites. */
  router.post('/push/subscribe', requireAuth, wrap(async (req, res) => {
    const sub = parseSubscription(req.body);
    if (typeof sub === 'string') return res.status(400).json({ error: sub });
    const now = Date.now();
    await store.savePushSubscription({ userId: req.userId!, ...sub, createdAt: now, updatedAt: now });
    res.status(201).json({ ok: true });
  }));

  /** Removes exactly this device's subscription (the user's other devices stay on). */
  router.delete('/push/unsubscribe', requireAuth, wrap(async (req, res) => {
    const sub = parseSubscription(req.body);
    if (typeof sub === 'string') return res.status(400).json({ error: sub });
    await store.deletePushSubscription(req.userId!, sub.endpoint);
    res.status(204).end();
  }));

  router.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: 'Bad request' });
      return;
    }
    console.error('[api]', err);
    res.status(500).json({ error: 'Server error' });
  });

  return router;
}
