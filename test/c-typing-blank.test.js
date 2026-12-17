// Unit C: picture cards (.enc/blob: images and media cards), Roam Grid tables, and inline PDF readers
// must stay mounted and visible (never clone-blanked or torn down) while typing in another card,
// while ordinary text/note cards still quiet into .pxd-quiet clones.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const visible = { x: -2000, y: -2000, w: 4000, h: 4000 };

const rawBoard = (children) => ({
  ":block/uid": "boardC001",
  ":block/string": "{{[[diagram]]:UnitC}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});

const cardNode = (uid, string, x, y = 0, order = 0, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 280, ":h": 180 } },
  ":block/children": children,
});

const tableCardNode = (uid, caption, tableUid, x, order = 0) => cardNode(uid, caption, x, 0, order, [
  {
    ":block/uid": tableUid,
    ":block/string": "{{[[table]]}}",
    ":block/order": 0,
    ":block/children": [
      {
        ":block/uid": `${tableUid}r1`,
        ":block/string": "Header",
        ":block/order": 0,
        ":block/children": [
          { ":block/uid": `${tableUid}c1`, ":block/string": "Cell 1", ":block/order": 0, ":block/children": [] },
        ],
      },
    ],
  },
]);

function setup({ children, renderString, renderBlock, blockString, graphEncrypted = true } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const connected = new Set();
  const unmounted = [];
  const host = {
    connected,
    unmounted,
    graphEncrypted: () => graphEncrypted,
    renderString(node, string) {
      connected.add(node);
      if (renderString) return renderString(doc, node, string);
      const span = doc.createElement("span");
      span.textContent = string;
      node.append(span);
    },
    renderBlock(node, uid, opts) {
      connected.add(node);
      if (renderBlock) return renderBlock(doc, node, uid, opts);
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
    unmount(node) {
      if (node) {
        connected.delete(node);
        unmounted.push(node);
      }
    },
    blockString: blockString || (() => null),
    pullTree: () => [],
    pullBoard: () => null,
    pageUid: (title) => `uid-${title}`,
    openBlock() {},
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: {} },
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idleQueue = [];
  const frames = [];
  const timers = {
    idle(fn) {
      idleQueue.push(fn);
      return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); };
    },
    frame(fn) {
      frames.push(fn);
      return () => { const i = frames.indexOf(fn); if (i >= 0) frames.splice(i, 1); };
    },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard(rawBoard(children));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flushIdle = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 200) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });
  };
  const flushFrames = () => {
    stub.flushFrames();
    const batch = frames.splice(0, frames.length);
    for (const fn of batch) fn();
  };
  const settle = async (promise) => {
    let done = false;
    let value;
    promise.then((v) => { done = true; value = v; });
    for (let i = 0; i < 400 && !done; i += 1) {
      flushFrames();
      await new Promise((res) => setTimeout(res, 2));
    }
    assert.equal(done, true);
    return value;
  };
  return {
    stub, doc, host, r, board, flushIdle, flushFrames, settle,
    done() { r.dispose(); restore(); noteSpeedFlags(null); },
  };
}

test("C1: typing in another card keeps blob: (.enc) picture cards and block-ref images mounted while text cards still quiet", async () => {
  const h = setup({
    children: [
      cardNode("encImg001", "![](https://firebasestorage.googleapis.com/o/slide1.png.enc)", 0, 0, 0),
      cardNode("refImg001", "((srcImg001))", 320, 0, 1),
      cardNode("noteBlob1", "![](https://firebasestorage.googleapis.com/o/slide2.png.enc) #tag", 640, 0, 2),
      cardNode("txtCard01", "Plain text neighbour", 960, 0, 3),
      cardNode("editCard1", "Typing here", 1280, 0, 4),
    ],
    blockString: (uid) => (uid === "srcImg001" ? "![](https://example.com/slide-ref.png)" : null),
    renderString(doc, node, string) {
      if (string.includes(".enc")) {
        const wrap = doc.createElement("div");
        wrap.className = "rm-inline-img__resize hoverparent";
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.setAttribute("src", "blob:https://roamresearch.com/fake-revoked-uuid");
        img.src = "blob:https://roamresearch.com/fake-revoked-uuid";
        img.complete = true;
        img.naturalWidth = 1200;
        wrap.append(img);
        node.append(wrap);
        return;
      }
      if (string.includes("slide-ref.png")) {
        const img = doc.createElement("img");
        img.className = "rm-inline-img";
        img.setAttribute("src", "https://example.com/slide-ref.png");
        img.src = "https://example.com/slide-ref.png";
        img.complete = true;
        img.naturalWidth = 800;
        node.append(img);
        return;
      }
      const span = doc.createElement("span");
      span.textContent = string;
      node.append(span);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 0.64, tier: "detail" });
    h.flushIdle();

    const encLive = h.r.shellOf("encImg001").querySelector(".pxd-rs__live");
    const refLive = h.r.shellOf("refImg001").querySelector(".pxd-rs__live");
    const noteBlobLive = h.r.shellOf("noteBlob1").querySelector(".pxd-rs__live");
    const txtLive = h.r.shellOf("txtCard01").querySelector(".pxd-rs__live");
    assert.equal(Boolean(encLive && refLive && noteBlobLive && txtLive), true);

    const entered = await h.settle(h.r.enterEdit("editCard1"));
    assert.equal(entered, true);

    // Encrypted blob: image cards, block-ref picture cards, and note cards with blob: images must stay live
    // (never clone-frozen into a broken revoked-blob <img>).
    assert.equal(h.host.connected.has(encLive), true, "encrypted picture card must stay mounted during edit");
    assert.equal(Boolean(h.r.shellOf("encImg001").querySelector(".pxd-quiet")), false, "encrypted picture card must not be clone-frozen");
    assert.equal(h.host.connected.has(refLive), true, "block-ref picture card must stay mounted during edit");
    assert.equal(Boolean(h.r.shellOf("refImg001").querySelector(".pxd-quiet")), false, "block-ref picture card must not be clone-frozen");
    assert.equal(h.host.connected.has(noteBlobLive), true, "note card with blob: img must stay mounted during edit");
    assert.equal(Boolean(h.r.shellOf("noteBlob1").querySelector(".pxd-quiet")), false, "note card with blob: img must not be clone-frozen");

    // Ordinary text sibling MUST still freeze into .pxd-quiet so typing speed stays fast.
    assert.equal(h.host.connected.has(txtLive), false, "plain text neighbour should still be quieted");
    assert.equal(Boolean(h.r.shellOf("txtCard01").querySelector(".pxd-quiet")), true, "plain text neighbour should carry .pxd-quiet clone");
  } finally {
    h.done();
  }
});

test("C2: typing in another card keeps mounted and hydrating Roam Grid tables live (never clone-blanked)", async () => {
  const h = setup({
    children: [
      tableCardNode("rgLive001", "Grid Live", "rgBlk001", 0, 0),
      tableCardNode("rgHydr001", "Grid Hydrating", "rgBlk002", 320, 1),
      cardNode("editCard2", "Typing here", 640, 0, 2),
    ],
    renderBlock(doc, node, uid, opts) {
      if (opts && opts.open === false && uid === "rgBlk001") {
        // Mounted Roam Grid: hidden native .rm-table + live .rg-root
        const rm = doc.createElement("div");
        rm.className = "rm-table rg-native-hidden";
        const rg = doc.createElement("section");
        rg.className = "rg-root";
        rg.setAttribute("data-roam-grid-uid", "rgBlk001");
        rg.textContent = "Grid cells";
        node.append(rm, rg);
        return;
      }
      if (opts && opts.open === false && uid === "rgBlk002") {
        // Hydrating Roam Grid: .rm-table is hidden by roam-grid-prepaint-guard before .rg-root mounts
        const rm = doc.createElement("div");
        rm.className = "rm-table";
        rm.style.visibility = "hidden";
        node.append(rm);
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 0.64, tier: "detail" });
    h.flushIdle();

    const liveGrid = h.r.shellOf("rgLive001").querySelector(".pxd-rs__live");
    const hydrGrid = h.r.shellOf("rgHydr001").querySelector(".pxd-rs__live");
    assert.equal(Boolean(liveGrid && hydrGrid), true);

    const entered = await h.settle(h.r.enterEdit("editCard2"));
    assert.equal(entered, true);

    assert.equal(h.host.connected.has(liveGrid), true, "mounted Roam Grid table must stay live during edit");
    assert.equal(Boolean(h.r.shellOf("rgLive001").querySelector(".pxd-quiet")), false, "mounted Roam Grid table must not be clone-frozen");
    assert.equal(h.host.connected.has(hydrGrid), true, "prepaint-hidden hydrating Roam Grid must stay live during edit");
    assert.equal(Boolean(h.r.shellOf("rgHydr001").querySelector(".pxd-quiet")), false, "hydrating Roam Grid must not be frozen blank");
  } finally {
    h.done();
  }
});

test("C3: typing in another card keeps inline PDF readers and decrypting image wrappers mounted", async () => {
  noteSpeedFlags({ posters: false });
  const h = setup({
    children: [
      cardNode("pdfCard01", "{{[[pdf]]: https://firebasestorage.googleapis.com/o/doc.pdf}}", 0, 0, 0),
      cardNode("encWait01", "Decrypting ![](https://firebasestorage.googleapis.com/o/wait.png.enc)", 320, 0, 1),
      cardNode("editCard3", "Typing here", 640, 0, 2),
    ],
    renderString(doc, node, string) {
      if (string.includes("wait.png.enc")) {
        // Roam wrapper rendered before async decryption inserts <img>
        const wrap = doc.createElement("div");
        wrap.className = "rm-inline-img__resize hoverparent";
        node.append(wrap);
        return;
      }
      const span = doc.createElement("span");
      span.textContent = string;
      node.append(span);
    },
    renderBlock(doc, node, uid) {
      if (uid === "pdfCard01") {
        // Inline Roam PDF viewer before pdf.js mounts its <canvas>
        const pdf = doc.createElement("div");
        pdf.className = "rm-pdf-container";
        const viewer = doc.createElement("div");
        viewer.className = "rm-pdf-viewer-container";
        pdf.append(viewer);
        node.append(pdf);
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 0.64, tier: "detail" });
    h.flushIdle();

    const pdfLive = h.r.shellOf("pdfCard01").querySelector(".pxd-rs__live");
    const encWaitLive = h.r.shellOf("encWait01").querySelector(".pxd-rs__live");
    assert.equal(Boolean(pdfLive && encWaitLive), true);

    const entered = await h.settle(h.r.enterEdit("editCard3"));
    assert.equal(entered, true);

    assert.equal(h.host.connected.has(pdfLive), true, "inline PDF reader must stay mounted during edit");
    assert.equal(Boolean(h.r.shellOf("pdfCard01").querySelector(".pxd-quiet")), false, "inline PDF reader must not be clone-frozen");
    assert.equal(h.host.connected.has(encWaitLive), true, "decrypting image wrapper without <img> yet must stay mounted");
    assert.equal(Boolean(h.r.shellOf("encWait01").querySelector(".pxd-quiet")), false, "decrypting image wrapper must not be frozen blank");
  } finally {
    h.done();
  }
});
