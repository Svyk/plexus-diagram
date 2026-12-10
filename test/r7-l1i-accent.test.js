// R7 L1-i: the accent's two text uses, worked out once. --pxd-accent-text is the accent as text on Plexus surfaces;
// --pxd-on-accent is text on an accent fill; --pxd-accent-solid is that fill. Made-up colours only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { contrast, deriveTheme, mix, parseColor } from "../src/model/theme-colors.js";

const over = (fg, bg) => {
  const f = parseColor(fg);
  const b = parseColor(bg);
  const a = f.a ?? 1;
  return { r: f.r * a + b.r * (1 - a), g: f.g * a + b.g * (1 - a), b: f.b * a + b.b * (1 - a), a: 1 };
};
// Every surface the accent sits on as text: the page, the card (the panel and the calendar grid wear it), the chrome
// bar over the page, and the soft accent tint over the card and over the page (on-state chips, the On board line).
function check(vars, label) {
  const bad = [];
  const surfaces = {
    page: vars["--pxd-surface"],
    card: vars["--pxd-card"],
    chrome: over(vars["--pxd-chrome-bg"], vars["--pxd-surface"]),
    softCard: over(vars["--pxd-accent-soft"], vars["--pxd-card"]),
    softPage: over(vars["--pxd-accent-soft"], vars["--pxd-surface"]),
  };
  const text = vars["--pxd-accent-text"];
  if (!text) return [`${label}: no --pxd-accent-text`];
  for (const [name, s] of Object.entries(surfaces)) {
    const c = contrast(text, s);
    if (!(c >= 4.5)) bad.push(`${label}: accent text on ${name} ${c.toFixed(2)}`);
  }
  const on = vars["--pxd-on-accent"];
  const fill = vars["--pxd-accent-solid"];
  if (!on || !fill) return [...bad, `${label}: no on-accent pair`];
  const c = contrast(on, fill);
  if (!(c >= 4.5)) bad.push(`${label}: on-accent ${c.toFixed(2)}`);
  for (const name of ["page", "card"]) {
    const m = contrast(fill, surfaces[name]);
    if (!(m >= 3)) bad.push(`${label}: fill as a mark on ${name} ${m.toFixed(2)}`);
  }
  return bad;
}

const MATRIX = [
  ["no link, light", { background: "#ffffff", text: "#1f2937" }],
  ["no link, dark", { background: "#1e2a35", text: "#e6edf3", dark: true }],
  ["Roam light (page #f5f8fa), Roam blue link", { background: "#f5f8fa", text: "#202b33", link: "#106ba3" }],
  ["white page, Roam blue link", { background: "#ffffff", text: "#182026", link: "rgb(16, 107, 163)" }],
  ["pale link on a light theme", { background: "#fbfbf8", text: "#2b2b2b", link: "#8fc1f5" }],
  ["mid link on a light theme", { background: "#ffffff", text: "#111111", link: "#3b82f6" }],
  ["bright link on a dark theme", { background: "rgb(32, 43, 51)", text: "rgb(225, 232, 237)", link: "#5ee7ff", dark: true }],
  ["indigo link on a dark theme", { background: "rgb(32, 43, 51)", text: "rgb(225, 232, 237)", link: "rgb(129, 140, 248)", dark: true }],
  ["deep link on a dark theme", { background: "#121212", text: "#eeeeee", link: "#1d4ed8", dark: true }],
  ["link too close to the card (light)", { background: "#ffffff", text: "#222222", link: "#f4f4f4" }],
  ["link too close to the card (dark)", { background: "#1b1b1b", text: "#e8e8e8", link: "#262626", dark: true }],
  ["sepia theme, brown link", { background: "#f4ecd8", text: "#3b2f1e", link: "#a0522d" }],
];

test("L1-i: deriveTheme gives accent text, on-accent text and an accent fill that meet the targets for every host link", () => {
  const bad = [];
  for (const [label, sample] of MATRIX) {
    const t = deriveTheme(sample);
    assert.ok(t, `${label}: a usable sample`);
    bad.push(...check(t.vars, label));
  }
  assert.deepEqual(bad, []);
});

test("L1-i: the derived tokens keep the accent's hue and do not move the accent itself", () => {
  const t = deriveTheme({ background: "#ffffff", text: "#1f2937" });
  assert.equal(t.vars["--pxd-accent"], "rgb(15, 138, 127)");
  const text = parseColor(t.vars["--pxd-accent-text"]);
  const fill = parseColor(t.vars["--pxd-accent-solid"]);
  assert.equal(text.g > text.r && text.b > text.r, true, "accent text stays teal");
  assert.equal(fill.g > fill.r && fill.b > fill.r, true, "the fill stays teal");
});

// The fixed values a surface gets when deriveTheme has not run (the Plexus look, the map, the command sheet).
function block(css, selectorStart) {
  const i = css.indexOf(selectorStart);
  assert.ok(i >= 0, `block ${selectorStart}`);
  const open = css.indexOf("{", i);
  const body = css.slice(open + 1, css.indexOf("}", open));
  const vars = {};
  for (const m of body.matchAll(/(--pxd-[a-z-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim().replace(/^var\(--bc-main,\s*([^)]+)\)$/, "$1");
  return vars;
}
const hslSlash = (v) => v && v.replace(/hsl\((\S+) (\S+) (\S+) \/ ([\d.]+)\)/, "hsla($1, $2, $3, $4)").replace(/hsl\((\S+) (\S+) (\S+)\)/, "hsl($1, $2, $3)");
const norm = (vars) => Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, hslSlash(v)]));

test("L1-i: the fixed token values in extension.css meet the same targets, light and dark", () => {
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const light = norm(block(css, ".pxd-root,\n.pxd-tokens {"));
  const dark = norm({ ...light, ...block(css, ".bp3-dark .pxd-root,") });
  const bad = [...check(light, "fixed light"), ...check(dark, "fixed dark")];
  // A light Roam page is often grey, not white (#eceff2 measured): the fixed accent text must hold there too.
  for (const page of ["#eceff2", "#e5e7eb"]) bad.push(...check({ ...light, "--pxd-surface": page, "--pxd-card": page }, `fixed light on ${page}`));
  assert.deepEqual(bad, []);
});

test("L1-i: the command sheet's own token set carries the same fixed values", () => {
  const css = readFileSync(new URL("../src/css/commands.css", import.meta.url), "utf8");
  const ext = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const root = block(ext, ".pxd-root,\n.pxd-tokens {");
  const sheet = block(css, ".pxd-commands__box.pxd-commands__box");
  for (const name of ["--pxd-accent-text", "--pxd-on-accent", "--pxd-accent-solid"]) {
    assert.ok(root[name], `extension.css declares ${name}`);
    assert.equal(sheet[name], root[name], name);
  }
});

// Round 7 CSS: text on an accent fill uses --pxd-on-accent, and the accent as text uses --pxd-accent-text.
const R7 = ["src/css/r7-library.css", "src/css/library-calendar.css", "src/css/r7-tiles.css", "src/css/commands.css"];
// Card-coloured text that sits on a dark ink fill, not on the accent: the picture caption and the drag outcome line.
const CARD_TEXT_OK = [".pxd-panel__row-col", ".pxd-lib-outcome"];

test("L1-i: no round 7 rule puts card-coloured text on the accent or uses the raw accent as text", () => {
  const bad = [];
  for (const file of R7) {
    const css = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      const body = m[2];
      if (/--pxd-lib-ink/.test(body)) bad.push(`${file}: ${sel} still uses --pxd-lib-ink`);
      if (/(^|;)\s*color\s*:\s*var\(--pxd-accent\)/.test(body)) bad.push(`${file}: ${sel} uses the raw accent as text`);
      if (/(^|;)\s*color\s*:\s*var\(--pxd-(card|bg)/.test(body) && !CARD_TEXT_OK.some((s) => sel.includes(s))) bad.push(`${file}: ${sel} sets card-coloured text`);
      if (/background(-color)?\s*:\s*var\(--pxd-accent(-solid)?\)/.test(body) && /(^|;)\s*color\s*:/.test(body) && !/(^|;)\s*color\s*:\s*var\(--pxd-on-accent\)/.test(body)) bad.push(`${file}: ${sel} has text on an accent fill without --pxd-on-accent`);
    }
  }
  assert.deepEqual(bad, []);
});
