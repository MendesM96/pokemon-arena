// LLM opponent ("AI challenge"): the opponent's brain is a real language model.
//
// Fair play: the model only ever sees what the client would legitimately see on its
// own side — the per-side redacted view (`viewFor`) plus the legal choices offered by
// `getRequest`. The player's hidden info (unrevealed moves/items/ability/nature, bench
// creatures, exact stats) never enters the prompt, because `viewFor`'s opponent side
// (`foe()`) already strips it. The engine is untouched: choices are re-validated with
// `validateChoice`, and any unusable answer falls back to the heuristic `Bot`.
//
// Determinism: the seed still builds the battle state and the bot team, but LLM choices
// are inherently non-reproducible. Stored transcripts remain a record of what happened.
import {
  AI_LEVEL_LABELS, arcanaMoveType, SHELLS, autoChoice, getRequest, typeEffectiveness, validateChoice, viewFor,
  type AiLevel, type BattleState, type BotLevel, type Dex, type TypeName, type SideChoice, type SideId, type SlotChoice,
} from '@arena/shared';
import type { Bot } from '@arena/shared';
import { IMMUNITY } from './counterpick';
import type { BattleMemory } from './knowledge';

export type BrainId = 'glm' | 'qwen';

/** Human-readable brain names, used in the opponent's display name. */
export const BRAIN_LABELS: Record<BrainId, string> = {
  glm: 'GLM 5.3 Flash',
  qwen: 'Qwen 4 35B',
};

const MAX_ATTEMPTS = 2; // one call + one corrective retry per decision (no retry storms)

/** Endpoint configuration, read live from the environment (no committed .env). */
export function llmEndpoints() {
  return {
    glm: {
      /** OpenAI-compatible chat completions. Default: the opencode gateway shim on this host
       *  (probed: GET /v1/models answers, and POST /v1/chat/completions routes go/glm-5.3-flash). */
      baseUrl: process.env.GLM_BASE_URL ?? 'http://127.0.0.1:8006/v1',
      model: process.env.GLM_MODEL ?? 'go/glm-5.3-flash',
      apiKey: process.env.GLM_API_KEY ?? '', // optional; the default gateway needs no key
    },
    qwen: {
      /** Ollama native chat API. Default: local daemon; model must exist in /api/tags
       *  (probed: qwen4-35b-ctx100k:latest, family qwen4exp, 56.4B Q4_K_M). */
      url: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
      model: process.env.OLLAMA_MODEL ?? 'qwen4-35b-ctx100k:latest',
    },
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 20_000),
  };
}

// ---------------------------------------------------------------- prompt builder

/** One selectable action for one slot, with the exact JSON the model must echo. */
export interface LegalAction {
  id: string;
  label: string;
  choice: SlotChoice;
}

export interface LegalTurn {
  /** Per active slot (same order as SideChoice). */
  slots: LegalAction[][];
  request: ReturnType<typeof getRequest>;
  view: ReturnType<typeof viewFor>;
}

/**
 * Enumerates every legal action for the side this turn. Move ids carry the move's index
 * in the slot's move list (what `validateChoice` checks), switch ids carry the target
 * team index from `request.switchTargets`.
 */
export function legalTurn(state: BattleState, dex: Dex, side: SideId): LegalTurn {
  const req = getRequest(state, dex, side);
  const slots = req.slots.map((slot): LegalAction[] => {
    if (!slot.needed) return [{ id: 'pass', label: 'pass (nothing to decide here)', choice: { type: 'pass' } }];
    const out: LegalAction[] = [];
    if (slot.forceSwitch) {
      for (const to of req.switchTargets) {
        const c = state.sides[side].team[to];
        out.push({ id: `s${to}`, label: `switch in ${c.name} (${c.species}, ${Math.round((c.hp / c.maxHp) * 100)}% HP)`, choice: { type: 'switch', to } });
      }
      return out;
    }
    if (slot.struggle) {
      out.push({ id: 'm0', label: 'Struggle (no usable moves left)', choice: { type: 'move', move: 0 } });
      return out;
    }
    for (const m of slot.moves) {
      if (m.disabled) continue;
      const bits = [`${m.name}`, `${m.type}`, m.category, m.power ? `${m.power} BP` : 'status', `${m.pp}/${m.maxPp} PP`];
      if (m.target === 'opponent' && state.activeCount > 1) bits.push('targets an opponent');
      out.push({ id: `m${m.index}`, label: bits.join(' · '), choice: { type: 'move', move: m.index } });
      if (slot.mega === 'available') {
        out.push({ id: `Mm${m.index}`, label: `Mega Evolve + ${bits.join(' · ')}`, choice: { type: 'move', move: m.index, mega: true } });
      }
    }
    if (!slot.trapped && !slot.charging) {
      for (const to of req.switchTargets) {
        const c = state.sides[side].team[to];
        out.push({ id: `s${to}`, label: `switch to ${c.name} (${c.species}, ${Math.round((c.hp / c.maxHp) * 100)}% HP)`, choice: { type: 'switch', to } });
      }
    }
    return out;
  });
  return { slots, request: req, view: viewFor(state, side) };
}

/** Compact creature descriptor from a CreatureView (own side: full; foe: redacted already). */
function creature(v: LegalTurn['view']['sides'][0]['team'][0], mine: boolean) {
  const out: Record<string, unknown> = {
    species: v.species, name: v.name, types: v.types, level: v.level,
    hp: v.hp, maxHp: v.maxHp, status: v.status, boosts: v.boosts, fainted: v.fainted,
  };
  if (mine) {
    out.moves = v.moves; // full list with PP (own privilege)
    out.item = v.item ?? null;
    out.ability = v.ability ?? null;
    out.stats = v.stats;
  } else {
    // The foe view only contains moves it has revealed (no PP) and a revealed item/ability.
    out.moves = v.moves.map((m) => m.id);
    if (v.item !== undefined) out.item = v.item;
    if (v.ability !== undefined) out.ability = v.ability;
  }
  // Arcana: public custom state.
  if (v.debt) out.debt = v.debt;
  if (v.imprint) out.imprint = v.imprint;
  if (v.shell) out.shell = v.shell;
  return out;
}

/** Levels whose prompt carries the matchup brief and asks for a short plan before the choice. */
const reasons = (level?: AiLevel) => level === 'trainer' || level === 'rival';

/**
 * Pre-computed type facts about what is visible right now: the foe's active creatures against
 * your creatures and moves. Built ONLY from the fair view, at every level (the Rival's
 * peek at the player's team happens before the battle, never during it).
 */
export function matchupBrief(turn: LegalTurn, side: SideId, dex: Dex): string[] {
  const [you, foe] = [turn.view.sides[side], turn.view.sides[1 - side]];
  type Seen = LegalTurn['view']['sides'][0]['team'][0];
  const mult = (type: TypeName, def: Seen) => (def.ability && IMMUNITY[def.ability] === type ? 0 : typeEffectiveness(type, def.types));
  const moves = (c: Seen) => c.moves.map((m) => {
    const md = dex.moves[m.id];
    return md && { ...md, type: arcanaMoveType({ types: c.types, imprint: c.imprint, shell: c.shell ? SHELLS.findIndex((s) => s.name === c.shell!.current) : undefined }, md) };
  }).filter((m) => m && m.category !== 'status' && m.power > 0);
  const active = (v: typeof you) => v.active.map((i) => v.team.find((c) => c.teamIndex === i)).filter((c): c is Seen => !!c && !c.fainted);
  /** Attacking types a foe is known or likely to use: its own types and its revealed attacks. */
  const foeTypes = (f: Seen) => [...new Set([...f.types, ...moves(f).map((m) => m.type)])];
  const foes = active(foe);
  const lines: string[] = [];
  const defence = (c: Seen, f: Seen) => {
    const weak = foeTypes(f).filter((t) => mult(t, c) > 1);
    const resist = foeTypes(f).filter((t) => mult(t, c) < 1);
    return [
      weak.length ? `is weak to their ${f.name}'s ${weak.join('/')}` : '',
      resist.length ? `resists their ${f.name}'s ${resist.join('/')}` : '',
    ].filter(Boolean).join(' and ') || `takes neutral damage from their ${f.name}`;
  };
  const offence = (c: Seen, f: Seen) => moves(c).map((m) => ({ m, x: mult(m.type, f) })).filter(({ x }) => x !== 1)
    .map(({ m, x }) => `${m.name} ${x === 0 ? 'has no effect on' : x > 1 ? `is super effective (x${x}) on` : `is resisted (x${x}) by`} their ${f.name}`);
  for (const c of active(you)) {
    for (const f of foes) lines.push(`Your active ${c.name} ${defence(c, f)}.`, ...offence(c, f).map((l) => `Your ${c.name}'s ${l}.`));
  }
  for (const c of you.team.filter((x) => !x.fainted && !you.active.includes(x.teamIndex))) {
    for (const f of foes) {
      const hits = moves(c).filter((m) => mult(m.type, f) > 1).map((m) => m.name);
      lines.push(`Bench ${c.name} ${defence(c, f)}${hits.length ? `; super effective on it with ${hits.join(', ')}` : ''}.`);
    }
  }
  return lines;
}

/** The user message: compact JSON built ONLY from the fair per-side view + legal choices.
 *  `smart` (trainer/rival) adds the matchup brief and asks for a short plan; without it the
 *  prompt is the classic one. */
export function buildLlmPrompt(turn: LegalTurn, side: SideId, smart?: { level: AiLevel; dex: Dex; experience?: string[] }): { system: string; user: string } {
  const think = smart && reasons(smart.level) ? smart : null;
  const [you, foe] = [turn.view.sides[side], turn.view.sides[1 - side]];
  const byTeamIndex = (v: LegalTurn['view']['sides'][0], i: number | null) =>
    i === null ? null : v.team.find((c) => c.teamIndex === i) ?? null; // the foe view team is filtered to seen creatures, so indexes do not align
  const single = turn.slots.length === 1;
  const choices: Record<string, { id: string; label: string }[]> = {};
  turn.slots.forEach((slot, i) => {
    choices[`slot${i}`] = slot.map((a) => ({ id: a.id, label: a.label }));
  });
  const payload = {
    turn: turn.view.turn,
    phase: turn.view.phase,
    weather: turn.view.weather,
    terrain: turn.view.terrain,
    field: { global: turn.view.field.global, yourSide: turn.view.field.sides[side], opponentSide: turn.view.field.sides[1 - side] },
    you: {
      name: you.name,
      active: you.active.map((i) => (byTeamIndex(you, i) ? creature(byTeamIndex(you, i)!, true) : null)),
      bench: you.team.filter((c) => !you.active.includes(c.teamIndex) && !c.fainted).map((c) => creature(c, true)),
      remaining: you.remaining,
      teamSize: you.teamSize,
    },
    opponent: {
      name: foe.name,
      active: foe.active.map((i) => (byTeamIndex(foe, i) ? creature(byTeamIndex(foe, i)!, false) : null)),
      seenBench: foe.team.filter((c) => !foe.active.includes(c.teamIndex) && !c.fainted).map((c) => creature(c, false)),
      remaining: foe.remaining,
      teamSize: foe.teamSize,
    },
    ...(think ? { matchupBrief: matchupBrief(turn, side, think.dex) } : {}),
    ...(think?.experience?.length ? { experience: think.experience } : {}),
    choices,
    format: single ? `Reply with JSON {${think ? '"plan": "<short>", ' : ''}"choice": "<id>"} where <id> is one id from choices.slot0.` :
      `Reply with JSON {${think ? '"plan": "<short>", ' : ''}"choice": ["<id>", ...]} with exactly one id per slot, in slot order (slots: ${turn.slots.map((_, i) => `slot${i}`).join(', ')}).`,
  };
  const shape = `{${think ? '"plan": "<at most 30 words>", ' : ''}"choice": ${single ? '"<id>"' : '["<id>", ...]'}}`;
  const system =
    'You are the opponent in a creature battle. Choose the best action id. ' +
    (think ? 'You play to win. Before choosing, briefly weigh: the biggest threat in front of you, your win condition, ' +
      'whether you can knock out now, and whether switching keeps a key creature healthy. Use matchupBrief. ' +
      (think.experience?.length ? 'experience lists how your past choices went in this exact matchup: ' +
        'repeat what worked and avoid what went badly, unless the current state says otherwise. ' : '') +
      (think.level === 'rival' ? 'Your team was picked to counter this opponent: keep the good matchups coming. ' : '') : '') +
    `Reply with JSON ${shape}${single ? '' : ' with one id per slot'}.` +
    ' Use only ids from the choices list. Reply with the JSON object and nothing else.';
  return { system, user: JSON.stringify(payload) };
}

// ---------------------------------------------------------------- response parser

/** Extracts the choice ids from a raw LLM reply. Returns null when nothing usable is found. */
export function parseLlmIds(raw: string, legal: LegalTurn): string[] | null {
  let text = raw.trim();
  // Strip markdown code fences.
  text = text.replace(/```(?:json)?/gi, '').trim();
  // A bare id ("m1") quoted or not, possibly surrounded by chatter.
  const allIds = legal.slots.flat().map((a) => a.id);
  for (const id of allIds) {
    if (text === id || text === `"${id}"` || text === `'${id}'`) return [id];
  }
  const candidates: string[] = [];
  const objMatch = text.match(/\{[\s\S]*\}/);
  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (objMatch) candidates.push(objMatch[0]);
  if (arrMatch) candidates.push(arrMatch[0]);
  candidates.push(text);
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as unknown;
      const ids = normalizeIds(parsed);
      if (ids && idsMatchShape(ids, legal)) return ids;
    } catch { /* try the next candidate */ }
  }
  return null;
}

function normalizeIds(parsed: unknown): string[] | null {
  if (typeof parsed === 'string') return [parsed];
  if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) return parsed as string[];
  if (parsed && typeof parsed === 'object') {
    const choice = (parsed as { choice?: unknown }).choice;
    if (typeof choice === 'string') return [choice];
    if (Array.isArray(choice) && choice.every((x) => typeof x === 'string')) return choice as string[];
  }
  return null;
}

/** The ids must match the legal shape: one id per slot, and each id must exist for that slot. */
function idsMatchShape(ids: string[], legal: LegalTurn): boolean {
  if (ids.length !== legal.slots.length) return false;
  return ids.every((id, i) => legal.slots[i].some((a) => a.id === id));
}

/** Turns validated ids into a SideChoice. */
export function idsToChoice(ids: string[], legal: LegalTurn): SideChoice {
  return legal.slots.map((slot, i) => slot.find((a) => a.id === ids[i])!.choice);
}

// ---------------------------------------------------------------- HTTP callers (fetch only)

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body), signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI-compatible chat completions (GLM via the opencode gateway). */
async function callGlm(system: string, user: string, timeoutMs: number, maxTokens: number): Promise<string> {
  const cfg = llmEndpoints().glm;
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  // max_tokens 512: this model is a reasoner — reasoning tokens come out of the budget
  // (probed: 16 tokens yielded only reasoning; 512 yields clean JSON in `content`).
  const body = {
    model: cfg.model, temperature: 0, max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  };
  const data = (await postJson(`${cfg.baseUrl}/chat/completions`, headers, body, timeoutMs)) as {
    choices?: { message?: { content?: string | null; reasoning_content?: string | null } }[];
  };
  const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.message?.reasoning_content ?? '';
  if (!content) throw new Error('empty completion');
  return content;
}

/** Ollama native chat API (Qwen, thinking disabled — probed `think:false` works). */
async function callQwen(system: string, user: string, timeoutMs: number, maxTokens: number): Promise<string> {
  const cfg = llmEndpoints().qwen;
  const body = {
    model: cfg.model, stream: false, think: false,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    options: { temperature: 0, num_predict: maxTokens },
  };
  const data = (await postJson(`${cfg.url}/api/chat`, {}, body, timeoutMs)) as { message?: { content?: string } };
  const content = data.message?.content ?? '';
  if (!content) throw new Error('empty completion');
  return content;
}

// ---------------------------------------------------------------- decision loop

export interface LlmDecision {
  /** null when every attempt failed or produced an illegal answer. */
  choice: SideChoice | null;
  /** Latency of the whole decision (all attempts, ms). */
  ms: number;
  /** The last raw reply (for logs). */
  raw?: string;
  error?: string;
}

/**
 * Asks the selected brain for a move. At most `MAX_ATTEMPTS` calls: a corrective nudge is
 * sent when the reply is unparseable or illegal. Returns `choice: null` on failure so the
 * caller can fall back to the heuristic Bot.
 */
export async function llmChoose(brain: BrainId, state: BattleState, dex: Dex, side: SideId, timeoutMs: number, level?: AiLevel, memory?: BattleMemory): Promise<LlmDecision> {
  const t0 = Date.now();
  const legal = legalTurn(state, dex, side);
  const experience = reasons(level) ? memory?.knowledge.lessons(dex, state, side, legal) : undefined;
  const prompt = buildLlmPrompt(legal, side, level && { level, dex, experience });
  // The reasoning levels get more room: the model's thinking comes out of the same budget.
  const maxTokens = reasons(level) ? 1024 : 512;
  const call = brain === 'glm' ? callGlm : callQwen;
  let lastRaw = '';
  let lastError = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const remaining = timeoutMs - (Date.now() - t0);
    if (remaining <= 0) { lastError = 'timeout budget exhausted'; break; }
    let raw: string;
    try {
      raw = attempt === 0
        ? await call(prompt.system, prompt.user, Math.min(timeoutMs, remaining), maxTokens)
        : await call(
            prompt.system,
            `${prompt.user}\n\nYour previous reply was not a valid answer (${lastError}). Reply with the JSON object {"choice": "<id>"} using only ids from the choices list.`,
            Math.min(timeoutMs, remaining),
            maxTokens,
          );
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      break; // transport failure: retrying immediately is unlikely to help
    }
    lastRaw = raw;
    const ids = parseLlmIds(raw, legal);
    if (!ids) { lastError = 'unparseable reply'; continue; }
    const choice = idsToChoice(ids, legal);
    const err = validateChoice(state, dex, side, choice);
    if (err) { lastError = `illegal choice: ${err}`; continue; }
    return { choice, ms: Date.now() - t0, raw };
  }
  return { choice: null, ms: Date.now() - t0, raw: lastRaw || undefined, error: lastError };
}

// ---------------------------------------------------------------- battle-start probe

/** Cheap health probe used to label the opponent "(offline tactics)" when the brain is down. */
export async function probeBrain(brain: BrainId, timeoutMs = 3000): Promise<boolean> {
  const cfg = llmEndpoints();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (brain === 'qwen') {
      const res = await fetch(`${cfg.qwen.url}/api/tags`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const tags = (await res.json()) as { models?: { name?: string }[] };
      const wanted = cfg.qwen.model;
      const names = (tags.models ?? []).map((m) => m.name ?? '');
      return names.includes(wanted) || names.includes(wanted.split(':')[0]);
    }
    const headers: Record<string, string> = {};
    if (cfg.glm.apiKey) headers.authorization = `Bearer ${cfg.glm.apiKey}`;
    const res = await fetch(`${cfg.glm.baseUrl}/models`, { headers, signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- session glue

export interface LlmOpponent {
  /** Display name, e.g. "Arena AI · GLM 5.3 Flash" (+" (offline tactics)" when degraded). */
  name: string;
  /** Async act for BattleSession. Always resolves with a legal SideChoice (heuristic fallback). */
  actAsync: (state: BattleState) => Promise<SideChoice>;
}

export interface LlmOpponentOpts {
  brain: BrainId;
  dex: Dex;
  side: SideId;
  level: BotLevel;
  /** AI challenge level; omitted = the classic prompt and name. */
  aiLevel?: AiLevel;
  /** Shared battle memory: records every decision; trainer and rival also read it. */
  memory?: BattleMemory;
  /** Heuristic bot used as fallback when the LLM fails, times out, or answers illegally. */
  fallback: Bot;
  onThinking?: (thinking: boolean) => void;
  /** Server-side debug log per decision. */
  onDecision?: (info: { brain: BrainId; ms: number; choiceId: string; fallback: boolean; error?: string }) => void;
}

/** "Arena AI · GLM 5.3 Flash", or "Arena AI · Rival · GLM 5.3 Flash" when a level was picked. */
export function opponentName(brain: BrainId, aiLevel?: AiLevel): string {
  return ['Arena AI', aiLevel && AI_LEVEL_LABELS[aiLevel], BRAIN_LABELS[brain]].filter(Boolean).join(' · ');
}

/** Wires the LLM brain into a BattleSession bot, with the heuristic Bot as safety net. */
export function createLlmOpponent(opts: LlmOpponentOpts): LlmOpponent {
  const { brain, dex, side, aiLevel, fallback, memory } = opts;
  /** Remembers what was played (LLM or fallback) so its result can be judged later. */
  const played = (state: BattleState, choice: SideChoice) => {
    memory?.chose(state, choice);
    return choice;
  };
  return {
    name: opponentName(brain, aiLevel),
    async actAsync(state: BattleState) {
      opts.onThinking?.(true);
      try {
        if (state.phase === 'ended') return autoChoice(state, dex, side);
        memory?.observe(state);
        const d = await llmChoose(brain, state, dex, side, llmEndpoints().timeoutMs, aiLevel, memory);
        if (d.choice) {
          opts.onDecision?.({ brain, ms: d.ms, choiceId: describeChoice(d.choice), fallback: false });
          return played(state, d.choice);
        }
        // LLM failed / timed out / answered illegally: fall back to the heuristic tactics.
        opts.onDecision?.({ brain, ms: d.ms, choiceId: 'fallback', fallback: true, error: d.error });
        return played(state, fallback.choose(state, side));
      } catch (e) {
        // Anything unexpected (e.g. a prompt-building bug) must ALSO go through the logged
        // fallback — the session's own catch would silently auto-pick instead.
        opts.onDecision?.({ brain, ms: 0, choiceId: 'fallback', fallback: true, error: e instanceof Error ? e.message : String(e) });
        try {
          return fallback.choose(state, side);
        } catch {
          return autoChoice(state, dex, side);
        }
      } finally {
        opts.onThinking?.(false);
      }
    },
  };
}

/** Short human-readable description of a full choice, for the debug log. */
export function describeChoice(choice: SideChoice): string {
  return choice.map((c) => (c.type === 'move' ? (c.mega ? `Mm${c.move}` : `m${c.move}`) : c.type === 'switch' ? `s${c.to}` : 'pass')).join(',');
}
