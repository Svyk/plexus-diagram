import { test } from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import * as sheetMod from "../src/view/command-sheet.js";

function setup() {
  const stub = createDomStub();
  const doc = stub.document;
  const lib = doc.createElement("input");
  lib.className = "pxd-panel__input";
  const palette = doc.createElement("div");
  palette.className = "rm-command-palette";
  const pin = doc.createElement("input");
  pin.className = "palette-input";
  palette.append(pin);
  doc.body.append(lib, palette);
  const memory = typeof sheetMod.createFocusMemory === "function" ? sheetMod.createFocusMemory(doc) : null;
  const name = () => String(memory?.last?.()?.className ?? "none");
  return { stub, doc, lib, pin, memory, name };
}

test("R7 Q1: the focus memory keeps the library field while Roam's palette has focus", () => {
  const { stub, lib, pin, name } = setup();
  stub.dispatch(lib, "focusin", {});
  stub.dispatch(lib, "focusout", { relatedTarget: pin });
  stub.dispatch(pin, "focusin", {});
  assert.equal(name(), "pxd-panel__input");
});

test("R7 Q1: focus that leaves for nowhere (a click on the page) clears the memory", () => {
  const { stub, lib, name } = setup();
  stub.dispatch(lib, "focusin", {});
  stub.dispatch(lib, "focusout", { relatedTarget: null });
  assert.equal(name(), "none");
});

test("R7 Q1: a removed element is not given back, and dispose stops listening", () => {
  const { stub, doc, lib, memory, name } = setup();
  stub.dispatch(lib, "focusin", {});
  lib.remove();
  assert.equal(name(), "none");
  const other = doc.createElement("button");
  other.className = "other";
  doc.body.append(other);
  memory?.dispose?.();
  stub.dispatch(other, "focusin", {});
  assert.equal(name(), "none");
});
