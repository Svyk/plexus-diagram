// W3-D (HEP-15): words inside pictures in the library search and in the Roam Depot build. The Depot
// build has no in-browser reading models, so the local parse helper's on-device OCR reads the
// picture; the bytes go to 127.0.0.1 only and the text stays in this device's picture index.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build as esbuild } from "esbuild";

import { bundleBuildOptions, depotForbiddenInputs } from "../build.mjs";
import { STORE_IMAGE_INDEX, IMAGE_DB } from "../src/host/diagram-db.js";
import { HELPER_OCR_CACHE_MS, HELPER_OCR_MAX_BYTES, createHelperImageOcr, sniffImageType } from "../src/host/helper-image-ocr.js";
import { OCR_MIN_W, createImageIndex } from "../src/host/image-index.js";
import { createHelperClient } from "../src/host/parse-helper-client.js";
import { searchImages } from "../src/model/image-search.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const rootPath = fileURLToPath(new URL("../", import.meta.url));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (extra = 8) => new Uint8Array([...PNG_HEAD, ...new Array(extra).fill(7)]);
const settings = { get: (k) => (k === "parse-helper-token" ? "tok" : undefined) };

// ---------------------------------------------------------------- client

test("ocrImageBytes posts the picture's bytes to the loopback helper with the bearer token", async () => {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url, init });
    return { status: 200, json: async () => ({ text: "cusum chart", engine: "vision", elapsedMs: 4 }) };
  };
  const client = createHelperClient({ fetch, settings, setSetting: () => {} });
  const bytes = png();
  assert.equal(await client.ocrImageBytes({ bytes, mimeType: "image/jpeg" }), "cusum chart");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "http://127.0.0.1:48765/v1/ocr-image");
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.targetAddressSpace, "loopback");
  assert.equal(sent[0].init.headers.Authorization, "Bearer tok");
  assert.equal(sent[0].init.headers["Content-Type"], "image/jpeg");
  assert.equal(sent[0].init.body, bytes);
  // An odd type goes as PNG, never as an arbitrary header value.
  await client.ocrImageBytes({ bytes, mimeType: "text/html\r\nX: 1" });
  assert.equal(sent[1].init.headers["Content-Type"], "image/png");
});

test("ocrImageBytes: offline, unpaired, no route or a helper error is null; a picture it cannot read is empty text", async () => {
  const status = (code) => createHelperClient({ fetch: async () => ({ status: code, json: async () => ({ error: "x" }) }), settings, setSetting: () => {} });
  assert.equal(await status(404).ocrImageBytes({ bytes: png() }), null);
  assert.equal(await status(401).ocrImageBytes({ bytes: png() }), null);
  assert.equal(await status(500).ocrImageBytes({ bytes: png() }), null);
  assert.equal(await status(415).ocrImageBytes({ bytes: png() }), "");
  assert.equal(await status(422).ocrImageBytes({ bytes: png() }), "");
  assert.equal(await status(413).ocrImageBytes({ bytes: png() }), "");
  const down = createHelperClient({ fetch: async () => { throw new TypeError("not running"); }, settings, setSetting: () => {} });
  assert.equal(await down.ocrImageBytes({ bytes: png() }), null);
  let called = 0;
  const unpaired = createHelperClient({ fetch: async () => { called += 1; return { status: 200, json: async () => ({ text: "x" }) }; }, settings: {}, setSetting: () => {} });
  assert.equal(await unpaired.ocrImageBytes({ bytes: png() }), null);
  assert.equal(called, 0);
  const ok = createHelperClient({ fetch: async () => { called += 1; return { status: 200, json: async () => ({ text: "x" }) }; }, settings, setSetting: () => {} });
  assert.equal(await ok.ocrImageBytes({ bytes: new Uint8Array(0) }), null);
  assert.equal(called, 0);
});

test("ocrImageBytes passes the AbortSignal and an aborted read is null", async () => {
  let seen = null;
  const fetch = async (_url, init) => {
    seen = init.signal;
    if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return { status: 200, json: async () => ({ text: "x" }) };
  };
  const client = createHelperClient({ fetch, settings, setSetting: () => {} });
  const ctl = new AbortController();
  assert.equal(await client.ocrImageBytes({ bytes: png(), signal: ctl.signal }), "x");
  assert.equal(seen, ctl.signal);
  ctl.abort();
  let calls = 0;
  const counting = createHelperClient({ fetch: async () => { calls += 1; return { status: 200 }; }, settings, setSetting: () => {} });
  assert.equal(await counting.ocrImageBytes({ bytes: png(), signal: ctl.signal }), null);
  assert.equal(calls, 0);
});

// ---------------------------------------------------------------- adapter

function fakeHelper({ health = { state: "ready", ocr: true }, text = "words" } = {}) {
  const log = { health: 0, reads: [] };
  return {
    log,
    health: async () => { log.health += 1; return typeof health === "function" ? health() : health; },
    ocrImageBytes: async (args) => { log.reads.push(args); return typeof text === "function" ? text(args) : text; },
  };
}

test("sniffImageType reads the type from the first bytes", () => {
  assert.equal(sniffImageType(png()), "image/png");
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImageType(new TextEncoder().encode("GIF89a")), "image/gif");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg xmlns")), "");
});

test("ready() asks the helper once a minute and needs scan reading", async () => {
  let at = 0;
  const helper = fakeHelper();
  const ocr = createHelperImageOcr({ helper, now: () => at });
  assert.equal(await ocr.ready(), true);
  assert.equal(await ocr.ready(), true);
  assert.equal(helper.log.health, 1);
  at += HELPER_OCR_CACHE_MS + 1;
  assert.equal(await ocr.ready(), true);
  assert.equal(helper.log.health, 2);

  const off = fakeHelper({ health: { state: "not-running" } });
  const offOcr = createHelperImageOcr({ helper: () => off, now: () => at });
  assert.equal(await offOcr.ready(), false);
  assert.equal(await offOcr.ready(), false);
  assert.equal(off.log.health, 1, "a dead helper is not asked again inside the minute");
  const noOcr = createHelperImageOcr({ helper: fakeHelper({ health: { state: "ready", ocr: false } }), now: () => at });
  assert.equal(await noOcr.ready(), false);
  const throwing = createHelperImageOcr({ helper: { health: async () => { throw new Error("x"); }, ocrImageBytes: async () => "" }, now: () => at });
  assert.equal(await throwing.ready(), false);
  assert.equal(await createHelperImageOcr({ helper: null }).ready(), false);
});

test("readImageBlob sends the picture's bytes with its sniffed type; a failed read turns the helper off for the minute", async () => {
  let at = 0;
  const helper = fakeHelper({ text: () => "Week 3 results" });
  const ocr = createHelperImageOcr({ helper, now: () => at });
  const bytes = png(20);
  assert.equal(await ocr.readImageBlob({ blob: new Blob([bytes]) }), "Week 3 results");
  assert.equal(helper.log.reads.length, 1);
  assert.equal(helper.log.reads[0].mimeType, "image/png");
  assert.deepEqual([...helper.log.reads[0].bytes], [...bytes]);
  // Plain ArrayBuffer (a decrypted .enc picture) works the same.
  assert.equal(await ocr.readImageBlob({ blob: bytes.buffer.slice(0) }), "Week 3 results");

  const failing = fakeHelper({ text: null });
  const failOcr = createHelperImageOcr({ helper: failing, now: () => at });
  assert.equal(await failOcr.ready(), true);
  assert.equal(await failOcr.readImageBlob({ blob: new Blob([png()]) }), null);
  assert.equal(await failOcr.ready(), false);
  assert.equal(failing.log.health, 1);
});

test("readImageBlob re-encodes types the helper does not take, and skips what cannot be drawn or is too big", async () => {
  const helper = fakeHelper({ text: "ok" });
  const reencoded = [];
  const ocr = createHelperImageOcr({
    helper,
    reencode: async (blob) => { reencoded.push(blob); return png(4); },
  });
  const svg = new Blob([new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")], { type: "image/svg+xml" });
  assert.equal(await ocr.readImageBlob({ blob: svg }), "ok");
  assert.equal(reencoded.length, 1);
  assert.equal(helper.log.reads[0].mimeType, "image/png");

  const none = createHelperImageOcr({ helper, reencode: async () => null });
  assert.equal(await none.readImageBlob({ blob: svg }), "");
  const huge = { arrayBuffer: async () => { const b = new Uint8Array(HELPER_OCR_MAX_BYTES + 1); b.set(PNG_HEAD); return b.buffer; } };
  assert.equal(await none.readImageBlob({ blob: huge }), "");
  assert.equal(helper.log.reads.length, 1);
  assert.equal(await ocr.readImageBlob({ blob: null }), "");
});

// ---------------------------------------------------------------- picture index (Depot: ocr null)

function makeDb() {
  const db = {
    version: 0,
    stores: new Map(),
    objectStoreNames: { contains: (name) => db.stores.has(name) },
    createObjectStore(name) { db.stores.set(name, new Map()); },
    transaction(name) {
      const map = db.stores.get(name);
      const ask = (fn) => {
        const request = {};
        queueMicrotask(() => { request.result = fn(); request.onsuccess?.(); });
        return request;
      };
      const store = {
        get: (key) => ask(() => map.get(key)),
        put: (value, key) => ask(() => { map.set(key, value); return key; }),
        delete: (key) => ask(() => { map.delete(key); }),
        getAllKeys: () => ask(() => [...map.keys()]),
        getAll: () => ask(() => [...map.values()]),
      };
      return { objectStore: () => store };
    },
    close() {},
  };
  return db;
}

function fakeIDB() {
  const dbs = new Map();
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

const solid = () => new Uint8ClampedArray(64 * 64 * 4).fill(200);
const settle = async (index) => {
  for (let i = 0; i < 300; i += 1) {
    await tick(2);
    if (!index.status().busy) return;
  }
  throw new Error("index never settled");
};

function depotRig({ readText = true, helperOcr, ocr = null, ocrCap, sizes = {}, idb = fakeIDB() } = {}) {
  const fetches = [];
  const index = createImageIndex({
    indexedDB: idb,
    online: () => true,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => { fetches.push(url); return { ok: true, blob: async () => ({ url }) }; },
    decode: async (blob) => ({ rgba: solid(), ...(sizes[blob?.url] || { w: 640, h: 480 }) }),
    decodeFull: async (blob) => ({ rgb: new Uint8Array(12), width: 2, height: 2, ...(sizes[blob?.url] || { w: 640, h: 480 }) }),
    thumbs: null,
    ocr,
    helperOcr,
    settings: { colors: () => true, readText: () => readText, proxyRead: () => false },
    ...(ocrCap ? { ocrCap } : {}),
  });
  const stored = (key) => idb.dbs.get(IMAGE_DB)?.stores.get(STORE_IMAGE_INDEX)?.get(key);
  return { index, fetches, stored };
}

function stubHelperOcr({ ready = true, text = (blob) => `words in ${blob?.url || "picture"}` } = {}) {
  const log = { ready: 0, reads: [] };
  return {
    log,
    ready: async () => { log.ready += 1; return typeof ready === "function" ? ready() : ready; },
    readImageBlob: async ({ blob }) => { log.reads.push(blob); return typeof text === "function" ? text(blob) : text; },
  };
}

test("Depot mode (no in-browser models): the helper reads picture text into the stored index", async () => {
  const helperOcr = stubHelperOcr();
  const r = depotRig({ helperOcr });
  await r.index.enqueue([{ key: "https://x.test/a.png", url: "https://x.test/a.png" }]);
  await settle(r.index);
  const rec = r.index.records.get("https://x.test/a.png");
  assert.equal(rec.text, "words in https://x.test/a.png");
  assert.ok(rec.palette);
  assert.equal(r.stored("https://x.test/a.png").text, "words in https://x.test/a.png");
  assert.equal(helperOcr.log.reads.length, 1);
  // Read once: a second pass reads nothing.
  await r.index.enqueue([{ key: "https://x.test/a.png", url: "https://x.test/a.png" }]);
  await settle(r.index);
  assert.equal(helperOcr.log.reads.length, 1);
});

test("Depot mode: an encrypted picture's text stays in memory and is never written to IndexedDB", async () => {
  const helperOcr = stubHelperOcr({ text: () => "secret lab result" });
  const r = depotRig({ helperOcr });
  const key = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic.png.enc?alt=media";
  const bytes = async () => new Blob([png()]);
  await r.index.enqueue([{ key, url: key, encrypted: true, bytes }]);
  await settle(r.index);
  assert.equal(r.index.records.get(key).text, "secret lab result");
  const stored = r.stored(key);
  assert.ok(stored, "the colour record is stored");
  assert.equal("text" in stored, false);
  assert.equal(JSON.stringify(stored).includes("secret"), false);
});

test("Depot mode: Read text in images off makes zero helper calls", async () => {
  const helperOcr = stubHelperOcr();
  const r = depotRig({ helperOcr, readText: false });
  await r.index.enqueue([{ key: "a", url: "a" }, { key: "b", url: "b" }]);
  await settle(r.index);
  assert.equal(helperOcr.log.reads.length, 0);
  assert.equal(helperOcr.log.ready, 0);
  assert.equal(r.index.records.get("a").text, undefined);
});

test("Depot mode: the session cap and the small-picture rule hold for helper reads", async () => {
  const helperOcr = stubHelperOcr({ text: () => "Revenue 2026" });
  const sizes = { tiny: { w: OCR_MIN_W - 1, h: 400 } };
  const keys = ["tiny", "p1", "p2", "p3", "p4"];
  const r = depotRig({ helperOcr, ocrCap: 2, sizes });
  await r.index.enqueue(keys.map((k) => ({ key: k, url: k })));
  await settle(r.index);
  assert.equal(helperOcr.log.reads.length, 2);
  assert.equal(r.index.records.get("tiny").text, "", "a small picture is marked read with no words");
  assert.equal(helperOcr.log.reads.includes(undefined), false);
  assert.equal(helperOcr.log.reads.some((b) => b?.url === "tiny"), false, "a small picture never goes to the helper");
  assert.equal(keys.filter((k) => r.index.records.get(k).text === "Revenue 2026").length, 2);
});

test("Depot mode: a helper that is not running reads nothing, leaves text unread, and tries again on the next pass", async () => {
  let up = false;
  const helperOcr = stubHelperOcr({ ready: () => up });
  const r = depotRig({ helperOcr });
  await r.index.enqueue([{ key: "a", url: "a" }, { key: "b", url: "b" }]);
  await settle(r.index);
  assert.equal(helperOcr.log.reads.length, 0);
  assert.equal(helperOcr.log.ready, 1, "the dead helper is asked once per pass, not once per picture");
  assert.equal(r.index.records.get("a").text, undefined);
  await tick(20);
  assert.equal(r.index.status().textPending, 0, "the queue is dropped, not left waiting");
  up = true;
  await r.index.enqueue([{ key: "a", url: "a" }, { key: "b", url: "b" }]);
  await settle(r.index);
  assert.equal(r.index.records.get("a").text, "words in a");
  assert.equal(r.index.records.get("b").text, "words in b");
});

test("Pages mode: the helper reads when the in-browser models are not on this device", async () => {
  const browserReads = [];
  const ocr = { readImageText: async () => { browserReads.push(1); return null; } };
  const helperOcr = stubHelperOcr({ text: () => "from helper" });
  const r = depotRig({ ocr, helperOcr });
  await r.index.enqueue([{ key: "a", url: "a" }, { key: "b", url: "b" }]);
  await settle(r.index);
  assert.equal(browserReads.length, 1, "cold models answer once, then the pass stays on the helper");
  assert.equal(r.index.records.get("a").text, "from helper");
  assert.equal(r.index.records.get("b").text, "from helper");

  const warm = depotRig({ ocr: { readImageText: async () => "from browser" }, helperOcr: stubHelperOcr() });
  await warm.index.enqueue([{ key: "a", url: "a" }]);
  await settle(warm.index);
  assert.equal(warm.index.records.get("a").text, "from browser");
});

// ---------------------------------------------------------------- search model

test("searchImages finds a picture by a word only in its text, with matchKind text and a snippet from that text", () => {
  const items = [
    { key: "k1", url: "https://x.test/IMG_2041.png", name: "IMG_2041", hay: "img_2041\nnotes" },
    { key: "k2", url: "https://x.test/other.png", name: "other", hay: "other\nnotes" },
  ];
  const records = new Map([
    ["k1", { palette: [{ hex: "#ffffff", lab: [100, 0, 0], weight: 1 }], text: "Swab plan for zone 1. Cronobacter results by week.", v: 2 }],
    ["k2", { palette: [{ hex: "#000000", lab: [0, 0, 0], weight: 1 }], text: "", v: 2 }],
  ]);
  const plain = searchImages(items, records, { text: "cronobacter" });
  assert.deepEqual(plain.map((r) => r.key), ["k1"]);
  assert.equal(plain[0].matchKind, "text");
  assert.match(plain[0].snippet, /Cronobacter results/);
  assert.equal(plain[0].snippet.includes("img_2041"), false);
  const prefixed = searchImages(items, records, { text: "text:cronobacter" });
  assert.deepEqual(prefixed.map((r) => r.key), ["k1"]);
  assert.equal(prefixed[0].matchKind, "text");
  assert.match(prefixed[0].snippet, /Cronobacter/);
  // A word in the name is a name match, not a text match.
  const byName = searchImages(items, records, { text: "notes" });
  assert.equal(byName.every((r) => r.matchKind === undefined), true);
});

// ---------------------------------------------------------------- library panel

function setupPanel({ types, on = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const realTimers = { later: (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); }, frame: (fn) => { const id = setTimeout(fn, 0); return () => clearTimeout(id); } };
  const panel = createPanel({ doc: stub.document, root, host: { librarySearch: () => ({ rows: [], queries: [] }) }, timers: realTimers, on: { loadTypes: () => types, ...on } });
  return { stub, restore, root, panel };
}

const runSearch = async (f, text) => {
  const input = f.root.querySelector(".pxd-panel__input");
  input.value = text;
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await tick(10);
};

for (const [label, types] of [["All", null], ["Pictures", ["image", "figure"]]]) {
  test(`library (${label}): a picture found by its words shows the matched text, and a background read refreshes the results`, async (t) => {
    const records = new Map([["k1", { palette: [], v: 2 }]]);
    const items = [{ key: "k1", uid: "u1", url: "https://x.test/IMG_2041.png", string: "![](https://x.test/IMG_2041.png)", name: "IMG_2041", hay: "img_2041" }];
    let calls = 0;
    const f = setupPanel({
      types,
      on: {
        searchImages: async (query) => {
          calls += 1;
          return { images: query.images ? searchImages(items, records, { text: query.text }) : [], figures: [] };
        },
        searchParts: async () => [],
      },
    });
    t.after(f.restore);
    f.panel.open("search");
    await runSearch(f, "cronobacter");
    assert.equal(f.root.querySelectorAll(".pxd-panel__row--image").length, 0, "no text read yet");
    const before = calls;

    // The picture's words land in the index; the board's onProgress calls refreshSearch("pictures").
    records.set("k1", { palette: [], v: 2, text: "Zone 1 Cronobacter swab results" });
    f.panel.refreshSearch("pictures");
    await tick(400);
    assert.ok(calls > before, "the open library searched again");
    const rows = f.root.querySelectorAll(".pxd-panel__row--image");
    assert.equal(rows.length, 1);
    const snip = rows[0].querySelector(".pxd-panel__row-snip");
    assert.ok(snip, "the matched text shows on the row");
    assert.match(snip.textContent, /Cronobacter swab/);
    assert.equal(snip.querySelector("mark").textContent.toLowerCase(), "cronobacter");
  });
}

test("library footer says when pictures are being read", (t) => {
  const f = setupPanel({ types: null, on: { searchImages: async () => ({ images: [], figures: [] }) } });
  t.after(f.restore);
  const note = f.root.querySelector(".pxd-panel__index-note");
  f.panel.setIndexing({ pending: 0, textPending: 3 });
  assert.equal(note.textContent, "Reading text in 3 pictures…");
  f.panel.setIndexing({ pending: 2, textPending: 1 });
  assert.equal(note.textContent, "Indexing 2 images… · Reading text in 1 picture…");
  f.panel.setIndexing({ pending: 0, textPending: 0 });
  assert.equal(note.style.display, "none");
});

test("board view: finished picture text refreshes the open library, and the index gets the helper reader", () => {
  const src = readFileSync(resolve(rootPath, "src/view/board-view.js"), "utf8");
  assert.match(src, /if \(allDone \|\| textDone\) \{\s*try \{ panel\?\.refreshSearch\?\.\("pictures"\); \}/);
  assert.match(src, /helperOcr: imageHelperOcr\(\),/);
  assert.match(src, /createHelperImageOcr\(\{ helper: \(\) => imageHelper\(\) \}\)/);
});

// ---------------------------------------------------------------- Depot build

async function bundleSmall(source, depot) {
  const entry = resolve(rootPath, `src/.w3d-probe-${process.pid}-${depot ? "d" : "p"}.mjs`);
  const dir = await mkdtemp(resolve(tmpdir(), "pxd-w3d-"));
  try {
    await writeFile(entry, source, "utf8");
    const options = bundleBuildOptions({ rootDirectory: rootPath, entryPoint: entry.slice(rootPath.length), depot, metafile: true });
    const out = await esbuild({ ...options, write: false });
    return { text: out.outputFiles[0].text, inputs: Object.keys(out.metafile?.inputs || {}) };
  } finally {
    await rm(entry, { force: true });
    await rm(dir, { recursive: true, force: true });
  }
}

test("Depot build: Read text in images is a setting row, and the helper reader carries no model code", async () => {
  const rows = await bundleSmall('import { createSettingsPanel } from "./settings.js";\nexport default createSettingsPanel().settings.map((r) => [r.id, r.name, r.description]);', true);
  const list = (await import(`data:text/javascript;base64,${Buffer.from(rows.text).toString("base64")}`)).default;
  const row = list.find(([id]) => id === "image-read-text");
  assert.ok(row, "Depot settings show Read text in images");
  assert.equal(row[1], "Read text in images");
  assert.match(row[2], /local parse helper/);
  assert.match(row[2], /never leaves the device/);
  assert.equal(list.some(([id]) => id === "image-vectors"), false);

  const helper = await bundleSmall('export { createHelperImageOcr } from "./host/helper-image-ocr.js";\nexport { createImageIndex } from "./host/image-index.js";', true);
  const banned = /src\/host\/(device-ocr|ocr-web|ocr-ort|clip-web|clip-ort|image-vectors)\.js|onnxruntime|src\/model\/ocr\/(?!lexicon|words-from-ctc)/;
  assert.deepEqual(helper.inputs.filter((p) => banned.test(p)), []);
});

test("Depot build: the full bundle still has no forbidden inputs", async () => {
  assert.deepEqual(await depotForbiddenInputs(rootPath), []);
});
