// DC item 5: hover draws a dashed line to the section; a click (not a drag) goes there with a short Back;
// a broken chute's × removes it. No graph writes, no new key binding.
import test from "node:test";
import assert from "node:assert/strict";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createInteractions } from "../src/view/interactions.js";
import { BACK_MS, chuteWirePath } from "../src/view/chute-view.js";
import { SHORTCUTS } from "../src/view/shortcuts.js";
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
const LOST = node("chute002", "((gone0001))", { ":type": "text", ":x": 400, ":y": 140, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });
const BOARD = (kids) => ({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": kids });

test("the wire runs from the pill's middle to the nearest point of the section", () => {
  const d = chuteWirePath({ x: 400, y: 40, w: 160, h: 32 }, { x: 3000, y: 2000, w: 400, h: 300 });
  assert.match(d, /^M480 56 Q[\d. -]+ 3000 2000$/);
  assert.equal(chuteWirePath({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), "", "no line when inside");
});

function harness(kids) {
  const board = buildBoard(BOARD(kids));
  const rects = worldRects(board);
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const actions = new Proxy({
    board: () => board,
    rects: () => rects,
    viewport: () => ({ x: 0, y: 0, zoom: 1 }),
    size: () => ({ width: 1600, height: 900 }),
    editingUid: () => null,
    isEditing: () => false,
    autocompleteOpen: () => false,
    isFullscreen: () => false,
  }, { get: (t, k) => (k in t ? t[k] : rec(k)) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, world, extra = {}) => ({ type, screen: { ...world }, world, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  return { ctl, calls, ev, named: (n) => calls.filter((c) => c[0] === n) };
}

test("a click on a chute asks to go there; the × asks to remove; a drag moves the pill and never jumps", () => {
  const h = harness([SECTION, CHUTE, LOST]);
  const on = (uid, part = "body") => ({ target: { kind: "item", uid, part } });
  h.ctl.handle(h.ev("pointerdown", { x: 450, y: 56 }, on("chute001")));
  h.ctl.handle(h.ev("pointerup", { x: 450, y: 56 }, { buttons: 0, ...on("chute001") }));
  assert.deepEqual(h.named("chuteClick").map((c) => c.slice(1)), [["chute001", { remove: false }]]);
  assert.equal(h.named("enterEdit").length, 0);
  h.ctl.handle(h.ev("pointerdown", { x: 545, y: 156 }, on("chute002", "chute-remove")));
  h.ctl.handle(h.ev("pointerup", { x: 545, y: 156 }, { buttons: 0 }));
  assert.deepEqual(h.named("chuteClick").at(-1).slice(1), ["chute002", { remove: true }]);
  h.ctl.handle(h.ev("pointerdown", { x: 450, y: 56 }, on("chute001")));
  h.ctl.handle(h.ev("pointermove", { x: 700, y: 400 }));
  h.ctl.handle(h.ev("pointerup", { x: 700, y: 400 }, { buttons: 0 }));
  assert.equal(h.named("chuteClick").length, 2, "a drag is not a click");
  assert.equal(h.named("commitMove").length, 1, "the pill moves like any item");
});

const click = (m, el, x, y) => {
  m.stub.dispatch(el, "pointerdown", { button: 0, clientX: x, clientY: y, pointerId: 1 });
  m.stub.dispatch(m.stub.document, "pointerup", { button: 0, clientX: x, clientY: y, pointerId: 1 });
};

test("hover draws the dashed line; a click goes to the section and pulses it; Back returns, and goes away by itself", async (t) => {
  const m = mountM1({ children: [SECTION, CHUTE] });
  try {
    await m.settle(4);
    const vp0 = m.view.viewport();
    const pill = m.root.querySelector("[data-uid=chute001]");
    assert.ok(pill, "pill mounted");
    m.stub.dispatch(pill.querySelector(".pxd-chute__title"), "pointerover", { clientX: 450, clientY: 56, buttons: 0, pointerId: 1 });
    m.stub.flushFrames();
    const wire = m.root.querySelector(".pxd-chute-wire");
    assert.ok(wire, "the dashed line shows on hover");
    assert.match(wire.getAttribute("d"), / 3000 2000$/);
    click(m, pill.querySelector(".pxd-chute__title"), 450, 56);
    m.stub.flushFrames();
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-wire")), false, "the line goes with the jump");
    const back = m.root.querySelector(".pxd-chute-back");
    assert.ok(back, "a quiet Back control");
    for (let i = 0; i < 40; i += 1) m.stub.flushFrames();
    const vp1 = m.view.viewport();
    assert.notDeepEqual(vp1, vp0, "the camera moved");
    await m.settle(2);
    assert.equal(Boolean(m.root.querySelector("[data-uid=sec00001]")?.classList.contains("pxd-item--pulse")), true, "the section pulses");
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), true, "Back is still offered");
    assert.ok(vp1.x < 0 && vp1.y < 0, "toward the far section");
    assert.equal(m.calls.filter((c) => /^(createText|createCard|commitMove|updateText)$/.test(c[0])).length, 0, "nothing written");
    back.click();
    for (let i = 0; i < 40; i += 1) m.stub.flushFrames();
    assert.deepEqual(m.view.viewport(), vp0, "Back returns to where you were");
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), false);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    click(m, pill.querySelector(".pxd-chute__title"), 450, 56);
    assert.ok(m.root.querySelector(".pxd-chute-back"));
    t.mock.timers.tick(BACK_MS - 100);
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), true, "still there just before");
    t.mock.timers.tick(200);
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), false, `gone after ${BACK_MS} ms`);
  } finally { t.mock.timers.reset(); m.done(); }
});

test("a broken chute's × removes it; clicking it offers removal instead of a jump", async () => {
  const deleted = [];
  const m = mountM1({ children: [SECTION, LOST], session: { deleteItems: (uids) => { deleted.push(...uids); return Promise.resolve(); } } });
  try {
    await m.settle(4);
    const pill = m.root.querySelector("[data-uid=chute002]");
    click(m, pill.querySelector(".pxd-chute__title"), 450, 156);
    assert.equal(Boolean(m.root.querySelector(".pxd-chute-back")), false, "no jump");
    assert.match(m.root.querySelector(".pxd-toast")?.textContent || "", /section is gone/);
    click(m, pill.querySelector(".pxd-chute__remove"), 545, 156);
    await m.settle(2);
    assert.deepEqual(deleted, ["chute002"]);
  } finally { m.done(); }
});

test("no new key binding for the jump or Back", () => {
  assert.equal(SHORTCUTS.some((s) => /chute|back to where/i.test(`${s.id || ""} ${s.label || ""}`)), false);
});
