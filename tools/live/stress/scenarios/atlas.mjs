// Atlas scenarios (docs/spec-plexus-atlas.md section 2): open from the sidebar entry (click to first paint, long tasks,
// Roam reads before the paint), pan and zoom frame times, a search keystroke, and opening a board from a tile then Back.
// The Atlas only reads; the last scenario navigates (Roam openBlock) and comes back. Budgets: perf-budgets.json "atlas".
import { sleep } from "../lib/cdp.mjs";

export const group = "atlas";
const J = (x) => JSON.stringify(x);
const API = "window.__plexusDiagram";
const SHELL = `(${API} && ${API}.atlas && ${API}.atlas())`;

// Host reads so far (the counters the FAST-1 harness uses), or null when this build does not expose them.
const readsJs = `(() => { const s = ${API} && ${API}.stats; return s && typeof s.reads === "number" ? s.reads : null; })()`;

async function closeAtlas(ctx) {
  await ctx.c.ev(`(() => { const s = ${SHELL}; if (s && s.isOpen()) s.close(); return 1; })()`);
  await sleep(300);
}

// Click the sidebar entry; a rAF watcher (armed in the same evaluate, before the click) records the first frame with
// the Atlas canvas painted. Reads are sampled before the click and inside that first frame.
async function openFromEntry(ctx, { prewarm = true } = {}) {
  const { c } = ctx;
  await closeAtlas(ctx);
  if (prewarm) {
    await c.ev(`(() => { const s = ${SHELL}; if (s) s.prewarm(); return 1; })()`);
    await ctx.probe.quiet({ gap: 1500, max: 20000 });
  }
  const box = await c.evJson(`JSON.stringify((() => { const n = document.querySelector(".pxd-nav-diagrams"); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())`);
  if (!box) return { skip: "no Plexus Diagrams entry in the left sidebar (setting off, or the sidebar is closed)" };
  await ctx.probe.arm({ content: false });
  await c.ev(`(() => { const W = window.__pxdAtlasW = { t0: null, paint: null, reads0: ${readsJs}, readsAtPaint: null };
    const down = () => { W.t0 = performance.now(); document.removeEventListener("pointerdown", down, true);
      const tick = () => { const s = ${SHELL}; if (s && s.isOpen()) { W.paint = Math.round((performance.now() - W.t0) * 10) / 10; W.readsAtPaint = ${readsJs}; return; }
        if (performance.now() - W.t0 < 5000) requestAnimationFrame(tick); };
      requestAnimationFrame(tick); };
    document.addEventListener("pointerdown", down, true); return 1; })()`);
  await ctx.input.click(box.x, box.y);
  const t0 = Date.now();
  let w = null;
  while (Date.now() - t0 < 6000) {
    w = await c.evJson(`JSON.stringify(window.__pxdAtlasW)`);
    if (w.paint != null) break;
    await sleep(50);
  }
  await ctx.probe.quiet({ gap: 1000, max: 15000 });
  const summary = await ctx.probe.take();
  const show = await c.evJson(`JSON.stringify((${API}.perf && ${API}.perf.atlas) || null)`);
  const readsBeforePaint = w && w.reads0 != null && w.readsAtPaint != null ? w.readsAtPaint - w.reads0 : null;
  return { summary, w, show, readsBeforePaint };
}

async function openPrewarmed(ctx) {
  const r = await openFromEntry(ctx, { prewarm: true });
  if (r.skip) return r;
  await closeAtlas(ctx);
  return { summary: r.summary, extra: { clickToPaint: r.w?.paint ?? null, showMs: r.show?.ms ?? null, drawMs: r.show?.drawMs ?? null, nodes: r.show?.nodes ?? null, readsBeforePaint: r.readsBeforePaint } };
}

async function openCold(ctx) {
  // Cold means the overlay is not built yet: only the first open after a reload is truly cold.
  const built = await ctx.c.ev(`(() => { const s = ${SHELL}; return Boolean(s && s.built()); })()`);
  const r = await openFromEntry(ctx, { prewarm: false });
  if (r.skip) return r;
  await closeAtlas(ctx);
  return { summary: r.summary, extra: { alreadyBuilt: built, clickToPaint: r.w?.paint ?? null, showMs: r.show?.ms ?? null, cold: r.show?.cold ?? null, readsBeforePaint: r.readsBeforePaint } };
}

async function centreOfView(ctx) {
  return ctx.c.evJson(`JSON.stringify((() => { const v = ${SHELL} && ${SHELL}.view(); const cv = document.querySelector(".pxd-atlas canvas"); if (!v || !cv) return null; const r = cv.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })())`);
}

async function panZoom(ctx) {
  const r = await openFromEntry(ctx, { prewarm: true });
  if (r.skip) return r;
  const p = await centreOfView(ctx);
  if (!p) { await closeAtlas(ctx); return { skip: "the Atlas canvas is not on screen" }; }
  await ctx.probe.arm({ content: false });
  await ctx.input.pan({ x: p.x, y: p.y, dx: -Math.round(p.w / 3), dy: 0, ms: 600 });
  await ctx.input.pan({ x: p.x, y: p.y, dx: Math.round(p.w / 3), dy: Math.round(p.h / 4), ms: 600 });
  await ctx.input.zoom({ x: p.x, y: p.y, factor: 2.5, ms: 500, mods: { ctrl: true } });
  await ctx.input.zoom({ x: p.x, y: p.y, factor: 0.4, ms: 500, mods: { ctrl: true } });
  await ctx.probe.quiet({ gap: 800, max: 10000 });
  const summary = await ctx.probe.take();
  const stats = await ctx.c.evJson(`JSON.stringify((${SHELL}.view().stats && ${SHELL}.view().stats()) || null)`);
  await closeAtlas(ctx);
  return { summary, extra: { fp95: summary.frames?.p95 ?? null, fmax: summary.frames?.max ?? null, over50: summary.frames?.over50 ?? 0, stats } };
}

async function search(ctx) {
  const r = await openFromEntry(ctx, { prewarm: true });
  if (r.skip) return r;
  await ctx.probe.arm({ content: false });
  await ctx.input.key("/", { text: "/" });
  await ctx.input.type("dec", { interval: 120 });
  await ctx.probe.quiet({ gap: 800, max: 10000 });
  const summary = await ctx.probe.take();
  const count = await ctx.c.ev(`(document.querySelector(".pxd-atlas__count") || {}).textContent || null`);
  await ctx.input.key("Escape");
  await closeAtlas(ctx);
  return { summary, extra: { keyP95: summary.input?.keydown?.p95 ?? null, count } };
}

async function openBoardAndBack(ctx) {
  const r = await openFromEntry(ctx, { prewarm: true });
  if (r.skip) return r;
  const { c } = ctx;
  const target = await c.evJson(`JSON.stringify((() => { const s = ${SHELL}; const list = s.index().entries().filter((e) => e.kind === "plexus" && !e.follow); const e = list[0]; if (!e) return null; const rect = s.view().tileScreenRect(e.uid); return rect ? { uid: e.uid, x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 } : { uid: e.uid }; })())`);
  if (!target) { await closeAtlas(ctx); return { skip: "no Plexus board in the index" }; }
  if (target.x == null) {
    await c.ev(`(() => { ${SHELL}.view().focusTile(${J(target.uid)}); return 1; })()`);
    await sleep(400);
    Object.assign(target, await c.evJson(`JSON.stringify((() => { const r = ${SHELL}.view().tileScreenRect(${J(target.uid)}); return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : {}; })())`));
  }
  if (target.x == null) { await closeAtlas(ctx); return { skip: "the first board's tile is not on screen" }; }
  await ctx.probe.arm({});
  const t0 = Date.now();
  await ctx.input.click(target.x, target.y);
  let hiddenAt = null;
  while (Date.now() - t0 < 4000) {
    if (!(await c.ev(`${SHELL}.isOpen()`))) { hiddenAt = Date.now() - t0; break; }
    await sleep(50);
  }
  await ctx.probe.quiet({ gap: 1500, max: 20000 });
  const open = await ctx.probe.take();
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
  await closeAtlas(ctx);
  return { summary: open, extra: { board: target.uid, coverMs: hiddenAt, backShowsAtlasMs: backAt, backStalls: back.stalls } };
}

export const scenarios = [
  { name: "atlas-open", title: "Click Plexus Diagrams, prewarmed: click to first paint, long tasks, reads before paint", needs: "any", run: openPrewarmed },
  { name: "atlas-open-cold", title: "Click Plexus Diagrams with no prewarm (cold only on the first run after a reload)", needs: "any", run: openCold },
  { name: "atlas-pan-zoom", title: "Pan and zoom the Atlas: frame times, no layout or Roam reads", needs: "any", run: panZoom },
  { name: "atlas-search", title: "Type a search in the Atlas: keystroke cost", needs: "any", run: search },
  { name: "atlas-open-board", title: "Open a board from its tile (cover until first paint), then Back to the Atlas", needs: "any", leaves: true, run: openBoardAndBack },
];
