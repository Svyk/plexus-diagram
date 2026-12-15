// R6 F1b (decision D6.2): the slow-moment log. A PerformanceObserver for long animation frames of SLOW_MS or more
// (long tasks where the browser has no long-animation-frame entries) keeps the last SLOW_CAP in memory: when, how long,
// how much of it blocked input, the scripts that ran longest (Roam core, Plexus, or another extension, with the
// function name) and what Plexus was doing (an open in progress, background jobs). Memory only: no network, no graph
// write, no storage. "Plexus Diagram: Copy speed report" copies it as text. The report never holds page titles, block text or
// the graph name: script URLs become a source kind, element ids and URL hashes are dropped, and Plexus' own context is
// job labels and counts.
import { isPlexusExtensionUrl } from "./perf-log.js";

export const SLOW_MS = 200;
export const SLOW_CAP = 100;
const TOP_SCRIPTS = 4;
// R1-5: while a board gesture is live, frames of this length and more count (in the ledger totals, top GESTURE_TOP listed).
export const GESTURE_MS = 50;
const GESTURE_TOP = 20;
const SERIES_KEEP = 8;
// R1-1: moments of one cause that recur at a steady interval fold into one repeating record.
export const REPEAT_MIN = 3;
export const REPEAT_GAP_TOL = 0.15;
export const REPEAT_MS_TOL = 0.3;

// Where a script came from, as a kind and a short file name. Never a hash, query, or path beyond the file.
export function blobKeyOf(url) {
  const text = String(url || "");
  return text.startsWith("blob:") ? text.split(/[?#]/)[0] : "";
}

// How a script was started, as a word from a fixed list (the raw invoker can carry ids, so it never goes in the report).
export function howStarted(invoker, invokerType) {
  const text = String(invoker || "");
  const type = String(invokerType || "");
  if (/setInterval/.test(text)) return "timer";
  if (/setTimeout|TimerHandler/.test(text)) return "timeout";
  if (/FrameRequestCallback|requestAnimationFrame/.test(text)) return "animation frame";
  if (/IdleRequestCallback|requestIdleCallback/.test(text)) return "idle callback";
  if (/MessagePort\.onmessage/.test(text)) return "message port";
  if (type === "event-listener") return "event";
  if (type === "resolve-promise" || type === "reject-promise") return "promise";
  if (type === "classic-script" || type === "module-script") return "script load";
  if (/MutationObserver|ResizeObserver|IntersectionObserver|PerformanceObserver/.test(text)) return "observer";
  return "";
}

export function scriptSource(url, { own, blobs } = {}) {
  const text = String(url || "");
  if (!text) return "browser";
  if (isPlexusExtensionUrl(text, own)) return "Plexus";
  if (text.startsWith("blob:")) {
    // A Depot extension loads from a blob: one number per blob for this session.
    const key = text.split(/[?#]/)[0];
    if (blobs) {
      if (!blobs.has(key)) blobs.set(key, blobs.size + 1);
      return `extension ${blobs.get(key)}`;
    }
    return "extension";
  }
  let host = "";
  let file = "";
  try {
    const u = new URL(text);
    host = u.hostname;
    file = u.pathname.split("/").filter(Boolean).pop() || "";
  } catch {
    file = text.split(/[?#]/)[0].split("/").pop() || "";
  }
  if (/(^|\.)roamresearch\.com$/i.test(host) || /^(main|vendor|roam)[\w.-]*\.js$/i.test(file)) return `Roam core ${safeName(file)}`.trim();
  if (/^(chrome-extension|devtools|node|electron)/i.test(text)) return "browser";
  return `other ${safeName(file)}`.trim();
}

// A function or file name: kept only when it is identifier characters (at most 60), else dropped whole. A name built
// from data (a computed method name) never reaches the report.
export function safeName(name) {
  const text = String(name || "");
  return /^[\w$.@<>-]{1,60}$/.test(text) ? text : "";
}
// Plexus' own labels (job names such as "bg:derived", open kinds): code strings, same rule with ":" and spaces.
function safeLabel(name) {
  const text = String(name || "");
  return /^[\w$.@<>:() -]{1,60}$/.test(text) ? text : "?";
}

// An invoker such as "DIV#block-input-abc.onclick" or "https://host/#/app/graph/page/x": the element tag and the
// event, or the kind of invoker. Ids, classes and URLs are dropped (they can name blocks or the graph).
export function safeInvoker(invoker, invokerType) {
  const text = String(invoker || "");
  const type = safeName(invokerType);
  if (!text) return type;
  if (/^[a-z][\w+.-]*:/i.test(text)) return type || "script";
  const head = safeName(text.split(/[#.\s]/)[0]);
  const dot = text.lastIndexOf(".");
  const tail = dot > 0 && dot > text.indexOf("#") ? safeName(text.slice(dot + 1)) : "";
  return [head, tail].filter(Boolean).join(".") || type || "script";
}

function round(n) {
  return Math.round(Number(n) || 0);
}


const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

// Who a moment belongs to: "Plexus", "Roam", "ext:<blob>" (another extension), "other", or "browser" when scripts
// explain less than a third of the frame (style, layout, paint).
// I1-1: relayBlob is the blob that replaced setImmediate (or ""): its MessagePort.onmessage scripts are Roam's queued work.
export const isRelayed = (s, relayBlob) => !!relayBlob && s.blob === relayBlob && s.how === "message port";
function ownerOfScripts(scripts, ms, relayBlob = "") {
  const by = new Map();
  let total = 0;
  for (const s of scripts) {
    const key = isRelayed(s, relayBlob) ? "Roam" : s.source === "Plexus" ? "Plexus" : s.source.startsWith("Roam core") ? "Roam" : s.blob ? `ext:${s.blob}` : s.source.startsWith("extension") ? "ext:" : s.source === "browser" ? "browser" : "other";
    by.set(key, (by.get(key) || 0) + s.ms);
    total += s.ms;
  }
  if (!scripts.length) return "browser";
  if (total < ms * 0.34) return "browser";
  let best = "";
  let bestMs = -1;
  for (const [k, v] of by) if (v > bestMs) { best = k; bestMs = v; }
  return best || "browser";
}

export function createSlowLog({
  win = globalThis,
  cap = SLOW_CAP,
  slowMs = SLOW_MS,
  gestureMs = GESTURE_MS,
  own,
  // () => { open?: string[], jobs?: [{ name, ms }] } for a moment [start, end]: what Plexus was doing.
  context = () => null,
  now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
  // R1-2 (flag slowNames): an ext-names object; absent keeps "extension N".
  names = null,
  // R1-3: the gesture ledger; absent means no gesture floor and no gesture section.
  ledger = null,
  // R1-4: async () => { replaced: [...] } run once, at the first full report.
  builtins = null,
} = {}) {
  const moments = [];
  const blobs = new Map();
  // The names object answers only while its flag is on (ext-names `enabled`).
  const liveNames = () => (names && (typeof names.on !== "function" || names.on()) ? names : null);
  const groups = new Map(); // repeating records by cause key
  const series = new Map(); // cause key -> recent one-off moments not yet folded
  const gestureTop = [];
  // I1-1: the blob that replaced setImmediate, known once the built-ins have been checked.
  const relayBlob = () => (builtinResult && typeof builtinResult.setImmediateBlob === "string" ? builtinResult.setImmediateBlob : "");
  let observer = null;
  let kind = "";
  let dropped = 0;
  let builtinResult = null;
  let builtinRun = null;

  const trim = () => {
    while (moments.length + groups.size > cap) {
      if (moments.length) { moments.shift(); dropped += 1; continue; }
      const oldest = [...groups.values()].sort((a, b) => a.last - b.last)[0];
      if (!oldest) break;
      groups.delete(oldest.key);
      dropped += 1;
    }
  };

  const near = (v, ref, tol) => Math.abs(v - ref) <= ref * tol;

  // R1-1: true when the moment extended an existing repeating record (it takes no slot of its own).
  const foldInto = (m) => {
    const g = groups.get(m.key);
    if (!g) return false;
    const gap = m.at - g.last;
    if (!(gap > 0) || !near(gap, g.period, REPEAT_GAP_TOL) || !near(m.ms, g.medianMs, REPEAT_MS_TOL)) return false;
    g.count += 1;
    g.last = m.at;
    g.worstMs = Math.max(g.worstMs, m.ms);
    g.totalMs += m.ms;
    g.durations.push(m.ms);
    g.gaps.push(gap);
    if (g.durations.length > 200) { g.durations.shift(); g.gaps.shift(); }
    g.medianMs = median(g.durations);
    g.period = median(g.gaps);
    return true;
  };

  // Three or more one-offs of one cause at a steady interval become one record.
  const tryGroup = (m) => {
    const list = series.get(m.key) || [];
    list.push(m);
    while (list.length > SERIES_KEEP) list.shift();
    series.set(m.key, list);
    for (let n = list.length; n >= REPEAT_MIN; n -= 1) {
      const sub = list.slice(-n);
      const gaps = [];
      for (let i = 1; i < sub.length; i += 1) gaps.push(sub[i].at - sub[i - 1].at);
      const medGap = median(gaps);
      const medMs = median(sub.map((x) => x.ms));
      if (!(medGap > 0) || !gaps.every((g) => near(g, medGap, REPEAT_GAP_TOL)) || !sub.every((x) => near(x.ms, medMs, REPEAT_MS_TOL))) continue;
      for (const x of sub) { const at = moments.indexOf(x); if (at >= 0) moments.splice(at, 1); }
      // F1a-7: a steady run of a cause that already has a record (the timer changed its period) is merged into it: the
      // count, total, worst and first stay, and the record follows the new period from here.
      const had = groups.get(m.key);
      if (had) {
        had.count += sub.length;
        had.last = m.at;
        had.worstMs = Math.max(had.worstMs, ...sub.map((x) => x.ms));
        had.totalMs += sub.reduce((a, x) => a + x.ms, 0);
        had.durations = sub.map((x) => x.ms);
        had.gaps = gaps;
        had.period = medGap;
        had.medianMs = medMs;
        series.delete(m.key);
        return;
      }
      groups.set(m.key, {
        key: m.key,
        owner: m.owner,
        source: m.scripts[0]?.source || "",
        fn: m.scripts[0]?.fn || "",
        how: m.scripts[0]?.how || m.scripts[0]?.via || "",
        blob: m.scripts[0]?.blob || "",
        count: sub.length,
        first: sub[0].at,
        last: m.at,
        period: medGap,
        medianMs: medMs,
        worstMs: Math.max(...sub.map((x) => x.ms)),
        totalMs: sub.reduce((a, x) => a + x.ms, 0),
        durations: sub.map((x) => x.ms),
        gaps,
      });
      series.delete(m.key);
      return;
    }
  };

  const take = (entry, entryKind) => {
    const ms = Number(entry?.duration) || 0;
    const gesture = ledger && typeof ledger.live === "function" ? ledger.live() : "";
    const floor = gesture ? Math.min(slowMs, gestureMs) : slowMs;
    if (ms < floor) return false;
    const start = Number(entry.startTime) || 0;
    const scripts = [];
    if (Array.isArray(entry.scripts)) {
      for (const s of entry.scripts) {
        const blob = blobKeyOf(s?.sourceURL);
        const source = scriptSource(s?.sourceURL, { own, blobs });
        if (blob && source !== "Plexus") liveNames()?.request(blob);
        scripts.push({
          source,
          blob: source === "Plexus" ? "" : blob,
          fn: safeName(s?.sourceFunctionName),
          via: safeInvoker(s?.invoker, s?.invokerType),
          how: howStarted(s?.invoker, s?.invokerType),
          pos: Math.floor((Number(s?.sourceCharPosition) || 0) / 500),
          ms: round(s?.duration),
          layout: round(s?.forcedStyleAndLayoutDuration),
        });
      }
    } else if (Array.isArray(entry.attribution)) {
      for (const a of entry.attribution) scripts.push({ source: safeName(a?.containerType || a?.name) || "unknown", blob: "", fn: "", via: "", how: "", pos: 0, ms: 0, layout: 0 });
    }
    scripts.sort((a, b) => b.ms - a.ms);
    const owner = ownerOfScripts(scripts, ms, relayBlob());
    if (gesture) { try { ledger.attribute(gesture, owner, ms); } catch { /* ledger gone */ } }
    if (ms < slowMs) {
      // A hitch during a gesture: listed (top GESTURE_TOP) and totalled in the ledger, not kept in the ring.
      gestureTop.push({ at: round(start), ms: round(ms), gesture, owner, fn: scripts[0]?.fn || "", source: scripts[0]?.source || "", blob: scripts[0]?.blob || "" });
      gestureTop.sort((a, b) => b.ms - a.ms);
      if (gestureTop.length > GESTURE_TOP) gestureTop.length = GESTURE_TOP;
      return true;
    }
    let plexus = null;
    try { plexus = context({ start, end: start + ms }) || null; } catch { plexus = null; }
    const top = scripts[0];
    const m = {
      kind: entryKind,
      at: round(start),
      ms: round(ms),
      blocking: entry.blockingDuration != null ? round(entry.blockingDuration) : null,
      render: entry.renderStart ? round(Number(entry.startTime) + ms - Number(entry.renderStart)) : null,
      scripts: scripts.slice(0, TOP_SCRIPTS),
      open: Array.isArray(plexus?.open) ? plexus.open.map(safeLabel).slice(0, 4) : [],
      jobs: Array.isArray(plexus?.jobs) ? plexus.jobs.slice(0, 6).map((j) => ({ name: safeLabel(j?.name), ms: round(j?.ms) })) : [],
      owner,
      parts: scripts.slice(0, 40).map((x) => ({ source: x.source, blob: x.blob, how: x.how, ms: x.ms })),
      // A moment with no script has no cause to repeat.
      key: top && top.source !== "browser" && top.source !== "unknown" ? `${owner}|${top.blob || top.source}|${top.pos}|${top.how || top.via}` : "",
    };
    if (m.key && foldInto(m)) return true;
    moments.push(m);
    if (m.key) tryGroup(m);
    trim();
    return true;
  };

  const start = () => {
    if (observer) return true;
    const PO = win?.PerformanceObserver;
    if (typeof PO !== "function") return false;
    const supported = Array.isArray(PO.supportedEntryTypes) ? PO.supportedEntryTypes : [];
    kind = supported.includes("long-animation-frame") ? "long-animation-frame" : "longtask";
    try {
      observer = new PO((list) => {
        const entries = typeof list?.getEntries === "function" ? list.getEntries() : [];
        for (const e of entries) take(e, kind === "longtask" ? "task" : "frame");
      });
      observer.observe({ type: kind, buffered: true });
      return true;
    } catch {
      observer = null;
      return false;
    }
  };

  const stop = () => {
    try { observer?.disconnect?.(); } catch { /* gone */ }
    observer = null;
  };

  // I1-1: a moment as the report sees it: relayed scripts carry relayVia (the replacing extension's name) and the owner
  // is computed again from the stored parts, so the label is right even when the check ran after the moment.
  const viewOf = (m) => {
    const blob = relayBlob();
    if (!blob) return m;
    const scripts = m.scripts.map((x) => (isRelayed(x, blob) ? { ...x, relayVia: relayName(blob) } : x));
    const owner = Array.isArray(m.parts) ? ownerOfScripts(m.parts, m.ms, blob) : m.owner;
    return { ...m, owner, scripts };
  };
  const groupView = (g) => {
    const blob = relayBlob();
    return blob && g.blob === blob && g.how === "message port" ? { ...g, owner: "Roam", relayVia: relayName(blob) } : g;
  };
  const relayName = (blob) => {
    const nm = liveNames();
    return nm ? nm.label(blob, blobs.get(blob) || 0) : `extension ${blobs.get(blob) || ""}`.trim();
  };

  // How the owner key reads in the report.
  const labelOf = (owner, blob = "") => {
    if (owner === "Plexus") return "Plexus Diagram";
    if (owner === "Roam") return "Roam";
    if (owner === "browser") return "the browser (style, layout, paint)";
    if (owner.startsWith("ext:")) {
      const key = blob || owner.slice(4);
      const nm = liveNames();
      if (nm) return nm.label(key, blobs.get(key) || 0);
      return `extension ${blobs.get(key) || ""}`.trim();
    }
    return "other scripts";
  };
  const sourceText = (s) => (s.relayVia ? `Roam (queued through ${s.relayVia}'s setImmediate)` : s.blob && liveNames() ? liveNames().label(s.blob, blobs.get(s.blob) || 0) : s.source);

  const momentLines = (m, lines) => {
    const head = [`+${(m.at / 1000).toFixed(1)} s`, `${m.ms} ms`];
    if (m.blocking != null) head.push(`blocking ${m.blocking} ms`);
    if (m.render != null) head.push(`style and layout ${m.render} ms`);
    lines.push("");
    lines.push(head.join(", "));
    if (m.open.length) lines.push(`  Plexus opening: ${m.open.join(", ")}`);
    if (m.jobs.length) lines.push(`  Plexus jobs: ${m.jobs.map((j) => `${j.name} ${j.ms} ms`).join(", ")}`);
    for (const s of m.scripts) {
      const what = [sourceText(s), s.fn && `${s.fn}()`, s.via && `via ${s.via}`].filter(Boolean).join(" ");
      lines.push(`  ${what}${s.ms ? ` ${s.ms} ms` : ""}${s.layout ? ` (forced layout ${s.layout} ms)` : ""}`);
    }
  };

  const secs = (ms) => (ms / 1000).toFixed(1);

  const gestureLines = (lines) => {
    const rows = ledger && typeof ledger.snapshot === "function" ? ledger.snapshot() : null;
    if (!rows) return;
    lines.push("");
    lines.push("Your gestures");
    if (!rows.length) { lines.push("  none recorded yet"); return; }
    for (const r of rows) {
      const parts = [`${r.kind}: ${r.gestures} time${r.gestures === 1 ? "" : "s"}`];
      if (r.frames) parts.push(`frames p50 ${r.p50} ms, p95 ${r.p95} ms, worst ${r.worst} ms, hitch ${r.hitchPerSec} ms per second`);
      if (r.events) parts.push(`input p50 ${r.eventP50} ms, p95 ${r.eventP95} ms, worst ${r.eventWorst} ms (${r.events})`);
      lines.push(`  ${parts.join("; ")}`);
      if (r.frames) lines.push(`    frame spread: ${Object.entries(r.rel).map(([k, v]) => `${k} ${v}`).join(", ")}`);
      if (r.owners.length) lines.push(`    frames of ${gestureMs} ms and more by owner: ${r.owners.map((o) => `${labelOf(o.owner)} ${o.n} (${o.ms} ms)`).join(", ")}`);
    }
    if (gestureTop.length) {
      lines.push("  slowest frames during gestures:");
      for (const g of gestureTop) lines.push(`    +${secs(g.at)} s, ${g.ms} ms, ${g.gesture}: ${labelOf(g.owner, g.blob)}${g.fn ? ` ${g.fn}()` : ""}`);
    }
  };

  const report = ({ version = "", flags = null } = {}) => {
    const lines = [];
    lines.push(`Plexus speed report${version ? ` ${safeName(version)}` : ""}`);
    const hz = ledger && typeof ledger.frameInterval === "function" ? Math.round(1000 / ledger.frameInterval()) : 0;
    const count = moments.length + groups.size;
    lines.push(`Taken ${(now() / 1000).toFixed(1)} s after the window started. ${count} slow moment${count === 1 ? "" : "s"} of ${slowMs} ms or more (${kind || "no observer"}${dropped ? `, older ones dropped` : ""}).${hz ? ` Display about ${hz} Hz.` : ""}`);
    // `flags`: only the speed flags that differ from their defaults.
    if (flags && typeof flags === "object") {
      const changed = Object.keys(flags).map((k) => `${safeName(k)} ${flags[k] ? "on" : "off"}`);
      if (changed.length) lines.push(`Speed flags changed: ${changed.join(", ")}`);
    }
    gestureLines(lines);
    const sections = [
      ["Plexus Diagram", (m) => m.owner === "Plexus"],
      ["Roam", (m) => m.owner === "Roam"],
      ["Other extensions", (m) => m.owner.startsWith("ext:")],
      ["Other and the browser", (m) => m.owner !== "Plexus" && m.owner !== "Roam" && !m.owner.startsWith("ext:")],
    ];
    for (const [title, test] of sections) {
      const list = moments.map(viewOf).filter(test);
      if (!list.length) continue;
      lines.push("");
      lines.push(`${title}: ${list.length} slow moment${list.length === 1 ? "" : "s"}`);
      for (const m of list) momentLines(m, lines);
    }
    if (groups.size) {
      lines.push("");
      lines.push("Repeating causes, biggest total first");
      for (const g of [...groups.values()].map(groupView).sort((a, b) => b.totalMs - a.totalMs)) {
        const who = g.relayVia ? `Roam (queued through ${g.relayVia}'s setImmediate)` : g.owner.startsWith("ext:") ? labelOf(g.owner, g.blob) : g.owner === "Plexus" ? "Plexus Diagram" : g.owner === "Roam" ? `Roam ${g.source.replace(/^Roam core\s*/, "")}`.trim() : g.source;
        const period = g.period >= 1000 ? `${Math.round(g.period / 100) / 10} s` : `${Math.round(g.period)} ms`;
        lines.push(`  ${who}: ${g.how || "script"}${g.fn ? ` ${g.fn}()` : ""}, every ${period}, ${Math.round(g.medianMs)} ms (${g.count} times, worst ${g.worstMs} ms, total ${Math.round(g.totalMs)} ms, first +${secs(g.first)} s, last +${secs(g.last)} s)`);
      }
    }
    if (builtinResult) {
      lines.push("");
      lines.push("Replaced built-ins");
      if (builtinResult.toStringReplaced) lines.push("  Function.prototype.toString is replaced; the others could not be checked");
      else if (!builtinResult.replaced.length) lines.push("  none: every checked built-in is native");
      for (const r of builtinResult.replaced) {
        const cost = r.ms == null ? "not timed" : `${r.ms} ms for 20,000 calls, ${r.slowdown}x a plain loop`;
        lines.push(`  ${r.name}: replaced, ${cost}${r.by ? `, by ${r.by}` : ""}`);
      }
    }
    return lines.join("\n");
  };

  // The report with extension names resolved and the built-ins checked (once). Waits briefly for pending name reads.
  const reportFull = async (opts) => {
    try { await liveNames()?.settled?.(); } catch { /* names are optional */ }
    if (builtins && !builtinResult) {
      builtinRun = builtinRun || Promise.resolve().then(() => builtins()).then((r) => { builtinResult = r; }, () => {});
      await builtinRun;
    }
    return report(opts);
  };

  return {
    start,
    stop,
    take,
    report,
    reportFull,
    // The one-off moments in the ring (repeating causes are in repeating()).
    moments: () => moments.map(viewOf),
    repeating: () => [...groups.values()].map(groupView).map(({ durations, gaps, ...rest }) => ({ ...rest })),
    gestureFrames: () => gestureTop.slice(),
    clear: () => { moments.length = 0; groups.clear(); series.clear(); gestureTop.length = 0; dropped = 0; },
    get kind() { return kind; },
  };
}
