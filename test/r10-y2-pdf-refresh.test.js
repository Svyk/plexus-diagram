// R10 Y2 item 1: while the PDF text index builds, an open library with typed text re-runs its search only when a
// document that just finished indexing holds the typed words, and a board view that follows a closed one takes over its
// finished words instead of reading the whole cache again.
import assert from "node:assert/strict";
import test from "node:test";

import { createPdfTextIndex } from "../src/host/pdf-text-index.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

function budgetOf() {
  const q = [];
  return {
    idle(fn) { q.push(fn); return () => {}; },
    flush() { const fn = q.shift(); if (fn) fn(); },
    pending: () => q.length,
  };
}

async function drain(budget, n = 16) {
  for (let i = 0; i < n; i += 1) {
    budget.flush();
    await tick();
  }
}

function memoryIdb() {
  const databases = new Map();
  let gets = 0;
  return {
    gets: () => gets,
    open(name) {
      const req = {};
      let db = databases.get(name);
      const fresh = !db;
      if (!db) {
        const stores = new Map();
        db = {
          objectStoreNames: { contains: (store) => stores.has(store) },
          createObjectStore(store) { stores.set(store, new Map()); },
          transaction(store) {
            const data = stores.get(store);
            return {
              objectStore() {
                return {
                  put(value, key) { data.set(key, structuredClone(value)); const out = {}; queueMicrotask(() => out.onsuccess?.()); return out; },
                  get(key) { gets += 1; const out = {}; queueMicrotask(() => { out.result = data.has(key) ? structuredClone(data.get(key)) : undefined; out.onsuccess?.(); }); return out; },
                  getAllKeys() { const out = {}; queueMicrotask(() => { out.result = [...data.keys()]; out.onsuccess?.(); }); return out; },
                };
              },
            };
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

const openPdf = async (url) => ({
  hash: url.endsWith("b.pdf") ? "hb" : "ha",
  pageCount: 1,
  readPage: async () => ({ n: 1, text: url.endsWith("b.pdf") ? "beta particle" : "alpha particle", lower: url.endsWith("b.pdf") ? "beta particle" : "alpha particle" }),
  close: async () => {},
});

test("Y2-1: docMatches says whether a finished document holds every typed word", async () => {
  const budget = budgetOf();
  const index = createPdfTextIndex({ budget, openPdf });
  index.enqueue([{ url: "https://x.test/a.pdf" }, { url: "https://x.test/b.pdf" }]);
  await drain(budget, 24);
  assert.equal(index.docMatches("ha", "alpha"), true);
  assert.equal(index.docMatches("ha", "alpha particle"), true);
  assert.equal(index.docMatches("ha", "beta"), false, "the other document's word");
  assert.equal(index.docMatches("hb", "beta"), true);
  assert.equal(index.docMatches("nope", "beta"), false, "an unknown document");
});

test("Y2-1: a board view after a closed one takes its finished words and does not read the cache again", async () => {
  const idb = memoryIdb();
  const budget = budgetOf();
  const first = createPdfTextIndex({ budget, openPdf, indexedDB: idb });
  first.enqueue([{ url: "https://x.test/a.pdf" }, { url: "https://x.test/b.pdf" }]);
  await drain(budget, 24);
  const loaded = first.whenLoaded();
  await drain(budget, 8);
  await loaded;
  first.stop();
  const before = idb.gets();
  const secondBudget = budgetOf();
  const second = createPdfTextIndex({ budget: secondBudget, openPdf: async () => { throw new Error("cached"); }, indexedDB: idb });
  const ready = second.whenLoaded();
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(idb.gets(), before, "no cache record is read again");
  assert.equal(secondBudget.pending(), 0, "no posting slice is queued to fold the words again");
  await drain(secondBudget, 8);
  await ready;
  assert.equal(second.search({ text: "alpha" }).length, 1);
  assert.equal(second.search({ text: "beta" }).length, 1);
});

async function panelSetup({ matches }) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const later = [];
  let clock = 1000;
  const timers = {
    now: () => clock,
    later: (fn, ms) => { const job = { fn, ms, off: false }; later.push(job); return () => { job.off = true; }; },
    frame: () => () => {},
  };
  const searches = [];
  const host = {
    librarySearch: (filter) => { searches.push(filter.text); return { rows: [{ kind: "page", string: "[[Alpha]]", text: "Alpha" }], queries: [] }; },
  };
  const asked = [];
  const on = {
    searchPdfText: () => [],
    pdfDocMatches: (hash, text) => { asked.push([hash, text]); return matches(hash, text); },
  };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  const runLater = async () => {
    for (let n = 0; n < 6; n += 1) {
      clock += 10000;
      const jobs = later.splice(0);
      for (const job of jobs) if (!job.off) job.fn();
      await tick();
    }
  };
  return { stub, root, panel, searches, asked, runLater, cleanup: restore };
}

test("Y2-1: a finished document that does not hold the typed words does not re-run the search", async (t) => {
  const f = await panelSetup({ matches: () => false });
  t.after(f.cleanup);
  f.panel.open("search");
  const input = f.root.querySelector(".pxd-panel__input");
  input.value = "alpha";
  f.stub.dispatch(input, "input");
  await f.runLater();
  const ran = f.searches.length;
  assert.ok(ran >= 1, "the typed search ran");
  f.panel.refreshSearch("pdf-text", { hash: "hz" });
  await f.runLater();
  assert.deepEqual(f.asked.at(-1), ["hz", "alpha"], "the panel asks whether the document holds the words");
  assert.equal(f.searches.length, ran, "no re-run for a document that does not match");
  f.panel.refreshSearch("pdf-text", { hash: "hz" });
  f.panel.refreshSearch("pdf-text", { hash: "hy" });
  await f.runLater();
  assert.equal(f.searches.length, ran);
});

test("Y2-1: a finished document that holds the typed words re-runs the search once", async (t) => {
  const f = await panelSetup({ matches: (hash) => hash === "ha" });
  t.after(f.cleanup);
  f.panel.open("search");
  const input = f.root.querySelector(".pxd-panel__input");
  input.value = "alpha";
  f.stub.dispatch(input, "input");
  await f.runLater();
  const ran = f.searches.length;
  f.panel.refreshSearch("pdf-text", { hash: "ha" });
  await f.runLater();
  assert.equal(f.searches.length, ran + 1);
});
