# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working in this repository.

## Project Overview

Lesson Notes is a local-first, browser-based assistant for instructors teaching 1-hour coding lessons. It provides a day roster, a three-phase visual timer, per-student observation notes (Warm Up / Main Activity), optional speech-to-text, and export. There is no build step and no framework — it is a plain ES-module app served from static files.

## Development Setup

No build or install required:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

ES modules require a web server (they do not work over `file://`). `node --check` works on every `.js` file because `package.json` sets `"type": "module"`.

## Architecture

### Modules (`src/`)

- **`main.js`** — bootstrap and event wiring. Thin by design: it mounts the shell, subscribes to the store, and delegates DOM events via `data-action` attributes.
- **`store.js`** — single source of truth plus `localStorage` persistence and all domain actions (roster, notes, settings, timer configuration). Every `update()` emits to subscribers and schedules a debounced save. Saved data is untrusted and normalized on load.
- **`timer.js`** — phase math and a wall-clock timer controller. Time derives from `Date.now()` (not tick counting), so it stays accurate when the tab is backgrounded.
- **`speech.js`** — speech-to-text with two backends: local Whisper (`transformers.js` + `onnx-community/whisper-base.en`) and the browser's Web Speech API. Whisper requires 16 kHz mono `Float32Array` audio; the resampling helpers are exported for tests.
- **`export.js`** — Markdown/JSON assembly, clipboard copy, and file download.
- **`render.js`** — all DOM construction, split into region-scoped renderers (`renderTimer`, `renderRoster`, `renderNotes`, `renderSettings`) plus `rosterSignature`, the cheap key used to decide whether the roster needs rebuilding.
- **`fields.js`** — the single definition of the note fields (id, label, placeholder, gating setting) shared by the store, renderer, and controller.
- **`dom.js`** — `el()` element factory and inline SVG line icons.

### Key design rules

- **Region-scoped rendering.** A region is rebuilt only when what it displays changes. The notes textareas are rebuilt only when the active student or the visible field set changes — never on a keystroke or a timer tick — and the roster is rebuilt only when `rosterSignature` changes, which keeps focus and cursor position intact.
- **Single source of truth.** The store owns state; components never hold parallel copies. The timer's `elapsedMs` is committed only on pause/reset/finish, while `startedAt` + `tickAt` drive live rendering during a run.
- **Local-first.** No runtime CDN for the UI. The only external resource is transformers.js and the Whisper model, loaded lazily on first voice use and cached (transformers.js caches model weights itself).
- **Host-agnostic paths.** Every path is relative so the app works from a GitHub Pages subdirectory. `assets.test.js` fails the build on a root-absolute reference.
- **The `hidden` attribute must win.** `styles.css` declares `[hidden] { display: none !important }`. Without it, class rules that set `display` (such as `.modal { display: flex }`) outrank the user agent's `[hidden]` rule and dialogs stay visible on every load.

## State shape

```js
{
  students: [{ id, name, warmUp, mainActivity, closing, done, updatedAt }],
  activeStudentId: string | null,
  timer: {
    phases: [{ id, label, seconds }],
    running, elapsedMs, startedAt, tickAt
  },
  settings: { sttMode: "whisper" | "webspeech" | "off", showClosing: bool }
}
```

Timer phases default to Warm Up 10:00, Main Activity 40:00, Wrap-up 10:00.

## Styling

`assets/styles.css` uses a restrained monochrome palette with a single accent and functional state colors (done = green, recording/low-time = red/amber). Light/dark is chosen from `prefers-color-scheme` via a `data-theme` attribute set in `index.html`. Deliberately avoided: gradients, glassmorphism, glow effects, and decorative animation.

## Testing

Two layers, both dependency-free (`node:test` plus a raw DevTools-protocol client):

```bash
npm test              # unit + static integrity tests
npm run test:smoke    # end-to-end test in headless Chrome (skips if absent)
npm run verify        # both
```

**Unit tests (`tests/`).** `store.test.js` and `store-restore.test.js` cover roster/notes/settings actions and the normalization of untrusted saved data; `timer.test.js` uses the runner's fake clock; `export.test.js`, `fields.test.js`, and `speech.test.js` cover formatting and the pure audio helpers. `store-restore.test.js` re-imports the store with a cache-busting query so each case gets a fresh module instance — state is captured at import time.

**Integrity tests (`tests/assets.test.js`).** These read the shipped files and assert the invariants that otherwise only surface at runtime: every file referenced by `index.html` exists, every module is listed in the service-worker cache, no path is root-absolute, the manifest is valid, every `.js` file parses, and `styles.css` keeps its `[hidden]` override.

**Smoke test (`scripts/smoke.mjs`).** Serves the app, launches headless Chrome, connects over CDP, and drives the real UI: styling applied, the settings dialog closed on load, timer countdown, roster/notes/persistence, focus handling, mobile layout at 390×844, dark mode, and service-worker registration.

When adding a module, remember to add it to `sw.js` `ASSETS` — a test enforces this.

Manual checks that need real hardware: recording with Whisper on iOS Safari, and the first-run model download over a slow connection.
