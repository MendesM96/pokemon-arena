import { CHALLENGES, DEX, GAUNTLET_DIFFICULTIES, RUN_BUDGET, SHOP_CATALOG, SHOP_CATALOG_LIST, SHOP_SECTIONS, type GauntletMemberView, type GauntletView, type ShopCartEntry, type ShopItem } from '@arena/shared';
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

/** Flies a clone of the item's sprite from its card into the cart (pure CSS transition). */
function flyToCart(icon: HTMLElement) {
  if (!(icon instanceof HTMLImageElement) || !icon.src) return;
  const cart = document.getElementById('gauntlet-cart');
  const from = icon.getBoundingClientRect();
  const to = (cart ?? document.body).getBoundingClientRect();
  const ghost = document.createElement('img');
  ghost.src = icon.src;
  ghost.alt = '';
  ghost.className = 'fly';
  ghost.style.left = `${from.left + from.width / 2 - 15}px`;
  ghost.style.top = `${from.top + from.height / 2 - 15}px`;
  document.body.appendChild(ghost);
  requestAnimationFrame(() => {
    const dx = to.left + to.width / 2 - from.left - from.width / 2;
    const dy = to.top + to.height / 2 - from.top - from.height / 2;
    ghost.style.transform = `translate(${dx}px, ${dy}px) scale(.35)`;
    ghost.style.opacity = '0';
  });
  setTimeout(() => ghost.remove(), 650);
}

/** The between-battles mart: budget meter, cart, shelved catalog acting on the selected member.
 *  The cart lives on the client — add and remove freely, then apply it to the team in one go. */
function shopPanel(app: App, g: GauntletView) {
  const s = g.shop!;
  const cartTotal = () => app.cart.reduce((sum, e) => sum + SHOP_CATALOG[e.item].price, 0);
  const committed = () => s.spent + cartTotal();
  const left = s.cap - committed();
  const pick = app.gauntletPick !== null && app.gauntletPick < g.team.length ? app.gauntletPick : firstNeedy(g.team);
  app.gauntletPick = pick;
  const target = g.team[pick];

  const addToCart = (entry: ShopCartEntry, icon: HTMLElement) => {
    app.cart.push(entry);
    app.cartFlash = app.cart.length - 1;
    flyToCart(icon);
    app.show('gauntlet');
  };
  const removeFromCart = (entry: ShopCartEntry, row: HTMLElement) => {
    row.classList.add('out');
    setTimeout(() => {
      const idx = app.cart.indexOf(entry);
      if (idx >= 0) app.cart.splice(idx, 1);
      app.cartFlash = null;
      app.show('gauntlet');
    }, 170);
  };
  const checkout = () => {
    if (!app.socket || !app.cart.length) return;
    app.checkoutSent = true; // the next challengeState confirms it and clears the cart
    app.socket.send({ t: 'challengeCheckout', items: app.cart });
  };

  const card = (item: ShopItem, icon: HTMLElement) => {
    const overBudget = committed() + item.price > s.cap;
    const buy = (label: string, onclick: () => void, valid: boolean, title: string) => h('button', {
      class: 'buy', disabled: overBudget || !valid, title,
      onclick,
    }, label);
    const reason = overBudget ? `Over the ${money(s.cap)} run budget` : 'No effect on this creature';
    const actions: ReturnType<typeof h>[] = [];
    if (item.kind === 'pp' && item.scope === 'one') {
      // One Ether refills exactly one move: the card lists the selected member's moves with their PP.
      target.moves.forEach((mv, j) => {
        const max = DEX.moves[mv].pp;
        const cur = target.fainted ? max : target.pp[j];
        const valid = !target.fainted && cur < max;
        const blocked = overBudget || !valid;
        actions.push(buy(
          `${DEX.moves[mv].name} · ${cur}/${max} PP`,
          () => addToCart({ item: 'ether', member: pick, move: j }, icon),
          valid,
          blocked ? reason : `Fill ${DEX.moves[mv].name} — ${money(item.price)}`));
      });
    } else {
      const valid = itemValidFor(item, target);
      actions.push(buy(
        '+ Add to cart',
        () => addToCart({ item: item.id, member: pick }, icon),
        valid,
        overBudget || !valid ? reason : `${item.effect} → ${target.name}`));
    }
    return h('div', { class: 'shopitem', 'data-item': item.id },
      h('div', { class: 'sihead' },
        icon,
        h('b', null, item.name),
        h('span', { class: 'price' }, money(item.price))),
      h('p', { class: 'muted tiny' }, item.effect),
      h('div', { class: 'sibuy' }, actions));
  };

  const meter = h('div', { class: 'shopmeter', title: `${money(committed())} of ${money(s.cap)} committed this run` },
    h('i', { style: `width:${Math.min(100, Math.round((100 * committed()) / s.cap))}%` }));

  const cartRows = app.cart.map((entry, i) => {
    const item = SHOP_CATALOG[entry.item];
    const member = g.team[entry.member];
    const move = entry.move !== undefined && member ? DEX.moves[member.moves[entry.move]]?.name : null;
    return h('div', { class: `cartitem${i === app.cartFlash ? ' just' : ''}`, 'data-item': entry.item, 'data-member': entry.member },
      shopIcon(entry.item, 'micon cicon'),
      h('span', { class: 'cgrow' },
        h('b', null, item.name),
        h('span', { class: 'muted small' }, ` → ${member?.name ?? '?'}`),
        move ? h('div', { class: 'muted tiny' }, move) : null),
      h('span', { class: 'price' }, money(item.price)),
      h('button', {
        class: 'ghost small cartx', title: 'Remove from cart', 'aria-label': `Remove ${item.name} from the cart`,
        onclick: (ev: Event) => removeFromCart(entry, (ev.currentTarget as HTMLElement).closest('.cartitem') as HTMLElement),
      }, '✕'));
  });
  if (app.cartFlash !== null) app.cartFlash = null; // the animation class is on the row now

  const cartBox = h('div', { class: 'cartbox', id: 'gauntlet-cart' },
    h('div', { class: 'row' },
      h('b', { class: 'grow' }, `🛒 Cart (${app.cart.length})`),
      h('span', { class: 'shopwallet' }, `${money(committed())} of ${money(s.cap)} committed`)),
    app.cart.length ? h('div', { class: 'cartlist' }, cartRows)
      : h('p', { class: 'muted tiny' }, 'The cart is empty — tap a creature above, then add items from the shelves.'),
    h('button', {
      id: 'btn-cart-apply', disabled: !app.cart.length,
      title: 'Apply the whole cart to your team now (all-or-nothing)',
      onclick: checkout,
    }, app.cart.length ? `Apply to team — ${money(cartTotal())}` : 'Apply to team'));

  return h('div', { class: 'panel gshop', id: 'gauntlet-shop' },
    h('div', { class: 'phead' },
      h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
      h('h3', { class: 'grow' }, 'Field Mart'),
      h('span', { class: 'shopwallet' }, `${money(committed())} of ${money(s.cap)}`)),
    h('div', { class: 'muted small', id: 'shop-budget' }, `${money(committed())} of ${money(s.cap)} committed this run · ${money(Math.max(0, left))} left`),
    meter,
    cartBox,
    h('p', { class: 'muted tiny' }, 'Tap a creature above, add items to the cart, remove any you change your mind about, then apply — the effects land before the next battle.'),
    SHOP_SECTIONS.map((sec) => shelf(sec.id, (item) => card(item, shopIcon(item.id)))));
}

/** The pre-run shop space (Medium/Hard only, entered from the lobby before the run starts):
 *  the run's fixed money and the mart's shelves with prices. Buying itself opens between
 *  battles — a fresh team has nothing to fix yet. */
export function renderGauntletPrep(app: App) {
  const p = app.prep;
  if (!p) {
    return h('div', null, backButton(app), h('div', { class: 'panel' }, h('h2', null, 'Elite challenges'),
      h('p', { class: 'muted' }, 'No challenge is being prepared. Pick one in the lobby.')));
  }
  const ch = CHALLENGES.find((c) => c.id === p.challengeId);
  const info = GAUNTLET_DIFFICULTIES[p.difficulty];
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
        h('span', { class: 'shopwallet', id: 'prep-budget' }, `${money(RUN_BUDGET[p.difficulty])} for this run`)),
      h('div', { class: 'muted small', id: 'prep-budget-line' }, `You will have ${money(RUN_BUDGET[p.difficulty])} to spend on this run · ${info.name}`),
      h('div', { class: 'shopmeter' }, h('i', { style: 'width:0%' })),
      h('p', { class: 'muted tiny' }, `${ch?.opponents.length ?? '?'} battles with one team. The money is fixed for the whole run: build your cart between battles, after each won battle. A loss ends the run, and unspent money is left behind.`),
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
