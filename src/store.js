// store.js
// Single source of truth for application state, plus localStorage persistence
// and the domain operations (roster, notes, timer configuration, settings).
//
// The store keeps its API small and predictable:
//   - getState() / subscribe(fn) / update(patch)
//   - named action functions for each user-facing mutation
// Every `update` emits to subscribers and schedules a debounced save.

import { NOTE_FIELD_IDS } from "./fields.js";
import { DEFAULT_TIME_STYLE, isTimeStyle } from "./timeviews.js";

export const STORAGE_KEY = "lesson-notes:v2";

// 1-hour lesson split into three phases. Seconds are the unit of storage so
// the timer math stays integer-free and drift-free.
const DEFAULT_PHASES = [
  { id: "warmup", label: "Warm Up", seconds: 10 * 60 },
  { id: "main", label: "Main Activity", seconds: 40 * 60 },
  { id: "wrapup", label: "Wrap-up", seconds: 10 * 60 },
];

function defaultState() {
  return {
    students: [],
    activeStudentId: null,
    timer: {
      phases: DEFAULT_PHASES.map((p) => ({ ...p })),
      running: false,
      elapsedMs: 0, // accumulated elapsed; committed on pause/reset/finish
      startedAt: 0, // epoch ms when the current run started
      tickAt: 0, // transient: bumped each tick to drive re-render
    },
    settings: {
      sttMode: "whisper", // "whisper" | "webspeech" | "off"
      showClosing: false,
      timeStyle: DEFAULT_TIME_STYLE,
      haptics: true,
    },
  };
}

// localStorage is unavailable in some contexts (Safari private mode, Node).
// Resolved per call rather than cached at import time so the store stays
// importable — and testable — outside a browser.
function storage() {
  try {
    return globalThis.localStorage || null;
  } catch (err) {
    return null; // blocked by the browser
  }
}

const STT_MODES = ["whisper", "webspeech", "off"];

// Restored data is untrusted: it may come from an older schema or a hand-edited
// value. Coerce every field into the expected shape rather than trusting it.
function normalizeStudent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;
  const student = {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    name,
    done: raw.done === true,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
  for (const id of NOTE_FIELD_IDS) {
    student[id] = typeof raw[id] === "string" ? raw[id] : "";
  }
  return student;
}

function normalizePhases(raw, fallback) {
  if (!Array.isArray(raw)) return fallback;
  const phases = raw
    .filter((p) => p && typeof p.id === "string" && Number.isFinite(p.seconds))
    .map((p) => ({
      id: p.id,
      label: typeof p.label === "string" ? p.label : p.id,
      seconds: Math.max(0, Math.round(p.seconds)),
    }));
  return phases.length > 0 ? phases : fallback;
}

function load() {
  const base = defaultState();
  const store = storage();
  if (!store) return base;

  let saved;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return base;
    saved = JSON.parse(raw);
  } catch (err) {
    console.warn("Failed to restore saved session:", err);
    return base;
  }
  if (!saved || typeof saved !== "object") return base;

  try {
    const students = Array.isArray(saved.students)
      ? saved.students.map(normalizeStudent).filter(Boolean)
      : [];

    // A restored active id must still point at a student that exists.
    const activeStudentId =
      typeof saved.activeStudentId === "string" &&
      students.some((s) => s.id === saved.activeStudentId)
        ? saved.activeStudentId
        : students[0]?.id ?? null;

    const savedSettings = saved.settings && typeof saved.settings === "object" ? saved.settings : {};

    return {
      ...base,
      students,
      activeStudentId,
      timer: {
        ...base.timer,
        phases: normalizePhases(saved.timer?.phases, base.timer.phases),
        elapsedMs: Number.isFinite(saved.timer?.elapsedMs)
          ? Math.max(0, saved.timer.elapsedMs)
          : 0,
      },
      settings: {
        sttMode: STT_MODES.includes(savedSettings.sttMode) ? savedSettings.sttMode : base.settings.sttMode,
        showClosing: savedSettings.showClosing === true,
        timeStyle: isTimeStyle(savedSettings.timeStyle)
          ? savedSettings.timeStyle
          : base.settings.timeStyle,
        // Opt-out rather than opt-in: a lesson timer that buzzes when a phase
        // ends is the point of having it on a desk.
        haptics: savedSettings.haptics !== false,
      },
    };
  } catch (err) {
    console.warn("Failed to restore saved session:", err);
    return base;
  }
}

let state = load();
const listeners = new Set();
let persistTimer = null;

export function getState() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function update(patch) {
  state = { ...state, ...patch };
  notify();
  schedulePersist();
}

function notify() {
  const snapshot = state;
  listeners.forEach((fn) => fn(snapshot));
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, 800);
}

function persistNow() {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        students: state.students,
        activeStudentId: state.activeStudentId,
        settings: state.settings,
        // Persist timer progress but never a "running" flag: a reload should
        // restore elapsed time paused rather than silently resume.
        timer: {
          phases: state.timer.phases,
          elapsedMs: state.timer.elapsedMs,
        },
      })
    );
  } catch (err) {
    console.warn("Failed to save session:", err);
  }
}

export function flushPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistNow();
}

// --- helpers ---------------------------------------------------------------

function uid() {
  return globalThis.crypto?.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Splits a pasted class list on newlines, commas, and semicolons, then trims
// and de-duplicates. Names are compared case-insensitively so "Ada Lovelace"
// and "ada lovelace" are not added twice.
export function parseNames(text) {
  const seen = new Set();
  const names = [];
  for (const part of String(text ?? "").split(/[\n,;]+/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

// --- roster actions --------------------------------------------------------

export function addStudents(names) {
  const clean = parseNames(Array.isArray(names) ? names.join("\n") : names);
  if (clean.length === 0) return;
  const existing = new Set(state.students.map((s) => s.name.toLowerCase()));
  const fresh = clean
    .filter((name) => !existing.has(name.toLowerCase()))
    .map((name) => ({
      id: uid(),
      name,
      warmUp: "",
      mainActivity: "",
      closing: "",
      done: false,
      updatedAt: Date.now(),
    }));
  if (fresh.length === 0) return;
  const students = [...state.students, ...fresh];
  update({ students, activeStudentId: state.activeStudentId ?? fresh[0].id });
}

export function removeStudent(id) {
  const students = state.students.filter((s) => s.id !== id);
  const activeStudentId =
    state.activeStudentId === id ? students[0]?.id ?? null : state.activeStudentId;
  update({ students, activeStudentId });
}

export function clearStudents() {
  update({ students: [], activeStudentId: null });
}

export function selectStudent(id) {
  update({ activeStudentId: id });
}

export function toggleDone(id) {
  const students = state.students.map((s) =>
    s.id === id ? { ...s, done: !s.done, updatedAt: Date.now() } : s
  );
  update({ students });
}

// --- notes actions ---------------------------------------------------------

export function setNote(id, field, value) {
  if (!NOTE_FIELD_IDS.includes(field)) return;
  const students = state.students.map((s) =>
    s.id === id ? { ...s, [field]: String(value ?? ""), updatedAt: Date.now() } : s
  );
  update({ students });
}

// --- settings actions ------------------------------------------------------

export function setSttMode(mode) {
  if (!STT_MODES.includes(mode) || mode === state.settings.sttMode) return;
  update({ settings: { ...state.settings, sttMode: mode } });
}

export function setTimeStyle(style) {
  if (!isTimeStyle(style) || style === state.settings.timeStyle) return;
  update({ settings: { ...state.settings, timeStyle: style } });
}

export function setHaptics(value) {
  const haptics = Boolean(value);
  if (haptics === state.settings.haptics) return;
  update({ settings: { ...state.settings, haptics } });
}

export function setShowClosing(value) {
  const showClosing = Boolean(value);
  if (showClosing === state.settings.showClosing) return;
  update({ settings: { ...state.settings, showClosing } });
}

// --- timer configuration actions -------------------------------------------

export function patchTimer(partial) {
  update({ timer: { ...state.timer, ...partial } });
}

export function setPhaseSeconds(phaseId, seconds) {
  const phases = state.timer.phases.map((p) =>
    p.id === phaseId ? { ...p, seconds } : p
  );
  patchTimer({ phases });
}
