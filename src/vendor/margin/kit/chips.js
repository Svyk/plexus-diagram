// Link chips of one note: label (click to rename), target preview (click to
// open), x (unlink). Rendered into a host element; events go out through
// callbacks. Chips are diffed by link key so focus survives an update.

import { button, checkMount, listenerBag, make, truncate } from "./dom.js";
import { applyTheme, resolveTheme } from "./theme.js";

// The longest preview a chip holds. CSS cuts it to what fits (one line, or two in a narrow list).
const PREVIEW_MAX = 80;

export function linkKey(link) {
  return [
    link.attrUid || "", link.valueUid || "", link.label || "", link.target || "",
    link.quote || "", link.index ?? "", link.implicit ? "i" : "",
  ].join("|");
}

export function isImplicit(link) {
  return !!link.implicit || (link.form === "child" && !link.label);
}

function describeLink(link, describe) {
  const extra = (describe && describe(link)) || {};
  const missing = !!(extra.missing ?? link.missing);
  const elsewhere = !missing && !!(extra.elsewhere ?? link.elsewhere);
  const raw = extra.text ?? link.preview ?? link.quote ?? (link.target ? `((${link.target}))` : "");
  return { missing, elsewhere, text: missing ? "missing block" : truncate(raw, PREVIEW_MAX), full: String(raw ?? "") };
}

const previewText = (doc, text) => make(doc, "span", { className: "mgn-chip__text", text });

function renderChip(doc, link, info) {
  const li = make(doc, "li", { className: "mgn-chip" });
  li.classList.toggle("mgn-chip--missing", info.missing);
  li.classList.toggle("mgn-chip--elsewhere", info.elsewhere);
  li.classList.toggle("mgn-chip--implicit", isImplicit(link));
  if (isImplicit(link)) {
    li.append(make(doc, "span", { className: "mgn-chip__label mgn-chip__label--fixed", attrs: { title: "Note under this highlight" }, text: "on" }));
  } else {
    li.append(button(doc, "mgn-chip__label", `Rename label ${link.label}`, link.label));
  }
  if (info.missing) {
    li.append(make(doc, "span", { className: "mgn-chip__target mgn-chip__target--missing", attrs: { title: `Block ${link.target || ""} no longer exists` } }, [previewText(doc, info.text)]));
  } else {
    const where = info.elsewhere ? ", elsewhere" : "";
    const open = button(doc, "mgn-chip__target", `Open ${info.full}${where}`);
    open.setAttribute("title", info.full || info.text);
    open.append(previewText(doc, info.text));
    if (info.elsewhere) open.append(make(doc, "span", { className: "mgn-chip__where", attrs: { "aria-hidden": "true" }, text: " ↗" }));
    li.append(open);
  }
  if (!isImplicit(link)) {
    const label = info.missing ? `Remove missing link ${link.label}` : `Unlink ${link.label} from ${info.full}`;
    li.append(button(doc, "mgn-chip__x", label, "×"));
  }
  return li;
}

function sameInfo(a, b) {
  return a.missing === b.missing && a.elsewhere === b.elsewhere && a.text === b.text && a.full === b.full;
}

export function createChips(container, {
  links = [],
  owner,
  theme,
  describe,
  onRename,
  onUnlink,
  onOpen,
  onHover,
  isolate = true,
} = {}) {
  const allowed = checkMount(container, owner);
  if (!allowed.ok) return allowed;
  const doc = container.ownerDocument;
  const bag = listenerBag();
  const wrap = make(doc, "div", { className: "mgn-root mgn-chipset" });
  const list = make(doc, "ul", { className: "mgn-chips", attrs: { "aria-label": "Links" } });
  wrap.append(list);
  const themed = () => !!container.closest(".mgn-light, .mgn-dark");
  if (!themed()) applyTheme(wrap, resolveTheme(container, theme));
  container.append(wrap);

  const rows = new Map(); // key -> { li, link, info }
  const rowOf = (node) => {
    const li = node?.closest?.(".mgn-chip");
    if (!li || !list.contains(li)) return null;
    for (const row of rows.values()) if (row.li === li) return row;
    return null;
  };

  bag.on(list, "click", (e) => {
    const btn = e.target.closest?.("button");
    const row = rowOf(btn);
    if (!btn || !row) return;
    e.preventDefault();
    if (btn.classList.contains("mgn-chip__label")) onRename?.(row.link, btn);
    else if (btn.classList.contains("mgn-chip__x")) onUnlink?.(row.link);
    else if (btn.classList.contains("mgn-chip__target")) onOpen?.(row.link);
  });
  let hovered = null;
  const hover = (row) => {
    const link = row ? row.link : null;
    if (link === hovered) return;
    hovered = link;
    onHover?.(link);
  };
  bag.on(list, "pointerover", (e) => hover(rowOf(e.target)));
  bag.on(list, "pointerleave", () => hover(null));
  bag.on(list, "focusin", (e) => hover(rowOf(e.target)));
  bag.on(list, "focusout", (e) => { if (!list.contains(e.relatedTarget)) hover(null); });
  if (isolate) for (const type of ["pointerdown", "mousedown", "click"]) bag.on(wrap, type, (e) => e.stopPropagation());

  const update = (next) => {
    const seen = new Set();
    let i = 0;
    for (const link of next || []) {
      const key = linkKey(link);
      if (seen.has(key)) continue;
      seen.add(key);
      const info = describeLink(link, describe);
      let row = rows.get(key);
      if (!row || !sameInfo(row.info, info) || row.link.label !== link.label) {
        const li = renderChip(doc, link, info);
        if (row) {
          list.insertBefore(li, row.li);
          row.li.remove();
        }
        row = { li, link, info };
        rows.set(key, row);
      } else {
        row.link = link;
      }
      if (list.childNodes[i] !== row.li) list.insertBefore(row.li, list.childNodes[i] || null);
      i += 1;
    }
    for (const [key, row] of rows) {
      if (seen.has(key)) continue;
      row.li.remove();
      rows.delete(key);
    }
    wrap.classList.toggle("mgn-chipset--empty", rows.size === 0);
  };
  update(links);

  return {
    ok: true,
    element: wrap,
    update,
    get size() { return rows.size; },
    focusFirst() {
      const first = list.querySelector("button");
      first?.focus();
      return !!first;
    },
    refreshTheme(explicit) {
      if (!themed()) applyTheme(wrap, resolveTheme(container, explicit ?? theme));
    },
    destroy() {
      bag.clear();
      wrap.remove();
      rows.clear();
    },
  };
}
