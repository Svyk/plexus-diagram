import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { LOCKED_TOAST, canMutateItem, isBoardLocked, isItemLocked, isOwnLocked, writeLockedProps } from "../src/model/lock.js";
import { readPlexus } from "../src/model/schema.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createInteractions } from "../src/view/interactions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

const settle = () => new Promise((r) => setTimeout(r, 20));

test("HEP-5 model: isBoardLocked, isItemLocked, canMutateItem and writeLockedProps", () => {
  assert.equal(LOCKED_TOAST, "Locked. Unlock to move it.");

  const openBoard = { uid: "b1", locked: false, plexus: { v: 2 } };
  const lockedBoard = { uid: "b2", locked: true, plexus: { v: 2, locked: true } };
  const rawLockedBoard = { props: { plexus: { v: 2, locked: true } } };

  assert.equal(isBoardLocked(openBoard), false);
  assert.equal(isBoardLocked(lockedBoard), true);
  assert.equal(isBoardLocked(rawLockedBoard), true);

  const openCard = { uid: "c1", type: "card", locked: false };
  const lockedCard = { uid: "c2", type: "card", locked: true };

  assert.equal(isOwnLocked(openCard), false);
  assert.equal(isOwnLocked(lockedCard), true);
  assert.equal(isItemLocked(openCard, openBoard), false);
  assert.equal(isItemLocked(lockedCard, openBoard), true);
  assert.equal(isItemLocked(openCard, lockedBoard), true);
  assert.equal(canMutateItem(openCard, openBoard), true);
  assert.equal(canMutateItem(lockedCard, openBoard), false);
  assert.equal(canMutateItem(openCard, lockedBoard), false);

  // Merge-writes plexus.locked without disturbing unrelated props or plexus fields.
  const baseProps = { other: "keep", plexus: { x: 10, y: 20, w: 200, h: 120 } };
  const lockedProps = writeLockedProps(baseProps, true);
  assert.deepEqual(lockedProps, { other: "keep", plexus: { x: 10, y: 20, w: 200, h: 120, locked: true } });
  const unlockedProps = writeLockedProps(lockedProps, false);
  assert.deepEqual(unlockedProps, { other: "keep", plexus: { x: 10, y: 20, w: 200, h: 120 } });
});

test("HEP-5 session: locking/unlocking board and items writes props only and is one undo step", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "bL1",
    string: "{{[[diagram]]}} My Board",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cL1", string: "Card One", props: { plexus: { x: 10, y: 20, w: 200, h: 120 } } },
      { uid: "sL1", string: "Section One", props: { plexus: { type: "section", x: 0, y: 0, w: 400, h: 300 } } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bL1", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });

  const readBlock = (uid) => fake.api.data.pull("[:block/uid :block/string :block/props]", [":block/uid", uid]);
  assert.equal(isBoardLocked(session.board), false);
  await session.setBoardLocked(true);
  await settle();
  assert.equal(isBoardLocked(session.board), true);
  // Block string must never be modified.
  assert.equal(readBlock("bL1")[":block/string"], "{{[[diagram]]}} My Board");
  assert.equal(readPlexus(readBlock("bL1")[":block/props"]).locked, true);

  // One undo step reverts board lock (1 native Roam undo call in 1 group).
  fake.clearLog();
  await session.undo();
  await settle();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 1);

  await session.setBoardLocked(false);
  await settle();
  assert.equal(isBoardLocked(session.board), false);
  assert.equal(readPlexus(readBlock("bL1")[":block/props"])?.locked, undefined);

  // Lock card + section in one step, never modifying their strings.
  await session.setItemsLocked(["cL1", "sL1"], true);
  await settle();
  assert.equal(session.board.items.get("cL1").locked, true);
  assert.equal(session.board.items.get("sL1").locked, true);
  assert.equal(readBlock("cL1")[":block/string"], "Card One");
  assert.equal(readBlock("sL1")[":block/string"], "Section One");

  // One session.undo() walks both item lock writes as a single undo group.
  fake.clearLog();
  await session.undo();
  await settle();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 2);

  await session.setItemsLocked(["cL1", "sL1"], false);
  await settle();
  assert.equal(Boolean(session.board.items.get("cL1").locked), false);
  assert.equal(Boolean(session.board.items.get("sL1").locked), false);
});

test("HEP-5 menus: board More menu and card/section context menus offer Lock and Unlock", () => {
  const bmOpen = flattenMenu(buildMenu("board-menu", { boardLocked: false }));
  assert.ok(bmOpen.some((m) => m.id === "lock-board" && m.label === "Lock board"));
  const bmLocked = flattenMenu(buildMenu("board-menu", { boardLocked: true }));
  assert.ok(bmLocked.some((m) => m.id === "unlock-board" && m.label === "Unlock board"));

  const cardOpen = flattenMenu(buildMenu("card", { itemLocked: false }));
  assert.ok(cardOpen.some((m) => m.id === "lock-item" && m.label === "Lock"));
  const cardLocked = flattenMenu(buildMenu("card", { itemLocked: true }));
  assert.ok(cardLocked.some((m) => m.id === "unlock-item" && m.label === "Unlock"));

  const secOpen = flattenMenu(buildMenu("section", { itemLocked: false }));
  assert.ok(secOpen.some((m) => m.id === "lock-item" && m.label === "Lock"));
  const secLocked = flattenMenu(buildMenu("section", { itemLocked: true }));
  assert.ok(secLocked.some((m) => m.id === "unlock-item" && m.label === "Unlock"));
});

test("HEP-5 interactions: locked board/card blocks drag, resize, delete, nudge with toast, while pan/zoom/select/edit/undo work", () => {
  const board = {
    uid: "b1",
    locked: false,
    items: new Map([
      ["c1", { uid: "c1", type: "card", kind: "note", string: "Hello", x: 100, y: 100, w: 200, h: 120, locked: true, parentUid: "b1", members: [] }],
      ["c2", { uid: "c2", type: "card", kind: "note", string: "Open", x: 400, y: 100, w: 200, h: 120, locked: false, parentUid: "b1", members: [] }],
    ]),
    edges: new Map(),
    roots: ["c1", "c2"],
    order: ["c1", "c2"],
  };
  const rects = new Map([
    ["c1", { x: 100, y: 100, w: 200, h: 120 }],
    ["c2", { x: 400, y: 100, w: 200, h: 120 }],
  ]);
  let vp = { x: 0, y: 0, zoom: 1 };
  const calls = [];
  const toasts = [];
  const ctl = createInteractions({
    actions: {
      board: () => board,
      rects: () => rects,
      viewport: () => vp,
      size: () => ({ w: 800, h: 600 }),
      setViewport: (next) => { vp = next; calls.push(["setViewport", next]); },
      commitMove: (...a) => calls.push(["commitMove", ...a]),
      previewMove: (...a) => calls.push(["previewMove", ...a]),
      commitRects: (...a) => calls.push(["commitRects", ...a]),
      deleteItems: (...a) => calls.push(["deleteItems", ...a]),
      enterEdit: (...a) => calls.push(["enterEdit", ...a]),
      undo: () => calls.push(["undo"]),
      toast: (t) => toasts.push(t?.message || ""),
    },
  });

  // Selecting a locked card works cleanly with no toast.
  ctl.handle({ type: "pointerdown", button: 0, screen: { x: 150, y: 150 }, world: { x: 150, y: 150 }, target: { kind: "item", uid: "c1", part: "body" } });
  ctl.handle({ type: "pointerup", button: 0, screen: { x: 150, y: 150 }, world: { x: 150, y: 150 }, target: { kind: "item", uid: "c1", part: "body" } });
  assert.deepEqual(ctl.getSelection().items, ["c1"]);
  assert.equal(toasts.length, 0);

  // Dragging a locked card does nothing, writes nothing, shows LOCKED_TOAST.
  ctl.handle({ type: "pointerdown", button: 0, screen: { x: 150, y: 150 }, world: { x: 150, y: 150 }, target: { kind: "item", uid: "c1", part: "body" } });
  ctl.handle({ type: "pointermove", screen: { x: 210, y: 190 }, world: { x: 210, y: 190 } });
  ctl.handle({ type: "pointerup", button: 0, screen: { x: 210, y: 190 }, world: { x: 210, y: 190 } });
  assert.equal(calls.filter((c) => c[0] === "commitMove" || c[0] === "previewMove").length, 0);
  assert.equal(toasts.at(-1), LOCKED_TOAST);

  // Resizing a locked card does nothing and shows LOCKED_TOAST.
  toasts.length = 0;
  ctl.handle({ type: "pointerdown", button: 0, screen: { x: 300, y: 220 }, world: { x: 300, y: 220 }, target: { kind: "grip", uid: "c1", part: "corner" } });
  ctl.handle({ type: "pointermove", screen: { x: 350, y: 260 }, world: { x: 350, y: 260 } });
  ctl.handle({ type: "pointerup", button: 0, screen: { x: 350, y: 260 }, world: { x: 350, y: 260 } });
  assert.equal(calls.filter((c) => c[0] === "commitRects").length, 0);
  assert.equal(toasts.at(-1), LOCKED_TOAST);

  // Delete/Backspace on a locked card does nothing and shows LOCKED_TOAST.
  toasts.length = 0;
  ctl.deleteSelection(false);
  assert.equal(calls.filter((c) => c[0] === "deleteItems").length, 0);
  assert.equal(toasts.at(-1), LOCKED_TOAST);

  // Arrow nudge on a locked card does nothing and shows LOCKED_TOAST.
  toasts.length = 0;
  ctl.handle({ type: "keydown", key: "ArrowRight" });
  assert.equal(calls.filter((c) => c[0] === "commitMove").length, 0);
  assert.equal(toasts.at(-1), LOCKED_TOAST);

  // Double-click text edit on a locked card still works!
  ctl.handle({ type: "dblclick", world: { x: 150, y: 150 }, target: { kind: "item", uid: "c1", part: "body" } });
  assert.ok(calls.some((c) => c[0] === "enterEdit" && c[1] === "c1"));

  // Lock the whole board: pan, zoom, and Cmd+Z still work while dragging open card c2 is blocked!
  board.locked = true;
  toasts.length = 0;
  ctl.select(["c2"]);
  ctl.handle({ type: "pointerdown", button: 0, screen: { x: 450, y: 150 }, world: { x: 450, y: 150 }, target: { kind: "item", uid: "c2", part: "body" } });
  ctl.handle({ type: "pointermove", screen: { x: 520, y: 180 }, world: { x: 520, y: 180 } });
  ctl.handle({ type: "pointerup", button: 0, screen: { x: 520, y: 180 }, world: { x: 520, y: 180 } });
  assert.equal(calls.filter((c) => c[0] === "commitMove").length, 0);
  assert.equal(toasts.at(-1), LOCKED_TOAST);

  // Pan on empty space still works on a locked board.
  ctl.handle({ type: "pointerdown", button: 0, screen: { x: 10, y: 10 }, world: { x: 10, y: 10 }, target: { kind: "canvas" } });
  ctl.handle({ type: "pointermove", screen: { x: 60, y: 40 }, world: { x: 60, y: 40 } });
  ctl.handle({ type: "pointerup", button: 0, screen: { x: 60, y: 40 }, world: { x: 60, y: 40 } });
  assert.ok(calls.some((c) => c[0] === "setViewport"));

  // Cmd+Z undo still works on a locked board.
  ctl.handle({ type: "keydown", key: "z", meta: true });
  assert.ok(calls.some((c) => c[0] === "undo"));
});

test("HEP-5 CSS: lock.css is properly scoped under .pxd-root and has balanced braces", () => {
  const css = readFileSync(new URL("../src/css/lock.css", import.meta.url), "utf8");
  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  assert.equal(opens, closes);
  assert.ok(opens > 0);
  assert.match(css, /\.pxd-root\s+\.pxd-toolbar__lock-badge/);
  assert.match(css, /\.pxd-root\s+\.pxd-lock-mark/);
});
