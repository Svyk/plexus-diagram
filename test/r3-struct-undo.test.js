// R3-1: Turn into sub-board and Move into new board on a big section are one undo step, and undo puts every block back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

const N = 30;

function seed(fake) {
  const cards = [];
  for (let i = 0; i < N; i++) {
    const id = `card${String(i).padStart(4, "0")}`;
    cards.push({ uid: id, string: `Card ${i}`, props: { plexus: { x: 20 + (i % 6) * 220, y: 60 + Math.floor(i / 6) * 140, w: 200, h: 100 } } });
  }
  cards.push({ uid: "note0001", string: "A plain child block, not a card" });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "sec00001", string: "Ideas", props: { plexus: { type: "section", x: 100, y: 50, w: 1400, h: 820, color: "blue" } }, children: cards },
      { uid: "out00001", string: "Outside", props: { plexus: { x: 1700, y: 50, w: 200, h: 100 } } },
      { uid: "out00002", string: "Below", props: { plexus: { x: 300, y: 600, w: 200, h: 100 } } },
      {
        uid: "conn0001",
        string: "Connections",
        props: { plexus: { type: "edges" } },
        children: [
          { uid: "edge0001", string: "[[Card 0]] → [[Card 1]]", props: { plexus: { type: "edge", from: "card0000", to: "card0001" } } },
          { uid: "edge0002", string: "[[Outside]] → [[Card 2]]", props: { plexus: { type: "edge", from: "out00001", to: "card0002" } } },
          { uid: "edge0003", string: "[[Ideas]] → [[Outside]]", props: { plexus: { type: "edge", from: "sec00001", to: "out00001", label: "leads" } } },
          { uid: "edge0004", string: "[[Card 3]] → [[Card 4]]", props: { plexus: { type: "edge", from: "card0003", to: "card0004" } } },
        ],
      },
    ],
  });
}

// The whole tree under the board: uid, string, props, fold state and child order, recursively.
function tree(fake, uid) {
  return fake.children(uid).map((id) => {
    const b = fake.block(id);
    return { uid: id, string: b.string, props: b.props, open: b.open, kids: tree(fake, id) };
  });
}

function setup() {
  resetSessions();
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  seed(fake);
  const customs = [];
  const real = host.setCustomUndo.bind(host);
  host.setCustomUndo = (c) => { if (c) customs.push(c); return real(c); };
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session, customs };
}

test("R3-1: Turn into sub-board on a 30-card section is one undo step; undo gives the board back exactly, redo the sub-board", async () => {
  const { fake, session, customs } = setup();
  await fake.flush();
  const before = tree(fake, "b1");
  const boardUid = await session.sectionToBoard("sec00001", { title: "Ideas" });
  await fake.flush();
  assert.ok(boardUid);
  assert.equal(fake.has("sec00001"), false);
  assert.ok(fake.writesLog().length > 45, "past Roam's native chunk");
  assert.equal(customs.length, 1, "one custom undo entry covers the whole change");

  await session.undo();
  await fake.flush();
  assert.deepEqual(tree(fake, "b1"), before, "one undo: the section, its cards, its plain child, the arrows and every prop are back");
  assert.equal(fake.has(boardUid), false, "the board card is gone");

  await session.redo();
  await fake.flush();
  assert.equal(fake.has("sec00001"), false);
  assert.ok(fake.has(boardUid));
  assert.equal(fake.children(boardUid).filter((c) => c.startsWith("card")).length, N);
  session.release?.();
  resetSessions();
});

test("R3-1: Move into new board on 30 cards is one undo step and undo gives the board back exactly", async () => {
  const { fake, session, customs } = setup();
  await fake.flush();
  const before = tree(fake, "b1");
  const ids = [];
  for (let i = 0; i < N; i++) ids.push(`card${String(i).padStart(4, "0")}`);
  const boardUid = await session.wrapInBoard(ids);
  await fake.flush();
  assert.ok(boardUid);
  assert.equal(fake.children(boardUid).filter((c) => c.startsWith("card")).length, N);
  assert.equal(customs.length, 1, "one custom undo entry");

  await session.undo();
  await fake.flush();
  assert.deepEqual(tree(fake, "b1"), before);
  session.release?.();
  resetSessions();
});
