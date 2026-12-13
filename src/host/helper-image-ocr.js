// Words in pictures through the local parse helper's on-device OCR (Apple Vision), for both
// builds. The Depot build has no in-browser reading models, so this is its only reader. The
// picture's bytes go to the loopback helper alone; the text comes back into the picture index.
// No model code here: safe for the Depot bundle.

import { helperCanOcr } from "./parse-helper-client.js";

export const HELPER_OCR_CACHE_MS = 60_000;
export const HELPER_OCR_MAX_BYTES = 20 * 1024 * 1024;
export const HELPER_OCR_MAX_SIDE = 2048;

const SENDABLE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/tiff"]);

// The type from the first bytes. Decrypted .enc pictures and figure blobs often carry no type.
export function sniffImageType(head) {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00)
    || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a))) return "image/tiff";
  return "";
}

async function blobBytes(blob) {
  if (blob instanceof Uint8Array) return blob;
  if (blob instanceof ArrayBuffer) return new Uint8Array(blob);
  if (ArrayBuffer.isView(blob)) return new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
  if (blob && typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return null;
}

// A PNG of the picture with its longest side at most maxSide, for types the helper does not
// take (SVG) or pictures over the byte cap. null when the browser cannot draw it.
export async function reencodePng(blob, maxSide = HELPER_OCR_MAX_SIDE, env = globalThis) {
  if (typeof env.createImageBitmap !== "function" || typeof env.OffscreenCanvas !== "function") return null;
  let bitmap = null;
  try {
    bitmap = await env.createImageBitmap(blob);
    const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * k));
    const h = Math.max(1, Math.round(bitmap.height * k));
    const canvas = new env.OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return await blobBytes(png);
  } catch {
    return null;
  } finally {
    try { bitmap?.close?.(); } catch { /* gone */ }
  }
}

// helper: a parse-helper client ({ health, ocrImageBytes }), or a function returning one.
export function createHelperImageOcr({ helper, now = () => Date.now(), reencode = reencodePng } = {}) {
  const client = () => (typeof helper === "function" ? helper() : helper);
  let cached = null;
  let checking = null;

  const remember = (ok) => {
    cached = { ok, at: now() };
    return ok;
  };

  // Paired, running and able to read scans. One health call per minute at most, and a helper
  // that failed a read stays off for the same minute.
  async function ready() {
    if (cached && now() - cached.at < HELPER_OCR_CACHE_MS) return cached.ok;
    if (checking) return checking;
    checking = (async () => {
      try {
        const c = client();
        if (!c || typeof c.health !== "function" || typeof c.ocrImageBytes !== "function") return remember(false);
        return remember(helperCanOcr(await c.health()));
      } catch {
        return remember(false);
      } finally {
        checking = null;
      }
    })();
    return checking;
  }

  // string: the picture's words ("" when it has none or the helper cannot read it).
  // null: the helper is off or failed; try again later.
  async function readImageBlob({ blob, signal } = {}) {
    if (!blob) return "";
    const c = client();
    if (!c || typeof c.ocrImageBytes !== "function") return null;
    let bytes;
    try {
      bytes = await blobBytes(blob);
    } catch {
      return "";
    }
    if (!bytes || !bytes.byteLength) return "";
    let type = sniffImageType(bytes.subarray(0, 16));
    if (!type || !SENDABLE.has(type) || bytes.byteLength > HELPER_OCR_MAX_BYTES) {
      const png = await reencode(blob);
      if (!png || !png.byteLength || png.byteLength > HELPER_OCR_MAX_BYTES) return "";
      bytes = png;
      type = "image/png";
    }
    if (signal?.aborted) return null;
    const got = await c.ocrImageBytes({ bytes, mimeType: type, signal });
    if (got === null) remember(false);
    return got;
  }

  function reset() {
    cached = null;
  }

  return { ready, readImageBlob, reset };
}
