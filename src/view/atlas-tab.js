// The Plexus Diagrams entry in Roam's left sidebar (docs/spec-plexus-atlas.md section 7). Start code: one node and four
// listeners on it, inserted at load. Roam keeps .roam-sidebar-content mounted through collapse, reopen and navigation,
// so there is no observer: the feature's reconcile() calls ensure(), which only looks the anchor up when the node has
// left the document.
//
// The class must not contain the Atlas view's class prefix: the CSS splitter keeps every rule of a prefix start code
// spells in the core stylesheet, which would pull the whole Atlas stylesheet out of its lazy piece.

export const NAV_CLASS = "pxd-nav-diagrams";
export const NAV_LABEL = "Plexus Diagrams";
export const HOVER_PREWARM_MS = 80;
// The board finder opens after this long on the sidebar entry, and after FLYOUT_TOPBAR_MS on the top bar button.
export const FLYOUT_SIDEBAR_MS = 250;
export const FLYOUT_TOPBAR_MS = 400;

const SVG_NS = "http://www.w3.org/2000/svg";
// Three linked cards: the Plexus glyph. The top bar button draws the same one.
const GLYPH = "M2.5 3.5h4v3h-4zM9.5 2.5h4v3h-4zM6 10.5h4v3H6zM6.5 5l3-1.5M4.5 6.5L7 10.5M11.5 5.5L9 10.5";

// The 16 px glyph as an <svg> with `className`, or null where the document cannot make SVG.
export function plexusGlyph(doc, className) {
  if (typeof doc?.createElementNS !== "function") return null;
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", GLYPH);
  svg.append(path);
  return svg;
}

// Insertion points, in order: after All Pages, after Graph Overview, after Daily Notes, before the starred pages.
const ANCHORS = [
  [".rm-left-sidebar__all-pages", "after"],
  [".rm-left-sidebar__graph-overview", "after"],
  [".rm-left-sidebar__daily-notes", "after"],
  [".starred-pages-wrapper", "before"],
];

export function findNavAnchor(doc) {
  const content = doc?.querySelector?.(".roam-sidebar-content");
  if (!content) return null;
  for (const [selector, where] of ANCHORS) {
    const node = content.querySelector?.(selector);
    if (node) return { node, where };
  }
  return null;
}

export function createAtlasTab({
  doc = globalThis.document,
  win = globalThis.window,
  enabled = () => true,
  onToggle = () => {},
  onIntent = () => {},
  hoverMs = HOVER_PREWARM_MS,
  // The board finder (N1): resting `flyoutMs` on the entry calls onFlyout(node) after the prewarm; onHoverEnter and
  // onHoverLeave tell an open flyout where the pointer is. Without onFlyout the entry behaves as before.
  onFlyout = null,
  onHoverEnter = () => {},
  onHoverLeave = () => {},
  flyoutMs = FLYOUT_SIDEBAR_MS,
} = {}) {
  let node = null;
  let hoverTimer = null;
  let open = false;
  const offs = [];

  // pointerleave is attached only while a hover timer runs: closed and idle, the entry has three listeners (spec 2).
  // With a flyout it stays from pointerenter to pointerleave, so an open flyout learns the pointer left the entry.
  const flyout = typeof onFlyout === "function";
  let leaveOn = false;
  const dropLeave = () => {
    if (!leaveOn) return;
    leaveOn = false;
    node?.removeEventListener?.("pointerleave", onLeave);
  };
  const onLeave = () => {
    cancelHover();
    dropLeave();
    if (flyout) { try { onHoverLeave(); } catch { /* flyout gone */ } }
  };
  const cancelHover = () => {
    if (hoverTimer == null) return;
    win?.clearTimeout?.(hoverTimer);
    hoverTimer = null;
    if (!flyout) dropLeave();
  };
  const on = (type, fn) => {
    node.addEventListener(type, fn);
    offs.push(() => node.removeEventListener(type, fn));
  };

  function build() {
    node = doc.createElement("div");
    node.className = `log-button ${NAV_CLASS}`;
    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    node.setAttribute("aria-label", NAV_LABEL);
    node.setAttribute("aria-pressed", open ? "true" : "false");
    const svg = plexusGlyph(doc, `${NAV_CLASS}__icon`);
    if (svg) node.append(svg);
    const label = doc.createElement("span");
    label.className = `${NAV_CLASS}__label`;
    label.textContent = NAV_LABEL;
    node.append(label);
    on("click", (event) => {
      event?.preventDefault?.();
      cancelHover();
      onToggle();
    });
    // A div with role="button" does not click on Enter or Space by itself.
    on("keydown", (event) => {
      if (event?.key !== "Enter" && event?.key !== " " && event?.key !== "Spacebar") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      cancelHover();
      onToggle();
    });
    on("pointerenter", () => {
      cancelHover();
      if (flyout) { try { onHoverEnter(); } catch { /* flyout gone */ } }
      hoverTimer = win?.setTimeout?.(() => {
        hoverTimer = null;
        if (!flyout) dropLeave();
        onIntent();
        // One timer at a time: the flyout's wait starts where the prewarm's ended.
        if (flyout && leaveOn) {
          hoverTimer = win?.setTimeout?.(() => {
            hoverTimer = null;
            try { onFlyout(node); } catch (error) { console.warn("[plexus-diagram] The board finder could not open", error); }
          }, Math.max(0, flyoutMs - hoverMs)) ?? null;
        }
      }, hoverMs) ?? null;
      if (hoverTimer != null && !leaveOn) {
        leaveOn = true;
        node.addEventListener("pointerleave", onLeave);
      }
    });
  }

  function remove() {
    cancelHover();
    dropLeave();
    node?.remove?.();
  }

  // Inserts the entry when it is missing. Returns true when it is in the document.
  function ensure() {
    if (!enabled()) {
      if (node?.isConnected) remove();
      return false;
    }
    if (node?.isConnected) return true;
    const anchor = findNavAnchor(doc);
    if (!anchor) return false;
    if (!node) build();
    if (anchor.where === "after") anchor.node.after(node);
    else anchor.node.before(node);
    return true;
  }

  // The shell calls this when the Atlas shows and when it hides, however it hides.
  function setOpen(value) {
    const next = Boolean(value);
    if (next === open) return;
    open = next;
    node?.setAttribute?.("aria-pressed", open ? "true" : "false");
  }

  return {
    ensure,
    remove,
    setOpen,
    node: () => node,
    dispose() {
      remove();
      for (const off of offs.splice(0)) {
        try { off(); } catch { /* gone */ }
      }
      node = null;
    },
  };
}
