// R9 F2 (review must-fix 5): Quick Look never hands a drawing macro, a drawing ref or a library shape's blocks to
// Roam's renderers. A drawing or shape shows its picture through the libraryPicture hook; a drawing nested as a plain
// block row shows its name.
import assert from "node:assert/strict";
import test from "node:test";

import { createQuickLook } from "../src/view/quicklook.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const blk = (uid, string, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": kids });

function setup(strings, trees, { pagePreview = () => ({ exists: false }) } = {}) {
  const stub = createDomStub();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const seen = [];
  const asked = [];
  const host = {
    renderString(n, s) { seen.push(String(s)); n.textContent = s; },
    renderBlock() { seen.push("renderBlock"); },
    unmount() {},
    pullTree: (uid) => trees[uid] || [],
    blockString: (uid) => strings[uid] ?? "",
    pagePreview,
  };
  const on = { libraryPicture: async (pic) => { asked.push(pic); return "data:image/png;base64,AAAA"; } };
  const ql = createQuickLook({ doc: stub.document, root, host, on });
  return { ql, seen, asked, root };
}

test("R9 F2: a drawing block listed as a plain Blocks row shows its picture, not a render", async () => {
  const f = setup({ drw: "{{[[excalidraw]]}} Garden plan" }, {});
  f.ql.open({ uid: "ql", type: "card", kind: "block", title: "Garden plan", string: "((drw))", target: { kind: "block", uid: "drw" } });
  await tick();
  assert.deepEqual(f.seen, []);
  assert.deepEqual(f.asked, [{ kind: "drawing", uid: "drw" }]);
  assert.ok(f.root.querySelector("img.pxd-ql__libpic"));
});

test("R9 F2: Space on a drawing card on the board shows the drawing's picture", async () => {
  const f = setup({ drw: "{{[[excalidraw]]}} Garden plan" }, {});
  f.ql.open({ uid: "c1", type: "card", kind: "drawing-ref", title: "Garden plan", string: "((drw))", target: { kind: "block", uid: "drw" } });
  await tick();
  assert.deepEqual(f.seen, []);
  assert.deepEqual(f.asked, [{ kind: "drawing", uid: "drw" }]);
  assert.ok(f.root.querySelector("img.pxd-ql__libpic"));
});

test("R9 F2: Space on a library shape card shows the shape's picture, not its data blocks", async () => {
  const kids = [blk("k1", "Keywords:: tick, ok"), blk("k2", "```plexus-shape\nH4sIAAAAA\n```")];
  const f = setup({ shp: "Check mark" }, { shp: kids });
  f.ql.open({ uid: "c2", type: "card", kind: "block", title: "Check mark", string: "((shp))", target: { kind: "block", uid: "shp" }, shapeRef: { name: "Check mark", dataUid: "k2" } });
  await tick();
  assert.deepEqual(f.seen, []);
  assert.deepEqual(f.asked, [{ kind: "shape", uid: "shp" }]);
  assert.ok(f.root.querySelector("img.pxd-ql__libpic"));
});

test("R9 F2: a drawing nested in a page preview shows its name and never reaches renderString", async () => {
  const blocks = [blk("b1", "{{[[excalidraw]]}} Garden plan"), blk("b2", "{{excalidraw}}"), blk("b3", "plain note")];
  const f = setup({}, {}, { pagePreview: () => ({ exists: true, blocks }) });
  f.ql.open({ uid: "ql", type: "card", kind: "page", title: "Garden", string: "[[Garden]]", target: { kind: "page", title: "Garden" } });
  await tick();
  assert.deepEqual(f.seen, ["plain note"]);
  const texts = [...f.root.querySelectorAll(".pxd-ql__text")].map((n) => n.textContent);
  assert.deepEqual(texts, ["Garden plan", "Drawing", "plain note"]);
});
