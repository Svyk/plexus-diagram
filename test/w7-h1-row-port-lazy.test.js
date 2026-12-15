import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mount as mountUx, show, tick } from "./fixtures/ux4-b.js";

afterEach(() => { resetSessions(); noteSpeedFlags({}); });

const HERO = { uid: "cardHero1", string: "Hero card", plexus: { x: 260, y: 220, w: 240, h: 180, kids: true }, children: [{ uid: "kidH00001", string: "Row one" }, { uid: "kidH00002", string: "Row two" }] };

async function mountHero() {
  const f = mountUx({ cards: [HERO], view: { initialViewport: { x: 0, y: 0, zoom: 1 } } });
  f.view.root.parentElement.className = "pxd-mount";
  await show(f);
  for (let i = 0; i < 4; i += 1) { await tick(20); f.stub.flushFrames(); f.stub.flushIdle(); }
  const hero = f.view.root.querySelector("[data-uid=cardHero1]");
  assert.ok(hero, "hero attached");
  const row1 = hero.querySelector("[data-pxd-row=kidH00001] .pxd-block__text");
  assert.ok(row1, "row mounted");
  let calls = 0;
  let under = row1;
  f.stub.document.elementFromPoint = () => { calls += 1; return under; };
  return { f, row1, calls: () => calls, reset: () => { calls = 0; }, setUnder: (n) => { under = n; } };
}

async function settleAll(f) {
  for (let i = 0; i < 10; i += 1) { await tick(25); f.stub.flushTimers?.(); f.stub.flushFrames(); f.stub.flushIdle(); }
}

const zoomAt = (f, x, y) => f.stub.dispatch(f.view.root, "wheel", { deltaX: 0, deltaY: -20, ctrlKey: true, deltaMode: 0, clientX: x, clientY: y });

test("a wheel zoom with the pointer over empty board reads no element at the pointer", async () => {
  const h = await mountHero();
  try {
    h.f.stub.dispatch(h.f.view.root, "pointermove", { pointerId: 1, buttons: 0, clientX: 1200, clientY: 800 });
    h.reset();
    zoomAt(h.f, 1200, 800);
    await settleAll(h.f);
    assert.equal(h.calls(), 0);
  } finally { h.f.view.dispose(); h.f.restore(); }
});

test("a zoom that ends with a card's row under the pointer reads once and shows the dot on that row", async () => {
  const h = await mountHero();
  try {
    h.f.stub.dispatch(h.row1, "pointermove", { pointerId: 1, buttons: 0, clientX: 340, clientY: 270 });
    h.f.view.root.querySelectorAll(".pxd-row-port").forEach((n) => n.remove?.());
    h.reset();
    zoomAt(h.f, 340, 270);
    zoomAt(h.f, 340, 270);
    await settleAll(h.f);
    assert.equal(h.calls(), 1, "one read for the settle");
    const port = h.f.view.root.querySelector(".pxd-row-port");
    assert.ok(port, "dot shown");
    assert.equal(port.getAttribute("data-pxd-row-port"), "kidH00001");
  } finally { h.f.view.dispose(); h.f.restore(); }
});

test("a zoom with the pointer over a chrome zone reads no element, and the dot hides", async () => {
  const h = await mountHero();
  try {
    h.f.stub.dispatch(h.row1, "pointermove", { pointerId: 1, buttons: 0, clientX: 340, clientY: 270 });
    const rail = h.f.view.root.querySelector(".pxd-rail");
    assert.ok(rail, "rail exists");
    rail.getBoundingClientRect = () => ({ left: 300, top: 240, width: 100, height: 100, right: 400, bottom: 340, x: 300, y: 240 });
    h.reset();
    zoomAt(h.f, 340, 270);
    await settleAll(h.f);
    assert.equal(h.calls(), 0);
    assert.equal(h.f.view.root.querySelectorAll(".pxd-row-port").length, 0);
  } finally { h.f.view.dispose(); h.f.restore(); }
});

test("rowPortLazy off keeps the 3.67.0 read after a settle over empty board", async () => {
  noteSpeedFlags({ rowPortLazy: false });
  const h = await mountHero();
  try {
    h.f.stub.dispatch(h.f.view.root, "pointermove", { pointerId: 1, buttons: 0, clientX: 1200, clientY: 800 });
    h.reset();
    zoomAt(h.f, 1200, 800);
    await settleAll(h.f);
    assert.ok(h.calls() >= 1);
  } finally { h.f.view.dispose(); h.f.restore(); }
});

// H1-3: a hover sweep on a big board with no chrome change reads the chrome zones once and takes the budget hold once.
import { sharedBgBudget } from "../src/bg-budget.js";

test("H1-3: thirty sweep moves query the chrome zones once and take the budget hold once", async () => {
  const cards = [HERO];
  for (let i = 0; i < 405; i += 1) cards.push({ uid: `padC${String(i).padStart(5, "0")}`, string: `Pad ${i}`, plexus: { x: 600 + (i % 20) * 260, y: 220 + Math.floor(i / 20) * 160, w: 220, h: 120 } });
  const f = mountUx({ cards, view: { initialViewport: { x: 0, y: 0, zoom: 1 } } });
  const budget = sharedBgBudget();
  const realHold = budget.hold;
  let holds = 0;
  try {
    f.view.root.parentElement.className = "pxd-mount";
    await show(f);
    for (let i = 0; i < 6; i += 1) { await tick(20); f.stub.flushFrames(); f.stub.flushIdle(); }
    const realQuery = f.view.root.querySelectorAll.bind(f.view.root);
    let zoneQueries = 0;
    f.view.root.querySelectorAll = (sel) => { if (String(sel).includes(".pxd-rail")) zoneQueries += 1; return realQuery(sel); };
    budget.hold = function hold(key, on) { if (on) holds += 1; return realHold.call(this, key, on); };
    const hero = f.view.root.querySelector("[data-uid=cardHero1]");
    const target = hero.querySelector("[data-pxd-row=kidH00001] .pxd-block__text");
    for (let i = 0; i < 30; i += 1) f.stub.dispatch(target, "pointermove", { pointerId: 1, buttons: 0, clientX: 330 + i, clientY: 270 });
    assert.ok(zoneQueries <= 1, `chrome zone queries: ${zoneQueries}`);
    assert.equal(holds, 1, "the sweep ran and took the hold once");
  } finally {
    budget.hold = realHold;
    f.view.dispose();
    f.restore();
  }
});
