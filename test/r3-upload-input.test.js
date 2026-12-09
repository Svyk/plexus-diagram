// R3-11: the hidden upload file input does not outlive its pick: it goes when the view is disposed, and on the
// window's next focus when the browser has no `cancel` event (the dialog closed with no files).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetSessions } from "../src/session.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

afterEach(() => resetSessions());

const inputs = (m) => m.stub.document.body.querySelectorAll(".pxd-upload-input").length;
const mount = () => mountM1({ host: { uploadFile: () => Promise.resolve("https://f/x") }, session: { addUploadCards: () => Promise.resolve([]) } });

test("R3-11: a view disposed with the file dialog open leaves no input behind", () => {
  const m = mount();
  m.openCanvasMenu(700, 450);
  m.pick("upload-files");
  assert.equal(inputs(m), 1);
  m.view.dispose();
  const left = inputs(m);
  m.restore();
  assert.equal(left, 0);
});

test("R3-11: with no cancel event, the input goes after the window gets focus back; a second pick never stacks two", async () => {
  const m = mount();
  try {
    m.openCanvasMenu(700, 450);
    m.pick("upload-files");
    m.openCanvasMenu(700, 450);
    m.pick("upload-files");
    assert.equal(inputs(m), 1, "a new pick replaces the old input");
    m.stub.dispatch(m.stub.document.defaultView, "focus", {});
    await m.settle(2);
    assert.equal(inputs(m), 1, "a change may still come just after the focus");
    // The grace is a real timer (about a second): wait for it, with a generous bound that ends early.
    for (let i = 0; i < 100 && inputs(m); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(inputs(m), 0, "the dialog closed with nothing picked");
  } finally { m.done(); }
});
