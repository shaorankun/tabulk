---
version: 1
slug: "extension-src-manager-app-tsx"
primary_target: "extension/src/manager/App.tsx"
related_targets: ["extension/src/popup/App.tsx","extension/src/styles.css"]
---

# Extension surface brief — manager and popup

## Scope and visitor mode

Operate. The whole extension UI is in scope: the manager page (1280–1600px desktop, down to 400px) and the 320px popup. Every existing action, message, flow and piece of state must remain reachable; the visual world, layout, logo mark, and icons may change. Copy keeps coming from the catalog, Vietnamese default with English fallback.

## Audience, job and constraints

Public Chrome/Edge desktop users who keep dozens to hundreds of tabs. They load and restore a session, sort or group the window, search across sessions, clean duplicates and stale tabs, watch RAM savings, and undo destructive actions. Desktop Chromium only. Existing behavior, message contracts, undo history, and catalog keys stay; new copy needs both locales. The repo's guards stay valid: contrast and dark-mode parity in `styles.test.ts`, computed-colour and 400px checks in Playwright, jest/tsc/build green.

## Direction contract

THESIS: The manager is a tool crib, not a dashboard — sessions are labelled bins, tabs are stocked items, and the loaded window is the pick list.

OWN-WORLD: Graphite shelving (`#101210`, panels `#171b17`/`#1d211d`, steel seams `#2b312b`) and a light counterpart (`#eceee9` ground, `#fbfaf4` shelf) carrying ink `#1c1f1d`; one safety yellow `#f0c000` that only the picked bin and the primary action may own; kraft `#a5865c` pick tickets with perforated tops; oxide `#b23a2a` (dark `#d0574a`) for destructive alone; Barlow Condensed stencil caps, Archivo body, Roboto Mono figures; 1px rules, 3px double rules for edited rows, poster-scale bin numbers.

STORY: The user sees which bin is picked and what is stocked in it, can load, sort, group and sync from the pick strip, and never finds a destructive control next to a routine one.

FIRST VIEWPORT: A 280px session rail with the picked bin flooded yellow; a topbar with command search, Sort/Group/Sync now, and Remove isolated 28px away behind a seam; a kraft pick strip spanning the width with session, window, captured, item count and stock state; below it, shelf rows whose left ticket carries the bin number at 40–50px and whose right side is the dense tab list with position, URL, state and keep control; the stock footer closes the screen.

FORM: The user-pinned merge of the tool crib and the dark console, picked from a steered hand of three (Night Crib, Split Bench, Crib Console). The roll was superseded by the user's explicit steer and choice. seed:13b9d0123782054e

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
