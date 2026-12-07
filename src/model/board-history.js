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

export function createBoardHistory({
  history = globalThis.history,
  href = () => globalThis.location?.href ?? "",
  hash = () => globalThis.location?.hash ?? "",
  token = makeBoardToken(),
  enabled = () => true,
} = {}) {
  // A back() we made, per mount id: the position its popstate lands on.
  const expects = new Map();
  const on = () => Boolean(history) && enabled() !== false;
  const markOf = (state) => {
    const m = plain(plain(state)?.[BOARD_STATE_KEY]);
    if (!m || m.t !== token || typeof m.id !== "string" || !Number.isInteger(m.pos) || m.pos < 0) return null;
    return m;
  };
  // An Atlas entry is the Atlas's: a board step while it shows leaves history alone.
  const atlasEntry = (state) => plain(state)?.[ATLAS_STATE_KEY] != null;
  const stamp = (state, id, pos) => ({ ...(plain(state) || {}), [BOARD_STATE_KEY]: { t: token, id, pos, hash: hash() } });
  // An empty URL would resolve to the page without its hash: with none to give, the URL is left out.
  const put = (kind, state) => {
    const url = href();
    if (url) history[kind](state, "", url);
    else history[kind](state, "");
  };
  const call = (fn) => {
    try { fn(); return true; } catch { return false; }
  };

  // After a push committed: the entry on screen becomes position pos − 1 of mount `id` and a new entry pos goes on top.
  function pushed(id, pos) {
    if (!on() || typeof id !== "string" || !Number.isInteger(pos) || pos < 1) return false;
    const cur = history.state;
    if (atlasEntry(cur)) return false;
    expects.delete(id);
    return call(() => {
      const m = markOf(cur);
      if (!m || m.id !== id || m.pos !== pos - 1) put("replaceState", stamp(cur, id, pos - 1));
      put("pushState", stamp(cur, id, pos));
    });
  }

  // After a step the toolbar, a key or a crumb made, from position `from` to `to`. One step back on our own entry
  // moves the browser back too (its popstate is then ours and changes nothing); a step forward pushes (the browser's
  // forward entries may be the Atlas's by now); anything else marks the entry on screen with the new position.
  function stepped(id, from, to) {
    if (!on() || typeof id !== "string" || !Number.isInteger(from) || !Number.isInteger(to) || from === to) return "none";
    const cur = history.state;
    if (atlasEntry(cur)) return "none";
    const m = markOf(cur);
    const synced = m && m.id === id && m.pos === from;
    if (synced && to === from - 1 && typeof history.back === "function") {
      expects.set(id, to);
      return call(() => history.back()) ? "back" : "none";
    }
    expects.delete(id);
    if (to > from) {
      return call(() => {
        if (!synced) put("replaceState", stamp(cur, id, from));
        put("pushState", stamp(cur, id, to));
      }) ? "push" : "none";
    }
    return call(() => put("replaceState", stamp(cur, id, to))) ? "replace" : "none";
  }

  // A popstate on one of our entries for this page: { id, pos, own } (own: the landing of a back() we made), else
  // null and the event is an ordinary navigation.
  function popstate(event) {
    if (!on()) return null;
    const m = markOf(event?.state);
    if (!m || m.hash !== hash()) return null;
    const want = expects.get(m.id);
    expects.delete(m.id);
    return { id: m.id, pos: m.pos, own: want === m.pos };
  }

  function forget(id) {
    expects.delete(id);
  }

  return { token, pushed, stepped, popstate, forget, mark: () => (history ? markOf(history.state) : null) };
}
