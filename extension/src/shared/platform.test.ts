import { modifierKeyLabel } from './platform';

const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'platform');

function setPlatform(userAgentData: unknown, legacy = ''): void {
  Object.defineProperty(globalThis.navigator, 'userAgentData', { value: userAgentData, configurable: true });
  Object.defineProperty(globalThis.navigator, 'platform', { value: legacy, configurable: true });
}

beforeEach(() => {
  setPlatform(undefined, '');
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis.navigator, 'platform', original);
});

/**
 * The topbar badge tells the user which key to press. The handler accepts Ctrl or Cmd because
 * they are the same chord, but only one of them is the key on the user's keyboard, and telling
 * a Mac user to press Ctrl is worse than saying nothing.
 *
 * userAgentData.platform is the source that is not deprecated. navigator.platform is the
 * fallback for a Chrome old enough to lack it - this extension only ever runs in Chrome, so
 * there is no other engine's naming scheme to accommodate.
 */
describe('modifierKeyLabel', () => {
  test('macOS from userAgentData → the command glyph', () => {
    setPlatform({ platform: 'macOS' });
    expect(modifierKeyLabel()).toBe('⌘');
  });

  test.each(['Windows', 'Linux', 'Android', 'Chrome OS'])('%s → Ctrl', (platform) => {
    setPlatform({ platform });
    expect(modifierKeyLabel()).toBe('Ctrl');
  });

  test('no userAgentData → the legacy navigator.platform is read', () => {
    setPlatform(undefined, 'MacIntel');
    expect(modifierKeyLabel()).toBe('⌘');
  });

  test('nothing identifiable → Ctrl, the wording that was already there', () => {
    setPlatform(undefined, '');
    expect(modifierKeyLabel()).toBe('Ctrl');
  });

  test('the platform is read per call, not once at import time', () => {
    // App renders the badge on every mount and a test stubs the global to prove the badge
    // follows it. Caching the value at module load would silently break that, and with it any
    // future re-render after a platform-dependent change.
    setPlatform({ platform: 'Windows' });
    expect(modifierKeyLabel()).toBe('Ctrl');
    setPlatform({ platform: 'macOS' });
    expect(modifierKeyLabel()).toBe('⌘');
  });
});
