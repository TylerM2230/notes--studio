// tests/speech.test.js
// The pure audio helpers behind Whisper transcription. The recording and
// model-loading paths need a real browser and are covered by the smoke test.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mixdownToMono, resampleLinear, pickMimeType } from "../src/speech.js";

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
