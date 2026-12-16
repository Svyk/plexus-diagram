// PCW: writing in page cards. Outline page editors keep the rest row's bullets and geometry, an empty page takes the
// caret on the first double-click, the scroll stays put across rest and edit, Roam's own caret placement is not
// clicked over, and a tall paragraph is kept in view by its caret line.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer, pageCaretAtPoint, textareaCaretBand } from "../src/view/cards.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const OUTLINE = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");
const CARD_EDIT = readFileSync(new URL("../src/css/card-edit.css", import.meta.url), "utf8");

function rules(css) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = {};
    for (const part of m[2].split(";")) {
      const at = part.indexOf(":");
      if (at < 0) continue;
      decl[part.slice(0, at).trim()] = part.slice(at + 1).trim();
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

const RULES = rules(OUTLINE);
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
const D = ".pxd-root .pxd-item.pxd-item--ol";
const E = ".pxd-root .pxd-item.pxd-item--ol.pxd-item--page.pxd-item--editing > .pxd-item__body > .pxd-item__editor.pxd-page-edit";
const EDIT_TOKENS = (() => {
  const out = { ...TOKENS };
  for (const r of RULES) {
    if (r.sel !== E) continue;
    for (const [k, v] of Object.entries(r.decl)) if (k.startsWith("--")) out[k] = v;
  }
  return out;
})();

// calc() over px and var(); em at the page card's 13px.
function px(value, tokens = TOKENS, font = 13) {
  if (value === undefined) return NaN;
  let expr = String(value).replace(/!important/, "").trim();
  for (let i = 0; i < 4; i += 1) {
    expr = expr.replace(/var\((--[\w-]+)(?:,\s*([^()]+))?\)/g, (_, name, fb) => (tokens[name] !== undefined ? `(${tokens[name]})` : (fb ?? "NaN")));
  }
  expr = expr.replace(/calc/g, "").replace(/(-?\d*\.?\d+)px/g, "$1").replace(/(-?\d*\.?\d+)em/g, `($1*${font})`);
  if (/[^\d\s.+\-*/()]/.test(expr)) return NaN;
  return Function(`"use strict"; return (${expr});`)();
}

const CONTROLS = `${E} .rm-block-main > :is(.controls, .rm-block__controls)`;

test("PCW-1: outline page editor shows every bullet in the 16px box, 4px before the text", () => {
  assert.match(decl(`${CONTROLS} .rm-bullet`, "visibility"), /visible\s*!important/);
  assert.match(decl(`${CONTROLS} .rm-bullet`, "width"), /var\(--pxd-ol-bullet\)\s*!important/);
  assert.match(decl(`${CONTROLS} .rm-bullet__inner`, "opacity"), /1\s*!important/);
  assert.match(decl(`${E} .rm-block-main:hover > :is(.controls, .rm-block__controls) .rm-bullet__inner`, "opacity"), /1\s*!important/);
  assert.match(decl(`${E} .rm-bullet--closed .rm-bullet__inner`, "box-shadow"), /0 0 0 3px/);
  // The controls are in flow: never absolute over the text, never clipping the bullet.
  assert.match(decl(CONTROLS, "position"), /relative\s*!important/);
  assert.match(decl(CONTROLS, "overflow"), /visible\s*!important/);
  assert.match(decl(`${E} .rm-block-main`, "gap"), /0\s*!important/);
  // Text starts at bullet + gap in both modes: 16 + 4 = 20, with no second inset on the text.
  const editX = px(decl(CONTROLS, "width"), EDIT_TOKENS) + px(decl(CONTROLS, "margin-right"), EDIT_TOKENS);
  const restX = px(decl(`${D} .pxd-outline__bullet`, "width")) + px(decl(`${D} .pxd-outline__bullet`, "margin-right"));
  assert.equal(editX, 20);
  assert.equal(restX, 20);
  assert.equal(decl(`${D}.pxd-item--page .pxd-row`, "gap"), "0");
  const text = `${E} :is(textarea.rm-block-input, textarea.rm-block__input, .rm-block__input, .rm-block__input--view, .rm-block-text)`;
  assert.match(decl(text, "padding"), /^var\(--pxd-ol-pad\) 0 !important$/);
  assert.equal(px(decl(text, "min-height"), EDIT_TOKENS), 22, "the rest page row is 22px (KID_ROW_H)");
  assert.equal(px(decl(text, "line-height"), EDIT_TOKENS), 1.5);
  assert.match(decl(`${E} .rm-block-main > .rm-autocomplete__wrapper`, "min-width"), /^0$/);
  assert.match(decl(E, "padding-bottom"), /48px/);
});

test("PCW-1: the fold caret hangs left of the bullet in edit and at rest", () => {
  const caret = `${CONTROLS} > :is(.block-expand, .rm-caret)`;
  assert.match(decl(caret, "position"), /absolute\s*!important/);
  assert.equal(px(decl(caret, "left"), EDIT_TOKENS), -12);
  assert.match(decl(caret, "max-width"), /none\s*!important/);
  const sibling = `${E} .rm-block-main > :is(.block-expand, .rm-caret, .rm-block__toggle)`;
  assert.match(decl(sibling, "position"), /absolute\s*!important/);
  assert.equal(px(decl(sibling, "left"), EDIT_TOKENS), -12);
  assert.equal(decl(`${E} .rm-block-main .rm-caret`, "opacity"), "0");
  assert.equal(decl(`${E} .rm-block-main:hover .rm-caret`, "opacity"), "0.85");
  assert.equal(decl(`${E} .rm-block-main .rm-caret.rm-caret-closed`, "opacity"), "0.85");
  const fold = `${D}.pxd-item--page .pxd-row > .pxd-row__fold`;
  assert.equal(decl(fold, "position"), "absolute");
  assert.equal(px(decl(fold, "left")), -12);
  assert.equal(decl(`${D}.pxd-item--page .pxd-row > .pxd-row__fold[aria-expanded="false"]`, "opacity"), "0.85");
});

test("PCW-1: nested blocks indent 20px with one thread line under the parent's bullet, no border", () => {
  const kids = `${E} .rm-block-children`;
  assert.equal(px(decl(kids, "margin").replace(/^0 0 0 /, ""), EDIT_TOKENS), 20);
  assert.match(decl(kids, "border-left"), /0\s*!important/);
  assert.match(decl(kids, "padding"), /0\s*!important/);
  assert.match(decl(`${kids}.rm-level-0`, "margin-left"), /0\s*!important/);
  const bar = `${kids} > .rm-multibar`;
  const editLine = px(decl(bar, "left"), EDIT_TOKENS);
  const restLine = px(decl(`${D} .pxd-block__children::before`, "left"));
  assert.equal(editLine, -12);
  assert.equal(editLine, restLine, "the edit thread line sits where the rest line does");
  assert.match(decl(bar, "position"), /absolute\s*!important/);
  assert.match(decl(`${kids}.rm-level-0 > .rm-multibar`, "display"), /none\s*!important/);
});

test("PCW-1: no outline page-edit rule clips, and the pop overlay rules still unclip the card", () => {
  for (const r of RULES) {
    if (!r.sel.includes(".pxd-page-edit")) continue;
    assert.equal(/hidden/.test(r.decl.overflow || ""), false, r.sel);
  }
  assert.match(PAGE_EDIT, /\.pxd-item--editing\.pxd-item--pop \{[^}]*overflow:\s*visible/);
  assert.match(PAGE_EDIT, /\.pxd-item--pop > \.pxd-item__body > \.pxd-item__editor\.pxd-page-edit \{[^}]*overflow:\s*visible/);
  // The legacy gutter stays for cards without .pxd-item--ol.
  assert.match(PAGE_EDIT, /padding:\s*0 0 0 16px !important/);
});

test("PCW-1: connect ports hide while a card is being written in", () => {
  const ports = rules(CARD_EDIT).filter((r) => r.sel.includes(".pxd-port"));
  assert.equal(ports.length, 1);
  assert.match(ports[0].sel, /\.pxd-item--editing/);
  assert.match(ports[0].sel, /:is\(\.pxd-ports, \.pxd-handles\) > \.pxd-port$/);
  assert.equal(ports[0].decl.opacity, "0");
  assert.equal(ports[0].decl["pointer-events"], "none");
  assert.equal(/display:\s*none/.test(JSON.stringify(ports[0].decl)), false, "grips and the wrapper stay");
});

test("PCW-3: caret offset skips the outline bullet and caret glyphs", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const row = doc.createElement("div");
    row.setAttribute("data-pxd-row", "kidA00001");
    const caret = doc.createElement("span");
    caret.className = "pxd-outline__caret";
    caret.append(doc.createTextNode("▸"));
    const bullet = doc.createElement("button");
    bullet.className = "pxd-outline__bullet";
    bullet.append(doc.createTextNode("•"));
    const text = doc.createTextNode("hello world");
    row.append(caret, bullet, text);
    doc.body.append(row);
    doc.caretPositionFromPoint = () => ({ offsetNode: text, offset: 3 });
    assert.deepEqual(pageCaretAtPoint(doc, 30, 10), { row: "kidA00001", offset: 3 });
  } finally { restore(); }
});

// ---- the page editor in the item renderer (u2 harness shape).
const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});
const PAGE = { ":x": 0, ":y": 0, ":w": 354, ":h": 160 };
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };
const tree = (n) => Array.from({ length: n }, (_, i) => ({ uid: `row${String(i + 1).padStart(4, "0")}`, string: `Row ${i + 1}`, children: [] }));

function harness({ pageBlocks = [] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = {
    renderString(node, string) { node.textContent = string; },
    unmount() {},
    renderPage() {},
    renderBlock() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageOutline: () => ({ uid: "uid-Alpha", exists: true, blocks: pageBlocks }),
    pageUid: (t) => `uid-${t}`,
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: { setBlockFocusAndSelection() {} } },
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later(fn, ms, label) { laterQueue.push({ fn, label }); return () => {}; },
  };
  const laterQueue = [];
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard(rawBoard([blk("pg0000001", "[[Alpha]]", PAGE, 0)]));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  flush();
  const flushKeepCaret = () => { for (const t of laterQueue.filter((x) => x.label === "keep-caret")) t.fn(); laterQueue.length = 0; };
  return { stub, doc, host, r, flush, flushKeepCaret, uid: board.order[0], shell: () => r.shellOf(board.order[0]), done() { r.dispose(); restore(); } };
}

async function settle(h, promise) {
  let done = false;
  let value;
  promise.then((v) => { done = true; value = v; });
  for (let i = 0; i < 80 && !done; i += 1) {
    h.stub.flushFrames();
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.equal(done, true, "enterEdit settled");
  return value;
}

// Roam's page inputs: textareas with block-input ids, counting synthetic clicks and selection writes.
function pageInputs(h, blocks, log) {
  h.host.renderPage = (el) => {
    for (const block of blocks) {
      const input = h.doc.createElement("textarea");
      input.className = "rm-block__input";
      input.id = `block-input-card-body-outline-uid-Alpha-${block.uid}`;
      input.value = block.string;
      input.addEventListener("mousedown", () => { log.clicks.push(block.uid); });
      input.setSelectionRange = (start, end) => {
        log.ranges.push([block.uid, start]);
        input.selectionStart = start;
        input.selectionEnd = end;
      };
      el.append(input);
    }
  };
}

test("PCW-2: double-click on an empty page card clicks Roam's start-writing prompt once and focuses its block", async () => {
  const h = harness({ pageBlocks: [] });
  try {
    let promptClicks = 0;
    let made = null;
    h.host.renderPage = (el) => {
      const article = h.doc.createElement("div");
      article.className = "roam-article";
      const prompt = h.doc.createElement("div");
      prompt.className = "rm-block-text";
      prompt.append(h.doc.createTextNode("Click here to start writing. Type '/' to see commands."));
      prompt.addEventListener("click", () => {
        promptClicks += 1;
        article.replaceChildren();
        made = h.doc.createElement("textarea");
        made.className = "rm-block__input";
        made.id = "block-input-card-body-outline-uid-Alpha-newBlk001";
        article.append(made);
        made.focus();
      });
      article.append(prompt);
      el.append(article);
    };
    const ok = await settle(h, h.r.enterEdit(h.uid));
    assert.equal(ok, true);
    assert.equal(promptClicks, 1);
    assert.ok(made, "Roam made the first block");
    assert.equal(h.doc.activeElement, made, "the caret is in the new block on the first try");
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

test("PCW-2: a page with blocks never clicks a prompt", async () => {
  const blocks = tree(3);
  const h = harness({ pageBlocks: blocks });
  try {
    const log = { clicks: [], ranges: [] };
    pageInputs(h, blocks, log);
    assert.equal(await settle(h, h.r.enterEdit(h.uid)), true);
    assert.deepEqual(log.clicks, [blocks[0].uid]);
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

test("PCW-3: a scrolled page card opens the editor at the same scroll and comes back to it", async () => {
  const blocks = tree(30);
  const h = harness({ pageBlocks: blocks });
  try {
    const log = { clicks: [], ranges: [] };
    pageInputs(h, blocks, log);
    const card = h.shell();
    const body = card.querySelector(".pxd-item__body");
    body.scrollTop = 120;
    assert.equal(await settle(h, h.r.enterEdit(h.uid)), true);
    const editor = card.querySelector(".pxd-page-edit");
    assert.equal(editor.scrollTop, 120, "the editor opens where the outline was");
    h.stub.flushFrames();
    assert.equal(editor.scrollTop, 120, "and stays there after focus");
    editor.scrollTop = 260;
    await h.r.exitEdit();
    assert.equal(card.querySelector(".pxd-page-edit"), null);
    assert.equal(card.querySelector(".pxd-item__body").scrollTop, 260, "the rest outline comes back where the editor was");
    h.stub.flushFrames();
    assert.equal(card.querySelector(".pxd-item__body").scrollTop, 260);
  } finally { h.done(); }
});

test("PCW-3: when Roam's setBlockFocusAndSelection focused the row, no synthetic click resets the caret", async () => {
  const blocks = tree(6);
  const h = harness({ pageBlocks: blocks });
  try {
    const target = blocks[4].uid;
    const log = { clicks: [], ranges: [] };
    pageInputs(h, blocks, log);
    const calls = [];
    h.host.api.ui.setBlockFocusAndSelection = (arg) => {
      calls.push(arg);
      const input = h.shell().querySelector(`#block-input-card-body-outline-uid-Alpha-${arg.location["block-uid"]}`)
        || [...h.shell().querySelectorAll(".rm-block__input")].find((n) => n.id.endsWith(`-${arg.location["block-uid"]}`));
      input.focus();
      input.selectionStart = arg.selection.start;
      input.selectionEnd = arg.selection.end;
    };
    assert.equal(await settle(h, h.r.enterEdit(h.uid, { row: target, offset: 4 })), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].location["block-uid"], target);
    assert.equal(h.doc.activeElement.id.endsWith(`-${target}`), true);
    assert.equal(h.doc.activeElement.selectionStart, 4);
    assert.deepEqual(log.clicks, [], "no mousedown/mouseup/click over Roam's caret");
    assert.deepEqual(log.ranges, [], "no second selection write");
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

test("PCW-3: when Roam did not focus the row, the synthetic click and selection still run", async () => {
  const blocks = tree(6);
  const h = harness({ pageBlocks: blocks });
  try {
    const target = blocks[4].uid;
    const log = { clicks: [], ranges: [] };
    pageInputs(h, blocks, log);
    let calls = 0;
    h.host.api.ui.setBlockFocusAndSelection = () => { calls += 1; };
    assert.equal(await settle(h, h.r.enterEdit(h.uid, { row: target, offset: 4 })), true);
    assert.equal(calls, 1);
    assert.deepEqual(log.clicks, [target]);
    assert.deepEqual(log.ranges, [[target, 4]]);
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
});

test("PCW-3: the caret band of a tall paragraph follows the caret's line", () => {
  const ta = { tagName: "TEXTAREA", value: "x".repeat(400), selectionStart: 0, offsetHeight: 156 };
  const rect = { top: 150, bottom: 306, height: 156 };
  assert.deepEqual(textareaCaretBand(null, ta, rect), { top: 150, bottom: 169.5 });
  ta.selectionStart = 400;
  assert.deepEqual(textareaCaretBand(null, ta, rect), { top: 286.5, bottom: 306 });
  ta.value = "a\nb\nc\nd\ne\nf\ng\nh";
  ta.selectionStart = ta.value.indexOf("c");
  assert.deepEqual(textareaCaretBand(null, ta, rect), { top: 189, bottom: 208.5 });
  assert.equal(textareaCaretBand(null, ta, { top: 0, bottom: 39, height: 39 }), null, "a short block is its own line");
  assert.equal(textareaCaretBand(null, { tagName: "DIV" }, rect), null);
});

// W7 W1-5 (caretFrameRead, default on): the caret keeper reads after the frame, in the next task.
async function typeInTallBlock(afterFrame) {
  const blocks = tree(4);
  const h = harness({ pageBlocks: blocks });
  try {
    const target = blocks[2].uid;
    const log = { clicks: [], ranges: [] };
    pageInputs(h, blocks, log);
    h.host.api.ui.setBlockFocusAndSelection = (arg) => {
      const input = [...h.shell().querySelectorAll(".rm-block__input")].find((n) => n.id.endsWith(`-${arg.location["block-uid"]}`));
      input.focus();
      input.selectionStart = arg.selection.start;
    };
    assert.equal(await settle(h, h.r.enterEdit(h.uid, { row: target, offset: 0 })), true);
    const editor = h.shell().querySelector(".pxd-page-edit");
    const active = h.doc.activeElement;
    assert.equal(active.id.endsWith(`-${target}`), true);
    editor.scrollTop = 0;
    editor._rect = { left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 };
    active._rect = { left: 0, top: 150, right: 300, bottom: 306, width: 300, height: 156 };
    active.value = "x".repeat(400);
    active.selectionStart = 0;
    editor.dispatchEvent({ type: "keyup" });
    h.stub.flushFrames();
    afterFrame(h);
    assert.equal(editor.scrollTop, 0, "the caret's line is in view: the card does not move");
    active.selectionStart = 400;
    editor.dispatchEvent({ type: "keyup" });
    h.stub.flushFrames();
    afterFrame(h);
    assert.equal(editor.scrollTop, 306 - 200 + 8, "the last line scrolls in by exactly what it needs");
    await h.r.exitEdit({ silent: true });
  } finally { h.done(); }
}

test("PCW-3: typing on line 1 of a tall block does not scroll its top out of the card; the last line still scrolls in", async () => {
  noteSpeedFlags(null);
  await typeInTallBlock((h) => h.flushKeepCaret());
});

test("PCW-3: the same steps with caretFrameRead off need only the frame", async () => {
  noteSpeedFlags({ caretFrameRead: false });
  try {
    await typeInTallBlock(() => {});
  } finally { noteSpeedFlags(null); }
});

test("PCW-1: page cards receive pxd-item--ol by default so outline edit CSS actually matches", () => {
  const h = harness({ pageBlocks: tree(2) });
  try {
    assert.equal(h.shell().classList.contains("pxd-item--page"), true);
    assert.equal(h.shell().classList.contains("pxd-item--ol"), true, "page cards must carry pxd-item--ol when roamOutline is enabled");
  } finally { h.done(); }
});
