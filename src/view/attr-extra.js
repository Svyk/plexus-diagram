// R9: the entity reads Table and Kanban add to a card's own children. A page card's top-level blocks and a block-ref
// card's referenced block are read through host.attrKidsMany: misses only, at most EXTRA_CAP per load, so a view reads
// once per open and once per committed entity. A note card is its own entity and is never read here.
import { attrWatchUids, entityKey, entityRefOf } from "../model/attr-model.js";
import { isTableRow, readOnlyTarget } from "../model/table.js";

export const EXTRA_CAP = 600;
// F1: a list read this recently is current enough to plan a drop on; older ones are read again first.
export const EXTRA_FRESH_MS = 1500;
// R10 F1, R11: the pull watches an open view keeps, all counted: an entity's own watch, its Name:: blocks (inside
// roam/meta:: too) and the proxy blocks that stand for it. Roam re-pulls each one per transaction.
export const EXTRA_WATCH_CAP = 400;

const refOf = (item) => {
  const ref = entityRefOf(item);
  return ref && item.kind === "block" ? { uid: ref.uid } : ref;
};

const offWatch = (off) => { try { off?.(); } catch { /* watch already gone */ } };

// R10 F1: `onChange` is called once (on a later microtask) after a watched entity's attributes change: its read is
// forgotten then, so the view's next load reads that one entity again. No watch, no callback, no timer.
export function createAttrExtra(host, { onChange = null } = {}) {
  let cache = new Map();
  // F1: entityKey -> true when reread found the target a roam-plexus drawing or library shape block.
  let ro = new Map();
  const readAt = new Map(); // entityKey -> when its list was read
  const canRead = () => typeof host?.attrKidsMany === "function" || typeof host?.attrKids === "function";
  let pass;
  let passRead = false;

  const watches = new Map(); // entityKey -> { ref, off, attrs: Map(attrUid -> off) }
  let changeQueued = false;
  const canWatch = () => typeof onChange === "function" && typeof host?.watchBlock === "function";

  function changed(key) {
    const w = watches.get(key);
    cache.delete(key);
    readAt.delete(key);
    if (w) { try { host?.forgetAttrKids?.(w.ref); } catch { /* memo only */ } }
    if (changeQueued) return;
    changeQueued = true;
    Promise.resolve().then(() => {
      changeQueued = false;
      if (!watches.size) return;
      try { onChange(); } catch { /* view gone */ }
    });
  }
  let total = 0; // pull watches held: entities plus their attribute and proxy blocks
  const passNames = () => {
    try { return host?.passThroughNames?.() ?? undefined; } catch { return undefined; }
  };
  // The entity's Name:: blocks (bare ones, empty ones, those inside roam/meta::) and the proxy blocks that stand for
  // it: one watch each, as lanes do, within what is left of EXTRA_WATCH_CAP.
  function watchAttrs(key, kids) {
    const w = watches.get(key);
    if (!w) return;
    const want = new Set(attrWatchUids(kids, passNames()));
    let proxies = null;
    try { proxies = host?.attrProxyUids?.(w.ref) ?? null; } catch { proxies = null; }
    for (const id of Array.isArray(proxies) ? proxies : []) if (id) want.add(id);
    for (const [id, off] of [...w.attrs]) if (!want.has(id)) { offWatch(off); w.attrs.delete(id); total -= 1; }
    for (const id of want) {
      if (w.attrs.has(id)) continue;
      if (total >= EXTRA_WATCH_CAP) break;
      let off = null;
      try { off = host.watchBlock(id, () => changed(key)); } catch { off = null; }
      w.attrs.set(id, off);
      total += 1;
    }
  }
  function watch(key, ref, kids) {
    if (!canWatch()) return;
    if (!watches.has(key)) {
      if (total >= EXTRA_WATCH_CAP) return;
      let id = ref?.uid ?? null;
      if (!id && ref?.title) {
        try { id = host.pageUid?.(ref.title) ?? null; } catch { id = null; }
      }
      if (!id) return;
      let off = null;
      try { off = host.watchBlock(id, () => changed(key)); } catch { return; }
      watches.set(key, { ref, off, attrs: new Map() });
      total += 1;
    }
    watchAttrs(key, kids);
  }
  function unwatch(key) {
    const w = watches.get(key);
    if (!w) return;
    watches.delete(key);
    offWatch(w.off);
    for (const off of w.attrs.values()) offWatch(off);
    total -= 1 + w.attrs.size;
  }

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
      const shown = new Set();
      for (const item of items.values()) {
        if (!isTableRow(item)) continue;
        const ref = refOf(item);
        const key = entityKey(ref);
        if (key) shown.add(key);
        if (key && !cache.has(key) && !misses.has(key)) misses.set(key, ref);
      }
      // Cards gone from the board lose their watch.
      for (const key of [...watches.keys()]) if (!shown.has(key)) unwatch(key);
      if (!misses.size) return 0;
      const batch = [...misses].slice(0, EXTRA_CAP);
      const res = readMany(batch.map(([, ref]) => ref));
      const now = Date.now();
      for (const [key, ref] of batch) {
        const kids = res.get(key);
        cache.set(key, Array.isArray(kids) ? kids : null);
        readAt.set(key, now);
        if (Array.isArray(kids)) watch(key, ref, kids);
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
        if (Array.isArray(kids)) watch(key, ref, kids);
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
    watching: () => watches.size,
    // R11: every pull watch held (entities, their attribute blocks, proxy blocks); at most EXTRA_WATCH_CAP.
    watchCount: () => total,
    names() {
      if (!passRead) {
        passRead = true;
        try { pass = host?.passThroughNames?.() ?? undefined; } catch { pass = undefined; }
      }
      return pass;
    },
    // R10 F1: after the board's undo or redo every read is old: forget them all (the watches stay) for one new read.
    stale() {
      for (const w of watches.values()) { try { host?.forgetAttrKids?.(w.ref); } catch { /* memo only */ } }
      cache = new Map();
      ro = new Map();
      readAt.clear();
    },
    // The view closed or opened again: every watch goes with the reads.
    clear() {
      for (const key of [...watches.keys()]) unwatch(key);
      cache = new Map();
      ro = new Map();
      readAt.clear();
      passRead = false;
      pass = undefined;
    },
  };
}
