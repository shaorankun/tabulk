import { render, screen } from '@testing-library/react';
import { HelpPanel } from './HelpPanel';

// dd order: 0 sync, 1 capture mode, 2 restore style, 3 grace period, 4 keep, 5 bind,
// 6 command palette.
function bodies(container: HTMLElement) {
  return [...container.querySelectorAll('.help-list dd')].map((el) => el.textContent ?? '');
}

test('renders every help item', () => {
  render(<HelpPanel />);
  expect(screen.getByText('Giữ tab', { selector: 'dt' })).toBeInTheDocument();
  expect(screen.getByText(/Đóng & giữ/)).toBeInTheDocument();
  expect(screen.getByText(/capture mode: auto \/ manual/i)).toBeInTheDocument();
  expect(screen.getByText(/restore style: native \/ flat/i)).toBeInTheDocument();
  expect(screen.getByText(/bind window ↔ session/i)).toBeInTheDocument();
  // The chord, not the placeholder: a catalog value that keeps its `{key}` would render the
  // braces and document a shortcut nobody can press. modifierKeyLabel() returns "Ctrl" off a
  // Mac, and jsdom reports no Mac platform.
  expect(screen.getByText(/Ctrl P mở bảng lệnh/)).toBeInTheDocument();
});

// "Auto - captures on an interval. Manual - only when you press Sync now." reads as one
// sentence about one thing, because the two modes are separated by a full stop and nothing
// else. They are separate options, so they get their own lines. jsdom cannot lay text out,
// so the assertion here is that the catalog still carries the breaks; whether they render
// as breaks at all is the `white-space: pre-line` on .help-list dd, which a browser check
// of the built CSS is the only thing that can confirm.
test('the two modes are explained on their own lines, not run together', () => {
  const { container } = render(<HelpPanel />);
  const all = bodies(container);
  const capture = all[1];
  const restore = all[2];

  const captureLines = capture.split('\n');
  expect(captureLines).toHaveLength(3);
  expect(captureLines[0]).toMatch(/^Auto /);
  expect(captureLines[1]).toMatch(/^Manual /);
  // The RAM advice covers both modes, so it must not read as part of the second one.
  expect(captureLines[2]).toMatch(/^Để tiết kiệm RAM/);

  const restoreLines = restore.split('\n');
  expect(restoreLines).toHaveLength(2);
  expect(restoreLines[0]).toMatch(/^Native /);
  expect(restoreLines[1]).toMatch(/^Flat /);
});

// The two capture-mode names, the two restore-style names, one phrase in the grace
// paragraph and the close-and-keep button were bold/italic before the copy moved into the
// catalog and flattened to plain text (H13). The catalog carries the tags again and
// HelpPanel renders that markup; jsdom cannot check the cascade, so this pins the elements
// and their exact text.
test('the emphasised terms keep their emphasis', () => {
  const { container } = render(<HelpPanel />);
  const all = [...container.querySelectorAll('.help-list dd')];
  const capture = all[1];
  const restore = all[2];
  const grace = all[3];

  const bold = (el: Element) => [...el.querySelectorAll('b')].map((b) => b.textContent);
  const italic = (el: Element) => [...el.querySelectorAll('em')].map((e) => e.textContent);

  expect(bold(capture)).toEqual(['Auto', 'Manual']);
  expect(bold(restore)).toEqual(['Native', 'Flat']);
  expect(italic(grace)).toEqual(['chưa bị xóa ngay']);
  expect(bold(grace)).toEqual(['Đóng & giữ']);
});

/**
 * These four used to be hardcoded English literals while the sentences under them were
 * localised, so the panel rendered half-translated. They now come from the catalog.
 *
 * The Vietnamese values are deliberately the same English: Sync now, Auto, Manual, Native,
 * Flat and Bind window are the product's own names for things, not sentences to translate.
 * So what this pins is that a heading is *catalogued* — not that it reads differently per
 * locale, which is exactly what must stop being true here.
 */
test('all seven headings come from the catalog, four of them untranslated by design', () => {
  render(<HelpPanel />);
  const headings = screen.getAllByRole('term').map((el) => el.textContent);
  expect(headings).toEqual([
    'Sync now',
    'Capture mode: Auto / Manual',
    'Restore style: Native / Flat',
    'Grace period 120 giây',
    'Giữ tab',
    'Bind window ↔ session',
    'Bảng lệnh',
  ]);
  // The ones that are genuinely prose, and are therefore translated.
  expect(headings).toContain('Grace period 120 giây');
  expect(headings).toContain('Giữ tab');
  expect(headings).toContain('Bảng lệnh');
});
