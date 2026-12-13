// WS9 (wave 3): comment threads and derived-link pairs from reverse-ref pulls, a background-only theme sample with
// one style read per element, Plexus-class-blind theme observer, and table thumbnails one per background step.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { installCommentHost, THREAD_PULL, threadRowsByPull } from "../src/host/comments.js";
import { createHost } from "../src/host/roam.js";
import { sampleRoam } from "../src/view/theme-follow.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const LINK_REFS_PULL = "[:db/id {(limit :block/_refs nil) [:db/id :edit/time]}]";

// ---------------------------------------------------------------- 1. comment threads
const anchor = (uid, refs, kids) => ({
  ":block/uid": uid,
  ":block/refs": refs.map((r) => ({ ":block/uid": r })),
  ...(kids ? { ":block/children": kids.map((id) => ({ ":db/id": id })) } : {}),
});
const container = (...anchors) => ({ ":block/children": [{ ":block/children": [{ ":block/children": anchors }] }] });
const sortRows = (rows) => rows.map((r) => r.join("|")).sort();

test("THREAD_PULL walks reverse refs with the limit form at every level", () => {
  assert.match(THREAD_PULL, /^\[:db\/id \{\(limit :block\/_refs nil\)/);
  assert.doesNotMatch(THREAD_PULL, /\{:block\/(children|_refs)\b/);
});

test("threadRowsByPull gives THREAD_QUERY's [cell, anchor, count] rows", () => {
  const p = {
    ":db/id": 7,
    ":block/_refs": [
      container(anchor("a1", ["cellA"], [1, 2]), anchor("a2", ["cellB", "cellB"], [3]), anchor("empty", ["cellC"], null)),
      container(anchor("a3", ["cellA", "cellD"], [4, 5, 6])),
      // The same anchor reached twice (two containers): each comment counts once.
      container(anchor("a1", ["cellA"], [1, 2])),
    ],
  };
  const rows = threadRowsByPull({ pull: () => p }, 7);
  assert.deepEqual(sortRows(rows), sortRows([
    ["cellA", "a1", 2],
    ["cellB", "a2", 1],
    ["cellA", "a3", 3],
    ["cellD", "a3", 3],
  ]));
});

test("threadRowsByPull: no reverse refs is an empty answer; a non-Roam shape is null", () => {
  assert.deepEqual(threadRowsByPull({ pull: () => ({ ":db/id": 7 }) }, 7), []);
  assert.equal(threadRowsByPull({ pull: () => null }, 7), null);
  assert.equal(threadRowsByPull({ pull: () => ({ ":block/uid": "x", ":block/string": "tree" }) }, 7), null);
  assert.equal(threadRowsByPull({ pull: () => { throw new Error("no"); } }, 7), null);
  assert.equal(threadRowsByPull({}, 7), null);
});

function commentHost(pull) {
  let queries = 0;
  const host = {
    resolveEid: (ref) => (ref.title === "roam/comments" ? 7 : 1),
    q: (query) => { if (String(query).includes("(count ?comment)")) { queries += 1; return [["cardA", "qa", 9]]; } return []; },
    cardStats: (targets) => new Map(targets.map((t) => [`uid:${t.uid}`, { refs: 0 }])),
  };
  const pulls = [];
  installCommentHost(host, { api: { user: { uid: () => "me" } }, data: { pull: (pattern, e) => { pulls.push([pattern, e]); return pull(pattern, e); } } });
  return { host, pulls, queries: () => queries };
}

test("commentThreads reads the reverse-ref pull and no datalog when the pull answers in Roam's shape", () => {
  const { host, pulls, queries } = commentHost(() => ({ ":db/id": 7, ":block/_refs": [container(anchor("thr", ["cardA"], [1, 2]))] }));
  const res = host.commentThreads(["cardA", "cardB"]);
  assert.equal(res.get("cardA")?.count, 2);
  assert.equal(res.get("cardA")?.threadUid, "thr");
  assert.equal(res.has("cardB"), false);
  assert.equal(queries(), 0);
  assert.deepEqual(pulls, [[THREAD_PULL, 7]]);
  // Kept for THREAD_TTL_MS like the query rows.
  host.commentThreads(["cardA"]);
  assert.equal(pulls.length, 1);
});

test("commentThreads falls back to THREAD_QUERY when the pull is not Roam-shaped", () => {
  const { host, queries } = commentHost(() => ({ ":block/uid": "tree", ":block/string": "x" }));
  assert.equal(host.commentThreads(["cardA"]).get("cardA")?.count, 9);
  assert.equal(queries(), 1);
});

// ---------------------------------------------------------------- 2. linkRows
function seed(fake) {
  fake.seedPage({ title: "A", uid: "pageA", children: [
    { uid: "sA1", string: "Causes:: [[B]]" },
    { uid: "sA2", string: "outer", children: [{ uid: "sA3", string: "see [[C]] and [[B]]" }] },
    { uid: "attrA", string: "Owner::", children: [{ uid: "sA5", string: "[[C]]" }] },
  ] });
  fake.seedPage({ title: "B", uid: "pageB" });
  fake.seedPage({ title: "C", uid: "pageC" });
  fake.seedPage({ title: "Z", uid: "pageZ", children: [{ uid: "blkX", string: "a block card", children: [{ uid: "sX1", string: "[[C]]" }] }] });
  fake.seedBoard({
    uid: "brd1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
      { uid: "c2", string: "[[B]]", props: { plexus: { x: 300, y: 0, w: 200, h: 100 } } },
      { uid: "c3", string: "[[C]]", props: { plexus: { x: 600, y: 0, w: 200, h: 100 } } },
      { uid: "c4", string: "((blkX))", props: { plexus: { x: 900, y: 0, w: 200, h: 100 } } },
    ],
  });
  return ["sA1", "sA3", "sA5", "sX1", "c1", "c2", "c3"];
}

// Roam's refs index from the seeded strings: target eid -> [src eid].
function refsIndex(fake, host, sources) {
  const index = new Map();
  for (const u of sources) {
    const src = host.resolveEid({ uid: u });
    for (const m of String(fake.pull(u)?.[":block/string"] ?? "").matchAll(/\[\[([^\]]+)\]\]/g)) {
      const b = host.resolveEid({ title: m[1] });
      if (!index.has(b)) index.set(b, []);
      index.get(b).push(src);
    }
  }
  return index;
}

function linkFixture({ roamShaped = true, dupes = false } = {}) {
  const fake = createFakeRoam({ pullMany: true });
  const sources = seed(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const index = refsIndex(fake, host, sources);
  const route = fake.onQuery(/:find \?b \?src :in \$ \[\?b \.\.\.\] :where \[\?src :block\/refs \?b\]/, (_q, targets) => {
    const out = [];
    for (const b of targets) for (const src of index.get(b) || []) out.push([b, src]);
    return out;
  });
  const shaped = (eid) => {
    const srcs = index.get(eid) || [];
    if (!srcs.length) return { ":db/id": eid };
    const refs = srcs.map((s) => ({ ":db/id": s }));
    return { ":db/id": eid, ":block/_refs": dupes ? [...refs, ...refs] : refs };
  };
  const data = fake.api.data;
  const pull = data.pull.bind(data);
  const many = data.pull_many.bind(data);
  const refPulls = { one: 0, many: 0 };
  if (roamShaped) {
    data.pull = (pattern, entity) => {
      if (pattern === LINK_REFS_PULL) { refPulls.one += 1; return shaped(entity); }
      return pull(pattern, entity);
    };
    data.pull_many = (pattern, entities) => {
      if (pattern === LINK_REFS_PULL) { refPulls.many += 1; return entities.map(shaped); }
      return many(pattern, entities);
    };
  }
  const e = (ref) => host.resolveEid(ref);
  const ids = { A: e({ title: "A" }), B: e({ title: "B" }), C: e({ title: "C" }), X: e({ uid: "blkX" }), board: e({ uid: "brd1" }) };
  return { fake, host, route, refPulls, ids };
}

const linkKey = (rows) => rows.map((r) => r.slice(0, 5).join("|")).sort();

test("linkRows reads the target pairs by one reverse-ref pull_many: same rows as the refs query, no query", () => {
  const want = (() => {
    const { host, ids } = linkFixture({ roamShaped: false });
    const { A, B, C, X, board } = ids;
    return linkKey(host.linkRows(board, new Set([A, B, C, X]), [A, B, C, X]));
  })();
  assert.ok(want.length >= 4);
  const { host, route, refPulls, ids } = linkFixture({ roamShaped: true });
  const { A, B, C, X, board } = ids;
  assert.deepEqual(linkKey(host.linkRows(board, new Set([A, B, C, X]), [A, B, C, X])), want);
  assert.equal(route.calls.length, 0, "no refs query");
  assert.equal(refPulls.one, 1, "one probe pull decides the path");
  assert.equal(refPulls.many, 1);
  // The probe is not repeated.
  host.linkRows(board, new Set([A, B, C, X]), [A, B]);
  assert.equal(refPulls.one, 1);
  assert.equal(refPulls.many, 2);
});

test("linkRows dedupes a pair the reverse refs list twice, like the datalog set", () => {
  const plain = linkFixture({ roamShaped: true });
  const twice = linkFixture({ roamShaped: true, dupes: true });
  const run = ({ host, ids: { A, B, C, X, board } }) => host.linkRows(board, new Set([A, B, C, X]), [A, B, C, X]);
  const a = run(plain);
  const b = run(twice);
  assert.equal(b.length, a.length);
  assert.deepEqual(linkKey(b), linkKey(a));
});

test("linkRows falls back to the refs query when this host's pull ignores :block/_refs", () => {
  const { host, route, ids: { A, B, C, X, board } } = linkFixture({ roamShaped: false });
  const rows = host.linkRows(board, new Set([A, B, C, X]), [A, B, C, X]);
  assert.ok(rows.length >= 4);
  assert.equal(route.calls.length, 1);
});

test("the primed props read-ahead lasts a cold reload and a write clears it", () => {
  const src = readFileSync(new URL("../src/host/roam.js", import.meta.url), "utf8");
  assert.match(src, /const PRIMED_PROPS_MS = 10000;/);
  assert.match(src, /dropBurst = \(\) => \{[^}]*primedProps\.clear\(\);/);
});

// ---------------------------------------------------------------- 3. theme sample
function fakeDoc({ refs = 0, dark = false } = {}) {
  const counts = { styles: [], qsa: 0, closest: 0 };
  const el = (name, style) => ({ name, style, closest: () => { counts.closest += 1; return null; } });
  const body = el("body", { "background-color": dark ? "rgb(20, 20, 20)" : "rgb(255, 255, 255)", color: "rgb(30, 30, 30)" });
  body.className = dark ? "bp3-dark" : "";
  const main = el("main", { "background-color": "rgba(0, 0, 0, 0)" });
  const article = el("article", { color: "rgb(10, 10, 10)", "background-color": "rgba(0, 0, 0, 0)" });
  const block = el("block", { "border-top-width": "1px", "border-top-color": "rgb(200, 200, 200)" });
  const links = Array.from({ length: refs }, (_, i) => el(`link${i}`, { color: "rgb(0, 0, 255)" }));
  const doc = {
    body,
    documentElement: { className: "" },
    querySelector: (sel) => ({ ".roam-body-main": main, ".roam-article": article, ".roam-block-container": block })[sel] || null,
    querySelectorAll: () => { counts.qsa += 1; return links; },
    defaultView: {
      getComputedStyle: (node) => {
        counts.styles.push(node.name);
        return { getPropertyValue: (name) => node.style[name] || "" };
      },
    },
  };
  return { doc, counts };
}

test("sampleRoam backgroundOnly: main and body styles only, no link or border probes", () => {
  const { doc, counts } = fakeDoc({ refs: 5000 });
  const res = sampleRoam(doc, { backgroundOnly: true });
  assert.equal(res.background, "rgb(255, 255, 255)");
  assert.equal(res.dark, false);
  assert.equal(res.link, "");
  assert.equal(res.border, "");
  assert.equal(res.text, "");
  assert.deepEqual(counts.styles, ["main", "body"]);
  assert.equal(counts.qsa, 0);
  const dark = fakeDoc({ dark: true });
  assert.equal(sampleRoam(dark.doc, { backgroundOnly: true }).dark, true);
});

test("sampleRoam (full): one getComputedStyle per element, the first link outside a board, no array copy", () => {
  const { doc, counts } = fakeDoc({ refs: 5000 });
  const res = sampleRoam(doc);
  assert.equal(res.background, "rgb(255, 255, 255)");
  assert.equal(res.text, "rgb(10, 10, 10)");
  assert.equal(res.border, "rgb(200, 200, 200)");
  assert.equal(res.link, "rgb(0, 0, 255)");
  assert.deepEqual([...counts.styles].sort(), ["article", "block", "body", "link0", "main"]);
  assert.equal(counts.closest, 1, "stops at the first link");
  const src = readFileSync(new URL("../src/view/theme-follow.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\[\.\.\.d\.querySelectorAll/);
});

// ---------------------------------------------------------------- 4. feature wiring
const feature = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");

test("the PDF reader dark sync samples the background only", () => {
  assert.match(feature, /sampleRoam\(doc, \{ backgroundOnly: true \}\)\.background/);
});

test("the theme class observer ignores Plexus's own pxd-* classes and syncs once per frame", () => {
  const at = feature.indexOf("const onThemeClass");
  assert.ok(at > 0);
  const body = feature.slice(feature.indexOf("const themeClassSig"), at + 600);
  assert.match(body, /replace\(\/\\bpxd-\[\^\\s\]\+\/g/);
  assert.match(body, /if \(sig === lastThemeSig\) return;/);
  assert.match(body, /requestAnimationFrame/);
  assert.match(body, /if \(typeof raf !== "function"\) \{ syncPdfReaderDark\(\); return; \}/);
});

test("table thumbnails render from one queue, one per background step", () => {
  assert.match(feature, /const tableThumbQueue = new Map\(\);/);
  assert.match(feature, /label: "table-thumbs"/);
  assert.match(feature, /partMs: \(\) => \(rendered \? Infinity : 4\)/);
  assert.match(feature, /lifecycle\.add\(stopTableThumbs\)/);
  assert.doesNotMatch(feature, /thumbAsked/);
});
