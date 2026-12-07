// The Plexus Diagrams button in Roam's top bar (docs/spec-plexus-atlas.md section 7, "Top bar button"). Start code: one
// span with Roam's own top-bar button classes, three listeners on it, no observer and no timer of its own. Roam
// re-renders the left side of the bar when the left sidebar opens or closes, and other extensions insert into it later,
// so the feature's reconcile() calls ensure(), which puts the button back only when it is missing or out of place.
//
// The class must not contain the Atlas view's class prefix (see atlas-tab.js).
import { FLYOUT_TOPBAR_MS, HOVER_PREWARM_MS, NAV_LABEL, plexusGlyph } from "./atlas-tab.js";

export const TOPBAR_CLASS = "pxd-topbar-diagrams";

const BAR = ".rm-topbar";
const LEFT_SPACER = "rm-topbar__left-spacer";
const ARROW = ".rm-topbar__arrow-button";
const OPEN_LEFT_SIDEBAR = ".rm-open-left-sidebar-btn";

// Where the button goes in `bar`: before the flexible left spacer, so it ends the left-hand group (after the back and
// forward arrows and after other extensions' buttons there); else after the last arrow; else after the open-sidebar
// button; else first.
export function findTopbarPlace(bar) {
  if (!bar) return null;
  const spacer = bar.querySelector?.(`.${LEFT_SPACER}`);
  if (spacer) return { bar, ref: spacer, where: "before" };
  const arrows = bar.querySelectorAll?.(ARROW) || [];
  const arrow = arrows[arrows.length - 1];
  if (arrow) return { bar, ref: arrow, where: "after" };
  const opener = bar.querySelector?.(OPEN_LEFT_SIDEBAR);
  if (opener) return { bar, ref: opener, where: "after" };
  return { bar, ref: null, where: "first" };
}

function isPlaced(node, place) {
  if (!node?.isConnected) return false;
  if (place.where === "before") return node.parentElement === place.ref.parentElement && node.nextElementSibling === place.ref;
  if (place.where === "after") return node.parentElement === place.ref.parentElement && node.previousElementSibling === place.ref;
  return node.parentElement === place.bar && place.bar.children?.[0] === node;
}

export function createTopbarButton({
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
  flyoutMs = FLYOUT_TOPBAR_MS,
} = {}) {
  let node = null;
  let hoverTimer = null;
  let open = false;
  const offs = [];

  // pointerleave is attached only while a hover timer runs, as on the sidebar entry.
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
  const paintOpen = () => {
    node.classList.toggle("bp3-active", open);
    node.setAttribute("aria-pressed", open ? "true" : "false");
  };

  function build() {
    node = doc.createElement("span");
    node.className = `bp3-button bp3-minimal bp3-small ${TOPBAR_CLASS}`;
    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    node.setAttribute("title", NAV_LABEL);
    node.setAttribute("aria-label", NAV_LABEL);
    // bp3-icon takes Blueprint's icon colour in both themes, the colour of the neighbouring buttons' icons.
    const svg = plexusGlyph(doc, `bp3-icon ${TOPBAR_CLASS}__icon`);
    if (svg) node.append(svg);
    paintOpen();
    on("click", (event) => {
      event?.preventDefault?.();
      cancelHover();
      onToggle();
    });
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

  // Puts the button where findTopbarPlace() says when it is missing or elsewhere; touches nothing when it is already
  // there. Returns true when it is in the bar.
  function ensure() {
    if (!enabled()) {
      if (node?.isConnected) remove();
      return false;
    }
    // The usual case, read without a query: in place before the left spacer.
    if (node?.isConnected && node.nextElementSibling?.classList?.contains?.(LEFT_SPACER)) return true;
    const place = findTopbarPlace(doc?.querySelector?.(BAR));
    if (!place) return false;
    if (!node) build();
    if (isPlaced(node, place)) return true;
    if (place.where === "before") place.ref.before(node);
    else if (place.where === "after") place.ref.after(node);
    else place.bar.prepend(node);
    return true;
  }

  // The shell calls this when the Atlas shows and when it hides, however it hides.
  function setOpen(value) {
    const next = Boolean(value);
    if (next === open) return;
    open = next;
    if (node) paintOpen();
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
