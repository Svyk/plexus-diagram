import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on: { loadTypes: () => [] } });
  panel.open?.("search");
  const seen = [];
  stub.document.addEventListener("keydown", (ev) => seen.push(`${ev.metaKey ? "meta+" : ""}${ev.ctrlKey ? "ctrl+" : ""}${ev.key}`));
  return { stub, restore, root, seen };
}

test("R7 Q1: Cmd+P and Ctrl+P in the library search reach Roam, so its command palette opens", () => {
  const f = setup();
  try {
    const input = f.root.querySelector(".pxd-panel__input");
    f.stub.dispatch(input, "keydown", { key: "p", metaKey: true });
    f.stub.dispatch(input, "keydown", { key: "p", ctrlKey: true });
    assert.deepEqual(f.seen, ["meta+p", "ctrl+p"]);
  } finally { f.restore(); }
});

test("R7 Q1: plain letters, Cmd+Z and Cmd+Shift+P in the library search stay in the panel", () => {
  const f = setup();
  try {
    const input = f.root.querySelector(".pxd-panel__input");
    f.stub.dispatch(input, "keydown", { key: "p" });
    f.stub.dispatch(input, "keydown", { key: "z", metaKey: true });
    f.stub.dispatch(input, "keydown", { key: "P", metaKey: true, shiftKey: true, altKey: true });
    f.stub.dispatch(input, "keydown", { key: "Escape" });
    assert.deepEqual(f.seen, []);
  } finally { f.restore(); }
});

test("R7 Q1: Cmd+P from a library row or button reaches Roam too", () => {
  const f = setup();
  try {
    const btn = f.root.querySelector(".pxd-panel button");
    assert.equal(Boolean(btn), true);
    f.stub.dispatch(btn, "keydown", { key: "p", metaKey: true });
    assert.deepEqual(f.seen, ["meta+p"]);
  } finally { f.restore(); }
});
