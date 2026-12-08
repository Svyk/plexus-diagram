import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetSessions } from "../src/session.js";
import { CARD_MIME } from "../src/model/drop.js";
import { linkedRefCard } from "../src/model/refs.js";
import { mount, realClick, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

function makeRefBoard({ multiselectApi = {} } = {}) {
  const opened = [];
  const roamBlockClicks = [];
  const renderBlock = (el, uid) => {
    const doc = el.ownerDocument || globalThis.document;
    const block = doc.createElement("div");
    block.className = "rm-block";
    block.dataset.uid = uid;
    block.setAttribute("data-uid", uid);
    const main = doc.createElement("div");
    main.className = "rm-block-main";
    const text = doc.createElement("span");
    text.className = "rm-block-text";
    text.textContent = "Mention text ";
    const pageLink = doc.createElement("span");
    pageLink.className = "rm-page-ref rm-page-ref--link";
    pageLink.setAttribute("data-link-uid", "targetPg1");
    pageLink.textContent = "Target Page";
    const extLink = doc.createElement("a");
    extLink.setAttribute("href", "https://example.com");
    extLink.textContent = "External";
    main.append(text, pageLink, extLink);
    block.append(main);
    // Simulate Roam's renderBlock React root listener that creates a blue block selection on mousedown/click
    el.addEventListener("mousedown", () => {
      roamBlockClicks.push(["mousedown", uid]);
      block.classList.add("block-highlight-blue");
    });
    el.addEventListener("click", () => {
      roamBlockClicks.push(["click", uid]);
    });
    el.append(block);
  };

  const cards = [
    { uid: "pxR9t01", string: "Plain text card", plexus: { ":x": 420, ":y": 40, ":w": 240, ":h": 90 } },
    { uid: "pxR9pgc", string: "[[Page Two]]", plexus: { ":x": 40, ":y": 40, ":w": 320, ":h": 240 } },
  ];

  const f = mount({
    cards,
    host: {
      pageUid: () => "pxR9pg2",
      pageOutline: () => ({ uid: "pxR9pg2", exists: true, blocks: [{ uid: "pxR9p1", string: "Child one", open: true, children: [] }] }),
      linkedRefs: (item) => (item?.uid === "pxR9pgc" ? [{ uid: "pxR9rf2", string: "Mention of [[Page Two]]" }] : []),
      renderBlock,
      api: {
        ui: {
          mainWindow: {
            openPage: (arg) => opened.push(["page", arg?.page?.uid]),
            openBlock: (arg) => opened.push(["block", arg?.block?.uid]),
          },
          rightSidebar: {
            addWindow: (arg) => opened.push(["sidebar", arg?.window?.["block-uid"]]),
          },
          ...multiselectApi,
        },
      },
    },
  });
  return { f, opened, roamBlockClicks };
}

test("L5-A1: clicking a linked-ref row selects the page card, moves toolbar, and stops Roam from making a blue block selection", async () => {
  const { f, roamBlockClicks } = makeRefBoard();
  try {
    await show(f);
    const pageCard = f.view.root.querySelector("[data-uid=pxR9pgc]");
    const plainCard = f.view.root.querySelector("[data-uid=pxR9t01]");
    assert.ok(pageCard && plainCard, "both cards mounted");

    // Open linked references on the page card
    const toggle = pageCard.querySelector(".pxd-refs__toggle");
    assert.ok(toggle, "linked refs toggle exists");
    f.stub.dispatch(toggle, "click");
    f.stub.flushFrames();
    const row = pageCard.querySelector(".pxd-refs__row");
    const rowText = row?.querySelector(".rm-block-text");
    assert.ok(row && rowText, "linked ref row rendered");

    // Select the other card first
    f.view.controller.select(["pxR9t01"]);
    f.stub.flushFrames();
    assert.equal(plainCard.classList.contains("pxd-item--selected"), true, "plain card starts selected");
    assert.equal(pageCard.classList.contains("pxd-item--selected"), false, "page card not yet selected");

    // Click the linked-ref row text
    realClick(f.stub, rowText, { x: 80, y: 180 });
    f.stub.flushFrames();

    assert.deepEqual(f.view.controller.getSelection().items, ["pxR9pgc"], "page card is now selected");
    assert.equal(pageCard.classList.contains("pxd-item--selected"), true, "page card gets pxd-item--selected");
    assert.equal(plainCard.classList.contains("pxd-item--selected"), false, "previous card loses selection");
    assert.deepEqual(roamBlockClicks, [], "Roam renderBlock never saw mousedown/click to create a blue block selection");
    assert.equal(row.querySelector(".block-highlight-blue"), null, "no blue block selection on the row");
    const ctx = f.view.root.querySelector(".pxd-ctx");
    assert.equal(ctx.style.display, "", "context toolbar is shown for the newly selected page card");

    // Shift-click on the ref row toggles multi-selection like a body click
    f.view.controller.select(["pxR9t01"]);
    f.stub.flushFrames();
    const base = { clientX: 80, clientY: 180, pointerId: 2, button: 0, shiftKey: true };
    f.stub.dispatch(rowText, "pointerdown", base);
    f.stub.dispatch(rowText, "mousedown", base);
    f.stub.dispatch(rowText, "pointerup", base);
    f.stub.dispatch(rowText, "mouseup", base);
    f.stub.dispatch(rowText, "click", base);
    f.stub.flushFrames();
    assert.deepEqual(new Set(f.view.controller.getSelection().items), new Set(["pxR9t01", "pxR9pgc"]), "Shift-click adds page card to selection");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L5-A2: drag-selecting text or dragging a ref row out does NOT select the page card, and link clicks still navigate", async () => {
  const { f, opened } = makeRefBoard();
  try {
    await show(f);
    const pageCard = f.view.root.querySelector("[data-uid=pxR9pgc]");
    f.stub.dispatch(pageCard.querySelector(".pxd-refs__toggle"), "click");
    f.stub.flushFrames();
    const row = pageCard.querySelector(".pxd-refs__row");
    const rowText = row.querySelector(".rm-block-text");
    const pageLink = row.querySelector("[data-link-uid=targetPg1]");

    // Select plain card first
    f.view.controller.select(["pxR9t01"]);
    f.stub.flushFrames();

    // 1. Drag-select of text (>= 4px move) does NOT change selection
    f.stub.dispatch(rowText, "pointerdown", { button: 0, clientX: 80, clientY: 180, pointerId: 3 });
    f.stub.dispatch(rowText, "pointermove", { button: 0, clientX: 140, clientY: 180, pointerId: 3 });
    f.stub.dispatch(rowText, "pointerup", { button: 0, clientX: 140, clientY: 180, pointerId: 3 });
    f.stub.dispatch(rowText, "click", { button: 0, clientX: 140, clientY: 180 });
    f.stub.flushFrames();
    assert.deepEqual(f.view.controller.getSelection().items, ["pxR9t01"], "drag-select leaves previous selection unchanged");

    // 2. Non-collapsed window selection inside the row does NOT change selection even on small click delta
    const prevGetSelection = f.stub.window.getSelection;
    f.stub.window.getSelection = () => ({ isCollapsed: false, anchorNode: rowText, toString: () => "Mention" });
    try {
      realClick(f.stub, rowText, { x: 80, y: 180 });
      f.stub.flushFrames();
      assert.deepEqual(f.view.controller.getSelection().items, ["pxR9t01"], "active text selection inside row skips card selection");
    } finally {
      f.stub.window.getSelection = prevGetSelection;
    }

    // 3. Clicking a [[page]] ref inside the linked-ref row still navigates and does NOT select the page card
    realClick(f.stub, pageLink, { x: 100, y: 180 });
    f.stub.flushFrames();
    assert.deepEqual(opened, [["page", "targetPg1"]], "link inside ref row navigated");
    assert.deepEqual(f.view.controller.getSelection().items, ["pxR9t01"], "link click did not hijack selection");

    // 4. HTML5 drag-out still sets CARD_MIME and does not preventDefault pointerdown.
    // L6-D2: a drag-out starts off the row's letters (a press on the letters selects text instead).
    const down = f.stub.dispatch(row, "pointerdown", { button: 0, clientX: 80, clientY: 180, pointerId: 4 });
    assert.equal(down.defaultPrevented, false, "pointerdown on ref row keeps HTML5 drag alive");
    const data = {};
    const dt = { effectAllowed: "", setData: (k, v) => { data[k] = v; }, getData: (k) => data[k] || "" };
    const drag = f.stub.dispatch(row, "dragstart", { dataTransfer: dt });
    assert.equal(drag.defaultPrevented, false);
    assert.equal(dt.getData(CARD_MIME), linkedRefCard("pxR9rf2"));
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L5-A3: clears Roam block multiselect only when the selection is inside the board, never outside", async () => {
  let cleared = 0;
  let selectedBlocks = [];
  const { f } = makeRefBoard({
    multiselectApi: {
      multiselect: {
        getSelectedBlocks: () => selectedBlocks,
        clear: () => { cleared += 1; selectedBlocks = []; },
      },
    },
  });
  try {
    await show(f);
    const pageCard = f.view.root.querySelector("[data-uid=pxR9pgc]");
    f.stub.dispatch(pageCard.querySelector(".pxd-refs__toggle"), "click");
    f.stub.flushFrames();
    const row = pageCard.querySelector(".pxd-refs__row");
    const rowText = row.querySelector(".rm-block-text");

    // Case 1: a Roam multiselect block OUTSIDE the board must NOT be cleared
    selectedBlocks = [{ "block-uid": "outsideBlk1" }];
    realClick(f.stub, rowText, { x: 80, y: 180 });
    f.stub.flushFrames();
    assert.equal(cleared, 0, "selection outside the board is untouched");

    // Case 2: a Roam multiselect block INSIDE the board (or .block-highlight-blue inside root) IS cleared
    selectedBlocks = [{ "block-uid": "pxR9rf2" }];
    row.querySelector(".rm-block").classList.add("block-highlight-blue");
    realClick(f.stub, rowText, { x: 80, y: 180 });
    f.stub.flushFrames();
    assert.equal(cleared, 1, "Roam multiselect inside the board is cleared");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
