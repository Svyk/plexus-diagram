// Small DOM helpers shared by the kit pieces. No Roam API.

let counter = 0;

export function nextId(prefix = "mgn") {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function docOf(node) {
  return node?.ownerDocument || (node?.nodeType === 9 ? node : null) || globalThis.document || null;
}

export function winOf(node) {
  return docOf(node)?.defaultView || globalThis.window || null;
}

export function make(doc, tag, { className, attrs, text } = {}, children = []) {
  const el = doc.createElement(tag);
  if (className) el.setAttribute("class", className);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v === true ? "" : String(v));
  if (text != null) el.textContent = String(text);
  for (const child of children) if (child) el.append(child);
  return el;
}

export function button(doc, className, label, text) {
  return make(doc, "button", { className, attrs: { type: "button", "aria-label": label, title: label }, text });
}

export const OWNER_ATTR = "data-mgn-owner";

// A host marks an element so that no other kit host draws a margin inside it.
export function markOwner(el, owner) {
  if (!el || !owner) throw new TypeError("markOwner needs an element and an owner name");
  const before = el.getAttribute(OWNER_ATTR);
  el.setAttribute(OWNER_ATTR, owner);
  return () => {
    if (el.getAttribute(OWNER_ATTR) !== owner) return;
    if (before == null) el.removeAttribute(OWNER_ATTR);
    else el.setAttribute(OWNER_ATTR, before);
  };
}

export function ownerOf(el) {
  const marked = el?.closest?.(`[${OWNER_ATTR}]`);
  return marked ? marked.getAttribute(OWNER_ATTR) : null;
}

export function checkMount(root, owner) {
  if (!root || root.nodeType !== 1) return { ok: false, reason: "no-root" };
  const found = ownerOf(root);
  if (found != null && found !== owner) return { ok: false, reason: "owned", owner: found };
  return { ok: true };
}

// Rect of an element in the coordinates of root (root's content box origin,
// scroll included), as { x, y, w, h }.
export function rectIn(root, el) {
  const r = el.getBoundingClientRect();
  const o = root.getBoundingClientRect();
  return {
    x: r.left - o.left + (root.scrollLeft || 0),
    y: r.top - o.top + (root.scrollTop || 0),
    w: r.width,
    h: r.height,
  };
}

export function pointIn(root, clientX, clientY) {
  const o = root.getBoundingClientRect();
  return { x: clientX - o.left + (root.scrollLeft || 0), y: clientY - o.top + (root.scrollTop || 0) };
}

export function frame(win, cb) {
  if (win?.requestAnimationFrame) {
    const id = win.requestAnimationFrame(cb);
    return () => win.cancelAnimationFrame?.(id);
  }
  const id = (win || globalThis).setTimeout(cb, 16);
  return () => (win || globalThis).clearTimeout(id);
}

// Listeners registered through a bag are all removed by bag.clear().
export function listenerBag() {
  const items = [];
  return {
    on(target, type, fn, options) {
      target.addEventListener(type, fn, options);
      const entry = () => target.removeEventListener(type, fn, options);
      items.push(entry);
      return () => {
        const i = items.indexOf(entry);
        if (i >= 0) items.splice(i, 1);
        entry();
      };
    },
    clear() {
      for (const off of items.splice(0).reverse()) off();
    },
    get size() { return items.length; },
  };
}

export function stopKeys(bag, el) {
  const stop = (e) => e.stopPropagation();
  bag.on(el, "keydown", stop);
  bag.on(el, "keyup", stop);
  bag.on(el, "keypress", stop);
}

export function truncate(text, max = 40) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
