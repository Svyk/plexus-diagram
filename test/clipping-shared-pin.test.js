// Poster round F1: a clipping never reuses an old {{[[plexus-region]]}} pin it cannot draw (CH-2), and reshaping one
// clipping leaves a pin that other blocks refer to as it is: the card gets a pin of its own (CH-3).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { clippingOfString } from "../src/model/clipping.js";
import { parseRegion } from "../src/model/regions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const pin = { pdfUid: "pdf1", page: 6, frac: [0.1, 0.2, 0.3, 0.1], caption: "Osmotic water flow" };
const pageSize = { w: 600, h: 800 };

function setup({ legacy = false } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "hlcard", string: "((hl0000001))", props: { plexus: { x: 0, y: 400, w: 280, h: 120 } } }] });
  const old = legacy ? [{ uid: "oldbox", string: "{{[[plexus-regions]]}}", open: false, children: [{ uid: "oldpin", string: "{{[[plexus-region]]: k=pdf d=pdf1 pg=6 f=0.1,0.2,0.3,0.1}} Osmotic water flow" }] }] : [];
  fake.seedPage({ uid: "page1", title: "Lab", children: [{ uid: "pdf1", string: "{{[[pdf]]: http://x/y.pdf}}", children: old }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}

test("CH-2: a clipping over an old-format pin gets a pin it can draw", async () => {
  const { fake, session } = setup({ legacy: true });
  const made = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  assert.equal(made.ok, true);
  assert.notEqual(made.pinUid, "oldpin");
  assert.ok(clippingOfString(fake.block(made.pinUid).string), "the card's pin is a clipping");
  assert.equal(fake.block(made.uid).string, `((${made.pinUid}))`);
  const shown = await session.showAsClipping("hlcard", { hlUid: "hl0000001", pin });
  assert.notEqual(shown.pinUid, "oldpin");
  assert.ok(clippingOfString(fake.block(shown.pinUid).string));
  assert.equal(fake.block("oldpin").string, "{{[[plexus-region]]: k=pdf d=pdf1 pg=6 f=0.1,0.2,0.3,0.1}} Osmotic water flow", "the old pin is untouched");
});

