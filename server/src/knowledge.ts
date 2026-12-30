// Shared battle memory of the AI opponents. Every AI-challenge decision is scored by what
// actually happened next, aggregated by matchup, and persisted to one JSON file that all brains
// and levels write to. Trainer and Rival read it back into their prompt. Singles only: in
// Doubles the damage of a turn cannot be attributed to one choice.
//
// It stores species and move ids and numbers only (no usernames, no teams), and only things
// that were visible in battle.
import fs from 'node:fs';
import path from 'node:path';
import type { BattleCreature, BattleState, Dex, SideChoice, SideId } from '@arena/shared';
import type { LegalTurn } from './llm';

export interface LessonRecord {
  /** Times this action was tried in this matchup. */
  n: number;
  /** Sum of the per-turn net results (see `judge`). */
  net: number;
  kos: number;
  faints: number;
  /** Battles (played to the end, not forfeited) in which it was used, and how many were won. */
  battles: number;
  wins: number;
}

/** One judged decision: `mine` facing `foe` did `action` ("move:<id>" or "switch:<species>"). */
export interface Outcome {
  mine: string;
  foe: string;
  action: string;
  net: number;
  ko: boolean;
  fainted: boolean;
}

/** Actions tried fewer times than this are not shown: one lucky turn is not a lesson. */
const MIN_TRIES = 2;
const MAX_ENTRIES = 20_000;

const keyOf = (mine: string, foe: string, action: string) => `${mine}|${foe}|${action}`;

export class KnowledgeBase {
  private entries = new Map<string, LessonRecord>();
  private writing: Promise<void> = Promise.resolve();

  /** Without a file the memory lives only as long as the process. */
  constructor(private file?: string) {
    if (!file || !fs.existsSync(file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { entries: Record<string, LessonRecord> };
      this.entries = new Map(Object.entries(data.entries));
    } catch (e) {
      // Keep the unreadable file for inspection instead of overwriting it.
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      console.error('[knowledge] unreadable file set aside:', e instanceof Error ? e.message : e);
    }
  }

  get size() {
    return this.entries.size;
  }

  get(mine: string, foe: string, action: string): LessonRecord | undefined {
    return this.entries.get(keyOf(mine, foe, action));
  }

  /** Adds one battle's outcomes. `won` is null when the battle does not count (forfeit, draw). */
  learn(outcomes: Outcome[], won: boolean | null) {
    const counted = new Set<string>();
    for (const o of outcomes) {
      const key = keyOf(o.mine, o.foe, o.action);
      const r = this.entries.get(key) ?? { n: 0, net: 0, kos: 0, faints: 0, battles: 0, wins: 0 };
      r.n++;
      r.net += o.net;
      if (o.ko) r.kos++;
      if (o.fainted) r.faints++;
      if (won !== null && !counted.has(key)) {
        counted.add(key);
        r.battles++;
        if (won) r.wins++;
      }
      this.entries.set(key, r);
    }
    if (this.entries.size > MAX_ENTRIES) {
      const least = [...this.entries].sort((a, b) => a[1].n - b[1].n).slice(0, this.entries.size - MAX_ENTRIES);
      for (const [k] of least) this.entries.delete(k);
    }
  }

  /** Writes the file atomically; saves are serialized. */
  save(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    this.writing = this.writing.catch(() => {}).then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(`${file}.tmp`, JSON.stringify({ version: 1, entries: Object.fromEntries(this.entries) }));
      await fs.promises.rename(`${file}.tmp`, file);
    });
    return this.writing;
  }

  /** What past battles say about the actions on offer right now, best first (singles). */
  lessons(dex: Dex, state: BattleState, side: SideId, turn: LegalTurn): string[] {
    const active = singlesActive(state, side);
    if (!active || turn.slots.length !== 1) return [];
    const { mine, foe } = active;
    const name = (id: string) => dex.species[id]?.name ?? id;
    const found: { avg: number; line: string }[] = [];
    const seen = new Set<string>();
    for (const a of turn.slots[0]) {
      const action = actionOf(state, side, a.choice);
      if (!action || seen.has(action)) continue;
      seen.add(action);
      const r = this.get(mine.species, foe.species, action);
      if (!r || r.n < MIN_TRIES) continue;
      const [kind, id] = action.split(':');
      const what = kind === 'move' ? `using ${dex.moves[id]?.name ?? id}` : `switching to ${name(id)}`;
      const avg = r.net / r.n;
      const extra = [
        r.kos ? `knocked it out ${r.kos} time(s)` : '',
        r.faints ? `lost your creature ${r.faints} time(s)` : '',
        r.battles ? `won ${r.wins} of ${r.battles} battle(s)` : '',
      ].filter(Boolean).join(', ');
      found.push({ avg, line: `${name(mine.species)} against ${name(foe.species)}, ${what}: tried ${r.n} times, average result ${avg >= 0 ? '+' : ''}${avg.toFixed(2)}${extra ? `, ${extra}` : ''}.` });
    }
    return found.sort((a, b) => b.avg - a.avg).map((f) => f.line);
  }
}

function singlesActive(state: BattleState, side: SideId) {
  if (state.activeCount !== 1) return null;
  const [m, f] = [state.sides[side], state.sides[side === 0 ? 1 : 0]];
  const mine = m.active[0] === null ? null : m.team[m.active[0]];
  const foe = f.active[0] === null ? null : f.team[f.active[0]];
  return mine && foe ? { mine, foe } : null;
}

/** "move:<id>" or "switch:<species>"; null for anything not worth remembering. */
function actionOf(state: BattleState, side: SideId, choice: SideChoice[number]): string | null {
  const team = state.sides[side].team;
  if (choice.type === 'switch') return `switch:${team[choice.to].species}`;
  if (choice.type !== 'move') return null;
  const active = state.sides[side].active[0];
  const move = active === null ? undefined : team[active].moves[choice.move];
  return move ? `move:${move.id}` : null;
}

const stages = (c: BattleCreature) => Object.values(c.boosts).reduce((a, b) => a + b, 0);

/**
 * Scores a decision by comparing the battle before it with the battle after it: HP taken from
 * the foe minus HP lost (as fractions), plus a bonus for a knockout, an inflicted status or
 * raised stats, minus a penalty for fainting.
 */
export function judge(before: BattleState, after: BattleState, side: SideId, choice: SideChoice): Outcome | null {
  const active = singlesActive(before, side);
  if (!active || choice.length !== 1) return null;
  const action = actionOf(before, side, choice[0]);
  if (!action) return null;
  const { mine, foe } = active;
  const foeSide = side === 0 ? 1 : 0;
  const foeAfter = after.sides[foeSide].team[foe.teamIndex];
  const switched = choice[0].type === 'switch';
  // The foe left the field unharmed by us: a move hit someone else, so there is nothing to learn.
  if (!switched && !foeAfter.fainted && after.sides[foeSide].active[0] !== foe.teamIndex) return null;
  // Whoever took the hits: the creature switched in, or the one that stayed.
  const actorBefore = choice[0].type === 'switch' ? before.sides[side].team[choice[0].to] : mine;
  const actorAfter = after.sides[side].team[actorBefore.teamIndex];
  const dealt = switched ? 0 : (foe.hp - foeAfter.hp) / foe.maxHp;
  const taken = (actorBefore.hp - actorAfter.hp) / actorBefore.maxHp;
  const ko = !switched && foeAfter.fainted && !foe.fainted;
  const fainted = actorAfter.fainted && !actorBefore.fainted;
  const status = !switched && !foe.status && foeAfter.status ? 0.25 : 0;
  const boost = switched ? 0 : Math.max(-3, Math.min(3, stages(actorAfter) - stages(actorBefore))) * 0.1;
  const net = dealt - taken + status + boost + (ko ? 0.5 : 0) - (fainted ? 0.5 : 0);
  return { mine: mine.species, foe: foe.species, action, net, ko, fainted };
}

/** Follows one AI side through one battle and hands what it learned to the shared memory. */
export class BattleMemory {
  private pending: { state: BattleState; choice: SideChoice } | null = null;
  private outcomes: Outcome[] = [];
  private done = false;

  constructor(readonly knowledge: KnowledgeBase, private side: SideId) {}

  /** Call with each new state: judges the previous decision if the battle moved on. */
  observe(state: BattleState) {
    const p = this.pending;
    if (!p || (p.state.turn === state.turn && p.state.phase === state.phase)) return;
    this.pending = null;
    const o = judge(p.state, state, this.side, p.choice);
    if (o) this.outcomes.push(o);
  }

  /** The decision just made in `state` (states are never mutated by the session). */
  chose(state: BattleState, choice: SideChoice) {
    this.pending = { state, choice };
  }

  /** Battle over: judge the last decision, commit everything and persist. */
  finish(final: BattleState, winner: SideId | null, reason: string): Promise<void> {
    if (this.done) return Promise.resolve();
    this.done = true;
    const forfeited = reason === 'forfeit';
    // Applied decisions are already judged the moment their turn resolves (the session's
    // onTurnEnd → observe), so a battle can never end with an applied-but-unjudged choice.
    // A normal end keeps judging a still-pending decision as a safety net; a forfeit must
    // not: the engine faints the forfeiting side, so the final state would fake damage/KOs
    // for a decision that (by definition here) never took effect.
    if (!forfeited) this.observe(final);
    this.knowledge.learn(this.outcomes, forfeited || winner === null ? null : winner === this.side);
    return this.knowledge.save();
  }
}
