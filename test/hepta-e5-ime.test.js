import assert from "node:assert/strict";
import test from "node:test";

import { editorKeyAction, isComposingKey } from "../src/view/editor-keys.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

test("E5: isComposingKey reads isComposing and the 229 keyCode", () => {
  assert.equal(isComposingKey({ key: "Enter", isComposing: true }), true);
  assert.equal(isComposingKey({ key: "Process", keyCode: 229 }), true);
  assert.equal(isComposingKey({ key: "Enter", keyCode: 13 }), false);
  assert.equal(isComposingKey(null), false);
});

test("E5: a composing key on the card's root is Roam's: no new line, no child, no card delete", () => {
  const base = { isRoot: true, value: "", selectionStart: 0, selectionEnd: 0, composing: true };
  assert.equal(editorKeyAction({ ...base, key: "Enter" }).type, "roam");
  assert.equal(editorKeyAction({ ...base, key: "Enter", shift: true }).type, "roam");
  assert.equal(editorKeyAction({ ...base, key: "Backspace", fresh: true }).type, "roam");
  assert.equal(editorKeyAction({ ...base, key: "Tab" }).type, "roam");
  // The same keys outside a composition keep today's actions.
  assert.equal(editorKeyAction({ ...base, composing: false, key: "Enter" }).type, "newline");
  assert.equal(editorKeyAction({ ...base, composing: false, key: "Backspace", fresh: true }).type, "delete-card");
});

function noteHost(rendered) {
  return {
    renderBlock(el, uid) {
      rendered.push(uid);
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.value = "";
      ta.selectionStart = 0;
      ta.selectionEnd = 0;
      ta.setSelectionRange = (a, b) => { ta.selectionStart = a; ta.selectionEnd = b; };
      el.append(ta);
    },
  };
}

async function openNote(f) {
  await show(f);
  const card = f.view.root.querySelector("[data-uid=cardIM001]");
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true);
  const ta = card.querySelector("textarea");
  assert.ok(ta, "the card's textarea");
  return { card, ta };
}

test("E5: composing Enter, Shift+Enter, Escape and Backspace in a card editor reach the IME untouched", async () => {
  const rendered = [];
  const f = mount({ cards: [{ uid: "cardIM001", string: "Note", plexus: { ":kids": true } }], host: noteHost(rendered) });
  try {
    const { card, ta } = await openNote(f);
    ta.value = "にほん";
    ta.selectionStart = ta.selectionEnd = 3;
    for (const init of [
      { key: "Enter", isComposing: true },
      { key: "Enter", shiftKey: true, isComposing: true },
      { key: "Process", keyCode: 229 },
      { key: "Backspace", isComposing: true },
      { key: "Escape", isComposing: true },
    ]) {
      const ev = f.stub.dispatch(ta, "keydown", init);
      assert.equal(ev.defaultPrevented, false, `${init.key} not prevented`);
      assert.equal(ev.propagationStopped, false, `${init.key} still reaches Roam`);
    }
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true, "a composing Escape does not end the edit");
    assert.equal(f.mutations.filter((m) => m[0] === "addCardChild").length, 0, "no child from a composing Shift+Enter");
    // Once the composition is over, Enter on the root is the board's newline again (Roam's handler is skipped).
    const plain = f.stub.dispatch(ta, "keydown", { key: "Enter" });
    assert.equal(plain.propagationStopped, true);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E5: a composing Enter does not commit a section rename; a plain Enter does", async () => {
  const f = mount({ cards: [{ uid: "sectIM001", string: "Ideas", plexus: { ":type": "section", ":w": 400, ":h": 300 } }] });
  try {
    await show(f);
    const sect = f.view.root.querySelector("[data-uid=sectIM001]");
    f.stub.dispatch(sect.querySelector(".pxd-section__title"), "dblclick", { clientX: 10, clientY: 5 });
    await show(f);
    const title = f.view.root.querySelector(".pxd-section__title--editing");
    assert.ok(title, "the section title is editable");
    title.textContent = "アイデア";
    const ime = f.stub.dispatch(title, "keydown", { key: "Enter", isComposing: true });
    assert.equal(ime.defaultPrevented, false);
    assert.ok(f.view.root.querySelector(".pxd-section__title--editing"), "still renaming");
    assert.equal(f.mutations.filter((m) => m[0] === "setString").length, 0);
    f.stub.dispatch(title, "keydown", { key: "Enter" });
    assert.equal(f.view.root.querySelector(".pxd-section__title--editing"), null);
    assert.deepEqual(f.mutations.filter((m) => m[0] === "setString").map((m) => m.slice(1)), [["sectIM001", "アイデア"]]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
