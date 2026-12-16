// HEP-13: the EPUB reading pane. One book beside the board, docked where the PDF reader docks (it takes the same
// root classes, so the bar, legend and dock make room the same way). Bytes are read only when the book is opened.
// Chapters render as text blocks (textContent only, never parsed markup); pictures are blob: URLs revoked on close.
// Listeners live on the pane and its own nodes only; dispose leaves no .pxd-epub node.

import {
  EPUB_COLORS,
  chapterForHighlight,
  locateHighlightInChapter,
  parseEpubBytes,
  readEpubHighlights,
  writeEpubHighlight,
} from "../model/epub.js";
import { fillCardDrag } from "../model/read-drawer-model.js";
import { KIND_LABEL, highlightAtPoint, layerRuns, layoutSignal, paintEdges, paintRuns, rectsOfHighlight, textOffset, watchSize } from "./mark-layout.js";
import { isProxyableUrl } from "../host/image-index.js";
import { MARGIN_PANE_EXTRA, createTextMargin } from "./text-margin.js";

export const EPUB_FONT_KEY = "pxd-epub-font";
const FONT_MIN = 12;
const FONT_MAX = 28;
const FONT_STEP = 2;
const FONT_DEFAULT = 16;
const FLASH_MS = 1600;
const PANE_W = 400;

const isRoamUpload = (url) => /firebasestorage\.googleapis\.com|firescript-577a2\.appspot\.com/i.test(String(url || ""));

async function asBytes(got) {
  if (!got) return null;
  if (got instanceof Uint8Array) return got;
  if (got instanceof ArrayBuffer) return new Uint8Array(got);
  if (typeof got.arrayBuffer === "function") return new Uint8Array(await got.arrayBuffer());
  return null;
}

// The book's bytes: the graph's own file reader for uploads (encrypted graphs decrypt only there), a plain fetch,
// then Roam's CORS proxy for a public URL. null when none of them answers: the pane then offers a file picker.
export async function loadEpubBytes(source, { host = null, fetch: fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const url = String(source?.url || "").trim();
  if (!url) return null;
  if ((source?.encrypted || isRoamUpload(url)) && host?.canGetFile?.()) {
    try {
      const got = await asBytes(await host.getFile(url));
      if (got?.length) return got;
    } catch { /* try fetch */ }
  }
  if (typeof fetchImpl === "function") {
    try {
      const res = await fetchImpl(url);
      if (res?.ok) {
        const got = await asBytes(res);
        if (got?.length) return got;
      }
    } catch { /* CORS: try the proxy */ }
    let proxy = "";
    try { proxy = host?.corsProxyUrl?.() || ""; } catch { proxy = ""; }
    if (proxy && isProxyableUrl(url)) {
      try {
        const res = await fetchImpl(`${proxy}/${url}`, { mode: "cors" });
        if (res?.ok) {
          const got = await asBytes(res);
          if (got?.length) return got;
        }
      } catch { /* picker */ }
    }
  }
  return null;
}

export function clampFont(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return FONT_DEFAULT;
  return Math.min(FONT_MAX, Math.max(FONT_MIN, v));
}

// Block-relative runs of one block's text; each lists the highlights over it (see layerRuns).
export function blockRuns(block, marks) {
  return layerRuns(block.text, (marks || []).map((m) => ({ ...m, start: m.start - block.start, end: m.end - block.start })));
}

export function createEpubPane({
  doc = globalThis.document,
  root,
  host = null,
  storage = globalThis.localStorage,
  fetch: fetchImpl = globalThis.fetch?.bind(globalThis),
  urls = globalThis.URL,
  onClose = null,
  onPlace = null,
  onHighlightsChange = null,
  onPrint = null,
  toast = null,
  margin = null,
} = {}) {
  const win = doc?.defaultView || globalThis;
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const button = (cls, parent, text, label, tip) => {
    const b = el("button", `pxd-epub__btn ${cls} pxd-chrome`, parent);
    b.type = "button";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    if (tip) b.setAttribute("data-tip", tip);
    return b;
  };
  const say = (message) => { try { toast?.(message); } catch { /* host */ } };

  const pane = el("aside", "pxd-read pxd-epub");
  pane.setAttribute("role", "complementary");
  pane.setAttribute("aria-label", "EPUB reader");
  pane.tabIndex = -1;
  const head = el("div", "pxd-epub__head", pane);
  const tocBtn = button("pxd-epub__tocbtn", head, "☰", "Contents", "epub.toc");
  tocBtn.setAttribute("aria-pressed", "false");
  const titleNode = el("div", "pxd-epub__title", head);
  const prevBtn = button("pxd-epub__prev", head, "‹", "Previous chapter", "epub.prev");
  const nextBtn = button("pxd-epub__next", head, "›", "Next chapter", "epub.next");
  const smallerBtn = button("pxd-epub__smaller", head, "A−", "Smaller text", "epub.smaller");
  const biggerBtn = button("pxd-epub__bigger", head, "A+", "Bigger text", "epub.bigger");
  const hlBtn = button("pxd-epub__hlbtn", head, "", "Highlights", "epub.highlights");
  hlBtn.setAttribute("aria-pressed", "false");
  el("span", "pxd-epub__hicon", hlBtn).textContent = "✎";
  const countNode = el("span", "pxd-epub__count", hlBtn);
  // MN-12: print the open chapter for markup.
  const printBtn = button("pxd-epub__print", head, "⎙", "Print for markup…", "epub.print");
  printBtn.hidden = typeof onPrint !== "function";
  const closeBtn = button("pxd-epub__close", head, "✕", "Close", "epub.close");
  const tocDrawer = el("nav", "pxd-epub__toc", pane);
  tocDrawer.setAttribute("aria-label", "Contents");
  tocDrawer.hidden = true;
  const hlDrawer = el("div", "pxd-epub__drawer", pane);
  hlDrawer.setAttribute("aria-label", "Highlights");
  hlDrawer.hidden = true;
  const chapterHead = el("div", "pxd-epub__chapter", pane);
  const stage = el("div", "pxd-epub__stage", pane);
  const status = el("div", "pxd-epub__status", pane);
  status.setAttribute("aria-live", "polite");
  const bar = el("div", "pxd-epub__bar", pane);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Highlight");
  bar.hidden = true;
  const swatches = el("div", "pxd-epub__swatches", bar);
  for (const c of EPUB_COLORS) {
    const s = button(`pxd-epub__swatch pxd-epub__swatch--${c}`, swatches, "", `Highlight colour ${c}`, "epub.color");
    s.setAttribute("data-color", c);
    s.setAttribute("aria-pressed", c === "yellow" ? "true" : "false");
  }
  const noteInput = el("input", "pxd-epub__note", bar);
  noteInput.type = "text";
  noteInput.setAttribute("placeholder", "Note (optional)");
  noteInput.setAttribute("aria-label", "Note");
  const markBtn = button("pxd-epub__mark-btn", bar, "Highlight", "Highlight", "epub.mark");
  const underBtn = button("pxd-epub__underline", bar, "Underline", "Underline", "epub.underline");
  const edgeBtn = button("pxd-epub__barmark", bar, "Bar", "Bar beside the lines", "epub.bar");
  const markPlaceBtn = button("pxd-epub__mark-place", bar, "Highlight & add to board", "Highlight and add to board", "epub.mark-place");
  // MN-9: a highlight with a real margin note beside it (shown only when the margin is there).
  const noteBtn = button("pxd-epub__notebtn", bar, "Note", "Highlight and open a margin note", "epub.note");
  noteBtn.hidden = true;

  let openFlag = false;
  let disposed = false;
  let book = null;
  let current = { epubUid: "", cardUid: "", source: null };
  let chapterIdx = 0;
  let chapter = null;
  let highlights = [];
  let pending = null;
  let color = "yellow";
  let font = FONT_DEFAULT;
  let gen = 0;
  let flow = null; // the chapter's text box; the bar marks sit in its margin
  let offSize = () => {};
  const blobUrls = new Set();
  const timers = new Set();
  const listeners = [];
  try { font = clampFont(storage?.getItem?.(EPUB_FONT_KEY) ?? FONT_DEFAULT); } catch { font = FONT_DEFAULT; }

  const listen = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    listeners.push(() => node.removeEventListener(type, fn, opts));
  };
  const later = (fn, ms) => {
    const t = win.setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };
  const blobUrl = (bytes, type) => {
    if (!urls || typeof urls.createObjectURL !== "function" || typeof Blob !== "function") return "";
    try {
      const u = urls.createObjectURL(new Blob([bytes], { type }));
      blobUrls.add(u);
      return u;
    } catch { return ""; }
  };
  const revokeAll = () => {
    for (const u of blobUrls) { try { urls.revokeObjectURL(u); } catch { /* gone */ } }
    blobUrls.clear();
  };
  const setStatus = (text, kind = "") => {
    status.textContent = text || "";
    status.hidden = !text;
    status.setAttribute("data-kind", kind);
  };
  const applyFont = () => {
    try { stage.style.setProperty("--pxd-epub-font", `${font}px`); } catch { /* stub */ }
    smallerBtn.disabled = font <= FONT_MIN;
    biggerBtn.disabled = font >= FONT_MAX;
  };
  applyFont();

  // ---------------------------------------------------------------- chapter

  const chapterMarks = () => {
    if (!chapter || !book) return [];
    const out = [];
    for (const hl of highlights) {
      if (chapterForHighlight(book, hl) !== chapterIdx) continue;
      const at = locateHighlightInChapter(chapter.text, hl);
      if (at) out.push({ start: at.start, end: at.end, uid: hl.uid, color: hl.color, ...(hl.mark ? { mark: hl.mark } : {}) });
    }
    return out;
  };

  const layout = layoutSignal();
  const relayout = () => { paintEdges(doc, flow, "pxd-epub__edge"); layout.notify(); };

  // MN-9: margin notes beside the chapter. Only this chapter's highlights are read; the column lives in the
  // chapter's text box, which each chapter paint makes again.
  let wideMargin = false;
  const paneWidth = () => PANE_W + (wideMargin ? MARGIN_PANE_EXTRA : 0);
  const textMargin = createTextMargin({
    doc,
    margin,
    pane: () => pane,
    scroller: () => (openFlag ? stage : null),
    text: () => (openFlag ? flow : null),
    slotSelector: "[data-start]",
    onLayout: layout.on,
    highlightAt: (x, y) => highlightAtPoint(stage, openFlag ? flow : null, "pxd-epub__mark", "pxd-epub__edge", x, y),
    jump: (uid) => flash(uid),
    reveal: (uid) => jumpTo(uid),
    setWide: (on) => {
      wideMargin = on;
      pane.style.width = `${paneWidth()}px`;
      if (!openFlag) return;
      try { root?.style?.setProperty?.("--pxd-read-w", `${paneWidth()}px`); } catch { /* stub */ }
    },
    toast: say,
  });
  const marginAnchors = (marks) => {
    const firstAt = new Map();
    for (const m of marks) if (m.uid && !firstAt.has(m.uid)) firstAt.set(m.uid, m.start);
    const byUid = new Map(highlights.map((h) => [h.uid, h]));
    return [...firstAt].sort((a, b) => a[1] - b[1]).map(([uid]) => ({ uid, color: byUid.get(uid)?.color || "yellow", text: byUid.get(uid)?.quote || "" }));
  };

  const paintChapter = () => {
    stage.replaceChildren();
    offSize();
    offSize = () => {};
    flow = null;
    if (!chapter) { textMargin.setAnchors([]); layout.notify(); return; }
    flow = el("div", "pxd-epub__flow", stage);
    chapterHead.textContent = chapter.title || "";
    const marks = chapterMarks();
    for (const b of chapter.blocks) {
      if (b.tag === "img") {
        const fig = el("figure", "pxd-epub__fig", flow);
        const img = el("img", "pxd-epub__img", fig);
        img.setAttribute("alt", b.alt || "");
        img.setAttribute("data-src", b.src);
        const mine = gen;
        void book.image(b.src).then((pic) => {
          if (mine !== gen || disposed || !pic) return;
          const u = blobUrl(pic.bytes, pic.type);
          if (u) img.setAttribute("src", u);
        }).catch(() => {});
        continue;
      }
      const tag = /^h[1-6]$/.test(b.tag) ? b.tag : b.tag === "blockquote" ? "blockquote" : b.tag === "pre" ? "pre" : "p";
      const node = el(tag, `pxd-epub__block pxd-epub__block--${b.tag}`, flow);
      node.setAttribute("data-start", String(b.start));
      if (b.id) node.setAttribute("data-anchor", b.id);
      paintRuns(doc, node, blockRuns(b, marks), "pxd-epub__mark");
    }
    textMargin.setAnchors(marginAnchors(marks));
    relayout();
    offSize = watchSize(win, [flow, stage], relayout);
    prevBtn.disabled = chapterIdx <= 0;
    nextBtn.disabled = !book || chapterIdx >= book.spine.length - 1;
    paintToc();
  };

  const showChapter = async (index) => {
    if (!book) return false;
    const i = Math.min(Math.max(0, Math.floor(Number(index) || 0)), book.spine.length - 1);
    const mine = ++gen;
    hideBar();
    let next = null;
    try { next = await book.chapter(i); } catch { next = null; }
    if (mine !== gen || disposed) return false;
    if (!next) { setStatus("This chapter could not be read.", "error"); return false; }
    revokeAll();
    chapterIdx = i;
    chapter = next;
    setStatus("");
    paintChapter();
    try { stage.scrollTop = 0; } catch { /* stub */ }
    return true;
  };

  // ---------------------------------------------------------------- drawers

  const paintToc = () => {
    tocDrawer.replaceChildren();
    if (!book) return;
    for (const entry of book.toc) {
      const row = el("button", "pxd-epub__tocrow pxd-chrome", tocDrawer);
      row.type = "button";
      row.textContent = entry.title || `Chapter ${entry.chapter + 1}`;
      row.setAttribute("data-chapter", String(entry.chapter));
      if (entry.fragment) row.setAttribute("data-anchor", entry.fragment);
      row.style.paddingLeft = `${8 + 12 * Math.min(4, entry.depth || 0)}px`;
      if (entry.chapter === chapterIdx) row.classList.add("pxd-epub__tocrow--active");
      row.setAttribute("aria-current", entry.chapter === chapterIdx ? "true" : "false");
    }
  };

  const titleOfChapter = (i) => book?.toc.find((e) => e.chapter === i)?.title || book?.spine[i]?.title || `Chapter ${i + 1}`;

  const paintHighlights = () => {
    hlDrawer.replaceChildren();
    countNode.textContent = highlights.length ? String(highlights.length) : "";
    countNode.hidden = !highlights.length;
    if (!highlights.length) {
      el("div", "pxd-epub__empty", hlDrawer).textContent = "Select text in the book to highlight it.";
      return;
    }
    for (const hl of highlights) {
      const row = el("div", `pxd-epub__hlrow pxd-epub__hlrow--${hl.color}`, hlDrawer);
      row.setAttribute("data-uid", hl.uid);
      row.draggable = true;
      row.setAttribute("draggable", "true");
      const jump = el("button", "pxd-epub__hljump pxd-chrome", row);
      jump.type = "button";
      jump.setAttribute("data-tip", "epub.jump");
      el("span", "pxd-epub__hlchap", jump).textContent = hl.chapterTitle || titleOfChapter(chapterForHighlight(book, hl));
      el("span", "pxd-epub__hlquote", jump).textContent = hl.quote;
      el("span", "pxd-epub__hlkind", jump).textContent = KIND_LABEL[hl.mark || "highlight"];
      const add = button("pxd-epub__hladd", row, "Add to board", "Add to board", "epub.add");
      add.setAttribute("data-uid", hl.uid);
    }
  };

  const refreshHighlights = () => {
    highlights = current.epubUid ? readEpubHighlights(host, current.epubUid) : [];
    paintHighlights();
    if (chapter) paintChapter();
    try { onHighlightsChange?.({ epubUid: current.epubUid, cardUid: current.cardUid, count: highlights.length }); } catch { /* host */ }
    return highlights;
  };

  const toggle = (drawer, btn, other, otherBtn) => {
    const on = drawer.hidden;
    drawer.hidden = !on;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    if (on) { other.hidden = true; otherBtn.setAttribute("aria-pressed", "false"); }
  };

  // ---------------------------------------------------------------- jump + flash

  const flash = (uid) => {
    const marks = stage.querySelectorAll(`[data-uid="${uid}"]`);
    const list = [...marks].filter((m) => m.classList.contains("pxd-epub__mark"));
    if (!list.length) return false;
    for (const m of list) m.classList.add("pxd-epub__mark--flash");
    try { list[0].scrollIntoView?.({ block: "center", behavior: "smooth" }); } catch { /* stub */ }
    later(() => { for (const m of list) m.classList.remove("pxd-epub__mark--flash"); }, FLASH_MS);
    return true;
  };

  const jumpTo = async (uid) => {
    const hl = highlights.find((h) => h.uid === uid);
    if (!hl || !book) return false;
    const want = chapterForHighlight(book, hl);
    if (want !== chapterIdx || !chapter) { if (!(await showChapter(want))) return false; }
    const ok = flash(uid);
    if (!ok) say("That passage was not found in the chapter. The book may have changed.");
    return ok;
  };

  // ---------------------------------------------------------------- selection -> highlight

  const blockOf = (node) => {
    const elNode = node?.nodeType === 3 ? node.parentElement : node;
    return elNode?.closest?.("[data-start]") || null;
  };
  const chapterOffset = (node, off) => {
    const b = blockOf(node);
    if (!b || !stage.contains(b)) return null;
    const within = textOffset(b, node, off);
    return within == null ? null : Number(b.getAttribute("data-start")) + within;
  };

  function hideBar() {
    pending = null;
    bar.hidden = true;
    noteInput.value = "";
  }

  const readSelection = () => {
    const sel = doc.getSelection?.() || win.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const a = chapterOffset(range.startContainer, range.startOffset);
    const b = chapterOffset(range.endContainer, range.endOffset);
    if (a == null || b == null) return null;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (end - start < 1) return null;
    let rect = null;
    try { rect = range.getBoundingClientRect(); } catch { rect = null; }
    return { start, end, rect };
  };

  const showBarFor = (range) => {
    if (!chapter || !range) { hideBar(); return; }
    const text = chapter.text.slice(range.start, range.end).trim();
    if (!text) { hideBar(); return; }
    pending = { start: range.start, end: range.end };
    bar.hidden = false;
    noteBtn.hidden = !textMargin.available();
    const paneBox = pane.getBoundingClientRect?.() || { left: 0, top: 0 };
    if (range.rect) {
      bar.style.top = `${Math.max(0, range.rect.bottom - paneBox.top + 6)}px`;
      bar.style.left = `${Math.max(8, range.rect.left - paneBox.left)}px`;
    }
  };

  // keepNote: the note child is made even when empty; then returns { uid, noteUid } (MFA-2).
  const highlightRange = async (start, end, { color: c = color, mark = "", note = "", place = false, keepNote = false } = {}) => {
    if (!chapter || !current.epubUid) return "";
    const s = Math.max(0, Math.min(start, end));
    const e = Math.min(chapter.text.length, Math.max(start, end));
    const raw = chapter.text.slice(s, e);
    const lead = raw.length - raw.trimStart().length;
    const quote = raw.trim();
    if (!quote) return "";
    const spine = book.spine[chapterIdx];
    let uid = "";
    let noteUid = "";
    try {
      const got = await writeEpubHighlight(host, {
        epubUid: current.epubUid,
        chapterIndex: chapterIdx,
        chapterTitle: titleOfChapter(chapterIdx),
        href: spine?.href || "",
        quote,
        offset: s + lead,
        length: quote.length,
        color: c,
        mark,
        note,
        keepNote,
      }, { detail: true });
      uid = got?.uid || "";
      noteUid = got?.noteUid || "";
    } catch { uid = ""; }
    hideBar();
    try { doc.getSelection?.()?.removeAllRanges?.(); } catch { /* no selection */ }
    if (!uid) { say(keepNote ? "The margin note could not be made." : "The highlight could not be saved."); return keepNote ? null : ""; }
    refreshHighlights();
    if (place) { try { onPlace?.(uid); } catch { /* host */ } }
    return keepNote ? { uid, noteUid } : uid;
  };

  // MN-9: highlights the range with a margin note under it and focuses the note's box. MFA-2: the note is the
  // highlight's child in the highlight's own write, so one press is one undo step.
  const noteFromRange = async (start, end, text = "") => {
    if (!textMargin.available()) return null;
    const got = await highlightRange(start, end, { color, note: text, keepNote: true });
    if (!got?.uid || !got.noteUid) return null;
    await textMargin.showNote(got.noteUid);
    return got.noteUid;
  };

  // ---------------------------------------------------------------- events (all on the pane)

  const onClick = (event) => {
    const t = event.target;
    const btn = t?.closest?.("button");
    if (!btn || !pane.contains(btn)) {
      const mark = t?.closest?.(".pxd-epub__mark") || t?.closest?.(".pxd-epub__edge");
      if (mark) flash(mark.getAttribute("data-uid"));
      return;
    }
    if (btn === closeBtn) { api.close(); return; }
    if (btn === printBtn) { if (book) onPrint?.({ epubUid: current.epubUid, cardUid: current.cardUid, chapterIndex: chapterIdx, book, highlights: highlights.slice() }); return; }
    if (btn === prevBtn) { void showChapter(chapterIdx - 1); return; }
    if (btn === nextBtn) { void showChapter(chapterIdx + 1); return; }
    if (btn === tocBtn) { toggle(tocDrawer, tocBtn, hlDrawer, hlBtn); return; }
    if (btn === hlBtn) { toggle(hlDrawer, hlBtn, tocDrawer, tocBtn); return; }
    if (btn === smallerBtn || btn === biggerBtn) {
      font = clampFont(font + (btn === biggerBtn ? FONT_STEP : -FONT_STEP));
      try { storage?.setItem?.(EPUB_FONT_KEY, String(font)); } catch { /* private mode */ }
      applyFont();
      return;
    }
    if (btn.classList.contains("pxd-epub__swatch")) {
      color = btn.getAttribute("data-color") || "yellow";
      for (const s of swatches.querySelectorAll(".pxd-epub__swatch")) s.setAttribute("aria-pressed", s === btn ? "true" : "false");
      return;
    }
    if (btn === noteBtn) {
      if (pending) void noteFromRange(pending.start, pending.end, noteInput.value);
      return;
    }
    if (btn === markBtn || btn === markPlaceBtn || btn === underBtn || btn === edgeBtn) {
      const kind = btn === underBtn ? "underline" : btn === edgeBtn ? "bar" : "";
      if (pending) void highlightRange(pending.start, pending.end, { color, mark: kind, note: noteInput.value, place: btn === markPlaceBtn });
      return;
    }
    if (btn.classList.contains("pxd-epub__tocrow")) {
      void showChapter(Number(btn.getAttribute("data-chapter")));
      tocDrawer.hidden = true;
      tocBtn.setAttribute("aria-pressed", "false");
      return;
    }
    if (btn.classList.contains("pxd-epub__hladd")) { try { onPlace?.(btn.getAttribute("data-uid")); } catch { /* host */ } return; }
    if (btn.classList.contains("pxd-epub__hljump")) {
      const uid = btn.closest(".pxd-epub__hlrow")?.getAttribute("data-uid");
      if (uid) void jumpTo(uid);
    }
  };
  const onPointerUp = (event) => {
    if (!stage.contains(event.target)) return;
    later(() => { if (!disposed && openFlag) showBarFor(readSelection()); }, 0);
  };
  const onKey = (event) => {
    // Keys in a margin note (Roam's editor, the kit's buttons) are the note's: Escape there must not close the pane.
    if (event.target?.closest?.(".mgn-root")) return;
    if (event.key === "Escape") {
      event.stopPropagation?.();
      api.escape();
      return;
    }
    if (event.key === "Enter" && event.target === noteInput && pending) {
      event.preventDefault?.();
      void highlightRange(pending.start, pending.end, { color, note: noteInput.value });
    }
  };
  const onDragStart = (event) => {
    const row = event.target?.closest?.(".pxd-epub__hlrow");
    if (!row) return;
    if (!fillCardDrag(event.dataTransfer, row.getAttribute("data-uid") || "")) event.preventDefault?.();
  };
  const onFile = async (event) => {
    const file = event.target?.files?.[0];
    if (!file) return;
    const bytes = await asBytes(file);
    if (!bytes || !(await load(bytes))) return;
    const wantHl = pendingHighlightUid;
    pendingHighlightUid = "";
    if (wantHl) {
      if (!highlights.some((h) => h.uid === wantHl)) refreshHighlights();
      if (await jumpTo(wantHl)) {
        try { pane.focus?.({ preventScroll: true }); } catch { /* stub */ }
        return;
      }
    }
    if (!chapter) await showChapter(0);
    try { pane.focus?.({ preventScroll: true }); } catch { /* stub */ }
  };

  // ---------------------------------------------------------------- open / close

  let pendingHighlightUid = "";
  const pickFile = (highlightUid = "") => {
    pendingHighlightUid = String(highlightUid || "");
    setStatus("This book could not be downloaded here. Choose the .epub file to read it.", "pick");
    const input = el("input", "pxd-epub__file", status);
    input.type = "file";
    input.setAttribute("accept", ".epub,application/epub+zip");
    input.setAttribute("aria-label", "Choose the EPUB file");
    input.addEventListener("change", onFile);
  };

  async function load(bytes) {
    const mine = ++gen;
    let next = null;
    try { next = await parseEpubBytes(bytes); } catch (err) {
      if (mine === gen && !disposed) setStatus(`This file is not a readable EPUB (${String(err?.message || err).replace(/^epub-/, "")}).`, "error");
      return false;
    }
    if (mine !== gen || disposed) return false;
    book = next;
    titleNode.textContent = book.title || current.source?.title || "Book";
    setStatus("");
    refreshHighlights();
    return true;
  }

  const api = {
    element: () => pane,
    isOpen: () => openFlag,
    // True when `el` is inside the margin kit's own UI (a note, the label editor, a kit popover). Start code asks here
    // and never names a kit class itself: a kit class spelled in start code keeps the kit's rules in the start sheet.
    inMargin: (el) => Boolean(el?.closest?.(".mgn-root")),
    epubUid: () => current.epubUid,
    cardUid: () => current.cardUid,
    chapterIndex: () => chapterIdx,
    chapterText: () => chapter?.text || "",
    book: () => book,
    highlights: () => highlights.slice(),
    blobCount: () => blobUrls.size,
    showChapter,
    jumpTo,
    highlightRects: (uid) => rectsOfHighlight(openFlag ? pane : null, flow, "pxd-epub__mark", uid),
    highlightAt: (x, y) => highlightAtPoint(stage, openFlag ? flow : null, "pxd-epub__mark", "pxd-epub__edge", x, y),
    onLayout: layout.on,
    highlightRange,
    noteFromRange,
    margin: textMargin,
    refreshHighlights,
    showBarFor,
    pending: () => pending,
    // Escape: the open highlight bar first, then the pane.
    escape() {
      if (!bar.hidden) { hideBar(); return true; }
      api.close();
      return true;
    },
    // detail: { epubUid, cardUid, source: { url, title, encrypted }, highlightUid?, bytes? }
    async open(detail = {}) {
      if (disposed || !root) return false;
      const epubUid = String(detail.epubUid || "");
      if (!epubUid) return false;
      if (!openFlag) {
        root.append(pane);
        root.classList?.toggle("pxd-root--read", true);
        try { root.style?.setProperty?.("--pxd-read-w", `${paneWidth()}px`); } catch { /* stub */ }
        pane.style.width = `${paneWidth()}px`;
        openFlag = true;
      }
      const same = book && current.epubUid === epubUid;
      current = { epubUid, cardUid: String(detail.cardUid || ""), source: detail.source || current.source };
      if (!same) {
        book = null;
        chapter = null;
        highlights = [];
        revokeAll();
        stage.replaceChildren();
        offSize();
        offSize = () => {};
        flow = null;
        layout.notify();
        tocDrawer.replaceChildren();
        hlDrawer.replaceChildren();
        titleNode.textContent = current.source?.title || "Book";
        chapterHead.textContent = "";
        setStatus("Opening the book…", "loading");
        const bytes = detail.bytes || await loadEpubBytes(current.source, { host, fetch: fetchImpl });
        if (disposed || current.epubUid !== epubUid) return false;
        if (!bytes) { pickFile(detail.highlightUid); return false; }
        pendingHighlightUid = "";
        if (!(await load(bytes))) return false;
      } else refreshHighlights();
      if (detail.highlightUid) {
        if (!highlights.some((h) => h.uid === detail.highlightUid)) refreshHighlights();
        if (await jumpTo(detail.highlightUid)) return true;
      }
      if (!chapter) await showChapter(0);
      try { pane.focus?.({ preventScroll: true }); } catch { /* stub */ }
      return true;
    },
    close({ notify = true } = {}) {
      if (!openFlag) return;
      openFlag = false;
      gen += 1;
      hideBar();
      for (const t of timers) { try { win.clearTimeout(t); } catch { /* gone */ } }
      timers.clear();
      revokeAll();
      offSize();
      offSize = () => {};
      flow = null;
      stage.replaceChildren();
      status.replaceChildren();
      book = null;
      chapter = null;
      highlights = [];
      current = { epubUid: "", cardUid: "", source: null };
      textMargin.setAnchors([]);
      pane.remove();
      // The PDF reader may share the root's reading classes; they go only when no reader is left.
      if (!root?.querySelector?.(".pxd-read")) {
        root?.classList?.remove("pxd-root--read", "pxd-root--read-stack");
        try { root?.style?.removeProperty?.("--pxd-read-w"); } catch { /* stub */ }
      }
      layout.notify();
      if (notify) { try { onClose?.(); } catch { /* host */ } }
    },
    dispose() {
      if (disposed) return;
      api.close({ notify: false });
      disposed = true;
      textMargin.dispose();
      layout.clear();
      for (const off of listeners.splice(0)) { try { off(); } catch { /* gone */ } }
      pane.replaceChildren();
    },
  };

  listen(pane, "click", onClick);
  listen(pane, "pointerup", onPointerUp);
  listen(pane, "keydown", onKey);
  listen(pane, "dragstart", onDragStart);
  return api;
}
