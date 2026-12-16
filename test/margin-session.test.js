import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installMargin } from "../src/session-margin.js";
import { PIECES } from "../scripts/pieces.mjs";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";

function fakeSessionApi({ gone = false } = {}) {
  const g = createMarginGraph();
  const hooks = [];
  const api = {
    host: g.host,
    queue: fakeQueue(),
    passNames: () => new Set(["roam/meta"]),
    isGone: () => gone,
    emit: () => {},
    onDestroy: (fn) => hooks.push(fn),
  };
  return { g, api, hooks };
}

test("session.margin is null until ensureMargin builds it; the same one comes back; release and the session's end drop it", () => {
  const session = {};
  const { api, hooks } = fakeSessionApi();
  installMargin(session, api);
  assert.equal(session.margin, null);
  const m = session.ensureMargin();
  assert.ok(m && typeof m.read === "function" && typeof m.kitHost === "function");
  assert.equal(session.ensureMargin(), m);
  assert.equal(session.margin, m);
  session.releaseMargin();
  assert.equal(session.margin, null);
  const again = session.ensureMargin();
  assert.notEqual(again, m);
  for (const fn of hooks) fn();
  assert.equal(session.margin, null);
});

test("an ended session gives no margin", () => {
  const session = {};
  const { api } = fakeSessionApi({ gone: true });
  installMargin(session, api);
  assert.equal(session.ensureMargin(), null);
});

test("the API names the panes code against are all there", () => {
  const session = {};
  installMargin(session, fakeSessionApi().api);
  const m = session.ensureMargin();
  for (const name of ["read", "addNote", "link", "unlink", "relabel", "checkLabel", "labels", "watch", "open", "kitHost"]) {
    assert.equal(typeof m[name], "function", name);
  }
  assert.equal(typeof m.rev, "number");
});

test("the margin code loads with the reader piece, never in start code", () => {
  assert.ok(PIECES.read.includes("src/margin/"));
  const src = readFileSync("src/session-margin.js", "utf8");
  const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["./session.js", "./margin/index.js"]);
  // deploy/extension.js keeps pieces as deflated text: a string from the margin code is not in its plain start code.
  assert.ok(readFileSync("extension.js", "utf8").includes("[plexus margin] watch"), "the one-file bundle has the margin");
  assert.ok(!readFileSync("deploy/extension.js", "utf8").includes("[plexus margin] watch"), "the start code does not");
});
