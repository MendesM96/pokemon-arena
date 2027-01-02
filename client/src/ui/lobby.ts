import { AI_LEVEL_LABELS, CHALLENGES, CUSTOM_REGION, DEX, GAUNTLET_DIFFICULTIES, GAUNTLET_DIFFICULTY_LIST, GENERATIONS, ROMAN_GENERATIONS, describeRules, validateTeam, type AiLevel, type Format, type GauntletDifficulty, type SavedTeam, type TeamRules } from '@arena/shared';
import { api } from '../net/api';
import { memberChip, trainerImg } from '../sprites';
import type { App } from './app';
import { h, mount, toast } from './h';

const AI_LEVEL_HELP: Record<AiLevel, string> = {
  rookie: 'The classic AI: quick decisions. Its team follows the Normal / Hard switch above.',
  trainer: 'A strong, balanced team, and an AI that plans before it moves. No peeking.',
  rival: 'Reads your team and picks its counters before the battle.',
};

/** The three completion medals of a challenge card: E/M/H light up per completed difficulty
 *  (server-recorded at the won run's end, read via /api/challenges-completed). Read-only —
 *  small badges on the card head, no tap targets. */
function completionMedals(challengeId: string, done: GauntletDifficulty[]) {
  const medals = GAUNTLET_DIFFICULTY_LIST.map((d) => {
    const info = GAUNTLET_DIFFICULTIES[d];
    const lit = done.includes(d);
    return h('span', {
      class: `cmedal${lit ? ' done' : ''}`, 'data-diff': d, id: `cmedal-${challengeId}-${d}`,
      title: lit ? `${info.name}: completed` : `${info.name}: not completed yet`,
    }, info.name[0]); // E / M / H
  });
  return h('span', { class: 'cmedals', id: `cmedals-${challengeId}`, 'aria-label': 'Completed difficulties' }, medals);
}

export function renderLobby(app: App) {
  const battlePanel = h('div', { class: 'panel' });
  const challengePanel = h('div');
  const roomPanel = h('div', { class: 'panel', id: 'team-rooms' });
  const gauntletPanel = h('div', { class: 'panel', id: 'gauntlet-cards' });
  const onlinePanel = h('div', { class: 'panel' });
  const matchesPanel = h('div', { class: 'panel' }, h('h3', null, 'Recent matches'), h('p', { class: 'muted small' }, 'Loading...'));

  /** A team's member count decides what it can enter: 6 = normal battles, 3 = one duo seat. */
  const sizeOf = (t: SavedTeam) => (t.members.length === 3 ? 3 : 6);
  const okFor = (t: SavedTeam, rules: TeamRules) => validateTeam(DEX, t, rules, sizeOf(t)).ok;
  const selected = () => app.teams.find((t) => t.id === app.selectedTeam);
  /** Reason the current team cannot be used under the rules, or null. */
  const teamProblem = (rules: TeamRules) => {
    const t = selected();
    if (!t) return 'Build a team first.';
    if (sizeOf(t) === 3) return '"This is a 3-creature duo squad — it plays in team-battle rooms, not in this battle. Pick a 6-creature team or build one."';
    const v = validateTeam(DEX, t, rules);
    return v.ok ? null : `"${t.name}" breaks these rules (${describeRules(rules)}): ${v.errors[0]}. Pick another team or edit it.`;
  };

  const rulesPanel = () => {
    const locked = !!app.queued || !!app.outgoing;
    const box = (key: keyof TeamRules, id: string, label: string, names: string) => {
      const input = h('input', {
        type: 'checkbox', id, checked: !!app.rules[key], disabled: locked,
        onchange: () => { app.setRules({ ...app.rules, [key]: input.checked }); refresh(); },
      });
      return h('label', { class: 'check', for: id }, input, h('span', null, h('b', null, label), ' ', h('span', { class: 'muted small' }, names)));
    };
    // Regions (generations) that may be used. `app.rules.regions` lists the allowed ones; empty/missing = all.
    const regionChips = () => {
      // The Custom region only exists while custom mechanics are on.
      const regions = app.rules.customMechanics ? [...GENERATIONS, CUSTOM_REGION] : GENERATIONS;
      const allowed = (app.rules.regions ?? []).filter((id) => regions.some((g) => g.id === id));
      const set = (list: string[]) => {
        // Custom alone cannot fill a team: keep at least one generation.
        if (list.length && !GENERATIONS.some((g) => list.includes(g.id))) return;
        const all = list.length === regions.length;
        app.setRules({ ...app.rules, regions: all || !list.length ? undefined : list });
        refresh();
      };
      const toggle = (id: string) => set(allowed.length
        ? (allowed.includes(id) ? allowed.filter((x) => x !== id) : [...allowed, id])
        : regions.filter((g) => g.id !== id).map((g) => g.id)); // everything on -> all but this one
      const chip = (id: string, label: string, on: boolean, title: string) => h('button', {
        class: `region${on ? ' on' : ''}`, id, title, disabled: locked,
        onclick: () => (id === 'ruleregion-all' ? set([]) : toggle(id.slice('ruleregion-'.length))),
      }, label);
      return h('div', { class: 'regions' },
        chip('ruleregion-all', 'All', !allowed.length, 'Every region allowed'),
        GENERATIONS.map((g, i) => chip(`ruleregion-${g.id}`, g.name, !allowed.length || allowed.includes(g.id),
          `Gen ${ROMAN_GENERATIONS[i]} · #${g.first + 1}–${g.last + 1}`)),
        app.rules.customMechanics ? chip('ruleregion-custom', CUSTOM_REGION.name, !allowed.length || allowed.includes(CUSTOM_REGION.id),
          'This game\'s own creatures (needs at least one other region)') : null);
    };
    return h('div', { class: 'rules' },
      h('div', { class: 'muted small' }, locked ? 'Rules for this battle (cancel to change):' : 'Rules for the battle you start:'),
      box('blockLegendary', 'rule-legendary', 'Block legendary', '(e.g. Articuno, Reshiram, Kyurem)'),
      box('blockMythical', 'rule-mythical', 'Block mythical', '(e.g. Mew, Mewtwo, Arceus)'),
      box('customMechanics', 'rule-custom', 'Enable custom mechanics in battle', '(not from the real Pokémon games — custom items, creatures, moves and abilities only work when this is on)'),
      h('div', { class: 'muted small', style: 'margin-top:6px' }, 'Allowed regions — a creature belongs to the generation it was introduced in:'),
      regionChips());
  };

  const teamSelect = () => {
    if (!app.teams.length) {
      return h('div', { class: 'row' }, h('span', { class: 'muted' }, 'You have no teams yet.'),
        h('button', { class: 'small', onclick: () => app.show('editor') }, 'Build a team'));
    }
    const sel = h('select', { id: 'team-select', onchange: () => (app.setTeam(sel.value), refresh()) },
      app.teams.map((t) => h('option', { value: t.id, selected: t.id === app.selectedTeam }, okFor(t, app.rules) ? t.name : `${t.name} (not allowed)`)));
    if (!app.selectedTeam) app.setTeam(app.teams[0].id);
    const chosen = app.teams.find((t) => t.id === app.selectedTeam);
    return h('div', null,
      h('label', { for: 'team-select' }, 'Team'), sel,
      chosen ? h('div', { class: 'members-wrap', style: 'margin-top:8px' },
        h('div', { class: 'members preview' }, chosen.members.map((m) => memberChip(m)))) : null);
  };

  const formatSeg = (f: Format, set: (f: Format) => void) => h('div', { class: 'seg' },
    (['singles', 'doubles'] as Format[]).map((x) => h('button', { class: x === f ? 'on' : '', id: `fmt-${x}`, onclick: () => set(x) }, x === 'singles' ? 'Singles' : 'Doubles')));

  /** Team-battle rooms: multi-user sides. A duo seat plays exactly 3 creatures (build one in
   *  the editor with the Squad switch), a solo side brings all 6 and controls both slots. */
  const paintRooms = () => {
    const send2 = (m: Parameters<NonNullable<App['socket']>['send']>[0]) => {
      if (!app.socket) return toast('Not connected', true);
      app.socket.send(m);
    };
    const mine = app.rooms.find((r) => r.sides.some((s) => s.users.includes(app.username!)));
    const squad = selected();
    /** Whether the selected team is legal for a room seat of `need` creatures. */
    const fits = (need: number) => {
      if (!squad) return false;
      const v = validateTeam(DEX, squad, app.rules, need);
      return v.ok;
    };
    const createBtns = [
      { mode: '1v2' as const, soloSide: 0, need: 6, label: 'Fight alone vs a duo', hint: 'You bring all 6 and control both slots; two players join the other side (3 each).' },
      { mode: '1v2' as const, soloSide: 1, need: 3, label: 'Duo seat vs a solo player', hint: 'You bring 3; a partner joins your side (3 more) against one player with 6.' },
      { mode: '2v2' as const, soloSide: 0, need: 3, label: '2v2 team battle', hint: 'Two players per side, 3 creatures each, one slot each.' },
    ].map((o) => h('div', { class: 'roomcard' },
      h('b', null, o.label),
      h('p', { class: 'muted small' }, o.hint),
      h('button', {
        id: `room-create-${o.mode}-${o.soloSide}-${o.need}`,
        // The selected team must match the size this seat wants (the server re-checks).
        disabled: !!mine || !!app.queued || !!app.outgoing || !fits(o.need),
        title: fits(o.need) ? '' : o.need === 3 ? 'Pick a legal 3-creature duo squad (editor: Squad switch)' : 'Pick a legal 6-creature team',
        onclick: () => send2({ t: 'createRoom', mode: o.mode, soloSide: o.mode === '1v2' ? (o.soloSide as 0 | 1) : undefined, teamId: app.selectedTeam!, rules: app.rules }),
      }, o.need === 3 ? 'Open room (3)' : 'Open room (6)')));
    mount(roomPanel,
      h('div', { class: 'phead' }, h('span', { class: 'picon', 'aria-hidden': 'true' }, '🤝'), h('h2', null, 'Team battles')),
      h('p', { class: 'muted small' }, 'Multi-user battles: a side is one user with all 6 creatures, or two users with 3 each (one slot each). Up to 4 players per match.'),
      mine
        ? h('div', { class: 'row' },
            h('span', { class: 'status-queue', id: 'my-room' }, `Your room is open (${mine.mode}) — ${mine.sides.map((s) => `${s.users.length}/${s.capacity}`).join(' / ')} seats filled.`),
            h('button', { class: 'ghost small', id: 'btn-leave-room', onclick: () => send2({ t: 'leaveRoom', roomId: mine.id }) }, 'Leave'))
        : null,
      h('div', { class: 'rooms' }, createBtns),
      app.rooms.length
        ? h('div', { class: 'list', id: 'open-rooms' }, app.rooms.filter((r) => !mine || r.id !== mine.id).map((r) =>
            h('div', { class: 'roomcard', 'data-room': r.id },
              h('b', null, `${r.owner}'s ${r.mode} room`),
              r.sides.map((s, side) => h('div', { class: 'row' },
                h('span', { class: 'grow' }, `Side ${side + 1}: ${s.users.length}/${s.capacity}`, s.users.length ? ` — ${s.users.join(' & ')}` : ''),
                h('button', {
                  class: 'small', id: `room-join-${r.id}-${side}`,
                  disabled: s.users.length >= s.capacity || !!app.queued || !!app.outgoing || !fits(s.capacity === 2 ? 3 : 6),
                  title: s.users.length >= s.capacity ? 'That side is full'
                    : s.capacity === 1 ? 'Needs a legal 6-creature team' : 'Needs a legal 3-creature squad',
                  onclick: () => send2({ t: 'joinRoom', roomId: r.id, side: side as 0 | 1, teamId: app.selectedTeam! }),
                }, 'Join'))))))
        : h('p', { class: 'muted small', id: 'no-rooms' }, 'No open rooms right now.'));
  };

  const send = (m: Parameters<NonNullable<App['socket']>['send']>[0]) => {
    if (!app.socket) return toast('Not connected', true);
    app.socket.send(m);
  };

  /** The offline challenge gauntlets: pick a region, pick a challenge + difficulty, run the ladder.
   *  The band holds 13 challenges now, so the cards are grouped by region and only one region's
   *  cards render at a time (region chips at the top, phone-first 44px tap targets). */
  const paintGauntlets = (problem: string | null) => {
    const regionIds = [...new Set(CHALLENGES.map((ch) => ch.region))];
    let region = localStorage.getItem('arena.challenge-region') ?? regionIds[0];
    if (!regionIds.includes(region)) region = regionIds[0];
    localStorage.setItem('arena.challenge-region', region);
    const regionName = GENERATIONS.find((g) => g.id === region)?.name ?? region;
    const cards = CHALLENGES.filter((ch) => ch.region === region).map((ch) => {
      let diff: GauntletDifficulty = localStorage.getItem('arena.gauntlet') as GauntletDifficulty || 'easy';
      if (!GAUNTLET_DIFFICULTY_LIST.includes(diff)) diff = 'easy';
      // This user's completed difficulties for the challenge (empty until the REST read lands).
      const done = app.completions[ch.id] ?? [];
      const complete = GAUNTLET_DIFFICULTY_LIST.every((d) => done.includes(d));
      const card = h('div', { class: `gcard${complete ? ' complete' : ''}`, 'data-challenge': ch.id },
        h('div', { class: 'ghead' },
          h('h3', null, ch.name),
          completionMedals(ch.id, done),
          h('span', { class: 'gbadge' }, `${ch.opponents.length} battles`),
          complete ? h('span', { class: 'gbadge gdone', title: 'Every difficulty completed' }, '✓ Complete') : null),
        h('p', { class: 'muted small' }, ch.blurb),
        // Surprise rule: before the fight you see only the trainer's portrait, name and title — never their team.
        h('ol', { class: 'gladder' }, ch.opponents.map((o, i) => h('li', { class: o.champion ? 'champ' : '' },
          h('span', { class: 'gstep' }, `${i + 1}`),
          h('div', { class: 'grow' },
            h('div', { class: 'gwho' },
              trainerImg(o.image, o.name),
              h('span', { class: 'gwhonames' },
                h('b', null, o.name),
                h('span', { class: 'muted small' }, o.title))))))),
        h('div', { class: 'muted small', style: 'margin-top:8px' }, 'Difficulty — the between-battle rule:'),
        h('div', { class: 'seg gdiff' }, GAUNTLET_DIFFICULTY_LIST.map((d) => h('button', {
          class: d === diff ? 'on' : '', id: `gdiff-${ch.id}-${d}`, title: GAUNTLET_DIFFICULTIES[d].rule,
          onclick: () => { localStorage.setItem('arena.gauntlet', d); paintGauntlets(problem); },
        }, GAUNTLET_DIFFICULTIES[d].name))),
        h('p', { class: 'muted small', id: `grule-${ch.id}` }, GAUNTLET_DIFFICULTIES[diff].rule),
        h('button', {
          id: `gstart-${ch.id}`, disabled: !!problem || !app.selectedTeam,
          // Medium/Hard enter the pre-run shop space first (total money + run budget + catalog);
          // Easy starts the run directly (the team restores for free, there is no shop).
          onclick: () => {
            if (diff === 'easy') return send({ t: 'challengeStart', challengeId: ch.id, difficulty: diff, teamId: app.selectedTeam! });
            app.prep = { challengeId: ch.id, difficulty: diff };
            app.cart = []; // a fresh cart for the run being planned
            app.cartOpen = false; // the cart starts folded: the shelves get the focus
            app.show('prep');
          },
        }, problem ? 'Fix your team first' : diff === 'easy' ? `Start ${ch.name}` : `Prepare ${ch.name} · shop`));
      return card;
    });
    mount(gauntletPanel,
      h('div', { class: 'phead' }, h('span', { class: 'picon', 'aria-hidden': 'true' }, '🏆'), h('h2', null, 'Elite challenges')),
      h('p', { class: 'muted small' }, 'Offline gauntlet runs: fight the whole ladder with one team. Each battle has its own seed; a loss ends the run — retry from battle 1. Opponent teams stay a surprise until they are beaten.'),
      h('div', { class: 'regions cregions', role: 'tablist', 'aria-label': 'Challenge regions' },
        regionIds.map((id) => h('button', {
          class: `region${id === region ? ' on' : ''}`,
          id: `cregion-${id}`,
          role: 'tab', 'aria-selected': id === region ? 'true' : 'false',
          title: `${GENERATIONS.find((g) => g.id === id)?.name ?? id} challenges`,
          onclick: () => { localStorage.setItem('arena.challenge-region', id); paintGauntlets(problem); },
        }, GENERATIONS.find((g) => g.id === id)?.name ?? id))),
      h('p', { class: 'muted small', id: 'challenge-region-label' }, `${regionName} · ${CHALLENGES.filter((ch) => ch.region === region).length} challenge${CHALLENGES.filter((ch) => ch.region === region).length === 1 ? '' : 's'}`),
      h('div', { class: 'gcards' }, cards));
  };

  const refresh = () => {
    const problem = app.queued || app.outgoing ? null : teamProblem(app.rules);
    paintRooms();
    mount(battlePanel,
      h('h2', null, 'Battle'),
      h('div', { class: 'row' }, formatSeg(app.format, (f) => (app.setFormat(f), refresh()))),
      rulesPanel(),
      teamSelect(),
      problem ? h('p', { class: 'err small', id: 'team-problem' }, problem) : null,
      h('div', { class: 'row', style: 'margin-top:10px' },
        app.queued
          ? [h('span', { class: 'status-queue' }, `Searching for a ${app.queued.format} opponent (${describeRules(app.queued.rules)})...`), h('button', { class: 'ghost', id: 'btn-unqueue', onclick: () => send({ t: 'unqueue' }) }, 'Cancel')]
          : h('button', { id: 'btn-queue', disabled: !!problem || !!app.outgoing, onclick: () => send({ t: 'queue', format: app.format, teamId: app.selectedTeam!, rules: app.rules }) }, 'Random match'),
        h('button', { class: 'ghost', onclick: () => app.show('teams') }, 'My teams')),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', {
          class: 'ghost', id: 'btn-bot', disabled: !!problem || !!app.outgoing,
          title: 'Play alone against the computer, which builds a random team',
          onclick: () => send({ t: 'botMatch', format: app.format, teamId: app.selectedTeam!, level: app.botLevel, rules: app.rules }),
        }, 'Play vs Bot'),
        h('div', { class: 'seg' }, (['normal', 'hard'] as const).map((l) => h('button', {
          class: l === app.botLevel ? 'on' : '', id: `bot-${l}`,
          onclick: () => { app.botLevel = l; localStorage.setItem('arena.bot', l); refresh(); },
        }, l === 'normal' ? 'Normal' : 'Hard')))),
      // AI challenge: the opponent's brain is a real LLM (server falls back to offline tactics
      // if its endpoint is unreachable). The level sets the team it brings and how it thinks.
      h('div', { class: 'ai-box' },
        h('div', { class: 'muted small' }, 'AI challenge level:'),
        h('div', { class: 'ai-levels', role: 'radiogroup' }, (['rookie', 'trainer', 'rival'] as const).map((l) => h('button', {
          class: `ai-level${l === app.aiLevel ? ' on' : ''}`, id: `ailevel-${l}`, role: 'radio', 'aria-checked': String(l === app.aiLevel),
          onclick: () => { app.aiLevel = l; localStorage.setItem('arena.ailevel', l); refresh(); },
        }, h('b', null, AI_LEVEL_LABELS[l]), h('span', { class: 'small' }, AI_LEVEL_HELP[l])))),
        h('div', { class: 'row' },
          h('button', {
            class: 'ghost', id: 'btn-ai', disabled: !!problem || !!app.outgoing,
            title: 'Play against a real AI: an LLM picks the opponent\'s moves (falls back to offline tactics when its endpoint is down)',
            onclick: () => send({ t: 'botMatch', format: app.format, teamId: app.selectedTeam!, level: app.botLevel, rules: app.rules, brain: app.brain, aiLevel: app.aiLevel }),
          }, 'AI challenge'),
          h('div', { class: 'seg' }, (['glm', 'qwen'] as const).map((b) => h('button', {
            class: b === app.brain ? 'on' : '', id: `brain-${b}`,
            title: b === 'glm' ? 'GLM 5.3 Flash, served through the opencode gateway' : 'Qwen 4 35B, served by the local Ollama',
            onclick: () => { app.brain = b; localStorage.setItem('arena.brain', b); refresh(); },
          }, b === 'glm' ? 'GLM 5.3 Flash' : 'Qwen 4 35B (local)'))))),
      app.outgoing
        ? h('p', { class: 'row' }, h('span', { class: 'status-queue' }, `Waiting for ${app.outgoing.to} to answer your ${app.outgoing.format} challenge (${describeRules(app.outgoing.rules)})...`),
            h('button', { class: 'ghost small', onclick: () => send({ t: 'cancelChallenge' }) }, 'Cancel'))
        : null,
    );

    paintGauntlets(problem);

    mount(challengePanel, app.incoming.length
      ? h('div', { class: 'panel invites' },
          h('div', { class: 'phead' }, h('span', { class: 'picon', 'aria-hidden': 'true' }, '📨'), h('h2', null, 'Battle invites')),
          h('ul', { class: 'list' }, app.incoming.map((c) => h('li', null,
            h('span', { class: 'grow' }, h('b', null, c.from), ` wants a ${c.format === 'doubles' ? 'Doubles' : 'Singles'} battle`, h('div', { class: 'muted small' }, `Rules: ${describeRules(c.rules)}`),
              teamProblem(c.rules) ? h('div', { class: 'err small' }, teamProblem(c.rules)) : null),
            h('button', { class: 'small', id: `accept-${c.from}`, disabled: !!teamProblem(c.rules), onclick: () => send({ t: 'respond', from: c.from, accept: true, teamId: app.selectedTeam! }) }, 'Accept'),
            h('button', { class: 'ghost small', onclick: () => send({ t: 'respond', from: c.from, accept: false }) }, 'Decline')))),
          h('p', { class: 'muted small' }, 'You will use the team selected below.'))
      : null);

    const others = app.online.filter((u) => u.username !== app.username);
    mount(onlinePanel,
      h('h2', null, 'Players online'),
      others.length
        ? h('ul', { class: 'list' }, others.map((u) => h('li', null,
            h('span', { class: 'grow' }, h('b', null, u.username), ' ', h('span', { class: `small status-${u.status}` }, u.status === 'idle' ? 'online' : u.status === 'queue' ? 'searching' : 'in battle')),
            h('button', {
              class: 'small', id: `challenge-${u.username}`,
              disabled: u.status === 'battle' || !!problem || !!app.outgoing,
              onclick: () => send({ t: 'challenge', to: u.username, format: app.format, teamId: app.selectedTeam!, rules: app.rules }),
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
  const el = h('div', null, challengePanel, h('div', { class: 'grid2' }, battlePanel, onlinePanel), roomPanel, gauntletPanel, matchesPanel);
  return { el, refresh };
}
