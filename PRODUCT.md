# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who keep dozens to hundreds of tabs open in desktop Chrome or Edge and treat those tabs as working state, not as links to bookmark. They are not tab-hoarders by intention: they are mid-research, mid-project, or mid-comparison-shopping, and they lose their place whenever the window closes, the machine restarts, or a second project starts. The product is prepared for public distribution through the Chrome Web Store, so first-time users arrive without a demo account and without knowledge of the vocabulary ("session", "load", "keep", "archive").

## Product Purpose

Tabulk turns the browser window into a named, restorable workspace. A session is the tabs of a window captured as a unit, with its groups, order and closed-tab history; loading a session makes the current window that workspace again. Around that core, Tabulk removes the cost of keeping tabs open: it detects and closes duplicates, archives stale tabs into a Chrome group, suspends background tabs on load, estimates the RAM it saved, and undoes any destructive action. Success means a user can close a hundred tabs without losing their place, get the same arrangement back later, and see concretely how much memory and clutter the product removed.

## Positioning

The unit of work is the **window as a session**, not an individual bookmark. A neighbouring tab manager can copy session saving, but it cannot honestly copy the combination that this product already implements: an exclusive bound-window model (one session loaded into one window, captured on switch, restored in place), AI grouping computed from real embeddings of tab titles and URLs, cross-session semantic search with keyword fallback, RAM-savings accounting, and undo/redo across every destructive path - server-logged and Chrome-side alike.

## Operating Context

- Runs as a Manifest V3 extension with a service worker, a toolbar popup and a manager page; the backend is a separate NestJS service (Postgres + pgvector, Redis/BullMQ) and an optional FastAPI embedding service. Self-hosted deployment is the current shape; the public listing means a user may meet the extension before any backend of their own exists.
- The manager is the main workspace (rail of sessions, one session's groups and tabs, search, palette, settings, maintenance, savings); the popup is the quick surface used while browsing.
- Language: Vietnamese is the default UI language, English the fallback; all user-facing copy comes from one message catalog.
- The product is used in short bursts between browsing actions, and in longer sessions when reorganising.

## Capabilities and Constraints

Confirmed capabilities: capture the current window into a session; load a session into a window (exclusive workspace); session import/export as JSON; AI auto-split into named groups; native or flat restore style; window sort, group and ungroup; cross-session hybrid search with time filters; duplicate detection and stale-tab archive; keep/close-to-save; load-time suspension of background tabs; RAM-savings events, summary and dashboard; command palette; undo/redo history for both backend-logged and Chrome-only actions; settings, help, maintenance and history panels.

Technical constraints: desktop Chromium only (Chrome and Edge); no mobile or native design language. The extension UI must work offline except for calls to the product's own backend; the existing CSP and permission set constrain assets. Existing automated guards pin contrast and dark-mode parity for every hard-coded colour, a 400px-wide layout, and the legibility of computed colours in a real browser; those guards remain repo invariants even though no external accessibility certification was agreed.

Undecided: the public backend story (who hosts it, how a public user gets an account) is not settled and must not be invented in design work.

## Brand Commitments

The name **Tabulk** is fixed and must not change. The logo mark may be redrawn, but it must keep the current identity anchor: a warm accent tile carrying a geometric ink mark (today three descending bars). Vietnamese is the default voice; English is available. Copy is calm, concrete and states what an action does and what it costs; no hype and no exclamation marks.

## Evidence on Hand

Real, in-repo material that design work may cite: the shipped manager and popup, the session/group/tab data model, the savings summary shape, the Vietnamese/English catalog, the documented contrast measurements in `extension/src/styles.css`, the Playwright legibility and responsive specs, and the decision/history record in `docs/decisions.md` and `AGENTS.md`. There are no customers, testimonials, press quotes, usage benchmarks or pricing to show, and none may be fabricated for the public listing.

## Product Principles

1. **The window is the workspace.** Every surface should answer "which session is loaded here, and what is in it?" before anything else.
2. **Destructive actions are reversible.** Undo is visible where the action happened, not buried in a history screen.
3. **Show the saving, not the promise.** Closed duplicates, archived tabs, suspended tabs and MB saved are reported as counts the user can check.
4. **Respect the tabs the user already has.** Nothing closes, moves or reloads without a visible reason and, where possible, an undo.
5. **Speak plainly in the user's language.** Short sentences, concrete counts, and the same words in the popup, the manager and the listings.

## Accessibility & Inclusion

No external accessibility standard was agreed for the public listing. The repo already enforces: text contrast ratios measured in the stylesheet, 3:1 for graphical elements, a dark theme for every colour, keyboard reachability for every action (palette, dialogs, drag alternatives through the Move dropdown), and a layout that does not scroll sideways at 400px. Preserving those is a precondition of any visual redesign.
