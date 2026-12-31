// Settings menu: a modal opened from the topbar ⚙ button. One row per setting, so future
// configuration plugs in as another <section> with its own control (the custom-mechanics
// content toggle is the pattern to copy: a label, a description line and an On/Off segment
// that flips an App field and persists it to localStorage).
import { h, modal, toast } from './h';
import type { App } from './app';
import { battleNotifyToggle, setBattleNotifications } from '../push';

/** One On/Off segmented control for a boolean App setting. */
function onOff(app: App, key: 'custom', label: string, note: string) {
  const seg = h('div', { class: 'seg' },
    (['on', 'off'] as const).map((v) => h('button', {
      class: (key === 'custom' ? app.custom : false) === (v === 'on') ? 'on' : '',
      onclick: () => {
        app.setCustom(v === 'on');
        // Repaint the pressed state and every visible screen that shows custom content.
        seg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === (v === 'on' ? 0 : 1)));
        app.refreshCustom?.();
      },
    }, v === 'on' ? 'On' : 'Off')));
  return h('section', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('b', null, label),
      h('div', { class: 'muted small' }, note)),
    seg);
}

/** The Battle notifications row: switching it ON is the only moment the browser's
 *  permission prompt appears, and it also subscribes this device with the server
 *  (the stored subscription is the server-side opt-in). Switching OFF unsubscribes
 *  exactly this device. Failures flip the switch back off with a plain-worded note. */
function battleNotificationsRow() {
  const seg = h('div', { class: 'seg' },
    (['on', 'off'] as const).map((v) => h('button', {
      class: battleNotifyToggle() === (v === 'on') ? 'on' : '',
      onclick: async () => {
        const on = v === 'on';
        const r = await setBattleNotifications(on);
        seg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === (on ? 0 : 1)));
        if (r.ok && on) toast('Battle notifications on — you will be pinged for invites when the app is in the background.');
        if (!r.ok) {
          seg.querySelectorAll('button').forEach((b) => b.classList.remove('on'));
          seg.querySelectorAll('button')[1]?.classList.add('on');
          toast(r.why ?? 'Battle notifications stay off.', true);
        }
      },
    }, v === 'on' ? 'On' : 'Off')));
  return h('section', { class: 'set-row', id: 'set-battlenotify' },
    h('div', { class: 'grow' },
      h('b', null, 'Battle notifications'),
      h('div', { class: 'muted small' },
        'On: get a phone notification when another player challenges you to a battle and no battle screen is open. Off (default): everything works the same, you just get invites only while the game is open.')),
    seg);
}

/** Opens the settings modal (topbar ⚙). */
export function openSettings(app: App) {
  modal((close) => [
    h('div', { class: 'phead' }, h('h2', { class: 'grow' }, 'Settings'),
      h('button', { class: 'ghost small', onclick: () => close() }, 'Done')),
    h('section', null,
      h('h3', null, 'Custom mechanics'),
      h('p', { class: 'muted small' }, 'Content that does not belong to the real Pokémon games. This switch only controls what you see here — a battle uses custom mechanics only when its lobby checkbox enables them.'),
      onOff(app, 'custom', 'Custom-mechanics content',
        'On: custom items appear in the editor (with a CUSTOM badge). Off: they are hidden everywhere.')),
    h('section', null,
      h('h3', null, 'Battle notifications'),
      battleNotificationsRow()),
    h('p', { class: 'muted small', style: 'margin-top:10px' }, 'More settings will be added here later.'),
  ]);
}
