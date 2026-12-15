// Poster round F1 (CH-1): pen notes and typed notes on a PDF are highlight blocks too ("Pen note #h/red" with an ink
// child, "Note #h/purple" with a note child). In the reader they must not start a highlight action.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { HL_DEFAULT_RULES, dropNoteRows, hlRuledRows } from "../src/model/hl-rules.js";
import { highlightRows } from "../src/model/highlight-pick.js";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const hl = (uid, string, children = []) => ({
  uid,
  string,
  props: { ":pdf-highlight": { position: { boundingRect: { x1: 10, y1: 10, x2: 90, y2: 20, width: 100, height: 100, pageNumber: 1 }, rects: [] }, content: { text: string } } },
  children,
});

test("a red pen stroke or a purple typed note is not a fresh highlight; a red highlight is", () => {
  const tree = [{
    uid: "date",
    string: "[[December 14th, 2026]]",
    children: [
      hl("pen1", "Pen note #h/red", [{ uid: "ink1", string: "Ink", props: { "plexus-ink": { v: 1, paths: [] } } }]),
      hl("note1", "Note #h/purple", [{ uid: "nt1", string: "why?", props: { ":plexus-note": { v: 1, x: 0.5, y: 0.5 } } }]),
      hl("real1", "Spores survive drying #h/red", [{ uid: "kid", string: "my comment" }]),
    ],
  }];
  const rows = dropNoteRows(tree, highlightRows(tree, {}));
  assert.deepEqual(rows.map((r) => r.uid), ["real1"]);
  assert.deepEqual(hlRuledRows(HL_DEFAULT_RULES, rows).map((r) => r.uid), ["real1"]);
  assert.deepEqual(dropNoteRows([], []), []);
});

test("the reader's fresh-highlight check drops pen notes and typed notes", () => {
  const pane = src("src/view/read-pane.js");
  assert.match(pane, /return dropNoteRows\(tree, highlightRows\(tree, \{\}\)\);/);
});
