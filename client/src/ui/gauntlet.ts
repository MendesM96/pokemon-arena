import { api } from '../net/api';
import { CHALLENGES, DEX, GAUNTLET_DIFFICULTIES, RUN_BUDGET, SHOP_CATALOG_LIST, SHOP_SECTIONS, type GauntletMemberView, type GauntletView, type ShopItem } from '@arena/shared';
import { shopIcon, spriteImg, trainerImg } from '../sprites';
import { backButton, type App } from './app';
import { h } from './h';

const STATUS_LABEL: Record<string, string> = {
  burn: 'BRN', poison: 'PSN', paralysis: 'PAR', sleep: 'SLP', freeze: 'FRZ',
};

/** Roster sprite with a hover tooltip naming the species (the img already carries alt=name). */
const rosterSprite = (species: string) => {
  const img = spriteImg(species, 'front', 'sprite gspr');
  img.title = DEX.species[species]?.name ?? species;
  return img;
};

const money = (n: number) => `$${n.toLocaleString('en-US')}`;

/** One member of the player's team with its live gauntlet state (HP pill, PP, status).
 *  While the shop is open the cards double as the member-target selector. */
function memberView(m: GauntletMemberView, opts: { pickable: boolean; selected: boolean; onPick: () => void }) {
  const pct = Math.max(0, Math.min(100, Math.round((100 * m.hp) / m.maxHp)));
  const cls = pct === 0 ? 'bad' : pct <= 25 ? 'low' : pct <= 50 ? 'mid' : '';
  return h('div', {
    class: `gmember${m.fainted ? ' fainted' : ''}${opts.pickable ? ' pickable' : ''}${opts.selected ? ' sel' : ''}`,
    'data-species': m.species,
    title: opts.pickable ? `Buy for ${m.name}` : undefined,
    onclick: opts.pickable ? opts.onPick : undefined,
  },
  spriteImg(m.species, 'front'),
  h('div', { class: 'gmemberinfo' },
    h('div', { class: 'small' }, h('b', null, m.name),
      m.fainted ? h('span', { class: 'err' }, ' · fainted') : m.status ? h('span', { class: 'badge gstatus' }, STATUS_LABEL[m.status] ?? m.status) : null),
    h('div', { class: 'hpbar', title: `${m.hp}/${m.maxHp} HP` }, h('i', { class: cls, style: `width:${pct}%` })),
    h('div', { class: 'muted tiny' }, `${m.hp}/${m.maxHp} HP · PP ${m.pp.join('/')}`)));
}

/** Which member the shop defaults to: the one that needs help most (fainted → hurt → dry PP). */
function firstNeedy(team: GauntletView['team']) {
  const fainted = team.findIndex((m) => m.fainted);
  if (fainted >= 0) return fainted;
  const hurt = team.findIndex((m) => !m.fainted && (m.hp < m.maxHp || m.status !== null));
  if (hurt >= 0) return hurt;
  const dry = team.findIndex((m) => !m.fainted && m.pp.some((p, j) => p < DEX.moves[m.moves[j]].pp));
  return dry >= 0 ? dry : 0;
}

/** Client-side mirror of the server's effect rules, so useless buys are disabled before they are sent. */
function itemValidFor(item: ShopItem, m: GauntletMemberView): boolean {
  switch (item.kind) {
    case 'hp': return !m.fainted && (m.hp < m.maxHp || (item.cures !== undefined && m.status !== null));
    case 'pp': return !m.fainted && m.pp.some((p, j) => p < DEX.moves[m.moves[j]].pp);
    case 'status': return !m.fainted && m.status !== null && (!item.cures || item.cures === m.status);
    case 'revive': return m.fainted;
  }
}

/** One mart shelf: a section header and its item cards. */
function shelf(kind: ShopItem['kind'], card: (item: ShopItem) => HTMLElement) {
  const section = SHOP_SECTIONS.find((s) => s.id === kind)!;
  const items = SHOP_CATALOG_LIST.filter((i) => i.kind === kind);
  if (!items.length) return null;
  return h('div', { class: 'martsection' },
    h('h4', null, section.title),
    h('div', { class: 'shopitems' }, items.map(card)));
}

/** The between-battles mart: budget meter, wallet, shelved catalog acting on the selected member. */
function shopPanel(app: App, g: GauntletView) {
  const s = g.shop!;
  const left = s.cap - s.spent;
  const pick = app.gauntletPick !== null && app.gauntletPick < g.team.length ? app.gauntletPick : firstNeedy(g.team);
  app.gauntletPick = pick;
  const target = g.team[pick];
  const send = (m: { t: 'challengeBuy'; item: ShopItem['id']; member: number; move?: number }) => {
    if (!app.socket) return;
    app.socket.send(m);
  };

  const meter = h('div', { class: 'shopmeter', title: `${money(s.spent)} of ${money(s.cap)} spent this run` },
    h('i', { style: `width:${Math.min(100, Math.round((100 * s.spent) / s.cap))}%` }));

  const card = (item: ShopItem) => {
    const overBudget = item.price > left;
    const tooPoor = item.price > s.wallet;
    const buy = (label: string, onclick: () => void, valid: boolean, title: string) => h('button', {
      class: 'buy', disabled: overBudget || tooPoor || !valid, title,
      onclick,
    }, label);
    const reason = overBudget ? `Over the ${money(s.cap)} run budget` : tooPoor ? `The wallet holds ${money(s.wallet)}` : 'No effect on this creature';
    const actions: ReturnType<typeof h>[] = [];
    if (item.kind === 'pp' && item.scope === 'one') {
      // One Ether refills exactly one move: the card lists the selected member's moves with their PP.
      target.moves.forEach((mv, j) => {
        const max = DEX.moves[mv].pp;
        const cur = target.fainted ? max : target.pp[j];
        const valid = !target.fainted && cur < max;
        const blocked = overBudget || tooPoor || !valid;
        actions.push(buy(
          `${DEX.moves[mv].name} · ${cur}/${max} PP`,
          () => send({ t: 'challengeBuy', item: 'ether', member: pick, move: j }),
          valid,
          blocked ? reason : `Fill ${DEX.moves[mv].name} — ${money(item.price)}`));
      });
    } else {
      const valid = itemValidFor(item, target);
      actions.push(buy(
        `Buy for ${target.name}`,
        () => send({ t: 'challengeBuy', item: item.id, member: pick }),
        valid,
        overBudget || tooPoor || !valid ? reason : `${item.effect} (${money(item.price)})`));
    }
    return h('div', { class: 'shopitem', 'data-item': item.id },
      h('div', { class: 'sihead' },
        shopIcon(item.id),
        h('b', null, item.name),
        h('span', { class: 'price' }, money(item.price))),
      h('p', { class: 'muted tiny' }, item.effect),
      h('div', { class: 'sibuy' }, actions));
  };

  return h('div', { class: 'panel gshop', id: 'gauntlet-shop' },
    h('div', { class: 'phead' },
      h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
      h('h3', { class: 'grow' }, 'Field Mart'),
      h('span', { class: 'shopwallet' }, `Wallet ${money(s.wallet)}`)),
    h('div', { class: 'muted small', id: 'shop-budget' }, `${money(s.spent)} of ${money(s.cap)} spent this run · ${money(left)} left`),
    meter,
    h('p', { class: 'muted tiny' }, 'Tap a creature above, then buy: the effect applies right away, before the next battle.'),
    SHOP_SECTIONS.map((sec) => shelf(sec.id, card)));
}

/** The pre-run shop space (Medium/Hard only, entered from the lobby before the run starts):
 *  total money, the run's spend budget and the mart's shelves with prices. Buying itself opens
 *  between battles — a fresh team has nothing to fix yet. */
export function renderGauntletPrep(app: App) {
  const p = app.prep;
  if (!p) {
    return h('div', null, backButton(app), h('div', { class: 'panel' }, h('h2', null, 'Elite challenges'),
      h('p', { class: 'muted' }, 'No challenge is being prepared. Pick one in the lobby.')));
  }
  const ch = CHALLENGES.find((c) => c.id === p.challengeId);
  const info = GAUNTLET_DIFFICULTIES[p.difficulty];
  const wallet = h('span', { class: 'shopwallet', id: 'prep-wallet' },
    h('span', { class: 'muted small' }, 'Wallet '),
    '…');
  api.wallet().then((r) => { wallet.lastChild!.textContent = money(r.balance); }).catch(() => { wallet.lastChild!.textContent = 'unavailable'; });
  const priceCard = (item: ShopItem) => h('div', { class: 'shopitem', 'data-item': item.id },
    h('div', { class: 'sihead' },
      shopIcon(item.id),
      h('b', null, item.name),
      h('span', { class: 'price' }, money(item.price))),
    h('p', { class: 'muted tiny' }, item.effect));
  return h('div', null,
    h('div', { class: 'row' },
      backButton(app), h('h2', { class: 'grow' }, `${ch?.name ?? p.challengeId} · ${info.name}`)),
    h('div', { class: 'panel gshop', id: 'gauntlet-prep' },
      h('div', { class: 'phead' },
        h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
        h('h3', { class: 'grow' }, 'Field Mart'),
        wallet),
      h('div', { class: 'muted small', id: 'prep-budget' }, `${money(RUN_BUDGET[p.difficulty])} to spend on this run · ${info.name}`),
      h('div', { class: 'shopmeter' }, h('i', { style: 'width:0%' })),
      h('p', { class: 'muted tiny' }, `${ch?.opponents.length ?? '?'} battles with one team. Your team starts fresh, so buying opens between battles — after each won battle. A loss ends the run.`),
      h('p', { class: 'muted small' }, info.rule),
      SHOP_SECTIONS.map((sec) => shelf(sec.id, priceCard)),
      h('button', {
        id: 'btn-prep-begin', style: 'margin-top:10px', disabled: !app.selectedTeam,
        onclick: () => app.socket?.send({ t: 'challengeStart', challengeId: p.challengeId, difficulty: p.difficulty, teamId: app.selectedTeam! }),
      }, 'Begin the challenge')));
}

/** The gauntlet run screen: ladder (✓ / ▶ / dimmed), own team state, shop between battles, results. */
export function renderGauntlet(app: App) {
  const g = app.gauntlet;
  if (!g) {
    return h('div', null, backButton(app), h('div', { class: 'panel' }, h('h2', null, 'Elite challenges'),
      h('p', { class: 'muted' }, 'No gauntlet is running right now. Pick one in the lobby.')));
  }

  // Ladder: done ✓ (their team is revealed) / current ▶ / upcoming dimmed (teams stay hidden).
  // The trainer portrait comes from the challenge data (display-only; the protocol view is untouched).
  const chData = CHALLENGES.find((c) => c.id === g.challengeId);
  const imageFor = (name: string, i: number) =>
    (chData?.opponents.find((o) => o.name === name) ?? chData?.opponents[i])?.image;
  const ladder = h('ol', { class: 'gladder grun' }, g.opponents.map((o, i) => {
    const beaten = i < g.index;
    return h('li', {
      class: `${o.champion ? 'champ' : ''} ${beaten ? 'done' : i === g.index ? 'current' : 'next'}`,
    },
    h('span', { class: 'gstep' }, beaten ? '✓' : i === g.index ? '▶' : `${i + 1}`),
    h('div', { class: 'grow' },
      h('div', { class: 'gwho' },
        trainerImg(imageFor(o.name, i), o.name),
        h('span', { class: 'gwhonames' },
          h('b', null, o.name),
          h('span', { class: 'muted small' }, o.title))),
      // Surprise rule: a beaten trainer's team is revealed here; upcoming teams stay hidden.
      beaten ? h('div', { class: 'gmon greveal' },
        h('span', { class: 'muted tiny greveal-label' }, 'revealed team'),
        o.species.map((s) => rosterSprite(s))) : null));
  }));

  const head = h('div', { class: 'row' },
    backButton(app), h('h2', { class: 'grow' }, `${g.challengeName} · ${GAUNTLET_DIFFICULTIES[g.difficulty].name}`));

  // The shop is open between battles on Medium/Hard: the member cards become the target selector.
  const shopOpen = !!g.shop && !g.battleId;
  const teamPanel = h('div', { class: 'panel' },
    h('h3', null, 'Your team'),
    h('div', { class: 'gteam', id: 'gauntlet-team' }, g.team.map((m, i) =>
      memberView(m, {
        pickable: shopOpen,
        selected: shopOpen && i === (app.gauntletPick ?? firstNeedy(g.team)),
        onPick: () => { app.gauntletPick = i; app.show('gauntlet'); },
      }))));

  const ladderPanel = h('div', { class: 'panel' },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, `Battle ${Math.min(g.index + 1, g.opponents.length)} of ${g.opponents.length}`),
      h('span', { class: 'muted small' }, `${g.battlesWon} won`)),
    ladder,
    g.restore ? h('p', { class: 'restore', id: 'restore-summary' }, g.restore) : null,
    !app.gauntletOver && !g.battleId ? h('button', { id: 'btn-gauntlet-next', onclick: () => app.socket?.send({ t: 'challengeNext' }) },
      `Start battle ${Math.min(g.index + 1, g.opponents.length)}`) : null);

  if (app.gauntletOver) {
    const win = app.gauntletOver.won;
    return h('div', null, head,
      h('div', { class: `panel gover ${win ? 'victory' : 'defeat'}`, id: 'gauntlet-over' },
        h('h2', { class: win ? 'ok' : 'err' }, win ? `You conquered the ${g.challengeName}!` : 'The run is over.'),
        h('p', null, win
          ? `All ${g.battlesWon} opponents fell on ${GAUNTLET_DIFFICULTIES[g.difficulty].name}. The hall of fame remembers you.`
          : app.gauntletOver.reason === 'forfeit'
            ? 'You left the gauntlet — the run was abandoned.'
            : 'You lost the gauntlet. The Elite Four remains unbroken... for now.'),
        h('p', { class: 'muted small' }, `Battles won: ${g.battlesWon} of ${g.opponents.length}.`),
        win ? null : h('p', { class: 'muted small' }, 'Retry from battle 1: re-pick difficulty and team, then start again.'),
        h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { id: 'btn-gauntlet-lobby', onclick: () => app.show('lobby') }, 'Back to lobby'))),
      ladderPanel, teamPanel);
  }

  if (g.battleId) {
    // A battle is live: the battle screen owns the interaction; this is only a safety view.
    return h('div', null, head, ladderPanel, teamPanel,
      h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Battle in progress — switch to the battle view.')));
  }
  const shopBit = g.shop ? shopPanel(app, g)
    : g.difficulty === 'easy'
      ? h('p', { class: 'muted small', id: 'shop-easy' }, 'Easy: your team is restored for free between battles — there is no shop.')
      : h('p', { class: 'muted small', id: 'shop-later' }, 'The field shop opens after each won battle, once your team has something to fix.');
  return h('div', null, head, ladderPanel, teamPanel, shopBit,
    h('p', { class: 'muted small' }, 'Leaving this screen keeps the run: come back any time between battles.'));
}
