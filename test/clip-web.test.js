import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createClipWeb } from "../src/host/clip-web.js";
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
  return {
    store,
    caches: {
      async open() {
        return {
          async match(url) {
            return store.has(String(url)) ? new Response(store.get(String(url)).slice(0)) : null;
          },
          async put(url, res) {
            store.set(String(url), await res.arrayBuffer());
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
