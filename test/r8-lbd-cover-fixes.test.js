// R8 LB-d: fixes from the review round for the library's PDF covers. A real board view on the DOM stub.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { WARM_POLL_MS, WARM_TIMEOUT_MS } from "../src/view/pdf-warm.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const BOARD = "board0001";
const PDF_URL = "https://example.com/notes.pdf";
const PDF = `{{[[pdf]]: ${PDF_URL}}}`;
const LIB_URL = "https://example.com/library.pdf";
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

function mount({ settings = { "pdf-cover-warm": true }, renderBlock } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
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
    blockString: (uid) => (uid === "pdfcard01" ? PDF : uid === "libpdf001" ? `{{[[pdf]]: ${LIB_URL}}}` : null),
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
