// tests/assets.test.js
// Static integrity checks over the shipped files. These run without a browser
// and guard the failure modes that are otherwise only visible at runtime:
// a reference to a file that no longer exists, an asset missing from the
// service-worker cache list, or a root-absolute path that breaks when the app
// is hosted from a GitHub Pages subdirectory.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

const indexHtml = read("index.html");
const swJs = read("sw.js");
const stylesCss = read("assets/styles.css");
const manifest = JSON.parse(read("manifest.webmanifest"));

function srcModules() {
  return readdirSync(join(root, "src"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => `src/${name}`)
    .sort();
}

// --- index.html references -------------------------------------------------

function localRefs(html) {
  const refs = [];
  for (const match of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) {
    const value = match[1];
    if (value.includes("://") || value.startsWith("#") || value.startsWith("data:")) continue;
    refs.push(value);
  }
  return refs;
}

test("every local file referenced by index.html exists", () => {
  const refs = localRefs(indexHtml);
  assert.ok(refs.length >= 4, `expected several local references, found ${refs.length}`);
  for (const ref of refs) {
    assert.ok(existsSync(join(root, ref)), `index.html references missing file: ${ref}`);
  }
});

test("index.html references no deleted module from an earlier design", () => {
  for (const stale of ["src/app.js", "src/data/", "config/", "monaco"]) {
    assert.ok(!indexHtml.includes(stale), `index.html still references ${stale}`);
  }
});

test("index.html loads the app as a module", () => {
  assert.match(indexHtml, /<script type="module" src="src\/main\.js">/);
});

test("index.html sets the theme before first paint", () => {
  assert.match(indexHtml, /document\.documentElement\.dataset\.theme/);
  assert.match(indexHtml, /<meta name="theme-color"/);
});

// --- service worker --------------------------------------------------------

function swAssets() {
  const block = swJs.match(/const ASSETS = \[([\s\S]*?)\];/);
  assert.ok(block, "could not find the ASSETS array in sw.js");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

test("every asset in the service-worker cache list exists", () => {
  for (const path of swAssets()) {
    const rel = path === "./" ? "index.html" : path.replace(/^\.\//, "");
    assert.ok(existsSync(join(root, rel)), `sw.js caches a missing file: ${path}`);
  }
});

test("every source module is listed in the service-worker cache list", () => {
  const cached = new Set(swAssets());
  for (const module of srcModules()) {
    assert.ok(cached.has(`./${module}`), `${module} is missing from sw.js ASSETS`);
  }
});

test("the service-worker cache name is versioned", () => {
  assert.match(swJs, /const CACHE_NAME = "lesson-notes-v\d+"/);
});

test("the service worker serves HTML network-first so updates are not stale", () => {
  assert.match(swJs, /request\.mode === "navigate"/);
});

test("the service worker leaves cross-origin requests alone", () => {
  assert.match(swJs, /url\.origin !== self\.location\.origin/);
});

// --- host-agnostic paths (GitHub Pages serves from /<repo>/) ----------------

test("index.html uses only relative paths", () => {
  for (const ref of localRefs(indexHtml)) {
    assert.ok(!ref.startsWith("/"), `root-absolute path breaks subpath hosting: ${ref}`);
  }
});

test("the manifest is scoped relatively", () => {
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  for (const icon of manifest.icons) {
    assert.ok(!icon.src.startsWith("/"), `root-absolute icon path: ${icon.src}`);
    assert.ok(existsSync(join(root, icon.src)), `manifest references a missing icon: ${icon.src}`);
  }
});

test("the manifest has the fields an installable PWA needs", () => {
  assert.equal(manifest.name, "Lesson Notes");
  assert.ok(manifest.short_name);
  assert.equal(manifest.display, "standalone");
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
});

// --- stylesheet invariants -------------------------------------------------

test("the [hidden] attribute is guaranteed to hide an element", () => {
  // `.modal { display: flex }` otherwise overrides the user agent's
  // `[hidden] { display: none }`, leaving dialogs stuck open on every load.
  assert.match(
    stylesCss,
    /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/,
    "styles.css must force [hidden] { display: none !important }"
  );
});

test("any class that sets display also respects [hidden]", () => {
  const setsDisplay = /\.(modal|menu|toast-root|panel)\b[^{]*\{[^}]*display:/;
  if (setsDisplay.test(stylesCss)) {
    assert.match(stylesCss, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  }
});

test("styles.css defines both a light and a dark token set", () => {
  assert.match(stylesCss, /:root\s*\{/);
  assert.match(stylesCss, /\[data-theme="dark"\]\s*\{/);
});

test("styles.css respects reduced-motion and small screens", () => {
  assert.match(stylesCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(stylesCss, /@media \(max-width: \d+px\)/);
});

// --- deployment ------------------------------------------------------------

test("the Pages workflow stages every file the app needs", () => {
  const workflowPath = join(root, ".github/workflows/pages.yml");
  if (!existsSync(workflowPath)) return; // not a blocker for local development

  const workflow = readFileSync(workflowPath, "utf8");
  const staged = workflow.match(/^\s*cp .*$/gm)?.join(" ") ?? "";
  // Everything the browser fetches must survive staging.
  for (const entry of ["index.html", "manifest.webmanifest", "sw.js", "assets", "src"]) {
    assert.ok(staged.includes(entry), `pages.yml does not stage ${entry}`);
  }
});

test("the Pages workflow writes a .nojekyll file", () => {
  const workflowPath = join(root, ".github/workflows/pages.yml");
  if (!existsSync(workflowPath)) return;
  assert.match(readFileSync(workflowPath, "utf8"), /_site\/\.nojekyll/);
});

// --- module graph ----------------------------------------------------------

test("every JavaScript file parses", () => {
  const files = [...srcModules(), "sw.js", "scripts/smoke.mjs"];
  for (const file of files) {
    assert.doesNotThrow(
      () => execFileSync(process.execPath, ["--check", join(root, file)], { stdio: "pipe" }),
      `${file} failed to parse`
    );
  }
});

test("every relative import in src/ resolves to a real file", () => {
  for (const module of srcModules()) {
    const source = read(module);
    for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
      const spec = match[1];
      if (!spec.startsWith(".")) continue; // bare/CDN specifier
      const target = resolve(dirname(join(root, module)), spec);
      assert.ok(existsSync(target), `${module} imports missing ${spec}`);
    }
  }
});

test("no module is imported by another without being shipped", () => {
  const shipped = new Set(srcModules());
  for (const module of srcModules()) {
    for (const match of read(module).matchAll(/from\s+["'](\.\/[^"']+)["']/g)) {
      const dep = `src/${match[1].replace(/^\.\//, "")}`;
      assert.ok(shipped.has(dep), `${module} depends on ${dep}, which is not shipped`);
    }
  }
});

test("the UI has no runtime dependency on a CDN", () => {
  const uiFiles = ["index.html", "assets/styles.css", ...srcModules()].filter(
    (f) => f !== "src/speech.js" // transformers.js loads lazily on first voice use
  );
  // www.w3.org is the SVG/XML namespace, not a fetched resource.
  for (const file of uiFiles) {
    assert.doesNotMatch(
      read(file),
      /https?:\/\/(?!www\.w3\.org|localhost)/,
      `${file} loads a remote resource`
    );
  }
});
