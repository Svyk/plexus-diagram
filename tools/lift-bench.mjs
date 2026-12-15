// Lift bench: scores the lift core (src/model/lift) on seeded synthetic photos.
// node tools/lift-bench.mjs [cases=40] [--unmarked=10] [--curl=10] [--poh=10] [--long=2400] [--json]
// Gates (spec P1.6): worst corner error under 3 px at 2400 px, mean pen ink IoU at least 0.80, mean highlight
// span F1 at least 0.90. Pen IoU leaves out pixels within 2 px of print, where pen on print cannot be seen; the
// full-mask IoU is printed beside it. The curl set (seeds 2001..) bends the paper 0.5 mm (a smooth non-affine warp) and is
// scored with the local shift field on and off. The pen-over-highlighter set (seeds 3001..) writes a coloured stroke
// across every band. Pen precision and recall are on ink pixels (Nakai 2008), print-near pixels left out like the IoU.

import { liftPhoto } from "../src/model/lift/index.js";
import { apply } from "../src/model/lift/homography.js";
import { cornerError, highlightF1, makeCase, maskIoU, maskPR, printMask, renderPenMask, strokesMask } from "../test/fixtures/lift-synth.js";

const args = process.argv.slice(2);
const flag = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : def;
};
const cases = Number(args.find((a) => /^\d+$/.test(a)) || 40);
const unmarked = flag("unmarked", 10);
const curlCases = flag("curl", 10);
const pohCases = flag("poh", 10);
const CURL = 0.5;
const long = flag("long", 2400);
const json = args.includes("--json");

const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const f3 = (v) => (Number.isFinite(v) ? v.toFixed(3) : "n/a");

async function score(seed, marks, extra = {}) {
  const c = makeCase(seed, { marks, long, curl: extra.curl || 0, penOverHighlight: !!extra.poh });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet, ...(extra.lift || {}) });
  if (!r.ok) return { seed, ok: false, reason: r.reason };
  const { w, h } = r.size;
  const truthPen = renderPenMask(c.desc, w, h);
  const skip = printMask(c.desc, w, h, 2);
  const page = [[0, 0], [c.desc.sheet.w, 0], [c.desc.sheet.w, c.desc.sheet.h], [0, c.desc.sheet.h]].map(([x, y]) => apply(r.H, { x, y }));
  return {
    seed,
    ok: true,
    tilt: c.truth.tilt,
    marked: r.marked,
    codeOk: r.codeOk && r.sheetId === c.desc.sheet.id,
    corner: marks ? cornerError(r.corners, c.truth.corners) : NaN,
    page: cornerError(page, c.truth.pageCorners),
    penIoU: maskIoU(r.penMask, truthPen, skip),
    ...(({ precision, recall }) => ({ penP: precision, penR: recall }))(maskPR(r.penMask, truthPen, skip)),
    penIoUFull: maskIoU(r.penMask, truthPen),
    strokeIoU: maskIoU(strokesMask(r.strokes, c.desc.sheet, w, h), truthPen, skip),
    strokes: r.strokes.length,
    pens: c.desc.pens.length,
    hlF1: highlightF1(r.highlights, c.desc),
    residual: r.residual,
    ms: r.timings.total,
  };
}

function summary(rows, label) {
  const ok = rows.filter((r) => r.ok);
  const s = {
    label,
    cases: rows.length,
    failed: rows.length - ok.length,
    codeOk: ok.filter((r) => r.codeOk).length,
    cornerMax: Math.max(...ok.map((r) => r.corner).filter(Number.isFinite)),
    cornerMean: mean(ok.map((r) => r.corner).filter(Number.isFinite)),
    pageMax: Math.max(...ok.map((r) => r.page)),
    penIoU: mean(ok.map((r) => r.penIoU)),
    penIoUMin: Math.min(...ok.map((r) => r.penIoU)),
    penIoUFull: mean(ok.map((r) => r.penIoUFull)),
    penP: mean(ok.map((r) => r.penP)),
    penR: mean(ok.map((r) => r.penR)),
    strokeIoU: mean(ok.map((r) => r.strokeIoU)),
    hlF1: mean(ok.map((r) => r.hlF1)),
    hlF1Min: Math.min(...ok.map((r) => r.hlF1)),
    residual: mean(ok.map((r) => r.residual)),
    msMean: mean(ok.map((r) => r.ms)),
    msMax: Math.max(...ok.map((r) => r.ms)),
  };
  return s;
}

const marked = [];
for (let seed = 1; seed <= cases; seed += 1) {
  const row = await score(seed, true);
  marked.push(row);
  if (!json) console.log(`case ${seed} ${row.ok ? `tilt ${f3(row.tilt)} corner ${f3(row.corner)} pen ${f3(row.penIoU)} full ${f3(row.penIoUFull)} stroke ${f3(row.strokeIoU)} hl ${f3(row.hlF1)} code ${row.codeOk} ${Math.round(row.ms)} ms` : `failed ${row.reason}`}`);
}
const plain = [];
for (let seed = 1001; seed <= 1000 + unmarked; seed += 1) {
  const row = await score(seed, false);
  plain.push(row);
  if (!json) console.log(`unmarked ${seed} ${row.ok ? `page ${f3(row.page)} pen ${f3(row.penIoU)} hl ${f3(row.hlF1)} residual ${f3(row.residual)}` : `failed ${row.reason}`}`);
}
const curled = [];
const curledFlat = [];
for (let seed = 2001; seed <= 2000 + curlCases; seed += 1) {
  const on = await score(seed, true, { curl: CURL });
  const off = await score(seed, true, { curl: CURL, lift: { field: false } });
  curled.push(on);
  curledFlat.push(off);
  if (!json) console.log(`curl ${seed} field on pen ${f3(on.penIoU)} stroke ${f3(on.strokeIoU)} hl ${f3(on.hlF1)} | off pen ${f3(off.penIoU)} stroke ${f3(off.strokeIoU)} hl ${f3(off.hlF1)}`);
}
const poh = [];
for (let seed = 3001; seed <= 3000 + pohCases; seed += 1) {
  const row = await score(seed, true, { poh: true });
  poh.push(row);
  if (!json) console.log(`pen over highlighter ${seed} pen ${f3(row.penIoU)} P ${f3(row.penP)} R ${f3(row.penR)} hl ${f3(row.hlF1)}`);
}
const a = summary(marked, "marked");
const b = plain.length ? summary(plain, "unmarked") : null;
const cOn = curled.length ? summary(curled, "curl, field on") : null;
const cOff = curledFlat.length ? summary(curledFlat, "curl, field off") : null;
const pOn = poh.length ? summary(poh, "pen over highlighter") : null;
const gates = {
  corner: a.cornerMax < 3,
  penIoU: a.penIoU >= 0.8,
  hlF1: a.hlF1 >= 0.9,
};
if (json) {
  console.log(JSON.stringify({ marked: a, unmarked: b, curl: cOn, curlNoField: cOff, penOverHighlight: pOn, gates }, null, 2));
} else {
  for (const s of [a, b, cOn, cOff, pOn].filter(Boolean)) {
    console.log(`\n${s.label}: ${s.cases} cases, ${s.failed} failed, code read ${s.codeOk}`);
    console.log(`  corner error max ${f3(s.cornerMax)} px, mean ${f3(s.cornerMean)} px; page corner max ${f3(s.pageMax)} px`);
    console.log(`  pen ink IoU mean ${f3(s.penIoU)} (min ${f3(s.penIoUMin)}), precision ${f3(s.penP)}, recall ${f3(s.penR)}, full mask ${f3(s.penIoUFull)}; stroke IoU ${f3(s.strokeIoU)}`);
    console.log(`  highlight F1 mean ${f3(s.hlF1)} (min ${f3(s.hlF1Min)}); residual ${f3(s.residual)}; lift ${Math.round(s.msMean)} ms mean, ${Math.round(s.msMax)} ms max`);
  }
  console.log(`\ngates: corner < 3 px ${gates.corner ? "pass" : "FAIL"}, pen IoU >= 0.80 ${gates.penIoU ? "pass" : "FAIL"}, highlight F1 >= 0.90 ${gates.hlF1 ? "pass" : "FAIL"}`);
}
if (!Object.values(gates).every(Boolean)) process.exitCode = 1;
