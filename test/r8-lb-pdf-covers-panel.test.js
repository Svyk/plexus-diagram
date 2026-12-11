// R8 LB-a: the library panel hands its PDF cells in Cards view to the cover code; List view shows none.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const timers = { later: () => () => {}, frame: () => () => {} };

async function setup(view) {
  const stub = createDomStub();
  const restore = stub.install();
  const ios = [];
  class FakeIO {
    constructor(cb) { this.cb = cb; this.cells = new Set(); ios.push(this); }
    observe(cell) { this.cells.add(cell); }
    unobserve(cell) { this.cells.delete(cell); }
    disconnect() { this.cells.clear(); }
  }
  stub.window.IntersectionObserver = FakeIO;
  globalThis.IntersectionObserver = FakeIO;
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const peeks = [];
  const on = {
    loadLibraryView: () => view,
    libraryCover: { peek: (url) => { peeks.push(url); return Promise.resolve("data:image/jpeg;base64,AAAA"); }, make: () => null, busy: () => false, budget: () => null },
  };
  const host = { browse: () => ({ rows: [{ string: "((pdf1))", text: "Soil report", kind: "pdf", label: "in Reading", url: "https://x.test/soil.pdf" }], queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  panel.open("search");
  await flush();
  const showAll = async () => {
    for (const io of ios) io.cb([...io.cells].map((target) => ({ target, isIntersecting: true })));
    await flush();
  };
  return { stub, restore, root, peeks, showAll, ios, cleanup: () => { delete globalThis.IntersectionObserver; restore(); } };
}

test("LB-a: a PDF result in Cards view shows its cached cover once it is in view", async (t) => {
  const f = await setup("cards");
  t.after(f.cleanup);
  const cell = f.root.querySelector(".pxd-panel__list .pxd-panel__row--cell");
  assert.equal(cell?.dataset.kind, "pdf");
  assert.equal(f.peeks.length, 0, "nothing read before it is in view");
  await f.showAll();
  assert.deepEqual(f.peeks, ["https://x.test/soil.pdf"]);
  const img = cell.querySelector(".pxd-panel__cell-body > .pxd-panel__cell-cover") || cell.querySelector(".pxd-panel__cell-cover");
  assert.equal(Boolean(img), true, "the cover sits in the cell body");
  assert.equal(img.getAttribute("src"), "data:image/jpeg;base64,AAAA");
});

test("LB-a: List view asks for no cover", async (t) => {
  const f = await setup("list");
  t.after(f.cleanup);
  await f.showAll();
  assert.deepEqual(f.peeks, []);
});
