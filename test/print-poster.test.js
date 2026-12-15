// Poster P3 item 3: "Print as poster…", its areas, the clippings as page images, and the record on Print.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { sheetsOnBoard } from "../src/model/print-sheet.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { boardAreas, boardContent, openPosterDialog } from "../src/view/print-dialog.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const PIN = "{{[[plexus-pin]]: d=pdfblock1 pg=4 f=0.1,0.2,0.5,0.1}} A sentence";
const card = (uid, string, x, y) => ({ uid, string, props: { plexus: { x, y, w: 240, h: 100 } } });

function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [card("card1", "alpha card", 0, 0), card("clip1", "((pin000001))", 600, 0), card("card3", "gamma card", 0, 500)] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}
const blockText = (uid) => (uid === "pin000001" ? PIN : "");
const shot = { href: "data:image/jpeg;base64,AAAA", aspect: 3, marks: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.2, color: "green" }], strokes: [{ d: "M100 210 L400 250", color: "red" }], notes: [], frac: [0.1, 0.2, 0.5, 0.1], pageWidth: 600 };

test("the board's export menu offers Print as poster", () => {
  const ids = (kind, ctx) => flattenMenu(buildMenu(kind, ctx)).map((row) => row.id);
  assert.ok(ids("canvas", {}).includes("print-poster"));
});

test("every key in the dialog belongs to the dialog", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const dialog = stub.document.createElement("div");
    dialog.className = "pxd-print-dialog";
    const button = stub.document.createElement("button");
    dialog.append(button);
    stub.document.body.append(dialog);
    assert.equal(isTextEntryTarget(button), true);
  } finally { restore(); }
});

test("areas: view, the selection with what a section holds, and the whole board", () => {
  const { session } = setup();
  const rects = worldRects(session.board);
  const areas = boardAreas(session.board, rects, { selected: ["clip1"], viewRect: { x: 1, y: 2, w: 3, h: 4 } });
  assert.deepEqual(areas.view.rect, { x: 1, y: 2, w: 3, h: 4 });
  assert.deepEqual(areas.selection.uids, ["clip1"]);
  assert.ok(areas.selection.rect.x < 600 && areas.selection.rect.w < 400);
  assert.ok(areas.board.rect.w >= 840 && areas.board.rect.h >= 600);
  assert.equal(boardAreas(session.board, rects, {}).selection, null);
});

test("a clipping prints as its page image with highlights and pen, not as a title", () => {
  const { session } = setup();
  const rects = worldRects(session.board);
  const faces = new Map([["clip1", { title: "p. 4", aspect: shot.aspect, render: (b) => `<image href="${shot.href}" x="${b.x}"/>` }]]);
  const plain = boardContent({ board: session.board, rects, blockText });
  assert.ok(!plain.includes("data:image/jpeg"));
  const drawn = boardContent({ board: session.board, rects, blockText, faces });
  assert.ok(drawn.includes("data:image/jpeg") && drawn.includes("alpha card"));
  const only = boardContent({ board: session.board, rects, uids: ["card1"], blockText, faces });
  assert.ok(only.includes("alpha card") && !only.includes("gamma card") && !only.includes("data:image"));
});

function openDialog({ fake, host, session }, extra = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const printed = [];
  const writes = [];
  const toasts = [];
  const dialog = openPosterDialog({
    doc: stub.document,
    host,
    boardUid: "b1",
    board: session.board,
    rects: worldRects(session.board),
    selected: [],
    blockText,
    renderImage: async () => shot,
    write: async (records) => { writes.push(records); return session.writeSheets({ targetUid: "b1", records }); },
    print: async (_doc, html) => { printed.push(html); return true; },
    toast: (m) => toasts.push(m),
    now: () => new Date(2026, 11, 14, 9).getTime(),
    ...extra,
  });
  stub.document.body.append(dialog.el);
  return { stub, restore, dialog, printed, writes, toasts, fake, host };
}

test("opening and previewing write nothing; Print writes the record, then prints with the marks and the image", async () => {
  const env = setup();
  const before = env.host.stats.writes;
  const f = openDialog(env);
  try {
    await f.dialog.ready;
    f.dialog.state.paper = "a4";
    f.dialog.state.n = 2;
    f.dialog.refresh();
    const preview = f.dialog.el.querySelector(".pxd-print-dialog__preview").innerHTML;
    assert.ok(preview.includes("pxd-lift-marks") && preview.includes("data:image/jpeg"));
    assert.equal(env.host.stats.writes, before);
    assert.equal(f.writes.length, 0);

    assert.equal(await f.dialog.print(), true);
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].length, 2);
    const records = sheetsOnBoard(env.host, "b1");
    assert.equal(records.length, 2);
    assert.notEqual(records[0].id, records[1].id);
    assert.equal(records[0].kind, "board");
    assert.ok(records[0].rect.x < records[1].rect.x);
    assert.equal(records[0].paper, "a4");
    const [html] = f.printed;
    assert.equal((html.match(/class="sheet"/g) || []).length, 2);
    assert.match(html, /@page[^{]*\{size:210mm 297mm;margin:0\}/);
    assert.ok(html.includes("pxd-lift-marks") && html.includes("data:image/jpeg"));
    assert.equal(f.dialog.el.parentElement, null);
  } finally { f.restore(); }
});

test("while clippings draw, the dialog says so and Print waits; one that never draws prints as a title", async () => {
  const env = setup();
  let release = null;
  const f = openDialog(env, { renderImage: () => new Promise((resolve) => { release = resolve; }), timeoutMs: 30 });
  try {
    const status = f.dialog.el.querySelector(".pxd-print-dialog__status");
    const button = f.dialog.el.querySelector(".pxd-print-dialog__print");
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(status.textContent, /Still drawing 1 clipping/);
    assert.equal(button.disabled, true);
    assert.equal(await f.dialog.print(), false);
    f.stub.flushTimers();
    await f.dialog.ready;
    assert.match(status.textContent, /could not be drawn/);
    assert.equal(button.disabled, false);
    release?.(null);
  } finally { f.restore(); }
});

test("when the record cannot be written, nothing is printed", async () => {
  const env = setup();
  const f = openDialog(env, { write: async () => ({ ok: false }) });
  try {
    await f.dialog.ready;
    assert.equal(await f.dialog.print(), false);
    assert.equal(f.printed.length, 0);
    assert.equal(f.toasts.length, 1);
  } finally { f.restore(); }
});

test("a 4 by 4 poster of a 300 card board renders within 10 seconds", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const cards = Array.from({ length: 300 }, (_, i) => card(`c${i}`, `card number ${i}`, (i % 20) * 260, Math.floor(i / 20) * 120));
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: cards });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const { stopwatch } = await import("./fixtures/cpu-clock.js");
  const clock = stopwatch();
  const f = openDialog({ fake, host, session });
  try {
    await f.dialog.ready;
    f.dialog.state.n = 4;
    f.dialog.state.m = 4;
    f.dialog.refresh();
    await f.dialog.print();
    assert.equal((f.printed[0].match(/class="sheet"/g) || []).length, 16);
    const ms = clock();
    assert.ok(ms < 10000, `${ms} ms`);
  } finally { f.restore(); }
});

test("each board record keeps the options its render used", async () => {
  const env = setup();
  const f = openDialog(env, { selected: ["card1"] });
  try {
    await f.dialog.ready;
    await f.dialog.print();
    const [record] = sheetsOnBoard(env.host, "b1");
    assert.equal(record.foreign, false);
    assert.deepEqual(record.print, { area: "selection", uids: ["card1"], theme: "light", background: "transparent", padding: 0, margin: "narrow" });
  } finally { f.restore(); }
});

test("the poster prints what a card shows: its text and its children", async () => {
  const env = setup();
  env.fake.seedBoard({ uid: "b2", props: { plexus: { v: 2 } }, children: [{ uid: "top1", string: "top card", props: { plexus: { x: 0, y: 0, w: 260, h: 200, kids: true } }, children: [{ uid: "kid1", string: "inner line one" }] }] });
  const session = acquireSession("b2", { host: env.host, linkDelay: 0 });
  const f = openDialog({ ...env, session });
  try {
    await f.dialog.ready;
    assert.ok(f.dialog.el.querySelector(".pxd-print-dialog__preview").innerHTML.includes("inner line one"));
  } finally { f.restore(); }
});

test("a selection print draws only the clippings and pictures inside it", async () => {
  const env = setup();
  const clips = Array.from({ length: 10 }, (_, i) => card(`k${i}`, `((pin000001))`, i * 2000, 0));
  env.fake.seedBoard({ uid: "b3", props: { plexus: { v: 2 } }, children: [...clips, card("pic1", "![a](https://x/a.png)", 0, 3000), card("pic2", "![b](https://x/b.png)", 2000, 0)] });
  const session = acquireSession("b3", { host: env.host, linkDelay: 0 });
  let drawn = 0;
  const asked = [];
  const f = openDialog({ ...env, session }, {
    selected: ["k0", "k1"],
    renderImage: async () => { drawn += 1; return shot; },
    imageHrefs: async (uids) => { asked.push(...uids); return new Map(); },
  });
  try {
    await f.dialog.ready;
    assert.equal(drawn, 2);
    assert.deepEqual(asked, []);
    f.dialog.state.area = "board";
    f.dialog.refresh();
    await f.dialog.ready;
    assert.equal(drawn, 10);
    assert.deepEqual(asked.sort(), ["pic1", "pic2"]);
  } finally { f.restore(); }
});

test("paper, tiles and margin are remembered for the next print, on this device only", async () => {
  const env = setup();
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const before = env.host.stats.writes;
  const first = openDialog(env, { storage, graph: "g" });
  try {
    await first.dialog.ready;
    assert.ok(first.dialog.el.querySelector(".pxd-print-dialog__note").textContent.includes("keeps a record of this sheet"));
    Object.assign(first.dialog.state, { paper: "a4", n: 2, m: 3, margin: "normal" });
    first.dialog.refresh();
    await first.dialog.print();
  } finally { first.restore(); }
  assert.deepEqual(JSON.parse(kept.get("plexus-diagram:print:g")).board, { paper: "a4", n: 2, m: 3, margin: "normal" });
  const writes = env.host.stats.writes - before;
  const second = openDialog(env, { storage, graph: "g" });
  try {
    await second.dialog.ready;
    const { paper, n, m, margin } = second.dialog.state;
    assert.deepEqual({ paper, n, m, margin }, { paper: "a4", n: 2, m: 3, margin: "normal" });
    assert.equal(second.dialog.el.querySelector('[data-field="across"]').value, "2");
    assert.equal(env.host.stats.writes - before, writes);
  } finally { second.restore(); }
});
