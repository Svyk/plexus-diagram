// R6 M1-d: Add ▸ Upload files… One pick, many files, laid out in a row, selected, one undo step; a failed file
// leaves no card and the pick gives one toast.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fileKind, rightOfContent, rowLayout, uploadString, UPLOAD_GAP } from "../src/model/upload-plan.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountM1, cardPull } from "./fixtures/r6-m1-mount.js";

afterEach(() => resetSessions());

const file = (name, type, body = "x") => new File([body], name, { type });

test("M1-d model: each picked file maps to a card kind and string", () => {
  assert.equal(fileKind(file("a.png", "image/png")), "image");
  assert.equal(fileKind(file("a.pdf", "application/pdf")), "pdf");
  assert.equal(fileKind(file("scan.PDF", "")), "pdf");
  assert.equal(fileKind(file("clip.mp4", "video/mp4")), "video");
  assert.equal(fileKind(file("memo.m4a", "audio/mp4")), "audio");
  assert.equal(fileKind(file("notes.md", "")), "text");
  assert.equal(fileKind(file("notes.txt", "text/plain")), "text");
  assert.equal(fileKind(file("plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")), "file");
  assert.equal(uploadString("image", { url: "https://f/a.png" }), "![](https://f/a.png)");
  assert.equal(uploadString("video", { url: "https://f/c.mp4" }), "{{[[video]]: https://f/c.mp4}}");
  assert.equal(uploadString("audio", { url: "https://f/m.m4a" }), "{{[[audio]]: https://f/m.m4a}}");
  assert.equal(uploadString("text", { text: "# Title\r\nline", name: "n.md" }), "# Title\nline");
  assert.equal(uploadString("text", { text: "  ", name: "empty.txt" }), "empty.txt");
  assert.equal(uploadString("file", { url: "https://f/p.docx", name: "plan [v2].docx" }), "[plan v2 .docx](https://f/p.docx)");
});

test("M1-d model: a pick lands in one row from its point; a toolbar pick starts right of the content", () => {
  const row = rowLayout([{ w: 200, h: 100 }, { w: 300, h: 420 }, { w: 120, h: 80 }], { x: 10, y: 20 });
  assert.deepEqual(row.map((r) => [r.x, r.y]), [[10, 20], [10 + 200 + UPLOAD_GAP, 20], [10 + 200 + 300 + 2 * UPLOAD_GAP, 20]]);
  assert.deepEqual(rightOfContent([{ x: 0, y: 50, w: 100, h: 10 }, { x: 400, y: -30, w: 200, h: 10 }]), { x: 680, y: -30 });
  assert.equal(rightOfContent([]), null);
});

test("M1-d session: a PDF page card and an image card from one pick undo together", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const ids = await session.addUploadCards([
    { pdf: true, title: "Field notes", newPage: true, url: "https://f/n.pdf", x: 0, y: 0 },
    { string: "![](https://f/a.png)", x: 400, y: 0, w: 240, h: 180 },
  ]);
  await fake.flush();
  assert.equal(ids.length, 2);
  assert.equal(fake.block(ids[0]).string, "[[Field notes]]");
  assert.equal(fake.block(ids[1]).string, "![](https://f/a.png)");
  assert.equal(fake.props(ids[1]).plexus.x, 400);
  await session.undo();
  await fake.flush();
  assert.equal(fake.block(ids[0]) ?? null, null, "one undo removes the PDF card");
  assert.equal(fake.block(ids[1]) ?? null, null, "and the image card with it");
  session.release?.();
});

test("M1-d session: a pick of 16 new PDFs (48 writes, past Roam's undo chunk) still undoes in one step", async () => {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b2", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("b2", { host, linkDelay: 0 });
  const rows = Array.from({ length: 16 }, (_, i) => ({ pdf: true, title: `Paper ${i}`, newPage: true, url: `https://f/${i}.pdf`, x: i * 300, y: 0 }));
  const ids = await session.addUploadCards(rows);
  await fake.flush();
  assert.equal(ids.length, 16);
  for (const id of ids) assert.ok(fake.has(id));
  const pageUids = ids.map((id) => fake.block(id).string).map((s) => s.slice(2, -2));
  assert.equal(pageUids[15], "Paper 15");
  await session.undo();
  await fake.flush();
  for (const id of ids) assert.equal(fake.has(id), false, `one undo removes card ${id}`);
  session.release?.();
});

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

const pickFiles = (m, files) => {
  const input = m.stub.document.body.querySelector(".pxd-upload-input");
  assert.ok(input, "a file picker opened");
  assert.equal(input.getAttribute("multiple"), "");
  input.files = files;
  m.stub.dispatch(input, "change");
};

test("M1-d view: Upload files… shows a placeholder per file, then writes every card in one call, in a row from the point", async () => {
  const pending = new Map();
  const made = [];
  const m = mountM1({
    children: [cardPull("note0001", "Existing", 0, 0)],
    host: {
      uploadFile: (f) => { const d = deferred(); pending.set(f.name, d); return d.promise; },
    },
    session: {
      addUploadCards: (rows) => { made.push(rows); return Promise.resolve(rows.map((_, i) => `up${i}`)); },
    },
  });
  try {
    m.openCanvasMenu(700, 450);
    const row = m.row("upload-files");
    assert.ok(row, "Add menu lists Upload files…");
    m.pick("upload-files");
    pickFiles(m, [file("a.png", "image/png"), file("b.png", "image/png"), file("notes.md", "", "Plan for spring")]);
    await m.settle(2);
    const ghosts = m.root.querySelectorAll(".pxd-upload-ghost");
    assert.equal(ghosts.length, 3, "one placeholder per file while it uploads");
    assert.equal(ghosts[0].querySelector(".pxd-upload-ghost__state").textContent, "Uploading…");
    assert.equal(made.length, 0, "nothing is written while files upload");
    pending.get("a.png").resolve("https://f/a.png");
    await m.settle(2);
    pending.get("b.png").reject(new Error("network"));
    await m.settle(6);
    assert.equal(made.length, 1, "one write for the whole pick");
    const rows = made[0];
    assert.deepEqual(rows.map((r) => r.string), ["![](https://f/a.png)", "Plan for spring"], "the failed file leaves no card");
    assert.equal(rows[1].y, rows[0].y, "a row");
    assert.equal(rows[1].x, rows[0].x + rows[0].w + UPLOAD_GAP);
    assert.equal(m.root.querySelectorAll(".pxd-upload-ghost").length, 0, "placeholders go away");
    assert.deepEqual(m.view.controller.getSelection().items, ["up0", "up1"]);
    const toasts = m.root.querySelectorAll(".pxd-toast__text").map((t) => t.textContent);
    assert.deepEqual(toasts, ["Couldn't upload b.png"]);
  } finally { m.done(); }
});

test("M1-d view: with no upload path the item is disabled with its reason", () => {
  const m = mountM1();
  try {
    m.openCanvasMenu(500, 400);
    const row = m.row("upload-files");
    assert.ok(row.classList.contains("pxd-menu__item--disabled"));
    assert.ok(row.textContent.includes("Upload is not available here"));
  } finally { m.done(); }
});
