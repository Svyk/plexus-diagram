// LIVE-T: defects found in the web and EPUB readers in a real Roam window, each pinned by a test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { createKitHost } from "../src/margin/kit-host.js";
import { createTextMargin } from "../src/view/text-margin.js";
import { createWebReader } from "../src/view/web-pane.js";

const css = (file) => readFileSync(new URL(`../src/css/${file}`, import.meta.url), "utf8");
// Declarations of the first rule whose selector list holds `selector` exactly.
function rule(text, selector) {
  for (const m of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(",").map((s) => s.trim()).includes(selector)) {
      return Object.fromEntries(m[2].split(";").map((d) => d.split(":").map((x) => x.trim())).filter((d) => d[0]));
    }
  }
  return null;
}
const keepsHeight = (decl) => Boolean(decl) && (decl["flex-shrink"] === "0" || /^0 0\b|^none$/.test(decl.flex || ""));

// Live: in a pane 558 px tall the article took the shrink and so did the head: the head was 20 px for 58 px of
// content, the actions row sat over the Close button (hit test at its centre = the actions row) and Close did nothing.
test("web reader: the head and the actions row never shrink under the article", () => {
  const text = css("web-pane.css");
  assert.ok(keepsHeight(rule(text, ".pxd-root .pxd-web-pane__head")), "head keeps its height");
  assert.ok(keepsHeight(rule(text, ".pxd-root .pxd-web-pane__actions")), "actions row keeps its height");
  assert.equal(rule(text, ".pxd-root .pxd-web-pane__scroll")?.["min-height"], "0", "the article scrolls instead");
});

// Live: Note made the highlight and its note, focused the note's box and stopped there; typing went nowhere until the
// user clicked into the note. The box's Roam block now gets the caret.

test("kit host editNote: Roam's caret goes into the note's rendered block, in that block's window", (t) => {
  const stub = kitReadyDom(createDomStub());
  t.after(stub.install());
  const doc = stub.document;
  const calls = [];
  const owned = [];
  const host = { api: { ui: { setBlockFocusAndSelection: (arg) => { calls.push(arg); return Promise.resolve(); } } }, noteFocusWindow: (w) => owned.push(w) };
  const kit = createKitHost({ margin: {}, host, doc });
  const box = doc.createElement("div");
  box.className = "mgn-note";
  box.setAttribute("data-note-id", "n1");
  const body = doc.createElement("div");
  box.append(body);
  doc.body.append(box);
  assert.equal(kit.editNote("n1", box), false, "nothing rendered yet");
  const input = doc.createElement("div");
  input.id = "block-input-mgnW7-body-n1";
  body.append(input);
  assert.equal(kit.editNote("n1", box), true);
  assert.deepEqual(calls, [{ location: { "block-uid": "n1", "window-id": "mgnW7-body" } }]);
  assert.deepEqual(owned, ["mgnW7-body"], "Plexus knows the window, so its edit exit can end it");
  assert.equal(kit.editNote("n2", box), false, "another note's block is not this one");
});

test("showNote: the new note's box is focused and then Roam's caret is put in its block", async (t) => {
  const stub = kitReadyDom(createDomStub());
  t.after(stub.install());
  recordingResizeObserver(stub);
  const doc = stub.document;
  const el = (tag, cls, parent) => { const n = doc.createElement(tag); n.className = cls; parent.append(n); return n; };
  const root = el("div", "pxd-root", doc.body);
  const pane = el("div", "pxd-web-pane", root);
  const scroll = el("div", "pxd-web-pane__scroll", pane);
  const text = el("div", "pxd-web-pane__text", scroll);
  pane._rect = rect(0, 0, 420, 800);
  scroll._rect = rect(0, 60, 420, 700);
  text._rect = rect(16, 60, 388, 400);
  const p = el("p", "pxd-web-pane__p", text);
  p.setAttribute("data-para", "0");
  p._rect = rect(16, 100, 388, 48);
  p.append("Leaves picked in spring are steeped briefly. ");
  const m = el("mark", "pxd-web-pane__mark", p);
  m.setAttribute("data-pxd-hl", "hl0");
  m._rect = rect(40, 102, 120, 18);
  m.append("steeped briefly");
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "", parent: "hl0" }] });
  const edits = [];
  const kitHost = margin.kitHost;
  margin.kitHost = (opts) => ({ ...kitHost(opts), editNote: (id, box) => { edits.push([id, box?.getAttribute?.("data-note-id")]); return true; } });
  const tm = createTextMargin({ doc, margin, pane: () => pane, scroller: () => scroll, text: () => text, onLayout: () => () => {}, highlightAt: () => "", setWide: () => {} });
  t.after(() => tm.dispose());
  tm.setAnchors([{ uid: "hl0", color: "yellow", text: "steeped briefly" }]);
  for (let i = 0; i < 4; i += 1) { await new Promise((r) => setImmediate(r)); stub.flushFrames(); }
  assert.equal(await tm.showNote("n1"), true);
  for (let i = 0; i < 3; i += 1) { await new Promise((r) => setImmediate(r)); stub.flushFrames(); }
  assert.deepEqual(edits, [["n1", "n1"]], "the caret is asked for once, in the note's own box");
});

test("web reader: start code can ask whether a node is margin content (LIVE-T)", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    stub.document.body.append(root);
    const reader = createWebReader({ doc: stub.document, root, host: {}, session: null, itemOf: () => null, rectOf: () => null, toast() {}, margin: null });
    const kit = stub.document.createElement("div");
    kit.className = "mgn-root";
    const ta = stub.document.createElement("textarea");
    kit.append(ta);
    const plain = stub.document.createElement("p");
    root.append(kit, plain);
    assert.equal(typeof reader.inMargin, "function");
    assert.equal(reader.inMargin(ta), true);
    assert.equal(reader.inMargin(plain), false);
    reader.dispose?.();
  } finally { restore(); }
});
