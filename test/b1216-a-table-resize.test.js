// Unit A-2 (b1216): Roam Grid table cards (.pxd-roam-table--grid, .rg-root, [data-roam-grid-uid])
// and plain {{[[table]]}} cards follow card resize at once without a reload, including freshly
// created/pasted/dropped tables.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { fitTableHost, mountRoamTable } from "../src/view/table-card.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";

const TABLE_CSS = readFileSync(new URL("../src/css/table-card.css", import.meta.url), "utf8");

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function mountBoard(children = [], hostOverrides = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bA2Tbl01",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children,
  });
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.dataset.rendered = uid; },
    unmount() {},
    ...hostOverrides,
  };
  const session = acquireSession("bA2Tbl01", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bA2Tbl01", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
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

test("A2-1 Roam Grid upgrade after initial native scale: resize unlocks stale transform/width and normalizes .rm-block__input > span + .rg-root + .rg-viewport", async () => {
  let upgradeToGrid = null;
  let refs = null;
  const f = mountBoard([], {
    renderBlock(el, uid) {
      const doc = f.stub.document;
      const api = doc.createElement("div");
      api.className = "rm-api-render--block";
      const blk = doc.createElement("div");
      blk.className = "roam-block-container";
      const main = doc.createElement("div");
      main.className = "rm-block-main";
      const input = doc.createElement("div");
      input.className = "rm-block__input";
      const inputSpan = doc.createElement("span");
      const dontFocus = doc.createElement("span");
      dontFocus.className = "dont-focus-block";
      const nativeWrap = doc.createElement("div");
      nativeWrap.className = "rm-table";
      const table = doc.createElement("table");
      table.scrollWidth = 480;
      table.scrollHeight = 140;
      nativeWrap.append(table);
      dontFocus.append(nativeWrap);
      inputSpan.append(dontFocus);
      input.append(inputSpan);
      main.append(input);
      blk.append(main);
      api.append(blk);
      el.append(api);
      el.dataset.rendered = uid;

      upgradeToGrid = () => {
        nativeWrap.classList.add("rg-native-hidden");
        const rgRoot = doc.createElement("section");
        rgRoot.className = "rg-root";
        rgRoot.setAttribute("data-roam-grid-uid", uid);
        rgRoot.style.width = "294px";
        rgRoot.style.maxWidth = "294px";
        rgRoot.style.height = "144px";
        const vp = doc.createElement("div");
        vp.className = "rg-viewport";
        vp.style.maxHeight = "144px";
        rgRoot.append(vp);
        dontFocus.append(rgRoot);
        refs = { inputSpan, dontFocus, rgRoot, vp, nativeWrap };
      };
    },
  });
  try {
    await f.flush();
    // Create a brand-new table card via session.createTable (small initial width 320 < 480 native table).
    const uid = await f.session.createTable({ x: 40, y: 40, w: 320, h: 200 });
    for (let i = 0; i < 6; i += 1) await f.flush();

    const shell = f.view.root.querySelector(`.pxd-item[data-uid="${uid}"]`);
    assert.equal(Boolean(shell), true, "fresh table card shell mounted");
    const hostEl = shell.querySelector(".pxd-roam-table");
    const fit = shell.querySelector(".pxd-roam-table__fit");
    assert.equal(Boolean(hostEl), true, "table host mounted");
    assert.match(String(fit.style.transform || ""), /scale\(/, "native table initially scales to fit narrow card");

    // Roam Grid mounts .rg-root inside the live block (without reloading the board).
    upgradeToGrid();
    assert.equal(Boolean(refs), true, "Roam Grid nodes created");

    // Immediately drag the corner grip bigger (+280w, +180h).
    const r0 = f.session.rects.get(uid);
    const start = { x: r0.x + r0.w, y: r0.y + r0.h };
    const end = { x: start.x + 280, y: start.y + 180 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid, part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });

    assert.equal(hostEl.classList.contains("pxd-roam-table--grid"), true, "resize detects live Roam Grid and sets pxd-roam-table--grid");
    assert.equal(fit.style.transform || "", "", "stale native shrink transform cleared on Roam Grid resize");
    assert.equal(fit.style.width || "", "", "stale native fixed width cleared on Roam Grid resize");
    assert.equal(refs.inputSpan.style.display, "block", ".rm-block__input > span becomes display: block");
    assert.equal(refs.inputSpan.style.height, "100%", ".rm-block__input > span takes 100% height");
    assert.equal(refs.rgRoot.style.width, "100%", ".rg-root width unlocked to 100%");
    assert.equal(refs.rgRoot.style.height, "100%", ".rg-root height unlocked to 100%");
    assert.equal(refs.rgRoot.style.maxWidth, "none", ".rg-root max-width cleared to none");
    assert.equal(refs.vp.style.maxHeight, "none", ".rg-viewport max-height cleared to none");

    // Release and confirm committed height is the user's dragged height (not snapped back to hidden native table height!).
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await f.flush();
    const after = f.session.board.items.get(uid);
    assert.equal(after.w, 600, "Roam Grid committed width matches dragged width");
    assert.equal(after.h, 380, "Roam Grid committed height keeps dragged height (not snapped to hidden native table)");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("A2-2 fitTableHost detects [data-roam-grid-uid] even before pxd-roam-table--grid class is set, and never scales a grid", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const host = doc.createElement("div");
    host.className = "pxd-roam-table pxd-rs";
    const fit = doc.createElement("div");
    fit.className = "pxd-roam-table__fit";
    fit.style.transform = "scale(0.6)";
    fit.style.width = "500px";
    const live = doc.createElement("div");
    live.className = "pxd-rs__live";
    const hiddenWrap = doc.createElement("div");
    hiddenWrap.className = "rm-table rg-native-hidden";
    const hiddenTbl = doc.createElement("table");
    hiddenTbl.scrollWidth = 500;
    hiddenTbl.scrollHeight = 140;
    hiddenWrap.append(hiddenTbl);
    const rg = doc.createElement("section");
    rg.setAttribute("data-roam-grid-uid", "tblGrid02");
    rg.style.width = "290px";
    live.append(hiddenWrap, rg);
    fit.append(live);
    host.append(fit);

    const ran = fitTableHost(host, fit, live, { w: 320, h: 200 });
    assert.equal(ran, false, "fitTableHost treats [data-roam-grid-uid] as Roam Grid");
    assert.equal(host.classList.contains("pxd-roam-table--grid"), true, "adds pxd-roam-table--grid automatically");
    assert.equal(fit.style.transform || "", "", "clears stale native scale transform");
    assert.equal(fit.style.width || "", "", "clears stale native width");
    assert.equal(rg.style.width, "100%", "unlocks grid root width to 100%");
    assert.equal(host.__pxdScaledH, 0, "does not report hidden native table height");
  } finally {
    restore();
  }
});

test("A2-3 LargeGridView (.rg-large-root) receives viewport scroll refresh on card resize", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const parent = doc.createElement("div");
    doc.body.append(parent);
    let scrollEvents = 0;
    const host = mountRoamTable(doc, parent, {
      uid: "lgGrid01",
      cardRect: { w: 360, h: 240 },
      renderBlock(el) {
        const rg = doc.createElement("section");
        rg.className = "rg-root rg-large-root";
        const vp = doc.createElement("div");
        vp.className = "rg-viewport";
        vp.addEventListener("scroll", () => { scrollEvents += 1; });
        rg.append(vp);
        el.append(rg);
      },
    });
    const before = scrollEvents;
    host.__pxdTableFit({ w: 720, h: 480 });
    assert.ok(scrollEvents > before, "resizing a .rg-large-root table card dispatches viewport scroll refresh");
    host.__pxdEmbedMo?.disconnect?.();
  } finally {
    restore();
  }
});

test("A2-4 fresh plain {{[[table]]}} card follows shrink and widen resize immediately without reload", async () => {
  const f = mountBoard([], {
    renderBlock(el, uid) {
      const doc = f.stub.document;
      const wrap = doc.createElement("div");
      wrap.className = "rm-table";
      const table = doc.createElement("table");
      table.scrollWidth = 460;
      table.scrollHeight = 160;
      wrap.append(table);
      el.append(wrap);
      el.dataset.rendered = uid;
    },
  });
  try {
    await f.flush();
    const uid = await f.session.createTable({ x: 40, y: 40, w: 320, h: 200 });
    for (let i = 0; i < 6; i += 1) await f.flush();

    const shell = f.view.root.querySelector(`.pxd-item[data-uid="${uid}"]`);
    const fit = shell.querySelector(".pxd-roam-table__fit");
    assert.match(String(fit.style.transform || ""), /scale\(/, "fresh narrow plain table scales to fit card");

    // Widen card to 620px via corner drag -> scale clears at once.
    const r0 = f.session.rects.get(uid);
    const start = { x: r0.x + r0.w, y: r0.y + r0.h };
    const wide = { x: r0.x + 620, y: r0.y + 300 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 2, screen: start, world: start, target: { kind: "grip", uid, part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 2, screen: wide, world: wide, target: { kind: "canvas" } });
    assert.equal(fit.style.transform || "", "", "live widen clears scale on fresh plain table");
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 2, screen: wide, world: wide, target: { kind: "canvas" } });
    await f.flush();
    assert.equal(fit.style.transform || "", "", "post-release widened plain table stays unscaled");
    assert.equal(f.session.board.items.get(uid).w, 620, "widened plain table commits new width");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("A2-5 table-card.css covers .rm-block__input > span and enforces !important sizing on .rg-root and .rg-viewport inside table cards", () => {
  assert.match(
    TABLE_CSS,
    /\.pxd-roam-table--grid\s+:is\([^)]*\.rm-block__input > span[^)]*\)\s*\{[^}]*height:\s*100%/,
    "table-card.css gives .rm-block__input > span height: 100%",
  );
  assert.match(
    TABLE_CSS,
    /\.pxd-roam-table--grid\s+:is\([^)]*\.rm-block__input > span[^)]*\)\s*\{[^}]*display:\s*block/,
    "table-card.css gives .rm-block__input > span display: block",
  );
  assert.match(
    TABLE_CSS,
    /\.pxd-item--roam-table\s+\.pxd-roam-table--grid\s+\.rg-root\s*\{[^}]*width:\s*100%\s*!important[^}]*height:\s*100%\s*!important[^}]*max-width:\s*none\s*!important/s,
    "table-card.css enforces !important full card sizing on .rg-root inside board cards",
  );
  assert.match(
    TABLE_CSS,
    /\.pxd-item--roam-table\s+\.pxd-roam-table--grid\s+\.rg-viewport\s*\{[^}]*max-height:\s*none\s*!important/s,
    "table-card.css enforces !important max-height: none on .rg-viewport inside board cards",
  );
});
