// DC item 3: making a chute from the section menu (at the pointer) or the Plexus command sheet.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import { buildMenu } from "../src/view/menu-model.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

afterEach(() => resetSessions());

const ids = (menu) => menu.filter((i) => i && i.id).map((i) => i.id);

test("the section menu offers Make a drop chute; a chute's own menu jumps and removes", () => {
  assert.ok(ids(buildMenu("section", { count: 1 })).includes("make-chute"));
  const chute = buildMenu("text", { chute: { ok: true, title: "Kept leaves" } });
  assert.equal(chute.find((i) => i.id === "chute-jump")?.label, "Go to Kept leaves");
  assert.equal(chute.find((i) => i.id === "delete")?.label, "Remove chute");
  assert.equal(chute.some((i) => i.id === "edit" || i.id === "shape"), false, "no text or shape actions");
  const broken = buildMenu("text", { chute: { ok: false, title: "" } });
  assert.equal(broken.find((i) => i.id === "chute-jump")?.disabled, true);
  assert.ok(ids(buildMenu("text", {})).includes("edit"), "a plain text keeps its menu");
});

test("createChute writes one block, ((section)) with plexus.chute, centred on the point and never inside its section", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [{ uid: "sec00001", string: "Kept leaves", props: { plexus: { type: "section", x: 0, y: 0, w: 400, h: 300 } } }],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  fake.clearLog();
  const uid = await session.createChute({ target: "sec00001", point: { x: 100, y: -20 } });
  await fake.flush();
  assert.ok(uid);
  const writes = fake.writesLog();
  assert.equal(writes.length, 1, "one write");
  assert.equal(writes[0][0], "create");
  const item = session.board.items.get(uid);
  assert.equal(item.string, "((sec00001))");
  assert.equal(item.parentUid, "board0001", "on the board, not inside the section it feeds");
  assert.equal(item.chute.ok, true);
  assert.equal(item.chute.title, "Kept leaves");
  assert.equal(fake.props(uid).plexus.chute, true);
  assert.equal(item.x + item.w / 2, 100);
  assert.equal(item.y + item.h / 2, -20);
  assert.equal(await session.createChute({ target: "nope00001", point: { x: 0, y: 0 } }), null);
});

test("Make a drop chute in the section menu creates the pill at the pointer", async () => {
  const made = [];
  const m = mountM1({
    children: [{ ":block/uid": "sec00001", ":block/string": "Kept leaves", ":block/order": 0, ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 400, ":h": 300 } }, ":block/children": [] }],
    session: { createChute: (spec) => { made.push(spec); return Promise.resolve(null); } },
  });
  try {
    await m.settle(4);
    const title = m.root.querySelector("[data-uid=sec00001] .pxd-section__title") || m.root.querySelector("[data-uid=sec00001]");
    m.stub.dispatch(title, "contextmenu", { button: 2, clientX: 300, clientY: 200 });
    await m.settle(2);
    m.pick("make-chute");
    await m.settle(2);
    assert.equal(made.length, 1);
    assert.equal(made[0].target, "sec00001");
    assert.ok(Number.isFinite(made[0].point?.x) && Number.isFinite(made[0].point?.y), "placed at the menu's board point");
  } finally { m.done(); }
});

test("the Plexus command sheet lists Make a drop chute while a board is live", async () => {
  const { createCommandSheet } = await import("../src/view/command-sheet.js");
  const m = mountM1({ children: [] });
  try {
    await m.settle(2);
    const sheet = createCommandSheet({ doc: m.stub.document, entries: [], onRun: () => {} });
    const rows = [...m.stub.document.querySelectorAll(".pxd-commands__row")].map((r) => r.textContent);
    sheet.close();
    assert.ok(rows.includes("Make a drop chute for the selected section"), rows.join(" | "));
  } finally { m.done(); }
});
