// Module worker for MobileCLIP S0. The page thread does no pixel work and holds no model sessions.
// Started from a blob URL of the SHA-checked bundle (a Pages URL is cross-origin on roamresearch.com).
// ORT is imported from a blob URL the page already verified. Vision and text sessions load lazily.

import { CLIP_IMAGE_SIZE, clipCropGeometry, rgbaToClipTensor } from "../model/clip/preprocess.js";
import { createClipTokenizer } from "../model/clip/tokenizer.js";
import { createTextRunner, createVisionRunner } from "./clip-ort.js";

let ort = null;
let visionRunner = null;
let textRunner = null;
let tokenizer = null;
const queue = [];
const aborted = new Set();
let running = false;
let currentId = null;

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
        { resizeWidth: CLIP_IMAGE_SIZE, resizeHeight: CLIP_IMAGE_SIZE, resizeQuality: "medium" },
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
        CLIP_IMAGE_SIZE,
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
      preferWebGpu: msg.preferWebGpu !== false,
    });
  }
  self.postMessage({ type: "vision-ready", id: msg.id, backend: visionRunner.backend });
}

async function onInitText(msg) {
  if (!ort) throw new Error("ORT is not initialized");
  if (!tokenizer) {
    const raw = msg.tokenizer instanceof ArrayBuffer
      ? new TextDecoder().decode(msg.tokenizer)
      : msg.tokenizer;
    tokenizer = createClipTokenizer(raw);
  }
  if (!textRunner) {
    textRunner = await createTextRunner(ort, msg.text, {
      preferWebGpu: Boolean(msg.preferWebGpu),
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
