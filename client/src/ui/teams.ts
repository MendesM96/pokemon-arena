import { DEX, randomSeed, randomTeam } from '@arena/shared';
import { api } from '../net/api';
import { sfx } from '../sound';
import { memberChip } from '../sprites';
import { backButton, type App } from './app';
import { confirmBox, h, toast } from './h';

export function renderTeams(app: App) {
  const list = h('ul', { class: 'list' });
  const paint = () => {
    list.replaceChildren(...(app.teams.length ? app.teams.map((t) => h('li', null,
      h('div', { class: 'grow' },
        h('div', null, h('b', null, t.name)),
        h('div', { class: 'row' }, t.members.map((m) => memberChip(m)))),
      h('button', { class: 'small', onclick: () => app.show('editor', t) }, 'Edit'),
      h('button', {
        class: 'danger small',
        onclick: async () => {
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
      }, 'Delete'))) : [h('li', { class: 'muted' }, 'No teams yet. Create one!')]));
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
