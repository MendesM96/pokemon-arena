import { DEX, validateTeam, type Format } from '@arena/shared';
import { api } from '../net/api';
import { spriteImg } from '../sprites';
import type { App } from './app';
import { h, mount, toast } from './h';

export function renderLobby(app: App) {
  const battlePanel = h('div', { class: 'panel' });
  const challengePanel = h('div');
  const onlinePanel = h('div', { class: 'panel' });
  const matchesPanel = h('div', { class: 'panel' }, h('h3', null, 'Recent matches'), h('p', { class: 'muted small' }, 'Loading...'));

  const teamSelect = () => {
    if (!app.teams.length) {
      return h('div', { class: 'row' }, h('span', { class: 'muted' }, 'You have no teams yet.'),
        h('button', { class: 'small', onclick: () => app.show('editor') }, 'Build a team'));
    }
    const sel = h('select', { id: 'team-select', onchange: () => app.setTeam(sel.value) },
      app.teams.map((t) => h('option', { value: t.id, selected: t.id === app.selectedTeam }, validateTeam(DEX, t, app.rules).ok ? t.name : `${t.name} (not allowed)`)));
    if (!app.selectedTeam) app.setTeam(app.teams[0].id);
    const chosen = app.teams.find((t) => t.id === app.selectedTeam);
    return h('div', null,
      h('label', { for: 'team-select' }, 'Team'), sel,
      chosen ? h('div', { class: 'row', style: 'margin-top:6px' }, chosen.members.map((m) => spriteImg(m.species))) : null);
  };

  const formatSeg = (f: Format, set: (f: Format) => void) => h('div', { class: 'seg' },
    (['singles', 'doubles'] as Format[]).map((x) => h('button', { class: x === f ? 'on' : '', id: `fmt-${x}`, onclick: () => set(x) }, x === 'singles' ? 'Singles' : 'Doubles')));

  const send = (m: Parameters<NonNullable<App['socket']>['send']>[0]) => {
    if (!app.socket) return toast('Not connected', true);
    app.socket.send(m);
  };

  const refresh = () => {
    mount(battlePanel,
      h('h2', null, 'Battle'),
      h('div', { class: 'row' }, formatSeg(app.format, (f) => (app.setFormat(f), refresh()))),
      teamSelect(),
      h('div', { class: 'row', style: 'margin-top:10px' },
        app.queued
          ? [h('span', { class: 'status-queue' }, `Searching for a ${app.queued} opponent...`), h('button', { class: 'ghost', id: 'btn-unqueue', onclick: () => send({ t: 'unqueue' }) }, 'Cancel')]
          : h('button', { id: 'btn-queue', disabled: !app.selectedTeam || !!app.outgoing, onclick: () => send({ t: 'queue', format: app.format, teamId: app.selectedTeam! }) }, 'Random match'),
        h('button', { class: 'ghost', onclick: () => app.show('teams') }, 'My teams')),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', {
          class: 'ghost', id: 'btn-bot', disabled: !app.selectedTeam || !!app.outgoing,
          title: 'Play alone against the computer, which builds a random team',
          onclick: () => send({ t: 'botMatch', format: app.format, teamId: app.selectedTeam!, level: app.botLevel }),
        }, 'Play vs Bot'),
        h('div', { class: 'seg' }, (['normal', 'hard'] as const).map((l) => h('button', {
          class: l === app.botLevel ? 'on' : '', id: `bot-${l}`,
          onclick: () => { app.botLevel = l; localStorage.setItem('arena.bot', l); refresh(); },
        }, l === 'normal' ? 'Normal' : 'Hard')))),
      app.outgoing
        ? h('p', { class: 'row' }, h('span', { class: 'status-queue' }, `Waiting for ${app.outgoing.to} to answer your ${app.outgoing.format} challenge...`),
            h('button', { class: 'ghost small', onclick: () => send({ t: 'cancelChallenge' }) }, 'Cancel'))
        : null,
    );

    mount(challengePanel, app.incoming.length
      ? h('div', { class: 'panel', style: 'border-color: var(--accent)' },
          h('h2', null, 'Challenges'),
          h('ul', { class: 'list' }, app.incoming.map((c) => h('li', null,
            h('span', { class: 'grow' }, h('b', null, c.from), ` wants a ${c.format === 'doubles' ? 'Doubles' : 'Singles'} battle`),
            h('button', { class: 'small', id: `accept-${c.from}`, disabled: !app.selectedTeam, onclick: () => send({ t: 'respond', from: c.from, accept: true, teamId: app.selectedTeam! }) }, 'Accept'),
            h('button', { class: 'ghost small', onclick: () => send({ t: 'respond', from: c.from, accept: false }) }, 'Decline')))),
          !app.selectedTeam ? h('p', { class: 'err small' }, 'Build a team before accepting.') : h('p', { class: 'muted small' }, 'You will use the team selected above.'))
      : null);

    const others = app.online.filter((u) => u.username !== app.username);
    mount(onlinePanel,
      h('h2', null, 'Players online'),
      others.length
        ? h('ul', { class: 'list' }, others.map((u) => h('li', null,
            h('span', { class: 'grow' }, h('b', null, u.username), ' ', h('span', { class: `small status-${u.status}` }, u.status === 'idle' ? 'online' : u.status === 'queue' ? 'searching' : 'in battle')),
            h('button', {
              class: 'small', id: `challenge-${u.username}`,
              disabled: u.status === 'battle' || !app.selectedTeam || !!app.outgoing,
              onclick: () => send({ t: 'challenge', to: u.username, format: app.format, teamId: app.selectedTeam! }),
            }, `Challenge (${app.format})`))))
        : h('p', { class: 'muted' }, 'Nobody else is online right now. Send the link to a friend!'));
  };

  api.matches().then((ms) => {
    mount(matchesPanel, h('h3', null, 'Recent matches'), ms.length
      ? h('ul', { class: 'list' }, ms.map((m) => {
          const won = m.winner === m.you;
          const opp = m.players[1 - m.you];
          return h('li', null,
            h('span', { class: won ? 'ok' : m.winner === null ? 'muted' : 'err' }, won ? 'Won' : m.winner === null ? 'Draw' : 'Lost'),
            h('span', { class: 'grow' }, ` vs ${opp} · ${m.format} · ${m.turns} turns${m.reason === 'forfeit' ? ' · forfeit' : ''}`),
            h('span', { class: 'muted small' }, new Date(m.endedAt).toLocaleDateString()));
        }))
      : h('p', { class: 'muted small' }, 'No matches yet.'));
  }).catch(() => mount(matchesPanel, h('h3', null, 'Recent matches'), h('p', { class: 'muted small' }, 'Unavailable.')));

  refresh();
  const el = h('div', null, challengePanel, h('div', { class: 'grid2' }, battlePanel, onlinePanel), matchesPanel);
  return { el, refresh };
}
