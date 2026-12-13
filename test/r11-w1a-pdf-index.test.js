// R11 W1-A 8: two live board views (main and sidebar) on one PDF text database. A PDF one view reads and stores is
// searchable in the other at once, and a view that opens after one stopped does not miss PDFs the live one stored.
import assert from "node:assert/strict";
import test from "node:test";
import { createPdfTextIndex } from "../src/host/pdf-text-index.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

function budgetOf() {
  const q = [];
  return {
    idle(fn) { q.push(fn); return () => {}; },
    flush() { const fn = q.shift(); if (fn) fn(); },
    pending: () => q.length,
  };
}

async function drain(...budgets) {
  for (let i = 0; i < 40; i += 1) {
    for (const b of budgets) b.flush();
    await tick();
  }
}

// One PDF per url: the hash and the words come from the url.
function pdfs(words) {
  const opens = [];
  return {
    opens,
    async open(url) {
      opens.push(url);
      const text = words[url];
      return {
        hash: `h-${url}`,
        pageCount: 1,
        async readPage(n) { return { n, text, lower: text.toLowerCase() }; },
      };
    },
  };
}

function memoryIdb() {
  const databases = new Map();
  return {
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
                const done = (result) => { const out = {}; queueMicrotask(() => { out.result = result(); out.onsuccess?.(); }); return out; };
                return {
                  put(value, key) { data.set(key, structuredClone(value)); return done(() => undefined); },
                  get(key) { return done(() => (data.has(key) ? structuredClone(data.get(key)) : undefined)); },
                  getAllKeys() { return done(() => [...data.keys()]); },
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

const WORDS = { "https://x.test/a.pdf": "aardvark anatomy", "https://x.test/b.pdf": "bumblebee biology" };

test("W1-A 8: a PDF the main view stores is searchable in the live sidebar view without a reload", async () => {
  const idb = memoryIdb();
  const ba = budgetOf();
  const bb = budgetOf();
  const pa = pdfs(WORDS);
  const pb = pdfs(WORDS);
  const ready = [];
  const main = createPdfTextIndex({ budget: ba, openPdf: pa.open, indexedDB: idb });
  const side = createPdfTextIndex({ budget: bb, openPdf: pb.open, indexedDB: idb, onReady: (hash) => ready.push(hash) });
  await drain(ba, bb);
  await main.whenLoaded();
  await side.whenLoaded();
  main.enqueue([{ url: "https://x.test/a.pdf", title: "A" }]);
  await drain(ba, bb);
  assert.equal(main.search({ text: "aardvark" })[0]?.hash, "h-https://x.test/a.pdf");
  assert.equal(side.search({ text: "aardvark" })[0]?.hash, "h-https://x.test/a.pdf", "the sidebar view has it too");
  assert.ok(ready.includes("h-https://x.test/a.pdf"), "and tells its listeners");
  side.enqueue([{ url: "https://x.test/a.pdf" }]);
  await drain(ba, bb);
  assert.equal(pb.opens.length, 0, "the sidebar view does not read it again");
  main.stop();
  side.stop();
});

test("W1-A 8: a view that opens after one stopped finds the PDF the other live view stored meanwhile", async () => {
  const idb = memoryIdb();
  const ba = budgetOf();
  const bb = budgetOf();
  const main = createPdfTextIndex({ budget: ba, openPdf: pdfs(WORDS).open, indexedDB: idb });
  const side = createPdfTextIndex({ budget: bb, openPdf: pdfs(WORDS).open, indexedDB: idb });
  await drain(ba, bb);
  await main.whenLoaded();
  await side.whenLoaded();
  main.stop(); // leaves its index for the next view
  side.enqueue([{ url: "https://x.test/b.pdf", title: "B" }]);
  await drain(bb);
  assert.equal(side.search({ text: "bumblebee" })[0]?.hash, "h-https://x.test/b.pdf");
  const bc = budgetOf();
  const next = createPdfTextIndex({ budget: bc, openPdf: pdfs(WORDS).open, indexedDB: idb });
  await next.whenLoaded();
  await drain(bc);
  assert.equal(next.search({ text: "bumblebee" })[0]?.hash, "h-https://x.test/b.pdf", "the hand-over copy is not stale");
  next.stop();
  side.stop();
});

test("W1-A 8: a view stopped while a document's words were still being posted hands the document on", async () => {
  const idb = memoryIdb();
  const ba = budgetOf();
  const main = createPdfTextIndex({ budget: ba, openPdf: pdfs(WORDS).open, indexedDB: idb });
  await drain(ba);
  await main.whenLoaded();
  main.noteParsed([{ sha256: "mem", url: "https://x.test/m.pdf", pdfUid: "p", docTitle: "M", page: 2, kind: "paragraph", text: Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ") + " zebra" }]);
  main.stop();
  const bc = budgetOf();
  const next = createPdfTextIndex({ budget: bc, openPdf: pdfs(WORDS).open, indexedDB: idb });
  await next.whenLoaded();
  await drain(bc);
  assert.equal(next.search({ text: "zebra" })[0]?.page, 2, "the unfinished document is searchable in the next view");
  next.stop();
});
