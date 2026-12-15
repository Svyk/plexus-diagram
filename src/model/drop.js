// Pure parser for what a drop carries. No DOM: the view passes the DataTransfer-like object.
// Sources it understands: a parsed-PDF drag (PARSE_MIME), our own panel rows (CARD_MIME),
// Roam bullet drags (roam/block-uid-list*),
// Roam / browser URLs (`.../#/app/<graph>/page/<uid>`, in roam/roam-uri-list, text/uri-list or text/plain),
// anchors that carry data-link-uid / data-link-title, and text: [[Title]], #Tag, ((uid)), a bare 9-char uid.
// A page uid resolves to [[Title]] and a block uid to ((uid)) through the injected resolveUid.

import {
  NEXT_OFFER,
  OFFICE_STEP,
  markdownToParse,
  officeFetchAllowed,
  officeFormatFromName,
  officeTargetFromText,
  planFromParse,
} from "./anydoc-to-parse.js";
import { sha256Hex } from "./parse-hash.js";
import { copiedPartPlan, pinSpecFromBlock } from "./pdf-pin.js";
import { selectBlocks } from "./parse-schema.js";
import { escapeMarkdownText, flattenLine, linkSafeText, toRoamMarkdown } from "./parse-to-roam-md.js";
import { pageNoteBlocks } from "./footnotes.js";
import { parsedTableCaption } from "./roam-table.js";

export const CARD_MIME = "application/x-plexus-card";
export const PARSE_MIME = "application/x-plexus-parse";
export const PARSE_MISSING_TOAST = "Parse result not found; parse the PDF again";
export const TEXT_CARD_MAX = 4000;
export const SELECTION_MIME = "application/x-plexus-selection";
const SELECTION_MAX_UIDS = 5;
const SELECTION_UID = /^[\w-]{1,64}$/;
const MAX_DROP = 50;
const URL_LINE = /^(?:https?|roam):\/\//i;
const APP_URL = /#\/app\/([^/?#]+)(?:\/page\/([\w-]+))?/;

export function parseDropPayload(dataTransfer, { resolveUid, graph = "", office: allowOffice = true, selection = null, altKey = false } = {}) {
  if (!dataTransfer) return [];
  const take = (type) => {
    try { return String(dataTransfer.getData?.(type) || ""); } catch { return ""; }
  };
  const parseRaw = take(PARSE_MIME).trim();
  if (parseRaw) {
    try {
      const payload = JSON.parse(parseRaw);
      if (payload && typeof payload === "object" && !Array.isArray(payload)) return [{ parse: payload }];
    } catch { /* present but not JSON: do not scan it as a uid */ }
    return [];
  }
  const resolve = typeof resolveUid === "function" ? resolveUid : (uid) => `((${uid}))`;
  const own = take(CARD_MIME).trim();
  if (own) {
    if (own.startsWith("{")) {
      try {
        const parsed = JSON.parse(own);
        // R7 L1-d: a stack of library cells is one drag: { list: [{ string, w?, h? }, …] }.
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.list)) {
          const out = [];
          for (const entry of parsed.list) {
            if (out.length >= MAX_DROP) break;
            const string = typeof entry?.string === "string" ? entry.string.trim() : "";
            if (!string) continue;
            const sized = Number(entry.w) > 0 && Number(entry.h) > 0 && Number.isFinite(Number(entry.w)) && Number.isFinite(Number(entry.h));
            out.push(sized ? { string, w: Number(entry.w), h: Number(entry.h) } : { string });
          }
          return out;
        }
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && typeof parsed.string === "string" && parsed.string.trim()) {
          if (typeof parsed.w === "number" && Number.isFinite(parsed.w) && parsed.w > 0
            && typeof parsed.h === "number" && Number.isFinite(parsed.h) && parsed.h > 0) {
            return [{ string: parsed.string, w: parsed.w, h: parsed.h }];
          }
          return [{ string: parsed.string }];
        }
      } catch { /* plain Roam string such as {{[[pdf]]: ...}} */ }
    }
    return [{ string: own }];
  }
  const officeFiles = allowOffice ? officeFilesFrom(dataTransfer) : [];
  if (officeFiles.length) return officeFiles.map((office) => ({ office }));
  const tokens = (text) => text.split(/\s+/).filter((t) => /^[\w-]+$/.test(t));
  let uids = tokens(take("roam/block-uid-list-only-parents"));
  if (!uids.length) uids = tokens(take("roam/block-uid-list"));
  if (!uids.length) {
    // A highlighted passage wins over the links inside it: a sentence holding [[Page]] stays one card.
    const sel = selectionOf(take(SELECTION_MIME), selection, take("text/plain"));
    const entry = sel ? selectionDropEntry(sel, { altKey }) : null;
    if (entry) return [entry];
  }
  if (!uids.length) {
    for (const type of ["roam/roam-uri-list", "text/uri-list", "text/plain"]) {
      for (const raw of take(type).split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        if (type === "text/plain" && !URL_LINE.test(line)) continue;
        const app = APP_URL.exec(line);
        if (app && graph && decodeURIComponent(app[1]) !== graph) continue;
        const m = app ? (app[2] ? [null, app[2]] : null) : line.match(/\/page\/([\w-]+)/);
        if (m) uids.push(m[1]);
      }
      if (uids.length) break;
    }
  }
  if (!uids.length) {
    for (const m of take("text/html").matchAll(/data-link-uid="([\w-]+)"/g)) uids.push(m[1]);
  }
  if (uids.length) {
    const out = [];
    for (const uid of [...new Set(uids)].slice(0, MAX_DROP)) {
      let string = null;
      try { string = resolve(uid); } catch { string = null; }
      if (typeof string === "string" && string.trim()) out.push({ string });
    }
    if (out.length === 1) {
      const office = allowOffice ? officeTargetFromText(out[0].string) : null;
      if (office) return [{ office }];
    }
    if (out.length) return out;
  }
  const soleOffice = (text) => {
    const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    if (lines.length !== 1) return null;
    return officeTargetFromText(lines[0]);
  };
  const droppedOffice = !allowOffice ? null : soleOffice(take("text/uri-list")) || soleOffice(take("text/plain")) || officeTargetFromText(take("text/html").trim());
  if (droppedOffice) return [{ office: droppedOffice }];
  const chunks = [take("text/plain"), take("text/html")];
  const types = dataTransfer.types;
  if (types) for (const type of types) chunks.push(take(type));
  const blob = chunks.join("\n");
  if (!blob.trim()) return [];
  const page = blob.match(/\[\[([^\]]+)\]\]/);
  if (page) return [{ string: `[[${page[1]}]]` }];
  const blockRef = blob.match(/\(\(([^)]+)\)\)/);
  if (blockRef) return [{ string: `((${blockRef[1]}))` }];
  const linked = take("text/html").match(/data-link-title="([^"]+)"/);
  if (linked) return [{ string: `[[${linked[1].replace(/&amp;/g, "&").replace(/&quot;/g, "\"")}]]` }];
  const plain = take("text/plain").trim();
  const tag = /^#([^\s#[\]/][^\s#[\]]*)$/.exec(plain);
  if (tag) return [{ string: `[[${tag[1]}]]` }];
  if (/^[A-Za-z0-9_-]{9}$/.test(plain)) {
    let string = null;
    try { string = resolve(plain); } catch { string = null; }
    if (typeof string === "string" && string.trim()) return [{ string }];
  }
  return [];
}

const normSpace = (text) => String(text || "").replace(/\s+/g, " ").trim();

function selectionOf(raw, fallback, plain) {
  const own = String(raw || "").trim();
  if (own) {
    try {
      const parsed = JSON.parse(own);
      if (parsed && typeof parsed === "object" && typeof parsed.text === "string" && parsed.text.trim()) return parsed;
    } catch { /* not ours */ }
    return null;
  }
  if (!fallback || typeof fallback !== "object" || typeof fallback.text !== "string" || !fallback.text.trim()) return null;
  // A stale in-memory selection must not hijack an unrelated drop.
  if (String(plain || "").trim() && normSpace(plain) !== normSpace(fallback.text)) return null;
  return fallback;
}

function selectionUids(sourceUids) {
  const list = Array.isArray(sourceUids) ? sourceUids : sourceUids == null ? [] : [sourceUids];
  const out = [];
  for (const raw of list) {
    const uid = typeof raw === "string" ? raw.trim() : "";
    if (SELECTION_UID.test(uid) && !out.includes(uid)) out.push(uid);
    if (out.length >= SELECTION_MAX_UIDS) break;
  }
  return out;
}

function canWrapFullAlias(text) {
  return !/[\n[\]`]|\*\*|__|\^\^|~~|\{\{|\}\}|\(\(|\)\)/.test(text);
}

// A highlighted passage from a Roam block. Default: the text plus a native Roam alias back to the
// source, `text [*](((uid)))` (or [1] [2] … for several blocks). mode "alias" wraps the whole text
// when Roam's alias parser can take it, else falls back to the default.
export function formatSelectionCard(text, sourceUids, { mode = "text-alias" } = {}) {
  let clean = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return "";
  if (clean.length > TEXT_CARD_MAX) clean = `${clean.slice(0, TEXT_CARD_MAX - 1).trimEnd()}…`;
  const uids = selectionUids(sourceUids);
  if (!uids.length) return clean;
  if (mode === "alias" && uids.length === 1 && canWrapFullAlias(clean)) return `[${clean}](((${uids[0]})))`;
  if (uids.length === 1) return `${clean} [*](((${uids[0]})))`;
  return `${clean} ${uids.map((u, i) => `[${i + 1}](((${u})))`).join(" ")}`;
}

export function selectionDropEntry(payload, { altKey = false } = {}) {
  if (!payload || typeof payload !== "object") return null;
  const listed = Array.isArray(payload.sourceUids) ? payload.sourceUids : payload.sourceUids == null ? [] : [payload.sourceUids];
  const sourceUids = selectionUids([...listed, payload.sourceBlockUid]);
  const string = formatSelectionCard(payload.text, sourceUids, { mode: altKey ? "alias" : "text-alias" });
  if (!string) return null;
  return { string, fromSelection: true, sourceUids };
}

// U3/U5. A text payload ({ kind: "text", text, page, pdfUid, quote }) becomes one note card: the text on
// one line plus " (p. N)". A quote is a Roam blockquote. Links and tags in the text stay plain text.
export function textCardMarkdown({ text, page, quote = false } = {}) {
  let line = flattenLine(text);
  if (!line) return "";
  if (line.length > TEXT_CARD_MAX) line = `${line.slice(0, TEXT_CARD_MAX - 1).trimEnd()}…`;
  const n = Number(page);
  const suffix = Number.isInteger(n) && n > 0 ? ` (p. ${n})` : "";
  const body = escapeMarkdownText(linkSafeText(line) + suffix, { leading: !quote });
  return `- ${quote ? "> " : ""}${body}`;
}

function headingTitle(block) {
  return String(block?.text ?? "").replace(/\s+/g, " ").trim();
}

// kind "table" → one table block. kind "blocks" → one card, or one section per heading
// when the ids cross more than one heading. Figures stay inside the markdown.
export function planParseInsert(doc, payload) {
  const kind = payload?.kind;
  const ids = Array.isArray(payload?.ids) ? payload.ids : [];
  const blocks = selectBlocks(doc, ids);
  if (kind === "table") {
    const table = blocks.find((block) => block?.type === "table") || null;
    if (!table) return { action: "empty" };
    return { action: "table", table };
  }
  if (kind === "figure" || kind === "formula") {
    const hit = blocks.find((block) => block?.type === kind);
    if (!hit) return { action: "empty" };
    return { action: "card", markdown: toRoamMarkdown(doc, [hit.id], { footnoteFormat: payload?.footnoteFormat }).markdown };
  }
  if (kind !== "blocks" || !blocks.length) return { action: "empty" };
  const sections = [];
  let current = null;
  for (const block of blocks) {
    if (block.type === "heading") {
      current = { title: headingTitle(block), ids: [block.id] };
      sections.push(current);
    } else if (!current) {
      current = { title: "", ids: [block.id] };
      sections.push(current);
    } else current.ids.push(block.id);
  }
  if (sections.length > 1) {
    return {
      action: "sections",
      sections: sections.map((section) => ({
        title: section.title,
        markdown: toRoamMarkdown(doc, section.ids, { footnoteFormat: payload?.footnoteFormat }).markdown,
      })),
    };
  }
  return { action: "card", markdown: toRoamMarkdown(doc, ids, { footnoteFormat: payload?.footnoteFormat }).markdown };
}

function pinForDrop(doc, payload) {
  if (!payload?.withSource || !doc) return null;
  const first = selectBlocks(doc, payload.ids)[0];
  if (!first) return null;
  return pinSpecFromBlock(first, doc, payload.pdfBlockUid || payload.pdfUid);
}

function dataUrlToBlob(url) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(url || ""));
  if (!m || typeof Blob !== "function") return null;
  const type = m[1] || "image/png";
  let bytes;
  if (m[2]) {
    let bin = "";
    try { bin = globalThis.atob(m[3]); } catch { return null; }
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } else {
    try { bytes = new TextEncoder().encode(decodeURIComponent(m[3])); } catch { return null; }
  }
  return new Blob([bytes], { type });
}

// The card padding around a block image (measured live: a 280-wide card shows a 254-wide image).
const FIGURE_CARD_W = 280;
const FIGURE_CARD_PAD = 26;

// Size a figure card to its crop so the image is not cut off at the default card height.
export function figureCardSize(block) {
  const b = block?.bbox;
  if (!Array.isArray(b) || b.length < 4) return null;
  const bw = Number(b[2]) - Number(b[0]);
  const bh = Number(b[3]) - Number(b[1]);
  if (!(bw > 0) || !(bh > 0)) return null;
  const inner = FIGURE_CARD_W - FIGURE_CARD_PAD;
  return { w: FIGURE_CARD_W, h: Math.round(inner * (bh / bw) + FIGURE_CARD_PAD) };
}

function imageKey(sha256, blockId) {
  return `${sha256}/${blockId}`;
}

// A figure drag carries ids, not pixels. Upload the cached crop (or leave the caption if it is missing)
// before the markdown is planned, so the card is an image instead of "c5 (figure, p. 6)".
async function withDropImages(doc, payload, store, upload) {
  if (!doc || typeof upload !== "function") return doc;
  const ids = Array.isArray(payload?.ids) ? payload.ids : [];
  const blocks = selectBlocks(doc, ids).filter((block) => (block?.type === "figure" || block?.type === "formula") && !(block.image?.url || block.url));
  if (!blocks.length) return doc;
  const next = { ...doc, blocks: { ...doc.blocks } };
  for (const block of blocks) {
    try {
      const src = await store?.getImage?.(imageKey(doc.sha256, block.id));
      const blob = typeof src === "string" ? dataUrlToBlob(src) : null;
      if (!blob) continue;
      const name = `figure-p${block.page ?? 0}.png`;
      const file = typeof File === "function" ? new File([blob], name, { type: blob.type || "image/png" }) : blob;
      const url = await upload(file);
      if (typeof url === "string" && url) next.blocks[block.id] = { ...block, image: { ...(block.image || {}), url } };
    } catch { /* caption fallback in toRoamMarkdown */ }
  }
  return next;
}

// Missing cache writes nothing and toasts PARSE_MISSING_TOAST. The session methods
// own the write budget. Returns { ok, uids, ... } for the board to select.
export async function handleParseDrop({ payload, store, session, point, toast, upload } = {}) {
  // Poster P2: a drag that started on a reader selection clips the page region; Alt keeps the quote card.
  if (payload?.kind === "text" && payload.clip?.pin && !payload.quote && typeof session?.makeClipping === "function") {
    const res = await session.makeClipping({
      pin: payload.clip.pin,
      pageSize: payload.clip.pageSize,
      ...(payload.clip.hlUid ? { hlUid: payload.clip.hlUid } : {}),
      x: Number.isFinite(point?.x) ? point.x : 0,
      y: Number.isFinite(point?.y) ? point.y : 0,
    });
    return { ...(res || { ok: false, reason: "empty" }), uids: res?.uid ? [res.uid] : [] };
  }
  if (payload?.kind === "text") {
    const markdown = textCardMarkdown(payload);
    if (!markdown) return { ok: false, reason: "empty", uids: [] };
    const res = await session?.insertParsedCard?.({
      x: Number.isFinite(point?.x) ? point.x : 0,
      y: Number.isFinite(point?.y) ? point.y : 0,
      markdown,
    });
    return { ...(res || { ok: false, reason: "empty" }), uids: res?.uid ? [res.uid] : [] };
  }
  let doc = null;
  try {
    doc = await store?.getParse?.(payload?.sha256, payload?.engine, payload?.optsHash);
  } catch {
    doc = null;
  }
  if (!doc) {
    if (typeof toast === "function") toast(PARSE_MISSING_TOAST);
    return { ok: false, reason: "missing-cache", uids: [] };
  }
  const ready = await withDropImages(doc, payload, store, upload);
  const plan = planParseInsert(ready, { ...payload, footnoteFormat: session?.footnoteFormat?.() });
  const x = Number.isFinite(point?.x) ? point.x : 0;
  const y = Number.isFinite(point?.y) ? point.y : 0;
  const pin = pinForDrop(doc, payload);
  const cited = pin ? { pin } : {};
  if (plan.action === "table") {
    const res = await session?.insertParsedTable?.({ x, y, table: plan.table, mode: "auto", notes: pageNoteBlocks(doc, plan.table), caption: parsedTableCaption(plan.table, doc), ...cited });
    return { ...(res || { ok: false, reason: "empty" }), uids: res?.uid ? [res.uid] : [] };
  }
  if (plan.action === "sections") {
    const res = await session?.sendParsedToBoard?.({ x, y, sections: plan.sections, ...cited });
    return { ...(res || { ok: false, reason: "empty" }), uids: Array.isArray(res?.uids) ? res.uids : [] };
  }
  if (plan.action === "card") {
    const kind = payload?.kind;
    const figure = kind === "figure" || kind === "formula"
      ? selectBlocks(ready, payload?.ids).find((block) => block?.type === kind && (block.image?.url || block.url))
      : null;
    let sizedFigure = figure;
    if (figure) {
      const hasDim = (Array.isArray(figure.bbox) && figure.bbox.length >= 4)
        || (Number(figure.image?.w ?? figure.w) > 0 && Number(figure.image?.h ?? figure.h) > 0);
      if (!hasDim && Number(payload?.w) > 0 && Number(payload?.h) > 0) {
        sizedFigure = { ...figure, w: Number(payload.w), h: Number(payload.h) };
      }
    }
    const size = sizedFigure ? copiedPartPlan({ block: sizedFigure, doc: ready, withSource: Boolean(payload?.withSource) }).size : null;
    const res = await session?.insertParsedCard?.({ x, y, markdown: plan.markdown, ...(size || {}), ...cited });
    return { ...(res || { ok: false, reason: "empty" }), uids: res?.uid ? [res.uid] : [] };
  }
  return { ok: false, reason: "empty", uids: [] };
}

function eachDroppedFile(dataTransfer, visit) {
  const files = dataTransfer?.files;
  if (files && typeof files.length === "number" && files.length) {
    for (let i = 0; i < files.length; i += 1) visit(files[i]);
    return;
  }
  const items = dataTransfer?.items;
  if (!items || typeof items.length !== "number") return;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item?.kind !== "file" || typeof item.getAsFile !== "function") continue;
    let file = null;
    try { file = item.getAsFile(); } catch { file = null; }
    if (file) visit(file);
  }
}

function officeFilesFrom(dataTransfer) {
  const out = [];
  eachDroppedFile(dataTransfer, (file) => {
    const format = officeFormatFromName(file?.name || "");
    if (!format) return;
    out.push({ format, name: file.name, file });
  });
  return out;
}

async function readOfficeBytes(office, fetchImpl) {
  const format = office?.format;
  if (!format || format === "pdf") return null;
  if (office?.file && typeof office.file.arrayBuffer === "function") {
    const bytes = new Uint8Array(await office.file.arrayBuffer());
    return { bytes, format };
  }
  const url = typeof office?.url === "string" ? office.url : "";
  if (!officeFetchAllowed(url)) {
    const err = new Error("fetch");
    err.code = "fetch";
    throw err;
  }
  const fetchFn = fetchImpl || globalThis.fetch?.bind(globalThis);
  if (typeof fetchFn !== "function") {
    const err = new Error("fetch");
    err.code = "fetch";
    throw err;
  }
  let res;
  try {
    res = await fetchFn(url, { mode: "cors", credentials: "omit" });
  } catch (err) {
    if (err && typeof err === "object" && !err.code) err.code = "fetch";
    throw err;
  }
  if (!res?.ok) {
    const err = new Error("fetch");
    err.code = "fetch";
    throw err;
  }
  return { bytes: new Uint8Array(await res.arrayBuffer()), format };
}

async function applyOfficePlan({ plan, session, x, y }) {
  if (!plan || plan.action === "empty") return { ok: false, uids: [], count: 0 };
  if (plan.action === "grids") {
    const uids = [];
    let py = y;
    const tables = plan.tables || [];
    for (const row of tables) {
      const res = await session?.insertParsedTable?.({ x, y: py, table: row.table, mode: "grid" });
      if (res?.uid) uids.push(res.uid);
      const height = Number(res?.h);
      py += (Number.isFinite(height) && height > 0 ? height : 280) + 24;
    }
    return { ok: uids.length > 0, uids, count: tables.length, nextY: py };
  }
  if (plan.action === "card" && plan.markdown) {
    const res = await session?.insertParsedCard?.({ x, y, markdown: plan.markdown });
    return { ok: Boolean(res?.uid), uids: res?.uid ? [res.uid] : [], count: res?.uid ? 1 : 0, nextY: y + OFFICE_STEP };
  }
  const sections = plan.sections || [];
  if (!sections.length) return { ok: false, uids: [], count: 0 };
  const res = await session?.sendParsedToBoard?.({ x, y, sections });
  const uids = Array.isArray(res?.uids) ? res.uids : [];
  return { ok: uids.length > 0, uids, count: sections.length, nextY: y + sections.length * OFFICE_STEP };
}

// Drop or Convert to cards. PDF is not an office format. The offer is returned, not toasted here.
export async function handleOfficeDrop({ office, convert, fetch: fetchImpl, session, point, doc = null, offset = 0 } = {}) {
  const x = Number.isFinite(point?.x) ? point.x : 0;
  const y = Number.isFinite(point?.y) ? point.y : 0;
  try {
    let parsed = doc;
    let ms = 0;
    if (!parsed) {
      const loaded = await readOfficeBytes(office, fetchImpl);
      if (!loaded) return { ok: false, reason: "fetch", toast: "Could not fetch this file", uids: [] };
      if (typeof convert !== "function") return { ok: false, reason: "convert", toast: "Could not convert this file", uids: [] };
      const out = await convert(loaded.bytes, loaded.format);
      ms = Number(out?.ms) || 0;
      let sha = "";
      try { sha = await sha256Hex(loaded.bytes); } catch { sha = ""; }
      parsed = markdownToParse(out?.markdown || "", {
        format: loaded.format,
        title: office?.name || "",
        sha256: sha,
      });
    }
    const plan = planFromParse(parsed, {
      format: office?.format || parsed?.sourceFormat,
      offset,
      planSections: planParseInsert,
    });
    const applied = await applyOfficePlan({ plan, session, x, y });
    if (!applied.ok) return { ok: false, reason: "empty", toast: "Could not convert this file", uids: [], ms };
    const more = Boolean(plan.more);
    return {
      ok: true,
      uids: applied.uids,
      toast: plan.toast || "",
      offer: more ? (plan.offer || NEXT_OFFER) : "",
      more,
      ms,
      continue: more ? () => handleOfficeDrop({
        office,
        convert,
        fetch: fetchImpl,
        session,
        doc: parsed,
        offset: plan.nextOffset,
        point: { x, y: applied.nextY ?? y + OFFICE_STEP },
      }) : undefined,
    };
  } catch (err) {
    const code = err?.code;
    if (code === "encrypted") return { ok: false, reason: "encrypted", toast: "Encrypted files stay in Roam's reader", uids: [] };
    if (code === "fetch" || code === "cors") return { ok: false, reason: "fetch", toast: "Could not fetch this file", uids: [] };
    return { ok: false, reason: code || "convert", toast: "Could not convert this file", uids: [] };
  }
}
