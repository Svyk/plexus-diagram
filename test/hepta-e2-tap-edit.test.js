// E2: a click on the text of the card that is the only selection edits it (caret at the click). "Edit with one click"
// (this device only) makes the first click do it. Drag, modifiers and double-click keep their meanings.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { tapEditsCard } from "../src/view/interactions.js";
import { cardTextHit } from "../src/view/board-view.js";
import { DEVICE_SETTING_IDS, ONE_CLICK_EDIT_KEY, SETTING_IDS, createSettingsPanel, readOneClickEdit, writeOneClickEdit } from "../src/settings.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

const note = { type: "card", kind: "note", uid: "n" };
const tap = (over) => tapEditsCard({ item: note, text: true, wasOnly: true, ...over });

test("E2 rule: a tap on the text of the only selected note, block or text card edits it", () => {
  assert.equal(tap(), true);
  assert.equal(tap({ item: { type: "card", kind: "block" } }), true);
  assert.equal(tap({ item: { type: "text", kind: "text" } }), true);
  assert.equal(tap({ wasOnly: false }), false, "the first click only selects");
  assert.equal(tap({ wasOnly: false, oneClick: true }), true, "with Edit with one click, the first click edits");
});

test("E2 rule: drag, modifiers, multi-select, page rows, headers and other card kinds keep their meanings", () => {
  for (const over of [
    { moved: true }, { dup: true }, { multi: true }, { deferred: true }, { pageHeader: true }, { pageRow: "r1" },
    { shift: true }, { alt: true }, { meta: true }, { ctrl: true }, { editing: true }, { text: false },
    { item: { type: "card", kind: "page" } }, { item: { type: "card", kind: "pdf" } }, { item: { type: "card", kind: "board" } },
    { item: { type: "card", kind: "image" } }, { item: { type: "section", kind: "section" } }, { item: null },
    { item: { type: "card", kind: "block", tableUid: "tbl000001" } },
  ]) assert.equal(tap(over), false, JSON.stringify(over));
});

// A stub node with closest() over a fixed ancestor chain of class names / tags.
function node(chain, { empty = false } = {}) {
  const match = (sel, entry) => sel.split(",").map((x) => x.trim()).some((one) => {
    if (one.startsWith(".")) return entry.cls.includes(one.slice(1));
    if (one.startsWith("[")) return entry.attrs?.includes(one);
    return entry.tag === one;
  });
  return {
    closest(sel) { return chain.find((entry) => match(sel, entry)) || null; },
    card: { classList: { contains: (c) => (c === "pxd-item--empty" ? empty : false) } },
  };
}
const el = (tag, cls = [], attrs = []) => ({ tag, cls, attrs });

test("E2 view: only the card's own letters count as text, not refs, links, checkboxes, pictures or the header", () => {
  const card = el("div", ["pxd-item"]);
  const body = el("div", ["pxd-item__body"]);
  const str = el("div", ["pxd-item__string"]);
  const t1 = node([el("span"), str, body, card]);
  assert.equal(cardTextHit(t1, t1.card), true);
  const ref = node([el("span", ["rm-page-ref"]), str, body, card]);
  assert.equal(cardTextHit(ref, ref.card), false);
  const link = node([el("a"), str, body, card]);
  assert.equal(cardTextHit(link, link.card), false);
  const box = node([el("span", ["pxd-task-check"]), str, body, card]);
  assert.equal(cardTextHit(box, box.card), false);
  const head = node([el("div", ["pxd-item__header"]), card]);
  assert.equal(cardTextHit(head, head.card), false);
  const pad = node([body, card]);
  assert.equal(cardTextHit(pad, pad.card), false, "padding below the text is not text");
  const emptyPad = node([body, card], { empty: true });
  assert.equal(cardTextHit(emptyPad, emptyPad.card), true, "an empty card's body is where its text would be");
});

// ---------------------------------------------------------------- the real pointer sequence on a mounted board
function noteHost(rendered) {
  return {
    renderBlock(el2, uid) {
      rendered.push(uid);
      const doc = el2.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      el2.append(ta);
    },
  };
}
const press = (stub, target, type, extra = {}) => stub.dispatch(target, type, { clientX: 30, clientY: 30, pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, ...extra });
function click(stub, target, extra = {}) {
  press(stub, target, "pointerdown", { buttons: 1, detail: 1, ...extra });
  press(stub, target, "mousedown", { buttons: 1, ...extra });
  press(stub, target, "pointerup", { buttons: 0, ...extra });
  press(stub, target, "mouseup", { buttons: 0, ...extra });
  press(stub, target, "click", { buttons: 0, detail: 1, ...extra });
}
const cards = () => [{ uid: "cardTE001", string: "Tap me" }, { uid: "cardTE002", string: "Other", plexus: { ":x": 400, ":y": 0 } }];
const editing = (f, uid) => f.view.root.querySelector(`[data-uid=${uid}]`).classList.contains("pxd-item--editing");

test("E2 view: first click selects, a second click on the text edits; the following dblclick does not enter twice", async () => {
  const rendered = [];
  const f = mount({ cards: cards(), host: noteHost(rendered) });
  try {
    await show(f);
    const text = f.view.root.querySelector("[data-uid=cardTE001] .pxd-item__string");
    click(f.stub, text);
    await settleEdit(f.stub);
    assert.equal(editing(f, "cardTE001"), false, "one click selects");
    assert.equal(f.view.root.querySelector("[data-uid=cardTE001]").classList.contains("pxd-item--selected"), true);
    click(f.stub, text, { detail: 2 });
    assert.equal(editing(f, "cardTE001"), true, "the second click edits, before any dblclick");
    f.stub.dispatch(text, "dblclick", { clientX: 30, clientY: 30, detail: 2 });
    await settleEdit(f.stub);
    assert.equal(editing(f, "cardTE001"), true);
    assert.deepEqual(rendered, ["cardTE001"], "one editor mount: the double-click did not enter again");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E2 view: dragging the selected card moves it and does not edit; Shift-click keeps toggling selection", async () => {
  const f = mount({ cards: cards(), host: noteHost([]) });
  try {
    await show(f);
    const text = f.view.root.querySelector("[data-uid=cardTE001] .pxd-item__string");
    click(f.stub, text);
    press(f.stub, text, "pointerdown", { buttons: 1 });
    press(f.stub, f.stub.document, "pointermove", { buttons: 1, clientX: 60, clientY: 50 });
    press(f.stub, f.stub.document, "pointerup", { buttons: 0, clientX: 60, clientY: 50 });
    await settleEdit(f.stub);
    assert.equal(editing(f, "cardTE001"), false, "a drag is a move");
    assert.ok(f.mutations.some((m) => m[0] === "commitMove"), "the card moved");
    click(f.stub, text, { shiftKey: true });
    await settleEdit(f.stub);
    assert.equal(editing(f, "cardTE001"), false, "Shift-click on the selected card deselects it, never edits");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E2 view: with Edit with one click on (this device), the first click on a card's text edits it", async () => {
  const f = mount({ cards: cards(), host: noteHost([]) });
  try {
    f.stub.localStorage.setItem(ONE_CLICK_EDIT_KEY, "1");
    await show(f);
    const text = f.view.root.querySelector("[data-uid=cardTE002] .pxd-item__string");
    click(f.stub, text);
    await settleEdit(f.stub);
    assert.equal(editing(f, "cardTE002"), true);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E2 setting: Edit with one click is a Cards panel row stored on this device, off by default; no palette entry", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  assert.equal(readOneClickEdit(storage), false);
  writeOneClickEdit(true, storage);
  assert.equal(store.get(ONE_CLICK_EDIT_KEY), "1");
  assert.equal(readOneClickEdit(storage), true);
  writeOneClickEdit(false, storage);
  assert.equal(readOneClickEdit(storage), false);
  const panel = createSettingsPanel({ stats: {} });
  const ids = panel.settings.map((r) => r.id);
  const at = ids.indexOf(DEVICE_SETTING_IDS.oneClickEdit);
  assert.equal(Object.values(SETTING_IDS).includes("one-click-edit"), false, "not a synced extension setting");
  assert.ok(at > ids.indexOf("group-cards") && at < ids.indexOf("group-pdf-reader"), "in the Cards group");
  assert.equal(panel.settings[at].name, "Edit with one click");
  assert.equal(panel.settings[at].action.type, "reactComponent");
});

test("E2 css: the text cursor shows only where a click would edit; no :has()", () => {
  const css = readFileSync(new URL("../src/css/hepta-edit.css", import.meta.url), "utf8");
  assert.match(css, /\[data-pxd-single\] \.pxd-item--selected[^{]*\.pxd-item__string[^{]*\{\s*cursor: text/);
  assert.match(css, /\[data-pxd-one-click\] \.pxd-item[^{]*\{\s*cursor: text/);
  assert.doesNotMatch(css, /:has\(|pxd-atlas/);
});

test("E2 setting: Reset Plexus settings also turns Edit with one click off on this device", async () => {
  const { resetPlexusSettings } = await import("../src/settings.js");
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const stub = createDomStub();
  const restore = stub.install();
  try {
    writeOneClickEdit(true);
    assert.equal(readOneClickEdit(), true);
    await resetPlexusSettings();
    assert.equal(readOneClickEdit(), false);
  } finally {
    restore();
  }
});
