import type { ChallengeCompletions, DamageTrace, PublicConfig, SavedTeam, TeamSet } from '@arena/shared';

const TOKEN_KEY = 'arena.token';
const USER_KEY = 'arena.user';

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  get username() {
    return localStorage.getItem(USER_KEY);
  },
  set(token: string, username: string) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, username);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export interface RedeployStatus {
  id: string;
  state: 'running' | 'success' | 'failed';
  step: string;
  message: string;
  from: string;
  to: string;
  startedAt: number;
  finishedAt: number | null;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public details: string[] = []) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session.token) headers.authorization = `Bearer ${session.token}`;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the server', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Error ${res.status}`, res.status, data.details ?? []);
  return data as T;
}

export const api = {
  register: (username: string, password: string) => call<{ token: string; username: string }>('POST', '/register', { username, password }),
  login: (username: string, password: string) => call<{ token: string; username: string }>('POST', '/login', { username, password }),
  config: () => call<PublicConfig>('GET', '/config'),
  me: () => call<{ username: string }>('GET', '/me'),
  teams: () => call<SavedTeam[]>('GET', '/teams'),
  createTeam: (t: TeamSet) => call<SavedTeam>('POST', '/teams', t),
  updateTeam: (id: string, t: TeamSet) => call<SavedTeam>('PUT', `/teams/${id}`, t),
  deleteTeam: (id: string) => call<void>('DELETE', `/teams/${id}`),
  matches: () => call<{ id: string; format: string; players: string[]; winner: number | null; reason: string; turns: number; endedAt: number; you: number }[]>('GET', '/matches'),
  completions: () => call<ChallengeCompletions>('GET', '/challenges-completed'),
  /** Admin only: the server's damage-trace log for a live battle (403 for everyone else). */
  adminDamage: (battleId: string) => call<{ battleId: string; traces: { turn: number; trace: DamageTrace }[] }>('GET', `/admin/damage/${battleId}`),
  health: () => call<{ ok: true }>('GET', '/health'),
  /** Admin only (403 for everyone else). */
  redeployStatus: () => call<{ status: RedeployStatus | null; log: string }>('GET', '/admin/redeploy'),
  redeploy: () => call<{ status: RedeployStatus }>('POST', '/admin/redeploy'),
  vapidPublicKey: () => call<{ publicKey: string | null }>('GET', '/push/vapid-public-key'),
  pushSubscribe: (sub: unknown) => call<{ ok: true }>('POST', '/push/subscribe', sub),
  pushUnsubscribe: (sub: unknown) => call<void>('DELETE', '/push/unsubscribe', sub),
};
