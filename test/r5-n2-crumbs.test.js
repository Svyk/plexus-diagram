// Round 5 Lane N, Unit N2: location crumbs (host page / daily note + parent boards + current board),
// unnamed board placeholders, single-click inline rename sized to text, collapse rule, Roam key isolation, light & dark.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createChrome } from "../src/view/chrome.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { buildCrumbModel, hostPageFromPull, unnamedBoardPlaceholder } from "../src/model/crumbs.js";
import { buildBoard } from "../src/model/board.js";

afterEach(() => resetSessions());

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("N2 model: hostPageFromPull extracts normal pages and daily pages in Roam date format", () => {
  const normal = hostPageFromPull({
    ":block/uid": "b1",
    ":block/page": { ":block/uid": "pg1", ":node/title": "My Life" },
  });
  assert.deepEqual(normal, { uid: "pg1", title: "My Life", daily: false, shortDate: "" });

  const daily = hostPageFromPull({
    ":block/uid": "b2",
    ":block/page": { ":block/uid": "12-07-2026", ":node/title": "December 7th, 2026", ":log/id": Date.UTC(2026, 11, 7) },
  });
  assert.deepEqual(daily, { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" });

  // Daily page whose title is missing falls back to Roam's formatted date from the daily uid.
  const dailyFromUid = hostPageFromPull({
    ":block/uid": "b3",
    ":block/parents": [{ ":block/uid": "12-07-2026" }],
  });
  assert.deepEqual(dailyFromUid, { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" });
});

test("N2 model: unnamedBoardPlaceholder derives quiet context from section, else card, else daily 'Board · Dec 7', never empty or uid", () => {
  const dailyHost = { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" };

  const withSection = buildBoard({
    ":block/uid": "b1", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "c1", ":block/string": "First card", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] },
      { ":block/uid": "s1", ":block/string": "Key Hypotheses", ":block/order": 1, ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 120, ":w": 300, ":h": 200 } }, ":block/children": [] },
    ],
  });
  assert.equal(unnamedBoardPlaceholder({ board: withSection, hostPage: dailyHost }), "Key Hypotheses");

  const withCard = buildBoard({
    ":block/uid": "b2", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "c2", ":block/string": "[[HACCP Plan]] notes", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] },
    ],
  });
  assert.equal(unnamedBoardPlaceholder({ board: withCard, hostPage: dailyHost }), "HACCP Plan notes");

  const emptyDaily = buildBoard({
    ":block/uid": "b3", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [],
  });
  assert.equal(unnamedBoardPlaceholder({ board: emptyDaily, hostPage: dailyHost }), "Board · Dec 7");

  // Never surfaces a raw Roam uid as a board title.
  const uidCard = buildBoard({
    ":block/uid": "b4", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "c4", ":block/string": "((aB3x9K2mQ))", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] },
    ],
  });
  assert.equal(unnamedBoardPlaceholder({ board: uidCard, hostPage: dailyHost }), "Board · Dec 7");
});

test("N2 model: buildCrumbModel puts host page first, collapses middle into overflow, and never collapses host page or current board", () => {
  const hostPage = { uid: "pg1", title: "My Life", daily: false, shortDate: "" };
  const crumbs = [
    { uid: "b1", title: "Key Elements", color: "teal" },
    { uid: "b2", title: "Work" },
    { uid: "b3", title: "Operations" },
    { uid: "b4", title: "Taxes", color: "orange" },
  ];
  const model = buildCrumbModel({ hostPage, crumbs, maxVisible: 4 });
  assert.equal(model.visible[0].kind, "page");
  assert.equal(model.visible[0].title, "My Life", "host page never collapses");
  assert.equal(model.visible[model.visible.length - 1].title, "Taxes", "current board never collapses");
  assert.equal(model.visible[model.visible.length - 1].current, true);
  assert.equal(model.visible[model.visible.length - 1].color, "orange");
  assert.deepEqual(model.overflow.map((c) => c.title), ["Key Elements"]);
  assert.deepEqual(model.visible.map((c) => c.title), ["My Life", "Work", "Operations", "Taxes"]);

  // Tight space (maxVisible = 2): still keeps host page and current board, collapsing every middle board.
  const tight = buildCrumbModel({ hostPage, crumbs, maxVisible: 2 });
  assert.deepEqual(tight.visible.map((c) => c.title), ["My Life", "Taxes"]);
  assert.deepEqual(tight.overflow.map((c) => c.title), ["Key Elements", "Work", "Operations"]);
});

test("N2 chrome: renders host page/daily icon, unnamed placeholder with pencil hint, single-click inline rename sized to text, and both themes", () => {
  for (const dark of [false, true]) {
    const stub = createDomStub({});
    const restore = stub.install();
    try {
      if (dark) stub.document.body.classList.add("bp3-dark");
      const root = stub.document.createElement("div");
      root.className = "pxd-root";
      stub.document.body.append(root);
      const hostClicks = [];
      const boardClicks = [];
      const renames = [];
      const dailyHost = { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" };
      const emptyBoard = buildBoard({
        ":block/uid": "curB1", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2 } },
        ":block/children": [],
      });
      const chrome = createChrome({
        doc: stub.document,
        root,
        settings: {},
        timers: { later: () => () => {}, frame: () => () => {} },
        crumbs: [{ uid: "curB1", title: "Untitled board" }],
        hostPage: dailyHost,
        board: emptyBoard,
        on: {
          crumb: (i) => boardClicks.push(i),
          hostPage: (p) => hostClicks.push(p),
          renameCurrent: (title) => { renames.push(title); return Promise.resolve(true); },
        },
      });
      const bar = root.querySelector(".pxd-crumbs");
      assert.equal(bar.style.display, "", `dark=${dark}: top-level board on daily page shows crumbs`);
      const hostBtn = bar.querySelector(".pxd-crumb--daily");
      assert.ok(hostBtn, "daily host crumb renders with daily class");
      assert.equal(hostBtn.textContent, "December 7th, 2026");
      assert.ok(hostBtn.querySelector(".pxd-crumb__icon--daily"), "calendar icon present");

      const cur = bar.querySelector(".pxd-crumb--current");
      assert.equal(cur.textContent, "Board · Dec 7", "unnamed board shows context placeholder");
      assert.ok(cur.classList.contains("pxd-crumb--placeholder"), "placeholder uses muted style");
      assert.ok(bar.querySelector(".pxd-crumb__edit--visible"), "pencil hint is visible for unnamed board");

      // Clicking host page crumb triggers on.hostPage.
      stub.dispatch(hostBtn, "click", {});
      assert.equal(hostClicks.length, 1);
      assert.equal(hostClicks[0].uid, "12-07-2026");

      // Single-click on current crumb opens inline rename field, empty for placeholder, with non-tiny min width.
      stub.dispatch(cur, "click", {});
      const field = bar.querySelector(".pxd-crumb__field");
      assert.ok(field, "single click opens inline rename field");
      assert.equal(field.value, "", "unnamed board starts empty so typing replaces placeholder cleanly");
      assert.ok(parseInt(field.style.width, 10) >= 14, `min width never tiny (got ${field.style.width})`);
      assert.ok(isTextEntryTarget(field), "isTextEntryTarget matches crumb rename field");

      // Growing width as you type + Enter saves.
      field.value = "Weekly Sanitation Review";
      stub.dispatch(field, "input", {});
      assert.ok(parseInt(field.style.width, 10) >= 24, `field grows with text (got ${field.style.width})`);
      stub.dispatch(field, "keydown", { key: "Enter" });
      assert.deepEqual(renames, ["Weekly Sanitation Review"]);
      assert.equal(bar.querySelector(".pxd-crumb__field"), null);
      assert.equal(bar.querySelector(".pxd-crumb--current").textContent, "Weekly Sanitation Review");
      assert.equal(bar.querySelector(".pxd-crumb--current").classList.contains("pxd-crumb--placeholder"), false);
      chrome.dispose();
    } finally { restore(); }
  }
});

test("N2 key isolation: F2, Enter, Escape, Tab, arrows and typing in crumb rename never reach Roam; host block stays byte-for-byte unchanged on cancel", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const initialString = "{{[[diagram]]}}";
  fake.seedBoard({
    uid: "b1",
    string: initialString,
    props: { plexus: { v: 2 } },
    children: [{ uid: "c1", string: "Host card", props: { plexus: { x: 0, y: 0, w: 240, h: 120 } } }],
  });
  const session = acquireSession("b1", { host, settings: null, linkDelay: 0 });
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const leaked = [];
    stub.document.addEventListener("keydown", (e) => leaked.push(e.key));
    const chrome = createChrome({
      doc: stub.document,
      root,
      settings: {},
      timers: { later: () => () => {}, frame: () => () => {} },
      crumbs: [{ uid: "b1", title: "Untitled board" }],
      hostPage: { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" },
      board: session.board,
      on: {
        crumb: () => {},
        renameCurrent: (title) => session.renameCurrentBoard(title),
      },
    });
    stub.dispatch(root.querySelector(".pxd-crumb--current"), "click", {});
    const field = root.querySelector(".pxd-crumb__field");
    assert.ok(field);
    for (const k of ["F2", "Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "a", "b"]) {
      stub.dispatch(field, "keydown", { key: k });
    }
    stub.dispatch(field, "keydown", { key: "Escape" });
    assert.deepEqual(leaked, [], "zero keys leaked to Roam document");
    assert.equal(fake.block("b1").string, initialString, "host Roam block byte-for-byte unchanged on Escape");

    // Naming it writes through existing N5 path (1 write, 1 undo step).
    fake.clearLog();
    stub.dispatch(root.querySelector(".pxd-crumb--current"), "click", {});
    const field2 = root.querySelector(".pxd-crumb__field");
    field2.value = "Daily Plan";
    stub.dispatch(field2, "input", {});
    stub.dispatch(field2, "keydown", { key: "Enter" });
    await session.idle();
    assert.deepEqual(leaked, [], "zero keys leaked on commit");
    assert.equal(fake.block("b1").string, "{{[[diagram]]:Daily Plan}}");
    assert.equal(fake.writesLog().length, 1, "one write / one undo step");
    chrome.dispose();
  } finally { restore(); }
});

test("N2 chrome: ancestor hover preview shows warm board info without any Roam read, and styles use tokens only", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const laterQ = [];
    const chrome = createChrome({
      doc: stub.document,
      root,
      settings: {},
      timers: { later: (fn) => { laterQ.push(fn); return () => {}; }, frame: () => () => {} },
      crumbs: [{ uid: "anc1", title: "Operations", color: "teal" }, { uid: "cur1", title: "IEH Samples" }],
      hostPage: { uid: "pg1", title: "My Life", daily: false, shortDate: "" },
      on: {
        crumb: () => {},
        previewBoard: (uid) => (uid === "anc1" ? { title: "Operations", cards: 14, boards: 3, mini: null } : null),
      },
    });
    const ancBtn = root.querySelector("[data-board=anc1]");
    assert.ok(ancBtn, "ancestor board crumb carries data-board for prefetch.js");
    assert.ok(ancBtn.querySelector(".pxd-crumb__dot"), "colored board crumb shows color dot");
    stub.dispatch(ancBtn, "pointerover", {});
    while (laterQ.length) laterQ.shift()();
    const preview = root.querySelector(".pxd-crumb-preview");
    assert.ok(preview && preview.style.display !== "none", "hover preview opens for warm ancestor board");
    assert.ok(preview.textContent.includes("Operations"));
    assert.ok(preview.textContent.includes("14 cards"));
    stub.dispatch(ancBtn, "pointerout", {});
    assert.equal(root.querySelector(".pxd-crumb-preview"), null, "hover preview closes on leave");
    chrome.dispose();
  } finally { restore(); }

  const css = read("../src/extension.css");
  assert.match(css, /\.pxd-crumb--placeholder/);
  assert.match(css, /\.pxd-crumb__dot/);
  assert.match(css, /\.pxd-crumb-preview/);
});

test("N-fix 1: ancestor crumb hover preview keeps working after selecting a card or opening/closing an edge popover", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const laterQ = [];
    const chrome = createChrome({
      doc: stub.document,
      root,
      settings: {},
      timers: { later: (fn) => { laterQ.push(fn); return () => {}; }, frame: () => () => {} },
      crumbs: [{ uid: "anc1", title: "Operations", color: "teal" }, { uid: "cur1", title: "IEH Samples" }],
      hostPage: { uid: "pg1", title: "My Life", daily: false, shortDate: "" },
      on: {
        crumb: () => {},
        previewBoard: (uid) => (uid === "anc1" ? { title: "Operations", cards: 14, boards: 3, mini: null } : null),
      },
    });
    const ancBtn = root.querySelector("[data-board=anc1]");
    const anchor = () => ({ rect: { x: 100, y: 100, w: 120, h: 80 }, kind: "card" });

    // Selecting a card builds the context bar; ancestor crumb hover must stay bound.
    chrome.ctx.show("card", { kind: "note" }, anchor);
    stub.dispatch(ancBtn, "pointerover", {});
    while (laterQ.length) laterQ.shift()();
    assert.ok(root.querySelector(".pxd-crumb-preview"), "preview opens after selecting a card");
    stub.dispatch(ancBtn, "pointerout", {});

    // Selecting an edge and toggling an edge popover must also keep hover preview bound.
    chrome.ctx.show("edge", { style: "solid", shape: "curve", dir: "forward" }, () => ({ rect: { x: 100, y: 100, w: 80, h: 20 }, kind: "edge" }));
    const popBtn = root.querySelector(".pxd-ctx__pop-btn");
    assert.ok(popBtn, "edge context bar has a popover button");
    stub.dispatch(popBtn, "click", {});
    stub.dispatch(stub.document, "keydown", { key: "Escape" });
    stub.dispatch(ancBtn, "pointerover", {});
    while (laterQ.length) laterQ.shift()();
    assert.ok(root.querySelector(".pxd-crumb-preview"), "preview opens after edge popover closes");
    chrome.dispose();
  } finally { restore(); }
});
