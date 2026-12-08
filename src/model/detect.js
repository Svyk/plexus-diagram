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

const DETECT_SLICE_MS = 12;
const DETECT_RULES_PER_STEP = 64;

const defaultNow = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

// Plexus's own stylesheet never marks the highlighter.
function ownSheet(node) {
  try {
    return Boolean(String(node?.id || "").includes("plexus") || node?.dataset?.plexus != null);
  } catch { return false; }
}

// WS5 / L4-D2: the stylesheet check without joining every rule of every sheet into one string (118-147 ms on Roam)
// and without scanning one huge sheet's cssRules in a single 62-77 ms slice. First the text of each <style> node,
// then only the sheets those did not cover: a <link>ed sheet, or a <style> whose rules were added through the CSSOM
// (empty text). Each sheet's cssRules is fetched once and walked in bounded rule/time slices, stopping at first match.
function styleScan(doc, { sheetsPerStep = 0, rulesPerStep = 0, sliceMs = 0, now = defaultNow } = {}) {
  const scanned = new Set();
  const sliced = sheetsPerStep > 0 || rulesPerStep > 0 || sliceMs > 0;
  let phase = "styles";
  let styleNodes = null;
  let ni = 0;
  let sheets = null;
  let si = 0;
  let curRules = null;
  let ri = 0;
  let found = false;

  const stepBudget = (deadline) => {
    if (!sliced) return Infinity;
    const cap = sliceMs > 0 ? sliceMs : Infinity;
    if (typeof deadline?.timeRemaining === "function") {
      const rem = Math.max(0, Number(deadline.timeRemaining()) || 0);
      if (rem <= 0) return Math.min(cap, 4);
      return Math.min(cap, rem);
    }
    return cap;
  };
  const outOfTime = (t0, budget, deadline) => {
    if (budget < Infinity && now() - t0 >= budget) return true;
    if (typeof deadline?.timeRemaining === "function" && now() - t0 > 0 && deadline.timeRemaining() <= 1) return true;
    return false;
  };

  const step = (deadline = null) => {
    if (phase === "done") return true;
    const t0 = sliced ? now() : 0;
    const budget = stepBudget(deadline);
    if (phase === "styles") {
      if (styleNodes === null) {
        try {
          const list = typeof doc?.querySelectorAll === "function" ? doc.querySelectorAll("style") : [];
          styleNodes = list ? [...list] : [];
        } catch { styleNodes = []; }
      }
      while (ni < styleNodes.length) {
        const node = styleNodes[ni];
        ni += 1;
        try {
          if (ownSheet(node)) { scanned.add(node); continue; }
          const text = String(node?.textContent || "");
          if (text) {
            scanned.add(node);
            if (hasHighlighterText(text)) { found = true; phase = "done"; return true; }
          }
        } catch { /* a hostile node stays undetected */ }
        if (sliced && ni < styleNodes.length && outOfTime(t0, budget, deadline)) return false;
      }
      try { sheets = doc?.styleSheets ? [...doc.styleSheets] : []; } catch { sheets = []; }
      phase = "sheets";
      if (sheetsPerStep > 0) {
        if (si < sheets.length) return false;
        phase = "done";
        return true;
      }
    }
    let sheetsRead = 0;
    let rulesRead = 0;
    while (si < sheets.length) {
      if (curRules === null) {
        if (sheetsPerStep > 0 && sheetsRead >= sheetsPerStep) break;
        const sheet = sheets[si];
        let skip = false;
        try {
          const owner = sheet?.ownerNode;
          if (owner && (scanned.has(owner) || ownSheet(owner))) skip = true;
        } catch { skip = true; }
        if (skip) { si += 1; continue; }
        let rules = null;
        try { rules = sheet?.cssRules || sheet?.rules || null; } catch { rules = null; }
        sheetsRead += 1;
        if (!rules || !rules.length) { si += 1; continue; }
        curRules = rules;
        ri = 0;
      }
      while (ri < curRules.length) {
        let cssText = "";
        try { cssText = String(curRules[ri]?.cssText || ""); } catch { cssText = ""; }
        ri += 1;
        rulesRead += 1;
        if (hasHighlighterText(cssText)) { found = true; phase = "done"; return true; }
        if (sliced && ri < curRules.length) {
          if ((rulesPerStep > 0 && rulesRead >= rulesPerStep) || outOfTime(t0, budget, deadline)) return false;
        }
      }
      curRules = null;
      si += 1;
      if (sliced && si < sheets.length) {
        if ((sheetsPerStep > 0 && sheetsRead >= sheetsPerStep) || (rulesPerStep > 0 && rulesRead >= rulesPerStep) || outOfTime(t0, budget, deadline)) return false;
      }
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

// WS5 / L4-D2: the stylesheet part of highlighter() as a background job (bg:detect used to run 62-77 ms on Roam's
// largest sheet). step(deadline) checks cheap signals and <style> nodes first, then walks sheets in bounded rule and
// time slices (<= sliceMs, default DETECT_SLICE_MS = 12 ms); true when finished.
export function highlighterJob(win, { sheetsPerStep = 1, rulesPerStep = DETECT_RULES_PER_STEP, sliceMs = DETECT_SLICE_MS, now = defaultNow } = {}) {
  const doc = win?.document;
  let quick = null;
  let scan = null;
  let scannedSheets = null;
  let marker = false;
  let done = false;
  return {
    step(deadline = null) {
      if (done) return true;
      if (quick === null) {
        quick = highlighterQuick(win);
        if (quick || !doc) { marker = false; done = true; return true; }
        scannedSheets = styleSheetCount(win);
        scan = styleScan(doc, {
          sheetsPerStep: Math.max(1, Math.floor(Number(sheetsPerStep)) || 1),
          rulesPerStep: Math.max(1, Math.floor(Number(rulesPerStep)) || DETECT_RULES_PER_STEP),
          sliceMs: Number(sliceMs) > 0 ? Number(sliceMs) : DETECT_SLICE_MS,
          now,
        });
      }
      let finished = true;
      try { finished = scan.step(deadline); } catch { finished = true; }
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
