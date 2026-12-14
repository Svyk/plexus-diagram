// Speed Wave 6 + Issue 1 (.pxd-row-port under big-board hitShield) + Issue 2 (drag child bullet into another card).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createTearOff } from "../src/view/tear-off.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { mount as mountUx, show, tick } from "./fixtures/ux4-b.js";
import "../src/session-clip.js";

afterEach(() => {
  resetSessions();
  noteSpeedFlags({});
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });

const card = (uid, string, x, y, extra = {}, children = []) => ({
  uid,
  string,
  props: { plexus: { x, y, w: 220, h: 120, ...extra } },
  children,
});

function setupSession(children, { trackUndo = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  if (trackUndo) fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children });
  const session = acquireSession("b1", { host, settings: null, linkDelay: 0, raf: (fn) => fn() });
  fake.clearLog();
  return { fake, host, session };
}

// ---------------------------------------------------------------------------
// Issue 2: session.moveBlockToCard
// ---------------------------------------------------------------------------

test("moveBlockToCard: moves a child block + grandchildren from one note card to another, unfolds target, and undoes in one step", async () => {
  const { fake, session } = setupSession([
    card("A", "Source card", 0, 0, { kids: true }, [
      { uid: "k1", string: "Child one", children: [{ uid: "k1a", string: "Grandchild" }] },
      { uid: "k2", string: "Child two" },
    ]),
    card("B", "Target card", 320, 0, { collapsed: true }, []),
  ], { trackUndo: true });

  const res = await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "B" });
  assert.ok(res);
  assert.equal(res.mode, "move");
  assert.equal(res.targetCardUid, "B");
  assert.equal(res.targetParentUid, "B");
  assert.deepEqual(fake.children("A"), ["k2"]);
  assert.deepEqual(fake.children("B"), ["k1"]);
  assert.deepEqual(fake.children("k1"), ["k1a"], "grandchildren travel with the block");
  assert.equal(fake.props("B")?.plexus?.kids, true, "target card shows kids");
  assert.equal(fake.props("B")?.plexus?.collapsed, undefined, "collapsed target card unfolds");

  await session.undo();
  assert.deepEqual(fake.children("A"), ["k1", "k2"]);
  assert.deepEqual(fake.children("B"), []);
  assert.equal(fake.props("B")?.plexus?.collapsed, true);
});

test("moveBlockToCard: drops under a specific child row (move and ((ref))) and opens a folded target row", async () => {
  const { fake, session } = setupSession([
    card("A", "Source", 0, 0, { kids: true }, [
      { uid: "k1", string: "Move me" },
      { uid: "k2", string: "Ref me" },
    ]),
    card("B", "Target", 320, 0, { kids: true }, [
      { uid: "r1", string: "Row one", open: false, children: [{ uid: "r1a", string: "Existing" }] },
    ]),
  ]);

  const m = await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "B", targetRowUid: "r1", mode: "move" });
  assert.equal(m.mode, "move");
  assert.deepEqual(fake.children("r1"), ["r1a", "k1"]);
  assert.equal(fake.block("r1").open, true, "folded target row opens");

  const r = await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k2", targetCardUid: "B", targetRowUid: "r1", mode: "ref" });
  assert.equal(r.mode, "ref");
  assert.ok(r.createdUid);
  assert.deepEqual(fake.children("A"), ["k2"], "source child stays in place for ref mode");
  assert.equal(fake.block(r.createdUid).string, "((k2))");
  assert.deepEqual(fake.children("r1"), ["r1a", "k1", r.createdUid]);
});

test("moveBlockToCard: supports page cards, block cards, and rejects cycles and invalid targets", async () => {
  const { fake, session } = setupSession([
    card("A", "Source", 0, 0, { kids: true }, [
      { uid: "k1", string: "First", children: [{ uid: "k1sub", string: "Nested" }] },
      { uid: "k2", string: "Second" },
    ]),
    card("P", "[[Target Page]]", 320, 0),
    card("R", "((extblk01))", 640, 0),
    card("Q", "{{[[query]]: {and: [[x]]}}}", 960, 0),
    card("T", "Table cap", 1200, 0, {}, [{ uid: "tb01", string: "{{[[table]]}}" }]),
  ]);
  fake.seedPage({ title: "Target Page", uid: "pgtarget1", children: [{ uid: "pgkid001", string: "From page" }] });
  fake.seedPage({ title: "Other", uid: "pgother01", children: [{ uid: "extblk01", string: "External block" }] });

  // Note -> Page (move)
  const toPage = await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k2", targetCardUid: "P", mode: "move" });
  assert.equal(toPage?.targetParentUid, "pgtarget1");
  assert.ok(fake.children("pgtarget1").includes("k2"));

  // Page -> Note defaults to ref, explicit move also works
  const fromPageDefault = await session.moveBlockToCard({ sourceCardUid: "P", blockUid: "pgkid001", targetCardUid: "A" });
  assert.equal(fromPageDefault?.mode, "ref");
  assert.equal(fake.block(fromPageDefault.createdUid).string, "((pgkid001))");

  const fromPageMove = await session.moveBlockToCard({ sourceCardUid: "P", blockUid: "pgkid001", targetCardUid: "A", mode: "move", blockText: "From page" });
  assert.equal(fromPageMove?.mode, "move");
  assert.ok(fake.children("A").includes("pgkid001"));

  // Note -> Block ref card
  const toRef = await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "R", mode: "ref" });
  assert.equal(toRef?.targetParentUid, "extblk01");
  assert.equal(fake.block(toRef.createdUid).string, "((k1))");

  // Cycle & invalid targets rejected
  assert.equal(await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "A" }), null, "same card rejected");
  assert.equal(await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "P", targetRowUid: "k1sub", mode: "move" }), null, "moving under own descendant rejected");
  assert.equal(await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "Q", mode: "move" }), null, "query card rejected");
  assert.equal(await session.moveBlockToCard({ sourceCardUid: "A", blockUid: "k1", targetCardUid: "T", mode: "move" }), null, "table card rejected");
});

// ---------------------------------------------------------------------------
// Issue 2: tear-off UI + board-view bullet drag into another card / row
// ---------------------------------------------------------------------------

test("tear-off UI: dragging a bullet onto another card or row updates badge, toggles Alt, and calls moveBlockToCard; empty board still tears off", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    root._rect = rect(0, 0, 900, 600);
    doc.body.append(root);

    const srcCard = doc.createElement("div");
    srcCard.className = "pxd-item pxd-item--card";
    srcCard.setAttribute("data-uid", "src000001");
    srcCard._rect = rect(50, 50, 200, 150);
    root.append(srcCard);

    const bullet = doc.createElement("button");
    bullet.className = "pxd-outline__bullet";
    bullet._rect = rect(60, 80, 16, 20);
    srcCard.append(bullet);

    const calls = { move: [], tear: [], reveal: [], kept: [], cleared: 0, toast: [] };
    let probed = null;
    const ctl = createTearOff({
      doc,
      root,
      session: {
        moveBlockToCard: (o) => { calls.move.push(o); return Promise.resolve({ targetCardUid: o.targetCardUid, mode: o.mode }); },
        tearOffBlock: (o) => { calls.tear.push(o); return Promise.resolve({ cardUid: "new000001", mode: o.mode }); },
      },
      host: { blockString: () => "Child text" },
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      blockedRects: () => [],
      select: () => {},
      toast: (m, undo) => calls.toast.push([m, undo]),
      editingUid: () => null,
      itemOf: () => null,
      cardTargetAt: () => probed,
      clearCardTarget: () => { calls.cleared += 1; },
      dropReveal: (uid) => calls.reveal.push(uid),
      keepDropReveal: (uid) => calls.kept.push(uid),
    });

    const fire = (target, type, init = {}) => stub.dispatch(target, type, { pointerId: 1, button: 0, ...init });
    const startDrag = () => {
      const ev = fire(bullet, "pointerdown", { clientX: 68, clientY: 90 });
      ctl.bulletDown(ev, { cardUid: "src000001", rowUid: "row000001", cardKind: "note", text: "Child text", bulletEl: bullet });
    };

    // 1) Drag over target card body, then over a row, toggle Alt, drop
    startDrag();
    probed = { cardUid: "dst000001", cardTitle: "Dest Card", rowUid: null, rowText: "" };
    fire(doc, "pointermove", { clientX: 400, clientY: 120, buttons: 1 });
    const ghost = root.querySelector(".pxd-tear-ghost");
    assert.ok(ghost.classList.contains("pxd-tear-ghost--into"));
    assert.equal(ghost.querySelector(".pxd-tear-ghost__mode").textContent, "Move into card");

    probed = { cardUid: "dst000001", cardTitle: "Dest Card", rowUid: "dstRow001", rowText: "Dest Row" };
    fire(doc, "pointermove", { clientX: 400, clientY: 140, buttons: 1, altKey: true });
    assert.equal(ghost.querySelector(".pxd-tear-ghost__mode").textContent, "((ref)) under row");

    fire(doc, "pointerup", { clientX: 400, clientY: 140 });
    await flush();
    assert.equal(calls.move.length, 1);
    assert.equal(calls.tear.length, 0);
    assert.equal(calls.move[0].targetCardUid, "dst000001");
    assert.equal(calls.move[0].targetRowUid, "dstRow001");
    assert.equal(calls.move[0].mode, "ref");
    assert.deepEqual(calls.kept, ["dst000001"]);

    // 2) Drag over overlapping front card inside sourceRect still drops into that card
    startDrag();
    probed = { cardUid: "overlap01", cardTitle: "Front Card", rowUid: null, rowText: "" };
    fire(doc, "pointermove", { clientX: 180, clientY: 120, buttons: 1 });
    assert.equal(root.querySelector(".pxd-tear-ghost").classList.contains("pxd-tear-ghost--cancel"), false);
    fire(doc, "pointerup", { clientX: 180, clientY: 120 });
    await flush();
    assert.equal(calls.move.length, 2);
    assert.equal(calls.move[1].targetCardUid, "overlap01");

    // 3) Drag onto empty board still tears off
    startDrag();
    probed = null;
    fire(doc, "pointermove", { clientX: 500, clientY: 300, buttons: 1 });
    assert.equal(root.querySelector(".pxd-tear-ghost").querySelector(".pxd-tear-ghost__mode").textContent, "Move");
    fire(doc, "pointerup", { clientX: 500, clientY: 300 });
    await flush();
    assert.equal(calls.tear.length, 1);

    ctl.dispose();
  } finally {
    restore();
  }
});

test("board-view: dragging a child bullet onto another card highlights target and calls moveBlockToCard", async () => {
  const moves = [];
  const f = mountUx({
    cards: [
      {
        uid: "cardA0001",
        string: "Card A",
        plexus: { x: 40, y: 40, w: 220, h: 160, kids: true },
        children: [{ uid: "kidA00001", string: "Alpha child" }],
      },
      {
        uid: "cardB0001",
        string: "Card B",
        plexus: { x: 360, y: 40, w: 220, h: 160, kids: true },
        children: [{ uid: "kidB00001", string: "Beta child" }],
      },
    ],
    session: {
      moveBlockToCard: (o) => {
        moves.push(o);
        return Promise.resolve({ targetCardUid: o.targetCardUid, mode: o.mode || "move" });
      },
    },
  });
  try {
    await show(f);
    const cardA = f.view.root.querySelector("[data-uid=cardA0001]");
    const cardB = f.view.root.querySelector("[data-uid=cardB0001]");
    cardA._rect = rect(40, 40, 220, 160);
    cardB._rect = rect(360, 40, 220, 160);
    const bullet = cardA.querySelector("[data-pxd-row=kidA00001] .pxd-outline__bullet");
    const rowB = cardB.querySelector("[data-pxd-row=kidB00001]");
    assert.ok(bullet && rowB, "source bullet and target row rendered");

    f.stub.document.elementsFromPoint = (x) => (x > 300 ? [rowB, cardB] : [cardA]);
    const base = { pointerId: 1, button: 0, isPrimary: true };
    f.stub.dispatch(bullet, "pointerdown", { ...base, clientX: 60, clientY: 80, buttons: 1 });
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, clientX: 400, clientY: 90, buttons: 1 });
    assert.equal(rowB.classList.contains("pxd-row--target"), true, "target row highlights");
    assert.equal(f.view.root.querySelector(".pxd-tear-ghost__mode")?.textContent, "Move under row");

    f.stub.dispatch(f.stub.document, "pointerup", { ...base, clientX: 400, clientY: 90, buttons: 0 });
    await tick();
    assert.equal(moves.length, 1);
    assert.equal(moves[0].sourceCardUid, "cardA0001");
    assert.equal(moves[0].blockUid, "kidA00001");
    assert.equal(moves[0].targetCardUid, "cardB0001");
    assert.equal(moves[0].targetRowUid, "kidB00001");
    assert.equal(rowB.classList.contains("pxd-row--target"), false, "highlight clears after drop");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------------------
// Issue 1: .pxd-row-port survives big-board hitShield synthetic pointerleave & restores on sweepRest
// ---------------------------------------------------------------------------

test("big board: .pxd-row-port survives hitShield synthetic pointerleave and syncs onto hovered row after sweepRest", async () => {
  const cards = [
    {
      uid: "cardHero1",
      string: "Hero card",
      plexus: { x: 260, y: 220, w: 240, h: 180, kids: true },
      children: [
        { uid: "kidH00001", string: "Row one" },
        { uid: "kidH00002", string: "Row two" },
      ],
    },
  ];
  for (let i = 0; i < 405; i += 1) {
    cards.push({
      uid: `padC${String(i).padStart(5, "0")}`,
      string: `Pad ${i}`,
      plexus: { x: 600 + (i % 20) * 260, y: 220 + Math.floor(i / 20) * 160, w: 220, h: 120 },
    });
  }
  const f = mountUx({ cards, view: { initialViewport: { x: 0, y: 0, zoom: 1 } } });
  try {
    f.view.root.parentElement.className = "pxd-mount";
    await show(f);
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      f.stub.flushFrames();
      f.stub.flushIdle();
    }
    const hero = f.view.root.querySelector("[data-uid=cardHero1]");
    assert.ok(hero, "hero card attached");
    const row1Text = hero.querySelector("[data-pxd-row=kidH00001] .pxd-block__text");
    const row2Text = hero.querySelector("[data-pxd-row=kidH00002] .pxd-block__text");
    assert.ok(row1Text && row2Text, "child rows mounted");

    let under = row1Text;
    f.stub.document.elementFromPoint = () => under;

    // Hover row 1 — big board (>VIRTUAL_MIN items) raises hitShield and browser fires pointerleave on root.
    f.stub.dispatch(row1Text, "pointermove", { pointerId: 1, buttons: 0, clientX: 340, clientY: 270 });
    const shield = f.stub.document.querySelector(".pxd-hit-shield");
    assert.ok(shield, "hit shield raised on big board sweep");
    assert.equal(f.view.root.querySelectorAll(".pxd-row-port").length, 1, "row port created on row 1");

    // Browser fires synthetic pointerleave on root as hitShield takes over pointer hits.
    f.stub.dispatch(f.view.root, "pointerleave", { pointerId: 1, buttons: 0, relatedTarget: shield });
    assert.equal(f.view.root.querySelectorAll(".pxd-row-port").length, 1, "row port NOT killed by hitShield's synthetic pointerleave");

    // Pointer continues sweeping over the shield onto row 2, then rests.
    under = row2Text;
    f.stub.dispatch(shield, "pointermove", { pointerId: 1, buttons: 0, clientX: 340, clientY: 300 });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(f.stub.document.querySelector(".pxd-hit-shield"), null, "hit shield dropped on rest");
    const port = f.view.root.querySelector(".pxd-row-port");
    assert.ok(port, "row port synced after shield drop");
    assert.equal(port.getAttribute("data-pxd-row-port"), "kidH00002", "row port landed on row 2 at final pointer position");

    // Genuine leave from the shield clears the dot.
    f.stub.dispatch(row2Text, "pointermove", { pointerId: 1, buttons: 0, clientX: 340, clientY: 302 });
    const shield2 = f.stub.document.querySelector(".pxd-hit-shield");
    assert.ok(shield2);
    f.stub.dispatch(shield2, "pointerleave", { pointerId: 1, buttons: 0, relatedTarget: null });
    assert.equal(f.view.root.querySelectorAll(".pxd-row-port").length, 0, "genuine leave off shield hides row port");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------------------
// Issue 3: Speed Wave 6 (fastImageSpec, LRU_CAP, paintCardPreview, queueFrameParts)
// ---------------------------------------------------------------------------

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});

function itemHarness(children, hostOverrides = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.window.Image = function Image() {};
  const doc = stub.document;
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const rendered = [];
  const host = {
    graphEncrypted: () => false,
    renderString: (el, str) => { rendered.push(str); el.textContent = `roam:${str}`; },
    unmount() {},
    blockString: () => null,
    blockChildren: () => [],
    pullTree: () => [],
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
    ...hostOverrides,
  };
  const idleQueue = [];
  const laterQueue = [];
  const timers = {
    idle: (fn) => { idleQueue.push(fn); return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); }; },
    later: (fn, ms) => { const t = { fn, ms }; laterQueue.push(t); return () => { const i = laterQueue.indexOf(t); if (i >= 0) laterQueue.splice(i, 1); }; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const raw = {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  };
  const board = buildBoard(raw);
  const rects = worldRects(board);
  r.sync({ board, rects, dirty: null, structural: true });
  const flushIdle = () => {
    let guard = 0;
    while ((idleQueue.length || laterQueue.length) && guard++ < 200) {
      while (idleQueue.length && guard++ < 200) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });
      if (laterQueue.length) laterQueue.shift().fn();
    }
  };
  return { stub, restore, doc, itemsLayer, sectionsLayer, rendered, host, r, board, rects, idleQueue, laterQueue, flushIdle };
}

test("fastImageSpec: renders public image cards without Roam renderString on unencrypted graphs, falls back on error, and respects Rule 14 on encrypted graphs", () => {
  for (const encrypted of [false, true]) {
    const h = itemHarness([
      blk("imgPub001", "![](https://example.com/fig1.png)", { ":x": 0, ":y": 0, ":w": 220, ":h": 160 }, 0),
      blk("imgEnc001", "![](https://firebasestorage.googleapis.com/v0/b/x/o/a.png.enc?alt=media)", { ":x": 260, ":y": 0, ":w": 220, ":h": 160 }, 1),
    ], { graphEncrypted: () => encrypted });
    try {
      h.r.setLod("detail", 1);
      h.r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 900, h: 600 }, zoom: 1, tier: "detail" });
      h.flushIdle();
      const pubEl = h.itemsLayer.querySelector("[data-uid=imgPub001]");
      const encEl = h.itemsLayer.querySelector("[data-uid=imgEnc001]");
      const pubImg = pubEl.querySelector("img.pxd-fast-img");
      const encImg = encEl.querySelector("img.pxd-fast-img");

      assert.equal(encImg, null, "Rule 14: .enc URL never bypasses Roam renderString");
      if (!encrypted) {
        assert.ok(pubImg, "unencrypted public image uses fast direct <img>");
        assert.equal(pubImg.src, "https://example.com/fig1.png");
        assert.equal(pubEl.classList.contains("pxd-item--bare"), false);
        assert.equal(h.rendered.length, 1, "only the .enc image called renderString");

        // Error fallback routes back through Roam renderString
        h.stub.dispatch(pubImg, "error", {});
        assert.equal(h.rendered.length, 2, "error fallback called renderString");
        assert.equal(pubEl.querySelector("img.pxd-fast-img"), null);
      } else {
        assert.equal(pubImg, null, "Rule 14: encrypted graph never bypasses Roam renderString");
        assert.equal(h.rendered.length, 2, "both images used renderString on encrypted graph");
      }
    } finally {
      h.r.dispose();
      h.restore();
    }
  }
});

test("LRU_CAP: sections never steal card body slots and 95 on-screen gallery cards all mount with zero bare", () => {
  const children = [];
  let ord = 0;
  for (let s = 0; s < 20; s += 1) {
    children.push(blk(`sec${String(s).padStart(6, "0")}`, `Section ${s}`, { ":type": "section", ":x": (s % 5) * 600, ":y": Math.floor(s / 5) * 400, ":w": 560, ":h": 360 }, ord++));
  }
  for (let i = 0; i < 95; i += 1) {
    children.push(blk(`fig${String(i).padStart(6, "0")}`, `![](https://example.com/fig${i}.png)`, { ":x": (i % 10) * 240, ":y": Math.floor(i / 10) * 180, ":w": 200, ":h": 140 }, ord++));
  }
  const h = itemHarness(children);
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 3200, h: 2400 }, zoom: 1, tier: "detail" });
    h.flushIdle();
    const bareCards = [...h.itemsLayer.querySelectorAll(".pxd-item--card.pxd-item--bare")];
    assert.equal(bareCards.length, 0, "all 95 visible gallery cards mounted despite 20 sections");
    assert.equal(h.itemsLayer.querySelectorAll("img.pxd-fast-img").length, 95);
  } finally {
    h.r.dispose();
    h.restore();
  }
});

test("paintCardPreview: note card shows instant plain preview before mount and replaces it on mount", () => {
  const h = itemHarness([
    blk("note00001", "Card title", { ":x": 0, ":y": 0, ":w": 240, ":h": 160, ":kids": true }, 0, [
      blk("k1", "First bullet preview", null, 0),
      blk("k2", "Second bullet preview", null, 1),
    ]),
  ]);
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 800, h: 600 }, zoom: 1, tier: "detail" });
    const cardEl = h.itemsLayer.querySelector("[data-uid=note00001]");
    assert.equal(cardEl.classList.contains("pxd-item--bare"), true, "stays marked bare before live mount");
    const preview = cardEl.querySelector(".pxd-item__card-preview");
    assert.ok(preview, "lightweight preview painted immediately before live mount");
    assert.match(preview.textContent, /First bullet preview/);

    h.flushIdle();
    assert.equal(cardEl.classList.contains("pxd-item--bare"), false, "bare clears on live mount");
    assert.equal(cardEl.querySelector(".pxd-item__card-preview"), null, "preview removed once live body mounts");
  } finally {
    h.r.dispose();
    h.restore();
  }
});

test("Speed Wave 6: post-pan settle mounts visible cards on rAF even while mouse keeps moving (bgBudget held)", async () => {
  const cards = [];
  for (let i = 0; i < 405; i += 1) {
    cards.push({
      uid: `panC${String(i).padStart(5, "0")}`,
      string: `Pan card ${i}`,
      plexus: { x: (i % 20) * 320, y: Math.floor(i / 20) * 200, w: 240, h: 140 },
    });
  }
  const f = mountUx({ cards, view: { initialViewport: { x: 0, y: 0, zoom: 1 } } });
  try {
    f.view.root.parentElement.className = "pxd-mount";
    await show(f);
    // Pan across the board with wheel burst
    f.stub.dispatch(f.view.root, "wheel", { deltaX: 1200, deltaY: 400, clientX: 400, clientY: 300 });
    // Keep firing mouse moves across the board every 20ms for 220ms (holding bgBudget sweepHoldKey!)
    for (let i = 0; i < 11; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      f.stub.flushFrames();
      f.stub.flushIdle();
      f.stub.dispatch(f.view.root, "pointermove", { pointerId: 1, buttons: 0, clientX: 200 + i * 12, clientY: 200 });
    }
    f.stub.flushFrames();
    f.stub.flushIdle();
    const visibleAttached = [...f.view.root.querySelectorAll(".pxd-item--card")];
    assert.ok(visibleAttached.length > 0, "visible cards attached after pan");
    const mounted = visibleAttached.filter((el) => !el.classList.contains("pxd-item--bare"));
    assert.ok(mounted.length > 0, `expected mounted cards even under continuous mouse move (got ${mounted.length}/${visibleAttached.length})`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Speed Wave 6: new on-screen cards preempt a stalled bgIdle margin timer and switch immediately to contentSoon", () => {
  const children = [];
  for (let i = 0; i < 405; i += 1) {
    children.push(blk(`gal${String(i).padStart(6, "0")}`, `Card ${i}`, { ":x": i * 300, ":y": 0, ":w": 220, ":h": 140 }, i));
  }
  const stub = createDomStub();
  const restore = stub.install();
  const prevPerf = globalThis.performance;
  let clock = 1000;
  try {
    globalThis.performance = { now: () => clock };
    const doc = stub.document;
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const laterQueue = [];
    let bgIdleCalls = 0;
    let bgIdleCancelled = 0;
    const timers = {
      idle: () => () => {},
      bgIdle: () => {
        bgIdleCalls += 1;
        return () => { bgIdleCancelled += 1; };
      },
      later: (fn, ms, label) => {
        const entry = { fn, ms, label, cancelled: false };
        laterQueue.push(entry);
        return () => { entry.cancelled = true; };
      },
    };
    const host = {
      graphEncrypted: () => false,
      renderString: (el, str) => { clock += 10; el.textContent = str; },
      unmount() {},
      blockString: () => null,
      blockChildren: () => [],
      pullTree: () => [],
      pullBoard: () => null,
      pagePreview: () => ({ exists: false, blocks: [] }),
    };
    const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
    const board = buildBoard({
      ":block/uid": "board0001",
      ":block/string": "{{[[diagram]]:Test}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": children,
    });
    const rects = worldRects(board);
    r.sync({ board, rects, dirty: null, structural: true });
    r.setLod("detail", 1);

    const drainSoon = () => {
      let guard = 0;
      while (guard++ < 50) {
        const idx = laterQueue.findIndex((e) => !e.cancelled && e.label === "content-soon");
        if (idx < 0) break;
        const [e] = laterQueue.splice(idx, 1);
        e.fn();
      }
    };

    // 1) Initial view covers gal000000; margin covers gal000001..gal000004.
    r.scheduleContent({ visibleRect: { x: 0, y: -100, w: 1500, h: 400 }, attachRect: { x: 0, y: -100, w: 250, h: 400 }, zoom: 1, tier: "detail" });
    drainSoon();
    assert.ok(bgIdleCalls >= 1, "margin cards armed bgIdle after in-view card mounted");
    assert.equal(itemsLayer.querySelector("[data-uid=gal000000]")?.classList.contains("pxd-item--bare"), false);

    // 2) Camera pans to gal000010 while bgIdle is stalled (never fires).
    r.scheduleContent({ visibleRect: { x: 2400, y: -100, w: 1500, h: 400 }, attachRect: { x: 2950, y: -100, w: 300, h: 400 }, zoom: 1, tier: "detail" });
    assert.ok(bgIdleCancelled >= 1, "stalled bgIdle margin handle cancelled when new in-view cards arrived");
    const soonEntries = laterQueue.filter((e) => !e.cancelled && e.label === "content-soon");
    assert.ok(soonEntries.length >= 1, "content-soon armed immediately for new on-screen cards");
    drainSoon();
    assert.equal(itemsLayer.querySelector("[data-uid=gal000010]")?.classList.contains("pxd-item--bare"), false, "on-screen card mounted without waiting for stalled bgIdle");
    r.dispose();
  } finally {
    globalThis.performance = prevPerf;
    restore();
  }
});
