import { toast } from './toast';

describe('toast', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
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

  it('renders an action button and removes the toast on click', () => {
    const onClick = jest.fn();
    toast('Tab removed', { action: { label: 'Undo', onClick } });
    const root = document.querySelector('[data-toast-root]') as HTMLElement;
    const btn = root.querySelector('.toast button') as HTMLButtonElement;
    expect(btn.textContent).toBe('Undo');
    btn.click();
    expect(onClick).toHaveBeenCalled();
    expect(root.querySelector('.toast')).toBeFalsy();
  });

  it('still accepts (message, kind)', () => {
    toast('Saved', 'success');
    const el = document.querySelector('.toast') as HTMLElement;
    expect(el.classList.contains('toast--success')).toBe(true);
    expect(el.textContent).toContain('Saved');
    expect(el.querySelector('button')).toBeFalsy();
    jest.advanceTimersByTime(2500);
    expect(document.querySelector('.toast')).toBeFalsy();
  });

  it('honours a custom duration', () => {
    toast('X', { duration: 100 });
    expect(document.querySelector('.toast')).toBeTruthy();
    jest.advanceTimersByTime(100);
    expect(document.querySelector('.toast')).toBeFalsy();
  });
});
