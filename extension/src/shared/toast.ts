export type ToastKind = 'info' | 'success' | 'error';

const ROOT_ATTR = 'data-toast-root';
const DURATION = 2500;

function root(): HTMLElement {
  let el = document.querySelector<HTMLElement>(`[${ROOT_ATTR}]`);
  if (!el) {
    el = document.createElement('div');
    el.setAttribute(ROOT_ATTR, '');
    el.className = 'toast-root';
    document.body.appendChild(el);
  }
  return el;
}

export function toast(message: string, kind: ToastKind = 'success'): void {
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  root().appendChild(el);
  window.setTimeout(() => el.remove(), DURATION);
}