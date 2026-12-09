import assert from "node:assert/strict";
import test from "node:test";

import { BODY_FULLSCREEN, onBodyState, setBodyState } from "../src/body-state.js";
import { createCardChips } from "../src/cardchips.js";
import { createCardCache } from "../src/model/card-cache.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function box(doc, uid) {
  const container = doc.createElement("div");
  container.className = "roam-block-container";
  container.setAttribute("data-block-uid", uid);
  const kids = doc.createElement("div");
  kids.className = "rm-block-children";
  container.append(kids);
  return container;
}

function article(doc, cls) {
  const outer = doc.createElement("div");
  outer.className = cls;
  const page = doc.createElement("div");
  page.className = "roam-article";
  outer.append(page);
  doc.body.append(outer);
  return page;
}

test("coveredChips: blocks of a covered page get no chips until resume(), other pages get theirs at once", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const cache = createCardCache();
    cache.setBoard("b1", "S2 fixture", [{ uid: "c1", target: "under" }, { uid: "c2", target: "side" }]);
    let full = true;
    const chips = createCardChips({ doc, cache, covered: (page) => full && Boolean(page.closest?.(".roam-main")) });
    const main = article(doc, "roam-main");
    const side = article(doc, "sidebar-outline");
    const under = box(doc, "under");
    const beside = box(doc, "side");
    main.append(under);
    side.append(beside);
    chips.scan(doc.body);
    assert.equal(under.querySelectorAll(".pxd-cardchip").length, 0);
    assert.equal(beside.querySelectorAll(".pxd-cardchip").length, 1);
    assert.equal(chips.held(), true);
    full = false;
    chips.resume();
    assert.equal(under.querySelectorAll(".pxd-cardchip").length, 1);
    assert.equal(chips.held(), false);
    chips.dispose();
  } finally {
    restore();
  }
});

test("coveredChips: no covered option chips every block, as 3.55.0", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const cache = createCardCache();
    cache.setBoard("b1", "S2 fixture", [{ uid: "c1", target: "under" }]);
    const chips = createCardChips({ doc, cache });
    const main = article(doc, "roam-main");
    const under = box(doc, "under");
    main.append(under);
    chips.scan(doc.body);
    assert.equal(under.querySelectorAll(".pxd-cardchip").length, 1);
    assert.equal(chips.held(), false);
    chips.dispose();
  } finally {
    restore();
  }
});

test("onBodyState hears the full-screen state change once per change, not on a write of the same value", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const body = stub.document.body;
    const heard = [];
    const off = onBodyState(body, (name, on) => heard.push(`${name}:${on}`));
    setBodyState(body, BODY_FULLSCREEN, true);
    setBodyState(body, BODY_FULLSCREEN, true);
    setBodyState(body, BODY_FULLSCREEN, false);
    setBodyState(body, BODY_FULLSCREEN, false);
    assert.deepEqual(heard, [`${BODY_FULLSCREEN}:true`, `${BODY_FULLSCREEN}:false`]);
    off();
    setBodyState(body, BODY_FULLSCREEN, true);
    assert.equal(heard.length, 2);
  } finally {
    restore();
  }
});

