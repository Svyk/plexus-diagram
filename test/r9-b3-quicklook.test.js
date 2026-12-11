// R9 B3: Space on a roam-plexus drawing or shape in the library shows its picture. A drawing macro never reaches
// renderString or renderBlock (that would start Roam's and roam-plexus's own renderers inside the preview).
import assert from "node:assert/strict";
import test from "node:test";

import { libraryQuickItem } from "../src/model/library.js";
import { createQuickLook } from "../src/view/quicklook.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(libraryPicture) {
  const stub = createDomStub();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const calls = { renderString: 0, renderBlock: 0, pullTree: 0, blockString: 0, pictures: [] };
  const host = {
    renderString(n, s) { calls.renderString += 1; n.textContent = s; },
    renderBlock() { calls.renderBlock += 1; },
    unmount() {},
    pullTree: () => { calls.pullTree += 1; return []; },
    blockString: () => { calls.blockString += 1; return "{{[[excalidraw]]}}"; },
    pagePreview: () => ({ exists: false }),
  };
  const on = libraryPicture === undefined ? {} : {
    libraryPicture: (pic) => { calls.pictures.push(pic); return libraryPicture(pic); },
  };
  const ql = createQuickLook({ doc: stub.document, root, host, on });
  return { stub, root, ql, calls };
}

const drawing = () => libraryQuickItem({ string: "((drw000001))", kind: "drawing", text: "Garden plan" });
const shape = () => libraryQuickItem({ string: "((shp000001))", kind: "shape", text: "Arrow" });

test("B3: a library drawing shows its picture as an <img>, with no Roam render", async () => {
  const f = setup(async () => "data:image/png;base64,AAAA");
  assert.equal(f.ql.open(drawing()), true);
  await tick();
  const img = f.root.querySelector(".pxd-quicklook img");
  assert.ok(img, "a picture");
  assert.equal(img.getAttribute("src") || img.src, "data:image/png;base64,AAAA");
  assert.deepEqual(f.calls.pictures, [{ kind: "drawing", uid: "drw000001" }]);
  assert.equal(f.root.querySelector(".pxd-ql__title").textContent, "Garden plan");
  assert.equal(f.calls.renderString, 0, "no renderString");
  assert.equal(f.calls.renderBlock, 0, "no renderBlock");
  assert.equal(f.calls.pullTree, 0, "no block tree read");
});

test("B3: a library shape shows its SVG picture, with no Roam render", async () => {
  const f = setup(async () => "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E");
  f.ql.open(shape());
  await tick();
  const img = f.root.querySelector(".pxd-quicklook img");
  assert.ok(img);
  assert.match(String(img.getAttribute("src") || img.src), /^data:image\/svg\+xml/);
  assert.deepEqual(f.calls.pictures, [{ kind: "shape", uid: "shp000001" }]);
  assert.equal(f.calls.renderString + f.calls.renderBlock, 0);
});

test("B3: no picture shows the name and No preview, never a Roam render", async () => {
  const f = setup(async () => null);
  f.ql.open(drawing());
  await tick();
  assert.equal(f.root.querySelector(".pxd-quicklook img"), null);
  const text = f.root.querySelector(".pxd-ql__body").textContent;
  assert.match(text, /Garden plan/);
  assert.match(text, /No preview/);
  assert.equal(f.calls.renderString + f.calls.renderBlock + f.calls.pullTree, 0);
});

test("B3: a failing or missing picture hook still gives No preview and no render", async () => {
  const thrown = setup(() => { throw new Error("gone"); });
  thrown.ql.open(drawing());
  await tick();
  assert.match(thrown.root.querySelector(".pxd-ql__body").textContent, /No preview/);
  const rejected = setup(() => Promise.reject(new Error("gone")));
  rejected.ql.open(shape());
  await tick();
  assert.match(rejected.root.querySelector(".pxd-ql__body").textContent, /No preview/);
  const none = setup(undefined);
  none.ql.open(drawing());
  await tick();
  assert.match(none.root.querySelector(".pxd-ql__body").textContent, /No preview/);
  for (const f of [thrown, rejected, none]) assert.equal(f.calls.renderString + f.calls.renderBlock + f.calls.pullTree, 0);
});

test("B3: closing before the picture arrives paints nothing", async () => {
  let resolve;
  const f = setup(() => new Promise((r) => { resolve = r; }));
  const item = drawing();
  f.ql.open(item);
  assert.equal(f.ql.close(), true);
  resolve("data:image/png;base64,AAAA");
  await tick();
  assert.equal(f.root.querySelector(".pxd-quicklook"), null);
  assert.equal(f.root.querySelector("img"), null);
  // The same item opened again shows only its own answer once.
  let second;
  f.calls.pictures.length = 0;
  const g = setup(() => new Promise((r) => { second = r; }));
  g.ql.open(item);
  const firstResolve = second;
  g.ql.close();
  g.ql.open(item);
  firstResolve("data:image/png;base64,OLD");
  await tick();
  assert.equal(g.root.querySelector("img"), null, "the first answer does not paint into the second look");
  second("data:image/png;base64,NEW");
  await tick();
  const imgs = g.root.querySelectorAll("img");
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute("src") || imgs[0].src, "data:image/png;base64,NEW");
});
