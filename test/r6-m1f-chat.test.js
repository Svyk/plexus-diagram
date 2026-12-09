// R6 M1-f: Add ▸ Chat opens Ask AI over the selection, or the whole board when nothing is selected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_MAX_CARDS, boardChatDoc, chatCards } from "../src/model/board-chat.js";
import { mountM1, cardPull } from "./fixtures/r6-m1-mount.js";

test("M1-f model: cards in reading order, empty ones dropped, capped, titled for the chip", () => {
  const many = Array.from({ length: CHAT_MAX_CARDS + 5 }, (_, i) => ({ uid: `u${i}`, text: `t${i}`, x: 0, y: i }));
  const big = chatCards(many);
  assert.equal(big.cards.length, CHAT_MAX_CARDS);
  assert.equal(big.total, CHAT_MAX_CARDS + 5);
  assert.equal(big.capped, true);
  const few = chatCards([{ uid: "b", text: "B", x: 300, y: 0 }, { uid: "c", text: "  ", x: 0, y: 0 }, { uid: "a", text: "A", x: 0, y: 0 }, { uid: "d", text: "D", x: 0, y: 200 }]);
  assert.deepEqual(few.cards.map((c) => c.uid), ["a", "b", "d"]);
  const doc = boardChatDoc({ title: "Plan", cards: few.cards, total: few.total });
  assert.equal(doc.title, "Plan · 3 cards");
  assert.equal(doc.noPages, true);
  assert.deepEqual(doc.order.map((id) => doc.blocks[id].text), ["A", "B", "D"]);
  assert.equal(boardChatDoc({ title: "Plan", cards: big.cards, total: big.total }).title, `Plan · first ${CHAT_MAX_CARDS} of ${CHAT_MAX_CARDS + 5} cards`);
  assert.equal(boardChatDoc({ title: "", cards: few.cards.slice(0, 1), selected: true }).title, "Board · 1 selected card");
});

const children = () => [cardPull("note0001", "Second idea", 400, 0), cardPull("note0002", "First idea", 0, 0), cardPull("note0003", "Third idea", 0, 300)];

const withLiveAI = (fn) => {
  const w = globalThis.window;
  const prev = w.LiveAI_API;
  w.LiveAI_API = { generate() {}, isAvailable: () => true };
  try { return fn(); } finally { if (prev === undefined) delete w.LiveAI_API; else w.LiveAI_API = prev; }
};

test("M1-f view: without Live AI the Chat item is off and says why", () => {
  const m = mountM1({ children: children() });
  try {
    m.openCanvasMenu(600, 300);
    const row = m.row("new-chat");
    assert.ok(row, "the Add menu lists Chat");
    assert.ok(row.classList.contains("pxd-menu__item--disabled"));
    assert.ok(row.textContent.includes("Needs the Live AI Assistant extension"));
  } finally { m.done(); }
});

test("M1-f view: Chat with nothing selected asks about the whole board; the answer card lands right of it", async () => {
  const asks = [];
  const inserted = [];
  const m = mountM1({
    children: children(),
    options: { askAI: (opts) => { asks.push(opts); return { el: null }; } },
    session: { insertParsedCard: (p) => { inserted.push(p); return Promise.resolve({ ok: true, uid: "ans00001" }); } },
  });
  try {
    await withLiveAI(async () => {
      m.openCanvasMenu(600, 300);
      assert.equal(m.row("new-chat").classList.contains("pxd-menu__item--disabled"), false);
      m.pick("new-chat");
      assert.equal(asks.length, 1);
      const { doc, wholeDoc } = asks[0];
      assert.equal(wholeDoc, true);
      assert.equal(doc.title, "Scratch · 3 cards");
      assert.deepEqual(doc.order.map((id) => doc.blocks[id].text), ["First idea", "Second idea", "Third idea"]);
      await asks[0].addCard({ markdown: "An answer" });
      await m.settle(2);
      assert.equal(inserted.length, 1);
      assert.equal(inserted[0].markdown, "An answer");
      assert.equal(inserted[0].x, 600 + 80, "right of the cards");
      assert.equal(inserted[0].y, 0);
    });
  } finally { m.done(); }
});

test("M1-f view: Chat with a selection asks about those cards only", () => {
  const asks = [];
  const m = mountM1({ children: children(), options: { askAI: (opts) => { asks.push(opts); return { el: null }; } } });
  try {
    withLiveAI(() => {
      m.view.controller.select(["note0003"]);
      m.openCanvasMenu(600, 600);
      m.pick("new-chat");
    });
    assert.equal(asks.length, 1);
    assert.equal(asks[0].doc.title, "Scratch · 1 selected card");
    assert.deepEqual(asks[0].doc.order.map((id) => asks[0].doc.blocks[id].text), ["Third idea"]);
  } finally { m.done(); }
});
