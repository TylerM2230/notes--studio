# Lesson Notes

A focused, local-first assistant for instructors teaching **1-hour coding lessons**. Load your students for the day, keep the lesson on track with a visual timer, and capture per-student observation notes (Warm Up and Main Activity) by typing or by voice — then export everything at the end.

Everything runs in the browser on your device. No account, no server, no build step.

## Features

- **Students for the day** — add names one at a time, or paste a whole class list (one per line, or comma/semicolon separated).
- **Visual timer** — a 60-minute countdown split into Warm Up / Main Activity / Wrap-up phases, with a low-time warning. Pick how time is shown in Settings: a **progress ring**, a **minute meter** (one block per minute, coloured by phase), or an **hourglass**. Phase durations are configurable.
- **Focused notes** — two clearly separated areas per student: **Warm Up** and **Main Activity** (plus an optional **Closing** field you can enable in Settings).
- **Speech-to-text** — transcribe into any notes field:
  - **Whisper (local)** — recommended. Runs fully on-device with punctuation; the model (~75 MB) downloads once, in the background, and is then cached. Its progress shows quietly in the footer while it runs, and in Settings afterwards.
  - **Browser (online)** — zero download, but audio is processed by a third-party speech service and is less accurate.
- **Export** — copy Markdown, or download `.md` / `.json` backups.
- **Local-first & offline** — a service worker caches the app shell so it works offline after the first visit; installable via "Add to Home Screen".
- **Mobile** — responsive layout with 44px touch targets, safe on a phone at the desk.
- **Desktop** — the shell widens with the screen up to 1760px. On a large display the timer splits into clock / phases / controls, and Warm Up and Main Activity sit side by side so both are visible without scrolling.
- **Feels alive** — a pixel-sticker interface with press-and-release buttons, a colour-coded phase timer, a heart health-bar for progress, and confetti when the lesson is up. The timer ring and progress bar are interpolated per animation frame, so they glide instead of ticking.

## Getting started

The app uses ES modules, so it needs a local web server (not `file://`).

```bash
# From the project root:
python3 -m http.server 8000
# or, if you have Node:
npx serve .
```

Then open <http://localhost:8000>.

There is no build step and nothing to install. The only external resource is the transformers.js module and the Whisper model, loaded lazily when you first use voice input.

> **Microphone access requires a secure context.** `localhost` counts as secure; a plain `http://` address on your LAN does not. To test voice on a phone, deploy to GitHub Pages (HTTPS) or use a local HTTPS tunnel.

## Using it during a lesson

1. Paste your class list into the **Students** box and press **Add** (or `Enter`).
2. Tap a student to open their notes.
3. Start the timer. The active phase is highlighted, and the low-time warning appears in the last five minutes.
4. Type or use **Record** to capture Warm Up and Main Activity notes for each student.
5. Mark students **done** with the circle to the left of their name.
6. **Export** at the end to copy Markdown or download a backup.

## Data & privacy

All data lives in your browser's `localStorage`. Nothing is sent to a server. Student notes, the roster, and settings are saved automatically and survive a reload. Voice audio is processed locally when using Whisper; only the "Browser (online)" voice option sends audio to a vendor.

Export a `.json` backup if you need to move a session to another device — there is no sync.

## Deployment

The app is plain static files, so any static host works. This repository ships a GitHub Actions workflow that publishes to **GitHub Pages**.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**. After that, every push to `main` runs the tests and deploys to:

```
https://<user>.github.io/notes-studio/
```

Every path in the app is relative, so it works from a subdirectory without configuration (there is a test asserting this).

### Any other static host

Upload these files and directories, preserving the layout:

```
index.html  manifest.webmanifest  sw.js  assets/  src/
```

The `.github/`, `tests/`, and `scripts/` directories are development-only and do not need to be served.

## File structure

```
├── index.html            # entry point
├── manifest.webmanifest  # PWA manifest
├── sw.js                 # service worker (offline app shell)
├── assets/
│   ├── styles.css        # styling (light/dark via prefers-color-scheme)
│   └── icon.svg
├── src/
│   ├── main.js           # bootstrap + event wiring
│   ├── store.js          # state, persistence, domain actions
│   ├── timer.js          # phase math + timer controller
│   ├── speech.js         # Whisper + Web Speech backends
│   ├── export.js         # Markdown/JSON export + clipboard
│   ├── render.js         # DOM construction (region-scoped)
│   ├── fields.js         # the shared note-field definition
│   ├── sprites.js        # pixel-art stickers, defined as character grids
│   ├── smooth.js         # frame-driven interpolation for the timer
│   ├── timeviews.js      # the three time gauges
│   └── dom.js            # small DOM + SVG-icon helpers
├── tests/                # unit + integrity tests (node:test)
└── scripts/smoke.mjs     # end-to-end browser smoke test
```

## Development

```bash
npm test          # unit + integrity tests (no dependencies, no install)
npm run test:smoke  # end-to-end test in headless Chrome
npm run verify    # both
```

`npm test` uses Node's built-in test runner and covers the store, timer math, export formatting, the audio helpers, and the static integrity of the shipped files (every referenced asset exists, every module is in the service-worker cache list, no root-absolute paths).

`npm run test:smoke` serves the app and drives it in headless Chrome: it checks the settings dialog is closed on load, that the stylesheet applies, the timer runs, notes persist, the mobile layout does not overflow, and dark mode follows the OS. It skips with a message if Chrome is not installed; add `--require` to fail instead. Point it at a specific browser with `CHROME=/path/to/chrome`.

### Manual checks

Desktop Chrome and mobile Safari/Chrome are the primary targets. The paths that only a real device can confirm:

- Recording with Whisper on iOS Safari (MediaRecorder output format differs).
- The first-run model download over a slow connection.
