// smooth.js
// Frame-driven interpolation (LERP) for values that change continuously.
//
// A CSS transition animates BETWEEN two states; it cannot follow a value that
// keeps moving. The lesson timer is exactly that value: it advances every
// frame, but the store only notifies four times a second, so anything bound
// straight to it visibly steps. This module eases a displayed value toward a
// target that may itself be moving, and it is driven per animation frame.
//
// Deliberately not used for button presses, hover states, or menus. Those are
// discrete state changes, and easing them would make the interface feel soft
// rather than mechanical.

const FRAME_MS = 1000 / 60;

// A backgrounded tab stops firing frames; on return, one huge delta must not
// teleport the value. Clamping keeps the catch-up quick but still eased.
const MAX_STEP_MS = 100;

// `apply` receives a plain `{ key: value }` object of the currently displayed
// values. The object is reused between frames — read it synchronously, do not
// hold on to it.
export function createSmoother(apply, options = {}) {
  const {
    rate = 0.22,
    epsilon = 0.00005,
    requestFrame = (fn) => requestAnimationFrame(fn),
    cancelFrame = (id) => cancelAnimationFrame(id),
    now = () => performance.now(),
    reducedMotion = prefersReducedMotion(),
  } = options;

  const values = new Map();
  const snapshot = {}; // reused each frame, so `apply` must read it synchronously
  let frameId = null;
  let lastTime = 0;
  let retargeted = false;
  let applying = false;

  function runApply() {
    for (const [key, entry] of values) snapshot[key] = entry.value;
    applying = true;
    try {
      apply(snapshot);
    } finally {
      applying = false;
    }
  }

  function frame(timestamp) {
    const delta = Math.min(timestamp - lastTime, MAX_STEP_MS);
    lastTime = timestamp;

    // Exponential smoothing, corrected for the real frame interval so the
    // motion feels identical at 60Hz and 120Hz.
    const alpha = 1 - Math.pow(1 - rate, delta / FRAME_MS);

    let settled = true;
    for (const entry of values.values()) {
      const gap = entry.target - entry.value;
      if (Math.abs(gap) <= epsilon) {
        entry.value = entry.target;
      } else {
        entry.value += gap * alpha;
        settled = false;
      }
    }

    retargeted = false;
    runApply();
    frameId = null;

    // `apply` may retarget (a running timer does this every frame), so the
    // decision to continue has to come after it runs.
    if (!settled || retargeted) schedule();
  }

  function schedule() {
    if (frameId !== null) return;
    // Prime the clock here rather than special-casing the first frame. The rAF
    // timestamp and `now()` share an origin, so the first delta is a real one
    // and easing covers the same distance at any frame rate.
    if (lastTime === 0) lastTime = now();
    frameId = requestFrame(frame);
  }

  return {
    // Eases `key` toward `target` over the coming frames. A key seen for the
    // first time is placed at its target instead, so nothing animates up from
    // zero on first paint.
    to(key, target) {
      const entry = values.get(key);
      if (!entry) {
        values.set(key, { value: target, target });
        retargeted = true;
        if (applying) schedule();
        else runApply();
        return;
      }

      // Reduced motion is not a slower animation, it is no animation: place
      // the value and paint once.
      if (reducedMotion) {
        entry.value = target;
        entry.target = target;
        retargeted = true;
        if (!applying) runApply();
        return;
      }

      entry.target = target;
      retargeted = true;
      schedule();
    },

    // Places `key` at `target` immediately — for jumps that should read as
    // instant, such as a reset or a restored session.
    snap(key, target) {
      const entry = values.get(key);
      if (entry) {
        entry.value = target;
        entry.target = target;
      } else {
        values.set(key, { value: target, target });
      }
      if (!applying) runApply();
    },

    get(key) {
      return values.get(key)?.value ?? 0;
    },

    isRunning() {
      return frameId !== null;
    },

    stop() {
      if (frameId !== null) cancelFrame(frameId);
      frameId = null;
      lastTime = 0;
    },
  };
}

export function prefersReducedMotion() {
  return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}
