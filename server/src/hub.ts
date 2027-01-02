import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  AI_LEVEL_LABELS, Bot, buildBotTeam, COOP_AI_LEVEL, COOP_BOT_LEVEL, DEX, dexFor, extractCarry, getChallenge, isAiLevel, isGauntletDifficulty, isRoomMode, NO_RULES, parseRules, randomSeed, RECONNECT_SECONDS, runBudget, useCarryItem, validateTeam,
  type AiLevel, type BotLevel, type ClientMessage, type CoopEntryView, type Format, type GauntletDifficulty, type GauntletView, type OnlineUser, type RoomMode, type RoomView, type ServerMessage, type SideId, type ShopItemId, type TeamRules, type TeamSet,
} from '@arena/shared';
import { verifyToken } from './auth';
import { Matchmaker } from './matchmaking';
import { BattleSession, type SessionPlayer, type SessionResult, type SessionSeat, type SessionBot, type SessionOptions } from './session';
import { BRAIN_LABELS, createLlmOpponent, opponentName, probeBrain, type BrainId } from './llm';
import { PushSender } from './push';
import { buildCounterTeam, matchupReport } from './counterpick';
import { BattleMemory, type KnowledgeBase } from './knowledge';
import {
  battleSeed, coopBattleTeamOf, coopCarryBack, isChallengeId, isReorderOrder, newRun, opponentOf, reorderRun, restoreRun, runDex, shopViewOf, viewOf,
  type GauntletRun,
} from './gauntlet';
import { validateCart } from './shop';
import type { Store } from './store/types';

interface Conn {
  ws: WebSocket;
  userId: string | null;
  username: string | null;
  alive: boolean;
}

/** One seated user of a team-battle room side (slot order = join order). */
interface RoomSeat {
  userId: string;
  username: string;
}
/**
 * One open co-op gauntlet entry waiting for its players (the co-op doubles challenges).
 * Seat order = join order; each user brings their own 3-creature squad (a solo run seats
 * one user with all 6 and starts at once, so it never lingers in this map).
 */
interface CoopEntry {
  id: string;
  challengeId: string;
  difficulty: GauntletDifficulty;
  users: string[];
  /** Validated squad per seated user (never broadcast). */
  teams: Map<string, TeamSet>;
  owner: string;
  createdAt: number;
}
/** One team-battle room waiting for its players. A side's capacity (1 solo / 2 duo) fixes
 *  what each seated user brings: 6 creatures on a solo side, 3 per user on a duo side. */
interface BattleRoom {
  id: string;
  mode: RoomMode;
  rules: TeamRules;
  /** Which side fights solo in a 1v2 (side with a single 6-creature user). */
  soloSide: SideId;
  sides: [RoomSeat[], RoomSeat[]];
  /** Validated team per seated user (never broadcast). */
  teams: Map<string, TeamSet>;
  owner: string;
  createdAt: number;
}

export interface HubOptions {
  store: Store;
  secret: string;
  rules?: TeamRules;
  /** Overrides for tests (timers). */
  session?: Partial<Pick<SessionOptions, 'turnMs' | 'reconnectMs' | 'resumeMinMs'>>;
  authTimeoutMs?: number;
  /** Shared memory of the AI-challenge opponents; omitted = they do not learn. */
  knowledge?: KnowledgeBase;
  /** Battle-invite Web Push sender; omitted/none = notifications stay off. */
  push?: PushSender;
}

/** Stable id for the computer opponent in stored matches. */
export const BOT_USER_ID = '00000000-0000-4000-8000-00000000b07b';
const FORMATS: Format[] = ['singles', 'doubles'];
const isFormat = (f: unknown): f is Format => FORMATS.includes(f as Format);

/** Lobby, presence, matchmaking and live battles for every connected player. */
export class Hub {
  private conns = new Map<string, Conn>(); // userId -> current connection
  private names = new Map<string, string>(); // userId -> username (connected or in battle)
  private mm = new Matchmaker();
  private battles = new Map<string, BattleSession>();
  private userBattle = new Map<string, string>();
  private readyTeams = new Map<string, TeamSet>(); // validated team for queue / outgoing challenge
  private rooms = new Map<string, BattleRoom>(); // open team-battle rooms
  private userRoom = new Map<string, string>(); // userId -> room they created or joined
  private coopEntries = new Map<string, CoopEntry>(); // open co-op gauntlet entries (lobby phase)
  private userCoop = new Map<string, string>(); // userId -> co-op entry they are seated in (lobby phase)
  private gauntlets = new Map<string, GauntletRun>(); // userId -> in-progress gauntlet run (a co-op run under every participant's key)
  /** Disconnect grace timers of co-op runs: a partner (or the solo player) who drops between
   *  battles pauses the run; if nobody returns within the reconnect window it is forfeited. */
  private coopGrace = new WeakMap<GauntletRun, NodeJS.Timeout>();
  private heartbeat: NodeJS.Timeout;
  private pendingWrites = new Set<Promise<unknown>>();

  constructor(private opts: HubOptions) {
    this.heartbeat = setInterval(() => this.sweep(), 30_000);
    this.heartbeat.unref();
  }

  close() {
    clearInterval(this.heartbeat);
    for (const c of this.conns.values()) c.ws.close();
  }

  /** Waits for pending storage writes (tests and shutdown). */
  async flush() {
    while (this.pendingWrites.size) await Promise.allSettled([...this.pendingWrites]);
  }

  onlineUsers(): OnlineUser[] {
    return [...this.conns.values()]
      .filter((c) => c.userId)
      .map((c) => ({ username: c.username!, status: this.statusOf(c.userId!) }))
      .sort((a, b) => a.username.localeCompare(b.username));
  }

  battleOf(userId: string) {
    const id = this.userBattle.get(userId);
    return id ? this.battles.get(id) ?? null : null;
  }

  /** Live battle by id (admin damage-trace endpoint; null for unknown/finished battles). */
  battleById(battleId: string): BattleSession | null {
    return this.battles.get(battleId) ?? null;
  }

  // ---------------------------------------------------------------- connections

  attach(ws: WebSocket) {
    const conn: Conn = { ws, userId: null, username: null, alive: true };
    const authTimer = setTimeout(() => {
      if (!conn.userId) ws.close(4001, 'auth timeout');
    }, this.opts.authTimeoutMs ?? 10_000);
    ws.on('pong', () => (conn.alive = true));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return this.send(conn, { t: 'error', message: 'Bad message' });
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      this.handle(conn, msg).catch((err) => {
        console.error('[hub]', err);
        this.send(conn, { t: 'error', message: 'Server error' });
      });
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      this.onClose(conn);
    });
  }

  private sweep() {
    for (const c of this.conns.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }

  private send(conn: Conn, msg: ServerMessage) {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  }

  private sendUser(userId: string, msg: ServerMessage) {
    const c = this.conns.get(userId);
    if (c) this.send(c, msg);
  }

  private broadcastOnline() {
    const msg: ServerMessage = { t: 'online', users: this.onlineUsers() };
    for (const c of this.conns.values()) this.send(c, msg);
  }

  /** Open team-battle rooms, broadcast to every connected player (like the online list). */
  private openRoomViews(): RoomView[] {
    return [...this.rooms.values()].sort((a, b) => a.createdAt - b.createdAt).map((r) => ({
      id: r.id, mode: r.mode, rules: r.rules, owner: this.names.get(r.owner) ?? '?',
      sides: r.sides.map((users, side) => ({
        capacity: this.sideCapacity(r, side as 0 | 1),
        users: users.map((u) => u.username),
      })) as RoomView['sides'],
    }));
  }

  /** Open co-op gauntlet entries, broadcast to every connected player (like the rooms). */
  private coopEntryViews(): CoopEntryView[] {
    return [...this.coopEntries.values()].sort((a, b) => a.createdAt - b.createdAt).map((e) => ({
      id: e.id, challengeId: e.challengeId, difficulty: e.difficulty,
      owner: this.names.get(e.owner) ?? '?',
      users: e.users.map((u) => this.names.get(u) ?? '?'),
      capacity: 2,
    }));
  }

  private broadcastCoopEntries() {
    const msg: ServerMessage = { t: 'coopEntries', entries: this.coopEntryViews() };
    for (const c of this.conns.values()) this.send(c, msg);
  }

  private broadcastRooms() {
    const msg: ServerMessage = { t: 'rooms', rooms: this.openRoomViews() };
    for (const c of this.conns.values()) this.send(c, msg);
  }

  /** Active slots a room side will have: the 1v2 solo side fights on both, duo sides split them. */
  private sideCapacity(room: BattleRoom, side: 0 | 1): 1 | 2 {
    return room.mode === '1v2' ? (room.soloSide === side ? 1 : 2) : 2;
  }

  /** Team size a seated user must bring for a room side: 6 on a solo side, 3 per user on a duo side. */
  private roomTeamSize(room: BattleRoom, side: 0 | 1): number {
    return this.sideCapacity(room, side) === 1 ? 6 : 3;
  }

  private statusOf(userId: string): OnlineUser['status'] {
    if (this.userBattle.has(userId)) return 'battle';
    if (this.mm.queuedFormat(userId)) return 'queue';
    return 'idle';
  }

  private onClose(conn: Conn) {
    if (!conn.userId || this.conns.get(conn.userId) !== conn) return; // replaced by a newer connection
    const userId = conn.userId;
    this.conns.delete(userId);
    this.readyTeams.delete(userId);
    // Leaving between battles abandons the gauntlet (documented caveat). During a battle the
    // session's own disconnect-forfeit flow finishes the run instead. A co-op run is more
    // forgiving: the disconnect pauses the run (its remaining players can keep shopping) and
    // the run is only forfeited when nobody returns within the reconnect window.
    const run = this.gauntlets.get(userId);
    if (run) {
      if (run.coop) {
        this.clearCoopForfeit(run);
        if (!run.battleId) this.scheduleCoopForfeit(run);
      } else if (!run.battleId) {
        this.endGauntlet(userId, 'forfeit');
      }
    }
    this.leaveCoopEntry(userId, 'offline');
    this.leaveRoom(userId, 'offline');
    for (const c of this.mm.removeUser(userId)) {
      const other = c.from === userId ? c.to : c.from;
      this.sendUser(other, { t: 'challengeClosed', with: conn.username!, reason: 'offline' });
    }
    this.battleOf(userId)?.disconnect(userId);
    this.broadcastOnline();
  }

  // ---------------------------------------------------------------- messages

  private async handle(conn: Conn, msg: ClientMessage) {
    if (msg.t === 'ping') return this.send(conn, { t: 'pong' });
    if (msg.t === 'auth') return this.auth(conn, msg.token);
    if (!conn.userId) return this.send(conn, { t: 'authError', message: 'Please log in' });
    const userId = conn.userId;

    switch (msg.t) {
      case 'queue': {
        if (!isFormat(msg.format)) return this.err(conn, 'Unknown format');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        // Starting any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        const rules = parseRules(msg.rules, this.opts.rules ?? NO_RULES);
        const team = await this.loadTeam(userId, msg.teamId, rules);
        if (typeof team === 'string') return this.err(conn, team);
        this.cancelOutgoing(userId);
        this.readyTeams.set(userId, team);
        const pair = this.mm.enqueue(userId, msg.format, msg.teamId, rules);
        if (pair) {
          const [a, b] = pair.players;
          this.startBattle(pair.format, a.userId, b.userId, pair.rules);
        } else {
          this.send(conn, { t: 'queued', format: msg.format, rules });
          this.broadcastOnline();
        }
        return;
      }
      case 'botMatch': {
        if (!isFormat(msg.format)) return this.err(conn, 'Unknown format');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        // Starting any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        const rules = parseRules(msg.rules, this.opts.rules ?? NO_RULES);
        const team = await this.loadTeam(userId, msg.teamId, rules);
        if (typeof team === 'string') return this.err(conn, team);
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        // Optional protocol extension: `brain` picks an LLM opponent ("AI challenge").
        const brain: BrainId | undefined = msg.brain === 'glm' || msg.brain === 'qwen' ? msg.brain : undefined;
        // `aiLevel` only means something for the AI challenge.
        const aiLevel = brain && isAiLevel(msg.aiLevel) ? msg.aiLevel : undefined;
        const level: BotLevel = aiLevel === 'trainer' || aiLevel === 'rival' ? 'hard' : msg.level === 'normal' ? 'normal' : 'hard';
        await this.startBotBattle(userId, msg.format, team, level, rules, brain, aiLevel);
        return;
      }
      case 'unqueue': {
        if (this.mm.dequeue(userId)) {
          this.readyTeams.delete(userId);
          this.send(conn, { t: 'unqueued' });
          this.broadcastOnline();
        }
        return;
      }
      case 'challenge': {
        if (!isFormat(msg.format)) return this.err(conn, 'Unknown format');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        // Starting any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        const target = this.findOnline(msg.to);
        if (!target) return this.err(conn, `${String(msg.to)} is not online`);
        if (target.userId === userId) return this.err(conn, 'You cannot challenge yourself');
        if (this.userBattle.has(target.userId!)) return this.err(conn, `${target.username} is in a battle`);
        const rules = parseRules(msg.rules, this.opts.rules ?? NO_RULES);
        const team = await this.loadTeam(userId, msg.teamId, rules);
        if (typeof team === 'string') return this.err(conn, team);
        if (this.mm.queuedFormat(userId)) this.mm.dequeue(userId);
        const e = this.mm.challenge(userId, target.userId!, msg.format, msg.teamId, rules);
        if (e) return this.err(conn, e);
        this.readyTeams.set(userId, team);
        this.send(conn, { t: 'challengeSent', to: target.username!, format: msg.format, rules });
        this.send(target, { t: 'challengeReceived', from: conn.username!, format: msg.format, rules });
        // Belt and braces for the background case: the lobby toast/sfx covers the app when it
        // is open and visible, the push covers a device the player is not looking at (or a
        // frozen background tab). Only when no battle UI is open for the target, and only to
        // devices that opted in (a stored subscription IS the per-user/device toggle).
        this.pushInvite(target, conn.username!, msg.format);
        this.broadcastOnline();
        return;
      }
      case 'cancelChallenge': {
        this.cancelOutgoing(userId);
        return;
      }
      case 'respond': {
        const from = this.findOnline(msg.from);
        if (!from) return this.err(conn, 'That challenge is no longer available');
        const pending = this.mm.outgoing(from.userId!);
        if (!pending || pending.to !== userId) return this.err(conn, 'That challenge is no longer available');
        if (!msg.accept) {
          this.mm.take(from.userId!, userId);
          this.readyTeams.delete(from.userId!);
          this.send(from, { t: 'challengeClosed', with: conn.username!, reason: 'declined' });
          this.send(conn, { t: 'challengeClosed', with: from.username!, reason: 'declined' });
          return;
        }
        if (this.userBattle.has(userId) || this.userBattle.has(from.userId!)) return this.err(conn, 'Already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        // Accepting any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        const team = await this.loadTeam(userId, msg.teamId, pending.rules);
        if (typeof team === 'string') return this.err(conn, team);
        const c = this.mm.take(from.userId!, userId);
        if (!c) return this.err(conn, 'That challenge is no longer available');
        this.readyTeams.set(userId, team);
        this.send(from, { t: 'challengeClosed', with: conn.username!, reason: 'accepted' });
        this.startBattle(c.format, from.userId!, userId, c.rules);
        return;
      }
      case 'createRoom': {
        if (!isRoomMode(msg.mode)) return this.err(conn, 'Unknown room mode');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'You already have a room');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        if (this.mm.queuedFormat(userId) || this.mm.outgoing(userId)) return this.err(conn, 'Cancel your search or challenge first');
        // Starting any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        const soloSide = msg.mode === '1v2' ? (msg.soloSide === 1 ? 1 : 0) : 0;
        const rules = parseRules(msg.rules, this.opts.rules ?? NO_RULES);
        const size = msg.mode === '1v2' ? (soloSide === 0 ? 6 : 3) : 3;
        const team = await this.loadTeam(userId, msg.teamId, rules, size);
        if (typeof team === 'string') return this.err(conn, team);
        const room: BattleRoom = {
          id: crypto.randomUUID(), mode: msg.mode, rules, soloSide,
          sides: [[{ userId, username: this.names.get(userId)! }], []],
          teams: new Map([[userId, team]]),
          owner: userId, createdAt: Date.now(),
        };
        this.rooms.set(room.id, room);
        this.userRoom.set(userId, room.id);
        this.send(conn, { t: 'rooms', rooms: this.openRoomViews() });
        this.broadcastRooms();
        return;
      }
      case 'joinRoom': {
        const room = typeof msg.roomId === 'string' ? this.rooms.get(msg.roomId) : undefined;
        if (!room) return this.err(conn, 'That room is no longer open');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'You are already in a room');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        if (this.mm.queuedFormat(userId) || this.mm.outgoing(userId)) return this.err(conn, 'Cancel your search or challenge first');
        const side: SideId = msg.side === 1 ? 1 : 0;
        if (room.sides[side].length >= this.sideCapacity(room, side)) return this.err(conn, 'That side is full');
        // Composition rule: a seat on a duo side brings exactly 3, a solo side 6.
        const team = await this.loadTeam(userId, msg.teamId, room.rules, this.roomTeamSize(room, side));
        if (typeof team === 'string') return this.err(conn, team);
        // Joining any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'forfeit');
        room.sides[side].push({ userId, username: this.names.get(userId)! });
        room.teams.set(userId, team);
        this.userRoom.set(userId, room.id);
        // Ready-up: every side full — the battle starts at once, no further confirmation.
        if (room.sides.every((users, s) => users.length >= this.sideCapacity(room, s as 0 | 1))) {
          this.startRoomBattle(room);
        } else {
          this.broadcastRooms();
        }
        return;
      }
      case 'leaveRoom': {
        this.leaveRoom(userId, 'cancelled');
        return;
      }
      case 'choose': {
        const b = this.battleOf(userId);
        if (!b || b.id !== msg.battleId) return this.err(conn, 'Battle not found');
        const e = b.choose(userId, msg.turn, msg.choice);
        if (e) this.err(conn, e);
        return;
      }
      case 'forfeit': {
        const b = this.battleOf(userId);
        if (b && b.id === msg.battleId) b.forfeit(userId);
        return;
      }
      case 'challengeStart': {
        if (!isChallengeId(msg.challengeId)) return this.err(conn, 'Unknown challenge');
        // Co-op doubles challenges are entered through a co-op entry (createCoop/joinCoop):
        // two users can each bring their own squad there. A direct start would silently turn
        // a co-op ladder into a solo one — point the player at the entry flow instead.
        if (getChallenge(msg.challengeId)!.coop) {
          return this.err(conn, 'That challenge is a co-op run — open a co-op entry in the lobby (or run it solo from there)');
        }
        if (!isGauntletDifficulty(msg.difficulty)) return this.err(conn, 'Unknown difficulty');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        const team = await this.loadTeam(userId, msg.teamId, NO_RULES);
        if (typeof team === 'string') return this.err(conn, team);
        // The prep shop's cart (Medium/Hard) is stocked for battle 1 right away: validate it
        // BEFORE replacing any old run, so a rejected cart leaves the current run untouched.
        // An omitted or empty cart stocks nothing (the run simply starts with no items).
        let stock: { item: ShopItemId; move?: number }[] = [];
        let stockTotal = 0;
        if (Array.isArray(msg.items) && msg.items.length) {
          const cap = runBudget(msg.difficulty, getChallenge(msg.challengeId)!.opponents.length);
          const out = validateCart(cap, 0, msg.items);
          if (out.error || !out.entries) return this.err(conn, out.error ?? 'Cannot stock that cart');
          stock = out.entries;
          stockTotal = out.total!;
        }
        // One active gauntlet per user: starting a new one cancels the old one.
        this.endGauntlet(userId, 'replaced');
        const run = newRun(userId, msg.challengeId, msg.difficulty, team, randomSeed());
        run.inventory = stock.map((e) => ({ uid: crypto.randomUUID(), item: e.item, move: e.move }));
        run.shopSpent = stockTotal;
        this.gauntlets.set(userId, run);
        this.pushGauntletState(run);
        return;
      }
      case 'challengeNext': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (run.battleId) return this.err(conn, 'A gauntlet battle is already running');
        await this.startGauntletBattle(run);
        return;
      }
      // ------------------------------------------------ co-op gauntlet entries
      // The co-op doubles challenges are entered through a shareable entry (the rooms' join
      // flow, minus sides: both humans fight on ONE side against the ladder). Duo entries
      // wait for a second user; a solo run seats all 6 and starts at once.
      case 'createCoop': {
        const ch = isChallengeId(msg.challengeId) ? getChallenge(msg.challengeId)! : null;
        if (!ch?.coop) return this.err(conn, 'That challenge has no co-op mode');
        if (!isGauntletDifficulty(msg.difficulty)) return this.err(conn, 'Unknown difficulty');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'You already have a co-op entry open');
        if (this.mm.queuedFormat(userId) || this.mm.outgoing(userId)) return this.err(conn, 'Cancel your search or challenge first');
        const mode = msg.mode === 'solo' ? 'solo' : 'duo';
        // Squads validate under the challenge's own rules: its battles force custom mechanics
        // on, so a squad may carry custom content (and must otherwise be legal).
        const team = await this.loadTeam(userId, msg.teamId, { ...NO_RULES, customMechanics: true }, mode === 'solo' ? 6 : 3);
        if (typeof team === 'string') return this.err(conn, team);
        // One active gauntlet per user: starting a new entry replaces an old run.
        this.endGauntlet(userId, 'replaced');
        const entry: CoopEntry = {
          id: crypto.randomUUID(), challengeId: msg.challengeId, difficulty: msg.difficulty,
          users: [userId], teams: new Map([[userId, team]]),
          owner: userId, createdAt: Date.now(),
        };
        if (mode === 'solo') return this.startCoopRun(entry);
        this.coopEntries.set(entry.id, entry);
        this.userCoop.set(userId, entry.id);
        this.send(conn, { t: 'coopEntries', entries: this.coopEntryViews() });
        this.broadcastCoopEntries();
        return;
      }
      case 'joinCoop': {
        const entry = typeof msg.entryId === 'string' ? this.coopEntries.get(msg.entryId) : undefined;
        if (!entry) return this.err(conn, 'That co-op entry is no longer open');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (this.userRoom.has(userId)) return this.err(conn, 'Leave your team-battle room first');
        if (this.userCoop.has(userId)) return this.err(conn, 'Leave your co-op entry first');
        if (this.mm.queuedFormat(userId) || this.mm.outgoing(userId)) return this.err(conn, 'Cancel your search or challenge first');
        if (entry.users.includes(userId)) return this.err(conn, 'You are already in that entry');
        if (entry.users.length >= 2) return this.err(conn, 'That entry is full');
        // The joiner brings their own 3-creature squad, validated like the creator's.
        const team = await this.loadTeam(userId, msg.teamId, { ...NO_RULES, customMechanics: true }, 3);
        if (typeof team === 'string') return this.err(conn, team);
        // Joining any other battle forfeits an in-progress gauntlet (documented rule).
        this.endGauntlet(userId, 'replaced');
        entry.users.push(userId);
        entry.teams.set(userId, team);
        this.userCoop.set(userId, entry.id);
        // Ready-up: every seat full — the run starts at once, no further confirmation.
        this.startCoopRun(entry);
        return;
      }
      case 'leaveCoop': {
        this.leaveCoopEntry(userId, 'cancelled');
        return;
      }
      case 'challengeCheckout': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        if (run.battleId) return this.err(conn, 'A gauntlet battle is already running');
        const out = validateCart(run.budget, run.shopSpent, msg.items);
        if (out.error || !out.entries) return this.err(conn, out.error ?? 'Cannot check out that cart');
        // A checkout stocks the run's battle inventory: the items are used during battle as
        // turn actions, not applied to the carried state directly.
        run.shopSpent += out.total!;
        for (const e of out.entries) {
          run.inventory.push({ uid: crypto.randomUUID(), item: e.item, move: e.move });
        }
        this.pushGauntletState(run);
        return;
      }
      case 'challengeReorder': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        // Reordering is a between-battles action: while the run's battle session is live (choose
        // phase included) the team order is frozen — the battle already read the old order.
        if (run.battleId || this.userBattle.has(userId)) return this.err(conn, 'You cannot reorder during a battle');
        // A co-op DUO run's order is the seat composition itself (seat-major 3+3 interleave);
        // permuting it would scramble the squad/slot ownership, so only solo runs reorder.
        if (run.coop && run.coop.length > 1) return this.err(conn, 'Reordering is disabled in a co-op duo run — each partner\'s squad order is fixed');
        if (!isReorderOrder(msg.order, run.team.members.length)) return this.err(conn, 'That is not a valid team order');
        // Members and their carried state permute atomically (see reorderRun), then the
        // updated run screen is pushed back so the client shows the new arrangement.
        reorderRun(run, msg.order);
        this.pushGauntletState(run);
        return;
      }
      case 'challengeUseItem': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        // The Field bag is a between-battles action: mid-battle, consumables are turn actions.
        if (run.battleId || this.userBattle.has(userId)) return this.err(conn, 'You cannot use items during a battle');
        if (typeof msg.uid !== 'string') return this.err(conn, 'That item is not stocked');
        const idx = run.inventory.findIndex((e) => e.uid === msg.uid);
        if (idx < 0) return this.err(conn, 'That item is not stocked');
        if (!Number.isInteger(msg.member) || msg.member < 0 || msg.member >= run.team.members.length) return this.err(conn, 'Pick a creature');
        // The rules mirror the engine's in-battle item use (useCarryItem); a useless pick is
        // rejected with the same plain-worded reason, and the unit is consumed on success.
        const applied = useCarryItem(runDex(run), run.team.members[msg.member], run.carry[msg.member], run.inventory[idx].item, msg.move);
        if (applied.error) return this.err(conn, applied.error);
        run.carry[msg.member] = applied.carry;
        run.inventory.splice(idx, 1);
        this.pushGauntletState(run);
        return;
      }
      default:
        return this.err(conn, 'Unknown message');
    }
  }

  private err(conn: Conn, message: string) {
    this.send(conn, { t: 'error', message });
  }

  /** Fires the battle-invite push to the target's subscribed devices (tiny payload). */
  private pushInvite(target: Conn, from: string, format: Format) {
    if (this.userBattle.has(target.userId!)) return; // a battle UI is already open for them
    void this.opts.push?.notify(target.userId!, {
      title: 'Battle invite',
      body: `${from} challenges you to ${format === 'doubles' ? 'Doubles' : 'Singles'}!`,
      url: '/',
    });
  }

  private async auth(conn: Conn, token: string) {
    const p = verifyToken(this.opts.secret, token);
    const user = p ? await this.opts.store.getUser(p.uid) : null;
    if (!user) {
      this.send(conn, { t: 'authError', message: 'Please log in again' });
      conn.ws.close(4001, 'bad token');
      return;
    }
    const old = this.conns.get(user.id);
    conn.userId = user.id;
    conn.username = user.username;
    this.conns.set(user.id, conn);
    this.names.set(user.id, user.username);
    if (old && old !== conn) {
      this.send(old, { t: 'error', message: 'Signed in from another window' });
      old.ws.close(4000, 'replaced');
    }
    this.send(conn, { t: 'authed', username: user.username });
    // Resume a live battle, if any.
    this.battleOf(user.id)?.reconnect(user.id);
    // A gauntlet run survives a reconnect between battles: re-push its state. A co-op run's
    // disconnect grace timer is cancelled by the participant's return.
    const run = this.gauntlets.get(user.id);
    if (run) {
      if (run.coop) this.clearCoopForfeit(run);
      this.pushGauntletState(run);
    }
    for (const c of this.mm.incoming(user.id)) {
      this.send(conn, { t: 'challengeReceived', from: this.names.get(c.from) ?? '?', format: c.format, rules: c.rules });
    }
    this.broadcastOnline();
  }

  private findOnline(username: unknown): Conn | null {
    if (typeof username !== 'string') return null;
    const lower = username.toLowerCase();
    for (const c of this.conns.values()) if (c.username?.toLowerCase() === lower) return c;
    return null;
  }

  private cancelOutgoing(userId: string) {
    const c = this.mm.cancel(userId);
    if (!c) return;
    this.readyTeams.delete(userId);
    const me = this.names.get(userId)!;
    this.sendUser(c.to, { t: 'challengeClosed', with: me, reason: 'cancelled' });
    this.sendUser(userId, { t: 'challengeClosed', with: this.names.get(c.to) ?? '?', reason: 'cancelled' });
  }

  /** Loads a saved team and validates it again (never trust stored or client data).
   *  `size` overrides the member count: team-battle room seats bring exactly 3 or 6. */
  private async loadTeam(userId: string, teamId: unknown, rules: TeamRules, size?: number): Promise<TeamSet | string> {
    if (typeof teamId !== 'string' || teamId.length > 64) return 'Pick a team first';
    const rec = await this.opts.store.getTeam(userId, teamId);
    if (!rec) return 'Team not found';
    const v = validateTeam(DEX, { name: rec.name, members: rec.members }, rules, size);
    if (!v.ok) return `That team is not valid: ${v.errors[0]}`;
    return v.team;
  }

  // ---------------------------------------------------------------- battles

  /** Removes the user's seat from their room (or closes it): broadcast to everyone either way. */
  private leaveRoom(userId: string, reason: 'cancelled' | 'offline') {
    const roomId = this.userRoom.get(userId);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    this.userRoom.delete(userId);
    if (!room) return;
    for (const side of room.sides) {
      const i = side.findIndex((s) => s.userId === userId);
      if (i >= 0) side.splice(i, 1);
    }
    room.teams.delete(userId);
    const empty = room.sides.every((s) => s.length === 0);
    this.rooms.delete(room.id);
    if (empty) return this.broadcastRooms();
    if (reason !== 'cancelled' || room.owner === userId) {
      // The owner leaving (or dropping) closes the room for everyone else.
      for (const side of room.sides) for (const s of side) this.userRoom.delete(s.userId);
      this.rooms.delete(room.id);
      for (const side of room.sides) {
        for (const s of side) this.sendUser(s.userId, { t: 'roomClosed', roomId: room.id, reason });
      }
    } else {
      this.rooms.set(room.id, room);
    }
    this.broadcastRooms();
  }

  // ---------------------------------------------------------------- co-op gauntlet entries

  /** Removes the user's seat from an OPEN co-op entry (lobby phase; a started run is not an
   *  open entry). The owner leaving (or dropping) closes it for everyone — the rooms' rule. */
  private leaveCoopEntry(userId: string, reason: 'cancelled' | 'offline') {
    const entryId = this.userCoop.get(userId);
    if (!entryId) return;
    const entry = this.coopEntries.get(entryId);
    this.userCoop.delete(userId);
    if (!entry) return;
    const i = entry.users.indexOf(userId);
    if (i >= 0) entry.users.splice(i, 1);
    entry.teams.delete(userId);
    const empty = entry.users.length === 0;
    this.coopEntries.delete(entry.id);
    if (empty) return this.broadcastCoopEntries();
    if (reason !== 'cancelled' || entry.owner === userId) {
      // The owner leaving (or dropping) closes the entry for everyone else.
      for (const u of entry.users) this.userCoop.delete(u);
      this.coopEntries.delete(entry.id);
      for (const u of entry.users) this.sendUser(u, { t: 'coopClosed', entryId: entry.id, reason });
    } else {
      this.coopEntries.set(entry.id, entry);
    }
    this.broadcastCoopEntries();
  }

  /** Starts the co-op run of a full entry (or a solo one): the two squads merge in seat-major
   *  order (the startRoomBattle interleave — member k is each seat's LEAD for the slot layout),
   *  the run object is stored under EVERY participant's key so both share one run, and the run
   *  screen is pushed to both. */
  private startCoopRun(entry: CoopEntry) {
    this.coopEntries.delete(entry.id);
    const users = entry.users;
    const solo = users.length === 1;
    const squads = users.map((u) => entry.teams.get(u)!.members);
    // Duo squads merge INTERLEAVED (seat0 m0, seat1 m0, seat0 m1, ...): the engine opens a
    // doubles battle with the first healthy members of the team, so member k must be each
    // seat's LEAD for the slot layout (seat k controls slot k) to hold (startRoomBattle's rule).
    const members = solo ? squads[0] : [0, 1, 2].flatMap((i) => squads.map((sq) => sq[i]));
    const teamName = users.map((u) => this.names.get(u)!).join(' & ');
    const run = newRun(users[0], entry.challengeId, entry.difficulty, { name: solo ? entry.teams.get(users[0])!.name : teamName, members }, randomSeed());
    run.coop = users;
    run.seats = solo
      ? [{ userId: users[0], username: this.names.get(users[0])!, slots: [0, 1] }]
      : users.map((u, k) => ({ userId: u, username: this.names.get(u)!, slots: [k], squad: [k, k + 2, k + 4] }));
    for (const u of users) {
      this.gauntlets.set(u, run);
      this.userCoop.delete(u);
      // Leaving any lobby state behind: queues and pending challenges die with the start.
      this.readyTeams.delete(u);
      for (const c of this.mm.removeUser(u)) {
        const other = c.from === u ? c.to : c.from;
        this.sendUser(other, { t: 'challengeClosed', with: this.names.get(u) ?? '?', reason: 'busy' });
      }
    }
    for (const u of users) this.sendUser(u, { t: 'coopClosed', entryId: entry.id, reason: 'started' });
    this.broadcastCoopEntries();
    this.pushGauntletState(run);
  }

  /** A co-op participant dropped between battles: pause the run — the remaining player can
   *  keep shopping — but if nobody returns within the reconnect window, the whole run is
   *  forfeited (the rooms' disconnect rule, applied to the shared run). */
  private scheduleCoopForfeit(run: GauntletRun) {
    if (!run.coop) return;
    this.clearCoopForfeit(run);
    const ms = this.opts.session?.reconnectMs ?? RECONNECT_SECONDS * 1000;
    const t = setTimeout(() => {
      this.coopGrace.delete(run);
      // Forfeit only when a participant is still away (a returning player clears this timer
      // in auth); everyone being gone counts too — nobody can act on the run anymore.
      const coop = run.coop;
      if (coop && this.gauntlets.get(run.userId) === run && coop.some((u) => !this.conns.has(u))) {
        this.endGauntlet(run.userId, 'forfeit');
      }
    }, ms);
    t.unref();
    this.coopGrace.set(run, t);
  }

  private clearCoopForfeit(run: GauntletRun) {
    const t = this.coopGrace.get(run);
    if (t) clearTimeout(t);
    this.coopGrace.delete(run);
  }

  /** Starts the battle of a full room: each solo side plays its user's 6 creatures on both
   *  slots, each duo side merges its two 3-creature squads and gives every user one slot. */
  private startRoomBattle(room: BattleRoom) {
    this.rooms.delete(room.id);
    const everyone = [...room.sides[0], ...room.sides[1]];
    for (const s of everyone) this.userRoom.delete(s.userId);
    const players = ([0, 1] as SideId[]).map((side) => {
      const seats = room.sides[side];
      const name = seats.map((s) => s.username).join(' & ');
      // Duo sides merge the two squads INTERLEAVED (seat0 m0, seat1 m0, seat0 m1, ...): the
      // engine opens a doubles battle with the first healthy members of the team, so member k
      // must be each seat's LEAD for the slot layout (seat k controls slot k) to hold.
      const squads = seats.map((s) => room.teams.get(s.userId)!.members);
      const members = this.sideCapacity(room, side) === 1 ? squads[0] : [0, 1, 2].flatMap((i) => squads.map((sq) => sq[i]));
      const team: TeamSet = { name, members };
      return { userId: seats[0].userId, username: name, team };
    }) as [SessionPlayer, SessionPlayer];
    const seats = ([0, 1] as SideId[]).map((side) => {
      const cap = this.sideCapacity(room, side);
      const users = room.sides[side];
      return cap === 1
        ? [{ userId: users[0].userId, username: users[0].username, slots: [0, 1] }]
        // Duo seats: slot order = join order; squad = the interleaved team indices of that user's creatures.
        : users.map((u, k) => ({ userId: u.userId, username: u.username, slots: [k], squad: [k, k + 2, k + 4] }));
    }) as [SessionSeat[], SessionSeat[]];
    const id = crypto.randomUUID();
    const session = new BattleSession({
      id,
      format: 'doubles',
      rules: room.rules,
      seed: randomSeed(),
      players,
      seats,
      send: (userId, msg) => this.sendUser(userId, msg),
      onLog: (rows) => this.write(this.opts.store.appendTurns(rows)),
      onEnd: (r) => this.onBattleEnd(r),
      ...this.opts.session,
    });
    this.battles.set(id, session);
    for (const s of everyone) {
      this.userBattle.set(s.userId, id);
      // Leaving any lobby state behind: queues and pending challenges die with the start.
      this.readyTeams.delete(s.userId);
      for (const c of this.mm.removeUser(s.userId)) {
        const other = c.from === s.userId ? c.to : c.from;
        this.sendUser(other, { t: 'challengeClosed', with: this.names.get(s.userId) ?? '?', reason: 'busy' });
      }
    }
    session.start();
    // A player who dropped after joining (before the room filled) starts the reconnect window.
    for (const s of everyone) if (!this.conns.has(s.userId)) session.disconnect(s.userId);
    this.broadcastOnline();
    this.broadcastRooms();
  }

  private startBattle(format: Format, a: string, b: string, rules: TeamRules) {
    const teamA = this.readyTeams.get(a);
    const teamB = this.readyTeams.get(b);
    if (!teamA || !teamB) return;
    for (const u of [a, b]) {
      this.mm.dequeue(u);
      this.readyTeams.delete(u);
      for (const c of this.mm.removeUser(u)) {
        const other = c.from === u ? c.to : c.from;
        this.sendUser(other, { t: 'challengeClosed', with: this.names.get(u) ?? '?', reason: 'busy' });
      }
    }
    const id = crypto.randomUUID();
    const session = new BattleSession({
      id,
      format,
      rules,
      seed: randomSeed(),
      players: [
        { userId: a, username: this.names.get(a)!, team: teamA },
        { userId: b, username: this.names.get(b)!, team: teamB },
      ],
      send: (userId, msg) => this.sendUser(userId, msg),
      onLog: (rows) => this.write(this.opts.store.appendTurns(rows)),
      onEnd: (r) => this.onBattleEnd(r),
      ...this.opts.session,
    });
    this.battles.set(id, session);
    this.userBattle.set(a, id);
    this.userBattle.set(b, id);
    session.start();
    // A player who dropped during matchmaking starts the reconnect window right away.
    for (const u of [a, b]) if (!this.conns.has(u)) session.disconnect(u);
    this.broadcastOnline();
  }

  /** Solo play: the player against a computer opponent with a freshly built team.
   *  `brain` (optional) swaps the heuristic bot for a real LLM ("AI challenge"); the
   *  heuristic path is byte-for-byte unchanged when it is omitted. */
  private async startBotBattle(userId: string, format: Format, team: TeamSet, level: BotLevel, rules: TeamRules, brain?: BrainId, aiLevel?: AiLevel) {
    this.mm.dequeue(userId);
    this.readyTeams.delete(userId);
    for (const c of this.mm.removeUser(userId)) {
      const other = c.from === userId ? c.to : c.from;
      this.sendUser(other, { t: 'challengeClosed', with: this.names.get(userId) ?? '?', reason: 'busy' });
    }
    const dex = dexFor(DEX, rules);
    const seed = randomSeed();
    const humanSide = (seed & 1) as 0 | 1;
    const botSide = humanSide === 0 ? 1 : 0;
    const id = crypto.randomUUID();
    let them: { userId: string; username: string; team: TeamSet };
    let botOpt: SessionBot;
    // Only battles with an AI level take part; the default paths stay as they were.
    const memory = aiLevel && this.opts.knowledge ? new BattleMemory(this.opts.knowledge, botSide) : undefined;
    if (brain) {
      // AI challenge: the brain is a real LLM; the heuristic Bot is the fallback when the
      // endpoint is down, times out, or answers illegally. Team build and seed are identical
      // to the heuristic path, but LLM choices are inherently non-reproducible — stored
      // transcripts remain a record of what happened.
      const fallbackBot = new Bot(dex, seed ^ 0x9e3779b9, level);
      const alive = await probeBrain(brain);
      const name = `${opponentName(brain, aiLevel)}${alive ? '' : ' (offline tactics)'}`;
      const llm = createLlmOpponent({
        brain, dex, side: botSide, level, aiLevel, memory, fallback: fallbackBot,
        onDecision: ({ brain: b, ms, choiceId, fallback, error }) =>
          console.log(`[llm] ${new Date().toISOString()} battle=${id} brain=${b} ms=${ms} choice=${choiceId} fallback=${fallback}${error ? ` error="${error}"` : ''}`),
      });
      // Only the Rival looks at the player's team, and only here, before the battle starts.
      const aiTeam = aiLevel === 'rival'
        ? buildCounterTeam(dex, team, seed, 'Arena AI', rules)
        : buildBotTeam(dex, seed, 'Arena AI', level, rules);
      if (aiLevel) {
        const r = matchupReport(dex, team, aiTeam);
        console.log(`[ai] ${new Date().toISOString()} battle=${id} level=${aiLevel} seed=${seed} team=${aiTeam.members.map((m) => m.species).join(',')} playerWeak=${r.weakCount}/6 sePairs=${r.superEffectivePairs}/36 playerEff=${r.playerMeanEffectiveness.toFixed(2)}`);
        if (aiLevel === 'rival') {
          for (const row of r.rows) console.log(`[ai]   ${row.species}: hit super effectively by [${row.weakTo.join(', ')}]; STAB resisted by [${row.resistedBy.join(', ')}]`);
        }
      }
      them = { userId: BOT_USER_ID, username: name, team: aiTeam };
      botOpt = {
        side: botSide,
        act: (state) => fallbackBot.choose(state, botSide), // unused while actAsync is set
        actAsync: (state) => llm.actAsync(state),
        thinkMs: 0, // the LLM is the thinking time; show the cue immediately
        onThinking: (thinking) => this.sendUser(userId, { t: 'opponentThinking', battleId: id, thinking }),
      };
    } else {
      const botTeam = buildBotTeam(dex, seed, 'Arena Bot', level, rules);
      const bot = new Bot(dex, seed ^ 0x9e3779b9, level);
      them = { userId: BOT_USER_ID, username: level === 'hard' ? `Arena Bot (Hard · ${bot.personality.name})` : 'Arena Bot', team: botTeam };
      botOpt = { side: botSide, act: (state) => bot.choose(state, botSide) };
    }
    const me = { userId, username: this.names.get(userId)!, team };
    const session = new BattleSession({
      id,
      format,
      rules,
      seed: randomSeed(),
      players: humanSide === 0 ? [me, them] : [them, me],
      bot: botOpt,
      send: (uid, msg) => this.sendUser(uid, msg),
      onLog: (rows) => this.write(this.opts.store.appendTurns(rows)),
      // The AI's memory judges each decision as soon as its turn resolves — not at the next
      // decision — so a forfeit or an ending turn can never drop the last applied lesson.
      onTurnEnd: memory ? (state) => memory.observe(state) : undefined,
      onEnd: (r) => {
        if (memory) this.write(memory.finish(session.state, r.winner, r.reason));
        this.onBattleEnd(r);
      },
      ...this.opts.session,
    });
    this.battles.set(id, session);
    this.userBattle.set(userId, id);
    session.start();
    this.broadcastOnline();
  }

  /** Offline gauntlet battle: the player's locked team (with carry-over) against a fixed
   *  challenge roster. A co-op run's battles are DOUBLES with both humans seated on one side
   *  (the rooms' two-users-one-side choice routing), force custom mechanics ON, and the final
   *  boss is played by the qwen LLM brain at the difficulty's AI level (heuristic fallback). */
  private async startGauntletBattle(run: GauntletRun) {
    const ch = getChallenge(run.challengeId)!;
    const opp = opponentOf(run);
    const seed = battleSeed(run);
    const playerSide = (seed & 1) as 0 | 1;
    const botSide: SideId = playerSide === 0 ? 1 : 0;
    // Custom mechanics are forced ON for co-op runs (the challenge's teams are built from
    // that content); every singles gauntlet stays byte-identical with NO_RULES.
    const rules: TeamRules = run.coop ? { ...NO_RULES, customMechanics: true } : NO_RULES;
    const dex = dexFor(DEX, rules);
    // Difficulty rule: the ladder's heuristic members follow hub.ts's bot mapping
    // (rookie → normal, trainer/rival → hard); the final boss is prompted at the mapped
    // AI level. Co-op only — the singles gauntlets keep each opponent's authored botLevel.
    const botLevel: BotLevel = run.coop ? COOP_BOT_LEVEL[run.difficulty] : opp.botLevel;
    const isBoss = !!run.coop && run.index === ch.opponents.length - 1;
    // The co-op player team is a healthy-first permutation of the run team so each seat's
    // own first healthy creature opens its slot even after battle-worn losses.
    const battle = run.coop ? coopBattleTeamOf(run) : null;
    const team = battle ? battle.team : run.team;
    const carry = battle ? battle.carry : run.carry;
    const sideName = run.coop ? run.coop.map((u) => this.names.get(u)!).join(' & ') : this.names.get(run.userId)!;
    const me = { userId: run.userId, username: sideName, team };
    const them = { userId: BOT_USER_ID, username: opp.name, team: opp.team };
    const id = crypto.randomUUID();
    // Claim the battle slot BEFORE the (slow) brain probe: a second start while the probe
    // runs (the other partner clicking Start too) must not double-start the battle.
    run.battleId = id;
    const memory = isBoss && this.opts.knowledge ? new BattleMemory(this.opts.knowledge, botSide) : undefined;
    let botOpt: SessionBot;
    if (isBoss) {
      // Final boss = the qwen brain, wired exactly like the AI challenge (startBotBattle):
      // redacted fair views only, choices re-validated, heuristic Bot as the per-decision
      // fallback when the endpoint is down, times out, or answers illegally. The battle
      // seed and the authored boss team stay deterministic; the LLM choices do not.
      const fallback = new Bot(dex, seed ^ 0x9e3779b9, botLevel);
      const aiLevel: AiLevel = COOP_AI_LEVEL[run.difficulty];
      const alive = await probeBrain('qwen');
      const name = `${opp.name} · ${AI_LEVEL_LABELS[aiLevel]} · ${BRAIN_LABELS.qwen}${alive ? '' : ' (offline tactics)'}`;
      them.username = name;
      const llm = createLlmOpponent({
        brain: 'qwen', dex, side: botSide, level: botLevel, aiLevel, memory, fallback,
        onDecision: ({ brain: b, ms, choiceId, fallback: fb, error }) =>
          console.log(`[llm] ${new Date().toISOString()} battle=${id} brain=${b} ms=${ms} choice=${choiceId} fallback=${fb}${error ? ` error="${error}"` : ''}`),
      });
      botOpt = {
        side: botSide,
        act: (state) => fallback.choose(state, botSide), // unused while actAsync is set
        actAsync: (state) => llm.actAsync(state),
        thinkMs: 0, // the LLM is the thinking time; show the cue immediately
        onThinking: (thinking) => {
          for (const u of run.coop ?? [run.userId]) {
            this.sendUser(u, { t: 'opponentThinking', battleId: id, thinking });
          }
        },
      };
      console.log(`[ai] ${new Date().toISOString()} gauntlet-boss battle=${id} level=${aiLevel} brain=qwen alive=${alive} seed=${seed}`);
    } else {
      const bot = new Bot(dex, seed ^ 0x5bf03635, botLevel);
      botOpt = { side: botSide, act: (state) => bot.choose(state, botSide), thinkMs: 150 };
    }
    run.battleId = id;
    if (battle) run.battlePerm = battle.perm;
    // The human side's seats carry the co-op routing (slot ownership + squads); the bot side
    // keeps one implicit seat. `mine`/`owners` on the wire only matter for the human side.
    const seats = battle
      ? (playerSide === 0
          ? [battle.seats, [{ userId: BOT_USER_ID, username: them.username }]]
          : [[{ userId: BOT_USER_ID, username: them.username }], battle.seats])
      : undefined;
    const session = new BattleSession({
      id,
      format: run.format,
      rules,
      seed,
      players: playerSide === 0 ? [me, them] : [them, me],
      initial: playerSide === 0 ? [carry, undefined] : [undefined, carry],
      items: { side: playerSide, entries: run.inventory },
      seats: seats as [SessionSeat[], SessionSeat[]] | undefined,
      bot: botOpt,
      send: (uid, msg) => this.sendUser(uid, msg),
      onLog: (rows) => this.write(this.opts.store.appendTurns(rows)),
      // The AI's memory judges each decision as soon as its turn resolves — not at the next
      // decision — so a forfeit or an ending turn can never drop the last applied lesson.
      onTurnEnd: memory ? (state) => memory.observe(state) : undefined,
      onEnd: (r) => {
        if (memory) this.write(memory.finish(session.state, r.winner, r.reason));
        this.onGauntletBattleEnd(run, session, r);
      },
      ...this.opts.session,
    });
    this.battles.set(id, session);
    for (const u of run.coop ?? [run.userId]) {
      this.userBattle.set(u, id);
      if (!this.conns.has(u)) session.disconnect(u);
    }
    session.start();
    this.broadcastOnline();
  }

  /** A gauntlet battle finished: extract the player's end state, apply the difficulty rule and
   * either advance the ladder or end the run. A loss always ends the gauntlet. Unused stocked
   * items carry over to the next battle of the run. */
  private onGauntletBattleEnd(run: GauntletRun, session: BattleSession, r: SessionResult) {
    run.battleId = null;
    run.inventory = session.remainingItems();
    const side = r.players[0].userId === run.userId ? 0 : 1;
    const won = r.winner !== null && r.winner === side;
    this.onBattleEnd(r); // gauntlet battles log as normal matches too
    if (!won) return this.endGauntlet(run.userId, 'defeat');
    run.battlesWon++;
    // The battle team was a permutation of the run team (co-op): map the extracted carry
    // back onto the run team's indices before storing it.
    const perm = run.battlePerm;
    run.battlePerm = undefined;
    run.carry = coopCarryBack(extractCarry(session.state, side), perm);
    run.index++;
    if (run.index >= getChallenge(run.challengeId)!.opponents.length) return this.endGauntlet(run.userId, 'victory');
    restoreRun(run);
    this.pushGauntletState(run); // shop phase: restock the cart, then start the next battle
  }

  /** Ends (and removes) the user's gauntlet, telling them how it ended. A victory records the
   *  completion (user + challenge + difficulty) in the store — the anti-cheat point: it is written
   *  server-side from the run's own state only, never from a client claim. A co-op run ends for
   *  BOTH participants (it is one shared run) and each of them gets the completion recorded. */
  private endGauntlet(userId: string, reason: 'victory' | 'defeat' | 'forfeit' | 'replaced') {
    const run = this.gauntlets.get(userId);
    if (!run) return;
    const users = run.coop ?? [run.userId];
    for (const [uid, r] of this.gauntlets) if (r === run) this.gauntlets.delete(uid);
    this.clearCoopForfeit(run);
    if (reason === 'victory') {
      for (const u of users) {
        this.write(this.opts.store.saveCompletion({
          userId: u, challengeId: run.challengeId, difficulty: run.difficulty, completedAt: Date.now(),
        }));
      }
    }
    // A replaced run does not announce itself: the new run's challengeState takes over.
    if (reason !== 'replaced') {
      for (const u of users) this.sendUser(u, { t: 'challengeOver', gauntlet: this.gauntletView(run), won: reason === 'victory', reason });
    }
  }

  /** Pushes the run screen state, including the between-battles shop with the run's budget. */
  private pushGauntletState(run: GauntletRun) {
    const view = this.gauntletView(run);
    for (const u of run.coop ?? [run.userId]) {
      this.sendUser(u, { t: 'challengeState', gauntlet: view });
    }
  }

  /** The run view with the co-op participant info attached (who shares the side and how the
   *  six slots split). */
  private gauntletView(run: GauntletRun): GauntletView {
    const view = viewOf(run, shopViewOf(run));
    if (run.coop) {
      view.coop = {
        users: run.coop.map((u) => this.names.get(u) ?? '?'),
        solo: run.coop.length === 1,
      };
    }
    return view;
  }

  private onBattleEnd(r: SessionResult) {
    this.battles.delete(r.battleId);
    // Room battles seat four users; clean up and record every one of them.
    const users = new Set([...r.players.map((p) => p.userId), ...(r.seats?.map((s) => s.userId) ?? [])]);
    for (const userId of users) {
      if (this.userBattle.get(userId) === r.battleId) this.userBattle.delete(userId);
      if (!this.conns.has(userId)) this.names.delete(userId);
    }
    this.write(this.opts.store.saveMatch({
      id: r.battleId,
      format: r.format,
      players: [
        { userId: r.players[0].userId, username: r.players[0].username },
        { userId: r.players[1].userId, username: r.players[1].username },
      ],
      teams: [r.players[0].team, r.players[1].team],
      seed: r.seed,
      winner: r.winner,
      reason: r.reason,
      turns: r.turns,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      ...(r.seats ? {
        participants: r.seats.map((s) => ({ userId: s.userId, username: s.username, side: s.side })),
      } : {}),
    }));
    this.broadcastOnline();
  }

  private write(p: Promise<unknown>) {
    const tracked = p.catch((err) => console.error('[store]', err)).finally(() => this.pendingWrites.delete(tracked));
    this.pendingWrites.add(tracked);
    return tracked;
  }
}
