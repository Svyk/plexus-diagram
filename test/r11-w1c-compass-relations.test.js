import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import {
  COMPASS_SUGGEST_MAX,
  filterCompassRelations,
  groupCompassRelations,
  isRelationName,
  PAIRS_GROUP,
  readCompassRelations,
  relationsFromOntology,
} from "../src/model/compass-relations.js";
import { createEdgeLayer } from "../src/view/edges.js";
import { openWhyPopover } from "../src/view/why-pop.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const ONTOLOGY = {
  roles: {
    next: ["leads to"],
    parent: ["part of", "Part Of", "BT_attrProject"],
    friend: ["related to", "supports"],
    challenger: ["contradicts", "hidden one"],
  },
  pairs: [["causes", "caused by"], ["supports", "supported by"]],
  hidden: ["Hidden One"],
  typeAttribute: "type",
};

function compassWin(ontology = ONTOLOGY, { available = true } = {}) {
  const calls = { isAvailable: 0, ontology: 0 };
  return {
    calls,
    win: {
      RoamCompass: {
        isAvailable() { calls.isAvailable += 1; return available; },
        ontology() { calls.ontology += 1; return ontology; },
      },
    },
  };
}

test("W1-C compass: relation names Compass could write; BT_attr, ::, brackets and line breaks are not", () => {
  assert.equal(isRelationName("supports"), true);
  assert.equal(isRelationName("BT_attrDue"), false);
  assert.equal(isRelationName("a::b"), false);
  assert.equal(isRelationName("[[x]]"), false);
  assert.equal(isRelationName("two\nlines"), false);
  assert.equal(isRelationName("   "), false);
  assert.equal(isRelationName("x".repeat(81)), false);
  assert.equal(isRelationName(7), false);
});

test("W1-C compass: the ontology becomes one list in role order, then pairs, each name once, hidden left out", () => {
  const rows = relationsFromOntology(ONTOLOGY);
  assert.deepEqual(rows.map((r) => [r.id, r.group]), [
    ["part of", "Parent"],
    ["related to", "Friend"],
    ["supports", "Friend"],
    ["contradicts", "Challenger"],
    ["leads to", "Next"],
    ["causes", PAIRS_GROUP],
    ["caused by", PAIRS_GROUP],
    ["supported by", PAIRS_GROUP],
  ]);
  assert.ok(rows.every((r) => r.label === r.id));
  assert.deepEqual(relationsFromOntology(null), []);
  assert.deepEqual(relationsFromOntology({ roles: "nope", pairs: 3 }), []);
});

test("W1-C compass: absent Compass is never called; isAvailable false or a throw gives nothing", () => {
  assert.deepEqual(readCompassRelations({}), []);
  assert.deepEqual(readCompassRelations(null), []);
  const off = compassWin(ONTOLOGY, { available: false });
  assert.deepEqual(readCompassRelations(off.win), []);
  assert.equal(off.calls.ontology, 0, "ontology() waits for isAvailable() === true");
  const truthy = compassWin(ONTOLOGY, { available: 1 });
  assert.deepEqual(readCompassRelations(truthy.win), []);
  const throwing = { RoamCompass: { isAvailable: () => true, ontology: () => { throw new Error("boom"); } } };
  assert.deepEqual(readCompassRelations(throwing), []);
  const badAvail = { RoamCompass: { isAvailable: () => { throw new Error("x"); }, ontology: () => ONTOLOGY } };
  assert.deepEqual(readCompassRelations(badAvail), []);
  let touched = 0;
  const trap = {};
  Object.defineProperty(trap, "RoamCompass", { get() { touched += 1; throw new Error("getter"); } });
  assert.deepEqual(readCompassRelations(trap), []);
  assert.equal(touched, 1);
});

test("W1-C compass: read on every call, never cached, so a settings change shows at once", () => {
  const live = { roles: { friend: ["a"] }, pairs: [] };
  const c = compassWin(live);
  assert.deepEqual(readCompassRelations(c.win).map((r) => r.id), ["a"]);
  live.roles.friend.push("b");
  assert.deepEqual(readCompassRelations(c.win).map((r) => r.id), ["a", "b"]);
  assert.equal(c.calls.ontology, 2);
  delete c.win.RoamCompass;
  assert.deepEqual(readCompassRelations(c.win), []);
});

test("W1-C compass: filter puts prefix matches first, leaves the exact name out, and caps the list", () => {
  const rows = relationsFromOntology(ONTOLOGY);
  assert.equal(filterCompassRelations(rows, "").length, rows.length);
  assert.deepEqual(filterCompassRelations(rows, "sup").map((r) => r.id), ["supports", "supported by"]);
  assert.deepEqual(filterCompassRelations(rows, "ed").map((r) => r.id), ["related to", "caused by", "supported by"]);
  const pair = [{ id: "cause", label: "cause", group: "Friend" }, { id: "causes", label: "causes", group: "Friend" }];
  assert.deepEqual(filterCompassRelations(pair, "CAUSE").map((r) => r.id), ["causes"], "the field already says it");
  assert.deepEqual(filterCompassRelations(rows, "pair").map((r) => r.id), ["causes", "caused by", "supported by"], "a group name matches");
  assert.deepEqual(filterCompassRelations(rows, "zzz"), []);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, label: `r${i}`, group: "Friend" }));
  assert.equal(filterCompassRelations(many, "").length, COMPASS_SUGGEST_MAX);
  assert.equal(filterCompassRelations(many, "r", { max: 5 }).length, 5);
  assert.deepEqual(filterCompassRelations(null, "x"), []);
});

test("W1-C compass: grouped for the strip in first-seen order", () => {
  const groups = groupCompassRelations(relationsFromOntology(ONTOLOGY));
  assert.deepEqual(groups.map((g) => [g.group, g.rows.length]), [["Parent", 1], ["Friend", 2], ["Challenger", 1], ["Next", 1], [PAIRS_GROUP, 3]]);
  assert.deepEqual(groupCompassRelations(null), []);
});

test("W1-C compass: the arrow label popover offers the names; a click fills the field and Enter saves it", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const saved = [];
    const relations = relationsFromOntology(ONTOLOGY);
    const h = openWhyPopover({ doc: stub.document, label: "", onSave: (next) => saved.push(next), relations });
    const strip = h.el.querySelector(".pxd-why__rels");
    assert.ok(strip, "the strip shows under the label field");
    assert.equal(h.el.querySelectorAll(".pxd-why__rel").length, relations.length);
    assert.deepEqual(h.el.querySelectorAll(".pxd-why__rel-group-name").map((n) => n.textContent), ["Parent", "Friend", "Challenger", "Next", PAIRS_GROUP]);
    const field = h.el.querySelector(".pxd-why__label");
    field.value = "cau";
    stub.dispatch(field, "input", { target: field });
    assert.deepEqual(h.el.querySelectorAll(".pxd-why__rel").map((b) => b.textContent), ["causes", "caused by"]);
    const down = stub.dispatch(h.el.querySelectorAll(".pxd-why__rel")[1], "pointerdown");
    assert.equal(down.defaultPrevented, true, "focus stays in the field");
    h.el.querySelectorAll(".pxd-why__rel")[1].click();
    assert.equal(field.value, "caused by");
    assert.equal(saved.length, 0, "a pick fills, Enter saves");
    stub.dispatch(field, "keydown", { key: "Enter", target: field });
    assert.deepEqual(saved, [{ label: "caused by", why: "" }]);
  } finally {
    restore();
  }
});

test("W1-C compass: free text still works and no Compass means no strip at all", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const saved = [];
    const none = openWhyPopover({ doc: stub.document, label: "", onSave: (next) => saved.push(next), relations: readCompassRelations({}) });
    assert.equal(none.el.querySelector(".pxd-why__rels"), null);
    const field = none.el.querySelector(".pxd-why__label");
    field.value = "my own words";
    stub.dispatch(field, "keydown", { key: "Enter", target: field });
    assert.deepEqual(saved, [{ label: "my own words", why: "" }]);
    const why = openWhyPopover({ doc: stub.document, focus: "why", why: "x", relations: relationsFromOntology(ONTOLOGY) });
    assert.equal(why.el.querySelector(".pxd-why__rels"), null, "the why field gets no relation names");
    why.close?.();
  } finally {
    restore();
  }
});

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

function edgeMount() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const labels = doc.createElement("div");
  doc.body.append(svg, labels);
  const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: svg, onLabelCommit: () => {} });
  const board = buildBoard(raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("c1", "[[A]]", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("c2", "[[B]]", plx({ x: 500, y: 0, w: 200, h: 100 }), [], 1),
    raw("ec", "Connections", plx({ type: "edges" }), [raw("e12", "((c1)) → x → ((c2))", plx({ type: "edge", from: "c1", to: "c2" }))], 2),
  ]));
  layer.render({ board, rects: worldRects(board), zoom: 1 });
  return { stub, restore, doc, layer, labels, label: layer.labelEl("e12") };
}

test("W1-C compass: the inline label editor shows the names under the pill; a click saves the exact name", (t) => {
  const f = edgeMount();
  t.after(f.restore);
  const saved = [];
  assert.ok(f.layer.editLabel("e12", { text: "", onCommit: (next) => saved.push(next), relations: relationsFromOntology(ONTOLOGY) }));
  const strip = f.labels.querySelector(".pxd-rel-strip");
  assert.ok(strip);
  assert.equal(strip.querySelectorAll(".pxd-rel-strip__item").length, relationsFromOntology(ONTOLOGY).length);
  f.label.textContent = "contra";
  f.stub.dispatch(f.label, "input", { target: f.label });
  assert.deepEqual(strip.querySelectorAll(".pxd-rel-strip__item").map((b) => b.textContent), ["contradicts"]);
  const down = f.stub.dispatch(strip.querySelector(".pxd-rel-strip__item"), "pointerdown");
  assert.equal(down.defaultPrevented, true);
  strip.querySelector(".pxd-rel-strip__item").click();
  assert.deepEqual(saved, ["contradicts"]);
  assert.equal(f.labels.querySelector(".pxd-rel-strip"), null, "the strip leaves with the editor");
});

test("W1-C compass: the inline editor without relations adds nothing and Escape removes the strip", (t) => {
  const f = edgeMount();
  t.after(f.restore);
  const before = f.stub.listenerCount();
  assert.ok(f.layer.editLabel("e12", { text: "x", onCommit: () => {} }));
  assert.equal(f.labels.querySelector(".pxd-rel-strip"), null);
  f.stub.dispatch(f.label, "keydown", { key: "Escape" });
  assert.ok(f.layer.editLabel("e12", { text: "x", onCommit: () => {}, relations: relationsFromOntology(ONTOLOGY) }));
  assert.ok(f.labels.querySelector(".pxd-rel-strip"));
  f.stub.dispatch(f.label, "keydown", { key: "Escape" });
  assert.equal(f.labels.querySelector(".pxd-rel-strip"), null);
  assert.equal(f.stub.listenerCount(), before, "no listener is left behind");
});
