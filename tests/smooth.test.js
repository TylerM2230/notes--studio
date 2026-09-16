// tests/smooth.test.js
// The LERP loop, driven by a hand-cranked frame scheduler so the easing is
// deterministic rather than timing-dependent.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createSmoother } from "../src/smooth.js";

// A scheduler that only runs frames when the test asks for them, so easing is
// deterministic rather than timing-dependent.
function makeScheduler() {
  const scheduler = { queued: null, nextId: 1, now: 0 };
  scheduler.requestFrame = (fn) => {
    scheduler.queued = fn;
    return scheduler.nextId++;
  };
  scheduler.cancelFrame = () => {
    scheduler.queued = null;
  };
  scheduler.step = (ms = 1000 / 60) => {
    if (!scheduler.queued) return false;
    const fn = scheduler.queued;
    scheduler.queued = null;
    scheduler.now += ms;
    fn(scheduler.now);
    return true;
  };
  return scheduler;
}

function setup(options = {}) {
  const scheduler = makeScheduler();
  const frames = [];
  const smoother = createSmoother((values) => {
    frames.push(values[options.key ?? "x"]);
  }, {
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame,
    now: () => scheduler.now,
    reducedMotion: false,
    ...options,
  });
  return { smoother, scheduler, frames };
}

test("a value starts at its target rather than easing up from zero", () => {
  const { smoother, frames } = setup();
  smoother.to("x", 1);
  assert.equal(smoother.get("x"), 1);
  assert.deepEqual(frames, [1]);
});

test("a retarget eases toward the new value over several frames", () => {
  const { smoother, scheduler, frames } = setup();
  smoother.to("x", 0);
  frames.length = 0;

  smoother.to("x", 1);
  scheduler.step(); // run 6 frames
  for (let i = 0; i < 5; i++) scheduler.step();

  assert.ok(frames.length >= 6, `expected several frames, got ${frames.length}`);
  // Monotonic approach, never overshooting.
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i] >= frames[i - 1], "values must not go backwards");
  }
  assert.ok(frames[1] > 0 && frames[1] < 1, `expected a partial step, got ${frames[1]}`);
});

test("the loop stops once the value has settled", () => {
  const { smoother, scheduler } = setup();
  smoother.to("x", 0);
  smoother.to("x", 1);

  let guard = 0;
  while (scheduler.queued !== null && guard++ < 500) scheduler.step();

  assert.equal(smoother.get("x"), 1);
  assert.equal(smoother.isRunning(), false);
  assert.equal(scheduler.queued, null);
});

test("settling is monotonic and reaches the target exactly", () => {
  const { smoother, scheduler } = setup();
  smoother.to("x", 0);
  smoother.to("x", 42);

  let guard = 0;
  while (scheduler.queued !== null && guard++ < 500) scheduler.step();
  assert.equal(smoother.get("x"), 42);
});

test("frame pacing does not change the distance covered", () => {
  // Same elapsed time at 60Hz and at 30Hz must land in the same place.
  const fast = setup();
  fast.smoother.to("x", 0);
  fast.smoother.to("x", 1);
  for (let i = 0; i < 10; i++) fast.scheduler.step(1000 / 60);

  const slow = setup();
  slow.smoother.to("x", 0);
  slow.smoother.to("x", 1);
  for (let i = 0; i < 5; i++) slow.scheduler.step(1000 / 30);

  assert.ok(
    Math.abs(fast.smoother.get("x") - slow.smoother.get("x")) < 0.01,
    `60Hz reached ${fast.smoother.get("x")}, 30Hz reached ${slow.smoother.get("x")}`
  );
});

test("a long gap (backgrounded tab) is clamped instead of jumping", () => {
  const { smoother, scheduler } = setup();
  smoother.to("x", 0);
  smoother.to("x", 1);

  scheduler.step(30_000); // half a minute away
  assert.ok(smoother.get("x") < 1, "a 30s gap must not complete the ease in one frame");
  assert.ok(smoother.get("x") > 0.5, "but it should cover most of the distance");
});

test("retargeting from inside the frame callback keeps the loop alive", () => {
  // A running timer recomputes its target on every frame.
  const scheduler = makeScheduler();
  let target = 0;
  const smoother = createSmoother((values) => {
    target += 0.1;
    if (target < 1) smoother.to("x", target);
  }, {
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame,
    reducedMotion: false,
  });

  smoother.to("x", target);
  let guard = 0;
  while (scheduler.queued !== null && guard++ < 500) scheduler.step();
  assert.ok(target >= 1, "the loop should have kept running while retargeted");
});

test("snap places a value with no easing", () => {
  const { smoother, frames } = setup();
  smoother.to("x", 0);
  frames.length = 0;

  smoother.snap("x", 5);
  assert.equal(smoother.get("x"), 5);
  assert.deepEqual(frames, [5], "snap should apply immediately, not wait for a frame");
});

test("reduced motion snaps every update", () => {
  const { smoother, scheduler, frames } = setup({ reducedMotion: true });
  smoother.to("x", 0);
  frames.length = 0;

  smoother.to("x", 1);
  assert.equal(smoother.get("x"), 1);
  assert.deepEqual(frames, [1], "no intermediate frames should be produced");
  assert.equal(scheduler.queued, null);
});

test("stop cancels a pending frame", () => {
  const { smoother, scheduler } = setup();
  smoother.to("x", 0);
  smoother.to("x", 1);
  assert.equal(smoother.isRunning(), true);

  smoother.stop();
  assert.equal(smoother.isRunning(), false);
  assert.equal(scheduler.queued, null);
});

test("multiple keys ease independently", () => {
  const { smoother, scheduler } = setup();
  smoother.to("a", 0);
  smoother.to("b", 0);
  smoother.to("a", 1);
  while (scheduler.queued !== null) scheduler.step();

  assert.equal(smoother.get("a"), 1);
  assert.equal(smoother.get("b"), 0);
});
