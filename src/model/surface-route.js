// R6 F1b S2/S3: the surface's history and its memory across a reload. Pure: history, the hash and both storages are
// passed in. Start code: popstate has to be answered before any board view is built.
//
// A board opened from Plexus (a map tile, the finder, the switcher, a crumb, a card's Open) shows on a full-screen
// surface over the page on screen, and Roam's route does not move. Each surface entry is a history entry with the
// unchanged URL (history.pushState does not move Roam's router; the Atlas relies on the same fact) whose state is
// { pxdSurface: { uids, depth, hash } }: `uids` the trail shown (root first), `depth` the count of surface entries
// from the entry beneath the first one, `hash` the route it sits on. Entries describe themselves, so a Back or Forward
// onto one (from this page load or from before a reload) reopens or steps the surface to that trail.
//
// D2: the open surface is also kept in sessionStorage and in one localStorage record { uid, uids, hash, t }. A reload
// reopens it from sessionStorage; the localStorage record is used only when sessionStorage has none and the record's
// hash is the hash on screen (a new window on the same page) and it is under a day old. Closing clears both. A Back or Forward onto a surface
// entry is remembered by the caller once the surface opens.

export const SURFACE_STATE_KEY = "pxdSurface";
export const SURFACE_SESSION_KEY = "plexus-diagram:surface";
export const surfaceLocalKey = (graph) => `plexus-diagram:surface:${graph || "unknown"}`;
// close() goes back by the depth; a go(-n) past the start fires no popstate, so this long without one ends the wait.
export const SURFACE_BACK_GUARD_MS = 400;
// Q1-R 9: a localStorage record (another window, a later day) older than this is not reopened.
export const SURFACE_LOCAL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const plain = (state) => (state && typeof state === "object" && !Array.isArray(state) ? state : null);
const cleanUids = (uids) => (Array.isArray(uids) ? uids.filter((u) => typeof u === "string" && u) : []);

// The surface entry in `state`, or null. Any page load's entry counts: it carries everything it needs.
export function surfaceEntryOf(state) {
  const m = plain(plain(state)?.[SURFACE_STATE_KEY]);
  if (!m) return null;
  const uids = cleanUids(m.uids);
  if (!uids.length || typeof m.hash !== "string") return null;
  const depth = Number.isInteger(m.depth) && m.depth >= 1 ? m.depth : 1;
  return { uids, depth, hash: m.hash };
}

const atlasEntry = (state) => plain(state)?.pxdAtlas != null;

export function createSurfaceRoute({
  history = globalThis.history,
  href = () => globalThis.location?.href ?? "",
  hash = () => globalThis.location?.hash ?? "",
  session = null,
  local = null,
  graph = () => "",
  now = () => Date.now(),
  later = (fn, ms) => {
    const id = setTimeout(fn, ms);
    try { id?.unref?.(); } catch { /* a fake timer has no unref */ }
    return () => clearTimeout(id);
  },
} = {}) {
  let closing = false;
  let guard = null;
  const put = (kind, state) => {
    const url = href();
    if (url) history[kind](state, "", url);
    else history[kind](state, "");
  };
  const call = (fn) => {
    try { fn(); return true; } catch { return false; }
  };
  const here = () => {
    const e = surfaceEntryOf(history?.state);
    return e && e.hash === hash() ? e : null;
  };
  const stateFor = (uids, depth) => ({ [SURFACE_STATE_KEY]: { uids: cleanUids(uids), depth, hash: hash() } });
  const cancelGuard = () => {
    const g = guard;
    guard = null;
    if (typeof g === "function") { try { g(); } catch { /* timer gone */ } }
  };

  function remember(uids) {
    const list = cleanUids(uids);
    if (!list.length) return;
    const rec = JSON.stringify({ uid: list[list.length - 1], uids: list, hash: hash(), t: now() });
    try { session?.setItem?.(SURFACE_SESSION_KEY, rec); } catch { /* storage is a convenience */ }
    try { local?.setItem?.(surfaceLocalKey(graph()), rec); } catch { /* storage is a convenience */ }
  }
  function forget() {
    try { session?.removeItem?.(SURFACE_SESSION_KEY); } catch { /* storage */ }
    try { local?.removeItem?.(surfaceLocalKey(graph())); } catch { /* storage */ }
  }
  const parse = (raw) => {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const v = JSON.parse(raw);
      const uids = cleanUids(v?.uids?.length ? v.uids : [v?.uid]);
      return uids.length && typeof v.hash === "string" ? { uids, hash: v.hash, t: Number(v.t) } : null;
    } catch { return null; }
  };

  // The surface to reopen after a reload: the session record, else the local record, each only on its own hash.
  function restore() {
    let raw = null;
    try { raw = session?.getItem?.(SURFACE_SESSION_KEY) ?? null; } catch { raw = null; }
    const fromSession = parse(raw);
    if (fromSession) return fromSession.hash === hash() ? fromSession.uids : null;
    try { raw = local?.getItem?.(surfaceLocalKey(graph())) ?? null; } catch { raw = null; }
    const fromLocal = parse(raw);
    if (!fromLocal || fromLocal.hash !== hash()) return null;
    const age = now() - fromLocal.t;
    return Number.isFinite(age) && age <= SURFACE_LOCAL_MAX_AGE_MS ? fromLocal.uids : null;
  }

  // A surface opens: one entry on top of the one on screen (an Atlas level, a page, a board's own route). A restore
  // whose entry is already on screen keeps it.
  function open(uids) {
    if (!history || !cleanUids(uids).length) return false;
    cancelGuard();
    closing = false;
    const cur = here();
    const ok = cur
      ? call(() => put("replaceState", stateFor(uids, cur.depth)))
      : call(() => put("pushState", stateFor(uids, 1)));
    remember(uids);
    return ok;
  }

  // A dive, a crumb, a switcher jump on the open surface: one more entry.
  function push(uids) {
    if (!history || !cleanUids(uids).length) return false;
    const cur = here();
    const ok = call(() => put("pushState", stateFor(uids, (cur?.depth || 0) + 1)));
    remember(uids);
    return ok;
  }

  // The entry on screen shows another trail (a rename, a nested board moved): no new entry.
  function replace(uids) {
    const cur = here();
    if (!history || !cur || !cleanUids(uids).length) return false;
    remember(uids);
    return call(() => put("replaceState", stateFor(uids, cur.depth)));
  }

  // Close: back past every surface entry to the one beneath. Without one on screen (a route change already left), only
  // the memory goes.
  function close() {
    forget();
    const cur = here();
    if (!cur || !history) return false;
    closing = true;
    cancelGuard();
    guard = later(() => {
      guard = null;
      if (!closing) return;
      closing = false;
      // No popstate came: the go was past the start. The entry on screen stops being a surface entry.
      const st = history.state;
      if (surfaceEntryOf(st)) {
        const rest = { ...plain(st) };
        delete rest[SURFACE_STATE_KEY];
        call(() => put("replaceState", Object.keys(rest).length ? rest : null));
      }
    }, SURFACE_BACK_GUARD_MS);
    if (typeof history.go === "function" ? call(() => history.go(-cur.depth)) : call(() => history.back())) return true;
    cancelGuard();
    closing = false;
    return false;
  }

  // Every popstate. { kind: "surface", uids } landed on a surface entry on this hash; "atlas" on an Atlas entry (the
  // map shows over the surface, which stays); "closed" the landing of our own close; else "other".
  function popstate(event) {
    const state = event?.state;
    const e = surfaceEntryOf(state);
    const onHash = Boolean(e && e.hash === hash());
    if (closing) {
      closing = false;
      cancelGuard();
      // The close landed on another surface entry (the depth drifted): it stops being one, so it never reopens a ghost.
      if (onHash) {
        const rest = { ...plain(state) };
        delete rest[SURFACE_STATE_KEY];
        call(() => put("replaceState", Object.keys(rest).length ? rest : null));
      }
      return { kind: "closed" };
    }
    // Q1-R 8: not remembered here. The caller may refuse the landing (the quiet window after a leave, a gone board);
    // it calls remember() once the surface really opens, so a refused landing never re-arms the reload restore.
    if (onHash) return { kind: "surface", uids: e.uids };
    if (atlasEntry(state)) return { kind: "atlas" };
    forget();
    return { kind: "other" };
  }

  return {
    open,
    push,
    replace,
    close,
    popstate,
    restore,
    remember,
    forget,
    here,
    closing: () => closing,
    dispose() {
      cancelGuard();
      closing = false;
    },
  };
}
