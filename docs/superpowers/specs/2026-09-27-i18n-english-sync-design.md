# Bilingual UI (vi/en) + Repository-Wide English Sync — Design Spec

**Date:** 2026-09-27
**Status:** Draft — awaiting review
**Predecessors:** `2026-09-26-split-v2-design.md`, `2026-09-26-embed-pipeline-fix-design.md`

> This spec is written in English on purpose. The goal of the work it describes is
> that all project-owned content ends up in English, so new files start there.

## Context

The repository was authored in Vietnamese and translated piecemeal to English, which
left it in a mixed state. Measured on 2026-09-27:

| Area | Files with Vietnamese diacritics |
|---|---|
| `extension/src/**/*.ts` | 47 |
| `extension/src/**/*.tsx` | 29 |
| `*.md` (project-owned) | 25 |
| `*.py` (ai-service) | 7 |
| `*.sql`, `*.yml`, `*.css`, `*.ps1`, `.env.example`, `.gitignore` | 6 |

The extension UI is split between the two languages — of ~125 static literals, 48 are
Vietnamese, 62 are English, and 6 mix both. The split is inconsistent rather than
deliberate:

- Every `aria-label` and `title` on an icon button is English (`Close group`,
  `Restore group`, `Split group`, `Delete group`, `Move tab to group`), while the
  visible text next to it is Vietnamese. **A screen-reader user hears a different
  language from a sighted user.** This is the most serious consistency defect.
- Six strings mix both languages inside one literal
  (`Đóng & giữ (restorable)`, `Flat (không gom group)`, `Theo hệ thống (System)`).
- Both `popup/index.html` and `manager/index.html` hardcode `<html lang="en">` while
  the rendered UI is predominantly Vietnamese.
- Raw machine error codes leak into the UI: `ErrorState` renders `Lỗi: not-authenticated`
  and `SearchBar` renders `Lỗi: search-failed`.
- There is no centralization of any kind — all ~125 static literals are inline in the
  component that uses them, and 11 of them are duplicated across 2–3 files
  (`Đã đồng bộ session` ×2, `Sync thất bại` ×3, `Đổi tên` ×2, `Hủy` ×2, `favicon` ×2 …).

## Goals

1. **User-facing UI becomes bilingual** with Vietnamese as the default, switchable at
   runtime from a setting. No page reload.
2. **All project-owned content is English**: code comments, test names, docs, READMEs,
   AGENTS files, SQL/Python/infra comments.
3. **A guard prevents regression**, so "fully synced" is a machine-checkable claim
   rather than an assertion.

## Non-goals

- Third-party language detection, translation, or auto-language selection. The user
  picks the language; nothing guesses it.
- Translating the `.agents/skills/**` or `backend/.agents/skills/**` trees. Those are
  vendored upstream skill packages, not project content. Editing them would create
  merge conflicts against upstream and is not ours to translate.
- Locale files for the Chrome Web Store listing beyond translating
  `extension/CHROMEWEBSTORE.md` to English.
- Any API contract change between `extension` ↔ `backend` ↔ `ai-service`.

## Decisions

| Decision | Choice | Rationale |
|---|---|---|
| i18n mechanism | Hand-written TypeScript message catalog + React context | `chrome.i18n` **cannot** do this — see below. A library is unjustified for ~110 strings. |
| Default language | `vi` | User's explicit choice; the product is Vietnamese-first. |
| Language control | `Settings.lang`, a `<select>` in the manager Settings panel | Settings already live in one place; a second settings surface in the popup is redundant. |
| Switch timing | Instant, no reload | Reading from storage + a change listener re-renders in place. |
| Source-of-truth catalog | `en`, declared `as const` | `vi` is typed `Record<MessageKey, MessageValue>`, so a key present in one catalog and missing in the other is a **compile error**. |
| Missing key at runtime | Fall back to `en`, then to the key string itself | A visible `group.split.done` beats a blank label when a bug ships. |
| Pluralization | Minimal `{ one, other }` object, selected by `count === 1` | Nine strings carry counts. A full ICU plural engine is unjustified. |
| Error codes | Map the 8 machine codes to `error.*` keys; unknown codes fall back to the raw code | Removes the raw-code leak, and the `aria-label`/visible-text language split at the same time. |
| Test assertions | Explicit literals for short labels; catalog lookup for long prose | Copy edits should not break tests, but a test that reads its expectation out of the catalog it is testing proves nothing for the wiring it claims to verify. |
| Regression guard | `scripts/check-english.mjs` at repo root, plus `npm run check:english` | The only thing that makes goal 3 true over time. |

### Why not `chrome.i18n`

Verified against the official Chrome extension i18n reference on 2026-09-27: the API
surface is exactly `getMessage`, `getAcceptLanguages`, and `getUILanguage`. **There is
no setter.** The resolved locale is the browser's UI language, and the documented way
to change it is to edit Chrome's language settings and restart the browser. That
cannot satisfy "Vietnamese by default, with a setting to switch to English". The
`chrome.i18n` route is therefore rejected on capability grounds, not preference.

## Architecture

Four new files, all under `extension/src/shared/i18n/`. No new dependency.

```
shared/i18n/messages.ts       en catalog (as const) + vi catalog + MessageKey type
shared/i18n/translate.ts      translate(lang, key, params): string
shared/i18n/I18nProvider.tsx  I18nProvider component + useI18n() hook
shared/i18n/translate.test.ts unit tests for the above
```

`shared/storage.ts` gains one helper, `onSettingsChanged(listener)`, wrapping
`chrome.storage.onChanged` for the sync-area `settings` key. The provider uses it so
that no component calls `chrome.*` directly, per the rule in `extension/AGENTS.md`.

### Interfaces

```ts
// messages.ts
export type Lang = 'vi' | 'en';
export type MessageValue = string | { one: string; other: string };
export const en = { 'common.cancel': 'Cancel', /* … */ } as const;
export type MessageKey = keyof typeof en;
export const vi: Record<MessageKey, MessageValue> = { /* … */ };
```

```ts
// translate.ts
export type Params = Record<string, string | number>;
export function translate(lang: Lang, key: MessageKey, params?: Params): string;
```

`translate` resolves the value for `lang`; if it is a plural object it picks `one` when
`params.count === 1` and `other` otherwise; it then substitutes `{token}` placeholders
from `params`. A key absent from the requested catalog falls back to `en`; a key absent
from `en` too returns the key string.

```tsx
// I18nProvider.tsx
export interface I18nValue {
  lang: Lang;
  t: (key: MessageKey, params?: Params) => string;
}
export function I18nProvider(props: { children: ReactNode }): JSX.Element;
export function useI18n(): I18nValue;
```

### Key namespaces

Dotted `surface.area.item`, ~110 keys after deduplication:

| Namespace | Covers |
|---|---|
| `common.*` | cancel, delete, rename, close, retry, favicon, loading |
| `auth.*` | email, password, login, register, generic failure |
| `popup.*` | bound session, sync now, restore missing, close-to-save, open manager, progress |
| `manager.*` | help toggle, settings toggle, new session, delete session, bind window, statusline |
| `group.*` | add, rename, close-to-save, split, delete, move-to |
| `tab.*` | keep-on-close toggle, close-and-keep, remove, restore |
| `search.*` | placeholder, searching, no results, failure |
| `settings.*` | panel title, capture mode, restore style, snapshot interval, theme, language |
| `help.*` | title plus the six term/definition pairs |
| `state.*` | empty-state title/body/action, error prefix, loading, logged-out |
| `error.*` | the eight machine error codes |

Brand strings (`Tabulk`, the `T` logomark), the version string, and symbols (`?`,
`↗`, `…`, `Ctrl K`, `AI`, `keyword`) are **not** keyed — they are identical in both
languages.

## Data flow

1. `popup/main.tsx` and `manager/main.tsx` wrap their tree in `<I18nProvider>`.
2. The provider initializes `lang` to `DEFAULT_SETTINGS.lang` (`'vi'`) and renders
   children immediately, so the first paint is already correct for the default case and
   there is no flash of the wrong language.
3. On mount it calls `getSettings()` and subscribes via `onSettingsChanged`. When
   `settings.lang` changes, state updates and every `useI18n()` consumer re-renders.
4. Each render also sets `document.documentElement.lang = lang` for assistive
   technology. The static `lang` attribute in both `index.html` files becomes `vi` to
   match the default.

The provider reads storage directly rather than taking `lang` from the fetched
`AppState`, because `LoadingSkeleton`, `LoggedOut`, and `AuthForm` all render before any
state exists and still need translated text.

## Settings surface

`Settings` gains `lang: 'vi' | 'en'`; `DEFAULT_SETTINGS` sets `'vi'`. `SET_SETTING`
already types as `keyof Settings`, so the existing message contract covers it with no
protocol change.

The manager `SettingsPanel` gains a `Language` select rendered next to `Theme`. While
editing that file, its `dispatch` is also routed through `manager/service.ts` — it
currently calls `chrome.runtime.sendMessage` directly, which contradicts the
`extension/AGENTS.md` convention. That is a one-line change in a file already being
touched.

## Error humanization

| Machine code | Rendered as (en) |
|---|---|
| `not-authenticated` | Not signed in |
| `no-session-binding` | This window is not bound to a session |
| `session-expired` | Your session expired, please sign in again |
| `queued-offline` | Offline — changes are queued and will sync later |
| `session-load-failed` | Could not load the session |
| `search-failed` | Search failed |
| `split-failed` | Split failed |
| `unknown message` | Something went wrong |

A code with no `error.*` key renders as itself, unchanged. This is the current
behaviour, so nothing regresses for codes not anticipated here.

## Migration scope

### In scope

- **18 `.tsx` components** — every inline literal replaced by `t('key')`.
- **127 Vietnamese test names** across the extension suite, plus the assertions that
  quote Vietnamese copy.
- **Code comments** in `.ts`, `.tsx`, `.py`, `.sql`, `.yml`, `.css`, `.ps1`,
  `.env.example`, `.gitignore`.
- **25 project-owned markdown files**: `README.md`, `backend/README.md`,
  `AGENTS.md`, `extension/AGENTS.md`, `ai-service/AGENTS.md`, `backend/AGENTS.md`,
  `extension/CHROMEWEBSTORE.md`, `docs/architecture.md`, `docs/benchmarks.md`,
  `docs/decisions.md`, and the 13 historical plan/spec documents under
  `docs/superpowers/`. Translating the historical documents is an explicit user
  decision: they are read by future agents, and a mixed-language repository defeats
  the point of the guard.

### Out of scope

- `.agents/skills/**` and `backend/.agents/skills/**` (vendored upstream skills).
- `node_modules/`, `dist/`, `*.png`, lockfiles.
- `Settings.onboardingDone`, which has no UI surface today.

## Testing

1. **`translate.test.ts`** — vi and en resolution, `{param}` interpolation, plural
   selection at `count` 0/1/2, `en` fallback for a key missing from `vi`, unknown key
   returning itself, and catalog parity: every `en` key present in `vi`, no empty
   values.
2. **Component tests** keep asserting the default (`vi`) rendering. Test *names* are
   rewritten in English.
3. **`renderEnglish.test.tsx`** — renders the major surfaces with `lang: 'en'` seeded
   into the mocked storage and asserts the English copy is present. This is what proves
   the wiring works in both locales, not just that the vi catalog renders.
4. **`scripts/check-english.mjs`** — walks git-tracked files, skips the excluded trees
   above plus `messages.ts` (which must contain Vietnamese), and exits non-zero listing
   every file still holding Vietnamese diacritics. An allowlist exists for proper nouns
   that legitimately stay Vietnamese.

Final gate before reporting done, per `AGENTS.md`:

```
npx jest && npx playwright test && npm run build
```

plus `node scripts/check-english.mjs`.

## Risks

| Risk | Mitigation |
|---|---|
| Large diff (~110 files) hides a real behavioral change | The guard script plus the full three-command gate; component behavior is otherwise untouched — only the source of the string changes. |
| Catalog drift between `vi` and `en` | `Record<MessageKey, MessageValue>` makes it a compile error; the parity test pins it at runtime. |
| Copy edits break RTL assertions | Short labels use explicit literals; long prose reads the catalog. Accepted trade-off, documented in the test files. |
| A Vietnamese proper noun must stay | Allowlist in the guard script, surfaced to the user rather than silently allowed. |
| Skill asks for reasoning | Task order puts the i18n foundation first, so every later task is a mechanical key substitution against a tested helper. |

## Task breakdown

| # | Task | Gate |
|---|---|---|
| 1 | i18n foundation: catalogs, `translate`, provider, `onSettingsChanged`, `Settings.lang` | `translate.test.ts` green, existing suite green |
| 2 | Language select in `SettingsPanel`, `html lang` wiring, `service.ts` dispatch fix | Panel renders, switching re-renders |
| 3 | Popup migration (`App`, `AuthForm`, `QuickActions`, `RestoreProgress`, `SessionList`) | Popup suite green in vi |
| 4 | Manager shell migration (`App`, `SessionRail`, `SessionDetail`, `ConfirmDialog`, `HelpPanel`, `states/*`) | Manager suite green in vi |
| 5 | Row/search migration (`GroupRow`, `TabRow`, `SearchBar`) | Manager suite green in vi |
| 6 | Error-code humanization | Every code renders a sentence in both locales |
| 7 | English render coverage for the major surfaces | `HelpPanel`, `SettingsPanel`, `LoggedOut`, `ErrorState` contain no Vietnamese under `lang: 'en'` |
| 8 | Test names + assertions to English | Suite green, 0 Vietnamese in test files |
| 9 | Docs to English (10 current docs) | `check:english` passes for those paths |
| 10 | 13 historical plan/spec docs to English | `check:english` passes for those paths |
| 11 | Backend + ai-service comments and test names to English | Backend jest/e2e, ai-service pytest green |
| 12 | Guard script + full verification | All four commands green |

Each task is independently testable and independently revertable. Tasks 9–11 touch no
runtime code, so a reviewer can approve or reject them independently of the UI work.

### Copy change accepted by this design

The help panel's `<dd>` bodies currently carry inline `<b>` and `<em>` markup. Catalog
values are plain strings, so keying those bodies drops the emphasis. This is accepted
rather than worked around: `dangerouslySetInnerHTML` would add an injection surface to
an extension page under a strict CSP, and the `<dt>` above each body already names the
feature, making the bold labels redundant.
