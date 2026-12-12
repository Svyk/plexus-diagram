// R9 B1: roam-plexus drawings and library shapes as library rows. Pure: rows from pulls, payload decoding with an
// injected inflate, in-memory search and cover keys. The storage format is roam-plexus's (apiVersion 10):
//   Plexus/Libraries/<Name>        one plain-text block per shape, optional `Category:: [[Shapes/<Name>]]` and
//     <Shape name>                 `Keywords:: a, b` children, and a data child: a code fence whose first content line
//       ```plain text              is `plexus-shape/1 <base64(deflate-raw(JSON {v:1, elements}))>`, or plain JSON in a
//       plexus-shape/1 ...         ```plexus-shape fence. A legacy shape has a {{[[excalidraw]]}} child instead.
//       ```
import { isDrawingString } from "./drawing-card.js";
import { queryTerms } from "./library.js";

export const PLEXUS_LIBRARIES_PREFIX = "Plexus/Libraries/";
export const SHAPE_CARD_W = 200;
export const SHAPE_CARD_H = 180;

export const DRAWINGS_QUERY = `[:find (pull ?b [:block/uid :block/string :edit/time {:block/page [:node/title :block/uid]} {(limit :block/children nil) [:block/uid :block/string {(limit :block/children nil) [:block/uid :block/string]}]}]) :where [?x :node/title "excalidraw"] [?b :block/refs ?x]]`;
export const LIBRARIES_QUERY = `[:find ?t ?u :where [?p :node/title ?t] [?p :block/uid ?u] [(clojure.string/starts-with? ?t "${PLEXUS_LIBRARIES_PREFIX}")]]`;
export const LIBRARY_KIDS_PULL = "[{(limit :block/children nil) [:block/uid]}]";
export const LIBRARY_FULL_PULL = "[{(limit :block/children nil) [:block/uid :block/string :block/order :edit/time {(limit :block/children nil) [:block/uid :block/string]}]}]";
export const SHAPE_NAMES_PULL = "[:block/uid :block/string :block/order :edit/time]";
export const SHAPE_KIDS_PULL = "[:block/uid {(limit :block/children nil) [:block/uid :block/string]}]";

const str = (v) => (typeof v === "string" ? v : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const one = (v) => (Array.isArray(v) ? v[0] : v);
const kidsOf = (node) => {
  const kids = node?.[":block/children"] ?? node?.children;
  return Array.isArray(kids) ? kids : [];
};
const uidOf = (node) => str(node?.[":block/uid"] ?? node?.uid);
const stringOf = (node) => str(node?.[":block/string"] ?? node?.string);
const fold = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const cleanName = (s) => fold(String(s ?? "").replace(/\[\[|\]\]|\(\(|\)\)|\{\{|\}\}|#|::/g, " "));

export const isAttributeBlock = (text) => /^[^:\r\n]+::/.test(str(text).trim());

export function libraryNameOf(title) {
  const t = str(title);
  if (!t.startsWith(PLEXUS_LIBRARIES_PREFIX)) return null;
  const name = t.slice(PLEXUS_LIBRARIES_PREFIX.length);
  return name && !name.includes("/") ? name : null;
}

// The texts of Roam's stored `{{-: Text elements in drawing: a; b}}` tail, in order.
export function drawingTexts(string) {
  const source = str(string);
  const at = source.indexOf("Text elements in drawing:");
  if (at < 0) return [];
  let i = at + "Text elements in drawing:".length;
  let depth = 1;
  let end = source.length;
  while (i < source.length) {
    if (source[i] === "{" && source[i + 1] === "{") { depth += 1; i += 2; continue; }
    if (source[i] === "}" && source[i + 1] === "}") {
      depth -= 1;
      if (depth === 0) { end = i; break; }
      i += 2;
      continue;
    }
    i += 1;
  }
  return source.slice(at + "Text elements in drawing:".length, end).split(/[;\n]+/).map(fold).filter(Boolean);
}

const NAME_RE = /^\s*Name::\s*(.+)$/i;
function attrName(kids) {
  for (const kid of kids) {
    const m = NAME_RE.exec(stringOf(kid));
    if (m && cleanName(m[1])) return cleanName(m[1]);
  }
  return "";
}

// host.q rows of DRAWINGS_QUERY -> [{uid, name, pageTitle, edited, texts, hay}], newest first. R10 F1: `texts` stays on
// the row, since the map's search key is built from it.
export function drawingRows(results) {
  const rows = [];
  for (const res of Array.isArray(results) ? results : []) {
    const node = one(res);
    const uid = uidOf(node);
    const string = stringOf(node);
    if (!uid || !isDrawingString(string)) continue;
    const page = one(node[":block/page"]);
    const pageTitle = str(page?.[":node/title"]);
    if (pageTitle.startsWith("roam/") || pageTitle.startsWith(PLEXUS_LIBRARIES_PREFIX)) continue;
    const kids = kidsOf(node);
    const texts = drawingTexts(string);
    let name = attrName(kids);
    if (!name) {
      const meta = kids.find((k) => /^\s*roam\/meta::/i.test(stringOf(k)));
      if (meta) name = attrName(kidsOf(meta));
    }
    if (!name && texts.length) name = cleanName(texts[0]);
    rows.push({ uid, name, pageTitle, edited: num(node[":edit/time"]), texts });
  }
  // Repeats of a page-title name on one page get " 2", " 3", oldest first.
  const byPage = new Map();
  for (const row of [...rows].sort((a, b) => a.edited - b.edited || (a.uid < b.uid ? -1 : 1))) {
    if (row.name) continue;
    if (!row.pageTitle) { row.name = "Drawing"; continue; }
    const k = (byPage.get(row.pageTitle) || 0) + 1;
    byPage.set(row.pageTitle, k);
    row.name = k === 1 ? row.pageTitle : `${row.pageTitle} ${k}`;
  }
  rows.sort((a, b) => b.edited - a.edited || (a.uid < b.uid ? -1 : 1));
  return rows.map((row) => ({ ...row, hay: [row.name, row.pageTitle, ...row.texts].join(" ").toLowerCase() }));
}

// The payload of a fenced data block, or null. Only a fence counts (roam-plexus's own read takes a bare one too).
export function shapePayloadOf(text) {
  const trimmed = str(text).trim();
  if (!trimmed.startsWith("```")) return null;
  const m = /^```([^\r\n]*)\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed);
  if (!m) return null;
  const body = m[2].trim();
  if (!body) return null;
  const first = body.split(/\r?\n/, 1)[0].trim();
  if (first.startsWith("plexus-shape/")) return body;
  if (m[1].trim() === "plexus-shape" && first.startsWith("{")) return body;
  return null;
}

// `Category:: [[Shapes/Arrows]]` -> "Arrows".
export function categoryName(line) {
  const m = /^Category::\s*(.*)$/i.exec(str(line).trim());
  if (!m) return "";
  const bare = m[1].trim().replace(/^#?\[\[|\]\]$/g, "").trim();
  return cleanName(bare.startsWith("Shapes/") ? bare.slice("Shapes/".length) : bare);
}

export function keywordsOf(line) {
  const m = /^Keywords::\s*(.*)$/i.exec(str(line).trim());
  if (!m) return [];
  const out = [];
  for (const part of m[1].split(",")) {
    const k = cleanName(part);
    if (k && !out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k);
  }
  return out;
}

const DRAWING_CHILD_RE = /^\s*\{\{\[\[excalidraw\]\]\}\}/;

// Category, keywords, data child and legacy drawing child of one shape block's children.
export function shapeParts(kids) {
  const out = { category: "", keywords: [], dataUid: null, payload: null, drawingUid: null, kidUids: [] };
  for (const kid of kids) {
    const uid = uidOf(kid);
    const s = stringOf(kid);
    if (uid) out.kidUids.push(uid);
    if (/^Category::/i.test(s.trim())) { if (!out.category) out.category = categoryName(s); continue; }
    if (/^Keywords::/i.test(s.trim())) { for (const k of keywordsOf(s)) if (!out.keywords.includes(k)) out.keywords.push(k); continue; }
    if (!out.payload) {
      const payload = shapePayloadOf(s);
      if (payload && uid) { out.payload = payload; out.dataUid = uid; continue; }
    }
    if (!out.drawingUid && uid && DRAWING_CHILD_RE.test(s)) out.drawingUid = uid;
  }
  if (out.payload) out.drawingUid = null;
  return out;
}

const shapeHay = (row) => [row.name, row.library, row.category, ...row.keywords].join(" ").toLowerCase();

// One shape row from a shape block node, or null (an attribute block, no name). `kids` false: names only, filled later.
export function shapeRow(library, node, { kids = true } = {}) {
  const uid = uidOf(node);
  const string = stringOf(node);
  if (!uid || isAttributeBlock(string)) return null;
  const parts = kids ? shapeParts(kidsOf(node)) : null;
  if (parts && !parts.payload && !parts.drawingUid) return null;
  const row = {
    uid,
    name: cleanName(string) || "Shape",
    library,
    category: parts?.category || "",
    keywords: parts?.keywords || [],
    dataUid: parts ? (parts.dataUid || parts.drawingUid) : null,
    payload: parts?.payload || null,
    edited: num(node[":edit/time"]),
    drawingUid: parts?.drawingUid || null,
    order: num(node[":block/order"]),
    kidUids: parts?.kidUids || [],
    pending: !parts,
  };
  row.hay = shapeHay(row);
  return row;
}

// Fills a names-only row from its children pull. Returns false when the block is not a shape.
export function fillShapeRow(row, node) {
  const parts = shapeParts(kidsOf(node));
  row.pending = false;
  if (!parts.payload && !parts.drawingUid) return false;
  row.category = parts.category;
  row.keywords = parts.keywords;
  row.dataUid = parts.dataUid || parts.drawingUid;
  row.payload = parts.payload;
  row.drawingUid = parts.drawingUid;
  row.kidUids = parts.kidUids;
  row.hay = shapeHay(row);
  return true;
}

// The shapes of one pulled library page (LIBRARY_FULL_PULL), in block order.
export function shapeRows(library, pageNode) {
  return kidsOf(pageNode)
    .map((node) => shapeRow(library, node))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);
}

// FNV-1a, base 36: a short stable hash of a payload for cover keys.
export function payloadHash(text) {
  let h = 0x811c9dc5;
  const s = str(text);
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export const drawingCoverKey = (uid, edited) => `rp:d:${uid}@${num(edited)}`;
export const shapeCoverKey = (dataUid, payload) => `rp:s:${dataUid}@${payloadHash(payload)}`;
export function parseCoverKey(key) {
  const m = /^rp:([ds]):([^@\s]+)@(\S*)$/.exec(str(key));
  if (!m) return null;
  return { kind: m[1] === "d" ? "drawing" : "shape", uid: m[2], stamp: m[3] };
}

export function drawingCard(row) {
  return { string: `((${row.uid}))`, kind: "drawing", text: row.name, label: row.pageTitle, coverKey: drawingCoverKey(row.uid, row.edited) };
}

export function shapeCard(row) {
  // A legacy shape is its drawing: cover, add and open go to the drawing block.
  if (row.drawingUid) {
    return { string: `((${row.drawingUid}))`, kind: "drawing", group: "shape", text: row.name, label: row.category || row.library, library: row.library, coverKey: drawingCoverKey(row.drawingUid, row.edited) };
  }
  return {
    string: `((${row.uid}))`,
    kind: "shape",
    text: row.name,
    label: row.category,
    library: row.library,
    coverKey: row.payload ? shapeCoverKey(row.dataUid, row.payload) : "",
    w: SHAPE_CARD_W,
    h: SHAPE_CARD_H,
  };
}

// In-memory search: every term a substring of hay; name hits first; drawings, then shapes.
export function findPlexusCards({ drawings = [], shapes = [], text = "", kinds = null, limit = Infinity } = {}) {
  const want = Array.isArray(kinds) && kinds.length ? new Set(kinds) : new Set(["drawing", "shape"]);
  const terms = queryTerms(text);
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : Infinity;
  const pick = (rows) => {
    if (!terms.length) return rows;
    const named = [];
    const rest = [];
    for (const row of rows) {
      const hay = str(row.hay);
      if (!terms.every((t) => hay.includes(t))) continue;
      const name = str(row.name).toLowerCase();
      (terms.every((t) => name.includes(t)) ? named : rest).push(row);
    }
    return [...named, ...rest];
  };
  const out = [];
  if (want.has("drawing")) for (const row of pick(drawings)) { if (out.length >= max) break; out.push(drawingCard(row)); }
  if (want.has("shape")) for (const row of pick(shapes)) { if (out.length >= max) break; out.push(shapeCard(row)); }
  return out;
}

// A board's ref target (board.js bagFromRef shape) -> {name, library, dataUid, payload, key} when it is a library
// shape with a payload child, else null.
export function shapeRefModel(bag) {
  if (!bag || typeof bag !== "object") return null;
  const library = libraryNameOf(bag.pageTitle);
  if (!library) return null;
  const parts = shapeParts(Array.isArray(bag.children) ? bag.children : []);
  if (!parts.payload) return null;
  return {
    name: cleanName(bag.string) || "Shape",
    library,
    dataUid: parts.dataUid,
    payload: parts.payload,
    key: shapeCoverKey(parts.dataUid, parts.payload),
  };
}

function base64Bytes(b64) {
  const clean = str(b64).replace(/\s+/g, "");
  if (!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return null;
}

function elementsOfJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== "object" || !Array.isArray(data.elements)) return null;
  if (data.v !== undefined && Number(data.v) !== 1) return null;
  return data.elements;
}

// Payload text -> compact elements, or null. `inflate(bytes)` returns the raw-inflated bytes (or text), sync or async.
export async function decodeShapePayload(payload, inflate) {
  const text = str(payload).trim();
  if (!text) return null;
  if (text.startsWith("{")) return elementsOfJson(text);
  const m = /^plexus-shape\/(\S+)\s+([\s\S]+)$/.exec(text);
  if (!m || m[1] !== "1" || typeof inflate !== "function") return null;
  const bytes = base64Bytes(m[2]);
  if (!bytes || !bytes.length) return null;
  let raw;
  try { raw = await inflate(bytes); } catch { return null; }
  if (raw == null) return null;
  let json;
  try { json = typeof raw === "string" ? raw : new TextDecoder().decode(raw); } catch { return null; }
  return elementsOfJson(json);
}
