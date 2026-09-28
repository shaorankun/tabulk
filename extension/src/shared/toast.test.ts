import { toast } from './toast';

describe('toast', () => {
  beforeEach(() => {
    document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  test('toast("msg") renders .toast in the body with that content', () => {
    toast('Đã đồng bộ');
    const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
    expect(t).not.toBeNull();
    expect(t.textContent).toBe('Đã đồng bộ');
    expect(t.getAttribute('role')).toBe('status');
  });

  test('toast(m, "error") → class .toast--error', () => {
    toast('Split failed', 'error');
    const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
    expect(t.className).toContain('toast--error');
  });

  test('disappears on its own after 2500ms (no click needed)', () => {
    toast('Synced');
    expect(document.body.querySelector('[data-toast-root] .toast')).not.toBeNull();
    jest.advanceTimersByTime(2600);
    expect(document.body.querySelector('[data-toast-root] .toast')).toBeNull();
  });

  test('consecutive toasts stack multiple .toast elements', () => {
    toast('a');
    toast('b');
    expect(document.body.querySelectorAll('[data-toast-root] .toast')).toHaveLength(2);
  });
});