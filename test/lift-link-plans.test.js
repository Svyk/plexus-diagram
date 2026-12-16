// L7: a lifted note tied to several highlights is ONE note linked to all of them. PDF: a child of its first anchor's
// highlight plus `label:: ((uid))` for each further anchor; board: a card with a labelled connection per link (and
// the attribute for a clipping's highlight). The link arrows and lines are those links, never marks of their own; a
// second lift of the same photo adds nothing.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import {
  checkLinkLabel, landedEntries, linkCount, linkKey, mergeBands, noteLinks, pdfWriteOps, planBoardLift, planCounts, planPdfLift,
} from "../src/model/lift-apply.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const SHEET = { w: 200, h: 100 };
const PDF_RECORD = { uid: "rp", kind: "pdf", w: 200, h: 100, box: { x: 0, y: 0, w: 200, h: 100 }, page: { pageIndex: 0 } };
const BOARD_RECORD = { uid: "rec1", id: 7, kind: "board", paper: "letter", w: 200, h: 100, rect: { x: 0, y: 0, w: 1000, h: 500 } };
const stroke = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color: "#202020" });
const PAGE = { pageNumber: 1, width: 600, height: 300 };

// Two highlights (h1 top, h2 lower), a margin note n1 tied to both: an arrow a1 to h1 and a plain line a2 to h2.
function twoLinks(over = {}) {
  return {
    ok: true, reason: "", sheet: SHEET,
    strokes: [stroke(10, 20, 20, 22), stroke(22, 20, 60, 12), stroke(22, 22, 60, 52), stroke(150, 80, 160, 82)],
    highlights: [{ color: "yellow", x: 0.3, y: 0.1, w: 0.3, h: 0.04 }, { color: "yellow", x: 0.3, y: 0.5, w: 0.3, h: 0.04 }],
    marks: [
      { id: "h1", kind: "highlight", color: "yellow", box: { x: 0.3, y: 0.1, w: 0.3, h: 0.04 }, strokes: [], highlights: [0] },
      { id: "h2", kind: "highlight", color: "yellow", box: { x: 0.3, y: 0.5, w: 0.3, h: 0.04 }, strokes: [], highlights: [1] },
      { id: "n1", kind: "note", color: "#202020", box: { x: 0.05, y: 0.2, w: 0.05, h: 0.03 }, strokes: [0], anchor: "h1",
        anchors: [{ mark: "h1", via: "arrow", by: "a1" }, { mark: "h2", via: "line", by: "a2" }] },
      { id: "a1", kind: "arrow", color: "#202020", box: { x: 0.11, y: 0.12, w: 0.19, h: 0.1 }, strokes: [1], from: "n1", to: "h1", linksNote: "n1", tail: { x: 0.11, y: 0.2 }, head: { x: 0.3, y: 0.12 } },
      { id: "a2", kind: "arrow", color: "#202020", box: { x: 0.11, y: 0.22, w: 0.19, h: 0.3 }, strokes: [2], from: "n1", to: "h2", linksNote: "n1", tail: { x: 0.11, y: 0.22 }, head: { x: 0.3, y: 0.52 } },
      { id: "p1", kind: "drawing", color: "#202020", box: { x: 0.75, y: 0.8, w: 0.05, h: 0.02 }, strokes: [3] },
    ],
    ...over,
  };
}
const TEXT = new Map([["n1", "both say less"]]);

function writePdf(plan, gen) {
  return pdfWriteOps({
    tree: [], pageUid: "page", authorTitle: "Reader", dateTitle: "December 15th, 2026", pageAttrs: { contentHash: "abc" },
    generateUid: gen, sheetUid: "rp",
    pages: [{ page: PAGE, highlights: mergeBands(plan.highlights, 0).map((h) => ({ ...h, text: "words" })), penNotes: plan.penNotes, textNotes: plan.textNotes }],
  });
}
const counter = () => { let n = 0; return () => `u${++n}`; };

test("labels: the contract's checks; a dropped or bad label falls back to about; links follow the anchors' order", () => {
  assert.deepEqual(checkLinkLabel(" contradicts "), { ok: true, label: "contradicts" });
  for (const [bad, reason] of [["", "empty"], ["quote", "reserved"], ["BT_attrDue", "reserved"], ["a::b", "has-colons"], ["two\nlines", "line-break"], ["x".repeat(61), "too-long"], ["roam/meta", "pass-through"]]) {
    assert.equal(checkLinkLabel(bad).reason, reason, bad);
  }
  const note = twoLinks().marks[2];
  assert.deepEqual(noteLinks(note).map((l) => [l.mark, l.via, l.label]), [["h1", "arrow", "about"], ["h2", "line", "about"]]);
  const links = new Map([[linkKey("n1", "h1"), { off: true }], [linkKey("n1", "h2"), { label: "quote" }]]);
  assert.deepEqual(noteLinks(note, links).map((l) => [l.mark, l.label]), [["h2", "about"]]);
  assert.deepEqual(noteLinks({ id: "n9", anchor: "h1" }).map((l) => [l.mark, l.via]), [["h1", "near"]], "a result from before L7 gives its one anchor");
});

test("PDF: one note under its first highlight, about:: ((second)) under the note, link strokes are no pen notes", () => {
  const plan = planPdfLift({ record: PDF_RECORD, result: twoLinks(), texts: TEXT });
  const h1 = plan.highlights.find((h) => h.markId === "h1");
  assert.equal(h1.notes.length, 1);
  assert.deepEqual(h1.notes[0].links, [{ label: "about", markId: "h2" }]);
  assert.equal(h1.notes[0].linkFps.length, 2, "both link strokes land with the note");
  assert.deepEqual(plan.penNotes.flatMap((p) => p.marks), ["p1"], "the arrow and the line are not pen notes");
  assert.equal(plan.textNotes.length, 0);
  assert.equal(linkCount(plan), 1);
  const made = writePdf(plan, counter());
  assert.ok(made.ok);
  const uidOf = (id) => made.marks[id];
  const note = made.ops.find((op) => op.string === "both say less");
  assert.equal(note.parentUid, uidOf("h1"));
  const link = made.ops[made.ops.length - 1];
  assert.equal(link.string, `about:: ((${uidOf("h2")}))`);
  assert.equal(link.parentUid, note.uid);
  assert.deepEqual(link.needs, [uidOf("h2")]);
  assert.ok(made.ops.findIndex((op) => op.uid === uidOf("h2")) < made.ops.indexOf(link), "the target is made first");
  assert.equal(made.landing.filter((l) => l.uid === note.uid).length, 3, "the note carries its own and both link fingerprints");
});

test("PDF: the dialog's label is written; one label over several anchors is one refs-only block; a dropped link stays ink", () => {
  const three = twoLinks();
  three.highlights.push({ color: "yellow", x: 0.3, y: 0.8, w: 0.3, h: 0.04 });
  three.marks.push({ id: "h3", kind: "highlight", color: "yellow", box: { x: 0.3, y: 0.8, w: 0.3, h: 0.04 }, strokes: [], highlights: [2] });
  three.marks[2] = { ...three.marks[2], anchors: [...three.marks[2].anchors, { mark: "h3", via: "near", by: null }] };
  const same = writePdf(planPdfLift({ record: PDF_RECORD, result: three, texts: TEXT }), counter());
  assert.equal(same.ops[same.ops.length - 1].string, `about:: ((${same.marks.h2})) ((${same.marks.h3}))`);
  const labelled = planPdfLift({ record: PDF_RECORD, result: three, texts: TEXT, links: new Map([[linkKey("n1", "h2"), { label: "contradicts" }]]) });
  const made = writePdf(labelled, counter());
  assert.deepEqual(made.ops.slice(-2).map((op) => op.string), [`contradicts:: ((${made.marks.h2}))`, `about:: ((${made.marks.h3}))`]);
  const dropped = planPdfLift({ record: PDF_RECORD, result: twoLinks(), texts: TEXT, links: new Map([[linkKey("n1", "h2"), { off: true }]]) });
  assert.deepEqual(dropped.highlights.find((h) => h.markId === "h1").notes[0].links, []);
  assert.ok(dropped.penNotes.some((p) => p.marks.includes("a2")), "the dropped link's line is lifted as ink");
});

test("PDF: a note whose first highlight was lifted before is a Note with links to the old and the new highlight", () => {
  const first = planPdfLift({ record: PDF_RECORD, result: twoLinks(), toggles: { pen: false } });
  const firstMade = writePdf(first, counter());
  const h1Only = landedEntries(firstMade.landing, [firstMade.marks.h1]);
  const plan = planPdfLift({ record: PDF_RECORD, result: twoLinks(), texts: TEXT, existing: h1Only });
  assert.equal(plan.textNotes.length, 1);
  assert.deepEqual(plan.textNotes[0].links, [{ label: "about", uid: firstMade.marks.h1 }, { label: "about", markId: "h2" }]);
  let n = 100;
  const made = writePdf(plan, () => `v${++n}`);
  const link = made.ops[made.ops.length - 1];
  assert.equal(link.string, `about:: ((${firstMade.marks.h1})) ((${made.marks.h2}))`);
  assert.deepEqual(link.needs, [made.marks.h2], "only a block of this lift is needed");
  const noteChild = made.ops.find((op) => op.string === "both say less");
  assert.equal(link.parentUid, noteChild.uid);
});

test("PDF: a second lift of the same photo adds no note, no link and no stroke", () => {
  const plan = planPdfLift({ record: PDF_RECORD, result: twoLinks(), texts: TEXT });
  const made = writePdf(plan, counter());
  const existing = landedEntries(made.landing, made.ops.map((op) => op.uid));
  const again = planPdfLift({ record: PDF_RECORD, result: twoLinks(), texts: TEXT, existing });
  assert.equal(planCounts(again).total, 0);
  assert.equal(linkCount(again), 0);
  assert.deepEqual(new Set(again.already), new Set(["h1", "h2", "n1", "a1", "a2", "p1"]));
});

test("board: a card with a labelled connection per link and the attribute for a clipping's highlight", () => {
  // h1 sits on a clipping; h2 is away from one (a band ink item).
  const clip = { uid: "clip1", rect: { x: 290, y: 0, w: 320, h: 150 }, face: { x: 290, y: 0, w: 320, h: 150 }, spec: { pdfUid: "pdf1", page: 1, frac: [0, 0, 1, 1] } };
  const plan = planBoardLift({ record: BOARD_RECORD, result: twoLinks(), texts: TEXT, clips: [clip], cards: [clip], links: new Map([[linkKey("n1", "h2"), { label: "contradicts" }]]) });
  assert.deepEqual(plan.notes.map((n) => n.key), ["note:n1"]);
  assert.equal(plan.notes[0].linkFps.length, 2);
  const links = plan.edges.filter((e) => e.link);
  assert.equal(plan.edges.length, 2, "the link arrows make no connections of their own");
  assert.deepEqual(links.map((e) => [e.from.key, e.to.uid || e.to.key, e.label]), [["note:n1", "clip1", "about"], ["note:n1", plan.ink.find((g) => g.layer === "band").key, "contradicts"]]);
  assert.deepEqual(plan.attrs, [{ key: "note:n1", markId: "n1", links: [{ label: "about", markId: "h1" }] }]);
  assert.deepEqual(plan.highlights[0].notes, [], "a note tied to two marks is not a child");
  // Tied to the clipping's highlight alone: a child, as before L7, and its arrow is no connection.
  const one = twoLinks();
  one.marks[2] = { ...one.marks[2], anchors: [one.marks[2].anchors[0]] };
  one.marks[4] = { ...one.marks[4], linksNote: null };
  const single = planBoardLift({ record: BOARD_RECORD, result: one, texts: TEXT, clips: [clip], cards: [clip] });
  assert.deepEqual(single.highlights[0].notes.map((n) => n.text), ["both say less"]);
  assert.equal(single.edges.filter((e) => e.from?.key === "note:n1" || e.markId === "a1").length, 0);
});

test("writeLift: a labelled connection, label:: ((uid)) under the new card, and no link to a block that failed", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 150, y: 200, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 11, kind: "board", rect: { x: 0, y: 0, w: 215.9, h: 279.4 }, paper: "letter", w: 215.9, h: 279.4, made: 1, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  const rec = sheetsOnBoard(host, "b1")[0];
  const res = await session.writeLift({
    sheetUid: rec.uid,
    items: [{ key: "note:n1", string: "both say less", rect: { x: 10, y: 10, w: 160, h: 60 }, layout: { type: "text", look: "sticky" } }],
    edges: [{ from: { key: "note:n1" }, to: { uid: "card1" }, label: "contradicts" }],
    external: [
      { uid: "hlGood", parentUid: "b1", string: "y #h/yellow" },
      { uid: "hlBad", parentUid: "no-such-parent", string: "x #h/yellow" },
      { uid: "tieBad", parentUid: "b1", string: "about:: ((hlBad))", needs: ["hlBad"] },
    ],
    attrs: [{ key: "note:n1", links: [{ label: "about", uid: "hlGood" }, { label: "about", uid: "hlBad" }, { label: "quote", uid: "hlGood" }] }],
  });
  assert.equal(res.ok, true);
  const noteUid = res.keys["note:n1"];
  assert.deepEqual(fake.children(noteUid).map((u) => fake.block(u).string), ["about:: ((hlGood))"]);
  assert.equal(fake.has("tieBad"), false, "a link to a block that was not written is skipped");
  const edge = [...session.board.edges.values()].find((e) => e.from === noteUid);
  assert.ok(edge, "the connection is made");
  assert.equal(edge.label, "contradicts");
});
