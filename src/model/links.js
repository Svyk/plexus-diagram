import { isPassThrough, parseAttr, refTokens } from "./attr-model.js";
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
export function reduceLinks(rows, { eidToItems, parentStrings = new Map(), passThrough } = {}) {
  const byKey = new Map();
  const memo = new Map();
  for (const row of rows) {
    const [aEid, bEid, su, ss] = row;
    const froms = eidToItems.get(aEid) || [];
    const tos = eidToItems.get(bEid) || [];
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
    for (const from of froms) {
      for (const to of tos) {
        if (from === to) continue;
        const key = `${from}->${to}`;
        let link = byKey.get(key);
        if (!link) {
          link = { key, from, to, kind: "ref", labels: [], sources: [], color: "gray" };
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

export function coveredBy(links, board) {
  const pairs = new Map();
  for (const [uid, e] of board.edges) {
    for (const k of [`${e.from}->${e.to}`, `${e.to}->${e.from}`]) {
      if (!pairs.has(k)) pairs.set(k, []);
      pairs.get(k).push(uid);
    }
  }
  const visible = [];
  const coveredEdges = new Set();
  for (const l of links) {
    const hit = pairs.get(`${l.from}->${l.to}`);
    if (hit) hit.forEach((u) => coveredEdges.add(u));
    else visible.push(l);
  }
  return { visible, coveredEdges };
}
