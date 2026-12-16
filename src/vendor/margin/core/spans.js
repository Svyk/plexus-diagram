import { parseAttr } from "./attr.js";

// ^^highlight^^ spans of one Roam block string, and the text Roam shows for it. Pure.

const PAIRS = ["**", "__", "~~", "^^"];
const CURLY = { "“": "\"", "”": "\"", "‘": "'", "’": "'" };

// Whitespace runs to one space, curly quotes to straight, trimmed. Used to compare quotes and span text.
export function normText(s) {
  return String(s ?? "").replace(/[“”‘’]/g, (c) => CURLY[c]).replace(/\s+/g, " ").trim();
}

// Index after the `]]` closing the `[[` at i (nesting allowed), or -1.
function wikiEnd(s, i, to) {
  let depth = 0;
  for (let j = i; j < to - 1; j++) {
    if (s[j] === "[" && s[j + 1] === "[") { depth++; j++; }
    else if (s[j] === "]" && s[j + 1] === "]") {
      depth--; j++;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

function codeEnd(s, i, to) {
  if (s.startsWith("```", i)) {
    const close = s.indexOf("```", i + 3);
    return close < 0 || close + 3 > to ? -1 : close + 3;
  }
  const close = s.indexOf("`", i + 1);
  return close < 0 || close + 1 > to ? -1 : close + 1;
}

function curlyEnd(s, i, to) {
  let depth = 0;
  for (let j = i; j < to - 1; j++) {
    if (s[j] === "{" && s[j + 1] === "{") { depth++; j++; }
    else if (s[j] === "}" && s[j + 1] === "}") {
      depth--; j++;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

// Index after the `)` closing the `(` at i, or -1.
function parenEnd(s, i, to) {
  let depth = 0;
  for (let j = i; j < to; j++) {
    if (s[j] === "(") depth++;
    else if (s[j] === ")") { depth--; if (depth === 0) return j + 1; }
  }
  return -1;
}

// [text](target) at i: { textEnd, end } (textEnd: index of the `]`), or null.
function aliasAt(s, i, to) {
  let depth = 0;
  for (let j = i; j < to; j++) {
    if (s[j] === "[") depth++;
    else if (s[j] === "]") {
      depth--;
      if (depth === 0) {
        if (s[j + 1] !== "(") return null;
        const end = parenEnd(s, j + 1, to);
        return end < 0 ? null : { textEnd: j, end };
      }
    } else if (s[j] === "\n") return null;
  }
  return null;
}

const TAG_RE = /#([^\s,#[\]]+)/y;
const TAG_BEFORE_RE = /[\w/&#]/;

// Walks s[from, to) and calls emit(char, sourceIndex) for every character Roam shows.
function scan(s, from, to, emit) {
  const open = new Set();
  let i = from;
  while (i < to) {
    const c = s[i];
    if (c === "`") {
      const end = codeEnd(s, i, to);
      if (end > 0) {
        const fence = s.startsWith("```", i) ? 3 : 1;
        for (let j = i + fence; j < end - fence; j++) emit(s[j], j);
        i = end;
        continue;
      }
    }
    const two = s.slice(i, i + 2);
    if (PAIRS.includes(two)) {
      if (open.has(two)) { open.delete(two); i += 2; continue; }
      const later = s.indexOf(two, i + 2);
      if (later >= 0 && later + 2 <= to) { open.add(two); i += 2; continue; }
    }
    if (two === "{{") {
      const end = curlyEnd(s, i, to);
      if (end > 0) { for (let j = i; j < end; j++) emit(s[j], j); i = end; continue; }
    }
    if (two === "((") {
      const m = /\(\([\w-]+\)\)/y;
      m.lastIndex = i;
      const hit = m.exec(s);
      if (hit && i + hit[0].length <= to) { for (let j = i; j < i + hit[0].length; j++) emit(s[j], j); i += hit[0].length; continue; }
    }
    if (c === "#" && s.startsWith("#[[", i) && (i === from || !TAG_BEFORE_RE.test(s[i - 1]))) {
      const end = wikiEnd(s, i + 1, to);
      if (end > 0) {
        if (s[i + 3] !== ".") { emit("#", i); scan(s, i + 3, end - 2, emit); }
        i = end;
        continue;
      }
    }
    if (c === "#" && (i === from || !TAG_BEFORE_RE.test(s[i - 1]))) {
      TAG_RE.lastIndex = i;
      const hit = TAG_RE.exec(s);
      if (hit && i + hit[0].length <= to) {
        if (hit[1][0] !== ".") for (let j = i; j < i + hit[0].length; j++) emit(s[j], j);
        i += hit[0].length;
        continue;
      }
    }
    if (two === "[[") {
      const end = wikiEnd(s, i, to);
      if (end > 0) { scan(s, i + 2, end - 2, emit); i = end; continue; }
    }
    if (c === "!" && s[i + 1] === "[") {
      const a = aliasAt(s, i + 1, to);
      if (a) { i = a.end; continue; }
    }
    if (c === "[") {
      const a = aliasAt(s, i, to);
      if (a) { scan(s, i + 1, a.textEnd, emit); i = a.end; continue; }
    }
    emit(c, i);
    i++;
  }
}

// The text Roam shows for a block string, and a map back to source offsets. Formatting markers (** __ ~~ ^^) go,
// [text](url) shows text, [[Page]] shows Page, #[[tag]] shows #tag, class tags vanish, code keeps its inner text,
// ((uid)) and {{...}} stay as written. A leading `Name::` shows as `Name:`.
// toSource(offset, side): side "start" (default) gives the source index of the character at offset; side "end" gives
// the index just after the character before offset, for the exclusive end of a range.
export function visibleText(string) {
  const s = typeof string === "string" ? string : "";
  const { text, map } = layout(s);
  const toSource = (offset, side = "start") => {
    const o = Math.max(0, Math.min(Math.floor(Number(offset) || 0), text.length));
    if (side === "end") return o === 0 ? (map.length ? map[0] : s.length) : map[o - 1] + 1;
    return o < map.length ? map[o] : s.length;
  };
  return { text, toSource };
}

function layout(s) {
  let text = "";
  const map = [];
  const emit = (ch, at) => { text += ch; map.push(at); };
  let from = 0;
  const p = s.indexOf("::") === -1 ? null : parseAttr(s);
  if (p) {
    const colon = p.tailAt - 2;
    scan(s, 0, colon, emit);
    emit(":", colon);
    from = p.tailAt;
  }
  scan(s, from, s.length, emit);
  return { text, map };
}

function codeRanges(s) {
  const out = [];
  for (let i = s.indexOf("`"); i >= 0 && i < s.length; i = s.indexOf("`", i)) {
    const end = codeEnd(s, i, s.length);
    if (end < 0) { i++; continue; }
    out.push([i, end]);
    i = end;
  }
  return out;
}

const inRanges = (ranges, at) => ranges.some(([a, b]) => at >= a && at < b);
const COLOR_TAG_RE = /(?:#\[\[c:[A-Za-z0-9_]+\]\]|#c:[A-Za-z0-9_]+)[ \t]*$/;

// Every ^^...^^ pair, left to right, outside code. start: the opening ^^; end: after the closing ^^. text: what Roam
// shows inside; inner: the raw inside. tagStart: where a Color Highlighter tag (#c:color) right before it starts.
export function spansOf(string) {
  const s = typeof string === "string" ? string : "";
  if (s.indexOf("^^") === -1) return [];
  const code = codeRanges(s);
  const marks = [];
  for (let i = s.indexOf("^^"); i >= 0; i = s.indexOf("^^", i + 2)) if (!inRanges(code, i)) marks.push(i);
  const out = [];
  let floor = 0;
  for (let k = 0; k + 1 < marks.length; k += 2) {
    const open = marks[k];
    const close = marks[k + 1];
    const inner = s.slice(open + 2, close);
    const end = close + 2;
    if (!inner.trim()) { floor = end; continue; }
    const tag = COLOR_TAG_RE.exec(s.slice(floor, open));
    const tagStart = tag ? floor + tag.index : null;
    out.push({ start: open, end, text: visibleText(inner).text, inner, tagStart, color: tag ? /c:([A-Za-z0-9_]+)/.exec(tag[0])[1].toLowerCase() : null });
    floor = end;
  }
  return out;
}

// Regions a highlight must not cut through: [start, end, kind]. kind "code" or "markup".
function atoms(s) {
  const out = [];
  const p = s.indexOf("::") === -1 ? null : parseAttr(s);
  if (p) out.push([0, p.tailAt, "markup"]);
  let i = p ? p.tailAt : 0;
  while (i < s.length) {
    const c = s[i];
    const two = s.slice(i, i + 2);
    let end = -1;
    let kind = "markup";
    if (c === "`") { end = codeEnd(s, i, s.length); kind = "code"; }
    else if (two === "{{") end = curlyEnd(s, i, s.length);
    else if (two === "((") { const m = /\(\([\w-]+\)\)/y; m.lastIndex = i; const h = m.exec(s); end = h ? i + h[0].length : -1; }
    else if (c === "#" && s.startsWith("#[[", i)) end = wikiEnd(s, i + 1, s.length);
    else if (c === "#" && (i === 0 || !TAG_BEFORE_RE.test(s[i - 1]))) { TAG_RE.lastIndex = i; const h = TAG_RE.exec(s); end = h ? i + h[0].length : -1; }
    else if (two === "[[") end = wikiEnd(s, i, s.length);
    else if (c === "!" && s[i + 1] === "[") { const a = aliasAt(s, i + 1, s.length); end = a ? a.end : -1; }
    else if (c === "[") { const a = aliasAt(s, i, s.length); end = a ? a.end : -1; }
    else if (/^https?:\/\//.test(s.slice(i, i + 8))) { const m = /\S+/y; m.lastIndex = i; end = i + m.exec(s)[0].length; }
    if (end > i) { out.push([i, end, kind]); i = end; continue; }
    i++;
  }
  return out;
}

// Pairs of formatting markers (** __ ~~) outside atoms: [open, close].
function markerPairs(s, regions) {
  const out = [];
  for (const m of ["**", "__", "~~"]) {
    const at = [];
    for (let i = s.indexOf(m); i >= 0; i = s.indexOf(m, i + 2)) if (!regions.some(([a, b]) => i >= a && i < b)) at.push(i);
    for (let k = 0; k + 1 < at.length; k += 2) out.push([at[k], at[k + 1]]);
  }
  return out;
}

function findVisible(text, quote, occurrence) {
  const hits = [];
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) hits.push([at, at + quote.length]);
  if (!hits.length) {
    const norm = [];
    let out = "";
    let space = false;
    for (let i = 0; i < text.length; i++) {
      const ch = CURLY[text[i]] ?? text[i];
      if (/\s/.test(ch)) { if (space) continue; space = true; out += " "; norm.push(i); continue; }
      space = false;
      out += ch;
      norm.push(i);
    }
    const q = normText(quote);
    if (q) for (let at = out.indexOf(q); at >= 0; at = out.indexOf(q, at + 1)) hits.push([norm[at], norm[at + q.length - 1] + 1]);
  }
  return hits[occurrence] ?? null;
}

// Wrap a range of a block string in ^^ ^^. The range is a source range { start, end }, or the occurrence-th
// (0-based) place where quote appears in the visible text. Whitespace at its edges is left outside.
// { ok: true, string, start, end } (start/end: the new span with its markers) or { ok: false, reason }:
// "out-of-range", "not-found", "empty", "already-highlighted", "overlaps-highlight", "in-code", "crosses-markup".
export function wrapSpan(string, where) {
  const s = typeof string === "string" ? string : "";
  let start;
  let end;
  if (where && typeof where.quote === "string") {
    const occurrence = Number.isInteger(where.occurrence) && where.occurrence >= 0 ? where.occurrence : 0;
    if (!where.quote.trim()) return { ok: false, reason: "empty" };
    const vt = visibleText(s);
    const hit = findVisible(vt.text, where.quote, occurrence);
    if (!hit) return { ok: false, reason: "not-found" };
    start = vt.toSource(hit[0]);
    end = vt.toSource(hit[1], "end");
  } else {
    start = where?.start;
    end = where?.end;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > s.length || start >= end) {
      return { ok: false, reason: "out-of-range" };
    }
  }
  while (start < end && /\s/.test(s[start])) start++;
  while (end > start && /\s/.test(s[end - 1])) end--;
  if (start >= end) return { ok: false, reason: "empty" };
  for (const sp of spansOf(s)) {
    if (end <= sp.start || start >= sp.end) continue;
    if (start >= sp.start + 2 && end <= sp.end - 2) return { ok: false, reason: "already-highlighted" };
    return { ok: false, reason: "overlaps-highlight" };
  }
  if (s.slice(start, end).includes("^^")) return { ok: false, reason: "overlaps-highlight" };
  const regions = atoms(s);
  const shown = new Set(layout(s).map);
  const blankBetween = (a, b) => { for (let k = a; k < b; k++) if (shown.has(k)) return false; return true; };
  // Edges that sit on hidden markup move outward to take it in: "[[Page" -> "[[Page]]", "hot** tea" -> "**hot** tea".
  for (const [a, b] of regions) {
    if (start > a && start < b && blankBetween(a, start)) start = a;
    if (end > a && end < b && blankBetween(end, b)) end = b;
  }
  for (const [o, c] of markerPairs(s, regions)) {
    if (start === o + 2 && end >= c + 2) start = o;
    if (end === c && start <= o) end = c + 2;
  }
  for (const [a, b, kind] of regions) {
    const cuts = (start > a && start < b) || (end > a && end < b);
    if (cuts) return { ok: false, reason: kind === "code" ? "in-code" : "crosses-markup" };
  }
  for (const [o, c] of markerPairs(s, regions)) {
    const inside = (x) => x > o && x < o + 2 || x > c && x < c + 2;
    if (inside(start) || inside(end)) return { ok: false, reason: "crosses-markup" };
    const hasOpen = start <= o && end >= o + 2;
    const hasClose = start <= c && end >= c + 2;
    if (hasOpen !== hasClose) return { ok: false, reason: "crosses-markup" };
  }
  const next = `${s.slice(0, start)}^^${s.slice(start, end)}^^${s.slice(end)}`;
  return { ok: true, string: next, start, end: end + 4 };
}

// The string without that span's ^^ markers (and its Color Highlighter tag, when it has one). A span that no longer
// sits there leaves the string unchanged.
export function unwrapSpan(string, span) {
  const s = typeof string === "string" ? string : "";
  const a = span?.start;
  const b = span?.end;
  if (!Number.isInteger(a) || !Number.isInteger(b) || b - a < 4 || !s.startsWith("^^", a) || !s.startsWith("^^", b - 2)) return s;
  let out = s.slice(0, a) + s.slice(a + 2, b - 2) + s.slice(b);
  const t = span.tagStart;
  if (Number.isInteger(t) && t < a && COLOR_TAG_RE.test(s.slice(t, a))) out = out.slice(0, t) + out.slice(a);
  return out;
}

// The index of the span whose visible text is the quote (exact first, then with whitespace and curly quotes
// normalised), or -1.
export function matchSpan(spans, quote) {
  if (!Array.isArray(spans) || typeof quote !== "string") return -1;
  const exact = spans.findIndex((sp) => sp?.text === quote);
  if (exact >= 0) return exact;
  const q = normText(quote);
  if (!q) return -1;
  return spans.findIndex((sp) => normText(sp?.text) === q);
}
