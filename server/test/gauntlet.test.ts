import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBotTeam, calcDamage, calcStats, DEX, type BattlePayload, type ServerMessage, type SideChoice, type SlotChoice,
} from '@arena/shared';
import { startServer, TestClient, type TestServer } from './helpers';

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
      if (md.category === 'status') return; // gauntlet test: just hit things
      for (const f of foes) {
        const eff = calcDamage({
          attacker: { ...me, item: me.item ? DEX.items[me.item] ?? null : null } as never,
          // The foe's exact stats are hidden info; the test estimates with the species' Level-50 stats.
          defender: { ...f, item: null, stats: calcStats(DEX.species[f.species].baseStats) } as never,
          move: md, crit: false, roll: 92, spread: foes.length > 1, weather: p.view.weather?.type ?? null,
        });
        const ko = eff.damage >= f.hp ? 0.5 : 0;
        const score = eff.damage / f.maxHp + ko;
        if (score > best.score) best = { score, idx: i };
      }
    });
    return { type: 'move', move: best.idx };
  });
}

/** Plays one gauntlet battle from the human side, returning its outcome. The caller consumed the
 * initial 'battle' payload and hands it in here. */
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

function inboxClear(c: TestClient) {
  c.inbox.length = 0;
}

describe('gauntlet runs', () => {
  it('complains when there is no run to advance', async () => {
    const { c } = await strongPlayer('solo');
    c.send({ t: 'challengeNext' });
    expect((await c.next('error')).message).toMatch(/no gauntlet/i);
  });

  it('a loss ends the run; the player can then start a fresh one', async () => {
    const { c, teamId } = await strongPlayer('loser');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    const st = await c.next('challengeState');
    expect(st.gauntlet.index).toBe(0);
    expect(st.gauntlet.restore).toBeNull();
    expect(st.gauntlet.battlesWon).toBe(0);
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    const over = await c.next('challengeOver');
    expect(over.won).toBe(false);
    expect(over.reason).toBe('defeat');
    expect(over.gauntlet.battlesWon).toBe(0);
    // A new run can be started right away.
    c.send({ t: 'challengeStart', challengeId: 'type-masters', difficulty: 'hard', teamId });
    const st2 = await c.next('challengeState');
    expect(st2.gauntlet.challengeId).toBe('type-masters');
    expect(st2.gauntlet.difficulty).toBe('hard');
  });

  it('starting a new challenge replaces the old run without a stale over message', async () => {
    const { c, teamId } = await strongPlayer('replacer');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    c.send({ t: 'challengeStart', challengeId: 'kanto-gym-gauntlet', difficulty: 'medium', teamId });
    const st = await c.next('challengeState');
    expect(st.gauntlet.challengeId).toBe('kanto-gym-gauntlet');
    // The old run is gone: advancing drives the new one (opponent = Brock, not Lorelei).
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    expect(b.names.some((n) => n === 'Brock')).toBe(true);
    const stale = await c.next('challengeOver', () => true, 300).catch(() => null);
    expect(stale).toBeNull(); // no over message for the replaced run
    c.send({ t: 'forfeit', battleId: b.battleId });
    const over = await c.next('challengeOver');
    expect(over.gauntlet.challengeId).toBe('kanto-gym-gauntlet');
  });

  it('starting a queue / bot match forfeits an in-progress run', async () => {
    const { c, teamId } = await strongPlayer('defector');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    c.send({ t: 'botMatch', format: 'singles', teamId, level: 'normal' });
    const over = await c.next('challengeOver');
    expect(over.reason).toBe('forfeit');
    expect(over.won).toBe(false);
    const b = await c.next('battle'); // the bot match still starts
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
  });

  it('runs a non-5 ladder: the Galar circuit (9 battles) starts at Milo and advances', async () => {
    const { c, teamId } = await strongPlayer('traineegalar');
    c.send({ t: 'challengeStart', challengeId: 'galar-gym-circuit', difficulty: 'easy', teamId });
    const st = await c.next('challengeState');
    expect(st.gauntlet.challengeId).toBe('galar-gym-circuit');
    expect(st.gauntlet.opponents).toHaveLength(9);
    expect(st.gauntlet.opponents.map((o: { name: string }) => o.name)).toEqual([
      'Milo', 'Nessa', 'Kabu', 'Bea', 'Opal', 'Gordie', 'Piers', 'Raihan', 'Leon',
    ]);
    expect(st.gauntlet.opponents[8].champion).toBe(true);
    expect(st.gauntlet.opponents.slice(0, 8).every((o: { champion: boolean }) => !o.champion)).toBe(true);
    // Battle 1 is Milo (not a 5-ladder trainer) and the index advances like on any other ladder.
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    expect(b.names.some((n) => n === 'Milo')).toBe(true);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    const over = await c.next('challengeOver');
    expect(over.won).toBe(false);
    expect(over.gauntlet.opponents).toHaveLength(9);
  });

  it('runs a full Kanto gauntlet on easy to the victory screen', async () => {
    const { c, token, teamId } = await strongPlayer('champ');
    let battlesWon = 0; // payouts persist across retries: every won battle earns $500
    for (let attempt = 1; attempt <= 10; attempt++) {
      inboxClear(c);
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
      await c.next('challengeState');
      let alive = true;
      for (let battle = 0; battle < 5 && alive; battle++) {
        c.send({ t: 'challengeNext' });
        const b = await c.next('battle');
        if (battle === 0) expect(b.names.some((n) => n === 'Lorelei')).toBe(true);
        if (battle === 4) expect(b.names.some((n) => n === 'Champion Blue')).toBe(true);
        const outcome = await playBattle(c, b);
        if (outcome === 'won') battlesWon++;
        alive = outcome === 'won';
        if (!alive) {
          const over = await c.next('challengeOver');
          expect(over.won).toBe(false);
          break;
        }
        if (battle < 4) {
          const st = await c.next('challengeState');
          expect(st.gauntlet.index).toBe(battle + 1);
          expect(st.gauntlet.battlesWon).toBe(battle + 1);
          expect(st.gauntlet.restore).toMatch(/Easy: your team was fully restored/);
          expect(st.gauntlet.battleId).toBeNull();
          for (const m of st.gauntlet.team) expect(m.hp).toBe(m.maxHp); // easy = full restore
        }
      }
      if (alive) {
        const over = await c.next('challengeOver');
        expect(over.won).toBe(true);
        expect(over.reason).toBe('victory');
        expect(over.gauntlet.battlesWon).toBe(5);
        expect(over.gauntlet.index).toBe(5);
        return;
      }
    }
    throw new Error('no easy run completed within 10 attempts');
  }, 240_000);

  it('hard: nothing is restored after a won battle (HP/PP carry into the ladder view)', async () => {
    const { c, token, teamId } = await strongPlayer('ironman');
    for (let attempt = 1; attempt <= 10; attempt++) {
      inboxClear(c);
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
      await c.next('challengeState');
      c.send({ t: 'challengeNext' });
      const b = await c.next('battle');
      if ((await playBattle(c, b)) !== 'won') {
        await c.next('challengeOver');
        continue;
      }
      const st = await c.next('challengeState');
      expect(st.gauntlet.index).toBe(1);
      expect(st.gauntlet.restore).toMatch(/Hard: nothing was restored/);
      // Compare against the player's saved team: PP and HP must match the battle's leftovers.
      const me = await srv.api('GET', '/me', undefined, token);
      const user = await srv.store.getUserByName((me.body as { username: string }).username);
      const saved = (await srv.store.getTeam(user!.id, teamId))!;
      expect(saved).toBeTruthy();
      for (const [i, m] of st.gauntlet.team.entries()) {
        const full = saved.members[i].moves.map((mv) => DEX.moves[mv].pp);
        expect(m.maxHp).toBeGreaterThan(0);
        if (m.fainted) expect(m.hp).toBe(0);
        else {
          expect(m.hp).toBeLessThanOrEqual(m.maxHp);
          for (const [j, pp] of m.pp.entries()) expect(pp).toBeLessThanOrEqual(full[j]);
        }
      }
      // At least one member is no longer pristine (PP was spent or HP was lost).
      expect(st.gauntlet.team.some((m, i) => m.hp < m.maxHp
        || m.pp.some((pp, j) => pp < DEX.moves[saved.members[i].moves[j]].pp))).toBe(true);
      return;
    }
    throw new Error('no hard battle-1 win within 10 attempts');
  }, 240_000);
});

describe('gauntlet team reorder (challengeReorder)', () => {
  /** Sends a raw reorder message (hand-crafted payloads included) and expects an error. */
  async function expectReorderError(c: TestClient, order: unknown, message?: RegExp) {
    c.send({ t: 'challengeReorder', order } as never);
    const err = await c.next('error');
    if (message) expect(err.message).toMatch(message);
    return err;
  }

  /** The player's team as compact tuples (species + HP + PP + fainted) for order assertions. */
  function teamTuples(gauntlet: { team: { species: string; hp: number; maxHp: number; pp: number[]; fainted: boolean }[] }) {
    return gauntlet.team.map((m) => `${m.species}:${m.hp}/${m.maxHp}:${m.pp.join(',')}:${m.fainted ? 'F' : 'ok'}`);
  }

  it('before battle 1: a reorder rearranges the team and the created battle leads with it', async () => {
    const { c, teamId } = await strongPlayer('reorderer');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    const st = await c.next('challengeState');
    const before = teamTuples(st.gauntlet);
    // Move the member at slot 2 to the front: order[i] = old index of the member placed at i.
    c.send({ t: 'challengeReorder', order: [1, 0, 2, 3, 4, 5] });
    const st2 = await c.next('challengeState');
    const after = teamTuples(st2.gauntlet);
    expect(after).toEqual([before[1], before[0], ...before.slice(2)]); // members permuted
    // The created battle leads with the newly chosen member (the battle reads member order).
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    const mine = b.view.sides[b.you];
    const lead = mine.team.find((x) => x.teamIndex === mine.active[0])!;
    expect(lead.species).toBe(st.gauntlet.team[1].species);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
  });

  it('between battles: carried HP/PP follows the permuted creature into the run view and battle 2', async () => {
    const { c, teamId } = await strongPlayer('carriermover');
    let pre: Extract<ServerMessage, { t: 'challengeState' }> | null = null;
    for (let attempt = 1; attempt <= 10 && !pre; attempt++) {
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId });
      await c.next('challengeState');
      c.send({ t: 'challengeNext' });
      const b = await c.next('battle');
      if ((await playBattle(c, b)) !== 'won') {
        await c.next('challengeOver'); // battle 1 lost legitimately ends the run: retry
        continue;
      }
      pre = await c.next('challengeState');
    }
    if (!pre) throw new Error('no hard battle-1 win within 10 attempts');
    const before = teamTuples(pre!.gauntlet);
    // Battle-worn team (hard restores nothing): some HP, PP or a faint was carried.
    expect(pre!.gauntlet.team.some((m) => m.hp < m.maxHp || m.fainted
      || m.pp.some((pp, j) => pp < DEX.moves[m.moves[j]].pp))).toBe(true);
    // Move old slot 2 to slot 1: every carried stat must follow its creature.
    c.send({ t: 'challengeReorder', order: [1, 0, 2, 3, 4, 5] });
    const post = await c.next('challengeState');
    const after = teamTuples(post.gauntlet);
    expect(after).toEqual([before[1], before[0], ...before.slice(2)]);
    // Battle 2 starts with the new lead carrying its exact HP (a fainted lead defers to the
    // engine's first-healthy rule; the asserted member is whichever creature was sent out).
    c.send({ t: 'challengeNext' });
    const b2 = await c.next('battle');
    const mine = b2.view.sides[b2.you];
    const members = post.gauntlet.team;
    const lead = mine.team.find((x) => x.teamIndex === mine.active[0])!;
    expect(lead.species).toBe(members[mine.active[0] ?? 0].species);
    expect(lead.hp).toBe(members[mine.active[0] ?? 0].hp);
  }, 240_000);

  it('rejects invalid permutations: duplicate, missing, out of range, wrong length, non-array', async () => {
    const { c, teamId } = await strongPlayer('permutator');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    for (const bad of [[0, 0, 2, 3, 4, 5], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5, 5], [0, 1, 2, 3, 4, 6], [0, 1, 2, 3, 4, 5.5], 'nope', [0, 1, 2, 3, 4, null]]) {
      await expectReorderError(c, bad, /not a valid team order/i);
    }
    // A valid identity reorder still works after the rejects (no state was touched).
    c.send({ t: 'challengeReorder', order: [0, 1, 2, 3, 4, 5] });
    await c.next('challengeState');
  });

  it('rejects reorders while a battle is live, and after the run has ended', async () => {
    const { c, teamId } = await strongPlayer('frozen');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    await expectReorderError(c, [1, 0, 2, 3, 4, 5], /during a battle/i);
    c.send({ t: 'forfeit', battleId: b.battleId });
    const over = await c.next('challengeOver');
    expect(over.reason).toBe('defeat');
    // The run is gone: a reorder is just "no gauntlet running" now.
    await expectReorderError(c, [1, 0, 2, 3, 4, 5], /no gauntlet running/i);
  });

  it('rejects reorders when there is no run at all', async () => {
    const { c } = await strongPlayer('runless');
    await expectReorderError(c, [1, 0, 2, 3, 4, 5], /no gauntlet running/i);
  });
});

describe('gauntlet items (prep cart + Field bag)', () => {
  async function expectError(c: TestClient, message: RegExp) {
    const err = await c.next('error');
    expect(err.message).toMatch(message);
  }

  it('the prep cart is stocked for battle 1 (and its money counts against the run)', async () => {
    const { c, teamId } = await strongPlayer('stocker');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId, items: [{ item: 'potion', qty: 2 }, { item: 'ether' }] });
    const st = await c.next('challengeState');
    expect(st.gauntlet.inventory.map((e) => e.item)).toEqual(['potion', 'potion', 'ether']);
    expect(st.gauntlet.battleId).toBeNull();
    // Battle 1 is fought with the stocked items (the Items button's payload).
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    expect(b.items!.map((e) => e.item)).toEqual(['potion', 'potion', 'ether']);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });

  it('a rejected prep cart is refused and leaves the running run untouched', async () => {
    const { c, teamId } = await strongPlayer('careful');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    for (const bad of [
      [{ item: 'potion', qty: 31 }], // over the $6,000 hard budget
      [{ item: 'potion', qty: 0 }], // not a whole number of 1..40
    ] as never[]) {
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId, items: bad });
      await expectError(c, /Run budget|whole number/);
    }
    // The easy run survived the rejected replacements: battle 1 is still Lorelei's.
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    expect(b.names.some((n) => n === 'Lorelei')).toBe(true);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });

  it('the Field bag: items are used on the team between battles and consumed', async () => {
    const { c, teamId } = await strongPlayer('bagger');
    for (let attempt = 1; attempt <= 10; attempt++) {
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId, items: [{ item: 'potion', qty: 2 }, { item: 'ether' }] });
      await c.next('challengeState');
      c.send({ t: 'challengeNext' });
      const b = await c.next('battle');
      if ((await playBattle(c, b)) !== 'won') {
        await c.next('challengeOver');
        continue;
      }
      const st = await c.next('challengeState');
      expect(st.gauntlet.shop!.spent).toBe(700); // the prep cart's money counts against the run
      const hurt = st.gauntlet.team.findIndex((m) => !m.fainted && m.hp < m.maxHp);
      const full = st.gauntlet.team.findIndex((m) => !m.fainted && m.hp >= m.maxHp);
      if (hurt < 0) { // an untouched win: retry with a fresh run
        c.send({ t: 'challengeNext' });
        const b2 = await c.next('battle');
        c.send({ t: 'forfeit', battleId: b2.battleId });
        await c.next('battleEnd');
        await c.next('challengeOver');
        continue;
      }
      // A potion on a full-HP member would do nothing: the engine's wording, rejected.
      if (full >= 0) {
        const fullEntry = st.gauntlet.inventory.find((e) => e.item === 'potion')!;
        c.send({ t: 'challengeUseItem', uid: fullEntry.uid, member: full });
        await expectError(c, /needs nothing/i);
      }
      // Unknown uid and bad member are rejected.
      c.send({ t: 'challengeUseItem', uid: 'nope', member: 0 });
      await expectError(c, /not stocked/i);
      c.send({ t: 'challengeUseItem', uid: st.gauntlet.inventory[0].uid, member: 99 });
      await expectError(c, /pick a creature/i);
      // The real use: the hurt member heals by 50 (capped), the unit is consumed.
      const potions = st.gauntlet.inventory.filter((e) => e.item === 'potion');
      const before = st.gauntlet.team[hurt].hp;
      c.send({ t: 'challengeUseItem', uid: potions[0].uid, member: hurt });
      const st2 = await c.next('challengeState');
      expect(st2.gauntlet.team[hurt].hp).toBe(Math.min(st2.gauntlet.team[hurt].maxHp, before + 50));
      expect(st2.gauntlet.inventory).toHaveLength(2);
      expect(st2.gauntlet.inventory.some((e) => e.uid === potions[0].uid)).toBe(false);
      // An Ether refills a spent move's PP to full.
      const ether = st2.gauntlet.inventory.find((e) => e.item === 'ether')!;
      const spent = st2.gauntlet.team[hurt].moves.findIndex((mv, j) => st2.gauntlet.team[hurt].pp[j] < DEX.moves[mv].pp);
      c.send({ t: 'challengeNext' });
      const b2 = await c.next('battle');
      // Using items mid-battle is rejected (the bag is a between-battles action).
      c.send({ t: 'challengeUseItem', uid: ether.uid, member: hurt });
      await expectError(c, /during a battle/i);
      c.send({ t: 'forfeit', battleId: b2.battleId });
      await c.next('battleEnd');
      await c.next('challengeOver');
      if (spent >= 0) {
        // The run is over; open a fresh one and spend the Ether there to prove the refill.
        c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'hard', teamId, items: [{ item: 'ether' }] });
        await c.next('challengeState');
        c.send({ t: 'challengeNext' });
        const b3 = await c.next('battle');
        if ((await playBattle(c, b3)) !== 'won') { await c.next('challengeOver'); return; }
        const st3 = await c.next('challengeState');
        const tired = st3.gauntlet.team.findIndex((m, i) => !m.fainted && m.pp.some((pp, j) => pp < DEX.moves[m.moves[j]].pp));
        if (tired < 0) return;
        const move = st3.gauntlet.team[tired].moves.findIndex((mv, j) => st3.gauntlet.team[tired].pp[j] < DEX.moves[mv].pp);
        const ether3 = st3.gauntlet.inventory.find((e) => e.item === 'ether')!;
        c.send({ t: 'challengeUseItem', uid: ether3.uid, member: tired, move });
        const st4 = await c.next('challengeState');
        expect(st4.gauntlet.team[tired].pp[move]).toBe(DEX.moves[st3.gauntlet.team[tired].moves[move]].pp);
        expect(st4.gauntlet.inventory).toHaveLength(0);
      }
      return;
    }
    throw new Error('no hard battle-1 win within 10 attempts');
  }, 300_000);
});
