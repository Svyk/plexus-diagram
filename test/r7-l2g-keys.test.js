// R7 L2-g: keys and focus in the calendar after the live check of the merged build. Made-up pages only.
import assert from "node:assert/strict";
import test from "node:test";

import { mountLibraryCalendar } from "../src/view/library-calendar.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const D = (y, m, d) => new Date(y, m - 1, d);

function calFor() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const parent = doc.createElement("div");
  parent.className = "pxd-root";
  doc.body.append(parent);
  const cal = mountLibraryCalendar({
    doc,
    parent,
    timers: { later: () => () => {}, frame: () => () => {} },
    now: () => D(2026, 12, 9).getTime() + 13 * 3600e3,
    storage: null,
    reader: { peekMonth: () => null, readMonth: () => Promise.resolve(null), peekYear: () => null, readYear: () => Promise.resolve(null) },
    loadDay: () => ({ rows: [] }),
    pagesOnBoard: () => new Set(),
  });
  cal.show();
  const q = (sel) => parent.querySelector(sel);
  const key = (k, init = {}) => stub.window.dispatchEvent({ type: "keydown", key: k, target: doc.activeElement, ...init });
  const focusOn = (node) => { node.focus(); node.dispatchEvent({ type: "focusin" }); return node; };
  return { stub, restore, doc, cal, q, key, focusOn };
}

test("L2-g 1: a key the grid does not use is still the calendar's: the page does not scroll", (t) => {
  const f = calFor();
  t.after(() => { f.cal.dispose?.(); f.restore(); });
  f.focusOn(f.q(".pxd-lcal__grid"));
  for (const k of ["End", " ", "a", "Backspace"]) {
    const ev = f.key(k);
    assert.equal(ev.defaultPrevented, true, `${JSON.stringify(k)} is prevented`);
    assert.equal(ev.propagationStopped, true, `${JSON.stringify(k)} stays away from Roam`);
  }
  assert.equal(f.key("End", { shiftKey: true }).defaultPrevented, true, "Shift alone is no modifier");
});

test("L2-g 1: Tab, Shift+Tab and modified keys keep their default; a field in the calendar keeps its keys", (t) => {
  const f = calFor();
  t.after(() => { f.cal.dispose?.(); f.restore(); });
  f.focusOn(f.q(".pxd-lcal__grid"));
  assert.equal(f.key("Tab").defaultPrevented, false, "Tab leaves the grid");
  assert.equal(f.key("Tab", { shiftKey: true }).defaultPrevented, false, "Shift+Tab leaves the grid");
  assert.equal(f.key("End", { metaKey: true }).defaultPrevented, false, "Cmd+End");
  assert.equal(f.key("c", { ctrlKey: true }).defaultPrevented, false, "Ctrl+C");
  assert.equal(f.key("ArrowLeft", { altKey: true }).defaultPrevented, false, "Alt+Left");
  const cols = f.q(".pxd-lcal__cols");
  assert.equal(Boolean(cols), true, "the column field is there");
  f.focusOn(cols);
  for (const k of ["End", " ", "Home", "3"]) assert.equal(f.key(k).defaultPrevented, false, `the field keeps ${JSON.stringify(k)}`);
});

test("L2-g 2: Cmd+P and Ctrl+P pass through from the grid to Roam's palette", (t) => {
  const f = calFor();
  t.after(() => { f.cal.dispose?.(); f.restore(); });
  f.focusOn(f.q(".pxd-lcal__grid"));
  for (const init of [{ metaKey: true }, { ctrlKey: true }]) {
    const ev = f.key("p", init);
    assert.equal(ev.propagationStopped, false, "Roam sees it");
    assert.equal(ev.defaultPrevented, false, "nothing cancels it");
  }
  assert.equal(f.key("P", { metaKey: true }).propagationStopped, false, "a capital P too");
  assert.equal(f.key("p", { metaKey: true, shiftKey: true }).propagationStopped, true, "Cmd+Shift+P stays the calendar's");
});
