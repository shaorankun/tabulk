import { toast } from './toast';

describe('toast', () => {
  beforeEach(() => {
    document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  test('toast("msg") → hiện .toast trong body với nội dung', () => {
    toast('Đã đồng bộ');
    const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
    expect(t).not.toBeNull();
    expect(t.textContent).toBe('Đã đồng bộ');
    expect(t.getAttribute('role')).toBe('status');
  });

  test('toast(m, "error") → class .toast--error', () => {
    toast('Lỗi tách', 'error');
    const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
    expect(t.className).toContain('toast--error');
  });

  test('tự biến mất sau 2500ms (không cần click)', () => {
    toast('Đã đồng bộ');
    expect(document.body.querySelector('[data-toast-root] .toast')).not.toBeNull();
    jest.advanceTimersByTime(2600);
    expect(document.body.querySelector('[data-toast-root] .toast')).toBeNull();
  });

  test('toast liên tiếp → xếp chồng nhiều .toast', () => {
    toast('a');
    toast('b');
    expect(document.body.querySelectorAll('[data-toast-root] .toast')).toHaveLength(2);
  });
});