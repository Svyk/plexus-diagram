// R8 M1-a: the counts on the map follow the graph while the map stays open. No pull watch and no query: a pass reads
// the edit stamp of each page that holds a drawn tile (one pull_many), and counts again, one read per budget part, only
// the drawn boards whose page took a write since the last look. Passes run RECOUNT_EVERY_MS apart through the shared
// background budget, never while the map is hidden, the window is not visible, a gesture runs or the search is typed in
// (`ready()`), and stop when the map closes. `kick(ms)` brings the next pass forward (the map's own writes, focus).
// R10 Y3-3 (review N5): `budget` may be a function, read at each pass; null there (speed flag bgBudget off) runs the
// pass's parts in one plain idle callback (`idle(fn) -> cancel`), as the board's other background work does then.
export const RECOUNT_EVERY_MS = 3000;
// A pass looks at this many drawn boards at most (the view lists the nearest first).
export const RECOUNT_MAX = 240;

export function createAtlasRecount({
  index,
  budget,
  later = (fn, ms) => setTimeout(fn, ms),
  cancel = (id) => clearTimeout(id),
  drawn = () => [],
  ready = () => true,
  everyMs = RECOUNT_EVERY_MS,
  idle = (fn) => {
    const ric = globalThis.requestIdleCallback;
    if (typeof ric === "function") {
      const id = ric(fn, { timeout: 2000 });
      return () => { try { globalThis.cancelIdleCallback?.(id); } catch { /* gone */ } };
    }
    const id = setTimeout(() => fn({ timeRemaining: () => 12, didTimeout: true }), 0);
    return () => clearTimeout(id);
  },
} = {}) {
  let running = false;
  let timer = null;
  let dueAt = Infinity;
  let job = null;
  let again = false;
  // uid -> { entry: the entry's pageStamp when taken, stamp: the page stamp its count was read at }
  const seen = new Map();
  const stats = { passes: 0, deferred: 0, stampReads: 0, recounts: 0, lastPassMs: 0 };
  const clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

  const arm = (ms) => {
    if (!running) return;
    const at = clock() + Math.max(0, ms);
    if (timer != null && at >= dueAt) return;
    if (timer != null) cancel(timer);
    dueAt = at;
    timer = later(() => { timer = null; dueAt = Infinity; pass(); }, Math.max(0, ms));
  };

  // The drawn boards whose page stamp moved since their count was read, in the order given.
  function changedOf(uids) {
    const entries = [];
    const pages = new Set();
    for (const uid of uids) {
      const e = index.get?.(uid);
      if (!e || !e.pageUid || e.gone) continue;
      entries.push(e);
      pages.add(e.pageUid);
    }
    if (!entries.length) return [];
    stats.stampReads += 1;
    const now = index.pageStamps?.([...pages]) || new Map();
    const out = [];
    for (const e of entries) {
      const live = now.get(e.pageUid);
      if (!live) continue;
      let rec = seen.get(e.uid);
      if (!rec || rec.entry !== (e.pageStamp ?? null)) {
        rec = { entry: e.pageStamp ?? null, stamp: e.pageStamp ?? null };
        seen.set(e.uid, rec);
      }
      if (rec.stamp === live) continue;
      out.push({ uid: e.uid, rec, live });
    }
    return out;
  }

  function pass() {
    if (!running) return;
    if (job) { again = true; return; }
    if (!ready()) {
      stats.deferred += 1;
      arm(everyMs);
      return;
    }
    let queue = null;
    let step = null;
    let cur = null;
    let t0 = 0;
    const finish = () => {
      job = null;
      stats.passes += 1;
      stats.lastPassMs = Math.round((clock() - t0) * 10) / 10;
      const soon = again;
      again = false;
      arm(soon ? 0 : everyMs);
    };
    const part = () => {
      if (!running) return true;
      // Hidden or a gesture began: this pass ends; the boards not counted yet stay changed for the next one.
      if (!ready()) { stats.deferred += 1; job = null; arm(everyMs); return true; }
      if (queue === null) {
        t0 = clock();
        const list = [...new Set((drawn() || []).filter((u) => typeof u === "string" && u))].slice(0, RECOUNT_MAX);
        queue = changedOf(list);
        if (!queue.length) { finish(); return true; }
        return false;
      }
      if (!step) {
        cur = queue.shift();
        if (!cur) { finish(); return true; }
        step = index.recount?.(cur.uid) || null;
        if (step) stats.recounts += 1;
        else cur.rec.stamp = cur.live;
        return false;
      }
      if (step() === true) {
        step = null;
        cur.rec.stamp = cur.live;
      }
      return false;
    };
    // A budget that runs the first part at once (tests) may finish the pass before run() returns.
    const token = {};
    job = token;
    let b = null;
    try { b = typeof budget === "function" ? budget() : budget; } catch { b = null; }
    // part() ends the pass itself (closed, deferred or done), so the plain path runs it to the end in one callback.
    const stopJob = b && typeof b.run === "function"
      ? b.run(part, { label: "atlas-recount", timeout: 2000 })
      : idle(() => { while (part() !== true); });
    if (job === token) job = typeof stopJob === "function" ? stopJob : token;
  }

  return {
    start() {
      if (running) return;
      running = true;
      arm(everyMs);
    },
    stop() {
      running = false;
      if (timer != null) cancel(timer);
      timer = null;
      dueAt = Infinity;
      const j = job;
      job = null;
      if (typeof j === "function") { try { j(); } catch { /* gone */ } }
    },
    // The next pass in `ms` (sooner only: a pass already due earlier keeps its time). A pass in flight is not doubled.
    kick(ms = 0) { arm(ms); },
    running: () => running,
    stats: () => ({ ...stats, pending: timer != null, inPass: Boolean(job) }),
  };
}
