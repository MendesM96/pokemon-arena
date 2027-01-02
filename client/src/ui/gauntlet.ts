import { CHALLENGES, FULL_DEX, GAUNTLET_DIFFICULTIES, GAUNTLET_DIFFICULTY_LIST, SHOP_CATALOG, SHOP_CATALOG_LIST, SHOP_SECTIONS, runBudget, type GauntletMemberView, type GauntletView, type ShopCartEntry, type ShopInventoryEntry, type ShopItem } from '@arena/shared';
import { shopIcon, spriteImg, trainerImg } from '../sprites';
import { backButton, type App } from './app';
import { h, mount } from './h';

const STATUS_LABEL: Record<string, string> = {
  burn: 'BRN', poison: 'PSN', paralysis: 'PAR', sleep: 'SLP', freeze: 'FRZ',
};

/** Roster sprite with a hover tooltip naming the species (the img already carries alt=name). */
const rosterSprite = (species: string) => {
  const img = spriteImg(species, 'front', 'sprite gspr');
  img.title = FULL_DEX.species[species]?.name ?? species;
  return img;
};

const money = (n: number) => `$${n.toLocaleString('en-US')}`;

/** The run screen's mirror of the engine's between-battle item rules (the Field bag grays out
 *  picks that would do nothing; the server re-validates with the same rules before applying).
 *  `move` is only needed to check a single Ether slot; without it any move counts. */
function bagItemValid(item: ShopItem, m: GauntletMemberView, move?: number): boolean {
  if (item.kind === 'revive') return m.fainted;
  if (m.fainted) return false;
  if (item.kind === 'hp') {
    return m.hp < m.maxHp || (item.cures !== undefined && m.status !== null);
  }
  if (item.kind === 'pp') {
    const full = (j: number) => m.pp[j] >= FULL_DEX.moves[m.moves[j]].pp;
    if (item.scope === 'one') {
      return move === undefined ? m.pp.some((_, j) => !full(j)) : move >= 0 && move < m.moves.length && !full(move);
    }
    return m.pp.some((_, j) => !full(j));
  }
  if (item.kind === 'status') return m.status !== null && (!item.cures || item.cures === m.status);
  return false;
}

/** One member of the player's team with its live gauntlet state (HP pill, PP, status).
 *  `reorderable` rows get a drag handle behavior (see wireReorder); `lead` shows the LEAD tag. */
function memberView(m: GauntletMemberView, i: number, reorderable: boolean, lead = reorderable && i === 0) {
  const pct = Math.max(0, Math.min(100, Math.round((100 * m.hp) / m.maxHp)));
  const cls = pct === 0 ? 'bad' : pct <= 25 ? 'low' : pct <= 50 ? 'mid' : '';
  return h('div', { class: `gmember${m.fainted ? ' fainted' : ''}${reorderable ? ' reorderable' : ''}`, 'data-idx': i, 'data-species': m.species },
    spriteImg(m.species, 'front'),
    h('div', { class: 'gmemberinfo' },
      h('div', { class: 'small' }, h('b', null, m.name),
        lead ? h('span', { class: 'badge glead', title: 'Leads the next battle' }, 'LEAD') : null,
        m.fainted ? h('span', { class: 'err' }, ' · fainted') : m.status ? h('span', { class: 'badge gstatus' }, STATUS_LABEL[m.status] ?? m.status) : null),
      h('div', { class: 'hpbar', title: `${m.hp}/${m.maxHp} HP` }, h('i', { class: cls, style: `width:${pct}%` })),
      h('div', { class: 'muted tiny' }, `${m.hp}/${m.maxHp} HP · PP ${m.pp.join('/')}`)));
}

/** Long-press drag reordering for the run screen's team panel — the team editor's slot drag
 *  (feat/slot-dragdrop) adapted to the `.gmember` rows. Pointer Events only, so mouse and
 *  finger run the exact same gesture: press-and-hold ~250ms picks the row up (a quick press
 *  does nothing — rows have no tap action), movement past a small slop before the hold ends
 *  the hold so the page still scrolls, and dropping onto another row moves the creature there
 *  (insert semantics). The permutation is sent to the server, which permutes members and the
 *  carried state together and echoes `challengeState`; until then the list stays as-is. */
function wireReorder(listEl: HTMLElement, app: App) {
  const HOLD_MS = 250;
  const SLOP_PX = 10;
  type RowDrag = {
    pointerId: number; from: number;
    startX: number; startY: number; grabDX: number; grabDY: number;
    timer: number | null; picked: boolean; ghost: HTMLElement | null; over: number | null;
  };
  let drag: RowDrag | null = null;
  /** Set on pickup, cleared by the next click (swallowed in the capture phase): the click that
   *  trails a completed drag must not reach the team panel's other handlers (the Field bag). */
  let dragConsumed = false;

  /** Row index under a viewport point, or null when the point is not on a row. */
  const rowAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('.gmember[data-idx]') as HTMLElement | null;
    return el ? Number(el.dataset.idx) : null;
  };

  const endHold = (rec: RowDrag) => {
    if (rec.timer !== null) { clearTimeout(rec.timer); rec.timer = null; }
  };

  const pickUp = (rec: RowDrag) => {
    endHold(rec);
    const src = listEl.querySelector(`.gmember[data-idx="${rec.from}"]`) as HTMLElement | null;
    if (!src) return;
    rec.picked = true;
    dragConsumed = true;
    const r = src.getBoundingClientRect();
    rec.grabDX = rec.startX - r.left;
    rec.grabDY = rec.startY - r.top;
    const ghost = src.cloneNode(true) as HTMLElement;
    ghost.classList.remove('lifted', 'drop-target');
    ghost.classList.add('drag-ghost');
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    ghost.style.transform = `translate(${rec.startX - rec.grabDX}px, ${rec.startY - rec.grabDY}px) scale(1.03)`;
    document.body.appendChild(ghost);
    rec.ghost = ghost;
    src.classList.add('lifted');
    listEl.classList.add('reordering');
    try { listEl.setPointerCapture(rec.pointerId); } catch { /* pointer already gone: pointercancel cleans up */ }
  };

  /** Move the dragged member to `dst`'s place (it takes the target row's position, the rows
   *  in between shift by one) and ask the server to apply it. */
  const sendOrder = (from: number, dst: number) => {
    const n = app.gauntlet?.team.length ?? 0;
    const order = [...Array(n).keys()];
    order.splice(from, 1);
    order.splice(dst, 0, from);
    app.socket?.send({ t: 'challengeReorder', order });
  };

  const endDrag = (e: PointerEvent, cancelled: boolean) => {
    const rec = drag;
    if (!rec || e.pointerId !== rec.pointerId) return;
    endHold(rec);
    drag = null;
    if (!rec.picked) return; // a short press: no tap action on rows, nothing to do
    rec.ghost?.remove();
    listEl.classList.remove('reordering');
    const dst = cancelled ? null : rec.over;
    document.querySelector('.gmember.lifted')?.classList.remove('lifted');
    document.querySelector('.gmember.drop-target')?.classList.remove('drop-target');
    if (dst === null || dst === rec.from) return; // dropped outside (or back home): no change
    sendOrder(rec.from, dst);
  };

  listEl.addEventListener('pointerdown', (e) => {
    if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const row = (e.target as HTMLElement).closest('.gmember[data-idx]') as HTMLElement | null;
    if (!row) return;
    const rec: RowDrag = { pointerId: e.pointerId, from: Number(row.dataset.idx), startX: e.clientX, startY: e.clientY, grabDX: 0, grabDY: 0, timer: null, picked: false, ghost: null, over: null };
    drag = rec;
    rec.timer = window.setTimeout(() => pickUp(rec), HOLD_MS);
  });
  listEl.addEventListener('pointermove', (e) => {
    const rec = drag;
    if (!rec || e.pointerId !== rec.pointerId) return;
    if (!rec.picked) {
      // moved before the hold completed: the finger is scrolling the page, not holding
      const dx = e.clientX - rec.startX, dy = e.clientY - rec.startY;
      if (dx * dx + dy * dy > SLOP_PX * SLOP_PX) endHold(rec);
      return;
    }
    e.preventDefault();
    rec.ghost!.style.transform = `translate(${e.clientX - rec.grabDX}px, ${e.clientY - rec.grabDY}px) scale(1.03)`;
    const over = rowAt(e.clientX, e.clientY);
    if (over !== rec.over) {
      if (rec.over !== null) document.querySelector('.gmember.drop-target')?.classList.remove('drop-target');
      rec.over = over === rec.from ? null : over;
      if (rec.over !== null) document.querySelector(`.gmember[data-idx="${rec.over}"]`)?.classList.add('drop-target');
    }
  });
  listEl.addEventListener('pointerup', (e) => endDrag(e, false));
  listEl.addEventListener('pointercancel', (e) => endDrag(e, true));
  // A click trailing a completed drag is swallowed before the row's other handlers see it.
  listEl.addEventListener('click', (e) => {
    if (!dragConsumed) return;
    dragConsumed = false;
    e.stopPropagation();
  }, true);
  // Touch scroll lock during an active drag: the hold began while the finger was still, so
  // no scroll was underway — preventing the first touchmove keeps the page still for the
  // whole gesture (touch-action cannot be changed once a gesture has started).
  listEl.addEventListener('touchmove', (e) => { if (drag?.picked) e.preventDefault(); }, { passive: false });
  // The long-press must not pop the touch callout / context menu mid-drag.
  listEl.addEventListener('contextmenu', (e) => { if (drag?.picked) e.preventDefault(); });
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

/** The cart holds one line per item id: repeated picks merge into that line and bump its
 *  `qty` counter (the server validates and expands quantities at checkout). */
const cartTotal = (app: App) => app.cart.reduce((sum, e) => sum + SHOP_CATALOG[e.item].price * (e.qty ?? 1), 0);
const cartUnits = (app: App) => app.cart.reduce((sum, e) => sum + (e.qty ?? 1), 0);

function addToCart(app: App, entry: ShopCartEntry, icon: HTMLElement, repaint?: () => void) {
  const line = app.cart.find((e) => e.item === entry.item);
  if (line) line.qty = (line.qty ?? 1) + 1; // a repeated pick: bump the counter, no new row
  else app.cart.push({ ...entry, qty: 1 });
  app.cartFlash = app.cart.findIndex((e) => e.item === entry.item);
  flyToCart(icon);
  // In-place repaint keeps the page where the user was; a full show() would scroll to the top.
  repaint ? repaint() : app.show(app.prep && !app.gauntlet ? 'prep' : 'gauntlet');
}

/** Removes ONE unit of the line (the counter drops; the row goes when it reaches 0).
 *  Only reachable from the pre-run prep shop — between battles the cart is add-only. */
function removeFromCart(app: App, entry: ShopCartEntry, row: HTMLElement, repaint?: () => void) {
  const repaintCart = () => (repaint ? repaint() : app.show(app.prep && !app.gauntlet ? 'prep' : 'gauntlet'));
  if ((entry.qty ?? 1) > 1) {
    entry.qty = (entry.qty ?? 1) - 1;
    app.cartFlash = null;
    return repaintCart();
  }
  row.classList.add('out');
  setTimeout(() => {
    const idx = app.cart.indexOf(entry);
    if (idx >= 0) app.cart.splice(idx, 1);
    app.cartFlash = null;
    repaintCart();
  }, 170);
}

/** The shopping-cart box: one line per item with its unit counter, plus the running total.
 *  `removable` (the pre-run prep shop only) shows per-line remove buttons — between battles
 *  the cart is add-only: what's in it can simply be left unstocked by not checking out.
 *  `collapsible` lets the player fold the cart away to focus on the shelves (the header keeps
 *  the unit count and the committed total; the state lives on the app, so repaints keep it).
 *  Changes repaint through `repaint` (the surrounding panel, in place — no scroll jump). */
function cartBox(app: App, opts: { cap: number; spent?: number; apply?: { label: (total: number) => string; title: string }; removable?: boolean; collapsible?: boolean }, repaint?: () => void) {
  const spent = opts.spent ?? 0;
  const total = cartTotal(app);
  const committed = spent + total;
  const open = !opts.collapsible || app.cartOpen;
  const rows = app.cart.map((entry, i) => {
    const item = SHOP_CATALOG[entry.item];
    const qty = entry.qty ?? 1;
    return h('div', { class: `cartitem${i === app.cartFlash ? ' just' : ''}`, 'data-item': entry.item },
      shopIcon(entry.item, 'micon cicon'),
      h('span', { class: 'cgrow' },
        h('b', null, item.name, qty > 1 ? h('span', { class: 'cartqty', title: `${qty} of these in the cart` }, `×${qty}`) : null),
        h('div', { class: 'muted tiny' }, item.effect)),
      h('span', { class: 'price' }, money(item.price * qty)),
      opts.removable ? h('button', {
        class: 'ghost small cartx', title: 'Remove one', 'aria-label': `Remove one ${item.name} from the cart`,
        onclick: (ev: Event) => removeFromCart(app, entry, (ev.currentTarget as HTMLElement).closest('.cartitem') as HTMLElement, repaint),
      }, '✕') : null);
  });
  if (app.cartFlash !== null) app.cartFlash = null; // the animation class is on the row now
  const head = h('button', {
    class: `carthead${opts.collapsible ? '' : ' static'}`,
    'aria-expanded': String(open),
    title: opts.collapsible ? (open ? 'Hide the cart — the shelves stay put' : 'Show the cart') : undefined,
    ...(opts.collapsible ? { onclick: () => { app.cartOpen = !app.cartOpen; repaint?.(); } } : {}),
  },
    h('b', { class: 'grow' }, `🛒 Cart (${cartUnits(app)})`),
    h('span', { class: 'shopwallet' }, `${money(committed)} of ${money(opts.cap)} committed`),
    opts.collapsible ? h('span', { class: 'cartchev', 'aria-hidden': 'true' }, open ? '▾' : '▸') : null);
  return h('div', { class: 'cartbox', id: 'gauntlet-cart' },
    head,
    open ? h('div', { class: 'cartbody' },
      app.cart.length ? h('div', { class: 'cartlist' }, rows)
        : h('p', { class: 'muted tiny' }, 'The cart is empty — add items from the shelves below.'),
      opts.removable ? null
        : h('p', { class: 'muted tiny' }, 'The cart is add-only between battles — items can be removed only before the run starts (in the prep shop).'),
      opts.apply
        ? h('button', { id: 'btn-cart-apply', disabled: !app.cart.length, title: opts.apply.title, onclick: () => app.checkoutCart() },
            app.cart.length ? opts.apply.label(total) : opts.apply.label(0))
        : h('p', { class: 'muted tiny' }, 'The cart is stocked for battle 1 when you begin the challenge.')) : null);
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
 *  used DURING battle as their user's turn action (target and move picked right then). Cart
 *  changes repaint the panel IN PLACE, so the page never scrolls away. */
function shopPanel(app: App, g: GauntletView): HTMLElement {
  const host = h('div', { id: 'gauntlet-shop' });
  const paint = () => mount(host, panel());
  const panel = () => {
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
          onclick: () => addToCart(app, { item: item.id }, icon, paint),
        }, '+ Add to cart')));
    };

    return h('div', { class: 'panel gshop' },
      h('div', { class: 'phead' },
        h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
        h('h3', { class: 'grow' }, 'Field Mart'),
        h('span', { class: 'shopwallet' }, `${money(committed())} of ${money(s.cap)}`)),
      h('div', { class: 'muted small', id: 'shop-budget' }, `${money(committed())} of ${money(s.cap)} committed this run · ${money(Math.max(0, left))} left`),
      meter,
      cartBox(app, {
        cap: s.cap, spent: s.spent, collapsible: true,
        apply: { label: (t) => `Stock for battle — ${money(t)}`, title: 'Stock the whole cart for your next battle (they are used as turn actions)' },
      }, paint),
      stocked,
      h('p', { class: 'muted tiny' }, 'Add items to the cart, remove any you change your mind about, then stock them. In battle, the Items button (blocked when nothing is stocked) lets a creature use one instead of a move.'),
      SHOP_SECTIONS.map((sec) => shelf(sec.id, card)));
  };
  paint();
  return host;
}

/** The pre-run shop space (Medium/Hard only, entered from the lobby before the run starts):
 *  the run's fixed money, the mart's shelves, and the cart you can already fill — it carries
 *  into the run and is stocked for battle 1 when the challenge begins. Cart changes repaint the
 *  panel IN PLACE, so the page never scrolls away while filling the cart. */
export function renderGauntletPrep(app: App) {
  const p = app.prep;
  if (!p) {
    return h('div', null, backButton(app), h('div', { class: 'panel' }, h('h2', null, 'Elite challenges'),
      h('p', { class: 'muted' }, 'No challenge is being prepared. Pick one in the lobby.')));
  }
  const ch = CHALLENGES.find((c) => c.id === p.challengeId);
  const info = GAUNTLET_DIFFICULTIES[p.difficulty];
  // The run's money scales with the ladder (the same rule the server applies at run start).
  const budget = runBudget(p.difficulty, ch?.opponents.length ?? 0);
  const host = h('div', { id: 'gauntlet-prep' });
  const paint = () => mount(host, panel());
  const panel = () => {
    const card = (item: ShopItem, icon: HTMLElement) => {
      const overBudget = cartTotal(app) + item.price > budget;
      return h('div', { class: 'shopitem', 'data-item': item.id },
        h('div', { class: 'sihead' },
          icon,
          h('b', null, item.name),
          h('span', { class: 'price' }, money(item.price))),
        h('p', { class: 'muted tiny' }, item.effect),
        h('div', { class: 'sibuy' }, h('button', {
          class: 'buy', disabled: overBudget,
          title: overBudget ? `Over the ${money(budget)} run budget` : `${item.effect} — used in battle, it takes the user's turn`,
          onclick: () => addToCart(app, { item: item.id }, icon, paint),
        }, '+ Add to cart')));
    };
    return h('div', { class: 'panel gshop' },
      h('div', { class: 'phead' },
        h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏪'),
        h('h3', { class: 'grow' }, 'Field Mart'),
        h('span', { class: 'shopwallet', id: 'prep-budget' }, `${money(budget)} for this run`)),
      h('div', { class: 'muted small', id: 'prep-budget-line' }, `You will have ${money(budget)} to spend on this run (${money(budget / Math.max(1, ch?.opponents.length ?? 0))} per opponent) · ${info.name}`),
      h('div', { class: 'shopmeter' }, h('i', { style: `width:${Math.min(100, Math.round((100 * cartTotal(app)) / budget))}%` })),
      cartBox(app, { cap: budget, removable: true, collapsible: true }, paint),
      SHOP_SECTIONS.map((sec) => shelf(sec.id, card)),
      h('button', {
        id: 'btn-prep-begin', style: 'margin-top:10px', disabled: !app.selectedTeam,
        onclick: () => {
          if (!app.selectedTeam) return;
          // The cart is stocked for battle 1 right away; the challengeState echo confirms it
          // and clears the cart (the run screen's Field bag shows what was stocked).
          app.checkoutSent = true;
          app.socket?.send({ t: 'challengeStart', challengeId: p.challengeId, difficulty: p.difficulty, teamId: app.selectedTeam, items: app.cart.length ? app.cart : undefined });
        },
      }, 'Begin the challenge'));
  };
  const el = h('div', null,
    h('div', { class: 'row' },
      backButton(app), h('h2', { class: 'grow' }, `${ch?.name ?? p.challengeId} · ${info.name}`)),
    host);
  paint();
  return el;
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
          h('span', { class: 'muted small' }, o.title),
          o.brain === 'qwen' ? h('span', { class: 'badge gqwen', title: 'This battle is played by the Qwen 4 35B model at the run\'s AI level (offline tactics if its endpoint is down)' }, '🤖 qwen') : null)),
      // Surprise rule: a beaten trainer's team is revealed here; upcoming teams stay hidden.
      beaten ? h('div', { class: 'gmon greveal' },
        h('span', { class: 'muted tiny greveal-label' }, 'revealed team'),
        o.species.map((s) => rosterSprite(s))) : null));
  }));

  const head = h('div', { class: 'row' },
    backButton(app), h('h2', { class: 'grow' }, `${g.challengeName} · ${GAUNTLET_DIFFICULTIES[g.difficulty].name}`));

  // Between battles (or before the first) the team can be reordered by dragging: the run is
  // not in a battle and has not ended. A co-op DUO run never reorders (the panel order IS
  // the seat composition); solo co-op runs behave like any singles run.
  const coop = g.coop;
  const duo = !!coop && !coop.solo;
  const reorderable = !app.gauntletOver && !g.battleId && !duo;
  const leadNote = g.team[0]?.fainted
    ? ' The leader is fainted — the first healthy creature leads instead.'
    : '';
  // Co-op duo: two clearly separated squad panels — one per user (the seat-major interleave
  // means members 0/2/4 belong to seat 1's user and 1/3/5 to seat 2's). Each panel's first
  // healthy creature leads its user's active slot in battle.
  const squadPanel = (user: string, indexes: number[]) => h('div', { class: `coopsquad${user === app.username ? ' coopown' : ''}`, 'data-coop-user': user },
    h('b', null, `${user}${user === app.username ? ' — you' : ' — partner'}`),
    h('p', { class: 'muted tiny' }, indexes.length === 3 ? '3 creatures · one active slot' : ''),
    h('div', { class: 'gteam' }, indexes.map((i) => memberView(g.team[i], i, false, (indexes.find((k) => !g.team[k].fainted) ?? null) === i))));
  const teamRows = duo
    ? h('div', { class: 'coopgrids' },
        squadPanel(coop!.users[0], [0, 2, 4]),
        squadPanel(coop!.users[1], [1, 3, 5]))
    : h('div', { class: 'gteam' }, g.team.map((m, i) => memberView(m, i, reorderable)));
  const teamList = h('div', { class: 'gteamwrap', id: 'gauntlet-team' }, teamRows);
  if (reorderable) wireReorder(teamList.querySelector('.gteam') as HTMLElement, app);

  // Field bag: stocked consumables used directly on the team between battles (no battle turn).
  // Pick an item, then the target row; an Ether asks for the move slot. The server applies it
  // to the carried state and consumes the unit, then echoes challengeState.
  const bagHost = h('div', { id: 'gauntlet-bag' });
  const setPickable = (on: boolean) => {
    for (const r of teamList.querySelectorAll('.gmember')) r.classList.toggle('pickable', on);
  };
  const paintBag = () => { mount(bagHost, bagContent()); };
  const sendBagUse = (member: number, move?: number) => {
    const entry = app.bagItem;
    app.bagItem = null;
    app.bagTarget = null;
    setPickable(false);
    paintBag();
    if (entry) app.socket?.send({ t: 'challengeUseItem', uid: entry.uid, member, move });
  };
  const bagContent = (): HTMLElement | null => {
    if (app.gauntletOver || g.battleId || !g.inventory.length) return null;
    const entry = app.bagItem && g.inventory.some((x) => x.uid === app.bagItem!.uid) ? app.bagItem! : null;
    if (app.bagItem && !entry) { app.bagItem = null; app.bagTarget = null; setPickable(false); }
    const item = entry ? SHOP_CATALOG[entry.item] : null;
    const head = (title: string, withCancel = false) => h('div', { class: 'row' },
      h('span', { class: 'picon', 'aria-hidden': 'true' }, '🎒'),
      h('b', { class: 'grow' }, title),
      withCancel ? h('button', { class: 'ghost small', onclick: () => {
        app.bagItem = null;
        app.bagTarget = null;
        setPickable(false);
        paintBag();
      } }, 'Cancel') : null);
    // One button per stocked item (units grouped): a pick the rules reject everywhere is disabled.
    const groups = new Map<string, ShopInventoryEntry[]>();
    for (const e of g.inventory) {
      const list = groups.get(e.item) ?? [];
      list.push(e);
      groups.set(e.item, list);
    }
    if (!item) {
      return h('div', { class: 'panel gbag' },
        head(`Field bag — ${g.inventory.length} stocked`),
        h('p', { class: 'muted small' }, 'Use a stocked item on your team between battles — it does not take a battle turn.'),
        h('div', { class: 'benchgrid' }, [...groups.entries()].map(([id, list]) => {
          const it = SHOP_CATALOG[id as keyof typeof SHOP_CATALOG];
          const usable = g.team.some((m) => bagItemValid(it, m));
          return h('button', { class: 'benchbtn itembtn', disabled: !usable,
            title: usable ? `${it.effect} — pick a creature next` : `${it.name} would help nobody right now`,
            onclick: () => { app.bagItem = list[0]; app.bagTarget = null; setPickable(true); paintBag(); } },
            shopIcon(id, 'itemicon'),
            h('span', null, h('b', null, it.name, list.length > 1 ? ` ×${list.length}` : ''),
              h('br'), h('span', { class: 'small muted' }, it.effect)));
        })));
    }
    if (app.bagTarget === null) {
      return h('div', { class: 'panel gbag' },
        head(`${item.name}: pick a creature`, true),
        h('p', { class: 'muted small' }, item.effect));
    }
    const target = g.team[app.bagTarget];
    if (item.kind === 'pp' && item.scope === 'one') {
      return h('div', { class: 'panel gbag' },
        head(`${item.name} on ${target.name}: refill which move?`, true),
        h('div', { class: 'benchgrid' }, target.moves.map((mv, j) => {
          const max = FULL_DEX.moves[mv].pp;
          return h('button', { class: 'benchbtn', disabled: target.pp[j] >= max,
            title: target.pp[j] >= max ? 'That move still has full PP' : `Refill ${FULL_DEX.moves[mv].name}`,
            onclick: () => sendBagUse(app.bagTarget!, j) },
            h('b', null, FULL_DEX.moves[mv].name), h('span', { class: 'small muted' }, ` ${target.pp[j]}/${max} PP`));
        })));
    }
    return h('div', { class: 'panel gbag' }, head(`${item.name}: pick a creature`, true)); // unreachable: others sent on the row click
  };
  // The Field bag works whenever the run screen is idle (duo runs too — the bag is shared;
  // only the DRAG reordering is a solo-run affordance).
  if (!app.gauntletOver && !g.battleId && g.inventory.length) {
    teamList.addEventListener('click', (e) => {
      if (!app.bagItem) return;
      const row = (e.target as HTMLElement).closest('.gmember[data-idx]') as HTMLElement | null;
      if (!row) return;
      const member = Number(row.dataset.idx);
      const it = SHOP_CATALOG[app.bagItem.item];
      if (it.kind === 'pp' && it.scope === 'one') {
        app.bagTarget = member;
        paintBag();
        return;
      }
      sendBagUse(member);
    });
  }

  const teamPanel = h('div', { class: 'panel' },
    h('h3', null, duo ? 'Your side — two squads, one battle' : 'Your team'),
    duo
      ? h('p', { class: 'muted tiny', id: 'coop-duo-hint' },
          'Each player picks only their own slot in battle (the other is view-only). A panel\'s first healthy creature leads its slot; if a whole squad fainted, the ally fills its slot.')
      : reorderable ? h('p', { class: 'muted tiny', id: 'gauntlet-reorder-hint' },
          'Drag a creature onto another to reorder — slot 1 (LEAD) opens the next battle.', leadNote) : null,
    teamList);
  paintBag();

  const ladderPanel = h('div', { class: 'panel' },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, `Battle ${Math.min(g.index + 1, g.opponents.length)} of ${g.opponents.length}`),
      h('span', { class: 'muted small' }, `${g.battlesWon} won`)),
    ladder,
    g.restore ? h('p', { class: 'restore', id: 'restore-summary' }, g.restore) : null,
    !app.gauntletOver && !g.battleId ? h('button', { id: 'btn-gauntlet-next', onclick: () => app.socket?.send({ t: 'challengeNext' }) },
      `Start battle ${Math.min(g.index + 1, g.opponents.length)}`) : null);

  if (app.gauntletOver) {
    const win = app.gauntletOver.won;
    // The difficulties of this challenge the user had already beaten (server-recorded);
    // shown on the run-over screen so a loss still acknowledges earlier completions.
    const beaten = GAUNTLET_DIFFICULTY_LIST.filter((d) => (app.completions[g.challengeId] ?? []).includes(d));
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
        beaten.length ? h('p', { class: 'ok small', id: 'gauntlet-beaten' },
          `You already beat this at ${beaten.map((d) => GAUNTLET_DIFFICULTIES[d].name).join(' / ')}.`) : null,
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
  return h('div', null, head, ladderPanel, teamPanel, bagHost, shopBit,
    h('p', { class: 'muted small' }, 'Leaving this screen keeps the run: come back any time between battles.'));
}
