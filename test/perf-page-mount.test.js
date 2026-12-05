// WS1: page cards on a big board paint at once (plain rows as text, syntax rows as placeholders that upgrade in idle
// slices), linked refs read in the background, a structural edit dirties no PDF card, and far sections detach at
// detail zoom.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { isPlainRowString } from "../src/model/plain-row.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});
// Over CARD_REFS_MAX (400) items makes the board virtual. Filler cards sit far from the view.
const fillers = (n, start = 10) => Array.from({ length: n }, (_, i) => blk(`fill${String(i).padStart(5, "0")}`, `Filler ${i}`, { ":x": 50000 + (i % 30) * 300, ":y": 50000 + Math.floor(i / 30) * 200, ":w": 200, ":h": 100 }, start + i));

class SilentIO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function harness({ children, hostOverrides = {}, settings = undefined, io = SilentIO } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = io;
  if (stub.window) stub.window.IntersectionObserver = io;
  const calls = { renderString: [], linked: 0 };
  const host = {
    stats: {},
    renderString(node, string) { calls.renderString.push(string); node.textContent = string; },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
    ...hostOverrides,
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer);
  doc.body.append(itemsLayer);
  const idleQueue = [];
  const bgQueue = [];
  const laterQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); }; },
    bgIdle(fn) { bgQueue.push(fn); return () => { const i = bgQueue.indexOf(fn); if (i >= 0) bgQueue.splice(i, 1); }; },
    later(fn) { laterQueue.push(fn); return () => { const i = laterQueue.indexOf(fn); if (i >= 0) laterQueue.splice(i, 1); }; },
  };
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer, timers,
    ...(settings !== undefined ? { settings } : {}),
  });
  let board = null;
  let rects = null;
  const load = (raw, { dirty = null, structural = true } = {}) => {
    board = buildBoard(raw);
    rects = worldRects(board);
    r.sync({ board, rects, dirty, structural });
    return board;
  };
  load(rawBoard(children));
  const deadline = { timeRemaining: () => 10, didTimeout: false };
  const step = () => { const fn = idleQueue.shift(); if (!fn) return false; fn(deadline); return true; };
  const flush = () => { let guard = 0; while (idleQueue.length && guard++ < 500) step(); };
  const flushLater = () => { let guard = 0; while (laterQueue.length && guard++ < 100) laterQueue.shift()(); };
  const flushBg = () => { let guard = 0; while (bgQueue.length && guard++ < 100) bgQueue.shift()(deadline); };
  const show = (visibleRect, tier = "detail", zoom = tier === "detail" ? 1 : 0.3) => {
    r.setLod(tier, zoom);
    r.scheduleContent({ visibleRect, zoom, tier });
  };
  return {
    stub, doc, host, calls, r, idleQueue, bgQueue, step, flush, flushBg, flushLater, show, load,
    get board() { return board; },
    get rects() { return rects; },
    shell: (uid) => r.shellOf(uid),
    done() {
      r.dispose();
      globalThis.IntersectionObserver = prevIO;
      restore();
    },
  };
}

const PAGE_ROWS = [
  { uid: "rowPlain1", string: "Just plain prose, nothing to render.", children: [] },
  { uid: "rowLink01", string: "See [[Powdered Infant Formula]] here", children: [] },
  { uid: "rowPlain2", string: "Another plain line: 1. two. three", children: [] },
  { uid: "rowBold01", string: "**AOAC** method", children: [] },
  { uid: "rowHeavy1", string: "{{[[roam/render]]: ((abcDEF123))}}", children: [] },
];
const pageHost = (rows = PAGE_ROWS) => ({
  pageUid: (t) => `uid-${t}`,
  watchPage: () => () => {},
  pageOutline: (title) => ({ uid: `uid-${title}`, title, exists: true, blocks: rows }),
});
const PAGE_CARD = blk("cardPG001", "[[Test Page]]", { ":x": 0, ":y": 0, ":w": 360, ":h": 480 }, 0);
const VIEW = { x: -100, y: -100, w: 800, h: 800 };

const mountPage = (h) => {
  h.show(VIEW);
  // Content mounts run one idle job each; stop as soon as the page card's outline exists.
  let guard = 0;
  while (!h.shell("cardPG001")?.querySelector(".pxd-item__page [data-pxd-row]") && guard++ < 50) {
    if (!h.step()) break;
  }
  return h.shell("cardPG001");
};

test("isPlainRowString: plain prose is plain, every Roam syntax is not", () => {
  for (const s of ["", "Just text", "Numbers 1. 2) and - dashes", "A sentence, with commas; and colons: fine", "email me at a@b.co", "50% off (sale) [draft]", "line one\nline two"]) {
    assert.equal(isPlainRowString(s), true, s);
  }
  for (const s of [
    "[[page]]", "see [[page]] here", "((abcDEF123))", "#tag", "a #[[long tag]]", "**bold**", "__italic__", "Attr:: val",
    "{{[[TODO]]}} task", "{{embed: ((x))}}", "http://x.test", "https://x.test/a", "go to www.example.com", "^^hl^^", "~~del~~",
    "`code`", "```js\nx\n```", "$$x^2$$", "[label](https://x)", "![img](https://x/a.png)", "> quote", "  > quote",
    "<b>html</b>", "<!-- c -->", ":hiccup [:b \"x\"]", "a\\b", "tag]] stray", "x)) stray", "}} stray",
  ]) {
    assert.equal(isPlainRowString(s), false, s);
  }
  assert.equal(isPlainRowString(null), false);
  assert.equal(isPlainRowString(42), false);
});

test("big board: a page card paints plain rows as text with zero renderString calls, then upgrades syntax rows in idle slices", () => {
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: pageHost() });
  try {
    assert.equal(h.r.isVirtual(), true, "the board is virtual");
    const card = mountPage(h);
    assert.ok(card.querySelector("[data-pxd-row=rowPlain1]"), "the outline is painted");
    assert.equal(h.calls.renderString.length, 0, "the mount task renders nothing through Roam");
    const plain1 = card.querySelector("[data-pxd-row=rowPlain1] .pxd-block__plain--static");
    assert.equal(plain1?.textContent, PAGE_ROWS[0].string, "a plain row is its own text");
    assert.equal(Boolean(card.querySelector("[data-pxd-row=rowPlain1] [data-pxd-plain]")), false, "a static row is not a scheduler row");
    assert.ok(card.querySelector("[data-pxd-row=rowPlain2] .pxd-block__plain--static"));
    const link = card.querySelector("[data-pxd-row=rowLink01]");
    assert.ok(link.querySelector("[data-pxd-plain=rowLink01]"), "a syntax row paints a placeholder first");
    assert.equal(Boolean(link.querySelector(".pxd-rs__live")), false);
    assert.ok(h.idleQueue.length > 0, "the upgrade is queued, not run");
    h.flush();
    assert.deepEqual(h.calls.renderString.sort(), [PAGE_ROWS[1].string, PAGE_ROWS[3].string].sort(), "only the syntax rows reach Roam");
    assert.ok(link.querySelector(".pxd-rs__live"), "the first-screen syntax row upgraded without an observer report");
    assert.equal(Boolean(link.querySelector("[data-pxd-plain]")), false);
    assert.ok(card.querySelector("[data-pxd-row=rowBold01] .pxd-rs__live"));
    assert.equal(card.querySelector("[data-pxd-row=rowHeavy1] .pxd-block__plain--heavy")?.textContent, "…", "heavy rows wait for the observer");
    assert.ok(card.querySelector("[data-pxd-row=rowPlain1] .pxd-block__plain--static"), "static rows stay static");
  } finally {
    h.done();
  }
});

test("big board: the idle upgrade runs one budgeted slice per idle callback", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ uid: `rowSyn${String(i).padStart(3, "0")}`, string: `[[P${i}]] row`, children: [] }));
  let clock = 0;
  const h = harness({
    children: [PAGE_CARD, ...fillers(410)],
    hostOverrides: {
      ...pageHost(rows),
      renderString(node, string) { clock += 5; node.textContent = string; h.calls.renderString.push(string); },
    },
  });
  const realNow = performance.now;
  performance.now = () => clock;
  try {
    mountPage(h);
    assert.equal(h.calls.renderString.length, 0);
    h.step();
    const first = h.calls.renderString.length;
    assert.ok(first >= 1 && first <= 3, `one idle slice renders a few rows inside the 8 ms budget, not all (${first})`);
    h.flush();
    assert.ok(h.calls.renderString.length >= 13, `the first screen upgrades over later slices (${h.calls.renderString.length})`);
  } finally {
    performance.now = realNow;
    h.done();
  }
});

test("big board with fastPageRows off keeps the live first screen at mount", () => {
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: pageHost(), settings: { fastPageRows: false } });
  try {
    const card = mountPage(h);
    assert.ok(h.calls.renderString.includes(PAGE_ROWS[0].string), "plain rows render through Roam as before");
    assert.ok(h.calls.renderString.includes(PAGE_ROWS[1].string), "syntax rows render in the mount");
    assert.equal(Boolean(card.querySelector(".pxd-block__plain--static")), false);
  } finally {
    h.done();
  }
});

test("big board with budgetedMount off keeps the live first screen for syntax rows", () => {
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: pageHost(), settings: { budgetedMount: false } });
  try {
    h.show(VIEW);
    const card = h.shell("cardPG001");
    assert.ok(card.querySelector("[data-pxd-row=rowLink01] .pxd-rs__live"), "the syntax row is live in the mount");
    assert.ok(card.querySelector("[data-pxd-row=rowPlain1] .pxd-block__plain--static"), "plain rows are still text");
  } finally {
    h.done();
  }
});

test("small board: page rows keep the synchronous Roam first screen", () => {
  const h = harness({ children: [PAGE_CARD], hostOverrides: pageHost() });
  try {
    assert.equal(h.r.isVirtual(), false);
    const card = mountPage(h);
    assert.ok(card.querySelector("[data-pxd-row=rowPlain1] .pxd-rs__live"));
    assert.ok(card.querySelector("[data-pxd-row=rowLink01] .pxd-rs__live"));
    assert.equal(Boolean(card.querySelector(".pxd-block__plain--static")), false);
  } finally {
    h.done();
  }
});

test("big board: a static row whose string gains syntax becomes a placeholder, and plain text edits patch in place", async () => {
  let rows = PAGE_ROWS;
  let fire = null;
  const h = harness({
    children: [PAGE_CARD, ...fillers(410)],
    hostOverrides: {
      pageUid: (t) => `uid-${t}`,
      watchPage: (title, cb) => { fire = cb; return () => {}; },
      pageOutline: (title) => ({ uid: `uid-${title}`, title, exists: true, blocks: rows }),
    },
  });
  try {
    const card = mountPage(h);
    h.flush();
    assert.ok(card.querySelector("[data-pxd-row=rowPlain1] .pxd-block__plain--static"));
    assert.equal(typeof fire, "function", "the page card watches its page");
    rows = PAGE_ROWS.map((row) => (row.uid === "rowPlain1" ? { ...row, string: "Edited plain words" }
      : row.uid === "rowPlain2" ? { ...row, string: "Now with [[Link]]" } : row));
    fire();
    h.flushLater();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const one = card.querySelector("[data-pxd-row=rowPlain1]");
    assert.equal(one.querySelector(".pxd-block__plain--static")?.textContent, "Edited plain words", "plain edit patches the text");
    assert.equal(one.querySelectorAll(".pxd-block__text").length, 1, "one text node per row");
    const two = card.querySelector("[data-pxd-row=rowPlain2]");
    assert.equal(Boolean(two.querySelector(".pxd-block__plain--static")), false, "no stale static text");
    assert.equal(two.querySelectorAll(".pxd-block__text").length, 1, "the placeholder replaced the static text");
    assert.ok(two.querySelector("[data-pxd-plain=rowPlain2]"), "the syntax row waits for its observer-driven upgrade");
  } finally {
    h.done();
  }
});

test("big board: linked refs read in the background, never in the mount; small boards read in the mount", () => {
  const refs = [{ uid: "refA00001", string: "mentions [[Test Page]]", pageTitle: "Other" }];
  const big = harness({
    children: [PAGE_CARD, ...fillers(410)],
    hostOverrides: { ...pageHost(), linkedRefs: () => { big.calls.linked += 1; return refs; } },
  });
  try {
    const card = mountPage(big);
    assert.equal(big.calls.linked, 0, "no linked-refs read inside the card mount");
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "0 linked references");
    big.flushBg();
    assert.equal(big.calls.linked, 1);
    assert.equal(toggle.textContent, "1 linked reference", "the background read updates the label");
  } finally {
    big.done();
  }
  const small = harness({
    children: [PAGE_CARD],
    hostOverrides: { ...pageHost(), linkedRefs: () => { small.calls.linked += 1; return refs; } },
  });
  try {
    const card = mountPage(small);
    assert.equal(small.calls.linked, 1, "a small board reads in the mount");
    assert.equal(card.querySelector(".pxd-refs__toggle").textContent, "1 linked reference");
    assert.equal(small.bgQueue.length, 0);
  } finally {
    small.done();
  }
});

test("big board: a remount paints the last linked-refs count at once, then refreshes it in the background", () => {
  let refs = [{ uid: "refA00001", string: "x", pageTitle: "Other" }];
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: { ...pageHost(), linkedRefs: () => refs } });
  try {
    mountPage(h);
    h.flushBg();
    refs = [...refs, { uid: "refB00002", string: "y", pageTitle: "Other" }];
    h.r.expireContent(["cardPG001"]);
    const card = mountPage(h);
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "1 linked reference", "the memo paints first");
    assert.equal(h.bgQueue.length, 1);
    h.flushBg();
    assert.equal(toggle.textContent, "2 linked references");
  } finally {
    h.done();
  }
});

test("a structural note add or delete dirties no PDF card; a highlight add, edit or removal does", () => {
  const PDF = blk("pdfCard01", "{{[[pdf]]: https://x.test/a.pdf}}", { ":x": 0, ":y": 0, ":w": 240, ":h": 320 }, 0);
  const NOTE = blk("noteAA001", "A note", { ":x": 400, ":y": 0, ":w": 200, ":h": 100 }, 1);
  const HL = (text) => blk("hlCard001", text, { ":x": 0, ":y": 400, ":w": 200, ":h": 100 }, 2);
  const h = harness({ children: [] });
  const sync = (children, { dirty, highlights = ["hlCard001"] } = {}) => {
    const board = buildBoard(rawBoard(children));
    for (const uid of highlights) {
      const item = board.items.get(uid);
      if (item) { item.kind = "highlight"; item.highlight = { text: item.string, page: 2 }; }
    }
    h.r.sync({ board, rects: worldRects(board), dirty, structural: true });
  };
  const pdfPaints = () => Number(h.host.stats.items?.pdfCard01) || 0;
  try {
    sync([PDF, NOTE, HL("first highlight")], { dirty: null });
    const base = pdfPaints();
    assert.ok(base >= 1, "the first sync paints the PDF card");
    sync([PDF, NOTE, HL("first highlight"), blk("noteBB002", "Another", { ":x": 700, ":y": 0, ":w": 200, ":h": 100 }, 3)], { dirty: new Set(["noteBB002"]) });
    assert.equal(pdfPaints(), base, "adding a note card does not repaint the PDF");
    sync([PDF, NOTE, HL("first highlight")], { dirty: new Set() });
    assert.equal(pdfPaints(), base, "deleting a note card does not repaint the PDF");
    sync([PDF, HL("first highlight")], { dirty: new Set() });
    assert.equal(pdfPaints(), base, "nor does deleting the other note");
    sync([PDF, HL("edited highlight")], { dirty: new Set() });
    assert.equal(pdfPaints(), base + 1, "an edited highlight repaints the PDF");
    sync([PDF], { dirty: new Set() });
    assert.equal(pdfPaints(), base + 2, "a removed highlight repaints the PDF");
    sync([PDF, HL("back again")], { dirty: new Set(["hlCard001"]) });
    assert.equal(pdfPaints(), base + 3, "an added highlight repaints the PDF");
  } finally {
    h.done();
  }
});
