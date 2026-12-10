import assert from "node:assert/strict";
import test from "node:test";

import {
  IMAGE_LIST_PATTERN,
  blockDisplay,
  blockKind,
  collectImageBlocks,
  editedSince,
  extractBlockImages,
  isDailyTitle,
  isEncryptedUploadUrl,
  isListableImageUrl,
  isMachineFileName,
  libraryCard,
  libraryFilterActive,
  libraryKind,
  librarySelective,
  narrowLibrary,
  normalizeLibraryFilter,
  pictureDisplayName,
  recentDailyTitles,
} from "../src/model/library.js";
import { createHost, IMAGE_ONBOARD_PULL, IMAGE_ONBOARD_PARENTS_PULL } from "../src/host/roam.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { IMAGE_META_PULL, userName } from "../src/model/search-sort.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const NOW = Date.parse("2026-10-01T19:00:00Z");
const DAY = 86400000;

const ROWS = [
  { uid: "p1", kind: "page", title: "Plexus Notes", edited: NOW - DAY, tags: ["TODO"], onBoard: false },
  { uid: "d1", kind: "page", title: "October 1st, 2026", edited: NOW - DAY, tags: [], onBoard: false },
  { uid: "k1", kind: "block", string: "fixture alpha", pageTitle: "Lab", edited: NOW - DAY, tags: ["TODO"], onBoard: true },
  { uid: "k2", kind: "block", string: "fixture orphan", pageTitle: "Lab", edited: NOW - 10 * DAY, tags: [], onBoard: false },
  { uid: "bd", kind: "board", title: "P1 fixture", pageTitle: "Lab", edited: NOW, tags: ["TODO"], onBoard: true },
  { uid: "old", kind: "block", string: "fixture stale", pageTitle: "Lab", tags: ["TODO"], onBoard: false },
];

const ids = (rows) => rows.map((r) => r.uid);

test("normalize keeps tag case, strips a leading hash, and floors days", () => {
  assert.deepEqual(normalizeLibraryFilter({ type: "nope", tag: "#TODO", days: 2.9, orphan: true, text: " a " }), {
    types: [],
    tag: "TODO",
    days: 2,
    orphan: true,
    text: "a",
    pages: "",
  });
  assert.equal(normalizeLibraryFilter({ days: -4 }).days, 0);
  assert.equal(normalizeLibraryFilter({ tag: "[[TODO]]" }).tag, "TODO");
  assert.equal(normalizeLibraryFilter({ orphan: "true" }).orphan, false);
});

test("a daily title uses the same suffix rule as dailyPageTitle", () => {
  assert.equal(isDailyTitle(dailyPageTitle(new Date(2026, 8, 1, 12))), true);
  assert.equal(isDailyTitle(dailyPageTitle(new Date(2026, 8, 11, 12))), true);
  assert.equal(isDailyTitle(dailyPageTitle(new Date(2026, 8, 23, 12))), true);
  assert.equal(isDailyTitle("September 1th, 2026"), false);
  assert.equal(isDailyTitle("September 11st, 2026"), false);
  assert.equal(isDailyTitle("Plexus Notes"), false);
  const noon = new Date(2026, 9, 1, 23, 30);
  assert.deepEqual(recentDailyTitles(3, noon), [0, 1, 2].map((i) => dailyPageTitle(new Date(2026, 9, 1 - i, 12))));
});

test("editedSince treats days 0 as off and a missing time as a miss", () => {
  assert.equal(editedSince(null, 3, NOW), false);
  assert.equal(editedSince(NOW, 0, NOW), true);
  assert.equal(editedSince(NOW - 3 * DAY, 3, NOW), false);
  assert.equal(editedSince(NOW - 3 * DAY + 1, 3, NOW), true);
});

test("each library filter is a subset of the wider row set", () => {
  const base = narrowLibrary(ROWS, { text: "fixture" }, NOW);
  assert.deepEqual(ids(base), ["k1", "k2", "bd", "old"]);
  for (const filter of [
    { text: "fixture", type: "block" },
    { text: "fixture", type: "board" },
    { text: "fixture", orphan: true },
    { text: "fixture", days: 3 },
    { text: "fixture", tag: "TODO" },
    { text: "fixture", type: "block", orphan: true, days: 3 },
  ]) {
    const got = narrowLibrary(ROWS, filter, NOW);
    assert.ok(got.length < base.length, JSON.stringify(filter));
    const have = new Set(ids(base));
    assert.ok(got.every((row) => have.has(row.uid)), JSON.stringify(filter));
  }
  assert.deepEqual(ids(narrowLibrary(ROWS, { text: "fixture", type: "block", orphan: true }, NOW)), ["k2", "old"]);
  assert.deepEqual(ids(narrowLibrary(ROWS, { text: "fixture", days: 3 }, NOW)), ["k1", "bd"]);
  assert.deepEqual(ids(narrowLibrary(ROWS, { text: "fixture", tag: "#TODO" }, NOW)), ["k1", "bd", "old"]);
});

test("daily is not a page, boards are never orphans, and tag case is exact", () => {
  assert.deepEqual(ids(narrowLibrary(ROWS, { type: "page" }, NOW)), ["p1"]);
  assert.deepEqual(narrowLibrary(ROWS, { type: "daily" }, NOW).map(libraryKind), ["daily"]);
  assert.equal(narrowLibrary([{ uid: "b", kind: "board", title: "B", onBoard: false, tags: [] }], { orphan: true }, NOW).length, 0);
  const tagged = [{ uid: "a", kind: "block", string: "x", tags: ["todo"], onBoard: false }];
  assert.equal(narrowLibrary(tagged, { tag: "TODO" }, NOW).length, 0);
  assert.equal(narrowLibrary(tagged, { tag: "#todo" }, NOW).length, 1);
  assert.deepEqual(ids(narrowLibrary([
    { uid: "a", kind: "block", string: "x", edited: NOW, tags: [] },
    { uid: "b", kind: "block", string: "x", tags: [] },
  ], { days: 1 }, NOW)), ["a"]);
});

test("libraryCard builds a page ref or a block ref", () => {
  const daily = narrowLibrary(ROWS, { type: "daily" }, NOW)[0];
  assert.deepEqual(libraryCard(daily), { string: "[[October 1st, 2026]]", text: "October 1st, 2026", kind: "daily", label: "daily" });
  assert.equal(libraryCard(ROWS[0]).string, "[[Plexus Notes]]");
  assert.equal(libraryCard(ROWS[2]).string, "((k1))");
  assert.equal(libraryCard(ROWS[2]).label, "in Lab");
  assert.equal(libraryCard(ROWS[4]).string, "((bd))");
  assert.equal(libraryCard(ROWS[4]).text, "P1 fixture");
  assert.equal(libraryCard({ kind: "block", uid: "u", string: "x".repeat(200) }).text.length, 120);
});

test("orphan-only and days-only are not selective searches", () => {
  assert.equal(libraryFilterActive({}), false);
  assert.equal(libraryFilterActive({ type: "daily" }), true);
  assert.equal(libraryFilterActive({ orphan: true }), true);
  assert.equal(librarySelective({ orphan: true }), false);
  assert.equal(librarySelective({ days: 5 }), false);
  assert.equal(librarySelective({ type: "page", days: 5 }), false);
  assert.equal(librarySelective({ type: "block" }), false);
  assert.equal(librarySelective({ type: "daily" }), true);
  assert.equal(librarySelective({ type: "board" }), true);
  assert.equal(librarySelective({ text: "a" }), true);
  assert.equal(librarySelective({ tag: "#TODO" }), true);
});

test("narrowLibrary: every word of the text must match, in any order", () => {
  const rows = [{ kind: "block", uid: "x1", string: "Fixture swab limits for zone one" }, { kind: "block", uid: "x2", string: "Fixture only" }];
  assert.deepEqual(narrowLibrary(rows, { text: "zone fixture swab" }, NOW).map((r) => r.uid), ["x1"]);
  assert.deepEqual(narrowLibrary(rows, { text: "fixture" }, NOW).map((r) => r.uid), ["x1", "x2"]);
});

test("extractBlockImages finds markdown images, image links (.enc too), bare URLs, multiple per block, without altering blockKind", () => {
  const multi = [
    "![First chart](https://x.test/no-ext-id)",
    "[Zone map](https://x.test/dir/zone%20map.webp?v=2)",
    "[](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fmy%20scan.PNG.enc?alt=media)",
    "See https://x.test/bare.avif, https://x.test/photo.jpeg.enc. and [not img](https://x.test/doc.html) https://x.test/p?img=a.png",
  ].join(" ");
  const found = extractBlockImages(multi);
  assert.deepEqual(found, [
    { url: "https://x.test/no-ext-id", name: "First chart" },
    { url: "https://x.test/dir/zone%20map.webp?v=2", name: "Zone map" },
    { url: "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fmy%20scan.PNG.enc?alt=media", name: "my scan.PNG" },
    { url: "https://x.test/bare.avif", name: "bare.avif" },
    { url: "https://x.test/photo.jpeg.enc", name: "photo.jpeg" },
  ]);

  // All required extensions + .enc match the single datalog regex as well.
  const re = new RegExp(IMAGE_LIST_PATTERN.replace(/^\(\?i\)/, ""), "i");
  for (const ext of ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"]) {
    for (const s of [`https://x.test/a.${ext}`, `https://x.test/a.${ext}.enc`, `[pic](https://x.test/a.${ext}?w=1)`]) {
      assert.ok(re.test(s), `datalog regex should match ${s}`);
      assert.equal(extractBlockImages(s).length, 1, `extractBlockImages should match ${s}`);
    }
  }
  assert.equal(re.test("https://x.test/page.png.html"), false);
  assert.equal(re.test("https://x.test/page?img=a.png"), false);

  // Card kind on the board stays unchanged.
  assert.equal(blockKind("https://x.test/a.png"), "web");
  assert.equal(blockKind("[pic](https://x.test/a.png)"), "web");
  assert.equal(blockKind("See https://x.test/a.png today"), "block");
  assert.equal(blockKind("![](https://x.test/a.png)"), "image");
});

test("collectImageBlocks and host.listImageBlocks deduplicate newest-first, count blocks, raise default cap above 2000, and obey tag/days", () => {
  const deduped = collectImageBlocks([
    ["u1", "![old](https://x.test/shared.png)", "OldPage", NOW - 5 * DAY],
    ["u2", "![newest](https://x.test/shared.png) https://x.test/shared.png", "NewPage", NOW - DAY],
    ["u3", "https://x.test/shared.png", "MidPage", NOW - 3 * DAY],
    ["u4", "![solo](https://x.test/solo.jpg)", "SoloPage", NOW],
    ["u5", "![sys](https://x.test/sys.png)", "roam/css", NOW + DAY],
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].uid, "u4");
  assert.equal(deduped[0].count, 1);
  assert.equal(deduped[1].uid, "u2");
  assert.equal(deduped[1].name, "newest");
  assert.equal(deduped[1].pageTitle, "NewPage");
  assert.equal(deduped[1].edited, NOW - DAY);
  assert.equal(deduped[1].count, 3);

  // Ranks newest-first BEFORE cutting when limit is smaller than total.
  const many = Array.from({ length: 2500 }, (_, i) => [
    `b${i}`,
    `![pic ${i}](https://x.test/p${i}.png)`,
    "Gallery",
    1000 + i,
  ]);
  const queries = [];
  const host = createHost({
    api: {
      data: {
        q(query, ...args) {
          queries.push({ query, args });
          if (query.includes(":block/refs")) {
            const tagName = args[1];
            return tagName === "lab" ? [many[10], many[2499]] : [];
          }
          if (query.includes("(> ?e ?since)")) {
            const since = args.at(-1);
            return many.filter((r) => r[3] > since);
          }
          return many;
        },
      },
    },
  });

  // Default cap is 20,000 (> 2,000) and uses get-else for :edit/time when no day filter is set (so blocks lacking :edit/time stay listed and edited ones stay newest-first).
  const all = host.listImageBlocks();
  assert.equal(queries.length, 1);
  assert.match(queries[0].query, /\[\(get-else \$ \?b :edit\/time 0\) \?e\]\]$/);
  assert.doesNotMatch(queries[0].query, /\[\?b :edit\/time \?e\]/);
  assert.equal(queries[0].args[0], IMAGE_LIST_PATTERN);
  assert.equal(all.length, 2500);
  assert.equal(all[0].uid, "b2499");
  assert.equal(all[2499].uid, "b0");

  // Cutting to 5 keeps the 5 newest, not the first 5 in query order.
  const top5 = host.listImageBlocks(5);
  assert.deepEqual(top5.map((r) => r.uid), ["b2499", "b2498", "b2497", "b2496", "b2495"]);

  // Tag and days filters flow into the one datalog query.
  const tagged = host.listImageBlocks(undefined, { tag: "#lab" });
  assert.match(queries.at(-1).query, /\[?tag :node\/title \?name\].*\[?b :block\/refs \?tag\]/);
  assert.deepEqual(tagged.map((r) => r.uid), ["b2499", "b10"]);

  const recent = host.listImageBlocks(undefined, { days: 1, now: 3499 + DAY - 10 });
  assert.match(queries.at(-1).query, /:edit\/time \?e/);
  assert.match(queries.at(-1).query, /\[\(> \?e \?since\)\]/);
  assert.equal(recent.length, 10);
  assert.equal(recent[0].uid, "b2499");
});

test("WO-1b Part 0 A/B/H/I: only .enc URLs decrypt, names drop .enc, invalid addresses drop, nameless images use pageTitle", () => {
  // Part 0A: only .enc paths are encrypted uploads; plain firebasestorage URLs are not.
  assert.equal(isEncryptedUploadUrl("https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic.png.enc?alt=media"), true);
  assert.equal(isEncryptedUploadUrl("https://cdn.example/a/b.JPG.ENC?t=1"), true);
  assert.equal(isEncryptedUploadUrl("https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic.png?alt=media"), false);
  assert.equal(isEncryptedUploadUrl("https://x.test/pic.png?foo=.enc"), false);

  // Part 0B: displayed file names drop trailing .enc in both extractBlockImages and blockDisplay.
  assert.equal(blockDisplay("![](https://firebasestorage.googleapis.com/v0/b/x/o/photo.png.enc?alt=media)").text, "photo.png");
  assert.equal(extractBlockImages("![](https://x.test/scan.webp.ENC)")[0].name, "scan.webp");

  // Part 0H: keep only http(s) and localImagePath; drop data:, blob:, relative, protocol-relative, and unparseable URLs.
  assert.equal(isListableImageUrl("https://x.test/a.png"), true);
  assert.equal(isListableImageUrl("http://x.test/a.png"), true);
  assert.equal(isListableImageUrl("file:///Users/me/lab%20note.png"), true);
  assert.equal(isListableImageUrl("/Users/me/scan.png"), true);
  assert.equal(isListableImageUrl("data:image/png;base64,AAAA"), false);
  assert.equal(isListableImageUrl("blob:https://roamresearch.com/abc"), false);
  assert.equal(isListableImageUrl("images/local.png"), false);
  assert.equal(isListableImageUrl("./local.png"), false);
  assert.equal(isListableImageUrl("//cdn.example/a.png"), false);
  assert.equal(isListableImageUrl("http://[::1"), false);

  const mixed = [
    ["u1", "![](data:image/png;base64,iVBORw0KGgo=) ![](blob:https://roamresearch.com/123) ![](relative/pic.png) ![](http://[::1)", "Junk", NOW],
    ["u2", "![](https://x.test/good.png) ![](file:///Users/me/local.png) ![](/Users/me/abs.png)", "Good", NOW],
  ];
  const kept = collectImageBlocks(mixed);
  assert.deepEqual(kept.map((r) => r.url), [
    "https://x.test/good.png",
    "file:///Users/me/local.png",
    "/Users/me/abs.png",
  ]);

  // Part 0I: no alt text and no file name -> page title; "Image" only when page title is empty too.
  const nameless = collectImageBlocks([
    ["n1", "![](https://x.test/)", "Lab Notebook", NOW],
    ["n2", "![](https://x.test/?id=42)", "", NOW - 10],
    ["n3", "![Alt wins](https://x.test/?id=99)", "Lab Notebook", NOW - 20],
    ["n4", "![](https://x.test/.enc)", "Encrypted Page", NOW - 30],
  ]);
  assert.deepEqual(nameless.map((r) => [r.uid, r.name]), [
    ["n1", "Lab Notebook"],
    ["n2", "Image"],
    ["n3", "Alt wins"],
    ["n4", "Encrypted Page"],
  ]);
  assert.equal(libraryCard({ kind: "block", uid: "c1", string: "![](https://x.test/)", pageTitle: "Daily" }).text, "Daily");
  assert.equal(libraryCard({ kind: "block", uid: "c2", string: "![](https://x.test/)", pageTitle: "" }).text, "Image");
});

test("host.corsProxyUrl exposes roamAlphaAPI.constants.corsAnywhereProxyUrl without trailing slash", () => {
  const withProxy = createHost({
    api: { data: {}, constants: { corsAnywhereProxyUrl: "https://cors-anywhere.roamresearch.com/" } },
  });
  assert.equal(withProxy.corsProxyUrl(), "https://cors-anywhere.roamresearch.com");
  const withoutProxy = createHost({ api: { data: {} } });
  assert.equal(withoutProxy.corsProxyUrl(), "");
});

test("WO-9b MF3: parenthesized URLs, bracketed labels, trailing !/:, code spans, PDF and diagram blocks", () => {
  const encParen = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2FScreenshot%20(1).png.enc?alt=media";
  const re = new RegExp(IMAGE_LIST_PATTERN.replace(/^\(\?i\)/, ""), "i");
  assert.ok(!IMAGE_LIST_PATTERN.includes("(?<="), "no look-behind in datalog pattern");
  assert.ok(!IMAGE_LIST_PATTERN.includes("(?<!"), "no negative look-behind in datalog pattern");
  assert.ok(IMAGE_LIST_PATTERN.startsWith("(?i)"), "case-insensitive (?i) flag");

  const positives = [
    [`![](${encParen})`, encParen, "Screenshot (1).png"],
    [`![Shot](${encParen})`, encParen, "Shot"],
    [`[Label](${encParen})`, encParen, "Label"],
    [`See ${encParen}`, encParen, "Screenshot (1).png"],
    [`See (${encParen})`, encParen, "Screenshot (1).png"],
    ["[See [[Lab]]](/Users/me/pic.png)", "/Users/me/pic.png", "See [[Lab]]"],
    ["[See [[Lab]]](/Users/me/Screenshot%20(1).png)", "/Users/me/Screenshot%20(1).png", "See [[Lab]]"],
    ["![See [[Lab]]](https://x.test/no-ext-id)", "https://x.test/no-ext-id", "See [[Lab]]"],
    ["Check https://x.test/a.png!", "https://x.test/a.png", "a.png"],
    ["See https://x.test/a.png:", "https://x.test/a.png", "a.png"],
    ["See https://x.test/Screenshot%20(1).png!", "https://x.test/Screenshot%20(1).png", "Screenshot (1).png"],
    ["Check https://x.test/a.png.enc!", "https://x.test/a.png.enc", "a.png"],
  ];
  for (const [text, expectedUrl, expectedName] of positives) {
    assert.ok(re.test(text), `IMAGE_LIST_PATTERN must match: ${text}`);
    const got = extractBlockImages(text);
    assert.equal(got.length, 1, `extractBlockImages must accept: ${text}`);
    assert.equal(got[0].url, expectedUrl, `url mismatch for: ${text}`);
    assert.equal(got[0].name, expectedName, `name mismatch for: ${text}`);
  }

  // blockDisplay keeps full parenthesized URL too
  const disp = blockDisplay(`![](${encParen})`);
  assert.equal(disp.url, encParen);
  assert.equal(disp.text, "Screenshot (1).png");
  assert.equal(blockKind(`![](${encParen})`), "image");

  // Code blocks, inline code, lone backticks, PDF blocks, and diagram blocks list no picture.
  const negatives = [
    "```md\n![ex](https://x.test/a.png)\n```",
    "```\nhttps://x.test/bare.png\n```",
    "`https://x.test/a.png?v=1`",
    "`![alt](https://x.test/a.png)`",
    "{{[[pdf]]: https://x.test/paper.pdf}} ![](https://x.test/a.png)",
    "{{pdf: https://x.test/paper.pdf}} https://x.test/a.png",
    "{{[[diagram]]}} ![](https://x.test/a.png)",
    "{{[[diagram]]: Board}} https://x.test/a.png",
    "{{diagram}} ![alt](https://x.test/a.png)",
  ];
  for (const text of negatives) {
    assert.deepEqual(extractBlockImages(text), [], `should list no picture: ${text}`);
  }

  // Real picture outside code span still extracts, and a lone backtick never lands inside a URL.
  assert.deepEqual(
    extractBlockImages("`https://x.test/skip.png` and ![real](https://x.test/real.png)"),
    [{ url: "https://x.test/real.png", name: "real" }],
  );
  const loneTick = extractBlockImages("Look https://x.test/a.png` end");
  assert.deepEqual(loneTick, [{ url: "https://x.test/a.png", name: "a.png" }]);
  assert.ok(!loneTick[0].url.includes("`"));
  assert.ok(re.test("Look https://x.test/a.png` end"));
});

test("WO-9b MF6: collectImageBlocks keeps searchText from all blocks and prefers explicit alt/label over fallback regardless of age", () => {
  const url = "https://x.test/fig.png";
  // Older block has explicit alt text and Architecture page; newer block has no alt text (fallback fig.png)
  const rows = [
    ["u1", `![System latency diagram](${url})`, "Architecture", 1000],
    ["u2", `![](${url})`, "December 4th, 2026", 2000],
  ];
  const got = collectImageBlocks(rows);
  assert.equal(got.length, 1);
  assert.equal(got[0].uid, "u2");
  assert.equal(got[0].string, `![](${url})`);
  assert.equal(got[0].pageTitle, "December 4th, 2026");
  assert.equal(got[0].edited, 2000);
  assert.equal(got[0].count, 2);
  assert.equal(got[0].name, "System latency diagram", "explicit alt beats newer fallback");
  assert.ok(got[0].searchText.includes("System latency diagram"), "keeps older alt text");
  assert.ok(got[0].searchText.includes("Architecture"), "keeps older page title");
  assert.ok(got[0].searchText.includes("December 4th, 2026"), "keeps newer page title");
  assert.ok(got[0].searchText.includes("fig.png"), "keeps fallback name too");
  assert.equal(got[0].searchText, got[0].searchText.split("\n").filter((v, i, a) => a.indexOf(v) === i).join("\n"), "distinct values once");
  assert.ok(/[A-Z]/.test(got[0].searchText), "not lower-cased");

  // Order-independent: newer fallback seen first, older explicit link label seen second
  const rev = collectImageBlocks([
    ["u2", `![](${url})`, "December 4th, 2026", 2000],
    ["u1", `[Latency link](${url})`, "Architecture", 1000],
  ]);
  assert.equal(rev[0].uid, "u2");
  assert.equal(rev[0].name, "Latency link");

  // Among explicit names, the newest explicit block wins even if an even newer block has only a fallback name
  const three = collectImageBlocks([
    ["u1", `![Old alt](${url})`, "P1", 1000],
    ["u3", `![](${url})`, "P3", 3000],
    ["u2", `![Mid alt](${url})`, "P2", 2000],
  ]);
  assert.equal(three[0].uid, "u3");
  assert.equal(three[0].name, "Mid alt");

  // Among fallback names only, the newest block wins
  const fallbacks = collectImageBlocks([
    ["f1", "![](https://x.test/)", "OldPage", 1000],
    ["f2", "![](https://x.test/)", "NewPage", 2000],
  ]);
  assert.equal(fallbacks[0].name, "NewPage");
});

test("WO-10b #3: machine-made file names swap to page title while keeping human names, alt/labels, searchText, and no-page fallback", () => {
  const machineNames = [
    "suHeIsby8Q.jpg",
    "Gl8d-A5XQAAL7gS.jpg",
    "b4f09f56c9c6738252d20cfebd21e0d1.png",
    "Fn-n-t6v-0i9PYL4AMrMTIHeLXw1rVW86I_hf0HolfU-cove_FUGbi9k.jpg",
    "LWUdC2NBXV.png",
    "GA62ZVWXoAEYjM_.jpg",
    "tnpPqydOo1.png",
    "image.png",
    "unnamed.jpg",
    "-ZgYb4xdsuPbEiN-0K6o-Image_154.png",
    "DI38ZXT_LV.png",
    "RGD90dEd-d.png",
  ];
  const keptNames = [
    "assisted-plots-html-1.png",
    "David-at-Gath-1.jpg",
    "Screenshot 2026-11-30 at 09.14.02.png",
    "figure-3.png",
    "default-book-icon-8.png",
    "cover.jpeg",
  ];
  for (const name of machineNames) {
    assert.equal(isMachineFileName(name), true, `expected machine-made: ${name}`);
    assert.equal(pictureDisplayName(name, "Slow Productivity"), "Slow Productivity", `swap with page title: ${name}`);
    assert.equal(pictureDisplayName(name, ""), name, `keep file name with no page title: ${name}`);
  }
  for (const name of keptNames) {
    assert.equal(isMachineFileName(name), false, `expected kept: ${name}`);
    assert.equal(pictureDisplayName(name, "Slow Productivity"), name, `keep human file name: ${name}`);
  }

  // collectImageBlocks swaps machine-made names to pageTitle, keeps pageTitle for `in <page>`,
  // keeps searchText containing the original file name, and never replaces explicit alt text or link labels.
  const rows = [
    ["m1", "![](https://firebasestorage.googleapis.com/v0/b/x/o/suHeIsby8Q.jpg?alt=media)", "Validation Notes", 5000],
    ["m2", "![](https://x.test/Fn-n-t6v-0i9PYL4AMrMTIHeLXw1rVW86I_hf0HolfU-cove_FUGbi9k.jpg.enc)", "Slow Productivity", 4000],
    ["m3", "![](https://x.test/image.png)", "", 3500],
    ["k1", "![](https://x.test/assisted-plots-html-1.png)", "R Plots", 3000],
    ["a1", "![suHeIsby8Q.jpg](https://x.test/other.png)", "Explicit Alt Page", 2000],
    ["l1", "[image.png](https://x.test/another.png)", "Explicit Link Page", 1000],
  ];
  const got = collectImageBlocks(rows);
  const byUid = new Map(got.map((r) => [r.uid, r]));

  assert.equal(byUid.get("m1").name, "Validation Notes");
  assert.equal(byUid.get("m1").pageTitle, "Validation Notes");
  assert.ok(byUid.get("m1").searchText.includes("suHeIsby8Q.jpg"), "searchText keeps machine file name");

  assert.equal(byUid.get("m2").name, "Slow Productivity");
  assert.ok(byUid.get("m2").searchText.includes("Fn-n-t6v-0i9PYL4AMrMTIHeLXw1rVW86I_hf0HolfU-cove_FUGbi9k.jpg"));

  assert.equal(byUid.get("m3").name, "image.png", "no page title keeps file name");
  assert.equal(byUid.get("k1").name, "assisted-plots-html-1.png", "human file name stays");
  assert.equal(byUid.get("a1").name, "suHeIsby8Q.jpg", "explicit alt text is never replaced");
  assert.equal(byUid.get("l1").name, "image.png", "explicit link label is never replaced");

  // blockDisplay also uses the shared helper.
  assert.equal(blockDisplay("![](https://x.test/LWUdC2NBXV.png)", "image", { pageTitle: "Lab Results" }).text, "Lab Results");
  assert.equal(blockDisplay("![](https://x.test/cover.jpeg)", "image", { pageTitle: "Lab Results" }).text, "cover.jpeg");
  assert.equal(blockDisplay("![unnamed.jpg](https://x.test/unnamed.jpg)", "image", { pageTitle: "Lab Results" }).text, "unnamed.jpg");
  assert.equal(blockDisplay("![](https://x.test/LWUdC2NBXV.png)", "image", { pageTitle: "" }).text, "LWUdC2NBXV.png");
});

test("WO-10c #2: Roam upload ids and Twitter media ids are recognised by host", () => {
  const fb = (stem, ext = "png") => `https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2F${stem}.${ext}?alt=media`;
  for (const [stem, ext] of [["OH_2lplcZU", "jpg"], ["Dl38ZXT_LV", "png"], ["OH_2lplcZU", "jpg.enc"], ["Dl38ZXT_LV", "png.enc"]]) {
    const url = fb(stem, ext);
    const file = `${stem}.${ext}`;
    assert.equal(isMachineFileName(file, url), true, file);
    assert.equal(pictureDisplayName(file, "Validation Notes", url), "Validation Notes", file);
    assert.equal(pictureDisplayName(file, "", url), file.replace(/\.enc$/, ""), file);
  }
  const tw = "https://pbs.twimg.com/media/GZ_ab-1cDeFgHiJ.jpg";
  assert.equal(pictureDisplayName("GZ_ab-1cDeFgHiJ.jpg", "Validation Notes", tw), "Validation Notes");
  for (const [file, url] of [
    ["Screenshot.png", fb("Screenshot")],
    ["my_picture.png", fb("my_picture")],
    ["Figure_1-2.png", fb("Figure_1-2")],
    ["OH_2lplcZU.jpg", "https://example.com/pics/OH_2lplcZU.jpg"],
  ]) {
    assert.equal(isMachineFileName(file, url), false, file);
    assert.equal(pictureDisplayName(file, "Validation Notes", url), file, file);
  }
  const rows = [
    ["r1", `![](${fb("OH_2lplcZU", "jpg")})`, "Validation Notes", 5000],
    ["r2", `![](${fb("Dl38ZXT_LV", "png.enc")})`, "Validation Notes", 4000],
  ];
  const got = new Map(collectImageBlocks(rows).map((r) => [r.uid, r]));
  assert.equal(got.get("r1").name, "Validation Notes");
  assert.ok(got.get("r1").searchText.includes("OH_2lplcZU.jpg"));
  assert.equal(got.get("r2").name, "Validation Notes");
  assert.equal(blockDisplay(`![](${fb("OH_2lplcZU", "jpg")})`, "image", { pageTitle: "Lab Results" }).text, "Lab Results");
});

test("WO-11: collectImageBlocks keeps all holding blocks newest-first; host.imageBlockDetails reads meta and onBoard without evicting metaCache", () => {
  const url = "https://x.test/multi.png";
  const collected = collectImageBlocks([
    ["b-old", `![old](${url})`, "Lab", 1000],
    ["b-new", `![](${url})`, "Daily", 2000],
    ["b-new", `![twice](${url})`, "Daily", 2000],
  ]);
  assert.equal(collected.length, 1);
  assert.equal(collected[0].count, 2);
  assert.deepEqual(collected[0].blocks.map((b) => [b.uid, b.pageTitle, b.edited]), [
    ["b-new", "Daily", 2000],
    ["b-old", "Lab", 1000],
  ]);

  // host.imageBlockDetails returns meta and onBoard without evicting metaCache entries used by librarySearch sorts.
  const pullCalls = [];
  const qCalls = [];
  const byUid = new Map();
  byUid.set("sort-keep", { ":db/id": 1, ":block/uid": "sort-keep", ":create/time": 500, ":edit/time": 900, ":block/string": "sort target" });
  const picUids = [];
  for (let i = 0; i < 2100; i += 1) {
    const uid = `pic-${i}`;
    picUids.push(uid);
    byUid.set(uid, {
      ":db/id": 100 + i,
      ":block/uid": uid,
      ":create/time": 1000 + i,
      ":edit/time": 2000 + i,
      ":create/user": { ":user/display-name": i % 2 === 0 ? "Ann" : "Bo" },
      ":edit/user": { ":user/display-name": "Ann" },
      ":block/children": i === 0 ? [{ ":db/id": 9999 }] : [],
      ...(i === 0 ? { ":block/_refs": [{ ":db/id": 8888 }], ":block/parents": [{ ":block/string": "{{[[diagram]]}}" }] } : {}),
      ...(i === 1 ? { ":block/_refs": [{ ":block/parents": [{ ":block/string": "{{diagram}}" }] }] } : {}),
    });
  }
  const host = createHost({
    api: {
      data: {
        pull_many(pattern, eids) {
          pullCalls.push(eids.map((e) => e[1]));
          return eids.map(([, u]) => byUid.get(u) || null);
        },
        q(query, ...args) {
          qCalls.push(query);
          if (query.includes("(count ?r)")) return [[100, 3]];
          if (query.includes("[?b :block/parents ?d]")) return [["pic-0"]];
          if (query.includes("[?card :block/refs ?b]")) return [["pic-1"]];
          if (query.includes("[?p :node/title ?t]") && query.includes("[(re-find ?re ?t)]")) return [["Sort Keep", "sort-keep", 900]];
          return [];
        },
      },
    },
  });

  // Warm metaCache with "sort-keep" via librarySearch with a sort.
  host.librarySearch({ text: "sort", types: ["page"] }, 10, { sort: "edited" });
  const pullsBeforeDetails = pullCalls.length;
  assert.equal(pullsBeforeDetails, 1);

  // Read details for 2,100 picture blocks (> META_MAX = 2,000) + onBoard state.
  const details = host.imageBlockDetails(picUids, { meta: true, onBoard: true });
  assert.equal(details.meta.size, 2100);
  assert.equal(details.meta.get("pic-0").createdBy, "Ann");
  assert.equal(details.meta.get("pic-0").refs, 1);
  assert.equal(details.meta.get("pic-0").children, 1);
  assert.equal(details.meta.get("pic-1").createdBy, "Bo");
  assert.equal(details.onBoard.has("pic-0"), true, "direct card under diagram");
  assert.equal(details.onBoard.has("pic-1"), true, "ref card under diagram");
  assert.equal(details.onBoard.has("pic-2"), false);

  // Shared metaCache must NOT have been evicted by the 2,100 picture blocks.
  const pullsAfterDetails = pullCalls.length;
  host.librarySearch({ text: "sort", types: ["page"] }, 10, { sort: "edited" });
  assert.equal(pullCalls.length, pullsAfterDetails, "metaCache entry survived imageBlockDetails over > META_MAX blocks");
});

test("WO-11c: host.imageBlockDetails meta is one pull pattern with no count query", () => {
  const patterns = [];
  const qCalls = [];
  const nodes = {
    a: { ":block/uid": "a", ":create/time": 111, ":create/user": { ":user/display-name": "Ann" }, ":edit/user": { ":user/display-page": { ":node/title": "Bo" } }, ":block/children": [{ ":db/id": 1 }], ":block/_refs": [{ ":db/id": 2 }] },
    b: { ":block/uid": "b", ":create/time": 222 },
  };
  const host = createHost({
    api: {
      data: {
        pull_many(pattern, eids) { patterns.push(pattern); return eids.map(([, u]) => nodes[u] || null); },
        q(query) { qCalls.push(query); return []; },
      },
    },
  });
  const got = host.imageBlockDetails(["a", "b", "gone"], { meta: true });
  assert.equal(qCalls.length, 0, "no count query");
  assert.deepEqual(patterns, [IMAGE_META_PULL]);
  assert.match(IMAGE_META_PULL, /\(limit :block\/_refs 1\)/);
  assert.deepEqual(got.meta.get("a"), { created: 111, createdBy: "Ann", editedBy: "Bo", refs: 1, children: 1 });
  assert.deepEqual(got.meta.get("b"), { created: 222, createdBy: "", editedBy: "", refs: 0, children: 0 });
  assert.equal(got.meta.has("gone"), false);
});

test("WO-11d: host.imageBlockDetails reads on-board state with one pull and no datalog", () => {
  const patterns = [];
  let qCalls = 0;
  const board = [{ ":block/string": "{{[[diagram]]}}" }];
  const nodes = {
    direct: { ":block/uid": "direct", ":block/parents": [{ ":block/string": "page text" }, ...board] },
    plain: { ":block/uid": "plain", ":block/parents": [{ ":block/string": "{{diagram}}" }] },
    viaRef: { ":block/uid": "viaRef", ":block/parents": [{ ":block/string": "text" }], ":block/_refs": [{ ":block/parents": board }] },
    text: { ":block/uid": "text", ":block/parents": [{ ":block/string": "see {{[[diagram]]}} here" }, { ":block/string": "ordinary" }] },
    bare: { ":block/uid": "bare" },
  };
  const host = createHost({
    api: {
      data: {
        pull_many(pattern, eids) { patterns.push(pattern); return eids.map(([, u]) => nodes[u] || null); },
        q() { qCalls += 1; return []; },
      },
    },
  });
  const got = host.imageBlockDetails(["direct", "plain", "viaRef", "text", "bare", "gone"], { meta: false, onBoard: true });
  assert.equal(qCalls, 0);
  assert.deepEqual(patterns, [IMAGE_ONBOARD_PULL]);
  assert.deepEqual([...got.onBoard].sort(), ["direct", "plain", "viaRef"]);
  assert.equal(got.meta.size, 0);
});

test("WO-15 S1: picture regexes avoid ReDoS and prose swallowing, support apostrophes and single brackets, and keep matching existing forms", () => {
  const re = new RegExp(IMAGE_LIST_PATTERN.replace(/^\(\?i\)/, ""), "i");

  // 1. 8,000-character unclosed link must return in under 1 second (no cubic backtracking).
  const unclosed = "![a](https://x.com/a.png" + " ".repeat(3000) + "title".repeat(1000);
  const spent = stopwatch();
  const extractedUnclosed = extractBlockImages(unclosed);
  const kindUnclosed = blockKind(unclosed);
  const dispUnclosed = blockDisplay(unclosed, "image");
  const elapsed = spent();
  assert.ok(elapsed < 1000, `unclosed link took ${elapsed.toFixed(1)} ms`);
  assert.deepEqual(extractedUnclosed, [{ url: "https://x.com/a.png", name: "a.png" }]);
  assert.equal(kindUnclosed, "block");
  assert.equal(dispUnclosed.url, "");

  // 2. Unquoted prose after a non-link paren must not swallow an image inside it.
  assert.deepEqual(
    extractBlockImages("Notes [1](draft: see ![Diagram](https://x.test/d.png) for v2)"),
    [{ url: "https://x.test/d.png", name: "Diagram" }],
  );

  // 3. Apostrophes in Roam .enc and Wikimedia URLs match in IMAGE_LIST_PATTERN and extractBlockImages; trailing quotes strip on bare URLs.
  const apostropheCases = [
    [
      "[Chart](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2FSvy's%20Chart.png.enc?alt=media)",
      "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2FSvy's%20Chart.png.enc?alt=media",
      "Chart",
    ],
    [
      "https://upload.wikimedia.org/wikipedia/commons/Euler's_formula.svg",
      "https://upload.wikimedia.org/wikipedia/commons/Euler's_formula.svg",
      "Euler's_formula.svg",
    ],
    [
      "See 'https://x.test/quoted.png'.",
      "https://x.test/quoted.png",
      "quoted.png",
    ],
  ];
  for (const [text, url, name] of apostropheCases) {
    assert.ok(re.test(text), `IMAGE_LIST_PATTERN should match: ${text}`);
    assert.deepEqual(extractBlockImages(text), [{ url, name }], `extractBlockImages: ${text}`);
  }

  // 4. Single brackets inside alt/label text match in IMAGE_LIST_PATTERN, extractBlockImages, blockKind, and blockDisplay.
  const medium = "![Plot [1]](https://miro.medium.com/v2/resize:fit:1400/0*bnacOUByRU-sWEI2)";
  assert.ok(re.test(medium), "IMAGE_LIST_PATTERN matches single-bracket alt");
  assert.deepEqual(extractBlockImages(medium), [
    { url: "https://miro.medium.com/v2/resize:fit:1400/0*bnacOUByRU-sWEI2", name: "Plot [1]" },
  ]);
  assert.equal(blockKind(medium), "image");
  assert.equal(blockDisplay(medium).text, "Plot [1]");
  assert.equal(blockDisplay(medium).url, "https://miro.medium.com/v2/resize:fit:1400/0*bnacOUByRU-sWEI2");

  const localSingle = "[Plot [1]](/Users/me/plot.png)";
  assert.ok(re.test(localSingle), "IMAGE_LIST_PATTERN matches single-bracket slash-path link");
  assert.deepEqual(extractBlockImages(localSingle), [{ url: "/Users/me/plot.png", name: "Plot [1]" }]);

  // 5. Table of existing strings that must keep matching.
  const keepMatching = [
    ["![alt](https://x.test/pic)", [{ url: "https://x.test/pic", name: "alt" }]],
    ["[label](https://x.test/pic.png)", [{ url: "https://x.test/pic.png", name: "label" }]],
    ["https://x.test/bare.png", [{ url: "https://x.test/bare.png", name: "bare.png" }]],
    [
      "![](https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fscan.png.enc?alt=media&token=abc-123)",
      [{ url: "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fscan.png.enc?alt=media&token=abc-123", name: "scan.png" }],
    ],
    ["![See [[Lab]] notes](https://x.test/lab)", [{ url: "https://x.test/lab", name: "See [[Lab]] notes" }]],
    ["![Caption](https://x.test/a.png \"Figure 1\")", [{ url: "https://x.test/a.png", name: "Caption" }]],
    ["[Label](https://x.test/b.png 'Figure 2')", [{ url: "https://x.test/b.png", name: "Label" }]],
    [
      "![One](https://x.test/1.png) and ![Two](https://x.test/2.png)",
      [{ url: "https://x.test/1.png", name: "One" }, { url: "https://x.test/2.png", name: "Two" }],
    ],
    [
      "Before ![Mid](https://x.test/mid.png) and the sentence goes on after it (with notes).",
      [{ url: "https://x.test/mid.png", name: "Mid" }],
    ],
  ];
  for (const [text, expected] of keepMatching) {
    assert.ok(re.test(text), `IMAGE_LIST_PATTERN must keep matching: ${text}`);
    assert.deepEqual(extractBlockImages(text), expected, `extractBlockImages must keep matching: ${text}`);
  }
});

test("WO-15b: a picture wrapped in a link is found, and plain links are unchanged", () => {
  const badge = "[![Build status](https://x.test/badge.svg)](https://x.test/ci)";
  assert.deepEqual(extractBlockImages(badge), [{ url: "https://x.test/badge.svg", name: "Build status" }]);
  assert.deepEqual(extractBlockImages("[![Cover](https://x.test/a.png)](https://x.test/b.png)"), [
    { url: "https://x.test/a.png", name: "Cover" },
    { url: "https://x.test/b.png", name: "b.png" },
  ]);
  assert.deepEqual(
    extractBlockImages("Top [![One](https://x.test/1.svg)](https://x.test/ci) middle [![Two](https://x.test/2.svg)](https://x.test/ci2) end."),
    [{ url: "https://x.test/1.svg", name: "One" }, { url: "https://x.test/2.svg", name: "Two" }],
  );
  assert.deepEqual(extractBlockImages("[Plot [1]](/Users/me/plot.png)"), [{ url: "/Users/me/plot.png", name: "Plot [1]" }]);
  assert.deepEqual(extractBlockImages("[label](https://x.test/c.png)"), [{ url: "https://x.test/c.png", name: "label" }]);
  const got = collectImageBlocks([["w1", badge, "Page", 1000]]);
  assert.equal(got.length, 1);
  assert.equal(got[0].uid, "w1");
  assert.ok(got[0].searchText.includes("badge.svg"));
});

test("WO-15 S5 (MF 6): collectImageBlocks caps blocks at 100 and searchText at 16384 (named first), and sorts null edited times stably", () => {
  const url = "https://x.test/icon.png";
  const rows = [];
  // Oldest block has an explicit named caption that must survive the 16,384-char cap.
  rows.push(["u-named", `![Architecture overview](${url})`, "OldPage", 1]);
  // Add 5,000 rows sharing the same URL with 300-char strings (newest has edited = 5000).
  for (let i = 2; i <= 5000; i += 1) {
    rows.push([`u-${i}`, `![](${url}) block-${i} ${"x".repeat(280)}`, `Page-${i}`, i]);
  }
  const got = collectImageBlocks(rows);
  assert.equal(got.length, 1);
  assert.equal(got[0].count, 5000, "full count preserved");
  assert.equal(got[0].blocks.length, 100, "blocks capped at 100 newest");
  assert.equal(got[0].blocks[0].uid, "u-5000", "newest block first");
  assert.equal(got[0].blocks[99].uid, "u-4901", "100th newest block last");
  assert.ok(got[0].searchText.length <= 16384, `searchText capped at 16384 (got ${got[0].searchText.length})`);
  assert.ok(got[0].searchText.startsWith("Architecture overview"), "explicit named caption comes first");
  assert.ok(got[0].searchText.includes("block-5000"), "newest block included after named captions");

  // Null edited times must not produce NaN in blocks sort; insertion order is preserved among null ties.
  const nullRows = [
    ["n-1", `![](${url}) first`, "P1", null],
    ["n-2", `![](${url}) second`, "P2", null],
    ["n-3", `![](${url}) dated`, "P3", 100],
    ["n-4", `![](${url}) third`, "P4", null],
  ];
  const nullGot = collectImageBlocks(nullRows);
  assert.deepEqual(nullGot[0].blocks.map((b) => b.uid), ["n-3", "n-1", "n-2", "n-4"]);
});

test("WO-15 S5 (MF 6): IMAGE_ONBOARD_PULL caps _refs at 500, deduplicates ancestor pulls, handles single objects/array-like/own strings, and userName falls back on empty string", () => {
  // 1. Pattern checks: bounded _refs (500), ancestors pulled by :db/id only, own :block/string included.
  assert.match(IMAGE_ONBOARD_PULL, /\(limit :block\/_refs 500\)/);
  assert.ok(!IMAGE_ONBOARD_PULL.includes(":block/parents [:block/string]"), "ancestors pulled as ids, not strings");
  assert.equal(IMAGE_ONBOARD_PARENTS_PULL, "[:db/id :block/string]");

  // 2. Two-step deduplicated ancestor pull + single-object pull shapes + array-like pull_many + own-string board + null entry + empty display-name.
  const calls = [];
  let qCalls = 0;
  const toArrayLike = (arr) => {
    const obj = { length: arr.length };
    arr.forEach((v, i) => { obj[i] = v; });
    return obj;
  };
  const metaNodes = {
    u1: {
      ":block/uid": "u1",
      ":create/time": 500,
      ":create/user": { ":user/display-name": "", ":user/display-page": { ":node/title": "Ann" } },
      ":edit/user": { ":user/display-name": "", ":user/display-page": { ":node/title": "Bo" } },
      ":block/children": { ":db/id": 1 },
      ":block/_refs": { ":db/id": 2 },
    },
  };
  const onboardNodes = {
    u1: {
      ":block/uid": "u1",
      ":block/string": "![](https://x.test/a.png)",
      ":block/parents": { ":db/id": 10 },
      ":block/_refs": { ":db/id": 2, ":block/string": "((u1))", ":block/parents": { ":db/id": 99 } },
    },
    u2: {
      ":block/uid": "u2",
      ":block/string": "![](https://x.test/b.png)",
      ":block/parents": [{ ":db/id": 10 }, { ":db/id": 20 }],
      ":block/_refs": [
        { ":block/string": "ref 1", ":block/parents": [{ ":db/id": 10 }, { ":db/id": 20 }] },
        { ":block/string": "ref 2", ":block/parents": [{ ":db/id": 10 }] },
      ],
    },
    "u-self": {
      ":block/uid": "u-self",
      ":block/string": "{{[[diagram]]}} ![](https://x.test/c.png)",
    },
    "u-ref-self": {
      ":block/uid": "u-ref-self",
      ":block/string": "![](https://x.test/d.png)",
      ":block/_refs": { ":block/string": "{{diagram}} ((u-ref-self))" },
    },
  };
  const parentStrings = {
    10: { ":db/id": 10, ":block/string": "plain page" },
    20: { ":db/id": 20, ":block/string": "ordinary parent" },
    99: { ":db/id": 99, ":block/string": "{{diagram}}" },
  };
  const host = createHost({
    api: {
      data: {
        pull_many(pattern, eids) {
          calls.push({ pattern, eids });
          if (pattern === IMAGE_META_PULL) return toArrayLike(eids.map(([, u]) => metaNodes[u] || null));
          if (pattern === IMAGE_ONBOARD_PULL) return toArrayLike(eids.map(([, u]) => onboardNodes[u] || null));
          if (pattern === IMAGE_ONBOARD_PARENTS_PULL) return toArrayLike(eids.map((id) => parentStrings[id] || null));
          return [];
        },
        q() { qCalls += 1; return []; },
      },
    },
  });

  const got = host.imageBlockDetails(["u1", "u2", "u-self", "u-ref-self", "gone"], { meta: true, onBoard: true });
  assert.equal(qCalls, 0, "no datalog queries");
  assert.deepEqual(got.meta.get("u1"), { created: 500, createdBy: "Ann", editedBy: "Bo", refs: 1, children: 1 });
  assert.equal(got.meta.has("gone"), false);
  assert.deepEqual([...got.onBoard].sort(), ["u-ref-self", "u-self", "u1"]);

  // Second on-board pull_many receives deduplicated ancestor ids [10, 99, 20] once.
  const parentPulls = calls.filter((c) => c.pattern === IMAGE_ONBOARD_PARENTS_PULL);
  assert.equal(parentPulls.length, 1);
  assert.deepEqual([...parentPulls[0].eids].sort((a, b) => a - b), [10, 20, 99]);

  // Direct userName check on empty display-name.
  assert.equal(userName({ ":user/display-name": "", ":user/display-page": { ":node/title": "Ann" } }), "Ann");
  assert.equal(userName({ ":user/display-name": "Svy", ":user/display-page": { ":node/title": "Ann" } }), "Svy");
});
