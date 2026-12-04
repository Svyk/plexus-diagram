import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";

import { CLIP_IMAGE_SIZE, resizeAndCropRgba, rgbaToClipTensor } from "../src/model/clip/preprocess.js";
import { CLIP_DIM, cosineSimilarity, normalizeVector, topRows } from "../src/model/clip/rank.js";
import { createClipTokenizer } from "../src/model/clip/tokenizer.js";

const MODELS_DIR = process.env.PXD_CLIP_MODELS ? resolve(process.env.PXD_CLIP_MODELS) : "";
const FIXTURES_DIR = resolve(process.env.PXD_CLIP_FIXTURES || resolve(homedir(), "wo/pxd-images/fixtures"));
const VEC_REF = JSON.parse(readFileSync(new URL("./fixtures/clip-vectors-ref.json", import.meta.url), "utf8"));

function decodeB64Float32(b64) {
  const buf = Buffer.from(b64, "base64");
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

// Decode a JPEG/PNG on disk to raw RGBA using macOS sips -> uncompressed BMP (no npm dependency).
function decodeImageToRgba(imagePath) {
  const dir = mkdtempSync(resolve(tmpdir(), "pxd-clip-bmp-"));
  const outPath = resolve(dir, "img.bmp");
  try {
    execFileSync("sips", ["-s", "format", "bmp", imagePath, "--out", outPath], { stdio: "ignore" });
    const buf = readFileSync(outPath);
    assert.equal(buf.toString("ascii", 0, 2), "BM");
    const dataOffset = buf.readUInt32LE(10);
    const width = buf.readInt32LE(18);
    const rawHeight = buf.readInt32LE(22);
    const topDown = rawHeight < 0;
    const height = Math.abs(rawHeight);
    const bpp = buf.readUInt16LE(28);
    assert.ok(bpp === 24 || bpp === 32, `unexpected BMP bpp ${bpp}`);
    const bytesPerPixel = bpp / 8;
    const stride = Math.ceil((width * bytesPerPixel) / 4) * 4;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const srcY = topDown ? y : height - 1 - y;
      const rowOff = dataOffset + srcY * stride;
      for (let x = 0; x < width; x += 1) {
        const sp = rowOff + x * bytesPerPixel;
        const dp = (y * width + x) * 4;
        rgba[dp] = buf[sp + 2];     // R
        rgba[dp + 1] = buf[sp + 1]; // G
        rgba[dp + 2] = buf[sp];     // B
        rgba[dp + 3] = 255;         // A
      }
    }
    return { rgba, width, height };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("MobileCLIP S0 ONNX text, vision, and retrieval checks (gated by PXD_CLIP_MODELS)", { skip: !MODELS_DIR }, async () => {
  const ort = (await import("onnxruntime-node")).default;
  const tokJson = JSON.parse(readFileSync(resolve(MODELS_DIR, "tokenizer.json"), "utf8"));
  const tokenizer = createClipTokenizer(tokJson);
  const textSession = await ort.InferenceSession.create(resolve(MODELS_DIR, "text_model_quantized.onnx"));
  const visionSession = await ort.InferenceSession.create(resolve(MODELS_DIR, "vision_model.onnx"));

  // 1. Text vectors: cosine >= 0.999 against transformers.js reference on >= 20 texts
  assert.ok(VEC_REF.texts.length >= 20, `expected >= 20 reference texts, got ${VEC_REF.texts.length}`);
  const ourTextVecs = new Map();
  let minTextCos = 1;
  for (const item of VEC_REF.texts) {
    const { inputIds } = tokenizer.encode(item.text);
    const bigIds = BigInt64Array.from(inputIds, (v) => BigInt(v));
    const out = await textSession.run({ input_ids: new ort.Tensor("int64", bigIds, [1, bigIds.length]) });
    const vec = normalizeVector(out.text_embeds.data, CLIP_DIM);
    ourTextVecs.set(item.text, vec);
    const cos = cosineSimilarity(vec, decodeB64Float32(item.vecB64), CLIP_DIM);
    if (cos < minTextCos) minTextCos = cos;
    assert.ok(cos >= 0.999, `text cosine ${cos.toFixed(6)} < 0.999 for ${JSON.stringify(item.text)}`);
  }

  // 2. Picture vectors: cosine >= 0.98 against transformers.js reference on >= 8 pictures (all 13!)
  assert.ok(VEC_REF.images.length >= 12, `expected >= 12 reference images, got ${VEC_REF.images.length}`);
  const imageMatrix = new Float32Array(VEC_REF.images.length * CLIP_DIM);
  let minImageCos = 1;
  for (let i = 0; i < VEC_REF.images.length; i += 1) {
    const item = VEC_REF.images[i];
    const { rgba, width, height } = decodeImageToRgba(resolve(FIXTURES_DIR, item.file));
    const cropped = resizeAndCropRgba(rgba, width, height, CLIP_IMAGE_SIZE);
    const tensor = rgbaToClipTensor(cropped, CLIP_IMAGE_SIZE);
    const out = await visionSession.run({ pixel_values: new ort.Tensor("float32", tensor, [1, 3, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE]) });
    const vec = normalizeVector(out.image_embeds.data, CLIP_DIM);
    imageMatrix.set(vec, i * CLIP_DIM);
    const cos = cosineSimilarity(vec, decodeB64Float32(item.vecB64), CLIP_DIM);
    if (cos < minImageCos) minImageCos = cos;
    assert.ok(cos >= 0.98, `image cosine ${cos.toFixed(6)} < 0.98 for ${item.file}`);
  }

  // 3. Retrieval: on >= 12 distinct pictures with one caption each, right picture ranks first >= 90%
  let top1Hits = 0;
  for (let i = 0; i < VEC_REF.images.length; i += 1) {
    const item = VEC_REF.images[i];
    const query = ourTextVecs.get(item.caption);
    assert.ok(query, `missing text vector for caption ${item.caption}`);
    const ranked = topRows(imageMatrix, query, { k: 3 });
    if (ranked[0].index === i) top1Hits += 1;
  }
  const accuracy = top1Hits / VEC_REF.images.length;
  process.stderr.write(
    `[clip-model] texts=${VEC_REF.texts.length} minTextCos=${minTextCos.toFixed(6)} `
    + `images=${VEC_REF.images.length} minImageCos=${minImageCos.toFixed(6)} `
    + `top1=${top1Hits}/${VEC_REF.images.length} (${(accuracy * 100).toFixed(1)}%)\n`,
  );
  assert.ok(accuracy >= 0.9, `retrieval top-1 accuracy ${(accuracy * 100).toFixed(1)}% < 90%`);
});
