// WO-11: splitImageQuery, -word exclusions, text:word picture-text search, file-name guard,
// meaning search exclusions/filters, and filterImageItems (multi-block narrowing, orphan, thisBoard, PDF-only).
import assert from "node:assert/strict";
import test from "node:test";

import { CLIP_DIM, normalizeVector } from "../src/model/clip/rank.js";
import { colorPalette } from "../src/model/color.js";
import {
  filterImageItems,
  isFileNameToken,
  meaningPrompt,
  positiveSearchText,
  searchImages,
  searchImagesByMeaning,
  splitImageQuery,
  stripColorWords,
} from "../src/model/image-search.js";

function unitVec(seed) {
  const v = new Float32Array(CLIP_DIM);
  for (let i = 0; i < CLIP_DIM; i += 1) {
    v[i] = Math.sin((i + 1) * (seed + 1.37)) + 0.5 * Math.cos((i + 3) * (seed + 0.71));
  }
  return normalizeVector(v);
}

function fakeVectorStore(entries) {
  const keys = entries.map(([k]) => k);
  const byKey = new Map(keys.map((k, i) => [k, i]));
  const mat = new Float32Array(entries.length * CLIP_DIM);
  entries.forEach(([, vec], i) => mat.set(vec, i * CLIP_DIM));
  return {
    dim: CLIP_DIM,
    rowIndex: (k) => (byKey.has(k) ? byKey.get(k) : -1),
    matrix: () => mat,
    count: () => entries.length,
    version: () => 1,
  };
}

function solidPalette(r, g, b) {
  const rgba = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return colorPalette(rgba);
}

test("WO-11 splitImageQuery: exclusions, quoted phrases, dashes, text:word, case, colours and #hex", () => {
  assert.deepEqual(splitImageQuery("chart -draft"), {
    words: ["chart"],
    colors: [],
    exclude: ["draft"],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery('-"bar chart"'), {
    words: [],
    colors: [],
    exclude: ["bar chart"],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery("well-known e-mail"), {
    words: ["well-known", "e-mail"],
    colors: [],
    exclude: [],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery("-"), {
    words: [],
    colors: [],
    exclude: [],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery("-blue"), {
    words: [],
    colors: [],
    exclude: ["blue"],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery("text:cusum"), {
    words: [],
    colors: [],
    exclude: [],
    textOnly: ["cusum"],
  });
  assert.deepEqual(splitImageQuery('text:"control chart"'), {
    words: [],
    colors: [],
    exclude: [],
    textOnly: ["control chart"],
  });
  assert.deepEqual(splitImageQuery("Text:"), {
    words: [],
    colors: [],
    exclude: [],
    textOnly: [],
  });
  assert.deepEqual(splitImageQuery("TEXT:Sigma text:Alpha"), {
    words: [],
    colors: [],
    exclude: [],
    textOnly: ["sigma", "alpha"],
  });

  const mixed = splitImageQuery('blue #1e90ff "bar chart" -draft -"old version" text:cusum text:"control limit"');
  assert.deepEqual(mixed.words, ["bar chart"]);
  assert.equal(mixed.colors.length, 2);
  assert.equal(mixed.colors[0].name, "blue");
  assert.equal(mixed.colors[1].hex, "#1e90ff");
  assert.deepEqual(mixed.exclude, ["draft", "old version"]);
  assert.deepEqual(mixed.textOnly, ["cusum", "control limit"]);

  assert.equal(stripColorWords('blue chart -draft text:cusum'), "chart");
  assert.equal(positiveSearchText('blue "bar chart" -draft -"old v" text:cusum'), 'blue "bar chart"');
  assert.equal(positiveSearchText("text:cusum"), "");
  assert.equal(positiveSearchText("-draft"), "");
});

test("WO-11 searchImages: exclusions across name, block text, page title, picture text; text:word; exclusions-only", () => {
  const items = [
    { key: "k-name", name: "draft_chart.png", string: "![draft_chart.png](https://x.test/1.png)", pageTitle: "Ops", hay: "draft_chart.png\nops" },
    { key: "k-block", name: "fig1.png", string: "rough draft of ![fig1.png](https://x.test/2.png)", pageTitle: "Ops", hay: "fig1.png\nrough draft of ![fig1.png](https://x.test/2.png)\nops" },
    { key: "k-page", name: "fig2.png", string: "![fig2.png](https://x.test/3.png)", pageTitle: "Draft Notes", hay: "fig2.png\ndraft notes" },
    { key: "k-ocr", name: "fig3.png", string: "![fig3.png](https://x.test/4.png)", pageTitle: "Final", hay: "fig3.png\nfinal" },
    { key: "k-clean", name: "cusum_plot.png", string: "![cusum_plot.png](https://x.test/5.png)", pageTitle: "Final", hay: "cusum_plot.png\nfinal" },
  ];
  const records = new Map([
    ["k-ocr", { palette: solidPalette(30, 80, 220), text: "Preliminary DRAFT copy CUSUM upper limit" }],
    ["k-clean", { palette: solidPalette(30, 80, 220), text: "Shewhart chart 2026" }],
    ["k-block", { palette: solidPalette(30, 80, 220), text: "CUSUM control chart steady state" }],
  ]);

  // -draft drops items whose name, block text, page title, or picture text contains "draft".
  const excl = searchImages(items, records, { text: "-draft" }).map((r) => r.key);
  assert.deepEqual(excl, ["k-clean"]);

  // Quoted exclusion phrase
  const exclPhrase = searchImages(items, records, { text: '-"draft notes"' }).map((r) => r.key);
  assert.equal(exclPhrase.includes("k-page"), false);
  assert.equal(exclPhrase.includes("k-name"), true);

  // text:cusum matches ONLY record.text, NOT k-clean whose name/hay has "cusum_plot.png".
  const textHits = searchImages(items, records, { text: "text:cusum" }).map((r) => r.key);
  assert.deepEqual(textHits, ["k-block", "k-ocr"]);

  // Multiple text: tokens must all match; combines with exclusions and colours.
  const combo = searchImages(items, records, { text: 'blue text:cusum text:"control chart" -preliminary' }).map((r) => r.key);
  assert.deepEqual(combo, ["k-block"]);

  // Works for figures as well as graph images.
  const figs = [
    { key: "sha/f1", kind: "figure", page: 2, text: "cusum figure caption", docTitle: "Paper", hay: "cusum figure caption" },
    { key: "sha/f2", kind: "figure", page: 3, text: "Figure 2", docTitle: "Paper", hay: "figure 2" },
  ];
  const figRecs = new Map([
    ["sha/f1", { text: "axis voltage" }],
    ["sha/f2", { text: "CUSUM threshold exceeded" }],
  ]);
  assert.deepEqual(searchImages(figs, figRecs, { text: "text:cusum" }).map((r) => r.key), ["sha/f2"]);
});

test("WO-11 meaningPrompt and searchImagesByMeaning: exclusions, text:, file-name guard, and filters", () => {
  assert.equal(meaningPrompt("chart -draft text:cusum"), "chart");
  assert.equal(meaningPrompt("blue chart -draft text:cusum"), "blue chart");
  assert.equal(meaningPrompt("foods-12-01084-g002"), "");
  assert.equal(meaningPrompt("IMG_2034.jpg"), "");
  assert.equal(meaningPrompt("diagram.png.enc"), "");
  assert.equal(meaningPrompt("covid-19"), "covid-19");
  assert.equal(meaningPrompt("p53 protein"), "p53 protein");
  assert.equal(isFileNameToken("foods-12-01084-g002"), true);
  assert.equal(isFileNameToken("IMG_2034.jpg"), true);
  assert.equal(isFileNameToken("covid-19"), false);
  assert.equal(isFileNameToken("well-known-fact"), false);

  const qVec = unitVec(1);
  const store = fakeVectorStore([
    ["k-good", qVec],
    ["k-excl", qVec],
    ["k-notext", qVec],
  ]);
  const items = [
    { key: "k-good", name: "photo.png", hay: "photo.png\nlab" },
    { key: "k-excl", name: "draft.png", hay: "draft.png\nlab" },
    { key: "k-notext", name: "other.png", hay: "other.png\nlab" },
  ];
  const records = new Map([
    ["k-good", { text: "CUSUM axis" }],
    ["k-excl", { text: "CUSUM axis" }],
    ["k-notext", { text: "unrelated" }],
  ]);

  // Excluded picture and picture failing text:cusum are never returned as meaning rows.
  const meaning = searchImagesByMeaning(items, records, {
    text: "chart -draft text:cusum",
    queryVector: qVec,
    vectors: store,
  });
  assert.deepEqual(meaning.map((r) => r.key), ["k-good"]);

  // File-name queries return zero meaning rows even when vectors match identically.
  assert.deepEqual(searchImagesByMeaning(items, records, {
    text: "foods-12-01084-g002",
    queryVector: qVec,
    vectors: store,
  }), []);
  assert.deepEqual(searchImagesByMeaning(items, records, {
    text: "IMG_2034.jpg",
    queryVector: qVec,
    vectors: store,
  }), []);

  // covid-19 and p53 protein DO return meaning rows.
  assert.equal(searchImagesByMeaning(items, records, {
    text: "covid-19",
    queryVector: qVec,
    vectors: store,
  }).length, 3);
  assert.equal(searchImagesByMeaning(items, records, {
    text: "p53 protein",
    queryVector: qVec,
    vectors: store,
  }).length, 3);
});

test("WO-11 filterImageItems: multi-block narrowing, Not on any board, On this board, and PDF-only filters", () => {
  const NOW = Date.parse("2026-10-20T12:00:00Z");
  const DAY = 86400000;
  const shared = {
    key: "https://x.test/shared.png",
    url: "https://x.test/shared.png",
    uid: "u-new",
    string: "![newer](https://x.test/shared.png)",
    pageTitle: "Daily",
    edited: NOW - DAY,
    name: "newer",
    count: 2,
    hay: "newer\ndaily\nolder\nlab",
    blocks: [
      { uid: "u-new", string: "![newer](https://x.test/shared.png)", pageTitle: "Daily", edited: NOW - DAY, name: "newer", fileName: "shared.png", named: true },
      { uid: "u-old", string: "![older](https://x.test/shared.png)", pageTitle: "Lab", edited: NOW - 5 * DAY, name: "older", fileName: "shared.png", named: true },
    ],
  };
  const solo = {
    key: "https://x.test/solo.png",
    url: "https://x.test/solo.png",
    uid: "u-solo",
    string: "![solo](https://x.test/solo.png)",
    pageTitle: "Lab",
    edited: NOW - 2 * DAY,
    name: "solo",
    count: 1,
    hay: "solo\nlab",
    blocks: [
      { uid: "u-solo", string: "![solo](https://x.test/solo.png)", pageTitle: "Lab", edited: NOW - 2 * DAY, name: "solo", fileName: "solo.png", named: true },
    ],
  };
  const metaMap = new Map([
    ["u-new", { created: NOW - 20 * DAY, edited: NOW - DAY, createdBy: "Bo", editedBy: "Bo", refs: 0, children: 0 }],
    ["u-old", { created: NOW - 3 * DAY, edited: NOW - 5 * DAY, createdBy: "Ann", editedBy: "Ann", refs: 2, children: 1 }],
    ["u-solo", { created: NOW - 1 * DAY, edited: NOW - 2 * DAY, createdBy: "Ann", editedBy: "Bo", refs: 0, children: 0 }],
  ]);

  // Under page = Lab keeps shared via u-old (downgraded to u-old, pageTitle Lab) and solo (u-solo, newer).
  const underLab = filterImageItems([shared, solo], { under: "lab" }, { now: NOW });
  assert.deepEqual(underLab.map((r) => [r.uid, r.pageTitle, r.count]), [
    ["u-solo", "Lab", 1],
    ["u-old", "Lab", 1],
  ]);

  // Created by Ann + Has linked references + Has children + Created within 7 days -> only u-old survives.
  const byAnn = filterImageItems([shared, solo], {
    createdBy: "ann",
    refs: true,
    children: true,
    days: 7,
    dayMode: "created",
  }, { metaMap, now: NOW });
  assert.deepEqual(byAnn.map((r) => [r.uid, r.pageTitle]), [["u-old", "Lab"]]);

  // Not on any board drops shared when ANY holding block (even u-old) is on a board.
  const orphans = filterImageItems([shared, solo], { orphan: true }, { onBoardSet: new Set(["u-old"]) });
  assert.deepEqual(orphans.map((r) => r.uid), ["u-solo"]);
  // No on-board answer under Not on any board returns nothing (never unfiltered rows).
  assert.deepEqual(filterImageItems([shared, solo], { orphan: true }, { onBoardSet: null }), []);
  // allBlocks lets Not on any board check all holding blocks even when item.blocks is narrowed by tag/days.
  const narrowed = { ...shared, blocks: [shared.blocks[1]], allBlocks: shared.blocks };
  assert.deepEqual(filterImageItems([narrowed, solo], { orphan: true }, { onBoardSet: new Set(["u-old"]) }).map((r) => r.uid), ["u-solo"]);

  // On this board matches a holding block uid OR a board card displaying the same URL.
  const onBoardByUid = filterImageItems([shared, solo], { thisBoard: true }, { boardUids: new Set(["u-old"]), boardUrls: new Set() });
  assert.deepEqual(onBoardByUid.map((r) => r.key), ["https://x.test/shared.png"]);
  const onBoardByUrl = filterImageItems([shared, solo], { thisBoard: true }, { boardUids: new Set(), boardUrls: new Set(["https://x.test/solo.png"]) });
  assert.deepEqual(onBoardByUrl.map((r) => r.key), ["https://x.test/solo.png"]);

  // Parsed PDFs only and Has highlights return no graph pictures.
  assert.deepEqual(filterImageItems([shared, solo], { parsed: true }), []);
  assert.deepEqual(filterImageItems([shared, solo], { highlights: true }), []);
});

test("WO-11b: figure word search ignores the document title; exclusions still read it", () => {
  const items = [
    { kind: "figure", key: "f1", hay: "growth curve", docTitle: "Salmonella in dry foods" },
    { kind: "figure", key: "f2", hay: "salmonella counts", docTitle: "Other paper" },
  ];
  const records = new Map();
  assert.deepEqual(searchImages(items, records, { text: "salmonella" }).map((r) => r.key), ["f2"]);
  assert.deepEqual(searchImages(items, records, { text: "curve -salmonella" }).map((r) => r.key), []);
});

test("WO-11c: filterImageItems On this board uses boardUids and boardUrls only", () => {
  const items = [
    { uid: "a", key: "u-a", url: "https://x.test/a.png", blocks: [{ uid: "a" }] },
    { uid: "b", key: "u-b", url: "https://x.test/b.png", blocks: [{ uid: "b" }] },
    { uid: "c", key: "u-c", url: "https://x.test/c.png", blocks: [{ uid: "c" }] },
  ];
  const out = filterImageItems(items, { thisBoard: true }, {
    boardUids: new Set(["a"]),
    boardUrls: new Set(["https://x.test/b.png"]),
    isOnBoard: () => { throw new Error("per-block walk"); },
  });
  assert.deepEqual(out.map((r) => r.uid), ["a", "b"]);
});

test("WO-14 S4 (MF6.1): searchImages does one pass over prepared items with no join/lowercase per item, and falls back to item.text without hay", () => {
  let hayReads = 0;
  let fieldReads = 0;
  const items = Array.from({ length: 200 }, (_, i) => {
    const hayVal = i === 10 ? "cat portrait\nlab" : `item_${i}\nnotes`;
    const obj = { key: `k-${i}`, uid: `u-${i}` };
    Object.defineProperty(obj, "hay", { enumerable: true, get() { hayReads += 1; return hayVal; } });
    Object.defineProperty(obj, "name", { enumerable: true, get() { fieldReads += 1; return `Name ${i}`; } });
    Object.defineProperty(obj, "string", { enumerable: true, get() { fieldReads += 1; return `![Name ${i}](https://x/${i}.png)`; } });
    Object.defineProperty(obj, "pageTitle", { enumerable: true, get() { fieldReads += 1; return "Notes"; } });
    return obj;
  });

  const origLower = String.prototype.toLowerCase;
  const origJoin = Array.prototype.join;
  let lowerCalls = 0;
  let joinCalls = 0;
  String.prototype.toLowerCase = function (...args) { lowerCalls += 1; return origLower.apply(this, args); };
  Array.prototype.join = function (...args) { joinCalls += 1; return origJoin.apply(this, args); };
  let found;
  try {
    found = searchImages(items, new Map(), { text: "cat -draft" }, 40);
  } finally {
    String.prototype.toLowerCase = origLower;
    Array.prototype.join = origJoin;
  }
  assert.equal(found.length, 1);
  assert.equal(found[0].key, "k-10");
  assert.ok(hayReads <= items.length + 2, `expected <= ${items.length + 2} hay reads, got ${hayReads}`);
  assert.ok(fieldReads <= 6, `expected <= 6 fallback field reads (only winning row), got ${fieldReads}`);
  assert.ok(lowerCalls < 20, `expected < 20 toLowerCase calls on 200 items, got ${lowerCalls}`);
  assert.ok(joinCalls < 20, `expected < 20 Array.join calls on 200 items, got ${joinCalls}`);

  // Unprepared figure item without hay falls back to item.text.
  const figNoHay = { key: "fig:1", kind: "figure", page: 2, text: "Figure 2: Enzyme kinetics curve" };
  const figFound = searchImages([figNoHay], new Map(), { text: "kinetics" }, 40);
  assert.equal(figFound.length, 1);
  assert.equal(figFound[0].key, "fig:1");
});

test("WO-14 S5 (MF7): query parser and isFileNameToken handle scientific terms, quoted filenames/colours, -#[[two words]], --, and cat -cat", () => {
  // File names -> isFileNameToken true, meaningPrompt empty
  for (const fn of [
    "IMG_2041",
    "Screenshot 2026-11-03 at 10.14.22.png",
    "photo.png",
    "photo.png?alt=media",
    "figure-3b.jpg",
    "foods-12-01084-g002",
  ]) {
    assert.equal(isFileNameToken(fn), true, `expected filename: ${fn}`);
    assert.equal(meaningPrompt(fn), "", `expected empty meaningPrompt for filename: ${fn}`);
  }
  assert.equal(meaningPrompt('"Screenshot (1).png"'), "", "quoted filename with spaces skips meaning search");
  assert.equal(meaningPrompt('"Screenshot 2026-11-03 at 10.14.22.png"'), "");

  // Scientific/technical hyphenated & dotted terms -> words, NOT file names
  for (const term of ["sars-cov-2", "gpt-4.5", "type-2-diabetes", "omega-3-6", "3d-ct-scan"]) {
    assert.equal(isFileNameToken(term), false, `expected word, not filename: ${term}`);
    assert.equal(meaningPrompt(term), term, `expected meaningPrompt to keep word: ${term}`);
  }

  // Quoted colour / operator tokens stay words for splitImageQuery and meaningPrompt
  assert.deepEqual(splitImageQuery('"blue"').words, ["blue"]);
  assert.deepEqual(splitImageQuery('"blue"').colors, []);
  assert.equal(meaningPrompt('"blue"'), "blue");
  assert.deepEqual(splitImageQuery('"-draft"').words, ["-draft"]);
  assert.equal(meaningPrompt('"-draft"'), "-draft");
  assert.deepEqual(splitImageQuery('"#1e90ff"').words, ["#1e90ff"]);
  assert.equal(meaningPrompt('"#1e90ff"'), "#1e90ff");
  assert.equal(meaningPrompt("blue"), "", "unquoted bare colour produces no meaning prompt");

  // -#[[two words]] and text:#[[two words]] stay single tokens
  const negTag = splitImageQuery("chart -#[[two words]]");
  assert.deepEqual(negTag.words, ["chart"]);
  assert.deepEqual(negTag.exclude, ["#[[two words]]"]);
  const txtTag = splitImageQuery("text:#[[two words]]");
  assert.deepEqual(txtTag.words, []);
  assert.deepEqual(txtTag.textOnly, ["#[[two words]]"]);

  // -- and --- are ignored (do not exclude "-")
  const dashes = splitImageQuery("-- --- chart");
  assert.deepEqual(dashes.words, ["chart"]);
  assert.deepEqual(dashes.exclude, []);

  // cat -cat produces no meaning prompt and returns no meaning rows
  assert.equal(meaningPrompt("cat -cat"), "");
  assert.equal(meaningPrompt("red cat -cat"), "");
  const qVec = unitVec(1);
  const store = fakeVectorStore([["k1", qVec]]);
  assert.deepEqual(searchImagesByMeaning([{ key: "k1", hay: "dog" }], new Map(), {
    text: "cat -cat",
    queryVector: qVec,
    vectors: store,
  }), []);
});
