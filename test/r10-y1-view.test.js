// R10 Y1: Cmd+Z and Cmd+Shift+Z undo and redo the board while Kanban or Table is open, and the link legend is not
// shown over the Kanban and Table controls.
import assert from "node:assert/strict";
import test from "node:test";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

const cards = [
  { uid: "card00001", string: "One", plexus: { ":x": 0, ":y": 0 } },
  { uid: "card00002", string: "Two", plexus: { ":x": 400, ":y": 0 } },
];

function mountCounting(extra = {}) {
  const calls = { undo: 0, redo: 0 };
  const f = mount({
    cards,
    session: {
      undo: async () => { calls.undo += 1; },
      redo: async () => { calls.redo += 1; },
      ...extra,
    },
  });
  return { f, calls };
}

for (const mode of ["kanban", "table"]) {
  test(`R10 Y1: Cmd+Z and Cmd+Shift+Z run the board's undo and redo while ${mode} is open`, async () => {
    const { f, calls } = mountCounting();
    try {
      await show(f);
      f.view.root.querySelector(`.pxd-toolbar__${mode}`).click();
      assert.ok(f.view.root.classList.contains(`pxd-root--${mode}`), `${mode} is open`);
      f.stub.document.activeElement = f.view.root;
      const ev1 = f.stub.dispatch(f.view.root, "keydown", { key: "z", metaKey: true });
      await settleEdit(f.stub);
      assert.equal(calls.undo, 1, "undo ran");
      assert.equal(ev1.defaultPrevented, true);
      const ev2 = f.stub.dispatch(f.view.root, "keydown", { key: "z", metaKey: true, shiftKey: true });
      await settleEdit(f.stub);
      assert.equal(calls.redo, 1, "redo ran");
      assert.equal(ev2.defaultPrevented, true);
      // Typing in the view's own field keeps the field's undo.
      const field = f.view.root.querySelector(mode === "kanban" ? ".pxd-kanban__field" : ".pxd-table__filter");
      if (field && mode === "table") {
        f.stub.document.activeElement = field;
        f.stub.dispatch(field, "keydown", { key: "z", metaKey: true });
        await settleEdit(f.stub);
        assert.equal(calls.undo, 1, "a text field keeps Cmd+Z");
      }
    } finally {
      f.view.dispose();
      f.restore();
    }
  });
}

test("R10 Y1: the link legend hides while Kanban or Table is open and comes back after", async () => {
  const links = [{ kind: "attr", key: "card00001->card00002", from: "card00001", to: "card00002", labels: ["Owner"], color: "teal" }];
  const { f } = mountCounting({ links });
  try {
    await show(f);
    const legend = f.view.root.querySelector(".pxd-legend");
    assert.ok(legend, "legend element");
    assert.equal(legend.hidden, false, "the legend shows on the board");
    const toggle = (mode) => f.view.root.querySelector(`.pxd-toolbar__${mode}`).click();
    toggle("kanban");
    await show(f);
    assert.equal(legend.hidden, true, "hidden in Kanban");
    toggle("kanban");
    await show(f);
    assert.equal(legend.hidden, false, "back on the board");
    toggle("table");
    await show(f);
    assert.equal(legend.hidden, true, "hidden in Table");
    toggle("table");
    await show(f);
    assert.equal(legend.hidden, false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
