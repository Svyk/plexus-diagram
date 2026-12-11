// F1: Write to graph that finds the value already there says so, instead of "Written to the graph".
import test from "node:test";
import assert from "node:assert/strict";
import * as boardView from "../src/view/board-view.js";

test("F1: the Write to graph toast tells exists apart from a write", () => {
  const msg = boardView.writeToGraphMessage;
  assert.equal(typeof msg, "function");
  assert.equal(msg({ ok: true, reason: "appended" }), "Written to the graph");
  assert.equal(msg({ ok: true, reason: "created" }), "Written to the graph");
  assert.equal(msg({ ok: true, reason: "exists" }), "Already in the graph");
  assert.equal(msg({ ok: false, reason: "no-page" }), "Not written: no-page");
  assert.equal(msg(null), "Not written: unknown");
});
