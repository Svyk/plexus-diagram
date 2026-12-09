// R3-5: a text upload reads only a slice of the file and says when it was cut; a pick past 20 files says how many
// were left out.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { UPLOAD_TEXT_MAX, readUploadText } from "../src/model/upload-plan.js";
import { resetSessions } from "../src/session.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

afterEach(() => resetSessions());

const file = (name, type, body = "x") => new File([body], name, { type });

// A file whose whole-file read is refused: only a slice may be read.
function bigFile(name, chars) {
  const real = file(name, "text/plain", "a".repeat(chars));
  return {
    name, type: "text/plain", size: real.size,
    text: () => { throw new Error("read the whole file"); },
    slice: (a, b) => real.slice(a, b),
  };
}

test("R3-5 model: a long file is read as a slice and reported cut; a short one is read whole", async () => {
  const big = await readUploadText(bigFile("log.txt", 5_000_000));
  assert.equal(big.cut, true);
  assert.ok(big.text.length >= UPLOAD_TEXT_MAX && big.text.length <= UPLOAD_TEXT_MAX * 4);
  const mid = await readUploadText(file("mid.md", "", "b".repeat(UPLOAD_TEXT_MAX + 10)));
  assert.equal(mid.cut, true, "over the limit but under the slice: still cut");
  const small = await readUploadText(file("note.md", "", "  Plan for spring\r\n"));
  assert.deepEqual(small, { text: "  Plan for spring\r\n", cut: false });
  const edge = await readUploadText(file("edge.md", "", "c".repeat(UPLOAD_TEXT_MAX)));
  assert.equal(edge.cut, false);
});

const pickFiles = (m, files) => {
  const input = m.stub.document.body.querySelector(".pxd-upload-input");
  assert.ok(input, "a file picker opened");
  input.files = files;
  m.stub.dispatch(input, "change");
};

test("R3-5 view: a cut text file and a pick of 23 files each say so in the pick's toast", async () => {
  const made = [];
  const m = mountM1({
    host: { uploadFile: (f) => Promise.resolve(`https://f/${f.name}`) },
    session: { addUploadCards: (rows) => { made.push(rows); return Promise.resolve(rows.map((_, i) => `up${i}`)); } },
  });
  try {
    m.openCanvasMenu(700, 450);
    m.pick("upload-files");
    const files = [bigFile("notes.txt", 40_000)];
    for (let i = 0; i < 22; i++) files.push(file(`p${i}.png`, "image/png"));
    pickFiles(m, files);
    await m.settle(30);
    assert.equal(made.length, 1);
    assert.equal(made[0].length, 20, "20 cards at most");
    assert.equal(made[0][0].string.length, UPLOAD_TEXT_MAX);
    const toasts = m.root.querySelectorAll(".pxd-toast__text").map((t) => t.textContent);
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /Only the first 8,000 characters of notes\.txt were added/);
    assert.match(toasts[0], /3 files were left out/);
  } finally { m.done(); }
});
