// MN-13 items 2-4: what a lift of a printed text sheet writes. A web article gets highlight rows as the web reader keeps
// them, an EPUB chapter the EPUB rows, a Roam page ^^highlights^^ in its block strings; a handwritten note a margin
// note with its ink and one link per further passage; a mark on text that changed since printing goes by hand.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { INK_KEY } from "../src/model/pdf-annot-read.js";
import { EPUB_PROP } from "../src/model/epub-source.js";
import { WEB_PROP, webHighlightRecord } from "../src/model/web-card.js";
import { encodeTextMap, layoutText, monoMeasure, visibleText as printedText } from "../src/model/print-text.js";
import { shownQuote, sourceRange, textSheetOf, wrapRanges } from "../src/model/lift-text.js";
import { landedEntries, linkCount, linkKey, linkRows, planCounts, planTextLift, readerColorOf, textPlanWrites, textWriteOps } from "../src/model/lift-apply.js";
import { matchSpan, readLinks, spansOf, visibleText as coreText } from "../src/vendor/margin/core/index.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const measure = monoMeasure(0.5);
const WORDS = ["tea", "leaves", "steep", "slowly", "in", "water", "that", "has", "just", "come", "off", "the", "boil", "and", "a", "colour", "deepens", "minute", "by", "cup"];
const para = (n, seed = 0) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(" ");

// A sheet printed from blocks [{ id, text }]; marks are given as printed character ranges and drawn where they print.
function sheetOf(blocks, title = "A note on tea") {
  const plan = layoutText({ title, blocks, layout: { paper: "letter" }, measure });
  const record = { w: plan.sheets[0].w, h: plan.sheets[0].h, layout: plan.layout, map: encodeTextMap(plan, 0, { title, measure }) };
  const sheet = textSheetOf(record);
  const S = { w: record.w, h: record.h };
  return { record, sheet, S };
}
const xOf = (line, i) => line.box[0] + (line.box[2] * (i - line.start)) / (line.end - line.start);
const frac = (b, S) => ({ x: b.x / S.w, y: b.y / S.h, w: b.w / S.w, h: b.h / S.h });
// The band over printed [s, e) of a block (on the line that holds s; the tests keep a mark on one line).
function bandOf(sheet, block, s, e) {
  const line = sheet.lines.find((l) => l.block === block && l.start <= s && s < l.end);
  const [, y, , h] = line.box;
  return { x: xOf(line, s), y: y + h * 0.1, w: xOf(line, Math.min(e, line.end)) - xOf(line, s), h: h * 0.85, line };
}
const wordRange = (text, word, nth = 0) => {
  let at = -1;
  for (let k = 0; k <= nth; k += 1) at = text.indexOf(word, at + 1);
  return [at, at + word.length];
};

// A lift result: highlights and underlines over ranges, notes in the left margin, arrows from a note to a mark.
function resultOf(S, sheet, spec) {
  const result = { ok: true, sheet: S, strokes: [], highlights: [], marks: [] };
  for (const m of spec) {
    if (m.kind === "highlight") {
      // One band per printed line the range runs over.
      const ids = [];
      let first = null;
      for (const l of sheet.lines.filter((x) => x.block === m.block && x.start < m.e && m.s < x.end)) {
        const b = bandOf(sheet, m.block, Math.max(m.s, l.start), Math.min(m.e, l.end));
        first = first || b;
        result.highlights.push({ ...frac(b, S), color: m.color || "yellow" });
        ids.push(result.highlights.length - 1);
      }
      result.marks.push({ id: m.id, kind: "highlight", color: m.color || "yellow", box: frac(first, S), highlights: ids, strokes: [], lines: [] });
    } else if (m.kind === "underline") {
      const b = bandOf(sheet, m.block, m.s, m.e);
      const under = { x: b.x, y: b.line.box[1] + b.line.box[3] * 0.92, w: b.w, h: 0.4 };
      result.strokes.push({ color: "#2050c0", width: 0.4, points: [{ x: under.x, y: under.y }, { x: under.x + under.w, y: under.y }] });
      result.marks.push({ id: m.id, kind: "underline", color: m.color || "", box: frac(under, S), strokes: [result.strokes.length - 1], highlights: [], lines: [frac({ x: b.x, y: b.y, w: b.w, h: b.h }, S)] });
    } else if (m.kind === "sidebar") {
      const lines = sheet.lines.filter((l) => l.block === m.block).slice(m.from, m.to + 1);
      const mar = sheet.margins[0];
      const box = { x: mar[0] + 2, y: lines[0].box[1] + 0.3, w: 0.6, h: lines[lines.length - 1].box[1] + lines[lines.length - 1].box[3] - lines[0].box[1] - 0.6 };
      result.strokes.push({ color: "#202020", width: 0.5, points: [{ x: box.x, y: box.y }, { x: box.x, y: box.y + box.h }] });
      result.marks.push({ id: m.id, kind: "sidebar", color: "", box: frac(box, S), strokes: [result.strokes.length - 1], highlights: [], lines: [] });
    } else if (m.kind === "note") {
      const line = sheet.lines.filter((l) => l.block === m.block)[m.line || 0];
      const mar = sheet.margins[0];
      const box = { x: mar[0] + 3, y: line.box[1] + 0.4, w: 25, h: line.box[3] - 0.8 };
      const pts = [0, 0.3, 0.6, 1].map((t) => ({ x: box.x + box.w * t, y: box.y + box.h * (t % 0.6) }));
      result.strokes.push({ color: "#202020", width: 0.4, points: pts });
      result.marks.push({ id: m.id, kind: "note", color: "#202020", box: frac(box, S), strokes: [result.strokes.length - 1], highlights: [], lines: [], anchors: (m.to || []).map((to, i) => ({ mark: to, via: "arrow", by: `${m.id}a${i}` })) });
      (m.to || []).forEach((to, i) => {
        result.strokes.push({ color: "#202020", width: 0.4, points: [{ x: box.x + box.w, y: box.y }, { x: box.x + box.w + 8, y: box.y + 1 }] });
        result.marks.push({ id: `${m.id}a${i}`, kind: "arrow", color: "#202020", box: frac({ x: box.x + box.w, y: box.y, w: 8, h: 1 }, S), strokes: [result.strokes.length - 1], highlights: [], lines: [], from: m.id, to, linksNote: m.id });
      });
    } else if (m.kind === "drawing") {
      result.strokes.push({ color: "#202020", width: 0.4, points: [{ x: 5, y: 5 }, { x: 9, y: 9 }] });
      result.marks.push({ id: m.id, kind: "drawing", color: "#202020", box: frac({ x: 5, y: 5, w: 4, h: 4 }, S), strokes: [result.strokes.length - 1], highlights: [], lines: [] });
    }
  }
  return result;
}
const counter = (prefix = "u") => {
  let n = 0;
  return () => `${prefix}${String((n += 1)).padStart(6, "0")}`;
};
const kidsOf = (ops, uid) => ops.filter((o) => o.type === "create" && o.parentUid === uid);

// ---- web ----
function webCase() {
  const paragraphs = [para(30, 1), "**Bridges over the water**", para(40, 3)];
  const blocks = [{ id: "p0", text: paragraphs[0] }, { id: "p1", text: "Bridges over the water" }, { id: "p2", text: paragraphs[2] }];
  const { record, sheet, S } = sheetOf(blocks);
  const source = { kind: "web", cardUid: "card1", highlightsUid: "", paragraphs, blocks };
  return { blocks, paragraphs, record, sheet, S, source };
}

test("web: a highlight and an underline become highlight rows with their place, colour and mark", () => {
  const { blocks, record, sheet, S, source } = webCase();
  const [s1, e1] = wordRange(blocks[0].text, "steep");
  const [s2, e2] = wordRange(blocks[2].text, "boil");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "p0", s: s1, e: e1, color: "green" },
    { id: "u1", kind: "underline", block: "p2", s: s2, e: e2 },
  ]);
  const plan = planTextLift({ record, result, source });
  assert.deepEqual(plan.spans.map((sp) => [sp.markId, sp.kind, sp.ranges]), [["h1", "highlight", [{ block: "p0", start: s1, end: e1 }]], ["u1", "underline", [{ block: "p2", start: s2, end: e2 }]]]);
  assert.deepEqual(planCounts(plan), { pen: 0, highlights: 1, underlines: 1, bars: 0, notes: 0, arrows: 0, other: 0, total: 2 });
  const made = textWriteOps({ plan, source, generateUid: counter() });
  assert.equal(made.ok, true);
  const header = made.ops[0];
  assert.deepEqual([header.parentUid, header.string], ["card1", "Highlights"]);
  const rows = kidsOf(made.ops, header.uid);
  assert.deepEqual(rows.map((r) => r.string), ['> "steep"', '> "boil"']);
  const rec = rows.map((r) => webHighlightRecord(r.props));
  assert.deepEqual(rec[0], { position: { para: 0, offset: s1, length: 5 }, color: "green" });
  assert.deepEqual(rec[1].position.para, 2);
  assert.equal(rec[1].mark, "underline");
  assert.equal(rows[1].props[WEB_PROP].web, "card1");
  assert.equal(made.landing.length, 2);
  // A card that has its Highlights row already: the rows go under it.
  const again = textWriteOps({ plan, source: { ...source, highlightsUid: "hl0" }, generateUid: counter() });
  assert.deepEqual(again.ops.map((o) => o.parentUid), ["hl0", "hl0"]);
});

test("web: a note tied to two highlights is a child of the first, with a labelled link to the second's row", () => {
  const { blocks, record, sheet, S, source } = webCase();
  const [s1, e1] = wordRange(blocks[0].text, "steep");
  const [s2, e2] = wordRange(blocks[2].text, "boil");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "p0", s: s1, e: e1 },
    { id: "h2", kind: "highlight", block: "p2", s: s2, e: e2 },
    { id: "n1", kind: "note", block: "p0", to: ["h1", "h2"] },
  ]);
  const links = new Map([[linkKey("n1", "h2"), { label: "contradicts" }]]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "brew it longer"]]), links });
  assert.equal(plan.marginNotes.length, 1);
  assert.equal(linkCount(plan), 1);
  const rows = linkRows({ result, plan, links, words: plan.words });
  assert.deepEqual(rows[0].rows.map((r) => [r.mark, r.child, r.label]), [["h1", true, "about"], ["h2", false, "contradicts"]]);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const h1Row = made.rows.h1;
  const h2Row = made.rows.h2;
  const note = kidsOf(made.ops, h1Row)[0];
  assert.equal(note.string, "brew it longer");
  assert.deepEqual(note.needs, [h1Row], "the note waits for its row");
  const kids = kidsOf(made.ops, note.uid);
  assert.equal(kids[0].string, "✎ Ink · 1 stroke");
  const ink = kids[0].props[INK_KEY];
  assert.equal(ink.v, 1);
  assert.ok(ink.paths.length === 1 && ink.sheet.w > 0);
  assert.equal(kids[1].string, `contradicts:: ((${h2Row}))`);
  assert.deepEqual(kids[1].needs, [h2Row], "a link waits for the row it points at");
  assert.equal(made.ops.filter((o) => o.props?.plexus).length, 0, "no plexus props on notes or links");
  // The note's fingerprint and its arrows' fingerprints land on the note.
  assert.equal(made.landing.filter((l) => l.uid === note.uid).length, 3);
});

test("web: a lone note in the margin hangs under a bar row over the lines beside it", () => {
  const { record, sheet, S, source } = webCase();
  const result = resultOf(S, sheet, [{ id: "n1", kind: "note", block: "p2", line: 1 }]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "see the river"]]) });
  assert.equal(plan.spans.length, 1);
  assert.equal(plan.spans[0].beside, true);
  const line = sheet.lines.filter((l) => l.block === "p2")[1];
  assert.deepEqual(plan.spans[0].ranges, [{ block: "p2", start: line.start, end: line.end }]);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const row = made.ops.find((o) => o.props?.[WEB_PROP]);
  assert.equal(row.props[WEB_PROP].mark, "bar");
  assert.equal(kidsOf(made.ops, row.uid)[0].string, "see the river");
  assert.equal(made.landing.filter((l) => l.uid === row.uid).length, 0, "the bar row is no mark of its own");
});

// ---- EPUB ----
test("EPUB: rows under the book's Highlights with chapter offsets; the container is made once", () => {
  const texts = [para(30, 2), para(35, 4)];
  const blocks = [{ id: "b0", text: texts[0] }, { id: "b2", text: texts[1] }];
  const { record, sheet, S } = sheetOf(blocks);
  const starts = new Map([["b0", 0], ["b2", texts[0].length + 20]]);
  const chapterText = `${texts[0]}${" ".repeat(20)}${texts[1]}`;
  const source = { kind: "epub", epubUid: "book1", chapter: 3, chapterTitle: "Steeping", href: "ch3.xhtml", containerUid: "", starts, chapterText, blocks };
  const [s1, e1] = wordRange(texts[0], "water");
  const [s2, e2] = wordRange(texts[1], "colour");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "b0", s: s1, e: e1, color: "#ff5a5a" },
    { id: "u1", kind: "underline", block: "b2", s: s2, e: e2 },
  ]);
  const plan = planTextLift({ record, result, source });
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const box = made.ops[0];
  assert.deepEqual([box.parentUid, box.string], ["book1", "Highlights"]);
  const rows = kidsOf(made.ops, box.uid);
  assert.equal(rows.length, 2);
  const p = rows.map((r) => r.props[EPUB_PROP]);
  assert.deepEqual([p[0].chapter, p[0].offset, p[0].length, p[0].color, p[0].href], [3, s1, e1 - s1, "pink", "ch3.xhtml"]);
  assert.deepEqual([p[1].offset, p[1].mark], [starts.get("b2") + s2, "underline"]);
  assert.equal(chapterText.slice(p[1].offset, p[1].offset + p[1].length), "colour");
  assert.equal(readerColorOf("#ff5a5a"), "pink");
  const kept = textWriteOps({ plan, source: { ...source, containerUid: "hl9" }, generateUid: counter() });
  assert.deepEqual(kept.ops.map((o) => o.parentUid), ["hl9", "hl9"]);
});

// ---- Roam page ----
function pageCase() {
  const strings = new Map([
    ["blk000001", `Green **tea** leaves steep in [[water]] near ((kettle001)) and the ^^old marks^^ stay put ${para(12, 2)}`],
    ["blk000002", `The bridge over the river carries the road across ${para(20, 4)}`],
    ["blk000003", `A third block that \`code words\` keeps ${para(10, 6)}`],
  ]);
  const resolve = (uid) => (uid === "kettle001" ? "the old kettle" : "");
  const blocks = [...strings].map(([id, s]) => ({ id, text: printedText(s, { resolve }).text }));
  const { record, sheet, S } = sheetOf(blocks);
  const source = { kind: "page", blocks, strings, resolve };
  return { strings, resolve, blocks, record, sheet, S, source };
}

test("page: highlights wrap their words in ^^ ^^ through bold, page refs and a resolved block ref", () => {
  const { strings, blocks, record, sheet, S, source } = pageCase();
  const t1 = blocks[0].text;
  const [a] = wordRange(t1, "tea");
  const [, b] = wordRange(t1, "kettle");
  const [c, d] = wordRange(blocks[1].text, "bridge");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: a, e: b },
    { id: "u1", kind: "underline", block: "blk000002", s: c, e: d },
  ]);
  const plan = planTextLift({ record, result, source });
  assert.deepEqual(plan.byHand, []);
  assert.deepEqual(plan.updates.map((u) => u.uid), ["blk000001", "blk000002"]);
  assert.equal(plan.updates[0].string.startsWith("Green ^^**tea** leaves steep in [[water]] near ((kettle001))^^ and"), true);
  assert.equal(plan.updates[1].string.startsWith("The ^^bridge^^ over"), true);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  assert.deepEqual(made.ops.map((o) => [o.type, o.uid]), [["update", "blk000001"], ["update", "blk000002"]]);
  assert.deepEqual(made.landing.map((l) => l.uid), ["blk000001", "blk000002"]);
  assert.equal(strings.get("blk000001").includes("^^**tea**"), false, "the plan writes nothing itself");
});

test("page: a highlight over one already there becomes one span; one inside it is lifted already; a bar is kept as ink", () => {
  const { blocks, record, sheet, S, source } = pageCase();
  const t1 = blocks[0].text;
  const [a] = wordRange(t1, "and");
  const [, b] = wordRange(t1, "old", 1);
  const [m0, m1] = wordRange(t1, "marks");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: a, e: b },
    { id: "s1", kind: "sidebar", block: "blk000002", from: 0, to: 0 },
  ]);
  const plan = planTextLift({ record, result, source });
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].string.includes("^^and the old marks^^ stay"), true, plan.updates[0].string);
  assert.deepEqual(plan.keptInk.map((k) => [k.markId, k.kind]), [["s1", "bar"]]);
  assert.deepEqual(planCounts(plan).bars, 0);
  const inside = planTextLift({ record, result: resultOf(S, sheet, [{ id: "h2", kind: "highlight", block: "blk000001", s: m0, e: m1 }]), source });
  assert.deepEqual([inside.updates.length, inside.already], [0, ["h2"]]);
});

test("page: words inside inline code go by hand with the reason", () => {
  const { blocks, record, sheet, S, source } = pageCase();
  const [a, b] = wordRange(blocks[2].text, "code");
  const plan = planTextLift({ record, result: resultOf(S, sheet, [{ id: "h1", kind: "highlight", block: "blk000003", s: a, e: b }]), source });
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.byHand.map((x) => [x.markId, x.reason]), [["h1", "in-code"]]);
});

test("page: a note tied to two passages is a child of the first block, with a span link quoting the second", () => {
  const { blocks, record, sheet, S, source } = pageCase();
  const [a, b] = wordRange(blocks[0].text, "leaves");
  const [c, d] = wordRange(blocks[1].text, "river");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: a, e: b },
    { id: "h2", kind: "highlight", block: "blk000002", s: c, e: d },
    { id: "n1", kind: "note", block: "blk000001", to: ["h1", "h2"] },
  ]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "same water"]]) });
  const n = plan.marginNotes[0];
  assert.deepEqual(n.home.block, "blk000001");
  assert.deepEqual(n.links.map((l) => [l.label, l.block, l.quote]), [["about", "blk000002", "river"]]);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const note = kidsOf(made.ops, "blk000001")[0];
  assert.equal(note.string, "same water");
  assert.equal(note.needs, undefined, "an existing block needs no wait");
  const kids = kidsOf(made.ops, note.uid);
  assert.deepEqual(kids.map((k) => k.string), ["✎ Ink · 1 stroke", "about:: ((blk000002))"]);
  assert.deepEqual(kidsOf(made.ops, kids[1].uid).map((k) => k.string), ["quote:: river"]);
  // The quote names the highlight the margin-notes core finds in the block once it is written.
  const after = plan.updates.find((u) => u.uid === "blk000002").string;
  assert.ok(matchSpan(spansOf(after), "river") >= 0);
});

test("PF-4 page: a note tied to two highlights in one block is its child, with a span link quoting the second", () => {
  const { blocks, record, sheet, S, source } = pageCase();
  const [a, b] = wordRange(blocks[0].text, "leaves");
  const [c, d] = wordRange(blocks[0].text, "steep");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: a, e: b },
    { id: "h2", kind: "highlight", block: "blk000001", s: c, e: d },
    { id: "n1", kind: "note", block: "blk000001", to: ["h1", "h2"] },
  ]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "both about heat"]]) });
  assert.deepEqual(linkRows({ result, plan }).map((g) => g.rows.map((r) => [r.mark, r.child])), [[["h1", true], ["h2", false]]]);
  assert.equal(linkCount(plan), 1);
  assert.deepEqual(plan.byHand, []);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const note = kidsOf(made.ops, "blk000001")[0];
  assert.equal(note.string, "both about heat");
  const build = (uid) => ({ uid, string: made.ops.find((o) => o.uid === uid)?.string ?? "", children: kidsOf(made.ops, uid).map((k, i) => ({ ...build(k.uid), order: i })) });
  const links = readLinks(build(note.uid)).map((l) => [l.label, l.target, l.quote]);
  assert.deepEqual(links, [["about", "blk000001", "steep"]], "what the dialog counts is what is written");
  const after = plan.updates.find((u) => u.uid === "blk000001").string;
  assert.ok(matchSpan(spansOf(after), "steep") >= 0);
});

test("PF-4 page: a link the margin-notes core refuses goes by hand and is not counted", () => {
  const strings = new Map([["blk000001", "Tea leaves steep slowly in water"], ["blk.00002", "The kettle sings before the boil"]]);
  const blocks = [...strings].map(([id, s]) => ({ id, text: printedText(s).text }));
  const { record, sheet, S } = sheetOf(blocks);
  const source = { kind: "page", blocks, strings, resolve: () => "" };
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: 4, e: 10 },
    { id: "h2", kind: "highlight", block: "blk.00002", s: 4, e: 10 },
    { id: "n1", kind: "note", block: "blk000001", to: ["h1", "h2"] },
  ]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "heat"]]) });
  assert.equal(linkCount(plan), 0);
  assert.deepEqual(plan.byHand.map((x) => [x.markId, x.kind, x.reason]), [["n1", "link", "link"]]);
});

test("page: a lone note is a child of the block beside it", () => {
  const { record, sheet, S, source } = pageCase();
  const plan = planTextLift({ record, result: resultOf(S, sheet, [{ id: "n1", kind: "note", block: "blk000002" }]), source, texts: new Map([["n1", "check this"]]) });
  assert.equal(plan.marginNotes[0].home.block, "blk000002");
  const made = textWriteOps({ plan, source, generateUid: counter() });
  assert.equal(kidsOf(made.ops, "blk000002")[0].string, "check this");
});

// PF-1: a lift never wraps an attribute, a value of one, a span link's quote:: or a task macro; a note never hangs
// under one. Made-up blocks: a task date, a span link with its quote, a user's own attributes, a bare one with a value.
function attrPageCase() {
  const strings = new Map([
    ["blk000001", "Steep the leaves for three minutes in water just off the boil"],
    ["blk000002", "BT_attrDue:: [[December 16th, 2026]]"],
    ["blk000010", "Same water for the second pot"],
    ["blk000003", "about:: ((blk000001))"],
    ["blk000004", "quote:: short steep"],
    ["blk000005", "Colour:: green"],
    ["blk000006", "Notes::"],
    ["blk000007", "the cup cools fast"],
    ["blk000008", "{{[[TODO]]}} buy oolong"],
  ]);
  const parents = new Map([["blk000003", "blk000010"], ["blk000004", "blk000003"], ["blk000007", "blk000006"]]);
  const resolve = (uid) => strings.get(uid) || "";
  const blocks = [...strings].map(([id, s]) => ({ id, text: printedText(s, { resolve }).text }));
  const { record, sheet, S } = sheetOf(blocks);
  return { strings, parents, blocks, record, sheet, S, source: { kind: "page", blocks, strings, parents, resolve } };
}
const ATTR_LINES = ["blk000002", "blk000003", "blk000004", "blk000005", "blk000006", "blk000007"];

test("page: a highlight on an attribute line or a value of one goes by hand; a task keeps its macro first", () => {
  const { strings, parents, blocks, record, sheet, S, source } = attrPageCase();
  const whole = (id) => ({ id: `h-${id}`, kind: "highlight", block: id, s: 0, e: blocks.find((b) => b.id === id).text.length });
  const result = resultOf(S, sheet, [...ATTR_LINES, "blk000008"].map(whole));
  const plan = planTextLift({ record, result, source });
  assert.deepEqual(plan.byHand.map((x) => [x.markId, x.reason]).sort(), ATTR_LINES.map((id) => [`h-${id}`, "attribute"]));
  assert.deepEqual(plan.updates.map((u) => [u.uid, u.string]), [["blk000008", "{{[[TODO]]}} ^^buy oolong^^"]]);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const after = new Map(strings);
  for (const o of made.ops) if (o.type === "update") after.set(o.uid, o.string);
  for (const id of ATTR_LINES) assert.equal(after.get(id), strings.get(id), id);
  // The span link under the second note reads the same before and after.
  const tree = (m, uid) => ({ uid, string: m.get(uid), children: [...parents].filter(([, p]) => p === uid).map(([k], i) => ({ ...tree(m, k), order: i })) });
  const links = (m) => readLinks(tree(m, "blk000010")).map((l) => [l.label, l.target, l.quote]);
  assert.deepEqual(links(after), links(strings));
  assert.deepEqual(links(after), [["about", "blk000001", "short steep"]]);
  // A band over only the task box leaves no words: by hand.
  const box = planTextLift({ record, result: resultOf(S, sheet, [{ id: "hb", kind: "highlight", block: "blk000008", s: 0, e: 1 }]), source });
  assert.deepEqual([box.updates, box.byHand.map((x) => [x.markId, x.reason])], [[], [["hb", "task-only"]]]);
});

test("page: a lone note beside an attribute line, or tied to a highlight on one, goes by hand with the same reason", () => {
  const { record, sheet, S, source, blocks } = attrPageCase();
  const lone = planTextLift({ record, result: resultOf(S, sheet, [{ id: "n1", kind: "note", block: "blk000002" }]), source, texts: new Map([["n1", "due soon"]]) });
  assert.deepEqual(lone.marginNotes, []);
  assert.deepEqual(lone.byHand.map((x) => [x.markId, x.kind, x.reason]), [["n1", "note", "attribute"]]);
  assert.equal(textWriteOps({ plan: lone, source, generateUid: counter() }).ok, false, "nothing is written");
  const len = blocks.find((b) => b.id === "blk000005").text.length;
  const tied = planTextLift({ record, result: resultOf(S, sheet, [{ id: "h1", kind: "highlight", block: "blk000005", s: 0, e: len }, { id: "n2", kind: "note", block: "blk000005", to: ["h1"] }]), source, texts: new Map([["n2", "like the leaf"]]) });
  assert.deepEqual(tied.marginNotes, []);
  assert.deepEqual(tied.byHand.map((x) => [x.markId, x.reason]).sort(), [["h1", "attribute"], ["n2", "attribute"]]);
});

// ---- changed text, second lift, cap ----
test("a mark on a block whose text changed goes by hand, and so does a note's link to it; nothing is guessed", () => {
  const { blocks, record, sheet, S, source } = pageCase();
  const [a, b] = wordRange(blocks[0].text, "leaves");
  const [c, d] = wordRange(blocks[1].text, "river");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "blk000001", s: a, e: b },
    { id: "h2", kind: "highlight", block: "blk000002", s: c, e: d },
    { id: "n1", kind: "note", block: "blk000001", to: ["h1", "h2"] },
  ]);
  const plan = planTextLift({ record, result, source, changed: ["blk000002"], texts: new Map([["n1", "x"]]) });
  assert.deepEqual(plan.byHand.map((x) => [x.markId, x.kind, x.reason]), [["h2", "highlight", "changed"], ["n1", "link", "changed"]]);
  assert.deepEqual(plan.updates.map((u) => u.uid), ["blk000001"]);
  assert.deepEqual(plan.marginNotes[0].links, []);
  // A block gone from the source counts as changed.
  const gone = planTextLift({ record, result, source: { ...source, blocks: blocks.filter((x) => x.id !== "blk000001") } });
  assert.ok(gone.byHand.some((x) => x.markId === "h1" && x.reason === "changed"));
});

test("lifting the same photo twice adds nothing; a drawing stays ink", () => {
  const { blocks, record, sheet, S, source } = webCase();
  const [s1, e1] = wordRange(blocks[0].text, "steep");
  const result = resultOf(S, sheet, [
    { id: "h1", kind: "highlight", block: "p0", s: s1, e: e1 },
    { id: "n1", kind: "note", block: "p0", to: ["h1"] },
    { id: "d1", kind: "drawing" },
  ]);
  const plan = planTextLift({ record, result, source, texts: new Map([["n1", "note"]]) });
  assert.deepEqual(plan.keptInk.map((k) => k.markId), ["d1"]);
  const made = textWriteOps({ plan, source, generateUid: counter() });
  const existing = landedEntries(made.landing, made.ops.map((o) => o.uid));
  const again = planTextLift({ record, result, source, existing, texts: new Map([["n1", "note"]]) });
  assert.equal(textPlanWrites(again), 0);
  assert.deepEqual(new Set(again.already), new Set(["h1", "n1", "n1a0"]));
  assert.equal(textWriteOps({ plan: again, source, generateUid: counter() }).ok, false);
});

test("a lift past the write cap keeps the first marks and lists the rest for later", () => {
  const { blocks, record, sheet, S, source } = webCase();
  const words = ["tea", "leaves", "steep", "slowly", "water"];
  const spec = words.map((w, i) => {
    const [s, e] = wordRange(blocks[0].text, w);
    return { id: `h${i}`, kind: "highlight", block: "p0", s, e };
  });
  const plan = planTextLift({ record, result: resultOf(S, sheet, spec), source, cap: 4 });
  assert.equal(plan.writes <= 4, true);
  assert.equal(plan.spans.length, 3);
  assert.deepEqual(plan.later, ["h4", "h3"]);
});

// ---- the printed text and the margin-notes core's ----
test("print-text's visibleText and the margin-notes core's agree on offsets for plain, bold, [[page]] and ^^highlight^^", () => {
  for (const s of ["plain words here", "some **bold** words", "a [[page]] link", "a ^^marked^^ span", "#[[tag]] and more"]) {
    const pt = printedText(s);
    const core = coreText(s);
    if (s.startsWith("#")) {
      // A tag: the words map back to the same source characters.
      assert.equal(pt.toSource(pt.text.indexOf("tag")), core.toSource(core.text.indexOf("tag")));
      continue;
    }
    assert.equal(pt.text, core.text, s);
    for (let k = 0; k < pt.text.length; k += 1) assert.equal(pt.toSource(k), core.toSource(k), `${s} @${k}`);
  }
  // Where they differ: a ((block)) ref (PT prints the words it points at, the core keeps the uid) and {{...}}.
  const ref = "see ((abcdefghi)) here";
  assert.equal(printedText(ref, { resolve: () => "the kettle" }).text, "see the kettle here");
  assert.equal(coreText(ref).text.includes("((abcdefghi))"), true);
  // sourceRange runs a range ending inside a resolved ref to the ref's end, so the wrap never cuts it.
  assert.deepEqual(sourceRange(ref, 4, 7, { resolve: () => "the kettle" }), { start: 4, end: 17 });
  assert.equal(shownQuote(ref, 0, 3), "see");
});

test("wrapRanges: right to left, joins overlapping ranges, takes in a highlight it overlaps", () => {
  const s = "one two ^^three^^ four five";
  const got = wrapRanges(s, [{ start: 0, end: 3 }, { start: 4, end: 12 }, { start: 23, end: 27 }]);
  assert.equal(got.string, "^^one^^ ^^two three^^ four ^^five^^");
  assert.deepEqual(got.failed, []);
  assert.deepEqual(got.done, [0, 1, 2]);
});

// ---- session: an update op ----
test("writeLift: an update op rewrites the block string and counts as landed", async () => {
  const fake = createFakeRoam({ pullMany: true });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "blk1", string: "tea leaves steep" }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 12, kind: "board", rect: { x: 0, y: 0, w: 215.9, h: 279.4 }, paper: "letter", w: 215.9, h: 279.4, made: 1, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  const rec = sheetsOnBoard(host, "b1")[0];
  const res = await session.writeLift({
    sheetUid: rec.uid,
    items: [],
    external: [{ type: "update", uid: "blk1", string: "tea ^^leaves^^ steep", expect: "tea leaves steep" }, { type: "create", parentUid: "blk1", uid: "note1", string: "why" }],
    landing: [{ uid: "blk1", fp: { k: "h", b: [10, 10, 5, 2] } }],
  });
  assert.equal(res.ok, true);
  assert.equal(fake.block("blk1").string, "tea ^^leaves^^ steep");
  assert.deepEqual(fake.children("blk1").map((u) => fake.block(u).string), ["why"]);
  const lifted = sheetsOnBoard(host, "b1")[0];
  assert.ok(JSON.stringify(fake.block(lifted.uid).props).includes('"uid":"blk1"'), "the wrapped block is on the record");
});

test("PF-2 writeLift: an update writes only over the string its plan read, never into the block Roam is editing; one read", async () => {
  const fake = createFakeRoam({ pullMany: true });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "blk1", string: "tea leaves steep" }, { uid: "blk2", string: "the kettle sings" }, { uid: "blk3", string: "a cup cools" }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 12, kind: "board", rect: { x: 0, y: 0, w: 215.9, h: 279.4 }, paper: "letter", w: 215.9, h: 279.4, made: 1, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  const rec = sheetsOnBoard(host, "b1")[0];
  const boardString = fake.block("b1").string;
  await host.updateString("blk1", "tea leaves steep, then the user typed this sentence");
  fake.api.ui.getFocusedBlock = () => ({ "block-uid": "blk3", "window-id": "main" });
  fake.pullLog = [];
  const res = await session.writeLift({
    sheetUid: rec.uid,
    items: [],
    external: [
      { type: "update", uid: "blk1", string: "tea ^^leaves^^ steep", expect: "tea leaves steep" },
      { type: "update", uid: "blk2", string: "the ^^kettle^^ sings", expect: "the kettle sings" },
      { type: "update", uid: "blk3", string: "a ^^cup^^ cools", expect: "a cup cools" },
      { type: "update", uid: "b1", string: "board string replaced" },
      { type: "create", parentUid: "blk1", uid: "note1", string: "why" },
    ],
    landing: [],
  });
  const reads = fake.pullLog.filter((p) => p.pattern === "[:block/uid :block/string]");
  fake.pullLog = null;
  assert.equal(res.ok, true);
  assert.deepEqual(reads.map((p) => p.many), [3], "one read for every planned update");
  assert.equal(fake.block("blk1").string, "tea leaves steep, then the user typed this sentence");
  assert.equal(fake.block("blk2").string, "the ^^kettle^^ sings");
  assert.equal(fake.block("blk3").string, "a cup cools", "the block Roam is editing is left alone");
  assert.equal(fake.block("b1").string, boardString, "an update with no expect is refused");
  assert.deepEqual(res.stale, ["blk1", "blk3"]);
  assert.equal(res.failed, 1);
  assert.deepEqual(res.landed.sort(), ["blk2", "note1"]);
});
