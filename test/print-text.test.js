// MN-12 item 1: the text layout model. Every printed line is one character range of one block, inside its column.
import assert from "node:assert/strict";
import test from "node:test";

import { markRects } from "../src/model/lift/marks.js";
import {
  BAND_COLORS, breakLines, decodeTextMap, fontOf, layoutText, lineHeightOf, monoMeasure, normalizeLayout, sheetFrame,
  encodeTextMap, lineAt, linesBeside, marginOf, rangesInBox, textHash, textOriginalSvg, textRecordFields, textSheetSvg,
} from "../src/model/print-text.js";
import { parseSheetRecord, sheetRecord } from "../src/model/print-sheet.js";

const measure = monoMeasure(0.5);
const WORDS = ["tea", "leaves", "steep", "slowly", "in", "water", "that", "has", "just", "come", "off", "the", "boil", "and", "the", "colour", "deepens", "minute", "by", "minute"];
const para = (n, seed = 0) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(" ");
// Line boxes are kept to 0.1 mm.
const inside = (box, outer) => box[0] >= outer[0] - 0.06 && box[1] >= outer[1] - 0.06
  && box[0] + box[2] <= outer[0] + outer[2] + 0.06 && box[1] + box[3] <= outer[1] + outer[3] + 0.06;
const overlaps = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

test("lines are greedy by words, cover every word exactly once, and never pass the width", () => {
  const text = para(60);
  const font = fontOf("p", 4);
  const width = 70;
  const lines = breakLines(text, width, measure, font);
  assert.ok(lines.length > 3);
  let words = 0;
  for (const [i, l] of lines.entries()) {
    const s = text.slice(l.start, l.end);
    assert.equal(s, s.trim(), "no space at either end of a line");
    assert.ok(measure(s, font) <= width + 1e-9, `line ${i} fits`);
    words += s.split(" ").length;
    if (i + 1 < lines.length) {
      const nextWord = text.slice(lines[i + 1].start, lines[i + 1].end).split(" ")[0];
      assert.ok(measure(`${s} ${nextWord}`, font) > width, `line ${i} is full (greedy)`);
    }
  }
  assert.equal(words, 60);
  assert.equal(lines.map((l) => text.slice(l.start, l.end)).join(" "), text);
});

test("a word longer than the line is split where it fills the line; a newline breaks the line", () => {
  const font = fontOf("p", 4);
  const long = "x".repeat(100);
  const lines = breakLines(`ab ${long} cd`, 40, measure, font);
  assert.deepEqual(lines.map((l) => l.end - l.start), [2, 20, 20, 20, 20, 20, 2]);
  const hard = breakLines("one two\nthree", 400, measure, font);
  assert.deepEqual(hard, [{ start: 0, end: 7 }, { start: 8, end: 13 }]);
});

test("one column: a wide note margin on the right, clear of the column and the corner marks", () => {
  for (const paper of ["letter", "a4"]) {
    const f = sheetFrame({ paper });
    assert.equal(f.columns.length, 1);
    assert.equal(f.margins.length, 1);
    const [col] = f.columns;
    const [mar] = f.margins;
    assert.ok(mar[0] > col[0] + col[2], "margin right of the column");
    assert.ok(mar[2] >= 50, "a wide margin");
    for (const mark of markRects({ w: f.w, h: f.h })) {
      const m = [mark.x, mark.y, mark.w, mark.h];
      for (const b of [col, mar, f.head]) assert.ok(!overlaps(b, m), `${paper}: no box on a mark`);
    }
  }
  const left = sheetFrame({ side: "left" });
  assert.ok(left.margins[0][0] < left.columns[0][0]);
  assert.ok(sheetFrame({ side: "outer" }, 0).margins[0][0] > sheetFrame({ side: "outer" }, 0).columns[0][0], "outer: right on sheet 1");
  assert.ok(sheetFrame({ side: "outer" }, 1).margins[0][0] < sheetFrame({ side: "outer" }, 1).columns[0][0], "outer: left on sheet 2");
});

test("two columns: a narrow margin beside each column, on its outer side", () => {
  const f = sheetFrame({ columns: 2 });
  assert.equal(f.columns.length, 2);
  const [c0, c1] = f.columns;
  const [m0, m1] = f.margins;
  assert.ok(m0[0] + m0[2] <= c0[0] && c0[0] + c0[2] < c1[0] && c1[0] + c1[2] <= m1[0]);
  assert.ok(m0[2] < 30 && m1[2] === m0[2]);
  assert.equal(normalizeLayout({ columns: 2 }).size < normalizeLayout({}).size, true, "two columns set a smaller size");
});

test("layout: every line maps to a range of its block, sits in its column and the column fills before the next", () => {
  const blocks = [
    { id: "h", text: "On steeping", kind: "h1" },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, text: para(40 + (i % 5) * 9, i), kind: i % 6 === 3 ? "li" : i % 7 === 4 ? "quote" : "p", level: i % 3 })),
  ];
  for (const columns of [1, 2]) {
    const out = layoutText({ title: "A note on tea", blocks, layout: { columns }, measure });
    assert.ok(out.sheets.length >= 2, `${columns} columns: several sheets`);
    const seen = new Map();
    for (const sheet of out.sheets) {
      let last = { col: 0, y: -1 };
      for (const line of sheet.lines) {
        assert.ok(inside(line.box, sheet.columns[line.col]), "line inside its column");
        assert.ok(line.col > last.col || line.box[1] > last.y, "reading order");
        last = { col: line.col, y: line.box[1] };
        if (line.block === null) continue;
        const text = out.blocks.get(line.block).text;
        const piece = text.slice(line.start, line.end);
        assert.ok(piece.length > 0 && piece === piece.trim());
        const font = fontOf(line.kind, out.layout.size);
        assert.ok(Math.abs(line.box[2] - measure(piece, font)) < 0.1, "box width is the measured width");
        assert.equal(line.box[3], lineHeightOf(line.kind, out.layout.size));
        seen.set(line.block, (seen.get(line.block) || "") + (seen.has(line.block) ? " " : "") + piece);
      }
    }
    for (const b of blocks) assert.equal(seen.get(b.id), b.text, `${b.id}: every word printed once, in order`);
  }
});

test("a heading keeps with the next line", () => {
  const filler = Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, text: para(22, i), kind: "p" }));
  for (let n = 1; n < 40; n += 1) {
    const blocks = [...filler.slice(0, n), { id: "h", text: "Brewing", kind: "h2" }, { id: "after", text: para(30), kind: "p" }];
    const out = layoutText({ blocks, layout: {}, measure });
    const lines = out.sheets.flatMap((s) => s.lines.map((l) => ({ ...l, sheet: s.index })));
    const h = lines.findIndex((l) => l.block === "h");
    const next = lines[h + 1];
    assert.equal(next.block, "after");
    assert.ok(next.sheet === lines[h].sheet && next.col === lines[h].col, `n=${n}: heading and next line together`);
  }
});

test("maxSheets cuts the text and says so; a list item's first line carries the bullet", () => {
  const blocks = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, text: para(50, i), kind: i % 2 ? "li" : "p" }));
  const out = layoutText({ blocks, layout: {}, measure, maxSheets: 3 });
  assert.equal(out.sheets.length, 3);
  assert.equal(out.more, true);
  const li = out.sheets[0].lines.filter((l) => l.kind === "li");
  assert.ok(li.some((l) => l.lead) && li.some((l) => !l.lead));
  for (const l of li) assert.equal(l.lead, l.start === 0);
  assert.equal(layoutText({ blocks: blocks.slice(0, 2), layout: {}, measure }).more, false);
});

// ---- item 2: the printed sheet ----

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");

test("the sheet prints one <text> per mapped line, at the mapped place and stretched to the mapped width", () => {
  const blocks = [
    { id: "a", text: "Bridges & <spans> carry \"loads\" across rivers. " + para(80), kind: "p" },
    { id: "b", text: para(40, 3), kind: "li" },
    { id: "c", text: para(30, 5), kind: "quote" },
  ];
  const plan = layoutText({ title: "A note on bridges", blocks, layout: {}, measure });
  const svg = textSheetSvg(plan, 0, { id: 4242, title: "A note on bridges", measure });
  const sheet = plan.sheets[0];
  const texts = [...svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)].map((m) => ({ a: attrs(m[1]), body: unesc(m[2]) }));
  const lines = texts.filter((t) => t.a.textLength);
  assert.equal(lines.length, sheet.lines.length, "one stretched <text> per line");
  sheet.lines.forEach((line, i) => {
    const t = lines[i];
    assert.equal(Number(t.a.x), Math.round(line.box[0] * 100) / 100);
    assert.equal(Number(t.a.textLength), Math.round(line.box[2] * 100) / 100);
    assert.equal(t.a.lengthAdjust, "spacing");
    const y = Number(t.a.y);
    assert.ok(y > line.box[1] && y < line.box[1] + line.box[3], "baseline inside the line box");
    const want = line.block === null ? "A note on bridges".slice(line.start, line.end) : plan.blocks.get(line.block).text.slice(line.start, line.end);
    assert.equal(t.body, want);
  });
  assert.equal(texts.filter((t) => t.body === "•").length, 1, "the list item's bullet");
  assert.ok(/<text[^>]*>1 \/ 1<\/text>/.test(svg), "running head");
  assert.ok(svg.includes("fill-rule=\"evenodd\""), "corner marks");
  assert.ok(svg.includes("data-sheet=\"4242\""));
  assert.ok(!/<foreignObject|<tspan/.test(svg), "nothing the browser could wrap");
});

test("highlights already on the text print as light bands over exactly their words", () => {
  const text = "The arch pushes outward and the abutments push back.";
  const plan = layoutText({ blocks: [{ id: "x", text, kind: "p" }], layout: {}, measure });
  const start = text.indexOf("pushes");
  const end = start + "pushes outward".length;
  const svg = textSheetSvg(plan, 0, { id: 7, marks: [{ block: "x", start, end, color: "green" }], measure });
  const rects = [...svg.matchAll(/<rect\b([^>]*)\/>/g)].map((m) => attrs(m[1])).filter((a) => a["fill-opacity"]);
  assert.equal(rects.length, 1);
  const line = plan.sheets[0].lines[0];
  const font = fontOf("p", plan.layout.size);
  assert.ok(Math.abs(Number(rects[0].x) - (line.box[0] + measure(text.slice(0, start), font))) < 0.15);
  assert.ok(Math.abs(Number(rects[0].width) - measure(text.slice(start, end), font)) < 0.15);
  assert.ok(Number(rects[0]["fill-opacity"]) <= 0.35, "light");
  assert.equal(rects[0].fill, BAND_COLORS.green);
});

// ---- item 3: the sheet record ----

const fullPlan = (columns, paper = "letter") => layoutText({
  title: "A short history of the suspension bridge",
  blocks: Array.from({ length: 120 }, (_, i) => ({ id: `uid${String(i).padStart(6, "0")}`, text: para(30 + (i % 4) * 25, i), kind: i % 9 === 0 ? "h2" : i % 5 === 2 ? "li" : "p" })),
  layout: { columns, paper },
  measure: monoMeasure(0.42),
});

test("a text sheet record keeps source, layout and a compact line map, under 4 KB for a full sheet", () => {
  for (const columns of [1, 2]) {
    for (const paper of ["letter", "a4"]) {
      const plan = fullPlan(columns, paper);
      const k = plan.sheets.length > 2 ? 1 : 0;
      const marks = [{ block: plan.sheets[k].lines[3].block, start: 0, end: 12, color: "yellow" }];
      const fields = textRecordFields(plan, k, { source: { kind: "page", uid: "pageUid01", title: "Bridges" }, title: "A short history of the suspension bridge", marks, measure });
      const rec = sheetRecord({ id: 12345, kind: "text", paper, w: plan.sheets[k].w, h: plan.sheets[k].h, made: Date.UTC(2026, 11, 15), label: "Letter", print: { margin: "narrow" }, ...fields });
      const size = JSON.stringify(rec.props.plexus.sheet.map).length;
      assert.ok(plan.sheets[k].lines.length > (columns === 2 ? 70 : 35), `a full sheet (${plan.sheets[k].lines.length} lines)`);
      assert.ok(size < 4096, `${columns} col ${paper}: map is ${size} bytes`);
      if (process.env.PT_SIZES) console.log(`${columns} col ${paper}: ${plan.sheets[k].lines.length} lines, ${size} bytes`);
      const parsed = parseSheetRecord({ uid: "rec1", string: rec.string, props: JSON.parse(JSON.stringify(rec.props)) });
      assert.ok(parsed, "parses");
      assert.equal(parsed.kind, "text");
      assert.equal(parsed.source.uid, "pageUid01");
      assert.deepEqual(parsed.layout, plan.layout);
      const back = decodeTextMap(parsed);
      assert.equal(back.lines.length, plan.sheets[k].lines.length);
      back.lines.forEach((line, i) => {
        const want = plan.sheets[k].lines[i];
        assert.deepEqual(line.box, want.box);
        assert.equal(line.block, want.block);
        assert.equal(line.start, want.start);
        assert.equal(line.end, want.end);
        assert.equal(line.col, want.col);
        assert.equal(line.lead, want.lead);
      });
      assert.deepEqual(back.columns, plan.sheets[k].columns);
      assert.deepEqual(back.margins, plan.sheets[k].margins);
      assert.deepEqual(back.marks, marks);
      for (const b of back.blocks) {
        const text = b.id === null ? "A short history of the suspension bridge" : plan.blocks.get(b.id).text;
        assert.equal(b.hash, textHash(text));
      }
    }
  }
});

test("Roam-shaped props (colon keys) read back, old board and PDF records stay readable, a broken text record does not", () => {
  const plan = fullPlan(1);
  const fields = textRecordFields(plan, 0, { source: { kind: "web", uid: "card01" }, title: "T" });
  const rec = sheetRecord({ id: 99, kind: "text", paper: "letter", w: 215.9, h: 279.4, made: 1, ...fields });
  const colon = (v) => (Array.isArray(v) ? v.map(colon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [`:${k}`, colon(x)])) : v);
  const parsed = parseSheetRecord({ uid: "r", string: rec.string, props: colon(rec.props) });
  assert.equal(decodeTextMap(parsed).lines.length, plan.sheets[0].lines.length);
  const board = sheetRecord({ id: 5, kind: "board", rect: { x: 0, y: 0, w: 100, h: 130 }, paper: "letter", w: 215.9, h: 279.4, made: 1 });
  assert.deepEqual(parseSheetRecord({ uid: "b", string: board.string, props: board.props }).rect, { x: 0, y: 0, w: 100, h: 130 });
  const pdf = sheetRecord({ id: 6, kind: "pdf", page: { pdfUrl: "u", pageIndex: 2 }, box: { x: 1, y: 2, w: 3, h: 4 }, paper: "letter", w: 215.9, h: 279.4, made: 1 });
  assert.equal(parseSheetRecord({ uid: "p", string: pdf.string, props: pdf.props }).page.pageIndex, 2);
  const broken = JSON.parse(JSON.stringify(rec.props));
  delete broken.plexus.sheet.map;
  assert.equal(parseSheetRecord({ uid: "x", string: rec.string, props: broken }), null);
  assert.notEqual(textHash("tea"), textHash("tee"));
  assert.equal(textHash("tea"), textHash("tea"));
});

// ---- item 4: the original ----

test("the original rebuilds the printed ink from the record and today's text; changed blocks are left out and named", () => {
  const title = "A note on tea";
  const blocks = [
    { id: "a", text: para(50, 1), kind: "p" },
    { id: "b", text: para(20, 2), kind: "li" },
    { id: "c", text: para(35, 3), kind: "quote" },
    { id: "d", text: para(25, 4), kind: "p" },
  ];
  const marks = [{ block: "a", start: 4, end: 30, color: "yellow" }, { block: "c", start: 0, end: 10, color: "blue" }];
  const plan = layoutText({ title, blocks, layout: {}, measure });
  const fields = textRecordFields(plan, 0, { source: { kind: "page", uid: "pg", title }, title, marks, measure });
  const rec = parseSheetRecord({ uid: "r", ...sheetRecord({ id: 321, kind: "text", paper: "letter", w: plan.sheets[0].w, h: plan.sheets[0].h, made: 1, ...fields }) });
  const printed = textSheetSvg(plan, 0, { id: 321, title, marks, measure });
  const inkOf = (svg) => svg.replace(/^<svg[^>]*><rect[^>]*\/>/, "").replace(/<\/svg>$/, "");
  const same = textOriginalSvg(rec, blocks, { title, measure });
  assert.deepEqual(same.changed, []);
  assert.equal(same.titleChanged, false);
  assert.ok(printed.includes(inkOf(same.svg)), "unchanged text: the original is the printed sheet without its marks");
  assert.ok(!same.svg.includes("evenodd"), "no corner marks in the original");

  const edited = blocks.map((b) => (b.id === "c" ? { ...b, text: `${b.text} and a new last sentence` } : b)).filter((b) => b.id !== "d");
  const after = textOriginalSvg(rec, new Map(edited.map((b) => [b.id, b.text])), { title, measure });
  assert.deepEqual(after.changed.sort(), ["c", "d"]);
  const lineTexts = [...after.svg.matchAll(/textLength="[^"]*"[^>]*>([^<]*)</g)].map((m) => unesc(m[1]));
  const cWords = plan.sheets[0].lines.filter((l) => l.block === "c").map((l) => blocks[2].text.slice(l.start, l.end));
  for (const t of cWords) assert.ok(!lineTexts.includes(t) || plan.sheets[0].lines.some((l) => l.block !== "c" && l.block !== null && plan.blocks.get(l.block).text.slice(l.start, l.end) === t));
  assert.equal(lineTexts.length, plan.sheets[0].lines.filter((l) => l.block !== "c" && l.block !== "d").length);
  const bands = [...after.svg.matchAll(/fill-opacity/g)].length;
  assert.equal(bands, plan.sheets[0].lines.filter((l) => l.block === "a" && l.start < 30 && l.end > 4).length, "the changed block's band is left out too");
  const renamed = textOriginalSvg(rec, blocks, { title: "Another title", measure });
  assert.equal(renamed.titleChanged, true);
  assert.equal(textOriginalSvg({ kind: "text" }, blocks, { measure }).svg, "");
});

// ---- item 5: reading the map ----

// A proportional font for the map tests, so a cut by character count is not exact.
const propMeasure = (text, font) => {
  let em = 0;
  for (const ch of String(text)) em += ch === " " || "iltf.,;'".includes(ch) ? 0.3 : "mw".includes(ch) ? 0.85 : ch >= "A" && ch <= "Z" ? 0.68 : 0.52;
  return em * font.size;
};
const wordIndex = (text, i) => (text.slice(0, i).match(/\S+/g) || []).length;
// A small deterministic random.
const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

test("rangesInBox: generated highlighter boxes come back as the words under them, never off by more than one word", () => {
  for (const columns of [1, 2]) {
    const blocks = Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, text: para(30 + (i % 3) * 20, i), kind: "p" }));
    const plan = layoutText({ blocks, layout: { columns }, measure: propMeasure });
    const sheet = plan.sheets[0];
    const texts = new Map([...plan.blocks].map(([id, b]) => [id, b.text]));
    const random = rng(columns * 7 + 1);
    const lines = sheet.lines.filter((l) => l.block !== null);
    for (let trial = 0; trial < 300; trial += 1) {
      const line = lines[Math.floor(random() * lines.length)];
      const text = texts.get(line.block);
      const s = text.slice(line.start, line.end);
      const words = [...s.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
      const a = Math.floor(random() * words.length);
      const z = a + Math.floor(random() * (words.length - a));
      const font = fontOf(line.kind, plan.layout.size);
      const full = propMeasure(s, font);
      const x = (i) => line.box[0] + (line.box[2] * propMeasure(s.slice(0, i), font)) / full;
      const jitter = () => (random() - 0.5) * 0.8;
      const box = { x: x(words[a][0]) + jitter(), y: line.box[1] + line.box[3] * 0.15 + jitter() / 2, w: 0, h: line.box[3] * 0.7 };
      box.w = x(words[z][1]) + jitter() - box.x;
      for (const opts of [{ texts }, { texts, measure: propMeasure, size: plan.layout.size }, {}]) {
        const got = rangesInBox(sheet, box, opts);
        if (!opts.texts) { assert.ok(got.length <= 1); continue; }
        if (a === z && !got.length) continue; // a one-word band jittered off its middle: at most that word is lost
        assert.equal(got.length, 1, `trial ${trial}`);
        assert.equal(got[0].block, line.block);
        const want = [line.start + words[a][0], line.start + words[z][1]];
        assert.ok(Math.abs(wordIndex(text, got[0].start) - wordIndex(text, want[0])) <= 1, `trial ${trial}: start within a word`);
        assert.ok(Math.abs(wordIndex(text, got[0].end) - wordIndex(text, want[1])) <= 1, `trial ${trial}: end within a word`);
        if (opts.measure) assert.deepEqual([got[0].start, got[0].end], want, "measured cut is exact");
      }
    }
  }
});

test("rangesInBox joins the lines of one block a box covers whole, and keeps blocks apart", () => {
  const blocks = [{ id: "a", text: para(90, 1), kind: "p" }, { id: "b", text: para(40, 2), kind: "p" }];
  const plan = layoutText({ blocks, layout: {}, measure });
  const sheet = plan.sheets[0];
  const la = sheet.lines.filter((l) => l.block === "a");
  const col = sheet.columns[0];
  const two = { x: col[0], y: la[1].box[1] + 0.5, w: col[2], h: la[2].box[1] + la[2].box[3] - la[1].box[1] - 1 };
  assert.deepEqual(rangesInBox(sheet, two, { texts: plan.blocks }), [{ block: "a", start: la[1].start, end: la[2].end }]);
  const lastA = la[la.length - 1];
  const firstB = sheet.lines.find((l) => l.block === "b");
  const across = { x: col[0], y: lastA.box[1] + 0.5, w: col[2], h: firstB.box[1] + firstB.box[3] - lastA.box[1] - 1 };
  assert.deepEqual(rangesInBox(sheet, across, { texts: plan.blocks }), [
    { block: "a", start: lastA.start, end: lastA.end },
    { block: "b", start: firstB.start, end: firstB.end },
  ]);
  const encoded = { w: sheet.w, h: sheet.h, map: encodeTextMap(plan, 0, {}) };
  assert.deepEqual(rangesInBox(encoded, two, { texts: plan.blocks }), rangesInBox(sheet, two, { texts: plan.blocks }), "reads a record too");
});

test("linesBeside, marginOf and lineAt read side bars, margin notes and lines by column", () => {
  const blocks = Array.from({ length: 60 }, (_, i) => ({ id: `b${i}`, text: para(25, i), kind: "p" }));
  const plan = layoutText({ blocks, layout: { columns: 2 }, measure });
  const sheet = plan.sheets[0];
  const [m0, m1] = sheet.margins;
  const c0 = sheet.lines.filter((l) => l.col === 0);
  const c1 = sheet.lines.filter((l) => l.col === 1);
  const bar = (m, from, to) => ({ x: m[0] + m[2] / 2 - 1, y: from.box[1] + 0.3, w: 2, h: to.box[1] + to.box[3] - from.box[1] - 0.6 });
  const left = linesBeside(sheet, bar(m0, c0[3], c0[6]));
  assert.ok(left.length >= 1);
  assert.equal(left[0].start, c0[3].start);
  assert.equal(left[left.length - 1].end, c0[6].end);
  assert.ok(left.every((r) => c0.some((l) => l.block === r.block)), "left margin reads the left column");
  const right = linesBeside(sheet, bar(m1, c1[0], c1[1]));
  assert.ok(right.every((r) => c1.some((l) => l.block === r.block)), "right margin reads the right column");
  assert.deepEqual(marginOf(sheet, { x: m1[0] + 1, y: m1[1] + 10 }), { margin: 1, column: 1 });
  assert.deepEqual(marginOf(sheet, [m0[0] + 1, m0[1] + 10]), { margin: 0, column: 0 });
  assert.deepEqual(marginOf(sheet, { x: sheet.columns[1][0] + 5, y: 100 }), { margin: -1, column: 1 });
  assert.deepEqual(marginOf(sheet, { x: 1, y: 100 }), { margin: -1, column: 0 });
  const l = c1[4];
  assert.equal(lineAt(sheet, l.box[1] + l.box[3] / 2, 1), l);
  assert.equal(lineAt(sheet, l.box[1] + l.box[3] / 2, 0)?.col, 0);
  assert.equal(lineAt(sheet, 2, 0), null);
  const one = layoutText({ blocks, layout: {}, measure }).sheets[0];
  assert.deepEqual(marginOf(one, { x: one.margins[0][0] + 3, y: 80 }), { margin: 0, column: 0 });
});
