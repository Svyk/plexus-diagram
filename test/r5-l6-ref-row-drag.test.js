import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetSessions } from "../src/session.js";
import { CARD_MIME } from "../src/model/drop.js";
import { linkedRefCard } from "../src/model/refs.js";
import { mount, realClick, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

function makeRefBoard() {
  const renderBlock = (el, uid) => {
    const doc = el.ownerDocument || globalThis.document;
    const block = doc.createElement("div");
    block.className = "rm-block";
    const main = doc.createElement("div");
    main.className = "rm-block-main";
    const input = doc.createElement("div");
    input.className = "rm-block__input rm-block-text";
    const words = doc.createElement("span");
    words.textContent = "Ref two plain words then ";
    const link = doc.createElement("span");
    link.className = "rm-page-ref rm-page-ref--link";
    link.setAttribute("data-link-uid", "pxR11pg2");
    link.textContent = "Page";
    input.append(words, link);
    main.append(input);
    block.append(main);
    el.append(block);
  };
  const cards = [
    { uid: "pxR11t01", string: "Plain text card", plexus: { ":x": 420, ":y": 40, ":w": 240, ":h": 90 } },
    { uid: "pxR11pgc", string: "[[Page Two]]", plexus: { ":x": 40, ":y": 40, ":w": 320, ":h": 240 } },
  ];
  return mount({
    cards,
    host: {
      pageUid: () => "pxR11pg2",
      pageOutline: () => ({ uid: "pxR11pg2", exists: true, blocks: [{ uid: "pxR11p1", string: "Child one", open: true, children: [] }] }),
      linkedRefs: (item) => (item?.uid === "pxR11pgc" ? [{ uid: "pxR11rf2", string: "Ref two plain words then [[Page Two]]" }] : []),
      renderBlock,
      api: { ui: { mainWindow: { openPage: () => {} } } },
    },
  });
}

test("L6-D2a: a press on a linked-ref row's letters makes the row not draggable (text drag-selects); elsewhere it drags out", async () => {
  const f = makeRefBoard();
  try {
    await show(f);
    const pageCard = f.view.root.querySelector("[data-uid=pxR11pgc]");
    f.stub.dispatch(pageCard.querySelector(".pxd-refs__toggle"), "click");
    f.stub.flushFrames();
    const row = pageCard.querySelector(".pxd-refs__row");
    const words = row?.querySelector(".rm-block-text")?.children?.[0];
    assert.ok(row && words, "linked ref row rendered");
    f.view.controller.select(["pxR11t01"]);
    f.stub.flushFrames();

    // Press on the letters and drag: native text selection, so the row must not be a drag source.
    f.stub.dispatch(words, "pointerdown", { button: 0, clientX: 80, clientY: 180, pointerId: 1 });
    f.stub.dispatch(words, "mousedown", { button: 0, clientX: 80, clientY: 180 });
    assert.equal(row.getAttribute("draggable"), "false", "letters: not draggable");
    const data = {};
    const dt = { effectAllowed: "", setData: (k, v) => { data[k] = v; }, getData: (k) => data[k] || "" };
    const textDrag = f.stub.dispatch(words, "dragstart", { dataTransfer: dt });
    assert.equal(textDrag.defaultPrevented, true, "a drag begun on the letters drops nothing on the board");
    assert.equal(dt.getData(CARD_MIME), "");
    f.stub.dispatch(words, "pointermove", { button: 0, clientX: 140, clientY: 180, pointerId: 1 });
    f.stub.dispatch(words, "pointerup", { button: 0, clientX: 140, clientY: 180, pointerId: 1 });
    f.stub.dispatch(words, "click", { button: 0, clientX: 140, clientY: 180 });
    f.stub.flushFrames();
    assert.deepEqual(f.view.controller.getSelection().items, ["pxR11t01"], "drag-select does not select the page card");

    // Press off the letters (row padding): the row drags out as a ref card.
    f.stub.dispatch(row, "pointerdown", { button: 0, clientX: 300, clientY: 176, pointerId: 2 });
    assert.equal(row.getAttribute("draggable"), "true", "padding: draggable");
    const out = f.stub.dispatch(row, "dragstart", { dataTransfer: dt });
    assert.equal(out.defaultPrevented, false);
    assert.equal(dt.getData(CARD_MIME), linkedRefCard("pxR11rf2"));

    // A plain click on the letters still selects the page card.
    realClick(f.stub, words, { x: 80, y: 180 });
    f.stub.flushFrames();
    assert.deepEqual(f.view.controller.getSelection().items, ["pxR11pgc"]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L6-D2b: linked-ref row letters are selectable text on the board (light and dark share the rule)", () => {
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = /\.pxd-root \.pxd-world \.pxd-refs__row \.rm-block__input \{[^}]*user-select: text;[^}]*-webkit-user-select: text;/;
  assert.match(css, rule);
  // The canvas itself stays unselectable.
  assert.match(css, /\.pxd-world \{\s*user-select: none;/);
  // No theme override turns it back off.
  assert.doesNotMatch(css, /bp3-dark[^{]*pxd-refs__row[^{]*\{[^}]*user-select: none/);
});
