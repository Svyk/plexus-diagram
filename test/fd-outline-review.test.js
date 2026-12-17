// Fix unit FD: review must-fix regressions for board-to-outline (M4/S1, M5, M6, M7).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { BADGE_NONE, createOutlineDropCtl, resolveOutlineTarget } from "../src/view/outline-drop.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y, extra = {}, children = []) => ({
  uid, string, props: { plexus: { x, y, w: 200, h: 100, ...extra } }, children,
});

const section = (uid, string, x, y, w, h, children = []) => ({
  uid, string, props: { plexus: { type: "section", x, y, w, h } }, children,
});

function setupBoards() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({
    title: "Workspace",
    uid: "pgWork001",
    children: [
      { uid: "sibBefore", string: "Sibling bullet before" },
      {
        uid: "boardFD01",
        string: "{{[[diagram]]:Board One}}",
        props: { plexus: { v: 2 } },
        children: [
          card("cardFD001", "Alpha card", 0, 0, {}, [{ uid: "subFD0001", string: "Nested bullet" }]),
          section("secFD0001", "Section A", 260, 0, 320, 220, [
            card("secCard01", "Inside section", 20, 20),
          ]),
          { uid: "connFD001", string: "Connections", open: false, props: { plexus: { type: "edges" } } },
        ],
      },
      {
        uid: "boardFD02",
        string: "{{[[diagram]]:Board Two}}",
        props: { plexus: { v: 2 } },
        children: [
          card("otherC001", "Other board card", 0, 0, {}, [
            { uid: "otherDeep", string: "Deep child of other board" },
          ]),
        ],
      },
      { uid: "sibAfter1", string: "Sibling bullet after" },
    ],
  });
  const session = acquireSession("boardFD01", { host, settings: null, linkDelay: 0, raf: (fn) => fn() });
  fake.clearLog();
  return { fake, host, session };
}

function makeOutlineBlock(doc, parentEl, { uid, id, rect, inputLeft, text = "", diagram = false, children = [] }) {
  const container = doc.createElement("div");
  container.className = "roam-block-container block-bullet-view";
  if (uid && !id) container.setAttribute("data-block-uid", uid);
  const main = doc.createElement("div");
  main.className = "rm-block-main rm-block__self";
  main.getBoundingClientRect = () => rect;
  const input = doc.createElement("div");
  input.className = "rm-block__input roam-block";
  if (id) input.id = id;
  if (text) input.textContent = text;
  input.getBoundingClientRect = () => ({ left: inputLeft, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.right - inputLeft, height: rect.height });
  main.append(input);
  if (diagram) {
    const diag = doc.createElement("div");
    diag.className = "rm-diagram pxd-outline-native";
    main.append(diag);
  }
  container.append(main);
  if (children.length) {
    const kidsWrap = doc.createElement("div");
    kidsWrap.className = "rm-block-children";
    for (const c of children) makeOutlineBlock(doc, kidsWrap, c);
    container.append(kidsWrap);
  }
  parentEl.append(container);
  return { container, main, input };
}

test("FD-1: session.dropToOutline refuses own board, own subtree, other board, and other board's subtree", async () => {
  const { fake, session } = setupBoards();

  // Refuses own board block (before, after, child) and every block inside it.
  for (const pos of ["before", "after", "child"]) {
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "boardFD01", position: pos }), null, `own board ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "cardFD001", position: pos }), null, `own card ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "secFD0001", position: pos }), null, `own section ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "secCard01", position: pos }), null, `own section card ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "subFD0001", position: pos }), null, `own nested bullet ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "connFD001", position: pos }), null, `own Connections ${pos}`);
  }
  // Refuses direct parentUid pointing at own board or section.
  assert.equal(await session.dropToOutline(["cardFD001"], { parentUid: "boardFD01", order: 0 }), null);
  assert.equal(await session.dropToOutline(["cardFD001"], { parentUid: "secFD0001", order: 0 }), null);

  // Refuses another board block and any block inside another board's tree.
  for (const pos of ["before", "after", "child"]) {
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "boardFD02", position: pos }), null, `other board ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "otherC001", position: pos }), null, `other board card ${pos}`);
    assert.equal(await session.dropToOutline(["cardFD001"], { blockUid: "otherDeep", position: pos }), null, `other board deep child ${pos}`);
  }
  assert.equal(await session.dropToOutline(["cardFD001"], { parentUid: "boardFD02", order: 0 }), null);
  assert.equal(await session.dropToOutline(["cardFD001"], { parentUid: "otherC001", order: 0 }), null);

  // Nothing was written to any board or page.
  assert.equal(fake.children("boardFD01").length, 3);
  assert.equal(fake.children("boardFD02").length, 1);
  assert.equal(fake.children("pgWork001").length, 4);

  // A normal sibling bullet on the same page still accepts drops.
  const ok = await session.dropToOutline(["cardFD001"], { blockUid: "sibAfter1", position: "after" });
  assert.equal(ok?.count, 1);
  assert.equal(fake.children("pgWork001").length, 5);
});

test("FD-1: resolveOutlineTarget & ctl refuse board trees in DOM without Roam queries during move, and pull parents once on drop", () => {
  const { fake, host, session } = setupBoards();
  const stub = createDomStub();
  const { document: doc, window: win } = stub;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 });
  doc.body.append(root);

  const sidebar = doc.createElement("div");
  sidebar.id = "right-sidebar";
  doc.body.append(sidebar);

  // Board One's outline open in sidebar: board block + card child.
  const ownOutline = makeOutlineBlock(doc, sidebar, {
    uid: "boardFD01",
    rect: { left: 450, top: 40, right: 760, bottom: 70, width: 310, height: 30 },
    inputLeft: 474,
    diagram: true,
    children: [{
      uid: "cardFD001",
      rect: { left: 470, top: 80, right: 760, bottom: 110, width: 290, height: 30 },
      inputLeft: 494,
      text: "Alpha card",
    }],
  });
  const ownCardInput = ownOutline.container.querySelector('[data-block-uid="cardFD001"] .rm-block__input');

  // Another board's outline open in sidebar (not owned by session, detected via DOM diagram ancestor).
  const otherOutline = makeOutlineBlock(doc, sidebar, {
    uid: "boardFD02",
    rect: { left: 450, top: 140, right: 760, bottom: 170, width: 310, height: 30 },
    inputLeft: 474,
    diagram: true,
    children: [{
      uid: "otherC001",
      rect: { left: 470, top: 180, right: 760, bottom: 210, width: 290, height: 30 },
      inputLeft: 494,
      text: "Other board card",
    }],
  });
  const otherCardInput = otherOutline.container.querySelector('[data-block-uid="otherC001"] .rm-block__input');

  // Deep child of Board Two opened standalone in sidebar without diagram ancestor in DOM (caught by 1 pull on drop).
  const deepOnly = makeOutlineBlock(doc, sidebar, {
    uid: "otherDeep",
    rect: { left: 450, top: 240, right: 760, bottom: 270, width: 310, height: 30 },
    inputLeft: 474,
    text: "Deep child of other board",
  });

  // Zoomed view with a diagram breadcrumb in .rm-zoom.
  const article = doc.createElement("div");
  article.className = "roam-article";
  const zoomWrap = doc.createElement("div");
  zoomWrap.className = "rm-zoom-block-wrapper";
  const zoomBar = doc.createElement("div");
  zoomBar.className = "rm-zoom";
  const zoomItem = doc.createElement("div");
  zoomItem.className = "rm-zoom-item";
  zoomItem.textContent = "{{[[diagram]]:Board Two}}";
  zoomBar.append(zoomItem);
  zoomWrap.append(zoomBar);
  const zoomedInsideBoard = makeOutlineBlock(doc, zoomWrap, {
    uid: "otherC001",
    rect: { left: 40, top: 340, right: 400, bottom: 370, width: 360, height: 30 },
    inputLeft: 64,
    text: "Other board card",
  });
  article.append(zoomWrap);
  doc.body.append(article);

  let hitEl = null;
  doc.elementFromPoint = () => hitEl;
  const ownsBlock = (id) => Boolean(id && (id === session.uid || session.hasBlock?.(id)));

  // DOM refusals (zero Roam queries).
  fake.pullLog = [];
  for (const [label, el, x, y] of [
    ["own board row", ownOutline.input, 490, 50],
    ["own card in sidebar", ownCardInput, 510, 100],
    ["other board row", otherOutline.input, 490, 150],
    ["other board card in sidebar", otherCardInput, 510, 200],
    ["zoomed under board breadcrumb", zoomedInsideBoard.input, 80, 360],
  ]) {
    hitEl = el;
    assert.equal(resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x, y }, ownsBlock }), null, label);
  }
  assert.equal(fake.pullLog.length, 0, "zero Roam pulls during DOM resolution");

  // Controller hover shows "Drop on a Roam outline" and zero pulls during move; drop on hidden-ancestor child pulls parents once and refuses.
  const dropped = [];
  let refused = 0;
  const ctl = createOutlineDropCtl({
    doc,
    win,
    root,
    boardUid: "boardFD01",
    host,
    ownsBlock,
    onDrop: (u, target, opts) => dropped.push({ u, target, opts }),
    onRefused: () => { refused += 1; },
  });

  hitEl = ownCardInput;
  ctl.move({ uids: ["cardFD001"], client: { x: 510, y: 100 }, shift: false });
  stub.flushFrames();
  assert.equal(doc.body.querySelector(".pxd-outline-badge")?.textContent, BADGE_NONE);
  assert.equal(doc.body.querySelector(".pxd-outline-line")?.style.display, "none");
  assert.equal(fake.pullLog.length, 0, "zero Roam pulls during pointermove");

  // Now drop on deepOnly (ancestor boardFD02 is NOT in DOM): 1 pull of :block/parents refuses it!
  hitEl = deepOnly.input;
  ctl.move({ uids: ["cardFD001"], client: { x: 510, y: 260 }, shift: false });
  stub.flushFrames();
  assert.equal(fake.pullLog.length, 0, "still zero Roam pulls before drop");

  const res = ctl.drop({ uids: ["cardFD001"], client: { x: 510, y: 260 }, shift: false });
  assert.equal(res, null, "drop refused by parent pull");
  assert.equal(dropped.length, 0, "onDrop not called");
  assert.equal(refused, 1, "onRefused called");
  const parentPulls = fake.pullLog.filter((p) => p.pattern.includes(":block/parents"));
  assert.equal(parentPulls.length, 1, "exactly one :block/parents pull at drop time");
});
