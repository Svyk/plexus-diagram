// MN-2: the `host` object the shared kit's createColumn asks for (docs: ~/wo/pxd-marginalia/kit-api.md). A note's
// body is Roam's own block (renderBlock): typing, references and Roam's menus work as anywhere in Roam. Escape ends the
// edit (Roam), then the L6 rule clears Roam's selection (endPlexusFocus inside the body) and focus goes back to the
// note's box in the column. The board's window keys already pass Roam's textarea (isTextEntryTarget).
import { isDarkLookingHost } from "../view/board-view.js";
import { markFloat } from "../view/float-surface.js";
import { anchorUidOf } from "./read.js";
import { INK_BIG_MAX_H, INK_BIG_MAX_W, inkDrawSize, inkSvg } from "./ink-note.js";

// Kit colour variables from the Diagram's own tokens: the one place they are mapped (src/css/margin-theme.css), under
// this class on the column's root. Only reader-piece code spells it, so the mapping and the kit's own rules load with
// the reader (a start-code class in that selector would keep every kit rule in the start sheet).
export const MARGIN_ROOT_CLASS = "pxd-mgn-root";
const markRoot = (el) => { try { el?.classList?.add?.(MARGIN_ROOT_CLASS); } catch { /* detached */ } };

// MN-14: room a note's ink may take: the column's width less the note's own padding and rule.
const INK_FALLBACK_W = 224;
const INK_COLUMN_INSET = 14;
const INK_POPOVER_INSET = 32;
function inkWidthAt(el) {
  const pop = el.closest?.(".mgn-popover");
  const col = pop || el.closest?.(".mgn-column");
  const w = parseFloat(col?.style?.getPropertyValue?.("--mgn-col-w"));
  return w > 0 ? Math.max(40, w - (pop ? INK_POPOVER_INSET : INK_COLUMN_INSET)) : INK_FALLBACK_W;
}
const themeAt = (el, fallback) => {
  if (el.closest?.(".mgn-dark")) return "dark";
  if (el.closest?.(".mgn-light")) return "light";
  return fallback === "dark" ? "dark" : "light";
};

export function createKitHost({ margin, host, doc = globalThis.document, root = null, anchorOf = () => null, later = (fn) => setTimeout(fn, 0) } = {}) {
  if (root) markRoot(root);
  const inkViews = new Map(); // note uid -> Set of ink views (the note mounted in this host's columns)
  const eachInk = (fn) => { for (const set of inkViews.values()) for (const v of set) fn(v); };
  let offInk = null;
  let drawnTheme = null;
  const targetOf = (anchorId) => {
    const known = anchorOf(anchorId);
    if (known?.uid) return { uid: known.uid, quote: known.quote ?? null };
    const uid = anchorUidOf(anchorId);
    return uid ? { uid, quote: null } : null;
  };
  const previewOf = (anchorId) => {
    const a = anchorId != null ? margin.lastAnchors?.get?.(anchorId) : null;
    return typeof a?.preview === "string" && a.preview ? a.preview : null;
  };

  const listenInk = () => {
    if (offInk || typeof margin?.onInk !== "function") return;
    offInk = margin.onInk((ids) => { for (const id of ids || []) for (const v of inkViews.get(id) || []) v.redraw(); });
  };
  const unlistenInk = () => {
    if (inkViews.size || !offInk) return;
    try { offInk(); } catch { /* margin gone */ }
    offInk = null;
  };

  // The ink of one mounted note: a button with the strokes before the Roam block (`el`), drawn at its final size
  // (width and height attributes), so the kit measures the box once. A click opens it larger; Escape closes that and
  // focus comes back. It follows the margin's ink (a removed ink goes, an undone remove comes back) and the theme.
  function inkView(noteId, el) {
    let button = null;
    let pop = null;
    let drawn = "";
    let theme = null;
    let live = true;
    const entry = () => {
      try { return margin?.inkOf?.(noteId) ?? null; } catch { return null; }
    };
    const boxOf = (e) => {
      try { return e?.box?.() ?? null; } catch { return null; }
    };
    const closePop = (refocus) => {
      if (!pop) return;
      const p = pop;
      pop = null;
      p.off();
      try { p.el.remove(); } catch { /* detached */ }
      if (refocus && button?.isConnected !== false) { try { button?.focus?.({ preventScroll: true }); } catch { /* detached */ } }
    };
    const openPop = () => {
      const e = entry();
      const ink = boxOf(e);
      if (!ink || !button) return;
      closePop(false);
      const t = themeAt(el, theme);
      const el2 = doc.createElement("div");
      el2.className = `mgn-root pxd-mgn-inkpop ${t === "dark" ? "mgn-dark" : "mgn-light"}`;
      el2.setAttribute("role", "dialog");
      el2.setAttribute("aria-label", "Handwritten note");
      // Fix R3: it takes focus (its Close button) and Escape, and can land on the body when no margin root holds it,
      // so it is a floating surface: a board behind it leaves its keys alone.
      markFloat(el2);
      const close = doc.createElement("button");
      close.type = "button";
      close.className = "pxd-mgn-inkpop__close";
      close.setAttribute("aria-label", "Close");
      close.textContent = "×";
      const art = doc.createElement("div");
      art.className = "pxd-mgn-inkpop__ink";
      const size = inkDrawSize(ink.box, { width: INK_BIG_MAX_W, maxH: INK_BIG_MAX_H, natural: 2 });
      art.innerHTML = inkSvg(ink, { width: INK_BIG_MAX_W, maxH: INK_BIG_MAX_H, natural: 2, theme: t });
      el2.append(close, art);
      // In the kit's popover (strip mode) the larger view stays inside it, so a press on it keeps that popover open.
      const holder = el.closest?.(".mgn-popover") || el.closest?.(`.${MARGIN_ROOT_CLASS}`) || el.closest?.(".mgn-root")?.parentElement || doc.body;
      holder?.append?.(el2);
      try {
        const r = button.getBoundingClientRect();
        const base = el2.offsetParent || holder;
        const o = base?.getBoundingClientRect?.() || { left: 0, top: 0 };
        const view = doc.defaultView;
        const vw = Number(view?.innerWidth) || 0;
        const w = size.w + 18;
        let left = r.right - w;
        if (vw > 0) left = Math.min(left, vw - w - 8);
        left = Math.max(8, left);
        el2.style.left = `${Math.round(left - o.left + (base?.scrollLeft || 0))}px`;
        el2.style.top = `${Math.round(r.bottom + 4 - o.top + (base?.scrollTop || 0))}px`;
      } catch { /* no layout: the CSS default place */ }
      const win = doc.defaultView;
      const onKey = (ev) => {
        if (ev.key !== "Escape") return;
        const a = doc.activeElement;
        if (!el2.contains?.(ev.target) && !(a && el2.contains?.(a))) return;
        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        closePop(true);
      };
      const onDown = (ev) => {
        const t2 = ev.target;
        if (el2.contains?.(t2) || button?.contains?.(t2)) return;
        closePop(false);
      };
      const onClose = (ev) => { ev.stopPropagation?.(); closePop(true); };
      win?.addEventListener?.("keydown", onKey, true);
      win?.addEventListener?.("pointerdown", onDown, true);
      close.addEventListener("click", onClose);
      pop = {
        el: el2,
        off() {
          win?.removeEventListener?.("keydown", onKey, true);
          win?.removeEventListener?.("pointerdown", onDown, true);
          close.removeEventListener("click", onClose);
        },
      };
      try { close.focus({ preventScroll: true }); } catch { /* detached */ }
    };
    const onClick = (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (pop) closePop(true);
      else openPop();
    };
    const draw = () => {
      if (!live) return;
      const e = entry();
      const ink = boxOf(e);
      if (!ink) {
        closePop(false);
        if (button) {
          button.removeEventListener("click", onClick);
          try { button.remove(); } catch { /* detached */ }
          button = null;
        }
        drawn = "";
        return;
      }
      if (!theme) theme = themeAt(el, drawnTheme);
      const key = `${e.key}|${theme}`;
      if (button && key === drawn) return;
      if (!button) {
        button = doc.createElement("button");
        button.type = "button";
        button.className = "pxd-mgn-ink";
        button.setAttribute("aria-label", "Handwritten note: open it larger");
        button.setAttribute("aria-haspopup", "dialog");
        button.addEventListener("click", onClick);
        if (typeof el.before === "function" && el.parentNode) el.before(button);
        else el.parentElement?.insertBefore?.(button, el);
      }
      button.innerHTML = inkSvg(ink, { width: inkWidthAt(el), theme });
      drawn = key;
    };
    const view = {
      redraw: draw,
      retheme(t) {
        if (t !== "dark" && t !== "light") return;
        if (t === theme) return;
        theme = t;
        draw();
      },
      dispose() {
        if (!live) return;
        live = false;
        closePop(false);
        if (button) {
          button.removeEventListener("click", onClick);
          try { button.remove(); } catch { /* detached */ }
          button = null;
        }
        const set = inkViews.get(noteId);
        set?.delete(view);
        if (set && !set.size) inkViews.delete(noteId);
        unlistenInk();
      },
    };
    if (!inkViews.has(noteId)) inkViews.set(noteId, new Set());
    inkViews.get(noteId).add(view);
    listenInk();
    draw();
    return view;
  }

  return {
    mountNote(noteId, el) {
      if (typeof noteId !== "string" || !noteId || !el) return () => {};
      let live = true;
      // The column sits in the root the pane gave createColumn: that root gets the theme class (once).
      markRoot(el.closest?.(".mgn-column")?.parentElement);
      try { host?.renderBlock?.(el, noteId, { open: false }); } catch { /* host */ }
      const ink = inkView(noteId, el);
      const editing = () => {
        const a = doc?.activeElement;
        return Boolean(a && el.contains?.(a) && String(a.tagName || "").toLowerCase() === "textarea");
      };
      const onKey = (event) => {
        if (event.key !== "Escape" || !el.contains?.(event.target)) return;
        later(() => {
          // An open autocomplete takes the first Escape; the edit is still on.
          if (!live || editing()) return;
          try { host?.endPlexusFocus?.({ within: el }); } catch { /* host */ }
          const box = el.closest?.(".mgn-note");
          const a = doc?.activeElement;
          if (box && (!a || a === doc.body || el.contains?.(a))) {
            try { box.focus({ preventScroll: true }); } catch { /* detached */ }
          }
        });
      };
      el.addEventListener?.("keydown", onKey, true);
      return () => {
        if (!live) return;
        live = false;
        el.removeEventListener?.("keydown", onKey, true);
        ink.dispose();
        if (editing()) { try { host?.endPlexusFocus?.({ within: el }); } catch { /* host */ } }
        try { host?.unmount?.(el); } catch { /* not mounted */ }
        try { el.replaceChildren?.(); } catch { /* detached */ }
      };
    },

    // LIVE-T: Roam's caret in a note's block (rendered in `box`), so a note the user just made is ready to type. The
    // window id comes from the block's input id (block-input-<window>-<uid>). false until Roam has rendered it.
    editNote(noteId, box) {
      const place = host?.api?.ui?.setBlockFocusAndSelection;
      if (typeof noteId !== "string" || !noteId || !box || typeof place !== "function") return false;
      const suffix = `-${noteId}`;
      let win = "";
      const stack = [...(box.children || [])];
      while (stack.length && !win) {
        const node = stack.shift();
        const id = String(node?.id || "");
        if (id.startsWith("block-input-") && id.endsWith(suffix)) win = id.slice("block-input-".length, id.length - suffix.length);
        else stack.push(...(node?.children || []));
      }
      if (!win) return false;
      try { host?.noteFocusWindow?.(win); } catch { /* host */ }
      try {
        const res = place({ location: { "block-uid": noteId, "window-id": win } });
        res?.catch?.(() => {});
      } catch { return false; }
      return true;
    },

    link(noteId, anchorId, label) {
      const t = targetOf(anchorId);
      if (!t) return Promise.resolve({ ok: false, reason: "bad-target" });
      return margin.link({ note: noteId, target: t.uid, quote: t.quote, label });
    },
    unlink(noteId, link) {
      return margin.unlink({ note: noteId, link });
    },
    relabel(noteId, link, label) {
      return margin.relabel({ note: noteId, link, label });
    },
    open(target, link) {
      return margin.open(target ?? link?.target, { where: "sidebar" });
    },
    createNote(anchorId) {
      const t = targetOf(anchorId);
      if (!t) return Promise.resolve({ ok: false, reason: "missing" });
      return margin.addNote({ anchor: t.uid });
    },
    labels() {
      const { recent, suggested } = margin.labels();
      return [...recent, ...suggested];
    },
    checkLabel(label) {
      return margin.checkLabel(label);
    },
    theme() {
      let t;
      try {
        const at = root || doc?.querySelector?.(".pxd-root") || doc?.body || null;
        t = at?.closest?.(".pxd-root--dark") ? "dark" : (isDarkLookingHost(at, doc, doc?.defaultView) ? "dark" : "light");
      } catch { return undefined; }
      // The column asks for the theme when it repaints (refreshTheme): ink drawn for the other theme is redrawn.
      if (t !== drawnTheme) {
        drawnTheme = t;
        eachInk((v) => v.retheme(t));
      }
      return t;
    },
    describe(link) {
      if (!link) return null;
      const text = previewOf(link.anchorId);
      if (!text && !link.missing) return null;
      return { ...(text ? { text } : {}), ...(link.missing ? { missing: true } : {}), ...(link.elsewhere ? { elsewhere: true } : {}) };
    },
    describeAnchor(anchorId) {
      return previewOf(anchorId);
    },
  };
}
