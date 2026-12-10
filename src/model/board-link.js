// R7 F1: a Roam link to a Plexus board opens the board on the surface (no Roam route). Pure: the DOM node, the event
// and the in-memory sources are passed in. Start code: the click handler runs before any board view is built.
//
// Forms (live survey, docs in the F1 report): a block alias `[text](((board)))` (`a.rm-alias--block[data-link-uid]`)
// and a Roam URL to the board in this graph (`a[href]` ending `#/app/<graph>/page/<board>`) navigate on click, in the
// main window and in the right sidebar. A block ref `((board))` renders the board itself, a search result carries no
// uid, a bullet and a references breadcrumb are outline navigation: those stay Roam's. Links inside a card are the
// board view's (openRefFromClick).
import { isDiagramString, isEnhancedProps } from "../discovery.js";

export const LINK_HOVER_MS = 150;
// A press that moved this far before the click is a drag or a text selection, not a click on the link.
export const LINK_DRAG_PX = 4;
export const LINK_PULSE_CLASS = "pxd-link-pulse";
export const LINK_PULSE_MS = 480;

const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// The board uid a Roam URL names, when it is a block or page route of `graph` on this page's `origin`; else null. A
// query (`?pxd=`) or a second hash is allowed. Another site, another graph, or an unknown origin is not: a copied graph
// shares uids, so a look-alike link elsewhere must keep the browser's and Roam's handling. A bare `#/app/…` href is
// this page's origin.
export function boardUidFromUrl(href, graph, origin) {
  if (!graph || !origin) return null;
  let url = null;
  try { url = new URL(String(href ?? ""), `${origin}/`); } catch { return null; }
  if (url.origin !== origin) return null;
  const m = /^#\/app\/([^/?#]+)\/page\/([^/?#]+)/.exec(url.hash);
  if (!m || decode(m[1]) !== graph) return null;
  const uid = decode(m[2]);
  return UID_RE.test(uid) ? uid : null;
}

// A plain press of the primary button: no modifier. Shift, Cmd, Ctrl, Alt and the other buttons keep Roam's handling.
export function plainPrimary(event) {
  if (!event) return false;
  if ((event.button ?? 0) !== 0) return false;
  return !(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey);
}

// The link the event landed on: { form: "alias" | "url", uid, el }, or null. Nothing inside a Plexus board (its own
// handler), inside a text field, or inside the map and the other Plexus overlays (.pxd-tokens).
export function linkOf(target, { graph = "", origin = "" } = {}) {
  const t = target?.closest ? target : target?.parentElement;
  if (!t?.closest) return null;
  if (t.closest(".pxd-root, .pxd-tokens, textarea, input, [contenteditable=\"true\"]")) return null;
  const alias = t.closest("a.rm-alias--block[data-link-uid]");
  if (alias) {
    const uid = alias.getAttribute("data-link-uid") || "";
    return UID_RE.test(uid) ? { form: "alias", uid, el: alias } : null;
  }
  const a = t.closest("a[href]");
  if (a) {
    const uid = boardUidFromUrl(a.getAttribute("href"), graph, origin);
    return uid ? { form: "url", uid, el: a } : null;
  }
  return null;
}

// Is `uid` an enhanced Plexus board, from memory only: the Atlas index entry. "board", "not", or "unknown" (the index
// is not built yet, or does not list the uid). Only "board" opens on the surface.
export function boardFromMemory(uid, { index = null } = {}) {
  if (!uid || !index || typeof index.get !== "function") return "unknown";
  let entry = null;
  try { entry = index.get(uid); } catch { entry = null; }
  if (!entry) return "unknown";
  return entry.kind === "plexus" && entry.restored !== true ? "board" : "not";
}

// R7 F2: the index is cold or does not list the uid. One synchronous pull of the clicked block decides, with the rule the
// rest of the code uses for an enhanced board: a diagram macro in its string and Plexus props at the schema version.
// A Roam diagram, a restored board, a missing block or a failed pull is "not": Roam's route.
export const BOARD_PULL = "[:block/string :block/props]";
export function boardFromPull(row) {
  if (!row || typeof row !== "object") return "not";
  return isDiagramString(row[":block/string"]) && isEnhancedProps(row[":block/props"] ?? null) ? "board" : "not";
}

// What a plain click on a board link does, given what is on screen: "pulse" (that board is already shown full screen:
// on the surface or on its own route), "open" (on the surface; a board inline on the page flips there), or null.
export function linkPlan({ uid, known, surfaceUid = null, fullscreenUids = [] } = {}) {
  if (!uid || known !== "board") return null;
  if (surfaceUid === uid) return "pulse";
  if (!surfaceUid && fullscreenUids.includes(uid)) return "pulse";
  return "open";
}
