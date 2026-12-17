// Unit B (pxd-bugs-1216): ink circle snapshots on the text side.
// Tests cover: props-based ink recognition (plain Ink sketch + image markdown), cropped region SVG with
// underlying pictures/cards and ink on top, encrypted .enc rule, upload + one-undo-step folding,
// redraw/move debounce, failure soft-fallback, board rendering as strokes only, and context menu refresh.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import {
  INK_SNAPSHOT_PAD,
  INK_STRING,
  inkSnapshotString,
  isInkItem,
  normalizeInkItem,
} from "../src/model/ink.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { boardToSvg, sliceRegion } from "../src/model/export.js";
import { itemLabel, readPlexus, serializeItemLayout } from "../src/model/schema.js";
import { tapEditItem } from "../src/view/tap-edit.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import "../src/session-ink.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { installOwnClock, tick, untilTurns } from "./fixtures/own-clock.js";

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const line = (x0, y0, x1, y1, n = 12, p = 0.5) => Array.from({ length: n }, (_, i) => ({
  x: x0 + ((x1 - x0) * i) / (n - 1),
  y: y0 + ((y1 - y0) * i) / (n - 1),
  p,
}));

const circleStrokes = (cx, cy, r) => [{
  points: Array.from({ length: 25 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 24;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, p: 0.5 };
  }),
}];

const flushMicro = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

// ------------------------------------------------------------------ 1. Model & props recognition
test("B: ink is recognised from plexus props when string is image markdown or plain Ink sketch", () => {
  const { rect, ink } = normalizeInkItem(circleStrokes(100, 100, 40), { color: "blue", width: 4 });
  const snapUrl = "https://firebasestorage.googleapis.com/v0/b/roam/o/snap1.png?alt=media";
  const snapMd = inkSnapshotString(snapUrl);
  assert.equal(snapMd, `![${INK_STRING}](${snapUrl})`);
  assert.equal(inkSnapshotString(""), INK_STRING);

  const b = buildBoard({
    ":block/uid": "b1",
    ":block/string": "{{[[diagram]]:Board}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "inkNew", ":block/string": snapMd, ":block/order": 0, ":block/props": { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink }) } },
      { ":block/uid": "inkOld", ":block/string": INK_STRING, ":block/order": 1, ":block/props": { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink }) } },
      { ":block/uid": "pic1", ":block/string": `![](${snapUrl})`, ":block/order": 2, ":block/props": { plexus: { x: 0, y: 0, w: 300, h: 200 } } },
      { ":block/uid": "txt1", ":block/string": INK_STRING, ":block/order": 3, ":block/props": { plexus: { type: "text", x: 400, y: 0 } } },
    ],
  });

  const inkNew = b.items.get("inkNew");
  const inkOld = b.items.get("inkOld");
  const pic1 = b.items.get("pic1");
  const txt1 = b.items.get("txt1");

  assert.equal(isInkItem(inkNew), true);
  assert.equal(isInkItem(inkOld), true);
  assert.equal(isInkItem(pic1), false);
  assert.equal(isInkItem(txt1), false, "plain text reading Ink sketch without ink props is not ink");

  assert.equal(inkNew.type, "text");
  assert.equal(inkNew.kind, "text");
  assert.deepEqual(inkNew.ink, ink);
  assert.equal(inkNew.title, INK_STRING, "title stays readable instead of empty when string is image markdown");
  assert.equal(itemLabel(inkNew), INK_STRING);
  assert.equal(tapEditItem(inkNew), false);
});

// ------------------------------------------------------------------ 2. Cropped region SVG (picture under, ink on top)
test("B: sliceRegion + boardToSvg crop renders underlying picture under ink strokes and excludes far items", () => {
  const { rect, ink } = normalizeInkItem(circleStrokes(110, 120, 45), { color: "red", width: 4 });
  const picUrl = "https://firebasestorage.googleapis.com/v0/b/roam/o/slide.png?alt=media";
  const b = buildBoard({
    ":block/uid": "bCrop",
    ":block/string": "{{[[diagram]]:Crop}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      // Place ink BEFORE picture in outline order to prove sliceRegion still draws ink ON TOP.
      { ":block/uid": "ink1", ":block/string": INK_STRING, ":block/order": 0, ":block/props": { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink, color: "blue" }) } },
      { ":block/uid": "pic1", ":block/string": `![](${picUrl})`, ":block/order": 1, ":block/props": { plexus: { x: 20, y: 20, w: 500, h: 320 } } },
      { ":block/uid": "far1", ":block/string": "Far away note", ":block/order": 2, ":block/props": { plexus: { x: 900, y: 900, w: 200, h: 100 } } },
      { ":block/uid": "comment1", ":block/string": "test comment", ":block/order": 3, ":block/props": { plexus: { x: 600, y: 80, w: 180, h: 60 } } },
      {
        ":block/uid": "edges", ":block/string": "Connections", ":block/order": 4, ":block/props": { plexus: { type: "edges" } },
        ":block/children": [
          { ":block/uid": "e1", ":block/string": "((ink1)) → ((comment1))", ":block/order": 0, ":block/props": { plexus: { type: "edge", from: "ink1", to: "comment1" } } },
        ],
      },
    ],
  });
  const rects = worldRects(b);
  const inkRect = rects.get("ink1");
  const cropBox = {
    x: inkRect.x - INK_SNAPSHOT_PAD,
    y: inkRect.y - INK_SNAPSHOT_PAD,
    w: inkRect.w + INK_SNAPSHOT_PAD * 2,
    h: inkRect.h + INK_SNAPSHOT_PAD * 2,
  };
  const sliced = sliceRegion(b, rects, cropBox, { topUids: ["ink1"] });
  assert.ok(sliced.items.has("pic1"), "overlapping picture card included");
  assert.ok(sliced.items.has("ink1"), "ink item included");
  assert.equal(sliced.items.has("far1"), false, "far item excluded");
  assert.equal(sliced.order[sliced.order.length - 1], "ink1", "ink drawn last (on top)");

  const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const svg = boardToSvg(sliced, rects, {
    padding: INK_SNAPSHOT_PAD,
    crop: inkRect,
    imageHrefs: new Map([["pic1", dataUrl]]),
    background: null,
    imageInset: 1,
  });

  const vb = /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number);
  assert.ok(Math.abs(vb[2] - (inkRect.w + INK_SNAPSHOT_PAD * 2)) < 0.5, `width cropped to ink + pad, got ${vb[2]}`);
  assert.ok(Math.abs(vb[3] - (inkRect.h + INK_SNAPSHOT_PAD * 2)) < 0.5, `height cropped to ink + pad, got ${vb[3]}`);
  const imgIdx = svg.indexOf(`href="${dataUrl}"`);
  const inkIdx = svg.indexOf('fill="#2563eb"'); // card's recolor "blue" overrides drawn "red"
  assert.ok(imgIdx > 0, "embedded picture data URL present");
  assert.ok(inkIdx > imgIdx, "ink strokes drawn AFTER (on top of) the picture");
  assert.ok(!svg.includes("Far away note"));
  assert.ok(!svg.includes("![Ink sketch]"));
});

// ------------------------------------------------------------------ 3. Session & one-undo-step folding
function seedSession({ locked = false, inkLocked = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const { rect, ink } = normalizeInkItem(circleStrokes(120, 120, 40));
  fake.seedBoard({
    uid: "bSnap",
    string: "{{[[diagram]]:Snap}}",
    props: { plexus: { v: 2, ...(locked ? { locked: true } : {}) } },
    children: [
      { uid: "pic1", string: "![](https://firebasestorage.googleapis.com/v0/b/x/o/slide.png)", props: { plexus: { x: 20, y: 20, w: 400, h: 260 } } },
      { uid: "inkOld", string: INK_STRING, props: { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink, ...(inkLocked ? { locked: true } : {}) }) } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bSnap", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const readBlock = (uid) => fake.api.data.pull("[:block/uid :block/string :block/props]", [":block/uid", uid]);
  return { fake, host, session, readBlock };
}

test("B: session commitInkGroup + folded setInkSnapshot is ONE undo step and preserves ink recognition", async () => {
  const { fake, session, readBlock } = seedSession();
  fake.clearLog();
  const uid = await session.commitInkGroup({ strokes: circleStrokes(160, 140, 35), color: "red", width: 4 });
  assert.ok(uid);
  const url = "https://firebasestorage.googleapis.com/v0/b/x/o/ink-snap.png";
  const ok = await session.setInkSnapshot(uid, inkSnapshotString(url), { fold: true });
  assert.equal(ok, true);

  assert.equal(readBlock(uid)[":block/string"], `![${INK_STRING}](${url})`);
  const item = session.board.items.get(uid);
  assert.equal(isInkItem(item), true);
  assert.equal(item.title, INK_STRING);
  assert.equal(item.string, `![${INK_STRING}](${url})`);

  // ONE undo removes the ink completely (both snapshot update and ink creation).
  fake.clearLog();
  await session.undo();
  assert.equal(session.board.items.has(uid), false, "one Cmd+Z removes the ink");
  assert.equal(fake.block(uid), null, "block deleted from Roam graph in one undo");

  // ONE redo brings back the ink WITH its snapshot string.
  await session.redo();
  assert.equal(session.board.items.has(uid), true, "one Redo restores the ink");
  assert.equal(readBlock(uid)[":block/string"], `![${INK_STRING}](${url})`);
  assert.equal(isInkItem(session.board.items.get(uid)), true);
});

test("B: setInkSnapshot after undo or on locked ink/board writes nothing; manual refresh is its own undo step", async () => {
  const { fake, session, readBlock } = seedSession();
  const uid = await session.commitInkGroup({ strokes: circleStrokes(100, 100, 30) });
  await session.undo();
  assert.equal(session.board.items.has(uid), false);
  fake.clearLog();
  const late = await session.setInkSnapshot(uid, inkSnapshotString("https://x/late.png"), { fold: true });
  assert.equal(late, false);
  assert.equal(fake.writesLog().length, 0);

  // Manual refresh on an existing ink is its own undo step.
  const url = "https://firebasestorage.googleapis.com/v0/b/x/o/manual.png";
  const ok = await session.setInkSnapshot("inkOld", inkSnapshotString(url), { fold: false });
  assert.equal(ok, true);
  assert.equal(readBlock("inkOld")[":block/string"], `![${INK_STRING}](${url})`);
  await session.undo();
  assert.equal(session.board.items.has("inkOld"), true, "undoing manual refresh keeps the ink item");
  assert.equal(readBlock("inkOld")[":block/string"], INK_STRING);

  resetSessions();
  const locked = seedSession({ locked: true });
  locked.fake.clearLog();
  assert.equal(await locked.session.setInkSnapshot("inkOld", inkSnapshotString(url)), false);
  assert.equal(locked.fake.writesLog().length, 0);

  resetSessions();
  const ownLocked = seedSession({ inkLocked: true });
  ownLocked.fake.clearLog();
  assert.equal(await ownLocked.session.setInkSnapshot("inkOld", inkSnapshotString(url)), false);
  assert.equal(ownLocked.fake.writesLog().length, 0);
});

// ------------------------------------------------------------------ 4. Context menu (menu only)
test("B: context menu shows Refresh snapshot for ink items only", () => {
  const ids = (menu) => flattenMenu(menu).map((r) => r.id);
  assert.ok(ids(buildMenu("text", { isInk: true })).includes("refresh-ink-snapshot"));
  const row = flattenMenu(buildMenu("text", { isInk: true })).find((r) => r.id === "refresh-ink-snapshot");
  assert.equal(row.label, "Refresh snapshot");
  assert.ok(!ids(buildMenu("text", {})).includes("refresh-ink-snapshot"));
  assert.ok(!ids(buildMenu("card", {})).includes("refresh-ink-snapshot"));
});

// ------------------------------------------------------------------ 5. End-to-end board-view wiring
function mountInkBoard({ uploadImpl = null, getFileImpl = null, rasterFail = false, picUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/slide.png.enc" } = {}) {
  const own = installOwnClock();
  const stub = createDomStub();
  const restoreDom = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;

  const { rect: oldRect, ink: oldInk } = normalizeInkItem(circleStrokes(300, 120, 30));
  fake.seedBoard({
    uid: "bView",
    string: "{{[[diagram]]:InkView}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "pic1", string: `![](${picUrl})`, props: { plexus: { x: 20, y: 20, w: 400, h: 260 } } },
      { uid: "txt1", string: "test comment", props: { plexus: { x: 500, y: 80, w: 180, h: 60 } } },
      { uid: "inkOld", string: INK_STRING, props: { plexus: serializeItemLayout({ type: "text", ...oldRect, fixedH: true, ink: oldInk }) } },
    ],
  });

  const uploadedFiles = [];
  const getFileCalls = [];
  const fetchCalls = [];
  let uploadSeq = 0;

  // Stub canvas.toBlob + Image + URL.createObjectURL so rasterizeSvg runs end-to-end.
  const seenSvgs = [];
  const realCreateObjectURL = URL.createObjectURL;
  const realRevokeObjectURL = URL.revokeObjectURL;
  const realImage = globalThis.Image;
  const realFetch = globalThis.fetch;
  const blobByUrl = new Map();
  let blobSeq = 0;
  URL.createObjectURL = (blob) => {
    const id = `blob:ink-${++blobSeq}`;
    blobByUrl.set(id, blob);
    return id;
  };
  URL.revokeObjectURL = (id) => { blobByUrl.delete(id); };
  globalThis.fetch = async (url, opts) => {
    fetchCalls.push({ url, opts });
    throw new Error("network-blocked");
  };
  globalThis.Image = class {
    set src(v) {
      this._src = v;
      const blob = blobByUrl.get(v);
      Promise.resolve(blob?.text?.()).then((text) => {
        if (typeof text === "string") seenSvgs.push(text);
        if (rasterFail) { this.onerror?.(); return; }
        const w = Number(/width="([\d.]+)"/.exec(text || "")?.[1]) || 120;
        const h = Number(/height="([\d.]+)"/.exec(text || "")?.[1]) || 120;
        this.naturalWidth = w;
        this.naturalHeight = h;
        this.width = w;
        this.height = h;
        this.onload?.();
      });
    }
  };

  const origCreateEl = stub.document.createElement.bind(stub.document);
  stub.document.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (tag === "canvas") {
      el.toBlob = (cb, type = "image/png") => {
        cb(rasterFail ? null : new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type }));
      };
    }
    return el;
  };

  fake.setUpload(async ({ file }) => {
    if (uploadImpl) return uploadImpl(file);
    uploadedFiles.push(file);
    return `![](https://firebasestorage.googleapis.com/v0/b/x/o/snap-${++uploadSeq}.png)`;
  });
  fake.setFileGet(async ({ url }) => {
    getFileCalls.push(url);
    if (getFileImpl) return getFileImpl(url);
    return new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type: "image/png" });
  });

  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Readwisenotes" });
  const session = acquireSession("bView", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.69.0" });
  stub.flushFrames();

  const restore = () => {
    try { view.dispose(); } finally {
      URL.createObjectURL = realCreateObjectURL;
      URL.revokeObjectURL = realRevokeObjectURL;
      globalThis.Image = realImage;
      globalThis.fetch = realFetch;
      restoreDom();
      own.restore();
    }
  };
  return { own, stub, fake, host, session, view, root: view.root, uploadedFiles, getFileCalls, fetchCalls, seenSvgs, restore };
}

test("B view: board open writes nothing (existing inks keep Ink sketch); commit uploads cropped snapshot with .enc via getFile, renders strokes only, and Cmd+Z removes in one step", async () => {
  const f = mountInkBoard();
  try {
    // 1. Opening the board must NOT write snapshots for existing inks.
    f.own.advance(2000);
    await tick(30);
    await flushMicro(12);
    assert.equal(f.fake.writesLog().length, 0, "no writes on board open");
    assert.equal(f.fake.block("inkOld").string, INK_STRING, "existing ink keeps plain Ink sketch");

    // 2. Arm pen tool, draw a circle over the .enc picture card, then switch back to select (Done).
    f.view.controller.setTool("pen");
    const layer = f.root.querySelector(".pxd-ink-layer");
    assert.ok(layer, "ink layer exists");
    const fire = (target, type, init) => target.dispatchEvent({ type, pointerId: 1, pointerType: "mouse", ...init });
    fire(layer, "pointerdown", { button: 0, buttons: 1, clientX: 80, clientY: 80 });
    for (const [x, y] of [[140, 80], [160, 140], [100, 170], [70, 120], [80, 80]]) {
      fire(f.stub.document, "pointermove", { buttons: 1, clientX: x, clientY: y });
    }
    fire(f.stub.document, "pointerup", { clientX: 80, clientY: 80 });
    f.view.controller.setTool("select");

    await untilTurns(f.own, () => f.uploadedFiles.length >= 1, 200, 50);
    await flushMicro(16);
    f.stub.flushFrames();
    const newInk = [...f.session.board.items.values()].find((it) => isInkItem(it) && it.uid !== "inkOld");
    assert.ok(newInk, "ink item created on commit");
    await untilTurns(f.own, () => {
      f.stub.flushFrames();
      f.stub.flushIdle();
      const s = f.root.querySelector(`[data-uid="${newInk.uid}"]`);
      return Boolean(s?.querySelector(".pxd-ink"));
    }, 100, 500);
    assert.equal(f.uploadedFiles.length, 1, "one PNG uploaded");
    assert.equal(f.getFileCalls.length, 1, ".enc picture fetched via host.getFile");
    assert.equal(f.fetchCalls.length, 0, ".enc picture never fetched directly over network");
    assert.equal(f.fake.block(newInk.uid).string, `![${INK_STRING}](https://firebasestorage.googleapis.com/v0/b/x/o/snap-1.png)`);
    assert.ok(f.seenSvgs[0].includes("data:image/png;base64,"), "snapshot SVG embeds decrypted picture data URL");

    // 3. On the board itself, the ink card renders SVG strokes only — NO <img> element.
    const inkShell = f.root.querySelector(`[data-uid="${newInk.uid}"]`);
    assert.ok(inkShell, "ink shell mounted");
    assert.ok(inkShell.querySelector(".pxd-ink"), "ink card renders SVG strokes");
    assert.equal(inkShell.querySelector("img"), null, "ink card must not render the snapshot image on the board");

    // 4. ONE Cmd+Z removes the ink completely.
    await f.session.undo();
    await flushMicro(10);
    assert.equal(f.session.board.items.has(newInk.uid), false, "one Cmd+Z removes the ink");
    assert.equal(f.fake.block(newInk.uid), null);
  } finally {
    f.restore();
  }
});

test("B view: snapshot failure fails soft and leaves Ink sketch", async () => {
  const f = mountInkBoard({ uploadImpl: async () => { throw new Error("offline"); } });
  try {
    f.view.controller.setTool("pen");
    const layer = f.root.querySelector(".pxd-ink-layer");
    layer.dispatchEvent({ type: "pointerdown", pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 60, clientY: 60 });
    f.stub.document.dispatchEvent({ type: "pointermove", pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 120, clientY: 120 });
    f.stub.document.dispatchEvent({ type: "pointerup", pointerId: 1, pointerType: "mouse", clientX: 120, clientY: 120 });
    f.view.controller.setTool("select");

    await untilTurns(f.own, () => [...f.session.board.items.values()].some((it) => isInkItem(it) && it.uid !== "inkOld"), 200, 50);
    await tick(30);
    await flushMicro(24);
    const newInk = [...f.session.board.items.values()].find((it) => isInkItem(it) && it.uid !== "inkOld");
    assert.ok(newInk, "ink item still created when upload fails");
    assert.equal(f.fake.block(newInk.uid).string, INK_STRING, "failure leaves plain Ink sketch");
  } finally {
    f.restore();
  }
});

test("B view: moving ink refreshes snapshot once (debounced); moving picture under unchanged ink does not refresh; manual Refresh snapshot works on old ink", async () => {
  const f = mountInkBoard();
  try {
    // Rapidly move inkOld 3 times within the debounce window -> only 1 snapshot uploaded.
    f.root.focus();
    f.view.controller.select(["inkOld"]);
    for (let i = 0; i < 3; i += 1) {
      f.stub.dispatch(f.root, "keydown", { key: "ArrowRight" });
      await tick(20);
    }
    assert.equal(f.uploadedFiles.length, 0, "debounced while still moving");
    await untilTurns(f.own, () => f.uploadedFiles.length >= 1, 200, 50);
    await flushMicro(16);
    assert.equal(f.uploadedFiles.length, 1, "one debounced snapshot after moves settle");
    assert.equal(f.fake.block("inkOld").string, `![${INK_STRING}](https://firebasestorage.googleapis.com/v0/b/x/o/snap-1.png)`);

    // Moving the picture card underneath unchanged inkOld does NOT refresh the ink snapshot.
    f.view.controller.select(["pic1"]);
    f.stub.dispatch(f.root, "keydown", { key: "ArrowRight" });
    await tick(500);
    await flushMicro(16);
    assert.equal(f.uploadedFiles.length, 1, "moving picture under unchanged ink does not trigger snapshot refresh");

    // Context menu "Refresh snapshot" on inkOld refreshes immediately.
    const shell = f.root.querySelector('[data-uid="inkOld"]');
    f.stub.dispatch(shell, "contextmenu", { button: 2, clientX: 300, clientY: 120 });
    const row = [...f.root.querySelectorAll(".pxd-menu__item")].find((n) => n.dataset.id === "refresh-ink-snapshot");
    assert.ok(row, "Refresh snapshot row in ink context menu");
    row.click();
    await untilTurns(f.own, () => f.uploadedFiles.length >= 2, 200, 50);
    await flushMicro(16);
    assert.equal(f.uploadedFiles.length, 2, "manual Refresh snapshot uploads fresh PNG");
    assert.equal(f.fake.block("inkOld").string, `![${INK_STRING}](https://firebasestorage.googleapis.com/v0/b/x/o/snap-2.png)`);
  } finally {
    f.restore();
  }
});
