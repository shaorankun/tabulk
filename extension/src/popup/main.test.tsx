import { act } from '@testing-library/react';

jest.mock('../styles.css', () => ({}));

// The provider holds its children back until the first settings read resolves. Stubbing
// that read keeps the gate closed, so the paint asserted here is exactly what a user
// sees on the popup's first frame.
const pending = () => new Promise(() => {});

test('first paint before the language is known shows the loading shell, with nothing behind the gate mounted', async () => {
  document.body.innerHTML = '<div id="root"></div>';
  (chrome.storage.sync.get as jest.Mock).mockReturnValue(pending());
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  await act(async () => {
    require('./main');
  });
  expect(document.querySelector('#root [data-testid="loading"]')).not.toBeNull();
  // Nothing behind the gate mounted, so the loading shell is the fallback and not the app.
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});
