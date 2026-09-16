// main.js
// Application bootstrap and event wiring. This file is intentionally thin:
// state lives in store.js, timer logic in timer.js, speech in speech.js,
// export in export.js, and all DOM construction in render.js.

import * as store from "./store.js";
import { startTimer, pauseTimer, resetTimer, setPhaseMinutes, stopTicking, elapsedNow, phaseInfo } from "./timer.js";
import {
  createSpeechController, onModelState, getModelState, prewarmIsAllowed,
} from "./speech.js";
import { buildMarkdown, buildJson, download, copyText, sessionFilename } from "./export.js";
import { NOTE_FIELD_IDS } from "./fields.js";
import { spriteDataUri } from "./sprites.js";
import { fractions as timerFractions } from "./timer.js";
import { createSmoother } from "./smooth.js";
import {
  mountShell, renderTimer, paintTimer, renderRoster, renderNotes, renderSettings,
  renderModelStatus, rosterSignature, celebrate, clearCelebration, toast,
} from "./render.js";

// Pixel cursors straight from the sticker sheet. Hotspots sit on the arrow tip
// and the fingertip; if the data URI is rejected the fallback keyword applies.
const root = document.documentElement;
root.style.setProperty("--cursor-arrow", `url("${spriteDataUri("cursorArrow")}") 0 0, auto`);
root.style.setProperty("--cursor-hand", `url("${spriteDataUri("handCursor")}") 4 0, pointer`);

const refs = mountShell(document.getElementById("app"));

// --- speech-to-text --------------------------------------------------------

let speechField = null; // the note field currently being recorded into

const speech = createSpeechController({
  onResult: appendSpeechResult,
  onStatus: handleSpeechStatus,
});
speech.setMode(store.getState().settings.sttMode);

// --- timer motion ----------------------------------------------------------
//
// The ring and the progress bar are the only things worth interpolating: they
// represent a value that changes every frame, but the store only notifies four
// times a second, so bound directly they visibly step. Everything else in the
// interface is a discrete state change and stays snappy on purpose.

const motion = createSmoother(paintSmoothedTimer, { rate: 0.2 });

function paintSmoothedTimer() {
  const state = store.getState();
  // While the clock runs the target keeps moving, so it is recomputed every
  // frame; otherwise the cached target is still exact.
  if (state.timer.running) retargetTimer(state.timer);
  paintTimer(refs, state, {
    ring: motion.get("ring"),
    progress: motion.get("progress"),
  });
}

function retargetTimer(timer) {
  const { ring, progress } = timerFractions(timer);
  if (timer.running) {
    motion.to("ring", ring);
    motion.to("progress", progress);
  } else {
    // A paused, reset, or restored timer is an exact value. Easing toward it
    // would display a number that is not true.
    motion.snap("ring", ring);
    motion.snap("progress", progress);
  }
}

// --- speech model ----------------------------------------------------------

let modelHideTimer = null;

onModelState((model) => {
  renderModelStatus(refs, model);
  clearTimeout(modelHideTimer);
  // The chip reports activity. Once the download has settled it has nothing
  // left to say, and a permanent badge in the footer is exactly the noise this
  // is meant to avoid. Settings keeps the durable answer.
  const settleMs = model.status === "ready" ? 5000 : model.status === "error" ? 8000 : 0;
  if (settleMs > 0) {
    modelHideTimer = setTimeout(() => {
      refs.modelStatus.hidden = true;
    }, settleMs);
  }
});

// Downloading the weights up front means the first recording is not spent
// waiting for ~75 MB. It is speculative work, so it never blocks or complains.
function maybePrewarmModel() {
  if (!prewarmIsAllowed()) return;
  speech.prewarm();
}

// --- initial render --------------------------------------------------------

const initial = store.getState();
renderTimer(refs, initial);
renderRoster(refs, initial);
renderNotes(refs, initial);
retargetTimer(initial.timer);
let rosterSig = rosterSignature(initial);
maybePrewarmModel();

// --- store subscription ----------------------------------------------------

let prev = initial;
let prevFinished = false;

store.subscribe((next) => {
  const timeStyleChanged = next.settings.timeStyle !== prev.settings.timeStyle;
  if (next.timer !== prev.timer || timeStyleChanged) {
    renderTimer(refs, next);
    retargetTimer(next.timer);
    if (next.timer !== prev.timer) reactToTimer(prev.timer, next.timer);
  }

  if (next.students !== prev.students || next.activeStudentId !== prev.activeStudentId) {
    // Rebuild the roster only when something it displays actually changed, so
    // typing in a notes textarea does not tear down and recreate the list.
    const signature = rosterSignature(next);
    if (signature !== rosterSig) {
      rosterSig = signature;
      renderRoster(refs, next);
    }
    if (next.students.length !== prev.students.length) bumpRosterCount();
    markSaving();
  }

  if (
    next.activeStudentId !== prev.activeStudentId ||
    next.settings.showClosing !== prev.settings.showClosing
  ) {
    if (next.activeStudentId !== prev.activeStudentId && speech.isRecording()) speech.cancel();
    renderNotes(refs, next);
  }

  if (next.settings !== prev.settings) {
    if (next.settings.sttMode !== prev.settings.sttMode) {
      speech.setMode(next.settings.sttMode);
      if (next.settings.sttMode === "whisper") maybePrewarmModel();
    }
    // Rebuild only while the dialog is open; otherwise it renders on open.
    if (!refs.settingsModal.hidden) renderSettings(refs, next);
    markSaving();
  }

  prev = next;
});

// Phase changes and completion are the two moments worth celebrating, and both
// are only visible by comparing the timer before and after.
function reactToTimer(before, after) {
  const elapsedAfter = elapsedNow(after);
  const infoAfter = phaseInfo(after, elapsedAfter);
  const infoBefore = phaseInfo(before, elapsedNow(before));

  const remainingAfter = Math.max(0, infoAfter.total - infoAfter.totalElapsedMs);
  const remainingBefore = Math.max(0, infoBefore.total - infoBefore.totalElapsedMs);
  const LOW_MS = 5 * 60 * 1000;
  if (after.running && remainingBefore >= LOW_MS && remainingAfter < LOW_MS) {
    buzz([12, 90, 12]);
  }

  // Only a running clock advances through phases. Without the `running` check,
  // resetting or reconfiguring the timer would announce a phase it merely
  // rewound to.
  if (after.running && infoAfter.index !== infoBefore.index && !infoAfter.finished) {
    flashTimerCard();
    buzz([18, 70, 18]);
    // A zero-length phase is a configuration, not an event worth announcing.
    if (infoAfter.phase.seconds > 0) {
      toast(`${infoAfter.phase.label} — ${Math.round(infoAfter.phase.seconds / 60)} min`, "info");
    }
  }

  if (infoAfter.finished && !prevFinished) {
    celebrate(refs);
    buzz([30, 60, 30, 60, 90]);
  }
  if (!infoAfter.finished && prevFinished) clearCelebration(refs);

  prevFinished = infoAfter.finished;
}

// A short buzz when the lesson changes gear, so the phone can stay face down.
// Silently a no-op where the Vibration API is missing (notably iOS Safari).
function buzz(pattern) {
  if (!store.getState().settings.haptics) return;
  try {
    navigator.vibrate?.(pattern);
  } catch (err) {
    // Some browsers throw when vibrate is blocked; feedback is optional.
  }
}

function flashTimerCard() {
  refs.timerCard.classList.remove("is-flash");
  void refs.timerCard.offsetWidth; // force a reflow so the animation restarts
  refs.timerCard.classList.add("is-flash");
}

function bumpRosterCount() {
  refs.rosterCount.classList.remove("is-bumped");
  void refs.rosterCount.offsetWidth;
  refs.rosterCount.classList.add("is-bumped");
}

// --- save indicator --------------------------------------------------------

const saveText = refs.saveStatus.querySelector(".save-text");
let saveTimer = null;

function markSaving() {
  refs.saveStatus.classList.add("is-saving");
  saveText.textContent = "Saving";
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    refs.saveStatus.classList.remove("is-saving");
    saveText.textContent = "Saved";
  }, 900);
}

// --- helpers ---------------------------------------------------------------

function activeStudent() {
  const s = store.getState();
  return s.students.find((x) => x.id === s.activeStudentId) || null;
}

function appendSpeechResult(text) {
  const student = activeStudent();
  if (!student || !speechField) return;
  const ta = refs.notes.querySelector(`textarea[data-field="${speechField}"]`);
  const current = ta ? ta.value : student[speechField] ?? "";
  const separator = current && !/\s$/.test(current) ? " " : "";
  const next = current + separator + text;
  if (ta) ta.value = next;
  store.setNote(student.id, speechField, next);
  toast("Transcribed.", "success");
}

function handleSpeechStatus(status) {
  const el = refs.sttStatus;
  switch (status.state) {
    case "recording": el.textContent = "Listening…"; break;
    case "transcribing": el.textContent = "Transcribing…"; break;
    case "loading": el.textContent = status.message || "Loading model…"; break;
    case "error":
      el.textContent = "";
      toast(status.message || "Voice input error.", "error");
      break;
    default: el.textContent = ""; break;
  }
  el.dataset.state = status.state;
  updateMicButtons(status.state);
}

function updateMicButtons(state) {
  const buttons = [...refs.notes.querySelectorAll('button[data-action="mic"]')];
  for (const button of buttons) {
    const isActive = state === "recording" && button.dataset.field === speechField;
    button.classList.toggle("is-recording", isActive);
    const label = button.querySelector(".mic-label");
    if (label) label.textContent = isActive ? "Stop" : "Record";
    if (state === "recording") button.disabled = !isActive;
    else if (state === "transcribing" || state === "loading") button.disabled = true;
    else button.disabled = false;
  }
}

async function startRecording(field) {
  if (!activeStudent()) {
    toast("Select a student first.", "error");
    return;
  }
  if (speech.isRecording()) {
    // Only the active field's mic is enabled while recording, but guard anyway.
    if (field !== speechField) await speech.cancel();
    else await speech.stop();
    return;
  }
  speechField = field;
  await speech.start();
}

// --- event handling (delegated) --------------------------------------------

refs.timer.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (action === "start-pause") {
    if (store.getState().timer.running) pauseTimer();
    else startTimer();
  } else if (action === "reset") {
    resetTimer();
    clearCelebration(refs);
    prevFinished = false;
  }
});

// The scenery stickers are decorative, but poking one should do something.
refs.root.addEventListener("click", (e) => {
  const sticker = e.target.closest(".scenery .sprite");
  if (!sticker) return;
  sticker.classList.remove("sticker-fun");
  void sticker.offsetWidth;
  sticker.classList.add("sticker-fun");
  sticker.addEventListener("animationend", () => sticker.classList.remove("sticker-fun"), {
    once: true,
  });
});

refs.rosterList.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  const { action, id } = target.dataset;
  if (action === "select") store.selectStudent(id);
  else if (action === "done") store.toggleDone(id);
  else if (action === "remove") store.removeStudent(id);
});

refs.notes.addEventListener("input", (e) => {
  const ta = e.target;
  if (ta.matches('textarea[data-field]')) {
    const student = activeStudent();
    if (student) store.setNote(student.id, ta.dataset.field, ta.value);
  }
});

refs.notes.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  const { action, field } = target.dataset;
  if (action === "mic") startRecording(field);
  else if (action === "clear-notes") clearActiveNotes();
});

function clearActiveNotes() {
  const student = activeStudent();
  if (!student) return;
  for (const field of NOTE_FIELD_IDS) {
    store.setNote(student.id, field, "");
    const ta = refs.notes.querySelector(`textarea[data-field="${field}"]`);
    if (ta) ta.value = "";
  }
}

// --- header / menu / settings ----------------------------------------------

const shell = refs.root;

shell.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  const { action } = target.dataset;
  if (action === "export") toggleExportMenu();
  else if (action === "settings") openSettings();
  else if (action === "clear") clearSession();
  else if (action === "copy-md") exportCopy();
  else if (action === "download-md") exportDownloadMarkdown();
  else if (action === "download-json") exportDownloadJson();
  else if (action === "close-settings") closeSettings();
});

// Roster add (Enter key in the field + the Add button share the action).
refs.rosterInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault(); // Enter adds; Shift+Enter inserts a line break
    addFromRosterInput();
  }
});

// Keep the one-line field tall enough to show a pasted list, up to a cap.
const ROSTER_INPUT_MAX_PX = 132;

function growRosterInput() {
  const field = refs.rosterInput;
  field.style.height = "auto";
  const content = field.scrollHeight;
  field.style.height = `${Math.min(content, ROSTER_INPUT_MAX_PX)}px`;
  field.style.overflowY = content > ROSTER_INPUT_MAX_PX ? "auto" : "hidden";
}

refs.rosterInput.addEventListener("input", growRosterInput);
refs.rosterInput.addEventListener("paste", () => requestAnimationFrame(growRosterInput));

shell.addEventListener("click", (e) => {
  const target = e.target.closest('[data-action="add"]');
  if (target) addFromRosterInput();
});

function addFromRosterInput() {
  const value = refs.rosterInput.value;
  if (!value.trim()) return;
  store.addStudents(value);
  refs.rosterInput.value = "";
  growRosterInput();
}

// Settings form changes.
refs.settingsBody.addEventListener("change", (e) => {
  const t = e.target;
  const setting = t.dataset.setting;
  if (setting === "sttMode") store.setSttMode(t.value);
  else if (setting === "timeStyle") store.setTimeStyle(t.value);
  else if (setting === "phase") setPhaseMinutes(t.dataset.phaseId, t.value);
  else if (setting === "showClosing") store.setShowClosing(t.checked);
  else if (setting === "haptics") store.setHaptics(t.checked);
});

// Close menus/modal on Escape, or the export menu on an outside click.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeExportMenu();
    closeSettings();
  }
});

document.addEventListener("click", (e) => {
  if (!refs.exportMenu.hidden && !e.target.closest(".menu-wrap")) closeExportMenu();
});

// --- actions ---------------------------------------------------------------

function toggleExportMenu() {
  setExportMenu(refs.exportMenu.hidden);
}

function setExportMenu(open) {
  refs.exportMenu.hidden = !open;
  refs.exportButton.setAttribute("aria-expanded", String(open));
}

function closeExportMenu() {
  if (refs.exportMenu.hidden) return;
  setExportMenu(false);
}

let settingsReturnFocus = null;

function openSettings() {
  closeExportMenu();
  renderSettings(refs, store.getState());
  renderModelStatus(refs, getModelState());
  // Fall back to the Settings button when nothing meaningful had focus (for
  // example the dialog was opened programmatically).
  const active = document.activeElement;
  settingsReturnFocus = active && active !== document.body ? active : refs.settingsButton;
  refs.settingsModal.hidden = false;
  refs.settingsPanel.focus();
}

function closeSettings() {
  if (refs.settingsModal.hidden) return;
  refs.settingsModal.hidden = true;
  // Return focus to whatever opened the dialog (the Settings button).
  if (settingsReturnFocus && document.contains(settingsReturnFocus)) {
    settingsReturnFocus.focus();
  }
  settingsReturnFocus = null;
}

async function exportCopy() {
  const markdown = buildMarkdown(store.getState());
  if (!markdown) {
    toast("Nothing to export yet.", "error");
    return;
  }
  const ok = await copyText(markdown);
  toast(ok ? "Copied Markdown to clipboard." : "Copy failed — please copy manually.", ok ? "success" : "error");
  closeExportMenu();
}

function exportDownloadMarkdown() {
  const markdown = buildMarkdown(store.getState());
  if (!markdown) {
    toast("Nothing to export yet.", "error");
    return;
  }
  download(`${sessionFilename()}.md`, markdown, "text/markdown");
  closeExportMenu();
}

function exportDownloadJson() {
  download(`${sessionFilename()}.json`, buildJson(store.getState()), "application/json");
  closeExportMenu();
}

function clearSession() {
  const state = store.getState();
  const count = state.students.length;
  if (count === 0) return;
  if (!window.confirm(`Clear all ${count} student${count === 1 ? "" : "s"} and their notes? This cannot be undone.`)) return;
  if (speech.isRecording()) speech.cancel();
  store.clearStudents();
  resetTimer();
  toast("Session cleared.", "info");
}

// --- lifecycle -------------------------------------------------------------

window.addEventListener("pagehide", () => {
  // Commit any in-progress timer run so a refresh restores elapsed time paused.
  if (store.getState().timer.running) pauseTimer();
  else stopTicking();
  store.flushPersist();
});
