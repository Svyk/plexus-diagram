// R7 A1-a: Delete board from an Atlas tile, end to end. One fresh read when the dialog is asked for (never on open, pan,
// zoom or hover), one Roam write for the delete, then the tile fades, the level closes the gap and every store keyed
// by the deleted uids lets go. Undo rebuilds the subtree with the same uids, paced under the write cap.
import { plural, planChanged, readDeletePlan, rebuildSnapshot, UNDO_MS } from "../model/board-delete.js";
import { createDeleteDialog } from "./board-delete-dialog.js";

// Toast progress shows once a rebuild has run this long.
const PROGRESS_AFTER_MS = 1000;
// The longest a delete waits for its tiles to fade (the view's fade is 160 ms).
const DROP_WAIT_MS = 1000;
const CHANGED_NOTE = "The board changed while this was open. These are the numbers now: confirm again.";
// Roam's own undo (Cmd+Z) can bring a deleted board back while the Atlas is open. The index does not watch Roam, so for
// the undo window the deleter looks for the board once a second (one pull by uid) and refreshes the index when it is back.
const RESTORE_POLL_MS = 1000;

const REFERRER_PULL = "[:block/uid :block/string]";
// R7 A6: how far a stopped rebuild got, blocks and (when there are any) the links elsewhere.
function partialText(plan, res) {
  const b = res.blocks || { back: res.back, total: res.total };
  const r = res.refs || { back: 0, total: 0 };
  const blocks = `${b.back.toLocaleString("en-US")} of ${plural(b.total, "block")}`;
  const links = r.total ? ` and ${r.back.toLocaleString("en-US")} of ${plural(r.total, "link")} elsewhere` : "";
  return `Restored ${blocks}${links} of "${plan.title}"`;
}

export function createBoardDeleter({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis.window,
  host,
  index = () => null,
  view = () => null,
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  motion = () => true,
  busy = () => null, // uids -> reason the delete must wait, or null
  forget = () => [], // uids -> at once: open surfaces, tabs and caches of the deleted boards
  // R7 A3: uids -> the per-board stored values (camera, arranged spot, recent and visited, collapsed, sketch, sidebar
  // mode), removed when the undo window ends without an Undo; returns the keys removed.
  forgetStored = () => [],
  forgetShell = () => {}, // uids -> the shell's own lists (recent, visited, arranged)
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => { later(resolve, ms); }),
  docToast = null, // R7 A3: the page's own toast ({ message, ms, action } -> { update, close }) for when the map is closed
  changed = () => {}, // R8 LA-b: uids -> after a delete, a rebuild (whole or part) and a board Roam's undo brought back
} = {}) {
  let dialog = null;
  let working = false;
  let last = null;
  let deleted = null; // R7 A2: the plan whose delete went through (the dialog then hands the keyboard to the map)
  let mapClosing = false;
  // R7 A3: deleted boards whose Undo is still open, oldest first: { plan, partial }. They share one window that ends
  // UNDO_MS after the newest delete, counted in RESTORE_POLL_MS looks (a tick count, not a clock: bounded however
  // `later` runs). Each look also finds a board that Roam's own undo (Cmd+Z) brought back. A rebuild that stopped
  // part-way (`partial`) keeps its entry until it completes or its toast is dismissed.
  let pending = [];
  let looksLeft = 0;
  let stopTicker = null;
  let offerHandle = null;
  let offerPlan = null;
  const msLeft = () => looksLeft * RESTORE_POLL_MS;
  const entryOf = (plan) => pending.find((e) => e.plan === plan) || null;
  const drop = (entry) => { pending = pending.filter((e) => e !== entry); };
  const tell = (uids) => { try { changed([...(uids || [])]); } catch { /* listeners */ } };

  const toast = (opts, { page = false } = {}) => {
    const v = view();
    if (!page && !mapClosing && v?.isOpen?.()) return v.toast(opts);
    // The map is closed: the page's own toast says it, so nothing is lost without a word.
    if (typeof docToast === "function" && opts?.message) {
      try { return docToast({ message: opts.message, ms: opts.ms, action: opts.action }) || { update() {}, close() {} }; } catch { /* page */ }
    }
    return { update() {}, close() {} };
  };

  // The toast offers Undo for the newest board that can be rebuilt, for the time left in the window.
  function offer({ page = false } = {}) {
    offerHandle?.close?.();
    offerHandle = null;
    offerPlan = null;
    if (looksLeft <= 0) return;
    const e = [...pending].reverse().find((x) => !x.partial && x.plan.undoable);
    if (!e) return;
    const plan = e.plan;
    offerPlan = plan;
    offerHandle = toast({
      message: `Deleted "${plan.title}" (${plural(plan.summary.blocks, "block")})`,
      ms: msLeft(),
      keep: true,
      action: { label: "Undo", run: () => { void undo(plan); } },
    }, { page });
  }

  function look() {
    stopTicker = null;
    looksLeft = Math.max(0, looksLeft - 1);
    if (!working) {
      for (const e of [...pending]) {
        if (e.partial || !exists(e.plan.uid)) continue;
        // Roam's own undo brought it back.
        drop(e);
        if (last?.uid === e.plan.uid) last.undone = true;
        const ix = index();
        try { ix?.touchAll?.(); } catch { /* index */ }
        try { void ix?.refresh?.(); } catch { /* index */ }
        tell(e.plan.boardUids);
        const wasOffered = offerPlan === e.plan;
        if (wasOffered) offer();
        toast({ message: `Restored "${e.plan.title}"`, ms: 3000 });
      }
    }
    if (looksLeft <= 0) { endWindow(); return; }
    if (pending.some((e) => !e.partial)) stopTicker = later(look, RESTORE_POLL_MS);
  }
  function startWindow(plan) {
    pending.push({ plan, partial: false });
    looksLeft = Math.ceil(UNDO_MS / RESTORE_POLL_MS);
    if (!stopTicker) stopTicker = later(look, RESTORE_POLL_MS);
  }
  // The boards stay deleted: their stored values go now (an Undo or Roam's own undo inside the window left them).
  function forgetFor(plan) {
    let keys = [];
    try { keys = forgetStored(plan.boardUids) || []; } catch { keys = []; }
    if (last?.uid === plan.uid) last.keys = [...last.keys, ...keys];
  }
  function endWindow() {
    if (stopTicker) { try { stopTicker(); } catch { /* timer */ } }
    stopTicker = null;
    looksLeft = 0;
    for (const e of pending) if (!e.partial) forgetFor(e.plan);
    pending = pending.filter((e) => e.partial);
    offerHandle?.close?.();
    offerHandle = null;
    offerPlan = null;
  }

  const fresh = {
    pull: (pattern, eid) => host?.api?.data?.pull?.(pattern, eid) ?? null,
    pullMany: (pattern, uids) => host?.pullMany?.(pattern, uids) ?? [],
  };
  const exists = (uid) => {
    try { return Boolean(host?.blockExists?.(uid)); } catch { return true; }
  };
  const busyWhy = (uids) => {
    try { return busy(uids) || null; } catch { return null; }
  };

  const readPlan = (uid) => {
    const followUids = [];
    try { for (const e of index()?.entries?.() || []) if (e?.follow && e.uid) followUids.push(e.uid); } catch { /* index */ }
    try { return readDeletePlan(fresh, uid, { followUids }); } catch { return null; }
  };

  function ask(uid) {
    if (!uid || working || dialog?.isOpen?.()) return null;
    const why = busyWhy([uid]);
    if (why) { toast({ message: why, ms: 3500 }); return null; }
    const plan = readPlan(uid);
    if (!plan) { toast({ message: "This board no longer exists", ms: 3000 }); return null; }
    const inner = busyWhy([...plan.summary.uids]);
    if (inner) { toast({ message: inner, ms: 3500 }); return null; }
    const before = doc?.activeElement ?? null;
    let motionOn = true;
    try { motionOn = motion() !== false; } catch { motionOn = true; }
    // R7 A3: the plan the dialog shows now (a fresh read at confirm may replace it).
    let shown = plan;
    dialog = createDeleteDialog({
      doc,
      win,
      plan,
      motion: motionOn,
      later,
      onConfirm: async () => {
        const res = await confirm(shown);
        if (res?.changed) {
          shown = res.changed;
          dialog?.update?.(shown, CHANGED_NOTE);
          return "changed";
        }
        if (res?.ok) shown = res.plan;
        return Boolean(res?.ok);
      },
      onClose: () => {
        dialog = null;
        if (mapClosing || !view()?.isOpen?.()) return; // the map closed: the keyboard stays where the page put it
        // R7 A2: after a delete the map takes the keyboard back (the tile that took the deleted one's place has the
        // focus); a cancel gives it back to where it was.
        if (deleted === shown) { try { view()?.claimFocus?.(); } catch { /* focus */ } return; }
        if (working) return;
        // The menu item that opened the dialog is gone by now: the map takes the keyboard back.
        if (before?.isConnected && before !== doc?.body) { try { before.focus?.({ preventScroll: true }); } catch { /* focus */ } }
        else { try { view()?.claimFocus?.(); } catch { /* focus */ } }
      },
    });
    return dialog;
  }

  // The write, then (not awaited by the dialog) the fade, the index and the stores. R7 A3: the plan is read again right
  // before the write; when what the dialog showed has changed, nothing is deleted and the dialog shows the new plan
  // ({ changed }). Otherwise the fresh plan is the one deleted, snapshotted and settled ({ ok }).
  async function confirm(shown) {
    if (working) return { ok: false };
    const plan = exists(shown.uid) ? readPlan(shown.uid) : null;
    if (!plan) {
      toast({ message: "This board no longer exists", ms: 3000 });
      return { ok: false };
    }
    if (planChanged(shown, plan)) return { changed: plan };
    const why = busyWhy([...plan.summary.uids]);
    if (why) { toast({ message: why, ms: 3500 }); return { ok: false }; }
    working = true;
    try {
      await host.deleteBlock(plan.uid);
    } catch (error) {
      working = false;
      console.warn("[plexus-diagram] Delete board failed", plan.uid, error);
      toast({ message: "Could not delete the board", ms: 3500 });
      return { ok: false };
    }
    deleted = plan;
    readAfter(plan);
    void settle(plan);
    return { ok: true, plan };
  }

  // R7 A6: what Roam's delete left in each outside referrer (it rewrites every link into the board into the target's
  // text in the same write). One read; Undo puts a referrer back only while it still says this.
  function readAfter(plan) {
    const refs = plan?.snapshot?.refs;
    if (!Array.isArray(refs) || !refs.length) return;
    let rows = [];
    try { rows = fresh.pullMany(REFERRER_PULL, refs.map((r) => r.uid)) || []; } catch { rows = []; }
    const now0 = new Map();
    for (const row of rows) if (row?.[":block/uid"]) now0.set(row[":block/uid"], typeof row[":block/string"] === "string" ? row[":block/string"] : null);
    for (const r of refs) r.after = now0.has(r.uid) ? now0.get(r.uid) : null;
  }
  const readString = (uid) => {
    try {
      const row = fresh.pull(REFERRER_PULL, [":block/uid", uid]);
      return typeof row?.[":block/string"] === "string" ? row[":block/string"] : null;
    } catch { return null; }
  };

  // R7 A3: the fade is only for the eye. It is skipped when the map is closed and never waited on longer than
  // DROP_WAIT_MS; the index, the stores and the Undo offer run whatever happened to it.
  async function settle(plan) {
    try {
      const v = view();
      if (v?.isOpen?.()) await Promise.race([Promise.resolve(v.dropTiles?.(plan.boardUids)), sleep(DROP_WAIT_MS)]);
    } catch { /* fade */ }
    try {
      try { index()?.removeBoards?.(plan.boardUids); } catch { /* index */ }
      let keys = [];
      try { keys = forget(plan.boardUids) || []; } catch { keys = []; }
      try { forgetShell(plan.boardUids); } catch { /* lists */ }
      tell(plan.boardUids);
      last = { uid: plan.uid, keys, undone: false };
      startWindow(plan);
      if (plan.undoable) offer();
      else toast({ message: `Deleted "${plan.title}" (${plural(plan.summary.blocks, "block")})`, ms: 6000 });
    } finally {
      working = false;
    }
  }

  // R7 A3: a rebuild that stopped part-way keeps its Retry (it continues: blocks already back are skipped) until it
  // completes or the toast is dismissed; the board's root being back does not refuse a second run.
  async function undo(plan) {
    if (working || !plan?.snapshot) return false;
    if (offerPlan === plan) {
      offerHandle?.close?.();
      offerHandle = null;
      offerPlan = null;
    }
    if (!exists(plan.snapshot.parentUid)) {
      toast({ message: "The place this board was in is gone; it cannot come back", ms: 4000 });
      return false;
    }
    working = true;
    const started = now();
    let handle = null;
    try {
      const res = await rebuildSnapshot(plan.snapshot, {
        create: (op) => host.createBlock({
          parentUid: op.parentUid,
          order: op.order,
          uid: op.uid,
          string: op.string,
          props: op.props,
          open: op.open,
          viewType: op.viewType,
          heading: op.heading,
          textAlign: op.textAlign,
        }),
        update: (uid, string) => host.updateString(uid, string),
        read: readString,
        exists,
        sleep,
        now,
        onProgress: ({ done, total }) => {
          if (now() - started < PROGRESS_AFTER_MS) return;
          const text = `Restoring "${plan.title}": ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
          if (!handle) handle = toast({ message: text, ms: 0 });
          else handle.update(text);
        },
      });
      if (last?.uid === plan.uid) last.undone = res.ok;
      const ix = index();
      try { ix?.touchAll?.(); } catch { /* index */ }
      try { void ix?.refresh?.(); } catch { /* index */ }
      tell(plan.boardUids);
      handle?.close?.();
      if (!res.ok) {
        if (res.error) console.warn("[plexus-diagram] Undo delete stopped", plan.uid, res.error);
        let e = entryOf(plan);
        if (!e) { e = { plan, partial: true }; pending.push(e); }
        e.partial = true;
        toast({
          onDismiss: () => {
            drop(e);
            if (!exists(plan.uid)) forgetFor(plan);
          },
          message: partialText(plan, res),
          ms: 0,
          dismiss: true,
          action: { label: "Retry", run: () => { void undo(plan); } },
        });
        return false;
      }
      const e = entryOf(plan);
      if (e) drop(e);
      // The next board in the window is offered first; the Restored line then shows under its Undo.
      if (!offerHandle) offer();
      const kept = res.changed?.length || 0;
      // R7 A6: links the user changed while the board was gone keep what they say now.
      const keptText = kept ? ` ${plural(kept, "link")} elsewhere ${kept === 1 ? "was" : "were"} edited meanwhile and ${kept === 1 ? "was" : "were"} left as ${kept === 1 ? "it is" : "they are"}.` : "";
      toast({ message: kept ? `Restored "${plan.title}".${keptText}` : `Restored "${plan.title}"`, ms: kept ? 6000 : 3000 });
      // R7 A2: the restored board's tile takes the focus once it shows again.
      if (res.ok) { try { view()?.focusOnArrival?.(plan.uid); } catch { /* focus */ } }
      return res.ok;
    } catch (error) {
      console.warn("[plexus-diagram] Undo delete failed", plan.uid, error);
      handle?.close?.();
      toast({ message: "Could not restore every block of the board", ms: 4000 });
      return false;
    } finally {
      working = false;
    }
  }

  return {
    ask,
    undo,
    isOpen: () => Boolean(dialog?.isOpen?.()),
    working: () => working,
    last: () => (last ? { ...last, keys: [...last.keys] } : null),
    pending: () => pending.length,
    // The extension going: no Undo can come any more, so the stored values of boards still in the window go.
    close() { endWindow(); pending = []; dialog?.close?.(); },
    // R7 A3: the map is hiding: the dialog goes with it, and an open Undo moves to the page's own toast for the time
    // left.
    mapClosed() {
      mapClosing = true;
      try { dialog?.close?.(); } finally { mapClosing = false; }
      if (offerPlan && looksLeft > 0) {
        offerHandle = null; // the map's toast goes with the map
        offer({ page: true });
      }
    },
  };
}
