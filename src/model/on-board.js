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
