// Wave 4 (W4-B): Shift+Enter kept the typing, the edit line-height matches the rest line-height off zoom 1,
// exitEdit stores typing Roam had not saved yet, the editor reports ready before Roam's hydrate wait, an empty
// card drops "Empty card" at once, and the overview canvas tier attaches no card shell over the canvas.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { applyEditorCounterScale, editorCounterScale, REST_LINE } from "../src/view/editor-scale.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { mountBig, settledIn, tick } from "./fixtures/big-mount.js";
import "../src/session-clip.js";

afterEach(() => resetSessions());

// ---- session.addCardChild(id, { string }) ----

const card = (uid, string, x, y, w = 240, h = 100, extra = {}, children = []) => ({
  uid, string, props: { plexus: { x, y, w, h, ...extra } }, children,
});
function setup(children) {
  const fake = createFakeRoam({ echoDelay: 5 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children });
  const session = acquireSession("b1", { host, settings: null, linkDelay: 0 });
  fake.clearLog();
  return { fake, host, session };
}
const writes = (fake) => fake.writesLog().map((e) => e[0]);

test("W4: addCardChild with the editor's string saves it in the same transaction, before the child", async () => {
  const { fake, session } = setup([card("X", "", 10, 20)]);
  const child = await session.addCardChild("X", { string: "this is a test " });
  assert.equal(fake.block("X").string, "this is a test ", "the typing Roam had not saved is kept");
  assert.equal(fake.block(child).parent, "X");
  assert.equal(fake.block(child).string, "");
  const log = fake.writesLog();
  const at = (pred) => log.findIndex(pred);
  const stringAt = at((e) => JSON.stringify(e).includes("this is a test "));
  const createAt = at((e) => JSON.stringify(e).includes(child));
  assert.ok(stringAt >= 0 && createAt >= 0 && stringAt < createAt, `string before create (${JSON.stringify(log)})`);
  await session.undo();
  assert.equal(fake.block(child), null, "one undo removes the child");
});

test("W4: addCardChild without opts, or with the stored string, writes no string", async () => {
  const { fake, session } = setup([card("X", "note", 10, 20), card("Y", "kept", 300, 20)]);
  const child = await session.addCardChild("X");
  assert.equal(fake.block("X").string, "note");
  assert.equal(fake.block(child).parent, "X");
  assert.equal(JSON.stringify(fake.writesLog()).includes('"note"'), false, "1-arg call writes no string");
  fake.clearLog();
  const other = await session.addCardChild("Y", { string: "kept" });
  assert.equal(fake.block("Y").string, "kept");
  assert.equal(fake.block(other).parent, "Y");
  assert.equal(JSON.stringify(fake.writesLog()).includes('"kept"'), false, "an unchanged string is not written again");
  fake.clearLog();
  const third = await session.addCardChild("Y", { string: undefined });
  assert.equal(fake.block(third).parent, "Y");
  assert.ok(writes(fake).length > 0);
});

test("W4: on a block card the editor's string goes to the referenced block", async () => {
  const { fake, session } = setup([card("X", "((target01))", 10, 20)]);
  fake.seedPage({ title: "Target", uid: "pgtarget", children: [{ uid: "target01", string: "the block" }] });
  const child = await session.addCardChild("X", { string: "the block, edited" });
  assert.equal(fake.block("target01").string, "the block, edited");
  assert.equal(fake.block("X").string, "((target01))", "the card block keeps its ref");
  assert.equal(fake.block(child).parent, "target01");
});

// ---- line ratio ----

test("W4: the editor counter-scale takes the rest line ratio; the default stays 1.4", () => {
  for (const z of [0.54, 0.75, 0.88]) {
    assert.equal(editorCounterScale(z, 14).linePx, 14 * REST_LINE * z);
    assert.equal(editorCounterScale(z, 14, undefined).linePx, 14 * REST_LINE * z);
    assert.equal(editorCounterScale(z, 14, 1.5).linePx, 14 * 1.5 * z, `outline card at ${z}`);
    assert.equal(editorCounterScale(z, 14, 0).linePx, 14 * REST_LINE * z, "a bad ratio falls back");
    assert.equal(editorCounterScale(z, 14, Number.NaN).linePx, 14 * REST_LINE * z);
  }
  assert.equal(editorCounterScale(1, 14, 1.5), null, "zoom 1 leaves the CSS line-height alone");
  // 88%: the rest row is 14px / 21px (1.5), 18.48 screen px. The editor matches it, not 17.248.
  assert.ok(Math.abs(editorCounterScale(0.88, 14, 1.5).linePx - 18.48) < 1e-9);
});

test("W4: applyEditorCounterScale paints the rest line ratio on the textarea", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const body = doc.createElement("div");
    const editor = doc.createElement("div");
    const ta = doc.createElement("textarea");
    editor.append(ta);
    body.append(editor);
    assert.equal(applyEditorCounterScale(editor, 0.88, 14, true, 1.5), true);
    assert.ok(Math.abs(parseFloat(ta.style["line-height"]) - 18.48) < 1e-9);
    applyEditorCounterScale(editor, 0.54, 14, true);
    assert.ok(Math.abs(parseFloat(ta.style["line-height"]) - 14 * 1.4 * 0.54) < 1e-9);
    applyEditorCounterScale(editor, 1, 14, true, 1.5);
    assert.equal(ta.style["line-height"] || "", "");
  } finally { restore(); }
});

// ---- cards.js edit: harness ----

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});
const NOTE = { ":x": 0, ":y": 0, ":w": 210, ":h": 80 };
const EMPTY = { ":x": 240, ":y": 0, ":w": 210, ":h": 80 };
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };

function harness({ withChild = false, theme = null, renderBlock = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  if (theme) Object.assign(stub.theme, theme);
  const doc = stub.document;
  const store = new Map([["nt0000001", "Alpha"], ["em0000001", ""], ["kidAAAA01", "child one"]]);
  const updates = [];
  const inputs = [];
  const host = {
    renderString(node, string) { node.textContent = string; },
    unmount() {},
    renderBlock: renderBlock || ((el, uid) => {
      const block = doc.createElement("div");
      block.id = uid;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-win01-body-outline-board0001-${uid}`;
      ta.value = store.get(uid) ?? "";
      ta.setSelectionRange = (start, end) => { ta.selectionStart = start; ta.selectionEnd = end; };
      block.append(ta);
      inputs.push(ta);
      if (withChild) {
        const kids = doc.createElement("div");
        kids.className = "rm-block-children";
        const kid = doc.createElement("div");
        kid.id = "kidAAAA01";
        const cta = doc.createElement("textarea");
        cta.className = "rm-block__input";
        cta.value = store.get("kidAAAA01");
        kid.append(cta);
        kids.append(kid);
        block.append(kids);
        inputs.push(cta);
      }
      el.append(block);
    }),
    blockString: (uid) => (store.has(uid) ? store.get(uid) : null),
    updateString(uid, string) { updates.push([uid, string]); store.set(uid, string); return Promise.resolve(); },
    pullTree: () => [],
    pullBoard: () => null,
    pageUid: (t) => `uid-${t}`,
    openBlock() {},
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: {} },
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, bt: { available: () => true } });
  const board = buildBoard(rawBoard([
    blk("nt0000001", "Alpha", NOTE, 0),
    blk("em0000001", "", EMPTY, 1),
  ]));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  flush();
  return { stub, doc, r, store, updates, inputs, shell: (uid) => r.shellOf(uid), done() { r.dispose(); restore(); } };
}

async function settle(h, promise) {
  let done = false;
  let value;
  promise.then((v) => { done = true; value = v; });
  for (let i = 0; i < 80 && !done; i += 1) {
    h.stub.flushFrames();
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
  assert.equal(done, true);
  return value;
}

const type = (h, ta, value) => {
  ta.value = value;
  h.stub.dispatch(ta, "input", { inputType: "insertText" });
};

// ---- exitEdit flush ----

test("W4: exitEdit blurs the editor and stores typing Roam had not saved yet", async () => {
  const h = harness();
  try {
    h.store.set("em0000001", "");
    assert.equal(await settle(h, h.r.enterEdit("em0000001")), true);
    const ta = h.shell("em0000001").querySelector(".pxd-item__editor textarea");
    assert.ok(ta);
    type(h, ta, "this is a test ");
    assert.equal(h.store.get("em0000001"), "", "Roam's debounce has not saved");
    let blurred = false;
    const blur = ta.blur;
    ta.blur = () => { blurred = true; blur.call(ta); };
    await h.r.exitEdit({ silent: true });
    assert.equal(blurred, true, "Roam gets its blur first");
    assert.deepEqual(h.updates, [["em0000001", "this is a test "]]);
  } finally { h.done(); }
});

test("W4: exitEdit writes nothing when no input happened, even with an empty stub textarea", async () => {
  const h = harness();
  try {
    assert.equal(await settle(h, h.r.enterEdit("nt0000001")), true);
    const ta = h.shell("nt0000001").querySelector(".pxd-item__editor textarea");
    ta.value = "";
    await h.r.exitEdit();
    assert.deepEqual(h.updates, []);
    assert.equal(h.store.get("nt0000001"), "Alpha");
  } finally { h.done(); }
});

test("W4: exitEdit does not write again when Roam saved on blur", async () => {
  const h = harness();
  try {
    assert.equal(await settle(h, h.r.enterEdit("nt0000001")), true);
    const ta = h.shell("nt0000001").querySelector(".pxd-item__editor textarea");
    type(h, ta, "Alpha beta");
    const blur = ta.blur;
    ta.blur = () => { h.store.set("nt0000001", ta.value); blur.call(ta); };
    await h.r.exitEdit({ silent: true });
    assert.deepEqual(h.updates, []);
    assert.equal(h.store.get("nt0000001"), "Alpha beta");
  } finally { h.done(); }
});

test("W4: exitEdit stores a cleared block, and a child's typing goes to the child, not the card", async () => {
  const h = harness({ withChild: true });
  try {
    assert.equal(await settle(h, h.r.enterEdit("nt0000001")), true);
    const editor = h.shell("nt0000001").querySelector(".pxd-item__editor");
    const cta = editor.querySelector(".rm-block-children textarea");
    type(h, cta, "child two");
    const ta = editor.querySelector("textarea");
    type(h, ta, "");
    await h.r.exitEdit();
    assert.deepEqual(h.updates.slice().sort(), [["kidAAAA01", "child two"], ["nt0000001", ""]]);
  } finally { h.done(); }
});

test("W4: disposing the board mid-edit stores the typing and removes the input listener", async () => {
  const h = harness();
  try {
    assert.equal(await settle(h, h.r.enterEdit("em0000001")), true);
    const editor = h.shell("em0000001").querySelector(".pxd-item__editor");
    type(h, editor.querySelector("textarea"), "typed then closed");
    const before = h.stub.listenerCount();
    h.r.dispose();
    assert.deepEqual(h.updates, [["em0000001", "typed then closed"]]);
    assert.ok(h.stub.listenerCount() < before);
    assert.equal(editor.listeners?.get?.("input")?.size || 0, 0);
  } finally { h.done(); }
});

// ---- enterEdit: onReady and the empty card ----

test("W4: enterEdit calls onReady with the focused input before Roam's hydrate wait ends", async () => {
  const h = harness();
  try {
    let readyWith = null;
    let resolved = false;
    const p = h.r.enterEdit("nt0000001", { onReady: (input) => { readyWith = input; } });
    p.then(() => { resolved = true; });
    for (let i = 0; i < 6 && !readyWith; i += 1) {
      await null;
      await new Promise((r) => setTimeout(r, 0));
    }
    assert.ok(readyWith, "onReady ran");
    assert.equal(String(readyWith.tagName).toLowerCase(), "textarea");
    assert.equal(resolved, false, "enterEdit is still in the hydrate wait");
    assert.equal(await settle(h, p), true);
    let calls = 0;
    await h.r.exitEdit({ silent: true });
    assert.equal(await settle(h, h.r.enterEdit("nt0000001", { onReady: () => { calls += 1; } })), true);
    assert.equal(calls, 1, "once per edit");
  } finally { h.done(); }
});

test("W4: an empty card drops 'Empty card' at once; a card with text keeps the cross-fade", async () => {
  const h = harness();
  try {
    const empty = h.shell("em0000001");
    assert.ok(empty.querySelector(".pxd-item__placeholder"), "the rest card shows Empty card");
    const p = h.r.enterEdit("em0000001");
    assert.equal(empty.classList.contains("pxd-item--xfade"), false);
    assert.equal(empty.querySelector(".pxd-item__placeholder"), null, "no Empty card under the caret");
    assert.equal(await settle(h, p), true);
    await h.r.exitEdit({ silent: true });

    const note = h.shell("nt0000001");
    const q = h.r.enterEdit("nt0000001");
    assert.equal(note.classList.contains("pxd-item--xfade"), true, "text cards keep the 80 ms cross-fade");
    assert.ok(note.querySelector(".pxd-item__ghost"));
    assert.equal(await settle(h, q), true);
  } finally { h.done(); }
});

test("W4: an outline card's editor takes the rest line ratio (--pxd-ol-lh), read once at edit start", async () => {
  const h = harness({ theme: { "font-size": "14px", "--pxd-ol-lh": "1.5" } });
  try {
    h.r.setZoom(0.88);
    assert.equal(await settle(h, h.r.enterEdit("nt0000001")), true);
    const ta = h.shell("nt0000001").querySelector(".pxd-item__editor textarea");
    assert.ok(Math.abs(parseFloat(ta.style["line-height"]) - 14 * 1.5 * 0.88) < 1e-9, ta.style["line-height"]);
    h.stub.theme["--pxd-ol-lh"] = "";
    h.r.setZoom(0.54);
    h.stub.flushFrames();
    assert.ok(Math.abs(parseFloat(ta.style["line-height"]) - 14 * 1.5 * 0.54) < 1e-9, "the zoom change keeps the edit-start ratio");
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

test("W4: a plain card string's computed px line-height sets the ratio", async () => {
  const h = harness({ theme: { "font-size": "13px", "line-height": "19.5px" } });
  try {
    h.r.setZoom(0.5);
    assert.equal(await settle(h, h.r.enterEdit("nt0000001")), true);
    const ta = h.shell("nt0000001").querySelector(".pxd-item__editor textarea");
    assert.ok(Math.abs(parseFloat(ta.style["line-height"]) - 19.5 * 0.5) < 1e-9, ta.style["line-height"]);
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

// ---- overview canvas tier ----

test("W4: on the overview canvas tier image cards and mounted bodies attach no shell over the canvas", async () => {
  const images = new Set();
  const prep = (board) => {
    let n = 0;
    for (const item of board.items.values()) {
      if (item.type !== "card" || item.kind !== "note" || n >= 300) continue;
      item.kind = "image";
      item.string = "![](https://example.com/a.png)";
      images.add(item.uid);
      n += 1;
    }
  };
  const m = mountBig({ x: 300, y: 20, zoom: 0.18 }, { flags: { overviewCanvas: true }, prep, virtualClock: true });
  try {
    await settledIn(m);
    for (let i = 0; i < 400 && m.view.stats().shells < m.board.items.size; i += 1) { m.stub.flushIdle(); m.stub.flushFrames(); m.stub.flushTimers(); await tick(5); }
    assert.equal(m.view.state().lod, "overview");
    for (let i = 0; i < 8; i += 1) {
      m.stub.dispatch(m.view.root, "wheel", { deltaX: 40 * (i % 2 ? -1 : 1), deltaY: 60, deltaMode: 0, clientX: 600, clientY: 400 });
      m.stub.flushFrames();
      m.stub.flushIdle();
    }
    await settledIn(m);
    const attached = m.view.root.querySelectorAll(".pxd-item--card[data-uid]").filter((el) => !el.classList.contains("pxd-item--board"));
    const leaked = attached.map((el) => el.getAttribute("data-uid"));
    assert.deepEqual(leaked, [], `card shells over the canvas: ${leaked.slice(0, 8).join(", ")}`);
    assert.ok([...images].some((uid) => m.session.rects.has(uid)));
  } finally { m.done(); }
});

test("W4: addCardChild ignores opts when opts.blockUid does not match card parent", async () => {
  const { fake, session } = setup([card("X", "root text", 10, 20)]);
  const res = await session.addCardChild("X", { string: "child text", blockUid: "zoomedChild" });
  assert.equal(res, null);
  assert.equal(fake.block("X").string, "root text", "root block untouched");
});

test("W4: exitEdit reads Datascript fresh (no double write on watched host) and guards child/widget textareas", async () => {
  const fake = createFakeRoam({ echoDelay: 25, pullMany: true });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [card("nt0000001", "Alpha", 0, 0)] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const unwatch = host.watchBoard("b1", () => {});
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const origRenderBlock = host.renderBlock;
    host.renderBlock = (el, uid) => {
      const block = doc.createElement("div");
      block.id = uid;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-win01-body-outline-b1-${uid}`;
      ta.value = "Alpha";
      ta.setSelectionRange = () => {};
      // Embedded widget textarea (no rm-block__input class / block-input- id)
      const widget = doc.createElement("textarea");
      widget.className = "plugin-widget-ta";
      widget.value = "";
      // Short-UID child inside .rm-block-children without block-input- id or data-uid
      const kids = doc.createElement("div");
      kids.className = "rm-block-children";
      const kid = doc.createElement("div");
      kid.id = "short1";
      const cta = doc.createElement("textarea");
      cta.className = "rm-block__input";
      cta.value = "";
      kid.append(cta);
      kids.append(kid);
      block.append(ta, widget, kids);
      el.append(block);
    };
    const r = createItemRenderer({
      doc, host, session: {}, itemsLayer, sectionsLayer,
      timers: { idle: (fn) => { fn({ timeRemaining: () => 1000, didTimeout: false }); return () => {}; }, later: () => () => {} },
      bt: { available: () => true },
    });
    const board = buildBoard(host.pullBoard("b1"));
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });

    assert.equal(await settle({ stub }, r.enterEdit("nt0000001")), true);
    assert.equal(r.editingRootUid(), "nt0000001");
    const editor = r.shellOf("nt0000001").querySelector(".pxd-item__editor");
    const ta = editor.querySelector("textarea.rm-block__input");
    const widget = editor.querySelector("textarea.plugin-widget-ta");
    const cta = editor.querySelector(".rm-block-children textarea");

    // Typing in widget or unresolved child must NEVER overwrite nt0000001.
    widget.value = "widget noise";
    stub.dispatch(widget, "input", {});
    cta.value = "child noise";
    stub.dispatch(cta, "input", {});

    // Blur synchronously updates Datascript (simulating Roam's save) while watch echo hasn't fired yet.
    ta.value = "Alpha saved";
    stub.dispatch(ta, "input", {});
    const origBlur = ta.blur;
    let writesAfterBlur = -1;
    ta.blur = () => {
      fake.api.data.block.update({ block: { uid: "nt0000001", string: "Alpha saved" } });
      writesAfterBlur = fake.writesLog().length;
      origBlur.call(ta);
    };
    fake.clearLog();
    await r.exitEdit();
    assert.ok(writesAfterBlur > 0, "blur ran Roam's own save");
    assert.equal(fake.writesLog().length, writesAfterBlur, "fresh Datascript read sees blur save and skips duplicate updateString");
    assert.equal(fake.block("nt0000001").string, "Alpha saved");
    host.renderBlock = origRenderBlock;
    r.dispose();
  } finally {
    unwatch();
    restore();
  }
});

test("W4: re-entrant enterEdit on same uid during waitHydrateQuiet ignores stale edit #1", async () => {
  const h = harness();
  try {
    let calls1 = 0;
    let calls2 = 0;
    const p1 = h.r.enterEdit("nt0000001", { onReady: () => { calls1 += 1; } });
    // Exit edit #1 while it is still suspended in waitHydrateQuiet, then immediately enter edit #2 on the same uid.
    await new Promise((r) => setTimeout(r, 0));
    await h.r.exitEdit({ silent: true });
    const p2 = h.r.enterEdit("nt0000001", { onReady: () => { calls2 += 1; } });
    const [r1, r2] = await Promise.all([settle(h, p1), settle(h, p2)]);
    assert.equal(r1, false, "superseded edit #1 exits false");
    assert.equal(r2, true, "edit #2 succeeds");
    assert.ok(calls1 <= 1);
    assert.equal(calls2, 1, "edit #2 fires its own onReady once");
    assert.equal(h.r.editingUid(), "nt0000001");
  } finally { h.done(); }
});
