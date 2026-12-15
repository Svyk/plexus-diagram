// Poster P3b: what a card shows on screen, for paper. The rows come from strings the host already reads (never from
// Roam's DOM); they are wrapped to the card's width and cut at its height. boardToSvg draws them through `bodies`.

import { summarizeCardFocus } from "./card-focus.js";
import { childIsOpen } from "./card-children.js";
import { clippingOfString } from "./clipping.js";
import { resolveBlockRefs } from "./mind-tree.js";
import { isQueryString } from "./query.js";
import { isRoamTableString, tableUidOf } from "./roam-table.js";
import { classifyString, plainText } from "./schema.js";
import { CONTENT_DEPTH, CONTENT_LIMIT, childKids, childString, visibleKids } from "../view/cards.js";

const PAGE_ROWS = 300;
const PAGE_FETCH = 2000;
const INDENT = 14; // at 14px text
const BULLET = "• ";

// ---- which rows a card shows ------------------------------------------------

function outline(list, depth, rows, limit) {
  for (const c of visibleKids(list)) {
    if (rows.count >= limit) { rows.more = true; return; }
    const string = childString(c);
    if (isRoamTableString(string)) continue;
    rows.count += 1;
    rows.list.push({ text: string, depth, bullet: true });
    if (childIsOpen(c) && depth < CONTENT_DEPTH) outline(childKids(c), depth + 1, rows, limit);
  }
}

const done = (rows) => (rows.list.length ? { rows: rows.list, more: rows.more === true } : null);
const start = (first) => ({ list: first ? [first] : [], count: 0, more: false });
const focused = (item, list) => (Array.isArray(item.focus) && item.focus.length ? summarizeCardFocus(list, item.focus).blocks : list);
const unprintable = (string) => isQueryString(string) || isRoamTableString(string);

// The rows of one item as { rows: [{ text, depth, bullet, bold? }], more } or null (it prints its title as before).
// read: { blockText(uid), pullTree(uid, depth, limit), pageOutline(title, limit) }.
export async function itemRows(item, { blockText = null, pullTree = null, pageOutline = null } = {}) {
  if (!item || item.mind || item.ink) return null;
  if (item.type === "text") {
    return item.min || !item.string?.trim() ? null : { rows: [{ text: item.string, depth: 0 }], more: false };
  }
  if (item.type !== "card" || item.collapsed) return null;
  if (item.kind === "note") {
    if (unprintable(item.string) || tableUidOf(item)) return null;
    const rows = start(item.string?.trim() ? { text: item.string, depth: 0 } : null);
    if (item.kids) outline(focused(item, item.content || []), 1, rows, CONTENT_LIMIT);
    return done(rows);
  }
  if (item.kind === "block") {
    const ref = item.target?.uid;
    const string = ref ? blockText?.(ref) : null;
    if (typeof string !== "string" || item.shapeRef !== undefined || unprintable(string) || clippingOfString(string)) return null;
    const kind = classifyString(string).kind;
    if (kind === "board" || kind === "image" || kind === "pdf") return null;
    const rows = start(string.trim() ? { text: string, depth: 0 } : null);
    if (item.kids) outline(focused(item, (await pullTree?.(ref, CONTENT_DEPTH, 200)) || []), 1, rows, CONTENT_LIMIT);
    return done(rows);
  }
  if (item.kind === "page") {
    if (item.open === false) return null;
    const title = item.target?.title || item.title;
    const page = await pageOutline?.(title, PAGE_FETCH);
    const rows = start(null);
    outline(focused(item, page?.blocks || []), 1, rows, PAGE_ROWS);
    if (!rows.list.length) return null;
    rows.list.unshift({ text: item.title || title, depth: 0, bold: true });
    return done(rows);
  }
  if (item.kind === "highlight" && item.highlight?.text && item.highlight.image !== true) {
    return { rows: [{ text: item.highlight.text, depth: 0 }], more: false };
  }
  return null;
}

// ---- marked-up text ---------------------------------------------------------

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
const ALIAS = /\[([^[\]]*)\]\(\(\([\w-]+\)\)\)/g;
const STYLE_OF = { "\u0001": "b", "\u0002": "i", "\u0003": "h" };

// One line of block text as runs [{ text, b, i, h }]: refs resolved, page refs as their text, ** __ ^^ kept.
function runsOfLine(line, blockText) {
  let text = line.replace(CONTROL, "").replace(ALIAS, "$1");
  text = resolveBlockRefs(text, blockText);
  text = text.replace(/\{\{\s*(?:\[\[)?(TODO|DONE)(?:\]\])?\s*\}\}/g, (all, mark) => (mark === "DONE" ? "☑" : "☐"));
  text = text
    .replace(/\*\*(.+?)\*\*/g, "\u0001$1\u0001")
    .replace(/__(.+?)__/g, "\u0002$1\u0002")
    .replace(/\^\^(.+?)\^\^/g, "\u0003$1\u0003");
  const flags = {};
  const runs = [];
  for (const part of plainText(text, 4000).split(/([\u0001\u0002\u0003])/)) {
    if (STYLE_OF[part]) flags[STYLE_OF[part]] = !flags[STYLE_OF[part]];
    else if (part) runs.push({ text: part, ...flags });
  }
  return runs;
}

// Deterministic width in px when no canvas is around: a class per character.
export function estimateWidth(text, size, bold = false) {
  let em = 0;
  for (const ch of text) {
    if ("iIl.,;:'|!".includes(ch) || ch === " ") em += 0.29;
    else if ("mwMW".includes(ch)) em += 0.86;
    else if (ch >= "A" && ch <= "Z") em += 0.66;
    else if (ch >= "⺀") em += 1;
    else em += 0.53;
  }
  return em * size * (bold ? 1.07 : 1);
}

// canvas measureText when the document has a canvas, else the estimate.
export function measurerFor(doc) {
  let ctx = null;
  try { ctx = doc?.createElement?.("canvas")?.getContext?.("2d") || null; } catch { ctx = null; }
  if (typeof ctx?.measureText !== "function") return estimateWidth;
  return (text, size, bold = false) => {
    ctx.font = `${bold ? "700 " : ""}${size}px system-ui, -apple-system, Segoe UI, sans-serif`;
    return ctx.measureText(text).width;
  };
}

// Greedy wrap of runs into lines of runs, no wider than `width`; a word longer than the line is split.
function wrap(runs, width, size, measure) {
  const lines = [];
  let line = [];
  let used = 0;
  const flush = () => {
    while (line.length && line[line.length - 1].text.trim() === "") line.pop();
    if (line.length) lines.push(line);
    line = [];
    used = 0;
  };
  for (const run of runs) {
    for (let word of run.text.split(/(\s+)/)) {
      if (!word) continue;
      const space = word.trim() === "";
      let w = measure(word, size, run.b);
      if (used + w > width) {
        if (space) { flush(); continue; }
        if (line.length) flush();
        while (w > width && word.length > 1) {
          let cut = word.length - 1;
          while (cut > 1 && measure(word.slice(0, cut), size, run.b) > width) cut -= 1;
          lines.push([{ ...run, text: word.slice(0, cut) }]);
          word = word.slice(cut);
          w = measure(word, size, run.b);
        }
      }
      if (space && !line.length) continue;
      line.push({ ...run, text: word });
      used += w;
    }
  }
  flush();
  return lines.map(joined);
}

// Neighbouring words of one style become one run (one tspan).
function joined(line) {
  const out = [];
  for (const run of line) {
    const last = out[out.length - 1];
    if (last && last.b === run.b && last.i === run.i && last.h === run.h) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

const escText = (s) => s.replace(CONTROL, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n1 = (n) => Math.round(n * 10) / 10;

// The lines of `body` that fit box { w, h }: [{ x, bullet, runs }], the last one ending "…" when something is left.
export function layoutRows(body, box, { size = 14, blockText = null, measure = estimateWidth } = {}) {
  const lineHeight = size * 1.35;
  const room = Math.max(1, Math.floor((box.h - size) / lineHeight) + 1);
  const out = [];
  let cut = body.more === true;
  for (const row of body.rows) {
    const indent = (row.depth || 0) ? (row.depth - 1) * INDENT * (size / 14) : 0;
    const lead = row.bullet ? measure(BULLET, size) : 0;
    const width = Math.max(size, box.w - indent - lead);
    let first = true;
    for (const paragraph of String(row.text ?? "").split("\n")) {
      let runs = runsOfLine(paragraph, blockText);
      if (row.bold) runs = runs.map((r) => ({ ...r, b: true }));
      for (const line of wrap(runs, width, size, measure)) {
        if (out.length >= room) { cut = true; break; }
        out.push({ x: indent, lead, bullet: row.bullet === true && first, runs: line, width });
        first = false;
      }
      if (out.length >= room && cut) break;
    }
    if (out.length >= room && cut) break;
  }
  if (cut && out.length) {
    const last = out[out.length - 1];
    const tail = { ...last.runs[last.runs.length - 1] };
    const before = last.runs.slice(0, -1).reduce((sum, r) => sum + measure(r.text, size, r.b), 0);
    let text = tail.text.trimEnd();
    while (text.length && before + measure(`${text}…`, size, tail.b) > last.width) text = text.slice(0, -1);
    last.runs = [...last.runs.slice(0, -1), { ...tail, text: `${text}…` }];
  }
  return out;
}

const spanOf = (run, attrs = "") => `<tspan${attrs}${run.b ? ' font-weight="700"' : ""}${run.i ? ' font-style="italic"' : ""}${run.h ? ' fill="#b45309" text-decoration="underline"' : ""}>${escText(run.text)}</tspan>`;

// One card's text as an SVG <text>. align: "start" | "middle" | "end"; valign: "top" | "middle".
export function bodySvg(body, box, { size = 14, color = "#1f2937", align = "start", valign = "top", clip = "", blockText = null, measure = estimateWidth } = {}) {
  const lines = layoutRows(body, box, { size, blockText, measure });
  if (!lines.length) return "";
  const lineHeight = size * 1.35;
  const top = valign === "middle" ? box.y + Math.max(0, box.h - (size + (lines.length - 1) * lineHeight)) / 2 : box.y;
  const anchorX = align === "middle" ? box.x + box.w / 2 : align === "end" ? box.x + box.w : box.x;
  const spans = [];
  lines.forEach((line, i) => {
    const y = ` y="${n1(top + size * 0.85 + i * lineHeight)}"`;
    const x = align === "start" ? anchorX + line.x + (line.bullet ? 0 : line.lead) : anchorX;
    const runs = line.bullet ? [{ text: BULLET }, ...line.runs] : line.runs;
    runs.forEach((run, k) => spans.push(spanOf(run, k ? "" : ` x="${n1(x)}"${y}`)));
  });
  return `<text font-size="${size}" fill="${color}"${align === "start" ? "" : ` text-anchor="${align}"`}${clip ? ` clip-path="${clip}"` : ""} xml:space="preserve">${spans.join("")}</text>`;
}

// boardToSvg's `bodies` for `items`: Map uid -> { render(box, style) }.
export async function cardBodies(items, { measure = estimateWidth, blockText = null, pullTree = null, pageOutline = null } = {}) {
  const out = new Map();
  for (const item of items) {
    let body = null;
    try { body = await itemRows(item, { blockText, pullTree, pageOutline }); } catch { body = null; }
    if (body) out.set(item.uid, { rows: body.rows, render: (box, style) => bodySvg(body, box, { ...style, blockText, measure }) });
  }
  return out;
}
