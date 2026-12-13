// S1-b: a mind map card's body. The card's block is the root and its outline is the tree (model/mind-tree.js lays it
// out). One SVG draws every connector; each node is a positioned box keyed by its block uid, reused across repaints
// so a change moves (and glides) only what moved. A node's text paints plain; one with Roam markup is handed to
// `queueRich`, the card rows' budgeted queue, which upgrades it through the rows' renderer (links, bold, tags, refs)
// in idle slices, nodes on screen first. With no queue (a bare body) markup renders at once.
// Nothing here writes: the bubble and the node presses call back into the board view.
import { cssColor } from "../model/schema.js";
import { MIND_PAD, mindBranchColor, mindLinkPath } from "../model/mind-tree.js";

export { MIND_PAD };

const SVG_NS = "http://www.w3.org/2000/svg";
// Strings with Roam markup render through the row renderer; plain text stays a text node.
const MARKUP = /\[\[|\(\(|\*\*|__|\^\^|~~|#|\{\{|\]\(|`|\$\$|::/;

export const mindHasMarkup = (s) => MARKUP.test(String(s || ""));

export function createMindBody({
  doc = globalThis.document,
  body,
  renderText = null,
  unmount = null,
  // queueRich(uid, nodeEl): a node whose text has markup waits for upgrade(uid); dropRich(uid, nodeEl): it left.
  queueRich = null,
  dropRich = null,
} = {}) {
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const root = el("div", "pxd-mind", body);
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "pxd-mind__links");
  svg.setAttribute("aria-hidden", "true");
  root.append(svg);
  const nodes = new Map(); // uid -> { el, text, string, depth, root: rendered root | null, x, y, w, h, color }
  const links = new Map(); // "parent>child" -> path
  const bubbles = new Map(); // uid -> button
  let layout = null;
  let selected = "";

  const textOf = (rec, string, uid, now) => {
    if (rec.root) { try { unmount?.(rec.root); } catch { /* unmount */ } rec.root = null; }
    rec.text.replaceChildren();
    rec.rich = false;
    const markup = Boolean(renderText && mindHasMarkup(string));
    if (markup && (now || typeof queueRich !== "function")) {
      rec.pendingRich = false;
      rec.root = renderText(rec.text, string, uid) || null;
      rec.rich = true;
    } else {
      rec.text.textContent = layout?.nodes.get(uid)?.text || String(string || "");
      rec.pendingRich = markup;
      if (markup) queueRich(uid, rec.el);
    }
  };

  const upgrade = (uid) => {
    const rec = nodes.get(uid);
    if (!rec || rec.rich || !rec.pendingRich || rec.editing) return;
    textOf(rec, rec.string, uid, true);
  };

  const paint = (nextLayout, { dx = 0, dy = 0, dark = false } = {}) => {
    layout = nextLayout;
    if (!layout) return;
    root.dataset.dir = layout.mind?.dir || "right";
    root.classList.toggle("pxd-mind--mono", layout.mind?.colors === "mono");
    const seen = new Set();
    for (const uid of layout.order) {
      const n = layout.nodes.get(uid);
      seen.add(uid);
      let rec = nodes.get(uid);
      if (!rec) {
        const node = el("div", `pxd-mind__node pxd-mind__node--d${Math.min(n.depth, 2)}`, root);
        node.setAttribute("data-mind-node", uid);
        node.setAttribute("data-pxd-row", uid);
        node.setAttribute("data-uid", uid);
        const text = el("div", "pxd-mind__text", node);
        rec = { el: node, text, string: null, depth: n.depth, root: null, x: NaN, y: NaN, w: 0, h: 0, color: "", rich: false, pendingRich: false };
        nodes.set(uid, rec);
      }
      if (rec.depth !== n.depth) {
        rec.el.classList.remove(`pxd-mind__node--d${Math.min(rec.depth, 2)}`);
        rec.el.classList.add(`pxd-mind__node--d${Math.min(n.depth, 2)}`);
        rec.depth = n.depth;
      }
      const x = n.x - dx;
      const y = n.y - dy;
      if (x !== rec.x || y !== rec.y) { rec.el.style.transform = `translate(${x}px, ${y}px)`; rec.x = x; rec.y = y; }
      if (n.w !== rec.w || n.h !== rec.h) { rec.el.style.width = `${n.w}px`; rec.el.style.height = `${n.h}px`; rec.w = n.w; rec.h = n.h; }
      const color = mindBranchColor(layout, uid) || "";
      if (color !== rec.color) {
        if (color) rec.el.style.setProperty("--pxd-mind-c", cssColor(color, "line"));
        else rec.el.style.removeProperty?.("--pxd-mind-c");
        rec.color = color;
      }
      rec.el.style.setProperty("--pxd-mind-fs", `${n.font}px`);
      if (rec.string !== n.string && !rec.editing) { rec.string = n.string; textOf(rec, n.string, uid, false); }
      rec.el.classList.toggle("pxd-mind__node--closed", n.hidden > 0);
      rec.el.classList.toggle("pxd-mind__node--selected", uid === selected);
      // The count bubble of a closed node (or one past the node cap): a click opens it.
      let bubble = bubbles.get(uid);
      if (n.hidden > 0) {
        if (!bubble) {
          bubble = el("button", "pxd-mind__count", root);
          bubble.type = "button";
          bubble.setAttribute("data-mind-open", uid);
          bubble.setAttribute("data-tip", "mind.count");
          bubbles.set(uid, bubble);
        }
        const vertical = layout.mind?.dir === "down";
        const bx = vertical ? x + n.w / 2 - 11 : x + n.w + 4;
        const by = vertical ? y + n.h + 4 : y + n.h / 2 - 10;
        bubble.style.transform = `translate(${bx}px, ${by}px)`;
        bubble.textContent = String(n.hidden);
        bubble.setAttribute("aria-label", `Show ${n.hidden} hidden ${n.hidden === 1 ? "node" : "nodes"}`);
        if (color) bubble.style.setProperty("--pxd-mind-c", cssColor(color, "line"));
      } else if (bubble) { bubble.remove(); bubbles.delete(uid); }
    }
    for (const [uid, rec] of nodes) {
      if (seen.has(uid)) continue;
      if (rec.root) { try { unmount?.(rec.root); } catch { /* unmount */ } }
      if (rec.pendingRich) { try { dropRich?.(uid, rec.el); } catch { /* queue */ } }
      rec.el.remove();
      nodes.delete(uid);
    }
    for (const [uid, b] of bubbles) if (!seen.has(uid)) { b.remove(); bubbles.delete(uid); }
    // Connectors: one path per parent and child, in the same local frame as the nodes.
    const want = new Set();
    for (const [p, c] of layout.links) {
      const k = `${p}>${c}`;
      want.add(k);
      let path = links.get(k);
      if (!path) {
        path = doc.createElementNS(SVG_NS, "path");
        path.setAttribute("class", "pxd-mind__link");
        svg.append(path);
        links.set(k, path);
      }
      const child = layout.nodes.get(c);
      path.setAttribute("class", `pxd-mind__link pxd-mind__link--d${Math.min(child.depth, 2)}`);
      const d = shift(mindLinkPath(layout, p, c), -dx, -dy);
      if (path.getAttribute("d") !== d) {
        path.setAttribute("d", d);
        // The CSS d property is what glides; the attribute stays for exports and the stub DOM.
        if (path.style) path.style.d = `path("${d}")`;
      }
      const color = mindBranchColor(layout, c);
      if (color) path.style?.setProperty?.("--pxd-mind-c", cssColor(color, "line"));
    }
    for (const [k, path] of links) if (!want.has(k)) { path.remove(); links.delete(k); }
    svg.setAttribute("width", String(layout.bounds.w + MIND_PAD * 2));
    svg.setAttribute("height", String(layout.bounds.h + MIND_PAD * 2));
    void dark;
  };

  return {
    el: root,
    paint,
    layout: () => layout,
    nodeEl: (uid) => nodes.get(uid)?.el || null,
    textEl: (uid) => nodes.get(uid)?.text || null,
    select(uid) {
      if (selected === uid) return;
      nodes.get(selected)?.el.classList.remove("pxd-mind__node--selected");
      selected = uid || "";
      nodes.get(selected)?.el.classList.add("pxd-mind__node--selected");
    },
    selected: () => selected,
    // While a node is edited its text box belongs to Roam's editor; a repaint leaves it alone.
    setEditing(uid, on) {
      const rec = nodes.get(uid);
      if (!rec) return null;
      rec.editing = Boolean(on);
      rec.el.classList.toggle("pxd-mind__node--editing", Boolean(on));
      root.classList.toggle("pxd-mind--typing", Boolean(on));
      if (on) {
        if (rec.root) { try { unmount?.(rec.root); } catch { /* unmount */ } rec.root = null; }
        rec.text.replaceChildren();
      } else {
        rec.string = null; // repaint the text on the next paint
      }
      return rec.text;
    },
    upgrade,
    dispose() {
      for (const rec of nodes.values()) if (rec.root) { try { unmount?.(rec.root); } catch { /* unmount */ } }
      nodes.clear();
      links.clear();
      bubbles.clear();
      root.remove();
    },
  };
}

// Moves every coordinate of an M/C path by (dx, dy).
function shift(d, dx, dy) {
  if (!dx && !dy) return d;
  let i = 0;
  return d.replace(/-?\d+(?:\.\d+)?/g, (v) => {
    const out = Number(v) + (i % 2 ? dy : dx);
    i += 1;
    return String(Math.round(out * 10) / 10);
  });
}

// The keys a mind map owns while one of its nodes is selected (editing: false) or edited (editing: true).
// Returns { action, ... } or null when the key is not the map's (Roam's while editing, the board's otherwise).
// Selected: Tab child, Shift+Tab parent, Enter sibling below, Shift+Enter above, F2 or a printable key edits,
// Delete removes (with its branch), Option/Alt+Delete removes the node and keeps its children, arrows travel,
// Cmd/Ctrl+Up and Down reorder, Escape lets go. The root edits on Enter and is not deleted from here. Editing: Enter and Tab end the edit and add; Escape ends it; an open autocomplete keeps all three.
export function mindKeyAction(ev, { editing = false, root = false, autocomplete = false } = {}) {
  const key = String(ev?.key || "");
  const mod = Boolean(ev?.metaKey || ev?.ctrlKey);
  const shift = Boolean(ev?.shiftKey);
  const alt = Boolean(ev?.altKey);
  if (editing) {
    if (autocomplete || mod || alt) return null;
    if (key === "Escape") return { action: "end" };
    if (key === "Enter" && !shift) return root ? { action: "end" } : { action: "sibling", commit: true };
    if (key === "Tab" && !shift) return { action: "child", commit: true };
    return null;
  }
  if (alt) {
    if (mod || shift || !(key === "Delete" || key === "Backspace")) return null;
    return root ? null : { action: "delete-keep-children" };
  }
  if (mod) {
    if (shift) return null;
    if (key === "ArrowUp") return root ? null : { action: "reorder", step: -1 };
    if (key === "ArrowDown") return root ? null : { action: "reorder", step: 1 };
    return null;
  }
  if (key === "Tab") return shift ? { action: "parent" } : { action: "child" };
  if (key === "Enter") {
    if (root) return { action: "edit" };
    return shift ? { action: "sibling", above: true } : { action: "sibling" };
  }
  if (key === "F2") return { action: "edit" };
  if (key === "Escape") return { action: "deselect" };
  if (key === "Delete" || key === "Backspace") return root ? null : { action: "delete" };
  if (key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight") return { action: "move", key };
  if (key.length === 1 && key !== " ") return { action: "edit", text: key };
  return null;
}
