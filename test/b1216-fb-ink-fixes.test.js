// Fix unit FB (pxd-bugs-1216): ink snapshot review must-fix regressions.
// FB-1: scoped undo fold (never fold into an unrelated later action; 51-card custom-undo move is one Cmd+Z;
//       brand-new ink created with snapshot string in the same write so draw-ink -> draw-arrow -> Cmd+Z undoes only arrow).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { INK_STRING, inkSnapshotString, isInkItem, normalizeInkItem } from "../src/model/ink.js";
import { serializeItemLayout } from "../src/model/schema.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { mountBoardView } from "../src/view/board-view.js";
import "../src/session-ink.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { installOwnClock, tick, untilTurns } from "./fixtures/own-clock.js";

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const circle = (cx, cy, r) => [{
  points: Array.from({ length: 25 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 24;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, p: 0.5 };
  }),
}];

const flushMicro = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

function seedSession() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  fake.seedBoard({
    uid: "bSnap",
    string: "{{[[diagram]]:Snap}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "pic1", string: "![](https://firebasestorage.googleapis.com/v0/b/x/o/slide.png)", props: { plexus: { x: 20, y: 20, w: 400, h: 260 } } },
      { uid: "note1", string: "note", props: { plexus: { x: 600, y: 20, w: 200, h: 100 } } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bSnap", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const str = (uid) => fake.api.data.pull("[:block/string]", [":block/uid", uid])?.[":block/string"];
  return { fake, host, session, str };
}

function mountInkBoard({ uploadImpl = null } = {}) {
  const own = installOwnClock();
  const stub = createDomStub();
  const restoreDom = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  fake.seedBoard({
    uid: "bView",
    string: "{{[[diagram]]:InkView}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "pic1", string: "![](https://firebasestorage.googleapis.com/v0/b/x/o/slide.png.enc)", props: { plexus: { x: 20, y: 20, w: 400, h: 260 } } },
      { uid: "txt1", string: "test comment", props: { plexus: { x: 500, y: 80, w: 180, h: 60 } } },
    ],
  });

  const uploadedFiles = [];
  let uploadSeq = 0;
  const realCreateObjectURL = URL.createObjectURL;
  const realRevokeObjectURL = URL.revokeObjectURL;
  const realImage = globalThis.Image;
  const realFetch = globalThis.fetch;
  const blobByUrl = new Map();
  let blobSeq = 0;
  URL.createObjectURL = (blob) => {
    const id = `blob:fb-${++blobSeq}`;
    blobByUrl.set(id, blob);
    return id;
  };
  URL.revokeObjectURL = (id) => { blobByUrl.delete(id); };
  globalThis.fetch = async () => { throw new Error("network-blocked"); };
  globalThis.Image = class {
    set src(v) {
      this._src = v;
      const blob = blobByUrl.get(v);
      Promise.resolve(blob?.text?.()).then((text) => {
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
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type }));
      };
    }
    return el;
  };
  fake.setUpload(async ({ file }) => {
    if (uploadImpl) return uploadImpl(file);
    uploadedFiles.push(file);
    return `![](https://firebasestorage.googleapis.com/v0/b/x/o/snap-${++uploadSeq}.png)`;
  });
  fake.setFileGet(async () => new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type: "image/png" }));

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
  return { own, stub, fake, host, session, view, root: view.root, uploadedFiles, restore };
}

// ------------------------------------------------------------------ FB-1: Scoped undo fold
test("FB-1: late folded snapshot after an unrelated action does not fold into it; Cmd+Z undoes only the later action", async () => {
  const { host, session, str } = seedSession();
  const initialSnap = inkSnapshotString("https://x/initial.png");
  const a = await session.commitInkGroup({ strokes: circle(160, 140, 35), string: initialSnap });
  assert.equal(str(a), initialSnap);

  // Move ink A -> produces foldMark for ink A's refresh.
  await session.commitMove([a], 20, 0);
  const markMoveA = host.undoMark();
  assert.ok(markMoveA > 0);

  // Before ink A's refresh lands, the user moves another card.
  await session.commitMove(["note1"], 50, 0);
  assert.equal(session.board.items.get("note1").x, 650);

  // Late refresh for ink A arrives with its original foldMark -> must skip (not fold into note1's move).
  const ok = await session.setInkSnapshot(a, inkSnapshotString("https://x/stale-refresh.png"), { fold: true, foldMark: markMoveA });
  assert.equal(ok, false, "refresh whose foldMark is no longer on top must be skipped");
  assert.equal(str(a), initialSnap, "old picture stays intact");

  // Also when foldMark is omitted, session scopes fold to ink A's own last change mark (not note1's move).
  const ok2 = await session.setInkSnapshot(a, inkSnapshotString("https://x/stale-refresh-2.png"), { fold: true });
  assert.equal(ok2, false, "unmarked fold must not fold into an unrelated card's move");
  assert.equal(str(a), initialSnap);

  // One Cmd+Z: undoes ONLY note1's move; ink A keeps its picture and its moved position.
  await session.undo();
  assert.equal(session.board.items.get("note1").x, 600, "note1 moved back in one Cmd+Z");
  assert.equal(str(a), initialSnap, "undoing note1's move must not revert ink A's picture");
});

test("FB-1: snapshot after a 51-card (custom-undo) move folds into it so one Cmd+Z undoes the whole move", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const children = Array.from({ length: 50 }, (_, i) => ({
    uid: `n${i}`,
    string: `n${i}`,
    props: { plexus: { x: (i % 10) * 220, y: 400 + Math.floor(i / 10) * 140, w: 200, h: 100 } },
  }));
  fake.seedBoard({ uid: "bBig", string: "{{[[diagram]]:Big}}", props: { plexus: { v: 2 } }, children });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bBig", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const str = (uid) => fake.api.data.pull("[:block/string]", [":block/uid", uid])?.[":block/string"];

  const a = await session.commitInkGroup({ strokes: circle(160, 140, 35) });
  const xInit = session.board.items.get("n0").x;
  const all = [a, ...children.map((c) => c.uid)];
  await session.commitMove(all, 100, 0);
  const markMove = host.undoMark();
  const x0 = session.board.items.get("n0").x;
  assert.equal(x0, xInit + 100);

  const snap = inkSnapshotString("https://x/a.png");
  const ok = await session.setInkSnapshot(a, snap, { fold: true, foldMark: markMove });
  assert.equal(ok, true, "snapshot folds into the 51-card custom undo entry");
  assert.equal(str(a), snap);

  // ONE Cmd+Z undoes the entire 51-card move AND reverts the ink snapshot.
  await session.undo();
  const x1 = session.board.items.get("n0").x;
  assert.equal(x1, xInit, "one Cmd+Z must undo the 51-card move");
  assert.equal(str(a), INK_STRING, "one Cmd+Z must also revert the folded ink snapshot");

  // ONE Redo restores the 51-card move AND reapplies the ink snapshot.
  await session.redo();
  assert.equal(session.board.items.get("n0").x, x0, "one Redo restores the 51-card move");
  assert.equal(str(a), snap, "one Redo restores the ink snapshot");
});

test("FB-1 view: brand-new ink commits with its snapshot in one write; draw ink then arrow -> Cmd+Z undoes only arrow, next Cmd+Z removes ink", async () => {
  let releaseUpload = null;
  const uploadStarted = new Promise((r) => { releaseUpload = r; });
  let resolveUpload = null;
  const f = mountInkBoard({
    uploadImpl: async () => {
      releaseUpload();
      await new Promise((r) => { resolveUpload = r; });
      return "![](https://firebasestorage.googleapis.com/v0/b/x/o/new-ink.png)";
    },
  });
  try {
    f.view.controller.setTool("pen");
    const layer = f.root.querySelector(".pxd-ink-layer");
    const fire = (target, type, init) => target.dispatchEvent({ type, pointerId: 1, pointerType: "mouse", ...init });
    fire(layer, "pointerdown", { button: 0, buttons: 1, clientX: 80, clientY: 80 });
    for (const [x, y] of [[140, 80], [160, 140], [100, 170], [70, 120], [80, 80]]) {
      fire(f.stub.document, "pointermove", { buttons: 1, clientX: x, clientY: y });
    }
    fire(f.stub.document, "pointerup", { clientX: 80, clientY: 80 });
    f.view.controller.setTool("select");

    await uploadStarted;
    // If ink already existed before upload finished (old behavior), connecting now triggers the fold race.
    const earlyInk = [...f.session.board.items.values()].find((it) => isInkItem(it));
    let edgeUid = null;
    if (earlyInk) {
      edgeUid = await f.session.addEdge({ from: earlyInk.uid, to: "txt1" });
    }
    resolveUpload();
    await untilTurns(f.own, () => {
      const it = [...f.session.board.items.values()].find((x) => isInkItem(x));
      return Boolean(it && f.fake.block(it.uid)?.string?.startsWith("![Ink sketch]("));
    }, 200, 50);
    await flushMicro(16);

    const ink = [...f.session.board.items.values()].find((it) => isInkItem(it));
    assert.ok(ink, "ink created");
    assert.equal(f.fake.block(ink.uid).string, "![Ink sketch](https://firebasestorage.googleapis.com/v0/b/x/o/new-ink.png)");

    // Immediately draw an arrow from the ink to txt1 if not already drawn above.
    if (!edgeUid) edgeUid = await f.session.addEdge({ from: ink.uid, to: "txt1" });
    assert.ok(edgeUid, "arrow created");
    assert.equal(f.session.board.edges.has(edgeUid), true);

    // Cmd+Z once -> arrow gone, ink keeps its picture string.
    await f.session.undo();
    await flushMicro(12);
    assert.equal(f.session.board.edges.has(edgeUid), false, "first Cmd+Z removes the arrow");
    assert.equal(f.session.board.items.has(ink.uid), true, "ink stays after first Cmd+Z");
    assert.equal(f.fake.block(ink.uid).string, "![Ink sketch](https://firebasestorage.googleapis.com/v0/b/x/o/new-ink.png)", "ink keeps its picture string");

    // Cmd+Z again -> ink gone.
    await f.session.undo();
    await flushMicro(12);
    assert.equal(f.session.board.items.has(ink.uid), false, "second Cmd+Z removes the ink");
    assert.equal(f.fake.block(ink.uid), null);
  } finally {
    f.restore();
  }
});

// ------------------------------------------------------------------ FB-2: No write to undone/deleted/converted ink
test("FB-2: setInkSnapshot rechecks graph existence and ink props right before writing and never clears redoLog", async () => {
  const { fake, session, str } = seedSession();
  const a = await session.commitInkGroup({ strokes: circle(160, 140, 35) });
  await session.commitMove([a], 20, 0);
  await session.undo(); // redoLog now holds the move of `a`; `a` is back at initial position
  assert.ok(fake.block(a));

  // Simulate a block deleted in Roam (or by an in-flight undo) before session.repull() updates board.items.
  const b = await session.commitInkGroup({ strokes: circle(220, 140, 25) });
  await session.commitMove([b], 30, 0);
  await session.undo(); // redoLog now holds the move of `b`
  // Delete `b` in the underlying graph without repulling the session yet.
  await fake.api.data.block.delete({ block: { uid: b } });
  assert.equal(fake.block(b), null, "block b deleted from Roam graph");
  assert.equal(session.board.items.has(b), true, "stale session model still has b before repull");

  const toasts = [];
  const offToast = session.on("toast", (t) => toasts.push(t));
  fake.clearLog();
  const okDeleted = await session.setInkSnapshot(b, inkSnapshotString("https://x/ghost-manual.png"), { fold: false });
  offToast();

  assert.equal(okDeleted, false, "must not write to a block deleted from the graph");
  assert.equal(fake.writesLog().length, 0, "zero graph writes to deleted block");
  assert.equal(toasts.length, 0, "no failure toast emitted");

  // Redo MUST still work (redoLog was not cleared).
  await session.redo();
  assert.ok(session.board.items.has(a), "board intact after redo");

  // If the block's props in the graph are no longer ink (e.g. converted by inkToDrawing before repull), skip write.
  await fake.api.data.block.update({
    block: { uid: a, string: "((draw1))", props: { plexus: { type: "card", x: 100, y: 100, w: 80, h: 80 } } },
  });
  fake.clearLog();
  const okConverted = await session.setInkSnapshot(a, inkSnapshotString("https://x/after-convert.png"), { fold: false });
  assert.equal(okConverted, false, "must not write when block in graph is no longer ink");
  assert.equal(fake.writesLog().length, 0);
  assert.equal(str(a), "((draw1))");
});

test("FB-2 view: pending debounced ink snapshots are cancelled on undo, delete, and inkToDrawing", async () => {
  const f = mountInkBoard();
  const prevPlexus = globalThis.RoamPlexus;
  try {
    const inkA = await f.session.commitInkGroup({ strokes: circle(140, 120, 30) });
    const inkB = await f.session.commitInkGroup({ strokes: circle(220, 120, 30) });
    const inkC = await f.session.commitInkGroup({ strokes: circle(300, 120, 30) });
    assert.ok(inkA && inkB && inkC);
    await flushMicro(12);
    f.stub.flushFrames();

    // 1. Move inkA -> wait until commitMove settles (400ms debounce armed), then Cmd+Z -> 0 uploads.
    const xA0 = f.session.board.items.get(inkA).x;
    const markA0 = f.host.undoMark();
    f.root.focus();
    f.view.controller.select([inkA]);
    f.stub.dispatch(f.root, "keydown", { key: "ArrowRight" });
    await untilTurns(f.own, () => f.host.undoMark() > markA0, 20, 20);
    assert.notEqual(f.session.board.items.get(inkA).x, xA0, "inkA moved");
    await flushMicro(8);
    // Cmd+Z before the 400ms debounce fires.
    f.stub.dispatch(f.root, "keydown", { key: "z", metaKey: true });
    await untilTurns(f.own, () => f.session.board.items.get(inkA).x === xA0, 20, 20);
    assert.equal(f.session.board.items.get(inkA).x, xA0, "inkA undo moved back");
    await tick(480);
    await flushMicro(20);
    assert.equal(f.uploadedFiles.length, 0, "undo cancels pending debounced ink snapshot");

    // 2. Move inkB -> wait until commitMove settles (400ms debounce armed), then Delete -> 0 uploads.
    const xB0 = f.session.board.items.get(inkB).x;
    const markB0 = f.host.undoMark();
    f.view.controller.select([inkB]);
    f.stub.dispatch(f.root, "keydown", { key: "ArrowRight" });
    await untilTurns(f.own, () => f.host.undoMark() > markB0, 20, 20);
    assert.notEqual(f.session.board.items.get(inkB).x, xB0, "inkB moved");
    await flushMicro(8);
    f.stub.dispatch(f.root, "keydown", { key: "Backspace" });
    await untilTurns(f.own, () => !f.session.board.items.has(inkB), 20, 20);
    assert.equal(f.session.board.items.has(inkB), false, "inkB deleted");
    await tick(480);
    await flushMicro(20);
    assert.equal(f.uploadedFiles.length, 0, "delete cancels pending debounced ink snapshot");

    // 3. Move inkC -> wait until commitMove settles (400ms debounce armed), then Open in Excalidraw (inkToDrawing) -> 0 uploads.
    globalThis.RoamPlexus = {
      apiVersion: 10,
      isAvailable: () => true,
      create: async () => ({ uid: "drawNew1" }),
      open: () => {},
      whenOpen: async () => ({ add: () => {} }),
    };
    const xC0 = f.session.board.items.get(inkC).x;
    const markC0 = f.host.undoMark();
    f.view.controller.select([inkC]);
    f.stub.dispatch(f.root, "keydown", { key: "ArrowRight" });
    await untilTurns(f.own, () => f.host.undoMark() > markC0, 20, 20);
    assert.notEqual(f.session.board.items.get(inkC).x, xC0, "inkC moved");
    await flushMicro(8);
    const shellC = f.root.querySelector(`[data-uid="${inkC}"]`);
    assert.ok(shellC, "inkC shell exists");
    f.stub.dispatch(shellC, "contextmenu", { button: 2, clientX: 300, clientY: 120 });
    const row = [...f.root.querySelectorAll(".pxd-menu__item")].find((n) => n.dataset.id === "ink-to-drawing");
    assert.ok(row, "ink-to-drawing menu item exists");
    row.click();
    await untilTurns(f.own, () => !f.session.board.items.get(inkC)?.ink, 20, 20);
    assert.equal(Boolean(f.session.board.items.get(inkC)?.ink), false, "inkC converted");
    await tick(480);
    await flushMicro(20);
    assert.equal(f.uploadedFiles.length, 0, "inkToDrawing cancels pending debounced ink snapshot");
  } finally {
    globalThis.RoamPlexus = prevPlexus;
    f.restore();
  }
});
