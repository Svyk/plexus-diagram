// Periodic foreign work: a long frame whose biggest script is a timer of another owner (a setInterval of an extension, or a
// setTimeout chain that fires at a steady period). It lands in some runs and not in others, so it moves medians. It stays in
// the result row, marked, and the A/B verdict leaves it out of the stall numbers.
import { isRelayed, ownerOf } from "./names.mjs";

const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const r1 = (x) => Math.round(x * 10) / 10;

// A row from before owner names existed has only urls. Match each url's script ms to the row's owner totals, as report.mjs always did.
export function ownersOfLine(l) {
  const per = new Map();
  for (const st of (l.stalls && l.stalls.list) || []) for (const sc of st.scripts || []) per.set(sc.u, (per.get(sc.u) || 0) + (sc.d - (sc.f || 0)));
  const map = {};
  const used = new Set();
  const o = l.owner || {};
  const want = [["plexus", o.plexus], ["roam", o.roam], ...Object.entries(o.other || {})];
  for (const [u] of [...per].sort((p, q) => q[1] - p[1])) {
    if (u && !u.startsWith("blob:")) { map[u] = u.includes("roamresearch.com") ? "roam" : u.replace(/^https?:\/\//, "").split("/")[0] || "(unknown)"; continue; }
    const ms = per.get(u);
    const hit = want.find(([n, v]) => !used.has(n) && num(v) != null && Math.abs(v - ms) <= 1.5);
    if (hit) { used.add(hit[0]); map[u] = hit[0]; } else map[u] = "ext:" + String(u || "").slice(-6);
  }
  return map;
}

const topScript = (st) => (st.scripts || []).slice().sort((p, q) => q.d - p.d)[0] || null;
export const timerKind = (inv) => (/TimerHandler:setInterval/.test(inv || "") ? "interval" : /TimerHandler:setTimeout/.test(inv || "") ? "timeout" : null);

// the signature of the same timer across reloads: owner, kind and the character offset inside its bundle
const sigOf = (owner, kind, pos) => `${owner}|${kind}|${pos == null ? "?" : pos}`;

// absolute time of a stall in ms: the probe's own `ts`, else (rows from before it) the row's end minus its wall time plus the offset (rough)
const absTime = (line, st) => (num(st.ts) != null ? st.ts : null);

// gaps that agree: at least three occurrences, every gap within 20% of the median gap, and the median at least 100 ms
export function steadyGaps(times, tol = 0.2) {
  const t = times.filter((x) => num(x) != null).sort((a, b) => a - b);
  if (t.length < 3) return null;
  const gaps = [];
  for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]);
  const s = gaps.slice().sort((a, b) => a - b);
  const med = s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  if (med < 100) return null;
  return gaps.every((g) => Math.abs(g - med) <= tol * med) ? med : null;
}

// Marks the stalls of one row. `owners` maps url -> owner name (names from the run, or ownersOfLine for an old row);
// `history` is earlier rows of the same run (or label) whose stalls carry `ts`, to see a setTimeout chain recur.
// Returns { list: [flag|null per stall], summary } and does not change the row.
export function classifyStalls(line, { owners = null, names = null, history = [] } = {}) {
  const list = (line.stalls && line.stalls.list) || [];
  const own = (u) => (owners && owners[u]) || (names ? ownerOf(u, names) : "(unknown)");
  const cands = list.map((st) => {
    const top = topScript(st);
    if (!top) return null;
    const kind = timerKind(top.inv);
    if (!kind || isRelayed(top, names)) return null; // relayed work is Roam's, never a foreign timer
    const owner = own(top.u);
    if (owner === "plexus" || owner === "(unknown)") return null;
    return { owner, kind, pos: top.pos, sig: sigOf(owner, kind, top.pos), st };
  });
  // timeouts: collect the times of every occurrence of the signature, this row and earlier ones
  const timesBySig = new Map();
  const addTimes = (l, ownerFn) => {
    for (const st of (l.stalls && l.stalls.list) || []) {
      const top = topScript(st);
      if (!top || timerKind(top.inv) !== "timeout") continue;
      const sig = sigOf(ownerFn(top.u), "timeout", top.pos);
      const t = absTime(l, st);
      if (t == null) continue;
      (timesBySig.get(sig) || timesBySig.set(sig, []).get(sig)).push(t);
    }
  };
  addTimes(line, own);
  for (const h of history) { const ho = owners || names ? null : ownersOfLine(h); addTimes(h, (u) => (owners && owners[u]) || (names && ownerOf(u, names)) || (ho && ho[u]) || "(unknown)"); }
  const flags = cands.map((c) => {
    if (!c) return null;
    if (c.kind === "interval") return { kind: "interval", owner: c.owner, pos: c.pos };
    const period = steadyGaps(timesBySig.get(c.sig) || []);
    return period != null ? { kind: "timeout", owner: c.owner, pos: c.pos, periodMs: Math.round(period) } : null;
  });
  const by = new Map();
  let n = 0, total = 0, worst = 0;
  flags.forEach((f, i) => {
    if (!f) return;
    const d = list[i].d;
    n++; total += d; worst = Math.max(worst, d);
    const k = sigOf(f.owner, f.kind, f.pos);
    const e = by.get(k) || { owner: f.owner, kind: f.kind, pos: f.pos, n: 0, total: 0, periodMs: f.periodMs ?? null };
    e.n++; e.total = r1(e.total + d);
    by.set(k, e);
  });
  return { flags, summary: { n, total: r1(total), worst: r1(worst), by: [...by.values()] } };
}

// Writes the marks into the row: stalls.list[i].periodic and stalls.periodic. Returns the summary.
export function markPeriodic(line, opts = {}) {
  if (!line.stalls) return null;
  const { flags, summary } = classifyStalls(line, opts);
  (line.stalls.list || []).forEach((st, i) => { if (flags[i]) st.periodic = flags[i]; else delete st.periodic; });
  line.stalls.periodic = summary;
  return summary;
}

// The stall numbers of a row without its periodic stalls. Rows from before the marks are classified on the fly.
export function stallsWithoutPeriodic(line, opts = {}) {
  const s = line.stalls;
  if (!s) return null;
  let sum = s.periodic;
  let flags = (s.list || []).map((st) => st.periodic || null);
  if (!sum) {
    const c = classifyStalls(line, { owners: ownersOfLine(line), ...opts });
    sum = c.summary; flags = c.flags;
  }
  const kept = (s.list || []).filter((_, i) => !flags[i]);
  const worst = kept.reduce((a, st) => Math.max(a, st.d), 0);
  return { n: Math.max(0, (num(s.n) ?? 0) - sum.n), total: r1(Math.max(0, (num(s.total) ?? 0) - sum.total)), worst: sum.n ? worst : num(s.worst) ?? 0, left: sum };
}
