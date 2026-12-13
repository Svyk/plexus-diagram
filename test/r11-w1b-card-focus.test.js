import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { filterFocusedBlocks, focusCountLabel, readFocusUids, summarizeCardFocus, writeFocusUids } from "../src/model/card-focus.js";
import { readPlexus } from "../src/model/schema.js";
import { openCardFocusPopover } from "../src/view/card-focus-popover.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

const settle = () => new Promise((r) => setTimeout(r, 20));

test("HEP-7 model: readFocusUids, writeFocusUids, filterFocusedBlocks and focusCountLabel", () => {
  assert.equal(readFocusUids(null), null);
  assert.equal(readFocusUids({ plexus: {} }), null);
  assert.equal(readFocusUids({ plexus: { focus: [] } }), null);
  assert.deepEqual(readFocusUids({ plexus: { focus: ["b1", "b2", "b1", "  "] } }), ["b1", "b2"]);

  const base = { other: 1, plexus: { x: 12, y: 34 } };
  const written = writeFocusUids(base, ["b1", "b3", "b1"]);
  assert.deepEqual(written, { other: 1, plexus: { x: 12, y: 34, focus: ["b1", "b3"] } });
  const cleared = writeFocusUids(written, null);
  assert.deepEqual(cleared, { other: 1, plexus: { x: 12, y: 34 } });

  assert.equal(focusCountLabel(3, 40), "3 of 40 blocks");
  assert.equal(focusCountLabel(1, 1), "1 of 1 block");
  assert.equal(focusCountLabel(0, 5), "0 of 5 blocks");

  const blocks = [
    { uid: "b1", string: "First", children: [{ uid: "b1a", string: "Child 1a", children: [] }] },
    { uid: "b2", string: "Second", children: [] },
    { uid: "b3", string: "Third", children: [{ uid: "b3a", string: "Child 3a", children: [] }] },
  ];

  // Empty/null focus returns all blocks.
  assert.equal(filterFocusedBlocks(blocks, null).length, 3);
  assert.equal(filterFocusedBlocks(blocks, []).length, 3);

  // Matching blocks keep their children; deleted uids drop out quietly.
  const filtered = filterFocusedBlocks(blocks, ["b1", "deleted-uid", "b3"]);
  assert.deepEqual(filtered.map((b) => b.uid), ["b1", "b3"]);
  assert.deepEqual(filtered[0].children.map((c) => c.uid), ["b1a"]);
  assert.deepEqual(filtered[1].children.map((c) => c.uid), ["b3a"]);

  // All chosen uids deleted -> clean empty state reported by summarizeCardFocus.
  const allGone = summarizeCardFocus(blocks, ["gone-1", "gone-2"]);
  assert.equal(allGone.active, true);
  assert.equal(allGone.allDeleted, true);
  assert.deepEqual(allGone.blocks, []);
  assert.equal(allGone.label, "0 of 3 blocks");

  // Also works with :block/uid and :block/children Roam shape.
  const roamBlocks = [
    { ":block/uid": "r1", ":block/string": "Alpha", ":block/children": [{ ":block/uid": "r1a", ":block/string": "Sub" }] },
    { ":block/uid": "r2", ":block/string": "Beta", ":block/children": [] },
  ];
  const rFiltered = filterFocusedBlocks(roamBlocks, ["r1"]);
  assert.equal(rFiltered.length, 1);
  assert.equal(rFiltered[0][":block/uid"], "r1");
  assert.equal(rFiltered[0][":block/children"].length, 1);
});

test("HEP-7 session: two cards pointing to the same page store independent plexus.focus without modifying the page", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({
    title: "Shared Page",
    children: [
      { uid: "pBlk1", string: "Intro" },
      { uid: "pBlk2", string: "Details" },
      { uid: "pBlk3", string: "Conclusion" },
    ],
  });
  fake.seedBoard({
    uid: "bF1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardA", string: "[[Shared Page]]", props: { plexus: { x: 0, y: 0, w: 260, h: 200 } } },
      { uid: "cardB", string: "[[Shared Page]]", props: { plexus: { x: 320, y: 0, w: 260, h: 200 } } },
    ],
  });
  const readBlock = (uid) => fake.api.data.pull("[:block/uid :block/string :block/props]", [":block/uid", uid]);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bF1", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });

  await session.setCardFocus("cardA", ["pBlk1", "pBlk3"]);
  await session.setCardFocus("cardB", ["pBlk2"]);
  await settle();

  assert.deepEqual(session.board.items.get("cardA").focus, ["pBlk1", "pBlk3"]);
  assert.deepEqual(session.board.items.get("cardB").focus, ["pBlk2"]);
  assert.deepEqual(readPlexus(readBlock("cardA")[":block/props"]).focus, ["pBlk1", "pBlk3"]);
  assert.deepEqual(readPlexus(readBlock("cardB")[":block/props"]).focus, ["pBlk2"]);

  // Underlying page blocks are completely untouched.
  assert.equal(readBlock("pBlk1")[":block/string"], "Intro");
  assert.equal(readBlock("pBlk2")[":block/string"], "Details");
  assert.equal(readBlock("pBlk3")[":block/string"], "Conclusion");
  assert.equal(readBlock("cardA")[":block/string"], "[[Shared Page]]");

  // Show all clears focus on cardA without affecting cardB.
  await session.setCardFocus("cardA", null);
  await settle();
  assert.equal(session.board.items.get("cardA").focus, undefined);
  assert.deepEqual(session.board.items.get("cardB").focus, ["pBlk2"]);
});

test("HEP-7 menu & popover: Show only these blocks checklist filters, selects, applies, and restores", (t) => {
  const menu = flattenMenu(buildMenu("card", { canFocusBlocks: true }));
  assert.ok(menu.some((m) => m.id === "focus-blocks" && m.label === "Show only these blocks…"));
  const menuOff = flattenMenu(buildMenu("card", { canFocusBlocks: false }));
  assert.equal(menuOff.some((m) => m.id === "focus-blocks"), false);

  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  stub.document.body.append(root);

  const blocks = [
    { uid: "u1", string: "Alpha heading", children: [{ uid: "u1a", string: "Sub" }] },
    { uid: "u2", string: "Beta note", children: [] },
    { uid: "u3", string: "Alpha detail", children: [] },
  ];

  let applied = null;
  let showedAll = false;
  const pop = openCardFocusPopover({
    doc: stub.document,
    root,
    title: "Shared Page",
    blocks,
    selectedUids: ["u1"],
    onApply: (uids) => { applied = uids; },
    onShowAll: () => { showedAll = true; },
  });

  assert.equal(pop.isOpen(), true);
  assert.deepEqual(pop.selectedUids(), ["u1"]);
  assert.equal(pop.el.querySelectorAll(".pxd-card-focus__row").length, 3);

  // Filter narrows rows to "Alpha" matches (u1 and u3).
  const filter = pop.el.querySelector(".pxd-card-focus__filter");
  filter.value = "alpha";
  filter.dispatchEvent({ type: "input" });
  assert.equal(pop.el.querySelectorAll(".pxd-card-focus__row").length, 2);

  // Select all selects visible filtered rows (u1, u3), leaving u2 unchecked.
  pop.el.querySelectorAll(".pxd-card-focus__tool")[0].dispatchEvent({ type: "click" });
  assert.deepEqual(pop.selectedUids(), ["u1", "u3"]);

  // Apply commits ["u1", "u3"] and closes popover.
  pop.el.querySelector(".pxd-card-focus__apply").dispatchEvent({ type: "click" });
  assert.deepEqual(applied, ["u1", "u3"]);
  assert.equal(pop.isOpen(), false);
  assert.equal(showedAll, false);

  // Show all button clears focus and closes popover.
  const pop2 = openCardFocusPopover({
    doc: stub.document,
    root,
    title: "Shared Page",
    blocks,
    selectedUids: ["u1"],
    onApply: () => {},
    onShowAll: () => { showedAll = true; },
  });
  pop2.el.querySelector(".pxd-card-focus__show-all").dispatchEvent({ type: "click" });
  assert.equal(showedAll, true);
  assert.equal(pop2.isOpen(), false);
});

test("HEP-7 CSS: card-focus.css is properly scoped under .pxd-root and has balanced braces", () => {
  const css = readFileSync(new URL("../src/css/card-focus.css", import.meta.url), "utf8");
  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  assert.equal(opens, closes);
  assert.ok(opens > 0);
  assert.match(css, /\.pxd-root\s+\.pxd-card-focus-bar/);
  assert.match(css, /\.pxd-root\s+\.pxd-card-focus\b/);
});
