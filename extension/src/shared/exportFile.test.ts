import { exportFilename, slug } from './exportFile';

test('slug lowercases and collapses anything that is not a letter or digit', () => {
  expect(slug('Dev Task')).toBe('dev-task');
  expect(slug('  Work: 2026 / backup  ')).toBe('work-2026-backup');
});

test('slug keeps the fallback for a name with no usable characters', () => {
  expect(slug('***')).toBe('session');
  expect(slug('')).toBe('session');
});

test('slug caps the length at 60 characters', () => {
  expect(slug('a'.repeat(100))).toHaveLength(60);
});

test('a filename is the slug plus the local date', () => {
  expect(exportFilename('Dev Task', new Date(2026, 9, 23))).toBe('dev-task-2026-10-23.json');
});
