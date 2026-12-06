// WS12. Static plain-text table cards on big boards (fastTableCards), and bg:shells chunks on a non-virtual board
// that touch only their own shells.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer, staticTableRows, STATIC_TABLE_COLS, STATIC_TABLE_ROWS } from "../src/view/cards.js";
import { resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});

// A row of plain cells: the row block is column 1, its one child column 2, and so on.
const row = (prefix, order, cells) => {
  let node = null;
  for (let c = cells.length - 1; c >= 0; c -= 1) {
    node = blk(`${prefix}c${c}`.padEnd(9, "x").slice(0, 9), cells[c], {}, 0, node ? [node] : []);
  }
  node[":block/order"] = order;
  return node;
};
const plainRows = (prefix) => [
  row(`${prefix}a`, 0, ["Name", "Dose", "Result"]),
  row(`${prefix}b`, 1, ["Sample 1 (Simulated)", "0.5%", "≤ 10 → pass"]),
  row(`${prefix}c`, 2, ["Sample 2", "1,200 × 3", "fail"]),
];

const fillers = (n) => Array.from({ length: n }, (_, i) => blk(
  `fill${String(i).padStart(5, "0")}`,
  `Filler ${i}`,
  { ":x": 40000 + (i % 40) * 300, ":y": 40000 + Math.floor(i / 40) * 200, ":w": 200, ":h": 120 },
  i + 10,
));

function harness(children, { hostOverrides = {}, settings = null, big = true } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const calls = [];
  const pulls = [];
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock(el, uid) { calls.push(uid); el.dataset.rendered = uid; },
    unmount() {},
    blockString: () => null,
    pullTree: (...args) => { pulls.push(args); return []; },
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
    ...hostOverrides,
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idleQueue = [];
  const r = createItemRenderer({
    doc,
    host,
    session: {},
    itemsLayer,
    sectionsLayer,
    ...(settings ? { settings } : {}),
    timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later(fn) { fn(); return () => {}; } },
  });
  const raw = {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [...children, ...(big ? fillers(410) : [])],
  };
  const board = buildBoard(raw);
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 200) idleQueue.shift()({ timeRemaining: () => 20, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -1000, y: -1000, w: 4000, h: 4000 }, zoom: 1, tier: "detail" });
  flush();
  return { stub, r, calls, pulls, board, flush, done() { r.dispose(); restore(); } };
}

const TABLE_CARD = { ":x": 0, ":y": 0, ":w": 480, ":h": 260 };

test("staticTableRows reads a plain table as rows of cells and refuses markup, row spans, empty and oversized tables", () => {
  const rows = staticTableRows(plainRows("t"));
  assert.deepEqual(rows.map((cells) => cells.map((c) => c.string)), [
    ["Name", "Dose", "Result"],
    ["Sample 1 (Simulated)", "0.5%", "≤ 10 → pass"],
    ["Sample 2", "1,200 × 3", "fail"],
  ]);
  assert.ok(rows.every((cells) => cells.every((c) => typeof c.uid === "string" && c.uid.length === 9)));
  // Order is :block/order, not array order.
  const shuffled = plainRows("s");
  assert.deepEqual(staticTableRows([shuffled[2], shuffled[0], shuffled[1]])[0].map((c) => c.string), ["Name", "Dose", "Result"]);
  // Plain pull shape (uid / string / children) reads the same.
  assert.deepEqual(staticTableRows([{ uid: "u1", string: "a", children: [{ uid: "u2", string: "b" }] }]), [[{ uid: "u1", string: "a" }, { uid: "u2", string: "b" }]]);
  for (const bad of ["[[Page]]", "((abcdefghi))", "{{[[TODO]]}}", "#tag", "**bold**", "![](x.png)", "https://x.test", "a:: b"]) {
    assert.equal(staticTableRows([row("m", 0, ["ok", bad])]), null, bad);
  }
  const span = row("p", 0, ["a"]);
  span[":block/children"] = [blk("spankid01", "b", {}, 0), blk("spankid02", "c", {}, 1)];
  assert.equal(staticTableRows([span]), null);
  assert.equal(staticTableRows([]), null);
  assert.equal(staticTableRows(null), null);
  assert.equal(staticTableRows([row("w", 0, Array.from({ length: STATIC_TABLE_COLS + 1 }, (_, i) => `c${i}`))]), null);
  assert.equal(staticTableRows(Array.from({ length: STATIC_TABLE_ROWS + 1 }, (_, i) => row(`r${i}`, i, ["x"]))), null);
});

test("a plain table card on a big board draws a static table with no renderBlock", () => {
  const h = harness([blk("table0001", "{{[[table]]}}", TABLE_CARD, 0, plainRows("t"))]);
  try {
    const shell = h.r.shellOf("table0001");
    assert.ok(shell, "table shell");
    assert.equal(shell.classList.contains("pxd-item--roam-table"), true);
    const stat = shell.querySelector(".pxd-roam-table--static");
    assert.ok(stat, "static table host");
    assert.equal(stat.classList.contains("pxd-roam-table"), true);
    assert.equal(stat.getAttribute("data-pxd-table"), "table0001");
    assert.equal(stat.getAttribute("data-pxd-table-uid"), "table0001");
    assert.equal(stat.querySelector(".pxd-rs__live"), null);
    assert.deepEqual(h.calls, []);
    const wrap = stat.querySelector(".rm-table");
    assert.equal(wrap?.tagName, "DIV", "Roam .rm-table wrapper div");
    assert.ok(wrap?.querySelector("table"), "table nested inside .rm-table");
    const tds = stat.querySelectorAll(".rm-table td");
    assert.equal(tds.length, 9);
    assert.ok(tds[0].querySelector(".rm-table__cell"), "Roam .rm-table__cell wrapper");
    assert.equal(tds[0].textContent, "Name");
    assert.equal(tds[4].textContent, "0.5%");
    assert.equal(tds[5].getAttribute("data-row"), "1");
    assert.equal(tds[5].getAttribute("data-col"), "2");
    assert.equal(tds[5].textContent, "≤ 10 → pass");
  } finally {
    h.done();
  }
});

test("a caption table card stays static and keeps its caption", () => {
  const h = harness([blk("capcard01", "Table 1. Doses", TABLE_CARD, 0, [blk("captab001", "{{[[table]]}}", {}, 0, plainRows("c"))])]);
  try {
    const shell = h.r.shellOf("capcard01");
    assert.ok(shell.querySelector(".pxd-roam-table--static"));
    assert.equal(shell.querySelector(".pxd-roam-table--static").getAttribute("data-pxd-table"), "captab001");
    assert.deepEqual(h.calls, []);
    assert.match(shell.querySelector(".pxd-item__header")?.textContent || "", /Table 1\. Doses/);
  } finally {
    h.done();
  }
});

test("a table with Roam markup, a small board, or fastTableCards off keeps the live Roam table", () => {
  const marked = harness([blk("table0002", "{{[[table]]}}", TABLE_CARD, 0, [row("k", 0, ["a", "[[Page]]"])])]);
  try {
    const shell = marked.r.shellOf("table0002");
    assert.equal(shell.querySelector(".pxd-roam-table--static"), null);
    assert.ok(shell.querySelector(".pxd-roam-table .pxd-rs__live"));
    assert.deepEqual(marked.calls, ["table0002"]);
  } finally {
    marked.done();
  }
  const small = harness([blk("table0003", "{{[[table]]}}", TABLE_CARD, 0, plainRows("q"))], { big: false });
  try {
    assert.equal(small.r.shellOf("table0003").querySelector(".pxd-roam-table--static"), null);
    assert.deepEqual(small.calls, ["table0003"]);
  } finally {
    small.done();
  }
  const off = harness([blk("table0004", "{{[[table]]}}", TABLE_CARD, 0, plainRows("o"))], {
    settings: { "speed-flags": JSON.stringify({ fastTableCards: false }) },
  });
  try {
    assert.equal(off.r.shellOf("table0004").querySelector(".pxd-roam-table--static"), null);
    assert.deepEqual(off.calls, ["table0004"]);
  } finally {
    off.done();
  }
  const empty = harness([blk("table0005", "{{[[table]]}}", TABLE_CARD, 0, [])]);
  try {
    assert.equal(empty.r.shellOf("table0005").querySelector(".pxd-roam-table--static"), null);
    assert.deepEqual(empty.calls, ["table0005"]);
  } finally {
    empty.done();
  }
});

test("a click or double click swaps the static table for the live one in place, once", () => {
  const h = harness([blk("table0006", "{{[[table]]}}", TABLE_CARD, 0, plainRows("u"))]);
  try {
    const shell = h.r.shellOf("table0006");
    const stat = shell.querySelector(".pxd-roam-table--static");
    const parent = stat.parentElement;
    const before = [...parent.children].indexOf(stat);
    stat.dispatchEvent({ type: "click", target: stat, stopPropagation() {}, preventDefault() {} });
    assert.deepEqual(h.calls, ["table0006"]);
    assert.equal(stat.isConnected, false);
    const live = shell.querySelector(".pxd-roam-table");
    assert.ok(live.querySelector(".pxd-rs__live"));
    assert.equal(live.classList.contains("pxd-roam-table--static"), false);
    assert.equal(live.parentElement, parent);
    assert.equal([...parent.children].indexOf(live), before);
    stat.dispatchEvent({ type: "dblclick", target: stat, stopPropagation() {}, preventDefault() {} });
    assert.deepEqual(h.calls, ["table0006"]);
  } finally {
    h.done();
  }
});

test("a plain table row inside a note card is static on a big board", () => {
  const h = harness([
    blk("note00001", "Keep me", { ":x": 0, ":y": 0, ":w": 320, ":h": 260, ":kids": true }, 0, [
      blk("nesttab01", "{{table}}", {}, 0, plainRows("n")),
      blk("sibling01", "Still here", {}, 1),
    ]),
  ]);
  try {
    const shell = h.r.shellOf("note00001");
    const stat = shell.querySelector(".pxd-roam-table--static");
    assert.ok(stat);
    assert.equal(stat.getAttribute("data-pxd-table"), "nesttab01");
    assert.deepEqual(h.calls, []);
    assert.match(shell.textContent, /Still here/);
  } finally {
    h.done();
  }
});

test("a block ref of a plain table pulls the cells once and draws static; a wide pull stays live", () => {
  const tree = plainRows("r");
  const pulls = [];
  const h2 = harness([blk("refcard02", "((target02))", { ":x": 0, ":y": 0, ":w": 280, ":h": 160 }, 0)], {
    hostOverrides: {
      blockString: (uid) => (uid === "target02" ? "{{[[table]]}}" : null),
      pullTree: (...args) => { pulls.push(args); return tree; },
    },
  });
  try {
    const shell = h2.r.shellOf("refcard02");
    assert.ok(shell.querySelector(".pxd-roam-table--static"));
    assert.deepEqual(h2.calls, []);
    assert.equal(pulls.length, 1);
    assert.equal(pulls[0][0], "target02");
    assert.equal(pulls[0][1], STATIC_TABLE_COLS + 1);
  } finally {
    h2.done();
  }
  const wide = [row("wide", 0, Array.from({ length: STATIC_TABLE_COLS + 1 }, (_, i) => `c${i}`))];
  const h3 = harness([blk("refcard03", "((target03))", { ":x": 0, ":y": 0, ":w": 280, ":h": 160 }, 0)], {
    hostOverrides: {
      blockString: (uid) => (uid === "target03" ? "{{[[table]]}}" : null),
      pullTree: () => wide,
    },
  });
  try {
    assert.equal(h3.r.shellOf("refcard03").querySelector(".pxd-roam-table--static"), null);
    assert.deepEqual(h3.calls, ["target03"]);
  } finally {
    h3.done();
  }
});

test("a bg:shells chunk on a non-virtual board places and sizes only its own shells", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const bg = [];
    const r = createItemRenderer({
      doc,
      host: { renderString(n, s) { n.textContent = s; }, renderBlock() {}, unmount() {}, blockString: () => null, pullTree: () => [], pullBoard: () => null, pagePreview: () => ({ exists: false, blocks: [] }) },
      session: {},
      itemsLayer,
      sectionsLayer,
      timers: {
        idle() { return () => {}; },
        later(fn) { fn(); return () => {}; },
        frame(fn) {
          const job = { run: fn, off: false };
          bg.push(job);
          return () => { job.off = true; };
        },
        // Like the view's bgRun: the part runs again until it returns true or is stopped.
        bgRun(fn) {
          const job = { off: false };
          job.run = (d) => { if (fn(d) !== true && !job.off) bg.push(job); };
          bg.push(job);
          return () => { job.off = true; };
        },
      },
    });
    const kids = Array.from({ length: 380 }, (_, i) => blk(
      `card${String(i).padStart(5, "0")}`,
      `Card ${i}`,
      { ":x": (i % 20) * 260, ":y": Math.floor(i / 20) * 160, ":w": 200, ":h": 120 },
      i,
    ));
    const board = buildBoard({ ":block/uid": "board0002", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": kids });
    r.setLod("map", 0.1);
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.scheduleContent?.({ visibleRect: { x: 0, y: 0, w: 1200, h: 800 }, zoom: 0.1, tier: "map" });
    const builtBefore = itemsLayer.children.length;
    // Count every move of an existing shell during the pumps.
    let moves = 0;
    const origAppend = itemsLayer.append.bind(itemsLayer);
    itemsLayer.append = (...nodes) => { for (const n of nodes) if (n?.parentElement === itemsLayer) moves += 1; return origAppend(...nodes); };
    const origInsert = itemsLayer.insertBefore.bind(itemsLayer);
    itemsLayer.insertBefore = (n, ref) => { if (n?.parentElement === itemsLayer) moves += 1; return origInsert(n, ref); };
    let guard = 0;
    while (bg.length && guard++ < 400) {
      const job = bg.shift();
      if (!job.off) job.run({ timeRemaining: () => 20, didTimeout: false });
    }
    const shells = [...itemsLayer.children].filter((c) => c.classList?.contains("pxd-item"));
    assert.equal(shells.length, 380, `all shells attached (had ${builtBefore} after open)`);
    assert.equal(moves, 0, "no attached shell is moved by a chunk");
    const order = shells.map((s) => s.getAttribute("data-uid"));
    assert.deepEqual(order, kids.map((k) => k[":block/uid"]), "board order");
    r.dispose();
  } finally {
    restore();
  }
});
