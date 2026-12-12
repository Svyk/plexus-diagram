// R10 Y1: lanes. A lane that grows pushes the section below it (the way section auto-grow does), a new card from the
// library lands outside bound lanes unless the selected card is in that lane, and lane values are read again only when
// a watched block changes (an idle board reads nothing).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { laneAvoidRects } from "../src/model/attr-lanes.js";
import { readCss } from "../build.mjs";
import "../src/session-lanes.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y, children = []) => ({ uid, string, props: { plexus: { x, y, w: 120, h: 60 } }, children });
const lane = (children, plexus = {}) => ({
  uid: "L",
  string: "Lane",
  props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: "Priority", bands: ["High", "Low"], ...plexus } },
  children,
});
const below = { uid: "S", string: "Below", props: { plexus: { type: "section", x: 0, y: 360, w: 600, h: 200 } }, children: [card("sc", "In below", 20, 40)] };

test("R10 Y1: a lane that grows from a pull pushes the section below it", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  const kids = Array.from({ length: 6 }, (_, i) => ({ uid: `P${i}`, string: `Item ${i}`, children: [{ uid: `P${i}a`, string: "Priority:: Low" }] }));
  fake.seedPage({ title: "Src", uid: "SRC", children: kids });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("a", "Task A", 20, 40, [{ uid: "a1", string: "Priority:: High" }])]), below] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  fake.onQuery(/\?gu/, () => []);
  fake.onQuery(/node\/title/, () => kids.map((k) => [k.uid, k.string, `${k.uid}a`, "Priority:: Low", 0]));
  const res = await session.pullLaneSource("L");
  assert.equal(res.placed, 6);
  await fake.flush();
  const L = session.rects.get("L");
  const S = session.rects.get("S");
  assert.ok(L.h > 360, `the lane grew past the section below (h ${L.h})`);
  assert.ok(S.y >= L.y + L.h, `the section below moved clear: lane ends ${L.y + L.h}, section starts ${S.y}`);
});

test("R10 Y1: laneAvoidRects lists bound lanes unless the selected card is inside one", () => {
  const items = new Map([
    ["L", { uid: "L", type: "section", look: "lane", laneAttr: "Priority", parentUid: "B", members: ["a"] }],
    ["U", { uid: "U", type: "section", look: "lane", laneAttr: null, parentUid: "B", members: [] }],
    ["S", { uid: "S", type: "section", parentUid: "B", members: [] }],
    ["a", { uid: "a", type: "card", parentUid: "L" }],
    ["o", { uid: "o", type: "card", parentUid: "B" }],
  ]);
  const board = { uid: "B", items };
  const rects = new Map([["L", { x: 0, y: 0, w: 600, h: 300 }], ["U", { x: 700, y: 0, w: 300, h: 300 }], ["S", { x: 0, y: 400, w: 300, h: 300 }]]);
  assert.deepEqual(laneAvoidRects(board, rects, null), [{ x: 0, y: 0, w: 600, h: 300 }], "a bound lane only");
  assert.deepEqual(laneAvoidRects(board, rects, "o"), [{ x: 0, y: 0, w: 600, h: 300 }]);
  assert.deepEqual(laneAvoidRects(board, rects, "a"), [], "the selection's own lane is open to it");
  assert.deepEqual(laneAvoidRects(board, rects, "L"), [], "the lane itself selected");
});

test("R10 Y1: addStringsBeside keeps new cards out of bound lanes", async () => {
  const src = await readFile(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const at = src.indexOf("const addStringsBeside = ");
  assert.ok(at > 0);
  const body = src.slice(at, at + 3000);
  assert.match(body, /laneAvoidRects\(/, "the placement avoids bound lanes");
});

function idleSetup() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Apollo", uid: "pgApollo", children: [{ uid: "ap1", string: "Priority:: High" }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("p", "[[Apollo]]", 20, 40)]), card("o", "Outside", 900, 0)] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const reads = { n: 0 };
  const many = host.attrKidsMany.bind(host);
  host.attrKidsMany = (refs) => { reads.n += (refs || []).length; return many(refs); };
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  return { fake, host, session, reads };
}

test("R10 Y1: an idle board with a bound lane reads no lane values over 10 s, even when other cards move", async () => {
  const { fake, session, reads } = idleSetup();
  assert.equal(session.board.items.get("p").laneMark?.label, "High");
  await fake.flush();
  const real = Date.now;
  let clock = real();
  Date.now = () => clock;
  try {
    reads.n = 0;
    for (let i = 0; i < 20; i += 1) {
      clock += 500;
      if (i % 4 === 0) await session.commitMove(["o"], 5, 0);
      await fake.flush();
    }
    assert.equal(reads.n, 0, "no lane reads while nothing in the lane changed");
  } finally {
    Date.now = real;
  }
});

test("R10 Y1: an edit to a lane card's page is read again through its watch", async () => {
  const { fake, session, reads } = idleSetup();
  await fake.flush();
  reads.n = 0;
  await fake.api.data.block.update({ block: { uid: "ap1", string: "Priority:: Low" } });
  await fake.flush();
  await new Promise((r) => setTimeout(r, 20));
  await fake.flush();
  assert.equal(session.board.items.get("p").laneMark?.label, "Low", "the mark follows the page");
  assert.ok(reads.n >= 1 && reads.n <= 2, `read again once (${reads.n})`);
});

test("R10 Y1: the Info card preview cannot shrink under the sections below it", async () => {
  const css = await readCss();
  assert.match(css, /\.pxd-panel__info\s*>\s*\.pxd-panel__info-sec\s*\{[^}]*flex:\s*0 0 auto/, "sections keep their height");
  assert.match(css, /\.pxd-panel__info-mount\s*\{[^}]*flex:\s*0 0 auto/, "the preview keeps its height");
});

test("R10 Y1: an edit to a value child under a bare Priority:: on the page is seen through its watch", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Apollo", uid: "pgApollo", children: [{ uid: "ap1", string: "Priority::", children: [{ uid: "ap1a", string: "High" }] }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("p", "[[Apollo]]", 20, 40)])] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  assert.equal(session.board.items.get("p").laneMark?.label, "High");
  await fake.flush();
  assert.ok(fake.watchList().some((w) => w.uid === "ap1"), "the bare attribute block is watched");
  await fake.api.data.block.update({ block: { uid: "ap1a", string: "Low" } });
  await fake.flush();
  await new Promise((r) => setTimeout(r, 20));
  await fake.flush();
  assert.equal(session.board.items.get("p").laneMark?.label, "Low");
  session.release?.();
});

test("R10 Y1: lane watches go when the lane is unbound", async () => {
  const { fake, session } = idleSetup();
  await fake.flush();
  assert.ok(fake.watchList().some((w) => w.uid === "pgApollo"));
  await session.unbindLane("L");
  await fake.flush();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!fake.watchList().some((w) => w.uid === "pgApollo"), "released");
});
