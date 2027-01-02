import { CUSTOM_REGION, CUSTOM_REGION_SPECIES, calcStats, DEX as BASE_DEX, FULL_DEX as DEX, filterMoveIds, GENERATIONS, MEGAS, MOVES_PER_CREATURE, NATURE_LIST, TEAM_SIZE, TYPES, genderFormeSpecies, hasGender, impliedGender, itemRejection, natureLabel, natureShort, speciesClass, speciesStatBoost, underdogBoost, underdogChangeSummary, underdogMultLabel, underdogStats, validateTeam, type MoveCategory, type MoveData, type MoveSort, type MoveTarget, type SavedTeam, type StatName, type TeamMemberSet, type TeamRules, type TypeName } from '@arena/shared';
import { ARCANA_ABILITIES, WEATHER_ABILITIES } from '@arena/shared';
import { ABILITIES as BASE_ABILITIES } from '@arena/shared';

import { api, ApiError } from '../net/api';
import { sfx } from '../sound';
import { spriteImg, itemIcon, typeBadge, TYPE_COLORS } from '../sprites';
import type { App } from './app';
import { confirmBox, h, mount, toast } from './h';
const ABILITIES = { ...BASE_ABILITIES, ...ARCANA_ABILITIES };

export const TARGET_LABEL: Record<MoveTarget, string> = {
  opponent: 'one foe', allOpponents: 'all foes', allAdjacent: 'all others', self: 'self', ally: 'ally', field: 'field', userSide: 'your side', foeSide: 'foe side', userAndAllies: 'you + ally',
};

/**
 * Move "categories" (flags with a mechanical effect here), shown as tags on move cards.
 * Plain positional/decoration flags (mirror, distance, authentic...) are not shown.
 */
const FLAG_LABEL: Record<string, { label: string; title: string }> = {
  slicing: { label: 'Slicing', title: 'Slicing move: boosted 1.5× by Sharpness' },
  punch: { label: 'Punch', title: 'Punching move: boosted 1.2× by Iron Fist' },
  bite: { label: 'Bite', title: 'Biting move: boosted 1.5× by Strong Jaw' },
  pulse: { label: 'Pulse', title: 'Pulse move: boosted 1.5× by Mega Launcher' },
  sound: { label: 'Sound', title: 'Sound move: boosted 1.3× by Punk Rock, blocked by Soundproof, Water-typed by Liquid Voice' },
  ballistics: { label: 'Ballistic', title: 'Ballistic move: blocked by Bulletproof' },
  powder: { label: 'Powder', title: 'Powder move: blocked by Overcoat, Safety Goggles and Grass types' },
  wind: { label: 'Wind', title: 'Wind move: triggers Wind Rider and Wind Power' },
  dance: { label: 'Dance', title: 'Dance move: copied by Dancer' },
  heal: { label: 'Heal', title: 'Healing move' },
  contact: { label: 'Contact', title: 'Makes contact: triggers Rocky Helmet, Long Reach and contact abilities' },
};
/** Flag tag chips for a move card. */
function moveFlags(mv: MoveData) {
  const tags = (mv.flags ?? []).filter((f) => FLAG_LABEL[f]);
  const custom = mv.custom ? h('span', { class: 'custombadge' }, 'CUSTOM') : null;
  return tags.length || custom ? h('span', { class: 'moveflags' }, custom, tags.map((f) =>
    h('span', { class: 'flag', title: FLAG_LABEL[f].title }, FLAG_LABEL[f].label))) : null;
}
/** Category pill: pairs with the type badge on the title row as the move's identity line. */
const CATEGORY_CAP: Record<MoveCategory, string> = { physical: 'Physical', special: 'Special', status: 'Status' };
/** Stat display names for the custom-mechanics preview lines. */
const STAT_LABELS: Record<StatName, string> = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };
const categoryBadge = (mv: MoveData) =>
  h('span', { class: `mv-cat ${mv.category}`, title: `${CATEGORY_CAP[mv.category]} move` }, CATEGORY_CAP[mv.category]);
/** Stats line for a move card: power / accuracy / PP / priority / target — the category lives on the title row. */
const moveStats = (mv: MoveData) =>
  `${mv.power ? `${mv.power} pow · ` : ''}${mv.accuracy === true ? '—' : mv.accuracy + '%'} acc · ${mv.pp} PP`
  + `${mv.priority ? ` · priority ${mv.priority > 0 ? '+' : ''}${mv.priority}` : ''} · ${TARGET_LABEL[mv.target]}`;
const tick = (on: boolean) => (on ? h('span', { class: 'tick' }, '✓') : null);
/** Lists with their own scrollbar, whose position must survive a repaint of the detail panel. */
const SCROLL_LISTS = ['species-grid', 'move-list', 'item-list'];

type Draft = { name: string; members: TeamMemberSet[] };
type Body = (HTMLElement | string | number | null | undefined | Body[])[];
const empty = (): TeamMemberSet => ({ species: '', moves: [], item: '' });
/**
 * Why this species cannot hold this Mega / Primal / Crowned stone, or null when it can. A
 * stone only transforms the species whose forme it triggers — held by anyone else it does
 * nothing, so the picker blocks it in place and the editor auto-clears it, like the underdog
 * rule. (Unlike the underdog check this is not gated on the custom toggle: Mega stones are
 * base-game content, displayed in every picker.)
 */
function megaStoneRejection(speciesId: string, itemId: string): string | null {
  const form = Object.values(MEGAS).find((mg) => mg.stone === itemId);
  if (!form || form.base === speciesId) return null;
  const holder = DEX.species[speciesId];
  return `Only ${DEX.species[form.base]?.name ?? form.base} can transform with ${DEX.items[itemId]?.name ?? itemId} — ${holder?.name ?? speciesId} gains nothing from it`;
}
/** Item picker tabs: '' = all. 'custom' lists the custom-mechanics items (visible while the client's custom toggle is on). */
const ITEM_TABS: { id: '' | 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega' | 'custom'; name: string }[] = [
  { id: '', name: 'All' }, { id: 'berries', name: 'Berries' }, { id: 'choice', name: 'Choice' },
  { id: 'offense', name: 'Offense' }, { id: 'defense', name: 'Defense' }, { id: 'recovery', name: 'Recovery' },
  { id: 'utility', name: 'Utility' }, { id: 'mega', name: 'Mega' }, { id: 'custom', name: 'Custom' },
];

/**
 * Scroll preservation for pick-driven re-renders. The editor repaints the detail panel by
 * replacing its DOM, which destroys the browser's scroll anchor (and any inner scroll
 * container's position). This captures the anchor element's viewport position and every
 * scrollable ancestor's scrollTop BEFORE the repaint, then restores them after, so the
 * element that was under the cursor/finger stays exactly there.
 */
function preserveScroll(anchor: HTMLElement): () => void {
  const id = anchor.id;
  const before = anchor.getBoundingClientRect();
  const tops: number[] = [];
  for (let el: HTMLElement | null = anchor.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) tops.push(el.scrollTop);
  }
  return () => {
    const el = document.getElementById(id);
    if (!el) return; // the pick removed this element from the view (caller decides where to land)
    const scrollers: HTMLElement[] = [];
    for (let p: HTMLElement | null = el.parentElement; p; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(p).overflowY)) scrollers.push(p);
    }
    scrollers.forEach((s, i) => {
      if (i < tops.length) s.scrollTop = Math.max(0, Math.min(s.scrollHeight - s.clientHeight, tops[i]));
    });
    const dy = el.getBoundingClientRect().top - before.top;
    if (Math.abs(dy) > 1) window.scrollBy(0, dy);
  };
}

/** Brings a section header to the top of the viewport, below the sticky slot strip. */
function landOn(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: 'start' });
}

export function renderEditor(app: App, existing?: SavedTeam) {
  const draft: Draft = existing
    ? structuredClone({ name: existing.name, members: existing.members })
    : { name: `Team ${app.teams.length + 1}`, members: [] };
  while (draft.members.length < TEAM_SIZE) draft.members.push(empty());
  let active = draft.members.findIndex((m) => !m.species);
  if (active < 0) active = 0;
  let search = '';
  let typeFilter: TypeName | '' = '';
  /** '' = all regions; otherwise a GENERATIONS id or CUSTOM_REGION's. */
  let region = '';
  /** '' = all item tabs; otherwise an item category. */
  let itemTab: '' | 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega' | 'custom' = '';
  /** Filter for the held-item list of the active creature. */
  let itemSearch = '';
  /** Editor preview: '' = auto (the held stone's forme), 'normal' = base forme, otherwise a MEGAS id. */
  let megaView: '' | 'normal' | string = '';
  /** Filter for the move list of the active creature (text + type + category compose AND). */
  let moveSearch = '';
  /** Move-picker type chip ('' = all types). Session-level: it lives with the editor. */
  let moveType: TypeName | '' = '';
  /** Move-picker category chip ('' = all categories). */
  let moveCat: MoveCategory | '' = '';
  /** Move-picker sort ('' = the learnset order). */
  let moveSort: MoveSort = '';
  /** Whether the inline "change creature" picker is open. */
  let changing = false;
  let dirty = false;
  /** Slot + species the detail panel currently shows: list scroll positions only carry over within it. */
  let shown = '';

  // ---- Collapsible sections ----
  const SECTIONS = ['creature', 'ability', 'moves', 'item'] as const;
  type SectionId = (typeof SECTIONS)[number];
  const SECTION_NAME: Record<SectionId, string> = { creature: 'Creature', ability: 'Ability', moves: 'Moves', item: 'Held item' };
  /**
   * Which sections are expanded. This lives in closure variables (not in DOM classes)
   * because paintAll replaces the detail DOM on every pick — collapsed/expanded state
   * must be re-applied on render. Session-level: intentionally not persisted.
   */
  const wide = window.matchMedia('(min-width: 900px)').matches;
  const initOpen = (): Record<SectionId, boolean> => {
    if (wide) return { creature: true, ability: true, moves: true, item: true };
    // Portrait phone default: accordion — exactly the section the player is working in.
    const m = draft.members[active];
    const focus: SectionId = !m.species ? 'creature' : m.moves.length < MOVES_PER_CREATURE ? 'moves' : !m.item ? 'item' : 'creature';
    const all: Record<SectionId, boolean> = { creature: false, ability: false, moves: false, item: false };
    all[focus] = true;
    return all;
  };
  let open: Record<SectionId, boolean> = initOpen();
  /** Expands a section (jump chips, validation jump), repaints, lands it under the sticky strip. */
  const jumpTo = (id: SectionId) => {
    open[id] = true;
    paintAll();
    landOn(`sec-${id}`);
  };

  const slotsEl = h('div', { class: 'slots' });
  /** Quick section jumps: with sections collapsed this is how "change held item" is ONE tap away. */
  const SECTION_SHORT: Record<SectionId, string> = { creature: 'Creature', ability: 'Ability', moves: 'Moves', item: 'Item' };
  const secNav = h('nav', { class: 'sec-nav', 'aria-label': 'Jump to editor section' },
    SECTIONS.map((id, i) => h('button', {
      class: 'sec-chip', id: `sec-chip-${id}`, title: `Jump to ${SECTION_NAME[id]}`,
      onclick: () => jumpTo(id),
    }, h('span', { class: 'n' }, String(i + 1)), h('span', { class: 't' }, SECTION_SHORT[id]))));
  /** Sticky wrap: creature slots on top, section jump chips under them. */
  const slotsWrap = h('div', { class: 'slots-wrap' }, slotsEl, secNav);
  const detailEl = h('div', { class: 'editor-detail' });
  const issuesEl = h('div', { class: 'small' });
  const nameInput = h('input', { id: 'team-name', maxLength: 30, value: draft.name, oninput: () => ((draft.name = nameInput.value), (dirty = true), paintIssues()) });

  const usedSpecies = (except: number) => new Set(draft.members.filter((_, i) => i !== except).map((m) => m.species).filter(Boolean));
  // Custom-mechanics items are exempt from the one-holder rule (several creatures may hold
  // the same underdog item), so they never count as "taken" for the picker's disable logic.
  const usedItems = (except: number) => new Set(draft.members.filter((_, i) => i !== except).map((m) => m.item).filter((id) => id && !DEX.items[id]?.custom));

  // ---- Slot drag & drop ----
  /**
   * Reorder creatures by dragging a filled slot onto another slot: dropping on any slot
   * (filled or empty) swaps the two contents — onto an empty slot that is a move, so a
   * creature can never be lost. Pointer Events only: HTML5 drag-and-drop does not fire on
   * touch and this is a phone PWA, so mouse and finger run the exact same gesture.
   *
   * Gesture: press-and-hold ~250ms picks the creature up (a quick press stays a plain tap
   * that selects the slot, exactly as before). A pending hold is cancelled once the pointer
   * moves past a small slop, so scrolling the page with the finger resting on a slot still
   * scrolls. Dropping outside any slot cancels and returns the creature home.
   */
  const HOLD_MS = 250;
  const SLOP_PX = 10;
  type SlotDrag = {
    pointerId: number; from: number;
    startX: number; startY: number; grabDX: number; grabDY: number;
    timer: number | null; picked: boolean; ghost: HTMLElement | null; over: number | null;
  };
  let slotDrag: SlotDrag | null = null;
  /** Set on pickup, cleared on the next pointerdown: swallows the click that trails a completed drag. */
  let dragConsumed = false;

  /** Slot index under a viewport point, or null when the point is not on a slot. */
  const slotAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('.slot') as HTMLElement | null;
    return el?.id.startsWith('slot-') ? Number(el.id.slice(5)) : null;
  };

  const endHold = (rec: SlotDrag) => {
    if (rec.timer !== null) { clearTimeout(rec.timer); rec.timer = null; }
  };

  const pickUp = (rec: SlotDrag) => {
    endHold(rec);
    const src = document.getElementById(`slot-${rec.from}`);
    if (!src || !draft.members[rec.from]?.species) return;
    rec.picked = true;
    dragConsumed = true;
    const r = src.getBoundingClientRect();
    rec.grabDX = rec.startX - r.left;
    rec.grabDY = rec.startY - r.top;
    const ghost = src.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('id');
    ghost.classList.remove('active', 'lifted', 'drop-target');
    ghost.classList.add('drag-ghost');
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    ghost.style.transform = `translate(${rec.startX - rec.grabDX}px, ${rec.startY - rec.grabDY}px) scale(1.07)`;
    document.body.appendChild(ghost);
    rec.ghost = ghost;
    src.classList.add('lifted');
    slotsEl.classList.add('dragging');
    try { slotsEl.setPointerCapture(rec.pointerId); } catch { /* pointer already gone: pointercancel cleans up */ }
  };

  /** Swap two slots' contents, follow the detail panel to the creature it showed, repaint, cue. */
  const swapSlots = (a: number, b: number) => {
    const tmp = draft.members[a]; draft.members[a] = draft.members[b]; draft.members[b] = tmp;
    dirty = true;
    if (active === a) active = b; else if (active === b) active = a;
    paintAll();
    for (const i of [a, b]) document.getElementById(`slot-${i}`)?.classList.add('swapped');
    window.setTimeout(() => { for (const i of [a, b]) document.getElementById(`slot-${i}`)?.classList.remove('swapped'); }, 700);
  };

  const endDrag = (e: PointerEvent, cancelled: boolean) => {
    const rec = slotDrag;
    if (!rec || e.pointerId !== rec.pointerId) return;
    endHold(rec);
    slotDrag = null;
    if (!rec.picked) return; // plain tap (or the start of a scroll): the click selects as before
    rec.ghost?.remove();
    slotsEl.classList.remove('dragging');
    const dst = cancelled ? null : rec.over;
    if (dst === null || dst === rec.from) {
      // dropped outside any slot (or back onto its own slot): cancel, no data change
      document.getElementById(`slot-${rec.from}`)?.classList.remove('lifted');
      document.getElementById(`slot-${rec.over ?? -1}`)?.classList.remove('drop-target');
      return;
    }
    swapSlots(rec.from, dst);
  };

  slotsEl.addEventListener('pointerdown', (e) => {
    dragConsumed = false;
    if (slotDrag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const slotEl = (e.target as HTMLElement).closest('.slot') as HTMLElement | null;
    if (!slotEl?.id.startsWith('slot-')) return;
    const from = Number(slotEl.id.slice(5));
    if (!draft.members[from]?.species) return; // an empty slot has nothing to carry
    const rec: SlotDrag = { pointerId: e.pointerId, from, startX: e.clientX, startY: e.clientY, grabDX: 0, grabDY: 0, timer: null, picked: false, ghost: null, over: null };
    slotDrag = rec;
    rec.timer = window.setTimeout(() => pickUp(rec), HOLD_MS);
  });
  slotsEl.addEventListener('pointermove', (e) => {
    const rec = slotDrag;
    if (!rec || e.pointerId !== rec.pointerId) return;
    if (!rec.picked) {
      // moved before the hold completed: the finger is scrolling the page, not holding
      const dx = e.clientX - rec.startX, dy = e.clientY - rec.startY;
      if (dx * dx + dy * dy > SLOP_PX * SLOP_PX) endHold(rec);
      return;
    }
    e.preventDefault();
    rec.ghost!.style.transform = `translate(${e.clientX - rec.grabDX}px, ${e.clientY - rec.grabDY}px) scale(1.07)`;
    const over = slotAt(e.clientX, e.clientY);
    if (over !== rec.over) {
      if (rec.over !== null) document.getElementById(`slot-${rec.over}`)?.classList.remove('drop-target');
      rec.over = over === rec.from ? null : over;
      if (rec.over !== null) document.getElementById(`slot-${rec.over}`)?.classList.add('drop-target');
    }
  });
  slotsEl.addEventListener('pointerup', (e) => endDrag(e, false));
  slotsEl.addEventListener('pointercancel', (e) => endDrag(e, true));
  // Touch scroll lock during an active drag: the hold began while the finger was still, so
  // no scroll was underway — preventing the first touchmove keeps the page still for the
  // whole gesture (touch-action cannot be changed once a gesture has started).
  slotsEl.addEventListener('touchmove', (e) => { if (slotDrag?.picked) e.preventDefault(); }, { passive: false });
  // The long-press must not pop the touch callout / context menu mid-drag.
  slotsEl.addEventListener('contextmenu', (e) => { if (slotDrag?.picked) e.preventDefault(); });

  const paintSlots = () => {
    mount(slotsEl, draft.members.map((m, i) => {
      const sp = DEX.species[m.species];
      const forme = Object.values(MEGAS).find((mg) => mg.base === m.species && mg.stone && mg.stone === m.item);
      const title = sp ? `${sp.name} · ${m.item ? (DEX.items[m.item]?.custom && !app.custom ? 'custom item' : DEX.items[m.item]?.name ?? m.item) : 'no item'} · ${m.moves.length}/4 moves` : `Empty slot ${i + 1}`;
      return h('div', { class: `slot${i === active ? ' active' : ''}${sp ? '' : ' empty'}`, id: `slot-${i}`, title, onclick: () => {
        if (dragConsumed) { dragConsumed = false; return; } // click trailing a completed drag, not a tap
        active = i;
        megaView = '';
        changing = false;
        if (!draft.members[i].species) open.creature = true; // empty slot: the picker is the focus
        paintAll();
        landOn('sec-creature');
      } },
        h('span', { class: 'idx' }, String(i + 1)),
        sp
          ? [spriteImg(sp.id, 'front', 'sprite', m.gender), h('div', { class: 'slot-info' },
              h('div', { class: 'name' }, sp.name, forme ? h('span', { class: 'tag' }, 'FORME') : null),
              h('div', { class: 'mini held' }, m.item ? [itemIcon(m.item), h('span', null, DEX.items[m.item]?.custom && !app.custom ? 'custom item' : DEX.items[m.item]?.name ?? '')] : h('span', { class: 'muted' }, 'no item')),
              h('div', { class: 'mini muted' }, `${m.moves.length}/4`, h('span', { class: 'word' }, ' moves')))]
          : h('span', { class: 'mini muted' }, '+ Slot ', String(i + 1)));
    }));
  };

  const paintIssues = () => {
    // Client hint: while custom content is visible, underdog eligibility is checked too — the
    // same check the lobby runs against the battle rules and the server re-runs as the authority.
    const rules: TeamRules = { blockLegendary: false, blockMythical: false, customMechanics: app.custom };
    const v = validateTeam(DEX, { name: draft.name, members: draft.members }, rules);
    mount(issuesEl, v.ok
      ? h('p', { class: 'ok' }, 'Team is ready to battle.')
      : h('ul', { class: 'err', style: 'margin:4px 0;padding-left:18px' }, v.errors.slice(0, 6).map((e) => {
        // Messages name their slot ("Slot 2: … needs exactly 4 moves"): make the message
        // a jump that activates that slot and expands the section the fix lives in.
        const hit = /slot (\d+).*?(moves?|held item|item|ability|creature)/i.exec(e);
        if (!hit) return h('li', null, e);
        const word = hit[2].toLowerCase();
        const sec: SectionId = word.startsWith('move') ? 'moves' : word.includes('item') ? 'item' : word.includes('ability') ? 'ability' : 'creature';
        return h('li', { style: 'cursor:pointer', title: 'Fix this now', onclick: () => {
          active = Math.min(Number(hit[1]) - 1, draft.members.length - 1);
          megaView = '';
          changing = false;
          if (!draft.members[active].species) open.creature = true;
          jumpTo(sec);
        } }, e);
      })));
    saveBtn.disabled = !v.ok;
  };

  const speciesPicker = (m: TeamMemberSet) => {
    const grid = h('div', { class: 'picker', id: 'species-grid' });
    const regionsEl = h('div', { class: 'regions' });
    const paintRegions = () => mount(regionsEl, [{ id: '', name: 'All' }, ...GENERATIONS, ...(app.custom ? [CUSTOM_REGION] : [])].map((g) =>
      h('button', { class: `region${region === g.id ? ' on' : ''}`, id: `region-${g.id || 'all'}`, onclick: () => { region = g.id; paintRegions(); paintGrid(); } }, g.name)));
    const paintGrid = () => {
      const used = usedSpecies(active);
      const q = search.toLowerCase();
      const gen = GENERATIONS.find((g) => g.id === region);
      const ownOnly = app.custom && region === CUSTOM_REGION.id;
      const list = Object.values((app.custom ? DEX : BASE_DEX).species)
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) => (!q || s.name.toLowerCase().includes(q))
          && (!typeFilter || s.types.includes(typeFilter))
          && (!gen || (i >= gen.first && i <= gen.last))
          && (!ownOnly || CUSTOM_REGION_SPECIES.includes(s.id)))
        .map(({ s }) => s);
      mount(grid, list.length ? list.map((s) => h('button', {
        class: `pick${m.species === s.id ? ' on' : ''}`, id: `pick-${s.id}`, disabled: used.has(s.id),
        title: used.has(s.id) ? 'Already on your team' : speciesClass(s.id) ? `${s.description} (${speciesClass(s.id)}: can be blocked per battle)` : s.description,
        onclick: (e: Event) => {
          m.species = s.id;
          m.moves = m.moves.filter((x) => s.learnset.includes(x));
          if (!s.abilities.includes(m.ability ?? '')) m.ability = s.abilities[0];
          // Gender-forme species default to their male forme (the dex's default forme — what
          // every existing team plays); mono-gender species auto-select their only gender;
          // everything else starts genderless until chosen.
          m.gender = s.genderFormes ? 'M' : (impliedGender(s.id) ?? undefined);
          changing = false;
          dirty = true;
          paintAll(e.currentTarget as HTMLElement);
          // The picker collapsed into the creature's detail view: land the player on it.
          landOn('sec-creature');
        },
      }, spriteImg(s.id), h('div', null, s.name, s.custom ? h('span', { class: 'custombadge' }, 'CUSTOM') : null, speciesClass(s.id) ? h('span', { class: 'tag' }, speciesClass(s.id) === 'legendary' ? ' L' : ' M') : null), h('div', null, s.types.map(typeBadge)))) : h('p', { class: 'muted' }, 'No match.'));
    };
    const searchInput = h('input', { placeholder: 'Search creatures', value: search, id: 'species-search', oninput: () => ((search = searchInput.value), paintGrid()) });
    const typeSel = h('select', { onchange: () => ((typeFilter = typeSel.value as TypeName | ''), paintGrid()) },
      h('option', { value: '' }, 'All types'), TYPES.map((t) => h('option', { value: t, selected: t === typeFilter }, t)));
    paintRegions();
    paintGrid();
    return h('div', null,
      h('div', { class: 'row', style: 'margin-bottom:6px' }, regionsEl),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, h('div', { class: 'grow' }, searchInput), h('div', null, typeSel)), grid);
  };

  /**
   * One labeled, visually separated step of the editor. The header is the collapse
   * toggle: collapsed = header only (step badge + title + current summary). The
   * body is simply not rendered while collapsed; `open` re-applies it on repaints.
   */
  const section = (id: string, step: number, title: string, status: string | null, locked: boolean, body: Body) => {
    const sid = id as SectionId;
    const isOpen = open[sid];
    const toggle = () => {
      open[sid] = !open[sid];
      paintAll();
      if (open[sid]) landOn(`sec-${id}`);
      document.getElementById(`sec-${id}-body`)?.classList.add('just-opened');
    };
    return h('section', { class: `ed-sec${locked ? ' locked' : ''}${isOpen ? '' : ' collapsed'}`, id: `sec-${id}` },
      h('div', {
        class: 'sec-head', role: 'button', tabindex: 0,
        'aria-expanded': String(isOpen), 'aria-controls': `sec-${id}-body`,
        title: isOpen ? 'Collapse this section' : 'Expand this section',
        onclick: toggle,
        onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } },
      },
        h('span', { class: 'step' }, String(step)),
        h('h3', { class: 'grow' }, title),
        status ? h('span', { class: 'status' }, status) : null,
        h('span', { class: 'chev', 'aria-hidden': 'true' })),
      isOpen
        ? locked
          ? h('div', { class: 'ed-sec-body muted', id: `sec-${id}-body` }, 'Choose a creature first.')
          : h('div', { class: 'ed-sec-body', id: `sec-${id}-body` }, body)
        : null);
  };

  const paintDetail = () => {
    const m = draft.members[active];
    // With the custom-content switch off, existing species show only their real moves and abilities.
    const offered = app.custom ? DEX : BASE_DEX.species[m.species] ? BASE_DEX : DEX;
    const sp = offered.species[m.species];
    if (!sp) {
      mount(detailEl,
        section('creature', 1, 'Creature', `slot ${active + 1} — empty`, false, [speciesPicker(m)]),
        section('ability', 2, 'Ability', null, true, []),
        section('moves', 3, 'Moves', null, true, []),
        section('item', 4, 'Held item', null, true, []));
      return;
    }
    const megas = Object.values(MEGAS).filter((mg) => mg.base === sp.id);
    /**
     * The species view the member's gender resolves to: the gender's stat forme (Basculegion
     * ♀, Meowstic ♀ ...) or the species itself. Drives the identity card, statbox, Lv50 line
     * and ability cards. Cosmetic gender differences (Frillish, Unfezant...) resolve to the
     * species — only the sprite changes (genderSpriteOf in the sprite call below).
     */
    const spView = genderFormeSpecies(offered, sp.id, m.gender);
    if (m.gender && m.ability && !genderFormeSpecies(DEX, sp.id, m.gender).abilities.includes(m.ability)) {
      // The forme's ability pool differs from the species entry (Meowstic ♀ swaps Prankster
      // for Competitive): fall back to the forme's first ability instead of an illegal set.
      m.ability = spView.abilities[0];
      dirty = true;
    }
    // Mono-gender species (Gallade ♂, Miltank ♀, ...): their single gender is auto-selected
    // and locked — an old team member edited here gains it on this paint (idempotent), and
    // the picker below renders the one option locked so it cannot be changed.
    const implied = impliedGender(sp.id);
    if (implied && m.gender !== implied) {
      m.gender = implied;
      dirty = true;
    }
    // Already-held but species-ineligible item (the species changed, or a rule/toggle turned
    // on over a team edited while it was off): auto-clear it on this paint so the draft stays
    // valid without a chosen-then-warned state. Idempotent — the item is gone, so the next
    // paint is a no-op. Both layers through the shared itemRejection helper: canon
    // species-locked items (Light Ball) are checked ALWAYS (a real-game rule, independent of
    // the toggle); underdog items only while the custom toggle is on (with it off the item is
    // inert and legal, and it is not even shown in the picker); Mega stones apply always
    // (base-game content shown in every picker).
    if (m.item) {
      const rejection = itemRejection(DEX, sp.id, m.item, { customMechanics: app.custom, blockLegendary: false, blockMythical: false }) ?? megaStoneRejection(sp.id, m.item);
      if (rejection) {
        const name = DEX.items[m.item]?.name ?? 'Held item';
        m.item = '';
        dirty = true;
        toast(`${name} removed: ${rejection}`);
        paintSlots(); // the slot chips were painted earlier in this pass — repaint them without the item
      }
    }
    const heldMega = megas.find((mg) => mg.stone && mg.stone === m.item);
    if (megaView && megaView !== 'normal' && !megas.some((mg) => mg.id === megaView)) megaView = '';
    const view = megaView === 'normal' ? '' : (megaView || heldMega?.id || '');
    const mega = megas.find((mg) => mg.id === view);
    const usedI = usedItems(active);

    /**
     * Custom-mechanics preview (only while the client's custom-content toggle is on): an
     * underdog item's adaptive boost for THIS holder — multiplier and targeted stats — as it
     * would apply in a battle whose rules enable custom mechanics. Never shown for a Mega
     * forme view: the boost belongs to the base forme and does not apply while transformed.
     */
    const boost = !mega && app.custom && m.item ? underdogBoost(DEX, sp.id, m.item) : null;
    /**
     * Canon species-locked item boost (Light Ball): resolved through the SAME shared helper
     * the engine's buildCreature uses, so the preview is mathematically identical (the ×2
     * hits the FINAL Lv50 stat, after nature, floored; HP is never a target). Canon content:
     * shown in every editor, never gated on the custom toggle, and never shown for a Mega
     * forme view (the boost belongs to the base forme and does not apply while transformed).
     */
    const locked = !mega ? speciesStatBoost(DEX, sp.id, m.item) : null;
    /**
     * calcStats plus the underdog boost — through the shared underdogStats helper so the
     * preview is mathematically identical to what the engine builds (multiplier on the BASE
     * stats first, nature on top, boosted Lv50 stat capped). The mega view never shows a
     * boost: the multiplier belongs to the base forme's base stats, before any forme math.
     */
    const withBoost = (base: typeof sp.baseStats) =>
      boost ? underdogStats(base, 50, m.nature, calcStats, boost) : calcStats(base, 50, m.nature);
    /** Human summary of the boost for the Lv50 line and the preview caption. */
    const boostSummary = boost
      ? boost.add
        ? `raises its ${boost.stats.map((s) => STAT_LABELS[s]).join(' and ')} ×${underdogMultLabel(boost.multiplier)} and its ${STAT_LABELS[boost.add.stat]} (base +${boost.add.amount})`
        : `raises its ${boost.statNames} ×${underdogMultLabel(boost.multiplier)}`
      : '';
    /** Human summary of the species-locked item boost (Light Ball). */
    const lockedSummary = locked ? `doubles its ${locked.statNames} (×${underdogMultLabel(locked.multiplier)})` : '';
    /** The base forme's Lv50 stats as a battle would build them (nature + underdog boost + the
     * species-locked item's final-stat ×2, in the official order). */
    const shownStats = (() => {
      const base = withBoost(spView.baseStats);
      if (!locked) return base;
      const out = { ...base };
      for (const stat of locked.stats) out[stat] = Math.floor(out[stat] * locked.multiplier);
      return out;
    })();

    /** The displayed forme's base stats (megas keep the HP-from-species rule). */
    const formeBase: typeof sp.baseStats = mega ? { ...mega.baseStats, hp: sp.baseStats.hp } : spView.baseStats;

    /**
     * One statbox row. `shown` is the Lv50 stat the battle actually uses (nature applied to
     * the displayed forme, plus the custom boost and the species-locked item's final-stat
     * ×2 when one applies). `formeNeutral` is that forme's NEUTRAL Lv50 value — no nature —
     * so `shown − formeNeutral` isolates everything the nature (and boosts) added; the item
     * and CUSTOM deltas are removed first so the nature chip shows exactly the nature's
     * ±10%. `baseNeutral` is the normal forme's neutral Lv50 value (no nature), so the Mega
     * chip shows what the forme change itself did and never moves when the nature flips.
     * `customD` carries the custom-mechanics preview delta and `itemD` the species-locked
     * item's delta (Light Ball) when one applies. Each chip names its source; neutral nature
     * + normal forme + no item → plain values, no chips. The last row is the Total: the sum
     * of all six shown stat points (plus the displayed forme's base-stat total as a muted
     * reference).
     */
    const statRows = (shown: typeof sp.baseStats, formeNeutral: typeof sp.baseStats, baseNeutral: typeof sp.baseStats, customD: Record<StatName, number> | null = null, customSrc: Record<StatName, string> | null = null, itemD: Record<StatName, number> | null = null, genderD: Record<StatName, number> | null = null) =>
      (['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const).map((k) => {
        const custD = customD?.[k] ?? 0;
        const itemDv = itemD?.[k] ?? 0;
        const genD = genderD?.[k] ?? 0;
        // shown − itemD − custD is the nature-applied stat without either boost, so the
        // nature chip isolates exactly the ±10% even in a boosted preview (where shown has
        // the item boost on top).
        const natD = shown[k] - itemDv - custD - formeNeutral[k];
        // The Mega chip belongs to Mega formes only; a gender-selected forme carries its own
        // chip instead (computed against the species' baseline by the caller).
        const formeD = mega ? formeNeutral[k] - baseNeutral[k] : 0;
        const sign = (d: number) => `${d > 0 ? '+' : ''}${d}`;
        return h('div', { class: 'stat' },
          h('span', null, { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' }[k]),
          h('b', null, shown[k]),
          h('div', null, h('div', { class: 'bar', style: `width:${Math.min(100, shown[k] / 1.5)}%` })),
          (natD || formeD || custD || itemDv || genD) ? h('div', { class: 'deltas' },
            natD ? h('span', { class: natD > 0 ? 'ok' : 'err', title: `${natureLabel(m.nature)} — the nature's ±10% at Lv50` }, `${natureShort(m.nature)} ${sign(natD)}`) : null,
            formeD ? h('span', { class: 'mega', title: `${mega?.name ?? 'Mega forme'} — vs the normal forme's Lv50 stats` }, `Mega ${sign(formeD)}`) : null,
            genD ? h('span', { class: genD > 0 ? 'ok' : 'err', title: `${m.gender === 'F' ? '♀ female' : '♂ male'} gender forme — vs the species' Lv50 stats` }, `${m.gender === 'F' ? '♀' : '♂'} ${sign(genD)}`) : null,
            itemDv ? h('span', { class: 'itemnote', title: `${DEX.items[m.item]?.name ?? m.item} — canon item: it ${lockedSummary}, on the final Lv50 stat, in every battle` }, `LB ${sign(itemDv)}`) : null,
            custD ? h('span', { class: 'customnote', title: 'CUSTOM mechanic preview — applies only in a battle whose lobby checkbox enables custom mechanics' }, `CUSTOM ${sign(custD)} ${customSrc?.[k] ?? `(×${underdogMultLabel(boost!.multiplier)})`}`) : null,
          ) : null,
        );
      }).concat([(() => {
        const STATS: StatName[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
        const total = STATS.reduce((a, k) => a + shown[k], 0);
        const baseTotal = STATS.reduce((a, k) => a + formeBase[k], 0);
        const totalD = total - STATS.reduce((a, k) => a + baseNeutral[k], 0);
        const sign = (d: number) => `${d > 0 ? '+' : ''}${d}`;
        return h('div', { class: 'stat total' },
          h('span', null, 'Total'),
          h('b', null, total),
          h('span', { class: 'muted small', style: 'justify-self:end' }, `base ${baseTotal}`),
          totalD ? h('div', { class: 'deltas' },
            h('span', { class: totalD > 0 ? 'ok' : 'err', title: 'Sum of all stat-point deltas shown above (nature, Mega forme, species-locked item, CUSTOM preview)' }, `${sign(totalD)} vs this forme's neutral total`),
          ) : null,
        );
      })()]);

    // Nature picker: a plain select (phone-friendly, 25 options) inside the identity card.
    // Changing it repaints the panel, so the Lv50 stat line reflects the +10% / −10% immediately.
    const natureSel = h('select', {
      id: 'nature-select',
      title: 'A nature raises one stat 10% and lowers another 10% at Lv50 (never HP)',
      onchange: () => { m.nature = natureSel.value || undefined; dirty = true; paintAll(natureSel); },
    },
      h('option', { value: '', selected: !m.nature }, 'None (neutral)'),
      NATURE_LIST.map((n) => h('option', { value: n.id, selected: m.nature === n.id }, natureLabel(n.id))));
    const natureRow = h('div', { class: 'row', style: 'margin-top:8px' },
      h('label', { for: 'nature-select', class: 'muted small' }, 'Nature'), natureSel);

    // Gender picker: a ♂/♀ segmented control for species that have a gender, and ONLY for those
    // (genderless species get no picker at all). Stat-forme species offer both genders (the pick
    // swaps the sprite, the statbox and the abilities); MONO-GENDER species render their single
    // option selected and LOCKED — both buttons are disabled, so the gender cannot be changed.
    const genderLocked = !!implied;
    const genderRow = !mega && hasGender(sp.id) ? h('div', { class: 'row', style: 'margin-top:8px' },
      h('span', { class: 'muted small', id: 'gender-label' }, 'Gender'),
      h('div', { class: 'regions', role: 'group', 'aria-label': 'Gender' },
        h('button', {
          class: `region${m.gender === 'M' ? ' on' : ''}`, id: 'gender-m',
          disabled: genderLocked || undefined,
          title: genderLocked ? `${sp.name} is always male — the gender is fixed` : 'Male',
          onclick: (e: Event) => { m.gender = 'M'; dirty = true; paintAll(e.currentTarget as HTMLElement); },
        }, '♂ Male'),
        h('button', {
          class: `region${m.gender === 'F' ? ' on' : ''}`, id: 'gender-f',
          disabled: genderLocked || undefined,
          title: genderLocked ? `${sp.name} is always female — the gender is fixed` : 'Female',
          onclick: (e: Event) => { m.gender = 'F'; dirty = true; paintAll(e.currentTarget as HTMLElement); },
        }, '♀ Female'))) : null;

    // ---- 1 · Creature: identity card + forme tabs + change/remove ----
    const formeToggle = megas.length ? h('div', { class: 'regions', style: 'margin:10px 0 0' },
      h('button', { class: `region${view ? '' : ' on'}`, id: 'forme-normal', onclick: (e: Event) => { megaView = 'normal'; paintAll(e.currentTarget as HTMLElement); } }, 'Normal'),
      megas.map((mg) => h('button', { class: `region${view === mg.id ? ' on' : ''}`, id: `forme-${mg.id}`, onclick: (e: Event) => { megaView = mg.id; paintAll(e.currentTarget as HTMLElement); } }, mg.name))) : null;

    const identity = h('div', { class: 'idcard row' },
      spriteImg(mega ? mega.id : sp.id, 'front', 'sprite big', mega ? undefined : m.gender),
      h('div', { class: 'grow' },
        h('h2', null,
          (mega ? mega.name : sp.name),
          !mega && m.gender ? h('span', { class: `npill gender ${m.gender === 'F' ? 'f' : 'm'}`, title: m.gender === 'F' ? 'Female' : 'Male' }, m.gender === 'F' ? '♀' : '♂') : null,
          ' ',
          (mega ? mega.types : spView.types).map(typeBadge)),
        h('div', { class: 'muted small' }, mega ? (DEX.items[mega.stone]?.description ?? '') : (sp.description ?? '')),
        !mega && heldMega
          ? h('p', { class: 'ok small' }, `Holding ${DEX.items[heldMega.stone]?.name ?? heldMega.stone} — this creature can Mega Evolve into ${heldMega.name} in battle (once per battle, you choose when). Its ability and stats then change: check the ${heldMega.name} tab.`)
          : null,
        h('div', { class: 'muted small' }, mega
          ? `Lv50 stats: ${calcStats({ ...mega.baseStats, hp: sp.baseStats.hp }, 50, m.nature).hp} HP · ${calcStats(mega.baseStats, 50, m.nature).atk} Atk · ${calcStats(mega.baseStats, 50, m.nature).def} Def · ${calcStats(mega.baseStats, 50, m.nature).spa} SpA · ${calcStats(mega.baseStats, 50, m.nature).spd} SpD · ${calcStats(mega.baseStats, 50, m.nature).spe} Spe`
          : `Lv50 stats: ${shownStats.hp} HP · ${shownStats.atk} Atk · ${shownStats.def} Def · ${shownStats.spa} SpA · ${shownStats.spd} SpD · ${shownStats.spe} Spe${locked ? ` · Light Ball ${lockedSummary}` : ''}${boost ? ` · CUSTOM ${boostSummary}` : ''}`),
        locked ? h('p', { class: 'ok small' }, `Holding Light Ball — it ${lockedSummary} (canon item effect, applies in every battle).`) : null,
        boost ? h('p', { class: 'customnote small' }, `CUSTOM mechanic preview: holding ${DEX.items[m.item]?.name} ${boostSummary} — only in a battle whose lobby checkbox enables custom mechanics; elsewhere the item is inert.`) : null,
        natureRow, genderRow),
      // The statbox shows the forme's Lv50 effective stats (nature applied; megas keep
      // the HP-from-species rule). Deltas are split by source against NATURE-FREE
      // baselines: the nature chip is shown − this forme's neutral (isolating the ±10%),
      // the Mega chip is this forme's neutral − the normal forme's neutral (so it never
      // moves when the nature flips), the LB chip is the species-locked item's final-stat
      // ×2 (Light Ball; canon content, shown in every editor), and the CUSTOM chip is
      // shown − the nature-applied stat (isolating the item's boost) — all named on the
      // chips line — so picking a nature, switching forme or holding an item visibly
      // moves the statbox.
      h('div', { class: 'statbox' }, (() => {
        const neutral = calcStats(formeBase, 50); // displayed forme, no nature
        const withNature = calcStats(formeBase, 50, m.nature); // displayed forme, nature applied
        const boosted = withBoost(formeBase); // shown stat: nature + the item's boost when held
        // Full diff of the item's effect vs the nature-applied baseline (multiplied AND
        // flat-added stats), each chip naming its source: ×tier for multiplied stats,
        // base +N for flat additions.
        const customD: Record<StatName, number> = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
        const customSrc: Record<StatName, string> = { hp: '', atk: '', def: '', spa: '', spd: '', spe: '' };
        if (boost) {
          for (const st of [...boost.stats, ...(boost.add ? [boost.add.stat] : [])]) {
            customD[st] = boosted[st] - withNature[st];
            customSrc[st] = boost.add?.stat === st ? `(base +${boost.add.amount})` : `(×${underdogMultLabel(boost.multiplier)})`;
          }
        }
        // Canon species-locked item (Light Ball): its delta vs the nature-applied (and
        // custom-boosted) stat — the final Lv50 ×2, floored, exactly as buildCreature applies
        // it. A holder has ONE item, so this never combines with the CUSTOM chip in practice.
        const itemD: Record<StatName, number> = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
        if (locked) {
          for (const st of locked.stats) itemD[st] = Math.floor(boosted[st] * locked.multiplier) - boosted[st];
        }
        const shown = locked ? (() => { const s = { ...boosted }; for (const st of locked.stats) s[st] = Math.floor(s[st] * locked.multiplier); return s; })() : boosted;
        // Gender-selected stat forme: its neutral Lv50 stats vs the species entry's — the ♀/♂
        // chip, so the gender pick visibly moves the statbox (Basculegion ♀ Atk −20 ...).
        const baseNeutral = calcStats(sp.baseStats, 50);
        const genderD = spView !== sp ? (() => {
          const g: Record<StatName, number> = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
          for (const st of ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const) g[st] = neutral[st] - baseNeutral[st];
          return Object.values(g).some((v) => v) ? g : null;
        })() : null;
        return statRows(shown, neutral, baseNeutral, boost ? customD : null, boost ? customSrc : null, locked ? itemD : null, genderD);
      })()));

    const changeHost = h('div', { id: 'change-host' });
    const paintChangeHost = () => {
      changeHost.replaceChildren(...(changing ? [speciesPicker(m)] : []));
    };
    const creatureBody = [
      identity,
      formeToggle,
      mega && mega.stone && !heldMega ? h('div', { class: 'row', style: 'margin:10px 0 0' },
        h('button', {
          class: 'small', disabled: usedI.has(mega.stone),
          title: usedI.has(mega.stone) ? 'Another creature holds this item' : '',
          onclick: (e: Event) => { m.item = mega.stone; dirty = true; paintAll(e.currentTarget as HTMLElement); },
        }, `Hold ${DEX.items[mega.stone]?.name ?? mega.stone}`),
        h('span', { class: 'muted small' }, DEX.items[mega.stone]?.description ?? '')) : null,
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'ghost small', onclick: () => {
          changing = !changing;
          paintChangeHost();
          if (changing) landOnHost(changeHost);
        } }, changing ? 'Close picker' : 'Change creature'),
        h('button', { class: 'ghost small', onclick: (e: Event) => {
          draft.members[active] = empty();
          changing = false;
          megaView = '';
          open.creature = true; // back to the picker: it is the only thing left to do here
          dirty = true;
          paintAll(e.currentTarget as HTMLElement);
          landOn('sec-creature');
        } }, 'Remove')),
      changeHost,
    ];

    // ---- 2 · Ability: base abilities + forme abilities as pickable cards ----
    const stoneTaken = (stone: string) => usedI.has(stone) && m.item !== stone;
    const offeredAbility = (a: string) => app.custom || !ARCANA_ABILITIES[a] || m.ability === a;
    const baseCards = spView.abilities.filter(offeredAbility).map((a) => h('button', {
      class: `move${mega ? '' : m.ability === a ? ' on' : ''}`, id: `ability-${a}`,
      onclick: (e: Event) => { m.ability = a; dirty = true; paintAll(e.currentTarget as HTMLElement); },
    },
      h('span', { class: 'card-title' }, ABILITIES[a]?.name ?? a, ARCANA_ABILITIES[a] || WEATHER_ABILITIES[a] ? h('span', { class: 'custombadge' }, 'CUSTOM') : null, tick(!mega && m.ability === a)),
      h('span', { class: 'meta' }, ABILITIES[a]?.description ?? '')));
    // The forme's fixed ability as a pickable card: choosing it equips the stone and previews the forme.
    const formeCards = megas.map((mg) => {
      const taken = mg.stone ? stoneTaken(mg.stone) : false;
      const stoneName = DEX.items[mg.stone]?.name ?? mg.stone;
      const ability = ABILITIES[mg.ability]?.name ?? mg.ability;
      const requirement = mg.stone ? `Fixed while transformed: requires holding ${stoneName}.` : 'Transforms automatically on entry — no held item needed.';
      return h('button', {
        class: `move${view === mg.id ? ' on' : ''}`, id: `ability-${mg.id}`,
        disabled: taken, title: taken ? `${stoneName} is held by another creature` : '',
        onclick: (e: Event) => { if (mg.stone && m.item !== mg.stone) m.item = mg.stone; megaView = mg.id; dirty = true; paintAll(e.currentTarget as HTMLElement); },
      },
        h('span', { class: 'card-title' }, ability || 'No battle ability', h('span', { class: 'tag' }, mg.name), tick(view === mg.id)),
        h('span', { class: 'meta' }, `${ABILITIES[mg.ability]?.description ?? 'This forme has no battle ability.'} ${requirement}`));
    });
    const abilityBody = [
      h('div', { class: 'cards' }, [...baseCards, ...formeCards]),
      mega ? h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'The ✓ marks the ability the creature will have in its current forme: the base abilities apply until it Mega Evolves, the tagged card applies while transformed.') : null,
    ];

    // ---- 3 · Moves: type/category chips + sort + search + card list (repaints only the list) ----
    const moveListEl = h('div', { class: 'cards ed-list', id: 'move-list' });
    /** The 18 type chips ('All' + one per type, in the game's standard order), single-select. */
    const moveTypeChips = h('div', { class: 'regions tchips', id: 'move-type-chips', role: 'group', 'aria-label': 'Filter moves by type' });
    /** Physical / Special / Status chips ('All' + the three categories), combinable with the type. */
    const moveCatChips = h('div', { class: 'regions mcats', id: 'move-cat-chips', role: 'group', 'aria-label': 'Filter moves by category' });
    const paintMoveChips = () => {
      mount(moveTypeChips, [
        h('button', { class: `region${moveType === '' ? ' on' : ''}`, id: 'mvtype-all', title: 'Every type', onclick: () => { moveType = ''; paintMoveChips(); paintMoveList(); } }, 'All'),
        ...TYPES.map((t) => h('button', {
          class: `region typechip${moveType === t ? ' on' : ''}`, id: `mvtype-${t.toLowerCase()}`,
          style: `background:${TYPE_COLORS[t]}`, title: `${t} moves`,
          onclick: () => { moveType = moveType === t ? '' : t; paintMoveChips(); paintMoveList(); },
        }, t)),
      ]);
      mount(moveCatChips, ([
        { id: '', name: 'All', title: 'Every category' },
        { id: 'physical' as const, name: 'Physical', title: 'Physical moves' },
        { id: 'special' as const, name: 'Special', title: 'Special moves' },
        { id: 'status' as const, name: 'Status', title: 'Status moves' },
      ]).map((c) => h('button', {
        class: `region${moveCat === c.id ? ' on' : ''}`, id: `mvcat-${c.id || 'all'}`, title: c.title,
        onclick: () => { moveCat = moveCat === c.id ? '' : (c.id as MoveCategory); paintMoveChips(); paintMoveList(); },
      }, c.name)));
    };
    /**
     * The pick-driven repaints must not move the page: chips and the sort select repaint only
     * the list below them (the recent scroll-fix — no scroll jump when a filter toggles).
     */
    const paintMoveList = () => {
      // Custom moves are offered only with the client toggle on (picked ones stay visible).
      const offered = sp.learnset.filter((id) => app.custom || !DEX.moves[id]?.custom || m.moves.includes(id));
      const list = filterMoveIds(offered, (id) => DEX.moves[id], { text: moveSearch, type: moveType, category: moveCat, sort: moveSort });
      mount(moveListEl, list.length ? list.map((id) => {
        const mv = DEX.moves[id];
        const on = m.moves.includes(id);
        return h('button', {
          class: `move mv${on ? ' on' : ''}`, id: `move-${id}`, title: mv.description ?? '',
          disabled: !on && m.moves.length >= MOVES_PER_CREATURE,
          onclick: (e: Event) => {
            m.moves = on ? m.moves.filter((x) => x !== id) : [...m.moves, id];
            dirty = true;
            paintAll(e.currentTarget as HTMLElement);
          },
        },
        h('span', { class: 'card-title' }, typeBadge(mv.type), categoryBadge(mv), h('span', { class: 'mv-name' }, mv.name), mv.custom ? h('span', { class: 'custombadge' }, 'CUSTOM') : null, tick(on)),
        h('span', { class: 'mv-facts' },
          h('span', { class: 'meta' }, moveStats(mv)),
          moveFlags(mv)),
        h('span', { class: 'meta card-desc' }, mv.description ?? ''));
      }) : h('div', { class: 'muted move-empty' },
        'No moves match your filters.',
        h('button', {
          class: 'ghost small', id: 'move-clear-filters', title: 'Reset type, category and search text',
          onclick: () => {
            moveSearch = '';
            moveType = '';
            moveCat = '';
            moveSearchInput.value = '';
            paintMoveChips();
            paintMoveList();
          },
        }, 'Clear filters')));
    };
    const moveSearchInput = h('input', { id: 'move-search', placeholder: `Filter ${sp.learnset.filter((id) => app.custom || !DEX.moves[id]?.custom).length} moves…`, value: moveSearch, oninput: () => ((moveSearch = moveSearchInput.value), paintMoveList()) });
    /** Sort control: learnset order (default), by type (standard order), name, or power. */
    const moveSortSel = h('select', {
      id: 'move-sort', 'aria-label': 'Sort moves', title: 'Sort the move list',
      onchange: () => { moveSort = moveSortSel.value as MoveSort; paintMoveList(); },
    },
      h('option', { value: '', selected: moveSort === '' }, 'Learnset order'),
      h('option', { value: 'type', selected: moveSort === 'type' }, 'Type'),
      h('option', { value: 'name', selected: moveSort === 'name' }, 'Name'),
      h('option', { value: 'power', selected: moveSort === 'power' }, 'Base power'));
    paintMoveChips();
    paintMoveList();

    // ---- 4 · Held item: search + category tabs + card list (repaints only the list) ----
    const tabsEl = h('div', { class: 'regions', style: 'margin-bottom:8px' });
    const itemListEl = h('div', { class: 'cards ed-list', id: 'item-list' });
    const paintItemTabs = () => mount(tabsEl, ITEM_TABS.filter((t) => app.custom || t.id !== 'custom').map((t) =>
      h('button', { class: `region${itemTab === t.id ? ' on' : ''}`, id: t.id ? `itemtab-${t.id}` : 'itemtab-all', onclick: () => { itemTab = t.id; paintItemTabs(); paintItemList(); itemListEl.scrollTop = 0; } }, t.name)));
    const paintItemList = () => {
      if (itemTab === 'custom' && !app.custom) itemTab = ''; // toggle went off mid-browse
      const q = itemSearch.toLowerCase();
      // Custom-mechanics items are hidden everywhere while the client's custom toggle is off
      // (and the Custom tab with them); the toggle never affects battles.
      const list = Object.values(DEX.items).filter((it) => (app.custom || !it.custom)
        && (!itemTab || it.category === itemTab)
        && (!q || it.name.toLowerCase().includes(q) || it.description.toLowerCase().includes(q)));
      mount(itemListEl, list.length ? list.map((it) => {
        // Species eligibility: an item this creature cannot use is disabled in place —
        // blocked at the picker instead of chosen-then-warned. Both layers through the shared
        // itemRejection helper: canon species-locked items (Light Ball) apply ALWAYS with the
        // canon tooltip ("Only Pikachu can hold Light Ball"); underdog items only while
        // app.custom is on (they are filtered out below); Mega stones apply always, since a
        // stone transforms only the species whose forme it triggers.
        const rejection = itemRejection(DEX, sp.id, it.id, { customMechanics: app.custom, blockLegendary: false, blockMythical: false }) ?? megaStoneRejection(sp.id, it.id);
        const taken = usedI.has(it.id);
        return h('button', {
          class: `move it${it.custom ? ' it-custom' : ''}${m.item === it.id ? ' on' : ''}`, id: `item-${it.id}`,
          disabled: taken || !!rejection,
          title: rejection ?? (taken ? 'Another creature holds this item' : it.description),
          onclick: (e: Event) => {
            m.item = m.item === it.id ? '' : it.id;
            dirty = true;
            paintAll(e.currentTarget as HTMLElement);
          },
        },
          // Custom items lead with the one-line stat summary so the changes are readable
          // without opening anything; the description behaves like every other card
          // (clamped at rest, fully expanded once the item is picked).
          it.custom ? h('span', { class: 'custom-changes' }, underdogChangeSummary(it.id)) : null,
          itemIcon(it.id),
          h('span', { class: 'card-title' }, it.name, it.custom ? h('span', { class: 'custombadge' }, 'CUSTOM') : null, tick(m.item === it.id)),
          h('span', { class: 'meta card-desc', title: it.description }, it.description));
      })
        : h('p', { class: 'muted' }, q ? 'No item matches.' : 'No items in this category.'));
    };
    const itemSearchInput = h('input', { id: 'item-search', placeholder: `Filter ${Object.keys(DEX.items).length} items…`, value: itemSearch, oninput: () => ((itemSearch = itemSearchInput.value), paintItemList()) });
    paintItemTabs();
    paintItemList();

    mount(detailEl,
      section('creature', 1, 'Creature', sp.name, false, creatureBody),
      section('ability', 2, 'Ability', ABILITIES[m.ability ?? '']?.name ?? '—', false, abilityBody),
      section('moves', 3, 'Moves', `${m.moves.length}/${MOVES_PER_CREATURE} picked`, false, [
        h('div', { class: 'row', style: 'margin-bottom:8px' }, h('div', { class: 'grow' }, moveSearchInput), moveSortSel),
        moveTypeChips,
        moveCatChips,
        moveListEl,
      ]),
      section('item', 4, 'Held item', m.item ? (DEX.items[m.item]?.name ?? m.item) : 'none', false, [
        h('div', { class: 'row', style: 'margin-bottom:8px' }, h('div', { class: 'grow' }, itemSearchInput)),
        tabsEl, itemListEl]));
  };

  /** Scrolls the just-opened inline creature picker to the top of the viewport. */
  const landOnHost = (host: HTMLElement) => {
    requestAnimationFrame(() => host.scrollIntoView({ block: 'start' }));
  };

  const paintAll = (anchor?: HTMLElement | null) => {
    const restore = anchor?.id ? preserveScroll(anchor) : null;
    paintSlots();
    const kept = SCROLL_LISTS.map((id) => document.getElementById(id)?.scrollTop ?? 0);
    paintDetail();
    const now = `${active}:${draft.members[active].species}`;
    if (now === shown) SCROLL_LISTS.forEach((id, i) => { const list = document.getElementById(id); if (list) list.scrollTop = kept[i]; });
    shown = now;
    paintIssues();
    restore?.();
  };

  const saveBtn = h('button', {
    id: 'btn-save-team',
    onclick: async () => {
      const team = { name: draft.name.trim(), members: draft.members };
      saveBtn.disabled = true;
      try {
        const saved = existing ? await api.updateTeam(existing.id, team) : await api.createTeam(team);
        app.teams = [saved, ...app.teams.filter((t) => t.id !== saved.id)];
        app.setTeam(saved.id);
        dirty = false;
        sfx.saved();
        toast('Team saved');
        app.show('teams');
      } catch (e) {
        if (e instanceof ApiError && e.details.length) mount(issuesEl, h('ul', { class: 'err' }, e.details.map((d) => h('li', null, d))));
        toast(e instanceof Error ? e.message : 'Save failed', true);
        saveBtn.disabled = false;
      }
    },
  }, 'Save team');

  const back = async () => {
    if (dirty && !(await confirmBox('Discard unsaved changes?', 'Discard'))) return;
    app.show('teams');
  };

  paintAll();
  app.refreshCustom = () => paintAll(); // the custom-content toggle repaints the live editor draft
  return h('div', { class: 'ed' },
    h('div', { class: 'row ed-top' },
      h('button', { class: 'ghost small', onclick: back }, '← Teams'),
      h('h2', { class: 'grow' }, existing ? 'Edit team' : 'New team')),
    h('div', { class: 'panel ed-name' },
      h('label', { for: 'team-name' }, 'Team name'), nameInput),
    slotsWrap,
    detailEl,
    h('div', { class: 'panel' }, issuesEl, h('div', { class: 'row', style: 'margin-top:8px' }, saveBtn,
      h('button', { class: 'ghost', onclick: back }, 'Cancel'))),
  );
}
