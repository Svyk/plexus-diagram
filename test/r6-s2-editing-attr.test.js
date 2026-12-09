// R6 S2 (speed flag bodyAttrs): the card-editor state on <body> (pxd-editing-active) follows the same rule as the other
// page states. A class write on <body> restyles the whole document under another extension's `[class*="zr"]` rules, and
// every card edit start and end paid it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { BODY_EDITING } from "../src/body-state.js";
import { noteSpeedFlags } from "../src/settings.js";
import { checkBigCeilings } from "../tools/live/big-board-budgets.mjs";
import { editorHost, mount, settleEdit, show } from "./fixtures/ux4-b.js";

const ATTR = `data-${BODY_EDITING}`;

function watchBodyClass(body) {
  let writes = 0;
  let last = String(body.className);
  const list = body.classList;
  for (const name of ["add", "remove", "toggle"]) {
    const orig = list[name].bind(list);
    list[name] = (...args) => {
      const r = orig(...args);
      const now = String(body.className);
      if (now !== last) writes += 1;
      last = now;
      return r;
    };
  }
  return { writes: () => writes };
}

async function editOnce(flags) {
  noteSpeedFlags(flags);
  const f = mount({ cards: [{ uid: "cardED001", string: "test", children: [] }], host: editorHost([]) });
  try {
    await show(f);
    const body = f.stub.document.body;
    const watch = watchBodyClass(body);
    const card = f.view.root.querySelector("[data-uid=cardED001]");
    f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    const during = { attr: body.hasAttribute(ATTR), cls: body.classList.contains(BODY_EDITING), writes: watch.writes() };
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), false);
    const after = { attr: body.hasAttribute(ATTR), cls: body.classList.contains(BODY_EDITING), writes: watch.writes() };
    return { during, after };
  } finally {
    f.view.dispose();
    f.restore();
    noteSpeedFlags("{}");
  }
}

test("bodyAttrs on: a card edit start and end changes no class on <body>; the data attribute is set, then removed", async () => {
  const { during, after } = await editOnce("{}");
  assert.equal(during.attr, true);
  assert.equal(during.cls, false);
  assert.equal(after.attr, false);
  assert.equal(after.cls, false);
  checkBigCeilings({ bodyClassWritesPerCardEdit: after.writes });
});

test("bodyAttrs off: the class toggles as in 3.55.0 and no attribute is set", async () => {
  const { during, after } = await editOnce('{"bodyAttrs":false}');
  assert.equal(during.cls, true);
  assert.equal(during.attr, false);
  assert.equal(after.cls, false);
  assert.equal(after.attr, false);
  assert.ok(after.writes >= 2, "the class changed on start and end");
});

test("the editing rule has its attribute twin, and cards.js no longer toggles the class directly", () => {
  const dir = new URL("../src/css/", import.meta.url);
  const css = readdirSync(dir).filter((n) => n.endsWith(".css")).map((n) => readFileSync(new URL(n, dir), "utf8")).join("\n");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}");
  let checked = 0;
  for (const block of rules) {
    const head = block.slice(0, block.lastIndexOf("{")).split("{").pop();
    for (const sel of head.split(",").map((s) => s.trim()).filter((s) => s.includes(`body.${BODY_EDITING}`))) {
      checked += 1;
      assert.ok(head.includes(sel.replace(`body.${BODY_EDITING}`, `body[${ATTR}]`)), sel);
    }
  }
  assert.ok(checked >= 1, "the B5 rule keys on the class");
  const cards = readFileSync(new URL("../src/view/cards.js", import.meta.url), "utf8");
  assert.doesNotMatch(cards, /classList\?*\.toggle\?*\.?\(\s*"pxd-editing-active"/);
});
