// R6 M1-b: a new sub-whiteboard stays on the parent board, selected, with its name in edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/model/board.js";
import { mountM1, boardPull, cardPull } from "./fixtures/r6-m1-mount.js";

const NEW_UID = "brd00001";

const withNewBoard = (extra = {}, options = {}) => {
  let m;
  const opened = [];
  m = mountM1({
    session: {
      createBoard(...args) {
        m.calls.push(["createBoard", ...args]);
        m.session.setBoard(buildBoard(boardPull([cardPull(NEW_UID, "{{[[diagram]]:Untitled board}}", 100, 100, { ":v": 2, ":w": 420, ":h": 300 })])));
        m.session.emit("change", { structural: true });
        return Promise.resolve(NEW_UID);
      },
      ...extra,
    },
    options: { onOpenBoard: (uid) => opened.push(uid), ...options },
  });
  return { m, opened };
};

const header = (root) => root.querySelectorAll(".pxd-item__header").find((h) => h.closest?.(".pxd-item")?.dataset?.uid === NEW_UID || h.parentNode?.dataset?.uid === NEW_UID);

test("M1-b: Add ▸ Sub-whiteboard selects the new board and puts its name in edit, without entering it", async () => {
  const { m, opened } = withNewBoard();
  try {
    m.openCanvasMenu(500, 400);
    m.pick("new-board");
    await m.settle(8);
    assert.equal(m.calls.filter((c) => c[0] === "createBoard").length, 1);
    const editing = m.root.querySelectorAll(".pxd-item__header--editing");
    assert.equal(editing.length, 1, "the new board's header is in rename");
    assert.equal(editing[0].getAttribute("contenteditable"), "true");
    assert.deepEqual(opened, [], "the view stays on the parent board");
  } finally { m.done(); }
});

test("M1-b: the rename commits through session.renameBoard on Enter", async () => {
  const renames = [];
  const { m } = withNewBoard({ renameBoard: (uid, name) => { renames.push([uid, name]); return Promise.resolve(); } });
  try {
    m.openCanvasMenu(500, 400);
    m.pick("new-board");
    await m.settle(8);
    const h = m.root.querySelectorAll(".pxd-item__header--editing")[0];
    assert.ok(h);
    h.textContent = "Reading list";
    m.stub.dispatch(h, "keydown", { key: "Enter" });
    assert.deepEqual(renames, [[NEW_UID, "Reading list"]]);
    assert.equal(m.root.querySelectorAll(".pxd-item__header--editing").length, 0);
  } finally { m.done(); }
});

test("M1-b: the W tool also leaves the new board selected with its name in edit", async () => {
  const { m, opened } = withNewBoard({}, { autofocus: true });
  try {
    m.stub.dispatch(m.stub.window, "keydown", { key: "w" });
    assert.equal(m.root.dataset.tool, "board");
    const viewport = m.root.querySelector(".pxd-viewport");
    m.stub.dispatch(viewport, "pointerdown", { button: 0, clientX: 700, clientY: 500, pointerId: 1 });
    m.stub.dispatch(m.stub.document, "pointerup", { clientX: 700, clientY: 500, pointerId: 1 });
    await m.settle(8);
    assert.equal(m.calls.filter((c) => c[0] === "createBoard").length, 1);
    assert.equal(m.root.querySelectorAll(".pxd-item__header--editing").length, 1);
    assert.deepEqual(opened, []);
  } finally { m.done(); }
});

test("Q3: Cmd+Z in a new board's untouched name ends the rename and undoes the board; an edited name keeps Cmd+Z", async () => {
  for (const typed of [null, "Reading list"]) {
    const { m } = withNewBoard({ undo: (...a) => { m.calls.push(["undo", ...a]); return Promise.resolve(); } }, { autofocus: true });
    try {
      m.stub.dispatch(m.stub.window, "keydown", { key: "w" });
      const viewport = m.root.querySelector(".pxd-viewport");
      m.stub.dispatch(viewport, "pointerdown", { button: 0, clientX: 700, clientY: 500, pointerId: 1 });
      m.stub.dispatch(m.stub.document, "pointerup", { clientX: 700, clientY: 500, pointerId: 1 });
      await m.settle(8);
      const h = m.root.querySelectorAll(".pxd-item__header--editing")[0];
      assert.ok(h, "the new board's name is in edit");
      if (typed) h.textContent = typed;
      m.stub.dispatch(h, "keydown", { key: "z", metaKey: true });
      await m.settle(2);
      const undos = m.calls.filter((c) => c[0] === "undo").length;
      if (typed) {
        assert.equal(undos, 0, "an edited name keeps Cmd+Z for its own text");
        assert.equal(m.root.querySelectorAll(".pxd-item__header--editing").length, 1);
      } else {
        assert.equal(undos, 1, "one Cmd+Z undoes the new board");
        assert.equal(m.root.querySelectorAll(".pxd-item__header--editing").length, 0, "the rename ended");
      }
    } finally { m.done(); }
  }
});
