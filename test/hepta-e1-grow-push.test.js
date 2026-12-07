// E1: a card that grows (edit exit, Fit height) makes room. What it now covers moves down or right, never up or left,
// in the same undo step as the growth; cards pushed together move by one delta so their edges stay lined up.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { FIT_PUSH_CAP, buildBoard, sectionFitClearPlan, worldRects } from "../src/model/board.js";
import { FIT_PAD } from "../src/model/schema.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

const card = (uid, x, y, w = 200, h = 100, extra = {}) => ({ uid, string: `[[${uid}]]`, props: { plexus: { x, y, w, h, ...extra } } });
const section = (uid, x, y, w, h, children = [], extra = {}) => ({
  uid, string: uid, props: { plexus: { type: "section", x, y, w, h, ...extra } }, children,
});

function toNode(spec, i = 0) {
  return {
    ":block/uid": spec.uid,
    ":block/string": spec.string,
    ":block/order": i,
    ":block/props": { ":plexus": spec.props.plexus },
    ":block/children": (spec.children || []).map(toNode),
  };
}
const boardOf = (kids) => buildBoard({ ":block/uid": "b1", ":block/string": "b", ":block/props": { ":plexus": { v: 2 } }, ":block/children": kids.map(toNode) });

// The plan for `uid` grown to height `h` (world rects).
function grow(kids, uid, h, opts = {}) {
  const board = boardOf(kids);
  const rects = worldRects(board);
  const before = rects.get(uid);
  const world = new Map(rects);
  world.set(uid, { ...before, h });
  return { rects, plan: sectionFitClearPlan(board, world, [uid], { grownCards: new Map([[uid, before]]), ...opts }) };
}
const at = (plan, rects, uid) => plan.world.get(uid) ?? rects.get(uid);

test("E1 model: a root card grown over the card below pushes it down, clear of the new bottom", () => {
  const { rects, plan } = grow([card("a", 0, 0), card("b", 0, 140), card("side", 400, 0)], "a", 300);
  assert.deepEqual(plan.moved, ["b"]);
  assert.equal(at(plan, rects, "b").y, 300 + FIT_PAD);
  assert.equal(at(plan, rects, "b").x, 0, "pushed straight down");
  assert.deepEqual(at(plan, rects, "side"), rects.get("side"), "a card beside the growth stays");
});

test("E1 model: without grownCards the grown card pushes nothing (old behaviour stays for other callers)", () => {
  const board = boardOf([card("a", 0, 0), card("b", 0, 140)]);
  const rects = worldRects(board);
  const world = new Map(rects);
  world.set("a", { ...rects.get("a"), h: 300 });
  assert.deepEqual(sectionFitClearPlan(board, world, ["a"]).moved, []);
});

test("E1 model: cards pushed together move by one delta, so a row that lined up still lines up", () => {
  // b and c sit side by side under a, at different heights; a covers both.
  const { rects, plan } = grow([card("a", 0, 0, 500), card("b", 0, 130), card("c", 260, 170)], "a", 300);
  const db = at(plan, rects, "b").y - rects.get("b").y;
  const dc = at(plan, rects, "c").y - rects.get("c").y;
  assert.equal(db, dc, "one delta for both");
  assert.equal(at(plan, rects, "b").y, 300 + FIT_PAD, "the delta clears the nearest one");
  assert.equal(at(plan, rects, "c").y - at(plan, rects, "b").y, 40, "their offset is kept");
});

test("E1 model: a column under the grown card keeps its spacing (the chained card moves by the same delta)", () => {
  const { rects, plan } = grow([card("a", 0, 0), card("b", 0, 130), card("c", 0, 260)], "a", 320);
  const db = at(plan, rects, "b").y - rects.get("b").y;
  const dc = at(plan, rects, "c").y - rects.get("c").y;
  assert.ok(db > 0);
  assert.equal(dc, db, "c moved as much as b");
  assert.deepEqual(new Set(plan.moved), new Set(["b", "c"]));
});

test("E1 model: a card beside the growth goes right; nothing ever goes up or left", () => {
  // a grows wider over b on its right; d above-left never moves.
  const board = boardOf([card("d", -300, -200), card("a", 0, 0), card("b", 240, 0)]);
  const rects = worldRects(board);
  const before = rects.get("a");
  const world = new Map(rects);
  world.set("a", { ...before, w: 400 });
  const plan = sectionFitClearPlan(board, world, ["a"], { grownCards: new Map([["a", before]]) });
  assert.deepEqual(plan.moved, ["b"]);
  assert.equal(at(plan, rects, "b").x, 400 + FIT_PAD);
  assert.equal(at(plan, rects, "b").y, 0);
  for (const u of plan.moved) {
    const r = at(plan, rects, u);
    assert.ok(r.x >= rects.get(u).x && r.y >= rects.get(u).y, `${u} moved up or left`);
  }
});

test("E1 model: a card above the grown card is never pulled into a push, even when the growth covers it", () => {
  // The grown frame reaches up over `up` (its top moved with a rebase), which did not overlap the frame before.
  // Pushes go down or right only, so `up` stays where it is.
  const board = boardOf([card("up", 0, -40), card("a", 0, 100)]);
  const rects = worldRects(board);
  const before = rects.get("a");
  const world = new Map(rects);
  world.set("a", { ...before, y: 0, h: 400 });
  const r = (u) => world.get(u);
  const hit = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
  assert.equal(hit(before, rects.get("up")), false, "no overlap before");
  assert.equal(hit(r("a"), rects.get("up")), true, "the growth covers it");
  const plan = sectionFitClearPlan(board, world, ["a"], { grownCards: new Map([["a", before]]) });
  assert.deepEqual(plan.moved, []);
  assert.deepEqual(at(plan, rects, "up"), rects.get("up"));
});

test("E1 model: with section fitting off, a grown root card still pushes and no section grows", () => {
  const { rects, plan } = grow([card("a", 0, 0), card("b", 0, 140), section("S", 400, 0, 260, 200, [card("m", 24, 40)])], "a", 300, { fitSections: false });
  assert.deepEqual(plan.moved, ["b"]);
  assert.equal(at(plan, rects, "b").y, 300 + FIT_PAD);
  assert.deepEqual(plan.grown, []);
});

test("E1 model: a sibling that already overlapped stays; a pinned card is an obstacle the push goes past", () => {
  const { rects, plan } = grow([
    card("a", 0, 0),
    card("over", 100, 50),
    card("b", 0, 140),
    card("pin", 0, 340, 200, 100, { pinned: true }),
  ], "a", 300);
  assert.deepEqual(at(plan, rects, "over"), rects.get("over"), "overlapped before: left alone");
  assert.deepEqual(at(plan, rects, "pin"), rects.get("pin"), "pinned never moves");
  assert.ok(at(plan, rects, "b").y >= 440 + FIT_PAD, `b goes on past the pinned card (${at(plan, rects, "b").y})`);
  assert.ok(!plan.moved.includes("pin") && !plan.moved.includes("over"));
});

test("E1 model: a card in a section pushes its sibling and the section still fits around both", () => {
  const { rects, plan } = grow([
    section("S", 0, 0, 260, 300, [card("a", 24, 40), card("b", 24, 160)]),
  ], "a", 260);
  assert.ok(plan.moved.includes("b"));
  const s = at(plan, rects, "S");
  const b = at(plan, rects, "b");
  assert.ok(s.y + s.h >= b.y + b.h + FIT_PAD - 0.01, "the section grew around the pushed card");
});

test("E1 model: the push count stays capped", () => {
  const kids = [card("a", 0, 0, 200 * (FIT_PUSH_CAP + 5), 100)];
  for (let i = 0; i < FIT_PUSH_CAP + 5; i++) kids.push(card(`c${i}`, i * 200, 140, 180));
  const { plan } = grow(kids, "a", 300);
  assert.equal(plan.moved.length, FIT_PUSH_CAP);
});

// ---------------------------------------------------------------- session: one txn, one undo
function setup(children) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  fake.clearLog();
  return { fake, host, session };
}
const plexus = (fake, uid) => fake.props(uid).plexus;
const updated = (fake) => fake.writesLog().filter((e) => e[0] === "update").map((e) => e[1]);

test("E1 session: growToFit grows the card and pushes the one below, one undo step takes back both", async () => {
  const { fake, session } = setup([card("a", 0, 0), card("b", 0, 140), card("far", 600, 600)]);
  await session.growToFit("a", 320);
  assert.equal(plexus(fake, "a").h, 320);
  assert.equal(plexus(fake, "b").y, 320 + FIT_PAD);
  assert.deepEqual(plexus(fake, "far"), { x: 600, y: 600, w: 200, h: 100 });
  assert.deepEqual(updated(fake).sort(), ["a", "b"]);
  fake.calls.length = 0;
  await session.undo();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 2, "growth and push undone by one Cmd+Z");
});

test("E1 session: Fit height that grows a card pushes too; one that shrinks pulls nothing back", async () => {
  const { fake, session } = setup([card("a", 0, 0), card("b", 0, 140)]);
  await session.fitToContent("a", 260);
  assert.equal(plexus(fake, "b").y, 260 + FIT_PAD);
  await session.fitToContent("a", 80);
  assert.equal(plexus(fake, "a").h, 80);
  assert.equal(plexus(fake, "b").y, 260 + FIT_PAD, "no surprise moves when a card shrinks");
});

test("E1 session: with Auto-fit sections off a growing root card still pushes; a card in a section does not", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children: [
    card("a", 0, 0), card("b", 0, 140),
    section("S", 600, 0, 260, 300, [card("m", 24, 40), card("n", 24, 160)]),
  ] });
  const session = acquireSession("b1", { host, linkDelay: 0, settings: { "auto-fit-sections": false } });
  fake.clearLog();
  await session.growToFit("a", 300);
  assert.equal(plexus(fake, "b").y, 300 + FIT_PAD, "the root card pushes");
  await session.growToFit("m", 260);
  assert.equal(plexus(fake, "m").h, 260);
  assert.equal(plexus(fake, "n").y, 160, "inside a section nothing moves");
  assert.equal(plexus(fake, "S").h, 300, "and the section does not fit");
});

// ---------------------------------------------------------------- view: the typing preview pushes, writes nothing
function noteHost() {
  return {
    renderBlock(el, uid) {
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      el.append(ta);
    },
  };
}

test("E1 view: while a card grows in its editor, the card below is shown pushed down (gliding) and nothing is written", async () => {
  const f = mount({
    cards: [{ uid: "cardGA001", string: "Grows" }, { uid: "cardGB001", string: "Below", plexus: { ":x": 0, ":y": 140 } }],
    host: noteHost(),
  });
  try {
    await show(f);
    const a = f.view.root.querySelector("[data-uid=cardGA001]");
    const b = f.view.root.querySelector("[data-uid=cardGB001]");
    assert.equal(b.style.transform, "translate(0px, 140px)");
    f.stub.dispatch(a.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(a.classList.contains("pxd-item--editing"), true);
    // The card's editor grows to 300 px: the ResizeObserver reports it.
    Object.defineProperty(a, "offsetHeight", { configurable: true, get: () => 300 });
    const before = f.mutations.length;
    for (const ob of [...f.stub.observers]) if (ob.cb && ob.active && !ob.targets) ob.cb([]);
    assert.equal(b.style.transform, `translate(0px, ${300 + FIT_PAD}px)`, "shown below the grown card");
    assert.equal(b.classList.contains("pxd-item--glide"), true, "eases there");
    assert.equal(f.mutations.length, before, "no write while typing");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E1 css: the glide eases transform only, and is off with reduced motion", () => {
  const css = readFileSync(new URL("../src/css/hepta-edit.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-root:not\(\.pxd-root--motion-off\) \.pxd-item\.pxd-item--glide[^{]*\{\s*transition: transform 160ms/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*pxd-item--glide[\s\S]*transition: none/);
  assert.doesNotMatch(css, /pxd-atlas|:has\(/);
});
