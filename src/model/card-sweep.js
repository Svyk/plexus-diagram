// E3-B: sliced, low-budget card-cache sweep scheduler.
// Waits for first user input (+ quiet) or a quiet period after install, never runs while a board open is pending or a
// gesture is active, and yields each idle slice at CARD_SWEEP_SLICE_MS (12 ms), requestIdleCallback deadline, or
// CARD_SWEEP_SLICE_BLOCKS blocks read.

export const CARD_SWEEP_SLICE_MS = 12;
export const CARD_SWEEP_SLICE_BLOCKS = 80;
export const CARD_SWEEP_FIRST_QUIET_MS = 8000;
export const CARD_SWEEP_INPUT_QUIET_MS = 1200;
export const CARD_SWEEP_DEFER_MS = 400;

export function createCardSweep({
  budget,
  now = () => Date.now(),
  setTimer = (fn, ms) => {
    const id = setTimeout(fn, ms);
    try { id?.unref?.(); } catch { /* fake timer */ }
    return id;
  },
  clearTimer = (id) => { try { clearTimeout(id); } catch { /* gone */ } },
  active = () => true,
  isBlocked = () => false,
  discoverBoards = null,
  boardUids = () => [],
  editSeen = new Map(),
  readStamps,
  shownBoards = () => new Map(),
  cardListJob = null,
  fallbackPull = null,
  onBoardCards = () => {},
  onBoardGone = () => {},
  onLiveBoard = () => {},
  scanChips = () => {},
  onFinish = () => {},
  sliceMs = CARD_SWEEP_SLICE_MS,
  maxSliceBlocks = CARD_SWEEP_SLICE_BLOCKS,
  firstQuietMs = CARD_SWEEP_FIRST_QUIET_MS,
  inputQuietMs = CARD_SWEEP_INPUT_QUIET_MS,
  deferMs = CARD_SWEEP_DEFER_MS,
  partMs = 4,
} = {}) {
  let stopped = false;
  let cancelJob = null;
  let firstTimer = null;
  let deferTimer = null;
  let offFirstInput = null;
  let sweep = null; // { started, next, due, i, scannedAt, activeJob }
  let pendingStart = false;
  let firstEarliest = 0;
  let sliceDeadline = null;
  let sliceBlocks = 0;

  const blocked = () => {
    try { if (isBlocked()) return true; } catch { /* ignore */ }
    try { if (budget?.held?.()) return true; } catch { /* ignore */ }
    return false;
  };

  const clearFirstListeners = () => {
    if (!offFirstInput) return;
    const off = offFirstInput;
    offFirstInput = null;
    try { off(); } catch { /* gone */ }
  };

  const clearFirstTimer = () => {
    if (firstTimer != null) {
      clearTimer(firstTimer);
      firstTimer = null;
    }
  };

  const clearDeferTimer = () => {
    if (deferTimer != null) {
      clearTimer(deferTimer);
      deferTimer = null;
    }
  };

  const onFirstInput = () => {
    clearFirstListeners();
    clearFirstTimer();
    if (stopped) return;
    const wait = Math.max(inputQuietMs, firstEarliest - now());
    firstTimer = setTimer(() => {
      firstTimer = null;
      if (!stopped && active()) start();
    }, wait);
  };

  const scheduleDefer = () => {
    if (stopped || deferTimer != null) return;
    deferTimer = setTimer(() => {
      deferTimer = null;
      if (stopped || !active()) return;
      if (blocked()) { scheduleDefer(); return; }
      if (sweep || pendingStart) runSweep();
    }, deferMs);
  };

  const finish = () => {
    const started = sweep?.started ?? now();
    sweep = null;
    pendingStart = false;
    cancelJob = null;
    clearDeferTimer();
    onFinish(started);
    return true;
  };

  const maybeScanChips = () => {
    if (!sweep) return;
    if (now() - sweep.scannedAt > 2000) {
      sweep.scannedAt = now();
      scanChips();
    }
  };

  const cardsDue = (uids, next) => uids.filter(
    (uid) => !(editSeen.has(uid) && editSeen.get(uid) === (next.has(uid) ? next.get(uid) : null)),
  );

  const part = (deadline) => {
    if (stopped || !active()) {
      cancelJob = null;
      sweep = null;
      pendingStart = false;
      return true;
    }
    if (blocked()) {
      cancelJob = null;
      pendingStart = true;
      scheduleDefer();
      return true;
    }
    if (sliceDeadline !== deadline) {
      sliceDeadline = deadline;
      sliceBlocks = 0;
    }
    if (!sweep) {
      sweep = { started: now(), next: null, due: null, i: 0, scannedAt: now(), activeJob: null, pagePdfCache: new Map() };
    }
    if (!sweep.next) {
      if (typeof discoverBoards === "function") {
        try { discoverBoards(); } catch { /* keep cached uids if discovery fails */ }
      }
      const uids = [...boardUids()];
      const next = readStamps(uids);
      const due = cardsDue(uids, next);
      sweep.next = next;
      sweep.due = due;
      if (!due.length) return finish();
      return "yield";
    }

    const shown = shownBoards();
    const { next, due } = sweep;

    if (!sweep.activeJob) {
      while (sweep.i < due.length) {
        const uid = due[sweep.i++];
        const stamp = next.has(uid) ? next.get(uid) : null;
        if (editSeen.has(uid) && editSeen.get(uid) === stamp) continue;
        if (next.gone?.has(uid)) {
          editSeen.set(uid, null);
          onBoardGone(uid);
          continue;
        }
        if (shown.has(uid)) {
          const board = shown.get(uid);
          if (board) {
            editSeen.set(uid, stamp);
            onLiveBoard(board);
          }
          continue;
        }
        if (typeof cardListJob === "function") {
          let job = null;
          try { job = cardListJob(uid, { pagePdfCache: sweep.pagePdfCache }); } catch { job = null; }
          if (job && typeof job.step === "function") {
            sweep.activeJob = { uid, stamp, job, lastRead: 0 };
            break;
          }
        }
        // Fallback when the host does not expose cardListJob (e.g. legacy test stubs): 1 board per slice.
        if (typeof fallbackPull === "function") {
          if (sliceBlocks > 0) {
            sweep.i -= 1;
            return "yield";
          }
          fallbackPull(uid, next);
          sliceBlocks += maxSliceBlocks;
          if (sweep.i >= due.length) return finish();
          maybeScanChips();
          return "yield";
        }
      }
      if (!sweep.activeJob) return finish();
    }

    // Step the active board's card-list job.
    const activeJob = sweep.activeJob;
    if (shown.has(activeJob.uid)) {
      const board = shown.get(activeJob.uid);
      if (board) {
        editSeen.set(activeJob.uid, activeJob.stamp);
        onLiveBoard(board);
      }
      sweep.activeJob = null;
      return sweep.i >= due.length ? finish() : "yield";
    }
    const estNext = typeof activeJob.job.nextRead === "function"
      ? Math.max(1, Number(activeJob.job.nextRead()) || 1)
      : Math.max(1, activeJob.lastRead || 1);
    if (sliceBlocks > 0 && sliceBlocks + estNext > maxSliceBlocks) return "yield";
    let stepRes = null;
    let failed = false;
    try {
      stepRes = activeJob.job.step();
    } catch {
      failed = true;
    }
    if (failed) {
      sweep.activeJob = null;
      if (sweep.i >= due.length) return finish();
      return "yield";
    }
    const read = Math.max(1, Number(stepRes?.read) || 1);
    activeJob.lastRead = read;
    sliceBlocks += read;
    if (stepRes?.done) {
      const res = typeof activeJob.job.result === "function" ? activeJob.job.result() : null;
      if (res && res.uid) {
        editSeen.set(activeJob.uid, activeJob.stamp);
        onBoardCards(activeJob.uid, res, next);
      } else {
        editSeen.set(activeJob.uid, null);
        onBoardGone(activeJob.uid);
      }
      sweep.activeJob = null;
      if (sweep.i >= due.length) return finish();
      maybeScanChips();
    }
    if (sliceBlocks >= maxSliceBlocks) return "yield";
    if (typeof deadline?.timeRemaining === "function" && deadline.timeRemaining() < partMs) return "yield";
    return false;
  };

  function runSweep() {
    if (stopped || !active() || cancelJob) return;
    if (blocked()) {
      pendingStart = true;
      scheduleDefer();
      return;
    }
    pendingStart = false;
    clearDeferTimer();
    cancelJob = budget.run((deadline) => {
      try {
        return part(deadline);
      } catch (error) {
        cancelJob = null;
        sweep = null;
        pendingStart = false;
        throw error;
      }
    }, { label: "cards", partMs, sliceMs });
  }

  function start() {
    if (stopped || !active()) return;
    if (cancelJob) return;
    if (blocked()) {
      pendingStart = true;
      scheduleDefer();
      return;
    }
    runSweep();
  }

  function armFirst() {
    if (stopped) return;
    clearFirstListeners();
    clearFirstTimer();
    firstEarliest = now() + firstQuietMs;
    let fired = false;
    const triggerInput = () => {
      if (fired) return;
      fired = true;
      onFirstInput();
    };
    if (typeof budget?.onFirstInput === "function") {
      offFirstInput = budget.onFirstInput(triggerInput);
    }
    if (!fired) {
      firstTimer = setTimer(() => {
        firstTimer = null;
        clearFirstListeners();
        if (!stopped && active()) start();
      }, firstQuietMs);
    }
  }

  function poke() {
    if (stopped || !active()) return;
    if ((sweep || pendingStart) && !cancelJob && !blocked()) {
      runSweep();
    }
  }

  function dispose() {
    stopped = true;
    clearFirstListeners();
    clearFirstTimer();
    clearDeferTimer();
    cancelJob?.();
    cancelJob = null;
    sweep = null;
    pendingStart = false;
  }

  return {
    armFirst,
    start,
    poke,
    dispose,
    isRunning: () => Boolean(cancelJob || sweep || pendingStart),
  };
}
