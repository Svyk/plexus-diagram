// Fix R3 must-fix 6: one rule for every Plexus floating surface. A dialog that sets aria-modal by hand, or a new
// dialog file that neither calls markFloat nor is listed below with its reason, fails here.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createDomStub } from "./fixtures/dom-stub.js";
import { floatOwnsKeys, markFloat } from "../src/view/float-surface.js";

const SRC = new URL("../src/", import.meta.url).pathname;
function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}
const rel = (p) => p.slice(SRC.length);
const ALL = files(SRC).map((p) => ({ path: rel(p), src: readFileSync(p, "utf8") }));

// Surfaces that take the keyboard while focus is in them, with modal ones marked { modal: true }.
const SURFACES = {
  "view/board-finder.js": "float",
  "view/board-chooser.js": "modal",
  "view/block-parse.js": "float",
  "view/ask-ai.js": "float",
  "view/board-picker.js": "modal",
  "view/convert-dialog.js": "modal",
  "view/cloud-confirm.js": "modal",
  "view/shortcut-sheet.js": "modal",
  "view/halo-pop.js": "float",
  "view/region-outline.js": "float",
};
// Dialog roles that are not floating surfaces, and why.
const NOT_FLOATING = {
  "view/atlas-view.js": "the Atlas is the other root that asks (its popovers live inside it)",
  "view/board-view.js": "the board root itself and its lens popover, inside the root",
  "view/quicklook.js": "inside the board root; the board's Escape ladder closes it",
  "view/chrome.js": "the changelog and Background popovers, inside the board root (Escape ladder)",
  "view/follow-tray.js": "inside the board root, no keys",
  "view/task-popover.js": "inside the board root (its own keys, under the card)",
  "view/view-dialog.js": "inside the board root (.pxd-view-dialog has its own branch)",
  "view/region-delete-dialog.js": "inside the region layer the board routes",
  "view/region-mark.js": "drawn inside a root (region-outline marks its own)",
  "view/pdf-pin-view.js": "inside the board root, no keys",
  "view/why-pop.js": "the arrow label: routed by .pxd-why before any key gate",
  "relchips.js": "a hover preview on a Roam page: never takes focus",
  "view/pdf-pages-dialog.js": "a .pxd-view-dialog appended inside the board root (its own branch)",
  "view/contexts-drawer.js": "inside a block card in the board root",
};

test("Fix R3: no surface sets aria-modal by hand: modal ones go through markFloat({ modal: true })", () => {
  const hand = ALL.filter((f) => f.path !== "view/float-surface.js" && /setAttribute\(\s*["']aria-modal["']/.test(f.src)).map((f) => f.path);
  assert.deepEqual(hand, []);
});

test("Fix R3: every floating surface calls markFloat, modal where it blocks what is behind it", () => {
  for (const [path, kind] of Object.entries(SURFACES)) {
    const src = ALL.find((f) => f.path === path)?.src;
    assert.ok(src, path);
    assert.match(src, /markFloat\(/, `${path} is marked`);
    if (kind === "modal") assert.match(src, /markFloat\([^)]*\{\s*modal:\s*true\s*\}\)/, `${path} is modal`);
  }
});

test("Fix R3: every file that makes a dialog is either a marked surface or listed with its reason", () => {
  const dialogs = ALL.filter((f) => /setAttribute\(\s*["']role["']\s*,\s*["']dialog["']\s*\)/.test(f.src)).map((f) => f.path);
  const unknown = dialogs.filter((p) => !SURFACES[p] && !NOT_FLOATING[p]);
  assert.deepEqual(unknown, [], "a new dialog: call markFloat, or list it in NOT_FLOATING with the reason");
  for (const path of Object.keys(NOT_FLOATING)) assert.ok(ALL.some((f) => f.path === path), `${path} still exists`);
});

test("Fix R3: floatOwnsKeys: a surface outside the root by target or focus; a modal one inside the root by target", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    doc.body.append(root);
    const outside = markFloat(doc.createElement("div"));
    doc.body.append(outside);
    const field = doc.createElement("input");
    outside.append(field);
    const modal = markFloat(doc.createElement("div"), { modal: true });
    root.append(modal);
    const button = doc.createElement("button");
    modal.append(button);
    const plain = doc.createElement("div");
    root.append(plain);
    assert.equal(floatOwnsKeys(root, field, doc.body), true);
    assert.equal(floatOwnsKeys(root, doc.body, field), true, "focus in a surface outside the root");
    assert.equal(floatOwnsKeys(root, button, button), true, "a key in a modal surface inside the root");
    assert.equal(floatOwnsKeys(root, doc.body, button), false, "aimed elsewhere: the root knows its own overlay");
    assert.equal(floatOwnsKeys(root, plain, plain), false);
    assert.equal(modal.getAttribute("aria-modal"), "true");
  } finally { restore(); }
});
