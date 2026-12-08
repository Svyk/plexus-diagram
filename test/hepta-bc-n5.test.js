// Fix round BC, must-fix 6, should-fix 8 and the N5 note: the crumb rename and the finder field under a failed write,
// an IME composition, an Undo and a card edit that is still open.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createChrome } from "../src/view/chrome.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createBoardFinder } from "../src/view/board-finder.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

function chromeSetup(renameCurrent) {
  const stub = createDomStub({});
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const crumbs = [{ uid: "root", title: "Root" }, { uid: "cur", title: "Current" }];
  const chrome = createChrome({
    doc: stub.document,
    root,
    settings: {},
    timers: { later: () => () => {}, frame: () => () => {} },
    crumbs,
    on: { crumb: () => {}, renameCurrent },
  });
  const current = () => root.querySelector(".pxd-crumb--current");
  const field = () => root.querySelector(".pxd-crumb__field");
  const key = (k, extra = {}) => stub.dispatch(field(), "keydown", { key: k, ...extra });
  return { stub, restore, chrome, crumbs, current, field, key };
}

test("must-fix 6: a rename whose write Roam rejects resolves false and the block keeps its name", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "b1",
    string: "{{[[diagram]]:Old}}",
    props: { plexus: { v: 2 } },
    children: [{ uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } }],
  });
  const session = acquireSession("b1", { host, settings: null, linkDelay: 0 });
  const warn = console.error;
  console.error = () => {};
  try {
    fake.failNext = 4; // the session retries a failed write three times
    assert.equal(await session.renameCurrentBoard("New"), false, "the trail must not take the name");
    assert.equal(fake.block("b1").string, "{{[[diagram]]:Old}}");
    assert.equal(await session.renameCurrentBoard("New"), true, "the next try writes");
    assert.equal(fake.block("b1").string, "{{[[diagram]]:New}}");
  } finally { console.error = warn; }
});

test("must-fix 6: a rename that throws at once puts the old name back on the crumb", () => {
  const t = chromeSetup(() => { throw new Error("host gone"); });
  try {
    t.stub.dispatch(t.current(), "dblclick", {});
    t.field().value = "New";
    t.key("Enter");
    assert.equal(t.field(), null);
    assert.equal(t.current().textContent, "Current");
    assert.equal(t.crumbs[1].title, "Current");
  } finally { t.restore(); }
});

test("should-fix 8: a composing Enter or Escape in the crumb field neither commits nor cancels", () => {
  const renames = [];
  const t = chromeSetup((title) => { renames.push(title); return Promise.resolve(true); });
  try {
    t.stub.dispatch(t.current(), "dblclick", {});
    t.field().value = "名前";
    const ev = t.key("Enter", { isComposing: true });
    assert.equal(ev.propagationStopped, true, "Roam still sees none of it");
    t.key("Escape", { keyCode: 229 });
    assert.ok(t.field(), "still renaming");
    assert.deepEqual(renames, []);
    t.key("Enter");
    assert.deepEqual(renames, ["名前"]);
  } finally { t.restore(); }
});

test("should-fix 8: a composing Enter in the finder's search opens nothing", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const entries = [{
      uid: "b1", string: "{{[[diagram]]:One}}", title: "One", kind: "plexus", restored: false, follow: false, pageUid: "p1", pageTitle: "Home",
      day: null, parentUid: "", order: 0, ancestors: [], orderPath: [0], parent: null, root: null, created: 0, edited: 0,
      mini: null, miniState: "none", stamp: null, cards: null, boards: 0,
    }];
    const opened = [];
    const finder = createBoardFinder({
      doc: stub.document, win: stub.window,
      index: { version: () => 1, entries: () => entries, get: (uid) => entries.find((e) => e.uid === uid) || null },
      onOpen: (uid) => opened.push(uid),
    });
    const anchor = stub.document.createElement("div");
    stub.document.body.append(anchor);
    finder.show({ node: anchor });
    const input = finder.root().querySelector(".pxd-finder__search");
    input.focus();
    input.value = "one";
    stub.dispatch(input, "input");
    stub.dispatch(input, "keydown", { key: "Enter", isComposing: true });
    stub.dispatch(input, "keydown", { key: "Escape", keyCode: 229 });
    assert.deepEqual(opened, []);
    assert.equal(finder.isOpen(), true, "a composing Escape does not close it");
    stub.dispatch(input, "keydown", { key: "Enter" });
    assert.deepEqual(opened, ["b1"]);
    finder.destroy();
  } finally { restore(); }
});

function noteHost() {
  return {
    renderBlock(el, uid) {
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.value = "";
      ta.selectionStart = 0;
      ta.selectionEnd = 0;
      ta.setSelectionRange = (a, b) => { ta.selectionStart = a; ta.selectionEnd = b; };
      el.append(ta);
    },
  };
}

test("N5 note: Escape in the crumb field cancels the rename and leaves an open card edit alone", async () => {
  const f = mount({
    cards: [{ uid: "cardN5001", string: "Note", plexus: { ":kids": true } }],
    host: noteHost(),
    view: { crumbs: [{ uid: "rootN5001", title: "Root" }, { uid: "board0001", title: "Test" }] },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardN5001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const crumb = f.view.root.querySelector(".pxd-crumb--current");
    assert.ok(crumb, "the board's own crumb");
    f.stub.dispatch(crumb, "dblclick", {});
    const field = f.view.root.querySelector(".pxd-crumb__field");
    assert.ok(field, "renaming the board");
    field.focus();
    f.stub.dispatch(field, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(f.view.root.querySelector(".pxd-crumb__field"), null, "the rename is cancelled");
    assert.equal(card.classList.contains("pxd-item--editing"), true, "the card edit is still open");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("should-fix 8: an Undo of a crumb rename (the board's title changes under it) tells the feature, once", async () => {
  const calls = [];
  const f = mount({
    cards: [{ uid: "cardN5002", string: "Note" }],
    view: { crumbs: [{ uid: "rootN5001", title: "Root" }, { uid: "board0001", title: "Test" }], onRenamedBoard: (uid, title) => calls.push([uid, title]) },
  });
  try {
    await show(f);
    assert.equal(f.session.board.title, "Test");
    f.session.listeners.change?.({ dirty: [] });
    assert.deepEqual(calls, [], "no change, no call");
    f.session.board.title = "Old name";
    f.session.listeners.change?.({ dirty: [] });
    assert.deepEqual(calls, [["board0001", "Old name"]]);
    assert.equal(f.view.root.querySelector(".pxd-crumb--current").textContent, "Old name");
    f.session.listeners.change?.({ dirty: [] });
    assert.equal(calls.length, 1);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4 note 2: an Undo that leaves the board untitled tells the feature \"\" (the crumb shows its contextual placeholder)", async () => {
  const calls = [];
  const f = mount({
    cards: [{ uid: "cardN5003", string: "Note" }],
    view: { crumbs: [{ uid: "rootN5001", title: "Root" }, { uid: "board0001", title: "Test" }], onRenamedBoard: (uid, title) => calls.push([uid, title]) },
  });
  try {
    await show(f);
    f.session.board.title = "";
    f.session.listeners.change?.({ dirty: [] });
    assert.deepEqual(calls, [["board0001", ""]], "the Atlas entry keeps its empty title");
    const cur = f.view.root.querySelector(".pxd-crumb--current");
    assert.equal(cur.textContent, "Note");
    assert.equal(cur.classList.contains("pxd-crumb--placeholder"), true);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

