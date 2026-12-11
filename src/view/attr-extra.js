// R9: the entity reads Table and Kanban add to a card's own children. A page card's top-level blocks and a block-ref
// card's referenced block are read through host.attrKidsMany: misses only, at most EXTRA_CAP per load, so a view reads
// once per open and once per committed entity. A note card is its own entity and is never read here.
import { entityKey, entityRefOf } from "../model/attr-model.js";
import { isTableRow } from "../model/table.js";

export const EXTRA_CAP = 600;

const refOf = (item) => {
  const ref = entityRefOf(item);
  return ref && item.kind === "block" ? { uid: ref.uid } : ref;
};

export function createAttrExtra(host) {
  let cache = new Map();
  let pass;
  let passRead = false;

  function readMany(refs) {
    if (typeof host?.attrKidsMany === "function") {
      try {
        const res = host.attrKidsMany(refs);
        if (res instanceof Map) return res;
      } catch { /* nothing read */ }
      return new Map();
    }
    const out = new Map();
    if (typeof host?.attrKids !== "function") return out;
    for (const ref of refs) {
      try { out.set(entityKey(ref), host.attrKids(ref) ?? null); } catch { out.set(entityKey(ref), null); }
    }
    return out;
  }

  return {
    // Reads the entities of the board's cards not read yet. Returns how many misses are left past the cap.
    load(board) {
      const items = board?.items;
      if (!items || typeof items.values !== "function") return 0;
      if (typeof host?.attrKidsMany !== "function" && typeof host?.attrKids !== "function") return 0;
      const misses = new Map();
      for (const item of items.values()) {
        if (!isTableRow(item)) continue;
        const ref = refOf(item);
        const key = entityKey(ref);
        if (key && !cache.has(key) && !misses.has(key)) misses.set(key, ref);
      }
      if (!misses.size) return 0;
      const batch = [...misses].slice(0, EXTRA_CAP);
      const res = readMany(batch.map(([, ref]) => ref));
      for (const [key] of batch) {
        const kids = res.get(key);
        cache.set(key, Array.isArray(kids) ? kids : null);
      }
      return misses.size - batch.length;
    },
    of(item) {
      const key = entityKey(refOf(item));
      return key ? cache.get(key) ?? null : null;
    },
    forget(item) {
      const ref = refOf(item);
      const key = entityKey(ref);
      if (!key) return;
      cache.delete(key);
      try { host?.forgetAttrKids?.(ref); } catch { /* memo only */ }
    },
    names() {
      if (!passRead) {
        passRead = true;
        try { pass = host?.passThroughNames?.() ?? undefined; } catch { pass = undefined; }
      }
      return pass;
    },
    clear() {
      cache = new Map();
      passRead = false;
      pass = undefined;
    },
  };
}
