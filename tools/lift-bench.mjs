// Lift bench: scores the lift core (src/model/lift) on seeded synthetic photos.
// node tools/lift-bench.mjs [cases=40] [--unmarked=10] [--curl=10] [--poh=10] [--notes=20] [--long=2400] [--json]
//   [--calib <dir>] [--calib-only]
// Gates (spec P1.6): worst corner error under 3 px at 2400 px, mean pen ink IoU at least 0.80, mean highlight
// span F1 at least 0.90. Pen IoU leaves out pixels within 2 px of print, where pen on print cannot be seen; the
// full-mask IoU is printed beside it. The curl set (seeds 2001..) bends the paper 0.5 mm (a smooth non-affine warp) and is
// scored with the local shift field on and off. The pen-over-highlighter set (seeds 3001..) writes a coloured stroke
// across every band. Pen precision and recall are on ink pixels (Nakai 2008), print-near pixels left out like the IoU.
// Marks (spec P6): over the marked set and the notes set (seeds 4001.., three written notes each, some joined to their
// passage by an arrow), the share of true marks lifted as one mark of the right kind, of arrow ends joined to the
// right mark (or to none), and of notes anchored to the right passage (or to none). Gates: each at least 0.85.
// Print share (L4-8, not gated): the largest share of print that pen lies near, and how many lifts were suspect.
// Note rows (L4-2, not gated): the share of notes lifted as notes with as many handwriting rows as were written.
// Links (L7, not gated): `--links=N` lifts the six margin-note scenes of linkSheet (one note, several links) for seeds
// 1..N and prints anchor recall and precision over every true link.
// Calib (L4-5..8, not gated): `--calib <dir>` adds the generated photo set (tools/lift-calib.mjs), one line per photo;
// skipped when the folder or ImageMagick is missing. `--calib-only` runs that set alone.

import { liftPhoto } from "../src/model/lift/index.js";
import { calibAvailable, calibLine, runCalib } from "./lift-calib.mjs";
import { apply } from "../src/model/lift/homography.js";
import { LINK_SCENES, cornerError, highlightF1, makeCase, makeLinkCase, markScores, maskIoU, maskPR, printMask, renderPenMask, strokesMask } from "../test/fixtures/lift-synth.js";

const args = process.argv.slice(2);
const flag = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : def;
};
const cases = Number(args.find((a) => /^\d+$/.test(a)) || 40);
const unmarked = flag("unmarked", 10);
const curlCases = flag("curl", 10);
const pohCases = flag("poh", 10);
const notesCases = flag("notes", 20);
const linkSeeds = flag("links", 0);
const CURL = 0.5;
const long = flag("long", 2400);
const json = args.includes("--json");
const calibArg = args.findIndex((a) => a === "--calib" || a.startsWith("--calib="));
const calibDir = calibArg < 0 ? "" : args[calibArg].includes("=") ? args[calibArg].split("=")[1] : args[calibArg + 1] || "";
let calib = null;
if (calibDir) {
  if (calibAvailable(calibDir)) {
    calib = await runCalib(calibDir);
    if (!json) for (const r of calib) console.log(`calib ${calibLine(r)}`);
  } else if (!json) console.log(`calib: ${calibDir} (or magick) missing, skipped`);
}
if (args.includes("--calib-only")) {
  if (json) console.log(JSON.stringify({ calib }, null, 2));
  process.exit(0);
}

const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const f3 = (v) => (Number.isFinite(v) ? v.toFixed(3) : "n/a");

async function score(seed, marks, extra = {}) {
  const c = makeCase(seed, { marks, long, curl: extra.curl || 0, penOverHighlight: !!extra.poh, notes: extra.notes || 0 });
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
    printShare: r.printShare,
    suspect: !!r.suspect,
    ms: r.timings.total,
    classifyMs: r.timings.classify,
    marks: markScores(r, c.desc),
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
    printShareMax: Math.max(...ok.map((r) => r.printShare)),
    suspect: ok.filter((r) => r.suspect).length,
    msMean: mean(ok.map((r) => r.ms)),
    msMax: Math.max(...ok.map((r) => r.ms)),
    ...markSums(ok),
  };
  return s;
}

function markSums(rows) {
  const t = { classN: 0, classOk: 0, arrowN: 0, arrowOk: 0, anchorN: 0, anchorOk: 0, rowsN: 0, rowsOk: 0, spurious: 0 };
  for (const r of rows) for (const k of Object.keys(t)) t[k] += r.marks[k];
  return {
    marks: t.classN,
    classAcc: t.classN ? t.classOk / t.classN : NaN,
    arrowEnds: t.arrowN ? t.arrowOk / t.arrowN : NaN,
    arrowN: t.arrowN,
    anchors: t.anchorN ? t.anchorOk / t.anchorN : NaN,
    anchorN: t.anchorN,
    noteRows: t.rowsN ? t.rowsOk / t.rowsN : NaN,
    noteRowsN: t.rowsN,
    spurious: t.spurious,
    classifyMs: Math.max(...rows.map((r) => r.classifyMs)),
  };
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
const noted = [];
for (let seed = 4001; seed <= 4000 + notesCases; seed += 1) {
  const row = await score(seed, true, { notes: 3 });
  noted.push(row);
  if (!json) console.log(`notes ${seed} ${row.ok ? `class ${row.marks.classOk}/${row.marks.classN} arrow ends ${row.marks.arrowOk}/${row.marks.arrowN} anchors ${row.marks.anchorOk}/${row.marks.anchorN}` : `failed ${row.reason}`}`);
}
const links = { tp: 0, fp: 0, fn: 0, failed: 0 };
for (let seed = 1; seed <= linkSeeds; seed += 1) {
  for (const scene of LINK_SCENES) {
    const c = makeLinkCase(seed, scene, { long });
    const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
    if (!r.ok) { links.failed += 1; continue; }
    const s = markScores(r, c.desc);
    links.tp += s.linkTp; links.fp += s.linkFp; links.fn += s.linkFn;
    if (!json) console.log(`links ${seed} ${scene}: found ${s.linkTp} of ${s.linkTp + s.linkFn}, wrong ${s.linkFp}`);
  }
}
links.recall = links.tp + links.fn ? links.tp / (links.tp + links.fn) : NaN;
links.precision = links.tp + links.fp ? links.tp / (links.tp + links.fp) : NaN;
const a = summary(marked, "marked");
const b = plain.length ? summary(plain, "unmarked") : null;
const cOn = curled.length ? summary(curled, "curl, field on") : null;
const cOff = curledFlat.length ? summary(curledFlat, "curl, field off") : null;
const pOn = poh.length ? summary(poh, "pen over highlighter") : null;
const nOn = noted.length ? summary(noted, "notes") : null;
const markAll = markSums([...marked, ...noted].filter((r) => r.ok));
const gates = {
  corner: a.cornerMax < 3,
  penIoU: a.penIoU >= 0.8,
  hlF1: a.hlF1 >= 0.9,
  classAcc: markAll.classAcc >= 0.85,
  arrowEnds: markAll.arrowEnds >= 0.85,
  anchors: markAll.anchors >= 0.85,
};
if (json) {
  console.log(JSON.stringify({ marked: a, unmarked: b, curl: cOn, curlNoField: cOff, penOverHighlight: pOn, notes: nOn, marks: markAll, ...(linkSeeds ? { links } : {}), gates, calib }, null, 2));
} else {
  for (const s of [a, b, cOn, cOff, pOn, nOn].filter(Boolean)) {
    console.log(`\n${s.label}: ${s.cases} cases, ${s.failed} failed, code read ${s.codeOk}`);
    console.log(`  corner error max ${f3(s.cornerMax)} px, mean ${f3(s.cornerMean)} px; page corner max ${f3(s.pageMax)} px`);
    console.log(`  pen ink IoU mean ${f3(s.penIoU)} (min ${f3(s.penIoUMin)}), precision ${f3(s.penP)}, recall ${f3(s.penR)}, full mask ${f3(s.penIoUFull)}; stroke IoU ${f3(s.strokeIoU)}`);
    console.log(`  print share max ${f3(s.printShareMax)}, suspect ${s.suspect}`);
    console.log(`  highlight F1 mean ${f3(s.hlF1)} (min ${f3(s.hlF1Min)}); residual ${f3(s.residual)}; lift ${Math.round(s.msMean)} ms mean, ${Math.round(s.msMax)} ms max`);
    console.log(`  marks ${s.marks}: class ${f3(s.classAcc)}, arrow ends ${f3(s.arrowEnds)} of ${s.arrowN}, anchors ${f3(s.anchors)} of ${s.anchorN}, note rows ${f3(s.noteRows)} of ${s.noteRowsN}, spurious ${s.spurious}; classify ${Math.round(s.classifyMs)} ms max`);
  }
  console.log(`\nmarks (marked + notes, ${markAll.marks}): class ${f3(markAll.classAcc)}, arrow ends ${f3(markAll.arrowEnds)} of ${markAll.arrowN}, anchors ${f3(markAll.anchors)} of ${markAll.anchorN}, note rows ${f3(markAll.noteRows)} of ${markAll.noteRowsN}, spurious ${markAll.spurious}`);
  if (linkSeeds) console.log(`\nlinks (${linkSeeds} seeds x ${LINK_SCENES.length} scenes, ${links.failed} failed): recall ${f3(links.recall)} (${links.tp} of ${links.tp + links.fn}), precision ${f3(links.precision)} (${links.fp} wrong)`);
  console.log(`\ngates: corner < 3 px ${gates.corner ? "pass" : "FAIL"}, pen IoU >= 0.80 ${gates.penIoU ? "pass" : "FAIL"}, highlight F1 >= 0.90 ${gates.hlF1 ? "pass" : "FAIL"}`);
  console.log(`marks: class >= 0.85 ${gates.classAcc ? "pass" : "FAIL"}, arrow ends >= 0.85 ${gates.arrowEnds ? "pass" : "FAIL"}, anchors >= 0.85 ${gates.anchors ? "pass" : "FAIL"}`);
}
if (!Object.values(gates).every(Boolean)) process.exitCode = 1;
