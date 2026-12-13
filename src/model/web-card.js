// HEP-14: web page cards you can highlight. Read piece: the readable-text extractor and the write plans. The link
// detector and the child reader live in src/model/web-link.js (core) and are re-exported here.
// Every plan is a list of ops ({ op: "create" | "update" | "delete", ... }) that applyWebOps runs inside one
// host.group, so one Roam undo takes the whole write back. Nothing here runs on board open.

import { HIGHLIGHTS_HEADER, READABLE_HEADER, highlightQuote, parseWebCardSource, readWebCardChildren } from "./web-link.js";

export { HIGHLIGHTS_HEADER, READABLE_HEADER, highlightQuote, parseWebCardSource, readWebCardChildren };

export const READABLE_CAP = 40;
export const PARAGRAPH_MAX = 600;
export const QUOTE_MAX = 1000;
export const TITLE_MAX = 140;
const MIN_PARAGRAPH = 25;

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•",
};

export function decodeEntities(text) {
  return String(text ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
      try { return String.fromCodePoint(code); } catch { return ""; }
    }
    const hit = ENTITIES[name.toLowerCase()];
    return hit === undefined ? whole : hit;
  });
}

const squash = (text) => String(text ?? "").replace(/[\s ]+/g, " ").trim();

// Roam reads [[ ]], (( )), {{ }}, :: and #word as refs, macros and attributes. Article text must stay plain text, so a
// zero-width space goes between the two marks (readWebCardChildren takes it back out for display).
export function roamSafe(text) {
  return squash(text)
    .replace(/([[\](){}:])(?=\1)/g, "$1​")
    .replace(/#(?=[\w[])/g, "#​")
    .replace(/^>/, "​>");
}

export function safeUrl(raw, baseUrl) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  try {
    const u = baseUrl ? new URL(s, baseUrl) : new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (u.username || u.password) return "";
    return u.href;
  } catch { return ""; }
}

// Splits long text at a sentence end near `max`, else at a space, else hard.
export function splitParagraph(text, max = PARAGRAPH_MAX) {
  const out = [];
  let rest = squash(text);
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    if (cut < max * 0.4) cut = window.lastIndexOf(" ");
    if (cut < max * 0.4) cut = max;
    else cut += 1;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const BOILER = /^(share|tweet|subscribe|sign up|sign in|log in|advertisement|sponsored|cookie|accept|related|read more|continue reading|follow us|newsletter|skip to)\b/i;
const isBoiler = (text) => text.length < 80 && BOILER.test(text);

// Bounded paragraph strings from raw blocks ({ text, heading }): boilerplate and repeats out, long ones split, capped.
export function boundParagraphs(blocks, { cap = READABLE_CAP, max = PARAGRAPH_MAX } = {}) {
  const out = [];
  const seen = new Set();
  for (const block of blocks || []) {
    if (out.length >= cap) break;
    const heading = typeof block === "object" && block ? Boolean(block.heading) : false;
    const text = squash(typeof block === "string" ? block : block?.text);
    if (!text || isBoiler(text)) continue;
    if (!heading && text.length < MIN_PARAGRAPH) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (heading) { out.push(`**${text.slice(0, 200)}**`); continue; }
    for (const part of splitParagraph(text, max)) {
      if (out.length >= cap) break;
      out.push(part);
    }
  }
  return out;
}

const DROP_TAGS = ["script", "style", "noscript", "template", "svg", "iframe", "nav", "header", "footer", "aside", "form", "button", "select", "figure"];
const BLOCK_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "LI", "BLOCKQUOTE", "PRE"]);

function metaFrom(get) {
  return {
    ogTitle: get("og:title") || get("twitter:title"),
    image: get("og:image") || get("og:image:url") || get("twitter:image") || get("twitter:image:src"),
    description: get("og:description") || get("description") || get("twitter:description"),
    siteName: get("og:site_name") || get("application-name"),
  };
}

function finish({ meta, docTitle, h1, blocks }, baseUrl, opts) {
  const title = squash(decodeEntities(meta.ogTitle || docTitle || h1 || "")).slice(0, 300);
  const imageUrl = safeUrl(decodeEntities(meta.image || ""), baseUrl);
  const description = squash(decodeEntities(meta.description || ""));
  const siteName = squash(decodeEntities(meta.siteName || ""));
  let paragraphs = boundParagraphs(blocks, opts);
  if (!paragraphs.length && description) paragraphs = boundParagraphs([{ text: description }], opts);
  return { title, imageUrl, description, siteName, paragraphs };
}

function extractWithDom(html, baseUrl, Parser, opts) {
  const doc = new Parser().parseFromString(String(html), "text/html");
  const metaGet = (key) => {
    for (const node of doc.querySelectorAll("meta")) {
      const name = String(node.getAttribute("property") || node.getAttribute("name") || "").toLowerCase();
      if (name === key) return String(node.getAttribute("content") || "");
    }
    return "";
  };
  const meta = metaFrom(metaGet);
  const docTitle = doc.querySelector("title")?.textContent || "";
  const h1 = doc.querySelector("h1")?.textContent || "";
  for (const tag of DROP_TAGS) for (const node of [...doc.querySelectorAll(tag)]) node.remove();
  let box = doc.querySelector("article") || doc.querySelector("main") || doc.querySelector("[role=\"main\"]");
  if (!box) {
    // The densest parent of paragraphs.
    const score = new Map();
    for (const p of doc.querySelectorAll("p")) {
      const parent = p.parentElement;
      if (!parent) continue;
      score.set(parent, (score.get(parent) || 0) + squash(p.textContent).length);
    }
    let best = 0;
    for (const [node, n] of score) if (n > best) { best = n; box = node; }
  }
  box ||= doc.body;
  const blocks = [];
  const walk = (node) => {
    for (const child of node?.children || []) {
      if (BLOCK_TAGS.has(child.tagName)) {
        const nested = child.tagName === "LI" || child.tagName === "BLOCKQUOTE" ? child.querySelector("p") : null;
        if (nested) { walk(child); continue; }
        blocks.push({ text: child.textContent || "", heading: /^H[1-4]$/.test(child.tagName) });
      } else walk(child);
    }
  };
  walk(box);
  if (!blocks.length && box) blocks.push(...String(box.textContent || "").split(/\n\s*\n/).map((text) => ({ text })));
  return finish({ meta, docTitle, h1, blocks }, baseUrl, opts);
}

const stripTags = (html) => decodeEntities(String(html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " "));

function attrOf(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? "") : "";
}

function extractWithText(html, baseUrl, opts) {
  let src = String(html ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  const metas = new Map();
  for (const [tag] of src.matchAll(/<meta\b[^>]*>/gi)) {
    const name = (attrOf(tag, "property") || attrOf(tag, "name")).toLowerCase();
    if (name && !metas.has(name)) metas.set(name, attrOf(tag, "content"));
  }
  const meta = metaFrom((key) => metas.get(key) || "");
  const docTitle = stripTags(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(src)?.[1] || "");
  const h1 = stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(src)?.[1] || "");
  for (const tag of DROP_TAGS) src = src.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi"), " ");
  const pick = (tag) => {
    const open = new RegExp(`<${tag}\\b[^>]*>`, "i").exec(src);
    if (!open) return "";
    const close = src.toLowerCase().lastIndexOf(`</${tag}>`);
    return close > open.index ? src.slice(open.index + open[0].length, close) : "";
  };
  let box = pick("article") || pick("main");
  if (!box) {
    const role = /<(\w+)\b[^>]*\brole\s*=\s*["']main["'][^>]*>/i.exec(src);
    if (role) {
      const close = src.toLowerCase().lastIndexOf(`</${role[1].toLowerCase()}>`);
      if (close > role.index) box = src.slice(role.index + role[0].length, close);
    }
  }
  box ||= pick("body") || src;
  const blocks = [];
  for (const m of box.matchAll(/<(p|h[1-4]|li|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    blocks.push({ text: stripTags(m[2]), heading: /^h/i.test(m[1]) });
  }
  if (!blocks.length) blocks.push(...stripTags(box).split(/\s{3,}/).map((text) => ({ text })));
  return finish({ meta, docTitle, h1, blocks }, baseUrl, opts);
}

// { title, imageUrl, description, siteName, paragraphs } from a page's HTML. DOMParser when the window has one; a
// tag-and-entity reader otherwise (tests, workers). Pictures resolve against baseUrl and must be http(s).
export function extractReadableHtml(html, baseUrl = "", opts = {}) {
  const Parser = opts.DOMParser === undefined ? globalThis.DOMParser : opts.DOMParser;
  const bounds = { cap: opts.cap ?? READABLE_CAP, max: opts.max ?? PARAGRAPH_MAX };
  if (typeof Parser === "function") {
    try { return extractWithDom(html, baseUrl, Parser, bounds); } catch { /* the text reader below */ }
  }
  return extractWithText(html, baseUrl, bounds);
}

const cleanTitle = (title) => squash(String(title ?? "").replace(/[[\]]/g, "")).replace(/([(){}:])(?=\1)/g, "$1​").slice(0, TITLE_MAX);

// The ops that keep the link block as the source and put the readable text in one collapsed child. A bare URL gets the
// page's title as [Title](url); a link the user already titled keeps its words. An earlier "Readable text" child is
// replaced (one delete, Roam drops its children). At most 1 + 1 + 1 + cap writes.
export function planReadableWrite({ cardUid, cardString = "", title = "", imageUrl = "", url = "", paragraphs = [], cap = READABLE_CAP, existingUid = "", generateUid } = {}) {
  const ops = [];
  if (!cardUid) return { ops, readableUid: "", count: 0 };
  const mint = typeof generateUid === "function" ? generateUid : () => "";
  const source = parseWebCardSource(cardString);
  const link = source?.url || safeUrl(url);
  const name = cleanTitle(title);
  if (source && !source.title && name && link) ops.push({ op: "update", uid: cardUid, string: `[${name}](${link})` });
  if (existingUid) ops.push({ op: "delete", uid: existingUid });
  const readableUid = mint() || "";
  ops.push({ op: "create", parentUid: cardUid, uid: readableUid || undefined, order: "last", string: READABLE_HEADER, open: false });
  const limit = Math.max(0, Math.min(READABLE_CAP, Number(cap) || READABLE_CAP));
  const rows = [];
  const pic = safeUrl(imageUrl);
  if (pic && limit > 0) rows.push(`![](${pic})`);
  for (const p of paragraphs || []) {
    if (rows.length >= limit) break;
    const text = roamSafe(typeof p === "string" ? p : p?.text);
    if (text) rows.push(text);
  }
  for (const string of rows) ops.push({ op: "create", parentUid: readableUid || "@readable", uid: mint() || undefined, order: "last", string, open: true });
  return { ops, readableUid, count: rows.length };
}

// One highlight under the card's "Highlights" child (made with it when missing). A note is the highlight's child.
export function planWebHighlight({ cardUid, quote = "", note = "", color = "", highlightsUid = "", generateUid } = {}) {
  const ops = [];
  const words = roamSafe(String(quote ?? "")).slice(0, QUOTE_MAX).replace(/"/g, "”");
  if (!cardUid || !words) return { ops, highlightUid: "", parentUid: "" };
  const mint = typeof generateUid === "function" ? generateUid : () => "";
  let parentUid = highlightsUid;
  if (!parentUid) {
    parentUid = mint() || "@highlights";
    ops.push({ op: "create", parentUid: cardUid, uid: parentUid.startsWith("@") ? undefined : parentUid, order: "last", string: HIGHLIGHTS_HEADER, open: true });
  }
  const highlightUid = mint() || "";
  const marked = color === "yellow" ? `^^"${words}"^^` : `"${words}"`;
  ops.push({ op: "create", parentUid, uid: highlightUid || undefined, order: "last", string: `> ${marked}` });
  const extra = roamSafe(note);
  if (extra) ops.push({ op: "create", parentUid: highlightUid || "@highlight", uid: mint() || undefined, order: "last", string: extra });
  return { ops, highlightUid, parentUid };
}

// Runs a plan in one host.group (one undo). "@name" parents stand for the uid the create before them returned.
export async function applyWebOps(host, ops, label = "web-card") {
  const list = Array.isArray(ops) ? ops : [];
  if (!list.length || !host) return [];
  const made = [];
  const named = new Map();
  const run = async () => {
    let lastCreate = "";
    for (const op of list) {
      if (op.op === "update") await host.updateString(op.uid, op.string);
      else if (op.op === "delete") await host.deleteBlock(op.uid);
      else if (op.op === "create") {
        let parentUid = op.parentUid;
        if (typeof parentUid === "string" && parentUid.startsWith("@")) parentUid = named.get(parentUid) || lastCreate;
        const uid = await host.createBlock({ parentUid, order: op.order ?? "last", uid: op.uid, string: op.string, ...(op.open === undefined ? {} : { open: op.open }) });
        if (op.string === READABLE_HEADER) named.set("@readable", uid);
        else if (op.string === HIGHLIGHTS_HEADER) named.set("@highlights", uid);
        else if (op.string.startsWith("> ")) named.set("@highlight", uid);
        lastCreate = uid;
        made.push(uid);
      }
    }
  };
  if (typeof host.group === "function") await host.group(run, label);
  else await run();
  return made;
}
