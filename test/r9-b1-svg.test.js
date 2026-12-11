// R9 B1: library shapes drawn as a safe SVG string, shown only through <img src>.
import assert from "node:assert/strict";
import test from "node:test";

import { SHAPE_SVG_MAX, shapeSvg } from "../src/model/plexus-shape-svg.js";

const all = [
  { type: "rectangle", x: 0, y: 0, width: 40, height: 20, roundness: { type: 3 } },
  { type: "ellipse", x: 50, y: 0, width: 30, height: 20, backgroundColor: "#ffc9c9" },
  { type: "diamond", x: 0, y: 30, width: 20, height: 20, angle: 0.5 },
  { type: "line", x: 30, y: 30, points: [[0, 0], [20, 10]] },
  { type: "arrow", x: 60, y: 30, points: [[0, 0], [20, 0]] },
  { type: "freedraw", x: 0, y: 60, points: [[0, 0], [5, 5], [10, 2]] },
  { type: "text", x: 30, y: 60, text: "Two\nlines", fontSize: 16 },
];

test("B1 shapeSvg: one mark per element type", () => {
  const svg = shapeSvg(all);
  assert.ok(svg.startsWith("<svg "));
  assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="/);
  assert.match(svg, /<rect [^>]*rx="/);
  assert.match(svg, /<ellipse /);
  assert.match(svg, /fill="#ffc9c9"/);
  assert.match(svg, /<polygon /);
  assert.match(svg, /rotate\(/);
  assert.ok((svg.match(/<polyline /g) || []).length >= 2, "line, freedraw");
  assert.match(svg, /<path [^>]*d="M/);
  assert.match(svg, /<text /);
  assert.match(svg, /<tspan[^>]*>Two<\/tspan>/);
  assert.match(svg, /<tspan[^>]*>lines<\/tspan>/);
  assert.match(svg, /stroke="#1e1e1e"/, "default stroke restored");
  assert.match(svg, /font-size="16"/);
});

test("B1 shapeSvg: hostile text and colours, nothing that loads or links", () => {
  const svg = shapeSvg([
    { type: "text", x: 0, y: 0, text: "<script>alert(1)</script>&\"'" },
    { type: "rectangle", x: 0, y: 0, width: 10, height: 10, strokeColor: "red\" onload=\"x", backgroundColor: "url(#evil)" },
    { type: "ellipse", x: 0, y: 0, width: 10, height: 10, strokeColor: "javascript:alert(1)", link: "https://evil.test" },
    { type: "image", x: 0, y: 0, width: 10, height: 10, fileId: "f1" },
    { type: "embeddable", x: 0, y: 0, width: 10, height: 10, link: "https://evil.test" },
    { type: "rectangle", x: "<", y: 0, width: 10, height: 10, opacity: "1;x" },
  ]);
  assert.ok(svg);
  assert.doesNotMatch(svg, /<script/i);
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /onload/i);
  assert.doesNotMatch(svg, /javascript:/i);
  assert.doesNotMatch(svg, /href/i);
  assert.doesNotMatch(svg, /<image/i);
  assert.doesNotMatch(svg, /<foreignObject/i);
  assert.doesNotMatch(svg, /url\(/i);
  assert.doesNotMatch(svg, /evil/);
  assert.match(svg, /stroke="#1e1e1e"/);
});

test("B1 shapeSvg: caps, empty and bad input", () => {
  assert.equal(SHAPE_SVG_MAX, 400);
  const many = Array.from({ length: 450 }, (_, i) => ({ type: "rectangle", x: i, y: 0, width: 1, height: 1 }));
  const svg = shapeSvg(many);
  assert.equal((svg.match(/<rect /g) || []).length, 400);
  assert.equal(shapeSvg([]), null);
  assert.equal(shapeSvg(null), null);
  assert.equal(shapeSvg([{ type: "rectangle", isDeleted: true, x: 0, y: 0, width: 1, height: 1 }]), null);
  assert.equal(shapeSvg([{ type: "frame", x: 0, y: 0, width: 1, height: 1 }]), null);
});
