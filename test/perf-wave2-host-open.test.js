// WS5 (wave 2): host reads on the 1,570-item stress board's open and gestures. pull_many / reverse pulls in place of
// datalog scans, read-aheads for the build, the cover index warmed in parts, and the detect pass without one long task.
import assert from "node:assert/strict";
import test from "node:test";
import { COVER_INDEX_TTL_MS, COVER_WARM_PAGES, createHost } from "../src/host/roam.js";
import { highlighter, highlighterJob, integrations } from "../src/model/detect.js";
import { createConnectionCache } from "../src/relchips.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

// A data API whose every call is logged; each method is replaceable per test.
function mockHost(over = {}) {
  const calls = [];
  const data = {
    pull(pattern, entity) { calls.push({ name: "pull", pattern: String(pattern), entity }); return over.pull ? over.pull(pattern, entity) : null; },
    q(query, ...inputs) { calls.push({ name: "q", query: String(query), inputs }); return over.q ? over.q(query, ...inputs) : []; },
    addPullWatch() {},
    removePullWatch() {},
    block: { create: async () => {}, update: async () => {}, move: async () => {}, delete: async () => {} },
  };
  data.fast = { q: (...args) => data.q(...args) };
  if (over.pull_many !== null) {
    data.pull_many = (pattern, entities) => {
      calls.push({ name: "pull_many", pattern: String(pattern), entities });
      return over.pull_many ? over.pull_many(pattern, entities) : entities.map(() => null);
    };
  }
  const host = createHost({ api: { data, util: { generateUID: () => "newuid001" } }, storage: new Map(), graph: "g" });
  return { host, calls, data };
}

const named = (calls, name) => calls.filter((c) => c.name === name);

// ---- 1. blockStrings

test("WS5 blockStrings reads by pull_many, not the datalog query", () => {
  const strings = { aaaaaaaa1: "one", aaaaaaaa2: "two" };
  const { host, calls } = mockHost({
    pull_many: (pattern, entities) => {
      assert.equal(pattern, "[:block/uid :block/string]");
      return entities.map(([, u]) => (u in strings ? { ":block/uid": u, ":block/string": strings[u] } : null));
    },
    q: () => { throw new Error("no datalog when pull_many answers"); },
  });
  const out = host.blockStrings(["aaaaaaaa1", "aaaaaaaa2", "missing01", "aaaaaaaa1"]);
  assert.deepEqual([...out], [["aaaaaaaa1", "one"], ["aaaaaaaa2", "two"], ["missing01", null]]);
  assert.equal(named(calls, "pull_many").length, 1);
  assert.equal(named(calls, "q").length, 0);
  // The burst memo answers the same uids again with no read.
  const n = calls.length;
  assert.equal(host.blockStrings(["aaaaaaaa1"]).get("aaaaaaaa1"), "one");
  assert.equal(calls.length, n);
  // fresh reads Roam again.
  strings.aaaaaaaa1 = "one, edited";
  assert.equal(host.blockStrings(["aaaaaaaa1"], { fresh: true }).get("aaaaaaaa1"), "one, edited");
  assert.equal(named(calls, "pull_many").length, 2);
});

test("WS5 blockStrings falls back to the query without pull_many, when it throws, or when it is not an array", () => {
  const rows = [["bbbbbbbb1", "from q"]];
  for (const pullMany of [null, () => { throw new Error("down"); }, () => "nope"]) {
    const { host, calls } = mockHost({ pull_many: pullMany, q: () => rows });
    const out = host.blockStrings(["bbbbbbbb1", "bbbbbbbb2"]);
    assert.equal(out.get("bbbbbbbb1"), "from q");
    assert.equal(out.get("bbbbbbbb2"), null);
    assert.equal(named(calls, "q").length, 1);
  }
});

// ---- 2. read-aheads for the build

// 48 more ((ref)) cards: the read-ahead runs for a big board or one with PRIME_BUILD_MIN (48) targets.
function fillerCards(fake, n = 48) {
  const notes = Array.from({ length: n }, (_, i) => ({ uid: `fill${String(i).padStart(5, "0")}`, string: `filler ${i}` }));
  fake.seedPage({ title: "Fillers", uid: "fillpg001", children: notes });
  return notes.map((note, i) => ({ uid: `fcard${String(i).padStart(4, "0")}`, string: `((${note.uid}))` }));
}

function pdfFake({ fillers = 48 } = {}) {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "Paper", uid: "paperpg01", children: [
    { uid: "pdfblk001", string: "{{[[pdf]]: https://files.test/paper.pdf}}", children: [
      { uid: "pins00002", string: "pin b", children: [] },
    ] },
  ] });
  fake.seedPage({ title: "Plain", uid: "plainpg01", children: [{ uid: "plainkid1", string: "just text" }] });
  fake.seedPage({ title: "Notes", uid: "notespg01", children: [
    { uid: "noteAAAA1", string: "note one" },
    { uid: "noteAAAA2", string: "note two" },
  ] });
  fake.seedPage({ title: "Board page", uid: "bpage0001", children: [] });
  fake.seedBoard({ uid: "board0001", parent: "bpage0001", props: { plexus: { v: 2 } }, children: [
    { uid: "card00001", string: "((noteAAAA1))" },
    { uid: "card00002", string: "((noteAAAA2))" },
    { uid: "card00003", string: "[[Paper]]" },
    { uid: "card00004", string: "[[Plain]]" },
    ...(fillers ? fillerCards(fake, fillers) : []),
  ] });
  return fake;
}

test("WS5 pullBoard with deferred refs primes ((ref)) strings and props and [[page]] PDF checks in pull_many calls", () => {
  const fake = pdfFake();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.pullLog = [];
  const node = host.pullBoard("board0001", { light: true, deferRefs: true, prime: false });
  assert.equal(node[":block/uid"], "board0001");
  const many = fake.pullLog.filter((p) => p.many != null);
  assert.ok(many.length >= 2 && many.length <= 4, `read-ahead pull_many calls: ${many.length}`);
  // What the build asks next reads no single pull.
  fake.pullLog = [];
  assert.equal(host.blockString("noteAAAA1"), "note one");
  assert.equal(host.blockString("noteAAAA2"), "note two");
  // blockString leaves the read-ahead for blockProps.
  const before = host.stats.primedProps || 0;
  assert.equal(host.blockProps("noteAAAA1").string, "note one");
  assert.equal((host.stats.primedProps || 0) - before, 1);
  const paper = host.pdfOfPage("Paper");
  assert.equal(paper.pdfUid, "pdfblk001");
  assert.equal(paper.title, "Paper");
  assert.deepEqual(paper.children.map((k) => k[":block/uid"]), ["pins00002"]);
  assert.equal(host.pdfOfPage("Plain"), null);
  assert.deepEqual(fake.pullLog, [], "no single pulls after the read-ahead");
  assert.ok(host.stats.primedStrings >= 2);
  assert.ok(host.stats.primedPdfPages >= 2);
  host.dispose();
});

test("WS5 a small board's deferred-refs pull reads nothing inline (no read-ahead below 48 targets)", () => {
  const fake = pdfFake({ fillers: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.pullLog = [];
  host.pullBoard("board0001", { light: true, deferRefs: true, prime: false });
  assert.equal(fake.pullLog.filter((p) => p.many != null).length, 0);
  assert.equal(host.stats.primedBuild || 0, 0);
  host.dispose();
});

test("WS5 pdfOfPage reads Roam once the read-ahead is stale, and a Plexus write drops it", async () => {
  const fake = pdfFake();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.pullBoard("board0001", { light: true, deferRefs: true, prime: false });
  const realNow = Date.now;
  try {
    const t = realNow();
    Date.now = () => t + 5000;
    fake.pullLog = [];
    assert.equal(host.pdfOfPage("Paper").pdfUid, "pdfblk001");
    assert.ok(fake.pullLog.length >= 2, "page and kids read again");
  } finally {
    Date.now = realNow;
  }
  host.pullBoard("board0001", { light: true, deferRefs: true, prime: false });
  await host.updateString("card00001", "((noteAAAA2))");
  fake.pullLog = [];
  assert.equal(host.pdfOfPage("Paper").pdfUid, "pdfblk001");
  assert.ok(fake.pullLog.length >= 1, "a write dropped the read-ahead");
  host.dispose();
});

test("WS5 the nested-macro repair still runs when the PDF check comes from the read-ahead", async () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "Old", uid: "oldpage01", children: [{ uid: "oldpdf001", string: "{{[[pdf]]: {{[[pdf]]: https://files.test/old.pdf}}}}" }] });
  fake.seedBoard({ uid: "board0002", props: { plexus: { v: 2 } }, children: [{ uid: "card00009", string: "[[Old]]" }, ...fillerCards(fake)] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.pullBoard("board0002", { light: true, deferRefs: true, prime: false });
  const value = host.pdfOfPage("Old");
  assert.equal(value.string, "{{[[pdf]]: https://files.test/old.pdf}}");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fake.pull("oldpdf001")[":block/string"], "{{[[pdf]]: https://files.test/old.pdf}}");
  host.dispose();
});

// ---- 3. linkedRefs

const REF_ROWS = [
  { ":block/uid": "cardP0001", ":block/string": "[[Alpha]]", ":block/page": { ":node/title": "Lab" } },
  { ":block/uid": "mention01", ":block/string": "first", ":block/page": { ":node/title": "Notes" } },
  { ":block/uid": "mention02", ":block/string": "second", ":block/page": [{ ":node/title": "Daily" }] },
  { ":block/uid": "mention03", ":block/string": "third", ":block/page": { ":node/title": "Notes" } },
];

test("WS5 linkedRefs reads one reverse-ref pull, drops the card, caps, and memoises", () => {
  const { host, calls } = mockHost({
    pull: (pattern, entity) => {
      if (!String(pattern).includes(":block/_refs")) return null;
      assert.deepEqual(entity, [":node/title", "Alpha"]);
      return { ":db/id": 7, ":block/_refs": REF_ROWS };
    },
    q: () => { throw new Error("no datalog when the pull answers"); },
  });
  const item = { uid: "cardP0001", type: "card", kind: "page", title: "Alpha", target: { kind: "page", title: "Alpha" } };
  const refs = host.linkedRefs(item);
  assert.deepEqual(refs, [
    { uid: "mention01", string: "first", pageTitle: "Notes" },
    { uid: "mention02", string: "second", pageTitle: "Daily" },
    { uid: "mention03", string: "third", pageTitle: "Notes" },
  ]);
  assert.match(named(calls, "pull")[0].pattern, /\(limit :block\/_refs \d+\)/);
  // Memo: the same ask reads nothing; a caller mutating its copy does not change the memo.
  refs[0].string = "changed";
  const n = calls.length;
  assert.equal(host.linkedRefs(item)[0].string, "first");
  assert.equal(calls.length, n);
  // Another cap is another key; limit + 2 rows are asked so the card can be dropped.
  const capped = host.linkedRefs(item, { limit: 1 });
  assert.deepEqual(capped, [{ uid: "mention01", string: "first", pageTitle: "Notes" }]);
  assert.match(calls[calls.length - 1].pattern, /\(limit :block\/_refs 3\)/);
  assert.deepEqual(host.linkedRefs(item, { limit: 0 }), []);
  assert.equal(named(calls, "q").length, 0);
});

test("WS5 linkedRefs: a bare {:db/id} is no refs; a pull that did not answer the pattern falls back to the query", () => {
  const block = { uid: "refcard01", type: "card", kind: "block", target: { kind: "block", uid: "noteZZZZ1" } };
  const empty = mockHost({ pull: () => ({ ":db/id": 9 }), q: () => { throw new Error("no query"); } });
  assert.deepEqual(empty.host.linkedRefs(block), []);
  // A whole node (a mock that ignores the pattern), null, or a throw: the query, as before.
  for (const pull of [() => ({ ":db/id": 9, ":block/uid": "noteZZZZ1", ":block/string": "x" }), () => null, () => { throw new Error("x"); }]) {
    const { host, calls } = mockHost({ pull, q: () => [["noteZZZZ1", "self", "Lab"], ["back00001", "points here", "Notes"]] });
    assert.deepEqual(host.linkedRefs(block), [{ uid: "back00001", string: "points here", pageTitle: "Notes" }]);
    assert.equal(named(calls, "q").length, 1);
  }
});

test("WS5 a write clears the linkedRefs memo", async () => {
  let rows = REF_ROWS.slice(0, 2);
  const { host } = mockHost({ pull: (p) => (String(p).includes(":block/_refs") ? { ":db/id": 7, ":block/_refs": rows } : null) });
  const item = { uid: "cardP0001", type: "card", kind: "page", title: "Alpha", target: { kind: "page", title: "Alpha" } };
  assert.equal(host.linkedRefs(item).length, 1);
  rows = REF_ROWS;
  assert.equal(host.linkedRefs(item).length, 1, "memo");
  await host.updateString("cardP0001", "[[Alpha]] edited");
  assert.equal(host.linkedRefs(item).length, 3);
});

// ---- 4. cover index

function coverMock({ pullMany = true } = {}) {
  const pages = [["https://f.test/a.pdf", "pdfpgA001", "A"], ["https://f.test/b.pdf", "pdfpgB001", "B"],
    ["https://f.test/c.pdf", "pdfpgC001", "C"], ["https://f.test/d.pdf", "pdfpgD001", "D"]];
  const blocks = {
    pdfpgA001: [{ ":block/props": { ":pdf-highlight": {} } }, { ":block/props": { ":pdf-highlight": {} } }, { ":block/props": { plexus: {} } }],
    pdfpgB001: [],
    pdfpgC001: [{ ":block/props": { "pdf-highlight": {} } }],
    pdfpgD001: [{ ":block/props": { ":pdf-highlight": {} } }],
  };
  return mockHost({
    pull_many: pullMany ? (pattern, entities) => {
      assert.equal(pattern, "[:block/uid {:block/_page [:block/props]}]");
      assert.equal(String(pattern).includes("limit"), false);
      return entities.map(([, u]) => ({ ":block/uid": u, ":block/_page": blocks[u] }));
    } : null,
    q: (query) => {
      if (String(query).includes("count-distinct")) return [["pdfpgA001", 2], ["pdfpgC001", 1], ["pdfpgD001", 1]];
      if (String(query).includes(":pdf/url ?url")) return pages;
      return [];
    },
  });
}

test("WS5 warmCoverIndexJob: pages in one step, highlight counts in small pull_many slices, then the index answers covers", () => {
  const { host, calls } = coverMock();
  assert.equal(host.coverIndexReady(), false);
  const job = host.warmCoverIndexJob();
  let steps = 0;
  while (!job.step()) steps += 1;
  assert.equal(steps, 1 + Math.ceil(4 / COVER_WARM_PAGES) - 1);
  for (const c of named(calls, "pull_many")) assert.ok(c.entities.length <= COVER_WARM_PAGES);
  assert.equal(calls.filter((c) => c.name === "q" && c.query.includes("count-distinct")).length, 0, "no counts query");
  assert.equal(host.coverIndexReady(), true);
  const index = job.result();
  assert.deepEqual([...index.counts].sort(), [["pdfpgA001", 2], ["pdfpgC001", 1], ["pdfpgD001", 1]]);
  assert.ok(index.ttl >= COVER_INDEX_TTL_MS);
  // A second job is done at once while the index is fresh.
  assert.equal(host.warmCoverIndexJob().step(), true);
});

test("WS5 warmCoverIndexJob without pull_many reads the counts query", () => {
  const { host, calls } = coverMock({ pullMany: false });
  const job = host.warmCoverIndexJob();
  while (!job.step()) { /* finish */ }
  assert.equal(calls.filter((c) => c.name === "q" && c.query.includes("count-distinct")).length, 1);
  assert.equal(job.result().counts.get("pdfpgA001"), 2);
});

test("WS5 the cover index lives COVER_INDEX_TTL_MS, and a highlight write drops it", async () => {
  const { host, calls } = coverMock();
  const realNow = Date.now;
  try {
    const t = realNow();
    Date.now = () => t;
    const job = host.warmCoverIndexJob();
    while (!job.step()) { /* finish */ }
    Date.now = () => t + 30000;
    assert.equal(host.coverIndexReady(), true, "not stale after 30 s (it was ~6 s)");
    Date.now = () => t + COVER_INDEX_TTL_MS + 1;
    assert.equal(host.coverIndexReady(), false);
  } finally {
    Date.now = realNow;
  }
  const job = host.warmCoverIndexJob();
  while (!job.step()) { /* finish */ }
  await host.updateString("plain0001", "plain text");
  assert.equal(host.coverIndexReady(), true, "a plain edit keeps the index");
  await host.createBlock({ parentUid: "pdfpgA001", string: "note", props: { "pdf-highlight": { position: {} } } });
  assert.equal(host.coverIndexReady(), false, "a new highlight drops it");
  const again = host.warmCoverIndexJob();
  while (!again.step()) { /* finish */ }
  host.invalidateCoverIndex();
  assert.equal(host.coverIndexReady(), false);
  assert.ok(named(calls, "pull_many").length > 0);
});

test("WS5 a cover warm job that a PDF write interrupts starts over", () => {
  const { host } = coverMock();
  const job = host.warmCoverIndexJob({ pagesPerStep: 1 });
  job.step();
  job.step();
  host.invalidateCoverIndex();
  let steps = 0;
  while (!job.step()) steps += 1;
  assert.ok(steps >= 4, `re-read after the drop: ${steps}`);
  assert.equal(host.coverIndexReady(), true);
});

// ---- 5. connection chips

test("WS5 connectionRefsJob finds the Connections containers by one reverse pull of the diagram page", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  const edges = (pre, n) => Array.from({ length: n }, (_, i) => ({ uid: `${pre}${i}`, string: `[[A${i}]] → x → [[B${i}]]` }));
  fake.seedBoard({ uid: "bA", string: "{{[[diagram]]}} Alpha", children: [{ uid: "cA", string: "Connections", children: edges("ea", 40) }] });
  fake.seedBoard({ uid: "bB", children: [{ uid: "cB", string: "Connections", children: edges("eb", 3) }] });
  const boards = [];
  for (let i = 0; i < 30; i += 1) {
    fake.seedBoard({ uid: `bx${i}`, children: [{ uid: `cx${i}`, string: "Connections", children: edges(`ex${i}_`, 2) }] });
    boards.push(`bx${i}`);
  }
  const eidOf = (u) => fake.pull(u)[":db/id"];
  const node = (u) => {
    const b = fake.pull(u);
    return { ":db/id": b[":db/id"], ":block/uid": u, ":block/string": b[":block/string"], ":block/children": (b[":block/children"] || []).map((k) => ({ ":db/id": k[":db/id"], ":block/string": k[":block/string"] })) };
  };
  const pull = fake.api.data.pull;
  const asked = [];
  fake.api.data.pull = (pattern, entity) => {
    if (Array.isArray(entity) && entity[0] === ":node/title" && entity[1] === "diagram") {
      asked.push(String(pattern));
      // A block that is not a board (a plain mention of [[diagram]]) is ignored.
      return { ":db/id": 1, ":block/_refs": [node("bA"), node("bB"), ...boards.map(node), { ":db/id": 2, ":block/uid": "mention", ":block/string": "see [[diagram]]", ":block/children": [] }] };
    }
    return pull(pattern, entity);
  };
  fake.onQuery(/:block\/string "Connections"\]\]$/, () => { throw new Error("no :block/string scan"); });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const job = host.connectionRefsJob();
  let steps = 0;
  fake.pullLog = [];
  while (!job.step()) steps += 1;
  assert.equal(asked.length, 1);
  assert.match(asked[0], /\(limit :block\/_refs nil\)/);
  const parts = fake.pullLog.filter((p) => p.many != null);
  assert.ok(parts.every((p) => p.many <= 15), parts.map((p) => p.many).join(","));
  assert.equal(parts.length, Math.ceil(32 / 15));
  const rows = job.result();
  assert.equal(rows.length, 40 + 3 + 60);
  assert.equal(rows.filter((r) => r[1] === "bA").length, 40);
  assert.ok(eidOf("cA") != null);
});

test("WS5 connectionRefsJob: a diagram page nothing refs is no rows; no diagram page falls back to the query", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedBoard({ uid: "bB", children: [{ uid: "cB", string: "Connections", children: [{ uid: "eb0", string: "[[A]] → x → [[B]]" }] }] });
  const pull = fake.api.data.pull;
  let answer = { ":db/id": 1 };
  fake.api.data.pull = (pattern, entity) => (Array.isArray(entity) && entity[1] === "diagram" ? answer : pull(pattern, entity));
  const route = fake.onQuery(/:block\/string "Connections"\]\]$/, () => [[fake.pull("cB")[":db/id"]]]);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let job = host.connectionRefsJob();
  while (!job.step()) { /* finish */ }
  assert.deepEqual(job.result(), []);
  assert.equal(route.calls.length, 0);
  answer = null;
  job = host.connectionRefsJob();
  while (!job.step()) { /* finish */ }
  assert.equal(route.calls.length, 1);
  assert.deepEqual(job.result().map((r) => r[0]), ["eb0"]);
});

test("WS5 the chip cache's load job still ingests a host rows job in parts", () => {
  const rows = Array.from({ length: 900 }, (_, i) => [`edge${i}`, `board${i % 3}`, `[[A${i}]] → x → [[B${i}]]`, "Board"]);
  let n = 0;
  const host = { listConnectionRefs: () => rows };
  const cache = createConnectionCache({ host });
  const job = cache.loadJob({ step: () => (n += 1) >= 2, result: () => rows });
  let steps = 0;
  while (!job.step()) steps += 1;
  assert.ok(steps >= 4);
  assert.equal(cache.size(), 900);
});

// ---- 6. detect

function styleWin({ styles = [], sheets = [], vars = {} } = {}) {
  let ruleReads = 0;
  const doc = {
    body: {},
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "style" ? styles : []),
    get styleSheets() { return sheets; },
    defaultView: null,
  };
  const win = { document: doc, getComputedStyle: () => ({ getPropertyValue: (name) => vars[name] || "" }) };
  doc.defaultView = win;
  const sheet = (owner, texts) => ({
    ownerNode: owner,
    get cssRules() { ruleReads += 1; return texts.map((cssText) => ({ cssText })); },
  });
  return { win, doc, sheet, reads: () => ruleReads };
}

test("WS5 highlighter: a <style> already read is not read again through its sheet, and the walk stops at a match", () => {
  const t = styleWin();
  const inline = Array.from({ length: 50 }, (_, i) => ({ textContent: `.x${i}{color:red}` }));
  t.doc.querySelectorAll = (sel) => (sel === "style" ? inline : []);
  const sheets = inline.map((node) => t.sheet(node, ["a{}"]));
  sheets.push(t.sheet({ id: "roam-plexus-diagram-style" }, ['[data-tag^=".bg-"]{}']));
  const linked = t.sheet({ tagName: "LINK" }, ["b{}", 'span[data-tag^=".bg-"]{display:none}', "c{}"]);
  const after = t.sheet({ tagName: "LINK" }, ["d{}"]);
  sheets.push(linked, after);
  Object.defineProperty(t.doc, "styleSheets", { get: () => sheets });
  assert.equal(highlighter(t.win).state, "detected");
  assert.equal(t.reads(), 1, "only the linked sheet's rules were read");
  // Plexus's own sheet never counts.
  const own = styleWin();
  const ownSheets = [own.sheet({ id: "plexus-diagram-css" }, ['[data-tag^=".bg-"]{}']), own.sheet({ dataset: { plexus: "1" } }, ["--cl-lh-red: 1"])];
  Object.defineProperty(own.doc, "styleSheets", { get: () => ownSheets });
  assert.equal(highlighter(own.win).state, "not installed");
  // A CSSOM-built <style> (no text) is still read through its sheet.
  const cssom = styleWin();
  const empty = { textContent: "" };
  cssom.doc.querySelectorAll = (sel) => (sel === "style" ? [empty] : []);
  const cssomSheets = [cssom.sheet(empty, [":root{--cl-lh-blue:#123}"])];
  Object.defineProperty(cssom.doc, "styleSheets", { get: () => cssomSheets });
  assert.equal(highlighter(cssom.win).state, "detected");
  // styles: false still skips the sheets.
  assert.equal(highlighter(cssom.win, { styles: false }).state, "not installed");
});

test("WS5 highlighterJob checks one sheet per step and its result feeds highlighter() without a second read", () => {
  const t = styleWin();
  const sheets = Array.from({ length: 6 }, (_, i) => t.sheet({ tagName: "LINK" }, [i === 4 ? ":root{--cl-lh-red:#f00}" : `.r${i}{}`]));
  Object.defineProperty(t.doc, "styleSheets", { get: () => sheets });
  const job = highlighterJob(t.win, { sheetsPerStep: 1 });
  assert.equal(job.result(), null);
  let steps = 0;
  let maxReads = 0;
  let last = 0;
  while (!job.step()) {
    steps += 1;
    maxReads = Math.max(maxReads, t.reads() - last);
    last = t.reads();
  }
  assert.equal(job.result(), true);
  assert.ok(maxReads <= 1, "one sheet per step");
  assert.ok(steps >= 4);
  const reads = t.reads();
  assert.equal(highlighter(t.win, { styleMarker: job.result() }).state, "detected");
  assert.equal(integrations(t.win, { styleMarker: false }).find((r) => r.id === "highlighter").state, "not installed");
  assert.equal(t.reads(), reads, "a styleMarker reads no sheet");
  // Body vars detect it in the first step.
  const vars = styleWin({ vars: { "--cl-lh-blue": "#cee9ff" } });
  const quick = highlighterJob(vars.win);
  assert.equal(quick.step(), true);
  assert.equal(quick.result(), true);
  assert.equal(vars.reads(), 0);
});
