// WO-4: image cards land at the picture's own shape, stack without overlap,
// and Fit height sizes existing lone-image cards (single and multi-selection) in one undo step.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { DEFAULT_SIZES } from "../src/model/schema.js";
import { buildPartsIndex } from "../src/model/parts-search.js";
import { figureCopySize } from "../src/model/pdf-pin.js";
import { CARD_MIME, parseDropPayload } from "../src/model/drop.js";
import { createParseActions } from "../src/view/parse-actions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView, planDroppedCards } from "../src/view/board-view.js";
import { createItemRenderer } from "../src/view/cards.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const CHROME_X = 26;
const CHROME_Y = 22;
const INNER_W = DEFAULT_SIZES.card.w - CHROME_X; // 254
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

function mountFixture({ extra = [], hostOverrides = {}, viewOptions = {}, settings = {}, session: givenSession = null } = {}) {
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
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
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
    assert.equal(tallAdds[0][1][0].h, expectedHeight(400, 600)); // 403
    assert.equal(tallAdds[0][1][0].h, Math.round(INNER_W * (600 / 400) + CHROME_Y));

    f.session.mutations.length = 0;
    f.stub.dispatch(f.stub.document, "paste", { clipboardData: clipboardData({}, [{ type: "image/png", name: "wide.png" }]) });
    await tick(10);
    const wideAdds = f.session.mutations.filter((m) => m[0] === "addRefCards");
    assert.equal(wideAdds.length, 1);
    assert.equal(wideAdds[0][1][0].w, 280);
    assert.equal(wideAdds[0][1][0].h, expectedHeight(800, 400)); // 149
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
    ["tall.png", { width: 400, height: 600 }],   // h = 403
    ["square.png", { width: 500, height: 500 }], // h = 276
    ["wide.png", { width: 1600, height: 900 }],  // h = 165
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
  fake.clearLog();

  const nat = new Map([
    ["![](https://files.test/a.png)", { w: 400, h: 600 }],  // h = 403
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
