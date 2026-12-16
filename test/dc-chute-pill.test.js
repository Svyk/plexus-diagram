// DC item 2: the pill. Arrow, the section's title, a plain count; the section's colour; broken shows a remove action.
// It moves and selects like any item and is never resized, connected or edited as text.
import test from "node:test";
import assert from "node:assert/strict";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createInteractions } from "../src/view/interactions.js";
import { tapEditItem } from "../src/view/tap-edit.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

const node = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": plexus },
  ":block/children": kids,
});
const SECTION = node("sec00001", "Kept leaves", { ":type": "section", ":x": 0, ":y": 0, ":w": 400, ":h": 300, ":color": "green" });
const CHUTE = node("chute001", "((sec00001))", { ":type": "text", ":x": 900, ":y": 40, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });
const LOST = node("chute002", "((gone0001))", { ":type": "text", ":x": 900, ":y": 140, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true });

test("the pill shows the arrow, the section's title and its colour; a broken one offers removal", async () => {
  const m = mountM1({ children: [SECTION, CHUTE, LOST] });
  try {
    await m.settle(4);
    const pill = m.root.querySelector("[data-uid=chute001]");
    assert.ok(pill?.classList.contains("pxd-item--chute"), "chute class");
    assert.ok(pill.classList.contains("pxd-c-green"), "the section's colour token");
    assert.equal(pill.querySelector(".pxd-chute__arrow")?.textContent, "→");
    assert.equal(pill.querySelector(".pxd-chute__title")?.textContent, "Kept leaves");
    assert.equal(pill.querySelector(".pxd-chute__n")?.textContent, "", "no count before anything was sent");
    assert.equal(Boolean(pill.querySelector(".pxd-chute__remove")), false);
    assert.equal(Boolean(pill.querySelector(".pxd-rs")), false, "the ((ref)) is not rendered as text");
    const lost = m.root.querySelector("[data-uid=chute002]");
    assert.ok(lost.classList.contains("pxd-item--chute-broken"));
    assert.equal(lost.querySelector(".pxd-chute__title")?.textContent, "Section missing");
    assert.ok(lost.querySelector(".pxd-chute__remove"), "a remove action");
  } finally { m.done(); }
});

test("a chute is never tap-edited and enterEdit refuses it", async () => {
  const b = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [SECTION, CHUTE] });
  assert.equal(tapEditItem(b.items.get("chute001")), false);
  assert.equal(tapEditItem({ type: "text", kind: "text", string: "plain" }), true);
  const edits = [];
  const m = mountM1({ children: [SECTION, CHUTE], host: { renderBlock: (_el, uid) => { edits.push(uid); } } });
  try {
    await m.settle(4);
    const pill = m.root.querySelector("[data-uid=chute001]");
    const at = { button: 0, buttons: 0, clientX: 1000, clientY: 56, detail: 2 };
    m.stub.dispatch(pill.querySelector(".pxd-chute__title"), "dblclick", at);
    await m.settle(4);
    assert.deepEqual(edits, [], "no Roam editor mounted on the chute");
    assert.equal(pill.classList.contains("pxd-item--editing"), false);
  } finally { m.done(); }
});

function harness() {
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [SECTION, CHUTE] });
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

test("a chute's grip and port start no resize or connection, and the Connect tool skips it", () => {
  const h = harness();
  h.ctl.handle(h.ev("pointerdown", { x: 1059, y: 71 }, { target: { kind: "grip", uid: "chute001", part: "corner" } }));
  h.ctl.handle(h.ev("pointermove", { x: 1200, y: 200 }, { buttons: 1 }));
  h.ctl.handle(h.ev("pointerup", { x: 1200, y: 200 }, { buttons: 0 }));
  assert.equal(h.named("commitRects").length, 0, "no resize");
  h.ctl.handle(h.ev("pointerdown", { x: 1060, y: 56 }, { target: { kind: "port", uid: "chute001", side: "right" } }));
  assert.equal(h.ctl.gestureKind?.() ?? null, null, "no connect gesture");
  assert.equal(h.named("showTempWire").length, 0);
  h.ctl.handle(h.ev("pointerup", { x: 1060, y: 56 }, { buttons: 0 }));
  h.ctl.setTool("connect");
  h.ctl.handle(h.ev("pointerdown", { x: 950, y: 56 }, { target: { kind: "item", uid: "chute001", part: "body" } }));
  assert.equal(h.named("showTempWire").length, 0, "the Connect tool starts no arrow from a chute");
});
