import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { DEFAULT_SIZES } from "../src/model/schema.js";
import { mountBoardView, planDroppedCards } from "../src/view/board-view.js";
import { CARD_MIME, createPanel } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag, onPanelDragEnd, panelDrag, panelGrab } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });

test("E6: the drop lands the first card under the grab point; the rest keep their stack below it", () => {
  const card = { w: 300, h: 120 };
  const plain = planDroppedCards([{ string: "((aaaaaaaaa))" }, { string: "((bbbbbbbbb))" }], { card, at: { x: 1000, y: 500 } });
  assert.deepEqual(plain.map(({ x, y }) => [x, y]), [[850, 440], [850, 584]], "no grab: centred, as before");
  const grabbed = planDroppedCards([{ string: "((aaaaaaaaa))" }, { string: "((bbbbbbbbb))" }], { card, at: { x: 1000, y: 500 }, grab: { fx: 0.25, fy: 0.18 } });
  assert.equal(grabbed[0].x, 1000 - 300 * 0.25);
  assert.equal(grabbed[0].y, 500 - 120 * 0.18);
  assert.equal(grabbed[1].y - grabbed[0].y, 120 + 24);
  assert.equal(grabbed[1].x, grabbed[0].x);
});

test("E6: the drag state keeps the row's string, title, kind, size and grab; the end tells listeners once", () => {
  const ends = [];
  const off = onPanelDragEnd((why) => ends.push(why));
  try {
    assert.deepEqual(panelGrab({ pointerX: 10, rowLeft: 0, rowWidth: 200 }), { fx: 0.12, fy: 0.18 }, "kept off the edge");
    assert.deepEqual(panelGrab({ pointerX: 100, rowLeft: 0, rowWidth: 200 }), { fx: 0.5, fy: 0.18 });
    beginPanelDrag({ string: "[[Alpha]]", title: "  Alpha\n page ", kind: "page", size: { w: 0, h: 5 }, grab: { fx: 0.3, fy: 0.2 }, from: { left: 1, top: 2, width: 200, height: 30 } });
    const d = panelDrag();
    assert.equal(d.string, "[[Alpha]]");
    assert.equal(d.title, "Alpha page");
    assert.equal(d.size, null, "a size with no width is the board default");
    assert.deepEqual(d.grab, { fx: 0.3, fy: 0.2 });
    endPanelDrag("drop");
    endPanelDrag("dragend");
    assert.equal(panelDrag(), null);
    assert.deepEqual(ends, ["drop"]);
  } finally {
    off();
    endPanelDrag();
  }
});

function mount({ children = [] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 0.5 }));
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const mutations = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards(list) { mutations.push(["addRefCards", list]); return Promise.resolve(["n1"]); },
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (u) => `((${u}))`,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view, mutations };
}

const section = {
  ":block/uid": "sectA0001",
  ":block/string": "Section A",
  ":block/order": 0,
  ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 1200, ":h": 800 } },
  ":block/children": [],
};

test("E6: a panel row over the board shows a card-shaped ghost at landing size and board zoom; the section it lands in lights", () => {
  const f = mount({ children: [section] });
  try {
    const { w, h } = DEFAULT_SIZES.card;
    beginPanelDrag({ string: "((aaaaaaaaa))", title: "Alpha block", kind: "block", grab: { fx: 0.5, fy: 0.18 } });
    // Board zoom 0.5: client (100, 80) is world (200, 160), inside the section.
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    assert.ok(ghost, "the ghost is drawn from dragover");
    assert.ok(ghost.classList.contains("pxd-ghost--panel"));
    assert.equal(ghost.style.width, `${w}px`, "landing width");
    assert.equal(ghost.style.height, `${h}px`, "landing height");
    assert.equal(ghost.querySelector(".pxd-ghost__text").textContent, "Alpha block");
    assert.ok(ghost.querySelector(".pxd-ghost__icon.bp3-icon-paragraph"), "the kind icon");
    const shell = f.view.root.querySelector('[data-uid="sectA0001"]');
    assert.ok(shell.hasAttribute("data-pxd-hover") || shell.classList.contains("pxd-item--drop"), "the section takes the drop highlight");

    // A second dragover moves the same ghost (no new node).
    f.stub.dispatch(f.view.root, "dragover", { clientX: 120, clientY: 90, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelectorAll(".pxd-ghost").length, 1);

    // Leaving the board hides the ghost at once and the section lets go.
    f.stub.dispatch(f.view.root, "dragleave", { relatedTarget: null });
    assert.ok(ghost.classList.contains("pxd-ghost--away"));
    assert.equal(shell.hasAttribute("data-pxd-hover") || shell.classList.contains("pxd-item--drop"), false);

    // Back over the board, then the drop: one card under the grab point; the ghost lands and goes.
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(ghost.classList.contains("pxd-ghost--away"), false);
    f.stub.dispatch(f.view.root, "drop", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "((aaaaaaaaa))", "text/plain": "((aaaaaaaaa))" }) });
    const [, list] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(list.length, 1);
    assert.equal(list[0].x, 200 - w * 0.5);
    assert.equal(list[0].y, 160 - h * 0.18);
    assert.equal(panelDrag(), null, "state cleared on drop");
    assert.ok(ghost.classList.contains("pxd-ghost--land"));
    f.stub.flushTimers();
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false, "nothing left behind");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("E6: Escape (dragend with no drop) removes the ghost; other drags and dispose leave nothing", () => {
  const f = mount();
  try {
    beginPanelDrag({ string: "[[Beta]]", title: "Beta", kind: "page" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    assert.ok(ghost);
    endPanelDrag("dragend");
    assert.ok(ghost.classList.contains("pxd-ghost--cancel"));
    f.stub.flushTimers();
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false);

    // A drag that is not a panel row (files, Roam blocks) draws no ghost, even with stale state.
    beginPanelDrag({ string: "x", title: "x" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ "roam/block-uid-list": "aaaaaaaaa" }) });
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false);
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.ok(f.view.root.querySelector(".pxd-ghost"));
    f.view.dispose();
    const left = f.stub.document.querySelector(".pxd-ghost--panel");
    assert.ok(!left || left.classList.contains("pxd-ghost--cancel"), "dispose cancels the ghost");
  } finally {
    endPanelDrag();
    try { f.view.dispose(); } catch { /* done */ }
    f.restore();
  }
});

test("E6: every panel card row (results, PDF text hits, journal) records the drag, hides the native drag image, and clears on dragend", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({
    doc: stub.document, root,
    host: { librarySearch: () => ({ rows: [{ string: "((blk0000001))", text: "Block hit", kind: "block", label: "in Notes" }], queries: [] }) },
    timers: { later: () => () => {}, frame: () => () => {} },
    on: {
      loadTypes: () => ["pdf"],
      searchParts: async () => [],
      searchPdfText: () => [{ url: "https://x.test/a.pdf", pdfUid: "pdf0000001", page: 2, title: "Paper A", snippet: { before: "a ", hit: "diagram", after: " b" } }],
      now: () => new Date(2026, 9, 6).getTime(),
      loadJournal: () => ({ rows: [{ uid: "jrn0000001", string: "((jrn0000001))", text: "Journal line" }] }),
    },
  });
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const drag = (row) => {
    const images = [];
    stub.dispatch(row, "dragstart", {
      clientX: 10, clientY: 10,
      dataTransfer: { setData() {}, setDragImage: (img) => images.push(img), effectAllowed: "" },
    });
    const seen = panelDrag() && { string: panelDrag().string, kind: panelDrag().kind };
    stub.dispatch(row, "dragend", {});
    return { seen, images: images.length, after: panelDrag() };
  };
  try {
    panel.open("search");
    const input = root.querySelector(".pxd-panel__input");
    input.value = "diagram";
    stub.dispatch(input, "keydown", { key: "Enter" });
    await tick();
    const block = root.querySelectorAll(".pxd-panel__row").find((r) => !r.classList.contains("pxd-panel__row--pdftext"));
    const pdf = root.querySelector(".pxd-panel__row--pdftext");
    assert.ok(block && pdf, "a result row and a PDF text row");
    assert.deepEqual(drag(block), { seen: { string: "((blk0000001))", kind: "block" }, images: 1, after: null });
    assert.deepEqual(drag(pdf), { seen: { string: "((pdf0000001))", kind: "pdf" }, images: 1, after: null });
    panel.open("journal");
    await tick();
    assert.deepEqual(drag(root.querySelector(".pxd-journal__row")), { seen: { string: "((jrn0000001))", kind: "block" }, images: 1, after: null });
  } finally {
    endPanelDrag();
    panel.dispose();
    restore();
  }
});

test("E6: the ghost CSS hides off the board at once and uses theme tokens only", () => {
  const css = readFileSync(new URL("../src/css/panel-drag.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-ghost--away \{\s*opacity: 0;\s*transition: none;/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i);
  assert.doesNotMatch(css, /pxd-atlas/);
});

// Fix BC should-fix 7: build.mjs joins src/css/*.css in name order, so panel-drag.css comes before text-layer.css.
// Specificity, then order, decides each property the two files both set on the panel ghost.
function cascadeWinner(files, classes, inner, prop) {
  let best = null;
  files.forEach((css, fileIndex) => {
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    let ruleIndex = 0;
    while ((m = re.exec(css))) {
      ruleIndex += 1;
      const decl = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+)`).exec(m[2]);
      if (!decl) continue;
      for (const raw of m[1].replace(/\/\*[\s\S]*?\*\//g, "").split(",")) {
        const sel = raw.trim();
        if (!sel || sel.includes(":")) continue;
        const parts = sel.split(/\s+/);
        const last = parts[parts.length - 1];
        const lastClasses = last.split(".").filter(Boolean);
        if (inner) {
          if (lastClasses.join(".") !== inner) continue;
          const host = parts[parts.length - 2] || "";
          if (!host.split(".").filter(Boolean).every((c) => classes.includes(c))) continue;
        } else if (!lastClasses.every((c) => classes.includes(c))) continue;
        if (!parts.slice(0, inner ? -2 : -1).every((p) => p === ".pxd-root" || p === ".pxd-root.pxd-root--motion-off")) continue;
        if (parts.some((p) => p.includes("motion-off"))) continue;
        const spec = (sel.match(/\./g) || []).length;
        const key = [spec, fileIndex, ruleIndex];
        if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] >= best.key[2])))) {
          best = { key, value: decl[1].trim(), sel };
        }
      }
    }
  });
  return best?.value ?? null;
}

test("Fix BC should-fix 7: the panel ghost fades out on land and cancel, dims when blocked, and lays its icon beside the title", () => {
  const read = (name) => readFileSync(new URL(`../src/css/${name}`, import.meta.url), "utf8");
  const files = ["panel-drag.css", "text-layer.css"].sort().map(read);
  const ghost = ["pxd-item", "pxd-ghost", "pxd-ghost--panel"];
  assert.equal(cascadeWinner(files, ghost, null, "opacity"), ".78");
  assert.equal(cascadeWinner(files, [...ghost, "pxd-ghost--land"], null, "opacity"), "0");
  assert.equal(cascadeWinner(files, [...ghost, "pxd-ghost--cancel"], null, "opacity"), "0");
  assert.equal(cascadeWinner(files, [...ghost, "pxd-ghost--blocked"], null, "opacity"), ".45");
  assert.equal(cascadeWinner(files, ghost, "pxd-ghost__body", "flex-direction"), "row");
});

// Fix BC E6 note: a day change (or search) that re-renders the rows mid-drag, and a dispose mid-drag, clear the drag.

function journalPanel(rowsFor) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({
    doc: stub.document, root, host: {},
    timers: { later: () => () => {}, frame: () => () => {} },
    on: { now: () => new Date(2026, 9, 6).getTime(), loadJournal: (day) => ({ rows: rowsFor(day) }) },
  });
  return { stub, restore, root, panel };
}
const dayRows = (tag) => Array.from({ length: 30 }, (_, i) => ({ uid: `${tag}${String(i).padStart(7, "0")}`, string: `((${tag}${i}))`, text: `${tag} ${i}` }));
const dragStart = (row) => row.dispatchEvent({
  type: "dragstart", clientX: 10, clientY: 10,
  dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: "" },
});

test("Fix BC E6 note: rows re-rendered mid-drag keep the dragged row's dragend, which clears the drag", async () => {
  let n = 0;
  const f = journalPanel(() => dayRows(`d${(n += 1)}`));
  try {
    f.panel.open("journal");
    await Promise.resolve(); await Promise.resolve();
    const row = f.root.querySelector(".pxd-journal__row");
    dragStart(row);
    assert.ok(panelDrag(), "the drag is recorded");
    // Two day changes re-render the list: more than 128 row listeners, so the gone rows are released.
    // R7 L2: a day changes by a click on it in the calendar (the day stepper is gone).
    const dayCell = (key) => f.root.querySelectorAll(".pxd-lcal__day").find((c) => c.dataset.key === key);
    dayCell("2026-10-07").click();
    await Promise.resolve(); await Promise.resolve();
    dayCell("2026-10-08").click();
    await Promise.resolve(); await Promise.resolve();
    assert.equal(f.root.querySelector(".pxd-journal__row") === row, false, "the dragged row is gone");
    row.dispatchEvent({ type: "dragend" });
    assert.equal(panelDrag(), null, "its dragend still ends the drag");
  } finally {
    endPanelDrag();
    f.panel.dispose();
    f.restore();
  }
});

test("Fix BC E6 note: disposing the panel mid-drag ends its drag with cancel; another panel's drag is left alone", async () => {
  const f = journalPanel(() => dayRows("x"));
  const ends = [];
  const off = onPanelDragEnd((why) => ends.push(why));
  try {
    f.panel.open("journal");
    await Promise.resolve(); await Promise.resolve();
    dragStart(f.root.querySelector(".pxd-journal__row"));
    assert.ok(panelDrag());
    f.panel.dispose();
    assert.equal(panelDrag(), null);
    assert.deepEqual(ends, ["cancel"]);

    const g = journalPanel(() => dayRows("y"));
    try {
      beginPanelDrag({ string: "[[Other]]", title: "Other" });
      g.panel.dispose();
      assert.ok(panelDrag(), "a drag this panel did not start stays");
    } finally { g.restore(); }
  } finally {
    off();
    endPanelDrag();
    f.restore();
  }
});

test("Fix R3 must-fix 7: a panel drag released over the Add panel (ghost hidden) cancels and makes no card", () => {
  const f = mount({ children: [section] });
  try {
    const pane = f.stub.document.createElement("div");
    pane.className = "pxd-panel";
    const row = f.stub.document.createElement("div");
    pane.append(row);
    f.view.root.append(pane);
    beginPanelDrag({ string: "((aaaaaaaaa))", title: "Alpha block", kind: "block", grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    assert.ok(ghost);
    const over = f.stub.dispatch(row, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(over.defaultPrevented, false, "over the panel the board does not accept the drop");
    f.stub.dispatch(row, "drop", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "((aaaaaaaaa))", "text/plain": "((aaaaaaaaa))" }) });
    assert.equal(f.mutations.filter((m) => m[0] === "addRefCards").length, 0, "no card");
    assert.equal(panelDrag(), null, "the drag ended");
    assert.ok(ghost.classList.contains("pxd-ghost--cancel"), "the ghost cancels");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("Fix R3 live L1: the section under a panel drag is drawn as a drop target, with theme tokens", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => m[1].split(",").map((x) => x.trim()).includes(".pxd-section[data-pxd-hover]"));
  assert.ok(rule, "a rule for the hovered section");
  const sels = rule[1].split(",").map((x) => x.trim());
  assert.ok(sels.includes(".pxd-section.pxd-item--drop"), "and the class setHover uses without gesture jobs");
  assert.match(rule[2], /border-color:\s*var\(--pxd-accent\)/);
  assert.match(rule[2], /box-shadow:[^;]*var\(--pxd-accent-soft\)/);
  assert.doesNotMatch(rule[2], /#[0-9a-f]{3,8}\b|rgb/i, "no fixed colour: tokens only");
});
