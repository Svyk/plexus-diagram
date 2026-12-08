// Pure right-panel navigation model: primary slots, grouped secondary tools,
// session MRU history, and narrow-viewport space shedding with the PDF read pane.

import { PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from "./info.js";

export const MIN_CANVAS_WIDTH = 420;
export const PANEL_GAP = 8;
export const RAIL_SPACE = 56;
export const EDGE_SPACE = 8;
export const DEFAULT_MRU_TAB = "outline";

export const PANEL_PRIMARY_TABS = Object.freeze([
  Object.freeze({ id: "search", label: "Search", icon: "search" }),
  Object.freeze({ id: "info", label: "Info", icon: "info-sign" }),
]);

export const PANEL_GROUPS = Object.freeze([
  Object.freeze({
    id: "sources",
    label: "Sources",
    tabs: Object.freeze([
      Object.freeze({ id: "related", label: "Related", icon: "diagram-tree", desc: "Links to selected card" }),
      Object.freeze({ id: "journal", label: "Journal", icon: "calendar", desc: "Daily notes stream" }),
    ]),
  }),
  Object.freeze({
    id: "tools",
    label: "Tools",
    tabs: Object.freeze([
      Object.freeze({ id: "outline", label: "Contents", icon: "list", desc: "Sections, trails & views" }),
      Object.freeze({ id: "trails", label: "Trails", icon: "flows", desc: "Guided walkthroughs" }),
      Object.freeze({ id: "changed", label: "Changed", icon: "history", desc: "Edits since last visit" }),
      Object.freeze({ id: "boards", label: "Boards", icon: "applications", desc: "Saved views & shortcuts" }),
      Object.freeze({ id: "style", label: "Style", icon: "style", desc: "Selection, defaults & canvas" }),
    ]),
  }),
]);

const PRIMARY_SET = new Set(PANEL_PRIMARY_TABS.map((t) => t.id));
const SECONDARY_TABS = PANEL_GROUPS.flatMap((g) => g.tabs);
const SECONDARY_SET = new Set(SECONDARY_TABS.map((t) => t.id));
const ALL_BY_ID = new Map([...PANEL_PRIMARY_TABS, ...SECONDARY_TABS].map((t) => [t.id, t]));

export function panelTabMeta(id) {
  return ALL_BY_ID.get(String(id || "")) || null;
}

export function isPrimaryTab(id) {
  return PRIMARY_SET.has(String(id || ""));
}

export function isSecondaryTab(id) {
  return SECONDARY_SET.has(String(id || ""));
}

export function isKnownPanelTab(id) {
  return ALL_BY_ID.has(String(id || ""));
}

// Prepend a visited tab to the deduplicated session MRU list.
export function recordPanelTab(history, tabId) {
  const list = Array.isArray(history) ? history.filter((id) => ALL_BY_ID.has(id)) : [];
  const next = String(tabId || "");
  if (!ALL_BY_ID.has(next)) return list;
  return [next, ...list.filter((id) => id !== next)];
}

// Slot 3 shows the active secondary tab, else the most recent secondary tab in MRU history, else Contents.
export function mruSlotTab(history, activeTab) {
  const active = String(activeTab || "");
  if (SECONDARY_SET.has(active)) return active;
  if (Array.isArray(history)) {
    for (const id of history) {
      if (SECONDARY_SET.has(id)) return id;
    }
  }
  return DEFAULT_MRU_TAB;
}

// Mod+Alt+\ (Cmd+Option+\ on macOS, Ctrl+Alt+\ on Win/Linux). On macOS Option+\ produces "«", so match code too.
// Mod+1/2/3 are intentionally skipped: Plexus binds Cmd/Ctrl+1..9 to fullscreen board tabs (src/view/shortcuts.js)
// and browsers bind them to browser tabs on Roam web.
export function isTogglePanelShortcut(ev) {
  if (!ev) return false;
  const mod = Boolean(ev.metaKey || ev.ctrlKey || ev.meta || ev.ctrl);
  const alt = Boolean(ev.altKey || ev.alt);
  const shift = Boolean(ev.shiftKey || ev.shift);
  if (!mod || !alt || shift) return false;
  return ev.code === "Backslash" || ev.key === "\\";
}

// Decide whether panel.js and read-pane.js can coexist without crushing .pxd-viewport below MIN_CANVAS_WIDTH.
// When they cannot fit together:
// - opening read-pane closes panel;
// - opening panel closes read-pane;
// - shrinking the viewport while both are open sheds panel first, preserving read-pane.
export function panelShedPlan({
  mountWidth = 0,
  panelOpen = false,
  readOpen = false,
  panelWidth = PANEL_WIDTH_DEFAULT,
  readWidth = 360,
  readStacked = false,
  hasRail = true,
  opening = "resize",
} = {}) {
  const mount = Number(mountWidth);
  if (!Number.isFinite(mount) || mount <= 0) {
    return { fitsBoth: true, closePanel: false, closeRead: false, canvasWidth: 0 };
  }
  const rail = hasRail ? RAIL_SPACE : EDGE_SPACE;
  const pW = Number(panelWidth) > 0 ? Number(panelWidth) : PANEL_WIDTH_DEFAULT;
  const rW = readStacked ? 0 : (Number(readWidth) > 0 ? Number(readWidth) : 360);
  const canvasWidth = readStacked ? 0 : Math.round(mount - rail - rW - PANEL_GAP - pW);
  const fitsBoth = !readStacked && canvasWidth >= MIN_CANVAS_WIDTH;
  if (fitsBoth) return { fitsBoth: true, closePanel: false, closeRead: false, canvasWidth };
  if (opening === "read") return { fitsBoth: false, closePanel: Boolean(panelOpen), closeRead: false, canvasWidth };
  if (opening === "panel") return { fitsBoth: false, closePanel: false, closeRead: Boolean(readOpen), canvasWidth };
  if (panelOpen && readOpen) return { fitsBoth: false, closePanel: true, closeRead: false, canvasWidth };
  return { fitsBoth: false, closePanel: false, closeRead: false, canvasWidth };
}

// Maximum panel width that still leaves >= MIN_CANVAS_WIDTH alongside an open non-stacked reader.
export function maxCoexistPanelWidth({
  mountWidth = 0,
  readOpen = false,
  readWidth = 360,
  readStacked = false,
  hasRail = true,
} = {}) {
  const mount = Number(mountWidth);
  if (!readOpen || readStacked || !Number.isFinite(mount) || mount <= 0) return PANEL_WIDTH_MAX;
  const rail = hasRail ? RAIL_SPACE : EDGE_SPACE;
  const rW = Number(readWidth) > 0 ? Number(readWidth) : 360;
  const available = Math.floor(mount - rail - rW - PANEL_GAP - MIN_CANVAS_WIDTH);
  return Math.max(PANEL_WIDTH_MIN, Math.min(PANEL_WIDTH_MAX, available));
}
