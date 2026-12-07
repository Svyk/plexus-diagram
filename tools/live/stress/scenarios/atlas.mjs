// Atlas scenarios (docs/spec-plexus-atlas.md section 2): open from an entry (the top bar button when it is on screen,
// else the left sidebar entry; click to first paint, long tasks,
// Roam reads before the paint), pan and zoom frame times, a search keystroke, and opening a board from a tile then Back.
// The Atlas only reads; the last scenario navigates (Roam openBlock) and comes back. Budgets: perf-budgets.json "atlas",
// checked on the measured numbers (a number that could not be measured fails its budget).
//
// Every scenario starts and ends with the Atlas closed and no Atlas state on the history entry. A scenario that could not
// open the Atlas throws: the runner records it as an error, never as a row of nulls.
import { sleep } from "../lib/cdp.mjs";
import { checkAtlasCeilings } from "../../perf-budgets.mjs";

export const group = "atlas";
const J = (x) => JSON.stringify(x);
const API = "window.__plexusDiagram";
const SHELL = `(${API} && ${API}.atlas && ${API}.atlas())`;
const KEY = "pxdAtlas";

// Host reads so far (the FAST-1 counters), or null when this build does not expose them.
const readsJs = `(() => { const s = ${API} && ${API}.stats; return s && typeof s.reads === "number" ? s.reads : null; })()`;

const stateJs = `JSON.stringify((() => { const s = ${SHELL}; const st = history.state;
  return { built: !!(s && s.built()), open: !!(s && s.isOpen()), ours: !!(st && typeof st === "object" && st[${J(KEY)}] != null), state: st == null ? null : typeof st === "object" ? Object.keys(st) : typeof st, hash: location.hash }; })())`;
export const atlasState = (ctx) => ctx.c.evJson(stateJs);

// Closes the Atlas and waits for the history back that close() starts to land: no Atlas view, no Atlas state.
export async function closeAtlas(ctx, { why = "" } = {}) {
  const t0 = Date.now();
  let st = await atlasState(ctx);
  let asked = false;
  while (Date.now() - t0 < 3000) {
    if (!st.open && !st.ours) return st;
    if (!asked || (st.open && Date.now() - t0 > 1000)) {
      await ctx.c.ev(`(() => { const s = ${SHELL}; if (s) s.close(); return 1; })()`);
      asked = true;
    }
    await sleep(100);
    st = await atlasState(ctx);
  }
  throw new Error(`the Atlas did not close${why ? ` (${why})` : ""}: ${J(st)}`);
}

// Background slices that ran over budget, and long background spans, from `since` (performance.now() in the page).
const bgMarkJs = `(() => { window.__pxdAtlasBg = { t0: performance.now(), seen: new Set((${API}.bgOverruns && ${API}.bgOverruns()) || []) }; return 1; })()`;
const bgTakeJs = `JSON.stringify((() => { const m = window.__pxdAtlasBg; if (!m) return null;
  const over = ((${API}.bgOverruns && ${API}.bgOverruns()) || []).filter((o) => !m.seen.has(o)).map((o) => o.label + " " + o.ms);
  const long = ((${API}.bgSpans && ${API}.bgSpans()) || []).filter((s) => s.start >= m.t0 && s.ms >= 50).map((s) => ({ name: s.name, ms: s.ms, at: Math.round(s.start - m.t0) }));
  const top = ((${API}.bgSpans && ${API}.bgSpans()) || []).filter((s) => s.start >= m.t0).sort((a, b) => b.ms - a.ms).slice(0, 3).map((s) => s.name + " " + s.ms);
  return { overruns: over, long, top }; })())`;
const bgMark = (ctx) => ctx.c.ev(bgMarkJs);
const bgTake = async (ctx) => (await ctx.c.evJson(bgTakeJs)) || { overruns: [], long: [] };

function budget(measured) {
  try {
    checkAtlasCeilings(measured);
    return { ok: true, measured };
  } catch (e) {
    return { ok: false, measured, over: String(e.message || e) };
  }
}

// An entry's centre, read until two reads 150 ms apart agree (other extensions add sidebar entries and top bar buttons
// after a reload and the entry moves), with what is under that point.
const NAV = ".pxd-nav-diagrams";
const TOPBAR = ".pxd-topbar-diagrams";
const entryJsFor = (sel) => `JSON.stringify((() => { const n = document.querySelector(${J(sel)}); if (!n) return null;
  const r = n.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  const el = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
  const name = (e) => e ? e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "." + String(e.className && e.className.baseVal != null ? e.className.baseVal : e.className || "").trim().split(/\\s+/).slice(0, 3).join(".") : null;
  return { x, y, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], hit: name(el), onEntry: !!el && (el === n || n.contains(el)), connected: n.isConnected }; })())`;
const entryJs = entryJsFor(NAV);

async function stableEntry(ctx, js = entryJs) {
  let a = await ctx.c.evJson(js);
  for (let i = 0; i < 10 && a; i++) {
    await sleep(150);
    const b = await ctx.c.evJson(js);
    if (!b) return null;
    if (b.x === a.x && b.y === a.y) return b;
    ctx.log(`atlas entry moved ${J(a.rect)} -> ${J(b.rect)}`);
    a = b;
  }
  return a;
}

// Click the top bar button when it is on screen and not covered, else the sidebar entry; a rAF watcher (armed in the same evaluate, before the click) records the first frame with
// the Atlas canvas painted. Reads are sampled before the click and inside that first frame.
// The entry lives in Roam's left sidebar. With the sidebar collapsed it sits off screen (left about -232 px) and a click
// at its centre lands on nothing: that is why the Atlas never opened in the runner. Open the sidebar once through
// roamAlphaAPI.ui.leftSidebar (UI state only, no graph write) and close it again in the runner's cleanup.
const offScreen = (e) => !e || e.x < 0 || e.y < 0 || e.rect[2] <= 0;
let sidebarOpened = false;
async function revealEntry(ctx) {
  let e = await ctx.c.evJson(entryJs);
  if (!offScreen(e)) return e;
  ctx.log(`atlas entry off screen ${J(e && e.rect)}: opening the left sidebar`);
  await ctx.c.ev(`(async () => { await window.roamAlphaAPI.ui.leftSidebar.open(); return 1; })()`);
  if (!sidebarOpened) {
    sidebarOpened = true;
    ctx.onCleanup?.(async () => { await ctx.c.ev(`(async () => { await window.roamAlphaAPI.ui.leftSidebar.close(); return 1; })()`); sidebarOpened = false; }, "left sidebar closed again");
  }
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) {
    await sleep(150);
    e = await ctx.c.evJson(entryJs);
    if (!offScreen(e)) { await ctx.probe.quiet({ gap: 800, max: 8000 }); return e; }
  }
  return e;
}

let cleanupSet = false;
async function openFromEntry(ctx, { prewarm = true } = {}) {
  const { c } = ctx;
  if (!cleanupSet && ctx.onCleanup) { cleanupSet = true; ctx.onCleanup(() => closeAtlas(ctx, { why: "runner cleanup" }), "atlas closed"); }
  await closeAtlas(ctx, { why: "before the open" });
  if (prewarm) {
    await c.ev(`(() => { const s = ${SHELL}; if (s) s.prewarm(); return 1; })()`);
    await ctx.probe.quiet({ gap: 1500, max: 20000 });
  }
  // The top bar button needs no sidebar; the sidebar entry may need the left sidebar opened first.
  let entry = "topbar";
  let before = await stableEntry(ctx, entryJsFor(TOPBAR));
  if (offScreen(before) || !before.onEntry) {
    if (before) ctx.log(`atlas top bar button not usable ${J(before)}: using the sidebar entry`);
    entry = "sidebar";
    await revealEntry(ctx);
    before = await stableEntry(ctx);
    if (!before) throw new Error("no Plexus Diagrams button in the top bar and no entry in the left sidebar (settings off, or the sidebar is closed)");
    if (!before.onEntry) throw new Error(`the Plexus Diagrams entry is covered at its centre: ${J(before)}`);
  }
  await bgMark(ctx);
  await ctx.probe.arm({ content: false });
  await c.ev(`(() => { const W = window.__pxdAtlasW = { t0: null, paint: null, target: null, reads0: ${readsJs}, readsAtPaint: null };
    const down = (ev) => { W.t0 = performance.now(); W.target = ev.target && ev.target.closest ? (ev.target.closest(${J(TOPBAR)}) ? "topbar" : ev.target.closest(${J(NAV)}) ? "entry" : ev.target.tagName) : null;
      document.removeEventListener("pointerdown", down, true);
      const tick = () => { const s = ${SHELL}; if (s && s.isOpen()) { W.paint = Math.round((performance.now() - W.t0) * 10) / 10; W.readsAtPaint = ${readsJs}; return; }
        if (performance.now() - W.t0 < 5000) requestAnimationFrame(tick); };
      requestAnimationFrame(tick); };
    W.down = down; document.addEventListener("pointerdown", down, true); return 1; })()`);
  await ctx.input.click(before.x, before.y);
  const t0 = Date.now();
  let w = null;
  while (Date.now() - t0 < 6000) {
    w = await c.evJson(`JSON.stringify(window.__pxdAtlasW)`);
    if (w.paint != null) break;
    await sleep(50);
  }
  const after = await c.evJson(entry === "topbar" ? entryJsFor(TOPBAR) : entryJs);
  const st = await atlasState(ctx);
  if (!w || w.paint == null || !st.open) {
    await c.ev(`(() => { const W = window.__pxdAtlasW; if (W && W.down) document.removeEventListener("pointerdown", W.down, true); return 1; })()`);
    throw new Error(`the Atlas did not open from the entry: before ${J(before)} after ${J(after)} watcher ${J(w)} state ${J(st)}`);
  }
  ctx.log(`atlas open: ${entry} ${J(before.rect)} hit ${before.hit} paint ${w.paint} ms`);
  await ctx.probe.quiet({ gap: 1000, max: 15000 });
  const summary = await ctx.probe.take();
  const show = await c.evJson(`JSON.stringify((${API}.perf && ${API}.perf.atlas) || null)`);
  const readsBeforePaint = w.reads0 != null && w.readsAtPaint != null ? w.readsAtPaint - w.reads0 : null;
  return { summary, w, show, readsBeforePaint, entry };
}

async function openPrewarmed(ctx) {
  const r = await openFromEntry(ctx, { prewarm: true });
  await closeAtlas(ctx);
  const bg = await bgTake(ctx);
  const measured = { openPrewarmedScriptMs: r.show?.ms ?? null, openReadsBeforePaint: r.readsBeforePaint, openTaskMs: r.summary?.long?.worst ?? 0 };
  return { summary: r.summary, extra: { entry: r.entry, clickToPaint: r.w.paint, showMs: r.show?.ms ?? null, drawMs: r.show?.drawMs ?? null, nodes: r.show?.nodes ?? null, readsBeforePaint: r.readsBeforePaint, bg, budget: budget(measured) } };
}

async function openCold(ctx) {
  // Cold means the overlay is not built yet: only the first open after a reload is truly cold.
  const built = await ctx.c.ev(`(() => { const s = ${SHELL}; return Boolean(s && s.built()); })()`);
  const r = await openFromEntry(ctx, { prewarm: false });
  // The background work the first open starts (index refresh, thumbnails) runs after the paint: wait for it.
  await ctx.probe.quiet({ gap: 1500, max: 15000 });
  await closeAtlas(ctx);
  const bg = await bgTake(ctx);
  const key = r.show?.cold ? "openColdScriptMs" : "openPrewarmedScriptMs";
  const measured = { [key]: r.show?.ms ?? null, openReadsBeforePaint: r.readsBeforePaint, openTaskMs: r.summary?.long?.worst ?? 0 };
  return { summary: r.summary, extra: { entry: r.entry, alreadyBuilt: built, clickToPaint: r.w.paint, showMs: r.show?.ms ?? null, cold: r.show?.cold ?? null, readsBeforePaint: r.readsBeforePaint, bg, budget: budget(measured) } };
}

async function canvasBox(ctx) {
  return ctx.c.evJson(`JSON.stringify((() => { const cv = document.querySelector(".pxd-atlas__canvas"); if (!cv) return null; const r = cv.getBoundingClientRect(); if (!(r.width > 0)) return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top }; })())`);
}

// Per-frame draw cost while the camera moves: every new draw's stats().lastDrawMs, sampled in a rAF loop.
const drawSamplerJs = `(() => { const v = ${SHELL}.view(); const S = window.__pxdAtlasDraw = { on: true, ms: [], draws0: v.stats().draws, layouts0: v.stats().layouts, reads0: ${readsJs}, last: v.stats().draws };
  const tick = () => { if (!S.on) return; const st = v.stats(); if (st.draws !== S.last) { S.last = st.draws; S.ms.push(st.lastDrawMs); } requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return 1; })()`;
const drawTakeJs = `JSON.stringify((() => { const S = window.__pxdAtlasDraw; if (!S) return null; S.on = false; const v = ${SHELL}.view(); const st = v.stats();
  const ms = S.ms.slice().sort((a, b) => a - b); const q = (p) => ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null;
  return { n: ms.length, p95: q(0.95), max: ms.length ? ms[ms.length - 1] : null, draws: st.draws - S.draws0, layouts: st.layouts - S.layouts0, reads: S.reads0 != null ? ${readsJs} - S.reads0 : null }; })())`;

async function panZoom(ctx) {
  const { entry: via } = await openFromEntry(ctx, { prewarm: true });
  const p = await canvasBox(ctx);
  if (!p) { await closeAtlas(ctx); throw new Error("the Atlas canvas is not on screen"); }
  await ctx.probe.arm({ content: false });
  await bgMark(ctx);
  await ctx.c.ev(drawSamplerJs);
  await ctx.input.pan({ x: p.x, y: p.y, dx: -Math.round(p.w / 3), dy: 0, ms: 600 });
  await ctx.input.pan({ x: p.x, y: p.y, dx: Math.round(p.w / 3), dy: Math.round(p.h / 4), ms: 600 });
  await ctx.input.zoom({ x: p.x, y: p.y, factor: 2.5, ms: 500, mods: ["ctrl"] });
  await ctx.input.zoom({ x: p.x, y: p.y, factor: 0.4, ms: 500, mods: ["ctrl"] });
  await ctx.probe.quiet({ gap: 800, max: 10000 });
  const summary = await ctx.probe.take();
  const draw = await ctx.c.evJson(drawTakeJs);
  await closeAtlas(ctx);
  const bg = await bgTake(ctx);
  if (!draw || !draw.n) throw new Error(`the Atlas drew nothing while panning: ${J(draw)}`);
  const measured = { panFrameScriptMs: draw.p95, panLayoutReads: draw.layouts, panRoamReads: draw.reads };
  return { summary, extra: { entry: via, fp95: summary.frames?.p95 ?? null, fmax: summary.frames?.max ?? null, over50: summary.frames?.over50 ?? 0, drawP95: draw.p95, drawMax: draw.max, draws: draw.n, bg, budget: budget(measured) } };
}

// Script time of the search per keystroke: the input event from the window capture phase to a listener on the field
// that runs after the view's own (added later on the same target).
const keySamplerJs = `(() => { const f = document.querySelector(".pxd-atlas__search"); if (!f) return 0; const K = window.__pxdAtlasKeys = { ms: [], t: 0 };
  K.cap = () => { K.t = performance.now(); }; K.after = () => { if (K.t) K.ms.push(Math.round((performance.now() - K.t) * 100) / 100); K.t = 0; };
  window.addEventListener("input", K.cap, true); f.addEventListener("input", K.after); K.f = f; return 1; })()`;
const keyTakeJs = `JSON.stringify((() => { const K = window.__pxdAtlasKeys; if (!K) return null; window.removeEventListener("input", K.cap, true); K.f.removeEventListener("input", K.after);
  const ms = K.ms.slice().sort((a, b) => a - b); return { n: ms.length, p95: ms.length ? ms[Math.min(ms.length - 1, Math.floor(0.95 * ms.length))] : null, max: ms.length ? ms[ms.length - 1] : null }; })())`;

async function search(ctx) {
  const { entry: via } = await openFromEntry(ctx, { prewarm: true });
  await ctx.probe.arm({ content: false });
  await bgMark(ctx);
  const focusJs = `!!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("pxd-atlas__search"))`;
  const activeJs = `(() => { const a = document.activeElement; return a ? a.tagName.toLowerCase() + "." + String(a.className || "").trim().split(/\\s+/).slice(0, 3).join(".") : null; })()`;
  const before = await ctx.c.ev(activeJs);
  await ctx.input.key("/", { text: "/" });
  let focusBy = "/";
  let focused = false;
  for (let i = 0; i < 6 && !focused; i++) { await sleep(100); focused = await ctx.c.ev(focusJs); }
  if (!focused) {
    ctx.log(`atlas search: / did not focus the field (active before ${before}, after ${await ctx.c.ev(activeJs)}); clicking the field`);
    const f = await ctx.c.evJson(`JSON.stringify((() => { const f = document.querySelector(".pxd-atlas__search"); if (!f) return null; const r = f.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })())`);
    if (f) { await ctx.input.click(f.x, f.y); await sleep(150); focused = await ctx.c.ev(focusJs); focusBy = "click"; }
  }
  if (!focused) { await closeAtlas(ctx); throw new Error(`the Atlas search field could not be focused (active before ${before})`); }
  if (!(await ctx.c.ev(keySamplerJs))) { await closeAtlas(ctx); throw new Error("no Atlas search field"); }
  await ctx.input.type("dec", { interval: 120 });
  await ctx.probe.quiet({ gap: 800, max: 10000 });
  const summary = await ctx.probe.take();
  const keys = await ctx.c.evJson(keyTakeJs);
  const count = await ctx.c.ev(`(document.querySelector(".pxd-atlas__count") || {}).textContent || null`);
  await ctx.input.key("Escape");
  await closeAtlas(ctx);
  const bg = await bgTake(ctx);
  if (!keys || keys.n < 3) throw new Error(`the search field did not get the three keys: ${J(keys)}`);
  return { summary, extra: { entry: via, keyP95: keys.p95, keyMax: keys.max, keys: keys.n, focusBy, count, bg, budget: budget({ searchKeyMs: keys.p95 }) } };
}

// The first Plexus board whose tile is on the canvas (page coordinates), or null.
const onScreenTileJs = (only) => `JSON.stringify((() => { const s = ${SHELL}; const v = s.view(); const cv = document.querySelector(".pxd-atlas__canvas"); if (!v || !cv) return null;
  const cr = cv.getBoundingClientRect(); const only = ${J(only)};
  for (const e of s.index().entries()) { if (e.kind !== "plexus" || e.follow || (only && e.uid !== only)) continue;
    const r = v.tileScreenRect(e.uid); if (!r || r.w < 40) continue;
    const x = cr.left + r.x + r.w / 2, y = cr.top + r.y + r.h / 2;
    if (r.x < 0 || r.y < 0 || r.x + r.w > cr.width || r.y + r.h > cr.height) continue;
    const el = document.elementFromPoint(x, y); if (el !== cv) continue;
    return { uid: e.uid, x: Math.round(x), y: Math.round(y) }; }
  return null; })())`;

async function openBoardAndBack(ctx) {
  const { entry: via } = await openFromEntry(ctx, { prewarm: true });
  const { c } = ctx;
  let target = await c.evJson(onScreenTileJs(null));
  if (!target) {
    const first = await c.evJson(`JSON.stringify((() => { const e = ${SHELL}.index().entries().find((x) => x.kind === "plexus" && !x.follow); return e ? e.uid : null; })())`);
    if (!first) { await closeAtlas(ctx); throw new Error("no Plexus board in the index"); }
    await c.ev(`(() => { ${SHELL}.view().focusTile(${J(first)}); return 1; })()`);
    const t0 = Date.now();
    while (!target && Date.now() - t0 < 1000) { await sleep(100); target = await c.evJson(onScreenTileJs(first)); }
  }
  if (!target) { await closeAtlas(ctx); throw new Error("no Plexus board's tile could be put on screen"); }
  await ctx.probe.arm({});
  await bgMark(ctx);
  const t0 = Date.now();
  await ctx.input.click(target.x, target.y);
  let hiddenAt = null;
  while (Date.now() - t0 < 4000) {
    if (!(await c.ev(`${SHELL}.isOpen()`))) { hiddenAt = Date.now() - t0; break; }
    await sleep(50);
  }
  await ctx.probe.quiet({ gap: 1500, max: 20000 });
  const open = await ctx.probe.take();
  const landed = await atlasState(ctx);
  await ctx.probe.arm({ content: false });
  const b0 = Date.now();
  await c.ev(`history.back(); 1`);
  let backAt = null;
  while (Date.now() - b0 < 3000) {
    if (await c.ev(`${SHELL}.isOpen()`)) { backAt = Date.now() - b0; break; }
    await sleep(50);
  }
  await ctx.probe.quiet({ gap: 1000, max: 15000 });
  const back = await ctx.probe.take();
  const end = await closeAtlas(ctx, { why: "after Back" });
  const bg = await bgTake(ctx);
  if (hiddenAt == null) throw new Error(`the board did not open from its tile: ${J(landed)}`);
  if (backAt == null) throw new Error(`Back did not show the Atlas again: ${J(end)}`);
  return { summary: open, extra: { entry: via, board: target.uid, coverMs: hiddenAt, backShowsAtlasMs: backAt, backStalls: back.stalls, bg } };
}

// Levels (docs/spec-plexus-levels.md section 11): enter a level by clicking its card, go up with Esc, then open a board
// from a tile in the level and come Back to it. Scratch pages only: the level is `--atlas-level` or the first top-level
// diagram page whose title starts with SCRATCH_PREFIX; anything else is refused. Entering and leaving a level write
// nothing; the board open and Back are the same navigation as atlas-open-board.
//
// Script per gesture: a window capture listener added before the Atlas opens runs before the view's own window capture
// listeners (it handles pointerup and keydown there, and stops keydown's propagation), and a second window capture
// listener added after the open runs after them; the difference is the gesture's handler time. Back is a popstate the
// feature answers before any listener added here: its script is the view's show time.
const SCRATCH_PREFIX = "Plexus Atlas scratch";
// A repeat after a failed one finds the old listeners still there: they are removed and armed again.
const gestureArmJs = `(() => { const old = window.__pxdLv;
  if (old) { for (const t of ["pointerup", "keydown"]) { window.removeEventListener(t, old.cap, true); window.removeEventListener(t, old.end, true); } delete window.__pxdLv; }
  const G = window.__pxdLv = { last: {}, t0: 0, ended: false, r0: null, readsAtPaint: null, raf: 0 };
  const reads = () => ${readsJs};
  G.cap = (ev) => { G.t0 = performance.now();
    if (ev.type !== "pointerup") return;
    G.readsAtPaint = null; G.r0 = reads();
    if (G.raf) cancelAnimationFrame(G.raf);
    G.raf = requestAnimationFrame(() => { G.raf = 0; const n = reads(); G.readsAtPaint = G.r0 != null && n != null ? n - G.r0 : null; }); };
  G.end = (ev) => { if (G.t0) G.last[ev.type] = Math.round((performance.now() - G.t0) * 100) / 100; G.t0 = 0; };
  for (const t of ["pointerup", "keydown"]) window.addEventListener(t, G.cap, true);
  return 1; })()`;
// After the Atlas is open: the end listeners, behind the view's own.
const gestureEndJs = `(() => { const G = window.__pxdLv; if (!G || G.ended) return 0; G.ended = true;
  for (const t of ["pointerup", "keydown"]) window.addEventListener(t, G.end, true); return 1; })()`;
const gestureTakeJs = `JSON.stringify((() => { const G = window.__pxdLv; return G ? { last: G.last, readsAtPaint: G.readsAtPaint } : null; })())`;
const gestureDropJs = `(() => { const G = window.__pxdLv; if (!G) return 1;
  if (G.raf) cancelAnimationFrame(G.raf);
  for (const t of ["pointerup", "keydown"]) { window.removeEventListener(t, G.cap, true); window.removeEventListener(t, G.end, true); }
  delete window.__pxdLv; return 1; })()`;
const levelNowJs = `JSON.stringify((() => { const v = ${SHELL}.view(); const st = v ? v.stats() : null; return st ? { level: st.level, entering: st.entering, moving: st.moving, focusId: st.focusId, showMs: st.showMs } : null; })())`;
// A level has arrived when the view names it and neither the enter ease nor a camera ease is still running.
const settledAt = (level) => (st) => !!st && (st.level ?? null) === level && st.entering === false && st.moving === false;

// The level's card on the root map (a stack, else its page container's header), on screen, in page coordinates.
const levelCardJs = (title) => `JSON.stringify((() => { const s = ${SHELL}; const v = s.view(); const cv = document.querySelector(".pxd-atlas__canvas"); if (!v || !cv) return null;
  const cr = cv.getBoundingClientRect(); const title = ${J(title)};
  const e = s.index().entries().find((x) => x.pageTitle === title && !x.parent);
  const ids = ["stack:" + title].concat(e ? ["page:" + e.pageUid] : []);
  for (const id of ids) { const r = v.nodeScreenRect(id); if (!r || r.w < 24) continue;
    const header = id.startsWith("page:"); const x = cr.left + r.x + r.w / 2, y = cr.top + r.y + (header ? Math.min(12, r.h / 2) : r.h / 2);
    if (x < cr.left || y < cr.top || x > cr.right || y > cr.bottom) continue;
    if (document.elementFromPoint(x, y) !== cv) continue;
    return { id, x: Math.round(x), y: Math.round(y) }; }
  return null; })())`;
const levelTileJs = (title) => `JSON.stringify((() => { const s = ${SHELL}; const v = s.view(); const cv = document.querySelector(".pxd-atlas__canvas"); if (!v || !cv) return null;
  const cr = cv.getBoundingClientRect(); const title = ${J(title)};
  for (const e of s.index().entries()) { if (e.kind !== "plexus" || e.follow || e.parent || e.pageTitle !== title) continue;
    const r = v.tileScreenRect(e.uid); if (!r || r.w < 40) continue;
    const x = cr.left + r.x + r.w / 2, y = cr.top + r.y + r.h / 2;
    if (x < cr.left || y < cr.top || x > cr.right || y > cr.bottom || document.elementFromPoint(x, y) !== cv) continue;
    return { uid: e.uid, x: Math.round(x), y: Math.round(y) }; }
  return null; })())`;

async function waitFor(ctx, js, test, ms = 3000) {
  const t0 = Date.now();
  let v = await ctx.c.evJson(js);
  while (!test(v) && Date.now() - t0 < ms) { await sleep(30); v = await ctx.c.evJson(js); }
  return { v, at: test(v) ? Date.now() - t0 : null };
}

// The read counter has not changed for `gap` ms (at most `max` ms): the Atlas open's own refresh is over.
async function readsQuiet(ctx, gap = 600, max = 6000) {
  const t0 = Date.now();
  let last = await ctx.c.ev(readsJs), since = Date.now();
  while (Date.now() - t0 < max) {
    await sleep(100);
    const n = await ctx.c.ev(readsJs);
    if (n !== last) { last = n; since = Date.now(); }
    else if (Date.now() - since >= gap) return true;
  }
  return false;
}

async function levels(ctx) {
  const { c } = ctx;
  let level = ctx.opts?.atlasLevel || null;
  if (!level) {
    level = await c.evJson(`JSON.stringify((() => { const s = ${SHELL}; if (!s || !s.ensure()) return null;
      const e = s.index().entries().find((x) => !x.parent && typeof x.pageTitle === "string" && x.pageTitle.startsWith(${J(SCRATCH_PREFIX)}));
      return e ? e.pageTitle : null; })())`);
  }
  if (!level || !String(level).startsWith(SCRATCH_PREFIX)) throw new Error(`no scratch level: pass --atlas-level "${SCRATCH_PREFIX} …" or make a diagram on such a page (got ${J(level)})`);
  await c.ev(gestureArmJs);
  ctx.onCleanup?.(() => c.ev(gestureDropJs), "level gesture listeners removed");
  try {
    const { entry: via } = await openFromEntry(ctx, { prewarm: true });
    if (!(await c.ev(gestureEndJs))) { await closeAtlas(ctx); throw new Error("the level gesture listeners were not armed"); }
    const settled = await readsQuiet(ctx);
    await bgMark(ctx);
    const card = await c.evJson(levelCardJs(level));
    if (!card) { await closeAtlas(ctx); throw new Error(`the card of ${J(level)} is not on screen at the root`); }

    // Enter: a trusted click on the card; the level arrives after the ease (or at once with motion off).
    await ctx.probe.arm({ content: false });
    const reads0 = await c.ev(readsJs);
    await ctx.input.click(card.x, card.y);
    const enter = await waitFor(ctx, levelNowJs, settledAt(level));
    const readsEnter = reads0 != null ? (await c.ev(readsJs)) - reads0 : null;
    const enterTake = (await c.evJson(gestureTakeJs)) || {};
    const enterGesture = enterTake.last || {};
    await ctx.probe.quiet({ gap: 800, max: 10000 });
    const enterSum = await ctx.probe.take();
    if (enter.at == null) { await closeAtlas(ctx); throw new Error(`clicking ${card.id} did not enter ${J(level)}: ${J(enter.v)}`); }

    // Up: Esc at the level (one frame, no Roam read).
    await ctx.probe.arm({ content: false });
    const reads1 = await c.ev(readsJs);
    await ctx.input.key("Escape");
    const up = await waitFor(ctx, levelNowJs, settledAt(null));
    const readsUp = reads1 != null ? (await c.ev(readsJs)) - reads1 : null;
    const upGesture = ((await c.evJson(gestureTakeJs)) || {}).last || {};
    await ctx.probe.quiet({ gap: 800, max: 10000 });
    const upSum = await ctx.probe.take();
    if (up.at == null) { await closeAtlas(ctx); throw new Error(`Esc did not go up from ${J(level)}: ${J(up.v)}`); }

    // Back from a board to the level: enter again (cached), open a tile, Back.
    const again = await c.evJson(levelCardJs(level));
    if (!again) { await closeAtlas(ctx); throw new Error(`the card of ${J(level)} is not on screen after going up`); }
    await readsQuiet(ctx);
    await ctx.input.click(again.x, again.y);
    const reenter = await waitFor(ctx, levelNowJs, settledAt(level));
    if (reenter.at == null) { await closeAtlas(ctx); throw new Error(`clicking ${again.id} again did not enter ${J(level)}: ${J(reenter.v)}`); }
    await sleep(300);
    const tile = await c.evJson(levelTileJs(level));
    if (!tile) { await closeAtlas(ctx); throw new Error(`no Plexus board's tile on screen in ${J(level)}`); }
    await ctx.input.click(tile.x, tile.y);
    const t0 = Date.now();
    let hidden = false;
    while (Date.now() - t0 < 4000) { if (!(await c.ev(`${SHELL}.isOpen()`))) { hidden = true; break; } await sleep(50); }
    if (!hidden) { await closeAtlas(ctx); throw new Error(`the board ${tile.uid} did not open from its tile`); }
    await ctx.probe.quiet({ gap: 1500, max: 20000 });
    await ctx.probe.arm({ content: false });
    const reads2 = await c.ev(readsJs);
    await c.ev(`history.back(); 1`);
    const back = await waitFor(ctx, `JSON.stringify((() => { const s = ${SHELL}; const v = s.view(); if (!s.isOpen() || !v) return null; const st = v.stats(); return { level: st.level, entering: st.entering, moving: st.moving, focusId: st.focusId, show: (${API}.perf && ${API}.perf.atlas) || null }; })())`, settledAt(level));
    const readsBack = reads2 != null ? (await c.ev(readsJs)) - reads2 : null;
    await ctx.probe.quiet({ gap: 1000, max: 15000 });
    const backSum = await ctx.probe.take();
    await closeAtlas(ctx, { why: "after Back to the level" });
    await c.ev(gestureDropJs);
    const bg = await bgTake(ctx);
    if (back.at == null) throw new Error(`Back did not show ${J(level)} again: ${J(back.v)}`);
    const measured = {
      levelEnterScriptMs: enterGesture.pointerup ?? null,
      levelEnterReadsBeforePaint: enterTake.readsAtPaint ?? null,
      levelUpScriptMs: upGesture.keydown ?? null,
      levelBackScriptMs: back.v?.show?.level === level ? back.v.show.ms : null,
    };
    return {
      summary: enterSum,
      extra: {
        entry: via, level, settled, enterReadsToArrival: readsEnter, card: card.id, board: tile.uid,
        enterMs: enter.at, enterShowMs: enter.v?.showMs ?? null, enterLong: enterSum?.long?.worst ?? 0,
        upMs: up.at, upReads: readsUp, upLong: upSum?.long?.worst ?? 0,
        backMs: back.at, backReads: readsBack, backFocused: back.v?.focusId === `tile:${tile.uid}`, backLong: backSum?.long?.worst ?? 0,
        bg, budget: budget(measured),
      },
    };
  } finally {
    await c.ev(gestureDropJs).catch(() => {});
  }
}

export const scenarios = [
  { name: "atlas-open-cold", title: "Click Plexus Diagrams with no prewarm (truly cold only on the first run after the build loads)", needs: "any", run: openCold },
  { name: "atlas-open", title: "Click Plexus Diagrams, prewarmed: click to first paint, long tasks, reads before paint", needs: "any", run: openPrewarmed },
  { name: "atlas-pan-zoom", title: "Pan and zoom the Atlas: frame times, no layout or Roam reads", needs: "any", run: panZoom },
  { name: "atlas-search", title: "Type a search in the Atlas: keystroke cost", needs: "any", run: search },
  { name: "atlas-open-board", title: "Open a board from its tile (cover until first paint), then Back to the Atlas", needs: "any", leaves: true, run: openBoardAndBack },
  { name: "atlas-levels", title: "Levels on a scratch page: enter by click, Esc up, open a board from the level and Back (section 11)", needs: "any", leaves: true, run: levels },
];
