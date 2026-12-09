// R6 M1-c: whiteboard shortcuts. A card holding {{[[embed]]: ((board))}} shows where the board lives, its nested
// boards and a cached picture, never a live board and never a read of the board's blocks.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/model/board.js";
import { buildCrumbModel } from "../src/model/crumbs.js";
import { childBoards, embedRefUid, selfShortcut, shortcutPlace, shortcutString, snapPreview } from "../src/model/shortcut.js";
import { shortcutFaceFrom } from "../src/feature.js";
import { createBoardFinder } from "../src/view/board-finder.js";
import { createPanel } from "../src/view/panel.js";
import { CARD_MIME } from "../src/model/drop.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { mountM1, BOARD_UID } from "./fixtures/r6-m1-mount.js";

afterEach(() => resetSessions());

const TARGET = "tgt000001";
const TARGET_STRING = "{{[[diagram]]:Reading map}}";

// ---------------------------------------------------------------- model
test("M1-c model: the embed string, its uid, the place line, self shortcuts", () => {
  assert.equal(shortcutString(TARGET), "{{[[embed]]: ((tgt000001))}}");
  assert.equal(embedRefUid(shortcutString(TARGET)), TARGET);
  assert.equal(embedRefUid("{{embed: ((abcdefghi))}}"), "abcdefghi");
  assert.equal(embedRefUid("{{[[embed-path]]: ((abcdefghi))}}"), "abcdefghi");
  assert.equal(embedRefUid("((abcdefghi))"), null);
  assert.equal(embedRefUid("see {{[[embed]]: ((abcdefghi))}}"), null, "only a block that is the embed and nothing else");
  assert.equal(shortcutPlace({ pageTitle: "Garden plan", parentTitle: "Spring beds" }), "on Garden plan › Spring beds");
  assert.equal(shortcutPlace({ pageTitle: "Garden plan" }), "on Garden plan");
  assert.equal(shortcutPlace({ parentTitle: "Spring beds" }), "in Spring beds");
  assert.equal(shortcutPlace({}), "");
  assert.equal(selfShortcut("a", ["root", "a"]), true);
  assert.equal(selfShortcut("x", ["root", "a"]), false);
});

test("M1-c model: an open snapshot becomes the map's thumbnail shape, sections first", () => {
  const mini = snapPreview({ items: [
    { uid: "c1", x: 100, y: 100, w: 100, h: 50, cls: "pxd-item pxd-c-blue" },
    { uid: "s1", x: 0, y: 0, w: 400, h: 200, section: true, cls: "pxd-item" },
    { uid: "t1", x: 300, y: 150, w: 100, h: 50, cls: "pxd-item pxd-item--text" },
  ] });
  assert.equal(mini.count, 3);
  assert.equal(mini.aspect, 2);
  assert.deepEqual(mini.rects.map((r) => r.type), ["section", "card", "text"]);
  assert.deepEqual(mini.rects[1], { x: 0.25, y: 0.5, w: 0.25, h: 0.25, type: "card", color: "blue" });
  assert.equal(snapPreview(null).empty, true);
});

test("M1-c model: child boards come in outline order with their own counts", () => {
  const entries = [
    { uid: "k2", parent: "p", title: "Second", orderPath: [0, 2], cards: 4, boards: 0 },
    { uid: "k1", parent: "p", title: "", orderPath: [0, 1], cards: 1, boards: 2 },
    { uid: "x", parent: "other", title: "Elsewhere", orderPath: [0] },
  ];
  assert.deepEqual(childBoards(entries, "p"), [
    { uid: "k1", title: "Untitled board", subCount: 2, cardCount: 1 },
    { uid: "k2", title: "Second", subCount: 0, cardCount: 4 },
  ]);
});

test("M1-c model: an embed of a board is a block card with the board as target; other embeds stay notes", () => {
  const embedCard = (uid, string, refs, plexus = {}) => ({
    ":block/uid": uid, ":block/string": string, ":block/order": 0,
    ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 220, ...plexus } },
    ":block/refs": refs, ":block/children": [],
  });
  const b = buildBoard({
    ":block/uid": "root0001", ":block/string": "{{[[diagram]]:Here}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      embedCard("sc000001", shortcutString(TARGET), [{ ":block/uid": TARGET, ":block/string": TARGET_STRING }]),
      embedCard("sc000002", "{{[[embed]]: ((plain0001))}}", [{ ":block/uid": "plain0001", ":block/string": "just a note" }]),
      embedCard("sc000003", "{{[[embed]]: ((gone00001))}}", [], { ":shortcut": true }),
      embedCard("sc000004", "{{[[embed]]: ((gone00002))}}", []),
    ],
  });
  const sc = b.items.get("sc000001");
  assert.equal(sc.kind, "block");
  assert.deepEqual(sc.target, { kind: "block", uid: TARGET });
  assert.equal(sc.shortcut, true);
  assert.equal(b.items.get("sc000002").kind, "note");
  assert.equal(b.items.get("sc000003").kind, "block", "a marked shortcut whose board is gone stays a shortcut");
  assert.equal(b.items.get("sc000003").shortcut, true);
  assert.equal(b.items.get("sc000004").kind, "note", "an unmarked embed of a missing block is not guessed to be a board");
});

test("M1-c model: crumbs carry the via-shortcut mark on the board that was opened through one", () => {
  const m = buildCrumbModel({ crumbs: [{ uid: "a", title: "Garden plan" }, { uid: "b", title: "Spring beds", via: "shortcut" }] });
  assert.equal(m.current.via, "shortcut");
  assert.equal(m.segments[0].via, undefined);
});

test("M1-c face: place, child boards and the open snapshot come from memory only; peek does not touch recency", () => {
  const entries = [
    { uid: TARGET, parent: "par00001", title: "Reading map", pageTitle: "Garden plan", cards: 9, boards: 2, mini: { count: 1, aspect: 1, empty: false, rects: [{ x: 0, y: 0, w: 1, h: 1, type: "card" }] } },
    { uid: "par00001", title: "Spring beds", pageTitle: "Garden plan" },
    { uid: "kid00001", parent: TARGET, title: "Seeds", orderPath: [1], cards: 3, boards: 0 },
  ];
  const byUid = new Map(entries.map((e) => [e.uid, e]));
  const atlasIndex = { get: (uid) => byUid.get(uid) ?? null, entries: () => entries };
  const calls = [];
  const snapStore = {
    peek: (uid) => { calls.push(["peek", uid]); return { items: [{ x: 0, y: 0, w: 200, h: 100, cls: "pxd-item" }] }; },
    get: (uid) => { calls.push(["get", uid]); return null; },
  };
  const face = shortcutFaceFrom(TARGET, { atlasIndex, cardCache: null, snapStore });
  assert.equal(face.title, "Reading map");
  assert.equal(face.place, "on Garden plan › Spring beds");
  assert.deepEqual(face.kids.map((k) => k.uid), ["kid00001"]);
  assert.equal(face.cards, 9);
  assert.equal(face.fromSnap, true, "the open snapshot wins over the map's layout thumbnail");
  assert.equal(face.mini.aspect, 2);
  assert.deepEqual(calls, [["peek", TARGET]]);
  const noSnap = shortcutFaceFrom(TARGET, { atlasIndex, snapStore: { peek: () => null } });
  assert.equal(noSnap.fromSnap, false);
  assert.equal(noSnap.mini, entries[0].mini, "with no snapshot the map's layout thumbnail is used");
  assert.equal(shortcutFaceFrom("nothing0", { atlasIndex, snapStore: { peek: () => null } }), null);
});

// ---------------------------------------------------------------- session
test("M1-c session: a card created with an embed of a board is marked a shortcut in the same write", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Garden plan", children: [{ uid: TARGET, string: TARGET_STRING }, { uid: "plain0001", string: "just a note" }] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  fake.clearLog();
  const sc = await session.createCard({ x: 0, y: 0, string: shortcutString(TARGET), w: 320, h: 220 });
  const plainEmbed = await session.createCard({ x: 400, y: 0, string: "{{[[embed]]: ((plain0001))}}" });
  const ref = await session.createCard({ x: 800, y: 0, string: `((${TARGET}))` });
  assert.equal(fake.props(sc).plexus.shortcut, true);
  assert.equal(fake.props(plainEmbed).plexus.shortcut, undefined);
  assert.equal(fake.props(ref).plexus.shortcut, undefined, "a plain ref card keeps working without the mark");
  assert.equal(fake.writesLog().filter((e) => e[0] === "create").length, 3, "no extra write");
  session.release?.();
});

// ---------------------------------------------------------------- view
const shortcutNode = (uid, string, refs = [], plexus = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": { ":x": 100, ":y": 100, ":w": 320, ":h": 260, ...plexus } },
  ":block/refs": refs,
  ":block/children": [],
});

const FACE = {
  title: "Reading map",
  place: "on Garden plan › Spring beds",
  cards: 9,
  boards: 2,
  kids: [{ uid: "kid00001", title: "Seeds", subCount: 0, cardCount: 3 }, { uid: "kid00002", title: "Tools", subCount: 1, cardCount: 0 }],
  mini: { count: 2, aspect: 2, empty: false, rects: [{ x: 0, y: 0, w: 1, h: 1, type: "section" }, { x: 0.1, y: 0.1, w: 0.3, h: 0.3, type: "card", color: "blue" }] },
  fromSnap: true,
};

const mountShortcut = ({ node = shortcutNode("sc000001", shortcutString(TARGET), [{ ":block/uid": TARGET, ":block/string": TARGET_STRING }]), face = FACE, strings = { [TARGET]: TARGET_STRING }, session = {} } = {}) => {
  const opened = [];
  const pulls = [];
  const m = mountM1({
    children: [node],
    host: {
      blockString: (uid) => strings[uid] ?? null,
      // Only reads made while a card body mounts count (the idle search index reads boards on its own).
      pullBoard: (uid) => { if (/mountContent|mountShortcutBody|mountBoardBody/.test(new Error().stack || "")) pulls.push(uid); return null; },
    },
    session,
    options: { onOpenBoard: (uid, opts) => opened.push([uid, opts || null]), shortcutFace: () => face },
  });
  return { m, opened, pulls };
};

test("M1-c view: the shortcut card shows its mark, place, nested chips, picture and counts without reading the board", async () => {
  const { m, pulls } = mountShortcut();
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.ok(card?.classList.contains("pxd-item--shortcut"));
    assert.ok(card.querySelector(".pxd-shortcut__mark.bp3-icon-share"));
    assert.equal(card.querySelector(".pxd-shortcut__place").textContent, "on Garden plan › Spring beds");
    assert.equal(card.querySelector(".pxd-shortcut__name")?.textContent, "Reading map", "the name is in the face: block-look cards hide their header row");
    assert.deepEqual(card.querySelectorAll(".pxd-shortcut__chips .pxd-board-nest__chip").map((c) => c.getAttribute("data-board")), ["kid00001", "kid00002"]);
    const frame = card.querySelector(".pxd-shortcut__frame");
    assert.ok(frame, "the cached picture is drawn");
    assert.equal(frame.querySelectorAll(".pxd-mini").length, 2);
    assert.equal(card.querySelector(".pxd-shortcut__count").textContent, "9 cards · 2 boards");
    assert.equal(card.querySelectorAll(".pxd-item__board").length, 0, "no live board body");
    assert.deepEqual(pulls, [], "the card never reads the target's blocks");
  } finally { m.done(); }
});

test("M1-c view: Open enters through the shortcut; a chip opens its nested board directly", async () => {
  const { m, opened } = mountShortcut();
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    card.querySelector(".pxd-shortcut__open").click();
    await m.settle(2);
    card.querySelector(".pxd-shortcut__chips .pxd-board-nest__chip").click();
    await m.settle(2);
    assert.deepEqual(opened, [[TARGET, { via: "shortcut" }], ["kid00001", { direct: true }]]);
  } finally { m.done(); }
});

test("M1-c view: with no snapshot and no map entry the card says so instead of mounting the board", async () => {
  const { m, pulls } = mountShortcut({ face: null });
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.equal(card.querySelector(".pxd-shortcut__note").textContent, "Preview not loaded yet");
    assert.deepEqual(pulls, []);
  } finally { m.done(); }
});

test("M1-c view: a shortcut to the board it sits on shows no nested picture", async () => {
  const node = shortcutNode("sc000001", shortcutString(BOARD_UID), [{ ":block/uid": BOARD_UID, ":block/string": "{{[[diagram]]:Scratch}}" }]);
  const { m } = mountShortcut({ node, strings: { [BOARD_UID]: "{{[[diagram]]:Scratch}}" } });
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.equal(card.querySelector(".pxd-shortcut__note").textContent, "Shortcut to a board you are inside");
    assert.equal(card.querySelector(".pxd-shortcut__frame"), null);
    assert.equal(card.querySelectorAll(".pxd-shortcut__chips").length, 0);
  } finally { m.done(); }
});

test("M1-c view: when the board is gone the tile says so and Remove shortcut deletes only the card", async () => {
  const deleted = [];
  const node = shortcutNode("sc000001", "{{[[embed]]: ((gone00001))}}", [], { ":shortcut": true });
  const { m } = mountShortcut({ node, strings: {}, session: { deleteItems: (uids) => { deleted.push(uids); return Promise.resolve(true); } } });
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.ok(card.classList.contains("pxd-item--shortcut-gone"));
    assert.equal(card.querySelector(".pxd-shortcut__gone").textContent, "The original board was deleted");
    card.querySelector(".pxd-shortcut__remove").click();
    await m.settle(2);
    assert.deepEqual(deleted, [["sc000001"]]);
  } finally { m.done(); }
});

test("M1-c view: the card menu says Remove shortcut on a shortcut and Delete elsewhere", async () => {
  const { m } = mountShortcut();
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    m.stub.dispatch(card, "contextmenu", { button: 2, clientX: 200, clientY: 200 });
    assert.equal(m.row("delete")?.querySelector(".pxd-menu__label")?.textContent ?? m.row("delete")?.textContent, "Remove shortcut");
  } finally { m.done(); }
});

test("M1-c view: Add ▸ Whiteboard shortcut opens the board picker at the click point and places the embed there", async () => {
  const created = [];
  const { m } = mountShortcut({
    node: shortcutNode("note0001", "Plain note"),
    session: { createCard: (spec) => { created.push(spec); return Promise.resolve("new00001"); } },
  });
  m.host.listBoards = () => [{ uid: BOARD_UID, title: "Scratch", pageTitle: "Notes" }, { uid: TARGET, title: "Reading map", pageTitle: "Garden plan" }];
  try {
    await m.settle(2);
    m.openCanvasMenu(600, 420);
    m.pick("new-shortcut");
    await m.settle(2);
    const picker = m.stub.document.body.querySelector(".pxd-addboard");
    assert.ok(picker?.classList.contains("pxd-addboard--at"), "opened by the click, not in the middle of the screen");
    assert.equal(picker.style.left, "600px");
    const rows = picker.querySelectorAll(".pxd-addboard__row");
    assert.deepEqual(rows.map((r) => r.dataset.value), [BOARD_UID, TARGET]);
    assert.equal(rows[0].querySelector(".pxd-addboard__page").textContent, "This board");
    rows[0].click();
    await m.settle(2);
    assert.deepEqual(created, [], "a board cannot hold a shortcut to itself");
    assert.equal(m.root.querySelector(".pxd-toast__text")?.textContent, "A board cannot hold a shortcut to itself");
    m.stub.document.body.querySelector(".pxd-addboard").querySelectorAll(".pxd-addboard__row")[1].click();
    await m.settle(2);
    assert.equal(created.length, 1);
    assert.equal(created[0].string, shortcutString(TARGET));
    assert.equal(created[0].w, 320);
    assert.equal(created[0].h, 220);
    assert.equal(m.stub.document.body.querySelector(".pxd-addboard"), null, "the picker closes after a pick");
  } finally { m.done(); }
});

test("M1-c drag: Boards panel rows and finder board rows drag the shortcut embed", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const panel = createPanel({ doc: stub.document, root, host: {}, timers: { later: () => () => {}, frame: () => () => {} }, on: { listBoards: () => Promise.resolve([{ uid: TARGET, title: "Reading map", page: "Garden plan", count: 3 }]) } });
    panel.open("boards");
    await new Promise((r) => setTimeout(r, 0));
    const row = root.querySelector(".pxd-panel__board-row");
    assert.equal(row.getAttribute("draggable"), "true");
    const data = new Map();
    stub.dispatch(row, "dragstart", { dataTransfer: { setData: (k, v) => data.set(k, v), setDragImage() {}, types: [] } });
    assert.deepEqual(JSON.parse(data.get(CARD_MIME)), { string: shortcutString(TARGET), w: 320, h: 220 });
    assert.equal(data.get("text/plain"), shortcutString(TARGET));
  } finally { restore(); }
});

test("M1-c drag: a board row in the finder (also the switcher) drags the shortcut embed; page rows do not", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const doc = stub.document;
    const anchor = doc.createElement("div");
    anchor._rect = { left: 0, top: 100, right: 230, bottom: 134, width: 230, height: 34 };
    doc.body.append(anchor);
    const e = { uid: TARGET, string: TARGET_STRING, title: "Reading map", kind: "plexus", restored: false, follow: false, pageUid: "p-garden", pageTitle: "Garden plan", day: null, parentUid: "", order: 0, ancestors: [], orderPath: [0], parent: null, root: null, created: 0, edited: 0, mini: null, miniState: "none", stamp: null, cards: 3, boards: 0 };
    const index = { entries: () => [e], get: (uid) => (uid === TARGET ? e : null), version: () => 1, subscribe: () => () => {}, refresh: () => Promise.resolve() };
    const finder = createBoardFinder({ doc, win: stub.window, index, getRecent: () => [], currentUid: () => null, readTitle: () => null, onOpen() {}, onOpenMap() {} });
    finder.show({ node: anchor });
    const rows = finder.root().querySelectorAll(".pxd-finder__row");
    const boardRow = rows.find((r) => r.getAttribute("data-board-uid") === TARGET);
    assert.ok(boardRow, "the board row carries its uid");
    assert.equal(boardRow.getAttribute("draggable"), "true");
    assert.ok(rows.some((r) => r.getAttribute("draggable") !== "true"), "group rows stay plain");
    const data = new Map();
    stub.dispatch(boardRow, "dragstart", { dataTransfer: { setData: (k, v) => data.set(k, v), types: [] } });
    assert.deepEqual(JSON.parse(data.get(CARD_MIME)), { string: shortcutString(TARGET), w: 320, h: 220 });
    finder.destroy?.();
  } finally { restore(); }
});

test("M1-c picker: opened low in the window it stays inside it at its full CSS height; the name sits over its page line", async () => {
  const { readFileSync } = await import("node:fs");
  const { openPagePicker } = await import("../src/view/board-picker.js");
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const dom = createDomStub({ width: 1752, height: 881 });
  const doc = dom.document;
  doc.defaultView.innerWidth = 1752;
  doc.defaultView.innerHeight = 881;
  const css = readFileSync(new URL("../src/css/board-picker.css", import.meta.url), "utf8");
  const rule = (sel) => new RegExp(`${sel.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] || "";
  const maxH = Number(/max-height:\s*(\d+)px/.exec(rule(".pxd-addboard.pxd-addboard"))?.[1]);
  assert.ok(maxH > 0);
  const picker = openPagePicker({ doc, search: () => [], onPick() {}, at: { x: 280, y: 640 } });
  try {
    const box = doc.body.querySelectorAll(".pxd-addboard")[0];
    assert.ok(parseFloat(box.style.top) + maxH <= 881 - 8, `top ${box.style.top} + ${maxH} fits in 881`);
  } finally { picker.close(); }
  assert.match(rule(".pxd-addboard__title.pxd-addboard__title"), /flex:\s*none/, "the title does not shrink under the filter");
  assert.match(rule(".pxd-addboard__filter.pxd-addboard__filter"), /flex:\s*none/, "the filter keeps its height");
  assert.match(rule(".pxd-addboard__text.pxd-addboard__text"), /flex-direction:\s*column/, "name over page, not run together");
});

test("M1-c view: hovering a shortcut card does not peek the board's blocks as an outline", async () => {
  const peeks = [];
  const m = mountM1({
    children: [shortcutNode("sc000001", shortcutString(TARGET), [{ ":block/uid": TARGET, ":block/string": TARGET_STRING }])],
    host: {
      blockString: (uid) => ({ [TARGET]: TARGET_STRING })[uid] ?? null,
      pullBoard: () => null,
      // The hover peek reads the target's tree; returning nothing keeps an old-code peek from rendering.
      pullTree: (uid) => { if (/openLinkPeek/.test(new Error().stack || "")) peeks.push(uid); return null; },
    },
    options: { shortcutFace: () => FACE },
  });
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.ok(card?.classList.contains("pxd-item--shortcut"));
    m.stub.dispatch(card, "mouseenter", { buttons: 0 });
    const { PEEK_HOVER_MS } = await import("../src/model/card-children.js");
    await new Promise((r) => setTimeout(r, PEEK_HOVER_MS + 40));
    await m.settle(2);
    assert.deepEqual(peeks, [], "no peek read of the target board");
    assert.equal(card.querySelector(".pxd-link-peek"), null);
  } finally { m.done(); }
});

test("M1-c view: before the map index exists the place line comes from the target's page title", async () => {
  const m = mountM1({
    children: [shortcutNode("sc000001", shortcutString(TARGET), [{ ":block/uid": TARGET, ":block/string": TARGET_STRING }])],
    host: { blockString: (uid) => ({ [TARGET]: TARGET_STRING })[uid] ?? null, pullBoard: () => null, pageTitleOf: (uid) => (uid === TARGET ? "Garden plan" : "") },
    options: { shortcutFace: () => ({ ...FACE, place: "" }) },
  });
  try {
    await m.settle(4);
    const card = m.root.querySelector("[data-uid=sc000001]");
    assert.equal(card.querySelector(".pxd-shortcut__place").textContent, "on Garden plan");
  } finally { m.done(); }
});
