// Drop chutes, view side: the pill a chute card draws, the dashed line to its section, the quiet Back control after
// a jump, and the chute strip in the tool dock. Built only on a board that has a chute (a lazy piece).
import { chutePillText } from "../model/chute.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const BACK_MS = 8000;

const el = (doc, tag, cls, parent) => {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  parent?.append(node);
  return node;
};

// The pill's body: arrow, the target's title, the plain count. A broken chute says so and offers removal.
export function mountChutePill(doc, body, item, count = 0) {
  const info = item?.chute || {};
  const pill = el(doc, "div", info.ok ? "pxd-chute" : "pxd-chute pxd-chute--broken", body);
  const arrow = el(doc, "span", "pxd-chute__arrow", pill);
  arrow.textContent = "→";
  arrow.setAttribute("aria-hidden", "true");
  const title = el(doc, "span", "pxd-chute__title", pill);
  title.textContent = chutePillText(info);
  const n = el(doc, "span", "pxd-chute__n", pill);
  setPillCount(n, info.ok ? count : 0);
  if (!info.ok) {
    const remove = el(doc, "button", "pxd-chute__remove", pill);
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove chute");
    remove.setAttribute("title", "Remove chute");
  }
  return pill;
}

const setPillCount = (node, count) => {
  const text = count > 0 ? String(count) : "";
  if (node.textContent !== text) node.textContent = text;
};

// Writes the count into a mounted pill (a shell element), if it shows one.
export function paintChuteCount(shell, count) {
  const node = shell?.querySelector?.(".pxd-chute__n");
  if (node) setPillCount(node, count);
}

// A dashed curve from the pill to its target, in world coordinates on the board's overlay layer.
export function chuteWirePath(from, to) {
  if (!from || !to) return "";
  const a = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const b = {
    x: Math.max(to.x, Math.min(a.x, to.x + to.w)),
    y: Math.max(to.y, Math.min(a.y, to.y + to.h)),
  };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return "";
  // A gentle arc: the control point sits off the middle by a fifth of the length.
  const k = 0.2;
  const cx = (a.x + b.x) / 2 - dy * k;
  const cy = (a.y + b.y) / 2 + dx * k;
  const r = (v) => Math.round(v * 10) / 10;
  return `M${r(a.x)} ${r(a.y)} Q${r(cx)} ${r(cy)} ${r(b.x)} ${r(b.y)}`;
}

// Everything a chute does on screen. `deps` are the board view's own functions.
export function createChuteCtl({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis,
  root,
  overlaySvg,
  board,
  rects,
  shellOf,
  getViewport,
  setViewport,
  showTarget,
  onSend,
  later = (fn, ms) => { const id = win.setTimeout(fn, ms); return () => win.clearTimeout(id); },
} = {}) {
  const counts = new Map();
  let wire = null;
  let wireKey = "";
  let target = null;
  let back = null;
  let backOff = null;
  let dock = null;

  const hideWire = () => {
    wire?.remove();
    wire = null;
    wireKey = "";
  };
  const showWire = (uid) => {
    const b = board();
    const item = b?.items.get(uid);
    if (!item?.chute?.ok) { hideWire(); return; }
    const r = rects();
    const d = chuteWirePath(r?.get(uid), r?.get(item.chute.to));
    if (!d) { hideWire(); return; }
    if (!wire) {
      wire = doc.createElementNS(SVG_NS, "path");
      wire.setAttribute("class", "pxd-chute-wire");
      wire.setAttribute("fill", "none");
      overlaySvg.append(wire);
    }
    if (d !== wireKey) { wireKey = d; wire.setAttribute("d", d); }
  };

  const markTarget = (uid) => {
    if (uid === target) return;
    if (target) {
      shellOf(target)?.classList?.remove("pxd-item--chute-over");
      dock?.entries.get(target)?.classList?.remove("pxd-dock__chute--over");
    }
    target = uid || null;
    if (target) {
      shellOf(target)?.classList?.add("pxd-item--chute-over");
      dock?.entries.get(target)?.classList?.add("pxd-dock__chute--over");
    }
  };

  const hideBack = () => {
    backOff?.();
    backOff = null;
    back?.remove();
    back = null;
  };
  // One step back to where the camera was before the jump. No key binding.
  const offerBack = (vp) => {
    hideBack();
    const saved = { x: vp.x, y: vp.y, zoom: vp.zoom };
    back = el(doc, "button", "pxd-chute-back pxd-chrome", root);
    back.type = "button";
    back.textContent = "← Back";
    back.setAttribute("aria-label", "Back to where you were");
    back.addEventListener("click", (ev) => {
      ev.stopPropagation?.();
      hideBack();
      setViewport(saved);
    });
    backOff = later(hideBack, BACK_MS);
  };

  const jump = (uid) => {
    const item = board()?.items.get(uid);
    if (!item?.chute?.ok) return false;
    hideWire();
    const vp = getViewport();
    showTarget(item.chute.to);
    offerBack(vp);
    return true;
  };

  const noteSent = (uid, n) => {
    if (!(n > 0)) return;
    const next = (counts.get(uid) || 0) + n;
    counts.set(uid, next);
    paintChuteCount(shellOf(uid), next);
    const entry = dock?.entries.get(uid);
    if (entry) paintDockCount(entry, next);
  };

  // The chute strip in the tool dock: one entry per chute, in board order. Gone when the board has none.
  const syncDock = (uids) => {
    const bar = root?.querySelector?.(".pxd-dock__bar");
    const b = board();
    const list = (uids || []).filter((u) => b?.items.get(u)?.chute);
    if (!bar || !list.length) {
      dock?.wrap.remove();
      dock = null;
      return;
    }
    const sig = list.map((u) => { const c = b.items.get(u).chute; return `${u}\u0001${c.ok}\u0001${c.title}\u0001${c.color || ""}`; }).join("\u0002");
    if (dock && dock.sig === sig && dock.wrap.parentNode === bar) return;
    if (!dock) {
      const wrap = el(doc, "div", "pxd-dock__chutes", null);
      el(doc, "span", "pxd-dock__sep", wrap);
      const group = el(doc, "div", "pxd-dock__group pxd-dock__chute-group", wrap);
      dock = { wrap, group, entries: new Map(), sig: "" };
    }
    if (dock.wrap.parentNode !== bar) bar.append(dock.wrap);
    dock.group.replaceChildren();
    dock.entries.clear();
    rectList = null;
    for (const u of list) {
      const c = b.items.get(u).chute;
      const btn = el(doc, "button", `pxd-dock__chute${c.ok ? "" : " pxd-dock__chute--broken"}${c.color ? ` pxd-c-${c.color}` : ""}`, dock.group);
      btn.type = "button";
      btn.setAttribute("data-chute", u);
      const label = chutePillText(c);
      btn.setAttribute("title", c.ok ? `Drop here to send to ${c.title}; click to go there` : label);
      const t = el(doc, "span", "pxd-dock__chute-title", btn);
      t.textContent = `→ ${label}`;
      el(doc, "span", "pxd-dock__chute-n", btn);
      paintDockCount(btn, counts.get(u) || 0);
      btn.addEventListener("click", () => { jump(u); });
      btn.addEventListener("pointerenter", () => showWire(u));
      btn.addEventListener("pointerleave", () => { if (target !== u) hideWire(); });
      dock.entries.set(u, btn);
    }
    if (target) dock.entries.get(target)?.classList?.add("pxd-dock__chute--over");
    dock.sig = sig;
  };

  // The dock entry under a screen point, or null. Entry rects are read once per gesture (`key`), not per move.
  let rectKey = null;
  let rectList = null;
  const dockAt = (client, key = null) => {
    if (!dock || !client) return null;
    if (!rectList || key === null || key !== rectKey) {
      const b = board();
      rectList = [];
      for (const [u, btn] of dock.entries) {
        if (!b?.items.get(u)?.chute?.ok) continue;
        const r = btn.getBoundingClientRect?.();
        if (r && r.width > 0) rectList.push([u, r]);
      }
      rectKey = key;
    }
    for (const [u, r] of rectList) {
      if (client.x >= r.left && client.x <= r.right && client.y >= r.top && client.y <= r.bottom) return u;
    }
    return null;
  };

  return {
    countOf: (uid) => counts.get(uid) || 0,
    hover: (uid) => { if (uid) showWire(uid); else if (!target) hideWire(); },
    dragOver: (uid) => { markTarget(uid); if (uid) showWire(uid); else hideWire(); },
    send: (uid, uids) => onSend(uid, uids),
    noteSent,
    jump,
    dockAt,
    syncDock,
    backShown: () => Boolean(back),
    dispose: () => { hideWire(); hideBack(); markTarget(null); dock?.wrap.remove(); dock = null; },
  };
}

const paintDockCount = (btn, count) => {
  const node = btn.querySelector?.(".pxd-dock__chute-n");
  const text = count > 0 ? String(count) : "";
  if (node && node.textContent !== text) node.textContent = text;
};
