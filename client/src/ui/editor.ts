import { calcStats, DEX, GENERATIONS, MEGAS, MOVES_PER_CREATURE, TEAM_SIZE, TYPES, speciesClass, validateTeam, type MoveTarget, type SavedTeam, type TeamMemberSet, type TypeName } from '@arena/shared';
import { ABILITIES } from '@arena/shared';

import { api, ApiError } from '../net/api';
import { spriteImg, itemIcon, typeBadge } from '../sprites';
import type { App } from './app';
import { confirmBox, h, mount, toast } from './h';

export const TARGET_LABEL: Record<MoveTarget, string> = {
  opponent: 'one foe', allOpponents: 'all foes', allAdjacent: 'all others', self: 'self', ally: 'ally', field: 'field', userSide: 'your side', foeSide: 'foe side', userAndAllies: 'you + ally',
};

type Draft = { name: string; members: TeamMemberSet[] };
const empty = (): TeamMemberSet => ({ species: '', moves: [], item: '' });
/** Item picker tabs: '' = all. */
const ITEM_TABS: { id: '' | 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega'; name: string }[] = [
  { id: '', name: 'All' }, { id: 'berries', name: 'Berries' }, { id: 'choice', name: 'Choice' },
  { id: 'offense', name: 'Offense' }, { id: 'defense', name: 'Defense' }, { id: 'recovery', name: 'Recovery' },
  { id: 'utility', name: 'Utility' }, { id: 'mega', name: 'Mega' },
];

export function renderEditor(app: App, existing?: SavedTeam) {
  const draft: Draft = existing
    ? structuredClone({ name: existing.name, members: existing.members })
    : { name: `Team ${app.teams.length + 1}`, members: [] };
  while (draft.members.length < TEAM_SIZE) draft.members.push(empty());
  let active = draft.members.findIndex((m) => !m.species);
  if (active < 0) active = 0;
  let search = '';
  let typeFilter: TypeName | '' = '';
  /** '' = all regions; otherwise a GENERATIONS id. */
  let region = '';
  /** '' = all item tabs; otherwise an item category. */
  let itemTab: '' | 'berries' | 'choice' | 'offense' | 'defense' | 'recovery' | 'utility' | 'mega' = '';
  /** Editor preview: '' = auto (the held stone's forme), 'normal' = base forme, otherwise a MEGAS id. */
  let megaView: '' | 'normal' | string = '';
  let dirty = false;

  const slotsEl = h('div', { class: 'slots' });
  const detailEl = h('div', { class: 'panel' });
  const issuesEl = h('div', { class: 'small' });
  const nameInput = h('input', { id: 'team-name', maxLength: 30, value: draft.name, oninput: () => ((draft.name = nameInput.value), (dirty = true), paintIssues()) });

  const usedSpecies = (except: number) => new Set(draft.members.filter((_, i) => i !== except).map((m) => m.species).filter(Boolean));
  const usedItems = (except: number) => new Set(draft.members.filter((_, i) => i !== except).map((m) => m.item).filter(Boolean));

  const paintSlots = () => {
    mount(slotsEl, draft.members.map((m, i) => {
      const sp = DEX.species[m.species];
      const forme = Object.values(MEGAS).find((mg) => mg.base === m.species && mg.stone && mg.stone === m.item);
      return h('div', { class: `slot${i === active ? ' active' : ''}${sp ? '' : ' empty'}`, id: `slot-${i}`, onclick: () => ((active = i), (megaView = ''), paintAll()) },
        sp
          ? [spriteImg(sp.id), h('div', { class: 'name' }, sp.name, forme ? h('span', { class: 'tag' }, 'FORME') : null),
             h('div', { class: 'small muted memberitem' }, m.item ? [itemIcon(m.item), h('span', null, DEX.items[m.item]?.name ?? '')] : 'no item'),
             h('div', { class: 'small muted' }, `${m.moves.length}/4 moves`)]
          : h('span', null, `+ Slot ${i + 1}`));
    }));
  };

  const paintIssues = () => {
    const v = validateTeam(DEX, { name: draft.name, members: draft.members });
    mount(issuesEl, v.ok
      ? h('p', { class: 'ok' }, 'Team is ready to battle.')
      : h('ul', { class: 'err', style: 'margin:4px 0;padding-left:18px' }, v.errors.slice(0, 6).map((e) => h('li', null, e))));
    saveBtn.disabled = !v.ok;
  };

  const speciesPicker = (m: TeamMemberSet) => {
    const grid = h('div', { class: 'picker' });
    const regionsEl = h('div', { class: 'regions' });
    const paintRegions = () => mount(regionsEl, [{ id: '', name: 'All' }, ...GENERATIONS].map((g) =>
      h('button', { class: `region${region === g.id ? ' on' : ''}`, id: `region-${g.id || 'all'}`, onclick: () => { region = g.id; paintRegions(); paintGrid(); } }, g.name)));
    const paintGrid = () => {
      const used = usedSpecies(active);
      const q = search.toLowerCase();
      const gen = GENERATIONS.find((g) => g.id === region);
      const list = Object.values(DEX.species)
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) => (!q || s.name.toLowerCase().includes(q))
          && (!typeFilter || s.types.includes(typeFilter))
          && (!gen || (i >= gen.first && i <= gen.last)))
        .map(({ s }) => s);
      mount(grid, list.length ? list.map((s) => h('button', {
        class: `pick${m.species === s.id ? ' on' : ''}`, id: `pick-${s.id}`, disabled: used.has(s.id),
        title: used.has(s.id) ? 'Already on your team' : speciesClass(s.id) ? `${s.description} (${speciesClass(s.id)}: can be blocked per battle)` : s.description,
        onclick: () => {
          m.species = s.id;
          m.moves = m.moves.filter((x) => s.learnset.includes(x));
          if (!s.abilities.includes(m.ability ?? '')) m.ability = s.abilities[0];
          dirty = true;
          paintAll();
        },
      }, spriteImg(s.id), h('div', null, s.name, speciesClass(s.id) ? h('span', { class: 'tag' }, speciesClass(s.id) === 'legendary' ? ' L' : ' M') : null), h('div', null, s.types.map(typeBadge)))) : h('p', { class: 'muted' }, 'No match.'));
    };
    const searchInput = h('input', { placeholder: 'Search creatures', value: search, id: 'species-search', oninput: () => ((search = searchInput.value), paintGrid()) });
    const typeSel = h('select', { onchange: () => ((typeFilter = typeSel.value as TypeName | ''), paintGrid()) },
      h('option', { value: '' }, 'All types'), TYPES.map((t) => h('option', { value: t, selected: t === typeFilter }, t)));
    paintRegions();
    paintGrid();
    return h('div', null,
      h('div', { class: 'row', style: 'margin-bottom:6px' }, regionsEl),
      h('div', { class: 'row', style: 'margin-bottom:6px' }, h('div', { class: 'grow' }, searchInput), h('div', null, typeSel)), grid);
  };

  const paintDetail = () => {
    const m = draft.members[active];
    const sp = DEX.species[m.species];
    if (!sp) {
      mount(detailEl, h('h3', null, `Slot ${active + 1}: choose a creature`), speciesPicker(m));
      return;
    }
    const megas = Object.values(MEGAS).filter((mg) => mg.base === sp.id);
    const heldMega = megas.find((mg) => mg.stone && mg.stone === m.item);
    if (megaView && megaView !== 'normal' && !megas.some((mg) => mg.id === megaView)) megaView = '';
    const view = megaView === 'normal' ? '' : (megaView || heldMega?.id || '');
    const mega = megas.find((mg) => mg.id === view);
    const usedI = usedItems(active);
    let changing = false;
    const stats = calcStats(sp.baseStats);

    const statRows = (shown: typeof sp.baseStats, base: typeof sp.baseStats) => (['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const).map((k) => {
      const delta = shown[k] - base[k];
      return h('div', { class: 'stat' },
        h('span', null, { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' }[k]),
        h('b', null, shown[k], delta ? h('span', { class: `small ${delta > 0 ? 'ok' : 'err'}` }, ` ${delta > 0 ? '+' : ''}${delta}`) : null),
        h('div', null, h('div', { class: 'bar', style: `width:${Math.min(100, shown[k] / 1.5)}%` })),
      );
    });

    const formeToggle = megas.length ? h('div', { class: 'regions', style: 'margin:8px 0' },
      h('button', { class: `region${view ? '' : ' on'}`, onclick: () => { megaView = 'normal'; paintDetail(); } }, 'Normal'),
      megas.map((mg) => h('button', { class: `region${view === mg.id ? ' on' : ''}`, onclick: () => { megaView = mg.id; paintDetail(); } }, mg.name))) : null;

    const formeHeader = mega
      ? h('div', { class: 'row' },
          spriteImg(mega.id, 'front', 'sprite big'),
          h('div', { class: 'grow' },
            h('h2', null, mega.name, ' ', mega.types.map(typeBadge)),
            h('div', { class: 'muted small' }, DEX.items[mega.stone]?.description ?? ''),
            h('div', { class: 'muted small' }, mega.ability
              ? `While transformed the ability becomes ${ABILITIES[mega.ability]?.name ?? mega.ability} (${ABILITIES[mega.ability]?.description ?? ''}).`
              : 'This forme has no battle ability.'),
            h('div', { class: 'muted small' }, `Lv50 stats: ${calcStats({ ...mega.baseStats, hp: sp.baseStats.hp }).hp} HP · ${calcStats(mega.baseStats).atk} Atk · ${calcStats(mega.baseStats).def} Def · ${calcStats(mega.baseStats).spa} SpA · ${calcStats(mega.baseStats).spd} SpD · ${calcStats(mega.baseStats).spe} Spe`)),
          h('div', { style: 'min-width:220px' }, statRows({ ...mega.baseStats, hp: sp.baseStats.hp }, sp.baseStats)))
      : h('div', { class: 'row' },
          spriteImg(sp.id, 'front', 'sprite big'),
          h('div', { class: 'grow' },
            h('h2', null, sp.name, ' ', sp.types.map(typeBadge)),
            h('div', { class: 'muted small' }, sp.description ?? ''),
            heldMega
              ? h('p', { class: 'ok small' }, `Holding ${DEX.items[heldMega.stone]?.name ?? heldMega.stone} — this creature can Mega Evolve into ${heldMega.name} in battle (once per battle, you choose when). Its ability and stats then change: check the ${heldMega.name} tab.`)
              : null,
            h('div', { class: 'muted small' }, `Lv50 stats: ${stats.hp} HP · ${stats.atk} Atk · ${stats.def} Def · ${stats.spa} SpA · ${stats.spd} SpD · ${stats.spe} Spe`)),
          h('div', { style: 'min-width:220px' }, statRows(sp.baseStats, sp.baseStats)));

    const stoneHint = mega && !heldMega
      ? h('div', { class: 'row', style: 'margin:8px 0' },
          h('button', {
            class: 'small', disabled: usedI.has(mega.stone),
            title: usedI.has(mega.stone) ? 'Another creature holds this item' : '',
            onclick: () => { m.item = mega.stone; dirty = true; paintAll(); },
          }, `Hold ${DEX.items[mega.stone]?.name ?? mega.stone}`),
          h('span', { class: 'muted small' }, DEX.items[mega.stone]?.description ?? ''))
      : null;

    const moveList = h('div', { class: 'moves' }, sp.learnset.map((id) => {
      const mv = DEX.moves[id];
      const on = m.moves.includes(id);
      return h('button', {
        class: `move${on ? ' on' : ''}`, id: `move-${id}`,
        disabled: !on && m.moves.length >= MOVES_PER_CREATURE,
        onclick: () => {
          m.moves = on ? m.moves.filter((x) => x !== id) : [...m.moves, id];
          dirty = true;
          paintAll();
        },
      },
      h('span', null, typeBadge(mv.type), ' ', mv.name, on ? ' ✓' : ''),
      h('span', { class: 'meta' }, `${mv.category}${mv.power ? ` · ${mv.power} pow` : ''} · ${mv.accuracy === true ? '—' : mv.accuracy + '%'} acc · ${mv.pp} PP${mv.priority ? ` · priority ${mv.priority > 0 ? '+' : ''}${mv.priority}` : ''} · ${TARGET_LABEL[mv.target]}`),
      h('span', { class: 'meta' }, mv.description ?? ''));
    }));
    const itemList = h('div', { class: 'items' }, Object.values(DEX.items)
      .filter((it) => !itemTab || it.category === itemTab)
      .map((it) => h('button', {
      class: `move${m.item === it.id ? ' on' : ''}`, id: `item-${it.id}`,
      disabled: usedI.has(it.id), title: usedI.has(it.id) ? 'Another creature holds this item' : '',
      onclick: () => {
        m.item = m.item === it.id ? '' : it.id;
        dirty = true;
        paintAll();
      },
    }, itemIcon(it.id), h('span', null, it.name, m.item === it.id ? ' ✓' : ''), h('span', { class: 'meta' }, it.description))));
    const itemTabs = h('div', { class: 'regions' },
      ITEM_TABS.map((t) => h('button', { class: `region${itemTab === t.id ? ' on' : ''}`, id: t.id ? `itemtab-${t.id}` : 'itemtab-all', onclick: () => { itemTab = t.id; paintDetail(); } }, t.name)));

    mount(detailEl,
      formeHeader,
      formeToggle,
      stoneHint,
      h('div', { class: 'row', style: 'margin:8px 0' },
        h('button', { class: 'ghost small', onclick: () => { changing = !changing; paintDetailChanging(); } }, 'Change creature'),
        h('button', { class: 'ghost small', onclick: () => { draft.members[active] = empty(); megaView = ''; dirty = true; paintAll(); } }, 'Remove')),
      h('div', { id: 'change-host' }),
      h('h3', null, 'Ability'),
      (() => {
        const stoneTaken = (stone: string) => usedI.has(stone) && m.item !== stone;
        const baseCards = sp.abilities.map((a) => h('button', {
          class: `move${mega ? '' : m.ability === a ? ' on' : ''}`, id: `ability-${a}`,
          onclick: () => { m.ability = a; dirty = true; paintAll(); },
        },
          h('span', null, ABILITIES[a]?.name ?? a, !mega && m.ability === a ? ' ✓' : ''),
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
            onclick: () => { if (mg.stone && m.item !== mg.stone) m.item = mg.stone; megaView = mg.id; dirty = true; paintAll(); },
          },
            h('span', null, ability || 'No battle ability', h('span', { class: 'tag' }, mg.name), view === mg.id ? ' ✓' : ''),
            h('span', { class: 'meta' }, `${ABILITIES[mg.ability]?.description ?? 'This forme has no battle ability.'} ${requirement}`));
        });
        return h('div', { class: 'items' }, [...baseCards, ...formeCards]);
      })(),
      mega ? h('p', { class: 'muted small' }, 'The ✓ marks the ability the creature will have in its current forme: the base abilities apply until it Mega Evolves, the tagged card applies while transformed.') : null,
      h('h3', null, `Moves (${m.moves.length}/${MOVES_PER_CREATURE})`), moveList,
      h('h3', { style: 'margin-top:12px' }, 'Held item'), itemTabs, itemList,
    );
    const paintDetailChanging = () => {
      const host = detailEl.querySelector('#change-host')!;
      host.replaceChildren(...(changing ? [speciesPicker(m)] : []));
    };
  };

  const paintAll = () => {
    paintSlots();
    paintDetail();
    paintIssues();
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
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('button', { class: 'ghost small', onclick: back }, '← Teams'),
      h('h2', { class: 'grow' }, existing ? 'Edit team' : 'New team')),
    h('div', { class: 'panel' },
      h('label', { for: 'team-name' }, 'Team name'), nameInput,
      h('div', { style: 'margin-top:10px' }, slotsEl)),
    detailEl,
    h('div', { class: 'panel' }, issuesEl, h('div', { class: 'row', style: 'margin-top:8px' }, saveBtn,
      h('button', { class: 'ghost', onclick: back }, 'Cancel'))),
  );
}
