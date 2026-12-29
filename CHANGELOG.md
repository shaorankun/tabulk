# Changelog

All notable changes to Tabulk are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

## [0.4.0] - 2026-12-29

### Added
- **Hosted Cloud backend default** — extension now defaults to `https://tabulk-api.onrender.com` (Render Free + Neon Postgres) for zero-setup multi-device sync.
- **Local-only offline mode** — `LocalApiClient` backed by `chrome.storage.local` (`unlimitedStorage`) lets users work immediately without signing in or running a server; use JSON Export/Import to move sessions across devices.
- **AI-optional & Redis-optional backend** — setting `AI_ENABLED=false` (or omitting `REDIS_URL` / `AI_SERVICE_URL`) swaps Bull for a no-op queue and routes search and group-split straight to fast SQL/keyword fallbacks.
- **Public health endpoint & optional no-auth self-host mode** — `GET /health` reports `{ ok, authRequired, aiEnabled }`; `AUTH_DISABLED=true` skips login on private single-user self-hosts (blocked in production unless `ALLOW_INSECURE_NO_AUTH=true`).
- **Server Status & Cold-Start Wake UX** — Popup and Manager display `Local` / `Online` / `Waking…` / `Offline` status, show waking skeleton banners with an elapsed timer after 2.5s while a free-tier server wakes, and offer one-click switching to local-only mode.
- **Render Blueprint & auto-migrations** — added `render.yaml`, moved `prisma` to runtime dependencies, and updated `backend/Dockerfile` to Node 24 (`openssl` + `npx prisma migrate deploy` on boot).

### Changed
- Added **Storage mode** switcher (`Cloud / Self-hosted` vs `Local only`) and **Sign out** action in Manager Settings; switching modes preserves local sessions (`tabulkLocalDb`).
- Aligned `.github/workflows/ci.yml` backend job to Node 24 to match the lockfile.

## [0.3.1] - 2026-12-29

### Added
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running the English-only guard, backend, extension, website, and ai-service checks on pushes and pull requests.

### Changed
- Aligned extension **SavingsDashboard** with the always-dark Night Console surface, fixed light-mode contrast on the popup `live` chip and active `Keep` action, styled the manager `LoggedOut` CTA and popup `AuthForm` primary button, and added visible disabled button states.
- Made Docker Compose `env_file` entries optional with built-in dev defaults for `JWT_SECRET`, `JWT_EXPIRES_IN`, and `INTERNAL_API_KEY` so a fresh clone starts with `docker compose up --build`.
- Updated Swagger metadata to `Tabulk API`, synced `backend/README.md` (`Bull`, `savings/`), and documented internal-only AI service port `8000` plus post-start Prisma migrations in `README.md`.
- Removed vendored local `.agents/` skills and `skills-lock.json` from version control (added to `.gitignore`).

### Fixed
- Resolved security, correctness, and data-integrity audit issues across backend, extension, and ai-service (internal key constant-time auth and enforcement, idempotent savings ingestion, poison-pill isolation, strict URL/import validation, serialized `windowBindings`/`syncBuffer` writes, AI request timeouts, resilient embed queueing, FIFO Redis worker with graceful `SIGTERM`, and lookup indexes).
- Reduced restore latency, replaced O(n*m) row lookups in `GroupRow`, and vectorized cosine similarity input handling in `clustering.py`.

## [0.3.0] - 2026-12-24

### Added
- **Exclusive window workspaces** — one session loads into one window (`Load` captures outgoing tabs before closing, per-session `keep` and grace-period cleanup, dormant sessions protected).
- **Night Crib UI redesign** — self-hosted fonts (`Barlow Condensed`, `Archivo`, `Roboto Mono`), measured light/dark contrast tokens, square primitives, kraft session rail, and updated 3-bar mark and icons.
- **Background tab suspension & RAM savings dashboard** — tabs commit before being discarded on load (keeping URLs/titles intact), plus `POST /savings/events`, `GET /savings/summary`, daily net savings chart, and top domains view.
- **Window sort & group/ungroup menu** — reorder open tabs in place to match the session order and toggle grouped/flat Chrome layouts directly from the manager or command palette.
- **Tab ordering & session import/export** — drag-and-drop tab reordering inside groups, per-group domain sort, and JSON export/import (10 MB / 20,000 tab caps).
- **Chrome tab-group integration** — capture Chrome group titles and recreate named/coloured groups on restore.
- **Command palette** (`Ctrl/Cmd+P`), **cross-session hybrid search** with time filters (`24h` / `7d` / `30d`), and **tab-age maintenance** (duplicate detection + stale auto-archive into an `Archived` Chrome group).
- **Full undo / redo history** — backend-logged operations (`tab-delete`, `split`, `group-delete`, `session-delete`) and durable client-side history for Chrome actions (`restore`, `close-to-save`, `dedupe-close`, `stale-archive`).
- **Product landing page & release automation** — static bilingual site in `website/` deployed via GitHub Pages (`.github/workflows/deploy-website.yml`), automated `.zip` release packaging (`.github/workflows/release-extension.yml`), and root `LICENSE` / `CHANGELOG.md`.

### Fixed
- Serialized `windowBindings` updates so concurrent auto-captures cannot overwrite a mid-flight `LOAD_SESSION` rebind.
- Error surfacing across popup, manager, settings, and batch actions via `shared/failures.ts`.
- Scrollable long groups in the manager shelf and legible rail action icons on kraft surfaces.

## [0.2.0] - 2026-09-27

### Added
- **Bilingual UI** — Vietnamese (default) and English switchable live in Settings, backed by a single typed message catalog.
- **AI auto-split** — `POST /groups/:id/split` clusters large groups into topic-named subgroups using self-hosted sentence embeddings, with keyword fallback when the AI service is unavailable.
- **Tab move** — move tabs between groups directly from the manager.
- **English-only guard** — `scripts/check-english.mjs` and self-test verifying project-owned code and docs stay English outside the i18n catalog.

### Fixed
- Embedding pipeline in Docker Compose (worker service, shared `INTERNAL_API_KEY`, Alpine Prisma query engine target).

## [0.1.0] - 2026-09-23

### Added
- Initial MVP: Chrome Extension MV3 (Popup + Manager UI), NestJS + Prisma/pgvector backend, FastAPI embedding service, and Redis queue worker.
- Window snapshot, merge, restore (`missing` / `all`), authentication (JWT), and hybrid vector/keyword search.
