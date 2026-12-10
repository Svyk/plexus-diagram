// R7 L2. The calendar's reads. One read per month shown, in background parts through the shared budget, kept for the
// session: the month's daily pages (whether each exists, its top-level blocks, the first lines), then the pages
// created in that month and the pages last edited in it, by day. A year read gives the twelve month bars. Nothing
// here writes, and nothing runs on hover: the view reads only what a read already left in the cache.

import { sharedBgBudget } from "../bg-budget.js";
import { isDailyTitle } from "../model/library.js";
import { journalRows } from "../model/journal.js";
import { LCAL_DAY_CAP, daysInMonth } from "../model/library-calendar.js";
import { dailyPageTitle } from "../model/schema.js";

// A daily page by title: its uid and its top-level blocks (uid, text, order).
// `(limit … nil)`: a plain pull stops at 1,000 children.
export const DAY_PULL = "[:block/uid :node/title {(limit :block/children nil) [:block/uid :block/string :block/order]}]";
// Pages (not blocks) whose creation, or last edit, falls in [?a, ?b). The title clause comes first so the scan is
// over pages only.
export const CREATED_Q = "[:find ?u ?t ?ms :in $ ?a ?b :where [?p :node/title ?t] [?p :create/time ?ms] [(<= ?a ?ms)] [(< ?ms ?b)] [?p :block/uid ?u]]";
export const EDITED_Q = "[:find ?u ?t ?ms :in $ ?a ?b :where [?p :node/title ?t] [?p :edit/time ?ms] [(<= ?a ?ms)] [(< ?ms ?b)] [?p :block/uid ?u]]";
// The year bars: how many top-level blocks each daily page holds.
export const YEAR_PULL = "[:node/title {(limit :block/children nil) [:db/id]}]";
// Text kept per block row: the panel shows one line.
const ROW_TEXT_MAX = 200;
const monthKey = (year, month) => `${year}-${String(month + 1).padStart(2, "0")}`;
const clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

export function createLibraryDays({
  pullMany,
  pull,
  q,
  budget = () => sharedBgBudget(),
  now = clock,
  dayCap = LCAL_DAY_CAP,
  // Pages read off: no created or edited marks (a graph where the page scan is too slow to run per month).
  pagesOff = () => false,
} = {}) {
  const months = new Map();
  const inflight = new Map();
  const years = new Map();
  const yearsInflight = new Map();
  const timings = [];
  const note = (row) => {
    timings.push(row);
    if (timings.length > 60) timings.shift();
  };

  const pullTitles = (pattern, titles) => {
    const eids = titles.map((t) => [":node/title", t]);
    if (typeof pullMany === "function") {
      try {
        const res = pullMany(pattern, eids);
        if (Array.isArray(res)) return res;
      } catch { /* a missing title can make the batch throw: one at a time below */ }
    }
    return eids.map((e) => {
      try { return typeof pull === "function" ? pull(pattern, e) : null; } catch { return null; }
    });
  };

  const readDays = (year, month, out) => {
    const n = daysInMonth(year, month);
    const titles = Array.from({ length: n }, (_, i) => dailyPageTitle(new Date(year, month, i + 1)));
    const res = pullTitles(DAY_PULL, titles);
    for (let i = 0; i < n; i += 1) {
      const node = res[i];
      const entry = out.days[i + 1];
      entry.title = titles[i];
      if (!node || !node[":block/uid"]) continue;
      const rows = journalRows(node).map((r) => ({ ...r, text: String(r.text ?? "").slice(0, ROW_TEXT_MAX) }));
      entry.exists = true;
      entry.uid = String(node[":block/uid"]);
      entry.count = rows.length;
      entry.rows = rows;
      entry.lines = rows.map((r) => r.text).filter((s) => s.trim()).slice(0, 2);
    }
  };

  const readPages = (query, year, month, out, field) => {
    const a = new Date(year, month, 1).getTime();
    const b = new Date(year, month + 1, 1).getTime();
    let rows = [];
    try { rows = (typeof q === "function" ? q(query, a, b) : []) || []; } catch { rows = []; }
    const byDay = new Map();
    for (const row of rows) {
      const [uid, title, ms] = Array.isArray(row) ? row : [];
      if (typeof title !== "string" || !title || isDailyTitle(title) || !Number.isFinite(Number(ms))) continue;
      const d = new Date(Number(ms));
      if (d.getFullYear() !== year || d.getMonth() !== month) continue;
      const list = byDay.get(d.getDate()) || [];
      list.push({ uid: String(uid ?? ""), title, ms: Number(ms) });
      byDay.set(d.getDate(), list);
    }
    for (const [dayNum, list] of byDay) {
      // Created: in the order they were made. Edited: the latest edit first.
      list.sort((x, y) => (field === "created" ? x.ms - y.ms : y.ms - x.ms) || (x.title < y.title ? -1 : 1));
      const entry = out.days[dayNum];
      entry[field] = list.slice(0, dayCap).map(({ uid, title }) => ({ uid, title }));
      entry[`${field}Count`] = list.length;
    }
  };

  const emptyMonth = (year, month) => {
    const days = {};
    for (let i = 1; i <= daysInMonth(year, month); i += 1) {
      days[i] = { title: "", exists: false, uid: "", count: 0, rows: [], lines: [], created: [], createdCount: 0, edited: [], editedCount: 0 };
    }
    return { year, month, key: monthKey(year, month), days, pages: false, complete: false, readAt: 0, ms: {} };
  };

  // The cached month, or null. Never reads.
  const peekMonth = (year, month) => months.get(monthKey(year, month)) || null;

  // The month, from the cache unless `fresh` (today's month when the tab is shown again). Parts: daily pages, created
  // pages, edited pages, each timed. `onPart(data)` sees the month after each part, so the marks fill in as they land.
  const readMonth = (year, month, { fresh = false, onPart = null } = {}) => {
    const key = monthKey(year, month);
    if (!fresh && months.get(key)?.complete) return Promise.resolve(months.get(key));
    if (inflight.has(key)) return inflight.get(key);
    const out = emptyMonth(year, month);
    const skipPages = (() => { try { return pagesOff() === true; } catch { return false; } })();
    const parts = [
      () => { readDays(year, month, out); return "days"; },
      ...(skipPages ? [] : [
        () => { readPages(CREATED_Q, year, month, out, "created"); return "created"; },
        () => { readPages(EDITED_Q, year, month, out, "edited"); return "edited"; },
      ]),
    ];
    const promise = new Promise((resolve) => {
      let i = 0;
      const finish = () => {
        out.complete = true;
        out.pages = !skipPages;
        out.readAt = Date.now();
        months.set(key, out);
        inflight.delete(key);
        resolve(out);
      };
      const step = () => {
        const t0 = now();
        const name = parts[i]();
        out.ms[name] = Math.round((now() - t0) * 10) / 10;
        note({ key, part: name, ms: out.ms[name] });
        i += 1;
        if (name === "days") months.set(key, months.get(key)?.complete ? months.get(key) : out);
        try { onPart?.(out); } catch { /* the view is gone */ }
      };
      let b = null;
      try { b = budget(); } catch { b = null; }
      if (!b || typeof b.run !== "function") {
        while (i < parts.length) step();
        finish();
        return;
      }
      b.run(() => {
        step();
        if (i < parts.length) return "yield";
        finish();
        return true;
      }, { direct: true, label: "calendar-month", quiet: 0, firstQuiet: 0, urgent: true });
    });
    // A read with no budget finishes inside the executor: only a read still running is in flight.
    if (!out.complete) inflight.set(key, promise);
    return promise;
  };

  // Twelve months of top-level block counts on daily pages, one part per month. The current year is read again when
  // asked `fresh`.
  const peekYear = (year) => years.get(year) || null;
  const readYear = (year, { fresh = false } = {}) => {
    if (!fresh && years.has(year)) return Promise.resolve(years.get(year));
    if (yearsInflight.has(year)) return yearsInflight.get(year);
    const out = { year, months: Array.from({ length: 12 }, () => ({ blocks: 0, days: 0 })), ms: 0 };
    const readOne = (m) => {
      const cached = months.get(monthKey(year, m));
      if (cached?.complete && !fresh) {
        for (const e of Object.values(cached.days)) if (e.exists && e.count) { out.months[m].blocks += e.count; out.months[m].days += 1; }
        return;
      }
      const n = daysInMonth(year, m);
      const titles = Array.from({ length: n }, (_, i) => dailyPageTitle(new Date(year, m, i + 1)));
      const res = pullTitles(YEAR_PULL, titles);
      for (const node of res) {
        const kids = Array.isArray(node?.[":block/children"]) ? node[":block/children"].length : 0;
        if (kids) { out.months[m].blocks += kids; out.months[m].days += 1; }
      }
    };
    const promise = new Promise((resolve) => {
      let m = 0;
      const finish = () => {
        years.set(year, out);
        yearsInflight.delete(year);
        resolve(out);
      };
      const step = () => {
        const t0 = now();
        readOne(m);
        out.ms += now() - t0;
        m += 1;
      };
      let b = null;
      try { b = budget(); } catch { b = null; }
      if (!b || typeof b.run !== "function") {
        while (m < 12) step();
        finish();
        return;
      }
      b.run(() => {
        step();
        if (m < 12) return "yield";
        finish();
        return true;
      }, { direct: true, label: "calendar-year", quiet: 0, firstQuiet: 0, urgent: true });
    });
    if (years.get(year) !== out) yearsInflight.set(year, promise);
    return promise;
  };

  return {
    peekMonth,
    readMonth,
    peekYear,
    readYear,
    timings: () => timings.slice(),
    forget() { months.clear(); years.clear(); },
  };
}

// The reads against Roam's API, with the host's counted `q`.
export function roamLibraryDays(host, opts = {}) {
  const data = host?.api?.data;
  return createLibraryDays({
    pullMany: typeof data?.pull_many === "function" ? (pattern, eids) => data.pull_many(pattern, eids) : null,
    pull: typeof data?.pull === "function" ? (pattern, eid) => data.pull(pattern, eid) : null,
    q: (query, ...inputs) => host.q(query, ...inputs),
    ...opts,
  });
}
