// HEP-14: the web reader beside the board. It shows a web card's stored readable text, fetches it only when asked,
// takes pasted article text when a site blocks reading, and turns a text selection into a highlight block under the
// card (one host.group, one undo). A highlight can be dragged onto the board or added there as a ((uid)) card with an
// arrow back to the page. The pane exists only after the first Read; close and dispose leave no node and no listener.

import { markFloat } from "./float-surface.js";
import { CARD_MIME } from "../model/drop.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER, READABLE_STEP, applyWebOps, boundParagraphs, displayText, isHeading, locateWebQuote, parseWebCardSource, planReadableWrite, planWebHighlight, readWebCardChildren, shownWords, webHighlightRecord } from "../model/web-card.js";
import { fetchReadable } from "../host/web-fetch.js";
import { EPUB_COLORS } from "../model/epub-source.js";
import { KIND_LABEL, highlightAtPoint, layerRuns, layoutSignal, paintEdges, paintRuns, rectsOfHighlight, textOffset, watchSize } from "./mark-layout.js";
import { MARGIN_PANE_EXTRA, createTextMargin } from "./text-margin.js";

const PANE_W = 380;
const TREE_LIMIT = 800; // the readable rows, the highlights and their notes
const FLASH_MS = 1600;

const squash = shownWords;

// Where each highlight's words sit in the paragraphs: [{ para, start, end, uid }], one row per paragraph the quote
// covers. Its stored position wins, then the nearest match, then (old rows) the first one; case ignored.
export function markRanges(paragraphs, highlights) {
  const out = [];
  for (const hl of highlights || []) {
    for (const r of locateWebQuote(paragraphs, hl?.quote, hl?.position || null)) {
      out.push({ ...r, uid: hl.uid || "", ...(hl.color ? { color: hl.color } : {}), ...(hl.mark ? { mark: hl.mark } : {}) });
    }
  }
  return out;
}

export function createWebReader({
  doc = globalThis.document,
  root,
  host,
  session = null,
  itemOf = () => null,
  rectOf = () => null,
  placeBeside = null,
  toast = () => {},
  fetchPage = fetchReadable,
  selection = null,
  win = null,
  onPrint = null,
  margin = null,
} = {}) {
  const view = win || doc?.defaultView || globalThis;
  let pane = null;
  let state = null; // { uid, source, info, phase, reason }
  let offs = [];
  let bar = null;
  let pending = null; // { text, at } of the selection the bar acts on
  let color = "yellow"; // the swatch chosen last
  let shown = READABLE_STEP; // article rows on screen, for the card in state
  let paintedUid = "";
  let flashTimer = 0;
  let offSize = () => {};
  let abort = null;
  let disposed = false;
  const placed = new Map(); // card uid -> highlight cards added this session (stacks them)
  // Optimistic overlay for writes that outpace a watched board's pull_watch echo; cleared once
  // pullTree returns the written uid (or on close/dispose).
  const pendingHl = new Map();
  const pendingReadable = new Map();

  const listen = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const button = (parent, cls, label, tip, run) => {
    const b = el("button", `pxd-web-pane__btn ${cls}`, parent, label);
    b.type = "button";
    b.setAttribute("data-tip", tip);
    b.setAttribute("aria-label", label);
    b._pxdRun = run;
    return b;
  };

  const cardString = (uid) => {
    const item = itemOf(uid);
    if (typeof item?.string === "string" && item.string.trim()) return item.string;
    try { return String(host?.blockString?.(uid) ?? ""); } catch { return ""; }
  };
  const kidsOf = (raw) => {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") return raw[":block/children"] || raw.children || null;
    return null;
  };
  const applyPending = (uid, info) => {
    let next = info;
    const rd = pendingReadable.get(uid);
    if (rd) {
      if (next.readableUid === rd.readableUid) pendingReadable.delete(uid);
      else next = { ...next, readableUid: rd.readableUid, imageUrl: rd.imageUrl || next.imageUrl, paragraphs: rd.paragraphs };
    }
    const hl = pendingHl.get(uid);
    if (hl) {
      const seen = new Set(next.highlights.map((h) => h.uid));
      const extras = [];
      for (const [hid, rec] of hl.items) {
        if (seen.has(hid)) hl.items.delete(hid);
        else extras.push(rec);
      }
      if (!hl.items.size && (!hl.highlightsUid || next.highlightsUid)) pendingHl.delete(uid);
      if (extras.length || (hl.highlightsUid && !next.highlightsUid)) {
        next = {
          ...next,
          highlightsUid: next.highlightsUid || hl.highlightsUid,
          highlights: extras.length ? [...next.highlights, ...extras] : next.highlights,
        };
      }
    }
    return next;
  };
  // Each highlight row's place (and later its look) sits in that block's props.
  const withRecords = (info) => ({
    ...info,
    highlights: info.highlights.map((h) => {
      if (h.position !== undefined) return h;
      let bag = null;
      try { bag = host?.blockProps?.(h.uid) || null; } catch { bag = null; }
      return { ...h, ...webHighlightRecord(bag?.props) };
    }),
  });
  const loadInfo = async (uid) => {
    let tree = null;
    try { tree = host?.pullTree?.(uid, 3, TREE_LIMIT); } catch { tree = null; }
    if (tree && typeof tree.then === "function") { try { tree = await tree; } catch { tree = null; } }
    const kids = kidsOf(tree) || itemOf(uid)?.content || [];
    return withRecords(applyPending(uid, readWebCardChildren(kids)));
  };

  const closeBar = () => {
    bar?.remove();
    bar = null;
    pending = null;
  };

  const pointIn = (body, node, off) => {
    const el = node?.nodeType === 3 ? node.parentElement : node;
    const block = el?.closest?.("[data-para]");
    if (!block || !body.contains(block)) return null;
    const offset = textOffset(block, node, off);
    return offset == null ? null : { para: Number(block.getAttribute("data-para")), offset };
  };

  const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement || null);
  // Margin content in the text column: an inline note's wrap (its tag, its body, its chips) or a lone tag.
  const inMargin = (node) => {
    const el = elementOf(node);
    return Boolean(el?.closest?.(".mgn-root") || el?.closest?.(".pxd-mgn-tag"));
  };
  const crossesMargin = (body, range) => {
    for (const m of body.querySelectorAll?.(".mgn-root") || []) {
      try { if (range.intersectsNode?.(m)) return true; } catch { /* a range that is gone */ }
    }
    return false;
  };
  // MFA-3: the article's own words between two points ({ para, offset } in the shown paragraphs), joined as
  // locateWebQuote joins paragraphs. Inline notes sit between paragraphs, so none of their words get in.
  const articleText = (from, to) => {
    const paras = state?.info?.paragraphs;
    if (!from || !to || !Array.isArray(paras)) return null;
    let a = from;
    let b = to;
    if (b.para < a.para || (b.para === a.para && b.offset < a.offset)) [a, b] = [b, a];
    const parts = [];
    for (let i = a.para; i <= b.para && i < paras.length; i += 1) {
      const words = displayText(paras[i]);
      parts.push(words.slice(i === a.para ? a.offset : 0, i === b.para ? b.offset : words.length));
    }
    return parts.join(" ");
  };

  const readSelection = () => {
    if (typeof selection === "function") return selection();
    const sel = view?.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const node = elementOf(sel.anchorNode);
    const body = pane?.querySelector(".pxd-web-pane__text");
    if (!body || !node || !body.contains(node)) return null;
    // Words selected in a margin note are the note's, not the article's: a selection that starts or ends in one is
    // not a highlight.
    if (inMargin(sel.anchorNode) || inMargin(sel.focusNode)) return null;
    let rect = null;
    let at = null;
    let end = null;
    let range = null;
    try {
      range = sel.getRangeAt(0);
      rect = range.getBoundingClientRect?.() || null;
      at = pointIn(body, range.startContainer, range.startOffset);
      end = pointIn(body, range.endContainer, range.endOffset);
    } catch { /* a range that is gone */ }
    if (range && (inMargin(range.startContainer) || inMargin(range.endContainer))) return null;
    let raw = articleText(at, end);
    if (raw == null) {
      // An end outside the paragraphs: the selection's own text, unless it runs over a note.
      if (range && crossesMargin(body, range)) return null;
      raw = sel.toString();
    }
    const text = squash(raw);
    if (!text) return null;
    return { text, rect, at };
  };

  const showBar = (picked) => {
    closeBar();
    if (!pane || !state || !picked?.text) return null;
    pending = { text: squash(picked.text), at: picked.at || null };
    bar = el("div", "pxd-web-pane__bar", pane);
    bar.setAttribute("role", "toolbar");
    const swatches = el("div", "pxd-web-pane__swatches", bar);
    for (const c of EPUB_COLORS) {
      const s = button(swatches, `pxd-web-pane__swatch pxd-web-pane__swatch--${c}`, "", "web.color", () => {
        color = c;
        for (const other of swatches.querySelectorAll(".pxd-web-pane__swatch")) other.setAttribute("aria-pressed", other === s ? "true" : "false");
      });
      s.setAttribute("aria-label", `Highlight colour ${c}`);
      s.setAttribute("aria-pressed", c === color ? "true" : "false");
    }
    const note = el("input", "pxd-web-pane__note", null);
    note.setAttribute("placeholder", "Note (optional)");
    note.setAttribute("aria-label", "Note");
    button(bar, "pxd-web-pane__hl", "Highlight", "web.highlight", () => highlight({ quote: pending?.text, at: pending?.at, color, note: note.value }));
    button(bar, "pxd-web-pane__underline", "Underline", "web.underline", () => highlight({ quote: pending?.text, at: pending?.at, color, mark: "underline", note: note.value }));
    button(bar, "pxd-web-pane__barmark", "Bar", "web.bar", () => highlight({ quote: pending?.text, at: pending?.at, color, mark: "bar", note: note.value }));
    button(bar, "pxd-web-pane__hl-add", "Highlight & add to board", "web.highlightAdd", () => highlight({ quote: pending?.text, at: pending?.at, color, note: note.value, addToBoard: true }));
    // MN-9: a highlight with a real margin note beside it, open for typing (the one-line note above stays).
    if (textMargin.available()) button(bar, "pxd-web-pane__notebtn", "Note", "web.note", () => { void noteFromSelection(note.value); });
    bar.append(note);
    const paneBox = pane.getBoundingClientRect?.();
    if (picked.rect && paneBox) {
      bar.style.top = `${Math.max(48, Math.round(picked.rect.bottom - paneBox.top + 6))}px`;
    }
    return bar;
  };

  // The bar kind is drawn beside the lines, so it is placed again whenever the text is laid out again.
  const layout = layoutSignal();
  const relayout = (text) => { paintEdges(doc, text, "pxd-web-pane__edge"); layout.notify(); };
  const textBox = () => pane?.querySelector(".pxd-web-pane__text") || null;

  // MN-9: margin notes beside the article. The column lives in the text box, which each paint makes again.
  let liveScroll = null;
  let liveText = null;
  let hlPlace = new Map(); // highlight uid -> first paragraph its words are painted in
  const textMargin = createTextMargin({
    doc,
    margin: margin ?? (() => session?.ensureMargin?.() ?? null),
    pane: () => pane,
    scroller: () => (pane ? liveScroll : null),
    text: () => (pane ? liveText : null),
    slotSelector: "[data-para]",
    onLayout: layout.on,
    highlightAt: (x, y) => highlightAtPoint(liveScroll, liveText, "pxd-web-pane__mark", "pxd-web-pane__edge", x, y),
    placeOf: (uid) => {
      const para = hlPlace.get(uid);
      if (para == null) return "gone";
      return para < shown ? "shown" : "later";
    },
    reveal: (uid) => jumpTo(uid),
    jump: (uid) => jumpTo(uid),
    setWide: (on) => { if (pane) pane.style.width = `${PANE_W + (on ? MARGIN_PANE_EXTRA : 0)}px`; },
    toast,
  });
  // The highlights in reading order (first paragraph, then offset); words no longer in the article are left out.
  const marginAnchors = (highlights, ranges) => {
    const at = new Map();
    for (const r of ranges) if (r.uid && !at.has(r.uid)) at.set(r.uid, r);
    hlPlace = new Map([...at].map(([uid, r]) => [uid, r.para]));
    return highlights
      .filter((h) => at.has(h.uid))
      .sort((a, b) => at.get(a.uid).para - at.get(b.uid).para || at.get(a.uid).start - at.get(b.uid).start)
      .map((h) => ({ uid: h.uid, color: h.color || "yellow", text: h.quote }));
  };

  const paint = () => {
    if (!pane || !state) return;
    closeBar();
    // A repaint of the same article keeps where the reader was.
    const same = paintedUid === state.uid;
    const keepText = same ? pane.querySelector(".pxd-web-pane__scroll")?.scrollTop : 0;
    const keepList = same ? pane.querySelector(".pxd-web-pane__hls")?.scrollTop : 0;
    paintedUid = state.uid;
    const { source, info, phase } = state;
    pane.replaceChildren();
    const head = el("div", "pxd-web-pane__head", pane);
    const title = squash(source?.title) || squash(itemOf(state.uid)?.title) || source?.domain || "Web page";
    el("div", "pxd-web-pane__title", head, title);
    const meta = el("div", "pxd-web-pane__meta", head);
    if (source?.url) {
      const link = el("a", "pxd-web-pane__domain", meta, source.domain || source.url);
      link.setAttribute("href", source.url);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      link.setAttribute("data-tip", "web.open");
    }
    if (typeof onPrint === "function") button(head, "pxd-web-pane__print", "Print…", "web.print", () => onPrint(state.uid));
    button(head, "pxd-web-pane__close", "Close", "web.close", () => close());
    const actions = el("div", "pxd-web-pane__actions", pane);
    const fetched = Boolean(info.readableUid);
    const fetchBtn = button(actions, "pxd-web-pane__fetch", phase === "fetching" ? "Reading…" : (fetched ? "Refresh" : "Fetch readable text"), fetched ? "web.refresh" : "web.fetch", () => { void fetchText(state.uid); });
    if (phase === "fetching") fetchBtn.setAttribute("disabled", "");
    button(actions, "pxd-web-pane__paste", "Paste article text", "web.paste", () => openPaste());
    if (phase === "blocked") {
      el("div", "pxd-web-pane__blocked", pane, "This site does not let Roam read it. Open the link, copy the article, and paste it here.");
    }
    if (phase === "paste") {
      const box = el("div", "pxd-web-pane__pastebox", pane);
      const area = el("textarea", "pxd-web-pane__pastearea", box);
      area.setAttribute("aria-label", "Article text");
      area.setAttribute("placeholder", "Paste the article text");
      const row = el("div", "pxd-web-pane__pasterow", box);
      button(row, "pxd-web-pane__pastesave", "Save text", "web.pasteSave", () => { void pasteText(state.uid, area.value); });
      button(row, "pxd-web-pane__pastecancel", "Cancel", "web.pasteCancel", () => { state.phase = "idle"; paint(); });
      try { area.focus(); } catch { /* not focusable here */ }
    }
    const scroll = el("div", "pxd-web-pane__scroll", pane);
    let hero = null;
    if (info.imageUrl) {
      const img = el("img", "pxd-web-pane__hero", scroll);
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
      img.setAttribute("referrerpolicy", "no-referrer");
      img.setAttribute("src", info.imageUrl);
      hero = img;
    }
    const text = el("div", "pxd-web-pane__text", scroll);
    const ranges = markRanges(info.paragraphs, info.highlights);
    if (!info.paragraphs.length) {
      el("p", "pxd-web-pane__empty", text, fetched ? "No readable text was found." : "Fetch the page's readable text, or paste it, to read and highlight it here.");
    }
    info.paragraphs.slice(0, shown).forEach((p, i) => {
      const head2 = isHeading(p);
      const node = el(head2 ? "h3" : "p", head2 ? "pxd-web-pane__h" : "pxd-web-pane__p", text);
      node.setAttribute("data-para", String(i));
      const words = displayText(p);
      paintRuns(doc, node, layerRuns(words, ranges.filter((r) => r.para === i)), "pxd-web-pane__mark");
    });
    const left = info.paragraphs.length - shown;
    if (left > 0) button(scroll, "pxd-web-pane__more", `Show ${Math.min(READABLE_STEP, left)} more (${left} left)`, "web.more", () => { shown += READABLE_STEP; paint(); });
    const hls = el("div", "pxd-web-pane__hls", pane);
    el("div", "pxd-web-pane__hls-title", hls, info.highlights.length ? `Highlights (${info.highlights.length})` : "Highlights");
    if (!info.highlights.length) el("div", "pxd-web-pane__hls-empty", hls, "Select text above to highlight it.");
    for (const hl of info.highlights) {
      const row = el("div", `pxd-web-pane__hl-row pxd-web-pane__hl-row--${hl.color || "yellow"}`, hls);
      row.setAttribute("draggable", "true");
      row.setAttribute("data-uid", hl.uid);
      const jump = el("button", "pxd-web-pane__btn pxd-web-pane__hl-jump", row);
      jump.type = "button";
      jump.setAttribute("data-tip", "web.hlJump");
      jump._pxdRun = () => jumpTo(hl.uid);
      el("div", "pxd-web-pane__hl-quote", jump, hl.quote);
      el("div", "pxd-web-pane__hl-kind", jump, KIND_LABEL[hl.mark || "highlight"]);
      if (hl.note) el("div", "pxd-web-pane__hl-note", row, hl.note);
      button(row, "pxd-web-pane__hl-board", "Add to board", "web.hlAdd", () => { void addHighlightCard(state.uid, hl.uid); });
    }
    if (keepText) scroll.scrollTop = keepText;
    if (keepList) hls.scrollTop = keepList;
    liveScroll = scroll;
    liveText = text;
    textMargin.setAnchors(marginAnchors(info.highlights, ranges));
    offSize();
    relayout(text);
    offSize = watchSize(view, [text, scroll, hero], () => relayout(text));
  };

  // Brings a highlight's words into view, showing further parts of a long article first when they lie there.
  function jumpTo(uid) {
    if (!pane || !state) return false;
    const hl = state.info.highlights.find((h) => h.uid === uid);
    if (!hl) return false;
    const ranges = locateWebQuote(state.info.paragraphs, hl.quote, hl.position || null);
    if (!ranges.length) { toast("That passage is not in this article."); return false; }
    const last = ranges[ranges.length - 1].para;
    if (last >= shown) { shown = Math.ceil((last + 1) / READABLE_STEP) * READABLE_STEP; paint(); }
    const marks = [...pane.querySelectorAll(".pxd-web-pane__mark")].filter((m) => m.getAttribute("data-uid") === uid);
    if (!marks.length) return false;
    try { marks[0].scrollIntoView?.({ block: "center", behavior: "smooth" }); } catch { /* not laid out */ }
    for (const m of marks) m.classList.add("pxd-web-pane__mark--flash");
    view?.clearTimeout?.(flashTimer);
    flashTimer = view?.setTimeout?.(() => { for (const m of marks) m.classList.remove("pxd-web-pane__mark--flash"); }, FLASH_MS) || 0;
    return true;
  }

  const onClick = (event) => {
    const b = event.target?.closest?.(".pxd-web-pane__btn");
    if (!b || !pane?.contains(b) || b.hasAttribute?.("disabled")) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    b._pxdRun?.();
  };
  const onMouseUp = (event) => {
    if (event.target?.closest?.(".pxd-web-pane__bar")) return;
    const picked = readSelection();
    if (picked?.text) showBar(picked);
    else if (bar && !event.target?.closest?.(".pxd-web-pane__bar")) closeBar();
  };
  const onKey = (event) => {
    // Keys in a margin note (Roam's editor, the kit's buttons) are the note's: Escape there must not close the pane.
    if (event.target?.closest?.(".mgn-root")) return;
    if (event.key !== "Escape") return;
    event.stopPropagation?.();
    event.preventDefault?.();
    if (bar) closeBar();
    else if (state?.phase === "paste") { state.phase = "idle"; paint(); }
    else close();
  };
  const onDragStart = (event) => {
    const row = event.target?.closest?.(".pxd-web-pane__hl-row");
    const uid = row?.getAttribute?.("data-uid") || "";
    if (!uid) return;
    const ref = `((${uid}))`;
    event.dataTransfer?.setData?.(CARD_MIME, ref);
    event.dataTransfer?.setData?.("text/plain", ref);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
  };
  // Keep a press inside the pane from starting a board pan or marquee.
  const stop = (event) => event.stopPropagation?.();

  const mount = () => {
    if (pane) return pane;
    pane = el("div", "pxd-web-pane", null);
    pane.setAttribute("role", "region");
    pane.setAttribute("aria-label", "Web reader");
    pane.style.width = `${PANE_W}px`;
    // Keys typed in the pane (the note, the pasted text, Escape) are its own, never the board's.
    markFloat(pane, { modal: true });
    listen(pane, "click", onClick);
    listen(pane, "mouseup", onMouseUp);
    listen(pane, "keydown", onKey);
    listen(pane, "dragstart", onDragStart);
    listen(pane, "pointerdown", stop);
    listen(pane, "wheel", stop);
    root?.append(pane);
    root?.classList?.add("pxd-root--web");
    return pane;
  };

  const sourceOf = (uid) => parseWebCardSource(cardString(uid));

  async function open(uid) {
    if (disposed || !uid) return false;
    const source = sourceOf(uid);
    if (!source) return false;
    const fresh = state?.uid !== uid;
    if (fresh) { abort?.abort?.(); abort = null; shown = READABLE_STEP; }
    state = { uid, source, info: fresh ? withRecords(readWebCardChildren(itemOf(uid)?.content || [])) : state.info, phase: fresh ? "idle" : state.phase, reason: "" };
    mount();
    paint();
    const info = await loadInfo(uid);
    if (disposed || state?.uid !== uid) return true;
    state.info = info;
    paint();
    return true;
  }

  async function refresh() {
    if (!state || disposed) return;
    const uid = state.uid;
    const source = sourceOf(uid);
    if (!source) { close(); return; }
    state.source = source;
    state.info = await loadInfo(uid);
    if (!disposed && state?.uid === uid) paint();
  }

  const write = async (uid, plan, label, { atomic = false } = {}) => {
    if (!plan.ops.length) return [];
    return applyWebOps(host, plan.ops, label, { cardUid: uid, atomic });
  };
  const genUid = () => {
    try { return String(host?.generateUid?.() || ""); } catch { return ""; }
  };

  async function fetchText(uid) {
    if (disposed || !uid) return { ok: false };
    const source = sourceOf(uid);
    if (!source) return { ok: false };
    const showing = state?.uid === uid && pane;
    if (showing) { state.phase = "fetching"; paint(); }
    abort?.abort?.();
    const ctl = typeof view?.AbortController === "function" ? new view.AbortController()
      : typeof globalThis.AbortController === "function" ? new globalThis.AbortController() : null;
    abort = ctl;
    let proxyUrl = "";
    try { proxyUrl = String(host?.corsProxyUrl?.() || ""); } catch { proxyUrl = ""; }
    const winFetch = view?.fetch?.bind?.(view) || globalThis.fetch?.bind?.(globalThis);
    const got = await fetchPage(source.url, { fetch: winFetch, proxyUrl, signal: ctl?.signal || null });
    if (abort === ctl) abort = null;
    if (disposed || got?.aborted) return got || { ok: false };
    if (!got?.ok) {
      if (state?.uid === uid && pane) { state.phase = "blocked"; state.reason = got?.reason || ""; paint(); }
      toast("This site blocks reading from Roam. Paste the article text instead.");
      return got;
    }
    const info = state?.uid === uid ? state.info : await loadInfo(uid);
    const readable = got.readable || {};
    const plan = planReadableWrite({
      cardUid: uid,
      cardString: cardString(uid),
      title: readable.title,
      imageUrl: readable.imageUrl,
      url: source.url,
      paragraphs: readable.paragraphs,
      existingUid: info.readableUid,
      generateUid: genUid,
    });
    const plural = (n) => `${n} ${n === 1 ? "block" : "blocks"}`;
    const recordReadable = (plan, made) => {
      const created = plan.ops.filter((o) => o.op === "create");
      const hdrIdx = created.findIndex((o) => o.string === READABLE_HEADER);
      const readableUid = plan.readableUid || (hdrIdx >= 0 ? made[hdrIdx] : "") || "";
      if (readableUid) {
        const kids = [];
        for (let i = hdrIdx + 1; i < created.length; i += 1) {
          kids.push({ uid: made[i] || `r${i}`, string: created[i].string });
        }
        const parsed = readWebCardChildren([{ uid: readableUid, string: READABLE_HEADER, children: kids }]);
        pendingReadable.set(uid, { readableUid: parsed.readableUid, imageUrl: parsed.imageUrl, paragraphs: parsed.paragraphs });
      }
    };
    let made = [];
    try {
      made = await write(uid, plan, "web-read");
    } catch (error) {
      console.warn("[plexus-diagram] web card write failed", error);
      toast("Couldn't save the readable text");
      if (state?.uid === uid && pane) { state.phase = "idle"; paint(); }
      return { ok: false, reason: "write failed" };
    }
    recordReadable(plan, made);
    const updateOp = plan.ops.find((o) => o.op === "update" && o.uid === uid);
    toast(plan.count ? `Saved readable text (${plural(plan.count)})` : "No readable text found");
    if (state?.uid === uid && pane) {
      state.phase = "idle";
      await refresh();
      if (state?.uid === uid && pane && updateOp && !state.source?.title) {
        const nextSource = parseWebCardSource(updateOp.string);
        if (nextSource) { state.source = nextSource; paint(); }
      }
    }
    return { ok: true, count: plan.count };
  }

  function openPaste() {
    if (!state || !pane) return;
    state.phase = "paste";
    paint();
  }

  async function pasteText(uid, text) {
    if (disposed || !uid) return { ok: false };
    const paragraphs = boundParagraphs(String(text ?? "").split(/\n\s*\n|\r\n\s*\r\n/).map((part) => ({ text: part })));
    if (!paragraphs.length) { toast("Nothing to save"); return { ok: false }; }
    const info = state?.uid === uid ? state.info : await loadInfo(uid);
    const plan = planReadableWrite({ cardUid: uid, cardString: "", paragraphs, existingUid: info.readableUid, imageUrl: info.imageUrl, generateUid: genUid });
    let made = [];
    try {
      made = await write(uid, plan, "web-paste");
    } catch {
      toast("Could not save the pasted text.");
      if (state?.uid === uid && pane) { state.phase = "idle"; paint(); }
      return { ok: false, reason: "write failed" };
    }
    const created = plan.ops.filter((o) => o.op === "create");
    const hdrIdx = created.findIndex((o) => o.string === READABLE_HEADER);
    const readableUid = plan.readableUid || (hdrIdx >= 0 ? made[hdrIdx] : "") || "";
    if (readableUid) {
      const kids = [];
      for (let i = hdrIdx + 1; i < created.length; i += 1) {
        kids.push({ uid: made[i] || `r${i}`, string: created[i].string });
      }
      const parsed = readWebCardChildren([{ uid: readableUid, string: READABLE_HEADER, children: kids }]);
      pendingReadable.set(uid, { readableUid: parsed.readableUid, imageUrl: parsed.imageUrl, paragraphs: parsed.paragraphs });
    }
    toast(`Saved article text (${plan.count} ${plan.count === 1 ? "block" : "blocks"})`);
    if (state?.uid === uid && pane) { state.phase = "idle"; await refresh(); }
    return { ok: true, count: plan.count };
  }

  async function addHighlightCard(cardUid, highlightUid) {
    if (disposed || !highlightUid || typeof session?.addRefCards !== "function") return null;
    const r = rectOf(cardUid);
    const n = placed.get(cardUid) || 0;
    placed.set(cardUid, n + 1);
    const spot = typeof placeBeside === "function" ? placeBeside(cardUid, { w: 280, h: 160 }) : null;
    const x = Number.isFinite(spot?.x) ? spot.x : (r ? r.x + r.w + 60 : 0);
    const y = Number.isFinite(spot?.y) ? spot.y : (r ? r.y + n * 120 : n * 120);
    const ids = await session.addRefCards([{ string: `((${highlightUid}))`, x, y }]);
    const id = Array.isArray(ids) ? ids[0] : null;
    if (id && cardUid && typeof session.addEdge === "function") {
      try { await session.addEdge({ from: cardUid, to: id, dir: "one" }); } catch { /* the card stands without the arrow */ }
    }
    if (id) toast("Added the highlight to the board");
    return id;
  }

  // MN-9: highlights the selection with a margin note under it and focuses the note's box. MFA-2: the note is the
  // highlight's child in the highlight's own write, so one press is one undo step.
  async function noteFromSelection(text = "") {
    const picked = pending;
    if (disposed || !picked?.text || !textMargin.available()) return null;
    let got = null;
    try {
      got = await highlight({ quote: picked.text, at: picked.at, color, note: text, keepNote: true, detail: true });
    } catch {
      toast("The margin note could not be made.");
      return null;
    }
    if (!got?.uid || !got.noteUid) return null;
    await textMargin.showNote(got.noteUid);
    return got.noteUid;
  }

  // detail: returns { uid, noteUid } instead of the highlight's uid. keepNote: the note child is made even when empty.
  async function highlight({ quote = "", note = "", color = "", mark = "", at = null, addToBoard = false, uid = state?.uid, keepNote = false, detail = false } = {}) {
    if (disposed || !uid) return null;
    const info = state?.uid === uid ? state.info : await loadInfo(uid);
    const plan = planWebHighlight({ cardUid: uid, quote, note, color, mark, at, paragraphs: info.paragraphs, highlightsUid: info.highlightsUid, generateUid: genUid, keepNote });
    if (!plan.ops.length) return null;
    closeBar();
    try { view?.getSelection?.()?.removeAllRanges?.(); } catch { /* no selection */ }
    const made = await write(uid, plan, "web-highlight", { atomic: keepNote });
    const created = plan.ops.filter((o) => o.op === "create");
    const hdrIdx = created.findIndex((o) => o.string === HIGHLIGHTS_HEADER);
    const hlIdx = created.findIndex((o) => o.string.startsWith("> "));
    const noteIdx = hlIdx >= 0 && created[hlIdx + 1] ? hlIdx + 1 : -1;
    const resolvedHighlightsUid = info.highlightsUid
      || (hdrIdx >= 0 ? made[hdrIdx] : "")
      || (plan.parentUid && !plan.parentUid.startsWith("@") ? plan.parentUid : "");
    const highlightUid = plan.highlightUid || (hlIdx >= 0 ? made[hlIdx] : "") || "";
    if (highlightUid && hlIdx >= 0) {
      const parsed = readWebCardChildren([{
        uid: resolvedHighlightsUid || "h",
        string: HIGHLIGHTS_HEADER,
        children: [{
          uid: highlightUid,
          string: created[hlIdx].string,
          children: noteIdx >= 0 ? [{ uid: made[noteIdx] || "n", string: created[noteIdx].string }] : [],
        }],
      }]).highlights[0];
      if (parsed) {
        let bucket = pendingHl.get(uid);
        if (!bucket) { bucket = { highlightsUid: "", items: new Map() }; pendingHl.set(uid, bucket); }
        if (resolvedHighlightsUid) bucket.highlightsUid = resolvedHighlightsUid;
        const planned = plan.ops.find((o) => o.op === "create" && o.string === created[hlIdx].string);
        bucket.items.set(highlightUid, { ...parsed, ...webHighlightRecord(planned?.props) });
      }
    }
    if (addToBoard && highlightUid) await addHighlightCard(uid, highlightUid);
    else toast("Highlighted");
    if (state?.uid === uid && pane) await refresh();
    return detail ? { uid: highlightUid, noteUid: noteIdx >= 0 ? made[noteIdx] || "" : "" } : highlightUid;
  }

  function close() {
    abort?.abort?.();
    abort = null;
    closeBar();
    view?.clearTimeout?.(flashTimer);
    flashTimer = 0;
    shown = READABLE_STEP;
    paintedUid = "";
    offSize();
    offSize = () => {};
    pendingHl.clear();
    pendingReadable.clear();
    textMargin.setAnchors([]);
    liveScroll = null;
    liveText = null;
    hlPlace = new Map();
    for (const off of offs) { try { off(); } catch { /* gone */ } }
    offs = [];
    pane?.remove();
    pane = null;
    state = null;
    root?.classList?.remove?.("pxd-root--web");
    layout.notify();
  }

  return {
    open,
    refresh,
    // True when `node` is margin content in the text column. Start code asks here and never names a kit class itself.
    inMargin,
    fetch: fetchText,
    pasteText,
    openPaste,
    highlight,
    noteFromSelection,
    margin: textMargin,
    jumpTo,
    highlightRects: (uid) => rectsOfHighlight(pane, textBox(), "pxd-web-pane__mark", uid),
    highlightAt: (x, y) => highlightAtPoint(pane?.querySelector(".pxd-web-pane__scroll"), textBox(), "pxd-web-pane__mark", "pxd-web-pane__edge", x, y),
    onLayout: layout.on,
    selectText: (text, rect = null, at = null) => showBar({ text, rect, at }),
    addHighlightCard,
    close,
    isOpen: () => Boolean(pane),
    cardUid: () => state?.uid || "",
    element: () => pane,
    dispose() {
      if (disposed) return;
      close();
      disposed = true;
      textMargin.dispose();
      layout.clear();
      placed.clear();
    },
  };
}
