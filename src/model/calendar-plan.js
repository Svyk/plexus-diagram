// R6 M1-e. "Calendar…": a date range laid out as daily-page cards, either a plain grid or a month calendar with seven
// weekday columns (Monday first, like "This week") and a gap between months. Pure: dates in, positions out.

import { journalUid, JOURNAL_MAX_DAYS } from "./follow.js";

export const CAL_MAX_DAYS = 92;
export const CAL_GAP = 24;
export const CAL_MONTH_GAP = 96;
export const CAL_DEFAULT_COLUMNS = 7;
export const CAL_PRESETS = Object.freeze([
  { id: "this-week", label: "This week" },
  { id: "last-7", label: "Last 7 days" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
]);

const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const weekdayMon = (d) => (d.getDay() + 6) % 7;
// R7 L2: weeks start on Monday (1) or Sunday (0); Monday unless the caller says Sunday.
const weekdayFrom = (d, weekStart = 1) => (Number(weekStart) === 0 ? d.getDay() : weekdayMon(d));

export function presetRange(id, today = new Date(), weekStart = 1) {
  const t = day(today);
  if (id === "this-week") {
    const start = addDays(t, -weekdayFrom(t, weekStart));
    return { start, end: addDays(start, 6) };
  }
  if (id === "last-7") return { start: addDays(t, -6), end: t };
  if (id === "this-month") return { start: new Date(t.getFullYear(), t.getMonth(), 1), end: new Date(t.getFullYear(), t.getMonth() + 1, 0) };
  if (id === "last-month") return { start: new Date(t.getFullYear(), t.getMonth() - 1, 1), end: new Date(t.getFullYear(), t.getMonth(), 0) };
  return null;
}

// "YYYY-MM-DD" (an <input type=date> value) to a local Date, or null. A year under 1000 is a year still being typed
// (and Date would move 0-99 into the 1900s): not a date.
export function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
  if (!m || Number(m[1]) < 1000) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

export function dayValue(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Every day from start to end, either order. `capped` is true when the range ran past the cap.
export function rangeDays(start, end, cap = CAL_MAX_DAYS) {
  if (!(start instanceof Date) || !(end instanceof Date)) return { days: [], capped: false, total: 0 };
  let a = day(start);
  let b = day(end);
  if (a > b) [a, b] = [b, a];
  // R3-4: the total is arithmetic on calendar days (UTC, so a daylight-saving change does not shift it); only the
  // capped days are built.
  const utc = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const total = Math.round((utc(b) - utc(a)) / 86400000) + 1;
  const days = [];
  for (let i = 0; i < Math.min(total, cap); i += 1) days.push(i ? addDays(a, i) : a);
  return { days, capped: total > cap, total };
}

// Positions for each day, top-left at `at`. Grid: `columns` per row, in date order. Calendar: each month is its own
// block of weeks, a day sits in its weekday column, and months stack with CAL_MONTH_GAP between them.
export function daysLayout(days, { layout = "grid", columns = CAL_DEFAULT_COLUMNS, at = { x: 0, y: 0 }, size = { w: 320, h: 220 }, gap = CAL_GAP, monthGap = CAL_MONTH_GAP, weekStart = 1 } = {}) {
  const stepX = size.w + gap;
  const stepY = size.h + gap;
  const x0 = Number(at?.x) || 0;
  const y0 = Number(at?.y) || 0;
  if (layout !== "calendar") {
    const cols = Math.max(1, Math.min(31, Math.floor(Number(columns)) || CAL_DEFAULT_COLUMNS));
    return days.map((date, i) => ({ date, x: x0 + (i % cols) * stepX, y: y0 + Math.floor(i / cols) * stepY }));
  }
  const out = [];
  let y = y0;
  let month = null;
  let row = 0;
  let lead = 0;
  for (const date of days) {
    const key = date.getFullYear() * 12 + date.getMonth();
    if (month === null) {
      month = key;
      lead = weekdayFrom(new Date(date.getFullYear(), date.getMonth(), 1), weekStart);
    } else if (key !== month) {
      y += (row + 1) * stepY - gap + monthGap;
      month = key;
      lead = weekdayFrom(new Date(date.getFullYear(), date.getMonth(), 1), weekStart);
    }
    row = Math.floor((lead + date.getDate() - 1) / 7);
    out.push({ date, x: x0 + weekdayFrom(date, weekStart) * stepX, y: y + row * stepY });
  }
  return out;
}

// The journals source a range can keep following: this week, or the last N days ending today (N up to the follow cap).
export function followUidFor({ preset = "", start, end, today = new Date() } = {}) {
  if (preset === "this-week") return journalUid({ week: true });
  if (!(start instanceof Date) || !(end instanceof Date)) return "";
  const t = day(today);
  const b = day(end);
  if (b.getTime() !== t.getTime()) return "";
  const n = Math.round((b - day(start)) / 86400000) + 1;
  return n >= 1 && n <= JOURNAL_MAX_DAYS ? journalUid({ days: n }) : "";
}
