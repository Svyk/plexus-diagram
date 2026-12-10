// R7 A1-c: `Move up a level` for a nested board. Menu items by depth, the target and its spot, the refusals, and Undo.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { createAtlasActions, LABELS, PLACE_GAP, placeBeside } from "../src/model/atlas-actions.js";
import { tileMenuItems } from "../src/view/atlas-view.js";

// Garden: board Allotment holds a card, a card where the beside spot would be, and board Beds; Beds holds Carrots;
// Carrots holds Deep. Sheds: a board that follows a source, and a restored diagram, each holding a board that holds one.
function seed(fake) {
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Garden",
    uid: "gardenPg1",
    children: [
      {
        uid: "brdAllot1",
        string: "{{[[diagram]]:Allotment}}",
        props: { plexus: { v: 2 } },
        children: [
          { uid: "cardAl001", string: "a card", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
          { uid: "cardAl002", string: "in the way", props: { plexus: { x: 668, y: 40, w: 200, h: 100 } } },
          {
            uid: "brdBeds01",
            string: "{{[[diagram]]:Beds}}",
            props: { plexus: { v: 2, x: 300, y: 0, w: 320, h: 220 } },
            children: [
              {
                uid: "brdCarr01",
                string: "{{[[diagram]]:Carrots}}",
                props: { plexus: { v: 2, x: 10, y: 10, w: 320, h: 220, color: "orange" } },
                children: [{ uid: "brdDeep01", string: "{{[[diagram]]:Deep}}", props: { plexus: { v: 2, x: 5, y: 5, w: 320, h: 220 } } }],
              },
            ],
          },
          { uid: "connAl001", string: "Connections", props: { plexus: { type: "edges" } } },
        ],
      },
    ],
  });
  fake.seedPage({
    title: "Sheds",
    uid: "shedsPg01",
    children: [
      {
        uid: "brdFolw01",
        string: "{{[[diagram]]:Follows}}",
        props: { plexus: { v: 2, follow: { kind: "page", uid: "pg1" } } },
        children: [{ uid: "brdFkid01", string: "{{[[diagram]]:Under follow}}", props: { plexus: { v: 2 } }, children: [{ uid: "brdFgk001", string: "{{[[diagram]]:Two down}}", props: { plexus: { v: 2 } } }] }],
      },
      {
        uid: "brdRest01",
        string: "{{[[diagram]]:Restored}}",
        props: { plexus: { native: true } },
        children: [{ uid: "brdRkid01", string: "{{[[diagram]]:Under restored}}", props: { plexus: { v: 2 } }, children: [{ uid: "brdRgk001", string: "{{[[diagram]]:Two down too}}", props: { plexus: { v: 2 } } }] }],
      },
    ],
  });
}

async function setup() {
  const fake = createFakeRoam({ pullMany: true });
  seed(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const index = createAtlasIndex({ host, timers: { idle: (fn) => { fn(); return () => {}; } }, now: () => 0 });
  await index.refresh();
  const actions = createAtlasActions({ host, index });
  fake.clearLog();
  return { fake, host, index, actions };
}

const menu = (index, uid) => tileMenuItems(index.get(uid), { canRename: true, canDelete: true, lookup: (u) => index.get(u), nameOf: (e) => e?.title || "" });

test("A1-c menu by depth: top level none; one deep only Move up (to the page); two and three deep Move up and Move out", async () => {
  const { index } = await setup();
  const ids = (uid) => menu(index, uid).map((i) => i[1]);
  assert.deepEqual(ids("brdAllot1"), ["open", "sidebar", "goto", "rename", "copyref", "delete"]);
  assert.deepEqual(ids("brdBeds01"), ["open", "sidebar", "goto", "rename", "up", "copyref", "delete"]);
  assert.deepEqual(ids("brdCarr01"), ["open", "sidebar", "goto", "rename", "up", "out", "copyref", "delete"]);
  assert.deepEqual(ids("brdDeep01"), ["open", "sidebar", "goto", "rename", "up", "out", "copyref", "delete"]);
  const up = (uid) => menu(index, uid).find((i) => i[1] === "up")[2];
  assert.equal(up("brdBeds01").hint, "Garden");
  assert.equal(up("brdBeds01").title, "Move out to Garden");
  assert.equal(up("brdCarr01").hint, "Allotment");
  assert.equal(up("brdDeep01").hint, "Beds");
  assert.equal(up("brdDeep01").title, "Move into Beds");
});

test("A1-c targets: into the grandparent beside the former parent, or out to the page from one level deep", async () => {
  const { actions } = await setup();
  assert.equal(actions.upTarget("brdAllot1"), null);
  assert.deepEqual(actions.upTarget("brdBeds01"), { type: "out" });
  assert.deepEqual(actions.upTarget("brdCarr01"), { type: "board", uid: "brdAllot1", beside: "brdBeds01" });
  assert.deepEqual(actions.upTarget("brdDeep01"), { type: "board", uid: "brdBeds01", beside: "brdCarr01" });
});

test("A1-c spot: right of the former parent, same top, moved right past anything in the way", () => {
  const kid = (uid, x, y, w, h) => ({ ":block/uid": uid, ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": w, ":h": h } } });
  const board = { ":block/children": [kid("par", 300, 0, 320, 220), kid("card", 0, 0, 200, 100)] };
  assert.deepEqual(placeBeside(board, "par"), { x: 300 + 320 + PLACE_GAP, y: 0 });
  board[":block/children"].push(kid("block", 668, 40, 200, 100));
  assert.deepEqual(placeBeside(board, "par"), { x: 668 + 200 + PLACE_GAP, y: 0 });
  assert.equal(placeBeside(board, "missing"), null, "not a direct card: the caller falls back");
});

test("A1-c move: Carrots goes into Allotment beside Beds in one grouped move; Undo puts back parent, order and props", async () => {
  const { fake, index, actions } = await setup();
  const before = { parent: index.get("brdCarr01").parentUid, props: JSON.parse(JSON.stringify(fake.props("brdCarr01"))) };
  const res = await actions.move("brdCarr01", actions.upTarget("brdCarr01"));
  assert.equal(res.ok, true);
  assert.equal(res.label, "Moved into Allotment");
  assert.equal(index.get("brdCarr01").parentUid, "brdAllot1");
  const p = fake.props("brdCarr01").plexus;
  assert.deepEqual([p.x, p.y, p.color], [668 + 200 + PLACE_GAP, 0, "orange"], "beside Beds, past the card in the way");
  const kids = fake.children("brdAllot1");
  assert.ok(kids.indexOf("brdCarr01") < kids.indexOf("connAl001"), "before the Connections container");
  await res.undo();
  assert.equal(index.get("brdCarr01").parentUid, before.parent);
  assert.deepEqual(fake.props("brdCarr01"), before.props);
  const back = fake.children("brdBeds01");
  assert.deepEqual(back, ["brdCarr01"]);
});

test("A1-c move out: Beds (one deep) goes out to the page right after Allotment; Undo puts it back", async () => {
  const { fake, index, actions } = await setup();
  const res = await actions.move("brdBeds01", actions.upTarget("brdBeds01"));
  assert.equal(res.ok, true);
  assert.equal(index.get("brdBeds01").parentUid, "gardenPg1");
  const pageKids = fake.children("gardenPg1");
  assert.deepEqual(pageKids, ["brdAllot1", "brdBeds01"]);
  await res.undo();
  assert.equal(index.get("brdBeds01").parentUid, "brdAllot1");
  assert.equal(fake.props("brdBeds01").plexus.x, 300);
});

test("A1-c refusals: a grandparent that follows a source, or a restored diagram, refuses with the drag's words", async () => {
  const { actions } = await setup();
  assert.deepEqual(actions.canDrop("brdFgk001", actions.upTarget("brdFgk001")), { ok: false, label: LABELS.follows });
  assert.deepEqual(actions.canDrop("brdRgk001", actions.upTarget("brdRgk001")), { ok: false, label: LABELS.convertFirst });
});
