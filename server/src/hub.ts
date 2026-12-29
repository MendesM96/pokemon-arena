import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  Bot, buildBotTeam, DEX, NO_RULES, extractCarry, getChallenge, isAiLevel, isGauntletDifficulty, parseRules, randomSeed, validateTeam,
  type AiLevel, type BotLevel, type ClientMessage, type Format, type OnlineUser, type ServerMessage, type TeamRules, type TeamSet,
} from '@arena/shared';
import { verifyToken } from './auth';
import { Matchmaker } from './matchmaking';
import { BattleSession, type SessionBot, type SessionOptions, type SessionResult } from './session';
import { createLlmOpponent, opponentName, probeBrain, type BrainId } from './llm';
import { buildCounterTeam, matchupReport } from './counterpick';
import { BattleMemory, type KnowledgeBase } from './knowledge';
import {
  battleSeed, isChallengeId, newRun, opponentOf, restoreRun, shopViewOf, viewOf,
  type GauntletRun,
} from './gauntlet';
import { tryPurchase, type PurchaseRequest } from './shop';
import { EARN_GAUNTLET_BATTLE, EARN_GAUNTLET_RUN, EARN_ONLINE_MATCH } from './economy';
import type { Store } from './store/types';

interface Conn {
  ws: WebSocket;
  userId: string | null;
  username: string | null;
  alive: boolean;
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
  private gauntlets = new Map<string, GauntletRun>(); // userId -> in-progress gauntlet run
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
    // session's own disconnect-forfeit flow finishes the run instead.
    if (!this.gauntlets.get(userId)?.battleId) this.endGauntlet(userId, 'forfeit');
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
        if (!isGauntletDifficulty(msg.difficulty)) return this.err(conn, 'Unknown difficulty');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        const team = await this.loadTeam(userId, msg.teamId, NO_RULES);
        if (typeof team === 'string') return this.err(conn, team);
        // One active gauntlet per user: starting a new one cancels the old one.
        this.endGauntlet(userId, 'replaced');
        const run = newRun(userId, msg.challengeId, msg.difficulty, team, randomSeed());
        this.gauntlets.set(userId, run);
        void this.pushGauntletState(run);
        return;
      }
      case 'challengeNext': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        if (this.userBattle.has(userId)) return this.err(conn, 'You are already in a battle');
        if (run.battleId) return this.err(conn, 'A gauntlet battle is already running');
        this.startGauntletBattle(run);
        return;
      }
      case 'challengeBuy': {
        const run = this.gauntlets.get(userId);
        if (!run) return this.err(conn, 'You have no gauntlet running');
        if (run.battleId) return this.err(conn, 'A gauntlet battle is already running');
        const wallet = await this.opts.store.getWallet(userId);
        // The purchase is validated in full before anything mutates; the wallet debit is the
        // only persistence, and if it loses a race (two windows) nothing was applied.
        const out = tryPurchase(DEX, run.team, run.carry, {
          difficulty: run.difficulty, shopSpent: run.shopSpent, wallet,
        }, msg as PurchaseRequest);
        if (out.error || !out.carry) return this.err(conn, out.error ?? 'Cannot buy that');
        const next = await this.opts.store.spendWallet(userId, out.price!);
        if (next === null) return this.err(conn, 'Not enough money in the wallet');
        run.carry = out.carry;
        run.shopSpent += out.price!;
        await this.pushGauntletState(run);
        return;
      }
      default:
        return this.err(conn, 'Unknown message');
    }
  }

  private err(conn: Conn, message: string) {
    this.send(conn, { t: 'error', message });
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
    // A gauntlet run survives a reconnect between battles: re-push its state.
    const run = this.gauntlets.get(user.id);
    if (run) void this.pushGauntletState(run);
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

  /** Loads a saved team and validates it again (never trust stored or client data). */
  private async loadTeam(userId: string, teamId: unknown, rules: TeamRules): Promise<TeamSet | string> {
    if (typeof teamId !== 'string' || teamId.length > 64) return 'Pick a team first';
    const rec = await this.opts.store.getTeam(userId, teamId);
    if (!rec) return 'Team not found';
    const v = validateTeam(DEX, { name: rec.name, members: rec.members }, rules);
    if (!v.ok) return `That team is not valid: ${v.errors[0]}`;
    return v.team;
  }

  // ---------------------------------------------------------------- battles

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
      const fallbackBot = new Bot(DEX, seed ^ 0x9e3779b9, level);
      const alive = await probeBrain(brain);
      const name = `${opponentName(brain, aiLevel)}${alive ? '' : ' (offline tactics)'}`;
      const llm = createLlmOpponent({
        brain, dex: DEX, side: botSide, level, aiLevel, memory, fallback: fallbackBot,
        onDecision: ({ brain: b, ms, choiceId, fallback, error }) =>
          console.log(`[llm] ${new Date().toISOString()} battle=${id} brain=${b} ms=${ms} choice=${choiceId} fallback=${fallback}${error ? ` error="${error}"` : ''}`),
      });
      // Only the Rival looks at the player's team, and only here, before the battle starts.
      const aiTeam = aiLevel === 'rival'
        ? buildCounterTeam(DEX, team, seed, 'Arena AI', rules)
        : buildBotTeam(DEX, seed, 'Arena AI', level, rules);
      if (aiLevel) {
        const r = matchupReport(DEX, team, aiTeam);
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
      const botTeam = buildBotTeam(DEX, seed, 'Arena Bot', level, rules);
      const bot = new Bot(DEX, seed ^ 0x9e3779b9, level);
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

  /** Offline gauntlet battle: the player's locked team (with carry-over) against a fixed challenge roster. */
  private startGauntletBattle(run: GauntletRun) {
    const opp = opponentOf(run);
    const seed = battleSeed(run);
    const playerSide = (seed & 1) as 0 | 1;
    const me = { userId: run.userId, username: this.names.get(run.userId)!, team: run.team };
    const them = { userId: BOT_USER_ID, username: opp.name, team: opp.team };
    const bot = new Bot(DEX, seed ^ 0x5bf03635, opp.botLevel);
    const id = crypto.randomUUID();
    run.battleId = id;
    const session = new BattleSession({
      id,
      format: run.format,
      rules: NO_RULES,
      seed,
      players: playerSide === 0 ? [me, them] : [them, me],
      initial: playerSide === 0 ? [run.carry, undefined] : [undefined, run.carry],
      bot: { side: playerSide === 0 ? 1 : 0, act: (state) => bot.choose(state, playerSide === 0 ? 1 : 0), thinkMs: 150 },
      send: (uid, msg) => this.sendUser(uid, msg),
      onLog: (rows) => this.write(this.opts.store.appendTurns(rows)),
      onEnd: (r) => this.onGauntletBattleEnd(run, session, r),
      ...this.opts.session,
    });
    this.battles.set(id, session);
    this.userBattle.set(run.userId, id);
    session.start();
    if (!this.conns.has(run.userId)) session.disconnect(run.userId);
    this.broadcastOnline();
  }

  /** A gauntlet battle finished: extract the player's end state, apply the difficulty rule and
   * either advance the ladder or end the run. A loss always ends the gauntlet. */
  private async onGauntletBattleEnd(run: GauntletRun, session: BattleSession, r: SessionResult) {
    run.battleId = null;
    const side = r.players[0].userId === run.userId ? 0 : 1;
    const won = r.winner !== null && r.winner === side;
    this.onBattleEnd(r, true); // gauntlet battles log as normal matches too
    if (!won) return this.endGauntlet(run.userId, 'defeat');
    run.battlesWon++;
    await this.award(run.userId, EARN_GAUNTLET_BATTLE);
    run.carry = extractCarry(session.state, side);
    run.index++;
    if (run.index >= getChallenge(run.challengeId)!.opponents.length) return this.endGauntlet(run.userId, 'victory');
    restoreRun(run);
    await this.pushGauntletState(run); // shop phase: buy for the carried state, then start the next battle
  }

  /** Ends (and removes) the user's gauntlet, telling them how it ended. */
  private async endGauntlet(userId: string, reason: 'victory' | 'defeat' | 'forfeit' | 'replaced') {
    const run = this.gauntlets.get(userId);
    if (!run) return;
    this.gauntlets.delete(userId);
    // Completing a run pays the completion bonus on top of the per-battle wins.
    if (reason === 'victory') await this.award(userId, EARN_GAUNTLET_RUN);
    // A replaced run does not announce itself: the new run's challengeState takes over.
    if (reason !== 'replaced') this.sendUser(userId, { t: 'challengeOver', gauntlet: viewOf(run), won: reason === 'victory', reason });
  }

  /** Pushes the run screen state, including the between-battles shop with the live wallet. */
  private async pushGauntletState(run: GauntletRun) {
    const wallet = await this.opts.store.getWallet(run.userId);
    this.sendUser(run.userId, { t: 'challengeState', gauntlet: viewOf(run, shopViewOf(run, wallet)) });
  }

  /** Pays coins into the user's wallet (tracked, awaited where ordering matters). */
  private async award(userId: string, amount: number) {
    if (amount <= 0) return;
    await this.write(this.opts.store.addWallet(userId, amount));
  }

  private onBattleEnd(r: SessionResult, gauntlet = false) {
    this.battles.delete(r.battleId);
    for (const p of r.players) {
      if (this.userBattle.get(p.userId) === r.battleId) this.userBattle.delete(p.userId);
      if (!this.conns.has(p.userId)) this.names.delete(p.userId);
    }
    // Online-match payout: the human winner earns $250 (draws and losses pay nothing).
    // Bot matches and gauntlet battles are excluded — gauntlet wins pay their own rate.
    if (!gauntlet && r.winner !== null && !r.players.some((p) => p.userId === BOT_USER_ID)) {
      void this.award(r.players[r.winner].userId, EARN_ONLINE_MATCH);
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
    }));
    this.broadcastOnline();
  }

  private write(p: Promise<unknown>) {
    const tracked = p.catch((err) => console.error('[store]', err)).finally(() => this.pendingWrites.delete(tracked));
    this.pendingWrites.add(tracked);
    return tracked;
  }
}
