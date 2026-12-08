// R5 Lane E review fixes: regression tests for items 1-11.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createInteractions } from "../src/view/interactions.js";
import { fitTableHost, mountRoamTable } from "../src/view/table-card.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");
const HIGHLIGHT_CSS = readFileSync(new URL("../src/css/highlight-card.css", import.meta.url), "utf8");

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (ch === "," && depth === 0) {
      const part = text.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const selectors = splitTopLevel(m[1]);
    rules.push({ selectorText: m[1].trim(), selectors, body: m[2].trim() });
  }
  return rules;
}

// Compute (id, class/attr/pseudo-class, element) specificity of a single selector (taking max inside :is/:not).
function specificityOf(sel) {
  const s = sel.trim();
  let a = 0; let b = 0; let c = 0;
  // Handle :is(...) and :not(...) recursively by picking highest-specificity branch.
  const stripped = s.replace(/:(?:is|not)\(([^()]*)\)/g, (_, inner) => {
    let best = [0, 0, 0];
    for (const part of inner.split(",")) {
      const sp = specificityOf(part);
      if (sp[0] > best[0] || (sp[0] === best[0] && (sp[1] > best[1] || (sp[1] === best[1] && sp[2] > best[2])))) {
        best = sp;
      }
    }
    a += best[0]; b += best[1]; c += best[2];
    return " ";
  });
  a += (stripped.match(/#[A-Za-z0-9_-]+/g) || []).length;
  b += (stripped.match(/\.[A-Za-z0-9_-]+/g) || []).length;
  b += (stripped.match(/\[[^\]]+\]/g) || []).length;
  b += (stripped.match(/:(?!:)[A-Za-z0-9_-]+/g) || []).length;
  const noPseudoEl = stripped.replace(/::[A-Za-z0-9_-]+/g, () => { c += 1; return " "; });
  const cleaned = noPseudoEl.replace(/#[A-Za-z0-9_-]+|\.[A-Za-z0-9_-]+|\[[^\]]+\]|:[A-Za-z0-9_-]+/g, " ");
  c += (cleaned.match(/\b[A-Za-z][A-Za-z0-9_-]*\b/g) || []).length;
  return [a, b, c];
}

function cmpSpec(x, y) {
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

test("E-fix #1: collapsed bullets keep their ring in page-card editors (unfocused and focused)", () => {
  const rules = parseCssRules(OUTLINE_CSS);
  const ringRules = rules.filter((r) =>
    r.selectorText.includes(".pxd-page-edit")
    && r.selectorText.includes(".rm-bullet--closed")
    && r.selectorText.includes(".rm-bullet__inner")
    && /box-shadow:\s*0\s+0\s+0\s+3px/.test(r.body),
  );
  assert.ok(ringRules.length > 0, "closed-bullet ring rule exists");

  // Compute max ring specificity for unfocused and focused states.
  let maxUnfocusedRing = [0, 0, 0];
  let maxFocusedRing = [0, 0, 0];
  for (const r of ringRules) {
    for (const sel of r.selectors) {
      const sp = specificityOf(sel);
      if (sel.includes(":focus-within") || sel.includes(".rm-block--focused")) {
        if (cmpSpec(sp, maxFocusedRing) > 0) maxFocusedRing = sp;
      } else {
        if (cmpSpec(sp, maxUnfocusedRing) > 0) maxUnfocusedRing = sp;
        if (cmpSpec(sp, maxFocusedRing) > 0) maxFocusedRing = sp;
      }
    }
  }

  // Every box-shadow: none rule targeting .rm-bullet__inner in .pxd-page-edit must either
  // exclude .rm-bullet--closed via :not(.rm-bullet--closed) or lose in specificity to the ring rule.
  const noneRules = rules.filter((r) =>
    r.selectorText.includes(".pxd-page-edit")
    && r.selectorText.includes(".rm-bullet__inner")
    && /box-shadow:\s*none/.test(r.body),
  );
  assert.ok(noneRules.length > 0, "open-bullet box-shadow lock still exists");
  for (const r of noneRules) {
    for (const sel of r.selectors) {
      if (sel.includes(":not(.rm-bullet--closed)")) continue;
      const sp = specificityOf(sel);
      const isFocused = sel.includes(":focus-within") || sel.includes(".rm-block--focused");
      const ringSpec = isFocused ? maxFocusedRing : maxUnfocusedRing;
      assert.ok(
        cmpSpec(ringSpec, sp) > 0,
        `box-shadow: none rule (${sp.join(",")}) beats closed-bullet ring (${ringSpec.join(",")}) for selector: ${sel}`,
      );
    }
  }
});

test("E-fix #9: page-edit.css scopes textarea rule to .rm-block-main and leaves CodeMirror textarea untouched", () => {
  const rules = parseCssRules(PAGE_EDIT_CSS);
  const taRules = rules.filter((r) => /\btextarea\b/.test(r.selectorText));
  assert.ok(taRules.length > 0, "page-edit.css styles block textareas");
  for (const r of taRules) {
    for (const sel of r.selectors) {
      if (!/\btextarea\b/.test(sel)) continue;
      // No bare `textarea` inside :is(...) (which would catch CodeMirror's hidden textarea).
      assert.doesNotMatch(sel, /:is\((?:[^)]*,\s*)?textarea(?:\s*,|\s*\))/, `bare textarea in :is() matches CodeMirror: ${sel}`);
      if (!/textarea\.(?:rm-block-input|rm-block__input)/.test(sel)) {
        assert.match(sel, /\.rm-block-main\b[^,]*\btextarea\b/, `unclassed textarea must be scoped under .rm-block-main: ${sel}`);
        assert.match(sel, /:not\(\.CodeMirror\s+textarea\)/, `textarea rule must exclude CodeMirror hidden textarea: ${sel}`);
      }
    }
  }
});

function pageCardHarness({ pageBlocks = [], linkedRefs = [], dark = false } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  if (dark) doc.body.classList.add("bp3-dark");
  const root = doc.createElement("div");
  root.className = dark ? "pxd-root pxd-root--dark" : "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);
  const unmounted = [];
  const renderedBlocks = [];
  const host = {
    renderString(node, string) { node.textContent = string; },
    unmount(node) { unmounted.push(node); },
    renderPage() {},
    renderBlock(node, uid) {
      renderedBlocks.push({ node, uid });
      node.dataset.rendered = uid;
      node.textContent = `Live ${uid}`;
    },
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageOutline: () => ({ uid: "uid-Page", exists: true, blocks: pageBlocks }),
    pageUid: (t) => `uid-${t}`,
    linkedRefs: () => linkedRefs,
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: { setBlockFocusAndSelection() {} } },
  };
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard({
    ":block/uid": "boardRev01",
    ":block/string": "{{[[diagram]]:Rev}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "pgRev0001",
      ":block/string": "[[Review Page]]",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 240 } },
      ":block/children": [],
    }],
  });
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
  flush();
  return {
    stub, doc, root, host, r, uid: "pgRev0001", unmounted, renderedBlocks,
    shell: () => r.shellOf("pgRev0001"),
    done() { r.dispose(); restore(); },
  };
}

async function settlePromise(stub, promise) {
  let done = false;
  let value;
  promise.then((v) => { done = true; value = v; });
  for (let i = 0; i < 80 && !done; i += 1) {
    stub.flushFrames();
    await new Promise((res) => setTimeout(res, 2));
  }
  assert.equal(done, true);
  return value;
}

test("E-fix #2: pre-expanded linked references stay mounted through page-card edit and unmount on exitEdit and dispose", async () => {
  const refs = [
    { uid: "refLive01", string: "Ref one", page: "Page A" },
    { uid: "refLive02", string: "Ref two", page: "Page B" },
  ];
  const h = pageCardHarness({
    pageBlocks: [{ uid: "blk00001", string: "Existing line", children: [] }],
    linkedRefs: refs,
  });
  try {
    const card = h.shell();
    const toggle = card.querySelector(".pxd-refs__toggle");
    toggle.dispatchEvent({ type: "click", stopPropagation() {}, preventDefault() {} });
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const liveRefNodes = h.renderedBlocks.filter((b) => b.uid === "refLive01" || b.uid === "refLive02").map((b) => b.node);
    assert.equal(liveRefNodes.length, 2, "two linked-ref live roots mounted before edit");

    h.host.renderPage = (el) => {
      const ta = h.doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = "block-input-card-body-outline-uid-Page-blk00001";
      el.append(ta);
    };

    const ok = await settlePromise(h.stub, h.r.enterEdit(h.uid));
    assert.equal(ok, true);
    for (const live of liveRefNodes) {
      assert.equal(h.unmounted.includes(live), false, `pre-expanded ref root ${live.dataset.rendered} must NOT unmount on edit entry`);
      assert.ok(card.contains(live), "pre-expanded ref row stays connected in card");
    }

    await settlePromise(h.stub, h.r.exitEdit());
    for (const live of liveRefNodes) {
      assert.equal(h.unmounted.includes(live), true, `pre-expanded ref root ${live.dataset.rendered} must unmount on exitEdit`);
    }
  } finally {
    h.done();
  }

  // Dispose while editing must also unmount pre-expanded ref roots.
  const h2 = pageCardHarness({
    pageBlocks: [{ uid: "blk00002", string: "Existing line", children: [] }],
    linkedRefs: refs,
  });
  let disposed = false;
  try {
    const card = h2.shell();
    card.querySelector(".pxd-refs__toggle").dispatchEvent({ type: "click", stopPropagation() {}, preventDefault() {} });
    const liveRefNodes = h2.renderedBlocks.filter((b) => b.uid === "refLive01" || b.uid === "refLive02").map((b) => b.node);
    assert.equal(liveRefNodes.length, 2);
    h2.host.renderPage = (el) => {
      const ta = h2.doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = "block-input-card-body-outline-uid-Page-blk00002";
      el.append(ta);
    };
    await settlePromise(h2.stub, h2.r.enterEdit(h2.uid));
    for (const live of liveRefNodes) {
      assert.equal(h2.unmounted.includes(live), false, "stays mounted during edit");
    }
    h2.r.dispose();
    disposed = true;
    for (const live of liveRefNodes) {
      assert.equal(h2.unmounted.includes(live), true, `pre-expanded ref root ${live.dataset.rendered} must unmount on dispose`);
    }
  } finally {
    if (!disposed) h2.done();
  }
});

test("E-fix #5: page-card edit drops 48px bottom padding when refs follow (no :has), hides hydrating editor height, and does not clip expanded refs", async () => {
  // CSS checks
  assert.doesNotMatch(OUTLINE_CSS, /:has\([^)]*\.pxd-refs/, "ux3-outline.css must not use :has() for refs");
  assert.doesNotMatch(PAGE_EDIT_CSS, /:has\([^)]*\.pxd-refs/, "page-edit.css must not use :has() for refs");
  assert.match(
    OUTLINE_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs\s*>\s*\.pxd-item__editor\.pxd-page-edit[^{]*\{[^}]*padding-bottom:\s*0/,
    "ux3-outline.css drops 48px padding-bottom when refs follow",
  );
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-page-edit\.pxd-page-edit--hydrating[^{]*\{[^}]*height:\s*0\s*!important[^}]*min-height:\s*0\s*!important/,
    "page-edit.css collapses hydrating editor to zero height while ghost is present",
  );
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs[^{]*\{[^}]*overflow-y:\s*auto/,
    "page-edit.css allows scrolling body when refs follow so expanded refs do not clip",
  );
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-refs\.pxd-refs--open[^{]*\{[^}]*overflow:\s*visible/,
    "expanded .pxd-refs flows inside the scrolling body instead of clipping or adding a second scrollbar",
  );

  // Runtime class lifecycle checks during hydration, editing, and exitEdit
  const h = pageCardHarness({
    pageBlocks: [{ uid: "blkJump01", string: "Line 1", children: [] }],
    linkedRefs: [{ uid: "refJump01", string: "Ref 1", page: "Other" }],
  });
  try {
    const card = h.shell();
    const body = card.querySelector(".pxd-item__body");
    let finishRender = null;
    h.host.renderPage = (el) => {
      finishRender = () => {
        const ta = h.doc.createElement("textarea");
        ta.className = "rm-block__input";
        ta.id = "block-input-card-body-outline-uid-Page-blkJump01";
        el.append(ta);
      };
    };

    const entering = h.r.enterEdit(h.uid);
    const editor = card.querySelector(".pxd-page-edit");
    assert.ok(editor, "editor element mounted");
    assert.equal(body.classList.contains("pxd-item__body--has-refs"), true, "body marks has-refs during edit");
    assert.ok(card.querySelector(".pxd-item__ghost"), "ghost still visible during waitPageInput");
    assert.equal(editor.classList.contains("pxd-page-edit--hydrating"), true, "editor has zero-height hydrating class while ghost is shown");

    finishRender();
    const ok = await settlePromise(h.stub, entering);
    assert.equal(ok, true);
    assert.equal(card.querySelector(".pxd-item__ghost"), null, "ghost removed once hydrated");
    assert.equal(editor.classList.contains("pxd-page-edit--hydrating"), false, "hydrating class removed together with ghost");
    assert.equal(body.classList.contains("pxd-item__body--has-refs"), true, "has-refs remains during edit");

    await settlePromise(h.stub, h.r.exitEdit());
    assert.equal(body.classList.contains("pxd-item__body--has-refs"), false, "has-refs cleared on exitEdit");
  } finally {
    h.done();
  }
});

test("E-fix #3a: dragging a card next to a table (or moving a table without resizing) triggers zero table fits", async () => {
  resetSessions();
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bFix3001",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      {
        uid: "tblFix01",
        string: "Table",
        props: { plexus: { x: 40, y: 40, w: 480, h: 260 } },
        children: [{ uid: "tblFixBlk1", string: "{{[[table]]}}", children: [] }],
      },
      {
        uid: "noteFix1",
        string: "Neighbour card",
        props: { plexus: { x: 560, y: 40, w: 220, h: 120 } },
      },
    ],
  });
  let scrollReads = 0;
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    renderString(node, string) { node.textContent = string; },
    renderBlock(el, uid) {
      const wrap = stub.document.createElement("div");
      wrap.className = "roam-table";
      const table = stub.document.createElement("table");
      Object.defineProperty(table, "scrollWidth", { get() { scrollReads += 1; return 440; }, configurable: true });
      Object.defineProperty(table, "scrollHeight", { get() { return 180; }, configurable: true });
      wrap.append(table);
      el.append(wrap);
      el.dataset.rendered = uid;
    },
    unmount() {},
  };
  const session = acquireSession("bFix3001", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bFix3001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.54.1" });
  const flush = async () => {
    stub.flushFrames();
    await new Promise((r) => setTimeout(r, 2));
    stub.flushIdle();
    stub.flushFrames();
  };
  try {
    for (let i = 0; i < 4; i += 1) await flush();
    const tblHost = view.root.querySelector('.pxd-item[data-uid="tblFix01"] .pxd-roam-table');
    assert.ok(tblHost, "table host mounted");
    let fitCalls = 0;
    const origFit = tblHost.__pxdTableFit;
    tblHost.__pxdTableFit = (...args) => { fitCalls += 1; return origFit(...args); };
    scrollReads = 0;

    // Drag the neighbour card next to the table across several pointermoves and release.
    const start = { x: 600, y: 80 };
    view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "item", uid: "noteFix1" } });
    for (let step = 1; step <= 5; step += 1) {
      const p = { x: 600 + step * 20, y: 80 + step * 10 };
      view.controller.handle({ type: "pointermove", pointerId: 1, screen: p, world: p, target: { kind: "canvas" } });
    }
    const end = { x: 700, y: 130 };
    view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await new Promise((r) => setTimeout(r, 10));
    await flush();
    assert.equal(session.board.items.get("noteFix1").x, 660, "neighbour card actually moved");

    // Also move the table card itself (x/y change, same w/h) and run a sync with unchanged size.
    const tStart = { x: 100, y: 60 };
    const tEnd = { x: 160, y: 110 };
    view.controller.handle({ type: "pointerdown", button: 0, pointerId: 2, screen: tStart, world: tStart, target: { kind: "item", uid: "tblFix01" } });
    view.controller.handle({ type: "pointermove", pointerId: 2, screen: tEnd, world: tEnd, target: { kind: "canvas" } });
    view.controller.handle({ type: "pointerup", button: 0, pointerId: 2, screen: tEnd, world: tEnd, target: { kind: "canvas" } });
    await new Promise((r) => setTimeout(r, 10));
    await flush();
    assert.equal(session.board.items.get("tblFix01").x, 100, "table card actually moved from x=40 to x=100");

    assert.equal(fitCalls, 0, "dragging a neighbour card or moving a table without size change must trigger zero table fits");
    assert.equal(scrollReads, 0, "dragging without size change must trigger zero table layout reads");
  } finally {
    view.dispose();
    resetSessions();
    resetSharedBgBudget();
    restore();
  }
});

test("E-fix #3b: table MutationObserver ignores attribute churn and ResizeObserver coalesces to one fit per frame", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const observedMo = [];
  const observedRo = [];
  const OrigMo = stub.window.MutationObserver;
  const OrigRo = stub.window.ResizeObserver;
  stub.window.MutationObserver = class extends OrigMo {
    constructor(cb) { super(cb); this._cb = cb; observedMo.push(this); }
    observe(target, opts = {}) { this._opts = opts; return super.observe(target, opts); }
  };
  stub.window.ResizeObserver = class extends OrigRo {
    constructor(cb) { super(cb); this._cb = cb; observedRo.push(this); }
  };
  try {
    const parent = doc.createElement("div");
    doc.body.append(parent);
    let scrollReads = 0;
    const host = mountRoamTable(doc, parent, {
      uid: "tblMo01",
      renderBlock(el) {
        const wrap = doc.createElement("div");
        wrap.className = "roam-table";
        const table = doc.createElement("table");
        Object.defineProperty(table, "scrollWidth", { get() { scrollReads += 1; return 440; }, configurable: true });
        Object.defineProperty(table, "scrollHeight", { get() { return 180; }, configurable: true });
        wrap.append(table);
        el.append(wrap);
      },
    });
    host._rect = { left: 0, top: 0, width: 240, height: 200, right: 240, bottom: 200 };
    stub.flushFrames();
    scrollReads = 0;

    // 1. MutationObserver must not watch attributes, and synthetic attribute churn must trigger zero fits.
    assert.ok(observedMo.length >= 1, "MutationObserver registered");
    const mo = observedMo[observedMo.length - 1];
    assert.notEqual(mo._opts?.attributes, true, "MutationObserver must not observe attributes");
    mo._cb([{ type: "attributes", attributeName: "class" }, { type: "attributes", attributeName: "style" }]);
    stub.flushFrames();
    assert.equal(scrollReads, 0, "attribute churn must trigger zero fits");

    // 2. Multiple ResizeObserver callbacks in one frame must coalesce via rAF to one fit per frame.
    assert.ok(observedRo.length >= 1, "ResizeObserver registered");
    const ro = observedRo[observedRo.length - 1];
    ro._cb([]);
    ro._cb([]);
    ro._cb([]);
    ro._cb([]);
    assert.equal(scrollReads, 0, "ResizeObserver must defer fit to rAF (no synchronous write-then-read)");
    stub.flushFrames();
    assert.equal(scrollReads, 1, "burst of ResizeObserver callbacks produces exactly one fit per frame");

    // 3. Burst of direct __pxdTableFit size changes in the same frame also runs at most one write-then-read per frame.
    scrollReads = 0;
    host.__pxdTableFit({ w: 260, h: 200 });
    host.__pxdTableFit({ w: 280, h: 200 });
    host.__pxdTableFit({ w: 300, h: 200 });
    assert.equal(scrollReads, 1, "rapid size changes run at most one fit in the current frame");
    stub.flushFrames();
    assert.equal(scrollReads, 2, "trailing size change settles in one fit on the next frame");

    host.__pxdEmbedMo.disconnect();
  } finally {
    restore();
  }
});

test("E-fix #8: 0.25 scale floor allows horizontal scroll, static tables fit on first mount, and fallbackAspect includes bottom grip", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  try {
    // 8a. At 0.25 scale floor, overflowX is NOT hidden (allows horizontal scroll).
    const host = doc.createElement("div");
    host.className = "pxd-roam-table";
    host._rect = { left: 0, top: 0, width: 180, height: 200, right: 180, bottom: 200 };
    const fit = doc.createElement("div");
    fit.className = "pxd-roam-table__fit";
    const table = doc.createElement("table");
    table.scrollWidth = 1200; // 180 / 1200 = 0.15 < 0.25 -> clamped at 0.25 -> 300px > 180px
    table.scrollHeight = 200;
    fit.append(table);
    host.append(fit);
    fitTableHost(host, fit, fit, { w: 206, h: 220 });
    assert.equal(fit.style.transform, "scale(0.25)");
    assert.notEqual(host.style.overflowX, "hidden", "at 0.25 scale floor, horizontal overflow must not be hidden");
    assert.equal(host.style.overflowX, "auto", "at 0.25 scale floor, horizontal scroll is enabled");

    // When NOT floored (fits inside availW), overflowX is hidden cleanly.
    table.scrollWidth = 400; // 180 / 400 = 0.45 >= 0.25
    fitTableHost(host, fit, fit, { w: 206, h: 220 });
    assert.equal(fit.style.transform, "scale(0.45)");
    assert.equal(host.style.overflowX, "hidden");

    // 8b. Static table on a big board fits on first mount (without requiring a resize gesture).
    const origCreate = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
      const node = origCreate(tag);
      if (String(tag).toLowerCase() === "table") {
        node.scrollWidth = 440;
        node.scrollHeight = 160;
      }
      return node;
    };
    const root = doc.createElement("div");
    root.className = "pxd-root";
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    root.append(sectionsLayer, itemsLayer);
    doc.body.append(root);
    const idleQueue = [];
    const r = createItemRenderer({
      doc,
      host: {
        renderString(node, s) { node.textContent = s; },
        renderBlock() {},
        unmount() {},
        blockString: () => null,
        pullTree: () => [],
        pullBoard: () => null,
        linkedRefs: () => [],
      },
      session: {},
      itemsLayer,
      sectionsLayer,
      timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } },
    });
    // Seed > 400 cards (VIRTUAL_MIN = CARD_REFS_MAX) so fastTableCards mounts the static table.
    const kids = [{
      ":block/uid": "stTbl0001",
      ":block/string": "{{[[table]]}}",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 240, ":h": 180 } },
      ":block/children": [
        {
          ":block/uid": "stRow0001",
          ":block/string": "Col A",
          ":block/order": 0,
          ":block/children": [{ ":block/uid": "stRow0002", ":block/string": "Col B", ":block/order": 0, ":block/children": [] }],
        },
      ],
    }];
    for (let i = 1; i <= 405; i += 1) {
      kids.push({
        ":block/uid": `padC${String(i).padStart(5, "0")}`,
        ":block/string": `Card ${i}`,
        ":block/order": i,
        ":block/props": { ":plexus": { ":x": i * 300, ":y": 400, ":w": 200, ":h": 100 } },
        ":block/children": [],
      });
    }
    const board = buildBoard({
      ":block/uid": "boardSt01",
      ":block/string": "{{[[diagram]]:Static}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": kids,
    });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 600, h: 400 }, zoom: 1, tier: "detail" });
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
    const staticHost = r.shellOf("stTbl0001")?.querySelector(".pxd-roam-table--static");
    assert.ok(staticHost, "static table mounted on big board");
    const staticFit = staticHost.querySelector(".pxd-roam-table__fit");
    assert.match(String(staticFit?.style?.transform || ""), /^scale\(/, "static table must fit on first mount");
    r.dispose();

    // 8c. fallbackAspect includes bottom grip when imageAspectOf returns null.
    const imgBoard = buildBoard({
      ":block/uid": "boardFb01",
      ":block/string": "{{[[diagram]]:FB}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [{
        ":block/uid": "imgFb0001",
        ":block/string": "![](https://example.com/pending.png)",
        ":block/order": 0,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 302, ":h": 152 } },
        ":block/children": [],
      }],
    });
    const imgRects = worldRects(imgBoard);
    let previewed = null;
    const ctrl = createInteractions({
      actions: {
        board: () => imgBoard,
        rects: () => imgRects,
        viewport: () => ({ x: 0, y: 0, zoom: 1 }),
        imageAspectOf: () => null,
        previewRects(list) { previewed = list; },
        resizeItem() {},
      },
    });
    ctrl.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: { x: 150, y: 152 }, world: { x: 150, y: 152 }, target: { kind: "grip", uid: "imgFb0001", part: "bottom" } });
    ctrl.handle({ type: "pointermove", pointerId: 1, screen: { x: 150, y: 252 }, world: { x: 150, y: 252 }, target: { kind: "canvas" } });
    assert.ok(previewed && previewed.length === 1);
    assert.equal(previewed[0].h, 252, "bottom grip increases height by +100");
    assert.equal(previewed[0].w, 502, "bottom grip fallbackAspect preserves 2:1 ratio (250 * 2 + 2 = 502)");
  } finally {
    restore();
  }
});

test("E-fix #4: highlight image cards are excluded from 2px-chrome aspect lock (footer/note never clip) and mirror image CSS overrides on .pxd-highlight-media", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  try {
    const root = doc.createElement("div");
    root.className = "pxd-root";
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    root.append(sectionsLayer, itemsLayer);
    doc.body.append(root);
    const hlItem = {
      uid: "hlImg0001",
      type: "card",
      kind: "highlight",
      string: "((srcHl001))",
      target: { kind: "block", uid: "srcHl001" },
      x: 0,
      y: 0,
      w: 300,
      h: 260,
      highlight: {
        image: true,
        color: "yellow",
        text: "![](https://files.test/crop.png)",
        note: "Multi-line note under the image",
        footer: "Paper.pdf",
        page: 3,
        natural: { w: 400, h: 200 },
      },
    };
    const board = {
      uid: "boardHl01",
      items: new Map([["hlImg0001", hlItem]]),
      order: ["hlImg0001"],
      edges: new Map(),
      sections: new Map(),
    };
    const rects = new Map([["hlImg0001", { x: 0, y: 0, w: 300, h: 260 }]]);
    const idleQueue = [];
    const r = createItemRenderer({
      doc,
      host: {
        renderString(node) {
          const img = doc.createElement("img");
          img.className = "rm-inline-img";
          img.naturalWidth = 400;
          img.naturalHeight = 200;
          img.complete = true;
          node.append(img);
        },
        unmount() {},
        blockString: () => null,
        pullTree: () => [],
        pullBoard: () => null,
        linkedRefs: () => [],
      },
      session: {},
      itemsLayer,
      sectionsLayer,
      timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } },
    });
    r.sync({ board, rects, dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 800, h: 800 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });

    assert.equal(r.imageAspectOf("hlImg0001"), null, "highlight image cards must not lock aspect with 2px chrome");

    let previewed = null;
    const ctrl = createInteractions({
      actions: {
        board: () => board,
        rects: () => rects,
        viewport: () => ({ x: 0, y: 0, zoom: 1 }),
        imageAspectOf: (uid) => r.imageAspectOf(uid),
        previewRects(list) { previewed = list; },
        resizeItem() {},
      },
    });
    // Corner drag +100 width, +80 height: must NOT snap height down to 202px (which clips footer, Note button, and note).
    ctrl.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: { x: 300, y: 260 }, world: { x: 300, y: 260 }, target: { kind: "grip", uid: "hlImg0001", part: "corner" } });
    ctrl.handle({ type: "pointermove", pointerId: 1, screen: { x: 400, y: 340 }, world: { x: 400, y: 340 }, target: { kind: "canvas" } });
    assert.ok(previewed && previewed.length === 1);
    assert.equal(previewed[0].w, 400, "highlight image width resizes freely");
    assert.equal(previewed[0].h, 340, "highlight image height resizes freely so footer and note do not clip");

    // CSS override on .pxd-highlight-media so Roam inline image sizing scales cleanly with card width.
    assert.match(
      HIGHLIGHT_CSS,
      /\.pxd-highlight-media[^{]*\.rm-inline-img__resize[^{]*\{[^}]*width:\s*100%\s*!important/,
      "highlight-card.css overrides Roam inline width on .pxd-highlight-media .rm-inline-img__resize",
    );
    assert.match(
      HIGHLIGHT_CSS,
      /\.pxd-highlight-media[^{]*\.rm-inline-img\s*\{[^}]*width:\s*100%\s*!important[^}]*max-height:\s*none\s*!important/,
      "highlight-card.css overrides Roam inline width and max-height on .pxd-highlight-media .rm-inline-img",
    );

    r.dispose();
  } finally {
    restore();
  }
});

test("E-fix #6: cancelling dropFreezeWait removes the orphaned before clone instead of leaving duplicate frozen nodes", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);
  let mountCount = 0;
  let flushSecond = null;
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid, opts) {
      if (opts && opts.open === false) {
        mountCount += 1;
        if (mountCount === 1) {
          const tbl = doc.createElement("table");
          tbl.textContent = "Row 1";
          node.append(tbl);
          return;
        }
        flushSecond = () => {
          const tbl = doc.createElement("table");
          tbl.textContent = "Row 1 hydrated";
          node.append(tbl);
        };
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    linkedRefs: () => [],
    api: { ui: { setBlockFocusAndSelection() {} } },
  };
  const idleQueue = [];
  const frames = [];
  const laterQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    frame(fn) { frames.push(fn); return () => { const i = frames.indexOf(fn); if (i >= 0) frames.splice(i, 1); }; },
    later(fn) { laterQueue.push(fn); return () => { const i = laterQueue.indexOf(fn); if (i >= 0) laterQueue.splice(i, 1); }; },
  };
  const settleLocal = async (promise) => {
    let done = false;
    let value;
    promise.then((v) => { done = true; value = v; });
    for (let i = 0; i < 80 && !done; i += 1) {
      stub.flushFrames();
      const batch = frames.splice(0, frames.length);
      for (const fn of batch) fn();
      await new Promise((res) => setTimeout(res, 4));
    }
    assert.equal(done, true);
    return value;
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard({
    ":block/uid": "boardFrz1",
    ":block/string": "{{[[diagram]]:Frz}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      {
        ":block/uid": "tblFrz001",
        ":block/string": "Table",
        ":block/order": 0,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 360, ":h": 220 } },
        ":block/children": [{ ":block/uid": "tblFrzBlk", ":block/string": "{{[[table]]}}", ":block/order": 0, ":block/children": [] }],
      },
      {
        ":block/uid": "newFrz001",
        ":block/string": "",
        ":block/order": 1,
        ":block/props": { ":plexus": { ":x": 400, ":y": 0, ":w": 240, ":h": 140 } },
        ":block/children": [],
      },
    ],
  });
  const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };
  try {
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });

    // First edit freezes tblFrz001 into a .pxd-quiet clone.
    await settleLocal(r.enterEdit("newFrz001"));
    assert.equal(r.shellOf("tblFrz001").querySelectorAll(".pxd-quiet").length, 1);

    // Exit edit starts async table restore, keeping the `before` clone under rec.freezeWait.
    await settleLocal(r.exitEdit());
    assert.ok(flushSecond, "async restore started");
    // Live table populates, then a new edit starts BEFORE the freezeWait MO/timer finishes,
    // cancelling rec.freezeWait via holdQuiet -> unmountRoots -> dropFreezeWait.
    flushSecond();
    await settleLocal(r.enterEdit("newFrz001"));

    // Only the fresh frozen clone should exist; the old `before` clone must be removed on cancel.
    const quietClones = r.shellOf("tblFrz001").querySelectorAll(".pxd-quiet");
    assert.equal(quietClones.length, 1, `expected 1 frozen clone after cancelling freezeWait, got ${quietClones.length}`);
    assert.equal(r.shellOf("tblFrz001").querySelectorAll("table").length, 1, "no orphaned duplicate table clone");
  } finally {
    r.dispose();
    restore();
  }
});

test("E-fix #11: Atlas zoomIntoTile stall guard cuts to end state on ANY frame over budget (not only frame 0)", async () => {
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  const frames = [];
  let t = 1000;
  stub.window.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  stub.window.performance = { now: () => t };
  const entries = [
    { uid: "b11", title: "Board 11", pageTitle: "Page 11", pageUid: "p11", cardCount: 10, updatedAt: 1000 },
  ];
  const index = {
    entries: () => entries,
    get: (uid) => entries.find((e) => e.uid === uid) || null,
    on: () => () => {},
  };
  let view = null;
  try {
    view = createAtlasView({
      doc: stub.document,
      win: stub.window,
      index,
      insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    });
    view.show({});
    for (const fn of frames.splice(0)) fn();

    let resolved = false;
    view.zoomIntoTile("b11").then(() => { resolved = true; });
    assert.equal(resolved, false);

    // Frame 0 runs normally within budget (16 ms): animation continues.
    t += 16;
    for (const fn of frames.splice(0)) fn();
    await Promise.resolve();
    assert.equal(resolved, false, "normal frame 0 continues animating");
    assert.equal(frames.length, 1, "frame 1 is queued");

    // Frame 1 stalls for 90 ms (> 60 ms budget, total elapsed 106 ms < 180 ms duration):
    // must cut immediately to the end state instead of stuttering through remaining frames.
    t += 90;
    for (const fn of frames.splice(0)) fn();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(resolved, true, "over-budget mid-animation frame cuts straight to end state");
    assert.equal(frames.length, 0, "no further animation frames queued after mid-zoom stall");
  } finally {
    view?.destroy?.();
    restore();
  }
});
