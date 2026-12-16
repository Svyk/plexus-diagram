// Margin notes round, unit BE item 3: the view's side of D3. Which arrows write the graph link, and the derived arrow's
// "Remove link from graph" button.
import assert from "node:assert/strict";
import test from "node:test";
import { wantsGraphLink } from "../src/model/mark-ends.js";
import { createChrome } from "../src/view/chrome.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

test("wantsGraphLink: a mark the clipping shows, or a highlight card; nothing else", () => {
  const marks = new Map([["hl0000001", ["clipcard1"]]]);
  const clip = { type: "card", kind: "block" };
  assert.equal(wantsGraphLink({ to: "clipcard1", toBlock: "hl0000001" }, clip, marks), true);
  assert.equal(wantsGraphLink({ to: "clipcard2", toBlock: "hl0000001" }, clip, marks), false, "another card's mark");
  assert.equal(wantsGraphLink({ to: "clipcard1", toBlock: "row000001" }, clip, marks), false, "a child row end");
  assert.equal(wantsGraphLink({ to: "hlcard001" }, { type: "card", kind: "highlight" }, null), true);
  assert.equal(wantsGraphLink({ to: "notecard1" }, { type: "card", kind: "block" }, marks), false);
  assert.equal(wantsGraphLink({ to: "hlcard001", graphLink: false }, { type: "card", kind: "highlight" }, null), false);
});

function setup(on) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const timers = { later: () => () => {}, frame: () => () => {} };
  const chrome = createChrome({ doc: stub.document, root, version: "1.2.0", settings: {}, timers, on });
  const show = (model) => {
    chrome.ctx.show("link", model, () => ({ kind: "link", rect: { x: 100, y: 100, w: 100, h: 50 } }));
    return root.querySelector(".pxd-ctx");
  };
  return { restore, show };
}

test("link ctx: an attribute link offers Remove link from graph; a ref link does not", (t) => {
  let removed = 0;
  const f = setup({ pinLink: () => {}, removeGraphLink: () => { removed += 1; } });
  t.after(f.restore);
  const ctx = f.show({ kind: "attr", sources: [] });
  const btn = ctx.querySelector(".pxd-ctx__unlink-graph");
  assert.ok(btn);
  assert.equal(btn.getAttribute("aria-label"), "Remove link from graph");
  assert.equal(btn.getAttribute("data-tip"), "ctx.unlink-graph");
  assert.ok(TIP_TEXT["ctx.unlink-graph"]);
  btn.click();
  assert.equal(removed, 1);
  const ref = f.show({ kind: "ref", sources: [] });
  assert.equal(ref.querySelector(".pxd-ctx__unlink-graph"), null);
});
