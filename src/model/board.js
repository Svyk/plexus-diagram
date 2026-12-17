import { inflate } from "./geometry.js";
import { embedRefUid } from "./shortcut.js";
import { chuteTarget, resolveChutes } from "./chute.js";
import { readLaneBind } from "./attr-lanes.js";
import { readPropChips } from "./prop-chips.js";
import { gridFor, candidatesAt } from "./hit-grid.js";
import {
  BOARD_PATTERNS,
  BOARD_TONES,
  DEFAULT_SIZES,
  FIT_PAD,
  cardLook,
  classifyString,
  firstLine,
  hexColor,
  normalizeEdge,
  normalizeItemLayout,
  normalizeSectionDefaults,
  boardLabel,
  isUntitledBoard,
  parseBoardTitle,
  parseEdgeLabel,
  readPlexus,
  semanticRef,
} from "./schema.js";
import { isQueryString } from "./query.js";
import { readFollow } from "./follow.js";
import { captionTableKid, isRoamTableString, rowsCaption } from "./roam-table.js";
import { regionRefModel } from "./region-card.js";
import { drawingRefModel, isDrawingString } from "./drawing-card.js";
import { shapeRefModel } from "./plexus-library.js";
import { isContainerString, parseRegion } from "./regions.js";
import { SHEET_TYPE, isSheetString } from "./sheet-block.js";
import { INK_STRING, readLift } from "./ink.js";
import { listFromNodes } from "./snapshots.js";
import { parseTrails } from "./trails.js";
import { imageSrc } from "./export.js";
import { highlightModel } from "./highlight.js";
import { withTitle } from "./linked-cards.js";
import { readWhy } from "./why.js";
import { edgeMayTarget, endpointHitsKey } from "./endpoints.js";
import { pageCardRef, pdfOfPageNode, pdfPageName } from "./pdf-page.js";
import { MIND_PAD, mindLayout } from "./mind-tree.js";

const AUTO_GAP = 40;
const AUTO_OFFSET = 48;
const AUTO_ROWS = 4;
const TITLE_BAND = 32;
const BORDER_BAND = 8;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// The outline caret reads :block/open, which lives on children and is stripped out of the board diff.
// This string is fixed at build, like hitsKey, so a fold dirties the card and a child string edit does not.
// Depth matches the outline (two levels). Parentheses keep a nested fold distinct from a sibling fold.
const OPEN_KEY_DEPTH = 2;
function kidsOpenKey(nodes, depth = 1) {
  if (!Array.isArray(nodes) || !nodes.length || depth > OPEN_KEY_DEPTH) return "";
  let out = "";
  for (const node of nodes) {
    const flag = node?.[":block/open"] === false ? "0" : "1";
    const inner = kidsOpenKey(node?.[":block/children"], depth + 1);
    out += inner ? `${flag}(${inner})` : flag;
  }
  return out;
}

function viewsOf(boardKids, regionsUid) {
  const container = regionsUid
    ? boardKids.find((child) => child[":block/uid"] === regionsUid)
    : boardKids.find((child) => isContainerString(child[":block/string"] ?? ""));
  if (!container) return [];
  const out = [];
  for (const child of sortedChildren(container)) {
    const region = parseRegion(child[":block/string"] ?? "");
    if (!region || region.kind !== "view" || region.supported !== true) continue;
    out.push({
      uid: child[":block/uid"],
      caption: region.caption || "",
      v: region.v,
      ids: region.ids ? region.ids.slice() : [],
    });
  }
  return out;
}

function sortedChildren(node) {
  const kids = Array.isArray(node?.[":block/children"]) ? node[":block/children"] : [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c[":block/order"] ?? a.i) - (b.c[":block/order"] ?? b.i) || a.i - b.i)
    .map(({ c }) => c);
}

function rectOf(o) { return { x: o.x, y: o.y, w: o.w, h: o.h }; }
function unionRect(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function contains(r, p) {
  if (!r || !p) return false;
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}
function containsRect(outer, inner) {
  return inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}
function intersects(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
function centerOf(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }

function autoPlace(siblings) {
  const placed = siblings.filter((s) => s.hasLayout);
  const loose = siblings.filter((s) => !s.hasLayout);
  if (!loose.length) return;
  let startX = 0;
  let startY = 0;
  if (placed.length) {
    const u = placed.map(rectOf).reduce(unionRect);
    startX = u.x + u.w + AUTO_OFFSET;
    startY = u.y;
  }
  let colX = startX;
  let colW = 0;
  let y = startY;
  loose.forEach((item, i) => {
    const row = i % AUTO_ROWS;
    if (i > 0 && row === 0) { colX += colW + AUTO_GAP; colW = 0; y = startY; }
    item.x = colX;
    item.y = y;
    y += item.h + AUTO_GAP;
    colW = Math.max(colW, item.w);
  });
}

function refNodes(node) {
  const refs = node?.[":block/refs"];
  if (!refs) return [];
  return Array.isArray(refs) ? refs : [refs];
}

// The board pull already carried this ref. Reading it here does not ask Roam again.
function embeddedRef(node, uid) {
  if (!uid) return null;
  return refNodes(node).find((ref) => ref?.[":block/uid"] === uid) ?? null;
}

function bagFromRef(ref) {
  const page = ref?.[":block/page"];
  const node = Array.isArray(page) ? page[0] : page;
  const title = node?.[":node/title"];
  const props = ref?.[":block/props"];
  return {
    props: props && typeof props === "object" && !Array.isArray(props) ? props : {},
    string: typeof ref?.[":block/string"] === "string" ? ref[":block/string"] : "",
    pageTitle: typeof title === "string" ? title : "",
    children: Array.isArray(ref?.[":block/children"]) ? ref[":block/children"] : [],
  };
}

// A block ref only costs a props read when its text carries a highlight tag or image, or it was a highlight before.
const HIGHLIGHT_HINT = /#h\/|!\[/;
function highlightCandidate(text, refUid, known) {
  if (typeof text === "string" && HIGHLIGHT_HINT.test(text)) return true;
  if (typeof known !== "function") return false;
  try { return known(refUid) === true; } catch { return false; }
}

// A `[[Title]]` card whose page's first top-level block is a pdf block. The board pull may already carry the
// page (with its children); otherwise `pdfOfPage(title)` reads it.
function pagePdf(node, title, pdfOfPage) {
  const embedded = refNodes(node).find((ref) => ref?.[":node/title"] === title);
  if (embedded && Array.isArray(embedded[":block/children"])) return pdfOfPageNode(embedded);
  if (typeof pdfOfPage !== "function") return null;
  try {
    const hit = pdfOfPage(title);
    return hit && typeof hit.pdfUid === "string" && hit.pdfUid ? hit : null;
  } catch { return null; }
}

export function buildBoard(pulled, { defaults, resolve, plexusApi, propsOf, knownHighlight, autoBoard, pdfOfPage, peekText } = {}) {
  if (!pulled || typeof pulled !== "object") return null;
  const uid = pulled[":block/uid"];
  const string = pulled[":block/string"] ?? "";
  const plexus = readPlexus(pulled[":block/props"]);
  const sizes = { ...DEFAULT_SIZES, card: defaults?.card ?? DEFAULT_SIZES.card };

  const items = new Map();
  const edges = new Map();
  const roots = [];
  const preorder = [];
  let containerUid = null;
  let containerIndex = -1;

  const boardKids = sortedChildren(pulled);
  let snapshotsUid = null;
  let regionsUid = null;
  let trailsUid = null;
  let pictureUid = null;
  boardKids.forEach((child, index) => {
    const marker = readPlexus(child[":block/props"])?.type;
    if (containerUid === null && marker === "edges") {
      containerUid = child[":block/uid"];
      containerIndex = index;
    }
    if (snapshotsUid === null && marker === "snapshots") snapshotsUid = child[":block/uid"];
    if (regionsUid === null && marker === "regions") regionsUid = child[":block/uid"];
    if (trailsUid === null && marker === "trails") trailsUid = child[":block/uid"];
    if (pictureUid === null && marker === "picture") pictureUid = child[":block/uid"];
  });

  const sectionDefaults = normalizeSectionDefaults(plexus?.defaults?.section);

  const walk = (children, parentUid, depth) => {
    const siblings = [];
    for (const child of children) {
      const cuid = child[":block/uid"];
      if (cuid === containerUid || cuid === snapshotsUid || cuid === regionsUid || cuid === trailsUid || cuid === pictureUid) continue;
      const cplexus = readPlexus(child[":block/props"]);
      // A second picture block (a native copy from another board) is not a card either.
      if (depth === 0 && cplexus?.type === "picture") continue;
      const cstring = child[":block/string"] ?? "";
      // Poster P3: print records (and their collapsed "Print sheets" block) are never cards.
      if (cplexus?.type === SHEET_TYPE || isSheetString(cstring)) continue;
      const heading = child[":block/heading"] || 0;
      const kids = sortedChildren(child);
      const layout = normalizeItemLayout(cplexus);
      let type = layout.type;
      if (!cplexus && heading > 0 && kids.length) type = "section";
      // A caption card: rows, cells and the card face come from its only child, the {{[[table]]}} block.
      const tableKid = type === "card" ? captionTableKid(cstring, kids) : null;
      let cls = classifyString(cstring);
      if (cls.kind === "regions" || cls.kind === "region") continue;
      // R6: {{[[embed]]: ((uid))}} of a board block is a whiteboard shortcut, the same card as a plain ((uid)) one.
      let embedShortcut = false;
      if (cls.kind === "note" && type === "card") {
        const eu = embedRefUid(cstring);
        if (eu) {
          const embedded = embeddedRef(child, eu);
          let text = typeof embedded?.[":block/string"] === "string" ? embedded[":block/string"] : null;
          if (text === null && typeof resolve === "function") { try { text = resolve(eu); } catch { text = null; } }
          if (typeof text === "string" && classifyString(text).kind === "board") { cls = { kind: "block", refUid: eu }; embedShortcut = true; }
          else if (text == null && cplexus?.shortcut === true) { cls = { kind: "block", refUid: eu }; embedShortcut = true; }
        }
      }
      if (isDrawingString(cstring)) continue;
      let kind = type === "section" ? "section" : type === "text" ? "text" : cls.kind;
      const size = sizes[type];
      const hasLayout = isNum(layout.x) && isNum(layout.y);
      let title;
      if (kind === "page") title = cls.title;
      else if (kind === "board") title = boardLabel(cstring, resolve);
      else if (isQueryString(cstring)) title = "Query";
      else if (isRoamTableString(cstring)) title = kids.length ? rowsCaption(kids.length) : "Table";
      else if (tableKid) title = firstLine(cstring) || rowsCaption(sortedChildren(tableKid).length);
      else if (type === "text" && layout.ink) title = firstLine(cstring) || INK_STRING;
      else title = firstLine(cstring);
      let regionDrawing;
      let highlight;
      let shapeRef;
      if (kind === "block" && cls.refUid) {
        const embedded = embeddedRef(child, cls.refUid);
        let targetText = null;
        if (embedded && typeof embedded[":block/string"] === "string") targetText = embedded[":block/string"];
        else if (typeof resolve === "function") {
          try { targetText = resolve(cls.refUid); } catch { targetText = null; }
        }
        const regionModel = regionRefModel(typeof targetText === "string" ? targetText : "", plexusApi);
        if (regionModel) {
          kind = "region-ref";
          title = regionModel.caption ?? "";
          regionDrawing = regionModel.drawingUid;
        } else if (drawingRefModel(typeof targetText === "string" ? targetText : "")) {
          kind = "drawing-ref";
          title = "Drawing";
        } else if (classifyString(typeof targetText === "string" ? targetText : "").kind === "pdf") {
          kind = "pdf";
          title = "PDF";
        } else if (highlightCandidate(targetText, cls.refUid, knownHighlight) && (embedded || typeof propsOf === "function")) {
          let bag = null;
          if (embedded) bag = bagFromRef(embedded);
          else try { bag = propsOf(cls.refUid); } catch { bag = null; }
          const src = bag && typeof bag === "object" ? bag : {};
          const model = highlightModel({
            props: src.props,
            string: typeof targetText === "string" ? targetText : "",
            pageTitle: src.pageTitle,
            children: src.children,
          });
          if (model) {
            kind = "highlight";
            title = model.text || "PDF";
            highlight = model;
          }
        }
        // R9 B4: a roam-plexus library shape, read from the embedded target only (zero extra reads).
        if (kind === "block" && embedded) shapeRef = shapeRefModel(bagFromRef(embedded)) || null;
      }
      let pdfPage = null;
      if (type === "card" && (kind === "page" || kind === "note")) {
        const ref = pageCardRef(cstring);
        pdfPage = ref ? pagePdf(child, ref.title, pdfOfPage) : null;
        if (pdfPage) {
          kind = "pdf";
          title = ref.label || pdfPageName(pdfPage.title || ref.title);
        }
      }
      // A page card shows the pdf block's pins (they sit under the pdf block, not under the card).
      const cardKids = tableKid ? sortedChildren(tableKid)
        : pdfPage && !kids.length && Array.isArray(pdfPage.children) ? pdfPage.children : kids;
      let target;
      if (pdfPage) target = { kind: "block", uid: pdfPage.pdfUid, page: pdfPage.title, ...(pdfPage.pageUid ? { pageUid: pdfPage.pageUid } : {}) };
      else if (kind === "page") {
        const pageRef = refNodes(child).find((ref) => ref?.[":node/title"] === cls.title);
        const pageUid = typeof pageRef?.[":block/uid"] === "string" ? pageRef[":block/uid"] : "";
        target = pageUid ? { kind: "page", title: cls.title, uid: pageUid } : { kind: "page", title: cls.title };
      }
      else if (kind === "block" || kind === "region-ref" || kind === "drawing-ref" || (kind === "pdf" && cls.refUid) || (kind === "highlight" && cls.refUid)) target = { kind: "block", uid: cls.refUid };
      else target = { kind: "self", uid: cuid };
      const openKey = type === "card" ? kidsOpenKey(cardKids) : "";
      const item = {
        uid: cuid,
        type,
        kind,
        string: cstring,
        heading,
        parentUid,
        order: child[":block/order"] ?? siblings.length,
        depth,
        x: hasLayout ? layout.x : 0,
        y: hasLayout ? layout.y : 0,
        w: layout.w ?? size.w,
        h: layout.h ?? size.h,
        hasLayout,
        color: layout.color,
        collapsed: layout.collapsed === true,
        fontSize: layout.fontSize,
        textColor: type === "section" ? undefined : layout.textColor,
        align: type === "section" ? undefined : layout.align,
        fill: type === "section" ? undefined : layout.fill,
        border: layout.border,
        titleSize: type === "section" ? layout.titleSize : undefined,
        titleColor: type === "section" ? layout.titleColor : undefined,
        titleFill: type === "section" ? layout.titleFill : undefined,
        areaFill: type === "section" ? layout.areaFill : undefined,
        sectionDefaults: type === "section" ? sectionDefaults : undefined,
        pinned: layout.pinned,
        ...(layout.locked ? { locked: true } : {}),
        ...(type === "card" && layout.focus?.length ? { focus: layout.focus } : {}),
        min: type === "text" && layout.look === "sticky" && layout.min === true,
        kids: type === "card" && layout.kids === true,
        // E3: true (hand-set), false (automatic) or undefined (no mark: a card from before E3, grows but never shrinks).
        fixedH: type !== "section" && typeof layout.fixedH === "boolean" ? layout.fixedH : undefined,
        look: type === "card" ? cardLook(kind, layout.look) : (type === "text" || type === "section" ? layout.look : undefined),
        ...(type === "section" && layout.look === "lane" ? { axis: layout.axis || "horizontal" } : {}),
        ...(type === "section" && layout.look === "lane" && readLaneBind(cplexus) ? (() => { const b = readLaneBind(cplexus); return { laneAttr: b.name, laneBands: b.bands }; })() : {}),
        ...(type === "text" && layout.shape ? { shape: layout.shape } : {}),
        ...(type === "text" && layout.shape && layout.borderWidth ? { borderWidth: layout.borderWidth } : {}),
        ...(type === "text" && layout.shape && layout.borderStyle ? { borderStyle: layout.borderStyle } : {}),
        ...(type === "text" && layout.ink ? { ink: layout.ink } : {}),
        ...(readLift(cplexus?.lift) ? { lift: readLift(cplexus.lift) } : {}),
        open: type === "card" ? child[":block/open"] !== false : undefined,
        autofit: !(type === "section" && layout.fit === false),
        keepOrder: type === "section" && layout.keepOrder === true,
        title,
        target,
        ...(embedShortcut ? { embed: true, shortcut: true } : {}),
        ...(tableKid ? { tableUid: tableKid[":block/uid"] } : {}),
        ...(regionDrawing ? { regionDrawing } : {}),
        ...(highlight ? { highlight } : {}),
        ...(shapeRef !== undefined ? { shapeRef } : {}),
        ...(chuteTarget(type, cplexus, cstring) ? { chuteTo: chuteTarget(type, cplexus, cstring) } : {}),
        ...(layout.landmark ? { landmark: true, glyph: layout.glyph || "", size: layout.size === "S" || layout.size === "L" ? layout.size : "M" } : {}),
        enhanced: kind === "board" && (cplexus?.v === 2 || (typeof autoBoard === "function" && autoBoard(cuid, cplexus, kids) === true)),
        members: [],
        content: type === "section" ? [] : cardKids,
        // Regions and pins sit in content, which can change in place. This string is fixed at build, so the diff sees them.
        ...(kind === "image" || kind === "pdf" ? { hitsKey: endpointHitsKey(cardKids) } : {}),
        ...(openKey ? { openKey } : {}),
        // PXD-9: the source a placed card came from (its follow key). Only such cards can be marked "left the source".
        ...(typeof cplexus?.src === "string" && cplexus.src ? { src: cplexus.src } : {}),
        // PXD-13: the source a section follows (its own plexus.follow), normalized.
        ...(type === "section" && readFollow(cplexus) ? { follow: readFollow(cplexus) } : {}),
        // PXD-14: the heading a followed section stands for, or the heading a followed card was placed under.
        ...(typeof cplexus?.head === "string" && cplexus.head ? { head: cplexus.head } : {}),
        ...(typeof cplexus?.day === "string" && cplexus.day && typeof cplexus?.src === "string" && cplexus.src ? { day: cplexus.day } : {}),
      };
      // S1-b: a mind map card is its outline drawn as a tree. The stored x/y is the root node's top-left; the item's
      // rect is the frame around the whole tree, so it moves as the tree grows around a root that stays put.
      if (type === "card" && layout.mind && (kind === "note" || kind === "block") && !tableKid) {
        // X2-1: ref text from the pull or what the host already holds (peekText never reads Roam); misses stay on the item.
        const mindLayoutOf = mindLayout({ uid: cuid, string: cstring, children: cardKids, open: true, refs: child[":block/refs"] }, layout.mind, { refText: peekText });
        item.mind = layout.mind;
        item.mindLayout = mindLayoutOf;
        item.mindDx = mindLayoutOf.bounds.x - MIND_PAD;
        item.mindDy = mindLayoutOf.bounds.y - MIND_PAD;
        item.x += item.mindDx;
        item.y += item.mindDy;
        item.w = mindLayoutOf.bounds.w + MIND_PAD * 2;
        item.h = mindLayoutOf.bounds.h + MIND_PAD * 2;
        item.fixedH = true;
        item.mindKey = mindLayoutOf.sig;
        if (mindLayoutOf.missing) item.mindMissing = mindLayoutOf.missing;
      }
      items.set(cuid, item);
      preorder.push(cuid);
      siblings.push(item);
      if (type === "section") {
        item.members = walk(kids, cuid, depth + 1).map((m) => m.uid);
      }
    }
    autoPlace(siblings);
    return siblings;
  };

  for (const item of walk(boardKids, uid, 0)) roots.push(item.uid);

  const sections = preorder.filter((u) => items.get(u).type === "section");
  const rest = preorder.filter((u) => items.get(u).type !== "section");
  sections.sort((a, b) => items.get(a).depth - items.get(b).depth);
  const order = [...sections, ...rest];
  // Drop chutes read their target after the walk (a section may come later in the outline).
  const chutes = resolveChutes(items, order);

  if (containerUid !== null) {
    const container = boardKids[containerIndex];
    for (const e of sortedChildren(container)) {
      const eplexus = readPlexus(e[":block/props"]);
      if (eplexus?.type !== "edge") continue;
      const euid = e[":block/uid"];
      const estring = e[":block/string"] ?? "";
      const n = normalizeEdge(eplexus);
      const a = items.get(n.from);
      const b = items.get(n.to);
      const why = readWhy(sortedChildren(e));
      edges.set(euid, {
        uid: euid,
        string: estring,
        ...n,
        // SW5-B: read once, in the second pass (it always set the label again; edgeMayTarget reads no label).
        label: "",
        why: why?.text || "",
        whyUid: why?.uid || "",
        whyKids: why ? (sortedChildren(e).find((c) => c[":block/uid"] === why.uid)?.[":block/children"] || []).length : 0,
        valid: Boolean(a && b),
      });
    }
    // A second pass: `to` or `from` may be an edge uid. One level, and the other end
    // is a card. A missing card stays invalid and stays in the map.
    for (const edge of edges.values()) {
      const a = items.get(edge.from);
      const b = items.get(edge.to);
      const aEdge = !a ? edges.get(edge.from) : null;
      const bEdge = !b ? edges.get(edge.to) : null;
      const aOk = Boolean(a) || (aEdge && edgeMayTarget(aEdge, edges));
      const bOk = Boolean(b) || (bEdge && edgeMayTarget(bEdge, edges));
      const oneEdge = Boolean(aEdge) !== Boolean(bEdge);
      edge.valid = Boolean(a && b) || (oneEdge && aOk && bOk);
      if ((aEdge && !edgeMayTarget(aEdge, edges)) || (bEdge && !edgeMayTarget(bEdge, edges))) {
        edge.valid = false;
        edge.level = "blocked";
      }
      const srcRef = edge.fromBlock ? `((${edge.fromBlock}))` : a ? semanticRef(a) : aEdge ? `((${edge.from}))` : "";
      const dstRef = edge.toBlock ? `((${edge.toBlock}))` : b ? semanticRef(b) : bEdge ? `((${edge.to}))` : "";
      edge.label = parseEdgeLabel(edge.string, srcRef, dstRef);
    }
  }

  return {
    uid,
    string,
    title: typeof resolve === "function" && String(string).includes("((") ? boardLabel(string, resolve) : parseBoardTitle(string),
    plexus,
    enhanced: plexus?.v === 2,
    locked: plexus?.locked === true,
    chips: readPropChips(plexus),
    native: plexus?.native === true,
    background: {
      pattern: BOARD_PATTERNS.includes(plexus?.bg) ? plexus.bg : null,
      tone: BOARD_TONES.includes(plexus?.bgColor) ? plexus.bgColor : (hexColor(plexus?.bgColor) || null),
    },
    defaults: { section: sectionDefaults },
    items,
    roots,
    order,
    containerUid,
    containerIndex,
    snapshotsUid,
    snapshots: listFromNodes(sortedChildren(snapshotsUid ? boardKids.find((child) => child[":block/uid"] === snapshotsUid) : null)),
    regionsUid,
    pictureUid,
    picture: pictureOfNode(pictureUid ? boardKids.find((child) => child[":block/uid"] === pictureUid) : null),
    trailsUid,
    trails: parseTrails(trailsUid ? boardKids.find((child) => child[":block/uid"] === trailsUid) : null),
    views: viewsOf(boardKids, regionsUid),
    childCount: boardKids.length,
    edges,
    chutes,
  };
}

function pictureOfNode(node) {
  if (!node) return null;
  const at = readPlexus(node[":block/props"])?.at;
  return { uid: node[":block/uid"], url: imageSrc(node[":block/string"] ?? ""), at: typeof at === "string" ? at : "" };
}

// Visual height of a collapsed section. Stored :plexus h is left alone.
export const COLLAPSED_SECTION_H = 8;

// A folded card paints as its header bar only. Stored :plexus h is left alone.
export const COLLAPSED_CARD_H = 32;

// EK-2: a minimized sticky paints as its header bar only. Stored :plexus h is left alone.
export const STICKY_HEADER_H = 28;

// The item a connection should attach to. A section-note sticks to its section. Anything inside a
// collapsed section sticks to the outermost collapsed section. A visible item sticks to itself.
// WS6 skipped the parent walk when no section is collapsed. WS10: a board with a collapsed section (the stress board
// has some) still walked for both ends of every edge each render (anchorUid + edgeAnchor 493 ms self time in a
// zoom-btn run). The anchors are now worked out once per items Map and fold state, in one memoized pass, and a call is
// a Map read.
export function anchorUid(board, uid) {
  const start = board?.items.get(uid);
  if (!start) return uid;
  const memo = sectionMemoOf(board);
  if (!memo.anyCollapsed) {
    if (start.type === "text" && start.look === "section-note") {
      const parent = board.items.get(start.parentUid);
      if (parent?.type === "section") return parent.uid;
    }
    return uid;
  }
  if (!memo.anchors || memo.boardUid !== board.uid || memo.seen.get(uid) !== start) buildAnchors(board, memo);
  return memo.anchors.get(uid) ?? uid;
}

// Per items Map: its section items (listed again when the Map grows or shrinks or a section object is replaced), their
// `collapsed` flags as last read, and the anchors worked out under those flags. Every call reads each section's
// `collapsed`, so a section folded or unfolded in place drops the anchors. Keyed by the Map, so a board copy that
// shares it (`{ ...board }`) reuses the list instead of scanning every item again.
const sectionMemo = new WeakMap();

function sectionMemoOf(board) {
  const items = board.items;
  let memo = sectionMemo.get(items);
  if (memo && memo.size === items.size) {
    const { sections, flags } = memo;
    let same = true;
    for (let i = 0; i < sections.length; i += 1) {
      const s = sections[i];
      if (items.get(s.uid) !== s || s.type !== "section") { same = false; break; }
    }
    if (same) {
      let changed = false;
      let any = false;
      for (let i = 0; i < sections.length; i += 1) {
        const c = sections[i].collapsed ? 1 : 0;
        if (c !== flags[i]) { flags[i] = c; changed = true; }
        if (c) any = true;
      }
      if (changed) { memo.anyCollapsed = any; memo.anchors = null; memo.seen = null; }
      return memo;
    }
  }
  const sections = [];
  for (const item of items.values()) if (item?.type === "section") sections.push(item);
  const flags = new Uint8Array(sections.length);
  let any = false;
  for (let i = 0; i < sections.length; i += 1) if (sections[i].collapsed) { flags[i] = 1; any = true; }
  memo = { size: items.size, sections, flags, anyCollapsed: any, boardUid: null, anchors: null, seen: null };
  sectionMemo.set(items, memo);
  return memo;
}

// One pass over the items: uid -> anchor for every item whose anchor is not itself, and uid -> item as read (a call
// whose item was replaced in the Map builds again). The outermost collapsed section at or above each uid is memoized,
// so the pass is O(items) whatever the nesting.
function buildAnchors(board, memo) {
  const items = board.items;
  const outer = new Map(); // uid -> outermost collapsed section at or above it, "" for none
  const foldOf = (from) => {
    const path = [];
    let walk = from;
    let above = "";
    while (walk && walk !== board.uid) {
      const known = outer.get(walk);
      if (known !== undefined) { above = known; break; }
      const item = items.get(walk);
      if (!item) break;
      path.push(item);
      walk = item.parentUid;
      if (path.length > items.size) break;
    }
    for (let i = path.length - 1; i >= 0; i -= 1) {
      const item = path[i];
      if (!above && item.type === "section" && item.collapsed) above = item.uid;
      outer.set(item.uid, above);
    }
    return above;
  };
  const anchors = new Map();
  const seen = new Map();
  for (const [uid, item] of items) {
    seen.set(uid, item);
    if (!item) continue;
    let cur = uid;
    if (item.type === "text" && item.look === "section-note") {
      const parent = items.get(item.parentUid);
      if (parent?.type === "section") cur = parent.uid;
    }
    const anchor = foldOf(cur) || cur;
    if (anchor !== uid) anchors.set(uid, anchor);
  }
  memo.boardUid = board.uid;
  memo.anchors = anchors;
  memo.seen = seen;
}

export function hasCollapsedSection(board) {
  if (!board?.items) return false;
  return sectionMemoOf(board).anyCollapsed;
}

// First direct text child whose look is section-note. That block is the section's description line.
export function sectionNoteUid(board, sectionUid) {
  const item = board?.items.get(sectionUid);
  if (!item || item.type !== "section") return null;
  for (const m of item.members || []) {
    const kid = board.items.get(m);
    if (kid?.type === "text" && kid.look === "section-note") return kid.uid;
  }
  return null;
}

// Rects the view paints and hit-tests. Hidden members and section notes are omitted. A collapsed
// section keeps its stored origin and width and uses COLLAPSED_SECTION_H. `stored` is not mutated.
// WS3: the result is kept per `stored` Map and handed back while the board and the stored rects still read the same
// (paintRects() asked for it many times a frame: 281 ms self time in a small drag-pan on a 1,570-item board). The
// check reads every rect and the anchor fields of every item, so a Map or an item changed in place recomputes.
// Callers treat the result as read-only.
const displayMemo = new WeakMap();

export function displayRects(board, stored) {
  const base = stored ?? (board ? worldRects(board) : new Map());
  if (!board) return new Map(base);
  const keyed = stored != null && typeof stored === "object";
  if (keyed) {
    const memo = displayMemo.get(stored);
    if (memo && displayMemoFresh(memo, board, stored)) return memo.out;
  }
  const out = computeDisplayRects(board, base);
  if (keyed && typeof base.values === "function") displayMemo.set(stored, displayMemoOf(board, base, out));
  return out;
}

function computeDisplayRects(board, base) {
  const items = board.items;
  let folded = false;
  for (const item of items.values()) if (item?.type === "section" && item.collapsed) { folded = true; break; }
  // uid -> whether it or an ancestor is a collapsed section (walk stops at the board). Only built when one is.
  const under = folded ? new Map() : null;
  const foldedAtOrAbove = (start) => {
    const path = [];
    let walk = start;
    let hit = false;
    while (walk && walk !== board.uid) {
      const known = under.get(walk);
      if (known !== undefined) { hit = known; break; }
      const item = items.get(walk);
      if (!item) break;
      path.push(walk);
      if (item.type === "section" && item.collapsed) { hit = true; break; }
      walk = item.parentUid;
      if (path.length > items.size) break;
    }
    for (const uid of path) under.set(uid, hit);
    return hit;
  };
  const out = new Map();
  for (const [uid, r] of base) {
    if (!r) continue;
    const item = items.get(uid);
    if (item) {
      // anchorUid(board, uid) !== uid: a section note folds into its section, a member into its collapsed ancestor.
      if (item.type === "text" && item.look === "section-note" && items.get(item.parentUid)?.type === "section") continue;
      if (folded && item.parentUid !== board.uid && foldedAtOrAbove(item.parentUid)) continue;
    }
    const next = item?.type === "section" && item.collapsed
      ? { x: r.x, y: r.y, w: r.w, h: COLLAPSED_SECTION_H }
      : item?.type === "card" && item.collapsed
        ? { x: r.x, y: r.y, w: r.w, h: Math.min(r.h, COLLAPSED_CARD_H) }
      : item?.type === "text" && item.look === "sticky" && item.min
        ? { x: r.x, y: r.y, w: r.w, h: STICKY_HEADER_H }
        : { x: r.x, y: r.y, w: r.w, h: r.h };
    if (item?.type === "text" && item.shape) next.shape = item.shape;
    out.set(uid, next);
  }
  return out;
}

function displayMemoOf(board, base, out) {
  const n = base.size;
  const nums = new Float64Array(n * 4);
  const rects = new Array(n);
  let i = 0;
  for (const r of base.values()) {
    rects[i] = r;
    if (r) { nums[i * 4] = r.x; nums[i * 4 + 1] = r.y; nums[i * 4 + 2] = r.w; nums[i * 4 + 3] = r.h; }
    i += 1;
  }
  const m = board.items.size;
  const refs = new Array(m);
  const fields = new Array(m * 6);
  let j = 0;
  for (const item of board.items.values()) {
    refs[j] = item;
    const k = j * 6;
    fields[k] = item?.type; fields[k + 1] = item?.collapsed; fields[k + 2] = item?.look;
    fields[k + 3] = item?.min; fields[k + 4] = item?.shape; fields[k + 5] = item?.parentUid;
    j += 1;
  }
  return { board, items: board.items, uid: board.uid, n, m, nums, rects, refs, fields, out };
}

function displayMemoFresh(memo, board, stored) {
  if (memo.board !== board || memo.items !== board.items || memo.uid !== board.uid) return false;
  if (memo.n !== stored.size || memo.m !== board.items.size) return false;
  const { nums, rects, refs, fields } = memo;
  let i = 0;
  for (const r of stored.values()) {
    if (r !== rects[i]) return false;
    if (r && (r.x !== nums[i * 4] || r.y !== nums[i * 4 + 1] || r.w !== nums[i * 4 + 2] || r.h !== nums[i * 4 + 3])) return false;
    i += 1;
  }
  let j = 0;
  for (const item of board.items.values()) {
    if (item !== refs[j]) return false;
    const k = j * 6;
    if (item && (item.type !== fields[k] || item.collapsed !== fields[k + 1] || item.look !== fields[k + 2]
      || item.min !== fields[k + 3] || item.shape !== fields[k + 4] || item.parentUid !== fields[k + 5])) return false;
    j += 1;
  }
  return true;
}

// Per-pass O(1) resolver: validates section folds once, builds the anchor map once when any section is collapsed,
// and resolves any uid or edge endpoint in one Map read instead of scanning every section per call (devwave3
// move/zoom-btn: sectionMemoOf + anchorUid was 495 ms across edge passes).
export function anchorLookup(board) {
  const items = board?.items;
  if (!items) return (uid) => uid;
  const memo = sectionMemoOf(board);
  if (!memo.anyCollapsed) {
    return (uid) => {
      const start = items.get(uid);
      if (start && start.type === "text" && start.look === "section-note") {
        const parent = items.get(start.parentUid);
        if (parent?.type === "section") return parent.uid;
      }
      return uid;
    };
  }
  if (!memo.anchors || memo.boardUid !== board.uid) buildAnchors(board, memo);
  return (uid) => {
    const start = items.get(uid);
    if (!start) return uid;
    if (memo.seen.get(uid) !== start) buildAnchors(board, memo);
    return memo.anchors.get(uid) ?? uid;
  };
}

export function edgeAnchorLookup(board) {
  const items = board?.items;
  if (!items) return (uid) => uid;
  const resolve = anchorLookup(board);
  return (uid, home) => {
    if (items.has(uid)) return resolve(uid);
    const card = home?.cardUid;
    if (card && items.has(card)) return resolve(card);
    return uid;
  };
}

// The visible item an end attaches to. A card on this board sticks to itself (a stored home is ignored,
// so moving the card back out draws the arrow at the card again). A card that lives inside a board card
// on this board sticks to that board card, or to the section it is folded into.
export function edgeAnchor(board, uid, home) {
  if (board?.items?.has(uid)) return anchorUid(board, uid);
  const card = home?.cardUid;
  if (card && board?.items?.has(card)) return anchorUid(board, card);
  return uid;
}

// Endpoints after collapse. Null when both ends land on the same visible item (no loop on the section
// or on a board card that holds one end and is the other end).
export function routedEdge(board, edge, rects, resolveAnchor = null) {
  if (!board || !edge) return null;
  const fromOn = board.items.has(edge.from);
  const toOn = board.items.has(edge.to);
  const fromHome = !fromOn && edge.homeFrom?.cardUid ? edge.homeFrom : null;
  const toHome = !toOn && edge.homeTo?.cardUid ? edge.homeTo : null;
  const anchorOf = resolveAnchor || edgeAnchorLookup(board);
  const from = anchorOf(edge.from, fromHome);
  const to = anchorOf(edge.to, toHome);
  if (!from || !to || from === to) return null;
  const a = rects?.get(from);
  const b = rects?.get(to);
  if (!a || !b) return null;
  const out = { from, to, a, b };
  if (fromHome && anchorOf(fromHome.cardUid) === from) out.fromHome = fromHome;
  if (toHome && anchorOf(toHome.cardUid) === to) out.toHome = toHome;
  return out;
}

export function worldRects(board) {
  const rects = new Map();
  for (const item of board.items.values()) {
    const p = item.parentUid === board.uid ? null : rects.get(item.parentUid);
    const rect = { x: item.x + (p?.x ?? 0), y: item.y + (p?.y ?? 0), w: item.w, h: item.h };
    if (item.type === "text" && item.shape) rect.shape = item.shape;
    rects.set(item.uid, rect);
  }
  return rects;
}

export function worldRect(board, uid, rects) {
  if (rects) return rects.get(uid) ?? null;
  const item = board.items.get(uid);
  if (!item) return null;
  let x = item.x;
  let y = item.y;
  let parent = board.items.get(item.parentUid);
  while (parent) {
    x += parent.x;
    y += parent.y;
    parent = board.items.get(parent.parentUid);
  }
  const rect = { x, y, w: item.w, h: item.h };
  if (item.type === "text" && item.shape) rect.shape = item.shape;
  return rect;
}

export function descendantsOf(board, uid) {
  const out = new Set();
  const stack = [...(board.items.get(uid)?.members ?? [])];
  while (stack.length) {
    const u = stack.pop();
    if (out.has(u)) continue;
    out.add(u);
    stack.push(...(board.items.get(u)?.members ?? []));
  }
  return out;
}

function hasAncestorIn(board, uid, set) {
  let p = board.items.get(uid)?.parentUid;
  while (p && p !== board.uid) {
    if (set.has(p)) return true;
    p = board.items.get(p)?.parentUid;
  }
  return false;
}

export function topLevelOf(board, uids) {
  const list = [...uids].filter((u) => board.items.has(u));
  const set = new Set(list);
  return list.filter((u) => !hasAncestorIn(board, u, set));
}

// PXD-5: a card that a drop on another card's child row turns into a ref. Not a section frame, and not a nested
// board (its ref would mount the whole board inside the row).
export const rowDroppable = (item) => Boolean(item && item.type !== "section" && item.kind !== "board");

export function containerAt(board, point, { exclude = new Set(), rects } = {}) {
  const r = rects ?? worldRects(board);
  const ex = exclude instanceof Set ? exclude : new Set(exclude);
  let best = null;
  for (const uid of board.order) {
    const item = board.items.get(uid);
    if (item.type !== "section" || ex.has(uid) || hasAncestorIn(board, uid, ex)) continue;
    if (!contains(r.get(uid), point)) continue;
    if (!best || item.depth >= best.depth) best = item;
  }
  return best ? best.uid : board.uid;
}

export function toRelative(board, containerUid, worldPoint, rects) {
  if (containerUid === board.uid) return { x: worldPoint.x, y: worldPoint.y };
  const c = worldRect(board, containerUid, rects);
  return { x: worldPoint.x - c.x, y: worldPoint.y - c.y };
}

export function hitTest(board, point, rects, { sectionInterior = false, exclude = null } = {}) {
  const grid = gridFor(board, rects);
  if (grid) return hitTestGrid(board, point, rects, grid, sectionInterior, exclude);
  for (let i = board.order.length - 1; i >= 0; i--) {
    const item = board.items.get(board.order[i]);
    if (item.type === "section" || exclude?.has(item.uid)) continue;
    if (contains(rects.get(item.uid), point)) return { uid: item.uid, part: "body" };
  }
  for (let i = board.order.length - 1; i >= 0; i--) {
    const item = board.items.get(board.order[i]);
    if (item.type !== "section" || exclude?.has(item.uid)) continue;
    const r = rects.get(item.uid);
    if (!contains(r, point)) continue;
    if (point.y - r.y <= TITLE_BAND) return { uid: item.uid, part: "title" };
    const edge = Math.min(point.x - r.x, r.x + r.w - point.x, point.y - r.y, r.y + r.h - point.y);
    if (edge <= BORDER_BAND) return { uid: item.uid, part: "border" };
    if (sectionInterior) return { uid: item.uid, part: "interior" };
  }
  return null;
}

// The same two passes over the cell's candidates only (ascending paint order, walked from the top).
function hitTestGrid(board, point, rects, grid, sectionInterior, exclude) {
  const cand = candidatesAt(grid, point);
  for (let k = cand.length - 1; k >= 0; k--) {
    const item = board.items.get(board.order[cand[k]]);
    if (!item || item.type === "section" || exclude?.has(item.uid)) continue;
    if (contains(rects.get(item.uid), point)) return { uid: item.uid, part: "body" };
  }
  for (let k = cand.length - 1; k >= 0; k--) {
    const item = board.items.get(board.order[cand[k]]);
    if (!item || item.type !== "section" || exclude?.has(item.uid)) continue;
    const r = rects.get(item.uid);
    if (!contains(r, point)) continue;
    if (point.y - r.y <= TITLE_BAND) return { uid: item.uid, part: "title" };
    const edge = Math.min(point.x - r.x, r.x + r.w - point.x, point.y - r.y, r.y + r.h - point.y);
    if (edge <= BORDER_BAND) return { uid: item.uid, part: "border" };
    if (sectionInterior) return { uid: item.uid, part: "interior" };
  }
  return null;
}

export function boundsOf(rectList) {
  const list = [...rectList];
  return list.length ? list.reduce(unionRect) : null;
}

// Top-left of a card whose center sits on the content center. An empty board uses the origin.
export function cardAtCenter(bounds, size) {
  const w = size?.w || 0;
  const h = size?.h || 0;
  const cx = bounds ? bounds.x + bounds.w / 2 : 0;
  const cy = bounds ? bounds.y + bounds.h / 2 : 0;
  return { x: cx - w / 2, y: cy - h / 2 };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const PREVIEW_MIN = { w: DEFAULT_SIZES.card.w * 2, h: DEFAULT_SIZES.card.h * 2 };
const PREVIEW_TITLE = 40;

// Thumbnail of a nested board card: the child's items as fractions of a padded frame around their bounds.
// Built from the card's already pulled subtree, so it needs no extra read. `bounds` stays the unpadded
// absolute child bounds (moveIntoBoard uses it); `rects`/`edges` are relative to the drawn frame.
export function boardPreview(item, { max = 60, maxEdges = Infinity, aspect = null, pad = 0.12 } = {}) {
  const empty = { count: 0, aspect: 1.6, rects: [], edges: [], bounds: null, empty: true };
  const child = buildBoard({
    ":block/uid": item?.uid,
    ":block/string": item?.string ?? "",
    ":block/children": item?.content ?? [],
  });
  if (!child) return empty;
  const world = worldRects(child);
  const bounds = boundsOf([...world.values()]);
  if (!bounds) return empty;
  const bw = bounds.w || 1;
  const bh = bounds.h || 1;
  let w = Math.max(bw, PREVIEW_MIN.w);
  let h = Math.max(bh, PREVIEW_MIN.h);
  const p = Math.max(FIT_PAD, pad * Math.max(bw, bh));
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  w += 2 * p;
  h += 2 * p;
  const target = isNum(aspect) && aspect > 0 ? aspect : clamp(w / h, 0.25, 4);
  if (w / h < target) w = h * target;
  else h = w / target;
  const fx = cx - w / 2;
  const fy = cy - h / 2;
  const rects = [];
  for (const uid of child.order) {
    if (rects.length >= max) break;
    const r = world.get(uid);
    const it = child.items.get(uid);
    let title;
    if (it.type === "section") title = it.title;
    else title = firstLine(it.string).slice(0, PREVIEW_TITLE) || (it.kind === "board" ? it.title.slice(0, PREVIEW_TITLE) : "");
    rects.push({
      x: (r.x - fx) / w, y: (r.y - fy) / h, w: r.w / w, h: r.h / h,
      type: it.type, kind: it.kind, color: it.color, title,
      ...(it.type === "text" && it.shape ? { shape: it.shape } : {}),
      ...(!title && it.kind === "block" && it.target?.uid ? { ref: it.target.uid } : {}),
    });
  }
  const edges = [];
  for (const e of child.edges.values()) {
    if (edges.length >= maxEdges) break;
    if (!e.valid) continue;
    // An arrow that ends on an arrow is valid but has no rect: it is left out of the thumbnail.
    const ra = world.get(e.from);
    const rb = world.get(e.to);
    if (!ra || !rb) continue;
    const a = centerOf(ra);
    const b = centerOf(rb);
    edges.push({ x1: (a.x - fx) / w, y1: (a.y - fy) / h, x2: (b.x - fx) / w, y2: (b.y - fy) / h });
  }
  return { count: child.items.size, aspect: target, rects, edges, bounds, empty: false };
}

const NEST_SKIP_MARKERS = new Set(["edges", "snapshots", "regions", "trails", "picture", "sheets"]);

// Sub-board nesting summary from an item's already-pulled children (zero extra Roam reads).
// Direct sub-boards (including those inside sections) become chips; grandchildren show as `subCount` ("▸ N"),
// and `depthCue` (0, 1 or 2) drives the stacked-sheet depth cue shared with the Atlas.
export function boardNestSummary(item, resolve = null) {
  const empty = { subBoards: [], totalSubBoards: 0, maxDepth: 0, depthCue: 0, cardCount: 0 };
  const rawKids = Array.isArray(item?.content) ? item.content : Array.isArray(item?.[":block/children"]) ? item[":block/children"] : [];
  if (!rawKids.length) return empty;
  const sortKids = (list) => list.slice().sort((a, b) => (Number(a?.[":block/order"] ?? a?.order) || 0) - (Number(b?.[":block/order"] ?? b?.order) || 0));
  const kidsOf = (node) => {
    const k = node?.[":block/children"] ?? node?.children ?? node?.content;
    return Array.isArray(k) ? sortKids(k) : [];
  };
  const collectBoards = (children, seen) => {
    const boards = [];
    let cards = 0;
    for (const child of children) {
      const uid = child?.[":block/uid"] ?? child?.uid ?? "";
      if (!uid || seen.has(uid)) continue;
      const plexus = readPlexus(child?.[":block/props"] ?? child?.props);
      if (NEST_SKIP_MARKERS.has(plexus?.type)) continue;
      const str = String(child?.[":block/string"] ?? child?.string ?? "");
      const cls = classifyString(str);
      if (cls.kind === "regions" || cls.kind === "region" || isDrawingString(str)) continue;
      if (cls.kind === "board") {
        seen.add(uid);
        boards.push({ node: child, uid, string: str });
        continue;
      }
      const isSection = plexus?.type === "section" || (!plexus && (Number(child?.[":block/heading"] ?? child?.heading) || 0) > 0 && kidsOf(child).length > 0);
      if (isSection) {
        const inner = collectBoards(kidsOf(child), seen);
        for (const b of inner.boards) boards.push(b);
        cards += inner.cards;
      } else {
        cards += 1;
      }
    }
    return { boards, cards };
  };
  const depthInfo = (node, seen) => {
    const nextSeen = new Set(seen);
    const { boards, cards } = collectBoards(kidsOf(node), nextSeen);
    if (!boards.length) return { direct: 0, total: 0, maxDepth: 0, cards };
    let total = boards.length;
    let maxDepth = 1;
    for (const b of boards) {
      const sub = depthInfo(b.node, nextSeen);
      total += sub.total;
      if (sub.maxDepth + 1 > maxDepth) maxDepth = sub.maxDepth + 1;
    }
    return { direct: boards.length, total, maxDepth, cards };
  };
  const seen = new Set(item?.uid ? [item.uid] : []);
  const top = collectBoards(sortKids(rawKids), seen);
  if (!top.boards.length) return { ...empty, cardCount: top.cards };
  let totalSubBoards = top.boards.length;
  let maxDepth = 1;
  const subBoards = top.boards.map((b) => {
    const sub = depthInfo(b.node, seen);
    totalSubBoards += sub.total;
    if (sub.maxDepth + 1 > maxDepth) maxDepth = sub.maxDepth + 1;
    const rawTitle = parseBoardTitle(b.string);
    const label = boardLabel(b.string, resolve);
    return {
      uid: b.uid,
      title: label,
      untitled: isUntitledBoard(rawTitle),
      subCount: sub.direct,
      descendantCount: sub.total,
      cardCount: sub.cards,
    };
  });
  return {
    subBoards,
    totalSubBoards,
    maxDepth,
    depthCue: Math.min(2, maxDepth),
    cardCount: top.cards,
  };
}

// Grow-only plan that keeps auto-fit sections around their members. `rects` are world rects (may hold live
// drag rects); touched uids walk up their section chain and each section grows to contain the padded child.
// A pinned section never grows (the walk stops at it).
export function sectionFitPlan(board, rects, touchedUids, {
  pad = FIT_PAD,
  skip = new Set(),
  parentOf = (u) => board.items.get(u)?.parentUid,
} = {}) {
  const work = new Map();
  const same = (a, b) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01
    && Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01;
  for (const touched of touchedUids) {
    let cur = touched;
    for (let guard = 0; guard < 256; guard++) {
      const pid = parentOf(cur);
      if (!pid || pid === board.uid) break;
      const sec = board.items.get(pid);
      if (!sec || sec.type !== "section" || sec.autofit === false || sec.pinned || skip.has(pid)) break;
      const secRect = work.get(pid) ?? rects.get(pid);
      const childRect = work.get(cur) ?? rects.get(cur);
      if (!secRect || !childRect) break;
      const need = unionRect(secRect, inflate(childRect, pad));
      if (same(need, secRect)) break;
      work.set(pid, need);
      cur = pid;
    }
  }
  const depthOf = (u) => {
    let d = 0;
    let cur = u;
    for (let i = 0; i < 256; i++) {
      const pid = parentOf(cur);
      if (!pid || pid === board.uid) break;
      d++;
      cur = pid;
    }
    return d;
  };
  return [...work.entries()]
    .map(([uid, rect]) => ({ uid, rect, depth: depthOf(uid) }))
    .sort((a, b) => b.depth - a.depth)
    .map(({ uid, rect }) => ({ uid, rect }));
}

// Most items one fit may move out of the way: one props write each, so the growth and its pushes stay one undo step.
export const FIT_PUSH_CAP = 24;

// Least shift that takes `r` clear of `after` (plus gap) on a side its frame stood on before the growth; right/down
// win ties. Sides compare frames (`before`, `rf`); distances use the boxes with titles (`after`, `r`), so a section
// flush against the frame, its title pill already in the gap, still has a side.
function clearShift(before, after, rf, r, gap) {
  const eps = 0.01;
  const opts = [];
  if (rf.x >= before.x + before.w - eps) opts.push({ x: after.x + after.w + gap - r.x, y: 0 });
  if (rf.y >= before.y + before.h - eps) opts.push({ x: 0, y: after.y + after.h + gap - r.y });
  if (rf.x + rf.w <= before.x + eps) opts.push({ x: after.x - gap - r.x - r.w, y: 0 });
  if (rf.y + rf.h <= before.y + eps) opts.push({ x: 0, y: after.y - gap - r.y - r.h });
  let best = null;
  for (const o of opts) if (!best || Math.abs(o.x) + Math.abs(o.y) < Math.abs(best.x) + Math.abs(best.y)) best = o;
  return best;
}

// E1: the shift for a card that a growing card pushes. Only down (it stood below the card's old frame) or right (it stood
// beside it); never up or left, so a growing card never moves what is above it or before it in reading order.
function forwardShift(before, after, rf, r, gap) {
  const eps = 0.01;
  const opts = [];
  if (rf.y >= before.y + before.h - eps) opts.push({ x: 0, y: after.y + after.h + gap - r.y });
  if (rf.x >= before.x + before.w - eps) opts.push({ x: after.x + after.w + gap - r.x, y: 0 });
  let best = null;
  for (const o of opts) if (o.x >= 0 && o.y >= 0 && (!best || o.x + o.y < best.x + best.y)) best = o;
  return best;
}

// PXD-23: sectionFitPlan that never grows a section over what stands beside it. Each section the fit grows is a
// mover among its siblings; a sibling it now overlaps (and did not before) moves as a whole unit, with everything
// in it, by the least distance that clears the frame on the side it stood on. A moved unit is a mover too (chains),
// and its own section fits around it in the next round (nested). Pinned items and `skip` never move: a pushed unit
// goes on past them. A grown frame may still cover one, since its members and the pinned item both stay. Sections count
// their title above the frame. Returns the grown sections (deepest first), the moved units, and the final world
// rect of every item that changed (a moved unit's descendants included).
// E1: `grownCards` (uid -> frame before the growth; `rects` already holds the grown frame) makes a grown card a mover
// too. It pushes the siblings it now covers down or right only, and the ones it pushes the same way move by one delta
// (the largest needed), so cards that lined up still line up; a card they push in turn moves by at least that delta.
export function sectionFitClearPlan(board, rects, touchedUids, {
  pad = FIT_PAD,
  gap = FIT_PAD,
  skip = new Set(),
  parentOf = (u) => board.items.get(u)?.parentUid,
  maxMoves = FIT_PUSH_CAP,
  grownCards = null,
  fitSections = true,
} = {}) {
  const world = new Map(rects);
  const grown = new Map();
  const moved = new Set();
  const changed = new Set();
  const kidsOf = (pid) => (pid === board.uid ? board.roots : board.items.get(pid)?.members) ?? [];
  const occ = (u, r) => (board.items.get(u)?.type === "section" ? withTitle(r) : r);
  const translate = (u, dx, dy) => {
    const r = world.get(u);
    if (r) world.set(u, { ...r, x: r.x + dx, y: r.y + dy });
    changed.add(u);
    for (const m of board.items.get(u)?.members ?? []) translate(m, dx, dy);
  };
  const cardBefore = grownCards instanceof Map ? grownCards : new Map();
  let touched = [...touchedUids];
  for (const u of cardBefore.keys()) if (!touched.includes(u)) touched.push(u);
  const isPinned = (u) => skip.has(u) || Boolean(board.items.get(u)?.pinned);
  // Past pinned and skipped siblings (obstacles): the push goes on along its own axis until it is clear.
  const pastObstacles = (s, m, r, r0, d) => {
    for (let hop = 0; hop < 64; hop++) {
      const at = { ...r, x: r.x + d.x, y: r.y + d.y };
      const hit = kidsOf(parentOf(s) ?? board.uid).find((p) => p !== s && p !== m.uid
        && isPinned(p) && world.get(p) && intersects(at, occ(p, world.get(p)))
        && !(r0 && rects.get(p) && intersects(r0, rects.get(p))));
      if (!hit) break;
      const p = occ(hit, world.get(hit));
      if (d.x > 0) d.x = p.x + p.w + gap - r.x;
      else if (d.x < 0) d.x = p.x - gap - r.x - r.w;
      else if (d.y > 0) d.y = p.y + p.h + gap - r.y;
      else d.y = p.y - gap - r.y - r.h;
    }
    return d;
  };
  for (let round = 0; round < 64 && touched.length; round++) {
    const queue = [];
    if (round === 0) {
      // R10: a grown section passed here (a lane that grew to hold new bands or cards) pushes the same way.
      for (const [u, before] of cardBefore) {
        const now = world.get(u);
        if (!now || !before) continue;
        if (now.h > before.h + 0.01 || now.w > before.w + 0.01) queue.push({ uid: u, before, forward: true, delta: null });
      }
    }
    // fitSections false ("Auto-fit sections" off): no section grows; grown cards still push their siblings (E1).
    for (const { uid, rect } of fitSections ? sectionFitPlan(board, world, touched, { pad, skip, parentOf }) : []) {
      queue.push({ uid, before: world.get(uid) });
      world.set(uid, rect);
      grown.set(uid, rect);
      changed.add(uid);
    }
    touched = [];
    while (queue.length) {
      const m = queue.shift();
      const after = occ(m.uid, world.get(m.uid));
      const was = cardBefore.get(m.uid) ?? rects.get(m.uid);
      if (m.forward) {
        // A card's push: every newly covered sibling that goes down moves by the same delta, and so does every one
        // that goes right. At least the delta that moved this card, so a column pushed in turn keeps its spacing.
        const hits = [];
        for (const s of kidsOf(parentOf(m.uid) ?? board.uid)) {
          if (s === m.uid || isPinned(s)) continue;
          const rf = world.get(s);
          const r = rf && occ(s, rf);
          if (!r || !intersects(after, r)) continue;
          // Overlap before the growth: a sibling that grew in the same call is read at its own frame before it grew.
          const r0 = cardBefore.get(s) ?? rects.get(s);
          if (was && r0 && intersects(was, r0)) continue;
          const d = forwardShift(m.before, after, rf, r, gap);
          if (d) hits.push({ s, rf, r, r0, d });
        }
        let down = m.delta?.y > 0 ? m.delta.y : 0;
        let right = m.delta?.x > 0 ? m.delta.x : 0;
        for (const h of hits) {
          if (h.d.y > 0) down = Math.max(down, h.d.y);
          else right = Math.max(right, h.d.x);
        }
        for (const h of hits) {
          if (moved.size >= maxMoves && !moved.has(h.s)) continue;
          const d = pastObstacles(h.s, m, h.r, h.r0, h.d.y > 0 ? { x: 0, y: down } : { x: right, y: 0 });
          const prev = world.get(h.s);
          translate(h.s, d.x, d.y);
          moved.add(h.s);
          queue.push({ uid: h.s, before: prev, forward: true, delta: d });
          touched.push(h.s);
        }
        continue;
      }
      for (const s of kidsOf(parentOf(m.uid) ?? board.uid)) {
        if (s === m.uid || skip.has(s) || board.items.get(s)?.pinned) continue;
        const rf = world.get(s);
        const r = rf && occ(s, rf);
        if (!r || !intersects(after, r)) continue;
        // Frames that overlapped before stay as the user left them. A title pill in the gap is no overlap.
        const r0 = cardBefore.get(s) ?? rects.get(s);
        if (was && r0 && intersects(was, r0)) continue;
        const d = clearShift(m.before, after, rf, r, gap);
        if (!d || (moved.size >= maxMoves && !moved.has(s))) continue;
        // An item that never moves (pinned, or being resized) is an obstacle: the push goes on past it.
        pastObstacles(s, m, r, r0, d);
        const prev = world.get(s);
        translate(s, d.x, d.y);
        moved.add(s);
        queue.push({ uid: s, before: prev });
        touched.push(s);
      }
    }
  }
  const depthOf = (u) => {
    let d = 0;
    for (let cur = u, i = 0; i < 256; i++) {
      cur = parentOf(cur);
      if (!cur || cur === board.uid) break;
      d++;
    }
    return d;
  };
  const sections = [...grown.entries()]
    .map(([uid, rect]) => ({ uid, rect: world.get(uid) ?? rect, depth: depthOf(uid) }))
    .sort((a, b) => b.depth - a.depth)
    .map(({ uid, rect }) => ({ uid, rect }));
  const final = new Map();
  for (const u of changed) final.set(u, world.get(u));
  return { grown: sections, moved: [...moved], world: final };
}

// Top-level cards and sections, then the Connections block. Nested members stay inside their parent
// render, so the sidebar outline does not list them twice and does not write :block/open.
export function sidebarOutlineUids(board) {
  if (!board) return [];
  const uids = [...(board.roots || [])];
  if (board.containerUid) uids.push(board.containerUid);
  return uids;
}

// Desired sibling order so the outline reads like the board: top to bottom, then left to right.
// A section stays a parent. Its cards are ordered inside it, not lifted up next to it.
export function byReadingPosition(uids, board, rects) {
  const key = (uid) => {
    const r = rects?.get?.(uid);
    const item = board?.items?.get(uid);
    return { y: r?.y ?? item?.y ?? 0, x: r?.x ?? item?.x ?? 0 };
  };
  return [...(uids || [])].sort((a, b) => {
    const pa = key(a);
    const pb = key(b);
    return pa.y - pb.y || pa.x - pb.x || (a < b ? -1 : a > b ? 1 : 0);
  });
}

export function readingOrder(board, rects) {
  if (!board) return [];
  const byPos = (uids) => byReadingPosition(uids, board, rects);
  const groups = [];
  const visit = (parent, uids) => {
    const sorted = byPos(uids);
    if (!sorted.length) return;
    groups.push({ parent, uids: sorted });
    for (const uid of sorted) {
      const item = board.items.get(uid);
      if (item?.type === "section") visit(uid, item.members);
    }
  };
  visit(board.uid, board.roots);
  return groups;
}

// Item uids in Roam outline order (depth first, siblings by block order): the Tab traversal order.
export function outlineOrder(board) {
  const byOrder = (uids) => uids
    .map((u, i) => ({ u, i, o: board.items.get(u)?.order ?? i }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map(({ u }) => u);
  const out = [];
  const visit = (uid) => {
    out.push(uid);
    for (const m of byOrder(board.items.get(uid).members)) visit(m);
  };
  for (const uid of byOrder(board.roots)) visit(uid);
  return out;
}

export function itemsInRect(board, rect, rects, { mode = "contain" } = {}) {
  const test = mode === "intersect" ? intersects : (r, a) => containsRect(r, a);
  const hits = [];
  for (const uid of board.order) {
    const r = rects.get(uid);
    if (r && test(rect, r)) hits.push(uid);
  }
  return topLevelOf(board, hits);
}

function onSegment(a, b, p) {
  const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
  if (Math.abs(cross) > 1e-9) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  if (dot < -1e-9) return false;
  const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  return dot <= len2 + 1e-9;
}

// Even-odd fill. A point on an edge counts as inside. Fewer than three vertices is never inside.
export function pointInPolygon(point, polygon) {
  const n = polygon?.length ?? 0;
  if (!point || n < 3) return false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (onSegment(polygon[j], polygon[i], point)) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const yi = polygon[i].y;
    const yj = polygon[j].y;
    const xi = polygon[i].x;
    const xj = polygon[j].x;
    const intersect = (yi > point.y) !== (yj > point.y)
      && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Item center inside the polygon, then the outermost selected ancestor, same rule as the rectangle marquee.
export function itemsInPolygon(board, polygon, rects) {
  if (!board || !Array.isArray(polygon) || polygon.length < 3) return [];
  const r = rects ?? worldRects(board);
  const hits = [];
  for (const uid of board.order) {
    const rect = r.get(uid);
    if (rect && pointInPolygon(centerOf(rect), polygon)) hits.push(uid);
  }
  return topLevelOf(board, hits);
}

// Every item of the same stored color. A missing color matches the other uncolored items. Edges are not items.
export function sameColorUids(board, uid) {
  const seed = board?.items.get(uid);
  if (!seed) return [];
  const color = seed.color || null;
  const out = [];
  for (const id of board.order) {
    const item = board.items.get(id);
    if ((item.color || null) === color) out.push(id);
  }
  return out;
}

// Undirected component over valid edges. The seed is included. Invalid edges and missing endpoints are skipped.
export function connectedUids(board, uid) {
  if (!board?.items.has(uid)) return [];
  const adj = new Map();
  const link = (a, b) => {
    if (!board.items.has(a) || !board.items.has(b) || a === b) return;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  };
  for (const edge of board.edges.values()) {
    if (!edge.valid) continue;
    link(edge.from, edge.to);
  }
  const out = [];
  const seen = new Set([uid]);
  const queue = [uid];
  while (queue.length) {
    const current = queue.shift();
    out.push(current);
    for (const next of adj.get(current) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return out;
}

// Everything nested in a section, including cards inside inner sections. Direct members stay on item.members.
export function sectionAllUids(board, uid) {
  const item = board?.items.get(uid);
  if (!item || item.type !== "section") return [];
  const kids = descendantsOf(board, uid);
  return board.order.filter((id) => kids.has(id));
}

export function membershipPlan(board, movedUids, rects) {
  const moved = topLevelOf(board, movedUids);
  const exclude = new Set(moved);
  const plan = [];
  for (const uid of moved) {
    const item = board.items.get(uid);
    const r = rects.get(uid);
    const toParent = containerAt(board, centerOf(r), { exclude, rects });
    if (toParent === item.parentUid) continue;
    const rel = toRelative(board, toParent, { x: r.x, y: r.y }, rects);
    plan.push({ uid, fromParent: item.parentUid, toParent, x: rel.x, y: rel.y });
  }
  return plan;
}

export function sectionAdoptPlan(board, sectionUid, rects) {
  const section = board.items.get(sectionUid);
  if (!section) return [];
  const sr = rects.get(sectionUid);
  const parentUid = section.parentUid;
  const siblings = parentUid === board.uid ? board.roots : board.items.get(parentUid).members;
  const plan = [];
  for (const uid of siblings) {
    if (uid === sectionUid) continue;
    const r = rects.get(uid);
    if (!contains(sr, centerOf(r))) continue;
    const rel = toRelative(board, sectionUid, { x: r.x, y: r.y }, rects);
    plan.push({ uid, toParent: sectionUid, x: rel.x, y: rel.y });
  }
  for (const uid of section.members) {
    const r = rects.get(uid);
    if (contains(sr, centerOf(r))) continue;
    const rel = toRelative(board, parentUid, { x: r.x, y: r.y }, rects);
    plan.push({ uid, toParent: parentUid, x: rel.x, y: rel.y });
  }
  return plan;
}

export function edgesTouching(board, uidSet) {
  const full = new Set(uidSet);
  for (const u of uidSet) for (const d of descendantsOf(board, u)) full.add(d);
  const out = new Set();
  for (const e of board.edges.values()) if (full.has(e.from) || full.has(e.to)) out.add(e.uid);
  // An arrow can end on another arrow's label. When that arrow redraws, so does the one on it.
  if (out.size) for (const e of board.edges.values()) if (!out.has(e.uid) && (out.has(e.from) || out.has(e.to))) out.add(e.uid);
  return out;
}

export function findEdge(board, from, to) {
  for (const e of board.edges.values()) if (e.from === from && e.to === to) return e;
  return null;
}

export function diffBoards(prev, next) {
  if (!prev || !next) {
    const dirty = new Set();
    if (next) {
      for (const u of next.items.keys()) dirty.add(u);
      for (const u of next.edges.keys()) dirty.add(u);
    }
    return { structural: true, dirty };
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Child trees ride on item.content. A keystroke there is not a layout change, so the diff
  // looks at string, kind, plexus fields, parent, and order — not the pulled children.
  // A mind map's tree is in mindKey (a string of what the layout reads); the layout object itself is not compared.
  const body = (item) => {
    const { content, mindLayout, ...rest } = item;
    return rest;
  };
  let structural = prev.containerUid !== next.containerUid
    || prev.items.size !== next.items.size
    || prev.edges.size !== next.edges.size
    || !same(prev.roots, next.roots)
    || !same(prev.order, next.order)
    || !same(prev.views, next.views)
    || !same(prev.trails || [], next.trails || []);
  const dirty = new Set();
  if (prev.string !== next.string || !same(prev.plexus, next.plexus)) dirty.add(next.uid);
  for (const [uid, item] of next.items) {
    const old = prev.items.get(uid);
    if (!old) { structural = true; dirty.add(uid); continue; }
    if (old.parentUid !== item.parentUid || !same(old.members, item.members)) structural = true;
    if (old.string !== item.string || old.kind !== item.kind || old.parentUid !== item.parentUid || old.order !== item.order || !same(body(old), body(item))) dirty.add(uid);
  }
  for (const [uid, edge] of next.edges) {
    const old = prev.edges.get(uid);
    if (!old) { structural = true; dirty.add(uid); continue; }
    if (!same(old, edge)) dirty.add(uid);
  }
  return { structural, dirty };
}
