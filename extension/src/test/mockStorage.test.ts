import { emitChange } from './mockStorage';

const leaked = jest.fn();

beforeEach(async () => {
  await chrome.storage.sync.clear();
});

test('a listener added by a test is registered', () => {
  chrome.storage.onChanged.addListener(leaked);
  emitChange('sync', { settings: { oldValue: {}, newValue: { lang: 'en' } } });
  expect(leaked).toHaveBeenCalledTimes(1);
});

test('a listener left behind by an earlier test is not called', () => {
  // Clear the accumulated record first, so this asserts on this test only.
  leaked.mockClear();
  emitChange('sync', { other: { oldValue: 1, newValue: 2 } });
  expect(leaked).not.toHaveBeenCalled();
});

test('emitChange dispatches a mixed write and removal payload verbatim', () => {
  const fn = jest.fn();
  chrome.storage.onChanged.addListener(fn);
  const changes = {
    settings: { oldValue: { lang: 'vi' }, newValue: { lang: 'en' } },
    token: { oldValue: 'abc' },
  };
  emitChange('sync', changes);
  expect(fn).toHaveBeenCalledWith(changes, 'sync');
});

test('emitChange does not write to storage', async () => {
  const fn = jest.fn();
  chrome.storage.onChanged.addListener(fn);
  emitChange('sync', { settings: { oldValue: {}, newValue: { lang: 'en' } } });
  expect(await chrome.storage.sync.get('settings')).toEqual({});
});
