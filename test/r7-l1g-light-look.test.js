import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
const rule = (sel) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
};

// Measured live in the light look (L1-g): the accent alone is 3.7:1 on the panel. L1-i: accent text is the shared
// --pxd-accent-text (worked out in deriveTheme), which replaced L1-g's library-only --pxd-lib-ink.
test("L1-g: library text never uses the bare accent; it uses the shared accent text", () => {
  assert.equal(/(^|[^-])color: var\(--pxd-accent\)/m.test(css), false, "no text in the bare accent");
  assert.equal(css.includes("--pxd-lib-ink"), false);
  assert.ok(css.includes("var(--pxd-accent-text)"));
  assert.ok(/--pxd-lib-muted: color-mix\(in srgb, var\(--pxd-muted\) 75%, var\(--pxd-text\)\);/.test(css));
});

test("L1-g: filled accent behind text uses the solid accent and on-accent text (active Library button, Filters count, stack badge)", () => {
  assert.ok(rule(".pxd-root .pxd-toolbar .pxd-btn.pxd-toolbar__library.pxd-btn--active").includes("background: var(--pxd-accent-solid);"));
  assert.ok(rule(".pxd-root .pxd-panel .pxd-panel__filters-count").includes("background: var(--pxd-accent-solid);"));
  assert.ok(rule(".pxd-root .pxd-panel .pxd-panel__filters-count").includes("color: var(--pxd-on-accent);"));
  // The Library icon square holds an icon, not text: 3:1 is its bar and the accent meets it (3.7:1 measured).
  const blocks = css.split("}").filter((b) => b.includes("color: var(--pxd-card);") && b.includes("background:") && !b.includes(".bp3-icon-book"));
  for (const b of blocks) assert.equal(b.includes("background: var(--pxd-accent);"), false, b.trim().split("\n")[0]);
});

test("L1-g: On board is quieter through muted text, not opacity (opacity took small text under 3:1)", () => {
  assert.ok(rule(".pxd-root .pxd-panel__pane--cards .pxd-panel__row--on,\n.pxd-root .pxd-panel__pane--list .pxd-panel__row--on").includes("opacity: 1;"));
  assert.equal(/row--on\s*\{\s*opacity: 0\.\d+/.test(css), false);
  assert.ok(rule(".pxd-root .pxd-panel__pane--cards .pxd-panel__row--cell > .pxd-panel__row-on").includes("color: var(--pxd-text);"));
});

test("L1-g: placeholders, marks, the meaning sign, an open Filters button and the index note hold contrast", () => {
  assert.ok(rule(".pxd-root .pxd-panel input::placeholder").includes("color: var(--pxd-muted);"));
  assert.ok(css.includes(".pxd-root .pxd-panel .pxd-panel__pane--search .pxd-panel__mark { color: var(--pxd-text); }"));
  assert.ok(css.includes(".pxd-root .pxd-panel .pxd-panel__pane--search .pxd-panel__sem { color: var(--pxd-accent-text); }"));
  assert.ok(css.includes(".pxd-root .pxd-panel .pxd-panel__filters-btn.pxd-btn--active { color: var(--pxd-accent-text); }"));
  assert.ok(css.includes(".pxd-root .pxd-panel .pxd-panel__pane--search .pxd-panel__index-note { opacity: 1; color: var(--pxd-muted); }"));
  assert.ok(rule(".pxd-root .pxd-panel .pxd-panel__seg-btn").includes("color: var(--pxd-lib-muted);"));
});

test("L1-g: the search field and chips have an edge of 3:1 in both looks; chip hover uses the ink", () => {
  assert.ok(/--pxd-lib-line: color-mix\(in srgb, var\(--pxd-muted\) 80%, var\(--pxd-border\)\);/.test(css));
  assert.ok(rule(".pxd-root .pxd-panel .pxd-panel__pane--search .pxd-panel__input").includes("border-color: var(--pxd-lib-line);"));
  assert.ok(rule(".pxd-root .pxd-panel .pxd-panel__chip").includes("border: 1px solid var(--pxd-lib-line);"));
  assert.ok(css.includes(".pxd-root .pxd-panel .pxd-panel__chip:hover { color: var(--pxd-text); border-color: var(--pxd-accent-text); }"));
});

test("L1-g: a picked row keeps the text colour on its tint; the board minimap draws in muted, not the border colour", () => {
  const at = css.indexOf(".pxd-root .pxd-panel__row.pxd-panel__row--picked .pxd-panel__row-label,");
  const picked = at < 0 ? "" : css.slice(at, css.indexOf("}", at));
  for (const part of ["> .pxd-panel__row-text", ".pxd-panel__cell-age", ".pxd-panel__cell-line", "color: var(--pxd-text);"]) assert.ok(picked.includes(part), part);
  assert.ok(css.includes(".pxd-root .pxd-panel__pane--cards .pxd-panel__cell-map { display: block; margin: 2px 0 0; color: var(--pxd-muted); }"));
});

test("L1-g: text inside a picture cell's name chip takes the chip's inverted colour (muted parts were 1.4:1)", () => {
  assert.ok(css.includes(".pxd-root .pxd-panel__pane--cards .pxd-panel__row--cell.pxd-panel__row--image > .pxd-panel__row-col * { color: inherit; }"));
  // In the dark look the mark's own tint is opaque and dark (51,72,92): on the light chip it read 1.4:1.
  const at = css.indexOf(".pxd-panel__row--image > .pxd-panel__row-col .pxd-panel__mark {");
  const mark = at < 0 ? "" : css.slice(at, css.indexOf("}", at));
  for (const part of ["background: none;", "color: inherit;", "text-decoration: underline;"]) assert.ok(mark.includes(part), part);
});
