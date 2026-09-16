// tests/timer.test.js
// Phase math and the timer controller. Wall-clock behaviour is exercised with
// the test runner's fake clock so the assertions are deterministic.

import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { installFakeStorage } from "./helpers/env.js";

installFakeStorage();
const store = await import("../src/store.js");
const timer = await import("../src/timer.js");

// A 5-second lesson: one real phase followed by two empty ones, so tests can
// run the clock to completion without thousands of interval callbacks.
function useShortLesson() {
  store.setPhaseSeconds("warmup", 5);
  store.setPhaseSeconds("main", 0);
  store.setPhaseSeconds("wrapup", 0);
}

// Phase durations live in the store, so they must be restored between tests.
function useDefaultLesson() {
  store.setPhaseSeconds("warmup", 600);
  store.setPhaseSeconds("main", 2400);
  store.setPhaseSeconds("wrapup", 600);
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setInterval"] });
  mock.timers.setTime(1_700_000_000_000);
  useDefaultLesson();
  timer.stopTicking();
  timer.resetTimer();
});

afterEach(() => {
  timer.stopTicking();
  mock.timers.reset();
  store.flushPersist();
});

// --- formatClock -----------------------------------------------------------

test("formatClock renders mm:ss and pads seconds", () => {
  assert.equal(timer.formatClock(0), "0:00");
  assert.equal(timer.formatClock(9_000), "0:09");
  assert.equal(timer.formatClock(59_000), "0:59");
  assert.equal(timer.formatClock(60_000), "1:00");
  assert.equal(timer.formatClock(3_599_000), "59:59");
  assert.equal(timer.formatClock(3_600_000), "60:00");
});

test("formatClock rounds to the nearest second and never goes negative", () => {
  assert.equal(timer.formatClock(59_400), "0:59");
  assert.equal(timer.formatClock(59_600), "1:00");
  assert.equal(timer.formatClock(-5_000), "0:00");
});

// --- phase math ------------------------------------------------------------

test("totalMs sums every phase", () => {
  assert.equal(timer.totalMs(store.getState().timer), 3_600_000);
  useShortLesson();
  assert.equal(timer.totalMs(store.getState().timer), 5_000);
});

test("phaseInfo walks through the phases at their boundaries", () => {
  const { timer: t } = store.getState();

  const start = timer.phaseInfo(t, 0);
  assert.equal(start.index, 0);
  assert.equal(start.phase.id, "warmup");
  assert.equal(start.phaseRemainingMs, 600_000);
  assert.equal(start.finished, false);

  const atMain = timer.phaseInfo(t, 600_000);
  assert.equal(atMain.index, 1);
  assert.equal(atMain.phase.id, "main");
  assert.equal(atMain.phaseElapsedMs, 0);
  assert.equal(atMain.phaseRemainingMs, 2_400_000);

  const atWrapup = timer.phaseInfo(t, 600_000 + 2_400_000);
  assert.equal(atWrapup.index, 2);
  assert.equal(atWrapup.phase.id, "wrapup");
  assert.equal(atWrapup.phaseElapsedMs, 0);
});

test("phaseInfo reports fractions within the current phase", () => {
  const { timer: t } = store.getState();
  const half = timer.phaseInfo(t, 300_000);

  assert.equal(half.phaseFraction, 0.5);
  assert.equal(half.totalFraction, 300_000 / 3_600_000);
  assert.equal(half.finished, false);
});

test("phaseInfo clamps past the end and reports finished", () => {
  const { timer: t } = store.getState();

  const done = timer.phaseInfo(t, 3_600_000);
  assert.equal(done.finished, true);
  assert.equal(done.index, 2);
  assert.equal(done.phaseElapsedMs, 600_000);
  assert.equal(done.phaseFraction, 1);

  const over = timer.phaseInfo(t, 9_999_999);
  assert.equal(over.finished, true);
  assert.equal(over.totalElapsedMs, 3_600_000);
});

test("phaseInfo clamps a negative elapsed time to the start", () => {
  const { timer: t } = store.getState();
  const info = timer.phaseInfo(t, -1000);
  assert.equal(info.index, 0);
  assert.equal(info.totalElapsedMs, 0);
});

// --- controller ------------------------------------------------------------

test("elapsedNow is 0 before the first start", () => {
  assert.equal(timer.elapsedNow(store.getState().timer), 0);
});

test("start then pause commits the wall-clock elapsed time", () => {
  timer.startTimer();
  assert.equal(store.getState().timer.running, true);

  mock.timers.tick(5_000);
  timer.pauseTimer();

  const t = store.getState().timer;
  assert.equal(t.running, false);
  assert.equal(t.elapsedMs, 5_000);
});

test("pausing twice does not double-count", () => {
  timer.startTimer();
  mock.timers.tick(4_000);
  timer.pauseTimer();
  timer.pauseTimer();
  assert.equal(store.getState().timer.elapsedMs, 4_000);
});

test("resuming accumulates rather than replacing elapsed time", () => {
  timer.startTimer();
  mock.timers.tick(4_000);
  timer.pauseTimer();

  mock.timers.tick(60_000); // time passing while paused must not count
  timer.startTimer();
  mock.timers.tick(3_000);
  timer.pauseTimer();

  assert.equal(store.getState().timer.elapsedMs, 7_000);
});

test("elapsedNow advances live while running", () => {
  timer.startTimer();
  mock.timers.tick(2_500);
  assert.equal(timer.elapsedNow(store.getState().timer), 2_500);
  timer.pauseTimer();
});

test("starting an already-running timer is a no-op", () => {
  timer.startTimer();
  const startedAt = store.getState().timer.startedAt;
  mock.timers.tick(1_000);
  timer.startTimer();
  assert.equal(store.getState().timer.startedAt, startedAt);
  timer.pauseTimer();
});

test("reset clears elapsed time and stops the timer", () => {
  timer.startTimer();
  mock.timers.tick(3_000);
  timer.resetTimer();

  const t = store.getState().timer;
  assert.equal(t.elapsedMs, 0);
  assert.equal(t.running, false);
  assert.equal(t.startedAt, 0);
});

test("a running timer stops itself exactly at the total", () => {
  useShortLesson();
  timer.startTimer();
  mock.timers.tick(5_000);

  const t = store.getState().timer;
  assert.equal(t.running, false);
  assert.equal(t.elapsedMs, 5_000);
  assert.equal(timer.phaseInfo(t, timer.elapsedNow(t)).finished, true);
});

test("a finished timer cannot be restarted until it is reset", () => {
  useShortLesson();
  timer.startTimer();
  mock.timers.tick(5_000);

  timer.startTimer();
  assert.equal(store.getState().timer.running, false);

  timer.resetTimer();
  timer.startTimer();
  assert.equal(store.getState().timer.running, true);
  timer.pauseTimer();
});

test("setPhaseMinutes converts minutes to seconds, clamped at zero", () => {
  timer.setPhaseMinutes("main", 25);
  assert.equal(store.getState().timer.phases.find((p) => p.id === "main").seconds, 1_500);

  timer.setPhaseMinutes("main", -5);
  assert.equal(store.getState().timer.phases.find((p) => p.id === "main").seconds, 0);
});

test("setPhaseMinutes treats empty input as zero rather than NaN", () => {
  timer.setPhaseMinutes("main", "");
  const seconds = store.getState().timer.phases.find((p) => p.id === "main").seconds;
  assert.equal(Number.isNaN(seconds), false);
  assert.equal(seconds, 0);
});

test("stopTicking halts further ticks", () => {
  timer.startTimer();
  mock.timers.tick(1_000);
  timer.stopTicking();

  const before = store.getState().timer.tickAt;
  mock.timers.tick(5_000);
  assert.equal(store.getState().timer.tickAt, before);
  timer.pauseTimer();
});
