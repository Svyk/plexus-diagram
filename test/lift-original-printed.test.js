// F2-6 (live 4c): the lift's original drew every card inside the sheet's rectangle, including cards made after the
// print (the dropped photo itself, a note): on paper they were not there, so the printed paper around them read as ink.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { openLift } from "../src/view/lift-dialog.js";
import { shouldWarnLineUp } from "../src/model/lift-apply.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const made = new Date(2026, 11, 14, 9).getTime();
const SHEET = { w: 215.9, h: 279.4 };

async function run({ createdAt, extra = {}, status = null }) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "card1", string: "printed card", props: { plexus: { x: 150, y: 200, w: 60, h: 40 } } },
    { uid: "late1", string: "made after the print", props: { plexus: { x: 40, y: 60, w: 60, h: 40 } } },
  ] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const rect = { x: 0, y: 0, w: SHEET.w, h: SHEET.h };
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 11, kind: "board", rect, paper: "letter", w: SHEET.w, h: SHEET.h, made, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  assert.equal(sheetsOnBoard(host, "b1").length, 1);
  const svgs = [];
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const lift = openLift({
      doc: stub.document, win: stub.window, host, kind: "board", targetUid: "b1", photo: { size: 1, type: "image/jpeg" }, session,
      board: () => session.board,
      rects: () => new Map([...session.board.items.values()].map((i) => [i.uid, { x: i.x, y: i.y, w: i.w, h: i.h }])),
      blockText: (uid) => host.blockString?.(uid) || "",
      createdAt,
      decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(400 * 520 * 4) }),
      raster: async (svg, w, h) => { svgs.push(svg); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
      lift: async (_photo, opts) => {
        const info = { sheetId: 11, codeOk: true, codeGuess: false, marked: true, corners: [] };
        await opts.renderOriginal(40, 52, info);
        return { ok: true, reason: "", marked: true, codeOk: true, sheetId: 11, sheet: SHEET, corners: [], H: [2, 0, 0, 0, 2, 0, 0, 0, 1], strokes: [], highlights: [], ...extra };
      },
      keepPhotos: false, mount: (el) => stub.document.body.append(el), now: () => made,
    });
    await lift.ready;
    if (status) status.text = lift.el.textContent;
    lift.close();
  } finally { restore(); }
  return svgs.join("\n");
}

test("a card made after the sheet printed is not drawn in the lift's original", async () => {
  const asked = [];
  const svg = await run({ createdAt: (uids) => { asked.push(...uids); return new Map([["card1", made - 60000], ["late1", made + 5000]]); } });
  assert.match(svg, /<rect x="150" y="200" width="60" height="40"/, "the printed card");
  assert.doesNotMatch(svg, /<rect x="40" y="60" width="60" height="40"/, "the later card");
  assert.ok(asked.includes("card1") && asked.includes("late1"), "one read for the cards in the sheet's rectangle");
});

test("without create times every card in the rectangle is drawn, as before", async () => {
  const svg = await run({ createdAt: () => new Map() });
  assert.match(svg, /<rect x="150" y="200" width="60" height="40"/, "the printed card");
  assert.match(svg, /<rect x="40" y="60" width="60" height="40"/);
});

// Live: a clean photo of a sparse board sheet (four small cards) lifted 0 marks and still warned; the core's residual
// was 0.81 (limit 0.45) and its sharpness 0.87 (limit 0.6), though all four marks and the code were read.
const sparseClean = { reason: "not-lined-up", sparse: true, marked: true, markScore: 1, codeOk: true, suspect: false };

test("a sparse sheet held by all four marks and a read code does not warn that it did not line up", async () => {
  assert.equal(shouldWarnLineUp(sparseClean), false);
  assert.equal(shouldWarnLineUp({ ...sparseClean, sparse: false }), true, "a dense sheet's residual still warns");
  assert.equal(shouldWarnLineUp({ ...sparseClean, codeOk: false }), true);
  assert.equal(shouldWarnLineUp({ ...sparseClean, markScore: 0.75 }), true);
  assert.equal(shouldWarnLineUp({ ...sparseClean, marked: false }), true);
  assert.equal(shouldWarnLineUp({ ...sparseClean, reason: "" }), false);
  const quiet = {};
  await run({ createdAt: () => new Map(), extra: sparseClean, status: quiet });
  assert.doesNotMatch(quiet.text, /did not line up/);
  const loud = {};
  await run({ createdAt: () => new Map(), extra: { ...sparseClean, sparse: false }, status: loud });
  assert.match(loud.text, /did not line up well/);
});
