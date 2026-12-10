// R6 M1-e. "Calendar…": pick a date range and a layout, then Insert. No writes here; onInsert gets the choice.
// R7 L2: the layout, the column count, "Only days with notes" and the week start are remembered per device (in
// `storage`) and shared with the calendar in the Add panel; `range` ({ start, end }) opens on those dates.

import {
  CAL_DEFAULT_COLUMNS,
  CAL_MAX_DAYS,
  CAL_PRESETS,
  dayValue,
  followUidFor,
  parseDay,
  presetRange,
  rangeDays,
} from "../model/calendar-plan.js";
import { readCalChoices, writeCalChoices } from "../model/library-calendar.js";

export function openCalendarDialog(doc, { mode = "range", today = new Date(), canFollow = false, storage = null, range = null, onInsert, onCancel } = {}) {
  const day = mode === "day";
  const root = doc.createElement("div");
  root.className = "pxd-view-dialog pxd-cal";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", day ? "Add a journal page" : "Add a calendar of journal pages");
  const stop = (event) => event.stopPropagation();
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "wheel"]) root.addEventListener(type, stop);

  const card = doc.createElement("form");
  card.className = "pxd-view-dialog__card pxd-cal__card";
  root.append(card);

  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };

  el("div", "pxd-cal__title", card, day ? "Pick a day" : "Calendar");

  const kept = readCalChoices(storage);
  const given = range?.start instanceof Date && range?.end instanceof Date ? range : null;
  const state = { preset: given ? "" : "this-week", layout: kept.layout, columns: kept.columns || CAL_DEFAULT_COLUMNS, onlyNotes: kept.onlyNotes, weekStart: kept.weekStart, follow: false };
  const remember = () => writeCalChoices(storage, { layout: state.layout, columns: state.columns, onlyNotes: state.onlyNotes, weekStart: state.weekStart });
  const first = given || presetRange("this-week", today, state.weekStart);

  const presets = el("div", "pxd-cal__presets", card);
  const presetButtons = new Map();
  for (const p of CAL_PRESETS) {
    const b = el("button", "pxd-cal__preset", presets, p.label);
    b.type = "button";
    b.dataset.preset = p.id;
    b.addEventListener("click", (event) => {
      event.preventDefault();
      const r = presetRange(p.id, today, state.weekStart);
      start.value = dayValue(r.start);
      end.value = dayValue(r.end);
      state.preset = p.id;
      update();
    });
    presetButtons.set(p.id, b);
  }

  const dates = el("div", "pxd-cal__dates", card);
  const dateField = (label, value, cls) => {
    const wrap = el("label", "pxd-cal__field", dates);
    el("span", "pxd-cal__label", wrap, label);
    const input = el("input", `pxd-cal__date ${cls}`, wrap);
    input.type = "date";
    input.value = value;
    input.addEventListener("input", () => { state.preset = ""; update(); });
    input.addEventListener("change", () => { state.preset = ""; update(); });
    return input;
  };
  const start = dateField(day ? "Day" : "Start", dayValue(day ? today : first.start), "pxd-cal__start");
  const end = dateField("End", dayValue(day ? today : first.end), "pxd-cal__end");
  if (day) { presets.hidden = true; end.parentElement.hidden = true; }

  const layoutRow = el("div", "pxd-cal__layout", card);
  const radio = (value, label) => {
    const wrap = el("label", "pxd-cal__choice", layoutRow);
    const input = el("input", `pxd-cal__layout-${value}`, wrap);
    input.type = "radio";
    input.name = "pxd-cal-layout";
    input.value = value;
    input.checked = state.layout === value;
    input.addEventListener("change", () => { if (input.checked) { state.layout = value; remember(); update(); } });
    el("span", "", wrap, label);
    return input;
  };
  const gridRadio = radio("grid", "Grid");
  const columnsWrap = el("label", "pxd-cal__columns-wrap", layoutRow);
  const columns = el("input", "pxd-cal__columns", columnsWrap);
  columns.type = "number";
  columns.min = "1";
  columns.max = "31";
  columns.value = String(state.columns);
  columns.setAttribute("aria-label", "Columns");
  el("span", "pxd-cal__label", columnsWrap, "columns");
  columns.addEventListener("input", () => {
    const n = Math.floor(Number(columns.value));
    if (n >= 1 && n <= 31) state.columns = n;
    if (!gridRadio.checked) { gridRadio.checked = true; state.layout = "grid"; }
    remember();
    update();
  });
  const calRadio = radio("calendar", state.weekStart === 0 ? "Calendar (Sun to Sat)" : "Calendar (Mon to Sun)");
  const calLabel = calRadio.parentElement?.lastChild || null;

  const check = (cls, label, onChange) => {
    const wrap = el("label", "pxd-cal__choice", card);
    const input = el("input", cls, wrap);
    input.type = "checkbox";
    input.addEventListener("change", () => onChange(input.checked));
    el("span", "", wrap, label);
    return { wrap, input };
  };
  const notes = check("pxd-cal__only-notes", "Only days with notes", (on) => { state.onlyNotes = on; remember(); });
  notes.input.checked = state.onlyNotes;
  const sunday = check("pxd-cal__sunday", "Weeks start on Sunday", (on) => {
    state.weekStart = on ? 0 : 1;
    remember();
    if (calLabel) calLabel.textContent = on ? "Calendar (Sun to Sat)" : "Calendar (Mon to Sun)";
    if (state.preset === "this-week") {
      const r = presetRange("this-week", today, state.weekStart);
      start.value = dayValue(r.start);
      end.value = dayValue(r.end);
    }
    update();
  });
  sunday.input.checked = state.weekStart === 0;
  const follow = check("pxd-cal__follow", "Keep up to date", (on) => { state.follow = on; });
  if (!canFollow || day) follow.wrap.hidden = true;
  if (day) { layoutRow.hidden = true; notes.wrap.hidden = true; sunday.wrap.hidden = true; }

  const summary = el("div", "pxd-cal__summary", card);

  const actions = el("div", "pxd-view-dialog__actions", card);
  const insert = el("button", "pxd-btn pxd-cal__insert", actions, day ? "Add" : "Insert");
  insert.type = "button";
  insert.addEventListener("click", (event) => { event.preventDefault(); submit(); });
  const cancel = el("button", "pxd-btn pxd-cal__cancel", actions, "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", (event) => { event.preventDefault(); onCancel?.(); });

  let current = { days: [], capped: false, total: 0 };
  let followUid = "";
  function update() {
    for (const [id, b] of presetButtons) b.classList.toggle("pxd-cal__preset--on", id === state.preset);
    calRadio.checked = state.layout === "calendar";
    gridRadio.checked = state.layout === "grid";
    const a = parseDay(start.value);
    const b = day ? a : parseDay(end.value);
    current = a && b ? rangeDays(a, b) : { days: [], capped: false, total: 0 };
    // A followed week runs Monday to Sunday: a Sunday-first "This week" is followed only as dates up to today.
    const followPreset = state.preset === "this-week" && state.weekStart === 0 ? "" : state.preset;
    followUid = canFollow && a && b ? followUidFor({ preset: followPreset, start: a < b ? a : b, end: a < b ? b : a, today }) : "";
    follow.input.disabled = !followUid;
    if (!followUid) { follow.input.checked = false; state.follow = false; }
    follow.wrap.title = followUid ? "" : "Only this week, or the last days up to today, can follow new journal pages";
    const n = current.days.length;
    summary.textContent = !n ? (day ? "Pick a day" : "Pick a start and an end date")
      : day ? ""
      : current.capped ? `First ${CAL_MAX_DAYS} of ${current.total} days (the most one insert adds)`
        : `${n} ${n === 1 ? "day" : "days"}`;
    insert.disabled = !n;
  }
  update();

  const submit = () => {
    if (!current.days.length) return;
    onInsert?.({
      days: current.days.slice(),
      layout: state.layout,
      columns: state.columns,
      onlyNotes: state.onlyNotes,
      weekStart: state.weekStart,
      follow: state.follow && followUid ? followUid : "",
      preset: state.preset,
    });
  };
  card.addEventListener("submit", (event) => { event.preventDefault(); submit(); });
  root.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); onCancel?.(); }
    else if (event.key === "Enter" && !event.isComposing && event.target?.tagName !== "BUTTON") { event.preventDefault(); submit(); }
  });

  let closed = false;
  return {
    el: root,
    close() {
      if (closed) return;
      closed = true;
      root.remove();
    },
    submit,
    focus() {
      // A given range has no preset button: the start date takes focus, so Escape and Enter reach the dialog.
      try { (day ? start : presetButtons.get(state.preset) || start)?.focus(); } catch { /* the stub has no focus */ }
    },
  };
}
