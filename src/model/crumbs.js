// Pure breadcrumb model (Round 5 N2): host page / daily note detection, unnamed board context placeholders,
// and middle-collapsing layout that always preserves the host page and the current board.
import { isDiagramString } from "../discovery.js";
import { isContainerString } from "./regions.js";
import {
  BOARD_TONES,
  PALETTE,
  UNTITLED_BOARD,
  dailyPageTitle,
  firstLine,
  hexColor,
  isUntitledBoard,
  parseBoardTitle,
  plainText,
  readPlexus,
} from "./schema.js";

const CONTAINER_TYPES = new Set(["edges", "snapshots", "regions", "trails", "picture", "sheets"]);
const CONTAINER_NAMES = new Set(["connections", "snapshots", "regions", "trails", "picture", "print sheets"]);

const DAILY_UID_RE = /^(\d{2})-(\d{2})-(\d{4})$/;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PLACEHOLDER_MAX = 38;

// Rejects raw Roam block UIDs or bare ((uid)) references so they never masquerade as a board title.
export function looksLikeUid(s) {
  const t = String(s ?? "").trim();
  if (!t) return true;
  if (/^\(\([\w-]{6,64}\)\)$/.test(t)) return true;
  // Roam UIDs are 9-character base64url strings containing digits/mixed case without spaces.
  if (/^[A-Za-z0-9_-]{9}$/.test(t) && /\d/.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t)) return true;
  return false;
}

export function formatDailyShort(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

function dateFromDailyUid(uid) {
  const m = DAILY_UID_RE.exec(String(uid ?? ""));
  if (!m) return null;
  const month = Number(m[1]) - 1;
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  return new Date(year, month, day);
}

// Roam stores :log/id as UTC midnight; extract UTC calendar components so negative UTC offsets never shift a day.
function dateFromLogId(logId) {
  if (logId == null || logId === "") return null;
  const n = Number(logId);
  if (!Number.isFinite(n)) return null;
  const utc = new Date(n);
  if (Number.isNaN(utc.getTime())) return null;
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
}

function shortDateFromTitle(title) {
  const m = /^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})$/.exec(String(title ?? "").trim());
  if (!m) return "";
  const idx = MONTHS_FULL.findIndex((mon) => mon.toLowerCase() === m[1].toLowerCase());
  if (idx < 0) return "";
  return `${MONTHS_SHORT[idx]} ${Number(m[2])}`;
}

// Extracts the host Roam page (normal page or daily note) from the existing ANCESTORS_PATTERN pull.
export function hostPageFromPull(pulled) {
  if (!pulled || typeof pulled !== "object") return null;
  const rawPage = pulled[":block/page"] ?? pulled.page ?? null;
  let page = Array.isArray(rawPage) ? rawPage[0] : rawPage;
  if (!page || typeof page !== "object") {
    const parents = Array.isArray(pulled[":block/parents"] ?? pulled.parents) ? (pulled[":block/parents"] ?? pulled.parents) : [];
    page = parents.find((p) => {
      if (!p || typeof p !== "object") return false;
      if (typeof (p[":node/title"] ?? p.title) === "string" && (p[":node/title"] ?? p.title)) return true;
      if (p[":log/id"] != null) return true;
      return DAILY_UID_RE.test(String(p[":block/uid"] ?? p.uid ?? ""));
    }) || null;
  }
  if (!page) return null;
  const uid = String(page[":block/uid"] ?? page.uid ?? "");
  const rawTitle = String(page[":node/title"] ?? page.title ?? "").trim();
  const logId = page[":log/id"];
  const uidDate = dateFromDailyUid(uid);
  const daily = Boolean(logId != null || uidDate);
  let title = rawTitle;
  let shortDate = "";
  if (daily) {
    const date = uidDate || dateFromLogId(logId);
    if (!title && date) title = dailyPageTitle(date);
    shortDate = date ? formatDailyShort(date) : shortDateFromTitle(title);
  }
  if (!title) return null;
  return { uid, title, daily, shortDate };
}

function cleanCandidate(raw) {
  const text = plainText(firstLine(String(raw ?? "")), PLACEHOLDER_MAX + 12).trim();
  if (!text || /^\{\{/.test(text) || looksLikeUid(text)) return "";
  return text.length > PLACEHOLDER_MAX ? `${text.slice(0, PLACEHOLDER_MAX - 1).trimEnd()}…` : text;
}

// Quiet contextual placeholder for an unnamed board ({{[[diagram]]}} or "Untitled board"):
// 1) first section title, 2) first card title, 3) daily "Board · Dec 7", 4) "Untitled board".
// Accepts a live board model, a raw Roam block (with :block/children), or an Atlas preview mini.
export function unnamedBoardPlaceholder({ board = null, rawBlock = null, mini = null, hostPage = null } = {}) {
  if (board?.items instanceof Map && Array.isArray(board.order)) {
    for (const uid of board.order) {
      const it = board.items.get(uid);
      if (it?.type !== "section") continue;
      const cand = cleanCandidate(it.title || it.string);
      if (cand) return cand;
    }
    for (const uid of board.order) {
      const it = board.items.get(uid);
      if (!it || it.type === "section") continue;
      if (it.kind === "board" && isUntitledBoard(it.title)) continue;
      const cand = cleanCandidate(it.title || it.string);
      if (cand) return cand;
    }
  }
  const rawKids = Array.isArray(rawBlock?.[":block/children"] ?? rawBlock?.children)
    ? (rawBlock[":block/children"] ?? rawBlock.children)
    : null;
  if (rawKids && rawKids.length) {
    const ordered = rawKids
      .map((c, i) => ({ c, i }))
      .sort((a, b) => (a.c?.[":block/order"] ?? a.c?.order ?? a.i) - (b.c?.[":block/order"] ?? b.c?.order ?? b.i) || a.i - b.i)
      .map(({ c }) => c);
    const items = [];
    for (const c of ordered) {
      if (!c || typeof c !== "object") continue;
      const str = String(c[":block/string"] ?? c.string ?? "");
      const px = readPlexus(c[":block/props"] ?? c.props);
      if (px?.type && CONTAINER_TYPES.has(px.type)) continue;
      const low = str.trim().toLowerCase();
      if (CONTAINER_NAMES.has(low) || isContainerString(str)) continue;
      items.push({ str, px });
    }
    for (const { str, px } of items) {
      if (px?.type !== "section") continue;
      const cand = cleanCandidate(str);
      if (cand) return cand;
    }
    for (const { str, px } of items) {
      if (px?.type === "section") continue;
      if (isDiagramString(str)) {
        const own = parseBoardTitle(str);
        if (!own || isUntitledBoard(own)) continue;
        const cand = cleanCandidate(own);
        if (cand) return cand;
        continue;
      }
      const cand = cleanCandidate(str);
      if (cand) return cand;
    }
  }
  if (Array.isArray(mini?.rects) && mini.rects.length) {
    for (const r of mini.rects) {
      if (r?.type !== "section") continue;
      const cand = cleanCandidate(r.title);
      if (cand) return cand;
    }
    for (const r of mini.rects) {
      if (!r || r.type === "section") continue;
      const cand = cleanCandidate(r.title);
      if (cand) return cand;
    }
  }
  if (hostPage?.daily && hostPage?.shortDate) return `Board · ${hostPage.shortDate}`;
  return UNTITLED_BOARD;
}

// Single board-crumb naming function shared by the current crumb and every ancestor crumb.
export function crumbBoardName({ title = "", rawTitle = "", placeholderTitle = "", board = null, rawBlock = null, mini = null, hostPage = null } = {}) {
  const rawBoardTitle = board ? String(board.title ?? "") : String(rawTitle || title || "");
  const unnamed = board ? isUntitledBoard(board.title) : isUntitledBoard(rawTitle || title);
  if (!unnamed) {
    const shown = (!looksLikeUid(title) && String(title || "").trim())
      || (!looksLikeUid(rawBoardTitle) && String(rawBoardTitle || "").trim())
      || UNTITLED_BOARD;
    return { title: shown, rawTitle: String(rawBoardTitle || shown).trim(), placeholder: false };
  }
  const derived = unnamedBoardPlaceholder({ board, rawBlock, mini, hostPage });
  const precomputed = !looksLikeUid(placeholderTitle) && !isUntitledBoard(placeholderTitle) ? String(placeholderTitle || "").trim() : "";
  const resolved = (board || rawBlock || mini)
    ? (derived !== UNTITLED_BOARD ? derived : (precomputed || derived))
    : (precomputed || derived);
  return { title: resolved, rawTitle: "", placeholder: true };
}

export function crumbColorVar(color) {
  const c = String(color ?? "").trim();
  if (!c || c === "paper") return null;
  if (PALETTE.includes(c) || (BOARD_TONES.includes(c) && c !== "paper")) return `var(--pxd-${c}-line)`;
  return hexColor(c);
}

// Full display model for the breadcrumb row.
// `crumbs` stays the board-only navigation trail (preserving Escape/Back and onCrumb indices);
// `hostPage` is prepended visually as the location anchor and never collapses.
export function buildCrumbModel({ hostPage = null, crumbs = [], board = null, maxVisible = 4 } = {}) {
  const list = Array.isArray(crumbs) ? crumbs : [];
  const cap = Math.max(2, Number(maxVisible) || 4);
  const segments = [];

  if (hostPage && typeof hostPage.title === "string" && hostPage.title.trim()) {
    segments.push({
      kind: hostPage.daily ? "daily" : "page",
      uid: String(hostPage.uid || ""),
      title: hostPage.title.trim(),
      host: true,
      current: false,
      placeholder: false,
      color: null,
      boardIndex: -1,
    });
  }

  const lastBoardIdx = list.length - 1;
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i] || {};
    const isCurrent = i === lastBoardIdx;
    const named = crumbBoardName({
      title: c.title,
      rawTitle: c.rawTitle,
      placeholderTitle: c.placeholderTitle,
      board: isCurrent ? board : (c.board || null),
      rawBlock: c.rawBlock || null,
      mini: c.mini || null,
      hostPage,
    });
    const color = isCurrent
      ? (board && "background" in board ? (board.background?.tone || null) : (c.color || null))
      : (c.color || null);
    segments.push({
      kind: "board",
      uid: String(c.uid || ""),
      title: named.title,
      rawTitle: named.rawTitle,
      host: false,
      current: isCurrent,
      placeholder: Boolean(isCurrent && named.placeholder),
      color: crumbColorVar(color) ? color : null,
      boardIndex: i,
      ...(c.via === "shortcut" ? { via: "shortcut" } : {}),
    });
  }

  if (segments.length <= cap) {
    return {
      segments,
      visible: segments,
      overflow: [],
      current: segments[segments.length - 1] || null,
      hostPage: hostPage || null,
    };
  }

  // Always keep segment 0 (host page when present, else root board) and the last (cap - 1) segments (always includes current).
  const tailCount = Math.max(1, cap - 1);
  const cutEnd = segments.length - tailCount;
  const visible = [segments[0], ...segments.slice(cutEnd)];
  const overflow = segments.slice(1, cutEnd);
  return {
    segments,
    visible,
    overflow,
    current: segments[segments.length - 1] || null,
    hostPage: hostPage || null,
  };
}
