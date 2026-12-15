// Poster P7: the board's "Highlight actions…" editor (lazy piece hlact). For each Roam highlight colour: none or one
// action. Suggested rules are offered, never on until Save. Save is one props write on the board (one undo step).
// Every key whose target is in the dialog is the dialog's (a window-capture handler); Escape cancels.

import { HL_ACTIONS, HL_ACTION_LABELS, HL_DEFAULT_RULES, HL_RULE_COLORS, hlRuleFor, normalizeHlRules } from "../model/hl-rules.js";
import { markFloat } from "./float-surface.js";

const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

// ctx: { doc, win, rules (the board's list), onSave(list) -> promise, onClose() }. Returns { el, close(), focus(), value() }.
export function openHlRulesEditor(ctx) {
  const { doc } = ctx;
  const win = ctx.win || doc.defaultView || globalThis;
  let closed = false;
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const root = el("div", "pxd-view-dialog pxd-hlrules");
  markFloat(root, { modal: true });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Highlight actions");
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "wheel", "keyup", "keypress", "paste", "copy", "cut"]) root.addEventListener(type, (event) => event.stopPropagation());
  const card = el("form", "pxd-view-dialog__card pxd-hlrules__card", root);
  card.addEventListener("submit", (event) => event.preventDefault());
  el("p", "pxd-hlrules__head", card).textContent = "Highlight actions";
  el("p", "pxd-hlrules__hint", card).textContent = "A new highlight in a colour with an action starts it. Ask AI actions send the highlight and its paragraph only.";
  const list = el("div", "pxd-hlrules__rows", card);
  const selects = new Map();
  const start = normalizeHlRules(ctx.rules);
  for (const color of HL_RULE_COLORS) {
    const row = el("label", "pxd-hlrules__row", list);
    const dot = el("span", `pxd-hlrules__dot pxd-hlrules__dot--${color}`, row);
    dot.setAttribute("aria-hidden", "true");
    el("span", "pxd-hlrules__name", row).textContent = cap(color);
    const pick = el("select", "pxd-input pxd-hlrules__pick", row);
    pick.setAttribute("aria-label", `${cap(color)} highlights`);
    pick.setAttribute("data-color", color);
    const none = el("option", "", pick);
    none.value = "";
    none.textContent = "None";
    for (const action of HL_ACTIONS) {
      const opt = el("option", "", pick);
      opt.value = action;
      opt.textContent = HL_ACTION_LABELS[action];
    }
    pick.value = hlRuleFor(start, color);
    selects.set(color, pick);
  }
  const value = () => normalizeHlRules([...selects].map(([color, pick]) => ({ color, action: pick.value })));
  const set = (rules) => { for (const [color, pick] of selects) pick.value = hlRuleFor(rules, color); };
  const actions = el("div", "pxd-view-dialog__actions", card);
  const button = (cls, text, run) => {
    const node = el("button", `pxd-btn ${cls}`, actions);
    node.type = "button";
    node.textContent = text;
    node.addEventListener("click", (event) => { event.preventDefault(); if (!node.disabled) run(); });
    return node;
  };
  button("pxd-hlrules__suggest", "Use suggested", () => set(HL_DEFAULT_RULES));
  button("pxd-hlrules__clear", "All off", () => set([]));
  button("pxd-hlrules__cancel", "Cancel", () => close());
  const save = button("pxd-hlrules__save", "Save", async () => {
    save.disabled = true;
    try { await ctx.onSave?.(value()); } finally { close(); }
  });

  const onKey = (event) => {
    if (closed || !root.contains?.(event.target)) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  win.addEventListener?.("keydown", onKey, true);
  root.addEventListener("keydown", (event) => event.stopPropagation());

  function close() {
    if (closed) return;
    closed = true;
    win.removeEventListener?.("keydown", onKey, true);
    root.remove?.();
    try { ctx.onClose?.(); } catch { /* host */ }
  }
  return {
    el: root,
    close,
    value,
    focus() { try { selects.get(HL_RULE_COLORS[0])?.focus?.({ preventScroll: true }); } catch { /* stub */ } },
    isOpen: () => !closed,
  };
}
