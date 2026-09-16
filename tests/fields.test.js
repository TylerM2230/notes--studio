// tests/fields.test.js
// The shared note-field definition that the store, renderer, and export all
// depend on.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NOTE_FIELDS,
  NOTE_FIELD_IDS,
  hasNotes,
  visibleNoteFields,
} from "../src/fields.js";

test("every field has an id, a label, and a placeholder", () => {
  for (const field of NOTE_FIELDS) {
    assert.equal(typeof field.id, "string");
    assert.ok(field.id.length > 0);
    assert.ok(field.label.length > 0);
    assert.ok(field.placeholder.length > 0);
  }
});

test("field ids are unique", () => {
  assert.equal(new Set(NOTE_FIELD_IDS).size, NOTE_FIELD_IDS.length);
});

test("NOTE_FIELD_IDS mirrors NOTE_FIELDS", () => {
  assert.deepEqual(NOTE_FIELD_IDS, NOTE_FIELDS.map((f) => f.id));
});

test("the closing field is the only one gated behind a setting", () => {
  const gated = NOTE_FIELDS.filter((f) => f.setting);
  assert.deepEqual(gated.map((f) => f.id), ["closing"]);
  assert.equal(gated[0].setting, "showClosing");
});

test("visibleNoteFields hides the gated field by default", () => {
  assert.deepEqual(
    visibleNoteFields({ showClosing: false }).map((f) => f.id),
    ["warmUp", "mainActivity"]
  );
});

test("visibleNoteFields reveals the gated field when the setting is on", () => {
  assert.deepEqual(
    visibleNoteFields({ showClosing: true }).map((f) => f.id),
    ["warmUp", "mainActivity", "closing"]
  );
});

test("visibleNoteFields tolerates missing settings", () => {
  assert.equal(visibleNoteFields(undefined).length, 2);
});

test("hasNotes ignores blank and missing text", () => {
  assert.equal(hasNotes({ warmUp: "", mainActivity: "", closing: "" }), false);
  assert.equal(hasNotes({ warmUp: "  \n ", mainActivity: "", closing: "" }), false);
  assert.equal(hasNotes({}), false);
  assert.equal(hasNotes(null), false);
});

test("hasNotes finds text in any field", () => {
  assert.equal(hasNotes({ warmUp: "", mainActivity: "x", closing: "" }), true);
  assert.equal(hasNotes({ closing: "x" }), true);
});
