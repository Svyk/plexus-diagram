// R9: the entity reads Table and Kanban add to a card's own children. A page card's top-level blocks and a block-ref
// card's referenced block are read through host.attrKidsMany: misses only, at most EXTRA_CAP per load, so a view reads
// once per open and once per committed entity. A note card is its own entity and is never read here.
import { entityKey, entityRefOf } from "../model/attr-model.js";
import { isTableRow, readOnlyTarget } from "../model/table.js";

export const EXTRA_CAP = 600;
// F1: a list read this recently is current enough to plan a drop on; older ones are read again first.
export const EXTRA_FRESH_MS = 1500;

const refOf = (item) => {
  const ref = entityRefOf(item);
  return ref && item.kind === "block" ? { uid: ref.uid } : ref;
};

export function createAttrExtra(host) {
  let cache = new Map();
  // F1: entityKey -> true when reread found the target a roam-plexus drawing or library shape block.
  let ro = new Map();
  const readAt = new Map(); // entityKey -> when its list was read
  const canRead = () => typeof host?.attrKidsMany === "function" || typeof host?.attrKids === "function";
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
      const now = Date.now();
      for (const [key] of batch) {
        const kids = res.get(key);
        cache.set(key, Array.isArray(kids) ? kids : null);
        readAt.set(key, now);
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
      ro.delete(key);
      readAt.delete(key);
      try { host?.forgetAttrKids?.(ref); } catch { /* memo only */ }
    },
    // F1: forget, then read this one entity again (and whether its block is read-only), just before a drop or fill.
    reread(item) {
      const ref = refOf(item);
      const key = entityKey(ref);
      if (!key || !canRead()) return;
      const fresh = Array.isArray(cache.get(key)) && Date.now() - (readAt.get(key) ?? 0) < EXTRA_FRESH_MS;
      if (!fresh) {
        this.forget(item);
        const kids = readMany([ref]).get(key);
        cache.set(key, Array.isArray(kids) ? kids : null);
        readAt.set(key, Date.now());
      }
      if (ref.uid && !ref.title) {
        let string = null;
        let pageTitle = null;
        try { string = host?.blockString?.(ref.uid) ?? null; } catch { string = null; }
        try { pageTitle = host?.pageTitleOf?.(ref.uid) ?? null; } catch { pageTitle = null; }
        if (readOnlyTarget(item, { string, pageTitle })) ro.set(key, true);
      }
    },
    readOnlyOf(item) {
      if (readOnlyTarget(item)) return true;
      const key = entityKey(refOf(item));
      return Boolean(key) && ro.get(key) === true;
    },
    // A failed, capped or missing read is unknown, not empty: true when this card's entity has no list read yet.
    unknown(item) {
      if (!canRead()) return false;
      const key = entityKey(refOf(item));
      if (!key) return false;
      return !Array.isArray(cache.get(key));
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
      ro = new Map();
      readAt.clear();
      passRead = false;
      pass = undefined;
    },
  };
}
