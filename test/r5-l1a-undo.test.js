// L1A-1: an edit exit must never record a phantom empty undo entry (before == after).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { settleEdit } from "./fixtures/ux4-b.js";
import { FLUSH_RECHECK_MS } from "../src/view/cards.js";

afterEach(() => resetSessions());

const WAIT = FLUSH_RECHECK_MS.reduce((a, b) => a + b, 0) + 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wraps fake.api.data.block.update + data.undo into a real Roam-style undo stack that records every
// data.block.update call (including no-op writes where before == after, as Roam does).
function attachUndoStack(fake) {
  const stack = [];
  const origUpdate = fake.api.data.block.update;
  fake.api.data.block.update = (arg) => {
    const uid = arg?.block?.uid;
    const prev = uid ? fake.api.data.pull("[:block/string :block/props]", [":block/uid", uid]) : null;
    const before = {
      string: prev?.[":block/string"],
      props: prev?.[":block/props"] ? JSON.stringify(prev[":block/props"]) : null,
    };
    const res = origUpdate(arg);
    const next = uid ? fake.api.data.pull("[:block/string :block/props]", [":block/uid", uid]) : null;
    const after = {
      string: next?.[":block/string"],
      props: next?.[":block/props"] ? JSON.stringify(next[":block/props"]) : null,
    };
    stack.push({
      uid,
      before,
      after,
      empty: before.string === after.string && before.props === after.props,
      restore: () => origUpdate({
        block: {
          uid,
          ...(before.string !== undefined ? { string: before.string } : {}),
          ...(before.props !== null ? { props: JSON.parse(before.props) } : {}),
        },
      }),
    });
    return res;
  };
  fake.api.data.undo = async () => {
    fake.calls.push(["undo"]);
    const top = stack.pop();
    if (top) await top.restore();
  };
  return stack;
}

test("L1A-1: host.updateString skips unchanged strings so no empty undo entry is recorded", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [{ uid: "c1", string: "Hello world", props: { plexus: { x: 40, y: 40, w: 240, h: 80 } } }],
  });
  const stack = attachUndoStack(fake);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  try {
    const writes0 = host.stats.writes;
    await host.updateString("c1", "Hello world");
    assert.equal(host.stats.writes, writes0, "unchanged string makes no write");
    assert.equal(stack.length, 0, "no empty undo entry recorded on Roam's stack");
    assert.equal(host.undoMark(), 0, "no entry pushed to Plexus undoLog");

    // A real change still writes once and records one non-empty undo step.
    await host.updateString("c1", "Hello world!");
    assert.equal(host.stats.writes, writes0 + 1);
    assert.equal(stack.length, 1);
    assert.equal(stack[0].empty, false);
  } finally {
    restore();
  }
});

test("L1A-1: host.updateString skips when Roam saves the same string while updateString waits on the write pacer", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [{ uid: "c1", string: "Start", props: { plexus: { x: 40, y: 40, w: 240, h: 80 } } }],
  });
  const stack = attachUndoStack(fake);
  let releasePace = null;
  let paceCalls = 0;
  const host = createHost({
    api: fake.api,
    storage: stub.localStorage,
    graph: "g",
    now: () => 1000,
    sleep: () => {
      paceCalls += 1;
      return new Promise((r) => { releasePace = r; });
    },
  });
  const origUpdate = fake.api.data.block.update;
  let first = true;
  fake.api.data.block.update = (arg) => {
    if (first) {
      first = false;
      throw new Error("mutation rate limit");
    }
    return origUpdate(arg);
  };
  try {
    const p = host.updateString("c1", "Typed text");
    await sleep(10);
    assert.ok(paceCalls > 0 && releasePace, "waiting on pacer retry");
    // Meanwhile Roam's own blur save lands the exact string.
    await origUpdate({ block: { uid: "c1", string: "Typed text" } });
    assert.equal(stack.length, 1, "Roam's own save recorded 1 step");
    assert.equal(stack[0].empty, false);
    releasePace();
    await p;
    assert.equal(stack.length, 1, "no duplicate empty undo entry after retry");
    assert.equal(stack.filter((e) => e.empty).length, 0);
  } finally {
    restore();
  }
});

test("L1A-1: type + Escape + Cmd+Z with layout growth takes 2 presses (layout, then text) and records zero empty undo entries", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "bd1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "Plain text", props: { plexus: { x: 40, y: 40, w: 240, h: 80, fixedH: false } } },
      { uid: "c2", string: "Below card", props: { plexus: { x: 40, y: 140, w: 240, h: 80, fixedH: false } } },
      { uid: "img1", string: "![](https://example.com/a.png)", props: { plexus: { x: 340, y: 40, w: 320, h: 240 } } },
    ],
  });
  const stack = attachUndoStack(fake);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  host.renderBlock = (el, uid) => {
    const doc = el.ownerDocument || stub.document;
    const ta = doc.createElement("textarea");
    ta.className = "rm-block__input";
    ta.id = `block-input-render-block-path-${uid}-uuid0001-${uid}`;
    ta.setSelectionRange = () => {};
    ta.value = host.blockString(uid) ?? "";
    const origBlur = ta.blur;
    ta.blur = () => {
      origBlur?.call(ta);
      const val = ta.value;
      setTimeout(() => {
        void fake.api.data.block.update({ block: { uid, string: val } });
      }, 20);
    };
    el.append(ta);
  };
  const session = acquireSession("bd1", { host, linkDelay: 0 });
  const container = stub.document.createElement("div");
  stub.document.body.append(container);
  stub.localStorage.setItem("plexus-diagram:vp:g:bd1", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const view = mountBoardView({ mount: container, session, host, settings: () => undefined });
  const flushView = async () => {
    stub.flushFrames();
    await sleep(0);
    stub.flushIdle();
    stub.flushFrames();
    await sleep(5);
    stub.flushIdle();
    stub.flushFrames();
  };
  try {
    await flushView();
    const card = view.root.querySelector("[data-uid=c1]");
    assert.ok(card, "c1 mounted");
    stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 60, clientY: 50 });
    await settleEdit(stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const editor = card.querySelector(".pxd-item__editor");
    Object.defineProperty(editor, "scrollHeight", { configurable: true, get: () => 180 });
    const body = card.querySelector(".pxd-item__body");
    Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => 200 });
    const ta = editor.querySelector("textarea");
    ta.focus?.();
    ta.value = "Plain text grown across several lines";
    stub.dispatch(ta, "input", {});
    stub.dispatch(stub.document, "keydown", { key: "Escape" });
    await sleep(WAIT);
    await settleEdit(stub);
    await flushView();

    assert.equal(stack.filter((e) => e.empty).length, 0, "no empty undo entries on Roam stack");
    assert.equal(fake.api.data.pull("[:block/string]", [":block/uid", "c1"])[":block/string"], "Plain text grown across several lines");
    const grownH = fake.api.data.pull("[:block/props]", [":block/uid", "c1"])[":block/props"][":plexus"][":h"];
    const pushedY = fake.api.data.pull("[:block/props]", [":block/uid", "c2"])[":block/props"][":plexus"][":y"];
    assert.ok(grownH > 80, `c1 grew (${grownH})`);
    assert.ok(pushedY > 140, `c2 pushed (${pushedY})`);

    // Press 1: restores layout only.
    await session.undo();
    assert.equal(fake.api.data.pull("[:block/props]", [":block/uid", "c1"])[":block/props"][":plexus"][":h"], 80, "press 1 restores c1 height");
    assert.equal(fake.api.data.pull("[:block/props]", [":block/uid", "c2"])[":block/props"][":plexus"][":y"], 140, "press 1 restores c2 y");
    assert.equal(fake.api.data.pull("[:block/string]", [":block/uid", "c1"])[":block/string"], "Plain text grown across several lines", "press 1 keeps text");

    // Press 2: restores text directly (no phantom empty step).
    await session.undo();
    assert.equal(fake.api.data.pull("[:block/string]", [":block/uid", "c1"])[":block/string"], "Plain text", "press 2 restores text");
  } finally {
    view.dispose();
    restore();
  }
});

test("L1A-1: type + Escape + Cmd+Z with no layout change takes 1 press and records zero empty undo entries", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "bd1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "Second plain card", props: { plexus: { x: 40, y: 40, w: 240, h: 80, fixedH: false } } },
    ],
  });
  const stack = attachUndoStack(fake);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  host.renderBlock = (el, uid) => {
    const doc = el.ownerDocument || stub.document;
    const ta = doc.createElement("textarea");
    ta.className = "rm-block__input";
    ta.id = `block-input-render-block-path-${uid}-uuid0002-${uid}`;
    ta.setSelectionRange = () => {};
    ta.value = host.blockString(uid) ?? "";
    const origBlur = ta.blur;
    ta.blur = () => {
      origBlur?.call(ta);
      const val = ta.value;
      setTimeout(() => { void fake.api.data.block.update({ block: { uid, string: val } }); }, 20);
    };
    el.append(ta);
  };
  const session = acquireSession("bd1", { host, linkDelay: 0 });
  const container = stub.document.createElement("div");
  stub.document.body.append(container);
  stub.localStorage.setItem("plexus-diagram:vp:g:bd1", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const view = mountBoardView({ mount: container, session, host, settings: () => undefined });
  const flushView = async () => {
    stub.flushFrames();
    await sleep(0);
    stub.flushIdle();
    stub.flushFrames();
    await sleep(5);
    stub.flushIdle();
    stub.flushFrames();
  };
  try {
    await flushView();
    const card = view.root.querySelector("[data-uid=c1]");
    stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 60, clientY: 50 });
    await settleEdit(stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const editor = card.querySelector(".pxd-item__editor");
    Object.defineProperty(editor, "scrollHeight", { configurable: true, get: () => 40 });
    const body = card.querySelector(".pxd-item__body");
    Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => 50 });
    const ta = editor.querySelector("textarea");
    ta.focus?.();
    ta.value = "Second plain card w";
    stub.dispatch(ta, "input", {});
    stub.dispatch(stub.document, "keydown", { key: "Escape" });
    await sleep(WAIT);
    await settleEdit(stub);
    await flushView();

    assert.equal(stack.length, 1, "exactly 1 Roam undo entry (the text save)");
    assert.equal(stack[0].empty, false);
    await session.undo();
    assert.equal(fake.api.data.pull("[:block/string]", [":block/uid", "c1"])[":block/string"], "Second plain card", "press 1 restores text");
  } finally {
    view.dispose();
    restore();
  }
});
