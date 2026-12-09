// R3-6: the motion added this round honours Plexus's own Motion setting, not only the OS query.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { motionAllowed } from "../src/view/motion.js";
import { createMenu } from "../src/view/menu.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const win = (reduce) => ({ matchMedia: (q) => ({ matches: reduce && /reduced-motion: reduce/.test(q) }) });

test("R3-6 helper: the setting stops motion whatever the OS says; the OS query stops it at full", () => {
  assert.equal(motionAllowed("full", win(false)), true);
  assert.equal(motionAllowed(undefined, win(false)), true, "no setting is full");
  assert.equal(motionAllowed("full", win(true)), false);
  assert.equal(motionAllowed("none", win(false)), false);
  assert.equal(motionAllowed("reduced", win(false)), false);
  assert.equal(motionAllowed("full", {}), true, "no matchMedia: the caller's default");
  assert.equal(motionAllowed("full", {}, { unknown: false }), false);
});

function menuWith(level) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.document.defaultView.matchMedia = win(false).matchMedia;
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const timers = { setTimeout: () => () => {}, clearTimeout: () => {} };
  const menu = createMenu({ doc: stub.document, root, timers, motion: () => level, on: {} });
  menu.open({ x: 100, y: 100, items: [{ id: "a", label: "Alpha" }] });
  menu.close();
  const left = root.querySelectorAll(".pxd-menu-ghost").length;
  restore();
  return left;
}

test("R3-6 menu: Motion none closes the menu at once; full with the OS allowing it fades a ghost out", () => {
  assert.equal(menuWith("full"), 1);
  assert.equal(menuWith("none"), 0);
  assert.equal(menuWith("reduced"), 0);
});

test("R3-6: the JavaScript motion checks of this round go through motionAllowed", () => {
  for (const f of ["src/view/menu.js", "src/view/atlas-view.js", "src/atlas-shell.js"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.match(src, /motionAllowed\(/, f);
    assert.doesNotMatch(src, /prefers-reduced-motion: reduce/, `${f} reads the OS query on its own`);
  }
});

// Every rule in a prefers-reduced-motion block of the round's CSS has a twin under .pxd-root--motion-off.
test("R3-6 CSS: each new reduced-motion rule has a .pxd-root--motion-off twin", () => {
  const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const norm = (sel) => sel.replace(/\s+/g, " ").trim();
  for (const f of ["calendar", "chrome", "shortcut", "upload", "r6-nav", "mind", "shape-gallery"]) {
    const css = strip(readFileSync(new URL(`../src/css/${f}.css`, import.meta.url), "utf8"));
    const selectors = new Set();
    for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) for (const one of sel.split(",")) selectors.add(norm(one));
    const re = /@media \(prefers-reduced-motion: reduce\) \{/g;
    let m;
    let seen = 0;
    while ((m = re.exec(css))) {
      let depth = 1;
      let i = re.lastIndex;
      for (; depth; i++) { if (css[i] === "{") depth++; else if (css[i] === "}") depth--; }
      for (const [, sel] of css.slice(re.lastIndex, i - 1).matchAll(/([^{}]+)\{[^{}]*\}/g)) {
        for (const one of sel.split(",").map(norm).filter((s) => s.startsWith(".pxd-root "))) {
          seen++;
          const twin = one.replace(".pxd-root ", ".pxd-root.pxd-root--motion-off ");
          assert.ok(selectors.has(twin), `${f}.css: no "${twin}"`);
        }
      }
    }
    assert.ok(seen > 0, `${f}.css has a reduced-motion block`);
  }
});
