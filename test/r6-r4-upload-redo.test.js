// R6 R4: redo of an upload whose undo kept a page must not create that page again.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

function setup(boardUid) {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: boardUid, props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession(boardUid, { host, linkDelay: 0 });
  const creates = { n: 0 };
  const make = fake.api.data.page.create;
  fake.api.data.page.create = (arg) => { creates.n += 1; return make(arg); };
  return { fake, host, session, creates };
}

const row = { pdf: true, title: "Scratch PDF", newPage: true, url: "https://f/scratch.pdf", x: 0, y: 0 };

test("R4: redo after an undo that kept the page puts the card back without making the page again", async () => {
  const { fake, host, session, creates } = setup("r4a");
  const ids = await session.addUploadCards([row]);
  await fake.flush();
  assert.equal(ids.length, 1);
  const pageUid = host.pullPage("Scratch PDF")[":block/uid"];
  await fake.api.data.block.create({ location: { "parent-uid": pageUid, order: "last" }, block: { uid: "hlr4a0001", string: "a highlight" } });
  await fake.flush();

  await session.undo();
  await fake.flush();
  assert.equal(fake.has(ids[0]), false, "the card goes");
  assert.ok(host.pullPage("Scratch PDF"), "the page stays");
  assert.ok(fake.has("hlr4a0001"), "with its highlight");

  const pagesBefore = creates.n;
  await session.redo();
  await fake.flush();
  assert.equal(host.pullPage("Scratch PDF")[":block/uid"], pageUid, "same page");
  assert.equal(creates.n, pagesBefore, "no page create on redo");
  assert.ok(fake.has(ids[0]), "the card is back");
  const kids = host.pullPage("Scratch PDF")[":block/children"] || [];
  assert.ok(kids.some((k) => String(k[":block/string"] || "").includes("{{[[pdf]]")), "the pdf block is on the kept page");
  assert.ok(fake.has("hlr4a0001"), "the highlight is still there");

  await session.undo();
  await fake.flush();
  assert.equal(fake.has(ids[0]), false, "a second undo removes the card");
  assert.ok(host.pullPage("Scratch PDF"), "and keeps the page again");
  session.release?.();
});

test("R4: redo after an undo that deleted the page makes the page again", async () => {
  const { fake, host, session, creates } = setup("r4b");
  const ids = await session.addUploadCards([row]);
  await fake.flush();
  await session.undo();
  await fake.flush();
  assert.equal(host.pullPage("Scratch PDF"), null, "the empty page goes");
  assert.equal(fake.has(ids[0]), false);

  const pagesBefore = creates.n;
  await session.redo();
  await fake.flush();
  assert.equal(creates.n, pagesBefore + 1, "the page op runs");
  assert.ok(host.pullPage("Scratch PDF"), "the page is created again");
  assert.ok(fake.has(ids[0]), "the card is back");
  session.release?.();
});
