// timeviews.js
// Ways of showing the same number.
//
// The clock text always says exactly how long is left; its job is precision. A
// gauge has a different job: to be read at a glance, without arithmetic. That
// is a pre-attentive judgement — how much of the shape is still filled — so
// each view here is judged on how quickly the *area* of the remaining thing
// can be estimated, not on how much detail it carries.
//
// Every view is driven by the same two numbers, recomputed per frame by the
// interpolation loop:
//   elapsedFraction    0 → 1  (how much of the lesson has gone)
//   remainingFraction  1 → 0  (how much is left)
//
// A view also declares how it wants to sit next to the clock text: `overlay`
// when its middle is empty (the ring), `stacked` when it is not (the meter and
// the hourglass, which would otherwise put text on top of their own contents).

import { el, svgEl } from "./dom.js";

export const TIME_STYLES = [
  {
    id: "ring",
    label: "Progress ring",
    hint: "A calm arc that drains. Precise, and quiet enough to ignore.",
  },
  {
    id: "blocks",
    label: "Minute meter",
    hint: "One block per minute, coloured by phase. Count what is left at a glance.",
  },
  {
    id: "hourglass",
    label: "Hourglass",
    hint: "Sand drains from one chamber into the other. Evocative, less exact.",
  },
];

export const DEFAULT_TIME_STYLE = "ring";

export function isTimeStyle(id) {
  return TIME_STYLES.some((style) => style.id === id);
}

// Phase colours live in CSS so both the views and the phase chips read from
// one source. An unknown phase falls back to the accent.
export function phaseColorVar(phaseId) {
  return phaseId ? `var(--phase-${phaseId}, var(--accent))` : "var(--accent)";
}

// --- helpers ---------------------------------------------------------------

export const BLOCK_COUNT = 60;
export const BLOCK_COLUMNS = 12;

// Which phase a given block belongs to, by proportion. The default lesson is
// 10/40/10 minutes, so this yields 10 sky blocks, 40 mint, then 10 pink.
export function phaseIndexForBlock(index, total, phases) {
  if (!Array.isArray(phases) || phases.length === 0) return 0;
  const sum = phases.reduce((acc, p) => acc + p.seconds, 0);
  if (sum <= 0) return 0;

  const position = ((index + 0.5) / total) * sum;
  let cursor = 0;
  for (let i = 0; i < phases.length; i++) {
    cursor += phases[i].seconds;
    if (position < cursor) return i;
  }
  return phases.length - 1;
}

// Time passes continuously, but a lesson is counted in minutes. These views
// interpolate the continuous part and punch the discrete part: the fill level
// glides, and the moment a minute is consumed gets a hit of feedback you can
// feel without looking. That is the whole trick — LERP the value, snap the
// event.
const MINUTES = 60;

export function minuteOf(elapsedFraction) {
  return Math.floor(Math.min(1, Math.max(0, elapsedFraction)) * MINUTES + 1e-9);
}

// Restarts a CSS animation on a node. Forcing a reflow is what makes the
// second punch as visible as the first.
export function punch(node, className = "is-ticking") {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
  node.addEventListener("animationend", () => node.classList.remove(className), { once: true });
}

// Fires `onTick` when the displayed minute changes. The first value is not a
// tick: nothing was consumed to get there.
export function createTicker(onTick) {
  let last = null;
  return (elapsedFraction) => {
    const minute = minuteOf(elapsedFraction);
    if (last !== null && minute !== last) onTick(minute);
    last = minute;
  };
}

// A staircase polygon, so the glass reads as pixel art rather than as a smooth
// vector triangle. `inset` narrows with y for a cone pointing down, and widens
// for one pointing up.
export function steppedCone({ width, height, y, steps, pointDown }) {
  const halfWidth = width / 2;
  const stepHeight = height / steps;
  const left = [];
  const right = [];

  for (let i = 0; i <= steps; i++) {
    const inset = pointDown ? (halfWidth * i) / steps : (halfWidth * (steps - i)) / steps;
    const rowY = y + i * stepHeight;
    left.push([inset, rowY]);
    right.push([width - inset, rowY]);
  }

  const points = [...left, ...right.reverse()];
  return `M${points.map(([x, py]) => `${x} ${py}`).join("L")}Z`;
}

// --- progress ring ---------------------------------------------------------

// The arc always begins at twelve o'clock and runs clockwise for however much
// is left, so its far end — where the head marker sits — is `remaining` of the
// way round. Pure, so the geometry can be checked without a browser.
export function ringHeadAngle(remainingFraction) {
  const remaining = Math.min(1, Math.max(0, remainingFraction));
  return 360 * remaining;
}

function createRing() {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  // `transform` must be a plain attribute here. SVG's three-argument
  // rotate() is not valid CSS, so putting it in `style` silently does nothing
  // and the arc starts at three o'clock instead of twelve.
  const fill = svgEl("circle", {
    class: "ring-fill",
    cx: 60, cy: 60, r: radius,
    transform: "rotate(-90 60 60)",
    style: {
      strokeDasharray: circumference,
      strokeDashoffset: circumference,
    },
  });

  // The arc always starts at twelve o'clock and retreats anticlockwise as time
  // runs out, so its far end is the edge of what is left. A chunky marker sits
  // on that edge to give the countdown a moving part to watch.
  const head = svgEl("g", { class: "ring-head-group" },
    svgEl("rect", { class: "ring-head", x: 60 - 4.5, y: 8 - 4.5, width: 9, height: 9 })
  );

  const element = svgEl("svg", { class: "ring", viewBox: "0 0 120 120", "aria-hidden": "true" },
    svgEl("circle", { class: "ring-track", cx: 60, cy: 60, r: radius }),
    fill,
    head
  );

  const tick = createTicker(() => punch(element));

  return {
    id: "ring",
    layout: "overlay",
    element,
    paint({ remainingFraction, elapsedFraction }) {
      const remaining = Math.min(1, Math.max(0, remainingFraction));
      fill.style.strokeDashoffset = String(circumference * (1 - remaining));
      head.setAttribute("transform", `rotate(${ringHeadAngle(remaining)} 60 60)`);
      tick(elapsedFraction);
    },
  };
}

// --- minute meter ----------------------------------------------------------

function createBlocks(phases) {
  const blocks = [];
  const element = el("div", {
    class: "meter",
    style: { "--meter-columns": BLOCK_COLUMNS },
    role: "img",
    "aria-label": "Lesson progress",
  });

  for (let i = 0; i < BLOCK_COUNT; i++) {
    const phase = phases[phaseIndexForBlock(i, BLOCK_COUNT, phases)];
    const block = el("span", {
      class: "meter-block",
      style: { "--phase-color": phaseColorVar(phase?.id) },
    }, el("span", { class: "meter-fill" }));
    blocks.push(block);
    element.appendChild(block);
  }

  let spent = -1;

  return {
    id: "blocks",
    layout: "stacked",
    element,
    paint({ elapsedFraction }) {
      const exact = Math.min(1, Math.max(0, elapsedFraction)) * BLOCK_COUNT;
      const whole = Math.floor(exact);

      // This runs every frame, so only touch the blocks whose state changed.
      if (whole !== spent) {
        for (let i = 0; i < BLOCK_COUNT; i++) {
          blocks[i].classList.toggle("is-spent", i < whole);
          blocks[i].classList.toggle("is-current", i === whole && whole < BLOCK_COUNT);
        }
        // The block that was just consumed is the one that punches. This is
        // deliberately not interpolated: a minute is an event, not a value.
        const consumed = blocks[spent];
        if (consumed) punch(consumed);
        spent = whole;
      }

      // The block being consumed fills from the bottom, giving the meter
      // sub-minute resolution instead of a step once a minute.
      if (whole < BLOCK_COUNT) {
        blocks[whole].style.setProperty("--fill", `${((exact - whole) * 100).toFixed(2)}%`);
      }
    },
  };
}

// --- hourglass -------------------------------------------------------------

export const HOURGLASS = { width: 84, chamber: 46, gap: 12, steps: 7, neck: 3.5 };

function createHourglass() {
  const { width, chamber, gap, steps, neck: neckWidth } = HOURGLASS;
  const totalHeight = chamber * 2 + gap;

  const glassTop = steppedCone({ width, height: chamber, y: 0, steps, pointDown: true });
  const glassBottom = steppedCone({
    width, height: chamber, y: chamber + gap, steps, pointDown: false,
  });

  // Unique ids: two hourglasses in one document would clip to the wrong shape.
  const clipTop = svgEl("clipPath", { id: "hourglass-top" }, svgEl("path", { d: glassTop }));
  const clipBottom = svgEl("clipPath", { id: "hourglass-bottom" }, svgEl("path", { d: glassBottom }));

  const topSand = svgEl("rect", { class: "hourglass-sand", x: 0, y: 0, width, height: 0 });
  const bottomSand = svgEl("rect", {
    class: "hourglass-sand", x: 0, y: chamber + gap, width, height: 0,
  });
  // The waist that joins the two chambers. Without it the cones float apart.
  const neckX = width / 2;
  const neck = svgEl("path", {
    class: "hourglass-glass",
    d: `M${neckX - neckWidth} ${chamber} L${neckX - neckWidth} ${chamber + gap} ` +
       `M${neckX + neckWidth} ${chamber} L${neckX + neckWidth} ${chamber + gap}`,
  });

  // Grains, not a solid thread: discrete falling pixels read as sand, and they
  // cost nothing to animate because CSS runs them off the main thread.
  const grains = [0, 1, 2, 3, 4].map((i) =>
    svgEl("rect", {
      class: "hourglass-grain",
      x: neckX - 1,
      y: chamber,
      width: 2,
      height: 3,
      style: { animationDelay: `${i * 180}ms` },
    })
  );

  const element = svgEl("svg", {
    class: "hourglass",
    viewBox: `0 0 ${width} ${totalHeight}`,
    role: "img",
    "aria-label": "Lesson progress",
  },
    svgEl("defs", {}, clipTop, clipBottom),
    svgEl("g", { "clip-path": "url(#hourglass-top)" }, topSand),
    svgEl("g", { "clip-path": "url(#hourglass-bottom)" }, bottomSand),
    ...grains,
    neck,
    svgEl("path", { class: "hourglass-glass", d: glassTop }),
    svgEl("path", { class: "hourglass-glass", d: glassBottom })
  );

  const tick = createTicker(() => punch(element));
  let running = null;

  return {
    id: "hourglass",
    layout: "stacked",
    element,
    paint({ elapsedFraction, remainingFraction, running: isRunning }) {
      const remaining = Math.min(1, Math.max(0, remainingFraction));

      // Sand drains downward, so the top level drops: the fill stays anchored
      // to the floor of the top chamber and its height is what changes.
      const topHeight = chamber * remaining;
      topSand.setAttribute("y", String(chamber - topHeight));
      topSand.setAttribute("height", String(topHeight));

      const bottomHeight = chamber * (1 - remaining);
      bottomSand.setAttribute("y", String(chamber + gap + (chamber - bottomHeight)));
      bottomSand.setAttribute("height", String(bottomHeight));

      if (running !== isRunning) {
        running = isRunning;
        element.classList.toggle("is-running", Boolean(isRunning));
      }

      tick(elapsedFraction);
    },
  };
}

// --- factory ---------------------------------------------------------------

export function createTimeView(style, phases) {
  switch (style) {
    case "blocks":
      return createBlocks(phases);
    case "hourglass":
      return createHourglass();
    default:
      return createRing();
  }
}
