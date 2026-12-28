import { CHALLENGES, DEX, GAUNTLET_DIFFICULTIES, type GauntletView } from '@arena/shared';
import { spriteImg, trainerImg } from '../sprites';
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

/** One member of the player's team with its live gauntlet state (HP pill, PP, status). */
function memberView(m: GauntletView['team'][number]) {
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

/** The gauntlet run screen: ladder (✓ / ▶ / dimmed), own team state, start button, results. */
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
    g.restore ? h('p', { class: 'restore', id: 'restore-summary' }, g.restore) : null);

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
  return h('div', null, head, ladderPanel, teamPanel,
    h('button', { id: 'btn-gauntlet-next', onclick: () => app.socket?.send({ t: 'challengeNext' }) },
      `Start battle ${Math.min(g.index + 1, g.opponents.length)}`),
    h('p', { class: 'muted small' }, 'Leaving this screen keeps the run: come back any time between battles.'));
}
