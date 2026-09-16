// tests/store.test.js
// Roster, notes, settings, and persistence behaviour.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installFakeStorage } from "./helpers/env.js";

const ls = installFakeStorage();
const store = await import("../src/store.js");
const timer = await import("../src/timer.js");

beforeEach(() => {
  ls.map.clear();
  store.clearStudents();
  timer.resetTimer();
  store.setSttMode("whisper");
  store.setShowClosing(false);
  store.flushPersist();
  ls.map.clear();
});

afterEach(() => {
  // Commit and discard the pending debounce so no timer outlives the test.
  store.flushPersist();
});

// --- parseNames ------------------------------------------------------------

test("parseNames splits on newlines, commas, and semicolons", () => {
  assert.deepEqual(store.parseNames("Ada\nGrace,Alan;Linus"), [
    "Ada",
    "Grace",
    "Alan",
    "Linus",
  ]);
});

test("parseNames trims whitespace and drops empty entries", () => {
  assert.deepEqual(store.parseNames("  Ada  \n\n , ; \nGrace\n"), ["Ada", "Grace"]);
});

test("parseNames removes duplicates case-insensitively, keeping the first spelling", () => {
  assert.deepEqual(store.parseNames("Ada\nada\nADA\nGrace"), ["Ada", "Grace"]);
});

test("parseNames tolerates non-string input", () => {
  assert.deepEqual(store.parseNames(null), []);
  assert.deepEqual(store.parseNames(undefined), []);
});

// --- roster ----------------------------------------------------------------

test("addStudents creates a record per name and selects the first student", () => {
  store.addStudents("Ada\nGrace");
  const { students, activeStudentId } = store.getState();

  assert.equal(students.length, 2);
  assert.deepEqual(students.map((s) => s.name), ["Ada", "Grace"]);
  assert.equal(activeStudentId, students[0].id);
  for (const s of students) {
    assert.equal(s.warmUp, "");
    assert.equal(s.mainActivity, "");
    assert.equal(s.closing, "");
    assert.equal(s.done, false);
    assert.ok(s.id.length > 0);
  }
});

test("addStudents does not duplicate an existing name", () => {
  store.addStudents("Ada");
  store.addStudents("ada");
  assert.equal(store.getState().students.length, 1);
});

test("addStudents appends without stealing an existing selection", () => {
  store.addStudents("Ada\nGrace");
  const grace = store.getState().students[1];
  store.selectStudent(grace.id);
  store.addStudents("Linus");

  assert.equal(store.getState().activeStudentId, grace.id);
  assert.equal(store.getState().students.length, 3);
});

test("addStudents ignores blank input", () => {
  store.addStudents("   \n , ");
  assert.equal(store.getState().students.length, 0);
});

test("removeStudent moves the selection when the active student is removed", () => {
  store.addStudents("Ada\nGrace");
  const [ada, grace] = store.getState().students;
  store.selectStudent(ada.id);
  store.removeStudent(ada.id);

  const next = store.getState();
  assert.deepEqual(next.students.map((s) => s.id), [grace.id]);
  assert.equal(next.activeStudentId, grace.id);
});

test("removeStudent leaves the selection alone when another student is removed", () => {
  store.addStudents("Ada\nGrace\nLinus");
  const [ada, grace] = store.getState().students;
  store.selectStudent(grace.id);
  store.removeStudent(ada.id);
  assert.equal(store.getState().activeStudentId, grace.id);
});

test("removing the last student clears the selection", () => {
  store.addStudents("Ada");
  store.removeStudent(store.getState().students[0].id);
  assert.equal(store.getState().activeStudentId, null);
});

test("toggleDone flips twice back to the original value", () => {
  store.addStudents("Ada");
  const id = store.getState().students[0].id;

  store.toggleDone(id);
  assert.equal(store.getState().students[0].done, true);
  store.toggleDone(id);
  assert.equal(store.getState().students[0].done, false);
});

// --- notes -----------------------------------------------------------------

test("setNote writes only the targeted student and field", () => {
  store.addStudents("Ada\nGrace");
  const [ada, grace] = store.getState().students;

  store.setNote(ada.id, "warmUp", "Solved it unaided.");

  const after = store.getState().students;
  assert.equal(after[0].warmUp, "Solved it unaided.");
  assert.equal(after[0].mainActivity, "");
  assert.equal(after[1].warmUp, "");
  assert.equal(grace.id, after[1].id);
});

test("setNote accepts every known field and rejects unknown ones", () => {
  store.addStudents("Ada");
  const id = store.getState().students[0].id;

  for (const field of ["warmUp", "mainActivity", "closing"]) {
    store.setNote(id, field, field);
    assert.equal(store.getState().students[0][field], field);
  }

  store.setNote(id, "notAField", "nope");
  assert.equal(store.getState().students[0].notAField, undefined);
});

test("setNote coerces null and undefined to an empty string", () => {
  store.addStudents("Ada");
  const id = store.getState().students[0].id;
  store.setNote(id, "warmUp", "text");
  store.setNote(id, "warmUp", null);
  assert.equal(store.getState().students[0].warmUp, "");
});

// --- settings --------------------------------------------------------------

test("setSttMode accepts known modes and ignores unknown ones", () => {
  store.setSttMode("webspeech");
  assert.equal(store.getState().settings.sttMode, "webspeech");

  store.setSttMode("telepathy");
  assert.equal(store.getState().settings.sttMode, "webspeech");
});

test("setShowClosing stores a boolean", () => {
  store.setShowClosing(1);
  assert.equal(store.getState().settings.showClosing, true);
  store.setShowClosing(0);
  assert.equal(store.getState().settings.showClosing, false);
});

test("settings updates preserve unrelated settings", () => {
  store.setSttMode("off");
  store.setShowClosing(true);
  assert.deepEqual(store.getState().settings, {
    sttMode: "off",
    showClosing: true,
    timeStyle: "ring",
    haptics: true,
  });
});

test("setHaptics stores a boolean and only when it changes", () => {
  store.setHaptics(false);
  assert.equal(store.getState().settings.haptics, false);
  store.setHaptics(0);
  assert.equal(store.getState().settings.haptics, false);
  store.setHaptics(true);
  assert.equal(store.getState().settings.haptics, true);
});

test("setTimeStyle accepts known gauge styles and ignores unknown ones", () => {
  store.setTimeStyle("blocks");
  assert.equal(store.getState().settings.timeStyle, "blocks");

  store.setTimeStyle("interpretive-dance");
  assert.equal(store.getState().settings.timeStyle, "blocks");
});

// --- subscription ----------------------------------------------------------

test("subscribe notifies with the new state and unsubscribes cleanly", () => {
  const seen = [];
  const unsubscribe = store.subscribe((state) => seen.push(state.students.length));

  store.addStudents("Ada");
  assert.deepEqual(seen, [1]);

  unsubscribe();
  store.addStudents("Grace");
  assert.deepEqual(seen, [1], "no notification after unsubscribing");
});

// --- persistence -----------------------------------------------------------

test("flushPersist writes the session and never persists a running timer", () => {
  store.addStudents("Ada");
  const id = store.getState().students[0].id;
  store.setNote(id, "mainActivity", "Needed a hint on loops.");
  store.selectStudent(id);
  store.setShowClosing(true);

  store.flushPersist();

  const saved = JSON.parse(ls.map.get(store.STORAGE_KEY));
  assert.equal(saved.students.length, 1);
  assert.equal(saved.students[0].mainActivity, "Needed a hint on loops.");
  assert.equal(saved.activeStudentId, id);
  assert.equal(saved.settings.showClosing, true);
  assert.deepEqual(Object.keys(saved.timer).sort(), ["elapsedMs", "phases"]);
});

test("the default session is a one-hour lesson in three phases", () => {
  const { timer: t } = store.getState();
  assert.deepEqual(
    t.phases.map((p) => [p.label, p.seconds]),
    [
      ["Warm Up", 600],
      ["Main Activity", 2400],
      ["Wrap-up", 600],
    ]
  );
  assert.equal(timer.totalMs(t), 3600 * 1000);
  assert.equal(t.elapsedMs, 0);
  assert.equal(t.running, false);
});

test("setPhaseSeconds updates one phase and leaves the others untouched", () => {
  store.setPhaseSeconds("main", 1800);
  const phases = store.getState().timer.phases;
  assert.equal(phases.find((p) => p.id === "main").seconds, 1800);
  assert.equal(phases.find((p) => p.id === "warmup").seconds, 600);
  assert.equal(phases.find((p) => p.id === "wrapup").seconds, 600);
});
