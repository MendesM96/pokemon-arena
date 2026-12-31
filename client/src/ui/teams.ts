import { DEX, copyTeamName, randomSeed, randomTeam } from '@arena/shared';
import { api } from '../net/api';
import { sfx } from '../sound';
import { memberChip, memberMini } from '../sprites';
import { backButton, type App } from './app';
import { confirmBox, h, toast } from './h';

export function renderTeams(app: App) {
  const list = h('ul', { class: 'list teams' });
  // Which team's detail is expanded (accordion: opening one collapses the others).
  // Session-level only — it lives with this screen and is never persisted.
  let openTeam: string | null = null;
  const paint = () => {
    list.replaceChildren(...(app.teams.length ? app.teams.map((t) => {
      const open = openTeam === t.id;
      // Compact summary head: name + quiet icon actions (Edit/Delete) on one line, six
      // mini sprite tiles below. Tappable to toggle the full memberChip grid below (the
      // chevron is the affordance; aria-expanded for assistive tech).
      const head = h('div', {
        class: `team-head${open ? ' open' : ''}`, role: 'button', tabindex: 0,
        'aria-expanded': String(open), 'aria-label': `${open ? 'Collapse' : 'Expand'} ${t.name}`,
      },
        h('div', { class: 'row team-top' },
          h('b', { class: 'grow' }, t.name),
          h('button', {
            class: 'tact tact-edit', 'aria-label': 'Edit team', title: 'Edit team',
            onclick: (e: Event) => { e.stopPropagation(); app.show('editor', t); },
          }, '✎'),
          h('button', {
            class: 'tact tact-copy', 'aria-label': 'Copy team', title: 'Create a copy of this team',
            onclick: async (e: Event) => {
              e.stopPropagation();
              // Client-side compose (read team → POST as a new one): the copy was already a
              // valid team, so it passes the same server-side validation, gets a fresh id,
              // and counts against the teams limit exactly like a hand-built team.
              try {
                const name = copyTeamName(t.name, app.teams.map((x) => x.name));
                const copy = await api.createTeam({ name, members: structuredClone(t.members) });
                app.teams.unshift(copy);
                app.setTeam(copy.id);
                paint();
                sfx.saved();
                toast(`Team copied as "${copy.name}"`);
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Copy failed', true);
              }
            },
          }, '⧉'),
          h('button', {
            class: 'tact tact-del', 'aria-label': 'Delete team', title: 'Delete team',
            onclick: async (e: Event) => {
              e.stopPropagation();
              if (!(await confirmBox(`Delete "${t.name}"?`, 'Delete'))) return;
              try {
                await api.deleteTeam(t.id);
                app.teams = app.teams.filter((x) => x.id !== t.id);
                if (app.selectedTeam === t.id) app.setTeam(app.teams[0]?.id ?? null);
                paint();
                sfx.drop(); // descending: something was removed
                toast('Team deleted');
              } catch (e) {
                toast(e instanceof Error ? e.message : 'Delete failed', true);
              }
            },
          }, '✕'),
          h('span', { class: 'chev', 'aria-hidden': 'true' })),
        h('div', { class: 'row team-mini' }, t.members.map((m) => memberMini(m))));
      head.addEventListener('click', () => {
        openTeam = open ? null : t.id;
        paint();
      });
      head.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); head.click(); }
      });
      // Full detail (the memberChip tile grid): collapsed by default at phone width,
      // always shown on wide screens (CSS decides).
      return h('li', { class: `team-card${open ? ' open' : ''}` },
        head,
        h('div', { class: 'team-detail members-wrap' },
          h('div', { class: 'members' }, t.members.map((m) => memberChip(m)))));
    }) : [h('li', { class: 'muted' }, 'No teams yet. Create one!')]));
  };
  paint();
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:10px' }, backButton(app), h('h2', { class: 'grow' }, 'My teams'),
      h('button', { id: 'btn-new-team', onclick: () => app.show('editor') }, 'New team'),
      h('button', {
        class: 'ghost', id: 'btn-random-team',
        onclick: async () => {
          try {
            const t = await api.createTeam(randomTeam(DEX, randomSeed(), `Random ${app.teams.length + 1}`));
            app.teams.unshift(t);
            app.setTeam(t.id);
            paint();
            sfx.saved();
            toast('Random team saved');
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Could not save', true);
          }
        },
      }, 'Random team')),
    h('div', { class: 'panel' }, list));
}
