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
import {
  ABILITIES, CUSTOM_ABILITIES, CUSTOM_ADDITIONS, CUSTOM_ITEMS, CUSTOM_MECHANICS, CUSTOM_MOVES,
  CUSTOM_SPECIES, FULL_DEX, TYPE_CHART, TYPES, underdogChangeSummary, typeEffectiveness,
  type MoveData, type Species, type TypeName,
} from '@arena/shared';
import {
  ARCANA_ABILITIES, ARCANA_ADDITIONS, ARCANA_MOVES, ARCANA_SPECIES,
  FOG_ACCURACY, FOG_SWITCH_HEAL, NIGHTFOG_BOOST, NIGHTFOG_DEFENSE, NIGHTFOG_WEAKEN,
  WEATHER_ADDITIONS, WEATHER_ABILITIES, WEATHER_MOVES, WEATHER_NAMES, WEATHER_TURNS,
} from '@arena/shared';
import { TYPE_COLORS, memberMini, spriteImg, typeBadge } from '../sprites';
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
  // The full 18×18 matrix leads — it is the board of strong/weak/immune at a glance —
  // and the per-type deep-dive (attacking or defending, one type at a time) follows.
  return h('div', null,
    h('p', { class: 'muted small guide-note' },
      'The chart the battle engine actually uses — imported from the game\'s typechart, never a second copy. When a move hits a creature with two types, both multipliers multiply (e.g. Fire against Water/Ground: ½ × 2 = 1×).'),
    h('h3', { style: 'margin-top:4px' }, 'The full chart — every type against every type'),
    matrix(),
    h('div', { class: 'tmx-legend' },
      LEGEND.map((k) => h('span', { class: 'key' },
        h('i', { class: `tmx-c ${k.cls}` }, k.glyph), k.text))),
    h('h3', { style: 'margin-top:14px' }, 'Focus on one type — attack with it, or defend with it'),
    h('p', { class: 'muted small' }, 'Pick a type below to see exactly what it hits and what hurts it.'),
    panel);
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
// Tab 2: custom mechanics (rendered from the registry + the content registries)

/** Lobby checkbox label per rules flag (UI copy — the checkbox itself lives in lobby.ts).
 *  Today every registered mechanic shares the one `customMechanics` checkbox; a mechanic
 *  with its own flag gets its entry here, or falls back to the raw flag key below. */
const FLAG_LABEL: Record<string, string> = {
  customMechanics: 'Enable custom mechanics in battle',
};

/** Player-facing copy only: the registry occasionally carries a developer pointer sentence
 *  ("The content lives in ./arcana.ts.") — strip it here instead of editing shared/. */
const playerCopy = (description: string | undefined) =>
  (description ?? '').replace(/\s*The content lives in \.?[/\w.-]+\s*\.\s*$/i, '')
    .replace(/\s*\.\s*$/, '.'); // keep one clean closing period

/** A section header inside a mechanic card. */
const gsec = (label: string) => h('h4', { class: 'gsec' }, label);

/** A species tile: real sprite (asset fallback handled by spriteImg), name and type badges. */
function speciesTile(sp: Species): HTMLElement {
  return h('div', { class: 'gtile', 'data-species': sp.id, title: sp.description },
    spriteImg(sp.id, 'front', 'sprite'),
    h('span', { class: 'grow' },
      h('b', null, sp.name),
      h('span', { class: 'gtypes' }, sp.types.map((t) => typeBadge(t))),
      h('span', { class: 'muted small' }, playerCopy(sp.description))));
}

/** A move card: type badge + name + category, the numbers, and what it does. */
function moveCard(mv: MoveData): HTMLElement {
  const facts = [
    mv.category === 'status' ? 'Status' : `${mv.category === 'physical' ? 'Phys' : 'Spec'} · ${mv.power ?? '—'} pow`,
    mv.accuracy === true ? 'always hits' : `${mv.accuracy}% acc`,
    `${mv.pp} PP`,
  ].join(' · ');
  return h('div', { class: 'gtile gmove', 'data-move': mv.id, title: mv.description },
    h('span', { class: 'card-title' }, typeBadge(mv.type), h('b', null, mv.name)),
    h('span', { class: 'muted small' }, facts),
    h('span', { class: 'muted small gdesc' }, playerCopy(mv.description)));
}

/** An ability row. */
function abilityRow(a: { id: string; name: string; description: string }): HTMLElement {
  return h('li', { 'data-ability': a.id }, h('b', null, a.name), ' — ',
    h('span', { class: 'muted small' }, playerCopy(a.description)));
}

/** Ability / move names for the "added to existing creatures" rows: the custom registries
 *  first, the real dex as fallback (additions always point at custom content today). */
const abilityName = (id: string) => CUSTOM_ABILITIES[id]?.name ?? ARCANA_ABILITIES[id]?.name ?? ABILITIES[id]?.name ?? id;
const moveName = (id: string) => CUSTOM_MOVES[id]?.name ?? ARCANA_MOVES[id]?.name ?? WEATHER_MOVES[id]?.name ?? FULL_DEX.moves[id]?.name ?? id;

/** The existing creatures that gained content: one row per species with its additions. */
function additionsList(adds: Record<string, { moves?: string[]; abilities?: string[] }>): HTMLElement {
  return h('ul', { class: 'list gadd' },
    Object.entries(adds).map(([id, add]) => {
      const name = FULL_DEX.species[id]?.name ?? id;
      return h('li', { 'data-added': id },
        memberMini({ species: id }),
        h('b', null, name),
        h('span', { class: 'gadd-chips' },
          (add.abilities ?? []).map((a) => h('span', { class: 'pill', title: 'gained ability' }, `＋ ${abilityName(a)}`)),
          (add.moves ?? []).map((mv) => h('span', { class: 'pill', title: 'gained move' }, `＋ ${moveName(mv)}`))));
    }));
}

/** The full content of one mechanic, section by section. Everything comes from the
 *  registries the mechanic's data lives in — nothing hand-written here can drift:
 *  · underdog: its 13 items from CUSTOM_ITEMS (summary line via underdogChangeSummary).
 *  · originals: creatures/moves/abilities from CUSTOM_SPECIES/CUSTOM_MOVES/CUSTOM_ABILITIES,
 *    plus the existing species that gained content, from CUSTOM_ADDITIONS.
 *  · arcana: the registry entry carries no id lists; its content is the ARCANA_* registries
 *    in shared/src/data/arcana.ts (species, moves, abilities, additions to existing species). */
function mechanicContent(m: (typeof CUSTOM_MECHANICS)[number]): HTMLElement[] {
  if (m.id === 'underdog') {
    return [gsec(`Items it ships (${m.itemIds.length})`),
      h('div', { class: 'gcards' }, m.itemIds.map((id) => {
        const item = CUSTOM_ITEMS[id];
        return h('div', { class: 'gtile gitem', 'data-item': id, title: item?.description },
          h('span', { class: 'card-title' }, h('b', null, item?.name ?? id)),
          h('span', { class: 'custom-changes' }, underdogChangeSummary(id)));
      }))];
  }
  if (m.id === 'originals') {
    return [
      gsec(`New creatures (${m.speciesIds?.length ?? 0})`),
      h('div', { class: 'gcards' }, (m.speciesIds ?? []).map((id) => CUSTOM_SPECIES[id] && speciesTile(CUSTOM_SPECIES[id]))),
      gsec(`New moves (${m.moveIds?.length ?? 0})`),
      h('div', { class: 'gcards' }, (m.moveIds ?? []).map((id) => CUSTOM_MOVES[id] && moveCard(CUSTOM_MOVES[id]))),
      gsec(`New abilities (${m.abilityIds?.length ?? 0})`),
      h('ul', { class: 'list' }, (m.abilityIds ?? []).map((id) => CUSTOM_ABILITIES[id] && abilityRow(CUSTOM_ABILITIES[id]))),
      gsec(`Added to creatures that already exist (${Object.keys(CUSTOM_ADDITIONS).length})`),
      additionsList(CUSTOM_ADDITIONS)];
  }
  if (m.id === 'arcana') {
    const species = Object.values(ARCANA_SPECIES);
    const moves = Object.values(ARCANA_MOVES);
    const abilities = Object.values(ARCANA_ABILITIES);
    return [
      gsec(`New creatures (${species.length})`),
      h('div', { class: 'gcards' }, species.map(speciesTile)),
      gsec(`New moves (${moves.length})`),
      h('div', { class: 'gcards' }, moves.map(moveCard)),
      gsec(`New abilities (${abilities.length})`),
      h('ul', { class: 'list' }, abilities.map(abilityRow)),
      gsec(`Added to creatures that already exist (${Object.keys(ARCANA_ADDITIONS).length})`),
      additionsList(ARCANA_ADDITIONS)];
  }
  if (m.id === 'nightfog') {
    // The numbers come from the exported nightfog.ts constants (the engine's own values),
    // never restated here: the two type-boost / defense / accuracy / switch-heal factors
    // below are the same bindings damage.ts and engine.ts read. The sleep extension and
    // the Deep Night heal-move fractions are engine-inline only, so they stay worded.
    const mult = (x: number) => `×${+x.toFixed(2)}`;
    const frac = (x: number) => { // exact small fraction, e.g. 1/8, 1/16
      for (let d = 2; d <= 16; d++) if (Math.abs(x * d - Math.round(x * d)) < 1e-9) return `${Math.round(x * d)}/${d}`;
      return `${x}`;
    };
    return [
      gsec(`New weathers (${WEATHER_TURNS} turns each)`),
      h('ul', { class: 'list' },
        h('li', null, h('b', null, WEATHER_NAMES.deepnight),
          ` — Dark moves ${mult(NIGHTFOG_BOOST)}, Fairy moves ${mult(NIGHTFOG_WEAKEN)}, Dark types ${mult(NIGHTFOG_DEFENSE)} Sp. Def; sleep lasts one extra turn, and Moonlight heals 2/3 while Synthesis and Morning Sun drop to 1/4.`),
        h('li', null, h('b', null, WEATHER_NAMES.fog),
          ` — Ghost moves ${mult(NIGHTFOG_BOOST)}, Ghost types ${mult(NIGHTFOG_DEFENSE)} Defense and heal ${frac(FOG_SWITCH_HEAL)} on switching out; everyone else has ${mult(FOG_ACCURACY)} accuracy. Defog clears it.`)),
      gsec(`New moves (${m.moveIds?.length ?? 0})`),
      h('div', { class: 'gcards' }, (m.moveIds ?? []).map((id) => WEATHER_MOVES[id] && moveCard(WEATHER_MOVES[id]))),
      gsec(`New abilities (${m.abilityIds?.length ?? 0})`),
      h('ul', { class: 'list' }, (m.abilityIds ?? []).map((id) => WEATHER_ABILITIES[id] && abilityRow(WEATHER_ABILITIES[id]))),
      gsec(`Added to creatures that already exist (${Object.keys(WEATHER_ADDITIONS).length})`),
      additionsList(WEATHER_ADDITIONS)];
  }
  return []; // a future mechanic without content sections yet
}

function mechanicCard(m: (typeof CUSTOM_MECHANICS)[number]): HTMLElement {
  return h('div', { class: 'mech', 'data-mech': m.id },
    h('h3', null, m.name, h('span', { class: 'mid' }, m.id)),
    h('p', null, playerCopy(m.description)),
    ...mechanicContent(m),
    h('p', { class: 'mwhere muted small' },
      h('b', null, 'On in battle: '), 'Lobby → “Rules for the battle you start” → tick ',
      `"${FLAG_LABEL[m.flag] ?? m.flag}". `, h('br'),
      h('b', null, 'What you see: '), '⚙ Settings → “Custom-mechanics content” controls whether this mechanic\'s items appear in the editor (with a CUSTOM badge) — that switch never affects battles.'));
}

function renderCustomMechanics(): HTMLElement {
  return h('div', null,
    h('p', { class: 'muted small guide-note' },
      'These mechanics do not belong to the real Pokémon games. Each one is read live from the game\'s mechanic registry — a mechanic registered there shows up here automatically, along with all the creatures, moves, abilities and items it adds (including the additions to creatures that already exist). Battles only use them when the lobby rules checkbox is ticked; otherwise every piece of custom content is inert.'),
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
