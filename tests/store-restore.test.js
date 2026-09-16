// tests/store-restore.test.js
// Restoring a saved session. Saved data is untrusted (older schema, hand-edited
// values, or another app writing the same key), so every field is normalized.
//
// Each case loads a *fresh* copy of the store module, since state is captured
// at import time. The query string is a cache-buster, not a real option.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installFakeStorage } from "./helpers/env.js";

const ls = installFakeStorage();
let caseId = 0;

const KEY = "lesson-notes:v2";

// Seeds localStorage, then imports an isolated instance of the store.
async function loadWith(saved) {
  ls.map.clear();
  if (saved !== undefined) {
    ls.map.set(KEY, typeof saved === "string" ? saved : JSON.stringify(saved));
  }
  return import(`../src/store.js?case=${++caseId}`);
}

function student(overrides = {}) {
  return {
    id: "s1",
    name: "Ada",
    warmUp: "",
    mainActivity: "",
    closing: "",
    done: false,
    updatedAt: 1,
    ...overrides,
  };
}

beforeEach(() => ls.map.clear());

test("a missing save yields the default session", async () => {
  const store = await loadWith(undefined);
  const state = store.getState();
  assert.deepEqual(state.students, []);
  assert.equal(state.activeStudentId, null);
  assert.equal(state.settings.sttMode, "whisper");
  assert.equal(state.timer.elapsedMs, 0);
});

test("corrupt JSON falls back to the default session instead of throwing", async () => {
  const store = await loadWith("{not json");
  assert.deepEqual(store.getState().students, []);
});

test("a non-object payload falls back to the default session", async () => {
  const store = await loadWith('"a string"');
  assert.deepEqual(store.getState().students, []);
});

test("a saved session round-trips students, notes, and settings", async () => {
  const store = await loadWith({
    students: [student({ warmUp: "Fast start", done: true })],
    activeStudentId: "s1",
    settings: { sttMode: "off", showClosing: true, timeStyle: "hourglass", haptics: false },
    timer: { phases: [{ id: "main", label: "Main", seconds: 300 }], elapsedMs: 5000 },
  });

  const state = store.getState();
  assert.equal(state.students.length, 1);
  assert.equal(state.students[0].warmUp, "Fast start");
  assert.equal(state.students[0].done, true);
  assert.equal(state.activeStudentId, "s1");
  assert.deepEqual(state.settings, {
    sttMode: "off",
    showClosing: true,
    timeStyle: "hourglass",
    haptics: false,
  });
  assert.equal(state.timer.elapsedMs, 5000);
  assert.equal(state.timer.phases[0].seconds, 300);
});

test("a saved timer never restores as running", async () => {
  const store = await loadWith({
    timer: { phases: [{ id: "main", label: "Main", seconds: 300 }], elapsedMs: 1000, running: true },
  });
  assert.equal(store.getState().timer.running, false);
});

test("a stale active id falls back to the first student", async () => {
  const store = await loadWith({
    students: [student({ id: "s1" }), student({ id: "s2", name: "Grace" })],
    activeStudentId: "deleted-student",
  });
  assert.equal(store.getState().activeStudentId, "s1");
});

test("an active id with no students at all becomes null", async () => {
  const store = await loadWith({ students: [], activeStudentId: "s1" });
  assert.equal(store.getState().activeStudentId, null);
});

test("students without a usable name are dropped", async () => {
  const store = await loadWith({
    students: [student(), { id: "s2", name: "   " }, null, "not an object"],
  });
  assert.deepEqual(store.getState().students.map((s) => s.name), ["Ada"]);
});

test("missing student fields are filled in with defaults", async () => {
  const store = await loadWith({ students: [{ name: "Ada" }] });
  const [s] = store.getState().students;
  assert.equal(s.warmUp, "");
  assert.equal(s.mainActivity, "");
  assert.equal(s.closing, "");
  assert.equal(s.done, false);
  assert.ok(s.id, "a missing id is generated");
  assert.ok(Number.isFinite(s.updatedAt));
});

test("non-boolean done values are coerced to false", async () => {
  const store = await loadWith({ students: [student({ done: "yes" })] });
  assert.equal(store.getState().students[0].done, false);
});

test("haptics default on and can be switched off", async () => {
  const fresh = await loadWith({});
  assert.equal(fresh.getState().settings.haptics, true, "an absent setting means on");

  const off = await loadWith({ settings: { haptics: false } });
  assert.equal(off.getState().settings.haptics, false);
});

test("an unknown time display falls back to the default", async () => {
  const store = await loadWith({ settings: { timeStyle: "interpretive-dance" } });
  assert.equal(store.getState().settings.timeStyle, "ring");
});

test("an unknown speech mode falls back to the default", async () => {
  const store = await loadWith({ settings: { sttMode: "telepathy" } });
  assert.equal(store.getState().settings.sttMode, "whisper");
});

test("invalid phases fall back to the default one-hour lesson", async () => {
  const store = await loadWith({ timer: { phases: [{ id: "main" }] } });
  assert.deepEqual(
    store.getState().timer.phases.map((p) => p.seconds),
    [600, 2400, 600]
  );
});

test("a negative or non-numeric elapsed time is clamped to zero", async () => {
  const negative = await loadWith({ timer: { elapsedMs: -5000 } });
  assert.equal(negative.getState().timer.elapsedMs, 0);

  const garbage = await loadWith({ timer: { elapsedMs: "later" } });
  assert.equal(garbage.getState().timer.elapsedMs, 0);
});
