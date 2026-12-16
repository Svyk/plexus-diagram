// The Atlas's history rules (docs/spec-plexus-atlas.md section 5, "Opening and coming back", steps 1 to 10). Pure: the
// history object, the clock, the timer and every effect are passed in, so each event order the spec measured is a
// unit test. Start code: it must answer popstate and hashchange before the Atlas has ever been built.
//
// The Atlas state is { pxdAtlas: token, level, depth }, the token made once per page load (levels:
// docs/spec-plexus-levels.md section 6). `level` is the page title shown (null: All diagrams); `depth` counts Atlas
// entries from the Roam entry underneath, 1 for the entry open() pushes. Neither is copied here: both are read from
// history.state. history.pushState with the unchanged URL does not move Roam's router; Back to that entry fires
// popstate with the state, Roam's own navigations fire popstate(null) and then hashchange.

export const ATLAS_STATE_KEY = "pxdAtlas";
export const COVER_MS = 1500;
// Level entries past this depth replace the top one (the browser keeps 50 entries).
export const ATLAS_MAX_DEPTH = 32;
// close() goes back by the depth; a go(-n) past the start fires no popstate, so this long without one ends the wait.
export const BACK_GUARD_MS = 400;
// A close that lands on another Atlas entry (the depth had drifted) goes back again at most this many times.
export const DRIFT_TRIES = 4;
// NAV-1: how long a dismiss keeps going back past Atlas entries it lands on.
export const DISMISS_MS = 1500;

const stateToken = (state) => (state && typeof state === "object" ? state[ATLAS_STATE_KEY] ?? null : null);
const levelOf = (state) => (state && typeof state === "object" && typeof state.level === "string" && state.level ? state.level : null);
const depthOf = (state) => (state && typeof state === "object" && Number.isInteger(state.depth) && state.depth >= 1 ? state.depth : 1);
const asLevel = (level) => (typeof level === "string" && level ? level : null);

export function makeAtlasToken(rand = Math.random, now = Date.now) {
  return `${now().toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`;
}

export function createAtlasRoute({
  history,
  href = () => globalThis.location?.href ?? "",
  hash = () => globalThis.location?.hash ?? "",
  now = () => Date.now(),
  token = makeAtlasToken(),
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  coverMs = COVER_MS,
  // Effects. show({ focusUid, tileUid, back, level, ...hints }) paints the Atlas at that level; hide({ fade }) hides it
  // (a no-op when closed);
  // zoom(uid) → Promise that resolves when the tile fills the view; navigate(uid) opens the board through Roam.
  show: showEffect = () => {},
  hide: hideEffect = () => {},
  zoom = () => Promise.resolve(),
  navigate = () => {},
  // Whether the Atlas is on screen now; defaults to what this route last did (show or hide).
  isShowing = null,
} = {}) {
  let cover = null; // { uid, until, cancel }
  let pendingBack = false; // our history.go(-depth) is in flight
  let reopen = false; // open() ran while that back was in flight: push our entry again when it lands
  let reopenLevel = null; // the level that entry gets
  let reopenFocus = null; // the focusUid of that open
  let backGuard = null; // cancels the BACK_GUARD_MS timer
  let driftTries = 0;
  let showing = false; // the route showed the Atlas and has not hidden it since
  let lastHash = hash();
  let lastTile = null;
  let disposed = false;
  let dismissUntil = 0; // NAV-1: dismiss() is going back past every Atlas entry until then

  const show = (opts) => { showing = true; showEffect(opts); };
  const hide = (opts) => { showing = false; hideEffect(opts); };
  const mine = () => stateToken(history?.state) === token;
  const entry = (level, depth) => ({ [ATLAS_STATE_KEY]: token, level, depth });
  const level = () => (mine() ? levelOf(history.state) : null);
  const depth = () => (mine() ? depthOf(history.state) : 0);
  const cancelGuard = () => {
    const g = backGuard;
    backGuard = null;
    if (typeof g === "function") { try { g(); } catch { /* timer gone */ } }
  };
  // Back by `n` entries with pendingBack set. When no popstate comes (the go was past the start), the guard ends the
  // wait: the entry stops being ours, or, when an open() came meanwhile, it carries that open's level.
  const goBack = (n) => {
    pendingBack = true;
    cancelGuard();
    backGuard = later(() => {
      backGuard = null;
      if (!pendingBack || disposed) return;
      pendingBack = false;
      driftTries = 0;
      const again = reopen;
      reopen = false;
      try {
        if (again) history.replaceState(entry(reopenLevel, depth() || 1), "", href());
        else history.replaceState(null, "", href());
      } catch { /* history */ }
      reopenLevel = null;
      reopenFocus = null;
    }, BACK_GUARD_MS);
    if (typeof history.go === "function") history.go(-n);
    else history.back();
  };
  const coverLive = () => Boolean(cover && now() < cover.until);
  const cancelCover = () => {
    if (!cover) return;
    try { cover.cancel?.(); } catch { /* timer gone */ }
    cover = null;
  };
  const endCover = (c, fade) => {
    if (cover !== c) return;
    cancelCover();
    hide({ fade });
  };

  // Step 1. A reload leaves the Atlas state on the entry; the Atlas never opens by itself.
  function load() {
    if (stateToken(history?.state) != null) history.replaceState(null, "", href());
    lastHash = hash();
  }

  // Step 2. `level` (a page title, or null for All diagrams) is where the Atlas opens.
  function open(opts = {}) {
    if (disposed) return;
    const lvl = asLevel(opts?.level);
    cancelCover();
    lastTile = null;
    show({ ...opts, level: lvl });
    lastHash = hash();
    // close() went back and the browser has not delivered that popstate yet: mine() still reads the entry being left.
    // The landing popstate pushes our entry again (D2), with this level.
    if (pendingBack) {
      reopen = true;
      reopenLevel = lvl;
      reopenFocus = opts?.focusUid || null;
      return;
    }
    // Our entry already (leave() hid the Atlas and its navigation did not happen): the same depth, the new level.
    if (!mine()) history.pushState(entry(lvl, 1), "", href());
    else if (level() !== lvl) history.replaceState(entry(lvl, depth()), "", href());
  }

  // Enter a level, a crumb, Esc up: one new entry (a new visit, as in a file browser), then the show effect, in the
  // same call. A no-op at the level shown. At ATLAS_MAX_DEPTH the top entry is replaced instead.
  function setLevel(next, hints = {}) {
    if (disposed) return;
    const lvl = asLevel(next);
    if (pendingBack) {
      // A close is in flight: history is left alone; the landing popstate gives the reopened entry this level.
      reopenLevel = lvl;
      reopenFocus = null;
      if (reopen) show({ ...hints, level: lvl });
      return;
    }
    if (!mine()) {
      open({ ...hints, level: lvl });
      return;
    }
    if (level() === lvl) return;
    lastTile = null;
    const d = depth();
    if (d >= ATLAS_MAX_DEPTH) history.replaceState(entry(lvl, d), "", href());
    else history.pushState(entry(lvl, d + 1), "", href());
    lastHash = hash();
    show({ ...hints, level: lvl });
  }

  // Step 7. Esc, the close button, the sidebar entry or the toolbar button again.
  function close() {
    cancelCover();
    lastTile = null;
    hide({});
    if (pendingBack) {
      reopen = false; // the back already in flight is the close
      reopenLevel = null;
      reopenFocus = null;
      return;
    }
    if (mine()) {
      driftTries = 0;
      goBack(depth());
    }
  }

  // NAV-1: the route on screen was asked for again (model/nav-guard.js). The Atlas closes as close() does, and while
  // the dismiss lasts every landing on one of its entries (one under a surface entry too) goes back past it instead of
  // showing the Atlas. dismiss(false) ends it.
  function dismiss(on = true) {
    if (!on) { dismissUntil = 0; return; }
    dismissUntil = now() + DISMISS_MS;
    close();
  }

  // Step 3. `skipNavigate` is step 10: the event only opened or closed the Atlas on the same hash.
  function popstate(event) {
    const h = hash();
    const sameHash = h === lastHash;
    lastHash = h;
    const ours = pendingBack;
    pendingBack = false;
    cancelGuard();
    const again = reopen;
    reopen = false;
    const againLevel = reopenLevel;
    reopenLevel = null;
    const againFocus = reopenFocus;
    reopenFocus = null;
    const wasShowing = typeof isShowing === "function" ? Boolean(isShowing()) : showing;
    const state = event?.state;
    const tok = stateToken(state);
    if (tok === token && dismissUntil && now() < dismissUntil) {
      driftTries = 0;
      cancelCover();
      lastTile = null;
      hide({});
      goBack(depthOf(state));
      return { action: "hide", skipNavigate: sameHash };
    }
    if (ours && again) {
      // Our close's back landed after a new open: the Atlas stays and gets its entry back, so one Back closes it.
      driftTries = 0;
      if (tok !== token) history.pushState(entry(againLevel, 1), "", href());
      else history.replaceState(entry(againLevel, depthOf(state)), "", href());
      lastHash = hash();
      show({ level: againLevel, focusUid: againFocus });
      return { action: "show", skipNavigate: sameHash };
    }
    if (ours && tok === token) {
      // The close landed on another Atlas entry: the depth had drifted. Back again by that entry's depth, without
      // showing the Atlas; after DRIFT_TRIES the entry stops being ours.
      if (driftTries < DRIFT_TRIES) {
        driftTries += 1;
        goBack(depthOf(state));
        return { action: "hide", skipNavigate: sameHash };
      }
      driftTries = 0;
      history.replaceState(null, "", href());
      hide({});
      return { action: "hide", skipNavigate: sameHash };
    }
    driftTries = 0;
    if (tok === token) {
      cancelCover();
      // The board's tile is focused once: on the first return from the board, when the Atlas was not showing. Every
      // landing on our entry uses it up, so a later return never focuses a stale tile.
      const tileUid = lastTile && !wasShowing ? lastTile : null;
      lastTile = null;
      show({ back: true, tileUid, level: levelOf(state) });
      return { action: "show", skipNavigate: sameHash };
    }
    if (coverLive()) return { action: "cover", skipNavigate: false };
    if (cover) cancelCover();
    if (mine()) {
      close();
      return { action: "close", skipNavigate: sameHash };
    }
    if (tok != null) history.replaceState(null, "", href());
    hide({});
    // Step 10: a Back (ours or the user's) that only closes the Atlas on the same hash is not a navigation.
    return { action: "hide", skipNavigate: sameHash && (ours || wasShowing) };
  }

  // Step 4.
  function hashchange() {
    lastHash = hash();
    if (mine() || coverLive()) return "keep";
    if (cover) cancelCover();
    hide({});
    return "hide";
  }

  // Steps 5 and 8. `onScreen` is the board already showing under the Atlas; `willPaint` is false for a tile that will
  // not mount a Plexus board (Roam shapes, restored, or not v2 with auto-enhance off): nothing to wait for.
  function openTile(uid, { onScreen = null, willPaint = true } = {}) {
    if (!uid || disposed) return "none";
    if (uid === onScreen) {
      close();
      return "close";
    }
    cancelCover();
    // A close still in flight is not undone by an open before it: the landing goes to the board, not the Atlas.
    reopen = false;
    reopenLevel = null;
    reopenFocus = null;
    lastTile = uid;
    const c = { uid, until: now() + coverMs, cancel: null };
    cover = c;
    c.cancel = later(() => endCover(c, false), coverMs);
    Promise.resolve()
      .then(() => zoom(uid))
      .catch(() => {})
      .then(() => { if (!willPaint) endCover(c, false); });
    navigate(uid);
    return "cover";
  }

  // The board under the cover reported its first paint (snapshot or live).
  function painted(uid) {
    if (cover && cover.uid === uid) endCover(cover, true);
  }

  // Step 9. Leaving for a page or a block: the page already underneath closes the Atlas, then `go` reveals the block;
  // any other target hides and navigates (openPage on the current page fires no event, and history.back() followed by a
  // navigation races).
  function leave({ samePage = false, go = null } = {}) {
    if (samePage) close();
    else {
      cancelCover();
      reopen = false;
      reopenLevel = null;
      reopenFocus = null;
      hide({});
    }
    try { go?.(); } catch { /* navigation */ }
  }

  return {
    token,
    mine,
    load,
    open,
    setLevel,
    level,
    depth,
    close,
    dismiss,
    popstate,
    hashchange,
    openTile,
    painted,
    leave,
    covering: () => (coverLive() ? cover.uid : null),
    lastTile: () => lastTile,
    dispose() {
      disposed = true;
      cancelCover();
      cancelGuard();
    },
  };
}
