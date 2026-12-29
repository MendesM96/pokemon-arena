// Gauntlet shop: the pure purchase validator, then the hub wiring over a real run.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBotTeam, calcDamage, calcStats, DEX, memberMaxHp, type BattlePayload, type CarrySquad, type GauntletMemberView,
  type ShopCartEntry, type ShopItemId, type SideChoice, type SlotChoice, type TeamMemberSet, type TeamSet,
} from '@arena/shared';
import { startServer, TestClient, type TestServer } from './helpers';
import { tryPurchase, type PurchaseContext, type PurchaseRequest } from '../src/shop';

/** Rough damage estimate for the greedy choice, mirroring the gauntlet test's helper. */
function damageEstimate(me: { species: string; item: string | null }, f: { species: string; hp: number; maxHp: number }, md: { id: string }) {
  return calcDamage({
    attacker: { ...me, item: me.item ? DEX.items[me.item] ?? null : null } as never,
    defender: { ...f, item: null, stats: calcStats(DEX.species[f.species].baseStats) } as never,
    move: DEX.moves[md.id], crit: false, roll: 92, spread: false, weather: null,
  }).damage;
}

// ------------------------------------------------------------------ pure validator

const member = (species: string, moves: string[]): TeamMemberSet => ({ species, moves, item: 'leftovers', nature: 'hardy' });
const team: TeamSet = {
  name: 'Shop Test',
  members: [
    member('pikachu', ['thunderbolt', 'iron-tail', 'quick-attack', 'thunder-wave']),
    member('bulbasaur', ['razor-leaf', 'sleep-powder', 'leech-seed', 'solar-beam']),
    member('charmander', ['flamethrower', 'slash', 'dragon-breath', 'growl']),
  ],
};
const maxHp = (i: number) => memberMaxHp(DEX, team.members[i]);
const maxPp = (i: number, slot: number) => DEX.moves[team.members[i].moves[slot]].pp;

const ctx = (over: Partial<PurchaseContext> = {}): PurchaseContext =>
  ({ difficulty: 'hard', shopSpent: 0, ...over });

/** Applies a whole cart in order (the hub's checkout loop, in miniature). */
function checkout(carry: CarrySquad, entries: PurchaseRequest[], startSpent = 0) {
  let spent = startSpent;
  let squad = carry;
  for (const [idx, entry] of entries.entries()) {
    const out = tryPurchase(DEX, team, squad, { difficulty: 'hard', shopSpent: spent }, entry);
    if (out.error) return { error: `Cart item ${idx + 1}: ${out.error}`, spent: startSpent, squad: carry };
    squad = out.carry!;
    spent += out.price!;
  }
  return { error: undefined as string | undefined, spent, squad };
}

describe('shop purchase validation (pure)', () => {
  it('a cart applies in order: each entry sees the ones before it, all-or-nothing on failure', () => {
    // potion then potion stack their heals on the same creature
    const cart = checkout([{ hp: 10 }] as CarrySquad, [{ item: 'potion', member: 0 }, { item: 'potion', member: 0 }]);
    expect(cart.error).toBeUndefined();
    expect(cart.spent).toBe(800);
    expect(cart.squad[0]!.hp).toBe(Math.min(maxHp(0), 110));
    // an entry that fails (potion on a full-HP creature) rejects the WHOLE cart, nothing applied
    const failed = checkout([{ hp: 10 }, null, null] as CarrySquad, [
      { item: 'potion', member: 0 }, // valid: that creature is hurt
      { item: 'potion', member: 2 }, // charmander is untouched, i.e. at full HP
    ]);
    expect(failed.error).toMatch(/Cart item 2.*full HP/);
    expect(failed.spent).toBe(0);
    expect(failed.squad[0]!.hp).toBe(10);
    // the budget cap is enforced across the cart: 2 revives (3000) + a third (1500) overshoots $4000
    const over = checkout([{ fainted: true }, { fainted: true }, { fainted: true }] as CarrySquad, [
      { item: 'revive', member: 0 }, { item: 'revive', member: 1 }, { item: 'revive', member: 2 },
    ]);
    expect(over.error).toMatch(/Cart item 3.*Run budget: only \$1,000 of \$4,000 left this run/);
  });

  it('heals HP but never above max', () => {
    const out = tryPurchase(DEX, team, [{ hp: maxHp(0) - 200 }], ctx(), { item: 'potion', member: 0 });
    expect(out.carry![0]!.hp).toBe(maxHp(0) - 150); // potion heals exactly 50
    const super_ = tryPurchase(DEX, team, [{ hp: maxHp(0) - 200 }], ctx(), { item: 'super-potion', member: 0 });
    expect(super_.carry![0]!.hp).toBe(maxHp(0) - 100); // super potion heals exactly 100
    const big = tryPurchase(DEX, team, [{ hp: maxHp(0) - 30 }], ctx(), { item: 'hyper-potion', member: 0 });
    expect(big.carry![0]!.hp).toBe(maxHp(0)); // capped, no overheal (200 heal)
  });

  it('rejects HP items on full-HP or fainted members', () => {
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'potion', member: 0 }).error).toMatch(/full HP/);
    expect(tryPurchase(DEX, team, [{ hp: 10 }, { fainted: true }], ctx(), { item: 'hyper-potion', member: 1 }).error).toMatch(/fainted/);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'full-restore', member: 0 }).error).toMatch(/full HP/);
  });

  it('full restore tops HP to max and cures status', () => {
    const out = tryPurchase(DEX, team, [{ hp: 5, status: 'poison' }], ctx(), { item: 'full-restore', member: 0 });
    expect(out.carry![0]).toEqual({ hp: maxHp(0), status: null });
    expect(out.price).toBe(1200);
  });

  it('ether refills exactly one move slot; elixir fills every slot', () => {
    const carry = [{ pp: [1, 1, 1, 1] }];
    const e = tryPurchase(DEX, team, carry, ctx(), { item: 'ether', member: 0, move: 2 });
    expect(e.carry![0]!.pp).toEqual([1, 1, maxPp(0, 2), 1]);
    const x = tryPurchase(DEX, team, carry, ctx(), { item: 'elixir', member: 0 });
    expect(x.carry![0]!.pp).toEqual([maxPp(0, 0), maxPp(0, 1), maxPp(0, 2), maxPp(0, 3)]);
    // missing pp slots mean full, and the refill preserves the spent ones
    const partial = tryPurchase(DEX, team, [{ pp: [0] }], ctx(), { item: 'ether', member: 0, move: 0 });
    expect(partial.carry![0]!.pp).toEqual([maxPp(0, 0), maxPp(0, 1), maxPp(0, 2), maxPp(0, 3)]);
  });

  it('rejects PP items on full PP or fainted members, and bad move slots', () => {
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'ether', member: 0, move: 0 }).error).toMatch(/full PP/);
    expect(tryPurchase(DEX, team, [{ fainted: true, pp: [1, 1, 1, 1] }], ctx(), { item: 'ether', member: 0, move: 0 }).error).toMatch(/fainted/);
    expect(tryPurchase(DEX, team, [{ pp: [1, 1, 1, 1] }], ctx(), { item: 'ether', member: 0, move: 9 }).error).toMatch(/move/);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'elixir', member: 0 }).error).toMatch(/full PP/);
  });

  it('status cures cure their own condition only; Full Heal cures any', () => {
    const out = tryPurchase(DEX, team, [{ hp: 100, status: 'poison' }], ctx(), { item: 'antidote', member: 0 });
    expect(out.carry![0]!.status).toBeNull();
    expect(out.price).toBe(250);
    // a Burn Heal does nothing to poison: the server rejects it instead of taking the money
    expect(tryPurchase(DEX, team, [{ hp: 100, status: 'poison' }], ctx(), { item: 'burn-heal', member: 0 }).error).toMatch(/not burned/);
    const ice = tryPurchase(DEX, team, [{ hp: 100, status: 'freeze' }], ctx(), { item: 'ice-heal', member: 0 });
    expect(ice.carry![0]!.status).toBeNull();
    const any = tryPurchase(DEX, team, [{ hp: 100, status: 'sleep' }], ctx(), { item: 'full-heal', member: 0 });
    expect(any.carry![0]!.status).toBeNull();
    expect(any.price).toBe(500);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'antidote', member: 0 }).error).toMatch(/no status/);
  });

  it('full heal cures status and refuses a healthy member', () => {
    const out = tryPurchase(DEX, team, [{ hp: 100, status: 'burn' }], ctx(), { item: 'full-heal', member: 0 });
    expect(out.carry![0]!.status).toBeNull();
    expect(out.price).toBe(500);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'full-heal', member: 0 }).error).toMatch(/no status/);
  });

  it('revive brings a fainted member back at half max HP; Max Revive at full', () => {
    const out = tryPurchase(DEX, team, [{ fainted: true, status: 'burn' }], ctx(), { item: 'revive', member: 0 });
    expect(out.carry![0]).toEqual({ fainted: false, hp: Math.floor(maxHp(0) / 2), status: null, pp: undefined });
    expect(out.price).toBe(1500);
    const max = tryPurchase(DEX, team, [{ fainted: true }], ctx(), { item: 'max-revive', member: 0 });
    expect(max.carry![0]).toEqual({ fainted: false, hp: maxHp(0), status: null, pp: undefined });
    expect(max.price).toBe(2000);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'revive', member: 0 }).error).toMatch(/not fainted/);
    expect(tryPurchase(DEX, team, [null], ctx(), { item: 'max-revive', member: 0 }).error).toMatch(/not fainted/);
  });

  it('medium rejects a paid half-revive (the rule revives for free) but sells Max Revive and the rest', () => {
    expect(tryPurchase(DEX, team, [{ fainted: true }], ctx({ difficulty: 'medium' }), { item: 'revive', member: 0 }).error).toMatch(/free/);
    // Max Revive is the paid improvement on the free rule: full HP instead of the free 50%.
    const max = tryPurchase(DEX, team, [{ fainted: true }], ctx({ difficulty: 'medium' }), { item: 'max-revive', member: 0 });
    expect(max.carry![0]!.hp).toBe(maxHp(0));
    expect(max.price).toBe(2000); // exactly the Medium cap: the all-in improvement on the free rule
    const potion = tryPurchase(DEX, team, [{ hp: 10 }], ctx({ difficulty: 'medium' }), { item: 'potion', member: 0 });
    expect(potion.error).toBeUndefined();
    // medium cures status between battles, so a full heal has nothing to cure
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx({ difficulty: 'medium' }), { item: 'full-heal', member: 0 }).error).toMatch(/no status/);
  });

  it('enforces the per-run budget cap and the wallet balance', () => {
    // Hard cap $4000: $3800 already spent + $400 potion breaks it.
    const over = tryPurchase(DEX, team, [{ hp: 10 }], ctx({ shopSpent: 3800 }), { item: 'potion', member: 0 });
    expect(over.error).toMatch(/Run budget.*\$200/);
    // Exactly up to the cap is allowed.
    const edge = tryPurchase(DEX, team, [{ hp: 10 }], ctx({ shopSpent: 3600 }), { item: 'potion', member: 0 });
    expect(edge.error).toBeUndefined();
    // Medium cap $2000.
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx({ difficulty: 'medium', shopSpent: 1800 }), { item: 'potion', member: 0 }).error).toMatch(/Run budget/);
    // The revive is the difference-maker on hard: exactly affordable at the $4000 cap from zero.
    expect(tryPurchase(DEX, team, [{ fainted: true }], ctx({ shopSpent: 2500 }), { item: 'revive', member: 0 }).error).toBeUndefined();
  });

  it('easy has no shop; unknown items and members are rejected', () => {
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx({ difficulty: 'easy' }), { item: 'potion', member: 0 }).error).toMatch(/Easy has no shop/);
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx(), { item: 'master-ball' as ShopItemId, member: 0 }).error).toMatch(/Unknown shop item/);
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx(), { item: 'potion', member: 99 }).error).toMatch(/No such creature/);
    expect(tryPurchase(DEX, team, [{ hp: 10 }], ctx(), { item: 'potion', member: 1.5 }).error).toMatch(/No such creature/);
  });
});

// ------------------------------------------------------------------ hub wiring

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

function inboxClear(c: TestClient) {
  c.inbox.length = 0;
}

/** The pp-slot below max for a view member, or -1. */
function emptyPpSlot(m: GauntletMemberView) {
  return m.pp.findIndex((p, j) => p < DEX.moves[m.moves[j]].pp);
}

describe('shop over a real run (hub)', () => {
  it('hard: the shop opens after a won battle; a checkout cart mutates the carried state', async () => {
    const { c, token, teamId } = await strongPlayer('shopper');
    for (let attempt = 1; attempt <= 10; attempt++) {
      inboxClear(c);
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
      const st0 = await c.next('challengeState');
      expect(st0.gauntlet.shop).toBeNull(); // no shop before the first battle
      c.send({ t: 'challengeNext' });
      const b = await c.next('battle');
      if ((await playBattle(c, b)) !== 'won') {
        await c.next('challengeOver');
        continue;
      }
      const st = await c.next('challengeState');
      const shop = st.gauntlet.shop!;
      expect(shop).toEqual({ cap: 4000, spent: 0 }); // the fixed per-run budget, untouched
      const team = st.gauntlet.team;
      // A won hard battle always leaves the shop something to fix (same invariant as the carry test).
      expect(team.some((m, i) => m.hp < m.maxHp || m.fainted || emptyPpSlot(m) >= 0)).toBe(true);

      // Build the cart: revive a fainted member, potion a damaged one, ether a dry move slot.
      const cart: ShopCartEntry[] = [];
      const faintedIdx = team.findIndex((m) => m.fainted);
      if (faintedIdx >= 0) cart.push({ item: 'revive', member: faintedIdx });
      const hurtIdx = team.findIndex((m) => !m.fainted && m.hp < m.maxHp);
      if (hurtIdx >= 0) cart.push({ item: 'potion', member: hurtIdx });
      const dryIdx = team.findIndex((m) => !m.fainted && emptyPpSlot(m) >= 0);
      const drySlot = dryIdx >= 0 ? emptyPpSlot(team[dryIdx]) : -1;
      if (dryIdx >= 0) cart.push({ item: 'ether', member: dryIdx, move: drySlot });
      expect(cart.length).toBeGreaterThan(0);
      const price = (e: ShopCartEntry) => (e.item === 'revive' ? 1500 : e.item === 'potion' ? 400 : 300);
      const cartTotal = cart.reduce((sum, e) => sum + price(e), 0);

      c.send({ t: 'challengeCheckout', items: cart });
      const s2 = await c.next('challengeState');
      expect(s2.gauntlet.shop!.spent).toBe(cartTotal);
      expect(s2.gauntlet.shop!.cap).toBe(4000);
      // The carried state reflects the applied cart.
      if (faintedIdx >= 0) {
        const bought = s2.gauntlet.team[faintedIdx];
        expect(bought.fainted).toBe(false);
        expect(bought.hp).toBe(Math.floor(bought.maxHp / 2));
        expect(bought.pp.every((p, j) => p === DEX.moves[bought.moves[j]].pp)).toBe(true);
      }
      if (hurtIdx >= 0) expect(s2.gauntlet.team[hurtIdx].hp).toBe(Math.min(team[hurtIdx].maxHp, team[hurtIdx].hp + 50));
      if (dryIdx >= 0) expect(s2.gauntlet.team[dryIdx].pp[drySlot]).toBe(DEX.moves[team[dryIdx].moves[drySlot]].pp);

      // All-or-nothing: one bad entry rejects the whole cart and applies nothing.
      const hpBefore = s2.gauntlet.team.map((m) => m.hp);
      c.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 0 }, { item: 'potion', member: 99 }] });
      expect((await c.next('error')).message).toMatch(/Cart item 2.*No such creature/);
      // A follow-up single-entry checkout proves the failed one spent/applied nothing.
      const again: ShopCartEntry[] = [{ item: 'potion', member: hurtIdx }];
      c.send({ t: 'challengeCheckout', items: again });
      const s3 = await c.next('challengeState');
      expect(s3.gauntlet.shop!.spent).toBe(cartTotal + 400);
      expect(s3.gauntlet.team[hurtIdx].hp).toBe(Math.min(team[hurtIdx].maxHp, hpBefore[hurtIdx] + 50));

      // Garbage input is rejected without touching anything.
      c.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 99 }] });
      expect((await c.next('error')).message).toMatch(/No such creature/);

      // Leaving between battles abandons the run: the applied state was part of the carry, and
      // the unspent budget is simply left behind (money is fixed per challenge, not banked).
      c.close();
      await new Promise((r) => setTimeout(r, 300));
      const c2 = new TestClient(srv.port);
      clients.push(c2);
      await c2.login(token);
      c2.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 0 }] });
      expect((await c2.next('error')).message).toMatch(/no gauntlet/i);
      return;
    }
    throw new Error('no hard battle-1 win within 10 attempts');
  }, 300_000);

  it('easy hides the shop and rejects checkouts; a runless checkout is rejected', async () => {
    const { c, teamId } = await strongPlayer('easystroller');
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 0 }] });
    expect((await c.next('error')).message).toMatch(/no gauntlet/i);
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    const st = await c.next('challengeState');
    expect(st.gauntlet.shop).toBeNull();
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 0 }] });
    expect((await c.next('error')).message).toMatch(/Easy has no shop/);
  });

  it('checkouts are locked while a gauntlet battle is running', async () => {
    const { c, teamId } = await strongPlayer('midfight');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
    await c.next('challengeState');
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    c.send({ t: 'challengeCheckout', items: [{ item: 'potion', member: 0 }] });
    expect((await c.next('error')).message).toMatch(/already running/i);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });
});
