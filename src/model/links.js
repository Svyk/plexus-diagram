import { isPassThrough, parseAttr, refTokens } from "./attr-model.js";
import { linkKeyOf } from "./mark-ends.js";
import { spanKeyOf, spanQuote } from "./span-ends.js";
import { colorForLabel } from "./schema.js";

const MAX_SOURCES = 20;

export function linksQuery() {
  return `[:find ?a ?b ?su ?ss
 :in $ ?board [?a ...] [?b ...]
 :where
 [?src :block/refs ?b]
 (or [?src :block/page ?a] [?src :block/parents ?a] [(= ?src ?a)])
 [(not= ?a ?b)]
 (not [?src :block/parents ?board])
 [(not= ?src ?board)]
 [?src :block/uid ?su]
 [?src :block/string ?ss]]`;
}

// R9: the label of a 4- or 5-element row by the string rules, without the target or depth check: a refs-only tail on
// an attribute block, or a refs-only block under a bare attribute block. Pass-through names give no label.
function stringLabel(ss, ps, passThrough) {
  const p = typeof ss === "string" && ss.indexOf("::") !== -1 ? parseAttr(ss) : null;
  if (p) return p.kind === "refs" && !isPassThrough(p.name, passThrough) ? p.name : null;
  if (typeof ps !== "string" || ps.indexOf("::") === -1 || !refTokens(ss)) return null;
  const pp = parseAttr(ps);
  return pp && pp.kind === "blank" && !isPassThrough(pp.name, passThrough) ? pp.name : null;
}

// Rows from host.linkRows carry a sixth element: the attribute name when the row's card is the assertion's entity or
// the attribute block itself, else null. Shorter rows (linksQuery(), test hosts) use stringLabel.
// Margin notes BE: `eidToMarks` (eid -> [{ item, block }]) holds highlights that are on the board only as a mark inside
// a clipping. A ref to one lands on that mark: the link keeps `toBlock`, and its key names it. A highlight that has its
// own card is in eidToItems and the card wins.
// Margin notes BE-4: a row may carry a seventh element, the `quote::` of a span link (one reference, its own attribute
// block). An attribute row with a quote into a card whose target block is known (`eidToBlock`: eid -> block uid) is a
// span link: it keeps `toBlock` and `toQuote`, and its key names the quote, so two spans of one block are two arrows.
export function reduceLinks(rows, { eidToItems, eidToMarks = null, eidToBlock = null, parentStrings = new Map(), passThrough } = {}) {
  const byKey = new Map();
  const memo = new Map();
  for (const row of rows) {
    const [aEid, bEid, su, ss] = row;
    const froms = eidToItems.get(aEid) || [];
    const cardTos = eidToItems.get(bEid);
    const tos = cardTos?.length ? cardTos : eidToMarks?.get(bEid) || [];
    if (!froms.length || !tos.length) continue;
    let label;
    if (row.length > 5) label = row[5] ?? null;
    else {
      const ps = row.length > 4 && row[4] != null ? row[4] : parentStrings.get(su);
      if (memo.has(su)) label = memo.get(su);
      else {
        label = stringLabel(ss, ps, passThrough);
        memo.set(su, label);
      }
    }
    const isAttr = label != null;
    if (!isAttr) label = "mentions";
    const quote = isAttr && cardTos?.length && row.length > 6 ? spanQuote(row[6]) : "";
    const spanBlock = quote ? eidToBlock?.get?.(bEid) || "" : "";
    for (const from of froms) {
      for (const end of tos) {
        const to = typeof end === "string" ? end : end?.item;
        const block = typeof end === "string" ? spanBlock : end?.block || "";
        if (!to || from === to) continue;
        const key = spanBlock ? spanKeyOf(from, to, block, quote) : linkKeyOf(from, to, block);
        let link = byKey.get(key);
        if (!link) {
          link = { key, from, to, kind: "ref", labels: [], sources: [], color: "gray" };
          if (block) link.toBlock = block;
          if (spanBlock) link.toQuote = quote;
          byKey.set(key, link);
        }
        if (isAttr) link.kind = "attr";
        if (!link.labels.includes(label)) link.labels.push(label);
        if (link.sources.length < MAX_SOURCES && !link.sources.some((s) => s.uid === su)) {
          link.sources.push({ uid: su, string: ss });
        }
      }
    }
  }
  const out = [];
  for (const link of byKey.values()) {
    link.labels = [
      ...link.labels.filter((l) => l !== "mentions"),
      ...link.labels.filter((l) => l === "mentions"),
    ];
    link.color = colorForLabel(link.labels[0]);
    out.push(link);
  }
  return out;
}

export function filterLinks(links, mode) {
  if (mode === "off") return [];
  if (mode === "attributes") return links.filter((l) => l.kind === "attr");
  return links;
}

// A drawn edge hides the derived link between the same two cards. A link into a mark is hidden only by an edge that
// ends on that same highlight (either way round); an edge to the whole clipping leaves it.
export function coveredBy(links, board) {
  const pairs = new Map();
  for (const [uid, e] of board.edges) {
    const keys = [`${e.from}->${e.to}`, `${e.to}->${e.from}`];
    if (e.toBlock) keys.push(e.toQuote ? spanKeyOf(e.from, e.to, e.toBlock, e.toQuote) : linkKeyOf(e.from, e.to, e.toBlock));
    if (e.fromBlock) keys.push(linkKeyOf(e.to, e.from, e.fromBlock));
    for (const k of keys) {
      if (!pairs.has(k)) pairs.set(k, []);
      pairs.get(k).push(uid);
    }
  }
  const visible = [];
  const coveredEdges = new Set();
  for (const l of links) {
    const hit = pairs.get(l.key && l.toBlock ? l.key : `${l.from}->${l.to}`);
    if (hit) hit.forEach((u) => coveredEdges.add(u));
    else visible.push(l);
  }
  return { visible, coveredEdges };
}
