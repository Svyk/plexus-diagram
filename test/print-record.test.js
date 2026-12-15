// Poster P3 item 2: writing the print records, keeping them off the board, and the chip in Roam.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { buildBoard } from "../src/model/board.js";
import { countCards } from "../src/model/board-counts.js";
import { planSubtreeClone } from "../src/model/clipboard.js";
import { parseSheetRecord, sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { isStructuralString } from "../src/model/regions.js";
import { eachRegionButton } from "../src/view/region-crop.js";
import { mountSheetChip } from "../src/view/sheet-chip.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "note", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}
const made = new Date(2026, 11, 14, 9).getTime();
const record = (id) => sheetRecord({ id, kind: "board", rect: { x: 0, y: 0, w: 100, h: 100 }, paper: "letter", w: 215.9, h: 279.4, made });

test("one print writes a collapsed Print sheets child once and the records, as one undo step", async () => {
  const { fake, host, session } = setup();
  const res = await session.writeSheets({ targetUid: "b1", records: [record(11), record(12)] });
  assert.equal(res.ok, true);
  const boxes = () => fake.children("b1").filter((id) => fake.block(id).string === "Print sheets");
  assert.equal(boxes().length, 1);
  assert.equal(fake.block(boxes()[0]).open, false);
  assert.equal(fake.children(boxes()[0]).length, 2);
  assert.equal(host.stats.lastAction.writes, 3);
  await session.writeSheets({ targetUid: "b1", records: [record(13)] });
  assert.equal(boxes().length, 1);
  assert.equal(host.stats.lastAction.writes, 1);
  assert.deepEqual(sheetsOnBoard(host, "b1").map((r) => r.id), [11, 12, 13]);
});

test("the records never become cards, are not counted and are not copied with the board", async () => {
  const { fake, session } = setup();
  await session.writeSheets({ targetUid: "b1", records: [record(11)] });
  assert.deepEqual([...session.board.items.keys()], ["card1"]);
  const tree = fake.api.data.pull("[...]", [":block/uid", "b1"]);
  const built = buildBoard(tree, {});
  assert.deepEqual([...built.items.keys()], ["card1"]);
  assert.equal(countCards(tree[":block/children"]), 1);
  let n = 0;
  const { creates } = planSubtreeClone(tree, { genUid: () => `u${(n += 1)}`, parentUid: "p" });
  assert.equal(creates.some((c) => c.string === "Print sheets" || c.string.includes("plexus-sheet")), false);
  assert.equal(isStructuralString(record(1).string), true);
});

test("a new card goes before the records", async () => {
  const { fake, session } = setup();
  await session.writeSheets({ targetUid: "b1", records: [record(11)] });
  await session.createCard({ x: 500, y: 500, string: "new" });
  const kids = fake.children("b1");
  assert.equal(fake.block(kids[kids.length - 1]).string, "Print sheets");
});

test("Roam's sheet macro button becomes a quiet chip and comes back", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const holder = doc.createElement("div");
    const button = doc.createElement("button");
    button.className = "rm-xparser-default-plexus-sheet";
    holder.append(button);
    doc.body.append(holder);
    const seen = [];
    eachRegionButton(holder, (b) => seen.push(b));
    assert.equal(seen.length, 1);
    const chip = mountSheetChip({ doc, button });
    assert.equal(chip.el.className, "pxd-sheet-chip");
    assert.equal(button.style.display, "none");
    chip.destroy();
    assert.equal(button.style.display, "");
    assert.equal(holder.children.includes?.(chip.el) ?? [...holder.children].includes(chip.el), false);
  } finally {
    restore();
  }
});

test("reader: a roam-plexus record is foreign, a Diagram one is not, lifted comes back when present", () => {
  const mk = (sheet) => parseSheetRecord({ uid: "u1", string: "{{[[plexus-sheet]]}} x", props: { plexus: { sheet } } });
  const plex = mk({ id: 7, kind: "excalidraw", sceneRect: { x: 0, y: 0, w: 10, h: 10 }, drawingUid: "draw00001", w: 210, h: 297, paper: "a4" });
  assert.equal(plex.foreign, true);
  assert.equal(plex.drawingUid, "draw00001");
  assert.equal(plex.lifted, undefined);
  const own = mk({ id: 8, kind: "board", rect: { x: 0, y: 0, w: 10, h: 10 }, w: 210, h: 297, paper: "a4", lifted: [{ k: "a", b: [1, 2, 3, 4] }], print: { theme: "light" } });
  assert.equal(own.foreign, false);
  assert.deepEqual(own.lifted, [{ k: "a", b: [1, 2, 3, 4] }]);
  assert.deepEqual(own.print, { theme: "light" });
});
