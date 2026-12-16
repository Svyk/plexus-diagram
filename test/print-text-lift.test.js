// MN-12 item 4: a text sheet record gets the lift's original hook. The lift dialog rebuilds the printed sheet from the
// record and the text today (ctx.textSource), leaves changed blocks out and names them; with no text source it stops
// without writing.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { layoutText, monoMeasure, textRecordFields } from "../src/model/print-text.js";
import { openLift } from "../src/view/lift-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const measure = monoMeasure(0.5);
const BLOCKS = [
  { id: "blk01", text: "Suspension bridges hang their deck from cables draped over towers.", kind: "p" },
  { id: "blk02", text: "The cables are anchored in the ground at both ends of the span.", kind: "p" },
];

async function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 0, y: 0, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const plan = layoutText({ title: "Bridges", blocks: BLOCKS, layout: {}, measure });
  const fields = textRecordFields(plan, 0, { source: { kind: "page", uid: "pg1", title: "Bridges" }, title: "Bridges", measure });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 77, kind: "text", paper: "letter", w: plan.sheets[0].w, h: plan.sheets[0].h, made: 1, ...fields })] });
  return { host, session, rec: sheetsOnBoard(host, "b1")[0] };
}

function run(env, stub, over = {}) {
  const rasters = [];
  const lift = openLift({
    doc: stub.document,
    win: stub.window,
    host: env.host,
    kind: "board",
    targetUid: "b1",
    photo: { size: 1, type: "image/jpeg" },
    session: env.session,
    board: () => env.session.board,
    rects: () => new Map(),
    decode: async () => ({ width: 40, height: 52, data: new Uint8ClampedArray(40 * 52 * 4) }),
    raster: async (svg, w, h) => { rasters.push(svg); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    lift: async (_photo, opts) => {
      await opts.renderOriginal(40, 52, { sheetId: 77, codeOk: true, marked: true, corners: [] });
      return { ok: false, reason: "no-page" };
    },
    keepPhotos: false,
    mount: (el) => stub.document.body.append(el),
    ...over,
  });
  return { lift, rasters };
}

test("the lift draws a text sheet's original from its record and today's text, and names the changed blocks", async () => {
  const env = await setup();
  assert.equal(env.rec.kind, "text");
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const before = env.host.stats.writes;
    const asked = [];
    const { lift, rasters } = run(env, stub, {
      textSource: async (record) => {
        asked.push(record.uid);
        return { title: "Bridges", blocks: [BLOCKS[0], { ...BLOCKS[1], text: `${BLOCKS[1].text} Edited.` }] };
      },
    });
    await lift.ready;
    assert.deepEqual(asked, [env.rec.uid]);
    assert.equal(rasters.length, 1);
    assert.ok(rasters[0].includes("Suspension bridges"), "unchanged block drawn");
    assert.ok(!rasters[0].includes("anchored"), "changed block left out");
    assert.deepEqual(lift.state.changedBlocks, ["blk02"]);
    assert.equal(env.host.stats.writes, before, "nothing written");
    lift.close();
  } finally { restore(); }
});

test("with no text source a text sheet stops with an error and writes nothing", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const before = env.host.stats.writes;
    const { lift, rasters } = run(env, stub);
    await lift.ready;
    assert.equal(rasters.length, 0);
    assert.ok(lift.state.error, "an error is shown");
    assert.equal(env.host.stats.writes, before);
    lift.close();
  } finally { restore(); }
});
