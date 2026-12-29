# Tabulk

Tabulk is a Chrome and Edge extension for window-scoped tab workspace management, powered by self-hosted AI embeddings.

**[Website](https://shaorankun.github.io/tabulk/)** · **[Download Latest Release (.zip)](https://github.com/shaorankun/tabulk/releases)** · **[Changelog](./CHANGELOG.md)** · **[MIT License](./LICENSE)**

## Features

- **Exclusive window workspaces** — one session loads into one window. Switching captures the outgoing window before closing anything, keeping per-session `keep` flags and grace-period cleanup isolated.
- **Snapshot, restore & suspend** — capture every open tab in a window into the bound session; restore all tabs or only the missing ones, and optionally discard background tabs after commit so URLs and titles survive.
- **RAM savings dashboard** — estimate memory saved per domain across closed and suspended tabs with daily net charts and top-domain breakdown.
- **Sessions, groups & ordering** — multiple named sessions per account, drag-and-drop tab reordering inside groups, per-group domain sort, window sort/group/ungroup controls, and JSON session import/export.
- **AI auto-split** — `POST /groups/:id/split` clusters one large group into topic-named subgroups, with a keyword fallback when the AI service is unavailable.
- **Chrome tab-group integration** — a tab's Chrome group is recorded on capture, and the same groups (name + colour) are recreated on restore; the manager previews the same colour rule.
- **Command palette** (`Ctrl/Cmd+P`) — run any action or jump to a session from the keyboard.
- **Cross-session search** — hybrid semantic + keyword search across the current session or **all** sessions, with optional time filters (`24h` / `7d` / `30d`).
- **Tab-age maintenance** — duplicate detection (for open and already-stored tabs) and stale-tab archiving on a sweep, with optional auto-archive into a Chrome group titled `Archived`.
- **Undo / redo history** — a manager History panel for backend-logged actions (`tab-delete`, `split`, `group-delete`, `session-delete`) and durable client-side Chrome actions (`restore`, `close-to-save`, `dedupe-close`, `stale-archive`).
- **Keep & grace period** — a closed tab stays restorable for 120 s, and "Keep" pins one permanently.
- **Bilingual UI** — Vietnamese (default) and English, switchable at runtime in Settings → Language.

## Architecture

The project follows a polyglot architecture with three runtime services plus a static product website:

- **Extension (TypeScript)**: A Chrome/Edge Extension using **Vite** + **CRXjs** (Manifest V3). Handles user interaction via a **Popup** and **Manager UI** (React).
- **Backend (NestJS)**: Serves authentication, sessions, groups, tabs, operations/undo, savings accounting, and search. Communicates with Postgres (`pgvector`), Redis/Bull, and the AI Service.
- **AI Service (Python)**: A **FastAPI** application + background worker that generates `sentence-transformers` embeddings and suggests cluster labels.
- **Website (Vite + React)**: Static bilingual product landing page in `website/`, deployed to GitHub Pages with an interactive preview and manual install guide.

## Project Structure

```
.
├── extension/         # Chrome/Edge Extension (TypeScript, Vite + CRXjs, Manifest V3)
├── backend/           # NestJS Application (Node.js, Prisma, pgvector, Redis/Bull)
├── ai-service/        # FastAPI Application (Python, sentence-transformers)
├── website/           # Static product landing page (Vite + React, EN/VI)
├── .github/workflows/ # GitHub Pages deploy + extension .zip release automation
├── docker-compose.yml # Orchestration for Postgres, Redis, Backend, AI Service, Worker
├── CHANGELOG.md       # Version history (Keep a Changelog)
├── LICENSE            # MIT License
├── AGENTS.md          # AI Agent Configuration Guide
└── docs/              # Documentation
    ├── architecture.md   # system design + the reasoning behind each choice
    ├── decisions.md      # one row per deliberate ruling, with its reason
    └── benchmarks.md     # measured numbers (queue, pgvector, i18n bundle size)
```

## Install Extension (Prebuilt `.zip`, no Chrome Web Store needed)

1. Download the latest `tabulk-v*.zip` from [GitHub Releases](https://github.com/shaorankun/tabulk/releases) and extract it into a permanent folder (containing `manifest.json`).
2. Open `chrome://extensions` (or `edge://extensions` in Microsoft Edge) and enable **Developer mode** in the top-right corner.
3. Drag and drop the extracted folder onto the page — or click **Load unpacked** and select that folder.
4. Click the puzzle icon in Chrome's toolbar, pin **Tabulk**, and click the yellow icon to open the popup.

> **Three ways to run Tabulk:**
> 1. **Hosted Cloud (default)** — sign in directly against `https://tabulk-api.onrender.com` (free Render + Neon backend with multi-device sync; AI embeddings disabled on the free tier so search/split use fast keyword matching). First request after 15 minutes of idle time wakes the server automatically (~30–60 s) with a live waking banner.
> 2. **Local-only (no sign-in)** — click **Use locally (no sign-in)** in the Popup or Manager (or switch **Settings → Storage mode**) to store everything in `chrome.storage.local` offline. Use **Export / Import JSON** to move sessions between devices.
> 3. **Self-hosted** — run your own backend with Docker Compose (full AI embeddings optional) or deploy your own free instance via [`render.yaml`](./render.yaml). Set `AUTH_DISABLED=true` for private single-user installs without login.

## Prerequisites

- **Node.js** (v20 or higher)
- **Python** (v3.10 or higher) + `venv`
- **Docker** (recommended, for Postgres and Redis)
- **npm**

## Getting Started

### 1. Start Postgres + Redis

```bash
docker compose up -d db redis
```

### 2. Backend

```bash
cd backend
npm install

# Create .env from the template (edit JWT_SECRET if needed)
cp .env.example .env

# Run the migration to create the DB schema
npx prisma migrate deploy
npx prisma generate

# Development (watch mode) — runs at http://localhost:3000
npm run start:dev
```

### 3. AI Service

```bash
cd ai-service
python -m venv .venv

# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt

# Create .env from the template
cp .env.example .env

# Development — runs at http://localhost:8000
# The first run downloads the embedding model automatically (~26s), cached at ~/.cache/huggingface
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

**Important requirement:** `INTERNAL_API_KEY` in `ai-service/.env` and `backend/.env` **must be identical** — the ai-service calls `POST /internal/*` on the backend with the header `x-internal-key`.

> Note: the "`.env` syncing above" only applies when running by hand (outside docker compose). Under `docker compose`, the backend's and worker's `INTERNAL_API_KEY` are injected by compose from the root environment variable (`${INTERNAL_API_KEY:-...}`), so declaring it in `backend/.env` gets overwritten (a no-op) — set `INTERNAL_API_KEY` in the `.env` file at the root directory so both match.

### 4. Extension

```bash
cd extension
npm install

# Development (Vite + CRXjs hot-reload)
npm run dev
```

- Open `chrome://extensions`
- Turn on **Developer mode**
- Click **Load unpacked**
- Select the `extension/dist` directory (CRXjs writes the manifest + the built code there when running)
- _Note:_ do not load the `extension/` directory — that is the unbuilt TS source

> The extension icons (16/48/128) already exist in `extension/public/icons/`, no extra script needed.

## Language

The UI is **bilingual**: Vietnamese is the default, and English is one click away in
**Settings → Language** inside the manager (no reload, applies to the popup too). All
user-facing text lives in one typed catalog at
`extension/src/shared/i18n/messages.ts`; the English catalog is the source of truth, so a
translation missing from the Vietnamese catalog is a **compile error**.

All project-owned content is written in **English** (code comments, test names, docs).
Vietnamese survives only in that catalog and in a few deliberately exempted data files.
This is machine-checked:

```bash
node scripts/check-english.mjs          # fails if Vietnamese leaks outside the allowlist
node scripts/check-english.test.mjs     # asserts the guard's rules can still fail
```

See `docs/architecture.md` for the i18n design and why `chrome.i18n` could not be used.

## Docker

Runs the whole infra stack + 3 services (the extension is not included — it runs in Chrome):

```bash
docker compose up --build
```

In a second terminal, apply database migrations once Postgres is ready:

```bash
docker compose exec backend npx prisma migrate deploy
```

| Service      | Port               |                                 |
|--------------|--------------------|---------------------------------|
| Postgres     | `5432`             | pgvector/pgvector:pg16          |
| Redis        | `6379`             | redis:7-alpine                  |
| Backend      | `3000`             | NestJS                          |
| AI Service   | `8000` (internal)  | FastAPI                         |
| Worker       | —                  | AI worker (consume embed queue) |

> Under Docker Compose, `backend/.env` and `ai-service/.env` are optional — development defaults for `JWT_SECRET`, `JWT_EXPIRES_IN`, and `INTERNAL_API_KEY` are built in so a fresh clone starts right away. Before exposing the stack beyond localhost, override `JWT_SECRET` and `INTERNAL_API_KEY` via a root `.env` file (or environment variables). The worker exposes no port — it runs in the background consuming the embed queue. Manual dev (running outside compose) must make sure `backend/.env` and `ai-service/.env` share the same `INTERNAL_API_KEY`.

## Testing

```bash
# Backend — unit + e2e
cd backend
npm run test          # unit (Vitest)
npm run test:e2e      # e2e API (Vitest + supertest)
npm run lint          # oxlint

# AI Service — pytest
cd ai-service
python -m pytest -q

# Extension — jest unit + Playwright E2E
cd extension
npm run test          # jest
npx playwright test    # E2E (needs backend + Redis running)
npm run build          # build dist

# Website — Vitest + typecheck + build
cd website
npm run test
npm run typecheck
npm run build

# Repo root — English-only guard (no root package.json, direct node command)
node scripts/check-english.mjs
```

## Releasing

Pushing a tag matching `v*` triggers `.github/workflows/release-extension.yml`, which builds `extension/dist/`, packages `tabulk-<tag>.zip` (with `manifest.json` at the archive root), and creates or updates the corresponding GitHub Release:

```bash
git tag -a v0.4.0 -m "Release v0.4.0"
git push origin v0.4.0
```

## API Docs

The backend generates its own OpenAPI spec — visit `http://localhost:3000/api` (Swagger UI),
or `http://localhost:3000/api-json` for the raw document.

## License

[MIT](./LICENSE)