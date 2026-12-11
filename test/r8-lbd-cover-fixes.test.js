// R8 LB-d: fixes from the review round for the library's PDF covers. A real board view on the DOM stub.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { COVER_LS_KEY } from "../src/host/cover-store.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { LIB_COVER_SRC_MAX, createCoverSrcCache } from "../src/view/library-covers.js";
import { WARM_POLL_MS, WARM_TIMEOUT_MS } from "../src/view/pdf-warm.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const BOARD = "board0001";
const PDF_URL = "https://example.com/notes.pdf";
const PDF = `{{[[pdf]]: ${PDF_URL}}}`;
const ROAM_FILES = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2F";
const LIB_URL = `${ROAM_FILES}Svy%2FlibAbc123.pdf?alt=media&token=t1`;
const OTHER_URL = "https://example.org/x.pdf";
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function card(uid, string, order) {
  return {
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":block/props": { ":plexus": { ":x": 40, ":y": 40, ":w": 240, ":h": 320 } },
    ":block/children": [],
  };
}

function fakeSession(board) {
  const handlers = new Map();
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
    setLinkMode() {},
    setBoard(next) { session.board = next; session.rects = worldRects(next); },
  };
  for (const name of ["commitMove", "commitRects", "createCard", "addRefCards", "setString"]) {
    session[name] = () => Promise.resolve(`${name}-uid`);
  }
  return session;
}

function installFileReader() {
  const prev = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      Promise.resolve(blob?.arrayBuffer?.()).then((buf) => {
        if (!buf) { this.onerror?.(); return; }
        this.result = `data:image/jpeg;base64,${Buffer.from(buf).toString("base64")}`;
        this.onload?.();
      }).catch(() => { this.onerror?.(); });
    }
  };
  return () => {
    if (prev) globalThis.FileReader = prev;
    else delete globalThis.FileReader;
  };
}

function seedCover(storage, url) {
  storage.setItem(COVER_LS_KEY, JSON.stringify({
    order: [url],
    items: { [url]: { url, hash: "", first: `data:image/jpeg;base64,${Buffer.from("seed").toString("base64")}`, last: null, lastPage: 1, pageCount: 3, w: 120, h: 160, ts: 1 } },
  }));
}

function mount({ settings = { "pdf-cover-warm": true }, renderBlock, seed = "" } = {}) {
  const restoreReader = installFileReader();
  const stub = createDomStub();
  const restoreDom = stub.install();
  const restore = () => { restoreDom(); restoreReader(); };
  if (seed) seedCover(stub.localStorage, seed);
  stub.localStorage.setItem(`plexus-diagram:vp:Svy:${BOARD}`, JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard({
    ":block/uid": BOARD,
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [card("pdfcard01", PDF, 0)],
  });
  const rendered = [];
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock: renderBlock || ((el, uid) => { rendered.push(uid); }),
    renderPage() {},
    unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [],
    blockString: (uid) => (uid === "pdfcard01" ? PDF : uid === "libpdf001" ? `{{[[pdf]]: ${LIB_URL}}}` : uid === "libpdf002" ? `{{[[pdf]]: ${OTHER_URL}}}` : null),
    pageUid: () => "pgBeta001",
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
    related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
    blockPageUid: () => "",
    pdfPageUrl: () => "",
    pdfCover: () => ({ title: "Library", pageUid: "" }),
  };
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session: fakeSession(board), mountEl, settings: { get: (key) => settings[key] }, version: "3.1.0", autofocus: true });
  return { stub, view, rendered, restore };
}

const warmTimers = (stub) => [...stub.timers].filter((t) => t.ms === WARM_TIMEOUT_MS || t.ms === WARM_POLL_MS).length;

// Start one library cover job and wait until its hidden holder is mounted.
async function startJob(f) {
  const source = f.view.libraryCoverSource();
  const made = source.make(LIB_URL, "((libpdf001))");
  for (let i = 0; i < 40 && !f.view.root.querySelector(".pxd-pdf-warm"); i += 1) {
    f.stub.flushTimers();
    await tick(0);
  }
  const holder = f.view.root.querySelector(".pxd-pdf-warm");
  assert.ok(holder, "the library job mounted its hidden holder");
  assert.ok(f.rendered.includes("libpdf001"));
  return { made, holder };
}

test("LB-d1: a board dispose during a library cover job tears the holder down and leaves no warm timer", async () => {
  const f = mount();
  try {
    const { made } = await startJob(f);
    assert.ok(warmTimers(f.stub) > 0, "the job armed its timers");
    f.view.dispose();
    assert.equal(Boolean(f.view.root.querySelector(".pxd-pdf-warm")), false, "the hidden holder is gone");
    assert.equal(warmTimers(f.stub), 0, "no warm timer is left");
    const answer = await made;
    assert.equal(answer?.busy, true, "a cancelled job reads as busy, not failed");
  } finally {
    f.restore();
  }
});

test("LB-d1: a gesture start cancels a running library cover job; the cell tries again later", async () => {
  const f = mount();
  try {
    const { made } = await startJob(f);
    f.stub.dispatch(f.view.root, "wheel", { deltaY: 40, ctrlKey: true });
    assert.equal(Boolean(f.view.root.querySelector(".pxd-pdf-warm")), false, "the gesture took the holder down");
    assert.equal(warmTimers(f.stub), 0);
    const answer = await made;
    assert.equal(answer?.busy, true);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("LB-d2: with background covers off the library makes no cover; a cached cover still paints", async () => {
  const f = mount({ settings: {}, seed: LIB_URL });
  try {
    const source = f.view.libraryCoverSource();
    assert.equal(source.busy(), true, "the setting off reads as busy");
    const answer = await source.make(LIB_URL, "((libpdf001))");
    assert.equal(answer?.busy, true, "a make that slips through still makes nothing");
    f.stub.flushTimers();
    await tick(0);
    assert.equal(Boolean(f.view.root.querySelector(".pxd-pdf-warm")), false, "no hidden reader");
    assert.equal(f.rendered.includes("libpdf001"), false);
    const src = await source.peek(LIB_URL);
    assert.match(String(src), /^data:image\/jpeg;base64,/, "the cached cover still paints");
  } finally {
    f.view.dispose();
    f.restore();
  }
  const on = mount();
  try {
    assert.equal(on.view.libraryCoverSource().busy(), false, "with the setting on an idle board is free");
  } finally {
    on.view.dispose();
    on.restore();
  }
});

test("LB-d3: only a file in Roam's own storage for this graph gets a cover made; any other URL sends nothing", async () => {
  const f = mount({ seed: OTHER_URL });
  try {
    const source = f.view.libraryCoverSource();
    assert.equal(source.allow(LIB_URL), true, "this graph's Roam upload");
    assert.equal(source.allow(OTHER_URL), false, "a web PDF");
    assert.equal(source.allow(`${ROAM_FILES}Other%2Fx.pdf?alt=media`), false, "another graph's upload");
    assert.equal(source.allow(`${ROAM_FILES}Svy2%2Fx.pdf?alt=media`), false, "a graph whose name only starts the same");
    assert.equal(source.allow("http://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2FSvy%2Fx.pdf"), false, "not https");
    assert.equal(source.allow("https://firebasestorage.googleapis.com/v0/b/another-bucket/o/imgs%2Fapp%2FSvy%2Fx.pdf"), false, "another bucket");
    assert.equal(source.allow(`${ROAM_FILES}Svy%2FlibAbc123.pdf.enc?alt=media`), true, "an encrypted graph's upload");
    const answer = await source.make(OTHER_URL, "((libpdf002))");
    assert.equal(answer, null, "no cover for a web PDF");
    f.stub.flushTimers();
    await tick(0);
    assert.equal(Boolean(f.view.root.querySelector(".pxd-pdf-warm")), false, "no hidden reader, so no request");
    assert.equal(f.rendered.includes("libpdf002"), false);
    const src = await source.peek(OTHER_URL);
    assert.match(String(src), /^data:image\/jpeg;base64,/, "a cached cover still paints whatever the URL");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("LB-d4: a Roam reader in view is busy before a job starts when only the hidden reader could draw the cover", async () => {
  const f = mount();
  try {
    const source = f.view.libraryCoverSource();
    const reader = f.stub.document.createElement("div");
    reader.className = "rm-pdf-container";
    f.stub.document.body.append(reader);
    const made = source.make(LIB_URL, "((libpdf001))");
    assert.equal(f.view.pdfProbe().covers.lib?.pending || 0, 0, "no job was started");
    assert.equal((await made)?.busy, true);
    f.stub.flushTimers();
    await tick(0);
    assert.equal(Boolean(f.view.root.querySelector(".pxd-pdf-warm")), false);
    reader.remove();
    await startJob(f);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("LB-d4: the library warm's spent cap ends as a failure, not a busy retry", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /if \(warm\.full\?\.\(\)\) return null;/);
});

test("LB-d6: the session's library cover sources keep at most LIB_COVER_SRC_MAX and drop the oldest", () => {
  assert.ok(LIB_COVER_SRC_MAX >= 80 && LIB_COVER_SRC_MAX <= 120, "about 100");
  const cache = createCoverSrcCache();
  for (let i = 0; i < LIB_COVER_SRC_MAX; i += 1) cache.set(`u${i}`, `src${i}`);
  assert.equal(cache.get("u0"), "src0", "a read keeps it recent");
  cache.set("new", "srcNew");
  assert.equal(cache.size, LIB_COVER_SRC_MAX);
  assert.equal(cache.has("u1"), false, "the oldest unread one went");
  assert.equal(cache.has("u0"), true);
  assert.equal(cache.get("new"), "srcNew");
  cache.clear();
  assert.equal(cache.size, 0);
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /const libCoverSrc = createCoverSrcCache\(\);/, "the board's library covers use it");
});
