// MFA-1 (margin review must-fix 1): a key typed in a margin note, in the kit's label editor or during pick mode inside
// a reader goes to its own handler first. The board's window capture handler must not turn that Escape into "close the
// reader". These tests mount a real board, open the EPUB reader through its Read pill and press keys through the
// window, so the board's own handler runs first, as in Roam. Made-up text only (a book on tea).
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { writeEpubHighlight } from "../src/model/epub.js";
import { mountBoardView } from "../src/view/board-view.js";
import { markFloat } from "../src/view/float-surface.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createPick } from "../src/vendor/margin/kit/pick.js";
import { openLabelEditor } from "../src/vendor/margin/kit/label-editor.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, fakeLayout, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { teaBook } from "./fixtures/tea-epub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const BOOK = "{{[[epub]]: https://x.org/tea.epub}}";
const BLOCK_H = 40;

function layoutRules(rootW) {
  return (el) => {
    const cls = el.classList;
    if (cls.contains("pxd-root")) return rect(0, 0, rootW, 800);
    const pane = el.closest?.(".pxd-epub");
    if (!pane) return null;
    const w = Math.min(parseInt(pane.style.width, 10) || 400, rootW - 48);
    const left = rootW - w;
    if (el === pane) return rect(left, 0, w, 800);
    const stage = pane.querySelector(".pxd-epub__stage");
    const top0 = 90 - (stage?.scrollTop || 0);
    if (cls.contains("pxd-epub__stage")) return rect(left, 80, w, 700);
    const cols = (f) => (f?.classList?.contains("pxd-mgn-host--cols") ? 236 : 0);
    if (cls.contains("pxd-epub__flow")) return rect(left + 20, top0, w - 40 - cols(el), 1000);
    const block = el.closest?.("[data-start]");
    if (!block) return null;
    const flow = block.parentElement;
    const i = flow.children ? [...flow.children].filter((c) => c.hasAttribute?.("data-start")).indexOf(block) : 0;
    const top = top0 + i * BLOCK_H;
    if (el === block) return rect(left + 20, top, w - 40 - cols(flow), BLOCK_H - 8);
    if (el.tagName === "MARK") return rect(left + 30, top + 2, 140, 18);
    return null;
  };
}

// The board's host plus an in-memory block store the EPUB pane reads and writes.
function boardHost() {
  const blocks = new Map();
  const kids = new Map();
  let n = 0;
  return {
    graph: "Svy",
    blocks,
    kidsOf: (uid) => kids.get(uid) || [],
    async group(fn) { return fn(); },
    async createBlock({ parentUid, string = "", props }) {
      const uid = `blk${String(n += 1).padStart(6, "0")}`;
      blocks.set(uid, { uid, string, props: props ? JSON.parse(JSON.stringify(props)) : {}, parentUid });
      if (!kids.has(parentUid)) kids.set(parentUid, []);
      kids.get(parentUid).push(uid);
      return uid;
    },
    outlineKids(ids) {
      const out = new Map();
      for (const id of ids) out.set(id, (kids.get(id) || []).map((uid, order) => ({ uid, string: blocks.get(uid).string, open: true, order })));
      return out;
    },
    blockProps(uid) { const b = blocks.get(uid); return b ? { props: b.props, string: b.string, pageTitle: "" } : null; },
    blockString(uid) { return blocks.get(uid)?.string ?? null; },
    renderString(el, string) { el.textContent = string; },
    renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [], pageUid: () => null,
    invalidateUndo() {},
  };
}

function pulled() {
  const item = (uid, string, plexus, order) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": { ":plexus": plexus }, ":block/children": [] });
  return {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Tea}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [item("bookTEA01", BOOK, { ":x": 0, ":y": 0, ":w": 240, ":h": 120 }, 0)],
  };
}

async function mount(t) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, layoutRules(1400));
  const restoreDom = stub.install();
  recordingResizeObserver(stub);
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  const realFetch = globalThis.fetch;
  const bytes = teaBook();
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  resetSharedBgBudget();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard(pulled());
  const mutations = [];
  const rec = (name) => (...args) => { mutations.push([name, ...args]); return Promise.resolve(`${name}-uid`); };
  const margin = createFakeMargin();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    ensureMargin: () => margin,
  };
  for (const name of ["commitMove", "commitRects", "createCard", "createText", "createSection", "deleteItems", "deleteEdges", "setColor",
    "setCollapsed", "setString", "growToFit", "addEdge", "updateEdge", "undo", "redo", "setCollapsedMany", "setPinned", "duplicateItems"]) session[name] = rec(name);
  const host = boardHost();
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.2.0", autofocus: false });
  t.after(() => {
    view.dispose();
    globalThis.fetch = realFetch;
    globalThis.performance.now = realNow;
    resetSharedBgBudget();
    restoreDom();
  });
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await tick(1);
      stub.flushFrames();
      stub.flushIdle();
    }
  };
  // The book loads through a few awaits (fetch, unzip, chapter, margin read): settle until `ready` holds.
  const until = async (ready, what) => {
    for (let i = 0; i < 40 && !ready(); i += 1) await settle();
    assert.ok(ready(), what);
  };
  await settle();
  return { stub, view, root: view.root, host, margin, mutations, settle, until };
}

// Opens the book through the card's Read pill; with `notes`, writes two highlights in chapter 1 first, a note under the
// first linked "about" to the second, and opens again so the pane reads them.
async function openBook(f, { notes = false } = {}) {
  const pill = f.root.querySelector(".pxd-epub-pill");
  assert.ok(pill, "the book card has a Read pill");
  f.stub.dispatch(pill, "click");
  const pane = () => f.root.querySelector(".pxd-epub");
  await f.until(() => Boolean(pane()?.querySelector(".pxd-epub__flow [data-start]")), "the EPUB reader is open on chapter 1");
  if (!notes) return { pane };
  const flow = pane().querySelector(".pxd-epub__flow");
  const at = (words) => {
    for (const b of flow.querySelectorAll("[data-start]")) {
      const i = String(b.textContent).indexOf(words);
      if (i >= 0) return { quote: words, offset: Number(b.getAttribute("data-start")) + i, length: words.length };
    }
    throw new Error(`no ${words}`);
  };
  const h1 = await writeEpubHighlight(f.host, { epubUid: "bookTEA01", chapterIndex: 0, ...at("second pot") });
  const h2 = await writeEpubHighlight(f.host, { epubUid: "bookTEA01", chapterIndex: 0, ...at("too hot") });
  f.margin.store.push({ uid: "n1", string: "Two steeps", parent: h1, children: [{ uid: "a1", string: `about:: ((${h2}))`, order: 0, children: [] }] });
  f.stub.dispatch(f.root.querySelector(".pxd-epub-pill"), "click");
  const noteBox = () => pane()?.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === "n1") || null;
  await f.until(() => Boolean(noteBox()?.querySelector("button.mgn-chip__label")), "the note and its link chip are in the margin");
  const box = noteBox();
  return { pane, box, h1, h2 };
}

const press = (f, target, key = "Escape") => {
  target.focus?.();
  return f.stub.dispatch(target, "keydown", { key });
};

test("EPUB: Escape in a margin note reaches Roam's editor and the reader stays open", async (t) => {
  const f = await mount(t);
  const { pane, box } = await openBook(f, { notes: true });
  // Roam's block editor inside the note body; its own listener is what ends the edit.
  const ta = f.stub.document.createElement("textarea");
  ta.className = "rm-block-input";
  box.querySelector(".mgn-note__body").append(ta);
  let roamSaw = null;
  ta.addEventListener("keydown", (e) => { roamSaw = { key: e.key, prevented: e.defaultPrevented }; });
  press(f, ta);
  assert.deepEqual(roamSaw, { key: "Escape", prevented: false }, "Roam's editor gets the Escape, not cancelled");
  assert.ok(pane()?.isConnected, "the reader stays open");
  // Escape on a kit button in the note (the pick dot) does not close the reader either.
  press(f, box.querySelector(".mgn-dot") || box);
  assert.ok(pane()?.isConnected);
  // With nothing of the margin focused, Escape closes the reader as before.
  press(f, pane().querySelector(".pxd-epub__stage"));
  assert.equal(pane(), null, "a second Escape outside the margin closes the reader");
  assert.deepEqual(f.mutations, []);
});

test("EPUB: typing in a margin note's Roam editor drops the board's grouped undo; the pane's own field does not (LIVE-T)", async (t) => {
  const f = await mount(t);
  const { pane, box } = await openBook(f, { notes: true });
  let dropped = 0;
  f.host.invalidateUndo = () => { dropped += 1; };
  const ta = f.stub.document.createElement("textarea");
  ta.id = "block-input-mgnW1-body-n1";
  ta.className = "rm-block-input";
  box.querySelector(".mgn-note__body").append(ta);
  f.stub.dispatch(ta, "input");
  assert.equal(dropped, 1, "a typed note sits on Roam's undo stack: the grouped log no longer maps onto it");
  f.stub.dispatch(pane().querySelector(".pxd-epub__note"), "input");
  assert.equal(dropped, 1, "the pane's one-line note field is not a Roam edit");
});

test("EPUB: Escape in the label editor closes the editor, not the reader", async (t) => {
  const f = await mount(t);
  const { pane, box } = await openBook(f, { notes: true });
  const label = box.querySelector("button.mgn-chip__label");
  assert.ok(label, "the about link has a label chip");
  f.stub.dispatch(label, "click");
  const input = pane().querySelector(".mgn-editor__input");
  assert.ok(input, "the label editor is open");
  press(f, input);
  assert.equal(pane()?.querySelector(".mgn-editor"), null, "Escape closed the label editor");
  assert.ok(pane()?.isConnected, "the reader stays open");
  assert.deepEqual(f.margin.calls.relabel, [], "nothing relabelled");
});

test("EPUB: Escape in pick mode leaves pick mode, not the reader, wherever focus is in the pane", async (t) => {
  const f = await mount(t);
  const { pane, box } = await openBook(f, { notes: true });
  const pickOn = () => Boolean(pane()?.querySelector(".mgn-pick-dock--on"));
  // Focus on the pick bar's Done button (pick mode puts it there).
  f.stub.dispatch(box.querySelector(".mgn-dot"), "click");
  assert.ok(pickOn(), "pick mode is on");
  press(f, pane().querySelector(".mgn-pick-bar__done"));
  assert.equal(pickOn(), false, "Escape left pick mode");
  assert.ok(pane()?.isConnected, "the reader stays open");
  // Focus on the chapter text (a click on the page that was not a highlight).
  f.stub.dispatch(box.querySelector(".mgn-dot"), "click");
  assert.ok(pickOn());
  press(f, pane().querySelector(".pxd-epub__stage"));
  assert.equal(pickOn(), false);
  assert.ok(pane()?.isConnected, "the reader stays open");
  assert.deepEqual(f.margin.calls.link, [], "nothing linked");
  // The next Escape is the reader's again.
  press(f, pane().querySelector(".pxd-epub__stage"));
  assert.equal(pane(), null);
});

test("EPUB: Escape in the highlight bar's note field still hides the bar first, then closes the reader", async (t) => {
  const f = await mount(t);
  const { pane } = await openBook(f);
  const field = pane().querySelector(".pxd-epub__note");
  const bar = field.closest(".pxd-epub__bar") || field.parentElement;
  bar.hidden = false;
  press(f, field);
  assert.equal(bar.hidden, true, "the bar hid");
  assert.ok(pane()?.isConnected);
  press(f, pane().querySelector(".pxd-epub__stage"));
  assert.equal(pane(), null);
});

// The web reader is a modal float surface and the PDF reader a .pxd-read pane: the board's handler stands down for
// both before its Escape ladder. These guard that with the kit's real editor and pick bar, mounted in a stand-in pane.
for (const kind of ["web", "pdf"]) {
  test(`${kind}: the board's handler leaves a margin note, the label editor and pick mode to their own handlers`, async (t) => {
    const f = await mount(t);
    const pane = f.stub.document.createElement("div");
    pane.className = kind === "web" ? "pxd-web-pane" : "pxd-read";
    if (kind === "web") markFloat(pane, { modal: true });
    f.root.append(pane);
    let paneEscapes = 0;
    pane.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.target.closest(".mgn-root")) paneEscapes += 1;
    });
    // Note: Roam's editor in a note body.
    const note = f.stub.document.createElement("div");
    note.className = "mgn-root mgn-note";
    const ta = f.stub.document.createElement("textarea");
    ta.className = "rm-block-input";
    note.append(ta);
    pane.append(note);
    let roamSaw = 0;
    ta.addEventListener("keydown", (e) => { if (!e.defaultPrevented) roamSaw += 1; });
    const ev = press(f, ta);
    assert.equal(roamSaw, 1, "Roam's editor gets the Escape");
    assert.equal(ev.defaultPrevented, false);
    // Label editor.
    const chip = f.stub.document.createElement("button");
    pane.append(chip);
    let cancelled = 0;
    const editor = openLabelEditor({ root: pane, anchor: chip, value: "about", onCommit() {}, onCancel: () => { cancelled += 1; } });
    assert.equal(editor.ok, true);
    press(f, pane.querySelector(".mgn-editor__input"));
    assert.equal(cancelled, 1, "Escape closed the editor");
    assert.equal(pane.querySelector(".mgn-editor"), null);
    // Pick mode.
    let pickCancelled = 0;
    const pick = createPick({ root: pane, onCancel: () => { pickCancelled += 1; } });
    pick.start("n1");
    press(f, pane.querySelector(".mgn-pick-bar__done"));
    assert.equal(pickCancelled, 1, "Escape left pick mode");
    assert.equal(pick.active, false);
    pick.destroy();
    assert.equal(paneEscapes, 0, "no Escape reached the pane's own close");
    assert.ok(pane.isConnected);
    assert.deepEqual(f.mutations, []);
  });
}

// LIVE-M: Escape out of a note in the narrow PDF reader leaves focus on the strip marker. Live, four Cmd+Z presses there
// changed nothing; from the body each press undid one step. A reader button has no undo of its own, so the board's undo
// runs; a text field in the reader keeps Cmd+Z for itself.
test("pdf: Cmd+Z on a reader button reaches the board's undo; in a reader text field it does not (LIVE-M)", async (t) => {
  const f = await mount(t);
  const pane = f.stub.document.createElement("div");
  pane.className = "pxd-read";
  f.root.append(pane);
  const col = f.stub.document.createElement("div");
  col.className = "mgn-root";
  const marker = f.stub.document.createElement("button");
  marker.className = "mgn-marker";
  col.append(marker);
  const field = f.stub.document.createElement("input");
  pane.append(col, field);
  const undos = () => f.mutations.filter(([name]) => name === "undo").length;
  const before = undos();
  marker.focus();
  f.stub.dispatch(marker, "keydown", { key: "z", code: "KeyZ", metaKey: true });
  await f.settle();
  assert.equal(undos(), before + 1, "Cmd+Z with focus on the marker runs one undo");
  field.focus();
  f.stub.dispatch(field, "keydown", { key: "z", code: "KeyZ", metaKey: true });
  await f.settle();
  assert.equal(undos(), before + 1, "Cmd+Z in the reader's own text field is the field's");
});
