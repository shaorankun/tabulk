import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..');

/**
 * A service worker runs on a ServiceWorkerGlobalScope, and dynamic import() is forbidden
 * there by the HTML specification - every call throws a TypeError at runtime, in the
 * browser, and nowhere else.
 *
 * Nothing in this repo can see it. Jest runs in jsdom, where import() is a native, working
 * function and `window` exists; so every unit test of the affected handler passes. The
 * failure only appears in a real extension, which is how SET_SETTING shipped broken: the
 * settings panel silently refused to change, and the toast said nothing.
 *
 * Two extra details make the failure nastier than a plain exception. Vite wraps every
 * dynamic import in its modulepreload helper, and the helper reports a rejected import by
 * doing `window.dispatchEvent(new Event('vite:preloadError'))` - which throws a SECOND
 * error in a scope with no `window`. So the error that reaches the code is
 * "window is not defined", pointing nowhere near the real cause.
 *
 * The invariant is therefore: the service worker source must not contain a dynamic import.
 * Use a static `import` instead - the bundler folds it into the single worker chunk, which
 * is the only module graph a service worker can load anyway.
 */
function serviceWorkerSources(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      // Test files are excluded on purpose: they run in jsdom, where a dynamic import is
      // legal, so a fixture using one is not a violation of the runtime rule.
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push({ file: full.slice(SRC.length + 1).replace(/\\/g, '/'), text: readFileSync(full, 'utf8') });
      }
    }
  };
  walk(join(SRC, 'background'));
  return out;
}

const files = serviceWorkerSources();

test('the background source tree is not empty, or this test would pass vacuously', () => {
  // A guard that reads no files always passes. Pin that it read something.
  expect(files.length).toBeGreaterThan(3);
  expect(files.map((f) => f.file)).toContain('background/handlers.ts');
});

test.each(files.map((f) => [f.file, f.text]))(
  'no dynamic import() in %s, because a service worker forbids it',
  (_file, text) => {
    // The pattern is matched against the raw source, comments included, and on purpose.
    // A regex that skipped comments would also skip a comment written as
    // `await import('./x')` - exactly the broken form someone copies out of a review note
    // and pastes back in. Refusing to mention the literal form in prose is a small price
    // for a guard that cannot be talked out of its job by a well-meaning comment.
    //
    // Requiring a quote or a dot after the paren keeps `import { x } from` out.
    const offenders = [...text.matchAll(/\bimport\s*\(\s*['"`]/g)].map((m) => m[0].trim());
    expect(offenders).toEqual([]);
  },
);
