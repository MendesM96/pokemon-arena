// Gauntlet shop: cart validation, checkout stocking the battle inventory, and an in-battle
// item use over a real run (the Items button's server side).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBotTeam, calcDamage, calcStats, DEX, runBudget, type BattlePayload, type GauntletMemberView,
  type ShopCartEntry, type SideChoice, type SlotChoice,
} from '@arena/shared';
import { startServer, TestClient, type TestServer } from './helpers';
import { validateCart } from '../src/shop';

describe('run money (per-opponent budget)', () => {
  it('scales with the ladder: $800 per opponent on Medium, $1200 on Hard, Easy is free', () => {
    expect(runBudget('easy', 5)).toBe(0);
    expect(runBudget('easy', 9)).toBe(0);
    expect(runBudget('medium', 5)).toBe(4000);
    expect(runBudget('medium', 9)).toBe(7200);
    expect(runBudget('hard', 5)).toBe(6000);
    expect(runBudget('hard', 9)).toBe(10800);
    expect(runBudget('hard', 0)).toBe(0);
  });
});

describe('cart validation (pure)', () => {
  it('totals a cart and enforces the fixed per-run budget', () => {
    const ok = validateCart(6000, 0, [{ item: 'revive' }, { item: 'potion' }, { item: 'ether' }]);
    expect(ok.error).toBeUndefined();
    expect(ok.total).toBe(2000); // $1,500 + $200 + $300
    // the cap: 2 revives (3000) + a potion (200) fits; a third revive is $4,500 of $6,000
    expect(validateCart(6000, 0, [{ item: 'revive' }, { item: 'revive' }, { item: 'potion' }]).total).toBe(3200);
    expect(validateCart(6000, 0, [{ item: 'revive' }, { item: 'revive' }, { item: 'revive' }]).total).toBe(4500);
    const over = validateCart(6000, 0, [{ item: 'revive' }, { item: 'revive' }, { item: 'revive' }, { item: 'revive' }, { item: 'potion' }]);
    expect(over.error).toMatch(/Cart item 5.*Run budget: only \$0 of \$6,000 left this run/);
    // Medium (5-opponent ladder: $4,000) — two Max Revives are exactly the whole budget
    expect(validateCart(4000, 0, [{ item: 'max-revive' }]).total).toBe(2000);
    expect(validateCart(4000, 0, [{ item: 'max-revive' }, { item: 'max-revive' }]).total).toBe(4000);
    expect(validateCart(4000, 0, [{ item: 'max-revive' }, { item: 'max-revive' }, { item: 'potion' }]).error).toMatch(/Run budget/);
  });

  it('rejects an empty cart, garbage entries and Easy runs', () => {
    expect(validateCart(6000, 0, []).error).toMatch(/cart is empty/i);
    expect(validateCart(6000, 0, [{ item: 'master-ball' }]).error).toMatch(/unknown shop item/);
    expect(validateCart(6000, 0, 'potion').error).toMatch(/cart is empty/i);
    expect(validateCart(0, 0, [{ item: 'potion' }])).toEqual({ error: 'Easy has no shop: your team is restored for free between battles.' });
    // already-spent money counts against the remaining budget
    expect(validateCart(6000, 5900, [{ item: 'potion' }]).error).toMatch(/only \$100 of \$6,000/);
  });

  it('a line\'s qty multiplies the price and expands to one entry per unit', () => {
    const ok = validateCart(6000, 0, [{ item: 'potion', qty: 3 }, { item: 'ether' }]);
    expect(ok.error).toBeUndefined();
    expect(ok.total).toBe(900); // 3 × $200 + $300
    expect(ok.entries).toHaveLength(4);
    expect(ok.entries!.map((e) => e.item)).toEqual(['potion', 'potion', 'potion', 'ether']);
    // the budget counts the whole quantity: 30 potions are exactly the $6,000 cap, 31 do not
    expect(validateCart(6000, 0, [{ item: 'potion', qty: 30 }]).total).toBe(6000);
    expect(validateCart(6000, 0, [{ item: 'potion', qty: 31 }]).error).toMatch(/Run budget/);
    // a qty on the checkout must be a whole number of 1..40 units
    for (const bad of [0, -1, 2.5, 41, '3', null]) {
      expect(validateCart(6000, 0, [{ item: 'potion', qty: bad } as never]).error)
        .toMatch(/quantity must be a whole number from 1 to 40/);
    }
    // an omitted qty is one unit (old clients keep working)
    expect(validateCart(6000, 0, [{ item: 'potion' }])).toEqual({ total: 200, entries: [{ item: 'potion', move: undefined }] });
  });
});

let srv: TestServer;
let clients: TestClient[] = [];
beforeEach(async () => {
  srv = await startServer();
  clients = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  await srv.close();
});

/** A player with a strong bot-built team (hard level: good coverage, items, abilities). */
async function strongPlayer(name: string) {
  const r = await srv.api('POST', '/register', { username: name, password: 'secret123' });
  const token = r.body.token as string;
  const team = buildBotTeam(DEX, 424242, `${name} team`, 'hard');
  const t = await srv.api('POST', '/teams', team, token);
  if (t.status !== 200 && t.status !== 201) throw new Error(`team: ${JSON.stringify(t.body)}`);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId: t.body.id as string };
}

/** Plays one gauntlet battle from the human side, returning its outcome. */
async function playBattle(c: TestClient, first: BattlePayload): Promise<'won' | 'lost' | 'draw'> {
  const battleId = first.battleId;
  let latest: BattlePayload = first;
  for (let i = 0; i < 600; i++) {
    if (latest.view.phase === 'ended') {
      const end = await c.next('battleEnd', (m) => m.battleId === battleId);
      return end.winner === null ? 'draw' : end.winner === end.you ? 'won' : 'lost';
    }
    if (!latest.request.wait && !latest.chosen) {
      c.send({ t: 'choose', battleId, turn: latest.request.turn, choice: bestChoice(latest) });
    }
    latest = await c.next('battleUpdate', (m) => m.battleId === battleId && (!m.chosen || m.view.phase === 'ended'), 30_000);
  }
  throw new Error('battle did not finish');
}

/** The best-looking attacking move per slot (no hidden info used: the foe view only). */
function bestChoice(p: BattlePayload): SideChoice {
  const mine = p.view.sides[p.you];
  const foeSide = p.view.sides[1 - p.you];
  const foes = foeSide.active
    .flatMap((idx) => {
      const f = idx === null ? undefined : foeSide.team.find((x) => x.teamIndex === idx);
      return f && !f.fainted ? [f] : [];
    });
  const bench = p.request.switchTargets
    .map((t) => mine.team.find((x) => x.teamIndex === t)!)
    .sort((a, b) => b.hp / b.maxHp - a.hp / a.maxHp);
  return p.request.slots.map((slot): SlotChoice => {
    if (!slot.needed) return { type: 'pass' };
    if (slot.forceSwitch) return { type: 'switch', to: bench[0]?.teamIndex ?? 0 };
    const me = mine.team.find((x) => x.teamIndex === slot.teamIndex)!;
    if (slot.struggle || !foes.length) return { type: 'move', move: 0 };
    let best = { score: -Infinity, idx: 0 };
    slot.moves.forEach((m, i) => {
      if (m.disabled) return;
      const md = DEX.moves[m.id];
      if (md.category === 'status') return;
      for (const f of foes) {
        const eff = damageEstimate({ ...me, item: me.item ?? null }, f, md);
        const ko = eff >= f.hp ? 0.5 : 0;
        const score = eff / f.maxHp + ko;
        if (score > best.score) best = { score, idx: i };
      }
    });
    return { type: 'move', move: best.idx };
  });
}

import { type TeamMemberSet, type TeamSet } from '@arena/shared';
/** Rough damage estimate for the greedy choice, mirroring the gauntlet test's helper. */
function damageEstimate(me: { species: string; item: string | null }, f: { species: string; hp: number; maxHp: number }, md: { id: string }) {
  return calcDamage({
    attacker: { ...me, item: me.item ? DEX.items[me.item] ?? null : null } as never,
    defender: { ...f, item: null, stats: calcStats(DEX.species[f.species].baseStats) } as never,
    move: DEX.moves[md.id], crit: false, roll: 92, spread: false, weather: null,
  }).damage;
}

function inboxClear(c: TestClient) {
  c.inbox.length = 0;
}

describe('shop over a real run (hub)', () => {
  it('hard: a won battle opens the mart; the cart stocks the inventory; an item is used in battle', async () => {
    const { c, teamId } = await strongPlayer('shopper');
    for (let attempt = 1; attempt <= 10; attempt++) {
      inboxClear(c);
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
      const st0 = await c.next('challengeState');
      expect(st0.gauntlet.shop).toBeNull();
      expect(st0.gauntlet.inventory).toEqual([]);
      c.send({ t: 'challengeNext' });
      const b = await c.next('battle');
      if ((await playBattle(c, b)) !== 'won') {
        await c.next('challengeOver');
        continue;
      }
      const st = await c.next('challengeState');
      expect(st.gauntlet.shop).toEqual({ cap: 6000, spent: 0, inventory: [] });

      // Stock a cart: a potion for the creature the battle hurt (any valid member).
      const team = st.gauntlet.team;
      const hurtIdx = team.findIndex((m) => !m.fainted && m.hp < m.maxHp);
      if (hurtIdx < 0) {
        // Rare but real: a flawless 6-0 win leaves nobody hurt — the mart has nothing
        // to heal and the later "use the potion" beat has no target. Retry the attempt
        // like a lost run: starting a new run cancels this one ('replaced' is announced
        // only through the new run's challengeState, so drain it to keep the inbox clean).
        c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
        await c.next('challengeState');
        continue;
      }
      expect(hurtIdx).toBeGreaterThanOrEqual(0);
      const cart: ShopCartEntry[] = [{ item: 'potion' }, { item: 'full-heal' }];
      c.send({ t: 'challengeCheckout', items: cart });
      const s2 = await c.next('challengeState');
      expect(s2.gauntlet.shop!.spent).toBe(700); // $200 + $500
      expect(s2.gauntlet.inventory).toHaveLength(2);
      expect(s2.gauntlet.inventory.map((e) => e.item)).toEqual(['potion', 'full-heal']);
      // Nothing was applied to the carried state: the potion is still in the inventory.
      expect(s2.gauntlet.team[hurtIdx].hp).toBe(team[hurtIdx].hp);

      // Battle 2: use the potion mid-battle on the active creature (the Items button's request).
      c.send({ t: 'challengeNext' });
      const b2 = await c.next('battle');
      const view = b2.view.sides[b2.you];
      const activeIdx = view.active[0];
      const active = view.team.find((x) => x.teamIndex === activeIdx)!;
      const hurtActive = active.hp < active.maxHp;
      const useIdx = b2.items!.findIndex((e) => e.item === 'potion');
      expect(useIdx).toBeGreaterThanOrEqual(0);
      const target = hurtActive ? active.teamIndex : view.team.findIndex((m) => !m.fainted && m.hp < m.maxHp);
      expect(target).toBeGreaterThanOrEqual(0);
      const targetBefore = view.team.find((x) => x.teamIndex === target)!.hp;
      c.send({ t: 'choose', battleId: b2.battleId, turn: b2.request.turn, choice: [{ type: 'item', item: 'potion', target }] });
      const upd = await c.next('battleUpdate', (m) => m.t === 'battleUpdate' && m.events.length > 0, 30_000);
      const used = upd.events.find((e) => e.t === 'useitem');
      expect(used).toBeTruthy();
      const healed = upd.events.find((e) => e.t === 'heal' && 'amount' in e && e.source === 'item');
      if (hurtActive) {
        // The potion restores up to 50 HP, capped by the target's missing HP (engine.ts).
        // The useitem event carries the pre-heal hp/maxHp, so assert the game-true amount
        // instead of a bare 50 — a barely-chipped active heals 1, and that is correct.
        const deficit = used && used.t === 'useitem' ? used.maxHp - used.hp : 50;
        expect(healed && 'amount' in healed ? healed.amount : 0).toBe(Math.min(50, deficit)); // the heal landed before the foe's move
      }
      // The stock shrank by one (the resolution payload already reflects the consumption).
      expect(upd.items!.map((e) => e.item)).toEqual(['full-heal']);

      // End the run; the unused stock carries back into the run view.
      c.send({ t: 'forfeit', battleId: b2.battleId });
      await c.next('battleEnd');
      const over = await c.next('challengeOver');
      expect(over.won).toBe(false);
      return;
    }
    throw new Error('no hard battle-1 win within 10 attempts');
  }, 300_000);

  it('easy hides the shop; a runless checkout is rejected; an unstocked use is blocked', async () => {
    const { c, teamId } = await strongPlayer('easystroller');
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion' }] });
    expect((await c.next('error')).message).toMatch(/no gauntlet/i);
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    const st = await c.next('challengeState');
    expect(st.gauntlet.shop).toBeNull();
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion' }] });
    expect((await c.next('error')).message).toMatch(/Easy has no shop/);
    // With nothing stocked, an item use is rejected (the button would be blocked client-side).
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    c.send({ t: 'choose', battleId: b.battleId, turn: b.request.turn, choice: [{ type: 'item', item: 'potion', target: 0 }] });
    expect((await c.next('error')).message).toMatch(/no potion left/i);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });

  it('checkouts are locked while a gauntlet battle is running', async () => {
    const { c, teamId } = await strongPlayer('midfight');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
    await c.next('challengeState');
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion' }] });
    expect((await c.next('error')).message).toMatch(/already running/i);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });
});
