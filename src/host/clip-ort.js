// ONNX Runtime session wrappers for MobileCLIP S0. This file does not import onnxruntime-web.
// The caller configures ort.env.wasm.wasmPaths and numThreads before opening sessions.

import { CLIP_IMAGE_SIZE } from "../model/clip/preprocess.js";
import { CLIP_DIM, normalizeVector } from "../model/clip/rank.js";

async function openSession(ort, buffer, preferWebGpu) {
  if (preferWebGpu) {
    try {
      const session = await ort.InferenceSession.create(buffer, { executionProviders: ["webgpu"] });
      return { session, backend: "webgpu" };
    } catch { /* fall through to wasm */ }
  }
  const session = await ort.InferenceSession.create(buffer, { executionProviders: ["wasm"] });
  return { session, backend: "wasm" };
}

export async function createVisionRunner(ort, visionBuffer, { preferWebGpu = true } = {}) {
  const { session, backend } = await openSession(ort, visionBuffer, preferWebGpu);
  const inputName = session.inputNames?.[0] || "pixel_values";
  const outputName = session.outputNames?.[0] || "image_embeds";
  return {
    backend,
    async runVision(pixelValues, size = CLIP_IMAGE_SIZE) {
      const tensor = new ort.Tensor("float32", pixelValues, [1, 3, size, size]);
      const out = await session.run({ [inputName]: tensor });
      const embeds = out[outputName];
      if (!embeds?.data) throw new Error(`Vision model missing output "${outputName}"`);
      return normalizeVector(embeds.data, CLIP_DIM);
    },
    async release() {
      await session.release?.();
    },
  };
}

export async function createTextRunner(ort, textBuffer, { preferWebGpu = false } = {}) {
  const { session, backend } = await openSession(ort, textBuffer, preferWebGpu);
  const inputName = session.inputNames?.[0] || "input_ids";
  const outputName = session.outputNames?.[0] || "text_embeds";
  return {
    backend,
    async runText(inputIds) {
      const bigIds = inputIds instanceof BigInt64Array
        ? inputIds
        : BigInt64Array.from(inputIds, (v) => BigInt(v));
      const tensor = new ort.Tensor("int64", bigIds, [1, bigIds.length]);
      const out = await session.run({ [inputName]: tensor });
      const embeds = out[outputName];
      if (!embeds?.data) throw new Error(`Text model missing output "${outputName}"`);
      return normalizeVector(embeds.data, CLIP_DIM);
    },
    async release() {
      await session.release?.();
    },
  };
}
