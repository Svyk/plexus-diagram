// DC item 1: a drop chute is a text item whose string is exactly ((sectionUid)) with plexus.chute.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import { buildBoard, diffBoards } from "../src/model/board.js";
import { chuteRefUid, chutesOf } from "../src/model/chute.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

const blk = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": plexus ? { plexus } : undefined,
  ":block/children": kids,
});
const boardOf = (kids) => blk("board0001", "{{[[diagram]]:Tea}}", { v: 2 }, kids);

test("chuteRefUid takes one block reference and nothing else", () => {
  assert.equal(chuteRefUid("((sec00001))"), "sec00001");
  assert.equal(chuteRefUid("  ((sec00001)) "), "sec00001");
  assert.equal(chuteRefUid("((sec00001)) more"), null);
  assert.equal(chuteRefUid("[[Page]]"), null);
  assert.equal(chuteRefUid("((a)) ((b))"), null);
});

test("buildBoard exposes a chute with its section, title and colour, in board.chutes", () => {
  const b = buildBoard(boardOf([
    blk("chute001", "((sec00001))", { type: "text", x: 900, y: 40, w: 150, h: 32, chute: true }),
    blk("sec00001", "Kept leaves", { type: "section", x: 0, y: 0, w: 400, h: 300, color: "green" }),
    blk("card0001", "Oolong", { x: 600, y: 40 }),
  ]));
  const chute = b.items.get("chute001");
  assert.equal(chute.type, "text");
  assert.deepEqual(chute.chute, { to: "sec00001", ok: true, kind: "section", title: "Kept leaves", color: "green" });
  assert.deepEqual(b.chutes, ["chute001"]);
  assert.deepEqual(chutesOf(b), ["chute001"]);
  assert.equal(b.items.get("card0001").chute, undefined);
});

test("a ((ref)) text without plexus.chute, or a chute string with more text, is no chute", () => {
  const b = buildBoard(boardOf([
    blk("text0001", "((sec00001))", { type: "text", x: 0, y: 400 }),
    blk("text0002", "((sec00001)) and more", { type: "text", x: 0, y: 500, chute: true }),
    blk("sec00001", "Kept", { type: "section", x: 0, y: 0, w: 400, h: 300 }),
  ]));
  assert.equal(b.items.get("text0001").chute, undefined);
  assert.equal(b.items.get("text0002").chute, undefined);
  assert.deepEqual(b.chutes, []);
});

test("a chute whose section is gone or off this board, or that points at a card, is broken", () => {
  const b = buildBoard(boardOf([
    blk("chute001", "((gone0001))", { type: "text", x: 0, y: 0, chute: true }),
    blk("chute002", "((card0001))", { type: "text", x: 0, y: 60, chute: true }),
    blk("card0001", "Oolong", { x: 600, y: 40 }),
  ]));
  assert.equal(b.items.get("chute001").chute.ok, false);
  assert.equal(b.items.get("chute002").chute.ok, false);
  assert.deepEqual(b.chutes, ["chute001", "chute002"]);
});

test("a nested whiteboard card is a valid target", () => {
  const b = buildBoard(boardOf([
    blk("chute001", "((nest0001))", { type: "text", x: 0, y: 0, chute: true }),
    blk("nest0001", "{{[[diagram]]:Bridges}}", { x: 400, y: 0, w: 300, h: 200, v: 2 }),
  ]));
  const info = b.items.get("chute001").chute;
  assert.equal(info.ok, true);
  assert.equal(info.kind, "board");
});

test("renaming the section marks the chute dirty in the diff", () => {
  const kids = (title) => [
    blk("chute001", "((sec00001))", { type: "text", x: 900, y: 40, chute: true }),
    blk("sec00001", title, { type: "section", x: 0, y: 0, w: 400, h: 300 }),
  ];
  const a = buildBoard(boardOf(kids("Kept")));
  const b = buildBoard(boardOf(kids("Favourites")));
  assert.equal(b.items.get("chute001").chute.title, "Favourites");
  assert.ok(diffBoards(a, b).dirty.has("chute001"));
});

test("a session patch that retitles the section updates the chute (structural patch reads targets again)", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "sec00001", string: "Kept", props: { plexus: { type: "section", x: 0, y: 0, w: 400, h: 300 } } },
      { uid: "chute001", string: "((sec00001))", props: { plexus: { type: "text", x: 900, y: 40, w: 150, h: 32, chute: true } } },
      { uid: "card0001", string: "Oolong", props: { plexus: { x: 600, y: 40, w: 200, h: 80 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  assert.equal(session.board.items.get("chute001").chute.title, "Kept");
  await session.setString("sec00001", "Favourites");
  await fake.flush();
  assert.equal(session.board.items.get("chute001").chute.title, "Favourites");
  assert.deepEqual(session.board.chutes, ["chute001"]);
  // A chute's own layout change keeps its target view.
  await session.commitMove(["chute001"], 10, 0);
  await fake.flush();
  assert.equal(session.board.items.get("chute001").chute.ok, true);
  assert.equal(session.board.items.get("chute001").chute.title, "Favourites");
});
