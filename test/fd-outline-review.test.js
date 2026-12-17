// Fix unit FD: review must-fix regressions for board-to-outline (M4/S1, M5, M6, M7).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { decideOutlinePlacement, itemRefText } from "../src/model/outline-drop.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { BADGE_NONE, BADGE_REF, createOutlineDropCtl, resolveOutlineTarget } from "../src/view/outline-drop.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { mount as mountWith, tick } from "./fixtures/ux4-b.js";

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

test("FD-2: zoomed root row in main article and sidebar block window inserts as first/last child, never into hidden parent", async () => {
  const { fake, session } = setupBoards();
  fake.seedPage({
    title: "Hidden Parent Page",
    uid: "pgHidden1",
    children: [
      { uid: "hidSibA01", string: "Hidden sibling A" },
      {
        uid: "zoomRoot1",
        string: "Zoomed heading",
        children: [
          { uid: "zoomKid01", string: "Existing child 1" },
          { uid: "zoomKid02", string: "Existing child 2" },
        ],
      },
      { uid: "hidSibB01", string: "Hidden sibling B" },
    ],
  });
  fake.clearLog();

  // Pure placement: zoomedRoot turns top-half (before) into first child (order 0) and bottom-left (after) into last child (order "last").
  const rowRect = { left: 100, top: 200, right: 600, bottom: 230, width: 500, height: 30 };
  const topPlace = decideOutlinePlacement({ clientX: 140, clientY: 205, rowRect, textLeft: 124, zoomedRoot: true });
  assert.equal(topPlace?.position, "child");
  assert.equal(topPlace?.order, 0);
  assert.equal(topPlace?.line.top, 230);
  assert.ok(topPlace.line.left > 124, "drop line is indented for zoomed root first child");

  const botLeftPlace = decideOutlinePlacement({ clientX: 130, clientY: 224, rowRect, textLeft: 124, hasOpenChildren: false, zoomedRoot: true });
  assert.equal(botLeftPlace?.position, "child");
  assert.equal(botLeftPlace?.order, "last");
  assert.ok(botLeftPlace.line.left > 124, "drop line is indented for zoomed root last child");

  // Main zoomed view DOM (.roam-article > .rm-zoom-block-wrapper > [.rm-zoom, .roam-block-container]).
  const stub = createDomStub();
  const { document: doc } = stub;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 });
  doc.body.append(root);

  const article = doc.createElement("div");
  article.className = "roam-article";
  const zoomWrap = doc.createElement("div");
  zoomWrap.className = "rm-zoom-block-wrapper";
  const zoomBar = doc.createElement("div");
  zoomBar.className = "rm-zoom";
  const crumb = doc.createElement("div");
  crumb.className = "rm-zoom-item";
  crumb.textContent = "Hidden Parent Page";
  zoomBar.append(crumb);
  zoomWrap.append(zoomBar);
  const mainZoomed = makeOutlineBlock(doc, zoomWrap, {
    uid: "zoomRoot1",
    rect: { left: 40, top: 260, right: 540, bottom: 290, width: 500, height: 30 },
    inputLeft: 64,
    text: "Zoomed heading",
    children: [{
      uid: "zoomKid01",
      rect: { left: 64, top: 296, right: 540, bottom: 326, width: 476, height: 30 },
      inputLeft: 88,
      text: "Existing child 1",
    }],
  });
  const zoomedChildInput = mainZoomed.container.querySelector('[data-block-uid="zoomKid01"] .rm-block__input');
  article.append(zoomWrap);
  doc.body.append(article);

  // Sidebar block window DOM (#right-sidebar > .rm-sidebar-window > [.rm-zoom, .roam-block-container]).
  const sidebar = doc.createElement("div");
  sidebar.id = "right-sidebar";
  const sideWin = doc.createElement("div");
  sideWin.className = "rm-sidebar-window";
  const sideZoom = doc.createElement("div");
  sideZoom.className = "rm-zoom";
  sideWin.append(sideZoom);
  const sideZoomed = makeOutlineBlock(doc, sideWin, {
    uid: "zoomRoot1",
    rect: { left: 560, top: 60, right: 780, bottom: 90, width: 220, height: 30 },
    inputLeft: 584,
    text: "Zoomed heading",
  });
  sidebar.append(sideWin);
  doc.body.append(sidebar);

  let hitEl = null;
  doc.elementFromPoint = () => hitEl;

  // Main zoomed root: top half -> first child (order 0); bottom-left on a root with no visible children -> last child;
  // child inside .rm-block-children still supports normal "before"/"after".
  hitEl = zoomedChildInput;
  const kidBefore = resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x: 96, y: 302 } });
  assert.equal(kidBefore?.blockUid, "zoomKid01");
  assert.equal(kidBefore?.position, "before");

  // Main zoomed root with collapsed/no visible children (mainZoomed has a visible child, so collapse its kids wrapper for the "after" check).
  hitEl = mainZoomed.input;
  const tBefore = resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x: 80, y: 266 } });
  assert.equal(tBefore?.blockUid, "zoomRoot1");
  assert.equal(tBefore?.position, "child");
  assert.equal(tBefore?.order, 0);

  mainZoomed.container.querySelector(".rm-block-children").remove();
  const tAfter = resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x: 70, y: 284 } });
  assert.equal(tAfter?.blockUid, "zoomRoot1");
  assert.equal(tAfter?.position, "child");
  assert.equal(tAfter?.order, "last");

  // Sidebar zoomed root: top half -> first child; bottom-left -> last child.
  hitEl = sideZoomed.input;
  const sBefore = resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x: 590, y: 66 } });
  assert.equal(sBefore?.position, "child");
  assert.equal(sBefore?.order, 0);

  const sAfter = resolveOutlineTarget({ doc, root, boardUid: "boardFD01", client: { x: 590, y: 84 } });
  assert.equal(sAfter?.position, "child");
  assert.equal(sAfter?.order, "last");

  // End-to-end session writes: before -> order 0 under zoomRoot1, after -> last under zoomRoot1, hidden parent untouched!
  await session.dropToOutline(["cardFD001"], tBefore);
  assert.deepEqual(fake.children("pgHidden1"), ["hidSibA01", "zoomRoot1", "hidSibB01"], "hidden parent untouched");
  assert.deepEqual(
    fake.children("zoomRoot1").map((u) => fake.block(u).string),
    ["((cardFD001))", "Existing child 1", "Existing child 2"],
  );

  await session.dropToOutline(["secCard01"], tAfter);
  assert.deepEqual(fake.children("pgHidden1"), ["hidSibA01", "zoomRoot1", "hidSibB01"], "hidden parent still untouched");
  assert.deepEqual(
    fake.children("zoomRoot1").map((u) => fake.block(u).string),
    ["((cardFD001))", "Existing child 1", "Existing child 2", "((secCard01))"],
  );

  // Direct session.dropToOutline with zoomedRoot: true and position "before"/"after" also inserts first/last child.
  await session.dropToOutline(["cardFD001"], { blockUid: "zoomRoot1", position: "after", zoomedRoot: true });
  assert.equal(fake.children("pgHidden1").length, 3);
  assert.equal(fake.block(fake.children("zoomRoot1").at(-1)).string, "((cardFD001))");
});

test("FD-3: alias labels sanitize Roam syntax, never manufacture ((/)), and give clean fallbacks for Query/component cards", () => {
  const extractLabel = (aliasStr) => {
    const m = /^\[([^\]]+)\]\((?:\(\([^()]+\)\)|\[\[[\s\S]+\]\])\)$/.exec(aliasStr);
    assert.ok(m, `valid alias syntax: ${aliasStr}`);
    const label = m[1];
    assert.equal(/[[\]()`{}\r\n]|\*\*|__|\^\^|~~/.test(label), false, `no Roam syntax left in label: ${JSON.stringify(label)}`);
    return label;
  };

  // Nested [[...]] in page title must become plain words, never ((...)).
  const nestedPage = itemRefText(
    { uid: "p1", type: "card", kind: "page", string: "[[Notes [[2026]]]]", target: { kind: "page", title: "Notes [[2026]]" } },
    { alias: true },
  );
  assert.equal(nestedPage, "[Notes 2026]([[Notes [[2026]]]])");
  extractLabel(nestedPage);

  // Page title made solely of brackets must never fall back to raw unescaped title inside [...].
  const bracketPage = itemRefText(
    { uid: "p2", type: "card", kind: "page", string: "[[[[[ ]]]]]", target: { kind: "page", title: "[[[ ]]]" } },
    { alias: true },
  );
  assert.equal(bracketPage, "[Page]([[[[[ ]]]]])");
  extractLabel(bracketPage);

  // Page-linked PDF card with nasty title.
  const pagePdf = itemRefText(
    { uid: "p3", type: "card", kind: "pdf", string: "[[A **bold** `v1` (draft)\nline2]]", target: { kind: "block", uid: "x1", page: "A **bold** `v1` (draft)\nline2" } },
    { alias: true },
  );
  assert.equal(extractLabel(pagePdf), "A bold v1 draft line2");

  // Card with [[Page]] and **bold**.
  const pageAndBold = itemRefText(
    { uid: "c0", type: "card", kind: "note", string: "[[Page]] and **bold**", target: { kind: "self", uid: "c0" } },
    { alias: true },
  );
  assert.equal(pageAndBold, "[Page and bold](((c0)))");

  // Inline ((uid)) refs: resolve to plain text when resolver returns text, otherwise drop; self-ref terminates.
  const withRefs = itemRefText(
    { uid: "c1", type: "card", kind: "note", string: "See ((ref1)) and ((miss99)) now", target: { kind: "self", uid: "c1" } },
    { alias: true, resolve: (u) => (u === "ref1" ? "**Key** [[point]]" : null) },
  );
  assert.equal(withRefs, "[See Key point and now](((c1)))");

  const selfRef = itemRefText(
    { uid: "loop1", type: "card", kind: "note", string: "Loop ((loop1)) text", target: { kind: "self", uid: "loop1" } },
    { alias: true, resolve: (u) => (u === "loop1" ? "Loop ((loop1)) text" : null) },
  );
  assert.equal(extractLabel(selfRef), "Loop Loop text text");

  // Nasty string with unmatched formatting, backticks, parens, brackets, braces, newlines.
  const nasty = itemRefText(
    {
      uid: "c2",
      type: "card",
      kind: "note",
      string: "Unclosed [[tag **bold __ital ^^hi ~~del `code` ((a + b)) [x] (y) {{bad\nsecond line",
      target: { kind: "self", uid: "c2" },
    },
    { alias: true },
  );
  const nastyLabel = extractLabel(nasty);
  assert.equal(nastyLabel.includes("Unclosed"), true);
  assert.equal(nastyLabel.includes("tag"), true);

  // Query cards (nested braces, multi-line, and block-ref to query) must not emit [}}].
  const q1 = itemRefText(
    { uid: "q1", type: "card", kind: "note", string: "{{[[query]]: {and: [[A]] [[B]]}}}", target: { kind: "self", uid: "q1" } },
    { alias: true },
  );
  assert.equal(q1, "[Query](((q1)))");

  const q2 = itemRefText(
    { uid: "q2", type: "card", kind: "note", string: "{{[[query]]:\n{and: [[A]]\n[[B]]}}}", target: { kind: "self", uid: "q2" } },
    { alias: true },
  );
  assert.equal(q2, "[Query](((q2)))");

  const qRef = itemRefText(
    { uid: "q3r", type: "card", kind: "block", string: "((q3orig))", target: { kind: "block", uid: "q3orig" } },
    { alias: true, resolve: (u) => (u === "q3orig" ? "{{[[query]]: {and: [[X]]}}}" : null) },
  );
  assert.equal(qRef, "[Query](((q3orig)))");

  // Component cards with plain words keep plain words; pure component cards get clean fallbacks.
  assert.equal(
    itemRefText({ uid: "t1", type: "card", kind: "note", string: "{{[[TODO]]}} Ship **v2**", target: { kind: "self", uid: "t1" } }, { alias: true }),
    "[Ship v2](((t1)))",
  );
  assert.equal(
    itemRefText({ uid: "w1", type: "card", kind: "note", string: "Summary {{[[word-count]]}} of [[Results]]", target: { kind: "self", uid: "w1" } }, { alias: true }),
    "[Summary of Results](((w1)))",
  );
  assert.equal(
    itemRefText({ uid: "pdf1", type: "card", kind: "pdf", string: "{{[[pdf]]: https://example.com/My_Report.pdf}}", target: { kind: "self", uid: "pdf1" } }, { alias: true }),
    "[My Report](((pdf1)))",
  );
  assert.equal(
    itemRefText({ uid: "pdf2", type: "card", kind: "pdf", string: "{{[[pdf]]: https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2FaB3cD4eF5gH6.pdf}}", target: { kind: "self", uid: "pdf2" } }, { alias: true }),
    "[PDF](((pdf2)))",
  );
  assert.equal(
    itemRefText({ uid: "tb1", type: "card", kind: "note", string: "{{[[table]]}}", target: { kind: "self", uid: "tb1" } }, { alias: true }),
    "[Table](((tb1)))",
  );
  assert.equal(
    itemRefText({ uid: "k1", type: "card", kind: "note", string: "{{[[kanban]]}}", target: { kind: "self", uid: "k1" } }, { alias: true }),
    "[Kanban](((k1)))",
  );
  assert.equal(
    itemRefText({ uid: "em1", type: "card", kind: "note", string: "{{[[embed]]: ((src1))}}", target: { kind: "self", uid: "em1" } }, { alias: true, resolve: (u) => (u === "src1" ? "Embedded **note**" : null) }),
    "[Embedded note](((em1)))",
  );
  assert.equal(
    itemRefText({ uid: "em2", type: "card", kind: "note", string: "{{[[embed]]: ((missing))}}", target: { kind: "self", uid: "em2" } }, { alias: true }),
    "[Embed](((em2)))",
  );

  // Image alt with brackets/parens is also sanitized.
  const imgAlt = itemRefText(
    { uid: "im1", type: "card", kind: "image", string: "![Chart (2026)](https://example.com/a.png)", target: { kind: "self", uid: "im1" } },
    { alias: true },
  );
  assert.equal(imgAlt, "[Chart 2026](((im1)))");

  // Truncation happens after stripping syntax so bold markers crossing char 60 cannot survive.
  const longBold = itemRefText(
    { uid: "cLong", type: "card", kind: "note", string: `${"word ".repeat(11)}**trailing bold phrase**`, target: { kind: "self", uid: "cLong" } },
    { alias: true },
  );
  const longLabel = extractLabel(longBold);
  assert.ok(longLabel.length <= 60, `expected <= 60 chars, got ${longLabel.length}`);
});

test("FD-4: suspend, dispose, window blur, outside pointerup/pointercancel, buttons===0 move, and Escape from edited header cancel Option-drag cleanly", async () => {
  const setupBoard = async () => {
    const f = mountWith({
      cards: [{ uid: "cardAA001", string: "Alpha card", plexus: { x: 0, y: 0, w: 200, h: 100 } }],
      session: {
        dropToOutline: (...args) => {
          f.mutations.push(["dropToOutline", ...args]);
          return Promise.resolve({ created: ["new000001"], count: 1, parentUid: "pg1", order: 0 });
        },
      },
    });
    f.stub.flushFrames();
    await tick();
    f.view.root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400 });
    const article = f.stub.document.createElement("div");
    article.className = "roam-article";
    f.stub.document.body.append(article);
    const outBlk = makeOutlineBlock(f.stub.document, article, {
      uid: "outBlk001",
      rect: { left: 40, top: 460, right: 600, bottom: 490, width: 560, height: 30 },
      inputLeft: 64,
    });
    f.stub.document.elementFromPoint = (x, y) => (y >= 460 && x >= 0 ? outBlk.input : f.view.root);
    const alpha = f.view.root.querySelector('.pxd-item[data-uid="cardAA001"]');
    const startDrag = (targetEl = alpha) => {
      targetEl.dispatchEvent({
        type: "pointerdown", target: targetEl, clientX: 50, clientY: 12,
        button: 0, buttons: 1, altKey: true, shiftKey: false, pointerId: 1, pointerType: "mouse",
        preventDefault() {}, stopPropagation() {},
      });
      f.stub.document.dispatchEvent({
        type: "pointermove", target: outBlk.input, clientX: 80, clientY: 482,
        button: 0, buttons: 1, altKey: true, shiftKey: false, pointerId: 1, pointerType: "mouse",
      });
      f.stub.flushFrames();
      assert.equal(f.stub.document.body.querySelector(".pxd-outline-badge")?.textContent, BADGE_REF);
    };
    const keyCounts = () => ({
      down: f.stub.window.listeners.get("keydown")?.size || 0,
      up: f.stub.window.listeners.get("keyup")?.size || 0,
    });
    const assertClean = (baseKeys, label) => {
      assert.equal(Boolean(f.stub.document.body.querySelector(".pxd-outline-badge")), false, `${label}: badge removed`);
      assert.equal(Boolean(f.stub.document.body.querySelector(".pxd-outline-line")), false, `${label}: line removed`);
      assert.deepEqual(keyCounts(), baseKeys, `${label}: shift key listeners removed`);
      // A subsequent click/release over the outline must never write.
      f.stub.document.dispatchEvent({
        type: "pointerup", target: outBlk.input, clientX: 80, clientY: 482,
        button: 0, buttons: 0, altKey: false, shiftKey: false, pointerId: 1, pointerType: "mouse",
      });
      assert.equal(f.mutations.filter((m) => m[0] === "dropToOutline").length, 0, `${label}: no unintended drop`);
    };
    return { f, outBlk, alpha, startDrag, keyCounts, assertClean };
  };

  // 1. suspend() mid-drag cancels and cleans up badge, line, and Shift key listeners.
  {
    const { f, startDrag, keyCounts, assertClean } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      startDrag();
      assert.ok(keyCounts().down > baseKeys.down, "shift keydown bound while dragging");
      f.view.suspend();
      assertClean(baseKeys, "suspend");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }

  // 2. window blur mid-drag cancels and prevents drop on next click.
  {
    const { f, startDrag, keyCounts, assertClean } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      startDrag();
      f.stub.dispatch(f.stub.window, "blur");
      assertClean(baseKeys, "window blur");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }

  // 3. pointerup outside the window (target === window) and pointercancel on window both cancel.
  {
    const { f, startDrag, keyCounts, assertClean } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      startDrag();
      f.stub.window.dispatchEvent({
        type: "pointerup", target: f.stub.window, clientX: -10, clientY: -10,
        button: 0, buttons: 0, altKey: true, shiftKey: false, pointerId: 1, pointerType: "mouse",
      });
      assertClean(baseKeys, "outside pointerup");

      startDrag();
      f.stub.window.dispatchEvent({
        type: "pointercancel", target: f.stub.window, clientX: -10, clientY: -10,
        pointerId: 1, pointerType: "mouse",
      });
      assertClean(baseKeys, "outside pointercancel");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }

  // 4. pointermove with buttons === 0 cancels the Option-drag.
  {
    const { f, outBlk, startDrag, keyCounts, assertClean } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      startDrag();
      f.stub.document.dispatchEvent({
        type: "pointermove", target: outBlk.input, clientX: 90, clientY: 482,
        button: 0, buttons: 0, altKey: false, shiftKey: false, pointerId: 1, pointerType: "mouse",
      });
      assertClean(baseKeys, "buttons===0 move");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }

  // 5. Escape cancels even when the drag started from an edited card's header (focus in textarea).
  {
    const { f, alpha, startDrag, keyCounts, assertClean } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      const ta = f.stub.document.createElement("textarea");
      ta.className = "rm-block-input";
      alpha.append(ta);
      f.stub.document.activeElement = ta;
      const bar = alpha.querySelector(".pxd-item__bar") || alpha;
      startDrag(bar);
      f.stub.dispatch(ta, "keydown", { key: "Escape" });
      assertClean(baseKeys, "Escape from edited header");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }

  // 6. board dispose() mid-drag cleans up badge, line, and key listeners.
  {
    const { f, startDrag, keyCounts } = await setupBoard();
    try {
      const baseKeys = keyCounts();
      startDrag();
      f.view.dispose();
      assert.equal(Boolean(f.stub.document.body.querySelector(".pxd-outline-badge")), false, "dispose: badge removed");
      assert.equal(Boolean(f.stub.document.body.querySelector(".pxd-outline-line")), false, "dispose: line removed");
      assert.ok(keyCounts().down <= baseKeys.down, "dispose: no leaked keydown listeners");
      assert.ok(keyCounts().up <= baseKeys.up, "dispose: no leaked keyup listeners");
    } finally {
      f.restore();
    }
  }
});
