// Fix L3 F-L3-2: the label of an arrow whose end card sits in a nested board opened that board on the first click's
// release, so the double-click that edits the label never arrived. The reveal now waits out the double-click window.
import assert from "node:assert/strict";
import test from "node:test";

import { createInteractions } from "../src/view/interactions.js";

function harness() {
  const board = {
    items: new Map([["cardLR001", { uid: "cardLR001", type: "card" }]]),
    edges: new Map([["edgeLR001", { uid: "edgeLR001", from: "cardLR001", to: "cardLR009", homeTo: { cardUid: "brdLR0001" } }]]),
  };
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const ctl = createInteractions({
    actions: {
      board: () => board,
      rects: () => new Map([["cardLR001", { x: 0, y: 0, w: 200, h: 100 }]]),
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      size: () => ({ width: 1000, height: 800 }),
      onSelection: rec("onSelection"),
      onHover: rec("onHover"),
      setGesturing: rec("setGesturing"),
      cancelPreview: rec("cancelPreview"),
      revealBlockEnd: rec("revealBlockEnd"),
      editLabel: rec("editLabel"),
      editingUid: () => null,
    },
    settings: { get: () => undefined },
  });
  const label = { kind: "label", uid: "edgeLR001" };
  const ev = (type, extra = {}) => ({ type, screen: { x: 300, y: 50 }, world: { x: 300, y: 50 }, client: { x: 300, y: 50 }, target: label, button: 0, buttons: type === "pointerdown" ? 1 : 0, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  const named = (name) => calls.filter((c) => c[0] === name);
  return { ctl, ev, named };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("Fix L3 F-L3-2: one click on the label reveals the nested end, after the double-click window", async () => {
  const h = harness();
  h.ctl.handle(h.ev("pointerdown"));
  h.ctl.handle(h.ev("pointerup"));
  assert.equal(h.named("revealBlockEnd").length, 0, "not on the release");
  await sleep(380);
  assert.deepEqual(h.named("revealBlockEnd").map((c) => c.slice(1)), [["edgeLR001", "to"]]);
  assert.equal(h.ctl.getSelection().edge, "edgeLR001");
});

test("Fix L3 F-L3-2: a double-click on the label edits it and never reveals the end", async () => {
  const h = harness();
  h.ctl.handle(h.ev("pointerdown"));
  h.ctl.handle(h.ev("pointerup"));
  h.ctl.handle(h.ev("pointerdown", { detail: 2 }));
  h.ctl.handle(h.ev("pointerup", { detail: 2 }));
  h.ctl.handle(h.ev("dblclick", { detail: 2 }));
  await sleep(380);
  assert.equal(h.named("revealBlockEnd").length, 0);
  assert.deepEqual(h.named("editLabel").map((c) => c[1]), ["edgeLR001"]);
});

test("Fix L3 F-L3-2: a second click alone (no dblclick event) cancels the first click's reveal", async () => {
  const h = harness();
  h.ctl.handle(h.ev("pointerdown"));
  h.ctl.handle(h.ev("pointerup"));
  await sleep(100);
  h.ctl.handle(h.ev("pointerdown"));
  await sleep(380);
  assert.equal(h.named("revealBlockEnd").length, 0, "the first click's reveal was cancelled by the second press");
  h.ctl.handle(h.ev("pointerup"));
  await sleep(380);
  assert.equal(h.named("revealBlockEnd").length, 1, "the second click, on its own, reveals once");
});
