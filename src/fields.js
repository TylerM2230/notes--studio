// fields.js
// The note fields a student record can hold. This is the single definition
// shared by the store (which validates writes), the renderer (which labels and
// places them), and the controller (which clears them).
//
// `visible` fields are always shown; a field gated behind a setting names the
// setting in `setting`.

export const NOTE_FIELDS = [
  {
    id: "warmUp",
    label: "Warm Up",
    placeholder: "How did they approach the warm-up?",
  },
  {
    id: "mainActivity",
    label: "Main Activity",
    placeholder: "Focus, independence, challenges, and progress on the main task…",
  },
  {
    id: "closing",
    label: "Closing",
    placeholder: "Wrap-up and next steps…",
    setting: "showClosing",
  },
];

export const NOTE_FIELD_IDS = NOTE_FIELDS.map((f) => f.id);

// True when a student has any non-blank note text.
export function hasNotes(student) {
  return NOTE_FIELD_IDS.some((id) => (student?.[id] || "").trim() !== "");
}

// The fields to show for the current settings.
export function visibleNoteFields(settings) {
  return NOTE_FIELDS.filter((f) => !f.setting || Boolean(settings?.[f.setting]));
}
