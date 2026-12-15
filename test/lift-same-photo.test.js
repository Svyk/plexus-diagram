// F2-4 (live 4e): the same photo lifted a second time wrote its marks again and kept a second photo. The print record
// now keeps the photo's keys (SHA-256 of its bytes, or the URL of a picture already in the graph) with `lifted`, in the
// same undo step, and the same photo again offers nothing while what it lifted stands.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { openLift } from "../src/view/lift-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const made = new Date(2026, 11, 14, 9).getTime();
const PAPER = { x: 0, y: 0, w: 215.9, h: 279.4 };
const SHEET = { w: 215.9, h: 279.4 };
const H = [2, 0, 0, 0, 2, 0, 0, 0, 1];
const stroke = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color: "#202020" });

// A photo as the board hands it over: a Blob with bytes.
const photoOf = (text) => new Blob([text], { type: "image/jpeg" });

async function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 150, y: 200, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 11, kind: "board", rect: PAPER, paper: "letter", w: SHEET.w, h: SHEET.h, made, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  const uploads = [];
  host.uploadFile = async (file) => { uploads.push(file); return `https://files.example/${uploads.length}.jpg`; };
  return { fake, host, session, uploads, rec: () => sheetsOnBoard(host, "b1")[0] };
}

// The lift reads `strokes`; a re-photo with slightly different ink (the noise live saw) gives a different stroke, so the
// fingerprints alone would not match.
const liftWith = (strokes) => async (_photo, opts) => {
  await opts.renderOriginal(40, 52, { sheetId: 11, codeOk: true, codeGuess: false, marked: true, corners: [] });
  return { ok: true, reason: "", marked: true, codeOk: true, sheetId: 11, sheet: SHEET, corners: [], H, strokes, highlights: [] };
};

function start(env, stub, over) {
  return openLift({
    doc: stub.document, win: stub.window, host: env.host, kind: "board", targetUid: "b1", session: env.session,
    board: () => env.session.board,
    rects: () => new Map([...env.session.board.items.values()].map((i) => [i.uid, { x: i.x, y: i.y, w: i.w, h: i.h }])),
    blockText: (uid) => env.host.blockString?.(uid) || "",
    decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(400 * 520 * 4) }),
    raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    mount: (el) => stub.document.body.append(el), now: () => made,
    ...over,
  });
}

const kept = (env) => (env.host.outlineKids([env.rec().uid]).get(env.rec().uid) || []).filter((k) => /Lifted photo/.test(k.string));

test("the same photo lifted again offers nothing and keeps no second photo", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const first = start(env, stub, { photo: photoOf("photo one"), lift: liftWith([stroke(10, 10, 20, 12)]) });
    await first.ready;
    await first.apply();
    assert.equal(env.uploads.length, 1);
    assert.equal(kept(env).length, 1);
    const photos = env.rec().photos;
    assert.equal(photos.length, 1);
    assert.match(photos[0], /^sha256:[0-9a-f]{64}$/);

    // The re-photo's ink reads a little differently (no fingerprint match), but it is the same file.
    const again = start(env, stub, { photo: photoOf("photo one"), lift: liftWith([stroke(60, 80, 75, 81)]) });
    await again.ready;
    assert.equal(again.state.plan.ink.length, 0);
    assert.equal(again.el.querySelector(".pxd-lift-dialog__apply").disabled, true);
    assert.match(again.el.textContent, /lifted onto this sheet before/);
    assert.equal(await again.apply(), null);
    again.close();
    assert.equal(env.uploads.length, 1, "no second upload");
    assert.equal(kept(env).length, 1, "no second kept photo");
    assert.equal([...env.session.board.items.values()].filter((i) => i.ink).length, 1);
  } finally { restore(); }
});

test("an image card's picture is matched by its URL", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const url = "https://files.example/card.jpg";
    const first = start(env, stub, { photo: photoOf("card bytes"), photoUrl: url, lift: liftWith([stroke(10, 10, 20, 12)]) });
    await first.ready;
    await first.apply();
    assert.ok(env.rec().photos.includes("url:" + url));
    const again = start(env, stub, { photo: { size: 1, type: "image/jpeg" }, photoUrl: url, lift: liftWith([stroke(60, 80, 75, 81)]) });
    await again.ready;
    assert.equal(again.state.plan.ink.length, 0);
    again.close();
  } finally { restore(); }
});

test("a new photo of the same sheet still offers its new mark", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const first = start(env, stub, { photo: photoOf("photo one"), lift: liftWith([stroke(10, 10, 20, 12)]) });
    await first.ready;
    await first.apply();
    const second = start(env, stub, { photo: photoOf("photo two"), lift: liftWith([stroke(10, 10, 20, 12), stroke(150, 10, 160, 12)]) });
    await second.ready;
    assert.equal(second.state.plan.ink.length, 1, "only the extra mark");
    assert.equal(second.state.plan.already.length, 1);
    await second.apply();
    assert.equal(env.rec().photos.length, 2, "both photos' keys");
    assert.equal(env.uploads.length, 2);
  } finally { restore(); }
});

test("the keys are written with lifted in the same undo step; with every lifted mark deleted the photo lifts again", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const first = start(env, stub, { photo: photoOf("photo one"), lift: liftWith([stroke(10, 10, 20, 12)]), keepPhotos: false });
    await first.ready;
    const writes = env.host.stats.writes;
    await first.apply();
    assert.equal(env.host.stats.lastAction.writes, env.host.stats.writes - writes, "every write in one undo step");
    assert.equal(env.host.stats.lastAction.writes, 2, "the ink item and the record's props");
    assert.equal(env.rec().photos.length, 1);
    assert.equal(env.rec().lifted.length, 0, "board ink fingerprints live on the items");
    const ink = [...env.session.board.items.values()].find((i) => i.ink);
    await env.host.deleteBlock(ink.uid);
    const again = start(env, stub, { photo: photoOf("photo one"), lift: liftWith([stroke(10, 10, 20, 12)]), keepPhotos: false });
    await again.ready;
    assert.equal(again.state.plan.ink.length, 1);
    again.close();
  } finally { restore(); }
});

// Live: a re-photo of photo1 (other bytes, same picture) offered 2 "pen marks": specks of the lifted ink that the
// redrawn original did not quite cover, 0.5 x 1 mm inside a lifted note's box.
test("a speck inside a lifted mark's box counts as lifted; a new mark does not", async () => {
  const { isLifted, fingerprintOf } = await import("../src/model/lift-apply.js");
  const existing = [fingerprintOf("note", [145.5, 125.5, 22.5, 4]), fingerprintOf("drawing", [86, 142, 48, 10])];
  assert.equal(isLifted(existing, fingerprintOf("drawing", [151, 127.5, 0.5, 1])), true, "the live speck");
  assert.equal(isLifted(existing, fingerprintOf("drawing", [131, 150, 2.5, 1.5])), true, "a speck near the edge");
  assert.equal(isLifted(existing, fingerprintOf("drawing", [10, 10, 1, 1])), false, "a dot elsewhere");
  assert.equal(isLifted(existing, fingerprintOf("underline", [90, 145, 20, 1])), false, "a new underline inside a lifted drawing");
  assert.equal(isLifted(existing, fingerprintOf("drawing", [169.5, 127, 2, 2])), false, "a speck past the slack");
});
