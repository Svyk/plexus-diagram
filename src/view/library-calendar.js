// R7 L2. The calendar face of the library, in the Add panel's journal tab: a month you read at a glance (marks for
// how much a daily page holds, pages made that day, the day already on this board, today), a year view to jump far,
// a day that opens as cards, a run of days placed on the board in one step, and a week strip the month folds into
// while the day's cards scroll. Days and runs drag onto the board. Looking writes nothing: showing a month, hovering
// and selecting only read, and only the month read reads Roam (never a hover).

import { CAL_MAX_DAYS } from "../model/calendar-plan.js";
import {
  DAYS_MIME,
  LCAL_PRESETS,
  bandEnds,
  bandPart,
  beginDaysDrag,
  dayKey,
  dayMarks,
  dayPack,
  dayPreview,
  daysDrag,
  emptyRange,
  endDaysDrag,
  keyDay,
  monthMatrix,
  monthName,
  monthStep,
  monthTitle,
  rangeClick,
  rangeFromPreset,
  rangeLabel,
  rangeSpan,
  rangeSweep,
  readCalChoices,
  sameDay,
  updateDaysDrag,
  weekRowOf,
  weekdayLabels,
  weekdayName,
  writeCalChoices,
  yearBars,
} from "../model/library-calendar.js";
import { CARD_MIME } from "../model/drop.js";
import { dailyPageTitle } from "../model/schema.js";
import { sharedBgBudget } from "../bg-budget.js";
import { panelDrag } from "./panel-drag.js";
import { isRoamPaletteKey } from "./panel.js";

export const LCAL_HOVER_MS = 150;
// The day list folds the month to the selected week once it has scrolled this far.
export const LCAL_FOLD_SCROLL = 24;
// A long day list paints this many items at once, then the rest in parts through the background budget.
export const LCAL_LIST_PART = 40;

const startOf = (ms) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const SECTION_COUNT_RE = /^(.* · )(\d+)$/;

// R10 UI polish: update a calendar day-list section heading count (e.g. "Created that day · 38") when "Not on this board"
// hides some of its items so it shows visible of total instead of the unfiltered total.
export function formatSectionHeading(baseLabel, visible, total, filtered = false) {
  const base = String(baseLabel || "");
  if (!filtered || visible >= total) return base;
  const m = SECTION_COUNT_RE.exec(base);
  if (!m) return base;
  const fullTotal = Math.max(Number(total) || 0, Number(m[2]) || 0);
  const shown = Math.max(0, Number(visible) || 0);
  return `${m[1]}${shown} of ${fullTotal}`;
}

export function syncDayListSections(list, { filtered = false, isHidden = null } = {}) {
  const hiddenFn = typeof isHidden === "function"
    ? isHidden
    : (node) => Boolean(node?.hidden || node?.style?.display === "none");
  const sections = [];
  let head = null;
  let total = 0;
  let visible = 0;
  let anyCell = false;
  let anyShown = false;
  const finish = () => {
    if (!head) return;
    const baseLabel = head.dataset?.baseLabel || head.getAttribute?.("data-base-label") || head.textContent || "";
    if (!head.dataset?.baseLabel && head.dataset) head.dataset.baseLabel = baseLabel;
    const label = formatSectionHeading(baseLabel, visible, total, filtered);
    if (head.textContent !== label) head.textContent = label;
    sections.push({ head, visible, total, label });
  };
  for (const node of list?.querySelectorAll?.(".pxd-lcal__sec, .pxd-panel__row--cell, .pxd-lcal__item") || []) {
    if (node.classList?.contains("pxd-lcal__sec")) {
      finish();
      head = node;
      total = 0;
      visible = 0;
      continue;
    }
    anyCell = true;
    total += 1;
    if (!hiddenFn(node)) {
      visible += 1;
      anyShown = true;
    }
  }
  finish();
  return { anyCell, anyShown, sections };
}

export function mountLibraryCalendar({
  doc = globalThis.document,
  parent,
  timers = null,
  now = () => Date.now(),
  storage = null,
  reader = null,
  loadDay = null,
  pagesOnBoard = null,
  dayCell,
  dayCellKey = null,
  beforeDay = null,
  afterDay = null,
  dayTools = null,
  startDrag = null,
  endDrag = null,
  onAddDay = null,
  onPlace = null,
  onMoreOptions = null,
  onOpenDay = null,
  onEscape = null,
  budget = () => sharedBgBudget(),
} = {}) {
  const win = doc.defaultView || globalThis;
  const offs = [];
  const listen = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };
  const el = (tag, cls, at, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    at?.append(node);
    return node;
  };
  const button = (cls, at, text, label) => {
    const b = el("button", `pxd-lcal__btn ${cls}`, at, text);
    b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    return b;
  };
  const later = (fn, ms) => {
    if (typeof timers?.later === "function") return timers.later(fn, ms, "lcal");
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  };

  let choices = readCalChoices(storage);
  const today = () => startOf(now());
  let focus = today();
  let view = { year: focus.getFullYear(), month: focus.getMonth() };
  // Opens on today, selected: the tab still lists today's blocks as it did before the calendar.
  let range = { anchor: focus, end: focus };
  let mode = "month";
  let yearShown = focus.getFullYear();
  let folded = false;
  let matrix = null;
  let disposed = false;
  let shown = false;
  let gridFocused = false;
  let onBoard = new Set();

  // ---- DOM ----------------------------------------------------------------------------------------------------------
  const root = el("div", "pxd-lcal", parent);
  const top = el("div", "pxd-lcal__top", root);
  const head = el("div", "pxd-lcal__head", top);
  const prev = button("pxd-lcal__step", head, "‹", "Previous month");
  prev.dataset.step = "-1";
  const title = button("pxd-lcal__title", head, "", "Show the year");
  const titleText = el("span", "pxd-lcal__title-text", title);
  const next = button("pxd-lcal__step", head, "›", "Next month");
  next.dataset.step = "1";
  // `Today | ⌄`: one split button. Today jumps; the chevron folds the month to the week strip and back.
  const split = el("div", "pxd-lcal__split", head);
  const todayBtn = button("pxd-lcal__today", split, "Today", "Go to today");
  const chevron = button("pxd-lcal__fold", split, "⌄", "Fold to this week");

  const presets = el("div", "pxd-lcal__presets", top);
  for (const p of LCAL_PRESETS) {
    const b = button("pxd-lcal__preset", presets, p.label);
    b.dataset.preset = p.id;
  }

  const grid = el("div", "pxd-lcal__grid", top);
  grid.tabIndex = 0;
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", "Days");
  const wk = el("div", "pxd-lcal__wk", grid);
  wk.setAttribute("role", "row");
  const weeks = el("div", "pxd-lcal__weeks", grid);
  const rowsEl = el("div", "pxd-lcal__rows", weeks);
  const cells = [];
  for (let w = 0; w < 6; w += 1) {
    const r = el("div", "pxd-lcal__row", rowsEl);
    r.setAttribute("role", "row");
    for (let i = 0; i < 7; i += 1) {
      const c = el("div", "pxd-lcal__day", r);
      c.setAttribute("role", "gridcell");
      c.setAttribute("draggable", "true");
      c.draggable = true;
      el("span", "pxd-lcal__num", c);
      const dots = el("span", "pxd-lcal__dots", c);
      for (let k = 0; k < 3; k += 1) el("span", "pxd-lcal__dot", dots);
      el("span", "pxd-lcal__made", c);
      cells.push(c);
    }
  }

  const year = el("div", "pxd-lcal__year", top);
  year.hidden = true;
  const months = [];
  for (let m = 0; m < 12; m += 1) {
    const b = button("pxd-lcal__ym", year, "");
    b.dataset.month = String(m);
    el("span", "pxd-lcal__ym-name", b, monthName(m).slice(0, 3));
    const bar = el("span", "pxd-lcal__ym-bar", b);
    el("span", "pxd-lcal__ym-fill", bar);
    months.push(b);
  }

  const foot = el("div", "pxd-lcal__foot", root);
  foot.hidden = true;
  const count = el("span", "pxd-lcal__count", foot);
  const seg = el("div", "pxd-lcal__seg", foot);
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", "Layout");
  const segCal = button("pxd-lcal__seg-btn", seg, "Calendar");
  segCal.dataset.layout = "calendar";
  segCal.title = "Weekday columns, a block per month";
  const segGrid = button("pxd-lcal__seg-btn", seg, "Grid");
  segGrid.dataset.layout = "grid";
  segGrid.title = "Rows of days in date order";
  // Not .pxd-input: that is the 220 px board-name field.
  const colsWrap = el("label", "pxd-lcal__cols-wrap", foot);
  const cols = el("input", "pxd-lcal__cols", colsWrap);
  cols.type = "number";
  cols.min = "1";
  cols.max = "31";
  cols.setAttribute("aria-label", "Columns");
  el("span", "", colsWrap, "columns");
  const notesWrap = el("label", "pxd-lcal__notes", foot);
  const notes = el("input", "pxd-lcal__notes-box", notesWrap);
  notes.type = "checkbox";
  el("span", "", notesWrap, "Only days with notes");
  const place = button("pxd-lcal__place", foot, "Place on board");
  const more = button("pxd-lcal__more", foot, "More options…");
  const clear = button("pxd-lcal__clear", foot, "×", "Clear the days");

  const list = el("div", "pxd-panel__list pxd-lcal__list", root);
  const tip = el("div", "pxd-lcal__tip", root);
  tip.hidden = true;
  tip.setAttribute("role", "tooltip");

  // ---- Paint --------------------------------------------------------------------------------------------------------
  const peek = (y, m) => {
    try { return reader?.peekMonth?.(y, m) || null; } catch { return null; }
  };
  const infoFor = (date) => {
    const data = peek(date.getFullYear(), date.getMonth());
    return data ? data.days?.[date.getDate()] || null : null;
  };
  const refreshOnBoard = () => {
    let set = null;
    try { set = pagesOnBoard?.(); } catch { set = null; }
    onBoard = set instanceof Set ? set : new Set(set || []);
  };

  const paintHead = () => {
    if (mode === "year") {
      titleText.textContent = String(yearShown);
      prev.setAttribute("aria-label", "Previous year");
      next.setAttribute("aria-label", "Next year");
      title.setAttribute("aria-label", "Back to the month");
    } else if (folded) {
      // The grid of the month shown now: the head paints before the cells rebuild `matrix`.
      const m = monthMatrix(view.year, view.month, choices.weekStart);
      const week = m.weeks?.[Math.max(0, weekRowOf(m, focus))] || [];
      const a = week[0]?.date;
      const b = week[6]?.date;
      titleText.textContent = a && b
        ? `${monthName(a.getMonth()).slice(0, 3)} ${a.getDate()} – ${a.getMonth() === b.getMonth() ? "" : `${monthName(b.getMonth()).slice(0, 3)} `}${b.getDate()}, ${b.getFullYear()}`
        : monthTitle(view.year, view.month);
      prev.setAttribute("aria-label", "Previous week");
      next.setAttribute("aria-label", "Next week");
      title.setAttribute("aria-label", "Show the whole month");
    } else {
      titleText.textContent = monthTitle(view.year, view.month);
      prev.setAttribute("aria-label", "Previous month");
      next.setAttribute("aria-label", "Next month");
      title.setAttribute("aria-label", "Show the year");
    }
    const foldLabel = mode === "year" ? "Back to the month" : folded ? "Show the whole month" : "Fold to this week";
    chevron.setAttribute("aria-label", foldLabel);
    chevron.title = foldLabel;
    chevron.setAttribute("aria-expanded", mode === "month" && !folded ? "true" : "false");
    root.classList.toggle("pxd-lcal--folded", folded && mode === "month");
    root.classList.toggle("pxd-lcal--year", mode === "year");
    year.hidden = mode !== "year";
  };

  const paintWeekdays = () => {
    wk.replaceChildren();
    for (const name of weekdayLabels(choices.weekStart)) {
      const s = el("span", "pxd-lcal__wd", wk, name.slice(0, 3));
      s.setAttribute("role", "columnheader");
      s.setAttribute("aria-label", name);
    }
    wk.title = choices.weekStart === 0 ? "Weeks start on Sunday. Click to start on Monday" : "Weeks start on Monday. Click to start on Sunday";
  };

  const paintCells = () => {
    matrix = monthMatrix(view.year, view.month, choices.weekStart);
    const t = today();
    const ends = bandEnds(range);
    let i = 0;
    for (const week of matrix.weeks) {
      for (const cell of week) {
        const c = cells[i];
        i += 1;
        const info = infoFor(cell.date);
        const title = dailyPageTitle(cell.date);
        const marks = dayMarks(info, { onBoard: onBoard.has(title), today: sameDay(cell.date, t), inMonth: cell.inMonth });
        c.dataset.key = cell.key;
        c.setAttribute("data-key", cell.key);
        c.firstChild.textContent = String(cell.day);
        c.dataset.level = String(marks.dots);
        for (let k = 1; k <= 3; k += 1) c.classList.toggle(`pxd-lcal__day--l${k}`, marks.dots === k);
        c.classList.toggle("pxd-lcal__day--out", marks.faint);
        c.classList.toggle("pxd-lcal__day--today", marks.today);
        c.classList.toggle("pxd-lcal__day--on", marks.ring);
        c.classList.toggle("pxd-lcal__day--empty", marks.empty);
        c.classList.toggle("pxd-lcal__day--focus", sameDay(cell.date, focus));
        const made = c.lastChild;
        made.textContent = marks.created ? (marks.created > 99 ? "99+" : String(marks.created)) : "";
        const part = bandPart(ends, cell.date);
        c.dataset.band = part;
        c.setAttribute("data-band", part);
        for (const name of ["start", "mid", "end"]) c.classList.toggle(`pxd-lcal__day--band-${name}`, part === name);
        const selected = Boolean(range.anchor) && !part && sameDay(cell.date, range.end);
        c.classList.toggle("pxd-lcal__day--sel", selected);
        c.setAttribute("aria-selected", selected || part ? "true" : "false");
        c.setAttribute("aria-label", `${title}${marks.dots ? `, ${info?.count} blocks` : ""}${marks.created ? `, ${marks.created} pages created` : ""}${marks.ring ? ", on this board" : ""}`);
      }
    }
    const row = Math.max(0, weekRowOf(matrix, focus));
    grid.style.setProperty("--pxd-lcal-fold-row", String(row));
  };

  const paintYear = () => {
    let data = null;
    try { data = reader?.peekYear?.(yearShown) || null; } catch { data = null; }
    const bars = yearBars(data?.months);
    const t = today();
    months.forEach((b, m) => {
      const fill = b.querySelector(".pxd-lcal__ym-fill");
      fill.style.setProperty("--pxd-lcal-bar", String(Math.round(bars[m].level * 100) / 100));
      b.classList.toggle("pxd-lcal__ym--now", t.getFullYear() === yearShown && t.getMonth() === m);
      b.classList.toggle("pxd-lcal__ym--shown", view.year === yearShown && view.month === m);
      b.classList.toggle("pxd-lcal__ym--empty", Boolean(data) && !bars[m].blocks);
      b.setAttribute("aria-label", `${monthName(m)} ${yearShown}${data ? `, ${bars[m].days} days with notes` : ""}`);
    });
  };

  const paintFoot = () => {
    const span = rangeSpan(range);
    foot.hidden = !span.multi;
    if (!span.multi) return;
    count.textContent = rangeLabel(span, CAL_MAX_DAYS);
    count.title = span.capped ? `A run is at most ${CAL_MAX_DAYS} days; the first ${CAL_MAX_DAYS} are placed` : "";
    root.classList.toggle("pxd-lcal--capped", span.capped);
    segCal.classList.toggle("pxd-lcal__seg-btn--on", choices.layout === "calendar");
    segGrid.classList.toggle("pxd-lcal__seg-btn--on", choices.layout === "grid");
    segCal.setAttribute("aria-pressed", choices.layout === "calendar" ? "true" : "false");
    segGrid.setAttribute("aria-pressed", choices.layout === "grid" ? "true" : "false");
    colsWrap.hidden = choices.layout !== "grid";
    if (doc.activeElement !== cols) cols.value = String(choices.columns);
    notes.checked = choices.onlyNotes;
  };

  let packKey = "";
  // The day the list shows: a read landing on the same day paints it again where the reader left it.
  let listDay = "";
  const paintList = (force = false) => {
    if (!range.anchor) {
      if (packKey !== "none" || force) {
        packKey = "none";
        listDay = "";
        list.replaceChildren();
        el("div", "pxd-panel__empty pxd-lcal__hint", list, "Pick a day to see what it holds. Shift-click or sweep for a run of days.");
      }
      return;
    }
    const d = focus;
    const data = peek(d.getFullYear(), d.getMonth());
    const info = data?.days?.[d.getDate()] || null;
    const key = `${dayKey(d)}|${data?.readAt || 0}|${data?.complete ? 1 : 0}|${info?.count ?? -1}`;
    if (key === packKey && !force) return;
    packKey = key;
    const again = listDay === dayKey(d);
    const keep = again ? list.scrollTop : 0;
    listDay = dayKey(d);
    list.replaceChildren();
    list.scrollTop = 0;
    if (!info) {
      // The month read has not landed: the day's own blocks come from one pull now; the rest follows the read.
      el("div", "pxd-panel__empty pxd-lcal__reading", list, "Reading this day…");
      if (typeof loadDay === "function") {
        const asked = dayKey(d);
        const land = (p) => {
          if (disposed || dayKey(focus) !== asked || peek(d.getFullYear(), d.getMonth())?.days?.[d.getDate()]) return;
          const rows = Array.isArray(p?.rows) ? p.rows : [];
          renderPack(dayPack(d, { exists: Boolean(p?.exists ?? rows.length), count: rows.length, rows, lines: rows.map((r) => r.text).slice(0, 2) }), typeof reader?.readMonth === "function");
        };
        let res = null;
        try { res = loadDay(d); } catch { res = null; }
        if (typeof res?.then === "function") res.then(land, () => {});
        else land(res);
      }
      return;
    }
    renderPack(dayPack(d, info), !data?.complete, { whole: keep > 0 });
    if (keep) list.scrollTop = keep;
  };

  // Each paint of the day list cancels the parts the previous one still had queued.
  let listParts = 0;
  const renderPack = (pack, partial = false, { whole = false } = {}) => {
    try { beforeDay?.(); } catch { /* host */ }
    listParts += 1;
    list.replaceChildren();
    // Two lines: the weekday small and coloured, then the date large.
    const dayHead = el("div", "pxd-lcal__day-head", list);
    dayHead.setAttribute("role", "heading");
    el("div", "pxd-lcal__day-weekday", dayHead, weekdayName(pack.date));
    el("div", "pxd-lcal__day-title", dayHead, pack.title);
    try { dayTools?.(dayHead); } catch { /* host */ }
    if (pack.empty) {
      const box = el("div", "pxd-lcal__nothing", list);
      el("div", "pxd-panel__empty", box, partial ? "Reading this day…" : "Nothing on this day");
      if (!partial) {
        const add = button("pxd-lcal__add-day", box, "Add this day to the board");
        add.dataset.addDay = dayKey(pack.date);
      }
      return;
    }
    // What the list shows, in order: section heads, cells, the "more on the page" line, the reading line.
    const ops = [];
    for (const section of pack.sections) {
      ops.push(() => {
        const sec = el("div", `pxd-lcal__sec pxd-lcal__sec--${section.id}`, list, section.label);
        sec.dataset.baseLabel = section.label;
      });
      for (const card of section.items) {
        ops.push(() => {
          const r = dayCell?.(list, card);
          if (!r) return;
          r.classList?.add?.("pxd-lcal__item");
          if (section.id === "blocks") r.classList?.add?.("pxd-journal__row");
          // A Library cell fills its own lines after paint; a plain row shows the first lines read with the month.
          if (section.id === "page" && card.lines?.length && !r.classList?.contains?.("pxd-panel__row--cell")) {
            const lines = el("span", "pxd-lcal__lines", r);
            for (const line of card.lines) el("span", "pxd-lcal__line", lines, line);
          }
        });
      }
      if (section.more > 0) {
        ops.push(() => {
          const more = button("pxd-lcal__rest", list, `${section.more} more on the page`, `Open ${pack.title}`);
          more.dataset.openDay = pack.uid || "";
        });
      }
    }
    if (partial) ops.push(() => el("div", "pxd-panel__empty pxd-lcal__reading", list, "Reading pages made that day…"));
    const runOps = (from, to) => { for (let i = from; i < to; i += 1) ops[i](); };
    const notifyAfter = () => { try { afterDay?.(list); } catch { /* host */ } };
    let b = null;
    if (!whole && ops.length > LCAL_LIST_PART) { try { b = budget?.() || null; } catch { b = null; } }
    if (!b || typeof b.run !== "function") { runOps(0, ops.length); notifyAfter(); return; }
    runOps(0, LCAL_LIST_PART);
    notifyAfter();
    const gen = listParts;
    let at = LCAL_LIST_PART;
    b.run(() => {
      if (disposed || gen !== listParts) return true;
      const to = Math.min(ops.length, at + LCAL_LIST_PART);
      runOps(at, to);
      at = to;
      notifyAfter();
      return at < ops.length ? "yield" : true;
    }, { direct: true, label: "calendar-day-list", urgent: true, quiet: 0, firstQuiet: 0 });
  };

  const paint = () => {
    if (disposed) return;
    paintHead();
    if (mode === "year") paintYear();
    else paintCells();
    paintFoot();
    paintList();
    const span = rangeSpan(range);
    for (const b of presets.children) {
      const p = rangeSpan(rangeFromPreset(b.dataset.preset, today(), choices.weekStart));
      const on = span.multi && sameDay(p.start, span.start) && sameDay(p.end, span.end);
      b.classList.toggle("pxd-lcal__preset--on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };

  // ---- Reads --------------------------------------------------------------------------------------------------------
  const readShown = ({ fresh = false } = {}) => {
    if (typeof reader?.readMonth !== "function") return;
    const { year: y, month: m } = view;
    const landed = () => {
      if (disposed || !shown) return;
      if (view.year === y && view.month === m && mode === "month") paintCells();
      if (focus.getFullYear() === y && focus.getMonth() === m) paintList();
    };
    let res = null;
    try { res = reader.readMonth(y, m, { fresh, onPart: landed }); } catch { res = null; }
    Promise.resolve(res).then(landed).catch(() => {});
  };
  const readYearShown = () => {
    if (typeof reader?.readYear !== "function") return;
    const y = yearShown;
    const t = today();
    let res = null;
    try { res = reader.readYear(y, { fresh: y === t.getFullYear() && !reader.peekYear?.(y) }); } catch { res = null; }
    Promise.resolve(res).then(() => { if (!disposed && shown && mode === "year" && yearShown === y) paintYear(); }).catch(() => {});
  };

  // ---- Moves --------------------------------------------------------------------------------------------------------
  const showMonthOf = (d) => {
    const changed = view.year !== d.getFullYear() || view.month !== d.getMonth();
    view = { year: d.getFullYear(), month: d.getMonth() };
    if (changed) readShown();
  };
  const setFocus = (d, { extend = false, select = true } = {}) => {
    focus = d;
    if (select) range = extend && range.anchor ? { anchor: range.anchor, end: d } : { anchor: d, end: d };
    showMonthOf(d);
    paint();
  };
  const stepMonth = (delta) => {
    if (mode === "year") {
      yearShown += delta;
      paint();
      readYearShown();
      return;
    }
    if (folded) {
      const d = addDays(focus, 7 * delta);
      setFocus(d, { select: Boolean(range.anchor) && !rangeSpan(range).multi });
      return;
    }
    view = monthStep(view.year, view.month, delta);
    paint();
    readShown();
  };
  const fold = (on) => {
    if (on === folded) return;
    folded = on;
    hideTip();
    if (on) showMonthOf(focus);
    paint();
  };
  const goToday = () => {
    mode = "month";
    setFocus(today(), { select: !rangeSpan(range).multi });
  };
  const applyPreset = (id) => {
    range = rangeFromPreset(id, today(), choices.weekStart);
    if (!range.anchor) return;
    focus = range.end;
    mode = "month";
    showMonthOf(range.anchor);
    paint();
  };
  const setChoices = (patch) => {
    choices = writeCalChoices(storage, patch);
    if ("weekStart" in patch) { paintWeekdays(); paint(); } else paintFoot();
  };
  const placeRange = () => {
    const span = rangeSpan(range);
    if (!span.days.length) return;
    onPlace?.({ days: span.days.slice(), layout: choices.layout, columns: choices.columns, onlyNotes: choices.onlyNotes, weekStart: choices.weekStart });
    later(() => { if (!disposed) { refreshOnBoard(); paintCells(); } }, 400);
  };
  const addDay = (d) => {
    onAddDay?.(d);
    later(() => { if (!disposed) { refreshOnBoard(); paintCells(); } }, 400);
  };

  // ---- Pointer ------------------------------------------------------------------------------------------------------
  const dayOf = (target) => {
    const c = target?.closest?.(".pxd-lcal__day");
    return c && grid.contains(c) ? keyDay(c.dataset?.key || c.getAttribute?.("data-key")) : null;
  };
  listen(root, "click", (event) => {
    const t = event.target;
    const d = dayOf(t);
    if (d) {
      hideTip();
      setFocus(d, { extend: Boolean(event.shiftKey) });
      try { grid.focus({ preventScroll: true }); } catch { /* stub */ }
      return;
    }
    if (prev.contains(t)) stepMonth(-1);
    else if (next.contains(t)) stepMonth(1);
    else if (todayBtn.contains(t)) goToday();
    else if (chevron.contains(t)) {
      if (mode === "year") { mode = "month"; paint(); }
      else fold(!folded);
    }
    else if (title.contains(t)) {
      if (mode === "year") { mode = "month"; paint(); }
      else if (folded) fold(false);
      else { mode = "year"; yearShown = view.year; paint(); readYearShown(); }
    } else if (wk.contains(t)) setChoices({ weekStart: choices.weekStart === 0 ? 1 : 0 });
    else if (t?.closest?.(".pxd-lcal__ym")) {
      const m = Number(t.closest(".pxd-lcal__ym").dataset.month);
      mode = "month";
      view = { year: yearShown, month: m };
      paint();
      readShown();
    } else if (t?.closest?.(".pxd-lcal__preset")) applyPreset(t.closest(".pxd-lcal__preset").dataset.preset);
    else if (t?.closest?.(".pxd-lcal__seg-btn")) setChoices({ layout: t.closest(".pxd-lcal__seg-btn").dataset.layout });
    else if (place.contains(t)) placeRange();
    else if (more.contains(t)) {
      const span = rangeSpan(range);
      if (span.start) onMoreOptions?.({ start: span.start, end: span.end }, { from: more });
    } else if (clear.contains(t)) { range = { anchor: focus, end: focus }; paint(); }
    else if (t?.closest?.(".pxd-lcal__add-day")) {
      const d2 = keyDay(t.closest(".pxd-lcal__add-day").dataset.addDay);
      if (d2) addDay(d2);
    }
  });
  listen(notes, "change", () => setChoices({ onlyNotes: notes.checked }));
  const commitCols = () => {
    const n = Math.floor(Number(cols.value));
    if (n >= 1 && n <= 31) setChoices({ columns: n, layout: "grid" });
    else cols.value = String(choices.columns);
  };
  listen(cols, "change", commitCols);
  listen(cols, "input", () => {
    const n = Math.floor(Number(cols.value));
    if (n >= 1 && n <= 31) choices = writeCalChoices(storage, { columns: n });
  });

  // Hover: after LCAL_HOVER_MS a small preview from the month already read. No Roam read here.
  let tipCancel = null;
  let tipKey = "";
  const hideTip = () => {
    tipCancel?.();
    tipCancel = null;
    tipKey = "";
    tip.hidden = true;
  };
  const showTip = (c, d) => {
    const info = infoFor(d);
    const p = dayPreview(d, info);
    tip.replaceChildren();
    el("div", "pxd-lcal__tip-title", tip, p.title);
    if (p.counts) el("div", "pxd-lcal__tip-counts", tip, p.counts);
    for (const line of p.lines) el("div", "pxd-lcal__tip-line", tip, line);
    let box = null;
    let base = null;
    try { box = c.getBoundingClientRect(); base = root.getBoundingClientRect(); } catch { box = null; }
    if (box && base) {
      const below = box.bottom - base.top + 4;
      const left = Math.max(4, Math.min(box.left - base.left, (base.width || 0) - 220));
      tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(below)}px)`;
    }
    tip.hidden = false;
  };
  listen(grid, "mouseover", (event) => {
    if (dragState) return;
    const c = event.target?.closest?.(".pxd-lcal__day");
    if (!c) return;
    const key = c.dataset?.key || "";
    if (key === tipKey) return;
    tipCancel?.();
    tip.hidden = true;
    tipKey = key;
    tipCancel = later(() => {
      tipCancel = null;
      const d = keyDay(key);
      if (!disposed && d && tipKey === key) showTip(c, d);
    }, LCAL_HOVER_MS);
  });
  listen(grid, "mouseleave", hideTip);

  // Drag. A day is draggable; while the drag stays in the grid it sweeps a run (or, from a day inside the run, carries
  // the run as it is). Released in the grid it only selects. Over the board it is a card: one day lands as that day's
  // page card under the pointer, a run is placed from the drop spot by the Calendar tool's insert.
  let dragState = null;
  const dragTitle = () => {
    const span = rangeSpan(range);
    return span.multi ? `${rangeLabel(span, CAL_MAX_DAYS)} · ${choices.layout === "grid" ? "grid" : "calendar"}` : dailyPageTitle(dragState?.from || focus);
  };
  listen(grid, "dragstart", (event) => {
    const d = dayOf(event.target);
    if (!d) return;
    hideTip();
    const span = rangeSpan(range);
    const carry = span.multi && d >= span.start && d <= span.end;
    if (!carry) range = { anchor: d, end: d };
    focus = d;
    dragState = { from: d, carry, last: dayKey(d), left: false };
    paintCells();
    paintFoot();
    const days = rangeSpan(range).days;
    const first = dailyPageTitle(days[0] || d);
    try {
      event.dataTransfer?.setData?.(CARD_MIME, `[[${first}]]`);
      event.dataTransfer?.setData?.(DAYS_MIME, String(days.length));
      event.dataTransfer?.setData?.("text/plain", `[[${first}]]`);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
    } catch { /* stub */ }
    beginDaysDrag({ days, ...choices });
    startDrag?.(event, event.target.closest(".pxd-lcal__day"), { string: `[[${first}]]`, title: dragTitle(), kind: "journal" });
  });
  listen(grid, "dragover", (event) => {
    if (!dragState) return;
    event.preventDefault();
    try { if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; } catch { /* stub */ }
    const d = dayOf(event.target);
    if (!d || dragState.carry) return;
    const key = dayKey(d);
    if (key === dragState.last) return;
    dragState.last = key;
    range = rangeSweep(dragState.from, d);
    focus = d;
    updateDaysDrag(rangeSpan(range).days);
    paintCells();
    paintFoot();
  });
  listen(grid, "dragleave", (event) => {
    if (!dragState) return;
    const to = event.relatedTarget;
    if (to && grid.contains(to)) return;
    // Leaving the grid: what the board will show and place is now the run as swept.
    const span = rangeSpan(range);
    const drag = panelDrag();
    if (drag) {
      drag.title = dragTitle();
      drag.string = `[[${dailyPageTitle(span.days[0] || dragState.from)}]]`;
    }
  });
  listen(grid, "drop", (event) => {
    if (!dragState) return;
    event.preventDefault();
    event.stopPropagation();
    dragState.inside = true;
    paint();
  });
  listen(grid, "dragend", () => {
    if (!dragState) return;
    dragState = null;
    endDaysDrag();
    endDrag?.();
    paint();
  });

  // A card dragged out of the day's list: the panel owns that drag, but the row leaves with this view.
  let listDrag = false;
  listen(list, "dragstart", () => { listDrag = true; });
  // A card added from the day's list, by a click or a drag, rings its day once the board has it.
  const marksSoon = () => later(() => { if (!disposed && shown) { refreshOnBoard(); if (mode === "month") paintCells(); } }, 400);
  listen(list, "dragend", () => { listDrag = false; marksSoon(); });
  listen(list, "click", (event) => {
    const more = event.target?.closest?.(".pxd-lcal__rest");
    if (more) {
      event.preventDefault?.();
      if (more.dataset.openDay) { try { onOpenDay?.(more.dataset.openDay); } catch { /* host */ } }
      return;
    }
    if (event.target?.closest?.(".pxd-lcal__item")) marksSoon();
  });

  // The day list folds the month to the selected week once it scrolls (one ease, set once; never per scroll event).
  listen(list, "scroll", () => {
    if (!folded && range.anchor && mode === "month" && list.scrollTop > LCAL_FOLD_SCROLL) fold(true);
  }, { passive: true });

  // ---- Keys ---------------------------------------------------------------------------------------------------------
  // Taken in the window's capture phase while focus is in the calendar, so neither Roam nor the board sees them.
  const onKey = (event) => {
    if (disposed || !root.contains(doc.activeElement)) return;
    // R7 L2-g: Cmd+P / Ctrl+P reaches Roam's palette, as from the library; the command sheet gives focus back here.
    if (isRoamPaletteKey(event)) return;
    const t = event.target;
    if (event.isComposing || event.keyCode === 229) { event.stopPropagation(); return; }
    if (t === cols) {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); commitCols(); placeRange(); }
      else if (event.key === "Escape") { event.preventDefault(); try { grid.focus({ preventScroll: true }); } catch { /* stub */ } }
      return;
    }
    const inGrid = t === grid || grid.contains(t);
    // R8 LB-c: a focused day cell's keys (Space quick look, arrows, Enter) belong to the library.
    const cell = !inGrid ? t?.closest?.(".pxd-panel__row--cell") : null;
    if (cell && list.contains(cell) && typeof dayCellKey === "function" && dayCellKey(event, cell)) {
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      event.preventDefault();
      return;
    }
    if (!inGrid) {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); try { grid.focus({ preventScroll: true }); } catch { /* stub */ } }
      return;
    }
    const shift = Boolean(event.shiftKey);
    const mod = event.metaKey || event.ctrlKey || event.altKey;
    const span = rangeSpan(range);
    let handled = true;
    const move = (d) => setFocus(d, { extend: shift });
    switch (event.key) {
      case "ArrowLeft": if (mod) handled = false; else move(addDays(focus, -1)); break;
      case "ArrowRight": if (mod) handled = false; else move(addDays(focus, 1)); break;
      case "ArrowUp": if (mod) handled = false; else move(addDays(focus, -7)); break;
      case "ArrowDown": if (mod) handled = false; else move(addDays(focus, 7)); break;
      case "PageUp":
      case "PageDown": {
        const s = monthStep(focus.getFullYear(), focus.getMonth(), event.key === "PageUp" ? -1 : 1);
        const last = new Date(s.year, s.month + 1, 0).getDate();
        move(new Date(s.year, s.month, Math.min(focus.getDate(), last)));
        break;
      }
      case "Home": move(today()); break;
      case "t":
      case "T": if (mod) handled = false; else { mode = "month"; move(today()); } break;
      case "Enter":
        if (span.multi) placeRange();
        else addDay(focus);
        break;
      case "Escape":
        if (span.multi) { range = { anchor: focus, end: focus }; paint(); }
        // R8 LA-a: nothing open: the library's rule closes the panel, and focus goes to the board, never the page.
        else if (typeof onEscape === "function") onEscape();
        else { try { grid.blur(); } catch { /* stub */ } }
        break;
      default: handled = false;
    }
    // Every key in the grid is the calendar's: Roam never sees it, and an unmodified one does not scroll the page
    // (End, Space). Tab and Shift+Tab keep their default so focus can leave the grid.
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    if (handled || (!mod && event.key !== "Tab")) event.preventDefault();
  };
  let keyOn = false;
  const keys = (on) => {
    if (on === keyOn) return;
    keyOn = on;
    if (on) win.addEventListener?.("keydown", onKey, true);
    else win.removeEventListener?.("keydown", onKey, true);
  };
  listen(root, "focusin", () => { keys(true); gridFocused = true; });
  listen(root, "focusout", (event) => {
    const to = event.relatedTarget;
    if (to && root.contains(to)) return;
    gridFocused = false;
    keys(false);
  });
  offs.push(() => keys(false));

  paintWeekdays();

  return {
    el: root,
    // The tab is shown: the board marks and today may have moved, and today's month is read again.
    show() {
      if (disposed) return;
      shown = true;
      choices = readCalChoices(storage);
      refreshOnBoard();
      paintWeekdays();
      paint();
      const t = today();
      const isToday = view.year === t.getFullYear() && view.month === t.getMonth();
      readShown({ fresh: isToday && Boolean(peek(view.year, view.month)) });
    },
    hide() {
      shown = false;
      hideTip();
    },
    refreshMarks() {
      if (disposed || !shown) return;
      refreshOnBoard();
      if (mode === "month") paintCells();
    },
    // For tests and the live check.
    state: () => ({ focus, view: { ...view }, range: { ...range }, mode, folded, choices: { ...choices }, gridFocused, dragging: Boolean(dragState), daysDrag: daysDrag() }),
    dispose() {
      if (disposed) return;
      disposed = true;
      hideTip();
      // A drag still live ends here: once the view is gone its source never sees dragend.
      const live = Boolean(dragState) || listDrag;
      if (dragState) { dragState = null; endDaysDrag(); }
      listDrag = false;
      if (live) { try { endDrag?.("cancel"); } catch { /* host */ } }
      offs.splice(0).forEach((off) => off());
      root.remove();
    },
  };
}
