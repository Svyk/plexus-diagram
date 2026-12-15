// Function-level report from a Chrome trace with a CPU profile (the host's tr-self, tr-forced, tr-path and tr-tax scripts, made real).
//   a  self time by function, native leaves charged to their first script caller
//   b  inclusive time of the functions in the Plexus script
//   c  forced style and layout (nested under script), grouped by the sampled stack at that moment
//   d  the heaviest full stacks through a named function (opts.fn)
//   e  time in replaced built-ins (a trim / parseInt frame in another extension's script), by caller
// Sample time is the gap to the next sample, capped at 5 ms, so a stalled sampler does not invent time.
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { ownerOf } from "./names.mjs";

export const SAMPLE_CAP_MS = 5;
const HEUR = ["renderBadges", "applyLod", "settleAttach", "setViewport", "sharedBgBudget", "createTaskProbe", "armSettle", "recomputeDerived", "keepModel"];
const SCRIPT_EVENTS = new Set(["FunctionCall", "TimerFire", "FireAnimationFrame", "EventDispatch", "FireIdleCallback", "RunMicrotasks", "v8.callFunction", "EvaluateScript", "v8.run"]);
const FORCED = new Set(["Layout", "UpdateLayoutTree"]);
export const BUILTIN_RE = /(^|\.)(trim|trimStart|trimEnd|trimLeft|trimRight|parseInt|parseFloat)$/;
const isTask = (n) => n === "RunTask" || n === "ThreadControllerImpl::RunTask";
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;

export async function loadTraceEvents(file) {
  let buf = await readFile(file);
  if (file.endsWith(".gz") || (buf[0] === 0x1f && buf[1] === 0x8b)) buf = gunzipSync(buf);
  const d = JSON.parse(buf.toString("utf8"));
  return Array.isArray(d) ? d : d.traceEvents || [];
}

const profKey = (e) => e.pid + ":" + String(e.id ?? (e.id2 && (e.id2.local ?? e.id2.global)) ?? "0");

// main thread and its CPU profile; null parts when the trace lacks them
function prepare(events) {
  const threadName = new Map(), runTask = new Map(), marks = [], profEvents = [], scriptUrls = new Map();
  for (const e of events) {
    const k = e.pid + ":" + e.tid;
    if (e.ph === "M") { if (e.name === "thread_name") threadName.set(k, e.args && e.args.name); continue; }
    if (isTask(e.name) && e.ph === "X") runTask.set(k, (runTask.get(k) || 0) + (e.dur || 0));
    if (e.name === "pxd-stress-trace") marks.push(e);
    if (e.name === "Profile" || e.name === "ProfileChunk") profEvents.push(e);
    const ad = e.args && e.args.data;
    if (ad && ad.scriptId != null) { const u = ad.url || ad.scriptName; if (u && typeof u === "string") scriptUrls.set(e.pid + ":" + ad.scriptId, u); }
  }
  let main = null;
  if (marks.length) {
    const m = marks[marks.length - 1];
    for (const [k, n] of threadName) if (n === "CrRendererMain" && k.startsWith(m.pid + ":")) { main = k; break; }
    if (!main) main = m.pid + ":" + m.tid;
  }
  if (!main) {
    let best = -1;
    for (const [k, v] of runTask) if (v > best) { best = v; main = k; }
  }
  if (!main) throw new Error("no renderer main thread in the trace");
  const [mpid, mtid] = main.split(":").map(Number);

  const byId = new Map();
  for (const p of profEvents) {
    const k = profKey(p);
    let pr = byId.get(k);
    if (!pr) byId.set(k, (pr = { pid: p.pid, tid: null, start: null, chunks: [], samples: 0 }));
    if (p.name === "Profile") { pr.tid = p.tid; pr.start = p.args && p.args.data && p.args.data.startTime != null ? p.args.data.startTime : p.ts; }
    else { pr.chunks.push(p); const cp = p.args && p.args.data && p.args.data.cpuProfile; pr.samples += cp && cp.samples ? cp.samples.length : 0; }
  }
  const cands = [...byId.values()].filter((x) => x.pid === mpid && x.chunks.length);
  const exact = cands.filter((x) => x.tid === mtid);
  const pr = (exact.length ? exact : cands).sort((a, b) => b.samples - a.samples)[0] || null;

  let prof = null;
  if (pr) {
    pr.chunks.sort((a, b) => a.ts - b.ts);
    const nodes = new Map(), scriptOf = new Map(), samples = [], times = [];
    let t = pr.start != null ? pr.start : pr.chunks[0].ts;
    for (const ch of pr.chunks) {
      const d = ch.args && ch.args.data;
      if (!d) continue;
      const cp = d.cpuProfile || {};
      for (const n of cp.nodes || []) {
        const cf = n.callFrame || {};
        nodes.set(n.id, { parent: n.parent, cf });
        if (cf.url && cf.scriptId != null) scriptOf.set(String(cf.scriptId), cf.url);
      }
      for (const n of cp.nodes || []) for (const c of n.children || []) { const cn = nodes.get(c); if (cn && cn.parent == null) cn.parent = n.id; }
      const sm = cp.samples || [], td = d.timeDeltas || [];
      for (let i = 0; i < sm.length; i++) { t += td[i] || 0; samples.push(sm[i]); times.push(t); }
    }
    for (const n of nodes.values()) {
      const cf = n.cf;
      n.url = cf.url || (cf.scriptId != null && (scriptUrls.get(mpid + ":" + cf.scriptId) || scriptOf.get(String(cf.scriptId)))) || "";
      n.name = cf.functionName || "";
    }
    prof = { nodes, samples, times };
  }
  return { mpid, mtid, prof };
}

function findPlexusUrl(nodes) {
  const per = new Map();
  for (const n of nodes.values()) if (n.url && n.url.startsWith("blob:") && HEUR.includes(n.name)) { const s = per.get(n.url) || new Set(); s.add(n.name); per.set(n.url, s); }
  const best = [...per].sort((a, b) => b[1].size - a[1].size)[0];
  return best ? best[0] : null;
}

const fnLabel = (n, plexusUrl) => {
  const cf = n.cf;
  const name = n.name || "(anonymous)";
  if (!n.url) return name;
  if (n.url === plexusUrl) return `${name}:${cf.lineNumber}`;
  return `${name}@${n.url.startsWith("blob:") ? "blob" + n.url.slice(-4) : n.url.split("/").pop().slice(0, 14)}:${cf.lineNumber}`;
};

export function analyseFunctionsFromEvents(events, opts = {}) {
  const top = opts.top ?? 25;
  const { mpid, mtid, prof } = prepare(events);
  const out = { plexusUrl: null, busyMs: 0, owner: { plexus: 0, roam: 0, other: 0, native: 0 }, self: [], plexus: [], forced: { totalMs: 0, rows: [] }, stacks: { fn: opts.fn || null, totalMs: 0, rows: [] }, builtins: { totalMs: 0, byCaller: [], byFn: [] }, profile: { samples: 0, sampledMs: 0 } };
  if (!prof || !prof.samples.length) return out;
  const { nodes, samples, times } = prof;
  const plexusUrl = opts.plexusUrl || findPlexusUrl(nodes);
  out.plexusUrl = plexusUrl;
  const names = { ...(opts.names || {}) };
  if (plexusUrl) names[plexusUrl] = { name: "plexus-diagram" };
  const ownerOfUrl = (u) => (!u ? "native" : u === plexusUrl ? "plexus" : u.includes("roamresearch.com") ? "roam" : ownerOf(u, names));
  const ownerClass = (u) => { const o = ownerOfUrl(u); return o === "plexus" || o === "roam" || o === "native" ? o : "other"; };

  const stackCache = new Map();
  const stackOf = (id) => {
    let st = stackCache.get(id);
    if (st) return st;
    st = [];
    for (let n = nodes.get(id), g = 0; n && g < 4000; n = n.parent != null ? nodes.get(n.parent) : null, g++) if (n.name !== "(root)") st.push(n);
    stackCache.set(id, st);
    return st;
  };
  const msAt = (i) => Math.min((i + 1 < times.length ? times[i + 1] - times[i] : 0) / 1000, SAMPLE_CAP_MS);

  // long tasks, for (d)
  const longMs = opts.longMs ?? 40;
  const mainEvents = events.filter((e) => e.pid === mpid && e.tid === mtid && e.ph === "X" && e.dur != null).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const tasks = mainEvents.filter((e) => isTask(e.name) && e.dur / 1000 >= longMs);
  const inLong = (ts) => { for (const t of tasks) if (ts >= t.ts && ts < t.ts + t.dur) return true; return false; };
  const scopeAll = opts.scope === "all";

  const self = new Map(), incl = new Map(), stacks = new Map(), byCaller = new Map(), byFn = new Map();
  let stackTotal = 0, builtinTotal = 0, busy = 0, sampled = 0;
  const wantFn = opts.fn ? String(opts.fn) : null;
  for (let i = 0; i < samples.length; i++) {
    const ms = msAt(i);
    sampled += ms;
    const st = stackOf(samples[i]);
    const leaf = st[0];
    if (!leaf || /^\((idle|root|program)\)$/.test(leaf.name)) continue;
    busy += ms;
    const firstJs = st.find((n) => n.url);
    out.owner[firstJs ? ownerClass(firstJs.url) : "native"] += ms;
    // (a) self
    let key, rep;
    if (leaf.url) { key = fnLabel(leaf, plexusUrl); rep = { fn: leaf.name || "(anonymous)", line: leaf.cf.lineNumber, url: leaf.url, native: false, owner: ownerOfUrl(leaf.url) }; }
    else { key = `[${leaf.name || "(native)"}] < ${firstJs ? fnLabel(firstJs, plexusUrl) : "?"}`; rep = { fn: `[${leaf.name || "(native)"}]`, line: firstJs ? firstJs.cf.lineNumber : null, url: firstJs ? firstJs.url : "", native: true, owner: firstJs ? ownerOfUrl(firstJs.url) : "native", caller: firstJs ? fnLabel(firstJs, plexusUrl) : null }; }
    const sa = self.get(key) || { key, ...rep, ms: 0 };
    sa.ms += ms; self.set(key, sa);
    // (b) inclusive, Plexus functions only
    if (plexusUrl) {
      const seen = new Set();
      for (const n of st) {
        if (n.url !== plexusUrl) continue;
        const k = fnLabel(n, plexusUrl);
        if (seen.has(k)) continue;
        seen.add(k);
        const a = incl.get(k) || { key: k, fn: n.name || "(anonymous)", line: n.cf.lineNumber, pos: n.cf.columnNumber, ms: 0, selfMs: 0 };
        a.ms += ms; if (n === leaf) a.selfMs += ms;
        incl.set(k, a);
      }
    }
    // (d) heaviest stacks through the named function
    if (wantFn && (scopeAll || inLong(times[i]))) {
      const labels = st.map((n) => fnLabel(n, plexusUrl));
      const at = labels.findIndex((l) => l.includes(wantFn));
      if (at >= 0) {
        stackTotal += ms;
        const k = labels.slice(0, Math.min(labels.length, at + 1 + 6)).join(" < ");
        stacks.set(k, (stacks.get(k) || 0) + ms);
      }
    }
    // (e) replaced built-ins: a trim / parseInt frame in a script that is not Plexus's, in the first four frames
    for (let j = 0; j < Math.min(st.length, 4); j++) {
      const f = st[j];
      if (!f.url || !f.url.startsWith("blob:") || f.url === plexusUrl) continue;
      const hit = BUILTIN_RE.test(f.name) || (f.name === "" && j > 0 && BUILTIN_RE.test(st[j - 1].name));
      if (!hit) continue;
      const fname = BUILTIN_RE.test(f.name) ? f.name : st[j - 1].name;
      builtinTotal += ms;
      let k = j + 1;
      while (st[k] && st[k].url === f.url) k++;
      const caller = st[k];
      const label = caller ? `${caller.name || "(anonymous)"}${caller.url === plexusUrl ? "" : "@" + (caller.url || "").split("/").pop().slice(0, 12)}` : "?";
      const owner = caller ? ownerOfUrl(caller.url) : "native";
      const ck = `${owner}|${label}`;
      const ce = byCaller.get(ck) || { caller: label, owner, ms: 0 };
      ce.ms += ms; byCaller.set(ck, ce);
      const fe = byFn.get(fname) || { fn: fname, ms: 0 };
      fe.ms += ms; byFn.set(fname, fe);
      break;
    }
  }
  out.busyMs = r3(busy);
  out.owner = Object.fromEntries(Object.entries(out.owner).map(([k, v]) => [k, r3(v)]));
  out.profile = { samples: samples.length, sampledMs: r3(sampled) };
  const rows = (m, n) => [...m.values()].sort((a, b) => b.ms - a.ms).slice(0, n);
  out.self = rows(self, top).map((a) => ({ key: a.key, fn: a.fn, owner: a.owner, native: a.native, line: a.line, ...(a.caller ? { caller: a.caller } : {}), ms: r3(a.ms) }));
  out.plexus = rows(incl, top).map((a) => ({ key: a.key, fn: a.fn, line: a.line, pos: a.pos, ms: r3(a.ms), selfMs: r3(a.selfMs) }));
  out.stacks = { fn: wantFn, totalMs: r3(stackTotal), rows: [...stacks].sort((a, b) => b[1] - a[1]).slice(0, Math.min(top, 10)).map(([stack, ms]) => ({ stack, ms: r3(ms) })) };
  out.builtins = { totalMs: r3(builtinTotal), byCaller: rows(byCaller, top).map((a) => ({ caller: a.caller, owner: a.owner, ms: r3(a.ms) })), byFn: rows(byFn, 8).map((a) => ({ fn: a.fn, ms: r3(a.ms) })) };

  // (c) forced style and layout nested under a script event, by the sampled stack at that moment
  const sampleAt = (ts) => { let lo = 0, hi = times.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (times[m] <= ts) lo = m; else hi = m - 1; } return lo; };
  const open = [];
  const forced = new Map();
  let forcedTotal = 0;
  for (const e of mainEvents) {
    while (open.length && open[open.length - 1].end <= e.ts) open.pop();
    const underScript = open.some((s) => s.script);
    const underForced = open.some((s) => s.forced);
    if (FORCED.has(e.name) && underScript && !underForced) {
      const ms = e.dur / 1000;
      forcedTotal += ms;
      const st = stackOf(samples[sampleAt(e.ts)]).filter((n) => n.name !== "(program)");
      const js = st.filter((n) => n.url);
      const k = js.slice(0, 4).map((n) => fnLabel(n, plexusUrl)).join(" < ") || st.slice(0, 2).map((n) => fnLabel(n, plexusUrl)).join(" < ") || "?";
      const g = forced.get(k) || { key: k, ms: 0, n: 0, max: 0, native: st[0] && !st[0].url ? st[0].name : "" };
      g.ms += ms; g.n++; g.max = Math.max(g.max, ms);
      forced.set(k, g);
    }
    open.push({ end: e.ts + e.dur, script: SCRIPT_EVENTS.has(e.name), forced: FORCED.has(e.name) });
  }
  out.forced = { totalMs: r3(forcedTotal), rows: rows(forced, top).map((g) => ({ key: g.key, ms: r3(g.ms), n: g.n, max: r3(g.max), ...(g.native ? { native: g.native } : {}) })) };
  return out;
}

export async function analyseFunctions(file, opts = {}) {
  return analyseFunctionsFromEvents(await loadTraceEvents(file), opts);
}

// the part of the result that goes into a result row
export function rowSlice(res, top = 25) {
  return {
    plexusUrl6: res.plexusUrl ? res.plexusUrl.slice(-6) : null, busyMs: res.busyMs, owner: res.owner,
    self: res.self.slice(0, top), plexus: res.plexus.slice(0, top),
    forced: { totalMs: res.forced.totalMs, rows: res.forced.rows.slice(0, top) },
    builtins: { totalMs: res.builtins.totalMs, byCaller: res.builtins.byCaller.slice(0, top), byFn: res.builtins.byFn },
  };
}

export function formatFunctions(res, { top = 40 } = {}) {
  const pad = (x, n = 8) => String(r1(x)).padStart(n);
  const L = [];
  L.push(`busy ${r1(res.busyMs)} ms (innermost JS frame: plexus ${r1(res.owner.plexus)}, roam ${r1(res.owner.roam)}, other ${r1(res.owner.other)}, native ${r1(res.owner.native)}); profile ${res.profile.samples} samples, ${r1(res.profile.sampledMs)} ms${res.plexusUrl ? `; plexus ${res.plexusUrl}` : "; plexus script not found (pass --plexus-url)"}`);
  L.push("", "-- (a) self time (native leaves charged to their first script caller)");
  for (const r of res.self.slice(0, top)) L.push(`${pad(r.ms)}  ${r.owner.padEnd(10)} ${r.key}`);
  L.push("", "-- (b) inclusive time, Plexus functions (ms, self)");
  for (const r of res.plexus.slice(0, top)) L.push(`${pad(r.ms)} ${pad(r.selfMs)}  ${r.key}`);
  L.push("", `-- (c) forced style and layout under script: ${r1(res.forced.totalMs)} ms`);
  for (const r of res.forced.rows.slice(0, top)) L.push(`${pad(r.ms)}  n ${String(r.n).padStart(4)}  max ${pad(r.max, 6)}  ${r.native ? `[${r.native}] ` : ""}${r.key}`);
  if (res.stacks.fn) {
    L.push("", `-- (d) heaviest stacks through "${res.stacks.fn}": ${r1(res.stacks.totalMs)} ms on stack (leaf first)`);
    for (const r of res.stacks.rows) L.push(`${pad(r.ms)}  ${r.stack}`);
  }
  L.push("", `-- (e) replaced built-ins in other extensions' scripts: ${r1(res.builtins.totalMs)} ms (${res.builtins.byFn.map((x) => `${x.fn} ${r1(x.ms)}`).join(", ") || "none"})`);
  for (const r of res.builtins.byCaller.slice(0, top)) L.push(`${pad(r.ms)}  ${r.owner.padEnd(10)} ${r.caller}`);
  return L.join("\n");
}
