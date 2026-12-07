// E3 (grip part): a press on a resize grip of the card being edited resizes it and keeps the edit open.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createInteractions } from "../src/view/interactions.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

function board() {
  return buildBoard({
    ":block/uid": "b1",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "cardGR001", ":block/string": "Text", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] },
      { ":block/uid": "cardGR002", ":block/string": "Other", ":block/order": 1, ":block/props": { ":plexus": { ":x": 400, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] },
    ],
  });
}

function make(editing) {
  const b = board();
  const rects = worldRects(b);
  const calls = [];
  const ctl = createInteractions({ actions: {
    board: () => b, rects: () => rects, hitRects: () => rects, viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 800, height: 600 }),
    editingUid: () => editing, isEditing: () => Boolean(editing),
    exitEdit: () => calls.push(["exitEdit"]), commitRects: (list) => calls.push(["commitRects", list]),
    previewRects: () => {}, onHover: () => {}, onSelection: () => {}, showGuides: () => {}, cancelPreview: () => {}, setGesturing: () => {},
  } });
  return { ctl, calls };
}
const ev = (type, world, target) => ({ type, world, screen: { ...world }, target, button: 0 });

test("E3 grip: a grip press on the editing card resizes it without ending the edit", () => {
  const { ctl, calls } = make("cardGR001");
  const grip = { kind: "grip", uid: "cardGR001", part: "bottom" };
  ctl.handle(ev("pointerdown", { x: 100, y: 100 }, grip));
  assert.equal(ctl.gestureKind(), "resize");
  ctl.handle(ev("pointermove", { x: 100, y: 180 }, grip));
  ctl.handle(ev("pointerup", { x: 100, y: 180 }, grip));
  assert.equal(calls.some((c) => c[0] === "exitEdit"), false, "the edit stays open");
  const commit = calls.find((c) => c[0] === "commitRects");
  assert.ok(commit, "the resize commits");
  assert.ok(commit[1][0].h > 100);
});

test("E3 grip: a grip on another card still ends the edit first", () => {
  const { ctl, calls } = make("cardGR001");
  ctl.handle(ev("pointerdown", { x: 500, y: 100 }, { kind: "grip", uid: "cardGR002", part: "bottom" }));
  assert.deepEqual(calls[0], ["exitEdit"]);
});

function noteHost() {
  return {
    renderBlock(el, uid) {
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      el.append(ta);
    },
  };
}

test("E3 grip view: pressing the editing card's bottom grip keeps it editing and cancels the press (focus stays)", async () => {
  const f = mount({ cards: [{ uid: "cardGV001", string: "Edit me" }], host: noteHost() });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardGV001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const grip = card.querySelector('.pxd-grip[data-part="bottom"]') || card.querySelector(".pxd-grip");
    assert.ok(grip, "the card has a grip");
    const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: 100, clientY: 120 };
    const down = f.stub.dispatch(grip, "pointerdown", { ...base, buttons: 1 });
    assert.equal(down.defaultPrevented, true, "the press is cancelled, so the textarea keeps focus");
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientY: 200 });
    f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientY: 200 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true, "still editing after the resize");
    assert.ok(f.mutations.some((m) => m[0] === "commitRects"), "the new size is written");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 grip view: dragging the editing card's bottom grip shorter shrinks it at once (the entry lock follows)", async () => {
  const f = mount({ cards: [{ uid: "cardGS001", string: "Edit me", plexus: { ":h": 300 } }], host: noteHost() });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardGS001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const ta = card.querySelector(".pxd-item__editor textarea");
    ta.value = "Edit me now";
    const grip = card.querySelector(".pxd-grip--bottom");
    const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: 100, clientY: 300 };
    f.stub.dispatch(grip, "pointerdown", { ...base, buttons: 1 });
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientY: 150 });
    f.stub.flushFrames();
    const h = parseFloat(card.style.height);
    assert.ok(h < 300, `the drag made it shorter (${h})`);
    assert.equal(parseFloat(card.style.minHeight), h, "min-height is not left at the entry height");
    f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientY: 150 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true, "still editing");
    assert.equal(card.querySelector(".pxd-item__editor textarea"), ta, "the same textarea, text kept");
    assert.equal(ta.value, "Edit me now");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 grip view: the editor's own resize during a grip drag does not preview a push of the card below", async () => {
  const f = mount({
    cards: [{ uid: "cardGP001", string: "Grows" }, { uid: "cardGP002", string: "Below", plexus: { ":x": 0, ":y": 140 } }],
    host: noteHost(),
    zoom: 1.2,
  });
  try {
    await show(f);
    const a = f.view.root.querySelector("[data-uid=cardGP001]");
    const b = f.view.root.querySelector("[data-uid=cardGP002]");
    const bAt = b.style.transform;
    f.stub.dispatch(a.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(a.classList.contains("pxd-item--editing"), true);
    const grip = a.querySelector(".pxd-grip--bottom");
    const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: 100, clientY: 144 };
    f.stub.dispatch(grip, "pointerdown", { ...base, buttons: 1 });
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientY: 400 });
    f.stub.flushFrames();
    // The editor fills the taller card: the ResizeObserver reports it mid-drag.
    Object.defineProperty(a, "offsetHeight", { configurable: true, get: () => 320 });
    for (const ob of [...f.stub.observers]) if (ob.cb && ob.active && !ob.targets) ob.cb([]);
    assert.equal(b.style.transform, bAt, "no push preview while the grip drag owns the rects");
    assert.equal(b.classList.contains("pxd-item--glide"), false);
    f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientY: 400 });
    await settleEdit(f.stub);
    assert.equal(b.style.transform, bAt, "nothing stranded after the release");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 grip view: double-clicking the editing card's bottom grip ends the edit and fits it (no 'Zoom in to measure')", async () => {
  const fits = [];
  const f = mount({
    cards: [{ uid: "cardGF001", string: "Edit me", plexus: { ":h": 300 } }],
    host: noteHost(),
    session: { fitToContent: (uid, h) => { fits.push([uid, h]); return Promise.resolve(); } },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardGF001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const body = card.querySelector(".pxd-item__body");
    Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => 80 });
    const grip = card.querySelector(".pxd-grip--bottom");
    f.stub.dispatch(grip, "dblclick", { clientX: 100, clientY: 300, detail: 2 });
    await settleEdit(f.stub);
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false, "the edit ended first");
    assert.equal(fits.length, 1, "the card was fitted");
    assert.equal(fits[0][0], "cardGF001");
    assert.equal(/Zoom in to measure/.test(f.view.root.textContent || ""), false, "no zoom-in toast at 100%");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
