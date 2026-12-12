// R8 LB-a: PDF covers in the library. A PDF cell in view shows the cover the board's PDF cards use (same cache, same
// key). A cached cover paints at once; a missing one is made by the board's own cover code (`source.make`), only for
// cells in view, one PDF at a time, through the shared background budget, after the panel has been still for a moment,
// never during a board gesture, at most LIB_COVER_CAP per panel opening. A cell that leaves view before its turn loses
// it; a read already started finishes and warms the cache. A PDF whose cover could not be made is not tried again this
// session (R10 Y2: tried again after 30 s, then 2 min). Only URLs the source allows (files in Roam's own storage for this graph) are made. Nothing here writes to
// the graph.

export const LIB_COVER_CAP = 12;
export const LIB_COVER_STILL_MS = 600;
export const LIB_COVER_BUSY_MS = 800;
export const LIB_COVER_BUSY_MAX = 5;
export const COVER_CLASS = "pxd-panel__cell-cover";
export const COVERED_CLASS = "pxd-panel__row--covered";

// R8 LB-d6: the board keeps the cover images the library painted this session (data URLs) in a bounded map: at most
// LIB_COVER_SRC_MAX, the least recently read dropped first. A dropped one is read again from the cover cache.
export const LIB_COVER_SRC_MAX = 100;
export function createCoverSrcCache(max = LIB_COVER_SRC_MAX) {
  const map = new Map();
  return {
    has: (key) => map.has(key),
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > max) map.delete(map.keys().next().value);
    },
    clear: () => map.clear(),
    get size() { return map.size; },
  };
}

// R10 Y2: a PDF whose cover could not be made (a moment offline, a read that broke) is tried again after these waits,
// then left alone for the session. url → { n: failures, at: time of the last }.
export const LIB_COVER_RETRY_MS = [30_000, 120_000];
const failures = new Map();
const failed = {
  add(url, at = Date.now()) { const prev = failures.get(url); failures.set(url, { n: (prev?.n || 0) + 1, at }); },
  // Not to be tried now: past its last retry, or still inside its wait.
  has(url, at = Date.now()) {
    const rec = failures.get(url);
    if (!rec) return false;
    if (rec.n > LIB_COVER_RETRY_MS.length) return true;
    return at - rec.at < LIB_COVER_RETRY_MS[rec.n - 1];
  },
  // When a URL inside its wait may be tried again (Infinity when it never will).
  dueAt(url) {
    const rec = failures.get(url);
    if (!rec) return 0;
    if (rec.n > LIB_COVER_RETRY_MS.length) return Infinity;
    return rec.at + LIB_COVER_RETRY_MS[rec.n - 1];
  },
  delete: (url) => failures.delete(url),
  clear: () => failures.clear(),
  get size() { return failures.size; },
};
export function libraryCoverFailures() { return failed; }
export function resetLibraryCoverFailures() { failed.clear(); }

export function createLibraryCovers({
  doc = globalThis.document,
  source = null,
  budget = null,
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  now = () => Date.now(),
  motion = () => true,
  cap = LIB_COVER_CAP,
  stillMs = LIB_COVER_STILL_MS,
} = {}) {
  const win = doc?.defaultView || globalThis;
  const observers = new Map();
  const visible = new Set();
  const queue = [];
  const specs = new WeakMap();
  let made = 0;
  let running = false;
  let lastActivity = -Infinity;
  let waitOff = null;
  let idleOff = null;
  let disposed = false;
  let stopped = false;
  let freeOff = null;
  // R8 LB-d4: busy answers per URL this panel opening, the time a cell may be tried again, and the board-busy streak.
  const busyTries = new Map();
  const dueAt = new WeakMap();
  let busyStreak = 0;
  const givenUp = (url) => (busyTries.get(url) || 0) >= LIB_COVER_BUSY_MAX;

  const specOf = (cell) => specs.get(cell) || null;
  // R8 LB-d3: a URL the source does not allow (not this graph's own upload) is painted from the cache only.
  const allowed = (url) => {
    if (typeof source?.allow !== "function") return true;
    try { return source.allow(url) === true; } catch { return false; }
  };
  const hasCover = (cell) => Boolean(cell?.querySelector?.(`.${COVER_CLASS}`));
  const live = (cell) => Boolean(cell) && cell.isConnected !== false && visible.has(cell);

  const paint = (cell, src) => {
    if (!cell || !src || hasCover(cell)) return false;
    const body = cell.querySelector?.(".pxd-panel__cell-body");
    if (!body) return false;
    const img = doc.createElement("img");
    img.className = COVER_CLASS;
    img.setAttribute("alt", "");
    img.setAttribute("aria-hidden", "true");
    img.setAttribute("decoding", "async");
    img.setAttribute("draggable", "false");
    img.draggable = false;
    let eased = false;
    try { eased = motion() === true; } catch { eased = false; }
    if (eased) {
      const show = () => img.classList.add(`${COVER_CLASS}--in`);
      img.addEventListener?.("load", show, { once: true });
      img.addEventListener?.("error", show, { once: true });
    } else img.classList.add(`${COVER_CLASS}--in`, `${COVER_CLASS}--still`);
    img.setAttribute("src", src);
    body.insertBefore(img, body.firstChild || null);
    cell.classList.add(COVERED_CLASS);
    return true;
  };
  const paintUrl = (url, src) => {
    for (const cell of visible) if (specOf(cell)?.url === url) paint(cell, src);
  };

  const unqueue = (cell) => {
    const i = queue.indexOf(cell);
    if (i >= 0) queue.splice(i, 1);
  };
  const clearWait = () => {
    if (waitOff) { try { waitOff(); } catch { /* gone */ } waitOff = null; }
    if (idleOff) { try { idleOff(); } catch { /* gone */ } idleOff = null; }
    dropFree();
  };

  // The first cell that is due; a cell still waiting after a busy answer keeps its place and does not hold the rest.
  const next = () => {
    const t = now();
    let wait = Infinity;
    for (let i = 0; i < queue.length;) {
      const cell = queue[i];
      const spec = specOf(cell);
      if (!spec || !live(cell) || hasCover(cell) || failed.dueAt(spec.url) === Infinity || givenUp(spec.url)) { queue.splice(i, 1); continue; }
      const retryAt = failed.dueAt(spec.url);
      if (retryAt > t) { wait = Math.min(wait, retryAt - t); i += 1; continue; }
      const due = dueAt.get(cell) || 0;
      if (due > t) { wait = Math.min(wait, due - t); i += 1; continue; }
      queue.splice(i, 1);
      return { cell, wait: 0 };
    }
    return { cell: null, wait };
  };

  const start = () => {
    idleOff = null;
    if (disposed || stopped || running || made >= cap || !queue.length) return;
    const quiet = now() - lastActivity;
    if (quiet < stillMs) { pump(); return; }
    let busy = false;
    try { busy = source?.busy?.() === true; } catch { busy = false; }
    if (busy) {
      // A busy board (gesture, its own warm, the setting off): look again later, less often the longer it lasts.
      // R10 Y2: a source that says when it is free (a gesture ended) starts the queue then.
      busyStreak += 1;
      waitOff = later(() => { waitOff = null; dropFree(); pump(); }, LIB_COVER_BUSY_MS * 2 ** Math.min(busyStreak - 1, 3));
      armFree();
      return;
    }
    busyStreak = 0;
    dropFree();
    const { cell, wait } = next();
    if (!cell) {
      if (Number.isFinite(wait)) waitOff = later(() => { waitOff = null; pump(); }, wait);
      return;
    }
    const spec = specOf(cell);
    made += 1;
    running = true;
    let job = null;
    try { job = source?.make?.(spec.url, spec.string); } catch { job = null; }
    Promise.resolve(job).then((res) => {
      running = false;
      if (disposed) return;
      if (res && res.busy === true) {
        // Not an answer: the try is given back. The first time the cell keeps its place; after that it goes to the
        // back with a growing wait, and after LIB_COVER_BUSY_MAX busy answers it is left alone for this opening.
        made = Math.max(0, made - 1);
        const n = (busyTries.get(spec.url) || 0) + 1;
        busyTries.set(spec.url, n);
        if (n < LIB_COVER_BUSY_MAX && live(cell) && !queue.includes(cell)) {
          dueAt.set(cell, now() + LIB_COVER_BUSY_MS * 2 ** (n - 1));
          if (n < 2) queue.unshift(cell);
          else queue.push(cell);
        }
        pump();
        return;
      }
      if (res && typeof res.src === "string" && res.src) { failed.delete(spec.url); paintUrl(spec.url, res.src); } else retryLater(cell, spec);
      pump();
    }, () => {
      running = false;
      if (disposed) return;
      retryLater(cell, spec);
      pump();
    });
  };
  // R10 Y2: a failure waits its turn to be tried again; the try is given back, so a retry does not eat the cap.
  const retryLater = (cell, spec) => {
    failed.add(spec.url, now());
    if (failed.dueAt(spec.url) === Infinity) return;
    made = Math.max(0, made - 1);
    if (live(cell) && !queue.includes(cell)) queue.push(cell);
  };
  function armFree() {
    if (freeOff || typeof source?.onFree !== "function") return;
    try {
      const off = source.onFree(() => {
        dropFree();
        if (disposed || stopped) return;
        if (waitOff) { try { waitOff(); } catch { /* gone */ } waitOff = null; }
        busyStreak = 0;
        pump();
      });
      freeOff = typeof off === "function" ? off : null;
    } catch { freeOff = null; }
  }
  function dropFree() {
    if (!freeOff) return;
    const off = freeOff;
    freeOff = null;
    try { off(); } catch { /* gone */ }
  }

  function pump() {
    if (disposed || stopped || running || made >= cap || !queue.length || waitOff || idleOff) return;
    const wait = Math.max(0, stillMs - (now() - lastActivity));
    if (wait > 0) {
      waitOff = later(() => { waitOff = null; pump(); }, wait);
      return;
    }
    if (budget && typeof budget.idle === "function") {
      idleOff = budget.idle(() => start(), { label: "library-cover", quiet: stillMs, direct: true, view: true });
    } else start();
  }

  const seen = (cell) => {
    const spec = specOf(cell);
    if (!spec || hasCover(cell)) return;
    let peek = null;
    try { peek = source?.peek?.(spec.url, spec.string); } catch { peek = null; }
    Promise.resolve(peek).then((src) => {
      if (disposed || cell.isConnected === false) return;
      if (typeof src === "string" && src) { paint(cell, src); return; }
      if (!allowed(spec.url)) return;
      if (!live(cell) || failed.dueAt(spec.url) === Infinity || givenUp(spec.url) || queue.includes(cell) || hasCover(cell)) return;
      queue.push(cell);
      pump();
    }, () => {});
  };

  const observerFor = (root) => {
    let io = observers.get(root);
    if (io) return io;
    const Ctor = win?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof Ctor !== "function") return null;
    io = new Ctor((entries) => {
      for (const e of entries) {
        const cell = e.target;
        if (e.isIntersecting) {
          if (visible.has(cell)) continue;
          visible.add(cell);
          seen(cell);
        } else {
          visible.delete(cell);
          unqueue(cell);
        }
      }
    }, { root, rootMargin: "0px", threshold: 0 });
    observers.set(root, io);
    return io;
  };

  return {
    // A PDF cell in Cards view. `root` is the list that scrolls (the library's results or a day list).
    watch(cell, { url = "", string = "", root = null } = {}) {
      if (disposed || !cell || !url || hasCover(cell)) return;
      specs.set(cell, { url, string });
      stopped = false;
      const io = observerFor(root);
      if (io) io.observe(cell);
    },
    // Typing, scrolling or a drag: the panel is not still.
    note() {
      lastActivity = now();
    },
    // A new panel opening: a fresh cap.
    reset() {
      made = 0;
      stopped = false;
      busyTries.clear();
      busyStreak = 0;
    },
    // The panel closed or the results were replaced: queued turns are dropped, a started read finishes.
    stop() {
      stopped = true;
      queue.length = 0;
      visible.clear();
      clearWait();
      for (const io of observers.values()) { try { io.disconnect?.(); } catch { /* gone */ } }
      observers.clear();
    },
    stats: () => ({ made, queued: queue.length, running, visible: visible.size, busy: busyTries.size }),
    dispose() {
      disposed = true;
      queue.length = 0;
      visible.clear();
      clearWait();
      for (const io of observers.values()) { try { io.disconnect?.(); } catch { /* gone */ } }
      observers.clear();
    },
  };
}
