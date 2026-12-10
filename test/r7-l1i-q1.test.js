// R7 L1-i, from Q1's live check: a library preview line is the plain text the card shows. Made-up strings only.
import assert from "node:assert/strict";
import test from "node:test";

import { clipLine, plainLine, PREVIEW_LINE_MAX, readPreview } from "../src/host/library-preview.js";

test("L1-i Q1 2: a preview line is the plain text the card shows", () => {
  assert.equal(plainLine("Link to main board: [open main](((brdM0001)))"), "Link to main board: open main");
  assert.equal(plainLine("Go [other board]([[Other page]]) now"), "Go other board now");
  assert.equal(plainLine("Site [docs](https://example.com/a_b) here"), "Site docs here");
  assert.equal(plainLine("{{[[TODO]]}} Buy seeds"), "☐ Buy seeds");
  assert.equal(plainLine("{{[[DONE]]}} Sow __beans__ **today**"), "☑ Sow beans today");
  assert.equal(plainLine("See ((blkX0001)) and [[Soil]]"), "See ↗ and Soil");
  assert.equal(plainLine("See ((blkX0001))", (uid) => (uid === "blkX0001" ? "the tested line" : null)), "See the tested line");
  assert.equal(plainLine("![a sketch](https://example.com/x.png) caption"), "a sketch caption");
});

test("L1-i Q1 2: a long line is clipped after it is made plain, never in the middle of markup", () => {
  // 446 macros vanish from the plain text, so the raw cut (2,240 characters) lands inside the alias at the end.
  const cut = clipLine(`${"{{a}}".repeat(446)} Go [open main](((brdM0001)))`);
  assert.equal(cut, "Go", "an alias cut by the raw limit goes whole");
  const long = clipLine(`${"word ".repeat(60)}[[A page]] end`);
  assert.equal(long.length <= PREVIEW_LINE_MAX + 1, true);
  assert.equal(/\[\[|\]\]/.test(long), false);
});

test("L1-i Q1 2: readPreview shows a block ref's text when it can read it, a mark when it cannot", () => {
  const host = {
    pullTitle: () => ({ ":block/uid": "pg1", ":node/title": "Garden", ":block/children": [
      { ":block/uid": "k1", ":block/string": "Points at ((blkX0001))", ":block/order": 0 },
      { ":block/uid": "k2", ":block/string": "And at ((gone0001))", ":block/order": 1 },
    ] }),
    pullEntity: (pattern, uid) => (uid === "blkX0001" ? { ":block/uid": uid, ":block/string": "**the** tested line" } : null),
  };
  const page = readPreview(host, "page:Garden");
  assert.deepEqual(page.lines.map((l) => l.text), ["Points at the tested line", "And at ↗"]);
});
