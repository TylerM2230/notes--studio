// render.js
// Builds the DOM. Rendering is region-scoped so that the notes textareas are
// only rebuilt when the active student (or the field set) changes — never on a
// keystroke or a timer tick — which keeps focus and cursor position intact.
//
// The stickers in sprites.js carry meaning here rather than decorating: the
// cursor points at the active student, the heart marks notes, the star marks
// done, and the mushroom warns about low time.

import { el, clear, icon, svgEl } from "./dom.js";
import { sprite } from "./sprites.js";
import { formatClock, fractions as timerFractions } from "./timer.js";
import { sessionDateLabel } from "./export.js";
import { visibleNoteFields, hasNotes } from "./fields.js";
import { createTimeView, phaseColorVar, TIME_STYLES } from "./timeviews.js";

// Each phase gets its own colour so the timer reads as a sequence rather than a
// single countdown. Unknown phases fall back to the accent.
const PHASE_STYLES = {
  warmup: { color: phaseColorVar("warmup"), ink: "var(--ink-on-bright)" },
  main: { color: phaseColorVar("main"), ink: "var(--ink-on-bright)" },
  wrapup: { color: phaseColorVar("wrapup"), ink: "var(--ink-on-bright)" },
};

// --- shell -----------------------------------------------------------------

function scenery(...names) {
  return el(
    "div",
    { class: "scenery", "aria-hidden": "true" },
    names.map((name, i) => sprite(name, { scale: 3, className: `sticker sticker-${i}` }))
  );
}

export function mountShell(root) {
  const refs = {};

  const shell = el("div", { class: "app" },
    el("header", { class: "app-header" },
      el("div", { class: "app-brand" },
        el("span", { class: "app-mark" }, sprite("star", { scale: 2 })),
        el("div", {},
          el("h1", { class: "app-title" }, "Lesson Notes"),
          el("p", { class: "app-subtitle", id: "session-date" }),
        )
      ),
      el("nav", { class: "app-actions" },
        el("button", { class: "btn btn-ghost", "data-action": "settings", type: "button" },
          sprite("sliders", { scale: 2 }), el("span", {}, "Settings")),
        el("div", { class: "menu-wrap" },
          el("button", {
            class: "btn btn-primary", "data-action": "export", type: "button",
            "aria-haspopup": "menu", "aria-expanded": "false",
          }, sprite("folder", { scale: 2 }), el("span", {}, "Export")),
          el("div", { class: "menu", "data-menu": "export", role: "menu", hidden: true },
            el("button", { class: "menu-item", "data-action": "copy-md", type: "button", role: "menuitem" }, icon("copy", 16), "Copy Markdown"),
            el("button", { class: "menu-item", "data-action": "download-md", type: "button", role: "menuitem" }, sprite("folder", { scale: 1.5 }), "Download Markdown (.md)"),
            el("button", { class: "menu-item", "data-action": "download-json", type: "button", role: "menuitem" }, sprite("cd", { scale: 1.5 }), "Download backup (.json)"),
          )
        )
      )
    ),

    el("main", { class: "app-main" },
      el("section", { class: "card timer-card" },
        el("div", { id: "timer" })
      ),
      el("div", { class: "workspace" },
        el("section", { class: "card roster-card" },
          el("div", { class: "card-head" },
            el("h2", { class: "card-title" }, "Students"),
            el("span", { class: "count", id: "roster-count" }, "0"),
          ),
          el("div", { class: "roster-add" },
            // A textarea, not an input: `<input type="text">` strips newlines
            // from its value, so pasting a list would silently collapse into
            // one long name.
            el("textarea", {
              class: "input roster-input", id: "roster-input", rows: 1,
              placeholder: "Add a student, or paste a list", "aria-label": "Add students",
              autocomplete: "off", spellcheck: "false", enterkeyhint: "done",
            }),
            el("button", { class: "btn btn-accent", "data-action": "add", type: "button" },
              icon("plus", 16), el("span", {}, "Add"),
            ),
          ),
          el("div", { id: "roster-list" })
        ),
        el("section", { class: "card notes-card" },
          el("div", { class: "card-head" },
            el("h2", { class: "card-title" }, "Notes"),
            el("span", { class: "status-line", id: "stt-status" }),
          ),
          el("div", { id: "notes" })
        )
      )
    ),

    scenery("bush", "flower", "cloud"),

    el("footer", { class: "app-footer" },
      el("div", { class: "footer-status" },
        el("span", { class: "save-status", id: "save-status" },
          sprite("cd", { scale: 2 }), el("span", { class: "save-text" }, "Saved")),
        // The speech model downloads in the background, so its progress lives
        // here: present enough to answer "what is it doing?", quiet enough to
        // ignore, and absent until there is something to report.
        el("span", { class: "model-status", id: "model-status", hidden: true },
          sprite("cd", { scale: 2, className: "model-status-icon" }),
          el("span", { class: "model-status-label" }, "Speech model"),
          el("span", { class: "model-bar", "aria-hidden": "true" },
            el("span", { class: "model-bar-fill", id: "model-bar-fill" })),
          el("span", { class: "model-status-text", id: "model-status-text" }),
        )
      ),
      el("button", {
        class: "btn btn-danger-ghost", "data-action": "clear", type: "button", disabled: true,
      }, icon("trash", 16), el("span", {}, "Clear session"))
    ),

    el("div", { id: "toast-root", class: "toast-root", role: "status", "aria-live": "polite" }),
    el("div", { id: "confetti", class: "confetti", "aria-hidden": "true" }),
    el("div", { id: "celebration", class: "celebration", role: "status", hidden: true }),

    el("div", { id: "settings-modal", class: "modal", hidden: true },
      el("div", { class: "modal-backdrop", "data-action": "close-settings" }),
      el("div", {
        class: "modal-panel", role: "dialog", "aria-modal": "true",
        "aria-labelledby": "settings-title", tabindex: "-1",
      },
        el("div", { class: "modal-head" },
          el("h2", { id: "settings-title" }, sprite("sliders", { scale: 2 }), "Settings"),
          el("button", { class: "btn btn-ghost icon-btn", "data-action": "close-settings", type: "button", "aria-label": "Close settings" }, icon("x", 18)),
        ),
        el("div", { id: "settings-body" })
      )
    )
  );

  root.appendChild(shell);

  refs.root = shell;
  refs.sessionDate = shell.querySelector("#session-date");
  refs.rosterCount = shell.querySelector("#roster-count");
  refs.sttStatus = shell.querySelector("#stt-status");
  refs.saveStatus = shell.querySelector("#save-status");
  refs.timer = shell.querySelector("#timer");
  refs.timerCard = shell.querySelector(".timer-card");
  refs.rosterList = shell.querySelector("#roster-list");
  refs.rosterInput = shell.querySelector("#roster-input");
  refs.notes = shell.querySelector("#notes");
  refs.settingsModal = shell.querySelector("#settings-modal");
  refs.settingsPanel = shell.querySelector(".modal-panel");
  refs.settingsBody = shell.querySelector("#settings-body");
  refs.settingsButton = shell.querySelector('[data-action="settings"]');
  refs.exportButton = shell.querySelector('[data-action="export"]');
  refs.exportMenu = shell.querySelector('[data-menu="export"]');
  refs.modelStatus = shell.querySelector("#model-status");
  refs.modelBarFill = shell.querySelector("#model-bar-fill");
  refs.modelStatusText = shell.querySelector("#model-status-text");
  refs.clearButton = shell.querySelector('[data-action="clear"]');
  refs.toastRoot = shell.querySelector("#toast-root");
  refs.confetti = shell.querySelector("#confetti");
  refs.celebration = shell.querySelector("#celebration");

  refs.sessionDate.textContent = sessionDateLabel();
  return refs;
}

// --- timer -----------------------------------------------------------------

// The timer is built once and then painted. Rebuilding it four times a second
// (once per store tick) would throw away the DOM nodes the interpolation loop
// is animating, so `renderTimer` only rebuilds when the phase shape changes
// and `paintTimer` writes just the properties that move.

const LOW_TIME_MS = 5 * 60 * 1000;

let timerView = null;

function timerShapeKey(timer, timeStyle) {
  const phases = timer.phases.map((p) => `${p.id}:${p.label}:${p.seconds}`).join("|");
  return `${timeStyle}\u0000${phases}`;
}

function phaseColors(phase) {
  const style = PHASE_STYLES[phase?.id];
  return style
    ? { color: style.color, ink: style.ink }
    : { color: "var(--accent)", ink: "var(--accent-ink)" };
}

function buildTimerView(refs, state) {
  const phases = state.timer.phases;
  const root = clear(refs.timer);

  // The gauge is swapped wholesale when the style changes: the three views
  // share a slot and a paint contract, not a DOM shape.
  const gauge = createTimeView(state.settings.timeStyle, phases);

  const remaining = el("div", { class: "timer-remaining" });
  const alert = el("span", { class: "timer-alert" });
  const phaseText = el("span", { class: "timer-phase-text" });
  const progressFill = el("div", { class: "progress-fill" });
  const progressBar = el("div", {
    class: "progress", role: "progressbar",
    "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0,
    "aria-label": "Lesson progress",
  }, progressFill);

  const startIcon = el("span", { class: "btn-icon" });
  const startLabel = el("span", {});
  const startButton = el("button", {
    class: "btn btn-primary", "data-action": "start-pause", type: "button",
  }, startIcon, startLabel);

  const chips = phases.map((phase) => {
    const colors = phaseColors(phase);
    return el("span", {
      class: "phase-chip",
      style: { "--phase-color": colors.color, "--chip-ink": colors.ink },
    },
      el("span", { class: "phase-chip-name" }, phase.label),
      el("span", { class: "phase-chip-time" }, formatClock(phase.seconds * 1000)),
    );
  });

  const timer = el("div", { class: "timer" },
    el("div", { class: `timer-gauge is-${gauge.layout}` },
      gauge.element,
      el("div", { class: "timer-time" },
        remaining,
        el("div", { class: "timer-phase-label" }, alert, phaseText),
      )
    ),
    el("div", { class: "timer-detail" },
      el("div", { class: "phase-chips" }, chips),
      el("div", { class: "progress-row" },
        sprite("heart", { scale: 2, className: "progress-heart" }),
        progressBar
      ),
      el("div", { class: "timer-controls" },
        startButton,
        el("button", { class: "btn btn-ghost", "data-action": "reset", type: "button" },
          icon("reset", 16), el("span", {}, "Reset"),
        ),
      ),
    )
  );

  root.appendChild(timer);

  timerView = {
    key: timerShapeKey(state.timer, state.settings.timeStyle),
    root: timer,
    gauge,
    remaining,
    alert,
    phaseText,
    progressFill,
    progressBar,
    chips,
    startButton,
    startIcon,
    startLabel,
    phaseId: null,
    running: null,
    finished: null,
    low: null,
  };
  return timerView;
}

// `fractions` lets the caller substitute interpolated values for the ring and
// the progress bar. Everything else — most importantly the clock text — is
// always painted from the true value, so the readout never lies to look smooth.
export function paintTimer(refs, state, fractions) {
  const view = timerView;
  if (!view) return;

  const timer = state.timer;
  const { info, remainingMs, ring: trueRing, progress: trueProgress } = timerFractions(timer);
  const low = remainingMs > 0 && remainingMs < LOW_TIME_MS;
  const colors = phaseColors(info.phase);

  // Urgency ramps 0 → 1 across the final five minutes. It needs no
  // interpolation of its own: it is derived from the clock, so it is already
  // continuous. CSS turns it into a pulse that quickens as time runs out.
  const urgency = low ? Math.min(1, Math.max(0, 1 - remainingMs / LOW_TIME_MS)) : 0;
  // Set on the card, not on the gauge: custom properties inherit downwards, and
  // the wobble that consumes this lives on an ancestor.
  refs.timerCard.style.setProperty("--urgency", urgency.toFixed(3));

  view.gauge.paint({
    elapsedFraction: fractions?.progress ?? trueProgress,
    remainingFraction: fractions?.ring ?? trueRing,
    running: timer.running,
    low,
    urgency,
  });
  view.remaining.textContent = formatClock(remainingMs);
  view.progressFill.style.width = `${(fractions?.progress ?? trueProgress) * 100}%`;
  view.progressBar.setAttribute("aria-valuenow", String(Math.round(trueProgress * 100)));

  if (view.phaseId !== info.phase.id) {
    view.phaseId = info.phase.id;
    view.root.style.setProperty("--phase-color", colors.color);
    view.phaseText.textContent = info.finished ? "Done" : info.phase.label;
    // The fill colour rides the same custom property, so let CSS transition it
    // across the phase boundary rather than snapping.
    view.progressFill.style.setProperty("--phase-color", colors.color);
  }

  if (view.low !== low) {
    view.low = low;
    clear(view.alert);
    if (low) view.alert.appendChild(sprite("mushroom", { scale: 2 }));
  }

  if (view.running !== timer.running) {
    view.running = timer.running;
    clear(view.startIcon).appendChild(
      sprite(timer.running ? "pause" : "play", {
        scale: 2,
        colors: { K: "#ffffff", Y: "#ffffff" },
      })
    );
    view.startLabel.textContent = timer.running ? "Pause" : "Start";
  }

  view.startButton.disabled = info.finished;

  view.chips.forEach((chip, i) => {
    chip.classList.toggle("is-active", i === info.index && !info.finished);
    chip.classList.toggle("is-past", i < info.index || info.finished);
  });

  refs.timerCard.classList.toggle("is-low", low);
  refs.timerCard.classList.toggle("is-running", timer.running);
  refs.timerCard.classList.toggle("is-finished", info.finished);
}

export function renderTimer(refs, state, fractions) {
  if (!timerView || timerView.key !== timerShapeKey(state.timer, state.settings.timeStyle)) {
    buildTimerView(refs, state);
  }
  paintTimer(refs, state, fractions);
}

// --- roster ----------------------------------------------------------------

function rosterEmpty() {
  return el("div", { class: "empty" },
    sprite("rabbit", { scale: 3 }),
    el("p", {}, "No students yet."),
    el("p", { class: "hint" }, "Add one name, or paste a whole list — one per line."),
  );
}

export function renderRoster(refs, state) {
  const list = clear(refs.rosterList);
  refs.rosterCount.textContent = String(state.students.length);
  // Nothing to clear is not an action worth offering.
  refs.clearButton.disabled = state.students.length === 0;

  if (state.students.length === 0) {
    list.appendChild(rosterEmpty());
    return;
  }

  const ul = el("ul", { class: "roster-list" });
  for (const s of state.students) {
    const isActive = s.id === state.activeStudentId;

    list.appendChild(el("li", {
      class: "roster-item" + (isActive ? " is-active" : "") + (s.done ? " is-done" : ""),
    },
      isActive ? sprite("cursorArrow", { scale: 2, className: "roster-pointer" }) : null,

      el("button", {
        class: "roster-done", "data-action": "done", "data-id": s.id, type: "button",
        title: s.done ? "Mark as not done" : "Mark as done",
        "aria-label": s.done ? `Mark ${s.name} as not done` : `Mark ${s.name} as done`,
        "aria-pressed": String(s.done),
      }, sprite("star", { scale: 2 })),

      el("button", {
        class: "roster-name", "data-action": "select", "data-id": s.id, type: "button",
        title: `Open notes for ${s.name}`,
      },
        el("span", { class: "roster-name-text" }, s.name),
        hasNotes(s) ? sprite("heart", { scale: 2, className: "roster-flag" }) : null,
      ),

      el("button", {
        class: "roster-remove", "data-action": "remove", "data-id": s.id, type: "button",
        title: `Remove ${s.name}`, "aria-label": `Remove ${s.name}`,
      }, icon("x", 14)),
    ));
  }
  list.appendChild(ul);
}

// The roster list is rebuilt only when what it *displays* changes. Without
// this, every keystroke in a notes textarea would rebuild the list, because
// each note edit produces a new `students` array.
export function rosterSignature(state) {
  return state.students
    .map((s) => `${s.id}\u0000${s.done ? 1 : 0}${hasNotes(s) ? 1 : 0}\u0000${s.name}`)
    .join("\u0001") + `\u0002${state.activeStudentId ?? ""}`;
}

// --- notes -----------------------------------------------------------------

export function renderNotes(refs, state) {
  const root = clear(refs.notes);
  const student = state.students.find((s) => s.id === state.activeStudentId);

  if (!student) {
    root.appendChild(el("div", { class: "empty" },
      sprite("flower", { scale: 3 }),
      el("p", {}, "Select a student to take notes."),
      el("p", { class: "hint" }, "Students appear here after you add them."),
    ));
    return;
  }

  root.appendChild(el("div", { class: "notes-head" },
    el("h3", { class: "notes-student" },
      sprite(student.done ? "star" : "cursorArrow", { scale: 2 }),
      student.name,
    ),
    el("button", {
      class: "btn btn-ghost icon-btn", "data-action": "clear-notes", type: "button",
      title: "Clear this student's notes", "aria-label": `Clear ${student.name}'s notes`,
    }, icon("trash", 16)),
  ));

  const fields = visibleNoteFields(state.settings);

  // Wrapped so the fields can become a grid on a wide screen: side by side,
  // Warm Up and Main Activity are both visible without scrolling, and neither
  // turns into a 140-character line.
  const fieldList = el("div", { class: "note-fields" });

  for (const field of fields) {
    fieldList.appendChild(el("div", { class: "note-field" },
      el("div", { class: "note-field-head" },
        el("label", { class: "note-label", for: `note-${field.id}` }, field.label),
        el("button", {
          class: "btn btn-mic", "data-action": "mic", "data-field": field.id, type: "button",
          title: `Record ${field.label}`, "aria-label": `Record ${field.label}`,
        },
          sprite("mic", { scale: 2, colors: { L: null, K: "currentColor" } }),
          el("span", { class: "mic-label" }, "Record"),
        ),
      ),
      el("textarea", {
        class: "textarea", id: `note-${field.id}`, "data-field": field.id,
        placeholder: field.placeholder, rows: 5, value: student[field.id] ?? "",
        spellcheck: "true", autocomplete: "off",
      }),
    ));
  }

  root.appendChild(fieldList);
}

// --- settings --------------------------------------------------------------

function radioRow(name, value, label, description, checked) {
  return el("label", { class: "radio-row" },
    el("input", { type: "radio", name, value, checked, "data-setting": name }),
    el("span", { class: "radio-text" },
      el("span", { class: "radio-label" }, label),
      description ? el("span", { class: "radio-desc" }, description) : null,
    ),
  );
}

export function renderSettings(refs, state) {
  const body = clear(refs.settingsBody);
  const { settings, timer } = state;

  body.appendChild(el("div", { class: "settings-group" },
    el("h3", { class: "settings-group-title" }, sprite("mic", { scale: 2, colors: { L: null, K: "currentColor" } }), "Voice input"),
    radioRow("sttMode", "whisper", "Whisper (local)", "Private and more accurate. Runs entirely on this device.", settings.sttMode === "whisper"),
    el("p", { class: "model-detail", id: "model-detail" }),
    radioRow("sttMode", "webspeech", "Browser (online)", "No download, but audio is processed by a third-party service.", settings.sttMode === "webspeech"),
    radioRow("sttMode", "off", "Off", "Disable voice input entirely.", settings.sttMode === "off"),
  ));

  body.appendChild(el("div", { class: "settings-group" },
    el("h3", { class: "settings-group-title" }, sprite("heart", { scale: 2 }), "Lesson timer"),
    el("div", { class: "phase-inputs" },
      timer.phases.map((p) =>
        el("label", { class: "phase-input" },
          el("span", { class: "phase-input-name" }, p.label),
          el("span", { class: "phase-input-row" },
            el("input", {
              type: "number", min: 0, max: 180, value: Math.round(p.seconds / 60),
              "data-setting": "phase", "data-phase-id": p.id,
              "aria-label": `${p.label} minutes`,
            }),
            el("span", { class: "phase-input-unit" }, "min"),
          ),
        )
      )
    ),
  ));

  body.appendChild(el("div", { class: "settings-group" },
    el("h3", { class: "settings-group-title" }, sprite("star", { scale: 1.5 }), "Time display"),
    TIME_STYLES.map((style) =>
      radioRow("timeStyle", style.id, style.label, style.hint, settings.timeStyle === style.id)
    ),
  ));

  body.appendChild(el("div", { class: "settings-group" },
    el("label", { class: "check-row" },
      el("input", { type: "checkbox", "data-setting": "showClosing", checked: settings.showClosing }),
      el("span", {}, 'Show a "Closing" notes field'),
    ),
    el("label", { class: "check-row" },
      el("input", { type: "checkbox", "data-setting": "haptics", checked: settings.haptics }),
      el("span", {}, "Vibrate at phase changes (where supported)"),
    ),
  ));
}

// --- celebration -----------------------------------------------------------

const CONFETTI_KINDS = ["heart", "star", "cloud", "mushroom", "flower"];
let celebrationTimer = null;
let confettiTimer = null;

// Fires when the lesson timer reaches zero: a shower of stickers plus a banner.
// Repeated calls restart the animation rather than stacking it.
export function celebrate(refs) {
  clearTimeout(celebrationTimer);
  clearTimeout(confettiTimer);

  const layer = clear(refs.confetti);
  const pieces = 28;
  for (let i = 0; i < pieces; i++) {
    const name = CONFETTI_KINDS[i % CONFETTI_KINDS.length];
    layer.appendChild(el("span", {
      class: "confetti-piece",
      style: {
        left: `${((i * 37) % 94) + 1}%`,
        animationDuration: `${2400 + ((i * 13) % 7) * 320}ms`,
        animationDelay: `${(i % 11) * 130}ms`,
      },
    }, sprite(name, { scale: i % 3 === 0 ? 3 : 2 })));
  }

  const banner = clear(refs.celebration);
  banner.appendChild(el("div", { style: { display: "flex", gap: "10px" } },
    sprite("star", { scale: 2.4 }),
    sprite("heart", { scale: 2.4 }),
    sprite("star", { scale: 2.4 }),
  ));
  banner.appendChild(el("p", { class: "celebration-title" }, "Lesson complete!"));
  banner.appendChild(el("p", { class: "celebration-sub" }, "Nice work — export your notes whenever you're ready."));
  refs.celebration.hidden = false;

  confettiTimer = setTimeout(() => clear(refs.confetti), 5200);
  celebrationTimer = setTimeout(() => {
    refs.celebration.hidden = true;
    clear(refs.celebration);
  }, 4600);
}

export function clearCelebration(refs) {
  clearTimeout(celebrationTimer);
  clearTimeout(confettiTimer);
  clear(refs.confetti);
  clear(refs.celebration);
  refs.celebration.hidden = true;
}

// --- model download status -------------------------------------------------

const MODEL_COPY = {
  idle: { text: "", detail: "Not downloaded yet. It starts automatically." },
  loading: { text: "", detail: "" },
  ready: { text: "Ready", detail: "On this device. Works offline." },
  error: { text: "Unavailable", detail: "Could not download. It will retry when you record." },
};

// Deliberately quiet: a background download should be legible in a glance and
// never demand attention. Progress is a percentage and a segmented bar; the
// finish state is announced once and then withdrawn.
export function renderModelStatus(refs, model) {
  const copy = MODEL_COPY[model.status] || MODEL_COPY.idle;
  const percent = Math.round(model.fraction * 100);

  refs.modelStatus.hidden = model.status === "idle";
  refs.modelStatus.classList.toggle("is-loading", model.status === "loading");
  refs.modelStatus.classList.toggle("is-ready", model.status === "ready");
  refs.modelStatus.classList.toggle("is-error", model.status === "error");

  if (model.status === "loading") {
    refs.modelStatusText.textContent = `${percent}%`;
    refs.modelBarFill.style.width = `${percent}%`;
    refs.modelStatus.setAttribute("role", "progressbar");
    refs.modelStatus.setAttribute("aria-valuemin", "0");
    refs.modelStatus.setAttribute("aria-valuemax", "100");
    refs.modelStatus.setAttribute("aria-valuenow", String(percent));
    refs.modelStatus.setAttribute(
      "aria-label",
      `Downloading the speech model, ${percent} percent`
    );
  } else {
    refs.modelStatusText.textContent = copy.text;
    refs.modelStatus.removeAttribute("role");
    refs.modelStatus.removeAttribute("aria-valuenow");
    refs.modelStatus.setAttribute("aria-label", `Speech model: ${copy.text}`);
  }

  // Queried rather than cached: the settings body is rebuilt on every open.
  const detail = refs.settingsBody?.querySelector("#model-detail");
  if (detail) {
    detail.textContent =
      model.status === "loading" ? `Downloading… ${percent}%` : copy.detail;
    detail.classList.toggle("is-loading", model.status === "loading");
  }
}

// --- toast -----------------------------------------------------------------

const TOAST_SPRITES = { success: "star", error: "mushroom", info: "cd" };

export function toast(message, kind = "info") {
  const root = document.querySelector("#toast-root");
  if (!root) return;
  const node = el("div", { class: `toast toast-${kind}`, role: "status" },
    sprite(TOAST_SPRITES[kind] || "cd", { scale: 2 }),
    el("span", {}, message),
  );
  root.appendChild(node);
  setTimeout(() => {
    node.classList.add("is-out");
    setTimeout(() => node.remove(), 250);
  }, 2600);
}
