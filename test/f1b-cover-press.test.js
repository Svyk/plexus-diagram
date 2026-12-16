// F1b-2: a press inside the one frame before the deferred hand-off cover paint (W7 Z1-3, coverOncePerSettle) skipped
// that paint. When the press ends as a plain click (no settle), the release runs then: the burst canvas does not stay up.
import assert from "node:assert/strict";
import { test } from "node:test";

import { bigBoardTree } from "../src/model/stress-board.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBig, tick } from "./fixtures/big-mount.js";

const without = (node, uid) => ({ ...node, ":block/children": (node[":block/children"] || []).filter((c) => c[":block/uid"] !== uid).map((c) => without(c, uid)) });
const P = { clientX: 700, clientY: 450 };

test("F1b-2: settle, press inside the queued cover frame, release as a click: the burst canvas is hidden, no box is left", async () => {
  const m = mountBig({ x: 300, y: 20, zoom: 0.15 }, { flags: { canvasPrebuild: false }, renderMs: 12 });
  const root = () => m.view.root;
  const press = () => m.stub.dispatch(root(), "pointerdown", { ...P, button: 0, buttons: 1, pointerId: 7 });
  const lift = () => {
    m.stub.dispatch(root(), "pointerup", { ...P, button: 0, buttons: 0, pointerId: 7 });
    m.stub.dispatch(root(), "click", { ...P, button: 0 });
  };
  const pump = async (n) => { for (let i = 0; i < n; i += 1) { m.stub.flushFrames(); m.stub.flushTimers(); m.stub.flushIdle(); await tick(16); } };
  try {
    await m.pump(300); await m.settle(); await tick(200); await m.pump(100);
    // Three rail steps in, to the map tier, where the shells cover the view.
    for (let s = 0; s < 3; s += 1) {
      m.stub.dispatch(root().querySelector(".pxd-rail__zoom-in"), "click", {});
      for (let i = 0; i < 4; i += 1) m.stub.flushFrames();
      await tick(130);
      await pump(8);
    }
    assert.equal(m.view.state().lod, "map");
    // Select the card under P, so the later click on it changes nothing (the no-settle end of a gesture).
    press(); lift();
    await pump(8);
    const sel = m.view.state().selection;
    assert.equal(sel.length, 1, "a card is selected");
    // A wheel pan out and back: the burst canvas is up, and the settle queues the hand-off paint for the next frame.
    const c0 = m.view.underlayStats().cover;
    const vp0 = m.view.viewport();
    for (const dx of [60, 60, 60, -60, -60, -60]) {
      m.stub.dispatch(root(), "wheel", { deltaX: dx, deltaY: 0, ctrlKey: false, deltaMode: 0, ...P });
      m.stub.flushFrames();
    }
    assert.equal(m.view.underlayStats().kind, "burst", "the pan drew the burst canvas");
    let queued = false;
    for (let i = 0; i < 80 && !queued; i += 1) {
      await tick(16);
      for (const fn of [m.stub.flushTimers, m.stub.flushIdle, m.stub.flushFrames]) {
        fn();
        if (m.view.underlayStats().cover.released > c0.released) { queued = true; break; }
      }
    }
    assert.ok(queued, "the settle queued the hand-off cover paint");
    assert.deepEqual(m.view.viewport(), vp0, "the camera is back where the card was selected");
    // The press lands before the queued frame: the frame sees the gesture and skips its paint.
    press();
    m.stub.flushFrames();
    assert.equal(m.view.underlayStats().cover.skipped - c0.skipped, 1, "the queued paint was skipped by the press");
    const rel = () => m.view.underlayStats().cover.released;
    const rel0 = rel();
    lift();
    assert.deepEqual(m.view.state().selection, sel, "the click changed nothing (no settle)");
    const owed = rel() === rel0;
    m.stub.flushFrames();
    if (owed) {
      // The press landed while the first settle's background tail was still running, so the view owed that settle:
      // it runs at the release, and its own hand-off releases the canvas some frames later.
      for (let i = 0; i < 120 && rel() === rel0; i += 1) await pump(1);
      assert.ok(rel() > rel0, `the click released the canvas, at once or through the settle it owed: ${JSON.stringify(m.view.underlayStats().cover)}`);
      for (let i = 0; i < 60 && m.view.underlayStats().kind === "burst"; i += 1) await pump(1);
    }
    const u = m.view.underlayStats();
    const a = m.view.paintAudit();
    assert.notEqual(u.kind, "burst", `the burst canvas is hidden after the click: ${JSON.stringify(u.cover)}`);
    assert.equal(a.missing, 0, `no card shows nothing: ${JSON.stringify(a)}`);
    // boxes under shells that attached after the cover paint are hidden by the shell, and the queue may still be draining, so they are not counted here.
    assert.equal(a.gone, 0, `no stale box: ${JSON.stringify(a)}`);
    // Deleting that card leaves no box for it.
    const uid = sel[0];
    const next = buildBoard(without(bigBoardTree(), uid));
    assert.equal(next.items.has(uid), false);
    m.session.board = next;
    m.session.rects = worldRects(next);
    m.session.commitMove([], 0, 0);
    m.stub.flushFrames();
    assert.equal(m.view.paintAudit().gone, 0, "no box for the deleted card in the next frame");
    await pump(8);
    const after = m.view.paintAudit();
    assert.equal(after.gone, 0, `no box for the deleted card: ${JSON.stringify(after)}`);
    assert.equal(after.missing, 0, `no card shows nothing: ${JSON.stringify(after)}`);
  } finally { m.done(); }
});
