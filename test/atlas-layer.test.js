import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { atlasMountOf, createAtlasShell } from "../src/atlas-shell.js";
import { createAtlasView } from "../src/view/atlas-view.js";

const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const atlasCss = strip(readFileSync(new URL("../src/css/atlas.css", import.meta.url), "utf8"));
const coreCss = strip(readFileSync(new URL("../src/extension.css", import.meta.url), "utf8"));
const zIndexOf = (css, selector) => {
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find((m) => m[1].split(",").map((s) => s.trim()).includes(selector));
  assert.ok(rule, `no rule for ${selector}`);
  const z = rule[2].match(/(?:^|;)\s*z-index\s*:\s*(-?\d+)/);
  assert.ok(z, `${selector} has no z-index`);
  return Number(z[1]);
};

test("E1: the Atlas root takes the full-screen board's layer, under Blueprint's inline popover z-index of 20", () => {
  const atlas = zIndexOf(atlasCss, ".pxd-atlas.pxd-tokens");
  const fullscreen = zIndexOf(coreCss, ".pxd-mount--fullscreen");
  assert.equal(atlas, fullscreen);
  assert.ok(atlas < 20, `Atlas z-index ${atlas} must be under 20 so Roam's calendar and Find or Create open above it`);
});

const fakeDoc = (have) => {
  const els = { main: { name: "main" }, app: { name: "app" }, body: { name: "body" } };
  return {
    els,
    body: have.includes("body") ? els.body : null,
    querySelector: (sel) => (sel === ".roam-body-main" && have.includes("main") ? els.main : null),
    getElementById: (id) => (id === "app" && have.includes("app") ? els.app : null),
  };
};

test("E2: mount rule order is .roam-body-main, then #app, then body", () => {
  let d = fakeDoc(["main", "app", "body"]);
  assert.equal(atlasMountOf(d), d.els.main);
  d = fakeDoc(["app", "body"]);
  assert.equal(atlasMountOf(d), d.els.app);
  d = fakeDoc(["body"]);
  assert.equal(atlasMountOf(d), d.els.body);
  assert.equal(atlasMountOf(fakeDoc([])), null);
});

function makeIndex() {
  let fn = null;
  const list = [{ uid: "a", title: "Name a", kind: "plexus", pageUid: "pg", pageTitle: "Page", orderPath: [0], cards: 1, boards: 0, parent: null }];
  return {
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    version: () => 1,
    subscribe(cb) { fn = cb; return () => { fn = null; }; },
    hasSubscriber: () => Boolean(fn),
    refresh: () => Promise.resolve(),
    ensureMinis() {},
    prewarm() {},
    dispose() {},
  };
}

function roamDom(stub) {
  const doc = stub.document;
  const app = doc.createElement("div");
  app.id = "app";
  const main = doc.createElement("div");
  main.className = "roam-body-main";
  const article = doc.createElement("div");
  article.className = "rm-article-wrapper";
  main.append(article);
  app.append(main);
  doc.body.append(app);
  return { app, main, article };
}

test("E2: show() re-attaches a detached root and follows a replaced mount element", () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  let view = null;
  try {
    const doc = stub.document;
    const { app, main } = roamDom(stub);
    let current = main;
    view = createAtlasView({
      doc, win: stub.window, mount: () => current, index: makeIndex(),
      insets: () => ({ top: 40, right: 0, bottom: 0, left: 200 }), flags: { atlasMotion: false },
    });
    const root = main.querySelector(".pxd-atlas");
    assert.ok(root, "built into the mount element");
    assert.ok(root.parentElement === main, "a child of the mount element");
    assert.ok((main.lastElementChild ?? main.children?.[main.children.length - 1]) === root, "the last child");

    root.remove();
    assert.equal(root.isConnected, false);
    view.show({});
    assert.ok(root.parentElement === main, "a detached root is appended again on show");
    view.hide();

    // Roam rebuilt its main column: the old element is gone and a new one took its place.
    main.remove();
    const rebuilt = doc.createElement("div");
    rebuilt.className = "roam-body-main";
    app.append(rebuilt);
    current = rebuilt;
    view.show({});
    assert.ok(root.parentElement === rebuilt, "the root follows the element the mount rule picks now");
    assert.equal(root.isConnected, true);
  } finally { view?.destroy(); restore(); }
});

test("E2: the shell mounts the Atlas in .roam-body-main and unload removes it", () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  let shell = null;
  try {
    const doc = stub.document;
    const { main } = roamDom(stub);
    const index = makeIndex();
    shell = createAtlasShell({
      doc,
      win: stub.window,
      host: { openBlock: () => {}, openPage: () => {}, openInSidebar: () => {} },
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      graph: () => "G",
      flags: () => ({ atlasMotion: false }),
      factories: {
        index: () => index,
        actions: () => ({ canDrop: () => ({ ok: false }), move: async () => ({ ok: false }) }),
        view: (args) => createAtlasView(args),
      },
    });
    assert.equal(shell.ensure(), true);
    const root = doc.querySelector(".pxd-atlas");
    assert.ok(root);
    assert.ok(root.parentElement === main, "inside Roam's main column, so leaving the hover-out sidebar onto it enters .roam-body-main");
    shell.dispose();
    assert.equal(doc.querySelector(".pxd-atlas"), null, "unload removes the root");
    assert.equal(root.isConnected, false);
  } finally { shell?.dispose(); restore(); }
});

test("R3-B B9: the current level's crumb (a span) shows the drop and refuse outlines, as the button crumbs do", () => {
  const ruleWith = (selector) => [...atlasCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find((m) => m[1].split(",").map((s) => s.trim()).includes(selector))?.[2] || "";
  for (const tag of ["button", "span"]) {
    const drop = ruleWith(`.pxd-atlas.pxd-tokens ${tag}.pxd-atlas__crumb--drop`);
    assert.match(drop, /border-color:\s*var\(--pxd-accent\)/, `${tag}: drop outline`);
    const refuse = ruleWith(`.pxd-atlas.pxd-tokens ${tag}.pxd-atlas__crumb--refuse`);
    assert.match(refuse, /border-style:\s*dashed/, `${tag}: refuse outline`);
  }
});
