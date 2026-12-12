// R10 Y4: three advanced settings over the 3.59.0 defaults. Commas between refs, attributes reached through another
// block (remote proxies), and the look of a library shape card. Defaults change nothing; each option on is tested here.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  assertionsOf, attrOptions, parseAttr, planAddValue, planRemoveValue, planSetValue, refTokens, setAttrOptions, singleRefOf,
} from "../src/model/attr-model.js";
import { valueTokens } from "../src/model/attr-lanes.js";
import { createHost } from "../src/host/roam.js";
import {
  createSettingsPanel, normalizeSetting, readSettings, resetPlexusSettings, settingsDefaults, SETTING_IDS, shapeCardLook,
} from "../src/settings.js";
import { renderShapeCard } from "../src/view/shape-card.js";
import { createItemRenderer } from "../src/view/cards.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import * as C from "./fixtures/attr-cases.js";

const vals = (a) => a.values.map((v) => `${v.kind}:${v.key}@${v.uid}`);

afterEach(() => {
  setAttrOptions({ commaRefs: false, remoteProxies: false });
  resetSessions();
});

// ---- settings ----

test("settings: three advanced ids with today's defaults, in an Advanced group at the end of the panel", () => {
  const d = settingsDefaults();
  assert.equal(d[SETTING_IDS.commaRefs], false);
  assert.equal(d[SETTING_IDS.remoteProxies], false);
  assert.equal(d[SETTING_IDS.shapeCardLook], "framed");
  assert.equal(normalizeSetting(SETTING_IDS.shapeCardLook, "unframed"), "unframed");
  assert.equal(normalizeSetting(SETTING_IDS.shapeCardLook, "bogus"), "framed");
  const panel = createSettingsPanel({ stats: {} });
  const ids = panel.settings.map((r) => r.id);
  const at = ids.indexOf("group-advanced");
  assert.ok(at > 0, "an Advanced group row");
  assert.deepEqual(ids.slice(at + 1, at + 4), [SETTING_IDS.commaRefs, SETTING_IDS.remoteProxies, SETTING_IDS.shapeCardLook]);
  assert.equal(ids[at + 4], "reset-plexus-settings", "Advanced is the last group, before Reset");
  for (const row of panel.settings.slice(at + 1, at + 4)) {
    assert.ok(row.name && row.description, `${row.id} has a label and a description`);
    assert.ok(!row.description.includes("\n"));
  }
  const look = panel.settings[at + 3];
  assert.equal(look.action.type, "select");
  assert.deepEqual(look.action.items, ["framed", "unframed"]);
});

test("settings: readSettings and a panel change set the attribute options and the shape look at once", async () => {
  const store = new Map([[SETTING_IDS.commaRefs, true], [SETTING_IDS.remoteProxies, "true"], [SETTING_IDS.shapeCardLook, "unframed"]]);
  const api = { settings: { get: (id) => store.get(id), set: async (id, v) => { store.set(id, v); } } };
  readSettings(api);
  assert.deepEqual(attrOptions(), { commaRefs: true, remoteProxies: true });
  assert.equal(shapeCardLook(), "unframed");
  const panel = createSettingsPanel({ stats: {} });
  const row = (id) => panel.settings.find((r) => r.id === id);
  row(SETTING_IDS.commaRefs).action.onChange({ target: { checked: false } });
  assert.equal(attrOptions().commaRefs, false);
  row(SETTING_IDS.shapeCardLook).action.onChange("framed");
  assert.equal(shapeCardLook(), "framed");
  row(SETTING_IDS.remoteProxies).action.onChange({ target: { checked: true } });
  assert.equal(attrOptions().remoteProxies, true);
  await resetPlexusSettings();
  assert.deepEqual(attrOptions(), { commaRefs: false, remoteProxies: false });
  assert.equal(shapeCardLook(), "framed");
});

// ---- 1. commas between refs ----

test("commas off (default): [[a]], [[b]] is one text value, as 3.59.0", () => {
  assert.deepEqual(attrOptions(), { commaRefs: false, remoteProxies: false });
  const [a] = assertionsOf(C.COMMA_REFS.kids);
  assert.equal(a.tail, "text");
  assert.deepEqual(vals(a), ["text:[[a]], [[b]]@cr-tags"]);
  assert.equal(refTokens("[[a]], [[b]]"), null);
  assert.deepEqual(valueTokens("#[[A b]], #c").map((t) => t.raw), ["#[[A b]], #c"]);
});

test("commas on: each ref is its own value in the tail, in value children, lanes and arrows", () => {
  setAttrOptions({ commaRefs: true });
  const [a] = assertionsOf(C.COMMA_REFS.kids);
  assert.equal(a.tail, "refs");
  assert.deepEqual(vals(a), ["page:a@cr-tags", "page:b@cr-tags"]);
  assert.deepEqual(refTokens("[[a]], [[b]]").map((t) => [t.key, t.at]), [["a", 0], ["b", 7]]);
  assert.deepEqual(refTokens("#x,#y , ((u1))").map((t) => t.key), ["x", "y", "u1"]);
  assert.deepEqual(valueTokens("#[[A b]], #c").map((t) => t.raw), ["#[[A b]]", "#c"]);
  const bare = assertionsOf([{ uid: "t", string: "Tags::", children: [{ uid: "t1", string: "[[x]], [[y]]", order: 0 }] }]);
  assert.deepEqual(vals(bare[0]), ["page:x@t1", "page:y@t1"]);
  // Prose with a comma stays text; one ref and a comma is still a single ref.
  assert.equal(parseAttr("Tags:: [[a]], and more").kind, "text");
  assert.equal(refTokens("a, b"), null);
  assert.deepEqual(singleRefOf("[[a]],"), { title: "a" });
  assert.equal(singleRefOf("[[a]], [[b]]"), null);
});

test("commas on: removing a value takes its comma with it; adding to a comma list uses a comma", () => {
  setAttrOptions({ commaRefs: true });
  const list = assertionsOf([{ uid: "k", string: "Tags:: [[a]], [[b]], [[c]]" }]);
  assert.deepEqual(planRemoveValue({ name: "Tags", assertions: list, key: "a" }), { op: "string", uid: "k", string: "Tags:: [[b]], [[c]]" });
  assert.deepEqual(planRemoveValue({ name: "Tags", assertions: list, key: "b" }), { op: "string", uid: "k", string: "Tags:: [[a]], [[c]]" });
  assert.deepEqual(planRemoveValue({ name: "Tags", assertions: list, key: "c" }), { op: "string", uid: "k", string: "Tags:: [[a]], [[b]]" });
  assert.deepEqual(planAddValue({ name: "Tags", assertions: list, ref: "[[d]]" }), { op: "string", uid: "k", string: "Tags:: [[a]], [[b]], [[c]], [[d]]" });
  assert.deepEqual(planSetValue({ name: "Tags", assertions: list, raw: "[[c]]" }), { op: "string", uid: "k", string: "Tags:: [[c]], [[b]], [[a]]" });
  const spaced = assertionsOf([{ uid: "s", string: "Tags:: [[a]] [[b]]" }]);
  assert.deepEqual(planAddValue({ name: "Tags", assertions: spaced, ref: "[[d]]" }), { op: "string", uid: "s", string: "Tags:: [[a]] [[b]] [[d]]" });
  assert.deepEqual(planRemoveValue({ name: "Tags", assertions: spaced, key: "a" }), { op: "string", uid: "s", string: "Tags:: [[b]]" });
});

// ---- 2. remote proxies ----

function proxySetup() {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Apollo", uid: "pageApollo", children: [{ uid: "own", string: "Status:: Active" }] });
  fake.seedPage({ title: "December 1st, 2026", uid: "12-01-2026", children: [
    { uid: "px1", string: "[[Apollo]]", children: [
      { uid: "px1a", string: "Owner:: [[Jane]]" },
      { uid: "px1b", string: "Tags::", children: [{ uid: "px1c", string: "[[urgent]]" }] },
    ] },
    { uid: "mention", string: "Met about [[Apollo]] today", children: [{ uid: "mx", string: "Hidden:: no" }] },
  ] });
  fake.seedPage({ title: "Block home", uid: "pageB", children: [
    { uid: "tgt", string: "A task", children: [{ uid: "tk", string: "Due:: [[Friday]]" }] },
    { uid: "px2", string: "((tgt))", children: [{ uid: "px2a", string: "Phase:: Two" }] },
  ] });
  let queries = 0;
  fake.setQ((q, arg) => {
    const s = String(q);
    if (s.includes(":attr/proxy")) return [];
    if (s.includes(":block/refs") && s.includes(":node/title") && arg === "Apollo") { queries += 1; return [["px1", "[[Apollo]]"], ["mention", "Met about [[Apollo]] today"], ["own", "Status:: Active"]]; }
    if (s.includes(":block/refs") && s.includes(":block/uid") && arg === "tgt") { queries += 1; return [["px2", "((tgt))"]]; }
    return [];
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host, queries: () => queries };
}

const names = (kids) => assertionsOf(kids).map((a) => a.name);

test("remote proxies off (default): attrKids reads only the entity's own children and runs no backlink query", () => {
  const { host, queries } = proxySetup();
  assert.deepEqual(names(host.attrKids({ title: "Apollo" })), ["Status"]);
  assert.deepEqual(names(host.attrKids({ uid: "tgt" })), ["Due"]);
  assert.equal(queries(), 0);
});

test("remote proxies on: attributes under a block that is exactly the entity's ref join after its own", () => {
  const { host, queries } = proxySetup();
  setAttrOptions({ remoteProxies: true });
  const kids = host.attrKids({ title: "Apollo" });
  const list = assertionsOf(kids);
  assert.deepEqual(list.map((a) => a.name), ["Status", "Owner", "Tags"], "own first, then the proxy's; the mention adds nothing");
  assert.deepEqual(list[2].values.map((v) => v.key), ["urgent"], "a bare proxy attribute keeps its value children");
  assert.deepEqual(names(host.attrKids({ uid: "tgt" })), ["Due", "Phase"]);
  assert.equal(queries(), 2);
  host.attrKids({ title: "Apollo" });
  assert.equal(queries(), 2, "memoized like the entity read");
  setAttrOptions({ remoteProxies: false });
  assert.deepEqual(names(host.attrKids({ title: "Apollo" })), ["Status"], "turning it off applies on the next read");
});

// ---- 3. shape cards ----

test("shape card: framed (default) has no unframed class; unframed marks the face", () => {
  const { document } = createDomStub();
  const framed = renderShapeCard(document, null, { name: "Box" }, { tier: "detail", src: "data:image/svg+xml,x" });
  assert.equal(framed.classList.contains("pxd-shape-card--unframed"), false);
  const bare = renderShapeCard(document, null, { name: "Box" }, { tier: "detail", src: "data:image/svg+xml,x", look: "unframed" });
  assert.equal(bare.classList.contains("pxd-shape-card--unframed"), true);
  const back = renderShapeCard(document, bare, { name: "Box" }, { tier: "detail", src: "data:image/svg+xml,x", look: "framed" });
  assert.equal(back.classList.contains("pxd-shape-card--unframed"), false, "a re-render follows the setting");
});

const LIB = "Plexus/Libraries/Visual notes";
const PAYLOAD = "```plexus-shape\n" + JSON.stringify({ v: 1, elements: [{ type: "rectangle", x: 0, y: 0, width: 40, height: 20 }] }) + "\n```";

function shapeBoard() {
  return buildBoard({
    ":block/uid": "boardA",
    ":block/string": "{{[[diagram]]:Lab}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "c1",
      ":block/string": "((shp1))",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 10, ":y": 20, ":w": 200, ":h": 180 } },
      ":block/children": [],
      ":block/refs": [{
        ":block/uid": "shp1",
        ":block/string": "Box",
        ":block/page": { ":node/title": LIB },
        ":block/children": [
          { ":block/uid": "shp1c", ":block/string": "Category:: [[Shapes/Basic]]" },
          { ":block/uid": "shp1d", ":block/string": PAYLOAD },
        ],
      }],
    }],
  }, { resolve: () => "Box" });
}

test("shape card on a board: the Shape cards setting drops and restores the frame with no rebuild", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(itemsLayer, sectionsLayer);
  const idleQueue = [];
  const r = createItemRenderer({
    doc,
    host: { renderString(node, string) { node.textContent = string; }, renderBlock() {}, unmount() {}, blockString: () => "Box", pullTree: () => [] },
    session: {},
    itemsLayer,
    sectionsLayer,
    interopOn: () => true,
    timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } },
  });
  const show = async (board) => {
    r.sync({ board, rects: worldRects(board), structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -1000, y: -1000, w: 4000, h: 4000 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 10, didTimeout: false });
    for (let i = 0; i < 6; i += 1) await new Promise((done) => setImmediate(done));
  };
  const panel = createSettingsPanel({ stats: {} });
  const look = panel.settings.find((row) => row.id === SETTING_IDS.shapeCardLook);
  try {
    await show(shapeBoard());
    const shell = r.shellOf("c1");
    assert.equal(shell.classList.contains("pxd-item--libshape"), true);
    assert.equal(shell.classList.contains("pxd-item--unframed"), false, "framed by default");
    look.action.onChange("unframed");
    assert.equal(shell.classList.contains("pxd-item--unframed"), true);
    assert.equal(shell.querySelector(".pxd-shape-card").classList.contains("pxd-shape-card--unframed"), true);
    await show(shapeBoard());
    assert.equal(r.shellOf("c1").classList.contains("pxd-item--unframed"), true, "a repaint keeps it");
    look.action.onChange("framed");
    assert.equal(r.shellOf("c1").classList.contains("pxd-item--unframed"), false);
    assert.equal(r.shellOf("c1").querySelector(".pxd-shape-card").classList.contains("pxd-shape-card--unframed"), false);
    r.dispose();
  } finally {
    look.action.onChange("framed");
    restore();
  }
});
