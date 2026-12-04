// src/model/clip/preprocess.js
var CLIP_IMAGE_SIZE = 256;
var CLIP_RESCALE = 1 / 255;
function requirePositiveInt(name, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`${name} must be a positive finite number (got ${value})`);
  }
  return n;
}
function clipCropGeometry(width, height, target = CLIP_IMAGE_SIZE) {
  const w = requirePositiveInt("width", width);
  const h = requirePositiveInt("height", height);
  const size = requirePositiveInt("target", target);
  let resizedWidth;
  let resizedHeight;
  if (w <= h) {
    resizedWidth = size;
    resizedHeight = Math.max(size, Math.round(h * size / w));
  } else {
    resizedHeight = size;
    resizedWidth = Math.max(size, Math.round(w * size / h));
  }
  const cropX = Math.floor((resizedWidth - size) / 2);
  const cropY = Math.floor((resizedHeight - size) / 2);
  const side = Math.min(w, h);
  const srcX = Math.floor((w - side) / 2);
  const srcY = Math.floor((h - side) / 2);
  return {
    resizedWidth,
    resizedHeight,
    cropX,
    cropY,
    cropWidth: size,
    cropHeight: size,
    srcX,
    srcY,
    srcWidth: side,
    srcHeight: side
  };
}
function rgbaToClipTensor(rgba, size = CLIP_IMAGE_SIZE) {
  const s = requirePositiveInt("size", size);
  const plane = s * s;
  const expected = plane * 4;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== expected) {
    throw new RangeError(`Expected RGBA Uint8Array/Uint8ClampedArray of length ${expected}, got ${rgba?.length ?? typeof rgba}`);
  }
  const out = new Float32Array(plane * 3);
  const gOffset = plane;
  const bOffset = plane * 2;
  for (let i = 0, p = 0; i < plane; i += 1, p += 4) {
    out[i] = rgba[p] * CLIP_RESCALE;
    out[gOffset + i] = rgba[p + 1] * CLIP_RESCALE;
    out[bOffset + i] = rgba[p + 2] * CLIP_RESCALE;
  }
  return out;
}

// src/model/clip/tokenizer.js
var CLIP_MAX_LENGTH = 77;
var SPLIT_RE = /'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;
var BYTE_LEVEL_RE = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
var BPE_CACHE_LIMIT = 4096;
function buildByteEncoder() {
  const table = new Array(256);
  const direct = new Uint8Array(256);
  for (let b = 33; b <= 126; b += 1) direct[b] = 1;
  for (let b = 161; b <= 172; b += 1) direct[b] = 1;
  for (let b = 174; b <= 255; b += 1) direct[b] = 1;
  let extra = 256;
  for (let b = 0; b < 256; b += 1) {
    table[b] = String.fromCharCode(direct[b] ? b : extra++);
  }
  return table;
}
var BYTE_TO_CHAR = buildByteEncoder();
var UTF8 = new TextEncoder();
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function buildAddedSplitRegex(tokens) {
  if (!tokens.length) return null;
  const sorted = [...tokens].sort((a, b) => b.content.length - a.content.length);
  return new RegExp(`(${sorted.map((t) => escapeRegExp(t.content)).join("|")})`, "g");
}
function normalizeText(text) {
  return String(text).normalize("NFC").replace(/\s+/g, " ").toLowerCase();
}
function byteEncodePiece(piece) {
  const bytes = UTF8.encode(piece);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += BYTE_TO_CHAR[bytes[i]];
  return out;
}
function parseTokenizerConfig(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  if (!data || typeof data !== "object" || !data.model?.vocab || !Array.isArray(data.model?.merges)) {
    throw new TypeError("Invalid CLIP tokenizer.json");
  }
  const vocab = /* @__PURE__ */ new Map();
  for (const [tok, id] of Object.entries(data.model.vocab)) vocab.set(tok, id);
  const added = Array.isArray(data.added_tokens) ? data.added_tokens : [];
  const unnormalizedAdded = [];
  const normalizedAdded = [];
  for (const entry of added) {
    if (!entry || typeof entry.content !== "string" || !Number.isInteger(entry.id)) continue;
    vocab.set(entry.content, entry.id);
    if (entry.normalized) normalizedAdded.push(entry);
    else unnormalizedAdded.push(entry);
  }
  const ranks = /* @__PURE__ */ new Map();
  const merges = data.model.merges;
  for (let i = 0; i < merges.length; i += 1) {
    const entry = merges[i];
    const key = Array.isArray(entry) ? `${entry[0]}\0${entry[1]}` : entry.replace(" ", "\0");
    if (!ranks.has(key)) ranks.set(key, i);
  }
  const endSuffix = typeof data.model.end_of_word_suffix === "string" ? data.model.end_of_word_suffix : "</w>";
  const bosToken = data.post_processor?.cls?.[0] ?? "<|startoftext|>";
  const eosToken = data.post_processor?.sep?.[0] ?? "<|endoftext|>";
  const unkToken = data.model.unk_token ?? eosToken;
  const bosId = data.post_processor?.cls?.[1] ?? vocab.get(bosToken);
  const eosId = data.post_processor?.sep?.[1] ?? vocab.get(eosToken);
  const unkId = vocab.get(unkToken) ?? eosId;
  const padId = vocab.get("!") ?? 0;
  if (!Number.isInteger(bosId) || !Number.isInteger(eosId) || !Number.isInteger(unkId)) {
    throw new Error("Missing required special token IDs in tokenizer.json");
  }
  return {
    vocab,
    ranks,
    endSuffix,
    bosId,
    eosId,
    unkId,
    padId,
    unnormalizedAdded: new Map(unnormalizedAdded.map((t) => [t.content, t.id])),
    normalizedAdded: new Map(normalizedAdded.map((t) => [t.content, t.id])),
    unnormalizedRe: buildAddedSplitRegex(unnormalizedAdded),
    normalizedRe: buildAddedSplitRegex(normalizedAdded)
  };
}
function createClipTokenizer(json) {
  const cfg = parseTokenizerConfig(json);
  const bpeCache = /* @__PURE__ */ new Map();
  function bpe(token) {
    if (!token) return [];
    const cached = bpeCache.get(token);
    if (cached) return cached;
    const word = Array.from(token);
    if (cfg.endSuffix) word[word.length - 1] += cfg.endSuffix;
    if (word.length > 1) {
      let symbols = word;
      while (symbols.length > 1) {
        let bestRank = Infinity;
        let bestPair = null;
        for (let i2 = 0; i2 < symbols.length - 1; i2 += 1) {
          const rank = cfg.ranks.get(`${symbols[i2]}\0${symbols[i2 + 1]}`);
          if (rank !== void 0 && rank < bestRank) {
            bestRank = rank;
            bestPair = [symbols[i2], symbols[i2 + 1]];
          }
        }
        if (!bestPair) break;
        const [first, second] = bestPair;
        const next = [];
        let i = 0;
        while (i < symbols.length) {
          if (i < symbols.length - 1 && symbols[i] === first && symbols[i + 1] === second) {
            next.push(first + second);
            i += 2;
          } else {
            next.push(symbols[i]);
            i += 1;
          }
        }
        symbols = next;
      }
      if (bpeCache.size >= BPE_CACHE_LIMIT) bpeCache.clear();
      bpeCache.set(token, symbols);
      return symbols;
    }
    if (bpeCache.size >= BPE_CACHE_LIMIT) bpeCache.clear();
    bpeCache.set(token, word);
    return word;
  }
  function encodeNormalizedChunk(chunk, out) {
    const pieces = chunk.match(SPLIT_RE);
    if (!pieces) return;
    for (const piece of pieces) {
      const subPieces = piece.match(BYTE_LEVEL_RE);
      if (!subPieces) continue;
      for (const sub of subPieces) {
        const byteToken = byteEncodePiece(sub);
        const tokens = bpe(byteToken);
        for (const sym of tokens) {
          const id = cfg.vocab.get(sym);
          out.push(id !== void 0 ? id : cfg.unkId);
        }
      }
    }
  }
  function encodeBody(rawText) {
    const text = rawText == null ? "" : String(rawText);
    if (!text) return [];
    const out = [];
    const outerParts = cfg.unnormalizedRe ? text.split(cfg.unnormalizedRe) : [text];
    for (const part of outerParts) {
      if (!part) continue;
      const specialId = cfg.unnormalizedAdded.get(part);
      if (specialId !== void 0) {
        out.push(specialId);
        continue;
      }
      const norm = normalizeText(part);
      const innerParts = cfg.normalizedRe ? norm.split(cfg.normalizedRe) : [norm];
      for (const inner of innerParts) {
        if (!inner) continue;
        const normSpecialId = cfg.normalizedAdded.get(inner);
        if (normSpecialId !== void 0) {
          out.push(normSpecialId);
          continue;
        }
        encodeNormalizedChunk(inner, out);
      }
    }
    return out;
  }
  function encode(text, { maxLength = CLIP_MAX_LENGTH, preserveEos = true } = {}) {
    if (!Number.isInteger(maxLength) || maxLength < 2) {
      throw new RangeError(`maxLength must be an integer >= 2 (got ${maxLength})`);
    }
    const body = encodeBody(text);
    const seq = [cfg.bosId, ...body, cfg.eosId];
    if (seq.length > maxLength) {
      seq.length = maxLength;
      if (preserveEos) seq[maxLength - 1] = cfg.eosId;
    }
    const inputIds = new Int32Array(maxLength);
    const attentionMask = new Int32Array(maxLength);
    for (let i = 0; i < seq.length; i += 1) {
      inputIds[i] = seq[i];
      attentionMask[i] = 1;
    }
    if (cfg.padId !== 0) {
      for (let i = seq.length; i < maxLength; i += 1) inputIds[i] = cfg.padId;
    }
    return { inputIds, attentionMask };
  }
  return Object.freeze({
    encode,
    maxLength: CLIP_MAX_LENGTH,
    bosId: cfg.bosId,
    eosId: cfg.eosId,
    padId: cfg.padId,
    unkId: cfg.unkId,
    vocabSize: cfg.vocab.size
  });
}

// src/model/clip/rank.js
var CLIP_DIM = 512;
function assertDim(dim) {
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new RangeError(`dim must be a positive integer (got ${dim})`);
  }
}
function normalizeVector(vec, dim = CLIP_DIM) {
  assertDim(dim);
  if (!vec || typeof vec.length !== "number") {
    throw new TypeError("vec must be an array-like of numbers");
  }
  if (vec.length !== dim) {
    throw new RangeError(`vec length (${vec.length}) must equal dim (${dim})`);
  }
  let sumSq = 0;
  for (let i = 0; i < dim; i += 1) {
    const v = vec[i];
    if (!Number.isFinite(v)) throw new RangeError(`vec[${i}] is not finite (${v})`);
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!(norm > 0) || !Number.isFinite(norm)) {
    throw new RangeError("Cannot normalize a zero-length vector");
  }
  const inv = 1 / norm;
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) out[i] = vec[i] * inv;
  return out;
}

// src/host/clip-ort.js
async function openSession(ort2, buffer, preferWebGpu) {
  if (preferWebGpu) {
    try {
      const session2 = await ort2.InferenceSession.create(buffer, { executionProviders: ["webgpu"] });
      return { session: session2, backend: "webgpu" };
    } catch {
    }
  }
  const session = await ort2.InferenceSession.create(buffer, { executionProviders: ["wasm"] });
  return { session, backend: "wasm" };
}
async function createVisionRunner(ort2, visionBuffer, { preferWebGpu = true } = {}) {
  const { session, backend } = await openSession(ort2, visionBuffer, preferWebGpu);
  const inputName = session.inputNames?.[0] || "pixel_values";
  const outputName = session.outputNames?.[0] || "image_embeds";
  return {
    backend,
    async runVision(pixelValues, size = CLIP_IMAGE_SIZE) {
      const tensor = new ort2.Tensor("float32", pixelValues, [1, 3, size, size]);
      const out = await session.run({ [inputName]: tensor });
      const embeds = out[outputName];
      if (!embeds?.data) throw new Error(`Vision model missing output "${outputName}"`);
      return normalizeVector(embeds.data, CLIP_DIM);
    },
    async release() {
      await session.release?.();
    }
  };
}
async function createTextRunner(ort2, textBuffer, { preferWebGpu = false } = {}) {
  const { session, backend } = await openSession(ort2, textBuffer, preferWebGpu);
  const inputName = session.inputNames?.[0] || "input_ids";
  const outputName = session.outputNames?.[0] || "text_embeds";
  return {
    backend,
    async runText(inputIds) {
      const bigIds = inputIds instanceof BigInt64Array ? inputIds : BigInt64Array.from(inputIds, (v) => BigInt(v));
      const tensor = new ort2.Tensor("int64", bigIds, [1, bigIds.length]);
      const out = await session.run({ [inputName]: tensor });
      const embeds = out[outputName];
      if (!embeds?.data) throw new Error(`Text model missing output "${outputName}"`);
      return normalizeVector(embeds.data, CLIP_DIM);
    },
    async release() {
      await session.release?.();
    }
  };
}

// src/host/clip-web-worker.js
var ort = null;
var visionRunner = null;
var textRunner = null;
var tokenizer = null;
var queue = [];
var aborted = /* @__PURE__ */ new Set();
var running = false;
var currentId = null;
function fail(id, error) {
  self.postMessage({ type: "error", id, message: error?.message || String(error) });
}
async function blobToTensor(blob) {
  if (typeof createImageBitmap !== "function") {
    throw new Error("createImageBitmap is not available in this worker");
  }
  if (typeof OffscreenCanvas !== "function") {
    throw new Error("OffscreenCanvas is not available in this worker");
  }
  const source = await createImageBitmap(blob);
  try {
    const geom = clipCropGeometry(source.width, source.height, CLIP_IMAGE_SIZE);
    const canvas = new OffscreenCanvas(CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D context is not available on OffscreenCanvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE);
    let resized = null;
    try {
      resized = await createImageBitmap(
        source,
        geom.srcX,
        geom.srcY,
        geom.srcWidth,
        geom.srcHeight,
        { resizeWidth: CLIP_IMAGE_SIZE, resizeHeight: CLIP_IMAGE_SIZE, resizeQuality: "medium" }
      );
    } catch {
      resized = null;
    }
    if (resized) {
      try {
        ctx.drawImage(resized, 0, 0);
      } finally {
        resized.close?.();
      }
    } else {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(
        source,
        geom.srcX,
        geom.srcY,
        geom.srcWidth,
        geom.srcHeight,
        0,
        0,
        CLIP_IMAGE_SIZE,
        CLIP_IMAGE_SIZE
      );
    }
    const pixels = ctx.getImageData(0, 0, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE).data;
    return rgbaToClipTensor(pixels, CLIP_IMAGE_SIZE);
  } finally {
    source.close?.();
  }
}
async function onInitOrt(msg) {
  if (!ort) {
    ort = await import(msg.ortUrl);
    if (ort.env?.wasm) {
      ort.env.wasm.wasmPaths = { mjs: msg.wasmMjsUrl, wasm: msg.wasmUrl };
      if (typeof crossOriginIsolated === "undefined" || !crossOriginIsolated) {
        ort.env.wasm.numThreads = 1;
      }
    }
  }
  self.postMessage({ type: "ort-ready", id: msg.id });
}
async function onInitVision(msg) {
  if (!ort) throw new Error("ORT is not initialized");
  if (!visionRunner) {
    visionRunner = await createVisionRunner(ort, msg.vision, {
      preferWebGpu: msg.preferWebGpu !== false
    });
  }
  self.postMessage({ type: "vision-ready", id: msg.id, backend: visionRunner.backend });
}
async function onInitText(msg) {
  if (!ort) throw new Error("ORT is not initialized");
  if (!tokenizer) {
    const raw = msg.tokenizer instanceof ArrayBuffer ? new TextDecoder().decode(msg.tokenizer) : msg.tokenizer;
    tokenizer = createClipTokenizer(raw);
  }
  if (!textRunner) {
    textRunner = await createTextRunner(ort, msg.text, {
      preferWebGpu: Boolean(msg.preferWebGpu)
    });
  }
  self.postMessage({ type: "text-ready", id: msg.id, backend: textRunner.backend });
}
async function onEmbedImage(msg) {
  if (!visionRunner) throw new Error("Vision model is not initialized");
  const tensor = await blobToTensor(msg.blob);
  if (aborted.delete(msg.id)) return;
  const vector = await visionRunner.runVision(tensor, CLIP_IMAGE_SIZE);
  if (aborted.delete(msg.id)) return;
  self.postMessage({ type: "embedding", id: msg.id, vector, backend: visionRunner.backend }, [vector.buffer]);
}
async function onEmbedText(msg) {
  if (!textRunner || !tokenizer) throw new Error("Text model is not initialized");
  if (aborted.delete(msg.id)) return;
  const { inputIds } = tokenizer.encode(msg.text);
  if (aborted.delete(msg.id)) return;
  const vector = await textRunner.runText(inputIds);
  if (aborted.delete(msg.id)) return;
  self.postMessage({ type: "embedding", id: msg.id, vector, backend: textRunner.backend }, [vector.buffer]);
}
async function handle(msg) {
  if (msg.type === "init-ort") return onInitOrt(msg);
  if (msg.type === "init-vision") return onInitVision(msg);
  if (msg.type === "init-text") return onInitText(msg);
  if (msg.type === "embed-image") return onEmbedImage(msg);
  if (msg.type === "embed-text") return onEmbedText(msg);
  throw new Error(`Unknown clip worker message: ${msg.type}`);
}
function dequeue() {
  const hiIdx = queue.findIndex((m) => m.type !== "embed-image");
  return queue.splice(hiIdx >= 0 ? hiIdx : 0, 1)[0];
}
async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const msg = dequeue();
      if (aborted.delete(msg.id)) continue;
      currentId = msg.id ?? null;
      try {
        await handle(msg);
      } catch (error) {
        if (!aborted.delete(msg.id)) fail(msg.id, error);
      } finally {
        aborted.delete(msg.id);
        currentId = null;
      }
    }
  } finally {
    running = false;
  }
}
self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "abort") {
    let removed = false;
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      if (queue[i].id === msg.id) {
        queue.splice(i, 1);
        removed = true;
      }
    }
    if (!removed && currentId === msg.id) aborted.add(msg.id);
    return;
  }
  queue.push(msg);
  drain();
};
