import assert from "node:assert/strict";
import test from "node:test";

import { colorPalette, paletteDistance, rgbToOklab, oklabToHex } from "../src/model/color.js";
import { mergePalettes, similarImages } from "../src/model/image-search.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { budgetMessage, measureBudget } from "./fixtures/speed.js";

const entry = (r, g, b, weight) => { const lab = rgbToOklab(r, g, b); return { hex: oklabToHex(lab), lab, weight }; };
const RED = [entry(224, 32, 32, 0.7), entry(255, 255, 255, 0.3)];
const REDISH = [entry(210, 50, 40, 0.65), entry(250, 250, 250, 0.35)];
const BLUE = [entry(32, 96, 224, 0.7), entry(255, 255, 255, 0.3)];
const DARK = [entry(10, 10, 10, 1)];
const LIGHT = [entry(250, 250, 250, 1)];

test("paletteDistance: zero for the same palette, symmetric, near < far, share mismatch counts", () => {
  assert.equal(paletteDistance(RED, RED), 0);
  assert.ok(Math.abs(paletteDistance(RED, BLUE) - paletteDistance(BLUE, RED)) < 1e-9);
  assert.ok(paletteDistance(RED, REDISH) < paletteDistance(RED, BLUE));
  assert.ok(paletteDistance(DARK, LIGHT) > 0.8);
  const mostlyRed = [entry(224, 32, 32, 0.9), entry(255, 255, 255, 0.1)];
  const mostlyWhite = [entry(224, 32, 32, 0.1), entry(255, 255, 255, 0.9)];
  assert.ok(paletteDistance(mostlyRed, mostlyWhite) > paletteDistance(RED, mostlyRed));
});

test("paletteDistance: weights are normalised; sizes may differ; empty or weightless palettes are infinitely far", () => {
  const scaled = RED.map((e) => ({ ...e, weight: e.weight * 0.5 }));
  assert.ok(paletteDistance(RED, scaled) < 1e-9);
  assert.ok(Number.isFinite(paletteDistance(RED, DARK)));
  assert.equal(paletteDistance([], RED), Infinity);
  assert.equal(paletteDistance(RED, null), Infinity);
  assert.equal(paletteDistance(RED, [{ lab: [0, 0, 0], weight: 0 }]), Infinity);
});

test("paletteDistance works on real k-means palettes", () => {
  const solid = (r, g, b) => { const px = new Uint8ClampedArray(64 * 4); for (let i = 0; i < 64; i += 1) { px.set([r, g, b, 255], i * 4); } return colorPalette(px); };
  assert.ok(paletteDistance(solid(200, 30, 30), solid(210, 40, 35)) < paletteDistance(solid(200, 30, 30), solid(30, 30, 200)));
});

test("paletteDistance: 5,000 comparisons of 5-colour palettes under 20 ms", () => {
  const make = (seed) => Array.from({ length: 5 }, (_, i) => entry((seed * 37 + i * 51) % 256, (seed * 11 + i * 29) % 256, (seed * 53 + i * 17) % 256, (i + 1) / 15));
  const source = make(1);
  const others = Array.from({ length: 5000 }, (_, i) => make(i + 2));
  let sink = 0;
  const verdict = measureBudget(() => { for (const o of others) sink += paletteDistance(source, o); }, 20);
  assert.ok(sink > 0);
  assert.ok(verdict.ok, budgetMessage("5,000 comparisons", verdict));
});

test("similarImages: nearest first, source and unindexed or failed items left out, figures and images mixed, capped", () => {
  const records = new Map([
    ["src", { palette: RED }],
    ["near", { palette: REDISH }],
    ["far", { palette: BLUE }],
    ["dark", { palette: DARK }],
    ["bad", { failed: true }],
    ["empty", { palette: [] }],
  ]);
  const items = [
    { key: "far", uid: "a" }, { key: "src", uid: "s" }, { key: "near", uid: "b", kind: "figure" }, { key: "dark", uid: "c" },
    { key: "missing", uid: "d" }, { key: "bad", uid: "e" }, { key: "empty", uid: "f" },
  ];
  const out = similarImages(items, records, "src", 40);
  assert.equal(out.ok, true);
  assert.deepEqual(out.rows.map((r) => r.key), ["near", "far", "dark"]);
  assert.equal(out.rows[0].kind, "figure");
  assert.deepEqual(out.rows[0].palette.length, 2);
  assert.ok(out.rows[0].distance < out.rows[1].distance);
  assert.equal(similarImages(items, records, "src", 2).rows.length, 2);
  assert.equal(similarImages(items, records, "nope").ok, false);
  assert.equal(similarImages(items, records, "bad").ok, false);
  assert.equal(similarImages(items, records, "empty").ok, false);
  assert.equal(similarImages(null, records, "src").rows.length, 0);
  const tie = similarImages([{ key: "x1" }, { key: "x2" }], new Map([["src", { palette: RED }], ["x1", { palette: BLUE }], ["x2", { palette: BLUE }]]), "src");
  assert.deepEqual(tie.rows.map((r) => r.key), ["x1", "x2"]);
});

// panel ---------------------------------------------------------------------------------------------------------------

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function makeTimers() {
  const pending = new Set();
  return {
    later(fn) {
      pending.add(fn);
      return () => pending.delete(fn);
    },
    frame: () => () => {},
    flush() {
      const fns = [...pending];
      pending.clear();
      for (const fn of fns) fn();
    },
  };
}

function setup({ types = ["image", "figure"], on = {}, host = {}, timers: useTimers = timers } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host, timers: useTimers, on: { loadTypes: () => types, ...on } });
  return { stub, restore, root, panel, timers: useTimers };
}
const q = (root, sel) => root.querySelector(sel);
const search = async (f, text) => {
  const input = q(f.root, ".pxd-panel__input");
  input.value = text;
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await tick(5);
};

const IMG = { key: "https://x.test/chart.png", url: "https://x.test/chart.png", uid: "u1", string: "![bar chart](https://x.test/chart.png)", pageTitle: "Notes", palette: ["#e02020", "#ffffff"] };
const IMG2 = { key: "https://x.test/b.png", url: "https://x.test/b.png", uid: "u2", string: "![](https://x.test/b.png)", pageTitle: "Plant notes", palette: ["#e02030"] };
const FIG = { key: "s/f2", kind: "figure", page: 3, text: "Figure 2 revenue", docTitle: "Report", blockId: "f2", sha256: "s", engine: "builtin", palette: ["#2060e0"] };

test("image and figure rows get a More like this button; clicking it enters similarity mode with a Like chip", async (t) => {
  const calls = [];
  const f = setup({
    on: {
      searchImages: async (query, limit) => {
        calls.push([query, limit]);
        if (query.like) return { similar: true, images: [IMG2], figures: [FIG], order: [{ ...IMG2, kind: "image" }, FIG] };
        return { images: [IMG], figures: [FIG] };
      },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(f.restore);
  await search(f, "chart");
  const buttons = f.root.querySelectorAll(".pxd-panel__row-like");
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].getAttribute("aria-label"), "More like this");
  assert.equal(buttons[0].getAttribute("data-like"), IMG.key);
  assert.equal(buttons[1].getAttribute("data-like"), "s/f2");
  assert.equal(q(f.root, ".pxd-panel__like").style.display, "none");
  f.stub.dispatch(buttons[0], "click");
  await tick(10);
  const chip = q(f.root, ".pxd-panel__like");
  assert.notEqual(chip.style.display, "none");
  assert.equal(q(f.root, ".pxd-panel__like-text").textContent, "Like: bar chart");
  const last = calls.at(-1);
  assert.deepEqual(last[0], { like: IMG.key, images: true, figures: true });
  assert.equal(last[1], 40);
  const rows = f.root.querySelectorAll(".pxd-panel__row");
  assert.equal(rows.length, 2);
  assert.equal(f.root.querySelectorAll(".pxd-panel__dot").length, 2);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row-like").length, 2);
});

test("× clears similarity mode and goes back to the normal search; typing clears it too", async (t) => {
  const calls = [];
  const f = setup({
    on: {
      searchImages: async (query) => { calls.push(query); return query.like ? { similar: true, images: [IMG2], figures: [], order: [IMG2] } : { images: [IMG], figures: [] }; },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(f.restore);
  await search(f, "chart");
  f.stub.dispatch(f.root.querySelectorAll(".pxd-panel__row-like")[0], "click");
  await tick(10);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row").length, 1);
  f.stub.dispatch(q(f.root, ".pxd-panel__like-x"), "click");
  await tick(10);
  assert.equal(q(f.root, ".pxd-panel__like").style.display, "none");
  assert.equal(calls.at(-1).like, undefined);
  assert.equal(calls.at(-1).text, "chart");
  f.stub.dispatch(f.root.querySelectorAll(".pxd-panel__row-like")[0], "click");
  await tick(10);
  assert.notEqual(q(f.root, ".pxd-panel__like").style.display, "none");
  const input = q(f.root, ".pxd-panel__input");
  input.value = "red";
  f.stub.dispatch(input, "input");
  assert.equal(q(f.root, ".pxd-panel__like").style.display, "none");
});

test("similarity mode respects the Image and Figure toggles and reports an unindexed source or no matches", async (t) => {
  const seen = [];
  let reply = { similar: true, images: [], figures: [], order: [] };
  const f = setup({
    on: {
      searchImages: async (query) => { seen.push(query); return query.like ? reply : { images: [IMG], figures: [FIG] }; },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(f.restore);
  await search(f, "chart");
  f.stub.dispatch(f.root.querySelectorAll(".pxd-panel__row-like")[0], "click");
  await tick(10);
  assert.match(q(f.root, ".pxd-panel__empty").textContent, /No similar images/);
  reply = { similar: false, images: [], figures: [] };
  f.stub.dispatch(q(f.root, ".pxd-panel__input"), "keydown", { key: "Enter" });
  await tick(10);
  assert.match(q(f.root, ".pxd-panel__empty").textContent, /no colours yet/);
  const box = f.root.querySelectorAll(".pxd-panel__type-box").find((b) => b.dataset.type === "figure");
  box.checked = false;
  f.stub.dispatch(box, "change");
  await tick(10);
  assert.deepEqual(seen.at(-1), { like: IMG.key, images: true, figures: false });
  const img = f.root.querySelectorAll(".pxd-panel__type-box").find((b) => b.dataset.type === "image");
  img.checked = false;
  f.stub.dispatch(img, "change");
  await tick(10);
  assert.match(q(f.root, ".pxd-panel__empty").textContent, /Turn on Image or Figure/);
});

test("no button without a search hook, and figure rows also offer Chart to table when the host can do it", async (t) => {
  const a = setup({ on: { searchParts: async () => [FIG] }, host: { librarySearch: () => ({ rows: [], queries: [] }) }, types: ["figure"] });
  t.after(a.restore);
  await search(a, "revenue");
  assert.equal(a.root.querySelectorAll(".pxd-panel__row-like").length, 0);
  assert.equal(a.root.querySelectorAll(".pxd-panel__row-chart").length, 0);
  const charted = [];
  const b = setup({
    on: { searchImages: async () => ({ images: [], figures: [FIG] }), searchParts: async () => [], chartPart: (part) => charted.push(part.blockId) },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(b.restore);
  await search(b, "revenue");
  const btn = q(b.root, ".pxd-panel__row-chart");
  assert.equal(btn.getAttribute("aria-label"), "Chart to table");
  b.stub.dispatch(btn, "click");
  assert.deepEqual(charted, ["f2"]);
});

test("WO-12 similarImages: mean-vector multi-source, source exclusion, palette merge fallback, failed records, queryVector, -word exclusion", () => {
  const dim = 4;
  const norm = (arr) => {
    const len = Math.hypot(...arr);
    return new Float32Array(arr.map((x) => x / len));
  };
  const makeVecStore = (entries) => {
    const byKey = new Map(entries.map(([k], i) => [k, i]));
    const mat = new Float32Array(entries.length * dim);
    entries.forEach(([, v], i) => mat.set(v, i * dim));
    return {
      dim,
      rowIndex: (k) => (byKey.has(k) ? byKey.get(k) : -1),
      matrix: () => mat,
      count: () => entries.length,
      version: () => 1,
    };
  };

  // Source A along axis 0, Source B along axis 1 -> normalized mean is (1, 1, 0, 0) / sqrt(2).
  // Candidate "both" aligns with (1, 1, 0, 0) (cosine ~1.0); "onlyA" aligns with (1, 0, 0, 0) (cosine ~0.707);
  // "other" aligns with (0, 0, 1, 0) (cosine 0).
  const vStore = makeVecStore([
    ["srcA", norm([1, 0, 0, 0])],
    ["srcB", norm([0, 1, 0, 0])],
    ["both", norm([1, 1, 0, 0])],
    ["onlyA", norm([1, 0.05, 0, 0])],
    ["other", norm([0, 0, 1, 0])],
    ["bad", norm([1, 1, 0, 0])],
    ["draft", norm([1, 1, 0, 0])],
  ]);
  const records = new Map([
    ["srcA", { palette: RED }],
    ["srcB", { palette: BLUE }],
    ["both", { palette: [entry(224, 32, 32, 0.35), entry(32, 96, 224, 0.35), entry(255, 255, 255, 0.3)] }],
    ["onlyA", { palette: RED }],
    ["other", { palette: DARK }],
    ["bad", { failed: true }],
    ["draft", { palette: RED, text: "draft copy" }],
  ]);
  const items = [
    { key: "srcA", uid: "a", name: "A" },
    { key: "srcB", uid: "b", name: "B" },
    { key: "onlyA", uid: "c", name: "Only A" },
    { key: "other", uid: "d", name: "Other" },
    { key: "both", uid: "e", name: "Both" },
    { key: "bad", uid: "f", name: "Bad" },
    { key: "draft", uid: "g", name: "Draft" },
  ];

  const vecOut = similarImages(items, records, ["srcA", "srcB"], 40, { vectors: vStore, exclude: ["draft"] });
  assert.equal(vecOut.ok, true);
  assert.deepEqual(vecOut.rows.map((r) => r.key), ["both", "onlyA", "other"]);
  assert.ok(vecOut.rows[0].similarity > vecOut.rows[1].similarity, "picture near both sources ranks above one near only one");

  // Palette merge fallback when one source has no vector: srcB lacks a vector in partialStore.
  const partialStore = makeVecStore([
    ["srcA", norm([1, 0, 0, 0])],
    ["both", norm([0, 0, 1, 0])],
    ["onlyA", norm([1, 0, 0, 0])],
  ]);
  const merged = mergePalettes([RED, BLUE]);
  assert.ok(Math.abs(merged.reduce((s, e) => s + e.weight, 0) - 1) < 1e-9, "merged palette weights sum to 1");
  const palOut = similarImages(items, records, ["srcA", "srcB"], 40, { vectors: partialStore, exclude: ["draft"] });
  assert.equal(palOut.ok, true);
  // Under merged RED+BLUE palette, "both" (half red, half blue) is closer than "onlyA" (all red) and "other" (dark).
  assert.equal(palOut.rows[0].key, "both");
  assert.equal(palOut.rows.some((r) => r.key === "srcA" || r.key === "srcB" || r.key === "bad"), false);

  // Query vector (note card text embedding) ranks nearest first and leaves out failed records.
  const noteOut = similarImages(items, records, null, 40, { vectors: vStore, queryVector: norm([0, 0, 1, 0]) });
  assert.equal(noteOut.ok, true);
  assert.equal(noteOut.rows[0].key, "other");
  assert.equal(noteOut.rows.some((r) => r.key === "bad"), false);
});

test("WO-12 panel: api.moreLike opens Search, paints Like: 3 pictures, compares both kinds when neither checked without changing boxes, × restores search", async (t) => {
  const calls = [];
  const hostCalls = [];
  const f = setup({
    types: ["page"],
    timers: makeTimers(),
    on: {
      searchImages: async (query, limit) => {
        calls.push([query, limit]);
        return { similar: true, images: [IMG2], figures: [FIG], order: [{ ...IMG2, kind: "image" }, FIG] };
      },
      searchParts: async () => [],
    },
    host: {
      librarySearch: (filter) => { hostCalls.push(filter); return { rows: [], queries: [] }; },
    },
  });
  t.after(f.restore);

  f.panel.close();
  assert.equal(f.panel.isOpen(), false);
  const input = q(f.root, ".pxd-panel__input");
  input.value = "red atlas -draft";
  f.stub.dispatch(input, "input");
  const redSwatch = [...f.root.querySelectorAll("[data-color]")].find((b) => b.dataset.color === "red");
  if (redSwatch) assert.equal(redSwatch.getAttribute("aria-pressed"), "true");

  const ok = f.panel.moreLike({ keys: ["https://x.test/1.png", "https://x.test/2.png", "https://x.test/3.png"] });
  assert.equal(ok, true);
  await tick(15);

  assert.equal(f.panel.isOpen(), true);
  assert.equal(f.panel.currentTab(), "search");
  assert.equal(input.value, "", "api.moreLike clears stale search box text");
  if (redSwatch) assert.equal(redSwatch.getAttribute("aria-pressed"), "false", "api.moreLike repaints swatches");
  assert.notEqual(q(f.root, ".pxd-panel__like").style.display, "none");
  assert.equal(q(f.root, ".pxd-panel__like-text").textContent, "Like: 3 pictures");

  // Neither Image nor Figure checkbox was checked -> both are compared, checkboxes stay unchecked.
  const firstQuery = calls.at(-1)[0];
  assert.deepEqual(firstQuery.like, ["https://x.test/1.png", "https://x.test/2.png", "https://x.test/3.png"]);
  assert.equal(firstQuery.images, true);
  assert.equal(firstQuery.figures, true);
  assert.equal(firstQuery.exclude, undefined, "stale exclude from before moreLike was cleared");

  // Typing a lone "-" then "-draft" through the input event keeps Like: active and narrows results.
  input.value = "-";
  f.stub.dispatch(input, "input");
  assert.notEqual(q(f.root, ".pxd-panel__like").style.display, "none", "lone '-' keeps Like: active");
  input.value = "-draft";
  f.stub.dispatch(input, "input");
  f.timers.flush();
  await tick(15);
  assert.notEqual(q(f.root, ".pxd-panel__like").style.display, "none", "'-draft' keeps Like: active");
  const lastQuery = calls.at(-1)[0];
  assert.deepEqual(lastQuery.like, ["https://x.test/1.png", "https://x.test/2.png", "https://x.test/3.png"]);
  assert.deepEqual(lastQuery.exclude, ["draft"]);

  // Emptying the box keeps Like: active.
  input.value = "";
  f.stub.dispatch(input, "input");
  f.timers.flush();
  await tick(15);
  assert.notEqual(q(f.root, ".pxd-panel__like").style.display, "none", "emptying box keeps Like: active");

  const boxes = [...f.root.querySelectorAll(".pxd-panel__type-box")];
  assert.equal(boxes.find((b) => b.dataset.type === "image").checked, false, "Image box unchanged");
  assert.equal(boxes.find((b) => b.dataset.type === "figure").checked, false, "Figure box unchanged");
  assert.equal(boxes.find((b) => b.dataset.type === "page").checked, true, "Page box unchanged");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row").length, 2);

  // × restores the ordinary search.
  const beforeHost = hostCalls.length;
  f.stub.dispatch(q(f.root, ".pxd-panel__like-x"), "click");
  await tick(15);
  assert.equal(q(f.root, ".pxd-panel__like").style.display, "none");
  assert.ok(hostCalls.length > beforeHost, "ordinary search ran after ×");
});

test("WO-16b S2 (MF4): Like: stays on for -word tokens and empty input, and exits on any non-exclude token", async (t) => {
  const calls = [];
  const f = setup({
    timers: makeTimers(),
    on: {
      searchImages: async (query) => {
        calls.push(query);
        return query.like ? { similar: true, images: [IMG2], figures: [], order: [IMG2] } : { images: [IMG], figures: [] };
      },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(f.restore);

  f.panel.moreLike({ key: IMG.key, name: "Chart" });
  await tick(15);
  const input = q(f.root, ".pxd-panel__input");
  const chip = q(f.root, ".pxd-panel__like");

  for (const val of ["-", "-draft", "-draft -logo", '-"old map"', "-#[[Work]]", ""]) {
    input.value = val;
    f.stub.dispatch(input, "input");
    assert.notEqual(chip.style.display, "none", `Like: stays on for ${JSON.stringify(val)}`);
  }

  input.value = "-draft atlas";
  f.stub.dispatch(input, "input");
  assert.equal(chip.style.display, "none", "positive word leaves Like: mode");
});

test("WO-16b S2 (SF7): refreshSearch('pictures') refreshes open Like: with empty box and no types ticked without repainting unchanged list or moving scroll", async (t) => {
  let reply = { similar: false, images: [], figures: [] };
  let searchCount = 0;
  const f = setup({
    types: [],
    timers: makeTimers(),
    on: {
      searchImages: async () => {
        searchCount += 1;
        return reply;
      },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(f.restore);

  f.panel.moreLike({ noteText: "pine forest", name: "Pine forest", fromBoard: true });
  await tick(20);
  assert.equal(searchCount, 1);
  const results = q(f.root, ".pxd-panel__list");
  const hintNode = q(results, ".pxd-panel__empty");
  assert.ok(hintNode && /no colours yet/i.test(hintNode.textContent), "initial waiting hint shown");

  // Unchanged waiting hint: refreshSearch("pictures") runs, keeps the exact hint node untouched.
  f.panel.refreshSearch("pictures");
  f.timers.flush();
  await tick(20);
  assert.equal(searchCount, 2, "refreshSearch('pictures') re-ran Like: with empty box and no types ticked");
  assert.equal(q(results, ".pxd-panel__empty"), hintNode, "unchanged waiting hint was not repainted or dropped");

  // New result arrives -> Like: list paints rows.
  reply = { similar: true, images: [IMG, IMG2], figures: [], order: [IMG, IMG2] };
  f.panel.refreshSearch("pictures");
  f.timers.flush();
  await tick(20);
  assert.equal(searchCount, 3);
  const rowsBefore = [...results.querySelectorAll(".pxd-panel__row")];
  assert.equal(rowsBefore.length, 2);
  results.scrollTop = 120;

  // Unchanged list -> exact same DOM nodes and scrollTop preserved.
  f.panel.refreshSearch("pictures");
  f.timers.flush();
  await tick(20);
  assert.equal(searchCount, 4);
  const rowsSame = [...results.querySelectorAll(".pxd-panel__row")];
  assert.equal(rowsSame.length, 2);
  assert.equal(rowsSame[0], rowsBefore[0], "unchanged Like: list did not repaint DOM");
  assert.equal(results.scrollTop, 120, "unchanged Like: list did not move scrollTop");

  // Changed list (new match added) -> updates list and preserves scrollTop.
  reply = { similar: true, images: [IMG, IMG2], figures: [FIG], order: [{ ...IMG, kind: "image" }, { ...IMG2, kind: "image" }, FIG] };
  f.panel.refreshSearch("pictures");
  f.timers.flush();
  await tick(20);
  assert.equal(searchCount, 5);
  assert.equal(results.querySelectorAll(".pxd-panel__row").length, 3);
  assert.equal(results.scrollTop, 120, "updated Like: list preserved scrollTop");
});
