// R7 L2. The calendar face of the library, pure: a month as weeks of days, the marks a day shows, a run of days
// (click, Shift-click, sweep, presets, the 92-day cap), what a day opens as (its page, its blocks, pages created and
// pages edited that day), the layout choices the panel and the Calendar dialog share, and the run of days being
// dragged onto a board. No Roam, no DOM. Dates are local calendar days.

import { CAL_DEFAULT_COLUMNS, CAL_MAX_DAYS, presetRange, rangeDays } from "./calendar-plan.js";
import { blockKind, libraryCard } from "./library.js";
import { dailyPageTitle } from "./schema.js";

export const CAL_CHOICES_KEY = "plexus-diagram:calendar";
export const DAYS_MIME = "application/x-plexus-days";
// Six rows always: the grid keeps one height from month to month, so the day list under it never jumps.
export const LCAL_ROWS = 6;
// Kept per day by the month read; the count says how many there were.
export const LCAL_DAY_CAP = 24;
export const LCAL_PRESETS = Object.freeze([
  { id: "this-week", label: "This week" },
  { id: "last-7", label: "Last 7 days" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
]);

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const asDate = (v) => (v instanceof Date ? day(v) : v == null ? null : day(new Date(v)));

export function dayKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function keyDay(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export const sameDay = (a, b) => Boolean(a && b) && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// 0 = Sunday, anything else = Monday (the Calendar tool's start before this round).
export const normalizeWeekStart = (v) => (Number(v) === 0 ? 0 : 1);

export const weekdayIndex = (d, weekStart = 1) => (d.getDay() - normalizeWeekStart(weekStart) + 7) % 7;

export function weekdayLabels(weekStart = 1) {
  const s = normalizeWeekStart(weekStart);
  return Array.from({ length: 7 }, (_, i) => DAY_NAMES[(i + s) % 7]);
}

const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayName = (date) => DAY_FULL[date.getDay()];

export const monthTitle = (year, month) => `${MONTH_NAMES[((month % 12) + 12) % 12]} ${year}`;
export const monthName = (month) => MONTH_NAMES[((month % 12) + 12) % 12];

export function monthStep(year, month, delta) {
  const d = new Date(year, month + Number(delta || 0), 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

export const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

// LCAL_ROWS weeks of seven days from the week that holds the 1st. Days of the next or last month are `inMonth: false`.
export function monthMatrix(year, month, weekStart = 1, rows = LCAL_ROWS) {
  const first = new Date(year, month, 1);
  const start = addDays(first, -weekdayIndex(first, weekStart));
  const weeks = [];
  for (let w = 0; w < rows; w += 1) {
    const week = [];
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(start, w * 7 + i);
      week.push({ date, key: dayKey(date), day: date.getDate(), inMonth: date.getMonth() === month && date.getFullYear() === year });
    }
    weeks.push(week);
  }
  return { year, month, weekStart: normalizeWeekStart(weekStart), weeks };
}

// Which row of the month's matrix holds `date` (-1 when it is not shown).
export function weekRowOf(matrix, date) {
  const key = dayKey(date);
  return matrix.weeks.findIndex((week) => week.some((cell) => cell.key === key));
}

// How much a daily page holds, by top-level blocks: 0 nothing, 1 for 1 to 5, 2 for 6 to 20, 3 for more.
export function markLevel(count) {
  const n = Number(count) || 0;
  if (n <= 0) return 0;
  if (n <= 5) return 1;
  if (n <= 20) return 2;
  return 3;
}

// What a day cell shows. `info` is the month read's entry for that day (or nothing yet).
export function dayMarks(info, { onBoard = false, today = false, inMonth = true } = {}) {
  const dots = info?.exists ? markLevel(info.count) : 0;
  const created = Math.max(0, Number(info?.createdCount) || 0);
  return {
    dots,
    created,
    ring: Boolean(onBoard),
    today: Boolean(today),
    faint: !inMonth,
    empty: !dots && !created,
  };
}

// The words of the hover preview: the date, counts in words, then up to two first lines.
export function dayPreview(date, info) {
  const n = Number(info?.count) || 0;
  const created = Number(info?.createdCount) || 0;
  const edited = Number(info?.editedCount) || 0;
  const parts = [];
  if (info?.exists && n) parts.push(`${n} ${n === 1 ? "block" : "blocks"}`);
  if (created) parts.push(`${created} ${created === 1 ? "page" : "pages"} created`);
  if (edited) parts.push(`${edited} edited`);
  const lines = (info?.lines || []).filter((s) => typeof s === "string" && s.trim()).slice(0, 2);
  return {
    title: dailyPageTitle(date),
    counts: parts.length ? parts.join(" · ") : info ? "Nothing on this day" : "",
    lines,
  };
}

// ---- A run of days -------------------------------------------------------------------------------------------------

export const emptyRange = () => ({ anchor: null, end: null });

export function rangeClick(state, date, { shift = false } = {}) {
  const d = asDate(date);
  if (!d) return state || emptyRange();
  if (shift && state?.anchor) return { anchor: state.anchor, end: d };
  return { anchor: d, end: d };
}

export function rangeSweep(from, to) {
  const a = asDate(from);
  const b = asDate(to);
  return a && b ? { anchor: a, end: b } : emptyRange();
}

export function rangeFromPreset(id, today = new Date(), weekStart = 1) {
  const r = presetRange(id, today, weekStart);
  return r ? { anchor: r.start, end: r.end } : emptyRange();
}

// The run in date order with its days (capped) and whether it was longer than the cap.
export function rangeSpan(state, cap = CAL_MAX_DAYS) {
  if (!state?.anchor || !state?.end) return { start: null, end: null, days: [], total: 0, capped: false, single: false, multi: false };
  const a = state.anchor <= state.end ? state.anchor : state.end;
  const b = state.anchor <= state.end ? state.end : state.anchor;
  const r = rangeDays(a, b, cap);
  return { start: a, end: b, days: r.days, total: r.total, capped: r.capped, single: r.total === 1, multi: r.total > 1 };
}

// The run's first and last day, for one paint: no list of its days.
export function bandEnds(state) {
  const a = state?.anchor ? asDate(state.anchor) : null;
  const b = state?.end ? asDate(state.end) : null;
  if (!a || !b) return { start: null, end: null, multi: false };
  const start = a <= b ? a : b;
  const end = a <= b ? b : a;
  return { start, end, multi: !sameDay(start, end) };
}

// Where a day sits in the run, for drawing one continuous band: "" outside, else "start", "mid" or "end". Takes the
// run, or its ends from `bandEnds` worked out once per paint.
export function bandPart(state, date) {
  const span = state && "multi" in state ? state : bandEnds(state);
  if (!span.multi) return "";
  const d = asDate(date);
  if (!d || d < span.start || d > span.end) return "";
  if (sameDay(d, span.start)) return "start";
  if (sameDay(d, span.end)) return "end";
  return "mid";
}

export function rangeLabel(span, cap = CAL_MAX_DAYS) {
  if (!span?.total) return "";
  if (span.capped) return `${span.total} days, first ${cap} placed`;
  return `${span.total} ${span.total === 1 ? "day" : "days"}`;
}

// ---- What a day opens as ------------------------------------------------------------------------------------------

const pageCard = (title, label) => ({ string: `[[${title}]]`, text: title, kind: "page", label });

// The day's page, its top-level blocks, pages created that day, then pages last edited that day. Sections with
// nothing are left out. A page listed as created is not listed again as edited, and the daily page is in neither.
export function dayPack(date, info) {
  const d = asDate(date);
  const title = dailyPageTitle(d);
  const sections = [];
  const rows = Array.isArray(info?.rows) ? info.rows : [];
  if (info?.exists && (Number(info.count) > 0 || rows.length)) {
    sections.push({ id: "page", label: "Daily page", items: [{ ...pageCard(title, "daily page"), kind: "daily", lines: (info.lines || []).slice(0, 2) }] });
  }
  if (rows.length) {
    const n = Math.max(rows.length, Number(info?.count) || 0);
    sections.push({
      id: "blocks",
      label: `On this day · ${n}`,
      // R10 Y2: a PDF block is a PDF cell, as in the main list (url, cover).
      items: rows.map((r) => (r.pdf ? { ...libraryCard({ kind: "block", blockKind: "pdf", uid: r.uid, string: r.pdf, pageTitle: title }), label: "block" }
        : { uid: r.uid, string: r.string || `((${r.uid}))`, text: r.text ?? "", kind: "block", label: "block" })),
      // Rows past the read's cap: the list ends with a line that opens the daily page.
      more: n - rows.length,
    });
  }
  const top = new Set(rows.map((r) => r.uid));
  const nested = (Array.isArray(info?.pdfs) ? info.pdfs : [])
    .filter((p) => p?.uid && !top.has(p.uid) && typeof p.string === "string" && blockKind(p.string) === "pdf")
    .map((p) => ({ ...libraryCard({ kind: "block", blockKind: "pdf", uid: p.uid, string: p.string, pageTitle: title }), label: "on the page" }));
  if (nested.length) sections.push({ id: "pdfs", label: `PDFs on the page · ${nested.length}`, items: nested });
  const seen = new Set([title]);
  const created = [];
  for (const p of info?.created || []) {
    if (!p?.title || seen.has(p.title)) continue;
    seen.add(p.title);
    created.push(pageCard(p.title, "created"));
  }
  if (created.length) {
    const n = Math.max(created.length, Number(info?.createdCount) || 0);
    sections.push({ id: "created", label: `Created that day · ${n}`, items: created });
  }
  const edited = [];
  for (const p of info?.edited || []) {
    if (!p?.title || seen.has(p.title)) continue;
    seen.add(p.title);
    edited.push(pageCard(p.title, "edited"));
  }
  if (edited.length) {
    const n = Math.max(edited.length, Number(info?.editedCount) || 0);
    sections.push({ id: "edited", label: `Last edited that day · ${n}`, items: edited });
  }
  return { date: d, title, uid: info?.uid ? String(info.uid) : "", sections, empty: !sections.length };
}

// ---- Year view ----------------------------------------------------------------------------------------------------

// Twelve bars, each the month's top-level blocks on daily pages over the busiest month's (0 to 1).
export function yearBars(months) {
  const list = Array.from({ length: 12 }, (_, i) => Math.max(0, Number(months?.[i]?.blocks) || 0));
  const max = Math.max(0, ...list);
  return list.map((n, i) => ({ month: i, blocks: n, days: Math.max(0, Number(months?.[i]?.days) || 0), level: max ? n / max : 0 }));
}

// ---- Remembered choices (per device, shared with the Calendar dialog) ----------------------------------------------

export const DEFAULT_CAL_CHOICES = Object.freeze({ layout: "calendar", columns: CAL_DEFAULT_COLUMNS, onlyNotes: false, weekStart: 1 });

export function normalizeCalChoices(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const cols = Math.floor(Number(o.columns));
  return {
    layout: o.layout === "grid" ? "grid" : "calendar",
    columns: cols >= 1 && cols <= 31 ? cols : CAL_DEFAULT_COLUMNS,
    onlyNotes: o.onlyNotes === true,
    weekStart: normalizeWeekStart(o.weekStart ?? 1),
  };
}

export function readCalChoices(storage = null) {
  try { return normalizeCalChoices(JSON.parse(storage?.getItem?.(CAL_CHOICES_KEY) || "null")); } catch { return { ...DEFAULT_CAL_CHOICES }; }
}

export function writeCalChoices(storage = null, patch = {}) {
  const next = normalizeCalChoices({ ...readCalChoices(storage), ...(patch || {}) });
  try { storage?.setItem?.(CAL_CHOICES_KEY, JSON.stringify(next)); } catch { /* private mode: kept for this view only */ }
  return next;
}

// ---- The run of days being dragged onto a board ---------------------------------------------------------------------

// An HTML5 drag's data is fixed at dragstart, but a sweep can still grow the run inside the grid after it, so the
// board reads the run from here at the drop. Cleared on dragend.
let dragging = null;

export function beginDaysDrag({ days = [], layout, columns, onlyNotes, weekStart } = {}) {
  const list = (days || []).map(asDate).filter(Boolean);
  dragging = { days: list, ...normalizeCalChoices({ layout, columns, onlyNotes, weekStart }) };
  return dragging;
}

export function updateDaysDrag(days) {
  if (!dragging) return null;
  dragging.days = (days || []).map(asDate).filter(Boolean);
  return dragging;
}

export const daysDrag = () => dragging;

export function endDaysDrag() { dragging = null; }

// The run a drop carries, or null when the drop is not a run of days from the calendar (one day is a plain card).
export function daysFromTransfer(dataTransfer) {
  if (!dragging || dragging.days.length < 2) return null;
  const types = dataTransfer?.types;
  if (types && typeof types[Symbol.iterator] === "function" && !Array.from(types).includes(DAYS_MIME)) return null;
  return dragging;
}
