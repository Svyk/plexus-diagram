// Fix R4 must-fix 3: body-mounted popups own the keys while open, and the Add to board and page pickers keep them
// when a press lands on their title or list.
import assert from "node:assert/strict";
import test from "node:test";
import { createDomStub } from "./fixtures/dom-stub.js";
import { openAddToBoard, openPagePicker } from "../src/view/board-picker.js";
import { floatOwnsKeys } from "../src/view/float-surface.js";
import { createPartGutter } from "../src/view/part-gutter.js";
import { createPageChips } from "../src/view/page-chips.js";

for (const [name, open, cls] of [
  ["Add to board", (doc) => openAddToBoard({ doc, listBoards: async () => [], onPick: () => true }), ".pxd-addboard"],
  ["page picker", (doc) => openPagePicker({ doc, debounceMs: 0, search: () => [], onPick: () => true }), ".pxd-addpage"],
]) {
  test(`Fix R4: the ${name} keeps the caret in its filter on a press off it, and Escape closes it from anywhere`, () => {
    const stub = createDomStub();
    const restore = stub.install();
    try {
      const doc = stub.document;
      const root = doc.createElement("div");
      doc.body.append(root);
      const picker = open(doc);
      const box = doc.querySelector(cls);
      const title = box.querySelector(".pxd-addboard__title");
      const filter = box.querySelector(".pxd-addboard__filter");
      const press = stub.dispatch(title, "mousedown");
      assert.equal(press.defaultPrevented, true, "the title press does not take focus from the filter");
      assert.equal(stub.dispatch(filter, "mousedown").defaultPrevented, false, "the filter itself takes presses");
      assert.equal(floatOwnsKeys(root, doc.body, doc.body), true, "with focus on the body a board behind it leaves the keys");
      let behind = false;
      doc.body.addEventListener("keydown", () => { behind = true; });
      stub.dispatch(doc.body, "keydown", { key: "Escape" });
      assert.equal(doc.querySelector(cls), null, "closed");
      assert.equal(behind, false, "the Escape went no further");
      picker.close();
    } finally { restore(); }
  });
}

test("Fix R4: the copy menu is a modal floating surface; the arrows enter it from its ▾ button", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  try {
    const pane = doc.createElement("div");
    pane._rect = { left: 0, top: 0, width: 600, height: 500, right: 600, bottom: 500 };
    doc.body.append(pane);
    let chips = null;
    const gutter = createPartGutter({ doc, mount: pane, onCopy: () => true, onMenu: (block, anchor) => chips.openCopyMenu(block, anchor) });
    chips = createPageChips({ doc, host: pane, getParsed: () => ({ blocks: { p1: { id: "p1", type: "para", page: 1, text: "x" } } }), pageEl: () => null, pageOf: () => null, run() {}, copyMenu: () => true });
    gutter.intent({ id: "p1", type: "para" }, { left: 300, top: 120, right: 500, bottom: 160 }, { immediate: true });
    const more = pane.querySelector(".pxd-pgutter").querySelectorAll("button")[2];
    more.focus();
    stub.dispatch(more, "click");
    const menu = doc.querySelector(".pxd-copy-menu");
    assert.equal(menu.getAttribute("aria-modal"), "true");
    assert.equal(menu.hasAttribute("data-pxd-float"), true);
    assert.equal(floatOwnsKeys(pane, more, more), true, "a board behind it neither nudges nor deletes on these keys");
    assert.equal(doc.activeElement, more);
    const items = menu.querySelectorAll(".pxd-copy-menu__item");
    stub.dispatch(globalThis.window, "keydown", { key: "ArrowUp" });
    assert.equal(doc.activeElement, items[items.length - 1], "ArrowUp enters at the last item");
    stub.dispatch(globalThis.window, "keydown", { key: "Escape" });
    assert.equal(doc.querySelector(".pxd-copy-menu"), null);
    assert.equal(floatOwnsKeys(pane, more, more), false, "closed: the keys go back");
    chips.dispose();
    gutter.dispose?.();
  } finally { restore(); }
});
