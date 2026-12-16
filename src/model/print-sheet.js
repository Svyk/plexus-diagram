// Poster P3: print for markup, the pure half. Which paper, where the content goes inside the corner marks, how a
// world rectangle lands on one sheet or a tiled set, and the record a later photo is matched to. No DOM, no Roam
// writes (sheetsOnBoard only reads through the host it is given).

import { MARK_LAYOUT, MAX_SHEET_ID as CODE_MAX, markRects, renderMarks } from "./lift/marks.js";
import { PAPER_SIZES } from "./lift/index.js";
import { dailyPageTitle } from "./schema.js";
import { SHEET_MACRO, SHEET_CONTAINER, isSheetString } from "./sheet-block.js";

export { SHEET_MACRO, SHEET_CONTAINER, isSheetString };

export const PAPERS = Object.freeze([
  { key: "letter", label: "Letter", tiles: true },
  { key: "a4", label: "A4", tiles: true },
  { key: "tabloid", label: "Tabloid", tiles: false },
  { key: "a3", label: "A3", tiles: false },
]);
export const MARGINS = Object.freeze([
  { key: "none", label: "None", mm: 0 },
  { key: "narrow", label: "Narrow (4 mm)", mm: 4 },
  { key: "normal", label: "Normal (8 mm)", mm: 8 },
]);
export const MAX_TILES = 4;
// One below the core's largest code (roam-plexus keeps the same range).
export const MAX_SHEET_ID = Math.min(0xfffffe, CODE_MAX - 1);
const ID_TRIES = 64;
// Quiet zone kept around the marks: with markRects' inset this makes the band 20.5 mm, as in roam-plexus.
const MARK_PAD = MARK_LAYOUT.inset / 4;

const paperOf = (key) => PAPERS.find((p) => p.key === key) || PAPERS[0];
export const marginMm = (key) => (MARGINS.find((m) => m.key === key) || MARGINS[1]).mm;
const round2 = (n) => Math.round(n * 100) / 100;
const clampTile = (n) => Math.min(MAX_TILES, Math.max(1, Math.round(Number(n)) || 1));

export function paperSize(key, orientation = "portrait") {
  const size = PAPER_SIZES[paperOf(key).key];
  return orientation === "landscape" ? { w: size.h, h: size.w } : { w: size.w, h: size.h };
}

// Tiles only on Letter and A4, 1..4 each way. n is across, m is down.
export function tilesOf(paper, tiles) {
  if (!paperOf(paper).tiles) return { n: 1, m: 1 };
  return { n: clampTile(tiles?.n), m: clampTile(tiles?.m) };
}

// What the marks take off each edge of a sheet, in mm.
export function markBand(sheet) {
  const rects = markRects(sheet, MARK_PAD);
  const finders = rects.slice(0, 4);
  const near = (list, pick, far) => Math.max(0, ...list.filter(far).map(pick));
  return {
    left: near(finders, (r) => r.x + r.w, (r) => r.x < sheet.w / 2),
    right: near(finders, (r) => sheet.w - r.x, (r) => r.x >= sheet.w / 2),
    top: near(rects, (r) => r.y + r.h, (r) => r.y < sheet.h / 2),
    bottom: near(rects, (r) => sheet.h - r.y, (r) => r.y >= sheet.h / 2),
  };
}

// The printable area: the paper less the mark band less the chosen margin.
export function contentBox(sheet, margin = 0) {
  const band = markBand(sheet);
  const m = Math.max(0, Number(margin) || 0);
  return {
    x: band.left + m,
    y: band.top + m,
    w: sheet.w - band.left - band.right - 2 * m,
    h: sheet.h - band.top - band.bottom - 2 * m,
  };
}

// Uniform scale that fits `src` into `box`, centred.
export function fitRect(src, box) {
  if (!(src?.w > 0) || !(src?.h > 0) || !(box?.w > 0) || !(box?.h > 0)) return null;
  const scale = Math.min(box.w / src.w, box.h / src.h);
  const w = src.w * scale;
  const h = src.h * scale;
  return { scale, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

// A world rectangle on one sheet or a tiled set. scale is mm per world unit. Each sheet has `view` (the world
// rectangle its content box shows) and `rect` (the world rectangle its WHOLE paper covers, the roam-plexus
// sceneRect convention), so sheet fraction (u, v) is world (rect.x + u * rect.w, rect.y + v * rect.h).
export function planSheets({ area, paper = "letter", orientation = "portrait", tiles = null, margin = "narrow" } = {}) {
  const size = paperSize(paper, orientation);
  const { n, m } = tilesOf(paper, tiles);
  const box = contentBox(size, marginMm(margin));
  const fit = fitRect(area, { x: 0, y: 0, w: box.w * n, h: box.h * m });
  if (!fit) return null;
  const sheets = [];
  for (let row = 0; row < m; row += 1) {
    for (let col = 0; col < n; col += 1) {
      const view = {
        x: area.x + (col * box.w - fit.x) / fit.scale,
        y: area.y + (row * box.h - fit.y) / fit.scale,
        w: box.w / fit.scale,
        h: box.h / fit.scale,
      };
      sheets.push({
        col,
        row,
        w: size.w,
        h: size.h,
        box,
        view,
        rect: { x: view.x - box.x / fit.scale, y: view.y - box.y / fit.scale, w: size.w / fit.scale, h: size.h / fit.scale },
      });
    }
  }
  return { scale: fit.scale, paper: paperOf(paper).key, orientation, n, m, margin, size, box, sheets };
}

// One PDF page inside a marked sheet, aspect kept. The sheet is turned to the page's own orientation.
export function planPdfSheet({ pageW, pageH, paper = "letter", margin = "none" } = {}) {
  const orientation = pageW > pageH ? "landscape" : "portrait";
  const size = paperSize(paper, orientation);
  const box = contentBox(size, marginMm(margin));
  const fit = fitRect({ w: pageW, h: pageH }, box);
  if (!fit) return null;
  return { paper: paperOf(paper).key, orientation, size, box, image: { x: fit.x, y: fit.y, w: fit.w, h: fit.h } };
}

// A free 20-bit id: not one of `taken` (a Set or a list). random() is [0, 1).
export function newSheetId(taken, random = Math.random) {
  const used = taken instanceof Set ? taken : new Set(taken || []);
  for (let i = 0; i < ID_TRIES; i += 1) {
    const id = 1 + Math.floor(Number(random()) * MAX_SHEET_ID);
    if (id >= 1 && id <= MAX_SHEET_ID && !used.has(id)) return id;
  }
  throw new Error("Could not find a free sheet code");
}

export function paperLabel({ paper, orientation, tile } = {}) {
  const turn = orientation === "landscape" ? " landscape" : "";
  const part = tile && tile.n * tile.m > 1 ? ` tile ${tile.col + 1},${tile.row + 1} of ${tile.n}×${tile.m}` : "";
  return `${paperOf(paper).label}${turn}${part}`;
}

const rectProps = (r) => ({ x: round2(r.x), y: round2(r.y), w: round2(r.w), h: round2(r.h) });

// One record block: { string, props }. kind "board" carries `rect` (world units); kind "pdf" carries `page` and
// `box` (mm: where the page image sits on the paper, which a lift needs to map the photo back). `print`: the options
// the render used, so a lift can draw the same original. MN-12: kind "text" carries `source`, `layout` and the line
// `map` (print-text.js textRecordFields).
export function sheetRecord({ id, kind, rect, page, box, paper, w, h, made, label, print, source, layout, map }) {
  const sheet = { id, kind, paper, w: round2(w), h: round2(h), made: Number(made) };
  if (print) sheet.print = print;
  if (kind === "pdf") {
    sheet.page = { pdfUrl: page.pdfUrl, pageIndex: page.pageIndex, rect: page.rect || [0, 0, 1, 1] };
    if (box) sheet.box = rectProps(box);
  } else if (kind === "text") {
    sheet.source = source;
    sheet.layout = layout;
    sheet.map = map;
  } else sheet.rect = rectProps(rect);
  const date = dailyPageTitle(new Date(Number(made)));
  return { string: `${SHEET_MACRO} [[${date}]] ${label || paperOf(paper).label}`, props: { plexus: { sheet } } };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const flat = (value, depth = 0) => {
  if (Array.isArray(value)) return value.map((v) => flat(v, depth + 1));
  if (!isObject(value) || depth > 8) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = flat(v, depth + 1);
  return out;
};
const rectOk = (r) => isObject(r) && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v)) && r.w > 0 && r.h > 0;

// A record block { uid, string, props } as { uid, ...sheet } or null. Reads roam-plexus records too: kind
// "excalidraw" with `sceneRect`, which comes back as `rect` as well and is marked `foreign` (a Roam Plexus drawing:
// a lift never puts it on a board). `lifted` (P4) comes back when the record has it. A text sheet (MN-12) needs its
// `source` and line `map`; it has neither rect nor page.
export function parseSheetRecord(block) {
  if (!block || !isSheetString(block.string)) return null;
  let props = block.props;
  if (typeof props === "string") {
    try { props = JSON.parse(props); } catch { return null; }
  }
  const sheet = isObject(props) ? flat(props)?.plexus?.sheet : null;
  if (!isObject(sheet) || !Number.isInteger(sheet.id) || sheet.id < 1 || sheet.id > CODE_MAX) return null;
  if (!(sheet.w > 0) || !(sheet.h > 0)) return null;
  const rect = rectOk(sheet.rect) ? sheet.rect : rectOk(sheet.sceneRect) ? sheet.sceneRect : null;
  const page = isObject(sheet.page) && typeof sheet.page.pdfUrl === "string" && Number.isInteger(sheet.page.pageIndex) ? sheet.page : null;
  const text = sheet.kind === "text" && isObject(sheet.source) && isObject(sheet.map) && Array.isArray(sheet.map.l);
  if (!rect && !page && !text) return null;
  return { uid: block.uid || "", ...sheet, ...(rect ? { rect } : {}), foreign: sheet.kind === "excalidraw" };
}

// Every print record under a board (or a PDF block): the children of its "Print sheets" blocks. Reads only.
export function sheetsOnBoard(host, blockUid) {
  if (!blockUid || typeof host?.outlineKids !== "function") return [];
  const kids = host.outlineKids([blockUid]).get(blockUid) || [];
  const boxes = kids.filter((k) => k.string.trim() === SHEET_CONTAINER).map((k) => k.uid);
  if (!boxes.length) return [];
  const out = [];
  for (const list of host.outlineKids(boxes).values()) {
    for (const kid of list) {
      if (!isSheetString(kid.string)) continue;
      const record = parseSheetRecord({ uid: kid.uid, string: kid.string, props: host.pullProps?.(kid.uid) });
      if (record) out.push(record);
    }
  }
  return out;
}

// ---- the printed page ----------------------------------------------------

const n2 = (n) => String(Math.round(n * 1000) / 1000);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A board picture's <svg> turned into one group every sheet can <use>: the outer tag goes, ids get a prefix so they
// cannot meet ids already on the page.
export function contentGroup(svg, id = "pxd-poster-content") {
  const inner = String(svg ?? "")
    .replace(/^\s*<svg\b[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/\bid="/g, `id="${id}-`)
    .replace(/url\(#/g, `url(#${id}-`);
  return `<g id="${id}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${inner}</g>`;
}

export const defsSvg = (group) => `<svg xmlns="http://www.w3.org/2000/svg" class="pxd-sheet-defs" width="0" height="0" style="position:absolute"><defs>${group}</defs></svg>`;

const openSheet = (size, id) => `<svg xmlns="http://www.w3.org/2000/svg" class="pxd-print-sheet" data-sheet="${id}" width="${n2(size.w)}mm" height="${n2(size.h)}mm" viewBox="0 0 ${n2(size.w)} ${n2(size.h)}"><rect width="${n2(size.w)}" height="${n2(size.h)}" fill="#fff"/>`;

// One sheet of a board poster: the slice `sheet.view` of the shared content inside the content box, the marks on top.
export function boardSheetSvg(sheet, { id, content = "pxd-poster-content" }) {
  const { box, view } = sheet;
  return `${openSheet(sheet, id)}<svg x="${n2(box.x)}" y="${n2(box.y)}" width="${n2(box.w)}" height="${n2(box.h)}" viewBox="${n2(view.x)} ${n2(view.y)} ${n2(view.w)} ${n2(view.h)}" preserveAspectRatio="xMidYMid meet" overflow="hidden"><use href="#${content}"/></svg>${renderMarks({ w: sheet.w, h: sheet.h, id })}</svg>`;
}

// One PDF page on its sheet.
export function pdfSheetSvg(plan, { id, href }) {
  const { image, size } = plan;
  return `${openSheet(size, id)}<image href="${esc(href)}" x="${n2(image.x)}" y="${n2(image.y)}" width="${n2(image.w)}" height="${n2(image.h)}" preserveAspectRatio="none"/>${renderMarks({ w: size.w, h: size.h, id })}</svg>`;
}

// The document the system print dialog gets: one sheet per page, the page size set to the paper, no browser margins.
// pages: [{ svg, w, h }] in mm. head: extra markup before the pages (the shared content).
export function printHtml(pages, { head = "", title = "Print" } = {}) {
  const names = new Map();
  const rules = [];
  const body = pages.map((page) => {
    const size = `${n2(page.w)}mm ${n2(page.h)}mm`;
    if (!names.has(size)) {
      const name = `s${names.size}`;
      names.set(size, name);
      rules.push(`@page ${name}{size:${size};margin:0}`);
    }
    return `<div class="sheet" style="page:${names.get(size)};width:${n2(page.w)}mm;height:${n2(page.h)}mm">${page.svg}</div>`;
  }).join("");
  const first = pages[0] ? `@page{size:${n2(pages[0].w)}mm ${n2(pages[0].h)}mm;margin:0}` : "";
  const css = `${first}${rules.join("")}html,body{margin:0;padding:0;background:#fff}.sheet{overflow:hidden;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}.sheet svg.pxd-print-sheet{display:block}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${head}${body}</body></html>`;
}

const colorOf = { yellow: "#e0a800", green: "#29a35a", blue: "#2f6fde", pink: "#db2777", purple: "#8a4fd6", orange: "#ea580c", red: "#d9363e" };

// A clipping's page image with its highlights, pen strokes and note dots, as SVG for the box `b` it prints in.
// `shot` is what clippings.renderImage returns. Pen paths are in page space 0..1000.
export function clipFaceSvg(shot, b, { inkWidth = 2.2 } = {}) {
  const parts = [`<image href="${esc(shot.href)}" x="${n2(b.x)}" y="${n2(b.y)}" width="${n2(b.w)}" height="${n2(b.h)}" preserveAspectRatio="none"/>`];
  for (const mark of shot.marks || []) {
    const rect = `x="${n2(b.x + mark.x * b.w)}" y="${n2(b.y + mark.y * b.h)}" width="${n2(mark.w * b.w)}" height="${n2(mark.h * b.h)}"`;
    const color = colorOf[mark.color] || colorOf.yellow;
    parts.push(mark.area ? `<rect ${rect} fill="none" stroke="${color}" stroke-width="2"/>` : `<rect ${rect} fill="${color}" fill-opacity="0.35"/>`);
  }
  if (shot.strokes?.length) {
    const [x, y, w, h] = shot.frac.map((v) => v * 1000);
    const sx = b.w / w;
    const sy = b.h / h;
    const width = inkWidth / Math.sqrt(sx * sy);
    const paths = shot.strokes.map((s) => `<path d="${esc(s.d)}" stroke="${colorOf[s.color] || colorOf.red}"/>`).join("");
    parts.push(`<svg x="${n2(b.x)}" y="${n2(b.y)}" width="${n2(b.w)}" height="${n2(b.h)}" viewBox="${n2(x)} ${n2(y)} ${n2(w)} ${n2(h)}" preserveAspectRatio="none" overflow="hidden"><g fill="none" stroke-width="${n2(width)}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`);
  }
  for (const note of shot.notes || []) {
    parts.push(`<circle cx="${n2(b.x + note.x * b.w)}" cy="${n2(b.y + note.y * b.h)}" r="4" fill="${colorOf[note.color] || colorOf.yellow}" stroke="#fff" stroke-width="1.5"/>`);
  }
  return parts.join("");
}

// ---- the original a lift compares the photo with (Poster P4) ------------------

// The world rectangle a board record's content box showed: its paper (`rect`) less the marks and the margin the
// print used ("narrow" for records from before the margin was kept).
export function recordView(record) {
  const rect = record?.rect;
  if (!rectOk(rect) || !(record.w > 0) || !(record.h > 0)) return null;
  const box = contentBox({ w: record.w, h: record.h }, marginMm(record.print?.margin || "narrow"));
  const k = rect.w / record.w;
  return { x: rect.x + box.x * k, y: rect.y + box.y * k, w: box.w * k, h: box.h * k, box };
}

// A board sheet as printed, without its marks: white paper, the content group cut to the content box. In mm.
export function boardOriginalSvg(record, content) {
  const view = recordView(record);
  if (!view) return "";
  const { box } = view;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(record.w)}mm" height="${n2(record.h)}mm" viewBox="0 0 ${n2(record.w)} ${n2(record.h)}"><rect width="${n2(record.w)}" height="${n2(record.h)}" fill="#fff"/><svg x="${n2(box.x)}" y="${n2(box.y)}" width="${n2(box.w)}" height="${n2(box.h)}" viewBox="${n2(view.x)} ${n2(view.y)} ${n2(view.w)} ${n2(view.h)}" preserveAspectRatio="xMidYMid meet" overflow="hidden">${content}</svg></svg>`;
}

// A PDF sheet as printed, without its marks: the page picture in the record's box, and the pen strokes of earlier lifts
// of this sheet (`strokes`: page-space 0..1000 path data, as clippings.renderImage gives them) over it.
export function pdfOriginalSvg(record, href, strokes = [], { inkMm = 0.6 } = {}) {
  const box = record?.box;
  if (!rectOk(box) || !href) return "";
  const k = box.w / 1000;
  const paths = strokes.map((s) => `<path d="${esc(s.d)}" stroke="${colorOf[s.color] || colorOf.red}"/>`).join("");
  const ink = paths ? `<g transform="translate(${n2(box.x)} ${n2(box.y)}) scale(${n2(k)} ${n2(box.h / 1000)})" fill="none" stroke-width="${n2(inkMm / k)}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(record.w)}mm" height="${n2(record.h)}mm" viewBox="0 0 ${n2(record.w)} ${n2(record.h)}"><rect width="${n2(record.w)}" height="${n2(record.h)}" fill="#fff"/><image href="${esc(href)}" x="${n2(box.x)}" y="${n2(box.y)}" width="${n2(box.w)}" height="${n2(box.h)}" preserveAspectRatio="none"/>${ink}</svg>`;
}
