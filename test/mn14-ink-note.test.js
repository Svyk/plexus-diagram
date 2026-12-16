import test from "node:test";
import assert from "node:assert/strict";
import { stopwatch } from "./fixtures/cpu-clock.js";
import {
  INK_LINE_MAX, INK_LINE_MIN, INK_MIN_CONTRAST, INK_NOTE_MAX_H, INK_SURFACES,
  contrastOf, inkBoxOf, inkSvg, isMarkerInk, readableInk,
} from "../src/margin/ink-note.js";

const ink = (paths, extra = {}) => ({ "plexus-ink": { v: 1, color: "#202020", paths, ...extra } });
// A made-up word: a few loops along a line, in 0..1000 page units.
const word = (x0, y0, letters = 6) => Array.from({ length: letters }, (_, i) => {
  const x = x0 + i * 14;
  return `M${x} ${y0}L${x + 4} ${y0 - 12} ${x + 8} ${y0} ${x + 6} ${y0 + 3} ${x + 12} ${y0 - 2}`;
});
const attr = (svg, name) => {
  const m = new RegExp(`<svg[^>]* ${name}="([^"]*)"`).exec(svg);
  return m ? m[1] : null;
};
const viewOf = (svg) => attr(svg, "viewBox").split(" ").map(Number);
const pathsOf = (svg) => [...svg.matchAll(/<path d="([^"]*)"/g)].map((m) => m[1]);
const numbers = (d) => (d.match(/-?\d*\.?\d+/g) || []).map(Number);
// Path points as drawn: through the group's matrix(a b c d e f).
const drawnPoints = (svg, d) => {
  const [a, b, c, dd, e, f] = /<g transform="matrix\(([^)]*)\)">/.exec(svg)[1].split(" ").map(Number);
  const n = numbers(d);
  const out = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push([a * n[i] + c * n[i + 1] + e, b * n[i] + dd * n[i + 1] + f]);
  return out;
};

test("inkBoxOf: no ink, empty ink, junk paths -> null", () => {
  assert.equal(inkBoxOf(null), null);
  assert.equal(inkBoxOf({}), null);
  assert.equal(inkBoxOf({ "plexus-note": { x: 0.2 } }), null);
  assert.equal(inkBoxOf(ink([])), null);
  assert.equal(inkBoxOf(ink(["<script>", "M1 2 Z"])), null);
  assert.equal(inkSvg(null), "");
  assert.equal(inkSvg({ strokes: [], box: null }), "");
});

test("inkBoxOf reads Roam's colon keys and the sheet size: x and y in one even unit", () => {
  const got = inkBoxOf({ ":plexus-ink": { ":color": "#112233", ":paths": ["M100 100L300 200"], ":sheet": { ":w": 200, ":h": 100 } } });
  assert.ok(got);
  assert.deepEqual(got.box, { x: 100, y: 50, w: 200, h: 50 });
  assert.equal(got.aspect, 4);
  assert.equal(got.color, "#112233");
  // No sheet: the PDF page the pen note sits on.
  const pdf = inkBoxOf(ink(["M0 0L500 500"]), { page: { width: 612, height: 792 } });
  assert.equal(Math.round(pdf.box.h * 1000) / 1000, Math.round(500 * (792 / 612) * 1000) / 1000);
  // Neither: square.
  assert.equal(inkBoxOf(ink(["M0 0L500 500"])).aspect, 1);
});

test("one dot: a zero-length line is drawn as a visible round dot inside the box", () => {
  const got = inkBoxOf(ink(["M400 400L400 400"]));
  assert.deepEqual(got.box, { x: 400, y: 400, w: 0, h: 0 });
  const svg = inkSvg(got, { width: 220 });
  assert.equal(pathsOf(svg).length, 1);
  assert.ok(Number(attr(svg, "width")) >= 16 && Number(attr(svg, "height")) >= 16);
  const [[x, y]] = drawnPoints(svg, pathsOf(svg)[0]);
  const [, , vw, vh] = viewOf(svg);
  assert.ok(x > 0 && x < vw && y > 0 && y < vh);
  assert.match(svg, /stroke-linecap="round"/);
});

test("a long word: one path per stroke, never wider than the box, at most 160 px tall, line 1 to 2.2 px", () => {
  const got = inkBoxOf(ink(word(50, 300, 40)));
  for (const width of [120, 220, 600]) {
    const svg = inkSvg(got, { width });
    assert.equal(pathsOf(svg).length, 40);
    assert.ok(Number(attr(svg, "width")) <= width, `width ${attr(svg, "width")} <= ${width}`);
    assert.ok(Number(attr(svg, "height")) <= INK_NOTE_MAX_H);
    const line = Number(attr(svg, "stroke-width"));
    assert.ok(line >= INK_LINE_MIN && line <= INK_LINE_MAX, String(line));
    assert.match(svg, /vector-effect="non-scaling-stroke"/);
  }
  // Tall ink scales down to 160 px.
  const tall = inkBoxOf(ink(["M500 0L500 1000", "M510 0L510 1000"]));
  const svg = inkSvg(tall, { width: 220 });
  assert.equal(Number(attr(svg, "height")), INK_NOTE_MAX_H);
  // The drawn shape keeps the ink's own proportions.
  const view = viewOf(svg);
  assert.ok(Math.abs(Number(attr(svg, "width")) / Number(attr(svg, "height")) - view[2] / view[3]) < 0.05);
});

test("strokes far apart: the crop keeps every stroke inside the view box", () => {
  const got = inkBoxOf(ink(["M10 10L20 20", "M900 950L990 990", "M500 20L505 30"]));
  const svg = inkSvg(got, { width: 220 });
  const [, , vw, vh] = viewOf(svg);
  for (const d of pathsOf(svg)) {
    for (const [x, y] of drawnPoints(svg, d)) {
      assert.ok(x >= 0 && x <= vw, `x ${x} in 0..${vw}`);
      assert.ok(y >= 0 && y <= vh, `y ${y} in 0..${vh}`);
    }
  }
  // The stored paths go out as they are (no number rewritten), the sheet's shape through the matrix.
  const sheet = inkBoxOf(ink(["M100 100L300 200"], { sheet: { w: 200, h: 100 } }));
  const s2 = inkSvg(sheet, { width: 220 });
  assert.deepEqual(pathsOf(s2), ["M100 100L300 200"]);
  const pts = drawnPoints(s2, pathsOf(s2)[0]);
  assert.ok(Math.abs((pts[1][0] - pts[0][0]) / (pts[1][1] - pts[0][1]) - 4) < 1e-6, "x/y = 200/50");
});

test("400 strokes: inkBoxOf + inkSvg under 4 ms", () => {
  const paths = [];
  for (let i = 0; i < 400; i += 1) paths.push(...word(20 + (i % 20) * 45, 40 + Math.floor(i / 20) * 45, 1));
  const props = ink(paths);
  inkSvg(inkBoxOf(props), { width: 220 });
  let best = Infinity;
  for (let k = 0; k < 7; k += 1) {
    const done = stopwatch();
    const svg = inkSvg(inkBoxOf(props), { width: 220, theme: "dark" });
    best = Math.min(best, done());
    assert.equal(pathsOf(svg).length, 400);
  }
  assert.ok(best < (process.env.CI ? 8 : 4), `${best.toFixed(2)} ms`);
});

const PENS = { black: "#000000", navy: "#1b2a5c", red: "#d9363e", "yellow highlighter": "rgba(255, 230, 0, 0.4)", white: "#ffffff" };
const opaque = (c) => c.replace(/^rgba\((\d+), (\d+), (\d+), [\d.]+\)$/, "rgb($1, $2, $3)");

for (const theme of ["light", "dark"]) {
  for (const [name, pen] of Object.entries(PENS)) {
    test(`readableInk: ${name} in the ${theme} theme reads at 3 to 1 on every note surface`, () => {
      const got = readableInk(pen, theme);
      for (const s of INK_SURFACES[theme]) {
        const c = contrastOf(opaque(got), s);
        assert.ok(c >= INK_MIN_CONTRAST, `${name} ${got} on ${s}: ${c.toFixed(2)}`);
      }
    });
  }
}

test("readableInk keeps the pen's hue, leaves a readable colour alone, and a highlighter keeps its translucency", () => {
  assert.equal(readableInk("#000000", "light"), "#000000");
  assert.equal(readableInk("#ffffff", "dark"), "#ffffff");
  assert.equal(readableInk("red", "light"), "#d9363e");
  const navy = readableInk("#1b2a5c", "dark");
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(navy.slice(i, i + 2), 16));
  assert.ok(b > r && b > g, `navy stays blue: ${navy}`);
  const hl = readableInk("rgba(255, 230, 0, 0.4)", "light");
  assert.match(hl, /^rgba\(\d+, \d+, \d+, 0\.4\)$/);
  const [hr, hg, hb] = hl.match(/\d+/g).map(Number);
  assert.ok(hr >= hg && hg > hb, `yellow stays yellow: ${hl}`);
  assert.equal(isMarkerInk("rgba(255, 230, 0, 0.4)"), true);
  assert.equal(isMarkerInk("#ffe60066"), true);
  assert.equal(isMarkerInk("#202020"), false);
  // Garbage is the default dark pen, readable in both themes.
  assert.ok(contrastOf(readableInk("not a colour", "dark"), "#30404d") >= INK_MIN_CONTRAST);
});

test("inkSvg: the dark theme draws a dark pen light, and a highlighter stroke wide and translucent", () => {
  const got = inkBoxOf(ink(["M100 100L300 120"], { color: "#1b2a5c" }));
  const light = attr(inkSvg(got, { theme: "light" }), "stroke");
  const dark = attr(inkSvg(got, { theme: "dark" }), "stroke");
  assert.equal(light, "#1b2a5c");
  assert.notEqual(dark, light);
  assert.ok(contrastOf(dark, "#30404d") >= INK_MIN_CONTRAST);
  const marker = inkBoxOf({ "plexus-ink": { color: "#202020", paths: ["M100 100L300 120", { d: "M100 140L300 140", color: "rgba(255, 230, 0, 0.4)" }] } });
  const svg = inkSvg(marker, { theme: "light" });
  const second = /<path d="[^"]*" stroke="(rgba[^"]*)" stroke-width="([\d.]+)"/.exec(svg);
  assert.ok(second, svg);
  assert.match(second[1], /, 0\.4\)$/);
  assert.ok(Number(second[2]) > Number(attr(svg, "stroke-width")));
});
