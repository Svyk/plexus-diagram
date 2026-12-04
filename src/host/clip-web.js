// On-device MobileCLIP S0 engine. Constructing it and calling cached() fetch nothing.
// Vision loads on the first embedImage(); text + tokenizer load only on the first embedText().
// Every downloaded asset is SHA-256 and byte-length verified and stored in Cache Storage.

import {
  CACHE_NAME,
  CLIP_FILES,
  CLIP_MODEL_INFO,
  ORT_ASYNCIFY_FILES,
  ORT_BASE,
  ORT_FILES,
  PAGES_ORIGIN,
  joinUrl,
} from "../model/clip/manifest.js";
import { nearestRows, topRows } from "../model/clip/rank.js";
import { CLIP_WORKER } from "../model/clip/worker-asset.js";

export function clipModelInfo() { return CLIP_MODEL_INFO; }
export function clipRank() { return { topRows, nearestRows }; }

function markStartError(error) {
  if (error && typeof error === "object") {
    if (error.name === "AbortError") return error;
    if (error.clipStage === "start") return error;
    try {
      error.clipStage = "start";
      if (error.clipStage === "start") return error;
    } catch { /* frozen or read-only */ }
    const wrapped = new Error(error.message || String(error));
    wrapped.clipStage = "start";
    wrapped.cause = error;
    return wrapped;
  }
  const wrapped = new Error(String(error || "clip start failed"));
  wrapped.clipStage = "start";
  return wrapped;
}

const DEFAULT_IDLE_MS = 60_000;

function abortError(message = "clip aborted") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : abortError();
  }
}

async function sha256Hex(cryptoImpl, buffer) {
  if (!cryptoImpl?.subtle || typeof cryptoImpl.subtle.digest !== "function") {
    throw markStartError(new Error("Web Crypto SHA-256 is not available"));
  }
  const digest = await cryptoImpl.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readBody(res, onBytes, signal) {
  const reader = onBytes && res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
  if (!reader) {
    throwIfAborted(signal);
    const buf = await res.arrayBuffer();
    throwIfAborted(signal);
    onBytes?.(buf.byteLength);
    return buf;
  }
  const parts = [];
  let size = 0;
  for (;;) {
    throwIfAborted(signal);
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    onBytes(size);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out.buffer;
}

export function createClipWeb({
  assetBase = PAGES_ORIGIN,
  ortBase = ORT_BASE,
  fetch: fetchImpl = globalThis.fetch?.bind(globalThis),
  caches: cachesImpl = globalThis.caches,
  crypto: cryptoImpl = globalThis.crypto,
  createWorker = null,
  Worker: WorkerImpl = globalThis.Worker,
  createObjectURL = (blob) => URL.createObjectURL(blob),
  revokeObjectURL = (url) => URL.revokeObjectURL(url),
  now = () => Date.now(),
  onProgress = null,
  idleMs = DEFAULT_IDLE_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  workerUrl = null,
  files = null,
  visionWebGpu = true,
  textWebGpu = false,
  gpu = globalThis.navigator?.gpu ?? null,
} = {}) {
  const ortWasmFiles = files?.ort || ORT_FILES;
  const ortGpuFiles = files?.ortAsyncify || (files?.ort ? files.ort : ORT_ASYNCIFY_FILES);
  const clipFiles = files?.clip || CLIP_FILES;
  const workerFile = files?.worker || CLIP_WORKER;
  const spawnWorker = typeof createWorker === "function"
    ? createWorker
    : (url, options) => {
        if (typeof WorkerImpl !== "function") throw new Error("Worker is not available");
        return new WorkerImpl(url, options);
      };

  const fetched = [];
  let disposed = false;
  let activeRequests = 0;
  let idleTimer = null;
  let lastUsedAt = 0;
  let runtime = null;
  let generation = 0;
  let gpuProbe = null;

  async function resolveUseWebGpu() {
    if (!visionWebGpu) return false;
    if (gpuProbe === null) {
      gpuProbe = (async () => {
        if (!gpu || typeof gpu.requestAdapter !== "function") return false;
        try {
          const adapter = await gpu.requestAdapter();
          return Boolean(adapter);
        } catch {
          return false;
        }
      })();
    }
    return gpuProbe;
  }

  function ortFilesFor(useWebGpu) {
    return useWebGpu ? ortGpuFiles : ortWasmFiles;
  }

  function workerAssetUrl() {
    return joinUrl(assetBase, `assets/clip/${workerFile.file}`);
  }

  function ortAssetUrl(spec) {
    return joinUrl(ortBase, spec.file);
  }

  async function openCache() {
    if (!cachesImpl || typeof cachesImpl.open !== "function") return null;
    try { return await cachesImpl.open(CACHE_NAME); } catch { return null; }
  }

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimer(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleTimer() {
    clearIdleTimer();
    if (!runtime || activeRequests > 0 || runtime.loadingCount > 0 || disposed) return;
    if (!(idleMs > 0) || !Number.isFinite(idleMs)) return;
    lastUsedAt = now();
    const myGen = generation;
    idleTimer = setTimer(() => {
      idleTimer = null;
      if (myGen !== generation || activeRequests > 0 || (runtime && runtime.loadingCount > 0)) return;
      terminateRuntime(null);
    }, idleMs);
  }

  function revokeAll(urls) {
    if (!urls) return;
    for (const url of urls) {
      if (!url) continue;
      try { revokeObjectURL?.(url); } catch { /* ignore */ }
    }
  }

  function terminateRuntime(rejectError) {
    clearIdleTimer();
    const current = runtime;
    runtime = null;
    generation += 1;
    if (!current) return;
    const err = rejectError || abortError();
    current.fatalError = err;
    for (const waiter of current.pending.values()) waiter.reject(err);
    current.pending.clear();
    try { current.runController.abort(err); } catch { /* ignore */ }
    if (current.worker) {
      current.worker.onmessage = null;
      current.worker.onerror = null;
      try { current.worker.terminate?.(); } catch { /* ignore */ }
    }
    revokeAll(current.urls);
  }

  async function loadVerified(url, expect, signal, onBytes = null) {
    throwIfAborted(signal);
    const cache = await openCache();
    if (cache) {
      let hit = null;
      try { hit = await cache.match(url); } catch { hit = null; }
      if (hit) {
        const buf = await hit.arrayBuffer();
        throwIfAborted(signal);
        const hash = await sha256Hex(cryptoImpl, buf);
        if (hash === expect.sha256 && buf.byteLength === expect.bytes) {
          onBytes?.(buf.byteLength);
          return buf;
        }
        try { await cache.delete?.(url); } catch { /* ignore */ }
      }
    }
    if (typeof fetchImpl !== "function") throw markStartError(new Error("fetch is not available"));
    fetched.push(url);
    const init = { redirect: "follow" };
    if (signal) init.signal = signal;
    let res;
    try {
      res = await fetchImpl(url, init);
    } catch (error) {
      if (signal?.aborted && signal.reason instanceof Error) throw signal.reason;
      throw markStartError(error);
    }
    if (!res?.ok) throw markStartError(new Error(`fetch failed ${res?.status || ""} ${url}`.trim()));
    const buf = await readBody(res, onBytes, signal);
    throwIfAborted(signal);
    const hash = await sha256Hex(cryptoImpl, buf);
    if (buf.byteLength !== expect.bytes || hash !== expect.sha256) {
      throw markStartError(new Error(`sha256 mismatch for ${url}`));
    }
    if (cache) {
      try {
        await cache.put(url, new Response(buf, { headers: { "content-type": "application/octet-stream" } }));
      } catch { /* quota or private mode */ }
    }
    return buf;
  }

  function addProgressListener(rt, phase, fn, signal) {
    if (typeof fn !== "function" || signal?.aborted) return () => {};
    const set = rt?.listeners?.[phase];
    if (!set) return () => {};
    const entry = { fn };
    set.add(entry);
    const remove = () => {
      set.delete(entry);
      signal?.removeEventListener?.("abort", remove);
    };
    signal?.addEventListener?.("abort", remove, { once: true });
    return remove;
  }

  function hasProgressListener(rt, phase) {
    return typeof onProgress === "function" || (rt?.listeners?.[phase]?.size ?? 0) > 0;
  }

  function emitProgress(rt, phase, loaded, total) {
    const clamped = Math.min(total, Math.max(0, loaded));
    const event = { phase, loaded: clamped, total };
    const called = new Set();
    if (typeof onProgress === "function") {
      called.add(onProgress);
      onProgress(event);
    }
    const set = rt?.listeners?.[phase];
    if (set) {
      for (const entry of [...set]) {
        if (called.has(entry.fn)) continue;
        called.add(entry.fn);
        entry.fn(event);
      }
    }
  }

  // Inspect Cache Storage without any network traffic or worker boot.
  async function cached() {
    const useWebGpu = await resolveUseWebGpu();
    const activeOrt = ortFilesFor(useWebGpu);
    const entries = {
      ortMjs: { url: ortAssetUrl(activeOrt.mjs), bytes: activeOrt.mjs.bytes },
      ortWasmMjs: { url: ortAssetUrl(activeOrt.wasmMjs), bytes: activeOrt.wasmMjs.bytes },
      ortWasm: { url: ortAssetUrl(activeOrt.wasm), bytes: activeOrt.wasm.bytes },
      worker: { url: workerUrl || workerAssetUrl(), bytes: workerUrl ? 0 : workerFile.bytes, skipped: Boolean(workerUrl) },
      vision: { url: clipFiles.vision.url, bytes: clipFiles.vision.bytes },
      text: { url: clipFiles.text.url, bytes: clipFiles.text.bytes },
      tokenizer: { url: clipFiles.tokenizer.url, bytes: clipFiles.tokenizer.bytes },
    };
    const cache = await openCache();
    const status = {};
    for (const [key, item] of Object.entries(entries)) {
      let hit = false;
      if (item.skipped) {
        hit = true;
      } else if (cache) {
        try { hit = Boolean(await cache.match(item.url)); } catch { hit = false; }
      }
      status[key] = { cached: hit, bytes: item.bytes };
    }
    const baseKeys = ["ortMjs", "ortWasmMjs", "ortWasm", "worker"];
    const visionKeys = [...baseKeys, "vision"];
    const textKeys = [...baseKeys, "text", "tokenizer"];
    const allKeys = [...baseKeys, "vision", "text", "tokenizer"];
    const missingFor = (keys) => keys.reduce((n, k) => n + (status[k].cached ? 0 : status[k].bytes), 0);
    const totalBytes = allKeys.reduce((n, k) => n + status[k].bytes, 0);
    const visionMissingBytes = missingFor(visionKeys);
    const textMissingBytes = missingFor(textKeys);
    const missingBytes = missingFor(allKeys);
    return {
      files: status,
      visionReady: visionMissingBytes === 0,
      textReady: textMissingBytes === 0,
      allReady: missingBytes === 0,
      missingBytes,
      visionMissingBytes,
      textMissingBytes,
      totalBytes,
    };
  }

  function rpc(rt, msg, transfers, signal) {
    if (signal?.aborted) {
      return Promise.reject(signal.reason instanceof Error ? signal.reason : abortError());
    }
    if (rt.runController.signal.aborted || rt !== runtime || !rt.worker) {
      return Promise.reject(rt.fatalError || (rt.runController.signal.reason instanceof Error ? rt.runController.signal.reason : abortError()));
    }
    const id = ++rt.seq;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener?.("abort", onCallAbort);
        rt.runController.signal.removeEventListener("abort", onRunAbort);
      };
      const onCallAbort = () => {
        if (!rt.pending.has(id)) return;
        rt.pending.delete(id);
        cleanup();
        if (!rt.runController.signal.aborted && rt.worker) {
          try { rt.worker.postMessage({ type: "abort", id }); } catch { /* ignore */ }
        }
        reject(signal?.reason instanceof Error ? signal.reason : abortError());
      };
      const onRunAbort = () => {
        if (!rt.pending.has(id)) return;
        rt.pending.delete(id);
        cleanup();
        reject(rt.fatalError || (rt.runController.signal.reason instanceof Error ? rt.runController.signal.reason : abortError()));
      };
      rt.pending.set(id, {
        resolve(val) { cleanup(); resolve(val); },
        reject(err) { cleanup(); reject(err); },
      });
      signal?.addEventListener?.("abort", onCallAbort, { once: true });
      rt.runController.signal.addEventListener("abort", onRunAbort, { once: true });
      try {
        rt.worker.postMessage({ ...msg, id }, transfers || []);
      } catch (error) {
        rt.pending.delete(id);
        cleanup();
        reject(error);
      }
    });
  }

  function ensureRuntime() {
    if (!runtime) {
      runtime = {
        worker: null,
        urls: [],
        pending: new Map(),
        seq: 0,
        visionReady: false,
        textReady: false,
        visionBackend: null,
        textBackend: null,
        useWebGpu: null,
        bootPromise: null,
        visionPromise: null,
        textPromise: null,
        runController: new AbortController(),
        fatalError: null,
        loadingCount: 0,
        listeners: { vision: new Set(), text: new Set() },
      };
    }
    return runtime;
  }

  function bootAssetsList(activeOrt) {
    const list = [
      { key: "ortMjs", url: ortAssetUrl(activeOrt.mjs), spec: activeOrt.mjs },
      { key: "wasmMjs", url: ortAssetUrl(activeOrt.wasmMjs), spec: activeOrt.wasmMjs },
      { key: "wasm", url: ortAssetUrl(activeOrt.wasm), spec: activeOrt.wasm },
    ];
    if (!workerUrl) {
      list.push({ key: "worker", url: workerAssetUrl(), spec: workerFile });
    }
    return list;
  }

  function ensureWorkerBooted(rt, phase, extraItems) {
    if (rt.bootPromise) return rt.bootPromise;

    const myGen = generation;
    const bootSignal = rt.runController.signal;

    rt.loadingCount += 1;
    clearIdleTimer();
    const p = (async () => {
      try {
        const useWebGpu = await resolveUseWebGpu();
        throwIfAborted(bootSignal);
        if (myGen !== generation || rt !== runtime) throw rt.fatalError || abortError();
        rt.useWebGpu = useWebGpu;
        const bootItems = bootAssetsList(ortFilesFor(useWebGpu));
        const allItems = [...bootItems, ...extraItems];
        const total = allItems.reduce((n, item) => n + item.spec.bytes, 0);

        let done = 0;
        const loaded = {};
        emitProgress(rt, phase, 0, total);
        for (const item of bootItems) {
          const onBytes = hasProgressListener(rt, phase)
            ? (n) => emitProgress(rt, phase, done + Math.min(item.spec.bytes, n), total)
            : null;
          loaded[item.key] = await loadVerified(item.url, item.spec, bootSignal, onBytes);
          done += item.spec.bytes;
          emitProgress(rt, phase, done, total);
        }

        throwIfAborted(bootSignal);
        if (myGen !== generation || rt !== runtime) throw rt.fatalError || abortError();

        const scriptUrl = workerUrl || createObjectURL(new Blob([loaded.worker], { type: "text/javascript" }));
        const ortUrl = createObjectURL(new Blob([loaded.ortMjs], { type: "text/javascript" }));
        const wasmMjsUrl = createObjectURL(new Blob([loaded.wasmMjs], { type: "text/javascript" }));
        const wasmUrl = createObjectURL(new Blob([loaded.wasm], { type: "application/wasm" }));
        rt.urls = workerUrl ? [ortUrl, wasmMjsUrl, wasmUrl] : [scriptUrl, ortUrl, wasmMjsUrl, wasmUrl];

        const worker = spawnWorker(scriptUrl, { type: "module" });
        rt.worker = worker;
        worker.onmessage = (ev) => {
          const msg = ev.data || {};
          const waiter = rt.pending.get(msg.id);
          if (!waiter) return;
          rt.pending.delete(msg.id);
          if (msg.type === "error") waiter.reject(new Error(msg.message || "clip worker error"));
          else waiter.resolve(msg);
        };
        worker.onerror = (ev) => {
          const raw = new Error(ev?.message || "clip worker failed");
          const err = rt.loadingCount > 0 ? markStartError(raw) : Object.assign(raw, { fatal: true });
          if (rt === runtime) terminateRuntime(err);
        };

        await rpc(rt, { type: "init-ort", ortUrl, wasmMjsUrl, wasmUrl }, undefined, bootSignal);
        return { done, total };
      } catch (error) {
        const marked = markStartError(error);
        if (rt === runtime) terminateRuntime(marked);
        throw marked;
      } finally {
        rt.loadingCount = Math.max(0, rt.loadingCount - 1);
        if (rt === runtime) scheduleIdleTimer();
      }
    })();
    p.catch(() => {});
    rt.bootPromise = p;
    return p;
  }

  async function ensureVision(signal, callProgress) {
    throwIfAborted(signal);
    const rt = ensureRuntime();
    if (rt.visionReady) return rt;
    const unsub = addProgressListener(rt, "vision", callProgress, signal);
    try {
      if (rt.visionPromise) {
        await waitWithSignal(rt.visionPromise, signal);
        return rt;
      }

      const visionItem = { key: "vision", url: clipFiles.vision.url, spec: clipFiles.vision };
      const needBoot = !rt.bootPromise;
      const runSignal = rt.runController.signal;
      rt.loadingCount += 1;
      clearIdleTimer();
      const p = (async () => {
        try {
          let baseDone = 0;
          let total = visionItem.spec.bytes;
          if (needBoot) {
            const progress = await ensureWorkerBooted(rt, "vision", [visionItem]);
            baseDone = progress.done;
            total = progress.total;
          } else {
            await rt.bootPromise;
            emitProgress(rt, "vision", 0, total);
          }
          const onBytes = hasProgressListener(rt, "vision")
            ? (n) => emitProgress(rt, "vision", baseDone + Math.min(visionItem.spec.bytes, n), total)
            : null;
          const visionBuf = await loadVerified(visionItem.url, visionItem.spec, runSignal, onBytes);
          emitProgress(rt, "vision", baseDone + visionItem.spec.bytes, total);

          const reply = await rpc(rt, { type: "init-vision", vision: visionBuf, preferWebGpu: Boolean(rt.useWebGpu) }, [visionBuf], runSignal);
          rt.visionBackend = reply.backend || null;
          rt.visionReady = true;
        } catch (error) {
          const marked = markStartError(error);
          if (rt === runtime) rt.visionPromise = null;
          throw marked;
        } finally {
          rt.loadingCount = Math.max(0, rt.loadingCount - 1);
          if (rt === runtime) scheduleIdleTimer();
        }
      })();
      p.catch(() => {});
      rt.visionPromise = p;
      await waitWithSignal(p, signal);
      return rt;
    } finally {
      unsub();
    }
  }

  async function ensureText(signal, callProgress) {
    throwIfAborted(signal);
    const rt = ensureRuntime();
    if (rt.textReady) return rt;
    const unsub = addProgressListener(rt, "text", callProgress, signal);
    try {
      if (rt.textPromise) {
        await waitWithSignal(rt.textPromise, signal);
        return rt;
      }

      const textItems = [
        { key: "text", url: clipFiles.text.url, spec: clipFiles.text },
        { key: "tokenizer", url: clipFiles.tokenizer.url, spec: clipFiles.tokenizer },
      ];
      const needBoot = !rt.bootPromise;
      const runSignal = rt.runController.signal;
      rt.loadingCount += 1;
      clearIdleTimer();
      const p = (async () => {
        try {
          let baseDone = 0;
          let total = textItems.reduce((n, it) => n + it.spec.bytes, 0);
          if (needBoot) {
            const progress = await ensureWorkerBooted(rt, "text", textItems);
            baseDone = progress.done;
            total = progress.total;
          } else {
            await rt.bootPromise;
            emitProgress(rt, "text", 0, total);
          }
          const loaded = {};
          let done = baseDone;
          for (const item of textItems) {
            const onBytes = hasProgressListener(rt, "text")
              ? (n) => emitProgress(rt, "text", done + Math.min(item.spec.bytes, n), total)
              : null;
            loaded[item.key] = await loadVerified(item.url, item.spec, runSignal, onBytes);
            done += item.spec.bytes;
            emitProgress(rt, "text", done, total);
          }

          const reply = await rpc(
            rt,
            { type: "init-text", text: loaded.text, tokenizer: loaded.tokenizer, preferWebGpu: textWebGpu },
            [loaded.text, loaded.tokenizer],
            runSignal,
          );
          rt.textBackend = reply.backend || null;
          rt.textReady = true;
        } catch (error) {
          const marked = markStartError(error);
          if (rt === runtime) rt.textPromise = null;
          throw marked;
        } finally {
          rt.loadingCount = Math.max(0, rt.loadingCount - 1);
          if (rt === runtime) scheduleIdleTimer();
        }
      })();
      p.catch(() => {});
      rt.textPromise = p;
      await waitWithSignal(p, signal);
      return rt;
    } finally {
      unsub();
    }
  }

  function waitWithSignal(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) {
      return Promise.reject(signal.reason instanceof Error ? signal.reason : abortError());
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : abortError());
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
        (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
      );
    });
  }

  async function withRequest(fn) {
    if (disposed) throw new Error("clip engine disposed");
    clearIdleTimer();
    activeRequests += 1;
    try {
      return await fn();
    } finally {
      activeRequests = Math.max(0, activeRequests - 1);
      scheduleIdleTimer();
    }
  }

  async function embedImage(blob, { signal = null, onProgress: callProgress = null } = {}) {
    throwIfAborted(signal);
    if (!blob) throw new TypeError("embedImage requires a Blob");
    return withRequest(async () => {
      const rt = await ensureVision(signal, callProgress);
      const reply = await rpc(rt, { type: "embed-image", blob }, undefined, signal);
      return reply.vector instanceof Float32Array ? reply.vector : new Float32Array(reply.vector);
    });
  }

  async function embedText(text, { signal = null, onProgress: callProgress = null } = {}) {
    throwIfAborted(signal);
    if (typeof text !== "string") throw new TypeError("embedText requires a string");
    return withRequest(async () => {
      const rt = await ensureText(signal, callProgress);
      const reply = await rpc(rt, { type: "embed-text", text }, undefined, signal);
      return reply.vector instanceof Float32Array ? reply.vector : new Float32Array(reply.vector);
    });
  }

  function cancel() {
    terminateRuntime(abortError());
  }

  function dispose() {
    disposed = true;
    terminateRuntime(abortError("clip engine disposed"));
  }

  return {
    info: CLIP_MODEL_INFO,
    cached,
    embedImage,
    embedText,
    cancel,
    dispose,
    backends: () => ({
      vision: runtime?.visionBackend ?? null,
      text: runtime?.textBackend ?? null,
    }),
    fetches: () => fetched.slice(),
    lastUsedAt: () => lastUsedAt,
  };
}

let sharedClip = null;
let sharedClipRefs = 0;

// One per window: board views share the worker and loaded sessions, counted by active users.
export function sharedClipEngine(options) {
  if (!sharedClip) sharedClip = createClipWeb(options);
  return sharedClip;
}

export function acquireSharedClipEngine(options) {
  const engine = sharedClipEngine(options);
  sharedClipRefs += 1;
  let released = false;
  return {
    engine,
    release() {
      if (released) return;
      released = true;
      sharedClipRefs = Math.max(0, sharedClipRefs - 1);
      if (sharedClipRefs === 0 && sharedClip) {
        const old = sharedClip;
        sharedClip = null;
        try { old.dispose(); } catch { /* gone */ }
      }
    },
  };
}

export function cancelSharedClipEngine() {
  try { sharedClip?.cancel?.(); } catch { /* gone */ }
}

export function disposeSharedClipEngine() {
  sharedClipRefs = 0;
  if (!sharedClip) return;
  const old = sharedClip;
  sharedClip = null;
  try { old.dispose(); } catch { /* gone */ }
}
