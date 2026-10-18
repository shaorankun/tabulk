# System architecture

## Diagram

```mermaid
flowchart TB
    subgraph Client["Chrome Extension (TypeScript)"]
        BG[Background Service Worker]
        POPUP[Popup]
        MGR[Manager UI - React + Vite]
    end

    subgraph BE["Backend - NestJS"]
        API[REST API: Auth / Sessions / Groups / Sync / Search / Operations]
        DB[(Postgres + pgvector - Supabase)]
    end

    subgraph AI["AI Service - Python / FastAPI"]
        EMB[Embedding + Clustering]
    end

    QUEUE[(Redis Queue - BullMQ)]

    POPUP -->|chrome.runtime message| BG
    MGR -->|REST + JWT| API
    BG -->|REST + JWT| API
    API -->|persist| DB
    API -->|push job| QUEUE
    QUEUE -->|consume| EMB
    EMB -->|sentence-transformers| EMB
    EMB -->|vectors via REST| API
```

## Internationalisation (vi / en)

The UI is bilingual: **Vietnamese is the default**, English is a runtime switch in
Settings → Language. Switching re-renders in place, with no page reload.

```mermaid
flowchart LR
    SEL[Settings.lang] --> STORE[(chrome.storage.sync)]
    STORE --> PROVIDER[I18nProvider<br/>reads + subscribes]
    PROVIDER --> CATALOG[shared/i18n/messages.ts]
    CATALOG --> UI[Popup + Manager]
```

- **Hand-written TypeScript catalog + React context** (`extension/src/shared/i18n/`),
  not `chrome.i18n`. The `chrome.i18n` API surface is exactly `getMessage`,
  `getAcceptLanguages`, `getUILanguage` — **there is no setter**. The resolved locale
  is the browser's UI language, so it cannot express "the user picked English on a
  Vietnamese browser". A library is also unjustified for a few hundred UI strings.
- **The catalog is the single source of user-facing text.** It is the only project file
  that is allowed to contain Vietnamese; `scripts/check-english.mjs` enforces that.
- **`en` is the source of truth and is declared `as const`**, while `vi` is typed
  `Record<MessageKey, MessageValue>`. A key present in one catalog and missing from the
  other is therefore a **compile error**, not a runtime blank.
- **A missing key at runtime falls back to `en`, then to the key string itself.** A
  visible `group.splitDone` beats an empty label when a bug ships.
- **Minimal pluralisation**: a `{ one, other }` object selected by `count === 1`, applied to
  each count-carrying key that needs it (`popup.tabsCount`, `group.splitDone`, `group.moveSubmit`,
  `history.splitDesc`, the `history.time.*` keys, `undo.toast.bulkDeleted` and the
  `maintenance.*Count` keys). No ICU engine.
- **Machine error codes are mapped to `error.*` keys**, with an unknown-code fallback to
  the raw code. This removes a real defect the migration fixed: icon buttons had English
  `aria-label`/`title` next to Vietnamese visible text, so a screen-reader user heard a
  different language from a sighted user.

### Scope boundary

The catalog covers the **extension UI only**. The backend and ai-service return some
user-facing error text that is still hardcoded Vietnamese (`search.controller.ts`,
`groups.service.ts`, `backfill.cli.ts`, `embed.py`, `worker.py`); those are allowlisted
in the guard with a reason. Routing them through the catalog needs an API contract
change, which this work deliberately did not make.

## Why this architecture

- **The Extension must be TypeScript/JS** — a hard technical constraint of the browser, not a choice.
- **Main backend = NestJS instead of Java/Spring** — a deliberate choice to add language variety to the CV;
  NestJS also maps nearly 1-1 to Spring Boot thinking (DI, Controller/Service, Module), so known
  architecture transfers fast and does not have to be learned from scratch.
- **The AI service is split out in Python** — the embedding/clustering ecosystem (sentence-transformers,
  scikit-learn) is strongest in Python, and there is no point forcing it into Node. This is a deliberate
  polyglot microservices architecture: the right language for the right problem.
- **pgvector instead of a separate vector DB (Pinecone/Weaviate)** — reuse the Postgres already in place for
  both relational data (user, session, tab) and vectors, removing one system to operate.
- **ORM: Prisma** — better type safety than TypeORM, fewer migration bugs, a modern signal on a Node.js CV stack.
- **Embedding: self-hosted `sentence-transformers`** — no dependency on an external API, runs entirely
  on our own infrastructure, and fits portfolio scale.
- **Backend ↔ AI Service: Async Queue (BullMQ + Redis)** — the backend pushes a job into the queue and returns
  202 immediately; the AI Service consumes and embeds asynchronously. Chosen to learn a queue technology that
  is in high demand right now; it comes with a concurrency load test (~1000 req) to validate throughput.
- **Internal auth `/internal/*`** — does not use the user JWT; `InternalKeyGuard` requires the header
  `x-internal-key` to match `INTERNAL_API_KEY` (env) → returns 403 if wrong. AI service callbacks must
  carry this header. This protects the internal endpoints from outside clients holding a valid JWT.
- **All project-owned content is English** (comments, test names, docs); Vietnamese survives only in
  the i18n catalog and in deliberately exempted data files. Checked by
  `node scripts/check-english.mjs` — the only thing that keeps the claim machine-checkable
  instead of an assertion. Note there is no root `package.json`, so this is a direct `node`
  command, not an npm script.
  **Its real scope, stated honestly:** a diacritic scan, plus a romanized-Vietnamese word net
  in test *names* only. So it catches Vietnamese with diacritics everywhere (`.ts`, `.py`,
  `.md`, tracked and untracked), and romanized Vietnamese in test names. It does **not** catch
  romanized Vietnamese in a comment, in a non-test source file, or in a markdown doc — that
  text has to stay honest by review. `scripts/check-english.test.mjs` asserts each rule can
  still fail, because a guard that cannot fail is a no-op.

## Open decisions

_(All the initial decisions have been settled — see the "Why this architecture" section above.)_

## Deploy (direction, not yet deployed)
- Extension: `chrome://extensions` (dev) → Chrome Web Store, Unlisted mode before going public
- Backend + AI service: Railway/Render/Fly.io (the free tier is enough for portfolio scale)
- DB: Supabase Postgres (free tier, pgvector already available)