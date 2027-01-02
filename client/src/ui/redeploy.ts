// Admin redeploy panel (☰ → Redeploy). The redeploy restarts the server, so this polls and
// treats an unreachable server as "restarting" instead of an error; every path ends in a
// visible result.
import { api, ApiError, type RedeployStatus } from '../net/api';
import { h, modal } from './h';

const POLL_MS = 1500;
/** Give up waiting (and say so) after this long without an answer from the server. */
const LOST_MS = 180_000;

export function openRedeploy() {
  let closed = false;
  let timer = 0;
  let lastAnswer = Date.now();

  const state = h('div', { class: 'redeploy-state', role: 'status' }, 'Checking the server…');
  const log = h('pre', { class: 'redeploy-log', hidden: true });
  const start = h('button', { id: 'redeploy-start', class: 'danger', disabled: true, onclick: () => void trigger() }, 'Redeploy now');
  const reload = h('button', { id: 'redeploy-reload', hidden: true, onclick: () => location.reload() }, 'Reload the game');

  const paint = (kind: 'idle' | 'running' | 'success' | 'failed', text: string) => {
    state.dataset.state = kind;
    state.textContent = text;
    start.disabled = kind === 'running';
  };

  const showLog = (text: string) => {
    log.hidden = !text;
    log.textContent = text;
    log.scrollTop = log.scrollHeight;
  };

  const show = (s: RedeployStatus | null, tail: string) => {
    if (!s) return paint('idle', 'No redeploy has run from here yet.');
    const when = new Date(s.finishedAt ?? s.startedAt).toLocaleString();
    if (s.state === 'running') paint('running', `⏳ Redeploying: ${s.message}…`);
    else if (s.state === 'success') paint('success', `✅ ${s.message} (${when})`);
    else paint('failed', `❌ ${s.message} (${when})`);
    showLog(s.state === 'success' ? '' : tail);
  };

  const later = (watching: string | null) => {
    if (!closed) timer = window.setTimeout(() => void poll(watching), POLL_MS);
  };

  /** `watching` = id of the run being followed (null = just showing the last result). */
  const poll = async (watching: string | null) => {
    try {
      await api.health();
      const { status, log: tail } = await api.redeployStatus();
      if (closed) return;
      lastAnswer = Date.now();
      show(status, tail);
      if (status?.state === 'running') return later(status.id);
      if (watching && status?.state === 'success') reload.hidden = false;
    } catch (e) {
      if (closed) return;
      // 401/403/503 are answers, not an outage: report them and stop.
      if (e instanceof ApiError && [401, 403, 503].includes(e.status)) {
        paint('failed', `❌ ${e.message}`);
        start.disabled = true;
        return;
      }
      if (Date.now() - lastAnswer > LOST_MS) {
        paint('failed', '❌ The server has not answered for 3 minutes. Check it on the machine, then reopen this panel.');
        return;
      }
      paint('running', '⏳ The server is restarting — waiting for it to come back…');
      later(watching);
    }
  };

  const trigger = async () => {
    start.disabled = true;
    reload.hidden = true;
    showLog('');
    window.clearTimeout(timer);
    lastAnswer = Date.now();
    try {
      const { status } = await api.redeploy();
      show(status, '');
      later(status.id);
    } catch (e) {
      paint('failed', `❌ ${e instanceof Error ? e.message : 'Could not start the redeploy'}`);
      // Already running (another tab or device): follow that run.
      if (e instanceof ApiError && e.status === 409) later(null);
    }
  };

  modal((close) => h('div', { class: 'redeploy-box' },
    h('div', { class: 'phead' }, h('h2', { class: 'grow' }, 'Redeploy'),
      h('button', { id: 'redeploy-close', class: 'ghost small', onclick: () => { closed = true; window.clearTimeout(timer); close(); } }, 'Done')),
    h('p', { class: 'muted small' },
      'Pulls origin/main, runs the tests, builds and restarts the server. The restart ends every live battle. You can close this panel; the redeploy keeps going.'),
    state,
    log,
    h('div', { class: 'row' }, start, reload)));
  void poll(null);
}
