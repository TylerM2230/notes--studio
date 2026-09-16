// tests/export.test.js
// Markdown/JSON assembly and filename helpers.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMarkdown, buildJson, sessionDateLabel, sessionFilename } from "../src/export.js";

function state(students, extra = {}) {
  return { students, settings: { sttMode: "whisper", showClosing: false }, ...extra };
}

function student(name, notes = {}) {
  return {
    id: name,
    name,
    warmUp: "",
    mainActivity: "",
    closing: "",
    done: false,
    updatedAt: 0,
    ...notes,
  };
}

test("buildMarkdown returns an empty string when there are no students", () => {
  assert.equal(buildMarkdown(state([])), "");
});

test("buildMarkdown lists every student as a heading", () => {
  const md = buildMarkdown(state([student("Ada"), student("Grace")]));
  assert.match(md, /^# Lesson Notes\n/);
  assert.match(md, /^## Ada$/m);
  assert.match(md, /^## Grace$/m);
});

test("buildMarkdown marks a student with no notes", () => {
  const md = buildMarkdown(state([student("Ada")]));
  assert.match(md, /_No notes recorded\._/);
});

test("buildMarkdown includes only the fields that have text, in order", () => {
  const md = buildMarkdown(
    state([student("Ada", { warmUp: "Fast start", mainActivity: "Needed a hint" })])
  );

  assert.match(md, /\*\*Warm Up\*\*\n\nFast start/);
  assert.match(md, /\*\*Main Activity\*\*\n\nNeeded a hint/);
  assert.doesNotMatch(md, /Closing/);
  assert.doesNotMatch(md, /_No notes recorded\._/);
  assert.ok(md.indexOf("Fast start") < md.indexOf("Needed a hint"));
});

test("buildMarkdown treats whitespace-only notes as empty", () => {
  const md = buildMarkdown(state([student("Ada", { warmUp: "   \n  " })]));
  assert.match(md, /_No notes recorded\._/);
});

test("buildMarkdown keeps the optional closing field when it has text", () => {
  const md = buildMarkdown(state([student("Ada", { closing: "Next: recursion" })]));
  assert.match(md, /\*\*Closing\*\*\n\nNext: recursion/);
});

test("buildMarkdown ends with exactly one trailing newline and no double blanks", () => {
  const md = buildMarkdown(state([student("Ada", { warmUp: "x" })]));
  assert.ok(md.endsWith("\n"));
  assert.ok(!md.endsWith("\n\n"));
  assert.doesNotMatch(md, /\n\n\n/);
});

test("buildJson includes an ISO timestamp and the note fields", () => {
  const parsed = JSON.parse(buildJson(state([student("Ada", { warmUp: "x" })])));

  assert.ok(!Number.isNaN(Date.parse(parsed.exportedAt)));
  assert.equal(parsed.students.length, 1);
  assert.deepEqual(Object.keys(parsed.students[0]).sort(), [
    "closing",
    "done",
    "mainActivity",
    "name",
    "warmUp",
  ]);
  assert.equal(parsed.students[0].warmUp, "x");
});

test("buildJson drops internal ids from the backup", () => {
  const parsed = JSON.parse(buildJson(state([student("Ada")])));
  assert.equal(parsed.students[0].id, undefined);
});

test("sessionDateLabel is a short, human-readable date", () => {
  const label = sessionDateLabel(new Date(2026, 8, 15));
  assert.equal(typeof label, "string");
  assert.match(label, /^\S+, \S+ \d{1,2}$/);
  assert.match(label, /15/);
});

test("sessionFilename is a stable, date-stamped, extension-free name", () => {
  assert.match(sessionFilename(), /^lesson-notes-\d{4}-\d{2}-\d{2}$/);
});
