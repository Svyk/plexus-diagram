// HEP-8: Gallery view model, lazy IntersectionObserver cover loading, toolbar/menu wiring, and zero-write guarantees.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { extractCardCover, galleryCards, gallerySources } from "../src/model/gallery.js";
import { mountGallery } from "../src/view/gallery-view.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createChrome } from "../src/view/chrome.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function makeBoard() {
  const items = new Map([
    ["sec1", { uid: "sec1", type: "section", title: "Reading List", string: "Reading List", x: 0, y: 0, w: 600, h: 400, parentUid: "b1", members: ["c-img", "c-pdf"], follow: { kind: "block", uid: "src1" } }],
    ["sec2", { uid: "sec2", type: "section", title: "Sketches", string: "Sketches", x: 700, y: 0, w: 400, h: 400, parentUid: "b1", members: ["c-draw"] }],
    ["c-img", { uid: "c-img", type: "card", kind: "note", title: "Sunset photo", string: "Sunset photo ![Sunset](https://img.test/sunset.png)", x: 20, y: 20, w: 200, h: 120, parentUid: "sec1", members: [], content: [{ ":block/string": "{{[[pdf]]: https://pdf.test/ignored.pdf}}" }] }],
    ["c-pdf", { uid: "c-pdf", type: "card", kind: "pdf", title: "Attention Paper", string: "{{[[pdf]]: https://pdf.test/attention.pdf}}", x: 250, y: 20, w: 200, h: 240, parentUid: "sec1", members: [], content: [] }],
    ["c-draw", { uid: "c-draw", type: "card", kind: "drawing-ref", title: "System Architecture", string: "((draw001))", target: { kind: "block", uid: "draw001" }, x: 720, y: 20, w: 240, h: 160, parentUid: "sec2", members: [], content: [] }],
    ["c-note", { uid: "c-note", type: "card", kind: "note", title: "Alpha Idea", string: "Alpha Idea\nSecond line about **design**", color: "teal", x: 20, y: 500, w: 240, h: 140, parentUid: "b1", members: [], content: [{ ":block/string": "Child point with [[Reference]]" }] }],
    ["c-query", { uid: "c-query", type: "card", kind: "note", title: "Query", string: "{{[[query]]: {and: [[todo]]}}}", x: 300, y: 500, w: 240, h: 140, parentUid: "b1", members: [], content: [] }],
    ["txt1", { uid: "txt1", type: "text", title: "Header label", string: "Header label", x: 0, y: -40, w: 120, h: 30, parentUid: "b1", members: [] }],
  ]);
  return {
    uid: "b1",
    title: "Research Board",
    roots: ["sec1", "sec2", "c-note", "c-query", "txt1"],
    order: ["sec1", "c-img", "c-pdf", "sec2", "c-draw", "c-note", "c-query", "txt1"],
    items,
    edges: new Map(),
    trails: [],
  };
}

test("HEP-8 model: cover extraction follows priority image > PDF > drawing/shape > text excerpt", () => {
  const board = makeBoard();
  // Card with BOTH an image and a PDF child picks image first.
  const imgCover = extractCardCover(board.items.get("c-img"));
  assert.equal(imgCover.kind, "image");
  assert.equal(imgCover.url, "https://img.test/sunset.png");

  // PDF card extracts PDF cover.
  const pdfCover = extractCardCover(board.items.get("c-pdf"));
  assert.equal(pdfCover.kind, "pdf");
  assert.equal(pdfCover.url, "https://pdf.test/attention.pdf");

  // Drawing-ref card extracts Excalidraw drawing cover key.
  const drawCover = extractCardCover(board.items.get("c-draw"), {
    resolve: (uid) => (uid === "draw001" ? "{{[[excalidraw]]}}" : ""),
  });
  assert.equal(drawCover.kind, "drawing");
  assert.equal(drawCover.coverKey, "rp:d:draw001");

  // Shape-ref card extracts shape cover key.
  const shapeCover = extractCardCover({ uid: "c-shape", type: "card", kind: "shape-ref", shape: { name: "Cloud", dataUid: "data001" } });
  assert.equal(shapeCover.kind, "shape");
  assert.equal(shapeCover.coverKey, "rp:s:data001");

  // Plain note card falls back to clean text excerpt (markup stripped).
  const textCover = extractCardCover(board.items.get("c-note"));
  assert.equal(textCover.kind, "text");
  assert.match(textCover.excerpt, /Second line about design/);
  assert.match(textCover.excerpt, /Child point with Reference/);
  assert.doesNotMatch(textCover.excerpt, /\[\[|\*\*/);
});

test("HEP-8 model: galleryCards filters by all, followed section, and query results, and sorts by title/created/edited", () => {
  const board = makeBoard();
  const resolve = (uid) => ({
    draw001: "{{[[excalidraw]]}}",
    q1: "Query hit with ![diagram](https://img.test/q1.png)",
    q2: "Query note only",
  }[uid] || "");
  const meta = new Map([
    ["c-img", { created: 3000, edited: 4000 }],
    ["c-pdf", { created: 1000, edited: 9000 }],
    ["c-draw", { created: 2000, edited: 5000 }],
    ["c-note", { created: 5000, edited: 2000 }],
  ]);

  // All board cards sorted by title ascending.
  const all = galleryCards(board, { scope: "all", sort: "title", dir: "asc", resolve, meta });
  assert.equal(all.length, 5, "skips section and text items");
  assert.equal(all[0].uid, "c-note", "Alpha Idea first");
  assert.equal(all[1].uid, "c-pdf", "Attention Paper second");

  // Sort by created asc / edited desc (missing timestamps sort last).
  const byCreated = galleryCards(board, { scope: "all", sort: "created", dir: "asc", resolve, meta });
  assert.deepEqual(byCreated.map((c) => c.uid), ["c-pdf", "c-draw", "c-img", "c-note", "c-query"]);
  const byEditedDesc = galleryCards(board, { scope: "all", sort: "edited", dir: "desc", resolve, meta });
  assert.deepEqual(byEditedDesc.map((c) => c.uid), ["c-pdf", "c-draw", "c-img", "c-note", "c-query"]);

  // Section scope returns only cards inside sec1.
  const secCards = galleryCards(board, { scope: "section", sectionUid: "sec1", sort: "title", dir: "asc", resolve, meta });
  assert.deepEqual(secCards.map((c) => c.uid), ["c-pdf", "c-img"]);

  // Query scope resolves board cards + off-board query hits.
  const qCards = galleryCards(board, {
    scope: "query",
    queryCardUid: "c-query",
    queryUids: ["c-note", "q1", "q2"],
    sort: "title",
    dir: "asc",
    resolve,
    meta,
  });
  assert.equal(qCards.length, 3);
  assert.equal(qCards.find((c) => c.uid === "c-note").onBoard, true);
  assert.equal(qCards.find((c) => c.uid === "q1").onBoard, false);
  assert.equal(qCards.find((c) => c.uid === "q1").cover.kind, "image");
  assert.equal(qCards.find((c) => c.uid === "q2").cover.kind, "text");

  // gallerySources lists All cards, followed sections before plain sections, and query cards.
  const sources = gallerySources(board, { resolve });
  assert.equal(sources[0].id, "all");
  assert.equal(sources[1].id, "section:sec1");
  assert.equal(sources[1].followed, true);
  assert.equal(sources[2].id, "section:sec2");
  assert.equal(sources[3].id, "query:c-query");
});

test("HEP-8 view: IntersectionObserver defers cover loading until visible; click opens Quick Look, Shift-click/button jumps to board", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);

  const board = makeBoard();
  const observed = [];
  let ioCallback = null;
  let ioDisconnected = false;
  class FakeIO {
    constructor(cb) { ioCallback = cb; }
    observe(el) { observed.push(el); }
    unobserve() {}
    disconnect() { ioDisconnected = true; }
  }

  let pdfPeeks = 0;
  let drawPeeks = 0;
  const quickLooks = [];
  const jumps = [];
  const gallery = mountGallery({
    doc,
    root,
    host: { blockString: (uid) => (uid === "draw001" ? "{{[[excalidraw]]}}" : "") },
    getBoard: () => board,
    coverSource: {
      peek: async () => { pdfPeeks += 1; return "data:image/png;base64,PDF"; },
    },
    plexusCover: {
      peek: async () => { drawPeeks += 1; return "data:image/png;base64,DRAW"; },
    },
    onQuickLook: (card) => quickLooks.push(card.uid),
    onGoToCard: (card) => jumps.push(card.uid),
    IntersectionObserver: FakeIO,
  });
  t.after(() => gallery.dispose());

  gallery.open();
  // Before IntersectionObserver fires, no img src is set and no cover peeks happened!
  assert.equal(root.querySelectorAll(".pxd-gallery__img").length, 0, "no eager image loading before intersection");
  assert.equal(pdfPeeks, 0, "no PDF cover peek before intersection");
  assert.equal(drawPeeks, 0, "no drawing cover peek before intersection");
  assert.equal(observed.length, 3, "image, pdf, and drawing tiles observed; text tile renders immediately");

  const tileByUid = (uid) => [...root.querySelectorAll(".pxd-gallery__tile")].find((el) => el.getAttribute("data-uid") === uid);
  // Text tile already has excerpt rendered.
  const noteTile = tileByUid("c-note");
  assert.ok(noteTile.querySelector(".pxd-gallery__excerpt").textContent.includes("Second line"));

  // Intersect ONLY the PDF tile first.
  const pdfTile = tileByUid("c-pdf");
  ioCallback([{ target: pdfTile, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pdfPeeks, 1);
  assert.equal(drawPeeks, 0, "unseen drawing tile still unloaded");
  assert.equal(pdfTile.querySelector(".pxd-gallery__img").getAttribute("src"), "data:image/png;base64,PDF");

  // Intersect image and drawing tiles.
  const imgTile = tileByUid("c-img");
  const drawTile = tileByUid("c-draw");
  ioCallback([
    { target: imgTile, isIntersecting: true },
    { target: drawTile, isIntersecting: true },
  ]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(drawPeeks, 1);
  assert.equal(imgTile.querySelector(".pxd-gallery__img").getAttribute("src"), "https://img.test/sunset.png");
  assert.equal(drawTile.querySelector(".pxd-gallery__img").getAttribute("src"), "data:image/png;base64,DRAW");

  // Click opens Quick Look; Shift-click and jump button go to board.
  stub.dispatch(pdfTile, "click", { shiftKey: false });
  assert.deepEqual(quickLooks, ["c-pdf"]);
  stub.dispatch(pdfTile, "click", { shiftKey: true });
  assert.deepEqual(jumps, ["c-pdf"]);
  const jumpBtn = imgTile.querySelector(".pxd-gallery__jump");
  stub.dispatch(jumpBtn, "click", {});
  assert.deepEqual(jumps, ["c-pdf", "c-img"]);
  assert.deepEqual(quickLooks, ["c-pdf"], "jump button does not trigger Quick Look");

  gallery.close();
  assert.equal(ioDisconnected, true, "IntersectionObserver disconnected on close");
});

test("HEP-8 menus & toolbar: Gallery button has tooltips, followed section and query menus have Open in Gallery view", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  let toggled = 0;
  const chrome = createChrome({
    doc: stub.document,
    root,
    version: "3.61.0",
    settings: { get: () => undefined },
    timers: { later: () => () => {}, frame: () => () => {} },
    on: { toggleGallery: () => { toggled += 1; } },
    crumbs: [],
  });
  const btn = root.querySelector(".pxd-toolbar__gallery");
  assert.ok(btn, "Gallery toggle button in toolbar");
  assert.equal(btn.getAttribute("data-tip"), "toolbar.gallery");
  assert.equal(btn.title || "", "", "no native title attribute");
  assert.ok(tipEntry("toolbar.gallery")?.desc?.length > 12);
  assert.ok(tipEntry("toolbar.gallery", "on")?.desc?.length > 12);
  chrome.toolbar.setGallery(true);
  assert.equal(btn.getAttribute("aria-pressed"), "true");
  assert.equal(btn.getAttribute("data-tip-state"), "on");
  stub.dispatch(btn, "click", {});
  assert.equal(toggled, 1);

  // Followed section gets Open in Gallery view; plain section does not.
  const plainSec = flattenMenu(buildMenu("section", { count: 2 }));
  assert.equal(plainSec.find((i) => i.id === "open-gallery-section"), undefined);
  const followedSec = flattenMenu(buildMenu("section", { count: 2, follow: { following: true, label: "Inbox", waiting: 0 } }));
  assert.equal(followedSec.find((i) => i.id === "open-gallery-section")?.label, "Open in Gallery view");

  // Query card gets Open in Gallery view; plain card does not.
  const plainCard = flattenMenu(buildMenu("card", {}));
  assert.equal(plainCard.find((i) => i.id === "open-gallery-query"), undefined);
  const queryCard = flattenMenu(buildMenu("card", { isQuery: true }));
  assert.equal(queryCard.find((i) => i.id === "open-gallery-query")?.label, "Open in Gallery view");
});

test("HEP-8 board integration: toggling Gallery view writes zero graph changes and hides link legend", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(() => { resetSessions(); restore(); });
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "bGal1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "gCard1", string: "First card ![pic](https://img.test/a.png)", props: { plexus: { x: 0, y: 0, w: 200, h: 120 } } },
      { uid: "gCard2", string: "Second card", props: { plexus: { x: 260, y: 0, w: 200, h: 120 } }, children: [{ uid: "gSub1", string: "Topic:: [[Physics]]" }] },
      { uid: "gCard3", string: "Third card", props: { plexus: { x: 520, y: 0, w: 200, h: 120 } }, children: [{ uid: "gSub2", string: "Topic:: [[Physics]]" }] },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bGal1", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "all" } });
  const mount = stub.document.createElement("div");
  stub.document.body.append(mount);
  const view = mountBoardView({ doc: stub.document, win: stub.window, mountEl: mount, session, host, settings: { get: (k) => (k === "graph-links" ? "all" : undefined) } });
  t.after(() => view.dispose());

  const writesBefore = fake.writesLog().length;
  const galBtn = view.root.querySelector(".pxd-toolbar__gallery");
  stub.dispatch(galBtn, "click", {});
  assert.equal(view.root.classList.contains("pxd-root--gallery"), true);
  const legend = view.root.querySelector(".pxd-legend");
  assert.equal(legend.hidden, true, "link legend hidden in Gallery view");
  assert.equal(view.root.querySelectorAll(".pxd-gallery__tile").length, 3);
  assert.equal(fake.writesLog().length, writesBefore, "opening Gallery writes zero graph changes");

  // Toggle back to board.
  stub.dispatch(galBtn, "click", {});
  assert.equal(view.root.classList.contains("pxd-root--gallery"), false);
  assert.equal(fake.writesLog().length, writesBefore, "closing Gallery writes zero graph changes");
});

test("HEP-8 CSS: src/css/gallery-view.css has balanced braces and every rule is scoped under .pxd-root", () => {
  const css = readFileSync(new URL("../src/css/gallery-view.css", import.meta.url), "utf8");
  let depth = 0;
  for (const ch of css) {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    assert.ok(depth >= 0, "no unmatched closing brace");
  }
  assert.equal(depth, 0, "balanced braces");
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const line of stripped.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("@") || t === "}" || t.includes(":") && t.endsWith(";")) continue;
    if (t.endsWith("{") || t.endsWith(",")) {
      assert.match(t, /^\.pxd-root\b/, `selector scoped under .pxd-root: ${t}`);
    }
  }
});
