// Mechanics Guide: a full-screen reference view opened from the topbar ☰ menu (Guide).
// It explains the game's mechanics to players with public, static reference data only —
// nothing per-battle is ever rendered here, and the battle engine is untouched (this file
// only READS shared/ sources of truth).
//
// Structure: a left sidebar of tabs (data-driven: add an entry to GUIDE_TABS and it shows
// up — no other change) and a content panel that repaints on tab switch. Today's tabs:
//   · Type board — the type effectiveness chart, imported from shared/src/typechart.ts.
//   · Custom mechanics — every registered mechanic, rendered FROM the CUSTOM_MECHANICS
//     registry in shared/src/data/custom.ts so future mechanics appear automatically.
import { CUSTOM_MECHANICS, TYPE_CHART, TYPES, typeEffectiveness, type TypeName } from '@arena/shared';
import { TYPE_COLORS, typeBadge } from '../sprites';
import type { App } from './app';
import { h } from './h';

const TYPES_LIST = TYPES as readonly TypeName[];

// ---------------------------------------------------------------------------
// Tab 1: the type board

type Rel = 2 | 0.5 | 0 | 1;

/** Single-type multiplier of `attack` against one defender type (typechart.ts is the truth). */
const relOf = (attack: TypeName, def: TypeName): Rel => (typeEffectiveness(attack, [def]) as Rel);

/** Raw table entry for the matrix cells: the same truth, read straight off TYPE_CHART. */
const tableRel = (attack: TypeName, def: TypeName): Rel => ((TYPE_CHART[attack][def] ?? 1) as Rel);

const REL_INFO: Record<Rel, { label: string; note: string; heading: string; cls: string }> = {
  2: { label: '2×', note: 'deals double damage', heading: 'Super effective', cls: 'is2' },
  0.5: { label: '½×', note: 'deals half damage', heading: 'Not very effective', cls: 'is05' },
  0: { label: '0×', note: 'no effect at all', heading: 'No effect', cls: 'is0' },
  1: { label: '1×', note: 'neutral damage', heading: 'Neutral', cls: 'is1' },
};

const LEGEND: { cls: string; glyph: string; text: string }[] = [
  { cls: 't2', glyph: '2×', text: 'Super effective — 2× damage' },
  { cls: 't05', glyph: '½×', text: 'Resisted — ½× damage' },
  { cls: 't0', glyph: '0×', text: 'Immune — 0× damage' },
  { cls: 't1', glyph: '1×', text: 'Neutral — 1× damage' },
];

/** One grouped row of the board ("Super effective — 2×" + the type badges in it). */
function relRow(rel: Rel, types: TypeName[]) {
  const info = REL_INFO[rel];
  return h('div', { class: `teff ${info.cls}` },
    h('h4', null, info.heading, h('span', { class: 'mult' }, `${info.label} — ${info.note}`)),
    h('div', { class: 'teff-chips' },
      types.length ? types.map((t) => typeBadge(t)) : h('span', { class: 'muted small' }, 'none')));
}

/**
 * The per-type board. `mode` = attacking (what MY type does to the others) or defending
 * (what hurts MY type) — the same chart read from the two sides, both clearly labeled.
 * Repaints only the right-hand panel (type pick / mode switch), never the page.
 */
function renderTypeBoard(): HTMLElement {
  // Local tab state: the chip row and the atk/def segment mutate these and repaint only
  // the panel (repaint closes over these bindings — never shadow them in a helper).
  let mode: 'atk' | 'def' = 'atk';
  let sel: TypeName = 'Fire';
  const panel = h('div', null);
  const repaint = () => panel.replaceChildren(board());
  const board = () => {
    const picking = mode === 'atk' ? 'Attacking type' : 'Defending type';
    const question = mode === 'atk'
      ? `What does ${sel} do to the other types?`
      : `What hurts a ${sel} creature?`;
    const chips = h('div', { class: 'gtype-row' },
      TYPES_LIST.map((t) => h('button', {
        class: `gtype-chip${t === sel ? ' on' : ''}`,
        style: `background:${TYPE_COLORS[t]}`,
        title: `${picking}: ${t}`,
        onclick: () => { sel = t; repaint(); },
      }, t)));
    const groups = ([2, 0.5, 0, 1] as Rel[]).map((rel) => relRow(rel,
      TYPES_LIST.filter((t) => relOf(mode === 'atk' ? sel : t, mode === 'atk' ? t : sel) === rel)));
    const seg = h('div', { class: 'seg' }, (['atk', 'def'] as const).map((m) => h('button', {
      class: m === mode ? 'on' : '',
      onclick: () => { mode = m; repaint(); },
    }, m === 'atk' ? 'Attacking — my hits' : 'Defending — hits on me')));
    return h('div', null,
      h('div', { class: 'tsel' }, seg, h('b', null, question)),
      chips,
      h('div', null, groups));
  };
  repaint();
  return h('div', null,
    h('p', { class: 'muted small guide-note' },
      'The chart the battle engine actually uses — imported from the game\'s typechart, never a second copy. When a move hits a creature with two types, both multipliers multiply (e.g. Fire against Water/Ground: ½ × 2 = 1×).'),
    panel,
    h('h3', { style: 'margin-top:14px' }, 'The full chart — rows attack, columns defend'),
    matrix(),
    h('div', { class: 'tmx-legend' },
      LEGEND.map((k) => h('span', { class: 'key' },
        h('i', { class: `tmx-c ${k.cls}` }, k.glyph), k.text))));
}

/** The full 18×18 matrix: rows attack, columns defend. Every cell comes straight from
 *  TYPE_CHART (missing = 1); cells carry data-atk/data-def so tests can probe real pairs. */
function matrix(): HTMLElement {
  const cell = (atk: TypeName, def: TypeName) => {
    const rel = tableRel(atk, def);
    const cls = rel === 2 ? 't2' : rel === 0.5 ? 't05' : rel === 0 ? 't0' : 't1';
    return h('span', {
      class: `tmx-c ${cls}`.trim(), 'data-atk': atk, 'data-def': def,
      title: `${atk} → ${def}: ${REL_INFO[rel].label}`,
    }, rel === 1 ? '' : REL_INFO[rel].label);
  };
  return h('div', { class: 'tmx-wrap' },
    h('div', { class: 'tmx', role: 'grid', 'aria-label': 'Full type effectiveness chart' },
      h('span', { class: 'h corner' }, 'ATK ↓ / DEF →'),
      // Column headers run vertically (writing-mode) so every full type name reads on its
      // own — same words, same capitalization as the row pills, no run-together labels.
      TYPES_LIST.map((d) => h('span', { class: 'h ch', style: `background:${TYPE_COLORS[d]}`, 'data-def': d }, d)),
      TYPES_LIST.flatMap((a) => [
        h('span', { class: 'rowh', style: `background:${TYPE_COLORS[a]}` }, a),
        ...TYPES_LIST.map((d) => cell(a, d)),
      ])));
}

// ---------------------------------------------------------------------------
// Tab 2: custom mechanics (rendered from the registry)

/** Lobby checkbox label per rules flag (UI copy — the checkbox itself lives in lobby.ts).
 *  Today every registered mechanic shares the one `customMechanics` checkbox; a mechanic
 *  with its own flag gets its entry here, or falls back to the raw flag key below. */
const FLAG_LABEL: Record<string, string> = {
  customMechanics: 'Enable custom mechanics in battle',
};

/** One mechanic card, built entirely from its registry entry: name, id, description, the
 *  content it ships (counts from the id lists) and where the player turns it on. */

/** Player-facing copy only: the registry occasionally carries a developer pointer sentence
 *  ("The content lives in ./arcana.ts.") — strip it here instead of editing shared/. */
const playerCopy = (description: string) =>
  description.replace(/\s*The content lives in \.?[/\w.-]+\s*\.\s*$/i, '')
    .replace(/\s*\.\s*$/, '.'); // keep one clean closing period

function mechanicCard(m: (typeof CUSTOM_MECHANICS)[number]): HTMLElement {
  const ships: string[] = [];
  if (m.itemIds.length) ships.push(`${m.itemIds.length} item${m.itemIds.length > 1 ? 's' : ''}`);
  if (m.speciesIds?.length) ships.push(`${m.speciesIds.length} creature${m.speciesIds.length > 1 ? 's' : ''}`);
  if (m.moveIds?.length) ships.push(`${m.moveIds.length} move${m.moveIds.length > 1 ? 's' : ''}`);
  if (m.abilityIds?.length) ships.push(`${m.abilityIds.length} abilit${m.abilityIds.length > 1 ? 'ies' : 'y'}`);
  return h('div', { class: 'mech', 'data-mech': m.id },
    h('h3', null, m.name, h('span', { class: 'mid' }, m.id)),
    h('p', null, playerCopy(m.description)),
    ships.length ? h('div', { class: 'mships', title: 'Content this mechanic adds to the game' }, ships.map((s) => h('span', null, s))) : null,
    h('p', { class: 'mwhere muted small' },
      h('b', null, 'On in battle: '), 'Lobby → “Rules for the battle you start” → tick ',
      `"${FLAG_LABEL[m.flag] ?? m.flag}". `, h('br'),
      h('b', null, 'What you see: '), '⚙ Settings → “Custom-mechanics content” controls whether this mechanic\'s items appear in the editor (with a CUSTOM badge) — that switch never affects battles.'));
}

function renderCustomMechanics(): HTMLElement {
  return h('div', null,
    h('p', { class: 'muted small guide-note' },
      'These mechanics do not belong to the real Pokémon games. Each one is read live from the game\'s mechanic registry — a mechanic registered there shows up here automatically. Battles only use them when the lobby rules checkbox is ticked; otherwise every piece of custom content is inert.'),
    CUSTOM_MECHANICS.map(mechanicCard));
}

// ---------------------------------------------------------------------------
// The screen: data-driven sidebar + content panel

interface GuideTab {
  id: string;
  name: string;
  icon: string;
  sub: string;
  render: () => HTMLElement;
}

const GUIDE_TABS: GuideTab[] = [
  { id: 'types', name: 'Type board', icon: '🎯', sub: 'Weaknesses, resistances & immunities', render: renderTypeBoard },
  { id: 'custom', name: 'Custom mechanics', icon: '🧩', sub: 'The mechanics we added ourselves', render: renderCustomMechanics },
];

/** Renders the Guide screen. Tab state is local: switching tabs repaints only the content
 *  panel, so the page never scroll-jumps. Back goes to the lobby — or to the login screen
 *  when the Guide was opened from there (it is public reference data, playable or not). */
export function renderGuide(app: App) {
  let tabId = GUIDE_TABS[0].id;
  const content = h('div', { class: 'panel', 'data-guide-content': '' });
  const nav = h('nav', { class: 'guide-nav', 'aria-label': 'Guide topics' },
    GUIDE_TABS.map((t) => h('button', {
      class: `gnav${t.id === tabId ? ' on' : ''}`,
      'data-gtab': t.id,
      onclick: () => {
        tabId = t.id;
        nav.querySelectorAll('.gnav').forEach((b) => b.classList.toggle('on', b.getAttribute('data-gtab') === tabId));
        content.replaceChildren(t.render());
      },
    }, t.icon, h('span', null, t.name), h('span', { class: 'gsub' }, t.sub))));
  content.replaceChildren(GUIDE_TABS[0].render());
  return h('div', null,
    h('div', { class: 'guide-top' },
      h('button', { class: 'ghost small', onclick: () => app.show(app.username ? 'lobby' : 'login') }, '← Back'),
      h('h2', null, '📖 Mechanics Guide'),
      h('span', { class: 'muted small' }, 'How the game works — public reference, always in sync with the engine.')),
    h('div', { class: 'guide-layout' }, nav, content));
}
