// MN-2: session.margin, the one place in Plexus Diagram that reads and writes margin notes. Reads go through the shared
// core (src/vendor/margin/core/); writes apply the core's plans inside one host.group. It lives in the reader piece:
// start code reaches it only through the forwarder of createMargin (src/session-margin.js).
import { DEFAULT_LABEL, checkLabel as coreCheckLabel, planLink, planRelabel, planUnlink } from "../vendor/margin/core/index.js";
import { readCompassRelations } from "../model/compass-relations.js";
import { NOTE_PULL, SOURCE_PULL, anchorUidOf, normAnchors, readMargin, toTree } from "./read.js";
import { createKitHost } from "./kit-host.js";
import { INK_KEY, isInkMarker } from "../model/pdf-annot-read.js";
import { inkBoxOf } from "./ink-note.js";

export const RECENT_MAX = 12;
// A source notice (on a PDF: every save of any block on the page, a note being typed included) waits this long for
// the next one; the full read runs once they stop.
export const SETTLE_MS = 500;
export const SUGGEST_MAX = 24;
export const labelsKey = (graph) => `plexus-diagram:mgn-labels:${graph || ""}`;

const UID = ":block/uid";
const ID = ":db/id";
// MN14-F: what Remove ink reads of an ink child right before it writes. One child or one reference is enough to say no.
export const INK_CHILD_PULL = "[:block/uid :block/string :block/props {(limit :block/children 1) [:block/uid]} {(limit :block/_refs 1) [:block/uid]}]";
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// An ink child Remove ink may delete: a fresh read shows it has no children and no references, still says only the
// marker the text-sheet lift wrote, and holds nothing but that lift's ink (a `sheet`, so not a PDF pen note the user
// nested under the note). node: the pulled block; anything else, a failed read included, is false.
export function bareInkChild(node) {
  if (!isPlain(node) || typeof node[UID] !== "string") return false;
  if (Array.isArray(node[":block/children"]) && node[":block/children"].length) return false;
  if (Array.isArray(node[":block/_refs"]) && node[":block/_refs"].length) return false;
  if (!isInkMarker(node[":block/string"])) return false;
  const props = node[":block/props"];
  if (!isPlain(props)) return false;
  const keys = Object.keys(props);
  if (keys.length !== 1 || (keys[0] !== INK_KEY && keys[0] !== `:${INK_KEY}`)) return false;
  const ink = props[keys[0]];
  const sheet = isPlain(ink) ? (ink.sheet ?? ink[":sheet"]) : null;
  const page = isPlain(ink) ? (ink.page ?? ink[":page"]) : null;
  return isPlain(sheet) && page == null;
}

// host: the Roam host (marginPull, createBlock, updateString, deleteBlock, group, generateUid, graphName,
// openInSidebar, openBlock, renderBlock, unmount, endPlexusFocus, watchMarginSource, forgetAttrKids, canEdit).
// queue: the session's write queue. passNames(): the session's pass-through names. isGone(): the session ended.
export function createMargin({
  host,
  queue = null,
  passNames = () => host?.passThroughNames?.(),
  isGone = () => false,
  emit = null,
  storage = globalThis.localStorage,
  win = globalThis.window,
  doc = globalThis.document,
  frame = (fn) => (typeof globalThis.requestAnimationFrame === "function" ? globalThis.requestAnimationFrame(fn) : setTimeout(fn, 16)),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  settleMs = SETTLE_MS,
} = {}) {
  let rev = 0;
  let destroyed = false;
  let lastLabels = [];
  const eids = new Map(); // uid -> :db/id, learned from our own reads
  const anchorsById = new Map(); // anchor id -> { uid, quote }, every anchor read so far
  const lastAnchors = new Map(); // anchor id -> { preview, missing? } from the latest read that held it
  const sourceOf = new Map(); // anchor uid -> { uid, title }
  const watchers = new Set();
  // MN-14: handwritten ink of the notes read so far: note uid -> { key, uid, form, props, page, box() }.
  const lastInks = new Map();
  const inkListeners = new Set();

  const pass = () => {
    try { return passNames?.() ?? []; } catch { return []; }
  };

  // pull(pattern, uids) for read.js: entity ids where known. A node that comes back under another uid, or with no
  // uid, is a block that was deleted since: null, and its id is forgotten.
  const pull = (pattern, uids) => {
    if (typeof host?.marginPull !== "function") return null;
    const ids = uids.map((u) => eids.get(u) ?? u);
    let res;
    try { res = host.marginPull(pattern, ids); } catch { return null; }
    if (!Array.isArray(res)) return null;
    return uids.map((u, i) => {
      const n = res[i];
      if (n === undefined) return undefined;
      if (n && n[UID] === u) {
        if (Number.isFinite(n[ID])) eids.set(u, n[ID]);
        return n;
      }
      eids.delete(u);
      return null;
    });
  };

  const notify = () => {
    rev += 1;
    for (const w of watchers) w.poke();
  };

  const gone = () => {
    if (destroyed) return true;
    try { return Boolean(isGone?.()); } catch { return false; }
  };
  const locked = (uid) => {
    if (gone()) return true;
    try { return host?.canEdit?.(uid) === false; } catch { return false; }
  };

  const readNote = (uid) => {
    const res = pull(NOTE_PULL, [uid]);
    if (!Array.isArray(res)) return { tree: null, reason: "offline" };
    if (res[0] === undefined) return { tree: null, reason: "offline" };
    const tree = toTree(res[0]);
    return tree ? { tree } : { tree: null, reason: "missing" };
  };
  const exists = (uid) => {
    const res = pull("[:db/id :block/uid]", [uid]);
    if (!Array.isArray(res) || res[0] === undefined) return null;
    return res[0] !== null;
  };

  const group = (fn, label) => (typeof host?.group === "function" ? host.group(fn, label) : fn());
  const run = (fn) => (queue && typeof queue.run === "function" ? queue.run(fn) : Promise.resolve().then(fn));
  const applyOp = async (op) => {
    if (op.op === "create") await host.createBlock({ parentUid: op.parent, order: op.order ?? "last", uid: op.uid, string: op.string });
    else if (op.op === "update") await host.updateString(op.uid, op.string);
    else if (op.op === "delete") await host.deleteBlock(op.uid);
  };
  const applyOps = (ops, label) => run(() => group(async () => {
    for (const op of ops) await applyOp(op);
  }, label));
  const newUid = () => (typeof host?.generateUid === "function" ? host.generateUid() : undefined);

  const graph = () => {
    try { return String(host?.graphName?.() ?? ""); } catch { return ""; }
  };
  const recent = () => {
    try {
      const raw = JSON.parse(storage?.getItem?.(labelsKey(graph())) || "[]");
      return Array.isArray(raw) ? raw.filter((s) => typeof s === "string" && s).slice(0, RECENT_MAX) : [];
    } catch { return []; }
  };
  const remember = (label) => {
    const next = [label, ...recent().filter((s) => s !== label)].slice(0, RECENT_MAX);
    try { storage?.setItem?.(labelsKey(graph()), JSON.stringify(next)); } catch { /* storage full or off */ }
  };

  const wrote = async (ops, label, noteUid) => {
    try {
      if (ops.length) await applyOps(ops, label);
    } catch {
      try { emit?.("toast", { message: "Couldn't save the margin note change to Roam." }); } catch { /* emit */ }
      return { ok: false, reason: "offline" };
    }
    try { host?.forgetAttrKids?.({ uid: noteUid }); } catch { /* memo only */ }
    notify();
    return { ok: true };
  };

  // Relabel as add-then-remove. A refused add takes back what it made and leaves the old link; a refused removal
  // leaves the note with both labels and says so.
  const swap = async (adds, removes, label, noteUid) => {
    let stage = "add";
    try {
      await run(() => group(async () => {
        const made = [];
        try {
          for (const op of adds) {
            await applyOp(op);
            if (op.op === "create") made.push(op.uid);
          }
        } catch (err) {
          for (const uid of made.reverse()) { try { await host.deleteBlock(uid); } catch { /* the re-read shows what is left */ } }
          throw err;
        }
        stage = "remove";
        for (const op of removes) await applyOp(op);
      }, label));
    } catch {
      const message = stage === "add"
        ? "Couldn't change the label in Roam. The link is as it was."
        : "Roam saved the new label but kept the old one too. The note now has both; remove the old label by hand.";
      try { emit?.("toast", { message }); } catch { /* emit */ }
      try { host?.forgetAttrKids?.({ uid: noteUid }); } catch { /* memo only */ }
      notify();
      return { ok: false, reason: stage === "add" ? "offline" : "partial" };
    }
    try { host?.forgetAttrKids?.({ uid: noteUid }); } catch { /* memo only */ }
    notify();
    return { ok: true };
  };

  const margin = {
    get rev() { return rev; },
    get lastAnchors() { return lastAnchors; },

    async read(anchors) {
      const list = normAnchors(anchors);
      for (const a of list) anchorsById.set(a.id, { uid: a.uid, quote: a.quote });
      const out = readMargin({ anchors: list, pull, passThrough: pass() });
      if (!out.failed) {
        const changed = takeInks(out);
        if (changed.length) tellInk(changed);
        lastLabels = out.labels;
        for (const [id, entry] of out.anchors) lastAnchors.set(id, entry);
        const top = out.sources[0];
        if (top) for (const a of list) if (!sourceOf.has(a.uid)) sourceOf.set(a.uid, { uid: top.uid, title: top.title });
      }
      out.rev = rev;
      return out;
    },

    // MN-14: the handwritten ink a note holds, from the latest read: { uid, form, onPdf, key, box() } or null. box() is
    // ink-note's inkBoxOf, worked out by the read that first saw this stored ink. onPdf: the ink is the note's own and
    // the note sits right under a PDF highlight, so the PDF page draws the same strokes.
    inkOf(noteUid) {
      return lastInks.get(noteUid) ?? null;
    },
    // fn(noteUids) after a read or a write changed the ink of notes on screen. Returns off().
    onInk(fn) {
      if (typeof fn !== "function") return () => {};
      inkListeners.add(fn);
      return () => { inkListeners.delete(fn); };
    },
    // Remove ink: the ink child (a note lifted from a text sheet) or the ink prop (a pen note lifted onto a PDF), in
    // one undo step. The note block and its words stay. The child is deleted only when bareInkChild says so; otherwise
    // only its `plexus-ink` prop goes and the block, its text and its children stay.
    async removeInk({ note } = {}) {
      if (typeof note !== "string" || !note) return { ok: false, reason: "not-found" };
      const ink = lastInks.get(note);
      if (!ink) return { ok: false, reason: "not-found" };
      if (locked(note)) return { ok: false, reason: "locked" };
      const there = exists(ink.uid);
      if (there === null) return { ok: false, reason: "offline" };
      if (!there) return { ok: false, reason: "missing" };
      const canDrop = typeof host?.dropProp === "function";
      if (ink.form === "self" && !canDrop) return { ok: false, reason: "offline" };
      try {
        await run(() => group(async () => {
          // MN14-F: the child goes only when a read made now shows it is still just the lift's marker; anything the
          // user put in or under it (a transcription, an edit, a nested pen note) keeps the block and loses the prop.
          let bare = false;
          if (ink.form === "child") {
            const res = pull(INK_CHILD_PULL, [ink.uid]);
            bare = Array.isArray(res) && bareInkChild(res[0]);
          }
          if (bare) await host.deleteBlock(ink.uid);
          else if (canDrop) await host.dropProp(ink.uid, INK_KEY);
          else throw new Error("no dropProp");
        }, "Remove ink"));
      } catch {
        try { emit?.("toast", { message: "Couldn't remove the ink in Roam." }); } catch { /* emit */ }
        return { ok: false, reason: "offline" };
      }
      lastInks.delete(note);
      tellInk([note]);
      notify();
      return { ok: true };
    },

    checkLabel(label) {
      return coreCheckLabel(label, { passThrough: pass() });
    },

    labels() {
      const mine = recent();
      const seen = new Set(mine);
      const suggested = [];
      const add = (name) => {
        if (suggested.length >= SUGGEST_MAX || typeof name !== "string") return;
        const c = margin.checkLabel(name);
        if (!c.ok || seen.has(c.label)) return;
        seen.add(c.label);
        suggested.push(c.label);
      };
      add(DEFAULT_LABEL);
      for (const l of lastLabels) add(l);
      let compass = [];
      try { compass = readCompassRelations(win); } catch { compass = []; }
      for (const r of compass) add(r?.id);
      return { recent: mine, suggested };
    },

    async addNote({ anchor, text = "" } = {}) {
      const uid = anchorUidOf(anchor);
      if (!uid) return { ok: false, reason: "missing" };
      if (locked(uid)) return { ok: false, reason: "locked" };
      const there = exists(uid);
      if (there === null) return { ok: false, reason: "offline" };
      if (!there) return { ok: false, reason: "missing" };
      let made = null;
      try {
        made = await run(() => group(() => host.createBlock({ parentUid: uid, order: "last", string: String(text ?? "") }), "Margin note"));
      } catch {
        try { emit?.("toast", { message: "Couldn't add the margin note in Roam." }); } catch { /* emit */ }
        return { ok: false, reason: "offline" };
      }
      if (typeof made !== "string" || !made) return { ok: false, reason: "offline" };
      notify();
      return { ok: true, uid: made };
    },

    async link({ note, target, label = DEFAULT_LABEL, quote = null } = {}) {
      if (typeof note !== "string" || !note || typeof target !== "string" || !target) return { ok: false, reason: "bad-target" };
      if (locked(note)) return { ok: false, reason: "locked" };
      const checked = margin.checkLabel(label ?? DEFAULT_LABEL);
      if (!checked.ok) return checked;
      const { tree, reason } = readNote(note);
      if (!tree) return { ok: false, reason };
      const there = exists(target);
      if (there === null) return { ok: false, reason: "offline" };
      if (!there) return { ok: false, reason: "missing" };
      const plan = planLink(tree, { target, label: checked.label, quote: typeof quote === "string" && quote.trim() ? quote : null, newUid, passThrough: pass() });
      if (!plan.ok) return { ok: false, reason: plan.reason };
      const res = await wrote(plan.ops, "Margin link", note);
      if (res.ok) remember(checked.label);
      return res;
    },

    async unlink({ note, link } = {}) {
      if (typeof note !== "string" || !note || !link || typeof link !== "object") return { ok: false, reason: "not-found" };
      if (link.implicit || link.form === "parent") return { ok: false, reason: "not-found" };
      if (locked(note)) return { ok: false, reason: "locked" };
      const { tree, reason } = readNote(note);
      if (!tree) return { ok: false, reason };
      const plan = planUnlink(tree, link);
      if (!plan.ok) return { ok: false, reason: plan.reason };
      return wrote(plan.ops, "Margin unlink", note);
    },

    async relabel({ note, link, label } = {}) {
      if (typeof note !== "string" || !note || !link || typeof link !== "object") return { ok: false, reason: "not-found" };
      if (link.implicit || link.form === "parent") return { ok: false, reason: "not-found" };
      if (locked(note)) return { ok: false, reason: "locked" };
      const checked = margin.checkLabel(label);
      if (!checked.ok) return checked;
      const { tree, reason } = readNote(note);
      if (!tree) return { ok: false, reason };
      const plan = planRelabel(tree, link, checked.label, { newUid, passThrough: pass() });
      if (!plan.ok) return { ok: false, reason: plan.reason };
      // The core plans the old link's removal, then the new link. Written in that order, a refused create would leave
      // the note with no link at all: write the new link first, remove the old one after (same final tree, since every
      // link create goes last), in one undo step.
      const cut = planUnlink(tree, link);
      const n = cut.ok ? cut.ops.length : 0;
      const split = n > 0 && plan.ops.length > n && JSON.stringify(plan.ops.slice(0, n)) === JSON.stringify(cut.ops);
      const res = split ? await swap(plan.ops.slice(n), plan.ops.slice(0, n), "Margin label", note) : await wrote(plan.ops, "Margin label", note);
      if (res.ok) remember(checked.label);
      return res;
    },

    open(uid, { where = "sidebar" } = {}) {
      const id = anchorUidOf(uid);
      if (!id) return false;
      try {
        if (where === "main") host?.openBlock?.(id);
        else host?.openInSidebar?.(id, "block");
        return true;
      } catch { return false; }
    },

    // onChange runs at most once per animation frame: after our own writes, on refresh() and when the document
    // becomes visible again, at once; when the anchors' source changes (the reader's page watch when there is one,
    // else one light pull watch per source), SETTLE_MS after the last of a run of changes, so typing a note does not
    // re-read every highlight on each save. Notes elsewhere in the graph that change meanwhile are read at the next
    // of these.
    watch(anchors, onChange) {
      if (typeof onChange !== "function" || destroyed) return () => {};
      const list = normAnchors(anchors);
      const w = {
        pending: false,
        timer: null,
        offs: [],
        unsettle() {
          if (w.timer == null) return;
          try { clearTimer(w.timer); } catch { /* gone */ }
          w.timer = null;
        },
        settle() {
          if (!watchers.has(w) || destroyed) return;
          w.unsettle();
          w.timer = setTimer(() => { w.timer = null; w.poke(); }, settleMs);
        },
        poke() {
          // A read now covers a waiting source notice.
          w.unsettle();
          if (w.pending || !watchers.has(w)) return;
          w.pending = true;
          frame(() => {
            w.pending = false;
            if (!watchers.has(w) || destroyed) return;
            try { onChange(rev); } catch (err) { console.error("[plexus margin] watch", err); }
          });
        },
      };
      watchers.add(w);
      w.offs.push(() => w.unsettle());
      const src = sourceFor(list);
      if (src && typeof host?.watchMarginSource === "function") {
        try {
          w.offs.push(host.watchMarginSource(src, () => { rev += 1; w.settle(); }));
        } catch { /* no source watch: writes, refresh and visibility still tell */ }
      }
      armVisibility();
      return () => {
        if (!watchers.delete(w)) return;
        for (const off of w.offs.splice(0)) { try { off?.(); } catch { /* already off */ } }
        disarmVisibility();
      };
    },

    // The pane became visible again, or something else told the pane to look: every watch fires once.
    refresh() {
      if (!destroyed) notify();
    },

    kitHost({ doc: kitDoc = doc, root = null } = {}) {
      return createKitHost({ margin, host, doc: kitDoc, root, anchorOf: (id) => anchorsById.get(id) ?? null });
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const w of [...watchers]) for (const off of w.offs.splice(0)) { try { off?.(); } catch { /* already off */ } }
      watchers.clear();
      visCount = 1;
      disarmVisibility();
      eids.clear();
      anchorsById.clear();
      lastAnchors.clear();
      sourceOf.clear();
      lastInks.clear();
      inkListeners.clear();
    },

    stats() {
      return { rev, watchers: watchers.size, eids: eids.size, anchors: anchorsById.size };
    },
  };

  // The read's inks against the ones kept: notes read now with new, changed or gone ink. Notes this read did not
  // hold keep theirs (another pane may show them).
  function takeInks(out) {
    const changed = [];
    const inks = out.inks instanceof Map ? out.inks : new Map();
    for (const n of out.notes || []) {
      const id = n?.uid;
      if (typeof id !== "string") continue;
      const got = inks.get(id);
      const had = lastInks.get(id);
      if (!got) {
        if (had) { lastInks.delete(id); changed.push(id); }
        continue;
      }
      const key = inkKeyOf(got);
      if (had?.key === key) continue;
      // The box is worked out here, once per stored ink, so a note that scrolls into the mount range only draws.
      const box = inkBoxOf(got.props, { page: got.page });
      lastInks.set(id, { key, uid: got.uid, form: got.form, onPdf: got.onPdf === true, box: () => box });
      changed.push(id);
    }
    return changed;
  }
  function tellInk(ids) {
    for (const fn of [...inkListeners]) { try { fn(ids); } catch (err) { console.error("[plexus margin] ink", err); } }
  }

  function sourceFor(list) {
    if (!list.length) return null;
    const known = list.map((a) => sourceOf.get(a.uid)).find(Boolean);
    if (known) return known;
    const res = pull(SOURCE_PULL, [list[0].uid]);
    const up = Array.isArray(res) ? res[0]?.[":block/_children"]?.[0] : null;
    if (!up || typeof up[UID] !== "string") return null;
    const src = { uid: up[UID], title: typeof up[":node/title"] === "string" ? up[":node/title"] : null };
    sourceOf.set(list[0].uid, src);
    return src;
  }

  function inkKeyOf(got) {
    const p = got.props?.[INK_KEY] ?? got.props?.[`:${INK_KEY}`] ?? {};
    const paths = p.paths ?? p[":paths"] ?? [];
    const first = typeof paths[0] === "string" ? paths[0].slice(0, 32) : "";
    const last = typeof paths[paths.length - 1] === "string" ? paths[paths.length - 1].slice(-32) : "";
    const sheet = p.sheet ?? p[":sheet"];
    return [got.form, got.onPdf === true ? "pdf" : "", got.uid, p.color ?? p[":color"] ?? "", paths.length, first, last, JSON.stringify(sheet ?? null), got.page ? `${got.page.w}x${got.page.h}` : ""].join("|");
  }

  let visCount = 0;
  const onVisible = () => {
    if (doc?.visibilityState === "hidden") return;
    notify();
  };
  function armVisibility() {
    visCount += 1;
    if (visCount === 1) doc?.addEventListener?.("visibilitychange", onVisible);
  }
  function disarmVisibility() {
    if (visCount <= 0) return;
    visCount -= 1;
    if (visCount === 0) doc?.removeEventListener?.("visibilitychange", onVisible);
  }

  return margin;
}
