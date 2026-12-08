// R5 Lane E review fixes: regression tests for items 1-11.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");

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
    /\.pxd-refs\.pxd-refs--open[^{]*\{[^}]*overflow-y:\s*auto/,
    "expanded .pxd-refs scrolls instead of clipping while editing",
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
