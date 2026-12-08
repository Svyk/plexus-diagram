import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PANEL_GROUPS, isSecondaryTab, panelTabMeta } from "../src/model/panel-nav.js";
import { createPanel } from "../src/view/panel.js";
import { createPropsPanel } from "../src/view/props-panel.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };
const q = (root, sel) => root.querySelector(sel);
const qa = (root, sel) => [...root.querySelectorAll(sel)];

test("S5B model: Style tool lives under Tools in PANEL_GROUPS", () => {
  const tools = PANEL_GROUPS.find((g) => g.id === "tools");
  assert.ok(tools, "Tools group exists");
  assert.ok(tools.tabs.some((t) => t.id === "style"), "Style is listed under Tools");
  assert.equal(isSecondaryTab("style"), true);
  assert.equal(panelTabMeta("style")?.label, "Style");
  assert.ok(panelTabMeta("style")?.desc, "Style has a short description");
});

test("S5B panel: Tools -> Style mounts embedded style controls with selection scope pill and forwards callbacks", (t) => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const baseline = stub.listenerCount();
  const calls = [];
  const panel = createPanel({
    doc: stub.document,
    root,
    host: {},
    timers,
    on: {
      style: {
        setItemStyle: (p) => calls.push(["item", p]),
        resetItems: () => calls.push(["reset-items"]),
        setSectionStyle: (p) => calls.push(["section", p]),
        resetSections: () => calls.push(["reset-sections"]),
        setEdge: (p) => calls.push(["edge", p]),
        resetEdge: () => calls.push(["reset-edge"]),
        setDefaults: (p) => calls.push(["defaults", p]),
        resetDefaults: () => calls.push(["reset-defaults"]),
        setBackground: (p) => calls.push(["bg", p]),
      },
    },
  });
  t.after(() => { panel.dispose(); restore(); });

  // Open picker -> pick Style -> within 1 click of header
  panel.open("search");
  q(root, ".pxd-panel__picker-btn").click();
  const styleBtn = qa(root, ".pxd-panel__picker-item").find((b) => b.dataset.tab === "style");
  assert.ok(styleBtn, "Style appears inside Tools picker");
  styleBtn.click();
  assert.equal(panel.currentTab(), "style");
  assert.equal(q(root, ".pxd-panel__mru-btn").dataset.mruTab, "style");

  // Embedded style panel never sets pxd-root--props-open on root and has no floating toggle
  const embedded = q(root, ".pxd-panel__pane--style .pxd-props--embedded");
  assert.ok(embedded, "embedded props container renders inside Style pane");
  assert.equal(q(embedded, ".pxd-props__toggle"), null, "no floating collapse toggle inside right panel");
  assert.equal(root.classList.contains("pxd-root--props-open"), false, "no left-edge props-open root class");

  // Empty selection shows scope pill + defaults + diagram
  panel.setStyleState({ items: [], edge: null, board: { plexus: { v: 2 }, defaults: { section: {} } } });
  assert.match(q(embedded, ".pxd-props__scope")?.textContent || "", /board|default/i);
  assert.ok(q(embedded, '[data-group="defaults"]'));
  assert.ok(q(embedded, '[data-group="diagram"]'));

  // Card selection updates scope pill + forwards setItemStyle / resetItems
  panel.setStyleState({
    items: [{ uid: "c1", type: "card", fontSize: 14 }],
    edge: null,
    board: { plexus: { v: 2 }, defaults: { section: {} } },
  });
  assert.match(q(embedded, ".pxd-props__scope")?.textContent || "", /1 card/i);
  assert.ok(q(embedded, '[data-group="blocks"]'));
  q(embedded, ".pxd-props__inc").click();
  assert.deepEqual(calls.at(-1), ["item", { fontSize: 15 }]);
  q(embedded, ".pxd-props__reset").click();
  assert.deepEqual(calls.at(-1), ["reset-items"]);

  // Edge selection forwards setEdge and background forwards setBackground
  panel.setStyleState({
    items: [],
    edge: { uid: "e1", dir: "one", dash: "solid", route: "curve", weight: 1 },
    board: { plexus: { v: 2 } },
  });
  assert.match(q(embedded, ".pxd-props__scope")?.textContent || "", /connection/i);
  q(embedded, '[data-value="animated"]').click();
  assert.deepEqual(calls.at(-1), ["edge", { dash: "animated" }]);
  q(embedded, '[data-value="cross"]').click();
  assert.deepEqual(calls.at(-1), ["bg", { bg: "cross" }]);

  panel.dispose();
  assert.equal(stub.listenerCount(), baseline, "no leaked listeners after dispose");
});

test("S5B board-view: no floating left-edge .pxd-props on root; Style tab writes identically in one undo step", async (t) => {
  resetSessions();
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g-s5b" });
  fake.seedBoard({
    uid: "boardS5B1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardS5B01", string: "Alpha", props: { plexus: { x: 40, y: 40, w: 200, h: 100 } } },
    ],
  });
  const session = acquireSession("boardS5B1", { host, linkDelay: 0 });
  fake.clearLog();

  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ doc: stub.document, mountEl, session, host, fullscreen: true });
  t.after(() => {
    view.dispose();
    resetSessions();
    restore();
  });
  stub.flushFrames();

  // No floating left-edge .pxd-props directly under .pxd-root, and zero Roam writes on open
  assert.equal(fake.writesLog().length, 0, "zero Roam writes on board open");
  assert.equal(q(view.root, ".pxd-props:not(.pxd-props--embedded)"), null, "no floating left-edge .pxd-props");
  assert.equal(view.root.classList.contains("pxd-root--props-open"), false, "no pxd-root--props-open on root");

  // Open right panel -> switch to Style -> change board background -> writes plexus.bg in one undoable step
  q(view.root, ".pxd-toolbar__add").click();
  const styleTab = qa(view.root, ".pxd-panel__tab").find((b) => b.dataset.tab === "style");
  assert.ok(styleTab, "Style tab reachable in panel");
  styleTab.click();
  assert.equal(fake.writesLog().length, 0, "opening Style tab writes nothing to Roam");

  const crossBtn = q(view.root, '.pxd-panel__pane--style [data-value="cross"]');
  assert.ok(crossBtn, "Diagram texture Cross button exists in Style pane");
  crossBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fake.props("boardS5B1").plexus.bg, "cross", "Style tab writes board background");
  assert.equal(fake.writesLog().filter((e) => e[0] === "update").length, 1, "one undoable write");

  // Single-write Style mutation maps to one native Roam undo step
  fake.calls.length = 0;
  await session.undo();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 1, "one native undo step for the Style write");

  // Selecting a card refreshes the Style tab live and writes setItemStyle in one step
  fake.clearLog();
  const cardEl = q(view.root, '.pxd-item[data-uid="cardS5B01"]');
  assert.ok(cardEl, "card shell mounted");
  stub.dispatch(cardEl, "pointerdown", { button: 0, clientX: 60, clientY: 60, pointerId: 1 });
  stub.dispatch(stub.document, "pointerup", { clientX: 60, clientY: 60, pointerId: 1 });
  stub.flushFrames();
  const incBtn = q(view.root, '.pxd-panel__pane--style [data-group="blocks"] .pxd-props__inc');
  assert.ok(incBtn, "Blocks group appears when a card is selected");
  incBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fake.props("cardS5B01").plexus.fontSize, 15, "Style tab writes card fontSize");
  assert.equal(fake.writesLog().filter((e) => e[0] === "update").length, 1, "one write for card style");
});

test("S5B CSS: rail.css removes pxd-root--props-open legend workarounds; props.css styles embedded mode in light and dark", () => {
  const railCss = readFileSync(new URL("../src/css/rail.css", import.meta.url), "utf8");
  const propsCss = readFileSync(new URL("../src/css/props.css", import.meta.url), "utf8");
  assert.doesNotMatch(railCss, /pxd-root--props-open/, "rail.css drops the 4 pxd-root--props-open legend workarounds");
  assert.match(propsCss, /\.pxd-props--embedded/);
  assert.match(propsCss, /\.pxd-props__scope/);
});

test("S5B embedded createPropsPanel works directly without root classes or ResizeObserver", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  const box = stub.document.createElement("div");
  root.append(box);
  stub.document.body.append(root);
  const embedded = createPropsPanel({ doc: stub.document, root, container: box, embedded: true, on: {} });
  assert.equal(root.classList.contains("pxd-root--props-open"), false);
  assert.ok(box.contains(embedded.el));
  embedded.dispose();
  assert.equal(box.contains(embedded.el), false);
});
