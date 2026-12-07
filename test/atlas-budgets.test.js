import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { ATLAS_BUDGET_KEYS, BUDGETS_PATH, checkAtlasCeilings, lowerCeilings, readBudgets } from "../tools/live/perf-budgets.mjs";

// A host whose every method call is counted: the Atlas reads through listDiagramBlocks, pullDiagramRows, pullBoardTop …
function countingHost() {
  const calls = [];
  const writes = new Set(["createBlock", "updateProps", "moveBlock", "setOpen", "ensurePage", "updateBlock", "deleteBlock"]);
  const host = new Proxy({}, {
    get(_, name) {
      if (name === "then") return undefined;
      return (...args) => {
        calls.push(String(name));
        if (name === "listDiagramBlocks" || name === "pullDiagramRows" || name === "pullBoardMembers") return [];
        if (name === "scanDiagramUids") return Promise.resolve([]);
        return null;
      };
    },
  });
  return { host, calls, writes: () => calls.filter((c) => writes.has(c)).length };
}

function world() {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const content = doc.createElement("div");
  content.className = "roam-sidebar-content";
  const allPages = doc.createElement("div");
  allPages.className = "log-button rm-left-sidebar__all-pages";
  content.append(allPages);
  doc.body.append(content);
  const app = doc.createElement("div");
  app.id = "app";
  doc.body.append(app);
  const history = { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() { this.state = null; } };
  const counting = countingHost();
  return { stub, restore, doc, app, history, ...counting };
}

test("the atlas row of perf-budgets.json carries every section 2 ceiling", () => {
  const budgets = readBudgets();
  for (const key of ATLAS_BUDGET_KEYS) assert.equal(typeof budgets.atlas[key], "number", key);
  assert.equal(budgets.atlas.idleTimers, 0);
  assert.equal(budgets.atlas.idleListeners, 3);
  assert.equal(budgets.atlas.openColdScriptMs, 8);
  assert.equal(budgets.atlas.panFrameScriptMs, 4);
  assert.equal(budgets.atlas.searchKeyMs, 4);
});

test("checkAtlasCeilings throws above a ceiling and passes at it; the ratchet only lowers atlas numbers", () => {
  assert.throws(() => checkAtlasCeilings({ idleListeners: 4 }), /atlas\.idleListeners 4 > 3/);
  assert.throws(() => checkAtlasCeilings({ openReadsBeforePaint: 1 }), /over ceiling/);
  assert.throws(() => checkAtlasCeilings({ bogus: 0 }), /unknown key/);
  checkAtlasCeilings({ idleListeners: 3, openReadsBeforePaint: 0, openColdScriptMs: 8 });
  const dir = mkdtempSync(join(tmpdir(), "pxd-atlas-budget-"));
  try {
    const file = join(dir, "b.json");
    copyFileSync(BUDGETS_PATH, file);
    assert.throws(() => lowerCeilings({ atlas: { openTaskMs: 51 } }, file), /refuses to raise/);
    const res = lowerCeilings({ atlas: { openTaskMs: 40 } }, file);
    assert.equal(res.changed, true);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).atlas.openTaskMs, 40);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("measured on the real index and view: idle, cold open and unload stay inside the atlas ceilings", () => {
  const w = world();
  const warn = console.warn;
  try {
    const listeners0 = w.stub.listenerCount();
    const shell = createAtlasShell({
      doc: w.doc, win: w.stub.window, host: w.host, history: w.history, storage: w.stub.window.localStorage,
      graph: () => "G", settings: () => ({}), flags: () => ({ atlasMotion: false }), idle: () => () => {},
    });
    shell.load();
    shell.reconcile();
    const idle = {
      idleListeners: w.stub.listenerCount() - listeners0,
      idleTimers: w.stub.timers.size,
      idleReads: w.calls.length,
      idleObservers: [...(w.stub.observers || [])].filter((o) => o.active).length,
    };
    const nodes0 = w.doc.body.children.length;
    shell.open();
    const open = {
      openReadsBeforePaint: w.calls.length,
      openWrites: w.writes(),
    };
    assert.equal(shell.isOpen(), true);
    assert.ok(w.doc.body.children.length > nodes0, "the overlay is attached");
    shell.close();
    shell.dispose();
    const unload = {
      unloadNodes: w.doc.body.children.length - nodes0 + w.doc.querySelectorAll(".pxd-nav-diagrams").length,
      unloadListeners: w.stub.listenerCount() - listeners0,
    };
    checkAtlasCeilings({ ...idle, ...open, ...unload });
  } finally {
    console.warn = warn;
    w.restore();
  }
});
