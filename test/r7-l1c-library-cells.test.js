import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createLibraryPreview, plainLine, readPreview } from "../src/host/library-preview.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function setup(on = {}, host = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel };
}
const q = (root, sel) => root.querySelector(sel);
const rows = (f) => f.root.querySelectorAll(".pxd-panel__list .pxd-panel__row");
const card = (title, kind = "page") => ({ string: `[[${title}]]`, text: title, kind, label: kind });
const block = (uid, text, page) => ({ string: `((${uid}))`, text, kind: "block", label: `in ${page}` });

// A preview reader the test drives by hand: requests wait in `queue` until flush().
function fakePreview(values) {
  const queue = [];
  let cancels = 0;
  return {
    queue,
    get cancels() { return cancels; },
    request(key, cb) { queue.push({ key, cb }); },
    cancel() { cancels += 1; queue.length = 0; },
    flush() { for (const { key, cb } of queue.splice(0)) cb(values[key] || { lines: [] }); },
  };
}

test("L1-c: plainLine strips Roam markup for a preview line", () => {
  // R7 L1-i: TODO shows a box and a block ref with no reader shows the neutral mark (was: dropped, and the uid).
  assert.equal(plainLine("See [[Soil tests]] and ((abc)) {{[[TODO]]}} **now**"), "See Soil tests and \u2197 \u2610 now");
  assert.equal(plainLine("Status:: open"), "open");
});

test("L1-c: readPreview reads a page's first blocks in order, a block's page and text, and a board's boxes", () => {
  const host = {
    pullTitle(pattern, title) {
      assert.match(pattern, /:block\/children/);
      return { ":block/uid": "pg1", ":node/title": title, ":edit/time": 5, ":block/children": [
        { ":block/uid": "b2", ":block/string": "second", ":block/order": 1 },
        { ":block/uid": "b1", ":block/string": "first [[link]]", ":block/order": 0 },
      ] };
    },
    pullEntity(pattern, uid) {
      if (uid === "brd1") return { ":block/uid": uid, ":block/page": { ":node/title": "Plans" }, ":block/children": [
        { ":block/uid": "c1", ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 100, ":h": 50 } } },
        { ":block/uid": "c2", ":block/props": {} },
      ] };
      return { ":block/uid": uid, ":block/string": "Seed notes #h/green", ":edit/time": 9, ":block/page": { ":node/title": "Garden" },
        ":block/props": { ":pdf-highlight": { ":content": { ":text": "Quoted line" } } } };
    },
  };
  const page = readPreview(host, "page:Garden plan");
  assert.deepEqual(page.lines, [{ uid: "b1", text: "first link" }, { uid: "b2", text: "second" }]);
  assert.equal(page.edited, 5);
  const blk = readPreview(host, "block:abc");
  assert.equal(blk.page, "Garden");
  assert.equal(blk.hl.color, "green");
  const brd = readPreview(host, "board:brd1");
  assert.equal(brd.count, 2, "both children are cards by the one counting rule (L1-h)");
  assert.deepEqual(brd.items[0], { x: 0, y: 0, w: 100, h: 50 });
  assert.equal(readPreview({}, "page:Nope").missing, true);
});

test("L1-c: the preview reader batches, caches per key, puts visible cells first, and a cancel drops the queue", () => {
  let reads = 0;
  const host = { pullTitle: (p, title) => { reads += 1; return { ":block/uid": title, ":node/title": title, ":block/children": [] }; } };
  const jobs = [];
  const prev = createLibraryPreview({ host, later: (fn) => { jobs.push(fn); return () => {}; }, batch: 2 });
  const got = [];
  prev.request("page:A", () => got.push("A"));
  prev.request("page:B", () => got.push("B"));
  prev.request("page:C", () => got.push("C"), { front: true });
  assert.equal(reads, 0, "nothing is read on the requesting path");
  jobs.shift()();
  assert.deepEqual(got, ["C", "A"], "a visible cell jumps the queue; a batch reads two");
  prev.cancel();
  assert.equal(prev.pending(), 0);
  prev.request("page:A", () => got.push("A again"));
  assert.deepEqual(got.at(-1), "A again", "a cached key paints at once");
  assert.equal(reads, 2);
});

test("L1-c: results are card cells with a type icon, a reserved body, a foot, and hover actions; content arrives later", async (t) => {
  const preview = fakePreview({
    "page:Garden plan": { lines: [{ uid: "l1", text: "Beds by the fence" }, { uid: "l2", text: "Water at dawn" }], edited: Date.now() - 2 * 3600e3 },
    "block:blk1": { text: "Tomatoes need stakes", page: "Garden", edited: Date.now() - 60e3, lines: [] },
  });
  const f = setup({ preview }, { browse: () => ({ rows: [card("Garden plan"), block("blk1", "Tomatoes need stakes", "Garden")], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const [page, blk] = rows(f);
  assert.ok(page.classList.contains("pxd-panel__row--cell"));
  assert.equal(page.dataset.kind, "page");
  assert.ok(page.querySelector(".bp3-icon-document"));
  assert.ok(blk.querySelector(".bp3-icon-paragraph"));
  assert.equal(page.querySelector(".pxd-panel__cell-body").children.length, 0, "the body is empty until the read lands");
  assert.deepEqual(preview.queue.map((j) => j.key), ["page:Garden plan", "block:blk1"]);
  assert.ok(page.querySelector(".pxd-panel__cell-add"));
  assert.ok(page.querySelector(".pxd-panel__cell-side"));
  preview.flush();
  assert.deepEqual(page.querySelectorAll(".pxd-panel__cell-line").map((n) => n.textContent), ["Beds by the fence", "Water at dawn"]);
  assert.equal(page.querySelectorAll(".pxd-panel__cell-line")[0].dataset.uid, "l1");
  assert.equal(page.querySelector(".pxd-panel__cell-age").textContent, "2 h ago");
  assert.equal(blk.querySelector(".pxd-panel__cell-line--own").textContent, "Tomatoes need stakes");
  // A new search drops what was queued.
  const before = preview.cancels;
  const input = q(f.root, ".pxd-panel__input");
  input.value = "x";
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  assert.ok(preview.cancels > before);
});

test("L1-c: search terms are marked in the title and the content", async (t) => {
  const preview = fakePreview({ "page:Garden plan": { lines: [{ uid: "l1", text: "garden beds" }] } });
  const f = setup({ preview }, { librarySearch: () => ({ rows: [card("Garden plan")], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  const input = q(f.root, ".pxd-panel__input");
  input.value = "garden";
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await tick();
  const r = rows(f)[0];
  assert.equal(r.querySelector(".pxd-panel__row-text .pxd-panel__mark")?.textContent, "Garden");
  preview.flush();
  assert.equal(r.querySelector(".pxd-panel__cell-line .pxd-panel__mark")?.textContent, "garden");
});

test("L1-c: a click on an item already on the board goes to its card; + adds again; Shift-click and the sidebar button open it in the sidebar", async (t) => {
  const added = [];
  const went = [];
  const side = [];
  const f = setup({
    isOnBoard: (s) => s === "[[Here]]",
    addBeside: (s) => added.push(s),
    goToCard: (s) => { went.push(s); return true; },
    openInSidebar: (s) => side.push(s),
  }, { browse: () => ({ rows: [card("Here"), card("Elsewhere")], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const [here, other] = rows(f);
  assert.equal(here.querySelector(".pxd-panel__row-on").textContent, "On board");
  assert.equal(here.querySelector(".pxd-panel__cell-add").getAttribute("aria-label"), "Add again");
  here.click();
  assert.deepEqual(went, ["[[Here]]"]);
  assert.deepEqual(added, []);
  f.stub.dispatch(here.querySelector(".pxd-panel__cell-add"), "click", { bubbles: true });
  assert.deepEqual(added, ["[[Here]]"]);
  other.click();
  assert.deepEqual(added, ["[[Here]]", "[[Elsewhere]]"]);
  f.stub.dispatch(other, "click", { shiftKey: true });
  f.stub.dispatch(other.querySelector(".pxd-panel__cell-side"), "click", { bubbles: true });
  assert.deepEqual(side, ["[[Elsewhere]]", "[[Elsewhere]]"]);
  assert.equal(added.length, 2);
});

test("L1-c: List view asks for no content; switching to Cards fills the cells", async (t) => {
  const preview = fakePreview({ "page:Garden plan": { lines: [{ uid: "l1", text: "Beds" }] } });
  const f = setup({ preview, loadLibraryView: () => "list" }, { browse: () => ({ rows: [card("Garden plan")], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  assert.equal(preview.queue.length, 0);
  f.root.querySelectorAll(".pxd-panel__view-btn").find((b) => b.dataset.libview === "cards").click();
  assert.deepEqual(preview.queue.map((j) => j.key), ["page:Garden plan"]);
});

test("L1-c: cell CSS keeps cells 132-156 px tall, leaves the picture grid alone, and respects reduced motion", () => {
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  const h = Number(/> \.pxd-panel__row--cell \{[^}]*?height: (\d+)px/.exec(css)?.[1]);
  assert.ok(h >= 132 && h <= 156, String(h));
  assert.match(css, /\.pxd-panel__list:not\(\.pxd-panel__list--grid\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /\[[^\]]+\]\s*[>+~ ]\s*[.#a-z]/i, "no attribute test left of a combinator");
});

test("L1-c: two card columns from a 340 px panel (list 308 px), one column below it", () => {
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  const rule = /\.pxd-panel__pane--cards > \.pxd-panel__list:not\(\.pxd-panel__list--grid\) \{([^}]*)\}/.exec(css)?.[1] || "";
  const min = Number(/minmax\((\d+)px/.exec(rule)?.[1]);
  const gap = Number(/gap: (\d+)px/.exec(rule)?.[1]);
  const cols = (list) => Math.max(1, Math.floor((list + gap) / (min + gap)));
  // The list is the panel width less 32 px of panel padding and scrollbar (measured live: 340 -> 308).
  assert.equal(cols(340 - 32), 2);
  assert.equal(cols(339 - 32), 1);
  assert.equal(cols(420 - 32), 2);
  assert.equal(cols(520 - 32), 3);
});

test("L1-c: the On board badge sits in the foot line, so the title keeps the cell's width", () => {
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  const rule = /\.pxd-panel__row--cell > \.pxd-panel__row-on \{([^}]*)\}/.exec(css)?.[1] || "";
  assert.ok(Number(/order: (\d+)/.exec(rule)?.[1]) >= 20, rule);
});
