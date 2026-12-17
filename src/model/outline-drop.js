// Pure model for Option-dragging board cards/sections into a Roam outline, and Copy as references.
// No DOM, no host calls. Reuses board reading order (byReadingPosition) and top-level deduplication (topLevelOf).
import { byReadingPosition, topLevelOf } from "./board.js";
import { pdfFileTitle, pdfMacroUrl } from "./pdf.js";
import { isQueryString } from "./query.js";
import { classifyString, itemLabel, parseBoardTitle, plainText, readPlexus } from "./schema.js";

export const ALIAS_LABEL_MAX = 60;
// Horizontal offset past a block's text start that nests a drop as first child (clamped for narrow sidebars).
export const CHILD_INDENT_PX = 48;
// Single drop-time pull to verify neither the target block nor any ancestor is a Plexus/Roam board.
export const OUTLINE_PARENTS_PULL = "[:block/uid :block/string :block/props {:block/parents [:block/uid :block/string :block/props]}]";
const CHILD_LINE_INDENT = 24;
const MIN_LINE_W = 40;

const isBoardEntity = (entity, boardUid = "") => {
  if (!entity || typeof entity !== "object") return false;
  const uid = entity[":block/uid"] ?? entity.uid ?? "";
  if (boardUid && uid === boardUid) return true;
  const str = entity[":block/string"] ?? entity.string ?? "";
  if (typeof str === "string" && classifyString(str).kind === "board") return true;
  const plexus = readPlexus(entity[":block/props"] ?? entity.props);
  return plexus?.v === 2;
};

// True when a pulled target block is a board block or sits inside any board block's tree.
export function isBoardTreeNode(node, boardUid = "") {
  if (!node || typeof node !== "object") return false;
  if (isBoardEntity(node, boardUid)) return true;
  const parents = node[":block/parents"] ?? node.parents;
  if (!Array.isArray(parents)) return false;
  for (const parent of parents) {
    if (isBoardEntity(parent, boardUid)) return true;
  }
  return false;
}

function stripComponents(s) {
  const str = String(s ?? "");
  if (!str.includes("{{")) return str;
  let out = "";
  let i = 0;
  while (i < str.length) {
    if (str[i] === "{" && str[i + 1] === "{") {
      let depth = 2;
      let j = i + 2;
      while (j < str.length && depth > 0) {
        if (str[j] === "{") depth += 1;
        else if (str[j] === "}") depth -= 1;
        j += 1;
      }
      out += " ";
      i = depth === 0 ? j : i + 2;
      continue;
    }
    out += str[i];
    i += 1;
  }
  return out;
}

const firstNonEmptyLine = (s) => {
  for (const line of String(s ?? "").split(/\r?\n/)) {
    if (line.trim()) return line;
  }
  return "";
};

function cleanAliasLabel(s, { resolve = null, max = ALIAS_LABEL_MAX, resolveDepth = 0 } = {}) {
  let t = stripComponents(String(s ?? ""));
  t = t.replace(/[\r\n]+/g, " ");
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  t = t.replace(/\[([^[\]]*)\]\(\(\([\w-]+\)\)\)/g, "$1");
  t = t.replace(/\[([^[\]]*)\]\(\[\[[^\]]*\]\]\)/g, "$1");
  t = t.replace(/\[([^[\]]*)\]\([^)]*\)/g, "$1");
  t = t.replace(/\(\(([\w-]+)\)\)/g, (_, refUid) => {
    if (resolveDepth > 0 || typeof resolve !== "function") return " ";
    try {
      const got = resolve(refUid);
      if (typeof got === "string" && got.trim()) {
        const line = firstNonEmptyLine(stripComponents(got));
        return line ? ` ${cleanAliasLabel(line, { resolve: null, max, resolveDepth: 1 })} ` : " ";
      }
    } catch { /* ignore */ }
    return " ";
  });
  let prev;
  do {
    prev = t;
    t = t.replace(/#?\[\[([^[\]]*)\]\]/g, "$1");
  } while (t !== prev);
  t = t.replace(/\[\[|\]\]/g, " ");
  t = t.replace(/(^|\s)#([^\s#]+)/g, "$1$2");
  t = t.replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\^\^(.+?)\^\^/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
  t = t.replace(/`|\*\*|__|\^\^|~~|\{\{|\}\}|[{}]/g, "");
  t = t.replace(/[[\]()]/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  if (t.length > max) t = `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
  return t;
}

function componentFallbackLabel(raw, item, { resolve = null, max = ALIAS_LABEL_MAX } = {}) {
  const text = String(raw ?? "").trim();
  if (isQueryString(text)) return "Query";
  if (item?.kind === "pdf" || classifyString(text).kind === "pdf") {
    const url = pdfMacroUrl(text);
    const file = url ? cleanAliasLabel(pdfFileTitle(url), { max }) : "";
    return file || "PDF";
  }
  if (item?.kind === "board" || classifyString(text).kind === "board") {
    return cleanAliasLabel(parseBoardTitle(text), { max }) || "Board";
  }
  const embed = /^\{\{\s*(?:\[\[)?embed(?:\]\])?\s*:\s*\(\(([\w-]+)\)\)\s*\}\}$/i.exec(text);
  if (embed) {
    if (typeof resolve === "function") {
      try {
        const got = resolve(embed[1]);
        const cleaned = typeof got === "string" ? cleanAliasLabel(firstNonEmptyLine(stripComponents(got)), { max }) : "";
        if (cleaned) return cleaned;
      } catch { /* ignore */ }
    }
    return "Embed";
  }
  if (/^\{\{\s*(?:\[\[)?table(?:\]\])?\s*\}\}$/i.test(text) || item?.tableUid) return "Table";
  if (/^\{\{\s*(?:\[\[)?(?:video|youtube|vimeo|loom)(?:\]\])?\s*:/i.test(text)) return "Video";
  if (/^\{\{\s*(?:\[\[)?audio(?:\]\])?\s*:/i.test(text)) return "Audio";
  const comp = /^\{\{\s*(?:\[\[)?([a-zA-Z0-9 _-]+)(?:\]\])?(?:\s*:|\s*\}\})/.exec(text);
  if (comp) {
    const name = cleanAliasLabel(comp[1], { max });
    if (name && !/^(?:todo|done)$/i.test(name)) {
      return name[0].toUpperCase() + name.slice(1);
    }
  }
  return "";
}

function aliasLabelFor(item, { targetUid = "", resolve = null, max = ALIAS_LABEL_MAX } = {}) {
  let raw = "";
  if (item?.target?.kind === "block" && targetUid && typeof resolve === "function") {
    try {
      const got = resolve(targetUid);
      if (typeof got === "string" && got.trim()) raw = got;
    } catch { /* fall back to item fields */ }
  }
  if (!raw && typeof item?.string === "string" && item.string.trim()) raw = item.string;
  const stripped = stripComponents(raw);
  const line = firstNonEmptyLine(stripped);
  let label = line ? cleanAliasLabel(line, { resolve, max }) : "";
  if (!label) {
    label = componentFallbackLabel(raw, item, { resolve, max });
  }
  if (!label) {
    const fallback = itemLabel(item, resolve) || item?.title || "";
    label = cleanAliasLabel(firstNonEmptyLine(stripComponents(fallback)), { resolve, max });
  }
  return label || (item?.type === "section" ? "Section" : "Note");
}

// String to write for one card or section in an outline drop or ref outline export.
// Returns "" when the item should be skipped (ink strokes, drop chutes, or missing block/page backing).
// Sections are real Roam blocks in schema v2: a section with text becomes ((sectionUid)) (or an alias in alias mode),
// while an untitled section falls back to plain text "Section" so Roam never renders a blank reference.
export function itemRefText(item, { alias = false, resolve = null } = {}) {
  if (!item || item.ink || item.chute) return "";
  if (item.type === "section") {
    const uid = typeof item.uid === "string" ? item.uid.trim() : "";
    const hasText = String(item.string ?? "").trim().length > 0;
    if (uid && hasText) {
      return alias ? `[${aliasLabelFor(item, { targetUid: uid, resolve })}](((${uid})))` : `((${uid}))`;
    }
    return plainText(item.title || item.string, 80) || "Section";
  }
  const t = item.target;
  if (t?.kind === "page") {
    const title = String(t.title ?? "").trim();
    if (!title) return "";
    return alias ? `[${cleanAliasLabel(title) || "Page"}]([[${title}]])` : `[[${title}]]`;
  }
  if (t?.kind === "block" && t.page) {
    const title = String(t.page ?? "").trim();
    if (!title) return "";
    return alias ? `[${cleanAliasLabel(title) || "Page"}]([[${title}]])` : `[[${title}]]`;
  }
  if (t?.kind === "block") {
    const uid = typeof (t.refUid ?? t.uid) === "string" ? String(t.refUid ?? t.uid).trim() : "";
    if (!uid) return "";
    return alias ? `[${aliasLabelFor(item, { targetUid: uid, resolve })}](((${uid})))` : `((${uid}))`;
  }
  const uid = typeof item.uid === "string" ? item.uid.trim() : "";
  if (!uid) return "";
  return alias ? `[${aliasLabelFor(item, { targetUid: uid, resolve })}](((${uid})))` : `((${uid}))`;
}

// Plans the nested outline tree for a dragged selection (cards and/or sections) in board reading order.
// Uses topLevelOf so selecting both a section and its member does not duplicate the member.
export function planOutlineDrop(board, rects, uids, { alias = false, resolve = null } = {}) {
  if (!board?.items) return { nodes: [], count: 0 };
  let count = 0;
  const walk = (list) => {
    const out = [];
    for (const uid of byReadingPosition(list, board, rects)) {
      const item = board.items.get(uid);
      if (!item || item.ink || item.chute) continue;
      const string = itemRefText(item, { alias, resolve });
      if (!string) continue;
      const children = item.type === "section" ? walk(item.members || []) : [];
      count += 1;
      out.push({ string, children, sourceUid: item.uid || null });
    }
    return out;
  };
  const top = topLevelOf(board, uids || []);
  return { nodes: walk(top), count };
}

// Formats a planned outline tree as Roam-pasteable Markdown bullets (2-space indentation, text/plain).
export function formatRefOutline(nodes) {
  const lines = [];
  const emit = (list, depth) => {
    for (const node of list || []) {
      lines.push(`${"  ".repeat(depth)}- ${node.string}`);
      if (node.children?.length) emit(node.children, depth + 1);
    }
  };
  emit(nodes, 0);
  return lines.length ? `${lines.join("\n")}\n` : "";
}

// Decides where a pointer over a Roam block row drops: "before" (top half), "after" (bottom half left),
// or "child" (bottom half indented right, or whenever the block already shows expanded children).
// On a zoomed root row (zoomedRoot: true), before/after map to first/last child of the zoomed block
// so drops never land outside the zoomed view in its hidden parent.
// Returns { position, order?, line: { left, top, width } } in client coordinates, or null for an invalid rect.
export function decideOutlinePlacement({
  clientX = 0,
  clientY = 0,
  rowRect = null,
  textLeft = null,
  hasOpenChildren = false,
  forbidChild = false,
  zoomedRoot = false,
} = {}) {
  if (!rowRect || !(rowRect.height > 0) || !(rowRect.width > 0)) return null;
  const baseLeft = Number.isFinite(textLeft) ? textLeft : rowRect.left + 24;
  const midY = rowRect.top + rowRect.height * 0.5;
  const childLeft = Math.min(baseLeft + CHILD_LINE_INDENT, Math.max(baseLeft, rowRect.right - MIN_LINE_W));
  const childLine = { left: childLeft, top: rowRect.bottom, width: Math.max(MIN_LINE_W, rowRect.right - childLeft) };
  if (zoomedRoot) {
    if (forbidChild) return null;
    if (clientY < midY) return { position: "child", order: 0, line: childLine };
    const indentX = Math.min(baseLeft + CHILD_INDENT_PX, rowRect.left + rowRect.width * 0.5);
    const asFirstChild = Boolean(hasOpenChildren) || clientX >= indentX;
    return { position: "child", order: asFirstChild ? 0 : "last", line: childLine };
  }
  if (clientY < midY) {
    return {
      position: "before",
      line: { left: baseLeft, top: rowRect.top, width: Math.max(MIN_LINE_W, rowRect.right - baseLeft) },
    };
  }
  const indentX = Math.min(baseLeft + CHILD_INDENT_PX, rowRect.left + rowRect.width * 0.5);
  const asChild = !forbidChild && (Boolean(hasOpenChildren) || clientX >= indentX);
  if (asChild) {
    return {
      position: "child",
      line: childLine,
    };
  }
  return {
    position: "after",
    line: { left: baseLeft, top: rowRect.bottom, width: Math.max(MIN_LINE_W, rowRect.right - baseLeft) },
  };
}
