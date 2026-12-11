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

// R8 Q1-b: the Escape listener lives only while Roam's palette has the focus, on the window in the capture phase
// (a session-long document keydown listener broke the command sheet's listener counts), and the map root is
// recognised by `.pxd-tokens`, because start code must not spell the Atlas class prefix.
const keyListeners = (stub) => ({
  doc: stub.document.listeners.get("keydown")?.size || 0,
  win: [...(stub.window.listeners.get("keydown")?.values() || [])].map((entry) => entry.capture),
});

test("R8 Q1-b: no keydown listener before the palette takes focus, one on the window capture phase while it has it, none after the Escape", () => {
  const { stub, openPalette, closeBy, active } = setup();
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [] });
  openPalette();
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [true] });
  closeBy("Escape");
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [] });
  stub.flushTimers();
  assert.equal(active(), "pxd-panel__input");
});

test("R8 Q1-b: no listener for a palette opened from outside Plexus; focus that enters anything else and dispose drop it", () => {
  const outside = setup({ inPlexus: false });
  outside.openPalette();
  assert.deepEqual(keyListeners(outside.stub), { doc: 0, win: [] });

  const { stub, doc, memory, openPalette } = setup();
  openPalette();
  const other = doc.createElement("button");
  other.className = "elsewhere";
  doc.body.append(other);
  other.focus();
  stub.dispatch(other, "focusin", {});
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [] });
  openPalette();
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [true] });
  memory.dispose();
  assert.deepEqual(keyListeners(stub), { doc: 0, win: [] });
});

test("R8 Q1-b: the map root (.pxd-tokens) gets focus back; the source never spells the Atlas class prefix", async () => {
  const stub = createDomStub();
  const doc = stub.document;
  const map = doc.createElement("div");
  map.className = "pxd-tokens";
  const tile = doc.createElement("button");
  tile.className = "map-tile";
  map.append(tile);
  const palette = doc.createElement("div");
  palette.className = "rm-command-palette";
  const pin = doc.createElement("input");
  palette.append(pin);
  doc.body.append(map, palette);
  sheetMod.createFocusMemory(doc);
  tile.focus();
  stub.dispatch(tile, "focusin", {});
  pin.focus();
  stub.dispatch(pin, "focusin", {});
  stub.dispatch(pin, "keydown", { key: "Escape" });
  palette.remove();
  doc.activeElement = doc.body;
  stub.flushTimers();
  assert.equal(doc.activeElement === tile, true);
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/view/command-sheet.js", import.meta.url), "utf8");
  assert.equal(src.includes("pxd-atlas"), false);
});
