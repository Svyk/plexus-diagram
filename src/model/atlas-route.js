// The Atlas's history rules (docs/spec-plexus-atlas.md section 5, "Opening and coming back", steps 1 to 10). Pure: the
// history object, the clock, the timer and every effect are passed in, so each event order the spec measured is a
// unit test. Start code: it must answer popstate and hashchange before the Atlas has ever been built.
//
// The Atlas state is { pxdAtlas: token }, the token made once per page load. history.pushState with the unchanged URL
// does not move Roam's router; Back to that entry fires popstate with the state, Roam's own navigations fire
// popstate(null) and then hashchange.

export const ATLAS_STATE_KEY = "pxdAtlas";
export const COVER_MS = 1500;

const stateToken = (state) => (state && typeof state === "object" ? state[ATLAS_STATE_KEY] ?? null : null);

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
  // Effects. show({ focusUid, back, tileUid }) paints the Atlas; hide({ fade }) hides it (a no-op when closed);
  // zoom(uid) → Promise that resolves when the tile fills the view; navigate(uid) opens the board through Roam.
  show = () => {},
  hide = () => {},
  zoom = () => Promise.resolve(),
  navigate = () => {},
} = {}) {
  let cover = null; // { uid, until, cancel }
  let pendingBack = false;
  let lastHash = hash();
  let lastTile = null;
  let disposed = false;

  const mine = () => stateToken(history?.state) === token;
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

  // Step 2.
  function open(opts = {}) {
    if (disposed) return;
    cancelCover();
    show({ ...opts });
    if (!mine()) history.pushState({ [ATLAS_STATE_KEY]: token }, "", href());
    lastHash = hash();
  }

  // Step 7. Esc, the close button, the sidebar entry or the toolbar button again.
  function close() {
    cancelCover();
    hide({});
    if (mine()) {
      pendingBack = true;
      history.back();
    }
  }

  // Step 3. `skipNavigate` is step 10: the event only opened or closed the Atlas on the same hash.
  function popstate(event) {
    const h = hash();
    const sameHash = h === lastHash;
    lastHash = h;
    const ours = pendingBack;
    pendingBack = false;
    const tok = stateToken(event?.state);
    if (tok === token) {
      cancelCover();
      show({ back: true, tileUid: lastTile });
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
    return { action: "hide", skipNavigate: sameHash && ours };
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
      hide({});
    }
    try { go?.(); } catch { /* navigation */ }
  }

  return {
    token,
    mine,
    load,
    open,
    close,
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
    },
  };
}
