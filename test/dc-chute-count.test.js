// DC item 6: the pill counts the cards sent through it since the board was opened. Not stored, no write.
import test from "node:test";
import assert from "node:assert/strict";

import { mountM1 } from "./fixtures/r6-m1-mount.js";

const node = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": plexus },
  ":block/children": kids,
});
const SECTION = node("sec00001", "Green teas", { ":type": "section", ":x": 3000, ":y": 2000, ":w": 400, ":h": 300 });
const CHUTE = node("chute001", "((sec00001))", { ":type": "text", ":x": 400, ":y": 40, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });
const card = (uid, name, x, y) => node(uid, name, { ":x": x, ":y": y, ":w": 200, ":h": 80 });

const drag = (m, el, from, to) => {
  m.stub.dispatch(el, "pointerdown", { button: 0, buttons: 1, clientX: from.x, clientY: from.y, pointerId: 1 });
  m.stub.dispatch(m.stub.document, "pointermove", { buttons: 1, clientX: (from.x + to.x) / 2, clientY: (from.y + to.y) / 2, pointerId: 1 });
  m.stub.dispatch(m.stub.document, "pointermove", { buttons: 1, clientX: to.x, clientY: to.y, pointerId: 1 });
  m.stub.dispatch(m.stub.document, "pointerup", { button: 0, buttons: 0, clientX: to.x, clientY: to.y, pointerId: 1 });
};

test("each drop on a pill adds to its plain count; nothing is stored and nothing else is written", async () => {
  const moves = [];
  const storeBefore = new Set(Object.keys(globalThis.localStorage || {}));
  const m = mountM1({
    children: [SECTION, CHUTE, card("card0001", "Sencha", 0, 300), card("card0002", "Matcha", 0, 500)],
    session: { commitMove: (...a) => { moves.push(a); return Promise.resolve(); } },
  });
  try {
    await m.settle(4);
    const pill = () => m.root.querySelector("[data-uid=chute001]");
    const n = () => pill().querySelector(".pxd-chute__n").textContent;
    assert.equal(n(), "");
    const vp = m.view.viewport();
    const at = (x, y) => ({ x: x * vp.zoom + vp.x, y: y * vp.zoom + vp.y });
    drag(m, m.root.querySelector("[data-uid=card0001]"), at(100, 340), at(480, 56));
    await m.settle(4);
    assert.equal(moves.length, 1, "one commitMove");
    assert.deepEqual(moves[0].slice(0, 3), [["card0001"], 0, 0]);
    assert.equal(moves[0][3].into, "sec00001");
    assert.equal(n(), "1");
    drag(m, m.root.querySelector("[data-uid=card0002]"), at(100, 540), at(480, 56));
    await m.settle(4);
    assert.equal(n(), "2");
    assert.equal(pill().querySelector(".pxd-chute__n").className, "pxd-chute__n", "a plain number, no badge class");
    const writes = m.calls.filter((c) => /^(create|update|set|write)/i.test(c[0]));
    assert.deepEqual(writes.map((c) => c[0]), [], "no write for the count");
    const storeAfter = Object.keys(globalThis.localStorage || {}).filter((k) => !storeBefore.has(k) && /chute/i.test(k));
    assert.deepEqual(storeAfter, [], "the count is not stored");
  } finally { m.done(); }
});

test("a new view of the board starts at no count", async () => {
  const m = mountM1({ children: [SECTION, CHUTE] });
  try {
    await m.settle(4);
    assert.equal(m.root.querySelector("[data-uid=chute001] .pxd-chute__n").textContent, "");
  } finally { m.done(); }
});
