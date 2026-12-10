// R7 L2. "Is this card already on the board?" for panel rows. A panel render asks once per row (a calendar day lists
// up to ~60), and each ask used to walk every item: on a 1,500-card board that was a 60-76 ms task when the Journal
// tab opened. The board's strings and refs are now gathered once and kept for the rest of the task; a new board
// object or a change in the item count gathers them again. Items are patched in place, so the set is never kept past
// the task.
import { semanticRef } from "./schema.js";

export function createOnBoard(getBoard, { defer = (fn) => queueMicrotask(fn) } = {}) {
  let memo = null;
  const setFor = (b) => {
    if (memo && memo.board === b && memo.size === b.items.size) return memo.set;
    const set = new Set();
    for (const item of b.items.values()) {
      set.add(String(item.string ?? "").trim());
      set.add(semanticRef(item));
    }
    const mine = { board: b, size: b.items.size, set };
    memo = mine;
    defer(() => { if (memo === mine) memo = null; });
    return set;
  };
  return (string) => {
    const b = getBoard();
    if (!b) return false;
    return setFor(b).has(String(string || "").trim());
  };
}

// R7 L1-h: the board view's one answer for the library: string or semantic ref → the first item that holds it. Built
// once and kept while the board object, its item count and the session's edit epoch stay the same (typing patches a
// card's string in place on the same board object and moves the epoch), so a stack of entries costs one walk.
export function createBoardLookup(getBoard, { epoch = () => 0 } = {}) {
  let memo = null;
  let builds = 0;
  const EMPTY = new Map();
  const mapFor = () => {
    const b = getBoard();
    if (!b) return EMPTY;
    const e = epoch();
    if (memo && memo.board === b && memo.size === b.items.size && memo.epoch === e) return memo.map;
    const map = new Map();
    for (const item of b.items.values()) {
      const s = String(item.string ?? "").trim();
      if (s && !map.has(s)) map.set(s, item.uid);
      const ref = semanticRef(item);
      if (ref && !map.has(ref)) map.set(ref, item.uid);
    }
    builds += 1;
    memo = { board: b, size: b.items.size, epoch: e, map };
    return map;
  };
  const key = (string) => String(string ?? "").trim();
  return {
    has: (string) => { const s = key(string); return Boolean(s) && mapFor().has(s); },
    uidOf: (string) => { const s = key(string); return (s && mapFor().get(s)) || null; },
    refs: () => mapFor(),
    builds: () => builds,
  };
}
