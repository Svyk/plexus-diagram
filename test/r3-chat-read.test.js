// R3-7: Chat puts the cards in reading order first and reads texts only until 60 cards with text are found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_MAX_CARDS, chatCards } from "../src/model/board-chat.js";

test("R3-7: a 3,000-card board reads about 60 texts, in reading order, skipping empty cards", () => {
  let reads = 0;
  const cards = [];
  for (let i = 0; i < 3000; i++) {
    const row = Math.floor(i / 50);
    cards.push({ uid: `c${i}`, x: (49 - (i % 50)) * 100, y: row * 100, text: () => { reads += 1; return i % 10 === 3 ? "" : `Card ${i}`; } });
  }
  const out = chatCards(cards);
  assert.equal(out.cards.length, CHAT_MAX_CARDS);
  assert.ok(reads <= CHAT_MAX_CARDS + 10, `read ${reads} texts`);
  assert.equal(out.cards[0].text, "Card 49", "top row, leftmost first");
  assert.ok(out.cards.every((c) => typeof c.text === "string" && c.text));
  assert.equal(out.capped, true);
  assert.ok(out.total > CHAT_MAX_CARDS);
});
