import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  acquireSharedClipEngine,
  cancelSharedClipEngine,
  createClipWeb,
  disposeSharedClipEngine,
  sharedClipEngine,
} from "../src/host/clip-web.js";
import { CLIP_MODEL_INFO } from "../src/model/clip/manifest.js";
import { CLIP_DIM } from "../src/model/clip/rank.js";
import { CLIP_WORKER } from "../src/model/clip/worker-asset.js";

const BASE = "https://pages.test/plexus/";
const ORT = "https://cdn.test/ort/";
const HF = "https://hf.test/mobileclip/";

function spec(file, text, url = null) {
  const buf = Buffer.from(text);
  const out = { file, sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.length, text };
  if (url) out.url = url;
  return out;
}

const TINY_TOKENIZER = JSON.stringify({
  added_tokens: [
    { id: 10, content: "<|startoftext|>", normalized: true, special: true },
    { id: 11, content: "<|endoftext|>", normalized: false, special: true },
  ],
  post_processor: { cls: ["<|startoftext|>", 10], sep: ["<|endoftext|>", 11] },
  model: {
    unk_token: "<|endoftext|>",
    end_of_word_suffix: "</w>",
    vocab: { "!": 0, "cat</w>": 1, "<|startoftext|>": 10, "<|endoftext|>": 11 },
    merges: [],
  },
});

const ASSETS = {
  ort: {
    mjs: spec("ort.mjs", "export const ort = 1;"),
    wasmMjs: spec("ort-wasm.mjs", "export const glue = 1;"),
    wasm: spec("ort.wasm", "\0asm-fake-wasm-binary"),
  },
  clip: {
    vision: spec("vision_model.onnx", "vision-fp32-weights-payload", `${HF}vision_model.onnx`),
    text: spec("text_model_quantized.onnx", "text-q8-weights-payload", `${HF}text_model_quantized.onnx`),
    tokenizer: spec("tokenizer.json", TINY_TOKENIZER, `${HF}tokenizer.json`),
  },
  worker: spec("clip-worker.js", "self.onmessage = () => {};"),
};

function urlMap(overrides = {}) {
  const map = new Map();
  for (const s of Object.values(ASSETS.ort)) map.set(`${ORT}${s.file}`, s.text);
  for (const s of Object.values(ASSETS.clip)) map.set(s.url, s.text);
  map.set(`${BASE}assets/clip/${ASSETS.worker.file}`, ASSETS.worker.text);
  for (const [k, v] of Object.entries(overrides)) map.set(k, v);
  return map;
}

function makeCache() {
  const store = new Map();
  const deleted = [];
  return {
    store,
    deleted,
    caches: {
      async open() {
        return {
          async match(url) {
            return store.has(String(url)) ? new Response(store.get(String(url)).slice(0)) : null;
          },
          async put(url, res) {
            store.set(String(url), await res.arrayBuffer());
          },
          async delete(url) {
            deleted.push(String(url));
            return store.delete(String(url));
          },
        };
      },
    },
  };
}

function makeBlobs() {
  const created = [];
  const revoked = [];
  return {
    created,
    revoked,
    createObjectURL(blob) {
      created.push(blob);
      return `blob:clip-test/${created.length}`;
    },
    revokeObjectURL(url) {
      revoked.push(url);
    },
  };
}

function makeFakeFetch(map, { log = null, chunkSize = 0, holdUrl = null } = {}) {
  let releaseHold = null;
  const holdPromise = new Promise((r) => { releaseHold = r; });
  const fn = async (url, init = {}) => {
    const key = String(url);
    log?.push(key);
    if (holdUrl && key === holdUrl) {
      await new Promise((resolve, reject) => {
        if (init.signal?.aborted) {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
          return;
        }
        init.signal?.addEventListener("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        }, { once: true });
        holdPromise.then(resolve);
      });
    }
    if (!map.has(key)) return new Response("not found", { status: 404 });
    const bytes = Buffer.from(map.get(key));
    if (chunkSize > 0) {
      const stream = new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += chunkSize) {
            controller.enqueue(new Uint8Array(bytes.subarray(i, i + chunkSize)));
          }
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }
    return new Response(bytes, { status: 200 });
  };
  return { fetch: fn, releaseHold };
}

function unitVec(fillIdx = 0) {
  const v = new Float32Array(CLIP_DIM);
  v[fillIdx] = 1;
  return v;
}

function makeFakeWorkers({ holdEmbed = false, visionBackend = "webgpu", textBackend = "wasm" } = {}) {
  const made = [];
  let hold = holdEmbed;
  const createWorker = (url, options) => {
    const w = {
      url,
      options,
      posted: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        this.posted.push(msg);
        if (hold && (msg.type === "embed-image" || msg.type === "embed-text")) return;
        queueMicrotask(() => {
          if (this.terminated || !this.onmessage) return;
          if (msg.type === "init-ort") {
            this.onmessage({ data: { type: "ort-ready", id: msg.id } });
          } else if (msg.type === "init-vision") {
            this.onmessage({ data: { type: "vision-ready", id: msg.id, backend: visionBackend } });
          } else if (msg.type === "init-text") {
            this.onmessage({ data: { type: "text-ready", id: msg.id, backend: textBackend } });
          } else if (msg.type === "embed-image") {
            this.onmessage({ data: { type: "embedding", id: msg.id, vector: unitVec(1), backend: visionBackend } });
          } else if (msg.type === "embed-text") {
            this.onmessage({ data: { type: "embedding", id: msg.id, vector: unitVec(2), backend: textBackend } });
          }
        });
      },
      terminate() {
        this.terminated = true;
      },
    };
    made.push(w);
    return w;
  };
  return { createWorker, made, setHold(v) { hold = v; } };
}

function makeFakeTimers() {
  const timers = new Map();
  let nextId = 1;
  return {
    timers,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    fireAll() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, t] of entries) t.fn();
    },
  };
}

test("constructing createClipWeb and calling cached() make no network calls or workers", async () => {
  const fetched = [];
  const { caches } = makeCache();
  const { createWorker, made } = makeFakeWorkers();
  const { fetch } = makeFakeFetch(urlMap(), { log: fetched });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
  });

  assert.deepEqual(clip.info, CLIP_MODEL_INFO);
  const status = await clip.cached();
  assert.equal(fetched.length, 0);
  assert.equal(made.length, 0);
  assert.equal(status.visionReady, false);
  assert.equal(status.textReady, false);
  assert.equal(status.allReady, false);
  const expectedTotal = Object.values(ASSETS.ort).reduce((n, s) => n + s.bytes, 0)
    + ASSETS.worker.bytes
    + Object.values(ASSETS.clip).reduce((n, s) => n + s.bytes, 0);
  assert.equal(status.totalBytes, expectedTotal);
  assert.equal(status.missingBytes, expectedTotal);
});

test("embedImage alone never fetches text_model_quantized.onnx or tokenizer.json", async () => {
  const fetched = [];
  const { caches } = makeCache();
  const { createWorker, made } = makeFakeWorkers();
  const { fetch } = makeFakeFetch(urlMap(), { log: fetched });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
  });

  const vec = await clip.embedImage(new Blob(["img"]));
  assert.ok(vec instanceof Float32Array);
  assert.equal(vec.length, CLIP_DIM);
  assert.equal(vec[1], 1);
  assert.equal(made.length, 1);
  assert.match(made[0].url, /^blob:clip-test\//);
  assert.ok(fetched.includes(ASSETS.clip.vision.url));
  assert.equal(fetched.includes(ASSETS.clip.text.url), false);
  assert.equal(fetched.includes(ASSETS.clip.tokenizer.url), false);
  assert.deepEqual(clip.backends(), { vision: "webgpu", text: null });

  const status = await clip.cached();
  assert.equal(status.visionReady, true);
  assert.equal(status.textReady, false);
  assert.equal(status.visionMissingBytes, 0);
  assert.equal(status.textMissingBytes, ASSETS.clip.text.bytes + ASSETS.clip.tokenizer.bytes);
  clip.dispose();
});

test("embedText alone never fetches vision_model.onnx", async () => {
  const fetched = [];
  const { caches } = makeCache();
  const { createWorker } = makeFakeWorkers();
  const { fetch } = makeFakeFetch(urlMap(), { log: fetched });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
  });

  const vec = await clip.embedText("cat");
  assert.equal(vec.length, CLIP_DIM);
  assert.equal(vec[2], 1);
  assert.equal(fetched.includes(ASSETS.clip.vision.url), false);
  assert.ok(fetched.includes(ASSETS.clip.text.url));
  assert.ok(fetched.includes(ASSETS.clip.tokenizer.url));
  assert.deepEqual(clip.backends(), { vision: null, text: "wasm" });
  clip.dispose();
});

test("a wrong SHA-256 hash rejects and stores nothing in Cache Storage", async () => {
  const { caches, store } = makeCache();
  const { createWorker } = makeFakeWorkers();
  // Corrupt vision_model.onnx with same byte length so hash check catches it
  const tampered = "X".repeat(ASSETS.clip.vision.bytes);
  const { fetch } = makeFakeFetch(urlMap({ [ASSETS.clip.vision.url]: tampered }));
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
  });

  await assert.rejects(clip.embedImage(new Blob(["img"])), /sha256 mismatch/);
  assert.equal(store.has(ASSETS.clip.vision.url), false);

  // Also verify wrong worker bundle hash rejects and never spawns a worker
  const { caches: caches2, store: store2 } = makeCache();
  const { createWorker: cw2, made: made2 } = makeFakeWorkers();
  const { fetch: fetch2 } = makeFakeFetch(urlMap({ [`${BASE}assets/clip/${ASSETS.worker.file}`]: "evil();" }));
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: caches2, fetch: fetch2,
    createWorker: cw2, ...makeBlobs(),
  });
  await assert.rejects(clip2.embedImage(new Blob(["img"])), /sha256 mismatch/);
  assert.equal(made2.length, 0);
  assert.equal(store2.has(`${BASE}assets/clip/${ASSETS.worker.file}`), false);
  clip.dispose();
  clip2.dispose();
});

test("a cache hit makes zero network calls", async () => {
  const { caches } = makeCache();
  const blobs = makeBlobs();
  const { createWorker } = makeFakeWorkers();
  const fetched1 = [];
  const clip1 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap(), { log: fetched1 }).fetch,
    createWorker, ...blobs,
  });
  await clip1.embedImage(new Blob(["img"]));
  await clip1.embedText("cat");
  assert.ok(fetched1.length > 0);
  clip1.dispose();

  // New engine instance sharing the same populated Cache Storage
  const fetched2 = [];
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap(), { log: fetched2 }).fetch,
    createWorker, ...blobs,
  });
  const status = await clip2.cached();
  assert.equal(status.allReady, true);
  assert.equal(status.missingBytes, 0);
  const v1 = await clip2.embedImage(new Blob(["img"]));
  const v2 = await clip2.embedText("cat");
  assert.equal(v1.length, CLIP_DIM);
  assert.equal(v2.length, CLIP_DIM);
  assert.equal(fetched2.length, 0);
  clip2.dispose();
});

test("cancel() terminates the worker, revokes blob URLs, rejects every pending call with AbortError, and next call recovers", async () => {
  const { caches } = makeCache();
  const blobs = makeBlobs();
  const workers = makeFakeWorkers({ holdEmbed: true });
  const fetched = [];
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap(), { log: fetched }).fetch,
    createWorker: workers.createWorker, ...blobs,
  });

  const p1 = clip.embedImage(new Blob(["a"]));
  const p2 = clip.embedImage(new Blob(["b"]));
  // Wait until embed-image is posted to the worker
  for (let i = 0; i < 50 && !workers.made[0]?.posted.some((m) => m.type === "embed-image"); i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(workers.made.length, 1);
  const urlsBeforeCancel = blobs.created.length;

  clip.cancel();
  await assert.rejects(p1, (e) => e.name === "AbortError");
  await assert.rejects(p2, (e) => e.name === "AbortError");
  assert.equal(workers.made[0].terminated, true);
  assert.equal(blobs.revoked.length, urlsBeforeCancel);

  // Subsequent call boots a fresh worker from cache with zero new fetches
  const fetchCountBefore = fetched.length;
  workers.setHold(false);
  const vec = await clip.embedImage(new Blob(["c"]));
  assert.equal(vec.length, CLIP_DIM);
  assert.equal(workers.made.length, 2);
  assert.equal(fetched.length, fetchCountBefore);
  clip.dispose();
});

test("idle timer (60s default) terminates the worker and the next call restarts from cache", async () => {
  const { caches } = makeCache();
  const blobs = makeBlobs();
  const timers = makeFakeTimers();
  const workers = makeFakeWorkers();
  const fetched = [];
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap(), { log: fetched }).fetch,
    createWorker: workers.createWorker, ...blobs,
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });

  await clip.embedImage(new Blob(["img"]));
  assert.equal(workers.made.length, 1);
  assert.equal(workers.made[0].terminated, false);
  assert.equal(timers.timers.size, 1);
  const [onlyTimer] = timers.timers.values();
  assert.equal(onlyTimer.ms, 60_000);

  const fetchesAfterFirst = fetched.length;
  timers.fireAll();
  assert.equal(workers.made[0].terminated, true);
  assert.equal(blobs.revoked.length, 4); // worker + 3 ORT blob URLs

  // Next call restarts a new worker from cache (0 network calls)
  const vec = await clip.embedImage(new Blob(["img2"]));
  assert.equal(vec.length, CLIP_DIM);
  assert.equal(workers.made.length, 2);
  assert.equal(fetched.length, fetchesAfterFirst);
  clip.dispose();
});

test("progress events are monotonic and add up to exact totals across streaming downloads", async () => {
  const { caches } = makeCache();
  const events = [];
  const { createWorker } = makeFakeWorkers();
  const { fetch } = makeFakeFetch(urlMap(), { chunkSize: 5 });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
    onProgress: (ev) => events.push(ev),
  });

  await clip.embedImage(new Blob(["img"]));
  const visionEvents = events.filter((e) => e.phase === "vision");
  const expectedVisionTotal = ASSETS.ort.mjs.bytes + ASSETS.ort.wasmMjs.bytes + ASSETS.ort.wasm.bytes
    + ASSETS.worker.bytes + ASSETS.clip.vision.bytes;
  assert.ok(visionEvents.length >= 6);
  assert.equal(visionEvents[0].loaded, 0);
  assert.equal(visionEvents.at(-1).loaded, expectedVisionTotal);
  assert.equal(visionEvents.at(-1).total, expectedVisionTotal);
  for (let i = 1; i < visionEvents.length; i += 1) {
    assert.ok(visionEvents[i].loaded >= visionEvents[i - 1].loaded, "vision progress must be monotonic");
    assert.equal(visionEvents[i].total, expectedVisionTotal);
  }

  await clip.embedText("cat");
  const textEvents = events.filter((e) => e.phase === "text");
  const expectedTextTotal = ASSETS.clip.text.bytes + ASSETS.clip.tokenizer.bytes;
  assert.ok(textEvents.length >= 3);
  assert.equal(textEvents[0].loaded, 0);
  assert.equal(textEvents.at(-1).loaded, expectedTextTotal);
  assert.equal(textEvents.at(-1).total, expectedTextTotal);
  for (let i = 1; i < textEvents.length; i += 1) {
    assert.ok(textEvents[i].loaded >= textEvents[i - 1].loaded, "text progress must be monotonic");
  }
  clip.dispose();
});

test("dispose() rejects future requests", async () => {
  const { caches } = makeCache();
  const { createWorker } = makeFakeWorkers();
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap()).fetch, createWorker, ...makeBlobs(),
  });
  clip.dispose();
  await assert.rejects(clip.embedImage(new Blob(["x"])), /disposed/);
  await assert.rejects(clip.embedText("x"), /disposed/);
});

test("shipped clip worker manifest matches deploy/assets/clip/clip-worker.js", () => {
  const buf = readFileSync(new URL("../deploy/assets/clip/clip-worker.js", import.meta.url));
  assert.equal(buf.length, CLIP_WORKER.bytes);
  assert.equal(createHash("sha256").update(buf).digest("hex"), CLIP_WORKER.sha256);
  assert.equal(CLIP_WORKER.file, "clip-worker.js");
});

test("clip-web-worker handles init-ort, WebGPU->WASM fallback, init-vision, init-text, embed-image, and embed-text", async () => {
  const posted = [];
  const prevSelf = globalThis.self;
  const prevBitmap = globalThis.createImageBitmap;
  const prevCanvas = globalThis.OffscreenCanvas;

  globalThis.self = { postMessage: (msg) => posted.push(msg) };
  globalThis.createImageBitmap = async (_src, _sx, _sy, _sw, _sh, opts) => ({
    width: opts?.resizeWidth || 320,
    height: opts?.resizeHeight || 240,
    close() {},
  });
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        fillRect() {},
        drawImage() {},
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }),
      };
    }
  };

  try {
    await import(`../src/host/clip-web-worker.js?t=${Date.now()}`);
    const worker = globalThis.self;
    const ortSrc = `
      export const env = { wasm: {} };
      export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
      export const InferenceSession = {
        async create(_buf, opts) {
          if (opts.executionProviders.includes("webgpu")) throw new Error("no webgpu");
          return {
            inputNames: [],
            outputNames: [],
            async run(feeds) {
              if (feeds.pixel_values) {
                const v = new Float32Array(512);
                v[0] = 3; v[1] = 4;
                return { image_embeds: { data: v } };
              }
              const v = new Float32Array(512);
              v[2] = 5; v[3] = 12;
              return { text_embeds: { data: v } };
            },
          };
        },
      };
    `;
    const wait = async (id) => {
      for (let i = 0; i < 200; i += 1) {
        const hit = posted.find((m) => m.id === id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 2));
      }
      return null;
    };

    worker.onmessage({
      data: {
        type: "init-ort", id: 1,
        ortUrl: `data:text/javascript,${encodeURIComponent(ortSrc)}`,
        wasmMjsUrl: "blob:wasm-mjs", wasmUrl: "blob:wasm",
      },
    });
    assert.equal((await wait(1))?.type, "ort-ready");

    worker.onmessage({ data: { type: "init-vision", id: 2, vision: new ArrayBuffer(8) } });
    const vReady = await wait(2);
    assert.equal(vReady?.type, "vision-ready");
    assert.equal(vReady?.backend, "wasm");

    worker.onmessage({ data: { type: "embed-image", id: 3, blob: new Blob(["img"]) } });
    const imgOut = await wait(3);
    assert.equal(imgOut?.type, "embedding");
    assert.equal(imgOut.vector.length, 512);
    assert.ok(Math.abs(imgOut.vector[0] - 0.6) < 1e-6);
    assert.ok(Math.abs(imgOut.vector[1] - 0.8) < 1e-6);

    const tokBuf = Buffer.from(TINY_TOKENIZER);
    worker.onmessage({
      data: {
        type: "init-text", id: 4,
        text: new ArrayBuffer(8),
        tokenizer: tokBuf.buffer.slice(tokBuf.byteOffset, tokBuf.byteOffset + tokBuf.byteLength),
      },
    });
    const tReady = await wait(4);
    assert.equal(tReady?.type, "text-ready");
    assert.equal(tReady?.backend, "wasm");

    worker.onmessage({ data: { type: "embed-text", id: 5, text: "cat" } });
    const txtOut = await wait(5);
    assert.equal(txtOut?.type, "embedding");
    assert.equal(txtOut.vector.length, 512);
    assert.ok(Math.abs(txtOut.vector[2] - 5 / 13) < 1e-6);
    assert.ok(Math.abs(txtOut.vector[3] - 12 / 13) < 1e-6);
  } finally {
    globalThis.self = prevSelf;
    globalThis.createImageBitmap = prevBitmap;
    globalThis.OffscreenCanvas = prevCanvas;
  }
});

test("Part 0A: worker.onerror during embedImage rejects with worker message (not AbortError), and dispose keeps its message", async () => {
  const { caches } = makeCache();
  const workers = makeFakeWorkers({ holdEmbed: true });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: workers.createWorker, ...makeBlobs(),
  });

  const pending = clip.embedImage(new Blob(["img"]));
  for (let i = 0; i < 50 && !workers.made[0]?.posted.some((m) => m.type === "embed-image"); i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(workers.made.length, 1);
  workers.made[0].onerror({ message: "WASM OOM crash" });

  await assert.rejects(pending, (err) => {
    assert.notEqual(err.name, "AbortError");
    assert.match(err.message, /WASM OOM crash/);
    return true;
  });

  // Dispose preserves its own message on an in-flight call
  const pending2 = clip.embedImage(new Blob(["img2"]));
  for (let i = 0; i < 50 && !workers.made[1]?.posted.some((m) => m.type === "embed-image"); i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  clip.dispose();
  await assert.rejects(pending2, (err) => {
    assert.match(err.message, /clip engine disposed/);
    return true;
  });
});

test("Part 0C: per-call abort notifies worker; worker prioritizes text over queued images and drops aborted jobs", async () => {
  // Page side: per-call signal posts { type: "abort", id } to the worker
  const { caches } = makeCache();
  const workers = makeFakeWorkers({ holdEmbed: true });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: workers.createWorker, ...makeBlobs(),
  });
  const ac = new AbortController();
  const p = clip.embedImage(new Blob(["a"]), { signal: ac.signal });
  for (let i = 0; i < 50 && !workers.made[0]?.posted.some((m) => m.type === "embed-image"); i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  const embedMsg = workers.made[0].posted.find((m) => m.type === "embed-image");
  ac.abort();
  await assert.rejects(p, (e) => e.name === "AbortError");
  assert.ok(workers.made[0].posted.some((m) => m.type === "abort" && m.id === embedMsg.id));
  clip.dispose();

  // Worker side: priority queue + dropping aborted jobs before inference
  const posted = [];
  const prevSelf = globalThis.self;
  const prevBitmap = globalThis.createImageBitmap;
  const prevCanvas = globalThis.OffscreenCanvas;

  let gateVision = null;
  let visionStarted = 0;
  let bitmapGate = null;
  globalThis.self = { postMessage: (msg) => posted.push(msg) };
  globalThis.createImageBitmap = async (_src, _sx, _sy, _sw, _sh, opts) => {
    if (bitmapGate && !opts) {
      const wait = bitmapGate;
      bitmapGate = null;
      await wait;
    }
    return { width: opts?.resizeWidth || 32, height: opts?.resizeHeight || 32, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        fillRect() {},
        drawImage() {},
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }),
      };
    }
  };

  try {
    await import(`../src/host/clip-web-worker.js?queue=${Date.now()}`);
    const worker = globalThis.self;
    let releaseFirstVision = null;
    let releaseFirstText = null;
    const textRuns = [];
    const runOrder = [];
    globalThis.__pxdTestHooks = {
      onVision: async () => {
        visionStarted += 1;
        runOrder.push(`vision-${visionStarted}`);
        if (visionStarted === 1) {
          await new Promise((r) => { releaseFirstVision = r; });
        }
      },
      onText: async () => {
        const idx = textRuns.length + 1;
        textRuns.push(idx);
        runOrder.push(`text-${idx}`);
        if (idx === 2) {
          await new Promise((r) => { releaseFirstText = r; });
        }
      },
    };
    const ortSrc = `
      export const env = { wasm: {} };
      export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
      export const InferenceSession = {
        async create(_buf, opts) {
          if (opts.executionProviders.includes("webgpu")) throw new Error("no webgpu");
          return {
            inputNames: [],
            outputNames: [],
            async run(feeds) {
              if (feeds.pixel_values) {
                await globalThis.__pxdTestHooks.onVision();
                const v = new Float32Array(512); v[0] = 1;
                return { image_embeds: { data: v } };
              }
              await globalThis.__pxdTestHooks.onText();
              const v = new Float32Array(512); v[1] = 1;
              return { text_embeds: { data: v } };
            },
          };
        },
      };
    `;
    const waitId = async (id) => {
      for (let i = 0; i < 200; i += 1) {
        const hit = posted.find((m) => m.id === id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 2));
      }
      return null;
    };

    worker.onmessage({ data: { type: "init-ort", id: 1, ortUrl: `data:text/javascript,${encodeURIComponent(ortSrc)}`, wasmMjsUrl: "b", wasmUrl: "b" } });
    assert.equal((await waitId(1))?.type, "ort-ready");
    worker.onmessage({ data: { type: "init-vision", id: 2, vision: new ArrayBuffer(8) } });
    assert.equal((await waitId(2))?.type, "vision-ready");
    const tokBuf = Buffer.from(TINY_TOKENIZER);
    worker.onmessage({ data: { type: "init-text", id: 3, text: new ArrayBuffer(8), tokenizer: tokBuf.buffer.slice(tokBuf.byteOffset, tokBuf.byteOffset + tokBuf.byteLength) } });
    assert.equal((await waitId(3))?.type, "text-ready");

    // 1. Three picture jobs queued, then one text job posted: text runs next after the one in flight
    worker.onmessage({ data: { type: "embed-image", id: 10, blob: new Blob(["1"]) } });
    worker.onmessage({ data: { type: "embed-image", id: 11, blob: new Blob(["2"]) } });
    worker.onmessage({ data: { type: "embed-image", id: 12, blob: new Blob(["3"]) } });
    for (let i = 0; i < 100 && !releaseFirstVision; i += 1) await new Promise((r) => setTimeout(r, 2));
    assert.ok(releaseFirstVision, "first vision job should be in flight");
    worker.onmessage({ data: { type: "embed-text", id: 13, text: "cat" } });
    releaseFirstVision();
    await waitId(13);
    await waitId(12);
    assert.deepEqual(runOrder.slice(0, 4), ["vision-1", "text-1", "vision-2", "vision-3"]);

    // 2. Twelve text jobs where eleven are aborted while queued: model runs at most twice
    const textRunsBefore = textRuns.length;
    for (let i = 0; i < 12; i += 1) {
      worker.onmessage({ data: { type: "embed-text", id: 100 + i, text: "cat" } });
    }
    for (let i = 0; i < 100 && !releaseFirstText; i += 1) await new Promise((r) => setTimeout(r, 2));
    // Abort jobs 100..110 (leaving 111 active)
    for (let i = 0; i < 11; i += 1) {
      worker.onmessage({ data: { type: "abort", id: 100 + i } });
    }
    releaseFirstText();
    assert.equal((await waitId(111))?.type, "embedding");
    const runsForTwelve = textRuns.length - textRunsBefore;
    assert.ok(runsForTwelve <= 2, `expected at most 2 model runs for 12 text jobs with 11 aborted, got ${runsForTwelve}`);

    // 3. Picture job aborted during tensor build bails before runVision
    const visionRunsBefore = visionStarted;
    let releaseBitmap = null;
    bitmapGate = new Promise((r) => { releaseBitmap = r; });
    worker.onmessage({ data: { type: "embed-image", id: 200, blob: new Blob(["aborted-mid-tensor"]) } });
    await new Promise((r) => setTimeout(r, 5));
    worker.onmessage({ data: { type: "abort", id: 200 } });
    releaseBitmap();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(visionStarted, visionRunsBefore);
    assert.equal(posted.some((m) => m.id === 200), false);
  } finally {
    delete globalThis.__pxdTestHooks;
    globalThis.self = prevSelf;
    globalThis.createImageBitmap = prevBitmap;
    globalThis.OffscreenCanvas = prevCanvas;
  }
});

test("Part 0E: no buf.slice(0) on cache write, and res.arrayBuffer() used when nobody listens for progress", async (t) => {
  const { caches } = makeCache();
  const { createWorker } = makeFakeWorkers();
  let getReaderCalls = 0;
  let arrayBufferCalls = 0;
  const returnedBuffers = new Set();
  const responseBodies = [];
  const OrigResponse = globalThis.Response;
  globalThis.Response = class extends OrigResponse {
    constructor(body, init) {
      responseBodies.push(body);
      super(body, init);
    }
  };
  t.after(() => { globalThis.Response = OrigResponse; });

  const map = urlMap();
  const fetch = async (url) => {
    const raw = Buffer.from(map.get(String(url)));
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    returnedBuffers.add(ab);
    return {
      ok: true,
      status: 200,
      body: {
        getReader() {
          getReaderCalls += 1;
          throw new Error("getReader should not be called when nobody listens for progress");
        },
      },
      async arrayBuffer() {
        arrayBufferCalls += 1;
        return ab;
      },
    };
  };

  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches, fetch,
    createWorker, ...makeBlobs(),
  });
  t.after(() => clip.dispose());
  await clip.embedImage(new Blob(["img"]));
  assert.equal(getReaderCalls, 0);
  assert.equal(arrayBufferCalls, 5);
  assert.equal(responseBodies.length, 5);
  for (const body of responseBodies) {
    assert.ok(returnedBuffers.has(body), "cache.put must wrap the downloaded ArrayBuffer directly without buf.slice(0)");
  }
});

test("Part 0F: shared cold start notifies joining caller, silences aborted caller, and delays idle timer until load finishes", async () => {
  const { caches } = makeCache();
  const timers = makeFakeTimers();
  const { createWorker } = makeFakeWorkers();
  const held = makeFakeFetch(urlMap(), { chunkSize: 4, holdUrl: ASSETS.clip.text.url });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: held.fetch, createWorker, ...makeBlobs(),
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });

  const p1Events = [];
  const p2Events = [];
  const ac1 = new AbortController();
  const req1 = clip.embedText("cat", { signal: ac1.signal, onProgress: (ev) => p1Events.push(ev) });
  // Wait until text download is held
  await new Promise((r) => setTimeout(r, 15));
  const req2 = clip.embedText("dog", { onProgress: (ev) => p2Events.push(ev) });

  // Abort caller 1 mid-download: it must get no further progress events
  ac1.abort();
  await assert.rejects(req1, (e) => e.name === "AbortError");
  const countAtAbort = p1Events.length;

  held.releaseHold();
  const vec2 = await req2;
  assert.equal(vec2.length, CLIP_DIM);
  assert.equal(p1Events.length, countAtAbort, "aborted caller must receive no progress events after abort");
  assert.ok(p2Events.length > 0, "joining caller must receive progress events");
  assert.equal(p2Events.at(-1).loaded, p2Events.at(-1).total);
  clip.dispose();

  // Idle timer must not start while a cold download is still in flight after the sole caller aborts
  const { caches: caches2 } = makeCache();
  const timers2 = makeFakeTimers();
  const held2 = makeFakeFetch(urlMap(), { holdUrl: ASSETS.clip.vision.url });
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: caches2,
    fetch: held2.fetch, createWorker: makeFakeWorkers().createWorker, ...makeBlobs(),
    setTimer: timers2.setTimer, clearTimer: timers2.clearTimer,
  });
  const soleAc = new AbortController();
  const soleReq = clip2.embedImage(new Blob(["img"]), { signal: soleAc.signal });
  await new Promise((r) => setTimeout(r, 15));
  soleAc.abort();
  await assert.rejects(soleReq, (e) => e.name === "AbortError");
  assert.equal(timers2.timers.size, 0, "idle timer must not start while download is still in flight");

  held2.releaseHold();
  for (let i = 0; i < 50 && timers2.timers.size === 0; i += 1) await new Promise((r) => setTimeout(r, 2));
  assert.equal(timers2.timers.size, 1, "idle timer starts once in-flight load finishes");
  clip2.dispose();
});

test("Part 0G: cancel() during download aborts and caches nothing; tampered cache entry is rejected, deleted, and refetched", async () => {
  // 1. cancel() during download using holdUrl
  const { caches, store } = makeCache();
  const { createWorker } = makeFakeWorkers();
  const fetched = [];
  const held = makeFakeFetch(urlMap(), { log: fetched, holdUrl: ASSETS.clip.vision.url });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: held.fetch, createWorker, ...makeBlobs(),
  });
  const pending = clip.embedImage(new Blob(["img"]));
  for (let i = 0; i < 50 && !fetched.includes(ASSETS.clip.vision.url); i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.ok(fetched.includes(ASSETS.clip.vision.url));
  clip.cancel();
  await assert.rejects(pending, (e) => e.name === "AbortError");
  assert.equal(store.has(ASSETS.clip.vision.url), false);

  // Release hold and verify next call succeeds
  held.releaseHold();
  const vec = await clip.embedImage(new Blob(["img"]));
  assert.equal(vec.length, CLIP_DIM);
  assert.equal(store.has(ASSETS.clip.vision.url), true);
  clip.dispose();

  // 2. Tampered Cache Storage entry is rejected, deleted, and fetched again
  const { caches: caches2, store: store2, deleted } = makeCache();
  const badBytes = Buffer.from("X".repeat(ASSETS.clip.vision.bytes));
  store2.set(ASSETS.clip.vision.url, badBytes.buffer.slice(badBytes.byteOffset, badBytes.byteOffset + badBytes.byteLength));
  const fetched2 = [];
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: caches2,
    fetch: makeFakeFetch(urlMap(), { log: fetched2 }).fetch,
    createWorker: makeFakeWorkers().createWorker, ...makeBlobs(),
  });
  const vec2 = await clip2.embedImage(new Blob(["img"]));
  assert.equal(vec2.length, CLIP_DIM);
  assert.ok(deleted.includes(ASSETS.clip.vision.url), "tampered cache entry must be removed");
  assert.ok(fetched2.includes(ASSETS.clip.vision.url), "tampered cache entry must be fetched again");
  assert.equal(Buffer.from(store2.get(ASSETS.clip.vision.url)).toString("utf8"), ASSETS.clip.vision.text);
  clip2.dispose();

  // Also verify: if refetch fails after tampered cache hit, tampered entry stays deleted
  const { caches: caches3, store: store3, deleted: deleted3 } = makeCache();
  store3.set(ASSETS.clip.vision.url, badBytes.buffer.slice(badBytes.byteOffset, badBytes.byteOffset + badBytes.byteLength));
  const missingVisionMap = urlMap();
  missingVisionMap.delete(ASSETS.clip.vision.url);
  const clip3 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: caches3,
    fetch: makeFakeFetch(missingVisionMap).fetch,
    createWorker: makeFakeWorkers().createWorker, ...makeBlobs(),
  });
  await assert.rejects(clip3.embedImage(new Blob(["img"])), /fetch failed 404/);
  assert.ok(deleted3.includes(ASSETS.clip.vision.url));
  assert.equal(store3.has(ASSETS.clip.vision.url), false);
  clip3.dispose();
});

test("Part 0H: transparent PNG with dark line composites onto white and matches opaque white-background tensor", async () => {
  const posted = [];
  const capturedTensors = [];
  const prevSelf = globalThis.self;
  const prevBitmap = globalThis.createImageBitmap;
  const prevCanvas = globalThis.OffscreenCanvas;

  // Build two 256x256 synthetic pictures: a black horizontal line at y=128 on transparent vs on white
  const SIZE = 256;
  function makePixels(transparentBg) {
    const px = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const i = (y * SIZE + x) * 4;
        if (y === 128) {
          px[i] = 0; px[i + 1] = 0; px[i + 2] = 0; px[i + 3] = 255;
        } else if (transparentBg) {
          px[i] = 0; px[i + 1] = 0; px[i + 2] = 0; px[i + 3] = 0;
        } else {
          px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = 255;
        }
      }
    }
    return px;
  }
  const transparentImg = makePixels(true);
  const whiteBgImg = makePixels(false);

  globalThis.self = { postMessage: (msg) => posted.push(msg) };
  globalThis.createImageBitmap = async (src, _sx, _sy, _sw, _sh, opts) => {
    if (opts) return { width: SIZE, height: SIZE, pixels: src.pixels, close() {} };
    const text = await src.text();
    return { width: SIZE, height: SIZE, pixels: text === "transparent" ? transparentImg : whiteBgImg, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w;
      this.height = h;
      this.buf = new Uint8ClampedArray(w * h * 4); // starts transparent black
    }
    getContext() {
      const selfCanvas = this;
      return {
        fillStyle: "#000000",
        fillRect(x, y, w, h) {
          const isWhite = String(this.fillStyle).toLowerCase() === "#ffffff" || String(this.fillStyle).toLowerCase() === "white";
          const v = isWhite ? 255 : 0;
          for (let py = y; py < y + h; py += 1) {
            for (let px = x; px < x + w; px += 1) {
              const i = (py * selfCanvas.width + px) * 4;
              selfCanvas.buf[i] = v; selfCanvas.buf[i + 1] = v; selfCanvas.buf[i + 2] = v; selfCanvas.buf[i + 3] = 255;
            }
          }
        },
        drawImage(img) {
          const src = img.pixels;
          const dst = selfCanvas.buf;
          for (let i = 0; i < dst.length; i += 4) {
            const sa = src[i + 3] / 255;
            const da = dst[i + 3] / 255;
            const outA = sa + da * (1 - sa);
            if (outA > 0) {
              dst[i] = Math.round((src[i] * sa + dst[i] * da * (1 - sa)) / outA);
              dst[i + 1] = Math.round((src[i + 1] * sa + dst[i + 1] * da * (1 - sa)) / outA);
              dst[i + 2] = Math.round((src[i + 2] * sa + dst[i + 2] * da * (1 - sa)) / outA);
              dst[i + 3] = Math.round(outA * 255);
            }
          }
        },
        getImageData() {
          return { data: new Uint8ClampedArray(selfCanvas.buf) };
        },
      };
    }
  };

  try {
    await import(`../src/host/clip-web-worker.js?alpha=${Date.now()}`);
    const worker = globalThis.self;
    globalThis.__pxdAlphaCapture = (t) => capturedTensors.push(new Float32Array(t));
    const ortSrc = `
      export const env = { wasm: {} };
      export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
      export const InferenceSession = {
        async create(_buf, opts) {
          if (opts.executionProviders.includes("webgpu")) throw new Error("no webgpu");
          return {
            inputNames: [],
            outputNames: [],
            async run(feeds) {
              globalThis.__pxdAlphaCapture(feeds.pixel_values.data);
              const v = new Float32Array(512); v[0] = 1;
              return { image_embeds: { data: v } };
            },
          };
        },
      };
    `;
    const waitId = async (id) => {
      for (let i = 0; i < 200; i += 1) {
        const hit = posted.find((m) => m.id === id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 2));
      }
      return null;
    };
    worker.onmessage({ data: { type: "init-ort", id: 1, ortUrl: `data:text/javascript,${encodeURIComponent(ortSrc)}`, wasmMjsUrl: "b", wasmUrl: "b" } });
    assert.equal((await waitId(1))?.type, "ort-ready");
    worker.onmessage({ data: { type: "init-vision", id: 2, vision: new ArrayBuffer(8) } });
    assert.equal((await waitId(2))?.type, "vision-ready");

    worker.onmessage({ data: { type: "embed-image", id: 3, blob: new Blob(["transparent"]) } });
    assert.equal((await waitId(3))?.type, "embedding");
    worker.onmessage({ data: { type: "embed-image", id: 4, blob: new Blob(["white"]) } });
    assert.equal((await waitId(4))?.type, "embedding");

    assert.equal(capturedTensors.length, 2);
    const [tTrans, tWhite] = capturedTensors;
    assert.ok(tTrans.some((v) => v > 0), "transparent picture tensor must not be all zero");
    assert.deepEqual(Array.from(tTrans), Array.from(tWhite));
  } finally {
    delete globalThis.__pxdAlphaCapture;
    globalThis.self = prevSelf;
    globalThis.createImageBitmap = prevBitmap;
    globalThis.OffscreenCanvas = prevCanvas;
  }
});

test("Section 0: chooses asyncify ORT pair and WebGPU vision when adapter exists, jsep + WASM otherwise, and cached() matches active path", async (t) => {
  const ortAsyncify = {
    mjs: ASSETS.ort.mjs,
    wasmMjs: spec("ort-asyncify.mjs", "export const asyncifyGlue = 1;"),
    wasm: spec("ort-asyncify.wasm", "\0asm-fake-asyncify-wasm-binary-longer"),
  };
  const filesBoth = { ...ASSETS, ortAsyncify };
  const mapBoth = urlMap({
    [`${ORT}${ortAsyncify.wasmMjs.file}`]: ortAsyncify.wasmMjs.text,
    [`${ORT}${ortAsyncify.wasm.file}`]: ortAsyncify.wasm.text,
  });

  // 1. With WebGPU adapter: loads asyncify pair, prefers WebGPU for vision and WASM for text
  const gpuFetched = [];
  const gpuWorkers = makeFakeWorkers({ visionBackend: "webgpu", textBackend: "wasm" });
  const clipGpu = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: filesBoth,
    caches: makeCache().caches,
    fetch: makeFakeFetch(mapBoth, { log: gpuFetched }).fetch,
    createWorker: gpuWorkers.createWorker, ...makeBlobs(),
    gpu: { requestAdapter: async () => ({ name: "fake-adapter" }) },
  });
  t.after(() => clipGpu.dispose());

  const gpuCachedBefore = await clipGpu.cached();
  assert.equal(gpuCachedBefore.files.ortWasm.bytes, ortAsyncify.wasm.bytes);
  await clipGpu.embedImage(new Blob(["img"]));
  await clipGpu.embedText("cat");
  assert.ok(gpuFetched.includes(`${ORT}${ortAsyncify.wasm.file}`));
  assert.equal(gpuFetched.includes(`${ORT}${ASSETS.ort.wasm.file}`), false);
  const gpuInitVision = gpuWorkers.made[0].posted.find((m) => m.type === "init-vision");
  const gpuInitText = gpuWorkers.made[0].posted.find((m) => m.type === "init-text");
  assert.equal(gpuInitVision.preferWebGpu, true);
  assert.equal(gpuInitText.preferWebGpu, false);

  // 2. Without WebGPU adapter: loads jsep pair, prefers WASM for both
  const wasmFetched = [];
  const wasmWorkers = makeFakeWorkers({ visionBackend: "wasm", textBackend: "wasm" });
  const clipWasm = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: filesBoth,
    caches: makeCache().caches,
    fetch: makeFakeFetch(mapBoth, { log: wasmFetched }).fetch,
    createWorker: wasmWorkers.createWorker, ...makeBlobs(),
    gpu: { requestAdapter: async () => null },
  });
  t.after(() => clipWasm.dispose());

  const wasmCachedBefore = await clipWasm.cached();
  assert.equal(wasmCachedBefore.files.ortWasm.bytes, ASSETS.ort.wasm.bytes);
  await clipWasm.embedImage(new Blob(["img"]));
  await clipWasm.embedText("cat");
  assert.ok(wasmFetched.includes(`${ORT}${ASSETS.ort.wasm.file}`));
  assert.equal(wasmFetched.includes(`${ORT}${ortAsyncify.wasm.file}`), false);
  const wasmInitVision = wasmWorkers.made[0].posted.find((m) => m.type === "init-vision");
  const wasmInitText = wasmWorkers.made[0].posted.find((m) => m.type === "init-text");
  assert.equal(wasmInitVision.preferWebGpu, false);
  assert.equal(wasmInitText.preferWebGpu, false);
});

test("WO-9a Item 12: sharedClipEngine shares one worker across ref-counted leases, isolates per-call abort, cancels all on cancelSharedClipEngine, and disposes on last release or unload", async (t) => {
  t.after(() => disposeSharedClipEngine());
  disposeSharedClipEngine();

  const workers = makeFakeWorkers({ holdEmbed: true });
  const opts = {
    assetBase: BASE,
    ortBase: ORT,
    files: ASSETS,
    caches: makeCache().caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: workers.createWorker,
    idleMs: 0,
    ...makeBlobs(),
  };

  const leaseA = acquireSharedClipEngine(opts);
  const leaseB = acquireSharedClipEngine(opts);
  assert.equal(leaseA.engine, leaseB.engine);
  assert.equal(leaseA.engine, sharedClipEngine());

  // Both callers start work on the shared worker.
  const acA = new AbortController();
  const acB = new AbortController();
  const callA = leaseA.engine.embedImage(new Blob(["a"]), { signal: acA.signal });
  const callB = leaseB.engine.embedImage(new Blob(["b"]), { signal: acB.signal });
  for (let i = 0; i < 60 && (workers.made[0]?.posted.filter((m) => m.type === "embed-image").length || 0) < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(workers.made.length, 1, "only one worker created for two boards");

  // Board A closes: aborts only its own signal and releases its lease; Board B's call still completes on the same worker!
  acA.abort();
  leaseA.release();
  await assert.rejects(callA, { name: "AbortError" });
  assert.equal(workers.made[0].terminated, false);

  const msgB = workers.made[0].posted.filter((m) => m.type === "embed-image")[1];
  workers.made[0].onmessage({ data: { type: "embedding", id: msgB.id, vector: unitVec(1), backend: "webgpu" } });
  const vecB = await callB;
  assert.equal(vecB.length, CLIP_DIM);

  // Turning the setting off cancels everything on the shared engine.
  const callB2 = leaseB.engine.embedImage(new Blob(["b2"]));
  for (let i = 0; i < 60 && workers.made[0].posted.filter((m) => m.type === "embed-image").length < 3; i += 1) {
    await new Promise((r) => setTimeout(r, 1));
  }
  cancelSharedClipEngine();
  await assert.rejects(callB2, { name: "AbortError" });
  assert.equal(workers.made[0].terminated, true);

  // Last release disposes the shared engine so future acquisitions get a fresh instance.
  const firstEngine = leaseB.engine;
  leaseB.release();
  await assert.rejects(firstEngine.embedText("after"), /disposed/);

  const leaseC = acquireSharedClipEngine(opts);
  assert.notEqual(leaseC.engine, firstEngine);
  disposeSharedClipEngine();
  await assert.rejects(leaseC.engine.embedText("after unload"), /disposed/);
});

test("WO-9a Item 13: every start path in clip-web marks errors with clipStage='start'", async () => {
  const failingWorker = (failType) => () => ({
    posted: [],
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(msg) {
      this.posted.push(msg);
      queueMicrotask(() => {
        if (this.terminated || !this.onmessage) return;
        if (msg.type === failType) {
          this.onmessage({ data: { type: "error", id: msg.id, message: `${failType} boom` } });
        } else if (msg.type === "init-ort") {
          this.onmessage({ data: { type: "ort-ready", id: msg.id } });
        }
      });
    },
    terminate() { this.terminated = true; },
  });

  // 1. Download HTTP error (500)
  const clipHttp = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: async () => ({ ok: false, status: 500 }),
    createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipHttp.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipHttp.dispose();

  // 2. Frozen network error object from fetch
  const frozenErr = Object.freeze(new TypeError("offline frozen"));
  const clipFrozen = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: async () => { throw frozenErr; },
    createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipFrozen.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipFrozen.dispose();

  // 3. Hash mismatch
  const badMap = urlMap();
  badMap.set(ASSETS.clip.vision.url, "tampered-bytes");
  const clipHash = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: makeFakeFetch(badMap).fetch,
    createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipHash.embedImage(new Blob(["a"])), (err) => err.clipStage === "start" && /sha256/.test(err.message));
  clipHash.dispose();

  // 4. Missing crypto.subtle
  const clipNoCrypto = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    crypto: {},
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipNoCrypto.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipNoCrypto.dispose();

  // 5. Missing Worker / worker constructor throws
  const clipNoWorker = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    Worker: undefined, idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipNoWorker.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipNoWorker.dispose();

  // 6. Worker init-ort session error
  const clipInitOrt = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: failingWorker("init-ort"), idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipInitOrt.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipInitOrt.dispose();

  // 7. Vision session creation error (init-vision)
  const clipInitVision = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: failingWorker("init-vision"), idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipInitVision.embedImage(new Blob(["a"])), (err) => err.clipStage === "start");
  clipInitVision.dispose();

  // 8. Text session creation error (init-text)
  const clipInitText = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker: failingWorker("init-text"), idleMs: 0, ...makeBlobs(),
  });
  await assert.rejects(clipInitText.embedText("hello"), (err) => err.clipStage === "start");
  clipInitText.dispose();
});

test("WO-10a R13: re-entrant embedText from onProgress at loaded=0 boots exactly one worker and one init-ort", async (t) => {
  const { caches } = makeCache();
  const { createWorker, made: workers } = makeFakeWorkers();
  const blobs = makeBlobs();
  let reentered = false;
  let textPromise = null;

  const clip = createClipWeb({
    assetBase: BASE,
    ortBase: ORT,
    files: ASSETS,
    caches,
    fetch: makeFakeFetch(urlMap()).fetch,
    createWorker,
    idleMs: 0,
    ...blobs,
    onProgress: (ev) => {
      if (!reentered && ev.loaded === 0) {
        reentered = true;
        textPromise = clip.embedText("cat");
      }
    },
  });
  t.after(() => clip.dispose());

  const imgVec1 = await clip.embedImage(new Blob(["img1"]));
  assert.ok(textPromise, "onProgress must have triggered re-entrant embedText at loaded === 0");
  const txtVec = await textPromise;
  const imgVec2 = await clip.embedImage(new Blob(["img2"]));

  assert.equal(imgVec1.length, CLIP_DIM);
  assert.equal(txtVec.length, CLIP_DIM);
  assert.equal(imgVec2.length, CLIP_DIM);
  assert.equal(workers.length, 1, "must boot exactly one worker");
  const initOrtCount = workers[0].posted.filter((m) => m.type === "init-ort").length;
  assert.equal(initOrtCount, 1, "must send init-ort exactly once");
  assert.equal(blobs.created.length, 4, "must create exactly 4 blob URLs");
});

test("WO-10a R14: joining caller gets immediate progress snapshot and subsequent events, including cross-phase boot", async (t) => {
  // 1. Same-phase join when Caller 1 passed no onProgress
  const { caches } = makeCache();
  const held = makeFakeFetch(urlMap(), { chunkSize: 4, holdUrl: ASSETS.clip.text.url });
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches,
    fetch: held.fetch, createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  t.after(() => clip.dispose());

  const req1 = clip.embedText("cat");
  for (let i = 0; i < 40 && !clip.fetches().includes(ASSETS.clip.text.url); i += 1) {
    await new Promise((r) => setTimeout(r, 2));
  }
  const joinEvents = [];
  const req2 = clip.embedText("dog", { onProgress: (ev) => joinEvents.push({ ...ev }) });
  assert.ok(joinEvents.length >= 1, "joining caller must receive immediate snapshot");
  assert.equal(joinEvents[0].phase, "text");
  assert.ok(joinEvents[0].loaded > 0 && joinEvents[0].total > 0);
  held.releaseHold();
  await Promise.all([req1, req2]);
  assert.equal(joinEvents.at(-1).loaded, joinEvents.at(-1).total);

  // 2. Cross-phase join while worker boots under vision phase (Caller 1 passed no onProgress)
  const { caches: caches2 } = makeCache();
  const ortWasmUrl = `${ORT}${ASSETS.ort.wasm.file}`;
  const held2 = makeFakeFetch(urlMap(), { chunkSize: 4, holdUrl: ortWasmUrl });
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: caches2,
    fetch: held2.fetch, createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  t.after(() => clip2.dispose());

  const visReq = clip2.embedImage(new Blob(["pic"]));
  for (let i = 0; i < 40 && !clip2.fetches().includes(ortWasmUrl); i += 1) {
    await new Promise((r) => setTimeout(r, 2));
  }
  const txtEvents = [];
  const txtReq = clip2.embedText("bird", { onProgress: (ev) => txtEvents.push({ ...ev }) });
  assert.ok(txtEvents.length >= 1, "text caller joining mid-vision-boot must get immediate snapshot");
  assert.equal(txtEvents[0].phase, "text");
  assert.ok(txtEvents[0].total > ASSETS.clip.text.bytes);
  held2.releaseHold();
  await Promise.all([visReq, txtReq]);
  assert.equal(txtEvents.at(-1).loaded, txtEvents.at(-1).total);
  for (let i = 1; i < txtEvents.length; i += 1) {
    assert.ok(txtEvents[i].loaded >= txtEvents[i - 1].loaded, "cross-phase progress must be monotonic");
  }
});

test("WO-10a R15: unreadable cache response is deleted and refetched; abort during readBody keeps signal.reason", async (t) => {
  // 1. Unreadable cached Response whose arrayBuffer() rejects
  const { caches, store, deleted } = makeCache();
  const baseOpen = caches.open.bind(caches);
  let poisoned = true;
  const badCaches = {
    async open(name) {
      const c = await baseOpen(name);
      return {
        async match(url) {
          if (poisoned && String(url) === ASSETS.clip.vision.url) {
            return {
              async arrayBuffer() { throw new Error("corrupt cache stream"); },
            };
          }
          return c.match(url);
        },
        async put(url, res) { return c.put(url, res); },
        async delete(url) {
          if (String(url) === ASSETS.clip.vision.url) poisoned = false;
          return c.delete(url);
        },
      };
    },
  };
  const fetched = [];
  const clip = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: badCaches,
    fetch: makeFakeFetch(urlMap(), { log: fetched }).fetch,
    createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
  });
  t.after(() => clip.dispose());
  const vec = await clip.embedImage(new Blob(["pic"]));
  assert.equal(vec.length, CLIP_DIM);
  assert.ok(deleted.includes(ASSETS.clip.vision.url), "unreadable cache entry must be deleted");
  assert.ok(fetched.includes(ASSETS.clip.vision.url), "unreadable cache entry must be refetched");
  assert.ok(store.has(ASSETS.clip.vision.url), "refetched entry must repopulate cache");

  // 2. Abort during readBody preserves signal.reason (e.g. dispose message, not generic AbortError)
  const map = urlMap();
  let readerStuckResolve;
  const readerStuck = new Promise((r) => { readerStuckResolve = r; });
  let abortReader;
  const fetchStream = async (url) => {
    if (String(url) === ASSETS.clip.vision.url) {
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              read() {
                readerStuckResolve();
                return new Promise((_res, rej) => { abortReader = rej; });
              },
            };
          },
        },
      };
    }
    return makeFakeFetch(map).fetch(url);
  };
  const clip2 = createClipWeb({
    assetBase: BASE, ortBase: ORT, files: ASSETS, caches: makeCache().caches,
    fetch: fetchStream, createWorker: makeFakeWorkers().createWorker, idleMs: 0, ...makeBlobs(),
    onProgress: () => {},
  });
  const pending = clip2.embedImage(new Blob(["pic"]));
  await readerStuck;
  clip2.dispose();
  // Simulate a browser stream rejecting with a generic DOMException AbortError rather than signal.reason
  abortReader(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }));
  await assert.rejects(pending, (err) => err.message === "clip engine disposed");
});
