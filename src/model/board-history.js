// N4 (docs/re-heptabase-navigation.md): the mouse and browser Back and Forward buttons step through boards opened in
// place, the way the toolbar arrows and Cmd+[ / Cmd+] do. Pure: the history object and the hash are passed in. Start
// code: popstate has to be answered before any board view is built.
//
// A main-column mount's in-place history is a position: rec.back.length. Every browser entry a mount owns carries
// { pxdBoard: { t: token, id, pos, hash } } merged into the entry's state. A push stamps the entry it leaves (pos − 1)
// and pushes one for the new board (pos). A toolbar Back moves the browser back with it; a toolbar Forward pushes. A
// Back or Forward the browser makes lands on one of our entries and the mount steps to that entry's position.
// history.pushState with the unchanged URL does not move Roam's router (the Atlas relies on the same fact,
// atlas-route.js). The token is made once per page load, so a reload leaves the old entries unclaimed: they fall
// through to the ordinary navigation, on the same hash, which does nothing.
//
// Fix R3: one rule for every write. Each mark also carries `low`, the lowest position of the run of our entries
// beneath it, made when the entry was: entries beneath an entry never change (pushState only drops forward entries,
// replaceState only touches the entry on screen), so a go() back to a position at or above `low` always lands on an
// entry this page load wrote, never past it. Nothing is written while the entry on screen is the Atlas's, or while a
// go() of ours is on its way: the step is owed and paid when that popstate lands. Every go() has a guard: no popstate
// within BOARD_GUARD_MS and the entry on screen takes the position instead. A landing that is not the one we asked for
// is the user's own Back or Forward: the owed step is dropped and the mount follows the browser.

export const BOARD_STATE_KEY = "pxdBoard";
const ATLAS_STATE_KEY = "pxdAtlas";

export function makeBoardToken(rand = Math.random, now = Date.now) {
  return `${now().toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`;
}

const plain = (state) => (state && typeof state === "object" && !Array.isArray(state) ? state : null);

// The jump from position `cur` (back.length) to `target`, clamped to the stacks: { dir: "back" | "forward", k } or
// null when it stays put.
export function jumpPlan(backLen, forwardLen, target) {
  if (!Number.isInteger(target)) return null;
  const cur = backLen;
  const to = Math.max(0, Math.min(cur + forwardLen, target));
  if (to === cur) return null;
  return to < cur ? { dir: "back", k: cur - to } : { dir: "forward", k: to - cur };
}

// The entry a jump lands on: { crumbs, vp } from the stacks as they are now.
export function jumpDest(stacks, { dir, k }) {
  const from = dir === "back" ? stacks.back : stacks.forward;
  return from?.[from.length - k] ?? null;
}

// Moves k entries across, as k single steps would: the entry left (`leaving`) goes on the other stack first, then the
// entries passed over, nearest last, so the next step the other way is the entry next to the one landed on.
export function applyJump(stacks, { dir, k }, leaving) {
  const from = dir === "back" ? stacks.back : stacks.forward;
  const to = dir === "back" ? stacks.forward : stacks.back;
  const moved = from.splice(Math.max(0, from.length - k));
  to.push(leaving);
  for (let i = moved.length - 1; i >= 1; i -= 1) to.push(moved[i]);
  return moved[0] ?? null;
}

export const BOARD_GUARD_MS = 400;

export function createBoardHistory({
  history = globalThis.history,
  href = () => globalThis.location?.href ?? "",
  hash = () => globalThis.location?.hash ?? "",
  token = makeBoardToken(),
  enabled = () => true,
  later = (fn, ms) => {
    const id = setTimeout(fn, ms);
    try { id?.unref?.(); } catch { /* a fake timer has no unref */ }
    return () => clearTimeout(id);
  },
} = {}) {
  // Per mount id, the go() on its way: { pos, cancel }, pos the position its popstate lands on.
  const pending = new Map();
  // Per mount id, the step made while history could not be written: { from, to, hash }.
  const owed = new Map();
  const on = () => Boolean(history) && enabled() !== false;
  const markOf = (state) => {
    const m = plain(plain(state)?.[BOARD_STATE_KEY]);
    if (!m || m.t !== token || typeof m.id !== "string" || !Number.isInteger(m.pos) || m.pos < 0) return null;
    const low = Number.isInteger(m.low) && m.low >= 0 && m.low <= m.pos ? m.low : m.pos;
    return { ...m, low };
  };
  // An Atlas entry is the Atlas's: a board step while it shows is owed until it is gone.
  const atlasEntry = (state) => plain(state)?.[ATLAS_STATE_KEY] != null;
  const stamp = (state, id, pos, low) => ({ ...(plain(state) || {}), [BOARD_STATE_KEY]: { t: token, id, pos, low, hash: hash() } });
  // An empty URL would resolve to the page without its hash: with none to give, the URL is left out.
  const put = (kind, state) => {
    const url = href();
    if (url) history[kind](state, "", url);
    else history[kind](state, "");
  };
  const call = (fn) => {
    try { fn(); return true; } catch { return false; }
  };
  const owe = (id, from, to) => {
    const o = owed.get(id);
    owed.set(id, { from: o ? o.from : from, to, hash: o ? o.hash : hash() });
    return "later";
  };
  const drop = (id) => {
    const g = pending.get(id);
    pending.delete(id);
    if (g?.cancel) { try { g.cancel(); } catch { /* timer gone */ } }
  };

  // Back to `to`, `n` entries down. The guard is armed before go(): a browser (or a test) may deliver the popstate
  // inside the call.
  function goBack(id, to, n) {
    const g = { pos: to, cancel: null };
    pending.set(id, g);
    g.cancel = later(() => {
      if (pending.get(id) !== g) return;
      pending.delete(id);
      // No popstate came: the browser stayed. The entry on screen takes the position (and any step owed meanwhile).
      const o = owed.get(id);
      owed.delete(id);
      const want = o && o.hash === hash() ? o.to : to;
      const cur = history.state;
      if (atlasEntry(cur)) { owe(id, want, want); return; }
      call(() => put("replaceState", stamp(cur, id, want, want)));
    }, BOARD_GUARD_MS);
    if (typeof history.go === "function" ? call(() => history.go(-n)) : call(() => history.back())) return true;
    drop(id);
    return false;
  }

  // The one writer. The mount `id` moved from position `from` to `to` (they may be equal: a resync). The browser's
  // position is the mark on screen when it is ours, else `from`.
  // - The same position: nothing.
  // - Lower, and our run of entries reaches it: go() back there (its landing is ours).
  // - Higher: the entry on screen is `to - 1` (marked so if it was not), and a new entry `to` goes on top.
  // - Anything else (lower than our run, or an entry that is not ours): the entry on screen takes the position.
  function sync(id, from, to) {
    if (!on() || typeof id !== "string" || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0) return "none";
    if (pending.has(id)) return owe(id, from, to);
    const cur = history.state;
    if (atlasEntry(cur)) return owe(id, from, to);
    const seen = markOf(cur);
    const m = seen && seen.id === id ? seen : null;
    const at = m ? m.pos : from;
    if (m && at === to) return "none";
    if (m && to < at && to >= m.low) return goBack(id, to, at - to) ? "back" : "none";
    if (to > at) {
      return call(() => {
        let low = to - 1;
        if (m && m.pos === to - 1) low = m.low;
        else put("replaceState", stamp(cur, id, to - 1, to - 1));
        put("pushState", stamp(history.state, id, to, low));
      }) ? "push" : "none";
    }
    return call(() => put("replaceState", stamp(cur, id, to, to))) ? "replace" : "none";
  }

  // After a push committed: the entry on screen becomes position pos − 1 of mount `id` and a new entry pos goes on top.
  function pushed(id, pos) {
    if (!Number.isInteger(pos) || pos < 1) return false;
    const r = sync(id, pos - 1, pos);
    return r !== "none";
  }

  // After a step the toolbar, a key or a crumb made, from position `from` to `to`.
  function stepped(id, from, to) {
    if (from === to) return "none";
    return sync(id, from, to);
  }

  // A board on screen changed position without a step the browser knows (a nested board deleted under it).
  function resync(id, pos) {
    const r = sync(id, pos, pos);
    return r !== "none" || Boolean(on() && markOf(history.state)?.id === id && markOf(history.state)?.pos === pos);
  }

  // Every popstate on the window goes through here (the Atlas's too). Returns { id, pos, own } for a landing on one of
  // our entries for this page (own: the mount is already where the entry says, or will be once its owed step is paid,
  // so it must not jump), else null.
  function popstate(event) {
    if (!on()) return null;
    const state = event?.state;
    const seen = markOf(state);
    const here = seen && seen.hash === hash() ? seen : null;
    let own = false;
    for (const [id, g] of [...pending]) {
      drop(id);
      if (here && here.id === id && here.pos === g.pos) own = true;
      // The browser went somewhere we did not ask: the user's move wins.
      else owed.delete(id);
    }
    if (!atlasEntry(state)) {
      for (const [id, o] of [...owed]) {
        owed.delete(id);
        if (o.hash !== hash()) continue;
        if (here && here.id === id) own = true;
        sync(id, o.from, o.to);
      }
    }
    if (!here) return null;
    return { id: here.id, pos: here.pos, own };
  }

  // An entry stamped by an earlier load of this page (a reload made a new token), on the hash on screen: moving onto
  // it is not a navigation (Atlas section 5 step 10 does the same for its entries).
  function stale(event) {
    const m = plain(plain(event?.state)?.[BOARD_STATE_KEY]);
    return Boolean(m && m.t !== token && typeof m.hash === "string" && m.hash === hash());
  }

  // Ours, on the hash on screen: an entry of this page load (claimed by a mount or not).
  function current(event) {
    const m = markOf(event?.state);
    return Boolean(on() && m && m.hash === hash());
  }

  function forget(id) {
    drop(id);
    owed.delete(id);
  }

  return {
    token,
    pushed,
    stepped,
    popstate,
    stale,
    current,
    resync,
    forget,
    pending: (id) => (pending.has(id) ? [pending.get(id).pos] : []),
    owed: (id) => (owed.has(id) ? owed.get(id).to : null),
    mark: () => (history ? markOf(history.state) : null),
  };
}
