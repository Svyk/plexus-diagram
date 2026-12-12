// R10 Y2 item 2: a calendar day list makes PDF cells (with the cover the main list uses) for PDF blocks on the daily
// page, top level and nested.
import assert from "node:assert/strict";
import test from "node:test";

import { DAY_PDF_Q, createLibraryDays, roamLibraryDays } from "../src/host/library-days.js";
import { dayPack } from "../src/model/library-calendar.js";
import { dailyPageTitle } from "../src/model/schema.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const URL1 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2FG%2Fsoil-report-with-a-long-name.pdf?alt=media&token=abc";

test("Y2-2: a top-level PDF block on the day is a PDF cell with its url", () => {
  const pack = dayPack(D(2026, 12, 2), {
    exists: true,
    count: 2,
    rows: [
      { uid: "t1", string: "((t1))", text: "Coffee first" },
      { uid: "p1", string: "((p1))", text: "{{[[pdf]]: https://x.test/a.pdf}}", pdf: `{{[[pdf]]: ${URL1}}}` },
    ],
  });
  const blocks = pack.sections.find((s) => s.id === "blocks");
  assert.equal(blocks.items[0].kind, "block");
  const pdf = blocks.items[1];
  assert.equal(pdf.kind, "pdf");
  assert.equal(pdf.string, "((p1))");
  assert.equal(pdf.url, URL1, "the whole url, not the shortened first line");
  assert.equal(pdf.uid, "p1");
});

test("Y2-2: PDF blocks nested on the daily page are listed as PDF cells, once", () => {
  const pack = dayPack(D(2026, 12, 2), {
    exists: true,
    count: 1,
    rows: [{ uid: "p1", string: "((p1))", text: "{{pdf: https://x.test/a.pdf}}", pdf: "{{pdf: https://x.test/a.pdf}}" }],
    pdfs: [
      { uid: "p1", string: "{{pdf: https://x.test/a.pdf}}" },
      { uid: "n1", string: "{{[[pdf]]: https://x.test/nested.pdf}}" },
    ],
  });
  const nested = pack.sections.find((s) => s.id === "pdfs");
  assert.ok(nested, "a section for the nested PDFs");
  assert.deepEqual(nested.items.map((c) => [c.string, c.kind, c.url]), [["((n1))", "pdf", "https://x.test/nested.pdf"]]);
});

test("Y2-2: the month read keeps a PDF row's whole string and reads nested PDFs once per month", async () => {
  const title = dailyPageTitle(D(2026, 12, 2));
  const pages = new Map([[title, { ":block/uid": "12-02-2026", ":node/title": title, ":block/children": [
    { ":block/uid": "p1", ":block/string": `{{[[pdf]]: ${URL1}}}`, ":block/order": 0 },
    { ":block/uid": "t1", ":block/string": "Notes", ":block/order": 1 },
  ] }]]);
  const asked = [];
  const reader = createLibraryDays({
    pullMany: (_p, eids) => eids.map((e) => pages.get(e[1]) || null),
    pull: () => null,
    q: () => [],
    pdfs: (titles) => {
      asked.push(titles.length);
      return [[title, "n1", "{{[[pdf]]: https://x.test/nested.pdf}}"], [title, "p1", `{{[[pdf]]: ${URL1}}}`], [title, "x9", "a pdf mention"]];
    },
    budget: () => null,
    pagesOff: () => true,
  });
  const m = await reader.readMonth(2026, 11);
  assert.deepEqual(asked, [31], "one nested read for the month's daily pages");
  const day = m.days[2];
  assert.equal(day.rows[0].pdf, `{{[[pdf]]: ${URL1}}}`);
  assert.equal(day.rows[1].pdf, undefined);
  assert.deepEqual(day.pdfs.map((p) => p.uid), ["n1"], "only nested PDF macros; top-level ones are rows already");
  const pack = dayPack(D(2026, 12, 2), day);
  assert.equal(pack.sections.find((s) => s.id === "blocks").items[0].kind, "pdf");
  assert.equal(pack.sections.find((s) => s.id === "pdfs").items[0].url, "https://x.test/nested.pdf");
});

test("Y2-2: the Roam reader asks the nested PDF query with the titles", () => {
  const seen = [];
  const host = { q: (query, ...inputs) => { seen.push([query, inputs]); return []; }, api: { data: {} } };
  const reader = roamLibraryDays(host, { budget: () => null, pagesOff: () => true });
  return reader.readMonth(2026, 11).then(() => {
    const hit = seen.find(([query]) => query === DAY_PDF_Q);
    assert.ok(hit, "the nested PDF query ran");
    assert.equal(hit[1][0].length, 31);
  });
});
