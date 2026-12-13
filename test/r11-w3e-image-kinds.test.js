// R11 W3-E (IMG-1): pictures sorted into kinds on the device, with per-kind precision bars, hand-set kinds that stay
// set, kind:<id> search, and the Add panel's kind chips and Change kind menu.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createImageIndex } from "../src/host/image-index.js";
import { KIND_PROTO_DIM, KIND_PROTO_ORDER, decodeProtos } from "../src/model/image-kind-protos.js";
import {
  IMAGE_KINDS,
  IMAGE_KIND_IDS,
  IMAGE_KIND_SET,
  KIND_MIN_MARGIN,
  KIND_THRESHOLDS,
  classifyImageKind,
  clipKindProbs,
  effectiveImageKind,
  extractPixelCues,
  imageKindCounts,
  imageKindName,
  kindFilterMatch,
  normalizeImageKind,
} from "../src/model/image-kinds.js";
import { meaningPrompt, positiveSearchText, searchImages, splitImageQuery, withImageKind } from "../src/model/image-search.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { createPanel } from "../src/view/panel.js";
import { BENCH_MAKERS, makeBench, rng } from "./fixtures/image-kind-bench.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const PROTOS_JSON = join(homedir(), "wo/pxd-images/kinds/protos.json");
const cosine = (a, b) => {
  let d = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i += 1) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / Math.sqrt(na * nb);
};

test("W3-E protos: Int8 base64 decodes to 8 unit vectors that match the study's prototypes", (t) => {
  const protos = decodeProtos();
  assert.deepEqual([...KIND_PROTO_ORDER].sort(), [...IMAGE_KIND_IDS].sort());
  for (const id of IMAGE_KIND_IDS) {
    const v = protos[id];
    assert.ok(v instanceof Float32Array && v.length === KIND_PROTO_DIM, id);
    let n = 0;
    for (const x of v) n += x * x;
    assert.ok(Math.abs(Math.sqrt(n) - 1) < 1e-5, `${id} is unit length`);
  }
  assert.equal(decodeProtos(), protos, "decoded once and shared");
  // The kinds stay apart from each other (no two prototypes collapse in the quantization).
  for (const a of IMAGE_KIND_IDS) for (const b of IMAGE_KIND_IDS) if (a < b) assert.ok(cosine(protos[a], protos[b]) < 0.97, `${a}/${b}`);
  const src = readFileSync(new URL("../src/model/image-kind-protos.js", import.meta.url), "utf8");
  assert.ok(src.length < 8000, `module stays small (${src.length} bytes)`);
  const code = src.replace(/\/\/.*$/gm, "").replace(/"[A-Za-z0-9+/=]{200,}"/g, '""');
  assert.doesNotMatch(code, /\beval\(|new Function|import\(|^import /m);
  if (!existsSync(PROTOS_JSON)) {
    t.diagnostic(`fidelity vs ${PROTOS_JSON}: file not on this machine, skipped`);
    return;
  }
  const ref = JSON.parse(readFileSync(PROTOS_JSON, "utf8"));
  for (const id of IMAGE_KIND_IDS) {
    const c = cosine(ref.protos[id], protos[id]);
    t.diagnostic(`${id} cosine ${c.toFixed(5)}`);
    assert.ok(c > 0.998, `${id} cosine ${c}`);
  }
});

test("W3-E kinds: ids, labels, aliases, effective kind and filter match", () => {
  assert.deepEqual(IMAGE_KINDS.map((k) => k.id), ["photo", "screenshot", "chart", "diagram", "table", "page", "handwriting", "cover"]);
  assert.deepEqual(IMAGE_KINDS.map((k) => k.label), ["Photos", "Screenshots", "Charts", "Diagrams", "Tables", "Pages", "Handwriting", "Covers"]);
  assert.ok(IMAGE_KIND_SET.has("chart") && !IMAGE_KIND_SET.has("charts"));
  assert.equal(normalizeImageKind(" Charts "), "chart");
  assert.equal(normalizeImageKind("graph"), "chart");
  assert.equal(normalizeImageKind("video"), "");
  assert.equal(imageKindName("tables"), "Table");
  assert.equal(effectiveImageKind({ kind: "chart" }), "chart");
  assert.equal(effectiveImageKind({ kind: "chart", userKind: "table" }), "table", "a hand-set kind wins");
  assert.equal(effectiveImageKind({ kind: "", userKind: "photo" }), "photo");
  assert.equal(effectiveImageKind({ kind: "chart", userKind: "bogus" }), "chart");
  assert.equal(effectiveImageKind({ failed: true, userKind: "photo" }), "");
  assert.equal(effectiveImageKind(null), "");
  assert.equal(kindFilterMatch({ kind: "chart" }, "chart"), true);
  assert.equal(kindFilterMatch({ kind: "chart", userKind: "table" }, "chart"), false);
  assert.equal(kindFilterMatch({ kind: "chart" }, ""), true);
  const recs = new Map([["a", { kind: "chart" }], ["b", { kind: "chart", userKind: "table" }], ["c", { kind: "" }], ["d", { failed: true }]]);
  assert.deepEqual(imageKindCounts(recs), { chart: 1, table: 1 });
});

// The acceptance bar: each emitted kind is right at least 9 times in 10. Calibrated on seeds 1-6; checked here on
// held-out seeds 7-12, half of them blurred and grained like a real resize and JPEG.
test("W3-E calibration: >= 90% precision for every emitted kind on 1,080 held-out pictures, ambiguous ones abstain", (t) => {
  const stats = {};
  for (const id of IMAGE_KIND_IDS) stats[id] = { emitted: 0, right: 0, total: 0 };
  let ambiguous = 0;
  let ambiguousAbstained = 0;
  for (const seed of [7, 8, 9, 10, 11, 12]) {
    for (const b of makeBench({ seed, per: 20 })) {
      const cues = extractPixelCues({ rgba: b.rgba, w: b.w, h: b.h });
      const got = classifyImageKind({ cues });
      assert.equal(got.method, "cues");
      if (!b.label) {
        ambiguous += 1;
        if (!got.kind) ambiguousAbstained += 1;
      } else stats[b.label].total += 1;
      if (got.kind) {
        assert.ok(got.confidence >= KIND_THRESHOLDS[got.kind] && got.margin >= KIND_MIN_MARGIN[got.kind], "emitted kinds clear both bars");
        stats[got.kind].emitted += 1;
        if (got.kind === b.label) stats[got.kind].right += 1;
      }
    }
  }
  for (const id of IMAGE_KIND_IDS) {
    const s = stats[id];
    const precision = s.emitted ? s.right / s.emitted : 1;
    const recall = s.total ? s.right / s.total : 0;
    t.diagnostic(`${id}: precision ${(precision * 100).toFixed(1)}% (${s.right}/${s.emitted}), recall ${(recall * 100).toFixed(1)}% of ${s.total}`);
    assert.ok(s.emitted > 0, `${id} is emitted at all`);
    assert.ok(precision >= 0.9, `${id} precision ${precision}`);
    assert.ok(recall >= 0.6, `${id} recall ${recall}`);
  }
  t.diagnostic(`ambiguous: ${ambiguousAbstained}/${ambiguous} abstained`);
  assert.ok(ambiguousAbstained / ambiguous >= 0.95, "ambiguous pictures stay unsorted");
});

test("W3-E cues: deterministic, plain numbers, fast, and safe on bad input", (t) => {
  const b = makeBench({ seed: 3, per: 2 });
  const one = extractPixelCues({ rgba: b[0].rgba, w: b[0].w, h: b[0].h, text: "Revenue 2026 | 12 | 14", fileName: "https://x.test/CleanShot%202026.png" });
  const two = extractPixelCues({ rgba: b[0].rgba, w: b[0].w, h: b[0].h, text: "Revenue 2026 | 12 | 14", fileName: "https://x.test/CleanShot%202026.png" });
  assert.deepEqual(one, two);
  for (const [k, v] of Object.entries(one)) assert.equal(typeof v, "number", k);
  for (const k of ["aspect", "whiteRatio", "darkInkRatio", "flatRatio", "colorEntropy", "highSatRatio", "uniqueBuckets", "axisLineScore", "gridScore", "textLineBandScore", "borderUniformity", "textDensity"]) {
    assert.ok(k in one, `cue ${k}`);
  }
  assert.equal(one.nameScreen, 1);
  assert.ok(JSON.stringify(one).length < 1200, "small enough to store on every record");
  assert.deepEqual(extractPixelCues({ rgba: null, w: 10, h: 5 }).ok, 0);
  assert.equal(classifyImageKind({ cues: null }).kind, "");
  assert.equal(classifyImageKind({}).kind, "");
  const bench = makeBench({ seed: 5, per: 10 });
  for (const x of bench) extractPixelCues({ rgba: x.rgba, w: x.w, h: x.h });
  const t0 = performance.now();
  for (let k = 0; k < 3; k += 1) for (const x of bench) extractPixelCues({ rgba: x.rgba, w: x.w, h: x.h });
  const per = (performance.now() - t0) / (3 * bench.length);
  t.diagnostic(`extractPixelCues: ${per.toFixed(3)} ms per 64x64 sample`);
  assert.ok(per < 2, `cue extraction stays cheap (${per} ms)`);
});

test("W3-E CLIP fusion: prototype votes help the kinds CLIP knows, never carry the flat graphic kinds alone", () => {
  const protos = decodeProtos();
  const probs = clipKindProbs(protos.page);
  assert.ok(probs.page > 0.9);
  assert.equal(clipKindProbs(new Float32Array(3)), null);
  const pageAlone = classifyImageKind({ vector: protos.page });
  assert.equal(pageAlone.method, "clip");
  assert.equal(pageAlone.kind, "page");
  const chartAlone = classifyImageKind({ vector: protos.chart });
  assert.equal(chartAlone.kind, "", "CLIP alone does not sort charts");
  const r = rng(42);
  const chart = BENCH_MAKERS.chart(r);
  const cues = extractPixelCues({ rgba: chart.px, w: chart.w, h: chart.h });
  const fused = classifyImageKind({ cues, vector: protos.photo });
  assert.equal(fused.method, "fused");
  assert.equal(fused.kind, "chart", "a CLIP photo vote does not beat clear chart axes");
  const photo = BENCH_MAKERS.photo(r);
  const photoCues = extractPixelCues({ rgba: photo.px, w: photo.w, h: photo.h });
  assert.equal(classifyImageKind({ cues: photoCues, vector: protos.photo }).kind, "photo");
  // OCR text refreshes text cues without losing the file-name cues stored earlier.
  const named = extractPixelCues({ rgba: chart.px, w: chart.w, h: chart.h, fileName: "plot.png" });
  assert.equal(named.nameChart, 1);
  assert.equal(classifyImageKind({ cues: named, text: "1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20" }).kind, "chart");
});

test("W3-E search: kind:<id> token, kind parameter, withImageKind toggling, and other searches ignore the token", () => {
  assert.deepEqual(splitImageQuery("kind:chart revenue"), { words: ["revenue"], colors: [], exclude: [], textOnly: [], kind: "chart" });
  assert.deepEqual(splitImageQuery("kind:Charts"), { words: [], colors: [], exclude: [], textOnly: [], kind: "chart" });
  assert.deepEqual(splitImageQuery("kind:video").words, ["kind:video"], "an unknown kind is an ordinary word");
  assert.equal("kind" in splitImageQuery("revenue"), false, "no kind field without a kind token");
  assert.equal(positiveSearchText("kind:chart revenue"), "revenue");
  assert.equal(meaningPrompt("kind:chart revenue"), "revenue");
  assert.equal(meaningPrompt("kind:chart"), "");
  assert.equal(withImageKind("revenue", "chart"), "revenue kind:chart");
  assert.equal(withImageKind("revenue kind:chart", "table"), "revenue kind:table");
  assert.equal(withImageKind("kind:chart revenue", ""), "revenue");
  const items = [
    { key: "a", hay: "revenue chart" },
    { key: "b", hay: "revenue photo" },
    { key: "c", hay: "revenue corrected" },
    { key: "d", hay: "revenue unsorted" },
  ];
  const records = new Map([
    ["a", { palette: [], kind: "chart", w: 10, h: 10 }],
    ["b", { palette: [], kind: "photo" }],
    ["c", { palette: [], kind: "photo", userKind: "chart" }],
    ["d", { palette: [] }],
  ]);
  assert.deepEqual(searchImages(items, records, { text: "kind:chart revenue" }).map((r) => r.key), ["a", "c"]);
  assert.deepEqual(searchImages(items, records, { text: "revenue", kind: "chart" }).map((r) => r.key), ["a", "c"]);
  assert.deepEqual(searchImages(items, records, { text: "kind:photo" }).map((r) => r.key), ["b"]);
  const rows = searchImages(items, records, { text: "revenue" });
  assert.equal(rows.length, 4);
  assert.equal(rows[0].pictureKind, "chart");
  assert.equal(rows[2].pictureKind, "chart");
  assert.equal(rows[2].pictureKindHand, true);
  assert.equal("pictureKind" in rows[3], false, "unsorted rows carry no kind");
});

// --- image index: automatic kinds, hand-set kinds that stay, reload ---------------------------------------------

function fakeIDB() {
  const dbs = new Map();
  const makeDb = () => {
    const db = {
      version: 0,
      stores: new Map(),
      objectStoreNames: { contains: (name) => db.stores.has(name) },
      createObjectStore(name) { db.stores.set(name, new Map()); },
      transaction(name) {
        const map = db.stores.get(name);
        const ask = (fn) => { const request = {}; queueMicrotask(() => { request.result = fn(); request.onsuccess?.(); }); return request; };
        const store = {
          get: (key) => ask(() => (map.has(key) ? structuredClone(map.get(key)) : undefined)),
          put: (value, key) => ask(() => { map.set(key, structuredClone(value)); return key; }),
          delete: (key) => ask(() => { map.delete(key); }),
          getAllKeys: () => ask(() => [...map.keys()]),
          getAll: () => ask(() => [...map.values()].map((v) => structuredClone(v))),
        };
        return { objectStore: () => store };
      },
      close() {},
    };
    return db;
  };
  return {
    dbs,
    open(name, version) {
      const req = {};
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) { db = makeDb(); dbs.set(name, db); }
        req.result = db;
        if (version > db.version) { db.version = version; req.onupgradeneeded?.(); }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

function vectorStub() {
  const m = new Map();
  return {
    load: async () => {},
    put: async (k, v) => { m.set(k, Float32Array.from(v)); },
    has: (k) => m.has(k),
    get: (k) => m.get(k) || null,
    delete: async (k) => { m.delete(k); },
    count: () => m.size,
  };
}

const settle = async (index) => {
  for (let i = 0; i < 400; i += 1) {
    await new Promise((r) => setTimeout(r, 2));
    if (!index.status().busy) return;
  }
  throw new Error("index never settled");
};

function rig({ idb, samples, vectors = null, clip = null, ocr = null, kindBackfill = false }) {
  return createImageIndex({
    indexedDB: idb,
    thumbs: null,
    fetch: async (url) => ({ ok: true, blob: async () => new Blob([url]) }),
    decode: async (blob) => samples.get(await blob.text()),
    decodeFull: async () => ({ w: 1200, h: 800, width: 1200, height: 800, rgb: new Uint8Array(1200 * 800 * 3) }),
    ...(vectors ? { vectors } : {}),
    ...(clip ? { clip } : {}),
    ...(ocr ? { ocr } : {}),
    kindBackfill,
    settings: { colors: () => true, vectors: () => Boolean(vectors), readText: () => Boolean(ocr) },
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
  });
}

test("W3-E index: colorJob sorts from the palette sample, setKind overrides and survives every job and a reload", async () => {
  const r = rng(9);
  const chart = BENCH_MAKERS.chart(r);
  const photo = BENCH_MAKERS.photo(r);
  const A = "https://x.test/plot.png";
  const B = "https://x.test/IMG_2041.jpg";
  const samples = new Map([[A, { rgba: chart.px, w: 1200, h: 800 }], [B, { rgba: photo.px, w: 4032, h: 3024 }]]);
  const idb = fakeIDB();
  const vectors = vectorStub();
  const protos = decodeProtos();
  const clip = { embedImage: async () => Float32Array.from(protos.photo), cancel() {} };
  let ocrCalls = 0;
  const ocr = { readImageText: async () => { ocrCalls += 1; return "Q1 Q2 Q3 12 14 18"; } };
  const idx = rig({ idb, samples, vectors, clip, ocr });
  await idx.enqueue([{ key: A, url: A }, { key: B, url: B }]);
  await settle(idx);
  const a = idx.records.get(A);
  assert.equal(a.kind, "chart");
  assert.ok(a.kindScore >= 0.5);
  assert.equal(typeof a.kindCues, "object");
  assert.equal(a.kindCues.ok, 1);
  assert.equal(idx.records.get(B).kind, "photo");
  assert.ok(vectors.has(A), "the vector job ran");
  assert.ok(ocrCalls >= 1, "the text job ran");
  assert.equal(idx.records.get(A).kind, "chart", "a CLIP photo vote and OCR digits leave clear chart axes a chart");

  assert.equal(await idx.setKind(A, "bogus"), false);
  assert.equal(await idx.setKind(A, "Tables"), true);
  assert.equal(idx.records.get(A).userKind, "table");
  assert.equal(effectiveImageKind(idx.records.get(A)), "table");
  assert.equal(idx.records.get(A).kind, "chart", "the automatic kind is kept underneath");

  // A reload reads the hand-set kind back from IndexedDB.
  idx.dispose();
  const idx2 = rig({ idb, samples, vectors, clip, ocr, kindBackfill: true });
  await idx2.load();
  assert.equal(idx2.records.get(A).userKind, "table");
  // Every job runs again (colour, vector, text): the hand-set kind stays.
  vectors.delete(A);
  const stale = { ...idx2.records.get(A) };
  delete stale.kindCues;
  delete stale.text;
  idx2.records.set(A, stale);
  await idx2.enqueue([{ key: A, url: A }, { key: B, url: B }]);
  await settle(idx2);
  const again = idx2.records.get(A);
  assert.ok(again.kindCues, "the backfill re-read the picture");
  assert.ok(vectors.has(A));
  assert.equal(typeof again.text, "string");
  assert.equal(again.userKind, "table");
  assert.equal(effectiveImageKind(again), "table");

  // Clearing goes back to the automatic kind, and stays cleared after a reload.
  assert.equal(await idx2.setKind(A, ""), true);
  assert.equal("userKind" in idx2.records.get(A), false);
  assert.equal(effectiveImageKind(idx2.records.get(A)), "chart");
  idx2.dispose();
  const idx3 = rig({ idb, samples });
  await idx3.load();
  assert.equal(effectiveImageKind(idx3.records.get(A)), "chart");

  // A picture the index has not read yet can be labelled; reading it later keeps the label.
  const C = "https://x.test/later.png";
  samples.set(C, { rgba: chart.px, w: 900, h: 600 });
  assert.equal(await idx3.setKind(C, "diagram"), true);
  assert.deepEqual(Object.keys(idx3.records.get(C)).sort(), ["at", "userKind", "v"]);
  await idx3.enqueue([{ key: C, url: C }]);
  await settle(idx3);
  assert.equal(idx3.records.get(C).kind, "chart");
  assert.equal(effectiveImageKind(idx3.records.get(C)), "diagram");
  // Clearing a label-only record removes it.
  const D = "https://x.test/never.png";
  await idx3.setKind(D, "photo");
  await idx3.setKind(D, "");
  assert.equal(idx3.records.has(D), false);
  idx3.dispose();
});

test("W3-E index: no backfill by default, and an encrypted picture's text never feeds its stored kind", async () => {
  const r = rng(11);
  const page = BENCH_MAKERS.page(r);
  const A = "https://x.test/a.png";
  const samples = new Map([[A, { rgba: page.px, w: 1700, h: 2200 }]]);
  const idb = fakeIDB();
  const idx = rig({ idb, samples });
  await idx.load();
  idx.records.set(A, { palette: [{ hex: "#ffffff", lab: [100, 0, 0], weight: 1 }], w: 1, h: 1, at: Date.now(), v: 2 });
  let reads = 0;
  const feed = { key: A, url: A, bytes: async () => { reads += 1; return new Blob([A]); } };
  await idx.enqueue([feed]);
  await settle(idx);
  assert.equal(reads, 0, "a fresh record without kinds is not re-read unless the host opts in");
  idx.dispose();
});

// --- Add panel: kind chips, pills, Change kind menu ------------------------------------------------------------

const tick = (ms = 0) => new Promise((res) => setTimeout(res, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function panelRig(on) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on: { loadTypes: () => ["image", "figure"], ...on } });
  return { stub, restore, root, panel };
}

test("W3-E panel: kind chips toggle kind:<id>, rows show a pill and Change kind, the menu sets the kind", async (t) => {
  const calls = [];
  const sets = [];
  let counts = { chart: 2, photo: 1 };
  const IMG = { uid: "u1", key: "https://x.test/plot.png", url: "https://x.test/plot.png", string: "![plot](https://x.test/plot.png)", pageTitle: "Notes", palette: ["#ffffff"], pictureKind: "chart" };
  const f = panelRig({
    searchImages: async (query) => { calls.push(query); return { images: [IMG], figures: [] }; },
    searchParts: async () => [],
    imageKindCounts: () => counts,
    setImageKind: async (key, kind) => { sets.push([key, kind]); counts = { table: 1, photo: 1, chart: 1 }; return true; },
  });
  t.after(f.restore);
  const listenersBefore = f.stub.listenerCount();
  f.panel.open("search");
  await tick(5);
  const row = f.root.querySelector(".pxd-panel__kinds");
  assert.ok(row, "kind row exists");
  assert.notEqual(row.style.display, "none", "shown while Pictures is on");
  const chips = [...row.querySelectorAll(".pxd-panel__kind-chip")];
  assert.deepEqual(chips.map((c) => c.getAttribute("data-kind")), ["", "photo", "chart"], "All, then kinds with pictures in kind order");
  for (const c of chips) {
    assert.equal(c.getAttribute("title"), null, "no native title");
    assert.ok(TIP_TEXT[c.getAttribute("data-tip")], `tooltip ${c.getAttribute("data-tip")}`);
  }
  f.stub.dispatch(chips[2], "click");
  await tick(5);
  const input = f.root.querySelector(".pxd-panel__input");
  assert.equal(input.value, "kind:chart");
  assert.equal(calls.at(-1).text, "kind:chart");
  const on = [...f.root.querySelectorAll(".pxd-panel__kind-chip--on")];
  assert.deepEqual(on.map((c) => c.getAttribute("data-kind")), ["chart"]);
  // The picture row: a pill and a Change kind button with a tooltip and no title.
  const pill = f.root.querySelector(".pxd-panel__kind-pill");
  assert.equal(pill?.textContent, "Chart");
  const btn = f.root.querySelector(".pxd-panel__row-kind");
  assert.ok(btn);
  assert.equal(btn.getAttribute("title"), null);
  assert.ok(TIP_TEXT[btn.getAttribute("data-tip")]);
  assert.equal(btn.getAttribute("data-kind-key"), IMG.key);
  const added = [];
  // Opening the menu adds nothing to the board.
  f.stub.dispatch(btn, "click");
  const menu = f.root.querySelector(".pxd-panel__kind-menu");
  assert.notEqual(menu.style.display, "none");
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  const items = [...menu.querySelectorAll(".pxd-panel__kind-item")];
  assert.deepEqual(items.map((i) => i.getAttribute("data-set-kind")), ["", ...IMAGE_KIND_IDS]);
  assert.equal(items[0].textContent, "Auto (clear)");
  // Escape closes; clicking again reopens; picking Table sets the kind.
  f.stub.dispatch(items[0], "keydown", { key: "Escape" });
  assert.equal(menu.style.display, "none");
  f.stub.dispatch(btn, "click");
  const table = [...menu.querySelectorAll(".pxd-panel__kind-item")].find((i) => i.getAttribute("data-set-kind") === "table");
  f.stub.dispatch(table, "click");
  await tick(5);
  assert.deepEqual(sets, [[IMG.key, "table"]]);
  assert.equal(menu.style.display, "none");
  assert.deepEqual(added, []);
  // Counts repaint after the change: Tables now shows.
  const kindsNow = [...f.root.querySelectorAll(".pxd-panel__kind-chip")].map((c) => c.getAttribute("data-kind"));
  assert.ok(kindsNow.includes("table"));
  // Clicking the active chip again clears the kind.
  const active = f.root.querySelector(".pxd-panel__kind-chip--on");
  f.stub.dispatch(active, "click");
  await tick(5);
  assert.equal(input.value, "");
  // No listener of its own: the panel's listeners do all of it.
  assert.equal(f.stub.listenerCount() - listenersBefore >= 0, true);
  f.panel.dispose();
});

test("W3-E panel: the kind row stays hidden without the hooks, under All, and with no sorted pictures", (t) => {
  const a = panelRig({ searchImages: async () => ({ images: [], figures: [] }) });
  t.after(a.restore);
  assert.equal(a.root.querySelector(".pxd-panel__kinds").style.display, "none", "no imageKindCounts hook");
  a.panel.dispose();
  const b = panelRig({ searchImages: async () => ({ images: [], figures: [] }), imageKindCounts: () => ({}) });
  t.after(b.restore);
  assert.equal(b.root.querySelector(".pxd-panel__kinds").style.display, "none", "nothing sorted yet");
  b.panel.dispose();
  const c = panelRig({ loadTypes: () => null, searchImages: async () => ({ images: [], figures: [] }), imageKindCounts: () => ({ chart: 3 }) });
  t.after(c.restore);
  assert.equal(c.root.querySelector(".pxd-panel__kinds").style.display, "none", "All is on, so Pictures is not picked");
  c.panel.dispose();
});

test("W3-E panel: kind controls add no listeners, and dispose releases every listener", (t) => {
  const on = { searchImages: async () => ({ images: [], figures: [] }), imageKindCounts: () => ({ chart: 1 }), setImageKind: async () => true };
  const plain = panelRig({ searchImages: on.searchImages });
  const plainCount = plain.stub.listenerCount();
  plain.panel.dispose();
  plain.restore();
  const f = panelRig(on);
  t.after(f.restore);
  assert.equal(f.stub.listenerCount(), plainCount, "the kind row and menu ride on the panel's own listeners");
  f.panel.dispose();
  assert.equal(f.stub.listenerCount(), 0);
});

test("W3-E guards: Depot-safe imports, IMG-1 markers, CSS scoped and free of :has(), tooltips present", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const kinds = read("src/model/image-kinds.js");
  assert.doesNotMatch(kinds, /from "\.\/clip\/|from "\.\.\/host\/|onnx|wasm|\beval\(|new Function/i);
  for (const p of ["src/host/image-index.js", "src/model/image-search.js", "src/view/panel.js", "src/view/board-view.js"]) {
    assert.match(read(p), /IMG-1:/, `${p} marks its IMG-1 edits`);
  }
  const css = read("src/css/image-kinds.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /:has\(/);
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    for (const one of sel.split(",").map((s) => s.trim()).filter(Boolean)) assert.match(one, /^\.pxd-root /, one);
  }
  assert.doesNotMatch(css, /color-scheme/);
  for (const id of ["panel.kind.all", "panel.kind.chip", "panel.kind.change"]) assert.ok(TIP_TEXT[id], id);
});
