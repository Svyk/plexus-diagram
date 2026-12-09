// R6 M1-f. Chat: the board's cards as one Ask AI document. The selection, or every card on the board in reading order
// (top to bottom, then left to right), capped so one question stays a sensible size. Pure: texts in, a doc out.

export const CHAT_MAX_CARDS = 60;
export const CHAT_MAX_CHARS = 2000;

const squash = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// cards: [{ uid, text, x, y }]. Empty texts are dropped; the rest are read top to bottom, then left to right.
export function chatCards(cards, cap = CHAT_MAX_CARDS) {
  const list = (cards || [])
    .map((c) => ({ ...c, text: squash(c.text).slice(0, CHAT_MAX_CHARS) }))
    .filter((c) => c.uid && c.text)
    .sort((a, b) => (Math.round(a.y ?? 0) - Math.round(b.y ?? 0)) || ((a.x ?? 0) - (b.x ?? 0)));
  return { cards: list.slice(0, cap), total: list.length, capped: list.length > cap };
}

// The Ask AI document: one paragraph per card, no pages (so no page citations), titled for its chip.
export function boardChatDoc({ title = "", cards = [], total = cards.length, selected = false } = {}) {
  const n = cards.length;
  const what = selected ? `${n} selected ${n === 1 ? "card" : "cards"}` : total > n ? `first ${n} of ${total} cards` : `${n} ${n === 1 ? "card" : "cards"}`;
  const blocks = {};
  const order = [];
  cards.forEach((c, i) => {
    const id = `c${i + 1}`;
    order.push(id);
    blocks[id] = { id, type: "para", page: 1, text: c.text, uid: c.uid };
  });
  return {
    schema: "pxd-parse/1",
    title: [squash(title) || "Board", what].join(" · "),
    noPages: true,
    pages: [{ n: 1 }],
    order,
    blocks,
  };
}
