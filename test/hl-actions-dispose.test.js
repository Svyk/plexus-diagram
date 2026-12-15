// Poster round F1 (LA-8, CH-4): a board closed while a lift, a print or Find the cited paper is still reading pages
// builds no new clippings object (its pdf.js document would never be disposed), and the reference-list loop stops.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { readFileSync } from "node:fs";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createHlRunner } from "../src/view/hl-actions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const HL = (text) => ({ ":pdf-highlight": { position: { boundingRect: { x1: 10, y1: 10, x2: 90, y2: 20, width: 100, height: 100, pageNumber: 1 }, rects: [] }, content: { text } } });

test("Find the cited paper reads no page after the board is disposed", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2, hlRules: [{ color: "green", action: "find-cited" }] } }, children: [{ uid: "card1", string: "((hl1))", props: { plexus: { x: 0, y: 0, w: 200, h: 80 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.ready;
  const read = [];
  let runner = null;
  runner = createHlRunner({
    session,
    host: { blockProps: () => ({ props: HL("Spores survive drying [2]."), string: "x #h/green", pageTitle: "Paper" }), pullTree: () => [] },
    toast: () => {},
    rules: () => session.hlRules(),
    pageCount: async () => 40,
    pageText: async (_pdf, n) => {
      read.push(n);
      runner.dispose();
      return { width: 100, height: 100, items: [] };
    },
    pdfOf: () => "pdfA",
    anchorOf: () => "card1",
    place: () => ({ x: 0, y: 0 }),
    libraryRows: () => [],
  });
  const [res] = await runner.run([{ uid: "hl1", color: "green", pdfUid: "pdfA" }]);
  assert.equal(res.status, "gone");
  assert.equal(read.length, 1, "the loop stopped at the page that was being read when the board closed");
});

test("the board's clippings are null once it is disposed, and every caller takes null", () => {
  const view = src("src/view/board-view.js");
  assert.match(view, /const clippings = \(\) => \(disposed \? null : \(clippingsObj \|\|= createClippings\(/);
  assert.doesNotMatch(view, /clippings\(\)\.[a-zA-Z]/, "no caller assumes a clippings object");
  assert.match(view, /pageText: async \(pdfUid, n\) => \(await clippings\(\)\?\.pageText\(pdfUid, n, \{ waitMs: 15000 \}\)\) \?\? null/);
  assert.match(view, /renderImage: async \(spec, opts\) => \(await clippings\(\)\?\.renderImage\(spec, opts\)\) \?\? null/);
});
