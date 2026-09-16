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
- **`timer.js`** — phase math and a wall-clock timer controller. Time derives from `Date.now()` (not tick counting), so it stays accurate when the tab is backgrounded. `fractions()` derives the ring and progress values together so they can never disagree.
- **`speech.js`** — speech-to-text with two backends: local Whisper (`transformers.js` + `onnx-community/whisper-base.en`) and the browser's Web Speech API. Whisper requires 16 kHz mono `Float32Array` audio; the resampling helpers are exported for tests. The ~75 MB model download is started at boot and its progress is observable through `onModelState`.
- **`export.js`** — Markdown/JSON assembly, clipboard copy, and file download.
- **`render.js`** — all DOM construction, split into region-scoped renderers (`renderTimer`, `renderRoster`, `renderNotes`, `renderSettings`) plus `rosterSignature`, the cheap key used to decide whether the roster needs rebuilding.
- **`fields.js`** — the single definition of the note fields (id, label, placeholder, gating setting) shared by the store, renderer, and controller.
- **`sprites.js`** — the pixel stickers, defined as character grids and rendered to crisp SVG rects. The app's whole visual language lives here.
- **`smooth.js`** — a frame-driven interpolation (LERP) loop. CSS transitions animate between two states; this follows a target that keeps moving.
- **`timeviews.js`** — the three time gauges (ring, minute meter, hourglass). Each takes the same two fractions and declares whether the clock sits inside it (`overlay`) or under it (`stacked`).
- **`dom.js`** — `el()` element factory and inline SVG line icons.

### Key design rules

- **Region-scoped rendering.** A region is rebuilt only when what it displays changes. The timer is the clearest case: `renderTimer` builds the skeleton only when the phase shape changes, and `paintTimer` writes just the properties that move. Rebuilding it on every store tick would throw away the DOM nodes the interpolation loop is animating. The notes textareas are rebuilt only when the active student or the visible field set changes — never on a keystroke or a timer tick — and the roster is rebuilt only when `rosterSignature` changes, which keeps focus and cursor position intact.
- **Single source of truth.** The store owns state; components never hold parallel copies. The timer's `elapsedMs` is committed only on pause/reset/finish, while `startedAt` + `tickAt` drive live rendering during a run.
- **Local-first.** No runtime CDN for the UI. The only external resource is transformers.js and the Whisper model, loaded lazily on first voice use and cached (transformers.js caches model weights itself).
- **Width is spent on more content, not longer lines.** Above 1160px the shell grows fluidly to a 1760px cap. The extra room goes to wider roster names, a three-part timer (clock, phases, controls), and note fields that sit side by side on a wide screen. A textarea as wide as the monitor is worse to read, not better — the smoke test asserts a note field stays between 380px and 900px.
- **Host-agnostic paths.** Every path is relative so the app works from a GitHub Pages subdirectory. `assets.test.js` fails the build on a root-absolute reference.
- **Interpolate the value, punch the event.** Time passing is both continuous and counted, and the gauges treat it as both: the fill level glides on the LERP loop, and the moment a minute is consumed gets a CSS animation (`punch()`), never an eased transition. A minute is an event, not a value.
- **Interpolate continuously-changing values; snap discrete ones.** `smooth.js` drives the timer ring and progress bar per animation frame, so they follow a clock that never stops moving. Buttons, hover states, and menus are deliberately excluded — easing a state change makes the interface feel soft rather than mechanical. The clock *text* is also never interpolated: it is always painted from the true value, so the readout cannot lie to look smooth.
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
  settings: {
    sttMode: "whisper" | "webspeech" | "off",
    showClosing: bool,
    timeStyle: "ring" | "blocks" | "hourglass",
    haptics: bool           // default true, opt-out
  }
}
```

Timer phases default to Warm Up 10:00, Main Activity 40:00, Wrap-up 10:00. Each phase owns a colour (`--phase-color`) so the countdown reads as a sequence.

## Styling

The visual language is a **sticker sheet**: chunky 1-bit outlines, flat bright fills, and hard offset shadows with no blur anywhere. Depth comes from offsetting a solid shadow (`--shadow-pop`), not from a blurred one.

- Layout breakpoints are `max-width: 820px` (one column), `min-width: 1100px` (timer controls move beside the clock) and `min-width: 1400px` (shell widens, note fields become a grid). The note-field grid uses `auto-fit`, so it collapses to one column on its own rather than needing its own breakpoint.
- `styles.css` holds the tokens. Light/dark is chosen from `prefers-color-scheme` via `data-theme` on `<html>`, set inline in `index.html` so the first paint is already themed.
- **Stickers are functional, not decoration.** The cursor points at the active student, the heart marks notes and leads the progress bar, the star marks done, the mushroom warns about low time, the folder is export, the sliders are settings, the CD is the save indicator. See `sprites.js`.
- **Sprites are only drawn at whole-number scales.** A 1-pixel outline at 1:1 is just a thin antialiased line; at 2:1 it reads as pixel art. Grids are kept small and chunky so scale 2 lands on a sensible icon size.
- Bright fills (yellow buttons, phase chips) use `--ink-on-bright`, which stays dark in both themes. Using `--ink` there would put near-white text on a yellow button in dark mode.
- Motion is short and snappy (70-200ms, linear) so the UI feels mechanical rather than floaty. Ambient animation is limited to a few bobbing stickers, one twinkling mark, and the heartbeat on notes/done marks. Everything is disabled under `prefers-reduced-motion`, which also drops the hover/press transforms.
- Custom pixel cursors are built from the same sprites via `spriteDataUri()`.

Celebration (confetti + banner) fires when the timer reaches zero, and is cleared on reset. Phase-change toasts are gated on `timer.running`: rewinding with Reset is not a phase change worth announcing.

## Time display

Three gauges, chosen in Settings and stored as `settings.timeStyle`:

- **ring** — an arc that drains from twelve o'clock, with a pixel head marker on the edge of what is left. Calm and precise.
- **blocks** — one block per minute, coloured by phase, draining to empty sockets. The lit area is the signal, so it can be judged without reading any individual block. The block being consumed fills from the bottom, giving sub-minute resolution.
- **hourglass** — stepped cones with sand draining between them and grains falling while running. Evocative; the least exact of the three.

All three read `--phase-color`, so a phase looks the same in the gauge as in the chips.

**Tick feedback.** `createTicker()` fires once per consumed minute. The meter punches the block that was just spent; the ring briefly thickens its stroke; the hourglass nudges. This is the tactile beat of the lesson, and it is deliberately *not* interpolated.

**Urgency.** `--urgency` ramps 0 → 1 across the final five minutes, set on the timer card so descendants inherit it. CSS turns it into a pulse that quickens — `calc(1.5s - var(--urgency) * 1.1s)`. It needs no interpolation of its own: it derives from the clock, so it is already continuous.

**Haptics.** `settings.haptics` (default on, opt-out) vibrates on a phase change, the five-minute warning, and completion. Silently a no-op where the Vibration API is missing, which includes iOS Safari.

Two SVG traps are worth remembering here, both of which cost a debugging round: SVG's three-argument `rotate(a cx cy)` is **not** valid CSS, so it must be set as an attribute; and a CSS `transform` on an element that already carries a `transform` attribute will override it.

## Background model download

`speech.prewarm()` starts the Whisper download at boot when the mode is `whisper`. It is speculative work: failures are silent, and the error surfaces only when the user actually asks for a transcription.

- `prewarmIsAllowed()` skips the download when the Network Information API reports `saveData`. Browsers without that API get the download.
- Progress is aggregated across files via `aggregateProgress()` / `mergeProgress()`. Per-file counters are clamped to the largest value seen, because the loader discovers files as it goes and a smaller total would drag the bar backwards.
- `onModelState()` feeds two places: a footer chip (the activity report) and a line under the Whisper option in Settings (the durable answer). The chip confirms a finished download for five seconds, then withdraws — a permanent badge would be the noise the design is trying to avoid.

## Testing

Two layers, both dependency-free (`node:test` plus a raw DevTools-protocol client):

```bash
npm test              # unit + static integrity tests
npm run test:smoke    # end-to-end test in headless Chrome (skips if absent)
npm run verify        # both
```

**Unit tests (`tests/`).** `store.test.js` and `store-restore.test.js` cover roster/notes/settings actions and the normalization of untrusted saved data; `timer.test.js` uses the runner's fake clock; `export.test.js`, `fields.test.js`, and `speech.test.js` cover formatting and the pure audio helpers. `store-restore.test.js` re-imports the store with a cache-busting query so each case gets a fresh module instance — state is captured at import time.

**Smoothing tests (`tests/smooth.test.js`).** The LERP loop runs against a hand-cranked frame scheduler, so easing is deterministic: monotonic approach, identical distance covered at 30Hz and 60Hz, clamping after a long gap, and no easing at all under reduced motion.

**Sprite tests (`tests/sprites.test.js`).** The pixel grids are hand-authored, so these assert every row of every grid is the same width, uses only defined palette characters, and actually draws something.

**Integrity tests (`tests/assets.test.js`).** These read the shipped files and assert the invariants that otherwise only surface at runtime: every file referenced by `index.html` exists, every module is listed in the service-worker cache, no path is root-absolute, the manifest is valid, every `.js` file parses, and `styles.css` keeps its `[hidden]` override.

**Smoke test (`scripts/smoke.mjs`).** Serves the app, launches headless Chrome, connects over CDP, and drives the real UI: styling applied, stickers in the SVG namespace, custom cursors, animations running, the settings dialog closed on load, timer countdown, roster/notes/persistence, focus handling, each time gauge and its tick feedback, the low-time ramp, wide-desktop layout, mobile layout at 390×844, dark mode, the completion celebration, toasts, and service-worker registration.

Assertions about colour are deliberately palette-agnostic (luminance and difference between themes) so a re-skin does not break them.

The smoke run blocks the model CDN, both to avoid pulling 75 MB and because a blocked download is the case most worth asserting: the app must stay usable and report the failure quietly.

When adding a module, remember to add it to `sw.js` `ASSETS` — a test enforces this.

Manual checks that need real hardware: recording with Whisper on iOS Safari, and the first-run model download over a slow connection.
