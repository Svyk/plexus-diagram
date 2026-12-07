// Fix F-L3-1: an undone card text edit was written back the next time any card entered edit.
// Roam (route-app.js) keeps a local copy of a focused block's text in app-state [:blocks uid :string]. On a focus
// change it dispatches update-block for the block it had focused, which saves that copy when it differs from the
// stored string. A mounted block component keeps the copy equal to the stored string ($APP.Ftb: on mount, and when
// the stored string changes). Roam's undo restores the app-state saved with the edit: the card's editor window as the
// focused block and the typed text as the copy. That window is gone, so nothing syncs the copy, and the next focus
// change wrote the undone text back. The host now mounts the block once off screen after an undo or redo step.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

// Roam's focus model on top of the fake: stored strings, one local copy per block, the focused block, and an undo
// that puts back the app-state recorded with the edit (focused card window, typed copy).
function roamModel(fake) {
  const m = { stored: { es2: "Escape card two" }, local: {}, focused: null, writes: [], mounts: [] };
  const save = (uid) => {
    const copy = m.local[uid];
    if (typeof copy === "string" && copy !== m.stored[uid]) { m.stored[uid] = copy; m.writes.push([uid, copy]); }
  };
  m.focus = (uid, win) => { const prev = m.focused; m.focused = { uid, win }; if (prev && prev.uid !== uid) save(prev.uid); };
  const api = fake.api;
  api.ui.getFocusedBlock = () => (m.focused ? { "block-uid": m.focused.uid, "window-id": m.focused.win } : null);
  const render = api.ui.components.renderBlock;
  api.ui.components.renderBlock = (arg) => {
    m.mounts.push(arg.uid);
    m.local[arg.uid] = m.stored[arg.uid]; // Roam's block component syncs the copy on mount
    return render(arg);
  };
  // The card edit: typed in the card's renderBlock window, saved by Roam, window unmounted at exit.
  m.editCard = (text) => {
    m.focused = { uid: "es2", win: "render-block-path-es2-uuid0001" };
    m.local.es2 = text;
    m.before = { stored: m.stored.es2 };
    m.stored.es2 = text;
  };
  api.data.undo = () => {
    fake.calls.push(["undo"]);
    m.stored.es2 = m.before.stored;
    m.focused = { uid: "es2", win: "render-block-path-es2-uuid0001" };
    m.local.es2 = "Escape card two w"; // the app-state recorded with the save
    return Promise.resolve();
  };
  api.data.redo = () => {
    fake.calls.push(["redo"]);
    m.stored.es2 = "Escape card two w";
    m.focused = { uid: "es2", win: "render-block-path-es2-uuid0001" };
    m.local.es2 = "Escape card two";
    return Promise.resolve();
  };
  return m;
}

function hostSetup() {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  const m = roamModel(fake);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  return { stub, fake, m, host, done: restore };
}

test("Fix F-L3-1: after an undo, the next focus change does not write the undone card text back", async () => {
  const { stub, fake, m, host, done } = hostSetup();
  try {
    m.editCard("Escape card two w");
    await host.undo();
    assert.equal(m.stored.es2, "Escape card two", "undone");
    assert.deepEqual(m.mounts, ["es2"], "the dead focus is mounted once");
    assert.equal(fake.calls.filter((c) => c[0] === "unmountNode").length, 1, "and unmounted");
    assert.equal(stub.document.body.querySelectorAll(".pxd-focus-resync").length, 0, "no node left behind");
    m.focus("es1", "render-block-path-es1-uuid0002");
    assert.deepEqual(m.writes, [], "nothing written back");
    assert.equal(m.stored.es2, "Escape card two");
  } finally { done(); }
});

test("Fix F-L3-1: a redo leaves Roam's copy equal to the redone text", async () => {
  const { m, host, done } = hostSetup();
  try {
    m.editCard("Escape card two w");
    await host.undo();
    await host.redo();
    assert.equal(m.stored.es2, "Escape card two w");
    m.focus("es1", "render-block-path-es1-uuid0002");
    assert.deepEqual(m.writes, []);
  } finally { done(); }
});

test("Fix F-L3-1: a page block focus or a live card editor is left to Roam", async () => {
  const { stub, m, host, done } = hostSetup();
  try {
    m.focused = { uid: "pg1", win: "abc-body-outline-page0001" };
    assert.equal(host.resyncStaleFocus(), false);
    m.focused = { uid: "es2", win: "render-block-path-es2-uuid0001" };
    stub.document.getElementById = (id) => (id === "block-input-render-block-path-es2-uuid0001-es2" ? {} : null);
    assert.equal(host.resyncStaleFocus(), false);
    delete stub.document.getElementById;
    m.focused = null;
    assert.equal(host.resyncStaleFocus(), false);
    assert.deepEqual(m.mounts, []);
  } finally { done(); }
});

const cards = [
  { uid: "cardEs001", string: "Escape card one", plexus: { ":h": 120, ":fixedH": true } },
  { uid: "cardEs002", string: "Escape card two", plexus: { ":h": 120, ":fixedH": true } },
];

test("Fix F-L3-1: a card editor resets a dead Roam focus before it opens, never while typed text waits", async () => {
  const calls = [];
  const stored = { cardEs001: "Escape card one", cardEs002: "Escape card two" };
  let seq = 0;
  const renderBlock = (el, uid) => {
    const doc = el.ownerDocument || globalThis.document;
    const ta = doc.createElement("textarea");
    ta.className = "rm-block-input rm-block__input";
    ta.id = `block-input-render-block-path-${uid}-uuid000${++seq}-${uid}`;
    ta.setSelectionRange = () => {};
    ta.value = stored[uid] ?? "";
    el.append(ta);
  };
  // Roam has not saved the typed text yet: the stored string stays behind, so the exit's flush waits.
  const f = mount({ cards, host: { renderBlock, blockString: (uid) => stored[uid] ?? null, resyncStaleFocus: () => { calls.push("resync"); return true; } } });
  try {
    await show(f);
    const one = f.view.root.querySelector("[data-uid=cardEs001]");
    f.stub.dispatch(one.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(one.classList.contains("pxd-item--editing"), true);
    assert.deepEqual(calls, ["resync"]);
    const ta = one.querySelector(".pxd-item__editor textarea");
    ta.value = "Escape card one typed";
    f.stub.dispatch(ta, "input", {});
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    const two = f.view.root.querySelector("[data-uid=cardEs002]");
    f.stub.dispatch(two.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(two.classList.contains("pxd-item--editing"), true);
    assert.deepEqual(calls, ["resync"], "the first card's typed text still waits for Roam's save");
  } finally { f.restore(); }
});

test("Fix F-L3-1: a card painted at exit with its typed text shows the model again after a board Undo", async () => {
  const stored = { cardEs001: "Escape card one", cardEs002: "Escape card two" };
  let undos = 0;
  const renderBlock = (el, uid) => {
    const doc = el.ownerDocument || globalThis.document;
    const ta = doc.createElement("textarea");
    ta.className = "rm-block-input rm-block__input";
    ta.id = `block-input-render-block-path-${uid}-uuid0009-${uid}`;
    ta.setSelectionRange = () => {};
    ta.value = stored[uid] ?? "";
    el.append(ta);
  };
  // Roam saves the typed text and the Undo takes it back in one batch: the board model never changes.
  const f = mount({ cards, host: { renderBlock, blockString: (uid) => stored[uid] ?? null }, session: { undo: async () => { undos += 1; } } });
  try {
    await show(f);
    const two = f.view.root.querySelector("[data-uid=cardEs002]");
    f.stub.dispatch(two.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    const ta = two.querySelector(".pxd-item__editor textarea");
    ta.value = "Escape card two w";
    f.stub.dispatch(ta, "input", {});
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    const shown = () => two.querySelector(".pxd-item__string")?.textContent ?? "";
    assert.match(shown(), /Escape card two w/, "the exit shows the typed text at once");
    f.stub.document.activeElement = f.view.root; // the board has the keys
    f.stub.dispatch(f.view.root, "keydown", { key: "z", metaKey: true });
    await settleEdit(f.stub);
    assert.equal(undos, 1, "one board Undo");
    assert.doesNotMatch(shown(), /two w/, "the card shows the model's text again");
    assert.match(shown(), /Escape card two/);
  } finally { f.restore(); }
});
