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
import { formatClock, elapsedNow, phaseInfo } from "./timer.js";
import { sessionDateLabel } from "./export.js";
import { visibleNoteFields, hasNotes } from "./fields.js";

// Each phase gets its own colour so the timer reads as a sequence rather than a
// single countdown. Unknown phases fall back to the accent.
const PHASE_STYLES = {
  warmup: { "--phase-color": "var(--sky)", "--chip-ink": "var(--ink-on-bright)" },
  main: { "--phase-color": "var(--mint)", "--chip-ink": "var(--ink-on-bright)" },
  wrapup: { "--phase-color": "var(--pink)", "--chip-ink": "var(--ink-on-bright)" },
};

function phaseStyle(phase) {
  return PHASE_STYLES[phase?.id] || { "--phase-color": "var(--accent)", "--chip-ink": "var(--accent-ink)" };
}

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
      el("span", { class: "save-status", id: "save-status" },
        sprite("cd", { scale: 2 }), el("span", { class: "save-text" }, "Saved")),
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
  refs.clearButton = shell.querySelector('[data-action="clear"]');
  refs.toastRoot = shell.querySelector("#toast-root");
  refs.confetti = shell.querySelector("#confetti");
  refs.celebration = shell.querySelector("#celebration");

  refs.sessionDate.textContent = sessionDateLabel();
  return refs;
}

// --- timer -----------------------------------------------------------------

function ringSvg(fraction, phase) {
  const R = 52;
  const C = 2 * Math.PI * R;
  return svgEl("svg", { class: "ring", viewBox: "0 0 120 120", "aria-hidden": "true" },
    svgEl("circle", { class: "ring-track", cx: 60, cy: 60, r: R }),
    svgEl("circle", {
      class: "ring-fill",
      cx: 60, cy: 60, r: R,
      style: {
        strokeDasharray: C,
        strokeDashoffset: C * (1 - fraction),
        transform: "rotate(-90 60 60)",
      },
    })
  );
}

export function renderTimer(refs, state) {
  const timer = state.timer;
  const elapsed = elapsedNow(timer);
  const info = phaseInfo(timer, elapsed);
  const remainingMs = Math.max(0, info.total - info.totalElapsedMs);
  const fraction = info.total > 0 ? remainingMs / info.total : 0;
  const low = remainingMs > 0 && remainingMs < 5 * 60 * 1000;
  const style = phaseStyle(info.phase);

  const root = clear(refs.timer);

  refs.timerCard.classList.toggle("is-low", low);
  refs.timerCard.classList.toggle("is-running", timer.running);
  refs.timerCard.classList.toggle("is-finished", info.finished);

  root.appendChild(el("div", { class: "timer", style },
    el("div", { class: "timer-ring" },
      ringSvg(fraction, info.phase),
      el("div", { class: "timer-time" },
        el("div", { class: "timer-remaining" }, formatClock(remainingMs)),
        el("div", { class: "timer-phase-label" },
          low ? sprite("mushroom", { scale: 2, className: "timer-alert" }) : null,
          info.finished ? "Done" : info.phase.label,
        ),
      )
    ),

    el("div", { class: "timer-detail" },
      el("div", { class: "phase-chips" },
        timer.phases.map((p, i) =>
          el("span", {
            class: "phase-chip" +
              (i === info.index && !info.finished ? " is-active" : "") +
              (i < info.index || info.finished ? " is-past" : ""),
            style: phaseStyle(p),
          },
            el("span", { class: "phase-chip-name" }, p.label),
            el("span", { class: "phase-chip-time" }, formatClock(p.seconds * 1000)),
          )
        )
      ),
      el("div", { class: "progress-row" },
        sprite("heart", { scale: 2, className: "progress-heart" }),
        el("div", {
          class: "progress", role: "progressbar",
          "aria-valuemin": 0, "aria-valuemax": 100,
          "aria-valuenow": Math.round(info.totalFraction * 100),
          "aria-label": "Lesson progress",
        },
          el("div", { class: "progress-fill", style: { width: `${info.totalFraction * 100}%` } })
        )
      ),
      el("div", { class: "timer-controls" },
        el("button", {
          class: "btn btn-primary", "data-action": "start-pause", type: "button",
          disabled: info.finished,
        },
          sprite(timer.running ? "pause" : "play", { scale: 2, colors: { K: "#ffffff", Y: "#ffffff" } }),
          el("span", {}, timer.running ? "Pause" : "Start"),
        ),
        el("button", { class: "btn btn-ghost", "data-action": "reset", type: "button" },
          icon("reset", 16), el("span", {}, "Reset"),
        ),
      ),
    )
  ));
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

  for (const field of fields) {
    root.appendChild(el("div", { class: "note-field" },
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
    radioRow("sttMode", "whisper", "Whisper (local)", "Private and more accurate; downloads a model on first use.", settings.sttMode === "whisper"),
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
    el("label", { class: "check-row" },
      el("input", { type: "checkbox", "data-setting": "showClosing", checked: settings.showClosing }),
      el("span", {}, 'Show a "Closing" notes field'),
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
