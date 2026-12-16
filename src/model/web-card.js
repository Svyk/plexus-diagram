// HEP-14: web page cards you can highlight. Read piece: the readable-text extractor and the write plans. The link
// detector and the child reader live in src/model/web-link.js (core) and are re-exported here.
// Every plan is a list of ops ({ op: "create" | "update" | "delete", ... }) that applyWebOps runs inside one
// host.group, so one Roam undo takes the whole write back. Nothing here runs on board open.

import { EPUB_COLORS, HL_MARKS } from "./epub-source.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER, highlightQuote, parseWebCardSource, readWebCardChildren } from "./web-link.js";

export { HIGHLIGHTS_HEADER, READABLE_HEADER, highlightQuote, parseWebCardSource, readWebCardChildren };

export const READABLE_CAP = 200; // rows of article text kept under a card
export const READABLE_STEP = 40; // rows the reader shows at a time
export const PARAGRAPH_MAX = 600;
export const QUOTE_MAX = 4000;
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

// ------------------------------------------------------------------ where a quote sits

export const WEB_PROP = "plexus-web";
const HEADING = /^\*\*(.+)\*\*$/;

// The words as the reader shows them: no zero-width guards, straight double quotes, single spaces.
export const shownWords = (text) => squash(String(text ?? "").replace(/\u200b/g, "").replace(/[“”]/g, "\""));
export const isHeading = (paragraph) => HEADING.test(shownWords(typeof paragraph === "string" ? paragraph : paragraph?.text));
// What one paragraph shows. Stored offsets count characters of this text.
export function displayText(paragraph) {
  const words = shownWords(typeof paragraph === "string" ? paragraph : paragraph?.text);
  const head = HEADING.exec(words);
  return head ? head[1] : words;
}

// Lower case that never changes a string's length, so offsets stay true.
const fold = (text) => String(text).replace(/[^]/g, (c) => { const low = c.toLowerCase(); return low.length === c.length ? low : c; });
const count = (n) => Number.isInteger(n) && n >= 0;

// [{ para, start, end }] for a quote in the shown paragraphs, searched in their text joined with single spaces.
// With a position { para, offset }: that spot when the words are still there, else the match nearest to it.
// Without one: the first match inside a single paragraph, else the first that crosses an end. [] when not found.
export function locateWebQuote(paragraphs, quote, position = null) {
  const texts = (paragraphs || []).map(displayText);
  const needle = fold(shownWords(quote));
  if (!needle || !texts.length) return [];
  const starts = [];
  let flat = "";
  texts.forEach((t, i) => {
    if (i) flat += " ";
    starts.push(flat.length);
    flat += t;
  });
  const hay = fold(flat);
  const want = position && count(position.para) && count(position.offset)
    ? starts[Math.min(position.para, texts.length - 1)] + position.offset
    : null;
  let at = want != null && hay.startsWith(needle, want) ? want : -1;
  if (at < 0) {
    const inside = (from) => {
      let i = starts.length - 1;
      while (i > 0 && starts[i] > from) i -= 1;
      return from + needle.length <= starts[i] + texts[i].length;
    };
    for (let hit = hay.indexOf(needle); hit >= 0; hit = hay.indexOf(needle, hit + 1)) {
      if (want == null) {
        if (inside(hit)) { at = hit; break; }
        if (at < 0) at = hit;
      } else if (at < 0 || Math.abs(hit - want) < Math.abs(at - want)) at = hit;
    }
  }
  if (at < 0) return [];
  const end = at + needle.length;
  const out = [];
  texts.forEach((t, i) => {
    const start = Math.max(at, starts[i]) - starts[i];
    const stop = Math.min(end, starts[i] + t.length) - starts[i];
    if (stop > start) out.push({ para: i, start, end: stop });
  });
  return out;
}

const plainKeys = (obj) => {
  const out = {};
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) out[k.startsWith(":") ? k.slice(1) : k] = v;
  return out;
};

// What a highlight block's props say: { position: { para, offset, length } | null, color, mark? }. Old rows: no
// position, yellow. The same colours and marks as the EPUB reader's.
export function webHighlightRecord(props) {
  const r = plainKeys(plainKeys(props)[WEB_PROP]);
  const position = count(r.para) && count(r.offset) && count(r.length)
    ? { para: r.para, offset: r.offset, length: r.length }
    : null;
  return { position, color: EPUB_COLORS.includes(r.color) ? r.color : "yellow", ...(HL_MARKS.includes(r.mark) ? { mark: r.mark } : {}) };
}

// One highlight under the card's "Highlights" child (made with it when missing). A note is the highlight's child.
// paragraphs (the readable text) and at ({ para, offset } where the selection began) give the highlight its place.
// keepNote: the note child is made even when empty (the Note button's margin note, written in the highlight's own
// undo step); noteUid is its minted uid.
export function planWebHighlight({ cardUid, quote = "", note = "", color = "", mark = "", paragraphs = null, at = null, highlightsUid = "", generateUid, keepNote = false } = {}) {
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
  const stored = highlightQuote(`> "${words}"`);
  const hit = paragraphs ? locateWebQuote(paragraphs, stored, at) : [];
  const record = {
    web: cardUid,
    color: EPUB_COLORS.includes(color) ? color : "yellow",
    ...(HL_MARKS.includes(mark) ? { mark } : {}),
    ...(hit.length ? { para: hit[0].para, offset: hit[0].start, length: shownWords(stored).length } : {}),
  };
  ops.push({ op: "create", parentUid, uid: highlightUid || undefined, order: "last", string: `> "${words}"`, props: { [WEB_PROP]: record } });
  const extra = roamSafe(note);
  let noteUid = "";
  if (extra || keepNote) {
    noteUid = mint() || "";
    ops.push({ op: "create", parentUid: highlightUid || "@highlight", uid: noteUid || undefined, order: "last", string: extra });
  }
  return { ops, highlightUid, parentUid, noteUid };
}

// Writes a plan's ops. uids (from an earlier run) make a redo recreate the same blocks. Returns the created uids.
// out (optional) receives the uids as they are made, so a caller can take back a write that failed part way.
async function runWebOps(host, list, uids = [], out = { made: [], roots: [] }) {
  const { made, roots } = out;
  const named = new Map();
  let lastCreate = "";
  for (const op of list) {
    if (op.op === "update") await host.updateString(op.uid, op.string);
    else if (op.op === "delete") await host.deleteBlock(op.uid);
    else if (op.op === "create") {
      let parentUid = op.parentUid;
      if (typeof parentUid === "string" && parentUid.startsWith("@")) parentUid = named.get(parentUid) || lastCreate;
      const uid = await host.createBlock({ parentUid, order: op.order ?? "last", uid: uids[made.length] || op.uid, string: op.string, ...(op.open === undefined ? {} : { open: op.open }), ...(op.props === undefined ? {} : { props: op.props }) });
      if (!made.includes(parentUid)) roots.push(uid);
      if (op.string === READABLE_HEADER) named.set("@readable", uid);
      else if (op.string === HIGHLIGHTS_HEADER) named.set("@highlights", uid);
      else if (op.string.startsWith("> ")) named.set("@highlight", uid);
      lastCreate = uid;
      made.push(uid);
    }
  }
  return { made, roots };
}

// Roam's undo reaches 50 steps, so host.group splits a longer write into several. A write past this gets one entry
// that takes itself back (the host's custom undo), which keeps "one action, one undo".
const NATIVE_UNDO_WRITES = 45;

// BFB-4: the old readable block a long write deletes is kept whole for its undo: every block under it at every depth
// with its string, order, open state, heading, alignment, view type and props. The pull is bounded (SNAP_DEPTH levels,
// SNAP_MAX blocks, every children level in the limit form). A tree past the bound is not kept (null), and the write
// then keeps Roam's own undo steps.
export const SNAP_DEPTH = 12;
export const SNAP_MAX = 2000;
const SNAP_ATTRS = ":block/uid :block/string :block/order :block/open :block/heading :block/text-align :children/view-type :block/props";
function snapPattern(depth) {
  let inner = "";
  for (let i = 0; i < depth; i += 1) inner = `{(limit :block/children ${SNAP_MAX + 1}) [${SNAP_ATTRS}${inner ? ` ${inner}` : ""}]}`;
  return `[${SNAP_ATTRS} ${inner}]`;
}
// One pulled node as createBlock takes it, with its children in order. null past the bound.
function snapNode(raw, depth, budget) {
  const uid = raw?.[":block/uid"];
  if (typeof uid !== "string" || !uid) return undefined;
  budget.left -= 1;
  if (budget.left < 0) return null;
  const node = { uid, string: typeof raw[":block/string"] === "string" ? raw[":block/string"] : "", order: Number(raw[":block/order"]) || 0, open: raw[":block/open"] !== false };
  if (raw[":block/heading"]) node.heading = raw[":block/heading"];
  if (raw[":block/text-align"]) node.textAlign = raw[":block/text-align"];
  if (raw[":children/view-type"]) node.viewType = String(raw[":children/view-type"]).replace(/^:/, "");
  const props = raw[":block/props"];
  if (props && typeof props === "object" && Object.keys(props).length) node.props = props;
  const kids = Array.isArray(raw[":block/children"]) ? raw[":block/children"] : [];
  if (kids.length && depth >= SNAP_DEPTH) return null;
  node.children = [];
  for (const k of [...kids].sort((a, b) => (Number(a?.[":block/order"]) || 0) - (Number(b?.[":block/order"]) || 0))) {
    const kid = snapNode(k, depth + 1, budget);
    if (kid === null) return null;
    if (kid) node.children.push(kid);
  }
  return node;
}
export function snapshotBlock(host, uid) {
  if (typeof host?.pullEntity !== "function" || !uid) return null;
  let raw = null;
  try { raw = host.pullEntity(snapPattern(SNAP_DEPTH + 1), uid); } catch { raw = null; }
  if (!raw) return null;
  return snapNode(raw, 0, { left: SNAP_MAX }) || null;
}
async function restoreBlock(host, parentUid, node, order) {
  await host.createBlock({
    parentUid, order, uid: node.uid, string: node.string, open: node.open,
    ...(node.props ? { props: node.props } : {}),
    ...(node.heading ? { heading: node.heading } : {}),
    ...(node.textAlign ? { textAlign: node.textAlign } : {}),
    ...(node.viewType ? { viewType: node.viewType } : {}),
  });
  for (const kid of node.children) await restoreBlock(host, node.uid, kid, "last");
}

// What a plan is about to change: old strings, and each old block it deletes as a whole tree. null when a deleted
// tree cannot be kept (past the bound, or a host with no pull).
async function beforeWebOps(host, list) {
  const strings = new Map();
  const removed = [];
  for (const op of list) {
    if (op.op === "update") strings.set(op.uid, String(host.blockString?.(op.uid) ?? ""));
    else if (op.op === "delete") {
      const tree = snapshotBlock(host, op.uid);
      if (!tree) return null;
      removed.push(tree);
    }
  }
  return { strings, removed };
}

// Runs a plan in one host.group (one undo). "@name" parents stand for the uid the create before them returned.
// cardUid: the block a deleted readable child hangs under, to put it back when a long write is undone.
// atomic: a plan of creates only that fails part way deletes what it made, in the same group, then throws.
export async function applyWebOps(host, ops, label = "web-card", { cardUid = "", atomic = false } = {}) {
  const list = Array.isArray(ops) ? ops : [];
  if (!list.length || !host) return [];
  let done = null;
  // A long write is one undo entry of its own when what it deletes can be put back whole (BFB-4); otherwise
  // host.group keeps Roam's own steps (a few undos take it back, and Roam's own undo restores the deleted tree).
  const long = list.length > NATIVE_UNDO_WRITES && typeof host.group === "function" && typeof host.setCustomUndo === "function";
  const before = long && cardUid ? await beforeWebOps(host, list) : null;
  const own = Boolean(before);
  const run = async () => {
    if (own) {
      host.setCustomUndo({
        async undo() {
          for (const uid of (done?.roots || []).slice().reverse()) {
            try { await host.deleteBlock(uid); } catch { /* already gone */ }
          }
          for (const old of before.removed) await restoreBlock(host, cardUid, old, old.order);
          for (const [uid, string] of before.strings) await host.updateString(uid, string);
        },
        async redo() { done = await runWebOps(host, list, done?.made || []); },
      });
    }
    if (!atomic || !list.every((op) => op.op === "create")) {
      done = await runWebOps(host, list);
      return;
    }
    const out = { made: [], roots: [] };
    try {
      done = await runWebOps(host, list, [], out);
    } catch (error) {
      for (const uid of out.roots.slice().reverse()) {
        try { await host.deleteBlock(uid); } catch { /* already gone */ }
      }
      throw error;
    }
  };
  if (typeof host.group === "function") await host.group(run, label);
  else await run();
  return done.made;
}
