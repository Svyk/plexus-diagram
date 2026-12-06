// Colour-highlighter tags on a block string. No DOM and no props.
// The caller that already has a props fill keeps it and does not call fillFromTags.

const NAME = "[A-Za-z0-9_]+";

// Longer forms first so #bg-ch- is not swallowed by #bg-. Color Highlighter v7 adds a dot (#.bg-, #.box-).
const BG_FORMS = [
  ["#\\[\\[", "\\]\\]"],
  ["#", ""],
  ["\\[\\[", "\\]\\]"],
];
const BG_KINDS = ["\\.?bg-ch-", "\\.?bg-", "\\.box-ch-", "\\.box-"];

const BG_SRC = BG_FORMS.flatMap(([open, close]) => BG_KINDS.map((kind) => `${open}${kind}${NAME}${close}`)).join("|");

// One capture per alternative; TAG_KINDS[i] says whether group i + 1 is a bg or a text colour.
const TAG_PARTS = [];
for (const [open, close] of BG_FORMS) {
  for (const kind of BG_KINDS) TAG_PARTS.push(["bg", `${open}${kind}(${NAME})${close}`]);
  if (open === "#\\[\\[") TAG_PARTS.push(["text", `#\\[\\[c:(${NAME})\\]\\]`]);
  if (open === "#") TAG_PARTS.push(["text", `#c:(${NAME})`]);
}
const TAG_SRC = TAG_PARTS.map((part) => part[1]).join("|");
const TAG_KINDS = TAG_PARTS.map((part) => part[0]);

// Light washes from the colour highlighter's defaults. Purple and pink are not
// in that stylesheet; grey is the same wash as gray.
const GRAY = "#dddddd";
const FALLBACK = {
  red: "#fcb8b8",
  orange: "#ffecd0",
  yellow: "#fff6b9",
  green: "#d3f8d5",
  blue: "#cee9ff",
  purple: "#e5d4fc",
  pink: "#ffd0ea",
  gray: GRAY,
  grey: GRAY,
  teal: "#39cccc",
};

function tagOf(match) {
  for (let i = 0; i < TAG_KINDS.length; i += 1) {
    if (match[i + 1] !== undefined) return { kind: TAG_KINDS[i], name: match[i + 1] };
  }
  return null;
}

export function highlighterTags(string) {
  const out = { bg: null, text: null };
  if (typeof string !== "string" || !string) return out;
  // A plain note has neither marker. Building the tag expression is the whole cost.
  if (string.indexOf("#") === -1 && string.indexOf("[[") === -1) return out;
  const re = new RegExp(TAG_SRC, "g");
  let match = re.exec(string);
  while (match) {
    const tag = tagOf(match);
    if (tag?.kind === "bg" && out.bg == null) out.bg = tag.name;
    if (tag?.kind === "text" && out.text == null) out.text = tag.name;
    if (out.bg != null && out.text != null) break;
    match = re.exec(string);
  }
  return out;
}

function probed(probe, key) {
  const value = probe(key);
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

// probe(name) is the computed --cl-lh-<name> or --cl-dk-<name>. Non-empty wins.
// A probe that only reads custom properties is also asked for those variable names.
function fromProbe(probe, name) {
  if (typeof probe !== "function") return "";
  const direct = probed(probe, name);
  if (direct) return direct;
  const lower = name.toLowerCase();
  if (lower !== name) {
    const folded = probed(probe, lower);
    if (folded) return folded;
  }
  return probed(probe, `--cl-lh-${lower}`) || probed(probe, `--cl-dk-${lower}`);
}

export function fillFromTags(tags, probe) {
  const parsed = typeof tags === "string" || tags == null ? highlighterTags(tags) : tags;
  const name = typeof parsed?.bg === "string" ? parsed.bg : "";
  if (!name) return "";
  return fromProbe(probe, name) || FALLBACK[name.toLowerCase()] || "";
}

function bgSpans(string) {
  const out = [];
  const re = new RegExp(BG_SRC, "g");
  let match = re.exec(string);
  while (match) {
    out.push([match.index, match.index + match[0].length]);
    match = re.exec(string);
  }
  return out;
}

// Drop one token and a single bordering space so the neighbours stay one gap apart.
function dropSpan(string, start, end) {
  let a = start;
  let b = end;
  const before = a > 0 && string[a - 1] === " ";
  const after = b < string.length && string[b] === " ";
  if (before && after) b += 1;
  else if (before && b === string.length) a -= 1;
  else if (after && a === 0) b += 1;
  return string.slice(0, a) + string.slice(b);
}

// name null removes the first bg token. A name replaces that token with one
// #[[bg-<name>]] (bracket form, so an editor round-trip keeps it) and drops any
// later bg token. A v7 first token keeps its kind: #[[.bg-<name>]] or #[[.box-<name>]].
// Appending happens only when the string has none.
export function rewriteBgTag(string, name) {
  const src = typeof string === "string" ? string : "";
  const spans = bgSpans(src);
  if (name == null) {
    if (!spans.length) return src;
    return dropSpan(src, spans[0][0], spans[0][1]);
  }
  if (typeof name !== "string" || !/^[A-Za-z0-9_]+$/.test(name)) return src;
  const first = spans.length ? src.slice(spans[0][0], spans[0][1]) : "";
  const v7 = /^#?(?:\[\[)?\.(bg|box)-/.exec(first);
  const token = v7 ? `#[[.${v7[1]}-${name}]]` : `#[[bg-${name}]]`;
  if (!spans.length) {
    if (!src) return token;
    return /\s$/.test(src) ? src + token : `${src} ${token}`;
  }
  let next = src;
  for (let i = spans.length - 1; i >= 1; i -= 1) {
    next = dropSpan(next, spans[i][0], spans[i][1]);
  }
  return next.slice(0, spans[0][0]) + token + next.slice(spans[0][1]);
}

// The inline highlight colours of roam-extension-color-highlighter (`#c:<color> ^^text^^`).
export const INLINE_HIGHLIGHT_COLORS = Object.freeze(["yellow", "blue", "green", "orange", "red", "fuchsia", "teal"]);

const PALETTE_OF = {
  yellow: "yellow",
  blue: "blue",
  green: "green",
  orange: "orange",
  red: "red",
  teal: "teal",
  purple: "purple",
  indigo: "indigo",
  pink: "pink",
  fuchsia: "pink",
  silver: "gray",
  gray: "gray",
  grey: "gray",
  black: "gray",
};

// A Color Highlighter colour name to a Plexus palette name, or null.
export function highlighterPaletteColor(name) {
  if (typeof name !== "string") return null;
  const key = name.trim().toLowerCase();
  return key && Object.hasOwn(PALETTE_OF, key) ? PALETTE_OF[key] : null;
}

const NAME_RE = /^[A-Za-z0-9_]+$/;
// Anchored at a `#` and run on the slice up to an opening `^^` only, so it never backtracks across the block.
const INLINE_TAG_RE = /^(?:#\[\[c:([A-Za-z0-9_]+)\]\]|#c:([A-Za-z0-9_]+))[ \t]*$/;

// Every `^^...^^` pair, left to right, with the `#c:<color>` tag right before it when there is one.
// `open` is where the first `^^` starts. An unmatched trailing `^^` is left alone.
function scanHighlights(string) {
  const out = [];
  let from = 0;
  let floor = 0;
  for (;;) {
    const open = string.indexOf("^^", from);
    if (open < 0) break;
    const close = string.indexOf("^^", open + 2);
    if (close < 0) break;
    const end = close + 2;
    from = end;
    const inner = string.slice(open + 2, close);
    const text = inner.trim();
    if (!text) { floor = end; continue; }
    let start = open;
    let tagColor = null;
    const hash = string.lastIndexOf("#", open - 1);
    if (hash >= floor) {
      const tag = INLINE_TAG_RE.exec(string.slice(hash, open));
      if (tag) {
        start = hash;
        tagColor = tag[1] ?? tag[2];
      }
    }
    floor = end;
    const color = tagColor ? tagColor.toLowerCase() : "yellow";
    out.push({ text, inner, raw: string.slice(start, end), start, end, open, color, tagColor, paletteColor: highlighterPaletteColor(color) || "yellow" });
  }
  return out;
}

// Highlighted passages: `^^text^^` (yellow), `#c:<color> ^^text^^`, `#[[c:<color>]] ^^text^^`. Empty ones are skipped.
export function extractHighlights(string) {
  if (typeof string !== "string" || !string.includes("^^")) return [];
  return scanHighlights(string).map(({ text, raw, start, end, color, tagColor, paletteColor }) => ({ text, raw, start, end, color, tagColor, paletteColor }));
}

const SPACE_RE = /\s/;
const OPENERS_RE = /[\s(\[{"'\u201c\u2018]/;

// Wraps [start, end) of string in a highlight. Yellow is native `^^text^^` unless opts.forceTag; any other colour is
// `#c:<color> ^^text^^`. A range inside one existing highlight recolours that highlight instead of nesting markers.
// A range that crosses the edge of an existing highlight returns null.
export function wrapHighlight(string, start, end, color = "yellow", opts = {}) {
  if (typeof string !== "string") return null;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > string.length || start >= end) return null;
  let norm = "yellow";
  if (typeof color === "string" && color.trim()) {
    if (!NAME_RE.test(color.trim())) return null;
    norm = color.trim().toLowerCase();
  }
  let s = start;
  let e = end;
  while (s < e && SPACE_RE.test(string[s])) s += 1;
  while (e > s && SPACE_RE.test(string[e - 1])) e -= 1;
  if (s >= e) return null;

  let from = s;
  let to = e;
  let body = string.slice(s, e);
  let passage = body;
  if (string.includes("^^")) {
    for (const h of scanHighlights(string)) {
      if (e <= h.start || s >= h.end) continue;
      if (s < h.start || e > h.end) return null;
      from = h.start;
      to = h.end;
      body = h.inner;
      passage = h.text;
      break;
    }
  }
  const tagged = norm !== "yellow" || Boolean(opts?.forceTag);
  let wrapped = tagged ? `#c:${norm} ^^${body}^^` : `^^${body}^^`;
  let lead = "";
  if (tagged && from > 0 && !OPENERS_RE.test(string[from - 1])) lead = " ";
  wrapped = lead + wrapped;
  const next = string.slice(0, from) + wrapped + string.slice(to);
  const outStart = from + lead.length;
  return {
    string: next,
    passage,
    color: norm,
    paletteColor: highlighterPaletteColor(norm) || "yellow",
    start: outStart,
    end: from + wrapped.length,
  };
}
