import {
  applyTurn, autoChoice, NO_RULES, createBattle, DEX, dexFor, forfeit as engineForfeit, getRequest, isAdmin, RECONNECT_SECONDS, TURN_SECONDS,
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

/**
 * One user's seat inside a side. Team-battle rooms seat TWO users on a side: each brings
 * 3 creatures and owns one active slot. A plain battle has one implicit seat per side that
 * owns every slot, so the legacy paths never see a difference.
 * `slots` lists the active slots this user picks for (undefined = all of them).
 * `squad` lists the TEAM INDICES of this seat's own creatures within the side team (a duo
 * side merges both squads interleaved so the engine's first-N-healthy lead pick puts each
 * seat's lead in its own slot). Switching may only pull from it — the partner's reserves
 * are otherwise legal engine switch targets.
 */
export interface SessionSeat {
  userId: string;
  username: string;
  slots?: number[];
  squad?: number[];
}

export interface SessionResult {
  battleId: string;
  format: Format;
  players: [SessionPlayer, SessionPlayer];
  /** Present only for room battles: every seated user with the side they fought on. */
  seats?: (SessionSeat & { side: SideId })[];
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
  /** Team-battle rooms: two users per side (see SessionSeat). Omitted = one seat per side. */
  seats?: [SessionSeat[], SessionSeat[]];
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
  readonly seats: [SessionSeat[], SessionSeat[]];
  readonly seed: number;
  state!: BattleState;
  private dex: Dex;
  /** Per slot picks of the current decision, filled per user (a slot's owner writes it). */
  private pendingSlots: [Map<number, SlotChoice>, Map<number, SlotChoice>] = [new Map(), new Map()];
  /** Users who completed a submission for the current decision (per-user `chosen` flag). */
  private submitted = new Set<string>();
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
    this.dex = dexFor(opts.dex ?? DEX, opts.rules);
    this.turnMs = opts.turnMs ?? TURN_SECONDS * 1000;
    this.reconnectMs = opts.reconnectMs ?? RECONNECT_SECONDS * 1000;
    this.resumeMinMs = opts.resumeMinMs ?? 15_000;
    if (opts.items) {
      this.itemsSide = opts.items.side;
      this.itemsRemaining = opts.items.entries.map((e) => ({ ...e }));
    }
    this.seats = opts.seats ?? [[{ userId: opts.players[0].userId, username: opts.players[0].username }], [{ userId: opts.players[1].userId, username: opts.players[1].username }]];
    // Admin tracing runs only when an admin SEAT is in the battle: it reveals hidden
    // information (exact stats/rolls) that must never be simulated for pure gameplay.
    this.traceEnabled = isAdmin(opts.players[0].username) || isAdmin(opts.players[1].username)
      || this.seats.some((side) => side.some((s) => isAdmin(s.username)));
  }

  get ended() {
    return this.finished;
  }

  sideOf(userId: string): SideId | null {
    for (const side of [0, 1] as SideId[]) if (this.seats[side].some((s) => s.userId === userId)) return side;
    return null;
  }

  /** The user's seat (which slots of the side they pick for), or null when not seated. */
  seatOf(userId: string): { side: SideId; seat: SessionSeat } | null {
    for (const side of [0, 1] as SideId[]) {
      const seat = this.seats[side].find((s) => s.userId === userId);
      if (seat) return { side, seat };
    }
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
    for (const side of [0, 1] as SideId[]) this.sendSide(side, 'battle', events);
    this.maybeResolve();
  }

  // ------------------------------------------------------------------ input

  choose(userId: string, turn: unknown, choice: unknown): string | null {
    const seated = this.seatOf(userId);
    if (!seated) return 'You are not in this battle';
    const { side, seat } = seated;
    if (this.finished) return 'The battle is over';
    if (turn !== this.state.turn) return 'That turn is already over';
    const req = getRequest(this.state, this.dex, side);
    if (req.wait) return 'Nothing to choose right now';
    if (this.submitted.has(userId)) return 'You already chose';
    if (!Array.isArray(choice)) return 'Choice must be an array';
    if (choice.length !== req.slots.length) return `Expected ${req.slots.length} slot choices`;
    // Slot ownership (server-side, cannot be bypassed by the client): a user may only pick
    // for the slots their seat owns; every other entry of the side array must be a pass.
    // Switching is squad-scoped: a duo seat can only bring in its own half of the side team.
    const mine = new Set(seat.slots ?? req.slots.map((_, i) => i));
    for (let i = 0; i < req.slots.length; i++) {
      const c = choice[i] as SlotChoice | undefined;
      if (!c || typeof c !== 'object' || typeof c.type !== 'string') return `Slot ${i}: invalid choice`;
      if (!mine.has(i) && c.type !== 'pass') return `Slot ${i}: your partner controls that slot`;
      if (mine.has(i) && c.type === 'switch' && seat.squad && !seat.squad.includes(c.to)) {
        return `Slot ${i}: that creature is on your partner's squad`;
      }
    }
    // Item uses must be backed by the side's stocked inventory (the engine is inventory-agnostic);
    // this check comes first so the meaningful "nothing stocked" error wins over state details.
    const own = (choice as SlotChoice[]).filter((c, i) => mine.has(i) && c.type === 'item') as Extract<SlotChoice, { type: 'item' }>[];
    if (own.length) {
      if (side !== this.itemsSide) return 'You have no items to use';
      for (const c of own) {
        if (!this.itemsRemaining.some((e) => e.item === c.item)) return `You have no ${c.item} left`;
      }
    }
    // Early engine feedback for this user's own picks: probe with the partner's still-missing
    // slots filled by legal defaults. Cross-seat conflicts (both seats switching to the same
    // creature) are re-checked on the merged choice at resolve time.
    const mineChoices = choice as SlotChoice[];
    const filled = this.exhaustedSlots(side, req);
    const open = (i: number) => !mine.has(i) || filled.has(i);
    if (mine.size === req.slots.length && !filled.size) {
      const err = validateChoice(this.state, this.dex, side, mineChoices);
      if (err) return err;
    } else {
      // Probe with defaults for the partner's slots; where a default would duplicate a switch
      // target this user already claimed, shift it to the next free reserve so a valid
      // submission is not rejected by a phantom conflict.
      const auto = autoChoice(this.state, this.dex, side);
      const claimed = new Set<number>(mineChoices.flatMap((c) => (c.type === 'switch' ? [c.to] : [])));
      let skipped = false;
      const probe = req.slots.map((_, i) => (open(i) ? structuredClone(auto[i]) : mineChoices[i]));
      for (let i = 0; i < probe.length; i++) {
        if (!open(i)) continue;
        const c = probe[i];
        if (c.type !== 'switch' || !claimed.has(c.to)) continue;
        const alt = req.switchTargets.find((t) => !claimed.has(t));
        if (alt === undefined) { skipped = true; break; } // no reserves left: skip the probe entirely
        claimed.add(alt);
        probe[i] = { type: 'switch', to: alt };
      }
      if (!skipped) {
        const err = validateChoice(this.state, this.dex, side, probe);
        if (err) return err;
      }
    }
    for (let i = 0; i < req.slots.length; i++) {
      if (open(i)) continue;
      const c = structuredClone((choice as SlotChoice[])[i]);
      if (req.slots[i].needed) this.pendingSlots[side].set(i, c);
    }
    this.submitted.add(userId);
    // The side's turn timer keeps running until BOTH seats of the side have picked (a partner
    // must not buy extra time by submitting early); onTimeout only fills still-missing slots.
    if (!this.maybeResolve()) this.sendTo(userId, 'battleUpdate', []);
    return null;
  }

  forfeit(userId: string) {
    const side = this.sideOf(userId);
    if (side === null || this.finished) return;
    // A forfeit (or an expired reconnect window) ends the whole SIDE — in a room battle the
    // departing user takes their partner's side down with them (documented rule).
    const r = engineForfeit(this.state, side);
    this.state = r.state;
    this.log('forfeit', [null, null], r.events);
    this.broadcastUpdate(r.events);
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
    this.sendSide(side, 'battle', [], true);
    if (wasAway) this.notifyOpponentStatus(side);
  }

  // ------------------------------------------------------------------ flow

  private beginDecision() {
    this.pendingSlots = [new Map(), new Map()];
    this.submitted.clear();
    for (const side of [0, 1] as SideId[]) {
      this.clearTurnTimer(side);
      this.deadlines[side] = null;
      this.remaining[side] = null;
      if (this.state.phase === 'ended') continue;
      const req = getRequest(this.state, this.dex, side);
      if (req.wait) {
        // Nothing to choose on this side: every slot gets its auto default right away.
        const auto = autoChoice(this.state, this.dex, side);
        req.slots.forEach((slot, i) => {
          if (slot.needed) this.pendingSlots[side].set(i, auto[i]);
        });
        continue;
      }
      if (this.sideReady(side)) continue; // only slots the server fills itself
      if (this.opts.bot?.side === side) {
        this.scheduleBot(side);
        continue;
      }
      if (this.connected[side]) this.startTurnTimer(side, this.turnMs);
      else this.remaining[side] = this.turnMs;
    }
  }

  /** True when every slot that needs a human (or bot) choice on this side already has one. */
  private sideReady(side: SideId): boolean {
    const req = getRequest(this.state, this.dex, side);
    const filled = this.exhaustedSlots(side, req);
    return req.slots.every((slot, i) => !slot.needed || filled.has(i) || this.pendingSlots[side].has(i));
  }

  /** The seat that picks for an active slot. */
  private seatFor(side: SideId, slot: number): SessionSeat | undefined {
    return this.seats[side].find((s) => !s.slots || s.slots.includes(slot));
  }

  /** Forced switches nobody can answer: the slot's seat has no healthy creature of its own
   *  left, but the side (the partner) does. The server fills these itself — the seat keeps
   *  playing the slot with the partner's reserve. */
  private exhaustedSlots(side: SideId, req = this.sideRequest(side)): Set<number> {
    return new Set(req.slots.flatMap((slot, i) => {
      const squad = slot.forceSwitch ? this.seatFor(side, i)?.squad : undefined;
      return squad && !req.switchTargets.some((t) => squad.includes(t)) ? [i] : [];
    }));
  }

  private scheduleBot(side: SideId) {
    if (this.botTimer) clearTimeout(this.botTimer);
    const bot = this.opts.bot!;
    const think = bot.thinkMs ?? 700 + Math.random() * 900;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.finished || this.sideReady(side)) return;
      // Async brain (LLM): await the decision. Guarded against forfeits / stale turns.
      if (bot.actAsync) {
        const turn = this.state.turn;
        bot.onThinking?.(true); // cue up before the (slow) brain starts
        bot.actAsync(this.state).then((choice) => {
          if (this.finished || this.sideReady(side) || this.state.turn !== turn) return;
          bot.onThinking?.(false); // cue clears before the turn resolves
          if (validateChoice(this.state, this.dex, side, choice)) choice = autoChoice(this.state, this.dex, side);
          this.storeSideChoice(side, choice);
          this.maybeResolve();
        }).catch(() => {
          if (this.finished || this.sideReady(side) || this.state.turn !== turn) return;
          bot.onThinking?.(false);
          this.storeSideChoice(side, autoChoice(this.state, this.dex, side));
          this.maybeResolve();
        });
        return;
      }
      let choice = bot.act(this.state);
      if (validateChoice(this.state, this.dex, side, choice)) choice = autoChoice(this.state, this.dex, side);
      this.storeSideChoice(side, choice);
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
    if (this.finished || this.sideReady(side)) return;
    // Time is up: the server picks a legal default for every slot still missing a pick
    // (a whole solo seat, or just the seats of a room side that did not answer in time).
    this.storeSideChoice(side, autoChoice(this.state, this.dex, side), true);
    this.deadlines[side] = null;
    this.maybeResolve();
  }

  /** Stores a whole side's choice per slot. `fill` keeps entries that seats already picked.
   *  Auto-fills are squad-constrained per seat: a duo seat's switch defaults stay in its own half. */
  private storeSideChoice(side: SideId, choice: SideChoice, fill = false) {
    const req = this.sideRequest(side);
    const filled = this.exhaustedSlots(side, req);
    req.slots.forEach((slot, i) => {
      if (!slot.needed || filled.has(i)) return;
      if (fill && this.pendingSlots[side].has(i)) return;
      const seat = this.seatFor(side, i);
      let c = choice[i];
      if (seat?.squad && c.type === 'switch' && !seat.squad.includes(c.to)) {
        const used = this.usedSwitchTargets(side, i);
        const own = new Set(seat.squad);
        const inSquad = req.switchTargets.filter((t) => own.has(t) && !used.includes(t));
        if (inSquad.length) c = { type: 'switch', to: inSquad[0] };
      }
      this.pendingSlots[side].set(i, c);
    });
  }

  /** Switch targets already claimed by stored picks of the same side (excluding `skip`). */
  private usedSwitchTargets(side: SideId, skip: number): number[] {
    return [...this.pendingSlots[side].entries()]
      .filter(([slot, c]) => slot !== skip && c.type === 'switch')
      .map(([slot, c]) => (c as Extract<SlotChoice, { type: 'switch' }>).to);
  }

  /** The side's merged choice for the current decision: each slot's own pick, auto defaults elsewhere. */
  private mergedChoice(side: SideId): SideChoice {
    const merged = autoChoice(this.state, this.dex, side);
    for (const [slot, choice] of this.pendingSlots[side]) merged[slot] = choice;
    // Server-filled slots take a reserve the partner did not claim.
    const req = this.sideRequest(side);
    for (const slot of this.exhaustedSlots(side, req)) {
      const used = this.usedSwitchTargets(side, slot);
      const to = req.switchTargets.find((t) => !used.includes(t));
      if (to !== undefined) merged[slot] = { type: 'switch', to };
    }
    return merged;
  }

  /** Resolves the turn once both sides have all their needed picks. Returns true if it resolved. */
  private maybeResolve(): boolean {
    if (this.finished || !this.sideReady(0) || !this.sideReady(1)) return false;
    const choices = [this.mergedChoice(0), this.mergedChoice(1)] as [SideChoice, SideChoice];
    // A merged room choice can still be illegal (both seats switching to the same reserve);
    // the offending side falls back to legal defaults rather than throwing at the engine.
    for (const side of [0, 1] as SideId[]) {
      const err = validateChoice(this.state, this.dex, side, choices[side]);
      if (err) {
        console.error(`[session] side ${side} choice became illegal (${err}); using defaults`);
        choices[side] = autoChoice(this.state, this.dex, side);
      }
    }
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
      this.broadcastUpdate(r.events);
      this.finish();
      return true;
    }
    this.beginDecision();
    this.broadcastUpdate(r.events);
    // Nothing to ask anyone (both creatures rampaging, or only server-filled slots): resolve
    // now, after this turn's update is out so clients receive the turns in order.
    this.maybeResolve();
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
      for (const seat of this.seats[side]) {
        this.opts.send(seat.userId, {
          t: 'battleEnd', battleId: this.id, winner: this.state.winner, reason: this.state.endReason ?? 'faint', you: side,
        });
      }
    }
    this.opts.onEnd?.({
      battleId: this.id, format: this.format, players: this.players,
      seats: this.hasRooms
        ? ([0, 1] as SideId[]).flatMap((side) => this.seats[side].map((s) => ({ ...s, side })))
        : undefined,
      seed: this.seed, winner: this.state.winner,
      reason: this.state.endReason ?? 'faint', turns: this.state.turn, startedAt: this.startedAt, endedAt: Date.now(),
    });
  }

  // ------------------------------------------------------------------ output

  /** The admin damage-detail log (last ~50 traced hits). Admin surface: served through the
   *  auth-gated `GET /api/admin/damage/:battleId` endpoint only. */
  damageTraces(): DamageTraceLogEntry[] {
    return this.traceLog.map((t) => ({ turn: t.turn, trace: t.trace }));
  }

  /** Per-USER event filter: the shared trace rides on damage events but is hidden
   *  information — it reaches the wire ONLY for admin recipients (shared/src/admin.ts). */
  private eventsFor(seated: { side: SideId; seat: SessionSeat }, events: BattleEvent[]): BattleEvent[] {
    const out = events.filter((e) => e.t !== 'info' || e.side === undefined || e.side === seated.side);
    if (isAdmin(seated.seat.username)) return out;
    return out.map((e) => ('trace' in e ? stripTrace(e) : e));
  }

  /** The side's request as this user may act on it: their squad's switch targets only, and
   *  nothing asked for the slots the server fills itself. */
  private displayRequest(side: SideId, seat: SessionSeat) {
    const req = this.sideRequest(side);
    if (!seat.squad) return req;
    const own = new Set(seat.squad);
    const filled = this.exhaustedSlots(side, req);
    const slots = req.slots.map((s, i) => (filled.has(i) ? { ...s, needed: false, forceSwitch: false } : s));
    return { ...req, slots, wait: !slots.some((s) => s.needed), switchTargets: req.switchTargets.filter((t) => own.has(t)) };
  }

  private sideRequest(side: SideId) {
    return getRequest(this.state, this.dex, side);
  }

  payload(userId: string, events: BattleEvent[]): BattlePayload {
    const seated = this.seatOf(userId);
    if (!seated) throw new Error(`user ${userId} is not in battle ${this.id}`);
    const { side, seat } = seated;
    const foe = side === 0 ? 1 : 0;
    const req = this.displayRequest(side, seat);
    return {
      battleId: this.id,
      format: this.format,
      rules: this.opts.rules ?? NO_RULES,
      you: side,
      names: [this.players[0].username, this.players[1].username],
      view: viewFor(this.state, side),
      request: req,
      // Side-scoped info events (custom-mechanics start announcements) only reach their own
      // side, and the damage trace only reaches admins — per user, not per side.
      events: this.eventsFor(seated, events),
      deadline: this.submitted.has(userId) || this.sideReady(side)
        ? null
        : this.deadlines[side] ?? (this.remaining[side] !== null ? Date.now() + this.remaining[side]! : null),
      chosen: this.submitted.has(userId) && !req.wait,
      items: side === this.itemsSide ? this.itemsRemaining.map((e) => ({ ...e })) : undefined,
      opponentConnected: this.connected[foe],
      opponentReconnectDeadline: this.reconnectDeadlines[foe],
      ...(this.hasRooms ? {
        mine: seat.slots ?? req.slots.map((_, i) => i),
        owners: this.seats[side].map((s) => s.username),
      } : {}),
    };
  }

  /** True when this session seats more than one user per side (team-battle rooms). */
  private get hasRooms(): boolean {
    return !!this.opts.seats;
  }

  /** Sends the payload of one side's events to every user seated there. */
  private sendSide(side: SideId, t: 'battle' | 'battleUpdate', events: BattleEvent[], resumed = false) {
    for (const seat of this.seats[side]) this.sendTo(seat.userId, t, events, resumed);
  }

  private sendTo(userId: string, t: 'battle' | 'battleUpdate', events: BattleEvent[], resumed = false) {
    const p = this.payload(userId, events);
    const msg: ServerMessage = t === 'battle' ? { t, resumed, ...p } : { t, ...p };
    this.opts.send(userId, msg);
  }

  private broadcastUpdate(events: BattleEvent[]) {
    for (const side of [0, 1] as SideId[]) this.sendSide(side, 'battleUpdate', events);
  }

  private notifyOpponentStatus(side: SideId) {
    const foe = side === 0 ? 1 : 0;
    for (const seat of this.seats[foe]) {
      this.opts.send(seat.userId, {
        t: 'opponentStatus', battleId: this.id, connected: this.connected[side], reconnectDeadline: this.reconnectDeadlines[side],
      });
    }
  }

  private log(phase: TurnLogRecord['phase'], choices: [SideChoice | null, SideChoice | null], events: BattleEvent[], turn = this.state.turn) {
    this.opts.onLog?.([{ matchId: this.id, seq: this.seq++, turn, phase, choices, events, at: Date.now() }]);
  }
}
