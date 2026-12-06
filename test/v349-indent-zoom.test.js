// v3.49: Option A level-1 rail, Roam-style child zoom-in (crumb bar + focal block), Shift+Enter focusing the new child in
// the open editor, and keys kept while an existing card's editor mounts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createTypeAhead } from "../src/view/type-ahead.js";
import { blk, crumbLabels, mount, pulled, realClick, settleEdit, show, testTree, tick } from "./fixtures/ux4-b.js";

// ---------------------------------------------------------------- CSS geometry (declared rules, no layout in the stub)
const css = (name) => readFileSync(new URL(`../src/css/${name}`, import.meta.url), "utf8");
const OUTLINE_CSS = css("ux3-outline.css");
const UX4_CSS = css("ux4-children.css");
const KIDS_CSS = css("card-kids.css");

function rules(text) {
  const out = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = {};
    for (const part of m[2].split(";")) {
      const at = part.indexOf(":");
      if (at < 0) continue;
      decl[part.slice(0, at).trim()] = part.slice(at + 1).replace(/!important/, "").trim();
    }
    const sels = [];
    let depth = 0;
    let cur = "";
    for (const ch of m[1]) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) { sels.push(cur); cur = ""; } else cur += ch;
    }
    sels.push(cur);
    for (const sel of sels) out.push({ sel: sel.trim().replace(/\s+/g, " "), decl });
  }
  return out;
}

const RULES = [...rules(OUTLINE_CSS), ...rules(UX4_CSS)];
const decl = (sel, prop) => {
  let hit;
  for (const r of RULES) if (r.sel === sel && r.decl[prop] !== undefined) hit = r.decl[prop];
  return hit;
};
const TOKENS = (() => {
  const out = {};
  for (const r of RULES) {
    if (r.sel !== ".pxd-root .pxd-item.pxd-item--ol") continue;
    for (const [k, v] of Object.entries(r.decl)) if (k.startsWith("--")) out[k] = v;
  }
  return out;
})();
function px(value, z = 1) {
  if (value === undefined) return NaN;
  let expr = String(value);
  for (let i = 0; i < 4; i += 1) {
    expr = expr.replace(/var\((--[\w-]+)(?:,\s*([^()]+))?\)/g, (_, name, fb) => {
      if (name === "--pxd-ed-z") return String(z);
      return TOKENS[name] !== undefined ? `(${TOKENS[name]})` : (fb ?? "NaN");
    });
  }
  expr = expr.replace(/calc/g, "").replace(/(-?\d*\.?\d+)px/g, "$1");
  if (/[^\d\s.+\-*/()]/.test(expr)) return NaN;
  return Function(`"use strict"; return (${expr});`)();
}

const D = ".pxd-root .pxd-item.pxd-item--ol";
const L1 = `${D}:not(.pxd-item--focused):not(.pxd-item--page) > .pxd-item__body > .pxd-block`;
const ZOOM = `${D}.pxd-item--focused:not(.pxd-item--page) > .pxd-item__body > .pxd-outline--zoomed`;
const E = ".pxd-root .pxd-item.pxd-item--ol.pxd-item--editing > .pxd-item__body > .pxd-item__editor:not(.pxd-page-edit)";
const TOP = `${E} > .rm-api-render--block > .roam-block-container`;
const FE = ".pxd-root .pxd-item.pxd-item--ol.pxd-item--editing.pxd-item--focusedit > .pxd-item__body > .pxd-item__editor:not(.pxd-page-edit) > .rm-api-render--block > .roam-block-container";
const ZOOMS = [1, 0.88, 0.6, 1.5];

const step = () => px(decl(`${D} .pxd-block__children`, "margin-left")) ;
const bulletAndGap = () => px(decl(`${D} .pxd-outline__bullet`, "width")) + px(decl(`${D} .pxd-outline__bullet`, "margin-right"));
const editStep = (z) => {
  const controls = `${E} .rm-block-children .rm-block-main > :is(.controls, .rm-block__controls)`;
  return { nested: px(decl(`${E} .rm-block-children`, "margin-left"), z), bullet: px(decl(controls, "width"), z) + px(decl(controls, "margin-right"), z) };
};

test("v3.49 A: rail tokens are on the outline card", () => {
  assert.equal(TOKENS["--pxd-ol-rail-indent"], "7px");
  assert.equal(TOKENS["--pxd-ol-rail-gap"], "7px");
  assert.equal(TOKENS["--pxd-ol-rail-w"], "1.5px");
  assert.equal(TOKENS["--pxd-ol-rail-top"], "5px");
  assert.equal(TOKENS["--pxd-ol-focal"], "15px");
});

test("v3.49 A: level-1 rows sit on the rail; rest and edit put text and rail at the same x at depth 1-3 and every zoom", () => {
  const rail = px(decl(L1, "margin-left")) + px(decl(L1, "padding-left"));
  assert.equal(rail, 14);
  assert.equal(decl(`${L1}::before`, "content"), '""');
  const restRailX = px(decl(L1, "margin-left")) + px(decl(`${L1}::before`, "left"));
  for (const z of ZOOMS) {
    const top = px(decl(`${TOP} > .rm-block-children`, "margin-left"), z) + px(decl(`${TOP} > .rm-block-children`, "padding-left"), z);
    const { nested, bullet } = editStep(z);
    for (const depth of [1, 2, 3]) {
      const rest = rail + (depth - 1) * step() + bulletAndGap();
      const edit = (top + (depth - 1) * nested + bullet) / z;
      assert.ok(Math.abs(rest - edit) < 0.01, `depth ${depth} zoom ${z}: rest ${rest} vs edit ${edit}`);
    }
    const bar = `${TOP} > .rm-block-children > .rm-multibar`;
    const editRailX = (px(decl(`${TOP} > .rm-block-children`, "margin-left"), z) + px(decl(bar, "left"), z)) / z;
    assert.ok(Math.abs(restRailX - editRailX) < 0.01, `rail x zoom ${z}`);
    assert.ok(Math.abs(px(decl(`${L1}::before`, "width")) - px(decl(bar, "width"), z) / z) < 0.01, `rail width zoom ${z}`);
    // The 5px over the first level-1 row, in both (excluding page cards).
    const restTop = px(decl(`${D}:not(.pxd-item--focused):not(.pxd-item--page) > .pxd-item__body > :is(.pxd-item__string, .pxd-item__taskline) + .pxd-block`, "margin-top"));
    const editTop = px(decl(`${TOP} > .rm-block-children > :is(.roam-block-container:first-child, .rm-multibar + .roam-block-container)`, "margin-top"), z) / z;
    assert.equal(restTop, 5);
    assert.ok(Math.abs(editTop - restTop) < 0.01);
  }
  // A level-2 thread line lands on the level-1 bullet's centre: rail inset + half the bullet.
  const thread = rail + step() + px(decl(`${D} .pxd-block__children::before`, "left"));
  assert.equal(thread, rail + px(TOKENS["--pxd-ol-bullet"]) / 2);
  // The fold caret hangs 12px left of the line; the 14px inset keeps it inside the card body.
  assert.ok(px(TOKENS["--pxd-ol-caret"]) <= rail);
});

test("v3.49 A: an editor block with no children yet adds no height (no margin on the children box, rail can collapse)", () => {
  const box = `${TOP} > .rm-block-children`;
  assert.equal(decl(box, "margin-top"), undefined, "the top space is on the first row, not on the (maybe empty) box");
  assert.equal(decl(`${E} .rm-block-children`, "margin-top"), "0");
  const bar = `${box} > .rm-multibar`;
  assert.equal(decl(bar, "min-height"), "0");
  assert.equal(decl(bar, "top"), "0");
  assert.equal(decl(bar, "bottom"), "0");
});

test("v3.49 B: zoomed-in rest and edit agree: no bullet on the focal block, focal size, children on the rail", () => {
  assert.equal(decl(`${ZOOM} > .pxd-outline__line > :is(.pxd-outline__bullet, .pxd-outline__caret)`, "display"), "none");
  assert.equal(decl(`${FE} > .rm-block-main > :is(.controls, .rm-block__controls)`, "display"), "none");
  const restText = `${ZOOM} > .pxd-outline__line > .pxd-block__text`;
  assert.equal(px(decl(restText, "font-size")), 15);
  assert.equal(decl(restText, "font-weight"), "600");
  const editText = `${FE} > .rm-block-main :is(textarea.rm-block-input, textarea.rm-block__input, .rm-block__input, .rm-block__input--view)`;
  assert.equal(decl(editText, "font-weight"), "600");
  for (const z of ZOOMS) {
    assert.ok(Math.abs(px(decl(editText, "font-size"), z) / z - 15) < 0.01);
    // Rows under the focal block: rest children box vs the editor's top children box (shared rail rule).
    const kids = `${ZOOM} > .pxd-block__children`;
    const rest = px(decl(kids, "margin-left")) + px(decl(kids, "padding-left"));
    const edit = (px(decl(`${TOP} > .rm-block-children`, "margin-left"), z) + px(decl(`${TOP} > .rm-block-children`, "padding-left"), z)) / z;
    assert.ok(Math.abs(rest - edit) < 0.01, `zoom ${z}: ${rest} vs ${edit}`);
    assert.equal(px(decl(`${kids} > .pxd-block:first-child`, "margin-top")), 5);
    assert.equal(decl(`${kids}::before`, "left"), "0");
  }
});

test("v3.49: no :has() in the touched stylesheets", () => {
  for (const [name, text] of [["ux3-outline.css", OUTLINE_CSS], ["ux4-children.css", UX4_CSS], ["card-kids.css", KIDS_CSS]]) {
    assert.equal(/:has\(/.test(text.replace(/\/\*[\s\S]*?\*\//g, "")), false, name);
  }
});

// ---------------------------------------------------------------- zoom-in on a card
const userCards = () => [
  { uid: "cardTT001", string: "This is a test", plexus: { ":kids": true, ":h": 260 }, children: testTree() },
  { uid: "cardSR001", string: "test" },
];
const bodyOf = (card) => card.querySelector(".pxd-item__body");
const direct = (node) => [...(node?.children || [])];

test("v3.49 B: zooming into a child shows the crumb bar and the focal block, not the card's text again; Esc, back arrow and the root crumb step out", async () => {
  const f = mount({ cards: userCards() });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    assert.ok(direct(bodyOf(card)).some((n) => n.classList.contains("pxd-item__string")), "at rest the card shows its text");
    realClick(f.stub, card.querySelector("[data-pxd-row=kidZ00001] .pxd-outline__bullet"));
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focused"), true);
    const body = bodyOf(card);
    assert.equal(card.querySelector(".pxd-item__string"), null, "no second copy of the card's text above the zoomed block");
    const crumb = direct(body)[0];
    assert.equal(crumb.classList.contains("pxd-focus__crumb"), true, "the crumb is the body's first row");
    assert.equal(crumb.parentElement, body);
    assert.ok(crumb.querySelector(".pxd-focus__back"));
    assert.ok(crumb.querySelector(".pxd-focus__esc"));
    assert.equal(crumb.querySelectorAll(".pxd-focus__sep").length, 2);
    assert.deepEqual(crumbLabels(card), ["This is a test", "test", "Todd Zenger"], "buttons hold the plain labels only");
    assert.equal(card.querySelector("[data-pxd-row=kidZ00001]").classList.contains("pxd-outline--zoomed"), true);
    // Esc pill: one level up.
    realClick(f.stub, crumb.querySelector(".pxd-focus__esc"));
    await show(f);
    assert.deepEqual(crumbLabels(card), ["This is a test", "test"]);
    assert.equal(card.querySelector("[data-pxd-row=kidT00001]").classList.contains("pxd-outline--zoomed"), true);
    // Back arrow: out to the card.
    realClick(f.stub, card.querySelector(".pxd-focus__back"));
    await show(f);
    assert.deepEqual(crumbLabels(card), []);
    assert.equal(card.classList.contains("pxd-item--focused"), false);
    assert.ok(card.querySelector(".pxd-item__string"), "the card's own text is back");
    // Keyboard Escape and the root crumb button.
    realClick(f.stub, card.querySelector("[data-pxd-row=kidX00001] .pxd-outline__bullet"));
    await show(f);
    assert.deepEqual(crumbLabels(card), ["This is a test", "test", "Todd Zenger", "TEST"]);
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
    await show(f);
    assert.deepEqual(crumbLabels(card), ["This is a test", "test", "Todd Zenger"]);
    realClick(f.stub, card.querySelector(".pxd-focus__crumb button"));
    await show(f);
    assert.deepEqual(crumbLabels(card), []);
    assert.equal(card.classList.contains("pxd-item--focused"), false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 B: a focused child that was deleted falls back to the whole card (text and rows), never a blank card", async () => {
  const f = mount({ cards: userCards() });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    realClick(f.stub, card.querySelector("[data-pxd-row=kidX00001] .pxd-outline__bullet"));
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focused"), true);
    // kidX00001 and its subtree are gone.
    const cards = userCards();
    cards[0].children = [blk("kidT00001", "test", [blk("kidZ00001", "[[Todd Zenger]]")])];
    const next = buildBoard(pulled(cards));
    f.session.board = next;
    f.session.rects = worldRects(next);
    f.session.listeners.change?.({ dirty: new Set(["cardTT001"]), structural: false });
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focused"), false);
    assert.deepEqual(crumbLabels(card), []);
    assert.ok(card.querySelector(".pxd-item__string"), "the card's text is drawn");
    assert.ok(card.querySelector("[data-pxd-row=kidT00001]"), "and its rows");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 B: a block-ref card zoomed into a child draws the crumb and the block, not the target's text", async () => {
  const tree = [blk("refKid001", "ref child", [blk("refGrd001", "ref grandchild")])];
  const f = mount({
    cards: [{ uid: "cardRF001", string: "((tgtBLK001))", plexus: { ":kids": true, ":h": 200 } }],
    host: {
      blockString: (uid) => (uid === "tgtBLK001" ? "Target text" : null),
      pullTree: (uid) => (uid === "tgtBLK001" ? tree : []),
    },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardRF001]");
    assert.ok(card.querySelector(".pxd-item__string"), "at rest the target's text shows");
    const bullet = card.querySelector("[data-pxd-row=refKid001] .pxd-outline__bullet");
    assert.ok(bullet, "the target's child row is drawn");
    realClick(f.stub, bullet);
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focused"), true);
    assert.equal(card.querySelector(".pxd-item__string"), null);
    assert.equal(direct(bodyOf(card))[0]?.classList.contains("pxd-focus__crumb"), true);
    assert.equal(crumbLabels(card).at(-1), "ref child");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------- Roam editor stubs
function textarea(doc, uid) {
  const ta = doc.createElement("textarea");
  ta.className = "rm-block__input";
  ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
  ta.value = "";
  ta.selectionStart = 0;
  ta.selectionEnd = 0;
  ta.setSelectionRange = (a, b) => { ta.selectionStart = a; ta.selectionEnd = b; };
  ta.setRangeText = (text, start, end) => {
    const v = String(ta.value ?? "");
    ta.value = v.slice(0, start) + text + v.slice(end);
    ta.selectionStart = start + text.length;
    ta.selectionEnd = ta.selectionStart;
  };
  return ta;
}
// A Roam view div that turns into a textarea on mousedown (Roam's click-to-edit).
function viewDiv(doc, uid) {
  const view = doc.createElement("div");
  view.className = "rm-block__input rm-block__input--view";
  view.id = `block-input-WIN1-body-outline-page0001-${uid}`;
  view.addEventListener("mousedown", () => {
    const ta = textarea(doc, uid);
    view.replaceWith ? view.replaceWith(ta) : (view.parentElement.append(ta), view.remove());
  }, { once: true });
  return view;
}
function block(doc, uid, { live = false } = {}) {
  const box = doc.createElement("div");
  box.className = "roam-block-container";
  const main = doc.createElement("div");
  main.className = "rm-block-main";
  const controls = doc.createElement("div");
  controls.className = "controls";
  main.append(controls, live ? textarea(doc, uid) : viewDiv(doc, uid));
  const kids = doc.createElement("div");
  kids.className = "rm-block-children";
  box.append(main, kids);
  return { box, kids };
}
// renderBlock: the root block (view div) plus the given children. `live` keeps a handle on the children box so a test
// can add a block the way Roam's reactive render would.
function roamHost({ rendered, kidsOf = () => [], live = null }) {
  return {
    renderBlock(el, uid) {
      rendered.push(uid);
      const doc = el.ownerDocument || globalThis.document;
      const wrap = doc.createElement("div");
      wrap.className = "rm-api-render--block";
      const root = block(doc, uid);
      for (const kid of kidsOf(uid)) root.kids.append(block(doc, kid).box);
      wrap.append(root.box);
      el.append(wrap);
      if (live) live.kids = root.kids;
    },
  };
}

test("v3.49 B: zoomed-in edit reads the focal block's size for the editor, keeps the crumb above it, and child rows keep theirs", async () => {
  const rendered = [];
  const f = mount({ cards: userCards(), zoom: 0.5, host: roamHost({ rendered, kidsOf: (uid) => (uid === "kidZ00001" ? ["kidX00001"] : []) }) });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    realClick(f.stub, card.querySelector("[data-pxd-row=kidZ00001] .pxd-outline__bullet"));
    await show(f);
    // The stub has no cascade: the focal row's computed size is what the stylesheet gives it.
    const focal = card.querySelector("[data-pxd-row=kidZ00001] .pxd-block__text");
    focal.style.setProperty("font-size", "15px");
    f.stub.dispatch(focal, "dblclick", { clientX: 40, clientY: 40 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    assert.equal(card.classList.contains("pxd-item--focusedit"), true);
    assert.deepEqual(rendered, ["kidZ00001"]);
    const body = bodyOf(card);
    assert.equal(direct(body)[0]?.classList.contains("pxd-focus__crumb"), true, "the crumb stays pinned above the editor");
    assert.equal(body.querySelector(".pxd-item__string"), null, "no card text anywhere in the edit");
    const editor = card.querySelector(".pxd-item__editor");
    const top = editor.querySelector("#block-input-WIN1-body-outline-page0001-kidZ00001");
    assert.ok(top, "the focal block's input");
    assert.equal(top.style["font-size"], "7.5px", "15px focal text at 50%");
    // Same line ratio for both (the card's outline ratio; the stub has no cascade, so it is the plain-string 1.4 here).
    const ratio = parseFloat(top.style["line-height"]) / 7.5;
    assert.ok(ratio >= 1.4 && ratio <= 1.5, `ratio ${ratio}`);
    const kid = editor.querySelector("#block-input-WIN1-body-outline-page0001-kidX00001");
    assert.ok(kid, "the child row's input");
    assert.equal(kid.style["font-size"], "7px", "child rows keep the card's 14px");
    assert.ok(Math.abs(parseFloat(kid.style["line-height"]) - 7 * ratio) < 0.001);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------- Shift+Enter: the new child in the open editor
const noteCard = () => [{ uid: "cardNT001", string: "Parent", plexus: { ":kids": true, ":h": 200 }, children: [] }];

async function openNote(f) {
  await show(f);
  const card = f.view.root.querySelector("[data-uid=cardNT001]");
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true);
  const ta = card.querySelector("textarea");
  assert.ok(ta?.id.endsWith("-cardNT001"));
  ta.value = "Parent";
  return { card, ta };
}
const typeKeys = (f, target, keys) => keys.map((key) => f.stub.dispatch(target, "keydown", { key }));

test("v3.49 C: Shift+Enter focuses the new child inside the open editor (no remount) and the keys typed meanwhile go into the child", async () => {
  const rendered = [];
  const live = { kids: null };
  let release = null;
  const f = mount({
    cards: noteCard(),
    host: roamHost({ rendered, live }),
    session: {
      addCardChild: (...args) => {
        f.mutations.push(["addCardChild", ...args]);
        // Roam's render follows Datascript: the new block appears in the open editor once the write lands.
        return new Promise((resolve) => { release = () => { live.kids.append(block(globalThis.document, "newKID001").box); resolve("newKID001"); }; });
      },
    },
  });
  try {
    const { ta } = await openNote(f);
    const enter = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(enter.defaultPrevented, true);
    const typed = typeKeys(f, ta, ["h", "i"]);
    assert.deepEqual(typed.map((e) => e.defaultPrevented), [true, true], "kept, not typed into the parent");
    assert.equal(ta.value, "Parent");
    release();
    await settleEdit(f.stub);
    assert.deepEqual(rendered, ["cardNT001"], "the editor was not remounted");
    const child = f.stub.document.activeElement;
    assert.ok(String(child?.id || "").endsWith("-newKID001"), `focus is on the new child (${child?.id})`);
    assert.equal(child.value, "hi");
    assert.equal(ta.value, "Parent");
    assert.equal(f.mutations.filter((m) => m[0] === "addCardChild").length, 1);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 C: when the child does not show up in the open editor, the editor reopens on it and the kept keys still land there", async () => {
  const rendered = [];
  const f = mount({
    cards: noteCard(),
    // The reopened editor has the child (Datascript caught up); the first one never shows it.
    host: roamHost({ rendered, kidsOf: () => (rendered.length > 1 ? ["newKID001"] : []) }),
    session: { addCardChild: (...args) => { f.mutations.push(["addCardChild", ...args]); return Promise.resolve("newKID001"); } },
  });
  try {
    const { ta } = await openNote(f);
    f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    typeKeys(f, ta, ["o", "k"]);
    assert.equal(ta.value, "Parent");
    for (let i = 0; i < 4; i += 1) await settleEdit(f.stub);
    assert.deepEqual(rendered, ["cardNT001", "cardNT001"], "fell back to one remount");
    const child = f.stub.document.activeElement;
    assert.ok(String(child?.id || "").endsWith("-newKID001"), `focus is on the new child (${child?.id})`);
    assert.equal(child.value, "ok");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 C: a failed child write drops the kept keys at once (typing in the parent works again)", async () => {
  const rendered = [];
  const f = mount({
    cards: noteCard(),
    host: roamHost({ rendered }),
    session: { addCardChild: (...args) => { f.mutations.push(["addCardChild", ...args]); return Promise.resolve(""); } },
  });
  try {
    const { ta } = await openNote(f);
    f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    await tick();
    await tick();
    const after = f.stub.dispatch(ta, "keydown", { key: "x" });
    assert.equal(after.defaultPrevented, false, "the key reaches the parent's textarea");
    assert.deepEqual(rendered, ["cardNT001"]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 C: type-ahead hold: keys on the held input are kept, never flushed into it, and go to the next target", () => {
  const doc = { activeElement: null, execCommand: undefined };
  const held = { tagName: "TEXTAREA", value: "" };
  const target = { tagName: "TEXTAREA", value: "", setRangeText(text) { this.value += text; }, focus() { doc.activeElement = this; }, dispatchEvent() {} };
  const ta = createTypeAhead({ doc, isTarget: (n) => n === held || n === target });
  ta.arm({ hold: held });
  doc.activeElement = held;
  const ev = (key) => ({ key, target: held, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {}, stopPropagation() {} });
  const a = ev("a");
  assert.equal(ta.take(a), true);
  assert.equal(a.prevented, true);
  assert.equal(ta.flush(held), "", "never into the held input");
  assert.equal(ta.isArmed(), true);
  assert.equal(ta.take(ev("b")), true);
  assert.equal(ta.flush(target), "ab");
  assert.equal(target.value, "ab");
  assert.equal(held.value, "");
  // A plain arm() clears the hold.
  ta.arm();
  doc.activeElement = held;
  assert.equal(ta.take(ev("c")), false, "without a hold the textarea is the target: the key goes through");
});

// ---------------------------------------------------------------- keys typed while an existing card's editor mounts
test("v3.49 D: double-clicking an existing card keeps keys typed before Roam's textarea exists (no board shortcut) and types them in", async () => {
  const rendered = [];
  const f = mount({ cards: noteCard(), host: roamHost({ rendered }) });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardNT001]");
    const root = f.view.root;
    const toolBefore = root.dataset.tool;
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    // Roam has not swapped in its textarea yet (that takes a frame): the keys go to the board.
    assert.equal(String(f.stub.document.activeElement?.tagName || "").toLowerCase() === "textarea", false);
    const keys = typeKeys(f, root, ["h", "t"]);
    assert.deepEqual(keys.map((e) => e.defaultPrevented), [true, true], "kept for the textarea");
    assert.equal(root.dataset.tool, toolBefore, "no tool shortcut ran");
    await settleEdit(f.stub);
    const ta = f.stub.document.activeElement;
    assert.ok(String(ta?.id || "").endsWith("-cardNT001"));
    assert.equal(ta.value, "ht");
    // Ready: a later key goes straight to the textarea, not the buffer.
    const later = f.stub.dispatch(ta, "keydown", { key: "z" });
    assert.equal(later.defaultPrevented, false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 D: a card textarea already focused (moving between rows) does not arm the keys", async () => {
  const rendered = [];
  const f = mount({ cards: noteCard(), host: roamHost({ rendered }) });
  try {
    const { ta } = await openNote(f);
    f.stub.document.activeElement = ta;
    const ev = f.stub.dispatch(ta, "keydown", { key: "q" });
    assert.equal(ev.defaultPrevented, false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 E: focusing a newly mounted child textarea off zoom 1 rescales it immediately via editor focusin", async () => {
  const rendered = [];
  const f = mount({ cards: noteCard(), zoom: 0.88, host: roamHost({ rendered }) });
  try {
    const { card } = await openNote(f);
    const editor = card.querySelector(".pxd-item__editor");
    const doc = f.stub.document;
    const kids = doc.createElement("div");
    kids.className = "rm-block-children";
    const childTa = doc.createElement("textarea");
    childTa.className = "rm-block__input";
    childTa.id = "block-input-win1-body-outline-board0001-kidNEW001";
    kids.append(childTa);
    editor.append(kids);
    assert.equal(childTa.style["font-size"] || "", "", "fresh child textarea starts unscaled");
    f.stub.dispatch(childTa, "focusin", {});
    assert.ok(Math.abs(parseFloat(childTa.style["font-size"]) - 14 * 0.88) < 1e-6, `scaled font: ${childTa.style["font-size"]}`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("v3.49 F (live regressions): paintShell preserves focused/focusedit, xfade pins empty row 1 to 0px, and outer Roam .rm-block-children never clobbers focal font off zoom 1", async () => {
  // 1. CSS: xfade focusedit grid must size rows explicitly so empty row 1 cannot stretch and shove the crumb down.
  const xfadeBody = ".pxd-item.pxd-item--editing.pxd-item--focusedit.pxd-item--xfade > .pxd-item__body";
  assert.equal(decl(xfadeBody, "grid-template-rows"), "auto auto minmax(0, 1fr)");

  // 2. Live DOM inside an outer .rm-block-children (just like a board rendered on a Roam page).
  const f = mount({
    cards: [{
      uid: "cardF0001",
      string: "Parent",
      plexus: { ":kids": true, ":h": 220 },
      children: [{ uid: "childF001", string: "Focal child", children: [{ uid: "grandF001", string: "Grandchild" }] }],
    }],
    zoom: 0.88,
    host: roamHost({ rendered: [], kidsOf: (uid) => (uid === "childF001" ? ["grandF001"] : []) }),
  });
  try {
    const outerKids = f.stub.document.createElement("div");
    outerKids.className = "rm-block-children";
    f.stub.document.body.append(outerKids);
    outerKids.append(f.view.root);

    await show(f);
    assert.equal(f.view.focusInside("cardF0001", "childF001"), true);
    const card = f.view.root.querySelector("[data-uid=cardF0001]");
    assert.equal(card.classList.contains("pxd-item--focused"), true);

    // Selection/re-sync runs paintShell -> must NOT strip pxd-item--focused.
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focused"), true, "paintShell keeps pxd-item--focused");

    // Enter focused edit off zoom 1: focal textarea stays 15*0.88=13.2px, child stays 14*0.88=12.32px.
    const focalText = card.querySelector("[data-pxd-row=childF001] .pxd-block__text");
    focalText.style.setProperty("font-size", "15px");
    f.stub.dispatch(focalText, "dblclick", { clientX: 40, clientY: 50 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--focusedit"), true);
    await show(f);
    assert.equal(card.classList.contains("pxd-item--focusedit"), true, "paintShell keeps pxd-item--focusedit");

    const editor = card.querySelector(".pxd-item__editor");
    const focalTa = editor.querySelector("#block-input-WIN1-body-outline-page0001-childF001");
    const grandEl = editor.querySelector("#block-input-WIN1-body-outline-page0001-grandF001");
    assert.ok(focalTa && grandEl);
    assert.ok(Math.abs(parseFloat(focalTa.style["font-size"]) - 15 * 0.88) < 0.01, `focal stays 13.2px (${focalTa.style["font-size"]})`);
    assert.ok(Math.abs(parseFloat(grandEl.style["font-size"]) - 14 * 0.88) < 0.01, `grandchild stays 12.32px (${grandEl.style["font-size"]})`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
