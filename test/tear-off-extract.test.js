// Tear-off blocks and passage extraction: Color Highlighter v7 tags, inline highlight parse and wrap, and the
// session's one-undo-step tearOffBlock / extractPassages.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import {
  INLINE_HIGHLIGHT_COLORS,
  extractHighlights,
  fillFromTags,
  highlighterPaletteColor,
  highlighterTags,
  rewriteBgTag,
  wrapHighlight,
} from "../src/model/highlighter.js";
import { createHost } from "../src/host/roam.js";
import { BULK_CARD_CAP, acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

afterEach(() => resetSessions());

// ---- highlighterTags v7 ----

test("highlighterTags reads Color Highlighter v7 dot tags as bg", () => {
  assert.deepEqual(highlighterTags("#.bg-blue"), { bg: "blue", text: null });
  assert.deepEqual(highlighterTags("x #.bg-ch-green y"), { bg: "green", text: null });
  assert.deepEqual(highlighterTags("#.box-red"), { bg: "red", text: null });
  assert.deepEqual(highlighterTags("#.box-ch-yellow"), { bg: "yellow", text: null });
  assert.deepEqual(highlighterTags("#[[.bg-teal]]"), { bg: "teal", text: null });
  assert.deepEqual(highlighterTags("#[[.bg-ch-pink]]"), { bg: "pink", text: null });
  assert.deepEqual(highlighterTags("#[[.box-ch-blue]]"), { bg: "blue", text: null });
  assert.deepEqual(highlighterTags("[[.box-orange]]"), { bg: "orange", text: null });
  assert.deepEqual(highlighterTags("[[.bg-ch-red]]"), { bg: "red", text: null });
});

test("v7 and legacy bg tags: the first in the string wins, and #c: still sets text", () => {
  assert.deepEqual(highlighterTags("#bg-red #.bg-blue"), { bg: "red", text: null });
  assert.deepEqual(highlighterTags("#.bg-blue #bg-red"), { bg: "blue", text: null });
  assert.deepEqual(highlighterTags("#c:green [[.box-orange]] #[[bg-ch-red]]"), { bg: "orange", text: "green" });
  assert.deepEqual(highlighterTags("#[[c:red]] #.box-ch-teal"), { bg: "teal", text: "red" });
  assert.deepEqual(highlighterTags("plain #tag"), { bg: null, text: null });
  assert.equal(fillFromTags("#.bg-blue", () => ""), "#cee9ff");
  assert.equal(fillFromTags("#.bg-fuchsia", () => ""), "");
});

test("rewriteBgTag replaces v7 tokens and keeps their kind", () => {
  assert.equal(rewriteBgTag("hello #.bg-blue", "green"), "hello #[[.bg-green]]");
  assert.equal(rewriteBgTag("hello #[[.bg-ch-blue]]", "green"), "hello #[[.bg-green]]");
  assert.equal(rewriteBgTag("[[.box-red]] tail", "teal"), "#[[.box-teal]] tail");
  assert.equal(rewriteBgTag("a #.bg-red #bg-blue", "green"), "a #[[.bg-green]]");
  assert.equal(rewriteBgTag("a #bg-red #.bg-blue", "green"), "a #[[bg-green]]");
  assert.equal(rewriteBgTag("a #.box-ch-red keep", null), "a keep");
  assert.equal(rewriteBgTag("hello #bg-blue", "green"), "hello #[[bg-green]]");
});

// ---- palette ----

test("INLINE_HIGHLIGHT_COLORS is the frozen Color Highlighter inline palette", () => {
  assert.deepEqual([...INLINE_HIGHLIGHT_COLORS], ["yellow", "blue", "green", "orange", "red", "fuchsia", "teal"]);
  assert.equal(Object.isFrozen(INLINE_HIGHLIGHT_COLORS), true);
});

test("highlighterPaletteColor maps Color Highlighter names to Plexus palette names", () => {
  const want = {
    yellow: "yellow", blue: "blue", green: "green", orange: "orange", red: "red", teal: "teal", purple: "purple",
    indigo: "indigo", pink: "pink", fuchsia: "pink", silver: "gray", gray: "gray", grey: "gray", black: "gray",
  };
  for (const [name, palette] of Object.entries(want)) assert.equal(highlighterPaletteColor(name), palette, name);
  assert.equal(highlighterPaletteColor("BLUE"), "blue");
  assert.equal(highlighterPaletteColor("  Fuchsia "), "pink");
  for (const bad of ["", "  ", "magenta", "#ff0000", "toString", "__proto__", null, undefined, 3, {}]) {
    assert.equal(highlighterPaletteColor(bad), null, String(bad));
  }
});

// ---- extractHighlights ----

test("extractHighlights: plain strings and non-strings are empty", () => {
  assert.deepEqual(extractHighlights("no markers here"), []);
  assert.deepEqual(extractHighlights(""), []);
  assert.deepEqual(extractHighlights(null), []);
  assert.deepEqual(extractHighlights(42), []);
});

test("extractHighlights reads native, #c: and #[[c:]] passages with offsets", () => {
  const s = "Intro ^^native one^^ then #c:blue ^^blue bit^^ and #[[c:Green]]^^green **bold** bit^^ end";
  const hs = extractHighlights(s);
  assert.equal(hs.length, 3);
  assert.deepEqual(hs[0], {
    text: "native one", raw: "^^native one^^", start: 6, end: 20, color: "yellow", tagColor: null, paletteColor: "yellow",
  });
  assert.equal(hs[1].text, "blue bit");
  assert.equal(hs[1].raw, "#c:blue ^^blue bit^^");
  assert.equal(hs[1].color, "blue");
  assert.equal(hs[1].tagColor, "blue");
  assert.equal(hs[1].paletteColor, "blue");
  assert.equal(hs[2].text, "green **bold** bit");
  assert.equal(hs[2].tagColor, "Green");
  assert.equal(hs[2].color, "green");
  assert.equal(hs[2].raw, "#[[c:Green]]^^green **bold** bit^^");
  for (const h of hs) assert.equal(s.slice(h.start, h.end), h.raw);
});

test("extractHighlights maps colours, skips empty pairs, and leaves an unmatched ^^ alone", () => {
  const hs = extractHighlights("#c:fuchsia ^^f^^ ^^^^ ^^   ^^ #c:weird ^^w^^ ^^tail");
  assert.deepEqual(hs.map((h) => [h.text, h.color, h.paletteColor]), [["f", "fuchsia", "pink"], ["w", "weird", "yellow"]]);
  assert.deepEqual(extractHighlights("^^open only"), []);
  // A text-colour tag that is not right before the pair does not colour it.
  assert.equal(extractHighlights("#c:red word ^^x^^")[0].color, "yellow");
  // A tag is used once: the second pair is native.
  assert.deepEqual(extractHighlights("#c:red ^^a^^^^b^^").map((h) => h.color), ["red", "yellow"]);
});

test("extractHighlights handles a long block with many markers in linear-ish time", () => {
  const unit = "word ^^hi^^ #c:blue ^^there^^ ";
  const s = unit.repeat(2000) + "^^".repeat(5001);
  const spent = stopwatch();
  const hs = extractHighlights(s);
  assert.ok(spent() < 1000);
  assert.equal(hs.filter((h) => h.color === "blue").length, 2000);
});

// ---- wrapHighlight ----

test("wrapHighlight wraps yellow natively and other colours with #c:", () => {
  assert.deepEqual(wrapHighlight("foo bar baz", 4, 7), {
    string: "foo ^^bar^^ baz", passage: "bar", color: "yellow", paletteColor: "yellow", start: 4, end: 11,
  });
  const blue = wrapHighlight("foo bar baz", 4, 7, "Blue");
  assert.equal(blue.string, "foo #c:blue ^^bar^^ baz");
  assert.equal(blue.color, "blue");
  assert.equal(blue.string.slice(blue.start, blue.end), "#c:blue ^^bar^^");
  assert.equal(wrapHighlight("foo bar", 4, 7, "yellow", { forceTag: true }).string, "foo #c:yellow ^^bar^^");
  assert.equal(wrapHighlight("foo bar", 4, 7, "fuchsia").paletteColor, "pink");
});

test("wrapHighlight trims whitespace inside the range", () => {
  assert.equal(wrapHighlight("foo bar", 3, 7).string, "foo ^^bar^^");
  assert.equal(wrapHighlight("a  mid  z", 1, 8).string, "a  ^^mid^^  z");
  assert.equal(wrapHighlight("a   z", 1, 4), null);
});

test("wrapHighlight adds a space before #c: after a word, not after a space, paren, or quote", () => {
  assert.equal(wrapHighlight("foobar", 3, 6, "red").string, "foo #c:red ^^bar^^");
  assert.equal(wrapHighlight("(bar)", 1, 4, "red").string, "(#c:red ^^bar^^)");
  assert.equal(wrapHighlight("\"bar\"", 1, 4, "red").string, "\"#c:red ^^bar^^\"");
  assert.equal(wrapHighlight("bar", 0, 3, "red").string, "#c:red ^^bar^^");
  assert.equal(wrapHighlight("foobar", 3, 6).string, "foo^^bar^^");
});

test("wrapHighlight recolours an existing highlight in place, never nesting markers", () => {
  const s = "see ^^old text^^ now";
  const inner = s.indexOf("old");
  const re = wrapHighlight(s, inner, inner + 8, "blue");
  assert.equal(re.string, "see #c:blue ^^old text^^ now");
  assert.equal(re.passage, "old text");
  // A sub-range of the highlight recolours the whole highlight.
  assert.equal(wrapHighlight(s, inner, inner + 3, "green").string, "see #c:green ^^old text^^ now");
  // The whole raw span, tag included.
  const tagged = "x #c:blue ^^t^^ y";
  assert.equal(wrapHighlight(tagged, 2, 15, "red").string, "x #c:red ^^t^^ y");
  assert.equal(wrapHighlight(tagged, 2, 15).string, "x ^^t^^ y");
  assert.equal(wrapHighlight(tagged, 12, 13, "blue").string, tagged);
  assert.equal(wrapHighlight(s, s.indexOf("^^"), s.indexOf(" now")).string, s);
  // A range crossing a highlight's edge is refused.
  assert.equal(wrapHighlight(s, 0, inner + 2, "blue"), null);
});

test("wrapHighlight refuses bad input", () => {
  assert.equal(wrapHighlight(null, 0, 1), null);
  assert.equal(wrapHighlight("abc", -1, 2), null);
  assert.equal(wrapHighlight("abc", 2, 2), null);
  assert.equal(wrapHighlight("abc", 2, 1), null);
  assert.equal(wrapHighlight("abc", 0, 4), null);
  assert.equal(wrapHighlight("abc", 0.5, 2), null);
  assert.equal(wrapHighlight("abc", 0, 2, "not a colour"), null);
  assert.equal(wrapHighlight("abc", 0, 2, "#fff"), null);
  assert.equal(wrapHighlight("abc", 0, 2, "").string, "^^ab^^c");
  assert.equal(wrapHighlight("abc", 0, 2, null).string, "^^ab^^c");
});

// ---- session ----

function setup({ boardChildren } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let groups = 0;
  const group = host.group.bind(host);
  host.group = (fn, label) => { groups += 1; return group(fn, label); };
  fake.seedPage({
    title: "P",
    uid: "pageP0001",
    children: [
      { uid: "pb1", string: "page bullet", children: [{ uid: "pb1a", string: "page kid" }] },
      { uid: "pb2", string: "#c:fuchsia ^^pink part^^ and ^^yellow part^^" },
      ...Array.from({ length: 20 }, (_, i) => ({ uid: `x${i}`, string: "x" })),
    ],
  });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: boardChildren ?? [
      {
        uid: "c1",
        string: "a note",
        props: { plexus: { x: 0, y: 0 } },
        children: [
          { uid: "r1", string: "row one", children: [{ uid: "r1a", string: "deep" }] },
          { uid: "r2", string: "row two" },
        ],
      },
      { uid: "c2", string: "[[P]]", props: { plexus: { x: 400, y: 0, w: 360, h: 480 } } },
      { uid: "s1", string: "Section", props: { plexus: { type: "section", x: 1000, y: 0, w: 600, h: 400 } } },
    ],
  });
  const session = acquireSession("b1", { host, linkDelay: 0, raf: (fn) => fn() });
  fake.clearLog();
  groups = 0;
  return { fake, session, groups: () => groups };
}

const writes = (fake) => fake.writesLog();
const edgeTo = (session, from) => [...session.board.edges.values()].find((e) => e.from === from);

test("tearOffBlock moves a note card row onto the board by default, with children, in one group", async () => {
  const { fake, session, groups } = setup();
  const out = await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "r1", x: 100, y: 600 });
  assert.equal(out.mode, "move");
  assert.equal(out.cardUid, "r1");
  assert.equal(groups(), 1);
  assert.ok(!writes(fake).some((e) => e[0] === "create" && e[1] === "r1"));
  assert.ok(writes(fake).some((e) => e[0] === "move" && e[1] === "r1" && e[2] === "b1"));
  assert.equal(fake.block("r1").parent, "b1");
  assert.deepEqual(fake.children("r1"), ["r1a"]);
  assert.deepEqual(fake.children("c1"), ["r2"]);
  const item = session.board.items.get("r1");
  assert.equal(item.type, "card");
  assert.equal(fake.props("r1").plexus.x, 100);
  assert.equal(fake.props("r1").plexus.y, 600);
  const edge = edgeTo(session, "r1");
  assert.equal(edge.uid, out.edgeUid);
  assert.equal(edge.to, "c1");
  assert.equal(edge.toBlock, undefined);
  assert.equal(edge.dash, "dashed");
  assert.equal(edge.color, "gray");
  assert.equal(edge.label, "derived from");
});

test("tearOffBlock mode ref leaves the row and points the arrow at it", async () => {
  const { fake, session, groups } = setup();
  const out = await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "r2", mode: "ref", x: 100, y: 600, color: "fuchsia" });
  assert.equal(out.mode, "ref");
  assert.equal(groups(), 1);
  assert.deepEqual(fake.children("c1"), ["r1", "r2"]);
  const card = session.board.items.get(out.cardUid);
  assert.equal(card.string, "((r2))");
  assert.equal(fake.props(out.cardUid).plexus.color, "pink");
  const edge = edgeTo(session, out.cardUid);
  assert.equal(edge.to, "c1");
  assert.equal(edge.toBlock, "r2");
  assert.equal(edge.dash, "dashed");
  assert.equal(edge.label, "derived from");
  assert.ok(edge.string.endsWith("((r2))"));
});

test("tearOffBlock on a page card bullet defaults to a ref card with the arrow on the bullet", async () => {
  const { fake, session } = setup();
  const out = await session.tearOffBlock({ sourceCardUid: "c2", blockUid: "pb1", x: 100, y: 700 });
  assert.equal(out.mode, "ref");
  assert.equal(fake.block("pb1").parent, "pageP0001");
  assert.equal(session.board.items.get(out.cardUid).string, "((pb1))");
  const edge = edgeTo(session, out.cardUid);
  assert.equal(edge.to, "c2");
  assert.equal(edge.toBlock, "pb1");
});

test("tearOffBlock mode move on a page bullet moves the real block and shows it at once", async () => {
  const { fake, session } = setup();
  const p = session.tearOffBlock({ sourceCardUid: "c2", blockUid: "pb1", mode: "move", x: 100, y: 700 });
  // Optimistic: the moved block is a card before Roam answers.
  assert.equal(session.board.items.get("pb1")?.type, "card");
  const out = await p;
  assert.equal(out.mode, "move");
  assert.equal(out.cardUid, "pb1");
  const log = writes(fake);
  assert.ok(log.some((e) => e[0] === "move" && e[1] === "pb1" && e[2] === "b1"));
  assert.ok(!log.some((e) => e[0] === "create" && e[1] === "pb1"));
  assert.equal(fake.block("pb1").parent, "b1");
  assert.deepEqual(fake.children("pb1"), ["pb1a"]);
  assert.equal(fake.props("pb1").plexus.x, 100);
  const edge = edgeTo(session, "pb1");
  assert.equal(edge.to, "c2");
  assert.equal(edge.toBlock, undefined);
  assert.equal(edge.dash, "dashed");
});

test("tearOffBlock joins a section by drop point or by into", async () => {
  const { fake, session } = setup();
  const dropped = await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "r2", x: 1100, y: 100 });
  assert.equal(fake.block("r2").parent, "s1");
  assert.equal(fake.props("r2").plexus.x, 100);
  assert.equal(session.board.items.get(dropped.cardUid).parentUid, "s1");
  const named = await session.tearOffBlock({ sourceCardUid: "c2", blockUid: "pb1", x: -500, y: -500, into: "s1", connect: false });
  assert.equal(named.edgeUid, null);
  assert.equal(session.board.items.get(named.cardUid).parentUid, "s1");
});

test("tearOffBlock auto-fit grows the section around a card dropped near its edge", async () => {
  const { fake, session } = setup();
  await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "r2", into: "s1", x: 1500, y: 300, w: 280, h: 160 });
  const s = fake.props("s1").plexus;
  assert.ok(s.w > 600 || s.h > 400, JSON.stringify(s));
});

test("tearOffBlock guards", async () => {
  const { fake, session, groups } = setup();
  assert.equal(await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "c1" }), null);
  assert.equal(await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "b1" }), null);
  assert.equal(await session.tearOffBlock({ sourceCardUid: "nope", blockUid: "r1" }), null);
  assert.equal(await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "c2", mode: "move" }), null);
  assert.equal(await session.tearOffBlock({ sourceCardUid: "c1" }), null);
  assert.equal(await session.tearOffBlock(), null);
  assert.equal(writes(fake).length, 0);
  assert.equal(groups(), 0);
});

test("addEdge passes dash, colour and weight through, and stays the same without them", async () => {
  const { fake, session } = setup();
  const a = await session.addEdge({ from: "c1", to: "c2", dash: "dashed", color: "gray", weight: 3 });
  const e = session.board.edges.get(a);
  assert.equal(e.dash, "dashed");
  assert.equal(e.color, "gray");
  assert.equal(e.weight, 3);
  const b = await session.addEdge({ from: "c2", to: "c1" });
  assert.deepEqual(fake.props(b).plexus, { type: "edge", from: "c2", to: "c1" });
});

test("extractPassages: rewrite, tinted card and arrow to the row in one group", async () => {
  const { fake, session, groups } = setup();
  const w = wrapHighlight("row one", 4, 7, "blue");
  const out = await session.extractPassages({
    sourceCardUid: "c1",
    sourceBlockUid: "r1",
    passages: { text: "  one ", color: "blue", rewriteBlock: { uid: "r1", nextString: w.string } },
  });
  assert.equal(groups(), 1);
  assert.equal(out.count, 1);
  assert.equal(fake.block("r1").string, "row #c:blue ^^one^^");
  const card = out.cards[0];
  assert.equal(card.text, "one");
  assert.equal(card.color, "blue");
  assert.equal(session.board.items.get(card.cardUid).string, "one");
  assert.equal(fake.props(card.cardUid).plexus.color, "blue");
  const edge = session.board.edges.get(card.edgeUid);
  assert.equal(edge.from, card.cardUid);
  assert.equal(edge.to, "c1");
  assert.equal(edge.toBlock, "r1");
  assert.equal(edge.dash, "dashed");
  assert.equal(edge.label, "derived from");
});

test("extractPassages batches Color Highlighter passages into a tinted column, one group", async () => {
  const { fake, session, groups } = setup();
  const hs = extractHighlights("#c:fuchsia ^^pink part^^ and ^^yellow part^^ then #c:blue ^^blue part^^");
  const out = await session.extractPassages({
    sourceCardUid: "c2",
    sourceBlockUid: "pb2",
    passages: hs.map((h) => ({ text: h.text, color: h.color })),
  });
  assert.equal(groups(), 1);
  assert.deepEqual(out.cards.map((c) => c.color), ["pink", "yellow", "blue"]);
  const src = { x: 400, y: 0, w: 360 };
  const ys = out.cards.map((c) => fake.props(c.cardUid).plexus.y);
  assert.deepEqual(ys, [0, 164, 328]);
  for (const c of out.cards) {
    assert.equal(fake.props(c.cardUid).plexus.x, src.x + src.w + 72);
    const e = session.board.edges.get(c.edgeUid);
    assert.equal(e.to, "c2");
    assert.equal(e.toBlock, "pb2");
    assert.equal(e.dash, "dashed");
  }
  assert.equal(fake.block("pb2").string, "#c:fuchsia ^^pink part^^ and ^^yellow part^^");
});

test("extractPassages from a note card's own block has no block end; top-level x/y stacks from there", async () => {
  const { fake, session } = setup();
  const out = await session.extractPassages({
    sourceCardUid: "c1",
    sourceBlockUid: "c1",
    x: 50,
    y: 900,
    gap: 10,
    passages: [{ text: "a" }, { text: "   " }, { text: "b", x: 5, y: 5 }, { text: "c" }],
  });
  assert.equal(out.count, 3);
  assert.deepEqual(out.cards.map((c) => [fake.props(c.cardUid).plexus.x, fake.props(c.cardUid).plexus.y]), [[50, 900], [5, 5], [50, 1200]]);
  for (const c of out.cards) assert.equal(session.board.edges.get(c.edgeUid).toBlock, undefined);
  assert.deepEqual(await session.extractPassages({ sourceCardUid: "c1", passages: [{ text: " " }] }), { cards: [], count: 0 });
  assert.deepEqual(await session.extractPassages({ sourceCardUid: "zz", passages: [{ text: "x" }] }), { cards: [], count: 0 });
});

test("extractPassages stays inside one undo step: linked batches cap at 20, unlinked at the bulk cap", async () => {
  const { fake, session } = setup();
  const toasts = [];
  session.on?.("toast", (e) => toasts.push(e));
  const many = Array.from({ length: 60 }, (_, i) => ({ text: `p${i}`, rewriteBlock: { uid: `r${i % 2 ? 1 : 2}`, nextString: `n${i}` } }));
  const linked = await session.extractPassages({ sourceCardUid: "c1", sourceBlockUid: "r1", passages: many });
  assert.equal(linked.count, 20);
  assert.ok(writes(fake).length <= 45, String(writes(fake).length));
  // Each block is rewritten once, with the last string of the kept passages.
  assert.equal(fake.block("r1").string, "n19");
  assert.equal(fake.block("r2").string, "n18");
  fake.clearLog();
  const plain = await session.extractPassages({ sourceCardUid: "c1", passages: many.map(({ text }) => ({ text })), connect: false, x: 0, y: 2000 });
  assert.equal(plain.count, BULK_CARD_CAP);
  assert.ok(writes(fake).length <= 50, String(writes(fake).length));
  assert.ok(plain.cards.every((c) => c.edgeUid === null));
  // Rewrites take budget: 15 linked passages with their own block each is 45 writes.
  fake.clearLog();
  const own = Array.from({ length: 20 }, (_, i) => ({ text: `q${i}`, rewriteBlock: { uid: `x${i}`, nextString: "z" } }));
  const tight = await session.extractPassages({ sourceCardUid: "c1", passages: own });
  assert.equal(tight.count, 15);
});

test("Fix R3 note 2: a row torn off by moving it is a new auto-height card, like a ref tear-off", async () => {
  const { fake, session } = setup();
  await session.tearOffBlock({ sourceCardUid: "c1", blockUid: "r1", x: 100, y: 600 });
  assert.equal(fake.props("r1").plexus.fixedH, false, "a moved row grows and shrinks with its text");
  assert.equal(session.board.items.get("r1").fixedH, false);
});
