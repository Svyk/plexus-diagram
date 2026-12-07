// E3: a card's height is automatic (it follows its text on edit exit, growing or shrinking) until the user sets it by
// hand with a height resize. Then it is fixed: it keeps that height, its text scrolls inside, and "Fit height" (or a
// double-click on the bottom grip) hands the height back to the text.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { normalizeItemLayout, serializeItemLayout } from "../src/model/schema.js";
import { buildBoard } from "../src/model/board.js";
import { MIN_SIZES, FIT_PAD } from "../src/model/schema.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";

afterEach(() => resetSessions());

test("E3 schema: fixedH reads and writes only as true, never on a section; old props read as automatic", () => {
  assert.equal(normalizeItemLayout({ x: 0, y: 0, w: 200, h: 100 }).fixedH, undefined);
  assert.equal(normalizeItemLayout({ fixedH: true }).fixedH, true);
  assert.equal(normalizeItemLayout({ fixedH: "yes" }).fixedH, undefined);
  assert.equal(normalizeItemLayout({ type: "section", fixedH: true }).fixedH, undefined);
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, w: 3, h: 4, fixedH: true }), { x: 1, y: 2, w: 3, h: 4, fixedH: true });
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, w: 3, h: 4, fixedH: false }), { x: 1, y: 2, w: 3, h: 4 });
  assert.equal(serializeItemLayout({ type: "section", fixedH: true }).fixedH, undefined);
  const b = buildBoard({
    ":block/uid": "b1", ":block/string": "b", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "old", ":block/string": "x", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 300 } }, ":block/children": [] },
      { ":block/uid": "fix", ":block/string": "y", ":block/order": 1, ":block/props": { ":plexus": { ":x": 0, ":y": 400, ":w": 200, ":h": 300, ":fixedH": true } }, ":block/children": [] },
    ],
  });
  assert.equal(b.items.get("old").fixedH, false, "an old board's card is automatic");
  assert.equal(b.items.get("old").h, 300, "and keeps its stored height when read");
  assert.equal(b.items.get("fix").fixedH, true);
});

// ---------------------------------------------------------------- session
const card = (uid, x, y, w = 200, h = 100, extra = {}) => ({ uid, string: uid, props: { plexus: { x, y, w, h, ...extra } } });
function setup(children) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  fake.clearLog();
  return { fake, host, session };
}
const plexus = (fake, uid) => fake.props(uid).plexus;

test("E3 session: a height resize fixes the height (merge-written); a width-only resize or a move does not", async () => {
  const a = card("a", 0, 0, 200, 100, { color: "blue" });
  a.props["other-ext"] = { keep: 1 };
  const { fake, session } = setup([a, card("b", 400, 0)]);
  await session.commitRects([{ uid: "b", x: 400, y: 0, w: 320, h: 100 }]);
  assert.equal(plexus(fake, "b").fixedH, undefined, "width only");
  await session.commitRects([{ uid: "b", x: 450, y: 20, w: 320, h: 100 }]);
  assert.equal(plexus(fake, "b").fixedH, undefined, "a move");
  await session.commitRects([{ uid: "a", x: 0, y: 0, w: 200, h: 260 }]);
  assert.deepEqual(plexus(fake, "a"), { x: 0, y: 0, w: 200, h: 260, color: "blue", fixedH: true });
  assert.deepEqual(fake.props("a")["other-ext"], { keep: 1 }, "the rest of the block props stay");
});

test("E3 session: edit exit leaves a fixed card alone; an automatic card grows, and with shrink fits down to its text", async () => {
  const { fake, session } = setup([card("fix", 0, 0, 200, 300, { fixedH: true }), card("auto", 400, 0, 200, 300), card("below", 400, 340)]);
  await session.growToFit("fix", 500);
  await session.growToFit("fix", 60, { shrink: true });
  assert.equal(plexus(fake, "fix").h, 300, "fixed: no regrow, no shrink");
  await session.growToFit("auto", 120);
  assert.equal(plexus(fake, "auto").h, 300, "without shrink the old grow-only call stays as it was");
  await session.growToFit("auto", 120, { shrink: true });
  assert.equal(plexus(fake, "auto").h, 120);
  assert.equal(plexus(fake, "below").y, 340, "neighbours are not pulled back");
  await session.growToFit("auto", 10, { shrink: true });
  assert.equal(plexus(fake, "auto").h, MIN_SIZES.card.h, "floored at the minimum card height");
});

test("E3 session: the shrink is one undo step", async () => {
  const { fake, session } = setup([card("auto", 0, 0, 200, 300)]);
  await session.growToFit("auto", 140, { shrink: true });
  assert.equal(plexus(fake, "auto").h, 140);
  fake.calls.length = 0;
  await session.undo();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 1);
});

test("E3 session: a fixed card that does not grow pushes nothing (E1)", async () => {
  const { fake, session } = setup([card("fix", 0, 0, 200, 100, { fixedH: true }), card("b", 0, 140)]);
  await session.growToFit("fix", 400);
  assert.equal(plexus(fake, "fix").h, 100);
  assert.equal(plexus(fake, "b").y, 140);
});

test("E3 session: Fit height and Reset size clear the mark, even when the height already fits", async () => {
  const { fake, session } = setup([card("a", 0, 0, 200, 180, { fixedH: true }), card("b", 400, 0, 260, 120, { fixedH: true }), card("c", 0, 400)]);
  await session.fitToContent("a", 180);
  assert.equal(plexus(fake, "a").fixedH, undefined);
  assert.equal(plexus(fake, "a").h, 180);
  await session.fitToContent("c", 260);
  assert.equal(plexus(fake, "c").y, 400, "c unchanged");
  assert.equal(plexus(fake, "c").h, 260);
  await session.resetSize(["b"]);
  assert.equal(plexus(fake, "b").fixedH, undefined);
});

// ---------------------------------------------------------------- view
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

// The editor fills the card (scrollHeight = the box) unless the measure lets it take its natural height.
function natural(editor, textH, boxH) {
  Object.defineProperty(editor, "scrollHeight", { configurable: true, get: () => (editor.style.minHeight === "0px" ? textH : Math.max(textH, boxH)) });
}

async function editAndExit(f, uid, textH) {
  const card = f.view.root.querySelector(`[data-uid=${uid}]`);
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true);
  natural(card.querySelector(".pxd-item__editor"), textH, 300);
  f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), false);
  return card;
}

test("E3 view: on edit exit an automatic card shrinks to its text and eases there; a fixed card is left alone", async () => {
  const f = mount({
    cards: [{ uid: "cardAU001", string: "Short", plexus: { ":h": 300 } }, { uid: "cardFX001", string: "Short", plexus: { ":h": 300, ":fixedH": true } }],
    host: noteHost(),
  });
  try {
    await show(f);
    const auto = await editAndExit(f, "cardAU001", 40);
    const grow = f.mutations.filter((m) => m[0] === "growToFit");
    assert.equal(grow.length, 1);
    assert.equal(grow[0][1], "cardAU001");
    assert.equal(grow[0][2], 40 + 20, "the text's natural height plus the card's padding");
    assert.deepEqual(grow[0][3], { shrink: true });
    assert.equal(auto.classList.contains("pxd-item--hease"), true, "the height eases");
    await editAndExit(f, "cardFX001", 900);
    assert.equal(f.mutations.filter((m) => m[0] === "growToFit").length, 1, "a fixed card neither grows nor shrinks");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 view: a fixed card is marked, and its bottom grip carries the fixed-height tooltip", async () => {
  const f = mount({ cards: [{ uid: "cardFX002", string: "Fixed", plexus: { ":fixedH": true } }, { uid: "cardAU002", string: "Auto" }] });
  try {
    await show(f);
    const fixed = f.view.root.querySelector("[data-uid=cardFX002]");
    const auto = f.view.root.querySelector("[data-uid=cardAU002]");
    assert.equal(fixed.classList.contains("pxd-item--fixedh"), true);
    assert.equal(auto.classList.contains("pxd-item--fixedh"), false);
    assert.equal(fixed.querySelector(".pxd-grip--bottom").getAttribute("data-tip"), "grip.fixed");
    assert.equal(auto.querySelector(".pxd-grip--bottom").getAttribute("data-tip"), null);
    assert.equal(TIP_TEXT["grip.fixed"].name, "Fixed height · double-click to fit");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 css: grip pin, overflow fade in the card's own surface, height ease off with reduced motion", () => {
  const css = readFileSync(new URL("../src/css/hepta-edit.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-item--fixedh \.pxd-grip\.pxd-grip--bottom::after \{[^}]*border-radius: 50%/);
  assert.match(css, /\.pxd-item--fixedh:not\(\.pxd-item--editing\)[^{]*::before \{[^}]*linear-gradient\(to bottom, transparent, var\(--pxd-fill, var\(--pxd-card\)\)\)/);
  assert.match(css, /pxd-item--hease \{\s*transition: height 160ms/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.pxd-root \.pxd-item\.pxd-item--hease \{\s*transition: none/);
  assert.doesNotMatch(css, /prefers-color-scheme|pxd-atlas|:has\(/);
  assert.equal(typeof FIT_PAD, "number");
});
