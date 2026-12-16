// L7: the lift dialog lists a note's links under it (a tick to keep each, the words it points at, a label), checks
// the labels as the contract does, and Apply writes the labelled connections. Also the two poster items fixed here:
// the dialog's layout (rows that ran together, an empty Sheet dropdown, Strength wrapping) and the lift offer on an
// image card after its toast has gone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { linkKey, linkRows } from "../src/model/lift-apply.js";
import { countsText, openLift } from "../src/view/lift-dialog.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const made = new Date(2026, 11, 15, 9).getTime();
const PAPER = { x: 0, y: 0, w: 215.9, h: 279.4 };
const SHEET = { w: 215.9, h: 279.4 };
const stroke = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color: "#202020" });
const H = [2, 0, 0, 0, 2, 0, 0, 0, 1];

// Two highlighter bands (away from any clipping), a margin note tied to both by an arrow and a plain line.
const MARKS = [
  { id: "h1", kind: "highlight", color: "yellow", box: { x: 0.4, y: 0.1, w: 0.3, h: 0.02 }, strokes: [], highlights: [0] },
  { id: "h2", kind: "highlight", color: "yellow", box: { x: 0.4, y: 0.4, w: 0.3, h: 0.02 }, strokes: [], highlights: [1] },
  { id: "n1", kind: "note", color: "#202020", box: { x: 0.05, y: 0.2, w: 0.08, h: 0.03 }, strokes: [0], anchor: "h1",
    anchors: [{ mark: "h1", via: "arrow", by: "a1" }, { mark: "h2", via: "line", by: "a2" }] },
  { id: "a1", kind: "arrow", color: "#202020", box: { x: 0.14, y: 0.11, w: 0.25, h: 0.09 }, strokes: [1], from: "n1", to: "h1", linksNote: "n1", tail: { x: 0.14, y: 0.2 }, head: { x: 0.4, y: 0.11 } },
  { id: "a2", kind: "arrow", color: "#202020", box: { x: 0.14, y: 0.22, w: 0.25, h: 0.19 }, strokes: [2], from: "n1", to: "h2", linksNote: "n1", tail: { x: 0.14, y: 0.22 }, head: { x: 0.4, y: 0.41 } },
];
const HIGHLIGHTS = [{ color: "yellow", x: 0.4, y: 0.1, w: 0.3, h: 0.02 }, { color: "yellow", x: 0.4, y: 0.4, w: 0.3, h: 0.02 }];
const STROKES = [stroke(12, 56, 28, 60), stroke(30, 56, 86, 31), stroke(30, 62, 86, 114)];

async function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 150, y: 200, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 11, kind: "board", rect: PAPER, paper: "letter", w: SHEET.w, h: SHEET.h, made, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  return { fake, host, session, rec: sheetsOnBoard(host, "b1")[0] };
}

function start(env, stub) {
  return openLift({
    doc: stub.document, win: stub.window, host: env.host, kind: "board", targetUid: "b1",
    photo: { size: 1, type: "image/jpeg" }, session: env.session, board: () => env.session.board,
    rects: () => {
      const m = new Map();
      for (const item of env.session.board.items.values()) m.set(item.uid, { x: item.x, y: item.y, w: item.w, h: item.h });
      return m;
    },
    blockText: (uid) => env.host.blockString?.(uid) || "",
    decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(400 * 520 * 4) }),
    raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    lift: async (_photo, opts) => {
      const info = { sheetId: 11, codeOk: true, codeGuess: false, marked: true, corners: [] };
      await opts.renderOriginal(40, 52, info);
      return { ok: true, reason: "", marked: true, codeOk: true, sheetId: 11, codeGuess: false, sheet: SHEET, corners: [], H, strokes: STROKES, highlights: HIGHLIGHTS, marks: MARKS };
    },
    keepPhotos: false,
    mount: (el) => stub.document.body.append(el),
    now: () => made,
  });
}

const linkRow = (run, key) => run.el.querySelectorAll(".pxd-lift-dialog__link").find((r) => r.getAttribute("data-link") === key);

test("link rows: one per anchor, in order, default about; a bad label blocks Apply; Apply writes labelled connections", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const writes = env.host.stats.writes;
    const run = start(env, stub);
    await run.ready;
    run.change({ reason: "text", id: "n1", text: "both say less", done: true });
    const rows = run.el.querySelectorAll(".pxd-lift-dialog__link");
    assert.deepEqual(rows.map((r) => r.getAttribute("data-link")), [linkKey("n1", "h1"), linkKey("n1", "h2")]);
    const label = linkRow(run, linkKey("n1", "h2")).querySelector(".pxd-lift-dialog__link-label");
    assert.equal(label.value, "about");
    assert.equal(isTextEntryTarget(label), true, "the label field is a text field for the board's keys");
    // Typing in the field: a reserved name shows why and Apply waits.
    label.value = "quote";
    label.dispatchEvent({ type: "input" });
    assert.equal(linkRow(run, linkKey("n1", "h2")).querySelector(".pxd-lift-dialog__link-bad").textContent, "That name is reserved");
    assert.equal(run.el.querySelector(".pxd-lift-dialog__apply").disabled, true);
    label.value = "contradicts";
    label.dispatchEvent({ type: "input" });
    assert.equal(run.el.querySelector(".pxd-lift-dialog__apply").disabled, false);
    assert.match(run.el.querySelector(".pxd-lift-dialog__counts").textContent, /2 links/);
    assert.equal(env.host.stats.writes, writes, "nothing is written before Apply");
    await run.apply();
    const note = [...env.session.board.items.values()].find((i) => i.lift?.layer === "note");
    assert.ok(note);
    const ties = [...env.session.board.edges.values()].filter((e) => e.from === note.uid);
    assert.deepEqual(ties.map((e) => e.label).sort(), ["about", "contradicts"]);
    assert.equal(env.host.stats.lastAction.writes > 0, true);
    assert.equal(await run.done, "applied");
  } finally { restore(); }
});

test("a dropped link writes no connection, and its line is lifted as ink", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const run = start(env, stub);
    await run.ready;
    run.change({ reason: "text", id: "n1", text: "both say less", done: true });
    const keep = linkRow(run, linkKey("n1", "h2")).querySelector(".pxd-lift-dialog__link-on");
    assert.equal(keep.checked, true);
    keep.checked = false;
    keep.dispatchEvent({ type: "change" });
    assert.equal(linkRow(run, linkKey("n1", "h2")).querySelector(".pxd-lift-dialog__link-label").disabled, true);
    assert.equal(run.state.plan.edges.filter((e) => e.link).length, 1);
    assert.ok(run.state.plan.ink.some((g) => g.layer === "ink" && g.marks.includes("a2")), "the dropped line is ink");
    await run.apply();
    const note = [...env.session.board.items.values()].find((i) => i.lift?.layer === "note");
    assert.deepEqual([...env.session.board.edges.values()].filter((e) => e.from === note.uid).map((e) => e.label), ["about"]);
  } finally { restore(); }
});

test("linkRows: the child anchor has no label; lifted notes have no rows; counts name links", () => {
  const result = { ok: true, sheet: SHEET, strokes: STROKES, highlights: HIGHLIGHTS, marks: MARKS };
  const plan = { highlights: [{ markId: "h1", notes: [{ markId: "n1" }] }], already: [] };
  const [group] = linkRows({ result, plan, words: new Map([["h2", "the second passage"]]) });
  assert.deepEqual(group.rows.map((r) => [r.mark, r.child, r.words]), [["h1", true, "Highlight"], ["h2", false, "the second passage"]]);
  assert.deepEqual(linkRows({ result, plan: { already: ["n1"] } }), []);
  assert.equal(countsText({ notes: 1, links: 2 }), "Apply adds 1 note, 2 links");
});

test("poster items: the card keeps its parts' height, hidden parts stay hidden, Strength does not wrap; image cards on a board with sheets offer the lift", () => {
  const css = src("src/css/lift.css");
  assert.match(css, /\.pxd-lift-dialog \.pxd-lift-dialog__card > \* \{ flex: none; \}/);
  assert.match(css, /\.pxd-lift-dialog \.pxd-lift-dialog__card \[hidden\] \{ display: none; \}/);
  assert.match(css, /\.pxd-lift-dialog__strength \{ flex: none; white-space: nowrap; \}/);
  const view = src("src/view/board-view.js");
  assert.match(view, /liftOffer: item\?\.kind === "image" && \(liftOffers\.has\(item\.uid\) \|\| liftSheetsHere\(\)\)/);
  assert.match(view, /const liftSheetsHere = \(\) => \{ try \{ return sheetsOnBoard\(host, boardUid\)\.some\(\(r\) => !r\.foreign\); \}/);
});
