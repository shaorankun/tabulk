/**
 * Which modifier key the topbar's search badge should name.
 *
 * The keydown handler accepts Ctrl or Meta because they are the same physical chord, but only
 * one of them exists on the user's keyboard, and a Mac user told to press Ctrl is being given
 * the wrong instruction. Read per call rather than cached at import: the badge is rendered on
 * every mount, and a module-level constant would freeze whatever the first caller saw.
 *
 * `navigator.userAgentData.platform` is the non-deprecated source. `navigator.platform` is the
 * fallback for a Chrome old enough to lack the former; this extension only ever runs in Chrome,
 * so there is no other engine's platform naming to accommodate.
 */
export function modifierKeyLabel(): string {
  const nav = globalThis.navigator;
  const platform =
    (nav as { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    nav.platform ??
    '';
  return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘' : 'Ctrl';
}
