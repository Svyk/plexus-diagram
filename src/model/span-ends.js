// Margin notes round, unit BE-4: an arrow end on ^^highlighted words^^ inside a card. Pure: no DOM, no Roam.
// Which words a span holds and whether two quotes are the same come from the copied shared core (spansOf, normText,
// matchSpan); this file only ties rendered spans to them and shapes keys and measures.

import { matchSpan, normText, spansOf } from "../vendor/margin/core/spans.js";
import { clipMarkMeasure, linkKeyOf } from "./mark-ends.js";

const MAX_QUOTE = 500;

// The words a span end stores (the edge's toQuote and the graph link's quote::): the span's visible text on one line.
// "" when it cannot be one (empty or longer than an edge quote may be).
export function spanQuote(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t && t.length <= MAX_QUOTE ? t : "";
}

// Margin notes BFB-1: a span whose words hold a {{macro}} or a ((block ref)) cannot be quoted. The quote:: child is
// written as typed, so Roam would render a second live macro (a {{[[TODO]]}} shows up in every task query) or count a
// second reference. Such a span gives no span end; the arrow lands on the block as a whole-block link, as for a span
// over 500 characters. Page refs, tags and bold or highlight marks stay allowed. The shared core has no such rule: its
// visibleText keeps ((uid)) and {{…}} as written, which is what this test reads.
const OPAQUE = /\(\([\w-]+\)\)|\{\{/;
export const opaqueQuote = (text) => OPAQUE.test(String(text ?? ""));

// The comparison form of a quote (whitespace runs as one space, curly quotes straight), by the core's normText.
export const quoteKey = (quote) => normText(quote);

// A span link's key: the mark-end key of its block plus the quote, so two links from one note to two spans of one
// block stay two arrows.
export const spanKeyOf = (from, to, block, quote) => `${linkKeyOf(from, to, block)}"${quoteKey(quote)}`;

// The string spans of a block matched to the spans Roam rendered for it, in order. `rendered`: the rendered texts
// (textContent) of the block's own highlights, in document order. Returns one quote per rendered span ("" when that
// span cannot be an end), or null when the two lists disagree in number (the card then offers no span ends).
// A rendered span must show the string span's words (whitespace runs as one space). A span whose inside holds a
// block ref or a {{macro}} is never an end (opaqueQuote); it still counts for the order of the others.
export function matchRendered(string, rendered) {
  return spanMatch(string, rendered).quotes;
}

// matchRendered with the string's spans kept: { spans, quotes }. One parse and one match, which a connect drag keeps
// for its whole length (BFB-2) and asks again with spanIndexIn.
export function spanMatch(string, rendered) {
  const spans = spansOf(typeof string === "string" ? string : "");
  const list = Array.isArray(rendered) ? rendered : [];
  if (!spans.length || spans.length !== list.length) return { spans, quotes: null };
  const quotes = spans.map((sp, i) => {
    const quote = spanQuote(sp.text);
    if (!quote || opaqueQuote(sp.inner) || opaqueQuote(quote)) return "";
    if (normText(list[i]) !== normText(sp.text)) return "";
    return quote;
  });
  return { spans, quotes };
}

// The index of the span `quote` names in a spanMatch result, or -1: the core's matchSpan, checked against what was
// rendered.
export function spanIndexIn(match, quote) {
  if (!match?.quotes || !quoteKey(quote)) return -1;
  const at = matchSpan(match.spans, quote);
  return at >= 0 && match.quotes[at] ? at : -1;
}

// The index (among the block's own rendered spans) of the span named by `quote`, or -1: the core's matchSpan on the
// block string, checked against what was rendered.
export function spanIndexOf(string, rendered, quote) {
  return spanIndexIn(spanMatch(string, rendered), quote);
}

// The span under a client point: `boxes` is one list of client rects per rendered span. A point on two spans takes the
// smaller one. -1 when none.
export function spanAtPoint(boxes, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
  let best = -1;
  let bestArea = Infinity;
  (boxes || []).forEach((rects, i) => {
    let area = 0;
    let on = false;
    for (const r of rects || []) {
      const w = Number(r?.width) || 0;
      const h = Number(r?.height) || 0;
      if (!(w > 0) || !(h > 0)) continue;
      area += w * h;
      if (x >= r.left && x <= r.left + w && y >= r.top && y <= r.top + h) on = true;
    }
    if (on && area < bestArea) { best = i; bestArea = area; }
  });
  return best;
}

// The measure of an arrow end on a span, in the region shape the edge layer takes (as for a mark in a clipping): the
// card body is the picture and the span's box (its line rects joined) is the region, clipped to the body, so a span
// scrolled out of a long card's view gives null and the end falls back to the card edge.
export function spanMeasure({ card, body, rects, zoom = 1 } = {}) {
  const m = clipMarkMeasure({ card, face: body, clipTo: body, marks: rects, zoom });
  if (!m) return null;
  delete m.mark;
  m.span = true;
  return m;
}

// Margin notes BE-4: whether an arrow being made to `toItem` ends on words of a block the graph can hold a span link
// to: the end names a quote and the card's target is a block (a card that is its own block under the board is not).
export function spanWantsGraphLink(spec, toItem) {
  if (!spec?.toQuote || !spec.toBlock || opaqueQuote(spec.toQuote)) return false;
  return toItem?.type === "card" && toItem.target?.kind === "block";
}
