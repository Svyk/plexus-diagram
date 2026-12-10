// R7 A1-a: Delete board from an Atlas tile, end to end. One fresh read when the dialog is asked for (never on open, pan,
// zoom or hover), one Roam write for the delete, then the tile fades, the level closes the gap and every store keyed
// by the deleted uids lets go. Undo rebuilds the subtree with the same uids, paced under the write cap.
import { planChanged, readDeletePlan, rebuildSnapshot, UNDO_MS } from "../model/board-delete.js";
import { createDeleteDialog } from "./board-delete-dialog.js";

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// Toast progress shows once a rebuild has run this long.
const PROGRESS_AFTER_MS = 1000;
// The longest a delete waits for its tiles to fade (the view's fade is 160 ms).
const DROP_WAIT_MS = 1000;
const CHANGED_NOTE = "The board changed while this was open. These are the numbers now: confirm again.";
// Roam's own undo (Cmd+Z) can bring a deleted board back while the Atlas is open. The index does not watch Roam, so for
// the undo window the deleter looks for the board once a second (one pull by uid) and refreshes the index when it is back.
const RESTORE_POLL_MS = 1000;

export function createBoardDeleter({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis.window,
  host,
  index = () => null,
  view = () => null,
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  motion = () => true,
  busy = () => null, // uids -> reason the delete must wait, or null
  forget = () => [], // uids -> storage keys removed (the feature's stores)
  forgetShell = () => {}, // uids -> the shell's own lists (recent, visited, arranged)
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => { later(resolve, ms); }),
} = {}) {
  let dialog = null;
  let working = false;
  let last = null;
  let deleted = null; // R7 A2: the plan whose delete went through (the dialog then hands the keyboard to the map)
  let stopWatch = null;
  let mapClosing = false;

  const stopRestoreWatch = () => {
    if (stopWatch) { try { stopWatch(); } catch { /* timer */ } }
    stopWatch = null;
  };
  // A tick count, not a clock: bounded however `later` runs.
  function watchRestore(plan, handle) {
    stopRestoreWatch();
    let left = Math.ceil(UNDO_MS / RESTORE_POLL_MS);
    const tick = () => {
      stopWatch = null;
      left -= 1;
      if (!working && exists(plan.uid)) {
        if (last?.uid === plan.uid) last.undone = true;
        const ix = index();
        try { ix?.touchAll?.(); } catch { /* index */ }
        try { void ix?.refresh?.(); } catch { /* index */ }
        handle?.close?.();
        toast({ message: `Restored "${plan.title}"`, ms: 3000 });
        return;
      }
      if (left > 0) stopWatch = later(tick, RESTORE_POLL_MS);
    };
    stopWatch = later(tick, RESTORE_POLL_MS);
  }

  const toast = (opts) => {
    const v = view();
    return v?.isOpen?.() ? v.toast(opts) : { update() {}, close() {} };
  };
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
    void settle(plan);
    return { ok: true, plan };
  }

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
      last = { uid: plan.uid, keys, undone: false };
      const message = `Deleted "${plan.title}" (${plural(plan.summary.blocks, "block")})`;
      const handle = plan.undoable
        ? toast({ message, ms: UNDO_MS, action: { label: "Undo", run: () => { void undo(plan); } } })
        : toast({ message, ms: 6000 });
      watchRestore(plan, handle);
    } finally {
      working = false;
    }
  }

  // R7 A3: a rebuild that stopped part-way keeps its Retry (it continues: blocks already back are skipped) until it
  // completes or the toast is dismissed; the board's root being back does not refuse a second run.
  async function undo(plan) {
    if (working || !plan?.snapshot) return false;
    stopRestoreWatch();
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
        exists,
        sleep,
        now,
        onProgress: ({ done, total }) => {
          if (now() - started < PROGRESS_AFTER_MS) return;
          const text = `Restoring "${plan.title}": ${done} of ${total} blocks`;
          if (!handle) handle = toast({ message: text, ms: 0 });
          else handle.update(text);
        },
      });
      if (last?.uid === plan.uid) last.undone = res.ok;
      const ix = index();
      try { ix?.touchAll?.(); } catch { /* index */ }
      try { void ix?.refresh?.(); } catch { /* index */ }
      handle?.close?.();
      if (!res.ok) {
        if (res.error) console.warn("[plexus-diagram] Undo delete stopped", plan.uid, res.error);
        toast({
          message: `Restored ${res.back.toLocaleString("en-US")} of ${plural(res.total, "block")} of "${plan.title}"`,
          ms: 0,
          dismiss: true,
          action: { label: "Retry", run: () => { void undo(plan); } },
        });
        return false;
      }
      toast({ message: `Restored "${plan.title}"`, ms: 3000 });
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
    close() { stopRestoreWatch(); dialog?.close?.(); },
    // R7 A3: the map is hiding: the dialog goes with it.
    mapClosed() {
      mapClosing = true;
      try { dialog?.close?.(); } finally { mapClosing = false; }
    },
  };
}
