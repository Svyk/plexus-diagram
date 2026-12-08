// Feature detection for sibling extensions. Pure reads of a window-like object.
// Better Tasks and the colour highlighter do not fire ready/unload. The others do.

export const INTEGRATION_EVENTS = Object.freeze([
  "roam-compass:ready",
  "roam-compass:unload",
  "roam-plexus:ready",
  "roam-plexus:unload",
  "roam-task-status-tags:ready",
  "roam-task-status-tags:unload",
]);

// Same names cards.js probes on document.body for --cl-lh-* / --cl-dk-*.
const HL_NAMES = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "gray", "grey", "teal", "indigo"];

const MISSING = "not installed";
const FOUND = "detected";

function read(win, key) {
  try { return win?.[key]; } catch { return undefined; }
}

function plainVersion(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return "";
}

function apiVersionText(api) {
  if (!api || typeof api !== "object") return "";
  const text = plainVersion(api.apiVersion);
  return text ? `apiVersion ${text}` : "";
}

function row(id, label, state, version) {
  return { id, label, state, version: version || "" };
}

function missing(id, label) {
  return row(id, label, MISSING, "");
}

export function betterTasks(win) {
  let entry = null;
  try { entry = win?.RoamExtensionTools?.["better-tasks"]; } catch { entry = null; }
  const bt = read(win, "betterTasks");
  const entryOn = entry != null && typeof entry === "object";
  const btOn = bt != null && typeof bt === "object";
  if (!entryOn && !btOn) return missing("better-tasks", "Better Tasks");
  const version = plainVersion(entry?.version)
    || plainVersion(bt?.version)
    || plainVersion(bt?.v1?.version)
    || plainVersion(bt?.v2?.version);
  return row("better-tasks", "Better Tasks", FOUND, version);
}

export function taskStatusTags(win) {
  const api = read(win, "RoamTaskStatusTags");
  if (!api || typeof api !== "object") return missing("task-status-tags", "Task Status Tags");
  return row("task-status-tags", "Task Status Tags", FOUND, apiVersionText(api));
}

export function roamPlexus(win) {
  const api = read(win, "RoamPlexus");
  if (!api || typeof api !== "object") return missing("roam-plexus", "Roam Plexus");
  return row("roam-plexus", "Roam Plexus", FOUND, apiVersionText(api));
}

export function compass(win) {
  const api = read(win, "RoamCompass");
  const flag = plainVersion(read(win, "__ROAM_COMPASS_VERSION"));
  const apiOn = api != null && typeof api === "object";
  if (!apiOn && !flag) return missing("compass", "Compass");
  return row("compass", "Compass", FOUND, flag || apiVersionText(api));
}

const hasHighlighterText = (text) => typeof text === "string" && (text.includes('[data-tag^=".bg-"]') || text.includes("--cl-lh-"));

// Plexus's own stylesheet never marks the highlighter.
function ownSheet(node) {
  try {
    return Boolean(String(node?.id || "").includes("plexus") || node?.dataset?.plexus != null);
  } catch { return false; }
}

// WS5: the stylesheet check without joining every rule of every sheet into one string (118-147 ms on Roam). First
// the text of each <style> node, then only the sheets those did not cover: a <link>ed sheet, or a <style> whose rules
// were added through the CSSOM (empty text). Each is checked rule by rule and the walk stops at the first match.
// `sheetsPerStep` > 0 makes it resumable: step() checks the <style> text, then that many sheets per call.
function styleScan(doc, { sheetsPerStep = 0 } = {}) {
  const scanned = new Set();
  let phase = "styles";
  let sheets = null;
  let si = 0;
  let found = false;
  const styles = () => {
    try {
      const nodes = typeof doc?.querySelectorAll === "function" ? doc.querySelectorAll("style") : [];
      for (const node of nodes || []) {
        if (ownSheet(node)) { scanned.add(node); continue; }
        const text = String(node?.textContent || "");
        if (!text) continue; // CSSOM-built: its rules are read below
        scanned.add(node);
        if (hasHighlighterText(text)) return true;
      }
    } catch { /* a hostile document stays undetected */ }
    return false;
  };
  const sheetHas = (sheet) => {
    try {
      const owner = sheet?.ownerNode;
      if (owner && (scanned.has(owner) || ownSheet(owner))) return false;
      const rules = sheet?.cssRules || sheet?.rules;
      if (!rules) return false;
      for (const rule of rules) if (hasHighlighterText(String(rule?.cssText || ""))) return true;
    } catch { /* cross-origin sheet */ }
    return false;
  };
  const step = () => {
    if (phase === "done") return true;
    if (phase === "styles") {
      if (styles()) { found = true; phase = "done"; return true; }
      try { sheets = doc?.styleSheets ? [...doc.styleSheets] : []; } catch { sheets = []; }
      phase = "sheets";
      if (sheetsPerStep > 0) {
        if (si < sheets.length) return false;
        phase = "done";
        return true;
      }
    }
    const end = sheetsPerStep > 0 ? Math.min(sheets.length, si + sheetsPerStep) : sheets.length;
    for (; si < end; si += 1) {
      if (sheetHas(sheets[si])) { found = true; phase = "done"; return true; }
    }
    if (si < sheets.length) return false;
    phase = "done";
    return true;
  };
  return { step, found: () => found };
}

function hasHighlighterStyle(doc) {
  const scan = styleScan(doc);
  while (!scan.step()) { /* one pass */ }
  return scan.found();
}

function highlighterVars(win) {
  const doc = win?.document;
  const view = doc?.defaultView || win;
  const body = doc?.body;
  if (!body || typeof view?.getComputedStyle !== "function") return false;
  let style = null;
  try { style = view.getComputedStyle(body); } catch { return false; }
  if (!style || typeof style.getPropertyValue !== "function") return false;
  for (const name of HL_NAMES) {
    let light = "";
    let dark = "";
    try {
      light = style.getPropertyValue(`--cl-lh-${name}`);
      dark = style.getPropertyValue(`--cl-dk-${name}`);
    } catch { return false; }
    if ((typeof light === "string" && light.trim()) || (typeof dark === "string" && dark.trim())) return true;
  }
  return false;
}

function highlighterId(doc) {
  try {
    return Boolean(typeof doc?.querySelector === "function" && doc.querySelector('[id*="roam-extension-color-highlighter"]'));
  } catch { return false; }
}

function highlighterMarker(win, styles = true, styleMarker) {
  const doc = win?.document;
  if (!doc) return false;
  if (highlighterId(doc)) return true;
  // A finished highlighterJob answers the stylesheet part.
  if (typeof styleMarker === "boolean") return styleMarker;
  if (!styles) return false;
  return hasHighlighterStyle(doc);
}

function highlighterGlobal(win) {
  for (const key of ["RoamColorHighlighter", "colorHighlighter"]) {
    const value = read(win, key);
    if (value && typeof value === "object") return value;
  }
  return null;
}

// The published colour highlighter has no JS API. Detection is its stylesheet
// (--cl-lh-* / --cl-dk-* on body, or a [data-tag^=".bg-"] rule). A global is
// accepted when a build exposes RoamColorHighlighter or colorHighlighter.
// `styles: false` skips the stylesheet text (every rule of every sheet, ~80 ms on a big graph).
// `styleMarker`: the stylesheet answer a highlighterJob already found (true / false), so the rows can be painted
// without reading the sheets again.
export function highlighter(win, { styles = true, styleMarker } = {}) {
  const global = highlighterGlobal(win);
  let marked = false;
  try { marked = highlighterVars(win) || highlighterMarker(win, styles, styleMarker); } catch { marked = false; }
  if (!global && !marked) return missing("highlighter", "Colour highlighter");
  return row("highlighter", "Colour highlighter", FOUND, plainVersion(global?.version));
}

function styleSheetCount(win) {
  const doc = win?.document;
  if (!doc) return "0:0";
  let sheets = 0;
  let styles = 0;
  try { sheets = Number(doc.styleSheets?.length) || 0; } catch { sheets = 0; }
  try { styles = typeof doc.querySelectorAll === "function" ? (Number(doc.querySelectorAll("style")?.length) || 0) : 0; } catch { styles = 0; }
  return `${sheets}:${styles}`;
}

function highlighterQuick(win) {
  const doc = win?.document;
  try { return Boolean(highlighterGlobal(win)) || highlighterVars(win) || highlighterId(doc); } catch { return false; }
}

// WS5: the stylesheet part of highlighter() as a background job (bg:detect was one 118-147 ms task). step() checks
// the cheap signals and the <style> text first, then `sheetsPerStep` sheets per call; true when finished. result()
// is the styleMarker to pass to highlighter() / integrations().
export function highlighterJob(win, { sheetsPerStep = 1 } = {}) {
  const doc = win?.document;
  let quick = null;
  let scan = null;
  let scannedSheets = null;
  let marker = false;
  let done = false;
  return {
    step() {
      if (done) return true;
      if (quick === null) {
        quick = highlighterQuick(win);
        if (quick || !doc) { marker = false; done = true; return true; }
        scannedSheets = styleSheetCount(win);
        scan = styleScan(doc, { sheetsPerStep: Math.max(1, Math.floor(Number(sheetsPerStep)) || 1) });
      }
      let finished = true;
      try { finished = scan.step(); } catch { finished = true; }
      if (!finished) return false;
      marker = scan.found();
      done = true;
      return true;
    },
    // The stylesheet marker; a global, the body vars or the extension's element already detect it without it.
    result: () => (done ? (quick ? true : marker) : null),
    // True only when a real stylesheet scan completed (false on the quick path that scanned 0 sheets).
    scanned: () => Boolean(done && scan !== null),
    // Stylesheet count snapshot taken when the real stylesheet scan began.
    sheetCount: () => scannedSheets,
  };
}

export function integrations(win, opts) {
  return [betterTasks(win), taskStatusTags(win), roamPlexus(win), compass(win), highlighter(win, opts)];
}

// "Better Tasks: detected 1.3 · off". switchOn omitted leaves the switch off the line.
export function statusLine(row, switchOn) {
  const label = String(row?.label || "Integration");
  const detected = row?.state === FOUND;
  const version = detected ? plainVersion(row?.version) : "";
  let line = detected ? `${label}: detected${version ? ` ${version}` : ""}` : `${label}: ${MISSING}`;
  if (switchOn === true) line += " · on";
  else if (switchOn === false) line += " · off";
  return line;
}
