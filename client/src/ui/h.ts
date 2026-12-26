// Tiny DOM helpers (no framework).
type Attrs = Record<string, unknown> & { class?: string; style?: string };
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else if (k in el && k !== 'style' && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function mount(parent: HTMLElement, ...children: Child[]) {
  parent.replaceChildren();
  append(parent, children);
}

export function toast(message: string, isError = false, ms = 3500) {
  const t = h('div', { class: `toast${isError ? ' err' : ''}`, role: 'status' }, message);
  document.getElementById('toasts')!.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function modal(build: (close: () => void) => Child): () => void {
  const back = h('div', { class: 'modal-back' });
  const close = () => back.remove();
  back.appendChild(h('div', { class: 'modal' }, build(close)));
  document.body.appendChild(back);
  return close;
}

export function confirmBox(text: string, yes = 'Yes', no = 'Cancel'): Promise<boolean> {
  return new Promise((resolve) => {
    modal((close) => [
      h('p', null, text),
      h('div', { class: 'row' },
        h('button', { class: 'danger', onclick: () => (close(), resolve(true)) }, yes),
        h('button', { class: 'ghost', onclick: () => (close(), resolve(false)) }, no)),
    ]);
  });
}
