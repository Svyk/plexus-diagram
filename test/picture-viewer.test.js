import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { LIKE_MULTI_MAX, ROW_TOLERANCE, boardPictures, noteLikeText, pictureOf, pictureResolver, selectionLikeTargets } from "../src/model/board-pictures.js";
import { isEncryptedUploadUrl } from "../src/model/library.js";
import { mountLater } from "../src/view/later-views.js";
import {
  MAX_ZOOM,
  canPan,
  clampPan,
  fitScale,
  fitView,
  panBy,
  pictureTransform,
  toggleFitActual,
  wheelZoomFactor,
  zoomAt,
} from "../src/model/picture-view.js";
import { createQuickLook, hasOpenRoamOverlay } from "../src/view/quicklook.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const settle = () => new Promise((r) => setTimeout(r, 0));
const plexus = (o) => ({ plexus: o });
const blk = (uid, string, props, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": props,
  ":block/children": kids,
});

function makeStageRig(over = {}) {
  const stub = createDomStub({ width: 1000, height: 800 });
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;
  const clipboardWrites = [];
  const clipboardTexts = [];
  const toasts = [];
  const win = {
    ...stub.window,
    URL: {
      createObjectURL: (blob) => {
        const u = `blob:test-${++urlSeq}`;
        createdUrls.push({ url: u, blob });
        return u;
      },
      revokeObjectURL: (u) => { revokedUrls.push(u); },
    },
    navigator: {
      clipboard: {
        writeText: async (t) => { clipboardTexts.push(t); },
        write: async (items) => { clipboardWrites.push(items); },
      },
    },
    ClipboardItem: class FakeClipboardItem {
      constructor(data) { this.data = data; }
    },
    fetch: over.fetch || (async () => ({ ok: false })),
    createImageBitmap: over.createImageBitmap,
    ...(over.win || {}),
  };
  return { stub, doc, root, win, createdUrls, revokedUrls, clipboardWrites, clipboardTexts, toasts };
}

// ------------------------------------------------------------------ board-pictures.js

test("pictureOf: image card, block card to lone picture, text beside picture, two pictures, .enc name, regions", () => {
  const imgCard = {
    uid: "c1",
    type: "card",
    kind: "image",
    string: "![Mountain lake](https://example.test/lake.png)",
    target: { kind: "self", uid: "c1" },
  };
  assert.deepEqual(pictureOf(imgCard), {
    uid: "c1",
    url: "https://example.test/lake.png",
    name: "Mountain lake",
  });

  const blocks = new Map([
    ["t1", "![](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fchart.png.enc?alt=media&token=9)"],
    ["t2", "See figure ![fig](https://example.test/fig.png)"],
    ["t3", "![a](https://example.test/a.png) ![b](https://example.test/b.png)"],
  ]);
  const resolve = (uid) => blocks.get(uid) ?? null;

  const blockLone = { uid: "c2", type: "card", kind: "block", string: "((t1))", target: { kind: "block", uid: "t1" } };
  assert.deepEqual(pictureOf(blockLone, resolve), {
    uid: "c2",
    url: "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fchart.png.enc?alt=media&token=9",
    name: "chart.png",
  });

  const blockWithText = { uid: "c3", type: "card", kind: "block", string: "((t2))", target: { kind: "block", uid: "t2" } };
  assert.equal(pictureOf(blockWithText, resolve), null);

  const twoPics = { uid: "c4", type: "card", kind: "note", string: "![a](https://example.test/a.png) ![b](https://example.test/b.png)" };
  assert.equal(pictureOf(twoPics, resolve), null);
  assert.equal(pictureOf({ uid: "c4b", type: "card", kind: "block", string: "((t3))", target: { kind: "block", uid: "t3" } }, resolve), null);

  // Figure pin / note card with lone picture and fallback to "Image" when no alt or filename.
  const pinCard = { uid: "c5", type: "card", kind: "note", string: "[Figure 2](https://example.test/fig2.webp)" };
  assert.deepEqual(pictureOf(pinCard), { uid: "c5", url: "https://example.test/fig2.webp", name: "Figure 2" });
  const unnamed = { uid: "c6", type: "card", kind: "image", string: "![](https://example.test/.enc)" };
  assert.deepEqual(pictureOf(unnamed), { uid: "c6", url: "https://example.test/.enc", name: "Image" });

  // Regions and sections are never picture cards.
  assert.equal(pictureOf({ uid: "r1", type: "card", kind: "region-ref", string: "((reg))" }, resolve), null);
  assert.equal(pictureOf({ uid: "s1", type: "section", kind: "section", string: "![a](https://example.test/a.png)" }, resolve), null);

  // .enc detection ignores query string and handles URL-encoded paths.
  assert.equal(isEncryptedUploadUrl("https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fa.png.enc?alt=media"), true);
  assert.equal(isEncryptedUploadUrl("https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fa.png?alt=media"), false);
  assert.equal(isEncryptedUploadUrl("https://example.test/a.png?format=.enc"), false);

  // PDF area-image highlight cards expose their uploaded image URL without reading the PDF; text highlights do not.
  const areaHighlight = {
    uid: "hl1",
    type: "card",
    kind: "highlight",
    string: "((hlsrc1))",
    target: { kind: "block", uid: "hlsrc1" },
    highlight: { type: "area", image: true, text: "![](https://example.test/area.png)", page: 2, color: "yellow", footer: "p. 2", note: "" },
  };
  assert.deepEqual(pictureOf(areaHighlight, resolve), {
    uid: "hl1",
    url: "https://example.test/area.png",
    name: "area.png",
  });
  const textHighlight = {
    uid: "hl2",
    type: "card",
    kind: "highlight",
    string: "((hlsrc2))",
    target: { kind: "block", uid: "hlsrc2" },
    highlight: { type: "text", image: false, text: "![](https://example.test/not-area.png)", page: 2, color: "yellow", footer: "p. 2", note: "" },
  };
  assert.equal(pictureOf(textHighlight, resolve), null);
});

test("boardPictures: reading order across sections and rows with 24-unit row tolerance", () => {
  const blocks = new Map([
    ["refImg", "![Ref pic](https://example.test/ref.png)"],
    ["refMixed", "caption ![Mix](https://example.test/mix.png)"],
  ]);
  const resolve = (uid) => blocks.get(uid) ?? null;

  const board = buildBoard(blk("b1", "{{[[diagram]]:Gallery}}", null, [
    // Section at (500, 100): child p2 has absolute rect (520, 120) — within 24 of p1 at (50, 100)
    blk("s1", "Right section", plexus({ type: "section", x: 500, y: 100, w: 300, h: 300 }), [
      blk("p2", "![Two](https://example.test/2.png)", plexus({ x: 20, y: 20, w: 120, h: 80 })),
      blk("p5", "((refImg))", plexus({ x: 20, y: 180, w: 120, h: 80 })), // abs y = 280
    ]),
    // Loose cards
    blk("p1", "![One](https://example.test/1.png)", plexus({ x: 50, y: 100, w: 120, h: 80 })),
    // y = 124 is exactly ROW_TOLERANCE (24) below p1 (100), x = 250 sits between p1 (50) and p2 (520)
    blk("pMid", "![Mid](https://example.test/mid.png)", plexus({ x: 250, y: 100 + ROW_TOLERANCE, w: 120, h: 80 })),
    // y = 125 is 25 below p1 (100): starts the second row even though x = 10 is further left
    blk("p3", "![Three](https://example.test/3.png)", plexus({ x: 10, y: 100 + ROW_TOLERANCE + 1, w: 120, h: 80 })),
    // Non-picture cards are excluded
    blk("txt", "Just text", plexus({ x: 0, y: 0, w: 100, h: 60 })),
    blk("mix", "((refMixed))", plexus({ x: 0, y: 10, w: 100, h: 60 })),
  ]), { resolve });

  const rects = worldRects(board);
  const list = boardPictures(board, resolve, (uid) => rects.get(uid));
  assert.deepEqual(list.map((p) => p.uid), ["p1", "pMid", "p2", "p3", "p5"]);
});

// ------------------------------------------------------------------ picture-view.js

test("picture-view: fit never enlarges, zoom keeps pointer point still, clamps range and pan", () => {
  // Small image fits at 1 (never enlarged past natural size).
  assert.equal(fitScale({ width: 200, height: 150 }, { width: 800, height: 600 }), 1);
  // Large image scales down to fit.
  assert.equal(fitScale({ width: 1600, height: 800 }, { width: 800, height: 600 }), 0.5);
  assert.equal(fitScale({ width: 800, height: 1200 }, { width: 800, height: 600 }), 0.5);

  const img = { width: 2000, height: 1000 };
  const stage = { width: 1000, height: 600 };
  const initial = fitView(img, stage);
  assert.equal(initial.scale, 0.5);
  assert.equal(initial.x, 0);
  assert.equal(initial.y, 50);
  assert.equal(canPan(initial, img, stage), false);

  // Zoom about an interior point keeps that image pixel stationary.
  const zoomedIn = zoomAt(initial, 2, { x: 400, y: 300 }, img, stage);
  assert.equal(zoomedIn.scale, 2);
  const ixBefore = (400 - initial.x) / initial.scale;
  const iyBefore = (300 - initial.y) / initial.scale;
  const ixAfter = (400 - zoomedIn.x) / zoomedIn.scale;
  const iyAfter = (300 - zoomedIn.y) / zoomedIn.scale;
  assert.ok(Math.abs(ixAfter - ixBefore) < 1e-6);
  assert.ok(Math.abs(iyAfter - iyBefore) < 1e-6);
  assert.equal(canPan(zoomedIn, img, stage), true);

  // Clamps at both ends of [fitScale, MAX_ZOOM].
  assert.equal(zoomAt(zoomedIn, 0.05, { x: 500, y: 300 }, img, stage).scale, 0.5);
  assert.equal(zoomAt(zoomedIn, 99, { x: 500, y: 300 }, img, stage).scale, MAX_ZOOM);

  // Pan clamp: never exposes empty edge on oversized axes, stays centered on smaller axes.
  const tooRight = clampPan({ scale: 2, x: 500, y: 500 }, img, stage);
  assert.equal(tooRight.x, 0);
  assert.equal(tooRight.y, 0);
  const tooLeft = clampPan({ scale: 2, x: -9999, y: -9999 }, img, stage);
  assert.equal(tooLeft.x, stage.width - img.width * 2);
  assert.equal(tooLeft.y, stage.height - img.height * 2);
  const panned = panBy(tooRight, -120, -80, img, stage);
  assert.equal(panned.x, -120);
  assert.equal(panned.y, -80);

  // Smaller-than-stage axis stays centered even when panned.
  const small = { width: 400, height: 200 };
  const centered = clampPan({ scale: 1, x: -999, y: 999 }, small, stage);
  assert.equal(centered.x, 300);
  assert.equal(centered.y, 200);

  // Double-click toggles fitted <-> 100% about pointer.
  const actual = toggleFitActual(initial, { x: 400, y: 300 }, img, stage);
  assert.equal(actual.scale, 1);
  const back = toggleFitActual(actual, { x: 400, y: 300 }, img, stage);
  assert.equal(back.scale, 0.5);

  // Wheel zoom factor zooms in for negative deltaY, out for positive.
  assert.ok(wheelZoomFactor(-120, false) > 1);
  assert.ok(wheelZoomFactor(120, false) < 1);
  assert.ok(wheelZoomFactor(-10, true) > 1);
  assert.match(pictureTransform({ scale: 1.5, x: -20, y: 10 }), /^translate\(-20px, 10px\) scale\(1\.5\)$/);
});

// ------------------------------------------------------------------ Quick Look picture viewer

test("Quick Look picture viewer: title has no markdown, dims on load, stepping updates pill and revokes object URLs", async () => {
  const rig = makeStageRig();
  const { stub, doc, root, win, createdUrls, revokedUrls } = rig;
  const getFileCalls = [];
  const fakeBlob = { type: "image/png", size: 10 };
  const host = {
    getFile: async (url) => { getFileCalls.push(url); return fakeBlob; },
    renderString() {},
    unmount() {},
  };
  const pic1 = { uid: "p1", url: "https://firebasestorage.googleapis.com/v0/b/x/o/app%2Ffirst.png.enc?alt=media", name: "first.png" };
  const pic2 = { uid: "p2", url: "https://example.test/second.jpg", name: "Sunset" };
  const card1 = { uid: "p1", type: "card", kind: "image", string: `![](${pic1.url})`, content: [], target: { kind: "self", uid: "p1" } };

  const ql = createQuickLook({
    doc,
    root,
    win,
    host,
    on: { pictures: () => [pic1, pic2] },
  });

  ql.open(card1);
  const node = root.querySelector(".pxd-quicklook");
  assert.ok(node.classList.contains("pxd-quicklook--image"));
  assert.equal(node.querySelector(".pxd-ql__title").textContent, "first.png");
  assert.ok(!node.querySelector(".pxd-ql__title").textContent.includes("!["));
  assert.equal(node.querySelector(".pxd-ql__pages").textContent, "1 / 2");
  // While .enc bytes are loading, stage is empty.
  assert.equal(node.querySelector("img.pxd-ql__img"), null);

  await settle();
  assert.deepEqual(getFileCalls, [pic1.url]);
  assert.equal(createdUrls.length, 1);
  const img1 = node.querySelector("img.pxd-ql__img");
  assert.ok(img1);
  assert.equal(img1.getAttribute("src"), createdUrls[0].url);

  // Fire load -> dimensions appear in head and transform is applied.
  img1.naturalWidth = 1840;
  img1.naturalHeight = 1220;
  stub.dispatch(img1, "load");
  assert.equal(node.querySelector(".pxd-ql__dims").textContent, "1840 \u00d7 1220");
  assert.match(img1.style.transform, /^translate\(/);

  // Zoom in with '+', verify transform updates without layout style writes.
  const beforeTransform = img1.style.transform;
  stub.dispatch(win, "keydown", { key: "+" });
  assert.notEqual(img1.style.transform, beforeTransform);
  assert.equal(img1.style.width, undefined);
  assert.equal(img1.style.height, undefined);

  // Step forward with ArrowRight: revokes previous object URL, plain URL does NOT call host.getFile.
  stub.dispatch(win, "keydown", { key: "ArrowRight" });
  assert.deepEqual(revokedUrls, [createdUrls[0].url]);
  assert.equal(node.querySelector(".pxd-ql__pages").textContent, "2 / 2");
  assert.equal(node.querySelector(".pxd-ql__title").textContent, "Sunset");
  assert.equal(getFileCalls.length, 1, "plain URL does not go through host.getFile");
  const img2 = node.querySelector("img.pxd-ql__img");
  assert.equal(img2.getAttribute("src"), pic2.url);

  // Step back with ArrowLeft: updates pill back to 1 / 2.
  stub.dispatch(win, "keydown", { key: "ArrowLeft" });
  assert.equal(node.querySelector(".pxd-ql__pages").textContent, "1 / 2");
  await settle();
  assert.equal(createdUrls.length, 2);

  // Close revokes active object URL and removes every listener it added.
  ql.close();
  assert.equal(ql.isOpen(), false);
  assert.equal(revokedUrls.length, 2);
  assert.equal(root.querySelector(".pxd-ql__pill"), null);
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("Quick Look picture viewer: single picture hides pill; swatch copies hex; Copy text absent without text; Copy image toasts", async () => {
  const rig = makeStageRig({
    fetch: async () => ({
      ok: true,
      blob: async () => ({ type: "image/png", size: 4 }),
    }),
  });
  const { stub, doc, root, win, clipboardTexts, clipboardWrites, toasts } = rig;
  const url = "https://example.test/solo.png";
  const card = { uid: "p1", type: "card", kind: "image", string: `![Solo](${url})`, content: [], target: { kind: "self", uid: "p1" } };

  let info = {
    palette: [
      { hex: "#1a2b3c", lab: [0, 0, 0], weight: 0.4 },
      { hex: "#4d5e6f", lab: [0, 0, 0], weight: 0.3 },
      { hex: "#111111", lab: [0, 0, 0], weight: 0.1 },
      { hex: "#222222", lab: [0, 0, 0], weight: 0.1 },
      { hex: "#333333", lab: [0, 0, 0], weight: 0.05 },
      { hex: "#444444", lab: [0, 0, 0], weight: 0.05 },
    ],
  };

  const ql = createQuickLook({
    doc,
    root,
    win,
    host: {},
    on: {
      pictures: () => [{ uid: "p1", url, name: "Solo" }],
      imageInfo: async () => info,
      toast: (msg) => toasts.push(msg),
    },
  });

  ql.open(card);
  await settle();
  const node = root.querySelector(".pxd-quicklook");
  assert.equal(node.querySelector(".pxd-ql__pill"), null, "pill hidden when board has one picture");

  // Up to 5 swatches shown.
  const swatches = node.querySelectorAll(".pxd-ql__swatch");
  assert.equal(swatches.length, 5);
  swatches[0].click();
  await settle();
  assert.deepEqual(clipboardTexts, ["#1a2b3c"]);
  assert.equal(toasts.at(-1), "Copied #1a2b3c");

  // Copy text absent when record has no text.
  assert.equal(node.querySelector(".pxd-ql__copy-text"), null);

  // Copy image writes PNG via ClipboardItem and toasts.
  node.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(clipboardWrites.length, 1);
  assert.ok(clipboardWrites[0][0].data["image/png"]);
  assert.equal(toasts.at(-1), "Copied image");

  // Reopen with text in index record -> Copy text appears and copies.
  info = { palette: [{ hex: "#1a2b3c" }], text: "Extracted diagram text" };
  ql.open(card);
  await settle();
  const copyTextBtn = root.querySelector(".pxd-ql__copy-text");
  assert.ok(copyTextBtn);
  copyTextBtn.click();
  await settle();
  assert.equal(clipboardTexts.at(-1), "Extracted diagram text");
  assert.equal(toasts.at(-1), "Copied text");

  ql.close();
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("Quick Look picture viewer: failed Copy image shows failure toast; non-PNG re-encodes through canvas", async () => {
  const rigFail = makeStageRig({
    fetch: async () => { throw new Error("CORS blocked"); },
  });
  const url = "https://example.test/blocked.jpg";
  const card = { uid: "p1", type: "card", kind: "image", string: `![Blocked](${url})`, content: [], target: { kind: "self", uid: "p1" } };
  const qlFail = createQuickLook({
    doc: rigFail.doc,
    root: rigFail.root,
    win: rigFail.win,
    host: {},
    on: { toast: (m) => rigFail.toasts.push(m) },
  });
  qlFail.open(card);
  rigFail.root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(rigFail.toasts.at(-1), "Could not copy this picture");
  qlFail.close();
  assert.equal(rigFail.stub.listenerCount(), 0);
  qlFail.dispose();

  // Non-PNG source re-encodes through canvas toBlob("image/png").
  let closed = false;
  const pngOut = { type: "image/png", size: 99 };
  const rigJpg = makeStageRig({
    fetch: async () => ({ ok: true, blob: async () => ({ type: "image/jpeg", size: 50 }) }),
    createImageBitmap: async () => ({ width: 32, height: 16, close() { closed = true; } }),
  });
  const origCreate = rigJpg.doc.createElement.bind(rigJpg.doc);
  let canvasUsed = false;
  rigJpg.doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.toBlob = (cb, type) => {
        canvasUsed = type === "image/png";
        cb(pngOut);
      };
    }
    return el;
  };
  const qlJpg = createQuickLook({
    doc: rigJpg.doc,
    root: rigJpg.root,
    win: rigJpg.win,
    host: {},
    on: { toast: (m) => rigJpg.toasts.push(m) },
  });
  qlJpg.open(card);
  rigJpg.root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(canvasUsed, true);
  assert.equal(closed, true);
  assert.equal(rigJpg.clipboardWrites.length, 1);
  assert.equal(rigJpg.clipboardWrites[0][0].data["image/png"], pngOut);
  assert.equal(rigJpg.toasts.at(-1), "Copied image");
  qlJpg.close();
  assert.equal(rigJpg.stub.listenerCount(), 0);
  qlJpg.dispose();
});

test("Quick Look picture viewer: failed .enc load falls back to fillRoam; mixed text+picture block card stays on fillRoam", async () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const rendered = [];
  const blockStrings = new Map([
    ["bMixed", "Notes beside ![pic](https://example.test/a.png)"],
  ]);
  const host = {
    blockString: (uid) => blockStrings.get(uid) ?? null,
    getFile: async () => { throw new Error("decrypt failed"); },
    renderString: (n, s) => rendered.push(s),
    unmount() {},
    pullTree: () => [],
  };
  const ql = createQuickLook({ doc, root, win, host });

  // Block card with text beside a picture goes straight to fillRoam.
  const mixedCard = { uid: "m1", type: "card", kind: "block", string: "((bMixed))", content: [], target: { kind: "block", uid: "bMixed" } };
  ql.open(mixedCard);
  const nodeMixed = root.querySelector(".pxd-quicklook");
  assert.equal(nodeMixed.classList.contains("pxd-quicklook--image"), false);
  assert.deepEqual(rendered, ["Notes beside ![pic](https://example.test/a.png)"]);

  // .enc picture whose bytes fail falls back to fillRoam and removes image stage/foot.
  rendered.length = 0;
  const encStr = "![](https://example.test/broken.png.enc)";
  const encCard = { uid: "e1", type: "card", kind: "image", string: encStr, content: [], target: { kind: "self", uid: "e1" } };
  ql.open(encCard);
  await settle();
  const nodeEnc = root.querySelector(".pxd-quicklook");
  assert.equal(nodeEnc.classList.contains("pxd-quicklook--image"), false);
  assert.equal(nodeEnc.querySelector(".pxd-ql__image"), null);
  assert.equal(nodeEnc.querySelector(".pxd-ql__foot"), null);
  assert.deepEqual(rendered, [encStr]);

  ql.close();
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("Quick Look picture viewer: wheel/pinch zoom, dblclick toggle, drag pan, keys -/0, and .enc copy via host.getFile", async () => {
  let fetchCalled = 0;
  const rig = makeStageRig({
    fetch: async () => { fetchCalled += 1; return { ok: true, blob: async () => ({ type: "image/png" }) }; },
  });
  const { stub, doc, root, win, clipboardWrites, toasts } = rig;
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/img%2Fbig.png.enc?alt=media";
  const host = {
    getFile: async () => ({ type: "image/png", size: 12 }),
  };
  const card = { uid: "b1", type: "card", kind: "image", string: `![Big](${encUrl})`, content: [], target: { kind: "self", uid: "b1" } };
  const ql = createQuickLook({
    doc,
    root,
    win,
    host,
    on: { toast: (m) => toasts.push(m) },
  });

  ql.open(card);
  await settle();
  const stage = root.querySelector(".pxd-ql__image");
  stage._rect = { left: 50, top: 40, width: 800, height: 600, right: 850, bottom: 640, x: 50, y: 40 };
  const img = stage.querySelector("img.pxd-ql__img");
  img.naturalWidth = 1600;
  img.naturalHeight = 1200;
  stub.dispatch(img, "load");

  const fittedTransform = img.style.transform;
  assert.equal(fittedTransform, "translate(0px, 0px) scale(0.5)");

  // Double-click toggles fitted (0.5) -> 100% (1) about pointer.
  stub.dispatch(stage, "dblclick", { clientX: 450, clientY: 340 });
  assert.match(img.style.transform, /scale\(1\)$/);
  assert.equal(stage.classList.contains("pxd-ql__image--pan"), true);

  // Drag pans the enlarged image.
  const beforePan = img.style.transform;
  stub.dispatch(stage, "pointerdown", { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
  stub.dispatch(win, "pointermove", { pointerId: 1, clientX: 260, clientY: 240 });
  assert.notEqual(img.style.transform, beforePan);
  stub.dispatch(win, "pointerup", { pointerId: 1 });

  // Pinch wheel zoom (ctrlKey: true) zooms further in; '-' zooms out; '0' returns to fitted.
  const beforePinch = img.style.transform;
  stub.dispatch(stage, "wheel", { deltaY: -20, ctrlKey: true, clientX: 450, clientY: 340 });
  assert.notEqual(img.style.transform, beforePinch);
  const afterPinch = img.style.transform;
  stub.dispatch(win, "keydown", { key: "-" });
  assert.notEqual(img.style.transform, afterPinch);
  stub.dispatch(win, "keydown", { key: "0" });
  assert.equal(img.style.transform, fittedTransform);

  // Copy image for .enc uses host.getFile, not fetch.
  const copyBtn = root.querySelector(".pxd-ql__copy-image");
  assert.ok(copyBtn.classList.contains("pxd-btn"));
  copyBtn.click();
  await settle();
  assert.equal(fetchCalled, 0);
  assert.equal(clipboardWrites.length, 1);
  assert.equal(toasts.at(-1), "Copied image");

  // Closing mid-drag removes every drag and viewer listener.
  stub.dispatch(stage, "dblclick", { clientX: 450, clientY: 340 });
  stub.dispatch(stage, "pointerdown", { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
  ql.close();
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("Quick Look picture viewer: Copy image falls back to on.proxyImage when direct fetch fails, and skips proxy when direct succeeds or proxy returns null", async () => {
  const url = "https://other-site.example/diagram.png";
  const card = { uid: "p1", type: "card", kind: "image", string: `![Diagram](${url})`, content: [], target: { kind: "self", uid: "p1" } };

  // 1. Direct fetch fails -> proxyImage succeeds -> copies image once.
  const proxyCalls = [];
  const proxiedPng = { type: "image/png", size: 42 };
  const rigProxy = makeStageRig({
    fetch: async () => { throw new TypeError("CORS blocked"); },
  });
  const qlProxy = createQuickLook({
    doc: rigProxy.doc,
    root: rigProxy.root,
    win: rigProxy.win,
    host: {},
    on: {
      toast: (m) => rigProxy.toasts.push(m),
      proxyImage: async (u) => { proxyCalls.push(u); return proxiedPng; },
    },
  });
  qlProxy.open(card);
  rigProxy.root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.deepEqual(proxyCalls, [url]);
  assert.equal(rigProxy.clipboardWrites.length, 1);
  assert.equal(rigProxy.clipboardWrites[0][0].data["image/png"], proxiedPng);
  assert.equal(rigProxy.toasts.at(-1), "Copied image");
  qlProxy.close();
  qlProxy.dispose();

  // 2. Direct fetch fails + proxyImage returns null (setting off or non-proxyable) -> existing failure toast stays.
  const rigOff = makeStageRig({
    fetch: async () => { throw new TypeError("CORS blocked"); },
  });
  const qlOff = createQuickLook({
    doc: rigOff.doc,
    root: rigOff.root,
    win: rigOff.win,
    host: {},
    on: {
      toast: (m) => rigOff.toasts.push(m),
      proxyImage: async () => null,
    },
  });
  qlOff.open(card);
  rigOff.root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(rigOff.clipboardWrites.length, 0);
  assert.equal(rigOff.toasts.at(-1), "Could not copy this picture");
  qlOff.close();
  qlOff.dispose();

  // 3. Direct fetch succeeds -> proxyImage is not called.
  let directProxyCalled = 0;
  const rigDirect = makeStageRig({
    fetch: async () => ({ ok: true, blob: async () => ({ type: "image/png", size: 10 }) }),
  });
  const qlDirect = createQuickLook({
    doc: rigDirect.doc,
    root: rigDirect.root,
    win: rigDirect.win,
    host: {},
    on: {
      toast: (m) => rigDirect.toasts.push(m),
      proxyImage: async () => { directProxyCalled += 1; return null; },
    },
  });
  qlDirect.open(card);
  rigDirect.root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(directProxyCalled, 0);
  assert.equal(rigDirect.toasts.at(-1), "Copied image");
  qlDirect.close();
  qlDirect.dispose();
});

// ------------------------------------------------------------------ WO-8 fixes

test("WO-8 #2: nameless picture falls back to block page title in pictureOf, boardPictures, Quick Look, and Gallery; keeps Image when none", async () => {
  const blocks = new Map([
    ["refAnon", "![](https://example.test/.enc)"],
    ["refNamed", "![Lake](https://example.test/.enc)"],
    ["refFile", "![](https://example.test/chart.png.enc)"],
    ["refNoPage", "![](https://example.test/.enc)"],
  ]);
  const pages = new Map([
    ["refAnon", "Field Notes"],
    ["refNamed", "Should Not Win"],
    ["refFile", "Should Not Win"],
    ["refNoPage", ""],
  ]);

  // Object-returning resolve({ string, pageTitle }) works directly in pure calls.
  const objResolve = (uid) => ({ string: blocks.get(uid) ?? null, pageTitle: pages.get(uid) ?? "" });
  const anonCard = { uid: "cAnon", type: "card", kind: "block", string: "((refAnon))", target: { kind: "block", uid: "refAnon" } };
  const namedCard = { uid: "cNamed", type: "card", kind: "block", string: "((refNamed))", target: { kind: "block", uid: "refNamed" } };
  const fileCard = { uid: "cFile", type: "card", kind: "block", string: "((refFile))", target: { kind: "block", uid: "refFile" } };
  const noPageCard = { uid: "cNoPage", type: "card", kind: "block", string: "((refNoPage))", target: { kind: "block", uid: "refNoPage" } };

  assert.equal(pictureOf(anonCard, objResolve).name, "Field Notes");
  assert.equal(pictureOf(namedCard, objResolve).name, "Lake");
  assert.equal(pictureOf(fileCard, objResolve).name, "chart.png");
  assert.equal(pictureOf(noPageCard, objResolve).name, "Image");

  // pictureResolver(host) only queries host.pageTitleOf for nameless pictures.
  const pageTitleCalls = [];
  const host = {
    blockString: (uid) => blocks.get(uid) ?? null,
    pageTitleOf: (uid) => { pageTitleCalls.push(uid); return pages.get(uid) ?? ""; },
    getFile: async () => ({ type: "image/png", size: 4 }),
  };
  const res = pictureResolver(host);
  assert.equal(pictureOf(namedCard, res).name, "Lake");
  assert.equal(pictureOf(fileCard, res).name, "chart.png");
  assert.deepEqual(pageTitleCalls, [], "named pictures do not query pageTitleOf");
  assert.equal(pictureOf(anonCard, res).name, "Field Notes");
  assert.deepEqual(pageTitleCalls, ["refAnon"]);

  const board = buildBoard(blk("b1", "{{[[diagram]]:Pics}}", null, [
    blk("cAnon", "((refAnon))", plexus({ x: 0, y: 0, w: 280, h: 160 })),
    blk("cNoPage", "((refNoPage))", plexus({ x: 320, y: 0, w: 280, h: 160 })),
  ]), { resolve: (uid) => blocks.get(uid) ?? null });
  const pics = boardPictures(board, res, worldRects(board));
  assert.deepEqual(pics.map((p) => p.name), ["Field Notes", "Image"]);

  // Quick Look shows the page title for a nameless block picture card.
  const rig = makeStageRig();
  const ql = createQuickLook({
    doc: rig.doc,
    root: rig.root,
    win: rig.win,
    host,
    on: { pictures: () => boardPictures(board, pictureResolver(host), worldRects(board)) },
  });
  ql.open(board.items.get("cAnon"));
  assert.equal(rig.root.querySelector(".pxd-ql__title").textContent, "Field Notes");
  ql.close();
  ql.dispose();

  // Gallery tiles also receive the page title through host.pageTitleOf.
  const later = mountLater({
    doc: rig.doc,
    win: rig.win,
    root: rig.root,
    host,
    getBoard: () => board,
    rectOf: (uid) => worldRects(board).get(uid),
    IntersectionObserver: null,
  });
  later.open("gallery");
  const tiles = [...rig.root.querySelectorAll(".pxd-later__tile")];
  assert.equal(tiles.length, 2);
  assert.equal(tiles[0].getAttribute("title"), "Field Notes");
  assert.equal(tiles[1].getAttribute("title"), "Image");
  later.dispose();
  assert.equal(rig.stub.listenerCount(), 0);
});

test("WO-8 #3 & #4: .pxd-ql__dims is plain muted text; image stepper sits in .pxd-ql__foot after .pxd-ql__actions without pill chrome", async () => {
  const css = readFileSync(new URL("../src/css/overlays.css", import.meta.url), "utf8");
  const dimsMatch = /\.pxd-root \.pxd-quicklook \.pxd-ql__dims\s*\{([^}]*)\}/.exec(css);
  assert.ok(dimsMatch, ".pxd-ql__dims rule exists");
  const dimsBody = dimsMatch[1];
  assert.match(dimsBody, /color:\s*var\(--pxd-muted\)/);
  assert.match(dimsBody, /font-size:\s*11px/);
  assert.match(dimsBody, /font-variant-numeric:\s*tabular-nums/);
  assert.doesNotMatch(dimsBody, /\bborder\b/, ".pxd-ql__dims has no border");
  assert.doesNotMatch(dimsBody, /border-radius/, ".pxd-ql__dims has no border-radius");
  assert.doesNotMatch(dimsBody, /\bpadding\b/, ".pxd-ql__dims has no padding");

  const imgPillMatch = /\.pxd-root \.pxd-quicklook\.pxd-quicklook--image \.pxd-ql__pill\s*\{([^}]*)\}/.exec(css);
  assert.ok(imgPillMatch, "image Quick Look stepper rule exists");
  const imgPillBody = imgPillMatch[1];
  assert.match(imgPillBody, /position:\s*static/);
  assert.match(imgPillBody, /border:\s*0/);
  assert.match(imgPillBody, /background:\s*transparent/);
  assert.match(imgPillBody, /box-shadow:\s*none/);
  assert.doesNotMatch(imgPillBody, /bottom:\s*64px/);

  // Non-image Quick Look stepper (PDF) keeps its floating pill styling.
  const basePillMatch = /\.pxd-root \.pxd-quicklook \.pxd-ql__pill\s*\{([^}]*)\}/.exec(css);
  assert.ok(basePillMatch);
  assert.match(basePillMatch[1], /position:\s*absolute/);
  assert.match(basePillMatch[1], /bottom:\s*22px/);

  // Runtime DOM placement: stepper sits in .pxd-ql__foot after .pxd-ql__actions, survives async imageInfo, and steps cleanly.
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const pic1 = { uid: "p1", url: "https://example.test/one.png", name: "One" };
  const pic2 = { uid: "p2", url: "https://example.test/two.png", name: "Two" };
  const card1 = { uid: "p1", type: "card", kind: "image", string: `![One](${pic1.url})`, content: [], target: { kind: "self", uid: "p1" } };

  const ql = createQuickLook({
    doc,
    root,
    win,
    host: {},
    on: {
      pictures: () => [pic1, pic2],
      imageInfo: async () => ({ palette: [{ hex: "#123456" }], text: "Caption" }),
    },
  });
  ql.open(card1);
  const foot = root.querySelector(".pxd-ql__foot");
  const checkPlacement = () => {
    const actions = foot.querySelector(".pxd-ql__actions");
    const pill = foot.querySelector(".pxd-ql__pill");
    assert.ok(actions, "actions in foot");
    assert.ok(pill, "stepper in foot");
    assert.equal(pill.parentElement, foot, "stepper is a direct child of .pxd-ql__foot");
    const kids = [...foot.children];
    assert.ok(kids.indexOf(pill) > kids.indexOf(actions), "stepper sits after .pxd-ql__actions");
  };
  checkPlacement();
  assert.equal(foot.querySelector(".pxd-ql__pages").textContent, "1 / 2");

  // After async imageInfo rebuilds the foot, the stepper remains after actions and buttons still step.
  await settle();
  checkPlacement();
  const nextBtn = foot.querySelectorAll(".pxd-ql__step")[1];
  nextBtn.click();
  assert.equal(foot.querySelector(".pxd-ql__pages").textContent, "2 / 2");
  checkPlacement();

  ql.close();
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("WO-8 #5b: hasOpenRoamOverlay detects open Blueprint overlays outside .pxd-root and Quick Look refuses to open under them", () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  assert.equal(hasOpenRoamOverlay(doc), false);

  // Closed Blueprint overlay does not block.
  const portal = doc.createElement("div");
  portal.className = "bp3-portal";
  const overlay = doc.createElement("div");
  overlay.className = "bp3-overlay";
  portal.append(overlay);
  doc.body.append(portal);
  assert.equal(hasOpenRoamOverlay(doc), false);

  // Open hover tooltip without backdrop does not block.
  overlay.classList.add("bp3-overlay-open");
  const tip = doc.createElement("div");
  tip.className = "bp3-tooltip";
  overlay.append(tip);
  assert.equal(hasOpenRoamOverlay(doc), false);

  // Open lightbox / modal overlay with backdrop blocks Quick Look.
  tip.remove();
  const backdrop = doc.createElement("div");
  backdrop.className = "bp3-overlay-backdrop";
  overlay.append(backdrop);
  assert.equal(hasOpenRoamOverlay(doc), true);

  const card = { uid: "p1", type: "card", kind: "image", string: "![One](https://example.test/one.png)", content: [], target: { kind: "self", uid: "p1" } };
  const ql = createQuickLook({ doc, root, win, host: {} });
  assert.equal(ql.open(card), false, "Quick Look does not open underneath an open Roam overlay");
  assert.equal(ql.isOpen(), false);

  // Closing the Blueprint overlay allows Quick Look to open again.
  overlay.classList.remove("bp3-overlay-open");
  assert.equal(hasOpenRoamOverlay(doc), false);
  assert.equal(ql.open(card), true);
  assert.equal(ql.isOpen(), true);

  ql.close();
  assert.equal(stub.listenerCount(), 0);
  ql.dispose();
});

test("hasOpenRoamOverlay ignores toast containers and bare open overlays, counts backdrops and dialogs", () => {
  const { doc, root } = makeStageRig();
  const mk = (cls, parent) => {
    const el = doc.createElement("div");
    el.className = cls;
    parent.append(el);
    return el;
  };
  const portal = mk("bp3-portal", doc.body);
  const toasts = mk("bp3-overlay bp3-overlay-open bp3-toast-container bp3-toast-container-top bp3-toast-container-in-portal", portal);
  assert.equal(hasOpenRoamOverlay(doc), false, "empty toast container");

  mk("bp3-toast", toasts);
  assert.equal(hasOpenRoamOverlay(doc), false, "toast container holding a toast");

  const pop = mk("bp3-overlay bp3-overlay-open", portal);
  mk("bp3-popover", pop);
  assert.equal(hasOpenRoamOverlay(doc), false, "open overlay with only a popover");

  const backdrop = mk("bp3-overlay-backdrop", pop);
  assert.equal(hasOpenRoamOverlay(doc), true, "open overlay with a backdrop");

  backdrop.remove();
  assert.equal(hasOpenRoamOverlay(doc), false);
  mk("bp3-dialog", pop);
  assert.equal(hasOpenRoamOverlay(doc), true, "open overlay with a dialog");

  pop.remove();
  mk("bp3-overlay-backdrop", mk("bp3-overlay bp3-overlay-open", portal));
  assert.equal(hasOpenRoamOverlay(doc), true, "toast container together with a backdrop overlay");
  portal.remove();

  const inner = mk("bp3-overlay bp3-overlay-open", root);
  mk("bp3-overlay-backdrop", inner);
  assert.equal(hasOpenRoamOverlay(doc), false, "overlay inside .pxd-root");
});

test("WO-10b #1: .pxd-quicklook uses an opaque theme surface in light, all dark signals, and prefers-color-scheme", () => {
  const css = readFileSync(new URL("../src/css/overlays.css", import.meta.url), "utf8");
  const base = /\.pxd-root \.pxd-quicklook\s*\{([^}]*)\}/.exec(css);
  assert.ok(base, "found base .pxd-root .pxd-quicklook rule");
  assert.match(base[1], /background:\s*var\(--pxd-bar-bg,\s*var\(--pxd-card\)\)/);
  assert.doesNotMatch(base[1], /--pxd-chrome-bg/);

  const dark = /\.pxd-root--dark \.pxd-quicklook\s*\{([^}]*)\}/.exec(css);
  assert.ok(dark, "found dark .pxd-quicklook rule");
  assert.match(dark[1], /background:\s*var\(--pxd-bar-bg,\s*var\(--pxd-card\)\)/);
  assert.doesNotMatch(dark[1], /--pxd-chrome-bg/);

  const media = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{[\s\S]*?\.pxd-quicklook\s*\{([^}]*)\}/.exec(css);
  assert.ok(media, "found prefers-color-scheme dark .pxd-quicklook rule");
  assert.match(media[1], /background:\s*var\(--pxd-bar-bg,\s*var\(--pxd-card\)\)/);
  assert.doesNotMatch(media[1], /--pxd-chrome-bg/);
});

test("WO-10b #3: pictureOf, boardPictures, Quick Look title, and Gallery tiles swap machine-made file names for page title", () => {
  const blocks = new Map([
    ["mRef1", { string: "![](https://x.test/Fn-n-t6v-0i9PYL4AMrMTIHeLXw1rVW86I_hf0HolfU-cove_FUGbi9k.jpg)", pageTitle: "Slow Productivity" }],
    ["mRef2", { string: "![](https://x.test/-ZgYb4xdsuPbEiN-0K6o-Image_154.png)", pageTitle: "" }],
    ["kRef1", { string: "![](https://x.test/David-at-Gath-1.jpg)", pageTitle: "Art Notes" }],
    ["aRef1", { string: "![suHeIsby8Q.jpg](https://x.test/suHeIsby8Q.jpg)", pageTitle: "Should Not Replace" }],
  ]);
  const host = {
    blockString: (uid) => blocks.get(uid)?.string ?? null,
    pageTitleOf: (uid) => blocks.get(uid)?.pageTitle ?? "",
  };
  const resolve = pictureResolver(host);
  const board = buildBoard(blk("b1", "{{[[diagram]]: Gallery}}", plexus({ v: 2 }), [
    blk("c1", "((mRef1))", plexus({ x: 0, y: 0, w: 200, h: 150 })),
    blk("c2", "((mRef2))", plexus({ x: 240, y: 0, w: 200, h: 150 })),
    blk("c3", "((kRef1))", plexus({ x: 480, y: 0, w: 200, h: 150 })),
    blk("c4", "((aRef1))", plexus({ x: 720, y: 0, w: 200, h: 150 })),
  ]));

  assert.equal(pictureOf(board.items.get("c1"), resolve)?.name, "Slow Productivity");
  assert.equal(pictureOf(board.items.get("c2"), resolve)?.name, "-ZgYb4xdsuPbEiN-0K6o-Image_154.png");
  assert.equal(pictureOf(board.items.get("c3"), resolve)?.name, "David-at-Gath-1.jpg");
  assert.equal(pictureOf(board.items.get("c4"), resolve)?.name, "suHeIsby8Q.jpg");

  const pics = boardPictures(board, resolve);
  assert.deepEqual(pics.map((p) => p.name), [
    "Slow Productivity",
    "-ZgYb4xdsuPbEiN-0K6o-Image_154.png",
    "David-at-Gath-1.jpg",
    "suHeIsby8Q.jpg",
  ]);

  // Quick Look viewer title shows the page title for a machine-made file name.
  const { doc, root, win } = makeStageRig();
  const ql = createQuickLook({ doc, root, win, host });
  ql.open(board.items.get("c1"));
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Slow Productivity");
  ql.close();
  ql.dispose();

  // Gallery tiles show the page title on title/alt.
  const later = mountLater({
    doc,
    win,
    root,
    host,
    getBoard: () => board,
    rectOf: (uid) => worldRects(board).get(uid),
    IntersectionObserver: null,
  });
  later.open("gallery");
  const tiles = [...root.querySelectorAll(".pxd-later__tile")];
  assert.equal(tiles[0].getAttribute("title"), "Slow Productivity");
  assert.equal(tiles[0].querySelector("img").getAttribute("alt"), "Slow Productivity");
  assert.equal(tiles[2].getAttribute("title"), "David-at-Gath-1.jpg");
  later.dispose();
});

test("WO-10c #2: pictureOf uses the page title for a Roam upload id with an underscore", () => {
  const url = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2FOH_2lplcZU.jpg?alt=media";
  const resolve = (uid) => (uid === "t1" ? `![](${url})` : null);
  resolve.pageTitle = () => "Validation Notes";
  const card = { uid: "c9", type: "card", kind: "block", string: "((t1))", target: { kind: "block", uid: "t1" } };
  assert.equal(pictureOf(card, resolve)?.name, "Validation Notes");
});

test("WO-12 viewer: More like this button sits in foot left of Copy image, closes viewer, starts action for showing picture, hides on failed record", async () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const pic1 = { uid: "p1", url: "https://example.test/one.png", name: "First lake" };
  const pic2 = { uid: "p2", url: "https://example.test/two.png", name: "Second ridge" };
  const card1 = { uid: "p1", type: "card", kind: "image", string: `![First lake](${pic1.url})`, content: [], target: { kind: "self", uid: "p1" } };
  const picked = [];
  let recordByUrl = {
    [pic1.url]: { palette: [{ hex: "#123456" }] },
    [pic2.url]: { palette: [{ hex: "#654321" }] },
  };
  const ql = createQuickLook({
    doc,
    root,
    win,
    host: {},
    on: {
      pictures: () => [pic1, pic2],
      imageInfo: async (url) => recordByUrl[url] || null,
      moreLike: (entry) => picked.push({ entry, stillOpen: ql.isOpen() }),
    },
  });

  ql.open(card1);
  await settle();
  const actions = root.querySelector(".pxd-ql__actions");
  const kids = [...actions.children];
  const likeBtn = actions.querySelector(".pxd-ql__more-like");
  const copyBtn = actions.querySelector(".pxd-ql__copy-image");
  assert.ok(likeBtn, "More like this button present in foot");
  assert.equal(likeBtn.textContent, "More like this");
  assert.ok(kids.indexOf(likeBtn) < kids.indexOf(copyBtn), "More like this sits left of Copy image");

  // Step to second picture, then click More like this -> viewer closes and reports pic2.
  stub.dispatch(win, "keydown", { key: "ArrowRight" });
  await settle();
  const likeBtn2 = root.querySelector(".pxd-ql__more-like");
  assert.ok(likeBtn2);
  likeBtn2.click();
  assert.equal(ql.isOpen(), false, "viewer closed on click");
  assert.equal(picked.length, 1);
  assert.equal(picked[0].stillOpen, false, "viewer was already closed when on.moreLike ran");
  assert.deepEqual(picked[0].entry, pic2);

  // Failed record omits More like this in the foot.
  recordByUrl = { [pic1.url]: { failed: true, stage: "dead" } };
  ql.open(card1);
  await settle();
  assert.equal(root.querySelector(".pxd-ql__more-like"), null, "failed record hides More like this");
  ql.close();
  ql.dispose();
  assert.equal(stub.listenerCount(), 0);
});

test("WO-14 S7 (#1 + #2): pictureOf keeps lone-picture card with child picture while noteLikeText drops it; selectionLikeTargets dedupes URLs and stops past LIKE_MULTI_MAX", () => {
  const picWithChildPic = {
    uid: "c-childpic",
    type: "card",
    kind: "image",
    x: 0,
    y: 0,
    string: "![Main](https://x.test/main.png)",
    content: [{ ":block/string": "![Sub](https://x.test/sub.png)" }],
  };
  assert.deepEqual(pictureOf(picWithChildPic), { uid: "c-childpic", url: "https://x.test/main.png", name: "Main" });
  const fakeBoard = { items: new Map([["c-childpic", picWithChildPic]]) };
  assert.deepEqual(boardPictures(fakeBoard).map((p) => p.uid), ["c-childpic"]);

  const noteWithChildPic = {
    uid: "c-notechild",
    type: "card",
    kind: "note",
    string: "A note with a child picture",
    content: [{ ":block/string": "![Sub](https://x.test/sub.png)" }],
  };
  assert.equal(noteLikeText(noteWithChildPic), null, "noteLikeText still ignores note with child picture");

  // selectionLikeTargets dedupes identical URLs and stops scanning once > LIKE_MULTI_MAX distinct pictures found.
  const sameA = { uid: "a1", type: "card", kind: "image", string: "![A](https://x.test/same.png)" };
  const sameB = { uid: "a2", type: "card", kind: "image", string: "![A copy](https://x.test/same.png)" };
  assert.equal(selectionLikeTargets([sameA, sameB]).length, 1);

  let resolves = 0;
  const many = Array.from({ length: 25 }, (_, i) => ({
    uid: `b${i}`,
    type: "card",
    kind: "block",
    string: `((t${i}))`,
    target: { kind: "block", uid: `t${i}` },
  }));
  const res = (uid) => { resolves += 1; return `![Pic](https://x.test/${uid}.png)`; };
  const got = selectionLikeTargets(many, { resolve: res });
  assert.equal(got.length, LIKE_MULTI_MAX + 1);
  assert.equal(resolves, LIKE_MULTI_MAX + 1, "stops scanning as soon as > LIKE_MULTI_MAX distinct pictures are found");
});

test("WO-16a #6: Picture Viewer and Gallery swallow undo/menu/nav keys, keep own keys, restore focus, and leave no window listener when closed", async (t) => {
  const stub = createDomStub({ width: 1000, height: 800 });
  const restore = stub.install();
  const doc = stub.document;
  const win = stub.window;
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedBoard({
    uid: "boardK001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "picA", string: "![Alpha](https://example.test/a.png)", props: { plexus: { x: 0, y: 0, w: 200, h: 200 } } },
      { uid: "picB", string: "![Beta](https://example.test/b.png)", props: { plexus: { x: 260, y: 0, w: 200, h: 200 } } },
    ],
  });
  const session = acquireSession("boardK001", { host, linkDelay: 0 });
  const mount = doc.createElement("div");
  mount.className = "pxd-mount";
  doc.body.append(mount);
  const outsideInput = doc.createElement("textarea");
  outsideInput.className = "rm-block-input";
  doc.body.append(outsideInput);

  // Track keys that leak past capture to Roam (document bubble / window bubble).
  const leaked = [];
  const onRoamKey = (ev) => { leaked.push(`${ev.key}:${ev.defaultPrevented}`); };
  doc.addEventListener("keydown", onRoamKey);
  win.addEventListener("keydown", onRoamKey);

  const view = mountBoardView({
    session,
    host: {
      ...host,
      renderString(el, s) { el.textContent = s; },
      renderBlock() {},
      renderPage() {},
      unmount() {},
    },
    mountEl: mount,
    settings: { get: () => undefined },
    version: "3.41.0",
    autofocus: true,
  });
  t.after(() => {
    view.dispose();
    resetSessions();
    resetSharedBgBudget();
    doc.removeEventListener("keydown", onRoamKey);
    win.removeEventListener("keydown", onRoamKey);
    restore();
  });

  stub.flushFrames();
  await settle();
  stub.flushIdle();
  stub.flushFrames();
  const root = view.root;
  assert.ok(root);

  // Count window keydown listeners while both viewer and Gallery are closed.
  const winKeyCountClosed = win.listeners.get("keydown")?.size || 0;

  // Move card once so session/Roam undo would visibly change x if Cmd+Z leaked.
  await session.commitMove(["picA"], 40, 0);
  assert.equal(session.board.items.get("picA").x, 40);

  // Focus card A and select it.
  const cardEl = root.querySelector('[data-uid="picA"]');
  assert.ok(cardEl);
  cardEl.focus();
  view.controller.select(["picA"]);
  assert.ok(doc.activeElement === cardEl, "cardEl has focus before opening viewer");

  // 1. Open Picture Viewer with Q -> focus moves into .pxd-quicklook.
  stub.dispatch(cardEl, "keydown", { key: "q" });
  const qlNode = root.querySelector(".pxd-quicklook");
  assert.ok(qlNode, "Q opens Quick Look");
  assert.ok(doc.activeElement === qlNode, "Quick Look takes focus");
  assert.equal(qlNode.tabIndex, -1);

  const blockedKeys = [
    { key: "z", metaKey: true },
    { key: "z", ctrlKey: true },
    { key: "z", metaKey: true, shiftKey: true },
    { key: "z", ctrlKey: true, shiftKey: true },
    { key: "F10", shiftKey: true },
    { key: " " },
    { key: "ArrowUp" },
    { key: "ArrowDown" },
    { key: "PageUp" },
    { key: "PageDown" },
    { key: "Home" },
    { key: "End" },
  ];
  leaked.length = 0;
  for (const init of blockedKeys) {
    const ev = stub.dispatch(doc.activeElement, "keydown", init);
    assert.equal(ev.defaultPrevented, true, `viewer prevents default for ${JSON.stringify(init)}`);
    assert.equal(ev.propagationStopped, true, `viewer stops propagation for ${JSON.stringify(init)}`);
  }
  assert.deepEqual(leaked, [], "no blocked key leaks to Roam while viewer is open");
  const menuAfterViewer = root.querySelector(".pxd-menu");
  assert.ok(!menuAfterViewer || menuAfterViewer.hidden, "Shift+F10 did not open card menu");
  assert.equal(session.board.items.get("picA").x, 40, "Cmd+Z did not undo while viewer is open");

  // Viewer's own stepping and zoom keys still work, and disabling › at the end keeps focus inside viewer.
  const [, nextBtn] = [...root.querySelectorAll(".pxd-ql__step")];
  assert.ok(nextBtn, "found Next button");
  nextBtn.focus();
  nextBtn.click();
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Beta", "clicking Next steps viewer");
  assert.equal(nextBtn.disabled, true, "Next disabled on last picture");
  assert.ok(qlNode.contains(doc.activeElement) && !doc.activeElement.disabled, "focus stays inside viewer when step button disables");
  const stepBackEv = stub.dispatch(doc.activeElement, "keydown", { key: "ArrowLeft" });
  assert.equal(stepBackEv.defaultPrevented, true);
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Alpha", "ArrowLeft steps viewer back");
  const stepEv = stub.dispatch(doc.activeElement, "keydown", { key: "ArrowRight" });
  assert.equal(stepEv.defaultPrevented, true);
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Beta", "ArrowRight steps viewer");
  const img = root.querySelector(".pxd-ql__img");
  img.naturalWidth = 400;
  img.naturalHeight = 300;
  stub.dispatch(img, "load");
  const tfBefore = img.style.transform;
  const plusEv = stub.dispatch(doc.activeElement, "keydown", { key: "+" });
  assert.equal(plusEv.defaultPrevented, true);
  assert.notEqual(img.style.transform, tfBefore, "+ zooms picture");
  const zeroEv = stub.dispatch(doc.activeElement, "keydown", { key: "0" });
  assert.equal(zeroEv.defaultPrevented, true);
  assert.equal(img.style.transform, tfBefore, "0 resets zoom");

  // Q closes Picture Viewer and restores focus to cardEl.
  stub.dispatch(doc.activeElement, "keydown", { key: "q" });
  assert.equal(root.querySelector(".pxd-quicklook"), null, "Q closes Picture Viewer");
  assert.ok(doc.activeElement === cardEl, "focus returns to prior element after viewer closes");
  assert.equal(win.listeners.get("keydown")?.size || 0, winKeyCountClosed, "no window listener left after viewer closes");

  // 2. Open Gallery via More -> Views -> Gallery -> focus moves to Close button; blocked keys do not leak or open card menu.
  const moreBtn = root.querySelector(".pxd-toolbar__more");
  assert.ok(moreBtn, "found More button");
  moreBtn.click();
  const galleryItem = [...root.querySelectorAll(".pxd-menu__item")].find((b) => !b.classList.contains("pxd-menu__item--parent") && /gallery/i.test(b.textContent || ""));
  assert.ok(galleryItem, "found Gallery menu item");
  cardEl.focus();
  galleryItem.click();
  const laterBox = root.querySelector(".pxd-later");
  assert.ok(laterBox && !laterBox.hidden, "Gallery opened");
  const closeBtn = laterBox.querySelector(".pxd-later__close");
  assert.ok(doc.activeElement === closeBtn, "Gallery focuses Close button");

  leaked.length = 0;
  for (const init of [...blockedKeys, { key: "ArrowLeft" }, { key: "ArrowRight" }]) {
    const ev = stub.dispatch(doc.activeElement, "keydown", init);
    assert.equal(ev.defaultPrevented, true, `Gallery prevents default for ${JSON.stringify(init)}`);
    assert.equal(ev.propagationStopped, true, `Gallery stops propagation for ${JSON.stringify(init)}`);
  }
  // Even if focus were on a card underneath, Shift+F10 must not open the card menu while Gallery is open.
  cardEl.focus();
  const f10Ev = stub.dispatch(cardEl, "keydown", { key: "F10", shiftKey: true });
  assert.equal(f10Ev.defaultPrevented, true);
  assert.equal(f10Ev.propagationStopped, true);
  closeBtn.focus();
  assert.deepEqual(leaked, [], "no blocked key leaks to Roam while Gallery is open");
  const menuAfterGallery = root.querySelector(".pxd-menu");
  assert.ok(!menuAfterGallery || menuAfterGallery.hidden, "Shift+F10 did not open card menu in Gallery");
  assert.equal(session.board.items.get("picA").x, 40, "Cmd+Z did not undo while Gallery is open");

  // Escape closes Gallery and restores focus; no window listener stays attached.
  stub.dispatch(doc.activeElement, "keydown", { key: "Escape" });
  assert.equal(laterBox.hidden, true, "Escape closes Gallery");
  assert.ok(doc.activeElement === cardEl, "focus returns to prior element after Gallery closes");
  assert.equal(win.listeners.get("keydown")?.size || 0, winKeyCountClosed, "no window listener left after Gallery closes");

  // 3. Single-picture viewer still swallows ArrowLeft / ArrowRight so they do not leak to Roam.
  const rig1 = makeStageRig();
  const singleCard = { uid: "s1", type: "card", kind: "image", string: "![Solo](https://example.test/solo.png)", content: [], target: { kind: "self", uid: "s1" } };
  const ql1 = createQuickLook({ doc: rig1.doc, root: rig1.root, win: rig1.win, host: {}, on: { pictures: () => [{ uid: "s1", url: "https://example.test/solo.png", name: "Solo" }] } });
  ql1.open(singleCard);
  for (const key of ["ArrowLeft", "ArrowRight"]) {
    const ev = rig1.stub.dispatch(rig1.doc.activeElement, "keydown", { key });
    assert.equal(ev.defaultPrevented, true, `single-picture viewer prevents default for ${key}`);
    assert.equal(ev.propagationStopped, true, `single-picture viewer stops propagation for ${key}`);
  }
  ql1.dispose();
  assert.equal(rig1.stub.listenerCount(), 0);

  // 4. When both are closed, typing in a Roam text box outside the board is unaffected.
  leaked.length = 0;
  outsideInput.focus();
  const outEv = stub.dispatch(outsideInput, "keydown", { key: " " });
  assert.equal(outEv.defaultPrevented, false, "outside text box Space is not prevented");
  assert.equal(outEv.propagationStopped, false, "outside text box Space is not stopped");
  assert.equal(leaked.length, 2, "outside key reaches Roam listeners normally");
});

test("WO-16a SF-1: window resize re-fits a fitted picture and clamps a zoomed picture inside new limits", () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const card = { uid: "r1", type: "card", kind: "image", string: "![Big](https://example.test/big.png)", content: [], target: { kind: "self", uid: "r1" } };
  const ql = createQuickLook({ doc, root, win, host: {} });
  ql.open(card);
  const stage = root.querySelector(".pxd-ql__image");
  const img = root.querySelector(".pxd-ql__img");
  let stageRect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 };
  stage.getBoundingClientRect = () => stageRect;

  img.naturalWidth = 1600;
  img.naturalHeight = 1200;
  stub.dispatch(img, "load");
  assert.equal(img.style.transform, pictureTransform(fitView({ width: 1600, height: 1200 }, { width: 800, height: 600 })));

  // Shrinking window re-fits a fitted picture (scale 0.5 -> 0.25).
  stageRect = { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 };
  stub.dispatch(win, "resize");
  assert.equal(img.style.transform, pictureTransform(fitView({ width: 1600, height: 1200 }, { width: 400, height: 300 })), "shrink re-fits fitted picture");

  // Enlarging window re-fits a fitted picture (scale 0.25 -> 0.75).
  stageRect = { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900, x: 0, y: 0 };
  stub.dispatch(win, "resize");
  assert.equal(img.style.transform, pictureTransform(fitView({ width: 1600, height: 1200 }, { width: 1200, height: 900 })), "enlarge re-fits fitted picture");

  // Zoom in at small stage (fitScale 0.25 -> zoom + to 0.3125), then enlarge stage (fitScale 0.75) -> scale rises to new fitScale floor.
  stageRect = { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 };
  stub.dispatch(win, "resize");
  stub.dispatch(win, "keydown", { key: "+" });
  const zoomedScale = 0.25 * 1.25;
  assert.ok(img.style.transform.includes(`scale(${zoomedScale})`), `zoomed to ${zoomedScale}: ${img.style.transform}`);
  stageRect = { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900, x: 0, y: 0 };
  stub.dispatch(win, "resize");
  assert.equal(img.style.transform, pictureTransform(fitView({ width: 1600, height: 1200 }, { width: 1200, height: 900 })), "zoomed picture below new fitScale clamps up to new fitScale");

  // Zoom well above fitScale (scale = 1.5), then shrink stage -> scale stays 1.5 and pan stays inside new bounds.
  stub.dispatch(win, "keydown", { key: "+" });
  stub.dispatch(win, "keydown", { key: "+" });
  stub.dispatch(win, "keydown", { key: "+" });
  const tfBig = img.style.transform;
  const scaleBeforeShrink = /scale\(([^)]+)\)/.exec(tfBig)?.[1];
  stageRect = { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 };
  stub.dispatch(win, "resize");
  assert.equal(/scale\(([^)]+)\)/.exec(img.style.transform)?.[1], scaleBeforeShrink, "zoomed-in picture keeps its scale when window shrinks");

  ql.dispose();
  assert.equal(stub.listenerCount(), 0);
});

test("WO-16a SF-2: Gallery Go to card for a picture inside a collapsed section lands on the section without unfolding it", async (t) => {
  const stub = createDomStub({ width: 1000, height: 800 });
  const restore = stub.install();
  const doc = stub.document;
  const win = stub.window;
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedBoard({
    uid: "boardSec1",
    props: { plexus: { v: 2 } },
    children: [
      {
        uid: "secCol",
        string: "Collapsed Section",
        props: { plexus: { type: "section", x: 2000, y: 1500, w: 600, h: 1200, collapsed: true } },
        children: [
          { uid: "picInSec", string: "![Hidden](https://example.test/hidden.png)", props: { plexus: { x: 100, y: 1000, w: 200, h: 200 } } },
        ],
      },
    ],
  });
  const session = acquireSession("boardSec1", { host, linkDelay: 0 });
  const mount = doc.createElement("div");
  mount.className = "pxd-mount";
  doc.body.append(mount);
  const view = mountBoardView({
    session,
    host: { ...host, renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {} },
    mountEl: mount,
    settings: { get: () => undefined },
    version: "3.41.0",
    autofocus: true,
  });
  t.after(() => {
    view.dispose();
    resetSessions();
    resetSharedBgBudget();
    restore();
  });
  stub.flushFrames();
  await settle();
  stub.flushIdle();
  stub.flushFrames();

  const root = view.root;
  root.querySelector(".pxd-toolbar__more").click();
  const galleryItem = [...root.querySelectorAll(".pxd-menu__item")].find((b) => !b.classList.contains("pxd-menu__item--parent") && /gallery/i.test(b.textContent || ""));
  assert.ok(galleryItem);
  galleryItem.click();
  const tile = root.querySelector('.pxd-later__tile[data-uid="picInSec"]');
  assert.ok(tile, "collapsed section picture appears in Gallery");
  stub.dispatch(tile, "dblclick");
  // Flush viewport animation frames.
  for (let i = 0; i < 30; i += 1) stub.flushFrames();

  assert.equal(session.board.items.get("secCol").collapsed, true, "section stays collapsed");
  assert.deepEqual(view.controller.getSelection().items, ["secCol"], "selection lands on the visible collapsed section");
  const vp = view.viewport();
  // Section visible bar sits at y = 1500..1544 (center ~1522); hidden card sat at y = 2500..2700 (center 2600).
  const centerWorldY = (400 - vp.y) / vp.zoom;
  assert.ok(Math.abs(centerWorldY - 1522) < 250, `viewport centered on collapsed section bar (got worldY=${centerWorldY}), not hidden card at 2600`);
});

test("WO-16a SF-3: Copy image on SVG falls back to canvas when createImageBitmap rejects; sizeless SVG fits and centers", async () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const pngOut = { type: "image/png", size: 88, tag: "svg-png" };
  let drawCalled = false;
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({ drawImage: () => { drawCalled = true; } });
      el.toBlob = (cb) => cb(pngOut);
    }
    return el;
  };
  win.createImageBitmap = async () => { throw new Error("DOMException: SVG not supported by createImageBitmap"); };
  win.fetch = async () => ({ ok: true, blob: async () => ({ type: "image/svg+xml", size: 42 }) });

  const card = { uid: "svg1", type: "card", kind: "image", string: "![Diagram](https://example.test/chart.svg)", content: [], target: { kind: "self", uid: "svg1" } };
  const ql = createQuickLook({ doc, root, win, host: {}, on: { toast: (m) => rig.toasts.push(m) } });
  ql.open(card);
  const stage = root.querySelector(".pxd-ql__image");
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 });
  const img = root.querySelector(".pxd-ql__img");
  // Sizeless SVG: naturalWidth === 0, naturalHeight === 0.
  img.naturalWidth = 0;
  img.naturalHeight = 0;
  stub.dispatch(img, "load");

  assert.ok(parseFloat(img.style.width) > 0 && parseFloat(img.style.height) > 0, "sizeless SVG gets explicit rendered box");
  assert.ok(img.style.transform && img.style.transform.includes("translate("), "sizeless SVG receives fitted/centered transform");
  assert.equal(root.querySelector(".pxd-ql__dims").hidden, true, "dims stay hidden when natural size is 0");
  const tfFit = img.style.transform;
  stub.dispatch(win, "keydown", { key: "+" });
  assert.notEqual(img.style.transform, tfFit, "zoom works on sizeless SVG");

  // Copy image falls back to imgEl canvas path when createImageBitmap throws on SVG.
  root.querySelector(".pxd-ql__copy-image").click();
  await settle();
  assert.equal(drawCalled, true, "canvas fallback drew rendered SVG <img>");
  assert.equal(rig.clipboardWrites.length, 1, "clipboard received re-encoded PNG");
  assert.equal(rig.clipboardWrites[0][0].data["image/png"], pngOut);
  assert.equal(rig.toasts.at(-1), "Copied image");

  ql.dispose();
  assert.equal(stub.listenerCount(), 0);
});

test("WO-16a SF-4: stepping onto a broken picture keeps step bar and renders async fallback blocks for the stepped card", async () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const p1 = { uid: "p1", url: "https://example.test/1.png", name: "Good 1" };
  const p2 = { uid: "p2", url: "https://example.test/2-broken.png", name: "Broken 2" };
  const p3 = { uid: "p3", url: "https://example.test/3.png", name: "Good 3" };
  const items = new Map([
    ["p1", { uid: "p1", type: "card", kind: "image", string: `![Good 1](${p1.url})`, content: [], target: { kind: "self", uid: "p1" } }],
    ["p2", { uid: "p2", type: "card", kind: "image", string: `![Broken 2](${p2.url})`, content: [], target: { kind: "self", uid: "p2" } }],
    ["p3", { uid: "p3", type: "card", kind: "image", string: `![Good 3](${p3.url})`, content: [], target: { kind: "self", uid: "p3" } }],
  ]);
  const rendered = [];
  let resolveTree = null;
  const host = {
    renderString: (el, s) => { el.textContent = s; rendered.push(s); },
    unmount() {},
    pullTree: (uid) => new Promise((r) => {
      if (uid === "p2") resolveTree = r;
      else r([]);
    }),
  };
  const ql = createQuickLook({
    doc,
    root,
    win,
    host,
    on: {
      pictures: () => [p1, p2, p3],
      itemOf: (uid) => items.get(uid) || null,
    },
  });

  ql.open(items.get("p1"));
  stub.dispatch(win, "keydown", { key: "ArrowRight" });
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Broken 2");

  // Trigger broken image on stepped card p2.
  const brokenImg = root.querySelector(".pxd-ql__img");
  assert.ok(brokenImg);
  stub.dispatch(brokenImg, "error");

  // Step bar stays alive and shows 2 / 3.
  const pill = root.querySelector(".pxd-ql__pill");
  assert.ok(pill, "step bar survives broken picture");
  assert.equal(root.querySelector(".pxd-ql__pages").textContent, "2 / 3");
  assert.ok(rendered.includes(`![Broken 2](${p2.url})`), "fallback renders stepped card string");

  // Async pullTree for stepped card p2 resolves -> children render!
  assert.ok(resolveTree, "pullTree called for stepped card p2");
  resolveTree([{ uid: "kid2", string: "Caption under broken picture", children: [] }]);
  await settle();
  assert.ok(rendered.includes("Caption under broken picture"), "async fallback children render for stepped card");

  // Stepping right from broken p2 reaches working p3 cleanly.
  stub.dispatch(win, "keydown", { key: "ArrowRight" });
  assert.equal(root.querySelector(".pxd-ql__title").textContent, "Good 3");
  assert.equal(root.querySelector(".pxd-ql__pages").textContent, "3 / 3");
  const img3 = root.querySelector(".pxd-ql__img");
  assert.ok(img3 && img3.src === p3.url, "working picture 3 mounts after stepping past broken picture 2");
  assert.ok(root.querySelector(".pxd-ql__copy-image"), "footer actions restored on working picture 3");

  ql.dispose();
  assert.equal(stub.listenerCount(), 0);
});

async function mountGalleryRig(t) {
  const stub = createDomStub({ width: 1000, height: 800 });
  const restore = stub.install();
  const doc = stub.document;
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Svy" });
  fake.seedBoard({
    uid: "boardK001",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "picA", string: "![Alpha](https://example.test/a.png)", props: { plexus: { x: 0, y: 0, w: 200, h: 200 } } },
    ],
  });
  const session = acquireSession("boardK001", { host, linkDelay: 0 });
  const mount = doc.createElement("div");
  mount.className = "pxd-mount";
  doc.body.append(mount);
  const outside = doc.createElement("textarea");
  doc.body.append(outside);
  const view = mountBoardView({
    session,
    host: { ...host, renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {} },
    mountEl: mount,
    settings: { get: () => undefined },
    version: "3.41.0",
    autofocus: true,
  });
  t.after(() => {
    view.dispose();
    resetSessions();
    resetSharedBgBudget();
    restore();
  });
  stub.flushFrames();
  await settle();
  stub.flushIdle();
  stub.flushFrames();
  const root = view.root;
  const cardEl = root.querySelector('[data-uid="picA"]');
  return { stub, doc, root, view, outside, cardEl };
}

test("WO-16c #1: keys typed in a text field outside the Gallery or the viewer are left alone", async (t) => {
  const { stub, doc, root, view, outside, cardEl } = await mountGalleryRig(t);
  const reached = [];
  const onBubble = (ev) => { reached.push(ev.key); };
  doc.addEventListener("keydown", onBubble);
  t.after(() => doc.removeEventListener("keydown", onBubble));

  root.querySelector(".pxd-toolbar__more").click();
  const galleryItem = [...root.querySelectorAll(".pxd-menu__item")].find((b) => !b.classList.contains("pxd-menu__item--parent") && /gallery/i.test(b.textContent || ""));
  cardEl.focus();
  galleryItem.click();
  const box = root.querySelector(".pxd-later");
  assert.ok(box && !box.hidden, "Gallery opened");
  outside.focus();
  for (const init of [{ key: " " }, { key: "ArrowDown" }, { key: "Home" }, { key: "z", metaKey: true }]) {
    reached.length = 0;
    const ev = stub.dispatch(outside, "keydown", init);
    assert.equal(ev.defaultPrevented, false, `Gallery leaves ${JSON.stringify(init)} alone in a text field`);
    assert.deepEqual(reached, [init.key], `${JSON.stringify(init)} reaches the document in the bubble phase`);
  }
  stub.dispatch(box.querySelector(".pxd-later__close"), "keydown", { key: "Escape" });
  assert.equal(box.hidden, true, "Escape still closes the Gallery");

  // Viewer: q in an outside input does not close it; q on the viewer does.
  cardEl.focus();
  view.controller.select(["picA"]);
  stub.dispatch(cardEl, "keydown", { key: "q" });
  const ql = root.querySelector(".pxd-quicklook");
  assert.ok(ql, "viewer open");
  const input = doc.createElement("input");
  doc.body.append(input);
  input.focus();
  reached.length = 0;
  const qEv = stub.dispatch(input, "keydown", { key: "q" });
  assert.ok(root.querySelector(".pxd-quicklook"), "viewer stays open when q is typed in an outside input");
  assert.equal(qEv.defaultPrevented, false);
  assert.deepEqual(reached, ["q"]);
  stub.dispatch(ql, "keydown", { key: "q" });
  assert.equal(root.querySelector(".pxd-quicklook"), null, "q on the viewer still closes it");
});

test("WO-16c #2: Gallery scroll keys scroll the body in place and are still prevented", async (t) => {
  const { stub, root, cardEl } = await mountGalleryRig(t);
  root.querySelector(".pxd-toolbar__more").click();
  const galleryItem = [...root.querySelectorAll(".pxd-menu__item")].find((b) => !b.classList.contains("pxd-menu__item--parent") && /gallery/i.test(b.textContent || ""));
  cardEl.focus();
  galleryItem.click();
  const box = root.querySelector(".pxd-later");
  const body = box.querySelector(".pxd-later__body");
  body._rect = { left: 0, top: 0, width: 500, height: 400, right: 500, bottom: 400, x: 0, y: 0 };
  body.scrollHeight = 2000;
  body.scrollTop = 0;
  const press = (init) => {
    const ev = stub.dispatch(box.querySelector(".pxd-later__close"), "keydown", init);
    assert.equal(ev.defaultPrevented, true, `${JSON.stringify(init)} prevented`);
    assert.equal(ev.propagationStopped, true);
  };
  press({ key: "PageDown" });
  assert.equal(body.scrollTop, 360, "Page Down moves 90% of the body height");
  press({ key: "ArrowDown" });
  assert.equal(body.scrollTop, 400, "Arrow Down moves 40");
  press({ key: " " });
  assert.equal(body.scrollTop, 760);
  press({ key: " ", shiftKey: true });
  assert.equal(body.scrollTop, 400, "Shift+Space goes up");
  press({ key: "ArrowUp" });
  assert.equal(body.scrollTop, 360);
  press({ key: "PageUp" });
  assert.equal(body.scrollTop, 0);
  press({ key: "End" });
  assert.equal(body.scrollTop, 1600, "End goes to the bottom");
  press({ key: "Home" });
  assert.equal(body.scrollTop, 0, "Home goes to the top");
  press({ key: "z", metaKey: true });
  assert.equal(body.scrollTop, 0, "Cmd+Z scrolls nothing");
});

test("WO-16c #3: viewer scroll keys scroll a text preview; a picture on the stage scrolls nothing", () => {
  const rig = makeStageRig();
  const { stub, doc, root, win } = rig;
  const textItem = { uid: "t1", type: "card", kind: "text", string: "Long note", content: [], target: { kind: "self", uid: "t1" } };
  const ql = createQuickLook({ doc, root, win, host: { renderString: (el, s) => { el.textContent = s; }, unmount() {}, pullTree: () => [] }, on: {} });
  ql.open(textItem);
  const body = root.querySelector(".pxd-ql__body");
  body._rect = { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 };
  body.scrollHeight = 1500;
  body.scrollTop = 0;
  const ev = stub.dispatch(doc.activeElement, "keydown", { key: "PageDown" });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(body.scrollTop, 270, "Page Down scrolls the text preview by 90%");
  stub.dispatch(doc.activeElement, "keydown", { key: "End" });
  assert.equal(body.scrollTop, 1200);
  ql.dispose();

  const pic = { uid: "p1", url: "https://example.test/1.png", name: "One" };
  const picItem = { uid: "p1", type: "card", kind: "image", string: `![One](${pic.url})`, content: [], target: { kind: "self", uid: "p1" } };
  const ql2 = createQuickLook({ doc, root, win, host: {}, on: { pictures: () => [pic] } });
  ql2.open(picItem);
  const body2 = root.querySelector(".pxd-ql__body");
  body2._rect = { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 };
  body2.scrollHeight = 1500;
  body2.scrollTop = 0;
  const ev2 = stub.dispatch(doc.activeElement, "keydown", { key: "PageDown" });
  assert.equal(ev2.defaultPrevented, true, "Page Down is still prevented on a picture");
  assert.equal(body2.scrollTop, 0, "nothing scrolls on the picture stage");
  ql2.dispose();
  assert.equal(stub.listenerCount(), 0);
});
