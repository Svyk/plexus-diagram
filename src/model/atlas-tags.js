// HEP-16: tags and attributes on boards in Plexus Atlas.
// Pure: no DOM, no Roam calls. Reads inline #tag / #[[tag]] / [[tag]] from a board's own block string and
// attributes from its direct children via Roam's attribute model (src/model/attr-model.js), where bare `Name::`
// stores values in child blocks and inline `Status:: Active` stores values on the attribute block itself.
// Also provides lossless block-string tag edits that never touch `{{[[diagram]]}}` or layout props.
import { assertionsOf, parseAttr, refTokens } from "./attr-model.js";
import { isDiagramString } from "../discovery.js";
import { isContainerString } from "./regions.js";
import { readPlexus } from "./schema.js";

const DIAGRAM_MACRO = /\{\{\s*(?:\[\[diagram\]\]|diagram)(?=[\s:}(])(?:[^{}]|\{\{[^{}]*\}\})*\}\}/gi;
const CONTAINER_TYPES = new Set(["edges", "snapshots", "regions", "trails", "picture", "sheets"]);
const TAG_RE = /#\[\[((?:[^[\]]|\[\[[^[\]]*\]\])+)\]\]|#([^\s,#[\]{}()]+)|\[\[((?:[^[\]]|\[\[[^[\]]*\]\])+)\]\]/g;
const HASH_TAG_RE = /#\[\[((?:[^[\]]|\[\[[^[\]]*\]\])+)\]\]|#([^\s,#[\]{}()]+)/g;
const TAG_ATTR_NAMES = new Set(["tag", "tags"]);
const SIMPLE_TAG_NAME = /^[^\s,#[\]{}()]+$/;

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isClassTag = (name) => name.startsWith(".");

// Normalize a raw tag name (without leading `#` or outer `[[...]]`). Empty when invalid or a CSS class tag.
export function cleanTagName(raw) {
  let s = str(raw).trim();
  if (!s) return "";
  if (s.startsWith("#")) s = s.slice(1).trim();
  if (s.startsWith("[[") && s.endsWith("]]")) s = s.slice(2, -2).trim();
  s = s.replace(/\s+/g, " ").trim();
  if (!s || isClassTag(s)) return "";
  if (/[\r\n\u2028\u2029]/.test(s) || /\{\{|\}\}|\[\[|\]\]/.test(s)) return "";
  return s;
}

// Format a tag name as Roam block syntax: `#project` or `#[[Q2 Plan]]`.
export function formatTagToken(raw) {
  const name = cleanTagName(raw);
  if (!name) return "";
  return SIMPLE_TAG_NAME.test(name) ? `#${name}` : `#[[${name}]]`;
}

// Canonical display label for a tag: `#project` or `#Q2 Plan`.
export function displayTag(raw) {
  const name = cleanTagName(raw);
  return name ? `#${name}` : "";
}

// Canonical case-insensitive comparison key for a tag or `Name:: Value` attribute label.
export function tagKey(label) {
  const s = str(label).trim();
  if (!s) return "";
  const idx = s.indexOf("::");
  if (idx > 0 && !s.startsWith("#")) {
    const name = s.slice(0, idx).trim().toLowerCase();
    const val = s.slice(idx + 2).trim().toLowerCase();
    return name && val ? `attr:${name}::${val}` : "";
  }
  const name = cleanTagName(s).toLowerCase();
  return name ? `tag:${name}` : "";
}

// True when a board string has only whitespace and #tag / #[[tag]] tokens outside its diagram macro.
export function stripTrailingBlockTags(string) {
  const s = str(string);
  const m = /^\s*(\{\{\s*(?:\[\[diagram\]\]|diagram)(?=[\s:}(])(?:[^{}]|\{\{[^{}]*\}\})*\}\})([\s\S]*)$/i.exec(s);
  if (!m) return null;
  const tail = m[2];
  if (!tail.trim()) return { macro: m[1], tail: "" };
  const rest = tail.replace(HASH_TAG_RE, " ").trim();
  if (rest) return null;
  return { macro: m[1], tail };
}

function pushUnique(out, seen, label) {
  const k = tagKey(label);
  if (!k || seen.has(k)) return;
  seen.add(k);
  out.push(label);
}

// Inline `#tag`, `#[[tag]]`, and `[[tag]]` tokens on a board block's own string.
// Never extracts `diagram` from `{{[[diagram]]...}}`, never extracts class tags (`#.foo`), never extracts `((uid))`.
export function extractBlockTags(string) {
  const s = str(string);
  if (!s || (s.indexOf("#") === -1 && s.indexOf("[[") === -1)) return [];
  const out = [];
  const seen = new Set();
  // Text outside the diagram macro: `#tag`, `#[[tag]]`, `[[tag]]`.
  const outside = s.replace(DIAGRAM_MACRO, " ");
  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(outside)) !== null) {
    const raw = m[1] ?? m[2] ?? m[3] ?? "";
    const label = displayTag(raw);
    if (label) pushUnique(out, seen, label);
  }
  // Inline `#tag` / `#[[tag]]` inside the macro's `:title` part (if the user tagged inside the title).
  DIAGRAM_MACRO.lastIndex = 0;
  while ((m = DIAGRAM_MACRO.exec(s)) !== null) {
    const token = m[0];
    const colon = token.indexOf(":");
    if (colon < 0) continue;
    const inner = token.slice(colon + 1, -2);
    if (inner.indexOf("#") === -1) continue;
    HASH_TAG_RE.lastIndex = 0;
    let hm;
    while ((hm = HASH_TAG_RE.exec(inner)) !== null) {
      const raw = hm[1] ?? hm[2] ?? "";
      const label = displayTag(raw);
      if (label) pushUnique(out, seen, label);
    }
  }
  return out;
}

const isContainerKid = (kid) => {
  const type = readPlexus(kid?.[":block/props"])?.type;
  return CONTAINER_TYPES.has(type) || isContainerString(kid?.[":block/string"]);
};

const isPositionedCard = (kid) => {
  const p = readPlexus(kid?.[":block/props"]);
  return Boolean(p && (Number.isFinite(p.x) || Number.isFinite(p.y)));
};

// Direct children of a board block that are bare `Name::` attributes (whose values live in child blocks).
export function bareAttrUids(kids) {
  const out = [];
  const seen = new Set();
  for (const kid of Array.isArray(kids) ? kids : []) {
    if (!isObject(kid) || isContainerKid(kid)) continue;
    const s = str(kid[":block/string"] ?? kid.string);
    if (!s || isDiagramString(s) || s.indexOf("::") === -1) continue;
    const parsed = parseAttr(s);
    if (!parsed || parsed.kind !== "blank") continue;
    const uid = str(kid[":block/uid"] ?? kid.uid);
    if (uid && !seen.has(uid)) {
      seen.add(uid);
      out.push(uid);
    }
  }
  return out;
}

// Tags and attributes from a board's direct children (and loaded bare-attribute child values via `members`).
// Follows attr-model.js: `Status:: Active` -> `Status:: Active`; `Tags:: #project [[Q2]]` -> `#project`, `#Q2`;
// bare `Status::` with child `Done` -> `Status:: Done`; unpositioned pure-tag children `#urgent` -> `#urgent`.
export function extractChildTags(kids, members = null) {
  if (!Array.isArray(kids) || !kids.length) return [];
  const extra = members instanceof Map ? members : new Map(Object.entries(members || {}));
  const out = [];
  const seen = new Set();
  const attrNodes = [];
  for (const kid of kids) {
    if (!isObject(kid) || isContainerKid(kid)) continue;
    const s = str(kid[":block/string"] ?? kid.string);
    if (!s || isDiagramString(s)) continue;
    const uid = str(kid[":block/uid"] ?? kid.uid);
    if (s.indexOf("::") !== -1 && parseAttr(s)) {
      const sub = extra.get(uid);
      const children = Array.isArray(sub) ? sub : (Array.isArray(kid[":block/children"]) ? kid[":block/children"] : (Array.isArray(kid.children) ? kid.children : undefined));
      attrNodes.push({
        uid,
        string: s,
        order: kid[":block/order"] ?? kid.order,
        ...(children ? { children } : {}),
      });
      continue;
    }
    // Pure tag-only unpositioned direct child (e.g. a user added `#project #sprint` under the board block).
    if (!isPositionedCard(kid) && s.indexOf("#") !== -1) {
      const toks = refTokens(s);
      if (toks && toks.length && toks.every((t) => t.type === "tag")) {
        for (const t of toks) {
          const label = displayTag(t.key);
          if (label) pushUnique(out, seen, label);
        }
      }
    }
  }
  if (attrNodes.length) {
    for (const a of assertionsOf(attrNodes, { depth: 1 })) {
      const isTagsAttr = TAG_ATTR_NAMES.has(a.name.toLowerCase());
      for (const v of a.values || []) {
        if (v.kind === "block") continue;
        const val = str(v.key).replace(/\s+/g, " ").trim();
        if (!val) continue;
        if (isTagsAttr) {
          const label = displayTag(val);
          if (label) pushUnique(out, seen, label);
        } else {
          pushUnique(out, seen, `${a.name}:: ${val}`);
        }
      }
    }
  }
  return out;
}

// Combined normalized tags for a board entry: block string tags first, then direct child attribute/tag entries.
export function tagsFromBoard(string, kids = null, members = null) {
  const out = [];
  const seen = new Set();
  for (const t of extractBlockTags(string)) pushUnique(out, seen, t);
  if (Array.isArray(kids) && kids.length) {
    for (const t of extractChildTags(kids, members)) pushUnique(out, seen, t);
  }
  return out;
}

// Aggregate unique tags across board entries with counts, sorted by count desc then label asc.
export function collectAtlasTags(entries) {
  const byKey = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    const seenBoard = new Set();
    for (const t of Array.isArray(e?.tags) ? e.tags : []) {
      const k = tagKey(t);
      if (!k || seenBoard.has(k)) continue;
      seenBoard.add(k);
      const cur = byKey.get(k);
      if (cur) cur.count += 1;
      else byKey.set(k, { key: k, label: t, count: 1, isAttr: !t.startsWith("#") && t.includes("::") });
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.label.toLowerCase().localeCompare(b.label.toLowerCase()));
}

export function entryHasTag(entry, selectedTag) {
  const want = tagKey(selectedTag);
  if (!want) return true;
  const tags = Array.isArray(entry?.tags) ? entry.tags : [];
  for (const t of tags) if (tagKey(t) === want) return true;
  return false;
}

// Remove one tag token from a board block string without ever touching `{{[[diagram]]...}}` macro keywords or `((uid))`.
export function removeBlockTag(string, rawTag) {
  const s = str(string);
  const want = tagKey(rawTag);
  if (!s || !want) return s;
  // Split string into diagram macro spans (protected) and outside spans (editable).
  const spans = [];
  let last = 0;
  DIAGRAM_MACRO.lastIndex = 0;
  let m;
  while ((m = DIAGRAM_MACRO.exec(s)) !== null) {
    if (m.index > last) spans.push({ text: s.slice(last, m.index), macro: false });
    spans.push({ text: m[0], macro: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) spans.push({ text: s.slice(last), macro: false });

  let removedOutside = false;
  const stripFrom = (text, re) => {
    re.lastIndex = 0;
    let out = "";
    let at = 0;
    let tm;
    let hit = false;
    while ((tm = re.exec(text)) !== null) {
      const name = tm[1] ?? tm[2] ?? tm[3] ?? "";
      if (tagKey(name) === want) {
        out += text.slice(at, tm.index);
        at = tm.index + tm[0].length;
        hit = true;
      }
    }
    out += text.slice(at);
    return { text: out, hit };
  };

  for (const sp of spans) {
    if (sp.macro) continue;
    const res = stripFrom(sp.text, TAG_RE);
    if (res.hit) {
      sp.text = res.text.replace(/[ \t]{2,}/g, " ");
      removedOutside = true;
    }
  }
  // If the tag lived only inside the `:title` portion of the macro, strip `#tag` / `#[[tag]]` there without touching `[[diagram]]`.
  if (!removedOutside) {
    for (const sp of spans) {
      if (!sp.macro) continue;
      const colon = sp.text.indexOf(":");
      if (colon < 0) continue;
      const head = sp.text.slice(0, colon + 1);
      const inner = sp.text.slice(colon + 1, -2);
      const res = stripFrom(inner, HASH_TAG_RE);
      if (res.hit) {
        sp.text = `${head}${res.text.replace(/[ \t]{2,}/g, " ").trim()}}}`;
      }
    }
  }
  return spans.map((sp) => sp.text).join("").replace(/[ \t]{2,}/g, " ").trim();
}

// Add one `#tag` / `#[[tag]]` to the end of a board block string (no-op if already present). Never touches `{{[[diagram]]}}`.
export function addBlockTag(string, rawTag) {
  const s = str(string);
  const tok = formatTagToken(rawTag);
  if (!tok) return s;
  const want = tagKey(tok);
  if (extractBlockTags(s).some((t) => tagKey(t) === want)) return s;
  const trimmed = s.trimEnd();
  return trimmed ? `${trimmed} ${tok}` : tok;
}

// Apply a batch of tag removals and additions to a board block string in one pure transform (one undo step on write).
export function applyBlockTagDiff(string, { add = [], remove = [] } = {}) {
  let next = str(string);
  for (const tag of Array.isArray(remove) ? remove : []) next = removeBlockTag(next, tag);
  for (const tag of Array.isArray(add) ? add : []) next = addBlockTag(next, tag);
  return next;
}
