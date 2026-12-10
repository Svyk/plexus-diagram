import { test } from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createCommandSheet } from "../src/view/command-sheet.js";

const entries = [
  ["Plexus Diagram: Enhance this diagram", () => {}],
  ["Plexus Diagram: Open the library", () => {}],
  ["Plexus Diagram: Copy board as text", () => {}],
];

function setup(opts = {}) {
  const stub = createDomStub();
  const doc = stub.document;
  const ta = doc.createElement("textarea");
  ta.className = "rm-block-input";
  doc.body.append(ta);
  if (!opts.noPrior) ta.focus();
  const runs = [];
  const sheet = createCommandSheet({ doc, entries, onRun: (label) => runs.push({ label, taFocused: doc.activeElement === ta }), ...opts.sheet?.(ta) });
  const keydown = (key, init = {}) => stub.dispatch(doc.activeElement, "keydown", { key, ...init });
  return { stub, doc, ta, sheet, keydown, runs };
}

test("R7 Q1: Escape gives focus back to the Roam block that had it before the sheet opened", () => {
  const { doc, ta, keydown } = setup();
  assert.ok(doc.activeElement !== ta, "the field takes focus while open");
  keydown("Escape");
  assert.equal(doc.querySelector(".pxd-commands"), null);
  assert.ok(doc.activeElement === ta, "focus is back on the block's textarea");
});

test("R7 Q1: when the element focused at open is gone, the fallback (the block in edit) gets focus", () => {
  const { doc, ta, keydown } = setup({ noPrior: true, sheet: (t) => ({ fallbackFocus: () => t }) });
  keydown("Escape");
  assert.ok(doc.activeElement === ta, "fallback element focused");
});

test("R7 Q1: running a row returns focus before the command runs, so the command can move it", () => {
  const { sheet, runs, keydown } = setup();
  sheet.field.value = "library";
  sheet.field.dispatchEvent?.({ type: "input" });
  keydown("Enter");
  assert.equal(runs.length, 1);
  assert.equal(runs[0].label, "Plexus Diagram: Open the library");
  assert.equal(runs[0].taFocused, true);
});

test("R7 Q1: Tab and Shift+Tab stay inside the sheet", () => {
  const { doc, ta, sheet, keydown } = setup();
  const rows = doc.querySelectorAll(".pxd-commands__row");
  assert.equal(rows.length, 3);
  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    const ev = keydown("Tab");
    assert.equal(ev.defaultPrevented, true);
    seen.push(doc.activeElement === sheet.field ? "field" : rows.indexOf(doc.activeElement));
  }
  assert.equal(seen.join(","), "0,1,2,field,0");
  keydown("Tab", { shiftKey: true });
  assert.equal(doc.activeElement === sheet.field, true, "Shift+Tab from the first row goes back to the field");
  keydown("Tab", { shiftKey: true });
  assert.equal(rows.indexOf(doc.activeElement), 2, "Shift+Tab from the field wraps to the last row");
  assert.ok(doc.activeElement !== ta);
});
