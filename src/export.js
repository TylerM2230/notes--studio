// export.js
// Assemble session notes into shareable formats and write them out.

import { hasNotes } from "./fields.js";

export function buildMarkdown(state) {
  const { students } = state;
  if (students.length === 0) return "";

  const parts = ["# Lesson Notes"];
  for (const s of students) {
    parts.push("", `## ${s.name}`);
    if (!hasNotes(s)) {
      parts.push("", "_No notes recorded._");
      continue;
    }
    if ((s.warmUp || "").trim()) parts.push("", "**Warm Up**", "", s.warmUp.trim());
    if ((s.mainActivity || "").trim()) parts.push("", "**Main Activity**", "", s.mainActivity.trim());
    if ((s.closing || "").trim()) parts.push("", "**Closing**", "", s.closing.trim());
  }
  return parts.join("\n").trimEnd() + "\n";
}

export function buildJson(state) {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      students: state.students.map((s) => ({
        name: s.name,
        warmUp: s.warmUp,
        mainActivity: s.mainActivity,
        closing: s.closing,
        done: s.done,
      })),
    },
    null,
    2
  );
}

export function download(filename, text, mime = "text/markdown") {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      // Fall through to the legacy path.
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

export function sessionDateLabel(now = new Date()) {
  return now.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function sessionFilename() {
  const stamp = new Date().toISOString().slice(0, 10);
  return `lesson-notes-${stamp}`;
}
