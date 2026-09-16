// tests/speech.test.js
// The pure audio helpers behind Whisper transcription. The recording and
// model-loading paths need a real browser and are covered by the smoke test.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  mixdownToMono, resampleLinear, pickMimeType,
  aggregateProgress, mergeProgress, getModelState, onModelState, prewarmIsAllowed,
} from "../src/speech.js";

afterEach(() => {
  delete globalThis.MediaRecorder;
});

function fakeAudioBuffer(channels) {
  const length = channels[0].length;
  return {
    numberOfChannels: channels.length,
    length,
    sampleRate: 48000,
    getChannelData: (i) => Float32Array.from(channels[i]),
  };
}

// --- mixdownToMono ---------------------------------------------------------

test("mixdownToMono passes a mono buffer through unchanged", () => {
  const mono = mixdownToMono(fakeAudioBuffer([[0, 0.5, -1]]));
  assert.deepEqual([...mono], [0, 0.5, -1]);
});

test("mixdownToMono averages stereo channels", () => {
  const mono = mixdownToMono(fakeAudioBuffer([[1, 0], [0, 1]]));
  assert.deepEqual([...mono], [0.5, 0.5]);
});

test("mixdownToMono averages every channel of a multi-channel buffer", () => {
  const mono = mixdownToMono(fakeAudioBuffer([[0.6], [0.3], [0]]));
  assert.ok(Math.abs(mono[0] - 0.3) < 1e-6);
});

test("mixdownToMono returns a Float32Array of the source length", () => {
  const mono = mixdownToMono(fakeAudioBuffer([[1, 2, 3, 4]]));
  assert.ok(mono instanceof Float32Array);
  assert.equal(mono.length, 4);
});

// --- resampleLinear --------------------------------------------------------

test("resampleLinear returns the input when the rates match", () => {
  const samples = Float32Array.from([1, 2, 3]);
  assert.equal(resampleLinear(samples, 16000, 16000), samples);
});

test("resampleLinear returns an empty buffer for empty input", () => {
  assert.equal(resampleLinear(new Float32Array(0), 48000, 16000).length, 0);
});

test("resampleLinear shrinks a 48 kHz buffer to a third at 16 kHz", () => {
  const samples = new Float32Array(4800);
  const out = resampleLinear(samples, 48000, 16000);
  assert.equal(out.length, 1600);
});

test("resampleLinear preserves a constant signal", () => {
  const flat = new Float32Array(480).fill(0.25);
  const out = resampleLinear(flat, 48000, 16000);
  assert.equal(out.length, 160);
  for (const value of out) assert.ok(Math.abs(value - 0.25) < 1e-6);
});

test("resampleLinear interpolates between neighbouring samples", () => {
  // A ramp from 0 to 1 sampled 4 times, resampled to 2 samples.
  const ramp = Float32Array.from([0, 0.5, 1, 1]);
  const out = resampleLinear(ramp, 4, 2);
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0] - 0) < 1e-6);
  assert.ok(Math.abs(out[1] - 1) < 1e-6);
});

test("resampleLinear never reads past the end of the buffer", () => {
  const out = resampleLinear(Float32Array.from([1, 2, 3]), 3, 7);
  assert.equal(out.length, 7);
  for (const value of out) assert.ok(Number.isFinite(value));
});

// --- pickMimeType ----------------------------------------------------------

test("pickMimeType returns an empty string when MediaRecorder is unavailable", () => {
  assert.equal(pickMimeType(), "");
});

test("pickMimeType prefers opus in webm when supported", () => {
  globalThis.MediaRecorder = { isTypeSupported: (type) => type.startsWith("audio/webm") };
  assert.equal(pickMimeType(), "audio/webm;codecs=opus");
});

test("pickMimeType falls back to mp4 for Safari-style support", () => {
  globalThis.MediaRecorder = { isTypeSupported: (type) => type.startsWith("audio/mp4") };
  assert.equal(pickMimeType(), "audio/mp4");
});

test("pickMimeType returns an empty string when nothing is supported", () => {
  globalThis.MediaRecorder = { isTypeSupported: () => false };
  assert.equal(pickMimeType(), "");
});

// --- model download progress -----------------------------------------------

test("aggregateProgress sums the per-file byte counters", () => {
  const files = new Map([
    ["config.json", { loaded: 500, total: 500 }],
    ["model.onnx", { loaded: 30_000_000, total: 60_000_000 }],
  ]);
  const progress = aggregateProgress(files);

  assert.equal(progress.loaded, 30_000_500);
  assert.equal(progress.total, 60_000_500);
  assert.ok(Math.abs(progress.fraction - 0.4999) < 0.001);
});

test("aggregateProgress reports nothing for an empty download", () => {
  assert.deepEqual(aggregateProgress(new Map()), { loaded: 0, total: 0, fraction: 0 });
});

test("aggregateProgress never exceeds 100%", () => {
  const files = new Map([["model.onnx", { loaded: 999, total: 100 }]]);
  assert.equal(aggregateProgress(files).fraction, 1);
});

test("mergeProgress ignores events that carry no byte counts", () => {
  const files = new Map();
  assert.equal(mergeProgress(files, { status: "done", file: "model.onnx" }), null);
  assert.equal(mergeProgress(files, { status: "progress" }), null);
  assert.equal(mergeProgress(files, { status: "progress", file: "x", loaded: 1 }), null);
  assert.equal(mergeProgress(files, { status: "progress", file: "x", loaded: 1, total: 0 }), null);
  assert.equal(mergeProgress(files, undefined), null);
  assert.equal(files.size, 0, "nothing should be recorded from an unusable event");
});

test("mergeProgress folds successive events for the same file", () => {
  const files = new Map();
  mergeProgress(files, { status: "progress", file: "m.onnx", loaded: 10, total: 100 });
  const second = mergeProgress(files, { status: "progress", file: "m.onnx", loaded: 40, total: 100 });

  assert.equal(second.loaded, 40);
  assert.equal(second.fraction, 0.4);
  assert.equal(files.size, 1, "the same file must not be counted twice");
});

test("a file counter that restarts does not move the bar backwards", () => {
  const files = new Map();
  mergeProgress(files, { status: "progress", file: "m.onnx", loaded: 80, total: 100 });
  const after = mergeProgress(files, { status: "progress", file: "m.onnx", loaded: 5, total: 100 });

  assert.equal(after.loaded, 80);
});

test("new files joining the download do not shrink the reported total", () => {
  const files = new Map();
  mergeProgress(files, { status: "progress", file: "a.onnx", loaded: 50, total: 100 });
  const withSecond = mergeProgress(files, {
    status: "progress", file: "b.onnx", loaded: 0, total: 100,
  });

  assert.equal(withSecond.total, 200);
  assert.equal(withSecond.loaded, 50);
});

test("model state starts idle and listeners fire immediately", () => {
  assert.equal(getModelState().status, "idle");

  const seen = [];
  const unsubscribe = onModelState((state) => seen.push(state.status));
  assert.deepEqual(seen, ["idle"], "a listener is called with the current state at once");

  unsubscribe();
});

test("unsubscribed listeners stop receiving updates", () => {
  const seen = [];
  const unsubscribe = onModelState(() => seen.push(1));
  const before = seen.length;
  unsubscribe();
  assert.equal(seen.length, before);
});

test("prewarming is skipped when the connection asks to save data", () => {
  assert.equal(prewarmIsAllowed({ saveData: true }), false);
  assert.equal(prewarmIsAllowed({ saveData: false }), true);
  assert.equal(prewarmIsAllowed(undefined), true, "unknown connections get the download");
  assert.equal(prewarmIsAllowed({}), true);
});
