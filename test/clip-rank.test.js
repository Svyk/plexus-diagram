import assert from "node:assert/strict";
import { test } from "node:test";

import { CLIP_FILES, CLIP_LICENCE, CLIP_MODEL_INFO } from "../src/model/clip/manifest.js";
import { CLIP_IMAGE_SIZE, clipCropGeometry, resizeAndCropRgba, rgbaToClipTensor } from "../src/model/clip/preprocess.js";
import { CLIP_DIM, cosineSimilarity, nearestRows, normalizeMatrix, normalizeVector, topRows } from "../src/model/clip/rank.js";

test("manifest pins MobileCLIP S0 metadata, hashes, byte lengths, and licence", () => {
  assert.equal(CLIP_MODEL_INFO.id, "Xenova/mobileclip_s0");
  assert.equal(CLIP_MODEL_INFO.revision, "757d59c9c6870a76a4b0306f05f5061bca15c39f");
  assert.equal(CLIP_MODEL_INFO.dim, 512);
  assert.equal(CLIP_MODEL_INFO.vision, "fp32");
  assert.equal(CLIP_MODEL_INFO.text, "q8");
  assert.ok(CLIP_MODEL_INFO.key.includes(CLIP_MODEL_INFO.revision));
  assert.ok(CLIP_MODEL_INFO.key.includes("fp32"));
  assert.ok(CLIP_MODEL_INFO.key.includes("q8"));
  assert.ok(CLIP_MODEL_INFO.key.includes("512"));
  assert.ok(CLIP_LICENCE.note.includes("Apple"));

  for (const [name, spec] of Object.entries(CLIP_FILES)) {
    assert.match(spec.sha256, /^[0-9a-f]{64}$/, `${name} sha256`);
    assert.ok(Number.isInteger(spec.bytes) && spec.bytes > 0, `${name} bytes`);
    assert.ok(spec.url.startsWith("https://huggingface.co/Xenova/mobileclip_s0/resolve/"), `${name} url`);
  }
  assert.equal(CLIP_FILES.vision.bytes, 45543630);
  assert.equal(CLIP_FILES.text.bytes, 42799238);
  assert.equal(CLIP_FILES.tokenizer.bytes, 2224081);
});

test("clipCropGeometry handles square, landscape, portrait, and invalid sizes", () => {
  assert.deepEqual(clipCropGeometry(512, 512), {
    resizedWidth: 256, resizedHeight: 256,
    cropX: 0, cropY: 0, cropWidth: 256, cropHeight: 256,
    srcX: 0, srcY: 0, srcWidth: 512, srcHeight: 512,
  });
  assert.deepEqual(clipCropGeometry(1000, 500), {
    resizedWidth: 512, resizedHeight: 256,
    cropX: 128, cropY: 0, cropWidth: 256, cropHeight: 256,
    srcX: 250, srcY: 0, srcWidth: 500, srcHeight: 500,
  });
  assert.deepEqual(clipCropGeometry(300, 600), {
    resizedWidth: 256, resizedHeight: 512,
    cropX: 0, cropY: 128, cropWidth: 256, cropHeight: 256,
    srcX: 0, srcY: 150, srcWidth: 300, srcHeight: 300,
  });
  assert.throws(() => clipCropGeometry(0, 100), RangeError);
  assert.throws(() => clipCropGeometry(100, -5), RangeError);
  assert.throws(() => clipCropGeometry(NaN, 100), RangeError);
});

test("rgbaToClipTensor converts RGBA crop to CHW RGB float32 scaled by 1/255", () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 128, 42,
    0, 255, 64, 0,
    51, 102, 153, 255,
    10, 20, 30, 128,
  ]);
  const tensor = rgbaToClipTensor(rgba, 2);
  assert.equal(tensor.length, 3 * 2 * 2);
  // R plane
  assert.ok(Math.abs(tensor[0] - 1) < 1e-6);
  assert.ok(Math.abs(tensor[1] - 0) < 1e-6);
  assert.ok(Math.abs(tensor[2] - 51 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[3] - 10 / 255) < 1e-6);
  // G plane
  assert.ok(Math.abs(tensor[4] - 0) < 1e-6);
  assert.ok(Math.abs(tensor[5] - 1) < 1e-6);
  assert.ok(Math.abs(tensor[6] - 102 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[7] - 20 / 255) < 1e-6);
  // B plane
  assert.ok(Math.abs(tensor[8] - 128 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[9] - 64 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[10] - 153 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[11] - 30 / 255) < 1e-6);

  assert.throws(() => rgbaToClipTensor(new Uint8Array(10), 2), RangeError);
  assert.equal(CLIP_IMAGE_SIZE, 256);
});

test("resizeAndCropRgba preserves solid colors and center-crops a 2:1 image", () => {
  // 8x4 image: left 2 cols red, middle 4 cols green, right 2 cols blue -> center 4x4 crop is pure green.
  const rgba = new Uint8Array(8 * 4 * 4);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const p = (y * 8 + x) * 4;
      if (x < 2) rgba[p] = 255;
      else if (x < 6) rgba[p + 1] = 255;
      else rgba[p + 2] = 255;
      rgba[p + 3] = 255;
    }
  }
  const out = resizeAndCropRgba(rgba, 8, 4, 4);
  assert.equal(out.length, 4 * 4 * 4);
  for (let i = 0; i < out.length; i += 4) {
    assert.equal(out[i], 0);
    assert.equal(out[i + 1], 255);
    assert.equal(out[i + 2], 0);
    assert.equal(out[i + 3], 255);
  }
});

test("rank.js normalizes vectors/matrices and validates finite values and dimensions", () => {
  assert.equal(CLIP_DIM, 512);
  const v = normalizeVector([3, 4, 0], 3);
  assert.ok(v instanceof Float32Array);
  assert.ok(Math.abs(v[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(v[1] - 0.8) < 1e-6);
  assert.throws(() => normalizeVector([0, 0, 0], 3), RangeError);
  assert.throws(() => normalizeVector([1, NaN, 0], 3), RangeError);
  assert.throws(() => normalizeVector([1, Infinity, 0], 3), RangeError);
  assert.throws(() => normalizeVector([1, 2], 3), RangeError);

  const m = normalizeMatrix(new Float32Array([3, 4, 0, 0, 5, 12]), 3);
  assert.ok(Math.abs(m[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(m[4] - 5 / 13) < 1e-6);
  assert.throws(() => normalizeMatrix([1, 2, 3], 3), TypeError);
  assert.throws(() => normalizeMatrix(new Float32Array([1, 2]), 3), RangeError);
  assert.throws(() => normalizeMatrix(new Float32Array([1, 0, 0, 0, 0, 0]), 3), RangeError);
  assert.throws(() => normalizeMatrix(new Float32Array([1, 0, 0, 0, NaN, 1]), 3), RangeError);

  assert.ok(Math.abs(cosineSimilarity([1, 0, 0], [2, 0, 0], 3) - 1) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity([1, 0, 0], [0, 1, 0], 3)) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity([1, 0, 0], [-1, 0, 0], 3) + 1) < 1e-6);
});

test("topRows and nearestRows rank accurately, preserve row order on ties, and check edge cases", () => {
  // 5 rows of dim=4: rows 1 and 3 tie identically; row 4 is best; row 2 is orthogonal; row 0 is opposite.
  const matrix = new Float32Array([
    -1, 0, 0, 0, // row 0: score -1
    1, 1, 0, 0,  // row 1: score 1/sqrt(2)
    0, 1, 0, 0,  // row 2: score 0
    2, 2, 0, 0,  // row 3: score 1/sqrt(2) (exact tie with row 1!)
    1, 0, 0, 0,  // row 4: score 1
  ]);
  const query = new Float32Array([1, 0, 0, 0]);
  const ranked = topRows(matrix, query, { k: 5, dim: 4 });
  assert.deepEqual(ranked.map((r) => r.index), [4, 1, 3, 2, 0]);
  assert.equal(ranked[1].score, ranked[2].score);

  // k truncation, minScore, exclude, k=0, empty matrix
  assert.deepEqual(topRows(matrix, query, { k: 2, dim: 4 }).map((r) => r.index), [4, 1]);
  assert.deepEqual(topRows(matrix, query, { k: 5, dim: 4, minScore: 0.5 }).map((r) => r.index), [4, 1, 3]);
  assert.deepEqual(topRows(matrix, query, { k: 5, dim: 4, exclude: new Set([4, 1]) }).map((r) => r.index), [3, 2, 0]);
  assert.deepEqual(topRows(matrix, query, { k: 0, dim: 4 }), []);
  assert.deepEqual(topRows(new Float32Array(0), query, { k: 5, dim: 4 }), []);

  // nearestRows excludes self by default, includes self when asked
  const near = nearestRows(matrix, 4, { k: 3, dim: 4 });
  assert.deepEqual(near.map((r) => r.index), [1, 3, 2]);
  const nearSelf = nearestRows(matrix, 4, { k: 2, dim: 4, includeSelf: true });
  assert.deepEqual(nearSelf.map((r) => r.index), [4, 1]);

  // Corrupted matrix fails even with k=0 or excluded row
  const bad = new Float32Array(matrix);
  bad[8] = NaN;
  assert.throws(() => topRows(bad, query, { k: 0, dim: 4 }), RangeError);
  assert.throws(() => topRows(bad, query, { k: 5, dim: 4, exclude: 2 }), RangeError);

  // Invalid rowIndex / k
  assert.throws(() => nearestRows(matrix, -1, { dim: 4 }), RangeError);
  assert.throws(() => nearestRows(matrix, 5, { dim: 4 }), RangeError);
  assert.throws(() => topRows(matrix, query, { k: -1, dim: 4 }), RangeError);

  // Full 512-dim smoke check
  const big = new Float32Array(CLIP_DIM * 3);
  big[0] = 1;
  big[CLIP_DIM] = 1;
  big[CLIP_DIM * 2 + 1] = 1;
  const q512 = new Float32Array(CLIP_DIM);
  q512[0] = 1;
  assert.deepEqual(topRows(big, q512, { k: 3 }).map((r) => r.index), [0, 1, 2]);
});
