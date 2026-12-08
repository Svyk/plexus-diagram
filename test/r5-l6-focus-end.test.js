import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHost, endPlexusFocus } from "../src/host/roam.js";
import { resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createPanel } from "../src/view/panel.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

// Roam as measured live (2026-12-08): blur() and unmountNode leave :focused-block set; a keydown with keyCode 27 on the
// block's textarea ends the edit (focus null, the block selected blue) and saves the copy; keyCode 27 on <body> with
// blocks selected clears the selection. Roam reads keyCode, so the stub does too.
function roamFocusModel(doc) {
  const m = { focused: null, selected: [], copy: {}, stored: {}, escapes: [], saved: [] };
  const api = {
    ui: {
      getFocusedBlock: () => (m.focused ? { "block-uid": m.focused.uid, "window-id": m.focused.win } : null),
      multiselect: { getSelected: () => m.selected.map((s) => ({ "block-uid": s.uid, "window-id": s.win })) },
    },
  };
  // Roam's own Escape handler for a block textarea.
  const armTextarea = (ta, uid, win) => {
    ta.addEventListener("keydown", (event) => {
      if (event.keyCode !== 27) return;
      m.escapes.push({ uid, win, key: event.key });
      if (!m.focused || m.focused.win !== win) return;
      m.saved.push([uid, ta.value]);
      m.stored[uid] = ta.value;
      m.focused = null;
      m.selected = [{ uid, win }];
    });
  };
  doc.body.addEventListener("keydown", (event) => {
    if (event.keyCode !== 27 || event.target !== doc.body) return;
    m.escapes.push({ body: true, key: event.key });
    if (!m.focused) m.selected = [];
  });
  return { m, api, armTextarea };
}

function withStub(fn) {
  const stub = createDomStub();
  const restore = stub.install();
  try { return fn(stub); } finally { restore(); }
}

function liveTextarea(stub, { uid, win, scope = "pxd-root", value = "" }) {
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = scope;
  const ta = doc.createElement("textarea");
  ta.id = `block-input-${win}-${uid}`;
  ta.value = value;
  root.append(ta);
  doc.body.append(root);
  doc.getElementById = (id) => (id === ta.id ? ta : null);
  return { root, ta };
}

test("L6-D1a: endPlexusFocus ends a live Plexus edit through Roam's own Escape and clears the selection it leaves", () => withStub((stub) => {
  const { m, api, armTextarea } = roamFocusModel(stub.document);
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.api.ui = { ...fake.api.ui, ...api.ui };
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const win = "render-page-pxR11pg2-uuid-1";
  const { root, ta } = liveTextarea(stub, { uid: "pxR11p1", win, value: "Child one typed" });
  armTextarea(ta, "pxR11p1", win);
  m.focused = { uid: "pxR11p1", win };

  assert.equal(host.endPlexusFocus({ within: root }), true);
  assert.equal(m.focused, null, "Roam's focused-block is cleared");
  assert.deepEqual(m.selected, [], "the blue selection Roam's Escape leaves is cleared");
  assert.deepEqual(m.saved, [["pxR11p1", "Child one typed"]], "Roam saved the typed text itself");
  assert.ok(m.escapes.every((e) => e.key === ""), "the Escape carries no `key`, so no Plexus handler acts on it");
}));

test("L6-D1b: endPlexusFocus leaves real Roam edits, other extensions' editors and user selections alone", () => withStub((stub) => {
  const { m, api, armTextarea } = roamFocusModel(stub.document);
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.api.ui = { ...fake.api.ui, ...api.ui };
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });

  // A main-outline edit.
  const real = "user-body-outline-pg";
  const a = liveTextarea(stub, { uid: "realBlk01", win: real, scope: "roam-article" });
  armTextarea(a.ta, "realBlk01", real);
  m.focused = { uid: "realBlk01", win: real };
  assert.equal(host.endPlexusFocus(), false);
  assert.deepEqual(m.focused, { uid: "realBlk01", win: real });
  assert.deepEqual(m.escapes, []);

  // A render-block editor that is not inside the Plexus element being closed.
  const other = "render-block-path-otherBlk1-uuid-9";
  const b = liveTextarea(stub, { uid: "otherBlk1", win: other, scope: "someone-else" });
  armTextarea(b.ta, "otherBlk1", other);
  m.focused = { uid: "otherBlk1", win: other };
  assert.equal(host.endPlexusFocus(), false, "outside any Plexus element");
  const mine = stub.document.createElement("div");
  assert.equal(host.endPlexusFocus({ within: mine }), false, "outside the given element");
  assert.deepEqual(m.escapes, []);

  // No focus, but a selection of real outline blocks: untouched.
  m.focused = null;
  m.selected = [{ uid: "realBlk01", win: real }];
  host.endPlexusFocus();
  assert.deepEqual(m.selected, [{ uid: "realBlk01", win: real }]);
}));

test("L6-D1c: after the Escape is sent, resync does not reset Roam's copy before Roam saves it", () => withStub((stub) => {
  const fake = createFakeRoam({ echoDelay: 0 });
  const win = "render-block-path-pxR11t01-uuid-2";
  let focused = { "block-uid": "pxR11t01", "window-id": win };
  const mounts = [];
  fake.api.ui.getFocusedBlock = () => focused;
  fake.api.ui.multiselect = { getSelected: () => [] };
  const render = fake.api.ui.components.renderBlock;
  fake.api.ui.components.renderBlock = (arg) => { mounts.push(arg.uid); return render(arg); };
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const { root, ta } = liveTextarea(stub, { uid: "pxR11t01", win });
  // Roam handles the Escape one task later: the focus is still set when the caller unmounts and resyncs.
  let escaped = 0;
  ta.addEventListener("keydown", (event) => { if (event.keyCode === 27) escaped += 1; });
  assert.equal(host.endPlexusFocus({ within: root }), true);
  assert.equal(escaped >= 1, true);
  ta.remove();
  stub.document.getElementById = () => null;
  assert.equal(host.resyncStaleFocus(), false, "no off-screen mount (it would set the copy back to the stored text)");
  assert.deepEqual(mounts, []);
  focused = null;
}));

test("L6-D1d: a dead Plexus window (textarea gone) is refocused off screen and ended with Escape", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const { m, api, armTextarea } = roamFocusModel(doc);
    const fake = createFakeRoam({ echoDelay: 0 });
    const mounts = [];
    let ta = null;
    fake.api.ui = {
      ...fake.api.ui,
      ...api.ui,
      components: {
        ...fake.api.ui.components,
        renderBlock: ({ uid, el }) => {
          mounts.push(uid);
          const view = doc.createElement("div");
          view.id = `block-input-render-block-path-${uid}-uuid-off-${uid}`;
          el.append(view);
        },
        unmountNode: ({ el }) => { el.replaceChildren?.(); },
      },
      setBlockFocusAndSelection: async ({ location }) => {
        m.focused = { uid: location["block-uid"], win: location["window-id"] };
        const holder = doc.body.querySelector(".pxd-focus-resync");
        ta = doc.createElement("textarea");
        ta.id = `block-input-${location["window-id"]}-${location["block-uid"]}`;
        armTextarea(ta, location["block-uid"], location["window-id"]);
        holder.replaceChildren(ta);
      },
    };
    const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
    const dead = "render-page-pxR11pg2-uuid-dead";
    m.focused = { uid: "pxR11p1", win: dead };
    doc.getElementById = () => null;
    assert.equal(host.endPlexusFocus(), true);
    for (let i = 0; i < 20 && m.focused; i++) await new Promise((r) => setTimeout(r, 0));
    assert.equal(m.focused, null, "focus ended");
    assert.deepEqual(m.selected, [], "no selection left");
    assert.ok(ta, "the off-screen mount took the focus first");
    assert.equal(doc.body.querySelector(".pxd-focus-resync"), null, "the off-screen mount is gone");
    assert.ok(mounts.length >= 1);
  } finally {
    restore();
  }
});

test("L6-D1e: Escape from a page-card row edit ends Roam's focus (blur alone does not), before the editor unmounts", async () => {
  const events = [];
  const pageUid = "pxR11pg2";
  const rowUid = "pxR11p1";
  const winId = `render-page-${pageUid}-uuid7777`;
  let model = null;
  let api = null;
  let taRef = null;
  const renderPage = (el) => {
    const doc = el.ownerDocument || globalThis.document;
    if (!model) {
      const made = roamFocusModel(doc);
      model = made;
      api = made.api;
    }
    const ta = doc.createElement("textarea");
    ta.className = "rm-block-input rm-block__input";
    ta.id = `block-input-${winId}-${rowUid}`;
    ta.value = "Child one of the page";
    ta.setSelectionRange = () => {};
    const origBlur = ta.blur.bind(ta);
    ta.blur = () => { events.push("blur"); origBlur(); };
    model.armTextarea(ta, rowUid, winId);
    el.append(ta);
    taRef = ta;
    doc.activeElement = ta;
    doc.getElementById = (id) => (id === ta.id && ta.isConnected !== false ? ta : null);
    model.m.focused = { uid: rowUid, win: winId };
  };
  const cards = [{ uid: "pxR11pgc", string: "[[Page Two]]", plexus: { ":x": 40, ":y": 40, ":w": 320, ":h": 240 } }];
  const f = mount({
    cards,
    host: {
      pageUid: () => pageUid,
      pageOutline: () => ({ uid: pageUid, exists: true, blocks: [{ uid: rowUid, string: "Child one of the page", open: true, children: [] }] }),
      blockString: (u) => (u === rowUid ? "Child one of the page" : null),
      renderPage,
      unmount: () => { events.push(`unmount:${model?.m.focused ? "focused" : "free"}`); },
      resyncStaleFocus: () => false,
      endPlexusFocus: (opts) => {
        events.push("end");
        return endPlexusFocus(api, null, opts);
      },
      api: { ui: { getFocusedBlock: () => api?.ui.getFocusedBlock(), setBlockFocusAndSelection: () => {} } },
    },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=pxR11pgc]");
    const row = card.querySelector(`[data-pxd-row="${rowUid}"]`);
    f.stub.dispatch(row, "pointerdown", { button: 0, clientX: 60, clientY: 90, pointerId: 1 });
    f.stub.dispatch(row, "pointerup", { button: 0, clientX: 60, clientY: 90, pointerId: 1 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    assert.deepEqual(model.m.focused, { uid: rowUid, win: winId });
    events.length = 0;
    f.stub.dispatch(taRef, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false);
    assert.equal(model.m.focused, null, "Roam's focused-block is null after Escape");
    assert.deepEqual(model.m.selected, [], "no blue selection left");
    const end = events.indexOf("end");
    assert.ok(model.m.escapes.some((e) => e.uid === rowUid && e.key === ""), "Roam's Escape reached the row textarea");
    const unmount = events.findIndex((e) => e.startsWith("unmount"));
    assert.ok(end >= 0 && end < unmount, `Roam's edit ended (${end}) before the editor unmounted (${unmount}): ${events}`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L6-D1f: closing the Info panel after an edit ends Roam's edit of the Info window before the mount goes", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    const { m, api, armTextarea } = roamFocusModel(doc);
    const events = [];
    const win = "render-block-path-cardInf1-uuid888";
    const host = {
      cardInfo: async () => ({ kind: "card", uid: "cardInf1", body: "Info", attributes: [], refs: [], boards: [] }),
      renderBlock(mount, uid) {
        const ta = doc.createElement("textarea");
        ta.className = "rm-block-input rm-block__input";
        ta.id = `block-input-${win}-${uid}`;
        ta.value = "Plain text card i";
        armTextarea(ta, uid, win);
        mount.append(ta);
        doc.activeElement = ta;
        doc.getElementById = (id) => (id === ta.id && ta.isConnected !== false ? ta : null);
        m.focused = { uid, win };
      },
      unmount() { events.push(`unmount:${m.focused ? "focused" : "free"}`); },
      resyncStaleFocus() { events.push("resync"); return false; },
      endPlexusFocus(opts) { events.push("end"); return endPlexusFocus(api, null, opts); },
      api,
    };
    const panel = createPanel({ doc, root, host, on: { isFullscreen: () => true } });
    panel.open("info");
    panel.setSelection({ uid: "cardInf1", type: "card", kind: "block", title: "Plain text card" });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(m.focused, { uid: "cardInf1", win }, "the Info mount took Roam's focus");
    panel.close();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(m.focused, null, "Roam's focused-block is null after the panel closes");
    assert.deepEqual(m.selected, []);
    assert.deepEqual(m.saved, [["cardInf1", "Plain text card i"]], "Roam saved the typed text");
    assert.ok(events.indexOf("end") >= 0 && events.indexOf("end") < events.findIndex((e) => e.startsWith("unmount")), JSON.stringify(events));
    panel.dispose();
  } finally {
    restore();
  }
});
