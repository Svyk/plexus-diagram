// Unit D: Option-drag cards/sections from a board into a Roam outline, and Copy as references.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import * as exportMod from "../src/model/export.js";
import {
  ALIAS_LABEL_MAX,
  CHILD_INDENT_PX,
  decideOutlinePlacement,
  formatRefOutline,
  itemRefText,
  planOutlineDrop,
} from "../src/model/outline-drop.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createInteractions } from "../src/view/interactions.js";
import { buildMenu } from "../src/view/menu-model.js";
import { BADGE_ALIAS, BADGE_NONE, BADGE_REF, createOutlineDropCtl, resolveOutlineTarget } from "../src/view/outline-drop.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { blk, mount as mountWith, tick } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y, extra = {}, children = []) => ({
  uid, string, props: { plexus: { x, y, w: 200, h: 100, ...extra } }, children,
});

const section = (uid, string, x, y, w, h, children = []) => ({
  uid, string, props: { plexus: { type: "section", x, y, w, h } }, children,
});

function setupSession(children, { trackUndo = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  if (trackUndo) fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "boardD001", props: { plexus: { v: 2 } }, children });
  const session = acquireSession("boardD001", { host, settings: null, linkDelay: 0, raf: (fn) => fn() });
  fake.clearLog();
  return { fake, host, session };
}

test("menu-model offers Copy as references next to Copy as outline in both menus", () => {
  const canvasMenu = buildMenu("canvas", {});
  const exportSub = canvasMenu.find((m) => m.id === "export")?.children || [];
  const expIdx = exportSub.findIndex((m) => m.id === "copy-outline");
  assert.ok(expIdx >= 0, "copy-outline exists in Export menu");
  assert.equal(exportSub[expIdx + 1]?.id, "copy-refs");
  assert.equal(exportSub[expIdx + 1]?.label, "Copy as references");

  const boardMenu = buildMenu("board-menu", { hasSelection: false });
  const canIdx = boardMenu.findIndex((m) => m.id === "copy-outline");
  assert.ok(canIdx >= 0, "copy-outline exists in board menu");
  assert.equal(boardMenu[canIdx + 1]?.id, "copy-refs");
  assert.equal(boardMenu[canIdx + 1]?.label, "Copy as references");
});

test("outline-drop model: itemRefText handles block, block-ref, page, image, pdf, untitled section, ink/chute, and missing uid", () => {
  assert.equal(itemRefText({ uid: "b1", type: "card", kind: "note", string: "Hello world", target: { kind: "self", uid: "b1" } }), "((b1))");
  assert.equal(itemRefText({ uid: "b1", type: "card", kind: "note", string: "**Hello** [[world]]\nsecond line", target: { kind: "self", uid: "b1" } }, { alias: true }), "[Hello world](((b1)))");
  assert.equal(itemRefText({ uid: "r1", type: "card", kind: "block", string: "((orig99))", target: { kind: "block", uid: "orig99" } }), "((orig99))");
  assert.equal(
    itemRefText({ uid: "r1", type: "card", kind: "block", string: "((orig99))", target: { kind: "block", uid: "orig99" } }, { alias: true, resolve: (u) => (u === "orig99" ? "Original ^^highlight^^ text" : null) }),
    "[Original highlight text](((orig99)))",
  );
  assert.equal(itemRefText({ uid: "p1", type: "card", kind: "page", string: "[[Topic]]", target: { kind: "page", title: "Topic" } }), "[[Topic]]");
  assert.equal(itemRefText({ uid: "p1", type: "card", kind: "page", string: "[[Topic]]", target: { kind: "page", title: "Topic" } }, { alias: true }), "[Topic]([[Topic]])");
  assert.equal(itemRefText({ uid: "i1", type: "card", kind: "image", string: "![Chart](https://x/a.png)", target: { kind: "self", uid: "i1" } }), "((i1))");
  assert.equal(itemRefText({ uid: "i1", type: "card", kind: "image", string: "![Chart](https://x/a.png)", target: { kind: "self", uid: "i1" } }, { alias: true }), "[Chart](((i1)))");
  assert.equal(itemRefText({ uid: "s1", type: "section", string: "Phase 1" }), "((s1))");
  assert.equal(itemRefText({ uid: "s2", type: "section", string: "" }), "Section");
  assert.equal(itemRefText({ uid: "ink1", type: "text", ink: { strokes: [] }, string: "" }), "");
  assert.equal(itemRefText({ uid: "ch1", type: "text", chute: { to: "s1" }, string: "((s1))" }), "");
  assert.equal(itemRefText({ uid: "", type: "card", kind: "note", string: "orphan" }), "");
  assert.equal(ALIAS_LABEL_MAX, 60);
  assert.ok(CHILD_INDENT_PX > 0);
});

test("decideOutlinePlacement chooses before / after / child from vertical half and horizontal indent", () => {
  const rowRect = { left: 100, top: 200, right: 700, bottom: 230, width: 600, height: 30 };
  const before = decideOutlinePlacement({ clientX: 250, clientY: 205, rowRect, textLeft: 124 });
  assert.equal(before.position, "before");
  assert.equal(before.line.top, 200);
  assert.equal(before.line.left, 124);

  const after = decideOutlinePlacement({ clientX: 140, clientY: 222, rowRect, textLeft: 124 });
  assert.equal(after.position, "after");
  assert.equal(after.line.top, 230);
  assert.equal(after.line.left, 124);

  const child = decideOutlinePlacement({ clientX: 220, clientY: 222, rowRect, textLeft: 124 });
  assert.equal(child.position, "child");
  assert.equal(child.line.top, 230);
  assert.equal(child.line.left, 148);

  const openParent = decideOutlinePlacement({ clientX: 130, clientY: 222, rowRect, textLeft: 124, hasOpenChildren: true });
  assert.equal(openParent.position, "child");

  const forbidden = decideOutlinePlacement({ clientX: 220, clientY: 222, rowRect, textLeft: 124, forbidChild: true });
  assert.equal(forbidden.position, "after");

  assert.equal(formatRefOutline([{ string: "((a))", children: [{ string: "((b))", children: [] }] }]), "- ((a))\n  - ((b))\n");
});

test("boardToRefOutline exports cards, page cards, and nested sections in reading order as Roam bullets", () => {
  assert.equal(typeof exportMod.boardToRefOutline, "function", "boardToRefOutline exported from export.js");
  const pulled = {
    ":block/uid": "boardD001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "cB", ":block/string": "Second card", ":block/order": 0, ":block/props": { plexus: { x: 300, y: 0, w: 200, h: 100 } } },
      { ":block/uid": "cA", ":block/string": "First card", ":block/order": 1, ":block/props": { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
      { ":block/uid": "p1", ":block/string": "[[Project Plan]]", ":block/order": 2, ":block/props": { plexus: { x: 0, y: 150, w: 200, h: 100 } } },
      {
        ":block/uid": "s1", ":block/string": "Research", ":block/order": 3,
        ":block/props": { plexus: { type: "section", x: 0, y: 300, w: 500, h: 400 } },
        ":block/children": [
          { ":block/uid": "sc2", ":block/string": "Right child", ":block/order": 0, ":block/props": { plexus: { x: 240, y: 20, w: 200, h: 100 } } },
          { ":block/uid": "sc1", ":block/string": "Left child", ":block/order": 1, ":block/props": { plexus: { x: 20, y: 20, w: 200, h: 100 } } },
          {
            ":block/uid": "s2", ":block/string": "Subgroup", ":block/order": 2,
            ":block/props": { plexus: { type: "section", x: 20, y: 160, w: 400, h: 200 } },
            ":block/children": [
              { ":block/uid": "sc3", ":block/string": "Nested card", ":block/order": 0, ":block/props": { plexus: { x: 10, y: 10, w: 180, h: 80 } } },
            ],
          },
        ],
      },
    ],
  };
  const board = buildBoard(pulled);
  const rects = worldRects(board);
  const text = exportMod.boardToRefOutline(board, rects);
  assert.equal(text, [
    "- ((cA))",
    "- ((cB))",
    "- [[Project Plan]]",
    "- ((s1))",
    "  - ((sc1))",
    "  - ((sc2))",
    "  - ((s2))",
    "    - ((sc3))",
    "",
  ].join("\n"));
});

test("session.dropToOutline writes block ref, page ref, picture/PDF ref, alias mode, reading order, and nested sections in one undo step", async () => {
  const { fake, session } = setupSession([
    card("card2", "**Bold** second note with [[link]] and extra words that exceed sixty characters when written out in full", 300, 0),
    card("card1", "First note\nSecond line", 0, 0),
    card("page1", "[[Design Doc]]", 0, 150),
    card("img1", "![Diagram photo](https://example.com/a.png)", 300, 150),
    card("pdf1", "{{[[pdf]]: https://example.com/paper.pdf}}", 600, 150),
    section("sec1", "Findings", 0, 320, 500, 360, [
      card("m2", "Finding B", 250, 20),
      card("m1", "Finding A", 20, 20),
      section("sec2", "Details", 20, 140, 320, 180, [
        card("m3", "Deep detail", 10, 10),
      ]),
    ]),
  ], { trackUndo: true });
  fake.seedPage({
    title: "Outline Target",
    uid: "pgout0001",
    children: [
      { uid: "outA00001", string: "Existing A" },
      { uid: "outB00002", string: "Existing B" },
    ],
  });
  fake.clearLog();
  assert.equal(typeof session.dropToOutline, "function", "session.dropToOutline exists");

  // Drop multi-selection after outA00001: reading order puts card1 before card2, then page1, img1, pdf1.
  const res1 = await session.dropToOutline(
    ["pdf1", "card2", "page1", "img1", "card1"],
    { blockUid: "outA00001", position: "after" },
    { alias: false },
  );
  assert.equal(res1.count, 5);
  const pageKids1 = fake.children("pgout0001").map((u) => fake.block(u).string);
  assert.deepEqual(pageKids1, [
    "Existing A",
    "((card1))",
    "((card2))",
    "[[Design Doc]]",
    "((img1))",
    "((pdf1))",
    "Existing B",
  ]);
  // One undo removes all 5 blocks.
  await session.undo();
  assert.deepEqual(fake.children("pgout0001").map((u) => fake.block(u).string), ["Existing A", "Existing B"]);

  // Drop section as child of outA00001 in alias mode.
  const res2 = await session.dropToOutline(
    ["sec1"],
    { blockUid: "outA00001", position: "child" },
    { alias: true },
  );
  assert.equal(res2.count, 5);
  const kidsOfA = fake.children("outA00001");
  assert.equal(kidsOfA.length, 1);
  assert.equal(fake.block(kidsOfA[0]).string, "[Findings](((sec1)))");
  const secKids = fake.children(kidsOfA[0]);
  assert.deepEqual(secKids.map((u) => fake.block(u).string), [
    "[Finding A](((m1)))",
    "[Finding B](((m2)))",
    "[Details](((sec2)))",
  ]);
  const deepKids = fake.children(secKids[2]);
  assert.deepEqual(deepKids.map((u) => fake.block(u).string), ["[Deep detail](((m3)))"]);
  // One undo removes the whole nested section drop.
  await session.undo();
  assert.deepEqual(fake.children("outA00001"), []);

  // Alias mode for block card (stripped, <= 60 chars) + page card.
  const res3 = await session.dropToOutline(
    ["card1", "card2", "page1"],
    { blockUid: "outB00002", position: "before" },
    { alias: true },
  );
  assert.equal(res3.count, 3);
  const aliasLines = fake.children("pgout0001").map((u) => fake.block(u).string);
  assert.equal(aliasLines[0], "Existing A");
  assert.equal(aliasLines[1], "[First note](((card1)))");
  assert.match(aliasLines[2], /^\[Bold second note with link .+\]\(\(\(card2\)\)\)$/);
  const aliasLabel = aliasLines[2].slice(1, aliasLines[2].indexOf("]((("));
  assert.ok(aliasLabel.length <= 60, `alias label max 60 chars, got ${aliasLabel.length}`);
  assert.equal(aliasLines[3], "[Design Doc]([[Design Doc]])");
  assert.equal(aliasLines[4], "Existing B");
  await session.undo();
  assert.deepEqual(fake.children("pgout0001").map((u) => fake.block(u).string), ["Existing A", "Existing B"]);
});

test("interactions: alt-drag does not move the card and dragging outside routes to outline drop instead of duplicateItems", () => {
  const board = buildBoard({
    ":block/uid": "b1",
    ":block/string": "{{[[diagram]]:T}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "cardAAAA1", ":block/string": "Alpha", ":block/order": 0, ":block/props": { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    ],
  });
  const rects = worldRects(board);
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  let outside = false;
  const ctl = createInteractions({
    actions: {
      board: () => board,
      rects: () => rects,
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      previewMove: rec("previewMove"),
      commitMove: rec("commitMove"),
      showGhosts: rec("showGhosts"),
      showGuides: rec("showGuides"),
      duplicateItems: rec("duplicateItems"),
      outlineDragMove: (p) => { calls.push(["outlineDragMove", p]); return outside ? { outside: true } : null; },
      outlineDragDrop: rec("outlineDragDrop"),
      outlineDragCancel: rec("outlineDragCancel"),
    },
    settings: { get: () => undefined },
  });
  const ev = (type, pt, extra = {}) => ({
    type, screen: pt, world: pt, client: pt, target: { kind: "item", uid: "cardAAAA1", part: "body" },
    button: 0, buttons: 1, shift: false, alt: true, meta: false, ctrl: false, ...extra,
  });

  // Start alt-drag, move outside board, release -> outlineDragDrop, no previewMove, no commitMove, no duplicateItems.
  ctl.handle(ev("pointerdown", { x: 20, y: 20 }));
  outside = true;
  ctl.handle(ev("pointermove", { x: 500, y: 600 }, { shift: true }));
  assert.equal(calls.filter((c) => c[0] === "previewMove").length, 0, "alt-drag never previews move on original");
  assert.equal(calls.filter((c) => c[0] === "outlineDragMove").length, 1);
  assert.equal(calls.filter((c) => c[0] === "showGhosts").at(-1)?.[1], null, "board ghosts cleared outside board");
  ctl.handle(ev("pointerup", { x: 500, y: 600 }, { shift: true }));
  assert.equal(calls.filter((c) => c[0] === "commitMove").length, 0);
  assert.equal(calls.filter((c) => c[0] === "duplicateItems").length, 0);
  const drops = calls.filter((c) => c[0] === "outlineDragDrop");
  assert.equal(drops.length, 1);
  assert.deepEqual(drops[0][1].uids, ["cardAAAA1"]);
  assert.equal(drops[0][1].shift, true);

  // Escape while dragging outside cancels and calls outlineDragCancel.
  calls.length = 0;
  ctl.handle(ev("pointerdown", { x: 20, y: 20 }));
  ctl.handle(ev("pointermove", { x: 500, y: 600 }));
  ctl.escape();
  assert.equal(calls.filter((c) => c[0] === "outlineDragCancel").length, 1);
  assert.equal(calls.filter((c) => c[0] === "outlineDragDrop").length, 0);
  assert.equal(calls.filter((c) => c[0] === "duplicateItems").length, 0);
});

test("session.dropToOutline over 45 blocks undoes and redoes in one step via custom undo", async () => {
  const many = Array.from({ length: 48 }, (_, i) => card(`c${String(i).padStart(7, "0")}`, `Card ${i}`, (i % 6) * 220, Math.floor(i / 6) * 120));
  const { fake, session } = setupSession(many, { trackUndo: true });
  fake.seedPage({ title: "Big Outline", uid: "pgbig0001", children: [{ uid: "anchor001", string: "Anchor" }] });
  const res = await session.dropToOutline(many.map((c) => c.uid), { blockUid: "anchor001", position: "child" });
  assert.equal(res.count, 48);
  assert.equal(fake.children("anchor001").length, 48);
  await session.undo();
  assert.equal(fake.children("anchor001").length, 0, "one undo removes all 48 created blocks");
  await session.redo();
  assert.equal(fake.children("anchor001").length, 48, "one redo restores all 48 blocks");
});

function makeRoamOutlineBlock(doc, hostEl, { uid, id, rect, inputLeft }) {
  const container = doc.createElement("div");
  container.className = "roam-block-container block-bullet-view";
  if (uid && !id) container.setAttribute("data-block-uid", uid);
  const main = doc.createElement("div");
  main.className = "rm-block-main rm-block__self";
  main.getBoundingClientRect = () => rect;
  const input = doc.createElement("div");
  input.className = "rm-block__input roam-block";
  if (id) input.id = id;
  input.getBoundingClientRect = () => ({ left: inputLeft, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.right - inputLeft, height: rect.height });
  main.append(input);
  container.append(main);
  hostEl.append(container);
  return { container, main, input };
}

test("outline-drop view: hit-tests .roam-article and #right-sidebar, rejects .pxd-root, shows badge/line per rAF, drops or cancels", () => {
  const stub = createDomStub();
  const { document: doc, window: win } = stub;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400 });
  doc.body.append(root);

  const article = doc.createElement("div");
  article.className = "roam-article";
  doc.body.append(article);
  const mainBlk = makeRoamOutlineBlock(doc, article, {
    id: "block-input-win1-body-outline-pg1234567-blkMain01",
    rect: { left: 40, top: 450, right: 560, bottom: 480, width: 520, height: 30 },
    inputLeft: 64,
  });

  const sidebar = doc.createElement("div");
  sidebar.id = "right-sidebar";
  doc.body.append(sidebar);
  const sideBlk = makeRoamOutlineBlock(doc, sidebar, {
    uid: "blkSide02",
    rect: { left: 640, top: 100, right: 940, bottom: 130, width: 300, height: 30 },
    inputLeft: 664,
  });

  // A fake Roam block inside the board's own card editor must never be a target.
  const cardEditorBlk = makeRoamOutlineBlock(doc, root, {
    uid: "insideEd1",
    rect: { left: 20, top: 20, right: 200, bottom: 50, width: 180, height: 30 },
    inputLeft: 44,
  });

  const chrome = doc.createElement("div");
  chrome.className = "rm-topbar";
  doc.body.append(chrome);

  let hitEl = null;
  doc.elementFromPoint = () => hitEl;

  // Rejects block inside board editor.
  hitEl = cardEditorBlk.input;
  assert.equal(resolveOutlineTarget({ doc, root, boardUid: "boardD001", client: { x: 80, y: 35 } }), null);

  // Resolves main article block and right sidebar block.
  hitEl = mainBlk.input;
  const t1 = resolveOutlineTarget({ doc, root, boardUid: "boardD001", client: { x: 80, y: 472 } });
  assert.equal(t1?.blockUid, "blkMain01");
  assert.equal(t1?.position, "after");

  hitEl = sideBlk.input;
  const t2 = resolveOutlineTarget({ doc, root, boardUid: "boardD001", client: { x: 760, y: 122 } });
  assert.equal(t2?.blockUid, "blkSide02");
  assert.equal(t2?.position, "child");

  // Controller lifecycle: badge, drop line, Shift update, non-outline no-op, drop, cancel.
  const dropped = [];
  const ctl = createOutlineDropCtl({ doc, win, root, boardUid: "boardD001", onDrop: (u, target, opts) => dropped.push({ u, target, opts }) });

  // Inside board returns null and creates no UI.
  hitEl = root;
  assert.equal(ctl.move({ uids: ["c1"], client: { x: 100, y: 100 }, shift: false }), null);
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-badge")), false);

  // Outside board over main outline block: rAF paints badge + drop line.
  hitEl = mainBlk.input;
  assert.deepEqual(ctl.move({ uids: ["c1"], client: { x: 80, y: 472 }, shift: false }), { outside: true });
  stub.flushFrames();
  const badge = doc.body.querySelector(".pxd-outline-badge");
  const line = doc.body.querySelector(".pxd-outline-line");
  assert.equal(Boolean(badge), true);
  assert.equal(badge.textContent, BADGE_REF);
  assert.equal(line.style.display, "");

  // Holding Shift updates badge to alias.
  ctl.move({ uids: ["c1"], client: { x: 80, y: 472 }, shift: true });
  stub.flushFrames();
  assert.equal(badge.textContent, BADGE_ALIAS);

  // Over non-outline (topbar): badge says "Drop on a Roam outline", line hidden, drop does nothing.
  hitEl = chrome;
  ctl.move({ uids: ["c1"], client: { x: 80, y: 420 }, shift: false });
  stub.flushFrames();
  assert.equal(badge.textContent, BADGE_NONE);
  assert.equal(line.style.display, "none");
  assert.equal(ctl.drop({ uids: ["c1"], client: { x: 80, y: 420 }, shift: false }), null);
  assert.equal(dropped.length, 0);
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-badge")), false, "badge removed on drop");

  // Drop over right sidebar block with Shift -> invokes onDrop with alias: true.
  hitEl = sideBlk.input;
  ctl.move({ uids: ["c1", "c2"], client: { x: 760, y: 122 }, shift: true });
  stub.flushFrames();
  const res = ctl.drop({ uids: ["c1", "c2"], client: { x: 760, y: 122 }, shift: true });
  assert.equal(res?.blockUid, "blkSide02");
  assert.equal(res?.position, "child");
  assert.equal(dropped.length, 1);
  assert.deepEqual(dropped[0].u, ["c1", "c2"]);
  assert.equal(dropped[0].opts.alias, true);
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-badge")), false);

  // Cancel removes UI and never drops.
  hitEl = mainBlk.input;
  ctl.move({ uids: ["c1"], client: { x: 80, y: 472 }, shift: false });
  stub.flushFrames();
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-badge")), true);
  ctl.cancel();
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-badge")), false);
  assert.equal(Boolean(doc.body.querySelector(".pxd-outline-line")), false);
  assert.equal(dropped.length, 1);
});

test("board-view: copyRefOutline writes - ((uid)) lines and Option-drag out of board calls session.dropToOutline", async () => {
  let copiedText = "";
  const f = mountWith({
    cards: [
      { uid: "cardAA001", string: "Alpha card", plexus: { x: 0, y: 0, w: 200, h: 100 } },
      { uid: "cardBB002", string: "[[Beta Page]]", plexus: { x: 300, y: 0, w: 200, h: 100 } },
    ],
    session: {
      dropToOutline: (...args) => {
        f.mutations.push(["dropToOutline", ...args]);
        return Promise.resolve({ created: ["new000001"], count: 1, parentUid: "pg1", order: 1 });
      },
    },
  });
  try {
    f.stub.flushFrames();
    await tick();
    const prevClip = globalThis.navigator?.clipboard;
    Object.defineProperty(globalThis, "navigator", {
      value: { ...(globalThis.navigator || {}), clipboard: { writeText: async (t) => { copiedText = t; } } },
      configurable: true,
    });
    try {
      const out = await f.view.copyRefOutline();
      assert.equal(out, "- ((cardAA001))\n- [[Beta Page]]\n");
      assert.equal(copiedText, "- ((cardAA001))\n- [[Beta Page]]\n");
    } finally {
      if (prevClip !== undefined) {
        Object.defineProperty(globalThis, "navigator", {
          value: { ...(globalThis.navigator || {}), clipboard: prevClip },
          configurable: true,
        });
      }
    }

    // Add a Roam outline target below the board root.
    f.view.root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400 });
    const article = f.stub.document.createElement("div");
    article.className = "roam-article";
    f.stub.document.body.append(article);
    const outBlk = makeRoamOutlineBlock(f.stub.document, article, {
      uid: "outBlk001",
      rect: { left: 40, top: 460, right: 600, bottom: 490, width: 560, height: 30 },
      inputLeft: 64,
    });
    f.stub.document.elementFromPoint = (x, y) => (y >= 460 ? outBlk.input : f.view.root);

    const alpha = f.view.root.querySelector('.pxd-item[data-uid="cardAA001"]');
    assert.equal(Boolean(alpha), true, "alpha card shell exists");
    alpha.dispatchEvent({ type: "pointerdown", target: alpha, clientX: 50, clientY: 50, button: 0, buttons: 1, altKey: true, shiftKey: false, pointerId: 1, preventDefault() {}, stopPropagation() {} });
    f.stub.document.dispatchEvent({ type: "pointermove", target: outBlk.input, clientX: 80, clientY: 482, button: 0, buttons: 1, altKey: true, shiftKey: false, pointerId: 1 });
    f.stub.flushFrames();
    assert.equal(f.stub.document.body.querySelector(".pxd-outline-badge")?.textContent, BADGE_REF);
    f.stub.document.dispatchEvent({ type: "pointerup", target: outBlk.input, clientX: 80, clientY: 482, button: 0, buttons: 1, altKey: true, shiftKey: false, pointerId: 1 });
    await tick();
    const dropCalls = f.mutations.filter((m) => m[0] === "dropToOutline");
    assert.equal(dropCalls.length, 1);
    assert.deepEqual(dropCalls[0][1], ["cardAA001"]);
    assert.equal(dropCalls[0][2].blockUid, "outBlk001");
    assert.equal(dropCalls[0][2].position, "after");
    assert.equal(dropCalls[0][3].alias, false);
    assert.equal(f.mutations.filter((m) => m[0] === "duplicateItems").length, 0);
    assert.equal(f.mutations.filter((m) => m[0] === "commitMove").length, 0);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("board-view: Option-drag on a section title out of the board drops the section without moving it", async () => {
  const f = mountWith({
    cards: [
      {
        uid: "secAA0001", string: "Topic Group",
        plexus: { ":type": "section", ":x": 0, ":y": 0, ":w": 400, ":h": 260 },
        children: [blk("inAA00001", "Inside card", [], { ":block/props": { ":plexus": { ":x": 20, ":y": 20, ":w": 180, ":h": 80 } } })],
      },
    ],
    session: {
      dropToOutline: (...args) => {
        f.mutations.push(["dropToOutline", ...args]);
        return Promise.resolve({ created: ["sNew1", "cNew1"], count: 2, parentUid: "pg1", order: 0 });
      },
    },
  });
  try {
    f.stub.flushFrames();
    await tick();
    f.view.root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400 });
    const sidebar = f.stub.document.createElement("div");
    sidebar.id = "right-sidebar";
    f.stub.document.body.append(sidebar);
    const sideBlk = makeRoamOutlineBlock(f.stub.document, sidebar, {
      uid: "sideBlk01",
      rect: { left: 840, top: 100, right: 1140, bottom: 130, width: 300, height: 30 },
      inputLeft: 864,
    });
    f.stub.document.elementFromPoint = (x) => (x >= 840 ? sideBlk.input : f.view.root);

    const titleEl = f.view.root.querySelector('.pxd-section[data-uid="secAA0001"] .pxd-section__title');
    assert.equal(Boolean(titleEl), true, "section title element exists");
    let prevented = false;
    titleEl.dispatchEvent({
      type: "pointerdown", target: titleEl, clientX: 60, clientY: 12, button: 0, buttons: 1,
      altKey: true, shiftKey: true, pointerId: 2,
      preventDefault() { prevented = true; }, stopPropagation() {},
    });
    assert.equal(prevented, true, "alt-drag on section title prevents text selection");
    f.stub.document.dispatchEvent({ type: "pointermove", target: sideBlk.input, clientX: 950, clientY: 122, button: 0, buttons: 1, altKey: true, shiftKey: true, pointerId: 2 });
    f.stub.flushFrames();
    assert.equal(f.stub.document.body.querySelector(".pxd-outline-badge")?.textContent, BADGE_ALIAS);
    f.stub.document.dispatchEvent({ type: "pointerup", target: sideBlk.input, clientX: 950, clientY: 122, button: 0, buttons: 1, altKey: true, shiftKey: true, pointerId: 2 });
    await tick();
    const dropCalls = f.mutations.filter((m) => m[0] === "dropToOutline");
    assert.equal(dropCalls.length, 1);
    assert.deepEqual(dropCalls[0][1], ["secAA0001"]);
    assert.equal(dropCalls[0][2].blockUid, "sideBlk01");
    assert.equal(dropCalls[0][2].position, "child");
    assert.equal(dropCalls[0][3].alias, true);
    assert.equal(f.mutations.filter((m) => m[0] === "commitMove").length, 0);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
