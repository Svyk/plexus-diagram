import { test } from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import * as sheetMod from "../src/view/command-sheet.js";

// R8 Q1: Escape from Roam's command palette leaves focus on <body> (Roam never gives it back), so after Cmd+P and
// Escape from the library search, a chip or a calendar day, keys went nowhere. The focus memory now gives focus back
// to the Plexus element it remembers when the palette closes on Escape.
function setup({ inPlexus = true } = {}) {
  const stub = createDomStub();
  const doc = stub.document;
  const panel = doc.createElement("div");
  panel.className = inPlexus ? "pxd-panel" : "roam-thing";
  const lib = doc.createElement("input");
  lib.className = inPlexus ? "pxd-panel__input" : "roam-input";
  panel.append(lib);
  const palette = doc.createElement("div");
  palette.className = "rm-command-palette";
  const pin = doc.createElement("input");
  pin.className = "palette-input";
  palette.append(pin);
  doc.body.append(panel, palette);
  const memory = typeof sheetMod.createFocusMemory === "function" ? sheetMod.createFocusMemory(doc) : null;
  const openPalette = () => {
    lib.focus();
    stub.dispatch(lib, "focusin", {});
    stub.dispatch(lib, "focusout", { relatedTarget: pin });
    pin.focus();
    stub.dispatch(pin, "focusin", {});
  };
  const closeBy = (key) => {
    stub.dispatch(pin, "keydown", { key });
    palette.remove();
    doc.activeElement = doc.body;
  };
  const active = () => (doc.activeElement === doc.body ? "BODY" : String(doc.activeElement?.className ?? "none"));
  return { stub, doc, lib, pin, memory, openPalette, closeBy, active };
}

test("R8 Q1: Escape from Roam's palette gives focus back to the library field", () => {
  const { stub, openPalette, closeBy, active } = setup();
  openPalette();
  closeBy("Escape");
  stub.flushTimers();
  assert.equal(active(), "pxd-panel__input");
});

test("R8 Q1: a palette command (Enter) leaves focus where Roam puts it", () => {
  const { stub, openPalette, closeBy, active } = setup();
  openPalette();
  closeBy("Enter");
  stub.flushTimers();
  assert.equal(active(), "BODY");
});

test("R8 Q1: an element outside Plexus is left to Roam", () => {
  const { stub, openPalette, closeBy, active } = setup({ inPlexus: false });
  openPalette();
  closeBy("Escape");
  stub.flushTimers();
  assert.equal(active(), "BODY");
});

test("R8 Q1: focus that has already moved on is not taken back", () => {
  const { stub, doc, openPalette, closeBy, active } = setup();
  openPalette();
  closeBy("Escape");
  const other = doc.createElement("button");
  other.className = "elsewhere";
  doc.body.append(other);
  other.focus();
  stub.flushTimers();
  assert.equal(active(), "elsewhere");
});

test("R8 Q1: dispose stops the Escape listener", () => {
  const { stub, memory, openPalette, closeBy, active } = setup();
  openPalette();
  memory?.dispose?.();
  closeBy("Escape");
  stub.flushTimers();
  assert.equal(active(), "BODY");
});
