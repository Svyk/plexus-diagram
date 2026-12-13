// HEP-9: Flashcard study deck, SM-2 spaced repetition, Roam Memo compatibility, and minimal write planner.
// Pure: zero DOM, zero graph writes.

import { descendantsOf, readingOrder } from "./board.js";
import { startOfDay, stepDay } from "./journal.js";
import { isQueryString } from "./query.js";
import { pageTitleToDate } from "./resurface.js";
import { dailyPageTitle, firstLine } from "./schema.js";

export const STUDY_RATINGS = Object.freeze(["again", "hard", "good", "easy"]);
export const DEFAULT_EASE = 2.5;
export const MIN_EASE = 1.3;

const STUDY_KINDS = new Set(["note", "block", "page"]);
const MEMO_TAG_RE = /#\[\[\s*memo\s*\]\]|(?<=^|\s)#memo\b|\{\{\s*\[\[memo\]\]\s*\}\}/i;
const ATTR_LINE_RE = /^\s*(?:\[\[)?([^:\[\]\r\n]+?)(?:\]\])?::\s*([\s\S]*)$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WIKI_WRAP_RE = /^\[\[([\s\S]+)\]\]$/;

const MEMO_ATTR_NAMES = new Set(["next-review", "interval", "factor", "memo", "srs-interval", "srs-factor", "srs-next-review"]);
const PLEXUS_ATTR_NAMES = new Set(["next review", "interval", "ease", "reps"]);

function round2(n) {
  return Math.round(n * 100) / 100;
}

function nodeUid(node) {
  if (!node || typeof node !== "object") return "";
  const u = node[":block/uid"] ?? node.uid ?? "";
  return typeof u === "string" ? u : "";
}

function nodeString(node) {
  if (!node || typeof node !== "object") return "";
  const s = node[":block/string"] ?? node.string ?? "";
  return typeof s === "string" ? s : "";
}

function nodeChildren(node) {
  if (!node || typeof node !== "object") return [];
  const kids = node[":block/children"] ?? node.children;
  if (!Array.isArray(kids)) return [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c?.[":block/order"] ?? a.c?.order ?? a.i) - (b.c?.[":block/order"] ?? b.c?.order ?? b.i) || a.i - b.i)
    .map(({ c }) => c);
}

function parseAttrLine(raw) {
  const m = ATTR_LINE_RE.exec(String(raw ?? ""));
  if (!m) return null;
  const rawName = m[1].trim();
  const key = rawName.toLowerCase().replace(/\s+/g, " ");
  const value = m[2].trim();
  const bracketed = /^\s*\[\[/.test(String(raw ?? ""));
  return { rawName, key, value, bracketed };
}

export function parseReviewDate(raw) {
  let text = String(raw ?? "").trim();
  if (!text) return null;
  const wrapped = WIKI_WRAP_RE.exec(text);
  if (wrapped) text = wrapped[1].trim();
  const roamTime = pageTitleToDate(text);
  if (roamTime != null) return roamTime;
  const iso = ISO_DATE_RE.exec(text);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]) - 1;
    const d = Number(iso[3]);
    const dt = new Date(y, m, d);
    if (dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d) return dt.getTime();
  }
  return null;
}

function isSrsMetaChild(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return false;
  if (/^(?:#\[\[\s*memo\s*\]\]|#memo|\{\{\s*\[\[memo\]\]\s*\}\})$/i.test(trimmed)) return true;
  const attr = parseAttrLine(trimmed);
  if (!attr) return false;
  return MEMO_ATTR_NAMES.has(attr.key) || PLEXUS_ATTR_NAMES.has(attr.key);
}

function cleanFrontText(raw) {
  const firstRaw = String(raw ?? "").split(/\r?\n/, 1)[0];
  const stripped = firstRaw.replace(MEMO_TAG_RE, " ").replace(/\s+/g, " ").trim();
  return firstLine(stripped).trim();
}

function extractAnswerNodes(nodes, depth = 0) {
  if (!Array.isArray(nodes) || !nodes.length || depth > 6) return [];
  const out = [];
  for (const node of nodes) {
    const str = nodeString(node);
    if (depth === 0 && isSrsMetaChild(str)) continue;
    const trimmed = str.trim();
    const children = extractAnswerNodes(nodeChildren(node), depth + 1);
    if (!trimmed && !children.length) continue;
    out.push({ uid: nodeUid(node), text: trimmed, children });
  }
  return out;
}

export function readCardSchedule(rawText, children, now = Date.now()) {
  const list = Array.isArray(children) ? children : [];
  let memoMode = MEMO_TAG_RE.test(String(rawText ?? ""));
  let nextDate = null;
  let intervalDays = 0;
  let ease = DEFAULT_EASE;
  let factorScale = 1;
  let reps = null;
  let hasSchedule = false;

  for (const child of list) {
    const str = nodeString(child);
    if (MEMO_TAG_RE.test(str)) memoMode = true;
    const attr = parseAttrLine(str);
    if (!attr) continue;
    if (attr.key === "next-review" || attr.key === "srs-next-review" || attr.key === "factor" || attr.key === "srs-factor" || attr.key === "srs-interval") {
      memoMode = true;
    }
    if (attr.key === "interval" && attr.rawName === "interval") {
      // Lowercase `interval::` is Roam Memo's convention; also confirm if factor/next-review/memo present.
      if (list.some((c) => {
        const a = parseAttrLine(nodeString(c));
        return a && (a.key === "factor" || a.key === "next-review" || MEMO_TAG_RE.test(nodeString(c)));
      })) {
        memoMode = true;
      }
    }
    if (attr.key === "next review" || attr.key === "next-review" || attr.key === "srs-next-review") {
      const parsed = parseReviewDate(attr.value);
      if (parsed != null) {
        nextDate = parsed;
        hasSchedule = true;
      }
    } else if (attr.key === "interval" || attr.key === "srs-interval") {
      const num = parseFloat(attr.value);
      if (Number.isFinite(num) && num >= 0) {
        intervalDays = num;
        hasSchedule = true;
      }
    } else if (attr.key === "ease" || attr.key === "factor" || attr.key === "srs-factor") {
      const num = parseFloat(attr.value);
      if (Number.isFinite(num) && num > 0) {
        if (num > 10) {
          factorScale = 100;
          ease = round2(num / 100);
        } else {
          ease = round2(num);
        }
        hasSchedule = true;
      }
    } else if (attr.key === "reps" || attr.key === "repetitions") {
      const num = parseInt(attr.value, 10);
      if (Number.isFinite(num) && num >= 0) reps = num;
    }
  }

  if (reps === null) {
    if (!hasSchedule && intervalDays === 0) reps = 0;
    else if (intervalDays >= 6) reps = 2;
    else if (intervalDays >= 1) reps = 1;
    else reps = 0;
  }

  const today = startOfDay(now);
  const due = nextDate == null ? true : startOfDay(nextDate) <= today;
  return {
    memoMode,
    hasSchedule,
    isNew: !hasSchedule,
    nextDate,
    nextDateTitle: nextDate != null ? dailyPageTitle(nextDate) : null,
    intervalDays,
    ease: Math.max(MIN_EASE, ease),
    factorScale,
    reps,
    due,
  };
}

// Pure SM-2 spaced repetition algorithm for ratings: "again" | "hard" | "good" | "easy".
export function scheduleReview(cardState, rating, now = Date.now()) {
  const r = String(rating ?? "good").trim().toLowerCase();
  const prevInterval = Math.max(0, Number(cardState?.intervalDays ?? cardState?.interval ?? 0) || 0);
  const rawEase = Number(cardState?.ease ?? cardState?.factor);
  const normalizedEase = Number.isFinite(rawEase) && rawEase > 0 ? (rawEase > 10 ? rawEase / 100 : rawEase) : DEFAULT_EASE;
  const prevEase = Math.max(MIN_EASE, round2(normalizedEase));
  const prevReps = Number.isFinite(Number(cardState?.reps))
    ? Math.max(0, Math.floor(Number(cardState.reps)))
    : (prevInterval >= 6 ? 2 : prevInterval >= 1 ? 1 : 0);
  const memoMode = Boolean(cardState?.memoMode);
  const factorScale = Number(cardState?.factorScale) === 100 ? 100 : 1;

  let intervalDays = 1;
  let ease = prevEase;
  let reps = prevReps;

  if (r === "again") {
    reps = 0;
    intervalDays = 1;
    ease = Math.max(MIN_EASE, round2(prevEase - 0.2));
  } else if (r === "hard") {
    reps = prevReps + 1;
    if (prevReps === 0) intervalDays = 1;
    else if (prevReps === 1) intervalDays = Math.max(2, Math.round(prevInterval * 1.2));
    else intervalDays = Math.max(prevInterval + 1, Math.round(prevInterval * 1.2));
    ease = Math.max(MIN_EASE, round2(prevEase - 0.15));
  } else if (r === "easy") {
    reps = prevReps + 1;
    if (prevReps === 0) intervalDays = 4;
    else if (prevReps === 1) intervalDays = Math.max(8, Math.round(6 * 1.3));
    else intervalDays = Math.max(prevInterval + 2, Math.round(prevInterval * prevEase * 1.3));
    ease = Math.max(MIN_EASE, round2(prevEase + 0.15));
  } else {
    // "good"
    reps = prevReps + 1;
    if (prevReps === 0) intervalDays = 1;
    else if (prevReps === 1) intervalDays = 6;
    else intervalDays = Math.max(prevInterval + 1, Math.round(prevInterval * prevEase));
    ease = prevEase;
  }

  const nextDate = stepDay(now, intervalDays);
  const nextDateTitle = dailyPageTitle(nextDate);
  return {
    nextDate,
    nextDateTitle,
    intervalDays,
    ease,
    reps,
    memoMode,
    ...(factorScale === 100 ? { factorScale: 100 } : {}),
  };
}

export function formatIntervalShort(days) {
  const n = Math.max(1, Math.round(Number(days) || 1));
  if (n < 30) return `${n}d`;
  if (n < 365) return `${Math.round((n / 30) * 10) / 10}mo`;
  return `${Math.round((n / 365) * 10) / 10}y`;
}

// Plans minimal create/update block ops to persist nextSchedule on the card's child attributes in one undo step.
export function planReviewWrites(existingChildren, nextSchedule, { memoMode, parentUid = null } = {}) {
  if (!nextSchedule || typeof nextSchedule !== "object") return [];
  const list = Array.isArray(existingChildren) ? existingChildren : [];
  const isMemo = memoMode !== undefined ? Boolean(memoMode) : Boolean(nextSchedule.memoMode);

  const findAttr = (keys) => {
    for (const child of list) {
      const str = nodeString(child);
      const parsed = parseAttrLine(str);
      if (parsed && keys.includes(parsed.key)) {
        return { uid: nodeUid(child), string: str, parsed };
      }
    }
    return null;
  };

  const existingDate = findAttr(isMemo ? ["next-review", "srs-next-review", "next review"] : ["next review", "next-review"]);
  const existingInterval = findAttr(isMemo ? ["interval", "srs-interval"] : ["interval"]);
  const existingEase = findAttr(isMemo ? ["factor", "srs-factor", "ease"] : ["ease", "factor"]);

  const existingFactorNum = existingEase ? parseFloat(existingEase.parsed.value) : NaN;
  const usePercentFactor = isMemo && (nextSchedule.factorScale === 100 || (Number.isFinite(existingFactorNum) && existingFactorNum > 10));
  const easeValue = usePercentFactor ? String(Math.round(nextSchedule.ease * 100)) : String(nextSchedule.ease);

  const formatLine = (existing, defaultName, value) => {
    const name = existing?.parsed?.rawName || defaultName;
    const prefix = existing?.parsed?.bracketed ? `[[${name}]]::` : `${name}::`;
    return `${prefix} ${value}`;
  };

  const targets = [
    {
      existing: existingDate,
      line: formatLine(existingDate, isMemo ? "next-review" : "Next review", `[[${nextSchedule.nextDateTitle}]]`),
    },
    {
      existing: existingInterval,
      line: formatLine(existingInterval, isMemo ? "interval" : "Interval", String(nextSchedule.intervalDays)),
    },
    {
      existing: existingEase,
      line: formatLine(existingEase, isMemo ? "factor" : "Ease", easeValue),
    },
  ];

  const ops = [];
  for (const { existing, line } of targets) {
    if (existing?.uid) {
      if (existing.string.trim() !== line.trim()) {
        ops.push({ op: "update", uid: existing.uid, string: line });
      }
    } else {
      ops.push({
        op: "create",
        ...(parentUid ? { parentUid } : {}),
        order: "last",
        string: line,
      });
    }
  }
  return ops;
}

function readBlock(resolve, uid) {
  if (!uid || !resolve) return "";
  if (typeof resolve === "function") {
    try {
      const got = resolve(uid);
      if (typeof got === "string") return got;
      if (got && typeof got === "object" && typeof got.string === "string") return got.string;
    } catch { /* unreadable */ }
    return "";
  }
  if (typeof resolve === "object") {
    try {
      const fn = resolve.blockString || resolve.string;
      if (typeof fn === "function") return String(fn.call(resolve, uid) ?? "");
    } catch { /* unreadable */ }
  }
  return "";
}

function readChildren(childrenOf, uid, extra) {
  if (!uid || typeof childrenOf !== "function") return [];
  try {
    const got = childrenOf(uid, extra);
    return Array.isArray(got) ? got : [];
  } catch {
    return [];
  }
}

function orderedStudyItems(board) {
  const reading = [];
  const readingSeen = new Set();
  for (const group of readingOrder(board)) {
    for (const uid of group.uids) {
      if (readingSeen.has(uid)) continue;
      const item = board.items.get(uid);
      if (item?.type === "card" && STUDY_KINDS.has(item.kind || "note")) {
        readingSeen.add(uid);
        reading.push(item);
      }
    }
  }
  for (const item of board.items.values()) {
    if (item?.type === "card" && STUDY_KINDS.has(item.kind || "note") && !readingSeen.has(item.uid)) {
      readingSeen.add(item.uid);
      reading.push(item);
    }
  }

  const trail = Array.isArray(board.trails) && board.trails.length ? board.trails[0] : null;
  if (!trail || !Array.isArray(trail.stops) || !trail.stops.length) {
    return { items: reading, orderedBy: "reading", trailName: null };
  }

  const ordered = [];
  const seen = new Set();
  const addCard = (uid) => {
    if (!uid || seen.has(uid)) return;
    const item = board.items.get(uid);
    if (!item) return;
    if (item.type === "card" && STUDY_KINDS.has(item.kind || "note")) {
      seen.add(uid);
      ordered.push(item);
    } else if (item.type === "section") {
      const inSec = new Set(descendantsOf(board, item.uid));
      for (const card of reading) {
        if (inSec.has(card.uid) && !seen.has(card.uid)) {
          seen.add(card.uid);
          ordered.push(card);
        }
      }
    }
  };

  for (const stop of trail.stops) addCard(stop?.ref || stop?.uid);
  if (!ordered.length) return { items: reading, orderedBy: "reading", trailName: null };

  for (const card of reading) {
    if (!seen.has(card.uid)) {
      seen.add(card.uid);
      ordered.push(card);
    }
  }
  return { items: ordered, orderedBy: "trail", trailName: trail.name || "Trail" };
}

export function buildStudyDeck(board, {
  resolve = null,
  childrenOf = null,
  now = Date.now(),
  dueOnly = false,
} = {}) {
  if (!board?.items) {
    return { cards: [], allCards: [], total: 0, dueCount: 0, skipped: 0, skippedUids: [], orderedBy: "reading", trailName: null };
  }

  const { items, orderedBy, trailName } = orderedStudyItems(board);
  const allCards = [];
  const skippedUids = [];

  for (const item of items) {
    const kind = item.kind || "note";
    let rawText = item.string || "";
    if (kind === "block" && item.target?.uid) {
      const resolved = readBlock(resolve, item.target.uid);
      if (resolved) rawText = resolved;
    }
    if (isQueryString(rawText)) {
      skippedUids.push(item.uid);
      continue;
    }

    const ownChildren = Array.isArray(item.content) && item.content.length
      ? item.content
      : readChildren(childrenOf, item.uid, { kind, item });
    let sourceChildren = ownChildren;
    let writeUid = item.uid;
    let scheduleChildren = ownChildren;

    if (kind === "block" && item.target?.uid) {
      const targetKids = readChildren(childrenOf, item.target.uid, { kind: "block", item });
      if (targetKids.length) sourceChildren = targetKids;
      const ownSched = readCardSchedule(item.string, ownChildren, now);
      const targetSched = readCardSchedule(rawText, targetKids, now);
      if (!ownSched.hasSchedule && (targetSched.hasSchedule || targetSched.memoMode)) {
        writeUid = item.target.uid;
        scheduleChildren = targetKids;
      }
    } else if (kind === "page") {
      const pageUid = item.target?.uid || null;
      const pageTitle = item.target?.title || item.title || "";
      const pageKids = readChildren(childrenOf, pageUid || pageTitle, { kind: "page", title: pageTitle, uid: pageUid, item });
      if (pageKids.length) sourceChildren = pageKids;
      const ownSched = readCardSchedule(item.string, ownChildren, now);
      const pageSched = readCardSchedule(pageTitle, pageKids, now);
      if (!ownSched.hasSchedule && pageUid && (pageSched.hasSchedule || pageSched.memoMode)) {
        writeUid = pageUid;
        scheduleChildren = pageKids;
      }
    }

    const front = kind === "page"
      ? String(item.target?.title || item.title || cleanFrontText(rawText) || "").trim()
      : (cleanFrontText(rawText) || String(item.title || "").trim());

    const nl = String(rawText).search(/\r?\n/);
    const multilineTail = kind !== "page" && nl >= 0
      ? String(rawText).slice(nl + 1).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      : [];
    const answerNodes = extractAnswerNodes(sourceChildren, 0);
    const back = [
      ...multilineTail.map((text) => ({ uid: "", text, children: [] })),
      ...answerNodes,
    ];

    if (!front || !back.length) {
      skippedUids.push(item.uid);
      continue;
    }

    const schedule = readCardSchedule(rawText, scheduleChildren, now);
    allCards.push({
      uid: item.uid,
      writeUid,
      kind,
      front,
      back,
      existingChildren: scheduleChildren,
      ...schedule,
    });
  }

  const dueCount = allCards.filter((c) => c.due).length;
  const cards = dueOnly ? allCards.filter((c) => c.due) : allCards.slice();

  return {
    cards,
    allCards,
    total: allCards.length,
    dueCount,
    skipped: skippedUids.length,
    skippedUids,
    orderedBy,
    trailName,
  };
}
