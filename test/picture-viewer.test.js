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
import { createDomStub } from "./fixtures/dom-stub.js";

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
