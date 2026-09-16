// scripts/smoke.mjs
// End-to-end smoke test: serves the app, drives it in headless Chrome over the
// DevTools protocol, and asserts the behaviours that only exist in a browser —
// the CSS cascade, service-worker registration, focus handling, and the wiring
// between DOM events and the store.
//
//   node scripts/smoke.mjs            # skips cleanly if Chrome is not installed
//   node scripts/smoke.mjs --require  # fails instead of skipping (for CI)
//   CHROME=/path/to/chrome node scripts/smoke.mjs
//
// No dependencies: Node's built-in http server and WebSocket client.

import { createServer } from "node:http";
import { readFile, mkdtemp, rm, readFile as readFileAsync } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const CHROME_CANDIDATES = [
  process.env.CHROME,
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

// --- static server ---------------------------------------------------------

function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith("/")) pathname += "index.html";

    const filePath = join(root, normalize(pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!filePath.startsWith(root)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    try {
      const body = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[extname(filePath)] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    }
  });

  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      resolvePromise({ server, port: server.address().port });
    });
  });
}

// --- chrome ----------------------------------------------------------------

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate.includes("/")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    try {
      const found = execFileSync("which", [candidate], {
        stdio: ["ignore", "pipe", "ignore"],
      })
        .toString()
        .trim();
      if (found) return found;
    } catch {
      // not on PATH; try the next candidate
    }
  }
  return null;
}

async function launchChrome(binary) {
  const profile = await mkdtemp(join(tmpdir(), "lesson-notes-smoke-"));
  const child = spawn(
    binary,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );

  const portFile = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const [port] = (await readFileAsync(portFile, "utf8")).split("\n");
      if (port) return { child, profile, port: Number(port) };
    }
    await sleep(100);
  }
  child.kill();
  throw new Error("Chrome did not expose a DevTools port in time");
}

// --- minimal CDP client ----------------------------------------------------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) || []) {
        listener(message.params);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }

  // Evaluates an expression in the page and returns its value. Wrapped in an
  // async IIFE so awaited expressions (dynamic imports) work.
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression: `(async () => { ${expression} })()`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description || result.exceptionDetails.text
      );
    }
    return result.result.value;
  }

  async waitFor(expression, label, timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.eval(`return Boolean(${expression});`)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${label}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- assertions ------------------------------------------------------------

class Report {
  constructor() {
    this.failures = [];
    this.passed = 0;
  }

  check(name, condition, detail = "") {
    if (condition) {
      this.passed++;
      console.log(`  \u001b[32m✔\u001b[0m ${name}`);
    } else {
      this.failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
      console.log(`  \u001b[31m✖\u001b[0m ${name}${detail ? ` — ${detail}` : ""}`);
    }
  }

  note(message) {
    console.log(`  \u001b[90m·\u001b[0m ${message}`);
  }

  equal(name, actual, expected) {
    this.check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// --- the actual test run ---------------------------------------------------

async function run({ baseUrl, devtoolsPort }) {
  const report = new Report();
  const consoleErrors = [];

  const targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target available");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolvePromise, reject) => {
    ws.addEventListener("open", resolvePromise, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  const cdp = new Cdp(ws);
  cdp.on("Runtime.exceptionThrown", (params) => {
    consoleErrors.push(params.exceptionDetails?.exception?.description || "uncaught exception");
  });
  cdp.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "error") {
      consoleErrors.push(params.args.map((a) => a.value ?? a.description).join(" "));
    }
  });

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  // Never pull the ~75 MB speech model in a test run. Blocking the CDN also
  // exercises the case that matters most: the app must stay usable when the
  // download cannot happen.
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", {
    urls: ["*cdn.jsdelivr.net/*", "*huggingface.co/*", "*hf.co/*"],
  });

  await cdp.send("Page.navigate", { url: baseUrl });
  await cdp.waitFor("document.readyState === 'complete'", "page load");
  await cdp.waitFor("document.querySelector('#app .app')", "the app to mount");
  await sleep(300); // let the first store notification settle

  // -- shell ---------------------------------------------------------------
  console.log("\nShell");
  report.equal(
    "the header shows the app name",
    await cdp.eval("return document.querySelector('.app-title').textContent;"),
    "Lesson Notes"
  );
  report.check(
    "the stylesheet was fetched, not blocked",
    await cdp.eval(
      "return [...document.styleSheets].some(s => (s.href || '').includes('styles.css') && s.cssRules.length > 0);"
    )
  );
  // Palette-agnostic: assert the theme actually paints, not a specific hex.
  const lightBg = await cdp.eval("return getComputedStyle(document.body).backgroundColor;");
  report.check(
    "the page background is painted",
    /^rgb/.test(lightBg) && lightBg !== "rgba(0, 0, 0, 0)",
    lightBg
  );
  report.check(
    "the light theme is light",
    await cdp.eval(`
      const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5;
    `)
  );
  report.check(
    "the notebook background pattern is drawn",
    (await cdp.eval("return getComputedStyle(document.body).backgroundImage;")).includes("gradient")
  );

  // -- stickers ------------------------------------------------------------
  console.log("\nStickers");
  const spriteStats = await cdp.eval(`
    const sprites = [...document.querySelectorAll("svg.sprite")];
    const inSvgNamespace = sprites.filter(s => s.namespaceURI === "http://www.w3.org/2000/svg");
    const withPixels = sprites.filter(s => s.querySelectorAll("rect").length > 0);
    return { total: sprites.length, inSvgNamespace: inSvgNamespace.length, withPixels: withPixels.length };
  `);
  report.check("pixel stickers are rendered", spriteStats.total > 8, JSON.stringify(spriteStats));
  report.check(
    "every sticker is in the SVG namespace",
    spriteStats.inSvgNamespace === spriteStats.total,
    JSON.stringify(spriteStats)
  );
  report.check(
    "every sticker is drawn from pixel rects",
    spriteStats.withPixels === spriteStats.total,
    JSON.stringify(spriteStats)
  );
  report.check(
    "the pixel cursor is applied",
    (await cdp.eval("return getComputedStyle(document.body).cursor;")).includes("url("),
    await cdp.eval("return getComputedStyle(document.body).cursor;")
  );
  report.check(
    "buttons use the pixel hand cursor",
    (await cdp.eval("return getComputedStyle(document.querySelector('.btn')).cursor;")).includes("url(")
  );

  // -- motion --------------------------------------------------------------
  console.log("\nMotion");
  report.check(
    "the app mark is animated",
    (await cdp.eval(
      "return getComputedStyle(document.querySelector('.app-mark')).animationName;"
    )) !== "none"
  );
  report.check(
    "scenery stickers bob at different times",
    await cdp.eval(`
      const delays = [...document.querySelectorAll(".scenery .sprite")]
        .map(s => getComputedStyle(s).animationDelay);
      return delays.length >= 3 && new Set(delays).size >= 2;
    `)
  );
  report.check(
    "cards cast a hard, unblurred shadow",
    await cdp.eval(`
      const shadow = getComputedStyle(document.querySelector(".card")).boxShadow;
      return shadow !== "none" && !/\\d+px\\s+\\d+px\\s+[1-9]/.test(shadow.replace(/rgba?\\([^)]*\\)/g, ""));
    `),
    await cdp.eval("return getComputedStyle(document.querySelector('.card')).boxShadow;")
  );
  report.check(
    "pressing a button does not animate smoothly (snappy, not floaty)",
    await cdp.eval(`
      const t = getComputedStyle(document.querySelector(".btn")).transitionDuration;
      return t.split(",").every(d => parseFloat(d) <= 0.2);
    `),
    await cdp.eval("return getComputedStyle(document.querySelector('.btn')).transitionDuration;")
  );

  // -- the reported bug ----------------------------------------------------
  console.log("\nSettings dialog is closed on load");
  report.equal(
    "the settings dialog is hidden",
    await cdp.eval("return document.querySelector('#settings-modal').hidden;"),
    true
  );
  report.equal(
    "the settings dialog is not rendered",
    await cdp.eval("return getComputedStyle(document.querySelector('#settings-modal')).display;"),
    "none"
  );
  report.equal(
    "the export menu is not rendered",
    await cdp.eval("return getComputedStyle(document.querySelector('[data-menu=\"export\"]')).display;"),
    "none"
  );

  // -- timer ---------------------------------------------------------------
  console.log("\nTimer");
  report.equal(
    "the timer starts at the full lesson length",
    await cdp.eval("return document.querySelector('.timer-remaining').textContent;"),
    "60:00"
  );
  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await sleep(700);
  const remaining = await cdp.eval("return document.querySelector('.timer-remaining').textContent;");
  report.check("the timer counts down once started", remaining !== "60:00", `still ${remaining}`);
  report.equal(
    "the start button becomes a pause button",
    await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').textContent.trim();"),
    "Pause"
  );
  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await cdp.eval("return document.querySelector('[data-action=\"reset\"]').click();");
  report.equal(
    "reset restores the full lesson length",
    await cdp.eval("return document.querySelector('.timer-remaining').textContent;"),
    "60:00"
  );

  // -- roster --------------------------------------------------------------
  console.log("\nRoster");
  await cdp.eval(`
    const input = document.querySelector("#roster-input");
    input.value = "Ada\\nGrace\\nada";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector('[data-action="add"]').click();
  `);
  await sleep(100);
  report.equal(
    "the pasted list adds one entry per unique student",
    await cdp.eval("return document.querySelectorAll('.roster-item').length;"),
    2
  );
  report.equal(
    "the roster count updates",
    await cdp.eval("return document.querySelector('#roster-count').textContent;"),
    "2"
  );
  report.equal(
    "the first student is selected automatically",
    await cdp.eval("return document.querySelector('.roster-item.is-active .roster-name-text').textContent;"),
    "Ada"
  );

  // -- notes ---------------------------------------------------------------
  console.log("\nNotes");
  report.equal(
    "the notes panel targets the selected student",
    await cdp.eval("return document.querySelector('.notes-student').textContent;"),
    "Ada"
  );
  report.equal(
    "the closing field is hidden by default",
    await cdp.eval("return document.querySelectorAll('.note-field').length;"),
    2
  );

  await cdp.eval(`
    const ta = document.querySelector('textarea[data-field="warmUp"]');
    ta.focus();
    ta.value = "Solved the warm-up unaided.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  `);
  await sleep(50);
  report.check(
    "typing in a note keeps focus and cursor position",
    await cdp.eval("return document.activeElement === document.querySelector('textarea[data-field=\"warmUp\"]');")
  );
  report.equal(
    "a student with notes is marked in the roster",
    await cdp.eval("return document.querySelectorAll('.roster-item .roster-flag').length;"),
    1
  );
  report.equal(
    "the active student is pointed at by the cursor sticker",
    await cdp.eval("return document.querySelectorAll('.roster-item.is-active .roster-pointer').length;"),
    1
  );

  await cdp.eval("return document.querySelector('.roster-item:nth-child(2) .roster-name').click();");
  await sleep(50);
  report.equal(
    "selecting another student switches the notes panel",
    await cdp.eval("return document.querySelector('.notes-student').textContent;"),
    "Grace"
  );
  report.equal(
    "the previous student's note is not carried over",
    await cdp.eval("return document.querySelector('textarea[data-field=\"warmUp\"]').value;"),
    ""
  );

  // -- persistence ---------------------------------------------------------
  console.log("\nPersistence");
  await cdp.eval("return document.querySelector('.roster-item:nth-child(1) .roster-name').click();");
  await sleep(1200); // the store debounces saves by 800ms
  const saved = await cdp.eval(`
    return JSON.parse(localStorage.getItem("lesson-notes:v2"));
  `);
  report.equal("the session is saved to localStorage", saved?.students?.length, 2);
  report.equal(
    "the note text is saved",
    saved?.students?.[0]?.warmUp,
    "Solved the warm-up unaided."
  );

  // -- settings ------------------------------------------------------------
  console.log("\nSettings");
  await cdp.eval("return document.querySelector('[data-action=\"settings\"]').click();");
  await sleep(50);
  report.equal(
    "opening settings makes the dialog visible",
    await cdp.eval("return getComputedStyle(document.querySelector('#settings-modal')).display;"),
    "flex"
  );
  report.check(
    "the dialog receives focus",
    await cdp.eval("return document.activeElement.classList.contains('modal-panel');")
  );
  report.check(
    "the dialog is populated with the current settings",
    await cdp.eval(`
      const titles = [...document.querySelectorAll(".settings-group-title")]
        .map(t => t.textContent.trim());
      return ["Voice input", "Lesson timer", "Time display"].every(t => titles.includes(t));
    `),
    await cdp.eval(`
      return [...document.querySelectorAll(".settings-group-title")].map(t => t.textContent.trim()).join(" | ");
    `)
  );

  await cdp.eval(`
    const box = document.querySelector('input[data-setting="showClosing"]');
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  `);
  await sleep(50);
  report.equal(
    "enabling the closing field updates the notes panel immediately",
    await cdp.eval("return document.querySelectorAll('.note-field').length;"),
    3
  );

  await cdp.eval(`
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  `);
  await sleep(50);
  report.equal(
    "Escape closes the dialog",
    await cdp.eval("return getComputedStyle(document.querySelector('#settings-modal')).display;"),
    "none"
  );
  report.check(
    "focus returns to the settings button",
    await cdp.eval("return document.activeElement.dataset.action === 'settings';")
  );

  // -- export --------------------------------------------------------------
  console.log("\nExport");
  await cdp.eval("return document.querySelector('[data-action=\"export\"]').click();");
  await sleep(50);
  report.equal(
    "the export menu opens",
    await cdp.eval("return document.querySelector('[data-menu=\"export\"]').hidden;"),
    false
  );
  report.equal(
    "the export button reports its expanded state",
    await cdp.eval("return document.querySelector('[data-action=\"export\"]').getAttribute('aria-expanded');"),
    "true"
  );
  const markdown = await cdp.eval(`
    const mod = await import("./src/export.js");
    const store = await import("./src/store.js");
    return mod.buildMarkdown(store.getState());
  `);
  report.check(
    "the export contains the recorded note",
    markdown.includes("Solved the warm-up unaided."),
    markdown.slice(0, 120)
  );

  // -- mobile --------------------------------------------------------------
  console.log("\nMobile (390x844)");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
  });
  await sleep(200);

  report.check(
    "the page does not scroll sideways",
    await cdp.eval(
      "return document.documentElement.scrollWidth <= window.innerWidth + 1;"
    ),
    await cdp.eval(
      "return `scrollWidth ${document.documentElement.scrollWidth} vs viewport ${window.innerWidth}`;"
    )
  );
  report.equal(
    "the workspace stacks into a single column",
    await cdp.eval(
      "return getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns.split(' ').length;"
    ),
    1
  );
  report.check(
    "the timer controls are still reachable",
    await cdp.eval(`
      const btn = document.querySelector('[data-action="start-pause"]');
      const box = btn.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.right <= window.innerWidth + 1;
    `)
  );
  report.check(
    "tap targets are at least 36px tall",
    await cdp.eval(`
      const buttons = [...document.querySelectorAll("button")];
      const small = buttons.filter(b => {
        const box = b.getBoundingClientRect();
        return box.height > 0 && box.height < 36;
      });
      return small.length === 0;
    `),
    await cdp.eval(`
      return [...document.querySelectorAll("button")]
        .filter(b => { const x = b.getBoundingClientRect(); return x.height > 0 && x.height < 36; })
        .map(b => b.className + "=" + Math.round(b.getBoundingClientRect().height))
        .join(", ");
    `)
  );

  // -- time gauges ---------------------------------------------------------
  console.log("\nTime display");
  const setStyle = (style) => cdp.eval(`
    const store = await import("./src/store.js");
    store.setTimeStyle("${style}");
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
    return true;
  `);

  await setStyle("ring");
  report.check(
    "the ring draws a moving head on the edge of what is left",
    await cdp.eval(`
      const head = document.querySelector(".ring-head");
      const group = head && head.closest(".ring-head-group");
      const transform = group ? group.getAttribute("transform") || "" : "";
      return transform.indexOf("rotate(") === 0;
    `)
  );
  // The arc is rotated by an SVG attribute, not a CSS property: SVG's
  // three-argument rotate() is invalid CSS and is silently dropped.
  report.check(
    "the ring arc starts at twelve o'clock",
    (await cdp.eval("return document.querySelector('.ring-fill').getAttribute('transform') || '';"))
      .indexOf("rotate(-90") === 0
  );
  report.check(
    "the head sits on the arc's far end, not a quarter turn away",
    await cdp.eval(`
      const angleOf = (el) => {
        const t = el.getAttribute("transform") || "";
        const open = t.indexOf("(");
        if (open < 0) return null;
        const value = parseFloat(t.slice(open + 1));
        return Number.isFinite(value) ? ((value % 360) + 360) % 360 : null;
      };
      const head = angleOf(document.querySelector(".ring-head-group"));
      const offset = parseFloat(
        getComputedStyle(document.querySelector(".ring-fill")).strokeDashoffset
      );
      const total = 2 * Math.PI * 52;
      // The arc covers (1 - offset/length) of the circle, so its far end sits
      // that fraction of 360 degrees clockwise from the top.
      const arcEnd = ((1 - offset / total) * 360 + 360) % 360;
      return head !== null && Math.abs(head - arcEnd) < 2;
    `),
    await cdp.eval(`
      const el = document.querySelector(".ring-head-group");
      return (el && el.getAttribute("transform")) + " vs arc " +
        (1 - parseFloat(getComputedStyle(document.querySelector(".ring-fill")).strokeDashoffset)
          / (2 * Math.PI * 52)) * 360;
    `)
  );

  await setStyle("blocks");
  report.check(
    "the meter lays out one block per minute",
    await cdp.eval("return document.querySelectorAll('.meter-block').length === 60;")
  );
  report.check(
    "the blocks are coloured by phase",
    await cdp.eval(`
      const colours = new Set([...document.querySelectorAll(".meter-block")]
        .map(b => b.style.getPropertyValue("--phase-color")));
      return colours.size === 3;
    `)
  );

  await setStyle("hourglass");
  report.check(
    "the hourglass has both chambers, a neck, and falling grains",
    await cdp.eval(`
      const svg = document.querySelector(".hourglass");
      return !!svg
        && svg.querySelectorAll(".hourglass-glass").length === 3
        && svg.querySelectorAll(".hourglass-grain").length === 5
        && svg.querySelectorAll(".hourglass-sand").length === 2;
    `)
  );

  // -- punchiness ----------------------------------------------------------
  console.log("\nTick feedback");
  await setStyle("blocks");
  await cdp.eval(`
    const store = await import("./src/store.js");
    window.__gaugePhases = store.getState().timer.phases.map(p => ({ ...p }));
    store.setPhaseSeconds("warmup", 4);
    store.setPhaseSeconds("main", 0);
    store.setPhaseSeconds("wrapup", 0);
    document.querySelector('[data-action="reset"]').click();
  `);
  await sleep(80);
  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");

  // A 4-second lesson means a "minute" turns over roughly every 66ms, so the
  // punch is easy to observe rather than a matter of luck.
  const punches = await cdp.eval(`
    let seen = 0;
    const deadline = performance.now() + 900;
    while (performance.now() < deadline) {
      seen = Math.max(seen, document.querySelectorAll(".meter-block.is-ticking").length);
      await new Promise(r => requestAnimationFrame(r));
    }
    return seen;
  `);
  report.check("consuming a minute punches that block", punches > 0, `saw ${punches} ticking blocks`);

  report.check(
    "the punch is an animation, not an interpolated value",
    await cdp.eval(`
      const style = [...document.styleSheets]
        .flatMap(s => { try { return [...s.cssRules]; } catch { return []; } })
        .find(r => r.name === "block-punch");
      return !!style;
    `)
  );

  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await cdp.eval("return document.querySelector('[data-action=\"reset\"]').click();");

  // Restore the real lesson before measuring the low-time ramp, or the maths
  // below would be done against the four-second test lesson.
  await cdp.eval(`
    const store = await import("./src/store.js");
    for (const phase of window.__gaugePhases) store.setPhaseSeconds(phase.id, phase.seconds);
    document.querySelector('[data-action="reset"]').click();
  `);
  await sleep(120);

  // -- urgency -------------------------------------------------------------
  console.log("\nLow-time ramp");
  const urgency = await cdp.eval(`
    const store = await import("./src/store.js");
    const timer = store.getState().timer;
    const total = timer.phases.reduce((sum, p) => sum + p.seconds * 1000, 0);
    store.patchTimer({ elapsedMs: total - 150000, running: false }); // 2:30 left
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 60)));
    const gauge = document.querySelector(".timer-gauge");
    return {
      value: parseFloat(getComputedStyle(gauge).getPropertyValue("--urgency")),
      low: document.querySelector(".timer-card").classList.contains("is-low"),
      heartRate: getComputedStyle(document.querySelector(".timer-gauge")).animationDuration,
    };
  `);
  report.check("the card enters its low-time state", urgency.low);
  report.check(
    "urgency is a continuous ramp, partly through at 2:30 left",
    urgency.value > 0.2 && urgency.value < 0.95,
    `--urgency is ${urgency.value}`
  );
  report.check(
    "the low-time wobble quickens with urgency",
    urgency.heartRate !== "none" && parseFloat(urgency.heartRate) < 1.1,
    `animation-duration is ${urgency.heartRate}`
  );

  await cdp.eval(`
    const store = await import("./src/store.js");
    store.patchTimer({ elapsedMs: 0, running: false });
    store.setTimeStyle("ring");
    document.querySelector('[data-action="reset"]').click();
  `);
  await sleep(120);

  // -- wide desktop --------------------------------------------------------
  console.log("\nWide desktop (1600x1000)");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false,
  });
  await sleep(250);

  const wide = await cdp.eval(`
    const box = (sel) => document.querySelector(sel).getBoundingClientRect();
    return {
      app: Math.round(box(".app").width),
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      noteWidth: Math.round(box(".note-fields textarea").width),
      fieldColumns: getComputedStyle(document.querySelector(".note-fields"))
        .gridTemplateColumns.split(" ").filter(c => parseFloat(c) > 1).length,
      clockRight: Math.round(box(".timer-gauge").right),
      controlsLeft: Math.round(box(".timer-controls").left),
      startWidth: Math.round(box('[data-action="start-pause"]').width),
    };
  `);

  report.check(
    "the shell uses the extra width",
    wide.app > 1300,
    `app is ${wide.app}px wide in a ${wide.viewport}px viewport`
  );
  report.check(
    "the page still does not scroll sideways",
    wide.scrollWidth <= wide.viewport + 1,
    `scrollWidth ${wide.scrollWidth} vs viewport ${wide.viewport}`
  );
  report.equal(
    "the note fields sit side by side",
    wide.fieldColumns,
    2
  );
  // The point of the extra width is seeing more text, not reading longer
  // lines: too wide and the notes become harder to scan, not easier.
  report.check(
    "a note field is roomy but still readable",
    wide.noteWidth >= 380 && wide.noteWidth <= 900,
    `note textarea is ${wide.noteWidth}px`
  );
  report.check(
    "the timer controls moved beside the clock",
    wide.controlsLeft > wide.clockRight,
    `clock ends at ${wide.clockRight}px, controls start at ${wide.controlsLeft}px`
  );
  report.check(
    "the start button did not stretch across the card",
    wide.startWidth < 400,
    `start button is ${wide.startWidth}px wide`
  );

  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1180, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await sleep(150);

  // -- dark mode -----------------------------------------------------------
  console.log("\nDark mode");
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await cdp.send("Page.reload");
  await cdp.waitFor("document.querySelector('#app .app')", "the app to remount");
  await sleep(200);

  report.equal(
    "the theme follows the OS preference",
    await cdp.eval("return document.documentElement.dataset.theme;"),
    "dark"
  );
  const darkBg = await cdp.eval("return getComputedStyle(document.body).backgroundColor;");
  report.check(
    "the dark theme is dark",
    await cdp.eval(`
      const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.3;
    `),
    darkBg
  );
  report.check("light and dark actually differ", darkBg !== lightBg, `${lightBg} vs ${darkBg}`);
  report.check(
    "the session survived the reload",
    await cdp.eval("return document.querySelectorAll('.roster-item').length === 2;")
  );
  report.equal(
    "the timer is restored paused, not running",
    await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').textContent.trim();"),
    "Start"
  );

  // -- smoothing -----------------------------------------------------------
  console.log("\nInterpolated timer");
  // A 6-second lesson, so a frame's worth of progress is actually measurable.
  // The original phases are restored below.
  await cdp.eval(`
    const store = await import("./src/store.js");
    window.__savedPhases = store.getState().timer.phases.map(p => ({ ...p }));
    store.setPhaseSeconds("warmup", 6);
    store.setPhaseSeconds("main", 0);
    store.setPhaseSeconds("wrapup", 0);
  `);
  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await sleep(80);

  // The store notifies every 250ms. Sampling inside that window proves the
  // ring and bar are driven per frame rather than stepping with the store.
  const samples = await cdp.eval(`
    const ring = document.querySelector(".ring-fill");
    const fill = document.querySelector(".progress-fill");
    const rings = [], bars = [];
    for (let i = 0; i < 6; i++) {
      rings.push(parseFloat(getComputedStyle(ring).strokeDashoffset));
      // Inline style, not computed style: the percentage is far more precise
      // than the rounded pixel value the layout engine reports.
      bars.push(parseFloat(fill.style.width));
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 34)));
    }
    return { rings, bars };
  `);

  const distinct = (list) => new Set(list.map((n) => n.toFixed(4))).size;
  report.check(
    "the ring is redrawn between store ticks, not stepped",
    distinct(samples.rings) >= 4,
    samples.rings.map((n) => n.toFixed(2)).join(", ")
  );
  report.check(
    "the progress bar is interpolated on the same clock",
    distinct(samples.bars) >= 4,
    samples.bars.map((n) => n.toFixed(3)).join(", ")
  );
  report.check(
    "both advance monotonically",
    samples.rings.every((n, i) => i === 0 || n >= samples.rings[i - 1]) &&
      samples.bars.every((n, i) => i === 0 || n >= samples.bars[i - 1])
  );

  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await cdp.eval("return document.querySelector('[data-action=\"reset\"]').click();");
  await sleep(120);
  report.check(
    "resetting snaps the ring back exactly, without easing",
    await cdp.eval(`
      const ring = document.querySelector(".ring-fill");
      return Math.abs(parseFloat(getComputedStyle(ring).strokeDashoffset)) < 0.5;
    `)
  );
  report.check(
    "the clock text is never interpolated, only the graphics",
    await cdp.eval(`
      const store = await import("./src/store.js");
      return document.querySelector(".timer-remaining").textContent === "0:06";
    `)
  );

  await cdp.eval(`
    const store = await import("./src/store.js");
    for (const phase of window.__savedPhases) store.setPhaseSeconds(phase.id, phase.seconds);
  `);

  // -- background model download -------------------------------------------
  console.log("\nBackground model download");
  const modelInfo = await cdp.eval(`
    const chip = document.querySelector("#model-status");
    return {
      exists: !!chip,
      status: (await import("./src/speech.js")).getModelState().status,
    };
  `);
  report.check("the model status chip exists", modelInfo.exists);
  report.check(
    "the download is started at boot, unwatched",
    ["loading", "error", "ready"].includes(modelInfo.status),
    `status: ${modelInfo.status}`
  );
  report.check(
    "a failed download is reported quietly rather than thrown",
    await cdp.eval(`
      const chip = document.querySelector("#model-status");
      return !chip.classList.contains("is-loading") || !!chip.querySelector(".model-bar");
    `)
  );
  report.check(
    "the settings dialog explains the model state",
    await cdp.eval(`
      const store = await import("./src/store.js");
      document.querySelector('[data-action="settings"]').click();
      await new Promise(r => setTimeout(r, 60));
      const detail = document.querySelector("#model-detail");
      const ok = !!detail && detail.textContent.trim().length > 0;
      document.querySelector('[data-action="close-settings"]').click();
      return ok;
    `)
  );

  // -- celebration ---------------------------------------------------------
  console.log("\nCelebration");
  await cdp.eval(`
    const store = await import("./src/store.js");
    store.setPhaseSeconds("warmup", 1);
    store.setPhaseSeconds("main", 0);
    store.setPhaseSeconds("wrapup", 0);
  `);
  await cdp.eval("return document.querySelector('[data-action=\"start-pause\"]').click();");
  await cdp.waitFor("document.querySelectorAll('.confetti-piece').length > 0", "confetti", 6000);

  report.check(
    "confetti falls when the lesson finishes",
    await cdp.eval("return document.querySelectorAll('.confetti-piece .sprite').length > 10;")
  );
  report.equal(
    "a completion banner is shown",
    await cdp.eval("return document.querySelector('#celebration').hidden;"),
    false
  );
  report.check(
    "the confetti animates",
    await cdp.eval(
      "return getComputedStyle(document.querySelector('.confetti-piece')).animationName === 'confetti-fall';"
    )
  );
  report.equal(
    "the timer reports that it is done",
    await cdp.eval("return document.querySelector('.timer-phase-label').textContent.trim();"),
    "Done"
  );
  // The banner must not become a wall between the user and their notes.
  report.check(
    "the celebration does not block interaction",
    await cdp.eval(
      "return getComputedStyle(document.querySelector('#celebration')).pointerEvents === 'none';"
    )
  );

  const toastsBeforeReset = await cdp.eval("return document.querySelectorAll('.toast').length;");
  await cdp.eval("return document.querySelector('[data-action=\"reset\"]').click();");
  await sleep(80);
  report.check(
    "resetting clears the celebration",
    await cdp.eval(
      "return document.querySelector('#celebration').hidden && document.querySelectorAll('.confetti-piece').length === 0;"
    )
  );
  // Rewinding to phase one is not a phase change worth announcing.
  report.equal(
    "resetting does not announce a phase change",
    await cdp.eval("return document.querySelectorAll('.toast').length;"),
    toastsBeforeReset
  );

  // -- toasts --------------------------------------------------------------
  console.log("\nToasts");
  const leftover = await cdp.eval(`
    const texts = [...document.querySelectorAll(".toast")].map(t => t.textContent);
    document.querySelector("#toast-root").replaceChildren();
    return texts;
  `);
  await cdp.eval(`
    const { toast } = await import("./src/render.js");
    toast("Transcribed 14 words.", "success");
    toast("Microphone access was denied.", "error");
  `);
  await sleep(120);
  const toastInfo = await cdp.eval(`
    const nodes = [...document.querySelectorAll(".toast")];
    return {
      count: nodes.length,
      withSprite: nodes.filter(n => n.querySelector(".sprite")).length,
      kinds: nodes.map(n => n.className).join("|"),
      texts: nodes.map(n => n.textContent),
    };
  `);
  if (leftover.length) report.note(`toasts still on screen from earlier: ${JSON.stringify(leftover)}`);
  report.equal("toasts render", toastInfo.count, 2);
  report.equal("each toast carries a sticker", toastInfo.withSprite, 2);
  report.check(
    "toasts are typed by outcome",
    /toast-success/.test(toastInfo.kinds) && /toast-error/.test(toastInfo.kinds),
    toastInfo.kinds
  );

  // -- service worker ------------------------------------------------------
  console.log("\nOffline shell");
  const swState = await cdp.eval(`
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? (reg.active ? "active" : "registered") : "none";
  `);
  report.check("a service worker is registered", swState !== "none", swState);

  // -- console -------------------------------------------------------------
  console.log("\nConsole");
  const realErrors = consoleErrors.filter((msg) => !/favicon/i.test(msg));
  report.check(
    "no uncaught errors were logged",
    realErrors.length === 0,
    realErrors.join(" | ")
  );

  ws.close();
  return report;
}

// --- entry point -----------------------------------------------------------

async function main() {
  const required = process.argv.includes("--require");
  const binary = findChrome();
  if (!binary) {
    if (required) {
      console.error("smoke: Chrome is required but was not found.");
      return 1;
    }
    console.log("smoke: Chrome not found — skipping browser smoke test.");
    console.log("       set CHROME=/path/to/chrome to run it.");
    return 0;
  }

  const { server, port } = await startServer();

  let chrome;
  try {
    chrome = await launchChrome(binary);
  } catch (err) {
    server.close();
    console.error(`smoke: could not launch Chrome — ${err.message}`);
    return 1;
  }

  console.log(`smoke: ${binary}`);
  console.log(`smoke: serving ${root} on port ${port}`);

  try {
    const report = await run({
      baseUrl: `http://127.0.0.1:${port}/index.html`,
      devtoolsPort: chrome.port,
    });
    console.log(
      `\n${report.failures.length === 0 ? "\u001b[32mPASS\u001b[0m" : "\u001b[31mFAIL\u001b[0m"}` +
        ` ${report.passed} checks passed, ${report.failures.length} failed`
    );
    if (report.failures.length > 0) {
      for (const failure of report.failures) console.log(`  - ${failure}`);
      return 1;
    }
    return 0;
  } catch (err) {
    console.error(`\nsmoke: ${err.stack || err.message}`);
    return 1;
  } finally {
    chrome.child.kill();
    server.close();
    await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
  }
}

process.exitCode = await main();
