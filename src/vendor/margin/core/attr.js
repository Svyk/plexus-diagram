// Roam attribute parsing (attributes-data-model-new.md). Pure: no DOM, no Roam API, no imports outside src/core/.
// Ported from plexus-Diagram src/model/attr-model.js (same author, MIT) with commaRefs off: a comma makes a tail text.

const NAME_RE = /^\s*([^:\n]{1,60})::/;
const CLASS_RE = /[ \t]*(?:#\[\[\.(?:[^[\]]|\[\[[^[\]]*\]\])*\]\]|#\.[^\s#[\],]+)/g;
const TAG_Y = /#([^\s,#[\]]+)/y;
const BLOCK_Y = /\(\(([\w-]+)\)\)/y;

export const PASS_THROUGH_FIXED = "roam/meta";

const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13;

export const stripClassTags = (s) => (s.indexOf("#") === -1 ? s : s.replace(CLASS_RE, ""));

// Index after the `]]` that closes the `[[` at i, or -1.
function wikiEnd(s, i, to) {
  let depth = 0;
  for (let j = i; j < to - 1; j++) {
    if (s.charCodeAt(j) === 91 && s.charCodeAt(j + 1) === 91) { depth++; j++; }
    else if (s.charCodeAt(j) === 93 && s.charCodeAt(j + 1) === 93) {
      depth--; j++;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

function balanced(s) {
  if (s.indexOf("[") === -1 && s.indexOf("]") === -1) return true;
  let depth = 0;
  for (let j = 0; j < s.length - 1; j++) {
    if (s.startsWith("[[", j)) { depth++; j++; }
    else if (s.startsWith("]]", j)) { depth--; j++; if (depth < 0) return false; }
  }
  return depth === 0;
}

// Tokens when s[from, to) holds only refs, class tags and whitespace; null otherwise.
function scanRefs(s, from, to) {
  const tokens = [];
  let i = from;
  while (i < to) {
    const c = s.charCodeAt(i);
    if (isSpace(c)) { i++; continue; }
    if (c === 35 && s.startsWith("#[[", i)) {
      const end = wikiEnd(s, i + 1, to);
      if (end < 0) return null;
      const inner = s.slice(i + 3, end - 2);
      if (!inner.startsWith(".")) {
        if (!inner.trim()) return null;
        tokens.push({ kind: "tag", value: inner, start: i, end });
      }
      i = end;
      continue;
    }
    if (c === 91 && s.charCodeAt(i + 1) === 91) {
      const end = wikiEnd(s, i, to);
      if (end < 0) return null;
      const inner = s.slice(i + 2, end - 2);
      if (!inner.trim()) return null;
      tokens.push({ kind: "page", value: inner, start: i, end });
      i = end;
      continue;
    }
    if (c === 40 && s.charCodeAt(i + 1) === 40) {
      BLOCK_Y.lastIndex = i;
      const m = BLOCK_Y.exec(s);
      if (!m || i + m[0].length > to) return null;
      tokens.push({ kind: "block", value: m[1], start: i, end: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (c === 35) {
      TAG_Y.lastIndex = i;
      const m = TAG_Y.exec(s);
      if (!m || i + m[0].length > to) return null;
      if (!m[1].startsWith(".")) tokens.push({ kind: "tag", value: m[1], start: i, end: i + m[0].length });
      i += m[0].length;
      continue;
    }
    return null;
  }
  return tokens;
}

function nameOf(raw) {
  const t = stripClassTags(raw).trim();
  if (!t || !balanced(t)) return null;
  if (t.startsWith("[[") && wikiEnd(t, 0, t.length) === t.length) return t.slice(2, -2).trim() || null;
  return t;
}

// { name, tail, tailAt } for an attribute block string, else null. name: the attribute page title (class tags stripped,
// one [[ ]] level resolved). tail: the raw text after `::`; tailAt: where it starts in the string.
export function parseAttr(string) {
  if (typeof string !== "string" || string.indexOf("::") === -1) return null;
  const m = NAME_RE.exec(string);
  if (!m) return null;
  const name = nameOf(m[1]);
  if (!name) return null;
  return { name, tail: string.slice(m[0].length), tailAt: m[0].length };
}

// Index after the code span or code block that opens at i (a backtick), or -1 when it does not close.
function codeEnd(s, i) {
  if (s.startsWith("```", i)) {
    const close = s.indexOf("```", i + 3);
    return close < 0 ? -1 : close + 3;
  }
  const close = s.indexOf("`", i + 1);
  return close < 0 ? -1 : close + 1;
}

const TAG_BEFORE_RE = /[\w/&#]/;

// Every reference in text, in order: block refs ((uid)), page refs [[Page]] (outermost only), tags #tag / #[[tag]].
// Class tags (#.x) are skipped; nothing inside a code span counts. For refs-only text this is exactly the scanRefs
// token list.
export function refTokens(text) {
  const s = String(text ?? "");
  const only = scanRefs(s, 0, s.length);
  if (only) return only;
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 96) {
      const end = codeEnd(s, i);
      if (end < 0) { i++; continue; }
      i = end;
      continue;
    }
    if (c === 35 && s.startsWith("#[[", i) && (i === 0 || !TAG_BEFORE_RE.test(s[i - 1]))) {
      const end = wikiEnd(s, i + 1, s.length);
      if (end > 0) {
        const inner = s.slice(i + 3, end - 2);
        if (inner.trim() && !inner.startsWith(".")) out.push({ kind: "tag", value: inner, start: i, end });
        i = end;
        continue;
      }
    }
    if (c === 91 && s.charCodeAt(i + 1) === 91) {
      const end = wikiEnd(s, i, s.length);
      if (end > 0) {
        const inner = s.slice(i + 2, end - 2);
        if (inner.trim()) out.push({ kind: "page", value: inner, start: i, end });
        i = end;
        continue;
      }
    }
    if (c === 40 && s.charCodeAt(i + 1) === 40) {
      BLOCK_Y.lastIndex = i;
      const m = BLOCK_Y.exec(s);
      if (m) {
        out.push({ kind: "block", value: m[1], start: i, end: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (c === 35 && (i === 0 || !TAG_BEFORE_RE.test(s[i - 1]))) {
      TAG_Y.lastIndex = i;
      const m = TAG_Y.exec(s);
      if (m) {
        if (!m[1].startsWith(".")) out.push({ kind: "tag", value: m[1], start: i, end: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  return out;
}

// The references of text when it holds at least one and nothing but references, class tags and whitespace; else null.
export function refsOnlyTokens(text) {
  const s = String(text ?? "");
  const r = scanRefs(s, 0, s.length);
  return r && r.length ? r : null;
}

// True when text holds at least one reference and nothing but references, class tags and whitespace.
export function refsOnly(text) {
  return refsOnlyTokens(text) !== null;
}

// True when text is only whitespace and class tags (a blank attribute tail).
export function isBlank(text) {
  return !stripClassTags(String(text ?? "")).trim();
}
