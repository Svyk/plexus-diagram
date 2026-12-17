// WO-4 / WO-7: lone-image cards sit edge-to-edge inside their 1px border, land at the picture's
// own shape (narrowing tall pictures to keep aspect down to 120px), stack with aligned left edges,
// Fit height resizes existing lone-image cards (and width when tall) in one undo step,
// and CARD_MIME drops are read strictly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { DEFAULT_SIZES } from "../src/model/schema.js";
import * as imageAspect from "../src/model/image-aspect.js";
const {
  IMAGE_CARD_CHROME_X,
  IMAGE_CARD_CHROME_Y,
  IMAGE_CARD_MIN_W,
  imageCardHeight,
  imageCardSize,
  stackCards,
} = imageAspect;
import { buildPartsIndex } from "../src/model/parts-search.js";
import { figureCopySize } from "../src/model/pdf-pin.js";
import { CARD_MIME, handleParseDrop, parseDropPayload } from "../src/model/drop.js";
import { createParseActions } from "../src/view/parse-actions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView, planDroppedCards } from "../src/view/board-view.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createInteractions } from "../src/view/interactions.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const CHROME_X = 2;
const CHROME_Y = 2;
const INNER_W = DEFAULT_SIZES.card.w - CHROME_X; // 278
const expectedHeight = (picW, picH, cardW = DEFAULT_SIZES.card.w) =>
  Math.min(520, Math.max(96, Math.round((cardW - CHROME_X) * (picH / picW) + CHROME_Y)));

function makePulled(extra = []) {
  const item = (uid, string, plexus, order, children = []) => ({
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":block/props": plexus ? { ":plexus": plexus } : {},
    ":block/children": children,
  });
  return {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Images}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item("cardAAAA1", "Alpha note", { ":x": 0, ":y": 0, ":w": 280, ":h": 160 }, 0),
      ...extra.map((e, i) => item(e.uid, e.string, e.plexus, i + 1, e.children || [])),
    ],
  };
}

function fakeSession(board) {
  const handlers = new Map();
  const mutations = [];
  const rec = (name) => (...args) => { mutations.push([name, ...args]); return Promise.resolve(`${name}-uid`); };
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    mutations,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
    setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "createCard", "createText", "createSection", "wrapInSection", "createBoard", "wrapInBoard",
    "renameBoard", "deleteItems", "deleteEdges", "setColor", "setCollapsed", "setFontSize", "setString", "growToFit",
    "addEdge", "updateEdge", "flipEdge", "undo", "redo", "setCollapsedMany", "collapseAll", "setPinned", "setBoardBackground", "setFit",
    "fitSection", "tidyItems", "sortOutline", "sameSize", "resetSize", "fitToContent", "writeToGraph", "setItemStyle",
    "duplicateItems", "pasteItems", "pasteText", "addDailyCards"]) session[name] = rec(name);
  session.addRefCards = (...args) => {
    mutations.push(["addRefCards", ...args]);
    const list = Array.isArray(args[0]) ? args[0] : [];
    return Promise.resolve(list.map((_, i) => `newImg${i + 1}`));
  };
  return session;
}

function mountFixture({ extra = [], hostOverrides = {}, viewOptions = {}, settings = {}, session: givenSession = null, initialVp = { x: 0, y: 0, zoom: 1 } } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const restore = () => {
    globalThis.performance.now = realNow;
    resetSharedBgBudget();
    restoreDom();
  };
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify(initialVp));
  const board = givenSession ? givenSession.board : buildBoard(makePulled(extra));
  const session = givenSession || fakeSession(board);
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {},
    renderPage() {},
    unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [],
    blockString: () => null,
    pageUid: () => "pg0001",
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
    related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
    uploadFile: async (file) => `https://files.test/${file.name}`,
    ...hostOverrides,
  };
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: (k) => settings[k] },
    version: "3.41.0",
    autofocus: true,
    ...viewOptions,
  });
  const flush = async () => {
    stub.flushFrames();
    await tick();
    stub.flushIdle();
    stub.flushFrames();
  };
  return { stub, restore, root: view.root, view, session, host, flush };
}

const clipboardData = (data = {}, files = []) => {
  const store = { ...data };
  return { store, files, getData: (t) => store[t] ?? "", setData: (t, v) => { store[t] = v; } };
};

test("pasted tall and wide pictures get the expected heights at default width in one creation", async () => {
  const dims = new Map([
    ["tall.png", { width: 400, height: 600 }],
    ["wide.png", { width: 800, height: 400 }],
  ]);
  let closed = 0;
  const f = mountFixture({
    viewOptions: {
      createImageBitmap: async (file) => {
        const d = dims.get(file.name);
        return { width: d.width, height: d.height, close: () => { closed += 1; } };
      },
    },
  });
  try {
    await f.flush();
    f.stub.dispatch(f.root, "pointerenter");
    f.stub.dispatch(f.root, "pointermove", { clientX: 200, clientY: 150 });

    f.stub.dispatch(f.stub.document, "paste", { clipboardData: clipboardData({}, [{ type: "image/png", name: "tall.png" }]) });
    await tick(10);
    const tallAdds = f.session.mutations.filter((m) => m[0] === "addRefCards");
    assert.equal(tallAdds.length, 1, "one creation write, no second write after load");
    assert.equal(tallAdds[0][1][0].w, 280);
    assert.equal(tallAdds[0][1][0].h, expectedHeight(400, 600)); // 419
    assert.equal(tallAdds[0][1][0].h, Math.round(INNER_W * (600 / 400) + CHROME_Y));

    f.session.mutations.length = 0;
    f.stub.dispatch(f.stub.document, "paste", { clipboardData: clipboardData({}, [{ type: "image/png", name: "wide.png" }]) });
    await tick(10);
    const wideAdds = f.session.mutations.filter((m) => m[0] === "addRefCards");
    assert.equal(wideAdds.length, 1);
    assert.equal(wideAdds[0][1][0].w, 280);
    assert.equal(wideAdds[0][1][0].h, expectedHeight(800, 400)); // 141
    assert.equal(wideAdds[0][1][0].h, Math.round(INNER_W * (400 / 800) + CHROME_Y));
    assert.equal(closed, 2, "ImageBitmap handles are closed");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("aspect height clamps at both ends (96 minimum, 520 maximum)", async () => {
  const dims = new Map([
    ["banner.png", { width: 2000, height: 100 }],
    ["strip.png", { width: 100, height: 2000 }],
  ]);
  const f = mountFixture({
    viewOptions: {
      createImageBitmap: async (file) => dims.get(file.name),
    },
  });
  try {
    await f.flush();
    f.stub.dispatch(f.root, "pointerenter");
    f.stub.dispatch(f.stub.document, "paste", {
      clipboardData: clipboardData({}, [
        { type: "image/png", name: "banner.png" },
        { type: "image/png", name: "strip.png" },
      ]),
    });
    await tick(10);
    const cards = f.session.mutations.find((m) => m[0] === "addRefCards")[1];
    assert.equal(cards[0].h, 96, "very wide banner clamps to 96");
    assert.equal(cards[1].h, 520, "very tall strip clamps to 520");
    assert.equal(cards[1].y, cards[0].y + 96 + 24, "second card stacks below the clamped height");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("a failed createImageBitmap falls back to the default card size while a valid sibling uses its aspect", async () => {
  const attempted = [];
  const f = mountFixture({
    viewOptions: {
      createImageBitmap: async (file) => {
        attempted.push(file.name);
        if (file.name === "broken.png") throw new Error("decode failed");
        return { width: 400, height: 600 };
      },
    },
  });
  try {
    await f.flush();
    f.stub.dispatch(f.root, "pointerenter");
    f.stub.dispatch(f.stub.document, "paste", {
      clipboardData: clipboardData({}, [
        { type: "image/png", name: "broken.png" },
        { type: "image/png", name: "good.png" },
      ]),
    });
    await tick(10);
    assert.deepEqual(attempted, ["broken.png", "good.png"], "createImageBitmap is attempted for every pasted image");
    const adds = f.session.mutations.filter((m) => m[0] === "addRefCards");
    assert.equal(adds.length, 1);
    const [broken, good] = adds[0][1];
    assert.equal(broken.string, "![](https://files.test/broken.png)");
    assert.equal(broken.w, undefined, "no explicit width override when decode fails");
    assert.equal(broken.h, undefined, "no explicit height override when decode fails");
    assert.equal(good.w, 280);
    assert.equal(good.h, expectedHeight(400, 600));
    assert.equal(good.y, broken.y + 160 + 24, "second card stacks below the default-sized failed card");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("three pasted (and dropped) pictures of different shapes stack without overlapping", async () => {
  const dims = new Map([
    ["tall.png", { width: 400, height: 600 }],   // h = 419
    ["square.png", { width: 500, height: 500 }], // h = 280
    ["wide.png", { width: 1600, height: 900 }],  // h = 158
  ]);
  const f = mountFixture({
    viewOptions: {
      createImageBitmap: async (file) => dims.get(file.name),
    },
  });
  try {
    await f.flush();
    f.stub.dispatch(f.root, "pointerenter");
    f.stub.dispatch(f.root, "pointermove", { clientX: 120, clientY: 80 });
    const files = [
      { type: "image/png", name: "tall.png" },
      { type: "image/png", name: "square.png" },
      { type: "image/png", name: "wide.png" },
    ];
    f.stub.dispatch(f.stub.document, "paste", { clipboardData: clipboardData({}, files) });
    await tick(10);
    const pasted = f.session.mutations.find((m) => m[0] === "addRefCards")[1];
    assert.equal(pasted.length, 3);
    assert.deepEqual(pasted.map((c) => c.h), [expectedHeight(400, 600), expectedHeight(500, 500), expectedHeight(1600, 900)]);
    for (let i = 1; i < pasted.length; i += 1) {
      const prev = pasted[i - 1];
      const cur = pasted[i];
      assert.ok(cur.y >= prev.y + prev.h + 24, `card ${i} at y=${cur.y} overlaps card ${i - 1} ending at ${prev.y + prev.h}`);
    }
    // Same path for file drop
    f.session.mutations.length = 0;
    f.stub.dispatch(f.root, "drop", { clientX: 300, clientY: 100, dataTransfer: clipboardData({}, files) });
    await tick(10);
    const dropped = f.session.mutations.find((m) => m[0] === "addRefCards")[1];
    assert.equal(dropped.length, 3);
    assert.equal(dropped[1].y, dropped[0].y + dropped[0].h + 24);
    assert.equal(dropped[2].y, dropped[1].y + dropped[1].h + 24);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("panel add with a known size uses the picture's aspect height; with no size uses the default", async () => {
  const blocks = new Map([
    ["imgTall01", "![](https://files.test/tall.png)"],
    ["imgNoSz01", "![](https://files.test/unknown.png)"],
  ]);
  const f = mountFixture({
    hostOverrides: { blockString: (uid) => blocks.get(uid) ?? null },
  });
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);

    // Known size passed through row/card data (both object form and (string, meta) form)
    f.view.addBeside({ string: "((imgTall01))", w: 400, h: 600 });
    const withSize = f.session.mutations.find((m) => m[0] === "addRefCards")[1][0];
    assert.equal(withSize.string, "((imgTall01))");
    assert.equal(withSize.w, 280);
    assert.equal(withSize.h, expectedHeight(400, 600));

    f.session.mutations.length = 0;
    f.view.addBeside("((imgTall01))", { w: 1000, h: 500 });
    const withMeta = f.session.mutations.find((m) => m[0] === "addRefCards")[1][0];
    assert.equal(withMeta.w, 280);
    assert.equal(withMeta.h, expectedHeight(1000, 500));

    // No known size -> default card size (no w/h override)
    f.session.mutations.length = 0;
    f.view.addBeside({ string: "((imgNoSz01))" });
    const noSize = f.session.mutations.find((m) => m[0] === "addRefCards")[1][0];
    assert.equal(noSize.string, "((imgNoSz01))");
    assert.equal(noSize.w, undefined);
    assert.equal(noSize.h, undefined);

    // Drag-drop from panel with size metadata in CARD_MIME
    const parsed = parseDropPayload(clipboardData({ [CARD_MIME]: JSON.stringify({ string: "((imgTall01))", w: 400, h: 600 }) }));
    const planned = planDroppedCards(parsed, {
      card: { w: 280, h: 160 },
      page: { w: 320, h: 240 },
      at: { x: 400, y: 300 },
      blockString: (uid) => blocks.get(uid) ?? null,
    });
    assert.equal(planned[0].w, 280);
    assert.equal(planned[0].h, expectedHeight(400, 600));
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-9b item 7: addBeside moves new cards right past existing cards both without selection and beside a selected card", async () => {
  const f = mountFixture();
  try {
    await f.flush();
    // Simulate live board updates as each addRefCards lands on the board.
    const placed = [];
    const origAdd = f.session.addRefCards;
    f.session.addRefCards = (cards) => {
      for (const c of cards) {
        const uid = `added_${placed.length + 1}`;
        const w = c.w ?? DEFAULT_SIZES.card.w;
        const h = c.h ?? DEFAULT_SIZES.card.h;
        f.session.board.items.set(uid, { uid, type: "card", string: c.string, layout: { x: c.x, y: c.y, w, h } });
        f.session.rects.set(uid, { x: c.x, y: c.y, w, h });
        placed.push({ uid, x: c.x, y: c.y, w, h });
      }
      return origAdd(cards);
    };

    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

    // 1. No selection: 4 consecutive adds must never land on top of each other and step right.
    f.view.controller.select([]);
    for (let i = 0; i < 4; i += 1) f.view.addBeside(`((pic${i}))`);
    assert.equal(placed.length, 4);
    for (let i = 0; i < 4; i += 1) {
      for (let j = i + 1; j < 4; j += 1) {
        assert.equal(overlaps(placed[i], placed[j]), false, `cards ${i} and ${j} must not overlap`);
      }
    }
    assert.ok(placed[1].x >= placed[0].x + placed[0].w);
    assert.ok(placed[2].x >= placed[1].x + placed[1].w);
    assert.ok(placed[3].x >= placed[2].x + placed[2].w);

    // 2. With a card selected: first add lands beside selection (+40), second add while still selected clears the first.
    placed.length = 0;
    f.view.controller.select(["cardAAAA1"]);
    const selRect = f.session.rects.get("cardAAAA1");
    f.view.addBeside("((beside1))");
    assert.equal(placed[0].x, selRect.x + selRect.w + 40);
    assert.equal(placed[0].y, selRect.y);
    f.view.addBeside("((beside2))");
    assert.equal(overlaps(placed[0], placed[1]), false, "second add beside selection must clear the first");
    assert.ok(placed[1].x >= placed[0].x + placed[0].w);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("PDF figure rows carry stored dimensions and size figure cards when bbox is absent", async () => {
  const rows = buildPartsIndex({
    sha256: "sha1",
    engine: "builtin",
    optsHash: "",
    order: ["f1", "f2"],
    blocks: {
      f1: { id: "f1", type: "figure", page: 2, bbox: [10, 20, 210, 420], caption: "Tall chart" },
      f2: { id: "f2", type: "figure", page: 3, image: { w: 600, h: 300 }, caption: "Wide plot" },
    },
  }, { url: "https://files.test/doc.pdf", docTitle: "Doc", pdfUid: "pdf001" });
  assert.deepEqual({ w: rows[0].w, h: rows[0].h }, { w: 200, h: 400 });
  assert.deepEqual({ w: rows[1].w, h: rows[1].h }, { w: 600, h: 300 });

  const sized = figureCopySize({ type: "figure", image: { w: 600, h: 300, url: "https://files.test/p.png" } }, null, { source: false });
  assert.equal(sized.w, 280);
  assert.equal(sized.h, 26 + Math.round(254 * (300 / 600)));

  const inserted = [];
  const doc = {
    sha256: "sha1",
    engine: "builtin",
    optsHash: "",
    order: ["f3"],
    blocks: { f3: { id: "f3", type: "figure", page: 4, image: { url: "https://files.test/f3.png" } } },
  };
  const actions = createParseActions({
    store: { getParse: async () => doc },
    session: { insertParsedCard: async (spec) => { inserted.push(spec); return { ok: true, uid: "c1" }; } },
  });
  await actions.sendParsedToBoard({ sha256: "sha1", engine: "builtin", optsHash: "", ids: ["f3"], w: 600, h: 300 });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].w, 280);
  assert.equal(inserted[0].h, 26 + Math.round(254 * (300 / 600)));
});

test("mixed text-and-image blocks and non-image block refs are unchanged on add and Fit height", async () => {
  const blocks = new Map([
    ["mixedUid1", "Some notes ![](https://files.test/pic.png)"],
    ["plainUid1", "Plain text block"],
  ]);
  const f = mountFixture({
    extra: [
      { uid: "mixCard01", string: "Caption ![](https://files.test/pic.png)", plexus: { ":x": 0, ":y": 200, ":w": 280, ":h": 160 } },
      { uid: "refMix001", string: "((mixedUid1))", plexus: { ":x": 320, ":y": 200, ":w": 280, ":h": 160 } },
      { uid: "refTxt001", string: "((plainUid1))", plexus: { ":x": 640, ":y": 200, ":w": 280, ":h": 160 } },
    ],
    hostOverrides: {
      blockString: (uid) => blocks.get(uid) ?? null,
    },
  });
  try {
    await f.flush();
    // Adding via panel with w/h must NOT apply image aspect height to mixed or non-image blocks
    f.view.addBeside({ string: "Caption ![](https://files.test/pic.png)", w: 400, h: 800 });
    f.view.addBeside({ string: "((mixedUid1))", w: 400, h: 800 });
    f.view.addBeside({ string: "((plainUid1))", w: 400, h: 800 });
    const adds = f.session.mutations.filter((m) => m[0] === "addRefCards").map((m) => m[1][0]);
    assert.equal(adds.length, 3);
    for (const card of adds) {
      assert.equal(card.w, undefined, `${card.string} must keep default width`);
      assert.equal(card.h, undefined, `${card.string} must keep default height`);
    }
  } finally {
    f.view.dispose();
    f.restore();
  }

  // Fit height (measureContent) on mixed text+image uses normal scrollHeight, not img natural ratio
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const itemsLayer = stub.document.createElement("div");
    const sectionsLayer = stub.document.createElement("div");
    stub.document.body.append(sectionsLayer, itemsLayer);
    const board = buildBoard(makePulled([
      { uid: "mixCard01", string: "Caption ![](https://files.test/pic.png)", plexus: { ":x": 0, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "refTxt001", string: "((plainUid1))", plexus: { ":x": 320, ":y": 0, ":w": 280, ":h": 160 } },
    ]));
    const host = {
      blockString: (uid) => blocks.get(uid) ?? null,
      pullTree: () => [],
      pullBoard: () => null,
      pagePreview: () => ({ exists: false, blocks: [] }),
      renderString(el, text) {
        if (text.includes("!(")) {
          const img = stub.document.createElement("img");
          img.className = "rm-inline-img";
          img.naturalWidth = 200;
          img.naturalHeight = 1000; // would clamp to 520 if treated as a lone image
          el.append(img);
        } else {
          el.textContent = text;
        }
      },
      unmount() {},
    };
    const idleQueue = [];
    const timers = {
      idle(fn) { idleQueue.push(fn); return () => {}; },
      later() { return () => {}; },
    };
    const r = createItemRenderer({ doc: stub.document, itemsLayer, sectionsLayer, host, session: {}, timers });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 800 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });
    const mixBody = r.shellOf("mixCard01").querySelector(".pxd-item__body");
    mixBody.scrollHeight = 195;
    assert.equal(r.measureContent("mixCard01"), 195, "mixed text+image card uses scrollHeight, not image aspect");
    const txtBody = r.shellOf("refTxt001").querySelector(".pxd-item__body");
    txtBody.scrollHeight = 110;
    assert.equal(r.measureContent("refTxt001"), 110, "non-image block ref uses scrollHeight");
    r.dispose();
  } finally {
    restore();
  }
});

test("Fit height on an existing lone-image card (direct and block-ref) sets height from loaded natural size", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const itemsLayer = stub.document.createElement("div");
    const sectionsLayer = stub.document.createElement("div");
    stub.document.body.append(sectionsLayer, itemsLayer);
    const board = buildBoard(makePulled([
      { uid: "imgDir001", string: "![](https://files.test/tall.png)", plexus: { ":x": 0, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "imgRef001", string: "((srcImg01))", plexus: { ":x": 320, ":y": 0, ":w": 360, ":h": 160 } },
      { uid: "imgLoad01", string: "![](https://files.test/pending.png)", plexus: { ":x": 720, ":y": 0, ":w": 280, ":h": 160 } },
    ]));
    const nat = new Map([
      ["![](https://files.test/tall.png)", { w: 400, h: 600 }],
      ["![](https://files.test/ref.png)", { w: 800, h: 400 }],
      ["![](https://files.test/pending.png)", { w: 0, h: 0 }],
    ]);
    const host = {
      blockString: (uid) => (uid === "srcImg01" ? "![](https://files.test/ref.png)" : null),
      pullTree: () => [],
      pullBoard: () => null,
      pagePreview: () => ({ exists: false, blocks: [] }),
      renderString(el, text) {
        const img = stub.document.createElement("img");
        img.className = "rm-inline-img";
        const d = nat.get(text) || { w: 0, h: 0 };
        img.naturalWidth = d.w;
        img.naturalHeight = d.h;
        el.append(img);
      },
      unmount() {},
    };
    const idleQueue = [];
    const timers = {
      idle(fn) { idleQueue.push(fn); return () => {}; },
      later() { return () => {}; },
    };
    const r = createItemRenderer({ doc: stub.document, itemsLayer, sectionsLayer, host, session: {}, timers });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 800 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });

    assert.equal(r.measureContent("imgDir001"), expectedHeight(400, 600, 280));
    assert.equal(r.measureContent("imgRef001"), expectedHeight(800, 400, 360));
    assert.equal(r.measureContent("imgLoad01"), null, "unloaded image returns null instead of a bogus box height");
    r.dispose();
  } finally {
    restore();
  }
});

test("Fit height on a multi-selection of image cards updates all of them in one undo step without adding a new menu item", async () => {
  // Single-card menu still uses the existing fit-height item (no duplicate/new image-fit item).
  const cardMenu = flattenMenu(buildMenu("card", { isImage: true }));
  assert.deepEqual(cardMenu.filter((i) => /fit/i.test(i.label)).map((i) => i.id), ["fit-height"]);
  // Multi menu offers the existing fit-height item when flagged.
  const multiMenu = flattenMenu(buildMenu("multi", { count: 2, canFitHeight: true }));
  assert.equal(multiMenu.find((i) => i.id === "fit-height")?.label, "Fit height");

  // Real session + fake Roam host to prove ONE undo step reverts all fitted image cards.
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "imgA00001", string: "![](https://files.test/a.png)", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
      { uid: "imgB00002", string: "![](https://files.test/b.png)", props: { plexus: { x: 320, y: 0, w: 280, h: 160 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  fake.trackUndo = true;
  fake.clearLog();

  const nat = new Map([
    ["![](https://files.test/a.png)", { w: 400, h: 600 }],  // h = 419
    ["![](https://files.test/b.png)", { w: 2000, h: 100 }], // h = 96 (clamped)
  ]);
  const f = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el, text) {
        const img = f.stub.document.createElement("img");
        img.className = "rm-inline-img";
        const d = nat.get(text) || { w: 0, h: 0 };
        img.naturalWidth = d.w;
        img.naturalHeight = d.h;
        el.append(img);
      },
    },
  });
  try {
    await f.flush();
    f.view.controller.select(["imgA00001", "imgB00002"]);
    await f.flush();

    // Open multi context menu and pick Fit height
    const shellA = f.root.querySelector('[data-uid="imgA00001"]');
    f.stub.dispatch(shellA, "contextmenu", { clientX: 60, clientY: 60 });
    const row = f.root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === "fit-height");
    assert.ok(row, "Fit height appears in the multi-selection menu for image cards");
    row.click();
    await tick(10);

    assert.equal(fake.props("imgA00001").plexus.h, expectedHeight(400, 600));
    assert.equal(fake.props("imgB00002").plexus.h, 96);

    // One undo step reverts both writes together (one grouped transaction of 2 block updates)
    fake.calls.length = 0;
    await session.undo();
    assert.deepEqual(
      fake.calls.filter((c) => c[0] === "undo").map((c) => c[0]),
      ["undo", "undo"],
      "both image-card height updates are undone in a single undo step",
    );
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-7: border-only constants give a 280-wide card for 400x300 a height of round(278 * 0.75) + 2", () => {
  assert.equal(IMAGE_CARD_CHROME_X, 2);
  assert.equal(IMAGE_CARD_CHROME_Y, 2);
  assert.equal(IMAGE_CARD_MIN_W, 120);
  assert.equal(imageCardHeight(400, 300, 280), Math.round(278 * 0.75) + 2);
  assert.deepEqual(imageCardSize(400, 300, 280), { w: 280, h: Math.round(278 * 0.75) + 2 });
});

test("WO-7: tall pictures narrow to keep their shape at height 520, with a 120 width floor", () => {
  const phone = imageCardSize(1170, 2532, 280);
  const expectedPhoneW = Math.round((520 - 2) * (1170 / 2532) + 2); // 241
  assert.deepEqual(phone, { w: expectedPhoneW, h: 520 });
  assert.ok(phone.w < 280 && phone.w >= 120);
  // Picture shape inside the 1px border matches 1170 / 2532 to within 1 px.
  assert.ok(Math.abs((phone.w - 2) - (phone.h - 2) * (1170 / 2532)) <= 0.5);

  // Ultra-tall strip hits the 120 floor and clamps height at 520.
  assert.deepEqual(imageCardSize(100, 2000, 280), { w: 120, h: 520 });
  assert.deepEqual(imageCardSize(100, 1000, 280), { w: 120, h: 520 });

  // Short end (minimum height 96) is unchanged and stays full width.
  assert.deepEqual(imageCardSize(2000, 100, 280), { w: 280, h: 96 });
});

test("WO-7: mixed-shape stack keeps left edges equal and never overlaps (stackCards and planDroppedCards)", () => {
  const entries = [
    { string: "![](https://files.test/a.png)", w: 400, h: 300 },
    { string: "![](https://files.test/phone.png)", w: 1170, h: 2532 },
    { string: "![](https://files.test/strip.png)", w: 100, h: 2000 },
    { string: "![](https://files.test/unknown.png)" },
  ];
  const stacked = stackCards(entries, { x: 50, y: 100, defaultW: 280, defaultH: 160 });
  assert.deepEqual(stacked.map((c) => c.x), [50, 50, 50, 50], "all left edges align");
  assert.deepEqual(stacked.map((c) => c.w), [280, Math.round(518 * (1170 / 2532) + 2), 120, undefined]);
  assert.deepEqual(stacked.map((c) => c.h), [211, 520, 520, undefined]);
  for (let i = 1; i < stacked.length; i += 1) {
    const prev = stacked[i - 1];
    const prevH = prev.h ?? 160;
    assert.equal(stacked[i].y, prev.y + prevH + 24, `stacked card ${i} sits 24px below card ${i - 1}`);
  }

  const dropped = planDroppedCards(entries, {
    card: { w: 280, h: 160 },
    page: { w: 320, h: 240 },
    at: { x: 400, y: 300 },
  });
  const left = 400 - 280 / 2;
  assert.deepEqual(dropped.map((c) => c.x), [left, left, left, left], "dropped stack left edges align");
  assert.deepEqual(dropped.map((c) => c.w), [280, Math.round(518 * (1170 / 2532) + 2), 120, undefined]);
  assert.deepEqual(dropped.map((c) => c.h), [211, 520, 520, undefined]);
  for (let i = 1; i < dropped.length; i += 1) {
    const prev = dropped[i - 1];
    const prevH = prev.h ?? 160;
    assert.equal(dropped[i].y, prev.y + prevH + 24, `dropped card ${i} sits 24px below card ${i - 1}`);
  }
});

test("WO-7: Fit height returns { w, h } for a tall picture, only height otherwise, ignores hidden header height, and undoes in one step", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const itemsLayer = stub.document.createElement("div");
    const sectionsLayer = stub.document.createElement("div");
    stub.document.body.append(sectionsLayer, itemsLayer);
    const board = buildBoard(makePulled([
      { uid: "imgNorm01", string: "![](https://files.test/norm.png)", plexus: { ":x": 0, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "imgTall01", string: "![](https://files.test/phone.png)", plexus: { ":x": 320, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "imgFlr001", string: "![](https://files.test/strip.png)", plexus: { ":x": 640, ":y": 0, ":w": 280, ":h": 160 } },
    ]));
    const nat = new Map([
      ["![](https://files.test/norm.png)", { w: 400, h: 300 }],
      ["![](https://files.test/phone.png)", { w: 1170, h: 2532 }],
      ["![](https://files.test/strip.png)", { w: 100, h: 2000 }],
    ]);
    const host = {
      blockString: () => null,
      pullTree: () => [],
      pullBoard: () => null,
      pagePreview: () => ({ exists: false, blocks: [] }),
      renderString(el, text) {
        const img = stub.document.createElement("img");
        img.className = "rm-inline-img";
        const d = nat.get(text) || { w: 0, h: 0 };
        img.naturalWidth = d.w;
        img.naturalHeight = d.h;
        el.append(img);
      },
      unmount() {},
    };
    const idleQueue = [];
    const timers = { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } };
    const r = createItemRenderer({ doc: stub.document, itemsLayer, sectionsLayer, host, session: {}, timers });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 800 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });

    // Even if the stub header has a non-zero offsetHeight, detail view hides it (display:none) so it is not added.
    const normHeader = r.shellOf("imgNorm01").querySelector(".pxd-item__header");
    Object.defineProperty(normHeader, "offsetHeight", { value: 32, configurable: true });
    assert.equal(r.measureContent("imgNorm01"), 211, "non-tall picture returns only height (number), ignoring hidden header");
    assert.deepEqual(r.measureContent("imgTall01"), { w: Math.round(518 * (1170 / 2532) + 2), h: 520 }, "tall picture returns width and height");
    assert.deepEqual(r.measureContent("imgFlr001"), { w: 120, h: 520 }, "ultra-tall picture hits 120 floor");
    r.dispose();
  } finally {
    restore();
  }

  // End-to-end Fit height on a tall card changes both w and h in one undo step.
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "imgTall02", string: "![](https://files.test/phone.png)", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  fake.trackUndo = true;
  fake.clearLog();
  const f = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el) {
        const img = f.stub.document.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 1170;
        img.naturalHeight = 2532;
        el.append(img);
      },
    },
  });
  try {
    await f.flush();
    const shell = f.root.querySelector('[data-uid="imgTall02"]');
    f.stub.dispatch(shell, "contextmenu", { clientX: 60, clientY: 60 });
    const row = f.root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === "fit-height");
    assert.ok(row, "Fit height is in the card context menu");
    row.click();
    await tick(10);

    const expectedW = Math.round(518 * (1170 / 2532) + 2);
    assert.equal(fake.props("imgTall02").plexus.w, expectedW);
    assert.equal(fake.props("imgTall02").plexus.h, 520);

    fake.calls.length = 0;
    await session.undo();
    assert.deepEqual(
      fake.calls.filter((c) => c[0] === "undo").map((c) => c[0]),
      ["undo"],
      "width and height change reverts in one undo step",
    );
    assert.equal(fake.props("imgTall02").plexus.w, 280);
    assert.equal(fake.props("imgTall02").plexus.h, 160);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-7: CARD_MIME JSON payload is read strictly — only string and finite positive w/h survive", () => {
  const withExtra = parseDropPayload(clipboardData({
    [CARD_MIME]: JSON.stringify({
      string: "((imgTall01))",
      w: 400,
      h: 300,
      office: { format: "docx", url: "https://evil.test/a.docx" },
      uid: "spoofed01",
      into: "sect00001",
      x: 999,
    }),
  }));
  assert.deepEqual(withExtra, [{ string: "((imgTall01))", w: 400, h: 300 }]);
  assert.deepEqual(Object.keys(withExtra[0]).sort(), ["h", "string", "w"]);

  // Invalid, non-positive, non-finite, or one-sided w/h are dropped; extra keys still stripped.
  for (const bad of [
    { string: "((imgTall01))", w: -10, h: 300, office: {}, into: "s1" },
    { string: "((imgTall01))", w: 0, h: 300, uid: "u1", x: 12 },
    { string: "((imgTall01))", w: "400", h: 300, into: "s1" },
    { string: "((imgTall01))", w: 400, x: 5 },
    { string: "((imgTall01))", w: null, h: 300, office: "x" },
  ]) {
    const out = parseDropPayload(clipboardData({ [CARD_MIME]: JSON.stringify(bad) }));
    assert.deepEqual(out, [{ string: "((imgTall01))" }]);
    assert.deepEqual(Object.keys(out[0]), ["string"]);
  }
});

test("WO-7: lone picture cards carry pxd-item--lone-image and drop padding in detail view only; highlights, regions, mixed and expanded-kids cards keep padding", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const itemsLayer = stub.document.createElement("div");
    const sectionsLayer = stub.document.createElement("div");
    stub.document.body.append(sectionsLayer, itemsLayer);
    const strings = new Map([
      ["refImg001", "![](https://files.test/solo.png)"],
      ["refMix001", "Caption ![](https://files.test/mix.png)"],
      ["hlArea001", "selected figure\n![](https://files.test/hl.png) #h/orange"],
      ["regRef001", "{{[[diagram-region]]: {\"v\":1,\"owner\":\"plexus-diagram\",\"kind\":\"img\",\"src\":\"refImg001\",\"frac\":[0,0,0.5,0.5]}}}"],
    ]);
    const hlProps = {
      ":pdf-highlight": {
        ":type": "area",
        ":content": { ":image-id": "id1", ":text": "cap" },
        ":position": { ":boundingRect": { ":pageNumber": 1 } },
      },
      ":image-size": { "https://files.test/hl.png": { ":width": 200, ":height": 100 } },
    };
    const board = buildBoard(makePulled([
      { uid: "dirImg001", string: "![](https://files.test/dir.png)", plexus: { ":x": 0, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "blkImg001", string: "((refImg001))", plexus: { ":x": 320, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "blkKid001", string: "((refImg001))", plexus: { ":x": 640, ":y": 0, ":w": 280, ":h": 160, ":kids": true } },
      { uid: "blkMix001", string: "((refMix001))", plexus: { ":x": 0, ":y": 240, ":w": 280, ":h": 160 } },
      { uid: "notMix001", string: "Notes ![](https://files.test/n.png)", plexus: { ":x": 320, ":y": 240, ":w": 280, ":h": 160 } },
      { uid: "hlCard001", string: "((hlArea001))", plexus: { ":x": 640, ":y": 240, ":w": 280, ":h": 160 } },
      { uid: "rgCard001", string: "((regRef001))", plexus: { ":x": 960, ":y": 240, ":w": 280, ":h": 160 } },
    ]), {
      resolve: (uid) => strings.get(uid) || "",
      propsOf: (uid) => (uid === "hlArea001" ? { props: hlProps, string: strings.get(uid), pageTitle: "Doc.pdf" } : null),
    });
    const host = {
      blockString: (uid) => strings.get(uid) || null,
      pullTree: () => [],
      pullBoard: () => null,
      pagePreview: () => ({ exists: false, blocks: [] }),
      renderString(el, text) { el.textContent = text; },
      unmount() {},
    };
    const r = createItemRenderer({
      doc: stub.document,
      itemsLayer,
      sectionsLayer,
      host,
      session: {},
      timers: { idle: () => () => {}, later: () => () => {} },
    });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });

    assert.equal(r.shellOf("dirImg001").classList.contains("pxd-item--lone-image"), true);
    assert.equal(r.shellOf("blkImg001").classList.contains("pxd-item--lone-image"), true);
    assert.equal(r.shellOf("blkKid001").classList.contains("pxd-item--lone-image"), false, "expanded kids shows text beside the picture");
    assert.equal(r.shellOf("blkMix001").classList.contains("pxd-item--lone-image"), false);
    assert.equal(r.shellOf("notMix001").classList.contains("pxd-item--lone-image"), false);
    assert.equal(r.shellOf("hlCard001").classList.contains("pxd-item--lone-image"), false, "PDF highlight keeps padding");
    assert.equal(r.shellOf("rgCard001").classList.contains("pxd-item--lone-image"), false, "region card keeps padding");
    r.dispose();
  } finally {
    restore();
  }

  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const ruleIdx = css.indexOf(".pxd-root:not([data-pxd-lod=\"map\"]):not([data-pxd-lod=\"overview\"]) .pxd-item.pxd-item--card.pxd-item--lone-image");
  assert.ok(ruleIdx >= 0, "detail-view lone-image padding rule exists");
  const rule = css.slice(ruleIdx, css.indexOf("}", ruleIdx) + 1);
  assert.match(rule, /padding:\s*0;/);
  assert.match(rule, /border-radius:\s*7px;/);
  assert.doesNotMatch(rule, /:is\(|:has\(/, "no :is() or :has() in lone-image rule");
});

test("WO-8 #1: unsized lone-picture card auto-fits once on image load; skips existing, moved, resized, and explicitly sized cards; defers while dragging", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedPage({
    title: "Pictures",
    children: [
      { uid: "srcTall01", string: "![](https://files.test/tall-unindexed.png)" },
      { uid: "srcWide01", string: "![](https://files.test/wide-moved.png)" },
      { uid: "srcResz01", string: "![](https://files.test/resized.png)" },
      { uid: "srcExpl01", string: "![](https://files.test/explicit.png)" },
      { uid: "srcDrag01", string: "![](https://files.test/drag-deferred.png)" },
      { uid: "srcOld001", string: "![](https://files.test/old-existing.png)" },
    ],
  });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      // Pre-existing unsized lone-picture card on the board: opening must never write.
      { uid: "oldCard01", string: "((srcOld001))", props: { plexus: { x: 0, y: 0 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const imgsByText = new Map();
  const f = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el, text) {
        const img = f.stub.document.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 0;
        img.naturalHeight = 0;
        el.append(img);
        imgsByText.set(text, img);
      },
    },
  });
  // A card's content mounts in a later idle slice: tick and flush (bounded) until its picture is there.
  const imgOf = async (text) => {
    const t0 = Date.now();
    while (!imgsByText.has(text) && Date.now() - t0 < 5000) { await tick(5); await f.flush(); }
    return imgsByText.get(text);
  };
  // Waits on a condition (flushing frames and idle slices), bounded by real time so load cannot fail it.
  const until = async (ok, ms = 5000) => {
    const t0 = Date.now();
    while (!ok() && Date.now() - t0 < ms) { await tick(5); await f.flush(); }
  };
  try {
    await f.flush();
    fake.clearLog();

    // Pre-existing unsized lone-picture card loads: zero writes.
    const oldImg = await imgOf("![](https://files.test/old-existing.png)");
    assert.ok(oldImg);
    oldImg.naturalWidth = 400;
    oldImg.naturalHeight = 600;
    f.stub.dispatch(oldImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "existing card never auto-fits on board open");

    // Newly added unindexed lone-picture block-ref card (no w/h stored): fits once when img loads.
    const [tallUid] = await session.addRefCards([{ string: "((srcTall01))", x: 320, y: 0 }]);
    await f.flush();
    assert.equal(fake.props(tallUid).plexus.w, undefined);
    assert.equal(fake.props(tallUid).plexus.h, undefined);
    fake.clearLog();

    const tallImg = await imgOf("![](https://files.test/tall-unindexed.png)");
    assert.ok(tallImg);
    tallImg.naturalWidth = 1170;
    tallImg.naturalHeight = 2532;
    f.stub.dispatch(tallImg, "load");
    await f.flush();

    const expectedTall = imageCardSize(1170, 2532, 280);
    await until(() => f.root.querySelector(`[data-uid="${tallUid}"]`)?.style.height === `${expectedTall.h}px`);
    assert.equal(session.board.items.get(tallUid).w, expectedTall.w);
    assert.equal(session.board.items.get(tallUid).h, expectedTall.h);
    assert.equal(session.rects.get(tallUid).w, expectedTall.w);
    assert.equal(session.rects.get(tallUid).h, expectedTall.h);
    assert.equal(f.root.querySelector(`[data-uid="${tallUid}"]`).style.width, `${expectedTall.w}px`);
    assert.equal(f.root.querySelector(`[data-uid="${tallUid}"]`).style.height, `${expectedTall.h}px`);
    assert.equal(fake.writesLog().length, 0, "auto-fit never writes to Roam or adds a native undo entry");

    // Second load event on the same card writes nothing.
    f.stub.dispatch(tallImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "no write on repeat load");

    // Newly added unsized card moved before load: never auto-fits.
    const [movedUid] = await session.addRefCards([{ string: "((srcWide01))", x: 0, y: 240 }]);
    await f.flush();
    await session.commitMove([movedUid], 40, 10);
    await f.flush();
    fake.clearLog();
    const movedImg = await imgOf("![](https://files.test/wide-moved.png)");
    assert.ok(movedImg);
    movedImg.naturalWidth = 800;
    movedImg.naturalHeight = 400;
    f.stub.dispatch(movedImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "moved card is not auto-fitted");

    // Newly added unsized card resized before load: keeps user's size.
    const [resizedUid] = await session.addRefCards([{ string: "((srcResz01))", x: 320, y: 240 }]);
    await f.flush();
    await session.commitRects([{ uid: resizedUid, x: 320, y: 240, w: 340, h: 200 }]);
    await f.flush();
    fake.clearLog();
    const resizedImg = await imgOf("![](https://files.test/resized.png)");
    assert.ok(resizedImg);
    resizedImg.naturalWidth = 400;
    resizedImg.naturalHeight = 600;
    f.stub.dispatch(resizedImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "resized card keeps user size");
    assert.equal(fake.props(resizedUid).plexus.w, 340);
    assert.equal(fake.props(resizedUid).plexus.h, 200);

    // Card created with explicit w/h (e.g. from index): never auto-fits on load.
    const [explicitUid] = await session.addRefCards([{ string: "((srcExpl01))", x: 640, y: 240, w: 280, h: 160 }]);
    await f.flush();
    fake.clearLog();
    const explicitImg = await imgOf("![](https://files.test/explicit.png)");
    assert.ok(explicitImg);
    explicitImg.naturalWidth = 400;
    explicitImg.naturalHeight = 600;
    f.stub.dispatch(explicitImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "explicitly sized card is not overwritten");

    // Image loading while the user is dragging does not write during the drag, then fits once the gesture ends.
    const [dragUid] = await session.addRefCards([{ string: "((srcDrag01))", x: 0, y: 500 }]);
    await f.flush();
    await imgOf("![](https://files.test/drag-deferred.png)");
    fake.clearLog();
    // Start a canvas pan gesture (pointerdown on empty canvas).
    f.stub.dispatch(f.root, "pointerdown", { button: 0, pointerId: 1, clientX: 700, clientY: 500 });
    const dragImg = imgsByText.get("![](https://files.test/drag-deferred.png)");
    assert.ok(dragImg);
    dragImg.naturalWidth = 400;
    dragImg.naturalHeight = 300;
    f.stub.dispatch(dragImg, "load");
    await tick(10);
    assert.equal(fake.writesLog().length, 0, "never writes while gesturing/dragging");

    f.stub.dispatch(f.stub.document, "pointerup", { button: 0, pointerId: 1, clientX: 700, clientY: 500 });
    await until(() => session.board.items.get(dragUid).h === expectedHeight(400, 300));
    assert.equal(session.board.items.get(dragUid).h, expectedHeight(400, 300), "fits once after gesture ends");
    assert.equal(fake.writesLog().length, 0, "deferred auto-fit adds no Roam write");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-8 #5: lone-picture click selects without opening Roam lightbox, dblclick opens Plexus viewer, mixed card keeps Roam click, and Q ignores while Blueprint overlay is open", async () => {
  const f = mountFixture({
    extra: [
      { uid: "loneImg01", string: "![Mountain](https://files.test/mtn.png)", plexus: { ":x": 0, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "mixImg001", string: "Caption ![Inline](https://files.test/inline.png)", plexus: { ":x": 340, ":y": 0, ":w": 280, ":h": 160 } },
    ],
    hostOverrides: {
      renderString(el, text) {
        const m = /!\[([^\]]*)\]\(([^)]+)\)/.exec(text);
        if (m) {
          const img = f.stub.document.createElement("img");
          img.className = "rm-inline-img";
          img.src = m[2];
          img.alt = m[1];
          el.append(img);
        } else {
          el.textContent = text;
        }
      },
    },
  });
  try {
    await f.flush();
    const loneShell = f.root.querySelector('[data-uid="loneImg01"]');
    const loneImg = loneShell.querySelector("img");
    const mixShell = f.root.querySelector('[data-uid="mixImg001"]');
    const mixImg = mixShell.querySelector("img");
    assert.ok(loneShell.classList.contains("pxd-item--lone-image"));
    assert.equal(mixShell.classList.contains("pxd-item--lone-image"), false);

    let loneRoamClicks = 0;
    let mixRoamClicks = 0;
    loneImg.addEventListener("click", () => { loneRoamClicks += 1; });
    mixImg.addEventListener("click", () => { mixRoamClicks += 1; });

    // Plain click on lone-picture card: selects card, cancels pointerdown, does NOT reach Roam's img click, no move/create.
    f.session.mutations.length = 0;
    const downLone = f.stub.dispatch(loneImg, "pointerdown", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
    f.stub.dispatch(f.stub.document, "pointerup", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
    const clickLone = f.stub.dispatch(loneImg, "click", { button: 0, clientX: 60, clientY: 60 });
    f.stub.flushFrames();
    assert.equal(downLone.defaultPrevented, true, "pointerdown on lone-picture img is cancelled");
    assert.equal(clickLone.defaultPrevented, true, "click on lone-picture img is handled in capture phase");
    assert.equal(loneRoamClicks, 0, "Roam lightbox click handler never fires for a lone-picture card");
    assert.equal(loneShell.classList.contains("pxd-item--selected"), true, "lone-picture card is selected");
    assert.equal(f.session.mutations.length, 0, "plain click starts no drag and creates no phantom card");
    assert.equal(f.root.querySelector(".pxd-quicklook"), null);

    // Double-click on lone-picture card: opens Plexus picture viewer on that card, no edit or phantom card.
    f.stub.dispatch(loneImg, "dblclick", { button: 0, clientX: 60, clientY: 60 });
    const ql = f.root.querySelector(".pxd-quicklook");
    assert.ok(ql, "double-click opens Quick Look");
    assert.equal(ql.classList.contains("pxd-quicklook--image"), true);
    assert.equal(ql.querySelector(".pxd-ql__title").textContent, "Mountain");
    assert.equal(f.session.mutations.length, 0, "double-click creates no phantom card");
    assert.equal(loneShell.classList.contains("pxd-item--editing"), false);

    // Close Quick Look with Escape.
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    assert.equal(f.root.querySelector(".pxd-quicklook"), null);

    // Mixed card keeps Roam's click behaviour.
    const downMix = f.stub.dispatch(mixImg, "pointerdown", { button: 0, pointerId: 2, clientX: 400, clientY: 60 });
    f.stub.dispatch(f.stub.document, "pointerup", { button: 0, pointerId: 2, clientX: 400, clientY: 60 });
    f.stub.dispatch(mixImg, "click", { button: 0, clientX: 400, clientY: 60 });
    assert.equal(downMix.defaultPrevented, false, "mixed card img keeps native pointerdown");
    assert.equal(mixRoamClicks, 1, "mixed card img still delivers click to Roam lightbox");

    // While a Roam Blueprint overlay (lightbox) covers the board, pressing Q does nothing.
    const portal = f.stub.document.createElement("div");
    portal.className = "bp3-portal";
    const bpOverlay = f.stub.document.createElement("div");
    bpOverlay.className = "bp3-overlay bp3-overlay-open";
    const backdrop = f.stub.document.createElement("div");
    backdrop.className = "bp3-overlay-backdrop";
    bpOverlay.append(backdrop);
    portal.append(bpOverlay);
    f.stub.document.body.append(portal);

    f.stub.dispatch(f.root, "pointerenter");
    const qBlocked = f.stub.dispatch(f.stub.window, "keydown", { key: "q" });
    assert.equal(f.root.querySelector(".pxd-quicklook"), null, "Q does not open Quick Look under a Roam overlay");
    assert.equal(qBlocked.defaultPrevented, false, "Q is not swallowed while Roam overlay is open");

    // Closing the Roam overlay restores Q.
    bpOverlay.classList.remove("bp3-overlay-open");
    f.stub.dispatch(f.stub.window, "keydown", { key: "q" });
    assert.ok(f.root.querySelector(".pxd-quicklook"), "Q opens Quick Look once the Roam overlay closes");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-10b #4: small pictures use their own width (floor 120) across panel add, paste, drop, Fit height, and auto-fit; resized cards keep user width", async () => {
  // Pure model checks: 101x140 -> 120x166 (not 280x387); 180x120 -> 182x122; keepWidth preserves user width.
  assert.deepEqual(imageCardSize(101, 140, 280), { w: 120, h: Math.round(118 * (140 / 101) + 2) });
  assert.equal(imageCardHeight(101, 140, 280), 166);
  assert.deepEqual(imageCardSize(180, 120, 280), { w: 182, h: 122 });
  assert.deepEqual(imageCardSize(200, 40, 280), { w: 202, h: 96 });
  assert.deepEqual(imageCardSize(160, 800, 280), { w: 120, h: 520 });
  assert.deepEqual(imageCardSize(101, 140, 220, { keepWidth: true }), { w: 220, h: Math.round(218 * (140 / 101) + 2) });

  // Drop path (planDroppedCards) sizes small pictures cleanly.
  const dropped = planDroppedCards([
    { string: "![](https://files.test/icon.png)", w: 101, h: 140 },
    { string: "![](https://files.test/mid.png)", w: 180, h: 120 },
  ], { card: { w: 280, h: 160 }, page: { w: 320, h: 240 }, at: { x: 400, y: 300 } });
  assert.equal(dropped[0].w, 120);
  assert.equal(dropped[0].h, 166);
  assert.equal(dropped[1].w, 182);
  assert.equal(dropped[1].h, 122);

  // Panel add + paste paths.
  const f = mountFixture({
    hostOverrides: { blockString: (uid) => (uid === "smRef1" ? "![](https://files.test/icon.png)" : null) },
    viewOptions: { createImageBitmap: async () => ({ width: 101, height: 140, close() {} }) },
  });
  try {
    await f.flush();
    f.view.addBeside({ string: "((smRef1))", w: 101, h: 140 });
    const addCards = f.session.mutations.find((m) => m[0] === "addRefCards")[1];
    assert.equal(addCards[0].w, 120);
    assert.equal(addCards[0].h, 166);

    f.session.mutations.length = 0;
    f.stub.dispatch(f.root, "pointerenter");
    f.stub.dispatch(f.stub.document, "paste", { clipboardData: clipboardData({}, [{ type: "image/png", name: "icon.png" }]) });
    await tick(10);
    const pasted = f.session.mutations.find((m) => m[0] === "addRefCards")[1];
    assert.equal(pasted[0].w, 120);
    assert.equal(pasted[0].h, 166);
  } finally {
    f.view.dispose();
    f.restore();
  }

  // One-shot auto-fit sets both width and height for a small icon; Fit height shrinks an un-resized small card
  // and keeps the user's width on a resized card (both custom width != 280 and resized back to 280).
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedPage({
    title: "Icons",
    children: [{ uid: "srcIcon01", string: "![](https://files.test/icon.png)" }],
  });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "unresIcon", string: "![](https://files.test/icon-unres.png)", props: { plexus: { x: 0, y: 0, w: 280, h: 387 } } },
      { uid: "resIcon22", string: "![](https://files.test/icon-220.png)", props: { plexus: { x: 320, y: 0, w: 220, h: 160 } } },
      { uid: "resIcon28", string: "![](https://files.test/icon-280.png)", props: { plexus: { x: 600, y: 0, w: 120, h: 166 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const imgs = new Map();
  const g = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el, text) {
        const img = g.stub.document.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = text.includes("srcIcon01") || text === "![](https://files.test/icon.png)" ? 0 : 101;
        img.naturalHeight = img.naturalWidth ? 140 : 0;
        el.append(img);
        imgs.set(text, img);
      },
    },
  });
  try {
    await g.flush();

    // 1. One-shot auto-fit sets BOTH width (120) and height (166) on an unsized 101x140 card.
    const [autoUid] = await session.addRefCards([{ string: "((srcIcon01))", x: 0, y: 420 }]);
    await g.flush();
    const autoImg = imgs.get("![](https://files.test/icon.png)");
    autoImg.naturalWidth = 101;
    autoImg.naturalHeight = 140;
    g.stub.dispatch(autoImg, "load");
    await tick(10);
    assert.equal(session.board.items.get(autoUid).w, 120);
    assert.equal(session.board.items.get(autoUid).h, 166);

    // The fit lands in a later task: wait for its result (bounded) instead of a fixed 10 ms.
    const until = async (cond) => { for (let k = 0; k < 100 && !cond(); k += 1) await tick(5); };

    // 2. Fit height on an un-resized 280x387 small-icon card shrinks it to 120x166.
    const triggerFit = (uid) => {
      const shell = g.root.querySelector(`[data-uid="${uid}"]`);
      g.stub.dispatch(shell, "contextmenu", { clientX: 60, clientY: 60 });
      const row = g.root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === "fit-height");
      assert.ok(row);
      row.click();
    };
    triggerFit("unresIcon");
    await until(() => session.board.items.get("unresIcon").h === 166);
    assert.equal(session.board.items.get("unresIcon").w, 120);
    assert.equal(session.board.items.get("unresIcon").h, 166);

    // 3. Fit height on a card already at a user width (220) keeps width 220 and fits height to 304.
    triggerFit("resIcon22");
    await until(() => session.board.items.get("resIcon22").h === Math.round(218 * (140 / 101) + 2));
    assert.equal(session.board.items.get("resIcon22").w, 220);
    assert.equal(session.board.items.get("resIcon22").h, Math.round(218 * (140 / 101) + 2));

    // 4. Card explicitly resized by user to 280 via commitRects keeps width 280 on Fit height.
    await session.commitRects([{ uid: "resIcon28", x: 600, y: 0, w: 280, h: 166 }]);
    await g.flush();
    triggerFit("resIcon28");
    await until(() => session.board.items.get("resIcon28").h === Math.round(278 * (140 / 101) + 2));
    assert.equal(session.board.items.get("resIcon28").w, 280);
    assert.equal(session.board.items.get("resIcon28").h, Math.round(278 * (140 / 101) + 2));
  } finally {
    g.view.dispose();
    g.restore();
  }
});

test("WO-10b #5: addStringsBeside pans off-screen additions into the visible board area at the same zoom without changing selection", async () => {
  // Seed a row of 4 cards filling x = 0..1200 so a 5th add beside card 1 clears right to x >= 1224 (off-screen).
  const f = mountFixture({
    initialVp: { x: 40, y: 40, zoom: 0.8 },
    extra: [
      { uid: "rowCard02", string: "Two", plexus: { ":x": 304, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "rowCard03", string: "Three", plexus: { ":x": 608, ":y": 0, ":w": 280, ":h": 160 } },
      { uid: "rowCard04", string: "Four", plexus: { ":x": 912, ":y": 0, ":w": 280, ":h": 160 } },
    ],
  });
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);
    const before = { ...f.view.viewport() };

    // Add a 5th card beside cardAAAA1 -> clearRight pushes it past x = 1192 (off-screen right).
    f.view.addBeside("((picFifth))");
    const placed = f.session.mutations.find((m) => m[0] === "addRefCards")[1][0];
    assert.ok(placed.x >= 912 + 280, "5th card landed right of the existing row");

    const after = f.view.viewport();
    assert.equal(after.zoom, before.zoom, "pan only, zoom stays unchanged");
    assert.ok(after.x < before.x, "camera panned right to show the new card");
    // New card is fully inside the 800x560 visible board area.
    const leftScreen = placed.x * after.zoom + after.x;
    const rightScreen = (placed.x + DEFAULT_SIZES.card.w) * after.zoom + after.x;
    const topScreen = placed.y * after.zoom + after.y;
    const bottomScreen = (placed.y + DEFAULT_SIZES.card.h) * after.zoom + after.y;
    assert.ok(leftScreen >= 0 && rightScreen <= 800, `horizontally visible: ${leftScreen}..${rightScreen}`);
    assert.ok(topScreen >= 0 && bottomScreen <= 560, `vertically visible: ${topScreen}..${bottomScreen}`);
    assert.deepEqual(f.view.controller.getSelection().items, ["cardAAAA1"], "selection is left unchanged");
  } finally {
    f.view.dispose();
    f.restore();
  }

  // A card taller than the visible viewport at high zoom still pans only and keeps the exact same zoom.
  const tallView = mountFixture({
    initialVp: { x: 0, y: 0, zoom: 1.5 },
    hostOverrides: { blockString: (uid) => (uid === "tallPic1" ? "![](https://files.test/tall.png)" : null) },
  });
  try {
    await tallView.flush();
    tallView.view.controller.select(["cardAAAA1"]);
    tallView.view.addBeside({ string: "((tallPic1))", w: 400, h: 1200 });
    assert.equal(tallView.view.viewport().zoom, 1.5, "tall card larger than viewport still keeps zoom unchanged");
  } finally {
    tallView.view.dispose();
    tallView.restore();
  }

  // Adding a card that already lands fully inside the visible area does not move the camera.
  const g = mountFixture({ initialVp: { x: 0, y: -400, zoom: 1 } });
  try {
    await g.flush();
    g.view.controller.select([]);
    const steadyBefore = { ...g.view.viewport() };
    g.view.addBeside("((picCenter))");
    const steadyAfter = g.view.viewport();
    assert.deepEqual(steadyAfter, steadyBefore, "on-screen add does not move the camera");
  } finally {
    g.view.dispose();
    g.restore();
  }
});

test("WO-10b #6: one-shot image auto-fit adds no undo step; one undo removes the card and redo brings it back fitted", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedPage({
    title: "Pics",
    children: [{ uid: "srcSmall1", string: "![](https://files.test/small-icon.png)" }],
  });
  fake.seedBoard({ uid: "board0001", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const imgs = new Map();
  const f = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el, text) {
        const img = f.stub.document.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 0;
        img.naturalHeight = 0;
        el.append(img);
        imgs.set(text, img);
      },
    },
  });
  try {
    await f.flush();
    fake.clearLog();

    // 1. Add an unsized lone-picture card (1 Roam write / 1 undo step).
    const [uid] = await session.addRefCards([{ string: "((srcSmall1))", x: 100, y: 100 }]);
    await f.flush();
    assert.equal(fake.writesLog().length, 1, "add writes exactly once");
    fake.clearLog();

    // 2. Picture loads -> one-shot auto-fit sizes it in memory with ZERO Roam writes.
    const img = imgs.get("![](https://files.test/small-icon.png)");
    assert.ok(img);
    img.naturalWidth = 400;
    img.naturalHeight = 600;
    f.stub.dispatch(img, "load");
    await f.flush();
    assert.equal(session.board.items.get(uid).w, 280);
    assert.equal(session.board.items.get(uid).h, 419);
    assert.equal(fake.writesLog().length, 0, "auto-fit puts nothing on Roam's native undo stack");

    // 3. One undo removes the card completely (does not merely reset it to 280x160).
    await session.undo();
    assert.equal(session.board.items.has(uid), false, "one undo removes the card");

    // 4. Redo brings the card back at the fitted size.
    await session.redo();
    assert.equal(session.board.items.has(uid), true, "redo restores the card");
    assert.equal(session.board.items.get(uid).w, 280, "redo keeps fitted width");
    assert.equal(session.board.items.get(uid).h, 419, "redo keeps fitted height");

    // 5. Moving the auto-fitted card persists its fitted size in that single move step; undoing move keeps fitted size.
    fake.clearLog();
    await session.commitMove([uid], 50, 20);
    assert.equal(fake.writesLog().length, 1, "move is still a single write");
    assert.equal(fake.props(uid).plexus.h, 419, "move persists fitted height");
    await session.undo();
    assert.equal(session.board.items.get(uid).x, 100);
    assert.equal(session.board.items.get(uid).h, 419, "undoing move keeps fitted size");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("WO-10b #8: handleParseDrop uses payload.w and payload.h for a dragged PDF figure lacking bbox/image dims", async () => {
  const inserted = [];
  const doc = {
    sha256: "sha-fig",
    title: "Paper",
    blocks: {
      fig1: { id: "fig1", type: "figure", page: 2, image: { url: "https://files.test/fig1.png" } },
    },
    order: ["fig1"],
  };
  const store = {
    getParse: async () => doc,
    getImage: async () => null,
  };
  const session = {
    footnoteFormat: () => "inline",
    insertParsedCard: async (card) => { inserted.push(card); return { ok: true, uid: "dropFig1" }; },
  };
  const res = await handleParseDrop({
    payload: { sha256: "sha-fig", engine: "builtin", optsHash: "", kind: "figure", ids: ["fig1"], w: 400, h: 600 },
    store,
    session,
    point: { x: 100, y: 200 },
  });
  assert.equal(res.ok, true);
  assert.equal(inserted.length, 1);
  // Matches figureCopySize with { w: 400, h: 600 } (386, capped by FIGURE_COPY_IMAGE_CAP), not the 186 fallback.
  const expected = figureCopySize({ ...doc.blocks.fig1, w: 400, h: 600 }, doc);
  const fallback = figureCopySize(doc.blocks.fig1, doc);
  assert.notEqual(expected.h, fallback.h);
  assert.equal(inserted[0].w, expected.w);
  assert.equal(inserted[0].h, expected.h);
});

test("WO-16a #1: narrow lone-picture card keeps width through height resize, right drag, and Same size; other cards keep 200 px min", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedPage({
    title: "Pics",
    children: [{ uid: "srcRefImg", string: "![](https://files.test/sq150.png)" }],
  });
  fake.seedBoard({
    uid: "board0001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "imgNarrow", string: "![](https://files.test/small.png)", props: { plexus: { x: 0, y: 0, w: 120, h: 166 } } },
      { uid: "refNarrow", string: "((srcRefImg))", props: { plexus: { x: 200, y: 0, w: 152, h: 152 } } },
      { uid: "noteCard1", string: "Plain note", props: { plexus: { x: 400, y: 0, w: 280, h: 300 } } },
    ],
  });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const previews = [];
  let pendingCommit = Promise.resolve();
  const ctl = createInteractions({
    actions: {
      board: () => session.board,
      rects: () => session.rects,
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      size: () => ({ w: 900, h: 600 }),
      previewRects: (list) => { previews.push(list.map((r) => ({ ...r }))); },
      commitRects: (list) => { pendingCommit = session.commitRects(list); return pendingCommit; },
    },
  });

  const dragResize = async (uid, part, dx, dy) => {
    const r = session.rects.get(uid);
    previews.length = 0;
    const start = { x: r.x + r.w, y: r.y + r.h };
    ctl.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid, part } });
    const end = { x: start.x + dx, y: start.y + dy };
    ctl.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    ctl.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await pendingCommit;
    return previews[previews.length - 1]?.[0];
  };

  // 1. Height resize on 120px lone-picture card keeps width 120; undo restores exact prior size.
  const p1 = await dragResize("imgNarrow", "bottom", 0, 60);
  assert.equal(p1.w, 120, "height drag preview keeps 120px width");
  assert.equal(session.board.items.get("imgNarrow").w, 120, "commitRects keeps 120px width on height resize");
  assert.equal(session.board.items.get("imgNarrow").h, 226);
  await session.undo();
  assert.equal(session.board.items.get("imgNarrow").w, 120);
  assert.equal(session.board.items.get("imgNarrow").h, 166);

  // 2. Dragging right handle wider by 5px on 120px direct image card widens smoothly to 125 (not 200).
  const p2 = await dragResize("imgNarrow", "right", 5, 0);
  assert.equal(p2.w, 125, "right drag preview widens from 120 to 125 without jumping to 200");
  assert.equal(session.board.items.get("imgNarrow").w, 125, "commitRects stores 125");
  await session.undo();
  assert.equal(session.board.items.get("imgNarrow").w, 120);

  // 3. Dragging right handle wider by 5px on 152px ((uid)) lone-image card widens to 157 (not 200).
  const p3 = await dragResize("refNarrow", "right", 5, 0);
  assert.equal(p3.w, 157, "ref lone-image card right drag preview widens from 152 to 157");
  assert.equal(session.board.items.get("refNarrow").w, 157, "commitRects stores 157 for ref lone-image card");
  await session.undo();
  assert.equal(session.board.items.get("refNarrow").w, 152);

  // 4. Regular note card still enforces the 200px minimum width.
  const p4 = await dragResize("noteCard1", "right", -150, 0);
  assert.equal(p4.w, 200, "note card preview stops at 200px");
  assert.equal(session.board.items.get("noteCard1").w, 200, "note card commit stops at 200px");
  await session.undo();
  assert.equal(session.board.items.get("noteCard1").w, 280);

  // 5. Same size -> Height keeps narrow picture card's 120px width; one undo restores exact prior size.
  fake.clearLog();
  await session.sameSize(["imgNarrow", "noteCard1"], "noteCard1", "height");
  assert.equal(fake.writesLog().length, 1, "Same size -> Height is one write");
  assert.equal(session.board.items.get("imgNarrow").w, 120, "Same size -> Height keeps 120px width");
  assert.equal(session.board.items.get("imgNarrow").h, 300);
  await session.undo();
  assert.equal(session.board.items.get("imgNarrow").w, 120);
  assert.equal(session.board.items.get("imgNarrow").h, 166);

  // 6. Same size -> Width from narrow picture card still clamps regular note card to 200px, while lone-image ref can match 120px.
  await session.sameSize(["imgNarrow", "noteCard1", "refNarrow"], "imgNarrow", "width");
  assert.equal(session.board.items.get("noteCard1").w, 200, "non-image card keeps 200px minimum in Same size");
  assert.equal(session.board.items.get("refNarrow").w, 120, "lone-image ref card can narrow to 120px in Same size");
  await session.undo();
  assert.equal(session.board.items.get("noteCard1").w, 280);
  assert.equal(session.board.items.get("refNarrow").w, 152);
});

test("WO-16a #2: Fit height and Reset size + undo preserve auto-fitted narrow picture card width", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedPage({
    title: "Pics",
    children: [{ uid: "srcSq1", string: "![](https://files.test/sq.png)" }],
  });
  fake.seedBoard({ uid: "board0001", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const imgs = new Map();
  const f = mountFixture({
    session,
    hostOverrides: {
      blockString: (uid) => host.blockString(uid),
      renderString(el, text) {
        const img = f.stub.document.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 0;
        img.naturalHeight = 0;
        el.append(img);
        imgs.set(text, img);
      },
    },
  });
  try {
    await f.flush();
    const [uid] = await session.addRefCards([{ string: "((srcSq1))", x: 100, y: 100 }]);
    await f.flush();
    const img = imgs.get("![](https://files.test/sq.png)");
    assert.ok(img);

    // One-shot auto-fit sizes 150x150 picture to 152x152 in memory (no stored w/h).
    img.naturalWidth = 150;
    img.naturalHeight = 150;
    f.stub.dispatch(img, "load");
    await f.flush();
    assert.equal(session.board.items.get(uid).w, 152);
    assert.equal(session.board.items.get(uid).h, 152);
    assert.equal(fake.props(uid).plexus.w, undefined);
    assert.equal(fake.props(uid).plexus.h, undefined);

    // (a) Target picture changes to 150x220 -> Fit height writes both w and h (keeps 152, does not snap to 280).
    img.naturalHeight = 220;
    fake.clearLog();
    f.view.controller.handle({ type: "dblclick", button: 0, screen: { x: 0, y: 0 }, world: { x: 0, y: 0 }, target: { kind: "grip", uid, part: "bottom" } });
    await f.flush();
    assert.equal(fake.writesLog().length, 1, "Fit height is one write");
    assert.equal(session.board.items.get(uid).w, 152, "Fit height keeps auto-fitted width 152");
    assert.equal(session.board.items.get(uid).h, 222);
    assert.equal(fake.props(uid).plexus.w, 152, "Roam props persist width alongside height");
    await session.undo();
    await f.flush();
    assert.equal(session.board.items.get(uid).w, 152, "undo after Fit height restores 152 width");
    assert.equal(session.board.items.get(uid).h, 152, "undo after Fit height restores 152 height");

    // (b) Reset size -> 280x160 in one write; Cmd+Z undo returns exact prior auto-fitted size 152x152.
    fake.clearLog();
    await session.resetSize([uid]);
    await f.flush();
    assert.equal(fake.writesLog().length, 1, "Reset size is one write");
    assert.equal(session.board.items.get(uid).w, 280);
    assert.equal(session.board.items.get(uid).h, 160);
    await session.undo();
    await f.flush();
    assert.equal(session.board.items.get(uid).w, 152, "undo after Reset size restores exact prior fitted width 152");
    assert.equal(session.board.items.get(uid).h, 152, "undo after Reset size restores exact prior fitted height 152");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
