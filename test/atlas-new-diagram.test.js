// D9: the Atlas's New diagram button makes an Untitled v2 board as the last block of today's daily page and marks it
// enhanced. R6 N1-c: it stays in the map (no jump into the board); the new tile is selected with its name in edit.
import assert from "node:assert/strict";
import test from "node:test";

import { createLifecycle } from "../src/lifecycle.js";
import { installPlexusDiagram } from "../src/feature.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("D9: New diagram creates the board on today's daily page with plexus v2, marks it enhanced, and stays in the map", async () => {
  const dom = createDomStub();
  const restore = dom.install();
  const lifecycle = createLifecycle();
  const calls = [];
  const saved = new Map();
  try {
    dom.document.head = dom.document.createElement("head");
    dom.window.history = { state: null, pushState(st) { this.state = st; }, replaceState(st) { this.state = st; }, back() { this.state = null; } };
    const app = dom.document.createElement("div");
    app.id = "app";
    dom.document.body.append(app);
    const extensionAPI = {
      settings: { get: () => null },
      ui: {
        commandPalette: { addCommand: async () => {}, removeCommand: async () => {} },
        blockContextMenu: { addCommand: async () => {}, removeCommand: async () => {} },
      },
      platform: { isMobile: () => false },
    };
    const host = {
      blockString: () => null,
      pageUid: () => null,
      getFile: async () => null,
      generateUid: () => "newBoard01",
      ensurePage: async (title) => { calls.push(["ensurePage", title]); return "12-06-2026"; },
      createBlock: async (args) => { calls.push(["createBlock", args]); },
      openBlock: async (uid) => { calls.push(["openBlock", uid]); },
      listDiagramBlocks: () => [],
      pullDiagramRows: () => [],
    };
    const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, String(v)); } };
    await installPlexusDiagram({ extensionAPI, lifecycle, host, acquireSession: () => null, storage, mountView: () => ({ dispose() {} }) });
    const shell = dom.window.__plexusDiagram.atlas();
    shell.open();
    assert.equal(shell.isOpen(), true);
    const newBtn = dom.document.querySelector(".pxd-atlas__new");
    assert.ok(newBtn, "the toolbar has New diagram");
    dom.dispatch(newBtn, "click", { button: 0 });
    for (let i = 0; i < 6; i += 1) await tick();

    assert.deepEqual(calls[0], ["ensurePage", dailyPageTitle(new Date())]);
    const create = calls.find((c) => c[0] === "createBlock")?.[1];
    assert.ok(create, "one block created");
    assert.equal(calls.filter((c) => c[0] === "createBlock").length, 1);
    assert.equal(create.parentUid, "12-06-2026");
    assert.equal(create.order, "last");
    assert.equal(create.uid, "newBoard01");
    assert.deepEqual(create.props, { plexus: { v: 2 } });
    assert.match(create.string, /^\{\{\[\[diagram\]\]:/);
    const cached = [...saved.values()].some((v) => v.includes("newBoard01"));
    const guarded = [...dom.document.head.querySelectorAll("style")].some((s) => String(s.textContent).includes("newBoard01"));
    assert.ok(cached || guarded, "marked enhanced");
    assert.deepEqual(calls.filter((c) => c[0] === "openBlock"), [], "R6 N1-c: no jump into the new board");
    assert.equal(shell.isOpen(), true, "the map stays open");
    assert.equal(shell.takeForcedFullscreen("newBoard01"), false, "nothing waits to force full screen");
  } finally {
    await lifecycle.dispose();
    restore();
  }
});

test("levels section 7: New diagram in a level makes the board on that level's page, made first; the index learns the page; R6 N1-c: its name is typed in place, one write", async () => {
  const dom = createDomStub();
  const restore = dom.install();
  const lifecycle = createLifecycle();
  const calls = [];
  try {
    dom.document.head = dom.document.createElement("head");
    dom.window.history = { state: null, pushState(st) { this.state = st; }, replaceState(st) { this.state = st; }, back() { this.state = null; }, go() { this.state = null; } };
    const app = dom.document.createElement("div");
    app.id = "app";
    dom.document.body.append(app);
    const extensionAPI = {
      settings: { get: () => null },
      ui: {
        commandPalette: { addCommand: async () => {}, removeCommand: async () => {} },
        blockContextMenu: { addCommand: async () => {}, removeCommand: async () => {} },
      },
      platform: { isMobile: () => false },
    };
    const made = new Map();
    const rowOf = (uid) => {
      const b = made.get(uid);
      return { ":block/uid": uid, ":block/string": b.string, ":block/props": b.props, ":block/order": 0, ":block/_children": [{ ":block/uid": "alphaPg01", ":node/title": "Projects/Alpha" }] };
    };
    const host = {
      blockString: (uid) => made.get(uid)?.string ?? null,
      pageUid: (title) => { calls.push(["pageUid", title]); return null; },
      getFile: async () => null,
      generateUid: () => "newBoard02",
      ensurePage: async (title) => { calls.push(["ensurePage", title]); return "alphaPg01"; },
      createBlock: async (args) => { calls.push(["createBlock", args]); made.set(args.uid, { string: args.string, props: args.props }); },
      updateString: async (uid, string) => { calls.push(["updateString", uid, string]); made.get(uid).string = string; },
      openBlock: async (uid) => { calls.push(["openBlock", uid]); },
      listDiagramBlocks: () => [...made.keys()].map(rowOf),
      pullDiagramRows: (uids) => uids.filter((u) => made.has(u)).map(rowOf),
    };
    const storage = { getItem: () => null, setItem: () => {} };
    await installPlexusDiagram({ extensionAPI, lifecycle, host, acquireSession: () => null, storage, mountView: () => ({ dispose() {} }) });
    const shell = dom.window.__plexusDiagram.atlas();
    shell.open();
    shell.route.setLevel("Projects/Alpha");
    assert.equal(shell.view().level(), "Projects/Alpha");
    const newBtn = dom.document.querySelector(".pxd-atlas__new");
    dom.dispatch(newBtn, "click", { button: 0 });
    for (let i = 0; i < 6; i += 1) await tick();
    assert.deepEqual(calls.filter((c) => c[0] === "ensurePage"), [["ensurePage", "Projects/Alpha"]]);
    const create = calls.find((c) => c[0] === "createBlock")?.[1];
    assert.equal(create.parentUid, "alphaPg01");
    assert.equal(create.order, "last");
    assert.ok(shell.index().created().has("Projects/Alpha"), "the page it made is noted as made this session");
    assert.deepEqual(calls.filter((c) => c[0] === "openBlock"), [], "R6 N1-c: no jump");
    const field = dom.document.querySelector(".pxd-atlas__rename");
    assert.ok(field, "the new tile's name is in edit");
    field.value = "Seed plan";
    dom.dispatch(field, "keydown", { key: "Enter" });
    for (let i = 0; i < 6; i += 1) await tick();
    const writes = calls.filter((c) => c[0] === "updateString");
    assert.equal(writes.length, 1, "one write");
    assert.equal(writes[0][1], "newBoard02");
    assert.match(writes[0][2], /^\{\{\[\[diagram\]\]:/);
    assert.match(writes[0][2], /Seed plan/);
    assert.equal(calls.filter((c) => c[0] === "createBlock").length, 1);
  } finally {
    await lifecycle.dispose();
    restore();
  }
});
