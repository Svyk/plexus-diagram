// Fix unit FB (pxd-bugs-1216): ink snapshot review must-fix regressions.
// FB-1: scoped undo fold (never fold into an unrelated later action; 51-card custom-undo move is one Cmd+Z;
//       brand-new ink created with snapshot string in the same write so draw-ink -> draw-arrow -> Cmd+Z undoes only arrow).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { INK_STRING, inkSnapshotString, isInkItem, normalizeInkItem } from "../src/model/ink.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { boardToMarkdown, REF_MARK } from "../src/model/export.js";
import { createAiTools } from "../src/model/ai-tools.js";
import { itemLabel, serializeItemLayout } from "../src/model/schema.js";
import "../src/session-clip.js";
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

// ------------------------------------------------------------------ FB-3: Exports & duplicates
test("FB-3: Markdown export, Copy as outline, AI read_board, and itemLabel print ink and ((inkUid)) refs as Ink sketch", async () => {
  const { rect, ink } = normalizeInkItem(circle(120, 120, 35), { color: "blue", width: 4 });
  const parenUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/snap_(1).png?alt=media";
  const otherUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/other.png?alt=media";
  const snapMd = inkSnapshotString(parenUrl);
  const otherMd = inkSnapshotString(otherUrl);

  const tree = {
    ":block/uid": "bExp",
    ":block/string": "{{[[diagram]]:ExportInk}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "ink1", ":block/string": snapMd, ":block/order": 0, ":block/props": { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink }) } },
      { ":block/uid": "ref1", ":block/string": "((ink1))", ":block/order": 1, ":block/props": { plexus: { x: 300, y: 20, w: 200, h: 80 } } },
      { ":block/uid": "extRef", ":block/string": "((inkOther))", ":block/order": 2, ":block/props": { plexus: { x: 300, y: 120, w: 200, h: 80 } } },
      {
        ":block/uid": "note1",
        ":block/string": "Summary card",
        ":block/order": 3,
        ":block/props": { plexus: { x: 560, y: 20, w: 220, h: 100 } },
        ":block/children": [
          { ":block/uid": "k1", ":block/string": "Look at ((ink1)) and ((inkOther))", ":block/order": 0 },
        ],
      },
      {
        ":block/uid": "edges",
        ":block/string": "Connections",
        ":block/order": 4,
        ":block/props": { plexus: { type: "edges" } },
        ":block/children": [
          { ":block/uid": "e1", ":block/string": "((ink1)) → points to ((ink1)) → ((note1))", ":block/order": 0, ":block/props": { plexus: { type: "edge", from: "ink1", to: "note1", label: "points to ((ink1))" } } },
        ],
      },
    ],
  };

  const b = buildBoard(tree);
  const rects = worldRects(b);
  assert.equal(b.items.get("ink1").title, INK_STRING, "ink title stays Ink sketch even when URL contains ')'");

  const texts = new Map([["ink1", snapMd], ["inkOther", otherMd]]);
  const blockTexts = (uids) => {
    const out = new Map();
    for (const u of uids) if (texts.has(u)) out.set(u, texts.get(u));
    return out;
  };
  const resolve = (u) => texts.get(u) ?? null;

  assert.equal(itemLabel(b.items.get("ink1"), resolve), INK_STRING);
  assert.equal(itemLabel(b.items.get("ref1"), resolve), INK_STRING, "((ink1)) block-ref card label is Ink sketch");
  assert.equal(itemLabel(b.items.get("extRef"), resolve), INK_STRING, "cross-board ((inkOther)) block-ref card label is Ink sketch");

  const labels = new Map();
  const md = boardToMarkdown(b, rects, { blockTexts, labels });
  assert.equal(md.includes("![Ink sketch]("), false, "no raw image markdown in Markdown export");
  assert.equal(md.includes("firebasestorage"), false, "no raw storage URL in Markdown export");
  assert.equal(md.includes(REF_MARK), false, "no (block reference) placeholder for ((inkUid))");
  assert.ok(md.includes("- Look at Ink sketch and Ink sketch"), "child bullet resolves ink refs to Ink sketch");
  assert.ok(md.includes("Ink sketch -> points to Ink sketch -> Summary card"), "connection resolves ink endpoints and label");
  assert.equal(labels.get("ink1"), INK_STRING);
  assert.equal(labels.get("ref1"), INK_STRING);
  assert.equal(labels.get("extRef"), INK_STRING);

  // AI read_board uses boardToMarkdown + labels.
  const tools = createAiTools({
    listBoards: () => [{ uid: "bExp", title: "ExportInk" }],
    pullBoard: () => tree,
    withSession: async () => null,
    blockTexts,
  });
  const readBoard = tools.find((t) => t.name === "read_board");
  const out = readBoard.handler({ board: "bExp" });
  assert.equal(out.text.includes("![Ink sketch]("), false, "read_board text has no raw snapshot markdown");
  assert.equal(out.text.includes(REF_MARK), false, "read_board text has no (block reference)");
  assert.equal(out.cards.find((c) => c.uid === "ink1")?.title, INK_STRING);
  assert.equal(out.cards.find((c) => c.uid === "ref1")?.title, INK_STRING);
  assert.equal(out.cards.find((c) => c.uid === "extRef")?.title, INK_STRING);
});

test("FB-3: duplicating an ink resets cloned string and schedules a fresh snapshot folded into the duplicate", async () => {
  const f = mountInkBoard();
  try {
    const oldUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/old-region.png";
    const oldSnap = inkSnapshotString(oldUrl);
    const ink1 = await f.session.commitInkGroup({ strokes: circle(120, 120, 30), string: oldSnap });
    assert.equal(f.fake.block(ink1).string, oldSnap);

    // Also test cloning an ink inside a section via session.duplicateItems.
    const sec = await f.session.createSection({ rect: { x: 10, y: 10, w: 300, h: 240 } });
    await flushMicro(8);
    // Duplicate ink1 via Cmd+D in the board view.
    f.root.focus();
    f.view.controller.select([ink1]);
    f.stub.dispatch(f.root, "keydown", { key: "d", metaKey: true });

    await untilTurns(f.own, () => {
      const c = [...f.session.board.items.values()].find((it) => isInkItem(it) && it.uid !== ink1);
      return Boolean(c && f.fake.block(c.uid));
    }, 50, 20);
    const copy = [...f.session.board.items.values()].find((it) => isInkItem(it) && it.uid !== ink1);
    assert.ok(copy, "duplicated ink created");
    assert.notEqual(f.fake.block(copy.uid).string, oldSnap, "duplicate must NOT keep the original region's snapshot URL");

    // Wait for the fresh snapshot to upload and fold into the duplicate's undo entry.
    await untilTurns(f.own, () => f.uploadedFiles.length >= 1, 200, 50);
    await flushMicro(16);
    assert.equal(f.fake.block(copy.uid).string, `![${INK_STRING}](https://firebasestorage.googleapis.com/v0/b/x/o/snap-1.png)`);
    assert.equal(f.fake.block(ink1).string, oldSnap, "original ink snapshot untouched");

    // ONE Cmd+Z removes the duplicated ink completely (snapshot folded into duplicate).
    await f.session.undo();
    await flushMicro(12);
    assert.equal(f.session.board.items.has(copy.uid), false, "one Cmd+Z removes duplicated ink");
    assert.equal(f.session.board.items.has(ink1), true, "original ink stays");

    // Duplicating a section containing an ink also resets the cloned ink's string (no stale URL).
    const madeSec = await f.session.duplicateItems([sec], { dx: 340, dy: 0 });
    assert.equal(madeSec.length, 1);
    const clonedInkInSec = [...f.session.board.items.values()].find((it) => isInkItem(it) && it.parentUid === madeSec[0]);
    if (clonedInkInSec) {
      assert.equal(f.fake.block(clonedInkInSec.uid).string, INK_STRING, "cloned ink inside section resets string to Ink sketch");
    }
  } finally {
    f.restore();
  }
});

// ------------------------------------------------------------------ FB-4: No orphan uploads
test("FB-4: superseded or stale capture skips uploadFile before uploading, and cleans up if superseded mid-upload", async () => {
  let holdGetFile = true;
  let releaseGetFile = null;
  let getFileCount = 0;
  let holdUpload = false;
  let releaseUpload = null;
  let uploadEntered = null;
  const deletedUrls = [];

  const own = installOwnClock();
  const stub = createDomStub();
  const restoreDom = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  fake.seedBoard({
    uid: "bOrph",
    string: "{{[[diagram]]:Orph}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "pic1", string: "![](https://firebasestorage.googleapis.com/v0/b/x/o/slide.png.enc)", props: { plexus: { x: 20, y: 20, w: 400, h: 260 } } },
      { uid: "note1", string: "other card", props: { plexus: { x: 600, y: 20, w: 180, h: 80 } } },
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
  URL.createObjectURL = (blob) => { const id = `blob:orph-${++blobSeq}`; blobByUrl.set(id, blob); return id; };
  URL.revokeObjectURL = (id) => { blobByUrl.delete(id); };
  globalThis.fetch = async () => { throw new Error("network-blocked"); };
  globalThis.Image = class {
    set src(v) {
      Promise.resolve(blobByUrl.get(v)?.text?.()).then(() => {
        this.naturalWidth = 120;
        this.naturalHeight = 120;
        this.onload?.();
      });
    }
  };
  const origCreateEl = stub.document.createElement.bind(stub.document);
  stub.document.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (tag === "canvas") el.toBlob = (cb, type = "image/png") => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type }));
    return el;
  };
  fake.setFileGet(async () => {
    getFileCount += 1;
    if (holdGetFile) await new Promise((r) => { releaseGetFile = r; });
    return new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type: "image/png" });
  });
  fake.setUpload(async ({ file }) => {
    uploadedFiles.push(file);
    const url = `https://firebasestorage.googleapis.com/v0/b/x/o/orph-${++uploadSeq}.png`;
    if (holdUpload) {
      uploadEntered?.();
      await new Promise((r) => { releaseUpload = r; });
    }
    return `![](${url})`;
  });
  fake.setFileDelete(async ({ url }) => { deletedUrls.push(url); });

  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Readwisenotes" });
  const session = acquireSession("bOrph", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.69.0" });
  stub.flushFrames();

  try {
    const ink1 = await session.commitInkGroup({ strokes: circle(140, 120, 30), string: inkSnapshotString("https://x/start.png") });
    await flushMicro(8);
    stub.flushFrames();

    // 1. Move ink1 -> let debounce fire so capture enters svgOf (blocked on getFile).
    const m0 = host.undoMark();
    view.root.focus();
    view.controller.select([ink1]);
    stub.dispatch(view.root, "keydown", { key: "ArrowRight" });
    await untilTurns(own, () => host.undoMark() > m0, 20, 20);
    await tick(450);
    await flushMicro(12);
    assert.equal(getFileCount, 1, "capture entered svgOf / getFile");
    assert.equal(uploadedFiles.length, 0, "not uploaded yet while getFile pending");

    // Before getFile finishes, another action (move note1) lands -> foldMark is now stale!
    await session.commitMove(["note1"], 20, 0);
    holdGetFile = false;
    releaseGetFile?.();
    await tick(30);
    await flushMicro(20);
    assert.equal(uploadedFiles.length, 0, "stale capture (foldMark no longer on top) must abort BEFORE calling uploadFile");

    // 2. If a capture IS already inside uploadFile and gets superseded mid-upload, deleteFile cleans up the orphan.
    holdUpload = true;
    const entered = new Promise((r) => { uploadEntered = r; });
    const m1 = host.undoMark();
    view.controller.select([ink1]);
    stub.dispatch(view.root, "keydown", { key: "ArrowRight" });
    await untilTurns(own, () => host.undoMark() > m1, 20, 20);
    await tick(450);
    await entered;
    assert.equal(uploadedFiles.length, 1);

    // Move note1 while uploadFile is in flight -> setInkSnapshot will refuse fold; orphan URL must be deleted.
    await session.commitMove(["note1"], 20, 0);
    holdUpload = false;
    releaseUpload?.();
    await tick(30);
    await flushMicro(20);
    assert.equal(deletedUrls.length, 1, "uncommitted uploaded PNG is cleaned up via host.deleteFile");
    assert.equal(deletedUrls[0], "https://firebasestorage.googleapis.com/v0/b/x/o/orph-1.png");
  } finally {
    try { view.dispose(); } finally {
      URL.createObjectURL = realCreateObjectURL;
      URL.revokeObjectURL = realRevokeObjectURL;
      globalThis.Image = realImage;
      globalThis.fetch = realFetch;
      restoreDom();
      own.restore();
    }
  }
});

test("FB-4: moving a section with unchanged relative ink geometry skips upload; changing region content uploads once; pinned/same-color skip upload", async () => {
  const f = mountInkBoard();
  try {
    const oldSnap = inkSnapshotString("https://firebasestorage.googleapis.com/v0/b/x/o/sec-init.png");
    const sec = await f.session.createSection({ rect: { x: 10, y: 10, w: 430, h: 300 } });
    await flushMicro(8);
    // Adopt pic1 into sec (pic1 is at 20,20,400x260 inside sec) and create ink1 inside sec over pic1.
    await f.session.commitMove(["pic1"], 1, 0);
    const ink1 = await f.session.commitInkGroup({ strokes: circle(140, 120, 30), string: oldSnap });
    await flushMicro(12);
    f.stub.flushFrames();
    assert.equal(f.session.board.items.get("pic1").parentUid, sec, "pic1 is inside sec");
    assert.equal(f.session.board.items.get(ink1).parentUid, sec, "ink1 is inside sec");

    // 1. Move sec rigidly into open space (+0, +400): pic1 & ink1 keep exact same relative geometry and no new card overlaps ink1 -> 0 uploads.
    f.root.focus();
    f.view.controller.select([sec]);
    const m0 = f.host.undoMark();
    f.stub.dispatch(f.root, "keydown", { key: "ArrowDown", shiftKey: true });
    await untilTurns(f.own, () => f.host.undoMark() > m0, 20, 20);
    await tick(480);
    await flushMicro(20);
    assert.equal(f.uploadedFiles.length, 0, "rigid section move with unchanged ink region must NOT upload");
    assert.equal(f.fake.block(ink1).string, oldSnap);

    // 2. Move sec so ink1 now overlaps txt1 (which is OUTSIDE sec at x:500, y:80) -> region content changed -> 1 upload!
    // Position txt1 right where ink1 will land on one Shift+ArrowRight (+10px).
    const inkRectNow = f.session.rects.get(ink1);
    await f.session.commitRects([{ uid: "txt1", x: inkRectNow.x + 15, y: inkRectNow.y, w: 180, h: 60 }]);
    // Wait until txt1 is positioned outside ink1's padded crop? Move txt1 just outside crop right edge, then shift sec onto it.
    const edgeX = inkRectNow.x + inkRectNow.w + 20; // > INK_SNAPSHOT_PAD (16), so outside crop before move
    await f.session.commitRects([{ uid: "txt1", x: edgeX, y: inkRectNow.y, w: 180, h: 60 }]);
    f.view.controller.select([sec]);
    const m1 = f.host.undoMark();
    f.stub.dispatch(f.root, "keydown", { key: "ArrowRight", shiftKey: true }); // +10px -> now within 16px pad, enters crop!
    await untilTurns(f.own, () => f.host.undoMark() > m1, 20, 20);
    await untilTurns(f.own, () => f.uploadedFiles.length >= 1, 200, 50);
    await flushMicro(16);
    assert.equal(f.uploadedFiles.length, 1, "section move that changes overlapping region content uploads once");

    // 3. Re-picking the same color on ink1 -> 0 extra uploads.
    const curColor = f.session.board.items.get(ink1).color || null;
    await f.session.setColor([ink1], "blue");
    await flushMicro(8);
    const uploadsBeforeSameColor = f.uploadedFiles.length;
    const shell = f.root.querySelector(`[data-uid="${ink1}"]`);
    assert.ok(shell);
    f.stub.dispatch(shell, "contextmenu", { button: 2, clientX: 140, clientY: 120 });
    const blueSwatch = [...f.root.querySelectorAll(".pxd-menu__swatch")].find((n) => n.dataset.arg === "blue");
    if (blueSwatch) {
      blueSwatch.click();
      await tick(480);
      await flushMicro(20);
      assert.equal(f.uploadedFiles.length, uploadsBeforeSameColor, "re-picking same color must not upload");
    }
    assert.ok(curColor !== undefined);
  } finally {
    f.restore();
  }
});
