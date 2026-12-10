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
import { MIN_SIZES } from "../src/model/schema.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";
import { FLUSH_RECHECK_MS } from "../src/view/cards.js";

// Fix R3 (live L1): an exit waits for Roam's own save before Plexus writes the typed text.
const RECHECK_WAIT = FLUSH_RECHECK_MS.reduce((a, b) => a + b, 0) + 60;
const afterRecheck = async (stub) => { await new Promise((r) => setTimeout(r, RECHECK_WAIT)); await settleEdit(stub); };

// A slow machine can only make the edit-exit path slower: wait, bounded by turns, until the step has happened.
const untilStep = async (stub, order, name) => {
  for (let turn = 0; turn < 400 && !order.some((o) => o[0] === name); turn += 1) {
    await new Promise((r) => setTimeout(r, 25));
    await settleEdit(stub);
  }
};

afterEach(() => resetSessions());

test("E3 schema: fixedH is true (hand-set), false (automatic) or missing (old card); never on a section", () => {
  assert.equal(normalizeItemLayout({ x: 0, y: 0, w: 200, h: 100 }).fixedH, undefined);
  assert.equal(normalizeItemLayout({ fixedH: true }).fixedH, true);
  assert.equal(normalizeItemLayout({ fixedH: false }).fixedH, false);
  assert.equal(normalizeItemLayout({ fixedH: "yes" }).fixedH, undefined);
  assert.equal(normalizeItemLayout({ type: "section", fixedH: true }).fixedH, undefined);
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, w: 3, h: 4, fixedH: true }), { x: 1, y: 2, w: 3, h: 4, fixedH: true });
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, w: 3, h: 4, fixedH: false }), { x: 1, y: 2, w: 3, h: 4, fixedH: false });
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, w: 3, h: 4 }), { x: 1, y: 2, w: 3, h: 4 });
  assert.equal(serializeItemLayout({ type: "section", fixedH: true }).fixedH, undefined);
  const b = buildBoard({
    ":block/uid": "b1", ":block/string": "b", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "old", ":block/string": "x", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 300 } }, ":block/children": [] },
      { ":block/uid": "fix", ":block/string": "y", ":block/order": 1, ":block/props": { ":plexus": { ":x": 0, ":y": 400, ":w": 200, ":h": 300, ":fixedH": true } }, ":block/children": [] },
      { ":block/uid": "aut", ":block/string": "z", ":block/order": 2, ":block/props": { ":plexus": { ":x": 0, ":y": 800, ":w": 200, ":h": 300, ":fixedH": false } }, ":block/children": [] },
    ],
  });
  assert.equal(b.items.get("old").fixedH, undefined, "an old board's card has no mark");
  assert.equal(b.items.get("old").h, 300, "and keeps its stored height when read");
  assert.equal(b.items.get("fix").fixedH, true);
  assert.equal(b.items.get("aut").fixedH, false);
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
  const { fake, session } = setup([card("fix", 0, 0, 200, 300, { fixedH: true }), card("auto", 400, 0, 200, 300, { fixedH: false }), card("below", 400, 340)]);
  await session.growToFit("fix", 500);
  await session.growToFit("fix", 60, { shrink: true });
  assert.equal(plexus(fake, "fix").h, 300, "fixed: no regrow, no shrink");
  await session.growToFit("auto", 120);
  assert.equal(plexus(fake, "auto").h, 300, "without shrink the old grow-only call stays as it was");
  await session.growToFit("auto", 120, { shrink: true });
  assert.equal(plexus(fake, "auto").h, 120);
  assert.equal(plexus(fake, "auto").fixedH, false, "still automatic");
  assert.equal(plexus(fake, "below").y, 340, "neighbours are not pulled back");
  await session.growToFit("auto", 10, { shrink: true });
  assert.equal(plexus(fake, "auto").h, MIN_SIZES.card.h, "floored at the minimum card height");
});

test("E3 session: a card with no mark (written before E3) grows with its text but never shrinks", async () => {
  const { fake, session } = setup([card("old", 0, 0, 200, 300)]);
  await session.growToFit("old", 120, { shrink: true });
  assert.equal(plexus(fake, "old").h, 300, "no surprise shrink of an old card");
  assert.equal(plexus(fake, "old").fixedH, undefined, "and nothing written");
  await session.growToFit("old", 420, { shrink: true });
  assert.equal(plexus(fake, "old").h, 420, "it still grows");
  assert.equal(plexus(fake, "old").fixedH, undefined, "growth does not add a mark");
});

test("E3 session: new note, block and text cards are marked automatic in the write that creates them", async () => {
  const { fake, session } = setup([]);
  const note = await session.createCard({ x: 0, y: 0, string: "Hello" });
  const ref = await session.createCard({ x: 400, y: 0, string: "((abcdefghi))" });
  const page = await session.createCard({ x: 800, y: 0, string: "[[Some page]]" });
  const text = await session.createText({ x: 0, y: 400, string: "Label" });
  const sticky = await session.createText({ x: 400, y: 400, string: "Sticky", look: "sticky" });
  assert.equal(plexus(fake, note).fixedH, false);
  assert.equal(plexus(fake, ref).fixedH, false);
  assert.equal(plexus(fake, text).fixedH, false);
  assert.equal(plexus(fake, page).fixedH, undefined, "a page card does not follow text");
  assert.equal(plexus(fake, sticky).fixedH, undefined, "stickies never carry the mark");
  const log = fake.writesLog();
  assert.equal(log.filter((e) => e[0] === "create").length, 5);
  assert.equal(log.filter((e) => e[0] !== "create" && e[1] === note).length, 0, "no extra write for the mark");
});

test("E3 session: a sticky's height resize, Fit height and Reset size never write the mark", async () => {
  const sticky = { uid: "st", string: "Sticky", props: { plexus: { type: "text", look: "sticky", x: 0, y: 0, w: 200, h: 200 } } };
  const { fake, session } = setup([sticky]);
  await session.commitRects([{ uid: "st", x: 0, y: 0, w: 200, h: 320 }]);
  assert.equal("fixedH" in plexus(fake, "st"), false);
  await session.fitToContent("st", 150);
  assert.equal("fixedH" in plexus(fake, "st"), false);
  await session.resetSize(["st"]);
  assert.equal("fixedH" in plexus(fake, "st"), false);
});

test("E3 session: the shrink is one undo step", async () => {
  const { fake, session } = setup([card("auto", 0, 0, 200, 300, { fixedH: false })]);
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

test("E3 session: Fit height and Reset size mark the card automatic, even when the height already fits", async () => {
  const { fake, session } = setup([card("a", 0, 0, 200, 180, { fixedH: true }), card("b", 400, 0, 260, 120, { fixedH: true }), card("c", 0, 400), card("d", 800, 0)]);
  await session.fitToContent("a", 180);
  assert.equal(plexus(fake, "a").fixedH, false, "false, not deleted");
  assert.equal(plexus(fake, "a").h, 180);
  await session.fitToContent("c", 260);
  assert.equal(plexus(fake, "c").y, 400, "c unchanged");
  assert.equal(plexus(fake, "c").h, 260);
  assert.equal(plexus(fake, "c").fixedH, false, "an old card becomes automatic when fitted");
  await session.resetSize(["b"]);
  assert.equal(plexus(fake, "b").fixedH, false);
  await session.fitToContent("d", 100);
  assert.equal(plexus(fake, "d").fixedH, false, "an old card that already fits gets the mark");
  fake.clearLog();
  await session.fitToContent("d", 100);
  assert.equal(fake.writesLog().length, 0, "already automatic and fitted: nothing to write");
});

test("E3 session: Fit height on many cards stays one undo step past the native chunk size", async () => {
  const many = [];
  for (let i = 0; i < 60; i++) many.push(card(`c${i}`, (i % 10) * 220, Math.floor(i / 10) * 200, 200, 100, { fixedH: true }));
  const { fake, host, session } = setup(many);
  const customs = [];
  const real = host.setCustomUndo?.bind(host);
  host.setCustomUndo = (c) => { customs.push(c); return real?.(c); };
  await session.fitToContent(many.map((c) => ({ uid: c.uid, h: 160 })));
  assert.equal(plexus(fake, "c59").h, 160);
  assert.equal(customs.filter(Boolean).length, 1, "one custom inverse covers every write");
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

// The rest body's natural height (text, child rows and the padding under task chips and badges), as Fit height reads it.
function restBody(card, h) {
  const body = card.querySelector(".pxd-item__body");
  Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => h });
}

async function editAndExit(f, uid, textH, { type = null, rest = null, wait = true } = {}) {
  const card = f.view.root.querySelector(`[data-uid=${uid}]`);
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true);
  natural(card.querySelector(".pxd-item__editor"), textH, 300);
  if (rest != null) restBody(card, rest);
  if (type != null) {
    const ta = card.querySelector(".pxd-item__editor textarea");
    ta.value = type;
    f.stub.dispatch(ta, "input", {});
  }
  f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), false);
  if (type != null && wait) await afterRecheck(f.stub);
  return card;
}
const grows = (f) => f.mutations.filter((m) => m[0] === "growToFit");

test("E3 view: on edit exit an automatic card shrinks to its rest body and eases there; a fixed card is left alone", async () => {
  const f = mount({
    cards: [{ uid: "cardAU001", string: "Short", plexus: { ":h": 300, ":fixedH": false } }, { uid: "cardFX001", string: "Short", plexus: { ":h": 300, ":fixedH": true } }],
    host: noteHost(),
  });
  try {
    await show(f);
    // The editor's text is 40 px, but the card at rest shows task chips: its rest body needs 96 px.
    const auto = await editAndExit(f, "cardAU001", 40, { type: "Short.", rest: 96, wait: false });
    const grow = grows(f);
    assert.equal(grow.length, 1);
    assert.equal(grow[0][1], "cardAU001");
    assert.equal(grow[0][2], 96, "the rest body, chips and badges included (not the editor plus a constant)");
    assert.deepEqual(grow[0][3], { shrink: true });
    assert.equal(auto.classList.contains("pxd-item--hease"), true, "the height eases");
    await editAndExit(f, "cardFX001", 900, { type: "Short and long", rest: 900 });
    assert.equal(grows(f).length, 1, "a fixed card neither grows nor shrinks");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 view: an edit exit with no text or child change writes nothing", async () => {
  const f = mount({ cards: [{ uid: "cardNC001", string: "Short", plexus: { ":h": 300, ":fixedH": false } }], host: noteHost() });
  try {
    await show(f);
    await editAndExit(f, "cardNC001", 40, { rest: 60 });
    assert.equal(grows(f).length, 0, "no shrink and no undo step for a look-only edit");
    await editAndExit(f, "cardNC001", 40, { rest: 600 });
    assert.equal(grows(f).length, 0, "no growth either");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 view: a card with no mark grows when its text needs it but never shrinks", async () => {
  const f = mount({ cards: [{ uid: "cardOL001", string: "Short", plexus: { ":h": 300 } }], host: noteHost() });
  try {
    await show(f);
    await editAndExit(f, "cardOL001", 40, { type: "Shorter", rest: 60 });
    assert.equal(grows(f).length, 0, "an old card does not shrink");
    await editAndExit(f, "cardOL001", 500, { type: "Much longer text", rest: 520 });
    assert.equal(grows(f).length, 1);
    assert.equal(grows(f)[0][2], 520);
    assert.equal(grows(f)[0][3], undefined, "a plain grow");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 view: a block-ref card marked automatic shrinks on exit too", async () => {
  const f = mount({ cards: [{ uid: "cardBR001", string: "((targ00001))", plexus: { ":h": 300, ":fixedH": false } }], host: { ...noteHost(), blockString: (u) => (u === "targ00001" ? "Target text" : null) } });
  try {
    await show(f);
    await editAndExit(f, "cardBR001", 40, { type: "Target", rest: 70 });
    const grow = grows(f);
    assert.equal(grow.length, 1);
    assert.equal(grow[0][1], "cardBR001");
    assert.deepEqual(grow[0][3], { shrink: true });
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E3 view: the typed text is written before the height change (two undo steps, text first)", async () => {
  const order = [];
  let release = null;
  const late = new Promise((r) => { release = r; });
  const f = mount({
    cards: [{ uid: "cardUR001", string: "Short", plexus: { ":h": 120, ":fixedH": false } }],
    host: {
      ...noteHost(),
      blockString: () => "Short",
      updateString: (uid, value) => { order.push(["updateString", uid, value]); return late.then(() => order.push(["updated"])); },
    },
    session: { growToFit: (...args) => { order.push(["growToFit", ...args]); return Promise.resolve(); } },
  });
  try {
    await show(f);
    const exit = editAndExit(f, "cardUR001", 400, { type: "Short\nand\nmany\nmore\nlines", rest: 420 });
    await untilStep(f.stub, order, "updateString");
    await afterRecheck(f.stub);
    assert.deepEqual(order.map((o) => o[0]), ["updateString"], "the layout waits while Roam has not taken the text");
    release();
    await exit;
    await settleEdit(f.stub);
    assert.deepEqual(order.map((o) => o[0]), ["updateString", "updated", "growToFit"], "text first, then the layout");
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
  assert.match(css, /\.pxd-item--fixedh:not\(\.pxd-item--editing\)[^{]*::before \{[^}]*linear-gradient\(to bottom, transparent, var\(--pxd-fill, transparent\)\), linear-gradient\(to bottom, transparent, var\(--pxd-card\)\)/);
  assert.match(css, /pxd-item--hease \{\s*transition: height 160ms/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.pxd-root \.pxd-item\.pxd-item--hease \{\s*transition: none/);
  assert.doesNotMatch(css, /prefers-color-scheme|pxd-atlas|:has\(/);
});

// ---------------------------------------------------------------- dark mode: the computed fade and ring colours
// The DOM stub has no cascade, so this resolves the real custom properties by hand: the light tokens, then the
// .bp3-dark block over them, then the card's palette class, the way the browser would for a blue card in dark mode.
function declsOf(css, selectorTest) {
  const out = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const sels = m[1].split(",").map((x) => x.trim());
    if (!sels.some(selectorTest)) continue;
    for (const d of m[2].split(";")) {
      const i = d.indexOf(":");
      if (i < 0) continue;
      const k = d.slice(0, i).trim();
      if (k.startsWith("--")) out[k] = d.slice(i + 1).trim();
    }
  }
  return out;
}
function resolveVars(expr, vars) {
  for (let i = 0; i < 20 && /var\(/.test(expr); i++) {
    expr = expr.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/, (_, name, fb) => (name in vars ? vars[name] : (fb ?? "")).trim());
  }
  return expr;
}
const topLevel = (s) => {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
};
function darkBlueVars() {
  const base = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return {
    ...declsOf(base, (x) => x === ".pxd-root"),
    ...declsOf(base, (x) => x === ".bp3-dark .pxd-root"),
    ...declsOf(base, (x) => x === ".pxd-c-blue"),
  };
}
// The last rule that names the selector and sets the property wins, as in the cascade (same specificity).
function ruleValue(css, selectorPart, prop) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  let value = null;
  while ((m = re.exec(clean))) {
    if (!m[1].includes(selectorPart)) continue;
    const hit = m[2].split(";").map((d) => d.trim()).find((d) => d.startsWith(`${prop}:`));
    if (hit) value = hit.slice(prop.length + 1).trim();
  }
  return value;
}
const visible = (c) => Boolean(c) && c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c);

test("E3 dark mode: a blue fixed-height card under .bp3-dark keeps a visible fade and a visible pin ring", () => {
  const vars = darkBlueVars();
  assert.equal(vars["--pxd-fill"] && resolveVars(vars["--pxd-fill"], vars), "transparent", "dark mode clears the blue fill");
  assert.equal(resolveVars("var(--pxd-card)", vars), "#26333f");
  const css = readFileSync(new URL("../src/css/hepta-edit.css", import.meta.url), "utf8");
  const fade = ruleValue(css, ".pxd-item.pxd-item--card.pxd-item--fixedh:not(.pxd-item--editing)", "background");
  const ends = topLevel(resolveVars(fade, vars)).map((layer) => topLevel(layer.replace(/^linear-gradient\(|\)$/g, "")).pop());
  assert.ok(ends.some(visible), `the fade ends in a visible colour (${ends.join(" | ")})`);
  const ring = ruleValue(css, ".pxd-item--fixedh .pxd-grip.pxd-grip--bottom::after", "box-shadow");
  const rings = topLevel(resolveVars(ring, vars)).map((s) => s.split(/\s+/).pop());
  assert.ok(rings.some(visible), `the pin ring has a visible colour (${rings.join(" | ")})`);
});

test("E3 css: a non-sticky text card with a fixed height fades into the board's colour; stickies get no pin", async () => {
  const css = readFileSync(new URL("../src/css/hepta-edit.css", import.meta.url), "utf8");
  const fade = ruleValue(css, ".pxd-item.pxd-item--text.pxd-item--fixedh", "background");
  assert.match(fade, /var\(--pxd-label-bg, var\(--pxd-surface\)\)/);
  const f = mount({
    cards: [
      { uid: "textFX001", string: "Label", plexus: { ":type": "text", ":fixedH": true } },
      { uid: "stckFX001", string: "Sticky", plexus: { ":type": "text", ":look": "sticky", ":fixedH": true } },
    ],
  });
  try {
    await show(f);
    const text = f.view.root.querySelector("[data-uid=textFX001]");
    const sticky = f.view.root.querySelector("[data-uid=stckFX001]");
    assert.equal(text.classList.contains("pxd-item--fixedh"), true);
    assert.equal(sticky.classList.contains("pxd-item--fixedh"), false, "a sticky never shows the pinned grip");
    assert.equal(sticky.querySelector(".pxd-grip--bottom")?.getAttribute("data-tip") ?? null, null);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R3 must-fix 4: a block-ref card is measured after its typed text lands, from a rest body mounted again", async () => {
  let landed = false;
  let release = null;
  const late = new Promise((r) => { release = r; });
  const readsAfter = [];
  const f = mount({
    cards: [{ uid: "cardBR002", string: "((targ00002))", plexus: { ":h": 300, ":fixedH": false } }],
    host: {
      ...noteHost(),
      blockString: (u) => {
        if (landed) readsAfter.push(u);
        return u === "targ00002" ? (landed ? "One\ntwo\nthree\nfour\nfive\nsix" : "One") : null;
      },
      updateString: () => late.then(() => { landed = true; }),
    },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardBR002]");
    const body = card.querySelector(".pxd-item__body");
    Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => (landed ? 400 : 70) });
    const exit = editAndExit(f, "cardBR002", 40, { type: "One\ntwo\nthree\nfour\nfive\nsix" });
    await afterRecheck(f.stub);
    assert.equal(grows(f).length, 0, "nothing is measured while Roam has not taken the text");
    release();
    await exit;
    await settleEdit(f.stub);
    const grow = grows(f);
    assert.equal(grow.length, 1);
    assert.equal(grow[0][2], 400, "the six lines, not the one line the card showed before the write");
    assert.equal(grow[0][3], undefined, "a grow, not a shrink to the old text");
    assert.ok(readsAfter.includes("targ00002"), "the rest body was mounted again from the written text");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R3 must-fix 4: a card edited again before its text lands is not resized", async () => {
  let release = null;
  const late = new Promise((r) => { release = r; });
  const f = mount({
    cards: [{ uid: "cardRE001", string: "Short", plexus: { ":h": 120, ":fixedH": false } }],
    host: { ...noteHost(), blockString: () => "Short", updateString: () => late },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardRE001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    natural(card.querySelector(".pxd-item__editor"), 400, 300);
    restBody(card, 420);
    const ta = card.querySelector(".pxd-item__editor textarea");
    ta.value = "Short\nand\nmore";
    f.stub.dispatch(ta, "input", {});
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false);
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    // Fix R4: opening it again writes the waiting text first; the editor opens once that write lands.
    release();
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true, "editing again");
    await settleEdit(f.stub);
    await settleEdit(f.stub);
    assert.equal(grows(f).length, 0, "no height change under an open editor");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R3 must-fix 4: an automatic card with child bullets shrinks to its rest body too", async () => {
  const f = mount({ cards: [{ uid: "cardKD001", string: "Parent", plexus: { ":h": 300, ":fixedH": false, ":kids": true } }], host: noteHost() });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardKD001]");
    const target = card.querySelector(".pxd-item__string") || card.querySelector(".pxd-item__body") || card;
    f.stub.dispatch(target, "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    natural(card.querySelector(".pxd-item__editor"), 40, 300);
    const ta = card.querySelector(".pxd-item__editor textarea");
    ta.value = "Parent.";
    f.stub.dispatch(ta, "input", {});
    restBody(card, 96);
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false);
    const grow = grows(f);
    assert.equal(grow.length, 1);
    assert.equal(grow[0][2], 96);
    assert.deepEqual(grow[0][3], { shrink: true });
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R3 live L1: when Roam saves the typed text itself on the blur, Plexus writes no second copy (no empty undo step)", async () => {
  let stored = "Short";
  const order = [];
  const f = mount({
    cards: [{ uid: "cardRS001", string: "Short", plexus: { ":h": 120, ":fixedH": false } }],
    host: {
      ...noteHost(),
      blockString: () => stored,
      updateString: (uid, value) => { order.push(["updateString", uid, value]); stored = value; return Promise.resolve(); },
    },
    session: { growToFit: (...args) => { order.push(["growToFit", ...args]); return Promise.resolve(); } },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardRS001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    const ta = card.querySelector(".pxd-item__editor textarea");
    // Roam saves a blurred block a moment later, through its own queue.
    ta.focus();
    const blur = ta.blur;
    ta.blur = () => { blur.call(ta); const v = ta.value; setTimeout(() => { order.push(["roamSave"]); stored = v; }, 10); };
    natural(card.querySelector(".pxd-item__editor"), 400, 300);
    restBody(card, 420);
    ta.value = "Short\nand\nmany\nmore\nlines";
    f.stub.dispatch(ta, "input", {});
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    await untilStep(f.stub, order, "growToFit");
    await afterRecheck(f.stub);
    assert.deepEqual(order.map((o) => o[0]), ["roamSave", "growToFit"], "Roam's save is the one text step, then the layout");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

for (const [name, plexus, byGrip] of [
  ["a fixed-height block-ref card", { ":h": 300, ":fixedH": true }, false],
  ["Fit height mid-edit (a bottom-grip double-click, exit with fit: false)", { ":h": 300, ":fixedH": false }, true],
]) {
  test(`Fix R4 note 1: ${name} mounts its rest body again once the written ref text lands`, async () => {
    let landed = false;
    let release = null;
    const late = new Promise((r) => { release = r; });
    const readsAfter = [];
    const f = mount({
      cards: [{ uid: "cardBR003", string: "((targ00003))", plexus }],
      host: {
        ...noteHost(),
        blockString: (u) => {
          if (landed) readsAfter.push(u);
          return u === "targ00003" ? (landed ? "One\ntwo\nthree" : "One") : null;
        },
        updateString: () => late.then(() => { landed = true; }),
      },
    });
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardBR003]");
      f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
      await settleEdit(f.stub);
      const ta = card.querySelector(".pxd-item__editor textarea");
      ta.value = "One\ntwo\nthree";
      f.stub.dispatch(ta, "input", {});
      if (byGrip) f.stub.dispatch(card.querySelector(".pxd-grip--bottom"), "dblclick", { clientX: 100, clientY: 300 });
      else f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
      await settleEdit(f.stub);
      assert.equal(card.classList.contains("pxd-item--editing"), false, "the edit closed");
      await afterRecheck(f.stub);
      release();
      await settleEdit(f.stub);
      await settleEdit(f.stub);
      assert.ok(readsAfter.includes("targ00003"), "the rest body was mounted again from the written text");
    } finally {
      f.view.dispose();
      f.restore();
    }
  });
}
