// L3-A Unit 3: table cards never show the {{[[table]]}} block's child outline and fit height measures only the table.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { planTableCreates } from "../src/model/roam-table.js";
import { createItemRenderer } from "../src/view/cards.js";
import { fitTableHost, mountRoamTable } from "../src/view/table-card.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const TABLE_CSS = fs.readFileSync(new URL("../src/css/table-card.css", import.meta.url), "utf8");

test("L3A-3: table-card.css hides the table block's child outline (.rm-block-children) and fold controls", () => {
  assert.match(
    TABLE_CSS,
    /\.pxd-roam-table\s+\.roam-block-container\s*>\s*\.rm-block-children[^{]*\{[^}]*display:\s*none\s*!important/s,
    "table card CSS hides .roam-block-container > .rm-block-children",
  );
  assert.match(
    TABLE_CSS,
    /\.pxd-roam-table\s+\.rm-block\s*>\s*\.rm-block-children[^{]*\{[^}]*display:\s*none\s*!important/s,
    "table card CSS hides .rm-block > .rm-block-children",
  );
  assert.match(
    TABLE_CSS,
    /\.pxd-roam-table\s+\.roam-block-container\s*>\s*\.rm-block-main\s*>\s*:is\(\.controls,\s*\.rm-block__controls\)[^{]*\{[^}]*display:\s*none/s,
    "table card CSS hides the table block's fold caret/controls",
  );
});

test("L3A-3: fitTableHost and tableFitHeightOf measure only the table, ignoring any expanded .rm-block-children", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  try {
    // Direct fitTableHost check: fit has inflated scrollHeight (360) from .rm-block-children, table itself is 120 tall.
    const hostEl = doc.createElement("div");
    hostEl.className = "pxd-roam-table";
    hostEl._rect = { left: 0, top: 0, width: 280, height: 200, right: 280, bottom: 200 };
    const fit = doc.createElement("div");
    fit.className = "pxd-roam-table__fit";
    fit.scrollWidth = 280;
    fit.scrollHeight = 360; // includes expanded child outline under the table
    const container = doc.createElement("div");
    container.className = "roam-block-container";
    const main = doc.createElement("div");
    main.className = "rm-block-main";
    const wrap = doc.createElement("div");
    wrap.className = "roam-table";
    const table = doc.createElement("table");
    table.scrollWidth = 260;
    table.scrollHeight = 120;
    wrap.append(table);
    main.append(wrap);
    const kids = doc.createElement("div");
    kids.className = "rm-block-children";
    kids.textContent = "Item > Qty > Note";
    container.append(main, kids);
    fit.append(container);
    hostEl.append(fit);

    fitTableHost(hostEl, fit, fit, { w: 306, h: 200 });
    assert.equal(hostEl.__pxdScaledH, 120, "unscaled table height measures table only (120), not fit outline (360)");

    // Scaled wide table (560 -> 280 = 0.5x): scaled height is 80 (160 * 0.5), not 200 (400 * 0.5).
    table.scrollWidth = 560;
    table.scrollHeight = 160;
    fit.scrollWidth = 560;
    fit.scrollHeight = 400;
    fitTableHost(hostEl, fit, fit, { w: 306, h: 200 });
    assert.equal(hostEl.__pxdScaledH, 80, "scaled table height measures table only");

    // Full renderer tableFitHeightOf / measureContent check (double-click fit).
    const root = doc.createElement("div");
    root.className = "pxd-root";
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    root.append(sectionsLayer, itemsLayer);
    doc.body.append(root);

    const host = {
      renderString(node, string) { node.textContent = string; },
      renderBlock(el, uid) {
        const api = doc.createElement("div");
        api.className = "rm-api-render--block";
        const blk = doc.createElement("div");
        blk.className = "roam-block-container";
        const m = doc.createElement("div");
        m.className = "rm-block-main";
        const rt = doc.createElement("div");
        rt.className = "roam-table";
        const tbl = doc.createElement("table");
        tbl.scrollWidth = 260;
        tbl.scrollHeight = 120;
        rt.append(tbl);
        m.append(rt);
        const outline = doc.createElement("div");
        outline.className = "rm-block-children";
        outline.textContent = "Item > Qty > Note";
        blk.append(m, outline);
        api.append(blk);
        el.append(api);
        const fitParent = el.parentElement;
        if (fitParent) {
          fitParent.scrollWidth = 260;
          fitParent.scrollHeight = 365;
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
      ":block/uid": "bdTblL3A3",
      ":block/string": "{{[[diagram]]:Tbl}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [{
        ":block/uid": "tblCard01",
        ":block/string": "{{[[table]]}}",
        ":block/order": 0,
        ":block/open": true,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 300, ":h": 260 } },
        ":block/children": [{
          ":block/uid": "tblRow001",
          ":block/string": "Item",
          ":block/order": 0,
          ":block/children": [{ ":block/uid": "tblCol001", ":block/string": "Qty", ":block/order": 0, ":block/children": [{ ":block/uid": "tblCol002", ":block/string": "Note", ":block/order": 0 }] }],
        }],
      }],
    });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });

    const fitH = r.tableFitHeightOf("tblCard01", 300);
    assert.ok(fitH > 120 && fitH < 200, `tableFitHeightOf must measure table only (~142px), got ${fitH}`);
    assert.equal(r.measureContent("tblCard01"), fitH, "double-click fit (measureContent) uses table-only fit height");
    r.dispose();
  } finally {
    restore();
  }
});

test("L3A-3: planTableCreates creates the {{[[table]]}} block closed (open: false)", () => {
  const plan = planTableCreates();
  assert.equal(plan.ops[1].string, "{{[[table]]}}");
  assert.equal(plan.ops[1].open, false, "{{[[table]]}} block itself starts collapsed");
});
