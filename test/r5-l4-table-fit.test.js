// L4-fix D1: table card fit height must cover all non-outline chrome in the scroller (no scrollbar after fit),
// while still never measuring the hidden .rm-block-children outline, whether the {{[[table]]}} block is open or closed.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { fitTableHost } from "../src/view/table-card.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function makeTableDom(doc, {
  hostW = 280,
  hostH = 200,
  tableW = 260,
  tableH = 120,
  chromeH = 12,
  blockOpen = false,
  outlineHidden = true,
  outlineH = 240,
} = {}) {
  const hostEl = doc.createElement("div");
  hostEl.className = "pxd-roam-table";
  hostEl._rect = { left: 0, top: 0, width: hostW, height: hostH, right: hostW, bottom: hostH };
  const fit = doc.createElement("div");
  fit.className = "pxd-roam-table__fit";
  const live = doc.createElement("div");
  live.className = "pxd-rs__live";
  const api = doc.createElement("div");
  api.className = "rm-api-render--block";
  const container = doc.createElement("div");
  container.className = "roam-block-container";
  const main = doc.createElement("div");
  main.className = "rm-block-main";
  const wrap = doc.createElement("div");
  wrap.className = "roam-table";
  const table = doc.createElement("table");
  table.scrollWidth = tableW;
  table.scrollHeight = tableH;
  wrap.append(table);
  main.append(wrap);
  main.scrollWidth = tableW;
  main.scrollHeight = tableH + chromeH;
  container.append(main);
  if (blockOpen) {
    const kids = doc.createElement("div");
    kids.className = "rm-block-children";
    kids.textContent = "Item > Qty > Note";
    kids.scrollHeight = outlineH;
    if (outlineHidden) kids.style.display = "none";
    container.append(kids);
  }
  api.append(container);
  live.append(api);
  fit.append(live);
  fit.scrollWidth = tableW;
  fit.scrollHeight = tableH + chromeH + (blockOpen && !outlineHidden ? outlineH : 0);
  hostEl.append(fit);
  // Real browser scroller: scrollHeight is max(clientHeight, contentHeight) unless height is "auto".
  Object.defineProperty(hostEl, "scrollHeight", {
    configurable: true,
    get() {
      const content = fit.scrollHeight;
      if (hostEl.style.height === "auto") return content;
      return Math.max(hostEl.clientHeight, content);
    },
  });
  return { hostEl, fit, live, main, table };
}

test("L4-D1: fitTableHost includes non-outline scroller chrome (120 + 12 = 132) for closed and open hidden-outline tables", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  try {
    // Block closed: no .rm-block-children, table 120 + 12 px non-outline chrome.
    const closed = makeTableDom(doc, { tableH: 120, chromeH: 12, blockOpen: false });
    fitTableHost(closed.hostEl, closed.fit, closed.live, { w: 306, h: 200 });
    assert.equal(closed.hostEl.__pxdScaledH, 132, "closed block measures table (120) + chrome (12) = 132");
    assert.equal(closed.hostEl.style.height, "", "restores host inline height after measuring");

    // Block open with CSS-hidden outline (display: none): still 132, never 132 + 240.
    const openHidden = makeTableDom(doc, { tableH: 120, chromeH: 12, blockOpen: true, outlineHidden: true, outlineH: 240 });
    fitTableHost(openHidden.hostEl, openHidden.fit, openHidden.live, { w: 306, h: 200 });
    assert.equal(openHidden.hostEl.__pxdScaledH, 132, "open block with hidden outline measures 132, not 372");

    // Block open in a stub where CSS did not hide .rm-block-children: outline (240) is ignored, .rm-block-main chrome (12) still counts.
    const openStub = makeTableDom(doc, { tableH: 120, chromeH: 12, blockOpen: true, outlineHidden: false, outlineH: 240 });
    fitTableHost(openStub.hostEl, openStub.fit, openStub.live, { w: 306, h: 200 });
    assert.equal(openStub.hostEl.__pxdScaledH, 132, "unhidden outline stub ignores outline (240) and keeps non-outline chrome (12)");

    // Non-outline wrapper chrome living outside .rm-block-main (e.g. .roam-block-container / host padding) with hidden outline.
    const outerChrome = makeTableDom(doc, { tableH: 120, chromeH: 0, blockOpen: true, outlineHidden: true, outlineH: 240 });
    outerChrome.fit.scrollHeight = 132;
    fitTableHost(outerChrome.hostEl, outerChrome.fit, outerChrome.live, { w: 306, h: 200 });
    assert.equal(outerChrome.hostEl.__pxdScaledH, 132, "non-outline chrome on fit/scroller counts when outline is hidden");

    // Wide scaled table (560 -> 280 = 0.5x): 132 * 0.5 = 66, marginBottom = -66px.
    const scaled = makeTableDom(doc, { hostW: 280, tableW: 560, tableH: 120, chromeH: 12, blockOpen: true, outlineHidden: true });
    fitTableHost(scaled.hostEl, scaled.fit, scaled.live, { w: 306, h: 200 });
    assert.equal(scaled.hostEl.__pxdScaledH, 66, "scaled height covers table + non-outline chrome (132 * 0.5)");
    assert.equal(scaled.fit.style.marginBottom, "-66px", "marginBottom cancels unscaled excess so scroller does not overflow");
  } finally {
    restore();
  }
});

test("L4-D1: double-click fit (measureContent) and release (tableFitHeightOf) leave no scroller overflow in light and dark", () => {
  for (const dark of [false, true]) {
    const stub = createDomStub();
    const restore = stub.install();
    const doc = stub.document;
    try {
      if (dark) doc.body.classList.add("bp3-dark");
      const root = doc.createElement("div");
      root.className = "pxd-root";
      const itemsLayer = doc.createElement("div");
      const sectionsLayer = doc.createElement("div");
      root.append(sectionsLayer, itemsLayer);
      doc.body.append(root);

      let mountedHost = null;
      const host = {
        renderString(node, string) { node.textContent = string; },
        renderBlock(el) {
          const api = doc.createElement("div");
          api.className = "rm-api-render--block";
          const blk = doc.createElement("div");
          blk.className = "roam-block-container";
          const main = doc.createElement("div");
          main.className = "rm-block-main";
          const rt = doc.createElement("div");
          rt.className = "roam-table";
          const tbl = doc.createElement("table");
          tbl.scrollWidth = 260;
          tbl.scrollHeight = 120;
          rt.append(tbl);
          main.append(rt);
          main.scrollWidth = 260;
          main.scrollHeight = 132; // table 120 + 12 px non-outline chrome
          const outline = doc.createElement("div");
          outline.className = "rm-block-children";
          outline.style.display = "none";
          outline.scrollHeight = 240;
          outline.textContent = "Item > Qty > Note";
          blk.append(main, outline);
          api.append(blk);
          el.append(api);
          const fitParent = el.parentElement;
          if (fitParent) {
            fitParent.scrollWidth = 260;
            fitParent.scrollHeight = 132;
            const tableHost = fitParent.parentElement;
            if (tableHost) {
              mountedHost = tableHost;
              Object.defineProperty(tableHost, "scrollHeight", {
                configurable: true,
                get() {
                  if (tableHost.style.height === "auto") return fitParent.scrollHeight;
                  return Math.max(tableHost.clientHeight, fitParent.scrollHeight);
                },
              });
            }
          }
        },
        unmount() {},
        blockString: () => null,
        pullTree: () => [],
        pullBoard: () => null,
        pageOutline: () => ({ exists: false, blocks: [] }),
        pageUid: () => null,
        linkedRefs: () => [],
        openPage() {},
        watchPage: () => () => {},
      };
      const idleQueue = [];
      const timers = {
        idle(fn) { idleQueue.push(fn); return () => {}; },
        later() { return () => {}; },
      };
      const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
      const board = buildBoard({
        ":block/uid": "bdTblL4D1",
        ":block/string": "{{[[diagram]]:Tbl}}",
        ":block/props": { ":plexus": { ":v": 2 } },
        ":block/children": [{
          ":block/uid": "tblCardL4",
          ":block/string": "{{[[table]]}}",
          ":block/order": 0,
          ":block/open": true,
          ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 300, ":h": 200 } },
          ":block/children": [{
            ":block/uid": "tblRowL4",
            ":block/string": "Item",
            ":block/order": 0,
          }],
        }],
      });
      r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
      r.setLod("detail", 1);
      r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
      while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });

      const fitH = r.tableFitHeightOf("tblCardL4", 300);
      assert.equal(r.measureContent("tblCardL4"), fitH, "double-click fit matches tableFitHeightOf");
      // Chrome is 22 px (default when header is hidden), so scroller clientHeight = fitH - 22.
      const chromeY = 22;
      const clientH = fitH - chromeY;
      assert.ok(mountedHost, "table host mounted");
      mountedHost._rect = { left: 0, top: 0, width: 278, height: clientH, right: 278, bottom: clientH };
      assert.ok(
        mountedHost.scrollHeight <= mountedHost.clientHeight,
        `dark=${dark}: after fit (h=${fitH}), scroller scrollHeight (${mountedHost.scrollHeight}) must be <= clientHeight (${mountedHost.clientHeight})`,
      );
      assert.ok(fitH < 200, `dark=${dark}: hidden outline must not inflate fit height (got ${fitH})`);
      r.dispose();
    } finally {
      restore();
    }
  }
});
