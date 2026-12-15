// Poster P3 item 5: the dialogs are a lazy piece, a board open does no print work, and Print waits for the content.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { PIECES } from "../scripts/pieces.mjs";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { worldRects } from "../src/model/board.js";
import { openPosterDialog } from "../src/view/print-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

test("the print dialogs travel as a lazy piece, not in the start code", () => {
  assert.deepEqual(PIECES.print, ["src/view/print-dialog.js"]);
  const built = readFileSync(new URL("../deploy/extension.js", import.meta.url), "utf8");
  // strings only the dialog has: deflated inside the piece, so absent from the plain text
  assert.ok(built.includes("print:{"), "the piece table has the print piece");
  assert.ok(!built.includes("Nothing to print") && !built.includes("Open the PDF once, then print it"));
  assert.ok(!built.includes("pxd-lift-marks"), "the marks are not start code");
});

const open = () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 0, y: 0, w: 240, h: 100 } } }, { uid: "pic1", string: "![a](https://x/a.png)", props: { plexus: { x: 0, y: 200, w: 240, h: 100 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
};

test("Print waits until the pictures are loaded", async () => {
  const env = open();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    let release = null;
    const printed = [];
    const dialog = openPosterDialog({
      doc: stub.document,
      host: env.host,
      boardUid: "b1",
      board: env.session.board,
      rects: worldRects(env.session.board),
      imageHrefs: () => new Promise((resolve) => { release = resolve; }),
      write: async () => ({ ok: true }),
      print: async (_doc, html) => { printed.push(html); return true; },
    });
    const button = dialog.el.querySelector(".pxd-print-dialog__print");
    assert.equal(button.disabled, true);
    assert.equal(await dialog.print(), false);
    release(new Map());
    await dialog.ready;
    assert.equal(button.disabled, false);
    assert.equal(await dialog.print(), true);
    assert.equal(printed.length, 1);
  } finally { restore(); }
});
