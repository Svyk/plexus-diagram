// Poster P7 item 3: Find the cited paper. The highlight's citation marker ([12], (Smith 2020), a superscript) or the
// reference itself, resolved against the PDF's reference list (its last pages), then the library first (a PDF or page
// already in the graph), then the DOI or URL as a web card. Not resolved: the reference and "Not found: search the
// library". The card sits beside the highlight with an arrow from it. Nothing is summarised and nothing is sent to AI.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import {
  NOT_FOUND, bestLibraryHit, citationMarkers, findCards, libraryScore, pageLines, parseReferences, referenceFields, resolveCitations, textSpans,
} from "../src/model/hl-actions.js";
import { createHlRunner } from "../src/view/hl-actions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { tick } from "./fixtures/own-clock.js";

afterEach(() => resetSessions());

test("markers: numbers, ranges, author and year, superscripts; a highlight that is a reference is one ref", () => {
  assert.deepEqual(citationMarkers("as shown before [12] and [3, 5-6]."), [{ kind: "num", n: 12 }, { kind: "num", n: 3 }, { kind: "num", n: 5 }, { kind: "num", n: 6 }]);
  assert.deepEqual(citationMarkers("Prior work (Smith et al. 2020; Jones 2019a) found"), [{ kind: "author", author: "Smith", year: "2020", suffix: "" }, { kind: "author", author: "Jones", year: "2019", suffix: "a" }]);
  assert.deepEqual(citationMarkers("reduced spore counts²³ in dry plants"), [{ kind: "num", n: 23, sup: true }]);
  assert.deepEqual(citationMarkers("reduced spore counts in dry plants12."), [{ kind: "num", n: 12, sup: true }]);
  assert.deepEqual(citationMarkers("Table 2 (2020) shows nothing"), []);
  const self = citationMarkers("Smith, J., Doe, A. (2020). Spores in powder. J. Food Prot. 83, 1-10. https://doi.org/10.4315/JFP-19-123");
  assert.equal(self.length, 1);
  assert.equal(self[0].kind, "ref");
});

test("reference lists: numbered and author-year entries, wrapped lines joined, fields read", () => {
  const num = parseReferences(["Body text", "References", "[1] A. Author, B. Other, Title of the first paper here, J. X 2019.", "[2] C. Cee, Second paper about spores in", "dry powder, Food Res. 2020. doi:10.1016/j.foodres.2020.1", "[3] D. Dee. Third thing entirely new. 2001."]);
  assert.deepEqual(num.map((r) => [r.n, r.author, r.year]), [[1, "Author", "2019"], [2, "Cee", "2020"], [3, "Dee", "2001"]]);
  assert.equal(num[1].doi, "10.1016/j.foodres.2020.1");
  assert.equal(num[1].title, "Second paper about spores in dry powder");
  const ay = parseReferences(["References", "Jones, A. (2019a). Cronobacter in powder.", "Food Microbiol. 12, 3-4.", "Smith, J., & Wesson, D. (2020). A study of", "survival on dry surfaces. J. Food Prot. 1-2.", "Smith, J. (2020b). Other work on things."]);
  assert.deepEqual(ay.map((r) => [r.author, r.year, r.suffix]), [["Jones", "2019", "a"], ["Smith", "2020", ""], ["Smith", "2020", "b"]]);
  assert.equal(ay[1].title, "A study of survival on dry surfaces");
  assert.equal(ay[2].title, "Other work on things");
  assert.equal(resolveCitations(citationMarkers("(Smith et al. 2020)"), ay)[0], ay[1]);
  assert.equal(resolveCitations(citationMarkers("(Smith 2020b)"), ay)[0], ay[2]);
  assert.equal(resolveCitations(citationMarkers("as in [2]"), num)[0], num[1]);
  assert.deepEqual(resolveCitations(citationMarkers("as in [9]"), num), []);
  assert.equal(referenceFields("Smith, J. (2020). Spores. J. 1. https://example.org/paper.").url, "https://example.org/paper");
});

test("the library match needs the author and year, or the title; a DOI in a title wins", () => {
  const ref = referenceFields("Smith, J., & Wesson, D. (2020). A study of survival on dry surfaces. J. Food Prot. 1-2.");
  assert.ok(libraryScore(ref, "Smith 2020 - A study of survival on dry surfaces") > 7);
  assert.ok(libraryScore(ref, "Smith 2019 shopping list") < 3.4);
  assert.equal(libraryScore({ ...ref, doi: "10.1/abc" }, "paper 10.1/ABC.pdf"), 10);
  const rows = [{ kind: "page", uid: "p1", title: "Groceries" }, { kind: "pdf", uid: "self", title: "Smith 2020 A study of survival on dry surfaces" }, { kind: "pdf", uid: "x1", title: "Smith 2020 survival dry surfaces study.pdf" }];
  assert.equal(bestLibraryHit(ref, rows, { skip: "self" })?.uid, "x1", "the PDF being read is not its own citation");
  assert.equal(bestLibraryHit(ref, [{ kind: "page", uid: "p1", title: "Groceries" }]), null);
});

test("cards: the library item, else the DOI as a web card, else Not found with a title search; no summary", () => {
  const ref = referenceFields("[4] C. Cee, Second paper about spores in dry powder, Food Res. 2020. doi:10.1016/j.foodres.2020.1", 4);
  const plain = referenceFields("[5] D. Dee. Third thing entirely new. 2001.", 5);
  const cards = findCards([{ ref, hit: { kind: "pdf", uid: "pdfB" } }, { ref, hit: null }, { ref: plain, hit: null }]);
  assert.equal(cards[0].string, "((pdfB))");
  assert.equal(cards[1].string, "[Second paper about spores in dry powder](https://doi.org/10.1016/j.foodres.2020.1)");
  assert.equal(cards[2].children[0].string, NOT_FOUND);
  assert.match(cards[2].children[1].string, /^\[Search for this title\]\(https:\/\/scholar\.google\.com\/scholar\?q=Third/);
  const page = findCards([{ ref, hit: { kind: "page", uid: "pg", title: "Cee 2020" } }]);
  assert.equal(page[0].string, "[[Cee 2020]]");
  const lost = findCards([], [{ kind: "num", n: 7 }]);
  assert.equal(lost[0].children[0].string, NOT_FOUND);
  assert.match(lost[0].string, /7/);
  for (const c of [...cards, ...page, ...lost]) assert.ok(!(c.children || []).some((k) => /summary/i.test(k.string)));
});

// A pdf.js page: one text item per line, top-left y given in points (page 600 x 800).
function pageOf(lines) {
  const H = 800;
  return { width: 600, height: H, items: lines.map((str, i) => ({ str, width: str.length * 5, height: 10, transform: [10, 0, 0, 10, 50, H - (50 + i * 14) - 10] })) };
}

test("page text: spans and lines read top to bottom", () => {
  const lines = pageLines(textSpans(pageOf(["References", "[1] A. Author, B. Other, Title one here, J. X 2019."])));
  assert.deepEqual(lines.map((l) => l.text), ["References", "[1] A. Author, B. Other, Title one here, J. X 2019."]);
});

async function board() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2, hlRules: [{ color: "green", action: "find-cited" }] } }, children: [{ uid: "card1", string: "((hl1))", props: { plexus: { x: 0, y: 0, w: 200, h: 80 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.ready;
  return { fake, host, session };
}

const HL = (text) => ({ ":pdf-highlight": { position: { boundingRect: { x1: 10, y1: 10, x2: 90, y2: 20, width: 100, height: 100, pageNumber: 1 }, rects: [] }, content: { text } } });

function runner(session, { text, library = [], toasts = [], pages = 10 }) {
  const asked = [];
  const read = [];
  const r = createHlRunner({
    session,
    host: { blockProps: () => ({ props: HL(text), string: "x #h/green", pageTitle: "Paper" }), pullTree: () => [] },
    toast: (m) => toasts.push(m),
    rules: () => session.hlRules(),
    pageCount: async () => pages,
    pageText: async (_pdf, n) => {
      read.push(n);
      return n === pages ? pageOf(["References", "[1] A. Author, B. Other, Title of the first paper here, J. X 2019.", "[2] C. Cee, Second paper about spores in dry powder, Food Res. 2020. doi:10.1016/j.foodres.2020.1", "[3] D. Dee. Third thing entirely new. 2001."]) : pageOf(["Body text of the paper."]);
    },
    pdfOf: () => "pdfA",
    anchorOf: () => "card1",
    place: () => ({ x: 400, y: 0 }),
    libraryRows: () => library,
    titleOf: () => "Paper",
    ai: { ready: () => true, model: () => "m", ask: async (q) => { asked.push(q); return { ok: true, text: "x" }; } },
  });
  return { r, asked, read, toasts };
}

const flat = (host, uid) => {
  const out = [];
  const walk = (nodes) => { for (const n of nodes || []) { out.push({ uid: n.uid, string: n.string, plexus: host.pullProps(n.uid)?.plexus || null }); walk(n.children); } };
  walk(host.pullTree(uid, 4, 400));
  return out;
};
const resultCards = (host) => flat(host, "b1").filter((k) => k.plexus?.hlAct && k.plexus.type !== "edge" && !k.plexus.from);
const edges = (host) => flat(host, "b1").filter((k) => k.plexus?.hlAct && (k.plexus.type === "edge" || k.plexus.from));

test("end to end: [2] resolves from the last pages, the DOI becomes a web card beside the highlight, linked by an arrow", async () => {
  const { host, session } = await board();
  const { r, asked, read } = runner(session, { text: "Spores survive drying for months [2]." });
  const [res] = await r.run([{ uid: "hl1", color: "green", pdfUid: "pdfA" }]);
  assert.equal(res.status, "done");
  assert.deepEqual(asked, [], "Find sends nothing to Ask AI");
  assert.ok(read.every((n) => n >= 5), "only the last pages are read");
  for (let i = 0; i < 20; i += 1) await tick(2);
  const cards = resultCards(host);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].string, "[Second paper about spores in dry powder](https://doi.org/10.1016/j.foodres.2020.1)");
  assert.deepEqual(cards[0].plexus.hlAct, { uid: "hl1", action: "find-cited" });
  const arrow = edges(host).find((e) => e.plexus.hlAct.uid === "hl1");
  assert.ok(arrow, "an arrow from the highlight's card");
  assert.match(arrow.string, /card1|\(\(/);
});

test("end to end: the library comes first; an unresolved marker still gets a linked Not found card", async () => {
  {
    const { host, session } = await board();
    const { r } = runner(session, { text: "as in [2].", library: [{ kind: "pdf", uid: "pdfB", title: "Cee 2020 Second paper about spores in dry powder.pdf" }] });
    await r.run([{ uid: "hl1", color: "green" }]);
    for (let i = 0; i < 20; i += 1) await tick(2);
    assert.equal(resultCards(host)[0]?.string, "((pdfB))");
  }
  resetSessions();
  {
    const { host, session } = await board();
    const { r } = runner(session, { text: "as in [9]." });
    await r.run([{ uid: "hl1", color: "green" }]);
    for (let i = 0; i < 20; i += 1) await tick(2);
    const cards = resultCards(host);
    assert.equal(cards.length, 1);
    assert.match(cards[0].string, /9/);
    const kids = host.pullTree(cards[0].uid, 1, 10) || [];
    assert.equal(kids[0]?.string, NOT_FOUND);
    assert.ok(edges(host).some((e) => e.plexus.hlAct.uid === "hl1"));
  }
});

test("a highlight with no marker makes no card and says so quietly", async () => {
  const { host, session } = await board();
  const toasts = [];
  const { r } = runner(session, { text: "Spores survive drying for months.", toasts });
  const before = host.stats.writes;
  const [res] = await r.run([{ uid: "hl1", color: "green" }]);
  assert.equal(res.status, "failed");
  assert.equal(host.stats.writes, before);
  assert.deepEqual(toasts, ["No citation marker in that highlight"]);
});
