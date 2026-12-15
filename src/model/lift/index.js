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

// Per side border bands in raster pixels (inkMask opts.border) for a raster warped by `at` (raster px to work px)
// from a photo whose sheet maps through Hm (sheet units to work px): 1.5 mm, plus how far the paper's edge lies inside
// the raster on that side (up to opts.maxMm, 15).
export function paperBorder(at, Hm, sheet, W, Hh, scale, opts = {}) {
  const base = Math.max(2, Math.round(scale * 1.5));
  const cap = Math.round(scale * (opts.maxMm ?? 15));
  const toRaster = invert(at);
  const via = toRaster && Hm ? multiply(toRaster, Hm) : null;
  if (!via) return { top: base, right: base, bottom: base, left: base };
  const [a, b, c, d] = [[0, 0], [sheet.w, 0], [sheet.w, sheet.h], [0, sheet.h]].map(([x, y]) => apply(via, { x, y }));
  const grow = (v) => Math.min(cap, Math.max(0, Math.ceil(v)));
  return {
    top: base + grow(Math.max(a.y, b.y)),
    right: base + grow(W - Math.min(b.x, c.x)),
    bottom: base + grow(Hh - Math.min(c.y, d.y)),
    left: base + grow(Math.max(a.x, d.x)),
  };
}

// Strokes that are the sheet's edge, not marks (L5-1): the stroke, walked in 1 mm steps, lies within opts.nearMm (4)
// of the sheet's sides all along (it may turn a corner: the edge read along the top and down a side), and its run along
// one side spans at least opts.span (0.5) of that side's length. A real pen line further in, or one crossing the
// margin, stays. strokes in sheet units. Returns { strokes (the rest, in order), dropped }.
export function borderInk(strokes, sheet, opts = {}) {
  const near = opts.nearMm ?? 4;
  const span = opts.span ?? 0.5;
  const keep = [];
  const dropped = [];
  for (const s of strokes) {
    const pts = s.points || [];
    const walk = [];
    for (let k = 0; k < pts.length; k += 1) {
      const a = pts[k];
      const b = pts[k + 1];
      walk.push(a);
      if (!b) break;
      const n = Math.floor(Math.hypot(b.x - a.x, b.y - a.y));
      for (let t = 1; t < n; t += 1) walk.push({ x: a.x + ((b.x - a.x) * t) / n, y: a.y + ((b.y - a.y) * t) / n });
    }
    // Per side: the extent along it of the points near it.
    const ext = { top: [Infinity, -Infinity], bottom: [Infinity, -Infinity], left: [Infinity, -Infinity], right: [Infinity, -Infinity] };
    const grow = (e, v) => { e[0] = Math.min(e[0], v); e[1] = Math.max(e[1], v); };
    let all = walk.length > 0;
    for (const p of walk) {
      let any = false;
      if (p.y <= near) { grow(ext.top, p.x); any = true; }
      if (p.y >= sheet.h - near) { grow(ext.bottom, p.x); any = true; }
      if (p.x <= near) { grow(ext.left, p.y); any = true; }
      if (p.x >= sheet.w - near) { grow(ext.right, p.y); any = true; }
      if (!any) { all = false; break; }
    }
    const along = all && (ext.top[1] - ext.top[0] >= span * sheet.w || ext.bottom[1] - ext.bottom[0] >= span * sheet.w
      || ext.left[1] - ext.left[0] >= span * sheet.h || ext.right[1] - ext.right[0] >= span * sheet.h);
    (along ? dropped : keep).push(s);
  }
  return { strokes: keep, dropped };
}

// Clear the pen mask (W x Hh, sx / sy pixels per sheet unit) along strokes: a disc of the stroke's half width plus
// 1.5 px around every point, the polyline walked in 1 px steps.
function clearStrokes(mask, W, Hh, sx, sy, strokes) {
  for (const s of strokes) {
    const r = Math.max(1.5, ((s.width || 0) * (sx + sy)) / 4 + 1.5);
    const pts = s.points || [];
    const disc = (cx, cy) => {
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(Hh - 1, Math.ceil(cy + r)); y += 1) {
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, Math.ceil(cx + r)); x += 1) {
          if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) mask[y * W + x] = 0;
        }
      }
    };
    for (let k = 0; k < pts.length; k += 1) {
      const a = pts[k];
      const b = pts[k + 1] || a;
      const ax = a.x * sx, ay = a.y * sy, bx = b.x * sx, by = b.y * sy;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
      for (let t = 0; t <= n; t += 1) disc(ax + ((bx - ax) * t) / n, ay + ((by - ay) * t) / n);
    }
  }
}

// The work budget (L6-3): ink (pen and other) over MAX_INK_SHARE of the sheet, or more than MAX_STROKES pen strokes, is
// far beyond any real markup (a textured photo, a photo that is not of the sheet): the lift stops with
// { ok: false, reason: "too-much-ink" } instead of vectorising and classing it.
export const MAX_INK_SHARE = 0.35;
export const MAX_STROKES = 3000;
// The classify step's work budget (classify.js spendWork): pair tests in its merge loops.
export const MAX_CLASSIFY_WORK = 150e6;

// Pen over print share above which a lift is suspect (L4-8).
export const SUSPECT_SHARE = 0.25;

// Print lifted as ink (L4-8): the largest share of the original's dark pixels (grey under 160) that pen lies on once
// the print is moved by up to opts.reachMm (15) each way: misaligned print comes back as a moved copy of the print,
// while real ink lines up with no one move. Counted on a grid of 1 mm cells, then of 0.5 mm cells within 1 mm of the
// best move, over at most opts.maxPts (3000) print cells. Returns { share (to 0.001), dx, dy (the move, sheet units) }.
export function printInkShare(penMask, origGray, w, h, scale, opts = {}) {
  const reachMm = opts.reachMm ?? 15;
  const maxPts = opts.maxPts ?? 3000;
  const grid = (mm) => {
    const cell = Math.max(1, Math.round(scale * mm));
    const gw = Math.ceil(w / cell);
    const gh = Math.ceil(h / cell);
    const pen = new Uint8Array(gw * gh);
    const print = new Uint8Array(gw * gh);
    for (let y = 0; y < h; y += 1) {
      const row = ((y / cell) | 0) * gw;
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const g = row + ((x / cell) | 0);
        if (penMask[i]) pen[g] = 1;
        if (origGray[i] < 160) print[g] = 1;
      }
    }
    const pts = [];
    for (let i = 0; i < print.length; i += 1) if (print[i]) pts.push(i);
    const step = Math.max(1, Math.ceil(pts.length / maxPts));
    const px = [];
    const py = [];
    for (let k = 0; k < pts.length; k += step) { px.push(pts[k] % gw); py.push((pts[k] / gw) | 0); }
    return { cell, gw, gh, pen, px, py };
  };
  const best = (g, cx, cy, r) => {
    let top = -1, bx = cx, by = cy;
    for (let dy = cy - r; dy <= cy + r; dy += 1) for (let dx = cx - r; dx <= cx + r; dx += 1) {
      let on = 0;
      for (let k = 0; k < g.px.length; k += 1) {
        const x = g.px[k] + dx;
        const y = g.py[k] + dy;
        if (x >= 0 && y >= 0 && x < g.gw && y < g.gh && g.pen[y * g.gw + x]) on += 1;
      }
      if (on > top) { top = on; bx = dx; by = dy; }
    }
    return { on: top, dx: bx, dy: by };
  };
  const coarse = grid(1);
  if (!coarse.px.length) return { share: 0, dx: 0, dy: 0 };
  const c = best(coarse, 0, 0, Math.max(1, Math.round((reachMm * scale) / coarse.cell)));
  const fine = grid(0.5);
  const k = coarse.cell / fine.cell;
  const f = best(fine, Math.round(c.dx * k), Math.round(c.dy * k), Math.max(1, Math.round(k)));
  return { share: Math.round((f.on / fine.px.length) * 1000) / 1000, dx: (f.dx * fine.cell) / scale, dy: (f.dy * fine.cell) / scale };
}

// The printed marks and code on a shrunk photo (the marks step of liftPhoto and probeMarks): the finders, then for
// each quad of them, best first (L4-5: a quad that fits a size being tried before a larger one that does not), each
// size and each of four turns until the code reads. When none reads (L4-6), the first two quads are searched
// (searchSheetCode) at each size and turn they fit; with opts.knownIds and still no read, a guess is taken (codeOk
// false, codeGuess true). opts.found: a detectMarks result to use. Returns { markScore, corners (work px, TL TR BR BL
// in sheet order when the code read or was guessed), sheet, H (sheet units to work px), sheetId, codeOk, codeGuess,
// place (where a search found the strip, else null) } or null when no finders were found; with no read and no guess, the best quad and the first size.
export function findSheet(work, gray, sizes, opts = {}) {
  if (!sizes || !sizes.length) return null;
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
  const sizes = sizeList(opts.sheetSize);
  if (!sizes.length) return { marked: false, sheetId: null, codeOk: false, codeGuess: false, sheet: null, corners: null, markScore: 0, reason: "no-sheet-size" };
  const found = findSheet(image, toGray(image), sizes, { knownIds: opts.knownIds });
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
// Returns { ok, reason, marked, sheetId, codeOk, sheet, corners, pageCorners, H, residual, registration, scale, size,
//   strokes, highlights, inkLayer, penMask, otherMask, other, timings }. H maps sheet units to photo pixels. Strokes are in
//   sheet units; highlight rectangles in sheet fractions. corners are the finder centres when marks were found (else the
//   paper corners used); pageCorners (L6-2) are the paper corners in photo px, TL TR BR BL, as opts.corners takes them:
//   fed back, with sheetSize the result's sheet, they give the same lift.
export async function liftPhoto(photo, opts = {}) {
  const timings = {};
  let t = now();
  const lap = (name) => {
    const n = now();
    timings[name] = Math.round((n - t) * 10) / 10;
    t = n;
  };
  const start = t;
  // A size list with no entry whose w and h are over 0 (L6-4): nothing to map the photo to.
  const sizes = sizeList(opts.sheetSize);
  if (!sizes.length) return { ok: false, reason: "no-sheet-size", timings };
  const workSize = opts.workSize || LIFT_WORK_SIZE;
  const long = Math.max(photo.width, photo.height);
  const f = long > workSize ? long / workSize : 1;
  const work = f > 1 ? resizeArea(photo, Math.round(photo.width / f), Math.round(photo.height / f)) : photo;
  const kx = photo.width / work.width;
  const ky = photo.height / work.height;
  const gray = toGray(work);
  lap("shrink");

  let sheet = sizes[0];
  let Hm = null;
  let corners = null;
  let marked = false;
  let sheetId = 0;
  let codeOk = false;
  let codeGuess = false;
  let place = null;
  let markScore = 0;
  const manual = Array.isArray(opts.corners) && opts.corners.length === 4;
  if (manual) {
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
  // Corners placed by hand (L6-1): the code is read through them only to know which strip to ignore; when it does not
  // read, every side's strip is ignored. sheetId and codeOk stay as for an unmarked lift.
  const manualCode = manual && readSheetCode(work, Hm, sheet, { gray }).ok;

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
  const Hr0 = Hr;
  const flat0 = flat;
  let registration = refineRegistration(toGray(flat), origGray, W, Hh, opts.register);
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
      return { ok: false, reason: "could-not-line-up", marked, sheetId, codeOk, sheet: { w: sheet.w, h: sheet.h }, corners: corners.map((p) => ({ x: p.x * kx, y: p.y * ky })), pageCorners: pageCorners.map((p) => ({ x: p.x, y: p.y })), registration, field, timings };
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

  // Separate the ink from a warp (Hr at, its flattened photo) and judge the alignment: the steps below run once, and
  // again for a sparse sheet's wider registration.
  const separateAt = (at, flatAt, residualAt) => {
    // The marks and the code strip are never ink (L4-7), read or not: their zones (markZones; every side's strip when
    // no code read or was guessed) placed where the marks are in the photo, through the marks' own homography and
    // back through the raster's, so registration moving the content does not move them off the marks. With corners
    // placed by hand (L6-1) no marks were looked for: the zones are placed through the corners' homography.
    let ignore = [];
    if (marked || manual) {
      const toRaster = invert(at);
      const viaMarks = toRaster ? multiply(toRaster, Hm) : null;
      ignore = markZones(sheet, { place, anySide: manual ? !manualCode : !codeOk && !codeGuess }).map((r) => {
        if (!viaMarks) return { x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy };
        const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => apply(viaMarks, { x, y }));
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        const x0 = Math.min(...xs, r.x * sx);
        const y0 = Math.min(...ys, r.y * sy);
        return { x: x0, y: y0, w: Math.max(...xs, (r.x + r.w) * sx) - x0, h: Math.max(...ys, (r.y + r.h) * sy) - y0 };
      });
    }
    // The paper's edge as photographed, in raster pixels (L5-1): the registration moves the content, and with it the
    // raster, against the paper; a side it moved inward reads the table past the edge as ink. That side's border
    // band grows by how far the edge (the sheet outline through Hm and back through the raster's warp) lies inside,
    // up to 15 mm.
    const border = paperBorder(at, Hm, sheet, W, Hh, scale);
    // Match the original to the photo (blur and tone) before subtracting. Off with opts.match === false.
    const matched = opts.match === false ? null : matchOriginal(toGray(flatAt), origGray, W, Hh);
    // Subtraction window per patch from the field's residual (opts.windowOpts); with no field, a fixed 2 px one.
    const subWindow = field ? windowRadii(field, opts.windowOpts || {}) : null;
    const sep = inkMask(flatAt, original, { scale, ignore, border, matched: matched ? matched.plane : null, window: subWindow, ...(opts.separate || {}) });
    // The "not-lined-up" warning: the residual over its limit. Thin rules and small type blur in a photo, so a sparse
    // sheet's residual runs high even when lined up; there the residual, taken over print edges away from the lifted
    // ink, must also fail to be a clear minimum against the photo moved 1.5 mm (at least 3 px) each way.
    let res = residualAt;
    let lined = res <= REGISTER_LIMIT;
    let alignment = null;
    if (sparse) {
      let skip = sep.penMask.slice();
      for (let i = 0; i < skip.length; i += 1) if (sep.otherMask[i]) skip[i] = 1;
      for (const hl of sep.highlights) for (let i = 0; i < skip.length; i += 1) if (hl.mask[i]) skip[i] = 1;
      skip = dilateMask(skip, W, Hh, Math.max(2, Math.round(scale)));
      alignment = alignmentCheck(toGray(flatAt), origGrad, W, Hh, Math.max(3, 1.5 * scale), { skip });
      res = alignment.residual;
      lined = res <= REGISTER_LIMIT || alignment.sharp <= SHARP_LIMIT;
    }
    // Print lifted as ink (L4-8): the share of the print's dark pixels that pen lies on, the print moved as far as
    // 15 mm to fit it best (printInkShare). Over opts.suspectShare (SUSPECT_SHARE) the photo is not lined up with its
    // original: the ink is kept, marked suspect, with the warning.
    const printShare = printInkShare(sep.penMask, origGray, W, Hh, scale).share;
    const suspect = printShare > (opts.suspectShare ?? SUSPECT_SHARE);
    if (suspect) lined = false;
    return { sep, matched, lined, alignment, residual: res, printShare, suspect };
  };
  let pass = separateAt(Hr, flat, residual);
  // A sparse sheet that is not lined up (L4-8): its print may sit further from the marks than the registration
  // searches (a table moved on the page). Register once more from the marks' warp with a search reaching 5 % of the
  // long side (opts.wideShift); the result is kept only when it lines up and is not suspect.
  let wide = false;
  if (sparse && !pass.lined && opts.wide !== false) {
    const reach = opts.wideShift ?? Math.round(Math.max(W, Hh) * 0.05);
    const reg2 = refineRegistration(toGray(flat0), origGray, W, Hh, { ...(opts.register || {}), maxShift: reach });
    if (reg2.moved > 0.15) {
      const Hr2 = multiply(Hr0, affineToH(reg2.A));
      const warped2 = warp(work, Hr2, W, Hh);
      const flat2 = flattenLighting(warped2);
      const pass2 = separateAt(Hr2, flat2, reg2.residual);
      if (pass2.lined && !pass2.suspect) {
        Hr = Hr2;
        warped = warped2;
        flat = flat2;
        registration = reg2;
        pass = pass2;
        wide = true;
      }
    }
  }
  const { sep, matched, lined, alignment, printShare, suspect } = pass;
  residual = pass.residual;
  lap("separate");
  const tooMuch = (inkShare, strokeCount) => {
    timings.total = Math.round((now() - start) * 10) / 10;
    return { ok: false, reason: "too-much-ink", inkShare, strokeCount, marked, sheetId, codeOk, sheet: { w: sheet.w, h: sheet.h }, corners: corners.map((p) => ({ x: p.x * kx, y: p.y * ky })), pageCorners: pageCorners.map((p) => ({ x: p.x, y: p.y })), timings };
  };
  let inkPx = 0;
  for (let i = 0; i < sep.penMask.length; i += 1) if (sep.penMask[i] || sep.otherMask[i]) inkPx += 1;
  const inkShare = Math.round((inkPx / (W * Hh)) * 1000) / 1000;
  if (inkShare > (opts.maxInkShare ?? MAX_INK_SHARE)) return tooMuch(inkShare, null);
  // Ink along the sheet's edge over most of a side is the paper edge or its shadow, never a mark (L5-1: borderInk).
  const pen = vectorizePen(sep.penMask, W, Hh, { scale, colors: sep.inkLayer });
  if (pen.length > (opts.maxStrokes ?? MAX_STROKES)) return tooMuch(inkShare, pen.length);
  const edge = borderInk(pen, sheet, opts.borderInk);
  const strokes = edge.strokes;
  if (edge.dropped.length) clearStrokes(sep.penMask, W, Hh, sx, sy, edge.dropped);
  const other = otherRegions(sep.otherMask, W, Hh, { sx, sy, colors: sep.inkLayer });
  const lines = textLines(origGray, W, Hh);
  const highlights = highlightRects(sep.highlights, W, Hh, { lines, minArea: Math.round(4 * scale * scale), maxGap: Math.round(3 * scale), gray: origGray, marker: sep.marker });
  lap("vectorize");
  // Marks as structure (spec P6): the strokes and rectangles grouped and classed against the original's text lines.
  const textBoxes = textLineBoxes(origGray, W, Hh, { pxPerMm: sx, bands: lines });
  const budget = { used: 0, max: opts.maxClassifyWork ?? MAX_CLASSIFY_WORK };
  let marks;
  try {
    marks = classifyMarks({ strokes, highlights, sheet }, { lines: textBoxes, sheet, work: budget });
  } catch (err) {
    if (err && err.code === "too-much-ink") return tooMuch(inkShare, strokes.length);
    throw err;
  }
  lap("classify");

  const H = multiply([kx, 0, 0, 0, ky, 0, 0, 0, 1], multiply(Hr, [sx, 0, 0, 0, sy, 0, 0, 0, 1]));
  const Hn = H.map((v) => v / H[8]);
  timings.total = Math.round((now() - start) * 10) / 10;
  return {
    ok: true,
    reason: lined ? "" : "not-lined-up",
    sparse,
    wide,
    alignment,
    suspect,
    printShare,
    marked,
    markScore,
    sheetId,
    codeOk,
    codeGuess,
    sheet: { w: sheet.w, h: sheet.h },
    corners: corners.map((p) => ({ x: p.x * kx, y: p.y * ky })),
    pageCorners: pageCorners.map((p) => ({ x: p.x, y: p.y })),
    inkShare,
    classifyWork: budget.used,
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
