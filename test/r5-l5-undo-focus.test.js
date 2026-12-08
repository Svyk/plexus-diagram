import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { resetSessions } from "../src/session.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

function makeRoamHostSetup() {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  const m = { stored: { pxR9p1: "Child one of the page", es2: "Note text" }, local: {}, focused: null, mounts: [] };
  fake.api.ui.getFocusedBlock = () => (m.focused ? { "block-uid": m.focused.uid, "window-id": m.focused.win } : null);
  const origRender = fake.api.ui.components.renderBlock;
  fake.api.ui.components.renderBlock = (arg) => {
    m.mounts.push(arg.uid);
    m.local[arg.uid] = m.stored[arg.uid];
    return origRender(arg);
  };
  const origUndo = fake.api.data.undo;
  const undoSnapshots = [];
  fake.api.data.undo = () => {
    undoSnapshots.push({ focused: m.focused ? { ...m.focused } : null, mountsBefore: m.mounts.length });
    return origUndo();
  };
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  return { stub, fake, m, undoSnapshots, host, done: restore };
}

test("L5-C1: resyncStaleFocus handles render-page-, render-block-, and Plexus-owned pageEditWindowId windows, never real Roam edits", () => {
  const { stub, m, host, done } = makeRoamHostSetup();
  try {
    // 1. Live R5-5 window-id shape: render-page-<pageUid>-<uuid>
    m.focused = { uid: "pxR9p1", win: "render-page-pxR9pg2-uuid-1234" };
    assert.equal(host.resyncStaleFocus(), true, "stale render-page-<pageUid>-<uuid> focus is resynced");
    assert.deepEqual(m.mounts, ["pxR9p1"]);

    // 2. render-page-path- window-id shape
    m.mounts.length = 0;
    m.focused = { uid: "pxR9p1", win: "render-page-path-pxR9pg2-uuid-5678" };
    assert.equal(host.resyncStaleFocus(), true, "stale render-page-path- focus is resynced");
    assert.deepEqual(m.mounts, ["pxR9p1"]);

    // 3. Registered L2-A pageEditWindowId window (e.g. a window id extracted from a Plexus card editor)
    m.mounts.length = 0;
    host.noteFocusWindow?.("6sW6Rit-body-outline-pxR9pg2");
    m.focused = { uid: "pxR9p1", win: "6sW6Rit-body-outline-pxR9pg2" };
    assert.equal(host.resyncStaleFocus(), true, "stale registered Plexus window is resynced");
    assert.deepEqual(m.mounts, ["pxR9p1"]);

    // 4. Real Roam main-window edit outside the board is NEVER touched
    m.mounts.length = 0;
    m.focused = { uid: "pxR9p1", win: "realUser-body-outline-otherPage" };
    assert.equal(host.resyncStaleFocus(), false, "real Roam edit outside the board is left alone");
    assert.deepEqual(m.mounts, []);

    // 5. Live mounted render-page editor is left alone
    m.focused = { uid: "pxR9p1", win: "render-page-pxR9pg2-uuid-live" };
    const live = stub.document.createElement("textarea");
    live.id = "block-input-render-page-pxR9pg2-uuid-live-pxR9p1";
    stub.document.body.append(live);
    stub.document.getElementById = (id) => (id === live.id ? live : null);
    assert.equal(host.resyncStaleFocus(), false, "live mounted render-page editor is left alone");
    assert.deepEqual(m.mounts, []);
    delete stub.document.getElementById;
  } finally {
    done();
  }
});

test("L5-C2: Escape from a page-card row edit (with no typing) blurs Roam's textarea before unmount so Roam focus clears", async () => {
  const events = [];
  let focusedBlock = null;
  let taRef = null;
  const pageUid = "pxR9pg2";
  const rowUid = "pxR9p1";
  const winId = `render-page-${pageUid}-uuid9999`;

  const renderPage = (el) => {
    const doc = el.ownerDocument || globalThis.document;
    const ta = doc.createElement("textarea");
    ta.className = "rm-block-input rm-block__input";
    ta.id = `block-input-${winId}-${rowUid}`;
    ta.value = "Child one of the page";
    ta.setSelectionRange = () => {};
    const origBlur = ta.blur.bind(ta);
    ta.blur = () => {
      events.push("blur");
      focusedBlock = null;
      origBlur();
    };
    el.append(ta);
    taRef = ta;
    doc.activeElement = ta;
    focusedBlock = { "block-uid": rowUid, "window-id": winId };
  };

  const unmount = () => { events.push("unmount"); };
  const resyncCalls = [];

  const cards = [
    {
      uid: "pxR9pgc",
      string: "[[Page Two]]",
      plexus: { ":x": 40, ":y": 40, ":w": 320, ":h": 240 },
    },
  ];
  const f = mount({
    cards,
    host: {
      pageUid: () => pageUid,
      pageOutline: () => ({
        uid: pageUid,
        exists: true,
        blocks: [{ uid: rowUid, string: "Child one of the page", open: true, children: [] }],
      }),
      blockString: (u) => (u === rowUid ? "Child one of the page" : null),
      renderPage,
      unmount,
      resyncStaleFocus: () => { resyncCalls.push(focusedBlock ? { ...focusedBlock } : null); return Boolean(focusedBlock); },
      api: {
        ui: {
          getFocusedBlock: () => focusedBlock,
          setBlockFocusAndSelection: () => {},
        },
      },
    },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=pxR9pgc]");
    const row = card.querySelector(`[data-pxd-row="${rowUid}"]`);
    assert.ok(row, "page card row rendered");
    // Enter page-card row edit (no typing)
    f.stub.dispatch(row, "pointerdown", { button: 0, clientX: 60, clientY: 90, pointerId: 1 });
    f.stub.dispatch(row, "pointerup", { button: 0, clientX: 60, clientY: 90, pointerId: 1 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true, "page card entered edit");
    assert.ok(taRef, "renderPage mounted textarea");
    assert.deepEqual(focusedBlock, { "block-uid": rowUid, "window-id": winId });
    events.length = 0;

    // Press Escape without typing anything
    f.stub.dispatch(taRef, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false, "page card exited edit");
    assert.equal(focusedBlock, null, "Roam focusedBlock cleared on Escape from page-row edit");
    const blurIdx = events.indexOf("blur");
    const unmountIdx = events.indexOf("unmount");
    assert.ok(blurIdx >= 0 && unmountIdx >= 0 && blurIdx < unmountIdx, `blur (${blurIdx}) ran before unmount (${unmountIdx})`);
    assert.ok(resyncCalls.length >= 1, "resyncStaleFocus ran on edit exit");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L5-C3: unmounting panel Info editor blurs Roam focus and runs resyncStaleFocus", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    let focusedBlock = null;
    const events = [];
    const host = {
      cardInfo: async () => ({ kind: "page", pageUid: "pgInfo1", uid: "cardInf1", body: "Info", attributes: [], refs: [], boards: [] }),
      renderPage(mount) {
        const ta = doc.createElement("textarea");
        ta.className = "rm-block-input rm-block__input";
        ta.id = "block-input-render-page-pgInfo1-uuid777-rowInf1";
        const origBlur = ta.blur.bind(ta);
        ta.blur = () => {
          events.push("blur");
          focusedBlock = null;
          origBlur();
        };
        mount.append(ta);
        doc.activeElement = ta;
        focusedBlock = { "block-uid": "rowInf1", "window-id": "render-page-pgInfo1-uuid777" };
      },
      unmount() { events.push("unmount"); },
      resyncStaleFocus() { events.push("resync"); return true; },
      api: { ui: { getFocusedBlock: () => focusedBlock } },
    };
    const panel = createPanel({
      doc,
      root,
      host,
      on: { isFullscreen: () => true },
    });
    panel.open("info");
    panel.setSelection({ uid: "cardInf1", type: "card", kind: "page", title: "Page Info" });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(focusedBlock, "Info mount focused a textarea");
    panel.setSelection(null);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(focusedBlock, null, "Info mount unmount cleared Roam focus");
    const bIdx = events.indexOf("blur");
    const uIdx = events.indexOf("unmount");
    const rIdx = events.indexOf("resync");
    assert.ok(bIdx >= 0 && bIdx < uIdx && uIdx < rIdx, `expected blur -> unmount -> resync, got ${JSON.stringify(events)}`);
    panel.dispose();
  } finally {
    restore();
  }
});

test("L5-C4: Cmd+Z after a stale render-page- focus runs Plexus undo and never falls through to Roam's native undo", async () => {
  const { stub, fake, m, undoSnapshots, host, done } = makeRoamHostSetup();
  try {
    // 1. Verify host.undo() resyncs a stale render-page- focus restored by data.undo()
    m.focused = { uid: "pxR9p1", win: "render-page-pxR9pg2-uuid-stale" };
    await host.undo();
    assert.equal(undoSnapshots.length, 1);
    assert.deepEqual(m.mounts, ["pxR9p1"], "stale render-page- focus resynced once after data.undo()");
  } finally {
    done();
  }

  // 2. Verify board Cmd+Z with a stale render-page- focus (and even a detached/hidden textarea as activeElement)
  // runs Plexus undo and blocks Roam's native document/window undo listener, while a real visible Roam textarea
  // outside the board still lets Cmd+Z reach Roam.
  let plexusUndos = 0;
  let roamNativeUndos = 0;
  let resyncBeforeUndo = 0;
  const staleFocused = { "block-uid": "pxR9p1", "window-id": "render-page-pxR9pg2-uuid-stale" };
  const f = mount({
    cards: [{ uid: "pxR9img", string: "![img](https://example.com/a.png)", plexus: { ":x": 40, ":y": 40, ":w": 320, ":h": 240 } }],
    host: {
      resyncStaleFocus: () => { resyncBeforeUndo += 1; return true; },
      api: { ui: { getFocusedBlock: () => staleFocused } },
    },
    session: {
      undo: async () => { plexusUndos += 1; },
    },
  });
  try {
    await show(f);
    // Simulate Roam's own document-level Cmd+Z shortcut listener
    const onRoamUndo = (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && String(ev.key).toLowerCase() === "z") {
        roamNativeUndos += 1;
      }
    };
    f.stub.document.addEventListener("keydown", onRoamUndo);
    try {
      // Case A: stale render-page- focus in Roam app-db, activeElement is body (or board root), card selected
      f.view.controller.select(["pxR9img"]);
      f.stub.flushFrames();
      f.stub.document.activeElement = f.view.root;
      const ev1 = f.stub.dispatch(f.view.root, "keydown", { key: "z", metaKey: true });
      await settleEdit(f.stub);
      assert.equal(plexusUndos, 1, "Plexus undo ran after stale render-page- focus");
      assert.equal(roamNativeUndos, 0, "Roam native undo was NOT called");
      assert.equal(ev1.defaultPrevented, true, "Cmd+Z default prevented");
      assert.ok(resyncBeforeUndo >= 1, "resyncStaleFocus ran on board undo");

      // Case B: a hidden/detached textarea somehow left as activeElement must NOT fool Cmd+Z into yielding to Roam
      const ghostTa = f.stub.document.createElement("textarea");
      ghostTa.id = "block-input-render-page-pxR9pg2-uuid-stale-pxR9p1";
      ghostTa.style.display = "none";
      f.view.root.append(ghostTa);
      f.stub.document.activeElement = ghostTa;
      const ev2 = f.stub.dispatch(f.view.root, "keydown", { key: "z", metaKey: true });
      await settleEdit(f.stub);
      assert.equal(plexusUndos, 2, "Plexus undo ran when activeElement was a hidden textarea");
      assert.equal(roamNativeUndos, 0, "Roam native undo was NOT called for hidden textarea");
      assert.equal(ev2.defaultPrevented, true);
      ghostTa.remove();

      // Case C: a REAL visible Roam textarea outside the board MUST still receive Cmd+Z
      const roamTa = f.stub.document.createElement("textarea");
      roamTa.id = "block-input-realUser-body-outline-otherPage-blk001";
      f.stub.document.body.append(roamTa);
      f.stub.document.activeElement = roamTa;
      f.stub.dispatch(roamTa, "keydown", { key: "z", metaKey: true });
      await settleEdit(f.stub);
      assert.equal(plexusUndos, 2, "Plexus undo did NOT steal Cmd+Z from a real visible Roam edit outside the board");
      assert.equal(roamNativeUndos, 1, "Roam native undo ran for real Roam edit outside the board");
      roamTa.remove();
    } finally {
      f.stub.document.removeEventListener("keydown", onRoamUndo);
    }
  } finally {
    f.view.dispose();
    f.restore();
  }
});
