import { api, session } from '../net/api';
import type { App } from './app';
import { h } from './h';

export function renderLogin(app: App) {
  const user = h('input', { id: 'login-user', autocomplete: 'username', autocapitalize: 'off', spellcheck: false, maxLength: 16, placeholder: 'username' });
  const pass = h('input', { id: 'login-pass', type: 'password', autocomplete: 'current-password', placeholder: 'password' });
  const msg = h('p', { class: 'err small' });
  const busy = (b: boolean) => form.querySelectorAll('button').forEach((x) => (x.disabled = b));
  const go = async (mode: 'login' | 'register') => {
    msg.textContent = '';
    busy(true);
    try {
      const r = mode === 'login' ? await api.login(user.value.trim(), pass.value) : await api.register(user.value.trim(), pass.value);
      session.set(r.token, r.username);
      await app.enter();
    } catch (e) {
      msg.textContent = e instanceof Error ? e.message : 'Something went wrong';
    } finally {
      busy(false);
    }
  };
  const form = h('form', { class: 'panel login', onsubmit: (e: Event) => (e.preventDefault(), go('login')) },
    h('h2', null, 'Welcome to Creature Arena'),
    h('p', { class: 'muted small' }, 'Build a team of six creatures and battle a friend online.'),
    h('label', { for: 'login-user' }, 'Username (3-16 letters, digits or _)'), user,
    h('label', { for: 'login-pass' }, 'Password (6+ characters)'), pass,
    msg,
    h('div', { class: 'row' },
      h('button', { type: 'submit', id: 'btn-login' }, 'Log in'),
      h('button', { type: 'button', class: 'ghost', id: 'btn-register', onclick: () => go('register') }, 'Create account')),
  );
  setTimeout(() => user.focus(), 0);
  return form;
}
