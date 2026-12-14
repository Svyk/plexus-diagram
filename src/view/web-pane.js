// HEP-14: the web reader beside the board. It shows a web card's stored readable text, fetches it only when asked,
// takes pasted article text when a site blocks reading, and turns a text selection into a highlight block under the
// card (one host.group, one undo). A highlight can be dragged onto the board or added there as a ((uid)) card with an
// arrow back to the page. The pane exists only after the first Read; close and dispose leave no node and no listener.

import { markFloat } from "./float-surface.js";
import { CARD_MIME } from "../model/drop.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER, applyWebOps, boundParagraphs, parseWebCardSource, planReadableWrite, planWebHighlight, readWebCardChildren } from "../model/web-card.js";
import { fetchReadable } from "../host/web-fetch.js";

const PANE_W = 380;
const TREE_LIMIT = 400;
const HEADING = /^\*\*(.+)\*\*$/;

const squash = (text) => String(text ?? "").replace(/\u200b/g, "").replace(/[“”]/g, "\"").replace(/\s+/g, " ").trim();

// Where each highlight's words sit in the paragraphs: [{ para, start, end, uid }], first match only, case ignored.
export function markRanges(paragraphs, highlights) {
  const out = [];
  const texts = (paragraphs || []).map((p) => squash(typeof p === "string" ? p : p?.text).toLowerCase());
  for (const hl of highlights || []) {
    const quote = squash(hl?.quote).toLowerCase();
    if (!quote) continue;
    for (let i = 0; i < texts.length; i += 1) {
      const at = texts[i].indexOf(quote);
      if (at < 0) continue;
      out.push({ para: i, start: at, end: at + quote.length, uid: hl.uid || "" });
      break;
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
} = {}) {
  const view = win || doc?.defaultView || globalThis;
  let pane = null;
  let state = null; // { uid, source, info, phase, reason }
  let offs = [];
  let bar = null;
  let pending = null; // { text } of the selection the bar acts on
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
  const loadInfo = async (uid) => {
    let tree = null;
    try { tree = host?.pullTree?.(uid, 3, TREE_LIMIT); } catch { tree = null; }
    if (tree && typeof tree.then === "function") { try { tree = await tree; } catch { tree = null; } }
    const kids = kidsOf(tree) || itemOf(uid)?.content || [];
    return applyPending(uid, readWebCardChildren(kids));
  };

  const closeBar = () => {
    bar?.remove();
    bar = null;
    pending = null;
  };

  const readSelection = () => {
    if (typeof selection === "function") return selection();
    const sel = view?.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = squash(sel.toString());
    const node = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    const body = pane?.querySelector(".pxd-web-pane__text");
    if (!text || !body || !node || !body.contains(node)) return null;
    let rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch { rect = null; }
    return { text, rect };
  };

  const showBar = (picked) => {
    closeBar();
    if (!pane || !state || !picked?.text) return null;
    pending = { text: squash(picked.text) };
    bar = el("div", "pxd-web-pane__bar", pane);
    bar.setAttribute("role", "toolbar");
    const note = el("input", "pxd-web-pane__note", null);
    note.setAttribute("placeholder", "Note (optional)");
    note.setAttribute("aria-label", "Note");
    button(bar, "pxd-web-pane__hl", "Highlight", "web.highlight", () => highlight({ quote: pending?.text, note: note.value }));
    button(bar, "pxd-web-pane__hl-add", "Highlight & add to board", "web.highlightAdd", () => highlight({ quote: pending?.text, note: note.value, addToBoard: true }));
    bar.append(note);
    const paneBox = pane.getBoundingClientRect?.();
    if (picked.rect && paneBox) {
      bar.style.top = `${Math.max(48, Math.round(picked.rect.bottom - paneBox.top + 6))}px`;
    }
    return bar;
  };

  const paintMarked = (parent, text, ranges) => {
    if (!ranges.length) { parent.textContent = text; return; }
    // markRanges works on squashed lowercase text; the stored paragraph is already squashed.
    let at = 0;
    for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
      if (r.start < at) continue;
      if (r.start > at) parent.append(text.slice(at, r.start));
      const mark = el("mark", "pxd-web-pane__mark", parent, text.slice(r.start, r.end));
      if (r.uid) mark.setAttribute("data-uid", r.uid);
      at = r.end;
    }
    if (at < text.length) parent.append(text.slice(at));
  };

  const paint = () => {
    if (!pane || !state) return;
    closeBar();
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
    if (info.imageUrl) {
      const img = el("img", "pxd-web-pane__hero", scroll);
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
      img.setAttribute("referrerpolicy", "no-referrer");
      img.setAttribute("src", info.imageUrl);
    }
    const text = el("div", "pxd-web-pane__text", scroll);
    const ranges = markRanges(info.paragraphs, info.highlights);
    if (!info.paragraphs.length) {
      el("p", "pxd-web-pane__empty", text, fetched ? "No readable text was found." : "Fetch the page's readable text, or paste it, to read and highlight it here.");
    }
    info.paragraphs.forEach((p, i) => {
      const words = squash(p.text);
      const head2 = HEADING.exec(words);
      const node = el(head2 ? "h3" : "p", head2 ? "pxd-web-pane__h" : "pxd-web-pane__p", text);
      node.setAttribute("data-para", String(i));
      paintMarked(node, head2 ? head2[1] : words, head2 ? [] : ranges.filter((r) => r.para === i));
    });
    const hls = el("div", "pxd-web-pane__hls", pane);
    el("div", "pxd-web-pane__hls-title", hls, info.highlights.length ? `Highlights (${info.highlights.length})` : "Highlights");
    if (!info.highlights.length) el("div", "pxd-web-pane__hls-empty", hls, "Select text above to highlight it.");
    for (const hl of info.highlights) {
      const row = el("div", "pxd-web-pane__hl-row", hls);
      row.setAttribute("draggable", "true");
      row.setAttribute("data-uid", hl.uid);
      el("div", "pxd-web-pane__hl-quote", row, hl.quote);
      if (hl.note) el("div", "pxd-web-pane__hl-note", row, hl.note);
      button(row, "pxd-web-pane__hl-board", "Add to board", "web.hlAdd", () => { void addHighlightCard(state.uid, hl.uid); });
    }
  };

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
    if (fresh) { abort?.abort?.(); abort = null; }
    state = { uid, source, info: fresh ? readWebCardChildren(itemOf(uid)?.content || []) : state.info, phase: fresh ? "idle" : state.phase, reason: "" };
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

  const write = async (uid, plan, label) => {
    if (!plan.ops.length) return [];
    return applyWebOps(host, plan.ops, label);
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

  async function highlight({ quote = "", note = "", color = "", addToBoard = false, uid = state?.uid } = {}) {
    if (disposed || !uid) return null;
    const info = state?.uid === uid ? state.info : await loadInfo(uid);
    const plan = planWebHighlight({ cardUid: uid, quote, note, color, highlightsUid: info.highlightsUid, generateUid: genUid });
    if (!plan.ops.length) return null;
    closeBar();
    try { view?.getSelection?.()?.removeAllRanges?.(); } catch { /* no selection */ }
    const made = await write(uid, plan, "web-highlight");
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
        bucket.items.set(highlightUid, parsed);
      }
    }
    if (addToBoard && highlightUid) await addHighlightCard(uid, highlightUid);
    else toast("Highlighted");
    if (state?.uid === uid && pane) await refresh();
    return highlightUid;
  }

  function close() {
    abort?.abort?.();
    abort = null;
    closeBar();
    pendingHl.clear();
    pendingReadable.clear();
    for (const off of offs) { try { off(); } catch { /* gone */ } }
    offs = [];
    pane?.remove();
    pane = null;
    state = null;
    root?.classList?.remove?.("pxd-root--web");
  }

  return {
    open,
    refresh,
    fetch: fetchText,
    pasteText,
    openPaste,
    highlight,
    selectText: (text, rect = null) => showBar({ text, rect }),
    addHighlightCard,
    close,
    isOpen: () => Boolean(pane),
    cardUid: () => state?.uid || "",
    element: () => pane,
    dispose() {
      if (disposed) return;
      close();
      disposed = true;
      placed.clear();
    },
  };
}
