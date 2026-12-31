import {
  applyTurn, autoChoice, NO_RULES, createBattle, DEX, forfeit as engineForfeit, getRequest, isAdmin, RECONNECT_SECONDS, TURN_SECONDS,
  validateChoice, viewFor, type BattleEvent, type BattlePayload, type BattleState, type CarrySquad, type DamageTrace, type Dex, type Format,
  type ServerMessage, type ShopInventoryEntry, type SideChoice, type SideId, type SlotChoice, type TeamRules, type TeamSet,
} from '@arena/shared';
import type { TurnLogRecord } from './store/types';

/** One traced hit in the session's admin log (the damage-detail ring buffer). */
export interface DamageTraceLogEntry {
  turn: number;
  trace: DamageTrace;
}

/** Clones an event without its trace field — the non-admin wire filter. */
function stripTrace(e: BattleEvent): BattleEvent {
  const { trace, ...rest } = e as BattleEvent & { trace?: DamageTrace };
  void trace;
  return rest as BattleEvent;
}

export interface SessionPlayer {
  userId: string;
  username: string;
  team: TeamSet;
}

export interface SessionResult {
  battleId: string;
  format: Format;
  players: [SessionPlayer, SessionPlayer];
  seed: number;
  winner: SideId | null;
  reason: string;
  turns: number;
  startedAt: number;
  endedAt: number;
}

export interface SessionBot {
  side: SideId;
  /** Returns a complete choice for the side. */
  act: (state: BattleState) => SideChoice;
  /** Optional async variant (LLM opponent): the turn simply waits for the promise.
   *  The bot side has no turn timer, so a slow brain never kills the turn; the human
   *  side's own timer keeps running and resolves with an auto choice as usual. */
  actAsync?: (state: BattleState) => Promise<SideChoice>;
  /** Fired when an async opponent starts/stops thinking (UI cue for the human player). */
  onThinking?: (thinking: boolean) => void;
  thinkMs?: number;
}

export interface SessionOptions {
  rules?: TeamRules;
  /** A computer-controlled side: it never times out or disconnects. */
  bot?: SessionBot;
  /** Gauntlet carry-over: per-side pre-battle HP/PP/status, aligned with each team's members. */
  initial?: [CarrySquad | undefined, CarrySquad | undefined];
  /** Gauntlet consumables stocked for one side: validated on choose, consumed on use. */
  items?: { side: SideId; entries: ShopInventoryEntry[] };
  id: string;
  format: Format;
  players: [SessionPlayer, SessionPlayer];
  seed: number;
  dex?: Dex;
  send: (userId: string, msg: ServerMessage) => void;
  onLog?: (rows: TurnLogRecord[]) => void;
  /** Called with the state right after each resolved turn (including replace steps and the
   *  battle-ending one) — for bookkeeping that must not depend on a side's next decision. */
  onTurnEnd?: (state: BattleState) => void;
  onEnd?: (result: SessionResult) => void;
  turnMs?: number;
  reconnectMs?: number;
  /** Minimum time a reconnecting player gets to choose. */
  resumeMinMs?: number;
}

/** One live battle. All state stays in memory; only the log goes to storage. */
export class BattleSession {
  readonly id: string;
  readonly format: Format;
  readonly players: [SessionPlayer, SessionPlayer];
  readonly seed: number;
  state!: BattleState;
  private dex: Dex;
  private pending: [SideChoice | null, SideChoice | null] = [null, null];
  private deadlines: [number | null, number | null] = [null, null];
  private remaining: [number | null, number | null] = [null, null];
  private turnTimers: [NodeJS.Timeout | null, NodeJS.Timeout | null] = [null, null];
  private reconnectTimers: [NodeJS.Timeout | null, NodeJS.Timeout | null] = [null, null];
  private reconnectDeadlines: [number | null, number | null] = [null, null];
  readonly connected: [boolean, boolean] = [true, true];
  private seq = 0;
  private startedAt = Date.now();
  private finished = false;
  private botTimer: NodeJS.Timeout | null = null;
  private turnMs: number;
  private reconnectMs: number;
  private resumeMinMs: number;
  /** Gauntlet consumables (the side + the not-yet-used stock). */
  private itemsSide: SideId | null = null;
  private itemsRemaining: ShopInventoryEntry[] = [];
  /** Admin damage-detail ring buffer: the last 50 traced hits of this battle. */
  private traceLog: DamageTraceLogEntry[] = [];
  /** Tracing runs only when an admin is in the battle: it reveals hidden information
   *  (exact stats/rolls) that must never be simulated for pure gameplay. */
  readonly traceEnabled: boolean;

  constructor(private opts: SessionOptions) {
    this.id = opts.id;
    this.format = opts.format;
    this.players = opts.players;
    this.seed = opts.seed;
    this.dex = opts.dex ?? DEX;
    this.turnMs = opts.turnMs ?? TURN_SECONDS * 1000;
    this.reconnectMs = opts.reconnectMs ?? RECONNECT_SECONDS * 1000;
    this.resumeMinMs = opts.resumeMinMs ?? 15_000;
    if (opts.items) {
      this.itemsSide = opts.items.side;
      this.itemsRemaining = opts.items.entries.map((e) => ({ ...e }));
    }
    this.traceEnabled = isAdmin(opts.players[0].username) || isAdmin(opts.players[1].username);
  }

  get ended() {
    return this.finished;
  }

  sideOf(userId: string): SideId | null {
    if (this.players[0].userId === userId) return 0;
    if (this.players[1].userId === userId) return 1;
    return null;
  }

  start() {
    this.startedAt = Date.now();
    const { state, events } = createBattle(
      this.dex, this.format, [this.players[0].team, this.players[1].team],
      [this.players[0].username, this.players[1].username], this.seed, this.opts.initial,
      // The custom-mechanics gate: the battle's parsed rules, read once here at creation.
      this.opts.rules?.customMechanics === true,
    );
    this.state = state;
    this.log('start', [null, null], events);
    this.beginDecision();
    for (const side of [0, 1] as SideId[]) this.sendTo(side, 'battle', events);
  }

  // ------------------------------------------------------------------ input

  choose(userId: string, turn: unknown, choice: unknown): string | null {
    const side = this.sideOf(userId);
    if (side === null) return 'You are not in this battle';
    if (this.finished) return 'The battle is over';
    if (turn !== this.state.turn) return 'That turn is already over';
    const req = getRequest(this.state, this.dex, side);
    if (req.wait) return 'Nothing to choose right now';
    if (this.pending[side]) return 'You already chose';
    // Item uses must be backed by the side's stocked inventory (the engine is inventory-agnostic);
    // this check comes first so the meaningful "nothing stocked" error wins over state details.
    if (Array.isArray(choice) && choice.some((c) => (c as SlotChoice)?.type === 'item')) {
      if (side !== this.itemsSide) return 'You have no items to use';
      for (const c of choice as SlotChoice[]) {
        if (c.type !== 'item') continue;
        if (!this.itemsRemaining.some((e) => e.item === c.item)) return `You have no ${c.item} left`;
      }
    }
    const err = validateChoice(this.state, this.dex, side, choice);
    if (err) return err;
    this.pending[side] = structuredClone(choice as SideChoice);
    this.clearTurnTimer(side);
    this.deadlines[side] = null;
    if (!this.maybeResolve()) this.sendTo(side, 'battleUpdate', []);
    return null;
  }

  forfeit(userId: string) {
    const side = this.sideOf(userId);
    if (side === null || this.finished) return;
    const r = engineForfeit(this.state, side);
    this.state = r.state;
    this.log('forfeit', [null, null], r.events);
    for (const s of [0, 1] as SideId[]) this.sendTo(s, 'battleUpdate', r.events);
    this.finish();
  }

  /** The stocked items left after this battle (the hub writes them back into the run). */
  remainingItems(): ShopInventoryEntry[] {
    return this.itemsRemaining.map((e) => ({ ...e }));
  }

  disconnect(userId: string) {
    const side = this.sideOf(userId);
    if (side === null || this.finished || !this.connected[side]) return;
    this.connected[side] = false;
    // Pause this player's turn timer while they are away.
    if (this.deadlines[side] !== null) {
      this.remaining[side] = Math.max(0, this.deadlines[side]! - Date.now());
      this.clearTurnTimer(side);
      this.deadlines[side] = null;
    }
    this.reconnectDeadlines[side] = Date.now() + this.reconnectMs;
    this.reconnectTimers[side] = setTimeout(() => {
      this.reconnectTimers[side] = null;
      if (!this.connected[side]) this.forfeit(userId);
    }, this.reconnectMs);
    this.notifyOpponentStatus(side);
  }

  reconnect(userId: string) {
    const side = this.sideOf(userId);
    if (side === null || this.finished) return;
    if (this.reconnectTimers[side]) clearTimeout(this.reconnectTimers[side]!);
    this.reconnectTimers[side] = null;
    this.reconnectDeadlines[side] = null;
    const wasAway = !this.connected[side];
    this.connected[side] = true;
    if (wasAway && this.remaining[side] !== null) {
      this.startTurnTimer(side, Math.max(this.remaining[side]!, this.resumeMinMs));
      this.remaining[side] = null;
    }
    this.sendTo(side, 'battle', [], true);
    if (wasAway) this.notifyOpponentStatus(side);
  }

  // ------------------------------------------------------------------ flow

  private beginDecision() {
    this.pending = [null, null];
    for (const side of [0, 1] as SideId[]) {
      this.clearTurnTimer(side);
      this.deadlines[side] = null;
      this.remaining[side] = null;
      if (this.state.phase === 'ended') continue;
      const req = getRequest(this.state, this.dex, side);
      if (req.wait) {
        this.pending[side] = autoChoice(this.state, this.dex, side);
        continue;
      }
      if (this.opts.bot?.side === side) {
        this.scheduleBot(side);
        continue;
      }
      if (this.connected[side]) this.startTurnTimer(side, this.turnMs);
      else this.remaining[side] = this.turnMs;
    }
    // If neither side has anything to choose (both creatures rampaging, for example), the turn
    // resolves immediately instead of waiting for input that will never come.
    if (!this.finished && this.pending[0] && this.pending[1]) this.maybeResolve();
  }

  private scheduleBot(side: SideId) {
    if (this.botTimer) clearTimeout(this.botTimer);
    const bot = this.opts.bot!;
    const think = bot.thinkMs ?? 700 + Math.random() * 900;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.finished || this.pending[side]) return;
      // Async brain (LLM): await the decision. Guarded against forfeits / stale turns.
      if (bot.actAsync) {
        const turn = this.state.turn;
        bot.onThinking?.(true); // cue up before the (slow) brain starts
        bot.actAsync(this.state).then((choice) => {
          if (this.finished || this.pending[side] || this.state.turn !== turn) return;
          bot.onThinking?.(false); // cue clears before the turn resolves
          if (validateChoice(this.state, this.dex, side, choice)) choice = autoChoice(this.state, this.dex, side);
          this.pending[side] = choice;
          this.maybeResolve();
        }).catch(() => {
          if (this.finished || this.pending[side] || this.state.turn !== turn) return;
          bot.onThinking?.(false);
          this.pending[side] = autoChoice(this.state, this.dex, side);
          this.maybeResolve();
        });
        return;
      }
      let choice = bot.act(this.state);
      if (validateChoice(this.state, this.dex, side, choice)) choice = autoChoice(this.state, this.dex, side);
      this.pending[side] = choice;
      this.maybeResolve();
    }, think);
  }

  private startTurnTimer(side: SideId, ms: number) {
    this.clearTurnTimer(side);
    this.deadlines[side] = Date.now() + ms;
    this.turnTimers[side] = setTimeout(() => this.onTimeout(side), ms);
  }

  private clearTurnTimer(side: SideId) {
    if (this.turnTimers[side]) clearTimeout(this.turnTimers[side]!);
    this.turnTimers[side] = null;
  }

  private onTimeout(side: SideId) {
    this.turnTimers[side] = null;
    if (this.finished || this.pending[side]) return;
    // Time is up: the server picks a legal default for this player.
    this.pending[side] = autoChoice(this.state, this.dex, side);
    this.deadlines[side] = null;
    this.maybeResolve();
  }

  /** Resolves the turn once both sides have chosen. Returns true if it resolved. */
  private maybeResolve(): boolean {
    if (this.finished || !this.pending[0] || !this.pending[1]) return false;
    const choices = this.pending as [SideChoice, SideChoice];
    const phase = this.state.phase as 'choose' | 'replace';
    const turn = this.state.turn;
    const r = applyTurn(this.state, this.dex, choices, this.traceEnabled ? { traceDamage: true } : {});
    this.state = r.state;
    // The turn's outcome is now known — notify before anything else (an ending battle never
    // resolves again, so this is the last chance to book-keep against the applied choices).
    this.opts.onTurnEnd?.(this.state);
    // Admin log: capture the turn's traces BEFORE any per-player filtering below.
    if (this.traceEnabled) {
      for (const e of r.events) {
        if (e.t === 'damage' && e.trace) {
          this.traceLog.push({ turn, trace: e.trace });
          if (this.traceLog.length > 50) this.traceLog.shift();
        }
      }
    }
    this.log(phase, choices, r.events, turn);
    // Consume every stocked item that was actually used this turn (the engine resolved them).
    const used = [...choices[0], ...choices[1]].filter((c) => c.type === 'item');
    for (const c of used) {
      const idx = this.itemsRemaining.findIndex((e) => e.item === (c as Extract<SlotChoice, { type: 'item' }>).item);
      if (idx >= 0) this.itemsRemaining.splice(idx, 1);
    }
    if (this.state.phase === 'ended') {
      for (const s of [0, 1] as SideId[]) this.sendTo(s, 'battleUpdate', r.events);
      this.finish();
      return true;
    }
    this.beginDecision();
    for (const s of [0, 1] as SideId[]) this.sendTo(s, 'battleUpdate', r.events);
    return true;
  }

  private finish() {
    if (this.finished) return;
    this.finished = true;
    if (this.botTimer) clearTimeout(this.botTimer);
    for (const side of [0, 1] as SideId[]) {
      this.clearTurnTimer(side);
      if (this.reconnectTimers[side]) clearTimeout(this.reconnectTimers[side]!);
      this.reconnectTimers[side] = null;
      this.deadlines[side] = null;
    }
    for (const side of [0, 1] as SideId[]) {
      this.opts.send(this.players[side].userId, {
        t: 'battleEnd', battleId: this.id, winner: this.state.winner, reason: this.state.endReason ?? 'faint', you: side,
      });
    }
    this.opts.onEnd?.({
      battleId: this.id, format: this.format, players: this.players, seed: this.seed, winner: this.state.winner,
      reason: this.state.endReason ?? 'faint', turns: this.state.turn, startedAt: this.startedAt, endedAt: Date.now(),
    });
  }

  // ------------------------------------------------------------------ output

  /** The admin damage-detail log (last ~50 traced hits). Admin surface: served through the
   *  auth-gated `GET /api/admin/damage/:battleId` endpoint only. */
  damageTraces(): DamageTraceLogEntry[] {
    return this.traceLog.map((t) => ({ turn: t.turn, trace: t.trace }));
  }

  /** Per-player event filter: the shared trace rides on damage events but is hidden
   *  information — it reaches the wire ONLY for admin recipients (shared/src/admin.ts). */
  private eventsFor(side: SideId, events: BattleEvent[]): BattleEvent[] {
    const out = events.filter((e) => e.t !== 'info' || e.side === undefined || e.side === side);
    if (isAdmin(this.players[side].username)) return out;
    return out.map((e) => ('trace' in e ? stripTrace(e) : e));
  }

  payload(side: SideId, events: BattleEvent[]): BattlePayload {
    const foe = side === 0 ? 1 : 0;
    return {
      battleId: this.id,
      format: this.format,
      rules: this.opts.rules ?? NO_RULES,
      you: side,
      names: [this.players[0].username, this.players[1].username],
      view: viewFor(this.state, side),
      request: getRequest(this.state, this.dex, side),
      // Side-scoped info events (custom-mechanics start announcements) only reach their own
      // side: the opponent must not learn the holder's unrevealed item through the log.
      events: this.eventsFor(side, events),
      deadline: this.deadlines[side] ?? (this.remaining[side] !== null ? Date.now() + this.remaining[side]! : null),
      chosen: !!this.pending[side] && !getRequest(this.state, this.dex, side).wait,
      items: side === this.itemsSide ? this.itemsRemaining.map((e) => ({ ...e })) : undefined,
      opponentConnected: this.connected[foe],
      opponentReconnectDeadline: this.reconnectDeadlines[foe],
    };
  }

  private sendTo(side: SideId, t: 'battle' | 'battleUpdate', events: BattleEvent[], resumed = false) {
    const p = this.payload(side, events);
    const msg: ServerMessage = t === 'battle' ? { t, resumed, ...p } : { t, ...p };
    this.opts.send(this.players[side].userId, msg);
  }

  private notifyOpponentStatus(side: SideId) {
    const foe = side === 0 ? 1 : 0;
    this.opts.send(this.players[foe].userId, {
      t: 'opponentStatus', battleId: this.id, connected: this.connected[side], reconnectDeadline: this.reconnectDeadlines[side],
    });
  }

  private log(phase: TurnLogRecord['phase'], choices: [SideChoice | null, SideChoice | null], events: BattleEvent[], turn = this.state.turn) {
    this.opts.onLog?.([{ matchId: this.id, seq: this.seq++, turn, phase, choices, events, at: Date.now() }]);
  }
}
