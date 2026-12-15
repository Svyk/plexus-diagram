// W7 Z1-2 (speed flag titleFitCache): canvas card titles are fitted in ems and each fit is kept with the range of
// width / font it holds for. The drawn lines equal a cold (uncached) fit at every zoom; a rail burst fits far fewer.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { noteSpeedFlags } from "../src/settings.js";
import { createGestureUnderlay } from "../src/view/gesture-underlay.js";

// Text width linear in the font and not additive per character: pairs "AV", "To" and "Wa" kern (a real font does),
// so estimates and measured widths differ and both regions of the fit are exercised.
function recordingDoc() {
  const calls = { measures: 0, fills: [] };
  const KERN = { AV: -0.08, To: -0.06, Wa: -0.05, "e ": -0.02 };
  const ctx = {
    font: "600 13px sans-serif",
    setTransform() {}, clearRect() {}, beginPath() {}, fill() {}, stroke() {}, rect() {}, roundRect() {}, moveTo() {}, lineTo() {}, fillRect() {},
    measureText(text) {
      calls.measures += 1;
      const px = Number(/([\d.]+)px/.exec(this.font)?.[1]) || 10;
      const s = String(text);
      let w = 0;
      for (let i = 0; i < s.length; i += 1) {
        w += ((s.charCodeAt(i) % 7) + 4) / 10;
        if (i > 0) w += KERN[s[i - 1] + s[i]] || 0;
      }
      return { width: w * px };
    },
    fillText(text, x, y) { calls.fills.push(`${text}@${Math.round(x)},${Math.round(y)}`); },
  };
  const canvas = { width: 0, height: 0, style: {}, className: "", setAttribute() {}, getContext: () => ctx, remove() {} };
  const doc = { createElement: () => canvas, defaultView: { getComputedStyle: () => ({ getPropertyValue: () => "", fontFamily: "Inter" }) } };
  const world = { firstChild: null, insertBefore() {} };
  const root = { style: { getPropertyValue: () => "" } };
  return { doc, world, root, calls };
}

const WORDS = ["AVenue", "Total", "Water", "gamma", "delta", "epsilon", "the", "To", "Wa", "iota", "kappa", "lambda", "mu", "Wonderful", "MMMM", "ill", "Synthesis", "of", "a"];
function titledItems(n) {
  const items = [];
  for (let i = 0; i < n; i += 1) {
    const words = [];
    for (let k = 0; k < 1 + (i % 11); k += 1) words.push(WORDS[(i * 7 + k * 3) % WORDS.length]);
    items.push({ uid: `c${i}`, title: words.join(" "), color: i % 3 ? "blue" : "", rect: { x: (i % 30) * 300, y: Math.floor(i / 30) * 200, w: 120 + (i % 9) * 30, h: 60 + (i % 4) * 30 } });
  }
  return items;
}
const VIEW = { x: -100, y: -100, w: 30 * 300 + 200, h: 10 * 200 + 200 };
// Map-tier zooms where the map font moves with the zoom (13 / zoom between 14 and 42), 40 levels.
const ZOOMS = Array.from({ length: 40 }, (_, i) => 0.31 + i * 0.016);

afterEach(() => { noteSpeedFlags(null); });

test("Z1-2 titleFitCache: the kept fits draw exactly what a cold fit draws, at 40 zoom levels and 300 titles", () => {
  noteSpeedFlags({});
  const items = titledItems(300);
  const warm = recordingDoc();
  const kept = createGestureUnderlay({ doc: warm.doc, world: warm.world, root: warm.root });
  let truncated = 0;
  let reused = 0;
  // Up the zoom levels, back down, and up again: the second and third passes come from the kept fits.
  const order = [...ZOOMS, ...ZOOMS.slice().reverse(), ...ZOOMS];
  for (const zoom of order) {
    warm.calls.fills = [];
    const before = kept.stats().fits;
    kept.drawOverview({ items, zoom, look: "map", view: VIEW });
    const fits = kept.stats().fits - before;
    if (fits < 100) reused += 1;
    const cold = recordingDoc();
    const fresh = createGestureUnderlay({ doc: cold.doc, world: cold.world, root: cold.root });
    fresh.drawOverview({ items, zoom, look: "map", view: VIEW });
    assert.ok(fresh.stats().fits >= 250, "a fresh underlay fits every title");
    fresh.dispose();
    assert.equal(warm.calls.fills.join("\n"), cold.calls.fills.join("\n"), `zoom ${zoom.toFixed(3)}: same lines as a cold fit`);
    if (warm.calls.fills.some((f) => f.includes("…"))) truncated += 1;
  }
  assert.ok(truncated > 30, `the fixture truncates titles at most zooms (${truncated})`);
  assert.ok(reused >= 80, `most paints reuse kept fits (${reused} of ${order.length})`);
  kept.dispose();
});

test("Z1-2 titleFitCache: a second rail step at a font already seen fits and measures nothing", () => {
  noteSpeedFlags({});
  const rig = recordingDoc();
  const underlay = createGestureUnderlay({ doc: rig.doc, world: rig.world, root: rig.root });
  const items = titledItems(300);
  // Rail steps (1.2x) in the band where the map font follows the zoom.
  const steps = [0.32, 0.384, 0.4608];
  for (const zoom of steps) underlay.drawOverview({ items, zoom, look: "map", view: VIEW });
  const s0 = underlay.stats();
  const m0 = rig.calls.measures;
  for (const zoom of [...steps].reverse()) underlay.drawOverview({ items, zoom, look: "map", view: VIEW });
  const s1 = underlay.stats();
  assert.equal(s1.fits - s0.fits, 0, "no fit on the way back");
  assert.equal(s1.layouts - s0.layouts, 0, "no layout on the way back");
  assert.equal(rig.calls.measures - m0, 0, "no measureText on the way back");
  underlay.dispose();
});

// The old path (titleFitCache off) keys its lines by a 1/8 em bucket and clears its table at 2,000 entries: a rail
// burst in and out across the band where the map font follows the zoom lays out again at levels it has seen. This is
// what failed before the item.
test("Z1-2 titleFitCache: a rail burst in and out lays out a fraction of the old path", () => {
  const burst = (flags) => {
    noteSpeedFlags(flags);
    const rig = recordingDoc();
    const underlay = createGestureUnderlay({ doc: rig.doc, world: rig.world, root: rig.root });
    const items = titledItems(1500);
    const view = { x: -100, y: -100, w: 30 * 300 + 200, h: 50 * 200 + 200 };
    const up = [0.32, 0.384, 0.4608, 0.553, 0.6636, 0.7963];
    const zooms = [...up, ...up.slice(0, -1).reverse(), ...up.slice(1)];
    const out = [];
    for (const zoom of zooms) {
      rig.calls.fills = [];
      underlay.drawOverview({ items, zoom, look: "map", view });
      out.push(rig.calls.fills.join("\n"));
    }
    const s = underlay.stats();
    underlay.dispose();
    return { layouts: s.layouts, measures: rig.calls.measures, out };
  };
  const old = burst({ titleFitCache: false });
  const now = burst({});
  assert.ok(now.layouts * 2 < old.layouts, `layouts ${now.layouts} vs ${old.layouts}`);
  assert.ok(now.measures < old.measures, `measures ${now.measures} vs ${old.measures}`);
});
