// R8 LA-f6: Space opens a quick look only when the arrow keys last moved the choice in the list. An arrow that only
// moved the text caret makes the next space text again. Made-up rows only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const timers = { later: () => () => {}, frame: () => () => {} };
const page = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const ql = { open: false, opened: [] };
  const on = {
    quickLook: (entry) => { ql.opened.push(entry.string); ql.open = true; return true; },
    isQuickLookOpen: () => ql.open,
    closeQuickLook: () => { ql.open = false; },
  };
  const host = { browse: () => ({ rows: ["Apple pie", "Apple tart", "Pie crust"].map(page), queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, ql };
}
const key = (f, target, k) => f.stub.dispatch(target, "keydown", { key: k, bubbles: true });

test("LA-f6: List view, typed text, Down, then Left three times moves the caret; Space is text", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.stub.dispatch(f.root.querySelector('[data-libview="list"]'), "click", { bubbles: true });
  const input = f.root.querySelector(".pxd-panel__input");
  input.value = "applepie";
  input.selectionStart = 8;
  input.selectionEnd = 8;
  key(f, input, "ArrowDown");
  for (let i = 0; i < 3; i += 1) {
    const ev = key(f, input, "ArrowLeft");
    assert.equal(ev.defaultPrevented, false, "Left moves the caret");
    input.selectionStart -= 1;
    input.selectionEnd -= 1;
  }
  const sp = key(f, input, " ");
  assert.equal(sp.defaultPrevented, false, "the space is typed");
  assert.deepEqual(f.ql.opened, [], "no quick look");
});

test("LA-f6: Down then Space still opens the quick look of the chosen row", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.stub.dispatch(f.root.querySelector('[data-libview="list"]'), "click", { bubbles: true });
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, "ArrowDown");
  const sp = key(f, input, " ");
  assert.equal(sp.defaultPrevented, true);
  assert.deepEqual(f.ql.opened, ["[[Apple tart]]"]);
});
