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

// Where a script came from, as a kind and a short file name. Never a hash, query, or path beyond the file.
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

export function createSlowLog({
  win = globalThis,
  cap = SLOW_CAP,
  slowMs = SLOW_MS,
  own,
  // () => { open?: string[], jobs?: [{ name, ms }] } for a moment [start, end]: what Plexus was doing.
  context = () => null,
  now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
} = {}) {
  const moments = [];
  const blobs = new Map();
  let observer = null;
  let kind = "";
  let dropped = 0;

  const take = (entry, entryKind) => {
    const ms = Number(entry?.duration) || 0;
    if (ms < slowMs) return false;
    const start = Number(entry.startTime) || 0;
    const scripts = [];
    if (Array.isArray(entry.scripts)) {
      for (const s of entry.scripts) {
        scripts.push({
          source: scriptSource(s?.sourceURL, { own, blobs }),
          fn: safeName(s?.sourceFunctionName),
          via: safeInvoker(s?.invoker, s?.invokerType),
          ms: round(s?.duration),
          layout: round(s?.forcedStyleAndLayoutDuration),
        });
      }
    } else if (Array.isArray(entry.attribution)) {
      for (const a of entry.attribution) scripts.push({ source: safeName(a?.containerType || a?.name) || "unknown", fn: "", via: "", ms: 0, layout: 0 });
    }
    scripts.sort((a, b) => b.ms - a.ms);
    let plexus = null;
    try { plexus = context({ start, end: start + ms }) || null; } catch { plexus = null; }
    moments.push({
      kind: entryKind,
      at: round(start),
      ms: round(ms),
      blocking: entry.blockingDuration != null ? round(entry.blockingDuration) : null,
      render: entry.renderStart ? round(Number(entry.startTime) + ms - Number(entry.renderStart)) : null,
      scripts: scripts.slice(0, TOP_SCRIPTS),
      open: Array.isArray(plexus?.open) ? plexus.open.map(safeLabel).slice(0, 4) : [],
      jobs: Array.isArray(plexus?.jobs) ? plexus.jobs.slice(0, 6).map((j) => ({ name: safeLabel(j?.name), ms: round(j?.ms) })) : [],
    });
    if (moments.length > cap) { moments.splice(0, moments.length - cap); dropped += 1; }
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

  const report = ({ version = "", flags = null } = {}) => {
    const lines = [];
    lines.push(`Plexus speed report${version ? ` ${safeName(version)}` : ""}`);
    lines.push(`Taken ${(now() / 1000).toFixed(1)} s after the window started. ${moments.length} slow moment${moments.length === 1 ? "" : "s"} of ${slowMs} ms or more (${kind || "no observer"}${dropped ? `, older ones dropped` : ""}).`);
    // `flags`: only the speed flags that differ from their defaults.
    if (flags && typeof flags === "object") {
      const changed = Object.keys(flags).map((k) => `${safeName(k)} ${flags[k] ? "on" : "off"}`);
      if (changed.length) lines.push(`Speed flags changed: ${changed.join(", ")}`);
    }
    for (const m of moments) {
      const head = [`+${(m.at / 1000).toFixed(1)} s`, `${m.ms} ms`];
      if (m.blocking != null) head.push(`blocking ${m.blocking} ms`);
      if (m.render != null) head.push(`style and layout ${m.render} ms`);
      lines.push("");
      lines.push(head.join(", "));
      if (m.open.length) lines.push(`  Plexus opening: ${m.open.join(", ")}`);
      if (m.jobs.length) lines.push(`  Plexus jobs: ${m.jobs.map((j) => `${j.name} ${j.ms} ms`).join(", ")}`);
      for (const s of m.scripts) {
        const what = [s.source, s.fn && `${s.fn}()`, s.via && `via ${s.via}`].filter(Boolean).join(" ");
        lines.push(`  ${what}${s.ms ? ` ${s.ms} ms` : ""}${s.layout ? ` (forced layout ${s.layout} ms)` : ""}`);
      }
    }
    return lines.join("\n");
  };

  return {
    start,
    stop,
    take,
    report,
    moments: () => moments.slice(),
    clear: () => { moments.length = 0; dropped = 0; },
    get kind() { return kind; },
  };
}
