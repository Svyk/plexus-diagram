// Poster P7: programmable highlights, the part the core needs. A board may hold colour -> action rules in its props
// (plexus.hlRules, a list; no key means off). A highlight made on screen or lifted from paper whose colour has a rule
// starts that action (the lazy piece hl-actions). This module is pure and small: the rule check runs on every new
// highlight and must cost well under a millisecond.

export const HL_ACTIONS = Object.freeze(["find-cited", "skeptical", "ask"]);
export const HL_ACTION_LABELS = Object.freeze({
  "find-cited": "Find the cited paper",
  skeptical: "Skeptical reading",
  ask: "Ask with context",
});
// Roam's PDF highlighter offers these five colours (the reader's colour picker; no orange, no pink).
export const HL_RULE_COLORS = Object.freeze(["yellow", "red", "green", "blue", "purple"]);
// Offered by the editor, never on until the user saves them: green finds the cited paper, orange (Roam's nearest is
// red) is a skeptical reading, purple asks with context.
export const HL_DEFAULT_RULES = Object.freeze([
  Object.freeze({ color: "green", action: "find-cited" }),
  Object.freeze({ color: "red", action: "skeptical" }),
  Object.freeze({ color: "purple", action: "ask" }),
]);
export const HL_RULES_KEY = "hlRules";
// A result card's props: { uid: the highlight, action }.
export const HL_RESULT_KEY = "hlAct";

// A stored list -> [{ color, action }], one per colour, known colours and actions only, in colour order.
export function normalizeHlRules(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const by = new Map();
  for (const r of list) {
    const color = typeof r?.color === "string" ? r.color : "";
    const action = typeof r?.action === "string" ? r.action : "";
    if (!HL_RULE_COLORS.includes(color) || !HL_ACTIONS.includes(action) || by.has(color)) continue;
    by.set(color, action);
  }
  return HL_RULE_COLORS.filter((c) => by.has(c)).map((color) => ({ color, action: by.get(color) }));
}

export const readHlRules = (plexus) => normalizeHlRules(plexus && typeof plexus === "object" ? plexus[HL_RULES_KEY] : null);

// The board's plexus with these rules merged in; an empty list removes the key (the board is back to off).
export function withHlRules(plexus, rules) {
  const next = { ...(plexus && typeof plexus === "object" ? plexus : {}) };
  const list = normalizeHlRules(rules);
  if (list.length) next[HL_RULES_KEY] = list.map((r) => ({ ...r }));
  else delete next[HL_RULES_KEY];
  return next;
}

// The action for a colour, or "". rules: a normalized list (at most five entries).
export function hlRuleFor(rules, color) {
  if (!Array.isArray(rules) || !color) return "";
  for (let i = 0; i < rules.length; i += 1) if (rules[i].color === color) return rules[i].action;
  return "";
}

// A result card's tag, or null.
export function hlResultOf(plexus) {
  const tag = plexus && typeof plexus === "object" ? plexus[HL_RESULT_KEY] : null;
  if (!tag || typeof tag !== "object" || typeof tag.uid !== "string" || !tag.uid) return null;
  return { uid: tag.uid, action: HL_ACTIONS.includes(tag.action) ? tag.action : "" };
}

// Highlights that appear while a reader shows a PDF. The first look at a PDF (key) only notes what is there; a uid
// seen later is fresh for freshMs, and each fresh row is reported once per colour (Roam may set the colour a moment
// after the block lands). Rows: { uid, color, ... } (highlightRows). Returns the rows to report.
export function createFreshHighlights({ now = () => Date.now(), freshMs = 20000, cap = 2000 } = {}) {
  const seen = new Map();
  return {
    see(key, rows) {
      const list = Array.isArray(rows) ? rows : [];
      let book = seen.get(key);
      if (!book) {
        book = { known: new Set(), fresh: new Map() };
        for (const r of list) if (r?.uid) book.known.add(r.uid);
        seen.set(key, book);
        if (seen.size > 40) seen.delete(seen.keys().next().value);
        return [];
      }
      const t = now();
      const out = [];
      for (const r of list) {
        if (!r?.uid) continue;
        if (!book.known.has(r.uid)) {
          book.known.add(r.uid);
          if (book.known.size > cap) book.known.delete(book.known.values().next().value);
          book.fresh.set(r.uid, { at: t, color: "" });
        }
        const f = book.fresh.get(r.uid);
        if (!f) continue;
        if (t - f.at > freshMs) { book.fresh.delete(r.uid); continue; }
        if (r.color && r.color !== f.color) {
          f.color = r.color;
          out.push(r);
        }
      }
      return out;
    },
    // Note what a PDF shows now, so the next highlight made there is fresh.
    baseline(key, rows) {
      seen.delete(key);
      this.see(key, rows);
    },
    known: (key) => seen.has(key),
  };
}

const HL_TAG = /#h\/([A-Za-z]+)/;
const isHighlightProps = (props) => Boolean(props && typeof props === "object" && (props[":pdf-highlight"] || props["pdf-highlight"]));
const isNoteProps = (props) => Boolean(props && typeof props === "object" && Object.keys(props).some((k) => /plexus-(ink|note)$/.test(k)));

// Poster P4 hands its external create ops over after Apply. The highlights among them that landed, with the PDF they
// are on and the text of a lifted note under each (a question written on paper): [{ uid, color, pdfUid, note }].
// pdfOf(op) names the PDF block of a highlight op. Pen notes and typed-note markers are not highlights here.
export function liftedHighlightRows(ops, landed, pdfOf = () => "") {
  const ok = landed instanceof Set ? landed : new Set(landed || []);
  const list = Array.isArray(ops) ? ops : [];
  const kids = new Map();
  for (const op of list) {
    if (!op?.parentUid) continue;
    if (!kids.has(op.parentUid)) kids.set(op.parentUid, []);
    kids.get(op.parentUid).push(op);
  }
  const out = [];
  for (const op of list) {
    if (!op?.uid || !ok.has(op.uid) || !isHighlightProps(op.props)) continue;
    const under = kids.get(op.uid) || [];
    if (under.some((k) => isNoteProps(k.props))) continue;
    const m = HL_TAG.exec(String(op.string || ""));
    const color = m ? m[1].toLowerCase() : "yellow";
    const note = under.find((k) => !k.props && ok.has(k.uid) && String(k.string || "").trim());
    out.push({ uid: op.uid, color, pdfUid: String(pdfOf(op) || ""), note: note ? String(note.string).trim() : "" });
  }
  return out;
}

// The reader's highlight rows less the pen notes and typed notes among them: those are highlight blocks too (a "Pen
// note" or "Note" with an ink or note child marker), the same test liftedHighlightRows makes. tree: the PDF page's
// highlight tree ({ uid, props, children }); rows: highlightRows(tree).
export function dropNoteRows(tree, rows) {
  const notes = new Set();
  const walk = (nodes, depth) => {
    if (!Array.isArray(nodes) || depth > 8) return;
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      const kids = Array.isArray(node.children) ? node.children : [];
      if (node.uid && kids.some((k) => isNoteProps(k?.props))) notes.add(node.uid);
      walk(kids, depth + 1);
    }
  };
  walk(Array.isArray(tree) ? tree : tree ? [tree] : [], 0);
  return notes.size ? (rows || []).filter((r) => !notes.has(r?.uid)) : rows || [];
}

// The rows whose colour has a rule. The check a new highlight pays: a scan of at most five rules per row.
export function hlRuledRows(rules, rows) {
  if (!Array.isArray(rules) || !rules.length || !Array.isArray(rows)) return [];
  const out = [];
  for (const r of rows) if (r?.uid && hlRuleFor(rules, r.color)) out.push(r);
  return out;
}

// A highlight block's colour from its string (#h/green), "yellow" when it has no tag (Roam's default).
export function hlColorOf(string) {
  const m = HL_TAG.exec(String(string ?? ""));
  return m ? m[1].toLowerCase() : "yellow";
}
