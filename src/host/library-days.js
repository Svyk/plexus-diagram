// R7 L2. The calendar's reads. One read per month shown, in background parts through the shared budget, kept for the
// session: the month's daily pages (whether each exists, its top-level blocks, the first lines), then the pages
// created and the pages last edited on each day, from a page index the first month read builds. A year read gives the
// twelve month bars. Nothing here writes, and nothing runs on hover: the view reads only what a read already left in
// the cache.

import { sharedBgBudget } from "../bg-budget.js";
import { blockKind, isDailyTitle } from "../model/library.js";
import { journalRows } from "../model/journal.js";
import { LCAL_DAY_CAP, daysInMonth } from "../model/library-calendar.js";
import { dailyPageTitle } from "../model/schema.js";

// A daily page by title: its uid and its top-level blocks (uid, text, order).
// `(limit … nil)`: a plain pull stops at 1,000 children.
export const DAY_PULL = "[:block/uid :node/title {(limit :block/children nil) [:block/uid :block/string :block/order]}]";
// R10 Y2: PDF blocks anywhere on the month's daily pages (nested ones too), one query per month read. The string test
// is loose ("pdf"); the reader keeps only real PDF macros below the top level.
export const DAY_PDF_Q = "[:find ?t ?u ?s :in $ [?t ...] :where [?p :node/title ?t] [?b :block/page ?p] [?b :block/string ?s] [(clojure.string/includes? ?s \"pdf\")] [?b :block/uid ?u]]";
// Nested PDFs kept per day.
const DAY_PDFS_CAP = 50;
// Pages created and last edited, by day: one index for the whole graph, built once per session in small parts. A
// range query per month cost 110-125 ms on an 8,129-page graph (one long task each, two per month); the page ids
// take ~8 ms and each 500-page pull ~7 ms, so the index never holds the main thread long and every month after the
// first is a lookup. Measured live in Readwisenotes, 2026-12-09.
export const PAGE_IDS_Q = "[:find [?p ...] :where [?p :node/title]]";
export const PAGE_PULL = "[:block/uid :node/title :create/time :edit/time]";
// A return to the tab reads every page's edit time in chunks (one datalog scan by edit time cost ~60 ms on 8,132
// pages, one long task; 500 edit times pull in ~4 ms) and reads again only the pages whose edit time moved.
export const EDIT_PULL = "[:edit/time]";
export const PAGE_CHUNK = 500;
// The year bars: how many top-level blocks each daily page holds.
export const YEAR_PULL = "[:node/title {(limit :block/children nil) [:db/id]}]";
// Text kept per block row: the panel shows one line.
const ROW_TEXT_MAX = 200;
// Top-level rows kept per day: the day list says how many more the page holds and opens it.
export const DAY_ROWS_CAP = 200;
// The month and year caches keep the most recently read.
export const MONTHS_KEPT = 12;
export const YEARS_KEPT = 3;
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
  // Today's month read `fresh` refreshes the page index (pages edited since) only when it is older than this.
  indexAge = 60_000,
  // Pages read off: no created or edited marks (a graph where the page scan is too slow to run per month).
  pagesOff = () => false,
  // R10 Y2: (titles) → [[title, uid, string], …] PDF blocks anywhere on those pages; null leaves nested PDFs out.
  pdfs = null,
  // The wall clock the index's build and refresh times are kept on (Roam's :edit/time is one too).
  wall = () => Date.now(),
} = {}) {
  const months = new Map();
  const inflight = new Map();
  const years = new Map();
  const yearsInflight = new Map();
  const timings = [];
  // { ids, pos, created: Map<monthKey, Map<day, rows>>, edited: same, pages: Map<eid, { uid, made, edit } | null>,
  // ready, ms, at }. Built once per session; a return to the tab refreshes what changed.
  let index = null;
  // Bumped each time the index is built or refreshed: a cached month filled from an older one is filled again on show.
  let indexVersion = 0;
  let refreshing = null;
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
      const all = journalRows(node);
      const bodies = new Map();
      for (const kid of Array.isArray(node[":block/children"]) ? node[":block/children"] : []) {
        const body = kid?.[":block/string"];
        if (typeof body === "string" && kid?.[":block/uid"]) bodies.set(String(kid[":block/uid"]), body);
      }
      // R10 Y2: a PDF row keeps its whole string, so the day list makes a PDF cell with the right url.
      const rows = all.slice(0, DAY_ROWS_CAP).map((r) => {
        const row = { ...r, text: String(r.text ?? "").slice(0, ROW_TEXT_MAX) };
        const body = bodies.get(r.uid);
        if (body && blockKind(body) === "pdf") row.pdf = body;
        return row;
      });
      entry.exists = true;
      entry.uid = String(node[":block/uid"]);
      entry.count = all.length;
      entry.rows = rows;
      entry.lines = rows.map((r) => r.text).filter((s) => s.trim()).slice(0, 2);
    }
    if (typeof pdfs !== "function") return;
    let found = [];
    try { found = pdfs(titles) || []; } catch { found = []; }
    const dayOf = new Map(titles.map((t, i) => [t, i + 1]));
    for (const rec of Array.isArray(found) ? found : []) {
      const [title, uid, string] = Array.isArray(rec) ? rec : [];
      const entry = out.days[dayOf.get(title)];
      if (!entry || !uid || typeof string !== "string" || blockKind(string) !== "pdf") continue;
      if (entry.rows.some((r) => r.uid === uid)) continue;
      if (!entry.pdfs) entry.pdfs = [];
      if (entry.pdfs.length < DAY_PDFS_CAP && !entry.pdfs.some((p) => p.uid === uid)) entry.pdfs.push({ uid: String(uid), string });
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
  const indexDrop = (map, ms, uid) => {
    const d = new Date(ms);
    const m = map.get(monthKey(d.getFullYear(), d.getMonth()));
    const list = m?.get(d.getDate());
    if (!list) return;
    const rest = list.filter((r) => r.uid !== uid);
    if (rest.length) m.set(d.getDate(), rest);
    else m.delete(d.getDate());
  };
  const newIndex = () => ({ ids: null, pos: 0, created: new Map(), edited: new Map(), pages: new Map(), ready: false, ms: 0, at: wall() });
  // One page into the index. `seen` is the edit time read, which a refresh compares; a daily page or a page with no
  // title is known with nothing listed.
  const indexPage = (ix, eid, node) => {
    if (!node) return;
    const title = node[":node/title"];
    const edit = Number(node[":edit/time"]);
    const seen = Number.isFinite(edit) && edit > 0 ? edit : 0;
    if (typeof title !== "string" || !title || isDailyTitle(title)) { ix.pages.set(eid, { uid: "", made: 0, edit: 0, seen }); return; }
    const uid = String(node[":block/uid"] ?? "");
    const made = Number(node[":create/time"]);
    const rec = { uid, made: Number.isFinite(made) && made > 0 ? made : 0, edit: seen, seen };
    if (rec.made) indexAdd(ix.created, rec.made, { uid, title, ms: rec.made });
    if (rec.edit) indexAdd(ix.edited, rec.edit, { uid, title, ms: rec.edit });
    ix.pages.set(eid, rec);
  };
  const unindexPage = (ix, eid) => {
    const rec = ix.pages.get(eid);
    if (rec) {
      if (rec.made) indexDrop(ix.created, rec.made, rec.uid);
      if (rec.edit) indexDrop(ix.edited, rec.edit, rec.uid);
    }
    ix.pages.delete(eid);
  };
  const pullPages = (eids, pattern = PAGE_PULL) => {
    if (typeof pullMany === "function") {
      try {
        const res = pullMany(pattern, eids);
        if (Array.isArray(res)) return res;
      } catch { /* one at a time below */ }
    }
    return eids.map((e) => {
      try { return typeof pull === "function" ? pull(pattern, e) : null; } catch { return null; }
    });
  };
  // One part of building an index: the page ids first, then PAGE_CHUNK pages per part. True when it is ready.
  const buildStep = (ix) => {
    if (ix.ready) return true;
    const t0 = now();
    if (!ix.ids) {
      let ids = [];
      try { ids = (typeof q === "function" ? q(PAGE_IDS_Q) : []) || []; } catch { ids = []; }
      ix.ids = Array.isArray(ids) ? ids : [];
    } else {
      const chunk = ix.ids.slice(ix.pos, ix.pos + pageChunk);
      ix.pos += chunk.length;
      const res = pullPages(chunk);
      chunk.forEach((eid, i) => indexPage(ix, eid, res[i]));
    }
    if (ix.ids.length <= ix.pos) ix.ready = true;
    ix.ms += now() - t0;
    return ix.ready;
  };
  // The session's first build, run inside the month read that needs it.
  const indexStep = () => {
    if (!index) index = newIndex();
    if (index.ready) return true;
    if (buildStep(index)) indexVersion += 1;
    return index.ready;
  };
  // A page made that day and edited again the same day counts once, as created: the hover counts and the day's
  // sections then agree.
  const fillPages = (year, month, out) => {
    const key = monthKey(year, month);
    for (const entry of Object.values(out.days)) { entry.created = []; entry.createdCount = 0; entry.edited = []; entry.editedCount = 0; }
    out.pagesVersion = indexVersion;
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
    return { year, month, key: monthKey(year, month), days, pages: false, pagesVersion: -1, complete: false, readAt: 0, ms: {} };
  };

  // A cached month filled from an older index is filled again from the current one (a lookup, no read): a page edited
  // since leaves its old day. `readAt` moves so the view paints the day again.
  const refill = (m) => {
    if (!m?.complete || !m.pages || !index?.ready || m.pagesVersion === indexVersion) return m;
    fillPages(m.year, m.month, m);
    m.readAt = Math.max(Date.now(), m.readAt + 1);
    return m;
  };

  // The cached month, or null. Never reads Roam.
  const keepMonth = (key, m) => {
    months.delete(key);
    months.set(key, m);
    while (months.size > MONTHS_KEPT) {
      const oldest = months.keys().next().value;
      if (inflight.has(oldest)) break;
      months.delete(oldest);
    }
    return m;
  };
  const peekMonth = (year, month) => refill(months.get(monthKey(year, month)) || null);

  // The pages edited since the index was built, read again in background parts at normal priority (typing holds them
  // back): the page ids (pages deleted since leave, new pages are read), every page's edit time in chunks, then the
  // pages whose edit time moved. A refresh that cannot be trusted (the page ids cannot be read) builds the index again
  // in full in the same job, and the old index serves the months until the new one is ready.
  const refreshIndex = () => {
    if (refreshing) return refreshing;
    if (!index?.ready) return Promise.resolve(false);
    const ix = index;
    const started = wall();
    let phase = "ids";
    let scan = [];
    let scanPos = 0;
    let changed = [];
    let pos = 0;
    let rebuild = null;
    const promise = new Promise((resolve) => {
      const finish = () => {
        if (rebuild) index = rebuild;
        else ix.at = started;
        indexVersion += 1;
        refreshing = null;
        resolve(true);
      };
      const step = () => {
        const t0 = now();
        if (rebuild) {
          if (buildStep(rebuild)) phase = "done";
        } else if (phase === "ids") {
          let ids = null;
          try { ids = typeof q === "function" ? q(PAGE_IDS_Q) : null; } catch { ids = null; }
          if (!Array.isArray(ids)) rebuild = newIndex();
          else {
            const live = new Set(ids);
            for (const eid of [...ix.pages.keys()]) if (!live.has(eid)) unindexPage(ix, eid);
            for (const eid of ids) (ix.pages.has(eid) ? scan : changed).push(eid);
            phase = scan.length ? "scan" : changed.length ? "pull" : "done";
          }
        } else if (phase === "scan") {
          const chunk = scan.slice(scanPos, scanPos + pageChunk);
          scanPos += chunk.length;
          const res = pullPages(chunk, EDIT_PULL);
          chunk.forEach((eid, i) => {
            const edit = Number(res[i]?.[":edit/time"]);
            if (!res[i] || (Number.isFinite(edit) && edit > 0 ? edit : 0) !== ix.pages.get(eid)?.seen) changed.push(eid);
          });
          if (scanPos >= scan.length) phase = changed.length ? "pull" : "done";
        } else {
          const chunk = changed.slice(pos, pos + pageChunk);
          pos += chunk.length;
          const res = pullPages(chunk);
          chunk.forEach((eid, i) => { unindexPage(ix, eid); indexPage(ix, eid, res[i]); });
          if (pos >= changed.length) phase = "done";
        }
        ix.ms += now() - t0;
        note({ key: "index", part: rebuild ? "index" : "refresh", ms: Math.round((now() - t0) * 10) / 10 });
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
      }, { direct: true, label: "calendar-index-refresh" });
    });
    if (phase !== "done") refreshing = promise;
    return promise;
  };

  // The month, from the cache unless `fresh` (today's month when the tab is shown again). Parts: the daily pages, the
  // page index while it is not built yet (shared by every month), then the month's created and edited pages, each
  // timed. `onPart(data)` sees the month after the days and after the pages, so the marks fill in as they land.
  const readMonth = (year, month, { fresh = false, onPart = null } = {}) => {
    const key = monthKey(year, month);
    if (!fresh && months.get(key)?.complete) return Promise.resolve(keepMonth(key, refill(months.get(key))));
    if (inflight.has(key)) return inflight.get(key);
    const out = emptyMonth(year, month);
    const skipPages = (() => { try { return pagesOff() === true; } catch { return false; } })();
    // Today's month read again: the month fills from the index it has now, and pages edited since it was built are
    // read again in the background; when they land, the month fills again and `onPart` paints it.
    const stale = fresh && !skipPages && index?.ready && wall() - index.at >= indexAge;
    const promise = new Promise((resolve) => {
      let phase = "days";
      const finish = () => {
        out.complete = true;
        out.pages = !skipPages;
        out.readAt = Date.now();
        keepMonth(key, out);
        inflight.delete(key);
        if (!stale) { resolve(out); return; }
        refreshIndex().then(() => {
          refill(months.get(key) === out ? out : null);
          try { onPart?.(out); } catch { /* the view is gone */ }
          resolve(out);
        }, () => resolve(out));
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
    if (!fresh && years.has(year)) { const y = years.get(year); years.delete(year); years.set(year, y); return Promise.resolve(y); }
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
        years.delete(year);
        years.set(year, out);
        while (years.size > YEARS_KEPT) years.delete(years.keys().next().value);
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
    forget() { months.clear(); years.clear(); index = null; refreshing = null; },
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
    pdfs: typeof host?.q === "function" ? (titles) => host.q(DAY_PDF_Q, titles) : null,
    ...opts,
  });
  if (keep) roamReaders.set(host, reader);
  return reader;
}
