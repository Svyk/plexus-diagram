// R10 Y2 item 11: Space on a board row in the library shows the board's minimap, drawn from the items its cell read.
import assert from "node:assert/strict";
import test from "node:test";

import { libraryQuickItem } from "../src/model/library.js";
import { createQuickLook } from "../src/view/quicklook.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const items = [{ x: 0, y: 0, w: 200, h: 100 }, { x: 300, y: 50, w: 200, h: 120 }, { x: 100, y: 400, w: 150, h: 80 }];

function setup() {
  const stub = createDomStub();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const host = {
    renderString(n, s) { n.textContent = s; },
    renderBlock() {},
    unmount() {},
    pullTree: () => [],
    blockString: () => "{{[[diagram]]}}",
    pagePreview: () => ({ exists: false }),
  };
  const ql = createQuickLook({ doc: stub.document, root, host, on: {} });
  return { stub, root, ql };
}

test("Y2-11: a library board entry with a map carries it into the quick look item", () => {
  const item = libraryQuickItem({ string: "((brd000001))", kind: "board", text: "Plan", count: 3, map: items }, { blockString: () => "" });
  assert.equal(item.kind, "board");
  assert.deepEqual(item.qlMap, items);
  const bare = libraryQuickItem({ string: "((brd000001))", kind: "board", text: "Plan", map: [] }, { blockString: () => "" });
  assert.equal(bare.qlMap, undefined, "an empty map is left out");
});

test("Y2-11: Space on a board shows its minimap with one rect per item plus the frame", () => {
  const f = setup();
  const item = libraryQuickItem({ string: "((brd000001))", kind: "board", text: "Plan", count: 3, map: items }, { blockString: () => "" });
  assert.equal(f.ql.open(item), true);
  const map = f.root.querySelector(".pxd-quicklook .pxd-ql__map");
  assert.ok(map, "a minimap in the quick look");
  assert.equal(map.querySelectorAll("rect").length, items.length + 1);
  assert.equal(f.root.querySelector(".pxd-ql__summary").textContent, "3 items");
});

test("Y2-11: a board with no map still opens with its count and no minimap", () => {
  const f = setup();
  const item = libraryQuickItem({ string: "((brd000001))", kind: "board", text: "Plan", count: 0 }, { blockString: () => "" });
  assert.equal(f.ql.open(item), true);
  assert.equal(f.root.querySelector(".pxd-ql__map"), null);
});
