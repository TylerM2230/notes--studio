// tests/timeviews.test.js
// The pure parts of the gauges: block-to-phase mapping and the stepped cone
// geometry the hourglass is built from. The painting itself needs a DOM and is
// covered by the browser smoke test.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TIME_STYLES, DEFAULT_TIME_STYLE, isTimeStyle,
  phaseIndexForBlock, phaseColorVar, steppedCone, ringHeadAngle, minuteOf,
  BLOCK_COUNT, BLOCK_COLUMNS,
} from "../src/timeviews.js";

const LESSON = [
  { id: "warmup", label: "Warm Up", seconds: 600 },
  { id: "main", label: "Main Activity", seconds: 2400 },
  { id: "wrapup", label: "Wrap-up", seconds: 600 },
];

test("every style has an id, a label, and a hint", () => {
  for (const style of TIME_STYLES) {
    assert.ok(style.id.length > 0);
    assert.ok(style.label.length > 0);
    assert.ok(style.hint.length > 0);
  }
});

test("style ids are unique and include the default", () => {
  const ids = TIME_STYLES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(DEFAULT_TIME_STYLE));
});

test("isTimeStyle accepts only known ids", () => {
  assert.equal(isTimeStyle("blocks"), true);
  assert.equal(isTimeStyle("nope"), false);
  assert.equal(isTimeStyle(undefined), false);
});

// --- block classification --------------------------------------------------

test("the meter is a whole grid", () => {
  assert.equal(BLOCK_COUNT % BLOCK_COLUMNS, 0);
});

test("blocks are grouped into phases in proportion", () => {
  const counts = [0, 0, 0];
  for (let i = 0; i < BLOCK_COUNT; i++) counts[phaseIndexForBlock(i, BLOCK_COUNT, LESSON)]++;

  // 10 / 40 / 10 minutes out of 60 blocks.
  assert.deepEqual(counts, [10, 40, 10]);
});

test("block phases follow the configured lesson length", () => {
  const half = [
    { id: "warmup", label: "Warm Up", seconds: 1800 },
    { id: "main", label: "Main Activity", seconds: 1800 },
  ];
  const counts = [0, 0];
  for (let i = 0; i < BLOCK_COUNT; i++) counts[phaseIndexForBlock(i, BLOCK_COUNT, half)]++;
  assert.deepEqual(counts, [30, 30]);
});

test("a single phase owns every block", () => {
  const one = [{ id: "main", label: "Main", seconds: 600 }];
  for (let i = 0; i < BLOCK_COUNT; i++) {
    assert.equal(phaseIndexForBlock(i, BLOCK_COUNT, one), 0);
  }
});

test("block phases degrade gracefully without usable phases", () => {
  assert.equal(phaseIndexForBlock(0, BLOCK_COUNT, []), 0);
  assert.equal(phaseIndexForBlock(0, BLOCK_COUNT, undefined), 0);
  assert.equal(phaseIndexForBlock(0, BLOCK_COUNT, [{ id: "x", seconds: 0 }]), 0);
});

test("every block maps to a real phase index", () => {
  for (let i = 0; i < BLOCK_COUNT; i++) {
    const index = phaseIndexForBlock(i, BLOCK_COUNT, LESSON);
    assert.ok(index >= 0 && index < LESSON.length, `block ${i} mapped to ${index}`);
  }
});

test("phase colours resolve to themed custom properties", () => {
  assert.equal(phaseColorVar("main"), "var(--phase-main, var(--accent))");
  assert.equal(phaseColorVar(undefined), "var(--accent)");
});

// --- hourglass geometry ----------------------------------------------------

function pointsOf(path) {
  return path
    .replace(/^M/, "")
    .replace(/Z$/, "")
    .split("L")
    .map((pair) => pair.split(" ").map(Number));
}

test("a cone pointing down starts wide and ends at a point", () => {
  const points = pointsOf(steppedCone({ width: 80, height: 40, y: 0, steps: 4, pointDown: true }));
  const xs = points.map(([x]) => x);

  assert.equal(Math.min(...xs), 0, "the widest row reaches the left edge");
  assert.equal(Math.max(...xs), 80, "the widest row reaches the right edge");
  assert.ok(points.some(([x]) => x === 40), "the apex sits on the centre line");
});

test("a cone pointing up ends wide", () => {
  const points = pointsOf(steppedCone({ width: 80, height: 40, y: 10, steps: 4, pointDown: false }));
  const widest = points.filter(([x]) => x === 0 || x === 80);

  assert.ok(widest.length >= 2, "the bottom row reaches both edges");
  assert.ok(widest.every(([, y]) => y === 50), "and it is the bottom row");
});

test("the cone is offset by its y position", () => {
  const points = pointsOf(steppedCone({ width: 80, height: 40, y: 100, steps: 2, pointDown: true }));
  assert.equal(Math.min(...points.map(([, y]) => y)), 100);
  assert.equal(Math.max(...points.map(([, y]) => y)), 140);
});

test("the cone steps rather than drawing a straight edge", () => {
  const points = pointsOf(steppedCone({ width: 80, height: 40, y: 0, steps: 6, pointDown: true }));
  const rows = new Set(points.map(([, y]) => y));
  assert.equal(rows.size, 7, "a staircase with 6 steps has 7 distinct rows");
});

// --- ring geometry ---------------------------------------------------------

test("the head starts at the top of a full ring", () => {
  assert.equal(ringHeadAngle(1), 360);
  assert.equal(ringHeadAngle(1) % 360, 0, "360 and 0 are the same position");
});

test("the head sits halfway round at half time", () => {
  assert.equal(ringHeadAngle(0.5), 180);
  assert.equal(ringHeadAngle(0.25), 90);
});

test("the head tracks the arc's far end, never past it", () => {
  assert.equal(ringHeadAngle(0), 0);
  assert.equal(ringHeadAngle(-3), 0);
  assert.equal(ringHeadAngle(4), 360);
});

// --- tick detection --------------------------------------------------------

test("minuteOf counts consumed minutes, not elapsed fractions", () => {
  assert.equal(minuteOf(0), 0);
  assert.equal(minuteOf(0.5), 30);
  assert.equal(minuteOf(59 / 60), 59);
  assert.equal(minuteOf(1), 60);
});

test("minuteOf clamps out-of-range input", () => {
  assert.equal(minuteOf(-1), 0);
  assert.equal(minuteOf(2), 60);
});
