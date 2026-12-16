// HEP-13: EPUB books. A ZIP reader, the container/OPF/spine/ToC parser, chapter text as plain blocks, and the
// highlight format. Pure JS: no code evaluation, no dynamic modules, no Node modules. Deflate goes through the
// platform's DecompressionStream("deflate-raw"). Chapters become text blocks, never HTML, so nothing the book holds
// (script, iframe, on* handlers, javascript: links) can reach the page.

import {
  EPUB_PROP,
  EPUB_COLORS,
  HL_MARKS,
  isEncryptedEpubUrl,
  epubFileTitle,
  parseEpubSource,
  isEpubCard,
  epubSourceOf,
  looksLikeEpubHighlightString,
  quoteFromString,
  epubHighlightString,
  epubHighlightRecord,
  parseEpubHighlight,
} from "./epub-source.js";

export {
  EPUB_PROP,
  EPUB_COLORS,
  HL_MARKS,
  isEncryptedEpubUrl,
  epubFileTitle,
  parseEpubSource,
  isEpubCard,
  epubSourceOf,
  looksLikeEpubHighlightString,
  quoteFromString,
  epubHighlightString,
  epubHighlightRecord,
  parseEpubHighlight,
};

export const EPUB_HIGHLIGHTS_TITLE = "Highlights";
export const EPUB_LIMITS = Object.freeze({ entries: 500, total: 25 * 1024 * 1024, chapter: 4 * 1024 * 1024, image: 8 * 1024 * 1024 });

const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

// Plans one highlight: the Highlights container when missing, the quote block with its locator, an optional note.
// keepNote: the note child is made even when empty (the Note button's margin note, in the highlight's undo step).
export function planEpubHighlightWrite({ epubUid, chapterIndex, chapterTitle = "", href = "", quote, offset, length, color = "yellow", mark = "", note = "", containerUid = "", keepNote = false } = {}) {
  const text = String(quote ?? "").replace(/\s+/g, " ").trim();
  if (typeof epubUid !== "string" || !epubUid || !text) return null;
  const props = {
    [EPUB_PROP]: {
      epub: epubUid,
      chapter: Math.max(0, Math.floor(num(chapterIndex))),
      href: String(href || ""),
      offset: Math.max(0, Math.floor(num(offset))),
      length: Math.max(0, Math.floor(num(length, text.length))),
      color: EPUB_COLORS.includes(color) ? color : "yellow",
      ...(HL_MARKS.includes(mark) ? { mark } : {}),
      ...(chapterTitle ? { chapterTitle: String(chapterTitle).slice(0, 200) } : {}),
    },
  };
  const noteText = String(note ?? "").trim();
  return {
    container: containerUid ? null : { parentUid: epubUid, string: EPUB_HIGHLIGHTS_TITLE, open: false },
    containerUid: containerUid || "",
    block: { string: epubHighlightString(text), props },
    note: noteText || keepNote ? { string: noteText } : null,
  };
}

// The Highlights container under an EPUB block, from host.outlineKids rows.
export function highlightsContainerOf(rows) {
  for (const row of rows || []) {
    if (String(row?.string ?? "").trim() === EPUB_HIGHLIGHTS_TITLE && typeof row.uid === "string") return row.uid;
  }
  return "";
}

// Runs the plan in one undo step. Returns the new highlight's uid ("" when nothing was written).
// With { detail: true } returns { uid, noteUid }. A write that fails part way takes back what it made, in the same
// undo step, and throws.
export async function writeEpubHighlight(host, fields, { detail = false } = {}) {
  const none = detail ? { uid: "", noteUid: "" } : "";
  if (!host || typeof host.createBlock !== "function") return none;
  let containerUid = "";
  try { containerUid = highlightsContainerOf(host.outlineKids?.([fields?.epubUid])?.get?.(fields?.epubUid)); } catch { containerUid = ""; }
  const plan = planEpubHighlightWrite({ ...fields, containerUid });
  if (!plan) return none;
  const run = async () => {
    const made = [];
    try {
      let parent = plan.containerUid;
      if (!parent) {
        parent = await host.createBlock({ parentUid: plan.container.parentUid, string: plan.container.string, open: false });
        made.push(parent);
      }
      const uid = await host.createBlock({ parentUid: parent, string: plan.block.string, props: plan.block.props });
      made.push(uid);
      let noteUid = "";
      if (plan.note) {
        noteUid = await host.createBlock({ parentUid: uid, string: plan.note.string });
        if (typeof noteUid !== "string" || !noteUid) throw new Error("note not made");
      }
      return { uid, noteUid };
    } catch (error) {
      for (const uid of made.reverse()) {
        if (typeof uid !== "string" || !uid) continue;
        try { await host.deleteBlock?.(uid); } catch { /* gone */ }
      }
      throw error;
    }
  };
  const got = await (typeof host.group === "function" ? host.group(run, "EPUB highlight") : run());
  return detail ? got : got.uid;
}

// Every highlight of a book: the Highlights container's children, then any direct child that carries a locator.
export function readEpubHighlights(host, epubUid) {
  if (!host || typeof epubUid !== "string" || !epubUid) return [];
  let top = [];
  try { top = host.outlineKids?.([epubUid])?.get?.(epubUid) || []; } catch { top = []; }
  const container = highlightsContainerOf(top);
  let inner = [];
  if (container) { try { inner = host.outlineKids?.([container])?.get?.(container) || []; } catch { inner = []; } }
  const out = [];
  for (const row of [...inner, ...top]) {
    if (!row?.uid || row.uid === container || !looksLikeEpubHighlightString(row.string)) continue;
    let bag = null;
    try { bag = host.blockProps?.(row.uid); } catch { bag = null; }
    const hl = parseEpubHighlight({ uid: row.uid, string: row.string, props: bag?.props });
    if (hl && hl.epubUid === epubUid) out.push(hl);
  }
  return out.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset);
}

// ------------------------------------------------------------------ locating a passage

const normQuoteChar = (ch) => (ch === "“" || ch === "”" ? "\"" : ch);
const squash = (s) => {
  const map = [];
  let out = "";
  let space = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\u200b") continue;
    if (/\s/.test(ch)) {
      if (space || !out) continue;
      space = true;
      out += " ";
      map.push(i);
      continue;
    }
    space = false;
    out += normQuoteChar(ch).toLowerCase();
    map.push(i);
  }
  return { out, map };
};

// The exact character range of a highlight in its chapter text: the stored offset when the quote is still there,
// else the nearest match of the quote with whitespace and case ignored, else null.
export function locateHighlightInChapter(chapterText, highlight) {
  const text = String(chapterText ?? "");
  const quote = String(highlight?.quote ?? "").trim();
  const offset = Math.max(0, Math.floor(num(highlight?.offset)));
  const length = Math.max(0, Math.floor(num(highlight?.length, quote.length)));
  if (!text) return null;
  if (length > 0 && offset + length <= text.length) {
    const slice = text.slice(offset, offset + length);
    if (!quote || squash(slice).out === squash(quote).out) return { start: offset, end: offset + length, exact: true };
  }
  if (!quote) return null;
  const direct = [];
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) direct.push(at);
  if (direct.length) {
    const best = direct.reduce((a, b) => (Math.abs(b - offset) < Math.abs(a - offset) ? b : a));
    return { start: best, end: best + quote.length, exact: false };
  }
  const hay = squash(text);
  const needle = squash(quote).out.trim();
  if (!needle) return null;
  let best = -1;
  for (let at = hay.out.indexOf(needle); at >= 0; at = hay.out.indexOf(needle, at + 1)) {
    if (best < 0 || Math.abs(hay.map[at] - offset) < Math.abs(hay.map[best] - offset)) best = at;
  }
  if (best < 0) return null;
  const start = hay.map[best];
  const end = hay.map[best + needle.length - 1] + 1;
  return { start, end, exact: false };
}

// ------------------------------------------------------------------ ZIP

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function decodeName(bytes, utf8) {
  if (utf8 || typeof TextDecoder === "function") {
    try { return new TextDecoder("utf-8").decode(bytes); } catch { /* fall through */ }
  }
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

async function inflateRaw(data, max) {
  const DS = globalThis.DecompressionStream;
  if (typeof DS !== "function") throw new Error("epub-no-inflate");
  const stream = new Blob([data]).stream().pipeThrough(new DS("deflate-raw"));
  const reader = stream.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error("epub-too-large");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// Reads the End of Central Directory, the Central Directory and each Local File Header. Entries inflate on demand.
export function unzipEpub(input, limits = EPUB_LIMITS) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  const lim = { ...EPUB_LIMITS, ...(limits || {}) };
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i -= 1) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("epub-not-zip");
  const count = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  if (count > lim.entries) throw new Error("epub-too-many-files");
  if (cdOffset + cdSize > bytes.length) throw new Error("epub-bad-zip");
  const entries = new Map();
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new Error("epub-bad-zip");
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const csize = u32(bytes, p + 20);
    const usize = u32(bytes, p + 24);
    const nlen = u16(bytes, p + 28);
    const xlen = u16(bytes, p + 30);
    const clen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nlen), (flags & 0x800) !== 0);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith("/")) continue;
    total += usize;
    if (total > lim.total) throw new Error("epub-too-large");
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new Error("epub-bad-zip");
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    if (start + csize > bytes.length) throw new Error("epub-bad-zip");
    entries.set(name, { name, method, csize, usize, start, encrypted: (flags & 1) !== 0 });
  }
  const cache = new Map();
  const read = (name, max = lim.chapter) => {
    const e = entries.get(name);
    if (!e) return Promise.resolve(null);
    if (cache.has(name)) return cache.get(name);
    const job = (async () => {
      if (e.encrypted) throw new Error("epub-encrypted-entry");
      if (e.usize > max) throw new Error("epub-too-large");
      const raw = bytes.subarray(e.start, e.start + e.csize);
      if (e.method === 0) return raw.slice();
      if (e.method === 8) return inflateRaw(raw, Math.min(max, Math.max(e.usize, 1)));
      throw new Error("epub-unsupported-compression");
    })();
    cache.set(name, job);
    job.catch(() => cache.delete(name));
    return job;
  };
  const text = async (name, max) => {
    const b = await read(name, max);
    return b ? new TextDecoder("utf-8").decode(b) : null;
  };
  return { names: () => [...entries.keys()], has: (name) => entries.has(name), read, text, size: () => total };
}

// ------------------------------------------------------------------ XML (small tag scanner, no DOM)

const NAMED = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", shy: "", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•", eacute: "é", egrave: "è", aacute: "á", agrave: "à", ouml: "ö", uuml: "ü", auml: "ä", szlig: "ß", ccedil: "ç", ntilde: "ñ" };

export function decodeEntities(s) {
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return "";
      try { return String.fromCodePoint(n); } catch { return ""; }
    }
    const v = NAMED[code.toLowerCase()];
    return v === undefined ? all : v;
  });
}

function attrsOf(raw) {
  const out = {};
  const re = /([^\s=/>]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    const colon = name.indexOf(":");
    if (colon > 0 && !(name.slice(colon + 1) in out)) out[name.slice(colon + 1)] = out[name];
  }
  return out;
}

// Tokens: { type: "open" | "close" | "text", name, attrs, self }. Comments, CDATA, PIs and doctypes are dropped.
export function xmlTokens(src) {
  const s = String(src ?? "");
  const out = [];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) { out.push({ type: "text", text: s.slice(i) }); break; }
    if (lt > i) out.push({ type: "text", text: s.slice(i, lt) });
    if (s.startsWith("<!--", lt)) { const e = s.indexOf("-->", lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s.startsWith("<![CDATA[", lt)) {
      const e = s.indexOf("]]>", lt + 9);
      out.push({ type: "text", text: s.slice(lt + 9, e < 0 ? s.length : e), raw: true });
      i = e < 0 ? s.length : e + 3;
      continue;
    }
    if (s[lt + 1] === "?" || s[lt + 1] === "!") { const e = s.indexOf(">", lt); i = e < 0 ? s.length : e + 1; continue; }
    let j = lt + 1;
    let q = "";
    for (; j < s.length; j += 1) {
      const ch = s[j];
      if (q) { if (ch === q) q = ""; continue; }
      if (ch === "\"" || ch === "'") q = ch;
      else if (ch === ">") break;
    }
    const inner = s.slice(lt + 1, j);
    i = j + 1;
    if (inner[0] === "/") {
      out.push({ type: "close", name: inner.slice(1).trim().toLowerCase() });
      continue;
    }
    const self = /\/\s*$/.test(inner);
    const body = self ? inner.replace(/\/\s*$/, "") : inner;
    const nm = /^([^\s/>]+)/.exec(body);
    if (!nm) continue;
    out.push({ type: "open", name: nm[1].toLowerCase(), attrs: attrsOf(body.slice(nm[1].length)), self });
  }
  return out;
}

const local = (name) => { const c = name.indexOf(":"); return c >= 0 ? name.slice(c + 1) : name; };

// ------------------------------------------------------------------ paths

export function resolvePath(base, href) {
  const h = String(href ?? "").split("#")[0];
  if (!h) return "";
  let decoded = h;
  try { decoded = decodeURIComponent(h); } catch { /* keep raw */ }
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) return "";
  const dir = String(base ?? "").split("/").slice(0, -1);
  const parts = decoded.startsWith("/") ? [] : dir;
  for (const seg of decoded.replace(/^\/+/, "").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

const fragmentOf = (href) => { const h = String(href ?? ""); const i = h.indexOf("#"); return i >= 0 ? h.slice(i + 1) : ""; };

// ------------------------------------------------------------------ OPF / ToC

export function parseContainer(xml) {
  for (const t of xmlTokens(xml)) {
    if (t.type === "open" && local(t.name) === "rootfile" && t.attrs["full-path"]) return t.attrs["full-path"];
  }
  return "";
}

export function parseOpf(xml, opfPath = "") {
  const meta = { title: "", creator: "", language: "" };
  const manifest = new Map();
  const spine = [];
  let tocId = "";
  let coverMeta = "";
  let field = "";
  let inMeta = false;
  for (const t of xmlTokens(xml)) {
    if (t.type === "open") {
      const n = local(t.name);
      if (n === "metadata") inMeta = true;
      if (inMeta && (n === "title" || n === "creator" || n === "language") && !t.self) field = meta[n] ? "" : n;
      if (n === "meta" && t.attrs.name === "cover" && t.attrs.content) coverMeta = t.attrs.content;
      if (n === "item" && t.attrs.id) {
        manifest.set(t.attrs.id, {
          id: t.attrs.id,
          href: t.attrs.href || "",
          path: resolvePath(opfPath, t.attrs.href || ""),
          type: t.attrs["media-type"] || "",
          properties: String(t.attrs.properties || "").split(/\s+/).filter(Boolean),
        });
      }
      if (n === "spine" && t.attrs.toc) tocId = t.attrs.toc;
      if (n === "itemref" && t.attrs.idref && t.attrs.linear !== "no") spine.push(t.attrs.idref);
    } else if (t.type === "close") {
      const n = local(t.name);
      if (n === "metadata") inMeta = false;
      if (n === field) field = "";
    } else if (field) {
      meta[field] = (meta[field] + decodeEntities(t.text)).replace(/\s+/g, " ").trim();
    }
  }
  const items = [...manifest.values()];
  const cover = items.find((it) => it.properties.includes("cover-image"))
    || (coverMeta ? manifest.get(coverMeta) : null)
    || items.find((it) => /^image\//.test(it.type) && /cover/i.test(it.id + it.href))
    || null;
  const nav = items.find((it) => it.properties.includes("nav")) || null;
  const ncx = (tocId && manifest.get(tocId)) || items.find((it) => it.type === "application/x-dtbncx+xml") || null;
  const chapters = spine.map((id) => manifest.get(id)).filter(Boolean)
    .map((it) => ({ id: it.id, href: it.href, path: it.path, type: it.type }));
  return { ...meta, manifest, chapters, coverPath: cover?.path || "", navPath: nav?.path || "", ncxPath: ncx?.path || "" };
}

// EPUB 3: <nav epub:type="toc"> lists of <a href>. depth is the <ol> nesting.
export function parseNavToc(xml, navPath = "") {
  const out = [];
  let inToc = false;
  let navDepth = 0;
  let olDepth = 0;
  let link = null;
  for (const t of xmlTokens(xml)) {
    if (t.type === "open") {
      const n = local(t.name);
      if (n === "nav") {
        if (inToc) navDepth += 1;
        else if (t.attrs.type === "toc" || t.attrs["epub:type"] === "toc" || /\btoc\b/.test(t.attrs.type || "")) { inToc = true; navDepth = 1; }
      }
      if (!inToc) continue;
      if (n === "ol" && !t.self) olDepth += 1;
      if (n === "a" && !t.self) link = { href: t.attrs.href || "", title: "", depth: Math.max(0, olDepth - 1) };
    } else if (t.type === "close") {
      const n = local(t.name);
      if (!inToc) continue;
      if (n === "ol") olDepth -= 1;
      if (n === "a" && link) {
        if (link.href) out.push({ title: link.title.replace(/\s+/g, " ").trim(), href: link.href, path: resolvePath(navPath, link.href), fragment: fragmentOf(link.href), depth: link.depth });
        link = null;
      }
      if (n === "nav") { navDepth -= 1; if (navDepth <= 0) inToc = false; }
    } else if (link) link.title += decodeEntities(t.text);
  }
  return out.filter((e) => e.title || e.path);
}

// EPUB 2: toc.ncx <navMap><navPoint><navLabel><text/></navLabel><content src/></navPoint>.
export function parseNcxToc(xml, ncxPath = "") {
  const out = [];
  const stack = [];
  let inLabel = false;
  let inText = false;
  let opened = 0;
  for (const t of xmlTokens(xml)) {
    if (t.type === "open") {
      const n = local(t.name);
      if (n === "navpoint") stack.push({ title: "", href: "", depth: stack.length, order: opened++ });
      else if (n === "navlabel") inLabel = true;
      else if (n === "text" && inLabel) inText = true;
      else if (n === "content" && stack.length && t.attrs.src) stack[stack.length - 1].href = t.attrs.src;
    } else if (t.type === "close") {
      const n = local(t.name);
      if (n === "text") inText = false;
      else if (n === "navlabel") inLabel = false;
      else if (n === "navpoint") {
        const p = stack.pop();
        if (p?.href) out.push({ title: p.title.replace(/\s+/g, " ").trim(), href: p.href, path: resolvePath(ncxPath, p.href), fragment: fragmentOf(p.href), depth: p.depth, order: p.order });
      }
    } else if (inText && stack.length) stack[stack.length - 1].title += decodeEntities(t.text);
  }
  // navPoints close inner-first; document order is the order they opened.
  return out.sort((a, b) => a.order - b.order).map(({ order, ...rest }) => rest);
}

// ------------------------------------------------------------------ chapters

const SKIP = new Set(["script", "style", "head", "iframe", "object", "embed", "noscript", "template", "svg", "math", "canvas", "video", "audio", "form", "button", "select", "textarea", "frameset", "frame", "applet"]);
const BLOCKS = new Set(["p", "div", "section", "article", "aside", "header", "footer", "main", "h1", "h2", "h3", "h4", "h5", "h6", "li", "dt", "dd", "blockquote", "pre", "figcaption", "figure", "td", "th", "tr", "table", "ul", "ol", "dl", "hr", "body", "nav"]);
const KEEP_TAG = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "pre", "dt", "dd", "figcaption"]);

// Chapter XHTML -> blocks [{ tag, text, id? }] and images [{ tag: "img", src (archive path), alt }]. text is the
// chapter's plain text: block texts joined with "\n\n". Offsets in highlights count characters of that text.
export function chapterBlocks(xhtml, chapterPath = "") {
  const blocks = [];
  const ids = new Map();
  let skip = 0;
  let skipName = "";
  let cur = null;
  let pre = 0;
  const tagStack = [];
  let title = "";
  let inTitle = false;
  const flush = () => {
    if (!cur) return;
    const text = pre ? cur.text.replace(/^\n+|\s+$/g, "") : cur.text.replace(/\s+/g, " ").trim();
    if (text) blocks.push({ tag: cur.tag, text, ...(cur.id ? { id: cur.id } : {}) });
    else if (cur.id) ids.set(cur.id, blocks.length);
    cur = null;
  };
  const begin = (tag, id) => {
    flush();
    cur = { tag, text: "", id: id || "" };
  };
  for (const t of xmlTokens(xhtml)) {
    if (t.type === "open") {
      const n = local(t.name);
      if (skip) { if (n === skipName && !t.self) skip += 1; continue; }
      if (n === "title") { inTitle = !t.self; continue; }
      if (SKIP.has(n)) { if (!t.self) { skip = 1; skipName = n; } continue; }
      if (n === "img" || n === "image") {
        const src = resolvePath(chapterPath, t.attrs.src || t.attrs.href || t.attrs["xlink:href"] || "");
        if (src) { flush(); blocks.push({ tag: "img", src, alt: String(t.attrs.alt || "").trim(), text: "" }); }
        continue;
      }
      if (n === "br") { if (cur) cur.text += pre ? "\n" : " "; continue; }
      if (BLOCKS.has(n)) {
        if (t.self) continue;
        tagStack.push(n);
        if (n === "pre") pre += 1;
        begin(KEEP_TAG.has(n) ? n : (tagStack.slice().reverse().find((x) => KEEP_TAG.has(x)) || "p"), t.attrs.id);
        continue;
      }
      if (t.attrs.id && cur && !cur.text.trim()) cur.id = cur.id || t.attrs.id;
      else if (t.attrs.id) ids.set(t.attrs.id, blocks.length + (cur && cur.text.trim() ? 1 : 0));
    } else if (t.type === "close") {
      const n = local(t.name);
      if (skip) { if (n === skipName) skip -= 1; continue; }
      if (n === "title") { inTitle = false; continue; }
      if (BLOCKS.has(n)) {
        flush();
        const at = tagStack.lastIndexOf(n);
        if (at >= 0) tagStack.splice(at);
        if (n === "pre") pre = Math.max(0, pre - 1);
      }
    } else {
      if (skip) continue;
      const text = t.raw ? t.text : decodeEntities(t.text);
      if (inTitle) { title += text; continue; }
      if (!cur) {
        if (!text.trim()) continue;
        cur = { tag: tagStack.slice().reverse().find((x) => KEEP_TAG.has(x)) || "p", text: "", id: "" };
      }
      cur.text += text;
    }
  }
  flush();
  let text = "";
  let at = 0;
  for (const b of blocks) {
    if (b.tag === "img") continue;
    if (text) { text += "\n\n"; at += 2; }
    b.start = at;
    text += b.text;
    at += b.text.length;
    b.end = at;
  }
  for (const [id, index] of ids) {
    const b = blocks.slice(index).find((x) => x.tag !== "img");
    if (b && !b.id) b.id = id;
  }
  const heading = blocks.find((b) => /^h[1-3]$/.test(b.tag));
  return { blocks, text, title: (heading?.text || title).replace(/\s+/g, " ").trim().slice(0, 200) };
}

// ------------------------------------------------------------------ the book

const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

export async function parseEpubBytes(bytes, { limits } = {}) {
  const zip = unzipEpub(bytes, limits);
  const containerXml = await zip.text("META-INF/container.xml");
  let opfPath = containerXml ? parseContainer(containerXml) : "";
  if (!opfPath || !zip.has(opfPath)) opfPath = zip.names().find((n) => /\.opf$/i.test(n)) || "";
  if (!opfPath) throw new Error("epub-no-opf");
  const opf = parseOpf(await zip.text(opfPath), opfPath);
  if (!opf.chapters.length) throw new Error("epub-no-chapters");
  let toc = [];
  if (opf.navPath && zip.has(opf.navPath)) { try { toc = parseNavToc(await zip.text(opf.navPath), opf.navPath); } catch { toc = []; } }
  if (!toc.length && opf.ncxPath && zip.has(opf.ncxPath)) { try { toc = parseNcxToc(await zip.text(opf.ncxPath), opf.ncxPath); } catch { toc = []; } }
  const indexOfPath = new Map(opf.chapters.map((c, i) => [c.path, i]));
  // The nav document is often in the spine too; it is not a chapter worth reading.
  toc = toc.map((e) => ({ ...e, chapter: indexOfPath.has(e.path) ? indexOfPath.get(e.path) : -1 })).filter((e) => e.chapter >= 0);
  const tocTitle = new Map();
  for (const e of toc) if (!tocTitle.has(e.chapter) && e.title) tocTitle.set(e.chapter, e.title);
  const chapterCache = new Map();
  const chapter = (index) => {
    const i = Math.floor(Number(index));
    const c = opf.chapters[i];
    if (!c) return Promise.resolve(null);
    if (chapterCache.has(i)) return chapterCache.get(i);
    const job = zip.text(c.path).then((xml) => {
      const parsed = chapterBlocks(xml || "", c.path);
      return { index: i, href: c.href, path: c.path, title: tocTitle.get(i) || parsed.title || `Chapter ${i + 1}`, blocks: parsed.blocks, text: parsed.text };
    });
    chapterCache.set(i, job);
    job.catch(() => chapterCache.delete(i));
    return job;
  };
  const image = async (path) => {
    const ext = String(path).split(".").pop().toLowerCase();
    const type = IMAGE_TYPES[ext] || [...opf.manifest.values()].find((m) => m.path === path)?.type || "";
    if (!/^image\//.test(type)) return null;
    const data = await zip.read(path, (limits && limits.image) || EPUB_LIMITS.image);
    return data ? { bytes: data, type } : null;
  };
  const spine = opf.chapters.map((c, i) => ({ index: i, href: c.href, path: c.path, title: tocTitle.get(i) || "" }));
  if (!toc.length) toc = spine.map((c) => ({ title: c.title || `Chapter ${c.index + 1}`, href: c.href, path: c.path, fragment: "", depth: 0, chapter: c.index }));
  return {
    title: opf.title,
    creator: opf.creator,
    language: opf.language,
    opfPath,
    coverPath: opf.coverPath,
    spine,
    toc,
    chapter,
    image,
    chapterIndexOf: (href) => {
      const path = resolvePath(opfPath, href);
      if (indexOfPath.has(path)) return indexOfPath.get(path);
      const hit = opf.chapters.findIndex((c) => c.href === href || c.path === href);
      return hit;
    },
  };
}

// The chapter a stored highlight points at: its href when the spine still has it, else its chapter number.
export function chapterForHighlight(book, hl) {
  if (!book || !hl) return 0;
  const byHref = hl.href ? book.spine.findIndex((c) => c.href === hl.href || c.path === hl.href) : -1;
  if (byHref >= 0) return byHref;
  return Math.min(Math.max(0, hl.chapter || 0), Math.max(0, book.spine.length - 1));
}
