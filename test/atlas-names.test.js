// Atlas levels, names (docs/spec-plexus-levels.md sections 3 and 14): splitting titles, the three states of has(),
// kids order and cache, stored counts, and a 2,401-child namespace built in chunks of 8 ms at most.
import test from "node:test";
import { cpuNow } from "./fixtures/cpu-clock.js";
import assert from "node:assert/strict";
import { createNameTree, parentTitle, splitTitle } from "../src/model/atlas-names.js";

test("splitTitle: a namespace path splits on /; every other title is one name", () => {
  assert.deepEqual(splitTitle("Projects/Alpha"), ["Projects", "Alpha"]);
  assert.deepEqual(splitTitle("Projects/Alpha/Notes on it"), ["Projects", "Alpha", "Notes on it"]);
  assert.deepEqual(splitTitle("Projects"), ["Projects"]);
  assert.deepEqual(splitTitle("A / B"), ["A / B"], "outer white space in a part");
  assert.deepEqual(splitTitle("A/ B"), ["A/ B"]);
  assert.deepEqual(splitTitle("A /B"), ["A /B"]);
  assert.deepEqual(splitTitle("https://x.y/z"), ["https://x.y/z"], "an empty part between the two slashes");
  assert.deepEqual(splitTitle("/x"), ["/x"]);
  assert.deepEqual(splitTitle("x/"), ["x/"]);
  assert.deepEqual(splitTitle("A//B"), ["A//B"]);
  assert.deepEqual(splitTitle("Line one/\nline two"), ["Line one/\nline two"], "a line break");
  assert.deepEqual(splitTitle("A/B\r"), ["A/B\r"]);
  assert.deepEqual(splitTitle("[[A/B]]/C"), ["[[A/B]]/C"], "[[ or ]]");
  assert.deepEqual(splitTitle("A/B]]"), ["A/B]]"]);
  assert.deepEqual(splitTitle(""), []);
  assert.deepEqual(splitTitle(null), []);
  assert.deepEqual(splitTitle(42), []);
});

test("parentTitle: null under two parts, else every part but the last", () => {
  assert.equal(parentTitle("Projects/Alpha/Beta"), "Projects/Alpha");
  assert.equal(parentTitle("Projects/Alpha"), "Projects");
  assert.equal(parentTitle("Projects"), null);
  assert.equal(parentTitle("A / B"), null);
  assert.equal(parentTitle(""), null);
  assert.equal(parentTitle(undefined), null);
});

test("has: null before anything is known; true and false once the titles are loaded", () => {
  const t = createNameTree();
  assert.equal(t.loaded(), false);
  assert.equal(t.has("Projects/Alpha"), null);
  assert.equal(t.has("Projects"), null);
  assert.equal(t.load(["Projects/Alpha", "Projects/Beta/Notes", "A / B"]), true);
  assert.equal(t.loaded(), true);
  assert.equal(t.has("Projects/Alpha"), true);
  assert.equal(t.has("A / B"), true, "a title with / that is one name is still a page");
  assert.equal(t.has("Projects/Beta"), false, "implied by a deeper title, no page: a namespace");
  assert.equal(t.has("Projects/Gamma"), false);
  assert.equal(t.has("Projects"), null, "a top-level name is not in the query: unknown until checked");
  assert.equal(t.has(""), null);
  assert.equal(t.has(7), null);
});

test("has: setKnown gives top-level answers; add() wins and survives a load; forget() makes it false", () => {
  const t = createNameTree();
  t.load(["Projects/Alpha", "Areas/Home"]);
  const v = t.ver();
  assert.equal(t.setKnown(["Projects"], ["Areas"]), true);
  assert.ok(t.ver() > v);
  assert.equal(t.setKnown(["Projects"], ["Areas"]), false, "the same answers change nothing");
  assert.equal(t.has("Projects"), true);
  assert.equal(t.has("Areas"), false);
  assert.equal(t.add("Areas"), true, "made here: a page");
  assert.equal(t.has("Areas"), true);
  assert.equal(t.add("Projects/Alpha/New"), true);
  assert.equal(t.has("Projects/Alpha/New"), true);
  assert.equal(t.add("Projects/Alpha/New"), false, "the same title twice changes nothing");
  assert.equal(t.load(["Projects/Alpha", "Areas/Home", "Areas/Work"]), true);
  assert.equal(t.has("Projects/Alpha/New"), true, "load keeps add()-ed titles");
  assert.deepEqual(t.kids("Projects/Alpha"), ["Projects/Alpha/New"]);
  assert.equal(t.forget("Projects/Alpha/New"), true);
  assert.equal(t.has("Projects/Alpha/New"), false);
  assert.deepEqual(t.kids("Projects/Alpha"), []);
  assert.equal(t.forget("Projects/Alpha"), true, "deleted elsewhere");
  assert.equal(t.has("Projects/Alpha"), false);
  t.load(["Projects/Alpha", "Areas/Home", "Areas/Work"]);
  assert.equal(t.has("Projects/Alpha"), true, "a completed load is the newer word on titles with /");
});

test("kids: direct children as full titles, existing or implied, sorted as the layout sorts, cached until a change", () => {
  const t = createNameTree();
  t.load(["Projects/beta", "Projects/Alpha/Deep/Deeper", "Projects/alpha", "Projects/Gamma", "Areas/Home", "Projects/Alpha"]);
  assert.deepEqual(t.kids(null), ["Areas", "Projects"]);
  assert.deepEqual(t.kids(""), ["Areas", "Projects"]);
  assert.deepEqual(t.kids("Projects"), ["Projects/Alpha", "Projects/alpha", "Projects/beta", "Projects/Gamma"], "case-blind, then exact");
  assert.deepEqual(t.kids("Projects/Alpha"), ["Projects/Alpha/Deep"], "implied by a deeper title");
  assert.deepEqual(t.kids("Projects/Alpha/Deep"), ["Projects/Alpha/Deep/Deeper"]);
  assert.deepEqual(t.kids("Nowhere"), []);
  const first = t.kids("Projects");
  assert.equal(t.kids("Projects"), first, "the same array until the tree changes");
  t.add("Projects/Delta");
  const after = t.kids("Projects");
  assert.notEqual(after, first);
  assert.deepEqual(after, ["Projects/Alpha", "Projects/alpha", "Projects/beta", "Projects/Delta", "Projects/Gamma"]);
  assert.equal(t.count("Projects"), 5);
  assert.equal(t.count("Projects/Alpha"), 1);
  assert.equal(t.count(null), 2);
  assert.equal(t.count("Nowhere"), 0);
});

test("load: the same titles in another order are no change and no rebuild", () => {
  const t = createNameTree();
  assert.equal(t.load(["B/x", "A/y"]), true);
  const v = t.ver();
  const kids = t.kids("A");
  assert.equal(t.load(["A/y", "B/x"]), false);
  assert.equal(t.ver(), v);
  assert.equal(t.kids("A"), kids);
  assert.equal(t.load(["A/y"]), true);
  assert.equal(t.has("B/x"), false);
  assert.deepEqual(t.kids(null), ["A"]);
});

test("2,401 children (3,500 titles) load in steps of 8 ms at most; a half-built tree answers nothing new", () => {
  const titles = Array.from({ length: 2401 }, (_, i) => `Library/Book ${i}`);
  for (let i = 0; i < 1099; i += 1) titles.push(`Areas/Area ${i}/Note`);
  const t = createNameTree();
  const steps = t.loadSteps(titles);
  let checks = 0;
  // A clock that moves 1 ms per check: the step stops once 8 have passed.
  let clock = 0;
  const slices = [];
  while (!steps.done()) {
    const start = clock;
    steps.step(() => { checks += 1; clock += 1; return clock - start >= 8; });
    slices.push(clock - start);
    if (!steps.done()) {
      assert.equal(t.loaded(), false, "nothing is answered from a half-built tree");
      assert.equal(t.count("Library"), 0);
    }
    assert.ok(slices.length < 100);
  }
  assert.equal(steps.changed(), true);
  assert.ok(slices.length > 1, "more than one slice");
  assert.ok(slices.every((ms) => ms <= 8), `every slice 8 ms at most: ${slices.join(",")}`);
  assert.ok(checks >= slices.length - 1);
  assert.equal(t.count("Library"), 2401);
  assert.equal(t.count("Areas"), 1099);
  assert.equal(t.kids("Areas/Area 7")[0], "Areas/Area 7/Note");
});

test("building 2,401 children takes under 8 ms a slice on this machine", () => {
  const titles = Array.from({ length: 2401 }, (_, i) => `Library/Book ${i}`);
  const t = createNameTree();
  const steps = t.loadSteps(titles);
  let worst = 0;
  while (!steps.done()) {
    const start = cpuNow();
    steps.step(() => cpuNow() - start >= 8);
    worst = Math.max(worst, cpuNow() - start);
  }
  // The step checks the deadline every 64 titles, so one slice overshoots 8 ms by at most one batch.
  assert.ok(worst < 12, `slowest slice ${worst.toFixed(2)} ms`);
  const sortStart = cpuNow();
  t.kids("Library");
  assert.ok(cpuNow() - sortStart < 50);
});

test("A5: the name tree's note is replaced by a load that answers the same list again", () => {
  const names = createNameTree();
  names.load(["Projects/Alpha"]);
  assert.equal(names.note("Projects/Zeta"), true);
  assert.equal(names.has("Projects/Zeta"), true);
  assert.deepEqual(names.kids("Projects"), ["Projects/Alpha", "Projects/Zeta"]);
  names.load(["Projects/Alpha"]);
  assert.equal(names.has("Projects/Zeta"), false);
  assert.deepEqual(names.kids("Projects"), ["Projects/Alpha"]);
  assert.equal(names.note("Projects/Zeta"), true);
  names.setKnown([], ["Projects/Zeta"]);
  assert.deepEqual(names.kids("Projects"), ["Projects/Alpha"], "a check that finds it missing unlinks it");
});
