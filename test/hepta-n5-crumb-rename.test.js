// N5 (docs/re-heptabase-navigation.md section 12): rename the open board from its crumb. The chrome's edit states on the
// DOM stub, and the session's rename of its own block through setBoardTitle.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createChrome } from "../src/view/chrome.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

afterEach(() => resetSessions());

function setup({ crumbs = [{ uid: "root", title: "Root" }, { uid: "cur", title: "Current" }], result = true } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const renames = [];
  const jumps = [];
  const chrome = createChrome({
    doc: stub.document,
    root,
    settings: {},
    timers: { later: () => () => {}, frame: () => () => {} },
    crumbs,
    on: {
      crumb: (i) => jumps.push(i),
      renameCurrent: (title) => { renames.push(title); return Promise.resolve(result); },
    },
  });
  const bar = root.querySelector(".pxd-toolbar");
  const current = () => root.querySelector(".pxd-crumb--current");
  const field = () => root.querySelector(".pxd-crumb__field");
  const key = (k) => stub.dispatch(field(), "keydown", { key: k });
  return { stub, restore, root, chrome, bar, crumbs, renames, jumps, current, field, key };
}

test("the current crumb has a pencil; a single click does nothing new; double-click opens a field with the name", () => {
  const t = setup();
  try {
    assert.ok(t.root.querySelector(".pxd-crumb__edit"), "the pencil sits after the current crumb");
    assert.equal(t.current().textContent, "Current", "the crumb's text stays the title");
    t.stub.dispatch(t.current(), "click", {});
    assert.equal(t.field(), null);
    assert.deepEqual(t.jumps, []);
    t.stub.dispatch(t.current(), "dblclick", {});
    assert.ok(t.field());
    assert.equal(t.field().value, "Current");
    assert.equal(t.stub.document.activeElement, t.field());
    assert.ok(isTextEntryTarget(t.field()), "board keys stay off while typing");
    assert.equal(t.field().style.width, "8ch", "sized to the text");
  } finally { t.restore(); }
});

test("Enter commits through renameCurrent, keys never reach Roam, the crumb shows the new name", async () => {
  const t = setup();
  try {
    const roam = [];
    t.stub.document.addEventListener("keydown", (e) => roam.push(e.key));
    t.stub.dispatch(t.root.querySelector(".pxd-crumb__edit"), "click", {});
    t.field().value = "  New   name ";
    t.stub.dispatch(t.field(), "input", {});
    for (const k of ["ArrowLeft", "Tab", "a", "F2"]) t.key(k);
    t.key("Enter");
    assert.deepEqual(t.renames, ["New name"]);
    assert.equal(t.field(), null);
    assert.equal(t.current().textContent, "New name");
    assert.equal(t.crumbs[1].title, "New name", "the shared crumb entry follows");
    assert.deepEqual(roam, [], "no key reached the document");
    assert.equal(t.chrome.toolbar.isRenamingCrumb(), false);
  } finally { t.restore(); }
});

test("Escape restores; blur commits; the same name writes nothing", () => {
  const t = setup();
  try {
    t.stub.dispatch(t.current(), "dblclick", {});
    t.field().value = "Other";
    t.key("Escape");
    assert.equal(t.current().textContent, "Current");
    assert.deepEqual(t.renames, []);
    t.stub.dispatch(t.current(), "dblclick", {});
    t.key("Enter");
    assert.deepEqual(t.renames, [], "unchanged name: no write");
    t.stub.dispatch(t.current(), "dblclick", {});
    t.field().value = "By blur";
    t.stub.dispatch(t.field(), "blur", {});
    assert.deepEqual(t.renames, ["By blur"]);
  } finally { t.restore(); }
});

test("an empty name is refused: the field stays, marked, with focus; no write; blur on empty puts the old name back", () => {
  const t = setup();
  try {
    let shakes = 0;
    t.stub.dispatch(t.current(), "dblclick", {});
    t.field().animate = () => { shakes += 1; };
    t.field().value = "   ";
    t.key("Enter");
    assert.ok(t.field(), "still editing");
    assert.equal(t.field().getAttribute("aria-invalid"), "true");
    assert.equal(shakes, 1, "one shake");
    assert.equal(t.stub.document.activeElement, t.field());
    assert.deepEqual(t.renames, []);
    t.stub.dispatch(t.field(), "input", {});
    assert.equal(t.field().getAttribute("aria-invalid"), null, "typing clears the mark");
    t.stub.dispatch(t.field(), "blur", {});
    assert.equal(t.current().textContent, "Current");
    assert.deepEqual(t.renames, []);
  } finally { t.restore(); }
});

test("reduced motion: no shake; a failed write puts the old name back; crumbs that arrive mid-edit wait", async () => {
  const t = setup({ result: false });
  try {
    t.stub.window.matchMedia = () => ({ matches: true });
    t.stub.dispatch(t.current(), "dblclick", {});
    let shakes = 0;
    t.field().animate = () => { shakes += 1; };
    t.field().value = "";
    t.key("Enter");
    assert.equal(shakes, 0);
    t.chrome.toolbar.setCrumbs([{ uid: "root", title: "Root" }, { uid: "cur", title: "From Roam" }]);
    assert.ok(t.field(), "a re-render does not take the field away");
    t.field().value = "Mine";
    t.key("Enter");
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(t.current().textContent, "From Roam", "the waiting crumbs apply, and the refused write left them alone");
  } finally { t.restore(); }
});

test("dispose while editing leaves no window listener", () => {
  const t = setup();
  try {
    const before = t.stub.window.listeners.get("keydown")?.size || 0;
    t.stub.dispatch(t.current(), "dblclick", {});
    assert.equal(t.stub.window.listeners.get("keydown").size, before + 1);
    t.chrome.dispose();
    assert.equal(t.stub.window.listeners.get("keydown").size, before);
  } finally { t.restore(); }
});

test("session.renameCurrentBoard rewrites only the title token of the open board, one write; empty or same writes nothing", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "b1",
    string: "{{[[diagram]]:Old}} tail",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [{ uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } }],
  });
  const session = acquireSession("b1", { host, settings: null, linkDelay: 0 });
  fake.clearLog();
  assert.equal(await session.renameCurrentBoard("New  title"), true);
  assert.equal(fake.block("b1").string, "{{[[diagram]]:New title}} tail");
  assert.deepEqual(fake.props("b1").plexus, { v: 2 }, "props untouched");
  assert.equal(fake.writesLog().length, 1);
  assert.equal(await session.renameCurrentBoard("New title"), false);
  assert.equal(await session.renameCurrentBoard("   "), false);
  assert.equal(fake.writesLog().length, 1);
});

test("the pencil has a tooltip and theme-token styles with a reduced-motion rule", () => {
  assert.ok(TIP_TEXT["crumb.rename"]);
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const block = css.slice(css.indexOf("N5: rename the board from its crumb"));
  assert.match(block, /input\.pxd-crumb__field \{[^}]*border: 1px solid var\(--pxd-accent\)/);
  assert.match(block, /prefers-reduced-motion: reduce/);
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(block), false, "token colours only");
});
