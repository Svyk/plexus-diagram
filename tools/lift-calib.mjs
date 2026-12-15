// The generated photo set (~/wo/pxd-poster/calib: sheets.json, NN-original.png, NN-x.jpg) as an optional bench set for
// tools/lift-bench.mjs (`--calib <dir>`). Never a test dependency: images are decoded with ImageMagick (`magick`), and a
// missing folder or tool skips the set. Per photo: lifted or not and why, code read and right, the corners, residual,
// strokes, pen pixels, pen pixels lying on print (share of the print's dark pixels), pen pixels inside the marks and
// code strip, other regions and marks by kind.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { liftPhoto } from "../src/model/lift/index.js";
import { markRects } from "../src/model/lift/marks.js";
import { toGray } from "../src/model/lift/raster.js";

function decode(file, w = 0, h = 0) {
  const args = [file, "-auto-orient"];
  if (w && h) args.push("-filter", "Lanczos", "-resize", `${w}x${h}!`);
  else {
    const out = execFileSync("magick", ["identify", "-format", "%w %h", file], { encoding: "utf8" }).trim().split(/\s+/).map(Number);
    [w, h] = out;
  }
  args.push("-alpha", "on", "-depth", "8", "RGBA:-");
  const buf = execFileSync("magick", args, { maxBuffer: 256 * 1024 * 1024 });
  return { width: w, height: h, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength) };
}

export function calibAvailable(dir) {
  if (!dir || !fs.existsSync(path.join(dir, "sheets.json"))) return false;
  try {
    execFileSync("magick", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export async function runCalib(dir, liftOpts = {}) {
  const sheets = JSON.parse(fs.readFileSync(path.join(dir, "sheets.json"), "utf8"));
  const rows = [];
  for (const sheet of sheets) {
    const key = sheet.file.slice(0, 2);
    const cache = new Map();
    const renderOriginal = (w, h) => {
      const k = `${w}x${h}`;
      if (!cache.has(k)) cache.set(k, decode(path.join(dir, sheet.original), w, h));
      return cache.get(k);
    };
    for (const v of ["a", "b", "c"]) {
      const file = path.join(dir, `${key}-${v}.jpg`);
      if (!fs.existsSync(file)) continue;
      const photo = decode(file);
      const r = await liftPhoto(photo, { sheetSize: sheet.sheet, renderOriginal, ...liftOpts });
      const row = {
        id: `${key}-${v}`,
        ok: r.ok,
        reason: r.reason || "",
        codeOk: !!r.codeOk,
        idOk: !!r.codeOk && r.sheetId === sheet.id,
        codeGuess: !!r.codeGuess,
        guessOk: !!r.codeGuess && r.sheetId === sheet.id,
        corners: r.corners ? r.corners.map((p) => [Math.round(p.x), Math.round(p.y)]) : null,
        residual: r.residual != null ? Math.round(r.residual * 1000) / 1000 : null,
        strokes: r.strokes ? r.strokes.length : 0,
        penPx: 0,
        penOnPrint: null,
        stripPen: 0,
        suspect: !!r.suspect,
        printShare: r.printShare ?? null,
        other: r.other ? r.other.length : 0,
        marks: {},
        ms: r.timings ? r.timings.total : null,
      };
      if (r.ok && r.penMask) {
        const { w, h } = r.size;
        const gray = toGray(renderOriginal(w, h));
        let print = 0, on = 0;
        for (let i = 0; i < r.penMask.length; i += 1) {
          if (r.penMask[i]) row.penPx += 1;
          if (gray[i] < 128) {
            print += 1;
            if (r.penMask[i]) on += 1;
          }
        }
        row.penOnPrint = print ? Math.round((on / print) * 1000) / 1000 : 0;
        const sx = w / r.sheet.w, sy = h / r.sheet.h;
        for (const q of markRects(r.sheet, 1)) {
          for (let y = Math.max(0, Math.floor(q.y * sy)); y < Math.min(h, Math.ceil((q.y + q.h) * sy)); y += 1) {
            for (let x = Math.max(0, Math.floor(q.x * sx)); x < Math.min(w, Math.ceil((q.x + q.w) * sx)); x += 1) if (r.penMask[y * w + x]) row.stripPen += 1;
          }
        }
        const strip = markRects(r.sheet, 3);
        row.stripStrokes = r.strokes.filter((s) => s.points.some((p) => strip.some((q) => p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h))).length;
        for (const m of r.marks || []) row.marks[m.kind] = (row.marks[m.kind] || 0) + 1;
      }
      rows.push(row);
    }
  }
  return rows;
}

export function calibLine(r) {
  const marks = Object.entries(r.marks).map(([k, n]) => `${k} ${n}`).join(", ");
  return `${r.id}: ${r.ok ? "ok" : "FAILED"}${r.reason ? ` (${r.reason})` : ""} code ${r.codeOk ? (r.idOk ? "read" : "WRONG") : r.codeGuess ? (r.guessOk ? "guessed" : "guessed WRONG") : "no"}`
    + ` corners ${JSON.stringify(r.corners)} residual ${r.residual ?? "n/a"} strokes ${r.strokes} pen ${r.penPx} px, on print ${r.penOnPrint ?? "n/a"},`
    + ` in strip ${r.stripPen} px, ${r.stripStrokes ?? 0} strokes, print share ${r.printShare ?? "n/a"}${r.suspect ? ", suspect" : ""}; other ${r.other}; marks ${marks || "none"}; ${Math.round(r.ms || 0)} ms`;
}
