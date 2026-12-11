// R8 LA-f1: the board calls refreshMarks on every frame while its own search is active. A frame that moves only the
// camera flips no On board mark, so it asks the preview reader nothing, writes nothing into the foot and walks no
// rows beyond the mark loop, with the library open and with it closed. Made-up rows only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { PREVIEW_MAX_AGE } from "../src/host/library-preview.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const page = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });
const board = (uid, title) => ({ string: `((${uid}))`, text: title, kind: "board", label: "board" });

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  let clock = 5000;
  const timers = { later: () => () => {}, frame: () => () => {}, now: () => clock };
  const onBoard = new Set(["[[Beta]]"]);
  const requests = [];
  const preview = {
    request: (key, cb) => { requests.push(key); },
    peek: () => null,
    forget: () => {},
    cancel: () => {},
  };
  const on = {
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => true,
    saveNotOnBoard: () => {},
    preview,
  };
  const rows = [page("Alpha"), page("Beta"), page("Gamma"), board("brdLAf001", "Board one")];
  const host = { browse: () => ({ rows, queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, onBoard, requests, advance: (ms) => { clock += ms; } };
}

// Counts every write into the foot (text, display, attributes, class toggles) and every row walk over the list.
function spy(f) {
  const log = [];
  const foot = f.root.querySelector(".pxd-panel__libfoot");
  const nodes = [foot, foot.querySelector(".pxd-panel__libfoot-count"), foot.querySelector(".pxd-panel__libfoot-add")];
  for (const n of nodes) {
    const desc = Object.getOwnPropertyDescriptor(n, "textContent");
    if (desc) {
      Object.defineProperty(n, "textContent", {
        configurable: true,
        get: desc.get,
        set(v) { log.push(`text:${n.className}`); desc.set.call(n, v); },
      });
    }
    let d = n.style.display;
    Object.defineProperty(n.style, "display", { configurable: true, enumerable: true, get: () => d, set: (v) => { log.push(`display:${n.className}`); d = v; } });
    const sa = n.setAttribute.bind(n);
    n.setAttribute = (...a) => { log.push(`attr:${a[0]}`); return sa(...a); };
    const ct = n.classList.toggle.bind(n.classList);
    n.classList.toggle = (...a) => { log.push(`class:${a[0]}`); return ct(...a); };
  }
  const list = f.root.querySelector(".pxd-panel__list");
  let walks = 0;
  const qsa = list.querySelectorAll.bind(list);
  list.querySelectorAll = (...a) => { walks += 1; return qsa(...a); };
  return { log, walks: () => walks };
}

const footText = (f) => f.root.querySelector(".pxd-panel__libfoot-count").textContent;

for (const open of [true, false]) {
  test(`LA-f1: 60 camera-only frames with a board search and Not on this board on, library ${open ? "open" : "closed"}: no read, no foot write, no row walk`, async (t) => {
    const f = setup();
    t.after(f.restore);
    f.panel.open("search");
    await tick();
    assert.ok(f.root.querySelector(".pxd-panel__row--cell"), "the rows are there");
    f.panel.refreshMarks();
    assert.match(footText(f), /^3 results · 1 on this board hidden$/);
    if (!open) f.panel.close();
    await tick();
    f.requests.length = 0;
    const s = spy(f);
    for (let i = 0; i < 60; i += 1) { f.advance(16); f.panel.refreshMarks(); }
    assert.deepEqual(f.requests, [], "no preview reads");
    assert.deepEqual(s.log, [], "no foot writes");
    assert.equal(s.walks(), 0, "no row walk beyond the mark loop");
  });
}

test("LA-f1: a frame that flips a mark recounts the foot when the library is open, and only then", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.panel.refreshMarks();
  assert.match(footText(f), /^3 results · 1 on this board hidden$/);
  f.onBoard.add("[[Gamma]]");
  f.panel.refreshMarks();
  assert.match(footText(f), /^2 results · 2 on this board hidden$/);
  const s = spy(f);
  f.panel.refreshMarks();
  assert.deepEqual(s.log, [], "the same marks write nothing");
});

test("LA-f1: board rows follow on a structural refresh at most once per preview age, never on a camera frame", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.requests.length = 0;
  f.advance(PREVIEW_MAX_AGE + 1);
  f.panel.refreshMarks();
  assert.deepEqual(f.requests, [], "a camera frame does not follow");
  f.panel.refreshMarks({ structural: true });
  assert.deepEqual(f.requests, ["board:brdLAf001"], "a structural refresh follows once");
  f.panel.refreshMarks({ structural: true });
  f.advance(1000);
  f.panel.refreshMarks({ structural: true });
  assert.equal(f.requests.length, 1, "not again inside the preview age");
  f.advance(PREVIEW_MAX_AGE);
  f.panel.refreshMarks({ structural: true });
  assert.equal(f.requests.length, 1, "a row whose read is still pending is skipped");
});

test("LA-f1: the board marks a structural frame as structural", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /panel\.refreshMarks\(\{ structural: /, "renderFrame passes whether the frame changed the board");
});
