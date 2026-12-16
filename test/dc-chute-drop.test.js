// DC item 4: cards dropped on a chute go into its section at free spots, in order, in one commitMove (one undo).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import { buildBoard, worldRects } from "../src/model/board.js";
import { CHUTE_MAX_CARDS, chuteAtPoint, chuteSendPlan, chuteToast } from "../src/model/chute.js";
import { createInteractions } from "../src/view/interactions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-bucket.js";

afterEach(() => resetSessions());

const blk = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": plexus ? { ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } : {},
  ":block/children": kids,
});
const boardOf = (kids) => blk("board0001", "{{[[diagram]]:Tea}}", { v: 2 }, kids);
const seedOf = (n) => ({ uid: n[":block/uid"], string: n[":block/string"], props: { plexus: Object.fromEntries(Object.entries(n[":block/props"][":plexus"] || {}).map(([k, v]) => [k.slice(1), v])) }, children: n[":block/children"].map(seedOf) });
const tea = () => boardOf([
  blk("sec00001", "Kept", { type: "section", x: 0, y: 0, w: 600, h: 300 }, [
    blk("in000001", "Sencha", { x: 24, y: 56, w: 200, h: 80 }),
  ]),
  blk("sec00002", "Elsewhere", { type: "section", x: 2000, y: 0, w: 900, h: 600 }, [
    blk("chute001", "((sec00001))", { type: "text", x: 40, y: 40, w: 150, h: 32, chute: true }),
  ]),
  blk("card0002", "Oolong", { x: 3200, y: 500, w: 200, h: 80 }),
  blk("card0001", "Assam", { x: 3000, y: 500, w: 200, h: 80 }),
  blk("card0003", "Darjeeling", { x: 3000, y: 800, w: 260, h: 100 }),
  blk("pin00001", "Pinned", { x: 3600, y: 500, w: 200, h: 80, pinned: true }),
  blk("lock0001", "Locked", { x: 3600, y: 700, w: 200, h: 80, locked: true }),
]);

test("the plan sends cards in reading order below the lowest card, wrapping at the section width", () => {
  const b = buildBoard(tea());
  const r = worldRects(b);
  const plan = chuteSendPlan(b, r, ["card0003", "card0002", "card0001"], "chute001");
  assert.equal(plan.ok, true);
  assert.equal(plan.target, "sec00001");
  assert.deepEqual(plan.send, ["card0001", "card0002", "card0003"]);
  // Below Sencha (y 56..136) + 16; Assam at x 24, Oolong beside it, Darjeeling wraps (600 - 48 wide).
  assert.deepEqual(plan.at.get("card0001"), { x: 24, y: 152 });
  assert.deepEqual(plan.at.get("card0002"), { x: 240, y: 152 });
  assert.deepEqual(plan.at.get("card0003"), { x: 24, y: 248 });
  assert.equal(chuteToast(plan), "Sent 3 cards to Kept");
});

test("the plan refuses sections, chutes, the target, locked and pinned cards, and cards already there", () => {
  const b = buildBoard(tea());
  const r = worldRects(b);
  const plan = chuteSendPlan(b, r, ["sec00002", "sec00001", "chute001", "pin00001", "lock0001", "in000001", "card0001"], "chute001", { locked: (it) => it.locked === true });
  assert.deepEqual(plan.send, ["card0001"]);
  const whys = Object.fromEntries(plan.refused.map((x) => [x.uid, x.why]));
  assert.deepEqual(whys, { sec00002: "section", sec00001: "target", pin00001: "pinned", lock0001: "locked" }, "children of a picked section go with it");
  assert.match(chuteToast(plan), /^Sent 1 card to Kept/);
  const loose = chuteSendPlan(b, r, ["chute001", "in000001", "card0002"], "chute001");
  assert.deepEqual(loose.send, ["card0002"]);
  assert.deepEqual(Object.fromEntries(loose.refused.map((x) => [x.uid, x.why])), { chute001: "chute", in000001: "here" });
  const none = chuteSendPlan(b, r, ["pin00001"], "chute001");
  assert.equal(none.ok, false);
  assert.equal(chuteToast(none), "Not sent: pinned");
});

test("more cards than one undo group holds: none move, and the toast says how many can go", () => {
  const kids = [blk("sec00001", "Kept", { type: "section", x: 0, y: 0, w: 600, h: 300 }), blk("chute001", "((sec00001))", { type: "text", x: 900, y: 0, w: 150, h: 32, chute: true })];
  const many = [];
  for (let i = 0; i < CHUTE_MAX_CARDS + 1; i += 1) {
    kids.push(blk(`many${String(i).padStart(4, "0")}`, `Leaf ${i}`, { x: 1200 + i * 220, y: 0, w: 200, h: 80 }));
    many.push(`many${String(i).padStart(4, "0")}`);
  }
  const b = buildBoard(boardOf(kids));
  const plan = chuteSendPlan(b, worldRects(b), many, "chute001");
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "cap");
  assert.equal(chuteToast(plan), `A chute takes up to ${CHUTE_MAX_CARDS} cards at once; you dropped ${CHUTE_MAX_CARDS + 1}, so none were sent`);
  assert.equal(plan.at.size, 0);
});

test("a broken chute takes no drops and is not a drop target", () => {
  const b = buildBoard(boardOf([blk("chute001", "((gone0001))", { type: "text", x: 0, y: 0, w: 150, h: 32, chute: true })]));
  const r = worldRects(b);
  assert.equal(chuteAtPoint(b, r, { x: 10, y: 10 }), null);
  assert.equal(chuteSendPlan(b, r, [], "chute001").reason, "broken");
});

test("commitMove into a tag-bound auto-fit section: placed, members, tagged, grown, and one undo puts everything back", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "sec00001", string: "Kept", props: { plexus: { type: "section", x: 0, y: 0, w: 600, h: 100, bucket: { kind: "tag", tag: "kept" } } } },
      { uid: "chute001", string: "((sec00001))", props: { plexus: { type: "text", x: 900, y: 0, w: 150, h: 32, chute: true } } },
      { uid: "card0001", string: "Assam", props: { plexus: { x: 3000, y: 500, w: 200, h: 80 } } },
      { uid: "card0002", string: "Oolong", props: { plexus: { x: 3300, y: 500, w: 200, h: 80 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const plan = chuteSendPlan(session.board, worldRects(session.board), ["card0001", "card0002"], "chute001");
  assert.equal(plan.ok, true);
  await session.commitMove(plan.send, 0, 0, { into: plan.target, at: plan.at });
  await fake.flush();
  const a = session.board.items.get("card0001");
  const o = session.board.items.get("card0002");
  assert.equal(a.parentUid, "sec00001");
  assert.equal(o.parentUid, "sec00001");
  assert.deepEqual([a.x, a.y], [24, 56], "relative to the section");
  assert.deepEqual([o.x, o.y], [240, 56]);
  assert.deepEqual(session.board.items.get("sec00001").members, ["card0001", "card0002"], "in order");
  assert.ok(session.board.items.get("sec00001").h >= 136, "the auto-fit section grew around them");
  assert.equal(fake.block("card0001").parent, "sec00001");
  assert.equal(fake.block("card0001").string, "Assam #kept");
  assert.equal(fake.block("card0002").string, "Oolong #kept");
  await session.undo();
  await fake.flush();
  assert.equal(session.board.items.get("card0001").parentUid, "board0001");
  assert.equal(session.board.items.get("card0002").parentUid, "board0001");
  assert.equal(session.board.items.get("card0001").x, 3000);
  assert.equal(fake.block("card0001").parent, "board0001");
  assert.equal(fake.block("card0001").string, "Assam");
  assert.equal(fake.block("card0002").string, "Oolong");
});

function harness(kids) {
  const board = buildBoard(boardOf(kids));
  const rects = worldRects(board);
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const actions = new Proxy({
    board: () => board,
    rects: () => rects,
    viewport: () => ({ x: 0, y: 0, zoom: 1 }),
    size: () => ({ width: 1600, height: 900 }),
    editingUid: () => null,
    isEditing: () => false,
    autocompleteOpen: () => false,
    isFullscreen: () => false,
    chuteAt: (world, client, exclude) => { calls.push(["chuteAt"]); return chuteAtPoint(board, rects, world, exclude); },
  }, { get: (t, k) => (k in t ? t[k] : rec(k)) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, world, extra = {}) => ({ type, screen: { ...world }, world, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  return { ctl, calls, ev, named: (n) => calls.filter((c) => c[0] === n) };
}

test("a drag released over a chute sends the cards there instead of moving them, even inside another section", () => {
  const h = harness(tea()[":block/children"]);
  h.ctl.handle(h.ev("pointerdown", { x: 3100, y: 540 }, { target: { kind: "item", uid: "card0001", part: "body" } }));
  h.ctl.handle(h.ev("pointermove", { x: 2500, y: 300 }));
  // The pill sits at (2040, 40) inside "Elsewhere".
  h.ctl.handle(h.ev("pointermove", { x: 2100, y: 56 }));
  assert.deepEqual(h.named("chuteDragOver").map((c) => c[1]), ["chute001"], "the pill shows as a drop target");
  h.ctl.handle(h.ev("pointerup", { x: 2100, y: 56 }, { buttons: 0 }));
  assert.deepEqual(h.named("sendToChute").map((c) => [c[1], c[2]]), [["chute001", ["card0001"]]]);
  assert.equal(h.named("commitMove").length, 0, "no geometric move");
  assert.equal(h.named("chuteDragOver").at(-1)[1], null, "the mark goes when the gesture ends");
});

test("a board with no chute never asks for one while dragging", () => {
  const h = harness([blk("card0001", "Assam", { x: 0, y: 0, w: 200, h: 80 })]);
  h.ctl.handle(h.ev("pointerdown", { x: 50, y: 40 }, { target: { kind: "item", uid: "card0001", part: "body" } }));
  h.ctl.handle(h.ev("pointermove", { x: 300, y: 300 }));
  h.ctl.handle(h.ev("pointerup", { x: 300, y: 300 }, { buttons: 0 }));
  assert.equal(h.named("chuteAt").length, 0);
  assert.equal(h.named("commitMove").length, 1);
});
