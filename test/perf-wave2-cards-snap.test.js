// WS8: board-preview canvases carry a draw generation (snapshot encodes once per draw), background shell chunks stop
// after 4 ms and frame chunks after 8 ms, cards.js timers keep their labels, an O(1) open-PDF-reader probe, a fresh
// linked-refs memo, and in-view bodies mount ahead of the margin.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, boardPreview, worldRects } from "../src/model/board.js";
import { CANVAS_GEN, captureFace } from "../src/model/boardsnap.js";
import { createItemRenderer } from "../src/view/cards.js";
import { clearPreviewThemeCache, renderBoardPreviewCanvas } from "../src/view/board-preview-canvas.js";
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

const withClock = (fn) => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "performance");
  const clock = { t: 0, step: 0 };
  const now = () => { const t = clock.t; clock.t += clock.step; return t; };
  Object.defineProperty(globalThis, "performance", { value: { now }, configurable: true, writable: true });
  try { return fn(clock); } finally { Object.defineProperty(globalThis, "performance", real); }
};

class SilentIO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function harness({ children, hostOverrides = {}, settings = undefined, lod = null, zoom = 1, view = undefined } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = SilentIO;
  const calls = { linked: 0 };
  const host = {
    stats: {},
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.textContent = uid; },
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
  const frameQueue = [];
  const bgParts = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); }; },
    bgIdle(fn, label) { const row = { fn, label }; bgQueue.push(row); return () => { const i = bgQueue.indexOf(row); if (i >= 0) bgQueue.splice(i, 1); }; },
    later(fn, ms, label) { const row = { fn, ms, label }; laterQueue.push(row); return () => { const i = laterQueue.indexOf(row); if (i >= 0) laterQueue.splice(i, 1); }; },
    frame(fn) { frameQueue.push(fn); return () => { const i = frameQueue.indexOf(fn); if (i >= 0) frameQueue.splice(i, 1); }; },
    bgRun(part, opts) { const row = { part, opts }; bgParts.push(row); return () => { const i = bgParts.indexOf(row); if (i >= 0) bgParts.splice(i, 1); }; },
  };
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer, timers,
    ...(settings !== undefined ? { settings } : {}),
  });
  if (lod) r.setLod(lod, zoom);
  let board = buildBoard(rawBoard(children));
  let rects = worldRects(board);
  r.sync({ board, rects, dirty: null, structural: true, ...(view ? { view } : {}) });
  const deadline = { timeRemaining: () => 10, didTimeout: false };
  const flush = () => { let guard = 0; while (idleQueue.length && guard++ < 500) idleQueue.shift()(deadline); };
  const flushBg = () => { let guard = 0; while (bgQueue.length && guard++ < 100) bgQueue.shift().fn(deadline); };
  const runLater = (pred = () => true) => {
    let guard = 0;
    for (let i = 0; i < laterQueue.length && guard++ < 200;) {
      if (pred(laterQueue[i])) laterQueue.splice(i, 1)[0].fn();
      else i += 1;
    }
  };
  const show = (visibleRect, { attachRect = null, tier = "detail", zoom: z = tier === "detail" ? 1 : 0.3 } = {}) => {
    r.setLod(tier, z);
    r.scheduleContent({ visibleRect, ...(attachRect ? { attachRect } : {}), zoom: z, tier });
  };
  const resync = (nextRects, extra = {}) => { rects = nextRects; r.sync({ board, rects, dirty: null, structural: false, ...extra }); };
  return {
    stub, doc, host, calls, r, idleQueue, bgQueue, laterQueue, frameQueue, bgParts, flush, flushBg, runLater, show, resync,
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

// ---------------------------------------------------------------- 1. canvas draw generation

const realCanvases = (doc) => {
  const make = doc.createElement.bind(doc);
  doc.createElement = (tag, ...rest) => {
    const el = make(tag, ...rest);
    if (String(tag).toLowerCase() === "canvas") {
      const base = el.getContext.bind(el);
      el.getContext = (kind) => { const ctx = base(kind); ctx.canvas = el; return ctx; };
      el.encodes = 0;
      el.toDataURL = () => { el.encodes += 1; return "data:image/png;base64,iVBORw0KGgo="; };
    }
    return el;
  };
};

const NESTED_KIDS = [
  blk("kidNB0001", "one", { ":x": 20, ":y": 60, ":w": 100, ":h": 50 }, 0),
  blk("kidNB0002", "two", { ":x": 500, ":y": 100, ":w": 100, ":h": 50 }, 1),
];

test("a board-preview canvas marks its draw, so a snapshot capture encodes it once, not once per capture", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    realCanvases(doc);
    clearPreviewThemeCache();
    const item = { uid: "nb", string: "{{[[diagram]]}}", content: NESTED_KIDS, w: 320, h: 220 };
    const preview = boardPreview(item, { aspect: 296 / 160 });
    const holder = doc.createElement("div");
    const canvas = renderBoardPreviewCanvas({ doc, holder, preview, item, root: doc.createElement("div"), dpr: 1, size: { w: 296, h: 160 } });
    assert.ok(canvas, "a canvas");
    assert.equal(canvas[CANVAS_GEN], 1, "the draw is marked");
    const thumbs = new Map();
    const a = captureFace(holder, { thumbs, canvases: true });
    const b = captureFace(holder, { thumbs, canvases: true });
    assert.ok(a && b, "faces");
    assert.equal(canvas.encodes, 1, "the second capture reuses the first PNG");
    // A new draw on the same element (bumped gen) is encoded again.
    canvas[CANVAS_GEN] += 1;
    captureFace(holder, { thumbs, canvases: true });
    assert.equal(canvas.encodes, 2);
    // An unmarked canvas is still encoded on every capture (nothing says when it was drawn).
    const bare = doc.createElement("canvas");
    bare.width = 100;
    bare.height = 50;
    const wrap = doc.createElement("div");
    wrap.append(bare);
    captureFace(wrap, { thumbs, canvases: true });
    captureFace(wrap, { thumbs, canvases: true });
    assert.equal(bare.encodes, 2);
  } finally {
    restore();
  }
});

// ---------------------------------------------------------------- 2. budgeted shell chunks

function spreadBoard() {
  const children = [];
  for (let i = 0; i < 200; i += 1) {
    children.push(blk(`c${String(i).padStart(8, "0")}`, `card ${i}`, { ":x": 3600 + (i % 20) * 40, ":y": 2700 + Math.floor(i / 20) * 30, ":w": 36, ":h": 24 }, i));
  }
  return children;
}
const OVERVIEW = { lod: "overview", zoom: 0.1, view: { x: 0, y: 0, w: 8000, h: 6000 } };

test("a background shell chunk stops after 4 ms of builds; a frozen clock still builds the chunk cap", () => {
  withClock((clock) => {
    const h = harness({ children: spreadBoard(), ...OVERVIEW });
    try {
      let frames = 0;
      while (h.frameQueue.length && frames++ < 40) h.frameQueue.shift()();
      assert.equal(h.bgParts.length, 1, "the background shell pump is armed");
      assert.equal(h.bgParts[0].opts.label, "shells");
      // Frozen: the time check never fires, the 40-shell cap ends the part.
      let before = h.r.shellCount();
      assert.equal(h.bgParts[0].part({ timeRemaining: () => 0 }), false);
      const frozen = h.r.shellCount() - before;
      assert.ok(frozen >= 1 && frozen <= 40, `frozen chunk ${frozen}`);
      // 3 ms per clock read: the old 12 ms check built four; the 4 ms budget stops after two.
      clock.step = 3;
      before = h.r.shellCount();
      h.bgParts[0].part({ timeRemaining: () => 0 });
      const stepped = h.r.shellCount() - before;
      assert.ok(stepped >= 1 && stepped <= 2, `stepped chunk ${stepped}`);
      // A very slow clock still builds one shell per chunk: never starved.
      clock.step = 1000;
      before = h.r.shellCount();
      h.bgParts[0].part({ timeRemaining: () => 0 });
      assert.equal(h.r.shellCount() - before, 1);
    } finally {
      h.done();
    }
  });
});

test("a priority frame chunk stops after 8 ms of builds", () => {
  withClock((clock) => {
    clock.step = 3;
    const h = harness({ children: spreadBoard(), ...OVERVIEW });
    try {
      assert.ok(h.frameQueue.length >= 1, "a priority frame is queued");
      const before = h.r.shellCount();
      h.frameQueue.shift()();
      const step = h.r.shellCount() - before;
      // 3 ms per read: 8 ms allows three at most (the old 12 ms check allowed four).
      assert.ok(step >= 1 && step <= 3, `frame chunk ${step}`);
    } finally {
      h.done();
    }
  });
});

// ---------------------------------------------------------------- 3. timer labels

test("cards.js timers pass their label to timers.later (unmount-due, page-refresh)", () => {
  let watchCb = null;
  const PAGE_CARD = blk("cardPG001", "[[Test Page]]", { ":x": 0, ":y": 0, ":w": 360, ":h": 480 }, 0);
  const h = harness({
    children: [PAGE_CARD, blk("noteAA001", "A note", { ":x": 400, ":y": 0, ":w": 200, ":h": 100 }, 1)],
    hostOverrides: {
      pageUid: (t) => `uid-${t}`,
      watchPage: (title, cb) => { watchCb = cb; return () => {}; },
      pageOutline: (title) => ({ uid: `uid-${title}`, title, exists: true, blocks: [{ uid: "row00001", string: "plain", children: [] }] }),
      pagePreview: () => ({ exists: true, blocks: [{ uid: "row00001", string: "plain", children: [] }] }),
    },
  });
  try {
    h.show({ x: -100, y: -100, w: 1200, h: 900 });
    h.flush();
    assert.ok(h.r.mountedCount() >= 1, "bodies mounted");
    if (watchCb) {
      watchCb();
      assert.ok(h.laterQueue.some((row) => row.label === "page-refresh"), `labels: ${h.laterQueue.map((row) => row.label)}`);
    }
    h.show({ x: 90000, y: 90000, w: 500, h: 500 });
    assert.ok(h.laterQueue.some((row) => row.label === "unmount-due"), `labels: ${h.laterQueue.map((row) => row.label)}`);
  } finally {
    h.done();
  }
});

// ---------------------------------------------------------------- 4. open-PDF-reader probe

const PDF = blk("pdfCard01", "{{[[pdf]]: https://x.test/a.pdf}}", { ":x": 0, ":y": 0, ":w": 240, ":h": 320 }, 0);
const NOTE = blk("noteAA001", "A note", { ":x": 400, ":y": 0, ":w": 200, ":h": 100 }, 1);

test("hasOpenPdfReader / openPdfRev: O(1), true exactly when a drawn PDF rect can differ, rev moves on each change", () => {
  const h = harness({ children: [PDF, NOTE], lod: "detail" });
  try {
    assert.equal(typeof h.r.hasOpenPdfReader, "function");
    assert.equal(typeof h.r.openPdfRev, "function");
    assert.equal(h.r.hasOpenPdfReader(), false, "no reader, no oversize PDF");
    const rev0 = h.r.openPdfRev();
    assert.equal(h.r.openPdfRev(), rev0, "no change, same rev");
    for (const [uid, rect] of h.rects) assert.deepEqual(h.r.drawnRect(uid, rect), rect, "drawn = own");

    // An oversize PDF card is drawn clamped: the probe says so and the rev moves.
    const big = new Map(h.rects);
    big.set("pdfCard01", { ...big.get("pdfCard01"), w: 5000 });
    h.resync(big);
    assert.equal(h.r.hasOpenPdfReader(), true);
    const rev1 = h.r.openPdfRev();
    assert.ok(rev1 > rev0);
    assert.notEqual(h.r.drawnRect("pdfCard01", big.get("pdfCard01")).w, 5000);

    const small = new Map(big);
    small.set("pdfCard01", { ...small.get("pdfCard01"), w: 240 });
    h.resync(small);
    assert.equal(h.r.hasOpenPdfReader(), false);
    const rev2 = h.r.openPdfRev();
    assert.ok(rev2 > rev1);

    // An open reader counts (conservative), and closing it moves the rev again.
    h.show({ x: -100, y: -100, w: 1200, h: 900 });
    h.flush();
    h.r.openPdf("pdfCard01");
    assert.equal(h.r.hasOpenPdfReader(), true, "a reader is open");
    const rev3 = h.r.openPdfRev();
    assert.ok(rev3 > rev2);
    // A resize of the open reader's card moves the rev.
    const wide = new Map(small);
    wide.set("pdfCard01", { ...wide.get("pdfCard01"), w: 300 });
    h.resync(wide);
    const rev4 = h.r.openPdfRev();
    assert.ok(rev4 > rev3);
    h.r.closeEmbed();
    assert.equal(h.r.hasOpenPdfReader(), false, "closed");
    assert.ok(h.r.openPdfRev() > rev4);
    // At map lod the reader is a cover: no reader box.
    h.r.openPdf("pdfCard01");
    assert.equal(h.r.hasOpenPdfReader(), true);
    h.r.setLod("map", 0.3);
    assert.equal(h.r.hasOpenPdfReader(), false, "map lod keeps the cover at the card's size");
  } finally {
    h.done();
  }
});

// ---------------------------------------------------------------- 5. linked refs memo, click-before-read, in-view first

const PAGE_ROWS = [{ uid: "rowPlain1", string: "Just plain prose.", children: [] }];
const pageHost = () => ({
  pageUid: (t) => `uid-${t}`,
  watchPage: () => () => {},
  pageOutline: (title) => ({ uid: `uid-${title}`, title, exists: true, blocks: PAGE_ROWS }),
});
const PAGE_CARD = blk("cardPG001", "[[Test Page]]", { ":x": 0, ":y": 0, ":w": 360, ":h": 480 }, 0);
const VIEW = { x: -100, y: -100, w: 800, h: 800 };
const FAR = { x: 90000, y: 90000, w: 800, h: 800 };

const mountPage = (h) => {
  h.show(VIEW);
  let guard = 0;
  while (!h.shell("cardPG001")?.querySelector(".pxd-refs__toggle") && guard++ < 50) {
    if (h.idleQueue.length) h.idleQueue.shift()({ timeRemaining: () => 10, didTimeout: false });
    else if (h.laterQueue.some((row) => row.label === "content-soon")) h.runLater((row) => row.label === "content-soon");
    else break;
  }
  return h.shell("cardPG001");
};

test("big board: a remount within 15 s paints the linked-refs count from the memo and reads nothing", () => {
  withClock((clock) => {
    const refs = [{ uid: "refA00001", string: "mentions [[Test Page]]", pageTitle: "Other" }];
    const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: { ...pageHost(), linkedRefs: () => { h.calls.linked += 1; return refs; } } });
    try {
      let card = mountPage(h);
      assert.equal(h.calls.linked, 0, "no read in the mount");
      assert.equal(h.bgQueue.length, 1);
      assert.equal(h.bgQueue[0].label, "linked-refs");
      h.flushBg();
      assert.equal(h.calls.linked, 1);
      // Pan away, past the unmount grace, and back.
      h.show(FAR);
      clock.t += 11000;
      h.runLater((row) => row.label === "unmount-due");
      assert.equal(h.r.mountedUids().includes("cardPG001"), false, "unmounted");
      card = mountPage(h);
      const toggle = card.querySelector(".pxd-refs__toggle");
      assert.equal(toggle.textContent, "1 linked reference", "painted from the memo");
      assert.equal(h.bgQueue.length, 0, "no background read for a fresh memo");
      assert.equal(h.calls.linked, 1);
      // Past 15 s the memo still paints first, and a read is scheduled.
      h.show(FAR);
      clock.t += 16000;
      h.runLater((row) => row.label === "unmount-due");
      card = mountPage(h);
      assert.equal(card.querySelector(".pxd-refs__toggle").textContent, "1 linked reference");
      assert.equal(h.bgQueue.length, 1, "a stale memo is read again");
    } finally {
      h.done();
    }
  });
});

test("big board: an edit (sync with dirty uids) makes the memo stale; dispose clears it", () => {
  const refs = [{ uid: "refA00001", string: "x", pageTitle: "Other" }];
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: { ...pageHost(), linkedRefs: () => { h.calls.linked += 1; return refs; } } });
  try {
    mountPage(h);
    h.flushBg();
    h.r.sync({ board: h.board, rects: h.rects, dirty: new Set(["noteZZ001"]), structural: false });
    h.r.expireContent(["cardPG001"]);
    mountPage(h);
    assert.equal(h.bgQueue.length, 1, "read again after an edit");
  } finally {
    h.done();
  }
});

test("big board: a toggle click before the background read reads now and fills the drawer with live rows", () => {
  const refs = [
    { uid: "refA00001", string: "mentions [[Test Page]]", pageTitle: "Other" },
    { uid: "refB00002", string: "also [[Test Page]]", pageTitle: "Other" },
  ];
  const h = harness({ children: [PAGE_CARD, ...fillers(410)], hostOverrides: { ...pageHost(), linkedRefs: () => { h.calls.linked += 1; return refs; } } });
  try {
    const card = mountPage(h);
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "0 linked references");
    assert.equal(h.bgQueue.length, 1);
    toggle.click();
    assert.equal(h.calls.linked, 1, "read on the click");
    assert.equal(h.bgQueue.length, 0, "the background read is cancelled");
    assert.equal(toggle.textContent, "2 linked references");
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const list = card.querySelector(".pxd-refs__list");
    assert.ok(list.children.length >= 2, `rows: ${list.children.length}`);
    toggle.click();
    toggle.click();
    assert.equal(h.calls.linked, 1, "no second read");
  } finally {
    h.done();
  }
});

test("big board: bodies in view mount first, through a plain task; the margin follows on the idle callback", () => {
  const HEAVY = blk("heavyIn01", "{{[[roam/render]]: ((abcDEF123))}}", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0);
  const margin = Array.from({ length: 6 }, (_, i) => blk(`margin${String(i).padStart(3, "0")}`, `Margin ${i}`, { ":x": 1200 + i * 220, ":y": 0, ":w": 200, ":h": 100 }, 1 + i));
  const h = harness({ children: [HEAVY, ...margin, ...fillers(410)] });
  try {
    h.show({ x: -1000, y: -1000, w: 4000, h: 3000 }, { attachRect: { x: -100, y: -100, w: 500, h: 400 } });
    const soon = h.laterQueue.filter((row) => row.label === "content-soon");
    assert.equal(soon.length, 1, "an in-view body pumps in a plain task");
    assert.equal(soon[0].ms, 16);
    h.runLater((row) => row.label === "content-soon");
    const order = h.r.mountedUids();
    assert.equal(order[0], "heavyIn01", `the heavy in-view card mounts before light margin cards: ${order}`);
    // Only margin bodies left: back on the idle callback.
    let guard = 0;
    while (h.laterQueue.some((row) => row.label === "content-soon") && guard++ < 20) h.runLater((row) => row.label === "content-soon");
    if (h.r.mountedUids().length < 7) assert.ok(h.idleQueue.length + h.bgQueue.length >= 1, "the margin waits for idle");
    h.flush();
    h.flushBg();
    assert.equal(h.r.mountedUids().length, 7, "every wanted body mounts");
  } finally {
    h.done();
  }
});

test("small boards keep the idle callback for content, and no attachRect keeps distance order", () => {
  const HEAVY = blk("heavyIn01", "{{[[roam/render]]: ((abcDEF123))}}", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0);
  const h = harness({ children: [HEAVY, NOTE] });
  try {
    h.show({ x: -1000, y: -1000, w: 4000, h: 3000 }, { attachRect: { x: -100, y: -100, w: 500, h: 400 } });
    assert.equal(h.laterQueue.filter((row) => row.label === "content-soon").length, 0);
    assert.ok(h.idleQueue.length >= 1);
    h.flush();
    assert.equal(h.r.mountedUids().length, 2);
  } finally {
    h.done();
  }
});

test("R6 S5: after the in-view bodies, a big board's margin bodies take background slices; viewFirst off keeps idle", () => {
  const IN = blk("inView001", "In view", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0);
  const margin = Array.from({ length: 6 }, (_, i) => blk(`margin${String(i).padStart(3, "0")}`, `Margin ${i}`, { ":x": 1200 + i * 220, ":y": 0, ":w": 200, ":h": 100 }, 1 + i));
  for (const [settings, bg] of [[undefined, true], [{ viewFirst: false }, false]]) {
    withClock((clock) => {
      clock.step = 1;
      const h = harness({ children: [IN, ...margin, ...fillers(410)], ...(settings ? { settings } : {}) });
      try {
        h.show({ x: -1000, y: -1000, w: 4000, h: 3000 }, { attachRect: { x: -100, y: -100, w: 500, h: 400 } });
        let guard = 0;
        while (h.laterQueue.some((row) => row.label === "content-soon") && guard++ < 20) h.runLater((row) => row.label === "content-soon");
        assert.equal(h.r.mountedUids()[0], "inView001");
        assert.ok(h.r.mountedUids().length < 7, `margin left: ${h.r.mountedUids().length}`);
        if (bg) {
          assert.equal(h.idleQueue.length, 0, "no plain idle callback for the margin");
          assert.ok(h.bgQueue.some((row) => row.label === "content-margin"), "the margin waits for the background budget");
          h.flushBg();
        } else {
          assert.ok(h.idleQueue.length >= 1);
          h.flush();
        }
        assert.equal(h.r.mountedUids().length, 7, "every wanted body mounts");
      } finally {
        h.done();
      }
    });
  }
});
