// Convert all, the run (docs/spec-plexus-atlas.md section 9 steps 3 to 5). One diagram at a time: take its write count
// from the pacer, let Roam's sync catch up between diagrams, convert, report. Stop finishes the diagram in hand and
// leaves the rest. A diagram that fails stays as it was and the run goes on. Pure: the pacer, the sync hold and the
// conversion itself are passed in.

export async function runConvertAll({
  items = [],
  pacer = null,
  hold = null,
  convert,
  shouldStop = () => false,
  onProgress = () => {},
  onConverted = () => {},
} = {}) {
  const converted = [];
  const failed = [];
  const left = [];
  let stopped = false;
  const total = items.length;
  try {
    // Stop during a wait leaves the diagram in hand too: it has not started.
    const leave = (i) => {
      stopped = true;
      for (const rest of items.slice(i)) left.push(rest.uid);
    };
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (shouldStop()) { leave(i); break; }
      onProgress({ index: i, total, uid: item.uid, done: converted.length });
      if (i > 0 && hold?.wait) {
        try { await hold.wait({ keepGuard: true, abort: shouldStop }); } catch { /* the dot is only a hint */ }
        if (shouldStop()) { leave(i); break; }
      }
      if (pacer?.take) {
        await pacer.take(item.writes, { abort: shouldStop });
        if (shouldStop()) { leave(i); break; }
      }
      try {
        await convert(item.uid);
        converted.push(item.uid);
        try { onConverted(item.uid); } catch { /* bookkeeping */ }
      } catch (error) {
        failed.push({ uid: item.uid, error: String(error?.message || error || "failed") });
      }
    }
  } finally {
    try { hold?.release?.(); } catch { /* guard gone */ }
  }
  onProgress({ index: total, total, uid: null, done: converted.length });
  return { converted, failed, left, stopped };
}

// Seconds the run is expected to take: the pacer's first minute is a full bucket, the rest flows at perMinute.
export function estimateSeconds(writes, items, { perMinute = 600, perItemMs = 400 } = {}) {
  const paced = Math.max(0, writes - perMinute) * (60 / perMinute);
  return Math.ceil(paced + (items * perItemMs) / 1000);
}

export function describeSeconds(s) {
  if (s < 60) return "under a minute";
  const m = Math.round(s / 60);
  return m === 1 ? "about a minute" : `about ${m} minutes`;
}

// The dialog's numbers, from planConvertAll's result.
export function convertSummary(plan, { perMinute = 600 } = {}) {
  const items = plan?.items || [];
  const shapes = items.filter((i) => i.kind === "native" || i.kind === "v06" || i.kind === "kept").length;
  const empty = items.length - shapes;
  const writes = Number(plan?.writes) || 0;
  const restored = (plan?.skipped || []).filter((s) => s.reason === "restored").length;
  const unreadable = (plan?.skipped || []).filter((s) => s.reason === "unreadable").length;
  return { count: items.length, shapes, empty, writes, restored, unreadable, seconds: estimateSeconds(writes, items.length, { perMinute }) };
}
