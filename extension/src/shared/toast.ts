export type ToastKind = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  kind?: ToastKind;
  action?: ToastAction;
  duration?: number;
}

const ROOT_ATTR = 'data-toast-root';
const DEFAULT_DURATION = 2500;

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

export function toast(message: string, kindOrOptions?: ToastKind | ToastOptions): void {
  let kind: ToastKind = 'success';
  let action: ToastAction | undefined;
  let duration = DEFAULT_DURATION;

  if (typeof kindOrOptions === 'string') {
    kind = kindOrOptions;
  } else if (kindOrOptions) {
    if (kindOrOptions.kind) kind = kindOrOptions.kind;
    action = kindOrOptions.action;
    if (kindOrOptions.duration != null) duration = kindOrOptions.duration;
  }

  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  el.appendChild(text);

  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.onclick = (e) => {
      e.stopPropagation();
      action!.onClick();
      el.remove();
    };
    el.appendChild(btn);
  }

  root().appendChild(el);
  window.setTimeout(() => el.remove(), duration);
}
