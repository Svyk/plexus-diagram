// F2-2 (live 2f): "Show as clipping" on an uploaded PDF's highlight found no {{pdf}} block, because Roam makes no ref
// between an uploaded PDF's page and its block. The lookup falls back to a board card and the cached PDF block list.
import assert from "node:assert/strict";
import test from "node:test";

import { pdfBlockForUrl } from "../src/model/clipping.js";

const up = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2FG%2Fabc.pdf?alt=media&token=t";
const linked = "https://arxiv.org/pdf/1234.pdf";

test("an uploaded PDF (no page ref) is found in the cached PDF block list", () => {
  let reads = 0;
  const uid = pdfBlockForUrl(up, {
    cards: [],
    byRefs: () => "",
    list: () => { reads += 1; return [{ uid: "other0001", string: `{{[[pdf]]: ${linked}}}` }, { uid: "upPdf0001", string: `{{pdf: ${up}}}` }]; },
  });
  assert.equal(uid, "upPdf0001");
  assert.equal(reads, 1);
});

test("a linked PDF is found by the page-ref read without the list", () => {
  let reads = 0;
  const uid = pdfBlockForUrl(linked, { byRefs: (u) => (u === linked ? "lnPdf0001" : ""), list: () => { reads += 1; return []; } });
  assert.equal(uid, "lnPdf0001");
  assert.equal(reads, 0);
});

test("a PDF card on the board answers first, with its block uid", () => {
  const uid = pdfBlockForUrl(up, {
    cards: [{ uid: "card00001", blockUid: "upPdf0001", source: `{{[[pdf]]: ${up}}}` }],
    byRefs: () => { throw new Error("not read"); },
    list: () => { throw new Error("not read"); },
  });
  assert.equal(uid, "upPdf0001");
});

test("no match and failing reads give an empty uid", () => {
  assert.equal(pdfBlockForUrl(up, { byRefs: () => { throw new Error("x"); }, list: () => null }), "");
  assert.equal(pdfBlockForUrl("", { list: () => [{ uid: "a", string: "{{pdf: }}" }] }), "");
});
