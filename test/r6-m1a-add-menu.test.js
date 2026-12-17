// R6 M1-a: the canvas menu becomes a grouped Add menu with icons, submenus and type-to-filter.
import assert from "node:assert/strict";
import test from "node:test";

import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { AIM_DELAY, OPEN_DELAY, aimsAt, createMenu, filterMenu } from "../src/view/menu.js";
import { SHAPES } from "../src/model/shapes.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const top = (items) => items.filter((i) => !i.separator).map((i) => i.id);
const all = (items) => flattenMenu(items).map((i) => i.id);
const byId = (items, id) => flattenMenu(items).find((i) => i.id === id);

// Every id the flat 3.55 canvas menu had. None may go; they only move.
const OLD_IDS = ["new-card", "new-task", "new-text", "new-sticky", "new-section", "new-lane-h", "new-lane-v", "new-board", "new-drawing", "new-table", "template", "save-template", "import-canvas", "save-snapshot", "restore-snapshot", "paste", "paste-clone", "add-page", "add-today", "add-week", "select-all", "fit-all", "fold-all", "unfold-all", "background", "bg-image", "ref-arrows", "views", "print", "highlights", "export-svg", "export-png", "export-canvas", "copy-outline"];

test("M1-a: every 3.55 canvas id is still in the menu", () => {
  const ids = all(buildMenu("canvas", {}));
  for (const id of OLD_IDS) assert.ok(ids.includes(id), id);
});

test("M1-a: the Add part is grouped in Heptabase's order with Roam's words, each row with an icon", () => {
  const menu = buildMenu("canvas", {});
  const groups = [];
  let group = [];
  for (const item of menu) {
    if (item.separator) { groups.push(group); group = []; continue; }
    group.push(item.id);
  }
  groups.push(group);
  assert.deepEqual(groups.slice(0, 4), [
    ["new-card", "new-task", "upload-files"],
    ["add-journal", "add-calendar", "add-page"],
    ["new-text", "new-sticky", "add-shape", "add-section", "new-table", "new-drawing"],
    ["new-board", "new-shortcut", "template"],
  ]);
  for (const item of menu) if (!item.separator) assert.ok(item.icon, `${item.id} has an icon`);
  assert.equal(byId(menu, "new-card").label, "Card");
  assert.equal(byId(menu, "new-board").label, "Sub-whiteboard");
  assert.equal(byId(menu, "new-board").hint, "W");
  assert.equal(byId(menu, "template").label, "From template");
  assert.deepEqual(byId(menu, "add-journal").children.map((i) => i.id), ["add-today", "add-yesterday", "add-week", "pick-day"]);
  assert.deepEqual(byId(menu, "add-section").children.map((i) => i.id), ["new-section", "new-lane-h", "new-lane-v"]);
  assert.deepEqual(byId(menu, "fold-menu").children.map((i) => i.id), ["fold-all", "unfold-all"]);
  assert.deepEqual(top(byId(menu, "board-sub").children), ["background", "bg-image", "ref-arrows", "views", "highlights", "hl-actions", "snapshots", "save-template"]);
  assert.deepEqual(top(byId(menu, "export").children), ["print", "print-poster", "lift-photo", "export-svg", "export-png", "export-canvas", "copy-outline", "copy-refs", "import-canvas"]);
});

test("M1-a: Shape lists the built-in shapes without a gallery, and names the gallery when one is wired", () => {
  const plain = byId(buildMenu("canvas", {}), "add-shape");
  assert.equal(plain.gallery, undefined);
  assert.deepEqual(plain.children.map((i) => i.id), SHAPES.map((s) => "new-shape:" + s));
  const wired = byId(buildMenu("canvas", { shapeGallery: true }), "add-shape");
  assert.equal(wired.gallery, "shape");
  assert.equal(wired.children.length, SHAPES.length, "the rows stay for type-to-filter");
});

test("M1-a: Mind map shows only when the session can make one; Chat only when the view says how", () => {
  assert.equal(byId(buildMenu("canvas", {}), "new-mind-map"), undefined);
  assert.equal(byId(buildMenu("canvas", { mindMap: true }), "new-mind-map").label, "Mind map");
  assert.equal(byId(buildMenu("canvas", {}), "new-chat"), undefined);
  const off = byId(buildMenu("canvas", { chat: { available: false, reason: "Install Live AI Assistant" } }), "new-chat");
  assert.equal(off.disabled, true);
  assert.equal(off.note, "Install Live AI Assistant");
  assert.equal(byId(buildMenu("canvas", { chat: { available: true } }), "new-chat").disabled, undefined);
});

test("M1-a: filterMenu ranks label starts first, reaches inside submenus, and matches keywords and parents", () => {
  const menu = buildMenu("canvas", {});
  assert.equal(filterMenu(menu, "")[0], undefined);
  const t = filterMenu(menu, "to").map((m) => m.item.id);
  assert.equal(t[0], "add-today", "Today starts with 'to'");
  const exp = filterMenu(menu, "export").map((m) => m.item.id);
  assert.ok(exp.includes("export-svg") && exp.includes("print"), "a parent's name lists its rows");
  const lane = filterMenu(menu, "lane").map((m) => m.item.id);
  assert.deepEqual(lane.slice(0, 2), ["new-lane-h", "new-lane-v"]);
  assert.equal(filterMenu(menu, "zzzq").length, 0);
});

test("M1-a: aimsAt is true only when the pointer heads into the submenu", () => {
  const box = { left: 200, right: 360, top: 40, bottom: 240 };
  assert.equal(aimsAt({ x: 100, y: 100 }, { x: 140, y: 110 }, box), true);
  assert.equal(aimsAt({ x: 140, y: 110 }, { x: 100, y: 100 }, box), false, "moving away");
  assert.equal(aimsAt({ x: 100, y: 100 }, { x: 104, y: 160 }, box), false, "moving straight down past the triangle");
});

// ------------------------------------------------------------------ component

function setup({ galleries = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const picks = [];
  const queue = [];
  const timers = {
    setTimeout: (fn, ms) => { const t = { fn, ms }; queue.push(t); return t; },
    clearTimeout: (t) => { const i = queue.indexOf(t); if (i >= 0) queue.splice(i, 1); },
  };
  const flush = () => { while (queue.length) queue.shift().fn(); };
  const menu = createMenu({ doc: stub.document, root, timers, galleries, on: { pick: (id) => picks.push(id) } });
  return { stub, restore, root, menu, picks, queue, flush };
}
const rowFor = (root, id) => root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === id);
const visibleIds = (root) => root.querySelectorAll(".pxd-menu__results .pxd-menu__item").map((n) => n.dataset.id);
const press = (f, k) => f.stub.dispatch(f.stub.document.body, "keydown", { key: k });

test("M1-a: rows render a Blueprint icon, the ask-ai mark and a second-line note", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", { chat: { available: false, reason: "No AI path" } }) });
  const card = rowFor(f.root, "new-card");
  assert.ok(card.querySelector(".pxd-menu__icon .bp3-icon-document"));
  assert.ok(rowFor(f.root, "new-chat").querySelector(".pxd-menu__icon svg, .pxd-menu__icon .pxd-ask-icon"));
  assert.equal(rowFor(f.root, "new-chat").querySelector(".pxd-menu__note").textContent, "No AI path");
  assert.ok(f.root.querySelector(".pxd-menu").classList.contains("pxd-menu__list--icons"));
});

test("M1-a: typing filters every item, Enter runs the first match, Backspace and Esc step back", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  const ev = press(f, "y");
  assert.equal(ev.defaultPrevented, true, "the letter does not reach the board");
  press(f, "e");
  assert.equal(f.menu.query(), "ye");
  assert.ok(f.root.querySelector(".pxd-menu").classList.contains("pxd-menu--filtering"));
  assert.equal(visibleIds(f.root)[0], "add-yesterday", "a row inside Journal ▸ is found");
  assert.equal(f.root.querySelector(".pxd-menu__results .pxd-menu__path").textContent, "Journal");
  press(f, "Backspace");
  press(f, "Backspace");
  assert.equal(f.root.querySelector(".pxd-menu").classList.contains("pxd-menu--filtering"), false, "empty query: the grouped list again");
  for (const k of "svg") press(f, k);
  assert.equal(visibleIds(f.root)[0], "export-svg");
  press(f, "Escape");
  assert.equal(f.menu.query(), "");
  assert.equal(f.menu.isOpen(), true, "the first Esc only clears the filter");
  for (const k of "sti") press(f, k);
  press(f, "Enter");
  assert.deepEqual(f.picks, ["new-sticky"]);
  assert.equal(f.menu.isOpen(), false);
});

test("M1-a: a filter with no match says so and Enter does nothing", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  for (const k of "qqq") press(f, k);
  assert.equal(f.root.querySelector(".pxd-menu__results .pxd-menu__item").textContent.includes("No matches"), true);
  press(f, "Enter");
  assert.deepEqual(f.picks, []);
});

test("M1-a: a submenu opens after a short hover, with same-frame highlight", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  const journal = rowFor(f.root, "add-journal");
  const sub = journal.querySelector(".pxd-menu__sub");
  f.stub.dispatch(journal, "pointerover");
  assert.ok(journal.classList.contains("pxd-menu__item--active"), "highlight in the same frame");
  assert.equal(sub.style.display, "none", "not yet open");
  assert.equal(f.queue[0].ms, OPEN_DELAY);
  f.flush();
  assert.equal(sub.style.display, "");
});

test("M1-a: crossing a sibling on the way to an open submenu keeps it open (safe path)", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  const journal = rowFor(f.root, "add-journal");
  const sub = journal.querySelector(".pxd-menu__sub");
  f.stub.dispatch(journal, "pointerover");
  f.flush();
  assert.equal(sub.style.display, "");
  sub.getBoundingClientRect = () => ({ left: 200, right: 360, top: 20, bottom: 200, width: 160, height: 180, x: 200, y: 20 });
  const menuEl = f.root.querySelector(".pxd-menu");
  f.stub.dispatch(menuEl, "pointermove", { clientX: 120, clientY: 60 });
  f.stub.dispatch(menuEl, "pointermove", { clientX: 150, clientY: 70 });
  f.stub.dispatch(rowFor(f.root, "add-page"), "pointerover");
  assert.equal(sub.style.display, "", "still open while aiming");
  assert.equal(f.queue[0].ms, AIM_DELAY);
  f.stub.dispatch(rowFor(f.root, "add-today"), "pointerover");
  f.flush();
  assert.equal(sub.style.display, "", "reached the submenu: the pending switch is dropped");
  assert.ok(rowFor(f.root, "add-today").classList.contains("pxd-menu__item--active"));
});

test("M1-a: a sibling hovered while not aiming switches at once", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  const journal = rowFor(f.root, "add-journal");
  const sub = journal.querySelector(".pxd-menu__sub");
  f.stub.dispatch(journal, "pointerover");
  f.flush();
  f.stub.dispatch(rowFor(f.root, "add-page"), "pointerover");
  assert.equal(sub.style.display, "none");
});

test("M1-a: pressing a row marks it in the same frame", (t) => {
  const f = setup();
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", {}) });
  const card = rowFor(f.root, "new-card");
  f.stub.dispatch(card, "pointerdown");
  assert.ok(card.classList.contains("pxd-menu__item--pressed"));
});

test("M1-a: a gallery item mounts its component on open and its pick runs the row id", (t) => {
  let made = 0;
  const f = setup({
    galleries: {
      shape: ({ pick }) => {
        made += 1;
        const el = globalThis.document.createElement("div");
        el.className = "fake-gallery";
        el.addEventListener("click", () => pick("new-shape:diamond"));
        return { el };
      },
    },
  });
  t.after(f.restore);
  f.menu.open({ x: 10, y: 10, items: buildMenu("canvas", { shapeGallery: true }) });
  const shape = rowFor(f.root, "add-shape");
  assert.equal(shape.querySelectorAll(".pxd-menu__item").length, 0, "no plain rows when a gallery is wired");
  assert.equal(made, 0, "built only when opened");
  f.stub.dispatch(shape, "pointerover");
  f.flush();
  const gallery = f.root.querySelector(".fake-gallery");
  assert.ok(gallery);
  gallery.click();
  assert.deepEqual(f.picks, ["new-shape:diamond"]);
  assert.equal(f.menu.isOpen(), false);
});

test("M1-a: a submenu near the window's right edge opens to the left", (t) => {
  const f = setup();
  t.after(f.restore);
  f.stub.window.innerWidth = 400;
  f.root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800, x: 0, y: 0 });
  f.menu.open({ x: 300, y: 10, items: buildMenu("canvas", {}) });
  const journal = rowFor(f.root, "add-journal");
  journal.getBoundingClientRect = () => ({ left: 190, right: 390, top: 60, bottom: 88, width: 200, height: 28, x: 190, y: 60 });
  f.stub.dispatch(journal, "pointerover");
  f.flush();
  assert.ok(journal.querySelector(".pxd-menu__sub").classList.contains("pxd-menu__sub--left"));
});

// ------------------------------------------------------------------ board view wiring

import { mountM1 } from "./fixtures/r6-m1-mount.js";

test("M1-a board: Add ▸ Shape drops a shaped text at the menu point and starts its edit", async () => {
  const f = mountM1({ options: { shapeGallery: null } });
  try {
    f.openCanvasMenu();
    f.pick("new-shape:diamond");
    await f.settle();
    const call = f.calls.find((c) => c[0] === "createText");
    assert.ok(call, "createText ran");
    assert.equal(call[1].shape, "diamond");
    assert.equal(call[1].w, 160);
    assert.equal(call[1].h, 100);
  } finally { f.done(); }
});

test("M1-a board: Add ▸ Shape uses the session's createShapeAt when unit S1 wires it", async () => {
  const seen = [];
  const f = mountM1({ options: { shapeGallery: null }, session: { createShapeAt: (spec) => { seen.push(spec); return Promise.resolve("shp00001"); } } });
  try {
    f.openCanvasMenu();
    f.pick("new-shape:ellipse");
    await f.settle();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].shape, "ellipse");
    assert.ok(Number.isFinite(seen[0].point.x) && Number.isFinite(seen[0].point.y));
    assert.equal(seen[0].size, undefined, "no fixed size: S1 sizes the shape by its kind, like the dock tool");
    assert.equal(f.calls.some((c) => c[0] === "createText"), false);
  } finally { f.done(); }
});

test("M1-a board: Journal ▸ Yesterday adds yesterday's daily card; Mind map calls createMindMapAt", async () => {
  const minds = [];
  const f = mountM1({ session: { createMindMapAt: (spec) => { minds.push(spec); return Promise.resolve("mind0001"); } } });
  try {
    f.openCanvasMenu();
    f.pick("add-yesterday");
    await f.settle();
    const call = f.calls.find((c) => c[0] === "addDailyCards");
    const want = new Date();
    want.setDate(want.getDate() - 1);
    assert.equal(call[1][0].toDateString(), want.toDateString());
    f.openCanvasMenu();
    assert.ok(f.row("new-mind-map"), "Mind map shows when the session has createMindMapAt");
    f.pick("new-mind-map");
    await f.settle();
    assert.equal(minds.length, 1);
  } finally { f.done(); }
});

test("M1-a board: the shape gallery option mounts in the Shape submenu and its pick creates that shape", async () => {
  const f = mountM1({
    options: {
      shapeGallery: ({ onPick }) => {
        const el = globalThis.document.createElement("div");
        el.className = "fake-shape-gallery";
        el.addEventListener("click", () => onPick("cylinder"));
        return { el };
      },
    },
  });
  try {
    f.openCanvasMenu();
    const shape = f.row("add-shape");
    shape.click();
    const gallery = f.root.querySelector(".fake-shape-gallery");
    assert.ok(gallery, "gallery mounted");
    gallery.click();
    await f.settle();
    assert.equal(f.calls.find((c) => c[0] === "createText")?.[1].shape, "cylinder");
  } finally { f.done(); }
});

test("M1-a board: with no shapeGallery option the Shape submenu shows the real gallery, not plain rows", async () => {
  const f = mountM1();
  try {
    f.openCanvasMenu();
    f.row("add-shape").click();
    assert.ok(f.root.querySelector(".pxd-shapes"), "the shape gallery mounted");
  } finally { f.done(); }
});

test("M1-a CSS: in an icon list the icon stays in the row's flow (parse-motion's absolute Ask AI mark does not cover the label)", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f) => readFileSync(new URL(`../src/css/${f}`, import.meta.url), "utf8");
  const classes = (sel) => (sel.match(/\.[\w-]+/g) || []).length;
  const rules = (css) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim(), body: m[2] }));
  const pin = rules(read("parse-motion.css")).find((r) => r.sel === ".pxd-root .pxd-menu__item > .pxd-menu__icon");
  assert.ok(pin && /position:\s*absolute/.test(pin.body), "the Ask AI mark rule this guards against");
  const flow = rules(read("chrome.css")).find((r) => r.sel.includes(".pxd-menu__list--icons") && r.sel.endsWith(".pxd-menu__icon"));
  assert.ok(flow, "an icon-list rule for the icon");
  assert.match(flow.body, /position:\s*static/);
  assert.ok(classes(flow.sel) > classes(pin.sel), "it outranks the absolute rule");
});

test("M1-a CSS: the pressed scale never lands on a parent row (it would move the open submenu mid-press)", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/chrome.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(",").map((x) => x.trim()), body: m[2] }));
  const scaling = rules.filter((r) => /transform:\s*scale/.test(r.body) && r.sels.some((x) => /pxd-menu__item(--pressed|.*:active)/.test(x)));
  assert.ok(scaling.length, "the pressed rows still scale");
  for (const r of scaling) for (const sel of r.sels) assert.match(sel, /:not\(\.pxd-menu__item--parent\)/, sel);
});
