import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-ai-writes.js";
import { candidatesFromSelection, groupByLinks, planPiles } from "../src/model/piles.js";
import { createItemRenderer } from "../src/view/cards.js";
import { mountBoardView } from "../src/view/board-view.js";

afterEach(() => resetSessions());

const settle = () => new Promise((r) => setTimeout(r, 25));

function setupBoard({ lockedBoard = false, cards = [], trackUndo = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  if (trackUndo) fake.trackUndo = true;
  const uid = fake.seedBoard({
    uid: "mfBoard01",
    props: lockedBoard ? { plexus: { v: 2, locked: true } } : { plexus: { v: 2 } },
    children: cards,
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession(uid, { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  return { fake, host, session, uid };
}

test("Must-fix 1: session enforces lock across commitMove, commitRects, tidyItems, deleteItems, AI tools, mind map, and piles selection", async () => {
  const { fake, session } = setupBoard({
    cards: [
      { uid: "cLocked01", string: "Locked card [[Topic]]", props: { plexus: { type: "card", x: 40, y: 40, w: 200, h: 100, locked: true } } },
      { uid: "cFree0001", string: "Free card [[Topic]]", props: { plexus: { type: "card", x: 300, y: 40, w: 200, h: 100 } } },
      {
        uid: "secHold01",
        string: "Section with locked child",
        props: { plexus: { type: "section", x: 40, y: 200, w: 400, h: 240 } },
        children: [
          { uid: "cInside01", string: "Inner locked", props: { plexus: { type: "card", x: 20, y: 60, w: 180, h: 90, locked: true } } },
        ],
      },
      {
        uid: "mmLock001",
        string: "Locked mindmap",
        props: { plexus: { type: "card", x: 520, y: 40, mind: {}, locked: true } },
        children: [
          { uid: "mmKid0001", string: "Branch", children: [{ uid: "mmLeaf001", string: "Leaf" }] },
        ],
      },
    ],
  });
  await session.commitMove(["cLocked01"], 120, 80);
  assert.equal(session.board.items.get("cLocked01").x, 40, "commitMove ignores locked item");

  await session.commitRects([{ uid: "cLocked01", x: 180, y: 180, w: 250, h: 150 }]);
  assert.equal(session.board.items.get("cLocked01").x, 40, "commitRects ignores locked item");

  const movedTidy = await session.tidyItems(["cLocked01", "cFree0001"], "row");
  assert.equal(movedTidy, 0, "tidyItems skips locked card (only 1 unlocked left)");

  await session.deleteItems(["cLocked01"]);
  assert.ok(session.board.items.has("cLocked01"), "deleteItems refuses locked card");

  await session.deleteItems(["secHold01"], { withContents: true });
  assert.ok(session.board.items.has("secHold01"), "deleteItems refuses section with locked child");

  assert.throws(() => session.aiCheckMoves([{ uid: "cLocked01", x: 100, y: 100 }]), /locked/);
  assert.throws(() => session.aiDeletePlan(["cLocked01"]), /locked/);
  assert.throws(() => session.aiDeletePlan(["secHold01"]), /locked/);

  const mindDel = await session.mindDeleteKeepChildren("mmKid0001");
  assert.equal(mindDel, false, "mindDeleteKeepChildren refuses locked mind map");
  const mindPlan = session.mindPlanToCards("mmLock001");
  assert.match(mindPlan.error || "", /Locked/);

  const cands = candidatesFromSelection(session.board, ["cLocked01", "cFree0001"]);
  assert.deepEqual(cands.map((c) => c.cardUid), ["cFree0001"], "piles selection excludes locked cards");

  // Locking the whole board blocks unlocked items too.
  await session.setBoardLocked(true);
  await settle();
  await session.commitMove(["cFree0001"], 50, 50);
  assert.equal(session.board.items.get("cFree0001").x, 300, "locked board blocks commitMove on unlocked card");
  assert.throws(() => session.aiCheckMoves([{ uid: "cFree0001", x: 100, y: 100 }]), /locked/);
  assert.throws(() => session.aiDeletePlan(["cFree0001"]), /locked/);
  assert.deepEqual(candidatesFromSelection(session.board, ["cFree0001"]), [], "locked board returns no selection pile candidates");
  assert.equal(fake.calls.filter((c) => c[0] === "delete" && c[1]?.block?.uid === "cLocked01").length, 0);
});

test("Must-fix 2: session.acceptPiles commits sections and card moves in ONE single undo step", async () => {
  const { fake, session } = setupBoard({
    trackUndo: true,
    cards: [
      { uid: "pCard0001", string: "Alpha [[Design]]", props: { plexus: { type: "card", x: 20, y: 20, w: 200, h: 100 } } },
      { uid: "pCard0002", string: "Beta [[Design]]", props: { plexus: { type: "card", x: 240, y: 20, w: 200, h: 100 } } },
      { uid: "pCard0003", string: "Gamma [[Speed]]", props: { plexus: { type: "card", x: 20, y: 160, w: 200, h: 100 } } },
      { uid: "pCard0004", string: "Delta [[Speed]]", props: { plexus: { type: "card", x: 240, y: 160, w: 200, h: 100 } } },
    ],
  });
  const cands = candidatesFromSelection(session.board, ["pCard0001", "pCard0002", "pCard0003", "pCard0004"]);
  const grouping = groupByLinks(cands);
  const plan = planPiles(session.board, grouping.piles, cands);
  assert.equal(plan.ghosts.length, 2);

  const made = await session.acceptPiles(plan.ghosts);
  await fake.flush();
  assert.equal(made.length, 2, "created both pile sections");
  assert.equal(session.board.items.get("pCard0001").parentUid, made[0]);

  // One session.undo() removes both sections and restores all 4 cards to board root.
  await session.undo();
  await fake.flush();
  for (const secUid of made) assert.equal(session.board.items.has(secUid), false, "undo removed pile section");
  assert.equal(session.board.items.get("pCard0001").parentUid, "mfBoard01");
  assert.equal(session.board.items.get("pCard0003").parentUid, "mfBoard01");
});

test("Must-fix 3: board lock badge updates immediately when board is locked/unlocked without background change", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  const boardUid = fake.seedBoard({
    uid: "mfView001",
    children: [
      { uid: "mfCard001", string: "Plain card", props: { plexus: { type: "card", x: 40, y: 40, w: 240, h: 120 } } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession(boardUid, { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ mountEl, session, host, doc: stub.document, win: stub.window });
  stub.flushFrames();
  try {
    const badge = mountEl.querySelector(".pxd-toolbar__lock-badge");
    assert.ok(badge, "lock badge exists in toolbar");
    assert.equal(badge.style.display, "none", "hidden while unlocked");

    await session.setBoardLocked(true);
    await fake.flush();
    stub.flushFrames();
    assert.equal(badge.style.display, "", "lock badge appears immediately when board is locked without background change");

    await session.setBoardLocked(false);
    await fake.flush();
    stub.flushFrames();
    assert.equal(badge.style.display, "none", "lock badge hides immediately on unlock");
  } finally {
    view.dispose();
    restore();
  }
});

test("Must-fix 4: card focus chip renders non-blank count label and Show all button text", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({
    title: "Focus Target",
    children: [
      { uid: "ftBlock01", string: "First block" },
      { uid: "ftBlock02", string: "Second block" },
      { uid: "ftBlock03", string: "Third block" },
    ],
  });
  const boardUid = fake.seedBoard({
    uid: "mfFocus01",
    children: [
      { uid: "mfPageC01", string: "[[Focus Target]]", props: { plexus: { type: "card", x: 40, y: 40, w: 280, h: 200, focus: ["ftBlock01"] } } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession(boardUid, { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const world = stub.document.createElement("div");
  const sectionsLayer = stub.document.createElement("div");
  const itemsLayer = stub.document.createElement("div");
  world.append(sectionsLayer, itemsLayer);
  stub.document.body.append(world);
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); }; },
    later(fn, ms) { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  };
  const renderer = createItemRenderer({
    doc: stub.document,
    sectionsLayer,
    itemsLayer,
    host,
    session,
    timers,
  });
  try {
    renderer.sync({ board: session.board, rects: session.rects, dirty: null, structural: true });
    renderer.setLod("detail", 1);
    renderer.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 800 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
    await settle();
    stub.flushFrames();
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
    await settle();
    const focusLabel = itemsLayer.querySelector(".pxd-card-focus-bar__label");
    const showAllBtn = itemsLayer.querySelector(".pxd-card-focus-bar__show-all");
    assert.ok(focusLabel, "focus label rendered");
    assert.equal(focusLabel.textContent, "1 of 3 blocks", "focus label has real text");
    assert.ok(showAllBtn, "Show all button rendered");
    assert.equal(showAllBtn.textContent, "Show all", "Show all button has real text");
  } finally {
    renderer.dispose();
    restore();
  }
});

test("Must-fix 5: Compass relation strip uses block scroll container and non-shrinking wrapped chip groups", () => {
  const css = readFileSync(new URL("../src/css/piles.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-why \.pxd-why__rels\s*\{[^}]*display:\s*block/, "relations list uses block container so groups cannot flex-shrink overlap");
  assert.match(css, /\.pxd-why \.pxd-why__rel-group[\s\S]*?flex:\s*0 0 auto/, "relation groups do not shrink");
  assert.match(css, /\.pxd-root\.pxd-why \.pxd-btn\.pxd-why__rel[\s\S]*?height:\s*auto/, "relation chips override .pxd-btn height cleanly");
});
