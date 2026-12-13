// HEP-5: Board, card, and section locking. Pure model.
// Storage: `plexus.locked: true` in the board block's props or an item/section block's props.
// Never modifies block strings; merges into `:block/props` via `mergePropsForWrite`.

import { mergePropsForWrite, readPlexus } from "./schema.js";

export const LOCKED_TOAST = "Locked. Unlock to move it.";

function rawLocked(entity) {
  if (!entity || typeof entity !== "object") return false;
  if (entity.locked === true) return true;
  if (entity.plexus && typeof entity.plexus === "object" && entity.plexus.locked === true) return true;
  const fromProps = readPlexus(entity.props) || readPlexus(entity[":block/props"]);
  if (fromProps?.locked === true) return true;
  return false;
}

export function isBoardLocked(board) {
  return rawLocked(board);
}

export function isOwnLocked(item) {
  return rawLocked(item);
}

export function isItemLocked(item, board = null) {
  if (isBoardLocked(board)) return true;
  return isOwnLocked(item);
}

export function canMutateItem(item, board = null) {
  return !isItemLocked(item, board);
}

export function withLockedPlexus(plexus, locked) {
  const base = plexus && typeof plexus === "object" ? { ...plexus } : {};
  if (locked) base.locked = true;
  else delete base.locked;
  return base;
}

export function writeLockedProps(props, locked) {
  const next = withLockedPlexus(readPlexus(props), Boolean(locked));
  return mergePropsForWrite(props, Object.keys(next).length ? next : null);
}
