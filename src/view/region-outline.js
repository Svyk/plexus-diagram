// REG-3. A fixed root over one outline image. mountRegionMark draws the rectangle.

import { mountRegionMark } from "./region-mark.js";
import { markFloat } from "./float-surface.js";

export const OUTLINE_TOAST = {
  ready: "The image is not ready",
  copied: "Region made, ref copied",
  notImage: "That block is not an image",
  failed: "The region was not saved",
};

export function outlineToast(doc, message) {
  return pageToast(doc, { message }).close;
}

// R7 A3: the page's own toast, for when the Atlas is closed: `ms` 0 stays, an `action` adds a button that closes the
// toast and runs it. Returns { update, close }.
const livePageToasts = new Set();
export function pageToast(doc, { message = "", ms = 2400, action = null } = {}) {
  if (!doc?.body || !message) return { update() {}, close() {} };
  const node = doc.createElement("div");
  node.className = "pxd-outline-toast";
  node.setAttribute("role", "status");
  const text = doc.createElement("span");
  text.textContent = message;
  node.append(text);
  const dark = doc.documentElement?.classList?.contains?.("bp3-dark");
  node.style.position = "fixed";
  node.style.left = "16px";
  // Toasts that are up at the same time stack upward instead of covering each other.
  node.style.bottom = `${16 + 40 * livePageToasts.size}px`;
  node.style.zIndex = "90";
  node.style.padding = "6px 8px";
  node.style.border = `1px solid ${dark ? "#fff" : "#1f2937"}`;
  node.style.background = "transparent";
  node.style.boxShadow = "none";
  node.style.color = "inherit";
  // An action toast sits over the page for seconds: it needs a ground of its own to stay readable.
  if (action?.label) node.style.background = dark ? "#202b33" : "#ffffff";
  let timer = null;
  const close = () => {
    globalThis.clearTimeout(timer);
    livePageToasts.delete(node);
    node.remove();
  };
  if (action?.label) {
    const b = doc.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.style.cssText = "margin:0 0 0 10px;padding:0 2px;border:0;background:transparent;color:inherit;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer";
    b.addEventListener("mousedown", (ev) => ev.stopPropagation());
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      close();
      try { action.run?.(); } catch { /* action */ }
    });
    node.append(b);
  }
  doc.body.append(node);
  livePageToasts.add(node);
  if (Number(ms) > 0) timer = globalThis.setTimeout(close, Number(ms));
  return { update(next) { text.textContent = String(next); }, close };
}

function placeRoot(root, img) {
  const box = img.getBoundingClientRect();
  const style = root.style;
  style.position = "fixed";
  style.left = `${box.left}px`;
  style.top = `${box.top}px`;
  style.width = `${box.width}px`;
  style.height = `${box.height}px`;
  style.overflow = "visible";
  style.margin = "0";
  style.padding = "0";
  style.background = "transparent";
  style.border = "none";
  style.borderRadius = "0";
  style.boxShadow = "none";
  style.contain = "none";
  style.zIndex = "80";
}

export function mountOutlineRegion({ doc = globalThis.document, img, onConfirm, onCancel } = {}) {
  const noop = { destroy() {} };
  if (!doc?.body || !img || typeof img.getBoundingClientRect !== "function") return noop;

  const root = doc.createElement("div");
  root.className = "pxd-root";
  // Fix R3: a floating surface on the body: a board behind it leaves its keys.
  markFloat(root);
  placeRoot(root, img);
  doc.body.append(root);

  let dead = false;
  const offs = [];
  const listen = (target, type, fn, opts) => {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(type, fn, opts);
    offs.push(() => target.removeEventListener(type, fn, opts));
  };

  const teardown = () => {
    if (dead) return;
    dead = true;
    mark?.destroy?.();
    offs.splice(0).forEach((off) => { try { off(); } catch { /* already gone */ } });
    root.remove();
  };

  const follow = () => {
    if (dead) return;
    if (img.isConnected === false) {
      teardown();
      onCancel?.();
      return;
    }
    placeRoot(root, img);
  };

  listen(doc, "scroll", follow, true);
  const view = doc.defaultView;
  if (view && view !== doc) listen(view, "resize", follow);

  const arm = globalThis.setTimeout(() => {
    if (dead) return;
    listen(doc, "pointerdown", (event) => {
      if (dead || root.contains(event.target)) return;
      teardown();
      onCancel?.();
    }, true);
  }, 0);
  offs.push(() => globalThis.clearTimeout(arm));

  const mark = mountRegionMark({
    doc,
    root,
    img,
    onConfirm: (value) => {
      teardown();
      onConfirm?.(value);
    },
    onCancel: () => {
      teardown();
      onCancel?.();
    },
  });

  return { destroy: teardown, root };
}
