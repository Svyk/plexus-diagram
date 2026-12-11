// R9 B1: pure helpers for roam-plexus drawings and shapes in the library.
import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import {
  DRAWINGS_QUERY,
  categoryName,
  decodeShapePayload,
  drawingRows,
  findPlexusCards,
  parseCoverKey,
  shapePayloadOf,
  shapeRefModel,
  shapeRows,
} from "../src/model/plexus-library.js";
import { LIBRARY_PLEXUS_TYPES, LIBRARY_QL_UID, libraryQuickItem } from "../src/model/library.js";

const payloadOf = (elements) => `plexus-shape/1 ${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, elements }))).toString("base64")}`;
const liveFence = (payload) => `\`\`\`plain text\n${payload}\n\`\`\``;
const shapeFence = (body) => `\`\`\`plexus-shape\n${body}\n\`\`\``;

const drawing = (uid, { page = "Notes", time = 1, string = "{{[[excalidraw]]}}", children = [] } = {}) => [{
  ":block/uid": uid,
  ":block/string": string,
  ":edit/time": time,
  ":block/page": { ":node/title": page, ":block/uid": `p-${page}` },
  ":block/children": children,
}];

test("B1 drawing rows: filter, name order, repeat suffix, newest first", () => {
  assert.match(DRAWINGS_QUERY, /:node\/title "excalidraw"/);
  const rows = drawingRows([
    drawing("d1", { page: "Plan", time: 10, children: [{ ":block/uid": "c1", ":block/string": "Name:: Kitchen layout" }] }),
    drawing("d2", { page: "Plan", time: 30, children: [{ ":block/uid": "m1", ":block/string": "roam/meta::", ":block/children": [{ ":block/uid": "m2", ":block/string": "Name:: Meta name" }] }] }),
    drawing("d3", { page: "Plan", time: 20, string: "{{[[excalidraw]]}} {{-: Text elements in drawing: Hello world; Second}}" }),
    drawing("d4", { page: "Plan", time: 5 }),
    drawing("d5", { page: "Plan", time: 6 }),
    drawing("d6", { page: "", time: 7 }),
    drawing("x1", { page: "Plan", time: 40, string: "has [[excalidraw]] ref only" }),
    drawing("x2", { page: "roam/templates", time: 50 }),
    drawing("x3", { page: "Plexus/Libraries/Visual notes", time: 60 }),
  ]);
  assert.deepEqual(rows.map((r) => r.uid), ["d2", "d3", "d1", "d6", "d5", "d4"]);
  const by = Object.fromEntries(rows.map((r) => [r.uid, r]));
  assert.equal(by.d1.name, "Kitchen layout");
  assert.equal(by.d2.name, "Meta name");
  assert.equal(by.d3.name, "Hello world");
  assert.equal(by.d4.name, "Plan");
  assert.equal(by.d5.name, "Plan 2");
  assert.equal(by.d6.name, "Drawing");
  assert.equal(by.d1.pageTitle, "Plan");
  assert.equal(by.d1.edited, 10);
  assert.match(by.d3.hay, /second/);
  assert.match(by.d3.hay, /plan/);
});

test("B1 shape rows from the live format: both fences, legacy child, attribute blocks skipped", async () => {
  const p1 = payloadOf([{ type: "rectangle", x: 0, y: 0, width: 10, height: 10 }]);
  const page = {
    ":block/children": [
      { ":block/uid": "src", ":block/string": "Source:: https://x.test/lib", ":block/order": 0, ":block/children": [] },
      { ":block/uid": "s1", ":block/string": "Lightbulb", ":block/order": 2, ":edit/time": 5, ":block/children": [
        { ":block/uid": "s1c", ":block/string": "Category:: [[Shapes/Ideas]]" },
        { ":block/uid": "s1k", ":block/string": "Keywords:: idea, insight" },
        { ":block/uid": "s1d", ":block/string": liveFence(p1) },
      ] },
      { ":block/uid": "s2", ":block/string": "Plain box", ":block/order": 1, ":block/children": [
        { ":block/uid": "s2d", ":block/string": shapeFence(JSON.stringify({ v: 1, elements: [{ type: "ellipse", x: 0, y: 0, width: 4, height: 4 }] })) },
      ] },
      { ":block/uid": "s3", ":block/string": "Old one", ":block/order": 3, ":block/children": [
        { ":block/uid": "s3d", ":block/string": "{{[[excalidraw]]}}" },
      ] },
      { ":block/uid": "s4", ":block/string": "Not a shape", ":block/order": 4, ":block/children": [
        { ":block/uid": "s4d", ":block/string": "```js\nconsole.log(1)\n```" },
      ] },
    ],
  };
  const rows = shapeRows("Visual notes", page);
  assert.deepEqual(rows.map((r) => r.uid), ["s2", "s1", "s3"]);
  const s1 = rows.find((r) => r.uid === "s1");
  assert.equal(s1.name, "Lightbulb");
  assert.equal(s1.library, "Visual notes");
  assert.equal(s1.category, "Ideas");
  assert.deepEqual(s1.keywords, ["idea", "insight"]);
  assert.equal(s1.dataUid, "s1d");
  assert.equal(s1.payload, p1);
  assert.equal(s1.drawingUid, null);
  assert.match(s1.hay, /insight/);
  const s2 = rows.find((r) => r.uid === "s2");
  assert.ok(s2.payload.startsWith("{"));
  const s3 = rows.find((r) => r.uid === "s3");
  assert.equal(s3.drawingUid, "s3d");
  assert.equal(s3.payload, null);
  assert.equal(categoryName("Category:: [[Shapes/Arrows]]"), "Arrows");
  assert.equal(shapePayloadOf("```js\nplexus-shape/1 abc\n```"), "plexus-shape/1 abc");
  assert.equal(shapePayloadOf("```js\n{\"v\":1}\n```"), null);
  assert.equal(shapePayloadOf("plexus-shape/1 abc"), null);
});

test("B1 find: every term must match, name hits first, limit, kinds", () => {
  const drawings = [
    { uid: "d1", name: "Arrow sketch", pageTitle: "Plan", edited: 3, hay: "arrow sketch plan" },
    { uid: "d2", name: "Board", pageTitle: "Arrow notes", edited: 2, hay: "board arrow notes red" },
  ];
  const shapes = [
    { uid: "s1", name: "Curved", library: "L", category: "Arrows", keywords: [], dataUid: "s1d", payload: "plexus-shape/1 x", edited: 1, drawingUid: null, hay: "curved l arrows" },
    { uid: "s2", name: "Arrow left", library: "L", category: "Arrows", keywords: [], dataUid: "s2d", payload: "plexus-shape/1 y", edited: 1, drawingUid: null, hay: "arrow left l arrows" },
  ];
  const cards = findPlexusCards({ drawings, shapes, text: "arrow" });
  assert.deepEqual(cards.map((c) => c.string), ["((d1))", "((d2))", "((s2))", "((s1))"]);
  const d = cards[0];
  assert.equal(d.kind, "drawing");
  assert.equal(d.text, "Arrow sketch");
  assert.equal(d.label, "Plan");
  assert.equal(parseCoverKey(d.coverKey).kind, "drawing");
  const s = cards[2];
  assert.equal(s.kind, "shape");
  assert.equal(s.label, "Arrows");
  assert.equal(s.w, 200);
  assert.equal(s.h, 180);
  assert.equal(parseCoverKey(s.coverKey).kind, "shape");
  assert.equal(parseCoverKey(s.coverKey).uid, "s2d");
  assert.deepEqual(findPlexusCards({ drawings, shapes, text: "arrow red" }).map((c) => c.string), ["((d2))"]);
  assert.equal(findPlexusCards({ drawings, shapes, text: "arrow", limit: 2 }).length, 2);
  assert.deepEqual(findPlexusCards({ drawings, shapes, text: "", kinds: ["shape"] }).map((c) => c.string), ["((s1))", "((s2))"]);
  assert.deepEqual(findPlexusCards({ drawings, shapes, text: "", kinds: ["drawing"] }).map((c) => c.string), ["((d1))", "((d2))"]);
});

test("B1 decode: injected inflateRawSync; bad input gives null", async () => {
  const els = [{ type: "rectangle", x: 1, y: 2, width: 3, height: 4 }];
  assert.deepEqual(await decodeShapePayload(payloadOf(els), inflateRawSync), els);
  assert.deepEqual(await decodeShapePayload(JSON.stringify({ v: 1, elements: els }), inflateRawSync), els);
  assert.equal(await decodeShapePayload("plexus-shape/1 !!!not base64", inflateRawSync), null);
  assert.equal(await decodeShapePayload("plexus-shape/2 abc", inflateRawSync), null);
  assert.equal(await decodeShapePayload(`plexus-shape/1 ${Buffer.from("garbage").toString("base64")}`, inflateRawSync), null);
  assert.equal(await decodeShapePayload("{not json", inflateRawSync), null);
  assert.equal(await decodeShapePayload(payloadOf(els), null), null);
  assert.equal(await decodeShapePayload(null, inflateRawSync), null);
});

test("B1 shapeRefModel: only a library page title plus a payload child", () => {
  const p = payloadOf([{ type: "ellipse", x: 0, y: 0, width: 5, height: 5 }]);
  const kids = [{ ":block/uid": "k1", ":block/string": "Category:: [[Shapes/Ideas]]" }, { ":block/uid": "dd", ":block/string": liveFence(p) }];
  const m = shapeRefModel({ string: "Lightbulb", pageTitle: "Plexus/Libraries/Visual notes", children: kids, props: {} });
  assert.equal(m.name, "Lightbulb");
  assert.equal(m.library, "Visual notes");
  assert.equal(m.dataUid, "dd");
  assert.equal(m.payload, p);
  assert.equal(parseCoverKey(m.key).uid, "dd");
  assert.equal(shapeRefModel({ string: "Lightbulb", pageTitle: "Notes", children: kids }), null);
  assert.equal(shapeRefModel({ string: "Lightbulb", pageTitle: "Plexus/Libraries/Visual notes", children: [kids[0]] }), null);
  assert.equal(shapeRefModel(null), null);
});

test("B1 libraryQuickItem: drawing and shape branches; block entry unchanged", () => {
  assert.deepEqual(LIBRARY_PLEXUS_TYPES, ["drawing", "shape"]);
  const reads = [];
  const blockString = (uid) => { reads.push(uid); return ""; };
  const d = libraryQuickItem({ string: "((d1))", kind: "drawing", text: "Plan" }, { blockString });
  assert.equal(d.uid, LIBRARY_QL_UID);
  assert.equal(d.kind, "drawing-ref");
  assert.equal(d.title, "Plan");
  assert.deepEqual(d.target, { kind: "block", uid: "d1" });
  assert.deepEqual(d.libPicture, { kind: "drawing", uid: "d1" });
  const s = libraryQuickItem({ string: "((s1))", kind: "shape", text: "Bulb" }, { blockString });
  assert.equal(s.kind, "block");
  assert.equal(s.title, "Bulb");
  assert.deepEqual(s.libPicture, { kind: "shape", uid: "s1" });
  const b = libraryQuickItem({ string: "((b1))", kind: "block", text: "Some text" }, { blockString });
  assert.deepEqual(b, { uid: LIBRARY_QL_UID, type: "card", kind: "block", title: "Some text", string: "((b1))", target: { kind: "block", uid: "b1" } });
  assert.deepEqual(reads, []);
});
