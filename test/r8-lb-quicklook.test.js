// R8 LB-c: Space on a library result opens the board's Quick Look; Space or Escape closes it, arrows follow.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LIBRARY_QL_UID, libraryQuickItem } from "../src/model/library.js";
import { createPanel } from "../src/view/panel.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const timers = { later: () => () => {}, frame: () => () => {} };
const page = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

test("LB-c: a library result becomes a preview item; nothing is read but the block's own text", () => {
  const reads = [];
  const blockString = (uid) => { reads.push(uid); return uid === "pdf1" ? "{{pdf: https://x.test/a.pdf}}" : "board text"; };
  const pg = libraryQuickItem({ string: "[[Seed list]]", kind: "page", text: "Seed list" }, { blockString });
  assert.equal(pg.kind, "page");
  assert.equal(pg.title, "Seed list");
  assert.equal(pg.uid, LIBRARY_QL_UID, "not a real board item");
  const blk = libraryQuickItem({ string: "((abc123xyz))", kind: "block", text: "Water at dawn" }, { blockString });
  assert.equal(blk.kind, "block");
  assert.equal(blk.target.uid, "abc123xyz");
  const pdf = libraryQuickItem({ string: "((pdf1))", kind: "pdf", text: "Soil report", url: "https://x.test/a.pdf" }, { blockString });
  assert.equal(pdf.kind, "pdf");
  assert.equal(pdf.libPdf.url, "https://x.test/a.pdf");
  assert.equal(pdf.string, "{{pdf: https://x.test/a.pdf}}");
  const brd = libraryQuickItem({ string: "((brd1))", kind: "board", text: "Plans", count: 7 }, { blockString });
  assert.equal(brd.kind, "board");
  assert.equal(brd.qlCount, 7);
  assert.equal(libraryQuickItem({ string: "plain", kind: "block" }), null);
  assert.deepEqual(reads, ["pdf1", "brd1"], "a block.s text is read by Quick Look itself");
});

function setup(rows = ["Alpha", "Beta", "Gamma"]) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const ql = { open: false, opened: [], closes: 0, added: [] };
  const on = {
    quickLook: (entry) => { ql.opened.push(entry); ql.open = true; return true; },
    isQuickLookOpen: () => ql.open,
    closeQuickLook: () => { ql.open = false; ql.closes += 1; },
    addBeside: (s) => ql.added.push(s),
  };
  const host = { browse: () => ({ rows: rows.map(page), queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, ql, win: stub.window, doc: stub.document };
}
const key = (f, target, k, extra = {}) => f.stub.dispatch(target, "keydown", { key: k, bubbles: true, ...extra });

test("LB-c: Space after the arrow keys opens a quick look of the chosen result and places nothing", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, "ArrowDown");
  const ev = key(f, input, " ");
  assert.equal(ev.defaultPrevented, true, "no space typed into the search");
  assert.equal(f.ql.opened.length, 1);
  assert.equal(f.ql.opened[0].string, "[[Beta]]");
  assert.equal(f.ql.opened[0].kind, "page");
  assert.equal(f.ql.added.length, 0, "nothing is placed");
});

test("LB-c: a space typed into the search after a letter stays text", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  input.value = "a";
  f.stub.dispatch(input, "input", {});
  const ev = key(f, input, " ");
  assert.equal(ev.defaultPrevented, false, "the browser types the space");
  assert.equal(f.ql.opened.length, 0);
});

test("LB-c: while open, arrows step to the next result and the quick look follows; Space closes and focus is back in the field", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, " ");
  f.doc.activeElement = f.doc.body;
  const down = key(f, f.doc.body, "ArrowDown");
  assert.equal(down.defaultPrevented, true);
  assert.equal(down.propagationStopped, true, "the board and Roam do not see it");
  assert.deepEqual(f.ql.opened.map((e) => e.string), ["[[Alpha]]", "[[Beta]]"]);
  assert.equal(f.root.querySelector(".pxd-panel__row--active")?.dataset.string, "[[Beta]]");
  const sp = key(f, f.doc.body, " ");
  assert.equal(sp.propagationStopped, true);
  assert.equal(f.ql.open, false);
  assert.equal(f.doc.activeElement === input, true, "focus returns to the library");
  key(f, f.doc.body, "ArrowDown");
  assert.equal(f.ql.opened.length, 2, "after close the window listener is gone");
});

test("LB-c: Escape closes it too", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, " ");
  const esc = key(f, f.doc.body, "Escape");
  assert.equal(esc.defaultPrevented, true);
  assert.equal(f.ql.open, false);
  assert.equal(f.ql.closes, 1);
  assert.equal(f.panel.isOpen(), true, "the library stays open");
});

test("LB-c: a calendar day's cell takes focus; Space opens its quick look and Escape gives focus back to that cell", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const D = (y, m, d) => new Date(y, m - 1, d);
  const month = {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)), exists: i + 1 === 2, count: i + 1 === 2 ? 3 : 0,
      rows: [], lines: [],
      created: i + 1 === 2 ? [{ uid: "g1", title: "Garden plan" }, { uid: "g2", title: "Tool shed" }] : [],
      createdCount: i + 1 === 2 ? 2 : 0, edited: [], editedCount: 0,
    }])),
  };
  const reader = { peekMonth: (y, m) => (`${y}-${m}` === "2026-11" ? month : null), readMonth: (y, m) => Promise.resolve(`${y}-${m}` === "2026-11" ? month : null), peekYear: () => null, readYear: () => Promise.resolve(null) };
  const ql = { open: false, opened: [] };
  const on = {
    now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
    calendarReader: () => reader,
    loadJournal: () => ({ rows: [] }),
    quickLook: (entry) => { ql.opened.push(entry.string); ql.open = true; return true; },
    isQuickLookOpen: () => ql.open,
    closeQuickLook: () => { ql.open = false; },
  };
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on });
  panel.open("journal");
  await tick();
  await tick();
  const cells = [...root.querySelectorAll(".pxd-lcal__list .pxd-panel__row--cell")];
  const shed = cells.find((r) => r.dataset.string === "[[Tool shed]]");
  assert.ok(shed, "the day lists Tool shed");
  assert.equal(shed.getAttribute("tabindex"), "-1", "a day cell can hold focus");
  const list = shed.parentElement;
  const inList = cells.filter((c) => c.parentElement === list);
  assert.deepEqual(inList.map((c) => c.getAttribute("tabindex")), ["0", ...inList.slice(1).map(() => "-1")], "one Tab stop per day list: its first cell");
  inList[0].focus();
  stub.dispatch(inList[0], "focusin", {});
  stub.dispatch(inList[0], "keydown", { key: "ArrowDown" });
  assert.equal(stub.document.activeElement === inList[1], true, "Down steps to the next cell");
  assert.deepEqual([inList[0].getAttribute("tabindex"), inList[1].getAttribute("tabindex")], ["-1", "0"], "the Tab stop moves with it");
  shed.focus();
  stub.dispatch(shed, "focusin", {});
  const sp = stub.dispatch(shed, "keydown", { key: " " });
  assert.equal(sp.defaultPrevented, true);
  assert.deepEqual(ql.opened, ["[[Tool shed]]"]);
  stub.document.activeElement = stub.document.body;
  stub.dispatch(stub.document.body, "keydown", { key: "Escape" });
  assert.equal(ql.open, false);
  assert.equal(stub.document.activeElement === shed, true, "focus is back on the day cell");
});

test("LB-c: the board view opens its own Quick Look from the result and reads PDFs from the result's url", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /quickLook: \(entry\) => \{\n\s+const item = libraryQuickItem\(entry/);
  assert.match(src, /pdfOf: \(item\) => \(item\?\.libPdf \?/);
  const ql = readFileSync(new URL("../src/view/quicklook.js", import.meta.url), "utf8");
  assert.match(ql, /Number\.isFinite\(item\.qlCount\)/);
});

test("LB-c (merge): a space after any other key, a click in the field or reopening the library is text", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, "End");
  assert.equal(key(f, input, " ").defaultPrevented, false, "End then Space types a space");
  key(f, input, "ArrowDown");
  f.stub.dispatch(input, "pointerdown", { bubbles: true });
  assert.equal(key(f, input, " ").defaultPrevented, false, "a click in the field then Space types a space");
  key(f, input, "ArrowDown");
  f.panel.close();
  f.panel.open("search");
  await tick();
  assert.equal(key(f, input, " ").defaultPrevented, false, "after reopening, Space types a space");
  key(f, input, "Shift");
  key(f, input, "ArrowDown");
  assert.equal(key(f, input, " ").defaultPrevented, true, "the arrows still choose a result for Space");
  assert.equal(f.ql.opened.length, 1);
});

test("LA-f7: a quick look opened from the library closes with the library, and its keys go with it", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  key(f, input, "ArrowDown");
  key(f, input, " ");
  assert.equal(f.ql.open, true);
  f.panel.close();
  assert.equal(f.ql.open, false, "the quick look closed with the panel");
  assert.equal(f.ql.closes, 1);
  // The window no longer hands Space or the arrows to the library.
  const ev = f.stub.dispatch(f.win, "keydown", { key: "ArrowDown" });
  assert.equal(ev.defaultPrevented, false);
  assert.equal(f.ql.opened.length, 1, "no quick look follows an arrow after the close");
});
