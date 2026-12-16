// Small anchored popover for a link label: text input, recent labels, and
// validation through the host's checkLabel (the core's function, injected).
// Enter commits, Escape cancels, focus goes back to where it was.

import { button, checkMount, listenerBag, make, nextId, rectIn, stopKeys } from "./dom.js";
import { applyTheme, resolveTheme } from "./theme.js";

export const LABEL_MESSAGES = {
  empty: "Type a label.",
  "too-long": "60 characters at most.",
  "has-colons": "A label cannot contain a colon.",
  "line-break": "One line only.",
  reserved: "That name is reserved.",
  "pass-through": "That name is a pass-through attribute.",
  invalid: "Roam would not read that as an attribute name.",
};

const editors = new WeakMap();

function fallbackCheck(label) {
  const trimmed = String(label ?? "").trim();
  return trimmed ? { ok: true, label: trimmed } : { ok: false, reason: "empty" };
}

export function filterSuggestions(suggestions, typed, { limit = 8, exclude } = {}) {
  const q = String(typed || "").trim().toLowerCase();
  const skip = String(exclude ?? "").trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const s of suggestions || []) {
    const label = String(s || "").trim();
    const k = label.toLowerCase();
    if (!label || seen.has(k) || (skip && k === skip)) continue;
    seen.add(k);
    if (q && (!k.includes(q) || k === q)) continue;
    out.push(label);
    if (out.length >= limit) break;
  }
  return out;
}

export function openLabelEditor({
  root,
  anchor,
  value = "",
  suggestions = [],
  checkLabel,
  onCommit,
  onCancel,
  owner,
  theme,
  title = "Link label",
} = {}) {
  const allowed = checkMount(root, owner);
  if (!allowed.ok) return allowed;
  editors.get(root)?.cancel();
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const check = typeof checkLabel === "function" ? checkLabel : fallbackCheck;
  const bag = listenerBag();
  const returnTo = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : anchor;
  const msgId = nextId("mgn-msg");

  const el = make(doc, "div", { className: "mgn-root mgn-editor", attrs: { role: "dialog", "aria-label": title } });
  const input = make(doc, "input", {
    className: "mgn-editor__input",
    attrs: { type: "text", "aria-label": title, "aria-describedby": msgId, autocomplete: "off", spellcheck: "false" },
  });
  input.value = value;
  const msg = make(doc, "div", { className: "mgn-editor__msg", attrs: { id: msgId, "aria-live": "polite" } });
  const list = make(doc, "ul", { className: "mgn-editor__list", attrs: { "aria-label": "Recent labels" } });
  el.append(input, msg, list);
  applyTheme(el, resolveTheme(root, theme));
  root.append(el);

  // Below the anchor; above it when below would run past the visible part of the root (or the window); kept inside
  // the visible width.
  const place = () => {
    if (!anchor || !anchor.isConnected) return;
    const r = rectIn(root, anchor);
    const o = root.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const top0 = root.scrollTop || 0;
    const left0 = root.scrollLeft || 0;
    const winH = win?.innerHeight ? win.innerHeight - o.top : Infinity;
    const winW = win?.innerWidth ? win.innerWidth - o.left : Infinity;
    const visH = Math.min(root.clientHeight || o.height || Infinity, winH);
    const visW = Math.min(root.clientWidth || o.width || Infinity, winW);
    let top = r.y + r.h + 4;
    if (box.height && top + box.height > top0 + visH && r.y - 4 - box.height >= top0) top = r.y - 4 - box.height;
    let left = r.x;
    if (box.width && left + box.width > left0 + visW) left = Math.max(left0 + 4, left0 + visW - box.width - 4);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.classList.toggle("mgn-editor--above", top < r.y);
  };

  let options = [];
  let active = -1;
  let closed = false;
  let blurTimer = null;

  const renderOptions = () => {
    // Untouched input (the current label): offer every other label.
    const typed = input.value === value ? "" : input.value;
    options = filterSuggestions(suggestions, typed, { exclude: value });
    list.textContent = "";
    active = Math.min(active, options.length - 1);
    options.forEach((label, i) => {
      const li = make(doc, "li");
      const b = button(doc, "mgn-editor__option", `Use label ${label}`, label);
      b.setAttribute("data-index", String(i));
      if (i === active) {
        b.classList.add("mgn-editor__option--active");
        b.setAttribute("aria-current", "true");
      }
      li.append(b);
      list.append(li);
    });
    list.hidden = options.length === 0;
    place();
  };

  const validate = (candidate) => {
    const result = check(candidate);
    const bad = !result || !result.ok;
    input.setAttribute("aria-invalid", bad ? "true" : "false");
    msg.textContent = bad ? (LABEL_MESSAGES[result?.reason] || String(result?.reason || "Not a valid label.")) : "";
    return bad ? null : (result.label ?? String(candidate).trim());
  };

  const finish = () => {
    closed = true;
    if (blurTimer != null) win.clearTimeout(blurTimer);
    bag.clear();
    el.remove();
    if (editors.get(root) === api) editors.delete(root);
    if (returnTo && returnTo.isConnected && returnTo.focus) returnTo.focus({ preventScroll: true });
  };

  const commit = (candidate) => {
    if (closed) return false;
    const label = validate(candidate);
    if (label == null) {
      input.focus();
      return false;
    }
    finish();
    onCommit?.(label);
    return true;
  };

  const cancel = () => {
    if (closed) return;
    finish();
    onCancel?.();
  };

  bag.on(input, "input", () => {
    active = -1;
    renderOptions();
    if (input.getAttribute("aria-invalid") === "true") validate(input.value);
  });
  bag.on(input, "keydown", (e) => {
    // Stop here as well: closing removes the popover's own stop listener
    // in the middle of this dispatch.
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      commit(active >= 0 ? options[active] : input.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const slots = options.length + 1;
      active = ((active + 1 + step + slots) % slots) - 1;
      renderOptions();
    }
  });
  bag.on(list, "pointerdown", (e) => e.preventDefault());
  bag.on(list, "click", (e) => {
    const b = e.target.closest?.(".mgn-editor__option");
    if (b) commit(options[Number(b.getAttribute("data-index"))]);
  });
  bag.on(list, "keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); cancel(); }
  });
  bag.on(el, "focusout", () => {
    if (blurTimer != null) win.clearTimeout(blurTimer);
    blurTimer = win.setTimeout(() => {
      blurTimer = null;
      if (closed) return;
      if (doc.hasFocus && !doc.hasFocus()) return;
      if (!el.contains(doc.activeElement)) cancel();
    }, 0);
  });
  for (const type of ["pointerdown", "mousedown", "click"]) bag.on(el, type, (e) => e.stopPropagation());
  stopKeys(bag, el);

  renderOptions();
  input.focus({ preventScroll: true });
  input.select?.();

  const api = {
    ok: true,
    element: el,
    input,
    commit: () => commit(input.value),
    cancel,
    close: cancel,
    get open() { return !closed; },
    destroy: () => { if (!closed) finish(); },
  };
  editors.set(root, api);
  return api;
}
