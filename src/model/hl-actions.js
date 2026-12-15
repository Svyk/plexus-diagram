// Poster P7: programmable highlights, the actions (lazy piece hlact). Pure: page text in, plans out. An action scaffolds
// reading and never stands in for it: no action writes a summary of a paper onto the board, and every AI card gets an
// empty "My take" child for the reader's own words.
//
// Find the cited paper: a citation marker in the highlight ([12], (Smith 2020), a superscript digit) or a reference
// string, resolved against the PDF's reference list (the text of its last pages), then looked up in the library.
// Skeptical reading and Ask with context: the highlight and its paragraph (never the whole PDF) go to Ask AI with a
// fixed prompt.

import { parseAnswer } from "./ai-context.js";
import { boundsOfRects, paragraphRect } from "./clipping.js";
import { flattenLine, linkSafeText } from "./parse-to-roam-md.js";
import { HL_ACTION_LABELS } from "./hl-rules.js";

export const HL_MAX_RUNS = 3;
export const PARAGRAPH_MAX = 1500;
export const QUESTION_MAX = 600;
export const REF_PAGES = 6;
export const CARD_LINES_MAX = 30;
export const MY_TAKE = "My take";
export const NOT_FOUND = "Not found: search the library";
export const AI_CARD = Object.freeze({ w: 340, h: 300 });
export const FIND_CARD = Object.freeze({ w: 300, h: 140 });
export const PDF_CARD = Object.freeze({ w: 240, h: 320 });

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s, n) => {
  const t = squash(s);
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const SUPERSCRIPT = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---- page text ----

// pageText (clippings.pageText): { width, height, transform, items: pdf.js text items } -> spans in page fractions
// (top-left origin): [{ x, y, w, h, str }].
export function textSpans(page) {
  const W = Number(page?.width) || 0;
  const H = Number(page?.height) || 0;
  if (!(W > 0) || !(H > 0)) return [];
  const t = Array.isArray(page.transform) && page.transform.length === 6 ? page.transform : [1, 0, 0, -1, 0, H];
  const out = [];
  for (const item of Array.isArray(page.items) ? page.items : []) {
    const str = typeof item?.str === "string" ? item.str : "";
    if (!str.trim() || !Array.isArray(item.transform)) continue;
    const [a, b, , d, e, f] = item.transform;
    const h = Math.abs(Number(item.height) || Math.hypot(Number(b) || 0, Number(d) || 0) || Math.abs(Number(a) || 0));
    const w = Math.abs(Number(item.width) || 0);
    if (!(h > 0)) continue;
    const x = t[0] * e + t[2] * f + t[4];
    const base = t[1] * e + t[3] * f + t[5];
    const top = base - h;
    out.push({ x: x / W, y: top / H, w: Math.max(w, h * 0.3) / W, h: h / H, str });
  }
  return out;
}

const mid = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const inside = (p, box) => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

// Spans grouped into lines in reading order. A page with two columns reads the left column, then the right one.
export function pageLines(spans) {
  const list = (spans || []).filter((s) => s?.w > 0 && s?.h > 0).slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const s of list) {
    const m = s.y + s.h / 2;
    const hit = lines.find((l) => Math.abs(l.y + l.h / 2 - m) < Math.min(l.h, s.h) * 0.6 && s.x - (l.x + l.w) < Math.max(l.h, s.h) * 2.5 && l.x - (s.x + s.w) < Math.max(l.h, s.h) * 2.5);
    if (!hit) { lines.push({ x: s.x, y: s.y, w: s.w, h: s.h, parts: [s] }); continue; }
    hit.parts.push(s);
    const b = boundsOfRects([hit, s]);
    Object.assign(hit, b);
  }
  for (const l of lines) l.text = squash(l.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join(" "));
  const narrow = lines.filter((l) => l.w < 0.5);
  const twoCols = lines.length >= 6 && narrow.length >= lines.length * 0.7 && narrow.some((l) => l.x >= 0.45) && narrow.some((l) => l.x + l.w <= 0.55);
  const col = (l) => (twoCols && l.w < 0.5 && l.x >= 0.45 ? 1 : 0);
  return lines.sort((a, b) => col(a) - col(b) || a.y - b.y || a.x - b.x).map(({ parts, ...l }) => l);
}

// The paragraph around a highlight: the lines paragraphRect grows from the highlight's rects (page fractions), as text,
// at most PARAGRAPH_MAX characters. Only this paragraph is sent to Ask AI, never the whole PDF.
export function paragraphText(spans, rects, max = PARAGRAPH_MAX) {
  const picked = (rects || []).filter((r) => r?.w > 0 && r?.h > 0);
  if (!picked.length || !spans?.length) return "";
  const frac = paragraphRect(spans, picked);
  if (!frac) return "";
  const box = { x: frac[0], y: frac[1], w: frac[2], h: frac[3] };
  const lines = pageLines(spans.filter((s) => inside(mid(s), box)));
  return clip(lines.map((l) => l.text).join(" ").replace(/-\s+(?=[a-z])/g, ""), max);
}

// ---- citation markers ----

const NAME = "[A-Z\\u00C0-\\u017F][\\p{L}'’\\-]+";
const AUTHOR_YEAR = new RegExp(`(${NAME})(?:\\s+(?:et\\s+al\\.?|(?:and|&)\\s+${NAME}))?,?\\s+\\(?((?:19|20)\\d{2})([a-z]?)\\)?`, "gu");
const BRACKET = /\[(\d{1,3}(?:\s*[,–\-]\s*\d{1,3})*)\]/g;
const STOP_NAMES = new Set(["Table", "Figure", "Fig", "Section", "Eq", "Equation", "In", "The", "See", "Since", "From", "Until", "Before", "After", "During", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]);

function expandNumbers(body) {
  const out = [];
  for (const part of body.split(/\s*,\s*/)) {
    const range = /^(\d+)\s*[–\-]\s*(\d+)$/.exec(part);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b >= a && b - a < 10) for (let n = a; n <= b; n += 1) out.push(n);
    } else if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return out;
}

// Looks like one entry of a reference list: a year and either a DOI or several names before it.
export function looksLikeReference(text) {
  const t = squash(text);
  if (t.length < 30 || !/\b(19|20)\d{2}[a-z]?\b/.test(t)) return false;
  if (/\b10\.\d{4,9}\//.test(t)) return true;
  return /^(?:\[?\d{1,3}[\].]\s+)?[A-Z][\p{L}'’\-]+,?\s+(?:[A-Z]\.|[A-Z][\p{L}]+)/u.test(t) && (t.match(/[A-Z]\./g) || []).length >= 2;
}

// The citation markers in a highlight, most specific first: [{ kind: "num", n } | { kind: "author", author, year,
// suffix } | { kind: "ref", text }]. A superscript digit (Unicode, or digits glued after a word) counts as "num" with
// sup: true. A highlight that is itself a reference entry is one "ref".
export function citationMarkers(text) {
  const raw = String(text ?? "");
  const t = squash(raw.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => `⁽${[...m].map((c) => SUPERSCRIPT[c]).join("")}⁾`));
  const out = [];
  const seen = new Set();
  const add = (m) => {
    const key = JSON.stringify(m);
    if (!seen.has(key)) { seen.add(key); out.push(m); }
  };
  if (looksLikeReference(t)) return [{ kind: "ref", text: t }];
  for (const m of t.matchAll(BRACKET)) for (const n of expandNumbers(m[1])) add({ kind: "num", n });
  for (const m of t.matchAll(AUTHOR_YEAR)) {
    if (STOP_NAMES.has(m[1])) continue;
    add({ kind: "author", author: m[1], year: m[2], suffix: m[3] || "" });
  }
  for (const m of t.matchAll(/⁽(\d{1,3})⁾/g)) add({ kind: "num", n: Number(m[1]), sup: true });
  if (!out.length) {
    for (const m of t.matchAll(/[a-z)\].,;](\d{1,3}(?:[,–\-]\d{1,3})*)(?=[\s.,;:]|$)/g)) for (const n of expandNumbers(m[1])) add({ kind: "num", n, sup: true });
  }
  return out;
}

// ---- the reference list ----

const HEADING = /^(?:\d+\.?\s*)?(references|bibliography|literature cited|works cited|reference list|references and notes)\s*:?$/i;
const NUMBERED = /^\s*(?:\[(\d{1,3})\]|(\d{1,3})\.)\s+(?=\S)/;
const AUTHOR_START = /^[A-ZÀ-ſ][\p{L}'’\-]+(?:\s+[A-ZÀ-ſ][\p{L}'’\-]+)?,\s*(?:[A-Z]\.|[A-Z][\p{L}]+)/u;

// One entry's fields: { n, text, author (first author's surname), year, suffix, doi, url, title }.
export function referenceFields(text, n = null) {
  const t = squash(text).replace(/^\s*(?:\[\d{1,3}\]|\d{1,3}\.)\s+/, "");
  const doi = (/\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(t) || [])[1]?.replace(/[.,;)\]]+$/, "") || "";
  const url = (/https?:\/\/[^\s"<>]+/.exec(t) || [])[0]?.replace(/[.,;)\]]+$/, "") || "";
  const ym = /\((?:(19|20)\d{2})([a-z]?)\)/.exec(t) || /\b((?:19|20)\d{2})([a-z]?)\b/.exec(t);
  const year = ym ? (ym[0].match(/(19|20)\d{2}/) || [""])[0] : "";
  const suffix = ym ? (/\d{4}([a-z])/.exec(ym[0]) || [])[1] || "" : "";
  let author = "";
  let rest = t;
  const surnameFirst = /^([A-Z\u00C0-\u017F][\p{L}'’\-]+(?:\s+[a-z]{1,3}\s+[A-Z][\p{L}'’\-]+)?),\s*(?:[A-Z]\.|[A-Z][\p{L}]+)/u.exec(t);
  const initialsFirst = /^((?:[A-Z]\.\s*-?\s*)+)([A-Z\u00C0-\u017F][\p{L}'’\-]+)/u.exec(t);
  if (surnameFirst) author = surnameFirst[1];
  else if (initialsFirst) {
    author = initialsFirst[2];
    const list = /^(?:(?:[A-Z]\.\s*-?\s*)+[A-Z\u00C0-\u017F][\p{L}'’\-]+(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*|\s*\.\s*|\s*et al\.?\s*,?\s*))+/u.exec(t);
    if (list) rest = t.slice(list[0].length);
  } else {
    const first = t.split(/,| and | & /)[0] || "";
    const ws = first.trim().split(/\s+/).filter((w) => /^[A-Z\u00C0-\u017F][\p{L}'’\-]+$/u.test(w));
    author = ws[ws.length - 1] || "";
  }
  let title = (/[“"]([^”"]{8,300})[”"]/.exec(t) || [])[1] || "";
  if (!title && ym && ym[0].startsWith("(") && ym.index < t.length * 0.5) {
    const after = t.slice(ym.index + ym[0].length).replace(/^[\s).,:]+/, "");
    title = (after.split(/\.\s/)[0] || "").trim();
  }
  if (!title && rest !== t) title = (rest.split(/\.\s|,\s(?=[A-Z][\p{L}]*\.?\s)/u)[0] || "").trim();
  if (!title) {
    const parts = t.split(/\.\s+/).map((p) => p.trim()).filter((p) => p.split(/\s+/).length >= 4 && !/^(?:[A-Z]\.\s*)+/.test(p) && (p.match(/,/g) || []).length < 4);
    title = parts[0] || "";
  }
  title = clip(title.replace(/\.$/, ""), 240);
  return { n: Number.isInteger(n) ? n : null, text: clip(t, 600), author, year, suffix, doi, url, title };
}

// The reference list in a document's last lines: the text after the last References (or Bibliography) heading, split
// into entries. Numbered lists ([1] or 1.) split on their numbers; author-year lists split where a line starts with
// "Surname, X". Returns [entry] (referenceFields), at most 400.
export function parseReferences(lines) {
  const list = (Array.isArray(lines) ? lines : String(lines ?? "").split("\n")).map((l) => squash(typeof l === "string" ? l : l?.text)).filter(Boolean);
  let start = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) if (HEADING.test(list[i])) { start = i + 1; break; }
  const body = start >= 0 ? list.slice(start) : list;
  if (!body.length) return [];
  const numbered = body.filter((l) => NUMBERED.test(l)).length >= Math.min(3, Math.ceil(body.length / 6));
  const entries = [];
  let cur = null;
  for (const line of body) {
    const m = numbered ? NUMBERED.exec(line) : null;
    const startsEntry = numbered ? Boolean(m) : AUTHOR_START.test(line) && (!cur || /[.)]$/.test(cur.text) || cur.text.length > 60);
    if (startsEntry) {
      if (cur) entries.push(cur);
      cur = { n: m ? Number(m[1] || m[2]) : null, text: line };
    } else if (cur) {
      cur.text = /-$/.test(cur.text) && /^[a-z]/.test(line) ? `${cur.text.slice(0, -1)}${line}` : `${cur.text} ${line}`;
    }
    if (entries.length >= 400) break;
  }
  if (cur) entries.push(cur);
  return entries.map((e) => referenceFields(e.text, e.n)).filter((e) => e.text.length >= 15);
}

// The entries a highlight's markers point at (at most 3, in marker order). A "ref" marker parses the highlight itself.
export function resolveCitations(markers, refs) {
  const out = [];
  const list = Array.isArray(refs) ? refs : [];
  const push = (r) => { if (r && !out.includes(r) && out.length < 3) out.push(r); };
  for (const m of markers || []) {
    if (m.kind === "ref") push({ ...referenceFields(m.text), self: true });
    else if (m.kind === "num") push(list.find((r) => r.n === m.n) || null);
    else if (m.kind === "author") {
      const hits = list.filter((r) => fold(r.author) === fold(m.author) && r.year === m.year);
      push((m.suffix && hits.find((r) => r.suffix === m.suffix)) || hits[0] || null);
    }
  }
  return out;
}

// What to show when a marker does not resolve: the marker as written.
export function markerText(m) {
  if (!m) return "";
  if (m.kind === "num") return m.sup ? `superscript ${m.n}` : `[${m.n}]`;
  if (m.kind === "author") return `${m.author} ${m.year}${m.suffix || ""}`;
  return clip(m.text, 300);
}

// ---- the library ----

const STOP = new Set(["the", "a", "an", "of", "and", "in", "on", "for", "to", "with", "by", "from", "at", "is", "are", "as", "its", "their", "via"]);
const words = (s) => (fold(s).match(/[a-z0-9]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w));

// How well a library title (a page title, or a PDF's page title and file name) matches a reference: 0 means no match.
// A DOI in the title wins outright; otherwise the first author and the year, plus the share of title words found.
export function libraryScore(ref, title) {
  const t = fold(title);
  if (!t || !ref) return 0;
  if (ref.doi && t.includes(fold(ref.doi))) return 10;
  const author = fold(ref.author);
  let score = 0;
  if (author && author.length > 2 && new RegExp(`\\b${author.replace(/[^a-z0-9]/g, "")}`).test(t.replace(/[^a-z0-9 ]/g, ""))) score += 2;
  if (ref.year && t.includes(ref.year)) score += 1.5;
  const want = words(ref.title);
  if (want.length >= 3) {
    const have = new Set(words(title));
    const share = want.filter((w) => have.has(w)).length / want.length;
    score += share * 4;
  }
  return score;
}
export const LIBRARY_MIN_SCORE = 3.4;

// The best library row for a reference ({ kind: "pdf" | "page", uid, title }), or null.
export function bestLibraryHit(ref, rows, { skip = "" } = {}) {
  let best = null;
  let bestScore = LIBRARY_MIN_SCORE;
  for (const row of rows || []) {
    if (!row?.uid || row.uid === skip) continue;
    const s = libraryScore(ref, row.title);
    if (s > bestScore) { best = row; bestScore = s; }
  }
  return best;
}

// The words to search page titles with: the first author's surname, then the first title words.
export function libraryNeedles(ref) {
  const out = [];
  if (ref?.author && fold(ref.author).length >= 4) out.push(ref.author);
  const w = (ref?.title || "").split(/\s+/).filter((x) => x.length > 3).slice(0, 3).join(" ");
  if (w.length >= 8) out.push(w);
  return out;
}

const safeLabel = (s) => clip(String(s ?? "").replace(/[[\]()]/g, " "), 160);
export const doiUrl = (doi) => `https://doi.org/${encodeURI(doi)}`;
export const searchUrl = (q) => `https://scholar.google.com/scholar?q=${encodeURIComponent(clip(q, 200))}`;

// The cards Find the cited paper makes: one per resolved reference. The library item as a card (a ref to the PDF block,
// or the page); else a web card of the DOI or URL landing page (the existing web card: a [Title](url) block, read only
// when the user asks); else the reference and "Not found: search the library", with a title search link. No summary.
// found: [{ ref, hit }] ; unresolved: [marker] (markers that matched no entry).
export function findCards(found, unresolved = []) {
  const cards = [];
  for (const { ref, hit } of found || []) {
    if (hit?.kind === "pdf") cards.push({ string: `((${hit.uid}))`, w: PDF_CARD.w, h: PDF_CARD.h, look: false, children: [] });
    else if (hit?.kind === "page") cards.push({ string: `[[${hit.title}]]`, w: FIND_CARD.w, h: FIND_CARD.h, look: false, children: [] });
    else if (ref.doi || ref.url) cards.push({ string: `[${safeLabel(ref.title || ref.doi || ref.url)}](${ref.doi ? doiUrl(ref.doi) : ref.url})`, w: FIND_CARD.w, h: FIND_CARD.h, look: false, children: [] });
    else {
      const kids = [{ string: NOT_FOUND }];
      const q = ref.title || ref.text;
      if (q) kids.push({ string: `[Search for this title](${searchUrl(q)})` });
      cards.push({ string: linkSafeText(flattenLine(clip(ref.text, 300))), w: FIND_CARD.w, h: FIND_CARD.h + 40, children: kids });
    }
  }
  for (const m of unresolved || []) {
    if (cards.length >= 3) break;
    cards.push({ string: linkSafeText(flattenLine(markerText(m))), w: FIND_CARD.w, h: FIND_CARD.h, children: [{ string: NOT_FOUND }] });
  }
  return cards.slice(0, 3);
}

// ---- Ask AI ----

export const SKEPTICAL_PROMPT = [
  "You help a careful reader think about one claim from a paper they are reading.",
  "You get the highlighted claim and the paragraph around it, nothing else. Work only on this claim.",
  "Do not summarize the paper and do not give a verdict on the paper or the claim.",
  "Answer in plain Markdown under exactly these four headings, each with two to four short bullet points:",
  "## What holds up",
  "## What needs qualifying",
  "## What evidence would change it",
  "## Questions for you",
  "The last section asks the reader questions that make them look at the claim and the paper again.",
  "Name a source only when you are sure it exists and the reader can check it (authors, year and title, or a DOI); otherwise name none.",
  "Never use Roam syntax such as [[links]] or ((refs)).",
].join("\n");

export const ASK_PROMPT = [
  "You help a reader with a question they asked while reading a paper.",
  "You get the question and the passage it is about, nothing else.",
  "Answer the question from the passage and from what is well established; say plainly when the passage does not settle it.",
  "Keep it short: at most about 150 words. Do not summarize the paper.",
  "End with one question back to the reader that helps them think about the passage further.",
  "Write plain Markdown. Never use Roam syntax such as [[links]] or ((refs)).",
].join("\n");

// What one AI action sends: { systemPrompt, context, prompt }. Only the highlight's text, its paragraph and the
// document's title; question is the lifted (or typed) note under the highlight, when there is one.
export function aiRequest({ action, text = "", paragraph = "", page = null, title = "", question = "" } = {}) {
  const claim = clip(text, PARAGRAPH_MAX);
  const para = clip(paragraph, PARAGRAPH_MAX);
  const where = [title ? `Document: ${clip(title, 160)}` : "", Number.isInteger(page) ? `Page ${page}` : ""].filter(Boolean).join(" · ");
  const lines = [where, `Highlighted text:\n"${claim}"`];
  if (para && para !== claim) lines.push(`The paragraph around it:\n${para}`);
  const context = lines.filter(Boolean).join("\n\n");
  if (action === "skeptical") {
    return { systemPrompt: SKEPTICAL_PROMPT, context, prompt: "Give a skeptical reading of the highlighted claim." };
  }
  const q = clip(question, QUESTION_MAX);
  return {
    systemPrompt: ASK_PROMPT,
    context,
    prompt: q ? `My question: ${q}` : "My question is the highlighted text itself: explain it or answer it, in the context of the paragraph.",
  };
}

// An answer as card rows: headings become parents of the bullets under them, paragraphs and bullets are rows,
// a table becomes one row per line. Roam syntax is neutralised. [{ string, children }], at most CARD_LINES_MAX rows.
export function answerRows(answer) {
  const out = [];
  let head = null;
  let count = 0;
  const row = (text) => ({ string: linkSafeText(flattenLine(clip(text, 1200))), children: [] });
  const add = (r, parent = null) => {
    count += 1;
    (parent ? parent.children : head ? head.children : out).push(r);
    return r;
  };
  for (const part of parseAnswer(answer)) {
    if (count >= CARD_LINES_MAX) break;
    if (part.type === "p" && part.heading) {
      head = row(part.text.replace(/^\*\*(.*)\*\*$/, "$1"));
      count += 1;
      out.push(head);
    } else if (part.type === "p") add(row(part.text));
    else if (part.type === "table") {
      for (const r of part.rows) if (count < CARD_LINES_MAX) add(row(r.join(" · ")));
    } else {
      const stack = [];
      for (const it of part.items) {
        if (count >= CARD_LINES_MAX) break;
        const d = Math.min(it.depth, 2);
        stack.length = d;
        stack[d] = add(row(it.text), d > 0 ? stack[d - 1] || null : null);
      }
    }
  }
  return out.filter((r) => r.string || r.children.length);
}

// The answer card: titled by its action (Ask with context shows the question when it came from a note), the answer's
// rows, an empty "My take" block for the reader, and Source:: back to the highlight.
export function aiCard({ action, answer, question = "", hlUid = "" }) {
  const rows = answerRows(answer);
  if (!rows.length) return null;
  const title = action === "ask" && squash(question) ? `${HL_ACTION_LABELS.ask}: ${clip(question, 160)}` : HL_ACTION_LABELS[action] || "Answer";
  return {
    string: linkSafeText(flattenLine(title)),
    w: AI_CARD.w,
    h: AI_CARD.h,
    children: [
      ...rows,
      { string: MY_TAKE, children: [{ string: "" }] },
      ...(hlUid ? [{ string: `Source:: ((${hlUid}))` }] : []),
    ],
  };
}

// ---- runs ----

// At most `max` runs at once, the rest wait in order; one highlight is never in two runs at the same time.
// add(key, job) -> null when that key is running or waiting already, else a promise of job()'s result (undefined when
// the job threw or the queue was cleared before it started). The key is free again before that promise resolves.
export function createRunQueue({ max = HL_MAX_RUNS } = {}) {
  const waiting = [];
  const live = new Set();
  let running = 0;
  const pump = () => {
    while (running < max && waiting.length) {
      const { key, job, resolve } = waiting.shift();
      running += 1;
      const done = (value) => {
        running -= 1;
        live.delete(key);
        resolve(value);
        pump();
      };
      Promise.resolve().then(job).then(done, () => done(undefined));
    }
  };
  return {
    add(key, job) {
      if (live.has(key)) return null;
      live.add(key);
      return new Promise((resolve) => {
        waiting.push({ key, job, resolve });
        pump();
      });
    },
    has: (key) => live.has(key),
    running: () => running,
    waiting: () => waiting.length,
    clear() {
      for (const w of waiting.splice(0)) {
        live.delete(w.key);
        w.resolve(undefined);
      }
    },
  };
}
