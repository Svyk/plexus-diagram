// Convert all (atlas spec section 9): the planner, the write count and the pacer. Pure: the clock, sleep and the
// per-item planning are injected. The runner (acquireSession → enhance → release) is start code's.

import { planImport, readNative, readV06Entry } from "../host/migrate.js";
import { buildBoard } from "./board.js";
import { readPlexus, SCHEMA_VERSION } from "./schema.js";

export const CONVERT_PER_MINUTE = 600;
export const CONVERT_SLICE_MS = 8;

// Roam writes that converting one diagram performs, counted from what session.enhance() will run:
// - "virtual": the board marker, plus the fold (stampBoard).
// - "kept" (Restore native left a stored layout): the board marker.
// - "native", "v06", "empty": executeImport (migrate.js) plus the fold. Each section is one props write or create,
//   a nested one one move more; each member one move plus one props write when it has a layout; each item layout
//   one props write; arrows one create each plus the Connections container when the board has none; the migrated
//   mark; the board marker. The fold is one write when collapse-outline is on and the block is open.
export function convertWrites({ kind, plan = null, containerUid = null, collapse = false } = {}) {
  const fold = collapse ? 1 : 0;
  if (kind === "virtual") return 1 + fold;
  if (kind === "kept") return 1;
  let n = 0;
  const p = plan || {};
  const layouts = new Set((p.memberLayouts || []).map((m) => m.uid));
  for (const s of p.sections || []) {
    n += 1;
    if (s.parent) n += 1;
    for (const uid of s.members || []) n += layouts.has(uid) ? 2 : 1;
  }
  n += (p.itemLayouts || []).length;
  const edges = (p.edges || []).length;
  if (edges) n += edges + (containerUid ? 0 : 1);
  if (p.markMigratedUid) n += 1;
  return n + 1 + fold;
}

// One diagram's plan, read through the host the way session.enhance() reads it. `virtual` is true when the
// diagram is already open as a Plexus board that nothing has saved yet (auto-enhance). Returns null for a board that
// needs no conversion (gone, v2, restored).
export function planConvertOne(host, uid, { collapseOutline = true, virtual = false, gen } = {}) {
  const raw = host.pullBoard(uid, { light: true });
  if (!raw) return null;
  const plexus = readPlexus(raw[":block/props"]);
  if (plexus?.v === SCHEMA_VERSION || plexus?.native === true) return null;
  const collapse = collapseOutline !== false && raw[":block/open"] !== false;
  if (virtual) return { uid, kind: "virtual", writes: convertWrites({ kind: "virtual", collapse }), plan: null };
  const board = buildBoard(raw, {
    resolve: (id) => { try { const t = host.blockString?.(id); return typeof t === "string" ? t : null; } catch { return null; } },
    propsOf: (id) => host.blockProps?.(id),
  });
  // session.hasStoredLayout(): an item whose own block already holds x and y (Restore native kept the layout).
  const nodes = new Map();
  const walk = (n) => {
    for (const kid of n?.[":block/children"] || []) {
      if (kid?.[":block/uid"]) nodes.set(kid[":block/uid"], kid);
      walk(kid);
    }
  };
  walk(raw);
  for (const item of board.items.values()) {
    const stored = readPlexus(nodes.get(item.uid)?.[":block/props"]);
    if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
      return { uid, kind: "kept", writes: convertWrites({ kind: "kept" }), plan: null };
    }
  }
  let source = readV06Entry(host, uid);
  let kind = "v06";
  if (!source) {
    const native = readNative(host, uid);
    source = native.nodes.length ? native : null;
    kind = source ? "native" : "empty";
  }
  const plan = planImport(board, source, { gen: gen || (() => host.generateUid()) });
  return { uid, kind, writes: convertWrites({ kind, plan, containerUid: board.containerUid, collapse }), plan };
}

// Plans every diagram that is not v2 and not restored, one at a time, yielding between items (or, with a clock,
// once a slice has run 8 ms). planFor(entry) → { kind, writes } | null (null: nothing to convert after all).
export async function planConvertAll({ entries, planFor, yieldNow = async () => {}, now = null, sliceMs = CONVERT_SLICE_MS } = {}) {
  const items = [];
  const skipped = [];
  let writes = 0;
  let sliceStart = now ? now() : 0;
  let first = true;
  for (const entry of entries || []) {
    if (!entry?.uid || entry.kind === "plexus") continue;
    if (entry.restored) { skipped.push({ uid: entry.uid, reason: "restored" }); continue; }
    if (!first && (!now || now() - sliceStart >= sliceMs)) {
      await yieldNow();
      if (now) sliceStart = now();
    }
    first = false;
    let planned = null;
    try { planned = await planFor(entry); } catch { skipped.push({ uid: entry.uid, reason: "unreadable" }); continue; }
    if (!planned) continue;
    const n = Math.max(0, Number(planned.writes) || 0);
    items.push({ uid: entry.uid, writes: n, kind: planned.kind });
    writes += n;
  }
  return { items, writes, skipped };
}

// A token bucket of `perMinute` writes that refills continuously. take(n) waits until n writes are in the bucket;
// an n larger than the bucket waits for a full bucket, then runs and leaves a debt the next takes wait out.
// Takes run in call order. take(n, { abort }) sleeps in steps of at most PACER_ABORT_MS and gives up, taking nothing
// and resolving false, once abort() is true.
export const PACER_ABORT_MS = 250;
export function createPacer({ perMinute = CONVERT_PER_MINUTE, now = Date.now, sleep } = {}) {
  const cap = Math.max(1, perMinute);
  const rate = cap / 60000;
  let tokens = cap;
  let at = now();
  let chain = Promise.resolve();
  const refill = () => {
    const t = now();
    tokens = Math.min(cap, tokens + (t - at) * rate);
    at = t;
  };
  const takeNow = async (n, abort) => {
    const need = Math.min(n, cap);
    refill();
    while (tokens < need) {
      if (abort?.()) return false;
      const wait = Math.ceil((need - tokens) / rate);
      await sleep(abort ? Math.min(wait, PACER_ABORT_MS) : wait);
      refill();
    }
    if (abort?.()) return false;
    tokens -= n;
    return true;
  };
  return {
    take(n, { abort = null } = {}) {
      const count = Math.max(0, Number(n) || 0);
      const run = chain.then(() => takeNow(count, typeof abort === "function" ? abort : null));
      chain = run.catch(() => {});
      return run;
    },
    get tokens() { refill(); return tokens; },
  };
}
