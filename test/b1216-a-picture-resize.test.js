// Unit A (b1216): freshly pasted/uploaded picture cards follow card resize immediately,
// including after async encrypted decrypt, with wrappers/inline dimensions, during in-flight
// resize, and after editor paste — while keeping one-time auto-fit on first load.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";

const EXT_CSS = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function mountBoard(children = [], hostOverrides = {}, { bitmap = { width: 1120, height: 480 } } = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const origBitmap = globalThis.createImageBitmap;
  const bitmapFn = bitmap === null
    ? async () => { throw new Error("decode-failed"); }
    : async () => ({ width: bitmap.width, height: bitmap.height, close() {} });
  stub.window.createImageBitmap = bitmapFn;
  globalThis.createImageBitmap = bitmapFn;
  const restoreDom = stub.install();
  const restore = () => {
    restoreDom();
    if (origBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = origBitmap;
  };

  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bA121601",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children,
  });
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    graphEncrypted: () => true,
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.dataset.rendered = uid; },
    unmount() {},
    ...hostOverrides,
  };
  const session = acquireSession("bA121601", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bA121601", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: () => undefined },
    version: "3.69.0",
  });
  const flush = async () => {
    stub.flushFrames();
    await tick(5);
    stub.flushIdle();
    stub.flushFrames();
  };
  return { stub, fake, host, session, view, flush, restore };
}

function dispatchPasteImage(f, file) {
  let prevented = false;
  f.stub.document.activeElement = f.view.root;
  f.stub.dispatch(f.stub.document, "paste", {
    target: f.view.root,
    clipboardData: {
      files: [file],
      items: [{ kind: "file", type: file.type, getAsFile: () => file }],
      getData: () => "",
    },
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  return prevented;
}

test("A-1 paste flow (encrypted renderString): freshly pasted picture unlocks wrapper & img dimensions on first resize", async () => {
  let mountAsyncImg = null;
  const f = mountBoard([], {
    uploadFile: async () => "https://firebasestorage.googleapis.com/v0/b/test/o/pasted.png.enc",
    renderString(node, text) {
      if (!text.includes("pasted.png.enc")) { node.textContent = text; return; }
      const doc = f.stub.document;
      const span = doc.createElement("span");
      const resize = doc.createElement("div");
      resize.className = "rm-inline-img__resize hoverparent";
      resize.style.width = "500px";
      const box = doc.createElement("div");
      box.className = "react-resizable";
      box.style.width = "500px";
      resize.append(box);
      span.append(resize);
      node.append(span);
      // Simulate Roam's encrypted $APP.GS decrypting asynchronously and an extension/wrapper
      // stamping the initial card box dimensions (278x119) onto an inner wrapper and the <img>.
      mountAsyncImg = () => {
        const innerWrap = doc.createElement("div");
        innerWrap.className = "ext-img-wrap";
        innerWrap.style.width = "278px";
        innerWrap.style.height = "119px";
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.setAttribute("width", "278");
        img.setAttribute("height", "119");
        img.style.width = "278px";
        img.style.height = "119px";
        img.style.maxWidth = "278px";
        img.naturalWidth = 1120;
        img.naturalHeight = 480;
        img.complete = true;
        innerWrap.append(img);
        box.append(innerWrap);
        f.stub.dispatch(img, "load", { bubbles: false });
        return { innerWrap, img };
      };
    },
  });
  try {
    await f.flush();
    const file = { name: "shot.png", type: "image/png" };
    assert.equal(dispatchPasteImage(f, file), true, "board paste handles clipboard image");
    for (let i = 0; i < 6; i += 1) await f.flush();

    const cards = [...f.session.board.items.values()].filter((it) => it.kind === "image");
    assert.equal(cards.length, 1, "pasted image creates one image card");
    const uid = cards[0].uid;
    const shell = f.view.root.querySelector(`.pxd-item[data-uid="${uid}"]`);
    assert.equal(Boolean(shell), true, "pasted image shell mounted");
    assert.equal(typeof mountAsyncImg, "function", "renderString mounted encrypted image host");

    const { innerWrap, img } = mountAsyncImg();
    await f.flush();

    // Drag the bottom-right corner grip to make the card much bigger.
    const r0 = f.session.rects.get(uid);
    const start = { x: r0.x + r0.w, y: r0.y + r0.h };
    const end = { x: start.x + 280, y: start.y + 120 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid, part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });

    assert.ok(parseFloat(shell.style.width) > r0.w + 200, "live resize grows card width");
    assert.equal(innerWrap.style.width, "100%", "live resize unlocks intermediate wrapper width to 100%");
    assert.equal(innerWrap.style.height, "100%", "live resize unlocks intermediate wrapper height to 100%");
    assert.equal(img.style.width, "100%", "live resize unlocks img width to 100%");
    assert.equal(img.style.height, "100%", "live resize unlocks img height to 100%");
    assert.equal(img.style.maxWidth, "100%", "live resize clears stale max-width on img");
    assert.equal(img.hasAttribute("width"), false, "live resize strips HTML width attribute on img");
    assert.equal(img.hasAttribute("height"), false, "live resize strips HTML height attribute on img");

    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await f.flush();
    assert.ok(f.session.board.items.get(uid).w > r0.w + 200, "committed width stays enlarged");
    assert.equal(innerWrap.style.width, "100%", "post-release wrapper width stays 100%");
    assert.equal(img.style.width, "100%", "post-release img width stays 100%");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("A-2 in-flight resize before decrypt finishes: user resize wins over auto-fit and late-loading img fills enlarged card", async () => {
  let mountLateImg = null;
  const f = mountBoard([], {
    uploadFile: async () => "https://firebasestorage.googleapis.com/v0/b/test/o/inflight.png.enc",
    renderString(node, text) {
      if (!text.includes("inflight.png.enc")) { node.textContent = text; return; }
      const doc = f.stub.document;
      const span = doc.createElement("span");
      const resize = doc.createElement("div");
      resize.className = "rm-inline-img__resize hoverparent";
      const box = doc.createElement("div");
      box.className = "react-resizable";
      resize.append(box);
      span.append(resize);
      node.append(span);
      mountLateImg = () => {
        const innerWrap = doc.createElement("div");
        innerWrap.style.width = "278px";
        innerWrap.style.height = "158px";
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.style.width = "278px";
        img.style.height = "158px";
        img.naturalWidth = 1200;
        img.naturalHeight = 600;
        img.complete = true;
        innerWrap.append(img);
        box.append(innerWrap);
        f.stub.dispatch(img, "load", { bubbles: false });
        return { innerWrap, img };
      };
    },
  }, { bitmap: null });
  try {
    await f.flush();
    dispatchPasteImage(f, { name: "late.png", type: "image/png" });
    for (let i = 0; i < 6; i += 1) await f.flush();

    const cards = [...f.session.board.items.values()].filter((it) => it.kind === "image");
    assert.equal(cards.length, 1, "card created while bitmap dimensions are unknown");
    const uid = cards[0].uid;
    assert.equal(f.session.canAutoFitImage(uid), true, "eligible for one-time auto-fit before user resizes");

    // Resize the card BEFORE the encrypted image finishes decrypting.
    const r0 = f.session.rects.get(uid);
    const start = { x: r0.x + r0.w, y: r0.y + r0.h };
    const end = { x: start.x + 240, y: start.y + 120 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid, part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await f.flush();

    const resizedW = f.session.board.items.get(uid).w;
    const resizedH = f.session.board.items.get(uid).h;
    assert.ok(resizedW > r0.w + 150, "in-flight resize enlarges card before image loads");

    // Now the encrypted image finishes decrypting and fires load.
    const { innerWrap, img } = mountLateImg();
    await f.flush();

    assert.equal(f.session.board.items.get(uid).w, resizedW, "late load does not clobber user resize width");
    assert.equal(f.session.board.items.get(uid).h, resizedH, "late load does not clobber user resize height");
    assert.equal(innerWrap.style.width, "100%", "late-mounted wrapper fills enlarged card width");
    assert.equal(innerWrap.style.height, "100%", "late-mounted wrapper fills enlarged card height");
    assert.equal(img.style.width, "100%", "late-mounted img fills enlarged card width");
    assert.equal(img.style.height, "100%", "late-mounted img fills enlarged card height");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("A-3 one-time auto-fit stays intact when dimensions are unknown and user does not resize before load", async () => {
  let mountImg = null;
  const f = mountBoard([], {
    uploadFile: async () => "https://firebasestorage.googleapis.com/v0/b/test/o/autofit.png.enc",
    renderString(node, text) {
      if (!text.includes("autofit.png.enc")) { node.textContent = text; return; }
      const doc = f.stub.document;
      const box = doc.createElement("div");
      box.className = "react-resizable";
      node.append(box);
      mountImg = () => {
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 1000;
        img.naturalHeight = 500; // 2:1
        img.complete = true;
        box.append(img);
        f.stub.dispatch(img, "load", { bubbles: false });
        return img;
      };
    },
  }, { bitmap: null });
  try {
    await f.flush();
    dispatchPasteImage(f, { name: "wide.png", type: "image/png" });
    for (let i = 0; i < 6; i += 1) await f.flush();

    const cards = [...f.session.board.items.values()].filter((it) => it.kind === "image");
    assert.equal(cards.length, 1);
    const uid = cards[0].uid;
    assert.equal(f.session.canAutoFitImage(uid), true);

    mountImg();
    await f.flush();

    const fitted = f.session.board.items.get(uid);
    // Default card width 280 -> inner 278 -> 2:1 height = 139 + 2 = 141.
    assert.equal(fitted.h, 141, `one-time auto-fit sizes 2:1 card height to 141, got ${fitted.h}`);
    assert.equal(f.session.canAutoFitImage(uid), false, "auto-fit runs once");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("A-4 CSS contract: hides Roam hover/resize/OCR controls, forces block display on wrappers, and covers wrappers inside .react-resizable", () => {
  assert.match(
    EXT_CSS,
    /\.pxd-item--image > \.pxd-item__body > \.pxd-item__media \.rm-inline-img__resize,\n[^{]*\.react-resizable \{[^}]*display:\s*block\s*!important/,
    "image wrappers override Roam's inline-block with display: block !important",
  );
  assert.match(
    EXT_CSS,
    /\.react-resizable > div,[^}]*width:\s*100%\s*!important[^}]*height:\s*100%\s*!important/s,
    "intermediate wrapper divs inside .react-resizable fill 100% x 100% !important",
  );
  assert.match(
    EXT_CSS,
    /\.pxd-item__media \.rm-inline-img__resize--hover,[^}]*\.pxd-item__media \.react-resizable-handle,[^}]*\.pxd-item__media \.image-extraction-icon-container[^}]*display:\s*none\s*!important/s,
    "Roam's real hover edit, resize handle, and OCR controls stay hidden inside image cards",
  );
  assert.match(
    EXT_CSS,
    /\.pxd-item--image > \.pxd-item__body > \.pxd-item__media \.rm-inline-img \{[^}]*object-fit:\s*contain\s*!important[^}]*object-position:\s*center\s*!important/s,
    "image object-fit and object-position use !important",
  );
});

test("A-5 edit exit from note placeholder to image markdown immediately mounts lone-image media and follows resize", async () => {
  const f = mountBoard(
    [{ uid: "edImg001", string: "", props: { plexus: { x: 40, y: 40, w: 280, h: 160 } } }],
    {
      renderBlock(node, uid) {
        const ta = f.stub.document.createElement("textarea");
        ta.className = "rm-block-input";
        ta.id = `block-input-main-${uid}`;
        ta.value = "";
        node.append(ta);
      },
      renderString(node, text) {
        if (!text.includes("typed.png.enc")) { node.textContent = text; return; }
        const doc = f.stub.document;
        const box = doc.createElement("div");
        box.className = "react-resizable";
        const wrap = doc.createElement("div");
        wrap.style.width = "278px";
        wrap.style.height = "158px";
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.naturalWidth = 800;
        img.naturalHeight = 400;
        img.complete = true;
        wrap.append(img);
        box.append(wrap);
        node.append(box);
      },
      // Delay updateString so exitEdit runs before the model catches up from Roam.
      updateString() { return new Promise(() => {}); },
    },
  );
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const shell = f.view.root.querySelector('.pxd-item[data-uid="edImg001"]');
    assert.equal(Boolean(shell), true, "blank note card mounted");
    f.view.controller.select(["edImg001"]);
    f.view.controller.handle({ type: "keydown", key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false });
    for (let i = 0; i < 4; i += 1) await f.flush();
    const ta = shell.querySelector("textarea");
    assert.equal(Boolean(ta), true, "editor textarea mounted");
    ta.value = "![](https://firebasestorage.googleapis.com/v0/b/test/o/typed.png.enc)";
    f.stub.dispatch(ta, "input", { target: ta });
    // Exit edit via Escape before the async graph echo lands.
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape", target: ta, preventDefault() {}, stopPropagation() {} });
    for (let i = 0; i < 4; i += 1) await f.flush();

    assert.equal(shell.classList.contains("pxd-item--image"), true, "exitEdit classifies card as pxd-item--image");
    assert.equal(shell.classList.contains("pxd-item--lone-image"), true, "exitEdit classifies card as pxd-item--lone-image");
    assert.equal(Boolean(shell.querySelector(".pxd-item__media")), true, "exitEdit mounts .pxd-item__media");
    const img = shell.querySelector(".pxd-item__media img");
    assert.equal(Boolean(img), true, "exitEdit renders picture inside .pxd-item__media");
    assert.equal(img.parentElement.style.width, "100%", "wrapper unlocked to 100%");
    assert.equal(img.style.width, "100%", "img unlocked to 100%");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
