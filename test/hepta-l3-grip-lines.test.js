// Fix L3 D-L3-3: a bottom-grip drag on the card being edited kept the card's height but left its textarea one line
// high (29 px for 71 px of text). The settle after the gesture set the zoom again, and the zoom-1 counter-scale strips
// the textarea's height.
import assert from "node:assert/strict";
import test from "node:test";

import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

const LINE = 29;
const TEXT = 71;
function linesHost() {
  return {
    renderBlock(el, uid) {
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      // Three lines of text; one row unless an inline height or field-sizing: content says otherwise.
      const shown = () => (ta.style["field-sizing"] === "content" ? TEXT : parseFloat(ta.style.height) || LINE);
      Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => TEXT });
      Object.defineProperty(ta, "clientHeight", { configurable: true, get: shown });
      el.append(ta);
    },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const zoom of [1, 1.5]) {
  test(`Fix L3 D-L3-3: after a grip drag during edit the textarea keeps all its lines (zoom ${zoom})`, async () => {
    const f = mount({ cards: [{ uid: "cardGL001", string: "One\nTwo\nThree", plexus: { ":h": 80 } }], host: linesHost(), zoom });
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardGL001]");
      f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
      await settleEdit(f.stub);
      assert.equal(card.classList.contains("pxd-item--editing"), true);
      const ta = card.querySelector(".pxd-item__editor textarea");
      assert.ok(ta.clientHeight >= TEXT, `a plain edit shows every line (${ta.clientHeight})`);
      const grip = card.querySelector(".pxd-grip--bottom");
      const y = 80 * zoom;
      const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: 100 * zoom, clientY: y };
      f.stub.dispatch(grip, "pointerdown", { ...base, buttons: 1 });
      f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientY: y + 60 });
      f.stub.flushFrames();
      f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientY: y + 60 });
      await settleEdit(f.stub);
      await sleep(400);
      f.stub.flushFrames();
      await settleEdit(f.stub);
      assert.equal(card.classList.contains("pxd-item--editing"), true, "still editing");
      assert.equal(card.querySelector(".pxd-item__editor textarea"), ta, "the same textarea");
      assert.ok(f.mutations.some((m) => m[0] === "commitRects"), "the dragged height is written");
      assert.ok(ta.clientHeight >= TEXT, `the textarea keeps all its lines (${ta.clientHeight}, style ${ta.style.height})`);
    } finally {
      f.view.dispose();
      f.restore();
    }
  });
}
