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
  "view/hl-actions-editor.js": "modal",
  "view/lift-dialog.js": "modal",
  "view/print-dialog.js": "modal",
  "view/convert-dialog.js": "modal",
  "view/cloud-confirm.js": "modal",
  "view/shortcut-sheet.js": "modal",
  "view/halo-pop.js": "float",
  "view/region-outline.js": "float",
  // Fix R4: body-mounted menus and popovers.
  "view/page-chips.js": "modal",
  "view/command-sheet.js": "modal",
  "cardchips.js": "float",
  "view/card-focus-popover.js": "float",
  "view/study-modal.js": "modal",
  // HEP-11: the note box on a PDF page (modal: Enter and Escape are its own while it is open).
  "view/pdf-annotate-layer.js": "modal",
  // HEP-14: the web reader pane (its note, paste box and Escape are its own while focus is in it).
  "view/web-pane.js": "modal",
  // HEP-12: the video pane (its note field and paste box take Enter, Backspace and Escape).
  "view/video-pane.js": "modal",
  // MN-14: a margin note's ink, larger (its Close button takes focus; Escape closes it). It sits in the margin's root
  // or the kit's popover, else on the body: not modal, a press outside closes it.
  "margin/kit-host.js": "float",
};
// Dialog roles that are not floating surfaces, and why.
const NOT_FLOATING = {
  "view/atlas-view.js": "the Atlas is the other root that asks (its popovers live inside it)",
  "view/atlas-unfold.js": "the unfolded tile lives inside the Atlas root, and the Atlas view hands it the keys",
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
  "view/calendar-dialog.js": "a .pxd-view-dialog appended inside the board root (its own branch)",
  "view/contexts-drawer.js": "inside a block card in the board root",
  // Fix R4: menus, listboxes and body-mounted nodes that are not floating surfaces.
  "view/menu.js": "the board's context menu, inside the board root (the board's own key branch)",
  "view/edge-endpoints.js": "the arrow end block picker, inside the board root",
  "view/ask-composer.js": "inside the Ask AI surface, which is marked",
  "view/panel.js": "the Add panel's sort menu, inside the board root",
  "view/read-drawer.js": "the reading pane's highlight list, inside the board root",
  "view/read-pane.js": "the reading pane, inside the board root",
  "view/parse-view.js": "Parse Lab popovers, inside the parse view's own root",
  "view/hit-shield.js": "a transparent pointer shield: never takes focus or keys",
  "view/outline-drop.js": "the Option-drag-out badge and drop line on the body: aria-hidden, pointer-events none, no role, no focus, no keys",
  "view/clipboard-io.js": "a hidden textarea for one copy, removed at once",
  "view/region-open.js": "a hover popover of a region link with no focusable content",
  "view/press-grow.js": "R6 F1b S1: the open's grow panel on the body: pointer-events none, no focus, no keys, gone in a moment",
  "feature.js": "R7 C1: the image pulse, a pointer-events none box that takes no focus and no keys (the command sheet moved to view/command-sheet.js)",
  "view/read-margin.js": "the PDF reader's note menu, put right after its note's menu button inside the reading pane (.pxd-read, in the board root; the board leaves .pxd-read keys alone): its own keydown closes it on Escape",
  "host/roam.js": "Fix F-L3-1: a hidden off-screen block mount, unmounted and removed in the same call (resyncStaleFocus)",
};
// Fix R4: menus taken from the body by a board (the links menus) are marked where they are made.
const BOARD_POPUPS = [["view/board-view.js", "pxd-linksmenu", 2]];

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
  // Fix R4: a menu or a listbox, and any node mounted on the document body, count as well.
  const ROLE = /setAttribute\(\s*["']role["']\s*,\s*["'](?:dialog|menu|listbox)["']\s*\)/;
  const BODY = /(?:doc|document)\.body\??\.(?:append|appendChild|prepend)\(|,\s*(?:doc|document)\.body\s*\)|\(\s*(?:doc|document)\.body\s*\|\|[^)]*\)\??\.(?:append|appendChild)\(/;
  const dialogs = ALL.filter((f) => f.path !== "extension.js" && (ROLE.test(f.src) || BODY.test(f.src))).map((f) => f.path);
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

test("Fix R4: the board's body-mounted menus are marked where they are made", () => {
  for (const [path, cls, n] of BOARD_POPUPS) {
    const src = ALL.find((f) => f.path === path).src;
    const marked = src.split(`"${cls} pxd-root"`).slice(1).filter((chunk) => /^[^\n]*\n\s*markFloat\(menu\)/.test(chunk));
    assert.equal(marked.length, n, `${cls} is marked at each place it is made`);
  }
});

test("Fix R4: an open modal surface outside the root owns the keys even when focus fell to the body", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    doc.body.append(root);
    const card = doc.createElement("div");
    root.append(card);
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), false, "nothing open");
    const loose = markFloat(doc.createElement("div"));
    doc.body.append(loose);
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), false, "a non-modal surface without focus leaves the keys");
    const modal = markFloat(doc.createElement("div"), { modal: true });
    doc.body.append(modal);
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), true);
    assert.equal(floatOwnsKeys(root, card, card), true, "even a key aimed at a card behind it");
    modal.remove();
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), false, "closed: the board has its keys back");
    const inside = markFloat(doc.createElement("div"), { modal: true });
    root.append(inside);
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), false, "a modal one inside the root is the root's own overlay");
  } finally { restore(); }
});
