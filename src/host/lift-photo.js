// Poster P4: the browser half of lifting a photo back. Decoding a picture into pixels, the quick look a dropped picture
// gets, drawing the printed sheet as the core's "original", and cutting a note out of the photo for handwriting OCR.
// Travels in the lift piece. No Roam calls.

import { LIFT_WORK_SIZE, probeMarks } from "../model/lift/index.js";

export const QUICK_SIDE = 1000;
export const QUICK_TIMEOUT_MS = 1500;
export const EXPORT_MAX_SIDE = 4096;
export const SHEET_NOT_DRAWN = "Could not draw the printed sheet";
export const PHOTO_NOT_READ = "Could not read that picture";

// An Error the lift dialog shows as it is. (A class cannot cross the piece boundary.)
export function liftError(message) {
  const err = new Error(message);
  err.lift = true;
  return err;
}
export const isLiftError = (err) => Boolean(err?.lift);

function canvasOf(win, w, h) {
  if (typeof win?.OffscreenCanvas === "function") return new win.OffscreenCanvas(w, h);
  const doc = win?.document;
  if (!doc?.createElement) return null;
  const canvas = doc.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function pixelsOf(canvas, w, h) {
  const ctx = canvas?.getContext?.("2d", { willReadFrequently: true });
  return ctx ? { ctx, read: () => ctx.getImageData(0, 0, w, h) } : null;
}

// A picture (Blob) as { width, height, data } RGBA, its long side at most maxSide (0: as is). createImageBitmap does
// the resize, so the full-size picture is only ever a bitmap. Throws a lift error when the picture cannot be read.
export async function decodePhoto(blob, { maxSide = LIFT_WORK_SIZE, win = globalThis } = {}) {
  if (!blob || typeof win?.createImageBitmap !== "function") throw liftError(PHOTO_NOT_READ);
  let full = null;
  let small = null;
  try {
    full = await win.createImageBitmap(blob);
    const fw = Number(full.width) || 0;
    const fh = Number(full.height) || 0;
    if (!(fw > 0) || !(fh > 0)) throw liftError(PHOTO_NOT_READ);
    const long = Math.max(fw, fh);
    const f = maxSide > 0 && long > maxSide ? maxSide / long : 1;
    const w = Math.max(1, Math.round(fw * f));
    const h = Math.max(1, Math.round(fh * f));
    let source = full;
    if (f < 1) {
      try { small = await win.createImageBitmap(full, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" }); source = small; } catch { source = full; }
    }
    const canvas = canvasOf(win, w, h);
    const px = pixelsOf(canvas, w, h);
    if (!px) throw liftError(PHOTO_NOT_READ);
    px.ctx.drawImage(source, 0, 0, w, h);
    const img = px.read();
    return { width: w, height: h, data: img.data, scale: f, fullWidth: fw, fullHeight: fh };
  } catch (err) {
    throw isLiftError(err) ? err : liftError(PHOTO_NOT_READ);
  } finally {
    try { small?.close?.(); } catch { /* gone */ }
    try { full?.close?.(); } catch { /* gone */ }
  }
}

// Whether a quick look earns the "Lift onto board?" prompt: corner marks found, and either the sheet code read (or
// guessed from the known ids) or no code read at all (the dialog then asks which sheet).
export const offerOf = (probe) => Boolean(probe?.marked) && (Boolean(probe.codeOk || probe.codeGuess) || !probe.sheetId);

// The quick look a dropped or pasted picture gets: decoded small, then the marks and the code looked for with
// probeMarks (no registration, no original). knownIds: the ids of this board's own sheet records. Resolves
// { marked, offer, codeOk, codeGuess, sheetId, ms } (ms: main-thread time of the look, the decode not counted), or
// null when it ran out of time or the picture could not be read. A late answer is dropped.
export function quickLook(blob, { win = globalThis, timeoutMs = QUICK_TIMEOUT_MS, decode = decodePhoto, probe = probeMarks, knownIds = [], now = () => (win?.performance?.now?.() ?? Date.now()) } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      try { win.clearTimeout?.(timer); } catch { /* stub */ }
      resolve(value);
    };
    const timer = win.setTimeout(() => finish(null), timeoutMs);
    Promise.resolve()
      .then(() => decode(blob, { maxSide: QUICK_SIDE, win }))
      .then((img) => {
        if (done) return;
        const t0 = now();
        const found = probe(img, { knownIds });
        const ms = Math.round((now() - t0) * 10) / 10;
        finish({ marked: Boolean(found?.marked), offer: offerOf(found), codeOk: Boolean(found?.codeOk), codeGuess: Boolean(found?.codeGuess), sheetId: found?.sheetId || null, ms });
      })
      .catch(() => finish(null));
  });
}

// An SVG drawn into w x h pixels: { width, height, data }. Bigger than EXPORT_MAX_SIDE a side, a picture that will not
// load, or a canvas that will not draw all throw SHEET_NOT_DRAWN, so the dialog says so instead of hanging.
export async function rasterSvg(svg, w, h, { win = globalThis, timeoutMs = 20000 } = {}) {
  if (!(w > 0) || !(h > 0) || w > EXPORT_MAX_SIDE || h > EXPORT_MAX_SIDE || typeof svg !== "string" || !svg) throw liftError(SHEET_NOT_DRAWN);
  let url = "";
  try {
    const blob = typeof win.Blob === "function" ? new win.Blob([svg], { type: "image/svg+xml" }) : null;
    if (!blob || !(blob.size > 0)) throw liftError(SHEET_NOT_DRAWN);
    url = win.URL?.createObjectURL?.(blob) || "";
    if (!url) throw liftError(SHEET_NOT_DRAWN);
    const img = await loadImage(win, url, timeoutMs);
    const canvas = canvasOf(win, w, h);
    const px = pixelsOf(canvas, w, h);
    if (!px) throw liftError(SHEET_NOT_DRAWN);
    px.ctx.fillStyle = "#fff";
    px.ctx.fillRect(0, 0, w, h);
    px.ctx.drawImage(img, 0, 0, w, h);
    const data = px.read();
    return { width: w, height: h, data: data.data };
  } catch (err) {
    throw isLiftError(err) ? err : liftError(SHEET_NOT_DRAWN);
  } finally {
    if (url) try { win.URL.revokeObjectURL(url); } catch { /* gone */ }
  }
}

function loadImage(win, url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const img = typeof win.Image === "function" ? new win.Image() : win.document?.createElement?.("img");
    if (!img) { reject(liftError(SHEET_NOT_DRAWN)); return; }
    const timer = win.setTimeout(() => reject(liftError(SHEET_NOT_DRAWN)), timeoutMs);
    img.onload = () => { win.clearTimeout(timer); resolve(img); };
    img.onerror = () => { win.clearTimeout(timer); reject(liftError(SHEET_NOT_DRAWN)); };
    img.src = url;
  });
}

// A box of the decoded photo (photo pixels) as a PNG Blob, for handwriting OCR: only that ink leaves the dialog.
export async function cropPhoto(photo, box, { win = globalThis, pad = 6 } = {}) {
  if (!photo?.data || !box) return null;
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const w = Math.min(photo.width - x, Math.ceil(box.w + 2 * pad));
  const h = Math.min(photo.height - y, Math.ceil(box.h + 2 * pad));
  if (!(w > 1) || !(h > 1)) return null;
  const canvas = canvasOf(win, w, h);
  const ctx = canvas?.getContext?.("2d");
  if (!ctx || typeof win.ImageData !== "function") return null;
  const out = new win.ImageData(w, h);
  for (let row = 0; row < h; row += 1) {
    const from = ((y + row) * photo.width + x) * 4;
    out.data.set(photo.data.subarray(from, from + w * 4), row * w * 4);
  }
  ctx.putImageData(out, 0, 0);
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type: "image/png" });
  return new Promise((resolve) => canvas.toBlob ? canvas.toBlob((b) => resolve(b), "image/png") : resolve(null));
}
