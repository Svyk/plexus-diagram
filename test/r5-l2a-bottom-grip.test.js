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
const PAGE_CSS = readFileSync(new URL("../src/css/page-card.css", import.meta.url), "utf8");

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("L2A-3: bottom connection port sits outside the bottom resize grip strip (zero overlap on standard and page cards)", () => {
  // Standard card: .pxd-grip--bottom spans [100% - 4px, 100% + 4px]; .pxd-port is 12px tall (margin-top -6px).
  const portMatch = /\.pxd-port--bottom\s*\{([^}]*)\}/.exec(EXT_CSS);
  assert.ok(portMatch, ".pxd-port--bottom rule exists in extension.css");
  const topOutMatch = /top:\s*calc\(100%\s*\+\s*(\d+(?:\.\d+)?)px\s*\*\s*var\(--pxd-inv-zoom,\s*1\)\)/.exec(portMatch[1]);
  assert.ok(topOutMatch, `.pxd-port--bottom must be offset outward below 100% (got: ${portMatch[1].trim()})`);
  const portCenterOut = Number(topOutMatch[1]);
  const portTopEdge = portCenterOut - 6; // margin-top: -6px
  assert.ok(portTopEdge >= 4, `bottom port top edge (${portTopEdge}px below card) must clear the 4px bottom grip overhang`);

  // Page card: .pxd-grip--bottom is 12px tall (bottom: -6px -> spans [100% - 6px, 100% + 6px]).
  const pagePortMatch = /\.pxd-item--page\s+\.pxd-port\.pxd-port--bottom\s*\{([^}]*)\}/.exec(PAGE_CSS);
  assert.ok(pagePortMatch, "page-card.css offsets .pxd-port--bottom clear of the 12px page bottom grip");
  const pageOutMatch = /top:\s*calc\(100%\s*\+\s*(\d+(?:\.\d+)?)px\s*\*\s*var\(--pxd-inv-zoom,\s*1\)\)/.exec(pagePortMatch[1]);
  assert.ok(pageOutMatch, `page-card .pxd-port--bottom must be offset outward (got: ${pagePortMatch[1].trim()})`);
  assert.ok(Number(pageOutMatch[1]) - 6 >= 6, "page-card bottom port top edge clears the 6px bottom grip overhang");
});

test("L2A-3: bottom grip resizes card and bottom port still connects an arrow to another card", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bL2Ag001",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      { uid: "cardG0001", string: "Card A", props: { plexus: { x: 40, y: 40, w: 240, h: 120 } } },
      { uid: "cardG0002", string: "Card B", props: { plexus: { x: 40, y: 260, w: 240, h: 120 } } },
    ],
  });
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.dataset.rendered = uid; },
    unmount() {},
  };
  const session = acquireSession("bL2Ag001", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bL2Ag001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: () => undefined },
    version: "3.55.0",
  });
  try {
    stub.flushFrames();
    await tick();
    stub.flushIdle();
    stub.flushFrames();

    const shellA = view.root.querySelector('.pxd-item[data-uid="cardG0001"]');
    const grip = shellA.querySelector(".pxd-grip--bottom");
    const port = shellA.querySelector(".pxd-port--bottom");
    assert.ok(grip && port, "both bottom grip and bottom port exist");

    // 1. Drag from the centre of the bottom grip resizes height (+60) and creates no edge.
    stub.dispatch(grip, "pointerdown", { button: 0, buttons: 1, pointerId: 1, clientX: 160, clientY: 160 });
    stub.dispatch(stub.document, "pointermove", { buttons: 1, pointerId: 1, clientX: 160, clientY: 220 });
    stub.dispatch(stub.document, "pointerup", { button: 0, buttons: 0, pointerId: 1, clientX: 160, clientY: 220 });
    await tick(10);
    stub.flushFrames();
    assert.equal(session.board.items.get("cardG0001").h, 180, "bottom grip drag resizes card");
    assert.equal(session.board.edges.size, 0, "bottom grip drag creates no arrow");

    // 2. Drag from the bottom port onto Card B creates a connecting arrow.
    const vp = view.viewport();
    const b = session.board.items.get("cardG0002");
    const bx = (b.x + b.w / 2) * vp.zoom + vp.x;
    const by = (b.y + b.h / 2) * vp.zoom + vp.y;
    stub.dispatch(port, "pointerdown", { button: 0, buttons: 1, pointerId: 2, clientX: bx, clientY: by - 80 });
    stub.dispatch(stub.document, "pointermove", { buttons: 1, pointerId: 2, clientX: bx, clientY: by });
    stub.dispatch(stub.document, "pointerup", { button: 0, buttons: 0, pointerId: 2, clientX: bx, clientY: by });
    await tick(10);
    stub.flushFrames();
    assert.equal(session.board.edges.size, 1, "dragging from bottom port connects Card A -> Card B");
    const [edge] = session.board.edges.values();
    assert.equal(edge.from, "cardG0001");
    assert.equal(edge.to, "cardG0002");
  } finally {
    view.dispose();
    restore();
  }
});
