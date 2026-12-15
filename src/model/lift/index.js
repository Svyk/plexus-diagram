// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Lift handwriting from a photo of a printed sheet:
// find the sheet (marks, or the page outline), warp it flat, line it up with the original, separate the ink and
// turn it into strokes and highlight rectangles.
//
// liftPhoto(photo, { renderOriginal, sheetSize, workSize }) is async because renderOriginal may be (pdf.js renders
// are). renderOriginal(w, h, info) returns the printed sheet without marks as an image of w x h. Nothing here touches the
// DOM or Roam.

import { apply, homographyFrom4, invert, multiply, pageQuadGuess, warp } from "./homography.js";
import { QUAD_FIT_LIMIT, detectMarks, markCenters, markZones, quadFit, readSheetCode, searchSheetCode } from "./marks.js";
import { dilateMask, toGray, resizeArea } from "./raster.js";
import { affineToH, alignmentCheck, alignmentResidual, edgeFraction, fieldRow, gradientMagnitude, localField, refineRegistration, REGISTER_LIMIT, scaleOriginalEdges, SHARP_LIMIT, SPARSE_EDGES } from "./register.js";
import { flattenLighting, inkMask, matchOriginal, otherRegions, windowRadii } from "./separate.js";
import { classifyMarks, textLineBoxes } from "./classify.js";
import { highlightRects, textLines, vectorizePen } from "./vectorize.js";

export const LIFT_WORK_SIZE = 2400;

// Paper sizes in mm, portrait; liftPhoto also tries each turned sideways.
export const PAPER_SIZES = Object.freeze({
  letter: { w: 215.9, h: 279.4 },
  a4: { w: 210, h: 297 },
  tabloid: { w: 279.4, h: 431.8 },
  a3: { w: 297, h: 420 },
});

const now = () => (globalThis.performance && typeof globalThis.performance.now === "function" ? globalThis.performance.now() : Date.now());

function sizeList(sheetSize) {
  if (Array.isArray(sheetSize)) return sheetSize.filter((s) => s && s.w > 0 && s.h > 0);
  if (sheetSize && sheetSize.w > 0 && sheetSize.h > 0) return [sheetSize];
  const out = [];
  for (const s of Object.values(PAPER_SIZES)) out.push({ w: s.w, h: s.h }, { w: s.h, h: s.w });
  return out;
}

// The printed marks and code on a shrunk photo (the marks step of liftPhoto and probeMarks): the finders, then for
// each quad of them, best first (L4-5: a quad that fits a size being tried before a larger one that does not), each
// size and each of four turns until the code reads. When none reads (L4-6), the first two quads are searched
// (searchSheetCode) at each size and turn they fit; with opts.knownIds and still no read, a guess is taken (codeOk
// false, codeGuess true). opts.found: a detectMarks result to use. Returns { markScore, corners (work px, TL TR BR BL
// in sheet order when the code read or was guessed), sheet, H (sheet units to work px), sheetId, codeOk, codeGuess,
// place (where a search found the strip, else null) } or null when no finders were found; with no read and no guess, the best quad and the first size.
export function findSheet(work, gray, sizes, opts = {}) {
  const found = opts.found || detectMarks(work, { gray, sizes });
  if (!found) return null;
  const quads = found.quads && found.quads.length ? found.quads : [{ corners: found.corners }];
  const turns = (quad, size, fn) => {
    for (let r = 0; r < 4; r += 1) {
      const dst = [0, 1, 2, 3].map((k) => quad.corners[(k + r) % 4]);
      const H = homographyFrom4(markCenters(size), dst);
      if (!H) continue;
      const out = fn(H, dst, r);
      if (out) return out;
    }
    return null;
  };
  const hit = (code, size, H, dst) => ({ markScore: found.score, corners: dst, sheet: size, H, sheetId: code.id, codeOk: code.ok, codeGuess: !!code.guess, place: code.place || null });
  for (const quad of quads) {
    for (const size of sizes) {
      const got = turns(quad, size, (H, dst) => {
        const code = readSheetCode(work, H, size, { gray });
        return code.ok ? hit(code, size, H, dst) : null;
      });
      if (got) return got;
    }
  }
  let guess = null;
  for (const quad of quads.slice(0, 2)) {
    if (!quad.modules) continue;
    for (const size of sizes) {
      const got = turns(quad, size, (H, dst, r) => {
        const q = dst.map((p, k) => ({ x: p.x, y: p.y, module: quad.modules[(k + r) % 4] }));
        if (quadFit(q, [size], true) >= QUAD_FIT_LIMIT) return null;
        const code = searchSheetCode(work, H, size, { gray, knownIds: opts.knownIds });
        if (code.ok) return hit(code, size, H, dst);
        if (code.guess && !guess) guess = hit(code, size, H, dst);
        return null;
      });
      if (got) return got;
    }
  }
  if (guess) return guess;
  const corners = quads[0].corners;
  return { markScore: found.score, corners, sheet: sizes[0], H: homographyFrom4(markCenters(sizes[0]), corners), sheetId: 0, codeOk: false, codeGuess: false, place: null };
}

// A quick look at an image before a full lift (L4-4: a host's "Lift onto board?" prompt on drop): the marks and the
// code only, no registration and no original. The caller shrinks the image to about 1000 px on the long side first.
// opts.sheetSize and opts.knownIds as for liftPhoto. Returns { marked, sheetId (null unless the code read or was
// guessed), codeOk, codeGuess, sheet, corners (the finder centres in image px, TL TR BR BL), markScore }.
export function probeMarks(image, opts = {}) {
  const found = findSheet(image, toGray(image), sizeList(opts.sheetSize), { knownIds: opts.knownIds });
  if (!found) return { marked: false, sheetId: null, codeOk: false, codeGuess: false, sheet: null, corners: null, markScore: 0 };
  const known = found.codeOk || found.codeGuess;
  return { marked: true, sheetId: known ? found.sheetId : null, codeOk: found.codeOk, codeGuess: found.codeGuess, sheet: { w: found.sheet.w, h: found.sheet.h }, corners: found.corners, markScore: found.markScore };
}

// Lift a photo. Options:
//   renderOriginal(w, h, { sheetId, codeOk, corners, marked }) -> image (or a promise of one): the sheet as printed,
//   without marks. sheetId is null when no code was read; corners are the page corners in photo px, TL TR BR BL.
//   sheetSize: { w, h } in sheet units (mm), or a list to try in order (default: the PAPER_SIZES, both ways round).
//   workSize: long side the photo is shrunk to first (default 2400).
//   corners: four photo points TL TR BR BL of the paper edge, when the user placed them (skips mark detection).
// Returns { ok, reason, marked, sheetId, codeOk, sheet, corners, H, residual, registration, scale, size, strokes,
//   highlights, inkLayer, penMask, otherMask, other, timings }. H maps sheet units to photo pixels. Strokes are in sheet units;
//   highlight rectangles in sheet fractions.
export async function liftPhoto(photo, opts = {}) {
  const timings = {};
  let t = now();
  const lap = (name) => {
    const n = now();
    timings[name] = Math.round((n - t) * 10) / 10;
    t = n;
  };
  const start = t;
  const workSize = opts.workSize || LIFT_WORK_SIZE;
  const long = Math.max(photo.width, photo.height);
  const f = long > workSize ? long / workSize : 1;
  const work = f > 1 ? resizeArea(photo, Math.round(photo.width / f), Math.round(photo.height / f)) : photo;
  const kx = photo.width / work.width;
  const ky = photo.height / work.height;
  const gray = toGray(work);
  lap("shrink");

  const sizes = sizeList(opts.sheetSize);
  let sheet = sizes[0];
  let Hm = null;
  let corners = null;
  let marked = false;
  let sheetId = 0;
  let codeOk = false;
  let codeGuess = false;
  let place = null;
  let markScore = 0;
  if (Array.isArray(opts.corners) && opts.corners.length === 4) {
    corners = opts.corners.map((p) => ({ x: p.x / kx, y: p.y / ky }));
  } else {
    const found = findSheet(work, gray, sizes, { knownIds: opts.knownIds });
    if (found) {
      marked = true;
      markScore = found.markScore;
      corners = found.corners;
      sheet = found.sheet;
      Hm = found.H;
      sheetId = found.sheetId;
      codeOk = found.codeOk;
      codeGuess = found.codeGuess;
      place = found.place;
    }
  }
  lap("marks");
  if (!corners) {
    const guess = pageQuadGuess(work);
    if (!guess) return { ok: false, reason: "no-page", timings };
    corners = guess.corners;
    markScore = guess.score;
  }
  if (!Hm) {
    Hm = homographyFrom4([{ x: 0, y: 0 }, { x: sheet.w, y: 0 }, { x: sheet.w, y: sheet.h }, { x: 0, y: sheet.h }], corners);
  }
  if (!Hm) return { ok: false, reason: "no-geometry", timings };

  // Raster scale: the photo's own pixels per sheet unit (from the mapped sheet edges), capped by the work size.
  const tl = apply(Hm, { x: 0, y: 0 });
  const tr = apply(Hm, { x: sheet.w, y: 0 });
  const br = apply(Hm, { x: sheet.w, y: sheet.h });
  const bl = apply(Hm, { x: 0, y: sheet.h });
  const pxPerUnit = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(br.x - bl.x, br.y - bl.y)) / (2 * sheet.w) / 2
    + (Math.hypot(bl.x - tl.x, bl.y - tl.y) + Math.hypot(br.x - tr.x, br.y - tr.y)) / (2 * sheet.h) / 2;
  const scaleWanted = Math.min(pxPerUnit * (opts.oversample || 1), workSize / Math.max(sheet.w, sheet.h));
  const W = Math.max(16, Math.round(sheet.w * scaleWanted));
  const Hh = Math.max(16, Math.round(sheet.h * scaleWanted));
  const sx = W / sheet.w;
  const sy = Hh / sheet.h;
  const scale = (sx + sy) / 2;
  const rasterToSheet = [1 / sx, 0, 0, 0, 1 / sy, 0, 0, 0, 1];
  let Hr = multiply(Hm, rasterToSheet);
  lap("geometry");

  // The renderer is told what the photo showed, so a caller can pick the sheet (or ask) before it draws: the id read
  // from the code (null when none read), whether the code passed its check, the page corners in photo pixels
  // (TL TR BR BL) and whether marks were found. It may return a promise.
  const pageCorners = [tl, tr, br, bl].map((p) => ({ x: p.x * kx, y: p.y * ky }));
  const original = await opts.renderOriginal(W, Hh, { sheetId: codeOk || codeGuess ? sheetId : null, codeOk, codeGuess, corners: pageCorners, marked });
  lap("original");
  const origGray = toGray(original);
  let warped = warp(work, Hr, W, Hh);
  let flat = flattenLighting(warped);
  lap("warp");
  const registration = refineRegistration(toGray(flat), origGray, W, Hh, opts.register);
  if (registration.moved > 0.15) {
    Hr = multiply(Hr, affineToH(registration.A));
    warped = warp(work, Hr, W, Hh);
    flat = flattenLighting(warped);
  }
  lap("register");
  // Local correction: a smooth shift field over patches (paper curl), measured twice: the second pass on the photo
  // already re-warped by the first. Off with opts.field === false; opts.fieldPasses (2).
  // A sparse sheet (a thin table or a few lines on a blank page) has too few patches with edges both ways to measure
  // a field from: its patches would only add noise, so it keeps the global registration.
  let field = null;
  let residual = registration.residual;
  const origGrad = gradientMagnitude(origGray, W, Hh);
  const sparse = edgeFraction(origGrad) < SPARSE_EDGES;
  scaleOriginalEdges(origGrad);
  if (opts.field !== false && !sparse) {
    const fopts = opts.field || {};
    field = localField(toGray(flat), origGray, W, Hh, { ...fopts, originalGrad: origGrad });
    // Too few patches measured, or all in one row or column: the field is not used and cannot reject.
    if (!field.usable) field = null;
    if (field && !field.ok) {
      timings.total = Math.round((now() - start) * 10) / 10;
      return { ok: false, reason: "could-not-line-up", marked, sheetId, codeOk, sheet: { w: sheet.w, h: sheet.h }, corners: corners.map((p) => ({ x: p.x * kx, y: p.y * ky })), registration, field, timings };
    }
    if (field && field.spread > 0.2) {
      const shift = (y, dxRow, dyRow) => fieldRow(field, y, dxRow, dyRow);
      warped = warp(work, Hr, W, Hh, shift);
      const passes = opts.fieldPasses ?? 2;
      for (let pass = 1; pass < passes; pass += 1) {
        const more = localField(toGray(warped), origGray, W, Hh, { ...fopts, patch: field.patch, search: 3, originalGrad: origGrad });
        if (!more.ok || !more.usable) break;
        for (let i = 0; i < field.dx.length; i += 1) { field.dx[i] += more.dx[i]; field.dy[i] += more.dy[i]; }
        field.resid = more.resid;
        warped = warp(work, Hr, W, Hh, shift);
      }
      flat = flattenLighting(warped);
      residual = alignmentResidual(toGray(flat), origGrad, W, Hh);
    }
  }
  lap("field");

  // The marks and the code strip are never ink (L4-7), read or not: their zones (markZones; every side's strip when no
  // code read or was guessed) placed where the marks are in the photo, through the marks' own homography and back
  // through the raster's, so registration moving the content does not move them off the marks.
  let ignore = [];
  if (marked) {
    const toRaster = invert(Hr);
    const viaMarks = toRaster ? multiply(toRaster, Hm) : null;
    ignore = markZones(sheet, { place, anySide: !codeOk && !codeGuess }).map((r) => {
      if (!viaMarks) return { x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy };
      const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => apply(viaMarks, { x, y }));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const x0 = Math.min(...xs, r.x * sx);
      const y0 = Math.min(...ys, r.y * sy);
      return { x: x0, y: y0, w: Math.max(...xs, (r.x + r.w) * sx) - x0, h: Math.max(...ys, (r.y + r.h) * sy) - y0 };
    });
  }
  // Match the original to the photo (blur and tone) before subtracting. Off with opts.match === false.
  const matched = opts.match === false ? null : matchOriginal(toGray(flat), origGray, W, Hh);
  // Subtraction window per patch from the field's residual (opts.windowOpts); with no field, a fixed 2 px one.
  const subWindow = field ? windowRadii(field, opts.windowOpts || {}) : null;
  const sep = inkMask(flat, original, { scale, ignore, matched: matched ? matched.plane : null, window: subWindow, ...(opts.separate || {}) });
  lap("separate");
  // The "not-lined-up" warning: the residual over its limit. Thin rules and small type blur in a photo, so a sparse
  // sheet's residual runs high even when lined up; there the residual, taken over print edges away from the lifted
  // ink, must also fail to be a clear minimum against the photo moved 1.5 mm (at least 3 px) each way.
  let lined = residual <= REGISTER_LIMIT;
  let alignment = null;
  if (sparse) {
    let skip = sep.penMask.slice();
    for (let i = 0; i < skip.length; i += 1) if (sep.otherMask[i]) skip[i] = 1;
    for (const hl of sep.highlights) for (let i = 0; i < skip.length; i += 1) if (hl.mask[i]) skip[i] = 1;
    skip = dilateMask(skip, W, Hh, Math.max(2, Math.round(scale)));
    alignment = alignmentCheck(toGray(flat), origGrad, W, Hh, Math.max(3, 1.5 * scale), { skip });
    residual = alignment.residual;
    lined = residual <= REGISTER_LIMIT || alignment.sharp <= SHARP_LIMIT;
  }
  const strokes = vectorizePen(sep.penMask, W, Hh, { scale, colors: sep.inkLayer });
  const other = otherRegions(sep.otherMask, W, Hh, { sx, sy, colors: sep.inkLayer });
  const lines = textLines(origGray, W, Hh);
  const highlights = highlightRects(sep.highlights, W, Hh, { lines, minArea: Math.round(4 * scale * scale), maxGap: Math.round(3 * scale), gray: origGray, marker: sep.marker });
  lap("vectorize");
  // Marks as structure (spec P6): the strokes and rectangles grouped and classed against the original's text lines.
  const textBoxes = textLineBoxes(origGray, W, Hh, { pxPerMm: sx, bands: lines });
  const marks = classifyMarks({ strokes, highlights, sheet }, { lines: textBoxes, sheet });
  lap("classify");

  const H = multiply([kx, 0, 0, 0, ky, 0, 0, 0, 1], multiply(Hr, [sx, 0, 0, 0, sy, 0, 0, 0, 1]));
  const Hn = H.map((v) => v / H[8]);
  timings.total = Math.round((now() - start) * 10) / 10;
  return {
    ok: true,
    reason: lined ? "" : "not-lined-up",
    sparse,
    alignment,
    marked,
    markScore,
    sheetId,
    codeOk,
    codeGuess,
    sheet: { w: sheet.w, h: sheet.h },
    corners: corners.map((p) => ({ x: p.x * kx, y: p.y * ky })),
    H: Hn,
    Hinv: invert(Hn),
    residual,
    registration,
    field,
    matched: matched ? { blur: matched.blur, map: Array.from(matched.map) } : null,
    scale,
    size: { w: W, h: Hh },
    strokes,
    highlights,
    marks,
    textLines: textBoxes,
    inkLayer: sep.inkLayer,
    penMask: sep.penMask,
    otherMask: sep.otherMask,
    other,
    timings,
  };
}
