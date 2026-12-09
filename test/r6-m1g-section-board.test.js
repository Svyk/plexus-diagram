// R6 M1 host ruling 7: "Turn into sub-board" on a section's menu, through the "Move into new board" path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMenu } from "../src/view/menu-model.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountM1, cardPull } from "./fixtures/r6-m1-mount.js";

test("ruling 7 menu: a section offers Turn into sub-board, off when it is empty", () => {
  const ids = (menu) => menu.filter((i) => !i.separator).map((i) => i.id);
  assert.ok(ids(buildMenu("section", { count: 2 })).includes("section-to-board"));
  const off = buildMenu("section", { count: 0 }).find((i) => i.id === "section-to-board");
  assert.equal(off.disabled, true);
});

test("ruling 7 session: a board named after the section takes its place, its cards move in, the section goes", async () => {
  resetSessions();
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "sec00001", string: "Ideas", props: { plexus: { type: "section", x: 100, y: 50, w: 600, h: 400 } }, children: [
        { uid: "card0001", string: "One", props: { plexus: { x: 40, y: 60 } } },
        { uid: "card0002", string: "Two", props: { plexus: { x: 300, y: 60 } } },
      ] },
      { uid: "out00001", string: "Outside", props: { plexus: { x: 900, y: 50 } } },
    ],
  });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const uid = await session.sectionToBoard("sec00001", { title: "Ideas" });
  await fake.flush();
  assert.ok(uid);
  assert.match(fake.block(uid).string, /Ideas/);
  assert.deepEqual(fake.children("b1").filter((c) => c !== "out00001"), [uid], "the board sits where the section was, on the board itself");
  assert.equal(fake.has("sec00001"), false, "the section is gone");
  assert.deepEqual(fake.children(uid).filter((c) => c.startsWith("card")).sort(), ["card0001", "card0002"]);
  assert.equal(fake.props(uid).plexus.x, 100);
  session.release?.();
  resetSessions();
});

test("ruling 7 view: the section menu item wraps that section, titled after it", async () => {
  const calls = [];
  const section = cardPull("sec00001", "Ideas", 0, 0, { ":type": "section", ":w": 600, ":h": 400 });
  section[":block/children"] = [cardPull("card0001", "One", 40, 60)];
  const m = mountM1({
    children: [section],
    session: { sectionToBoard: (uid, opts) => { calls.push([uid, opts]); return Promise.resolve("brd00009"); } },
  });
  try {
    await m.settle(2);
    const el = m.root.querySelector("[data-uid=sec00001]").querySelector(".pxd-section__title");
    m.stub.dispatch(el, "contextmenu", { button: 2, clientX: 300, clientY: 20 });
    m.pick("section-to-board");
    await m.settle(2);
    assert.deepEqual(calls, [["sec00001", { title: "Ideas" }]]);
    assert.deepEqual(m.view.controller.getSelection().items, ["brd00009"]);
  } finally { m.done(); }
});
