// R6 S2 (speed flag bodyAttrs): Plexus's page state on <body> is a data attribute, so opening a board never changes
// <body>'s class attribute. Live trace (Readwisenotes, a board opened over another full-screen board): the class change
// from applyFullscreenChrome met another extension's `[class*="zr"] …` rules and restyled all 12,003 elements of the
// document in one 136 ms recalc; on Roam's own route the same change plus syncBoardClass restyled 10,830.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkBigCeilings } from "../tools/live/big-board-budgets.mjs";

import { BODY_BOARD, BODY_COVER, BODY_FULLSCREEN, hasBodyState } from "../src/body-state.js";
import { noteSpeedFlags } from "../src/settings.js";
import { applyFullscreenChrome, holdFsCover } from "../src/view/fullscreen.js";
import { syncBoardClass } from "../src/view/roam-stack.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");

// Every change of <body>'s class attribute, counted at the classList and className writers.
function watchBodyClass(body) {
  let writes = 0;
  const seen = () => String(body.className);
  let last = seen();
  const note = () => { const now = seen(); if (now !== last) writes += 1; last = now; };
  const list = body.classList;
  for (const name of ["add", "remove", "toggle"]) {
    const orig = list[name].bind(list);
    list[name] = (...args) => { const r = orig(...args); note(); return r; };
  }
  return { writes: () => writes };
}

function stage() {
  const stub = createDomStub();
  const doc = stub.document;
  const app = doc.createElement("div");
  app.id = "app";
  doc.body.append(app);
  const mount = (name) => {
    const el = doc.createElement("div");
    el.className = `pxd-mount ${name}`;
    app.append(el);
    return el;
  };
  return { stub, doc, body: doc.body, mount };
}

test("bodyAttrs on: a board going full screen and back never changes <body>'s class attribute", () => {
  noteSpeedFlags("{}");
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = undefined;
  const { doc, body, mount } = stage();
  try {
    const watch = watchBodyClass(body);
    syncBoardClass(doc, true);
    const a = mount("a");
    const stop = applyFullscreenChrome(a, true, doc);
    assert.ok(hasBodyState(body, BODY_FULLSCREEN));
    assert.ok(body.hasAttribute(`data-${BODY_FULLSCREEN}`));
    assert.ok(body.hasAttribute(`data-${BODY_BOARD}`));
    assert.ok(hasBodyState(body, BODY_COVER));
    stop();
    applyFullscreenChrome(a, false, doc);
    syncBoardClass(doc, false);
    assert.equal(hasBodyState(body, BODY_FULLSCREEN), false);
    assert.equal(hasBodyState(body, BODY_COVER), false);
    assert.equal(hasBodyState(body, BODY_BOARD), false);
    assert.equal(watch.writes(), 0, "no class write on <body>");
    checkBigCeilings({ bodyClassWritesPerFullscreenOpen: watch.writes() });
  } finally {
    globalThis.ResizeObserver = prevRO;
  }
});

test("bodyAttrs on: a second board leaving full screen over one that stays keeps the page state and writes nothing", () => {
  noteSpeedFlags("{}");
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = undefined;
  const { doc, body, mount } = stage();
  try {
    const under = mount("under");
    applyFullscreenChrome(under, true, doc)();
    const top = mount("top");
    const writes = [];
    const orig = { set: body.setAttribute.bind(body), del: body.removeAttribute.bind(body) };
    body.setAttribute = (k, v) => { writes.push(["set", k]); orig.set(k, v); };
    body.removeAttribute = (k) => { writes.push(["del", k]); orig.del(k); };
    applyFullscreenChrome(top, true, doc)();
    applyFullscreenChrome(top, false, doc);
    assert.ok(hasBodyState(body, BODY_FULLSCREEN), "the board underneath is still full screen");
    assert.ok(hasBodyState(body, BODY_COVER), "and still covers the article");
    assert.deepEqual(writes, [], "no <body> write at all on the open or the close over it");
    applyFullscreenChrome(under, false, doc);
    assert.equal(hasBodyState(body, BODY_FULLSCREEN), false);
    holdFsCover(doc, false);
    assert.equal(hasBodyState(body, BODY_COVER), false);
  } finally {
    globalThis.ResizeObserver = prevRO;
  }
});

test("bodyAttrs off: the classes, as 3.55.0", () => {
  noteSpeedFlags(JSON.stringify({ bodyAttrs: false }));
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = undefined;
  const { doc, body, mount } = stage();
  try {
    syncBoardClass(doc, true);
    const a = mount("a");
    applyFullscreenChrome(a, true, doc)();
    assert.ok(body.classList.contains(BODY_BOARD));
    assert.ok(body.classList.contains(BODY_FULLSCREEN));
    assert.ok(body.classList.contains(BODY_COVER));
    assert.equal(body.hasAttribute(`data-${BODY_FULLSCREEN}`), false);
    // Two boards: the one leaving clears the class even though the other stays (3.55.0).
    const b = mount("b");
    applyFullscreenChrome(b, true, doc)();
    applyFullscreenChrome(b, false, doc);
    assert.equal(body.classList.contains(BODY_FULLSCREEN), false);
    syncBoardClass(doc, false);
    assert.equal(body.classList.contains(BODY_BOARD), false);
  } finally {
    noteSpeedFlags("{}");
    globalThis.ResizeObserver = prevRO;
  }
});

test("every page rule keyed on a <body> state class has the attribute form in the same rule", () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}");
  let checked = 0;
  for (const block of rules) {
    const head = block.slice(0, block.lastIndexOf("{")).split("{").pop();
    for (const name of [BODY_BOARD, BODY_FULLSCREEN, BODY_COVER]) {
      const classed = head.split(",").map((s) => s.trim()).filter((s) => s.includes(`body.${name}`));
      for (const sel of classed) {
        checked += 1;
        assert.ok(head.includes(sel.replace(`body.${name}`, `body[data-${name}]`)), sel);
      }
    }
  }
  assert.ok(checked >= 14, `checked ${checked}`);
});
