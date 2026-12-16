// DC item 7: the tool dock lists the board's chutes; a card dragged onto an entry is sent the same way.
// No strip on a board with no chutes.
import test from "node:test";
import assert from "node:assert/strict";

import { buildBoard } from "../src/model/board.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

const node = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": plexus },
  ":block/children": kids,
});
const SECTION = node("sec00001", "Green teas", { ":type": "section", ":x": 3000, ":y": 2000, ":w": 400, ":h": 300, ":color": "green" });
const OTHER = node("sec00002", "Black teas", { ":type": "section", ":x": 3000, ":y": 3000, ":w": 400, ":h": 300 });
const CHUTE = node("chute001", "((sec00001))", { ":type": "text", ":x": 400, ":y": 40, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });
const CHUTE2 = node("chute002", "((sec00002))", { ":type": "text", ":x": 400, ":y": 140, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });
const card = (uid, name, x, y) => node(uid, name, { ":x": x, ":y": y, ":w": 200, ":h": 80 });
const pull = (kids) => ({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": kids });

test("no chute strip on a board with no chutes", async () => {
  const m = mountM1({ children: [SECTION, card("card0001", "Sencha", 0, 300)] });
  try {
    await m.settle(4);
    assert.ok(m.root.querySelector(".pxd-dock__bar"), "the dock is there");
    assert.equal(Boolean(m.root.querySelector(".pxd-dock__chutes")), false);
  } finally { m.done(); }
});

test("the dock lists each chute with its section's title and colour, follows the board, and a click jumps", async () => {
  const m = mountM1({ children: [SECTION, OTHER, CHUTE, CHUTE2] });
  try {
    await m.settle(4);
    const entries = () => m.root.querySelectorAll(".pxd-dock__chute");
    assert.deepEqual(entries().map((e) => e.getAttribute("data-chute")), ["chute001", "chute002"]);
    assert.deepEqual(entries().map((e) => e.querySelector(".pxd-dock__chute-title").textContent), ["→ Green teas", "→ Black teas"]);
    assert.equal(entries()[0].classList.contains("pxd-c-green"), true);
    entries()[0].click();
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), true, "a click on an entry jumps like the pill");
    // A chute removed from the board leaves the dock; the last one takes the strip with it.
    m.session.setBoard(buildBoard(pull([SECTION, OTHER, CHUTE])));
    m.session.emit("change", { structural: true });
    await m.settle(2);
    assert.deepEqual(entries().map((e) => e.getAttribute("data-chute")), ["chute001"]);
    m.session.setBoard(buildBoard(pull([SECTION, OTHER])));
    m.session.emit("change", { structural: true });
    await m.settle(2);
    assert.equal(Boolean(m.root.querySelector(".pxd-dock__chutes")), false, "strip gone");
  } finally { m.done(); }
});

test("a card dragged onto a dock entry is sent to that chute's section", async () => {
  const moves = [];
  const m = mountM1({
    children: [SECTION, OTHER, CHUTE, CHUTE2, card("card0001", "Sencha", 0, 300)],
    session: { commitMove: (...a) => { moves.push(a); return Promise.resolve(); } },
  });
  try {
    await m.settle(4);
    const entry = m.root.querySelectorAll(".pxd-dock__chute").find((e) => e.getAttribute("data-chute") === "chute002");
    entry._rect = { left: 600, top: 860, right: 720, bottom: 890, width: 120, height: 30, x: 600, y: 860 };
    const vp = m.view.viewport();
    const from = { x: 100 * vp.zoom + vp.x, y: 340 * vp.zoom + vp.y };

    const el = m.root.querySelector("[data-uid=card0001]");
    m.stub.dispatch(el, "pointerdown", { button: 0, buttons: 1, clientX: from.x, clientY: from.y, pointerId: 1 });
    m.stub.dispatch(m.stub.document, "pointermove", { buttons: 1, clientX: 400, clientY: 700, pointerId: 1 });
    m.stub.dispatch(m.stub.document, "pointermove", { buttons: 1, clientX: 650, clientY: 875, pointerId: 1 });
    assert.equal(entry.classList.contains("pxd-dock__chute--over"), true, "the entry shows as a drop target");
    m.stub.dispatch(m.stub.document, "pointerup", { button: 0, buttons: 0, clientX: 650, clientY: 875, pointerId: 1 });
    await m.settle(4);
    assert.equal(entry.classList.contains("pxd-dock__chute--over"), false);
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0].slice(0, 3), [["card0001"], 0, 0]);
    assert.equal(moves[0][3].into, "sec00002");
    assert.equal(entry.querySelector(".pxd-dock__chute-n").textContent, "1", "the dock entry counts too");
  } finally { m.done(); }
});

test("dragging over a chute board reads the dock entries' rects once per drag, not on every move", async () => {
  const m = mountM1({
    children: [SECTION, OTHER, CHUTE, CHUTE2, card("card0001", "Sencha", 0, 300)],
    session: { commitMove: () => Promise.resolve() },
  });
  try {
    await m.settle(4);
    let reads = 0;
    for (const e of m.root.querySelectorAll(".pxd-dock__chute")) {
      const real = e.getBoundingClientRect;
      e.getBoundingClientRect = () => { reads += 1; return real(); };
    }
    const vp = m.view.viewport();
    const from = { x: 100 * vp.zoom + vp.x, y: 340 * vp.zoom + vp.y };
    m.stub.dispatch(m.root.querySelector("[data-uid=card0001]"), "pointerdown", { button: 0, buttons: 1, clientX: from.x, clientY: from.y, pointerId: 1 });
    for (let i = 1; i <= 12; i += 1) m.stub.dispatch(m.stub.document, "pointermove", { buttons: 1, clientX: from.x + i * 30, clientY: from.y + i * 40, pointerId: 1 });
    m.stub.dispatch(m.stub.document, "pointerup", { button: 0, buttons: 0, clientX: from.x + 360, clientY: from.y + 480, pointerId: 1 });
    await m.settle(2);
    assert.ok(reads > 0 && reads <= 2, `${reads} rect reads for 12 moves`);
  } finally { m.done(); }
});
