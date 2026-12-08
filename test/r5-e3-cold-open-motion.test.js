// R5 E3: cold-start open animation does not start while first-open slices are pending,
// uses compositor-only properties, and skips stuttering when the frame budget is already blown.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { SNAP_ROOT_CLASS, removeBoardSnap } from "../src/view/boardsnap-paint.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const ATLAS_CSS = readFileSync(new URL("../src/css/atlas.css", import.meta.url), "utf8");

function makeBigEdgeBoard(cardCount = 120, edgeCount = 560) {
  const children = [];
  for (let i = 0; i < cardCount; i += 1) {
    children.push({
      uid: `c${String(i).padStart(6, "0")}`,
      string: `Card ${i}`,
      props: { plexus: { x: (i % 12) * 260, y: Math.floor(i / 12) * 180, w: 200, h: 100 } },
    });
  }
  const edges = [];
  for (let i = 0; i < edgeCount; i += 1) {
    const from = `c${String(i % cardCount).padStart(6, "0")}`;
    const to = `c${String((i + 1 + Math.floor(i / cardCount)) % cardCount).padStart(6, "0")}`;
    edges.push({
      uid: `e${String(i).padStart(6, "0")}`,
      string: `((${from})) → ((${to}))`,
      props: { plexus: { type: "edge", from, to } },
    });
  }
  children.push({
    uid: "connE301",
    string: "Connections",
    props: { plexus: { type: "edges" } },
    children: edges,
  });
  return children;
}

test("E3: open animations do not start while first-open slices are pending", () => {
  resetSessions();
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  stub.localStorage.setItem("plexus-diagram:vp:g:bigE3001", JSON.stringify({ x: 0, y: 0, zoom: 0.35 }));
  fake.seedBoard({
    uid: "bigE3001",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: makeBigEdgeBoard(120, 560),
  });
  const session = acquireSession("bigE3001", { host, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 };
  stub.document.body.append(mountEl);

  let firstPaintInfo = null;
  let view = null;
  try {
    // Open at overview/map zoom so overview-fast splits shells AND slices 560 edges across 3 frames (EDGE_SLICE = 250).
    view = mountBoardView({
      mountEl,
      session,
      host,
      onFirstPaint: (info) => {
        firstPaintInfo = info;
      },
    });
    // Advance to the go-live frame that builds the first shells and first edge slice (<= 250 edges).
    let goLive = false;
    for (let i = 0; i < 8 && stub.frames.length && !goLive; i += 1) {
      const before = view.stats().shells;
      stub.frames.shift().fn(16);
      goLive = view.stats().shells > before;
    }
    assert.equal(goLive, true, "go-live frame builds first shells");
    assert.equal(view.openSlicesPending(), true, "first-open slices are pending after go-live frame");

    // A zoom animation requested while first-open slices are still pending skips the CSS transition (instant, never janky).
    view.fitView?.();
    assert.equal(view.root.classList.contains("pxd-root--zooming"), false, "zoom transition must not run while slices are pending");

    // Frame 2 reports first paint with slicesPending: true so snapshot hand-off skips fade over pending slices.
    const batch2 = stub.frames.splice(0, stub.frames.length);
    for (const f of batch2) f.fn(16);
    assert.equal(firstPaintInfo?.slicesPending, true, "onFirstPaint reports slicesPending while edge/shell slices remain");

    // Drain remaining slices; once settled, openSlicesPending() becomes false.
    for (let i = 0; i < 30 && (stub.frames.length || view.openSlicesPending()); i += 1) {
      stub.flushFrames();
      stub.flushIdle();
    }
    assert.equal(view.openSlicesPending(), false, "slices settle after pumping");
  } finally {
    view?.dispose?.();
    resetSessions();
    restore();
  }
});

test("E3: snapshot fade uses will-change: opacity and skips fade when cold-start hold frames blow the budget", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const frames = [];
  let t = 1000;
  stub.window.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  stub.window.performance = { now: () => t };
  const step = () => { const due = frames.splice(0); for (const fn of due) fn(); };
  try {
    const mount = stub.document.createElement("div");
    const snap = stub.document.createElement("div");
    snap.className = `pxd-root ${SNAP_ROOT_CLASS}`;
    snap.setAttribute("data-pxd-snap", "1");
    mount.append(snap);
    stub.document.body.append(mount);

    removeBoardSnap(mount, { fade: true });
    assert.equal(snap.style.willChange, "opacity", "compositor-only opacity promotion");
    assert.ok(snap.parentElement, "held before first frame");

    // Cold-start stall: 120 ms long task happened before the hold frame painted -> skip choppy fade at once.
    t += 120;
    step();
    assert.equal(snap.parentElement, null, "blown cold-start frame budget skips the fade instead of stuttering");
  } finally {
    restore();
  }
});

test("E3: Atlas zoomIntoTile snaps cleanly when cold-start navigation blows the first frame budget", async () => {
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  const frames = [];
  let t = 1000;
  stub.window.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  stub.window.performance = { now: () => t };
  const entries = [
    { uid: "b1", title: "Board 1", pageTitle: "Page A", pageUid: "pA", cardCount: 10, updatedAt: 1000 },
  ];
  const index = {
    entries: () => entries,
    get: (uid) => entries.find((e) => e.uid === uid) || null,
    on: () => () => {},
  };
  let view = null;
  try {
    view = createAtlasView({
      doc: stub.document,
      win: stub.window,
      index,
      insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    });
    view.show({});
    // Flush initial draw frame cleanly.
    const initFrames = frames.splice(0);
    for (const fn of initFrames) fn();

    let resolved = false;
    const p = view.zoomIntoTile("b1").then(() => { resolved = true; });
    assert.equal(resolved, false);
    // Simulate a 110 ms cold-start navigation stall before the first zoom animation frame runs.
    t += 110;
    const batch = frames.splice(0);
    for (const fn of batch) fn();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(resolved, true, "zoom animation finishes immediately instead of stuttering after a cold-start stall");
    assert.equal(frames.length, 0, "no further choppy animation frames queued");
    assert.match(ATLAS_CSS, /\.pxd-atlas--fading[^{]*\{[^}]*will-change:\s*opacity/);
  } finally {
    view?.destroy?.();
    restore();
  }
});
