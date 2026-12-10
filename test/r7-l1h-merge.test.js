// R7 L1-h, after merging L2-e: closing the panel also disconnects the calendar day cells' observers. Made-up pages only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const tick = () => new Promise((r) => setTimeout(r, 0));

test("L1-h 3 after L2-e: closing the panel disconnects every cell observer, the calendar day cells' too", async () => {
  const made = [];
  class FakeIO {
    constructor(cb, opts) { this.root = opts?.root || null; this.live = 0; this.off = false; made.push(this); }
    observe() { this.live += 1; }
    unobserve() { this.live = Math.max(0, this.live - 1); }
    disconnect() { this.off = true; this.live = 0; }
  }
  const had = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = FakeIO;
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const month = {
      year: 2026, month: 12, complete: true, readAt: 1,
      days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
        title: dailyPageTitle(D(2026, 12, i + 1)), exists: i + 1 === 2, count: i + 1 === 2 ? 1 : 0,
        rows: [], lines: [],
        created: i + 1 === 2 ? [{ uid: "g1", title: "Garden plan" }, { uid: "g2", title: "Tool shed" }] : [],
        createdCount: i + 1 === 2 ? 2 : 0, edited: [], editedCount: 0,
      }])),
    };
    const reader = { peekMonth: () => month, readMonth: () => Promise.resolve(month), peekYear: () => null, readYear: () => Promise.resolve(null) };
    const on = {
      now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
      calendarReader: () => reader,
      loadJournal: () => ({ rows: [] }),
      preview: { request() {}, cancel() {} },
      loadLibraryView: () => "cards",
      saveLibraryView() {},
      isOnBoard: () => false,
    };
    const panel = createPanel({ doc: stub.document, root, host: {}, timers: { later: () => () => {}, frame: () => () => {} }, on });
    panel.open("journal");
    await tick();
    await tick();
    const day = made.filter((io) => io.root && io.root !== root.querySelector(".pxd-panel__list"));
    assert.equal(day.length > 0 && day.some((io) => io.live > 0), true, `day cells are watched (${made.length} observers)`);
    panel.dispose();
    assert.equal(made.every((io) => io.off || io.live === 0), true, "no observer is left watching a cell");
  } finally {
    restore();
    if (had === undefined) delete globalThis.IntersectionObserver; else globalThis.IntersectionObserver = had;
  }
});
