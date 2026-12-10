// R7 L2. The calendar's reads. One read per month shown, in background parts through the shared budget, kept for the
// session: the month's daily pages (whether each exists, its top-level blocks, the first lines), then the pages
// created and the pages last edited on each day, from a page index the first month read builds. A year read gives the
// twelve month bars. Nothing here writes, and nothing runs on hover: the view reads only what a read already left in
// the cache.

import { sharedBgBudget } from "../bg-budget.js";
import { isDailyTitle } from "../model/library.js";
import { journalRows } from "../model/journal.js";
import { LCAL_DAY_CAP, daysInMonth } from "../model/library-calendar.js";
import { dailyPageTitle } from "../model/schema.js";

// A daily page by title: its uid and its top-level blocks (uid, text, order).
// `(limit … nil)`: a plain pull stops at 1,000 children.
export const DAY_PULL = "[:block/uid :node/title {(limit :block/children nil) [:block/uid :block/string :block/order]}]";
// Pages created and last edited, by day: one index for the whole graph, built once per session in small parts. A
// range query per month cost 110-125 ms on an 8,129-page graph (one long task each, two per month); the page ids
// take ~8 ms and each 500-page pull ~7 ms, so the index never holds the main thread long and every month after the
// first is a lookup. Measured live in Readwisenotes, 2026-12-09.
export const PAGE_IDS_Q = "[:find [?p ...] :where [?p :node/title]]";
export const PAGE_PULL = "[:block/uid :node/title :create/time :edit/time]";
export const PAGE_CHUNK = 500;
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
  pageChunk = PAGE_CHUNK,
  // Today's month read `fresh` builds the page index again only when it is older than this.
  indexAge = 60_000,
  // Pages read off: no created or edited marks (a graph where the page scan is too slow to run per month).
  pagesOff = () => false,
} = {}) {
  const months = new Map();
  const inflight = new Map();
  const years = new Map();
  const yearsInflight = new Map();
  const timings = [];
  // { ids, pos, created: Map<monthKey, Map<day, rows>>, edited: same, ready, ms }
  let index = null;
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

  const indexAdd = (map, ms, row) => {
    const d = new Date(ms);
    const key = monthKey(d.getFullYear(), d.getMonth());
    let m = map.get(key);
    if (!m) { m = new Map(); map.set(key, m); }
    const list = m.get(d.getDate()) || [];
    list.push(row);
    m.set(d.getDate(), list);
  };
  const pullPages = (eids) => {
    if (typeof pullMany === "function") {
      try {
        const res = pullMany(PAGE_PULL, eids);
        if (Array.isArray(res)) return res;
      } catch { /* one at a time below */ }
    }
    return eids.map((e) => {
      try { return typeof pull === "function" ? pull(PAGE_PULL, e) : null; } catch { return null; }
    });
  };
  // One part of the page index: the page ids first, then PAGE_CHUNK pages per part. True when the index is ready.
  const indexStep = () => {
    if (!index) index = { ids: null, pos: 0, created: new Map(), edited: new Map(), ready: false, ms: 0, at: Date.now() };
    if (index.ready) return true;
    const t0 = now();
    if (!index.ids) {
      let ids = [];
      try { ids = (typeof q === "function" ? q(PAGE_IDS_Q) : []) || []; } catch { ids = []; }
      index.ids = Array.isArray(ids) ? ids : [];
    } else {
      const chunk = index.ids.slice(index.pos, index.pos + pageChunk);
      index.pos += chunk.length;
      for (const node of pullPages(chunk)) {
        const title = node?.[":node/title"];
        if (typeof title !== "string" || !title || isDailyTitle(title)) continue;
        const uid = String(node[":block/uid"] ?? "");
        const made = Number(node[":create/time"]);
        const edit = Number(node[":edit/time"]);
        if (Number.isFinite(made) && made > 0) indexAdd(index.created, made, { uid, title, ms: made });
        if (Number.isFinite(edit) && edit > 0) indexAdd(index.edited, edit, { uid, title, ms: edit });
      }
    }
    if (index.ids.length <= index.pos) index.ready = true;
    index.ms += now() - t0;
    return index.ready;
  };
  // A page made that day and edited again the same day counts once, as created: the hover counts and the day's
  // sections then agree.
  const fillPages = (year, month, out) => {
    const key = monthKey(year, month);
    for (const field of ["created", "edited"]) {
      for (const [dayNum, all] of index?.[field]?.get(key) || []) {
        const entry = out.days[dayNum];
        if (!entry) continue;
        const made = field === "edited" ? new Set((index.created.get(key)?.get(dayNum) || []).map((r) => r.uid)) : null;
        const rows = made ? all.filter((r) => !made.has(r.uid)) : all;
        // Created: in the order they were made. Edited: the latest edit first.
        const list = rows.slice().sort((x, y) => (field === "created" ? x.ms - y.ms : y.ms - x.ms) || (x.title < y.title ? -1 : 1));
        entry[field] = list.slice(0, dayCap).map(({ uid, title }) => ({ uid, title }));
        entry[`${field}Count`] = list.length;
      }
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

  // The month, from the cache unless `fresh` (today's month when the tab is shown again). Parts: the daily pages, the
  // page index while it is not built yet (shared by every month), then the month's created and edited pages, each
  // timed. `onPart(data)` sees the month after the days and after the pages, so the marks fill in as they land.
  const readMonth = (year, month, { fresh = false, onPart = null } = {}) => {
    const key = monthKey(year, month);
    if (!fresh && months.get(key)?.complete) return Promise.resolve(months.get(key));
    if (inflight.has(key)) return inflight.get(key);
    const out = emptyMonth(year, month);
    const skipPages = (() => { try { return pagesOff() === true; } catch { return false; } })();
    // Today's month read again: pages made or edited since the index was built are in the new one.
    if (fresh && !skipPages && index?.ready && Date.now() - index.at >= indexAge) index = null;
    const promise = new Promise((resolve) => {
      let phase = "days";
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
        let name = phase;
        if (phase === "days") {
          readDays(year, month, out);
          months.set(key, months.get(key)?.complete ? months.get(key) : out);
          phase = skipPages ? "done" : index?.ready ? "fill" : "index";
        } else if (phase === "index") {
          if (indexStep()) phase = "fill";
        } else if (!index?.ready) {
          // Another month's fresh read dropped the index in between: build it again.
          name = "index";
          phase = "index";
        } else {
          name = "pages";
          fillPages(year, month, out);
          phase = "done";
        }
        const ms = Math.round((now() - t0) * 10) / 10;
        out.ms[name] = Math.round(((out.ms[name] || 0) + ms) * 10) / 10;
        note({ key, part: name, ms });
        // The marks repaint when the days land and when the pages land, not after every index part.
        if (name !== "index") { try { onPart?.(out); } catch { /* the view is gone */ } }
      };
      let b = null;
      try { b = budget(); } catch { b = null; }
      if (!b || typeof b.run !== "function") {
        while (phase !== "done") step();
        finish();
        return;
      }
      b.run(() => {
        step();
        if (phase !== "done") return "yield";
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
    // How far the page index is: { ready, pages, read, ms }.
    pageIndex: () => (index ? { ready: index.ready, pages: index.ids?.length ?? 0, read: index.pos, ms: Math.round(index.ms * 10) / 10 } : null),
    forget() { months.clear(); years.clear(); index = null; },
  };
}

// The reads against Roam's API, with the host's counted `q`. One reader per host, so the months and the page index are
// kept when the panel is closed and opened again.
const roamReaders = new WeakMap();
export function roamLibraryDays(host, opts = {}) {
  const keep = host && typeof host === "object" && !Object.keys(opts).length;
  if (keep && roamReaders.has(host)) return roamReaders.get(host);
  const data = host?.api?.data;
  const reader = createLibraryDays({
    pullMany: typeof data?.pull_many === "function" ? (pattern, eids) => data.pull_many(pattern, eids) : null,
    pull: typeof data?.pull === "function" ? (pattern, eid) => data.pull(pattern, eid) : null,
    q: (query, ...inputs) => host.q(query, ...inputs),
    ...opts,
  });
  if (keep) roamReaders.set(host, reader);
  return reader;
}
