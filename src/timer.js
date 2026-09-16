// timer.js
// Phase math plus a wall-clock driven timer controller.
//
// Correctness notes:
//   - Time is derived from `Date.now()`, not from counting ticks, so the
//     timer stays accurate when the tab is backgrounded or the interval is
//     throttled by the browser.
//   - `elapsedMs` is the committed elapsed time; while running, `startedAt`
//     marks when the current run began. `elapsedNow()` combines the two.

import { getState, patchTimer, setPhaseSeconds } from "./store.js";

const TICK_MS = 250;

let intervalId = null;

export function totalMs(timer) {
  return timer.phases.reduce((sum, p) => sum + p.seconds * 1000, 0);
}

export function elapsedNow(timer, now = Date.now()) {
  return timer.elapsedMs + (timer.running ? now - timer.startedAt : 0);
}

// Returns timing information for the phase containing `elapsedMs`.
export function phaseInfo(timer, elapsedMs) {
  const total = totalMs(timer);
  const clamped = Math.min(Math.max(elapsedMs, 0), total);
  let cursor = 0;

  for (let i = 0; i < timer.phases.length; i++) {
    const phase = timer.phases[i];
    const end = cursor + phase.seconds * 1000;
    if (clamped < end || i === timer.phases.length - 1) {
      const phaseElapsedMs = Math.min(clamped - cursor, phase.seconds * 1000);
      return {
        index: i,
        phase,
        phaseElapsedMs,
        phaseRemainingMs: phase.seconds * 1000 - phaseElapsedMs,
        phaseFraction:
          phase.seconds > 0 ? phaseElapsedMs / (phase.seconds * 1000) : 0,
        total,
        totalElapsedMs: clamped,
        totalFraction: total > 0 ? clamped / total : 0,
        finished: clamped >= total,
      };
    }
    cursor = end;
  }

  // Unreachable when `phases` is non-empty, but kept for safety.
  return {
    index: 0,
    phase: timer.phases[0],
    phaseElapsedMs: 0,
    phaseRemainingMs: timer.phases[0]?.seconds * 1000 ?? 0,
    phaseFraction: 0,
    total,
    totalElapsedMs: 0,
    totalFraction: 0,
    finished: true,
  };
}

// The two fractions the UI animates, derived together so the ring and the
// progress bar can never disagree about how far through the lesson is.
// `ring` counts down (1 → 0 remaining); `progress` counts up (0 → 1 elapsed).
export function fractions(timer, elapsedMs = elapsedNow(timer)) {
  const info = phaseInfo(timer, elapsedMs);
  const remainingMs = Math.max(0, info.total - info.totalElapsedMs);
  return {
    info,
    remainingMs,
    ring: info.total > 0 ? remainingMs / info.total : 0,
    progress: info.totalFraction,
  };
}

export function startTimer() {
  const t = getState().timer;
  if (t.running) return;
  if (elapsedNow(t) >= totalMs(t)) return; // finished; requires a reset first
  patchTimer({ running: true, startedAt: Date.now(), tickAt: Date.now() });
  startTicking();
}

export function pauseTimer() {
  const t = getState().timer;
  if (!t.running) return;
  patchTimer({ running: false, elapsedMs: elapsedNow(t), startedAt: 0, tickAt: 0 });
  stopTicking();
}

export function resetTimer() {
  patchTimer({ running: false, elapsedMs: 0, startedAt: 0, tickAt: 0 });
  stopTicking();
}

export function setPhaseMinutes(phaseId, minutes) {
  const seconds = Math.max(0, Math.round((Number(minutes) || 0) * 60));
  setPhaseSeconds(phaseId, seconds);
}

export function stopTicking() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

function startTicking() {
  if (intervalId) return;
  intervalId = setInterval(tick, TICK_MS);
}

function tick() {
  const t = getState().timer;
  const total = totalMs(t);
  const elapsed = Math.min(elapsedNow(t), total);
  if (elapsed >= total) {
    patchTimer({ running: false, elapsedMs: total, startedAt: 0, tickAt: 0 });
    stopTicking();
    return;
  }
  // `tickAt` is a transient nudge so subscribers re-render and recompute the
  // live elapsed time; the committed `elapsedMs` is only written on pause.
  patchTimer({ tickAt: Date.now() });
}

// mm:ss formatting; a finished timer reads 0:00.
export function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
