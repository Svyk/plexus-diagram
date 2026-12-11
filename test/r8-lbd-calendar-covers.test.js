// R8 LB-d5: a calendar day's PDF cells keep their cover watch after the panel closes and reopens, and after the
// library's results are cleared (a new search), as switching the view already did. The day list makes every day row a
// block cell today, so the test gives one day cell a PDF (r.pxdPdf, as makeCell sets it) to reach the re-watch.
import assert from "node:assert/strict";
import test from "node:test";

import { dailyPageTitle } from "../src/model/schema.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const timers = { later: () => () => {}, frame: () => () => {} };
const D = (y, m, d) => new Date(y, m - 1, d);

async function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const ios = [];
  class FakeIO {
    constructor(cb, opts) { this.cb = cb; this.opts = opts || {}; this.cells = new Set(); ios.push(this); }
    observe(cell) { this.cells.add(cell); }
    unobserve(cell) { this.cells.delete(cell); }
    disconnect() { this.cells.clear(); }
  }
  stub.window.IntersectionObserver = FakeIO;
  globalThis.IntersectionObserver = FakeIO;
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const month = {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)), exists: i + 1 === 2, count: i + 1 === 2 ? 1 : 0,
      rows: i + 1 === 2 ? [{ string: "((pdfday01))", text: "Soil report", kind: "pdf", url: "https://x.test/soil.pdf" }] : [],
      lines: [], created: [], createdCount: 0, edited: [], editedCount: 0,
    }])),
  };
  const reader = { peekMonth: (y, m) => (`${y}-${m}` === "2026-11" ? month : null), readMonth: (y, m) => Promise.resolve(`${y}-${m}` === "2026-11" ? month : null), peekYear: () => null, readYear: () => Promise.resolve(null) };
  const on = {
    now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
    loadLibraryView: () => "cards",
    calendarReader: () => reader,
    loadJournal: () => ({ rows: [] }),
    libraryCover: { peek: () => Promise.resolve(null), make: () => null, busy: () => true, budget: () => null },
  };
  const host = { browse: () => ({ rows: [{ string: "((pdf1))", text: "Other", kind: "pdf", label: "in Reading", url: "https://x.test/other.pdf" }], queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  const dayCell = () => root.querySelector(".pxd-lcal__list .pxd-panel__row--cell");
  const asPdf = (cell) => { cell.pxdPdf = { url: "https://x.test/soil.pdf", string: "((pdfday01))" }; return cell; };
  // The cover code's observers use rootMargin 0px; the cell preview's use 160px.
  const watched = (cell) => ios.some((io) => io.opts.rootMargin === "0px" && io.cells.has(cell));
  return { stub, panel, dayCell, asPdf, watched, cleanup: () => { delete globalThis.IntersectionObserver; restore(); } };
}

test("LB-d5: a day's PDF cell is watched again after the panel closes and reopens", async (t) => {
  const f = await setup();
  t.after(f.cleanup);
  f.panel.open("journal");
  await tick();
  const cell = f.dayCell();
  assert.ok(cell, "the day lists a cell");
  f.asPdf(cell);
  f.panel.close();
  assert.equal(f.watched(cell), false, "closed: nothing is watched");
  f.panel.open("journal");
  await tick();
  assert.equal(f.dayCell() === cell, true, "the day list is not rebuilt on open");
  assert.equal(f.watched(cell), true, "reopening watches the day's PDF cells again");
});

test("LB-d5: a day's PDF cell is watched again after the results are cleared by a search", async (t) => {
  const f = await setup();
  t.after(f.cleanup);
  f.panel.open("journal");
  await tick();
  const cell = f.asPdf(f.dayCell());
  f.panel.findRelated({ query: "Other" });
  await tick();
  f.panel.open("journal");
  await tick();
  assert.equal(f.dayCell() === cell, true);
  assert.equal(f.watched(cell), true, "the results clear stopped every watch; the day's cells are watched again");
});
