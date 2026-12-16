// Shared by the web and EPUB readers: character offsets of a selection point, and where painted highlights are.

// How many characters of `root` come before the DOM point (node, off). null when the point is not inside it.
export function textOffset(root, node, off) {
  let count = 0;
  let found = false;
  const walk = (n) => {
    if (found || !n) return;
    if (n === node) {
      if (n.nodeType === 3) count += off;
      else { const kids = [...(n.childNodes || [])]; for (let i = 0; i < off && i < kids.length; i += 1) count += String(kids[i].textContent || "").length; }
      found = true;
      return;
    }
    if (n.nodeType === 3) { count += String(n.textContent || "").length; return; }
    for (const c of [...(n.childNodes || [])]) walk(c);
  };
  walk(root);
  return found ? count : null;
}

export const KIND_LABEL = { highlight: "Highlight", underline: "Underline", bar: "Bar" };

// Cuts text at every highlight edge: [{ text, marks: [the ranges over it, outermost first] }].
export function layerRuns(text, ranges) {
  const list = (ranges || [])
    .map((r) => ({ ...r, start: Math.max(0, r.start), end: Math.min(text.length, r.end) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const cuts = [...new Set([0, text.length, ...list.flatMap((r) => [r.start, r.end])])].sort((a, b) => a - b);
  const runs = [];
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    runs.push({ text: text.slice(cuts[i], cuts[i + 1]), marks: list.filter((r) => r.start <= cuts[i] && r.end >= cuts[i + 1]) });
  }
  return runs;
}

// Appends the runs to parent; highlights over the same words nest, so each keeps its own <mark>.
// base is the pane's mark class (pxd-web-pane__mark, pxd-epub__mark).
export function paintRuns(doc, parent, runs, base) {
  for (const run of runs) {
    let at = parent;
    for (const m of run.marks) {
      const node = doc.createElement("mark");
      const color = m.color || "yellow";
      node.className = `${base} ${base}--${color} pxd-hl--${color}${m.mark ? ` ${base}--${m.mark}` : ""}`;
      node.setAttribute("data-pxd-mark", m.mark || "highlight");
      if (m.uid) {
        node.setAttribute("data-uid", m.uid);
        node.setAttribute("data-pxd-hl", m.uid);
      }
      at.append(node);
      at = node;
    }
    at.append(doc.createTextNode(run.text));
  }
}

// The boxes a painted element covers, one per line; none when it is not laid out.
export function clientRects(node) {
  let list = null;
  try { list = node?.getClientRects?.() || null; } catch { list = null; }
  const rects = list ? [...list] : [node?.getBoundingClientRect?.()];
  return rects.filter((r) => r && (r.width > 0 || r.height > 0));
}

// The bar kind: one upright line in the left margin of box (which must be positioned) beside the lines of each
// bar highlight. Bars over the same lines stand side by side. cls is the bar element's class.
export function paintEdges(doc, box, cls) {
  if (!box) return;
  for (const old of [...box.querySelectorAll(`.${cls}`)]) old.remove();
  const origin = box.getBoundingClientRect?.()?.top || 0;
  const spans = new Map();
  for (const node of box.querySelectorAll('[data-pxd-mark="bar"]')) {
    const uid = node.getAttribute("data-pxd-hl") || "";
    for (const r of clientRects(node)) {
      const span = spans.get(uid) || { top: Infinity, bottom: -Infinity, color: /pxd-hl--(\w+)/.exec(node.className)?.[1] || "yellow" };
      span.top = Math.min(span.top, r.top - origin);
      span.bottom = Math.max(span.bottom, r.bottom - origin);
      spans.set(uid, span);
    }
  }
  const lanes = [];
  for (const [uid, span] of [...spans].sort((a, b) => a[1].top - b[1].top)) {
    let lane = 0;
    while (lanes[lane] > span.top) lane += 1;
    lanes[lane] = span.bottom;
    const edge = doc.createElement("div");
    edge.className = `${cls} pxd-hl--${span.color}`;
    edge.setAttribute("data-pxd-hl", uid);
    edge.setAttribute("data-uid", uid);
    edge.style.top = `${Math.round(span.top)}px`;
    edge.style.height = `${Math.max(1, Math.round(span.bottom - span.top))}px`;
    edge.style.left = `${-9 - Math.min(lane, 2) * 4}px`;
    box.append(edge);
  }
}

// Calls run when one of the boxes changes size (a narrower pane, a drawer, bigger text, a picture that arrived).
// Returns the off switch.
export function watchSize(win, nodes, run) {
  const Observer = win?.ResizeObserver;
  const list = [nodes].flat().filter(Boolean);
  if (typeof Observer !== "function" || !list.length) return () => {};
  const observer = new Observer(() => run());
  for (const node of list) observer.observe(node);
  return () => observer.disconnect();
}

// The boxes of one highlight's painted words, in pane coordinates (client minus the pane's corner). Empty when the
// pane is closed or the passage is not rendered.
export function rectsOfHighlight(pane, box, markCls, uid) {
  if (!pane || !box || !uid) return [];
  const origin = pane.getBoundingClientRect?.() || { left: 0, top: 0 };
  const out = [];
  for (const node of box.querySelectorAll(`.${markCls}`)) {
    if (node.getAttribute("data-pxd-hl") !== uid) continue;
    for (const r of clientRects(node)) out.push({ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height });
  }
  return out;
}

// The highlight painted at a client point, its margin bar included; "" for none. Where highlights nest, the
// innermost one wins. Words scrolled out of `scroller` do not count.
export function highlightAtPoint(scroller, box, markCls, edgeCls, x, y) {
  if (!box) return "";
  const inside = (r) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
  const view = scroller?.getBoundingClientRect?.();
  if (view && view.width > 0 && view.height > 0 && !inside(view)) return "";
  let found = "";
  // Bars first, then words; in document order an inner mark comes after the one around it.
  for (const cls of [edgeCls, markCls]) {
    for (const node of box.querySelectorAll(`.${cls}`)) {
      if (clientRects(node).some(inside)) found = node.getAttribute("data-pxd-hl") || found;
    }
  }
  return found;
}

// Listeners for "the text was laid out again": after a repaint, a size change and a close.
export function layoutSignal() {
  const list = new Set();
  return {
    on(fn) {
      if (typeof fn !== "function") return () => {};
      list.add(fn);
      return () => { list.delete(fn); };
    },
    notify() {
      for (const fn of [...list]) { try { fn(); } catch { /* the listener's own fault */ } }
    },
    clear() { list.clear(); },
  };
}
