// NAV-1: a request for the route the main window is already on, while a Plexus view covers it (the surface, the map, a
// board full screen over its page), leaves those views. Roam does nothing for such a request: no hashchange, no
// popstate (probe 2026-12-15: openDailyNotes, openPage and openBlock on the route on screen, the left sidebar's Daily
// Notes, the Yesterday & Tomorrow "today" button). Pure: the window, the main-window API, the hash and the effects are
// passed in. Start code: the feature creates it at install.
//
// Two doors. Requests through roamAlphaAPI.ui.mainWindow (other extensions and our own calls) go through wrappers that
// always call the original first, with the same `this` and arguments, and return its result unchanged. Roam's own left
// sidebar links do not use that API: one capture-phase click listener reads their target. Each door compares the
// request's target with the route on screen; only an exact match, a request that did not fail and a hash that did not
// move afterwards call leave(). The wrappers and the listener live only while a view covers the window (install /
// remove). One registry per window keeps a second load from stacking wrappers: a wrapper some other code wrapped over
// is left in place as a pure pass-through and is taken up again by the next install.

export const NAV_GUARD_KEY = "__pxdNavGuard";
export const NAV_FNS = ["openDailyNotes", "openPage", "openBlock"];
// After the request settles: long enough for a Roam route change that is on its way (it lands within a few ms).
export const NAV_SETTLE_MS = 60;
// Roam's left sidebar: Daily Notes and the shortcuts (verified live 2026-12-15).
export const NAV_LINK_SELECTOR = ".rm-left-sidebar__daily-notes, .starred-pages a[href]";

// The route a hash shows: { log: true } for Daily Notes, { uid } for a page or a block, else null.
export function routeOfHash(hash) {
  const m = /^#\/(?:app|offline)\/[^/?#]+(\/[^?#]*)?$/.exec(typeof hash === "string" ? hash : "");
  if (!m) return null;
  const rest = (m[1] || "").replace(/\/+$/, "");
  if (!rest) return { log: true };
  const p = /^\/page\/([^/]+)$/.exec(rest);
  if (!p) return null;
  let uid = p[1];
  try { uid = decodeURIComponent(uid); } catch { /* as written */ }
  return uid ? { uid } : null;
}

const uidIn = (node) => {
  if (typeof node === "string") return node.trim() || null;
  const uid = node && typeof node === "object" ? node.uid ?? node["block-uid"] : null;
  return typeof uid === "string" && uid.trim() ? uid.trim() : null;
};

// The route a mainWindow request asks for, or null when it cannot be read. `titleUid(title)` resolves a page title.
export function requestTarget(name, arg, titleUid = () => null) {
  if (name === "openDailyNotes") return { log: true };
  if (name === "openBlock") {
    const uid = uidIn(arg?.block);
    return uid ? { uid } : null;
  }
  if (name !== "openPage") return null;
  const page = arg?.page;
  const uid = uidIn(page);
  if (uid) return { uid };
  const title = page && typeof page === "object" ? page.title : null;
  if (typeof title !== "string" || !title) return null;
  let resolved = null;
  try { resolved = titleUid(title); } catch { resolved = null; }
  return typeof resolved === "string" && resolved ? { uid: resolved } : null;
}

export function sameRoute(target, route) {
  if (!target || !route) return false;
  if (target.log) return route.log === true;
  return Boolean(target.uid) && target.uid === route.uid;
}

// The route a left sidebar link goes to, or null.
export function linkTarget(el) {
  if (!el || typeof el.matches !== "function") return null;
  if (el.matches(".rm-left-sidebar__daily-notes")) return { log: true };
  const href = typeof el.getAttribute === "function" ? el.getAttribute("href") : null;
  if (typeof href !== "string") return null;
  const at = href.indexOf("#");
  return at < 0 ? null : routeOfHash(href.slice(at));
}

const plainClick = (ev) => (ev?.button ?? 0) === 0 && !ev?.shiftKey && !ev?.metaKey && !ev?.ctrlKey && !ev?.altKey;

export function createNavGuard({
  win = globalThis.window ?? globalThis,
  doc = win?.document ?? null,
  mainWindow = () => win?.roamAlphaAPI?.ui?.mainWindow ?? null,
  hash = () => win?.location?.hash ?? "",
  covering = () => false,
  leave = () => {},
  titleUid = () => null,
  later = (fn, ms) => {
    const id = setTimeout(fn, ms);
    try { id?.unref?.(); } catch { /* a fake timer has no unref */ }
    return () => clearTimeout(id);
  },
  settleMs = NAV_SETTLE_MS,
} = {}) {
  let installed = false;
  let disposed = false;
  const timers = new Set();
  const registry = () => {
    if (!win) return null;
    let reg = win[NAV_GUARD_KEY];
    if (!reg || typeof reg !== "object" || !reg.fns) {
      reg = { handler: null, fns: {} };
      try { win[NAV_GUARD_KEY] = reg; } catch { return null; }
    }
    return reg;
  };
  const settle = (before, why) => {
    if (disposed || !installed) return;
    let cancel = null;
    const run = () => {
      timers.delete(cancel);
      if (disposed || !installed) return;
      if (hash() !== before) return;
      let still = false;
      try { still = covering() === true; } catch { still = false; }
      if (still) leave(why);
    };
    cancel = later(run, settleMs);
    timers.add(cancel);
  };
  const sameNow = (target) => {
    if (!target) return null;
    let up = false;
    try { up = covering() === true; } catch { up = false; }
    if (!up) return null;
    const before = hash();
    return sameRoute(target, routeOfHash(before)) ? before : null;
  };
  const handler = {
    before(name, arg) {
      return sameNow(requestTarget(name, arg, titleUid));
    },
    after(before, ret, name) {
      // A request that fails (an unknown uid) closes nothing.
      Promise.resolve(ret).then(() => settle(before, name), () => {});
    },
  };

  function wrap(name, orig) {
    const reg = registry();
    const wrapper = function (...args) {
      const h = reg?.handler;
      let before = null;
      if (h) { try { before = h.before(name, args[0]); } catch { before = null; } }
      const ret = orig.apply(this, args);
      if (h && before != null) { try { h.after(before, ret, name); } catch { /* guard */ } }
      return ret;
    };
    wrapper.orig = orig;
    wrapper.buried = false;
    wrapper[NAV_GUARD_KEY] = true;
    return wrapper;
  }

  const onClick = (ev) => {
    if (!plainClick(ev)) return;
    let el = null;
    try { el = ev.target?.closest?.(NAV_LINK_SELECTOR) ?? null; } catch { el = null; }
    const before = el ? sameNow(linkTarget(el)) : null;
    if (before != null) settle(before, "link");
  };

  function install() {
    if (installed || disposed) return installed;
    const mw = mainWindow();
    const reg = registry();
    if (!mw || !reg) return false;
    for (const name of NAV_FNS) {
      const cur = mw[name];
      if (typeof cur !== "function") continue;
      const ours = reg.fns[name];
      if (ours && (cur === ours || ours.buried)) continue;
      const w = wrap(name, cur);
      try { mw[name] = w; } catch { continue; }
      if (mw[name] === w) reg.fns[name] = w;
    }
    reg.handler = handler;
    try { doc?.addEventListener?.("click", onClick, true); } catch { /* no document */ }
    installed = true;
    return true;
  }

  function remove() {
    for (const cancel of timers) { try { cancel(); } catch { /* timer gone */ } }
    timers.clear();
    if (!installed) return;
    installed = false;
    try { doc?.removeEventListener?.("click", onClick, true); } catch { /* no document */ }
    const reg = registry();
    if (!reg) return;
    if (reg.handler === handler) reg.handler = null;
    // Another load took the registry over: its wrappers are its own to remove.
    if (reg.handler) return;
    const mw = mainWindow();
    for (const name of NAV_FNS) {
      const w = reg.fns[name];
      if (!w) continue;
      if (mw && mw[name] === w) {
        try { mw[name] = w.orig; } catch { w.buried = true; continue; }
        delete reg.fns[name];
      } else {
        // Something wrapped ours: ours stays, a pure pass-through, until an install takes it up again.
        w.buried = true;
      }
    }
  }

  return {
    install,
    remove,
    sync(on) { return on ? install() : (remove(), false); },
    installed: () => installed,
    dispose() {
      remove();
      disposed = true;
    },
  };
}
