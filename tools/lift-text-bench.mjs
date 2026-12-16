// MN-13 item 6: lift accuracy on generated text sheets. node tools/lift-text-bench.mjs [sheets=20] [notesOn=5]
// 20 sheets of 5 highlights (100) and 2 notes with an arrow on each of the first 5 (10) by default. Prints the counts
// the brief asks for: highlights whose first and last word are both right, notes tied to the right highlight, and
// marks that landed in a block they were not drawn in.
import { liftPhoto } from "../src/model/lift/index.js";
import { planTextLift } from "../src/model/lift-apply.js";
import { splitMarginNotes } from "../src/model/lift-text.js";
import { TEXT_MEASURE, scoreTextCase, textCase } from "../test/fixtures/lift-text-synth.js";

const sheets = Number(process.argv[2]) || 20;
const notesOn = Number(process.argv[3] ?? 5);
const out = { hl: 0, hlOk: 0, hlFound: 0, offStart: 0, offEnd: 0, notes: 0, notesOk: 0, wrongBlock: 0, extra: 0, ul: 0, failed: 0 };
const misses = [];
const t0 = Date.now();
for (let seed = 1; seed <= sheets; seed += 1) {
  const withNotes = seed <= notesOn;
  const c = textCase(seed, { count: 5, notes: withNotes ? 2 : 0, underlines: seed % 4 === 0 ? 1 : 0 });
  const r = splitMarginNotes(await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet }), c.record);
  if (!r.ok) { out.failed += 1; out.hl += c.truth.highlights.length; out.notes += c.truth.notes.length; misses.push({ seed, reason: r.reason }); continue; }
  const blocks = [...c.texts].map(([id, text]) => ({ id, text }));
  const plan = planTextLift({ record: c.record, result: r, source: { kind: "web", cardUid: "card", blocks }, measure: TEXT_MEASURE });
  const s = scoreTextCase(plan, c);
  out.hl += s.hl.length;
  out.hlOk += s.hl.filter((x) => x.ok).length;
  out.hlFound += s.hl.filter((x) => x.found).length;
  out.offStart += s.hl.filter((x) => x.found && x.startOff > 0).length;
  out.offEnd += s.hl.filter((x) => x.found && x.endOff > 0).length;
  out.notes += s.notes.length;
  out.notesOk += s.notes.filter((x) => x.ok).length;
  out.wrongBlock += s.wrongBlock;
  out.extra += s.extra;
  out.ul += c.truth.underlines.length;
  out.ulOk = (out.ulOk || 0) + s.ul.filter((x) => x.ok).length;
  s.hl.forEach((x, i) => { if (!x.ok) misses.push({ seed, hl: i, ...x, truth: c.truth.highlights[i] }); });
  s.notes.forEach((x, i) => { if (!x.ok) misses.push({ seed, note: i, ...x }); });
}
console.log(JSON.stringify({ ...out, ms: Date.now() - t0 }));
for (const m of misses) console.log(JSON.stringify(m));
