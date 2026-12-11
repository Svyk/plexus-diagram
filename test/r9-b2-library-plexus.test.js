// R9 B2: the library panel's chip tooltips, and roam-plexus Drawings and Shapes chips, search and covers.
import assert from "node:assert/strict";
import test from "node:test";

import { CARD_MIME } from "../src/model/drop.js";
import { resetLibraryCoverFailures } from "../src/view/library-covers.js";
import { createPanel } from "../src/view/panel.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const pageCard = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

const DRAWINGS = [
  { string: "((d1))", kind: "drawing", text: "Garden sketch", label: "Garden", coverKey: "rp:d:d1@1" },
  { string: "((d2))", kind: "drawing", text: "Arrow flow", label: "Notes", coverKey: "rp:d:d2@2" },
];
const SHAPES = [
  { string: "((s1))", kind: "shape", text: "Arrow right", label: "Arrows", library: "Visual notes", coverKey: "rp:s:x1@h1", w: 200, h: 180 },
  { string: "((s2))", kind: "shape", text: "Cloud", label: "Weather", library: "Visual notes", coverKey: "rp:s:x2@h2", w: 200, h: 180 },
];

function fakePlexus({ available = true, drawings = DRAWINGS, shapes = SHAPES, owned = ["d1", "s1"], openResult = true, peek = null } = {}) {
  const calls = { find: [], peek: [], make: [], open: [], cancel: 0 };
  const listeners = new Set();
  const gates = new Map();
  let avail = available;
  const px = {
    calls,
    gates,
    available: () => avail,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    warm: () => Promise.resolve(),
    find(opts) {
      calls.find.push(opts);
      const kinds = new Set(opts?.kinds?.length ? opts.kinds : ["drawing", "shape"]);
      const text = String(opts?.text || "").toLowerCase();
      const out = [...drawings, ...shapes].filter((c) => kinds.has(c.kind) && (!text || c.text.toLowerCase().includes(text)));
      const limited = Number.isFinite(opts?.limit) ? out.slice(0, opts.limit) : out;
      const gate = gates.get(text);
      return gate ? gate.then(() => limited) : Promise.resolve(limited);
    },
    owns: (uid) => owned.includes(uid),
    cover: {
      peek: (key) => { calls.peek.push(key); return Promise.resolve(peek ? peek(key) : (key.startsWith("rp:s:") ? "data:image/svg+xml;charset=utf-8,%3Csvg%3E" : null)); },
      make: (key) => { calls.make.push(key); return Promise.resolve({ src: "data:image/png;base64,BBBB" }); },
      allow: (key) => typeof key === "string" && key.startsWith("rp:d:"),
      busy: () => false,
      cancel: () => { calls.cancel += 1; },
    },
    picture: () => Promise.resolve(null),
    open: (uid, opts) => { calls.open.push([uid, opts]); return openResult; },
    stats: () => ({}),
    set(v) { avail = v; for (const fn of [...listeners]) fn(); },
  };
  return px;
}

function setup({ on = {}, host = {}, plexus = undefined, ios = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const observers = ios || [];
  class FakeIO {
    constructor(cb) { this.cb = cb; this.cells = new Set(); observers.push(this); }
    observe(cell) { this.cells.add(cell); }
    unobserve(cell) { this.cells.delete(cell); }
    disconnect() { this.cells.clear(); }
  }
  stub.window.IntersectionObserver = FakeIO;
  globalThis.IntersectionObserver = FakeIO;
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const pending = [];
  const timers = {
    later: (fn, ms) => { const job = { fn, ms, off: false }; pending.push(job); return () => { job.off = true; }; },
    frame: () => () => {},
  };
  const calls = { librarySearch: [], browse: 0, preview: 0 };
  const fullHost = {
    browse: () => { calls.browse += 1; return { rows: [pageCard("Alpha")], queries: [] }; },
    librarySearch: (filter, limit, opts) => { calls.librarySearch.push([filter, limit, Object.keys(opts || {}).sort()]); return { rows: [pageCard("Alpha")], queries: [] }; },
    ...host,
  };
  const fullOn = {
    preview: { request: () => { calls.preview += 1; }, cancel() {} },
    ...on,
  };
  if (plexus) fullOn.plexus = plexus;
  const panel = createPanel({ doc: stub.document, root, host: fullHost, timers, on: fullOn });
  const runLater = () => { const jobs = pending.splice(0); for (const j of jobs) if (!j.off) j.fn(); };
  const showAll = async () => {
    for (const io of observers) io.cb([...io.cells].map((target) => ({ target, isIntersecting: true })));
    await flush();
  };
  const chips = () => root.querySelectorAll(".pxd-panel__chip").filter((b) => b.dataset.chip);
  const chip = (id) => chips().find((b) => b.dataset.chip === id);
  const lit = () => chips().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.chip);
  const input = root.querySelector(".pxd-panel__input");
  const search = async (text) => {
    input.value = text;
    stub.dispatch(input, "keydown", { key: "Enter", bubbles: true });
    await flush();
  };
  const groups = () => root.querySelectorAll(".pxd-panel__list .pxd-panel__group").map((g) => g.textContent);
  const cells = () => root.querySelectorAll(".pxd-panel__list .pxd-panel__row--cell");
  let done = false;
  const cleanup = () => { if (done) return; done = true; delete globalThis.IntersectionObserver; resetLibraryCoverFailures(); restore(); };
  return { stub, restore, root, panel, calls, chips, chip, lit, input, search, groups, cells, showAll, runLater, pending, observers, cleanup };
}

test("B2: every chip and Not on this board carry a tooltip id with text, and no native title", (t) => {
  for (const plexus of [undefined, fakePlexus()]) {
    const f = setup({ plexus });
    t.after(f.cleanup);
    const buttons = f.root.querySelectorAll(".pxd-panel__chip").filter((b) => b.dataset.chip || b.dataset.notOn);
    assert.ok(buttons.length >= 8);
    for (const b of buttons) {
      const id = b.getAttribute("data-tip");
      assert.ok(id, `${b.getAttribute("aria-label")} has data-tip`);
      assert.ok(tipEntry(id, b.getAttribute("data-tip-state")), `${id} has text`);
      assert.equal(b.getAttribute("title"), null, `${id} has no native title`);
    }
    f.cleanup();
  }
  const types = ["pages", "blocks", "days", "pdfs", "pictures", "boards", "drawings", "shapes"];
  for (const id of types) assert.equal(tipEntry(`library.chip.${id}`).hint, "A chip shows only that kind; more chips add kinds.");
  assert.equal(tipEntry("library.chip.all").hint, undefined);
});

test("B2: Not on this board's tooltip follows its pressed state", (t) => {
  const f = setup();
  t.after(f.cleanup);
  const b = f.root.querySelector(".pxd-panel__chip--noton");
  assert.equal(b.getAttribute("data-tip"), "library.chip.noton");
  assert.notEqual(b.getAttribute("data-tip-state"), "on");
  b.click();
  assert.equal(b.getAttribute("data-tip-state"), "on");
  assert.match(tipEntry("library.chip.noton", "on").desc, /hidden/);
  b.click();
  assert.notEqual(b.getAttribute("data-tip-state"), "on");
});

test("B2: without roam-plexus the seven chips stay; with it Drawings and Shapes follow Boards", (t) => {
  const a = setup();
  t.after(a.cleanup);
  assert.deepEqual(a.chips().map((b) => b.dataset.chip), ["all", "pages", "blocks", "days", "pdfs", "pictures", "boards"]);
  assert.notEqual(a.chip("all").getAttribute("data-tip-state"), "plexus");
  a.cleanup();
  const f = setup({ plexus: fakePlexus() });
  t.after(f.cleanup);
  assert.deepEqual(f.chips().map((b) => b.dataset.chip), ["all", "pages", "blocks", "days", "pdfs", "pictures", "boards", "drawings", "shapes"]);
  assert.equal(f.chip("drawings").getAttribute("aria-label"), "Drawings");
  assert.ok(f.chip("drawings").querySelector(".bp3-icon-draw"));
  assert.ok(f.chip("shapes").querySelector(".bp3-icon-polygon-filter"));
  assert.equal(f.chip("all").getAttribute("data-tip-state"), "plexus");
  const sep = f.root.querySelector(".pxd-panel__chip-sep");
  const row = [...sep.parentElement.children];
  assert.ok(row.indexOf(f.chip("shapes")) < row.indexOf(sep), "the new chips sit before the separator");
  // The type popover has a roam-plexus group.
  assert.ok(f.root.querySelector('.pxd-panel__type-box[data-type="drawing"]'));
  assert.deepEqual(f.root.querySelectorAll(".pxd-panel__type-group").map((g) => g.textContent).at(-1), "roam-plexus");
});

test("B2: Drawings from All lists drawings with no host search; saved types are [drawing]", async (t) => {
  const saved = [];
  const px = fakePlexus();
  const f = setup({ plexus: px, on: { saveTypes: (v) => saved.push(v) } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  const browseBefore = f.calls.browse;
  f.chip("drawings").click();
  await flush();
  assert.deepEqual(saved.at(-1), ["drawing"]);
  assert.deepEqual(f.lit(), ["drawings"]);
  assert.equal(f.calls.browse, browseBefore, "no browse");
  assert.equal(f.calls.librarySearch.length, 0, "no library search");
  assert.deepEqual(px.calls.find.at(-1).kinds, ["drawing"]);
  assert.deepEqual(f.groups(), ["Drawings"]);
  assert.deepEqual(f.cells().map((c) => c.dataset.string), ["((d1))", "((d2))"]);
  assert.equal(f.cells()[0].dataset.kind, "drawing");
  assert.ok(f.cells()[0].classList.contains("pxd-panel__row--plexus"));
  f.chip("shapes").click();
  await flush();
  assert.deepEqual(new Set(saved.at(-1)), new Set(["drawing", "shape"]));
  assert.deepEqual(f.groups(), ["Drawings", "Shapes"]);
  await f.search("arrow");
  assert.equal(f.calls.librarySearch.length, 0, "typing in plexus-only reads no host search");
  assert.deepEqual(f.cells().map((c) => c.dataset.string), ["((d2))", "((s1))"]);
});

test("B2: a saved plexus pick reopens on it; roam-plexus leaving removes the chips and shows All without saving", async (t) => {
  const saved = [];
  const px = fakePlexus();
  const f = setup({ plexus: px, on: { loadTypes: () => ["shape"], saveTypes: (v) => saved.push(v) } });
  t.after(f.cleanup);
  assert.deepEqual(f.lit(), ["shapes"]);
  f.panel.open("search");
  await flush();
  assert.deepEqual(f.groups(), ["Shapes"]);
  px.set(false);
  await flush();
  assert.deepEqual(f.chips().map((b) => b.dataset.chip), ["all", "pages", "blocks", "days", "pdfs", "pictures", "boards"]);
  assert.deepEqual(f.lit(), ["all"]);
  assert.equal(saved.length, 0, "the saved pick is kept");
  assert.equal(f.chip("all").getAttribute("data-tip-state"), null);
  px.set(true);
  await flush();
  assert.deepEqual(f.lit(), ["shapes"], "the pick comes back with roam-plexus");
});

test("B2: All plus text sends the host the same search, appends Drawings and Shapes, drops owned host rows", async (t) => {
  const host = {
    librarySearch: (filter, limit, opts) => {
      hostCalls.push(JSON.stringify([filter, limit, Object.keys(opts || {}).sort()]));
      return { rows: [pageCard("Arrow notes"), { string: "((d1))", text: "{{[[excalidraw]]}}", kind: "block" }, { string: "((b1))", text: "an arrow", kind: "block" }], queries: [] };
    },
  };
  let hostCalls = [];
  const plain = setup({ host });
  t.after(plain.cleanup);
  plain.panel.open("search");
  await flush();
  await plain.search("arrow");
  const without = hostCalls.slice();
  plain.cleanup();
  hostCalls = [];
  const px = fakePlexus({ drawings: [{ ...DRAWINGS[1] }, { string: "((d1))", kind: "drawing", text: "Arrow garden", label: "Garden", coverKey: "rp:d:d1@1" }] });
  const f = setup({ host, plexus: px });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  await f.search("arrow");
  assert.deepEqual(hostCalls, without, "the host search is unchanged");
  assert.deepEqual(f.groups(), ["Cards", "Drawings", "Shapes"]);
  const strings = f.root.querySelectorAll(".pxd-panel__list .pxd-panel__row").map((r) => r.dataset.string);
  assert.deepEqual(strings, ["[[Arrow notes]]", "((b1))", "((d2))", "((d1))", "((s1))"], "the owned host row is dropped");
  // A stale plexus answer is not painted.
  let release;
  px.gates.set("cloud", new Promise((r) => { release = r; }));
  f.input.value = "cloud";
  f.stub.dispatch(f.input, "keydown", { key: "Enter", bubbles: true });
  await flush();
  await f.search("garden");
  release();
  await flush();
  assert.ok(!f.root.querySelectorAll(".pxd-panel__row").some((r) => r.dataset.string === "((s2))"), "the old answer stays out");
  assert.ok(f.root.querySelectorAll(".pxd-panel__row").some((r) => r.dataset.string === "((d1))"));
});

test("B2: covers peek once per visible cell; make waits for stillness, is capped at 12 and stops on close", async (t) => {
  const many = Array.from({ length: 20 }, (_, i) => ({ string: `((dd${i}))`, kind: "drawing", text: `Drawing ${i}`, label: "P", coverKey: `rp:d:dd${i}@1` }));
  const px = fakePlexus({ drawings: many, shapes: SHAPES });
  const f = setup({ plexus: px, on: { loadLibraryView: () => "cards", loadTypes: () => ["drawing", "shape"] } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  assert.equal(f.cells().length, 22);
  assert.equal(px.calls.peek.length, 0, "nothing read before it is in view");
  assert.equal(f.calls.preview, 0, "no block preview for plexus rows");
  // Activity: the list scrolled just now.
  f.stub.dispatch(f.root.querySelector(".pxd-panel__list"), "scroll", {});
  await f.showAll();
  assert.equal(px.calls.peek.length, 22, "one peek per visible cell");
  assert.equal(new Set(px.calls.peek).size, 22);
  const shapeCell = f.cells().find((c) => c.dataset.string === "((s1))");
  assert.ok(shapeCell.querySelector(".pxd-panel__cell-cover"), "a shape paints from peek");
  assert.equal(px.calls.make.length, 0, "no render while the panel was just busy");
  f.runLater();
  await flush();
  assert.equal(px.calls.make.length, 0, "still too soon after the scroll");
  await new Promise((r) => setTimeout(r, 650));
  for (let i = 0; i < 40 && f.pending.length; i += 1) { f.runLater(); await flush(); }
  assert.equal(px.calls.make.length, 12, "at most 12 renders per opening");
  assert.ok(px.calls.make.every((k) => k.startsWith("rp:d:")), "shapes never render");
  assert.equal(f.calls.preview, 0);
  f.panel.close();
  assert.ok(px.calls.cancel >= 1, "close cancels the adapter's queue");
  const peeks = px.calls.peek.length;
  await f.showAll();
  assert.equal(px.calls.peek.length, peeks, "nothing after close");
});

test("B2: List view asks for no plexus cover", async (t) => {
  const px = fakePlexus();
  const f = setup({ plexus: px, on: { loadLibraryView: () => "list", loadTypes: () => ["drawing", "shape"] } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  assert.ok(f.root.querySelectorAll(".pxd-panel__list .pxd-panel__row").length > 0);
  await f.showAll();
  assert.equal(px.calls.peek.length, 0);
  assert.equal(px.calls.make.length, 0);
});

test("B2: add and drag carry the card string, with a size for shapes", async (t) => {
  const added = [];
  const px = fakePlexus();
  const f = setup({ plexus: px, on: { addBeside: (...a) => added.push(a), loadTypes: () => ["drawing", "shape"] } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  const cell = (s) => f.cells().find((c) => c.dataset.string === s);
  cell("((d1))").click();
  cell("((s1))").click();
  assert.deepEqual(added, [["((d1))"], ["((s1))", { w: 200, h: 180 }]]);
  const data = {};
  f.stub.dispatch(cell("((s2))"), "dragstart", { clientX: 10, dataTransfer: { setData: (k, v) => { data[k] = v; }, setDragImage() {} } });
  assert.deepEqual(JSON.parse(data[CARD_MIME]), { string: "((s2))", w: 200, h: 180 });
  const d2 = {};
  f.stub.dispatch(cell("((d2))"), "dragstart", { clientX: 10, dataTransfer: { setData: (k, v) => { d2[k] = v; }, setDragImage() {} } });
  assert.equal(d2[CARD_MIME], "((d2))");
});

test("B2: Shift-click opens a drawing through roam-plexus, falling back to the sidebar; a shape opens in the sidebar", async (t) => {
  const side = [];
  const px = fakePlexus({ openResult: false });
  const f = setup({ plexus: px, on: { openInSidebar: (s) => side.push(s), loadTypes: () => ["drawing", "shape"] } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  const cell = (s) => f.cells().find((c) => c.dataset.string === s);
  f.stub.dispatch(cell("((d1))"), "click", { shiftKey: true, bubbles: true });
  assert.deepEqual(px.calls.open, [["d1", { sidebar: true }]]);
  assert.deepEqual(side, ["((d1))"], "open failed, so the sidebar fallback");
  f.stub.dispatch(cell("((s1))"), "click", { shiftKey: true, bubbles: true });
  assert.equal(px.calls.open.length, 1, "a shape is not opened through roam-plexus");
  assert.deepEqual(side, ["((d1))", "((s1))"]);
  const px2 = fakePlexus({ openResult: true });
  const g = setup({ plexus: px2, on: { openInSidebar: (s) => side.push(s), loadTypes: () => ["drawing"] } });
  t.after(g.cleanup);
  g.panel.open("search");
  await flush();
  g.cells()[0].querySelector(".pxd-panel__cell-side").click();
  assert.deepEqual(px2.calls.open, [["d1", { sidebar: true }]]);
  assert.equal(side.length, 2, "no fallback when roam-plexus opened it");
});

test("B2: Space on a drawing hands Quick Look its kind", async (t) => {
  const opened = [];
  const px = fakePlexus();
  const f = setup({ plexus: px, on: { quickLook: (e) => { opened.push(e); return true; }, isQuickLookOpen: () => false, loadTypes: () => ["drawing"] } });
  t.after(f.cleanup);
  f.panel.open("search");
  await flush();
  f.stub.dispatch(f.input, "keydown", { key: "ArrowDown", bubbles: true });
  f.stub.dispatch(f.input, "keydown", { key: " ", bubbles: true });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].kind, "drawing");
  assert.equal(opened[0].string, "((d1))");
});
