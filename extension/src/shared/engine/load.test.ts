import { observeWindow, planLoad } from './load';

const tabs = [
  { id: 1, url: 'https://shared.com' },
  { id: 2, url: 'https://only-target.com' },
  { id: 3, url: 'https://stray.com' },
  { id: 4, url: 'chrome-extension://abc/manager.html' },
  { id: 5, url: 'https://stray.com' },
];

test('a bound window reuses shared urls, opens missing ones and closes every non-target tab', () => {
  expect(planLoad({
    targetUrls: ['https://shared.com', 'https://only-target.com', 'https://new.com'],
    windowTabs: tabs,
    fromBound: true,
  })).toEqual({
    // W2: only the first copy of a url is a close target, so account tab 5 stays open.
    close: [3],
    keep: [1, 2],
    open: ['https://new.com'],
    strays: [],
  });
});

test('an unbound window reports strays but keeps them out of the close set decision', () => {
  expect(planLoad({
    targetUrls: ['https://shared.com'],
    windowTabs: tabs,
    fromBound: false,
  })).toMatchObject({ close: [2, 3], keep: [1], open: [], strays: [2, 3, 5] });
});

test('a second copy of a target url is neither reused nor closed', () => {
  const plan = planLoad({
    targetUrls: ['https://a.com'],
    windowTabs: [{ id: 1, url: 'https://a.com' }, { id: 2, url: 'https://a.com' }],
    fromBound: true,
  });
  expect(plan.keep).toEqual([1]);
  expect(plan.close).toEqual([]);
  expect(plan.open).toEqual([]);
});

test('non-http tabs and empty urls are never touched', () => {
  const plan = planLoad({
    targetUrls: [],
    windowTabs: [{ id: 1, url: 'chrome://newtab/' }, { id: 2 }, { id: 3, url: '' }],
    fromBound: true,
  });
  expect(plan).toEqual({ close: [], keep: [], open: [], strays: [] });
});

test('observeWindow only grows and prunes a reopened url from closedSince', () => {
  expect(observeWindow({
    previous: ['https://old.com', 'https://open.com'],
    windowUrls: ['https://open.com', 'https://new.com'],
    closedSince: { 'https://old.com': 10, 'https://open.com': 20 },
  })).toEqual({
    observed: ['https://old.com', 'https://open.com', 'https://new.com'],
    closedSince: { 'https://old.com': 10 },
  });
});
