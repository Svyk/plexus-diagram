// Pure helpers shared by run.mjs, ab.mjs and report.mjs: the bench window target and the list of what was not measured.
export const DEFAULT_WINDOW = [1200, 877];
export const WINDOW_TOLERANCE = 0.05;

// "1200x877" -> [1200, 877]
export function parseWindowSpec(text) {
  const m = /^\s*(\d{3,5})\s*[x×]\s*(\d{3,5})\s*$/i.exec(String(text ?? ""));
  if (!m) throw new Error(`--window needs WIDTHxHEIGHT such as 1200x877, got ${JSON.stringify(text)}`);
  return [Number(m[1]), Number(m[2])];
}

// inner is [w, h] as the page sees it. Off by more than tol of the target on either side is not ok.
export function windowVerdict(target, inner, tol = WINDOW_TOLERANCE) {
  const [tw, th] = target;
  const [w, h] = inner || [0, 0];
  const offW = tw ? Math.abs(w - tw) / tw : 1;
  const offH = th ? Math.abs(h - th) / th : 1;
  const ok = offW <= tol && offH <= tol;
  const msg = ok ? null : `the bench window is ${w}x${h} but the target is ${tw}x${th} (${Math.round(Math.max(offW, offH) * 1000) / 10}% off, limit ${tol * 100}%): resize it by hand, pass --window WxH for the size you want, or --any-window to measure at this size`;
  return { ok, offW, offH, msg };
}

// median of consecutive differences of a timestamp list
export function medianGap(stamps) {
  const d = [];
  for (let i = 1; i < (stamps || []).length; i++) d.push(stamps[i] - stamps[i - 1]);
  if (!d.length) return null;
  d.sort((a, b) => a - b);
  const m = d.length >> 1;
  return d.length % 2 ? d[m] : (d[m - 1] + d[m]) / 2;
}

const isFailed = (l) => !l.skip && (l.err || (l.extra && l.extra.ok === false));
const reasonOf = (l) => String(l.skip || l.err || (l.extra && l.extra.reason) || "failed").slice(0, 200);

// Scenarios with at least one timed run that skipped, errored or reported ok:false.
// lost = runs without numbers, runs = timed runs of that scenario. A scenario with lost === runs has no numbers at all.
export function notMeasured(lines) {
  const by = new Map();
  for (const l of lines || []) {
    if (l.traced) continue;
    const key = `${l.group}/${l.scenario}`;
    const e = by.get(key) || { scenario: key, runs: 0, lost: 0, reason: null, kind: null };
    e.runs++;
    if (l.skip || isFailed(l)) {
      e.lost++;
      if (!e.reason) { e.reason = reasonOf(l); e.kind = l.skip ? "skipped" : "failed"; }
    }
    by.set(key, e);
  }
  return [...by.values()].filter((e) => e.lost > 0).map((e) => ({ ...e, none: e.lost === e.runs }));
}

export function notMeasuredLines(list) {
  return (list || []).map((e) => `  ${e.scenario}: ${e.none ? "no numbers" : `${e.lost} of ${e.runs} runs without numbers`} (${e.kind}: ${e.reason})`);
}
