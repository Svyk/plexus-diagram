// Pure image preprocessing for MobileCLIP S0 (preprocessor_config.json):
//   convert to RGB, resize shortest edge to 256 (bilinear), center crop 256x256,
//   rescale by 1/255, no mean/std normalization, NCHW float32 [1, 3, 256, 256].

export const CLIP_IMAGE_SIZE = 256;
export const CLIP_RESCALE = 1 / 255;

function requirePositiveInt(name, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`${name} must be a positive finite number (got ${value})`);
  }
  return n;
}

// Crop and resize geometry for an image of width x height -> target x target.
// Returns both:
//   - resizedWidth / resizedHeight + cropX / cropY: resize shortest edge to target, then center crop
//   - srcX / srcY / srcWidth / srcHeight: equivalent centered square in source pixels
export function clipCropGeometry(width, height, target = CLIP_IMAGE_SIZE) {
  const w = requirePositiveInt("width", width);
  const h = requirePositiveInt("height", height);
  const size = requirePositiveInt("target", target);

  let resizedWidth;
  let resizedHeight;
  if (w <= h) {
    resizedWidth = size;
    resizedHeight = Math.max(size, Math.round((h * size) / w));
  } else {
    resizedHeight = size;
    resizedWidth = Math.max(size, Math.round((w * size) / h));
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
    srcHeight: side,
  };
}

// Convert RGBA pixels of a size x size crop into the NCHW Float32Array(3 * size * size)
// tensor MobileCLIP S0's vision_model.onnx expects (RGB, scaled by 1/255, no mean/std).
export function rgbaToClipTensor(rgba, size = CLIP_IMAGE_SIZE) {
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

// Pure-JS bilinear resize + center crop from raw RGBA (width x height) to target x target RGBA.
// Used in Node tests where createImageBitmap/OffscreenCanvas are absent.
export function resizeAndCropRgba(rgba, width, height, target = CLIP_IMAGE_SIZE) {
  const w = Math.floor(requirePositiveInt("width", width));
  const h = Math.floor(requirePositiveInt("height", height));
  const size = Math.floor(requirePositiveInt("target", target));
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== w * h * 4) {
    throw new RangeError(`Expected RGBA buffer of length ${w * h * 4}, got ${rgba?.length ?? typeof rgba}`);
  }
  const { resizedWidth, resizedHeight, cropX, cropY } = clipCropGeometry(w, h, size);
  const out = new Uint8ClampedArray(size * size * 4);
  const scaleX = w / resizedWidth;
  const scaleY = h / resizedHeight;

  for (let dy = 0; dy < size; dy += 1) {
    const sy = (dy + cropY + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(h - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const iy = 1 - fy;

    for (let dx = 0; dx < size; dx += 1) {
      const sx = (dx + cropX + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(w - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const ix = 1 - fx;

      const p00 = (y0 * w + x0) * 4;
      const p10 = (y0 * w + x1) * 4;
      const p01 = (y1 * w + x0) * 4;
      const p11 = (y1 * w + x1) * 4;

      const w00 = ix * iy;
      const w10 = fx * iy;
      const w01 = ix * fy;
      const w11 = fx * fy;

      const dst = (dy * size + dx) * 4;
      out[dst] = Math.round(rgba[p00] * w00 + rgba[p10] * w10 + rgba[p01] * w01 + rgba[p11] * w11);
      out[dst + 1] = Math.round(rgba[p00 + 1] * w00 + rgba[p10 + 1] * w10 + rgba[p01 + 1] * w01 + rgba[p11 + 1] * w11);
      out[dst + 2] = Math.round(rgba[p00 + 2] * w00 + rgba[p10 + 2] * w10 + rgba[p01 + 2] * w01 + rgba[p11 + 2] * w11);
      out[dst + 3] = 255;
    }
  }
  return out;
}
