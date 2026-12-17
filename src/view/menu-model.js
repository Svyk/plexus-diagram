// Pure model for the context menu (spec 1.2 C). buildMenu(kind, ctx) returns the item list the menu
// component renders; item ids are the contract with the view, which maps them onto session calls.
// No DOM here: everything is data so the ids, disabled and checked logic can be tested directly.

import { DEPOT_BUILD } from "../host/build-flavor.js";
import { LIKE_MULTI_MAX, LIKE_MULTI_MIN, cardLikeTarget, selectionLikeTargets } from "../model/board-pictures.js";
import { FOLLOW_SECTION_CAP, followCapText } from "../model/follow.js";
import { MIND_DEPTH_MAX, MIND_DEPTH_MIN, MIND_DIRECTIONS, MIND_SPACINGS, normalizeMindPreset } from "../model/mindmap.js";
import { PALETTE, FONT_SIZES, DOCK_POSITIONS } from "../model/schema.js";
import { SHAPES, SHAPE_COMMON, SHAPE_LABELS, SHAPE_MORE, canonicalShape } from "../model/shapes.js";
import { partitionSnapshots } from "../model/snapshots.js";
import { regionMenu } from "../model/region-menu.js";
import { STARTERS } from "../model/templates.js";

export const MENU_KINDS = ["canvas", "card", "section", "text", "edge", "multi", "board-menu", "add"];
export const STATUS_WRITE_CAP = 45;

const SIZE_LABELS = { 16: "Small", 24: "Medium", 32: "Large", 48: "Extra large" };
const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function statusRows(source) {
  const value = typeof source === "function" ? source() : source;
  if (!value) return [];
  if (typeof value.values === "function" && !Array.isArray(value)) return [...value.values()];
  return [...value];
}

// Shown only when the caller says the Task Status Tags API is there. The view maps status:<name> and status:remove.
function statusSubmenu(c) {
  const api = c.statusTags;
  if (typeof api?.available !== "function" || api.available() !== true) return null;
  const current = String(c.status ?? "").trim().toLowerCase();
  const children = [];
  for (const row of statusRows(api.palette)) {
    const name = String(row?.name || "").trim();
    if (!name) continue;
    children.push(make(`status:${name}`, name, {
      checked: name.toLowerCase() === current,
      glyph: row.glyph,
    }));
  }
  children.push(make("status:remove", "Remove status"));
  return make("status", "Status ▸", { children });
}

function trailChildren(c, prefix) {
  const trails = Array.isArray(c.trails) ? c.trails : [];
  const children = [];
  for (const trail of trails) {
    if (!trail?.uid) continue;
    children.push(make(`${prefix}:${trail.uid}`, trail.name || "Trail"));
  }
  children.push(make(`${prefix}:new`, "New trail…"));
  return children;
}

function trailItem(c) {
  return make("trail", "Add to trail ▸", { children: trailChildren(c, "trail-add") });
}

function selectionTrailItem(c) {
  return make("trail-sel", "Add selection to trail ▸", { children: trailChildren(c, "trail-sel") });
}

function landmarkItem(c) {
  const on = c.landmark === true;
  if (!on) return make("landmark-toggle", "Make landmark");
  const size = c.landmarkSize === "S" || c.landmarkSize === "L" ? c.landmarkSize : "M";
  return make("landmark", "Landmark", {
    children: [
      make("landmark-toggle", "Remove landmark", { checked: true }),
      make("landmark-glyph", "Glyph…"),
      make("landmark-size:S", "Small", { checked: size === "S" }),
      make("landmark-size:M", "Medium", { checked: size === "M" }),
      make("landmark-size:L", "Large", { checked: size === "L" }),
    ],
  });
}

// PXD-9. `f` is the follow tray's menuState(). Following: the source, the tray, the tree switch, another source and
// Stop. Not following: pick a source; a lone ((uid)) in the board text is offered first, never followed by itself.
// PXD-18: the board's own Inbox is a source too (its arrivals wait in the tray).
function followMenu(f) {
  if (!f) return [];
  if (f.following) {
    return [make("follow", "Following", {
      children: [
        ...(f.label ? [make("follow:label", f.label, { disabled: true })] : []),
        make("follow:show", `Show tray (${Number(f.waiting) || 0} waiting)`),
        ...(f.kind === "block" ? [make("follow:tree", "Include the whole tree", { checked: f.tree === true })] : []),
        ...(f.kind === "journals" ? [make("follow:columns", "One column per day", { checked: f.columns === true })] : []),
        make("follow:pick-block", "Switch to a block's children…"),
        make("follow:pick-query", "Switch to a query…"),
        make("follow:pick-refs", "Switch to linked references of…"),
        make("follow:pick-headings", "Switch to a page by headings…"),
        make("follow:pick-board", "Switch to another board or section…"),
        ...(f.kind === "inbox" ? [] : [make("follow:inbox", "Switch to this board's Inbox")]),
        make("follow:pick-journals", "Switch to journals…"),
        make("follow:stop", "Stop following"),
      ],
    })];
  }
  return [make("follow", "Follow…", {
    children: [
      ...(f.textUid ? [make("follow:text", "The block in the board text")] : []),
      make("follow:pick-block", "A block's children…"),
      make("follow:pick-query", "A query…"),
      make("follow:pick-refs", "Linked references of…"),
      make("follow:pick-headings", "A page by headings…"),
      make("follow:pick-board", "Another board or section…"),
      make("follow:pick-journals", "Journals…"),
      make("follow:inbox", "This board's Inbox"),
    ],
  })];
}

// PXD-13. `f` is the tray's sectionMenuState(uid). Following: the source, Show in tray, the tree switch, another
// source and Stop. Not following: pick a source, unless the board's sections are at the cap (the menu says why).
function followSectionMenu(f) {
  if (!f) return [];
  if (f.following) {
    return [make("follow-section", "Following", {
      children: [
        ...(f.label ? [make("follow-section:label", f.label, { disabled: true })] : []),
        ...(f.over ? [make("follow-section:over", `Not read: over the limit of ${FOLLOW_SECTION_CAP}`, { disabled: true })] : []),
        make("follow-section:show", `Show in tray (${Number(f.waiting) || 0} waiting)`),
        ...(f.kind === "block" ? [make("follow-section:tree", "Include the whole tree", { checked: f.tree === true })] : []),
        make("follow-section:pick-block", "Switch to a block's children…"),
        make("follow-section:pick-query", "Switch to a query…"),
        make("follow-section:pick-refs", "Switch to linked references of…"),
        make("follow-section:pick-board", "Switch to another board or section…"),
        make("follow-section:stop", "Stop following"),
      ],
    })];
  }
  const capped = f.capped === true;
  return [make("follow-section", "Follow…", {
    children: [
      ...(capped ? [make("follow-section:cap", followCapText(), { disabled: true })] : []),
      make("follow-section:pick-block", "A block's children…", { disabled: capped }),
      make("follow-section:pick-query", "A query…", { disabled: capped }),
      make("follow-section:pick-refs", "Linked references of…", { disabled: capped }),
      make("follow-section:pick-board", "Another board or section…", { disabled: capped }),
    ],
  })];
}

// A card's own Follow items: follow what the card shows, and the tray's actions on a card that came from the source.
function followCardItems(f) {
  if (!f) return [];
  const out = [];
  const pick = [];
  if (f.block) pick.push(make("follow:this", "Its children"));
  if (f.query) pick.push(make("follow:this-query", "This query"));
  if (f.refs) pick.push(make("follow:this-refs", "Its linked references"));
  if (f.headings) pick.push(make("follow:this-headings", "Its page by headings"));
  if (f.board) pick.push(make("follow:this-board", "This board"));
  if (pick.length) out.push(make("follow-card", "Follow", { children: pick }));
  if (f.left) out.push(make("follow:dismiss", "Dismiss “left the source”"));
  if (f.followed) out.push(make("follow:remove", "Remove, don't bring back", { danger: true }));
  return out;
}

// c.refs: { on, big } from session.cardRefs. Past the size cap the item stays and says why it is off.
const refArrowsItem = (refs) => make("ref-arrows", "Ref arrows", {
  checked: Boolean(refs?.on),
  disabled: Boolean(refs?.big),
  hint: refs?.big ? "Board is too big (over 400 items)" : undefined,
});

// PXD-11. `lane` is { bound, fields } for a lane section only. Sub-lanes by attribute, then (when bound) stop and pull.
function laneItems(lane) {
  if (!lane) return [];
  const names = Array.isArray(lane.fields) ? lane.fields.slice() : [];
  if (lane.bound && !names.includes(lane.bound)) names.push(lane.bound);
  const out = [make("lane-attr", "Sub-lanes by attribute ▸", {
    children: names.length
      ? names.map((name) => make(`lane-attr:${name}`, name, { checked: name === lane.bound }))
      : [make("lane-hint", "No Name:: attributes on this board", { disabled: true })],
  })];
  if (lane.bound) {
    out.push(make("lane-stop", `Stop sub-lanes (${lane.bound})`));
    out.push(make("lane-pull", `Pull blocks with ${lane.bound}::`));
    const fresh = Array.isArray(lane.fresh) ? lane.fresh : [];
    if (fresh.length) out.push(make("lane-add", `Add sub-lanes for ${fresh.slice(0, 3).join(", ")}${fresh.length > 3 ? ` +${fresh.length - 3}` : ""}`));
  }
  return out;
}

// PXD-7. `chips` is { picked, fields }: Name:: attributes shown as chips on this board's cards.
function propChipItems(chips) {
  if (!chips) return [];
  const picked = Array.isArray(chips?.picked) ? chips.picked : [];
  const names = Array.isArray(chips?.fields) ? chips.fields.slice() : [];
  for (const name of picked) if (!names.includes(name)) names.push(name);
  const children = names.length
    ? names.map((name) => make(`prop-chip:${name}`, name, { checked: picked.includes(name) }))
    : [make("prop-chip-hint", "No Name:: attributes on this board", { disabled: true })];
  if (picked.length) children.push({ id: "sep-prop-chips", separator: true }, make("prop-chip-clear", "Hide all"));
  return [make("prop-chips", "Card properties", { children })];
}

// Optional keys are only written when set, so items compare cleanly and carry no undefined noise.
const make = (id, label, extra = {}) => {
  const out = { id, label };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === false) continue;
    out[key] = value;
  }
  return out;
};

export function buildMenu(kind, ctx = {}) {
  const c = ctx || {};
  const count = Number.isFinite(c.count) ? c.count : null;
  const item = c.item || null;
  const empty = count === 0;
  let separators = 0;
  const sep = () => ({ id: `sep-${separators += 1}`, separator: true });

  const templateMenu = () => make("template", "New board from template…", {
    children: STARTERS.map((s) => make(`template:${s.id}`, s.id === "timeline" ? "Timeline template" : s.title)),
  });

  // The Timeline view and the Timeline template used to share one label.
  const viewsMenu = () => make("views", "Views", {
    children: [
      make("gallery", "Gallery"),
      make("timeline", "Timeline"),
      make("graph", "Graph"),
    ],
  });

  // Leaves, not a parent of Expand: picking Expand still runs the remembered preset.
  const mindPresetMenu = () => {
    const preset = normalizeMindPreset(c.mindPreset);
    const dirs = MIND_DIRECTIONS.map((d) => make(`mind-dir:${d}`, cap(d), { checked: preset.direction === d }));
    const spaces = MIND_SPACINGS.map((s) => make(`mind-space:${s}`, cap(s), { checked: preset.spacing === s }));
    const depths = [];
    for (let d = MIND_DEPTH_MIN; d <= MIND_DEPTH_MAX; d++) depths.push(make(`mind-depth:${d}`, `Depth ${d}`, { checked: preset.depth === d }));
    return make("mind-preset", "Mind map preset…", {
      children: [
        ...dirs,
        sep(),
        ...spaces,
        sep(),
        ...depths,
        sep(),
        make("mind-refs:include", "Include block refs", { checked: preset.includeRefs }),
        make("mind-refs:skip", "Skip block refs", { checked: !preset.includeRefs }),
        sep(),
        make("mind-color:on", "Color branches", { checked: preset.colorBranches }),
        make("mind-color:off", "No branch color", { checked: !preset.colorBranches }),
      ],
    });
  };

  const snapshotMenus = () => {
    const parts = partitionSnapshots(c.snapshots);
    const items = [
      make("save-snapshot", "Save snapshot"),
      make("restore-snapshot", "Restore snapshot…", {
        disabled: parts.newest.length === 0,
        children: parts.newest.map((snap) => make(`snapshot:${snap.uid}`, snap.title)),
      }),
    ];
    if (parts.older.length) {
      items.push(make("older-snapshots", "Older snapshots", {
        children: parts.older.map((snap) => make(`older:${snap.uid}`, snap.title, {
          children: [
            make(`snapshot:${snap.uid}`, "Restore"),
            make(`delete-snapshot:${snap.uid}`, "Delete", { danger: true }),
          ],
        })),
      }));
    }
    return items;
  };

  const colorMenu = () => {
    const current = item?.color || null;
    return make("color", "Color", {
      children: [
        make("color:none", "No color", { checked: !current }),
        ...PALETTE.map((name) => make(`color:${name}`, cap(name), { checked: current === name })),
      ],
    });
  };
  const pinItem = (pinned) => (pinned ? make("unpin", "Unpin") : make("pin", "Pin"));
  const foldItem = (folded) => (folded ? make("unfold", "Unfold", { hint: "Cmd Alt Enter" }) : make("fold", "Fold", { hint: "Cmd Alt Enter" }));
  const tidyMenu = (disabled) => make("tidy", "Tidy", {
    disabled,
    children: [
      make("tidy:grid", "Grid"),
      make("tidy:row", "Row"),
      make("tidy:column", "Column"),
      make("tidy:outline", "Outline order"),
    ],
  });

  switch (kind) {
    // R7 L1-a: the header's + button. The Add part of the canvas menu (everything before Paste), anchored under it.
    case "add": {
      const all = buildMenu("canvas", c);
      const cut = all.findIndex((entry) => entry.id === "paste");
      const head = cut < 0 ? all : all.slice(0, cut);
      while (head.length && head[head.length - 1].separator) head.pop();
      return head;
    }
    case "canvas": {
      // R6 M1-a. The Add part first, grouped like Heptabase's menu in Roam's words, then the board's own actions.
      // Ids are the contract with the view: every id the flat 3.55 menu had is still here, some now in a submenu.
      const chat = c.chat || null;
      const chatOff = chat ? chat.available === false : false;
      const shapes = SHAPES.map((s) => make(`new-shape:${s}`, SHAPE_LABELS[s] || cap(s), { keywords: "shape" }));
      return [
        make("new-card", "Card", { hint: "N", icon: "document", keywords: "note new" }),
        ...(c.taskTool === false ? [] : [make("new-task", "Task", { hint: "K", icon: "tick-circle", keywords: "todo new" })]),
        ...(chat ? [make("new-chat", "Chat", { icon: "ask-ai", disabled: chatOff, note: chatOff ? (chat.reason || "Needs the Live AI Assistant extension") : undefined, keywords: "ask ai question" })] : []),
        make("upload-files", "Upload files…", { icon: "upload", keywords: "image pdf picture file video audio", disabled: c.canUpload === false, note: c.canUpload === false ? "Upload is not available here" : undefined }),
        sep(),
        make("add-journal", "Journal", {
          icon: "calendar",
          keywords: "daily note date",
          children: [
            make("add-today", "Today", { keywords: "journal daily" }),
            make("add-yesterday", "Yesterday", { keywords: "journal daily" }),
            make("add-week", "This week", { keywords: "journal daily" }),
            make("pick-day", "Pick a day…", { keywords: "journal daily date" }),
          ],
        }),
        make("add-calendar", "Calendar…", { icon: "timeline-events", keywords: "journal daily date month week range" }),
        make("add-page", "Page…", { icon: "document-open", keywords: "add" }),
        sep(),
        make("new-text", "Text", { hint: "T", icon: "new-text-box" }),
        make("new-sticky", "Sticky", { icon: "annotation", keywords: "note" }),
        make("add-shape", "Shape", { icon: "square", gallery: c.shapeGallery ? "shape" : undefined, children: shapes }),
        ...(c.mindMap ? [make("new-mind-map", "Mind map", { icon: "diagram-tree", keywords: "outline tree" })] : []),
        make("add-section", "Section", {
          icon: "widget",
          children: [
            make("new-section", "Section", { hint: "G" }),
            make("new-lane-h", "Horizontal lane", { keywords: "section" }),
            make("new-lane-v", "Vertical lane", { keywords: "section" }),
          ],
        }),
        make("new-table", "Table", { hint: "B", icon: "th-list" }),
        make("new-drawing", "Drawing", { icon: "draw", keywords: "sketch" }),
        sep(),
        make("new-board", "Sub-whiteboard", { hint: "W", icon: "grid-view", keywords: "board diagram new" }),
        make("new-shortcut", "Whiteboard shortcut…", { icon: "share", keywords: "board embed link" }),
        { ...templateMenu(), label: "From template", icon: "applications", keywords: "board" },
        sep(),
        make("paste", "Paste", { hint: "Cmd V", icon: "clipboard", disabled: !c.canPaste }),
        make("paste-clone", "Paste as copies", { icon: "duplicate", disabled: !c.canPaste }),
        sep(),
        make("select-all", "Select all", { hint: "Cmd A", icon: "select" }),
        make("fit-all", "Fit all", { hint: "Shift 1", icon: "zoom-to-fit" }),
        make("fold-menu", "Fold", {
          icon: "collapse-all",
          children: [make("fold-all", "Fold all cards"), make("unfold-all", "Unfold all cards")],
        }),
        sep(),
        make("board-sub", "Board", {
          icon: "cog",
          children: [
            make("background", "Background…"),
            make("bg-image", "Lock copied image as background"),
            refArrowsItem(c.refs),
            viewsMenu(),
            make("highlights", "Highlight marks"),
            make("hl-actions", "Highlight actions…", { checked: c.hlRulesOn === true }),
            ...(c.hasLiftedInk ? [make("lift-ink", c.liftInkShown ? "Hide lifted ink" : "Show lifted ink")] : []),
            make("snapshots", "Snapshots", { children: snapshotMenus() }),
            make("save-template", "Save board as template"),
          ],
        }),
        make("export", "Export", {
          icon: "export",
          children: [
            make("print", "Print…"),
            make("print-poster", "Print as poster…"),
            make("lift-photo", "Lift a photo…"),
            make("export-svg", "Export as SVG"),
            make("export-png", "Export as PNG"),
            make("export-canvas", "Export as JSON Canvas"),
            make("copy-outline", "Copy as outline"),
            make("copy-refs", "Copy as references"),
            make("import-canvas", "Import JSON Canvas…"),
          ],
        }),
      ];
    }

    case "card": {
      const folded = Boolean(c.collapsed);
      const canLike = c.moreLike !== undefined
        ? Boolean(c.moreLike)
        : Boolean(item && cardLikeTarget(item, {
            resolve: c.resolve,
            records: c.records,
            isFailed: c.isFailed,
            vectorsOn: !DEPOT_BUILD && c.imageVectors === true,
          }));
      const out = [
        make("edit", c.isBoard ? "Rename board" : "Edit", { hint: "Enter" }),
        ...(c.rowUid && c.rowUid !== c.item?.uid ? [
          make("connect-from-row", "Connect from this block"),
          make("tear-off-row", c.rowDefaultMode === "move" ? "Tear off block (Move)" : "Tear off block as ((ref))"),
          make("tear-off-row-alt", c.rowDefaultMode === "move" ? "Tear off block as ((ref))" : "Move block out as card"),
          sep(),
        ] : []),
        make("open", c.isBoard ? "Open board" : "Open"),
        ...(c.isBoard ? [make("open-own-page", "Open nested board in its own page")] : []),
        make("open-sidebar", "Open in sidebar", { hint: "Shift Click" }),
        ...(c.canDesk ? [make("add-to-desk", "Add to Desk")] : []),
        ...(c.compass && c.interop !== false ? [make("open-compass", "Open in Compass"), ...(c.compassExpand ? [make("expand-compass", "Expand with Compass")] : [])] : []),
        ...(c.isEpub ? [make("read-epub", "Read EPUB")] : []),
        ...(c.isEpubHighlight ? [make("open-in-book", "Open in book")] : []),
        ...(c.videoUid ? [make("open-video", "Open video & transcript")] : []),
        ...(c.isPdf ? [make("read-inline", c.inlineReader ? "Show the cover" : "Read inside the card")] : []),
        ...(c.isHighlight ? [make("show-clipping", "Show as clipping")] : []),
        ...(c.clipOf ? [make("show-highlight", "Show as highlight")] : []),
        ...(c.canSetExtent ? [make("set-highlight-extent", "Set highlight to this extent")] : []),
        ...(c.hlRun ? [make("hl-run", "Run highlight actions")] : []),
        ...(c.isPdf ? [make("parse-pdf", "Parse PDF…"), make("print-pdf", "Print pages for markup…"), make("lift-pdf", "Lift a photo…")] : []),
        ...(c.isImage && c.liftOffer ? [make("lift-image", "Lift onto board…")] : []),
        ...(c.isPdf && c.hasParse ? [make("open-parsed", "Open parsed")] : []),
        ...(c.isPdf && c.hasParse ? [make("ask-ai", "Ask AI…", { icon: "ask-ai" }), make("add-to-ask", "Add to question")] : []),
        ...(c.isImage || c.isHighlight ? [make("ask-ai", "Ask AI…", { icon: "ask-ai" }), make("add-to-ask", "Add to question")] : []),
        ...(c.officeFile ? [make("convert-office", "Convert to cards")] : []),
        ...(c.isWeb ? [make("web-read", "Read & highlight"), make("web-fetch", c.webFetched ? "Refresh readable text" : "Fetch readable text")] : []),
        ...(c.printText ? [make("print-text", "Print for markup…")] : []),
        sep(),
        make("copy", "Copy", { hint: "Cmd C" }),
        make("copy-png", "Copy selection as PNG"),
        make("copy-ref", "Copy ref"),
        make("copy-link", "Copy link"),
        make("duplicate", "Duplicate", { hint: "Cmd D" }),
        make("duplicate-ref", "Duplicate as ref"),
        sep(),
        colorMenu(),
        ...(c.isMind ? [] : [item?.look === "card" ? make("show-as-block", "Show as block") : make("show-as-card", "Show as card")]),
        ...(c.canMakeTask ? [make("make-task", "Make task")] : []),
        make("apply-template", "Add attribute template"),
        ...(c.canComment ? [make("comment", "Comment…")] : []),
        make("version-peek", "Version history"),
        foldItem(folded),
        // Q3: a mind map's size comes from its tree, so these two would only write sizes it never shows.
        ...(c.isMind ? [] : [make("fit-height", "Fit height", { disabled: folded }), make("reset-size", "Reset size", { disabled: folded })]),
        pinItem(Boolean(c.pinned)),
        c.itemLocked ? make("unlock-item", "Unlock") : make("lock-item", "Lock"),
        ...(c.canFocusBlocks ? [make("focus-blocks", "Show only these blocks…")] : []),
        ...(canLike ? [make("more-like-this", "More like this")] : []),
        make("select-same-color", "Select same color"),
        make("select-connected", "Select connected"),
      ];
      const regionsItem = regionMenu(c.regions);
      if (regionsItem) {
        const at = out.findIndex((row) => row.id === "color");
        out.splice(at < 0 ? out.length : at, 0, regionsItem);
      }
      const statusItem = statusSubmenu(c);
      if (statusItem) {
        const at = out.findIndex((row) => row.id === "color");
        out.splice(at < 0 ? out.length : at + 1, 0, statusItem);
      }
      // S1-b: the card itself drawn as a mind map of its outline (one props write), and back.
      if (c.canMind) out.push(make("mind-show", c.isMind ? "Show as card" : "Show as mind map"));
      if (c.isMind) {
        out.push(make("mind-rotate", c.mindDir === "down" ? "Rotate mind map (horizontal)" : "Rotate mind map (vertical)"));
        out.push(make("mind-copy-branch", "Copy branch as outline"));
        if (c.mindNode && c.mindNode !== c.item?.uid) out.push(make("mind-delete-keep", "Delete node (keep children)"));
        out.push(make("mind-to-cards", "Turn into cards"));
      }
      if (c.hasOutline && !c.isMind) {
        out.push(make("mind-map", "Expand as mind map"));
        out.push(mindPresetMenu());
      }
      if (c.canSpread) out.push(make("spread-children", "Spread children as cards"));
      if (c.highlightCount > 0) out.push(make("extract-highlights", `Extract highlights (${c.highlightCount})`));
      if (c.isQuery) {
        out.push(make("query-results", "Add results as cards"));
        out.push(make("query-filter", c.filtering ? "Stop filtering" : "Use as filter", { checked: Boolean(c.filtering) }));
        out.push(make("open-gallery-query", "Open in Gallery view"));
      }
      if (c.canExpand) {
        out.push(make("neighbors:out", "Add pages it links to"));
        out.push(make("neighbors:in", "Add pages that link here"));
        out.push(make("neighbors:attr", "Add attribute values"));
        out.push(make("linked-cards", "Add linked references as cards", {
          children: [
            make("linked-cards:flat", "Flat"),
            make("linked-cards:page", "Grouped by page"),
          ],
        }));
      }
      out.push(...followCardItems(c.follow));
      if (c.canAnnotate) out.push(make("annotate-drawing", "Annotate as drawing"));
      if (c.isInk) out.push(make("refresh-ink-snapshot", "Refresh snapshot", { disabled: c.canUpload === false || c.itemLocked === true }));
      if (c.canInkDrawing) out.push(make("ink-to-drawing", "Open in Excalidraw"));
      out.push(
        make("send-to", "Send to board…"),
        make("related", "Related…"),
        make("find-related", "Find related"),
        make("context", "Context"),
        trailItem(c),
        landmarkItem(c),
        sep(),
        make("delete", c.isShortcut ? "Remove shortcut" : "Delete", { hint: "Del", danger: true }),
      );
      return out;
    }

    case "section":
      return [
        make("rename", "Rename", { hint: "Enter" }),
        make("select-contents", "Select contents", { disabled: empty }),
        make("select-all-in-section", "Select all in section", { disabled: empty }),
        make("select-same-color", "Select same color"),
        make("select-connected", "Select connected"),
        make("collapse-section", c.collapsed ? "Expand" : "Collapse"),
        make("section-note", c.hasNote ? "Remove description" : "Add description"),
        // A lane with sub-lanes (PXD-11) writes values itself, so it offers no section binding, and the other way round.
        ...(c.lane?.bound ? [] : [make("bucket-bind", c.bucket ? `Bound to ${c.bucket}…` : "Bind to tag or attribute…")]),
        ...(c.bucket ? [make("bucket-write", "Write section to graph", { disabled: empty }), make("bucket-unbind", "Unbind")] : []),
        c.locked ? make("unlock-contents", "Unlock contents") : make("lock-contents", "Lock contents"),
        c.itemLocked ? make("unlock-item", "Unlock") : make("lock-item", "Lock"),
        make("present-section", "Present this section"),
        make("section-to-board", "Turn into sub-board", { disabled: empty }),
        make("make-chute", "Make a drop chute"),
        make("layout-dates", "Lay out by date"),
        make("date-source", "Date source", {
          children: [
            make("date-source:attribute", "Attribute", { checked: !c.dateSource || c.dateSource === "attribute" }),
            make("date-source:first", "First mention", { checked: c.dateSource === "first" }),
            make("date-source:last", "Last mention", { checked: c.dateSource === "last" }),
          ],
        }),
        make("focus-timer", "Focus timer"),
        ...followSectionMenu(c.follow),
        ...(c.follow?.following ? [make("open-gallery-section", "Open in Gallery view")] : []),
        ...(c.bucket ? [] : laneItems(c.lane)),
        sep(),
        make("fit-section", "Fit to contents", { disabled: empty }),
        make("toggle-fit", "Auto-fit", { checked: Boolean(c.fitOn) }),
        tidyMenu(empty),
        make("apply-source-order", "Apply order to source", { disabled: !(c.refCards >= 2) }),
        make("keep-order", "Keep outline order", { checked: Boolean(c.keepOrder) }),
        make("fold-all-in", "Fold all inside", { disabled: empty }),
        make("unfold-all-in", "Unfold all inside", { disabled: empty }),
        sep(),
        colorMenu(),
        pinItem(Boolean(c.pinned)),
        make("duplicate", "Duplicate", { hint: "Cmd D" }),
        make("copy-ref", "Copy ref"),
        make("copy-png", "Copy selection as PNG"),
        trailItem(c),
        landmarkItem(c),
        sep(),
        make("delete-frame", "Delete frame", { hint: "Del", danger: true }),
        make("delete-contents", "Delete frame and contents", { hint: "Shift Del", danger: true, disabled: empty }),
      ];

    case "text":
      // DC: a drop chute is a pill, not text: it jumps, moves and goes away.
      if (c.chute) {
        return [
          make("chute-jump", c.chute.ok ? `Go to ${c.chute.title}` : "Go to section", { disabled: !c.chute.ok }),
          make("duplicate", "Duplicate", { hint: "Cmd D" }),
          pinItem(Boolean(c.pinned)),
          c.itemLocked ? make("unlock-item", "Unlock") : make("lock-item", "Lock"),
          make("copy", "Copy", { hint: "Cmd C" }),
          sep(),
          make("delete", "Remove chute", { hint: "Del", danger: true }),
        ];
      }
      return [
        ...(c.isInk ? [make("refresh-ink-snapshot", "Refresh snapshot", { disabled: c.canUpload === false || c.itemLocked === true })] : []),
        ...(c.canInkDrawing ? [make("ink-to-drawing", "Open in Excalidraw")] : []),
        make("edit", "Edit", { hint: "Enter" }),
        colorMenu(),
        make("size", "Size", {
          children: FONT_SIZES.map((px) => make(`size:${px}`, `${SIZE_LABELS[px] || px} (${px}px)`, { checked: item?.fontSize === px })),
        }),
        make("shape", "Shape", {
          // The fifteen common shapes, then the other twenty in one submenu (the gallery's "Show more", in menu form).
          children: [
            ...SHAPE_COMMON.map((name) => make(`shape:${name}`, SHAPE_LABELS[name] || name, { checked: canonicalShape(item?.shape) === name })),
            sep(),
            make("shape-more", "More shapes", {
              children: SHAPE_MORE.map((name) => make(`shape:${name}`, SHAPE_LABELS[name] || name, { checked: canonicalShape(item?.shape) === name })),
            }),
          ],
        }),
        make("duplicate", "Duplicate", { hint: "Cmd D" }),
        pinItem(Boolean(c.pinned)),
        c.itemLocked ? make("unlock-item", "Unlock") : make("lock-item", "Lock"),
        make("copy", "Copy", { hint: "Cmd C" }),
        make("copy-png", "Copy selection as PNG"),
        trailItem(c),
        landmarkItem(c),
        sep(),
        make("delete", "Delete", { hint: "Del", danger: true }),
      ];

    case "edge":
      return [
        make("dir", "Direction", {
          children: [
            make("dir:one", "One way", { checked: c.dir === "one" }),
            make("dir:two", "Two way", { checked: c.dir === "two" }),
            make("dir:none", "No arrow", { checked: c.dir === "none" }),
          ],
        }),
        make("flip", "Flip direction"),
        ...(c.blockEnd ? [make("unblock", "Connect to the page instead")] : []),
        make("route", "Route", {
          children: [
            make("route:curve", "Curve", { checked: c.route === "curve" }),
            make("route:straight", "Straight", { checked: c.route === "straight" }),
            make("route:elbow", "Elbow", { checked: c.route === "elbow" }),
            make("route:around", "Around cards", { checked: c.route === "around" }),
          ],
        }),
        make("dash", "Line", {
          children: [
            make("dash:solid", "Solid", { checked: c.dash === "solid" }),
            make("dash:dashed", "Dashed", { checked: c.dash === "dashed" }),
          ],
        }),
        colorMenu(),
        sep(),
        make("add-bend", "Add bend"),
        make("clear-bends", "Clear bends"),
        make("label", "Label"),
        make("edit-why", "Edit why"),
        make("notes", "Notes"),
        make("write-to-graph", "Write to graph"),
        sep(),
        make("copy-png", "Copy selection as PNG"),
        make("context", "Context"),
        make("delete", "Delete", { hint: "Del", danger: true }),
      ];

    case "multi": {
      const few = count !== null && count < 2;
      const statusItem = statusSubmenu(c);
      const likePics = c.moreLikeCount !== undefined
        ? Number(c.moreLikeCount)
        : (Array.isArray(c.items)
            ? selectionLikeTargets(c.items, { resolve: c.resolve, records: c.records, isFailed: c.isFailed }).length
            : 0);
      const canLikeMulti = likePics >= LIKE_MULTI_MIN && likePics <= LIKE_MULTI_MAX;
      return [
        make("copy", "Copy", { hint: "Cmd C" }),
        make("copy-png", "Copy selection as PNG"),
        make("duplicate", "Duplicate", { hint: "Cmd D" }),
        colorMenu(),
        ...(statusItem ? [statusItem] : []),
        sep(),
        make("align", "Align", {
          disabled: few,
          children: ["left", "center", "right", "top", "middle", "bottom"].map((side) => make(`align:${side}`, cap(side))),
        }),
        make("distribute", "Distribute", {
          disabled: count !== null && count < 3,
          children: [make("distribute:h", "Horizontally"), make("distribute:v", "Vertically")],
        }),
        tidyMenu(false),
        make("apply-source-order", "Apply order to source", { disabled: !(c.refCards >= 2) }),
        make("same-size", "Same size", {
          disabled: few,
          children: [make("same-size:width", "Width"), make("same-size:height", "Height"), make("same-size:both", "Width and height")],
        }),
        ...(c.canFitHeight ? [make("fit-height", "Fit height")] : []),
        foldItem(Boolean(c.anyCollapsed)),
        pinItem(Boolean(c.allPinned)),
        c.allLocked ? make("unlock-item", "Unlock") : make("lock-item", "Lock"),
        ...(canLikeMulti ? [make("more-like-these", "More like these")] : []),
        ...(c.hlRun ? [make("hl-run", "Run highlight actions")] : []),
        sep(),
        ...(c.sectionPair ? [make("group-connect", "Connect sections")] : []),
        make("wrap-section", "Wrap in section", { hint: "Cmd G" }),
        make("wrap-board", "Move into new board"),
        make("save-view-selection", "Save view of selection"),
        make("send-to", "Send to board…"),
        selectionTrailItem(c),
        sep(),
        make("delete", "Delete", { hint: "Del", danger: true }),
      ];
    }

    case "board-menu":
      return [
        ...(c.commands ? [make("plexus-commands", "Commands…", { note: "Roam palette: Plexus Diagram: Commands…" }), sep()] : []),
        ...(typeof c.boardLocked === "boolean" ? [c.boardLocked ? make("unlock-board", "Unlock board") : make("lock-board", "Lock board")] : []),
        templateMenu(),
        make("save-template", "Save board as template"),
        ...snapshotMenus(),
        make("keep-picture", "Keep a static picture", { checked: c.picture === true }),
        ...(c.picture ? [make("refresh-picture", "Refresh static picture")] : []),
        make("save-view", "Save view…"),
        make("memory-lane", "Memory lane", { hint: "Shift T" }),
        ...(c.canStudy ? [make("study-board", "Study this board")] : []),
        ...(c.changes ? [make("changed-since", "Changed since last visit", { checked: c.changed === true })] : []),
        ...(c.filtering ? [make("query-filter-stop", "Stop filtering")] : []),
        ...(c.lens ? [
          make("lens-strength", "Strength", { checked: c.strength === true }),
          make("lens-dust", "Dust", {
            children: [
              make("lens-dust:off", "Off", { checked: !c.dust || c.dust === "off" }),
              make("lens-dust:6 months", "6 months", { checked: c.dust === "6 months" }),
              make("lens-dust:1 year", "1 year", { checked: c.dust === "1 year" }),
              make("lens-dust:2 years", "2 years", { checked: c.dust === "2 years" }),
            ],
          }),
        ] : []),
        ...(c.walk ? [make("walk", "Walk", {
          children: [
            make("walk:reading", "Reading order"),
            make("walk:nearest", "Nearest next"),
            make("walk:trail", "Along the trail", { disabled: !c.hasTrail }),
          ],
        })] : []),
        sep(),
        make("export-svg", "Export as SVG"),
        make("export-png", "Export as PNG"),
        make("export-canvas", "Export as JSON Canvas"),
        make("copy-outline", "Copy as outline"),
        make("copy-refs", "Copy as references"),
        make("copy-board-link", "Copy board link"),
        make("sort-outline", "Sort outline by position"),
        ...followMenu(c.follow),
        ...(c.inlinePdfs > 0 ? [make("pdf-pages", "Move PDFs to their own pages")] : []),
        ...(c.oldTables > 0 ? [make("table-captions", "Fold tables under captions")] : []),
        make("open-outline", "Open outline in sidebar"),
        sep(),
        make("fold-all", "Fold all cards"),
        make("unfold-all", "Unfold all cards"),
        sep(),
        make("add-page", "Add page…"),
        make("add-today", "Add today's journal"),
        make("add-week", "Add this week's journals"),
        make("add-calendar", "Add a calendar of journals…"),
        make("upload-files", "Upload files…", { disabled: c.canUpload === false }),
        sep(),
        make("background", "Background…"),
        ...propChipItems(c.chips),
        refArrowsItem(c.refs),
        make("hl-actions", "Highlight actions…", { checked: c.hlRulesOn === true }),
        ...(c.readOpen ? [
          make("bar-table", "Table view"),
          make("bar-kanban", "Kanban view"),
          make("bar-gallery", "Gallery view"),
          make("bar-lens", "Tag lens"),
          make("bar-focus", "Focus mode"),
          make("bar-present", "Present"),
        ] : []),
        viewsMenu(),
        make("dock", "Dock position for this board", {
          children: [
            ...DOCK_POSITIONS.map((d) => make(`dock:${d}`, cap(d), { checked: c.dock === d })),
            sep(),
            make("dock:default", "Use setting", { checked: !DOCK_POSITIONS.includes(c.dock) }),
          ],
        }),
        make("tidy:grid", "Tidy into a grid"),
      ];

    default:
      return [];
  }
}

// One setStatus per card, in order, and never more than 45 (one Roam undo budget). A rejection does not stop the rest.
export async function applyStatusPicks(uids, name, setStatus, onProgress, toast) {
  const list = [...(uids || [])].filter((uid) => uid).slice(0, STATUS_WRITE_CAP);
  const total = list.length;
  const rejected = [];
  for (let i = 0; i < list.length; i += 1) {
    const uid = list[i];
    let res;
    try {
      res = await setStatus(uid, name);
    } catch (error) {
      res = { status: "rejected", reason: error?.message || "Could not set that status" };
    }
    if (!res || res.status === "rejected" || res.status === "unknown" || res.status === "conflict" || res.status === "not-updated") {
      rejected.push({ uid, reason: res?.reason || "" });
      if (typeof toast === "function") toast({ message: res?.reason || "Could not set that status" });
    }
    if (typeof onProgress === "function") onProgress({ done: i + 1, total, uid, name });
  }
  return { applied: total, rejected };
}

// Depth-first list of every non-separator item, parents included. Handy for the view's id lookup and tests.
export function flattenMenu(items) {
  const out = [];
  const walk = (list) => {
    for (const entry of list || []) {
      if (entry.separator) continue;
      out.push(entry);
      if (entry.children) walk(entry.children);
    }
  };
  walk(items);
  return out;
}
