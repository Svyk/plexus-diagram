// R3-9: the menu's type-to-filter and Enter leave a key that belongs to an IME composition alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMenu } from "../src/view/menu.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const picks = [];
  const menu = createMenu({ doc: stub.document, root, timers: {}, on: { pick: (id) => picks.push(id) } });
  menu.open({ x: 100, y: 100, items: [{ id: "alpha", label: "Alpha" }, { id: "beta", label: "Beta" }] });
  const key = (k, extra = {}) => stub.dispatch(stub.document.body, "keydown", { key: k, ...extra });
  return { stub, restore, root, menu, picks, key };
}

test("R3-9: a composing keystroke does not filter, and a composing Enter does not pick", (t) => {
  const f = setup();
  t.after(f.restore);
  f.key("ArrowDown");
  f.key("b", { isComposing: true });
  assert.equal(f.root.querySelector(".pxd-menu").classList.contains("pxd-menu--filtering"), false, "no filter from a composition");
  f.key("Enter", { isComposing: true });
  f.key("Enter", { keyCode: 229 });
  assert.deepEqual(f.picks, []);
  assert.equal(f.menu.isOpen(), true);
  f.key("Enter");
  assert.equal(f.picks.length, 1, "a plain Enter still picks");
});
