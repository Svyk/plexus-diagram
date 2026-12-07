// Fix R3 must-fix 6: the arrow label pill (E4) and the crumb's name field (N5) own Escape before the board's Escape
// ladder. With a child focused in a card, Escape in either one leaves the focus where it is.
import assert from "node:assert/strict";
import test from "node:test";

import { crumbLabels, mount, realClick, show, testTree, tick } from "./fixtures/ux4-b.js";

const cards = [{ uid: "cardTT001", string: "This is a test", plexus: { ":kids": true, ":h": 260 }, children: testTree() }];

for (const [name, make] of [
  ["an arrow label pill", (doc) => { const s = doc.createElement("span"); s.className = "pxd-label pxd-label--editing"; s.tabIndex = 0; s.textContent = "label"; return s; }],
  ["the crumb's name field", (doc) => { const i = doc.createElement("input"); i.className = "pxd-crumb__field"; return i; }],
]) {
  test(`Fix R3: Escape in ${name} does not step out of a focused child`, async () => {
    const f = mount({ cards });
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardTT001]");
      realClick(f.stub, card.querySelector("[data-pxd-row=kidZ00001] .pxd-outline__bullet"));
      await show(f);
      const before = crumbLabels(card);
      assert.deepEqual(before, ["This is a test", "test", "Todd Zenger"], "a child is focused");
      const field = make(f.stub.document);
      f.view.root.append(field);
      field.focus();
      f.stub.dispatch(field, "keydown", { key: "Escape" });
      await tick();
      await show(f);
      assert.deepEqual(crumbLabels(card), before, "the focus stays on the child");
      assert.deepEqual(f.mutations, [], "nothing written");
      field.blur?.();
      field.remove();
      f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
      await show(f);
      assert.deepEqual(crumbLabels(card), ["This is a test", "test"], "control: Escape on the board steps out one level");
    } finally {
      f.view.dispose();
      f.restore();
    }
  });
}
