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

/** One member of the player's team with its live gauntlet state (HP pill, PP, status). */
function memberView(m: GauntletMemberView) {
  const pct = Math.max(0, Math.min(100, Math.round((100 * m.hp) / m.maxHp)));
  const cls = pct === 0 ? 'bad' : pct <= 25 ? 'low' : pct <= 50 ? 'mid' : '';
  return h('div', { class: `gmember${m.fainted ? ' fainted' : ''}`, 'data-species': m.species },
    spriteImg(m.species, 'front'),
    h('div', { class: 'gmemberinfo' },
      h('div', { class: 'small' }, h('b', null, m.name),
        m.fainted ? h('span', { class: 'err' }, ' · fainted') : m.status ? h('span', { class: 'badge gstatus' }, STATUS_LABEL[m.status] ?? m.status) : null),
      h('div', { class: 'hpbar', title: `${m.hp}/${m.maxHp} HP` }, h('i', { class: cls, style: `width:${pct}%` })),
      h('div', { class: 'muted tiny' }, `${m.hp}/${m.maxHp} HP · PP ${m.pp.join('/')}`)));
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

const cartTotal = (app: App) => app.cart.reduce((sum, e) => sum + SHOP_CATALOG[e.item].price, 0);

function addToCart(app: App, entry: ShopCartEntry, icon: HTMLElement) {
  app.cart.push(entry);
  app.cartFlash = app.cart.length - 1;
  flyToCart(icon);
  app.show(app.prep && !app.gauntlet ? 'prep' : 'gauntlet');
}

function removeFromCart(app: App, entry: ShopCartEntry, row: HTMLElement) {
  row.classList.add('out');
  setTimeout(() => {
    const idx = app.cart.indexOf(entry);
    if (idx >= 0) app.cart.splice(idx, 1);
    app.cartFlash = null;
    app.show(app.prep && !app.gauntlet ? 'prep' : 'gauntlet');
  }, 170);
}

/** The shopping-cart box: entries with their own remove buttons, plus the running total. */
function cartBox(app: App, opts: { cap: number; spent?: number; apply?: { label: (total: number) => string; title: string } }) {
  const spent = opts.spent ?? 0;
  const total = cartTotal(app);
  const committed = spent + total;
  const rows = app.cart.map((entry, i) => {
    const item = SHOP_CATALOG[entry.item];
    return h('div', { class: `cartitem${i === app.cartFlash ? ' just' : ''}`, 'data-item': entry.item },
      shopIcon(entry.item, 'micon cicon'),
      h('span', { class: 'cgrow' },
        h('b', null, item.name),
        h('div', { class: 'muted tiny' }, item.effect)),
      h('span', { class: 'price' }, money(item.price)),
      h('button', {
        class: 'ghost small cartx', title: 'Remove from cart', 'aria-label': `Remove ${item.name} from the cart`,
        onclick: (ev: Event) => removeFromCart(app, entry, (ev.currentTarget as HTMLElement).closest('.cartitem') as HTMLElement),
      }, '✕'));
  });
  if (app.cartFlash !== null) app.cartFlash = null; // the animation class is on the row now
  return h('div', { class: 'cartbox', id: 'gauntlet-cart' },
    h('div', { class: 'row' },
      h('b', { class: 'grow' }, `🛒 Cart (${app.cart.length})`),
      h('span', { class: 'shopwallet' }, `${money(committed)} of ${money(opts.cap)} committed`)),
    app.cart.length ? h('div', { class: 'cartlist' }, rows)
      : h('p', { class: 'muted tiny' }, 'The cart is empty — add items from the shelves below.'),
    opts.apply
      ? h('button', { id: 'btn-cart-apply', disabled: !app.cart.length, title: opts.apply.title, onclick: () => app.checkoutCart() },
          app.cart.length ? opts.apply.label(total) : opts.apply.label(0))
      : h('p', { class: 'muted tiny' }, 'You can stock these after your first won battle.'));
}

/** One mart shelf: a section header and its item cards. */
function shelf(kind: ShopItem['kind'], card: (item: ShopItem, icon: HTMLElement) => HTMLElement) {
  const section = SHOP_SECTIONS.find((s) => s.id === kind)!;
  const items = SHOP_CATALOG_LIST.filter((i) => i.kind === kind);
  if (!items.length) return null;
  return h('div', { class: 'martsection' },
    h('h4', null, section.title),
    h('div', { class: 'shopitems' }, items.map((item) => card(item, shopIcon(item.id)))));
}

/** The between-battles mart: budget meter, cart, shelves. The cart lives on the client — add
 *  and remove freely, then stock it as the run's battle inventory in one go. Stocked items are
 *  used DURING battle as their user's turn action (target and move picked right then). */
function shopPanel(app: App, g: GauntletView) {
  const s = g.shop!;
  const committed = () => s.spent + cartTotal(app);
  const left = s.cap - committed();
  const meter = h('div', { class: 'shopmeter', title: `${money(committed())} of ${money(s.cap)} committed this run` },
    h('i', { style: `width:${Math.min(100, Math.round((100 * committed()) / s.cap))}%` }));
  const stocked = s.inventory.length
    ? h('p', { class: 'muted tiny', id: 'stocked-items' },
        `Stocked for battle: ${s.inventory.map((e) => SHOP_CATALOG[e.item].name).join(', ')}. They are used as turn actions in your next battle.`)
    : null;

  const card = (item: ShopItem, icon: HTMLElement) => {
    const overBudget = committed() + item.price > s.cap;
    return h('div', { class: 'shopitem', 'data-item': item.id },
      h('div', { class: 'sihead' },
        icon,
        h('b', null, item.name),
        h('span', { class: 'price' }, money(item.price))),
      h('p', { class: 'muted tiny' }, item.effect),
      h('div', { class: 'sibuy' }, h('button', {
        class: 'buy', disabled: overBudget,
        title: overBudget ? `Over the ${money(s.cap)} run budget` : `${item.effect} — used in battle, it takes the user's turn`,
        onclick: () => addToCart(app, { item: item.id }, icon),
      }, '+ Add to cart')));
  };

  return h('div', { class: 'panel gshop', id: 'gauntlet-shop' },
    h('div', { class: 'phead' },
      h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
      h('h3', { class: 'grow' }, 'Field Mart'),
      h('span', { class: 'shopwallet' }, `${money(committed())} of ${money(s.cap)}`)),
    h('div', { class: 'muted small', id: 'shop-budget' }, `${money(committed())} of ${money(s.cap)} committed this run · ${money(Math.max(0, left))} left`),
    meter,
    cartBox(app, {
      cap: s.cap, spent: s.spent,
      apply: { label: (t) => `Stock for battle — ${money(t)}`, title: 'Stock the whole cart for your next battle (they are used as turn actions)' },
    }),
    stocked,
    h('p', { class: 'muted tiny' }, 'Add items to the cart, remove any you change your mind about, then stock them. In battle, the Items button (blocked when nothing is stocked) lets a creature use one instead of a move.'),
    SHOP_SECTIONS.map((sec) => shelf(sec.id, card)));
}

/** The pre-run shop space (Medium/Hard only, entered from the lobby before the run starts):
 *  the run's fixed money, the mart's shelves, and the cart you can already fill — it carries
 *  into the run and is stocked after the first won battle. */
export function renderGauntletPrep(app: App) {
  const p = app.prep;
  if (!p) {
    return h('div', null, backButton(app), h('div', { class: 'panel' }, h('h2', null, 'Elite challenges'),
      h('p', { class: 'muted' }, 'No challenge is being prepared. Pick one in the lobby.')));
  }
  const ch = CHALLENGES.find((c) => c.id === p.challengeId);
  const info = GAUNTLET_DIFFICULTIES[p.difficulty];
  const card = (item: ShopItem, icon: HTMLElement) => {
    const overBudget = cartTotal(app) + item.price > RUN_BUDGET[p.difficulty];
    return h('div', { class: 'shopitem', 'data-item': item.id },
      h('div', { class: 'sihead' },
        icon,
        h('b', null, item.name),
        h('span', { class: 'price' }, money(item.price))),
      h('p', { class: 'muted tiny' }, item.effect),
      h('div', { class: 'sibuy' }, h('button', {
        class: 'buy', disabled: overBudget,
        title: overBudget ? `Over the ${money(RUN_BUDGET[p.difficulty])} run budget` : `${item.effect} — used in battle, it takes the user's turn`,
        onclick: () => addToCart(app, { item: item.id }, icon),
      }, '+ Add to cart')));
  };
  return h('div', null,
    h('div', { class: 'row' },
      backButton(app), h('h2', { class: 'grow' }, `${ch?.name ?? p.challengeId} · ${info.name}`)),
    h('div', { class: 'panel gshop', id: 'gauntlet-prep' },
      h('div', { class: 'phead' },
        h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
        h('h3', { class: 'grow' }, 'Field Mart'),
        h('span', { class: 'shopwallet', id: 'prep-budget' }, `${money(RUN_BUDGET[p.difficulty])} for this run`)),
      h('div', { class: 'muted small', id: 'prep-budget-line' }, `You will have ${money(RUN_BUDGET[p.difficulty])} to spend on this run · ${info.name}`),
      h('div', { class: 'shopmeter' }, h('i', { style: `width:${Math.min(100, Math.round((100 * cartTotal(app)) / RUN_BUDGET[p.difficulty]))}%` })),
      cartBox(app, { cap: RUN_BUDGET[p.difficulty] }),
      h('p', { class: 'muted tiny' }, `${ch?.opponents.length ?? '?'} battles with one team. The money is fixed for the whole run: fill your cart now or between battles, and stock it after each won battle. Items are used during battle — a creature spends its turn using one. A loss ends the run, and unspent money is left behind.`),
      h('p', { class: 'muted small' }, info.rule),
      SHOP_SECTIONS.map((sec) => shelf(sec.id, card)),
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
  const teamPanel = h('div', { class: 'panel' },
    h('h3', null, 'Your team'),
    h('div', { class: 'gteam', id: 'gauntlet-team' }, g.team.map(memberView)));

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
      : h('p', { class: 'muted small', id: 'shop-later' }, 'The Field Mart opens after each won battle.');
  return h('div', null, head, ladderPanel, teamPanel, shopBit,
    h('p', { class: 'muted small' }, 'Leaving this screen keeps the run: come back any time between battles.'));
}
