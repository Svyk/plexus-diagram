// Margin notes L7-2: generated sheets (scripted render, camera warp, JPEG) of one note tied to several passages, and
// the anchor recall and precision a lift gets on them.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { LINK_SCENES, linkSheet, makeLinkCase, markScores } from "./fixtures/lift-synth.js";

test("link sheets carry every note's anchors, top to bottom, with the first as anchor", () => {
  const counts = {};
  for (const scene of LINK_SCENES) {
    const d = linkSheet(1, scene);
    const notes = d.marks.filter((m) => m.kind === "note");
    counts[scene] = notes.map((n) => n.anchors.length);
    for (const n of notes) {
      assert.equal(n.anchor, n.anchors[0] ?? null);
      const mid = (i) => (d.marks[i].box.y0 + d.marks[i].box.y1) / 2;
      for (let k = 1; k < n.anchors.length; k += 1) assert.ok(mid(n.anchors[k - 1]) <= mid(n.anchors[k]));
      for (const a of n.anchors) assert.ok(["highlight", "underline", "sidebar"].includes(d.marks[a].kind));
    }
    // Every link arrow or line runs from its note to one of that note's anchors.
    for (const a of d.marks.filter((m) => m.kind === "arrow")) assert.ok(d.marks[a.from].anchors.includes(a.to), scene);
  }
  assert.deepEqual(counts, { "two-arrows": [2], "line-and-arrow": [2], near: [1], shared: [1, 1], crossing: [1, 1], "both-margins": [1, 1] });
  const shared = linkSheet(1, "shared").marks.filter((m) => m.kind === "note");
  assert.equal(shared[0].anchors[0], shared[1].anchors[0]);
});

test("markScores counts links: a perfect lift finds every link and no other", () => {
  const d = linkSheet(1, "two-arrows");
  const S = d.sheet;
  const strokes = d.pens.map((p) => ({ points: p.points, color: "#202020", width: p.width }));
  const highlights = d.marks.filter((m) => m.kind === "highlight").map((m) => ({ x: m.box.x0 / S.w, y: m.box.y0 / S.h, w: (m.box.x1 - m.box.x0) / S.w, h: (m.box.y1 - m.box.y0) / S.h }));
  let h = 0;
  const marks = d.marks.map((m, i) => ({ id: `m${i + 1}`, kind: m.kind, strokes: m.pens, highlights: m.kind === "highlight" ? [h++] : [] }));
  d.marks.forEach((m, i) => { if (m.kind === "note") marks[i].anchors = m.anchors.map((a) => ({ mark: `m${a + 1}`, via: "arrow", by: null })); });
  const good = markScores({ strokes, highlights, marks }, d);
  assert.deepEqual([good.linkTp, good.linkFp, good.linkFn], [2, 0, 2 - 2]);
  const note = marks.find((m) => m.kind === "note");
  note.anchors = note.anchors.slice(0, 1).concat({ mark: note.id, via: "near", by: null });
  const half = markScores({ strokes, highlights, marks }, d);
  assert.deepEqual([half.linkTp, half.linkFp, half.linkFn], [1, 1, 1]);
});

test("a lift of the six link scenes (seed 1) finds every link", async () => {
  const total = { tp: 0, fp: 0, fn: 0 };
  for (const scene of LINK_SCENES) {
    const c = makeLinkCase(1, scene, { long: 1800 });
    const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
    assert.equal(r.ok, true, scene);
    const s = markScores(r, c.desc);
    total.tp += s.linkTp;
    total.fp += s.linkFp;
    total.fn += s.linkFn;
    // The arrow or line of each found link is marked as tying its note.
    for (const n of r.marks.filter((m) => m.kind === "note")) {
      for (const a of n.anchors) if (a.by) assert.equal(r.marks.find((m) => m.id === a.by).linksNote, n.id);
    }
  }
  assert.deepEqual(total, { tp: 11, fp: 0, fn: 0 });
});
