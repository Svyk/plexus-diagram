// R3-2: undo of a big upload deletes a PDF page it created only while the page holds nothing but the insert's blocks.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

test("R3-2: a new PDF page that gained a highlight after the upload survives the undo; the empty ones go", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b2", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("b2", { host, linkDelay: 0 });
  const rows = Array.from({ length: 16 }, (_, i) => ({ pdf: true, title: `Paper ${i}`, newPage: true, url: `https://f/${i}.pdf`, x: i * 300, y: 0 }));
  const ids = await session.addUploadCards(rows);
  await fake.flush();
  assert.equal(ids.length, 16);
  const marked = host.pullPage("Paper 3")[":block/uid"];
  // A highlight made on the PDF's page (another window, another device): a page-level block this undo never wrote.
  await fake.api.data.block.create({ location: { "parent-uid": marked, order: "last" }, block: { uid: "hl000001", string: "a highlight" } });
  await fake.flush();
  await session.undo();
  await fake.flush();
  for (const id of ids) assert.equal(fake.has(id), false, `one undo removes card ${id}`);
  assert.ok(host.pullPage("Paper 3"), "the page with a highlight stays");
  assert.ok(fake.has("hl000001"), "and so does the highlight");
  assert.equal(host.pullPage("Paper 4"), null, "an untouched new page goes");
  assert.equal(host.pullPage("Paper 0"), null);
  session.release?.();
});

// Q3: live, 14 PDFs (42 writes) stayed under the native chunk, so Roam's own undo ran: it deleted the highlighted page
// with its highlight and left the first new page behind. An insert that makes pages now always takes the custom entry.
test("Q3: a small upload that made pages also keeps a highlighted page on undo, and removes the others", async () => {
  for (const count of [2, 14]) {
    const fake = createFakeRoam();
    fake.trackUndo = true;
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
    fake.seedBoard({ uid: "b3", props: { plexus: { v: 2 } }, children: [] });
    const session = acquireSession("b3", { host, linkDelay: 0 });
    const rows = Array.from({ length: count }, (_, i) => ({ pdf: true, title: `Small ${i}`, newPage: true, url: `https://f/${i}.pdf`, x: i * 300, y: 0 }));
    const ids = await session.addUploadCards(rows);
    await fake.flush();
    const marked = host.pullPage("Small 1")[":block/uid"];
    await fake.api.data.block.create({ location: { "parent-uid": marked, order: "last" }, block: { uid: `hlq3${count}0000`.slice(0, 9), string: "a highlight" } });
    await fake.flush();
    await session.undo();
    await fake.flush();
    for (const id of ids) assert.equal(fake.has(id), false, `${count}: one undo removes card ${id}`);
    assert.ok(host.pullPage("Small 1"), `${count}: the page with a highlight stays`);
    assert.ok(fake.has(`hlq3${count}0000`.slice(0, 9)), `${count}: and so does the highlight`);
    assert.equal(host.pullPage("Small 0"), null, `${count}: an untouched new page goes`);
    session.release?.();
    resetSessions();
  }
});
