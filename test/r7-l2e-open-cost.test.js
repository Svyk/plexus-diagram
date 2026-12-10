// R7 L2-e: opening the panel again does not redo the PDF text fold, and the fold's finish is sliced.
// Counts work, not wall time. Made-up rows only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPdfTextIndex } from "../src/host/pdf-text-index.js";

function budgetOf() {
  const q = [];
  return {
    idle(fn) { q.push(fn); return () => {}; },
    flush() { const fn = q.shift(); if (fn) fn(); },
    pending: () => q.length,
  };
}
const drain = (budget, n = 200) => { for (let i = 0; i < n && budget.pending(); i += 1) budget.flush(); };
const tick = () => new Promise((r) => setTimeout(r, 0));

// A small in-memory IndexedDB: one database, one store, async like the real one.
function memoryIdb() {
  const databases = new Map();
  return {
    open(name) {
      const req = {};
      let db = databases.get(name);
      const fresh = !db;
      if (!db) {
        const stores = new Map();
        const later = (out, fn) => { queueMicrotask(() => { fn(out); out.onsuccess?.(); }); return out; };
        db = {
          objectStoreNames: { contains: (store) => stores.has(store) },
          createObjectStore(store) { stores.set(store, new Map()); },
          transaction(store) {
            const data = stores.get(store);
            return { objectStore: () => ({
              put: (value, key) => later({}, () => data.set(key, structuredClone(value))),
              get: (key) => later({}, (out) => { out.result = data.has(key) ? structuredClone(data.get(key)) : undefined; }),
              getAllKeys: () => later({}, (out) => { out.result = [...data.keys()]; }),
            }) };
          },
          close() {},
        };
        databases.set(name, db);
      }
      queueMicrotask(() => { req.result = db; if (fresh) req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
}

// Rows whose text is read through a getter, so the test can count how often the fold touches them.
function countedRows(docs, pagesPerDoc = 2) {
  const reads = { n: 0 };
  const rows = [];
  for (let d = 0; d < docs; d += 1) {
    for (let p = 1; p <= pagesPerDoc; p += 1) {
      const text = `doc${d} page${p} soil moisture reading ${d * 10 + p}`;
      rows.push({ sha256: `h${d}`, url: `https://x.test/${d}.pdf`, pdfUid: `u${d}`, docTitle: `Doc ${d}`, page: p, kind: "paragraph", get text() { reads.n += 1; return text; } });
    }
  }
  return { rows, reads };
}

test("L2-e open: closing and opening the panel again does not fold the same parsed rows again", () => {
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, now: () => 0 });
  const { rows, reads } = countedRows(6);
  index.noteParsed(rows);
  drain(budget);
  assert.equal(index.counts().docs, 6);
  const firstReads = reads.n;
  index.stop();
  const again = index.noteParsed(rows);
  drain(budget);
  assert.equal(again, 0, "the same rows are already folded");
  assert.equal(reads.n - firstReads <= Math.ceil(rows.length / 17), true, `only the stamp's sample is read again (${reads.n - firstReads})`);
  assert.equal(index.search({ text: "moisture" }).length > 0, true, "search still finds them");
});

test("L2-e open: a stop that drops unbuilt postings still folds the rows again on the next open", () => {
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, now: () => 0 });
  const { rows } = countedRows(6);
  index.noteParsed(rows);
  index.stop();
  assert.equal(index.noteParsed(rows), 1, "the fold starts over");
  drain(budget);
  assert.equal(index.counts().docs, 6);
  assert.equal(index.search({ text: "moisture" }).length > 0, true);
});

test("L2-e open: the fold's finish takes a few documents per slice, not all of them in one task", () => {
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, now: () => 0 });
  const { rows } = countedRows(20, 1);
  index.noteParsed(rows);
  const first = index.counts().docs;
  assert.equal(first > 0 && first < 20, true, `first slice remembered ${first} of 20`);
  drain(budget);
  assert.equal(index.counts().docs, 20);
  assert.equal(index.search({ text: "doc19" }).length, 1);
});

test("L2-e open: a document already known is not normalised again when its rows are folded again", () => {
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, now: () => 0 });
  const { rows } = countedRows(3);
  index.noteParsed(rows);
  drain(budget);
  const pages = index.docs.map((d) => d.pages.length).join(",");
  // New rows for one doc force a fold; the two unchanged docs keep their page objects.
  const kept = index.docs.find((d) => d.hash === "h1").pages[0];
  const lower = String.prototype.toLowerCase;
  let lowered = 0;
  String.prototype.toLowerCase = function counted() { lowered += 1; return lower.call(this); };
  try {
    index.noteParsed([...rows, { sha256: "h0", url: "https://x.test/0.pdf", pdfUid: "u0", docTitle: "Doc 0", page: 9, kind: "paragraph", text: "late page" }]);
    drain(budget);
  } finally {
    String.prototype.toLowerCase = lower;
  }
  assert.equal(lowered, 1, `only the new page is lower-cased (${lowered})`);
  assert.equal(index.docs.find((d) => d.hash === "h1").pages[0] === kept, true, "the known page object is kept");
  assert.equal(index.docs.find((d) => d.hash === "h0").pages.length, 3, `pages were ${pages}`);
  assert.equal(index.search({ text: "late" }).length, 1);
});

test("L2-e open: cached documents loaded from the database are remembered a few per slice, not in one task", async () => {
  const idb = memoryIdb();
  const seedBudget = budgetOf();
  const openPdf = async (url) => {
    const i = Number(/(\d+)\.pdf$/.exec(url)[1]);
    return { hash: `h${i}`, pageCount: 1, readPage: async () => ({ n: 1, text: `word${i} soil`, lower: `word${i} soil` }), close: async () => {} };
  };
  const seed = createPdfTextIndex({ budget: seedBudget, openPdf, indexedDB: idb });
  seed.enqueue(Array.from({ length: 10 }, (_, i) => ({ url: `https://x.test/${i}.pdf` })));
  for (let i = 0; i < 200 && seed.counts().docs < 10; i += 1) { seedBudget.flush(); await tick(); }
  assert.equal(seed.counts().docs, 10, "seeded");
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, openPdf: async () => { throw new Error("cached"); }, indexedDB: idb });
  const ready = index.whenLoaded();
  for (let i = 0; i < 50 && budget.pending() === 0; i += 1) await tick();
  assert.equal(index.counts().docs, 0, "nothing is remembered outside a slice");
  budget.flush();
  const first = index.counts().docs;
  assert.equal(first > 0 && first <= 4, true, `one slice remembers a few (${first})`);
  for (let i = 0; i < 200 && budget.pending(); i += 1) { budget.flush(); await tick(); }
  await ready;
  assert.equal(index.counts().docs, 10);
  assert.equal(index.search({ text: "word9" }).length, 1);
});

test("L2-e open: opening the panel again within a minute does not read the graph's PDF list again", async () => {
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const { buildBoard, worldRects } = await import("../src/model/board.js");
  const { mountBoardView } = await import("../src/view/board-view.js");
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let lists = 0;
  const list = host.listPdfBlocks.bind(host);
  host.listPdfBlocks = (...args) => { lists += 1; return list(...args); };
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Empty}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
  const session = { uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), on() { return () => {}; }, release() {} };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined } });
  const settle = async () => { for (let i = 0; i < 6; i += 1) { stub.flushFrames(); await new Promise((r) => setTimeout(r, 5)); } };
  try {
    stub.flushFrames();
    const add = () => view.root.querySelector(".pxd-toolbar__add");
    add().click();
    await settle();
    assert.equal(lists, 1, "the first open reads the list after paint");
    view.root.querySelector(".pxd-panel__close").click();
    await settle();
    add().click();
    await settle();
    assert.equal(lists, 1, `read ${lists} times`);
  } finally { view.dispose(); restore(); }
});
